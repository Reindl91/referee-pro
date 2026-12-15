const test = require('node:test');
const assert = require('node:assert/strict');

const budgetFixture = require('./worker-fixture.cjs');

test('resolves two users’ published game links through one common cache and never fetches a submitted address', async () => {
  const {default:worker,Budget} = await import('../worker/index.mjs');
  const raw = require('./fixtures/deb-live-22653-schedule.json');
  const source = {url:raw.sourceUrl,org:'DEB',league:'DNL',age:'U20',division:'Division 1'};
  const oldFetch = global.fetch, oldNow = Date.now;
  const bucket = 'official-schedule-browser-v1';
  let now = Date.UTC(2026,11,10,8);
  const env = {
    SUPABASE_URL:'https://supabase.example.invalid', SUPABASE_PUBLISHABLE_KEY:'fixture',
    DEB_ACCESS_ENABLED:'true', DEB_UPSTREAM:'https://referee-pro-deb.reindlflorian2.workers.dev',
    DEB_UPSTREAM_TOKEN:'fixture-token', DEB_SCHEDULE_SOURCES:JSON.stringify({sources:[source]}),
    BROWSER:{async fetch() {return Response.json({usedBrowserTimeSeconds:0,activeSessions:[],
      maxConcurrentSessions:2,allowedBrowserAcquisitions:1});}}
  };
  env.BUDGET = budgetFixture(Budget,env);
  const upstream = [];
  Date.now = () => now;
  global.fetch = async (input,options) => {
    const url = new URL(input);
    if (url.hostname === 'supabase.example.invalid') return Response.json({status:'active',role:'beta',betaSchema:1,
      id:'00000000-0000-4000-8000-00000000000' + (options.headers.Authorization.includes('second') ? '2' : '1')});
    assert.equal(url.hostname,'referee-pro-deb.reindlflorian2.workers.dev');
    assert.equal(url.searchParams.get('url'),raw.sourceUrl);
    upstream.push(url.pathname);
    return Response.json(raw);
  };
  const request = (url,token = 'first') => worker.fetch(new Request('https://preview.example.invalid/api/refpro/deb/game-link',{
    method:'POST',headers:{Authorization:'Bearer '+token.repeat(12),'Content-Type':'application/json'},body:JSON.stringify({url})
  }),env,{});
  try {
    const expected = raw.games[0];
    assert.equal((await request(expected.source.replace('deb-online.live','127.0.0.1'))).status,422);
    assert.deepEqual(await (await request(expected.source)).json(),{state:'pending'});
    assert.deepEqual(upstream,[]);
    now = env.BUDGET.alarmAt(bucket);
    assert.ok(now > 0);
    await env.BUDGET.fire(bucket);
    const [one,two] = await Promise.all([
      request(expected.source).then(r=>r.json()),
      request(expected.source + '&utm_source=messages','second').then(r=>r.json())
    ]);
    assert.equal(one.state,'matched');
    assert.equal(one.game.id,expected.id);
    assert.equal(one.game.report,expected.source);
    assert.deepEqual(one,two);
    assert.deepEqual(upstream,['/schedule']);
    assert.deepEqual(await (await request(expected.source.replace('22653','21350'))).json(),{state:'conflict'});
    const anonymous = await worker.fetch(new Request('https://preview.example.invalid/api/refpro/deb/game-link',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:expected.source})
    }),env,{});
    assert.equal(anonymous.status,401);
  } finally { global.fetch = oldFetch; Date.now = oldNow; }
});

test('reconciles delayed browser billing and drops only the legacy estimated pause', async () => {
  const {browserDecision,browserLease,currentBrowserPolicy,finishBrowserLease,nextUtcDay,projectedBrowserSeconds} = await import('../worker/browser-quota.mjs');
  const now=Date.UTC(2026,11,10,9);
  const sample = {usedSeconds:198.4,limitSeconds:600,checkedAt:now,resetAt:nextUtcDay(now),activeSessions:0,maximumSessions:4,allowedAcquisitions:1};
  const legacy = currentBrowserPolicy({usageDay:sample.resetAt, usageFloor:488,pauseReason:'reserve',pauseUntil:sample.resetAt});
  assert.equal(projectedBrowserSeconds(sample,legacy),273.4);
  assert.equal(browserDecision(sample,legacy,now).ok,true);
  const settled = finishBrowserLease(browserLease(sample,legacy,now),now+11_000);
  const next = {...sample,checkedAt:now+300_000,usedSeconds:209.4};
  assert.equal(projectedBrowserSeconds(next,settled),289.4);
  assert.equal(browserDecision({...next,activeSessions:1},settled,next.checkedAt).reason,'inFlight');
  assert.equal(browserDecision({...next,usedSeconds:null},settled,next.checkedAt).reason,'unavailable');
  assert.equal(browserDecision({...next,usedSeconds:466},settled,next.checkedAt).reason,'reserve');
  assert.equal(browserDecision(next,{...settled,pendingSeconds:300},next.checkedAt).reason,'accounting');
});

test('reads all 68 unmodified legacy worker rows, including a date without a start time', async () => {
  const {legacyFixtures} = await import('../worker/legacy-schedule.mjs');
  const raw = require('./fixtures/deb-live-22653-schedule.json');
  const source = {url:raw.sourceUrl, org:'DEB', league:'DNL', age:'U20', division:'Division 1'};
  const stats = {};
  const games = legacyFixtures(raw, source, [], false, stats);
  assert.equal(games.length, raw.totalGames);
  assert.equal(games.length, 68);
  assert.equal(stats.rejected, 0);
  const first = games[0];
  assert.deepEqual([first.date,first.time,first.home,first.away,first.city,first.venue,first.status],
    ['2026-12-12','16:00','Eisbären Juniors Berlin','Kölner Junghaie','Berlin','Berlin - Wellblechpalast','Geplant']);
  assert.deepEqual([first.homeAliases,first.awayAliases,first.hs,first.as], [['EJB'],['KEC'],null,null]);
  assert.equal(first.report, raw.games[0].source);
  assert.equal(first.homeLogo, undefined);
  const tba = raw.games.find(game => game.cells[1] === 'TBA');
  assert.equal(games.find(game => game.id === tba.id).time, '');
  const results = legacyFixtures({games:[{id:first.id, status:'Ergebnis', cells:['12.12.2026',first.home,'EJB','','2',':','1','SO','','KEC',first.away,'(0:0,1:1,0:0,0:0,1:0)']}]},
    source, games, true);
  assert.deepEqual([results[0].time,results[0].status,results[0].hs,results[0].as,results[0].periods,results[0].overtime,results[0].shootout],
    ['16:00','Beendet',2,1,'0:0 · 1:1 · 0:0','0:0','1:0']);
  assert.equal(results[0].report, first.report);
  const partial = legacyFixtures({games:[{id:'bad'},raw.games[0]]}, source, [], false, stats);
  assert.equal(partial.length, 1);
  assert.equal(stats.rejected, 1);
  assert.equal(legacyFixtures({games:[raw.games[0],raw.games[0]]},source,[],false,stats).length,1);
  assert.deepEqual(stats,{rejected:0,duplicates:1});
});

