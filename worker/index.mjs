import {backfill} from './backfill181.mjs';
import {browserSheet,browserCompetition,chooseOfficialSheet} from './report181.mjs';
import {contact} from './contact18.mjs';
import '../assets/schedule-data17.js';
import '../assets/address17.js';
import '../assets/arenas17.js';
import {provisionLogos, cachedClubLogo} from './club-logos.mjs';
import {reportLeaseRetryAt,browserDecision, browserLease, currentBrowserPolicy, finishBrowserLease, nextUtcDay, projectedBrowserSeconds, quotaError, readBrowserQuota, reconcileUsage} from './browser-quota.mjs';
import {legacyFixtures, legacyPlan, mergeLegacyGames} from './legacy-schedule.mjs';
import {archiveActivity, archiveDemand, archiveSources, historyWindows, nextArchiveJob, storeArchive} from './history-archive.mjs';
import defaultDebSources from './deb-sources17.json' with {type:'json'};
import {inviteByEmail, invitationMailConfigured} from './beta-invite-mail.mjs';
import {approvalMailConfigured, sendApprovalMail, accountMailConfigured, accountMailConfiguration, sendAccountMail, operationsKey, productionProject} from './approval-mail.mjs';

const limits = {
  contact: {config: 'CONTACT_DAILY_LIMIT',max:10, perUser:3},
  deb: {config: 'DEB_DAILY_LIMIT', max: 50, perUser: 12},
  logos: {config: 'DEB_LOGO_DAILY_LIMIT', max: 96, perUser: 96},
  calendar: {config: 'CALENDAR_DAILY_LIMIT', max: 900, perUser: 12},
  inviteMail: {config: 'INVITE_MAIL_DAILY_LIMIT', max: 10, perUser: 10}
};
const ttlSeconds = {competitions: 86400, divisions: 86400, schedule: 3600, results: 2700, feed: 3600};
const debHost = 'deb-online.live';
const legacyHost = 'referee-pro-deb.reindlflorian2.workers.dev';
const legacyTestHost = 'referee-pro-deb-test.reindlflorian2.workers.dev';
const legacyUpstreamHost = env => env.SUPABASE_URL === 'https://ltvfbktnretrccmqotbv.supabase.co' ? legacyTestHost : legacyHost;
const pendingDeb = new Map();
const healthSchema = 1;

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
const optionalDebSettings = {
  stopSeconds:[120,540],upcomingDays:[0,14],recentDays:[0,14],priorityReferee:[0,3],priorityBeta:[0,3],priorityAdmin:[0,3]
};
function validDebSettings(settings) {
  const {dailyLimit,queueLimit,intervalMinutes} = settings;
  return [dailyLimit, queueLimit, intervalMinutes].every(Number.isInteger) && dailyLimit >= 0 && dailyLimit <= limits.deb.max &&
    queueLimit >= 0 && queueLimit <= dailyLimit && intervalMinutes >= 5 && intervalMinutes <= 60 &&
    Object.entries(optionalDebSettings).every(([key,[min,max]])=>settings[key] === undefined ||
      (Number.isInteger(settings[key]) && settings[key]>=min && settings[key]<=max));
}
function defaultDebSettings(env) {
  const limit = dailyLimit(env, 'deb');
  const queue = Number(env.DEB_QUEUE_DAILY_LIMIT ?? 40), minutes = Number(env.DEB_QUEUE_INTERVAL_MINUTES ?? 5);
  return {dailyLimit:limit, queueLimit:Math.min(limit, Number.isInteger(queue) && queue >= 0 ? queue : 40),
    intervalMinutes:Number.isInteger(minutes) && minutes >= 5 && minutes <= 60 ? minutes : 5};
}
async function budget(env, mode, body = {}) {
  requireValue(env.BUDGET, 503, 'Die Begrenzung für externe Abrufe fehlt.');
  const day = new Date(Date.now()).toISOString().slice(0, 10);
  const bucket = mode.startsWith('logo-') ? 'club-logo-network' : mode.startsWith('calendar-provider-') ? 'easyref-provider' :
    mode.startsWith('browser-') ? 'browser-quota-v1' : mode.startsWith('deb-settings') ? 'deb-settings-v1' :
      mode.startsWith('venues-') ? 'venue-registry-v1' : day;
  const object = env.BUDGET.get(env.BUDGET.idFromName(bucket));
  const result = await object.fetch('https://budget.invalid/' + mode, {method: 'POST', body: JSON.stringify(body)});
  requireValue(result.ok, 503, 'Das Abfragelimit kann derzeit nicht geprüft werden.');
  return result.json();
}
const manualPolicy = {
  referee:{limit:2,interval:180},beta:{limit:6,interval:90},admin:{limit:12,interval:30}
};
function manualBudget(user) {
  const role = Object.hasOwn(manualPolicy,user.role) ? user.role : 'referee';
  const fallback = manualPolicy[role];
  const allowed = Number.isInteger(user.manualLimit) ? user.manualLimit : fallback.limit;
  const interval = Number.isInteger(user.manualInterval) ? user.manualInterval : fallback.interval;
  const limit = user.permissions?.extendedRequests === false ? Math.min(allowed,manualPolicy.referee.limit) : allowed;
  return {role,limit:Math.min(30,Math.max(0,limit)),interval:Math.min(3600,Math.max(30,interval))};
}

async function reserve(env, name, user, settings, background = false) {
  if (name === 'calendar') {
    const {until} = await budget(env, 'calendar-provider-status');
    if (until > Date.now()) throw new ServiceError(429, 'EasyRef begrenzt derzeit neue Kalenderabrufe.', retrySeconds(until), 'EASYREF_PROVIDER_PAUSE');
  }
  const policy = name === 'deb' ? settings ?? await budget(env, 'deb-settings') : null;
  const allowed = await budget(env, 'reserve', {name, uid: user.id, limit:policy?.dailyLimit ?? dailyLimit(env, name),
    ...(policy && user.id === sharedScheduleAccount ? {accountLimit:Math.max(0,policy.queueLimit-Number(background))} :
      policy && user.betaSchema === 1 ? {manual:manualBudget(user)} : {})});
  if (!allowed.ok && name === 'calendar') {
    const personal = allowed.scope === 'account';
    const message = personal ? 'Dein EasyRef-Abruflimit bei RefPro ist für heute erreicht.' : 'Das gemeinsame EasyRef-Abruflimit bei RefPro ist für heute erreicht.';
    throw new ServiceError(429, message, allowed.retryAfter, personal ? 'EASYREF_ACCOUNT_LIMIT' : 'EASYREF_GLOBAL_LIMIT');
  }
  if (!allowed.ok && user.betaSchema === 1) {
    throw new ServiceError(429,'Gespeicherte Spieldaten bleiben verfügbar. Neue Daten werden später automatisch abgerufen.',
      allowed.retryAfter,allowed.scope === 'interval' ? 'DEB_MANUAL_INTERVAL' : 'DEB_MANUAL_LIMIT');
  }
  if (!allowed.ok) throw new ServiceError(429, 'Das DEB-Abrufkontingent für heute ist ausgeschöpft.', allowed.retryAfter,
    allowed.scope === 'account' ? 'DEB_QUEUE_LIMIT' : 'DEB_GLOBAL_LIMIT');
}

async function reserveLogo(env) {
  const allowed = await budget(env, 'logo-reserve', {limit:dailyLimit(env, 'logos')});
  if (!allowed.ok) throw new ServiceError(429, 'Der gemeinsame Logoabruf wird später fortgesetzt.', allowed.retryAfter);
  if (allowed.delay > 0) await new Promise(resolve => setTimeout(resolve, allowed.delay));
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

async function upstreamJson(url, options, provider, {browserBacked = false} = {}) {
  // Workers flags redirect:error separately. Keep redirects manual so credentials stay on the original host.
  let upstream;
  try { upstream = await fetch(url, {redirect: 'manual', signal: AbortSignal.timeout(16_000), ...options}); }
  catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') throw new ServiceError(502, provider + ' hat nicht rechtzeitig geantwortet.', 300, 'UPSTREAM_TIMEOUT');
    throw new ServiceError(502, provider + ' ist derzeit nicht erreichbar.', 300, 'UPSTREAM_NETWORK');
  }
  if (!upstream.ok) {
    if (browserBacked && [429, 500, 502, 503, 504].includes(upstream.status)) {
      const details = await boundedBody(upstream.body, 16_384).then(bytes => new TextDecoder().decode(bytes)).catch(() => '');
      if (dailyBrowserError(details)) throw browserPause(quotaError('exhausted', nextUtcDay()));
      // The browser relay may wrap a denied or throttled navigation in a 5xx.
      if (/\b(?:401|403|forbidden|unauthorized|access denied|captcha)\b/i.test(details))
        throw new ServiceError(503, 'Zugang zum Dienst abgelehnt.', 3600, 'UPSTREAM_AUTH');
      if (/\b(?:429|too many requests|rate limit(?:ed)?)\b/i.test(details))
        throw new ServiceError(429, 'Abruf gedrosselt.', Math.max(900,retryAfter(upstream.headers.get('Retry-After'))||0), 'UPSTREAM_RATE');
      if (explicitEmptySchedule(url,details)) return {success:true,games:[]};
      if (/\b(?:navigation|locator|waiting for|page loading)\b.{0,80}(?:timeout|timed out)|TimeoutError/i.test(details)) {
        throw new ServiceError(502, provider + ' konnte die öffentliche Wettbewerbsseite nicht rechtzeitig laden.', 3600, 'DEB_PAGE_TIMEOUT');
      }
    }
    if (upstream.status === 429) {
      throw new ServiceError(429, provider + ' begrenzt gerade neue Abrufe.', retryAfter(upstream.headers.get('Retry-After')) || 900, 'UPSTREAM_RATE');
    }
    if ([401, 403].includes(upstream.status)) throw new ServiceError(503, 'Der Zugang zu ' + provider + ' wurde abgelehnt (HTTP ' + upstream.status + ').', 3600, 'UPSTREAM_AUTH');
    const error=new ServiceError(502, provider + ' antwortet mit HTTP ' + upstream.status + '.', 300, 'UPSTREAM_HTTP');
    // Preserve only the upstream status. The gateway's own 502 is not proof of a temporary outage.
    error.upstreamStatus=upstream.status;
    throw error;
  }
  try { return JSON.parse(new TextDecoder().decode(await boundedBody(upstream.body, 2_000_000))); }
  catch { throw new ServiceError(502, provider + ' hat keine lesbare JSON-Antwort geliefert.', 300, 'UPSTREAM_JSON'); }
}
function explicitEmptySchedule(url, text) {
  if (new URL(url).pathname !== '/schedule') return false;
  try {
    const data = JSON.parse(text);
    const note = String(data?.message || data?.error || '').trim();
    return !note && data?.totalGames === 0 && Array.isArray(data.games) && !data.games.length ||
      /^(?:no (?:scheduled )?(?:games|matches) (?:were )?found|keine spiele gefunden)[.!]?$/i.test(note);
  } catch { return false; }
}
async function calendar(request, env, user) {
  const body = await jsonBody(request);
  const url = asHttps(body?.url, 'easyref.gamepitch.net');
  requireValue(url && url.href.length < 2000, 400, 'Bitte gib eine gültige EasyRef-HTTPS-Adresse ein.');
  return privateCalendarObject(env, user.id).fetch('https://budget.invalid/easyref-calendar', {method:'POST', body:JSON.stringify({url:url.href, uid:user.id})});
}

function privateCalendarObject(env, account) {
  requireValue(env.BUDGET, 503, 'Der private EasyRef-Zwischenspeicher ist nicht verbunden.');
  return env.BUDGET.get(env.BUDGET.idFromName('easyref-calendar-v1:' + account));
}

const calendarFresh = 15 * 60_000;
const calendarRetention = 7 * 86400_000;

