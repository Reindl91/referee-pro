import {legacyPlan, mergeLegacyGames} from './legacy-schedule.mjs';

const dayMs = 86400_000;
export const archiveActivity = 14 * dayMs;
const readyLifetime = 90 * dayMs;
const incompleteLifetime = 7 * dayMs;
const jobKey = source => source.season + ':' + source.url;
const stateKey = 'history:jobs';
const partKey = (key, month, i) => 'history:rows:' + key + ':' + month + ':' + i;
const seasonFor = date => Number(date.slice(0,4)) - (Number(date.slice(5,7)) < 7 ? 1 : 0);
const validSeason = year => Number.isInteger(year) && year >= 1990 && year <= 2100;
const normalized = value => String(value ?? '').toLowerCase().normalize('NFD').replace(/\p{M}/gu,'');
const levels = ['dnl','oberliga','bayernliga','landesliga','bezirksliga','dfel','vorbereitung'];

export function archiveSources(plan, env, target) {
  const active = Number(env.DEB_SCHEDULE_SEASON || (env.DEB_SCHEDULE_SOURCES === 'default' ? 2026 : 0));
  const current = validSeason(active) ? (plan?.sources ?? []).map(row=>({...row,season:active})) : [];
  const older = legacyPlan(env.DEB_HISTORY_SOURCES || '',target)?.sources.filter(source=>validSeason(source.season)) ?? [];
  const catalog = new Map(current.map(source=>[source.url,source]));
  for (const source of older) if (!catalog.has(source.url)) {
    // Archived sources must name a verified division and season. Never infer them from today's URL.
    if (new URL(source.url).searchParams.has('divisionId')) catalog.set(source.url,source);
  }
  return [...catalog.values()];
}

export function historyWindows(value, now) {
  if (!Array.isArray(value) || !value.length || value.length > 8) return null;
  const seen = new Set(), windows = [];
  for (const item of value) {
    if (!item || Object.keys(item).some(key=>!['month','org','age','level','division'].includes(key))) return null;
    const {month,org='',age='',level='',division=''} = item;
    if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) ||
        !validSeason(seasonFor(month)) || month > new Date(now).toISOString().slice(0,7) ||
        !['','DEB','BEV'].includes(org) || typeof age !== 'string' || !/^(?:u\d{1,2}|senioren|frauen)?$/.test(age) ||
        !['',...levels].includes(level) || typeof division !== 'string' || !/^\d{0,2}$/.test(division)) return null;
    const key = [month,org,age,level,division].join('|');
    if (!seen.has(key)) windows.push({month,org,age,level,division,key});
    seen.add(key);
  }
  return windows;
}

function sourcesFor(sources, window) {
  if (!(window.age || window.level)) return [];
  return sources.filter(source=>{
    if (source.season !== seasonFor(window.month) || window.org && source.org !== window.org) return false;
    const group = normalized([source.league,source.phase].join(' '));
    const age = normalized(source.age);
    const division = /\bdivision\s+(\d{1,2})\b/.exec(normalized(source.division))?.[1];
    return (!window.age || !age || age === window.age) &&
      (!window.level || group.includes(window.level) ||
        window.level==='dnl' && source.org==='DEB' && age==='u20' && /\bu\s?20\b/.test(group) || window.level === 'vorbereitung' && /testspiel|freundschaft/.test(group)) &&
      (!window.division || !division || division === window.division);
  });
}

function due(entry, mode, now) {
  const value = entry[mode];
  if (value?.retryAt > now) return value.retryAt;
  // A mid-season competition needs a fresh result set. A prior season can reuse complete data longer.
  const current = entry.season === seasonFor(new Date(now).toISOString().slice(0,10));
  const wait = value?.partial ? incompleteLifetime : current ? 14 * dayMs : readyLifetime;
  return value?.at ? value.at + wait : now;
}