test('reads 44 real Worker results and separates regulation, overtime and shootout', async () => {
  const {legacyFixtures} = await import('../worker/legacy-schedule.mjs');
  const raw = require('./fixtures/deb-live-22653-results.json');
  const games = legacyFixtures(raw, {url:raw.sourceUrl, org:'DEB', league:'DNL', age:'U20', division:'Division 1'}, [], true);
  assert.equal(games.length,44);
  assert.equal(new Set(games.map(game => game.key)).size,44);
  assert.ok(games.every(game => game.status === 'Beendet' && Number.isInteger(game.hs) && Number.isInteger(game.as) && game.report));
  assert.ok(games.every(game => !game.time && !game.venue));
  for (const [input, game] of raw.games.map((row, i) => [row, games[i]])) {
    assert.equal(game.home,input.home);
    assert.equal(game.away,input.away);
    assert.equal(game.report,input.source);
    assert.equal(game.periods.split(' · ').length,3);
    assert.equal(Boolean(game.overtime),['OT','SO'].includes(input.finishCode));
    assert.equal(Boolean(game.shootout),input.finishCode === 'SO');
  }
});

test('the shared alarm advances beyond a failed competition without a second client request', async () => {
  const {default:worker, Budget} = await import('../worker/index.mjs');
  const raw = require('./fixtures/deb-live-22653-schedule.json');
  const originalFetch = global.fetch, originalNow = Date.now;
  const failed = 'https://deb-online.live/liga/herren/u20-dnl/?divisionId=21358';
  const other = 'https://deb-online.live/liga/herren/u20-dnl/?divisionId=21360';
  let now = Date.UTC(2026, 11, 10, 8);
  const env = {SUPABASE_URL:'https://supabase.example.invalid', SUPABASE_PUBLISHABLE_KEY:'fixture', DEB_ACCESS_ENABLED:'true',
    DEB_UPSTREAM:'https://referee-pro-deb.reindlflorian2.workers.dev', DEB_UPSTREAM_TOKEN:'fixture-token',
    DEB_SCHEDULE_SOURCES:JSON.stringify({sources:[{url:failed, org:'DEB', league:'DNL',division:'Division 2'},
      {url:other, org:'DEB', league:'DNL',division:'Division 3'},
      {url:raw.sourceUrl, org:'DEB', league:'DNL',division:'Division 1'}]}), BROWSER:{async fetch(endpoint) {
      assert.equal(endpoint, 'https://fake.host/v1/limits');
      return Response.json({usedBrowserTimeSeconds:0, activeSessions:[], maxConcurrentSessions:2, allowedBrowserAcquisitions:1});
    }}};
  env.BUDGET = budgetFixture(Budget, env);
  const requests = [], bucket = 'official-schedule-browser-v1';
  Date.now = () => now;
  global.fetch = async (input, options) => {
    const url = new URL(input);
    if (url.hostname === 'supabase.example.invalid') return Response.json({status:'active', role:'admin', id:'00000000-0000-4000-8000-000000000001'});
    assert.equal(options.headers.Authorization, 'Bearer fixture-token');
    requests.push(url.searchParams.get('url'));
    return Response.json(url.searchParams.get('url') === failed ? {success:true, games:[{id:'bad'}]} : raw);
  };
  const fetch = (path, body, method) => worker.fetch(new Request('https://preview.example.invalid/api/refpro/' + path,
    {headers:{Authorization:'Bearer ' + 'token.'.repeat(12), 'Content-Type':'application/json'},
      ...(body && {method:method || 'POST',body:JSON.stringify(body)})}), env, {});
  try {
    assert.equal((await fetch('deb/feed')).status, 503);
    assert.deepEqual(requests,[failed]);
    assert.equal(env.BUDGET.alarmAt(bucket),now+300_000);
    assert.equal((await fetch('deb/priorities', {urls:[raw.sourceUrl,'https://example.invalid/']})).status,200);
    now = env.BUDGET.alarmAt(bucket);
    await env.BUDGET.fire(bucket);
    assert.deepEqual(requests,[failed,raw.sourceUrl]);
    assert.ok(env.BUDGET.alarmAt(bucket) > now);
    const health = (await (await fetch('health')).json()).schedule;
    assert.equal(health.progress.loadedGames, 68);
    assert.equal(health.progress.upstream.authentication, 'confirmed');
    assert.equal(health.progress.competitions[0].scheduleIssue.code,'DEB_FORMAT');
    assert.equal(health.progress.scheduleAt,now);
    assert.equal(health.progress.nextAt,env.BUDGET.alarmAt(bucket));
    assert.equal(health.queueQuota.used, 2);
    assert.equal(health.queueQuota.limit,40);
    assert.deepEqual(health.settings,{dailyLimit:50,queueLimit:40,intervalMinutes:5});
    assert.equal((await (await fetch('deb/feed')).json()).games.length,68);
    assert.equal(requests.length,2);
    assert.equal((await fetch('deb/settings',{dailyLimit:51,queueLimit:40,intervalMinutes:5},'PUT')).status,422);
    assert.equal((await fetch('deb/settings',{dailyLimit:15,queueLimit:12,intervalMinutes:10},'PUT')).status,200);
    assert.equal((await (await fetch('health')).json()).schedule.settings.intervalMinutes,10);
    assert.equal(env.BUDGET.alarmAt(bucket),now+600_000);
  } finally { global.fetch = originalFetch; Date.now = originalNow; }
});

test('Pages forwards the root API request and reports unavailable bindings explicitly', async () => {
  const {onRequest} = await import('../functions/api/refpro/[[path]].js');
  const {default:worker} = await import('../worker/index.mjs');
  const request = new Request('https://preview.example.invalid/api/refpro/health');
  const missing = await onRequest({request, env:{REFPRO_API:{fetch() { assert.fail('Production binding must never be called by test preview'); }}}});
  assert.equal(missing.status,503);
  assert.equal((await missing.json()).code,'PAGES_BINDING_MISSING');
  const failed = await onRequest({request, env:{REFPRO_API_TEST:{async fetch() { throw Error('private configuration'); }}}});
  assert.equal(failed.status,502);
  assert.equal((await failed.json()).code,'PAGES_BINDING_FAILED');
  const bound = await onRequest({request, env:{REFPRO_API_TEST:{fetch:forwarded => worker.fetch(forwarded,{}, {})}}});
  assert.equal(bound.status,401);
  assert.equal((await bound.json()).message,'Bitte melde dich erneut an.');
});

test('the queued schedule pauses on the projected nine-minute ceiling and resumes at midnight with no client request', async () => {
  const {default:worker, Budget} = await import('../worker/index.mjs');
  const {nextUtcDay} = await import('../worker/browser-quota.mjs');
  const raw = require('./fixtures/deb-live-22653-schedule.json');
  const clock = Date.now, original = global.fetch;
  let now = Date.UTC(2026,11,10,20), used = 530, requests = 0;
  const env = {SUPABASE_URL:'https://supabase.example.invalid', SUPABASE_PUBLISHABLE_KEY:'fixture', DEB_ACCESS_ENABLED:'true',
    DEB_UPSTREAM:'https://referee-pro-deb.reindlflorian2.workers.dev', DEB_UPSTREAM_TOKEN:'fixture-token',
    DEB_SCHEDULE_SOURCES:JSON.stringify({sources:[{url:raw.sourceUrl,org:'DEB',league:'DNL',division:'Division 1'}]}),
    BROWSER:{async limits() { return {usedBrowserTimeSeconds:used,activeSessions:[],maxConcurrentSessions:2,allowedBrowserAcquisitions:1}; }}};
  env.BUDGET = budgetFixture(Budget,env);
  Date.now = () => now;
  global.fetch = async input => {
    if (new URL(input).hostname === 'supabase.example.invalid') return Response.json({status:'active',role:'admin',id:'00000000-0000-4000-8000-000000000001'});
    requests++;
    return Response.json(raw);
  };
  const get = path => worker.fetch(new Request('https://preview.example.invalid/api/refpro/' + path,
    {headers:{Authorization:'Bearer ' + 'token.'.repeat(12)}}),env,{});
  const bucket = 'official-schedule-browser-v1';
  try {
    assert.equal((await get('deb/feed')).status,503);
    assert.equal(requests,0);
    const status = await (await get('health')).json();
    assert.equal(status.schedule.progress.problemCode,'BROWSER_RESERVE');
    assert.equal(status.browserRun.projectedSeconds,605);
    assert.equal(env.BUDGET.alarmAt(bucket),nextUtcDay(now));
    now = env.BUDGET.alarmAt(bucket);
    used = 0;
    await env.BUDGET.fire(bucket);
    assert.equal(requests,1);
    assert.equal((await (await get('deb/cached')).json()).games.length,68);
  } finally { Date.now = clock; global.fetch = original; }
});

