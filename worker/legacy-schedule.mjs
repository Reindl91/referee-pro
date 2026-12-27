import '../assets/schedule-data17.js';

const data = globalThis.RefProScheduleData;

export function legacyPlan(value, target) {
  try {
    const config = JSON.parse(value);
    if (!Array.isArray(config.sources) || !config.sources.length || config.sources.length > 80) return null;
    const sources = config.sources.map(input => {
      const url = target(input?.url);
      if (!url || typeof input.league !== 'string' || !input.league.trim() || input.league.length > 160 ||
          typeof input.org !== 'string' || !/^[\p{L}\p{N}][\p{L}\p{N} .&()-]{0,54}$/u.test(input.org)) return null;
      const fields = ['league','org','age','division','phase'];
      const archivedBefore = data.day(input.archivedBefore);
      return {url, ...Object.fromEntries(fields.map(key => [key, typeof input[key] === 'string' ? input[key].trim().slice(0,160) : ''])),
        ...(archivedBefore ? {archivedBefore} : {}), ...(Number.isInteger(input.season) ? {season:input.season} : {})};
    });
    if (sources.some(source => !source) || new Set(sources.map(source => source.url)).size !== sources.length) return null;
    const coverage = data.coverage(config.coverage);
    if (config.coverage?.complete === true && !coverage) return null;
    return {sources, coverage};
  } catch { return null; }
}

const officialStatuses = {0:'Geplant', 1:'Läuft', 2:'Unterbrochen', 3:'Beendet', 4:'Beendet',
  spielplan:'Geplant', scheduled:'Geplant', live:'Läuft', finished:'Beendet', final:'Beendet', endstand:'Beendet',
  postponed:'Verschoben', cancelled:'Abgesagt', abandoned:'Abgebrochen'};

function identity(input, source) {
  const raw = input.report || input.source || '';
  const supplied = data.url(typeof raw === 'string' && raw.startsWith('/spielbericht/') ? 'https://deb-online.live' + raw : raw, 'report');
  const report = supplied && new URL(supplied);
  const published = data.gameLink(supplied);
  const reportId = published?.id || report && report.searchParams.get('gameId');
  const id = String(input.id || input.gameId || reportId || '');
  if (reportId && reportId !== id) return null;
  const configuredDivision = new URL(source.url).searchParams.get('divisionId');
  const reportDivision = published?.division || report && report.searchParams.get('divisionId');
  if (configuredDivision && [input.divisionId,reportDivision].some(division=>division && String(division)!==configuredDivision)) return null;
  const division = configuredDivision || input.divisionId;
  const derived = /^\d+$/.test(division ?? '') && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ?
    'https://deb-online.live/spielbericht/?' + new URLSearchParams({gameId:id, divisionId:division}) : '';
  return {id, report:supplied || derived};
}

const cellText = cell => String((Array.isArray(cell) ? cell[1] : cell?.text ?? cell?.value ?? cell) ?? '').trim();
const timeOf = value => String(value ?? '').trim().match(/^(\d{1,2}:\d{2})(?::\d{2})?(?:\s*Uhr)?$/i)?.[1]?.padStart(5, '0');

function scheduleColumns(cells) {
  if (cells.length < 11 || !data.day(cells[0]) || cells[6] !== ':' ||
      !cells[3] || !cells[9]) return {};
  return {date:cells[0], time:cells[1], home:cells[3], away:cells[9], homeAlias:cells[4], awayAlias:cells[8],
    venue:cells[10], hs:cells[5], as:cells[7]};
}

function resultColumns(cells, schedule) {
  const divider = cells.findIndex((value, i) => value === ':' && /^\d{1,3}$/.test(cells[i-1]) && /^\d{1,3}$/.test(cells[i+1]));
  // The official results table has its own layout. A scheduled row may also carry a score.
  const datedResult = cells.length >= 11 && divider === 5 && data.day(cells[0]) && cells[1] && cells[10] ?
    {date:cells[0], home:cells[1], away:cells[10], homeAlias:cells[2], awayAlias:cells[9]} : {};
  if (divider < 0) return {...datedResult, ...schedule};
  return {...datedResult, ...schedule, hs:cells[divider-1], as:cells[divider+1],
    periods:cells.find(value => /^\(\d+:\d+(?:\s*,\s*\d+:\d+){2,4}\)$/.test(value)),
    finish:/^(OT|SO|PS|GWS|n\.\s*V\.|n\.\s*P\.)$/i.test(cells[divider+2] ?? '') ? cells[divider+2] : ''};
}

