globalThis.RP17Trips = (() => {
  const {norm, fromProfile, fromGame, format, routeReady, matchVenue, parse} = RefProAddress;
  const {number, round, estimateMinutes} = RefProData;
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
    const address = fromProfile(profile);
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
    return key && key.length <= 512 ? {id: key, name: name || format(address), address} : null;
  }

  function values(route = {}) {
    return Object.fromEntries([...legKeys, 'totalKm', 'minutes'].map(key => [key, nonnegative(route[key])]));
  }

  function knownRoute(database, destination, history) {
    if (!destination) return null;
    const stored = database.personalRoutes17?.find(row => row.id === destination.id);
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
    const home = fromProfile(profile);
    const destination = identify(game, venues)?.address ?? fromGame(game);
    if (!routeReady(home) || !routeReady(destination)) return '';
    const query = new URLSearchParams({api: '1', origin: format(home), destination: format(destination), travelmode: 'driving'});
    return 'https://www.google.com/maps/dir/?' + query.toString();
  }

  const api = {homeKey, identify, historicalRoutes, knownRoute, mapsUrl};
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
  const minutesText = minutes => minutes === null ? '' : minutes + ' Minuten';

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
    const origin = fromProfile(db.profile);
    const originKey = homeKey(db.profile);
    const departure = game.departure && !remember ? game.departure : format(origin);
    const route = remember ? {...destination, ...trip, originKey} : null;
    if (changed) {
      game.km = trip.totalKm;
      game.travelTime = game.travelTime || minutesText(trip.minutes);
      game.route17 = {...trip, destination: format(destination?.address ?? fromGame(game))};
      game.routeSource = applied ? 'Persönliche Strecke' : 'Manuell';
      game.departure = departure;
      game.trip17Origin = before && sameDestination && !applied && !remember ?
        before.trip17Origin ?? (before.departure ? homeKey({address17: parse(before.departure)}) : db.tripHistoryOrigin17 ?? originKey) : originKey;
      game.trip17Variant = !applied && !remember;
    }
    return {ok: true, route};
  }

  function replaceRoute(route) {
    const rows = db.personalRoutes17 ?? [];
    db.personalRoutes17 = [...rows.filter(row => row.id !== route.id), route];
  }

  function saveRoute(route) {
    const previous = db.personalRoutes17;
    replaceRoute(route);
    if (!save()) {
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
          esc(route.totalKm.toLocaleString('de-DE') + ' km' + (route.minutes === null ? '' : ' · ' + minutesText(route.minutes))) + '</p>' +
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
    const {name, address} = route;
    saveRoute({id, name, address, ...trip, originKey: homeKey(db.profile)});
  }

  function removeRoute(id) {
    if (confirm('Strecke aus deinen Vorschlägen entfernen? Gespeicherte Spielkilometer bleiben erhalten.')) saveRoute({id, ignored: true});
  }

  return {...api, gameFields, initGame, openMap, saveGameTrip, replaceRoute, profilePanel, editRoute, storeRoute, removeRoute};
})();
