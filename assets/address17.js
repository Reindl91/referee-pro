globalThis.RefProAddress = (() => {
  const keys = ['street', 'houseNumber', 'postalCode', 'city', 'country'];
  const countries = {
    DE: ['Deutschland', 'DEU', 'Germany'], AT: ['Österreich', 'AUT', 'Austria'],
    CH: ['Schweiz', 'CHE', 'Switzerland', 'Suisse'], CZ: ['Tschechien', 'CZE'], FR: ['Frankreich', 'FRA', 'France'],
    IT: ['Italien', 'ITA', 'Italy'], NL: ['Niederlande', 'NLD'], PL: ['Polen', 'POL']
  };
  const clean = value => String(value ?? '').replace(/stra[?�]e\b/giu, match => match[0] + 'traße')
    .replace(/\bst[?�]dtische([snmr]?)\b/giu, (match, ending) => match[0] + 'tädtische' + ending).replace(/\s+/g, ' ').trim();
  const norm = value => clean(value).toLowerCase().replace(/ß/g, 'ss').normalize('NFD')
    .replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const countryCode = value => {
    const name = norm(value);
    return Object.keys(countries).find(code =>
      [code, ...countries[code]].some(alias => norm(alias) === name)) ?? (/^[a-z]{2,3}$/i.test(clean(value)) ? clean(value).toUpperCase() : '');
  };
  const countryName = value => countries[countryCode(value)]?.[0] ?? clean(value);
  function cleanAddress(address) {
    return Object.fromEntries(keys.map(key => [key, key === 'country' ?
      countryName(address?.[key]) : clean(address?.[key])]));
  }
  const streetPart = address => [address.street, address.houseNumber].filter(Boolean).join(' ');
  const locality = address => [address.postalCode, address.city].filter(Boolean).join(' ');
  const populated = address => keys.slice(0, -1).some(key => address[key]);
  const format = address => populated(address) ? [streetPart(address), locality(address), address.country].filter(Boolean).join(', ') : '';
  const routeReady = address => Boolean(address.street && (address.postalCode || address.city));
  const fullAddress = address => Boolean(routeReady(address) && address.houseNumber && address.postalCode && address.city && address.country);
  const splitStreet = value => {
    const text = clean(value);
    const match = /^(.*?\p{L}.*?)\s+(\d+[\p{L}]?(?:\s*[-/]\s*\d+[\p{L}]?)?)$/u.exec(text);
    return match ? {street: clean(match[1]), houseNumber: clean(match[2])} : {street: text, houseNumber: ''};
  };

  function parseParts(raw, defaultCountry) {
    const parts = String(raw ?? '').split(/[,·\n]/).flatMap(part => {
      const match = /^(.*?\p{L}.*?)\s+((?:(?:DE|AT|CH)-)?\d{4,5}\s+\p{L}.*)$/iu.exec(clean(part));
      return match ? match.slice(1) : [part];
    }).map(clean).filter(Boolean);
    let country = defaultCountry;
    if (parts.length > 1 && countries[countryCode(parts.at(-1))]) country = countryName(parts.pop());
    const locationIndex = parts.findIndex(part => /^(?:(?:DE|AT|CH)-)?\d{4,5}(?:\s|$)/i.test(part));
    if (locationIndex === -1) return cleanAddress({...splitStreet(parts[0]), city: parts.slice(1).join(', '), country});
    const [, prefix, postalCode, tail = ''] = /^(?:(DE|AT|CH)-)?(\d{4,5})(?:\s+(.*))?$/i.exec(parts[locationIndex]);
    if (prefix) country = countryName(prefix);
    const city = tail || parts[locationIndex + 1] || '';
    const candidate = parts[locationIndex - 1] || parts[locationIndex + (tail ? 1 : 2)] || '';
    // Historical arena entries occasionally include the arena name before the street without a separator.
    const street = candidate.replace(/^Eisstadion\s+Bad Tölz\s+(?=Am Sportpark)/i, '');
    return cleanAddress({...splitStreet(street), postalCode, city, country});
  }

  function calendarParts(raw) {
    const text = String(raw ?? '').trim();
    const unsigned = text.replace(/^[-–—]\s+(?=(?:(?:DE|AT|CH)-)?\d{4,5}\b)/i, '');
    if (/^(?:(?:DE|AT|CH)-)?\d{4,5}\b/i.test(unsigned) && fullAddress(parseParts(unsigned, 'Deutschland'))) {
      return {name:'', address:unsigned, addressOnly:true};
    }
    const match = /^(.*?)\s+[-–—]\s+(\S.*)$/s.exec(text);
    if (!match) return {name:'', address:text};
    const [, label, tail] = match;
    const postalFirst = /^(?:(?:DE|AT|CH)-)?\d{4,5}(?=[,·\s]|$)/i.test(tail);
    if (postalFirst && splitStreet(label).houseNumber) return {name:'', address:label + ', ' + tail};
    const arenaName = /(?:arena|stadion|eishalle|eissport[ -]?(?:halle|zentrum)|ice rink)\b/i.test(label);
    const address = parseParts(tail, 'Deutschland');
    if (address.postalCode && (postalFirst && arenaName || address.street && address.houseNumber)) return {name:clean(label), address:tail};
    return {name:'', address:text};
  }

  function parse(raw, defaultCountry = 'Deutschland') {
    return parseParts(calendarParts(raw).address, defaultCountry);
  }

  const venueName = raw => {
    const parts = calendarParts(raw);
    return parts.addressOnly ? '' : parts.name || clean(raw);
  };

  function calendarAddressRepair(game) {
    const {name, addressOnly, address:raw} = calendarParts(game.calendarLocation);
    if (!name && !addressOnly || !game.address17 && !game.address) return null;
    const address = parseParts(raw, 'Deutschland');
    if (!address.street || !address.houseNumber || !address.postalCode || !address.city) return null;
    // The old importer parsed the full location, including the arena label, as one address.
    const old = parseParts(game.calendarLocation, 'Deutschland');
    if (keys.every(key => old[key] === address[key])) return null;
    if (game.city && ![old.city, address.city].some(city => norm(city) === norm(game.city))) return null;
    const saved = [game.address17 && cleanAddress(game.address17), game.address && parseParts(game.address, 'Deutschland')].filter(Boolean);
    if (!saved.every(entry => keys.every(key => old[key] === entry[key]))) return null;
    return address;
  }

  function fromProfile(profile) {
    if (profile.address17) return cleanAddress(profile.address17);
    const raw = clean(profile.city);
    const match = /^(?:(DE|AT|CH)-)?(\d{4,5})\s*[,]?\s*(.*)$/i.exec(raw);
    return cleanAddress({...splitStreet(profile.street), postalCode: match?.[2], city: match ? match[3] : raw,
      country: profile.country || match?.[1] || 'Deutschland'});
  }

  function fromGame(game) {
    const corrected = calendarAddressRepair(game);
    if (corrected) return corrected;
    if (game.address17) return cleanAddress(game.address17);
    const parsed = parse(game.address || game.calendarLocation || (/\d{4,5}/.test(game.venue || '') ? game.venue : ''));
    return cleanAddress({...parsed, city: parsed.city || game.city});
  }

  const genericVenueNames = new Set(['eisstadion', 'eishalle', 'eisarena', 'arena', 'ice rink']);
  function venueEntry(row) {
    const parsedAddress = row.address17 ? cleanAddress(row.address17) : parse(row.address);
    const address = {...parsedAddress,city:parsedAddress.city || clean(row.city)};
    const parsed = streetPart(address);
    const head = String(row.address || '').split(/[,·]/, 1)[0].trim();
    const prefix = parsed && head.endsWith(parsed) ? head.slice(0, -parsed.length).trim() : head;
    const name = clean(row.name) || (prefix && norm(prefix) !== norm(parsed) ? prefix : '') || row.city || '';
    const aliases = Array.isArray(row.aliases) ? row.aliases : String(row.aliases || '').split(',');
    return {id: row.id || '', name: genericVenueNames.has(norm(name)) && row.city ? name + ' ' + row.city : name,
      aliases: [name, ...aliases].map(norm).filter(alias => alias && !genericVenueNames.has(alias)), city: norm(row.city), address};
  }

  const indexedVenues = new WeakMap();
  function entriesFor(rows) {
    // During the initial account sync the public arena directory may not have loaded yet.
    if (rows == null) return [];
    if (!indexedVenues.has(rows)) indexedVenues.set(rows, rows.map(venueEntry));
    return indexedVenues.get(rows);
  }

  const includes = (whole, part) => part && (' ' + whole + ' ').includes(' ' + part + ' ');
  const locationKey = value => norm(value).replace(/ae/g,'a').replace(/oe/g,'o').replace(/ue/g,'u');
  const streetKey = value => locationKey(value).replace(/str\b/g,'strasse').replace(/\s+strasse\b/g,'strasse');
  const addressKey = address => keys.map(key => key === 'street' ? streetKey(address[key]) : locationKey(address[key])).join('|');
  function matchVenue(input, rows, requireAddress = true) {
    const names = [input.venue, input.calendarLocation].map(norm).filter(Boolean);
    const address = fromGame(input);
    const explicit = input.address17 || input.address || (/\d{4,5}/.test(input.calendarLocation || '') ? input.calendarLocation : '');
    const compatible = entry => {
      if (!explicit) return true;
      if (address.postalCode && entry.address.postalCode && address.postalCode !== entry.address.postalCode) return false;
      return !address.street || !entry.address.street || streetKey(address.street) === streetKey(entry.address.street) &&
        (!address.houseNumber || !entry.address.houseNumber || norm(address.houseNumber) === norm(entry.address.houseNumber));
    };
    const pool = entriesFor(rows).filter(entry => (!requireAddress || routeReady(entry.address)) && compatible(entry));
    const sameAddress = fullAddress(address) && pool.filter(entry => fullAddress(entry.address) &&
      addressKey(entry.address) === addressKey(address));
    const stable = input.arenaId17 && pool.find(entry => entry.id === input.arenaId17);
    if (stable) return stable;
    if (sameAddress?.length === 1) return sameAddress[0];
    const exact = pool.filter(entry => names.some(text => entry.aliases.includes(text)));
    if (exact.length) return exact.length === 1 ? exact[0] : null;
    const named = pool.filter(entry => names.some(text => entry.aliases.some(alias => alias.length > 5 && includes(text, alias))));
    if (named.length) return named.length === 1 ? named[0] : null;
    if (fullAddress(address)) return null;
    const partial = pool.filter(entry => {
      const city = norm(address.city || input.city);
      const cities = [entry.city, norm(entry.address.city)].filter(Boolean);
      return (address.postalCode && entry.address.postalCode === address.postalCode) ||
        cities.some(candidate => candidate === city || candidate.length > 3 && names.some(text => includes(text, candidate)));
    });
    return partial.length === 1 ? partial[0] : null;
  }

  function importedVenue(game, rows, entry = matchVenue(game, rows)) {
    const address = entry?.address ?? fromGame(game);
    if (!routeReady(address)) return game;
    const preserveLabel = venueName(game.venue) && norm(game.venue) !== norm(game.calendarLocation);
    return {...game, venue: preserveLabel ? game.venue : entry?.name || game.venue,
      city: address.city || game.city, address17: address, address: format(address), ...(entry?.id ? {arenaId17: entry.id} : {})};
  }

  function normalizeCalendarVenue(game, rows) {
    if (!calendarParts(game.calendarLocation).addressOnly) return game;
    const repair = calendarAddressRepair(game);
    const address = fromGame(game);
    if (!fullAddress(address)) return game;
    const match = matchVenue(game,rows);
    const venue = venueName(game.venue) || match?.name || '';
    if (!repair && game.venue === venue && game.arenaId17 === match?.id && (game.address || game.address17)) return game;
    return {...game, venue, ...(repair || !game.address && !game.address17 ? {city:address.city,address17:address,address:format(address)} : {}),
      ...(match?.id ? {arenaId17:match.id} : {})};
  }

  const api = {cleanAddress, norm, format, locality, streetPart, routeReady, fullAddress, fromGame, fromProfile, countryCode, parse, venueName,
    calendarParts, calendarAddressRepair, venueEntry, matchVenue, importedVenue, normalizeCalendarVenue, addressKey};
  if (typeof document === 'undefined') return api;
  let postalData;
  const inputNames = {street: 'Straße', houseNumber: 'Hausnummer', postalCode: 'PLZ', city: 'Ort', country: 'Land'};
  const currentVenues = () => central15?.venues ?? [];

  function fields(kind, value) {
    const initial = kind === 'profile' ? fromProfile(value) : fromGame(value);
    const corrected = kind === 'game' && calendarAddressRepair(value);
    return '<fieldset class="rp17-address" data-address="' + kind + '" data-initial="' + esc(JSON.stringify(initial)) + '"' +
      (corrected ? ' data-repaired="true"' : '') + '><legend>' + (kind === 'profile' ? 'Anschrift' : 'Adresse der Eishalle') +
      '</legend><div class="rp17-fields">' + keys.map(key => {
        const name = 'address17_' + key;
        return '<label>' + inputNames[key] + '<input name="' + name + '" value="' + esc(initial[key]) +
          '" maxlength="110" autocomplete="off"' +
          (key === 'country' ? ' list="rp17-countries-' + kind + '"' : '') + '></label>';
      }).join('') + '</div><datalist id="rp17-countries-' + kind + '">' +
      Object.values(countries).map(([name]) => '<option value="' + esc(name) + '">').join('') +
      '</datalist><div data-postal17 aria-live="polite"></div><div data-suggest17 aria-live="polite"></div></fieldset>';
  }

  function read(box) {
    return cleanAddress(Object.fromEntries(keys.map(key => [key, box.querySelector('[name="address17_' + key + '"]').value])));
  }
  function fill(box, address) {
    const value = cleanAddress(address);
    for (const key of keys) box.querySelector('[name="address17_' + key + '"]').value = value[key];
    box.dataset.autoCity = '';
    box.querySelector('[data-postal17]').replaceChildren();
    box.querySelector('[data-suggest17]').replaceChildren();
    box.dispatchEvent(new Event('input', {bubbles: true}));
  }
  function selection(container, text, rows, choose) {
    container.replaceChildren();
    if (!rows.length) return;
    const label = document.createElement('p');
    label.textContent = text;
    container.append(label);
    const list = document.createElement('div');
    list.className = 'row';
    for (const row of rows) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'secondary';
      button.textContent = row.label;
      button.addEventListener('click', () => choose(row));
      list.append(button);
    }
    container.append(list);
  }
  function postalIndex() {
    postalData ??= fetch(new URL('./data/postcodes17.json', document.baseURI)).then(response => {
      if (!response.ok) throw Error();
      return response.json();
    }).catch(() => { postalData = undefined; return {}; });
    return postalData;
  }
  async function postalSuggestions(box) {
    const {postalCode, country} = read(box), code = countryCode(country);
    const container = box.querySelector('[data-postal17]');
    container.replaceChildren();
    if (!/^(\d{4}|\d{5})$/.test(postalCode) || !['DE', 'AT', 'CH'].includes(code)) return;
    const index = await postalIndex();
    if (!box.isConnected || read(box).postalCode !== postalCode || countryCode(read(box).country) !== code) return;
    const cities = index[code]?.[postalCode] || [];
    const input = box.querySelector('[name=address17_city]');
    const set = city => {
      input.value = city;
      box.dataset.autoCity = city;
      container.replaceChildren();
      input.dispatchEvent(new Event('input', {bubbles: true}));
    };
    if (cities.length === 1 && (!input.value || input.value === box.dataset.autoCity)) set(cities[0]);
    else if (cities.length > 1 || cities.length === 1 && norm(input.value) !== norm(cities[0])) {
      if (input.value && input.value === box.dataset.autoCity) input.value = '';
      selection(container, 'Orte zu dieser PLZ', cities.map(city => ({label: city})), row => set(row.label));
    }
  }

  function venueSuggestions(raw) {
    const term = norm(raw);
    if (term.length < 2) return [];
    return entriesFor(currentVenues()).filter(entry => entry.aliases.some(alias => alias.includes(term)) ||
      entry.city.includes(term) || norm(format(entry.address)).includes(term)).slice(0, 6);
  }
  function selectVenue(box, venue) {
    box.closest('form').elements.venue.value = venue.name;
    fill(box, venue.address);
  }
  function suggestVenues(box, target) {
    const container = box.querySelector('[data-suggest17]');
    container.replaceChildren();
    const form = box.closest('form');
    const venues = box.dataset.address === 'game' ? venueSuggestions(target === form.elements.venue ?
      target.value : target.name === 'address17_postalCode' ? target.value : target.value || form.elements.venue.value) : [];
    if (venues.length) {
      selection(container, 'Eishallen aus dem Verzeichnis', venues.map(venue => ({
        label: venue.name + ' · ' + format(venue.address), venue
      })), row => selectVenue(box, row.venue));
    }
  }

  function applyFields(form, values, {always = false} = {}) {
    const box = form.querySelector('[data-address]');
    if (!box) return;
    for (const key of keys) delete values['address17_' + key];
    const address = read(box);
    const initial = JSON.parse(box.dataset.initial);
    if (!always && !box.dataset.repaired && keys.every(key => address[key] === initial[key])) return;
    values.address17 = address;
    if (box.dataset.address === 'profile') {
      values.street = streetPart(address);
      values.city = locality(address);
      values.country = address.country;
    } else {
      values.address = format(address);
      values.city = address.city;
    }
  }

  document.addEventListener('input', event => {
    const target = event.target;
    if (typeof target.closest !== 'function') return;
    const form = target.closest('form');
    const box = target.closest('[data-address]') || (target.name === 'venue' && form?.querySelector('[data-address=game]'));
    if (!box || target === box) return;
    if (target.name === 'address17_postalCode' || target.name === 'address17_country') postalSuggestions(box);
    suggestVenues(box, target);
  });
  document.addEventListener('change', event => {
    const target = event.target;
    if (target.name !== 'venue') return;
    const box = target.closest('form')?.querySelector('[data-address=game]');
    if (!box) return;
    const before = read(box);
    const initial = JSON.parse(box.dataset.initial);
    const chosen = matchVenue({venue: target.value}, currentVenues());
    if (chosen && (!routeReady(before) || keys.every(key => before[key] === initial[key]))) selectVenue(box, chosen);
  });

  return {...api, fields, applyFields};
})();
