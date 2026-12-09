const test = require('node:test');
const assert = require('node:assert/strict');

test('worker checks account roles, validates routes and reports upstream failures', async () => {
  const {default: worker} = await import('../worker/index.mjs');
  const original = global.fetch;
  const uuid = '00000000-0000-4000-8000-000000000001';
  const env = {
    SUPABASE_URL: 'https://supabase.example.invalid',
    SUPABASE_PUBLISHABLE_KEY: 'public-fixture',
    HEIGIT_API_KEY: 'test-key',
    DEB_ACCESS_ENABLED: 'true',
    DEB_UPSTREAM: 'https://referee-pro-deb.reindlflorian2.workers.dev',
    DEB_UPSTREAM_TOKEN: 'test-upstream-secret',
    BUDGET: {idFromName: name => name, get: () => ({fetch: async url =>
      Response.json(String(url).endsWith('/status') ? {route: 1, deb: 2, calendar: 0} : {ok: true})})}
  };
  const ctx = {waitUntil() {}};
  let accesses = [];
  let status = 'active';
  let role = 'referee';
  global.fetch = async (raw, options) => {
    const url = new URL(raw);
    accesses.push(url);
    if (url.hostname === 'supabase.example.invalid') return Response.json({id: uuid, status, role});
    if (url.hostname === 'api.heigit.org' && url.pathname.includes('geocoding')) {
      assert.equal(options.headers.Authorization, 'test-key');
      const code = url.searchParams.get('text').match(/\b\d{5}\b/)[0];
      return Response.json({features: [{geometry: {coordinates: code === '12345' ? [10, 48] : [11, 48]},
        properties: {postalcode: code, housenumber: '1', confidence: 1}}]});
    }
    if (url.hostname === 'api.heigit.org') {
      assert.deepEqual(JSON.parse(options.body).coordinates, [[10, 48], [11, 48], [10, 48]]);
      return Response.json({routes: [{segments: [{distance: 40100, duration: 1800}, {distance: 50300, duration: 2100}]}]});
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
    assert.equal((await call('route', {})).status, 403);
    status = 'active';
    assert.equal((await call('calendar', {url: 'https://somewhere.example.invalid/calendar'})).status, 400);
    const route = await call('route', {origin: 'Teststraße 1, 12345 Neustadt', destination: 'Testweg 1, 54321 Neudorf'});
    assert.equal(route.status, 200);
    assert.equal(route.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(await route.json(), {outbound: {meters: 40100, seconds: 1800}, inbound: {meters: 50300, seconds: 2100},
      provider: 'HeiGIT / OpenStreetMap'});
    assert.equal((await call('deb/results?url=https%3A%2F%2Fexample.invalid%2Fliga%2Fherren')).status, 400);
    const failure = await call('deb/results?url=https%3A%2F%2Fdeb-online.live%2Fliga%2Fherren%2Fu17%2F%3FdivisionId%3D1234');
    assert.equal(failure.status, 502);
    assert.equal(failure.headers.get('Retry-After'), '300');
    assert.match((await failure.json()).message, /DEB-Worker.*502/);
    role = 'admin';
    assert.equal((await call('health')).status, 200);
  } finally { global.fetch = original; }
});

test('browser budget blocks upstream sessions at the free limit, preserves feed access and resets per UTC day', async () => {
  const {default: worker, Budget} = await import('../worker/index.mjs');
  const {nextUtcDay} = await import('../worker/browser-quota.mjs');
  const original = global.fetch;
  const objects = new Map(), uid = '00000000-0000-4000-8000-000000000001';
  const env = {
    SUPABASE_URL: 'https://supabase.example.invalid',
    SUPABASE_PUBLISHABLE_KEY: 'public-fixture',
    DEB_ACCESS_ENABLED: 'true',
    DEB_UPSTREAM: 'https://referee-pro-deb.reindlflorian2.workers.dev',
    DEB_UPSTREAM_TOKEN: 'test-secret',
    DEB_FEED_URL: 'https://feed.example.invalid/games.json'
  };
  let used = 612, current = 'today', upstreams = 0, feedReads = 0, opaque = false;
  env.BROWSER = {
    async limits() {
      return {usedBrowserTimeSeconds: used, activeSessions: [], maxConcurrentSessions: 3,
        allowedBrowserAcquisitions: 1, timeUntilNextAllowedBrowserAcquisition: 0};
    }
  };
  env.BUDGET = {
    idFromName: () => current,
    get(name) {
      if (!objects.has(name)) {
        const values = new Map();
        let alarm;
        let queue = Promise.resolve();
        const storage = {
          get: async key => Array.isArray(key) ? new Map(key.filter(item => values.has(item)).map(item => [item, values.get(item)])) : values.get(key),
          async put(key, value) {
            if (typeof key === 'string') values.set(key, value);
            else for (const [name, data] of Object.entries(key)) values.set(name, data);
          },
          transaction(action) {
            const result = queue.then(() => action(storage));
            queue = result.catch(() => {});
            return result;
          },
          async getAlarm() { return alarm; },
          async setAlarm(value) { alarm = value; }
        };
        objects.set(name, new Budget({storage}, env));
      }
      return {fetch: (url, options) => objects.get(name).fetch(new Request(url, options))};
    }
  };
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
    current = 'tomorrow';
    used = 548;
    const reserve = await fetchEndpoint('deb/competitions');
    assert.equal((await reserve.json()).code, 'BROWSER_RESERVE');
    assert.equal(upstreams, 0);
    current = 'day-after';
    used = undefined;
    const unverified = await fetchEndpoint('deb/competitions');
    assert.equal(unverified.status, 503);
    assert.equal((await unverified.json()).code, 'BROWSER_UNAVAILABLE');
    assert.equal(upstreams, 0);
    current = 'new-day';
    used = 500;
    assert.equal((await fetchEndpoint('deb/competitions')).status, 200);
    const rate = await fetchEndpoint('deb/competitions');
    assert.equal((await rate.json()).code, 'BROWSER_RATE');
    assert.equal(upstreams, 1);
    current = 'next-day';
    opaque = true;
    const wrapped = await fetchEndpoint('deb/competitions');
    assert.equal(wrapped.status, 429);
    assert.equal((await wrapped.json()).code, 'BROWSER_EXHAUSTED');
    assert.equal((await fetchEndpoint('deb/competitions')).status, 429);
    assert.equal(upstreams, 2);
    const {browserRun} = await (await fetchEndpoint('health')).json();
    assert.equal(browserRun.state, 'exhausted');
    assert.equal(browserRun.usedSeconds, 500);
    assert.equal(browserRun.limitSeconds, 600);
  } finally { global.fetch = original; }
});
