globalThis.RefProFees = (() => {
  const clean = value => String(value ?? '').trim();
  const norm = value => clean(value).toLowerCase().replace(/ß/g, 'ss').normalize('NFD')
    .replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, ' ').trim();

  function phases(value) {
    const text = norm(value);
    const pre = /\bpre\s*play\s*offs?\b|\bpreplayoffs?\b/.test(text);
    const otherPlayoffs = text.replace(/\bpre\s*play\s*offs?\b|\bpreplayoffs?\b/g, '');
    const found = [];
    if (pre) found.push('pre-playoffs');
    if (/\bplay\s*offs?\b|\bhalbfinale\b|\bviertelfinale\b/.test(otherPlayoffs)) found.push('playoffs');
    if (/\bplay\s*downs?\b/.test(text)) found.push('playdowns');
    if (/\babstiegsrunde\b/.test(text)) found.push('abstiegsrunde');
    if (/\bmeisterrunde\b/.test(text) && !found.length) found.push('meisterrunde');
    if (/\b(?:endturnier|finalturnier)\b/.test(text)) found.push('endturnier');
    if (/\b(?:qualifikation|qualifikationsrunde|findungsrunde|findung|aufstiegsrunde)\b/.test(text)) found.push('qualifikation');
    if (/\b(?:haupt|vor|regular|vorrunde)runde\b|\b(?:hauptrunde|vorrunde|regular|regular season|grundrunde)\b/.test(text)) found.push('hauptrunde');
    return found;
  }

  function classification(value) {
    const text = norm(value);
    if (/\b(?:testspiele?|freundschaftsspiele?|sichtung)\b/.test(text) ||
        /\bpokal\b/.test(text) && !/bezirksliga/.test(text)) return null;
    const age = /\bu\s*(7|9|11|13|15|17|20|23)\b/.exec(text)?.[1];
    const bev = !/^deb\b/.test(text) && /\b(?:bev|bayernliga|landesliga|bezirksliga)\b/.test(text);
    const female = /\b(?:frauen|damen)\b/.test(text);
    const phase = phases(text);
    if (/\bbezirksliga\b/.test(text) && /\bpokal\b/.test(text)) phase.push('pokal');
    if (age === '17' && /\bmeisterrunde\b/.test(text) && /\b(?:hf|halbfinale|finale)\b/.test(text)) {
      phase.splice(0, phase.length, 'playoffs-ab-hf');
    }
    let division = '';
    if (bev) {
      const level = /\b(bayernliga|landesliga|bezirksliga)\b/.exec(text)?.[1] ?? '';
      if (age) return {competition: 'BEV U' + age + (age === '20' && level === 'bayernliga' ? ' Bayernliga' : ''), phase};
      if (level) return {competition: 'BEV ' + level[0].toUpperCase() + level.slice(1) + (female ? ' Frauen' : ' Senioren'), phase};
    } else {
      if (/\boberliga\b/.test(text)) return {competition: 'DEB Oberliga', phase};
      if (/\bdfel\b|\bdeb frauen\b|\bfrauen bundesliga\b/.test(text)) return {competition: 'DEB DFEL', phase};
      if (/\bdnl\b|\bdeb u ?20\b/.test(text)) {
        const div = /\b(?:div(?:ision)?|dnl)\s+(iii|ii|i|[123])\b/.exec(text)?.[1];
        division = {i: '1', ii: '2', iii: '3'}[div] ?? div ?? (/\btop division\b/.test(text) ? '1' : '');
        if (division) return {competition: 'DEB DNL Division ' + division, phase};
      }
      if (/\bdeb\b/.test(text) && age && age !== '20') return {competition: 'DEB U' + age, phase};
    }
    return null;
  }

  function phaseFor(row) {
    return row.phase && row.phase !== 'regulär' ? [row.phase] : phases(row.label);
  }

  function matchesPhase(wanted, options) {
    if (options.includes('alle')) return true;
    if (!wanted.length || wanted.every(phase => phase === 'hauptrunde')) {
      return !options.length || options.includes('hauptrunde');
    }
    return wanted.every(phase => options.includes(phase));
  }

  function roleFrom(value) {
    const text = norm(value);
    const leading = /\b(hsr|hauptschiedsrichter|hauptreferee|head referee)\b/.test(text);
    const lines = /\b(lsr|lsp|linienrichter|linesperson|linesman)\b/.test(text);
    if (leading !== lines) return leading ? 'Hauptschiedsrichter' : 'Linienrichter';
    if (!leading && /^(?:sr|schiedsrichter|referee)$/.test(text)) return 'Schiedsrichter';
    return '';
  }

  function systemFrom(value) {
    const text = norm(value);
    if (/^[1-4](?:\s*er)?$/.test(text)) return text[0];
    const values = new Set([
      ...[...text.matchAll(/\b([1-4])\s*(?:er|mann|man|officials?)?\s*(?:system|mann|man|officials?)\b/g)].map(result => result[1]),
      ...[...text.matchAll(/\b(?:sr system|schiedsrichtersystem|system)\s+([1-4])\b/g)].map(result => result[1])
    ]);
    if (values.size === 1) return [...values][0];
    return '';
  }

  function competitionFields(game) {
    const manual = game.competitionEdited17 === true;
    return {
      league: !manual && game.officialLeague17 || game.league || '',
      org: (manual ? game.association ?? game.deb16?.org : game.deb16?.org ?? game.association) || '',
      age: (manual ? game.competitionAge17 ?? game.deb16?.age : game.deb16?.age ?? game.competitionAge17) || '',
      division: (manual ? game.competitionDivision17 ?? game.deb16?.division : game.deb16?.division ?? game.competitionDivision17) || '',
      phase: (manual ? game.competitionPhase17 ?? game.deb16?.phase : game.competitionPhase17 || game.deb16?.phase) || ''
    };
  }

  function context(game) {
    const fields = competitionFields(game);
    const title = Object.values(fields).filter(Boolean).join(' ');
    const description = game.calendarDescription17 ?? (!game.calendarUid ? game.notes : '');
    const fromLeague = classification(title);
    if (fields.phase || game.officialId15 || game.competitionEdited17 || game.calendarUid || game.officialPending17) return fromLeague;
    const fromText = classification([title, description].filter(Boolean).join(' '));
    if (fromLeague && fromText?.competition === fromLeague.competition && fromText.phase.length) return fromText;
    return fromLeague ?? fromText;
  }

  function assignment(game, available = []) {
    const detected = context(game);
    const candidates = detected ? available.filter(label => {
      const candidate = classification(label);
      return candidate?.competition === detected.competition && matchesPhase(detected.phase, candidate.phase);
    }) : [];
    const exact = available.find(label => norm(label) === norm(game.officialLeague17 || game.league));
    const tariff = clean(game.tariff) || (candidates.length === 1 ? candidates[0] : (!detected && exact) || '');
    const description = game.calendarDescription17 ?? (!game.calendarUid ? game.notes : '');
    return {
      tariff,
      role: clean(game.role) || roleFrom(game.assignmentRole17) || roleFrom(description),
      system: systemFrom(game.system) || systemFrom(game.assignmentSystem17) || systemFrom([game.league, description].filter(Boolean).join(' '))
    };
  }

  function inPeriod(row, day) {
    return /^\d{4}-\d{2}-\d{2}$/.test(day || '') && (!row.from || day >= row.from) && (!row.to || day <= row.to);
  }

  function secureSource(source) {
    try {
      const url = new URL(source);
      return url.protocol === 'https:' && !url.username && !url.password;
    } catch { return false; }
  }

  function selectOfficial(values, fees = []) {
    const fields = competitionFields(values);
    const explicit = classification([fields.league || values.tariff, fields.org, fields.age, fields.division, fields.phase].filter(Boolean).join(' '));
    const phase = fields.phase ? explicit?.phase ?? phases(fields.phase) : [];
    const manual = Boolean(values.tariff);
    const assignmentContext = manual ? classification(values.tariff) : context(values);
    let matches = fees.filter(row => row.verified === true && secureSource(row.source) &&
      row.season === values.season && inPeriod(row, values.date));
    if (manual) {
      matches = matches.filter(row => row.label === values.tariff || row.aliases?.some(alias => norm(alias) === norm(values.tariff)));
      const requested = phase.length ? phase : assignmentContext?.phase ?? [];
      if (requested.length || matches.some(row => row.phase)) matches = matches.filter(row => matchesPhase(requested, phaseFor(row)));
    } else {
      matches = assignmentContext ? matches.filter(row => {
        const kind = classification(row.label);
        return kind?.competition === assignmentContext.competition && matchesPhase(assignmentContext.phase, phaseFor(row));
      }) : [];
    }
    const requested = phase.length ? phase : assignmentContext?.phase ?? [];
    if (!manual && requested.some(item => item !== 'hauptrunde')) {
      const specific = matches.filter(row => phaseFor(row).length === requested.length &&
        requested.every(value => phaseFor(row).includes(value)));
      if (specific.length) matches = specific;
    }
    if (!manual) {
      const exact = matches.filter(row => row.label === fields.league || row.aliases?.some(alias => norm(alias) === norm(fields.league)));
      if (exact.length) matches = exact;
    }
    matches = matches.filter(row => String(row.system) === systemFrom(values.system));
    return matches.length === 1 ? matches[0] : null;
  }

  function rolesFor(row) {
    if (!row) return [];
    if (Number(row.system) <= 2 && Number.isFinite(row.h) && row.l == null) return ['Schiedsrichter'];
    return [Number.isFinite(row.h) ? 'Hauptschiedsrichter' : '', Number.isFinite(row.l) ? 'Linienrichter' : ''].filter(Boolean);
  }

  function needsPhase(game, fees) {
    const detected = context(game);
    if (!detected || detected.phase.length || !(game.officialId15 || game.competitionEdited17)) return false;
    return fees.some(row => row.verified === true && row.season === game.season && inPeriod(row, game.date) &&
      classification(row.label)?.competition === detected.competition && phaseFor(row).some(phase => !['alle','hauptrunde'].includes(phase)));
  }

  function options(game, fees) {
    if (needsPhase(game, fees)) return [];
    return ['1','2','3','4'].flatMap(system => rolesFor(selectOfficial({...game, tariff:'', system}, fees)).map(role => ({system, role})));
  }

  function classes(fees) {
    const groups = new Map();
    for (const row of fees) {
      const key = classification(row.label)?.competition;
      if (!key || row.verified !== true || !secureSource(row.source)) continue;
      if (!groups.has(key)) groups.set(key, []);
      for (const role of rolesFor(row)) {
        const system = String(row.system);
        const pairs = groups.get(key);
        if (!pairs.some(item => item.system === system && item.role === role)) pairs.push({system, role});
      }
    }
    return [...groups].map(([key, pairs]) => ({key, pairs:pairs.sort((a,b) => a.system.localeCompare(b.system) || a.role.localeCompare(b.role))}))
      .sort((a,b) => a.key.localeCompare(b.key, 'de', {numeric:true}));
  }

  function quote(values, fees = [], personal = []) {
    if (values.exception && values.exception !== 'regulär' || values.timeSurcharge === 'Ja' || !systemFrom(values.system)) return null;
    const role = roleFrom(values.role);
    if (!role) return null;
    const row = selectOfficial(values, fees);
    const label = values.tariff || row?.label;
    const system = systemFrom(values.system);
    const compatible = candidate => roleFrom(candidate) === role || Boolean(row && rolesFor(row)[0] === 'Schiedsrichter' &&
      [roleFrom(candidate), role].every(item => ['Schiedsrichter','Hauptschiedsrichter'].includes(item)));
    const direct = label ? personal.filter(row => row.label === label && row.season === values.season &&
      systemFrom(row.system) === system && compatible(row.role) && Number.isFinite(row.amount) && row.amount >= 0) : [];
    if (direct.length === 1) return {amount: direct[0].amount, personal: true, row};
    if (role === 'Schiedsrichter' && row?.l != null) return null;
    const amount = role === 'Linienrichter' ? row?.l : row?.h;
    return Number.isFinite(amount) && amount >= 0 ? {amount, row} : null;
  }

  function proposal(game, fees = [], personal = [], defaults = {}) {
    const assigned = assignment(game);
    const key = context(game)?.competition;
    const stored = key ? defaults?.[key] : null;
    const previous = game.assignmentDefault17;
    const choices = options(game, fees);
    const preset = choices.find(item => stored && item.system === String(stored.system) && item.role === stored.role);
    const systemFromPreset = (!assigned.system || previous?.system === assigned.system) && Boolean(preset);
    const system = systemFromPreset ? preset.system : previous?.system === assigned.system ? '' : assigned.system;
    const roleFromPreset = (!assigned.role || previous?.role === assigned.role) && preset?.system === system;
    let role = roleFromPreset ? preset.role : previous?.role === assigned.role ? '' : assigned.role;
    const legal = choices.filter(item => item.system === system).map(item => item.role);
    if (legal.length === 1 && legal[0] === 'Schiedsrichter' && roleFrom(role) === 'Hauptschiedsrichter') role = 'Schiedsrichter';
    const value = {...game, tariff:'', system, role};
    const offered = legal.includes(roleFrom(role)) ? quote(value, fees, personal) : null;
    return {system, role, tariff:offered?.row?.label || '', fee:offered?.amount ?? null,
      assignmentDefault17:{...(systemFromPreset ? {system} : {}), ...(roleFromPreset ? {role} : {})},
      feeSource:offered?.personal ? 'Persönlicher Gebührensatz' : offered?.row ? 'Verband · ' + offered.row.version : '',
      feeConfirmed:false};
  }

  function protectedFee(game, today = '', receipts = []) {
    return Boolean(game.feeConfirmed || game.feeLocked || game.feeManual17 || game.feeReason || game.excelId || game.paid === true || game.status === 'Absolviert' ||
      game.result15?.status === 'Beendet' || today && game.date && game.date < today ||
      game.id && receipts.some(receipt => receipt.g?.id === game.id) || game.fee != null && game.fee !== '' && !game.feeSource);
  }

  function withDefaults(content) {
    const bundle = globalThis.RefProSeasonFees;
    if (!bundle || content.feesEdition17 === bundle.edition) return content;
    const key = row => [norm(row.label), row.season, row.system, row.phase ?? ''].join('|');
    const existing = (content.fees ?? []).map(row => row.verified === true &&
      (!row.from || !row.to || !row.version || !row.sourceNote) && row.season === '2026/27' ? {...row, verified: false} : row);
    const rows = [...existing];
    for (const row of bundle.rows) {
      const current = existing.find(entry => key(entry) === key(row) && entry.verified === true && entry.from <= row.to && row.from <= entry.to);
      if (!current) rows.push({...row});
    }
    return {...content, fees: rows, feesEdition17: bundle.edition,
      leagues: [...new Set([...(content.leagues ?? []), ...bundle.rows.map(row => row.label)])]};
  }

  return {assignment, classification, competitionFields, context, phases, selectOfficial, options, needsPhase, classes, quote, proposal,
    roleFrom, systemFrom, protectedFee, withDefaults};
})();
