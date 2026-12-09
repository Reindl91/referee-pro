import '../assets/schedule-data17.js';

const data = globalThis.RefProScheduleData;

export function legacyPlan(value, target) {
  try {
    const config = JSON.parse(value);
    if (!Array.isArray(config.sources) || !config.sources.length || config.sources.length > 80) return null;
    const sources = config.sources.map(input => {
      const url = target(input?.url);
      if (!url || typeof input.league !== 'string' || !input.league.trim() || input.league.length > 160 ||
          !['DEB','BEV'].includes(input.org)) return null;
      const fields = ['league','org','age','division','phase'];
      return {url, ...Object.fromEntries(fields.map(key => [key, typeof input[key] === 'string' ? input[key].trim().slice(0,160) : '']))};
    });
    if (sources.some(source => !source) || new Set(sources.map(source => source.url)).size !== sources.length) return null;
    const coverage = data.coverage(config.coverage);
    if (config.coverage?.complete === true && !coverage) return null;
    return {sources, coverage};
  } catch { return null; }
}

const officialStatuses = {0:'Geplant', 1:'Läuft', 2:'Unterbrochen', 3:'Beendet', 4:'Beendet',
  scheduled:'Geplant', live:'Läuft', finished:'Beendet', final:'Beendet', endstand:'Beendet',
  postponed:'Verschoben', cancelled:'Abgesagt', abandoned:'Abgebrochen'};

function identity(input, source) {
  const raw = input.report || input.source || '';
  const supplied = data.url(typeof raw === 'string' && raw.startsWith('/spielbericht/') ? 'https://deb-online.live' + raw : raw, 'report');
  const reportId = supplied && new URL(supplied).searchParams.get('gameId');
  const id = String(input.id || input.gameId || reportId || '');
  if (reportId && reportId !== id) return null;
  const division = new URL(source.url).searchParams.get('divisionId');
  const derived = /^\d+$/.test(division ?? '') && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ?
    'https://deb-online.live/spielbericht/?' + new URLSearchParams({gameId:id, divisionId:division}) : '';
  return {id, report:supplied || derived};
}

export function legacyFixtures(result, source, previous = [], resultMode = false) {
  if (!Array.isArray(result?.games) || result.games.length > 2500) return null;
  const byId = new Map(previous.map(game => [game.id, game]));
  const games = result.games.map(input => {
    if (!input || typeof input !== 'object') return null;
    const match = identity(input, source);
    if (!match) return null;
    const old = byId.get(match.id);
    const date = data.day(input.date) || data.day(String(input.date ?? '').trim().match(/(?:^|\s)(\d{1,2}\.\d{1,2}\.\d{4})$/)?.[1]) || old?.date;
    const time = String(input.time ?? '').trim().match(/^(\d{1,2}:\d{2})(?::\d{2})?(?:\s*Uhr)?$/i)?.[1]?.padStart(5, '0') || old?.time;
    const goals = /^\s*(\d{1,3})\s*[:–-]\s*(\d{1,3})\s*$/.exec(String(input.score ?? input.result ?? ''));
    const cells = resultMode && Array.isArray(input.cells) ? input.cells.slice(0,40).map(cell =>
      String((Array.isArray(cell) ? cell[1] : cell?.text ?? cell?.value ?? cell) ?? '').trim()) : [];
    const divider = cells.findIndex((value, i) => value === ':' && /^\d{1,3}$/.test(cells[i-1]) && /^\d{1,3}$/.test(cells[i+1]));
    const hs = input.hs ?? input.homeScore ?? goals?.[1] ?? (divider >= 0 ? cells[divider-1] : undefined);
    const as = input.as ?? input.awayScore ?? goals?.[2] ?? (divider >= 0 ? cells[divider+1] : undefined);
    const periods = input.periods || cells.find(value => /^\(\d+:\d+(?:\s*,\s*\d+:\d+){2,4}\)$/.test(value));
    const finish = input.finish || (divider >= 0 && /^(OT|SO|PS|GWS)$/i.test(cells[divider+2]) ? cells[divider+2] : undefined);
    const status = officialStatuses[String(input.status ?? input.gameStatus ?? '').toLowerCase()] ?? input.status ??
      (resultMode && hs != null && as != null ? 'Beendet' : undefined);
    const venue = input.venue || input.location || old?.venue;
    return data.row({...old, ...input, ...match, date, time, hs, as, status, home:input.home || old?.home, away:input.away || old?.away,
      periods:periods || old?.periods, finish:finish || old?.finish,
      report:match.report || old?.report, scheduleSource:source.url, number:input.number ?? input.gameNumber ?? old?.number,
      league:source.league, org:source.org, age:source.age || input.age || old?.age, division:source.division || input.division || old?.division,
      phase:input.phase || source.phase || old?.phase, venue, city:input.city || old?.city || venue?.split(' - ')[1] && venue.split(' - ')[0]});
  });
  return games.every(Boolean) && new Set(games.map(game => game.key)).size === games.length ? games : null;
}

export function mergeLegacyGames(previous, incoming) {
  const games = new Map(previous.map(game => [game.key, game]));
  for (const row of incoming) {
    const old = games.get(row.key);
    if (!old) { games.set(row.key, row); continue; }
    const finished = old.status === 'Beendet' && row.status !== 'Beendet';
    const end = finished ? old : row;
    const sameScore = end.hs === old.hs && end.as === old.as;
    games.set(row.key, {...old, ...row, hs:end.hs, as:end.as, status:end.status,
      finish:end.finish || (sameScore ? old.finish : ''), periods:end.periods || (sameScore ? old.periods : ''),
      overtime:end.overtime || (sameScore ? old.overtime : ''), shootout:end.shootout || (sameScore ? old.shootout : ''),
      report:row.report || old.report, number:row.number || old.number, address:row.address || old.address,
      complete:end.complete || (sameScore && old.complete)});
  }
  return [...games.values()];
}
