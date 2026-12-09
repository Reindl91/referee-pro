const test = require('node:test');
const assert = require('node:assert/strict');

function budgetFixture(Budget, env, dayKey = name => name) {
  const objects = new Map();
  return {
    idFromName: dayKey,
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
}

test('worker checks account roles, validates routes and reports upstream failures', async () => {
  const {default: worker, Budget} = await import('../worker/index.mjs');
  const original = global.fetch;
  const uuid = '00000000-0000-4000-8000-000000000001';
  const env = {
    SUPABASE_URL: 'https://supabase.example.invalid',
    SUPABASE_PUBLISHABLE_KEY: 'public-fixture',
    HEIGIT_API_KEY: 'test-key',
    DEB_ACCESS_ENABLED: 'true',
    DEB_UPSTREAM: 'https://referee-pro-deb.reindlflorian2.workers.dev',
    DEB_UPSTREAM_TOKEN: 'test-upstream-secret'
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
  let role = 'referee', upstreamAuth = [], routingReplies = [];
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
    if (url.hostname === 'api.heigit.org' && url.pathname === '/pelias/v1/autocomplete') {
      assert.equal(options.headers.Authorization, 'test-key');
      return Response.json({features: [{properties: {label: 'Testweg 1, Teststadt', street: 'Testweg',
        housenumber: '1', postalcode: '12345', locality: 'Teststadt', country_a: 'DEU'}}]});
    }
    if (url.hostname === 'api.heigit.org' && url.pathname === '/pelias/v1/search') {
      assert.equal(options.headers.Authorization, 'test-key');
      const code = url.searchParams.get('text').match(/\b\d{5}\b/)[0];
      return Response.json({features: [{geometry: {coordinates: code === '12345' ? [10, 48] : [11, 48]},
        properties: {postalcode: code, housenumber: '1', confidence: 1}}]}, {headers: {
        'X-RateLimit-Limit': '120', 'X-RateLimit-Remaining': '106',
        'X-RateLimit-Reset': String(Math.floor(Date.now() / 1000) + 60)
      }});

    }
    if (url.hostname === 'api.heigit.org') {
      assert.equal(url.pathname, '/openrouteservice/v2/directions/driving-car/json');
      assert.deepEqual(JSON.parse(options.body), {coordinates: [[10, 48], [11, 48], [10, 48]],
        instructions: false, geometry: false, units: 'm'});
      if (routingReplies.length) return routingReplies.shift();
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
    const addresses = {origin: 'Teststraße 1, 12345 Neustadt', destination: 'Testweg 1, 54321 Neudorf'};
    upstreamAuth = [401];
    assert.equal((await call('route', addresses)).status, 401);
    upstreamAuth = [302];
    assert.equal((await (await call('route', addresses)).json()).code, 'PROFILE_REDIRECT');
    upstreamAuth = [new DOMException('timeout', 'TimeoutError'), new DOMException('timeout', 'TimeoutError')];
    assert.equal((await (await call('route', addresses)).json()).code, 'PROFILE_TIMEOUT');
    assert.equal(accesses.filter(url => url.hostname === 'api.heigit.org').length, 0);
    upstreamAuth = [new TypeError('fetch failed')];
    routingReplies = [Response.json({error: {code: 2099}}, {status: 503})];
    const route = await call('route', addresses);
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
    await Promise.all(background);
    const health = await call('health');
    assert.equal(health.status, 200);
    const {routingMetrics, quotas} = await health.json();
    assert.deepEqual(quotas.route, {used: 1, limit: 150});
    assert.equal(routingMetrics.geocoding.requests, 2);
    assert.equal(routingMetrics.geocoding.providerQuota.limit, 120);
    assert.equal(routingMetrics.geocoding.providerQuota.remaining, 106);
    assert.deepEqual(routingMetrics.directions, {requests: 2, providerQuota: null});
    const suggestions = await call('address', {text: 'Testweg, 12345', country: 'DE'});
    assert.equal((await suggestions.json()).suggestions[0].houseNumber, '1');
    routingReplies = [Response.json({error: {code: 2099}}, {status: 503, headers: {'Retry-After': '75'}})];
    const unavailable = await call('route', addresses);
    assert.equal(unavailable.status, 503);
    assert.equal(unavailable.headers.get('Retry-After'), '75');
    assert.equal((await unavailable.json()).code, 'HEIGIT_ROUTING_UNAVAILABLE');
    assert.equal(accesses.filter(url => url.pathname.endsWith('/driving-car/json')).length, 3);
    await Promise.all(background);
  } finally { global.fetch = original; }
});

test('browser budget blocks upstream sessions at the free limit, preserves feed access and resets per UTC day', async () => {
  const {default: worker, Budget} = await import('../worker/index.mjs');
  const {nextUtcDay} = await import('../worker/browser-quota.mjs');
  const original = global.fetch;
  const uid = '00000000-0000-4000-8000-000000000001';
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
  env.BUDGET = budgetFixture(Budget, env, () => current);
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