test('worker checks account roles, retires routing endpoints and reports upstream failures', async () => {
  const {default: worker, Budget} = await import('../worker/index.mjs');
  const original = global.fetch;
  const uuid = '00000000-0000-4000-8000-000000000001';
  const env = {
    SUPABASE_URL: 'https://supabase.example.invalid',
    SUPABASE_PUBLISHABLE_KEY: 'public-fixture',
    DEB_ACCESS_ENABLED: 'true',
    DEB_UPSTREAM: 'https://referee-pro-deb.reindlflorian2.workers.dev',
    DEB_UPSTREAM_TOKEN: 'test-upstream-secret', REFPRO_VERSION:{id:'version-fixture'}
  };
  env.BROWSER = {async limits() {
    return {usedBrowserTimeSeconds: 0, activeSessions: [], maxConcurrentSessions: 3,
      allowedBrowserAcquisitions: 1, timeUntilNextAllowedBrowserAcquisition: 0};
  }};
  env.BUDGET = budgetFixture(Budget, env);
  const background = [];
  const ctx = {waitUntil(promise) { background.push(promise); }};
  let accesses = [];
  let status = 'active';
  let role = 'referee', upstreamAuth = [];
  global.fetch = async (raw, options) => {
    const url = new URL(raw);
    accesses.push(url);
    assert.equal(options.redirect, 'manual', 'Worker requests must reject redirects without the fetch_redirect_error flag');
    if (url.hostname === 'supabase.example.invalid') {
      assert.equal(url.pathname, '/rest/v1/rpc/rp17_profile');
      assert.equal(options.method, 'GET');
      assert.equal(options.redirect, 'manual');
      assert.equal(options.cache, 'no-store');
      assert.equal(options.headers.apikey, 'public-fixture');
      assert.equal(options.headers.Authorization, 'Bearer ' + 'token.'.repeat(12));
      const planned = upstreamAuth.shift();
      if (planned instanceof Error) throw planned;
      if (planned) return new Response(null, {status: planned, headers: {Location: 'https://elsewhere.invalid'}});
      return Response.json({id: uuid, status, role});
    }
    if (url.hostname === 'referee-pro-deb.reindlflorian2.workers.dev') {
      assert.equal(options.headers.Authorization, 'Bearer test-upstream-secret');
      return Response.json({error: 'provider error details are private'}, {status: 502});
    }
    throw Error('Unexpected request ' + url.hostname);
  };
  function call(path, body, authenticated = true) {
    return worker.fetch(new Request('https://refpro.example.invalid/api/refpro/' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {'Content-Type': 'application/json', ...(authenticated ? {Authorization: 'Bearer ' + 'token.'.repeat(12)} : {})},
      body: body === undefined ? undefined : JSON.stringify(body)
    }), env, ctx);
  }
  try {
    assert.equal((await call('health', undefined, false)).status, 401);
    assert.equal(accesses.length, 0);
    assert.equal((await call('health')).status, 403);
    status = 'blocked';
    assert.equal((await call('calendar', {})).status, 403);
    status = 'active';
    assert.equal((await call('calendar', {url: 'https://somewhere.example.invalid/calendar'})).status, 400);
    upstreamAuth = [401];
    assert.equal((await call('health')).status, 401);
    upstreamAuth = [302];
    assert.equal((await (await call('health')).json()).code, 'PROFILE_REDIRECT');
    upstreamAuth = [new DOMException('timeout', 'TimeoutError'), new DOMException('timeout', 'TimeoutError')];
    assert.equal((await (await call('health')).json()).code, 'PROFILE_TIMEOUT');
    upstreamAuth = [new TypeError('fetch failed')];
    const upstreamCount = accesses.length;
    assert.equal((await call('route', {origin: 'Alt', destination: 'Alt'})).status, 404);
    assert.equal((await call('address', {text: 'Stichprobe'})).status, 404);
    assert.ok(accesses.slice(upstreamCount).every(url => url.hostname === 'supabase.example.invalid'));
    assert.equal((await call('deb/results?url=https%3A%2F%2Fexample.invalid%2Fliga%2Fherren')).status, 400);
    const missingFeed = await call('deb/feed');
    assert.equal((await missingFeed.json()).code, 'DEB_SCHEDULE_UNCONFIGURED');
    env.DEB_ACCESS_ENABLED = 'false';
    const disabledFeed = await call('deb/feed');
    assert.equal((await disabledFeed.json()).code, 'DEB_ACCESS_DISABLED');
    assert.equal(disabledFeed.headers.get('Retry-After'), '21600');
    env.DEB_ACCESS_ENABLED = 'true';
    const target = 'https://deb-online.live/liga/herren/u17/?divisionId=1234';
    const resultPath = 'deb/results?url=' + encodeURIComponent(target);
    assert.equal((await call(resultPath)).status, 403);
    role = 'admin';
    assert.equal((await call(resultPath)).status, 403);
    env.DEB_SCHEDULE_SOURCES = JSON.stringify({sources:[{url:target, league:'U17', org:'DEB'}]});
    const failure = await call(resultPath);
    assert.equal(failure.status, 502);
    assert.equal(failure.headers.get('Retry-After'), '300');
    assert.match((await failure.json()).message, /DEB-Worker.*502/);
    role = 'admin';
    await Promise.all(background);
    const health = await call('health');
    assert.equal(health.status, 200);
    const healthData = await health.json();
    assert.equal(healthData.healthSchema,1);
    assert.equal(healthData.workerVersion,'version-fixture');
    assert.equal(healthData.schedule.browserWorkerTokenPresent,true);
    assert.ok(!JSON.stringify(healthData).includes('test-upstream-secret'));
    assert.deepEqual(Object.keys(healthData.quotas).sort(), ['calendar', 'deb', 'inviteMail', 'logos']);
    assert.equal(healthData.quotas.inviteMail.limit,10);
    assert.equal(healthData.routing, undefined);
    assert.equal(healthData.routingMetrics, undefined);
    assert.equal(healthData.browserRun.usedSeconds, 0);
    role = 'referee';
    const location = 'Eisstadion - 12345,Teststadt,Bahnhofstraße 3,';
    assert.equal((await call('venues',{locations:[location]})).status,200);
    assert.deepEqual((await (await call('venues')).json()).rows,[]);
    assert.equal((await call('venues/review')).status,403);
    role = 'admin';
    const review = await (await call('venues/review')).json();
    assert.equal(review.rows[0].address17.street,'Bahnhofstraße');
    assert.equal(review.rows[0].calendarCandidate,true);
    delete env.BUDGET;
    const degraded = await call('health');
    assert.equal(degraded.status,200);
    assert.match((await degraded.json()).issues.join(' '), /Bindung BUDGET/);
    await Promise.all(background);
  } finally { global.fetch = original; }
});