async function fetchCalendar(url, previous) {
  const headers = {Accept:'text/calendar'};
  if (previous?.etag) headers['If-None-Match'] = previous.etag;
  if (previous?.modified) headers['If-Modified-Since'] = previous.modified;
  let upstream;
  try { upstream = await fetch(url, {redirect:'manual', cache:'no-store', signal:AbortSignal.timeout(10000), headers}); }
  catch { throw new ServiceError(502, 'EasyRef ist derzeit nicht erreichbar. Du kannst weiterhin eine ICS-Datei importieren.'); }
  if (upstream.status === 304 && previous) return {etag:previous.etag, modified:previous.modified};
  if (upstream.status === 429) throw new ServiceError(429, 'EasyRef begrenzt derzeit neue Kalenderabrufe.', retryAfter(upstream.headers.get('Retry-After')) || 900, 'EASYREF_PROVIDER_LIMIT');
  if (upstream.status >= 500) throw new ServiceError(502, 'EasyRef ist derzeit nicht erreichbar.', retryAfter(upstream.headers.get('Retry-After')));
  requireValue(upstream.ok, 422, 'EasyRef konnte den Kalender nicht liefern. Prüfe deinen Kalenderlink.');
  const bytes = await boundedBody(upstream.body, 1_000_000);
  let ics;
  try { ics = new TextDecoder('utf-8', {fatal: true}).decode(bytes); }
  catch { ics = new TextDecoder('windows-1252').decode(bytes); }
  requireValue(/^\s*BEGIN:VCALENDAR\b/i.test(ics) && /\bEND:VCALENDAR\s*$/i.test(ics), 422, 'EasyRef hat keine vollständige Kalenderdatei geliefert.');
  return {ics, etag:upstream.headers.get('ETag')?.slice(0,512), modified:upstream.headers.get('Last-Modified')?.slice(0,128)};
}
function isReport(input) {
  const url = asHttps(input, debHost);
  return !!url && url.pathname.startsWith('/spielbericht/');
}
function verifiedRows(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.filter(row => row && typeof row.id === 'string' && isReport(row.source)).slice(0, 2500).map(row => {
    const {id, source, date, time, home, away, hs, as, finish, periods, cells, status, league, tariff} = row;
    return {id, source, date, time, home, away, hs, as, finish, periods, cells, status, league, tariff};
  });
}
// Shared counters only. Never persist URLs, account IDs, response text or error messages here.
const diagnostics={
  UPSTREAM_AUTH:'Zugang zum Dienst abgelehnt',UPSTREAM_NETWORK:'Dienst nicht erreichbar',
  UPSTREAM_HTTP:'HTTP-Fehler des Dienstes',UPSTREAM_TIMEOUT:'Zeitüberschreitung',UPSTREAM_RATE:'Abruf gedrosselt',
  UPSTREAM_JSON:'Antwort unlesbar',DEB_FORMAT:'Unbekanntes Ergebnisformat',DEB_PARTIAL:'Unvollständige Antwort',
  DEB_UPSTREAM_FAILED:'Quellabruf fehlgeschlagen',DEB_PAGE_TIMEOUT:'Quellseite zu langsam',
  BROWSER_ACCOUNTING:'Tagesreserve mit vorgemerkter Zeit erreicht',
  BROWSER_RESERVE:'Tagesreserve erreicht',BROWSER_EXHAUSTED:'Tageskontingent ausgeschöpft',
  BROWSER_REPORTRESERVE:'Browser-Reserve für Einzelberichte',BROWSER_BUSY:'Dienst belegt',DEB_QUEUE_LIMIT:'Warteschlange pausiert',DEB_DAILY_LIMIT:'Tagesgrenze erreicht',
  DEB_READ:'Abruf fehlgeschlagen'
};
function diagnostic(code) {
  if(!Object.hasOwn(diagnostics,code))code='DEB_READ';
  return {code,message:diagnostics[code]};
}
async function recordResult(storage,code){
  const at=Date.now();
  await storage.transaction(async tx=>{
    const counts=await tx.get('results:monitor') ?? {since:at,successes:0,failures:0};
    if(code){counts.failures++;counts.lastFailure=at;counts.code=diagnostic(code).code}
    else {counts.successes++;counts.lastSuccess=at}
    await tx.put('results:monitor',counts);
  });
}
async function legacyDeb(mode, target, env, user, settings, onRequest, background = false) {
  const base = asHttps(env.DEB_UPSTREAM, legacyUpstreamHost(env));
  requireValue(base && env.DEB_UPSTREAM_TOKEN, 503, 'Der Zugang zum bestehenden DEB-Worker ist noch nicht eingerichtet.');
  const decision = await budget(env, 'browser-start', {background});
  if (!decision.ok) throw browserPause(decision);
  let started = false, uncertain = false;
  try {
    await reserve(env, 'deb', user, settings, background);
    const upstream = new URL('/' + mode, base);
    if (target) upstream.searchParams.set('url', target);
    started = true;
    onRequest?.();
    // The supported public portal combines schedules and scores in one division
    // view. Use the same lease and reservation, never retry another origin.
    if(env.DEB_SCHEDULE_SOURCES==='default' && resultsEnabled(env) &&
       (mode==='results'||mode==='schedule') && user.id===sharedScheduleAccount &&
       defaultDebSources.sources.some(s=>s.url===target)){
      try{return await browserCompetition(env,target)}
      catch(error){
        if(error.message==='REPORT_DENIED')throw new ServiceError(403,'Quelle gesperrt.',86400,'UPSTREAM_AUTH');
        throw new ServiceError(502,'Spielplan konnte nicht geprüft werden.',3600,'DEB_FORMAT');
      }
    }
    const data = await upstreamJson(upstream, {
      headers: {Authorization: 'Bearer ' + env.DEB_UPSTREAM_TOKEN}, signal: AbortSignal.timeout(50_000)
    }, 'Der DEB-Worker', {browserBacked: true});
    if (data?.success !== true && dailyBrowserError(JSON.stringify(data))) {
      throw browserPause(quotaError('exhausted', nextUtcDay()));
    }
    if (data?.success !== true) {
      if (explicitEmptySchedule(upstream,JSON.stringify(data))) return {...data,success:true,games:[]};
      throw new ServiceError(502, 'Der DEB-Worker meldet einen fehlgeschlagenen Abruf für diesen Wettbewerb.', 3600, 'DEB_UPSTREAM_FAILED');
    }
    return data;
  } catch (error) {
    uncertain = ['UPSTREAM_TIMEOUT','UPSTREAM_NETWORK','UPSTREAM_HTTP','DEB_PAGE_TIMEOUT','UPSTREAM_AUTH','UPSTREAM_RATE'].includes(error.code);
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
    await budget(env, 'browser-finish', {leaseId:decision.leaseId, uncertain, started}).catch(() => {});
  }
}

