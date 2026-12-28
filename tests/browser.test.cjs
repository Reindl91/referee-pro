const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const {existsSync} = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {chromium, webkit, devices} = require('playwright');
require('../assets/deb-logo-sources17.js');

const root = path.resolve(__dirname, '..');
const types = {'.html': 'text/html', '.js': 'application/javascript', '.mjs': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png'};
const ids = {
  a: '00000000-0000-4000-8000-000000000001',
  b: '00000000-0000-4000-8000-000000000002',
  pending: '00000000-0000-4000-8000-000000000003',
  admin: '00000000-0000-4000-8000-000000000004'
};
const fakeToken = label => ['eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9',
  Buffer.from(JSON.stringify({sub: ids[label], exp: Math.floor(Date.now() / 1000) + 3600})).toString('base64url'), 'Zml4dHVyZQ'].join('.');
async function server(override, pagesRedirects = false) {
  const instance = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (override && await override(url,res)) return;
    if (pagesRedirects && url.pathname.endsWith('.html')) {
      const canonical = url.pathname.endsWith('/index.html') ? url.pathname.slice(0, -'index.html'.length) : url.pathname.slice(0, -5);
      return res.writeHead(308, {Location: canonical + url.search}).end();
    }
    let location = url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname;
    if (pagesRedirects && location === '/sw-recovery') location += '.html';
    if (location === '/admin') { res.writeHead(308, {Location: '/admin/'}).end(); return; }
    location = path.resolve(root, '.' + location);
    if (!location.startsWith(root + path.sep)) return res.writeHead(403).end();
    try {
      res.writeHead(200, {'Content-Type': types[path.extname(location)] || 'application/octet-stream'});
      const bytes = await fs.readFile(location);
      // Capture the source location of swallowed sync exceptions only in the local test server.
      if (location === path.join(root,'assets/sync17.js')) {
        const original = bytes.toString('utf8');
        const marker = ").catch(error => {\n        if (error.code === '42501'";
        if (!original.includes(marker)) throw Error('Sync stack diagnostic marker missing');
        res.end(original.replace(marker, ").catch(error => {\n        globalThis.__testSyncStack = String(error.stack || error.name);\n        if (error.code === '42501'"));
      } else res.end(bytes);
    } catch { res.destroy(); }
  });
  await new Promise(resolve => instance.listen(0, '127.0.0.1', resolve));
  return {instance, url: 'http://127.0.0.1:' + instance.address().port};
}
function mocks() {
  const users = Object.fromEntries(Object.entries(ids).map(([label, id]) => [label, {id, label, email: label + '@example.invalid',
    status: label === 'pending' ? 'pending' : 'active', role: label === 'admin' ? 'admin' : 'referee'}]));
  const snapshots = new Map(), blobs = new Map();
  const verifications = [];
  let activeContent = {revision: 0, value: null};
  let failures = 0, uploadFailure;
  let registered = 0;
  let recovered = 0, logoutScope = '';
  let passwordChanged = false;
  const getIdentity = request => {
    const encoded = (request.headers().authorization || '').split('.')[1] || '';
    try {
      const identifier = JSON.parse(Buffer.from(encoded, 'base64url')).sub;
      return Object.values(users).find(user => user.id === identifier);
    } catch { return undefined; }
  };
  const makeSession = label => ({access_token: fakeToken(label), token_type: 'bearer', expires_in: 3600,
    refresh_token: 'fixture-refresh-' + label, user: {id: ids[label], email: users[label].email, app_metadata: {}, user_metadata: {}, aud: 'authenticated'}});

  async function intercept(route) {
    const request = route.request(), url = new URL(request.url()), method = request.method();
    const cors = {'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET,POST,PUT,DELETE,OPTIONS',
      'access-control-allow-headers': request.headers()['access-control-request-headers'] ||
        'authorization, apikey, content-type, accept-profile, content-profile, x-client-info, x-supabase-api-version, prefer, cache-control, x-upsert'};
    const reply = (json, status = 200) => route.fulfill({status, json, headers: cors});
    const forbidden = () => reply({code: '42501', message: 'RefPro: Zugriff verweigert.'}, 403);
    if (method === 'OPTIONS') return route.fulfill({status: 204, headers: cors});
    if (url.pathname === '/auth/v1/settings') return reply({passkeys_enabled: false});
    if (url.pathname === '/auth/v1/signup') { registered++; return reply({user: {id: ids.pending, email: 'neu@example.invalid'}}); }
    if (url.pathname === '/auth/v1/recover') { recovered++; return reply({}); }
    if (url.pathname === '/auth/v1/verify') {
      verifications.push(request.postDataJSON());
      return reply(makeSession('a'));
    }
    if (url.pathname === '/auth/v1/token') {
      const body = request.postDataJSON();
      const label = body.email?.split('@')[0] || body.refresh_token?.replace('fixture-refresh-', '');
      return users[label] ? reply(makeSession(label)) : reply({error_code: 'invalid_credentials', message: 'Invalid credentials'}, 400);
    }
    const identity = getIdentity(request);
    if (url.pathname === '/auth/v1/user') {
      if (!identity) return forbidden();
      if (method === 'PUT') { passwordChanged = true; return reply(makeSession(identity.label).user); }
      return reply(makeSession(identity.label).user);
    }
    if (url.pathname === '/auth/v1/logout') {
      logoutScope = url.searchParams.get('scope') || '';
      return route.fulfill({status: 204, headers: cors});
    }
    if (url.pathname.startsWith('/rest/v1/rpc/')) {
      const rpc = url.pathname.split('/').at(-1);
      const body = request.postDataJSON() || {};
      if (rpc === 'rp17_beta_public') return reply({registration:'manual',legal:{}});
      if (!identity) return forbidden();
      if (rpc === 'rp17_profile') return reply({id: identity.id, status: identity.status, role: identity.role});
      if (identity.status !== 'active') return forbidden();
      if (rpc === 'rp17_get_content') return reply(activeContent);
      const previous = snapshots.get(identity.id) ?? {revision: 0, snapshot: null};
      if (rpc === 'rp17_pull') return reply(previous);
      if (rpc === 'rp17_push') {
        if (failures > 0) { failures--; return reply({code: 'TEST', message: 'Temporary fixture error'}, 503); }
        if (body.p_revision !== previous.revision) return reply({conflict: true, revision: null});
        const revision = previous.revision + 1;
        snapshots.set(identity.id, {revision, snapshot: body.p_snapshot});
        return reply({conflict: false, revision});
      }
      if (identity.role !== 'admin') return forbidden();
      if (rpc === 'rp17_admin_users') return reply(Object.values(users));
      if (rpc === 'rp17_admin_status') return reply({users: 4, documents: blobs.size, bytes: 42});
      if (rpc === 'rp17_admin_set_status') {
        const target = Object.values(users).find(user => user.id === body.p_user && user.role === 'referee');
        if (target) target.status = body.p_status;
        return reply(!!target);
      }
      if (rpc === 'rp17_publish') {
        if (body.p_revision !== activeContent.revision) return reply({conflict: true, revision: null});
        activeContent = {revision: activeContent.revision + 1, value: body.p_value};
        return reply({conflict: false, revision: activeContent.revision});
      }
    }
    if (url.pathname.startsWith('/storage/v1/object/')) {
      const pieces = url.pathname.split('/'), index = pieces.indexOf('rp-documents');
      const object = pieces.slice(index + 1).join('/');
      if (!identity || identity.status !== 'active' || !object.startsWith(identity.id + '/')) return forbidden();
      if (method === 'POST') {
        if (uploadFailure?.type === request.headers()['content-type']) {
          const {beforeResponse}=uploadFailure;
          uploadFailure=undefined;
          await beforeResponse;
          return reply({statusCode:'503',message:'Temporary storage failure'},503);
        }
        if (blobs.has(object)) return reply({statusCode: '409', error: 'Duplicate', message: 'Duplicate'}, 409);
        const headers = request.headers();
        const raw = request.postDataBuffer();
        let data = raw;
        if (headers['content-type']?.startsWith('multipart/form-data')) {
          const form = await new Request('http://127.0.0.1/', {method: 'POST', headers: {'Content-Type': headers['content-type']}, body: raw}).formData();
          data = Buffer.from(await form.getAll('').find(value => typeof value === 'object').arrayBuffer());
        }
        blobs.set(object, data);
        return reply({Key: 'rp-documents/' + object});
      }
      if (blobs.has(object)) return route.fulfill({status: 200, body: blobs.get(object), headers: {...cors, 'content-type': 'application/octet-stream'}});
      return reply({message: 'Fixture object missing'}, 404);
    }
    return reply({message: 'Unhandled fixture route ' + url.pathname}, 404);
  }

  return {intercept, snapshots, blobs, verifications, get registered() { return registered; }, get recovered() { return recovered; }, get logoutScope() { return logoutScope; },
    get passwordChanged() { return passwordChanged; }, failNext: () => { failures++; }, failUpload: (type,beforeResponse) => { uploadFailure={type,beforeResponse}; }};
}

const visible = async locator => locator.waitFor({state: 'visible', timeout: 15_000});
async function openProfileGroups(page, ...groups) {
  for (const group of groups) {
    const details = page.locator('[data-settings-group="' + group + '"]');
    if (await details.count() && (await details.getAttribute('open')) === null) await details.locator(':scope > summary').click();
  }
}
async function nav(page, name) {
  if (['Profil','Coaching','Regelwerk'].includes(name)) {
    await page.locator('#nav').getByRole('button',{name:'Mehr'}).click();
    await page.locator('#main .menu19').filter({hasText:new RegExp(name,'i')}).click();
  } else await page.locator('#nav').getByRole('button', {name:new RegExp(name,'i')}).click();
  if (name === 'Profil') await openProfileGroups(page,'personal','calendar','travel','billing','assignments','routes','app','account');
}
const clickConfirm = page => page.on('dialog', dialog => dialog.accept());
const skipAssistant = new WeakSet();
async function login(page, url, label, firstLogin = false) {
  if (!firstLogin && !skipAssistant.has(page)) {
    skipAssistant.add(page);
    await page.addLocatorHandler(page.locator('#modal').getByRole('button',{name:'Später fortsetzen'}),
      button => button.click());
  }
  if (page.url() !== url + '/') await page.goto(url);
  await visible(page.locator('#rp17-auth-form, .rp17-login-call').first());
  const local = page.getByRole('button', {name: 'Anmelden', exact: true});
  if (!(await page.locator('#rp17-auth-form').count())) {
    await local.waitFor({state: 'visible', timeout: 10_000});
    await local.click();
  }
  assert.equal(await page.getByLabel('E-Mail-Adresse', {exact: true}).getAttribute('autocomplete'), 'username');
  assert.equal(await page.getByLabel('Passwort', {exact: true}).getAttribute('autocomplete'), 'current-password');
  await page.getByLabel('E-Mail-Adresse', {exact: true}).fill(label + '@example.invalid');
  await page.getByLabel('Passwort', {exact: true}).fill('Testpasswort-123');
  // Existing reload, multi-tab and administrator scenarios explicitly opt into persistence.
  await page.getByLabel('Angemeldet bleiben').check();
  await page.locator('#rp17-auth-form').getByRole('button', {name: 'Anmelden', exact: true}).click();
}
async function waitSynced(page) {
  try {
    await page.waitForFunction(() => /Abgeglichen/.test(document.querySelector('#rp17-sync-status')?.textContent || ''), null, {timeout: 15_000});
  } catch (error) {
    const status = await page.locator('#rp17-sync-status').textContent();
    const stack = await page.evaluate(()=>globalThis.__testSyncStack || '');
    throw new Error('Synchronisierung im Browsertest · ' + status + (stack ? '\n' + stack : ''), {cause: error});
  }
}