test('shares private EasyRef cache hits, preserves the last good calendar and reports separate limits', async () => {
  const {default:worker, Budget} = await import('../worker/index.mjs');
  const former = global.fetch;
  const clock = Date.now;
  // Two simulated sixteen-minute jumps must stay inside one UTC quota day.
  let now = Date.parse('2026-12-10T12:00:00Z'), upstream = 0, mode = 200, browserReads = 0;
  Date.now = () => now;
  const env = {SUPABASE_URL:'https://supabase.example.invalid', SUPABASE_PUBLISHABLE_KEY:'fixture', CALENDAR_DAILY_LIMIT:'3',
    BROWSER:{async limits() { browserReads++; }}};
  env.BUDGET = budgetFixture(Budget, env);
  const link = 'https://easyref.gamepitch.net/private-a.ics';
  const ics = 'BEGIN:VCALENDAR\nEND:VCALENDAR';
  global.fetch = async (input, options) => {
    const url = new URL(input);
    if (url.hostname === 'supabase.example.invalid') return Response.json({status:'active', role:'admin',
      id:'00000000-0000-4000-8000-00000000000' + (options.headers.Authorization.includes('first') ? '1' : '2')});
    assert.equal(url.hostname, 'easyref.gamepitch.net');
    assert.equal(options.headers.Authorization, undefined);
    upstream++;
    if (mode === 304) {
      assert.equal(options.headers['If-None-Match'], '"fixture"');
      return new Response(null, {status:304});
    }
    return new Response(mode === 200 ? ics : '', {status:mode, headers:{ETag:'"fixture"'}});
  };
  const call = (account, url = link) => worker.fetch(new Request('https://preview.example.invalid/api/refpro/' + (url ? 'calendar' : 'health'), {
    method:url ? 'POST' : 'GET', headers:{Authorization:'Bearer ' + account.repeat(15), 'Content-Type':'application/json'},
    body:url ? JSON.stringify({url}) : undefined
  }), env, {});
  try {
    const responses = await Promise.all([call('first'), call('first'), call('first')]);
    for (const result of responses) {
      const body = await result.json();
      assert.equal(body.ics, ics, JSON.stringify(body));
    }
    assert.equal(upstream, 1);
    now += 16 * 60_000;
    mode = 304;
    assert.equal((await (await call('first')).json()).fetchedAt, now);
    now += 16 * 60_000;
    mode = 502;
    const last = await (await call('first')).json();
    assert.equal(last.ics, ics);
    assert.equal(last.stale, true);
    assert.equal((await call('second')).status, 429);
    assert.equal((await (await call('second')).json()).code, 'EASYREF_GLOBAL_LIMIT');
    const changed = await call('first', 'https://easyref.gamepitch.net/private-b.ics');
    assert.equal((await changed.json()).ics, undefined);
    assert.equal(upstream, 3);
    assert.equal(browserReads, 0);
    const {quotas} = await (await call('first', null)).json();
    assert.equal(quotas.calendar.used, 3);
    assert.equal(quotas.calendar.remaining, 0);
    assert.equal(quotas.calendar.perAccountLimit, 12);
    assert.equal(quotas.deb.used, 0);
    env.CALENDAR_DAILY_LIMIT = '900';
    mode = 200;
    for (let i = 0; i < 9; i++) assert.equal((await call('first', link + '?change=' + i)).status, 200);
    assert.equal((await (await call('first', link + '?account')).json()).code, 'EASYREF_ACCOUNT_LIMIT');
    mode = 429;
    assert.equal((await (await call('second', link + '?provider')).json()).code, 'EASYREF_PROVIDER_LIMIT');
    assert.equal((await (await call('second', link + '?provider-paused')).json()).code, 'EASYREF_PROVIDER_PAUSE');
    assert.equal(upstream, 13);
    const first = env.BUDGET.get('easyref-calendar-v1:00000000-0000-4000-8000-000000000001');
    const erase = await first.fetch('https://budget.invalid/easyref-calendar-erase',{method:'POST',body:'{}'});
    assert.deepEqual(await erase.json(),{ok:true});
    assert.equal((await call('first')).status,403);
    assert.equal(upstream,13);
  } finally { global.fetch = former; Date.now = clock; }
});

test('browser budget blocks upstream sessions at the free limit, preserves feed access and resets per UTC day', async () => {
  const {default: worker, Budget} = await import('../worker/index.mjs');
  const {nextUtcDay} = await import('../worker/browser-quota.mjs');
  const original = global.fetch, clock = Date.now;
  const uid = '00000000-0000-4000-8000-000000000001';
  const env = {
    SUPABASE_URL: 'https://supabase.example.invalid',
    SUPABASE_PUBLISHABLE_KEY: 'public-fixture',
    DEB_ACCESS_ENABLED: 'true',
    DEB_UPSTREAM: 'https://referee-pro-deb.reindlflorian2.workers.dev',
    DEB_UPSTREAM_TOKEN: 'test-secret',
    DEB_FEED_URL: 'https://feed.example.invalid/games.json'
  };
  let used = 612, now = Date.UTC(2026,11,10,8), upstreams = 0, feedReads = 0, opaque = false, sessions = [];
  Date.now = () => now;
  env.BROWSER = {
    async limits() {
      return {usedBrowserTimeSeconds: used, activeSessions: sessions, maxConcurrentSessions: 3,
        allowedBrowserAcquisitions: 1, timeUntilNextAllowedBrowserAcquisition: 0};
    }
  };
  env.BUDGET = budgetFixture(Budget, env);
  global.fetch = async raw => {
    const url = new URL(raw);
    if (url.hostname === 'supabase.example.invalid') return Response.json({id: uid, status: 'active', role: 'admin'});
    if (url.hostname === 'feed.example.invalid') { feedReads++; return Response.json({games: []}); }
    assert.equal(url.hostname, 'referee-pro-deb.reindlflorian2.workers.dev');
    upstreams++;
    if (opaque) return Response.json({error: 'Browser time limit exceeded for today'}, {status: 502});
    return Response.json({success: true, competitions: []});
  };
  const fetchEndpoint = path => worker.fetch(new Request('https://refpro.example.invalid/api/refpro/' + path,
    {headers: {Authorization: 'Bearer ' + 'token.'.repeat(12)}}), env, {waitUntil() {}});
  try {
    assert.equal(nextUtcDay(Date.UTC(2026, 11, 9, 23, 59, 59)), Date.UTC(2026, 11, 10));
    const stopped = await fetchEndpoint('deb/competitions');
    assert.equal(stopped.status, 429);
    assert.equal((await stopped.json()).code, 'BROWSER_EXHAUSTED');
    assert.ok(+stopped.headers.get('Retry-After') > 0);
    assert.equal(upstreams, 0);
    used = 0;
    assert.equal((await fetchEndpoint('deb/competitions')).status, 429);
    assert.equal((await fetchEndpoint('deb/feed')).status, 200);
    assert.equal(feedReads, 1);
    now = nextUtcDay(now) + 60_000;
    used = 466;
    const reserve = await fetchEndpoint('deb/competitions');
    assert.equal((await reserve.json()).code, 'BROWSER_RESERVE');
    assert.equal(upstreams, 0);
    now = nextUtcDay(now) + 60_000;
    used = undefined;
    const unverified = await fetchEndpoint('deb/competitions');
    assert.equal(unverified.status, 503);
    assert.equal((await unverified.json()).code, 'BROWSER_UNAVAILABLE');
    assert.equal(upstreams, 0);
    now = nextUtcDay(now) + 60_000;
    used = 460;
    sessions = [{id:'other-worker-session'}];
    assert.equal((await (await fetchEndpoint('deb/competitions')).json()).code,'BROWSER_INFLIGHT');
    sessions = [];
    assert.equal((await fetchEndpoint('deb/competitions')).status, 200);
    const rate = await fetchEndpoint('deb/competitions');
    assert.equal((await rate.json()).code, 'BROWSER_RATE');
    assert.equal(upstreams, 1);
    now = nextUtcDay(now) + 60_000;
    opaque = true;
    const wrapped = await fetchEndpoint('deb/competitions');
    assert.equal(wrapped.status, 429);
    assert.equal((await wrapped.json()).code, 'BROWSER_EXHAUSTED');
    assert.equal((await fetchEndpoint('deb/competitions')).status, 429);
    assert.equal(upstreams, 2);
    const {browserRun} = await (await fetchEndpoint('health')).json();
    assert.equal(browserRun.state, 'exhausted');
    assert.equal(browserRun.usedSeconds, 460);
    assert.equal(browserRun.limitSeconds, 600);
    assert.equal(browserRun.stopSeconds,540);
  } finally { global.fetch = original; Date.now = clock; }
});

