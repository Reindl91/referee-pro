const RP17Features = (() => {
  const msHour = 3_600_000;
  const settings = () => db.ui17 ??= {};
  const timeZone = 'Europe/Berlin';
  const debCache = new Map(), debBackoff = new Map(), routeBusy = new Set(), routeRetry = new Map();
  let routeCycle = false, calendarBusy = false, debBusy = false, debMessage = '', feeChecked = null;
  let nextCalendar = 0, nextDeb = 0, nextRoute = 0;
  let cursor = 0;
  const safeOrigin = () => RefProAddress.format(RefProAddress.fromProfile(db.profile));
  const number = RefProData.number;
  const round = RefProData.round;
  const normalized = value => String(value || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/ß/g, 'ss').replace(/[^a-z0-9]/g, '');
  const quote = value => esc(JSON.stringify(value));

  function changeSetting(name, value) {
    if (name === 'routing' && value &&
        !confirm('Start- und Zieladresse werden zur Straßenberechnung an HeiGIT übermittelt. Automatische Fahrtberechnung aktivieren?')) {
      render();
      return;
    }
    if (name === 'autoCalendar' && value &&
        !confirm('Der RefPro-Dienst ruft den privaten EasyRef-Link regelmäßig für deine Einteilungen ab. Automatischen Abruf aktivieren?')) {
      render();
      return;
    }
    settings()[name] = value;
    save();
    if (name !== 'routingReuse') render();
    if (value) background();
  }

  function setting(label, name, checked, unavailable = false) {
    return '<label class="rp17-check"><input type="checkbox"' + (checked ? ' checked' : '') + (unavailable ? ' disabled' : '') +
      ' onchange="RP17Features.changeSetting(\'' + name + '\',this.checked)"> ' + label + '</label>';
  }

  function featuresPanel() {
    return '<div class="card"><h2>Fahrten und EasyRef</h2>' +
      (RP17.active() ? setting('Fehlende Fahrtstrecken automatisch ergänzen', 'routing', settings().routing) +
        setting('Berechnete Strecken für gleiche Adressen wiederverwenden', 'routingReuse', settings().routingReuse !== false) +
        setting('EasyRef-Einteilungen automatisch übernehmen', 'autoCalendar', settings().autoCalendar) :
        '<p>Automatische Fahrtberechnung und EasyRef-Abruf stehen nach der Anmeldung zur Verfügung.</p>') +
      '<p class="muted">Dein persönlicher Kilometersatz fließt in Statistik und Steuerbericht ein.</p>' +
      (db.backupAlternatives17?.length ? '<button class="secondary" onclick="RP17.backupReview()">Abweichungen aus Datensicherung prüfen</button>' : '') + '</div>';
  }

  function destinationAddress(game) {
    const given = RefProAddress.fromGame(game);
    if (RefProAddress.routeReady(given)) return given;
    return RefProAddress.matchVenue(game, central15?.venues ?? [])?.address ?? given;
  }

  function destination(game) {
    const address = destinationAddress(game);
    return RefProAddress.routeReady(address) ? RefProAddress.format(address) : '';
  }

  async function route(game) {
    const originAddress = RefProAddress.fromProfile(db.profile), targetAddress = destinationAddress(game);
    const origin = RefProAddress.format(originAddress), target = RefProAddress.format(targetAddress);
    if (!RefProAddress.routeReady(originAddress) || !RefProAddress.routeReady(targetAddress)) throw Error('Bitte ergänze deine Anschrift im Profil und die Adresse der Eishalle.');
    const signature = await RefProSync.hash(new TextEncoder().encode(origin.toLowerCase() + '\n' + target.toLowerCase()));
    const reusable = settings().routingReuse !== false;
    const known = reusable && (db.routeCache17?.[signature] || db.games.find(g => g.route17?.signature === signature)?.route17);
    if (known) return {...known, destination: target};
    if (!RP17.active()) {
      const local = venue12(game);
      if (local && number(local.km) !== null && local.departure && cityKey12(local.departure) === cityKey12(origin)) {
        return {totalKm: +local.km, minutes: RefProData.gameFinance(local).minutes, destination: target, provider: 'Persönliche Hallendatenbank'};
      }
      throw Error('Für die automatische Straßenroute melde dich bei RefPro an.');
    }
    const result = await RefProAuth.service('route', {origin, destination: target,
      originCountry: RefProAddress.countryCode(originAddress.country),
      destinationCountry: RefProAddress.countryCode(targetAddress.country)});
    const {outbound, inbound} = result;
    if (![outbound?.meters, outbound?.seconds, inbound?.meters, inbound?.seconds].every(value => Number.isFinite(value) && value >= 0)) {
      throw Error('Der Dienst hat keine vollständige Hin- und Rückfahrt geliefert.');
    }
    const km = meters => round(meters / 1000);
    const minutes = seconds => round(seconds / 60);
    return {
      ...(reusable ? {signature} : {}), destination: target, provider: result.provider || 'HeiGIT / OpenStreetMap',
      outboundKm: km(outbound.meters), inboundKm: km(inbound.meters), totalKm: km(outbound.meters + inbound.meters),
      outboundMinutes: minutes(outbound.seconds), inboundMinutes: minutes(inbound.seconds), minutes: minutes(outbound.seconds + inbound.seconds)
    };
  }

  function cacheRoute(result) {
    if (!result.signature || settings().routingReuse === false) return;
    const cache = db.routeCache17 ??= {};
    cache[result.signature] = result;
    const keys = Object.keys(cache);
    for (const key of keys.slice(0, Math.max(0, keys.length - 100))) delete cache[key];
  }

  function storeRoute(game, result) {
    game.route17 = result;
    game.km = result.totalKm;
    game.travelTime = result.minutes === null ? '' : result.minutes + ' Minuten';
    game.routeSource = result.provider;
    game.departure = safeOrigin();
    game.cost = number(game.cost) ?? number(db.profile.cost) ?? .30;
    cacheRoute(result);
  }

  const routeFields = [
    ['outboundKm', 'Hinfahrt km', '0.01'], ['inboundKm', 'Rückfahrt km', '0.01'],
    ['outboundMinutes', 'Fahrzeit hin (Min.)', '0.01'], ['inboundMinutes', 'Fahrzeit zurück (Min.)', '0.01']
  ];

  function routePanel(game = {}) {
    const result = game.route17 ?? {};
    return '<details class="rp17-route"><summary>Fahrt im Detail</summary><div class="rp17-fields">' +
      routeFields.map(([key, title, step]) => field(title, 'route_' + key, result[key], 'number', 'min="0" step="' + step + '"')).join('') +
      '</div>' + (result.provider?.includes('OpenStreetMap') ? '<p class="muted">Straßendaten <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap-Mitwirkende</a></p>' : '') +
      '</details><p id="rp17-route-status" class="muted" role="status"></p><button class="secondary" type="button" onclick="RP17Features.proposeRoute(this)">Straßenroute berechnen</button>';
  }

  async function proposeRoute(button) {
    const form = button.form;
    const previous = db.games.find(game => game.id === form.dataset.gameId);
    const values = {...previous, ...Object.fromEntries(new FormData(form))};
    RefProAddress.applyFields(form, values, {always: true});
    const status = form.querySelector('#rp17-route-status');
    if (!settings().routing && RP17.active() && !confirm('Start- und Zieladresse für diese Berechnung an HeiGIT senden?')) return;
    button.disabled = true;
    status.textContent = 'Straßenroute wird berechnet …';
    try {
      const result = await route(values);
      if (!form.isConnected) return;
      for (const [key] of routeFields) form.elements['route_' + key].value = result[key] ?? '';
      form.elements.km.value = result.totalKm;
      form.elements.travelTime.value = result.minutes == null ? '' : result.minutes + ' Minuten';
      form.rp17Route = result;
      status.textContent = 'Vorschlag · ' + result.totalKm + ' km · ' + (result.minutes ?? '–') + ' Min. · ' + result.provider + '.';
      form.querySelector('.rp17-route').open = true;
    } catch (error) { if (status.isConnected) status.textContent = error.message; }
    finally { button.disabled = false; }
  }

  function routeFromForm(game, form, previous) {
    const submitted = Object.fromEntries(routeFields.map(([key]) => {
      const value = number(new FormData(form).get('route_' + key));
      delete game['route_' + key];
      return [key, value];
    }));
    const proposal = form.rp17Route;
    const old = previous?.route17;
    const original = proposal ?? old;
    const sameLegs = original && routeFields.every(([key]) => (original[key] ?? null) === submitted[key]);
    const addressChanged = proposal ? proposal.destination !== destination(game) : previous && destination(previous) !== destination(game);
    if (addressChanged && (old || proposal)) {
      delete game.route17;
      game.routeSource = 'Manuell · Spielort geändert';
      return;
    }
    const minutes = RefProData.gameFinance({...game, route17: undefined}).minutes;
    if (sameLegs && number(game.km) === original.totalKm && minutes === original.minutes) {
      storeRoute(game, original);
      return;
    }
    if (!Object.values(submitted).some(value => value !== null) && !old && !proposal) return;
    const distanceEdited = previous && number(game.km) !== number(previous.km) && !proposal;
    const durationEdited = previous && String(game.travelTime || '') !== String(previous.travelTime || '') && !proposal;
    if (distanceEdited && sameLegs) { submitted.outboundKm = null; submitted.inboundKm = null; }
    if (durationEdited && sameLegs) { submitted.outboundMinutes = null; submitted.inboundMinutes = null; }
    const {outboundKm, inboundKm, outboundMinutes, inboundMinutes} = submitted;
    const totalKm = outboundKm !== null && inboundKm !== null ? round(outboundKm + inboundKm) : number(game.km);
    const totalMinutes = outboundMinutes !== null && inboundMinutes !== null ? round(outboundMinutes + inboundMinutes) : minutes;
    game.km = totalKm;
    game.travelTime = totalMinutes === null ? '' : totalMinutes + ' Minuten';
    game.route17 = {...submitted, destination: destination(game), totalKm, minutes: totalMinutes, provider: 'Manuell'};
    game.routeSource = 'Manuell';
    game.departure ||= safeOrigin();
  }

  async function fillRoutes(manual = false) {
    if (routeCycle || !navigator.onLine || !RP17.nowActive) return;
    const now = Date.now();
    for (const [id, stop] of routeRetry) if (stop.until <= now) routeRetry.delete(id);
    const list = (manual ? games() : db.games).filter(game => {
      const target = destination(game), stop = routeRetry.get(game.id);
      return ['future', 'done', 'unconfirmed'].includes(state12(game)) && !game.excelId &&
        number(game.km) === null && target && !routeBusy.has(game.id) &&
        (manual || !stop || stop.target !== target || stop.origin !== safeOrigin());
    });
    if (!list.length) {
      if (manual) alert('Keine fehlenden Strecken mit bekannter Hallenadresse.');
      return;
    }
    if (manual && RP17.active() && !settings().routing && !confirm('Start- und Zieladressen für die Berechnung an HeiGIT senden?')) return;
    const limit = manual ? 8 : 3;
    routeCycle = true;
    let count = 0, firstError = '';
    try {
      for (const game of list.slice(0, limit)) {
        routeBusy.add(game.id);
        try {
          const result = await route(game);
          const live = db.games.find(row => row.id === game.id);
          if (!live || number(live.km) !== null || destination(live) !== result.destination || state12(live) === 'excluded') continue;
          storeRoute(live, result);
          if (save()) count++;
          routeRetry.delete(game.id);
        } catch (error) {
          firstError ||= error.message;
          if (error.retryAfter || [401, 403, 429, 503].includes(error.status)) {
            nextRoute = Date.now() + Math.max(error.retryAfter * 1000 || 0, 60_000);
            break;
          }
          routeRetry.set(game.id, {target: destination(game), origin: safeOrigin(), until: Date.now() + msHour});
        } finally { routeBusy.delete(game.id); }
      }
      if (!$('#modal').open && tab !== 'Profil' && count) render();
      if (manual) alert(count + ' Strecken ergänzt.' + (firstError ? ' ' + firstError : '') +
        (list.length > limit ? ' Weitere Spiele können beim nächsten Abruf ergänzt werden.' : ''));
    } finally { routeCycle = false; }
  }

  function calImportMark(game) {
    return {date: game.date, time: game.time, venue: game.venue, calendarLocation: game.calendarLocation, status: game.status, address: game.address};
  }
  function applyCalendarVenue(game, incoming) {
    if (!incoming.address17 || game.status === 'Absolviert' || game.feeLocked ||
        game.address && game.address !== game.calendar17Original?.address) return;
    if (game.address !== incoming.address && game.route17?.provider?.includes('HeiGIT')) {
      delete game.route17;
      game.km = null;
      game.travelTime = '';
      delete game.routeSource;
    }
    game.address = incoming.address;
    game.address17 = incoming.address17;
    game.city = incoming.address17.city || game.city;
  }
  async function readCalendarOnline(link) {
    if (RP17.active()) return (await RefProAuth.service('calendar', {url: link})).ics;
    try {
      const response = await fetch(link, {credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', redirect: 'error', signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(12000) : undefined});
      if (!response.ok) throw Error();
      return decodeICS(await response.arrayBuffer());
    } catch { throw Error('Direkter Abruf fehlgeschlagen. Du kannst eine ICS-Datei importieren oder dich für den RefPro-Abruf anmelden.'); }
  }

  async function fetchCalendarForm(event) {
    event.preventDefault();
    const status = $('#calmsg');
    try {
      const entered = event.target.elements.calendarLinkInput.value.trim();
      const link = RefProData.easyRefLink(entered || RP17.calendarLink());
      if (!link) throw Error('Bitte füge deinen EasyRef-Kalenderlink ein.');
      if (entered) {
        const previous = RP17.calendarLink();
        RP17.saveCalendar(link);
        if (!save()) {
          RP17.saveCalendar(previous);
          status.textContent = 'Der EasyRef-Link konnte nicht gespeichert werden.';
          return;
        }
      }
      status.textContent = 'Kalender wird geladen …';
      const text = await readCalendarOnline(link);
      if (status.isConnected && $('#modal').open) previewCalendar(text);
    } catch (error) { if (status.isConnected) status.textContent = error.message; }
  }

  async function automaticCalendar() {
    if (calendarBusy || !settings().autoCalendar || !RP17.calendarLink() || Date.now() < nextCalendar) return;
    const link = RP17.calendarLink();
    calendarBusy = true;
    nextCalendar = Date.now() + 4 * msHour;
    try {
      const incoming = calendarRows17(await readCalendarOnline(link));
      if (RP17.calendarLink() !== link || !RP17.active()) return;
      const before = structuredClone(db.games);
      const identities = new Map();
      for (const row of incoming) identities.set(row.uid, (identities.get(row.uid) || 0) + 1);
      const conflicts = [];
      for (const row of incoming.filter(item => item.date >= today() && identities.get(item.uid) === 1)) {
        const match = db.games.find(game => game.calendarUid === row.uid);
        if (!match) {
          if (row.status === 'Abgesagt') continue;
          if (db.games.some(game => game.date === row.date && (game.excelId || game.time === row.time &&
            normalized(game.home) === normalized(row.home) && normalized(game.away) === normalized(row.away)))) {
            conflicts.push(row.uid);
            continue;
          }
          const draft = {...row, id: id(), calendarUid: row.uid, calendar17Original: calImportMark(row),
            personalStatus15: 'pending', ...autoFee(row), cost: db.profile.cost, km: null,
            actualExtra: baseCosts12(), ...venueDefaults12(row)};
          delete draft.uid;
          db.games.push(draft);
          continue;
        }
        if (match.status === 'Absolviert' || match.feeLocked) continue;
        const previous = match.calendar17Original;
        if (!previous) {
          if (match.date === row.date && match.time === row.time && match.calendarLocation === row.calendarLocation &&
              (row.status !== 'Abgesagt' || match.status === 'Abgesagt')) match.calendar17Original = calImportMark(row);
          else conflicts.push(row.uid);
          continue;
        }
        for (const key of ['date', 'time', 'venue', 'calendarLocation']) {
          if (match[key] === previous[key] || match[key] === row[key]) match[key] = row[key];
          else if (row[key] !== previous[key]) conflicts.push(row.uid);
        }
        if (row.status === 'Abgesagt') match.status = 'Abgesagt';
        else if (previous.status === 'Abgesagt' && match.status === 'Abgesagt') match.status = 'Eingeteilt';
        applyCalendarVenue(match, row);
        match.calendar17Original = calImportMark(row);
      }
      if (!RefProData.equal(before, db.games) || !RefProData.equal(db.calendar17Conflicts || [], conflicts)) {
        db.calendar17Conflicts = [...new Set(conflicts)];
        if (save() && tab === 'Spiele' && !$('#modal').open) render();
      }
    } catch (error) { nextCalendar = Date.now() + Math.max(msHour, (error.retryAfter || 0) * 1000); }
    finally { calendarBusy = false; }
  }

  const safeDeb = (raw, hostname, prefix) => {
    try {
      const url = new URL(raw);
      return url.protocol === 'https:' && url.hostname === hostname && !url.port && !url.username && !url.password &&
        url.pathname.startsWith(prefix) ? url.href : '';
    } catch { return ''; }
  };
  const page = raw => safeDeb(raw, 'deb-online.live', '/liga/') || safeDeb(raw, 'deb-online.live', '/turniere/');
  const report = raw => safeDeb(raw, 'deb-online.live', '/spielbericht/');
  const logo = raw => safeDeb(raw, 'api.hockeydata.net', '/img/');
  const validDate = date => /^\d{4}-\d{2}-\d{2}$/.test(date || '');
  const iso = raw => {
    const value = String(raw || '');
    if (validDate(value)) return value;
    const match = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(value);
    return match ? match[3] + '-' + match[2].padStart(2, '0') + '-' + match[1].padStart(2, '0') : '';
  };
  const team = value => normalized(repairNames(value));
  const recognizedStatus = new Set(['Läuft', 'Geplant', 'Beendet', 'Abgesagt', 'Unterbrochen', 'Verschoben', 'Abgebrochen']);
  const expressions = {
    'herren/oberliga': /oberliga/,
    'herren/u20-dnl': /dnl|u20/,
    'herren/u17': /u17/,
    'herren/u15': /u15/,
    'damen/bundesliga': /dfel|frauen|damen/,
    'lev/bev/senioren': /bayernliga|landesliga|bezirksliga|senioren/,
    'lev/bev/frauen': /frauen|damen/
  };

  function leagueFamily(label) {
    const value = normalized(label);
    if (/bev|bayernliga|landesliga|bezirksliga/.test(value)) {
      if (expressions['lev/bev/frauen'].test(value)) return 'lev/bev/frauen';
      if (expressions['lev/bev/senioren'].test(value)) return 'lev/bev/senioren';
      const age = value.match(/u(20|17|15|13|11)/);
      if (age) return 'lev/bev/u' + age[1];
    }
    return Object.keys(expressions).find(name => !name.startsWith('lev/') && expressions[name].test(value)) || '';
  }
  function relevant(label, entry) {
    const family = leagueFamily(label), href = page(entry.url);
    if (!family || !href) return false;
    const url = new URL(href);
    const path = url.pathname.replace(/\/$/, '');
    if (!(path === '/liga/' + family || family === 'herren/oberliga' && /^\/liga\/herren\/oberliga-(nord|sued)$/.test(path))) return false;
    const name = normalized(entry.name);
    const expected = normalized(label);
    if (!expected.includes('test') && /testspiel/.test(name)) return false;
    if (family === 'herren/u20-dnl' && entry.divisionId) {
      const division = expected.match(/(?:division|dnl)(iii|ii|i|[123])$/)?.[1];
      if (division) {
        const numeric = {i: '1', ii: '2', iii: '3'}[division] || division;
        const roman = {1: 'i', 2: 'ii', 3: 'iii'}[numeric];
        const detected = name.match(/(?:division|dnl)(iii|ii|i|[123])$/)?.[1];
        if (detected && detected !== numeric && detected !== roman) return false;
      }
    }
    return true;
  }
  function rowMatch(game, row, mode) {
    if (!report(row.source)) return false;
    if (game.officialId15) return row.id === game.officialId15;
    const cells = Array.isArray(row.cells) ? row.cells : [];
    if (!game.home || !game.away || iso(row.date || cells[0]) !== game.date) return false;
    if (row.home && row.away) return team(row.home) === team(game.home) && team(row.away) === team(game.away);
    if (mode === 'results') return team(cells[1]) === team(game.home) && team(cells[10]) === team(game.away);
    const names = cells.map(team), position = names.indexOf(team(game.home));
    return position >= 0 && names.lastIndexOf(team(game.away)) > position;
  }
  function finishedRow(row, mode) {
    const cells = Array.isArray(row.cells) ? row.cells : [];
    const int = value => /^\d+$/.test(String(value ?? '')) ? +value : null;
    const hs = int(row.hs ?? (cells[5] === ':' ? cells[4] : null));
    const as = int(row.as ?? (cells[5] === ':' ? cells[6] : null));
    const status = recognizedStatus.has(row.status) ? row.status :
      mode === 'results' && hs !== null && as !== null ? 'Beendet' : 'Geplant';
    if (status === 'Beendet' && (hs === null || as === null)) return null;
    const rawFinish = String(row.finish || cells[7] || '').trim();
    const finish = {OT: 'Verlängerung', SO: 'Penaltyschießen', PS: 'Penaltyschießen', GWS: 'Penaltyschießen'}[rawFinish] || rawFinish;
    const periods = Array.isArray(row.periods) ? row.periods.map(period => {
      if (Array.isArray(period)) return period.slice(0, 2).join(':');
      if (period && typeof period === 'object') return [period.hs ?? period.home, period.as ?? period.away].join(':');
      return String(period);
    }).join(' · ') : typeof row.periods === 'string' ? row.periods :
      (mode === 'results' && typeof cells[11] === 'string' && /\d\s*:\s*\d/.test(cells[11]) ? cells[11] : cells.map(String).filter(cell => /^\(?\d+\s*:\s*\d+(?:\s*[,|/ ]\s*\d+\s*:\s*\d+)+\)?$/.test(cell)).join(' · '));
    return {id: row.id, status, hs, as, finish, periods, source: report(row.source)};
  }

  function applyOfficial(game, row, mode, competition, permittedLogos) {
    const value = finishedRow(row, mode);
    if (!value || game.officialId15 && game.officialId15 !== row.id) return false;
    let changed = false;
    if (!game.officialId15) { game.officialId15 = row.id; changed = true; }
    const league = String(row.league || row.tariff || competition?.tariff || competition?.name || '').trim().slice(0, 140);
    if (league && league !== game.officialLeague17) { game.officialLeague17 = league; changed = true; }
    if (league && (!game.league || /^unbekannt$/i.test(game.league))) {
      game.league = league;
      refreshFees15();
      changed = true;
    }
    const metadata = {source: value.source,
      homeLogo: permittedLogos ? logo(row.homeLogo) : '', awayLogo: permittedLogos ? logo(row.awayLogo) : ''};
    if (!RefProData.equal(metadata, {...game.deb16, checked: undefined}) &&
        Object.keys(metadata).some(key => metadata[key] !== game.deb16?.[key])) {
      game.deb16 = metadata;
      changed = true;
    }
    if (!game.resultManual15 && (value.status !== 'Geplant' || !game.result15) &&
        !(game.result15?.status === 'Beendet' && value.status === 'Geplant')) {
      const {checked, ...previous} = game.result15 || {};
      if (!RefProData.equal(value, previous)) {
        game.result15 = {...value, checked: new Date().toISOString()};
        changed = true;
      }
    }
    return changed;
  }

  async function fetchDeb(mode, target, ticket) {
    const key = mode + (target ? '?url=' + encodeURIComponent(target) : '');
    const cached = debCache.get(key);
    if (cached && Date.now() < cached.expires) return cached.value;
    const source = mode === 'feed' ? 'feed' : 'browser';
    const blocked = debBackoff.get(source);
    if (blocked?.until > Date.now()) {
      const error = Error(blocked.message);
      error.retryAfter = Math.ceil((blocked.until - Date.now()) / 1000);
      error.status = blocked.status;
      error.code = blocked.code;
      throw error;
    }
    if (ticket.used >= ticket.max) return null;
    ticket.used++;
    let value;
    try {
      value = await RefProAuth.service('deb/' + key);
      debBackoff.delete(source);
    } catch (error) {
      if (error.retryAfter) {
        const until = Date.now() + error.retryAfter * 1000;
        debBackoff.set(source, {until, message: error.message, code: error.code, status: error.status});
        ticket.retryAt = Math.max(ticket.retryAt || 0, until);
      }
      throw error;
    }
    debCache.set(key, {expires: Date.now() + (['competitions', 'divisions'].includes(mode) ? 20 : 2) * msHour, value});
    if (debCache.size > 80) debCache.delete(debCache.keys().next().value);
    return value;
  }

  async function debSync(manual = false, specificId) {
    if (debBusy || !RP17.active() || !navigator.onLine) return 'DEB LIVE steht nach der Anmeldung und mit Internetverbindung zur Verfügung.';
    if (!manual && Date.now() < nextDeb) return debMessage;
    const final = game => game.result15?.status === 'Beendet' && [game.result15.hs, game.result15.as].every(Number.isInteger);
    if (specificId && db.games.some(game => game.id === specificId && final(game))) {
      return 'Das Endergebnis ist bereits gespeichert.';
    }
    const candidates = db.games.filter(game => (specificId ? game.id === specificId : game.date <= today()) &&
      game.date && game.home && game.away && !['Abgesagt', 'Abgelehnt'].includes(game.status) && !final(game));
    if (!candidates.length) return 'Keine offenen Ergebnisse zum Abgleich.';
    const current = new Map(candidates.map(game => [game.id, [game.date, game.home, game.away, game.time].join('|')]));
    const work = candidates.map(game => ({game, pending: 0, matches: new Map(), skipped: false}));
    const budget = {used: 0, max: 5};
    let count = 0, ambiguous = 0, unknown = 0, pending = 0, problem = '';
    debBusy = true;
    nextDeb = Date.now() + 6 * msHour;
    try {
      let feed;
      try { feed = await fetchDeb('feed', '', budget); }
      catch (error) { if (error.status === 429) throw error; }
      function inspect(task, rows, mode, competition, permitted) {
        for (const row of rows ?? []) {
          if (!rowMatch(task.game, row, mode)) continue;
          task.matches.set(row.id, {row, mode, competition, permitted});
        }
      }
      if (feed) for (const task of work) inspect(task, feed.games, 'feed', null, feed.logos);
      const unmatched = work.filter(task => task.matches.size === 0);
      if (unmatched.length) {
        try {
          const catalog = await fetchDeb('competitions', '', budget);
          const tasks = new Map();
          const discovered = new Map();
          function add(entry, task, mode) {
            const url = page(entry.url);
            if (!url) return;
            const key = mode + '|' + url;
            if (!tasks.has(key)) tasks.set(key, {url, tasks: new Set(), mode, entry});
            tasks.get(key).tasks.add(task);
          }
          for (const task of unmatched) {
            const game = task.game;
            const label = game.officialLeague17 || game.tariff || game.league;
            const actual = game.deb16?.source && new URL(report(game.deb16.source) || 'https://deb-online.live/').searchParams.get('divisionId');
            const selected = (catalog?.competitions ?? []).filter(entry => relevant(label, entry) || actual && entry.divisionId === actual);
            if (!selected.length) { unknown++; task.skipped = true; continue; }
            const mode = game.date <= today() ? 'results' : 'schedule';
            for (const entry of selected) {
              if (entry.divisionId || new URL(page(entry.url)).searchParams.has('divisionId')) add(entry, task, mode);
              else {
                if (!discovered.has(entry.url)) discovered.set(entry.url, []);
                discovered.get(entry.url).push({entry, task, mode, label});
              }
            }
          }
          for (const [url, parents] of discovered) {
            try {
              const result = await fetchDeb('divisions', url, budget);
              for (const {entry, task, mode, label} of parents) {
                if (!result) { task.pending++; continue; }
                const divisions = (result.divisions || []).filter(row => relevant(label, row));
                if (!result.divisions?.length) add(entry, task, mode);
                else for (const division of divisions) add(division, task, mode);
              }
            } catch (error) {
              problem ||= error.message;
              for (const {task} of parents) task.pending++;
              if (error.retryAfter) budget.retryAt = Math.max(budget.retryAt || 0, Date.now() + error.retryAfter * 1000);
            }
          }
          const entries = [...tasks.values()];
          const offset = entries.length ? cursor % entries.length : 0;
          for (const group of [...entries.slice(offset), ...entries.slice(0, offset)]) {
            try {
              const data = await fetchDeb(group.mode, group.url, budget);
              if (!data) { for (const task of group.tasks) task.pending++; continue; }
              for (const task of group.tasks) inspect(task, data.games, group.mode, group.entry, data.logos);
              cursor++;
            } catch (error) {
              problem ||= error.message;
              for (const task of group.tasks) task.pending++;
              if (error.retryAfter) budget.retryAt = Math.max(budget.retryAt || 0, Date.now() + error.retryAfter * 1000);
            }
          }
        } catch (error) {
          problem ||= error.message;
          if (error.retryAfter) budget.retryAt = Math.max(budget.retryAt || 0, Date.now() + error.retryAfter * 1000);
        }
      }
      for (const task of work) {
        if (task.skipped) continue;
        let choices = [...task.matches.values()];
        if (choices.length > 1 && task.game.time) {
          const sameTime = choices.filter(({row}) => row.time === task.game.time || row.cells?.includes(task.game.time));
          if (sameTime.length === 1) choices = sameTime;
        }
        if (choices.length > 1) { ambiguous++; continue; }
        if (task.pending && !task.game.officialId15) { pending++; continue; }
        const match = choices[0];
        const game = db.games.find(value => value.id === task.game.id);
        if (!match || !game || !RP17.active() || [game.date, game.home, game.away, game.time].join('|') !== current.get(game.id)) continue;
        if (applyOfficial(game, match.row, match.mode, match.competition, match.permitted)) count++;
        if (specificId) feeChecked = {id: game.id, league: game.officialLeague17, row: match.row};
      }
      if (count) save();
      debMessage = count + ' Spiele aktualisiert.' + (ambiguous ? ' ' + ambiguous + ' mehrdeutige Treffer.' : '') +
        (unknown ? ' ' + unknown + ' ohne abgedeckten Wettbewerb.' : '') + (pending ? ' ' + pending + ' warten auf weitere Abrufe.' : '') +
        (problem ? ' ' + problem : '');
    } catch (error) {
      debMessage = error.message;
      if (error.retryAfter) budget.retryAt = Math.max(budget.retryAt || 0, Date.now() + error.retryAfter * 1000);
    } finally {
      if (budget.retryAt) nextDeb = Math.max(Date.now() + 1000, budget.retryAt);
      else if (pending && !problem) nextDeb = Date.now() + 60_000;
      debBusy = false;
      if (tab === 'Spiele' && !$('#modal').open) render();
    }
    return debMessage;
  }

  async function manualDeb(button) {
    button.disabled = true;
    const text = await debSync(true);
    button.disabled = false;
    const label = $('#rp17-deb-message');
    if (label) label.textContent = text || '';
  }

  async function feeLookup(i) {
    const status = $('#liveStatus'), form = $('#feeForm');
    if (!status || !form) return;
    if (!RP17.active()) { status.textContent = 'Online-Abgleich nach Anmeldung verfügbar.'; return; }
    status.textContent = 'DEB LIVE wird abgefragt …';
    feeChecked = null;
    const choice = form.elements.tariff.value;
    const message = await debSync(true, i);
    if (!status.isConnected) return;
    const saved = db.games.find(game => game.id === i);
    const candidate = feeChecked?.id === i ? feeChecked : saved?.officialLeague17 && saved.deb16?.source ?
      {league: saved.officialLeague17, row: {source: saved.deb16.source}} : null;
    const proposed = candidate?.row.tariff || candidate?.league;
    if (proposed && tariffs[proposed] && form.elements.tariff.value === choice) {
      form.elements.tariff.value = proposed;
      form.dataset.liveTariff = proposed;
      form.dataset.liveSource = candidate.row.source;
      form.dispatchEvent(new Event('input'));
    }
    status.textContent = (candidate?.league ? 'Offizielle Spielklasse: ' + candidate.league + '. ' : '') + message;
  }

  function gamesPanel() {
    return '<div class="card"><h2>Spielergebnisse</h2><p id="rp17-deb-message" class="muted" role="status">' + esc(debMessage) + '</p>' +
      (RP17.active() ? '<button class="secondary" onclick="RP17Features.manualDeb(this)">Mit DEB LIVE abgleichen</button>' :
        '<p>Melde dich für den automatischen Ergebnisabgleich an.</p>') +
      (db.calendar17Conflicts?.length ? '<p>' + db.calendar17Conflicts.length +
        ' EasyRef-Einteilungen benötigen eine manuelle Prüfung. <button class="secondary" onclick="calendarImport()">EasyRef öffnen</button></p>' : '') + '</div>';
  }

  function officialCard(game) {
    const row = game.result15, metadata = game.deb16;
    const markup = (value, label) => logo(value) ? '<img loading="lazy" referrerpolicy="no-referrer" alt="' + esc(label) +
      '" src="' + esc(logo(value)) + '">' : '';
    return '<div class="rp17-official">' +
      (game.officialLeague17 ? '<small>Offizielle Spielklasse · ' + esc(game.officialLeague17) + '</small>' : '') +
      (row?.periods ? '<small>Drittel · ' + esc(row.periods) + '</small>' : '') +
      (metadata?.homeLogo || metadata?.awayLogo ? '<div class="rp17-logos">' +
        markup(metadata.homeLogo, game.home) + markup(metadata.awayLogo, game.away) + '</div>' : '') +
      (report(metadata?.source) && !report(row?.source) ? '<a target="_blank" rel="noopener noreferrer" href="' +
        esc(report(metadata.source)) + '">Offizieller Spielbericht</a>' : '') + '</div>';
  }

  function archivedReceipts() {
    return '<section class="card"><h2>Archivierte Abrechnungen</h2>' + db.receipts.map(row =>
      '<div class="rp13-exp-row"><div><b>' + esc(row.number) + '</b><small>' + esc([row.g?.home, row.g?.away].filter(Boolean).join(' – ')) +
      ' · ' + money((row.net ?? originalReceiptTotal17(row.g)) + (row.vat || 0)) + '</small></div><div class="row"><button class="secondary" onclick="viewReceipt(' +
      quote(row.id) + ')">Öffnen</button><button class="secondary" onclick="deleteReceipt(' + quote(row.id) + ')">Löschen</button></div></div>').join('') +
      (db.receipts.length ? '' : '<p class="muted">Keine archivierten Abrechnungen.</p>') + '</section>';
  }

  function expenses() {
    const rows = seasonExpenses().slice().sort((a, b) => String(b.date || '').localeCompare(a.date || ''));
    return '<section class="card"><div class="row spread"><h2>Berufliche Ausgaben · ' + esc(season) +
      '</h2><button onclick="expense12()">Ausgabe erfassen</button></div>' + rows.map(row =>
        '<div class="rp13-exp-row"><div><b>' + esc(row.title) + '</b><small>' + esc(date(row.date) === '—' ? row.dateNote || 'Ohne Datum' : date(row.date)) +
        ' · ' + esc(row.category || 'Sonstiges') + (row.attachment ? ' · Beleg' : '') + '</small></div>' +
        '<button class="secondary" onclick="expense12(' + quote(row.id) + ')">' + money(row.amount) + '</button></div>').join('') +
      (rows.length ? '' : '<p class="muted">Keine beruflichen Ausgaben erfasst.</p>') + '</section>';
  }

  function pickSeason(value) {
    season = value;
    statFilters.month = '';
    statFilters.league = '';
    Object.assign(settings(), {viewSeason: value, stat_month: '', stat_league: ''});
    save();
    render();
  }

  function pickView(name, value) {
    if (name === 'gameTab') settings().gameTab = gameTab14 = value;
    else {
      const field = name === 'statState' ? 'state' : name;
      settings()['stat_' + field] = statFilters[field] = value;
    }
    save();
    render();
  }

  async function refreshResult(i) {
    await sync15();
    alert(await debSync(true, i));
  }

  const background = () => {
    if (!RP17.active() || !navigator.onLine || $('#modal').open) return;
    if (settings().routing && Date.now() >= nextRoute) fillRoutes();
    automaticCalendar();
    debSync();
  };

  return {featuresPanel, changeSetting, routePanel, proposeRoute, routeFromForm, fillRoutes, calImportMark, applyCalendarVenue, fetchCalendarForm, background,
    manualDeb, feeLookup, gamesPanel, officialCard, archivedReceipts, expenses, pickSeason, pickView, refreshResult};
})();

const render17Base = render;
render = () => {
  render17Base();
  if (!RP17.nowActive || !$('#nav').children.length) return;
  RP17Reports.preferences();
  if (tab === 'Profil') $('#main').insertAdjacentHTML('beforeend', RP17Features.featuresPanel());
  if (tab === 'Spiele') $('#main').insertAdjacentHTML('beforeend', RP17Features.gamesPanel());
  if (tab === 'Statistik') $('#main h1')?.insertAdjacentHTML('afterend', RP17Reports.financePanel());
  if (tab === 'Finanzen') {
    // Replace legacy payment tracking with the direct-at-game income model.
    $('#main').innerHTML = '<h1>Finanzen</h1>' + RP17Reports.financePanel() + RP17Features.expenses() +
      RP17Reports.taxPanel() + RP17Features.archivedReceipts() +
      '<div class="card"><h2>Weitere Exporte</h2><button class="secondary" onclick="csv()">Spiele als CSV exportieren</button></div>';
  }
};
const score17Base = score15;
score15 = game => score17Base(game) + RP17Features.officialCard(game) + RP17Reports.perGame(game);
fetchCalendar = RP17Features.fetchCalendarForm;
fillRoutes13 = () => RP17Features.fillRoutes(true);
lookupMatch = RP17Features.feeLookup;
