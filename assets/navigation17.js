globalThis.RefProNavigation = (() => {
  function links(game, content, preference, device = {}, profile) {
    const resolved = RefProClubs.importVenue(game, content);
    const venue = RefProAddress.fromGame(resolved);
    if (!venue.street || !venue.city || !venue.postalCode) return null;
    const address = RefProAddress.format(venue);
    const origin = profile && RefProData.startAddress(profile);
    const start = origin && RefProAddress.routeReady(origin) ? RefProAddress.format(origin) : '';
    const apple = 'https://maps.apple.com/?' + new URLSearchParams({daddr:address, dirflg:'d', ...(start ? {saddr:start} : {})});
    const google = 'https://www.google.com/maps/dir/?' + new URLSearchParams({api:'1', destination:address, travelmode:'driving', ...(start ? {origin:start} : {})});
    const isiPhone = /iPhone|iPad|iPod/i.test(device.userAgent || '') || device.platform === 'MacIntel' && device.maxTouchPoints > 1;
    const order = preference === 'apple' || preference !== 'google' && isiPhone ?
      [['Apple Karten', apple], ['Google Maps', google]] : [['Google Maps', google], ['Apple Karten', apple]];
    const catalogEntry = resolved.arenaId17 && content?.venues?.find(row => row.id === resolved.arenaId17);
    const confirmAddress = catalogEntry?.verified === false &&
      RefProAddress.format(RefProAddress.venueEntry(catalogEntry).address) === address;
    return {address, start, order, confirmAddress};
  }
  function panel(game) {
    const directions = links(game, central15, db.profile.mapsPreference17, navigator, db.profile);
    if (!directions) return '<section class="rp17-navigation"><h3>Navigation zum Eisstadion</h3>' +
      '<p class="muted">Für die Navigation fehlen Straße, Postleitzahl oder Ort. Ergänze die Stadionadresse im Spiel.</p></section>';
    return '<section class="rp17-navigation"><h3>Navigation zum Eisstadion</h3><address>' + esc(directions.address) + '</address>' +
      (directions.start ? '<p class="muted">Startadresse · ' + esc(directions.start) + '</p>' : '') +
      (directions.confirmAddress ? '<p class="muted">Diese Adresse aus dem Hallenverzeichnis bitte vor der Abfahrt prüfen.</p>' : '') + '<div class="row">' +
      directions.order.map(([label, url], index) => '<a class="btn' + (index ? ' secondary' : '') +
        '" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">Route mit ' + label + '</a>').join('') + '</div></section>';
  }
  function open(gameId) {
    const game = db.games.find(item => item.id === gameId);
    if (!game) return;
    const directions = links(game,central15,db.profile.mapsPreference17,navigator,db.profile);
    show('<h2>Route zum Eisstadion</h2>' + (directions?.start ? panel(game) :
      '<p>' + (directions ? 'Ergänze deine Startadresse im Profil.' : 'Ergänze die Stadionadresse im Spiel.') + '</p>' +
      (directions ? '<button onclick="closeModal();go(&quot;Profil&quot;)">Profil öffnen</button>' :
        '<button onclick="editGame(' + esc(JSON.stringify(game.id)) + ')">Spiel bearbeiten</button>')) +
      '<button class="secondary" onclick="RP17Dialog.dismiss()">Schließen</button>');
  }
  return {links, panel, open};
})();
