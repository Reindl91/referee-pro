globalThis.RefProNavigation = (() => {
  function coordinates(source) {
    const point = source?.coordinates ?? source;
    const latitude = RefProData.number(point?.latitude ?? point?.lat);
    const longitude = RefProData.number(point?.longitude ?? point?.lng ?? point?.lon);
    return latitude !== null && longitude !== null && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 ?
      latitude + ',' + longitude : '';
  }
  function links(game, content, preference, device = {}, profile) {
    const resolved = RefProClubs.importVenue(game, content);
    const venue = RefProAddress.fromGame(resolved);
    const address = venue.street && venue.city && venue.postalCode ? RefProAddress.format(venue) : '';
    const catalogEntry = resolved.arenaId17 && content?.venues?.find(row => row.id === resolved.arenaId17);
    const catalogAddress = catalogEntry ? RefProAddress.format(RefProAddress.venueEntry(catalogEntry).address) : '';
    const point = coordinates(resolved.venueCoordinates ?? resolved.address17) ||
      ((!address || address === catalogAddress) && coordinates(catalogEntry));
    if (!address && !point) return null;
    const origin = profile && RefProData.startAddress(profile);
    const start = origin && RefProAddress.routeReady(origin) ? RefProAddress.format(origin) : '';
    // Apple's legacy Map Link uses the current location when saddr is omitted.
    const apple = 'https://maps.apple.com/?' + new URLSearchParams({daddr:point || address, dirflg:'d'});
    const google = 'https://www.google.com/maps/dir/?' + new URLSearchParams({api:'1', destination:address || point, travelmode:'driving', ...(start ? {origin:start} : {})});
    const isiPhone = /iPhone|iPad|iPod/i.test(device.userAgent || '') || device.platform === 'MacIntel' && device.maxTouchPoints > 1;
    const order = preference === 'apple' || preference !== 'google' && isiPhone ?
      [['Apple Karten', apple], ['Google Maps', google]] : [['Google Maps', google], ['Apple Karten', apple]];
    const confirmAddress = catalogEntry?.verified === false && address && catalogAddress === address;
    return {address:address || point, start, order, confirmAddress};
  }
  function attributes(label,url) {
    return 'href="' + esc(url) + '" rel="noopener noreferrer"' + (label==='Apple Karten' ? '' : ' target="_blank"');
  }
  function panel(game) {
    const directions = links(game, central15, db.profile.mapsPreference17, navigator, db.profile);
    if (!directions) return '<section class="rp17-navigation"><h3>Navigation zum Eisstadion</h3>' +
      '<p class="muted">Für die Navigation fehlen Straße, Postleitzahl oder Ort. Ergänze die Stadionadresse im Spiel.</p></section>';
    return '<section class="rp17-navigation"><h3>Navigation zum Eisstadion</h3><address>' + esc(directions.address) + '</address>' +
      '<p class="muted">Apple Karten startet am aktuellen Standort.</p>' +
      (directions.confirmAddress ? '<p class="muted">Diese Adresse aus dem Hallenverzeichnis bitte vor der Abfahrt prüfen.</p>' : '') + '<div class="row">' +
      directions.order.map(([label, url], index) => '<a class="btn' + (index ? ' secondary' : '') +
        '" ' + attributes(label,url) + '>Route mit ' + label + '</a>').join('') + '</div></section>';
  }
  function button(game) {
    const directions = links(game,central15,db.profile.mapsPreference17,navigator,db.profile);
    if (directions?.order[0][0] === 'Apple Karten') {
      return '<a class="btn secondary" ' + attributes(...directions.order[0]) +
        ' aria-label="Route in Apple Karten starten">Route</a>';
    }
    return '<button class="secondary" onclick="RefProNavigation.open(' + esc(JSON.stringify(game.id)) + ')">Route</button>';
  }
  function open(gameId) {
    const game = db.games.find(item => item.id === gameId);
    if (!game) return;
    const directions = links(game,central15,db.profile.mapsPreference17,navigator,db.profile);
    show('<h2>Route zum Eisstadion</h2>' + (directions ? panel(game) :
      '<p>Ergänze die Stadionadresse im Spiel.</p><button onclick="editGame(' +
      esc(JSON.stringify(game.id)) + ')">Spiel bearbeiten</button>') +
      '<button class="secondary" onclick="RP17Dialog.dismiss()">Schließen</button>');
  }
  return {links, attributes, panel, button, open};
})();