test('shares the authorized schedule snapshot across accounts and returns 304 without new upstream reads', async () => {
  const {default:worker, Budget} = await import('../worker/index.mjs');
  const original = global.fetch;
  const env = {SUPABASE_URL:'https://supabase.example.invalid', SUPABASE_PUBLISHABLE_KEY:'fixture',
    DEB_FEED_URL:'https://feed.example.invalid/fixtures', DEB_FEED_TOKEN:'test-feed-token', DEB_ACCESS_ENABLED:'true'};
  env.BUDGET = budgetFixture(Budget, env);
  let requests = 0;
  global.fetch = async (input, options) => {
    const url = new URL(input);
    if (url.hostname === 'supabase.example.invalid') return Response.json({status:'active', role:'referee',
      id:options.headers.Authorization.includes('first') ? '00000000-0000-4000-8000-000000000001' : '00000000-0000-4000-8000-000000000002'});
    assert.equal(url.hostname, 'feed.example.invalid');
    assert.equal(options.headers.Authorization, 'Bearer test-feed-token');
    requests++;
    return Response.json({coverage:{from:'2026-12-01', to:'2027-01-08', complete:true}, games:[
      {id:'match-1', org:'BEV', league:'Landesliga', home:'Test Heim', away:'Test Gast', date:'2027-01-08', time:'19:30',
        scheduleSource:'https://deb-online.live/liga/lev/bev/senioren/', privateField:'discard'}
    ]});
  };
  const fetchSchedule = (name, etag, cacheOnly = false) => worker.fetch(new Request('https://preview.example.invalid/api/refpro/deb/feed' + (cacheOnly ? '?cache=only' : ''),
    {headers:{Authorization:'Bearer ' + name.repeat(15), ...(etag ? {'If-None-Match':etag} : {})}}), env, {});
  try {
    assert.equal((await fetchSchedule('first', null, true)).status, 503);
    assert.equal(requests, 0);
    const results = await Promise.all([fetchSchedule('first'), fetchSchedule('second')]);
    const data = await results[0].json();
    assert.equal(data.games[0].league, 'Landesliga');
    assert.equal(data.games[0].privateField, undefined);
    assert.equal(results[1].status, 200);
    assert.equal((await fetchSchedule('second', results[1].headers.get('ETag'))).status, 304);
    const cached = await fetchSchedule('second', null, true);
    assert.equal(cached.status, 200);
    assert.ok(Number(cached.headers.get('X-RefPro-Schedule-Checked')) > 0);
    assert.equal((await cached.json()).games[0].id, 'match-1');
    assert.equal((await fetchSchedule('first', cached.headers.get('ETag'), true)).status, 304);
    assert.equal(requests, 1);
    env.DEB_ACCESS_ENABLED = 'false';
    assert.equal((await fetchSchedule('first')).status, 503);
    assert.equal(requests, 1);
  } finally { global.fetch = original; }
});

test('shares legacy schedules and official results, rotates sources and keeps the browser quota', async () => {
  const {default:worker, Budget} = await import('../worker/index.mjs');
  const originalFetch = global.fetch, originalNow = Date.now;
  const firstUrl = 'https://deb-online.live/liga/herren/oberliga-sued/?divisionId=21614';
  const secondUrl = 'https://deb-online.live/liga/herren/u20-dnl/?divisionId=21358';
  const coverage = {from:'2026-12-10', to:'2026-12-16', complete:true};
  const sources = [{url:firstUrl, league:'Oberliga Süd', org:'DEB', phase:'Hauptrunde'},
    {url:secondUrl, league:'DNL', org:'DEB', division:'Division 2', age:'U20'}];
  const configure = sourceList => JSON.stringify({sources:sourceList, coverage});
  let now = Date.UTC(2026, 11, 12), used = 0;
  const env = {SUPABASE_URL:'https://supabase.example.invalid', SUPABASE_PUBLISHABLE_KEY:'fixture',
    DEB_ACCESS_ENABLED:'false', DEB_UPSTREAM:'https://referee-pro-deb.reindlflorian2.workers.dev', DEB_UPSTREAM_TOKEN:'fixture-token',
    DEB_SCHEDULE_SOURCES:configure(sources), BROWSER:{async limits() {
      return {usedBrowserTimeSeconds:used, activeSessions:[], maxConcurrentSessions:2,
        allowedBrowserAcquisitions:1, timeUntilNextAllowedBrowserAcquisition:0};
    }}};
  env.BUDGET = budgetFixture(Budget, env);
  const requests = [], routes = [];
  Date.now = () => now;
  global.fetch = async (input, options) => {
    const url = new URL(input);
    if (url.hostname === 'supabase.example.invalid') return Response.json({status:'active', role:'referee',
      id:options.headers.Authorization.includes('first') ? '00000000-0000-4000-8000-000000000001' : '00000000-0000-4000-8000-000000000002'});
    assert.equal(url.hostname, 'referee-pro-deb.reindlflorian2.workers.dev');
    assert.equal(options.headers.Authorization, 'Bearer fixture-token');
    const target = url.searchParams.get('url');
    requests.push(target);
    routes.push(url.pathname);
    if (url.pathname === '/results') return Response.json({success:true, games:[{id:'first-fixture', hs:2, as:1,
      periods:'(0:0,1:1,0:0,0:0,1:0)', finish:'SO', source:'https://deb-online.live/spielbericht/?gameId=first-fixture'}]});
    assert.equal(url.pathname, '/schedule');
    return Response.json({success:true, games:[{id:target === firstUrl ? 'first-fixture' : 'second-fixture',
      date:'Fr. 11.12.2026', time:'19:30 Uhr', home:'Test Heim', away:'Test Gast', venue:'Testarena', token:'discarded'}]});
  };
  const fetchSchedule = (name, etag) => worker.fetch(new Request('https://preview.example.invalid/api/refpro/deb/feed',
    {headers:{Authorization:'Bearer ' + name.repeat(15), ...(etag ? {'If-None-Match':etag} : {})}}), env, {});
  try {
    assert.equal((await fetchSchedule('first')).status, 503);
    assert.deepEqual(requests, []);
    env.DEB_ACCESS_ENABLED = 'true';
    env.DEB_SCHEDULE_SOURCES = configure([{...sources[0], url:'https://example.invalid/schedule'}]);
    assert.equal((await fetchSchedule('first')).status, 503);
    assert.deepEqual(requests, []);
    env.DEB_SCHEDULE_SOURCES = configure(sources);
    const [initial, shared] = await Promise.all([fetchSchedule('first'), fetchSchedule('second')]);
    assert.equal(initial.status, 200);
    const partial = await initial.json();
    assert.equal(partial.coverage, null);
    assert.equal(partial.games[0].token, undefined);
    assert.equal(partial.games[0].time, '19:30');
    assert.equal((await fetchSchedule('second', shared.headers.get('ETag'))).status, 304);
    assert.deepEqual(requests, [firstUrl]);
    now += 16 * 60_000;
    const full = await (await fetchSchedule('second')).json();
    assert.deepEqual(full.coverage, coverage);
    assert.deepEqual(full.games.map(game => game.league), ['Oberliga Süd','DNL']);
    assert.equal(full.games[1].division, 'Division 2');
    assert.deepEqual(requests, [firstUrl, secondUrl]);
    now += 16 * 60_000;
    const finalized = await (await fetchSchedule('first')).json();
    const result = finalized.games.find(game => game.id === 'first-fixture');
    assert.deepEqual(routes, ['/schedule','/schedule','/results']);
    assert.deepEqual([result.status,result.hs,result.as,result.periods,result.overtime,result.shootout],
      ['Beendet',2,1,'0:0 · 1:1 · 0:0','0:0','1:0']);
    assert.equal(result.report, 'https://deb-online.live/spielbericht/?gameId=first-fixture');
    used = 600;
    now += 86400_000;
    const cached = await fetchSchedule('second');
    assert.equal(cached.headers.get('X-RefPro-Schedule-Stale'), '1');
    assert.equal((await cached.json()).games.length, 2);
    assert.deepEqual(requests, [firstUrl, secondUrl, firstUrl]);
  } finally { global.fetch = originalFetch; Date.now = originalNow; }
});