async function debFetch(url, mode, target, env, user, context) {
  const cacheKey = new URL('/__refpro_deb_cache/' + mode, url.origin);
  if (target) cacheKey.searchParams.set('url', target);
  cacheKey.searchParams.set('logos', '0');
  const cache = globalThis.caches?.default;
  const cached = await cache?.match(cacheKey.href);
  if (cached) {
    const body = await cached.json();
    if (cached.ok) {
      if (user.betaSchema === 1 && context?.waitUntil) context.waitUntil(budget(env,'manual-cache-hit').catch(()=>{}));
      return response(body);
    }
    throw new ServiceError(cached.status, body.message, Number(cached.headers.get('Retry-After')) || 300);
  }
  const key = cacheKey.href;
  let task = pendingDeb.get(key);
  if (!task) {
    task = (async () => {
      try {
        const data = await legacyDeb(mode, target, env, user);
        const games = verifiedRows(data.games);
        const catalog = Array.isArray(data[mode]) ? data[mode].filter(row => row && debTarget(row.url))
          .slice(0, 1000).map(({name, url, divisionId, tariff}) => ({name, url, divisionId, tariff})) : [];
        const normalized = {success: true, games, [mode]: mode === 'feed' ? undefined : catalog};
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

const scheduleCacheName = 'official-schedule-v1';
const browserScheduleCacheName = 'official-schedule-browser-v1';
const adapterVersion = 3;
const scheduleActivity = 7 * 86400_000;
const sharedScheduleAccount = 'shared-browser-schedules';
const scheduleLifetime = 6 * 60 * 60_000;
const feedErrorSpacing = 15 * 60_000;
const legacyDay = 24 * 60 * 60_000;
const scheduleRetention = 7 * 86400_000;
const configuredPlan = env => legacyPlan(env.DEB_SCHEDULE_SOURCES === 'default' ? JSON.stringify(defaultDebSources) : env.DEB_SCHEDULE_SOURCES, debTarget);
const archiveCatalog = env => archiveSources(configuredPlan(env),env,debTarget);
function competitionScope(value) {
  try { return JSON.stringify(JSON.parse(value),(key,entry) => key === 'archivedBefore' ? undefined : entry); }
  catch { return ''; }
}

function scheduleConfiguration(env) {
  const browserWorkerUrlConfigured = Boolean(asHttps(env.DEB_UPSTREAM, legacyUpstreamHost(env)));
  const browserWorkerTokenPresent = Boolean(env.DEB_UPSTREAM_TOKEN?.trim());
  return {
    accessEnabled: env.DEB_ACCESS_ENABLED === 'true',
    feedConfigured: Boolean(asHttps(env.DEB_FEED_URL)),
    browserWorkerConfigured: browserWorkerUrlConfigured && browserWorkerTokenPresent,
    browserWorkerUrlConfigured, browserWorkerTokenPresent,
    cacheBound: Boolean(env.BUDGET),
    browserScheduleSources: configuredPlan(env)?.sources.length ?? 0,
    legacyEndpoints: ['competitions','divisions','schedule','results']
  };
}

async function sharedSchedule(request, env, action = '/official-schedule', body) {
  const config = scheduleConfiguration(env);
  if (!config.accessEnabled) throw new ServiceError(503, 'Der automatische DEB-/BEV-Spielplanabruf ist deaktiviert. Zentral importierte Spielpläne sind weiterhin verfügbar.', 21_600, 'DEB_ACCESS_DISABLED');
  if (!config.feedConfigured && !(config.browserWorkerConfigured && config.browserScheduleSources)) {
    throw new ServiceError(503, 'Für den automatischen Abgleich fehlt ein freigegebener Spielplanfeed oder eine Liste freigegebener Wettbewerbe mit Zugang zum DEB-Worker.', 21_600, 'DEB_SCHEDULE_UNCONFIGURED');
  }
  if (!config.cacheBound) throw new ServiceError(503, 'Der gemeinsame Spielplanspeicher ist nicht verbunden.', 3600, 'DEB_CACHE_BINDING_MISSING');
  const legacy = !config.feedConfigured;
  const cacheName = legacy ? browserScheduleCacheName : scheduleCacheName;
  const object = env.BUDGET.get(env.BUDGET.idFromName(cacheName));
  return object.fetch(new Request('https://budget.invalid' + action, {
    headers: request.headers.has('If-None-Match') ? {'If-None-Match':request.headers.get('If-None-Match')} : {},
    ...(body ? {method:'POST', body:JSON.stringify(body)} : {})
  }));
}

const compactSchedule = (key, value) => value === '' || key !== 'games' && Array.isArray(value) && !value.length ? undefined : value;

async function storeSchedule(storage, previous, feed, info) {
  const payload = JSON.stringify(feed, info.configured ? compactSchedule : undefined);
  requireValue(payload.length <= 2_500_000, 502, 'Der Spielplanfeed muss auf den relevanten Zeitraum begrenzt werden.', 3600);
  const slices = payload.match(/[\s\S]{1,24000}/g) || ['{}'];
  const keys = slices.map((_, i) => 'schedule:part:' + i);
  const state = {...info, keys};
  await storage.transaction(async tx => {
    await tx.put(Object.fromEntries(keys.map((key, i) => [key, slices[i]])));
    if (previous?.keys?.length > keys.length) await tx.delete(previous.keys.slice(keys.length));
    await tx.put('schedule:info', state);
  });
  return {...state, payload};
}

// The single-link permission does not imply background or historical retrieval.
const production = env => asHttps(env.SUPABASE_URL)?.origin === productionProject;
const resultsEnabled = env => production(env) && env.RP181_RESULTS_APPROVED==='true' &&
  env.RP18_DEB_APPROVED==='true' && env.DEB_ACCESS_ENABLED==='true';
const linkedOnly = env => production(env) && !resultsEnabled(env);
const resultsCron = '17 * * * *';
const reportStates = new Set(['idle','empty','confirmed','identity','disagreement','blocked','cooldown',
  'busy','quota','browser-budget','budget-status','failed','recent']);

function configuredResults(env) {
  const config=scheduleConfiguration(env);
  return resultsEnabled(env) && !!env.SUPABASE_PUBLISHABLE_KEY?.trim() && config.browserWorkerConfigured && !config.feedConfigured &&
    config.browserScheduleSources>0 && config.cacheBound && !!env.BROWSER && defaultDebSettings(env).queueLimit>0;
}

async function refreshBrowserSchedule(storage, env, previous, now, settings, priorities) {
  const plan = configuredPlan(env);
  const configured = JSON.stringify(plan);
  const snapshot = competitionScope(previous.configured) === competitionScope(configured) ? previous : {};
  const checked = snapshot.sources ?? {};
  const results = {...snapshot.results};
  const failed = {...snapshot.failed};
  const issues = {...snapshot.issues};
  const spacing = settings.intervalMinutes * 60_000;
  const automatic = resultsEnabled(env);
  // Don't spend the entire daily queue warming the catalog before morning.
  // Leave half the nominal capacity for demand, late finishes and corrections.
  let backgroundAt = snapshot.backgroundAt ?? 0;
  const backgroundGap = Math.max(spacing, Math.ceil(2 * legacyDay / Math.max(1,settings.queueLimit)));
  // Keep the existing revalidation cadence as the test allowance increases.
  const refreshPeriod = Math.ceil(plan.sources.length / Math.max(1, Math.min(10, settings.queueLimit))) * legacyDay;
  const today = new Date(now).toISOString().slice(0,10);
  const oldest = new Date(now - 120 * legacyDay).toISOString().slice(0,10);
  const latest = new Date(now + 90 * legacyDay).toISOString().slice(0,10);
  const archiveFloor = new Date(now - 365 * legacyDay).toISOString().slice(0,10);
  const archived = new Set(plan.sources.filter(source => source.archivedBefore && source.archivedBefore <= today).map(source => source.url));
  const inWindow = game => game.date >= (archived.has(game.scheduleSource) ? archiveFloor : oldest) && game.date <= latest;
  const stored = snapshot.payload ? (RefProScheduleData.feed(JSON.parse(snapshot.payload))?.games ?? [])
    .filter(inWindow) : [];
  const priorityWeight = (url, mode) => {
    const hint = priorities[mode === 'results' ? 'results:' + url : url];
    return (typeof hint === 'number' ? hint : hint?.until) > now ? (hint?.weight ?? 1) : 0;
  };
  const nowInBerlin = new Intl.DateTimeFormat('sv-SE', {timeZone:'Europe/Berlin',dateStyle:'short'}).format(now);
  const missingFinal = game => !['Abgesagt','Abgebrochen','Verschoben'].includes(game.status) &&
    (game.status !== 'Beendet' || !game.report || !game.complete && game.periods.split(' · ').filter(Boolean).length < 3);
  const opened = stored;
  const recentFrom = now-(settings.recentDays ?? 3)*legacyDay;
  const upcomingTo = now+(settings.upcomingDays ?? 3)*legacyDay;
  const recent = new Set(), upcoming = new Set();
  for (const game of stored) {
    const start = RefProScheduleData.startAt(game);
    if (start >= now && start <= upcomingTo) upcoming.add(game.scheduleSource);
    if (start >= recentFrom && start <= now - 3*3600_000 && missingFinal(game)) recent.add(game.scheduleSource);
  }
  const eligibleResult = game => missingFinal(game) && (RefProScheduleData.time(game.time) ?
    RefProScheduleData.resultCheckAt(game) <= now : game.date < nowInBerlin);
  const jobs = (sources, matches) => {
    const openSources = new Set(matches.filter(eligibleResult).map(game=>game.scheduleSource));
    return plan.sources.flatMap(source => {
      const url = source.url;
      if (linkedOnly(env) && !priorityWeight(url,'schedule') && !priorityWeight(url,'results')) return [];
      if (archived.has(url)) {
        const key = 'results:' + url;
        return results[url] && !issues[key] ? [] : [{source, mode:'results', key,
          due:Math.max(results[url] ? results[url] + 7 * legacyDay : 0, failed[key] ?? 0, automatic ? backgroundAt : 0), archived:true}];
      }
      const scheduleInterval = priorityWeight(url, 'schedule') ? legacyDay : refreshPeriod;
      const tasks = [{source, mode:'schedule', key:url, due:Math.max((sources[url] ?? 0) + scheduleInterval, failed[url] ?? 0)}];
      const wanted = priorityWeight(url, 'results');
      const waiting = openSources.has(url);
      const upcomingEnd = (automatic || wanted || recent.has(url)) ? Math.min(Infinity,...matches.filter(game=>game.scheduleSource===url && missingFinal(game))
        .map(game=>RefProScheduleData.resultDue(automatic && game.status==='Beendet' ? {...game,status:'Läuft'} : game,results[url],now))) : Infinity;
      // One shared correction check on the following day. A later successful
      // competition read satisfies all games in that competition.
      const correction = automatic ? Math.min(Infinity,...matches.filter(game=>game.scheduleSource===url &&
        game.status==='Beendet' && !missingFinal(game)).map(game=>{
          const due=(RefProScheduleData.expectedEndAt(game) || RefProScheduleData.startAt(game))+legacyDay;
          return Number.isFinite(due) && due>now-7*legacyDay && (results[url]||0)<due ? due : Infinity;
        })) : Infinity;
      // Upcoming schedules can exclude finished games. Load the historical result feed
      // once when a source is first cached, independently of any future kickoff.
      const needsHistory = !results[url];
      // The approved results endpoint is independent of the schedule. A temporary
      // schedule failure must not strand completed games on a cold cache. This
      // is a normal queue slot, never an immediate retry or a second browser.
      const initialDue=sources[url] || (automatic && needsHistory && issues[url]?.temporaryPlanFailure===true ?
        issues[url].at + Math.max(spacing,300000) : 0);
      if (initialDue && (needsHistory || waiting || Number.isFinite(upcomingEnd) || Number.isFinite(correction))) {
        const key = 'results:' + url;
        const interval = !automatic && (wanted || recent.has(url)) ? 4*3600_000 : legacyDay;
        const normalDue = needsHistory ? initialDue : waiting ? results[url]+interval : Infinity;
        tasks.push({source, mode:'results', key, due:Math.max(initialDue,Math.min(normalDue,upcomingEnd,correction), failed[key] ?? 0),
          urgent:automatic && upcomingEnd<=now});
      }
      if(automatic)for(const task of tasks){
        if(!task.urgent && !priorityWeight(url,task.mode)){
          task.background=true;
          // A background history slot must never postpone an imminent final.
          const hold=task.mode==='results' ? Math.min(backgroundAt,upcomingEnd) : backgroundAt;
          task.due=Math.max(task.due,hold);
        }
      }
      return tasks;
    }).sort((a,b) => a.due-b.due);
  };
  const pending = jobs(checked, opened);
  const warm = Object.keys(checked).length >= Math.min(2, plan.sources.length);
  const nextMode = snapshot.lastMode === 'schedule' ? 'results' : 'schedule';
  const ready = pending.filter(job => job.due <= now);
  const weight = job => (job.urgent ? 16 : 0) + priorityWeight(job.source.url, job.mode) * 4 +
    (job.mode === 'schedule' ? (upcoming.has(job.source.url) ? 2 : 0) : (recent.has(job.source.url) ? 3 : 0) +
      (priorityWeight(job.source.url,'results') && stored.some(game=>game.scheduleSource===job.source.url && missingFinal(game) &&
        RefProScheduleData.startAt(game)<=now && RefProScheduleData.resultDue(game,results[game.scheduleSource],now)<=now) ? 8 : 0));
  const active = ready.filter(job => !job.archived);
  const normalJob = active.filter(job=>(automatic || warm || job.mode==='schedule') && weight(job)>0).sort((a,b)=>weight(b)-weight(a)||a.due-b.due)[0] ||
    warm && active.find(job => job.mode === nextMode) || active[0] || ready[0];
  const catalog=archiveCatalog(env);
  const archive = linkedOnly(env) ? {selected:null,nextAt:Infinity} : await nextArchiveJob(storage,catalog,now);
  const archiveDue=automatic ? Math.max(backgroundAt,archive.nextAt) : archive.nextAt;
  const nextJob = archive.selected && (!automatic || backgroundAt<=now) &&
    (!normalJob || !normalJob.urgent && !snapshot.lastHistory) ? archive.selected : normalJob;
  if (!nextJob) return persistScheduleError(storage, {...snapshot, configured, expires:Math.min(pending[0]?.due ?? now + legacyDay, archiveDue)});
  const {source, mode} = nextJob;
  const background = automatic && Boolean(nextJob.history || nextJob.archived || (nextJob.background && mode==='schedule'));
  if(automatic && (nextJob.background || nextJob.history))backgroundAt=now+backgroundGap;
  const key = mode === 'results' ? 'results:' + source.url : source.url;
  const current = stored.filter(game => game.scheduleSource === source.url);
  const parsing = {};
  let incoming, combined=false, attempted=false, upstream = snapshot.upstream;
  try {
    if (!settings.queueLimit) throw new ServiceError(429, 'Die gemeinsame DEB-Warteschlange ist pausiert.', retrySeconds(nextUtcDay(now)), 'DEB_QUEUE_LIMIT');
    const raw = await legacyDeb(mode, source.url, env, {id:sharedScheduleAccount}, settings,()=>{attempted=true},background);
    upstream = {reachability:'reachable', authentication:'confirmed', checkedAt:Date.now(), version:/^[\w.-]{1,60}$/.test(raw.version ?? '') ? raw.version : ''};
    incoming = legacyFixtures(raw, source, current, mode === 'results', parsing);
    combined=raw.portal===true && incoming?.some(row=>row.status==='Beendet'&&row.periods);
    if (!incoming) throw new ServiceError(502, 'Die Antwort enthielt keine lesbaren Spiele für diesen Wettbewerb.', 3600, 'DEB_FORMAT');
  } catch (error) {
    if (background && !attempted && ['BROWSER_REPORTRESERVE','DEB_QUEUE_LIMIT'].includes(error.code)) {
      // Defer background work without pausing due results or the report clock.
      return persistScheduleError(storage, {...snapshot,configured,upstream,
        backgroundAt:nextUtcDay(now), expires:now+spacing});
    }
    if(attempted && mode==='results')await recordResult(storage,error.code || 'DEB_READ');
    if (error.code?.startsWith('UPSTREAM_')) {
      upstream = {...upstream, checkedAt:Date.now(), reachability:/UPSTREAM_(NETWORK|TIMEOUT)/.test(error.code) ? 'unreachable' : 'reachable',
        authentication:error.code === 'UPSTREAM_AUTH' ? 'rejected' : upstream?.authentication};
    }
    if (error.code?.startsWith('BROWSER_') || error.status === 429 || error.code === 'UPSTREAM_AUTH') {
      return scheduleProblem(storage, {...snapshot, configured, upstream}, error, now, spacing);
    }
    if (nextJob.history) {
      await storeArchive(storage,source,mode,now,[],{error:error.code || 'DEB_READ',retry:error.retry});
      return persistScheduleError(storage,{...snapshot,configured,upstream,lastHistory:true,lastAttempt:now,expires:now+spacing});
    }
    const attempts = (issues[key]?.attempts ?? 0) + 1;
    failed[key] = now + Math.max(nextJob.archived ? 7 * 86400 : 1800 * 2 ** Math.min(5, attempts - 1), error.retry || 0) * 1000;
    issues[key] = {at:now, attempts, retryAt:failed[key], code:error.code || 'DEB_READ',
      ...(mode==='schedule' && error.code==='UPSTREAM_HTTP' && [500,502,503,504].includes(error.upstreamStatus) ?
        {temporaryPlanFailure:true} : {}),
      message:error instanceof ServiceError ? error.message : 'Abruf konnte nicht abgeschlossen werden.'};
    return persistScheduleError(storage, {...snapshot, configured, failed, issues, upstream, lastHistory:false,lastAttempt:now, expires:now + spacing});
  }
  if(attempted && (mode==='results'||combined))await recordResult(storage,parsing.rejected?'DEB_PARTIAL':null);
  const historicalSource=nextJob.history ? source : catalog.find(item=>item.url===source.url);
  if (historicalSource) await storeArchive(storage,historicalSource,mode,now,incoming,{combined,partial:parsing.rejected>0,warm:automatic && !nextJob.history});
  // Old seasons are never fed into the rolling window. A demand for an active
  // competition can also satisfy its regular scheduled refresh.
  if (nextJob.history && !plan.sources.some(item=>item.url===source.url))
    return persistScheduleError(storage,{...snapshot,configured,upstream,lastHistory:true,lastAttempt:now,expires:now+spacing});
  delete failed[key];
  delete issues[key];
  if (mode === 'schedule' || combined) await rememberOfficialVenues(env,incoming);
  if (parsing.rejected) issues[key] = {at:now, code:'DEB_PARTIAL', message:parsing.rejected + ' widersprüchliche oder unlesbare Zeilen übersprungen.'};
  const sources = {...checked};
  if (mode === 'results') results[source.url] = now;
  else sources[source.url] = now;
  if(combined&&!parsing.rejected){
    sources[source.url]=results[source.url]=now;
    for(const k of [source.url,'results:'+source.url]){delete failed[k];delete issues[k]}
  }
  const incomingKeys = new Set(incoming.map(game => game.key));
  const keep = current.filter(game => mode === 'results' || parsing.rejected || game.date <= today || incomingKeys.has(game.key));
  const sourceRetention = Math.max(scheduleRetention, refreshPeriod + 3 * legacyDay);
  const other = stored.filter(game => game.scheduleSource !== source.url &&
    (archived.has(game.scheduleSource) || Math.max(sources[game.scheduleSource] ?? 0,results[game.scheduleSource] ?? 0) > now - sourceRetention));
  const matches = [...other, ...mergeLegacyGames(keep, incoming)].filter(inWindow);
  const coverage = plan.sources.every(entry => !issues[entry.url] && (sources[entry.url] ?? 0) > now - refreshPeriod) ? plan.coverage : null;
  const feed = legacyWindow(matches, coverage, today);
  const windows = new Map();
  for (const row of feed.games) {
    const window = windows.get(row.scheduleSource);
    if (!window) windows.set(row.scheduleSource, {from:row.date,to:row.date});
    else {
      if (row.date < window.from) window.from = row.date;
      if (row.date > window.to) window.to = row.date;
    }
  }
  feed.sourceStates = plan.sources.map(({url, age, archivedBefore}) => ({url, age, archivedBefore, checked:sources[url] ?? 0,
    resultsChecked:results[url] ?? 0, scheduleError:Boolean(failed[url]), resultError:Boolean(failed['results:' + url]),
    resultErrorAt:failed['results:'+url] ? issues['results:'+url]?.at ?? 0 : 0,
    incomplete:Boolean(issues[url]) || matches.length > feed.games.length, ...windows.get(url)}));
  const nextJobs = jobs(sources,matches);
  return storeSchedule(storage, previous, feed, {configured, sources, results, failed, issues, upstream, checked:now, lastMode:mode,
    lastReadHadResults:mode==='results' || combined,
    pendingResults:feed.games.filter(eligibleResult).length,
    completedResults:feed.games.filter(game=>game.status==='Beendet' && !missingFinal(game)).length,
    nextResultsAt:nextJobs.find(job=>job.mode==='results')?.due ?? null,
    lastAttempt:now, backgroundAt, lastHistory:Boolean(nextJob.history), quotaModel:1, ...settings,
    adapterVersion, activeUntil:snapshot.activeUntil ?? 0,
    loadedGames:new Set(feed.games.map(game => game.key)).size, windowTrimmed:matches.length-feed.games.length,
    expires:Math.max(now + spacing, Math.min(nextJobs[0]?.due ?? now + legacyDay,automatic ? Math.max(backgroundAt,archive.nextAt) : archive.nextAt)), availableUntil:now + scheduleRetention});
}

function legacyWindow(matches, coverage, today) {
  // Keep the full set when it fits. If it does not, reduce the date range across all competitions.
  // Allow for UTF-8 by using a conservative estimate based on each compact JSON row.
  const {length} = matches;
  const encoder = new TextEncoder();
  let games = matches;
  let bytes = encoder.encode(JSON.stringify(games, compactSchedule)).length + 256;
  if (games.length > 12_000 || bytes > 2_450_000) {
    const byDistance = row => Math.abs(Date.parse(row.date) - Date.parse(today));
    games = [...games].sort((a,b) => byDistance(a)-byDistance(b));
    while (games.length > 12_000 || bytes > 2_450_000) bytes -= encoder.encode(JSON.stringify(games.pop(), compactSchedule)).length + 1;
  }
  return RefProScheduleData.feed({games, coverage:games.length === length ? coverage : null, officialRolling:true});
}

async function persistScheduleError(storage, updated) {
  const {payload, ...info} = updated;
  await storage.put('schedule:info', info);
  return updated;
}

async function scheduleProblem(storage, previous, error, now, minimum) {
  return persistScheduleError(storage, {...previous, expires:now + Math.max(minimum, (error.retry || 0) * 1000),
    problem:error instanceof ServiceError ? error.message : 'Der Spielplan ist derzeit nicht erreichbar.', problemCode:error.code || 'DEB_READ'});
}

async function rememberOfficialVenues(env, games) {
  const venues = [...new Map(games.map(RefProArenas.published).filter(Boolean).map(row => [row.id,row])).values()].slice(0,300);
  if (venues.length) await budget(env,'venues-ingest',{venues,official:true}).catch(() => {});
}

async function refreshSchedule(storage, env, previous, settings, priorities) {
  const now = Date.now(), url = asHttps(env.DEB_FEED_URL);
  if (env.DEB_ACCESS_ENABLED !== 'true') return previous;
  try {
    if (!url) return await refreshBrowserSchedule(storage, env, previous, now, settings, priorities);
    await reserve(env, 'deb', {id:scheduleCacheName});
    const data = await upstreamJson(url, {headers:env.DEB_FEED_TOKEN ? {Authorization:'Bearer ' + env.DEB_FEED_TOKEN} : {}},
      'Der freigegebene Spielplanfeed');
    const feed = RefProScheduleData.feed(data);
    requireValue(feed, 502, 'Der Spielplanfeed enthält kein gültiges Spielverzeichnis.', 3600);
    await rememberOfficialVenues(env,feed.games);
    return await storeSchedule(storage, previous, feed, {checked:now, loadedGames:feed.games.length,
      expires:now + scheduleLifetime, availableUntil:now + scheduleRetention});
  } catch (error) {
    return scheduleProblem(storage, previous, error, now, url ? feedErrorSpacing : (settings?.intervalMinutes ?? 5) * 60_000);
  }
}

function scheduleReply(state, request) {
  const retry = Math.max(1, Math.ceil((state.expires - Date.now()) / 1000));
  if (!state.payload || Date.now() >= state.availableUntil) {
    return response({message:'Die offiziellen Spielpläne sind momentan nicht verfügbar. RefPro versucht den Abruf später erneut.'}, 503, {'Retry-After':String(retry)});
  }
  // Overlay errors from a failed result attempt onto the last good feed;
  // never turn a general quota or transport pause into a per-match error.
  let payload=state.payload;
  const resultErrors=Object.entries(state.failed ?? {}).filter(([key])=>key.startsWith('results:'));
  if (resultErrors.length) {
    const feed=JSON.parse(payload);
    for(const source of feed.sourceStates ?? []) {
      const key='results:'+source.url;
      if(state.failed[key]) {
        source.resultError=true;
        source.resultErrorAt=state.issues?.[key]?.at ?? 0;
      }
    }
    payload=JSON.stringify(feed);
  }
  const etag = '"schedule-' + state.checked + (resultErrors.length ? '-errors-'+(state.lastAttempt??0) : '') + '"';
  const headers = {'ETag':etag, 'Cache-Control':'private, no-store', 'X-Content-Type-Options':'nosniff',
    'Content-Type':'application/json', 'X-RefPro-Schedule-Refresh':String(retry), 'X-RefPro-Schedule-Stale':state.problem ? '1' : '0',
    'X-RefPro-Schedule-Checked':String(state.checked || 0)};
  return request.headers.get('If-None-Match') === etag ? new Response(null, {status:304, headers}) : new Response(payload, {headers});
}

// Old clients and existing Durable Object alarms must respect the same release gates.
function sourcePolicy(env) {
  if (asHttps(env.SUPABASE_URL)?.origin !== productionProject) return env;
  return {...env,
    ...(env.RP18_DEB_APPROVED==='true' ? {} : {DEB_ACCESS_ENABLED:'false',DEB_FEED_URL:'',DEB_SCHEDULE_SOURCES:''}),
    ...(env.RP18_LOGOS_APPROVED==='true' ? {} : {ENABLE_CLUB_LOGOS:'false'})};
}

export class Budget {
  constructor(state, env) { this.storage = state.storage; this.env = sourcePolicy(env); }

  // The cron and alarms share the existing schedule object. No public trigger.
  async enrich(reports){
    if(this.enrichment)await this.enrichment;
    const task=this.processGames(reports);
    this.enrichment=task;
    try{await task}finally{if(this.enrichment===task)this.enrichment=null}
  }

  async processGames(reports){
    const env=this.env;
    const queue={fetch:(url,opts)=>this.fetch(new Request(url,opts))};
    const finish=async body=>{
      // Internal DO calls only. Store counters and a closed vocabulary, never RPC payloads.
      const error=['configuration','read','write','auth','access','transport','processing'].includes(body.error)?body.error:null;
      const run={at:Date.now(),revision:this.env.REFPRO_VERSION?.id,ok:body.ok===true&&!error,error};
      for(const field of ['changed','conflicts','missing','missingCrew','ambiguous','queued','waitingSheets','requested','windows','completeWindows'])
        if(Number.isSafeInteger(body[field]) && body[field]>=0)run[field]=body[field];
      if(reportStates.has(body.sheet))
        run.sheet=body.sheet;
      const state={[reports?'results:backfill':'results:autoSave']:run};
      if(run.ok&&body.verifiedDirectResult===true)state['results:verifiedSheet']={at:run.at,revision:run.revision??null};
      await this.storage.put(state);
    };
    let error='configuration';
    try{
      if(env.SUPABASE_URL!==productionProject || env.SUPABASE_BETA_STORAGE_KEY)throw Error();
      const key=env.SUPABASE_PRODUCTION_STORAGE_KEY?.trim();
      if(!key)throw Error();
      const call=async(path,{body})=>{
        if(!['/rest/v1/rpc/rp181_candidates','/rest/v1/rpc/rp181_enrich'].includes(path))throw Error();
        // Supabase secret keys are API keys, not bearer JWTs.
        const headers={apikey:key,'Content-Type':'application/json'};
        if(!key.startsWith('sb_secret_'))headers.Authorization='Bearer '+key;
        error='transport';
        const r=await fetch(productionProject+path,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(10000),
          headers,body:JSON.stringify(body)});
        error=r.status===401?'auth':r.status===403?'access':path.endsWith('candidates')?'read':'write';
        if(!r.ok){await r.body?.cancel();throw Error()}
        const value=await r.json();
        if(path.endsWith('candidates')?!Array.isArray(value):!Number.isSafeInteger(value)||value< -1)throw Error();
        error='processing';
        return value;
      };
      const stats=await backfill(queue,call,Date.now(),reports,this.storage);
      await finish({...stats,ok:true});
    }catch{
      await finish({ok:false,error});
      throw Error('Result enrichment pending: '+error);
    }
  }

  async scheduleStatus() {
    const [saved, alarm, counts, heartbeat, lastAlarm] = await Promise.all([this.storage.get('schedule:info'), this.storage.getAlarm(),
      this.storage.get('results:monitor'),this.storage.get('results:clock'),this.storage.get('results:alarm')]);
    const monitor={backfill:await this.storage.get('results:backfill'),autoSave:await this.storage.get('results:autoSave'),
      lastVerifiedSheet:(await this.storage.get('results:verifiedSheet'))?.at,since:counts?.since, successes:counts?.successes??0,failures:counts?.failures??0,lastSuccess:counts?.lastSuccess,
      lastFailure:counts?.lastFailure,error:counts?.code?diagnostic(counts.code):null,
      enabled:configuredResults(this.env),heartbeat,lastRun:Math.max(lastAlarm||0,heartbeat||0)||null};
    const safeIssue=issue=>({...diagnostic(issue.code),at:issue.at,retryAt:issue.retryAt,attempts:issue.attempts});
    const info = saved ?? {};
    const feed = asHttps(this.env.DEB_FEED_URL);
    const plan = feed ? null : configuredPlan(this.env);
    const competitions = plan?.sources.map(source => {
      const {url, org, league, division, phase} = source;
      const archived = Boolean(source.archivedBefore && source.archivedBefore <= new Date(Date.now()).toISOString().slice(0,10));
      return {url, age:source.age, org, league, division, phase, archived, scheduleAt:info.sources?.[url] ?? null, resultsAt:info.results?.[url] ?? null,
        ...(info.issues?.[url] && !archived ? {scheduleIssue:safeIssue(info.issues[url])} : {}),
        ...(info.issues?.['results:' + url] ? {resultIssue:safeIssue(info.issues['results:' + url])} : {})};
    }) ?? [];
    const newest = values => Math.max(0, ...Object.values(values ?? {})) || null;
    return response({monitor,upstream:info.upstream ?? null, scheduleAt:feed ? info.checked ?? null : newest(info.sources), resultsAt:newest(info.results),
      pendingResults:info.pendingResults ?? null, completedResults:info.completedResults ?? null,
      nextResultsAt:info.nextResultsAt ?? null, loadedGames:info.loadedGames ?? 0, windowTrimmed:info.windowTrimmed ?? 0,
      activeUntil:info.activeUntil ?? null, nextAt:alarm ?? null, competitions,
      ...(info.problem ? {problem:diagnostic(info.problemCode).message, problemCode:diagnostic(info.problemCode).code} : {})});
  }

  async calendarSnapshot({url, uid}) {
    const key = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url))),
      byte => byte.toString(16).padStart(2, '0')).join('');
    const now = Date.now();
    const saved = await this.storage.get('calendar:info');
    requireValue(!await this.storage.get('calendar:erased'), 403, 'Der Kalender dieses Kontos wurde entfernt.');
    const previous = saved?.key === key && saved.checked + calendarRetention > now ? saved : null;
    const read = async () => {
      const chunks = await this.storage.get(previous.keys);
      return previous.keys.map(name => chunks.get(name)).join('');
    };
    const fallback = async error => {
      if (previous && (error.status === 429 || error.status >= 500)) return {ics:await read(), stale:true,
        fetchedAt:previous.checked, notice:error.message, retryAfter:error.retry};
      throw new ServiceError(error.status, error.message, error.retry, error.code);
    };
    if (previous && previous.checked + calendarFresh > now) return {ics:await read(), fetchedAt:previous.checked};
    const failure = await this.storage.get('calendar:failure');
    if (failure?.key === key && failure.until > now) return fallback({...failure, retry:retrySeconds(failure.until)});
    let update;
    try {
      await reserve(this.env, 'calendar', {id:uid});
      update = await fetchCalendar(url, previous);
    } catch (error) {
      if (!(error instanceof ServiceError)) throw error;
      const retry = error.retry || 300;
      if (error.code === 'EASYREF_PROVIDER_LIMIT') await budget(this.env, 'calendar-provider-pause', {retry}).catch(() => {});
      await this.storage.put('calendar:failure', {key, until:now + retry * 1000, retry, status:error.status, message:error.message, code:error.code});
      if (!saved) await this.storage.setAlarm(now + calendarRetention);
      return fallback({...error, message:error.message, retry});
    }
    const checked = Date.now();
    const chunks = update.ics?.match(/[\s\S]{1,24000}/g);
    const keys = chunks ? chunks.map((_, i) => 'calendar:part:' + i) : previous.keys;
    await this.storage.transaction(async tx => {
      if (chunks) await tx.put(Object.fromEntries(keys.map((name, i) => [name, chunks[i]])));
      if (saved?.keys.length > keys.length) await tx.delete(saved.keys.slice(keys.length));
      await tx.put('calendar:info', {key, keys, checked, etag:update.etag ?? '', modified:update.modified ?? ''});
    });
    await this.storage.setAlarm(checked + calendarRetention);
    return {ics:update.ics ?? await read(), fetchedAt:checked};
  }

  async privateCalendar(body) {
    this.calendarTasks ??= new Map();
    let task = this.calendarTasks.get(body.url);
    if (!task) {
      task = Promise.resolve(this.calendarQueue).then(() => this.calendarSnapshot(body));
      this.calendarQueue = task.catch(() => {});
      this.calendarTasks.set(body.url, task);
    }
    try { return response(await task); }
    catch (error) {
      if (!(error instanceof ServiceError)) throw error;
      return response({message:error.message, code:error.code}, error.status, error.retry ? {'Retry-After':String(error.retry)} : {});
    } finally { if (this.calendarTasks.get(body.url) === task) this.calendarTasks.delete(body.url); }
  }

  async eraseCalendar() {
    // Let an active fetch finish first and stop already-authorized queued requests from writing it back.
    const task = Promise.resolve(this.calendarQueue).then(async () => {
      await this.storage.transaction(async tx => {
        const keys = [...(await tx.list()).keys()];
        if (keys.length) await tx.delete(keys);
        await tx.put('calendar:erased', true);
        await tx.setAlarm(Date.now() + 15 * 60_000);
      });
    });
    this.calendarQueue = task.catch(() => {});
    await task;
    return response({ok:true});
  }

  async startBrowser(background) {
    const now = Date.now();
    const state = currentBrowserPolicy(await this.storage.get('browser'));
    if (state.pauseUntil > now) return quotaError(state.pauseReason || 'exhausted', state.pauseUntil);
    if (state.inFlightUntil > now) return quotaError('inFlight', state.inFlightUntil);
    if (state.nextStart > now) return quotaError('rate', state.nextStart);
    const [reading,settings] = await Promise.all([readBrowserQuota(this.env.BROWSER,now),budget(this.env,'deb-settings')]);
    reading.stopSeconds=Math.min(reading.stopSeconds,settings.stopSeconds ?? reading.stopSeconds);
    return this.storage.transaction(async tx => {
      const current = currentBrowserPolicy(await tx.get('browser'));
      const time = Date.now();
      const decision = browserDecision(reading, current, time, background);
      if (!decision.ok) {
        if (['exhausted', 'reserve', 'accounting', 'unavailable'].includes(decision.reason)) {
          await tx.put('browser', {...current, quoteModel:2, pauseUntil:decision.retryAt, pauseReason:decision.reason});
        }
        return decision;
      }
      const lease = browserLease(reading, current, time);
      await tx.put('browser', {...current, ...lease, pauseUntil: 0, pauseReason: ''});
      return {ok: true, leaseId: lease.leaseId};
    });
  }

  async schedule(request, activeRequest = true) {
    if (!this.scheduleTask) {
      this.scheduleTask = (async () => {
        const saved = await this.storage.get('schedule:info') ?? {};
        const plan = configuredPlan(this.env);
        const configured = plan && !asHttps(this.env.DEB_FEED_URL) ? JSON.stringify(plan) : '';
        const reset = configured && competitionScope(saved.configured) !== competitionScope(configured);
        const upgrade = configured && saved.adapterVersion !== adapterVersion;
        if (reset && saved.keys?.length) await this.storage.delete(saved.keys);
        const info = reset ? {configured} : upgrade ? {...saved, failed:{}, issues:{}, expires:0} : saved;
        let payload = '';
        if (info.keys?.length) {
          const chunks = await this.storage.get(info.keys);
          payload = info.keys.map(key => chunks.get(key)).join('');
        }
        const now = Date.now();
        const [settings, priorities] = configured ? await Promise.all([
          budget(this.env, 'deb-settings'), this.storage.get('schedule:priorities')
        ]) : [null, null];
        const previous = {...info, payload};
        const quotaChanged = settings && (saved.queueLimit !== settings.queueLimit || saved.dailyLimit !== settings.dailyLimit);
        const refproPaused = /^DEB_.*_LIMIT$/.test(info.problemCode ?? '');
        const hasPause = /^(BROWSER_(EXHAUSTED|RESERVE|ACCOUNTING)|DEB_.*_LIMIT|UPSTREAM_RATE|UPSTREAM_AUTH)$/.test(info.problemCode ?? '');
        const intervalDue = settings ? (info.lastAttempt ?? 0) + settings.intervalMinutes * 60_000 : 0;
        const adjust = settings && (refproPaused && quotaChanged || !hasPause && info.lastAttempt && saved.intervalMinutes !== settings.intervalMinutes);
        const oldReserve = info.problemCode === 'BROWSER_RESERVE' && !info.quotaModel;
        const expires = oldReserve ? now : adjust ? intervalDue : info.expires;
        let state = expires > now ? {...previous, expires} : await refreshSchedule(this.storage, this.env, previous, settings, priorities ?? {});
        if (configured && this.env.DEB_ACCESS_ENABLED === 'true' && this.env.DEB_UPSTREAM_TOKEN) {
          let activeUntil = (await this.storage.get('schedule:info'))?.activeUntil ?? saved.activeUntil ?? 0;
          if (activeRequest && activeUntil < now + scheduleActivity / 2) activeUntil = now + scheduleActivity;
          if (activeUntil > now && state.expires < activeUntil) {
            const alarm = await this.storage.getAlarm();
            if (alarm !== state.expires) await this.storage.setAlarm(Math.max(Date.now() + 1000, state.expires));
          }
          if (upgrade || activeUntil !== saved.activeUntil || saved.intervalMinutes !== settings.intervalMinutes || quotaChanged || !saved.quotaModel) {
            const {payload:body, ...metadata} = state;
            await this.storage.put('schedule:info', {...metadata, adapterVersion, activeUntil, quotaModel:1, ...settings});
          }
          state = {...state, adapterVersion, activeUntil};
        }
        return state;
      })().finally(() => { this.scheduleTask = null; });
    }
    return scheduleReply(await this.scheduleTask, request);
  }

  async history(body) {
    const now=Date.now();
    const dates=Array.isArray(body.dates) && body.dates.length<=3660 ? new Set(body.dates) : undefined;
    const {windows,wakeAt}=await archiveDemand(this.storage,archiveCatalog(this.env),body.windows,now,true,dates);
    if (Number.isFinite(wakeAt)) {
      await this.storage.transaction(async tx=>{
        const info=await tx.get('schedule:info') ?? {};
        const pause=info.problemCode ? info.expires ?? 0 : 0;
        const interval=(info.intervalMinutes ?? defaultDebSettings(this.env).intervalMinutes)*60_000;
        const expires=Math.max(now+1000,wakeAt,pause,(info.lastAttempt ?? 0)+interval);
        const activeUntil=Math.max(info.activeUntil ?? 0,now+archiveActivity);
        const earlier=Math.min(expires, info.expires > now ? info.expires : expires);
        const alarm=await tx.getAlarm();
        if (alarm == null || alarm>earlier) {
          await tx.put('schedule:info',{...info,configured:info.configured || JSON.stringify(configuredPlan(this.env)),expires:earlier,activeUntil});
          await tx.setAlarm(earlier);
        } else if (activeUntil-(info.activeUntil ?? 0)>legacyDay) {
          await tx.put('schedule:info',{...info,activeUntil});
        }
      });
    }
    const [info, nextAt]=await Promise.all([this.storage.get('schedule:info'),this.storage.getAlarm()]);
    if (info?.problemCode==='UPSTREAM_AUTH') for (const window of windows) {
      if (window.state==='queued') window.state='error';
    }
    return response({windows,nextAt:nextAt ?? null});
  }

  async gameLink(body) {
    const link = RefProScheduleData.gameLink(body.url);
    if (!link) return response({state:'invalid'},400);
    const info = await this.storage.get('schedule:info') ?? {};
    if (info.keys?.length && info.availableUntil > Date.now()) {
      if (!this.linkIndex || this.linkIndex.revision !== info.checked) {
        const chunks = await this.storage.get(info.keys);
        const feed = JSON.parse(info.keys.map(key => chunks.get(key)).join(''));
        const games = new Map();
        for (const row of feed.games) {
          if (!row.key.startsWith('deb-online.live:')) continue;
          const key = row.id.toLowerCase();
          if (!games.has(key)) games.set(key, []);
          games.get(key).push(row);
        }
        this.linkIndex = {revision:info.checked, games};
      }
      const cached = this.linkIndex.games.get(link.id) ?? [];
      const games = cached.filter(row => RefProScheduleData.linkMatches(link,row));
      if (games.length === 1) {
        const game=games[0], source=body.source;
        // A linked game can finish after the shared queue has gone idle.
        // Reuse the competition queue, including rate limits, pauses and budget.
        if(!body.readOnly && source && source===game.scheduleSource && body.weight &&
            !info.issues?.['results:'+source] &&
            RefProScheduleData.resultDue(game,info.results?.[source],Date.now())<=Date.now()){
          await this.schedulePriorities({urls:[],resultUrls:[source],weight:body.weight,lookup:true});
        }
        return response({state:'matched',game,checked:info.checked});
      }
      if (cached.length) return response({state:'conflict'});
    }
    if(body.readOnly)return response({state:'pending'});
    const match = body.source;
    if (match && !info.issues?.[match] && !info.issues?.['results:'+match] && body.weight &&
        Date.now() - Math.min(info.sources?.[match] ?? 0, info.results?.[match] ?? 0) > legacyDay) {
      await this.schedulePriorities({urls:[match], resultUrls:[match], weight:body.weight, lookup:true});
    }
    return response({state:match ? 'pending' : 'missing'});
  }

  async schedulePriorities(body) {
    const now = Date.now();
    await this.storage.transaction(async tx => {
      const previous = await tx.get('schedule:priorities') ?? {};
      const priorities = Object.fromEntries(Object.entries(previous).flatMap(([url,hint])=>{
        const value=typeof hint==='number' ? {until:hint,weight:1} : hint;
        return value?.until > now ? [[url,value]] : [];
      }));
      let updated = false;
      for (const [prefix, urls] of [['',body.urls],['results:',body.resultUrls ?? []]]) {
        for (const [position,url] of urls.entries()) {
          const key = prefix + url;
          const weight = Math.max(priorities[key]?.weight ?? 0,(body.weight ?? 1) + (position === 0 ? 1 : 0));
          if (body.lookup && priorities[key]?.weight >= weight) continue;
          if (weight) {
            priorities[key]={until:now+8*3600_000,weight};
            updated = true;
          }
        }
      }
      if (body.lookup && !updated && await tx.getAlarm()!=null) return;
      await tx.put('schedule:priorities', priorities);
      const state=await tx.get('schedule:info');
      if (body.lookup && (!(state?.activeUntil > now) || await tx.getAlarm()==null) && !state?.problemCode) {
        const configured = state?.configured || JSON.stringify(configuredPlan(this.env));
        const due = (state?.lastAttempt ?? 0)+(state?.intervalMinutes ?? 5)*60_000;
        const expires = Math.max(now + 1000, production(this.env) ? due : state?.expires || 0);
        await tx.put('schedule:info',{...state,configured,expires,activeUntil:now+scheduleActivity});
        await tx.setAlarm(expires);
        return;
      }
      // A newly requested result priority may arrive after a long cache expiry.
      // Replan once without bypassing the minimum interval or a provider pause.
      if ((body.lookup || resultsEnabled(this.env) && body.urls.some(url=>!previous[url] || previous[url].until<=now) || body.resultUrls?.some(url=>!previous['results:'+url] || previous['results:'+url].until<=now)) &&
          state?.activeUntil>now && !state.problemCode) {
        const due=Math.max(now+1000,(state.lastAttempt??0)+(state.intervalMinutes??5)*60_000);
        if(state.expires>due) {
          await tx.put('schedule:info',{...state,expires:due});
          await tx.setAlarm(due);
        }
      }
    });
    return response({ok:true});
  }

  async fetch(request) {
    const action = new URL(request.url).pathname;
    if(action==='/results-clock' && configuredResults(this.env)){
      // Separate heartbeat survives a cache rebuild. Do not fetch any external data on a health read.
      const now=Date.now();
      if(request.method==='POST'){
        await this.storage.put('results:clock',now);
        await this.schedule(request);
        if(this.env.RP181_BACKFILL==='true')await this.enrich(true);
        return response({ok:true});
      }
      const [heartbeat,info,alarm,monitor,direct]=await Promise.all([this.storage.get('results:clock'),this.storage.get('schedule:info'),
        this.storage.getAlarm(),this.storage.get('results:monitor'),this.storage.get('results:verifiedSheet')]);
      const run=await this.storage.get('results:backfill');
      const alarmRun=await this.storage.get('results:autoSave');
      const working=this.env.RP181_BACKFILL!=='true' ||
        (run?.ok===true && run.at>=heartbeat && run.revision===this.env.REFPRO_VERSION?.id &&
         !(alarmRun?.ok===false && alarmRun.at>=run.at));
      const queue=Number.isFinite(alarm)&&alarm>now-60_000&&info?.activeUntil>now&&info?.queueLimit>0;
      const trusted=info?.upstream?.authentication==='confirmed'&&
        !['UPSTREAM_AUTH','UPSTREAM_NETWORK','UPSTREAM_TIMEOUT'].includes(info?.problemCode);
      const freshCompetition=monitor?.lastSuccess>now-legacyDay&&
        Object.entries(info?.results??{}).some(([url,t])=>t>now-legacyDay&&info.sources?.[url]>0&&
          !info.issues?.[url]&&!info.issues?.['results:'+url]);
      const freshReport=direct?.at>now-legacyDay&&direct.revision===this.env.REFPRO_VERSION?.id;
      const reason=!(heartbeat>now-75*60_000)?'clock':!working?'processing':!queue?'queue':!trusted?'upstream':
        !(info?.availableUntil>now&&info.loadedGames>0)?'schedule':
        !freshCompetition&&!freshReport?'no-recent-result':null;
      const reportState=reason==='no-recent-result' && reportStates.has(run?.sheet) ? run.sheet : null;
      return response(reason?{ready:false,reason,...(reportState?{reportState}:{})}:{ready:true},
        reason?503:200,{'Cache-Control':'no-store'});
    }
    if (action === '/official-schedule' && request.method === 'GET') return this.schedule(request);
    if (action === '/official-schedule-status' && request.method === 'GET') return this.scheduleStatus();
    if (['/official-schedule-cached','/official-schedule-read'].includes(action) && request.method === 'GET') {
      const info = await this.storage.get('schedule:info') ?? {};
      const chunks = info.keys?.length && info.availableUntil > Date.now() ? await this.storage.get(info.keys) : null;
      if (action === '/official-schedule-read') return scheduleReply({...info, expires:info.expires || Date.now() + 300_000,
        payload:chunks && info.keys.map(key => chunks.get(key)).join('')}, request);
      return chunks ? new Response(info.keys.map(key => chunks.get(key)).join(''), {
        headers:{'Content-Type':'application/json','Cache-Control':'no-store'}
      }) : response({games:[]});
    }
    const body = await request.json();
    if(action==='/official-sheet' && configuredResults(this.env)){
      const previous=await this.storage.get('report:attempt');
      const now=Date.now();
      const recent=(previous?.recent||[]).filter(x=>x.until>now);
      if(previous?.blocked)return response({game:null,reason:'blocked'});
      if(previous?.at>now-55*60000)return response({game:null,reason:'cooldown'});
      const choices=Array.isArray(body.urls)?body.urls.slice(0,64):[body.url];
      const urgent=Array.isArray(body.urgent)?body.urgent.slice(0,64):[];
      const link=chooseOfficialSheet(choices,urgent,recent,now);
      if(!link)return response({game:null,reason:'recent'});
      let lease=await budget(this.env,'browser-start');
      const retryAt=reportLeaseRetryAt(lease);
      if(retryAt){
        await new Promise(resolve=>setTimeout(resolve,Math.max(0,retryAt-Date.now())));
        lease=await budget(this.env,'browser-start');
      }
      if(!lease.ok){
        const reason=['rate','inFlight'].includes(lease.reason)?'busy':
          lease.reason==='unavailable'?'budget-status':'browser-budget';
        return response({game:null,reason});
      }
      let started=false,uncertain=false;
      try{
        await reserve(this.env,'deb',{id:sharedScheduleAccount});
        await this.storage.put('report:attempt',{at:now,recent:[...recent.filter(x=>x.id!==link.id),{id:link.id,at:now,until:now+24*3600000}]});
        started=true;
        const game=await browserSheet(this.env,link.url);
        return response({game});
      }catch(error){
        uncertain=started;
        if(error?.message==='REPORT_DENIED')await this.storage.put('report:attempt',{blocked:true,at:now});
        return response({game:null,reason:error?.message==='REPORT_DENIED'?'blocked':started?'failed':'quota'});
      }finally{
        await budget(this.env,'browser-finish',{leaseId:lease.leaseId,started,uncertain}).catch(()=>{});
      }
    }
    if (action === '/official-history') return this.history(body);
    if (action === '/official-game-link') return this.gameLink(body);
    if (action === '/venues-public' || action === '/venues-review') {
      const official = await this.storage.get('venues:official') ?? [];
      if (action === '/venues-public') return response({rows:official});
      return response({rows:RefProArenas.merge(official,await this.storage.get('venues:review') ?? [])});
    }
    if (action === '/venues-ingest') {
      await this.storage.transaction(async tx => {
        const key = 'venues:' + (body.official ? 'official' : 'review');
        const previous = await tx.get(key) ?? [];
        const merged = RefProArenas.merge(previous,body.venues).slice(0,body.official ? 300 : 180);
        if (JSON.stringify(merged) !== JSON.stringify(previous) && JSON.stringify(merged).length <= 90_000) await tx.put(key,merged);
      });
      return response({ok:true});
    }
    if (action === '/deb-settings') return response(await this.storage.get('deb:settings') ?? defaultDebSettings(this.env));
    if (action === '/deb-settings-update') {
      await this.storage.put('deb:settings', body);
      return response(body);
    }
    if (action === '/official-schedule-replan') {
      const state = await this.storage.get('schedule:info');
      if (state?.activeUntil > Date.now() && !/^(BROWSER_(EXHAUSTED|RESERVE|ACCOUNTING)|UPSTREAM_RATE|UPSTREAM_AUTH)$/.test(state.problemCode ?? '')) {
        await this.storage.setAlarm(Math.max(Date.now() + 1000, (state.lastAttempt ?? 0) + body.intervalMinutes * 60_000));
      }
      return response({ok:true});
    }
    if (action === '/official-schedule-priorities') return this.schedulePriorities(body);
    if (action === '/easyref-calendar') return this.privateCalendar(body);
    if (action === '/easyref-calendar-erase') return this.eraseCalendar();
    if (action === '/calendar-provider-status') return response({until:await this.storage.get('calendar:provider') ?? 0});
    if (action === '/calendar-provider-pause') {
      const deadline = await this.storage.transaction(async tx => {
        const until = await tx.get('calendar:provider') ?? 0;
        const deadline = Math.max(until, Date.now() + body.retry * 1000);
        await tx.put('calendar:provider', deadline);
        await tx.setAlarm(deadline);
        return deadline;
      });
      return response({until:deadline});
    }
    if (action === '/club-logo' && request.method === 'POST') return cachedClubLogo(this, body.asset, {response, boundedBody, retryAfter,
      reserve:() => reserveLogo(this.env), pause:delay => budget(this.env, 'logo-pause', {delay})});
    if (action === '/logo-pause') {
      if (!Number.isFinite(body.delay) || body.delay < 0 || body.delay > 86400_000) return response({}, 400);
      await this.storage.transaction(async tx => {
        const now = Date.now();
        const previous = await tx.get('logo:pause') || 0;
        await tx.put('logo:pause', Math.max(previous, now + body.delay));
      });
      return response({ok:true});
    }
    if (action === '/logo-reserve') {
      const {limit} = body;
      if (!Number.isInteger(limit) || limit < 0 || limit > limits.logos.max) return response({}, 400);
      const permitted = await this.storage.transaction(async tx => {
        const now = Date.now();
        const day = new Date(now).toISOString().slice(0, 10);
        const values = await tx.get(['logo:day', 'total:logos', 'logo:next', 'logo:pause']);
        const pause = values.get('logo:pause') || 0;
        if (pause > now) return {ok:false, retryAfter:retrySeconds(pause)};
        const count = values.get('logo:day') === day ? values.get('total:logos') ?? 0 : 0;
        if (count >= limit) return {ok:false, retryAfter:retrySeconds(nextUtcDay())};
        const start = Math.max(now, values.get('logo:next') || 0);
        if (start - now > 3500) return {ok:false, retryAfter:600};
        await tx.put({'logo:day':day, 'total:logos':count + 1, 'logo:next':start + 400});
        return {ok:true, delay:start - now};
      });
      return response(permitted);
    }
    if (action === '/logo-status') {
      const state = await this.storage.get(['logo:day', 'total:logos']);
      const today = new Date().toISOString().slice(0, 10);
      return response({used:state.get('logo:day') === today ? state.get('total:logos') ?? 0 : 0});
    }
    if (action === '/manual-cache-hit') {
      await this.storage.transaction(async tx=>tx.put('manual-cache-hits',(await tx.get('manual-cache-hits') ?? 0)+1));
      if (!(await this.storage.getAlarm())) await this.storage.setAlarm(nextUtcDay()+60_000);
      return response({ok:true});
    }
    if (action === '/status') {
      const counts = await this.storage.get([...Object.keys(limits).map(name => 'total:' + name), 'deb:' + sharedScheduleAccount]);
      const [manualRoles,manualAccounts,cacheHits] = await Promise.all([
        this.storage.list({prefix:'manual-role:'}),this.storage.list({prefix:'manual-user:'}),this.storage.get('manual-cache-hits')
      ]);
      return response({...Object.fromEntries(Object.keys(limits).map(name => [name, counts.get('total:' + name) ?? 0])),
        sharedDeb:counts.get('deb:' + sharedScheduleAccount) ?? 0,manualUsage:{
          roles:Object.fromEntries([...manualRoles].map(([key,value])=>[key.slice(12),value])),
          manualAccounts:Object.fromEntries([...manualAccounts].map(([key,value])=>[key.slice(12),value])),
          cacheHits:cacheHits ?? 0
        }});
    }
    if (action === '/browser-status') {
      const state = currentBrowserPolicy(await this.storage.get('browser'));
      const [usage,settings] = await Promise.all([readBrowserQuota(this.env.BROWSER),budget(this.env,'deb-settings')]);
      usage.stopSeconds=Math.min(usage.stopSeconds,settings.stopSeconds ?? usage.stopSeconds);
      const decision = browserDecision(usage, state);
      return response({...usage, projectedSeconds:projectedBrowserSeconds(usage, state), lastDurationSeconds:state.lastDurationSeconds,
        unsettledSeconds:usage.usedSeconds === null ? null : reconcileUsage(usage,state).pendingSeconds,
        state:decision.ok ? 'available' : decision.reason,
        retryAt:decision.ok ? null : decision.retryAt});
    }
    if (action === '/browser-start') {
      return response(await this.startBrowser(body.background===true));
    }
    if (action === '/browser-stop' || action === '/browser-finish') {
      await this.storage.transaction(async tx => {
        const previous = await tx.get('browser') ?? {};
        if (action === '/browser-stop') {
          await tx.put('browser', {...previous, pauseReason: 'exhausted', pauseUntil: nextUtcDay()});
        } else if (previous.leaseId === body.leaseId && body.leaseId) {
          await tx.put('browser', finishBrowserLease(previous, Date.now(), body.uncertain, body.started));
        }
      });
      return response({ok: true});
    }
    const {name, uid, limit} = body;
    if (action !== '/reserve' || !(name in limits) || !uid || !Number.isInteger(limit)) return response({}, 400);
    const total = 'total:' + name, personal = name + ':' + uid;
    const manual = name === 'deb' && uid !== sharedScheduleAccount ? body.manual : null;
    const accountLimit = name === 'deb' && uid === sharedScheduleAccount ? body.accountLimit : manual?.limit ?? limits[name].perUser;
    const intervalKey = 'manual-next:' + uid;
    const now = Date.now();
    const ok = await this.storage.transaction(async tx => {
      const values = await tx.get([total, personal, ...(manual ? [intervalKey] : [])]);
      const all = values.get(total) ?? 0, count = values.get(personal) ?? 0;
      if (all >= Math.min(limit,limits[name].max) || count >= accountLimit) return {ok:false, scope:all >= Math.min(limit,limits[name].max) ? 'global' : 'account'};
      if (manual && values.get(intervalKey)>now) return {ok:false, scope:'interval', retryAfter:retrySeconds(values.get(intervalKey))};
      await tx.put({[total]: all + 1, [personal]: count + 1});
      if (manual) {
        const role = 'manual-role:' + manual.role, account = 'manual-user:' + uid;
        await tx.put({[intervalKey]:now + manual.interval*1000,[role]:(await tx.get(role) ?? 0)+1,
          [account]:(await tx.get(account) ?? 0)+1});
      }
      return {ok:true};
    });
    const tomorrow = nextUtcDay();
    if (ok.ok && !(await this.storage.getAlarm())) await this.storage.setAlarm(tomorrow + 60000);
    return response({retryAfter:retrySeconds(tomorrow), ...ok});
  }
  async alarm() {
    const info = await this.storage.get('schedule:info');
    if (info?.configured) {
      if (info.activeUntil > Date.now() && this.env.DEB_ACCESS_ENABLED === 'true' && configuredPlan(this.env) &&
          this.env.DEB_UPSTREAM_TOKEN && !asHttps(this.env.DEB_FEED_URL)) {
        await this.storage.put('results:alarm',Date.now());
        await this.schedule(new Request('https://budget.invalid/official-schedule'), false);
        // Persist a newly received result without waiting for the hourly report round.
        // No sheet launches and no retry on failed authorization from the alarm.
        if(configuredResults(this.env) && this.env.RP181_BACKFILL==='true'){
          const latest=await this.storage.get('schedule:info');
          const auth=await this.storage.get('results:backfill');
          const saved=await this.storage.get('results:autoSave');
          const receivedResults=latest?.lastReadHadResults ?? (latest?.lastMode==='results');
          if(receivedResults && latest.checked> (info.checked??0) &&
             auth?.ok && auth.at>Date.now()-75*60000 && auth.revision===this.env.REFPRO_VERSION?.id &&
             !(saved?.ok===false && saved.at>=auth.at)){
            await this.enrich(false);
          }
        }
      }
      return;
    }
    await this.storage.deleteAll();
  }
}

