import {browserDecision, browserLease, nextUtcDay, quotaError, readBrowserQuota} from './browser-quota.mjs';

const limits = {
  address: {config: 'ADDRESS_DAILY_LIMIT', max: 150, perUser: 25},
  route: {config: 'ROUTING_DAILY_LIMIT', max: 150, perUser: 15},
  deb: {config: 'DEB_DAILY_LIMIT', max: 30, perUser: 12},
  calendar: {config: 'CALENDAR_DAILY_LIMIT', max: 250, perUser: 12}
};
const ttlSeconds = {competitions: 86400, divisions: 86400, schedule: 3600, results: 2700, feed: 3600};
const debHost = 'deb-online.live';
const legacyHost = 'referee-pro-deb.reindlflorian2.workers.dev';
const heigit = 'https://api.heigit.org';
const heigitEndpoints = {
  geocoding: '/pelias/v1/search',
  directions: '/openrouteservice/v2/directions/driving-car/json'
};
const pendingDeb = new Map();

class ServiceError extends Error {
  constructor(status, message, retry = 0, code = '') {
    super(message);
    this.status = status;
    this.retry = retry;
    this.code = code;
  }
}
function requireValue(condition, status, message) {
  if (!condition) throw new ServiceError(status, message);
}
function response(data, status = 200, headers = {}) {
  return Response.json(data, {status, headers: {'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers}});
}
function asHttps(input, host) {
  try {
    const url = new URL(input);
    if (url.protocol === 'https:' && (!host || url.hostname === host) && !url.port &&
        !url.username && !url.password && !url.hash) return url;
  } catch {}
  return null;
}
function debTarget(input) {
  const url = asHttps(input, debHost);
  if (!url || !/^\/(liga|turniere)\/[a-z0-9-]+(?:\/[a-z0-9-]+)*\/?$/i.test(url.pathname) ||
      [...url.searchParams.keys()].some(key => key !== 'divisionId') || url.searchParams.getAll('divisionId').length > 1 ||
      (url.searchParams.has('divisionId') && !/^[a-z0-9-]{1,40}$/i.test(url.searchParams.get('divisionId')))) return null;
  return url.href;
}
async function boundedBody(stream, max) {
  requireValue(stream, 400, 'Die Anfrage enthält keine Daten.');
  const reader = stream.getReader(), chunks = [];
  let size = 0;
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) {
        await reader.cancel();
        throw new ServiceError(413, 'Die übertragenen Daten sind zu groß.');
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}
async function jsonBody(request) {
  requireValue(request.headers.get('Content-Type')?.toLowerCase().startsWith('application/json'), 415, 'JSON-Anfrage erforderlich.');
  try { return JSON.parse(new TextDecoder().decode(await boundedBody(request.body, 3000))); }
  catch (error) {
    if (error instanceof ServiceError) throw error;
    throw new ServiceError(400, 'Ungültige JSON-Anfrage.');
  }
}
async function profile(request, env) {
  const authorization = request.headers.get('Authorization') ?? '';
  requireValue(/^Bearer [\w.-]{30,8192}$/.test(authorization), 401, 'Bitte melde dich erneut an.');
  const host = asHttps(env.SUPABASE_URL);
  requireValue(host && env.SUPABASE_PUBLISHABLE_KEY, 503, 'Supabase ist noch nicht konfiguriert.');
  const url = new URL('/rest/v1/rpc/rp17_profile', host);
  const headers = {apikey: env.SUPABASE_PUBLISHABLE_KEY, Authorization: authorization, Accept: 'application/json'};

  // This stable, read-only RPC still verifies the caller's JWT and current profile on every request.
  for (let attempt = 1; attempt <= 2; attempt++) {
    let code, status, exception;
    const signal = AbortSignal.timeout(attempt === 1 ? 6000 : 9000);
    try {
      const check = await fetch(url.href, {method: 'GET', redirect: 'manual', cache: 'no-store', signal, headers});
      status = check.status;
      if (status === 401) throw new ServiceError(401, 'Bitte melde dich erneut an.');
      if (status === 403) throw new ServiceError(403, 'Dein Konto hat keinen Zugriff auf den RefPro-Dienst.');
      if (check.ok) {
        const payload = await boundedBody(check.body, 16_384);
        let user;
        try { user = JSON.parse(new TextDecoder().decode(payload)); }
        catch { throw new ServiceError(503, 'Supabase hat keine gültige Kontoantwort geliefert.', 0, 'PROFILE_RESPONSE'); }
        requireValue(user?.status === 'active' && /^[a-f0-9-]{36}$/i.test(user.id), 403, 'Dein Konto ist nicht freigeschaltet.');
        return user;
      }
      await check.body?.cancel().catch(() => {});
      if ([502, 503, 504].includes(status)) code = 'PROFILE_UPSTREAM';
      else if (status === 429) throw new ServiceError(503, 'Supabase begrenzt gerade Kontoabfragen. Bitte versuche es gleich erneut.', 30, 'PROFILE_RATE');
      else if (status >= 300 && status < 400) {
        throw new ServiceError(503, 'Supabase leitet die Kontoabfrage unerwartet um. Bitte prüfe die Dienstkonfiguration.', 0, 'PROFILE_REDIRECT');
      } else throw new ServiceError(503, 'Supabase hat die Kontoabfrage mit einem unerwarteten Status beantwortet.', 0, 'PROFILE_UPSTREAM');
    } catch (error) {
      if (error instanceof ServiceError) {
        if (error.code) console.warn('refpro.profile', {code: error.code, attempt, status});
        throw error;
      }
      code = signal.aborted || error?.name === 'TimeoutError' ? 'PROFILE_TIMEOUT' : 'PROFILE_TRANSPORT';
      if (['TypeError', 'TimeoutError', 'AbortError', 'NetworkError'].includes(error?.name)) exception = error.name;
    }
    console.warn('refpro.profile', {code, attempt, status, exception});
    if (attempt === 1) await new Promise(resolve => setTimeout(resolve, 200));
    else {
      const messages = {
        PROFILE_TIMEOUT: 'Supabase hat bei der Kontoüberprüfung nicht rechtzeitig geantwortet.',
        PROFILE_TRANSPORT: 'Die Verbindung zu Supabase ist bei der Kontoüberprüfung fehlgeschlagen.',
        PROFILE_UPSTREAM: 'Supabase ist bei der Kontoüberprüfung vorübergehend ausgefallen.'
      };
      throw new ServiceError(503, messages[code], 15, code);
    }
  }
}
function dailyLimit(env, name) {
  const policy = limits[name];
  const value = Number(env[policy.config] ?? policy.max);
  return Number.isInteger(value) ? Math.min(Math.max(value, 0), policy.max) : policy.max;
}
async function budget(env, mode, body = {}) {
  requireValue(env.BUDGET, 503, 'Die Begrenzung für externe Abrufe fehlt.');
  const day = new Date().toISOString().slice(0, 10);
  const object = env.BUDGET.get(env.BUDGET.idFromName(day));
  const result = await object.fetch('https://budget.invalid/' + mode, {method: 'POST', body: JSON.stringify(body)});
  requireValue(result.ok, 503, 'Das Abfragelimit kann derzeit nicht geprüft werden.');
  return result.json();
}
async function reserve(env, name, user) {
  const allowed = await budget(env, 'reserve', {name, uid: user.id, limit: dailyLimit(env, name)});
  if (!allowed.ok) throw new ServiceError(429, 'Das Tageslimit für diesen Dienst ist erreicht. Versuche es morgen erneut.', allowed.retryAfter);
}
const retrySeconds = time => Math.max(1, Math.ceil((time - Date.now()) / 1000));
function browserPause(decision) {
  const status = decision.reason === 'unavailable' ? 503 : 429;
  return new ServiceError(status, decision.message, retrySeconds(decision.retryAt), 'BROWSER_' + decision.reason.toUpperCase());
}
const dailyBrowserError = text => /browser time limit exceeded|daily.{0,30}browser.{0,30}(?:time|limit)|browser.{0,30}tageslimit/i.test(text);

const retryAfter = header => {
  const delay = /^\d+$/.test(header || '') ? Number(header) : Math.ceil((Date.parse(header) - Date.now()) / 1000);
  return delay > 0 ? Math.min(delay, 86400) : 0;
};

async function upstreamJson(url, options, provider, {browserBacked = false, observe} = {}) {
  // Workers flags redirect:error separately. Keep redirects manual so credentials stay on the original host.
  let upstream;
  try { upstream = await fetch(url, {redirect: 'manual', signal: AbortSignal.timeout(16_000), ...options}); }
  catch {
    observe?.();
    throw new ServiceError(502, provider + ' ist derzeit nicht erreichbar.', 300);
  }
  observe?.(upstream.headers);
  if (!upstream.ok) {
    if (browserBacked && [429, 500, 502, 503].includes(upstream.status)) {
      const details = await boundedBody(upstream.body, 16_384).then(bytes => new TextDecoder().decode(bytes)).catch(() => '');
      if (dailyBrowserError(details)) throw browserPause(quotaError('exhausted', nextUtcDay()));
    }
    if (upstream.status === 429) {
      throw new ServiceError(429, provider + ' begrenzt gerade neue Abrufe.', retryAfter(upstream.headers.get('Retry-After')) || 900);
    }
    if ([401, 403].includes(upstream.status)) throw new ServiceError(503, 'Der Zugang zu ' + provider + ' ist nicht freigeschaltet.', 900);
    throw new ServiceError(502, provider + ' antwortet mit HTTP ' + upstream.status + '.', 300);
  }
  try { return JSON.parse(new TextDecoder().decode(await boundedBody(upstream.body, 2_000_000))); }
  catch { throw new ServiceError(502, provider + ' hat keine gültigen Daten geliefert.', 300); }
}
function providerObservation(headers) {
  const integer = key => {
    const value = headers?.get(key);
    return /^\d+$/.test(value ?? '') && Number.isSafeInteger(Number(value)) ? Number(value) : null;
  };
  const limit = integer('X-RateLimit-Limit'), remaining = integer('X-RateLimit-Remaining');
  if (limit === null || limit <= 0 || remaining === null || remaining > limit) return null;
  const reset = integer('X-RateLimit-Reset');
  const observedAt = Date.now();
  // Only interpret reset values that clearly represent Unix seconds.
  const resetAt = reset && reset >= 1_000_000_000 && reset <= 4_000_000_000 ? reset * 1000 : null;
  return {limit, remaining, observedAt, resetAt};
}

async function geocode(address, token, observe, country) {
  const url = new URL(heigitEndpoints.geocoding, heigit);
  url.search = new URLSearchParams({text: address, size: '4'});
  if (country) url.searchParams.set('boundary.country', country);
  const data = await upstreamJson(url, {headers: {Authorization: token}}, 'HeiGIT-Adresssuche', {observe});
  const postcode = address.match(/\b(\d{4,5})\s+\p{L}/u)?.[1];
  const house = address.match(/\b(\d{1,4}[a-z]?)(?:\s*[,·]\s*|\s+)(?=\d{4,5}\s+\p{L})/iu)?.[1];
  const matches = (Array.isArray(data?.features) ? data.features : []).filter(feature => {
    const properties = feature.properties || {};
    const coordinates = feature.geometry?.coordinates;
    return Array.isArray(coordinates) && coordinates.length === 2 && coordinates.every(Number.isFinite) && Math.abs(coordinates[0]) <= 180 && Math.abs(coordinates[1]) <= 90 &&
      (!postcode || properties.postalcode === postcode) &&
      (!house || String(properties.housenumber || '').toLowerCase() === house.toLowerCase()) &&
      (postcode || Number(properties.confidence) >= 0.8);
  });
  const point = matches[0]?.geometry.coordinates;
  requireValue(point, 422, 'Start oder Ziel ist nicht eindeutig. Bitte ergänze Straße, Hausnummer und Postleitzahl.');
  const next = matches[1];
  if (next && Number(next.properties?.confidence) >= Number(matches[0].properties?.confidence) - 0.03 &&
      Math.hypot(point[0] - next.geometry.coordinates[0], point[1] - next.geometry.coordinates[1]) > 0.005) {
    throw new ServiceError(422, 'Mehrere Adressen passen. Bitte präzisiere Straße, Hausnummer und Ort.');
  }
  return point;
}
const validCountry = country => typeof country === 'string' && /^(?:[A-Z]{2,3})?$/.test(country);

async function directions(coordinates, token, observe) {
  const url = heigit + heigitEndpoints.directions;
  const body = JSON.stringify({coordinates, instructions: false, geometry: false, units: 'm'});
  for (let attempt = 1; attempt <= 2; attempt++) {
    let upstream;
    try {
      upstream = await fetch(url, {method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(8500),
        headers: {Authorization: token, 'Content-Type': 'application/json', Accept: 'application/json'}, body});
    } catch {}
    observe(upstream?.headers);
    if (upstream?.ok) {
      try { return JSON.parse(new TextDecoder().decode(await boundedBody(upstream.body, 2_000_000))); }
      catch { throw new ServiceError(502, 'HeiGIT hat keine gültigen Routendaten geliefert.', 0, 'HEIGIT_ROUTING_RESPONSE'); }
    }

    const status = upstream?.status;
    const wait = retryAfter(upstream?.headers.get('Retry-After'));
    // ORS can include a numeric error code. Do not retain raw bodies, addresses, tokens or coordinates.
    const providerCode = await boundedBody(upstream?.body, 8192)
      .then(bytes => JSON.parse(new TextDecoder().decode(bytes))?.error?.code).catch(() => undefined);
    console.warn('refpro.heigit.directions', {
      attempt, status, providerCode: Number.isSafeInteger(providerCode) ? providerCode : undefined, retryAfter: wait || undefined
    });
    if ([401, 403].includes(status)) {
      throw new ServiceError(503, 'HeiGIT hat den Routingzugang abgewiesen. Bitte prüfe die serverseitige Freigabe.', 0, 'HEIGIT_ROUTING_ACCESS');
    }
    if (status === 429) throw new ServiceError(429, 'HeiGIT begrenzt gerade neue Routenabrufe.', wait || 60, 'HEIGIT_ROUTING_LIMIT');
    if (providerCode === 2009 || providerCode === 2010) {
      throw new ServiceError(422, 'HeiGIT hat für diese Adressen keine befahrbare Verbindung gefunden.', 0, 'HEIGIT_NO_ROUTE');
    }
    if (!status || [502, 503, 504].includes(status)) {
      if (attempt === 1 && wait <= 2) {
        await new Promise(resolve => setTimeout(resolve, wait ? wait * 1000 : 500));
        continue;
      }
      throw new ServiceError(503, 'HeiGIT kann vorübergehend keine Route berechnen. Kilometer und Fahrtzeit kannst du weiterhin manuell eintragen.',
        wait || 60, 'HEIGIT_ROUTING_UNAVAILABLE');
    }
    throw new ServiceError(502, 'HeiGIT hat die Routenanfrage abgewiesen (HTTP ' + status + ').', 0, 'HEIGIT_ROUTING_UPSTREAM');
  }
}

async function addressSuggestions(request, env, user) {
  requireValue(env.HEIGIT_API_KEY, 503, 'Online-Adressvorschläge sind noch nicht eingerichtet.');
  const {text, country = 'DE'} = (await jsonBody(request)) || {};
  requireValue(typeof text === 'string' && text.trim().length >= 5 && text.length <= 180 &&
    !/[\u0000-\u001f]/.test(text) && validCountry(country), 400, 'Die Suchadresse ist ungültig.');
  await reserve(env, 'address', user);
  const url = new URL('/pelias/v1/autocomplete', heigit);
  url.search = new URLSearchParams({text, size: '5', layers: 'address,street'});
  if (country) url.searchParams.set('boundary.country', country);
  const data = await upstreamJson(url, {headers: {Authorization: env.HEIGIT_API_KEY},
    signal: AbortSignal.timeout(6000)}, 'HeiGIT-Adressvorschläge');
  const suggestions = (Array.isArray(data?.features) ? data.features : []).slice(0, 5).flatMap(feature => {
    const p = feature?.properties;
    const street = p?.street || (p?.layer === 'street' ? p.name : null);
    if (typeof street !== 'string' || typeof p.label !== 'string') return [];
    return [{label: p.label, street, houseNumber: p.housenumber, postalCode: p.postalcode,
      city: p.locality || p.localadmin, country: p.country_a || country}];
  });
  return response({suggestions});
}
async function route(request, env, user, context) {
  requireValue(env.HEIGIT_API_KEY, 503, 'Die automatische Fahrtberechnung ist noch nicht eingerichtet.');
  const {origin, destination, originCountry = 'DE', destinationCountry = 'DE'} = (await jsonBody(request)) || {};
  requireValue([originCountry, destinationCountry].every(validCountry), 400, 'Ungültiges Land für die Route.');
  requireValue([origin, destination].every(value => typeof value === 'string' && value.trim().length >= 5 &&
    value.length <= 280 && !/[\u0000-\u001f]/.test(value)), 400, 'Bitte gib vollständige Start- und Zieladressen ein.');
  await reserve(env, 'route', user);
  const metrics = {};
  const observe = name => headers => {
    const reading = metrics[name] ??= {requests: 0};
    reading.requests++;
    const quota = providerObservation(headers);
    if (quota) reading.quota = quota;
  };
  const geocoding = observe('geocoding');
  try {
    // Let both lookups settle so the final usage report includes a concurrent failed or slow lookup.
    const lookups = await Promise.allSettled([geocode(origin, env.HEIGIT_API_KEY, geocoding, originCountry),
      geocode(destination, env.HEIGIT_API_KEY, geocoding, destinationCountry)]);
    const failure = lookups.find(lookup => lookup.status === 'rejected');
    if (failure) throw failure.reason;
    const [start, end] = lookups.map(lookup => lookup.value);
    const data = await directions([start, end, start], env.HEIGIT_API_KEY, observe('directions'));
    const segments = data.routes?.[0]?.segments;
    requireValue(segments?.length === 2 && segments.every(segment => Number.isFinite(segment.distance) &&
      Number.isFinite(segment.duration) && segment.distance >= 0 && segment.duration >= 0), 422, 'Für diese Adressen wurde keine Straßenroute gefunden.');
    const [outbound, inbound] = segments.map(segment => ({meters: Math.round(segment.distance), seconds: Math.round(segment.duration)}));
    return response({outbound, inbound, provider: 'HeiGIT / OpenStreetMap'});
  } finally {
    context.waitUntil(budget(env, 'routing-metrics', metrics).catch(() => {
      console.warn('refpro.routing', {code: 'ROUTING_METRICS_UNAVAILABLE'});
    }));
  }
}
async function calendar(request, env, user) {
  const body = await jsonBody(request);
  const url = asHttps(body?.url, 'easyref.gamepitch.net');
  requireValue(url && url.href.length < 2000, 400, 'Bitte gib eine gültige EasyRef-HTTPS-Adresse ein.');
  await reserve(env, 'calendar', user);
  let upstream;
  try { upstream = await fetch(url, {redirect: 'manual', signal: AbortSignal.timeout(10000), headers: {Accept: 'text/calendar'}}); }
  catch { throw new ServiceError(502, 'EasyRef ist derzeit nicht erreichbar. Du kannst weiterhin eine ICS-Datei importieren.'); }
  requireValue(upstream.ok, 502, 'EasyRef konnte den Kalender nicht liefern. Prüfe deinen Kalenderlink.');
  const bytes = await boundedBody(upstream.body, 1_000_000);
  let ics;
  try { ics = new TextDecoder('utf-8', {fatal: true}).decode(bytes); }
  catch { ics = new TextDecoder('windows-1252').decode(bytes); }
  requireValue(/^\s*BEGIN:VCALENDAR/i.test(ics), 422, 'EasyRef hat keine gültige Kalenderdatei geliefert.');
  return response({ics});
}
function isReport(input) {
  const url = asHttps(input, debHost);
  return !!url && url.pathname.startsWith('/spielbericht/');
}
function verifiedRows(rows, logos) {
  if (!Array.isArray(rows)) return [];
  return rows.filter(row => row && typeof row.id === 'string' && isReport(row.source)).slice(0, 2500).map(row => {
    const {id, source, date, time, home, away, hs, as, finish, periods, cells, status, league, tariff, homeLogo, awayLogo} = row;
    return {id, source, date, time, home, away, hs, as, finish, periods, cells, status, league, tariff,
      ...(logos ? {homeLogo, awayLogo} : {})};
  });
}
async function legacyDeb(mode, target, env, user) {
  const base = asHttps(env.DEB_UPSTREAM, legacyHost);
  requireValue(base && env.DEB_UPSTREAM_TOKEN, 503, 'Der Zugang zum bestehenden DEB-Worker ist noch nicht eingerichtet.');
  const decision = await budget(env, 'browser-start');
  if (!decision.ok) throw browserPause(decision);
  let release = true;
  try {
    await reserve(env, 'deb', user);
    const upstream = new URL('/' + mode, base);
    if (target) upstream.searchParams.set('url', target);
    const data = await upstreamJson(upstream, {
      headers: {Authorization: 'Bearer ' + env.DEB_UPSTREAM_TOKEN}, signal: AbortSignal.timeout(50_000)
    }, 'Der DEB-Worker', {browserBacked: true});
    if (data?.success !== true && dailyBrowserError(JSON.stringify(data))) {
      throw browserPause(quotaError('exhausted', nextUtcDay()));
    }
    requireValue(data?.success === true, 502, 'Der DEB-Worker konnte die Liga gerade nicht abrufen.');
    return data;
  } catch (error) {
    if (error.status === 502) release = false; // The upstream browser may still be closing.
    if (error.code === 'BROWSER_EXHAUSTED') {
      await budget(env, 'browser-stop').catch(() => {});
    } else if ([429, 502].includes(error.status)) {
      const reading = await readBrowserQuota(env.BROWSER);
      if (reading.usedSeconds !== null && reading.usedSeconds >= reading.limitSeconds) {
        await budget(env, 'browser-stop').catch(() => {});
        throw browserPause(quotaError('exhausted', reading.resetAt));
      }
    }
    throw error;
  } finally {
    if (release) await budget(env, 'browser-finish', {leaseId: decision.leaseId}).catch(() => {});
  }
}

async function debFetch(url, mode, target, env, user, context) {
  const cacheKey = new URL('/__refpro_deb_cache/' + mode, url.origin);
  if (target) cacheKey.searchParams.set('url', target);
  cacheKey.searchParams.set('logos', env.ENABLE_CLUB_LOGOS === 'true' ? '1' : '0');
  const cache = globalThis.caches?.default;
  const cached = await cache?.match(cacheKey.href);
  if (cached) {
    const body = await cached.json();
    if (cached.ok) return response(body);
    throw new ServiceError(cached.status, body.message, Number(cached.headers.get('Retry-After')) || 300);
  }
  const key = cacheKey.href;
  let task = pendingDeb.get(key);
  if (!task) {
    task = (async () => {
      try {
        let data;
        if (mode === 'feed') {
          const feed = asHttps(env.DEB_FEED_URL);
          requireValue(feed, 503, 'Für die wettbewerbsübergreifende Suche fehlt der freigegebene Ergebnisfeed.');
          await reserve(env, 'deb', user);
          data = await upstreamJson(feed, {headers: env.DEB_FEED_TOKEN ? {Authorization: 'Bearer ' + env.DEB_FEED_TOKEN} : {}}, 'Der Ergebnisfeed');
          requireValue(Array.isArray(data?.games), 502, 'Der Ergebnisfeed hat kein gültiges Spielverzeichnis geliefert.');
        } else {
          data = await legacyDeb(mode, target, env, user);
        }
        const logos = env.ENABLE_CLUB_LOGOS === 'true';
        const games = verifiedRows(data.games, logos);
        const catalog = Array.isArray(data[mode]) ? data[mode].filter(row => row && debTarget(row.url))
          .slice(0, 1000).map(({name, url, divisionId, tariff}) => ({name, url, divisionId, tariff})) : [];
        const normalized = {success: true, games, [mode]: mode === 'feed' ? undefined : catalog, logos};
        if (cache) context.waitUntil(cache.put(key, response(normalized, 200, {'Cache-Control': 'public, max-age=' + ttlSeconds[mode]})).catch(() => {}));
        return normalized;
      } catch (error) {
        if (cache && !error.code?.startsWith('BROWSER_') && error.status === 502) {
          context.waitUntil(cache.put(key, response({message: error.message}, error.status,
            {'Cache-Control': 'public, max-age=300', 'Retry-After': String(error.retry || 300)})).catch(() => {}));
        }
        throw error;
      }
    })();
    pendingDeb.set(key, task);
  }
  try { return response(await task); }
  finally { if (pendingDeb.get(key) === task) pendingDeb.delete(key); }
}

export class Budget {
  constructor(state, env) { this.storage = state.storage; this.env = env; }

  async startBrowser() {
    const now = Date.now();
    const state = await this.storage.get('browser') ?? {};
    if (state.pauseUntil > now) return quotaError(state.pauseReason || 'exhausted', state.pauseUntil);
    if (state.inFlightUntil > now) return quotaError('inFlight', state.inFlightUntil);
    if (state.nextStart > now) return quotaError('rate', state.nextStart);
    const reading = await readBrowserQuota(this.env.BROWSER, now);
    return this.storage.transaction(async tx => {
      const current = await tx.get('browser') ?? {};
      const time = Date.now();
      const decision = browserDecision(reading, current, time);
      if (!decision.ok) {
        if (['exhausted', 'reserve', 'unavailable'].includes(decision.reason)) {
          await tx.put('browser', {...current, pauseUntil: decision.retryAt, pauseReason: decision.reason});
        }
        return decision;
      }
      const lease = browserLease(time);
      await tx.put('browser', {...current, ...lease, pauseUntil: 0, pauseReason: ''});
      return {ok: true, leaseId: lease.leaseId};
    });
  }

  async fetch(request) {
    const action = new URL(request.url).pathname;
    const body = await request.json();
    if (action === '/status') {
      const counts = await this.storage.get([...Object.keys(limits).map(name => 'total:' + name), 'browser', 'routing-metrics']);
      const usage = await readBrowserQuota(this.env.BROWSER);
      const decision = browserDecision(usage, counts.get('browser'));
      return response({
        ...Object.fromEntries(Object.keys(limits).map(name => [name, counts.get('total:' + name) ?? 0])),
        routingMetrics: counts.get('routing-metrics') ?? {},
        browserRun: {
          ...usage, state: decision.ok ? 'available' : decision.reason,
          retryAt: decision.ok ? null : decision.retryAt
        }
      });
    }
    if (action === '/routing-metrics') {
      await this.storage.transaction(async tx => {
        const stored = await tx.get('routing-metrics') ?? {};
        for (const name of Object.keys(heigitEndpoints)) {
          const reading = body[name];
          if (!Number.isInteger(reading?.requests) || reading.requests < 1 || reading.requests > 2) continue;
          const previous = stored[name] ?? {requests: 0};
          const quota = reading.quota;
          stored[name] = {...previous, requests: previous.requests + reading.requests};
          if (quota && (!previous.quota || quota.observedAt >= previous.quota.observedAt)) stored[name].quota = quota;
        }
        await tx.put('routing-metrics', stored);
      });
      return response({ok: true});
    }
    if (action === '/browser-start') {
      const decision = await this.startBrowser();
      if (!(await this.storage.getAlarm())) await this.storage.setAlarm(nextUtcDay() + 60_000);
      return response(decision);
    }
    if (action === '/browser-stop' || action === '/browser-finish') {
      await this.storage.transaction(async tx => {
        const previous = await tx.get('browser') ?? {};
        if (action === '/browser-stop') {
          await tx.put('browser', {...previous, pauseReason: 'exhausted', pauseUntil: nextUtcDay()});
        } else if (previous.leaseId === body.leaseId && body.leaseId) {
          await tx.put('browser', {...previous, inFlightUntil: 0, leaseId: null});
        }
      });
      return response({ok: true});
    }
    const {name, uid, limit} = body;
    if (action !== '/reserve' || !(name in limits) || !uid || !Number.isInteger(limit)) return response({}, 400);
    const total = 'total:' + name, personal = name + ':' + uid;
    const ok = await this.storage.transaction(async tx => {
      const values = await tx.get([total, personal]);
      const all = values.get(total) ?? 0, count = values.get(personal) ?? 0;
      if (all >= limit || count >= limits[name].perUser) return false;
      await tx.put({[total]: all + 1, [personal]: count + 1});
      return true;
    });
    const tomorrow = new Date();
    tomorrow.setUTCHours(24, 0, 0, 0);
    if (ok && !(await this.storage.getAlarm())) await this.storage.setAlarm(+tomorrow + 60000);
    return response({ok, retryAfter: Math.ceil((+tomorrow - Date.now()) / 1000)});
  }
  async alarm() { await this.storage.deleteAll(); }
}

export default {
  async fetch(request, env, context) {
    try {
      const url = new URL(request.url);
      const endpoint = url.pathname.replace(/^\/api\/refpro\//, '');
      const [service, mode] = endpoint.split('/');
      const user = await profile(request, env);
      if (endpoint === 'address' && request.method === 'POST') return await addressSuggestions(request, env, user);
      if (endpoint === 'route' && request.method === 'POST') return await route(request, env, user, context);
      if (endpoint === 'calendar' && request.method === 'POST') return await calendar(request, env, user);
      if (endpoint === 'health' && request.method === 'GET') {
        requireValue(user.role === 'admin', 403, 'Administratorzugriff erforderlich.');
        const used = await budget(env, 'status');
        return response({
          routing: !!env.HEIGIT_API_KEY, deb: env.DEB_ACCESS_ENABLED === 'true' && Boolean(env.DEB_FEED_URL || env.DEB_UPSTREAM_TOKEN),
          browserRun: used.browserRun,
          routingMetrics: Object.fromEntries(Object.keys(heigitEndpoints).map(name => {
            const reading = used.routingMetrics?.[name];
            const quota = reading?.quota;
            const current = quota && (!quota.resetAt || quota.resetAt > Date.now());
            return [name, {requests: reading?.requests ?? 0, providerQuota: current ? quota : null}];
          })),
          feed: env.DEB_ACCESS_ENABLED === 'true' && !!env.DEB_FEED_URL, logos: env.ENABLE_CLUB_LOGOS === 'true',
          quotas: Object.fromEntries(Object.keys(limits).map(name => [name, {used: used[name], limit: dailyLimit(env, name)}])),
          timezone: 'UTC'
        });
      }
      if (service === 'deb' && endpoint === 'deb/' + mode && request.method === 'GET' && Object.hasOwn(ttlSeconds, mode)) {
        requireValue(env.DEB_ACCESS_ENABLED === 'true', 503, 'Der DEB-LIVE-Abruf ist noch nicht freigegeben.');
        const target = url.searchParams.has('url') ? debTarget(url.searchParams.get('url')) : '';
        requireValue(['competitions', 'feed'].includes(mode) ? !url.searchParams.has('url') : !!target,
          400, 'Ungültige Wettbewerbsadresse.');
        return await debFetch(url, mode, target, env, user, context);
      }
      return response({message: 'Diese Schnittstelle ist nicht verfügbar.'}, 404);
    } catch (error) {
      if (error instanceof ServiceError) return response({message: error.message, ...(error.code ? {code: error.code} : {})}, error.status, error.retry ? {'Retry-After': String(error.retry)} : {});
      return response({message: 'Der Server konnte den Vorgang nicht abschließen.'}, 502);
    }
  }
};