test('shares licensed original logos, checks publication and never forwards user-provided asset URLs', async () => {
  const {default:worker, Budget} = await import('../worker/index.mjs');
  const original = global.fetch;
  const image = require('node:fs').readFileSync(require('node:path').join(__dirname, '../icon-192.png'));
  const club = 'bad-toelz';
  const asset = RefProDebLogos[club].asset;
  const env = {SUPABASE_URL:'https://supabase.example.invalid', SUPABASE_PUBLISHABLE_KEY:'fixture'};
  env.BUDGET = budgetFixture(Budget, env);
  let downloads = 0, central = null, account = 'active';
  global.fetch = async (input, options) => {
    const url = new URL(input);
    if (url.pathname === '/rest/v1/rpc/rp17_profile') return Response.json({status:account, role:'referee', id:'00000000-0000-4000-8000-000000000001'});
    if (url.pathname === '/rest/v1/rpc/rp17_get_content') return Response.json({value:central});
    assert.equal(url.href, asset);
    assert.equal(options.redirect, 'manual');
    assert.equal(options.headers.Authorization, undefined);
    downloads++;
    return new Response(image, {headers:{'Content-Type':'image/png', ETag:'"source-png"'}});
  };
  const request = (clubs, token = 'token.'.repeat(12)) => worker.fetch(new Request('https://preview.example.invalid/api/refpro/logos', {
    method:'POST', headers:{'Content-Type':'application/json', Authorization:'Bearer ' + token},
    body:JSON.stringify({clubs, asset:'https://example.invalid/ignore'})
  }), env, {});
  try {
    assert.equal((await request([club], 'missing')).status, 401);
    assert.deepEqual((await (await request(['unmapped-team'])).json()).logos, []);
    const results = await Promise.all([request([club]), request([club])]);
    const [{logos:[first]}, {logos:[second]}] = await Promise.all(results.map(item => item.json()));
    assert.equal(downloads, 1);
    assert.equal(first.data, 'data:image/png;base64,' + image.toString('base64'));
    assert.equal(second.data, first.data);
    assert.ok(first.refresh < first.until);
    central = {clubLogosEnabled:false};
    assert.deepEqual((await (await request([club])).json()).logos, []);
    account = 'blocked';
    assert.equal((await request([club])).status, 403);
    assert.equal(downloads, 1);
  } finally { global.fetch = original; }
});

test('revalidates cached DEB LIVE artwork conditionally and preserves the original through a source pause', async () => {
  const {cachedClubLogo} = await import('../worker/club-logos.mjs');
  const original = global.fetch;
  const asset = RefProDebLogos.fuessen.asset;
  const image = require('node:fs').readFileSync(require('node:path').join(__dirname, '../icon-192.png'));
  let saved, pause, responses = 0;
  const state = {storage:{async get() { return saved; }, async put(_, value) { saved = value; }, async setAlarm() {}}};
  const helpers = {response:(data, status=200) => Response.json(data, {status}), boundedBody:async body => new Uint8Array(await new Response(body).arrayBuffer()),
    reserve:async () => {}, retryAfter:Number, pause:async value => { pause = value; }};
  global.fetch = async (_, options) => {
    responses++;
    if (responses > 1) assert.equal(options.headers['If-None-Match'], '"source-png"');
    if (responses === 3) return new Response(null, {status:429, headers:{'Retry-After':'7200'}});
    if (responses === 2) return new Response(null, {status:304});
    return new Response(image, {headers:{'Content-Type':'image/png', ETag:'"source-png"'}});
  };
  try {
    const first = await (await cachedClubLogo(state, asset, helpers)).json();
    saved.next = 0;
    const fresh = await (await cachedClubLogo(state, asset, helpers)).json();
    assert.equal(fresh.data, first.data);
    saved.next = 0;
    const delayed = await (await cachedClubLogo(state, asset, helpers)).json();
    assert.equal(delayed.data, first.data);
    assert.equal(pause, 7_200_000);
    await cachedClubLogo(state, asset, helpers);
    assert.equal(responses, 3);
  } finally { global.fetch = original; }
});

test('keeps individual manual request spacing and roles inside the shared daily quota', async () => {
  const {Budget}=await import('../worker/index.mjs');
  const fixture=require('./worker-fixture.cjs')(Budget,{});
  const meter=fixture.get('manual-fixture');
  const post=async (action,body={})=>meter.fetch('https://budget.invalid/'+action,{method:'POST',body:JSON.stringify(body)}).then(reply=>reply.json());
  const first={name:'deb',uid:'first',limit:3,manual:{role:'referee',limit:2,interval:180}};
  const second={name:'deb',uid:'second',limit:3,manual:{role:'beta',limit:1,interval:90}};
  const third={name:'deb',uid:'third',limit:3,manual:{role:'admin',limit:12,interval:30}};
  assert.equal((await post('reserve',first)).ok,true);
  const early=await post('reserve',first);
  assert.equal(early.scope,'interval');
  assert.ok(early.retryAfter<=180);
  assert.equal((await post('reserve',second)).ok,true);
  assert.equal((await post('reserve',second)).scope,'account');
  assert.equal((await post('reserve',third)).ok,true);
  assert.equal((await post('reserve',{...third,uid:'fourth'})).scope,'global');
  await post('manual-cache-hit');
  assert.deepEqual((await post('status')).manualUsage,{roles:{referee:1,beta:1,admin:1},
    manualAccounts:{first:1,second:1,third:1},cacheHits:1});
});