async function serviceHealth(env) {
  const schedule = scheduleConfiguration(env);
  const issues = [];
  const cacheName = schedule.feedConfigured ? scheduleCacheName : browserScheduleCacheName;
  const read = async (label, action) => {
    try { return await action(); }
    catch { issues.push(label); return null; }
  };
  const [used, logos, calendarProvider, progress, browserRun, storedSettings] = schedule.cacheBound ? await Promise.all([
    read('Abrufkontingente nicht lesbar.', () => budget(env, 'status')),
    read('Logo-Kontingent nicht lesbar.', () => budget(env, 'logo-status')),
    read('EasyRef-Anbieterstatus nicht lesbar.', () => budget(env, 'calendar-provider-status')),
    read('Der gemeinsame Spielplancache antwortet nicht mit einem lesbaren Status.', async () => {
      const state = await env.BUDGET.get(env.BUDGET.idFromName(cacheName)).fetch('https://budget.invalid/official-schedule-status');
      if (!state.ok) throw Error('Cache status ' + state.status);
      return state.json();
    }),
    read('Browser-Run-Status nicht lesbar.', () => budget(env, 'browser-status')),
    read('DEB-Abrufeinstellungen nicht lesbar.', () => budget(env, 'deb-settings'))
  ]) : [];
  if (!schedule.cacheBound) issues.push('Die Bindung BUDGET fehlt. Prüfe die Worker-Konfiguration für den zentralen Spielplancache.');
  if (schedule.accessEnabled && !schedule.feedConfigured && !schedule.browserWorkerConfigured)
    issues.push('Der automatische DEB-Abgleich ist aktiviert. Prüfe DEB_UPSTREAM und das Secret DEB_UPSTREAM_TOKEN im verwendeten Worker.');
  if (!operationsKey(env))
    issues.push('Die Datei- und Kontolöschung ist noch nicht eingerichtet. Prüfe Projektbindung und Freigabestatus.');
  const resetAt = nextUtcDay();
  const settings = storedSettings ?? defaultDebSettings(env);
  const quotas = Object.fromEntries(Object.keys(limits).flatMap(name => {
    const count = name === 'logos' ? logos?.used : used?.[name];
    const limit = name === 'deb' ? settings.dailyLimit : dailyLimit(env, name);
    if (!Number.isInteger(count)) return [];
    return [[name, {used:count, limit, remaining:Math.max(0, limit-count), resetAt,
      ...(name === 'calendar' ? {perAccountLimit:limits.calendar.perUser, providerRetryAt:calendarProvider?.until > Date.now() ? calendarProvider.until : null} : {})}]];
  }));
  const queueLimit = settings.queueLimit;
  const queueQuota = used ? {used:used.sharedDeb, limit:queueLimit, resetAt,
    remaining:Math.max(0, Math.min(queueLimit-used.sharedDeb, quotas.deb?.remaining ?? 0))} : null;
  return response({healthSchema, workerVersion:env.REFPRO_VERSION?.id ?? null,
    deb:schedule.accessEnabled && (schedule.feedConfigured || schedule.browserWorkerConfigured), feed:schedule.accessEnabled && schedule.feedConfigured,
    browserRun, approvalMailReady:approvalMailConfigured(env)||accountMailConfigured(env), betaDeletionReady:Boolean(operationsKey(env)), manualUsage:used?.manualUsage ?? null, schedule:{...schedule, progress, queueQuota, settings:storedSettings}, quotas, issues, timezone:'UTC'});
}

