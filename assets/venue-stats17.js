globalThis.RefProVenueStats = (() => {
  const {gameFinance,round} = RefProData;
  const compareDate = (a,b) => a.date.localeCompare(b.date) || (a.time || '').localeCompare(b.time || '');
  const ageOf = game => game.competitionAge17 || game.deb16?.age || '';
  const orgOf = game => game.association || game.deb16?.org || '';
  const roleOf = game => RefProFees.roleFrom(game.role) || game.role || '';
  const classOf = game => RefProFees.context(game)?.competition || game.league || '';

  function calculate(games, venues, rate, filters = {}) {
    const groups = new Map(), seasons = new Map();
    const dated = games.filter(game => game.date && (!filters.season || filters.season === game.season) &&
      (!filters.year || game.date.startsWith(filters.year + '-')) && (!filters.from || game.date >= filters.from) && (!filters.to || game.date <= filters.to) &&
      (!filters.org || orgOf(game) === filters.org) && (!filters.league || classOf(game) === filters.league) &&
      (!filters.age || ageOf(game) === filters.age) && (!filters.role || roleOf(game) === filters.role)).sort(compareDate);
    let km = 0, known = 0, nearest, farthest, missingVenue = 0;
    for (const game of dated) {
      const venue = RP17Trips.identify(game, venues);
      const row = gameFinance(game,rate);
      if (!seasons.has(game.season)) seasons.set(game.season,{km:0,known:0});
      if (row.km !== null) {
        const season = seasons.get(game.season), name = venue?.name || 'Spielort offen';
        season.km += row.km;
        season.known++;
        km += row.km;
        known++;
        if (!nearest || row.km < nearest.km) nearest = {name,km:row.km};
        if (!farthest || row.km > farthest.km) farthest = {name,km:row.km};
      }
      if (!venue) { missingVenue++; continue; }
      const key = venue.arenaId || venue.id;
      if (!groups.has(key)) groups.set(key,{name:venue.name, games:[], km:0, known:0, gross:0, travel:0, net:0, missing:0});
      const group = groups.get(key);
      group.games.push(game);
      group.gross += row.gross ?? 0;
      group.travel += row.travel ?? 0;
      group.net += row.net ?? 0;
      if (row.net == null) group.missing++;
      if (row.km !== null) { group.km += row.km; group.known++; }
    }
    return {groups:[...groups.values()].sort((a,b) => b.games.length-a.games.length || a.name.localeCompare(b.name,'de')),
      seasons:[...seasons].sort((a,b) => String(b[0]).localeCompare(String(a[0]))), average:known ? round(km/known) : null, nearest, farthest, missingVenue};
  }

  if (typeof document === 'undefined') return {calculate};
  const filters = {};
  const number = value => value == null ? '—' : Number(value).toLocaleString('de-DE',{maximumFractionDigits:2});
  function panel() {
    const games = RefProStatistics.visibleGames(db.games.filter(game => state12(game) === 'done' && active14(game)));
    const metrics = calculate(games,central15?.venues ?? [],db.profile.cost,filters);
    const filter = (key,label,values) => '<label>' + label + '<select oninput="RefProVenueStats.set(\'' + key + '\',this.value)">' +
      '<option value="">Alle</option>' + [...new Set(values.filter(Boolean))].sort(key === 'league' ? RefProFees.compareClasses : undefined).map(value =>
        '<option value="' + esc(value) + '"' + (value === filters[key] ? ' selected' : '') + '>' + esc(value) + '</option>').join('') + '</select></label>';
    const length = item => item ? number(item.km) + ' km · ' + item.name : '—';
    return '<section class="card rp17-venue-stats"><h2>Spielorte</h2><details' + (Object.values(filters).some(Boolean) ? ' open' : '') +
      '><summary>Filter</summary><div class="rp17-fields">' +
      filter('season','Saison',games.map(game=>game.season)) + filter('year','Kalenderjahr',games.map(game=>game.date?.slice(0,4))) +
      ['from','to'].map((key,i) => field(i ? 'Bis' : 'Von','venue_' + key,filters[key],'date',
        'onchange="RefProVenueStats.set(\'' + key + '\',this.value)"')).join('') +
      filter('org','Verband',games.map(orgOf)) + filter('league','Spielklasse',games.map(classOf)) +
      filter('age','Altersklasse',games.map(ageOf)) + filter('role','Funktion',games.map(roleOf)) + '</div></details><div class="grid rp17-kpis">' +
      metric('Besuchte Eishallen',metrics.groups.length) + metric('Ø Kilometer je erfasstem Einsatz',metrics.average == null ? '—' : number(metrics.average) + ' km') +
      metric('Weitester Einsatz',esc(length(metrics.farthest))) + metric('Kürzester Einsatz',esc(length(metrics.nearest))) + '</div>' +
      (metrics.missingVenue ? '<p class="muted">' + metrics.missingVenue + ' Einsätze ohne zuordenbare Eishalle.</p>' : '') +
      (metrics.seasons.length ? '<h3>Gesamtkilometer je Saison</h3><ul>' + metrics.seasons.map(([key,row]) => '<li>' + esc(key || 'Saison offen') +
        ' · ' + (row.known ? number(row.km) + ' km' : 'Kilometer offen') + '</li>').join('') + '</ul>' : '') +
      (metrics.groups.length ? '<h3>Häufigste Spielorte</h3>' + metrics.groups.map(group => '<details><summary>' + esc(group.name) +
        ' · ' + group.games.length + (group.games.length === 1 ? ' Einsatz' : ' Einsätze') + '</summary><p>' +
        'Erster Besuch ' + date(group.games[0].date) + ' · zuletzt ' + date(group.games.at(-1).date) + '</p><p>' +
        (group.known ? number(group.km) + ' km · ' : '') + 'Honorar ' + money(group.gross) +
        ' · Fahrtkosten ' + money(group.travel) + ' · kalkulatorischer Überschuss ' + money(group.net) +
        (group.missing ? ' · Teilsummen bei fehlenden Angaben' : '') + '</p><ul>' + group.games.map(game =>
        '<li><button class="secondary" onclick="RP17Features.gameDetails(' + esc(JSON.stringify(game.id)) + ')">' +
        date(game.date) + ' · ' + esc([game.home,game.away].filter(Boolean).join(' – ')) + '</button></li>').join('') + '</ul></details>').join('') :
        '<p class="muted">In dieser Auswahl sind keine Spielorte erfasst.</p>') + '</section>';
  }
  function set(key,value) {
    filters[key] = value;
    const node = document.querySelector('.rp17-venue-stats');
    if (node) node.outerHTML = panel();
  }
  return {calculate,panel,set};
})();