test('beta account deletion only forwards approved owner paths and keeps the Storage secret server-side', async () => {
  const {default:worker}=await import('../worker/index.mjs');
  const previous=global.fetch;
  const admin='00000000-0000-4000-8000-000000000004';
  const account='00000000-0000-4000-8000-000000000002';
  const file=account+'/v17/'+'a'.repeat(64);
  const adminToken='signed-test-admin.'+'a'.repeat(38);
  const userToken='signed-test-user.'+'b'.repeat(38);
  const serviceKey='fictitious-storage-service-key';
  const calls=[];
  const env={SUPABASE_URL:'https://supabase.example.invalid',SUPABASE_PUBLISHABLE_KEY:'fixture',SUPABASE_BETA_STORAGE_KEY:serviceKey,
    BUDGET:{idFromName:name=>name,get:name=>({fetch:async url=>{
      assert.equal(name,'easyref-calendar-v1:'+account);
      assert.equal(new URL(url).pathname,'/easyref-calendar-erase');
      calls.push({path:'calendar erased'});
      return Response.json({ok:true});
    }})}};

  let returned=[admin+'/v17/'+'b'.repeat(64)];
  global.fetch=async (input,options) => {
    const path=new URL(input).pathname;
    const token=options.headers.Authorization;
    calls.push({path,token});
    if (path.endsWith('/rp17_profile')) return Response.json({status:'active',
      role:token.endsWith(adminToken)?'admin':'beta',id:token.endsWith(adminToken)?admin:account});
    if (path.endsWith('/rp17_beta_prepare_deletion')) {
      assert.equal(token,'Bearer '+adminToken);
      return new Response(null,{status:204});
    }
    assert.equal(token,'Bearer '+serviceKey);
    if (path.endsWith('/rp17_beta_deletion_files')) return Response.json(returned);
    if (path==='/storage/v1/object/rp-documents') {
      assert.deepEqual(JSON.parse(options.body),{prefixes:[file]});
      returned=[];
      return Response.json([]);
    }
    assert.ok(path.endsWith('/rp17_beta_finish_deletion'));
    assert.equal(calls.at(-2).path,'calendar erased');
    return Response.json(true);
  };
  const submit=(token,target=account)=>worker.fetch(new Request('https://preview.example.invalid/api/refpro/beta/deletion',{
    method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:JSON.stringify({account:target,confirmation:'LÖSCHEN'})}),env,{});
  try {
    assert.equal((await submit(userToken)).status,403);
    assert.deepEqual(calls.map(call=>call.path),['/rest/v1/rpc/rp17_profile']);
    assert.equal((await submit(adminToken,admin)).status,400);
    assert.equal((await submit(adminToken)).status,503);
    assert.ok(!calls.some(call=>call.path.startsWith('/storage')));
    returned=[file];
    assert.deepEqual(await (await submit(adminToken)).json(),{done:true});
  } finally { global.fetch=previous; }
});

test('document cleanup claims only the caller’s paths and retries scheduled Storage failures', async () => {
  const {default:worker}=await import('../worker/index.mjs');
  const previous=global.fetch;
  const account='00000000-0000-4000-8000-000000000001';
  const other='00000000-0000-4000-8000-000000000002';
  const file=account+'/v17/'+'a'.repeat(64), foreign=other+'/v17/'+'b'.repeat(64);
  const claims=[], deletes=[], confirms=[];
  let paths=[foreign], storageReady=true;
  const env={SUPABASE_URL:'https://supabase.example.invalid',SUPABASE_PUBLISHABLE_KEY:'fixture',SUPABASE_BETA_STORAGE_KEY:'fixture-storage-key'};
  global.fetch=async (input,options) => {
    const path=new URL(input).pathname, data=options.body && JSON.parse(options.body);
    if (path.endsWith('/rp17_profile')) return Response.json({status:'active',role:'beta',id:account});
    assert.equal(options.headers.Authorization,'Bearer fixture-storage-key');
    if (path.endsWith('/rp17_document_cleanup_claim')) {
      claims.push(data.p_user);
      return Response.json({lease:account,paths});
    }
    if (path.endsWith('/rp17_document_cleanup_confirm')) {
      confirms.push(data.p_lease);
      return Response.json(paths.length);
    }
    deletes.push(data.prefixes);
    return Response.json([], {status:storageReady ? 200 : 503});
  };
  const submit=()=>worker.fetch(new Request('https://preview.example.invalid/api/refpro/documents/cleanup',{
    method:'POST',headers:{Authorization:'Bearer '+'fixture'.repeat(8),'Content-Type':'application/json'},
    body:JSON.stringify({account:other})}),env,{});
  try {
    assert.equal((await submit()).status,503);
    assert.deepEqual(deletes,[]);
    paths=[file];
    assert.deepEqual(await (await submit()).json(),{done:true});
    assert.deepEqual(deletes,[[file]]);
    assert.deepEqual(claims,[account,account]);
    storageReady=false;
    await worker.scheduled({},env);
    assert.deepEqual(confirms,[account]);
    storageReady=true;
    await worker.scheduled({},env);
    assert.deepEqual(claims.slice(2),[null,null]);
    assert.deepEqual(confirms,[account,account]);
  } finally { global.fetch=previous; }
});

test('native beta invitation mail is admin-only, restricted to test, and preserves the manual link on failure', async () => {
  const {default:worker,Budget}=await import('../worker/index.mjs');
  const originalFetch=global.fetch;
  const env={SUPABASE_URL:'https://ltvfbktnretrccmqotbv.supabase.co',SUPABASE_PUBLISHABLE_KEY:'fixture',
    RESEND_INVITE_API_KEY:'re_fixture',RESEND_INVITE_FROM:'refpro@example.invalid'};
  env.BUDGET=budgetFixture(Budget,env);
  const token='a'.repeat(64), calls=[];
  let role='beta', failMail=false;
  global.fetch=async (input,options)=>{
    const url=new URL(input);
    if(url.pathname==='/rest/v1/rpc/rp17_profile') return Response.json({status:'active',role,id:'00000000-0000-4000-8000-000000000001'});
    if(url.pathname==='/rest/v1/rpc/rp17_beta_invite'){
      assert.equal(options.headers.Authorization,'Bearer '+'token.'.repeat(12));
      assert.deepEqual(JSON.parse(options.body),{p_email:'tester@example.invalid'});
      calls.push('invite');
      return Response.json(token);
    }
    assert.equal(url.href,'https://api.resend.com/emails');
    const payload=JSON.parse(options.body);
    assert.deepEqual(payload.to,['tester@example.invalid']);
    assert.equal(payload.from,'RefPro <refpro@example.invalid>');
    assert.ok(payload.html.includes('https://test-refpro-0-17-isolated.ref-pro-7k9.pages.dev/#invite='+token));
    assert.ok(payload.html.includes('&lt;Test&gt;'));
    assert.ok(!payload.html.includes('<Test>'));
    assert.match(options.headers['Idempotency-Key'],/^refpro-beta-invite\/[a-f0-9]{64}$/);
    assert.ok(!options.headers['Idempotency-Key'].includes(token));
    calls.push('mail');
    return Response.json(failMail?{message:'failure'}:{id:'fixture-id'},{status:failMail?422:200});
  };
  const send=(current=env)=>worker.fetch(new Request('https://preview.example.invalid/api/refpro/beta/invite-mail',{
    method:'POST',headers:{Authorization:'Bearer '+'token.'.repeat(12),'Content-Type':'application/json'},
    body:JSON.stringify({email:'tester@example.invalid',firstName:'<Test>',link:'https://untrusted.invalid'})
  }),current,{});
  try {
    assert.equal((await send()).status,403);
    assert.deepEqual(calls,[]);
    role='admin';
    assert.equal((await send({...env,RESEND_INVITE_API_KEY:undefined})).status,503);
    assert.deepEqual(calls,[]);
    const ok=await send();
    assert.equal(ok.status,200);
    assert.deepEqual(await ok.json(),{token,accepted:true});
    failMail=true;
    const failure=await send();
    assert.equal(failure.status,200);
    assert.deepEqual(await failure.json(),{token,accepted:false});
    assert.deepEqual(calls,['invite','mail','invite','mail']);
  } finally {global.fetch=originalFetch;}
});