function deletionClient(env, authorization) {
  const host=asHttps(env.SUPABASE_URL);
  const adminKey=operationsKey(env);
  requireValue(host && adminKey,503,'Die serverseitige Datei- und Kontolöschung ist noch nicht eingerichtet.');
  return async (endpoint,{admin,method='POST',body}) => {
    const key=admin ? adminKey : env.SUPABASE_PUBLISHABLE_KEY;
    const token=admin ? 'Bearer ' + adminKey : authorization;
    try {
      // Workers with the configured compatibility date do not support redirect:'error'.
      // Never follow redirects with privileged Supabase credentials. A 3xx is a failed deletion.
      const result=await fetch(new URL(endpoint,host).href,{method,redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(10_000),
        headers:{apikey:key,Authorization:token,'Content-Type':'application/json'},body:JSON.stringify(body)});
      if (!result.ok) {
        console.warn('refpro.deletion upstream rejected',{status:result.status});
        await result.body?.cancel().catch(()=>{});
        throw new ServiceError(result.status===401 || result.status===403 ? 403 : 503,
        result.status===401 || result.status===403 ? 'Der Löschauftrag ist nicht zulässig.' : 'Die Löschung konnte noch nicht abgeschlossen werden.',
        0,'BETA_DELETION');
      }
      return result.status===204 ? null : await result.json();
    } catch (error) {
      if (error instanceof ServiceError) throw error;
      console.warn('refpro.deletion transport failed',{kind:['TypeError','TimeoutError','AbortError','SyntaxError','NetworkError'].includes(error?.name)?error.name:'unknown'});
      throw new ServiceError(503,'Die Löschung konnte noch nicht abgeschlossen werden.',0,'BETA_DELETION');
    }
  };
}

