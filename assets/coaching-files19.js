globalThis.RefProCoachFiles = (() => {
  const available = () => RP17.active() && RP17Beta.has('coaching');
  const get = id => available() ? db.coaches.find(coach => coach.id === id) : undefined;
  const docs = coach => coach?.documents15 ?? [];
  const key = id => 'coach15:' + id;
  const quote = value => esc(JSON.stringify(value));
  const types = {'application/pdf':'.pdf','image/jpeg':'.jpg','image/png':'.png','image/heic':'.heic','image/heif':'.heif'};
  const fileLabel = (label, required = false) => '<label>' + label +
    '<input name="attachments" type="file" multiple ' + (required ? 'required ' : '') +
    'accept=".jpg,.jpeg,.png,.heic,.heif,.pdf,image/jpeg,image/png,image/heic,image/heif,application/pdf"></label>';
  function filename(name, type) {
    const base = String(name ?? '').replace(/[\x00-\x1f\x7f/\\]/g,' ').replace(/\.[a-z0-9]+$/i,'').trim().slice(0,110);
    return (base || 'Coachingbogen') + types[type];
  }
  let view = 'own';
  const received = coach => coach?.kind19 === 'received';
  const selectableGames = () => db.games.filter(game => state12(game) === 'done');
  const label = game => [date(game.date),[game.home,game.away].filter(Boolean).join(' – '),RefProAssignments.header(game)]
    .filter(Boolean).join(' · ');
  function gameOptions(selected, onlyPlayed) {
    return (onlyPlayed ? selectableGames() : db.games).slice().sort((a,b) => String(b.date).localeCompare(String(a.date)))
      .map(game => '<option value="' + esc(game.id) + '"' + (selected === game.id ? ' selected' : '') + '>' +
        esc(label(game)) + '</option>').join('');
  }
  function section() {
    const own = view === 'own';
    const rows = db.coaches.filter(coach => received(coach) !== own).slice().sort((a,b)=>String(b.date).localeCompare(String(a.date)));
    return '<div class="row spread"><h1>Coaching</h1>' +
      (own ? '<button onclick="editCoach()">+ Neu</button>' :
        available() ? '<button onclick="RefProCoachFiles.edit()">Bericht hinzufügen</button>' : '') + '</div>' +
      '<div class="rp13-toggle" role="group" aria-label="Coachingansicht"><button aria-pressed="' + !own +
      '" onclick="RefProCoachFiles.pick(&quot;received&quot;)">Erhaltene Coachings</button><button aria-pressed="' + own +
      '" onclick="RefProCoachFiles.pick(&quot;own&quot;)">Eigene Coachings</button></div>' +
      rows.map(coach => {
        const key = quote(coach.id);
        const game = db.games.find(row => row.id === coach.gameId19);
        return '<article class="card"><small>' + esc(date(game?.date || coach.date)) + '</small><h3>' +
          esc(game ? [game.home,game.away].filter(Boolean).join(' – ') : coach.match) + '</h3>' +
          (own ? '<p>' + esc(coach.person) + ' · ' + (coach.notes?.length ?? 0) + ' Beobachtungen</p><div class="row">' +
            '<button onclick="coachDetail(' + key + ')">Beobachten</button><button class="secondary" onclick="coachReport(' + key +
            ')">Bericht</button>' + button(coach.id) + '</div>' :
            '<p>' + esc([game && RefProAssignments.header(game),game?.role,coach.person,docs(coach).length + ' Dateien'].filter(Boolean).join(' · ')) +
            '</p><div class="row"><button onclick="RefProCoachFiles.open(' + key + ')">Bericht öffnen</button>' +
            '<button class="secondary" onclick="RefProCoachFiles.edit(' + key + ')">Bearbeiten</button>' +
            '<button class="secondary" onclick="RefProCoachFiles.deleteReport(' + key + ')">Löschen</button></div>') + '</article>';
      }).join('') + (!rows.length ? '<p class="muted">' + (own ? 'Lege einen Coaching-Einsatz an.' : 'Hier findest du Berichte über deine eigenen Schiedsrichtereinsätze.') + '</p>' : '');
  }
  function pick(value) {
    view = value === 'received' ? 'received' : 'own';
    render();
  }
  function edit(identifier = '') {
    if (!available() || (identifier && !received(get(identifier)))) return;
    if ($('#modal').open && !RP17Dialog.confirmDiscard()) return;
    const coach = get(identifier) || {};
    show('<h2>' + (identifier ? 'Erhaltenen Bericht bearbeiten' : 'Erhaltenen Coachingbericht hinzufügen') + '</h2>' +
      '<form onsubmit="RefProCoachFiles.saveReport(event,' + quote(identifier) + ')"><label>Absolviertes Spiel (optional)' +
      '<select name="game"><option value="">Manuell erfassen</option>' + gameOptions(coach.gameId19,true) + '</select></label>' +
      field('Datum ohne Spielverknüpfung','date',coach.date || today(),'date') +
      field('Spiel oder Titel ohne Spielverknüpfung','match',coach.match,'text','maxlength="160"') +
      field('Coach (optional)','person',coach.person,'text','maxlength="120"') + area('Persönliche Notizen','ownNotes19',coach.ownNotes19) +
      fileLabel('PDFs oder Fotos anhängen (optional)') +
      '<p role="status" data-upload-status></p><button>Speichern</button>' +
      '<button class="secondary" type="button" onclick="RP17Dialog.dismiss()">Abbrechen</button></form>');
  }
  async function saveReport(event,identifier) {
    event.preventDefault();
    if (!available()) return;
    const form = event.currentTarget;
    const submit = form.querySelector('button');
    if (submit.disabled) return;
    const values = Object.fromEntries(new FormData(form));
    const game = selectableGames().find(row=>row.id === values.game);
    const match = game ? [game.home,game.away].filter(Boolean).join(' – ') : values.match.trim();
    const day = game?.date || values.date;
    const status = form.querySelector('[data-upload-status]');
    if (!day || !match) { status.textContent = 'Wähle ein Spiel oder gib Datum und Titel ein.'; return; }
    const reportId = identifier || id();
    const account = RP17.uid;
    const files = [...form.elements.attachments.files];
    submit.disabled = true;
    form.setAttribute('aria-busy','true');
    if (files.length) status.textContent = 'Anhänge werden vorbereitet …';
    try {
      const {entries,documents} = await prepareFiles(files);
      if (!form.isConnected || RP17.uid!==account) return;
      await RP17.savePrivateFiles(entries,next => {
        const existing = next.coaches.find(coach => coach.id === identifier);
        const row = {kind19:'received',id:reportId,date:day,match,person:values.person.trim(),
          ownNotes19:values.ownNotes19.trim(),gameId19:game?.id || '',notes:[]};
        if (existing && received(existing)) Object.assign(existing,row,{documents15:[...docs(existing),...documents]});
        else if (!identifier) next.coaches.push({...row,documents15:documents});
        else throw Error('Dieser Bericht ist nicht mehr verfügbar.');
      });
      if (!form.isConnected || RP17.uid!==account) return;
      closeModal();
      pick('received');
      open(reportId);
    } catch (error) { status.textContent = error.message || 'Der Bericht konnte nicht gespeichert werden.'; }
    finally { submit.disabled = false; form.removeAttribute('aria-busy'); }
  }
  async function deleteReport(identifier) {
    const coach = get(identifier);
    if (!received(coach) || !confirm('Erhaltenen Coachingbericht und alle Anhänge löschen?')) return;
    if (await RP17.removeFiles(docs(coach).map(doc=>key(doc.id)),next=>{
      next.coaches=next.coaches.filter(row=>row.id!==identifier);
    })) { if ($('#modal').open) closeModal(); render(); }
  }

  function button(id) {
    return get(id) ? '<button type="button" class="secondary" onclick="RefProCoachFiles.open(' + quote(id) + ')">Coachingbogen hinzufügen</button>' : '';
  }
  function list(coach) {
    return docs(coach).map(doc => {
      const args = quote(coach.id) + ',' + quote(doc.id);
      return '<article class="card"><small>' + (doc.type === 'application/pdf' ? 'PDF' : 'Bild') + '</small><h3>' + esc(doc.name) + '</h3>' +
        RP17.fileStatus(key(doc.id)) + '<div class="row"><button type="button" onclick="RefProCoachFiles.preview(' + args + ')">Vorschau</button>' +
        '<button type="button" class="secondary" onclick="RefProCoachFiles.share(' + args + ')">' +
        (received(coach) ? 'Herunterladen' : 'Teilen / Download') + '</button>' +
        '<button type="button" class="secondary" onclick="RefProCoachFiles.rename(' + args + ')">Umbenennen</button>' +
        '<button type="button" class="secondary" onclick="RefProCoachFiles.replace(' + args + ')">Datei ersetzen</button>' +
        (!received(coach) ? '<button type="button" class="secondary" onclick="RefProCoachFiles.move(' + args +
          ')">Zu erhaltenem Bericht verschieben</button>' : '') +
        '<button type="button" class="secondary" onclick="RefProCoachFiles.remove(' + args + ')">Löschen</button></div></article>';
    }).join('') || '<p class="muted">Hier sind noch keine Coachingbögen hinterlegt.</p>';
  }
  function refresh() {
    const element = $('#modal [data-coaching-files]');
    const coach = get(element?.dataset.coachingFiles);
    if (!coach) return;
    const target = element.querySelector('[data-coaching-list]');
    const fingerprint = JSON.stringify(docs(coach));
    if (target.dataset.files !== fingerprint) {
      target.innerHTML = list(coach);
      target.dataset.files = fingerprint;
    }
    RP17.refreshFileStatuses();
  }
  function open(id) {
    const coach = get(id);
    if (!coach || ($('#modal').open && !RP17Dialog.confirmDiscard())) return;
    const isReceived = received(coach);
    show('<section data-coaching-files="' + esc(id) + '" data-document-sync-view><h2>' +
      (isReceived ? 'Erhaltener Coachingbericht' : 'Coachingbögen') + '</h2><p>' + esc(coach.match) + '</p>' +
      (isReceived ? (coach.ownNotes19 ? '<p>' + esc(coach.ownNotes19) + '</p>' : '') :
        '<p class="muted">Bitte verwende in der geschlossenen Beta nur fiktive oder anonymisierte Bewertungen anderer Personen.</p>') +
      '<form onsubmit="RefProCoachFiles.upload(event,' + quote(id) + ')">' +
      fileLabel('Coachingbögen auswählen',true) +
      (isReceived ? '' : '<label>Zugehöriges Spiel (optional)<select name="game"><option value="">Ohne Spielverknüpfung</option>' +
        gameOptions(coach.gameId19,false) + '</select></label>') +
      '<button>' + (isReceived ? 'Dateien hinzufügen' : 'Coachingbogen hinzufügen') +
      '</button><p role="status" data-upload-status></p></form><div data-coaching-list></div>' +
      '<button type="button" class="secondary" onclick="RP17Dialog.dismiss()">Schließen</button></section>');
    refresh();
  }
  async function prepareFiles(files) {
    const entries = [], documents = [];
    for (const file of files) {
      const blob = await prepareDocument15(file,true);
      const doc = {id:id(),name:filename(blob.name,blob.type),type:blob.type,created:new Date().toISOString()};
      documents.push(doc);
      entries.push([key(doc.id),blob]);
    }
    return {entries,documents};
  }

  async function upload(event, coachId) {
    event.preventDefault();
    const form = event.currentTarget, status = form.querySelector('[data-upload-status]'), submit = form.querySelector('button');
    if (!get(coachId) || submit.disabled) return;
    const account = RP17.uid, files = [...form.elements.attachments.files], gameId = form.elements.game?.value;
    if (!files.length) return;
    form.setAttribute('aria-busy','true');
    submit.disabled = true;
    status.textContent = 'Dateien werden für den Upload vorbereitet …';
    try {
      const {entries,documents} = await prepareFiles(files);
      if (!get(coachId) || RP17.uid !== account) return;
      await RP17.savePrivateFiles(entries,next => {
        const coach = next.coaches.find(row => row.id === coachId);
        if (!coach) throw Error('Dieser Coaching-Einsatz ist nicht mehr verfügbar.');
        coach.documents15 = [...docs(coach),...documents];
        if (!received(coach)) {
          if (gameId && next.games.some(game => game.id === gameId)) coach.gameId19 = gameId;
          else delete coach.gameId19;
        }
      });
      if (!form.isConnected) return;
      form.elements.attachments.value = '';
      RP17Dialog.reset();
      status.textContent = 'Dateien gespeichert. Der Synchronisationsstatus steht bei der jeweiligen Datei.';
      refresh();
    } catch (error) {
      if (form.isConnected) status.textContent = error.message || 'Die Dateien konnten nicht gespeichert werden.';
    } finally {
      submit.disabled = false;
      form.removeAttribute('aria-busy');
      RP17.queueSync();
    }
  }
  async function read(coachId, docId) {
    const doc = docs(get(coachId)).find(row => row.id === docId);
    if (!doc || !types[doc.type]) return null;
    const account = RP17.uid;
    const blob = await pdfAction('readonly',key(doc.id)).catch(() => null);
    if (account !== RP17.uid || !get(coachId)) return null;
    if (!blob) {
      RP17.queueSync();
      alert('Die Datei ist auf diesem Gerät noch nicht verfügbar. Versuche es nach der Synchronisation erneut.');
      return null;
    }
    return {doc,blob};
  }
  async function preview(coachId, docId) {
    if ($('#modal').open && !RP17Dialog.confirmDiscard()) return;
    const result = await read(coachId, docId);
    if (!result) return;
    closeModal();
    const {doc,blob} = result;
    previewURL15 = URL.createObjectURL(blob.slice(0,blob.size,doc.type));
    const args = quote(coachId) + ',' + quote(docId);
    const image = doc.type.startsWith('image/');
    show('<h2>' + esc(doc.name) + '</h2>' +
      (image ? '<div style="overflow:auto;max-height:60vh"><img alt="Coachingbogen" style="max-width:100%;height:auto" src="' + previewURL15 +
        '" onerror="this.hidden=true;this.parentElement.nextElementSibling.hidden=false"></div><p hidden>Dieses Bildformat lässt sich auf diesem Gerät über Teilen / Download öffnen.</p>' +
        '<button class="secondary" onclick="RefProCoachFiles.zoom(this)">Vergrößern</button>' :
        '<iframe title="PDF-Vorschau" style="width:100%;height:60vh;border:0" src="' + previewURL15 + '"></iframe>') +
      '<button onclick="RefProCoachFiles.share(' + args + ')">' +
        (received(get(coachId)) ? 'Herunterladen' : 'Teilen / Download') + '</button>' +
      '<button class="secondary" onclick="closeModal();RefProCoachFiles.open(' + quote(coachId) + ')">Zurück</button>');
  }
  function zoom(button) {
    const image = $('#modal img[alt="Coachingbogen"]');
    if (!image || image.hidden) return;
    const zoomed = image.style.maxWidth === 'none';
    image.style.maxWidth = zoomed ? '100%' : 'none';
    image.style.width = zoomed ? '' : '200%';
    button.textContent = zoomed ? 'Vergrößern' : 'Verkleinern';
  }
  async function share(coachId, docId) {
    const result = await read(coachId,docId);
    if (!result) return;
    const {doc,blob} = result;
    const file = new File([blob],doc.name,{type:doc.type});
    if (!received(get(coachId)) && navigator.canShare?.({files:[file]})) {
      try { await navigator.share({files:[file],title:doc.name}); return; }
      catch (error) { if (error.name === 'AbortError') return; }
    }
    download(doc.name,blob,doc.type);
  }
  async function rename(coachId, docId) {
    const doc = docs(get(coachId)).find(item => item.id === docId);
    if (!doc) return;
    const name = prompt('Dateiname',doc.name);
    if (!name?.trim()) return;
    try {
      await RP17.savePrivateFiles([],next => {
        const saved = docs(next.coaches.find(row => row.id === coachId)).find(item => item.id === docId);
        if (!saved) throw Error();
        saved.name = filename(name,saved.type);
      });
      refresh();
    } catch { alert('Der Name konnte nicht gespeichert werden.'); }
  }
  function replace(coachId,docId) {
    if (!docs(get(coachId)).some(item=>item.id===docId) || !RP17Dialog.confirmDiscard()) return;
    show('<h2>Datei ersetzen</h2><form onsubmit="RefProCoachFiles.storeReplacement(event,' + quote(coachId) + ',' + quote(docId) +
      ')"><label>Neue Datei<input name="replacement" type="file" required accept=".jpg,.jpeg,.png,.heic,.heif,.pdf"></label>' +
      '<p data-upload-status role="status"></p><button>Ersetzen</button><button type="button" class="secondary" onclick="RP17Dialog.dismiss()">Abbrechen</button></form>');
  }
  async function storeReplacement(event,coachId,docId) {
    event.preventDefault();
    const form = event.currentTarget;
    const file = form.elements.replacement.files[0];
    const account = RP17.uid;
    if (!file || !get(coachId) || form.hasAttribute('aria-busy')) return;
    form.setAttribute('aria-busy','true');
    try {
      const prepared = await prepareDocument15(file,true);
      if (!get(coachId) || RP17.uid !== account) return;
      await RP17.savePrivateFiles([[key(docId),prepared]],next=>{
        const item = docs(next.coaches.find(row=>row.id===coachId)).find(doc=>doc.id===docId);
        if (!item) throw Error('Die bisherige Datei ist nicht mehr verfügbar.');
        Object.assign(item,{name:filename(prepared.name,prepared.type),type:prepared.type});
      });
      closeModal();
      open(coachId);
    } catch (error) { form.querySelector('[data-upload-status]').textContent = error.message; }
    finally { form.removeAttribute('aria-busy'); RP17.queueSync(); }
  }
  async function move(coachId,docId) {
    const origin = get(coachId);
    if (!origin || received(origin) || !docs(origin).some(doc=>doc.id===docId) ||
        !confirm('Datei verschieben? Sie bleibt unter „Erhaltene Coachings“ verfügbar.')) return;
    const reportId = id();
    try {
      await RP17.savePrivateFiles([],next=>{
        const row = next.coaches.find(coach=>coach.id===coachId);
        const doc = docs(row).find(doc=>doc.id===docId);
        if (!doc) throw Error('Die Datei ist nicht mehr verfügbar.');
        row.documents15 = docs(row).filter(item=>item.id!==docId);
        next.coaches.push({id:reportId,kind19:'received',date:row.date,match:row.match,person:'',notes:[],
          documents15:[doc],gameId19:row.gameId19 || ''});
      });
      closeModal();
      pick('received');
      open(reportId);
    } catch (error) { alert(error.message || 'Die Datei konnte nicht verschoben werden.'); }
  }

  async function remove(coachId, docId) {
    if (!docs(get(coachId)).some(item => item.id === docId) || !confirm('Diesen Coachingbogen auf allen Geräten löschen?')) return;
    if (await RP17.removeFiles([key(docId)],next => {
      const coach = next.coaches.find(row => row.id === coachId);
      if (coach) coach.documents15 = docs(coach).filter(item => item.id !== docId);
    })) refresh();
  }
  return {section,pick,edit,saveReport,deleteReport,button,open,refresh,upload,preview,zoom,share,rename,remove,replace,storeReplacement,move};
})();
