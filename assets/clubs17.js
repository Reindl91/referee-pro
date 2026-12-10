globalThis.RefProClubs = (() => {
  const clean = value => String(value ?? '').trim();
  const norm = value => clean(value).toLowerCase().replace(/ß/g, 'ss').normalize('NFD')
    .replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const ageOf = value => /\bu\s?(7|9|11|13|15|17|20|23)\b/i.exec(norm(value))?.[1] || '';
  const withoutAge = value => norm(value).replace(/\b(?:u\s?(?:7|9|11|13|15|17|20|23)|nachwuchs|junioren|frauen|damen)\b/g, ' ')
    .replace(/\b(?:i|ii|iii|iv|1b|2b)\s*$/, '').replace(/\s+e\s*v\s*$/, '').replace(/ +/g, ' ').trim();
  const dialect = value => value.replace(/ae/g, 'a').replace(/oe/g, 'o').replace(/ue/g, 'u');
  const inferDivision = value => norm(value).replace(/\bu (\d+)\b/g, 'u$1');
  const groupScore = (league, declared) => {
    const left = inferDivision(league), right = inferDivision(declared);
    if (!left || !right) return 0;
    if (left === right) return 3;
    if ((' ' + left + ' ').includes(' ' + right + ' ') || (' ' + right + ' ').includes(' ' + left + ' ')) return 2;
    const context = globalThis.RefProFees?.classification(league), candidate = globalThis.RefProFees?.classification(declared);
    return context && candidate?.competition === context.competition ? 1 : 0;
  };
  const list = content => content?.clubs ?? globalThis.RefProCatalog?.clubs ?? RefProClubSeed;
  function withDefaults(content) {
    const bundle = globalThis.RefProCatalog;
    if (!bundle || content.clubEdition17 === bundle.edition) return content;
    const combined = new Map(bundle.clubs.map(club => [club.id, club]));
    for (const local of content.clubs ?? []) {
      const current = combined.get(local.id);
      if (!current) combined.set(local.id, local);
      else combined.set(local.id, {...current, ...local,
        aliases: [...new Set([...current.aliases, ...local.aliases])],
        leagues: [...new Set([...current.leagues, ...local.leagues])],
        officialTeams:[...new Map([...(current.officialTeams ?? []), ...(local.officialTeams ?? [])]
          .map(team => [[team.source,team.name,team.alias,team.season].join('\0'),team])).values()]});
    }
    const venues = (content.venues ?? []).map(row => {
      const baseline = bundle.arenas.find(entry => entry.id === row.id || !row.id && norm(row.address) && norm(entry.address) === norm(row.address));
      const aliases = Array.isArray(row.aliases) ? row.aliases : String(row.aliases || '').split(',').map(clean).filter(Boolean);
      return baseline ? {...baseline, ...row, aliases: [...new Set([...(baseline.aliases ?? []), ...aliases])]} : row;
    });
    for (const arena of bundle.arenas) if (!venues.some(row => row.id === arena.id)) venues.push(arena);
    return {...content, clubs: [...combined.values()], venues, clubEdition17: bundle.edition};
  }
  const byContent = new WeakMap();
  const noVenues = [];

  function index(content) {
    const rows = list(content);
    if (byContent.has(rows)) return byContent.get(rows);
    const aliases = new Map(), folded = new Map(), ids = new Map();
    for (const club of rows) {
      ids.set(club.id, club);
      const excluded = new Set((club.excludedAliases ?? []).flatMap(value => [norm(value), dialect(withoutAge(value))]));
      for (const name of [club.name, ...club.aliases, ...(club.officialTeams ?? []).flatMap(team => [team.name, team.alias])]) {
        const key = norm(name);
        if (!key || excluded.has(key) || excluded.has(dialect(withoutAge(name)))) continue;
        if (!aliases.has(key)) aliases.set(key, new Set());
        aliases.get(key).add(club);
        const variant = dialect(withoutAge(name));
        if (variant) {
          if (!folded.has(variant)) folded.set(variant, new Set());
          folded.get(variant).add(club);
        }
      }
    }
    const result = {aliases, folded, ids};
    byContent.set(rows, result);
    return result;
  }

  function resolve(name, league, content) {
    const {aliases, folded} = index(content);
    const matches = [...(aliases.get(norm(name)) ?? aliases.get(withoutAge(name)) ?? folded.get(dialect(withoutAge(name))) ?? [])];
    if (matches.length <= 1) return matches[0] ?? null;
    if (!clean(league)) return null;
    const score = club => Math.max(0, ...club.leagues.map(value => groupScore(league, value)),
      ...(club.officialTeams ?? []).filter(team => [team.name, team.alias].some(value => norm(value) === norm(name)))
        .map(team => groupScore(league, team.league) + (groupScore(league, team.league) ? 2 : 0)));
    const best = Math.max(...matches.map(score));
    const byLeague = matches.filter(club => best && score(club) === best);
    return byLeague.length === 1 ? byLeague[0] : null;
  }

  function squadSources(name, season, content) {
    const club = resolve(name, '', content);
    const age = ageOf(name);
    const women = /\b(frauen|damen)\b/.test(norm(name));
    return [...new Set((club?.officialTeams ?? []).filter(team => (!season || !team.season || team.season === season) &&
      (!age || age === (ageOf(team.league) || (norm(team.league).includes('dnl') ? '20' : ''))) &&
      (!women || /\b(frauen|damen|dfel)\b/.test(norm(team.league)))).map(team => team.source))];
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
    game = RefProAddress.normalizeCalendarVenue(game,venues);
    const identified = associate(game, content);
    const supplied = RefProAddress.fromGame(game);
    if (supplied.postalCode && RefProAddress.routeReady(supplied)) {
      if (!game.address17 && !game.address) Object.assign(identified, {address17:supplied, address:RefProAddress.format(supplied), city:supplied.city});
      const matching = RefProAddress.matchVenue(game, venues);
      if (matching?.id) return {...identified, arenaId17: matching.id};
      delete identified.arenaId17;
      return identified;
    }
    const club = index(content).ids.get(identified.homeClub17);
    const linked = club?.arenaIds?.length ? venues.filter(row => club.arenaIds.includes(row.id)) : [];
    const given = Boolean(clean(game.calendarLocation) || clean(game.venue) || clean(game.city));
    if (given) {
      // An explicit venue name, city or address is evidence even for an away or neutral game.
      const linkedMatch = linked.length && RefProAddress.matchVenue(game, linked, false);
      if (linkedMatch) return identifiedVenue(identified, venues, linkedMatch);
      const explicit = RefProAddress.matchVenue(game, venues, false);
      if (explicit) return identifiedVenue(identified, venues, explicit);
      return RefProAddress.importedVenue(identified, noVenues);
    }
    if (linked.length === 1 && club.arenaIds.length === 1) {
      const entry = RefProAddress.venueEntry(linked[0]);
      return identifiedVenue(identified, venues, entry);
    }
    if (club?.arenaIds?.length || !club?.arena) return identified;
    if (club.address) {
      const address17 = RefProAddress.parse(club.address);
      if (RefProAddress.routeReady(address17)) return {...identified, venue: club.arena, address17,
        address: RefProAddress.format(address17), city: address17.city};
    }
    return RefProAddress.importedVenue({...identified, venue: club.arena}, venues);
  }

  function identifiedVenue(game, venues, entry) {
    const fields = {...game, ...(entry.id ? {arenaId17:entry.id} : {}), venue:game.venue || entry.name};
    return RefProAddress.importedVenue(fields, venues, entry);
  }

  const maxLogoBytes = 500_000;
  const debLogoViews = new Set(['home', 'games', 'game-details', 'import', 'statistics']);

  function safeLogo(value) {
    if (typeof value !== 'string' || value.length > Math.ceil(maxLogoBytes / 3) * 4 + 30) return '';
    const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
    if (!match) return '';
    const encoded = match[2];
    const bytes = encoded.length * 3 / 4 - (encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0);
    if (encoded.length % 4 || bytes > maxLogoBytes) return '';
    try {
      const head = atob(encoded.slice(0, 24));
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
        row.excludedAliases !== undefined && !isList(row.excludedAliases) ||
        (row.arenaIds !== undefined && (!isList(row.arenaIds) || row.arenaIds.some(id => !/^[a-z0-9][a-z0-9-]{0,62}$/.test(id)))) ||
        row.officialTeams !== undefined && (!Array.isArray(row.officialTeams) || row.officialTeams.length > 150 ||
          row.officialTeams.some(team => !team || ![team.name, team.league, team.source].every(value => isText(value) && value.trim()) ||
            team.alias != null && !isText(team.alias))) ||
        ['city', 'arena', 'address', 'statisticsName17', 'rights', 'source', 'logoSource', 'logoAsset'].some(key => row[key] != null && !isText(row[key])) ||
        row.logoGrant != null && !['', 'deb-platform'].includes(row.logoGrant) ||
        row.logoOriginal != null && typeof row.logoOriginal !== 'boolean' || row.logoDisabled != null && typeof row.logoDisabled !== 'boolean' ||
        row.logo && !safeLogo(row.logo) || row.logoApproved != null && typeof row.logoApproved !== 'boolean' ||
        row.logoApproved && (!row.logo && !row.logoAsset || !clean(row.rights))) return false;
      ids.add(row.id);
      return true;
    });
  }

  function logoSource(value) {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password && !url.port;
    } catch { return false; }
  }

  function validLogoApproval(club) {
    if (!clean(club?.rights) || !logoSource(club.logoSource)) return false;
    if (club.logoAsset) return club.logoGrant === 'deb-platform' && RefProLogoData.source(club.logoSource) && !!RefProLogoData.asset(club.logoAsset);
    if (!safeLogo(club.logo)) return false;
    if (club.logoGrant !== 'deb-platform') return true;
    const host = new URL(club.logoSource).hostname.replace(/^www\./, '');
    return club.logoOriginal === true && ['deb-online.de', 'deb-online.live'].includes(host);
  }

  function permittedLogo(club, content, view) {
    if (content?.clubLogosEnabled === false || club?.logoDisabled === true || club?.logoAsset || club?.logoApproved !== true || !validLogoApproval(club)) return '';
    if (club.logoGrant !== 'deb-platform' && content?.clubLogosEnabled !== true) return '';
    return club.logoGrant !== 'deb-platform' || debLogoViews.has(view) ? club.logo : '';
  }

  function gameClub(game, side, content) {
    const stored = game[side + 'Club17'];
    return stored && index(content).ids.get(stored) || resolve(game[side], game.officialLeague17 || game.league, content);
  }

  function badge(club, content, view) {
    const image = permittedLogo(club, content, view);
    const asset = !image && debLogoViews.has(view) ? globalThis.RefProLogoData?.approvedAsset(club?.id, content) : '';
    const placeholder = '<span class="rp17-club-placeholder" aria-hidden="true">◆</span>';
    const remote = asset ? ' data-logo-club="' + esc(club.id) + '" data-logo-asset="' + esc(asset) + '"' : '';
    return '<span class="rp17-club-badge" aria-hidden="true"' + remote + '>' + placeholder +
      (image ? '<img width="34" height="34" alt="" loading="lazy" decoding="async" src="' + esc(image) +
        '" onerror="this.remove()">' : '') + '</span>';
  }

  function title(game, content, view) {
    const team = (side, name) => '<span class="rp17-club-team">' + badge(gameClub(game, side, content), content, view) +
      '<span>' + esc(name) + '</span></span>';
    return team('home', game.home || game.away && 'Heimteam' || 'Spiel') + (game.away ?
      '<span class="rp17-club-vs" aria-hidden="true">–</span>' + team('away', game.away) : '');
  }

  function scoreboard(game, content, view) {
    const result = game.result15;
    if (!result || !Number.isInteger(result.hs) || !Number.isInteger(result.as)) return '';
    const team = side => '<span class="rp17-score-team">' + badge(gameClub(game, side, content), content, view) +
      '<span>' + esc(game[side] || (side === 'home' ? 'Heimteam' : 'Gastteam')) + '</span></span>';
    return '<div class="rp17-match-result">' + team('home') + '<div class="metric" aria-label="Ergebnis">' +
      result.hs + ' : ' + result.as + '</div>' + team('away') + '</div>';
  }

  const historical = game => Boolean(game.historyImport17 || game.excelId);
  const knownHome = game => clean(game.home) && !['bitte prufen','unbekannt'].includes(norm(game.home));
  const placeKey = value => dialect(norm(value).replace(/^\d{4,5}\s+/, ''));
  const statisticsName = club => club.statisticsName17 || club.name;

  function statisticsAge(game) {
    const meta = globalThis.RefProFees?.competitionFields(game) ?? {league:game.officialLeague17 || game.league,age:game.competitionAge17};
    for (const label of [meta.age,meta.league,game.tariff]) {
      const youth = ageOf(label);
      if (youth) return 'U' + youth;
      const text = norm(label);
      if (/\bdnl\b/.test(text)) return 'U20';
      if (/\b(?:dfel|frauen|damen)\b/.test(text)) return 'Frauen';
      if (/\b(?:oberliga|senioren|herren|del2)\b/.test(text)) return 'Senioren';
    }
    return '';
  }

  const venueLocations = new WeakMap();
  function venueIndex(venues) {
    if (!venueLocations.has(venues)) {
      venueLocations.set(venues,venues.map(row => {
        const hall = RefProAddress.venueEntry(row);
        const cities = [row.city,hall.address.city,...(Array.isArray(row.localityAliases17) ? row.localityAliases17 : [])]
          .map(placeKey).filter(Boolean);
        return {row,hall,cities,aliases:hall.aliases.map(placeKey).filter(alias=>!cities.includes(alias))};
      }));
    }
    return venueLocations.get(venues);
  }

  function competitionEvidence(game, club) {
    const fees = globalThis.RefProFees;
    const fields = fees?.competitionFields(game) ?? {league:game.league,age:game.competitionAge17};
    const wanted = fees?.context(game)?.competition;
    const age = statisticsAge(game);
    const org = fields.org || wanted?.split(' ')[0];
    const official = club.officialTeams ?? [];
    const inSeason = official.filter(team => game.season && team.season === game.season);
    const leagues = inSeason.length ? inSeason.map(team => team.league) : [...club.leagues,...official.map(team => team.league)];
    return Math.max(0,...leagues.map(league => {
      const knownOrg = /^(DEB|BEV)\b/i.exec(league)?.[1]?.toUpperCase();
      const knownAge = statisticsAge({league});
      const identified = fees?.classification(league)?.competition;
      if (org && knownOrg && clean(org).toUpperCase() !== knownOrg || age && knownAge && age !== knownAge) return 0;
      if (wanted && wanted === identified || norm(fields.league) && norm(fields.league) === norm(league)) {
        return inSeason.length ? 6 : 4;
      }
      if (wanted && !/^BEV U\d+$|^DEB U\d+$/.test(wanted)) return 0;
      return age && age === knownAge ? 2 : 0;
    }));
  }

  function venueClubs(game, content) {
    const venues = content?.venues ?? globalThis.RefProCatalog?.arenas ?? noVenues;
    const directory = venueIndex(venues);
    const address = RefProAddress.fromGame(game);
    const labels = [game.venue,game.city,game.calendarLocation,address.city].map(placeKey).filter(Boolean);
    let locations = directory.filter(entry=>entry.aliases.some(alias=>labels.includes(alias)));
    if (!locations.length && RefProAddress.fullAddress(address)) {
      const exactAddress = RefProAddress.matchVenue({...game,arenaId17:undefined},venues,false);
      locations = directory.filter(entry=>exactAddress?.id && entry.hall.id === exactAddress.id);
    }
    const namedHall = locations.length > 0;
    if (!namedHall) locations = directory.filter(entry=>entry.cities.some(city=>labels.includes(city)));
    const locality = new Set([...labels,...locations.flatMap(entry=>entry.cities)]);
    const matchesHall = club => locations.some(({hall})=>
      club.arenaIds?.includes(hall.id) || club.arena && hall.aliases.includes(norm(club.arena)));
    const clubs = list(content);
    const tenants = clubs.filter(matchesHall);
    if (namedHall && tenants.length) return tenants;
    return [...new Set([...tenants,...clubs.filter(club=>locality.has(placeKey(club.city)))])];
  }

  function statisticsHome(game, content) {
    const official = index(content).ids.get(game.homeClub17) ||
      resolve(game.deb16?.home,game.officialLeague17 || game.league,content) || gameClub(game,'home',content);
    if (official || clean(game.deb16?.home) || knownHome(game) || !historical(game)) return {club:official,candidates:[],editable:false};
    const candidates = venueClubs(game,content);
    if (Object.hasOwn(game,'statisticsHomeClub17')) {
      return {club:index(content).ids.get(game.statisticsHomeClub17),candidates,editable:true,manual:true};
    }
    const avoid = gameClub(game,'away',content)?.id;
    let inferred;
    if (candidates.length === 1 && candidates[0].id !== avoid) inferred = candidates[0];
    if (candidates.length > 1) {
      const ranked = candidates.map(club=>({club,score:competitionEvidence(game,club)}));
      const best = Math.max(...ranked.map(entry=>entry.score));
      const eligible = ranked.filter(entry=>best > 0 && entry.score === best);
      if (eligible.length === 1 && eligible[0].club.id !== avoid) inferred = eligible[0].club;
    }
    return {club:inferred,candidates,editable:true};
  }

  function statistics(games, content) {
    const records = new Map(), review = [];
    for (const game of games) {
      const home = statisticsHome(game,content);
      if (home.editable) review.push({game,...home});
      const seen = new Set();
      for (const [side, club] of [['home',home.club],['away',gameClub(game,'away',content)]]) {
        const name = game.deb16?.[side] || game[side];
        if (!club && (!clean(name) || ['bitte prufen','unbekannt'].includes(norm(name)))) continue;
        const key = club?.id ?? 'name:' + norm(name);
        if (seen.has(key)) continue;
        seen.add(key);
        if (!records.has(key)) records.set(key, {name:club ? statisticsName(club) : name, club, count:0});
        records.get(key).count++;
      }
    }
    const count = review.filter(row=>!row.club && !row.manual).length;
    return '<section class="card"><h2>Vereinsstatistik</h2>' + (records.size ?
      '<ul class="rp17-club-stat">' + [...records.values()].sort((a,b)=>b.count-a.count || a.name.localeCompare(b.name,'de'))
        .map(row=>'<li>' + badge(row.club,content,'statistics') + '<span>' + esc(row.name) + '</span><strong>' +
          row.count + '</strong></li>').join('') + '</ul>' : '<p class="muted">In dieser Auswahl sind keine Mannschaften erfasst.</p>') +
      (review.length ? '<details data-dismiss-menu><summary>Historische Heimvereine prüfen' + (count ? ' · ' + count + ' offen' : '') +
        '</summary>' + review.map(({game,club,manual})=>'<div class="row spread"><span>' + esc([
          date(game.date),game.venue || game.city || 'Spielort offen',club ? statisticsName(club) : 'Heimverein offen',
          manual ? 'Manuell' : club ? 'Aus dem Spielort' : ''].filter(Boolean).join(' · ')) +
          '</span><button class="secondary" onclick="RefProClubs.editStatisticsHome(' + esc(JSON.stringify(game.id)) +
          ')">Zuordnung ändern</button></div>').join('') + '</details>' : '') + '</section>';
  }

  function editStatisticsHome(gameId) {
    const game = db.games.find(row=>row.id === gameId);
    if (!game) return;
    const current = statisticsHome(game,central15);
    if (!current.editable) return;
    const catalog = list(central15);
    const suggested = new Set(current.candidates.map(club=>club.id));
    const option = club=>'<option value="' + esc(club.id) + '"' +
      (game.statisticsHomeClub17 === club.id ? ' selected' : '') + '>' + esc(statisticsName(club)) + '</option>';
    const sorted = rows=>rows.slice().sort((a,b)=>statisticsName(a).localeCompare(statisticsName(b),'de'));
    show('<h2>Heimverein für die Statistik</h2><p>' + esc([date(game.date),game.venue || game.city,game.league].filter(Boolean).join(' · ')) +
      '</p><form onsubmit="RefProClubs.saveStatisticsHome(event,' + esc(JSON.stringify(gameId)) +
      ')"><label>Heimverein<select name="statisticsHome" aria-label="Heimverein"><option value="">Automatisch aus dem Spielort</option>' +
      '<option value="none"' + (game.statisticsHomeClub17 === null ? ' selected' : '') + '>Keine Zuordnung</option>' +
      (suggested.size ? '<optgroup label="Vereine am Spielort">' + sorted(current.candidates).map(option).join('') + '</optgroup>' : '') +
      '<optgroup label="Übrige Vereine">' + sorted(catalog.filter(club=>!suggested.has(club.id))).map(option).join('') +
      '</optgroup></select></label><div class="row"><button>Speichern</button>' +
      '<button class="secondary" type="button" onclick="RP17Dialog.dismiss()">Abbrechen</button></div></form>');
  }

  function saveStatisticsHome(event, gameId) {
    event.preventDefault();
    const game = db.games.find(row=>row.id === gameId);
    if (!game || !statisticsHome(game,central15).editable) return;
    const selection = event.currentTarget.elements.statisticsHome.value;
    if (selection && selection !== 'none' && !index(central15).ids.has(selection)) return;
    const hadSelection = Object.hasOwn(game,'statisticsHomeClub17');
    const previous = game.statisticsHomeClub17;
    if (!selection) delete game.statisticsHomeClub17;
    else game.statisticsHomeClub17 = selection === 'none' ? null : selection;
    if (!save()) {
      if (hadSelection) game.statisticsHomeClub17 = previous;
      else delete game.statisticsHomeClub17;
      return;
    }
    closeModal();
    render();
  }

  return {list, norm, resolve, ageOf, squadSources, associate, importVenue, maxLogoBytes, safeLogo, validLogoApproval, validate, permittedLogo, title, scoreboard, statistics, statisticsHome, statisticsAge, editStatisticsHome, saveStatisticsHome, withDefaults};
})();
