import {spawnSync} from 'node:child_process';
import {cp, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {provisionIsolatedDeb} from './deb-test.mjs';

const branch = 'test/refpro-0.17-isolated';
const account = '592509232ed4ce691b426ea1194d67bf';
const project = 'ref-pro';
const worker = 'refpro-api-test';
const binding = 'REFPRO_API_TEST';
const projectURL = `https://api.cloudflare.com/client/v4/accounts/${account}/pages/projects/${project}`;
const root = fileURLToPath(new URL('../../', import.meta.url));
const wrangler = join(root, '.github/refpro-test/node_modules/wrangler/bin/wrangler.js');
const {CLOUDFLARE_API_TOKEN: token, GITHUB_REF: ref, GITHUB_SHA: commit, GITHUB_REPOSITORY: repository} = process.env;

async function projectRequest(method, body) {
  const response = await fetch(projectURL, {
    method,
    headers: {Authorization: `Bearer ${token}`, 'Content-Type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(20_000)
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.success !== true) {
    const codes = (payload?.errors ?? []).map(error => error.code).filter(Number.isInteger);
    throw new Error(`Pages ${method} failed (HTTP ${response.status}${codes.length ? `, codes ${codes.join(', ')}` : ''}).`);
  }
  return payload.result;
}

async function verifyTestWorker() {
  const script = `https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts/${worker}`;
  async function read(subpath) {
    const response = await fetch(script + subpath, {
      headers:{Authorization:`Bearer ${token}`},redirect:'error',signal:AbortSignal.timeout(15_000)
    });
    if (!response.ok) return null;
    return (await response.json()).result;
  }
  const [settings,schedules] = await Promise.all([read('/settings'),read('/schedules')]);
  const bindings = settings?.bindings;
  if (!bindings?.some(item=>item.name==='SUPABASE_URL' && item.text==='https://ltvfbktnretrccmqotbv.supabase.co')) {
    throw Error('Could not verify the isolated Supabase Worker binding.');
  }
  if (bindings.some(item=>item.name==='SUPABASE_BETA_STORAGE_KEY' && item.type==='secret_text'))
    console.log('Isolated Worker has a server-only Storage binding.');
  else console.warn('TEST_GATE_STORAGE: Set SUPABASE_BETA_STORAGE_KEY on refpro-api-test.');
  for (const name of ['RESEND_INVITE_API_KEY','RESEND_INVITE_FROM']) {
    if (!bindings.some(item=>item.name===name && item.type==='secret_text'))
      throw Error('Missing encrypted invitation mail binding: '+name);
  }
  console.log('Both isolated Resend invitation bindings are encrypted.');
  if (bindings.some(item=>item.name==='RP17_APPROVAL_MAIL_TO' && item.type==='secret_text'))
    console.log('Isolated Worker has a server-only approval mail recipient.');
  else console.warn('TEST_GATE_APPROVAL_MAIL: Set RP17_APPROVAL_MAIL_TO on refpro-api-test to enable approval notifications.');
  if ((Array.isArray(schedules) ? schedules : schedules?.schedules)?.some(item=>item.cron==='*/15 * * * *'))
    console.log('Isolated Worker cleanup cron verified.');
  else console.warn('TEST_GATE_CRON: Cleanup cron could not be verified.');
}

function checkProject(data) {
  if (data?.name !== project || data.subdomain !== 'ref-pro-7k9.pages.dev' || data.production_branch !== 'main' ||
      !data.deployment_configs?.preview || !data.deployment_configs.production) {
    throw new Error('The Cloudflare project, production branch or deployment configurations differ from the expected setup.');
  }
}

function runWrangler(label, args, cwd) {
  const result = spawnSync(process.execPath, [wrangler, ...args], {
    cwd,
    env: {...process.env, CLOUDFLARE_ACCOUNT_ID: account, WRANGLER_SEND_METRICS: 'false'},
    encoding: 'utf8',
    timeout: 240_000,
    maxBuffer: 8 * 1024 * 1024
  });
  if (result.status !== 0 || result.error) {
    // Raw API and Wrangler output is deliberately excluded from the workflow log.
    const codes = [...new Set([...(result.stderr ?? '').matchAll(/\[code:\s*(\d+)\]/g)].map(match => match[1]))];
    const processError = ['ETIMEDOUT', 'ENOENT', 'ENOBUFS'].includes(result.error?.code) ? `, ${result.error.code}` : '';
    throw new Error(`${label} failed (exit ${result.status ?? 'unknown'}${processError}${codes.length ? `, Cloudflare codes ${codes.join(', ')}` : ''}).`);
  }
  console.log(`${label} completed.`);
}

async function deploy() {
  if (repository !== 'Reindl91/referee-pro' || ref !== `refs/heads/${branch}` || !/^[a-f0-9]{40}$/.test(commit ?? '')) {
    throw new Error('Deployment is restricted to the RefPro isolated test branch.');
  }
  if (!token) throw new Error('Set CLOUDFLARE_API_TOKEN in the GitHub environment refpro-test.');
  const before = await projectRequest('GET');
  checkProject(before);
  const services = before.deployment_configs.preview.services ?? {};
  const existing = services[binding];
  if (existing && (existing.service !== worker || (existing.environment && existing.environment !== 'production'))) {
    throw new Error('REFPRO_API_TEST already points to a different target. Resolve the conflicting preview binding first.');
  }

  // Check the manually installed encrypted bindings before publishing any change.
  await verifyTestWorker();
  runWrangler('Isolated Worker deployment', ['deploy', '--config', join(root, 'worker/wrangler.test.toml'), '--name', worker], root);
  if (!existing) {
    const updatedServices = {...services, [binding]: {service: worker, environment: 'production'}};
    await projectRequest('PATCH', {deployment_configs: {preview: {services: updatedServices}}});
  }
  await provisionIsolatedDeb({account, token});
  await verifyTestWorker();
  const after = await projectRequest('GET');
  checkProject(after);
  const actualServices = after.deployment_configs.preview.services ?? {};
  if (actualServices[binding]?.service !== worker || (actualServices[binding].environment ?? 'production') !== 'production' ||
      !Object.keys(services).every(key => key === binding || isDeepStrictEqual(services[key], actualServices[key])) ||
      !isDeepStrictEqual(before.deployment_configs.production.services, after.deployment_configs.production.services)) {
    throw new Error('Cloudflare did not confirm the intended preview binding and the preserved service bindings.');
  }
  console.log('Cloudflare verified the test preview service binding.');

  const staging = await mkdtemp(join(tmpdir(), 'refpro-pages-test-'));
  try {
    const assets = ['_headers', '_routes.json', 'admin', 'apple-touch-icon.png', 'assets', 'backup.html', 'data',
      'functions', 'icon.png', 'icon-192.png', 'icon-512.png', 'icon-1024.png', 'index.html', 'manifest.json',
      'sw-recovery.html', 'sw.js', 'version.json'];
    for (const asset of assets) await cp(join(root, asset), join(staging, asset), {recursive: true, errorOnExist: true, force: false});
    // Run from the staging directory so Pages can compile its functions/ directory.
    runWrangler('Pages test preview deployment', ['pages', 'deploy', '.', '--project-name', project,
      '--branch', branch, '--commit-hash', commit, '--commit-dirty=false'], staging);
  } finally {
    await rm(staging, {recursive: true, force: true});
  }
}

try {
  await deploy();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
