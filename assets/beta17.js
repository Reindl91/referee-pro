globalThis.RP17Beta = (() => {
  const build = '0.18.1-beta.1';
  const categories = {error:'Fehler melden',idea:'Verbesserung vorschlagen',club:'Fehlender Verein',venue:'Fehlende Eishalle',
    result:'Falsches Spielergebnis',game:'Falsche Spieldaten',sync:'Synchronisationsproblem',other:'Sonstiges'};
  const states = {new:'Neu',review:'In Prüfung',working:'In Bearbeitung',fixed:'Behoben',closed:'Geschlossen'};
  const permissionNames = {coaching:'Coaching',statistics:'Erweiterte Statistik',excelImport:'Excel-Import',beta:'Beta-Funktionen',
    extendedRequests:'Erweiterte Datenabrufe',diagnostics:'Diagnose'};
  const legalLabels = {imprint:'Impressum',privacy:'Datenschutz',beta:'Beta-Nutzungshinweise',contact:'Kontakt'};
  let publicInfo = {registration:'closed',legal:{}}, booted = false, currentAccount, lastActivity = 0, lastState;
  const has = key => currentAccount?.permissions?.[key] !== false;
  const enabled = () => currentAccount?.betaSchema === 1;
  const registration = () => publicInfo.registration;
  const profile = account => { currentAccount = account; };

  async function loadPublic() {
    try { publicInfo = await RefProAuth.request('rp17_beta_public') || publicInfo; }
    catch { /* The existing deployment can still sign in while the beta migration is pending. */ }
    RP17.registrationLoaded();
  }

  function legal() {
    const sections = Object.entries(legalLabels).filter(([key])=>publicInfo.legal?.[key]);
    show('<h2>Informationen zu RefPro</h2><p>Interne Nutzungsstatistik – aktive Administratoren sehen je Konto die Anzahl angemeldeter App-Aufrufe und den letzten Aufruf für 14 Kalendertage. Dabei werden keine Spiel-, Finanz- oder Coachingdaten erfasst.</p>' +
      (!publicInfo.legal?.privacy?.trim() ? '<p>Die Datenschutzerklärung ist derzeit nicht abrufbar.</p>' : '') + sections.map(([key,label])=>'<h3>' + label +
      '</h3><div class="rp17-legal-text">' + esc(publicInfo.legal[key]) + '</div>').join('') +
      '<button class="secondary" onclick="closeModal()">Schließen</button>');
  }

  function legalLink() {
    return '<button class="secondary" type="button" onclick="RP17Beta.legal()">Impressum und Datenschutz</button>';
  }

  const recorded = new Set();
  function recordOpen() {
    const uid = currentAccount?.id;
    if (!uid || recorded.has(uid) || !enabled() || !RP17.active() || document.visibilityState!=='visible' || !navigator.onLine) return;
    recorded.add(uid);
    RefProAuth.request('rp181_open',{p_event:crypto.randomUUID()}).catch(()=>{});
  }
  document.addEventListener('visibilitychange',recordOpen);
  function activity(state) {
    if (!enabled() || !RP17.active() || !navigator.onLine || !['ok','offline','error','conflict'].includes(state)) return;
    recordOpen();
    const now = Date.now();
    if (now-lastActivity<60_000 || state===lastState && now-lastActivity<15*60_000) return;
    lastState = state;
    lastActivity = now;
    RefProAuth.request('rp17_beta_activity',{p_version:build,p_state:state}).catch(()=>{});
  }

  function diagnostic() {
    const ua = navigator.userAgent;
    const platform = /iPhone|iPad|iPod/.test(ua) ? 'iOS/iPadOS' : /Android/.test(ua) ? 'Android' :
      /Windows/.test(ua) ? 'Windows' : /Macintosh/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'Unbekannt';
    const browser = /Edg|EdgiOS/.test(ua) ? 'Edge' : /Chrome|CriOS/.test(ua) ? 'Chrome' :
      /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Safari/.test(ua) ? 'Safari' : 'Unbekannt';
    return {version:build,platform,browser,time:new Date().toISOString(),area:['Home','Spiele','Finanzen','Statistik','Coaching','Regelwerk','Profil'].includes(tab) ? tab : 'App'};
  }

  function feedback() {
    if (!enabled()) return;
    const info = diagnostic();
    show('<h2>Rückmeldung an RefPro</h2><form onsubmit="RP17Beta.sendFeedback(event)"><label>Kategorie<select name="category">' +
      Object.entries(categories).map(([key,title])=>'<option value="' + key + '">' + title + '</option>').join('') +
      '</select></label><label>Beschreibung<textarea name="message" minlength="5" maxlength="3000" required></textarea></label>' +
      '<label>Screenshot (optional, PNG oder JPEG, bis 220 KB)<input type="file" name="screenshot" accept="image/png,image/jpeg"></label>' +
      '<label class="rp17-check"><input type="checkbox" name="diagnostic"> Diese technischen Angaben mitsenden</label>' +
      '<p class="muted" data-diagnostic="' + esc(JSON.stringify(info)) + '">' + esc(Object.values(info).join(' · ')) +
      '</p><p class="muted">Die Administration sieht deine Nachricht und einen von dir ausgewählten Screenshot. Prüfe ihn vor dem Senden auf persönliche Daten.</p>' +
      '<div class="row"><button>Senden</button><button type="button" class="secondary" onclick="RP17Dialog.dismiss()">Abbrechen</button></div>' +
      '<p role="status" data-feedback-message></p></form>');
  }

  async function sendFeedback(event) {
    event.preventDefault();
    const form = event.currentTarget, values = new FormData(form), status = form.querySelector('[data-feedback-message]');
    const button = form.querySelector('button');
    try {
      button.disabled = true;
      const file = form.elements.screenshot.files[0];
      if (file && (!['image/png','image/jpeg'].includes(file.type) || file.size > 220_000)) {
        throw Error('Bitte wähle einen PNG- oder JPEG-Screenshot bis 220 KB.');
      }
      const screenshot = file ? await b64File15(file) : null;
      await RefProAuth.request('rp17_beta_feedback_send',{
        p_category:values.get('category'),p_message:String(values.get('message')).trim(),p_screenshot:screenshot,
        p_diagnostic:values.has('diagnostic') ? JSON.parse(form.querySelector('[data-diagnostic]').dataset.diagnostic) : {}
      });
      show('<h2>Rückmeldung gesendet</h2><p>Den Bearbeitungsstand siehst du unter „Meine Rückmeldungen“.</p>' +
        '<button onclick="closeModal()">Schließen</button>');
    } catch (error) {
      status.textContent = error instanceof Error && !error.code ? error.message : RefProAuth.checked(error);
    } finally { button.disabled = false; }
  }

  async function feedbackList() {
    try {
      const rows = await RefProAuth.request('rp17_beta_feedback_list',{p_admin:false});
      show('<h2>Meine Rückmeldungen</h2>' + (rows.length ? rows.map(row=>'<section class="card"><h3>' +
        esc(categories[row.category] || row.category) + '</h3><p>' + esc(states[row.state] || row.state) + '</p><p>' +
        esc(row.message) + '</p>' + (row.reply ? '<p><strong>Antwort</strong> ' + esc(row.reply) + '</p>' : '') + '</section>').join('') :
        '<p>Du hast noch keine Rückmeldungen gesendet.</p>') + '<button onclick="closeModal()">Schließen</button>');
    } catch (error) { alert(RefProAuth.checked(error)); }
  }

  async function deletion() {
    if (!confirm('Kontolöschung bei der Administration beantragen? Exportiere bei Bedarf vorher deine Daten unter Datensicherung.')) return;
    try {
      await RefProAuth.request('rp17_beta_deletion');
      show('<h2>Löschung beantragt</h2><p>Die Administration hat deinen Antrag erhalten. Die Löschung wird geprüft und bestätigt.</p>' +
        '<button onclick="closeModal()">Schließen</button>');
    } catch (error) { alert(RefProAuth.checked(error)); }
  }

  const checkInterval = 30_000;
  let registrationTask, workerRegistration, candidate, readingWorker, readingTask, lastCheck = -Infinity;
  let checkTask, scheduledCheck, deferredVersion, activation, manualMessage = '';

  function versionParts(value) {
    const match = typeof value === 'string' && /^(\d+)\.(\d+)\.(\d+)(?:-(beta|rc)\.(\d+))?$/.exec(value);
    return match && [+match[1],+match[2],+match[3],match[4] === 'beta' ? 0 : match[4] === 'rc' ? 1 : 2,+(match[5] || 0)];
  }
  function isNewer(value) {
    const installed = versionParts(build), available = versionParts(value);
    if (!available) return false;
    const firstDifference = available.findIndex((part,index)=>part !== installed[index]);
    return firstDifference !== -1 && available[firstDifference] > installed[firstDifference];
  }

  function identify(worker) {
    return new Promise(resolve => {
      const channel = new MessageChannel();
      const finish = value => {
        clearTimeout(timeout);
        channel.port1.close();
        resolve(value);
      };
      const timeout = setTimeout(() => finish(null),2500);
      channel.port1.onmessage = event => finish(versionParts(event.data) ? event.data : null);
      try { worker.postMessage('REFPRO_BUILD',[channel.port2]); }
      catch { finish(null); }
    });
  }

  function updateControls(showLater) {
    return '<p>Installiert <strong>' + esc(build) + '</strong> · Verfügbar <strong>' + esc(candidate.version) + '</strong></p>' +
      '<div class="row"><button type="button" onclick="RP17Beta.applyUpdate()"' + (activation ? ' disabled' : '') + '>' +
      (activation ? 'Wird aktualisiert …' : 'Jetzt aktualisieren') + '</button>' +
      (showLater ? '<button type="button" class="secondary" onclick="RP17Beta.deferUpdate()"' +
        (activation ? ' disabled' : '') + '>Später</button>' : '') + '</div>';
  }

  function renderUpdate() {
    const previous = $('[data-update-note]');
    const show = candidate && deferredVersion !== candidate.version && RP17.nowActive && tab === 'Home';
    if (!show) previous?.remove();
    else {
      const state = candidate.version + '|' + Boolean(activation);
      if (previous?.dataset.updateState !== state) {
        previous?.remove();
        $('#main').insertAdjacentHTML('afterbegin','<section class="card rp18-update" data-update-note data-update-state="' +
          esc(state) + '" aria-label="RefPro-Update"><h2>Eine neue Version von RefPro ist verfügbar</h2>' + updateControls(true) + '</section>');
      }
    }
    const manual = $('[data-update-manual]');
    if (manual) {
      const content = candidate && deferredVersion !== candidate.version ? updateControls(false) : esc(manualMessage);
      if (manual.innerHTML !== content) manual.innerHTML = content;
    }
  }

  async function inspectUpdate() {
    const controller = navigator.serviceWorker.controller;
    const worker = workerRegistration?.waiting || controller;
    if (!controller || !worker) return;
    if (candidate?.worker === worker) return candidate;
    if (readingWorker === worker) return readingTask;
    readingWorker = worker;
    readingTask = identify(worker).then(version => {
      if (worker !== (workerRegistration?.waiting || navigator.serviceWorker.controller)) return;
      candidate = isNewer(version) ? {worker,version} : null;
      if (candidate) manualMessage = '';
      renderUpdate();
      return candidate;
    }).finally(() => {
      if (readingWorker === worker) {
        readingWorker = null;
        readingTask = null;
      }
    });
    return readingTask;
  }

  function deferUpdate() {
    deferredVersion = candidate?.version;
    manualMessage = '';
    renderUpdate();
  }

  async function controllerChanged() {
    const requested = activation;
    if (requested) {
      clearTimeout(requested.timeout);
      activation = null;
    }
    const current = await inspectUpdate();
    if (requested && current?.version === requested.version &&
        current.worker === navigator.serviceWorker.controller && RP17.canUpdate()) location.reload();
    else renderUpdate();
  }

  function applyUpdate() {
    if (!candidate || activation) return;
    if (!RP17.canUpdate()) {
      alert('Bitte speichere oder schließe zuerst deine Eingaben.');
      return;
    }
    const {worker,version} = candidate;
    if (worker === navigator.serviceWorker.controller) {
      location.reload();
      return;
    }
    activation = {version,timeout:setTimeout(() => {
      activation = null;
      inspectUpdate();
      renderUpdate();
    },15_000)};
    renderUpdate();
    try { worker.postMessage('SKIP_WAITING'); }
    catch {
      clearTimeout(activation.timeout);
      activation = null;
      inspectUpdate();
      renderUpdate();
    }
  }

  function registerWorker() {
    return registrationTask ??= (async () => {
      if (!('serviceWorker' in navigator) || !window.isSecureContext) return null;
      workerRegistration = await navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'});
      function watchInstallation() {
        const worker = workerRegistration.installing;
        if (!worker) return;
        function stateChanged() {
          if (worker.state !== 'installed' && worker.state !== 'redundant') return;
          worker.removeEventListener('statechange',stateChanged);
          inspectUpdate().then(update => {
            if (!update && manualMessage === 'Die neue Version wird geprüft …') {
              manualMessage = worker.state === 'redundant' ? 'Die Aktualisierung konnte nicht geladen werden.' :
                'Die installierte Version ist aktuell.';
              renderUpdate();
            }
          });
        }
        worker.addEventListener('statechange',stateChanged);
        stateChanged();
      }
      workerRegistration.addEventListener('updatefound',watchInstallation);
      navigator.serviceWorker.addEventListener('controllerchange',controllerChanged);
      watchInstallation();
      return workerRegistration;
    })().catch(() => {
      registrationTask = null;
      return null;
    });
  }

  function checkUpdate(manual = false) {
    if (manual) {
      deferredVersion = null;
      manualMessage = 'Suche nach Aktualisierungen …';
      renderUpdate();
    }
    if (checkTask) return checkTask;
    const remaining = checkInterval - (Date.now() - lastCheck);
    if (!manual && remaining > 0) {
      scheduledCheck ??= setTimeout(() => {
        scheduledCheck = null;
        if (!document.hidden && navigator.onLine) checkUpdate();
      },remaining);
      return;
    }
    clearTimeout(scheduledCheck);
    scheduledCheck = null;
    checkTask = (async () => {
      const registration = await registerWorker();
      const ready = registration && await inspectUpdate();
      if (ready) return;
      if (!registration || !navigator.onLine) {
        manualMessage = 'Die Aktualisierung ist gerade nicht verfügbar. Prüfe deine Internetverbindung.';
        return;
      }
      try {
        lastCheck = Date.now();
        if (!registration.installing && !registration.waiting) await registration.update();
        if (await inspectUpdate()) return;
        manualMessage = registration.installing || registration.waiting ?
          'Die neue Version wird geprüft …' : 'Die installierte Version ist aktuell.';
      } catch {
        manualMessage = 'Die Suche ist gerade nicht möglich. Versuche es gleich noch einmal.';
      }
    })().finally(() => {
      checkTask = null;
      renderUpdate();
    });
    return checkTask;
  }

  function start() {
    if (booted) return;
    booted = true;
    loadPublic();
    if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
    const resume = () => { if (!document.hidden && navigator.onLine) checkUpdate(); };
    document.addEventListener('visibilitychange',resume);
    addEventListener('pageshow', event => { if (event.persisted) resume(); });
    addEventListener('online',resume);
    checkUpdate();
  }

  function panel() {
    return '<section class="card"><h2>Datenschutz und Hilfe</h2><p>RefPro ' + build + '</p>' +
      (enabled() && currentAccount.permissions?.diagnostics ? '<details><summary>Eigene Diagnose</summary><p>' +
        esc([currentAccount.role==='admin'?'Administration':currentAccount.role==='beta'?'Beta-Test':'Standardkonto',
          navigator.onLine?'Online':'Offline',lastState ? 'Letzter gemeldeter Abgleich: ' + ({ok:'erfolgreich',error:'Fehler',offline:'offline',conflict:'Konflikt'}[lastState]) : 'Abgleichstatus noch nicht gemeldet'].join(' · ')) +
        '</p></details>' : '') + '<div class="row">' +
      legalLink() + (enabled() ? '<button class="secondary" onclick="RP17Beta.feedback()">Rückmeldung senden</button>' +
        '<button class="secondary" onclick="RP17Beta.feedbackList()">Meine Rückmeldungen</button>' +
        (currentAccount.role === 'admin' ? '' : '<button class="secondary" onclick="RP17Beta.deletion()">Kontolöschung beantragen</button>') : '') +
      '</div></section>';
  }

  return {build,categories,states,permissionNames,legalLabels,has,profile,registration,legal,legalLink,activity,
    feedback,sendFeedback,feedbackList,deletion,start,panel,applyUpdate,deferUpdate,checkUpdate,renderUpdate};
})();
