const RP17 = (() => {
  const guestCalendar = 'rp-calendar-url';
  const emptySnapshot = {db: structuredClone(defaults), files: {}};
  const recoveryKey = 'refpro17-recovery';
  const pendingCalendarKey = 'refpro17-pending-calendar';
  const authLinkTitles = {email: 'E-Mail-Adresse bestätigen', signup: 'E-Mail-Adresse bestätigen',
    recovery: 'Passwort zurücksetzen', invite: 'Einladung annehmen', magiclink: 'Anmeldung bestätigen',
    email_change: 'Adressänderung bestätigen'};
  let uid = '', login = null, account = null, engine = null, unlocked = false;
  let message = 'Noch nicht abgeglichen', syncState = '', lastSaved = null, legacy = false;
  let dirty = false, passkeys = false, authMode = 'login', authMessage = '', contentTask;
  let inviteCode = '';
  let recovery = false, authLink = null, openedApp = false, loggingOut = false;
  const legacyRender = render;
  const legacySave = save;
  const scope = () => key + ':' + uid;
  const active = () => unlocked && !!uid;
  const viewReady = () => unlocked && !dirty && !$('#modal').open;
  const canUpdate = () => !dirty && !$('#modal').open && !authLink && !recovery &&
    ![...document.querySelectorAll('#rp17-auth-form input[type=email], #rp17-auth-form input[type=password]')]
      .some(input => input.value || input === document.activeElement);
  const canAssign = () => viewReady() || unlocked && !dirty && $('#modal').open && Boolean($('#modal .rp17-task-list'));
  const canSync = () => canAssign() || unlocked && !dirty && $('#modal').open &&
    Boolean($('#modal [data-document-sync-view]')) && !$('#modal [aria-busy=true]');
  let fileStatusRequest = 0;

  async function refreshFileStatuses() {
    const request = ++fileStatusRequest;
    const items = [...document.querySelectorAll('[data-file-sync-key]')];
    if (!engine || !items.length) return;
    try {
      const states = await engine.fileStates(items.map(item => item.dataset.fileSyncKey));
      if (request !== fileStatusRequest) return;
      items.forEach((item,index) => {
        const {label,detail} = states[index];
        const text = detail ? label + ' · ' + detail : label;
        const status = item.querySelector('[data-file-status-text]');
        if (status.textContent !== text) status.textContent = text;
        item.querySelector('button').hidden = label !== 'Upload fehlgeschlagen';
      });
    } catch { /* Leave the pending label visible if IndexedDB is temporarily unavailable. */ }
  }

  function fileStatus(key) {
    return uid ? '<small class="muted" role="status" data-file-sync-key="' + esc(key) +
      '"><span data-file-status-text>Synchronisation ausstehend</span> ' +
      '<button type="button" class="secondary" hidden onclick="RP17.syncNow()">Upload erneut versuchen</button></small>' : '';
  }
  const htmlQuote = value => esc(JSON.stringify(value));
  const contentFiles = ['rules', 'fees', 'venues', 'leagues', 'messages', 'results'];

  function sanitized(value) {
    const clean = RefProData.cleanDb(value);
    clean.profile = {...defaults.profile, ...clean.profile};
    if (clean.profile.avatar18 !== undefined && !RefProProfile.accepted(clean.profile.avatar18)) delete clean.profile.avatar18;
    return clean;
  }

  function accountDb() {
    const raw = localStorage.getItem(scope());
    return raw ? sanitized(JSON.parse(raw)) : structuredClone(defaults);
  }

  function placeDb(value) {
    const clean = sanitized(value);
    localStorage.setItem(scope(), JSON.stringify(clean));
    lastSaved = structuredClone(clean);
    const oldSeason = db.profile.season;
    db = clean;
    if (season === oldSeason || !openedApp || !season) season = clean.ui17?.viewSeason || clean.profile.season;
    if ($('#modal').open) {
      refreshDocumentList15();
      RefProCoachFiles.refresh();
    }
    if (viewReady() && openedApp) {
      if (central15) refreshFees15();
      render();
    }
  }

  function saveLocal() {
    if (!uid) return legacySave();
    if (!unlocked) return false;
    try {
      const current = accountDb();
      const here = sanitized(db);
      const merged = RefProData.merge({db: lastSaved ?? current}, {db: here}, {db: current});
      if (merged.conflicts.length) {
        alert('Dieses Konto wurde in einem anderen Tab gleichzeitig geändert. Beide Stände bleiben erhalten. Exportiere hier eine Sicherung, bevor du den Tab neu lädst.');
        return false;
      }
      localStorage.setItem(scope(), JSON.stringify(merged.value.db));
      if (!RefProData.equal(merged.value.db, here)) db = merged.value.db;
      lastSaved = structuredClone(merged.value.db);
      engine?.schedule();
      return true;
    } catch {
      alert('Die Änderungen konnten auf diesem Gerät nicht gespeichert werden. Prüfe den freien Speicher und versuche es erneut.');
      return false;
    }
  }

  function calendarLink() {
    try { return RefProData.easyRefLink(uid ? db.calendar17 : localStorage.getItem(guestCalendar)); }
    catch { return ''; }
  }

  function saveCalendar(raw) {
    const value = RefProData.easyRefLink(raw);
    if (uid) {
      if (value) db.calendar17 = value;
      else delete db.calendar17;
    } else if (value) localStorage.setItem(guestCalendar, value);
    else localStorage.removeItem(guestCalendar);
    return value;
  }

  function stageCalendar(accountId, link) {
    if (!link) return true;
    if (!accountId) return false;
    try {
      localStorage.setItem(pendingCalendarKey,JSON.stringify({accountId,link,until:Date.now()+7*86400_000}));
      return true;
    } catch { return false; }
  }

  function restorePendingCalendar() {
    try {
      const pending=JSON.parse(localStorage.getItem(pendingCalendarKey));
      if (!pending) return;
      if (pending.until<=Date.now()) { localStorage.removeItem(pendingCalendarKey); return; }
      if (!active() || uid!==pending.accountId) return;
      if (calendarLink() || storeProfile({},RefProData.easyRefLink(pending.link)))
        localStorage.removeItem(pendingCalendarKey);
    } catch { /* Leave existing profile settings intact. */ }
  }

  const protectedInputs = new WeakMap();
  const sensitive = {
    tax: {label: 'Steuer-Nr. / USt-ID', edit: 'Steuerangabe bearbeiten', inputMode: 'text',
      value: () => db.profile.taxId || '', validate: RefProData.taxIdentifier},
    calendar: {label: 'Persönlicher EasyRef-Link', edit: 'EasyRef-Link bearbeiten', inputMode: 'url',
      value: calendarLink, validate: RefProData.easyRefLink}
  };

  function sensitiveField(kind) {
    if (kind==='calendar' && !active()) return '<p>Den persönlichen Kalenderlink kannst du in einem RefPro-Konto speichern.</p>';
    const {label, edit, value} = sensitive[kind];
    const current = value();
    const display = current ? kind === 'calendar' ? 'Link gespeichert' : current : 'Leer';
    return '<div class="rp17-sensitive" data-profile-field="' + kind + '"><label for="rp17-setting-' + kind + '">' +
      label + ' (optional)</label><div class="row"><textarea id="rp17-setting-' + kind + '" rows="1" readonly autocomplete="off"' +
      ' aria-describedby="rp17-setting-error-' + kind + '">' + esc(display) + '</textarea>' +
      '<button type="button" class="secondary" onclick="RP17.editSensitive(this)">' + edit + '</button>' +
      (kind==='calendar' && current ? '<button type="button" class="secondary" onclick="RP17.removeCalendarLink(this)">EasyRef-Link entfernen</button>' : '') + '</div>' +
      '<p id="rp17-setting-error-' + kind + '" class="rp17-field-error" data-profile-error aria-live="polite"></p></div>';
  }

  function editSensitive(button) {
    const row = button.closest('[data-profile-field]');
    const kind = row.dataset.profileField;
    const setting = sensitive[kind];
    let input = row.querySelector('textarea,input');
    if (kind==='calendar') {
      const field=document.createElement('input');
      field.type='password';
      field.id=input.id;
      field.setAttribute('aria-describedby',input.getAttribute('aria-describedby'));
      field.autocomplete='off';
      field.maxLength=1999;
      field.placeholder='Persönlichen Link einfügen';
      input.replaceWith(field);
      input=field;
      delete row.dataset.removeCalendar;
      row.querySelector('[data-profile-error]').textContent='';
    } else input.value = setting.value();
    input.inputMode = setting.inputMode;
    input.autocapitalize = 'none';
    input.spellcheck = false;
    input.readOnly = false;
    protectedInputs.set(row, input);
    if (row.closest('#rp17-profile-form')) {
      dirty = true;
      row.closest('form').dataset.dirty = 'true';
    }
    button.hidden = true;
    input.focus();
  }

  function removeCalendarLink(button) {
    const row=button.closest('[data-profile-field="calendar"]');
    const input=row.querySelector('textarea,input');
    input.value='';
    input.readOnly=true;
    row.dataset.removeCalendar='true';
    row.querySelector('[data-profile-error]').textContent='Der Link wird beim Speichern entfernt.';
    const form=row.closest('form');
    if (form.id==='rp17-profile-form') { dirty=true; form.dataset.dirty='true'; }
    row.querySelector('button').hidden=false;
  }

  function readSensitive(form, kind) {
    const row = form.querySelector('[data-profile-field="' + kind + '"]');
    if (kind==='calendar' && row?.dataset.removeCalendar==='true') return {ok:true,value:''};
    const input = protectedInputs.get(row);
    if (!input) return {ok: true};
    const feedback = row.querySelector('[data-profile-error]');
    try {
      const value = sensitive[kind].validate(input.value);
      input.removeAttribute('aria-invalid');
      feedback.textContent = '';
      return {ok: true, value:kind==='calendar' && !value ? undefined : value};
    } catch (error) {
      feedback.textContent = error.message;
      input.setAttribute('aria-invalid', 'true');
      input.focus();
      return {ok: false};
    }
  }

  function settingsGroup(key, title, description, body) {
    return '<details class="rp18-settings-group" data-settings-group="' + key + '"><summary><span><strong>' +
      title + '</strong><small>' + description + '</small></span></summary><div class="rp18-settings-body">' +
      body + '</div></details>';
  }

  function profileSettings() {
    const p = db.profile;
    const maps = [['auto', 'Automatisch nach Gerät'], ['apple', 'Apple Karten'], ['google', 'Google Maps']];
    const costs = [['Spesen', 'spesen', 0], ['Reinigung', 'cleaning', 10],
      ['Verbandsabgaben', 'dues', 3], ['Schleifen', 'sharpening', 8]];
    const euro = 'min="0" step="0.01" inputmode="decimal"';
    return '<h1>Profil &amp; Einstellungen</h1><form id="rp17-profile-form" class="rp18-settings-form" method="post" autocomplete="off" onsubmit="RP17.saveProfile(event)">' +
      settingsGroup('personal', 'Persönliche Daten', 'Anrede, Titel, Name und Kontakt',
        '<button type="button" class="secondary" onclick="RefProProfile.edit()">Profilbild bearbeiten</button>' +
        RP17Setup.honorificFields(p) + field('Name', 'name', p.name, 'text', 'autocomplete="name"') +
        field('Kontakt-E-Mail (optional)', 'contactEmail', p.email, 'email', 'inputmode="email" autocapitalize="off"') +
        field('Telefon (optional)', 'phone', p.phone, 'tel', 'autocomplete="tel"') +
        '<p class="muted">Die Anschrift kannst du für Abrechnungen und als Startadresse verwenden.</p>' + RefProAddress.fields('profile', p)) +
      settingsGroup('referee', 'Schiedsrichterdaten', 'Verband, Schiedsrichterpass und Saison',
        field('Verband (optional)', 'association', p.association) +
        field('Schiedsrichterpass (optional)', 'licenseNumber', p.pass) + field('Aktuelle Saison', 'season', p.season)) +
      settingsGroup('calendar', 'Kalender und Verbindungen', 'EasyRef-Kalenderlink',
        RP17.sensitiveField('calendar') + RP17Features.calendarSettings()) +
      settingsGroup('travel', 'Fahrten', 'Startadresse, Karten-App und Kilometersatz',
        '<p class="muted">Ohne abweichende Startadresse verwendet RefPro deine Anschrift, sofern du eine hinterlegt hast.</p>' +
        RP17Setup.startFields(p) + RefProTime.profileFields(p,db.games,RefProFees.classes(central15?.fees ?? RefProSeasonFees.rows)) + '<label>Bevorzugte Karten-App<select name="mapsPreference17">' +
        maps.map(([key, title]) => '<option value="' + key + '"' + ((p.mapsPreference17 || 'auto') === key ? ' selected' : '') + '>' + title + '</option>').join('') +
        '</select></label>' + field('Eigene Kosten €/km', 'cost', p.cost, 'number', euro)) +
      settingsGroup('billing', 'Abrechnungsdaten', 'Freiwillige Bank- und Steuerangaben',
        field('IBAN (freiwillig)', 'iban', p.iban, 'text', 'autocomplete="off" autocapitalize="characters" spellcheck="false"') +
        field('Kontoinhaber (optional)', 'accountHolder', p.accountHolder) +
        field('BIC (optional)', 'bic', p.bic) + RP17.sensitiveField('tax') +
        '<details class="rp17-secondary-actions"><summary>Weitere Ausgaben je Einsatz</summary>' +
        costs.map(([label, key, fallback]) => field(label + ' je Spiel €', key, p[key] ?? fallback, 'number', euro)).join('') + '</details>') +
      '<div class="rp18-settings-save"><button>Speichern</button><p data-profile-save-status role="status"></p></div></form>';
  }

  function profileTools() {
    const legacyRates = Object.keys(db.rates).length ? '<details class="card"><summary>Manuelle Honorarsätze aus früheren Versionen</summary>' +
      '<form onsubmit="rates(event)">' + Object.entries(db.rates).map(([k, v]) =>
        field(esc(k), 'r:' + k, v, 'number', 'min="0" step="0.01" inputmode="decimal"')).join('') +
      '<button>Speichern</button></form></details>' : '';
    return settingsGroup('assignments', 'Meine Standardeinsätze', 'System, Funktion und persönliche Honorarsätze',
      RefProAssignments.profilePanel() + personalRatesPanel15() + legacyRates) +
      settingsGroup('routes', 'Persönliche Strecken', 'Gespeicherte Entfernungen zu Eishallen', RP17Trips.profilePanel()) +
      settingsGroup('app', 'App und Updates', 'Einrichtung und installierte Version',
        '<p class="muted">RefPro ' + RP17Beta.build + '</p><div class="row"><button type="button" onclick="RP17Beta.checkUpdate(true)">Auf Aktualisierungen prüfen</button>' +
        (active() ? '<button class="secondary" onclick="if(RP17.mayNavigate())RP17Setup.open()">Einrichtungsassistent öffnen</button>' : '') + '</div><div class="rp18-update-check" data-update-manual aria-live="polite"></div>' +
        '<p class="muted">Zentrale Inhalte · ' + esc(central15?.version || 'Version nicht verfügbar') + '</p>' +
        '<button class="secondary" onclick="sync15(true)">Inhalte aktualisieren</button>') +
      settingsGroup('account', 'Konto und Datenschutz', 'Anmeldung, Synchronisation, Sicherungen und Hilfe',
        accountPanel() + RP17Beta.panel() + '<section class="card"><h2>Datensicherung</h2>' +
        '<p>Die vollständige Datensicherung enthält persönliche Daten, Unterschriften und gespeicherte Dateien. Bewahre sie geschützt auf.</p>' +
        '<div class="row"><button onclick="backup15()">Vollständige Sicherung exportieren</button>' +
        '<button class="secondary" onclick="backup()">Nur Daten (JSON)</button>' +
        '<button class="secondary" onclick="document.querySelector(&quot;#restore&quot;).click()">Importieren</button></div>' +
        '<p class="muted">Du kannst auch eine bereits vorhandene private Migrationsdatei importieren.</p>' +
        '<input hidden type="file" id="restore" accept=".json" onchange="restore15(this)">' +
        (db.backupAlternatives17?.length ? '<button class="secondary" onclick="RP17.backupReview()">Abweichungen aus Datensicherung prüfen</button>' : '') + '</section>');
  }

  function saveProfile(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const status = form.querySelector('[data-profile-save-status]');
    status.textContent = '';
    const tax = readSensitive(form, 'tax');
    const calendar = readSensitive(form, 'calendar');
    if (!tax.ok || !calendar.ok) {
      const invalid = form.querySelector('[aria-invalid=true]');
      if (invalid) { invalid.closest('[data-settings-group]').open = true; invalid.focus(); }
      return;
    }
    const values = Object.fromEntries(new FormData(form));
    RefProAddress.applyFields(form, values);
    Object.assign(values,RP17Setup.readHonorifics(form));
    RefProTime.saveProfile(values);
    values.email = values.contactEmail.trim();
    values.pass = values.licenseNumber.trim();
    delete values.contactEmail;
    delete values.licenseNumber;
    if (tax.value !== undefined) values.taxId = tax.value;
    if (!RP17Setup.validBank(values,db.profile)) {
      form.elements.iban.closest('[data-settings-group]').open = true;
      form.elements.iban.focus();
      status.textContent = 'Bitte gib eine gültige IBAN ein oder lass das Feld leer.';
      return;
    }
    if (values.name !== db.profile.name) {
      values.givenName17 = null;
      values.familyName17 = null;
    }
    const start = RP17Setup.readStart(form, db.profile);
    if (!start.ok) {
      form.elements.differentStart17.closest('[data-settings-group]').open = true;
      status.textContent = start.message;
      return;
    }
    Object.assign(values, start.values);
    delete values.differentStart17;
    for (const key of Object.keys(values).filter(key => key.startsWith('start17_'))) delete values[key];
    if (!storeProfile(values, calendar.value)) {
      status.textContent = 'Das Profil konnte nicht gespeichert werden. Bitte versuche es erneut.';
      return;
    }
    render();
    $('#main [data-profile-save-status]').textContent = 'Profil gespeichert.';
  }

  function storeProfile(values, calendar) {
    const oldProfile = db.profile, oldSettings = db.ui17, oldCalendar = calendarLink(), oldSeason = season, oldGames = db.games;
    const oldHistoryOrigin = db.tripHistoryOrigin17;
    try {
      if (calendar !== undefined) saveCalendar(calendar);
      db.profile = {...oldProfile, ...values};
      const oldHome = RP17Trips.homeKey(oldProfile);
      if (oldHome !== RP17Trips.homeKey(db.profile)) {
        db.tripHistoryOrigin17 ??= oldHome;
        db.games = RP17Trips.reviewOrigin(db,today());
      }
      if (values.season != null) {
        season = values.season;
        db.ui17 = {...oldSettings, viewSeason: season};
      }
      if(globalThis.RefProConfig?.releaseSite && calendarLink()!==oldCalendar)db.ui17={...db.ui17,calendarConsent181:false};
      if (!save()) throw Error();
    } catch {
      db.profile = oldProfile;
      db.games = oldGames;
      db.ui17 = oldSettings;
      if (oldHistoryOrigin === undefined) delete db.tripHistoryOrigin17;
      else db.tripHistoryOrigin17 = oldHistoryOrigin;
      season = oldSeason;
      if (calendar !== undefined) {
        try { saveCalendar(oldCalendar); } catch { /* The browser may have blocked local storage. */ }
      }
      return false;
    }
    dirty = false;
    if (calendar!==undefined && uid) {
      try {
        const draft=JSON.parse(localStorage.getItem(pendingCalendarKey));
        if (draft?.accountId===uid) localStorage.removeItem(pendingCalendarKey);
      } catch {}
    }
    return true;
  }

  function localDataExists() {
    return !!localStorage.getItem(key) || !!localStorage.getItem(guestCalendar);
  }

  async function legacyAvailable() {
    return localDataExists() || (await RefProSync.listFiles('')).length > 0;
  }

  async function stripOldSecrets() {
    localStorage.removeItem('rp-deb-settings-16');
    localStorage.removeItem('rp-deb-cache-16');
    const raw = localStorage.getItem(key);
    if (!raw) return;
    try {
      const value = JSON.parse(raw);
      const cleaned = RefProData.cleanDb(value);
      if (!RefProData.equal(value, cleaned)) localStorage.setItem(key, JSON.stringify(cleaned));
      if (!uid) db = sanitized(cleaned);
    } catch { if (!uid) db = structuredClone(defaults); } // Leave unreadable backups intact.
  }

  function profileChanged(value) {
    const previous = account?.status;
    account = value;
    RP17Beta.profile(value);
    if (!value || value.status !== 'active') {
      unlocked = false;
      closeModal();
      localStorage.removeItem(scope() + ':active');
      render();
    } else {
      localStorage.setItem(scope() + ':active', '1');
      if (!unlocked) {
        unlocked = true;
        lastSaved = accountDb();
        db = structuredClone(lastSaved);
        season = db.ui17?.viewSeason || db.profile.season;
        render();
        refreshContent();
      } else if (previous !== 'active') render();
    }
  }

  function showSync(state, text) {
    syncState = state;
    message = text;
    if (state === 'ok') {
      restorePendingCalendar();
      if (unlocked && RefProProfile.restore(login?.user.email)) RefProProfile.header(db.profile);
      // The first pull can deliver games after the local schedule has already been checked.
      if (active() && canAssign() && !document.hidden) RP17Features.syncOfficial();
      RP17Setup.afterSync();
    }
    RP17Beta.activity(state);
    const label = $('#rp17-sync-status');
    if (label) label.textContent = text;
    const prompt = $('#rp17-conflict-banner');
    if (prompt) prompt.hidden = state !== 'conflict';
  }

  function accountPanel() {
    if (!uid) return '<div class="card"><h2>RefPro-Konto</h2><p>Mit einem Konto kannst du deine Daten und Belege auf mehreren Geräten verwenden.</p><button onclick="RP17.openAuth()">Anmelden oder registrieren</button></div>';
    return '<div class="card"><h2>RefPro-Konto</h2><p>' + esc(login?.user.email) +
      '</p><p id="rp17-sync-status" role="status">' + esc(message) + '</p><div class="row"><button onclick="RP17.syncNow()">Jetzt abgleichen</button>' +
      (account?.role === 'admin' ? '<a class="btn secondary" href="./admin/" onclick="return RP17.mayNavigate()">Administration</a>' : '') +
      (passkeys ? '<button class="secondary" onclick="RP17.registerPasskey()">Passkey hinzufügen</button>' : '') +
      '<button class="secondary" onclick="RP17.signOut()">Abmelden</button></div>' +
      '<details><summary>Passwort und Sitzungen</summary><div class="row"><button type="button" class="secondary" ' +
      'onclick="RP17.accountAction(this)">Link zum Passwortändern senden</button><button type="button" class="secondary" ' +
      'onclick="RP17.accountAction(this,true)">Andere Geräte abmelden</button></div><p data-account-action role="status"></p></details>' +
      (legacy && !db.migratedLocal17 ? '<p>Auf diesem Gerät liegen lokale Daten. Du kannst sie nach Prüfung in dieses Konto übernehmen.</p><button onclick="RP17.importLocal()">Lokale Daten übernehmen</button>' : '') +
      '</div>';
  }

  function loginForm() {
    const isLogin = authMode === 'login';
    const registration = RP17Beta.registration();
    const invitationOnly = registration==='invite' && globalThis.RefProConfig?.releaseSite===true;
    const isSignUp = authMode === 'signup';
    const action = isLogin ? 'Anmelden' : isSignUp ? 'Konto erstellen' : 'Link senden';
    const password = isLogin || isSignUp ? field('Passwort', 'password', '', 'password', 'required autocomplete="' +
      (isLogin ? 'current-password' : 'new-password') + '"' + (isSignUp ? ' minlength="8"' : '')) : '';
    return '<h1>' + (isLogin ? 'Bei RefPro anmelden' : isSignUp ? 'RefPro-Konto erstellen' : 'Passwort zurücksetzen') +
      '</h1><form id="rp17-auth-form" method="post" onsubmit="RP17.authSubmit(event)">' +
      field('E-Mail-Adresse', 'email', '', 'email', 'required autocomplete="username" autocapitalize="off"') + password +
      (isLogin ? '<label class="rp17-check"><input name="remember" type="checkbox"> Angemeldet bleiben</label>' : '') +
      (isSignUp && registration === 'invite' ? (inviteCode ? '<p>Persönliche Einladung erkannt. Verwende die E-Mail-Adresse, an die sie gerichtet ist.</p>' :
        field('Einladungscode','invite','','text','required maxlength="64" autocomplete="off"')) : '') +
      (isSignUp ? '<details><summary>Profilbild auswählen (optional)</summary>' + RefProProfile.picker() + '</details>' : '') +
      (isSignUp ? '<details><summary>Persönlicher EasyRef-Kalender (optional)</summary>' +
        '<label>Persönlicher EasyRef-Link (optional)<input data-signup-calendar type="password" maxlength="1999" ' +
        'inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false"></label>' +
        '<p>Nach der ersten Anmeldung auf diesem Gerät wird der Link in deinem privaten Profil gespeichert.</p></details>' : '') +
      (isSignUp ? '<p>Bestätige deine E-Mail-Adresse.' + (['manual','invite'].includes(registration) ? ' Anschließend schaltet die Administration dein Konto frei.' : '') + '</p>' : '') +
      '<div class="row"><button>' + action + '</button>' +
      (isLogin && passkeys ? '<button class="secondary" type="button" onclick="RP17.passkeyLogin()">Mit Passkey anmelden</button>' : '') + '</div></form>' +
      '<p id="rp17-auth-message" role="status">' + esc(authMessage) + '</p><div class="row">' +
      (isLogin ? (registration==='closed' ? '<span class="muted">Registrierung derzeit geschlossen</span>' :
        invitationOnly && !inviteCode ? '<span class="muted">Registrierung nur mit persönlichem Einladungslink</span>' :
          '<button class="secondary" onclick="RP17.openAuth(\'signup\')">Registrieren</button>') + '<button class="secondary" onclick="RP17.openAuth(\'reset\')">Passwort vergessen</button>' :
        '<button class="secondary" onclick="RP17.openAuth()">Zur Anmeldung</button>') +
      '<button class="secondary" onclick="RP17.useLocal()">Lokal verwenden</button>' + RP17Beta.legalLink() + '</div>';
  }

  function renderLocked(content) {
    globalThis.RefProStatistics?.reset?.();
    globalThis.RefProClubs?.clearFilters?.();
    globalThis.RefProCrew?.reset?.();
    $('#nav').replaceChildren();
    $('#main').innerHTML = '<div class="card rp17-auth">' + content + '</div>';
  }

  function draw() {
    RefProProfile.header(unlocked && uid ? db.profile : null);
    if (unlocked && db.ui17) {
      if (['next', 'past'].includes(db.ui17.gameTab)) gameTab14 = db.ui17.gameTab;
      for (const name of ['month', 'league', 'age', 'state']) {
        if (typeof db.ui17['stat_' + name] === 'string') statFilters[name] = db.ui17['stat_' + name];
      }
    }
    if (authLink) {
      renderLocked('<h1>' + (Object.hasOwn(authLinkTitles, authLink.type) ? authLinkTitles[authLink.type] : authLinkTitles.email) +
        '</h1><p id="rp17-auth-message" role="status">' + esc(authMessage) +
        '</p><button onclick="RP17.verifyLink(this)">Link bestätigen</button> <button class="secondary" onclick="RP17.cancelLink()">Abbrechen</button>');
      return;
    }
    if (recovery) {
      renderLocked('<h1>Neues Passwort</h1><form onsubmit="RP17.changePassword(event)">' +
        field('Neues Passwort', 'password', '', 'password', 'required minlength="8" autocomplete="new-password"') +
        '<button>Passwort speichern</button></form><p id="rp17-auth-message" role="status">' + esc(authMessage) + '</p>' +
        '<button class="secondary" onclick="RP17.signOut()">Abbrechen und abmelden</button>');
      return;
    }
    if (!unlocked) {
      if (!uid) renderLocked(loginForm());
      else {
        const name = account?.status === 'blocked' ? 'Konto gesperrt' : account?.status === 'pending' ? 'Freischaltung ausstehend' : 'Kontostatus wird geprüft';
        renderLocked('<h1>' + name + '</h1><p>' + esc(login?.user.email) + '</p><p role="status">' +
          esc(authMessage || (account?.status === 'pending' ? 'Sobald die Administration dein Konto freischaltet, kannst du RefPro auf allen Geräten nutzen.' :
            account?.status === 'blocked' ? 'Wende dich bei Fragen an die Administration.' : 'Verbinde dich mit dem Internet, um den Kontostatus zu bestätigen.')) +
          '</p><div class="row"><button onclick="RP17.checkAccount()">Status prüfen</button><button class="secondary" onclick="RP17.signOut()">Abmelden</button>' + RP17Beta.legalLink() + '</div>');
      }
      return;
    }
    const profileDraft = tab === 'Profil' && dirty ? $('#rp17-profile-form[data-dirty=true]') : null;
    const openSettings = tab === 'Profil' ? [...document.querySelectorAll('#main [data-settings-group][open]')]
      .map(row => row.dataset.settingsGroup) : [];
    legacyRender();
    if(tab==='Mehr' && account?.role==='admin')$('#main section')?.insertAdjacentHTML('beforeend',
      '<a class="menu19" href="./admin/" onclick="return RP17.mayNavigate()"><span>⚙</span><span><b>Administration</b><small>Benutzer, Systemstatus und Nutzungsstatistik</small></span><span>›</span></a>');
    if (tab === 'Profil') {
      if (profileDraft) $('#rp17-profile-form')?.replaceWith(profileDraft);
      $('#main').insertAdjacentHTML('beforeend', profileTools());
      for (const row of $('#main').querySelectorAll('[data-settings-group]')) row.open = openSettings.includes(row.dataset.settingsGroup);
    }
    if (syncState === 'conflict' || uid) $('#main').insertAdjacentHTML('afterbegin',
      '<p id="rp17-conflict-banner" class="card rp14-warning" ' + (syncState !== 'conflict' ? 'hidden' : '') +
      '>Gleichzeitige Änderungen benötigen deine Auswahl. <button class="secondary" onclick="RP17.review()">Konflikte prüfen</button></p>');
    if (!uid && tab === 'Home') $('#main').insertAdjacentHTML('afterbegin', '<div class="card rp17-login-call"><b>Lokal auf diesem Gerät</b> <button class="secondary" onclick="RP17.openAuth()">Anmelden</button>' + RP17Beta.legalLink() + '</div>');
    RP17Beta.renderUpdate();
  }

  function setAuthMessage(text) {
    authMessage = text;
    const element = $('#rp17-auth-message');
    if (element) element.textContent = text;
  }

  function openAuth(mode = 'login') {
    unlocked = false;
    authMode = mode;
    authMessage = '';
    closeModal();
    render();
  }

  function registrationLoaded() {
    if (uid || !$('#rp17-auth-form') || $('#rp17-auth-form input:focus')) return;
    if (inviteCode && authMode === 'login') {
      if (RP17Beta.registration() === 'invite') authMode = 'signup';
      else authMessage = 'Die Registrierung mit Einladung ist derzeit geschlossen.';
    }
    render();
  }

  function useLocal() {
    if (uid) return;
    unlocked = true;
    render();
    refreshContent();
  }

  function restartApp() {
    location.replace(RefProAuth.appURL());
  }

  async function authSubmit(event) {
    event.preventDefault();
    const form = event.target;
    const values = new FormData(form);
    const button = form.querySelector('button:not([type=button])');
    const email = String(values.get('email')).trim(), password = values.get('password');
    const auth = RefProAuth.client.auth;
    button.disabled = true;
    setAuthMessage('');
    try {
      if (authMode === 'reset') {
        RefProAuth.remember(true);
        RefProAuth.result(await auth.resetPasswordForEmail(email, {redirectTo: RefProAuth.redirect()}));
        setAuthMessage('Wenn zu dieser Adresse ein Konto besteht, erhältst du einen Link.');
      } else if (authMode === 'signup') {
        RefProAuth.remember(true);
        if (RP17Beta.registration()==='closed') throw {code:'signup_disabled'};
        const data = RP17Beta.registration()==='invite' ? {refpro_invite:inviteCode || String(values.get('invite') || '').trim()} : {};
        const calendarInput=form.querySelector('[data-signup-calendar]');
        let calendar;
        try { calendar=RefProData.easyRefLink(calendarInput?.value); }
        catch (error) {
          calendarInput.closest('details').open=true;
          calendarInput.focus();
          setAuthMessage(error.message);
          return;
        }
        const signed=RefProAuth.result(await auth.signUp({email,password,options:{emailRedirectTo:RefProAuth.redirect(),data}}));
        const staged=stageCalendar(signed?.user?.id,calendar);
        if (calendarInput) calendarInput.value='';
        RefProProfile.stage(email,values.get('avatar18'));
        inviteCode = '';
        setAuthMessage('Prüfe dein Postfach und bestätige deine E-Mail-Adresse.' +
          (staged ? '' : ' Den EasyRef-Link kannst du später im Profil hinterlegen.'));
      } else {
        RefProAuth.remember(values.has('remember'));
        RefProAuth.result(await auth.signInWithPassword({email, password}));
        restartApp();
      }
    } catch (error) {
      const inviteFailure = authMode==='signup' && RP17Beta.registration()==='invite' &&
        ['unexpected_failure','hook_payload_invalid','user_already_exists'].includes(error?.code);
      setAuthMessage(inviteFailure ? 'Die Registrierung war nicht möglich. Prüfe E-Mail-Adresse und Einladungscode.' : RefProAuth.checked(error));
    } finally { button.disabled = false; }
  }

  function readInvitation(url, fragment) {
    if (!fragment.has('invite')) return false;
    const code = fragment.get('invite');
    inviteCode = /^[0-9a-f]{64}$/.test(code) ? code : '';
    authMessage = inviteCode ? '' : 'Dieser Einladungslink ist ungültig.';
    url.hash = '';
    history.replaceState(null, '', url.href);
    return true;
  }

  function parseLink() {
    const url = new URL(location.href);
    const fragment = new URLSearchParams(url.hash.slice(1));
    readInvitation(url, fragment);
    const token = url.searchParams.get('token_hash') || fragment.get('token_hash');
    const code = url.searchParams.get('code');
    const type = url.searchParams.get('type') || fragment.get('type') || 'email';
    const error = url.searchParams.get('error_code') || new URLSearchParams(url.hash.slice(1)).get('error_code');
    if (error) setAuthMessage(RefProAuth.checked({code: error}));
    if (token && Object.hasOwn(authLinkTitles, type)) authLink = {token, type};
    if (code) authLink = {code, type};
    if (authLink || error || url.hash.includes('access_token=')) {
      if (url.hash.includes('access_token=')) {
        const legacyAuth = new URLSearchParams(url.hash.slice(1));
        authLink = {access: legacyAuth.get('access_token'), refresh: legacyAuth.get('refresh_token'), type: legacyAuth.get('type') || 'email'};
      }
      for (const name of ['token_hash', 'code', 'type', 'error', 'error_code', 'error_description']) url.searchParams.delete(name);
      url.hash = '';
      history.replaceState(null, '', url.href);
    }
  }

  async function verifyLink(button) {
    button.disabled = true;
    const auth = RefProAuth.client.auth;
    try {
      let response;
      if (authLink.code) response = await auth.exchangeCodeForSession(authLink.code);
      else if (authLink.token) response = await auth.verifyOtp({token_hash: authLink.token, type: authLink.type});
      else response = await auth.setSession({access_token: authLink.access, refresh_token: authLink.refresh});
      const data = RefProAuth.result(response);
      if (['recovery', 'invite'].includes(authLink.type) || data.redirectType?.includes('recovery')) {
        sessionStorage.setItem(recoveryKey, '1');
      }
      restartApp();
    } catch (error) {
      setAuthMessage(RefProAuth.checked(error));
      button.disabled = false;
    }
  }

  function cancelLink() {
    authLink = null;
    restartApp();
  }

  async function changePassword(event) {
    event.preventDefault();
    const form = event.target;
    const button = form.querySelector('button');
    button.disabled = true;
    try {
      const password = new FormData(form).get('password');
      RefProAuth.result(await RefProAuth.client.auth.updateUser({password}));
      sessionStorage.removeItem(recoveryKey);
      restartApp();
    } catch (error) { setAuthMessage(RefProAuth.checked(error)); }
    finally { button.disabled = false; }
  }

  async function accountAction(button, otherDevices = false) {
    if (!active()) return;
    if (otherDevices && !confirm('Die Anmeldung auf allen anderen Geräten beenden?')) return;
    const message = button.closest('details').querySelector('[data-account-action]');
    button.disabled = true;
    try {
      const auth = RefProAuth.client.auth;
      if (otherDevices) RefProAuth.result(await auth.signOut({scope:'others'}));
      else RefProAuth.result(await auth.resetPasswordForEmail(login.user.email,{redirectTo:RefProAuth.redirect()}));
      message.textContent = otherDevices ? 'Die Sitzungen auf anderen Geräten wurden widerrufen. Du bleibst hier angemeldet.' :
        'Wenn deine E-Mail-Adresse erreichbar ist, erhältst du einen Link zum Ändern deines Passworts.';
    } catch (error) { message.textContent = RefProAuth.checked(error); }
    finally { button.disabled = false; }
  }

  async function passkeyLogin() {
    const form = $('#rp17-auth-form');
    try {
      RefProAuth.remember(form.elements.remember.checked);
      RefProAuth.result(await RefProAuth.client.auth.signInWithPasskey());
      restartApp();
    } catch { setAuthMessage('Die Passkey-Anmeldung ist fehlgeschlagen. Du kannst dich mit deinem Passwort anmelden.'); }
  }

  async function registerPasskey() {
    try {
      RefProAuth.result(await RefProAuth.client.auth.registerPasskey());
      alert('Der Passkey wurde gespeichert.');
    } catch { alert('Der Passkey konnte nicht gespeichert werden. Prüfe die Passwortverwaltung und versuche es erneut.'); }
  }

  async function checkPasskeys() {
    if (!window.isSecureContext || !window.PublicKeyCredential || !navigator.onLine) return;
    try {
      const response = await fetch(RefProConfig.supabase + '/auth/v1/settings', {headers: {apikey: RefProConfig.publishableKey}, signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(6000) : undefined});
      const settings = await response.json();
      passkeys = settings.passkeys_enabled === true;
      if (passkeys && !dirty && !$('#modal').open && !$('#rp17-auth-form')?.contains(document.activeElement)) render();
    } catch {}
  }

  async function checkAccount() {
    try {
      authMessage = '';
      profileChanged(await RefProAuth.request('rp17_profile'));
      if (active()) engine?.run(undefined, true);
    } catch (error) {
      if (!unlocked) {
        authMessage = RefProAuth.checked(error);
        render();
      }
    }
  }

  async function signOut() {
    if (!mayNavigate()) return;
    if (uid && syncState !== 'ok' && syncState !== 'working' && !confirm('Der letzte Abgleich war noch nicht abgeschlossen. Trotzdem abmelden?')) return;
    loggingOut = true;
    sessionStorage.removeItem(recoveryKey);
    engine?.stop();
    try { await RefProAuth.signOut(); } finally { restartApp(); }
  }

  function review() {
    const conflict = engine?.conflict;
    if (!conflict) return;
    const names = {db:'Daten', files:'Datei', profile:'Profil', games:'Spiel', expenses:'Ausgabe',
      receipts:'Abrechnung', coaches:'Coachingbericht', rules:'Regelwerk', fee:'Honorar', km:'Kilometer',
      status:'Status', calendar17:'EasyRef-Kalender', notes:'Notizen', personalRoutes17:'Persönliche Strecke',
      personalRates15:'Gebührensatz', library17:'Unterlage', date:'Datum', time:'Uhrzeit', city:'Spielort',
      venue:'Eishalle', home:'Heimteam', away:'Gastteam', league:'Spielklasse', role:'Einsatzrolle',
      result15:'Ergebnis', resultManual15:'Manuelles Ergebnis', deb16:'Offizieller Spielbericht',
      route17:'Fahrtstrecke', profileRoute17:'Fahrtstrecke', startAddress17:'Startadresse',
      address17:'Adresse', colleagues:'Schiedsrichterteam', paid:'Bezahlt', net:'Nettobetrag',
      amount:'Betrag', name:'Name', title:'Titel', documents15:'Dokument', number:'Nummer',
      officialId15:'Spielzuordnung', officialKey17:'Spielzuordnung', officialLeague17:'Offizielle Spielklasse',
      officialImportLink17:'Spielbericht', crewSource181:'Schiedsrichterteam', officialRole181:'Offizielle Einsatzrolle'};
    const labelOf=k=>Object.hasOwn(names,k) ? names[k] : '';
    const words=v=>typeof v==='string' && !/^\s*(?:[\[{]|https?:\/\/|deb-online\.live:|[\da-f-]{24,}$)/i.test(v) ? v.trim().slice(0,240) : '';
    const day=v=>words(v).replace(/^(\d{4})-(\d{2})-(\d{2})$/,'$3.$2.$1');
    const describe=v=>[day(v?.date),[words(v?.home),words(v?.away)].filter(Boolean).join(' – ') ||
      words(v?.title) || words(v?.match) || words(v?.city),words(v?.league)].filter(Boolean).join(' · ');
    const summarize = (value, hidden, field, manual) => {
      if (value === undefined) return 'Gelöscht';
      if (hidden) return 'Geschützter Wert geändert';
      if (value == null || value==='') return 'Leer';
      if (typeof value==='boolean') return value?'Ja':'Nein';
      if (typeof value==='number') return value.toLocaleString('de-DE',{maximumFractionDigits:6})+
        (['fee','net','amount'].includes(field)?' €':field==='km'?' km':'');
      if (typeof value==='string') return field==='date'?day(value):words(value)||'Geändert';
      if (Array.isArray(value)) return value.length + ' Einträge';
      if (field==='result15') {
        const score=[value.hs,value.as].every(Number.isInteger)?value.hs+':'+value.as:'Kein Spielstand';
        return [manual?'Manuell':'',score,words(value.status),words(value.periods)&&'Drittel '+words(value.periods),
          words(value.overtime)&&'Verlängerung '+words(value.overtime),words(value.shootout)&&'Penaltyschießen '+words(value.shootout),
          ({REG:'Regulär',OT:'Nach Verlängerung',SO:'Nach Penaltyschießen',Regulär:'Regulär',Verlängerung:'Nach Verlängerung',Penaltyschießen:'Nach Penaltyschießen'})[value.finish]].filter(Boolean).join(' · ');
      }
      return describe(value) || [words(value.street),words(value.postalCode),words(value.city)].filter(Boolean).join(' ') ||
        (Number.isFinite(value.km)?value.km+' km':Number.isFinite(value.size)?value.size+' Bytes':'Geänderter Eintrag');
    };
    show('<h2>Synchronisierungskonflikte lösen</h2><p>Wähle für jede gleichzeitige Änderung den Stand, den RefPro speichern soll.</p><form onsubmit="RP17.resolve(event)">' +
      conflict.conflicts.map(({path, local, remote, localManual, remoteManual}, index) => {
        const hidden = /iban|taxId|calendar|signature|pass/i.test(path.join('/'));
        const records=conflict.local?.db?.[path[1]];
        const row=Array.isArray(records)?records.find(r=>r.id===path[2]):null;
        const field=path.at(-1);
        const label=[labelOf(path[1]) || labelOf(path[0]) || 'Eintrag',describe(row),
          path.length>2 && field!==row?.id ? labelOf(field)||'Änderung' : ''].filter(Boolean).join(' · ');
        return '<fieldset><legend>' + esc(label) + '</legend><label class="rp17-check"><input required type="radio" name="' +
          index + '" value="local"> Dieses Gerät · ' + esc(summarize(local, hidden, field, localManual)) + '</label><label class="rp17-check"><input required type="radio" name="' +
          index + '" value="remote"> Cloud · ' + esc(summarize(remote, hidden, field, remoteManual)) + '</label></fieldset>';
      }).join('') + '<div class="row"><button>Auswahl übernehmen</button><button type="button" class="secondary" onclick="closeModal()">Später</button></div></form>');
  }

  function resolve(event) {
    event.preventDefault();
    const conflict = engine?.conflict;
    if (!conflict) return closeModal();
    const form = new FormData(event.target);
    closeModal();
    engine.resolve(Object.fromEntries(conflict.conflicts.map(({key}, index) => [key, form.get(String(index))])));
  }

  const mergeKey = (name, row) => row.id ?? (name === 'personalRates15' ? [row.season, row.label, row.system, row.role].join('|') :
    name === 'venues' ? [row.city, row.address].join('|') : JSON.stringify(row));
  function combineBackup(existing, incoming, documentKeys) {
    const target = structuredClone(existing);
    const alternatives = [];
    function add(old, value, path) {
      if (old === undefined || RefProData.equal(old, value) || old === '') return value;
      if (value === undefined || value === '') return old;
      if (Array.isArray(old) && Array.isArray(value)) {
        const name = path.at(-1), complete = new Map(old.map(row => [typeof row === 'object' && row ? mergeKey(name, row) : JSON.stringify(row), row]));
        for (const row of value) {
          const identity = typeof row === 'object' && row ? mergeKey(name, row) : JSON.stringify(row);
          if (!complete.has(identity)) {
            complete.set(identity,row);
            continue;
          }
          let current = complete.get(identity);
          if (name === 'games' && Array.isArray(row.documents15)) {
            const documents = Array.isArray(current.documents15) ? current.documents15 : [];
            const present = new Set(documents.map(doc => doc?.id));
            const restored = row.documents15.filter(doc => doc?.id && !present.has(doc.id) && documentKeys.has('game15:' + doc.id));
            if (restored.length) {
              current = {...current, documents15:[...documents, ...restored]};
              complete.set(identity,current);
            }
          }
          if (!RefProData.equal(current,row)) alternatives.push({field: [...path, identity], value: row});
        }
        return [...complete.values()];
      }
      if (typeof old === 'object' && old && typeof value === 'object' && value && !Array.isArray(value) && !Array.isArray(old)) {
        for (const [key, item] of Object.entries(value)) old[key] = add(old[key], item, [...path, key]);
        return old;
      }
      if (path[0] === 'profile' && RefProData.equal(old, defaults.profile[path[1]])) return value;
      alternatives.push({field: path, value});
      return old;
    }
    for (const [name, value] of Object.entries(incoming)) target[name] = add(target[name], value, [name]);
    return {target, alternatives};
  }

  async function takeover(database, files, merge, flag = false) {
    const backup = sanitized(database);
    const source = structuredClone(db);
    const documentKeys = new Set(files.filter(([key,value]) => key.startsWith('game15:') && value instanceof Blob).map(([key]) => key));
    const {target, alternatives} = merge ? combineBackup(source, backup, documentKeys) : {target: backup, alternatives: []};
    const currentFiles = new Map(await RefProSync.listFiles(uid));
    const changes = [];
    const divergentFiles = [];
    for (const [key, value] of files) {
      const previous = currentFiles.get(key);
      if (!merge || previous === undefined || RefProData.equal(previous, value)) { changes.push([key, value]); continue; }
      if (previous instanceof Blob && value instanceof Blob &&
          previous.size === value.size && await RefProSync.hash(await previous.arrayBuffer()) === await RefProSync.hash(await value.arrayBuffer())) continue;
      const alternate = 'import17:' + id();
      changes.push([alternate, value]);
      divergentFiles.push({key, alternate});
    }
    if (alternatives.length || divergentFiles.length) {
      (target.backupAlternatives17 ??= []).push({time: new Date().toISOString(), data: alternatives, files: divergentFiles});
    }
    if (flag) target.migratedLocal17 = true;
    if (uid) await engine.importData(target, changes, source);
    else {
      for (const [key, file] of changes) await RefProSync.file('', 'readwrite', key, file);
      db = target;
      if (!legacySave()) throw Error('Die Daten konnten lokal nicht gespeichert werden.');
      if (db.calendar17) saveCalendar(db.calendar17);
    }
    season = db.ui17?.viewSeason || db.profile.season;
    dirty = false;
    closeModal();
    render();
    if (alternatives.length || divergentFiles.length) alert('Import abgeschlossen. ' + (alternatives.length + divergentFiles.length) +
      ' abweichende Einträge stehen unter Profil zur Prüfung bereit.');
    else alert('Daten übernommen.');
  }

  async function importLocal() {
    if (!active() || !confirm('Lokale Spiele, Profilangaben und Dateien diesem Konto hinzufügen?')) return;
    try {
      const database = JSON.parse(localStorage.getItem(key)) || structuredClone(defaults);
      const calendar = localStorage.getItem(guestCalendar);
      if (calendar) database.calendar17 = calendar;
      await takeover(database, await RefProSync.listFiles(''), true, true);
    } catch (error) { alert('Übernahme fehlgeschlagen. ' + error.message); }
  }

  async function savePrivateFiles(files, addReferences) {
    if (!active() || !engine) throw Error('Bitte melde dich erneut an.');
    const previous = structuredClone(db), next = structuredClone(db);
    addReferences(next);
    await engine.importData(next,files,previous);
  }

  async function removeFiles(keys, removeReferences) {
    const previous = structuredClone(db), next = structuredClone(db);
    removeReferences(next);
    try {
      if (uid) {
        if (!active() || !engine) throw Error();
        await engine.importData(next, keys.map(name => [name, undefined]), previous);
      } else {
        for (const name of keys) await RefProSync.file('', 'readwrite', name);
        db = next;
        if (!save()) {
          db = previous;
          throw Error();
        }
      }
      return true;
    } catch {
      alert('Die Löschung konnte nicht gespeichert werden. Bitte versuche es erneut.');
      return false;
    }
  }

  async function restoreBackup(input) {
    try {
      if (!input.files[0]) return;
      const data = JSON.parse(await input.files[0].text());
      if (data.schema === 'rp-private-15') {
        if (db.initialized14) return alert('Diese Historie wurde bereits übernommen.');
        if (!data.seed || !['games', 'expenses', 'venues', 'oldids'].every(key => Array.isArray(data.seed[key])) ||
          !RefProData.safeTree(data.seed) || data.seed.expenses.some(row => typeof row.id !== 'string' || !/^[a-zA-Z0-9._:-]+$/.test(row.id))) {
          throw Error('Ungültige private Migrationsdatei.');
        }
        if (!confirm('Private Historie zu den vorhandenen Daten hinzufügen?')) return;
        seed14 = data.seed;
        try { initialize14(); } finally { seed14 = null; }
        render();
        return;
      }
      const database = data.schema === 'rp-backup-15' ? data.db : data;
      if (data.calendar) database.calendar17 = data.calendar;
      const files = [];
      if (data.schema === 'rp-backup-15' && !Array.isArray(data.files)) throw Error('Die Dateiliste fehlt.');
      for (const file of data.files || []) {
        if (!RefProSync.validKey(file.key)) throw Error('Ungültiger Schlüssel in der Dateiliste.');
        if (file.blob && !/^data:[^,]*;base64,/i.test(file.blob)) throw Error('Ungültige Dateidaten.');
        if (!file.blob && !RefProData.safeTree(file.value)) throw Error('Ungültige Dokumentendaten.');
        files.push([file.key, file.blob ? await (await fetch(file.blob)).blob() : file.value]);
      }
      if (!confirm('Die Sicherung mit ' + (database?.games?.length ?? 0) + ' Spielen und ' + files.length +
          ' Dateien zu den vorhandenen Daten hinzufügen?')) return;
      await takeover(database, files, true);
    } catch (error) { alert('Import fehlgeschlagen. ' + error.message); }
    finally { input.value = ''; }
  }

  function backupReview() {
    const list = db.backupAlternatives17 ?? [];
    const label = path => path.join(' / ');
    show('<h2>Abweichungen aus Datensicherungen</h2><p>RefPro hat die vorhandenen Einträge beibehalten. Hier kannst du einen importierten Stand übernehmen.</p>' +
      list.map((batch, index) => '<section class="card"><b>' + esc(new Date(batch.time).toLocaleString('de-DE', {timeZone: 'Europe/Berlin'})) + '</b>' +
        batch.data.map((item, row) => '<p>' + esc(label(item.field)) + ' <button class="secondary" onclick="RP17.useBackupItem(' +
          index + ',' + row + ')">Importierten Stand übernehmen</button></p>').join('') +
        batch.files.map(({key, alternate}) => '<p>' + esc(key) + ' <button class="secondary" onclick="RP17.exportFile(' +
          htmlQuote(alternate) + ')">Importierte Datei speichern</button></p>').join('') + '</section>').join('') +
      '<button class="secondary" onclick="closeModal()">Schließen</button>');
  }

  function useBackupItem(batchIndex, index) {
    const batch = db.backupAlternatives17?.[batchIndex];
    const item = batch?.data[index];
    if (!item || !confirm('Den vorhandenen Eintrag durch den Stand aus der Sicherung ersetzen?')) return;
    const path = item.field.slice();
    const field = path.pop();
    const parent = path.reduce((object, part) => object?.[part], db);
    if (!parent || !RefProData.safeTree(Object.fromEntries([[field, true]]))) return alert('Der ursprüngliche Eintrag ist nicht mehr verfügbar.');
    if (Array.isArray(parent)) {
      const offset = parent.findIndex(row => mergeKey(path.at(-1), row) === field);
      if (offset >= 0) parent[offset] = item.value;
      else parent.push(item.value);
    } else parent[field] = item.value;
    batch.data.splice(index, 1);
    if (!batch.data.length && !batch.files.length) db.backupAlternatives17.splice(batchIndex, 1);
    if (save()) { closeModal(); render(); }
  }

  async function exportFile(key) {
    const value = await RefProSync.file(uid, 'readonly', key);
    if (value instanceof Blob) download('RefPro-Datei.' + (value.type.split('/')[1] || 'bin'), value, value.type);
    else if (value !== undefined) download('RefPro-Datei.json', JSON.stringify(value));
  }

  function install(data) {
    if (!validateContent15(data) || !RefProClubs.validate(data)) throw Error('Ungültige zentrale Inhalte.');
    data = RefProClubs.withDefaults(RefProFees.withDefaults(data));
    if (venueRows.length) data = {...data,venues:RefProArenas.merge(data.venues,venueRows)};
    if (RefProData.equal(data, central15)) {
      if (active() && feeReviewAccount !== uid) {
        feeReviewAccount = uid;
        if (refreshFees15() && viewReady()) render();
      }
      return;
    }
    for (const name of Object.keys(tariffs)) delete tariffs[name];
    for (const name of contentFiles) if (!Array.isArray(data[name])) throw Error('Ungültige zentrale Inhalte.');
    installContent15(data);
    localStorage.setItem('rp-public-content-17', JSON.stringify(data));
    if (unlocked) {
      feeReviewAccount = uid;
      refreshFees15();
      applyResults15();
      if (viewReady()) render();
    }
  }

  let baseCentral, venueRows = [], nextVenueRead = 0, feeReviewAccount;

  async function refreshContent(manual = false) {
    if (!unlocked) return;
    if (contentTask) {
      if (!manual) return contentTask;
      await contentTask;
      return refreshContent(true);
    }
    contentTask = (async () => {
      try {
        let central;
        if (active()) {
          try { central = (await RefProAuth.request('rp17_get_content'))?.value; }
          catch (error) { if (manual) throw error; }
        }
        if (!central && (!central15 || !active() || manual)) {
          const response = await fetch('./data/content.json', {cache: 'no-store'});
          if (!response.ok) throw Error('Inhalte sind derzeit nicht erreichbar.');
          central = await response.json();
        }
        if (central) baseCentral = central;
        central ??= baseCentral ?? central15;
        if (central && (viewReady() || manual)) {
          if (active() && (manual || Date.now() >= nextVenueRead)) {
            nextVenueRead = Date.now() + 10 * 60_000;
            try {
              const {rows} = await RefProAuth.service('venues');
              if (Array.isArray(rows)) venueRows = rows;
            } catch {}
          }
          install(central);
          localStorage.setItem('rp-content-sync15', new Date().toLocaleString('de-DE', {timeZone: 'Europe/Berlin'}));
        }
        if (manual) alert('Zentrale Inhalte aktualisiert.');
      } catch (error) {
        if (manual) alert(RefProAuth.checked(error));
      }
    })().finally(() => { contentTask = null; });
    return contentTask;
  }

  async function boot() {
    central15 = null;
    for (const name of Object.keys(tariffs)) delete tariffs[name];
    try {
      const value = JSON.parse(localStorage.getItem('rp-public-content-17'));
      if (value?.schema) install(value);
    } catch {}
    parseLink();
    if (location.hash === '#profil') {
      tab = 'Profil';
      const url = new URL(location.href);
      url.hash = '';
      history.replaceState(null,'',url.href);
    }
    await stripOldSecrets();
    legacy = await legacyAvailable().catch(() => localDataExists());
    login = await RefProAuth.session().catch(() => null);
    uid = login?.user?.id ?? '';
    recovery = Boolean(uid && sessionStorage.getItem(recoveryKey));
    render();
    if (uid && !authLink && !recovery) {
      engine = RefProSync.create({uid, empty: emptySnapshot, readDb: () => accountDb(), writeDb: placeDb, canApply: canSync,
        status: showSync, profileChanged, filesChanged: refreshFileStatuses});
      await engine.recover().catch(error => showSync('error', error.message));
      if (localStorage.getItem(scope() + ':active') === '1') {
        unlocked = true;
        lastSaved = accountDb();
        db = structuredClone(lastSaved);
        season = db.ui17?.viewSeason || db.profile.season;
      }
      render();
      engine.run();
    } else if (!authLink && !recovery && !inviteCode && legacy) {
      unlocked = true;
      render();
    }
    openedApp = true;
    if (unlocked) refreshContent();
    checkPasskeys();
    RefProAuth.client.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT' && uid && !recovery && !loggingOut) setTimeout(restartApp, 0);
      if (session?.user?.id && uid && session.user.id !== uid) setTimeout(restartApp, 0);
    });
    let timeline = '';
    const resume = () => {
      if (document.hidden || authLink || recovery) return;
      engine?.run();
      if (viewReady()) {
        if (['Home','Spiele'].includes(tab)) {
          const value = JSON.stringify([tab,...games().map(game => [game.id,state12(game)])]);
          if (timeline && timeline !== value) {
            const search = $('#search')?.value;
            if (document.activeElement?.id !== 'search') {
              render();
              if (search && $('#search')) { $('#search').value = search; filterGames(); }
              timeline = value;
            }
          } else timeline = value;
        }
        refreshContent();
        if (active()) RP17Features.background();
      }
      if (active()) RP17History.resume();
    };
    addEventListener('online', () => {
      if (!document.hidden && canSync()) engine?.run(undefined,true);
      resume();
    });
    addEventListener('pageshow', resume);
    addEventListener('offline', () => { if (uid) showSync('offline', 'Offline · Änderungen bleiben auf diesem Gerät.'); });
    addEventListener('storage', event => {
      if (active() && event.key === scope() && viewReady()) {
        lastSaved = accountDb();
        db = structuredClone(lastSaved);
        render();
      }
    });
    document.addEventListener('visibilitychange', resume);
    document.addEventListener('input', event => {
      const profileForm = event.target.closest('#rp17-profile-form');
      if (profileForm && !event.target.matches('[name], [data-profile-field] textarea')) return;
      if (profileForm) profileForm.dataset.dirty = 'true';
      if (profileForm || unlocked && event.target.closest('#main form')) dirty = true;
    });
    document.addEventListener('invalid', event => {
      const row = event.target.closest('#rp17-profile-form [data-settings-group]');
      if (row) row.open = true;
    }, true);
    document.addEventListener('submit', event => {
      if (event.target.closest('#main form') && !event.target.matches('#rp17-profile-form')) {
        dirty = Boolean($('#rp17-profile-form[data-dirty=true]'));
        engine?.schedule();
      }
    }, true);
    $('#modal').addEventListener('close', () => {
      engine?.schedule();
      if (active() && viewReady()) RP17Features.syncOfficial();
    });
    setInterval(resume, 60_000);
    setTimeout(resume, 3500);
    RP17Beta.start();
    addEventListener('hashchange', () => {
      const url = new URL(location.href);
      if (!readInvitation(url, new URLSearchParams(url.hash.slice(1)))) return;
      if (uid || authLink || recovery) { inviteCode = ''; return; }
      const allowed = RP17Beta.registration()==='invite';
      authMode = inviteCode && allowed ? 'signup' : 'login';
      if (inviteCode && !allowed) authMessage = 'Die Registrierung mit Einladung ist derzeit geschlossen.';
      unlocked = false;
      render();
    });
  }

  render = draw;
  save = saveLocal;
  const oldGo = go;
  const mayNavigate = () => !dirty || confirm('Ungespeicherte Eingaben verwerfen?');
  go = target => { if (target==='Coaching' && !RP17Beta.has('coaching') || !mayNavigate()) return; dirty = false; oldGo(target); engine?.schedule(); };
  pdfDB = () => RefProSync.open(uid);
  pdfAction = async (mode, key, value) => {
    const result = await RefProSync.file(uid, mode, key, value);
    if (mode === 'readwrite') { engine?.schedule(); refreshFileStatuses(); }
    return result;
  };
  allFiles15 = () => RefProSync.listFiles(uid);
  restore15 = restoreBackup;
  sync15 = refreshContent;

  return {
    active, boot, mayNavigate, authSubmit, openAuth, registrationLoaded, useLocal, verifyLink, cancelLink, changePassword, accountAction, checkAccount, signOut,
    passkeyLogin, registerPasskey, calendarLink, saveCalendar, sensitiveField, editSensitive, removeCalendarLink, readSensitive, profileSettings, saveProfile, storeProfile, viewReady, canUpdate, canAssign, fileStatus, refreshFileStatuses, importLocal, review, resolve, backupReview, useBackupItem, exportFile, removeFiles, savePrivateFiles,
    queueSync: () => engine?.schedule(), syncNow: () => engine?.run(undefined, true), showSync, get nowActive() { return unlocked; }, get uid() { return uid; }
  };
})();