test('mobile and desktop app migrate, synchronize, resolve conflicts and export real files', {timeout: 120_000}, async () => {
  const {instance, url} = await server();
  const executablePath = process.env.REFPRO_CHROMIUM || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
  const browser = await chromium.launch({executablePath, headless: true, args: ['--no-sandbox']});
  const fixture = mocks(), errors = [];
  let debReads = 0, retiredRequests = 0, logoContext, deliveredLogos = 0, healthHtml = false;
  const originalImage = 'data:image/png;base64,' + (await fs.readFile(path.join(root, 'icon-192.png'))).toString('base64');
  const contexts = [];
  async function device(viewport) {
    const context = await browser.newContext({...viewport, acceptDownloads: true});
    contexts.push(context);
    await context.route('https://ltvfbktnretrccmqotbv.supabase.co/**', fixture.intercept);
    await context.route('**/api/refpro/**', route => {
      const endpoint = new URL(route.request().url()).pathname;
      if (endpoint.endsWith('/address') || endpoint.endsWith('/route')) {
        retiredRequests++;
        return route.abort();
      }
      if (endpoint === '/admin/api/refpro/health' || endpoint === '/api/refpro/health' && healthHtml) {
        return route.fulfill({status:200, contentType:'text/html', body:'<!doctype html><title>RefPro</title>'});
      }
      if (endpoint === '/api/refpro/health') return route.fulfill({json: {healthSchema:1, workerVersion:'fixture-worker-version', deb: true, quotas: {
        calendar: {used: 1, limit: 250}, deb: {used: 1, limit: 30}
      },
        schedule:{accessEnabled:true,browserWorkerConfigured:true,browserScheduleSources:1,legacyEndpoints:['schedule','results'],
          settings:{dailyLimit:50,queueLimit:40,intervalMinutes:5},
          progress:{upstream:{reachability:'reachable',authentication:'confirmed'},loadedGames:68,scheduleAt:Date.now(),
            competitions:[{org:'DEB',league:'DNL',division:'Division 1',scheduleAt:Date.now(),resultIssue:{code:'DEB_FORMAT',message:'Ergebnisantwort nicht lesbar.'}}]}},
        browserRun: {state: 'exhausted', usedSeconds: 612, limitSeconds: 600, activeSessions: 0, maximumSessions: 3}
      }});
      if (endpoint === '/api/refpro/deb/settings') {
        assert.equal(route.request().method(),'PUT');
        assert.deepEqual(route.request().postDataJSON(),{dailyLimit:50,queueLimit:35,intervalMinutes:5});
        return route.fulfill({json:route.request().postDataJSON()});
      }
      if (endpoint.endsWith('/logos')) {
        const ids = route.request().postDataJSON().clubs;
        const logos = context === logoContext && ids.includes('bad-toelz') ? [{id:'bad-toelz', asset:RefProDebLogos['bad-toelz'].asset,
          data:originalImage, refresh:Date.now() + 3600000, until:Date.now() + 86400000}] : [];
        deliveredLogos += logos.length;
        return route.fulfill({json:{logos}});
      }
      if (endpoint.endsWith('/deb/feed')) { debReads++; return route.fulfill({json: {coverage:{from:'2026-09-01', to:'2027-02-01', complete:true}, games: [{
        id: 'fixture-official', date: '2026-09-10', time: '19:30', league: 'DEB U17', home: 'Testheim', away: 'Testgast',
        status: 'Beendet', hs: 4, as: 3, finish: 'SO', periods: [[1, 0], [1, 2], [1, 1]],
        source: 'https://deb-online.live/spielbericht/?gameId=fixture'
      }, {
        id:'future-oberliga', date:'2027-01-08', time:'19:35', league:'DEB Oberliga Süd', org:'DEB', phase:'Hauptrunde',
        home:'Kalender Heim', away:'Kalender Gast', venue:'Eisstadion Bad Tölz', city:'Bad Tölz',
        source:'https://deb-online.live/spielbericht/?gameId=future-oberliga'
      }, {
        id:'future-dnl', date:'2027-01-09', time:'19:30', league:'DEB DNL', division:'Division 2', age:'U20',
        home:'EC Bad Tölz', away:'EV Füssen', venue:'Eisstadion Bad Tölz', city:'Bad Tölz',
        source:'https://deb-online.live/spielbericht/?gameId=future-dnl'
      }, {
        id:'same-arena-u17', date:'2027-01-09', time:'19:30', league:'DEB U17', age:'U17',
        home:'EC Bad Tölz', away:'EV Füssen', venue:'Eisstadion Bad Tölz', city:'Bad Tölz',
        source:'https://deb-online.live/spielbericht/?gameId=same-arena-u17'
      }, {
        id:'same-arena-reserve', date:'2027-01-09', time:'19:33', league:'BEV U20', age:'U20', division:'Bayernliga',
        home:'EC Bad Tölz II', away:'EV Füssen II', venue:'Eisstadion Bad Tölz', city:'Bad Tölz',
        source:'https://deb-online.live/spielbericht/?gameId=same-arena-reserve'
      }]}}); }
      if (endpoint.endsWith('/calendar')) return route.fulfill({json: {ics: [
        'BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:fixture-ics@example.invalid',
        'DTSTART:20270108T193000', 'SUMMARY:Kalender Heim – Kalender Gast',
        'X-EASYREF-ROLE:HSR', 'X-EASYREF-SYSTEM:4',
        'LOCATION:Eisstadion Bad Tölz', 'END:VEVENT', 'BEGIN:VEVENT', 'UID:club-fixture@example.invalid',
        'DTSTART:20270109T193000', 'SUMMARY:Tölzer Löwen U20 – EV Füssen', 'END:VEVENT', 'END:VCALENDAR'
      ].join('\r\n')}});
      return route.fulfill({json: {success: true, games: [], competitions: [], divisions: []}});
    });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    clickConfirm(page);
    return {context, page};
  }

  try {
    const mobile = await device({...devices['iPhone 13'], defaultBrowserType: 'chromium'});
    const {page} = mobile;
    await mobile.context.addInitScript(() => {
      if (localStorage.getItem('fixture-installed')) return;
      localStorage.setItem('fixture-installed', '1');
      localStorage.setItem('referee-pro-v1', JSON.stringify({
        profile: {name: 'Fiktive Testperson', street: 'Teststraße 1', city: '12345 Musterstadt', season: '2026/27',
          routeKey: 'fiktiver-alter-schluessel', cost: 0.30},
        rates: {}, coaches: [], rules: [], games: [{id: 'legacy-game', season: '2026/27', date: '2026-09-10', time: '19:30', fee: 100,
          status: 'Absolviert', venue: 'Eisstadion Bad Tölz', feeConfirmed: true, home: 'Testheim', away: 'Testgast', league: 'DEB U17', km: 50, hours: 2}],
        receipts: [{id: 'old-receipt', number: 'ALT-01', net: 111, g: {id: 'legacy-game', home: 'Testheim', away: 'Testgast', date: '2026-09-10', fee: 100}, p: {name: 'Fiktiv'}}]
      }));
    });
    await login(page, url, 'a');
    await visible(page.locator('#nav button').first());
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await nav(page, 'Profil');
    await page.getByRole('button', {name: 'Lokale Daten übernehmen'}).click();
    await page.waitForFunction(() => db.games.some(game => game.id === 'legacy-game'));
    await page.getByRole('button', {name: 'Jetzt abgleichen'}).click();
    await waitSynced(page);
    assert.ok(!JSON.stringify(fixture.snapshots.get(ids.a)).includes('fiktiver-alter-schluessel'));
    assert.equal(fixture.snapshots.get(ids.a).snapshot.db.receipts[0].net, 111);
    const defaults = page.locator('#rp17-assignment-defaults');
    const debClasses = defaults.locator('optgroup[label="DEB"]');
    assert.deepEqual(await debClasses.locator('option').allTextContents(), [
      'Oberliga','DNL Division 1','DNL Division 2','DNL Division 3','U17 Division 1','U17 Division 2','U15','DFEL'
    ]);
    assert.deepEqual((await defaults.locator('optgroup[label="BEV"] option').allTextContents()).slice(0,3),
      ['Bayernliga Senioren','Landesliga Senioren','Bezirksliga Senioren']);
    await defaults.getByLabel('Spielklasse').selectOption('DEB U17 Division 2');
    assert.deepEqual(await defaults.getByLabel('Standardsystem').locator('option').allTextContents(),
      ['System wählen','2-Mann-System','3-Mann-System']);
    await defaults.getByLabel('Standardsystem').selectOption('2');
    assert.deepEqual(await defaults.getByLabel('Standardfunktion').locator('option').allTextContents(),
      ['Funktion wählen','Schiedsrichter']);
    await defaults.getByLabel('Standardfunktion').selectOption('Schiedsrichter');
    await defaults.getByRole('button', {name:'Standardeinsatz speichern'}).click();
    await visible(defaults.getByText('DEB U17 Division 2 · 2-Mann-System · Schiedsrichter', {exact:false}));
    await defaults.getByLabel('Spielklasse').selectOption('DEB DNL Division 2');
    await defaults.getByLabel('Standardsystem').selectOption('3');
    await defaults.getByLabel('Standardfunktion').selectOption('Linienrichter');
    await defaults.getByRole('button', {name:'Standardeinsatz speichern'}).click();
    await visible(defaults.getByText('DEB DNL Division 2 · 3-Mann-System · Linienrichter', {exact:false}));

    await nav(page, 'Spiele');
    await page.getByRole('button', {name: 'Vergangene Spiele'}).click();
    await page.getByRole('button', {name: 'Mit DEB LIVE abgleichen'}).click();
    await visible(page.getByText('Drittel · 1:0 · 1:2 · 1:1'));
    await visible(page.getByText('Penaltyschießen', {exact: false}));
    const finishedCard = page.locator('#glist [data-game-card]').filter({hasText:'Testheim'});
    await visible(finishedCard.getByRole('link',{name:'Offizieller Spielbericht'}));
    assert.equal(await finishedCard.getByRole('button',{name:'Abrechnung erstellen'}).isVisible(),false);
    await finishedCard.getByText('Einsatzdetails',{exact:true}).click();
    await visible(finishedCard.getByRole('button',{name:'Abrechnung erstellen'}));
    await finishedCard.getByText('Einsatzdetails',{exact:true}).click();
    await finishedCard.locator('.rp17-score-team').first().click();
    const details = page.locator('#modal');
    await visible(details.getByRole('heading', {name:'Spieldetails'}));
    assert.equal(new URL(await details.getByRole('link', {name:'Offizieller Spielbericht'}).getAttribute('href')).searchParams.get('gameId'), 'fixture');
    assert.doesNotMatch(await details.innerText(), /https:\/\/|Offizielle Spiel-ID/);
    await details.getByText('Weitere Aktionen', {exact:true}).click();
    await details.getByRole('button', {name:'Ergebnis bearbeiten'}).click();
    assert.equal(await details.getByLabel('Offizielle Spiel-ID').count(), 0);
    await details.getByRole('button', {name:'Schließen', exact:true}).click();
    const before = debReads;
    await page.getByRole('button', {name: 'Mit DEB LIVE abgleichen'}).click();
    await visible(page.getByText('Keine offenen Ergebnisse zum Abgleich.'));
    assert.equal(debReads, before);
    await page.getByRole('button', {name: 'EasyRef – Spiele abrufen'}).click();
    await page.getByRole('button', {name: 'EasyRef-Link im Profil hinterlegen'}).click();
    await page.getByRole('button', {name: 'EasyRef-Link bearbeiten'}).click();
    await page.getByLabel('Persönlicher EasyRef-Link (optional)', {exact:true}).fill('https://easyref.gamepitch.net/fixture.ics');
    await page.locator('#rp17-profile-form').getByRole('button', {name:'Speichern',exact:true}).click();
    await visible(page.getByText('Profil gespeichert.',{exact:true}));
    await nav(page,'Spiele');
    await page.getByRole('button', {name: 'EasyRef – Spiele abrufen'}).click();
    await visible(page.getByRole('heading', {name: 'EasyRef-Einteilungen prüfen'}));
    await visible(page.getByText('2 neu · 0 vorhanden · 0 geändert'));
    const secondAssignment = page.getByRole('checkbox', {name: 'Tölzer Löwen U20 – EV Füssen übernehmen'});
    const firstAssignment = page.getByRole('checkbox', {name: 'Kalender Heim – Kalender Gast übernehmen'});
    await visible(page.getByText('DEB Oberliga Süd', {exact:false}).first());
    await secondAssignment.uncheck();
    await visible(page.getByRole('button', {name: 'Auswahl übernehmen'}));
    await firstAssignment.uncheck();
    assert.ok(await page.locator('[data-easyref-submit]').isDisabled());
    await firstAssignment.check();
    await secondAssignment.check();
    await page.getByLabel('Offizielles Spiel auswählen').selectOption('deb-online.live:future-dnl');
    await page.getByRole('button', {name: 'Alle übernehmen'}).click();
    await page.waitForFunction(() => db.games.some(game => game.calendarUid === 'fixture-ics@example.invalid' &&
      game.address17?.postalCode === '83646' && game.address17?.houseNumber === '2' && game.fee === 315 &&
      game.officialId15 === 'future-oberliga'));
    const distancePrompt = page.locator('#modal');
    await visible(distancePrompt.getByRole('heading',{name:'Neuer Spielort erkannt – bitte Entfernung hinterlegen.'}));
    const promptMap = new URL(await distancePrompt.getByRole('link',{name:'Route berechnen · Google Maps'}).first().getAttribute('href'));
    assert.equal(promptMap.searchParams.has('origin'),false);
    assert.match(promptMap.searchParams.get('destination'),/83646 Bad Tölz/);
    await distancePrompt.getByLabel('Kilometer',{exact:true}).first().fill('24');
    await visible(distancePrompt.getByText('48 km gesamt',{exact:false}));
    await distancePrompt.getByRole('button',{name:'Später erledigen'}).click();
    await visible(page.getByRole('heading',{name:'Offene Aufgaben'}));
    await page.addLocatorHandler(page.locator('#modal').getByRole('button',{name:'Später erledigen'}),button=>button.click(),{noWaitAfter:true});
    await page.getByRole('button', {name: 'Einteilung', exact: true}).click();
    const knownClubs = page.locator('#glist .card').filter({hasText: 'Tölzer Löwen U20'});
    await visible(knownClubs);
    assert.equal(await knownClubs.locator('.rp17-club-placeholder').count(), 2);
    assert.equal(await knownClubs.locator('img').count(), 0);
    await knownClubs.getByRole('button', {name: 'Bearbeiten'}).click();
    const appleDirections = page.getByRole('link', {name: 'Route mit Apple Karten'});
    await visible(appleDirections);
    const pairing = page.locator('#rp17-game-form');
    assert.equal(await pairing.getByLabel('Honorar €', {exact:true}).inputValue(), '135');
    assert.equal(await pairing.getByLabel('Schiedsrichtersystem').inputValue(), '3');
    assert.equal(await pairing.getByLabel('Funktion', {exact:true}).inputValue(), 'Linienrichter');
    await pairing.getByLabel('Funktion', {exact:true}).selectOption('Hauptschiedsrichter');
    assert.equal(await pairing.getByLabel('Honorar €', {exact:true}).inputValue(), '240');
    await pairing.getByLabel('Schiedsrichtersystem').selectOption('4');
    assert.equal(await pairing.getByLabel('Honorar €', {exact:true}).inputValue(), '160');
    await pairing.getByLabel('Schiedsrichtersystem').selectOption('2');
    assert.equal(await pairing.getByLabel('Funktion', {exact:true}).inputValue(), '');
    await pairing.getByLabel('Funktion', {exact:true}).selectOption('Schiedsrichter');
    assert.equal(await pairing.getByLabel('Honorar €', {exact:true}).inputValue(), '250');
    assert.ok(new URL(await appleDirections.getAttribute('href')).searchParams.get('daddr').includes('83646 Bad Tölz'));
    assert.equal(await appleDirections.getAttribute('class'), 'btn');
    await page.evaluate(() => closeModal());
    assert.deepEqual(await page.evaluate(() => {
      const row = db.games.find(g => g.calendarUid === 'club-fixture@example.invalid');
      return [row.homeClub17, row.awayClub17, row.address17.postalCode, row.result15 ?? null, row.officialId15];
    }), ['bad-toelz', 'fuessen', '83646', null, 'future-dnl']);
    await page.locator('#glist .card').filter({hasText: 'Kalender Heim'}).getByRole('button', {name: 'Bearbeiten'}).click();
    assert.equal(await page.getByLabel('Hin- und Rückfahrt km', {exact: true}).inputValue(), '50');
    assert.equal(await page.getByLabel('Hinfahrt (km)', {exact: true}).inputValue(), '');
    await visible(page.getByText('Vorschlag übernommen · 50 km · aus einem früheren Spiel.'));
    await page.getByRole('button', {name: 'Abbrechen', exact: true}).click();

    await nav(page, 'Profil');
    const profile = page.locator('#rp17-profile-form');
    const saveProfile = profile.getByRole('button', {name: 'Speichern', exact: true});
    const taxField = profile.getByLabel('Steuer-Nr. / USt-ID (optional)');
    const calendarField = profile.getByLabel('Persönlicher EasyRef-Link (optional)');
    const editTax = profile.getByRole('button', {name: 'Steuerangabe bearbeiten'});
    const editCalendar = profile.getByRole('button', {name: 'EasyRef-Link bearbeiten'});
    const unexpectedEmail = 'autofill@example.invalid', unexpectedPassword = 'Test-Autofill-Passwort-123!';
    assert.equal(await profile.getAttribute('autocomplete'), 'off');
    assert.equal(await profile.locator('input[type="password"]').count(), 0);
    assert.equal(await calendarField.inputValue(), 'Link gespeichert');
    await taxField.evaluate((input, value) => { input.value = value; }, unexpectedEmail);
    await calendarField.evaluate((input, value) => { input.value = value; }, unexpectedPassword);
    await saveProfile.click();
    await visible(profile.getByText('Profil gespeichert.'));
    assert.equal(await calendarField.inputValue(), 'Link gespeichert');
    await page.getByRole('button', {name: 'Jetzt abgleichen'}).click();
    await waitSynced(page);
    const snapshot = () => fixture.snapshots.get(ids.a).snapshot.db;
    assert.equal(snapshot().calendar17, 'https://easyref.gamepitch.net/fixture.ics');
    assert.ok(!JSON.stringify(snapshot()).includes(unexpectedPassword));
    assert.ok(!JSON.stringify(snapshot()).includes(unexpectedEmail));
    await editTax.click();
    await taxField.fill(unexpectedEmail);
    await editCalendar.click();
    await calendarField.fill(unexpectedPassword);
    await saveProfile.click();
    await visible(profile.getByText('Bitte gib eine gültige Steuer-Nr.', {exact: false}));
    await visible(profile.getByText('Bitte füge einen gültigen EasyRef-Kalenderlink', {exact: false}));
    await taxField.fill('DE123456789');
    await calendarField.fill('webcal://easyref.gamepitch.net/profile.ics');
    await profile.getByLabel('Kontakt-E-Mail (optional)').fill('contact@example.invalid');
    await saveProfile.click();
    await visible(profile.getByText('Profil gespeichert.'));
    await page.getByRole('button', {name: 'Jetzt abgleichen'}).click();
    await waitSynced(page);
    assert.equal(snapshot().calendar17, 'https://easyref.gamepitch.net/profile.ics');
    assert.equal(snapshot().profile.taxId, 'DE123456789');
    assert.ok(!JSON.stringify(snapshot()).includes(unexpectedPassword));
    assert.ok(!JSON.stringify(snapshot()).includes(unexpectedEmail));
    await editTax.click();
    await taxField.fill('   ');
    await profile.getByRole('button',{name:'EasyRef-Link entfernen',exact:true}).click();
    await profile.getByLabel('Kontakt-E-Mail (optional)').fill('');
    await saveProfile.click();
    await visible(profile.getByText('Profil gespeichert.'));
    await page.getByRole('button', {name: 'Jetzt abgleichen'}).click();
    await waitSynced(page);
    assert.equal(snapshot().calendar17, undefined);
    assert.equal(snapshot().profile.taxId, '');
    assert.equal(snapshot().profile.email, '');

    await nav(page, 'Finanzen');
    await page.getByRole('button', {name: 'Ausgabe erfassen'}).click();
    await page.getByLabel('Bezeichnung', {exact: true}).fill('Fiktiver Lehrgang');
    await page.getByLabel('Datum (optional)', {exact: true}).fill('2026-09-12');
    await page.getByLabel('Betrag €', {exact: true}).fill('20');
    await page.getByLabel('Beleg als Datei auswählen').setInputFiles({
      name: 'fiktiver-beleg.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n% Fiktiver Beleg\n%%EOF')
    });
    fixture.failNext();
    await page.getByRole('dialog').getByRole('button', {name: 'Speichern', exact: true}).click();
    await nav(page, 'Profil');
    await visible(page.getByText('Der Abgleich wird wiederholt.', {exact: false}));
    await page.getByRole('button', {name: 'Jetzt abgleichen'}).click();
    await waitSynced(page);
    assert.equal(fixture.blobs.size, 1);

    const pc = await device({viewport: {width: 1366, height: 900}});
    const pcPrompt = pc.page.locator('#modal').getByRole('button',{name:'Später erledigen'});
    // A successful dismissal can be followed by a different task using the same button label.
    await pc.page.addLocatorHandler(pcPrompt,button=>button.click(),{noWaitAfter:true});
    await login(pc.page, url, 'a');
    await visible(pc.page.locator('#nav button').first());
    await nav(pc.page, 'Profil');
    await waitSynced(pc.page);
    await visible(pc.page.locator('#rp17-assignment-defaults').getByText('DEB DNL Division 2 · 3-Mann-System · Linienrichter', {exact:false}));
    await pc.page.waitForFunction(() => db.games.some(game => game.id === 'legacy-game') && db.expenses?.length === 1);
    await nav(pc.page, 'Finanzen');
    await pc.page.locator('#rp17-tax-year').selectOption('2026');
    const pdf = pc.page.waitForEvent('download');
    await pc.page.getByRole('button', {name: 'PDF speichern'}).click();
    const pdfFile = await pdf;
    assert.equal(pdfFile.suggestedFilename(), 'RefPro-Steuerbericht-2026.pdf');
    assert.match((await fs.readFile(await pdfFile.path())).subarray(0, 7).toString(), /%PDF-1/);
    const xlsx = pc.page.waitForEvent('download');
    await pc.page.getByRole('button', {name: 'Excel exportieren'}).click();
    const xlsxFile = await xlsx;
    assert.equal(xlsxFile.suggestedFilename(), 'RefPro-Steuerbericht-2026.xlsx');
    if (process.env.REFPRO_TEST_ARTIFACTS) {
      await fs.mkdir(process.env.REFPRO_TEST_ARTIFACTS, {recursive: true});
      await pdfFile.saveAs(path.join(process.env.REFPRO_TEST_ARTIFACTS, pdfFile.suggestedFilename()));
      await xlsxFile.saveAs(path.join(process.env.REFPRO_TEST_ARTIFACTS, xlsxFile.suggestedFilename()));
      await page.screenshot({path: path.join(process.env.REFPRO_TEST_ARTIFACTS, 'mobile.png')});
      await pc.page.screenshot({path: path.join(process.env.REFPRO_TEST_ARTIFACTS, 'desktop.png')});
    }
    const xlsxBytes = await fs.readFile(await xlsxFile.path());
    assert.equal(xlsxBytes.subarray(0, 2).toString(), 'PK');
    const workbook = await pc.page.evaluate(data => {
      const archive = fflate.unzipSync(Uint8Array.from(data));
      return Object.fromEntries(Object.entries(archive).map(([key, buffer]) => [key, fflate.strFromU8(buffer)]));
    }, [...xlsxBytes]);
    assert.match(workbook['xl/workbook.xml'], /Fahrtennachweis/);
    assert.match(workbook['xl/worksheets/sheet2.xml'], /Testheim/);
    assert.match(workbook['xl/worksheets/sheet5.xml'], /Fiktiver Lehrgang/);
    assert.match(workbook['xl/worksheets/sheet6.xml'], /fiktiver-beleg.pdf/);
    const receiptButton = pc.page.locator('.rp13-exp-row').filter({hasText: 'Fiktiver Lehrgang'}).getByRole('button');
    await receiptButton.click();
    const receipt = pc.page.waitForEvent('download');
    await pc.page.getByRole('button', {name: 'Beleg öffnen'}).click();
    assert.match((await fs.readFile(await (await receipt).path())).toString(), /Fiktiver Beleg/);
    await pc.page.getByRole('button', {name: 'Abbrechen', exact: true}).click();

    // An open app can still queue edits offline while new navigation uses the network.
    await mobile.context.setOffline(true);
    await page.waitForFunction(() => !navigator.onLine);
    await page.evaluate(() => { db.games.find(game => game.id === 'legacy-game').fee = 140; save(); });
    await pc.page.evaluate(() => { db.games.find(game => game.id === 'legacy-game').fee = 160; save(); });
    await nav(pc.page, 'Profil');
    await pc.page.getByRole('button', {name: 'Jetzt abgleichen'}).click();
    await waitSynced(pc.page);
    assert.equal(fixture.snapshots.get(ids.a).snapshot.db.games.find(game=>game.id==='legacy-game').fee,160);
    await mobile.context.setOffline(false);
    await nav(page, 'Profil');
    await page.getByRole('button', {name: 'Jetzt abgleichen'}).click();
    await page.getByRole('button', {name: 'Konflikte prüfen'}).click();
    await page.getByText('Dieses Gerät · 140', {exact: false}).click();
    await page.getByRole('button', {name: 'Auswahl übernehmen'}).click();
    await waitSynced(page);
    assert.equal(fixture.snapshots.get(ids.a).snapshot.db.games[0].fee, 140);
    assert.equal(fixture.snapshots.get(ids.a).snapshot.db.receipts[0].net, 111);

    await nav(page, 'Spiele');
    await page.getByRole('button', {name: '+ Spiel hinzufügen'}).click();
    await page.getByRole('button', {name:'Manuell hinzufügen'}).click();
    const tripModal = page.getByRole('dialog');
    await tripModal.getByLabel('Heimmannschaft').fill('Route Heim');
    await tripModal.getByLabel('Gastmannschaft').fill('Route Gast');
    await tripModal.getByLabel('Eishalle', {exact: true}).fill('Test-Eishalle');
    await tripModal.getByLabel('Straße', {exact: true}).fill('Hallengasse');
    await tripModal.getByLabel('Hausnummer', {exact: true}).fill('12');
    await tripModal.getByLabel('PLZ', {exact: true}).fill('14532');
    await page.getByRole('button', {name: 'Kleinmachnow', exact: true}).click();
    assert.equal(await tripModal.getByLabel('Ort', {exact: true}).inputValue(), 'Kleinmachnow');
    await tripModal.getByLabel('Hinfahrt (km)', {exact: true}).fill('42.5');
    await tripModal.getByLabel('Rückfahrt (km)', {exact: true}).fill('45.5');
    await tripModal.getByLabel('Fahrzeit hin (Min.)', {exact: true}).fill('40');
    await tripModal.getByLabel('Fahrzeit zurück (Min.)', {exact: true}).fill('42');
    assert.equal(await tripModal.getByLabel('Hin- und Rückfahrt km', {exact: true}).inputValue(), '88');
    assert.equal(await tripModal.getByLabel('Geplante Fahrzeit (optional)', {exact: true}).inputValue(), '82 Minuten');
    assert.ok(await tripModal.getByLabel('Als persönliche Standardstrecke speichern').isChecked());
    await tripModal.getByRole('button', {name: 'Speichern', exact: true}).click();
    assert.equal(await page.evaluate(() => db.games.find(game => game.home === 'Route Heim').route17.inboundKm), 45.5);

    await nav(page, 'Profil');
    await page.getByRole('button', {name: 'Jetzt abgleichen'}).click();
    await waitSynced(page);
    const trips = () => fixture.snapshots.get(ids.a).snapshot.db.personalRoutes17;
    assert.equal(trips()[0].totalKm, 88);
    assert.equal(trips()[0].minutes, 82);
    assert.equal(await page.evaluate(() => RefProData.gameFinance(db.games.find(g => g.home === 'Route Heim')).travel), 26.4);
    await nav(pc.page, 'Profil');
    await pc.page.getByRole('button', {name: 'Jetzt abgleichen'}).click();
    await waitSynced(pc.page);
    await visible(pc.page.locator('#rp17-personal-routes').getByRole('heading', {name: 'Test-Eishalle'}));

    await nav(pc.page, 'Spiele');
    await pc.page.getByRole('button', {name: '+ Spiel hinzufügen'}).click();
    await pc.page.getByRole('button', {name:'Manuell hinzufügen'}).click();
    const pcTrip = pc.page.getByRole('dialog');
    await pcTrip.getByLabel('Heimmannschaft').fill('Abweichung Heim');
    await pcTrip.getByLabel('Eishalle', {exact: true}).fill('Test-Eishalle');
    await pcTrip.getByLabel('Straße', {exact: true}).fill('Hallengasse');
    await pcTrip.getByLabel('Hausnummer', {exact: true}).fill('12');
    await pcTrip.getByLabel('PLZ', {exact: true}).fill('14532');
    await pcTrip.getByLabel('Ort', {exact: true}).fill('Kleinmachnow');
    assert.equal(await pcTrip.getByLabel('Rückfahrt (km)', {exact: true}).inputValue(), '45.5');
    await pc.page.evaluate(() => { window.open = url => { window.openedMap = url; }; });
    await pcTrip.getByRole('button', {name: 'Route in Google Maps öffnen'}).click();
    const map = new URL(await pc.page.evaluate(() => window.openedMap));
    assert.equal(map.origin, 'https://www.google.com');
    assert.match(map.searchParams.get('destination'), /Hallengasse 12/);
    assert.equal(await pcTrip.getByLabel('Als persönliche Standardstrecke speichern').isChecked(), false);
    await pcTrip.getByLabel('Hin- und Rückfahrt km', {exact: true}).fill('99');
    await pcTrip.getByRole('button', {name: 'Speichern', exact: true}).click();
    assert.equal(await pc.page.evaluate(() => db.games.find(g => g.home === 'Abweichung Heim').km), 99);
    assert.equal(await pc.page.evaluate(() => db.personalRoutes17[0].totalKm), 88);

    await pc.page.getByRole('button', {name: '+ Spiel hinzufügen'}).click();
    await pc.page.getByRole('button', {name:'Manuell hinzufügen'}).click();
    await pcTrip.getByLabel('Heimmannschaft').fill('Ohne Strecke Heim');
    await pcTrip.getByLabel('Eishalle', {exact: true}).fill('SAP Garden');
    await pcTrip.getByRole('button', {name: /SAP Garden.*80809 München/}).click();
    assert.equal(await pcTrip.getByLabel('Hausnummer', {exact: true}).inputValue(), '4');
    await pcTrip.getByRole('button', {name: 'Speichern', exact: true}).click();

    await nav(pc.page, 'Profil');
    const profileEditor = pc.page.locator('#rp17-profile-form');
    await profileEditor.getByLabel('Hausnummer', {exact: true}).fill('47');
    await profileEditor.getByRole('button', {name: 'Speichern', exact: true}).click();
    const savedRoute = pc.page.locator('#rp17-personal-routes article').filter({hasText: 'Test-Eishalle'});
    await visible(savedRoute.getByText('Überprüfen · Heimatadresse geändert'));
    await pc.page.getByRole('button', {name: 'Jetzt abgleichen'}).click();
    await waitSynced(pc.page);
    await page.getByRole('button', {name: 'Jetzt abgleichen'}).click();
    await waitSynced(page);
    await visible(page.locator('#rp17-personal-routes article').filter({hasText: 'Test-Eishalle'}).getByText('Überprüfen · Heimatadresse geändert'));
    assert.equal(await page.evaluate(() => db.games.find(g => g.home === 'Route Heim').km), 88);
    assert.equal(await page.evaluate(() => db.games.find(g => g.id === 'legacy-game').km), 50);
    await nav(page, 'Spiele');
    await page.getByRole('button', {name: '+ Spiel hinzufügen'}).click();
    await page.getByRole('button', {name:'Manuell hinzufügen'}).click();
    await tripModal.getByLabel('Eishalle', {exact: true}).fill('Test-Eishalle');
    await tripModal.getByLabel('Straße', {exact: true}).fill('Hallengasse');
    await tripModal.getByLabel('Hausnummer', {exact: true}).fill('12');
    await tripModal.getByLabel('PLZ', {exact: true}).fill('14532');
    await tripModal.getByLabel('Ort', {exact: true}).fill('Kleinmachnow');
    await visible(tripModal.getByText('Die gespeicherte Strecke gehört zu einer früheren Heimatadresse.', {exact: false}));
    assert.equal(await tripModal.getByLabel('Hin- und Rückfahrt km', {exact: true}).inputValue(), '');
    await tripModal.getByRole('button', {name: 'Abbrechen', exact: true}).click();
    await nav(page, 'Profil');

    await savedRoute.getByRole('button', {name: 'Strecke überprüfen'}).click();
    await pcTrip.getByLabel('Rückfahrt (km)', {exact: true}).fill('46.5');
    await pcTrip.getByRole('button', {name: 'Strecke speichern'}).click();
    await visible(savedRoute.getByText('89 km · 82 Minuten'));
    assert.equal(await savedRoute.getByText('Überprüfen · Heimatadresse geändert').count(), 0);
    await savedRoute.getByRole('button', {name: 'Strecke entfernen'}).click();
    assert.equal(await savedRoute.count(), 0);
    assert.equal(await pc.page.evaluate(() => db.games.find(g => g.home === 'Route Heim').km), 88);
    await pc.page.getByRole('button', {name: 'Jetzt abgleichen'}).click();
    await waitSynced(pc.page);
    assert.equal(retiredRequests, 0);

    // Real download and local import, including a calendar duplicate and a corrected date.
    await nav(page, 'Statistik');
    const templateReady = page.waitForEvent('download');
    await page.getByRole('button', {name: 'Excel-Mustervorlage herunterladen'}).click();
    const template = await templateReady;
    assert.equal(template.suggestedFilename(), 'RefPro-Importvorlage.xlsx');
    const originalTemplate = await fs.readFile(await template.path());
    const workbookParser = require('../assets/vendor/xlsx.js');
    const parsedTemplate = workbookParser.read(originalTemplate, {type: 'buffer'});
    assert.deepEqual(parsedTemplate.SheetNames, ['Spiele', 'Anleitung']);
    assert.equal(parsedTemplate.Sheets.Spiele.AB1.v, 'Notizen');
    await page.getByRole('button', {name: 'Bisherige Spiele importieren'}).click();
    await tripModal.getByLabel('Tabellendatei').setInputFiles({name: 'Muster.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: originalTemplate});
    await visible(tripModal.getByRole('heading', {name: 'Tabellenimport prüfen'}));
    assert.equal(await tripModal.locator('[data-import-advanced]').evaluate(el => el.open), false);
    assert.equal(await tripModal.getByRole('combobox').count(), 0);
    await tripModal.getByText('Erweiterte Einstellungen', {exact: true}).click();
    await visible(tripModal.getByText('Anleitung · Ausgeschlossen'));
    await tripModal.getByRole('button', {name: 'Abbrechen', exact: true}).click();

    await page.getByRole('button', {name: 'Bisherige Spiele importieren'}).click();
    await tripModal.getByLabel('Tabellendatei').setInputFiles({name: 'Historie.csv', mimeType: 'text/csv', buffer: Buffer.from([
      'Datum;Heim;Gast;Honorar;Kilometer;Fahrtkosten;Weitere Ausgaben;Drittelergebnisse;Ergebnis',
      '15.11.2025;Tölzer Löwen U20;EV Füssen;100,25;52,50;24,50;6,00;1:0 · 1:1 · 1:1;3:2',
      '08.01.2027;Kalender Heim;Kalender Gast;777;;;;;',
      '31.02.2025;Import Prüfung;Gast Kontrolle;35;;;;;',
      'Summe;;;912,25;;;;;'
    ].join('\n'))});
    await visible(tripModal.getByRole('heading', {name: 'Tabellenimport prüfen'}));
    await tripModal.getByText('Zuordnungen oder Einträge prüfen', {exact: false}).click();
    const duplicate = tripModal.locator('article').filter({hasText: 'Kalender Heim'});
    const existingId = await page.evaluate(() => db.games.find(g => g.calendarUid === 'fixture-ics@example.invalid').id);
    assert.equal(await duplicate.getByLabel('Übernahme').inputValue(), 'use:' + existingId);
    assert.equal(await duplicate.getByLabel('Spielhonorar (€)').inputValue(),'keep');
    const invalid = tripModal.locator('article').filter({hasText: 'Import Prüfung'});
    await visible(invalid.getByText('Spieldatum prüfen'));
    await invalid.getByRole('button', {name: 'Angaben korrigieren'}).click();
    assert.equal(await tripModal.locator('form input').count(), 1);
    await tripModal.getByLabel('Spieldatum', {exact: true}).fill('28.02.2025');
    await tripModal.getByRole('button', {name: 'Angaben übernehmen'}).click();
    await visible(tripModal.getByText('135,25', {exact: false}).first());
    const originalFee = await page.evaluate(() => db.games.find(g => g.calendarUid === 'fixture-ics@example.invalid').fee ?? null);
    await tripModal.getByRole('button', {name: 'Import bestätigen'}).click();
    assert.deepEqual(await page.evaluate(() => {
      const game = db.games.find(g => g.historyImport17 && g.home === 'Tölzer Löwen U20');
      return [game.fee, game.feeLocked, game.homeClub17, game.awayClub17, game.result15.periods, game.address17.postalCode,
        RefProData.gameFinance(game).travel, RP17Reports.report(2025).sections[1].rows.some(row => row[3] === 100.25)];
    }), [100.25, true, 'bad-toelz', 'fuessen', '1:0 · 1:1 · 1:1', '83646', 24.5, true]);
    assert.equal(await page.evaluate(() => db.games.find(g => g.calendarUid === 'fixture-ics@example.invalid').fee ?? null), originalFee);

    await page.getByRole('button', {name: 'Bisherige Spiele importieren'}).click();
    await tripModal.getByLabel('Tabellendatei').setInputFiles({name: 'Bestätigte Korrektur.csv', mimeType: 'text/csv',
      buffer: Buffer.from('Datum;Heim;Gast;Honorar\n08.01.2027;Kalender Heim;Kalender Gast;777')});
    await visible(tripModal.getByRole('heading', {name: 'Tabellenimport prüfen'}));
    await tripModal.getByText('Zuordnungen oder Einträge prüfen', {exact: false}).click();
    const correction = tripModal.locator('article').filter({hasText: 'Kalender Heim'});
    await correction.getByLabel('Übernahme').selectOption('use:' + existingId);
    assert.equal(await correction.getByLabel('Spielhonorar (€)').inputValue(),'keep');
    await correction.getByLabel('Spielhonorar (€)').selectOption('replace');
    await tripModal.getByRole('button', {name: 'Import bestätigen'}).click();
    assert.equal(await page.evaluate(() => db.games.find(g => g.calendarUid === 'fixture-ics@example.invalid').fee), 777);
    await page.getByText('Importverlauf', {exact: true}).click();
    const correctedBatch = page.getByText('Bestätigte Korrektur.csv', {exact: false}).locator('..');
    await correctedBatch.getByRole('button', {name: 'Import rückgängig machen'}).click();
    assert.equal(await page.evaluate(() => db.games.find(g => g.calendarUid === 'fixture-ics@example.invalid').fee ?? null), originalFee);
    await nav(page, 'Profil');
    await page.getByRole('button', {name: 'Jetzt abgleichen'}).click();
    await waitSynced(page);
    await pc.page.getByRole('button', {name: 'Jetzt abgleichen'}).click();
    await pc.page.waitForFunction(() => db.games.some(g => g.home === 'Import Prüfung' && g.date === '2025-02-28'));
    await nav(pc.page, 'Statistik');
    await pc.page.getByText('Importverlauf', {exact: true}).click();
    await pc.page.getByRole('button', {name: 'Import rückgängig machen'}).click();
    assert.equal(await pc.page.evaluate(() => db.games.filter(g => g.historyImport17).length), 0);
    await nav(pc.page, 'Profil');
    await pc.page.getByRole('button', {name: 'Jetzt abgleichen'}).click();
    await waitSynced(pc.page);
    await page.getByRole('button', {name: 'Jetzt abgleichen'}).click();
    await page.waitForFunction(() => db.historyImports17?.some(batch => batch.name === 'Historie.csv' && batch.undone));


    // A second device imports and undoes entries from a mixed workbook.
    await nav(pc.page, 'Statistik');
    const mixed = workbookParser.utils.book_new();
    for (const [sheet, rows] of [
      ['Spielübersicht', [['Spieldatum', 'Spielpaarung', 'Spiel-Nr.', 'Spielort'],
        ['05.10.2025', 'Tölzer Löwen – EV Füssen', 'RW15', 'Bad Tölz']]],
      ['Einnahmen', [['Datum', 'Spiel-Nr.', 'Betrag'], ['05.10.2025', 'RW15', 120], ['05.10.2025', 'RW15', 120]]],
      ['Fahrtenbuch', [['Datum', 'Spiel-Nr.', 'Kilometer'], ['05.10.2025', 'RW15', 80]]],
      ['Ausgaben', [['Datum', 'Art', 'Kosten'], ['08.10.2025', 'Test-Fortbildung', 45], ['Gesamtsumme', '', 45]]],
      ['Statistik', [['Monat', 'Einnahmen', 'Ausgaben'], ['Oktober', 120, 45]]]
    ]) workbookParser.utils.book_append_sheet(mixed, workbookParser.utils.aoa_to_sheet(rows), sheet);
    await pc.page.getByRole('button', {name: 'Bisherige Spiele importieren'}).click();
    await pcTrip.getByLabel('Tabellendatei').setInputFiles({name: 'Fiktive Arbeitsmappe.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(workbookParser.write(mixed, {type: 'buffer', bookType: 'xlsx'}))});
    await visible(pcTrip.getByRole('heading', {name: 'Tabellenimport prüfen'}));
    assert.equal(await pcTrip.getByRole('combobox').count(), 0);
    assert.equal(await pcTrip.locator('dt').allTextContents().then(names => names.join('|')),
      'Neue Spiele|Einnahmen|Kilometer|Fahrtkosten|Weitere Ausgaben|Überschuss');
    assert.match(await pcTrip.locator('dt', {hasText: 'Überschuss'}).locator('..').innerText(), /51,00/);
    await pcTrip.getByRole('button', {name: 'Import bestätigen'}).click();
    assert.deepEqual(await pc.page.evaluate(() => {
      const match = db.games.find(g => g.number === 'RW15');
      return [match.fee, match.km, match.homeClub17, db.expenses.filter(e => e.title === 'Test-Fortbildung').length,
        db.games.some(g => g.date === '2025-10-08')];
    }), [120, 80, 'bad-toelz', 1, false]);
    await nav(pc.page, 'Profil');
    await pc.page.getByRole('button', {name: 'Jetzt abgleichen'}).click();
    await waitSynced(pc.page);
    await page.getByRole('button', {name: 'Jetzt abgleichen'}).click();
    await page.waitForFunction(() => db.expenses.some(e => e.title === 'Test-Fortbildung'));
    await nav(page, 'Statistik');
    await page.getByText('Importverlauf', {exact: true}).click();
    await page.getByText('Fiktive Arbeitsmappe.xlsx', {exact: false}).locator('..')
      .getByRole('button', {name: 'Import rückgängig machen'}).click();
    assert.equal(await page.evaluate(() => db.expenses.some(e => e.title === 'Test-Fortbildung') ||
      db.games.some(g => g.number === 'RW15')), false);
    await nav(page, 'Profil');
    await page.getByRole('button', {name: 'Jetzt abgleichen'}).click();
    await waitSynced(page);

    await page.getByRole('button', {name: 'Abmelden', exact: true}).click();
    await page.waitForFunction(() => !localStorage.getItem('refpro-auth-v17') && !!document.querySelector('.rp17-login-call'));
    await login(page, url, 'b');
    await visible(page.locator('#nav button').first());
    await nav(page, 'Profil');
    await waitSynced(page);
    assert.equal(await page.evaluate(() => db.games.length), 0);
    assert.equal(await page.evaluate(() => db.personalRoutes17?.length ?? 0), 0);
    assert.equal(await page.evaluate(async () => (await allFiles15()).length), 0);
    await page.goto(url + '/admin/');
    await visible(page.getByText('Für diesen Bereich brauchst du ein aktives Administratorkonto.'));
    assert.equal(await page.getByRole('heading', {name: 'Benutzerverwaltung'}).count(), 0);

    const pending = await device({viewport: {width: 900, height: 700}});
    await login(pending.page, url, 'pending');
    await visible(pending.page.getByRole('heading', {name: 'Freischaltung ausstehend'}));
    assert.equal(await pending.page.locator('#nav button').count(), 0);

    const admin = await device({viewport: {width: 1280, height: 800}});
    await login(admin.page, url, 'admin');
    await visible(admin.page.locator('#nav button').first());
    await admin.page.goto(url + '/admin/');
    await visible(admin.page.getByRole('heading', {name: 'Administration'}));
    const pendingRow = admin.page.locator('.user').filter({hasText: 'pending@example.invalid'});
    await pendingRow.getByRole('button', {name: 'Freischalten'}).click();
    await visible(pendingRow.getByText('Freigeschaltet', {exact: false}));
    // A background account refresh can replace the pending view between the
    // administrator's approval and Playwright's click. Require the active UI either way.
    const activeNav=pending.page.locator('#nav button').first();
    const refreshAccount=pending.page.getByRole('button', {name:'Status prüfen'});
    if(await refreshAccount.isVisible()){
      try { await refreshAccount.click({timeout:5000}); }
      catch(error){ if(!await activeNav.isVisible())throw error; }
    }
    await visible(activeNav);
    const bRow = admin.page.locator('.user').filter({hasText: 'b@example.invalid'});
    await bRow.getByRole('button', {name: 'Sperren'}).click();
    await page.goto(url);
    await visible(page.getByRole('heading', {name: 'Konto gesperrt'}));

    await admin.page.getByRole('button', {name: 'Zentrale Inhalte'}).click();
    await visible(admin.page.getByText('DEB Oberliga Hauptrunde · 2026/27 · 4er-System', {exact: true}).first());
    await admin.page.getByLabel('Bereich', {exact: true}).selectOption('messages');
    await admin.page.getByRole('button', {name: 'Eintrag hinzufügen'}).click();
    await admin.page.getByLabel('Titel', {exact: true}).fill('Fiktive Testmitteilung');
    await admin.page.getByLabel('Nachricht', {exact: true}).fill('Eine Mitteilung zum Test.');
    await admin.page.getByRole('button', {name: 'Veröffentlichen', exact: true}).click();
    await visible(admin.page.getByText('Inhalte veröffentlicht.', {exact: false}));
    await admin.page.getByLabel('Bereich', {exact: true}).selectOption('clubs');
    const clubFilter=admin.page.locator('#content-filter');
    assert.equal(await clubFilter.getAttribute('aria-label'),'In diesem Bereich suchen');
    await clubFilter.fill('EV Füssen');
    const club = admin.page.locator('details.content-row').filter({has: admin.page.locator('summary', {hasText: /^EV Füssen ·/})});
    await club.locator('summary').first().click();
    await club.getByLabel('Logo hochladen', {exact: false}).setInputFiles(path.join(root, 'icon-192.png'));
    await visible(club.getByText('Originaldatei unverändert hinterlegt. Bitte Nutzungsrecht dokumentieren und bestätigen.'));
    await club.getByLabel('Offizielle Logoquelle').fill('https://deb-online.live/liga/herren/oberliga-sued/');
    await club.getByLabel('Geltungsbereich der Logofreigabe').selectOption('deb-platform');
    await club.getByLabel('Nachweis der Nutzungsberechtigung').fill('Schriftliche Testfreigabe');
    await club.getByLabel('Nutzung dieses Logos ist geklärt').check();
    await admin.page.getByLabel('Einzeln freigegebene Vereinslogos anzeigen').check();
    await admin.page.getByRole('button', {name: 'Veröffentlichen', exact: true}).click();
    await visible(admin.page.getByText('Inhalte veröffentlicht. Revision 2.'));
    await admin.page.getByLabel('Bereich', {exact:true}).selectOption('results');
    await admin.page.getByLabel('Nachweis der Nutzungsberechtigung für den Spielplan').fill('Fiktiver Nachweis für lokale Tests');
    await admin.page.getByLabel('Spielplandatei zum Entwurf hinzufügen').setInputFiles({name:'spielplan.csv', mimeType:'text/csv',
      buffer:Buffer.from('Spiel-ID;Datum;Spielbeginn;Heimmannschaft;Gastmannschaft;Liga;Verband;Wettbewerbsphase;Spielplanquelle\n' +
        'central-liga;16.01.2027;19:45;Zentraltest Heim;Zentraltest Gast;DNL Division 2;DEB;Hauptrunde;https://deb-online.live/liga/herren/u20-dnl/\n')});
    await visible(admin.page.getByText('1 offizielle Spielzeilen geladen.', {exact:false}));
    await admin.page.getByRole('button', {name:'Veröffentlichen', exact:true}).click();
    await visible(admin.page.getByText('Inhalte veröffentlicht. Revision 3.'));
    await pc.page.reload();
    await visible(pc.page.locator('#nav button').first());
    await nav(pc.page, 'Spiele');
    await pc.page.getByRole('button', {name: 'Einteilung', exact: true}).click();
    const vettedLogo = pc.page.locator('#glist .card').filter({hasText: 'Tölzer Löwen U20'}).locator('.rp17-club-badge img');
    await visible(vettedLogo);
    assert.equal(await vettedLogo.getAttribute('src'), originalImage);
    await pc.page.evaluate(() => {
      db.games.push({id:'vorhandener-import', calendarUid:'fixture-central-import', season:'2026/27', date:'2027-01-16', time:'19:45',
        home:'Zentraltest Heim', away:'Zentraltest Gast', status:'Eingeteilt', league:'Unbekannt', km:24, notes:'Bestehender Testvermerk'});
      save();
      go('Spiele');
    });
    await pc.page.getByRole('button', {name:'Liga und Honorar neu prüfen'}).click();
    const centralMatch = pc.page.locator('#glist .card').filter({hasText:'Zentraltest Heim'});
    await centralMatch.getByRole('button', {name:'Bearbeiten'}).click();
    const scheduleReview = pcTrip.locator('section').filter({has:pc.page.getByRole('heading', {name:'Offizielle Spielzuordnung'})});
    const scheduleMatches = scheduleReview.getByRole('button', {name:/DNL Division 2.*Hauptrunde.*19:45/i});
    assert.equal(await scheduleMatches.count(), 1, await scheduleReview.innerText());
    await scheduleMatches.click();
    await pc.page.waitForFunction(() => db.games.some(game => game.id === 'vorhandener-import' && game.officialId15 === 'central-liga' &&
      game.fee === 135 && game.notes === 'Bestehender Testvermerk' && game.km === 24));
    await pcTrip.getByRole('button', {name:'Abbrechen', exact:true}).click();
    await pc.page.locator('#glist .card').filter({hasText: 'Tölzer Löwen U20'}).getByRole('button', {name: 'Bearbeiten'}).click();
    assert.equal(await pcTrip.locator('.rp17-club-badge img').count(), 1);
    await pcTrip.getByRole('button', {name: 'Abbrechen', exact: true}).click();
    await nav(pc.page, 'Statistik');
    await visible(pc.page.getByRole('button', {name: /Zukünftige Einsätze/}));
    const standings = pc.page.locator('section.card').filter({has: pc.page.getByRole('heading', {name: 'Vereinsstatistik'})});
    await visible(standings.locator('li').filter({hasText: 'EV Füssen'}).locator('img'));
    logoContext = pending.page.context();
    await pending.page.evaluate(() => {
      db.games = [{id:'logo-test-game', date:'2027-01-08', time:'19:30', season, home:'Tölzer Löwen', away:'Fiktive Gäste', status:'Eingeteilt'}];
      go('Home');
    });
    const remoteLogo = pending.page.locator('#main [data-logo-club=bad-toelz] img');
    await visible(remoteLogo);
    assert.equal(await remoteLogo.getAttribute('src'), originalImage);
    assert.equal(deliveredLogos, 1);
    await nav(pending.page, 'Spiele');
    await visible(remoteLogo);
    assert.equal(deliveredLogos, 1);

    const rosenheimLocation = 'St?dtisches Eisstadion - 83022,Rosenheim,Jahnstraße 1,';
    const ics = ['BEGIN:VCALENDAR','VERSION:2.0','BEGIN:VEVENT','UID:address-fixture@example.invalid','DTSTART:20270118T193000',
      'SUMMARY:Adressimport Heim - Adressimport Gast','LOCATION:' + rosenheimLocation.replaceAll(',', '\\,'),
      'END:VEVENT','END:VCALENDAR'].join('\r\n');
    await nav(pc.page, 'Spiele');
    await pc.page.getByRole('button', {name:'EasyRef importieren'}).click();
    await pc.page.locator('input[accept=".ics,text/calendar"]').setInputFiles({name:'easyref.ics', mimeType:'text/calendar', buffer:Buffer.from(ics)});
    await pc.page.getByRole('button', {name:'Alle übernehmen'}).click();
    await pc.page.waitForFunction(() => db.games.some(game => game.calendarUid === 'address-fixture@example.invalid' &&
      game.venue === 'Städtisches Eisstadion' && game.address17?.postalCode === '83022' && game.address17?.city === 'Rosenheim'));
    await pc.page.evaluate(location => {
      const base = {date:'2027-01-19', time:'19:30', season:'2026/27', status:'Eingeteilt', league:'Unbekannt', away:'Testgast',
        venue:location, calendarLocation:location, km:42, fee:123, feeConfirmed:true, notes:'Bestehender Vermerk',
        city:'Rosenheim, Jahnstraße 1', address:'St?dtisches Eisstadion - 83022, Rosenheim, Jahnstraße 1, Deutschland',
        address17:{street:'St?dtisches Eisstadion -', houseNumber:'83022', postalCode:'', city:'Rosenheim, Jahnstraße 1', country:'Deutschland'}};
      db.games.push({...base, id:'legacy-address-a', calendarUid:'legacy-a', home:'Adresskorrektur Einzelspiel'},
        {...base, id:'legacy-address-b', calendarUid:'legacy-b', home:'Adresskorrektur Sammlung'},
        {...base, id:'custom-address', calendarUid:'custom-address', home:'Manuelle Korrektur', address:'Testweg 10, 83022 Rosenheim, Deutschland',
          address17:{street:'Testweg', houseNumber:'10', postalCode:'83022', city:'Rosenheim', country:'Deutschland'}});
      save();
      go('Spiele');
    }, rosenheimLocation);
    await pc.page.getByRole('button', {name:'Einteilung', exact:true}).click();
    await pc.page.locator('#glist .card').filter({hasText:'Adresskorrektur Einzelspiel'}).getByRole('button', {name:'Bearbeiten'}).click();
    const correctedFields = pcTrip.locator('[data-address=game]');
    for (const [label, expected] of [['Straße','Jahnstraße'], ['Hausnummer','1'], ['PLZ','83022'], ['Ort','Rosenheim']]) {
      assert.equal(await correctedFields.getByLabel(label, {exact:true}).inputValue(), expected);
    }
    assert.equal(await pcTrip.getByLabel('Eishalle', {exact:true}).inputValue(), 'Städtisches Eisstadion');
    await pcTrip.getByRole('button', {name:'Speichern', exact:true}).click();
    await pc.page.waitForFunction(() => db.games.find(game => game.id === 'legacy-address-a').address17.postalCode === '83022');
    await pc.page.getByRole('button', {name:'EasyRef-Stadionadressen korrigieren'}).click();
    await visible(pc.page.getByText('Eine Stadionadresse wurde korrigiert.'));
    assert.deepEqual(await pc.page.evaluate(() => db.games.filter(game => ['legacy-address-a','legacy-address-b','custom-address'].includes(game.id))
      .map(game => [game.address17.street,game.address17.houseNumber,Number(game.km),game.fee,game.notes])),
      [['Jahnstraße','1',42,123,'Bestehender Vermerk'], ['Jahnstraße','1',42,123,'Bestehender Vermerk'], ['Testweg','10',42,123,'Bestehender Vermerk']]);

    await pc.page.locator('#glist .card').filter({hasText:'Adressimport Heim'}).getByRole('button', {name:'Bearbeiten'}).click();
    const manualAssignment = pc.page.locator('#rp17-game-form');
    await manualAssignment.getByLabel('Spielklasse manuell auswählen').selectOption('DEB DNL Division 2');
    assert.equal(await manualAssignment.getByLabel('Altersklasse (optional)').inputValue(), 'U20');
    assert.equal(await manualAssignment.getByLabel('Division / Spielgruppe (optional)').inputValue(), 'Division 2');
    assert.equal(await manualAssignment.getByLabel('Schiedsrichtersystem').inputValue(), '3');
    assert.equal(await manualAssignment.getByLabel('Funktion', {exact:true}).inputValue(), 'Linienrichter');
    assert.equal(await manualAssignment.getByLabel('Honorar €', {exact:true}).inputValue(), '135');
    await manualAssignment.getByRole('button', {name:'Speichern', exact:true}).click();
    await pc.page.waitForFunction(() => db.games.some(game => game.calendarUid === 'address-fixture@example.invalid' &&
      game.competitionEdited17 && game.competitionAge17 === 'U20' && !game.officialId15 && game.fee === 135 && game.assignmentDefault17.role === 'Linienrichter'));

    await admin.page.getByRole('button', {name: 'Systemstatus'}).click();
    await visible(admin.page.getByText('Privater Speicher', {exact: true}));
    await visible(admin.page.getByText('Erreichbar · Worker-Version fixture-worker-version', {exact:true}));
    await visible(admin.page.getByText('Kalenderabrufe (RefPro, pro UTC-Tag)', {exact: true}));
    await visible(admin.page.getByText('Geladene Spiele im gemeinsamen Cache', {exact:true}));
    await visible(admin.page.getByText('1 geladen · 0 offen', {exact:true}));
    await admin.page.getByText('Abrufstatus je Wettbewerb', {exact:true}).click();
    await visible(admin.page.getByText(/Ergebnisantwort nicht lesbar/));
    assert.equal(await admin.page.getByText(/Routingabrufe|HeiGIT|Adressvorschläge/).count(), 0);
    await visible(admin.page.getByText('Browser Run · Heute (UTC)', {exact: true}));
    await visible(admin.page.getByText('10:12 Min. / 10:00 Min.', {exact: true}));
    await admin.page.getByLabel('Davon für die gemeinsame Warteschlange').fill('35');
    await admin.page.getByRole('button',{name:'Abrufkontingente speichern'}).click();
    await visible(admin.page.getByText('Abrufkontingente gespeichert.',{exact:true}));
    await admin.page.locator('#refresh-status').waitFor({state:'visible'});
    await admin.page.waitForFunction(() => !document.querySelector('#refresh-status').disabled);
    healthHtml = true;
    await admin.page.getByRole('button', {name:'Aktualisieren', exact:true}).click();
    await visible(admin.page.getByText(/Cloudflare Pages liefert an der API-Adresse eine Webseite.*PAGES_HTML_FALLBACK/));

    await nav(pc.page,'Spiele');
    await pc.page.removeLocatorHandler(pcPrompt);
    await pc.page.evaluate(() => {
      const base = {season:'2026/27',venue:'Testarena Nord',status:'Eingeteilt',
        address17:{street:'Nordweg',houseNumber:'4',postalCode:'14532',city:'Kleinmachnow',country:'Deutschland'},home:'Spielort Test',away:'Gast'};
      db.games.push({...base,id:'venue-group-1',calendarUid:'venue-group-1',date:'2027-01-28'},
        {...base,id:'venue-group-2',calendarUid:'venue-group-2',date:'2027-01-29'});
      save();
      RP17Trips.showPending();
    });
    const newDestination = pc.page.locator('#modal article').filter({hasText:'Testarena Nord'});
    assert.equal(await newDestination.count(),1);
    await newDestination.getByLabel('Kilometer',{exact:true}).fill('30');
    await visible(newDestination.getByText(/60 km gesamt/));
    await newDestination.getByRole('button',{name:'Speichern und für weitere Spiele übernehmen'}).click();
    await pc.page.waitForFunction(() => db.games.filter(game=>game.id.startsWith('venue-group-') && game.km === 60).length === 2);
    await pc.page.evaluate(() => closeModal());

    await nav(pc.page,'Statistik');
    await visible(pc.page.getByRole('heading',{name:'Spielorte',exact:true}));
    await pc.page.locator('.rp17-venue-stats').getByText('Filter',{exact:true}).click();
    await visible(pc.page.locator('.rp17-venue-stats').getByLabel('Kalenderjahr'));

    const auth = await device({viewport: {width: 760, height: 720}});
    await auth.page.goto(url);
    await auth.page.getByRole('button', {name: 'Registrieren'}).click();
    await auth.page.getByLabel('E-Mail-Adresse').fill('neu@example.invalid');
    await auth.page.getByLabel('Passwort', {exact: true}).fill('Testpasswort-123');
    await auth.page.getByRole('button', {name: 'Konto erstellen'}).click();
    await visible(auth.page.getByText('Prüfe dein Postfach', {exact: false}));
    assert.equal(fixture.registered, 1);
    await auth.page.getByRole('button', {name: 'Zur Anmeldung'}).click();
    await auth.page.getByRole('button', {name: 'Passwort vergessen'}).click();
    await auth.page.getByLabel('E-Mail-Adresse').fill('a@example.invalid');
    await auth.page.getByRole('button', {name: 'Link senden'}).click();
    await visible(auth.page.getByText('erhältst du einen Link', {exact: false}));
    assert.equal(fixture.recovered, 1);
    await auth.page.goto(url + '/?token_hash=fiktiver-link&type=recovery');
    await auth.page.getByRole('button', {name: 'Link bestätigen'}).click();
    await auth.page.getByLabel('Neues Passwort', {exact: true}).fill('NeuesTestpasswort-123');
    await auth.page.getByRole('button', {name: 'Passwort speichern'}).click();
    await visible(auth.page.locator('#nav button').first());
    assert.equal(fixture.passwordChanged, true);
    assert.deepEqual(errors, []);
  } finally {
    await Promise.all(contexts.map(context => context.close()));
    await browser.close();
    instance.close();
  }
});

test('imports a real legacy worker pairing through the shared cache and assigns the DNL fee', {timeout: 45_000}, async () => {
  const {default:worker, Budget} = await import('../worker/index.mjs');
  const {onRequest} = await import('../functions/api/refpro/[[path]].js');
  const budgetFixture = require('./worker-fixture.cjs');
  const original = global.fetch, originalNow = Date.now;
  let now = Date.UTC(2026, 11, 10, 10);
  Date.now = () => now;
  const raw = require('./fixtures/deb-live-22653-schedule.json');
  const results = require('./fixtures/deb-live-22653-results.json');
  const historical = results.games.find(row => row.finishCode === 'SO');
  const env = {SUPABASE_URL:'https://supabase.example.invalid', SUPABASE_PUBLISHABLE_KEY:'fixture', DEB_ACCESS_ENABLED:'true',
    DEB_UPSTREAM:'https://referee-pro-deb.reindlflorian2.workers.dev', DEB_UPSTREAM_TOKEN:'fixture-token',
    DEB_SCHEDULE_SOURCES:JSON.stringify({sources:[{url:raw.sourceUrl, org:'DEB', league:'DNL', age:'U20', division:'Division 1'}]}),
    BROWSER:{async fetch(endpoint) {
      assert.equal(new URL(endpoint).pathname, '/v1/limits');
      return Response.json({usedBrowserTimeSeconds:0, activeSessions:[], maxConcurrentSessions:2, allowedBrowserAcquisitions:1});
    }}};
  env.BUDGET = budgetFixture(Budget, env);
  const upstreamRequests = [];
  global.fetch = async (input, options) => {
    const target = new URL(input);
    if (target.hostname === 'supabase.example.invalid') return Response.json({status:'active', role:'referee', id:ids.a});
    assert.ok(['/schedule','/results'].includes(target.pathname));
    assert.equal(target.searchParams.get('url'), raw.sourceUrl);
    assert.equal(options.headers.Authorization,'Bearer fixture-token');
    upstreamRequests.push(target.pathname);
    return Response.json(target.pathname === '/results' ? results : raw);
  };
  const {instance, url} = await server();
  const executablePath = process.env.REFPRO_CHROMIUM || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
  const browser = await chromium.launch({executablePath, headless:true, args:['--no-sandbox']});
  try {
    const context = await browser.newContext({...devices['iPhone 13'], defaultBrowserType:'chromium'});
    const fixture = mocks();
    await context.route('https://ltvfbktnretrccmqotbv.supabase.co/**',fixture.intercept);
    await context.route('**/api/refpro/**',async route => {
      const target = new URL(route.request().url());
      if (!target.pathname.endsWith('/deb/feed')) return route.fulfill({json:{logos:[]}});
      const request = new Request(target,{headers:route.request().headers()});
      const result = await onRequest({request, env:{REFPRO_API_TEST:{fetch:forwarded => worker.fetch(forwarded,env,{})}}});
      return route.fulfill({status:result.status,headers:Object.fromEntries(result.headers),body:await result.text()});
    });
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date('2026-12-10T10:00:00Z'));
    await login(page,url,'a');
    clickConfirm(page);
    await page.addLocatorHandler(page.locator('#modal').getByRole('button',{name:'Später erledigen'}),button=>button.click(),{noWaitAfter:true});
    await visible(page.locator('#nav button').first());
    await nav(page,'Profil');
    const profile = page.locator('#rp17-assignment-defaults');
    await profile.getByLabel('Spielklasse',{exact:true}).selectOption('DEB DNL Division 1');
    await profile.getByLabel('Standardsystem').selectOption('4');
    await profile.getByLabel('Standardfunktion').selectOption('Linienrichter');
    await profile.getByRole('button',{name:'Standardeinsatz speichern'}).click();
    await nav(page,'Spiele');
    await page.getByRole('button',{name:'EasyRef importieren'}).click();
    const ics = ['BEGIN:VCALENDAR','VERSION:2.0','BEGIN:VEVENT','UID:worker-format-regression@example.invalid','DTSTART:20261212T160000',
      'SUMMARY:EJB – KEC','END:VEVENT','END:VCALENDAR'].join('\r\n');
    await page.locator('input[accept=".ics,text/calendar"]').setInputFiles({name:'easyref-test.ics', mimeType:'text/calendar', buffer:Buffer.from(ics)});
    await page.locator('[data-easyref-submit]').click();
    await page.waitForFunction(() => db.games.some(game => game.fee === 155 && game.deb16?.division === 'Division 1'),null,{timeout:10_000}).catch(async error => {
      throw new Error(JSON.stringify({upstreamRequests, view:await page.evaluate(() => ({
        canAssign:RP17.canAssign(), heading:$('#modal h2')?.textContent,
        games:db.games.map(game=>({fee:game.fee, time:game.time, venue:game.venue, calendarLocation:game.calendarLocation,
          source:game.deb16?.division, match:RefProOfficial.candidates(game).state, reason:RefProOfficial.candidates(game).reason}))
      }))}),{cause:error});
    });
    await page.getByRole('button',{name:'Einteilung',exact:true}).click();
    const card = page.locator('#glist [data-game-card]').filter({hasText:'EJB'});
    await visible(card.getByText('DNL', {exact:false}).first());
    await visible(card.getByText('155,00', {exact:false}).first());
    assert.equal(await page.evaluate(()=>db.games[0].deb16.venue),'Berlin - Wellblechpalast');
    assert.doesNotMatch(await card.innerText(), /bfcf47cf|https:\/\//);
    assert.deepEqual(upstreamRequests,['/schedule']);
    now = env.BUDGET.alarmAt('official-schedule-browser-v1');
    await env.BUDGET.fire('official-schedule-browser-v1');
    assert.deepEqual(upstreamRequests,['/schedule','/results']);
    await page.clock.setFixedTime(new Date(now+1000));
    await page.evaluate(row => {
      db.games.push({id:'worker-format-past', officialId15:row.id, calendarUid:'legacy-worker-past@example.invalid', date:row.date,
        time:'13:00', home:row.home, away:row.away, league:'Unbekannt', season:'2026/27', fee:222, feeConfirmed:true});
      save();
    }, historical);
    await page.getByRole('button',{name:'Vergangene Spiele'}).click();
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    const finished = page.locator('#glist [data-game-card]').filter({hasText:historical.home});
    await visible(finished.getByText('4 : 5',{exact:true})).catch(async error => {
      const diagnostic=await page.evaluate(() => {
        const game=db.games.find(row=>row.id==='worker-format-past');
        return {phase:game&&state12(game),match:game&&RefProOfficial.candidates(game).state,
          canAssign:RP17.canAssign(),dialog:$('#modal[open] h2')?.textContent};
      });
      throw Error('Published result fixture: ' + JSON.stringify(diagnostic),{cause:error});
    });
    await visible(finished.getByText('Penaltyschießen · 0:1',{exact:true}));
    await visible(finished.getByText('Verlängerung · 0:0',{exact:true}));
    const previousLink = new URL(historical.source);
    const currentLink = new URL(await finished.getByRole('link',{name:'Offizieller Spielbericht'}).getAttribute('href'));
    assert.equal(currentLink.origin, 'https://deb-online.live');
    assert.equal(currentLink.pathname, '/');
    assert.equal(currentLink.searchParams.get('hl_game'), previousLink.searchParams.get('gameId'));
    assert.equal(currentLink.searchParams.get('hl_div'), previousLink.searchParams.get('divisionId'));
    assert.equal(await page.evaluate(()=>db.games.find(game=>game.id==='worker-format-past').fee),222);
    assert.deepEqual(upstreamRequests,['/schedule','/results']);
  } finally { global.fetch = original; Date.now = originalNow; await browser.close(); instance.close(); }
});

test('resumes first-login setup and resolves new work with compact, dismissible game actions', {timeout: 65_000}, async () => {
  const {instance, url} = await server();
  const executablePath = process.env.REFPRO_CHROMIUM || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
  const browser = await chromium.launch({executablePath, headless:true, args:['--no-sandbox']});
  const fixture = mocks();
  const prepare = async options => {
    const context = await browser.newContext(options);
    await context.route('https://ltvfbktnretrccmqotbv.supabase.co/**',fixture.intercept);
    await context.route('**/api/refpro/**',route => route.fulfill({json:{games:[],venues:[],logos:[]}}));
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date('2026-12-10T10:00:00Z'));
    return page;
  };
  try {
    const mobile = await prepare({...devices['iPhone 13'], defaultBrowserType:'chromium'});
    await login(mobile,url,'a',true);
    const wizard = mobile.locator('#modal');
    await visible(wizard.getByRole('heading',{name:'RefPro einrichten'}));
    assert.equal(await wizard.getByRole('progressbar').getAttribute('value'),'1');
    assert.equal(await wizard.getByLabel('Titel (optional)',{exact:true}).inputValue(),'');
    assert.equal(await wizard.getByLabel('Anrede (optional)',{exact:true}).inputValue(),'');
    await wizard.getByLabel('Titel (optional)',{exact:true}).selectOption('Dr.');
    await wizard.getByLabel('Anrede (optional)',{exact:true}).selectOption('Frau');
    await wizard.getByLabel('Vorname',{exact:true}).fill('Mara');
    await wizard.getByLabel('Nachname',{exact:true}).fill('Beispiel');
    const address = wizard.locator('[data-address=profile]');
    for (const [label,value] of [['Straße','Musterweg'],['Hausnummer','12'],['PLZ','12345'],['Ort','Musterstadt']])
      await address.getByLabel(label,{exact:true}).fill(value);
    await wizard.getByRole('checkbox',{name:'Abweichende Startadresse für Fahrten'}).check();
    const start = wizard.locator('[data-start-address]');
    for (const [label,value] of [['Straße','Testweg'],['Hausnummer','9'],['PLZ','82467'],['Ort','Teststadt']])
      await start.getByLabel(label + ' der Startadresse',{exact:true}).fill(value);
    await wizard.getByRole('button',{name:'Speichern und weiter'}).click();
    await visible(wizard.getByText('Schritt 2 von 3'));
    await wizard.getByRole('button',{name:'Später fortsetzen'}).click();
    await fixtureWait(mobile,fixture,profile => profile.setup17?.step === 1);
    await mobile.reload();
    await visible(wizard.getByText('Schritt 2 von 3'));
    assert.equal(await wizard.getByLabel('IBAN (freiwillig)').inputValue(),'');
    await wizard.getByRole('checkbox',{name:'DEB',exact:true}).check();
    await wizard.getByRole('button',{name:'Speichern und weiter'}).click();
    await visible(wizard.getByText('Schritt 3 von 3'));
    const setupDefaults = wizard.locator('#rp17-assignment-defaults');
    await setupDefaults.getByLabel('Spielklasse').selectOption('DEB U17 Division 2');
    await setupDefaults.getByLabel('Standardsystem').selectOption('2');
    await setupDefaults.getByLabel('Standardfunktion').selectOption('Schiedsrichter');
    await setupDefaults.getByRole('button',{name:'Standardeinsatz speichern'}).click();
    await wizard.getByRole('button',{name:'Einrichtung abschließen'}).click();
    await fixtureWait(mobile,fixture,profile => profile.setup17?.done);
    const profile = fixture.snapshots.get(ids.a).snapshot.db.profile;
    assert.equal(profile.name,'Mara Beispiel');
    assert.equal(profile.title17,'Dr.');
    assert.equal(profile.salutation17,'Frau');
    assert.equal(profile.iban,'');
    assert.equal(profile.association,'DEB');
    assert.equal(profile.startAddress17.street,'Testweg');
    assert.equal(profile.assignmentDefaults17['DEB U17 Division 2'].system,'2');
    assert.equal(fixture.snapshots.get(ids.a).snapshot.db.calendar17,undefined);

    const pc = await prepare({viewport:{width:1250,height:850}});
    await login(pc,url,'a',true);
    await nav(pc,'Profil');
    await waitSynced(pc);
    assert.equal(await pc.locator('#rp17-profile-form').getByLabel('Name',{exact:true}).inputValue(),'Mara Beispiel');
    assert.equal(await pc.locator('#rp17-profile-form').getByLabel('Titel (optional)',{exact:true}).inputValue(),'Dr.');
    assert.equal(await pc.locator('#rp17-profile-form').getByLabel('Anrede (optional)',{exact:true}).inputValue(),'Frau');
    assert.equal(await pc.locator('#modal[open]').count(),0);
    await pc.evaluate(() => {
      db.games = [{id:'dfel-test',officialId15:'fixture-dfel',officialLeague17:'DFEL',calendarUid:'test@example.invalid',
        date:'2026-12-17',time:'19:30',season:'2026/27',status:'Eingeteilt',home:'Test Heim',away:'Test Gast',
        venue:'Testhalle',address17:{street:'Arenaweg',houseNumber:'4',postalCode:'10115',city:'Berlin',country:'Deutschland'},
        deb16:{org:'DEB',age:'Frauen',phase:'Hauptrunde',source:'https://deb-online.live/spielbericht/?gameId=fixture-dfel'}}];
      save();
      go('Spiele');
    });
    const modal = pc.locator('#modal');
    await visible(modal.getByRole('heading',{name:'Offene Aufgaben'}));
    await modal.locator('li').filter({hasText:'Standardeinsatz festlegen'}).getByRole('button').click();
    await visible(modal.getByRole('heading',{name:'Neue Spielklasse erkannt'}));
    const offer = modal.getByLabel('System und Funktion');
    assert.ok(!(await offer.locator('option').allTextContents()).includes('2-Mann-System · Linienrichter'));
    await offer.selectOption('4|Linienrichter');
    await modal.getByLabel('Übernehmen für').selectOption('class');
    await modal.getByRole('button',{name:'Speichern',exact:true}).click();
    assert.equal(await pc.evaluate(() => db.games[0].fee),120);
    const card = pc.locator('[data-game-card=dfel-test]');
    assert.deepEqual(await card.locator('footer').locator('button,a').allTextContents(),
      ['Abrechnung erstellen','Route','Offizieller Spielbericht','Bearbeiten']);
    assert.equal(await card.getByRole('link',{name:'Offizieller Spielbericht'}).getAttribute('href'),
      'https://deb-online.live/spielbericht/?gameId=fixture-dfel');
    await card.getByRole('button',{name:'Route',exact:true}).click();
    const google = new URL(await modal.getByRole('link',{name:'Route mit Google Maps'}).getAttribute('href'));
    assert.equal(google.searchParams.has('origin'),false);
    const apple = new URL(await modal.getByRole('link',{name:'Route mit Apple Karten'}).getAttribute('href'));
    assert.equal(apple.searchParams.has('saddr'),false);
    assert.equal(apple.searchParams.get('dirflg'),'d');
    await modal.getByRole('heading',{name:'Route zum Eisstadion'}).click();
    assert.equal(await modal.getAttribute('open'),'');
    let bounds = await modal.boundingBox();
    await pc.mouse.click(bounds.x - 4,bounds.y + 4);
    await modal.waitFor({state:'hidden'});
    await card.getByText('Weitere Aktionen',{exact:true}).click();
    await pc.keyboard.press('Escape');
    assert.equal(await card.locator('details[open]').count(),0);
    await card.getByText('Weitere Aktionen',{exact:true}).click();
    await card.getByRole('button',{name:'Notizen',exact:true}).click();
    await modal.getByLabel('Persönliche Notizen').fill('Entwurf');
    const declined = pc.waitForEvent('dialog').then(dialog => dialog.dismiss());
    await pc.keyboard.press('Escape');
    await declined;
    assert.equal(await modal.getByLabel('Persönliche Notizen').inputValue(),'Entwurf');
    const accepted = pc.waitForEvent('dialog').then(dialog => dialog.accept());
    await pc.keyboard.press('Escape');
    await accepted;
    await modal.waitFor({state:'hidden'});
    assert.equal(await pc.evaluate(()=>db.games[0].notes),undefined);
    await pc.locator('#rp17-open-tasks').getByRole('button',{name:/Aufgaben öffnen/}).click();
    await modal.locator('li').filter({hasText:'Persönliche Kilometer hinterlegen'}).getByRole('button').click();
    await visible(modal.getByRole('link',{name:'Route berechnen · Apple Karten'}));
    await modal.getByLabel('Kilometer',{exact:true}).fill('12');
    await modal.getByRole('button',{name:'Speichern und für weitere Spiele übernehmen'}).click();
    assert.equal(await pc.evaluate(()=>db.games.find(game=>game.id==='dfel-test').km),24);
    assert.equal(await pc.evaluate(()=>db.personalRoutes17[0].totalKm),24);

    await pc.evaluate(() => { db.games.push({...db.games[0],id:'past-without-result',date:'2026-12-05'}); save(); });
    await pc.getByRole('button',{name:'Vergangene Spiele'}).click();
    await visible(pc.locator('[data-game-card=past-without-result]').getByRole('link',{name:'Offizieller Spielbericht'}));
    await fixtureWait(pc,fixture,row => row.assignmentDefaults17?.['DEB DFEL']?.role === 'Linienrichter');
    await nav(mobile,'Spiele');
    await mobile.evaluate(() => RP17.syncNow());
    await mobile.addLocatorHandler(mobile.locator('#modal').getByRole('button',{name:'Später erledigen'}),
      button => button.click(),{noWaitAfter:true});
    await mobile.getByRole('button',{name:'Einteilung',exact:true}).click();
    await visible(mobile.locator('[data-game-card=dfel-test]').getByText('120,00',{exact:false}));
    const direct = mobile.locator('[data-game-card=dfel-test]').getByRole('link',{name:'Route in Apple Karten starten'});
    assert.equal(new URL(await direct.getAttribute('href')).searchParams.has('saddr'),false);
    await mobile.evaluate(() => RefProNavigation.open('dfel-test'));
    const mobileModal = mobile.locator('#modal');
    const mobileBounds = await mobileModal.boundingBox();
    await mobile.touchscreen.tap(mobileBounds.x - 3,mobileBounds.y + 3);
    await mobileModal.waitFor({state:'hidden'});
    assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  } finally { await browser.close(); instance.close(); }

  async function fixtureWait(page, fixture, condition) {
    await page.evaluate(() => RP17.syncNow());
    const end = Date.now()+6000;
    while (!condition(fixture.snapshots.get(ids.a)?.snapshot?.db.profile ?? {}) && Date.now()<end) {
      await new Promise(resolve => setTimeout(resolve,80));
    }
    assert.ok(condition(fixture.snapshots.get(ids.a)?.snapshot?.db.profile ?? {}));
  }
});

test('uploads mobile photos, PDFs and legacy local documents while both document views stay open', {timeout: 65_000}, async () => {
  const {instance, url} = await server();
  const executablePath = process.env.REFPRO_CHROMIUM || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
  const browser = await chromium.launch({executablePath, headless:true, args:['--no-sandbox']});
  const fixture = mocks(), uploads = [];
  const png = await fs.readFile(path.join(root,'icon-192.png'));
  const mobilePDF = Buffer.from('%PDF-1.4\n% Mobile date picker fixture\n%%EOF');
  const desktopPDF = Buffer.from('%PDF-1.4\n% Desktop file fixture\n%%EOF');
  const localPDF = '%PDF-1.4\n% Old local file\n%%EOF';
  const heic = Buffer.concat([Buffer.from([0,0,0,24]),Buffer.from('ftypheic\0\0\0\0mif1heic')]);
  const game = {id:'doc-test-game',home:'Test Heim',away:'Test Gast',season:'2026/27',date:'2026-12-01',
    status:'Absolviert',fee:125,feeConfirmed:true,km:24,documents15:[]};
  const profile = {season:'2026/27',name:'Fiktive Testperson',street:'Testweg 1',city:'12345 Musterstadt',setup17:{done:true}};
  fixture.snapshots.set(ids.a,{revision:1,snapshot:{db:{games:[game],coaches:[],rules:[],receipts:[],profile,rates:{}},files:{}}});

  async function connect(device) {
    const context = await browser.newContext(device);
    await context.route('https://ltvfbktnretrccmqotbv.supabase.co/**', route => {
      const request = route.request();
      if (request.method()==='POST' && request.url().includes('/storage/v1/object/')) {
        uploads.push({bytes:request.postDataBuffer(),type:request.headers()['content-type']});
      }
      return fixture.intercept(route);
    });
    await context.route('**/api/refpro/**',route => {
      if (new URL(route.request().url()).pathname.endsWith('/documents/cleanup')) {
        const referenced = new Set(Object.values(fixture.snapshots.get(ids.a).snapshot.files).map(file=>file.hash));
        for (const name of fixture.blobs.keys()) {
          if (name.startsWith(ids.a+'/') && !referenced.has(name.split('/').at(-1))) fixture.blobs.delete(name);
        }
        return route.fulfill({json:{done:true}});
      }
      return route.fulfill({json:{games:[],venues:[],logos:[]}});
    });
    const page = await context.newPage();
    await login(page,url,'a',true);
    await nav(page,'Profil');
    await waitSynced(page);
    await page.evaluate(() => docs15('doc-test-game'));
    return page;
  }
  const doc = (page,name) => page.locator('#modal [data-game-document-list] .card').filter({hasText:name});
  const state = async (page,name,expected) => {
    try { await visible(doc(page,name).getByRole('status').filter({hasText:expected})); }
    catch (error) {
      throw Error('Dokumentstatus fehlt: ' + expected + ' · ' + await page.locator('#modal').innerText() +
        ' · Uploads: ' + uploads.map(item=>item.type).join(', '),{cause:error});
    }
  };
  try {
    const mobile = await connect({...devices['iPhone 13'],defaultBrowserType:'chromium'});
    const pc = await connect({viewport:{width:1250,height:850}});
    const submit = page => page.locator('#modal form').getByRole('button',{name:'Speichern'});
    await mobile.getByLabel('Foto aufnehmen').setInputFiles({name:'Kamera.png',mimeType:'',buffer:png});
    await mobile.getByLabel('Fotos / PDFs auswählen').setInputFiles([
      {name:'Dateien.pdf',mimeType:'application/octet-stream',buffer:mobilePDF},
      {name:'Kamera.heic',mimeType:'application/octet-stream',buffer:heic}
    ]);
    let releaseUpload;
    fixture.failUpload('image/png',new Promise(resolve=>{releaseUpload=resolve;}));
    await submit(mobile).click();
    try { await state(mobile,'Kamera.png','Wird hochgeladen'); }
    finally { releaseUpload(); }
    await state(mobile,'Kamera.png','Upload fehlgeschlagen');
    await state(mobile,'Kamera.png','Synchronisiert');
    await state(mobile,'Dateien.pdf','Synchronisiert');
    await state(mobile,'Kamera.heic','Synchronisiert');
    await pc.evaluate(() => RP17.syncNow());
    await state(pc,'Dateien.pdf','Synchronisiert');
    assert.equal(await mobile.locator('#modal[open]').count(),1);
    assert.equal(uploads.filter(item=>item.bytes.equals(png) && item.type==='image/png').length,2);
    assert.ok(uploads.some(item=>item.bytes.equals(mobilePDF) && item.type==='application/pdf'));
    assert.ok(uploads.some(item=>item.bytes.equals(heic) && item.type==='image/heic'));
    const prepared = await mobile.evaluate(async photo => {
      const oversized = new File([new Uint8Array(photo),new Uint8Array(50 * 1024 * 1024)],'grosses-kamerabild.png',{type:'image/png'});
      const compact = await prepareDocument15(oversized);
      const heif = await prepareDocument15(new File([
        new Uint8Array([0,0,0,24]),'ftypmif1',new Uint8Array(4),'mif1'
      ],'Kamera.heif'));
      return {type:compact.type,size:compact.size,heif:heif.type};
    },[...png]);
    assert.equal(prepared.type,'image/jpeg');
    assert.ok(prepared.size < 1024 * 1024);
    assert.equal(prepared.heif,'image/heif');
    await mobile.context().setOffline(true);
    await mobile.getByLabel('Fotos / PDFs auswählen').setInputFiles({
      name:'Offline.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\n% Offline fixture\n%%EOF')
    });
    await submit(mobile).click();
    await state(mobile,'Offline.pdf','Synchronisation ausstehend');
    await mobile.context().setOffline(false);
    await state(mobile,'Offline.pdf','Synchronisiert');

    await pc.getByLabel('Fotos / PDFs auswählen').setInputFiles({name:'Desktop.pdf',mimeType:'application/pdf',buffer:desktopPDF});
    await submit(pc).click();
    await state(pc,'Desktop.pdf','Synchronisiert');
    await mobile.evaluate(() => RP17.syncNow());
    await state(mobile,'Desktop.pdf','Synchronisiert');

    await mobile.evaluate(async bytes => {
      // Previous local storage with the game reference but no cloud file manifest.
      const storage = await RefProSync.open(RP17.uid);
      await new Promise((resolve,reject) => {
        const tx = storage.transaction('pdf','readwrite');
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
        tx.objectStore('pdf').put(new Blob([bytes],{type:'application/pdf'}),'game15:legacy-local');
      });
      storage.close();
      db.games[0].documents15.push({id:'legacy-local',name:'Bereits lokal.pdf',size:bytes.length,type:'application/pdf'});
      save();
      docs15('doc-test-game');
    },localPDF);
    await state(mobile,'Bereits lokal.pdf','Synchronisiert');
    await pc.evaluate(() => RP17.syncNow());
    await state(pc,'Bereits lokal.pdf','Synchronisiert');
    assert.equal(await pc.evaluate(async () => (await pdfAction('readonly','game15:legacy-local')).text()),localPDF);

    const storageDeleted = pc.waitForResponse(res=>res.url().endsWith('/documents/cleanup') && res.ok());
    pc.once('dialog',dialog=>dialog.accept());
    await doc(pc,'Dateien.pdf').getByRole('button',{name:'Löschen'}).click();
    await pc.evaluate(() => RP17.syncNow());
    await mobile.evaluate(() => RP17.syncNow());
    await doc(mobile,'Dateien.pdf').waitFor({state:'detached'});
    await storageDeleted;
    assert.ok(![...fixture.blobs.values()].some(blob=>blob.equals(mobilePDF)));
    assert.ok([...fixture.blobs.values()].some(blob=>blob.equals(desktopPDF)));
    assert.equal(await fixture.snapshots.get(ids.a).snapshot.db.games[0].documents15.some(item=>item.name==='Dateien.pdf'),false);

    await mobile.evaluate(async row => {
      // Model WebKit's failure to store a Blob directly; byte records must work.
      const originalPut=IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put=function(value,...args) {
        if (this.name==='pdf' && value instanceof Blob) throw new DOMException('Blob storage unavailable','DataCloneError');
        return originalPut.call(this,value,...args);
      };
      db.receipts.push({id:'test-receipt',number:'RP-TEST',g:row,p:{...db.profile,name:'Mara Beispiel',title17:'Prof. Dr.',salutation17:'Frau'},net:125,vat:0});
      save();
      viewReceipt('test-receipt');
      await saveReceiptPDF('test-receipt');
    },game);
    await visible(mobile.locator('[data-file-sync-key="receipt:test-receipt"]').filter({hasText:'Synchronisiert'}));
    const pdfText=await mobile.evaluate(async () => (await pdfAction('readonly','receipt:test-receipt')).text());
    assert.match(pdfText,/^%PDF-/);
    assert.ok(pdfText.includes('(Prof. Dr. Mara Beispiel)'));
    const raw=await mobile.evaluate(async () => {
      const storage=await RefProSync.open(RP17.uid);
      try {
        return await new Promise((resolve,reject)=>{
          const tx=storage.transaction('pdf'),request=tx.objectStore('pdf').get('receipt:test-receipt');
          request.onsuccess=()=>resolve(request.result?.__refproBytes===1 && request.result.bytes instanceof ArrayBuffer);
          request.onerror=()=>reject(request.error);
        });
      } finally {storage.close();}
    });
    assert.equal(raw,true);
    await pc.evaluate(() => RP17.syncNow());
    assert.match(await pc.evaluate(async () => (await pdfAction('readonly','receipt:test-receipt')).text()),/^%PDF-/);

    pc.on('dialog',dialog=>dialog.accept());
    await pc.evaluate(async bytes => {
      db.games[0].notes = 'Aktueller Vermerk am PC';
      save();
      const backup = structuredClone(db);
      backup.games[0].notes = 'Älterer Vermerk im Backup';
      backup.games[0].documents15.push({id:'separate-preview',name:'Alte Vorschau.pdf',type:'application/pdf',size:bytes.length});
      const data = {schema:'rp-backup-15',db:backup,files:[
        {key:'game15:separate-preview',blob:'data:application/pdf;base64,'+btoa(bytes)}
      ]};
      await restore15({files:[new File([JSON.stringify(data)],'private-test-sicherung.json',{type:'application/json'})]});
      docs15('doc-test-game');
    },'%PDF-1.4\n% From previous preview origin\n%%EOF');
    await state(pc,'Alte Vorschau.pdf','Synchronisiert');
    assert.equal(await pc.evaluate(()=>db.games[0].notes),'Aktueller Vermerk am PC');
  } finally { await browser.close(); instance.close(); }
});

test('filters and corrects historical home clubs solely in statistics without reimporting games', {timeout: 38_000}, async () => {
  const {instance,url} = await server();
  const executablePath = process.env.REFPRO_CHROMIUM || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
  const browser = await chromium.launch({executablePath,headless:true,args:['--no-sandbox']});
  const fixture = mocks();
  const profile = {season:'2025/26',name:'Fiktive Testperson',street:'Testweg 1',city:'12345 Musterstadt',setup17:{done:true}};
  const base = {season:'2025/26',historyImport17:'batch',status:'Absolviert',home:'',away:'',
    fee:110,feeConfirmed:true,km:42,actualTravel17:22,notes:'Gebuchte Daten'};
  const games = [
    {...base,id:'gap-u17',date:'2025-11-08',venue:'GAP',league:'DEB U17 Division 2'},
    {...base,id:'gap-senior',date:'2025-11-09',venue:'Garmisch-Partenkirchen',home:'SC Rießersee',league:'DEB Oberliga'},
    {...base,id:'berlin-open',date:'2025-11-10',venue:'Berlin',league:''},
    {...base,id:'erding-old',date:'2024-12-10',season:'2024/25',venue:'Erding',league:'BEV Bayernliga Senioren',excelId:'archive'}
  ];
  fixture.snapshots.set(ids.a,{revision:1,snapshot:{db:{games,profile,receipts:[],rules:[],coaches:[],rates:{}},files:{}}});
  try {
    const context = await browser.newContext({viewport:{width:1250,height:850}});
    await context.route('https://ltvfbktnretrccmqotbv.supabase.co/**',fixture.intercept);
    await context.route('**/api/refpro/**',route=>route.fulfill({json:{games:[],venues:[],logos:[]}}));
    const page = await context.newPage();
    await login(page,url,'a',true);
    await nav(page,'Profil');
    await waitSynced(page);
    await nav(page,'Statistik');
    const clubs = page.locator('section.card').filter({has:page.getByRole('heading',{name:'Vereinsstatistik',exact:true})});
    const rows = clubs.locator('.rp17-club-stat li');
    assert.equal(await rows.filter({hasText:'SC Riessersee'}).locator('strong').innerText(),'2');
    await clubs.getByLabel('Verband',{exact:true}).selectOption('DEB');
    await clubs.getByLabel('Liga',{exact:true}).selectOption('U17 Division 2');
    await clubs.getByLabel('Altersklasse',{exact:true}).selectOption('U17');
    assert.equal(await rows.filter({hasText:'SC Riessersee'}).locator('strong').innerText(),'1');
    assert.equal(await rows.getByText('Erding Gladiators',{exact:true}).count(),0);
    await clubs.getByLabel('Spielzeit',{exact:true}).selectOption('2024/25');
    await visible(rows.getByText('Erding Gladiators',{exact:true}));
    await clubs.getByRole('button',{name:/Vereinszuordnungen prüfen/}).click();
    await page.locator('#modal').getByRole('button',{name:'Zuordnung ändern'}).click();
    const modal = page.locator('#modal');
    await modal.getByLabel('Heimverein',{exact:true}).selectOption('miesbach');
    await modal.getByRole('button',{name:'Speichern',exact:true}).click();
    await visible(rows.getByText('TEV Miesbach',{exact:true}));
    const saved = await page.evaluate(() => db.games.find(game=>game.id==='erding-old'));
    assert.equal(saved.statisticsHomeClub17,'miesbach');
    const {statisticsHomeClub17,...untouched} = saved;
    assert.deepEqual(untouched,games[3]);
    await nav(page,'Profil');
    await page.getByRole('button',{name:'Jetzt abgleichen'}).click();
    await waitSynced(page);
    assert.equal(fixture.snapshots.get(ids.a).snapshot.db.games.find(game=>game.id==='erding-old').statisticsHomeClub17,'miesbach');
    await page.reload();
    await nav(page,'Statistik');
    await visible(rows.getByText('TEV Miesbach',{exact:true}));
  } finally { await browser.close(); instance.close(); }
});

test('opens the beta dashboard and reports feedback with explicit diagnostic consent', {timeout: 32_000}, async () => {
  const {instance,url}=await server();
  const executablePath=process.env.REFPRO_CHROMIUM || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
  const browser=await chromium.launch({executablePath,headless:true,args:['--no-sandbox']});
  const fixture=mocks();
  const profile={season:'2026/27',name:'Fiktive Administration',street:'Testweg 1',city:'12345 Musterstadt',setup17:{done:true}};
  fixture.snapshots.set(ids.admin,{revision:1,snapshot:{db:{games:[],profile,receipts:[],rules:[],coaches:[],rates:{}},files:{}}});
  let sent, activityCalls=0;
  try {
    const context=await browser.newContext({...devices['iPhone 13'],defaultBrowserType:'chromium'});
    await context.route('https://ltvfbktnretrccmqotbv.supabase.co/**',route=>{
      const rpc=new URL(route.request().url()).pathname.split('/').at(-1);
      const reply=json=>route.fulfill({json,headers:{'access-control-allow-origin':'*'}});
      if (route.request().method()==='OPTIONS') return fixture.intercept(route);
      if (rpc==='rp17_beta_public') return reply({registration:'closed',legal:{privacy:'Ausschließlich fiktiver Testtext.',contact:'test@example.invalid',imprint:'Fiktives Impressum'}});
      if (rpc==='rp17_profile') return reply({id:ids.admin,role:'admin',status:'active',betaSchema:1,permissions:{diagnostics:true}});
      if (rpc==='rp17_beta_overview') return reply({accounts:{total:4,active:3,pending:1,blocked:0,new:2},roles:{admin:1,beta:1,referee:2},
        feedback:0,deletions:0,syncIssues:0,operatorReady:false,registration:{registration:'closed',legal:{}},dailySignups:20,audit:[]});
      if (rpc==='rp17_beta_invites') return reply({pending:[],limit:2,admitted:0});
      if (rpc==='rp17_beta_activity') { activityCalls++; return reply(null); }
      if (rpc==='rp17_beta_feedback_send') { sent=route.request().postDataJSON(); return reply('test-ticket'); }
      return fixture.intercept(route);
    });
    await context.route('**/api/refpro/**',route=>route.fulfill({json:{games:[],venues:[],logos:[]}}));
    const page=await context.newPage();
    await page.goto(url);
    await page.getByRole('button',{name:'Impressum und Datenschutz'}).first().click();
    await visible(page.getByText('Fiktives Impressum',{exact:true}));
    await visible(page.getByText('Ausschließlich fiktiver Testtext.',{exact:true}));
    await page.locator('#modal').getByText('Schließen').click();
    await page.getByRole('button',{name:'Kontakt',exact:true}).first().click();
    assert.equal(await page.locator('#modal a').getAttribute('href'),'mailto:test@example.invalid');
    await page.locator('#modal').getByText('Schließen').click();
    await login(page,url,'admin',true);
    await nav(page,'Profil');
    await waitSynced(page);
    await page.getByRole('button',{name:'Rückmeldung senden'}).click();
    const modal=page.locator('#modal');
    await modal.locator('select[name=category]').selectOption('venue');
    await modal.getByLabel('Beschreibung').fill('Fiktiver Hinweis zu einer Spielstätte.');
    await modal.getByRole('button',{name:'Senden'}).click();
    await visible(modal.getByRole('heading',{name:'Rückmeldung gesendet'}));
    assert.equal(activityCalls,0);
    assert.deepEqual(sent.p_diagnostic,{});
    assert.equal(sent.p_category,'venue');
    assert.equal(sent.p_screenshot,null);
    await context.route('**/assets/config17.js*',async route=>{
      const original=await route.fetch();
      await route.fulfill({response:original,body:(await original.text())+
        '\nglobalThis.RefProConfig={...globalThis.RefProConfig,releaseSite:true};'});
    });
    await page.goto(url+'/admin/');
    await page.getByRole('button',{name:'Benutzerverwaltung'}).click();
    await visible(page.getByText('Registrierung geschlossen.',{exact:false}));
    assert.equal(await page.locator('#beta-mode').inputValue(),'closed');
    assert.deepEqual(await page.locator('#beta-mode option').allTextContents(),['Geschlossen']);
    assert.equal(await page.locator('#beta-invite-limit').isDisabled(),true);
    assert.equal(await page.locator('#beta-legal-privacy').isEditable(),false);
    await page.getByRole('button',{name:'Benutzer',exact:true}).click();
    const row = page.locator('#user-list .user').filter({hasText:'a@example.invalid'});
    await row.locator('summary').click();
    await row.getByRole('button',{name:'Kontodetails',exact:true}).click();
    await page.locator('#beta-dialog').getByText('Nutzung und Synchronisation',{exact:true}).click();
    assert.match(await page.locator('#beta-dialog').innerText(),/Manuelle DEB-Abrufe heute/);
    await page.keyboard.press('Escape');
    await page.locator('#beta-dialog').waitFor({state:'hidden'});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
  } finally { await browser.close(); instance.close(); }
});

const browserForSafariRegression = () => process.env.REFPRO_WEBKIT ? webkit.launch() : chromium.launch({
  executablePath: process.env.REFPRO_CHROMIUM || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  headless:true, args:['--no-sandbox']
});

for(const production of [false,true])test('creates a personal invitation, opens signup on the iPhone layout and revokes an open invitation'+(production?' in production mode':''), {timeout: 45_000}, async () => {
  const fixture=mocks();
  const token='a'.repeat(64), email='testeinladung@example.invalid';
  const target={id:'00000000-0000-4000-8000-000000000075',email,expires:'2026-12-17T17:00:00Z'};
  fixture.snapshots.set(ids.admin,{revision:1,snapshot:{db:{games:[],profile:{setup17:{done:true}}},files:{}}});
  let pending=[],signup,mode='invite';
  const legal={privacy:'Datenschutzhinweis für dieses fiktive Testkonto.',contact:'Hilfe test@example.invalid',imprint:'Fiktives Impressum'};
  async function intercept(route) {
    const request=route.request();
    if (request.method()==='OPTIONS') return fixture.intercept(route);
    const endpoint=new URL(request.url()).pathname.split('/').at(-1);
    const reply=json=>route.fulfill({json,headers:{'access-control-allow-origin':'*'}});
    if (endpoint==='rp17_beta_public') return reply({registration:mode,legal});
    if (endpoint==='rp17_profile') return reply({id:ids.admin,role:'admin',status:'active',betaSchema:1,permissions:{}});
    if (endpoint==='rp17_beta_overview') return reply({accounts:{total:1},operatorReady:true,registration:{registration:mode,legal:production?legal:{}},dailySignups:20,audit:[]});
    if (endpoint==='rp19_registration' && production) {
      const fields=request.postDataJSON();
      assert.equal(fields.p_open_registration,fields.p_registration==='manual');
      mode=fields.p_registration;
      return reply({registration:mode,legal});
    }
    if (endpoint==='rp17_beta_activity') return reply(null);
    if (endpoint==='rp17_beta_invites') return reply({pending,limit:2,admitted:0});
    if (endpoint===(production?'rp19_invite':'rp17_beta_invite')) {
      assert.equal(request.postDataJSON().p_email,email);
      if(production)assert.equal(request.postDataJSON().p_name,'Test');
      pending=[production?{...target,name:'Test'}:target];
      return reply(token);
    }
    if (endpoint==='rp17_beta_revoke_invite') {
      assert.equal(request.postDataJSON().p_invite,target.id);
      pending=[];
      return reply(true);
    }
    if(endpoint==='invite-mail'){
      const data=request.postDataJSON();
      assert.equal(data.email,email);
      assert.equal(data.firstName,'Test');
      pending=[target];
      return reply({token,accepted:true});
    }
    if (endpoint==='signup') signup=request.postDataJSON();
    return fixture.intercept(route);
  }
  const {instance,url}=await server(async(target,res)=>{
    const req=res.req, origin='http://'+req.headers.host;
    if(target.pathname==='/assets/config17.js'){
      const config=await fs.readFile(path.join(root,'assets/config17.js'),'utf8');
      res.writeHead(200,{'Content-Type':'application/javascript'}).end(config.replace('https://ltvfbktnretrccmqotbv.supabase.co',origin)+
        '\nglobalThis.RefProConfig={...globalThis.RefProConfig,releaseSite:'+production+'};');
      return true;
    }
    if(!/^\/(auth|rest|api)\//.test(target.pathname))return false;
    const chunks=[];
    try { for await(const part of req)chunks.push(part); }
    catch(error) { if(req.aborted && error.code==='ECONNRESET')return true; throw error; }
    await intercept({
      request:()=>({url:()=>target.href,headers:()=>req.headers,method:()=>req.method,
        postDataJSON:()=>JSON.parse(Buffer.concat(chunks).toString()||'{}')}),
      fulfill:({status=200,json,headers})=>res.writeHead(status,{...headers,'Content-Type':'application/json'}).end(JSON.stringify(json))
    });
    return true;
  });
  const browser=await browserForSafariRegression();
  try {
    const desktop=await browser.newContext();
    const admin=await desktop.newPage();
    admin.setDefaultTimeout(7500);
    await login(admin,url,'admin');
    await visible(admin.locator('#nav button').first());
    await admin.goto(url+'/admin/');
    if(production){
      await admin.getByRole('button',{name:'Benutzerverwaltung'}).click();
      const chooser=admin.locator('#beta-mode');
      assert.equal(await chooser.inputValue(),'invite');
      clickConfirm(admin);
      for(const value of ['closed','manual','invite']){
        assert.deepEqual(await chooser.selectOption(value),[value]);
        const [saved]=await Promise.all([
          admin.waitForResponse(response=>response.url().endsWith('/rpc/rp19_registration')&&response.ok()),
          admin.getByRole('button',{name:'Einstellungen speichern'}).click()
        ]);
        assert.equal((await saved.json()).registration,value);
        await visible(admin.getByText('Registrierungseinstellungen gespeichert.'));
        assert.equal(await chooser.inputValue(),value);
      }
      await admin.getByRole('button',{name:'Benutzer',exact:true}).click();
    }
    await admin.getByRole('button',{name:production?'Standardbenutzer einladen':'Beta-Tester einladen'}).click();
    if(production)await admin.getByLabel('Name',{exact:true}).fill('Test');
    else await visible(admin.locator('#beta-invite-privacy'));
    await admin.getByLabel('E-Mail für Einladung').fill(email);
    await admin.getByRole('button',{name:'Einladungslink erstellen'}).click();
    await visible(admin.getByRole('button',{name:'Link kopieren'}));
    const link=await admin.getByLabel('Persönlicher Einladungslink').inputValue();
    assert.equal(link,url+'/#invite='+token);
    await visible(admin.getByText('0 von 2 Plätzen belegt, 1 reserviert.'));

    const mobile=await browser.newContext({...devices['iPhone 13']});
    const referee=await mobile.newPage();
    referee.setDefaultTimeout(7500);
    if(production){
      await referee.goto(url);
      await visible(referee.getByText('Registrierung nur mit persönlichem Einladungslink'));
      assert.equal(await referee.getByRole('button',{name:'Registrieren',exact:true}).count(),0);
    }
    await referee.goto(link);
    await visible(referee.getByRole('heading',{name:'RefPro-Konto erstellen'}));
    assert.equal(referee.url(),url+'/');
    assert.equal(signup,undefined);
    await referee.getByRole('button',{name:'Kontakt',exact:true}).click();
    assert.equal(await referee.locator('#modal a[href^="mailto:"]').getAttribute('href'),production?'mailto:kontakt@ref-pro.de':'mailto:test@example.invalid');
    await referee.getByRole('button',{name:'Schließen',exact:true}).click();
    await referee.getByRole('button',{name:'Impressum und Datenschutz'}).click();
    await visible(referee.getByText('Fiktives Impressum',{exact:true}));
    await visible(referee.getByText('Datenschutzhinweis für dieses fiktive Testkonto.'));
    await referee.getByRole('button',{name:'Schließen',exact:true}).click();
    await referee.getByLabel('E-Mail-Adresse').fill(email);
    await referee.getByLabel('Passwort',{exact:true}).fill('Testpasswort-123');
    await referee.getByRole('button',{name:'Konto erstellen'}).click();
    await visible(referee.getByText('Prüfe dein Postfach',{exact:false}));
    assert.equal(signup.email,email);
    assert.equal(signup.data.refpro_invite,token);

    if(!production)clickConfirm(admin);
    await admin.getByRole('button',{name:`Einladung für ${email} widerrufen`}).click();
    await visible(admin.getByText('Keine offenen Einladungen.'));
    assert.equal(await admin.getByRole('button',{name:'Link kopieren'}).count(),0);
    await admin.getByLabel('E-Mail für Einladung').fill(email);
    await admin.getByLabel(production?'Name':'Vorname (optional für die E-Mail)',{exact:true}).fill('Test');
    await admin.getByRole('button',{name:'Einladung per E-Mail versenden'}).click();
    await visible(admin.getByText('Einladung vom Maildienst angenommen.',{exact:false}));
    assert.equal(await admin.getByLabel('Persönlicher Einladungslink').inputValue(),url+'/#invite='+token);
  } finally { await browser.close(); instance.close(); }
});

test('handles Pages redirects and the auth lifecycle after the first service worker installation', {timeout: 35_000}, async () => {
  const {instance,url} = await server(undefined, true);
  const browser = await browserForSafariRegression();
  const fixture = mocks(), unexpected = [];
  try {
    const context = await browser.newContext({...devices['iPhone 13']});
    await context.route('https://ltvfbktnretrccmqotbv.supabase.co/**', fixture.intercept);
    const page = await context.newPage();
    page.setDefaultTimeout(7500);
    clickConfirm(page);
    page.on('response', response => {
      if (response.fromServiceWorker() && response.request().isNavigationRequest()) {
        const path = new URL(response.url()).pathname;
        if (response.status() === 200 && !['/','/admin/','/admin/index.html'].includes(path)) unexpected.push(path);
      }
    });
    await page.goto(url + '/index.html');
    assert.equal(page.url(), url + '/');
    await visible(page.getByText('EISHOCKEY · 0.18.0-rc.10', {exact:true}));
    const installedApp = await page.evaluate(async () => {
      const manifestURL = document.querySelector('link[rel=manifest]').href;
      const manifest = await (await fetch(manifestURL)).json();
      const touchIcon = document.querySelector('link[rel=apple-touch-icon]').href;
      const sizes = await Promise.all([touchIcon, ...manifest.icons.map(icon => new URL(icon.src, manifestURL).href)].map(async url => {
        const image = new Image();
        image.src = url;
        await image.decode();
        return [image.naturalWidth,image.naturalHeight];
      }));
      return {id:manifest.id, name:manifest.name, display:manifest.display, sizes};
    });
    assert.deepEqual(installedApp, {id:'./index.html',name:'RefPro',display:'standalone',sizes:[[180,180],[192,192],[512,512],[1024,1024]]});
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await login(page,url,'a');
    await nav(page,'Profil');
    await waitSynced(page);
    await page.getByRole('button',{name:'Abmelden',exact:true}).click();
    await visible(page.locator('#rp17-auth-form'));
    assert.equal(page.url(),url + '/');

    await page.goto(url + '/index.html?token_hash=fiktiver-email-link&type=signup');
    await visible(page.getByRole('heading',{name:'E-Mail-Adresse bestätigen'}));
    assert.equal(page.url(),url + '/');
    await page.getByRole('button',{name:'Link bestätigen'}).click();
    await visible(page.locator('#nav button').first());
    await page.goto(url + '/index.html?token_hash=fiktiver-recovery-link&type=recovery');
    await visible(page.getByRole('heading',{name:'Passwort zurücksetzen'}));
    await page.getByRole('button',{name:'Link bestätigen'}).click();
    await page.getByLabel('Neues Passwort', {exact:true}).fill('NeuesTestpasswort-123');
    await page.getByRole('button',{name:'Passwort speichern'}).click();
    await visible(page.locator('#nav button').first());
    assert.equal(fixture.passwordChanged,true);
    assert.equal(page.url(),url + '/');

    await page.goto(url + '/admin/index.html');
    assert.equal(page.url(),url + '/admin/');
    await page.getByRole('link',{name:'Zur App'}).click();
    assert.equal(page.url(),url + '/');
    assert.deepEqual(unexpected,[]);
    const sheets = await page.evaluate(async () => {
      const cache = await caches.open('refpro-shell-0.18.0-rc.10-17');
      return Promise.all(['/','/admin/','/index.html','/admin/index.html'].map(async path => {
        const response = await cache.match(path);
        return response ? [response.status,response.redirected] : null;
      }));
    });
    assert.deepEqual(sheets,[[200,false],[200,false],null,null]);
  } finally { await browser.close(); instance.close(); }
});

test('RefPro mail links require a user gesture and verify the intended Auth action', {timeout: 35_000}, async () => {
  const {buildMailTemplates} = await import('../supabase/mail/templates.mjs');
  const templates = buildMailTemplates('https://refpro-test.example.invalid/');
  const cases = [
    ['confirmation', 'signup', 'E-Mail-Adresse bestätigen', false],
    ['recovery', 'recovery', 'Passwort zurücksetzen', true],
    ['invite', 'invite', 'Einladung annehmen', true],
    ['magic_link', 'magiclink', 'Anmeldung bestätigen', false],
    ['email_change', 'email_change', 'Adressänderung bestätigen', false]
  ];
  const {instance, url} = await server(undefined, true);
  const browser = await browserForSafariRegression();
  const fixture = mocks();
  try {
    const context = await browser.newContext({...devices['iPhone 13']});
    await context.route('https://ltvfbktnretrccmqotbv.supabase.co/**', fixture.intercept);
    const page = await context.newPage();
    for (const [template, type, title, changePassword] of cases) {
      const body = templates[`mailer_templates_${template}_content`];
      const href = body.match(/<a href="([^"]+)"/)[1].replace('&amp;', '&').replace('{{ .TokenHash }}', 'test-token-hash');
      const link = new URL(href);
      const verificationCount = fixture.verifications.length;
      await page.goto(url + link.pathname + link.hash);
      await visible(page.getByRole('heading', {name:title}));
      assert.equal(page.url(), url + '/');
      assert.equal(fixture.verifications.length, verificationCount);
      await page.getByRole('button', {name:'Link bestätigen'}).click();
      if (changePassword) {
        await page.getByLabel('Neues Passwort', {exact:true}).fill('Supabase-Testpasswort-123');
        await page.getByRole('button', {name:'Passwort speichern'}).click();
      }
      await visible(page.locator('#nav button').first());
      assert.equal(fixture.verifications.length, verificationCount + 1);
      const {token_hash, type:verifiedType} = fixture.verifications.at(-1);
      assert.equal(token_hash, 'test-token-hash');
      assert.equal(verifiedType, type);
    }
  } finally { await browser.close(); instance.close(); }
});

test('replaces a worker with cached redirected HTML and retains local data', {timeout: 30_000}, async () => {
  const legacy = `
    self.addEventListener('install', event => event.waitUntil((async () => {
      const cache = await caches.open('referee-pro-v017-beta-1');
      await cache.addAll(['/index.html', '/admin/index.html']);
    })()));
    self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
    self.addEventListener('fetch', event => {
      const pathname = new URL(event.request.url).pathname;
      if (pathname === '/' || pathname === '/admin/')
        event.respondWith(caches.match(pathname + 'index.html'));
    });`;
  let serveLegacy = true;
  const {instance,url} = await server((target,response) => {
    if (!serveLegacy || target.pathname !== '/sw.js') return false;
    response.writeHead(200, {'Content-Type':'application/javascript','Cache-Control':'no-store'}).end(legacy);
    return true;
  }, true);
  const browser = await browserForSafariRegression();
  try {
    const context = await browser.newContext({...devices['iPhone 13']});
    await context.route('https://ltvfbktnretrccmqotbv.supabase.co/**', mocks().intercept);
    const page = await context.newPage();
    await page.goto(url);
    await page.getByRole('button',{name:'Lokal verwenden'}).click();
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    const redirected = await page.evaluate(async () => {
      await pdfAction('readwrite','game15:legacy-preview',new Blob(['local document'],{type:'application/pdf'}));
      localStorage.setItem('refpro-test-preference','kept');
      const cache = await caches.open('referee-pro-v017-beta-1');
      return Promise.all(['/index.html','/admin/index.html'].map(async path => (await cache.match(path)).redirected));
    });
    assert.deepEqual(redirected,[true,true]);

    serveLegacy = false;
    await page.goto(url + '/sw-recovery');
    await page.waitForURL(url + '/');
    await visible(page.locator('#nav button').first());
    const retained = await page.evaluate(async () => ({
      file:await (await pdfAction('readonly','game15:legacy-preview')).text(),
      preference:localStorage.getItem('refpro-test-preference')
    }));
    assert.deepEqual(retained,{file:'local document',preference:'kept'});
    assert.equal((await page.reload()).status(),200);
  } finally { await browser.close(); instance.close(); }
});

test('automatically checks on launch and resume, defers and safely installs an update', {timeout: 45_000}, async () => {
  const sources = new Map(await Promise.all(['sw.js','assets/beta17.js','assets/profile18.js'].map(async name =>
    ['/' + name,await fs.readFile(path.join(root,name),'utf8')])));
  let newWorker = false, newApp = false;
  const {instance,url} = await server((target,response) => {
    const source = sources.get(target.pathname);
    if (!source) return false;
    const updated = target.pathname === '/sw.js' ? newWorker : newApp;
    response.writeHead(200,{'Content-Type':'application/javascript','Cache-Control':'no-cache'});
    response.end(updated ? source.replaceAll('0.18.0-rc.10','0.18.0-rc.11') : source);
    return true;
  });
  const executablePath = process.env.REFPRO_CHROMIUM || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
  const browser = await chromium.launch({executablePath,headless:true,args:['--no-sandbox']});
  const fixture = mocks();
  const profile = {season:'2026/27',name:'Fiktive Testperson',setup17:{done:true}};
  fixture.snapshots.set(ids.a,{revision:1,snapshot:{db:{profile,games:[],coaches:[],rules:[],receipts:[],rates:{}},files:{}}});
  try {
    const context = await browser.newContext({...devices['iPhone 13'],defaultBrowserType:'chromium'});
    await context.route('https://ltvfbktnretrccmqotbv.supabase.co/**',fixture.intercept);
    const page = await context.newPage();
    await page.addInitScript(() => {
      const originalUpdate = ServiceWorkerRegistration.prototype.update;
      window.refproUpdateChecks = 0;
      window.refproCompletedChecks = 0;
      ServiceWorkerRegistration.prototype.update = function() {
        window.refproUpdateChecks++;
        return originalUpdate.call(this).finally(() => window.refproCompletedChecks++);
      };
    });
    page.setDefaultTimeout(9000);
    await login(page,url,'a',true);
    await visible(page.locator('#nav button').first());
    await page.waitForFunction(()=>navigator.serviceWorker.controller);
    // Initial installation itself fetches the worker. Verify a warm launch explicitly checks it too.
    await page.reload();
    await visible(page.locator('#nav button').first());
    await page.waitForFunction(()=>window.refproCompletedChecks >= 1);
    await page.evaluate(async () => pdfAction('readwrite','game15:update-fixture',new Blob(['local document'],{type:'application/pdf'})));
    const checksBefore = await page.evaluate(() => window.refproUpdateChecks);
    await page.clock.setFixedTime(new Date(Date.now()+60_000));
    newWorker = true;
    await page.evaluate(() => {
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
    });
    const notice = page.getByRole('region',{name:'RefPro-Update'});
    await visible(notice);
    await visible(notice.getByText('0.18.0-rc.10',{exact:true}));
    await visible(notice.getByText('0.18.0-rc.11',{exact:true}));
    assert.equal(await page.evaluate(() => window.refproUpdateChecks),checksBefore+1);
    await notice.getByRole('button',{name:'Später'}).click();
    await notice.waitFor({state:'hidden'});

    await nav(page,'Profil');
    const check = page.getByRole('button',{name:'Auf Aktualisierungen prüfen'});
    await check.click();
    const apply = page.getByRole('button',{name:'Jetzt aktualisieren'});
    await visible(apply);
    await page.getByLabel('Name',{exact:true}).fill('Ungespeicherte Änderung');
    const blocked = page.waitForEvent('dialog').then(dialog => dialog.accept());
    await apply.click();
    await blocked;
    assert.equal(await page.getByLabel('Name',{exact:true}).inputValue(),'Ungespeicherte Änderung');
    await page.locator('#rp17-profile-form').getByRole('button',{name:'Speichern',exact:true}).click();
    await visible(page.getByText('Profil gespeichert.',{exact:true}));
    await visible(apply);
    newApp = true;
    await Promise.all([page.waitForEvent('framenavigated',{timeout:10_000}),apply.click()]);
    await visible(page.locator('#nav button').first());
    await page.waitForFunction(()=>RP17Beta.build === '0.18.0-rc.11' && RP17.active());
    assert.equal(await notice.count(),0);
    assert.deepEqual(await page.evaluate(async () => ({
      name:db.profile.name,file:await (await pdfAction('readonly','game15:update-fixture')).text()
    })),{name:'Ungespeicherte Änderung',file:'local document'});
  } finally { await browser.close(); instance.close(); }
});

test('keeps the RefPro home header, private profile photo and statistics usable on mobile and desktop', {timeout: 38_000}, async () => {
  const {instance,url} = await server(undefined,true);
  const browser = await browserForSafariRegression();
  const fixture = mocks();
  const profile = {season:'2026/27',name:'Fiktiv Muster',givenName17:'Fiktiv',setup17:{done:true},cost:.3};
  fixture.snapshots.set(ids.a,{revision:1,snapshot:{db:{profile,games:[
    {id:'done-1',season:'2025/26',date:'2025-11-12',status:'Absolviert',home:'SC Riessersee',away:'EV Füssen',fee:100,feeConfirmed:true,km:50},
    {id:'next-1',season:'2026/27',date:'2027-01-08',status:'Eingeteilt',home:'EC Bad Tölz',away:'EV Füssen',fee:130}
  ],expenses:[],rules:[],receipts:[],coaches:[],rates:{}},files:{}}});
  fixture.snapshots.set(ids.b,{revision:1,snapshot:{db:{profile:{...profile,name:'Anderer Testnutzer',givenName17:'Anderer'},
    games:[],expenses:[],rules:[],receipts:[],coaches:[],rates:{}},files:{}}});
  try {
    const mobile = await browser.newContext({...devices['iPhone 13'],colorScheme:'dark'});
    await mobile.route('https://ltvfbktnretrccmqotbv.supabase.co/**',fixture.intercept);
    const page = await mobile.newPage();
    page.setDefaultTimeout(7500);
    await login(page,url,'a',true);
    await page.getByRole('button',{name:'Mein Profil',exact:true}).click();
    await openProfileGroups(page,'personal','account');
    await waitSynced(page);
    await page.getByRole('button',{name:'Profilbild bearbeiten'}).click();
    const modal = page.locator('#modal');
    assert.equal(await modal.locator('[data-avatar-option]').count(),8);
    await modal.getByRole('button',{name:'Schiedsrichter',exact:true}).click();
    await modal.getByRole('button',{name:'Speichern',exact:true}).click();
    await visible(page.getByRole('button',{name:'Mein Profil',exact:true}).locator('img[src*="/referee.png"]'));
    await page.getByRole('button',{name:'Profilbild bearbeiten'}).click();
    await modal.getByLabel('Foto auswählen').setInputFiles(path.join(root,'assets/avatars/rink.png'));
    await visible(modal.getByText('Der Ausschnitt ist bereit.'));
    await modal.getByLabel('Zoom',{exact:true}).press('ArrowRight');
    await modal.getByRole('button',{name:'Speichern',exact:true}).click();
    await waitSynced(page);
    await page.waitForFunction(()=>document.querySelector('[aria-label="Mein Profil"] img')?.src.startsWith('data:image/jpeg;base64,'));
    await page.getByRole('button',{name:'Jetzt abgleichen',exact:true}).click();
    for (let attempt=0; attempt<12 && !fixture.snapshots.get(ids.a).snapshot.db.profile.avatar18?.startsWith('data:image/jpeg'); attempt++)
      await new Promise(resolve=>setTimeout(resolve,300));
    assert.ok(fixture.snapshots.get(ids.a).snapshot.db.profile.avatar18?.startsWith('data:image/jpeg'));
    await page.getByRole('button',{name:'Zur Übersicht',exact:true}).click();
    await visible(page.getByText('Servus, Fiktiv!',{exact:true}));
    const beforeCount=await page.evaluate(()=>Number([...document.querySelectorAll('.card small')].find(el=>el.textContent==='Absolvierte Spiele').parentElement.querySelector('.metric').textContent));
    await page.evaluate(()=>{
      const fixture={season,date:'2025-11-13',time:'19:30',league:'DEB Oberliga',status:'Eingeteilt',personalStatus15:'pending',calendarUid:'past-fixture',fee:230,km:50};
      db.games.push({...fixture,id:'past-auto'}, {...fixture,id:'past-canceled',status:'Abgesagt'}, {...fixture,id:'past-request',status:'Angefragt'});
      render();
    });
    assert.equal(await page.evaluate(()=>Number([...document.querySelectorAll('.card small')].find(el=>el.textContent==='Absolvierte Spiele').parentElement.querySelector('.metric').textContent)),beforeCount+1);
    assert.deepEqual(await page.evaluate(()=>['past-auto','past-canceled','past-request'].map(id=>state12(db.games.find(g=>g.id===id)))),['done','excluded','unconfirmed']);
    await page.evaluate(()=>{db.games=db.games.filter(g=>!['past-auto','past-canceled','past-request'].includes(g.id));render();});
    await nav(page,'Statistik');
    const stats = page.getByRole('region',{name:'Saisonübersicht'});
    await visible(stats.getByRole('button',{name:'Absolvierte Spiele 1'}));
    await stats.getByLabel('Saison',{exact:true}).selectOption('2025/26');
    await visible(stats.getByRole('button',{name:'Zukünftige Einsätze 0'}));
    await stats.getByRole('button',{name:'Absolvierte Spiele 1'}).click();
    await visible(modal.getByRole('button',{name:/SC Riessersee.*EV Füssen/}));
    await modal.getByRole('button',{name:'Schließen',exact:true}).click();
    await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
    assert.deepEqual(await page.evaluate(async () => {
      const cache = await caches.open('refpro-shell-0.18.0-rc.10-17');
      return [Boolean(await cache.match('/')),Boolean(await cache.match('/assets/profile18.js')),!!await cache.match('/api/refpro/health')];
    }),[true,true,false]);
    await mobile.setOffline(true);
    await page.reload({waitUntil:'domcontentloaded'});
    await visible(page.getByText('Servus, Fiktiv!',{exact:true}));
    await page.getByRole('button',{name:'Mein Profil',exact:true}).click();
    await visible(page.getByRole('heading',{name:'Profil & Einstellungen'}));
    await mobile.setOffline(false);
    const desktop = await browser.newContext({viewport:{width:1366,height:768},colorScheme:'light'});
    await desktop.route('https://ltvfbktnretrccmqotbv.supabase.co/**',fixture.intercept);
    const desktopPage = await desktop.newPage();
    await login(desktopPage,url,'a',true);
    await visible(desktopPage.getByRole('button',{name:'Mein Profil',exact:true}).locator('img[src^="data:image/jpeg"]'));
    // A separate context has no profile content or session belonging to the first user.
    const otherContext = await browser.newContext();
    await otherContext.route('https://ltvfbktnretrccmqotbv.supabase.co/**',fixture.intercept);
    const otherPage = await otherContext.newPage();
    await login(otherPage,url,'b',true);
    await visible(otherPage.getByText('Schiedsrichter Anderer',{exact:true}));
    assert.equal(await otherPage.locator('.rp18-header img[src^="data:"]').count(),0);
    await desktopPage.getByRole('button',{name:'Mein Profil',exact:true}).click();
    await openProfileGroups(desktopPage,'account');
    await waitSynced(desktopPage);
    await desktopPage.getByText('Passwort und Sitzungen',{exact:true}).click();
    await desktopPage.getByRole('button',{name:'Link zum Passwortändern senden',exact:true}).click();
    await visible(desktopPage.getByRole('status').filter({hasText:'Link zum Ändern'}));
    assert.equal(fixture.recovered,1);
    clickConfirm(desktopPage);
    await desktopPage.getByRole('button',{name:'Andere Geräte abmelden',exact:true}).click();
    await visible(desktopPage.getByRole('status').filter({hasText:'Sitzungen auf anderen Geräten'}));
    assert.equal(fixture.logoutScope,'others');
    await visible(desktopPage.getByRole('button',{name:'Mein Profil',exact:true}));
  } finally { await browser.close(); instance.close(); }
});

test('saves the published Garmisch U17 fixture from a paused cache across devices', {timeout: 35_000}, async () => {
  const {legacyFixtures} = await import('../worker/legacy-schedule.mjs');
  const {cases} = require('./fixtures/deb-live-easyref-2026-12-10.json');
  const {official} = cases[0];
  const source = require('../worker/deb-sources17.json').sources.find(row => row.url === official.schedule);
  const [row] = legacyFixtures({success:true,version:'0.16-universal-test',games:[{
    id:official.id,divisionId:'22668',status:'Spielplan',
    cells:[official.date,official.time,official.date + official.time,official.home,'','',':','','',official.away,official.venue,'','']
  }]},source);
  const {instance,url} = await server();
  const executablePath = process.env.REFPRO_CHROMIUM || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
  const browser = await chromium.launch({executablePath,headless:true,args:['--no-sandbox']});
  const fixture = mocks();
  const game = {id:'garmisch-existing',calendarUid:'garmisch-existing@example.invalid',date:'2026-12-12',time:'16:30',
    home:'SC Riessersee',away:'SC Bietigheim-Bissingen',venue:'Olympia-Eissport-Zentrum Garmisch-Partenkirchen',
    calendarLocation:'Olympia-Eissport-Zentrum Garmisch-Partenkirchen',season:'2026/27',league:'Unbekannt',
    status:'Eingeteilt',notes:'Persönlicher Testvermerk',km:44};
  const profile = {season:'2026/27',name:'Fiktives Konto',setup17:{done:true},cost:.3,
    assignmentDefaults17:{'DEB U17 Division 2':{role:'Schiedsrichter',system:'2'}}};
  fixture.snapshots.set(ids.a,{revision:1,snapshot:{db:{profile,games:[game],receipts:[],rules:[],coaches:[],rates:{}},files:{}}});
  let releaseRead, cacheReads = 0;
  let external = 0;
  const waiting = new Promise(resolve => { releaseRead = resolve; });
  async function device(mobile) {
    const context = await browser.newContext(mobile ? {...devices['iPhone 13'],defaultBrowserType:'chromium'} : {});
    await context.route('https://ltvfbktnretrccmqotbv.supabase.co/**',fixture.intercept);
    await context.route('**/api/refpro/**',async route => {
      const target = new URL(route.request().url());
      if (!target.pathname.endsWith('/deb/feed')) return route.fulfill({json:{}});
      if (target.search !== '?cache=only') {
        external++;
        return route.fulfill({status:429,json:{message:'Browser-Kontingent pausiert'}});
      }
      cacheReads++;
      await waiting;
      return route.fulfill({json:{officialRolling:true,games:[row],sourceStates:[{url:source.url,
        checked:Date.UTC(2026,11,11,8),from:'2026-12-10',to:'2027-01-08'}]},headers:{
        'X-RefPro-Schedule-Stale':'1','X-RefPro-Schedule-Checked':String(Date.UTC(2026,11,11,8)),
        'X-RefPro-Schedule-Refresh':'3600'
      }});
    });
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date('2026-12-11T09:00:00Z'));
    await login(page,url,'a');
    await page.addLocatorHandler(page.locator('#modal').getByRole('button',{name:'Später erledigen'}),button=>button.click(),{noWaitAfter:true});
    return page;
  }
  try {
    const phone = await device(true);
    await nav(phone,'Profil');
    await waitSynced(phone);
    await phone.waitForFunction(()=>db.games.some(game=>game.id==='garmisch-existing'));
    // Reproduce the startup ordering deterministically: account data can be loaded before the public directory.
    assert.equal(await phone.evaluate(()=>{
      const previous = central15;
      try { central15 = null; RP17Setup.tasks(); return true; }
      finally { central15 = previous; }
    }),true);
    const current = fixture.snapshots.get(ids.a);
    current.snapshot.db.games[0].notes = 'Parallel aktualisierter Testvermerk';
    current.revision++;
    await phone.evaluate(()=>RP17.syncNow());
    await phone.waitForFunction(()=>db.games.some(game=>game.notes==='Parallel aktualisierter Testvermerk'));
    releaseRead();
    await phone.waitForFunction(id => db.games.some(game=>game.officialId15===id && game.fee===125),official.id);
    await phone.evaluate(()=>RP17.syncNow());
    await nav(phone,'Profil');
    await waitSynced(phone);
    const saved = fixture.snapshots.get(ids.a).snapshot.db;
    assert.deepEqual([saved.games[0].officialId15,saved.games[0].fee,saved.games[0].notes,saved.games[0].km,
      saved.games[0].deb16.division,saved.games[0].deb16.home,saved.games[0].deb16.away],
    [official.id,125,'Parallel aktualisierter Testvermerk',44,'Division 2 Süd',official.home,official.away]);
    assert.ok(saved.officialAssignmentChecked17);
    assert.ok(cacheReads >= 1);
    assert.equal(external,0);
    const desktop = await device(false);
    await visible(desktop.locator('#nav button').first());
    await desktop.waitForFunction(id=>db.games.some(game=>game.officialId15===id && game.fee===125),official.id);
    await nav(desktop,'Spiele');
    const card = desktop.locator('[data-game-card="garmisch-existing"]');
    await visible(card.getByText('125,00',{exact:false}));
    assert.match(await card.getByRole('link',{name:'Offizieller Spielbericht'}).getAttribute('href'),new RegExp(official.id));
  } finally { releaseRead(); await browser.close(); instance.close(); }
});