export function legacyFixtures(result, source, previous = [], resultMode = false, stats = {}) {
  if (!Array.isArray(result?.games) || result.games.length > 2500) return null;
  const division = new URL(source.url).searchParams.get('divisionId');
  if (division && result.divisionId && String(result.divisionId)!==division) return null;
  const byId = new Map(previous.map(game => [game.id, game]));
  const games = new Map();
  const conflicts = new Set();
  let rejected = 0, duplicates = 0;
  for (const input of result.games) {
    const game = normalize(input);
    if (!game) { rejected++; continue; }
    if (conflicts.has(game.key)) { rejected++; continue; }
    const existing = games.get(game.key);
    if (!existing) games.set(game.key,game);
    else {
      duplicates++;
      if (['date','home','away','hs','as'].some(key => existing[key] !== game[key]) ||
          ['time','number','periods','overtime','shootout'].some(k=>existing[k] && game[k] && existing[k]!==game[k])) {
        // Never allow array order to select one of two contradictory reports.
        conflicts.add(game.key);
        games.delete(game.key);
        rejected+=2;
      }
      else if (game.periods.length > existing.periods.length) games.set(game.key,game);
    }
  }
  stats.rejected = rejected;
  stats.duplicates = duplicates;
  return result.games.length && !games.size ? null : [...games.values()];

  function normalize(input) {
    if (!input || typeof input !== 'object') return null;
    const match = identity(input, source);
    if (!match) return null;
    const old = byId.get(match.id);
    const cells = Array.isArray(input.cells) ? input.cells.slice(0,40).map(cellText) : [];
    const scheduled = scheduleColumns(cells);
    const columns = resultMode ? resultColumns(cells, scheduled) : scheduled;
    const date = data.day(input.date) || data.day(String(input.date ?? '').trim().match(/(?:^|\s)(\d{1,2}\.\d{1,2}\.\d{4})$/)?.[1]) || data.day(columns.date) || old?.date;
    const time = timeOf(input.time) || timeOf(columns.time) || old?.time;
    const goals = /^\s*(\d{1,3})\s*[:–-]\s*(\d{1,3})\s*$/.exec(String(input.score ?? input.result ?? ''));
    const hs = input.hs ?? input.homeScore ?? goals?.[1] ?? columns.hs;
    const as = input.as ?? input.awayScore ?? goals?.[2] ?? columns.as;
    const periods = input.periods || columns.periods;
    const finish = input.finish || input.finishCode || columns.finish;
    const rawStatus = String(input.status ?? input.gameStatus ?? '').trim();
    const confirmedScore = /^\d{1,3}$/.test(hs) && /^\d{1,3}$/.test(as);
    const status = resultMode && confirmedScore && /^(?:Ergebnis(?:se)?|Spielplan)?$/i.test(rawStatus) ? 'Beendet' :
      officialStatuses[rawStatus.toLowerCase()] ?? rawStatus;
    // Do not carry third-period scores or shootouts over to a corrected final.
    const changed=old && confirmedScore && (old.hs!==Number(hs)||old.as!==Number(as));
    const venue = input.venue || input.location || columns.venue || old?.venue;
    return data.row({...old, ...input, ...match, date, time, hs, as, status, home:input.home || columns.home || old?.home,
      away:input.away || columns.away || old?.away,
      homeAliases:[...new Set([...(Array.isArray(input.homeAliases) ? input.homeAliases : old?.homeAliases ?? []), input.homeShort, columns.homeAlias].filter(Boolean))],
      awayAliases:[...new Set([...(Array.isArray(input.awayAliases) ? input.awayAliases : old?.awayAliases ?? []), input.awayShort, columns.awayAlias].filter(Boolean))],
      periods:periods || (!changed && old?.periods) || '', finish:finish || (!changed && old?.finish) || '',
      overtime:input.overtime || (!changed && old?.overtime) || '', shootout:input.shootout || (!changed && old?.shootout) || '',
      complete:input.complete===true || Boolean(!changed && old?.complete),
      report:match.report || old?.report, scheduleSource:source.url, number:input.number ?? input.gameNumber ?? old?.number,
      league:source.league, org:source.org, age:source.age || input.age || old?.age, division:source.division || input.division || old?.division,
      phase:input.phase || source.phase || old?.phase, venue, city:input.city || old?.city || venue?.split(' - ')[1] && venue.split(' - ')[0]});
  }
}

export function mergeLegacyGames(previous, incoming) {
  const games = new Map(previous.map(game => [game.key, game]));
  for (const row of incoming) {
    const old = games.get(row.key);
    if (!old) { games.set(row.key, row); continue; }
    const finished = old.status === 'Beendet' && (row.status !== 'Beendet' || row.hs==null || row.as==null);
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