test('approval mail reuses Resend with a fixed recipient, stable idempotency key and retry outcomes', async () => {
  const {sendApprovalMail} = await import('../worker/approval-mail.mjs');
  const previous = global.fetch, messages=[], completions=[];
  const id='00000000-0000-4000-8000-000000000022';
  const env={SUPABASE_URL:'https://ltvfbktnretrccmqotbv.supabase.co',SUPABASE_BETA_STORAGE_KEY:'fixture',
    RESEND_INVITE_API_KEY:'re_fixture',RESEND_INVITE_FROM:'mail@example.invalid',RP17_APPROVAL_MAIL_TO:'admin@example.invalid'};
  const call=async (path,options)=>{
    if (path.endsWith('_claim')) return [{id,attempt:1,email:'pilot@example.invalid',display_name:'Testperson',registered_at:'2026-12-13T10:00:00Z'}];
    completions.push(options.body.p_outcome);
  };
  global.fetch=async (url,options)=>{
    assert.equal(url,'https://api.resend.com/emails');
    messages.push(options);
    return new Response(null,{status:messages.length===1?429:200});
  };
  try {
    await sendApprovalMail(env,call,async()=>false);
    await sendApprovalMail(env,call,async()=>true);
    await sendApprovalMail(env,call,async()=>true);
    assert.deepEqual(completions,['deferred','retry','accepted']);
    assert.equal(messages[0].headers['Idempotency-Key'],messages[1].headers['Idempotency-Key']);
    const sent=JSON.parse(messages[0].body);
    assert.deepEqual(sent.to,['admin@example.invalid']);
    assert.match(sent.text,/pilot@example.invalid/);
    assert.match(sent.text,/\/admin\//);
  } finally { global.fetch=previous; }
});

test('queues historical division results and schedules once for two accounts and keeps them outside the rolling window', async () => {
  const {default:worker,Budget} = await import('../worker/index.mjs');
  const games = require('./fixtures/deb-live-22653-schedule.json');
  const results = require('./fixtures/deb-live-22653-results.json');
  const entry = {url:games.sourceUrl,org:'DEB',league:'DNL',age:'U20',division:'Division 1'};
  const oldFetch = global.fetch, oldNow = Date.now;
  const bucket = 'official-schedule-browser-v1';
  let now=Date.UTC(2027,4,16,8);
  const env = {
    SUPABASE_URL:'https://supabase.example.invalid', SUPABASE_PUBLISHABLE_KEY:'fixture',
    DEB_ACCESS_ENABLED:'true', DEB_UPSTREAM:'https://referee-pro-deb.reindlflorian2.workers.dev',
    DEB_UPSTREAM_TOKEN:'fixture-token', DEB_SCHEDULE_SOURCES:JSON.stringify({sources:[entry]}),DEB_SCHEDULE_SEASON:'2026',
    BROWSER:{async fetch() {return Response.json({usedBrowserTimeSeconds:0,activeSessions:[],
      maxConcurrentSessions:2,allowedBrowserAcquisitions:1});}}
  };
  env.BUDGET=budgetFixture(Budget,env);
  const hits=[];
  let fail=true;
  Date.now=()=>now;
  global.fetch=async (input,options)=>{
    const url=new URL(input);
    if (url.hostname==='supabase.example.invalid') return Response.json({status:'active',role:'beta',betaSchema:1,
      id:'00000000-0000-4000-8000-00000000000'+(options.headers.Authorization.includes('second') ? '2' : '1')});
    assert.equal(url.hostname,'referee-pro-deb.reindlflorian2.workers.dev');
    assert.equal(url.searchParams.get('url'),entry.url);
    hits.push(url.pathname);
    if (fail && url.pathname==='/results') return Response.json({failure:true},{status:502});
    return Response.json(url.pathname==='/results' ? results : games);
  };
  const path='https://preview.example.invalid/api/refpro/deb/';
  const auth={Authorization:'Bearer '+'first'.repeat(12),'Content-Type':'application/json'};
  const window={month:'2026-12',age:'u20',level:'dnl',org:'DEB',division:'1'};
  const request = (windows,token='first') => worker.fetch(new Request(path+'history',{method:'POST',
    headers:{...auth,Authorization:'Bearer '+token.repeat(12)},body:JSON.stringify({windows})}),env,{});
  const fire=async()=>{
    const at=env.BUDGET.alarmAt(bucket);
    assert.ok(at>now);
    now=at;
    await env.BUDGET.fire(bucket);
  };
  try {
    assert.equal((await request([{...window,url:'http://localhost'}])).status,422);
    const old = await (await request([{...window,month:'2025-12'}])).json();
    assert.equal(old.windows[0].state,'unavailable');
    const both = await Promise.all(['first','second'].map(async token=>(await request([window],token)).json()));
    assert.ok(both.every(answer=>answer.windows[0].state==='queued'));
    assert.equal(hits.length,0);
    await fire();
    const errored=await (await request([window])).json();
    assert.equal(errored.windows[0].state,'error');
    fail=false;
    for (let i=0;i<4;i++) {
      if (hits.filter(hit=>hit==='/results').length>=2 && hits.includes('/schedule')) break;
      await fire();
    }
    const ready = await (await request([window],'second')).json();
    assert.equal(ready.windows[0].state,'available');
    assert.ok(ready.windows[0].games.some(row=>row.status==='Beendet' && row.periods && row.report));
    assert.deepEqual([...hits].sort(),['/results','/results','/schedule']);
    assert.deepEqual((await (await request([window],'first')).json()).windows,ready.windows);
    assert.equal(hits.length,3);
    const rolling=await (await worker.fetch(new Request(path+'feed?cache=only',{headers:auth}),env,{})).json();
    assert.ok(rolling.games.every(row=>!row.date.startsWith('2026-12')));
  } finally {global.fetch=oldFetch; Date.now=oldNow;}
});

test('requires a separate configured division for an earlier season', async () => {
  const {archiveSources,historyWindows,archiveDemand} = await import('../worker/history-archive.mjs');
  const current={url:'https://deb-online.live/liga/herren/u20-dnl/?divisionId=22653',org:'DEB',league:'DNL',age:'U20'};
  const previous={...current,url:'https://deb-online.live/liga/herren/u20-dnl/?divisionId=100',season:2025};
  const proposed={sources:[previous,{...current,season:2025}]};
  const catalog=archiveSources({sources:[current]},{DEB_SCHEDULE_SEASON:'2026',DEB_HISTORY_SOURCES:JSON.stringify(proposed)},input=>input);
  assert.deepEqual(catalog.map(row=>[row.season,row.url]),[[2026,current.url],[2025,previous.url]]);
  const now=Date.UTC(2026,11,15,12);
  assert.equal(historyWindows([{month:'2027-01',level:'dnl'}],now),null);
  const registry=new Map();
  const storage={get:async key=>registry.get(key),put:async(key,value)=>registry.set(key,value),transaction:fn=>fn(storage)};
  const result=await archiveDemand(storage,catalog,historyWindows([{month:'2025-11',level:'dnl'},{month:'2025-12',level:'dnl'}],now),now,true);
  assert.deepEqual(result.windows.map(row=>row.state),['queued','queued']);
  assert.deepEqual(Object.keys(registry.get('history:jobs')),['2025:'+previous.url]);
});