export async function archiveDemand(storage, catalog, windows, now, queue, dates) {
  const groups = windows.map(window=>({window,sources:sourcesFor(catalog,window)}));
  if (queue) await storage.transaction(async tx=>{
    const current = await tx.get(stateKey) ?? {};
    const allowed = new Set(catalog.map(jobKey));
    const pending = Object.fromEntries(Object.entries(current).filter(([key])=>allowed.has(key)));
    const before = JSON.stringify(pending);
    for (const {sources} of groups) for (const source of sources) {
      const key = jobKey(source);
      if (!pending[key]) pending[key] = {season:source.season};
      pending[key].requestedAt ??= now;
      if (['results','schedule'].some(mode=>due(pending[key],mode,now)<=now) && (pending[key].until ?? 0)<now+dayMs) {
        pending[key].until = now + archiveActivity;
      }
    }
    if (JSON.stringify(pending)!==before) await tx.put(stateKey,pending);
  });
  return storage.transaction(tx=>readArchive(tx,groups,now,queue,dates));
}

async function readArchive(storage,groups,now,queue,dates) {
  const entries=await storage.get(stateKey) ?? {};
  const output = [];
  const encoder = new TextEncoder();
  let remaining = 1_800_000;
  let wakeAt = Infinity;
  for (const {window,sources} of groups) {
    const keys = sources.map(jobKey), requested = keys.map(key=>entries[key]).filter(Boolean);
    const scheduled=keys.length>0 && requested.length===keys.length &&
      requested.every(entry=>entry.schedule?.at && !entry.schedule.partial && !entry.schedule.error &&
        due(entry,'schedule',now)>now);
    // Completed rounds may have a results table but no remaining schedule.
    // Require fresh, untruncated results from every relevant competition.
    const concluded=keys.length>0 && requested.length===keys.length &&
      requested.every(entry=>entry.results?.at && !entry.results.partial && !entry.results.error &&
        due(entry,'results',now)>now);
    const ready = requested.length === keys.length && requested.every(entry=>entry.results?.at && entry.schedule?.at);
    const jobs = requested.flatMap(entry=>['results','schedule'].map(mode=>due(entry,mode,now)));
    const needsWork = requested.length!==keys.length || requested.some(entry=>['results','schedule'].some(mode=>!entry[mode]?.at || due(entry,mode,now)<=now));
    const error = requested.some(entry=>entry.results?.error || entry.schedule?.error);
    const partial = requested.some(entry=>entry.results?.partial || entry.schedule?.partial);
    const pending = queue && needsWork && sources.length > 0;
    if (pending) wakeAt = Math.min(wakeAt,...jobs);
    const games = [];
    let truncated = false;
    for (const key of keys) {
      const count = entries[key]?.months?.[window.month] ?? 0;
      if (!count) continue;
      const parts = Array.from({length:count},(_,i)=>partKey(key,window.month,i));
      const values = await storage.get(parts);
      const rows = JSON.parse(parts.map(part=>values.get(part) || '[]').join('') || '[]');
      for (const row of rows) {
        if(dates && !dates.has(row.date))continue;
        remaining -= encoder.encode(JSON.stringify(row)).length+1;
        if (remaining<0) { truncated=true; break; }
        games.push(row);
      }
    }
    const bounds = requested.filter(entry=>!entry.schedule?.partial && !entry.results?.partial && entry.from && entry.to);
    const from = bounds.map(entry=>entry.from).sort().at(0);
    const to = bounds.map(entry=>entry.to).sort().at(-1);
    // A full, fresh portal listing for a division is narrower than
    // complete coverage of the whole age group. Keep that boundary explicit.
    const completeDivisions=truncated?[]:sources.filter(source=>{
      const entry=entries[jobKey(source)];
      return ['schedule','results'].every(m=>entry?.[m]?.portal && !entry[m].partial && !entry[m].error && due(entry,m,now)>now);
    }).map(source=>source.url);
    output.push({key:window.key,games,...(completeDivisions.length?{completeDivisions}:{}),
      ...(scheduled && !truncated && games.length ? {scheduleComplete:true} : {}),
      ...(concluded && !truncated && games.length ? {resultsComplete:true} : {}),
      state:truncated ? 'unavailable' : pending ? error ? 'error' : 'queued' : error ? 'error' :
        ready && games.length ? 'available' : 'unavailable',
      ...(ready && !pending && !error && !partial && from && to && !truncated ? {from,to} : {})});
  }
  return {windows:output,wakeAt};
}

