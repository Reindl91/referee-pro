globalThis.RefProEasyRef = (() => {
  const identity = ['date', 'time', 'home', 'away', 'league', 'number', 'role', 'system', 'competitionPhase17', 'season'];
  const feeFields = ['date', 'season', 'league', 'role', 'system', 'competitionPhase17'];
  const location = ['venue', 'calendarLocation', 'address', 'address17', 'city', 'arenaId17'];
  const categories = [...identity, ...location, 'status', 'calendarDescription17', 'colleagues'];
  const value = input => input ?? '';
  const same = (left, right) => RefProData.equal(value(left), value(right));
  const own = (obj, key) => Boolean(obj && Object.hasOwn(obj, key));
  const review = labels => [...new Set(labels)].join(' · ');
  const displayFields = {date:'Datum', time:'Beginn', home:'Heimteam', away:'Gastteam', league:'Liga', number:'Spielnummer',
    role:'Funktion', system:'System', competitionPhase17:'Phase', season:'Saison', status:'Status', venue:'Spielstätte',
    calendarLocation:'Spielstätte', address:'Stadionadresse', address17:'Stadionadresse', city:'Spielort', arenaId17:'Spielstätte'};
  const mark = row => Object.fromEntries(categories.map(key => [key, value(row[key])]));

  async function feedKey(link) {
    const bytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(link));
    return Array.from(new Uint8Array(bytes), byte=>byte.toString(16).padStart(2,'0')).join('');
  }

  function missingAssignments(rows, games, feed, day) {
    if (!feed || !rows.length) return [];
    const dates = rows.map(row=>RefProScheduleData.day(row.date)).filter(Boolean).sort();
    if (!dates.length) return [];
    const present = new Set(rows.map(row=>row.uid));
    return games.filter(game=>game.calendarFeed17===feed && game.calendarUid && !present.has(game.calendarUid) &&
      game.date>=day && game.date>=dates[0] && game.date<=dates.at(-1) &&
      !['Abgesagt','Abgelehnt','Absolviert'].includes(game.status) && game.result15?.status!=='Beendet');
  }

  function currentEvents(rows) {
    const store = new Map();
    for (const row of rows) {
      const current = store.get(row.uid);
      if (!current) { store.set(row.uid, {row, ambiguous: false}); continue; }
      const sequence = (Number(row.sequence17) || 0) - (Number(current.row.sequence17) || 0);
      if (sequence > 0) store.set(row.uid, {row, ambiguous: false});
      else if (!sequence && !same(mark(row), mark(current.row))) current.ambiguous = true;
    }
    return [...store.values()];
  }

  function compare(row, game, protect) {
    const patch = {}, changes = [], blocked = [];
    const baseline = game.calendar17Original;
    const finished = game.status === 'Absolviert' || game.result15?.status === 'Beendet';
    const fixedFee = protect(game);
    function check(key, current, previous, incoming) {
      if (same(current, incoming) || same(previous, incoming) || !own(row, key) || !value(incoming) && key !== 'status') return;
      const field = displayFields[key];
      if (field) changes.push(field);
      const locksFee = key !== 'date' && feeFields.includes(key);
      if (finished || locksFee && fixedFee || !same(current, previous) && value(current)) {
        if (field) blocked.push(field);
      } else patch[key] = incoming;
    }
    for (const key of identity) {
      if (key === 'league' && /^unbekannt$/i.test(row.league || '')) continue;
      if (own(baseline, key)) check(key, game[key], baseline[key], row[key]);
      else if (!value(game[key]) && value(row[key]) && !finished &&
          !(fixedFee && key !== 'date' && feeFields.includes(key))) patch[key] = row[key];
      else if (!baseline && value(row[key]) && !same(game[key], row[key])) blocked.push(displayFields[key]);
    }
    if (!finished && (row.status === 'Abgesagt' && !['Abgesagt', 'Abgelehnt'].includes(game.status) ||
        baseline?.status === 'Abgesagt' && row.status === 'Eingeteilt' && game.status === 'Abgesagt')) {
      patch.status = row.status;
      changes.push('Status');
    }
    const moved = row.calendarLocation && own(baseline, 'calendarLocation') && !same(baseline.calendarLocation, row.calendarLocation);
    const locationChanged = moved || location.some(key => value(row[key]) && own(baseline, key) && !same(baseline[key], row[key]));
    const locallyChanged = location.some(key => own(baseline, key) && !same(game[key], baseline[key]) && !same(game[key], row[key])) ||
      !baseline && location.some(key => value(game[key]) && value(row[key]) && !same(game[key], row[key]));
    if (locationChanged) changes.push('Spielstätte');
    if ((locationChanged || !game.address && row.address) && !finished && !locallyChanged) {
      for (const key of location) if (moved || value(row[key])) patch[key] = value(row[key]);
    } else if (locationChanged && (finished || locallyChanged)) blocked.push('Spielstätte');
    if (!finished && row.calendarDescription17 && !same(game.calendarDescription17, row.calendarDescription17)) {
      // The feed description is separate from the user's notes.
      patch.calendarDescription17 = row.calendarDescription17;
    }
    if(row.colleagues && !game.crewManual181 && !game.crewSource181 &&
       !same(row.colleagues,game.colleagues) && (!game.colleagues || same(game.colleagues,baseline?.colleagues)) &&
       row.date===game.date && same(game.home,row.home) && same(game.away,row.away)){
      changes.push('Gespann');
      patch.colleagues=row.colleagues;
    }
    const updated = categories.filter(key => key in patch || same(game[key], row[key]));
    const newBaseline = {...baseline, ...Object.fromEntries(updated.map(key => [key, value(row[key])]))};
    return {patch, changes, blocked: blocked.filter(Boolean), baseline: newBaseline};
  }

  function plan(rows, games, content, officialMatch = () => null, protect = RefProFees.protectedFee) {
    const actions = [], pending = [...games];
    const gameIds = new Map();
    for (const game of games) {
      if (!game.calendarUid) continue;
      const matches = gameIds.get(game.calendarUid) ?? [];
      matches.push(game);
      gameIds.set(game.calendarUid, matches);
    }
    for (const {row, ambiguous} of currentEvents(rows)) {
      const exact = gameIds.get(row.uid) ?? [];
      if (ambiguous || exact.length > 1) {
        actions.push({row, kind:'review', blocked:['Mehrdeutige EasyRef-Eintragung']});
        continue;
      }
      if (exact.length === 1) {
        const game = exact[0];
        if (row.sequence17 < game.calendarSequence17) {
          actions.push({row, game, kind:'existing'});
          continue;
        }
        const diff = compare(row, game, protect);
        actions.push({row, game, kind:diff.changes.length || diff.blocked.length || Object.keys(diff.patch).length ? 'changed' : 'existing', ...diff});
        continue;
      }
      const official = officialMatch(row);
      const byId = official ? pending.filter(candidate => officialMatch(candidate) === official) : [];
      const candidates = byId.length ? byId : RefProImport.duplicates(row, pending, content).filter(candidate => {
        const existing = officialMatch(candidate);
        if (official && existing) return official === existing;
        return ['home', 'away'].every(side => {
          const age = value => /\bu\s?(7|9|11|13|15|17|20|23)\b/i.exec(RefProClubs.norm(value))?.[1];
          const present = age(row[side]), previous = age(candidate[side]);
          return !present || !previous || present === previous;
        });
      });
      const uncertain = games.some(game => game.excelId && !game.calendarUid && game.date === row.date &&
        !(game.home && game.away) && (!game.city || !row.city || RefProClubs.norm(game.city) === RefProClubs.norm(row.city)));
      if (candidates.length === 1 && candidates[0].id) {
        const candidate = candidates[0];
        const alreadyLinked = Boolean(candidate.calendarUid || actions.some(action => action.game?.id === candidate.id && action.link));
        const strong = (!candidate.time || !row.time || candidate.time === row.time || official && officialMatch(candidate) === official ||
          candidate.number && row.number && String(candidate.number) === String(row.number));
        actions.push({row, game:candidate, kind:!alreadyLinked && !strong ? 'review' : 'existing', link:!alreadyLinked && strong,
          blocked:!alreadyLinked && !strong ? ['Zeit weicht vom vorhandenen Spiel ab'] : []});
      } else if (candidates.length || uncertain) {
        actions.push({row, kind:candidates.length === 1 && !candidates[0].id ? 'existing' : 'review',
          blocked:candidates.length > 1 || uncertain ? ['Mögliche Dublette prüfen'] : []});
      } else if (row.status !== 'Abgesagt') {
        pending.push(row);
        actions.push({row, kind:'new'});
      }
    }
    return actions;
  }

  function selected(action) {
    return action.kind === 'new' || action.kind === 'changed' && Object.keys(action.patch ?? {}).length > 0;
  }

  function apply(actions, games, setupGame, content, newFee, protect = RefProFees.protectedFee, feed) {
    const updated = new Map(games.map(game => [game.id, game]));
    const count = {added:0, changed:0, linked:0};
    const origin = feed ? {calendarFeed17:feed} : {};
    for (const entry of actions) {
      if (entry.kind === 'new') {
        const game = setupGame(entry.row);
        updated.set(game.id, {...game,...origin,calendarUid:entry.row.uid,
          calendarSequence17:entry.row.sequence17 ?? 0,calendar17Original:mark(entry.row)});
        count.added++;
      } else if (entry.kind === 'changed' && selected(entry)) {
        const old = updated.get(entry.game.id);
        const game = RefProClubs.associate({...old,...entry.patch}, content);
        if (old.officialId15 && ['date','time','home','away','number'].some(key => key in entry.patch)) game.officialRecheck17 = true;
        if (newFee && !protect(old) && feeFields.some(key => key in entry.patch)) {
          const proposed = newFee({...game,tariff:''});
          Object.assign(game, {tariff:proposed.tariff, fee:proposed.fee, feeSource:proposed.feeSource});
        }
        updated.set(old.id, {...game,...origin,calendarSequence17:entry.row.sequence17 ?? 0,calendar17Original:entry.baseline});
        count.changed++;
      } else if (entry.link) {
        const old = updated.get(entry.game.id);
        const baseline = Object.fromEntries(categories.filter(key => same(old[key], entry.row[key])).map(key => [key,value(old[key])]));
        updated.set(old.id,{...old,...origin,calendarUid:entry.row.uid,calendarSequence17:entry.row.sequence17 ?? 0,calendar17Original:baseline});
        count.linked++;
      }
    }
    return {games:[...updated.values()], count};
  }

  const category = {new:'Neu', changed:'Geändert', existing:'Vorhanden', review:'Prüfen'};
  const setup = row => {
    const {uid, sequence17, ...game} = row;
    const proposed = autoFee(game);
    return {...game, ...proposed, id:id(), personalStatus15:'pending', rate:0, cost:db.profile.cost, km:null, extra:0,
      actualExtra:baseCosts12(), paid:false, paymentState:'Unbekannt'};
  };

  function updateSelection(form) {
    const boxes = [...form.querySelectorAll('input[name=pick]')];
    const chosen = boxes.filter(box=>box.checked).length;
    const button = form.querySelector('[data-easyref-submit]');
    button.disabled = !chosen;
    const newBoxes = boxes.filter(box=>box.dataset.newGame==='true');
    const allNew = newBoxes.length && chosen===newBoxes.length && newBoxes.every(box=>box.checked);
    button.textContent = chosen === boxes.length ? 'Alle übernehmen' : allNew ? 'Alle neuen übernehmen' : 'Auswahl übernehmen';
    form.querySelector('[data-easyref-selected]').textContent = chosen + ' ausgewählt';
  }

  function showChoice(select) {
    const raw = calendarPending.find(row => 'official:' + row.uid === select.name);
    if (!raw) return;
    const row = RefProOfficial.candidates(raw).choices?.find(item => item.key === select.value);
    const game = row ? RefProOfficial.review(raw, row) : raw;
    const card = select.closest('.rp17-easyref-row');
    card.querySelector('[data-easyref-teams]').innerHTML = RP17ClubsFor(game, 'import');
    card.querySelector('[data-easyref-official]').textContent = row ?
      [RefProOfficial.label(row), game.fee != null ? money(game.fee) : 'Besetzung für Honorar prüfen'].join(' · ') : '';
  }

  function officialActions(rows) {
    const answers = new WeakMap();
    const answer = game => {
      if (!answers.has(game)) answers.set(game, RefProOfficial.candidates(game));
      return answers.get(game);
    };
    return plan(rows, db.games, central15, game => !RefProSchedule.supportsDeb(game) ? null : game.officialKey17 ||
      (game.officialId15 ? 'deb-online.live:' + game.officialId15 : answer(game).row?.key), RefProAssignments.locked).map(action => {
      const official = answer(action.game?.officialId15 ? action.game : action.row);
      if (action.kind === 'new' && official.state === 'duplicate') return {...action, official, kind:'existing'};
      return {...action, official};
    });
  }

  function preview(rows, options = {}) {
    const actions = officialActions(rows);
    const counter = kind => actions.filter(action => action.kind === kind).length;
    const history = RP17Trips.historicalRoutes(db, central15?.venues ?? [], completed);
    const missing = options.fresh ? missingAssignments(rows,db.games,options.feed,today()) : [];
    const cancellations = actions.filter(action=>action.row.status==='Abgesagt' && action.game && action.game.status!=='Abgesagt').length;
    const summary = counter('new') + ' neu · ' + counter('existing') + ' vorhanden · ' + counter('changed') +
      ' geändert' + (cancellations ? ' · ' + cancellations + ' abgesagt' : '') +
      (missing.length ? ' · ' + missing.length + ' im Abruf nicht enthalten' : '') +
      (counter('review') ? ' · ' + counter('review') + ' zu prüfen' : '');
    const cards = actions.map(action=>{
      const source = action.row;
      const official = action.official;
      const g = official.state === 'matched' ? RefProOfficial.review(source, official.row) : source;
      const fees = action.kind === 'new' && (g.officialId15 || !RefProSchedule.supportsDeb(g)) ? autoFee(g) : null;
      const proposal = RP17Trips.knownRoute(db, RP17Trips.identify(g, central15?.venues ?? []), history);
      const controls = selected(action) ? '<input type="checkbox" name="pick" value="' + esc(g.uid) + '"' +
        (action.kind==='new' ? ' data-new-game="true" checked' : '') + ' aria-label="' +
        esc([source.home,source.away].join(' – ')) + ' übernehmen">' : '';
      const summaries = [g.officialLeague17 || (g.league!=='Unbekannt' && g.league) || 'Spielplanabgleich offen',
        g.venue || g.city, fees?.fee!=null ? money(fees.fee) : fees ? 'Honorar prüfen' : '',
        proposal && !proposal.review && !proposal.alternatives?.length ? 'Streckenvorschlag ' + proposal.totalKm + ' km' : ''].filter(Boolean).join(' · ');
      const options = action.kind === 'new' && official.choices?.length ? '<label>Offizielles Spiel auswählen<select onchange="RefProEasyRef.showChoice(this)" name="official:' +
        esc(source.uid) + '"><option value="">Später zuordnen</option>' + official.choices.map(row => '<option value="' +
          esc(row.key) + '">' + esc(RefProOfficial.label(row)) + '</option>').join('') + '</select></label><small data-easyref-official aria-live="polite"></small>' : '';
      return '<div class="rp17-easyref-row"><label>' + controls + '<span><strong data-easyref-teams>' + RP17ClubsFor(g, 'import') + '</strong><small>' +
        esc([date(g.date), g.time, summaries].filter(Boolean).join(' · ')) +
        '</small></span><span class="pill">' + (source.status==='Abgesagt' ? 'Abgesagt' : category[action.kind]) + '</span></label>' + options +
        (action.changes?.length ? '<small>Änderungen in EasyRef · ' + esc(review(action.changes)) + '</small>' : '') +
        (action.blocked?.length ? '<small>Zur Prüfung · ' + esc(review(action.blocked)) + '</small>' : '') + '</div>';
    }).join('');
    const absent = missing.map(game=>'<div class="rp17-easyref-row"><strong>' + RP17ClubsFor(game,'import') +
      '</strong><small>' + esc([date(game.date),game.time,game.league,game.venue||game.city].filter(Boolean).join(' · ')) +
      '</small><p>Im aktuellen Abruf nicht enthalten. Die Einteilung bleibt gespeichert.</p></div>').join('');
    show('<h2>EasyRef-Einteilungen prüfen</h2><p data-easyref-counts>' + esc(summary) + '</p>' +
      '<form onsubmit="applyCalendar(event)" onchange="RefProEasyRef.updateSelection(this)"><div class="rp17-easyref-list">' +
      (cards || '<p>Keine übernehmbaren Einteilungen gefunden.</p>') + absent + '</div><div class="row rp17-easyref-actions">' +
      '<button data-easyref-submit>Alle übernehmen</button><span data-easyref-selected role="status"></span>' +
      '<button type="button" class="secondary" onclick="closeModal()">Abbrechen</button></div></form>' +
      '<button type="button" class="secondary" onclick="repairExisting(true)">Ortsnamen und Schreibweisen prüfen</button>');
    updateSelection($('#modal form'));
  }

  function persist(chosen, actions, selections = new Map(), feed) {
    const before = db.games;
    const beforeConflicts = db.calendar17Conflicts;
    const claims = new Set(before.flatMap(game => [game.officialKey17,
      !game.officialKey17 && game.officialId15 && 'deb-online.live:' + game.officialId15]).filter(Boolean));
    const matches = new Map();
    const accepted = chosen.filter(action => {
      if (action.kind !== 'new') return true;
      const key = selections.get(action.row.uid);
      const row = action.official.state === 'matched' ? action.official.row : action.official.choices?.find(choice => choice.key === key);
      if (row && claims.has(row.key)) return false;
      if (row) { claims.add(row.key); matches.set(action.row.uid, row); }
      return true;
    });
    const next = apply(accepted, before, row => {
      const game = setup(RefProSchedule.supportsDeb(row) ? {...row,officialPending17:true} : row);
      const match = matches.get(row.uid);
      return match ? {...RefProOfficial.review(game, match), id:RefProScheduleData.localOfficialId(match) || game.id,
        ...(selections.get(row.uid) ? {officialSelection17:'manual'} : {})} : game;
    }, central15, autoFee, RefProAssignments.locked,feed);
    const conflicts = actions.filter(action => action.blocked?.length).map(action=>action.row.uid);
    db.games = next.games;
    db.calendar17Conflicts = [...new Set(conflicts)];
    if (!save()) {
      db.games = before;
      if (beforeConflicts === undefined) delete db.calendar17Conflicts;
      else db.calendar17Conflicts = beforeConflicts;
      return null;
    }
    RP17Trips.useSaved();
    RefProArenas.submit(accepted.map(action => action.row));
    return next.count;
  }

  function commit(event, rows, preview = {}) {
    event.preventDefault();
    if (preview.accepts && !preview.accepts()) return;
    const form = new FormData(event.currentTarget);
    const picks = new Set(form.getAll('pick'));
    if (!picks.size) return;
    const actions = officialActions(rows);
    const chosen = actions.filter(action=>picks.has(action.row.uid) && selected(action) || action.link || action.blocked?.length && !selected(action));
    const count = persist(chosen, actions, new Map([...picks].map(uid => [uid, form.get('official:' + uid)])),preview.feed);
    if (!count) return;
    closeModal();
    RP17Features.setCalendarSummary(count, actions.filter(action=>action.blocked?.length).length);
    go('Spiele');
    if (count.added) {
      const newDate = chosen.some(action=>action.kind==='new' && action.row.date>=today());
      RP17Features.pickView('gameTab',newDate?'next':'past');
    }
    RP17Setup.ready();
    RP17Features.syncOfficial();
  }

  return {feedKey,missingAssignments,plan,apply,mark,selected,preview,updateSelection,showChoice,commit};
})();
