import '../assets/schedule-data17.js';

const data = globalThis.RefProScheduleData;

export function legacyPlan(value, target) {
  try {
    const config = JSON.parse(value);
    if (!Array.isArray(config.sources) || !config.sources.length || config.sources.length > 30) return null;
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

export function legacyFixtures(result, source) {
  if (!Array.isArray(result?.games) || !result.games.length || result.games.length > 2500) return null;
  const games = result.games.map(input => {
    if (!input || typeof input !== 'object') return null;
    const report = data.url(input.report || input.source, 'report');
    const id = input.id || (report ? new URL(report).searchParams.get('gameId') : '');
    const date = data.day(input.date) || data.day(String(input.date ?? '').trim().match(/(?:^|\s)(\d{1,2}\.\d{1,2}\.\d{4})$/)?.[1]);
    const time = String(input.time ?? '').trim().match(/^(\d{1,2}:\d{2})(?::\d{2})?(?:\s*Uhr)?$/i)?.[1]?.padStart(5, '0');
    return data.row({...input, id, date, time, report, scheduleSource:source.url,
      league:source.league, org:source.org, age:source.age || input.age, division:source.division || input.division,
      phase:source.phase || input.phase, venue:input.venue || input.location});
  });
  return games.every(Boolean) && new Set(games.map(game => game.key)).size === games.length ? games : null;
}