export async function nextArchiveJob(storage, catalog, now) {
  const entries = await storage.get(stateKey) ?? {};
  let selected, nextAt=Infinity;
  for (const source of catalog) {
    const key = jobKey(source), entry = entries[key];
    if (!(entry?.until>now)) continue;
    for (const mode of ['results','schedule']) {
      const at = due(entry,mode,now);
      if (at >= entry.until) continue;
      nextAt=Math.min(nextAt,at);
      // Finish one requested competition before moving to the next. In particular
      // do not let an old, failing division monopolise the whole season.
      const rank=(entry.schedule?.at || entry.results?.at ? 0 : 1);
      const waitingSince=entry.requestedAt ?? 0;
      if (at<=now && (!selected || rank<selected.rank || rank===selected.rank &&
          (waitingSince<selected.waitingSince || waitingSince===selected.waitingSince && at<selected.due)))
        selected={source,mode,key,history:true,due:at,rank,waitingSince};
    }
  }
  return {selected,nextAt};
}

export async function storeArchive(storage, source, mode, now, games, outcome = {}) {
  const key = jobKey(source);
  const registry = await storage.get(stateKey) ?? {};
  // The automatic competition read can already contain the beginning of the season.
  // Keep these rows for the archive without queuing a second external fetch.
  const warm=outcome.warm===true && !outcome.error && source.season===seasonFor(new Date(now).toISOString().slice(0,10));
  if (!registry[key] && !warm) return;
  const months = new Map();
  for (const game of games) {
    if (seasonFor(game.date)!==source.season) continue;
    const month = game.date.slice(0,7);
    if (!months.has(month)) months.set(month,[]);
    months.get(month).push(game);
  }
  await storage.transaction(async tx=>{
    const entries = await tx.get(stateKey) ?? {};
    if (!entries[key] && warm && months.size) entries[key]={season:source.season};
    const entry = entries[key];
    if (!entry) return;
    if (outcome.error) {
      const attempts=(entry[mode]?.attempts ?? 0)+1;
      entry[mode] = {...entry[mode],attempts,error:outcome.error,retryAt:now + Math.max((outcome.retry || 0)*1000,
        Math.min(dayMs,30 * 60_000 * 2 ** Math.min(7,attempts-1)))};
    } else {
      entry.months ??= {};
      for (const [month, rows] of months) {
        const previous = Array.from({length:entry.months[month] ?? 0},(_,i)=>partKey(key, month, i));
        const values = previous.length ? await tx.get(previous) : new Map();
        const old = previous.length ? JSON.parse(previous.map(part=>values.get(part)).join('')) : [];
        const byKey = new Map(old.map(row=>[row.key,row]));
        const augmented = rows.map(row=>{
          const saved=byKey.get(row.key);
          return saved ? {...row,time:row.time || saved.time, venue:row.venue || saved.venue, city:row.city || saved.city,
            address:row.address || saved.address} : row;
        });
        const merged = mergeLegacyGames(old,augmented);
        const packed = JSON.stringify(merged,(field,value)=>value==='' || Array.isArray(value) && !value.length && field!=='' ? undefined : value);
        const chunks = packed.match(/[\s\S]{1,22000}/g);
        const parts = chunks.map((_,i)=>partKey(key,month,i));
        for (let offset=0;offset<parts.length;offset+=32)
          await tx.put(Object.fromEntries(parts.slice(offset,offset+32).map((part,i)=>[part,chunks[offset+i]])));
        if (previous.length>parts.length) await tx.delete(previous.slice(parts.length));
        entry.months[month]=parts.length;
        for (const row of rows) {
          if (!entry.from || row.date<entry.from) entry.from=row.date;
          if (!entry.to || row.date>entry.to) entry.to=row.date;
        }
      }
      entry[mode]={at:now, partial:Boolean(outcome.partial || !months.size)};
      if(outcome.combined){
        entry[mode].portal=true;
        entry[mode==='results'?'schedule':'results']={...entry[mode]};
      }
    }
    await tx.put(stateKey,entries);
  });
}