const accountId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const documentPath = /^[a-f0-9-]{36}\/v17\/[a-f0-9]{64}$/;
async function requirePreservation(env,call) {
  if (env.SUPABASE_URL === productionProject) {
    const ready=await call('/rest/v1/rpc/rp18_preservation_ready',{admin:true,body:{}});
    requireValue(ready===true,503,'Dokumentenschutz nicht bestätigt.');
  }
}

async function cleanDocuments(env, account = null) {
  const call = deletionClient(env);
  await requirePreservation(env,call);
  const batch = await call('/rest/v1/rpc/rp17_document_cleanup_claim',{admin:true,body:{p_user:account}});
  requireValue(accountId.test(batch?.lease) && Array.isArray(batch.paths) && batch.paths.length <= 25 &&
    batch.paths.every(path => typeof path === 'string' && documentPath.test(path) && (!account || path.startsWith(account+'/'))),
    503, 'Die Liste zur Dateilöschung ist ungültig.');
  if (!batch.paths.length) return {done:true};
  await call('/storage/v1/object/rp-documents',{admin:true,method:'DELETE',body:{prefixes:batch.paths}});
  const removed = await call('/rest/v1/rpc/rp17_document_cleanup_confirm',{admin:true,body:{p_lease:batch.lease}});
  return {done:removed===batch.paths.length};
}

