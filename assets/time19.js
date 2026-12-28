globalThis.RefProTime = (() => {
  const numeric = (value, max = 1440) => {
    const n = RefProData.number(value);
    return n === null || n < 0 || n > max ? null : n;
  };
  const time = value => {
    const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value ?? '');
    return match ? Number(match[1]) * 60 + Number(match[2]) : null;
  };
  const range = (start, end) => start === null || end === null ? null : end - start + (end < start ? 1440 : 0);
  const classification = game => RefProFees.context(game)?.competition || game.league || '';
  function defaults(league) {
    if (/\bOberliga\b/i.test(league)) return {before:90,duration:135};
    if (/\b(?:Nachwuchs|DNL|U\s*(?:7|9|11|13|15|17|20|21|23))\b/i.test(league)) return {before:60,duration:120};
    return {};
  }
  function plan(game, profile) {
    const league = classification(game);
    const custom = profile?.timeClasses19?.[league];
    const timing = game.timePlan19;
    const standard = RefProFees.isDel2(game) ? {} : defaults([league,game.competitionAge17,game.deb16?.age].filter(Boolean).join(' '));
    const before = numeric(timing?.before) ?? numeric(custom?.before) ?? standard.before ?? null;
    const duration = numeric(timing?.duration) ?? numeric(custom?.duration) ?? standard.duration ?? null;
    const start = time(game.time);
    const arrival = start === null || before === null ? null : start - before;
    const end = start === null || duration === null ? null : start + duration;
    const route = game.trip17NeedsReview ? {} : game.route17;
    const out = numeric(route?.outboundMinutes), back = numeric(route?.inboundMinutes);
    const travel = out !== null && back !== null ? out + back :
      game.trip17NeedsReview ? null : numeric(RefProData.estimateMinutes(game));
    const arena = before === null || duration === null ? null : before + duration;
    return {start, arrival, end, travel, arena,
      departure: out === null || arrival === null ? null : arrival - out,
      home: back === null || end === null ? null : end + back,
      total: travel === null || arena === null ? null : travel + arena};
  }

  function assignmentPhase(game, profile, now = Date.now()) {
    if (['Abgesagt','Abgelehnt','Verschoben'].includes(game.status) ||
        ['Abgesagt','Abgebrochen','Verschoben'].includes(game.result15?.status)) return 'excluded';
    if (game.status === 'Absolviert' || game.personalStatus15 === 'confirmed' || game.result15?.status === 'Beendet')
      return 'finished';
    if (game.result15?.status === 'Läuft') return 'playing';
    const currentDay = RefProScheduleData.berlinDay(now);
    const start = RefProScheduleData.time(game.time) && RefProScheduleData.startAt(game);
    if (!start) return game.date > currentDay ? 'before' : game.date < currentDay ? 'awaiting' : 'unknown';
    if (start > now) return 'before';
    if (game.timeActual19?.end) {
      const actualEnd = RefProScheduleData.startAt({...game,time:game.timeActual19.end});
      const followingDay = new Date(Date.parse(game.date + 'T00:00:00Z') + 86400_000).toISOString().slice(0,10);
      const end = actualEnd < start ? RefProScheduleData.startAt({date:followingDay,time:game.timeActual19.end}) : actualEnd;
      if (end <= now) return 'awaiting';
    }
    const p = plan(game,profile);
    return p.end !== null && p.start !== null && start + (p.end - p.start) * 60_000 > now ? 'playing' : 'awaiting';
  }

  // Accepted assignments count after the event; personal/fee confirmation remains independent.
  function statisticsState(game, profile, now = Date.now()) {
    const phase = assignmentPhase(game,profile,now);
    if (phase === 'excluded') return 'excluded';
    const day = RefProScheduleData.berlinDay(now);
    if (game.pendingCalendar14 || game.status === 'Angefragt')
      return phase === 'before' ? 'future' : phase === 'playing' ? 'live' : phase === 'unknown' ? 'unknown' : 'unconfirmed';
    if (game.status === 'Absolviert' || game.personalStatus15 === 'confirmed' ||
        ((game.historyImport17 || game.excelId) && game.date < day)) return 'done';
    if (phase === 'before') return 'future';
    if (phase === 'playing') return 'live';
    if (phase === 'unknown') return 'unknown';
    if (['Eingeteilt','Zugesagt'].includes(game.status)) {
      if (phase === 'finished' || (phase === 'awaiting' && game.date < day)) return 'done';
      if (phase === 'awaiting') {
        const p = plan(game,profile);
        if (game.timeActual19?.end || (p.start !== null && p.end !== null)) return 'done';
      }
    }
    if (game.date < day && !game.calendarUid && !game.personalStatus15) return 'done';
    return 'unconfirmed';
  }

  function nextAssignment(games, profile, now = Date.now()) {
    return games.filter(game => ['Eingeteilt','Zugesagt'].includes(game.status) && !game.pendingCalendar14 &&
      RefProScheduleData.time(game.time) && assignmentPhase(game,profile,now) === 'before')
      .sort((a,b) => RefProScheduleData.startAt(a)-RefProScheduleData.startAt(b))[0];
  }

  function actual(game) {
    const departure = time(game.depart), home = time(game.returnTime);
    const arrival = time(game.timeActual19?.arrival), end = time(game.timeActual19?.end);
    const total = numeric(game.hours,48), arena = range(arrival,end);
    const full = total === null ? range(departure,home) : total * 60;
    const arenaStart = arrival !== null && departure !== null && arrival < departure ? arrival + 1440 : arrival;
    const driving = arena !== null && full !== null && arena <= full ? full - arena : null;
    return {departure, home:home !== null && departure !== null && home < departure ? home + 1440 : home,
      arrival:arenaStart, end:arenaStart === null || arena === null ? null : arenaStart + arena,
      total:full, arena, travel:driving};
  }

  function union(intervals) {
    let length = 0, edge = -Infinity;
    for (const [start,end] of intervals.sort((a,b) => a[0]-b[0])) {
      length += Math.max(0, end - Math.max(start,edge));
      edge = Math.max(end,edge);
    }
    return length;
  }

  function summarize(rows, profile, recorded = false, expenses = []) {
    const eligible = rows.filter(({game}) => !['Abgesagt','Abgelehnt','Verschoben'].includes(game.status) &&
      !['Abgesagt','Verschoben'].includes(game.result15?.status));
    const prepared = eligible.map(row => ({...row, timing:recorded ? actual(row.game) : plan(row.game,profile)}));
    const buckets = new Map(), overlapping = new Map();
    for (const row of prepared.sort((a,b) => (a.timing.arrival ?? Infinity) - (b.timing.arrival ?? Infinity))) {
      const game = row.game;
      let key = game.routeGroup ? JSON.stringify([game.date,game.routeGroup]) : game.id;
      const {arrival,end} = row.timing;
      // Only link unmarked trips with the same verified origin and destination and overlapping attendance.
      if (!game.routeGroup && game.trip17Auto17 && !game.trip17NeedsReview && game.trip17Origin &&
          game.route17?.destination && arrival !== null && end !== null) {
        const route = JSON.stringify([game.date,game.trip17Origin,game.route17.destination]);
        const last = overlapping.get(route);
        if (last && last.end >= arrival) {
          key = last.key;
          last.end = Math.max(last.end,end);
        } else overlapping.set(route,{key,end});
      }
      if (!buckets.has(key)) buckets.set(key,[]);
      buckets.get(key).push(row);
    }
    let total = 0, arena = 0, travel = 0, known = 0, arenaKnown = 0, travelKnown = 0;
    let gross = 0, net = 0, grossTime = 0, netTime = 0;
    for (const bucket of buckets.values()) {
      const timings = bucket.map(row => row.timing);
      const joint = timings.length > 1;
      const intervals = timings.filter(item => item.arrival !== null && item.end !== null);
      const jointArena = intervals.length === timings.length ? union(intervals.map(item => [item.arrival,item.end])) : null;
      const anchor = bucket.find(row => (row.km ?? 0) > 0 && row.timing.travel !== null) ||
        bucket.find(row => (row.km ?? 0) > 0) || bucket[0];
      const drive = joint ? anchor.timing.travel : timings[0].travel;
      const atArena = joint ? jointArena : timings[0].arena;
      const full = joint ? atArena === null || drive === null ? null : atArena + drive : timings[0].total;
      if (atArena !== null) {arena += atArena; arenaKnown++;}
      if (drive !== null) {travel += drive; travelKnown++;}
      if (full === null) continue;
      total += full;
      known += bucket.length;
      if (full <= 0 || !bucket.every(row => row.gross !== null)) continue;
      const fee = bucket.reduce((value,row) => value + row.gross,0);
      gross += fee;
      grossTime += full;
      if (anchor.calculatedTravel !== null && bucket.every(row => row.other !== null)) {
        const ids = new Set(bucket.map(row => row.game.id));
        const extra = expenses.filter(item => ids.has(item.gameId) && !item.importTravelExpense17)
          .reduce((sum,item) => sum + (RefProData.number(item.amount) ?? 0),0);
        net += fee - anchor.calculatedTravel - bucket.reduce((sum,row) => sum + row.other,0) - extra;
        netTime += full;
      }
    }
    return {total:known ? total : null, arena:arenaKnown ? arena : null, travel:travelKnown ? travel : null,
      average:known ? total / known : null, missing:eligible.length - known,
      grossHourly:grossTime ? gross * 60 / grossTime : null, netHourly:netTime ? net * 60 / netTime : null};
  }

  function profileFields(profile, games, fees) {
    const leagues = [...new Set([...(fees ?? []).map(item => item.key), ...games.map(classification),
      ...Object.keys(profile.timeClasses19 ?? {})])].filter(Boolean).sort(RefProFees.compareClasses);
    return '<details><summary>Planungszeiten je Spielklasse</summary>' + leagues.map(league => {
      const names = 'timeClass19:' + league + ':';
      const stored = profile.timeClasses19?.[league] ?? {};
      const standard = defaults(league);
      return '<details><summary>' + esc(league) + '</summary><div class="rp17-fields">' +
        minuteField('Vor Ort vor Beginn (Minuten)',names+'before',stored.before,standard.before) +
        minuteField('Voraussichtliche Spieldauer (Minuten)',names+'duration',stored.duration,standard.duration) + '</div></details>';
    }).join('') + '</details>';
  }

  function minuteField(label, key, value, fallback) {
    return field(label,key,value,'number','min="0" max="1440" step="1"' +
      (fallback === undefined ? '' : ' placeholder="' + fallback + '"'));
  }
  function saveProfile(values) {
    const entries = new Map();
    for (const key of Object.keys(values).filter(key => key.startsWith('timeClass19:'))) {
      const league = key.slice(12,key.lastIndexOf(':'));
      const value = numeric(values[key]);
      if (value !== null) entries.set(league,{...entries.get(league),[key.slice(key.lastIndexOf(':') + 1)]:value});
      delete values[key];
    }
    values.timeClasses19 = Object.fromEntries(entries);
  }
  function gameFields(game) {
    return '<details class="rp17-editor-group"><summary>Planungszeiten und tatsächliche Stadionzeiten</summary><div class="rp17-fields">' +
      minuteField('Vor Ort vor Beginn (Minuten, optional)','timeBefore19',game.timePlan19?.before) +
      minuteField('Voraussichtliche Spieldauer (Minuten, optional)','timeDuration19',game.timePlan19?.duration) +
      field('Tatsächliche Ankunft im Stadion','timeArrival19',game.timeActual19?.arrival,'time') +
      field('Tatsächliches Spielende','timeEnd19',game.timeActual19?.end,'time') + '</div></details>';
  }
  function saveGame(game, form) {
    const e = form.elements;
    game.timePlan19 = {before:numeric(e.timeBefore19.value),duration:numeric(e.timeDuration19.value)};
    game.timeActual19 = {arrival:e.timeArrival19.value,end:e.timeEnd19.value};
    for (const key of ['timeBefore19','timeDuration19','timeArrival19','timeEnd19']) delete game[key];
  }

  function duration(minutes) {
    if (minutes === null) return 'Offen';
    const value = Math.round(minutes);
    const hours = Math.floor(value/60);
    return [hours && hours + ' Std.', (value % 60 || !hours) && (value % 60) + ' Min.'].filter(Boolean).join(' ');
  }
  function clock(minutes) {
    if (minutes === null) return 'Offen';
    const rounded = Math.round(minutes), day = Math.floor(rounded / 1440);
    const local = rounded - day * 1440;
    const pad = v => String(v).padStart(2,'0');
    return pad(Math.floor(local/60)) + ':' + pad(local%60) + (day ? day === -1 ? ' (Vortag)' : ' (+' + day + ' Tag)' : '');
  }

  function panel(game) {
    if (['Abgesagt','Abgelehnt'].includes(game.status)) return '';
    const p = plan(game,db.profile), recorded = actual(game);
    const fields = [['Abfahrt zu Hause',clock(p.departure)],['Ankunft im Stadion',clock(p.arrival)],
      ['Spielbeginn',clock(p.start)],['Voraussichtliches Spielende',clock(p.end)],['Ankunft zu Hause',clock(p.home)],
      ['Fahrzeit',duration(p.travel)],['Gesamtabwesenheit',duration(p.total)]];
    return '<details class="rp17-secondary-actions"><summary>Zeitplanung · ' + esc(duration(p.total)) + '</summary>' +
      '<dl class="rp17-game-summary">' + fields.map(([label,value]) => '<div><dt>' + label + '</dt><dd>' + esc(value) + '</dd></div>').join('') +
      '</dl>' + (p.total === null ? '<p class="muted">Für die Planung fehlen Fahrzeiten oder Spielklassenvorgaben.</p>' : '') +
      (recorded.total === null ? '' : '<p>Tatsächlich erfasst · ' + esc(duration(recorded.total)) + '</p>') + '</details>';
  }
  return {plan,assignmentPhase,statisticsState,nextAssignment,actual,summarize,profileFields,saveProfile,gameFields,saveGame,duration,clock,panel};
})();