test('keeps optional setup skippable and private settings collapsed on phone and desktop', {timeout: 45_000}, async () => {
  const {instance,url} = await server();
  const browser = await browserForSafariRegression();
  const fixture = mocks();
  const privateLink = 'https://easyref.gamepitch.net/private-fixture.ics';
  const baseProfile = {season:'2026/27',name:'',cost:.3,iban:'DE89370400440532013000'};
  fixture.snapshots.set(ids.a,{revision:1,snapshot:{db:{profile:baseProfile,
    calendar17:privateLink,games:[],expenses:[],rules:[],receipts:[],coaches:[],rates:{}},files:{}}});
  try {
    const phone = await browser.newContext({...devices['iPhone 13'],colorScheme:'dark'});
    await phone.route('https://ltvfbktnretrccmqotbv.supabase.co/**',fixture.intercept);
    const page = await phone.newPage();
    await login(page,url,'a',true);
    const wizard = page.getByRole('dialog');
    await wizard.getByRole('button',{name:'Schritt überspringen'}).click();
    await visible(wizard.getByText('Schritt 2 von 3'));
    await wizard.getByRole('button',{name:'Jetzt ohne weitere Angaben starten'}).click();
    await wizard.waitFor({state:'hidden'});
    await page.locator('.rp18-header').getByRole('button',{name:'Mein Profil'}).click();
    assert.equal(await page.locator('[data-settings-group][open]').count(),0);
    await openProfileGroups(page,'calendar');
    assert.equal(await page.getByLabel('Persönlicher EasyRef-Link (optional)').inputValue(),'Link gespeichert');
    assert.equal(await page.locator('#rp17-profile-form').getByLabel('IBAN (freiwillig)').isVisible(),false);
    await openProfileGroups(page,'personal');
    await page.getByLabel('Name',{exact:true}).fill('Mara Beispiel');
    await page.locator('#rp17-profile-form').getByRole('button',{name:'Speichern',exact:true}).click();
    await visible(page.getByText('Profil gespeichert.',{exact:true}));
    await openProfileGroups(page,'account');
    await page.getByRole('button',{name:'Jetzt abgleichen',exact:true}).click();
    await waitSynced(page);
    const saved = fixture.snapshots.get(ids.a).snapshot.db;
    assert.equal(saved.calendar17,privateLink);
    assert.equal(saved.profile.iban,baseProfile.iban);
    assert.equal(saved.profile.name,'Mara Beispiel');
    assert.equal(saved.profile.setup17.done,true);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true);
    await page.getByRole('button',{name:'Zur Übersicht',exact:true}).click();
    await visible(page.getByText('Servus, Mara!',{exact:true}));

    const desktop = await browser.newContext({viewport:{width:1366,height:768},colorScheme:'light'});
    await desktop.route('https://ltvfbktnretrccmqotbv.supabase.co/**',fixture.intercept);
    const other = await desktop.newPage();
    await login(other,url,'a');
    await other.locator('.rp18-header').getByRole('button',{name:'Mein Profil'}).click();
    await waitSynced(other);
    await openProfileGroups(other,'personal');
    assert.equal(await other.getByLabel('Name',{exact:true}).inputValue(),'Mara Beispiel');
    assert.equal(await other.locator('#rp17-profile-form').getByLabel('IBAN (freiwillig)').isVisible(),false);
  } finally { await browser.close(); instance.close(); }
});

