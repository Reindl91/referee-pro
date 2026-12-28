globalThis.RP17BetaAdmin = (() => {
  const request = RefProAuth.request;
  const $ = id=>document.getElementById(id);
  const esc = value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const roles = {admin:'Administrator',beta:'Beta-Tester',referee:'Standardbenutzer'};
  const statuses = {pending:'Wartet auf Freischaltung',active:'Freigeschaltet',blocked:'Gesperrt'};
  const categories = {error:'Fehler',idea:'Vorschlag',club:'Verein',venue:'Eishalle',result:'Spielergebnis',game:'Spieldaten',sync:'Synchronisation',other:'Sonstiges'};
  const states = {new:'Neu',review:'In Prüfung',working:'In Bearbeitung',fixed:'Behoben',closed:'Geschlossen'};
  const releaseSite = globalThis.RefProConfig?.releaseSite === true;
  const modes = {closed:'Geschlossen',invite:'Nur mit Einladung'};
  const liveModes = {...modes,manual:'Selbstständige Registrierung mit Administratorfreigabe'};
  const permissions = {coaching:'Meine Coachingberichte',statistics:'Erweiterte Statistik',excelImport:'Excel-Import',beta:'Beta-Funktionen',
    extendedRequests:'Erweiterte Abrufe',diagnostics:'Diagnose'};
  const policies = {
    referee:{limit:2,interval:180},beta:{limit:6,interval:90},admin:{limit:12,interval:30}
  };
  const date = value=>value ? new Date(value).toLocaleString('de-DE',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Berlin'}) : 'Nicht verfügbar';
  const display = value=>value == null ? 'Nicht verfügbar' : value;
  const errorText = error=>RefProAuth.checked(error);
  let profile, refreshUsers, currentUser, betaAvailable, dirty=false, outsideDown=false, registrationBusy=false;
  const option = (choices,current) => Object.entries(choices).map(([v,label])=>'<option value="' + v + '"' +
    (current===v?' selected':'')+'>'+label+'</option>').join('');
  const number = value=>value==='' ? null : Number(value);

  function open(html) {
    const dialog = $('beta-dialog');
    dirty=false;
    dialog.innerHTML = html;
    if (!dialog.open) dialog.showModal();
  }
  function close(force=false) {
    if (force || !dirty || confirm('Ungespeicherte Eingaben verwerfen?')) $('beta-dialog').close();
  }
  const dialog=$('beta-dialog');
  if (dialog) {
    const outside=event=>{
      const {left,right,top,bottom}=dialog.getBoundingClientRect();
      return event.target===dialog && (event.clientX<left||event.clientX>right||event.clientY<top||event.clientY>bottom);
    };
    dialog.addEventListener('pointerdown',event=>{outsideDown=outside(event);});
    dialog.addEventListener('click',event=>{if(outsideDown && outside(event)) close(); outsideDown=false;});
    dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
    dialog.addEventListener('input',()=>{dirty=true;});
  }

  function account(user) {
    currentUser = user;
    const restricted = user.protected === true || user.id===profile?.id;
    const used = manualUse(user.id);
    const details = items=>'<dl class="fields account-facts">' +
      items.map(([label,value])=>'<div><dt>'+label+'</dt><dd>'+esc(display(value))+'</dd></div>').join('')+'</dl>';
    open('<header class="account-dialog-header"><h2 id="beta-dialog-title">' + esc(user.display_name || user.email || 'Benutzerkonto') +
      '</h2><button type="button" class="secondary" onclick="RP17BetaAdmin.close()">Schließen</button></header>' +
      '<h3>Konto</h3>' + details(
      [['E-Mail',user.email],['Registriert',date(user.created_at)],['Letzte Anmeldung',date(user.last_sign_in_at)],
        ['Letzte App-Aktivität',date(user.last_active)],['Rolle',roles[user.role]],['Status',statuses[user.status]],
        ...(user.deletion_requested ? [['Löschung beantragt',date(user.deletion_requested)]] : [])
      ]) + '<details><summary>Nutzung und Synchronisation</summary>' + details([
        ['Spiele',display(user.games)],['Privater Speicher',user.bytes==null ? 'Nicht verfügbar' : (user.bytes/1048576).toFixed(2)+' MiB'],
        ['Manuelle DEB-Abrufe heute',used],['App-Version',display(user.last_version)],['Letzter Synchronisationsstatus',
          {ok:'Erfolgreich',error:'Fehler',conflict:'Konflikt',offline:'Offline'}[user.sync_state] || 'Nicht verfügbar']
      ]) + '</details>' +
      (betaAvailable && !restricted && !user.deletion_requested ? '<details><summary>Rolle, Freigabe und Berechtigungen</summary><form id="beta-user-form" onsubmit="RP17BetaAdmin.saveAccount(event)">' +
        '<div class="fields"><label>Rolle<select name="role">' + option(roles,user.role) + '</select></label>' +
        '<label>Status<select name="status">' + option(statuses,user.status) + '</select></label>' +
        '<label>Manuelle Abrufe pro UTC-Tag<input type="number" name="limit" min="0" max="30" value="' + esc(user.manual_limit) +
        '" placeholder="Rollenstandard"></label><label>Mindestabstand (Sekunden)<input type="number" name="interval" min="30" max="3600" value="' +
        esc(user.manual_interval) + '" placeholder="Rollenstandard"></label></div><div class="fields">' +
        Object.entries(permissions).map(([key,title])=>'<label class="beta-permission">' + title +
          '<select name="' + key + '">' + option({'':'Rollenstandard',true:'Erlaubt',false:'Gesperrt'},
            typeof user.permissions?.[key]==='boolean'?String(user.permissions[key]):'') + '</select></label>').join('') +
        '</div><button>Änderungen speichern</button></form></details><button type="button" class="secondary" onclick="RP17BetaAdmin.deletion()">Kontolöschung vormerken</button>' : '') +
      (user.deletion_requested && deletionReady ? '<button class="danger" onclick="RP17BetaAdmin.finalizeDeletion()">Konto und private Dateien endgültig löschen</button>' : '') +
      (betaAvailable && !user.deletion_requested ? '<form onsubmit="RP17BetaAdmin.saveStorage(event)"><label>Privater Speicher in MiB' +
        '<input type="number" name="mib" min="0" max="100" value="' + esc(user.storage_mib) +
        '" placeholder="Standard 25"></label><button>Speicherlimit speichern</button></form>' : '') +
      '<p id="beta-dialog-message" role="status"></p>');
  }

  let accountUsage, deletionReady;
  function manualUse(id) {
    return accountUsage?.manualAccounts ? String(accountUsage.manualAccounts[id] || 0) : 'Nicht verfügbar';
  }

  async function saveAccount(event) {
    event.preventDefault();
    const form = event.target, fields = new FormData(form), user = currentUser;
    if (!confirm(`${user.display_name || user.email || 'Das Konto'} als ${roles[fields.get('role')]} speichern? Kontostatus: ${statuses[fields.get('status')]}.`)) return;
    try {
      await request('rp17_beta_user',{p_user:user.id,p_role:fields.get('role'),p_status:fields.get('status'),
        p_limit:number(fields.get('limit')),p_interval:number(fields.get('interval')),
        p_permissions:Object.fromEntries(Object.keys(permissions).filter(key=>fields.get(key)!=='').map(key=>[key,fields.get(key)==='true']))});
      close(true);
      await refreshUsers();
      await load();
      $('message').textContent = 'Konto aktualisiert.';
    } catch (error) { $('beta-dialog-message').textContent = errorText(error); }
  }

  async function saveStorage(event) {
    event.preventDefault();
    try {
      await request('rp17_beta_storage_cap',{p_user:currentUser.id,p_mib:number(event.target.elements.mib.value)});
      $('beta-dialog-message').textContent='Speicherlimit gespeichert.';
      await refreshUsers();
    } catch (error) { $('beta-dialog-message').textContent=errorText(error); }
  }

  async function deletion() {
    if (!confirm('Die Löschung dieses Kontos vormerken? Die Ausführung erfolgt nach Prüfung.')) return;
    try { await request('rp17_beta_deletion',{p_user:currentUser.id}); close(true); await refreshUsers(); await load(); }
    catch (error) { $('beta-dialog-message').textContent = errorText(error); }
  }

  async function finalizeDeletion() {
    const message = $('beta-dialog-message');
    const confirmation=prompt('Die Löschung ist endgültig. Gib LÖSCHEN ein, wenn der Antrag geprüft ist.');
    if (confirmation!=='LÖSCHEN') return;
    try {
      const result=await RefProAuth.service('beta/deletion',{account:currentUser.id,confirmation});
      if (!result.done) { message.textContent='Ein Teil wurde gelöscht. Fahre mit der Löschung fort.'; return; }
      close(true);
      await refreshUsers();
      await load();
      $('message').textContent='Konto und private Dateien gelöscht.';
    } catch (error) { message.textContent=error.message; }
  }

  let overview, overviewLoad=0;
  function summary(openInvitationsCount) {
    if (openInvitationsCount !== undefined) overview.openInvitations = openInvitationsCount;
    const {accounts, roles: totals, openInvitations: invitations, feedback, deletions} = overview;
    $('beta-summary').innerHTML = '<dl class="admin-kpis">' +
      [['Registrierte Konten',accounts.total],['Aktive Konten',accounts.active],['Beta-Tester',totals?.beta ?? 0],
        ['Freischaltungen offen',accounts.pending],['Gesperrte Konten',accounts.blocked],['Offene Einladungen',invitations],
        ['Offene Rückmeldungen',feedback],['Löschanträge',deletions]].map(([label,value])=>
        '<div><dt>' + label + '</dt><dd>' + esc(value ?? '–') + '</dd></div>').join('') + '</dl>';
  }

  function openInvitations() {
    const invitations = $('beta-invitations');
    if (invitations.hidden) return;
    if ($('users').hidden) document.querySelector('[data-section="users"]').click();
    invitations.open = true;
    const control = $('beta-invite-form').hidden ? invitations.querySelector('summary') : $('beta-invite-form').elements.email;
    control.focus();
    invitations.scrollIntoView({block:'nearest'});
  }

  async function load() {
    const revision = ++overviewLoad;
    if(releaseSite) $('beta-mode').disabled = true;
    try {
      const result = await request('rp17_beta_overview');
      if(revision!==overviewLoad) return;
      betaAvailable = true;
      $('beta-open').hidden = false;
      overview = result;
      summary();
      const availableModes = releaseSite ? (result.operatorReady ? liveModes : {closed:modes.closed}) : modes;
      $('beta-mode').innerHTML = option(availableModes,result.registration.registration);
      $('beta-max-signups').value = result.dailySignups;
      $('beta-registration-ready').textContent = result.operatorReady ? 'Technische Freigabe bestätigt.' :
        'Registrierung geschlossen. Die technische Freigabe muss vor dem Öffnen geprüft und bestätigt werden.';
      const privacyMissing = result.registration.registration !== 'closed' && !result.registration.legal?.privacy?.trim();
      const privacyWarning = $('beta-invite-privacy');
      privacyWarning.hidden = !privacyMissing;
      if (privacyMissing) $('beta-registration-ready').textContent += ' ' + privacyWarning.textContent;
      Object.entries(result.registration.legal || {}).forEach(([key,value])=>{if ($('beta-legal-'+key)) $('beta-legal-'+key).value=value;});
      for (const [role,policy] of Object.entries(result.manualPolicy || policies)) {
        $('beta-limit-'+role).value = policy.limit;
        $('beta-interval-'+role).value = policy.interval;
      }
      $('beta-audit').innerHTML = result.audit.length ? '<ul>' + result.audit.map(row=>'<li>' + esc(date(row.created_at)) + ' · ' +
        esc({account_changed:'Konto geändert',registration:'Registrierung geändert',invite:'Einladung erstellt',invite_revoked:'Einladung widerrufen',feedback_changed:'Rückmeldung bearbeitet',
          deletion_requested:'Löschantrag',deletion_completed:'Konto gelöscht',status_changed:'Kontostatus geändert',
          storage_cap:'Speicherlimit geändert',manual_policy:'Abrufregeln geändert'}[row.action] || 'Verwaltungsaktion') + '</li>').join('') + '</ul>' :
        '<p>Keine protokollierten Änderungen.</p>';
      RefProAuth.service('health').then(data=>{accountUsage=data.manualUsage;deletionReady=data.betaDeletionReady===true;}).catch(()=>{});
      if (releaseSite) {
        $('beta-open').textContent = 'Benutzerverwaltung';
        $('users-invite').textContent = 'Standardbenutzer einladen';
        $('beta-invite-limit').disabled = !result.operatorReady;
        $('beta-registration-form').querySelector('button').disabled = !result.operatorReady || registrationBusy;
        const name = $('beta-invite-form').elements.firstName;
        name.required = true;
        name.maxLength = 100;
        $('beta-invite-name').textContent = 'Name';
        $('beta-invite-seat-label').textContent = 'Plätze für eingeladene Konten';
        $('beta-heading').textContent = 'Benutzerverwaltung';
        for (const key of ['imprint','privacy','contact','beta']) $('beta-legal-'+key).readOnly = true;
      }
      try {
        await refreshInvites(result.operatorReady && result.registration.registration === 'invite');
        $('beta-registration-form').hidden = false;
      } catch {
        $('beta-registration-form').hidden = $('beta-invitations').hidden = $('users-invite').hidden = $('beta-invite-shortcut').hidden = true;
        $('beta-registration-ready').textContent += ' Die Einladungsverwaltung ist derzeit nicht verfügbar.';
      }
    } catch (error) {
      if(revision!==overviewLoad) return;
      $('beta-summary').replaceChildren();
      $('beta-registration-form').hidden = $('users-invite').hidden = $('beta-invitations').hidden = $('beta-invite-shortcut').hidden = true;
      if (error?.code!=='PGRST202' && error?.code!=='42883') $('message').textContent=errorText(error);
    } finally {
      if(releaseSite && revision===overviewLoad) $('beta-mode').disabled = !overview?.operatorReady;
    }
  }

  async function registration(event) {
    event.preventDefault();
    if(registrationBusy) return;
    const status = $('beta-message'), submit = event.target.querySelector('button');
    status.textContent = '';
    registrationBusy = true;
    submit.disabled = true;
    try {
      const mode=$('beta-mode').value;
      if (releaseSite) {
        if (!overview?.operatorReady) return;
        const opening = mode==='manual' && overview.registration.registration!=='manual';
        if (opening && !confirm('Selbstständige Registrierung öffnen? Neue Konten benötigen weiterhin eine bestätigte E-Mail-Adresse und deine Freigabe.')) return;
        await request('rp19_registration',{p_registration:mode,p_daily_signups:Number($('beta-max-signups').value),
          p_invite_limit:Number($('beta-invite-limit').value),p_open_registration:opening});
      } else {
        await request('rp17_beta_pilot_settings',{p_registration:mode,p_daily_signups:Number($('beta-max-signups').value),
          p_invite_limit:Number($('beta-invite-limit').value),
          p_legal:Object.fromEntries(['imprint','privacy','contact','beta'].map(key=>[key,$('beta-legal-'+key).value.trim()]))});
      }
      await load();
      status.textContent = 'Registrierungseinstellungen gespeichert.';
    } catch (error) { status.textContent=errorText(error); }
    finally {
      registrationBusy = false;
      submit.disabled = releaseSite && !overview?.operatorReady;
    }
  }

  async function saveLimits(event) {
    event.preventDefault();
    try {
      await request('rp17_beta_limits',{p_limits:Object.fromEntries(Object.keys(roles).map(role=>[role,
        {limit:Number($('beta-limit-'+role).value),interval:Number($('beta-interval-'+role).value)}]))});
      $('beta-limits-message').textContent='Abrufregeln gespeichert.';
    } catch (error) { $('beta-limits-message').textContent=errorText(error); }
  }

  async function invite(event) {
    event.preventDefault();
    const form = event.target;
    const buttons = [...form.querySelectorAll('button')];
    const byMail = event.submitter?.value === 'mail';
    const email = form.elements.email.value, name = form.elements.firstName.value.trim();
    buttons.forEach(button=>button.disabled=true);
    try {
      const result = byMail ? await RefProAuth.service('beta/invite-mail',{
        email,firstName:name
      }) : {token:releaseSite ? await request('rp19_invite',{p_email:email,p_name:name}) :
        await request('rp17_beta_invite',{p_email:email})};
      const token = result.token;
      const link = new URL('../',document.baseURI);
      link.hash = new URLSearchParams({invite:token});
      $('beta-invite-link').value = link.href;
      $('beta-invitation').hidden = false;
      $('beta-invite-message').textContent=byMail ?
        (result.accepted ? 'Einladung vom Maildienst angenommen. Die Zustellung ist noch nicht bestätigt.' :
          'Einladung erstellt, Mailversand nicht bestätigt. Bitte teile den Link privat; erstelle keine zweite Einladung.') :
        'Teile den Link privat. Er gilt sieben Tage und kann einmal verwendet werden.';
      form.reset();
      await refreshInvites(true);
    } catch (error) {
      $('beta-invite-message').textContent = byMail && error.status===429 ?
        'Das tägliche Kontingent für Einladungsmails ist erreicht. Du kannst einen Link erstellen und privat teilen.' : errorText(error);
    }
    finally { buttons.forEach(button=>button.disabled=false); }
  }

  async function copyInvite() {
    const field = $('beta-invite-link');
    try {
      await navigator.clipboard.writeText(field.value);
      $('beta-invite-message').textContent = 'Einladungslink kopiert.';
    } catch {
      field.select();
      $('beta-invite-message').textContent = 'Der Link ist markiert und kann kopiert werden.';
    }
  }

  async function refreshInvites(canCreate) {
    const {pending,limit,admitted,reserved = pending.length} = await request('rp17_beta_invites');
    $('beta-invitation').hidden ||= !canCreate;
    if (!canCreate) $('beta-invite-link').value = '';
    $('beta-invitations').hidden = $('beta-invite-shortcut').hidden = false;
    $('users-invite').hidden = !canCreate;
    $('beta-invite-count').textContent = pending.length ? '· ' + pending.length + ' offen' : '';
    if (overview) summary(pending.length);
    $('beta-invite-form').hidden = !canCreate;
    $('beta-invite-limit').value = limit;
    $('beta-invite-capacity').textContent = `${admitted} von ${limit} Plätzen belegt, ${reserved} reserviert.`;
    const list = $('beta-invite-list');
    list.replaceChildren();
    if (!pending.length) {
      const item = document.createElement('li');
      item.textContent = 'Keine offenen Einladungen.';
      list.append(item);
    }
    for (const entry of pending) {
      const row = document.createElement('li');
      const revoke = document.createElement('button');
      revoke.className = 'secondary';
      revoke.type = 'button';
      revoke.textContent = 'Widerrufen';
      revoke.setAttribute('aria-label',`Einladung für ${entry.email} widerrufen`);
      revoke.addEventListener('click',async () => {
        if (!confirm(`Einladung für ${entry.email} widerrufen?`)) return;
        revoke.disabled = true;
        try {
          const revoked = await request('rp17_beta_revoke_invite',{p_invite:entry.id});
          $('beta-invitation').hidden = true;
          $('beta-invite-link').value = '';
          $('beta-invite-message').textContent = revoked ? 'Einladung widerrufen.' : 'Diese Einladung ist inzwischen abgelaufen oder verwendet worden.';
          await refreshInvites(canCreate);
        } catch (error) {
          $('beta-invite-message').textContent = errorText(error);
          revoke.disabled = false;
        }
      });
      const person = entry.name ? `${entry.name} · ${entry.email}` : entry.email;
      row.append(`${person} · gültig bis ${date(entry.expires)} `,revoke);
      list.append(row);
    }
  }

  async function feedback() {
    const list = $('beta-feedback-list');
    try {
      const rows = await request('rp17_beta_feedback_list',{p_admin:true});
      const selected = $('beta-feedback-status').value;
      list.innerHTML = rows.filter(row=>!selected||row.state===selected).map(row=>'<form class="editor" data-ticket="' + esc(row.id) +
        '" onsubmit="RP17BetaAdmin.triage(event)"><h4>' + esc(categories[row.category] || row.category) + '</h4><p>' + esc(date(row.created_at)) +
        '</p><p class="rp17-legal-text">' + esc(row.message) + '</p><p class="muted">' + esc(Object.values(row.diagnostic || {}).join(' · ')) +
        '</p>' + (row.screenshot && /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(row.screenshot) ?
          '<img class="beta-screenshot" alt="Freiwillig beigefügter Screenshot" src="' + esc(row.screenshot) + '">' : '') +
        '<label>Bearbeitung<select name="state">' + option(states,row.state) + '</select></label><label>Antwort<textarea name="reply" maxlength="2000">' +
        esc(row.reply) + '</textarea></label><button>Speichern</button></form>').join('') || '<p>Keine Rückmeldungen in dieser Auswahl.</p>';
    } catch (error) { list.textContent=errorText(error); }
  }

  async function triage(event) {
    event.preventDefault();
    const form = event.target;
    try {
      await request('rp17_beta_feedback_triage',{p_id:form.dataset.ticket,p_state:form.elements.state.value,p_reply:form.elements.reply.value});
      await feedback();
      await load();
    } catch (error) { $('beta-feedback-message').textContent=errorText(error); }
  }

  function setup(account, reload) {
    profile=account;
    refreshUsers=reload;
    if (profile.betaSchema === 1) load();
  }

  $('users-invite')?.addEventListener('click',openInvitations);

  return {roles,statuses,account,close,setup,load,openInvitations,saveAccount,saveStorage,deletion,finalizeDeletion,registration,invite,copyInvite,saveLimits,feedback,triage,
    available:()=>profile?.betaSchema===1,manualUse};
})();
