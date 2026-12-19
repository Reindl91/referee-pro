import '../assets/logo-data17.js';
import '../assets/deb-logo-sources17.js';

const logoCacheDays = 7 * 86400_000;
const logoRetention = 30 * 86400_000;
const failurePause = 3600_000;
const batchSize = 8;

function png(bytes) {
  return bytes.length >= 24 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((n, i) => bytes[i] === n);
}

function dataUri(bytes) {
  const chunks = [];
  for (let offset = 0; offset < bytes.length; offset += 8192) chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 8192)));
  return 'data:image/png;base64,' + btoa(chunks.join(''));
}

export async function provisionLogos(request, env, {jsonBody, response, requireValue, boundedBody}) {
  const input = await jsonBody(request);
  requireValue(Array.isArray(input?.clubs) && input.clubs.length <= batchSize && input.clubs.every(RefProLogoData.clubKey), 400,
    'Bitte fordere höchstens acht gültige Vereinskennungen an.');
  requireValue(env.BUDGET, 503, 'Der gemeinsame Logospeicher ist nicht verbunden.');
  const source = new URL('/rest/v1/rpc/rp17_get_content', env.SUPABASE_URL);
  const config = await fetch(source.href, {method:'GET', redirect:'manual', signal:AbortSignal.timeout(6000),
    headers:{Accept:'application/json', apikey:env.SUPABASE_PUBLISHABLE_KEY, Authorization:request.headers.get('Authorization')}});
  requireValue(config.ok, config.status === 403 ? 403 : 503, 'Die Freigaben der Vereinslogos sind derzeit nicht verfügbar.');
  const published = JSON.parse(new TextDecoder().decode(await boundedBody(config.body, 1_100_000)));
  const clubs = [...new Set(input.clubs)].map(id => ({id, asset:RefProLogoData.approvedAsset(id, published.value)})).filter(item => item.asset);
  const logos = [];
  // Fetch in series per batch so a cold cache does not send a burst to the source.
  for (const {id, asset} of clubs) {
    try {
      const object = env.BUDGET.get(env.BUDGET.idFromName('club-logo:' + asset));
      const result = await object.fetch(new Request('https://budget.invalid/club-logo', {method:'POST', body:JSON.stringify({asset})}));
      if (result.ok) logos.push({id, asset, ...await result.json()});
    } catch { /* Leave the placeholder in place for this club. */ }
  }
  return response({logos});
}

export async function cachedClubLogo(state, address, {response, boundedBody, reserve, retryAfter, pause}) {
  const url = RefProLogoData.asset(address);
  if (!url) return response({}, 400);
  if (!state.logoTask) {
    state.logoTask = (async () => {
      const old = await state.storage.get('club-logo');
      const now = Date.now();
      if (old?.next > now) return old;
      try {
        await reserve();
        const headers = {Accept:'image/png'};
        if (old?.etag) headers['If-None-Match'] = old.etag;
        if (old?.lastModified) headers['If-Modified-Since'] = old.lastModified;
        const upstream = await fetch(url, {headers, redirect:'manual', signal:AbortSignal.timeout(3500)});
        if (upstream.status === 429 || upstream.status === 503) {
          const delay = Math.max(failurePause, retryAfter(upstream.headers.get('Retry-After')) * 1000);
          await upstream.body?.cancel().catch(() => {});
          await pause(delay).catch(() => {});
          const wait = {...old, next:now + delay};
          await state.storage.put('club-logo', wait);
          await state.storage.setAlarm(Math.max(now + logoRetention, wait.validUntil || 0));
          return wait;
        }
        let saved;
        if (upstream.status === 304 && old?.data) {
          saved = {...old, next:now + logoCacheDays, validUntil:now + logoRetention};
        } else {
          if (!upstream.ok || !/^image\/png(?:;|$)/i.test(upstream.headers.get('Content-Type') || '')) {
            await upstream.body?.cancel().catch(() => {});
            throw Error('Ungültige Bildantwort');
          }
          const bytes = await boundedBody(upstream.body, RefProLogoData.maxBytes);
          if (!png(bytes)) throw Error('Ungültiges PNG');
          saved = {data:dataUri(bytes), next:now + logoCacheDays, validUntil:now + logoRetention,
            etag:upstream.headers.get('ETag') || '', lastModified:upstream.headers.get('Last-Modified') || ''};
        }
        await state.storage.put('club-logo', saved);
        await state.storage.setAlarm(saved.validUntil);
        return saved;
      } catch (error) {
        const wait = {...old, next:now + Math.max(failurePause, (error.retry || 0) * 1000)};
        await state.storage.put('club-logo', wait);
        await state.storage.setAlarm(Math.max(now + logoRetention, wait.validUntil || 0));
        return wait;
      }
    })().finally(() => { state.logoTask = null; });
  }
  const logo = await state.logoTask;
  return logo.data && logo.validUntil > Date.now() ? response({data:logo.data, refresh:logo.next, until:logo.validUntil}) : response({}, 404);
}