test('admin dashboard filters by name, protects critical actions and hides private fields on mobile', {timeout: 40_000}, async () => {
  const {instance,url} = await server();
  const browser = await browserForSafariRegression();
  const fixture = mocks();
  const rows = [
    {id:ids.admin,display_name:'Test Administration',email:'admin@example.invalid',status:'active',role:'admin',protected:true},
    {id:ids.pending,display_name:'Léa Huber',email:'pending@example.invalid',status:'pending',role:'beta',permissions:{}},
    {id:ids.b,display_name:'Robert Stein',email:'b@example.invalid',status:'blocked',role:'referee',deletion_requested:'2026-12-11T09:00:00Z'}
  ];
  let updates = 0;
  try {
    const context = await browser.newContext({...devices['iPhone 13'],colorScheme:'dark'});
    await context.route('https://ltvfbktnretrccmqotbv.supabase.co/**', route => {
      const request = route.request();
      if (request.method()==='OPTIONS') return fixture.intercept(route);
      const rpc = new URL(request.url()).pathname.split('/').at(-1);
      const reply = json => route.fulfill({json,headers:{'access-control-allow-origin':'*'}});
      if (rpc === 'rp17_profile') return reply({id:ids.admin,role:'admin',status:'active',betaSchema:1,permissions:{}});
      if (rpc === 'rp17_admin_users') return reply(rows);
      if (rpc === 'rp17_beta_overview') return reply({accounts:{total:3,active:1,pending:1,blocked:1},roles:{beta:1},
        feedback:0,deletions:1,operatorReady:true,dailySignups:20,registration:{registration:'invite',legal:{privacy:'Testtext'}},audit:[]});
      if (rpc === 'rp17_beta_invites') return reply({pending:[],limit:2,admitted:0});
      if (rpc === 'rp17_admin_set_status') {
        updates++;
        assert.deepEqual(request.postDataJSON(),{p_user:ids.pending,p_status:'active'});
        return reply(true);
      }
      return fixture.intercept(route);
    });
    const page = await context.newPage();
    await login(page,url,'admin');
    await visible(page.locator('#nav button').first());
    await page.goto(url+'/admin/');
    await visible(page.getByRole('heading',{name:'Benutzerverwaltung'}));
    await visible(page.locator('.admin-kpis').getByText('Offene Einladungen',{exact:true}));
    await page.getByLabel('Konten suchen').fill('huber lea');
    await visible(page.getByText('1 Konto',{exact:true}));
    const row = page.locator('.user').filter({hasText:'Léa Huber'});
    assert.equal(await row.locator('.admin-user-avatar').textContent(),'LH');
    await page.getByLabel('Rolle',{exact:true}).selectOption('referee');
    await visible(page.getByText('Keine passenden Konten.',{exact:true}));
    await page.getByLabel('Rolle',{exact:true}).selectOption('beta');
    await row.locator('summary').click();
    await row.getByRole('button',{name:'Kontodetails'}).click();
    const modal = page.getByRole('dialog');
    await visible(modal.getByRole('heading',{name:'Léa Huber'}));
    assert.equal(await modal.getByText(/IBAN|Kalenderlink|Abrechnungen/).count(),0);
    await modal.getByRole('button',{name:'Schließen',exact:true}).click();
    await row.locator('summary').click();
    page.once('dialog',dialog=>dialog.dismiss());
    await row.getByRole('button',{name:'Freischalten',exact:true}).click();
    assert.equal(updates,0);
    clickConfirm(page);
    await row.getByRole('button',{name:'Freischalten',exact:true}).click();
    await visible(row.getByText('Freigeschaltet',{exact:true}));
    assert.equal(updates,1);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true);
  } finally { await browser.close(); instance.close(); }
});

