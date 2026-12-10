globalThis.RP17Beta = (() => {
  const build = '0.17-beta.2';
  const categories = {error:'Fehler melden',idea:'Verbesserung vorschlagen',club:'Fehlender Verein',venue:'Fehlende Eishalle',
    result:'Falsches Spielergebnis',game:'Falsche Spieldaten',sync:'Synchronisationsproblem',other:'Sonstiges'};
  const states = {new:'Neu',review:'In Prüfung',working:'In Bearbeitung',fixed:'Behoben',closed:'Geschlossen'};
  const permissionNames = {coaching:'Coaching',statistics:'Erweiterte Statistik',excelImport:'Excel-Import',beta:'Beta-Funktionen',
    extendedRequests:'Erweiterte Datenabrufe',diagnostics:'Diagnose'};
  const legalLabels = {imprint:'Impressum',privacy:'Datenschutz',beta:'Beta-Nutzungshinweise',contact:'Kontakt'};
  let publicInfo = {registration:'closed',legal:{}}, booted = false, currentAccount, lastActivity = 0, lastState, waitingUpdate;
  const has = key => currentAccount?.permissions?.[key] !== false;
  const enabled = () => currentAccount?.betaSchema === 1;
  const registration = () => publicInfo.registration;
  const profile = account => { currentAccount = account; };

  async function loadPublic() {
    try { publicInfo = await RefProAuth.request('rp17_beta_public') || publicInfo; }
    catch { /* The existing deployment can still sign in while the beta migration is pending. */ }
    if (!RP17.uid && document.querySelector('#rp17-auth-form') && !document.querySelector('#rp17-auth-form input:focus')) render();
  }

  function legal() {
    const sections = Object.entries(legalLabels).filter(([key])=>publicInfo.legal?.[key]);
    if (!sections.length) return;
    show('<h2>Informationen zu RefPro</h2>' + sections.map(([key,label])=>'<h3>' + label +
      '</h3><div class="rp17-legal-text">' + esc(publicInfo.legal[key]) + '</div>').join('') +
      '<button class="secondary" onclick="closeModal()">Schließen</button>');
  }

  function legalLink() {
    return Object.values(publicInfo.legal || {}).some(Boolean) ? '<button class="secondary" type="button" onclick="RP17Beta.legal()">Impressum und Datenschutz</button>' : '';
  }

  function activity(state) {
    if (!enabled() || !RP17.active() || !navigator.onLine || !['ok','offline','error','conflict'].includes(state)) return;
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

  function updateNotice() {
    return waitingUpdate ? '<p class="card" role="status">Eine neue Version von RefPro ist verfügbar. ' +
      '<button type="button" class="secondary" onclick="RP17Beta.applyUpdate()">Jetzt aktualisieren</button></p>' : '';
  }

  function applyUpdate() {
    if (!RP17.viewReady() && RP17.nowActive || document.querySelector('#rp17-auth-form input:focus')) {
      alert('Bitte speichere oder schließe zuerst deine Eingaben.');
      return;
    }
    const worker = waitingUpdate;
    if (!worker) return;
    const reload = () => location.reload();
    navigator.serviceWorker.addEventListener('controllerchange',reload,{once:true});
    worker.postMessage('SKIP_WAITING');
  }

  async function start() {
    if (booted) return;
    booted = true;
    loadPublic();
    if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
    try {
      const registration = await navigator.serviceWorker.register('./sw.js', {updateViaCache:'none'});
      const inspect = () => {
        if (registration.waiting && navigator.serviceWorker.controller) {
          waitingUpdate = registration.waiting;
          if (RP17.viewReady() || !document.querySelector('#rp17-auth-form input:focus')) {
            if (!document.querySelector('[data-update-note]')) {
              document.querySelector('#main')?.insertAdjacentHTML('beforebegin','<div data-update-note>' + updateNotice() + '</div>');
            }
          }
        }
      };
      registration.addEventListener('updatefound',()=>registration.installing?.addEventListener('statechange',inspect));
      document.addEventListener('visibilitychange',()=>{
        if (!document.hidden) registration.update().catch(()=>{});
      });
      addEventListener('pageshow',event=>{
        if (event.persisted) registration.update().catch(()=>{});
      });
      inspect();
    } catch { /* The app remains usable when service workers are disabled. */ }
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
    feedback,sendFeedback,feedbackList,deletion,start,panel,applyUpdate};
})();