async function finalizeDeletion(request,env,user) {
  requireValue(user.role==='admin',403,'Administratorzugriff erforderlich.');
  const {account,confirmation} = (await jsonBody(request)) ?? {};
  requireValue(typeof account==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(account) &&
    account!==user.id && confirmation==='LÖSCHEN',400,'Bitte bestätige die Kontolöschung.');
  const call = deletionClient(env, request.headers.get('Authorization'));
  await requirePreservation(env,call);
  await call('/rest/v1/rpc/rp17_beta_prepare_deletion',{body:{p_user:account}});
  for (let attempt=0;attempt<3;attempt++) {
    const files=await call('/rest/v1/rpc/rp17_beta_deletion_files',{admin:true,body:{p_user:account}});
    requireValue(Array.isArray(files) && files.length<=100 && files.every(path=>typeof path==='string' && path.startsWith(account+'/')),
      503,'Die Dateiliste konnte nicht sicher gelesen werden.');
    if (!files.length) {
      const calendar = await privateCalendarObject(env, account).fetch('https://budget.invalid/easyref-calendar-erase',
        {method:'POST',body:'{}'});
      requireValue(calendar.ok, 503, 'Der private Kalender konnte noch nicht gelöscht werden.');
      const done=await call('/rest/v1/rpc/rp17_beta_finish_deletion',{admin:true,body:{p_user:account}});
      return response({done:done===true});
    }
    await call('/storage/v1/object/rp-documents',{admin:true,method:'DELETE',body:{prefixes:files}});
  }
  return response({done:false});
}