test('keeps new profile names and coaching attachments private and synchronizes them across devices', {timeout: 65_000}, async () => {
  const {instance,url} = await server();
  const executablePath = process.env.REFPRO_CHROMIUM || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
  const browser = await chromium.launch({executablePath,headless:true,args:['--no-sandbox']});
  const fixture = mocks(), png = await fs.readFile(path.join(root,'icon-192.png'));
  const pdf = Buffer.from('%PDF-1.4\n% Fictional coaching fixture\n%%EOF');
  const id = 'fictional-coaching';
  const game = {id:'practice-game',date:'2027-01-03',time:'19:30',league:'DEB Oberliga',status:'Zugesagt',
    season:'2026/27',home:'Test Heim',away:'Test Gast',fee:125,feeConfirmed:true,km:82,route17:{outboundMinutes:60,inboundMinutes:60}};
  for (const [label,name] of [['a','Mara Beispiel'],['b','Alex Beispiel']]) fixture.snapshots.set(ids[label],{
    revision:1,snapshot:{db:{profile:{name,season:'2026/27',address17:{street:'Testweg',houseNumber:'1',postalCode:'12345',city:'Musterstadt',country:'Deutschland'},setup17:{done:true}},
      games:[game],coaches:label === 'a' ? [{date:'2027-01-03',id,match:'Fiktives Spiel',person:'Fiktive Person',notes:[{text:'alt'}]},{id:'received',kind19:'received',date:'2026-07-12',match:'Testbericht'}] : [],
      rates:{},rules:[],receipts:label === 'a' ? [{id:'archived',p:{name},g:game,number:'TEST-ARCHIV',net:125}] : []},files:{}}
  });
  const legacy=Buffer.from('%PDF-1.4\n% Legacy document\n%%EOF');
  const hash=require('node:crypto').createHash('sha256').update(legacy).digest('hex');
  const snapshot=fixture.snapshots.get(ids.a).snapshot;
  snapshot.db.coaches[0].documents15=[{id:'kept',type:'application/pdf',name:'Früher.pdf'}];
  snapshot.files['coach15:kept']={hash,type:'application/pdf',size:legacy.length,format:'blob'};
  fixture.blobs.set(ids.a+'/v17/'+hash,legacy);
  async function connect(device,label) {
    const context = await browser.newContext(device);
    await context.route('https://ltvfbktnretrccmqotbv.supabase.co/**',fixture.intercept);
    await context.route('**/api/refpro/**',route => route.fulfill({json:{games:[],venues:[],logos:[]}}));
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror',error=>errors.push(error.message));
    await login(page,url,label,true);
    try { await nav(page,'Profil'); await waitSynced(page); }
    catch (error) { throw Error('Fixture login: ' + errors.join(' · ') + ' · ' + await page.locator('#main').innerText(),{cause:error}); }
    return page;
  }
  try {
    const phone = await connect({...devices['iPhone 13'],colorScheme:'dark'},'a');
    await nav(phone,'Profil');
    await phone.getByLabel('Anrede (optional)').selectOption('Frau');
    await phone.getByLabel('Titel (optional)').selectOption('custom');
    await phone.getByLabel('Individueller Titel').fill('Dr. rer. pol.');
    await phone.locator('#rp17-profile-form').getByRole('button',{name:'Speichern',exact:true}).click();
    await visible(phone.getByText('Profil gespeichert.',{exact:true}));
    await phone.evaluate(async () => {
      if (RefProData.billingName(db.profile) !== 'Frau Dr. rer. pol. Mara Beispiel' ||
          RefProData.titledName(db.receipts[0].p) !== 'Mara Beispiel') throw Error('Billing names changed unexpectedly');
      const old = await receiptPDF(db.receipts[0]).text();
      if (!old.includes('Mara Beispiel') || old.includes('Frau Dr. rer. pol.')) throw Error('Archived billing PDF changed');
      receiptForm06('practice-game');
      const row = db.receipts.find(item=>item.id!=='archived');
      if (!row || !(await receiptPDF(row).text()).includes('Frau Dr. rer. pol. Mara Beispiel')) throw Error('New billing PDF name missing');
      closeModal();
    });
    await phone.evaluate(() => RP17Features.gameDetails('practice-game'));
    await visible(phone.getByText('Zeitplanung · 5 Std. 45 Min.'));
    await phone.getByText('Zeitplanung · 5 Std. 45 Min.').click();
    await visible(phone.getByText('22:45',{exact:true}));
    await phone.evaluate(() => closeModal());
    await nav(phone,'Coaching');
    await visible(phone.getByRole('heading',{name:'Meine Coachingberichte'}));
    await visible(phone.getByText(/Einträge aus der früheren/));
    assert.equal(await phone.getByText('Fiktive Person').count(),0);
    assert.equal(await phone.evaluate(()=>typeof editCoach),'undefined');
    await phone.evaluate(()=>RefProCoachFiles.open('fictional-coaching'));
    assert.equal(await phone.locator('[data-coaching-list]').count(),0);
    await phone.getByRole('button',{name:'Bericht öffnen'}).click();
    const picker = phone.getByLabel('Berichtsdateien auswählen');
    const submit = phone.locator('#modal').getByRole('button',{name:'Dateien hinzufügen'});
    await picker.setInputFiles({name:'invalid.pdf',mimeType:'application/pdf',buffer:Buffer.from('not a PDF')});
    await submit.click();
    await visible(phone.getByText('Bitte wähle eine gültige PDF-, JPEG-, PNG-, HEIC-, HEIF-, DOCX-, ODT- oder TXT-Datei.'));
    await picker.setInputFiles([{name:'Bewertung.png',mimeType:'',buffer:png},
      {name:'Anlage.pdf',mimeType:'application/octet-stream',buffer:pdf},
      {name:'Kopie.pdf',mimeType:'application/pdf',buffer:pdf}]);
    await submit.click();
    await visible(phone.locator('[data-coaching-list] .card').filter({hasText:'Bewertung.png'}).getByText('Synchronisiert',{exact:true}));
    await phone.waitForFunction(() => [...document.querySelectorAll('[data-coaching-list] [data-file-status-text]')].every(e=>e.textContent==='Synchronisiert'));
    const references = fixture.snapshots.get(ids.a).snapshot.files;
    assert.deepEqual(fixture.snapshots.get(ids.a).snapshot.db.coaches[0].notes,[{text:'alt'}]);
    const names = Object.keys(references).filter(key=>key.startsWith('coach15:'));
    assert.equal(names.length,4);
    assert.equal(new Set(names.map(key=>references[key].hash)).size,3);
    assert.equal(references['coach15:kept'].hash,hash);
    const desktop = await connect({viewport:{width:1250,height:850},colorScheme:'light'},'a');
    await nav(desktop,'Coaching');
    await desktop.getByRole('button',{name:'Bericht öffnen'}).click();
    const card = name => desktop.locator('[data-coaching-list] .card').filter({hasText:name});
    await card('Anlage.pdf').getByRole('button',{name:'Vorschau'}).click();
    await visible(desktop.locator('iframe[title="PDF-Vorschau"]'));
    await desktop.getByRole('button',{name:'Zurück',exact:true}).click();
    await card('Bewertung.png').getByRole('button',{name:'Vorschau'}).click();
    await desktop.getByRole('button',{name:'Vergrößern'}).click();
    await visible(desktop.getByRole('button',{name:'Verkleinern'}));
    await desktop.getByRole('button',{name:'Zurück',exact:true}).click();
    clickConfirm(desktop);
    await card('Kopie.pdf').getByRole('button',{name:'Löschen'}).click();
    await card('Kopie.pdf').waitFor({state:'hidden'});
    await desktop.evaluate(() => RP17.syncNow());
    await phone.evaluate(() => RP17.syncNow());
    await phone.locator('[data-coaching-list] .card').filter({hasText:'Kopie.pdf'}).waitFor({state:'hidden'});
    await visible(card('Anlage.pdf'));
    const exported = phone.waitForEvent('download');
    await phone.evaluate(()=>backup15());
    const backup = JSON.parse(await fs.readFile(await (await exported).path(),'utf8'));
    assert.equal(backup.db.coaches.find(row=>row.id===id).notes[0].text,'alt');
    assert.equal(backup.files.filter(row=>row.key.startsWith('coach15:')).length,3);
    const preserved=backup.files.find(row=>row.key==='coach15:kept');
    assert.deepEqual(Buffer.from(preserved.blob.split(',')[1],'base64'),legacy);
    const other = await connect({viewport:{width:900,height:800}},'b');
    const object = [...fixture.blobs.keys()][0];
    const forbidden = await other.evaluate(async ({id,object})=>{
      RefProCoachFiles.open(id);
      const {error} = await RefProAuth.client.storage.from('rp-documents').download(object);
      return Boolean(error) && !document.querySelector('[data-coaching-list]');
    },{id,object});
    assert.equal(forbidden,true);
  } finally { await browser.close(); instance.close(); }
});

