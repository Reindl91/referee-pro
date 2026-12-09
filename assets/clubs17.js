globalThis.RefProClubs = (() => {
  const clean = value => String(value ?? '').trim();
  const norm = value => clean(value).toLowerCase().replace(/ß/g, 'ss').normalize('NFD')
    .replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const withoutAge = value => norm(value).replace(/\b(?:u\s?(?:7|9|11|13|15|17|20|23)|nachwuchs)\b/g, ' ')
    .replace(/\b(?:ii|iii|iv|1b|2b)\s*$/, '').replace(/ +/g, ' ').trim();
  const inferDivision = value => norm(value).replace(/\boberliga\s+(?:nord|sud)\b/g, 'oberliga')
    .replace(/\b(?:dnl|u 20)\b/g, 'u20').replace(/\bu 17\b/g, 'u17');
  const list = content => content?.clubs ?? RefProClubSeed;
  const byContent = new WeakMap();
  const noVenues = [];

  function index(content) {
    const rows = list(content);
    if (byContent.has(rows)) return byContent.get(rows);
    const aliases = new Map(), ids = new Map();
    for (const club of rows) {
      ids.set(club.id, club);
      for (const name of [club.name, ...club.aliases]) {
        const key = norm(name);
        if (!key) continue;
        if (!aliases.has(key)) aliases.set(key, new Set());
        aliases.get(key).add(club);
      }
    }
    const result = {aliases, ids};
    byContent.set(rows, result);
    return result;
  }

  function resolve(name, league, content) {
    const aliases = index(content).aliases;
    const matches = [...(aliases.get(norm(name)) ?? aliases.get(withoutAge(name)) ?? [])];
    if (matches.length <= 1) return matches[0] ?? null;
    const context = inferDivision(league);
    if (!context) return null;
    const byLeague = matches.filter(club => club.leagues.some(value => {
      const division = inferDivision(value);
      return division && (' ' + context + ' ').includes(' ' + division + ' ');
    }));
    return byLeague.length === 1 ? byLeague[0] : null;
  }

  function associate(game, content) {
    const home = resolve(game.home, game.league, content);
    const away = resolve(game.away, game.league, content);
    const updated = {...game};
    if (home) updated.homeClub17 = home.id;
    else delete updated.homeClub17;
    if (away) updated.awayClub17 = away.id;
    else delete updated.awayClub17;
    return updated;
  }

  function importVenue(game, content) {
    const venues = content?.venues ?? noVenues;
    const recognised = RefProAddress.importedVenue(associate(game, content), venues);
    if (recognised.address || clean(recognised.venue) || clean(recognised.calendarLocation)) return recognised;
    const club = index(content).ids.get(recognised.homeClub17);
    if (!club || !club.arena) return recognised;
    if (club.address) {
      const address17 = RefProAddress.parse(club.address);
      if (RefProAddress.routeReady(address17)) return {...recognised, venue: club.arena, address17,
        address: RefProAddress.format(address17), city: address17.city};
    }
    return RefProAddress.importedVenue({...recognised, venue: club.arena}, venues);
  }

  function safeLogo(value) {
    if (typeof value !== 'string' || value.length > 33_000) return '';
    const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
    if (!match) return '';
    try {
      const head = atob(match[2].slice(0, 24));
      if (match[1] === 'png' && head.startsWith('\x89PNG\r\n\x1a\n') ||
          match[1] === 'jpeg' && head.startsWith('\xff\xd8\xff') ||
          match[1] === 'webp' && head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') return value;
    } catch {}
    return '';
  }

  function validate(content) {
    if (content.clubLogosEnabled != null && typeof content.clubLogosEnabled !== 'boolean') return false;
    if (!Object.hasOwn(content, 'clubs')) return true;
    const rows = content.clubs;
    if (!Array.isArray(rows) || rows.length > 2500) return false;
    const ids = new Set();
    const isText = value => typeof value === 'string' && value.length <= 380;
    const isList = value => Array.isArray(value) && value.length <= 80 && value.every(item => isText(item) && item.trim());
    return rows.every(row => {
      if (!row || typeof row.id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(row.id) || ids.has(row.id) ||
        !isText(row.name) || !row.name.trim() || !isList(row.aliases) || !isList(row.leagues) ||
        ['city', 'arena', 'address', 'rights', 'source'].some(key => row[key] != null && !isText(row[key])) ||
        row.logo && !safeLogo(row.logo) || row.logoApproved != null && typeof row.logoApproved !== 'boolean' ||
        row.logoApproved && (!row.logo || !clean(row.rights))) return false;
      ids.add(row.id);
      return true;
    });
  }

  function permittedLogo(club, content) {
    return content?.clubLogosEnabled === true && club?.logoApproved === true && clean(club.rights) ?
      safeLogo(club.logo) : '';
  }

  function badge(club, content) {
    const image = permittedLogo(club, content);
    const placeholder = '<span class="rp17-club-placeholder" aria-hidden="true">◆</span>';
    return '<span class="rp17-club-badge" aria-hidden="true">' + placeholder +
      (image ? '<img width="34" height="34" alt="" loading="lazy" decoding="async" src="' + esc(image) +
        '" onerror="this.remove()">' : '') + '</span>';
  }

  function title(game, content) {
    const team = name => '<span class="rp17-club-team">' + badge(resolve(name, game.league, content), content) +
      '<span>' + esc(name) + '</span></span>';
    return team(game.home || game.away && 'Heimteam' || 'Spiel') + (game.away ?
      '<span class="rp17-club-vs" aria-hidden="true">–</span>' + team(game.away) : '');
  }

  function statistics(games, content) {
    const records = new Map();
    for (const game of games) {
      const seen = new Set();
      for (const name of [game.home, game.away]) {
        if (!clean(name) || norm(name) === 'bitte prufen') continue;
        const club = resolve(name, game.league, content);
        const key = club?.id ?? 'name:' + norm(name);
        if (seen.has(key)) continue;
        seen.add(key);
        if (!records.has(key)) records.set(key, {name: club?.name ?? name, club, count: 0});
        records.get(key).count++;
      }
    }
    return '<section class="card"><h2>Vereinsstatistik</h2>' + (records.size ?
      '<ul class="rp17-club-stat">' + [...records.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'de'))
        .map(row => '<li>' + badge(row.club, content) + '<span>' + esc(row.name) + '</span><strong>' +
          row.count + '</strong></li>').join('') + '</ul>' : '<p class="muted">In dieser Auswahl sind keine Mannschaften erfasst.</p>') + '</section>';
  }

  return {list, norm, resolve, associate, importVenue, safeLogo, validate, permittedLogo, badge, title, statistics};
})();
