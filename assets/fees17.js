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
    const bev = /\b(?:bev|bayernliga|landesliga|bezirksliga)\b/.test(text);
    const female = /\b(?:frauen|damen)\b/.test(text);
    const phase = phases(text);
    if (/\bbezirksliga\b/.test(text) && /\bpokal\b/.test(text)) phase.push('pokal');
    if (age === '17' && /\bmeisterrunde\b/.test(text) && /\b(?:hf|halbfinale|finale)\b/.test(text)) {
      phase.splice(0, phase.length, 'playoffs-ab-hf');
    }
    let division = '';
    if (bev) {
      const level = /\b(bayernliga|landesliga|bezirksliga)\b/.exec(text)?.[1] ?? '';
      if (age) return {competition: 'BEV U' + age, phase};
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

  function context(game) {
    const title = [game.officialLeague17 || game.league, game.deb16?.org, game.deb16?.age, game.deb16?.division, game.competitionPhase17].filter(Boolean).join(' ');
    const description = game.calendarDescription17 ?? (!game.calendarUid ? game.notes : '');
    const fromLeague = classification(title);
    if (game.competitionPhase17 && fromLeague) return fromLeague;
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
    const explicit = classification([values.officialLeague17 || values.league || values.tariff, values.competitionPhase17].filter(Boolean).join(' '));
    const phase = values.competitionPhase17 ? explicit?.phase ?? phases(values.competitionPhase17) : [];
    const manual = Boolean(values.tariff);
    const assignmentContext = manual ? classification(values.tariff) : context(values);
    let matches = fees.filter(row => row.verified === true && secureSource(row.source) &&
      row.season === values.season && String(row.system) === String(values.system) && inPeriod(row, values.date));
    if (manual) {
      matches = matches.filter(row => row.label === values.tariff || row.aliases?.some(alias => norm(alias) === norm(values.tariff)));
      const requested = phase.length ? phase : assignmentContext?.phase ?? [];
      if (requested.length || matches.some(row => row.phase)) matches = matches.filter(row => matchesPhase(requested, phaseFor(row)));
    } else {
      matches = assignmentContext ? matches.filter(row => {
        const kind = classification(row.label);
        return kind?.competition === assignmentContext.competition && matchesPhase(assignmentContext.phase, phaseFor(row));
      }) : [];
      const exact = matches.filter(row => row.label === values.officialLeague17 || row.label === values.league ||
        row.aliases?.some(alias => norm(alias) === norm(values.officialLeague17 || values.league)));
      if (exact.length) matches = exact;
    }
    if (matches.length > 1) {
      const requested = phase.length ? phase : assignmentContext?.phase ?? [];
      const specific = matches.filter(row => phaseFor(row).length === requested.length &&
        requested.every(value => phaseFor(row).includes(value)));
      if (specific.length) matches = specific;
    }
    return matches.length === 1 ? matches[0] : null;
  }

  function quote(values, fees = [], personal = []) {
    if (values.exception && values.exception !== 'regulär' || values.timeSurcharge === 'Ja' || !systemFrom(values.system)) return null;
    const role = roleFrom(values.role);
    if (!role) return null;
    const row = selectOfficial(values, fees);
    const label = values.tariff || row?.label;
    const direct = label ? personal.filter(row => row.label === label && row.season === values.season &&
      String(row.system) === String(values.system) && roleFrom(row.role) === role && Number.isFinite(row.amount) && row.amount >= 0) : [];
    if (direct.length === 1) return {amount: direct[0].amount, personal: true};
    if (role === 'Schiedsrichter' && row?.l != null) return null;
    const amount = role === 'Linienrichter' ? row?.l : row?.h;
    return Number.isFinite(amount) && amount >= 0 ? {amount, row} : null;
  }

  function protectedFee(game) {
    return Boolean(game.feeConfirmed || game.feeLocked || game.feeReason || game.excelId || game.status === 'Absolviert' ||
      game.result15?.status === 'Beendet' || game.fee != null && game.fee !== '' && !game.feeSource);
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

  return {assignment, classification, phases, selectOfficial, quote, protectedFee, withDefaults};
})();