test('reruns the cache-only assignment for EasyRef games added during an in-flight check', {timeout: 45_000}, async () => {
  const {instance,url} = await server();
  const executablePath = process.env.REFPRO_CHROMIUM || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
  const browser = await chromium.launch({executablePath,headless:true,args:['--no-sandbox']});
  const fixture = mocks(), profile = {season:'2026/27',name:'Fiktive Testperson',setup17:{done:true}};
  fixture.snapshots.set(ids.a,{revision:1,snapshot:{db:{profile,games:[],coaches:[],rules:[],receipts:[],rates:{}},files:{}}});
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('https://ltvfbktnretrccmqotbv.supabase.co/**',fixture.intercept);
    await page.route('**/api/refpro/**',route=>route.fulfill({json:{games:[],venues:[],logos:[]}}));
    try { await login(page,url,'a',true); await nav(page,'Profil'); await waitSynced(page); }
    catch (error) { throw Error(errors.join(' · ') + ' · ' + await page.locator('#main').innerText(),{cause:error}); }
    await page.evaluate(async () => {
      const original = RefProOfficial.sync;
      let finish, seen;
      const gate = new Promise(resolve=>{finish=resolve;});
      const runs = [];
      RefProOfficial.sync = async () => {
        runs.push(db.games.filter(game=>game.calendarUid).length);
        if (runs.length===1) await gate;
        if (runs.length===2) seen(runs);
        return '';
      };
      try {
        const second = new Promise((resolve,reject) => {
          seen = resolve;
          setTimeout(() => reject(Error('The match check did not run again')),4000);
        });
        RP17Features.syncOfficial();
        db.games.push({id:'new-calendar',calendarUid:'new-calendar',date:'2027-01-03',home:'Test Heim',away:'Test Gast'});
        RP17Features.syncOfficial();
        finish();
        if (JSON.stringify(await second) !== '[0,1]') throw Error('Unexpected game list when repeated');
      } finally { RefProOfficial.sync = original; }
    });
  } finally { await browser.close(); instance.close(); }
});

