import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {runInNewContext} from 'node:vm';

const preview = 'https://test-refpro-0-17-isolated.ref-pro-7k9.pages.dev';
const supabase = 'https://ltvfbktnretrccmqotbv.supabase.co';
const {version} = JSON.parse(await readFile(new URL('../../version.json', import.meta.url), 'utf8'));
const configSource = await readFile(new URL('../../assets/config17.js', import.meta.url), 'utf8');
const mailLogo = await readFile(new URL('../../icon-192.png', import.meta.url));
const context = {};
runInNewContext(configSource, context);
const {RefProConfig: config} = context;
assert.equal(config.supabase, supabase);
assert.match(config.publishableKey, /^sb_publishable_[\w-]+$/);

async function fetchJSON(url, options = {}) {
  const response = await fetch(url, {...options, redirect: 'error', signal: AbortSignal.timeout(12_000)});
  return {status: response.status, data: await response.json().catch(() => null)};
}

let ready = false;
for (let attempt = 0; attempt < 10; attempt += 1) {
  try {
    const [deployed, health, liveConfig] = await Promise.all([
      fetchJSON(`${preview}/version.json`),
      fetchJSON(`${preview}/api/refpro/health`),
      fetch(`${preview}/assets/config17.js?v=isolated-test-1`, {redirect: 'error', signal: AbortSignal.timeout(12_000)})
    ]);
    ready = deployed.status === 200 && deployed.data?.version === version && health.status === 401 &&
      health.data?.message === 'Bitte melde dich erneut an.' && liveConfig.ok && await liveConfig.text() === configSource;
    if (ready) break;
    console.log(`Waiting for branch preview (version HTTP ${deployed.status}, Worker route HTTP ${health.status}).`);
  } catch {
    console.log('Waiting for branch preview HTTP response.');
  }
  if (attempt < 9) await delay(5000);
}
assert.ok(ready, 'Pages did not route the preview to the Worker.');
console.log(`Live branch preview: ${version}, isolated client configuration, Worker route and unauthenticated access checked.`);

const logo = await fetch(`${preview}/icon-192.png?v=official-1`, {redirect: 'error', signal: AbortSignal.timeout(12_000)});
assert.ok(logo.ok && logo.headers.get('content-type')?.startsWith('image/png') &&
  mailLogo.equals(Buffer.from(await logo.arrayBuffer())), 'The mail logo URL must deliver the official RefPro PNG.');
console.log('Live mail logo matches the official RefPro asset.');

const rpc = name => fetchJSON(`${supabase}/rest/v1/rpc/${name}`, {
  method: 'POST', headers: {apikey: config.publishableKey, 'Content-Type': 'application/json'}, body: '{}'
});
const registration = await rpc('rp17_beta_public');
assert.equal(registration.status, 200);
assert.ok(['closed', 'invite'].includes(registration.data?.registration), 'Test registration must be closed or invite-only.');
const privateData = await rpc('rp17_pull');
assert.ok([401, 403].includes(privateData.status), 'The test workspace must reject unauthenticated access.');
const scheduleCache = await fetchJSON(`${preview}/api/refpro/deb/feed?cache=only`);
assert.equal(scheduleCache.status, 401, 'The test schedule cache route must require an active session.');
const settings = await fetchJSON(`${supabase}/auth/v1/settings`, {headers: {apikey: config.publishableKey}});
assert.equal(settings.status, 200);
assert.equal(settings.data?.external?.email, true, 'Test GoTrue must support email sign-in.');
assert.equal(settings.data?.mailer_autoconfirm, false, 'Test GoTrue must require email confirmation.');
console.log('Live Supabase: registration, unauthenticated workspace denial and GoTrue settings checked.');
