import {buildMailTemplates} from '../../supabase/mail/templates.mjs';

const project = 'ltvfbktnretrccmqotbv';
const site = 'https://test-refpro-0-17-isolated.ref-pro-7k9.pages.dev/';
const endpoint = `https://api.supabase.com/v1/projects/${project}/config/auth`;
const {GITHUB_REF: ref, GITHUB_REPOSITORY: repo, SUPABASE_ACCESS_TOKEN: token} = process.env;

async function request(method, body) {
  let response;
  try {
    response = await fetch(endpoint, {
      method,
      headers: {Authorization: `Bearer ${token}`, ...(body && {'Content-Type': 'application/json'})},
      body: body && JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(25_000)
    });
  } catch {
    throw new Error(`Supabase Auth ${method}: Management API connection failed.`);
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    const permission = method === 'GET' ? 'Auth Read' : 'Auth Write';
    const reason = response.status === 401 ? ' Check the access token and its expiry.' :
      response.status === 403 ? ` The token needs ${permission} for the isolated test project.` :
      response.status === 404 ? ' Check that the isolated test project is within the token scope.' : '';
    throw new Error(`Supabase Auth ${method}: HTTP ${response.status}.${reason}`);
  }
  if (method === 'PATCH') {
    await response.body?.cancel().catch(() => {});
    return;
  }
  const config = await response.json().catch(() => null);
  if (!config || Array.isArray(config) || typeof config !== 'object') {
    throw new Error('Supabase Auth GET did not return a readable configuration.');
  }
  return config;
}

function validateConfig(config) {
  const redirects = Array.isArray(config.uri_allow_list) ? config.uri_allow_list : String(config.uri_allow_list ?? '').split(',');
  const allowed = new Set(redirects.map(url => url.trim()));
  const siteMatches = [site, site.slice(0, -1)].includes(config.site_url);
  const checks = {
    'Site URL': siteMatches,
    'branch preview redirect URLs': (allowed.has(site) || allowed.has(site.slice(0, -1))) && allowed.has(`${site}index.html`),
    'email sign-in and confirmation': config.external_email_enabled === true && config.mailer_autoconfirm === false,
    'Resend SMTP host and port': config.smtp_host === 'smtp.resend.com' && [465, 587, 2465, 2587].includes(Number(config.smtp_port)),
    'Resend SMTP user and sender': config.smtp_user === 'resend' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(config.smtp_admin_email ?? '')
  };
  const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([name]) => name);
  if (failed.length) throw new Error(`Test configuration needs adjustment: ${failed.join(', ')}.`);
}

async function sync() {
  if (repo !== 'Reindl91/referee-pro' || ref !== 'refs/heads/test/refpro-0.17-isolated') {
    throw new Error('Supabase mail administration is restricted to the isolated RefPro test branch.');
  }
  if (!token) throw new Error('Set SUPABASE_ACCESS_TOKEN in the GitHub environment refpro-test.');
  const before = await request('GET');
  validateConfig(before);
  console.log('Test project: Site URL, redirect URLs, email confirmation and Resend SMTP settings verified.');

  const templates = buildMailTemplates(site);
  const changes = Object.fromEntries(Object.entries(templates).filter(([field, value]) => before[field] !== value));
  if (Object.keys(changes).length) {
    await request('PATCH', changes);
    const after = await request('GET');
    validateConfig(after);
    if (!Object.entries(templates).every(([field, value]) => after[field] === value)) {
      throw new Error('Supabase did not return the expected saved subjects and templates.');
    }
    console.log(`Saved and verified ${Object.keys(templates).length / 2} German RefPro mail templates.`);
  } else {
    console.log(`Verified ${Object.keys(templates).length / 2} German RefPro mail templates. No edits needed.`);
  }
}

try {
  await sync();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