test('stores a received report for an own completed assignment and keeps private library records isolated', {timeout:60_000}, async () => {
  const {instance,url}=await server();
  const executablePath=process.env.REFPRO_CHROMIUM || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
  const browser=await chromium.launch({executablePath,headless:true,args:['--no-sandbox']});
  const fixture=mocks();
  const pdf=Buffer.from('%PDF-1.4\n% Received coaching fixture\n%%EOF');
  const played={id:'played-fixture',date:'2026-12-01',time:'19:30',home:'Heimverein',away:'Gastverein',
    league:'DEB Oberliga',status:'Absolviert',season:'2026/27',role:'Linienrichter'};
  const profile={season:'2026/27',name:'Fiktive Testperson',association:'DEB',setup17:{done:true}};
  fixture.snapshots.set(ids.a,{revision:1,snapshot:{db:{profile,games:[played],coaches:[],rules:[],receipts:[],rates:{}},files:{}}});
  fixture.snapshots.set(ids.b,{revision:1,snapshot:{db:{profile:{...profile,association:'BEV'},games:[],coaches:[],rules:[],receipts:[],rates:{}},files:{}}});
  async function connect(device,label) {
    const context=await browser.newContext(device);
    await context.route('https://ltvfbktnretrccmqotbv.supabase.co/**', route=>{
      if (new URL(route.request().url()).pathname.endsWith('/rp17_library_list')) return route.fulfill({headers:{
        'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'POST,OPTIONS'},json:label==='a'?
        [{id:'deb-note',kind:'link',title:'Spielnotiz – DEB',published:true,url:'https://survey.questionstar.com/Spielnotiz-DEB',
          note:'Spieldauer-Disziplinarstrafe, 5 + Spieldauer-Disziplinarstrafe, Matchstrafe'}]:[]});
      return fixture.intercept(route);
    });
    await context.route('**/api/refpro/**',route=>route.fulfill({json:{games:[],venues:[],logos:[]}}));
    const page=await context.newPage();
    await login(page,url,label,true);
    await nav(page,'Profil');
    await waitSynced(page);
    return page;
  }
  try {
    const mobile=await connect({...devices['iPhone 13'],colorScheme:'dark'},'a');
    await nav(mobile,'Coaching');

    await mobile.getByRole('button',{name:'Bericht hinzufügen'}).click();
    await mobile.getByLabel('Absolviertes Spiel (optional)').selectOption('played-fixture');
    await mobile.getByLabel('Coach (optional)').fill('Beispielcoach');
    await mobile.getByLabel('Persönliche Notizen').fill('Eigene Notiz');
    await mobile.getByLabel('Berichtsdatum').fill('2026-12-04');
    await mobile.getByLabel('Berichte als PDF, Foto, DOCX, ODT oder TXT').setInputFiles([
      {name:'Bewertung.pdf',mimeType:'',buffer:pdf},
      {name:'Screenshot.png',mimeType:'',buffer:await fs.readFile(path.join(root,'icon-192.png'))}]);
    await mobile.locator('#modal').getByRole('button',{name:'Speichern',exact:true}).click();
    await visible(mobile.locator('[data-coaching-list] .card').filter({hasText:'Screenshot.png'}));
    await mobile.getByLabel('Berichtsdateien auswählen').setInputFiles([{name:'Nachtrag.pdf',mimeType:'application/pdf',
      buffer:Buffer.from('%PDF-1.4\n% Synthetic follow-up\n%%EOF')}]);
    await mobile.getByRole('button',{name:'Dateien hinzufügen'}).click();
    await visible(mobile.locator('[data-coaching-list] .card').filter({hasText:'Nachtrag.pdf'}));
    await visible(mobile.locator('[data-coaching-list] .card').filter({hasText:'Bewertung.pdf'}).getByText('Synchronisiert',{exact:true}));
    await mobile.getByRole('button',{name:'Schließen',exact:true}).click();
    await nav(mobile,'Regelwerk');
    await visible(mobile.getByText('Spielnotiz – DEB',{exact:true}));
    assert.equal(await mobile.locator('[data-library-central] a').getAttribute('href'),'https://survey.questionstar.com/Spielnotiz-DEB');
    await mobile.locator('#rp-private-library').getByRole('button',{name:'+ Hinzufügen'}).click();
    await mobile.getByLabel('Art',{exact:true}).selectOption('contact');
    await mobile.getByLabel('Titel oder vollständiger Name').fill('Privater Testkontakt');
    await mobile.getByText('Kontaktdaten',{exact:true}).click();
    await mobile.getByLabel('Telefon',{exact:true}).fill('+49 123 456');
    await mobile.getByLabel('E-Mail',{exact:true}).fill('test@example.invalid');
    await mobile.locator('#modal').getByRole('button',{name:'Speichern',exact:true}).click();
    await visible(mobile.getByRole('link',{name:'Telefon +49 123 456'}));
    assert.equal(await mobile.getByRole('link',{name:'E-Mail test@example.invalid'}).getAttribute('href'),'mailto:test@example.invalid');
    await mobile.evaluate(()=>RP17.syncNow());

    const desktop=await connect({viewport:{width:1250,height:850},colorScheme:'light'},'a');
    await nav(desktop,'Coaching');

    await visible(desktop.getByText('Heimverein – Gastverein',{exact:true}));
    await desktop.getByRole('button',{name:'Bericht öffnen'}).click();
    await visible(desktop.getByText('Screenshot.png',{exact:true}));
    await visible(desktop.getByText('Eigene Notiz',{exact:true}));
    assert.equal(fixture.snapshots.get(ids.a).snapshot.db.coaches[0].date,'2026-12-04');
    const downloaded=desktop.waitForEvent('download');
    await desktop.locator('[data-coaching-list] .card').filter({hasText:'Bewertung.pdf'}).getByText('Herunterladen').click();
    assert.deepEqual(await fs.readFile(await (await downloaded).path()),pdf);
    await desktop.getByRole('button',{name:'Schließen',exact:true}).click();
    const docx=Buffer.from(await desktop.evaluate(()=>Array.from(fflate.zipSync({
      'word/document.xml':fflate.strToU8('<w:document xmlns:w="urn:word"><w:p><w:t>Testinhalt &lt;img&gt;</w:t></w:p></w:document>'),'[Content_Types].xml':new Uint8Array(1)}))));
    for (const day of ['2025-07-03','2025-11-18']) {
      await desktop.getByRole('button',{name:'Bericht hinzufügen'}).click();
      await desktop.getByLabel('Berichtsdatum').fill(day);
      await desktop.getByLabel('Spiel oder Titel').fill(day);
      const file=desktop.getByLabel('Berichte als PDF, Foto, DOCX, ODT oder TXT');
      const save=desktop.locator('#modal').getByRole('button',{name:'Speichern',exact:true});
      await file.setInputFiles({name:'Test.docx',mimeType:'',buffer:pdf});
      await save.click();
      await visible(desktop.getByText('Ungültiges Office-Dokument.'));
      await file.setInputFiles({name:'Test.docx',mimeType:'',buffer:docx});
      await save.click();
      await visible(desktop.getByText('Test.docx',{exact:true}));
      await desktop.locator('[data-coaching-list]').getByText('Vorschau').click();
      await visible(desktop.locator('#modal pre').filter({hasText:'Testinhalt <img>'}));
      assert.equal(await desktop.locator('#modal pre img').count(),0);
      await desktop.locator('#modal').getByText('Zurück',{exact:true}).click();
      const saved=desktop.waitForEvent('download');
      await desktop.locator('[data-coaching-list]').getByText('Herunterladen').click();
      assert.deepEqual(await fs.readFile(await (await saved).path()),docx);
      await desktop.getByRole('button',{name:'Schließen',exact:true}).click();
    }
    assert.deepEqual(await desktop.locator('#main h2').filter({hasText:/^Saison/}).allTextContents(),['Saison 2026/27','Saison 2025/26']);
    assert.deepEqual(await desktop.locator('#main article h3').allTextContents(),['Heimverein – Gastverein','2025-11-18','2025-07-03']);
    await desktop.evaluate(()=>RP17.syncNow());
    await mobile.evaluate(()=>RP17.syncNow());
    assert.equal(await mobile.evaluate(()=>db.coaches.length),3);
    clickConfirm(desktop);
    await desktop.locator('#main article').filter({hasText:'2025-07-03'}).getByText('Löschen').click();
    await desktop.getByText('2025-07-03',{exact:true}).waitFor({state:'hidden'});
    await desktop.evaluate(()=>RP17.syncNow());
    await mobile.evaluate(()=>RP17.syncNow());
    assert.equal(await mobile.evaluate(()=>db.coaches.length),2);
    await nav(desktop,'Regelwerk');
    await visible(desktop.getByText('Privater Testkontakt',{exact:true}));
    const other=await connect({viewport:{width:950,height:700}},'b');
    await nav(other,'Regelwerk');
    assert.equal(await other.getByText('Privater Testkontakt',{exact:true}).count(),0);
    assert.equal(await other.getByText('Spielnotiz – DEB',{exact:true}).count(),0);
  } finally { await browser.close(); instance.close(); }
});

test('a manually saved past game appears immediately and syncs from the iPhone app to the web', {timeout:40_000}, async () => {
  const {instance,url} = await server();
  const browser = await browserForSafariRegression();
  const fixture = mocks();
  fixture.snapshots.set(ids.a,{revision:1,snapshot:{db:{
    profile:{season:'2026/27',name:'Test Konto',setup17:{done:true},cost:.3},
    games:[],coaches:[],rules:[],receipts:[],rates:{}
  },files:{}}});
  async function open(mobile){
    const context = await browser.newContext(mobile?devices['iPhone 13']:{viewport:{width:1200,height:850}});
    if(mobile)await context.addInitScript(()=>Object.defineProperty(navigator,'standalone',{get:()=>true}));
    await context.route('https://ltvfbktnretrccmqotbv.supabase.co/**',fixture.intercept);
    await context.route('**/api/refpro/**',route=>route.fulfill({status:503,json:{}}));
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date('2026-12-28T10:00:00Z'));
    await login(page,url,'a');
    return page;
  }
  try{
    const phone = await open(true);
    await nav(phone,'Spiele');
    await phone.getByRole('button',{name:'+ Spiel hinzufügen',exact:true}).click();
    await phone.getByRole('button',{name:'Manuell hinzufügen',exact:true}).click();
    const editor = phone.getByRole('dialog');
    await editor.getByLabel('Spieldatum',{exact:true}).fill('2026-12-26');
    await editor.getByLabel('Heimmannschaft',{exact:true}).fill('Manueller Testheimverein');
    await editor.getByLabel('Gastmannschaft',{exact:true}).fill('Manueller Testgastverein');
    await editor.getByRole('button',{name:'Speichern',exact:true}).click();
    assert.ok(await phone.locator('#glist [data-game-card]').getByText(/Manueller Testheimverein/).isVisible());
    await nav(phone,'Profil');
    await phone.evaluate(()=>RP17.syncNow());
    await waitSynced(phone);
    const saved = fixture.snapshots.get(ids.a).snapshot.db.games;
    assert.equal(saved.length,1);
    assert.equal(saved[0].date,'2026-12-26');
    const desktop = await open(false);
    await nav(desktop,'Spiele');
    await desktop.getByRole('button',{name:'Vergangene Spiele',exact:true}).click();
    await visible(desktop.locator('#glist [data-game-card]').getByText(/Manueller Testheimverein/));
  }finally{await browser.close();instance.close()}
});

test('imports a real DEB match link on an iPhone layout, preserves entry on errors and deduplicates on desktop', {timeout:55_000}, async () => {
  const {legacyFixtures} = await import('../worker/legacy-schedule.mjs');
  const {official} = require('./fixtures/deb-live-easyref-2026-12-10.json').cases[0];
  const source = require('../worker/deb-sources17.json').sources.find(row => row.url === official.schedule);
  const [game] = legacyFixtures({games:[{
    id:official.id,divisionId:'22668',status:'Spielplan',
    cells:[official.date,official.time,official.date+official.time,official.home,'','',':','','',official.away,official.venue,'','']
  }]}, source);
  const bev = require('./fixtures/deb-live-bev-21620-links.json');
  const bevSource = require('../worker/deb-sources17.json').sources.find(row => row.url === bev.sourceUrl);
  const [bevResult] = legacyFixtures({games:[bev.games[1]]},bevSource,[],true);
  const currentReport = 'https://deb-online.live/?' + new URLSearchParams({
    hl_div: new URL(source.url).searchParams.get('divisionId'), hl_game:game.id
  });
  const currentGame = {...game,report:currentReport};
  const {instance,url} = await server();
  const browser = await browserForSafariRegression();
  const fixture = mocks();
  const profile = {season:'2026/27',name:'Fiktives Konto',setup17:{done:true},cost:.3,
    assignmentDefaults17:{'DEB U17 Division 2':{role:'Schiedsrichter',system:'2'}}};
  fixture.snapshots.set(ids.a,{revision:1,snapshot:{db:{profile,games:[],receipts:[],rules:[],coaches:[],rates:{}},files:{}}});
  let fail = true;
  let cacheGame;
  async function device(mobile) {
    const context = await browser.newContext(mobile ? {...devices['iPhone 13'],colorScheme:'dark'} : {colorScheme:'light'});
    await context.route('https://ltvfbktnretrccmqotbv.supabase.co/**',fixture.intercept);
    await context.route('**/api/refpro/**',async route=>{
      const target = new URL(route.request().url());
      if (target.pathname.endsWith('/deb/game-link')) {
        const {url:report} = route.request().postDataJSON();
        const match = [game,currentGame,bevResult].find(row=>row.report === report);
        assert.ok(match);
        return fail ? route.fulfill({status:503,json:{message:'Offline'}}) :
          route.fulfill({json:{state:'matched',game:match,checked:Date.UTC(2026,11,11,8)}});
      }
      if (target.pathname.endsWith('/deb/feed')) return route.fulfill({json:{games:cacheGame ? [cacheGame] : []}});
      return route.fulfill({json:{}});
    });
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date('2026-12-11T09:00:00Z'));
    await login(page,url,'a');
    await page.waitForFunction(()=>typeof db!=='undefined' && db.profile.name==='Fiktives Konto');
    await page.addLocatorHandler(page.locator('#modal').getByRole('button',{name:'Später erledigen'}),button=>button.click(),{noWaitAfter:true});
    return page;
  }
  async function open(page) {
    await page.getByRole('button',{name:'+ Spiel hinzufügen',exact:true}).click();
    await page.getByRole('button',{name:'Über Spiel-Link hinzufügen',exact:true}).click();
    return page.getByRole('dialog');
  }
  try {
    const phone = await device(true);
    await phone.evaluate(()=>{
      db.personalRoutes17 = [{id:'garmisch-test',arenaId:'garmisch',name:'Olympia-Eissport-Zentrum',
        address:{city:'Garmisch-Partenkirchen'},originKey:RP17Trips.homeKey(db.profile),
        outboundKm:30,inboundKm:30,totalKm:60,outboundMinutes:35,inboundMinutes:35,minutes:70}];
      if (!save()) throw Error('Test route could not be saved');
    });
    await nav(phone,'Spiele');
    const dialog = await open(phone);
    const input = dialog.getByLabel('DEB-LIVE-Spiel-Link');
    await input.fill('https://example.invalid/spielbericht');
    await dialog.getByRole('button',{name:'Spiel übernehmen',exact:true}).click();
    await visible(dialog.getByText(/Link zum gesamten Spielplan/));
    await input.fill(currentReport + '&utm_source=messages');
    await dialog.getByRole('button',{name:'Spiel übernehmen',exact:true}).click();
    await visible(dialog.getByText(/Dein Link bleibt erhalten/));
    assert.equal(await input.inputValue(),currentReport + '&utm_source=messages');
    fail = false;
    await dialog.getByRole('button',{name:'Spiel übernehmen',exact:true}).click();
    await visible(dialog.getByRole('heading',{name:'Spiel prüfen'}));
    assert.equal(await phone.evaluate(()=>db.games.length),0);
    assert.equal(await dialog.getByLabel('Funktion',{exact:true}).inputValue(),'Schiedsrichter');
    assert.equal(await dialog.getByLabel('Honorar €',{exact:true}).inputValue(),'125');
    assert.match(await dialog.locator('[data-link-fixture]').textContent(),/16:30.*U17/);
    await visible(dialog.locator('[data-link-travel]').getByText('60 km'));
    await visible(dialog.locator('[data-link-travel]').getByText('4 Std. 10 Min.'));
    await dialog.getByRole('button',{name:'Spiel speichern',exact:true}).click();
    await phone.waitForFunction(()=>db.games.length === 1);
    const saved = await phone.evaluate(()=>db.games[0]);
    assert.deepEqual([saved.officialId15,saved.fee,saved.km,saved.arenaId17],[official.id,125,60,'garmisch']);
    assert.equal(saved.deb16.source,currentReport);
    assert.ok(saved.linkImport17);
    await phone.evaluate(()=>RP17.syncNow());
    await nav(phone,'Profil');
    await waitSynced(phone);
    const desktop = await device(false);
    await desktop.waitForFunction(id=>db.games.some(game=>game.officialId15===id),official.id);
    await nav(desktop,'Spiele');
    const again = await open(desktop);
    await again.getByLabel('DEB-LIVE-Spiel-Link').fill(game.report);
    await again.getByRole('button',{name:'Spiel übernehmen',exact:true}).click();
    await visible(again.getByRole('heading',{name:'Spiel bereits vorhanden'}));
    assert.equal(await desktop.evaluate(()=>db.games.length),1);
    cacheGame = {...game,status:'Beendet',hs:2,as:1,periods:'1:0 · 1:0 · 0:1',complete:true};
    await desktop.clock.setFixedTime(new Date('2026-12-12T20:00:00Z'));
    await again.getByRole('button',{name:/SC Riessersee.*SC Bietigheim/}).click();
    await desktop.keyboard.press('Escape');
    await desktop.evaluate(async()=>{ await RefProOfficial.load(true); await RefProOfficial.sync(false,true); });
    await desktop.waitForFunction(()=>db.games[0].result15?.hs===2);
    assert.equal(await desktop.evaluate(()=>db.games[0].fee),125);

    const finished = await open(desktop);
    await finished.getByLabel('DEB-LIVE-Spiel-Link').fill(bevResult.report);
    await finished.getByRole('button',{name:'Spiel übernehmen',exact:true}).click();
    await visible(finished.getByText(/Beendet.*6:1.*1:1/));
    await finished.getByLabel('Schiedsrichtersystem').selectOption({label:'3-Mann-System'});
    await finished.getByLabel('Funktion',{exact:true}).selectOption('Hauptschiedsrichter');
    await finished.getByText('Ergebnis korrigieren',{exact:true}).click();
    await finished.getByLabel('Tore Heim').fill('7');
    await finished.getByRole('button',{name:'Spiel speichern',exact:true}).click();
    await desktop.waitForFunction(id=>db.games.some(game=>game.officialId15===id && game.resultManual15 && game.result15.hs===7),bevResult.id);
    assert.deepEqual(await desktop.evaluate(id=>{
      const game = db.games.find(row=>row.officialId15===id);
      return [game.deb16.org,game.time,game.role,game.result15.source];
    },bevResult.id),['BEV','','Hauptschiedsrichter',bevResult.report]);
  } finally { await browser.close(); instance.close(); }
});

test('fills a historical Excel assignment from published fixtures and undoes only the imported official changes', {timeout:45_000}, async () => {
  const {official} = require('./fixtures/deb-live-easyref-2026-12-10.json').cases[0];
  const source = require('../worker/deb-sources17.json').sources.find(row=>row.url===official.schedule);
  const {legacyFixtures}=await import('../worker/legacy-schedule.mjs');
  const [record]=legacyFixtures({games:[{
    id:official.id,divisionId:'22668',status:'Spielplan',
    cells:[official.date,official.time,official.date+official.time,official.home,'','',':','','',official.away,official.venue,'','']
  }]},source);
  const fixture=mocks();
  const old = {id:'excel-before',excelId:'archive',date:record.date,season:'2026/27',venue:'Olympia-Eissport-Zentrum',
    league:'U17',status:'Absolviert',personalStatus15:'confirmed',fee:84,km:48,notes:'Alte Notiz',paid:true,actualExtra:6};
  fixture.snapshots.set(ids.a,{revision:1,snapshot:{db:{profile:{season:'2026/27',name:'Fiktives Konto',setup17:{done:true}},
    games:[old],receipts:[],rules:[],coaches:[],rates:{}},files:{}}});
  const {instance,url}=await server();
  const browser=await browserForSafariRegression();
  try {
    const phone=await browser.newContext({...devices['iPhone 13'],colorScheme:'dark'});
    let available=false, reads=0;
    await phone.route('https://ltvfbktnretrccmqotbv.supabase.co/**',fixture.intercept);
    await phone.route('**/api/refpro/**',async(route)=>{
      const url = new URL(route.request().url());
      if (url.pathname.endsWith('/deb/history')) {
        const [window] = route.request().postDataJSON().windows;
        const key=[window.month,window.org,window.age,window.level,window.division].join('|');
        assert.deepEqual(window,{month:'2026-12',org:'',age:'u17',level:'',division:''});
        reads++;
        return route.fulfill({json:{windows:[available ? {key,state:'available',from:record.date,to:record.date,games:[record]} :
          {key,state:'queued',games:[]}]}});
      }
      return route.fulfill({json:{games:[],venues:[],logos:[]}});
    });
    const page=await phone.newPage();
    await page.clock.setFixedTime(new Date('2026-12-15T13:00:00Z'));
    await login(page,url,'a',true);
    await nav(page,'Profil');
    await waitSynced(page);
    await page.waitForFunction(()=>typeof db!=='undefined' && db.games.some(game=>game.id==='excel-before'));
    await nav(page,'Statistik');
    await page.getByRole('button',{name:'Spieldaten vervollständigen',exact:true}).click();
    const dialog=page.getByRole('dialog');
    await dialog.getByRole('button',{name:'Prüfung starten'}).click();
    await visible(dialog.getByRole('status').filter({hasText:'1 vorgemerkt'}));
    assert.equal(reads,1);
    available=true;
    await page.clock.setFixedTime(new Date('2026-12-15T13:03:00Z'));
    await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')));
    await visible(dialog.getByRole('status').filter({hasText:'1 geprüft · 1 zugeordnet'}));
    assert.equal(reads,2);
    assert.deepEqual(await page.evaluate(()=>[db.games[0].id,db.games[0].home,db.games[0].time,db.games[0].fee,db.games[0].km,
      db.games[0].paid,db.games[0].actualExtra]),[old.id,record.home,record.time,84,48,true,6]);
    await dialog.getByRole('button',{name:'Schließen',exact:true}).click();
    await page.evaluate(()=>{
      db.games[0].notes='Spätere Notiz';
      save();
      RP17Features.gameDetails(db.games[0].id);
    });
    await visible(dialog.getByRole('link',{name:'Offizieller Spielbericht'}));
    await dialog.getByRole('button',{name:'Offizielle Zuordnung rückgängig machen'}).click();
    assert.deepEqual(await page.evaluate(()=>[db.games[0].id,db.games[0].notes,db.games[0].officialId15,db.games[0].fee]),
      [old.id,'Spätere Notiz',undefined,84]);
  } finally {await browser.close();instance.close();}
});

