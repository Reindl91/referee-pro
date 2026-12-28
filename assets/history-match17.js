globalThis.RefProHistoryMatch = (() => {
  const known = value => Boolean(String(value ?? '').trim()) && !/^(?:unbekannt|sonstige[rs]?|offen|[-–—])$/i.test(String(value).trim());
  const norm = value => RefProClubs.norm(value).replace(/ae/g,'a').replace(/oe/g,'o').replace(/ue/g,'u');
  const numberKey = value => norm(value).replace(/^(?:spiel(?:nummer| nr)?|nr)\s+/,'').replace(/^0+(?=\d)/,'');
  const contains = (full,part) => Boolean(part && (' ' + full + ' ').includes(' ' + part + ' '));
  const localKey = game => !RefProSchedule.supportsDeb(game) ? '' :
    game.officialKey17 || (game.officialId15 ? 'deb-online.live:' + game.officialId15 : '');
  const tracked = ['home','away','homeClub17','awayClub17','time','number','league','officialKey17','officialId15',
    'officialLeague17','deb16','competitionPhase17','venue','city','address','address17','arenaId17','result15','officialPending17','colleagues','crewSource181','officialRole181'];

  function competition(game) {
    const meta = RefProFees.competitionFields(game);
    const text = RefProClubs.norm([meta.league,meta.org,meta.age,meta.division].filter(Boolean).join(' '))
      .replace(/\bu\s+(\d+)\b/g,'u$1').replace(/\bdeutsche nachwuchs ?liga\b/g,'dnl')
      .replace(/\bols?\b/g,'oberliga').replace(/\bdamen\b/g,'frauen')
      .replace(/\bbyl\b/g,'bayernliga').replace(/\bdnl([1-3])\b/g,'dnl $1');
    const level = /\b(dnl|oberliga|bayernliga|landesliga|bezirksliga|dfel)\b/.exec(text)?.[1] ||
      (/\b(?:vorbereitung|testspiel|freundschaftsspiel)\b/.test(text) ? 'vorbereitung' : '');
    const namedAge = RefProClubs.ageOf(meta.league), givenAge = RefProClubs.ageOf(meta.age);
    const age = givenAge || namedAge ||
      (level === 'dnl' ? '20' : level === 'dfel' || /\b(?:frauen|damen)\b/.test(text) ? 'frauen' :
        level === 'oberliga' || /\bsenioren\b/.test(text) || norm(meta.league)==='byl' ? 'senioren' : '');
    const org = (['deb','bev'].includes(norm(meta.org)) ? norm(meta.org) : '') || /\b(deb|bev)\b/.exec(text)?.[1] ||
      (['dnl','oberliga','dfel'].includes(level) ? 'deb' : level && ['bayernliga','landesliga','bezirksliga'].includes(level) ? 'bev' : '');
    const findDivision = value => {
      const raw = /\b(?:div(?:ision)?|dnl)\s*(iii|ii|i|[1-9]\d?)\b/.exec(norm(value))?.[1] || '';
      return ({i:'1',ii:'2',iii:'3'})[raw] || raw;
    };
    const namedDivision = findDivision(meta.league), givenDivision = findDivision(meta.division);
    const division = givenDivision || namedDivision;
    const group = /\b(?:gruppe|staffel|pool)\s+([a-z0-9]+)\b/.exec(text)?.[1] || '';
    const region = /\b(nord|sud|ost|west)\b/.exec(norm(text))?.[1] || '';
    const phase = RefProFees.phases(meta.phase || meta.league);
    const invalid = Boolean(namedAge && givenAge && namedAge!==givenAge || namedDivision && givenDivision && namedDivision!==givenDivision);
    // A DEB U20 competition is DNL. A BEV U20 league is a different competition.
    const normalizedLevel=level || (org==='deb' && age==='20' && !/vorbereitung/.test(text) ? 'dnl' : '');
    return {text,age,level:normalizedLevel,org,division,group,region,phase,invalid};
  }

  function windowFor(game) {
    if (!RefProSchedule.supportsDeb(game)) return null;
    const local=competition(game), date=RefProScheduleData.day(game.date);
    if (!date || local.invalid || !(local.age || local.level)) return null;
    const hint={month:date.slice(0,7),org:['deb','bev'].includes(local.org) ? local.org.toUpperCase() : '',
      age:/^\d+$/.test(local.age) ? 'u'+local.age : local.age,level:local.level,division:local.division};
    return {...hint,key:Object.values(hint).join('|')};
  }

  function place(game,content) {
    const venues = content?.venues ?? [];
    const hall = RefProAddress.matchVenue(game,venues,false);
    const explicit = RefProAddress.fromGame(game);
    const address = RefProAddress.fullAddress(explicit) ? explicit : hall?.address;
    const city = norm(address?.city || game.city || explicit.city).replace(/^\d{5} /,'');
    const venue = norm(RefProAddress.venueName(game.venue || game.calendarLocation))
      .replace(/\beis (halle|stadion|arena|sportzentrum)\b/g,'eis$1');
    const full = address && RefProAddress.fullAddress(address);
    return {building:hall?.id ?? '',city,venue,address:full ? RefProAddress.addressKey(address) : '',
      aliases:new Set([hall?.city,...(hall?.localityAliases17 ?? []),city].filter(Boolean).map(norm))};
  }

  function locationMatch(a,b) {
    if (a.building && b.building && a.building !== b.building || a.address && b.address && a.address !== b.address) return -1;
    if (a.building && a.building === b.building || a.address && a.address === b.address) return 2;
    if(a.city && b.city && a.city!==b.city && !a.aliases.has(b.city) && !b.aliases.has(a.city))return -1;
    if (a.venue && !/^(?:eis)?(?:halle|stadion|arena|sportzentrum)$/.test(a.venue) && (a.venue === b.venue || a.venue.length >= 8 && contains(b.venue,a.venue))) return 2;
    if (a.city && (b.aliases.has(a.city) || a.aliases.has(b.city) || contains(b.venue,a.city)) ||
        a.venue && (b.aliases.has(a.venue) || contains(b.venue,a.venue) ||
          b.city && contains(a.venue,b.city) || b.venue && a.aliases.has(b.venue))) return 1;
    return a.city && b.city && a.city !== b.city ? -1 : 0;
  }

  function evidence(game,row,content,local,location,exact,remoteCache) {
    const remote = {league:row.league,association:row.org,competitionAge17:row.age,
      competitionDivision17:row.division,competitionPhase17:row.phase,venue:row.venue,city:row.city,address:row.address};
    let official = remoteCache?.get(row);
    if (!official) {
      official = {competition:competition(remote),place:place(remote,content)};
      remoteCache?.set(row,official);
    }
    const other = official.competition;
    const where = locationMatch(location,official.place);
    if (local.invalid || other.invalid || where < 0 || ['age','division','group','region','org'].some(key => local[key] && other[key] && local[key] !== other[key]) ||
        local.level && other.level && local.level !== other.level ||
        local.phase.length && other.phase.length && !local.phase.some(phase=>other.phase.includes(phase))) return null;
    const teamCount = ['home','away'].filter(side=>known(game[side])).length;
    const mismatch=['home','away'].some(side=>known(game[side]) && !RefProSchedule.teamMatch(game[side],row,side,content));
    // A clipped team label is only a hint. Require confirmation on the
    // individual sheet before using it, even for an otherwise complete archive.
    const shortLabel=mismatch && game.imported181 && teamCount===2 && where>0 &&
      ['home','away'].every(side=>{
        const local=norm(game[side]), full=norm(row[side]);
        return local.length>=4 && (contains(full,local)||full.startsWith(local)) &&
          !contains(norm(row[side==='home'?'away':'home']),local);
      });
    if(mismatch&&!shortLabel)return null;
    const requestedNumber = known(game.number) && !exact ? numberKey(game.number) : '';
    const reported = numberKey(row.number);
    if (requestedNumber && reported && requestedNumber !== reported) return null;
    const sameNumber = Boolean(requestedNumber && requestedNumber === reported);
    const minutes = value => Number(value.slice(0,2))*60 + Number(value.slice(3,5));
    const time = RefProScheduleData.time(game.time), observed = RefProScheduleData.time(row.time);
    const difference = time && observed ? Math.abs(minutes(time)-minutes(observed)) : null;
    if (difference !== null && difference > 15) return null;
    const sameClass = Boolean(local.age && local.age===other.age || local.level && local.level===other.level ||
      local.division && local.division===other.division || local.group && local.group===other.group);
    const undecodedLeague = known(game.league) && !local.age && !local.level && !local.group && !local.division &&
      norm(game.league) !== norm(row.league) && !contains(other.text,norm(game.league));
    if (undecodedLeague && !exact && !sameNumber) return null;
    // A results table can omit the venue entirely. Seek the actual site on the sheet.
    // The usual home rink alone never establishes where an individual match took place.
    const missingSite = !where && sameClass && (location.city || location.venue) &&
      !official.place.city && !official.place.venue && !official.place.building;
    if (!(exact || sameNumber || teamCount || where || missingSite || sameClass && difference !== null)) return null;
    let likelyHome=false;
    if(missingSite){
      const club=RefProClubs.resolve(row.home,row.league,content);
      likelyHome=!!club?.arenaIds?.some(id=>locationMatch(location,place({arenaId17:id},content))>0);
    }
    const score = (exact ? 200 : 0) + (sameNumber ? 70 : 0) + teamCount*25 + where*12 + (sameClass ? 12 : 0) +
      (difference === 0 ? 20 : difference !== null ? 12-difference : 0);
    return {row,score,exact,likelyHome,shortLabel,knownPair:teamCount===2 && sameClass,missingSite:Boolean(missingSite),siteClass:where>0 && sameClass,
      bothHere:where>0 && sameClass && teamCount===2,independent:sameNumber && (where || teamCount || difference===0) ||
      teamCount === 2 && difference === 0 || where === 2 && sameClass && difference === 0,
      archiveEvidence:(where > 0 && sameClass && (!time || difference === 0) || teamCount === 2 && (!time || difference === 0))};
  }

  function inspect(game,index,content,remoteCache) {
    if (!RefProSchedule.supportsDeb(game)) return {state:'manual'};
    if (!index || !RefProScheduleData.day(game.date)) return {state:'unavailable'};
    if (localKey(game)) return {state:'assigned'};
    const explicit = RefProScheduleData.gameLink(game.officialImportLink17) || RefProScheduleData.gameLink(
      'https://deb-online.live/spielbericht/?gameId=' + encodeURIComponent(game.number || ''));
    const eligible = explicit ? (index.byOfficialId.get(explicit.id) ?? []).filter(row=>RefProScheduleData.linkMatches(explicit,row)) :
      index.byDate.get(game.date) ?? [];
    const window = index.historyWindows?.get(windowFor(game)?.key);
    const archived = window?.state==='available' && window.from && game.date>=window.from && game.date<=window.to;
    const covered = archived || index.coverages.some(window=>game.date>=window.from && game.date<=window.to);
    const local = competition(game), location = place(game,content);
    const options = eligible.filter(row=>row.date===game.date && (row.status!=='Abgesagt' || game.status==='Abgesagt'))
      .map(row=>evidence(game,row,content,local,location,Boolean(explicit),remoteCache)).filter(Boolean)
      .sort((a,b)=>b.score-a.score || a.row.key.localeCompare(b.row.key));
    const [top,second] = options;
    if(index.conflicts && [...index.conflicts.values()].some(list=>Array.isArray(list) &&
        list.some(row=>row.date===game.date && evidence(game,row,content,local,location,false,remoteCache))))
      return {state:'review',choices:options.slice(0,12).map(v=>v.row)};
    if (!top) return {state:covered || explicit && eligible.length ? 'missing' :
      ({queued:'queued',error:'error'}[window?.state] ?? 'unavailable')};
    if(second && options.some(v=>v.missingSite) && !top.exact && !top.independent)
      return {state:'ambiguous',choices:options.slice(0,12).map(v=>v.row),sheetChoices:options.filter(v=>v.siteClass || v.missingSite)
        .sort((a,b)=>Number(b.likelyHome)-Number(a.likelyHome)).map(v=>v.row)};
    if (second && !(top.independent && top.score-second.score>=55)) return {state:'ambiguous',choices:options.slice(0,12).map(item=>item.row),
      sheetChoices:options.filter(v=>v.siteClass).map(v=>v.row)};
    if(top.shortLabel)return {state:'review',choices:[top.row],sheetEvidence:true};
    const coveredMatch = index.coveredKeys.has(top.row.key) || archived && window.games.some(row=>row.key===top.row.key);
    const completeSchedule=(window?.scheduleComplete===true || window?.resultsComplete===true && top.row.status==='Beendet') &&
      window.games.some(row=>row.key===top.row.key && row.date===game.date);
    // A verified, complete group listing with an explicit rink and its
    // registered home club can stand on its own. Never infer a missing site.
    const row=top.row;
    const homeListing=!second && top.siteClass && row.status==='Beendet' && row.venue && row.city &&
      (game.imported181 || game.historyImport17 || game.excelId) &&
      window?.completeDivisions?.includes(row.scheduleSource) &&
      window.games.some(r=>r.key===row.key && r.date===game.date && r.scheduleSource===row.scheduleSource) &&
      RefProClubs.resolve(row.home,row.league,content)?.arenaIds?.some(arenaId17=>
        sameSite(game,{arenaId17},content) && sameSite(row,{arenaId17},content));
    const authorized = homeListing || top.exact || top.bothHere && !second ||
      top.knownPair && top.missingSite && !second && (coveredMatch || index.rollingKeys.has(top.row.key)) ||
      completeSchedule && top.siteClass && !second || top.independent && (coveredMatch || index.rollingKeys.has(top.row.key)) ||
      coveredMatch && top.archiveEvidence;
    return authorized && top.row.key !== game.historyOfficialDismissed17 ?
      {state:'matched',row:top.row,choices:[top.row]} : {state:'review',choices:[top.row],sheetEvidence:!!top.archiveEvidence,needsSite:top.missingSite,completeArchive:!!(coveredMatch || completeSchedule)};
  }

  function possibleDuplicate(game,candidate,content) {
    if (game.date!==candidate.date || game.home && game.away && candidate.home && candidate.away) return false;
    if (game.time && candidate.time && game.time!==candidate.time) return false;
    if (game.number && candidate.number && numberKey(game.number)!==numberKey(candidate.number)) return false;
    const a=competition(game), b=competition(candidate);
    if (['age','division','group','region','org','level'].some(key=>a[key] && b[key] && a[key]!==b[key])) return false;
    for (const side of ['home','away']) {
      if (!known(game[side]) || !known(candidate[side])) continue;
      const name = row=>RefProClubs.resolve(row[side],row.league,content)?.id ?? norm(row[side]);
      if (name(game)!==name(candidate)) return false;
    }
    return locationMatch(place(game,content),place(candidate,content))>0 &&
      Boolean(game.time && candidate.time || a.age && a.age===b.age || a.level && a.level===b.level);
  }

  function apply(game,row,content,checked) {
    if (!RefProSchedule.supportsDeb(game) || localKey(game)) return game;
    const official = RefProSchedule.apply(game,row,content,{checked});
    const next = {...game};
    for (const key of tracked) {
      if (['league','competitionPhase17'].includes(key) && game.competitionEdited17) continue;
      if (['result15','deb16'].includes(key)) continue;
      if (known(game[key]) && !['officialKey17','officialId15','officialLeague17','officialPending17'].includes(key)) continue;
      if (official[key] !== undefined) next[key] = official[key];
    }
    if (!known(next.home)) next.home = row.home;
    if (!known(next.away)) next.away = row.away;
    if (!known(next.time) && row.time) next.time = row.time;
    if (!known(next.number) && row.number) next.number = row.number;
    next.deb16 = {...official.deb16,officialStatus:row.status};
    // Historic pay and attendance stay separate from the published game status.
    if (row.status==='Beendet' && !game.resultManual15 && official.result15) next.result15 = official.result15;
    const changes = tracked.flatMap(key=>RefProData.equal(next[key],game[key]) ? [] :
      [{key,before:game[key] ?? null,had:game[key] !== undefined,after:next[key] ?? null}]);
    return {...next,historyOfficial17:{key:row.key,changes}};
  }

  // An assignment may have been linked before its final was available, then left the rolling feed.
  function supplement(game,index,content){
    const key=localKey(game);
    if(!key||game.officialRecheck17||index.conflicts.has(key))return game;
    const window=index.historyWindows?.get(windowFor(game)?.key);
    if(window?.state!=='available'||!window.from||game.date<window.from||game.date>window.to)return game;
    const rows=window.games.filter(r=>r.key===key);
    if(rows.length!==1)return game;
    const row=rows[0];
    if(row.status!=='Beendet'||!row.report||row.date!==game.date||game.officialId15&&row.id!==game.officialId15||
       ['home','away'].some(side=>known(game[side])&&!RefProSchedule.teamMatch(game[side],row,side,content)))return game;
    const candidate=RefProSchedule.apply(game,row,content,{});
    const next={...game};
    if(!game.resultManual15&&!RefProSchedule.complete(game)&&RefProSchedule.complete(candidate))next.result15=candidate.result15;
    if(!game.crewManual181&&!game.colleagues&&candidate.colleagues){
      next.colleagues=candidate.colleagues;
      next.crewSource181=candidate.crewSource181;
      if(candidate.officialRole181 && !game.officialRole181)next.officialRole181=candidate.officialRole181;
    }
    if(RefProData.equal(next,game))return game;
    // Keep an earlier reversible assignment reversible, including its later additions.
    const record=game.historyOfficial17;
    if(record?.key===key&&Array.isArray(record.changes)){
      const changes=record.changes.slice();
      for(const field of ['result15','colleagues','crewSource181','officialRole181']){
        if(RefProData.equal(game[field],next[field]))continue;
        const i=changes.findIndex(x=>x.key===field);
        if(i<0)changes.push({key:field,before:game[field]??null,had:game[field]!==undefined,after:next[field]});
        else if(RefProData.equal(game[field],changes[i].after))changes[i]={...changes[i],after:next[field]};
      }
      next.historyOfficial17={...record,changes};
    }
    return next;
  }

  function undo(game) {
    const record = game.historyOfficial17;
    if (!record) return game;
    const next = {...game,historyOfficialDismissed17:record.key};
    for (const {key,had,before,after} of record.changes) {
      if (game.crewManual181 && ['colleagues','crewSource181','officialRole181'].includes(key) || !tracked.includes(key) || !RefProData.equal(next[key] ?? null,after) || key === 'result15' && game.resultManual15) continue;
      if (had) next[key] = before;
      else delete next[key];
    }
    delete next.historyOfficial17;
    return next;
  }

  function sameSite(game,row,content) {
    return locationMatch(place(game,content),place(row,content))>0;
  }
  return {inspect,sameSite,apply,supplement,undo,localKey,possibleDuplicate,windowFor};
})();