export default {
  async scheduled(_event, env, context) {
    if(_event.cron===resultsCron){
      env=sourcePolicy(env);
      const mailConfiguration=accountMailConfiguration(env);
      const mail=Object.values(mailConfiguration).every(Boolean)
        ? sendAccountMail(env,async()=>{
          const reserved=await budget(env,'reserve',{name:'inviteMail',uid:'approval-mail',limit:dailyLimit(env,'inviteMail')});
          return reserved.ok;
        }).then(()=>console.info('refpro.account_mail completed')).catch(error=>{
          const status=/^Account mail queue unavailable \(HTTP (\d{3})\)$/.exec(error?.message ?? '')?.[1];
          console.warn('refpro.account_mail will retry',{httpStatus:status ?? null});
        })
        : Promise.resolve().then(()=>console.warn('refpro.account_mail skipped',mailConfiguration));
      if(context)context.waitUntil(mail);
      try {
        if(configuredResults(env)){
          const res=await sharedSchedule(new Request('https://budget.invalid/results-clock'),env,'/results-clock',{tick:true});
          if(!res.ok)throw Error('Result scheduler unavailable');
        }
      } finally {
        await mail;
      }
      return; // The account mail queue never enables deletion or storage maintenance.
    }
    if (!operationsKey(env)) return;
    if (env.SUPABASE_URL === productionProject) {
      try { await requirePreservation(env,deletionClient(env)); }
      catch { console.warn('refpro.operations paused'); return; }
    }
    if (approvalMailConfigured(env)) {
      try { await sendApprovalMail(env,deletionClient(env),async () => {
        const allowed = await budget(env,'reserve',{name:'inviteMail',uid:'approval-mail',limit:dailyLimit(env,'inviteMail')});
        return allowed.ok;
      }); }
      catch { console.warn('refpro.approval_mail will retry'); }
    }
    try {
      const result = await cleanDocuments(env);
      if (!result.done) console.warn('refpro.document_cleanup awaiting storage confirmation');
    } catch { console.warn('refpro.document_cleanup will retry'); }
    // A daily batch keeps the operational records separate from long-lived admission counters.
    if (new Date(_event.scheduledTime).getUTCHours() === 3 && new Date(_event.scheduledTime).getUTCMinutes() === 0) {
      try {
        await deletionClient(env)('/rest/v1/rpc/rp17_beta_apply_retention',{admin:true,body:{}});
      } catch { console.warn('refpro.beta_retention will retry at the next daily run'); }
    }
  },
  async fetch(request, env, context) {
    try {
      const url = new URL(request.url);
      const endpoint = url.pathname.replace(/^\/api\/refpro\//, '');
      const [service, mode] = endpoint.split('/');
      if (url.pathname==='/api/refpro/contact')
        return await contact(request,env,{requireValue,boundedBody,budget,response,dailyLimit});
      env = sourcePolicy(env);
      if(url.pathname==='/api/refpro/results-ready' && request.method==='GET'){
        if(!configuredResults(env))return response({ready:false,reason:'configuration'},503,{'Cache-Control':'no-store'});
        const proof=await sharedSchedule(request,env,'/results-clock');
        if(!proof.ok){
          const {reason,reportState}=await proof.json().catch(()=>({}));
          const known=['clock','processing','queue','upstream','schedule','no-recent-result'];
          return response({ready:false,reason:known.includes(reason)?reason:'unavailable',
            ...(reason==='no-recent-result' && reportStates.has(reportState)?{reportState}:{})},503,{'Cache-Control':'no-store'});
        }
        return response({ready:true,calendar:env.RP18_EASYREF_APPROVED==='true'},200,{'Cache-Control':'no-store'});
      }
      const user = await profile(request, env);
      if (asHttps(env.SUPABASE_URL)?.origin === productionProject) {
        if (service==='calendar') requireValue(env.RP18_EASYREF_APPROVED==='true',403,'Kalenderabruf gesperrt. Nutze den ICS-Import.');
        if (service==='deb') {
          requireValue(env.RP18_DEB_APPROVED==='true' && env.DEB_ACCESS_ENABLED==='true',403,'Spielplanabruf gesperrt.');
          requireValue(endpoint==='deb/game-link' || endpoint==='deb/settings' ||
            configuredResults(env) && ['deb/feed','deb/history','deb/priorities','deb/cached'].includes(endpoint),
            403,'Dieser Spielplanabruf ist nicht freigegeben.');
        }
      }
      if (endpoint === 'logos' && request.method === 'POST') {
        if (env.ENABLE_CLUB_LOGOS !== 'true') return response({logos:[]});
        return await provisionLogos(request, env, {jsonBody, response, requireValue, boundedBody});
      }
      if (endpoint === 'calendar' && request.method === 'POST') return await calendar(request, env, user);
      if (endpoint === 'documents/cleanup' && request.method === 'POST') return response(await cleanDocuments(env, user.id));
      if (endpoint === 'beta/deletion' && request.method === 'POST') return await finalizeDeletion(request,env,user);
      if (endpoint === 'beta/invite-mail') {
        requireValue(user.role === 'admin',403,'Administratorzugriff erforderlich.');
        if (request.method === 'GET') return response({configured:invitationMailConfigured(env)});
        if (request.method === 'POST') {
          return response(await inviteByEmail(request,env,{jsonBody,requireValue,boundedBody,
            reserve:async () => {
              const allowed = await budget(env,'reserve',{name:'inviteMail',uid:user.id,limit:dailyLimit(env,'inviteMail')});
              requireValue(allowed.ok,429,'Das tägliche Kontingent für Einladungsmails ist erreicht.');
            }}));
        }
      }
      if (endpoint === 'health' && request.method === 'GET') {
        requireValue(user.role === 'admin', 403, 'Administratorzugriff erforderlich.');
        return await serviceHealth(env);
      }
      if (endpoint === 'venues' && request.method === 'GET') return response(await budget(env,'venues-public'));
      if (endpoint === 'venues/review' && request.method === 'GET') {
        requireValue(user.role === 'admin',403,'Administratorzugriff erforderlich.');
        return response(await budget(env,'venues-review'));
      }
      if (endpoint === 'venues' && request.method === 'POST') {
        const {locations} = (await jsonBody(request)) ?? {};
        requireValue(Array.isArray(locations) && locations.length <= 8 && locations.every(value => typeof value === 'string' && value.length <= 300),
          422,'Ungültige Spielortvorschläge.');
        const venues = locations.map(RefProArenas.fromCalendar).filter(Boolean);
        if (venues.length) await budget(env,'venues-ingest',{venues,official:false});
        return response({ok:true});
      }
      if (endpoint === 'deb/settings' && request.method === 'PUT') {
        requireValue(user.role === 'admin', 403, 'Administratorzugriff erforderlich.');
        const payload=(await jsonBody(request)) ?? {};
        const settings=Object.fromEntries(['dailyLimit','queueLimit','intervalMinutes',...Object.keys(optionalDebSettings)]
          .filter(key=>Object.hasOwn(payload,key)).map(key=>[key,payload[key]]));
        requireValue(validDebSettings(settings), 422, 'Zulässig sind bis zu 50 DEB-Abrufe pro UTC-Tag, ein höchstens ebenso großes Warteschlangenlimit und ein Intervall von 5 bis 60 Minuten.');
        await budget(env, 'deb-settings-update', settings);
        if (env.DEB_ACCESS_ENABLED === 'true' && configuredPlan(env) && !asHttps(env.DEB_FEED_URL)) {
          const queue = env.BUDGET.get(env.BUDGET.idFromName(browserScheduleCacheName));
          await queue.fetch('https://budget.invalid/official-schedule-replan', {method:'POST', body:JSON.stringify(settings)});
        }
        return response(settings);
      }
      if (endpoint === 'deb/game-link' && request.method === 'POST') {
        const {url: raw,readOnly} = (await jsonBody(request)) ?? {};
        const link = RefProScheduleData.gameLink(raw);
        requireValue(link, 422, 'Bitte füge einen gültigen DEB-LIVE-Spielbericht ein.');
        const sources = readOnly!==true && link.division && !asHttps(env.DEB_FEED_URL) ? configuredPlan(env)?.sources.filter(source =>
          new URL(source.url).searchParams.get('divisionId') === link.division) ?? [] : [];
        const role = {admin: 'priorityAdmin', beta: 'priorityBeta', referee: 'priorityReferee'}[user.role];
        const settings = role && sources.length === 1 ? await budget(env,'deb-settings') : {};
        return await sharedSchedule(request, env, '/official-game-link', {url:link.url,
          readOnly:readOnly===true, source:sources.length === 1 ? sources[0].url : null, weight:role ? settings[role] ?? 1 : 0});
      }
      if (endpoint === 'deb/history' && request.method === 'POST') {
        requireValue(user.permissions?.excelImport !== false, 403, 'Der Tabellenabgleich ist für dieses Konto deaktiviert.');
        const windows=historyWindows((await jsonBody(request))?.windows,Date.now());
        requireValue(windows,422,'Ungültige Auswahl für den historischen Spielplan.');
        if (asHttps(env.DEB_FEED_URL) || !archiveCatalog(env).length)
          return response({windows:windows.map(({key})=>({key,state:'unavailable',games:[]})),nextAt:null});
        return await sharedSchedule(request, env, '/official-history', {windows});
      }
      if (endpoint === 'deb/priorities' && request.method === 'POST') {
        const {urls, resultUrls = []} = (await jsonBody(request)) ?? {};
        requireValue([urls,resultUrls].every(list => Array.isArray(list) && list.length <= 12), 400, 'Ungültige Wettbewerbsauswahl.');
        const known = configuredPlan(env)?.sources.map(source => source.url) ?? [];
        const allow = list => [...new Set(list.flatMap(value => {
          const target = debTarget(value);
          if (!target) return [];
          if (known.includes(target)) return [target];
          if (new URL(target).search) return [];
          const samePath = known.filter(url => new URL(url).pathname === new URL(target).pathname);
          return samePath.length === 1 ? samePath : [];
        }))];
        const allowed = allow(urls), allowedResults = allow(resultUrls);
        if (!allowed.length && !allowedResults.length || asHttps(env.DEB_FEED_URL)) return response({ok:true});
        const settings = user.betaSchema===1 ? await budget(env,'deb-settings') : {};
        const key={admin:'priorityAdmin',beta:'priorityBeta',referee:'priorityReferee'}[user.role];
        const weight=settings[key] ?? 1;
        if (!weight) return response({ok:true});
        return await sharedSchedule(request, env, '/official-schedule-priorities', {urls:allowed,resultUrls:allowedResults,weight});
      }
      if (endpoint === 'deb/cached' && request.method === 'GET') {
        requireValue(user.role === 'admin', 403, 'Administratorzugriff erforderlich.');
        return await sharedSchedule(request, env, '/official-schedule-cached');
      }
      if (endpoint === 'deb/feed' && request.method === 'GET') {
        if (url.search === '?cache=only') return await sharedSchedule(request, env, '/official-schedule-read');
        if (!url.search) return await sharedSchedule(request, env);
      }
      if (service === 'deb' && endpoint === 'deb/' + mode && request.method === 'GET' && Object.hasOwn(ttlSeconds, mode) && mode !== 'feed') {
        requireValue(env.DEB_ACCESS_ENABLED === 'true', 503, 'Der DEB-LIVE-Abruf ist noch nicht freigegeben.');
        const target = url.searchParams.has('url') ? debTarget(url.searchParams.get('url')) : '';
        requireValue(['competitions', 'feed'].includes(mode) ? !url.searchParams.has('url') : !!target,
          400, 'Ungültige Wettbewerbsadresse.');
        requireValue(user.role === 'admin' || user.betaSchema === 1 && ['beta','referee'].includes(user.role),
          403,'Für diesen Datenabruf fehlt die Freigabe.');
        if (target) {
          const sources = configuredPlan(env)?.sources ?? [];
          requireValue(sources.some(source => source.url === target || mode === 'divisions' &&
            !new URL(target).search && new URL(source.url).pathname === new URL(target).pathname),
          403, 'Dieser Wettbewerb ist für den Abruf nicht eingerichtet.');
        }
        return await debFetch(url, mode, target, env, user, context);
      }
      return response({message: 'Diese Schnittstelle ist nicht verfügbar.'}, 404);
    } catch (error) {
      if (error instanceof ServiceError) return response({message: error.message, ...(error.code ? {code: error.code} : {})}, error.status, error.retry ? {'Retry-After': String(error.retry)} : {});
      return response({message: 'Der Server konnte den Vorgang nicht abschließen.'}, 502);
    }
  }
};