test('release gates preserve private calendar settings and offer local ICS preview without third-party calls', {timeout:30000},async()=>{
  const {instance,url}=await server();
  const browser=await browserForSafariRegression(), fixture=mocks();
  const calendar17='https://easyref.gamepitch.net/private-fixture.ics';
  const profile={season:'2026/27',name:'Test',setup17:{done:true}};
  fixture.snapshots.set(ids.a,{revision:1,snapshot:{db:{profile,calendar17,ui17:{autoCalendar:true},
    games:[],coaches:[],rules:[],receipts:[],rates:{}},files:{}}});
  try {
    const page=await browser.newPage({...devices['iPhone 13'],serviceWorkers:'block'});
    const blocked=[], errors=[];
    page.on('pageerror',err=>errors.push(err.name));
    await page.route('**/*',async route=>{
      const target=new URL(route.request().url());
      if (target.host==='ltvfbktnretrccmqotbv.supabase.co') return fixture.intercept(route);
      if (target.origin!==url || /^\/api\/refpro\/(calendar|deb|logos)/.test(target.pathname)) {
        blocked.push(target.hostname);return route.abort();
      }
      if(target.pathname==='/assets/config17.js'){
        const original=await route.fetch();
        return route.fulfill({response:original,body:await original.text()+
          '\nglobalThis.RefProConfig={...globalThis.RefProConfig,releaseSite:true,clubLogos:false,easyRefOnline:false,officialOnline:false};'});
      }
      if(target.pathname.startsWith('/api/')) return route.fulfill({json:{venues:[]}});
      return route.continue();
    });
    await login(page,url,'a',true);
    await nav(page,'Profil');await waitSynced(page);
    assert.equal(await page.getByLabel('Persönlicher EasyRef-Link (optional)').inputValue(),'Link gespeichert');
    await page.getByRole('button',{name:'EasyRef-Link bearbeiten'}).click();
    assert.equal(await page.getByLabel('Persönlicher EasyRef-Link (optional)').inputValue(),'');
    const newLink='https://easyref.gamepitch.net/changed-while-paused.ics';
    await page.getByLabel('Persönlicher EasyRef-Link (optional)').fill(newLink);
    await page.locator('#rp17-profile-form').getByRole('button',{name:'Speichern',exact:true}).click();
    await visible(page.getByText('Profil gespeichert.',{exact:true}));
    await nav(page,'Spiele');
    assert.equal(await page.getByRole('button',{name:'EasyRef – Spiele abrufen'}).count(),0);
    assert.equal(await page.getByText('Mit DEB LIVE abgleichen').count(),0);
    await page.getByRole('button',{name:'EasyRef importieren'}).click();
    assert.equal(await page.getByLabel('Kalenderadresse').count(),0);
    const ics=['BEGIN:VCALENDAR','VERSION:2.0','BEGIN:VEVENT','UID:local@example.invalid',
      'DTSTART:20270108T193000','SUMMARY:Kalender Heim – Kalender Gast','END:VEVENT','END:VCALENDAR'].join('\r\n');
    await page.getByLabel('ICS-Datei auswählen').setInputFiles({name:'Test.ics',mimeType:'text/calendar',buffer:Buffer.from(ics)});
    await visible(page.getByRole('heading',{name:'EasyRef-Einteilungen prüfen'}));
    assert.deepEqual(await page.evaluate(()=>[RP17.calendarLink(),db.ui17.autoCalendar,db.games.length]),[newLink,true,0]);
    await page.getByRole('button',{name:'Alle übernehmen',exact:true}).click();
    assert.deepEqual(await page.evaluate(()=>db.games.map(g=>[g.home,g.away,g.date])),
      [['Kalender Heim','Kalender Gast','2027-01-08']]);
    assert.deepEqual(errors,[]);
    assert.deepEqual(blocked,[]);
  } finally {await browser.close();instance.close();}
});

test('public contact retries safely and 0.18.1 statistics are gated and rendered on mobile', {timeout:40000},async()=>{
  const {instance,url}=await server();
  const executablePath=process.env.REFPRO_CHROMIUM || (existsSync('/usr/bin/chromium')?'/usr/bin/chromium':undefined);
  const browser=await chromium.launch({executablePath,headless:true,args:['--no-sandbox']});
  const fixture=mocks();
  let opens=0,reports=0,contacts=0;
  try {
    const context=await browser.newContext({...devices['iPhone 13'],defaultBrowserType:'chromium',serviceWorkers:'block'});
    await context.route('**/assets/config17.js*',async route=>{
      const original=await route.fetch();
      await route.fulfill({response:original,body:(await original.text())+
        '\nglobalThis.RefProConfig={...globalThis.RefProConfig,releaseSite:true,usage181:true};'});
    });
    await context.route('**/api/refpro/**',async route=>{
      if(!route.request().url().endsWith('/contact'))return route.fulfill({json:{rows:[],games:[]}});
      assert.equal(route.request().headers().authorization,undefined);
      assert.deepEqual(route.request().postDataJSON(),{email:'probe@example.invalid',message:'Anfrage für den Test'});
      contacts++;
      return route.fulfill({status:contacts===1?429:200,json:{accepted:contacts===2}});
    });
    await context.route('https://ltvfbktnretrccmqotbv.supabase.co/**',route=>{
      const rpc=new URL(route.request().url()).pathname.split('/').at(-1);
      const reply=json=>route.fulfill({json,headers:{'access-control-allow-origin':'*'}});
      if (route.request().method()==='OPTIONS') return fixture.intercept(route);
      if (rpc==='rp17_beta_public')return reply({registration:'closed',legal:{contact:'test@example.invalid'}});
      if (rpc==='rp181_open'){opens++;return reply(null);}
      if (rpc==='rp181_usage'){
        reports++;
        return reply({daily:[{day:'2026-12-17',active:2,opens:5}],accounts:{
          [ids.a]:{opens:3,days:1,last_seen:'2026-12-17T10:20:00Z'}}});
      }
      return fixture.intercept(route);
    });
    const page=await context.newPage();
    await page.goto(url);
    await page.getByRole('button',{name:'Kontakt',exact:true}).first().click();
    assert.equal(await page.locator('#modal a[href^="mailto:"]').getAttribute('href'),'mailto:kontakt@ref-pro.de');
    assert.doesNotMatch(await page.locator('#modal').innerText(),/test@example.invalid/);
    const form=page.locator('#rp18-contact');
    await form.locator('input').fill('probe@example.invalid');
    await form.locator('textarea').fill('Anfrage für den Test');
    await form.locator('button').click();
    await visible(form.getByText(/Versand nicht bestätigt/));
    assert.equal(await form.locator('textarea').inputValue(),'Anfrage für den Test');
    await form.locator('button').click();
    await visible(form.getByText(/zum Versand angenommen/));
    assert.equal(await form.locator('textarea').inputValue(),'');
    await page.keyboard.press('Escape');
    assert.equal(opens+reports,0);
    await login(page,url,'admin');
    await page.waitForFunction(()=>typeof RP17!=='undefined' && RP17.nowActive,null,{timeout:8000});
    await page.evaluate(()=>RP17Beta.profile({id:'00000000-0000-4000-8000-000000000004',status:'active'}));
    await page.goto(url+'/admin/');
    await visible(page.locator('#usage-181 summary'));
    assert.match(await page.locator('#usage-181 summary').innerText(),/2 heute aktiv · 5 App-Aufrufe/);
    await visible(page.getByText(/3 Aufrufe · 1 von 14 Tagen/));
    assert.equal(contacts,2);
    assert.equal(reports,1);
    assert.equal(opens,1);
  } finally {await browser.close();instance.close();}
});

test('personal EasyRef import on iPhone PWA stages privately, previews changes and uses only manual requests', {timeout:60000},async()=>{
  const fixture=mocks();
  const link='https://easyref.gamepitch.net/personal-fixture.ics';
  const otherLink='https://easyref.gamepitch.net/changed-fixture.ics';
  const profile={season:'2026/27',name:'Test Konto',setup17:{done:true},cost:.3};
  fixture.snapshots.set(ids.a,{revision:1,snapshot:{db:{profile,ui17:{autoCalendar:true,calendarConsent181:true},
    games:[],coaches:[],receipts:[],rules:[],rates:{}},files:{}}});
  let stage=0, calls=0, signedUp=false, requestedLink;
  const event=(n,time='193000',status='CONFIRMED',sequence=0)=>['BEGIN:VEVENT','UID:calendar-'+n+'@example.invalid',
    'DTSTART:202701'+String(n).padStart(2,'0')+'T'+time,'STATUS:'+status,'SEQUENCE:'+sequence,
    'SUMMARY:Kalender Heim '+n+' – Kalender Gast '+n,n===11?'X-EASYREF-LEAGUE:DEL 2':'X-EASYREF-LEAGUE:DEB Oberliga Süd',
    ...(n===11?['X-EASYREF-ROLE:LSR']:[]),
    'LOCATION:Test-Eishalle','END:VEVENT'];
  const {instance,url}=await server(async(target,res)=>{
    const send=(data,status=200,headers={})=>res.writeHead(status,{...headers,'Content-Type':'application/json'}).end(JSON.stringify(data));
    if(target.pathname==='/assets/config17.js'){
      const config=await fs.readFile(path.join(root,'assets/config17.js'),'utf8');
      res.writeHead(200,{'Content-Type':'application/javascript'}).end(config.replace('https://ltvfbktnretrccmqotbv.supabase.co',url)+
        '\n globalThis.RefProConfig={...globalThis.RefProConfig,releaseSite:true,easyRefOnline:true,officialOnline:false};');
      return true;
    }
    if(!/^\/(auth|rest|api)\//.test(target.pathname))return false;
    const req=res.req,chunks=[];
    for await(const part of req)chunks.push(part);
    const body=()=>JSON.parse(Buffer.concat(chunks).toString()||'{}');
    if(target.pathname==='/auth/v1/signup'){
      signedUp=true;
      assert.equal(body().email,'a@example.invalid');
      assert.deepEqual(body().data,{});
      assert.ok(!JSON.stringify(body()).includes(link));
      send({user:{id:ids.a,email:'a@example.invalid',aud:'authenticated',user_metadata:{},app_metadata:{}}});
    }else if(target.pathname==='/rest/v1/rpc/rp17_beta_public'){
      send({registration:'manual',legal:{}});
    }else if(target.pathname==='/api/refpro/calendar'){
      assert.equal(target.search,'');
      assert.equal(req.method,'POST');
      assert.ok(req.headers.authorization?.startsWith('Bearer '));
      requestedLink=body().url;calls++;
      const rows=stage ? [event(8,'194500','CONFIRMED',1),event(9,'193000','CANCELLED',1),event(11)] :
        [event(8),event(9),event(10),event(11)];
      send({ics:['BEGIN:VCALENDAR','VERSION:2.0',...rows.flat(),'END:VCALENDAR'].join('\r\n')});
    }else if(target.pathname.startsWith('/api/'))send({});
    else await fixture.intercept({request:()=>({url:()=>target.href,headers:()=>req.headers,method:()=>req.method,postDataJSON:body}),
      fulfill:({status,json,headers})=>send(json,status,headers)});
    return true;
  });
  const browser=await browserForSafariRegression();
  try{
    const context=await browser.newContext({...devices['iPhone 13']});
    await context.addInitScript(()=>Object.defineProperty(navigator,'standalone',{get:()=>true}));
    await context.route('https://**',r=>r.abort());
    const page=await context.newPage();
    await page.clock.setFixedTime(new Date('2026-12-18T10:00:00Z'));
    await page.addLocatorHandler(page.locator('#modal').getByRole('button',{name:'Später erledigen',exact:true}),
      button=>button.click(),{noWaitAfter:true});
    await page.goto(url);
    await page.getByRole('button',{name:'Registrieren',exact:true}).click();
    await page.getByLabel('E-Mail-Adresse',{exact:true}).fill('a@example.invalid');
    await page.getByLabel('Passwort',{exact:true}).fill('Testpasswort-123');
    await page.getByText('Persönlicher EasyRef-Kalender (optional)',{exact:true}).click();
    await page.getByLabel('Persönlicher EasyRef-Link (optional)',{exact:true}).fill(link);
    assert.ok(await page.locator('#rp17-auth-form').evaluate((form,value)=>![...new FormData(form).values()].includes(value),link));
    await page.getByRole('button',{name:'Konto erstellen'}).click();
    await visible(page.getByText(/Prüfe dein Postfach/));
    assert.ok(signedUp);
    assert.equal(calls,0);
    assert.ok(await page.evaluate(()=>!!localStorage.getItem('refpro17-pending-calendar')));
    await page.getByRole('button',{name:'Zur Anmeldung',exact:true}).click();
    await login(page,url,'a',true);
    await nav(page,'Profil');await waitSynced(page);
    await page.waitForFunction(()=>!localStorage.getItem('refpro17-pending-calendar')&&!!RP17.calendarLink());
    assert.equal(await page.getByLabel('Persönlicher EasyRef-Link (optional)').inputValue(),'Link gespeichert');
    assert.equal(await page.evaluate(value=>document.documentElement.outerHTML.includes(value),link),false);
    assert.equal(calls,0);
    await nav(page,'Spiele');
    const dialog=page.getByRole('dialog');
    async function fetchCalendar(){
      await page.getByRole('button',{name:'EasyRef – Spiele abrufen',exact:true}).click();
      await visible(dialog.getByRole('heading',{name:'EasyRef-Einteilungen prüfen'}));
    }
    await fetchCalendar();
    assert.equal(requestedLink,link);
    assert.equal(calls,1);
    assert.equal(await dialog.locator('input[type=password],input[type=url],input[type=file]').count(),0);
    await visible(dialog.getByText(/19:30.*DEB Oberliga Süd.*Test-Eishalle/).first());
    await dialog.getByRole('checkbox',{name:/Kalender Heim 9/}).uncheck();
    await dialog.getByRole('button',{name:'Auswahl übernehmen',exact:true}).click();
    await page.waitForFunction(()=>db.games.length===3);
    await fetchCalendar();
    await visible(dialog.getByText(/1 neu · 3 vorhanden/));
    await dialog.getByRole('button',{name:'Alle übernehmen',exact:true}).click();
    await page.waitForFunction(()=>db.games.length===4);
    assert.deepEqual(await page.evaluate(()=>{
      const {league,fee,role,system,officialPending17}=db.games.find(game=>game.date==='2027-01-11');
      return {league,fee,role,system,officialPending17};
    }),{league:'DEL2',fee:328,role:'Linienrichter',system:'',officialPending17:undefined});
    stage=1;
    await fetchCalendar();
    await visible(dialog.getByText('Im aktuellen Abruf nicht enthalten. Die Einteilung bleibt gespeichert.'));
    await visible(dialog.getByText('Abgesagt',{exact:true}));
    assert.ok(await dialog.locator('[data-easyref-submit]').isDisabled());
    await dialog.getByRole('checkbox',{name:/Kalender Heim 8/}).check();
    await dialog.getByRole('button',{name:'Auswahl übernehmen',exact:true}).click();
    assert.deepEqual(await page.evaluate(()=>db.games.map(g=>[g.date,g.time,g.status]).sort()),[
      ['2027-01-08','19:45','Eingeteilt'],['2027-01-09','19:30','Eingeteilt'],
      ['2027-01-10','19:30','Eingeteilt'],['2027-01-11','19:30','Eingeteilt']
    ]);
    await nav(page,'Profil');
    const form=page.locator('#rp17-profile-form');
    await form.getByRole('button',{name:'EasyRef-Link bearbeiten'}).click();
    const field=form.getByLabel('Persönlicher EasyRef-Link (optional)',{exact:true});
    assert.equal(await field.inputValue(),'');
    await field.fill(otherLink);
    await form.getByRole('button',{name:'Speichern',exact:true}).click();
    await visible(form.getByText('Profil gespeichert.'));
    assert.equal(calls,3);
    await nav(page,'Spiele');
    await fetchCalendar();
    assert.equal(requestedLink,otherLink);
    assert.equal(await dialog.getByText(/Im aktuellen Abruf nicht enthalten/).count(),0);
    await dialog.getByRole('button',{name:'Abbrechen',exact:true}).click();
    await nav(page,'Profil');
    await form.getByRole('button',{name:'EasyRef-Link entfernen'}).click();
    await form.getByRole('button',{name:'Speichern',exact:true}).click();
    await visible(form.getByText('Profil gespeichert.'));
    await page.evaluate(()=>RP17.syncNow());
    await waitSynced(page);
    await page.waitForFunction(()=>!RP17.calendarLink());
    assert.equal(fixture.snapshots.get(ids.a).snapshot.db.calendar17,undefined);
    assert.equal(fixture.snapshots.get(ids.a).snapshot.db.games.length,4);
    assert.equal(calls,4);
  }finally{await browser.close();instance.close()}
});

test('result sync on iPhone PWA merges clocks and shows real differences in German', {timeout: 55000}, async()=>{
 const browser=await browserForSafariRegression();
 // Use a real local HTTP transport for authentication and sync. In WebKit
 // intercepted requests may not include the full fetch body after navigation.
 const fixture=mocks();
 const {instance,url}=await server(async (target,res)=>{
   if(target.pathname==='/assets/config17.js'){
     const config=await fs.readFile(path.join(root,'assets/config17.js'),'utf8');
     res.writeHead(200,{'Content-Type':'application/javascript'}).end(config.replace('https://ltvfbktnretrccmqotbv.supabase.co',url));
     return true;
   }
   if(!/^\/(auth|rest)\/v1\//.test(target.pathname))return false;
   const req=res.req, chunks=[];
   for await (const part of req)chunks.push(part);
   const request={url:()=>target.href,headers:()=>req.headers,method:()=>req.method,
     postDataJSON:()=>JSON.parse(Buffer.concat(chunks).toString()||'{}')};
   await fixture.intercept({request:()=>request,fulfill:({status=200,json,headers})=>{
     res.writeHead(status,{...headers,'Content-Type':'application/json'}).end(JSON.stringify(json));
   }});
   return true;
 });
 try{
   const g={id:'hidden-record-key',date:'2026-10-10',league:'DNL',home:'Test Heim',away:'Test Gast',season:'2026/27',fee:90,km:34,status:'Beendet'};
   fixture.snapshots.set(ids.a,{revision:1,snapshot:{db:{games:[g],profile:{name:'Test Konto',season:'2026/27',setup17:{done:true}},receipts:[],coaches:[],rules:[],rates:{}},files:{}}});
   const context=await browser.newContext({...devices['iPhone 13']});
   await context.addInitScript(()=>Object.defineProperty(navigator,'standalone',{get:()=>true,configurable:true}));
   await context.route('https://**',r=>r.abort());
   await context.route('**/api/refpro/**',r=>r.fulfill({status:503,body:'{}'}));
   const page=await context.newPage();
   page.setDefaultTimeout(10500);
   const audit={token:0,profile:0,pull:0,cors:0,failed:0,exceptions:[]};
   page.on('pageerror',err=>audit.exceptions.push(err.name));
   page.on('requestfailed',()=>audit.failed++);
   page.on('console',msg=>{if(/access.control|cross.origin|cors/i.test(msg.text()))audit.cors++});
   page.on('response',response=>{
     const route=new URL(response.url()).pathname.split('/').at(-1);
     if(response.request().method()==='OPTIONS')return;
     if(route==='token')audit.token=response.status();
     if(route==='rp17_profile')audit.profile=response.status();
     if(route==='rp17_pull')audit.pull=response.status();
   });
   await page.addLocatorHandler(page.locator('#modal').getByRole('button',{name:'Später erledigen'}),b=>b.click(),{noWaitAfter:true});
   await login(page,url,'a');
   await page.waitForFunction(()=>document.querySelector('#nav button'),null,{timeout:12000}).catch(async()=>{
     const state=await page.evaluate(()=>({auth:!!document.querySelector('#rp17-auth-form'),message:!!document.querySelector('#rp17-auth-message')?.textContent,
       active:typeof RP17!=='undefined' && RP17.nowActive,online:navigator.onLine}));
     throw Error('Navigation after login '+JSON.stringify({...audit,...state}));
   });
   await nav(page,'Profil');await waitSynced(page);
   const paired=async(local,remote)=>{
     await context.setOffline(true);
     await page.waitForFunction(()=>!navigator.onLine);
     await page.evaluate(data=>{Object.assign(db.games[0],data);save()},local);
     const cloud=structuredClone(fixture.snapshots.get(ids.a));
     cloud.revision++;Object.assign(cloud.snapshot.db.games[0],remote);fixture.snapshots.set(ids.a,cloud);
     await context.setOffline(false);
     await page.waitForFunction(()=>navigator.onLine);
     await page.evaluate(()=>RP17.syncNow());
   };
   const result={hs:3,as:1,status:'Beendet',periods:'1:1 · 2:0 · 0:0',checked:'2026-10-10T20:00:00Z'};
   await paired({result15:result,notes:'Lokal'},{result15:{...Object.fromEntries(Object.entries(result).reverse()),checked:'2026-10-10T21:00:00Z'},km:48});
   await waitSynced(page);
   const saved=fixture.snapshots.get(ids.a).snapshot.db.games[0];
   assert.equal(saved.notes,'Lokal');assert.equal(saved.km,48);assert.equal(saved.fee,90);
   assert.equal(await page.evaluate(()=>db.games[0].km),48);
   await paired({result15:{...result,hs:4},resultManual15:true},{result15:{...result,hs:5}});
   await page.getByRole('button',{name:'Konflikte prüfen'}).click();
   const dialog=page.locator('#modal');
   const summary=await dialog.innerText();
   assert.match(summary,/Ergebnis/);assert.match(summary,/Test Heim/);assert.match(summary,/Manuell · 4:1/);assert.match(summary,/Cloud · 5:1/);
   assert.doesNotMatch(summary,/hidden-record-key|result15|checked|[{}]|2026-10-10T/);
   assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
   await dialog.getByLabel(/Dieses Gerät/).check();
   await dialog.getByRole('button',{name:'Auswahl übernehmen'}).click();
   await waitSynced(page);
   const final=fixture.snapshots.get(ids.a).snapshot.db.games[0];
   assert.equal(final.result15.hs,4);assert.equal(final.resultManual15,true);assert.equal(final.fee,90);
 }finally{await browser.close();instance.close()}
});

test('DEL2 manual entry uses role pay, manual reports and shared statistics without DEB requests', {timeout:45_000}, async()=>{
  const {instance,url}=await server();
  const executablePath=process.env.REFPRO_CHROMIUM || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
  const browser=await chromium.launch({executablePath,headless:true,args:['--no-sandbox']});
  const fixture=mocks();
  const profile={season:'2026/27',name:'Test Konto',street:'Teststraße 1',city:'12345 Musterstadt',setup17:{done:true},cost:.32};
  fixture.snapshots.set(ids.a,{revision:1,snapshot:{db:{profile,games:[],coaches:[],receipts:[],rules:[],rates:{}},files:{}}});
  const deb=[];
  try {
    const context=await browser.newContext({...devices['iPhone 13']});
    await context.route('https://ltvfbktnretrccmqotbv.supabase.co/**',fixture.intercept);
    await context.route('**/api/refpro/**',route=>{
      const path=new URL(route.request().url()).pathname;
      if(path.startsWith('/api/refpro/deb/'))deb.push(path);
      return route.fulfill({json:{games:[],venues:[],logos:[]}});
    });
    const page=await context.newPage();
    await page.clock.setFixedTime(new Date('2026-12-18T10:00:00Z'));
    await page.addLocatorHandler(page.locator('#modal').getByRole('button',{name:'Später erledigen',exact:true}),
      button=>button.click(),{noWaitAfter:true});
    await login(page,url,'a',true);
    await nav(page,'Spiele');
    await page.getByRole('button',{name:'+ Spiel hinzufügen',exact:true}).click();
    const modal=page.locator('#modal');
    await modal.getByRole('button',{name:'Manuell hinzufügen',exact:true}).click();
    const form=modal.locator('#rp17-game-form');
    await form.getByLabel('Spielklasse manuell auswählen',{exact:true}).selectOption('DEL2');
    await form.getByLabel('Funktion',{exact:true}).selectOption('Linienrichter');
    assert.equal(await form.getByLabel('Honorar €',{exact:true}).inputValue(),'328');
    await form.getByLabel('Funktion',{exact:true}).selectOption('Hauptschiedsrichter');
    assert.equal(await form.getByLabel('Honorar €',{exact:true}).inputValue(),'530');
    assert.equal(await form.getByLabel('Schiedsrichtersystem',{exact:true}).inputValue(),'');
    await form.getByLabel('Heimmannschaft',{exact:true}).fill('EV Landshut');
    await form.getByLabel('Gastmannschaft',{exact:true}).fill('ESV Kaufbeuren');
    await form.locator('[name="status"]').selectOption('Absolviert');
    await form.getByLabel('Kollegen',{exact:true}).fill('LSR Eva Beispiel');
    await form.getByLabel('Hin- und Rückfahrt km',{exact:true}).fill('80');
    await form.getByRole('button',{name:'Speichern',exact:true}).click();
    await page.waitForFunction(()=>db.games.some(g=>g.league==='DEL2'&&g.fee===530));
    await page.evaluate(()=>result15(db.games.find(g=>g.league==='DEL2').id));
    const result=modal.locator('form');
    await result.locator('[name="status"]').selectOption('Beendet');
    await result.getByLabel('Tore Heim',{exact:true}).fill('4');
    await result.getByLabel('Tore Gast',{exact:true}).fill('2');
    await result.getByLabel('Drittelergebnisse',{exact:true}).fill('1:0 · 1:1 · 2:1');
    await result.getByText('Weitere Ergebnisangaben',{exact:true}).click();
    await result.getByLabel('Eigenen Spielbericht verlinken',{exact:true}).fill('https://example.invalid/del2/report');
    await result.getByRole('button',{name:'Speichern',exact:true}).click();
    await page.waitForFunction(()=>db.games[0].resultManual15===true);
    const saved=await page.evaluate(()=>{
      const g=db.games[0];
      return {league:g.league,fee:g.fee,travel:RefProData.gameFinance(g).travel,result:g.result15.periods,
        source:g.result15.source,minuteDefaults:RefProTime.plan(g,db.profile).arena,manualCrew:g.crewManual181};
    });
    assert.deepEqual(saved,{league:'DEL2',fee:530,travel:25.6,result:'1:0 · 1:1 · 2:1',
      source:'https://example.invalid/del2/report',minuteDefaults:null,manualCrew:true});
    await page.evaluate(()=>receipt(db.games[0].id));
    const invoice=await page.evaluate(async()=>{
      const savedReceipt=db.receipts[0];
      return {net:savedReceipt.net,pdf:await receiptPDF(savedReceipt).text()};
    });
    assert.equal(invoice.net,530);
    assert.match(invoice.pdf,/\(DEL2\)/);
    assert.doesNotMatch(invoice.pdf,/BAYERISCHER EISSPORT-VERBAND|inkl\. Tagesspesen/);
    await page.evaluate(()=>closeModal());
    await nav(page,'Profil');
    const defaults=page.locator('#rp17-assignment-defaults');
    await defaults.getByLabel('Spielklasse',{exact:true}).selectOption('DEL2');
    const personal=page.locator('[data-settings-group="assignments"] details').filter({hasText:'Persönliche Gebührensätze'});
    await personal.locator('summary').click();
    await personal.getByLabel('Tarif',{exact:true}).selectOption('DEL2');
    assert.equal(await personal.locator('[name="system"]').inputValue(),'');
    assert.equal(await personal.locator('[name="amount"]').getAttribute('placeholder'),'328');
    await personal.locator('[name="role"]').selectOption('Hauptschiedsrichter');
    assert.equal(await personal.locator('[name="amount"]').getAttribute('placeholder'),'530');
    await personal.locator('[name="amount"]').fill('540');
    await personal.getByRole('button',{name:'Persönlichen Satz speichern'}).click();
    const fees=await page.evaluate(()=>({
      tariff:db.personalRates15.find(rate=>rate.label==='DEL2')?.amount,
      current:RefProAssignments.quote({...db.games[0],feeConfirmed:false}).fee,
      original:db.games[0].fee
    }));
    assert.deepEqual(fees,{tariff:540,current:540,original:530});
    await nav(page,'Statistik');
    await page.getByLabel('Wettbewerbsfilter').getByRole('button',{name:'DEL2',exact:true}).click();
    await page.getByRole('button',{name:'Kollegen',exact:true}).click();
    await visible(page.getByText('Eva Beispiel',{exact:false}).first());
    await page.getByRole('button',{name:'Vereine',exact:true}).click();
    await visible(page.locator('#rp17-club-statistics').getByText(/Landshut/).first());
    assert.deepEqual(deb,[]);
  } finally { await browser.close(); instance.close(); }
});
