globalThis.RefProArenas = (() => {
  const {norm, cleanAddress, fullAddress, format, parse, venueEntry, venueName, calendarParts} = RefProAddress;
  const slug = value => norm(value).replace(/ /g, '-');
  const nameLikeArena = /arena|stadion|eishalle|eissport|eisbahn|kunsteis|ice rink|patinoire/i;
  const text = value => typeof value === 'string' ? value.trim().replace(/\s+/gu, ' ').slice(0, 130) : '';

  function record({name, city, address, source}, official = false) {
    name = text(venueName(name));
    city = text(city);
    const parts = cleanAddress(typeof address === 'string' ? parse(address, official ? '' : 'Deutschland') : address);
    city ||= parts.city;
    if (!name || !city || !official && (!nameLikeArena.test(name) || /[,\d]{4}|@|https?:/i.test(name))) return null;
    const key = slug(city + ' ' + name);
    if (!key) return null;
    const address17 = cleanAddress({...parts, city, country:parts.country || (official ? '' : 'Deutschland')});
    return {id:key.slice(0, 63).replace(/-+$/,''), name, city, aliases:[], address17, address:fullAddress(address17) ? format(address17) : '',
      ...(official ? {venueSource:source} : {calendarCandidate:true}), verified:false};
  }

  function published(row) {
    if (!row?.venue || !row.scheduleSource) return null;
    const [city,name] = row.venue.split(/\s+-\s+(.+)/);
    return record({name:name || row.venue, city:row.city || (name ? city : ''), address:row.address, source:row.scheduleSource}, true);
  }

  function fromCalendar(location) {
    const {name,address} = calendarParts(location);
    if (name) return record({name, address});
    const match = /^(.*?)\s+-\s+(.+)$/.exec(location ?? '');
    return match && nameLikeArena.test(match[2]) ? record({name:match[2], city:match[1]}) : null;
  }

  function equivalent(left, right) {
    if (left.id && left.id === right.id) return true;
    if (!left.city || left.city !== right.city) return false;
    if (fullAddress(left.address) && fullAddress(right.address)) return norm(format(left.address)) === norm(format(right.address));
    const key = value => norm(value).replace(/^stadtisches? /, '');
    const distinct = value => /\b(trainingshalle|halle \d+|eisflache \d+)\b/.exec(norm(value))?.[0] ?? '';
    return distinct(left.name) === distinct(right.name) && [left.name, ...left.aliases].map(key)
      .some(alias => alias && [right.name, ...right.aliases].map(key).includes(alias));
  }

  function merge(current = [], newcomers = []) {
    const rows = [...current];
    const entries = rows.map(venueEntry);
    for (const candidate of newcomers) {
      const entry = venueEntry(candidate);
      const matches = entries.map((row,index) => equivalent(row,entry) ? index : -1).filter(index => index !== -1);
      if (matches.length > 1) continue;
      if (!matches.length) { rows.push(candidate); entries.push(entry); continue; }
      const index = matches[0], row = rows[index];
      const aliases = [...new Set([...(Array.isArray(row.aliases) ? row.aliases : String(row.aliases || '').split(',').map(text)),
        candidate.name, ...(candidate.aliases ?? [])])].filter(name => norm(name) !== norm(row.name)).slice(0,40);
      const freshAddress = candidate.address && !row.verified && !fullAddress(venueEntry(row).address);
      rows[index] = {...row, aliases, ...(freshAddress ? {address:candidate.address,address17:candidate.address17} : {}),
        ...(candidate.venueSource && !row.venueSource ? {venueSource:candidate.venueSource} : {}),
        ...(freshAddress && candidate.calendarCandidate ? {calendarCandidate:true} : {})};
      entries[index] = venueEntry(rows[index]);
    }
    return rows;
  }

  let lastSubmitted = '';
  function submit(rows) {
    const locations = [...new Set(rows.map(row => row.calendarLocation).filter(location => fromCalendar(location)))].slice(0,40);
    const key = locations.join('\n');
    if (!key || key === lastSubmitted || !globalThis.RefProAuth) return;
    lastSubmitted = key;
    for (let i=0; i<locations.length; i+=8) {
      RefProAuth.service('venues',{locations:locations.slice(i,i+8)}).catch(() => { if (lastSubmitted === key) lastSubmitted = ''; });
    }
  }

  return {record,published,fromCalendar,merge,submit};
})();
