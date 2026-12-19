globalThis.RP17Setup = (() => {
  const steps = ['Persönliche Angaben','Abrechnung, Kalender und Verband','Standardeinsätze'];
  const control = 'autocomplete="off"';
  const registration = () => db.profile.setup17 || {};
  const changes = () => central15?.fees ?? RefProSeasonFees.rows;
  const gameKey = value => esc(JSON.stringify(value));
  let synced = false, offered = false, queued = false;
  const prompted = new Set();

  const addressLabels = {street:'Straße',houseNumber:'Hausnummer',postalCode:'PLZ',city:'Ort',country:'Land'};
  function startFields(profile) {
    const address = RefProData.startAddress(profile);
    return '<label class="rp17-check"><input type="checkbox" name="differentStart17" ' +
      (profile.startAddress17 ? 'checked' : '') + ' onchange="RP17Setup.toggleStart(this)"> Abweichende Startadresse für Fahrten</label>' +
      '<div data-start-fields' + (profile.startAddress17 ? '' : ' hidden') + '>' +
      '<fieldset data-start-address><legend>Abweichende Startadresse</legend><div class="rp17-fields">' +
      Object.entries(addressLabels).map(([key,label]) => field(label + ' der Startadresse','start17_' + key,address[key],'text',control)).join('') +
      '</div></fieldset></div>';
  }

  function toggleStart(input) {
    input.form.querySelector('[data-start-fields]').hidden = !input.checked;
  }

  function readStart(form, previous) {
    const field = form.elements.differentStart17;
    if (!field) return {ok:true, values:{}};
    const startAddress17 = field.checked ? RefProAddress.cleanAddress(Object.fromEntries(Object.keys(addressLabels).map(key => [key,form.elements['start17_' + key].value]))) : null;
    if (previous && field.checked === Boolean(previous.startAddress17) &&
        (!field.checked || RefProData.equal(startAddress17,RefProData.startAddress(previous)))) return {ok:true, values:{}};
    return field.checked && !RefProAddress.fullAddress(startAddress17) ?
      {ok:false, message:'Bitte gib die abweichende Startadresse vollständig ein.'} : {ok:true, values:{startAddress17}};
  }

  function honorificFields(profile) {
    const dropdown=(label,key,options,current,placeholder,autocomplete, attributes = '') =>
      '<label>'+label+'<select name="'+key+'" aria-label="'+esc(label)+'" autocomplete="'+autocomplete+'" '+attributes+'>' +
      [''].concat(options).map(value=>'<option value="'+esc(value)+'"'+(value===current?' selected':'')+'>'+esc(value === 'custom' ? 'Sonstiger Titel' : value||placeholder)+'</option>').join('') +
      '</select></label>';
    const custom = RefProData.cleanCustomTitle(profile?.customTitle17);
    return '<div class="rp17-fields">'+
      dropdown('Anrede (optional)','salutation17',RefProData.salutations,RefProData.cleanSalutation(profile?.salutation17),'Keine Angabe','off')+
      dropdown('Titel (optional)','title17',[...RefProData.titles,'custom'],custom ? 'custom' : RefProData.cleanTitle(profile?.title17),
        'Kein Titel','honorific-prefix','onchange="RP17Setup.toggleTitle(this)"') +
      '<label' + (custom ? '' : ' hidden') + '>Individueller Titel<input name="customTitle17" maxlength="60" value="' +
      esc(custom) + '"></label></div>';
  }

  function toggleTitle(select) {
    select.form.elements.customTitle17.closest('label').hidden = select.value !== 'custom';
  }

  function readHonorifics(form) {
    return {title17:RefProData.cleanTitle(form.elements.title17?.value),
      customTitle17:form.elements.title17?.value === 'custom' ? RefProData.cleanCustomTitle(form.elements.customTitle17?.value) : '',
      salutation17:RefProData.cleanSalutation(form.elements.salutation17?.value)};
  }

  function personFields(profile, separate = false) {
    const saved = String(profile.name || '').trim().split(/\s+/).filter(Boolean);
    const surname = saved.length > 1 ? saved.pop() : '';
    return honorificFields(profile) + (separate ? '<div class="rp17-fields">' +
      field('Vorname','givenName',profile.givenName17 ?? saved.join(' '),'text',control) +
      field('Nachname','familyName',profile.familyName17 ?? surname,'text',control) + '</div>' :
      field('Name','name',profile.name,'text',control)) + RefProAddress.fields('profile',profile);
  }

  function bankFields(profile) {
    return '<p class="muted">Die IBAN ist freiwillig. Du kannst sie später im Profil ergänzen.</p>' +
      field('IBAN (freiwillig)','iban',profile.iban,'text',control + ' autocapitalize="characters"') +
      field('Abweichender Kontoinhaber (optional)','accountHolder',profile.accountHolder,'text',control);
  }

  function associationFields(profile) {
    return '<fieldset><legend>Verbandszugehörigkeit (optional)</legend>' + ['DEB','BEV'].map(org =>
      '<label class="rp17-check"><input type="checkbox" name="org" value="' + org + '"' +
      (new RegExp('\\b' + org + '\\b','i').test(profile.association || '') ? ' checked' : '') + '> ' + org + '</label>').join('') + '</fieldset>';
  }

  function open(step = registration().step || 0) {
    offered = true;
    const profile = db.profile;
    const html = [() => personFields(profile,true) + startFields(profile) +
      field('Eigene Kosten €/km','cost',profile.cost,'number','min="0" step="0.01"') +
      '<details><summary>Profilbild auswählen (optional)</summary>' + RefProProfile.picker(profile) + '</details>',
    () => bankFields(profile) + (globalThis.RefProConfig?.easyRefOnline===false ?
      '<p>Eigene ICS-Dateien kannst du unter Spiele einlesen. Der Online-Abruf ist pausiert.</p>' : '<h3>EasyRef-Kalender (optional)</h3><p>Öffne in EasyRef den Kalender deiner Einteilungen und kopiere den persönlichen Link zum Kalenderabo (ICS). Wähle hier „EasyRef-Link bearbeiten“ und füge ihn ein. Halte den Link privat. RefPro kann darüber deine Einteilungen übernehmen.</p>' +
      RP17.sensitiveField('calendar')) + associationFields(profile), () => ''];
    show('<h2>RefPro einrichten</h2><p class="muted">Schritt ' + (step + 1) + ' von ' + steps.length + '</p>' +
      '<p>Alle Angaben sind freiwillig. Du kannst direkt starten und sie bei Bedarf im Profil ergänzen.</p>' +
      '<progress max="' + steps.length + '" value="' + (step + 1) + '" aria-label="Einrichtungsfortschritt"></progress>' +
      (step === 2 ? RefProAssignments.profilePanel() : '<h3>' + steps[step] + '</h3>') +
      '<form autocomplete="off" onsubmit="RP17Setup.saveStep(event,' + step + ')">' + html[step]() +
      '<p data-setup-message role="status"></p><div class="row"><button>' +
      (step === steps.length - 1 ? 'Einrichtung abschließen' : 'Speichern und weiter') + '</button>' +
      (step ? '<button type="button" class="secondary" onclick="RP17Setup.back(' + step + ')">Zurück</button>' : '') +
      (step < steps.length - 1 ? '<button type="button" class="secondary" onclick="RP17Setup.skip(' + (step + 1) + ',this)">Schritt überspringen</button>' : '') +
      '<button type="button" class="secondary" onclick="RP17Setup.skip(0,this)">Jetzt ohne weitere Angaben starten</button>' +
      '<button type="button" class="secondary" onclick="RP17Dialog.dismiss()">Später fortsetzen</button></div></form>');
  }

  function bankValues(form) {
    return {iban:form.elements.iban.value.trim(), accountHolder:form.elements.accountHolder.value.trim()};
  }

  function validBank(values, profile) {
    if (!values.iban || values.iban === profile.iban) return true;
    const iban = String(values.iban).replace(/\s/g,'').toUpperCase();
    if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
    const digits = (iban.slice(4) + iban.slice(0,4)).replace(/[A-Z]/g,letter => (letter.charCodeAt(0) - 55).toString());
    if (BigInt(digits) % 97n !== 1n) return false;
    values.iban = iban;
    return true;
  }

  function saveStep(event, step) {
    event.preventDefault();
    const form = event.currentTarget;
    const message = form.querySelector('[data-setup-message]');
    let values = {}, calendar;
    if (step === 0) {
      const start = readStart(form);
      if (!start.ok) { message.textContent = start.message; return; }
      const givenName17 = form.elements.givenName.value.trim(), familyName17 = form.elements.familyName.value.trim();
      const enteredName = [givenName17,familyName17].filter(Boolean).join(' ');
      values = {...start.values, ...readHonorifics(form), givenName17, familyName17, name:enteredName, cost:form.elements.cost.value || db.profile.cost};
      RefProAddress.applyFields(form,values,{always:true});
      const avatar = form.elements.avatar18?.value;
      if (RefProProfile.accepted(avatar)) values.avatar18 = avatar;
    } else if (step === 1) {
      values = bankValues(form);
      if (!validBank(values,db.profile)) { message.textContent = 'Bitte gib eine gültige IBAN ein oder lass das Feld leer.'; return; }
      const link = RP17.readSensitive(form,'calendar');
      if (!link.ok) return;
      calendar = link.value;
      const orgs = new FormData(form).getAll('org');
      const other = String(db.profile.association || '').split(/[,;/]+/).map(piece => piece.trim())
        .filter(piece => piece && !/^(?:DEB|BEV)(?:\s+(?:und|&)\s+(?:DEB|BEV))?$/i.test(piece));
      values.association = [...orgs, ...other].join(', ');
    }
    const done = step === steps.length - 1;
    values.setup17 = {step:done ? 0 : step + 1, done};
    if (!RP17.storeProfile(values,calendar)) { message.textContent = 'Die Angaben konnten nicht gespeichert werden.'; return; }
    render();
    if (done) closeModal();
    else open(step + 1);
  }

  function skip(next, button) {
    if (!RP17Dialog.confirmDiscard()) return;
    if (!RP17.storeProfile({setup17:{step:next, done:!next}})) {
      button.form.querySelector('[data-setup-message]').textContent = 'Der Einrichtungsstand konnte nicht gespeichert werden.';
      return;
    }
    if (next) open(next);
    else closeModal();
    render();
  }

  function back(step) {
    if (RP17Dialog.confirmDiscard()) open(step - 1);
  }

  const billingMissing = profile => !profile.name?.trim() || !RefProAddress.fullAddress(RefProAddress.fromProfile(profile));

  function billing(gameId) {
    show('<h2>Abrechnungsdaten ergänzen</h2><p>Für die Abrechnung braucht RefPro deinen Namen und deine vollständige Anschrift.</p>' +
      '<form autocomplete="off" onsubmit="RP17Setup.saveBilling(event,' + gameKey(gameId) + ')">' +
      personFields(db.profile) + bankFields(db.profile) + '<p data-setup-message role="status"></p><div class="row">' +
      '<button>Speichern' + (gameId ? ' und zur Abrechnung' : '') + '</button>' +
      '<button class="secondary" type="button" onclick="RP17Dialog.dismiss()">Später erledigen</button></div></form>');
  }

  function saveBilling(event, gameId) {
    event.preventDefault();
    const form = event.currentTarget, values = {...bankValues(form),...readHonorifics(form),name:form.elements.name.value.trim()};
    RefProAddress.applyFields(form,values,{always:true});
    const message = form.querySelector('[data-setup-message]');
    if (!validBank(values,db.profile)) { message.textContent = 'Bitte gib eine gültige IBAN ein oder lass das Feld leer.'; return; }
    if (billingMissing(values)) { message.textContent = 'Bitte ergänze alle für die Abrechnung erforderlichen Angaben.'; return; }
    if (!RP17.storeProfile(values)) { message.textContent = 'Die Angaben konnten nicht gespeichert werden.'; return; }
    closeModal();
    render();
    if (gameId) receipt(gameId);
  }

  function tasks() {
    const found = new Map();
    const add = (key, kind, game, affected = '') => { if (!found.has(key)) found.set(key,{key,kind,game,affected}); };
    for (const game of db.games.filter(game => game.date >= today() && !game.historyImport17 && !game.excelId && active14(game))
      .sort((a,b) => a.date.localeCompare(b.date) || String(a.time || '').localeCompare(b.time || ''))) {
      const context = RefProFees.context(game);
      const options = RefProFees.options(game,changes());
      const assigned = options.some(item => item.system === RefProFees.systemFrom(game.system) && item.role === RefProFees.roleFrom(game.role));
      if (!game.officialId15 && game.calendarUid && !game.competitionEdited17) add('class:' + game.id,'class',game);
      else if (context && !RefProAssignments.locked(game) && options.length && !assigned)
        add('crew:' + context.competition + options.map(item => item.system + item.role).join('|'),'crew',game,context.competition);
      else if (context && !RefProAssignments.locked(game) && !options.length && RefProFees.needsPhase(game,changes()))
        add('phase:' + game.id,'phase',game);
      const address = RP17Trips.identify(game,central15?.venues)?.address ?? RefProAddress.fromGame(game);
      if (!RefProAddress.fullAddress(address)) {
        const name = RefProAddress.norm(game.venue || '');
        const city = RefProAddress.norm(address.city);
        add('venue:' + (name && city ? name + '|' + city : game.id),'venue',game);
      }
    }
    for (const {game,id} of RP17Trips.pending()) add('km:' + id,'km',game);
    if ([...found.values()].some(task => task.kind === 'km') && !RefProAddress.fullAddress(RefProData.startAddress(db.profile)))
      add('origin','origin');
    if (billingMissing(db.profile) && db.games.some(game => game.status === 'Absolviert' && !game.historyImport17 &&
      game.season === season && !db.receipts.some(row => row.g?.id === game.id))) add('billing','billing');
    const order = ['crew','class','phase','venue','origin','km','billing'];
    return [...found.values()].sort((a,b) => order.indexOf(a.kind) - order.indexOf(b.kind));
  }

  const labels = {crew:'Standardeinsatz festlegen',class:'Spielklasse prüfen',phase:'Wettbewerbsphase ergänzen',
    venue:'Stadionadresse ergänzen',origin:'Startadresse ergänzen',km:'Persönliche Kilometer hinterlegen',billing:'Abrechnungsdaten ergänzen'};

  function panel() {
    const remaining = tasks();
    const setup = !registration().done && (registration().step || billingMissing(db.profile));
    return remaining.length || setup ?
      '<section class="card" id="rp17-open-tasks"><h2>Offene Aufgaben</h2><div class="row">' +
      (setup ? '<button class="secondary" onclick="RP17Setup.open()">Einrichtung fortsetzen</button>' : '') +
      (remaining.length ? '<button class="secondary" onclick="RP17Setup.list()">Aufgaben öffnen (' + remaining.length + ')</button>' : '') +
      '</div></section>' : '';
  }

  function list() {
    const items = tasks();
    for (const task of items) prompted.add(task.key);
    show('<h2>Offene Aufgaben</h2><ul class="rp17-task-list">' + items.map(task => '<li><div><strong>' +
      labels[task.kind] + '</strong>' + (task.game ? '<small>' + esc([task.affected,date(task.game.date),
      [task.game.home,task.game.away].filter(Boolean).join(' – ')].filter(Boolean).join(' · ')) + '</small>' : '') +
      '</div><button class="secondary" onclick="RP17Setup.resolve(' + gameKey(task.key) + ')">Bearbeiten</button></li>').join('') +
      '</ul><button class="secondary" onclick="RP17Dialog.dismiss()">Später erledigen</button>');
  }

  function resolve(key) {
    const task = tasks().find(item => item.key === key);
    if (!task) return;
    if (task.kind === 'crew') return crew(task);
    if (task.kind === 'billing') return billing(null);
    if (task.kind === 'km') return RP17Trips.showPending(task.game.id);
    if (task.kind === 'origin') { closeModal(); return go('Profil'); }
    if (task.kind === 'class') return RP17Features.gameDetails(task.game.id);
    editGame(task.game.id);
  }

  function crew(task) {
    const options = RefProFees.options(task.game,changes());
    const profileChoice = RefProFees.defaultFor(task.affected,db.profile.assignmentDefaults17);
    show('<h2>' + (profileChoice ? 'Standardeinsatz für dieses Spiel prüfen' : 'Neue Spielklasse erkannt') +
      '</h2><p>' + esc(task.affected + ' · ' + task.game.home + ' – ' + task.game.away) +
      '</p><p>Lege System und Funktion fest. Das Honorar ergibt sich aus der Gebührenordnung.</p>' +
      '<form onsubmit="RP17Setup.saveCrew(event,' + gameKey(task.game.id) + ')"><label>System und Funktion<select name="crew" required>' +
      '<option value="">Bitte auswählen</option>' + options.map(({system,role}) => '<option value="' +
      esc(system + '|' + role) + '">' + esc(RefProAssignments.labelSystem(system) + ' · ' + role) + '</option>').join('') +
      '</select></label><label>Übernehmen für<select name="scope"><option value="game">Nur dieses Spiel</option>' +
      '<option value="class">Dieses und zukünftige Spiele dieser Spielklasse</option></select></label>' +
      '<div class="row"><button>Speichern</button><button type="button" class="secondary" onclick="RP17Dialog.dismiss()">Später erledigen</button></div>' +
      '<p data-setup-message role="status"></p></form>');
  }

  function saveCrew(event, gameId) {
    event.preventDefault();
    const form = event.currentTarget;
    const [system,role] = form.elements.crew.value.split('|');
    const original = db.games.find(game => game.id === gameId);
    const competition = original && RefProFees.context(original)?.competition;
    if (!competition || RefProAssignments.locked(original) ||
        !RefProFees.options(original,changes()).some(item => item.system === system && item.role === role)) {
      form.querySelector('[data-setup-message]').textContent = 'Die Einteilung hat sich geändert. Bitte öffne die Aufgabe erneut.';
      return;
    }
    const defaults = db.profile.assignmentDefaults17;
    if (form.elements.scope.value === 'class') {
      db.profile.assignmentDefaults17 = {...defaults,[competition]:{system,role}};
    }
    const originalGames = db.games;
    const draft = {...original, system, role};
    delete draft.assignmentDefault17;
    const proposed = RefProAssignments.quote(draft,false);
    db.games = db.games.map(game => game.id === gameId ? {...draft, ...proposed} : game);
    if (!save()) {
      db.games = originalGames;
      db.profile.assignmentDefaults17 = defaults;
      return;
    }
    if (form.elements.scope.value === 'class') RefProAssignments.reprice();
    closeModal();
    render();
  }

  function ready() {
    if (queued || !synced || !RP17.active()) return;
    queued = true;
    setTimeout(() => {
      queued = false;
      if (!RP17.viewReady() || document.hidden || !['Home','Spiele'].includes(tab)) return;
      if (!offered && !registration().done && (registration().step || !db.games.length && !db.receipts.length && billingMissing(db.profile))) {
        open();
        return;
      }
      const items = tasks(), fresh = items.filter(task => !prompted.has(task.key));
      if (!fresh.length) return;
      for (const task of fresh) prompted.add(task.key);
      if (fresh.length === 1 && fresh[0].kind === 'crew') resolve(fresh[0].key);
      else if (fresh.every(task => task.kind === 'km') && RefProAddress.fullAddress(RefProData.startAddress(db.profile))) RP17Trips.showPending();
      else if (fresh.some(task => task.game?.calendarUid && ['crew','class','phase','venue'].includes(task.kind))) list();
    },0);
  }

  function afterSync() {
    synced = true;
    ready();
  }

  return {honorificFields,readHonorifics,toggleTitle,startFields,toggleStart,readStart,open,back,saveStep,skip,billingMissing,billing,saveBilling,
    tasks,panel,list,resolve,saveCrew,afterSync,ready,validBank};
})();
