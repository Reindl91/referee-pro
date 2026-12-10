globalThis.RefProNavigation = (() => {
  function links(game, content, preference, device = {}, profile) {
    const resolved = RefProClubs.importVenue(game, content);
    const venue = RefProAddress.fromGame(resolved);
    if (!venue.street || !venue.city || !venue.postalCode) return null;
    const address = RefProAddress.format(venue);
    const origin = profile && RefProAddress.fromProfile(profile);
    const start = origin && RefProAddress.routeReady(origin) ? RefProAddress.format(origin) : '';
    const apple = 'https://maps.apple.com/?' + new URLSearchParams({daddr:address, dirflg:'d', ...(start ? {saddr:start} : {})});
    const google = 'https://www.google.com/maps/dir/?' + new URLSearchParams({api:'1', destination:address, travelmode:'driving', ...(start ? {origin:start} : {})});
    const isiPhone = /iPhone|iPad|iPod/i.test(device.userAgent || '') || device.platform === 'MacIntel' && device.maxTouchPoints > 1;
    const order = preference === 'apple' || preference !== 'google' && isiPhone ?
      [['Apple Karten', apple], ['Google Maps', google]] : [['Google Maps', google], ['Apple Karten', apple]];
    const catalogEntry = resolved.arenaId17 && content?.venues?.find(row => row.id === resolved.arenaId17);
    const confirmAddress = catalogEntry?.verified === false &&
      RefProAddress.format(RefProAddress.venueEntry(catalogEntry).address) === address;
    return {address, order, confirmAddress};
  }
  function panel(game) {
    const directions = links(game, central15, db.profile.mapsPreference17, navigator, db.profile);
    if (!directions) return '<section class="rp17-navigation"><h3>Navigation zum Eisstadion</h3>' +
      '<p class="muted">Für die Navigation fehlen Straße, Postleitzahl oder Ort. Ergänze die Stadionadresse im Spiel.</p></section>';
    return '<section class="rp17-navigation"><h3>Navigation zum Eisstadion</h3><address>' + esc(directions.address) + '</address>' +
      (directions.confirmAddress ? '<p class="muted">Diese Adresse aus dem Hallenverzeichnis bitte vor der Abfahrt prüfen.</p>' : '') + '<div class="row">' +
      directions.order.map(([label, url], index) => '<a class="btn' + (index ? ' secondary' : '') +
        '" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">Route mit ' + label + '</a>').join('') + '</div></section>';
  }
  return {links, panel};
})();
