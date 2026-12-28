globalThis.RefProAssignments = (() => {
  const fees = () => central15?.fees ?? RefProSeasonFees.rows;
  const config = () => db.profile.assignmentDefaults17 ?? {};
  const quote = (value, useDefaults = true) => RefProFees.proposal(value, fees(), db.personalRates15, useDefaults ? config() : {});
  const locked = game => RefProFees.protectedFee(game, today(), db.receipts);
  const roles = ['Hauptschiedsrichter', 'Linienrichter', 'Schiedsrichter'];
  const systems = ['1','2','3','4'];
  const labelSystem = value => value ? value + '-Mann-System' : 'System offen';
  const markup = (value, label, active) => '<option value="' + esc(value) + '"' + (value === active ? ' selected' : '') + '>' + esc(label) + '</option>';
  const optionGroups = () => RefProFees.classes(fees());
  const placeOption = (label, name, options, value) => '<label>' + label + '<select name="' + name + '" aria-label="' + esc(label) + '">' +
    options.map(([key, title]) => markup(key, title, value)).join('') + '</select></label>';
  const competitionPicker = (label, name, definitions) => '<label>' + label + '<select name="' + name + '" aria-label="' + esc(label) + '">' +
    markup('','Spielklasse wählen','') + markup('DEL2','DEL2','') + ['DEB','BEV'].map(org => '<optgroup label="' + org + '">' + definitions
      .filter(group => group.key.startsWith(org + ' ')).map(group => markup(group.key,group.key.slice(4),'')).join('') + '</optgroup>').join('') + '</select></label>';

  function profilePanel() {
    const definitions = optionGroups();
    const saved = definitions.filter(group => config()[group.key]);
    return '<section class="card" id="rp17-assignment-defaults"><h2>Meine Standardeinsätze</h2>' +
      '<p class="muted">Für jede Spielklasse kannst du ein System und eine Funktion hinterlegen. RefPro verwendet sie für offene zukünftige Spiele, wenn die Kombination in der jeweiligen Phase vorgesehen ist.</p>' +
      '<form onsubmit="RefProAssignments.saveDefault(event)" onchange="RefProAssignments.profileChoices(this,event.target.name)">' +
      '<div class="rp17-fields">' + competitionPicker('Spielklasse', 'assignmentClass', definitions) +
      placeOption('Standardsystem', 'assignmentSystem', [['','System wählen']], '') +
      placeOption('Standardfunktion', 'assignmentRole', [['','Funktion wählen']], '') +
      '</div><button type="submit" disabled>Standardeinsatz speichern</button></form><div class="rp17-assignment-list">' +
      saved.map(({key}) => '<div class="row spread"><span><strong>' + esc(key) + '</strong> · ' + esc(labelSystem(config()[key].system)) +
        ' · ' + esc(config()[key].role) + '</span><div class="row"><button type="button" class="secondary" onclick="RefProAssignments.editDefault(' +
        esc(JSON.stringify(key)) + ')">Ändern</button><button type="button" class="secondary" onclick="RefProAssignments.removeDefault(' +
        esc(JSON.stringify(key)) + ')">Entfernen</button></div></div>').join('') +
      Object.entries(config()).filter(([key]) => !definitions.some(group => group.key === key)).map(([key, entry]) =>
        '<div class="row spread"><span>' + esc(key) + ' · ' + esc(labelSystem(entry.system)) + ' · ' + esc(entry.role) +
        ' · Bisherige Einstellung. Einzelne Spielklassen können sie im Formular ersetzen.</span><button type="button" class="secondary" onclick="RefProAssignments.removeDefault(' +
        esc(JSON.stringify(key)) + ')">Entfernen</button></div>').join('') + '</div></section>';
  }

  function profileChoices(form, changed) {
    const {assignmentClass, assignmentSystem, assignmentRole} = form.elements;
    const group = optionGroups().find(group => group.key === assignmentClass.value);
    const saved = changed === 'assignmentClass' ? config()[assignmentClass.value] : null;
    const oldSystem = saved?.system || (changed !== 'assignmentClass' ? assignmentSystem.value : '');
    const offered = [...new Set(group?.pairs.map(item => item.system) ?? [])];
    assignmentSystem.innerHTML = markup('',offered.includes('') ? 'System offen' : 'System wählen',oldSystem) +
      offered.filter(Boolean).map(system => markup(system,labelSystem(system),oldSystem)).join('');
    const oldRole = saved?.role || (changed !== 'assignmentClass' ? assignmentRole.value : '');
    const legal = group?.pairs.filter(item => item.system === assignmentSystem.value) ?? [];
    assignmentRole.innerHTML = markup('', 'Funktion wählen', '') + legal.map(item => markup(item.role, item.role, oldRole)).join('');
    assignmentSystem.disabled = !offered.length;
    assignmentRole.disabled = !legal.length;
    form.querySelector('button').disabled = !assignmentRole.value;
  }

  function editDefault(key) {
    const form = $('#modal #rp17-assignment-defaults form') ?? $('#rp17-assignment-defaults form');
    form.elements.assignmentClass.value = key;
    profileChoices(form, 'assignmentClass');
    form.elements.assignmentSystem.focus();
  }

  function updateGame(game) {
    const del2 = RefProFees.isDel2(game);
    const del2Automatic = game.feeSource === 'DEL2 · Betreibervorgabe' ||
      game.tariff === 'DEL2' && game.feeSource === 'Persönlicher Gebührensatz';
    if (del2 && (game.date < today() || hasNum(game.fee) && !del2Automatic)) return game;
    if (RefProFees.protectedFee(game, '', db.receipts) || !game.date || !RefProFees.context(game) || ['Abgesagt','Abgelehnt'].includes(game.status) ||
        !del2 && (game.calendarUid || game.officialPending17) && !game.officialId15 && !game.competitionEdited17) return game;
    if (game.date < today()) {
      if (!game.officialId15 || !/^Verband · /.test(game.feeSource || '')) return game;
      const current = RefProFees.quote({...game,tariff:''}, fees());
      if (!current) return game;
      const update = {...game, fee:current.amount, tariff:current.row.label, feeSource:'Verband · ' + current.row.version};
      return RefProData.equal(update, game) ? game : update;
    }
    const proposed = quote(game);
    const update = {...game, ...proposed};
    return RefProData.equal(update, game) ? game : update;
  }

  function reprice() {
    const original = db.games;
    const updated = original.map(updateGame);
    if (!updated.some((row, i) => row !== original[i])) return 0;
    db.games = updated;
    if (!save()) { db.games = original; return 0; }
    return updated.filter((row, i) => row !== original[i] && row.fee !== original[i].fee).length;
  }

  function saveSettings(next) {
    const profile = db.profile, games = db.games;
    db.profile = {...profile, assignmentDefaults17:next};
    db.games = games.map(updateGame);
    if (!save()) { db.profile = profile; db.games = games; return; }
    const embedded = $('#modal #rp17-assignment-defaults');
    if (embedded) {
      embedded.outerHTML = profilePanel();
      RP17Dialog.reset();
    }
    render();
  }

  function saveDefault(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const key = fields.get('assignmentClass');
    const choice = optionGroups().find(group => group.key === key)?.pairs.find(item =>
      item.system === fields.get('assignmentSystem') && item.role === fields.get('assignmentRole'));
    if (choice) saveSettings({...config(), [key]:choice});
  }

  function removeDefault(key) {
    const next = {...config()};
    delete next[key];
    saveSettings(next);
  }

  function gameFields(game, assignmentOnly = false) {
    const meta = RefProFees.competitionFields(game);
    const unresolved = (game.calendarUid || game.officialPending17) && !game.officialId15 && !RefProFees.context(game);
    const competition = (unresolved || !game.id && !meta.league ? competitionPicker('Spielklasse manuell auswählen', 'competitionChoice', optionGroups()) : '') +
      '<div class="rp17-fields">' + field('Liga / Verband', 'league', meta.league, 'text', 'list="leagues"') +
      field('Verband (optional)', 'association', meta.org) + field('Altersklasse (optional)', 'competitionAge17', meta.age) +
      field('Division / Spielgruppe (optional)', 'competitionDivision17', meta.division) + field('Wettbewerbsphase', 'competitionPhase17', meta.phase,
        'text', 'list="rp17-game-phases"') + '<datalist id="rp17-game-phases">' +
      ['Hauptrunde', 'Pre-Playoffs', 'Playoffs', 'Playdowns', 'Abstiegsrunde', 'Meisterrunde', 'Meisterrunde Halbfinale', 'Endturnier', 'Pokal']
        .map(phase => '<option value="' + phase + '">').join('') + '</datalist></div>';
    const assignment = '<div class="rp17-fields">' +
      placeOption('Schiedsrichtersystem', 'system', [['','System wählen'], ...systems.map(system => [system,labelSystem(system)])], RefProFees.systemFrom(game.system)) +
      placeOption('Funktion', 'role', [['','Funktion wählen'], ...[...new Set([...roles, 'Linesperson', 'Coach', 'Beobachter', game.role].filter(Boolean))].map(role => [role,role])], game.role) + '</div>';
    return assignmentOnly ? assignment + '<details class="rp17-editor-group"><summary>Spielklasse ändern</summary>' + competition + '</details>' :
      competition + assignment;
  }

  function feeFields(game) {
    return field('Honorar €','fee',game.fee,'number','min="0" step="0.01"') +
      '<label class="rp17-check"><input type="checkbox" name="feeManual17"' + (game.feeManual17 ? ' checked' : '') +
      '> Honorar als manuelle Abweichung speichern</label><p class="muted" data-game-fee-status role="status"></p>';
  }

  const editedFields = {league:'league', association:'org', competitionAge17:'age', competitionDivision17:'division', competitionPhase17:'phase'};
  function readGame(form, original) {
    const fields = Object.fromEntries(new FormData(form));
    delete fields.competitionChoice;
    const meta = RefProFees.competitionFields(original || {});
    const changed = Object.entries(editedFields).some(([field, key]) => String(fields[field] ?? '').trim() !== String(meta[key]).trim());
    const game = {...original, ...fields, competitionEdited17:changed || original?.competitionEdited17 === true};
    if (form.dataset.assignmentEdited) delete game.assignmentDefault17;
    else if (form.dataset.assignmentDefault) game.assignmentDefault17 = JSON.parse(form.dataset.assignmentDefault);
    return game;
  }

  function chooseCompetition(form, original) {
    const selection = form.elements.competitionChoice.value;
    if (!optionGroups().some(group => group.key === selection)) return;
    const {league, association, competitionAge17, competitionDivision17, competitionPhase17} = form.elements;
    const age = /\bU\d{1,2}\b/.exec(selection)?.[0] ?? (/\bDNL\b/.test(selection) ? 'U20' :
      /\b(?:DFEL|Frauen)\b/.test(selection) ? 'Frauen' : /\b(?:DEL2|Oberliga|Senioren)\b/.test(selection) ? 'Senioren' : '');
    league.value = selection;
    association.value = selection.split(' ', 1)[0];
    competitionAge17.value = age;
    competitionDivision17.value = /\bDivision \d+\b/.exec(selection)?.[0] ?? '';
    competitionPhase17.value = '';
    const draft = readGame(form, original);
    if (RefProFees.needsPhase(draft, fees()) && RefProFees.options({...draft, competitionPhase17:'Hauptrunde'}, fees()).length) {
      competitionPhase17.value = 'Hauptrunde';
    }
  }

  function initGame(form, original, newImport = false) {
    const {system, role, fee, feeManual17} = form.elements;
    const message = form.querySelector('[data-game-fee-status]');
    const initialFee = fee.value;
    function update(event) {
      const target = event?.target.name;
      if (target === 'fee') feeManual17.checked = true;
      if (target === 'system' || target === 'role') form.dataset.assignmentEdited = 'true';
      if (target === 'competitionChoice') chooseCompetition(form, original);
      const watched = [undefined, 'date', 'season', 'system', 'role', 'feeManual17', 'competitionChoice', ...Object.keys(editedFields)];
      if (!watched.includes(target) && target !== 'fee') return;
      const draft = readGame(form, original);
      const protectedAmount = !newImport && original && (locked(original) || draft.date && draft.date < today());
      const changed = Boolean(target && target !== 'fee' && target !== 'feeManual17');
      const choices = RefProFees.options(draft, fees());
      const available = [...new Set(choices.map(item=>item.system))];
      const useDefaults = !protectedAmount && !form.dataset.assignmentEdited;
      const initial = useDefaults ? quote(draft) : null;
      const suggestedSystem = initial?.system ?? system.value;
      const currentSystem = available.length && !available.includes(suggestedSystem) && changed ? '' : suggestedSystem;
      const legalRoles = choices.filter(item=>item.system===currentSystem).map(item=>item.role);
      let currentRole = initial?.role ?? role.value;
      if (legalRoles.length && currentRole && !legalRoles.includes(currentRole) && changed) currentRole = '';
      const extra = changed ? [] : [currentRole].filter(Boolean);
      const del2 = RefProFees.isDel2(draft);
      if (del2) currentRole = RefProFees.roleFrom(currentRole) || currentRole;
      system.innerHTML = markup('',del2 ? 'System offen' : 'System wählen','') + [...new Set([...(available.length ? available : systems), currentSystem])].filter(Boolean)
        .map(value => markup(value,labelSystem(value),currentSystem)).join('');
      role.innerHTML = markup('', 'Funktion wählen', '') + [...new Set([...(legalRoles.length ? legalRoles : available.length ? [] : [...roles,'Coach','Beobachter']), ...extra])]
        .map(value => markup(value,value,currentRole)).join('');
      const current = {...draft, system:system.value, role:role.value, assignmentDefault17:initial?.assignmentDefault17};
      const proposed = quote(current, useDefaults);
      if (useDefaults) form.dataset.assignmentDefault = JSON.stringify(proposed.assignmentDefault17);
      if (feeManual17.checked) {
        message.textContent = 'Der eingetragene Betrag wird als manuelle Abweichung gespeichert.';
      } else if (protectedAmount) {
        fee.value = initialFee;
        message.textContent = 'Das bisherige Honorar bleibt erhalten. Änderungen am Betrag werden als manuelle Abweichung gespeichert.';
      } else {
        fee.value = proposed.fee ?? '';
        message.textContent = proposed.fee != null ? 'Honorarvorschlag · ' + money(proposed.fee) :
          form.elements.competitionChoice && !RefProFees.context(current) ? 'Wähle die Spielklasse, um deinen Standardeinsatz und das Honorar zu übernehmen.' :
          RefProFees.needsPhase(current, fees()) ? 'Bitte gib die Wettbewerbsphase an.' :
          del2 ? 'Bitte wähle Hauptschiedsrichter oder Linienrichter.' :
          available.length ? 'Bitte wähle ein zulässiges System und die Funktion.' : 'Für diese Angaben liegt kein eindeutiger Gebührensatz vor.';
      }
      system.setCustomValidity('');
      role.setCustomValidity('');
    }
    form.addEventListener('input', update);
    update();
  }

  function saveGame(form, original, newImport = false) {
    const game = readGame(form, original);
    if (!newImport && original?.officialId15 && !RefProFees.isDel2(game) && ['date','time','home','away','number'].some(key => (game[key] || '') !== (original[key] || '')))
      game.officialRecheck17 = true;
    const {system, role, fee} = form.elements;
    game.feeManual17 = form.elements.feeManual17.checked;
    const choices = RefProFees.options(game, fees());
    const changed = system.value !== RefProFees.systemFrom(original?.system) || role.value !== (original?.role || '');
    const legalRoles = choices.filter(item => item.system === system.value).map(item => item.role);
    if (changed && choices.length && system.value && !legalRoles.length) {
      system.setCustomValidity('Wähle ein zulässiges Schiedsrichtersystem.');
      system.reportValidity();
      return null;
    }
    if (changed && legalRoles.length && !legalRoles.includes(role.value)) {
      role.setCustomValidity('Wähle eine Funktion für dieses Schiedsrichtersystem.');
      role.reportValidity();
      return null;
    }
    if (game.feeManual17) {
      if (!hasNum(fee.value) || Number(fee.value) < 0) {
        fee.setCustomValidity('Gib einen gültigen Honorar-Betrag ein.');
        fee.reportValidity();
        fee.setCustomValidity('');
        return null;
      }
      game.fee = Number(fee.value);
      game.feeSource = 'Manuelle Abweichung';
      game.feeConfirmed = true;
    } else if (!newImport && original && (locked(original) || game.date && game.date < today() || game.status === 'Absolviert')) {
      for (const key of ['fee','feeManual17','feeSource','feeConfirmed','feeReason','tariff']) game[key] = original[key];
    } else Object.assign(game, quote(game, !form.dataset.assignmentEdited));
    return game;
  }

  function header(game) {
    const meta = RefProFees.competitionFields(game);
    const league = meta.league && !/^unbekannt$/i.test(meta.league) ? meta.league : 'Spielklasse offen';
    const org = meta.org && league.toUpperCase()!==meta.org.toUpperCase() && !league.toUpperCase().startsWith(meta.org.toUpperCase() + ' ') ? meta.org : '';
    const age = meta.age && !league.toLowerCase().includes(meta.age.toLowerCase()) ? meta.age : '';
    const division = meta.division && !league.toLowerCase().includes(meta.division.toLowerCase()) ? meta.division : '';
    return [org, league, age, division, meta.phase].filter(Boolean).join(' · ');
  }

  return {quote, locked, reprice, profilePanel, profileChoices, editDefault, saveDefault, removeDefault,
    gameFields, feeFields, initGame, saveGame, labelSystem, header};
})();
