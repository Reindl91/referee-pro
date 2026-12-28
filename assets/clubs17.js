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

  function canonicalClubs(rows) {
    const source = new Map(rows.map(row=>[row.id,row]));
    const targets = new Map();
    for (const row of rows) {
      let target = row;
      const seen = new Set([row.id]);
      while (target?.mergedInto17) {
        const id = target.mergedInto17;
        if (seen.has(id)) { target=null; break; }
        seen.add(id);
        target=source.get(id);
      }
      if (!target) return null;
      targets.set(row.id,target);
    }
    return targets;
  }

  const selectable = content=>list(content).filter(club=>!club.mergedInto17);

  function index(content) {
    const rows = list(content);
    if (byContent.has(rows)) return byContent.get(rows);
    const aliases = new Map(), folded = new Map(), ids = canonicalClubs(rows) ?? new Map(rows.map(row=>[row.id,row]));
    for (const club of rows) {
      const canonical = ids.get(club.id);
      const excluded = new Set((club.excludedAliases ?? []).flatMap(value => [norm(value), dialect(withoutAge(value))]));
      for (const name of [club.name, ...club.aliases, ...(club.officialTeams ?? []).flatMap(team => [team.name, team.alias])]) {
        const key = norm(name);
        if (!key || excluded.has(key) || excluded.has(dialect(withoutAge(name)))) continue;
        if (!aliases.has(key)) aliases.set(key, new Set());
        aliases.get(key).add(canonical);
        const variant = dialect(withoutAge(name));
        if (variant) {
          if (!folded.has(variant)) folded.set(variant, new Set());
          folded.get(variant).add(canonical);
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
        row.mergedInto17 !== undefined && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(row.mergedInto17) ||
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
    }) && Boolean(canonicalClubs(rows));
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
    if (globalThis.RefProConfig?.clubLogos === false || content?.clubLogosEnabled === false || club?.logoDisabled === true || club?.logoAsset || club?.logoApproved !== true || !validLogoApproval(club)) return '';
    if (club.logoGrant !== 'deb-platform' && content?.clubLogosEnabled !== true) return '';
    return club.logoGrant !== 'deb-platform' || debLogoViews.has(view) ? club.logo : '';
  }

  function gameClub(game, side, content) {
    if (globalThis.RefProFees?.isDel2(game)) return resolve(game[side], 'DEL2', content);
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
    for (const label of [meta.age,meta.league]) {
      const youth = ageOf(label);
      if (youth) return 'U' + youth;
      const text = norm(label);
      if (/\bdnl(?:[123])?\b/.test(text)) return 'U20';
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
    const wanted = fees?.context({...game,notes:'',calendarDescription17:''})?.competition;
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
    const clubs = selectable(content);
    const tenants = clubs.filter(matchesHall);
    if (namedHall && tenants.length) return tenants;
    return [...new Set([...tenants,...clubs.filter(club=>locality.has(placeKey(club.city)))])];
  }

  function statisticsTeam(game, side, content) {
    const del2 = globalThis.RefProFees?.isDel2(game);
    const name = clean(game[side]), officialName = del2 ? '' : clean(game.deb16?.[side]);
    const league = game.officialLeague17 || game.league;
    const valid = gameClub(game,side,content);
    const official = !del2 && (resolve(officialName,league,content) || index(content).ids.get(game[side + 'Club17']) ||
      (game.officialId15 ? valid : null));
    if (official) return {club:official,candidates:[],editable:false};
    const field = side === 'home' ? 'statisticsHomeClub17' : 'statisticsAwayClub17';
    if (Object.hasOwn(game,field)) {
      return {club:index(content).ids.get(game[field]),candidates:[],editable:true,manual:true};
    }
    if (valid) return {club:valid,candidates:[],editable:false};
    if (side === 'away' || !historical(game) || officialName) return {candidates:[],editable:Boolean(name || officialName)};
    let candidates = venueClubs(game,content);
    if (!candidates.length && knownHome(game)) candidates = venueClubs({city:name},content);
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

  const statisticsHome = (game,content) => statisticsTeam(game,'home',content);

  function statisticsCompetition(game) {
    if (RefProFees.isDel2(game)) return {org:'DEL2',keys:['DEL2'],label:'DEL2'};
    const fields = RefProFees.competitionFields(game);
    const text = norm([fields.league,fields.division,fields.age].filter(Boolean).join(' '));
    const dnl = /\bdnl\s*(?:(?:div(?:ision)?\s*)?([123]|iii|ii|i)\b)?/.exec(text);
    const youth = /\bu\s*17\b/.test(text);
    const official = RefProFees.context({...game,notes:'',calendarDescription17:''})?.competition;
    const org = /^(DEB|BEV)$/.exec(clean(fields.org).toUpperCase())?.[0] ||
      /^(DEB|BEV) /.exec(official || '')?.[1] ||
      /\b(deb|bev)\b/.exec(text)?.[1]?.toUpperCase() || (dnl || /\b(?:oberliga|dfel)\b/.test(text) ? 'DEB' : '');
    if (org === 'BEV') {
      const level = /\b(bayernliga|landesliga|bezirksliga)\b/.exec(text)?.[1];
      const family = level ? level[0].toUpperCase() + level.slice(1) : '';
      const named = official?.replace(/^BEV /,'') || [statisticsAge(game),family].filter(Boolean).join(' ');
      const detail = named && named !== family ? 'BEV ' + named : '';
      return {org, keys:['BEV gesamt',family,detail].filter(Boolean), label:detail || family || 'BEV'};
    }
    if (org === 'DEB') {
      if (/\boberliga\b/.test(text)) {
        const region = /\b(nord|sud)\b/.exec(text)?.[1];
        const detail = region && 'Oberliga ' + (region === 'nord' ? 'Nord' : 'Süd');
        return {org,keys:['Oberliga gesamt',detail].filter(Boolean),label:detail || 'Oberliga'};
      }
      if (dnl || youth) {
        const group = dnl ? 'DNL' : 'U17';
        const raw = dnl?.[1] || /\bdiv(?:ision)?\s*(iii|ii|i|[123])\b/.exec(text)?.[1];
        const division = official?.match(/Division (\d)$/)?.[1] || ({i:'1',ii:'2',iii:'3'}[raw] ?? raw);
        const detail = division && group + ' Division ' + division;
        return {org,keys:[group + ' gesamt',detail].filter(Boolean),label:detail || group};
      }
      const label = official?.replace(/^DEB /,'') || (/\bdfel\b/.test(text) ? 'DFEL' : '');
      return {org,keys:label ? [label] : [],label};
    }
    return {org:'',keys:[],label:''};
  }

  function statisticsData(games, content, filters = {}) {
    const rows = games.map(game=>({game, ...statisticsCompetition(game), age:statisticsAge(game)}));
    const seasonRows = rows.filter(row=>!filters.season || filters.season===row.game.season);
    const orgRows = seasonRows.filter(row=>!filters.org || filters.org===row.org);
    const competitionRows = orgRows.filter(row=>!filters.league || row.keys.includes(filters.league));
    const selected = competitionRows.filter(row=>!filters.age || filters.age===row.age);
    const records = new Map(), review = [];
    let counted = 0;
    for (const row of selected) {
      const sides = new Map();
      for (const side of ['home','away']) {
        const team = statisticsTeam(row.game,side,content);
        if (team.editable) review.push({game:row.game,side,...team});
        if (!team.club) continue;
        if (!sides.has(team.club.id)) sides.set(team.club.id,{club:team.club,home:false,away:false});
        sides.get(team.club.id)[side] = true;
      }
      if (sides.size) counted++;
      for (const [key, side] of sides) {
        if (!records.has(key)) records.set(key,{club:side.club,name:statisticsName(side.club),games:[],home:0,away:0});
        const entry = records.get(key);
        entry.games.push(row);
        entry.home += Number(side.home);
        entry.away += Number(side.away);
      }
    }
    const unique = values=>[...new Set(values.filter(Boolean))];
    const priority = ['DEL2','Oberliga gesamt','Oberliga Nord','Oberliga Süd','DNL gesamt','DNL Division 1','DNL Division 2',
      'DNL Division 3','U17 gesamt','U17 Division 1','U17 Division 2','DFEL','BEV gesamt','Bayernliga','Landesliga','Bezirksliga'];
    const rank = key=>priority.includes(key) ? priority.indexOf(key) : priority.length;
    return {rows:selected.length,counted,review,records:[...records.values()].sort((a,b)=>b.games.length-a.games.length || a.name.localeCompare(b.name,'de')),
      seasons:unique(rows.map(row=>row.game.season)).sort().reverse(),
      orgs:unique(seasonRows.map(row=>row.org)).sort().reverse(),
      leagues:unique(orgRows.flatMap(row=>row.keys)).sort((a,b)=>rank(a)-rank(b)||a.localeCompare(b,'de',{numeric:true})),
      ages:unique(competitionRows.map(row=>row.age)).sort((a,b)=>a.localeCompare(b,'de',{numeric:true}))};
  }

  let statisticsFilters = {};
  const statsGames = () => RefProStatistics.clubGames();
  const attr = value=>esc(JSON.stringify(value));
  function setStatisticsFilter(key, value) {
    if (!['season','org','league','age'].includes(key)) return;
    statisticsFilters = {...statisticsFilters,[key]:value};
    if (key === 'season' || key === 'org') statisticsFilters.league = '';
    if (key !== 'age') statisticsFilters.age = '';
    if (key === 'season' && !statisticsData(statsGames(),central15,statisticsFilters).orgs.includes(statisticsFilters.org)) statisticsFilters.org = '';
    render();
  }

  function statistics(games, content) {
    const {records,review,rows,counted,seasons,orgs,leagues,ages} = statisticsData(games,content,statisticsFilters);
    const filter = (label,key,all,choices)=>'<label>' + label + '<select aria-label="' + label +
      '" onchange="RefProClubs.setStatisticsFilter(' + attr(key) + ',this.value)"><option value="">' + all + '</option>' +
      choices.map(value=>'<option value="' + esc(value) + '"' + (statisticsFilters[key]===value?' selected':'')+'>'+esc(value)+'</option>').join('')+'</select></label>';
    const unresolved = review.filter(row=>!row.club && !row.manual).length;
    return '<section class="card" id="rp17-club-statistics"><h2>Vereinsstatistik</h2><p class="muted">' + RefProStatistics.clubScope() + '</p><div class="rp17-fields">' +
      filter('Spielzeit','season','Alle Spielzeiten',seasons) + filter('Verband','org','Alle Verbände',orgs) +
      filter('Liga','league','Alle Ligen',leagues) + filter('Altersklasse','age','Alle Altersklassen',ages) +
      '</div><p>' + counted + (counted===1?' berücksichtigtes Spiel':' berücksichtigte Spiele') +
      (rows > counted ? ' · ' + (rows-counted) + ' ohne Vereinszuordnung' : '') + '</p>' + (records.length ?
      '<ol class="rp17-club-stat rp17-club-ranking">' + records.map((row,i)=>'<li><button class="secondary rp17-club-rank-row" onclick="RefProClubs.showStatisticsClub(' +
        attr(row.club.id) + ')"><span class="muted">' + (i+1) + '</span>' + badge(row.club,content,'statistics') +
        '<span>' + esc(row.name) + '</span><strong>' + row.games.length + '</strong></button></li>').join('') +
      '</ol>' : '<p class="muted">In dieser Auswahl sind keine Vereine bestätigt.</p>') +
      (review.length ? '<button class="secondary" onclick="RefProClubs.reviewStatistics()">Vereinszuordnungen prüfen' +
        (unresolved ? ' · ' + unresolved + ' offen' : '') + '</button>' : '') + '</section>';
  }

  function reviewStatistics() {
    const {review} = statisticsData(statsGames(),central15,statisticsFilters);
    show('<h2>Vereinszuordnungen prüfen</h2>' + review.map(({game,side,club,manual})=>'<div class="row spread"><span>' + esc([
      date(game.date),game.venue || game.city,side==='home'?'Heim':'Gast',game[side],club ? statisticsName(club) : 'Zuordnung offen',
      manual ? 'Manuell' : ''].filter(Boolean).join(' · ')) +
      '</span><button class="secondary" onclick="RefProClubs.editStatisticsHome(' + attr(game.id) + ',' + attr(side) +
      ')">Zuordnung ändern</button></div>').join('') + '<button class="secondary" onclick="closeModal()">Schließen</button>');
  }

  function showStatisticsClub(clubId) {
    const row = statisticsData(statsGames(),central15,statisticsFilters).records.find(record=>record.club.id===clubId);
    if (!row) return;
    const summary = (label,values) => {
      const counts = new Map();
      for (const value of values) counts.set(value || 'Nicht erfasst',(counts.get(value || 'Nicht erfasst') || 0)+1);
      return '<h3>' + label + '</h3><ul>' + [...counts].map(([value,count])=>'<li>' + esc(value) + ' · ' + count + '</li>').join('') + '</ul>';
    };
    const games = row.games.slice().sort((a,b)=>String(b.game.date).localeCompare(String(a.game.date)) || String(b.game.time || '').localeCompare(String(a.game.time || '')));
    show('<h2>' + esc(row.name) + '</h2><p>' + row.games.length + ' Spiele · ' + row.home + ' Heim · ' + row.away + ' Gast</p>' +
      summary('Spielzeiten',games.map(({game})=>game.season)) + summary('Ligen',games.map(item=>item.label)) +
      summary('Funktionen',games.map(({game})=>RefProFees.roleFrom(game.role) || game.role || game.officialRole181)) +
      '<h3>Spiele</h3>' + games.map(({game})=>'<div class="row spread"><span>' +
        esc([date(game.date),[game.home,game.away].filter(Boolean).join(' – ') || game.venue || game.city].filter(Boolean).join(' · ')) +
        '</span><button class="secondary" onclick="RP17Features.gameDetails(' + attr(game.id) + ')">Spiel öffnen</button></div>').join('') +
      '<button class="secondary" onclick="closeModal()">Schließen</button>');
  }

  function editStatisticsHome(gameId,side='home') {
    const game = db.games.find(row=>row.id === gameId);
    if (!game || !['home','away'].includes(side)) return;
    const current = statisticsTeam(game,side,central15);
    if (!current.editable) return;
    const catalog = selectable(central15);
    const selected = game[side==='home' ? 'statisticsHomeClub17' : 'statisticsAwayClub17'];
    const suggested = new Set(current.candidates.map(club=>club.id));
    const option = club=>'<option value="' + esc(club.id) + '"' +
      (selected === club.id ? ' selected' : '') + '>' + esc(statisticsName(club)) + '</option>';
    const sorted = rows=>rows.slice().sort((a,b)=>statisticsName(a).localeCompare(statisticsName(b),'de'));
    const label = side==='home' ? 'Heimverein':'Gastverein';
    show('<h2>' + label + ' für die Statistik</h2><p>' + esc([date(game.date),game.venue || game.city,game.league].filter(Boolean).join(' · ')) +
      '</p><form onsubmit="RefProClubs.saveStatisticsHome(event,' + attr(gameId) + ',' + attr(side) +
      ')"><label>' + label + '<select name="statisticsHome" aria-label="' + label + '"><option value="">Automatische Zuordnung</option>' +
      '<option value="none"' + (selected === null ? ' selected' : '') + '>Keine Zuordnung</option>' +
      (suggested.size ? '<optgroup label="Vereine am Spielort">' + sorted(current.candidates).map(option).join('') + '</optgroup>' : '') +
      '<optgroup label="Übrige Vereine">' + sorted(catalog.filter(club=>!suggested.has(club.id))).map(option).join('') +
      '</optgroup></select></label><div class="row"><button>Speichern</button>' +
      '<button class="secondary" type="button" onclick="RP17Dialog.dismiss()">Abbrechen</button></div></form>');
  }

  function saveStatisticsHome(event, gameId, side='home') {
    event.preventDefault();
    const game = db.games.find(row=>row.id === gameId);
    if (!game || !['home','away'].includes(side) || !statisticsTeam(game,side,central15).editable) return;
    const selection = event.currentTarget.elements.statisticsHome.value;
    if (selection && selection !== 'none' && !index(central15).ids.has(selection)) return;
    const key = side==='home' ? 'statisticsHomeClub17':'statisticsAwayClub17';
    const hadSelection = Object.hasOwn(game,key);
    const previous = game[key];
    if (!selection) delete game[key];
    else game[key] = selection === 'none' ? null : selection;
    if (!save()) {
      if (hadSelection) game[key] = previous;
      else delete game[key];
      return;
    }
    closeModal();
    render();
  }

  return {list, selectable, norm, resolve, ageOf, squadSources, associate, importVenue, maxLogoBytes, safeLogo, validLogoApproval, validate, permittedLogo, title, scoreboard, statistics, statisticsHome, statisticsAge, statisticsData, statisticsCompetition, clearFilters:()=>{statisticsFilters={}}, setStatisticsFilter, showStatisticsClub, reviewStatistics, editStatisticsHome, saveStatisticsHome, withDefaults};
})();
