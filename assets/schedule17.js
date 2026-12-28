globalThis.RefProSchedule = (() => {
  const norm = RefProClubs.norm;
  const canonical = value => norm(String(value ?? '').replace(/(?<=[\p{L}])\?(?=e\b)/gu, 'ß'))
    .replace(/\bstr\b/g, 'strasse').replace(/ae/g, 'a').replace(/oe/g, 'o').replace(/ue/g, 'u');
  const competition = game => canonical(game.league).replace(/^(deb|bev) /,'');
  const minutes = value => value ? Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5)) : null;
  const gameNumber = value => canonical(value).replace(/^(spiel(?:nummer| nr)?|nr)\s+/, '').replace(/^0+(?=\d)/, '');
  const ageOf = RefProClubs.ageOf;
  const supportsDeb = game => !RefProFees.isDel2(game);
  const sideAge = (name, row) => ageOf(name) || ageOf(row.age || row.league);
  const reserve = name => {
    const value = norm(name).replace(/\bu\s?\d{1,2}\b/g, '').trim();
    const label = /\s(i{1,3}|iv|[123]b)$/.exec(value)?.[1] || /^[a-z]{2,6}([234])$/.exec(value)?.[1];
    return {i:'1',ii:'2',iii:'3',iv:'4','1b':'2','2b':'2','3b':'3'}[label] || label || '';
  };

  function teamMatch(input, row, side, content) {
    const official = row[side];
    const presentAge = ageOf(input), officialAge = sideAge(official, row);
    const officialNames = [official, ...row[side + 'Aliases']];
    const localSquad = reserve(input), remoteSquad = officialNames.map(reserve).find(Boolean);
    if (presentAge && officialAge && presentAge !== officialAge ||
        localSquad && (remoteSquad || '1') !== localSquad) return false;
    if (/\b(frauen|damen)\b/.test(norm(input)) && row.age && !/frauen|damen/i.test(row.age)) return false;
    const teamKey=value=>norm(value).replace(/ae/g,'a').replace(/oe/g,'o').replace(/ue/g,'u')
      .replace(/\be v$/,'').replace(/\bu (\d+)\b/g,'u$1').trim();
    if (officialNames.some(value => teamKey(value) && teamKey(value) === teamKey(input))) return true;
    const league = [row.league, row.division].filter(Boolean).join(' ');
    const club = RefProClubs.resolve(input, league, content);
    const counterpart = RefProClubs.resolve(official, league, content);
    const officialId = row[side + 'Club'];
    return Boolean(club?.id && (club.id === counterpart?.id || club.id === officialId));
  }

  function sourceMatches(left, right) {
    if (left === right) return true;
    try {
      const a = new URL(left), b = new URL(right);
      return a.origin === b.origin && a.pathname === b.pathname && (!a.search || !b.search);
    } catch { return false; }
  }

  function competitionSources(game, content) {
    if (!supportsDeb(game)) return {shared:[],other:[]};
    const home = RefProClubs.squadSources(game.home, game.season, content);
    const away = RefProClubs.squadSources(game.away, game.season, content);
    const shared = [...new Set([...home, ...away])].filter(url => home.some(a => sourceMatches(a,url)) && away.some(b => sourceMatches(b,url)));
    return {shared, other:[...new Set([...home,...away])].filter(url => !shared.includes(url))};
  }

  function compare(game, row, content) {
    if (game.date !== row.date || !game.home || !game.away || !row.league || !row.org ||
        !teamMatch(game.home, row, 'home', content) || !teamMatch(game.away, row, 'away', content)) return null;
    if (game.competitionEdited17) {
      const expected = RefProFees.context(game);
      const official = RefProFees.context({league:row.league, deb16:row});
      if (expected?.competition && official?.competition && expected.competition !== official.competition) return null;
    }
    const localTime = minutes(RefProScheduleData.time(game.time)), officialTime = minutes(row.time);
    const difference = localTime !== null && officialTime !== null ? Math.abs(localTime - officialTime) : null;
    if (difference !== null && difference > 15) return null;
    const venues = content?.venues ?? [];
    const localArena = RefProAddress.matchVenue(game, venues, false);
    const remoteArena = RefProAddress.matchVenue({venue:row.venue, city:row.city}, venues, false);
    const localCity = RefProAddress.fromGame(game).city || game.city;
    if (localArena?.id && remoteArena?.id && localArena.id !== remoteArena.id) return null;
    if (localCity && row.city && canonical(localCity) !== canonical(row.city) && !(localArena?.id && localArena.id === remoteArena?.id)) return null;
    const localVenue = canonical(RefProAddress.venueName(game.calendarLocation || game.venue));
    const officialVenue = canonical(row.venue);
    const sameVenue = officialVenue && localVenue && (officialVenue === localVenue || localVenue.length > 8 &&
      (' ' + officialVenue + ' ').endsWith(' ' + localVenue + ' '));
    const explicitRink = /\b(trainingshalle|halle \d+|eisflache \d+)\b/.exec(localVenue)?.[0];
    if (explicitRink && officialVenue && !officialVenue.includes(explicitRink)) return null;
    const venue = sameVenue ||
      (localArena?.id && localArena.id === remoteArena?.id);
    const place = Boolean(localCity && row.city && canonical(localCity) === canonical(row.city));
    const noLocalVenue = !localVenue && !localCity && !game.address && !game.address17;
    const sameNumber = Boolean(row.number && gameNumber(game.number) === gameNumber(row.number));
    const sameId = row.key.startsWith('deb-online.live:') && String(game.number || '').toLowerCase() === row.id.toLowerCase();
    return {row, sameId, sameNumber, supported:difference !== null && difference <= 5 || difference === null && venue,
      strong:Boolean(difference !== null && difference <= 5 && (venue || difference === 0 && (noLocalVenue || place || sameId || sameNumber))),
      rank:(difference === null ? 0 : 25 - difference) + (sameVenue ? 25 : venue ? 15 : place ? 4 : 0) + (sameId ? 80 : sameNumber ? 25 : 0)};
  }

  function index(feeds) {
    const byKey = new Map(), byOfficialId = new Map(), byDate = new Map(), conflicts = new Map(), coveredKeys = new Set(), rollingKeys = new Set(), coverages = [], sourceStates = new Map();
    for (const feed of feeds) {
      if (!feed) continue;
      if (feed.coverage && !feed.stale) coverages.push(feed.coverage);
      for (const source of feed.sourceStates ?? []) sourceStates.set(source.url, source);
      for (const row of feed.games) {
        if (feed.coverage && row.date >= feed.coverage.from && row.date <= feed.coverage.to) coveredKeys.add(row.key);
        if (feed.officialRolling) rollingKeys.add(row.key);
        const existing = byKey.get(row.key);
        // A friendly is listed under both participating groups. The division
        // is navigation context only when both public test IDs agree.
        const test = existing && RefProScheduleData.gameLink(row.report)?.test;
        const shared = test && test===RefProScheduleData.gameLink(existing.report)?.test &&
          ['time','venue','hs','as','periods','overtime','shootout'].every(k=>existing[k]===row[k]);
        const disagreement = existing && (existing.date !== row.date ||
          ['home','away'].some(side => canonical(existing[side]) !== canonical(row[side])) ||
          competition(existing) !== competition(row) ||
          (shared ? ['org','age'] : ['org','age','division']).some(field => existing[field] && row[field] && canonical(existing[field]) !== canonical(row[field])));
        if (disagreement) {
          const dated = conflicts.get(row.key) || [existing];
          dated.push(row);
          conflicts.set(row.key, dated);
          continue;
        }
        if (!existing || row.status === 'Beendet' && (existing.status !== 'Beendet' || row.periods.length >= existing.periods.length)) byKey.set(row.key, row);
      }
    }
    for (const row of byKey.values()) {
      if (conflicts.has(row.key)) continue;
      if (row.key.startsWith('deb-online.live:')) {
        if (!byOfficialId.has(row.id)) byOfficialId.set(row.id, []);
        byOfficialId.get(row.id).push(row);
      }
      if (!byDate.has(row.date)) byDate.set(row.date, []);
      byDate.get(row.date).push(row);
    }
    return {byKey, byOfficialId, byDate, conflicts, coveredKeys, rollingKeys, coverages, sourceStates};
  }

  const cachedIndex = (shared, imported, stale = false) => index([
    imported && {...imported, officialRolling:false}, shared && {...shared, stale}
  ]);
  const openAssignment = game => supportsDeb(game) && !game.officialId15 && !game.historyImport17 && Boolean(game.date && game.home && game.away) &&
    !['Abgesagt','Abgelehnt','Verschoben'].includes(game.status);
  const claimed = (candidate, id, games) => games.some(game => supportsDeb(game) && game.id !== id &&
    (game.officialKey17 === candidate.key || !game.officialKey17 && game.officialId15 === candidate.id && candidate.key.startsWith('deb-online.live:')));
  function available(game, games, schedules, content) {
    const answer = match(game, schedules, content);
    return answer.state === 'matched' && claimed(answer.row, game.id, games) ? {...answer,state:'duplicate',reason:'already-assigned'} : answer;
  }

  function match(game, schedules, content) {
    if (!supportsDeb(game)) return {state:'manual'};
    if (game.officialKey17 || game.officialId15) {
      const candidates = game.officialKey17 ? [schedules.byKey.get(game.officialKey17)].filter(Boolean) :
        schedules.byOfficialId.get(game.officialId15) ?? [];
      const [row] = candidates;
      return candidates.length === 1 && !schedules.conflicts.has(row.key) &&
        (game.linkImport17 || !game.officialRecheck17 || compare(game, row, content)) ? {state:'matched', row} : {state:'pending', reason:'official-record-pending'};
    }
    const matches = (schedules.byDate.get(game.date) ?? []).map(row => compare(game, row, content)).filter(Boolean)
      .sort((a, b) => b.rank - a.rank || a.row.key.localeCompare(b.row.key));
    const covered = schedules.coverages.some(window => game.date >= window.from && game.date <= window.to);
    const potential = competitionSources(game, content).shared;
    const relevant = [...schedules.sourceStates.values()].filter(source => (!source.archivedBefore || game.date < source.archivedBefore) &&
      potential.some(url => sourceMatches(url, source.url)));
    const missingSources = relevant.filter(source => !source.checked || source.incomplete);
    const foundNoGame = relevant.length > 0 && !missingSources.length && relevant.every(source => source.from <= game.date && source.to >= game.date);
    const [top, next] = matches;
    if (!top) return covered || foundNoGame ? {state:'unmatched',reason:'no-fixture'} : relevant.some(source => source.scheduleError) ?
      {state:'error',reason:'source-error'} : {state:'pending',reason:'coverage-pending'};
    const coveredMatch = schedules.coveredKeys.has(top.row.key);
    const uniqueStrongMatch = top.strong && schedules.rollingKeys.has(top.row.key) &&
      (top.sameId || !missingSources.length && (!next || top.sameNumber && !next.sameNumber && top.rank - next.rank >= 10));
    if (!top.supported || !(coveredMatch || uniqueStrongMatch) || next && top.rank - next.rank < 10) {
      return {state:'review', ambiguous:Boolean(next), reason:next ? 'ambiguous' : !top.supported ? 'time-or-venue' : 'coverage-pending', choices:matches.map(choice => choice.row)};
    }
    return {state:'matched', row:top.row};
  }

  function complete(game) {
    const row = game.result15;
    if (row?.status !== 'Beendet' || !Number.isInteger(row.hs) || !Number.isInteger(row.as)) return false;
    if (game.resultManual15 || row.officialComplete17 === true) return true;
    const periods = row.periods?.split(' · ').filter(Boolean) ?? [];
    if (!game.officialId15 || !row.source || periods.length < 3) return false;
    const regular = periods.slice(0, 3).map(value => value.split(':').map(Number));
    const tied = regular.every(pair => pair.length === 2 && pair.every(Number.isFinite)) &&
      regular.reduce((sum, [home, away]) => sum + home - away, 0) === 0;
    return !tied || row.hs === row.as || Boolean(row.finish || row.overtime || row.shootout || periods[3]);
  }

  function linkDuplicates(row, games, content) {
    const sameOfficial = game => game.officialId15?.toLowerCase() === row.id || game.officialKey17?.toLowerCase() === row.key;
    const candidates = games.filter(supportsDeb);
    const exact = candidates.filter(sameOfficial);
    if (exact.length) return {exact, possible:[]};
    const possible = [];
    for (const game of candidates) {
      if (game.officialId15 || game.officialKey17) continue;
      if (String(game.number || '').toLowerCase() === row.id) { exact.push(game); continue; }
      const evidence = compare(game,row,content);
      if (!evidence) continue;
      if (evidence.sameNumber && evidence.supported || evidence.strong && game.time === row.time) exact.push(game);
      else possible.push(game);
    }
    return {exact, possible};
  }

  const linkVenueFields = ['venue','city','address','address17','arenaId17'];
  const linkStatus = status => ({Abgesagt:'Abgesagt', Verschoben:'Verschoben', Abgebrochen:'Abgesagt'})[status] || 'Eingeteilt';
  const trackedLink = game => Object.fromEntries([...linkVenueFields,'date','time','status'].map(key => [key, game[key] ?? null]));

  function updateLink(game, next, row, content) {
    const base = game.linkImport17;
    const untouched = key => RefProData.equal(base[key] ?? null, game[key] ?? null);
    const finished = complete(game) || game.status === 'Absolviert' || game.paid === true;
    const baseline = {...base};
    if (!finished) {
      for (const [key,value] of [['date',row.date],['time',row.time],['status',linkStatus(row.status)]]) {
        if (value && untouched(key)) next[key] = baseline[key] = value;
      }
      if (next.date !== game.date && game.season === RefProData.seasonFor(game.date)) next.season = RefProData.seasonFor(next.date);
      const officialVenueChanged = ['venue','city','address'].some(key => row[key] && row[key] !== base.officialVenue?.[key]);
      if (officialVenueChanged && linkVenueFields.every(untouched)) {
        const venue = RefProClubs.importVenue({venue:row.venue || game.venue,city:row.city || game.city,address:row.address},content);
        for (const key of linkVenueFields) {
          if (venue[key]) next[key] = venue[key];
          else delete next[key];
          baseline[key] = next[key] ?? null;
        }
        if (game.arenaId17 !== next.arenaId17 || !RefProData.equal(game.address17,next.address17) || game.venue !== next.venue) {
          if (game.km != null || game.route17) next.trip17NeedsReview = true;
        }
      }
    }
    next.linkImport17 = {...baseline,officialVenue:{venue:row.venue,city:row.city,address:row.address}};
  }

  function crew(game,row){
    if (!supportsDeb(game)) return game;
    if(game.crewManual181 || game.colleagues && game.colleagues!==game.crewSource181 ||
       game.officialRecheck17 || !row || !row.key || game.officialKey17 && game.officialKey17!==row.key ||
       game.officialId15 && game.officialId15!==row.id || game.date!==row.date ||
       !RefProScheduleData.url(row.report,'report')&&!RefProScheduleData.url(row.scheduleSource,'schedule'))return game;
    if(!row.officials?.length || ['Abgesagt','Abgelehnt','Verschoben','Abgebrochen'].includes(game.status))return game;
    const link=RefProScheduleData.gameLink(row.report);
    if(!link||!RefProScheduleData.linkMatches(link,row))return game;
    const self=typeof db!=='undefined' ? db?.profile?.name : '';
    const names=globalThis.RefProCrew?.teammates(row,self,game.role||game.assignmentRole17);
    if(!names)return game;
    const own=RefProScheduleData.officials(row).find(p=>RefProCrew.key(p.name)===RefProCrew.key(self));
    return {...game,colleagues:names,crewSource181:names,...(own && !game.officialRole181?{officialRole181:own.role}:{})};
  }

  function apply(game, row, content, fee) {
    if (!supportsDeb(game)) return game;
    if (game.officialKey17 && game.officialKey17 !== row.key || game.officialId15 && game.officialId15 !== row.id) return game;
    const next = {...RefProAddress.normalizeCalendarVenue(game,content?.venues ?? []), officialId15:row.id, officialKey17:row.key, officialPending17:false};
    delete next.officialRecheck17;
    if (row.league) {
      next.officialLeague17 = row.league;
      if (!game.competitionEdited17 && (!game.league || game.calendarUid || /^unbekannt$/i.test(game.league))) next.league = row.league;
    }
    next.deb16 = {...game.deb16, ...Object.fromEntries(Object.entries({source:row.report, scheduleSource:row.scheduleSource,
      org:row.org, age:row.age, division:row.division, phase:row.phase, number:row.number, home:row.home, away:row.away,
      venue:row.venue, city:row.city}).filter(([, value]) => value))};
    if (row.phase && !game.competitionEdited17) next.competitionPhase17 = row.phase;
    if (!next.number && row.number) next.number = row.number;
    for (const side of ['home', 'away']) {
      const supplied = row[side + 'Club'];
      const club = supplied && RefProClubs.list(content).find(entry => entry.id === supplied) ||
        RefProClubs.resolve(row[side], [row.league, row.division].join(' '), content);
      if (club) next[side + 'Club17'] = club.id;
    }
    if (!game.address && !game.address17 && (row.venue || row.address)) {
      const official = row.address ? RefProAddress.parse(row.address) : null;
      const named = {...next, venue:row.venue || game.venue, city:row.city || game.city};
      const venue = official?.street && official.postalCode && official.city ?
        RefProAddress.importedVenue({...named, address:row.address}, content?.venues ?? []) : RefProClubs.importVenue(named, content);
      const verified = venue.address17?.street && venue.address17.postalCode && venue.address17.city;
      for (const field of verified ? ['venue','city','address','address17','arenaId17'] : ['venue','city','arenaId17']) {
        if (venue[field]) next[field] = venue[field];
      }
    }
    if (game.linkImport17) updateLink(game, next, row, content);
    if (fee?.quote && row.league && !(fee.locked ?? RefProFees.protectedFee)(game) && next.date >= fee.today) {
      const proposed = fee.quote({...next, tariff:''});
      if (proposed.fee != null || game.feeSource) Object.assign(next, proposed);
    }
    if (row.status) next.deb16.officialStatus = row.status;
    // Corrections require the same official ID, a newer trusted response and a complete result.
    // Previously entered scores without provenance remain untouched on disagreement.
    const existing = game.result15;
    const sameReport=existing?.source && row.report && RefProScheduleData.reportHref(existing.source)===
      RefProScheduleData.reportHref(row.report) && RefProScheduleData.gameLink(row.report)?.id===row.id;
    const sameOfficial = existing?.id===row.id && game.officialId15===row.id &&
      Boolean(RefProScheduleData.url(existing.source,'report')) && (existing.source===row.report || sameReport);
    const newer = Number(fee?.checked)>Date.parse(existing?.checked);
    const changedFinal = existing?.status==='Beendet' && Number.isInteger(existing.hs) && Number.isInteger(existing.as) &&
      (existing.hs!==row.hs || existing.as!==row.as);
    const correction = (game.linkImport17 && !fee || sameOfficial && newer) &&
      row.status === 'Beendet' && complete({...game,result15:{...row,
      source:row.report,officialComplete17:row.complete}});
    if ((!complete(game) && !changedFinal || correction) && !game.resultManual15 && row.status !== 'Geplant' &&
        (!game.historyOfficial17 || row.status === 'Beendet') &&
        (row.status !== 'Beendet' || row.hs !== null && row.as !== null) &&
        (game.result15?.status !== 'Beendet' || row.status === 'Beendet')) {
      const old = game.result15?.hs === row.hs && game.result15?.as === row.as ? game.result15 : {};
      const result = {id:row.id, status:row.status, hs:row.hs, as:row.as, finish:row.finish || old.finish || '',
        periods:row.periods.length >= (old.periods?.length ?? 0) ? row.periods : old.periods,
        overtime:row.overtime || old.overtime || '', shootout:row.shootout || old.shootout || '', source:sameReport?existing.source:row.report || old.source || '',
        officialComplete17:row.complete};
      const {checked, ...previous} = game.result15 ?? {};
      if (!RefProData.equal(result, previous)) next.result15 = {...result, checked:new Date(fee?.checked || Date.now()).toISOString()};
    }
    return crew(next,row);
  }

  function priorityTargets(games, sources, content, now = Date.now()) {
    const hours = 3600_000, lookup = new Map(sources.map(source => [source.url, source]));
    const fixtures = new Map(), results = new Map();
    const add = (map, url, weight) => map.set(url, (map.get(url) ?? 0) + weight);
    for (const game of games) {
      if (!supportsDeb(game) || game.historyImport17 && !game.officialId15 || ['Abgesagt', 'Abgelehnt', 'Verschoben'].includes(game.status)) continue;
      const hoursAway = (RefProScheduleData.startAt(game) - now)/hours;
      if (!Number.isFinite(hoursAway) || hoursAway < (game.officialId15 ? -168 : -72) || hoursAway > 72) continue;
      if (game.officialId15) {
        const url = RefProScheduleData.url(game.deb16?.scheduleSource, 'schedule');
        const source = lookup.get(url);
        if(url && !source?.checked && !game.resultManual15 && !complete(game))add(fixtures,url,170-Math.abs(hoursAway));
        if (url && hoursAway <= 6 && !game.resultManual15 && (!complete(game) || !game.result15?.source) &&
            (hoursAway>=0 || RefProScheduleData.resultDue(game,source?.resultsChecked,now)<=now ||
              !source?.resultsChecked || source.resultsChecked < now - 4*hours)) add(results, url, 170 - Math.abs(hoursAway));
        continue;
      }
      if (!game.home || !game.away || game.resultManual15) continue;
      const {shared, other} = competitionSources(game, content);
      for (const url of shared.length ? shared : other) {
        const state = lookup.get(url);
        if (state?.archivedBefore && game.date >= state.archivedBefore) continue;
        if (state?.checked >= now - 24*hours && !state.incomplete) continue;
        add(fixtures, url, 78 - Math.abs(hoursAway) + (shared.length ? 5 : 0));
      }
    }
    const ranked = map => [...map].sort((a,b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0,12).map(([url]) => url);
    return {urls:ranked(fixtures), resultUrls:ranked(results)};
  }
  return {supportsDeb, crew,index, cachedIndex, match, available, claimed, openAssignment, apply, complete, linkDuplicates, linkStatus, trackedLink, teamMatch,
    competitionSources, sourceMatches, priorityTargets};
})();
