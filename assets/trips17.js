globalThis.RP17Trips = (() => {
  const {norm, fromGame, format, routeReady, matchVenue, parse} = RefProAddress;
  const {number, round, estimateMinutes, startAddress} = RefProData;
  const legs = {
    outboundKm: 'Hinfahrt (km)', inboundKm: 'Rückfahrt (km)',
    outboundMinutes: 'Fahrzeit hin (Min.)', inboundMinutes: 'Fahrzeit zurück (Min.)'
  };
  const legKeys = Object.keys(legs);
  const nonnegative = value => {
    const parsed = number(value);
    return parsed !== null && parsed >= 0 ? parsed : null;
  };
  const sum = (a, b) => a !== null && b !== null ? round(a + b) : null;

  function homeKey(profile) {
    const address = startAddress(profile);
    return JSON.stringify([address.street, address.houseNumber, address.postalCode, address.city, address.country].map(norm));
  }

  function identify(game, venues) {
    const central = matchVenue(game, venues);
    const entered = fromGame(game);
    const address = routeReady(entered) && (!central || entered.houseNumber && entered.postalCode) ? entered : central?.address ?? entered;
    const name = central?.name || String(game.venue || '').trim();
    const parts = routeReady(address) ?
      ['address', address.street, address.houseNumber, address.postalCode || address.city, address.country] :
      name && address.city ? ['venue', name, address.city, address.country] : [];
    const key = parts.length ? JSON.stringify(parts.map(norm)) : '';
    return key && key.length <= 512 ? {id: key, name: name || format(address), address, ...(central?.id ? {arenaId:central.id} : {})} : null;
  }

  function values(route = {}) {
    return Object.fromEntries([...legKeys, 'totalKm', 'minutes'].map(key => [key, nonnegative(route[key])]));
  }

  function knownRoute(database, destination, history) {
    if (!destination) return null;
    const stored = database.personalRoutes17?.find(row => row.id === destination.id) ??
      (destination.arenaId ? database.personalRoutes17?.find(row => row.arenaId === destination.arenaId) : null) ??
      (destination.address && RefProAddress.fullAddress(destination.address) ? database.personalRoutes17?.find(row =>
        row.address && RefProAddress.addressKey(row.address) === RefProAddress.addressKey(destination.address)) : null);
    if (stored) {
      if (stored.ignored) return null;
      return {...stored, review: stored.originKey !== homeKey(database.profile)};
    }
    return history.get(destination.id) ?? null;
  }

  function historicalRoutes(database, venues, isCompleted) {
    const originKey = homeKey(database.profile);
    const historicalOrigin = database.tripHistoryOrigin17 ?? originKey;
    const routes = new Map();
    const previous = database.games.filter(game => isCompleted(game) && nonnegative(game.km) > 0 &&
      !game.routeGroup && !game.trip17Variant).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    for (const game of previous) {
      const departure = game.route17?.origin || game.departure;
      const gameOrigin = game.trip17Origin ?? (departure ? homeKey({address17: parse(departure)}) : historicalOrigin);
      const destination = identify(game, venues);
      if (!destination) continue;
      const review = gameOrigin !== originKey;
      const known = routes.get(destination.id);
      const trip = values({...game.route17, totalKm: game.km, minutes: estimateMinutes(game)});
      if (sum(trip.outboundKm, trip.inboundKm) !== round(trip.totalKm)) {
        trip.outboundKm = trip.inboundKm = null;
      }
      const entry = {...destination, ...trip, originKey: gameOrigin, review, fromHistory: game.date, fromImport: Boolean(game.historyImport17)};
      if (known && (!known.review || review)) {
        if (gameOrigin === known.originKey && (entry.fromImport || known.fromImport) &&
            ![known, ...(known.alternatives ?? [])].some(row => round(row.totalKm) === round(trip.totalKm))) {
          (known.alternatives ??= []).push(entry);
        }
        continue;
      }
      routes.set(destination.id, entry);
    }
    return routes;
  }

  function mapsUrl(profile, game, venues) {
    const home = startAddress(profile);
    const destination = identify(game, venues)?.address ?? fromGame(game);
    if (!routeReady(home) || !routeReady(destination)) return '';
    const query = new URLSearchParams({api: '1', origin: format(home), destination: format(destination), travelmode: 'driving'});
    return 'https://www.google.com/maps/dir/?' + query.toString();
  }

  const savedMileage = game => nonnegative(game.km) !== null || legKeys.slice(0,2).some(key => nonnegative(game.route17?.[key]) !== null);
  function protectedMileage(game, archived, currentDay) {
    return game.historyImport17 || game.excelId || game.paid === true || archived.has(game.id) ||
      game.trip17Confirmed || game.trip17Variant || game.actualTravel17 != null || game.routeGroup ||
      Boolean(game.date && game.date < currentDay) || game.status === 'Absolviert' || game.result15?.status === 'Beendet';
  }

  function reviewOrigin(database, currentDay) {
    const archived = new Set((database.receipts ?? []).map(row => row.g?.id));
    const origin = homeKey(database.profile);
    return database.games.map(game =>
      (game.trip17Auto17 || game.trip17Origin && savedMileage(game)) &&
      game.trip17Origin !== origin && !game.trip17NeedsReview && !protectedMileage(game,archived,currentDay) ?
        {...game,trip17NeedsReview:true} : game);
  }

  function applyRoutes(database, venues, currentDay) {
    if (!database.personalRoutes17?.some(route => !route.ignored)) return database.games;
    const archived = new Set((database.receipts ?? []).map(row => row.g?.id));
    const origin = homeKey(database.profile);
    const departure = format(startAddress(database.profile));
    const emptyHistory = new Map();
    return database.games.map(game => {
      if (protectedMileage(game,archived,currentDay) || ['Abgesagt','Abgelehnt'].includes(game.status)) return game;
      const destination = identify(game,venues);
      const trip = knownRoute(database,destination,emptyHistory);
      if (!trip || trip.review || nonnegative(trip.totalKm) === null) return game;
      const existing = savedMileage(game);
      const canEnrich = game.trip17Auto17 && game.trip17Origin === origin &&
        nonnegative(game.km) === nonnegative(trip.totalKm) &&
        (!game.route17?.destination || game.route17.destination === format(destination.address));
      if (existing && (game.trip17NeedsReview ? !game.trip17Auto17 : !canEnrich)) return game;
      const old = canEnrich && !game.trip17NeedsReview ? game.route17 || {} : {};
      const route = {...old, destination:format(destination.address),
        source:trip.source ?? old.source ?? 'manual'};
      if (trip.updatedAt) route.updatedAt = trip.updatedAt;
      for (const key of legKeys) route[key] = nonnegative(old[key]) ?? nonnegative(trip[key]);
      route.totalKm = nonnegative(trip.totalKm);
      route.minutes = sum(route.outboundMinutes,route.inboundMinutes) ?? nonnegative(old.minutes) ?? nonnegative(trip.minutes);
      const travelTime = (game.trip17NeedsReview ? '' : game.travelTime) || minutesText(route.minutes);
      const updated = {...game, km:route.totalKm, cost:game.cost ?? nonnegative(database.profile.cost) ?? .30,
        departure:game.trip17NeedsReview ? departure : game.departure || departure, travelTime, route17:route,
        trip17Origin:origin, trip17Auto17:true, trip17NeedsReview:false, routeSource:'Persönliche Strecke'};
      return RefProData.equal(updated,game) ? game : updated;
    });
  }

  function routeDistance(value, mode) {
    const km = nonnegative(value);
    if (km === null) return null;
    return mode === 'oneway' ? {outboundKm:km,inboundKm:km,totalKm:round(2 * km)} :
      {outboundKm:null,inboundKm:null,totalKm:km};
  }

  const minutesText = minutes => minutes === null ? '' : minutes + ' Minuten';

  const api = {homeKey, identify, historicalRoutes, knownRoute, mapsUrl, savedMileage, applyRoutes, reviewOrigin, routeDistance};
  if (typeof document === 'undefined') return api;

  const drafts = new WeakMap();
  const venues = () => central15?.venues ?? [];
  const history = () => historicalRoutes(db, venues(), completed);
  const quote = value => esc(JSON.stringify(value));
  const controls = [...legKeys.map(key => 'trip_' + key), 'km', 'travelTime'];
  const read = form => controls.map(key => form.elements[key].value);
  function write(form, draft, entries) {
    controls.forEach((key, index) => { form.elements[key].value = entries[index] ?? ''; });
    draft.distanceFromLegs = entries.slice(0, 2).every(value => nonnegative(value) !== null);
    draft.timeFromLegs = entries.slice(2, 4).every(value => nonnegative(value) !== null);
  }
  const same = (left, right) => left.every((value, index) => value === right[index]);

  function legFields(route) {
    return '<div class="rp17-fields">' + legKeys.map(key =>
      field(legs[key], 'trip_' + key, route[key], 'number', 'min="0" step="0.01"')).join('') + '</div>';
  }

  function gameFields(game) {
    return '<fieldset class="rp17-trip" data-game-trip><legend>Fahrt zur Eishalle</legend>' +
      '<p class="muted" data-trip-status role="status"></p>' + legFields(game.route17 ?? {}) +
      '<div class="rp17-fields">' + field('Hin- und Rückfahrt km', 'km', game.km, 'number', 'min="0" step="any"') +
      field('Geplante Fahrzeit (optional)', 'travelTime', game.travelTime) + '</div>' +
      '<label class="rp17-check"><input type="checkbox" name="rememberTrip"> Als persönliche Standardstrecke speichern</label>' +
      '<button class="secondary" type="button" data-trip-map hidden onclick="RP17Trips.openMap(this)">Route in Google Maps öffnen</button></fieldset>';
  }

  function formGame(form) {
    const draft = drafts.get(form);
    const game = {...draft.previous, ...Object.fromEntries(new FormData(form))};
    RefProAddress.applyFields(form, game, {always: true});
    return game;
  }

  function propose(form) {
    const draft = drafts.get(form);
    const game = formGame(form);
    const destination = identify(game, venues());
    const route = knownRoute(db, destination, draft.history);
    const changed = draft.id !== destination?.id;
    const status = form.querySelector('[data-trip-status]');
    const remember = form.elements.rememberTrip;
    form.querySelector('[data-trip-map]').hidden = !mapsUrl(db.profile, game, venues());
    if (changed) {
      if (draft.applied && same(read(form), draft.applied)) write(form, draft, draft.initial);
      draft.applied = null;
      draft.id = destination?.id;
      if (!draft.rememberEdited) {
        const ignored = db.personalRoutes17?.some(row => row.ignored && row.id === destination?.id);
        remember.checked = Boolean(destination && !route && !ignored && !draft.hasPreviousTrip);
      }
    }
    if (!destination) {
      status.textContent = 'Ergänze die Eishalle und ihren Ort oder ihre Anschrift.';
      return;
    }
    if (route?.review) {
      status.textContent = 'Die gespeicherte Strecke gehört zu einer früheren Heimatadresse. Prüfe sie im Profil oder trage die Fahrt für dieses Spiel ein.';
      return;
    }
    if (route?.alternatives?.length) {
      status.textContent = 'Für diese Eishalle gibt es unterschiedliche historische Kilometerangaben. Wähle im Profil eine Standardstrecke oder erfasse diese Fahrt.';
      return;
    }
    if (!route) {
      const displacedHistory = db.tripHistoryOrigin17 != null && db.tripHistoryOrigin17 !== homeKey(db.profile);
      status.textContent = displacedHistory ?
        'Für deine aktuelle Heimatadresse liegt hier keine Strecke vor. Trage die Fahrt für diesen Einsatz ein.' :
        'Trage Hin- und Rückfahrt ein. Die Fahrzeit ist optional.';
      return;
    }
    const canApply = !draft.touched && !draft.hasPreviousTrip;
    if (canApply && !draft.applied) {
      const {outboundKm, inboundKm, outboundMinutes, inboundMinutes, totalKm, minutes} = route;
      const time = draft.hasPreviousTime ? [draft.initial[2], draft.initial[3], draft.initial[5]] :
        [outboundMinutes, inboundMinutes, minutesText(minutes)];
      write(form, draft, [outboundKm, inboundKm, time[0], time[1], totalKm, time[2]]);
      draft.applied = read(form);
    }
    status.textContent = (canApply ? 'Vorschlag übernommen · ' : 'Verfügbare Standardstrecke · ') + route.totalKm + ' km' +
      (route.fromHistory ? ' · aus einem früheren Spiel' : ' · persönliche Strecke') + '.';
  }

  function initGame(form, previous) {
    const initial = read(form);
    const [outbound, inbound, outboundTime, inboundTime, distance, duration] = initial;
    drafts.set(form, {initial, previous, history: history(),
      hasPreviousTrip: Boolean(outbound || inbound || distance || previous && completed(previous)),
      hasPreviousTime: Boolean(outboundTime || inboundTime || duration),
      distanceFromLegs: Boolean(outbound && inbound), timeFromLegs: Boolean(outboundTime && inboundTime)});
    propose(form);
  }

  function readLegs(form) {
    return Object.fromEntries(legKeys.map(key => [key, nonnegative(form.elements['trip_' + key].value)]));
  }

  document.addEventListener('input', event => {
    const form = event.target.closest?.('form');
    const draft = drafts.get(form);
    if (!draft) return;
    const key = event.target.name;
    if (key === 'rememberTrip') draft.rememberEdited = true;
    if (controls.includes(key)) {
      draft.touched = true;
      const [a, b, c, d] = legKeys;
      const trip = readLegs(form);
      if (key === 'km') {
        form.elements['trip_' + a].value = form.elements['trip_' + b].value = '';
        draft.distanceFromLegs = false;
      } else if (key === 'travelTime') {
        form.elements['trip_' + c].value = form.elements['trip_' + d].value = '';
        draft.timeFromLegs = false;
      } else if (key === 'trip_' + a || key === 'trip_' + b) {
        const total = sum(trip[a], trip[b]);
        if (total !== null || draft.distanceFromLegs) form.elements.km.value = total ?? '';
        draft.distanceFromLegs = total !== null;
      } else {
        const total = sum(trip[c], trip[d]);
        if (total !== null || draft.timeFromLegs) form.elements.travelTime.value = minutesText(total);
        draft.timeFromLegs = total !== null;
      }
    }
    if (key === 'venue' || key?.startsWith('address17_') || event.target.matches('[data-address]')) propose(form);
  });

  function openMap(button) {
    const url = mapsUrl(db.profile, formGame(button.form), venues());
    if (url) window.open(url, '_blank', 'noopener,noreferrer');
  }

  function saveGameTrip(game, form) {
    const draft = drafts.get(form);
    for (const key of legKeys) delete game['trip_' + key];
    delete game.rememberTrip;
    const destination = identify(game, venues());
    const submitted = read(form);
    const applied = draft.applied && same(submitted, draft.applied);
    const before = draft.previous;
    const sameDestination = before && identify(before, venues())?.id === destination?.id;
    const changed = !same(submitted, draft.initial);
    const trip = readLegs(form);
    trip.totalKm = sum(trip.outboundKm, trip.inboundKm) ?? nonnegative(game.km);
    trip.minutes = sum(trip.outboundMinutes, trip.inboundMinutes) ?? estimateMinutes({travelTime: game.travelTime});
    const remember = form.elements.rememberTrip.checked && (draft.rememberEdited || trip.totalKm !== null);
    if (!changed && !remember) return {ok: true};
    if (remember && (!destination || trip.totalKm === null)) {
      form.querySelector('[data-trip-status]').textContent = 'Zum Speichern einer Standardstrecke sind eine zuordenbare Eishalle und Kilometerangaben nötig.';
      return {ok: false};
    }
    const origin = startAddress(db.profile);
    const originKey = homeKey(db.profile);
    const departure = game.departure && !remember && !before?.trip17NeedsReview ? game.departure : format(origin);
    const route = remember ? {...destination, ...trip, originKey} : null;
    if (changed) {
      game.km = trip.totalKm;
      game.travelTime = game.travelTime || minutesText(trip.minutes);
      game.route17 = {...trip, destination: format(destination?.address ?? fromGame(game))};
      game.routeSource = applied ? 'Persönliche Strecke' : 'Manuell';
      if (remember || [0,1,4].some(index => submitted[index] !== draft.initial[index])) {
        game.trip17Auto17 = false;
        game.trip17NeedsReview = false;
      }
      game.departure = departure;
      game.trip17Origin = before && sameDestination && !before.trip17NeedsReview && !applied && !remember ?
        before.trip17Origin ?? (before.departure ? homeKey({address17: parse(before.departure)}) : db.tripHistoryOrigin17 ?? originKey) : originKey;
      game.trip17Variant = !applied && !remember;
    }
    return {ok: true, route};
  }

  function replaceRoute(route) {
    const rows = db.personalRoutes17 ?? [];
    const saved = route.ignored ? route : {...route, source:route.source || 'manual', updatedAt:new Date().toISOString()};
    db.personalRoutes17 = [...rows.filter(row => row.id !== route.id && (!route.arenaId || row.arenaId !== route.arenaId)), saved];
  }

  function saveRoute(route) {
    const previous = db.personalRoutes17;
    replaceRoute(route);
    const previousGames = db.games;
    db.games = applyRoutes(db,venues(),today());
    if (!save()) {
      db.games = previousGames;
      if (previous === undefined) delete db.personalRoutes17;
      else db.personalRoutes17 = previous;
      return false;
    }
    closeModal();
    render();
    return true;
  }

  function profilePanel() {
    const historical = history();
    const stored = db.personalRoutes17 ?? [];
    const rows = [...stored.filter(row => !row.ignored), ...[...historical.values()].filter(row => !stored.some(entry => entry.id === row.id))];
    return '<section class="card" id="rp17-personal-routes"><h2>Persönliche Strecken</h2>' +
      '<p>Standardstrecken zur Eishalle werden in neuen Spielen vorgeschlagen. Abweichende Fahrten kannst du direkt im Spiel eintragen.</p>' +
      (rows.length ? rows.sort((a, b) => a.name.localeCompare(b.name, 'de')).map(route => {
        const review = route.originKey !== homeKey(db.profile);
        const history = historical.get(route.id);
        const differing = [history, ...(history?.alternatives ?? [])].filter(row => row &&
          row.originKey === route.originKey && round(row.totalKm) !== round(route.totalKm) && (row.fromImport || history.fromImport));
        return '<article class="rp17-personal-route"><h3>' + esc(route.name) + '</h3><p>' + esc(format(route.address)) + '</p><p>' +
          esc(route.totalKm.toLocaleString('de-DE') + ' km' + (route.minutes == null ? '' : ' · ' + minutesText(route.minutes))) + '</p>' +
          ([route.outboundMinutes,route.inboundMinutes].some(value => value != null) ? '<p class="muted">Hinfahrt · ' +
            esc(route.outboundMinutes == null ? 'offen' : minutesText(route.outboundMinutes)) + ' · Rückfahrt · ' +
            esc(route.inboundMinutes == null ? 'offen' : minutesText(route.inboundMinutes)) + '</p>' : '') +
          (review ? '<p><strong>Überprüfen · Heimatadresse geändert</strong></p>' :
            route.fromHistory ? '<p class="muted">Vorschlag aus einem früheren Spiel</p>' : '') +
          (differing.length ? '<details><summary>Abweichende historische Strecken prüfen</summary>' + differing.map(row =>
            '<div class="row"><span>' + esc(row.totalKm.toLocaleString('de-DE') + ' km · ' + row.fromHistory) +
            '</span><button class="secondary" type="button" onclick="RP17Trips.editRoute(' + quote(route.id) + ',' + row.totalKm +
            ')">Diesen Wert prüfen</button></div>').join('') + '</details>' : '') +
          '<div class="row"><button class="secondary" type="button" onclick="RP17Trips.editRoute(' + quote(route.id) + ')">' +
          (review ? 'Strecke überprüfen' : route.fromHistory ? 'Vorschlag bearbeiten' : 'Strecke bearbeiten') + '</button>' +
          '<button class="secondary" type="button" onclick="RP17Trips.removeRoute(' + quote(route.id) + ')">' +
          (route.fromHistory ? 'Vorschlag ausblenden' : 'Strecke entfernen') + '</button></div></article>';
      }).join('') : '<p class="muted">Sobald du eine erste Fahrt als Standardstrecke speicherst, erscheint sie hier.</p>') + '</section>';
  }

  function editRoute(id, distance) {
    const historical = history();
    const known = historical.get(id);
    const route = distance === undefined ? knownRoute(db, {id}, historical) :
      [known, ...(known?.alternatives ?? [])].find(row => row?.totalKm === distance);
    if (!route) return;
    show('<h2>' + (route.review ? 'Strecke überprüfen' : 'Persönliche Strecke bearbeiten') + '</h2><p>' +
      esc(route.name + ' · ' + format(route.address)) + '</p>' +
      (route.review ? '<p>Prüfe die Werte für deine aktuelle Heimatadresse. Speichern ordnet die Strecke dieser Adresse zu.</p>' : '') +
      '<form autocomplete="off" onsubmit="RP17Trips.storeRoute(event,' + quote(id) + ')">' + legFields(route) +
      '<p class="muted">Sind beide Teilstrecken eingetragen, zählt ihre Summe. Du kannst auch nur die Gesamtkilometer eines früheren Spiels übernehmen.</p>' +
      field('Gesamtkilometer', 'totalKm', route.totalKm, 'number', 'min="0" step="any"') +
      field('Fahrzeit gesamt (Min., optional)', 'minutes', route.minutes, 'number', 'min="0" step="any"') +
      '<p data-route-message role="status"></p><div class="row"><button>Strecke speichern</button>' +
      '<button class="secondary" type="button" onclick="closeModal()">Abbrechen</button></div></form>');
  }

  function storeRoute(event, id) {
    event.preventDefault();
    const route = knownRoute(db, {id}, history());
    if (!route) return;
    const form = event.currentTarget;
    const trip = readLegs(form);
    trip.totalKm = sum(trip.outboundKm, trip.inboundKm) ?? nonnegative(form.elements.totalKm.value);
    trip.minutes = sum(trip.outboundMinutes, trip.inboundMinutes) ?? nonnegative(form.elements.minutes.value);
    if (trip.totalKm === null) {
      form.querySelector('[data-route-message]').textContent = 'Bitte gib Hin- und Rückfahrt oder die Gesamtkilometer ein.';
      return;
    }
    const {name, address, arenaId} = route;
    saveRoute({id, name, address, ...(arenaId ? {arenaId} : {}), ...trip, originKey: homeKey(db.profile)});
  }

  function removeRoute(id) {
    if (confirm('Strecke aus deinen Vorschlägen entfernen? Gespeicherte Spielkilometer bleiben erhalten.')) saveRoute({id, ignored: true});
  }

  function pending() {
    const archived = new Set((db.receipts ?? []).map(row => row.g?.id));
    const tasks = new Map();
    const emptyHistory = new Map();
    for (const game of db.games) {
      if (game.date < today() || !active14(game) || savedMileage(game) && !game.trip17NeedsReview || protectedMileage(game,archived,today()) ||
          ['Abgesagt','Abgelehnt'].includes(game.status)) continue;
      const destination = identify(game,venues());
      if (!destination || !RefProAddress.fullAddress(destination.address)) continue;
      const route = knownRoute(db,destination,emptyHistory);
      if (!route || route.review) tasks.set(destination.id,{...destination,game});
    }
    return [...tasks.values()];
  }

  function showPending(gameId) {
    const rows = pending().filter(row => !gameId || row.game.id === gameId);
    if (!rows.length) return;
    const start = format(startAddress(db.profile));
    show('<h2>Neuer Spielort erkannt – bitte Entfernung hinterlegen.</h2><p>Startadresse · ' +
      esc(start || 'Ergänze deine Startadresse im Profil.') + '</p><div class="rp17-distance-list">' + rows.map(row => {
        const maps = RefProNavigation.links(row.game,central15,db.profile.mapsPreference17,navigator,db.profile);
        return '<article><h3>' + esc(row.name) + '</h3><address>' +
          esc(RefProAddress.fullAddress(row.address) ? format(row.address) : 'Vollständige Stadionadresse fehlt.') + '</address>' +
          (maps ? '<div class="row">' + maps.order
            .filter(([label]) => label === 'Apple Karten' || start).map(([label,url]) => '<a class="btn secondary" ' + RefProNavigation.attributes(label,url) + '>Route berechnen · ' + label + '</a>').join('') + '</div>' : '') +
          '<form oninput="RP17Trips.previewDistance(this)" onsubmit="RP17Trips.storeDistance(event,' + quote(row.id) + ')">' +
          '<div class="rp17-fields"><label>Streckenangabe<select name="mode"><option value="oneway">Einfache Strecke</option>' +
          '<option value="return">Hin- und Rückfahrt</option></select></label>' + field('Kilometer', 'distance', '', 'number', 'min="0" step="0.01" required') +
          field('Fahrzeit hin (Minuten, optional)', 'trip_outboundMinutes', '', 'number', 'min="0" step="1"') +
          field('Fahrzeit zurück (Minuten, optional)', 'trip_inboundMinutes', '', 'number', 'min="0" step="1"') +
          '</div><p data-distance-preview aria-live="polite"></p><button>Speichern und für weitere Spiele übernehmen</button></form></article>';
      }).join('') + '</div><button class="secondary" onclick="closeModal()">Später erledigen</button>');
  }

  function previewDistance(form) {
    const trip = routeDistance(form.elements.distance.value, form.elements.mode.value);
    form.querySelector('[data-distance-preview]').textContent = trip ? trip.totalKm.toLocaleString('de-DE') + ' km gesamt · ' +
      money(trip.totalKm * (nonnegative(db.profile.cost) ?? .30)) + ' persönliche Fahrtkosten' : '';
  }

  function storeDistance(event, id) {
    event.preventDefault();
    const destination = pending().find(row => row.id === id);
    const form = event.currentTarget;
    const trip = routeDistance(form.elements.distance.value, form.elements.mode.value);
    if (!destination || !trip) return;
    trip.outboundMinutes = nonnegative(form.elements.trip_outboundMinutes.value);
    trip.inboundMinutes = nonnegative(form.elements.trip_inboundMinutes.value);
    trip.minutes = sum(trip.outboundMinutes,trip.inboundMinutes);
    const {name,address,arenaId} = destination;
    saveRoute({id,name,address,...(arenaId ? {arenaId} : {}),...values(trip),originKey:homeKey(db.profile)});
  }

  function useSaved() {
    const previous = db.games;
    const directory = venues();
    const games = previous.map(game => RefProAddress.normalizeCalendarVenue(game,directory));
    const next = applyRoutes({...db,games},directory,today());
    if (next.every((game,index) => game === previous[index])) return false;
    db.games = next;
    if (save()) return true;
    db.games = previous;
    return false;
  }

  return {...api, gameFields, initGame, openMap, saveGameTrip, replaceRoute, profilePanel, editRoute, storeRoute, removeRoute,
    pending, showPending, previewDistance, storeDistance, useSaved};
})();
