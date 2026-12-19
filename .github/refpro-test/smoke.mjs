import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {runInNewContext} from 'node:vm';

const preview = 'https://test-refpro-0-17-isolated.ref-pro-7k9.pages.dev';
const supabase = 'https://ltvfbktnretrccmqotbv.supabase.co';
const {version} = JSON.parse(await readFile(new URL('../../version.json', import.meta.url), 'utf8'));
const configSource = await readFile(new URL('../../assets/config17.js', import.meta.url), 'utf8');
const privacyClient = await readFile(new URL('../../assets/beta17.js', import.meta.url), 'utf8');
const invitationClient = await readFile(new URL('../../assets/beta-admin17.js', import.meta.url), 'utf8');
const releasePaths = [
  'sw.js', 'sw-recovery', 'assets/time19.js', 'assets/coaching-files19.js',
  'assets/navigation17.js', 'assets/library17.js', 'assets/game-link17.js', 'assets/history-match17.js', 'assets/history-review17.js', 'assets/import17.js'
];
const releaseSources = await Promise.all(releasePaths.map(path => readFile(
  new URL('../../' + (path === 'sw-recovery' ? 'sw-recovery.html' : path), import.meta.url), 'utf8'
)));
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
    const [deployed, health, liveConfig, livePrivacyClient, liveInvitationClient] = await Promise.all([
      fetchJSON(`${preview}/version.json`),
      fetchJSON(`${preview}/api/refpro/health`),
      fetch(`${preview}/assets/config17.js?v=isolated-test-1`, {redirect: 'error', signal: AbortSignal.timeout(12_000)}),
      fetch(`${preview}/assets/beta17.js?v=${version}`, {redirect: 'error', signal: AbortSignal.timeout(12_000)}),
      fetch(`${preview}/assets/beta-admin17.js?v=018rc3-invite-mail1`, {redirect: 'error', signal: AbortSignal.timeout(12_000)})
    ]);
    ready = deployed.status === 200 && deployed.data?.version === version && health.status === 401 &&
      health.data?.message === 'Bitte melde dich erneut an.' && liveConfig.ok && await liveConfig.text() === configSource &&
      livePrivacyClient.ok && await livePrivacyClient.text() === privacyClient && liveInvitationClient.ok && await liveInvitationClient.text() === invitationClient;
    if (ready) break;
    console.log(`Waiting for branch preview (version HTTP ${deployed.status}, Worker route HTTP ${health.status}).`);
  } catch {
    console.log('Waiting for branch preview HTTP response.');
  }
  if (attempt < 9) await delay(5000);
}
assert.ok(ready, 'Pages did not route the preview to the Worker.');
console.log(`Live branch preview: ${version}, isolated client configuration, Worker route and unauthenticated access checked.`);
const releaseResults = await Promise.all(releasePaths.map(async (path,index) => {
  const url = path.startsWith('assets/') ? path + '?v=' + version : path;
  const response = await fetch(`${preview}/${url}`,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(12_000)});
  return response.ok && await response.text() === releaseSources[index];
}));
assert.ok(releaseResults.every(Boolean),'The service worker, recovery page and app assets must match the released revision.');
console.log('Live service worker and new app assets match the release revision.');

const inviteMail = await fetchJSON(`${preview}/api/refpro/beta/invite-mail`);
assert.equal(inviteMail.status,401,'Invitation mail configuration must not be public.');
const unauthorizedSend=await fetchJSON(`${preview}/api/refpro/beta/invite-mail`,{
  method:'POST',headers:{'Content-Type':'application/json'},body:'{}'
});
assert.equal(unauthorizedSend.status,401,'Invitation mail must reject anonymous send requests.');
console.log('Live invitation admin asset and anonymous denial checked. No real email sent by CI.');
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
if (registration.data?.registration === 'invite') {
  assert.ok(['imprint','privacy','contact','beta'].every(key=>registration.data.legal?.[key]?.trim().length>=5),
    'Invitations require the published legal notices.');
}
const privateData = await rpc('rp17_pull');
const cleanup = await rpc('rp17_document_cleanup_claim');
assert.ok([401,403,404].includes(cleanup.status), 'The test Storage cleanup must reject anonymous calls.');
assert.ok([401, 403].includes(privateData.status), 'The test workspace must reject unauthenticated access.');
const restrictedFunctions = [
  'rp17_library_list', 'rp17_library_access_list', 'rp17_approval_mail_status', 'rp17_approval_mail_claim'
];
const restrictedResponses = await Promise.all(restrictedFunctions.map(rpc));
for (const [index, response] of restrictedResponses.entries()) {
  assert.ok([401, 403].includes(response.status), restrictedFunctions[index] + ' must reject anonymous calls.');
}
const scheduleCache = await fetchJSON(`${preview}/api/refpro/deb/feed?cache=only`);
assert.equal(scheduleCache.status, 401, 'The test schedule cache route must require an active session.');
const gameLink = await fetchJSON(`${preview}/api/refpro/deb/game-link`, {
  method:'POST', headers:{'Content-Type':'application/json'},
  body:JSON.stringify({url:'https://deb-online.live/spielbericht/?gameId=19b333aa-3702-4e94-8c3c-62932f6fa382&divisionId=21620'})
});
assert.equal(gameLink.status,401,'The game-link route must require an active session.');
console.log('Live game-link asset and anonymous denial checked.');
const history = await fetchJSON(`${preview}/api/refpro/deb/history`, {
  method:'POST', headers:{'Content-Type':'application/json'},
  body:JSON.stringify({windows:[{month:'2026-12',org:'DEB',age:'u20',level:'dnl',division:''}]})
});
assert.equal(history.status,401,'The historical schedule archive must reject anonymous requests.');
console.log('Live historical schedule route: anonymous access denied.');
const settings = await fetchJSON(`${supabase}/auth/v1/settings`, {headers: {apikey: config.publishableKey}});
assert.equal(settings.status, 200);
assert.equal(settings.data?.external?.email, true, 'Test GoTrue must support email sign-in.');
assert.equal(settings.data?.mailer_autoconfirm, false, 'Test GoTrue must require email confirmation.');
console.log('Live Supabase: registration, anonymous workspace/library/mail denial and GoTrue settings checked.');

const loginPage = await fetch(preview + '/', {redirect:'error',signal:AbortSignal.timeout(12_000)});
assert.ok(loginPage.ok);
const html = await loginPage.text();
assert.ok(!/static\.cloudflareinsights\.com|google-analytics\.com|googletagmanager\.com/i.test(html),
  'An analytics script was found on the isolated login page.');
const cookieNames = loginPage.headers.getSetCookie().map(value=>value.split('=',1)[0].trim());
assert.ok(cookieNames.every(name=>['cf_clearance','__cf_bm','__cflb','_cfuvid'].includes(name)),
  'The isolated login page sets an unknown cookie.');
console.log(cookieNames.length ? 'Cloudflare security cookies: ' + cookieNames.join(', ') : 'No cookies were set on the initial login-page response.');
