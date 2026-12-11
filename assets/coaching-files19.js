globalThis.RefProCoachFiles = (() => {
  const available = () => RP17.active() && RP17Beta.has('coaching');
  const get = id => available() ? db.coaches.find(coach => coach.id === id) : undefined;
  const docs = coach => coach?.documents15 ?? [];
  const key = id => 'coach15:' + id;
  const quote = value => esc(JSON.stringify(value));
  const types = {'application/pdf':'.pdf','image/jpeg':'.jpg','image/png':'.png','image/heic':'.heic','image/heif':'.heif'};
  function filename(name, type) {
    const base = String(name ?? '').replace(/[\x00-\x1f\x7f/\\]/g,' ').replace(/\.[a-z0-9]+$/i,'').trim().slice(0,110);
    return (base || 'Coachingbogen') + types[type];
  }
  function button(id) {
    return get(id) ? '<button type="button" class="secondary" onclick="RefProCoachFiles.open(' + quote(id) + ')">Coachingbogen hinzufügen</button>' : '';
  }
  function list(coach) {
    return docs(coach).map(doc => {
      const args = quote(coach.id) + ',' + quote(doc.id);
      return '<article class="card"><small>' + (doc.type === 'application/pdf' ? 'PDF' : 'Bild') + '</small><h3>' + esc(doc.name) + '</h3>' +
        RP17.fileStatus(key(doc.id)) + '<div class="row"><button type="button" onclick="RefProCoachFiles.preview(' + args + ')">Vorschau</button>' +
        '<button type="button" class="secondary" onclick="RefProCoachFiles.share(' + args + ')">Teilen / Download</button>' +
        '<button type="button" class="secondary" onclick="RefProCoachFiles.rename(' + args + ')">Umbenennen</button>' +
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
    const linked = db.games.find(game => game.id === coach.gameId19);
    const gameOptions = db.games.slice().sort((a,b) => String(b.date).localeCompare(String(a.date)))
      .map(game => '<option value="' + esc(game.id) + '"' + (linked?.id === game.id ? ' selected' : '') + '>' +
        esc([date(game.date),[game.home,game.away].filter(Boolean).join(' – ')].filter(Boolean).join(' · ')) + '</option>').join('');
    show('<section data-coaching-files="' + esc(id) + '" data-document-sync-view><h2>Coachingbögen</h2><p>' + esc(coach.match) + '</p>' +
      '<p class="muted">Bitte verwende in der geschlossenen Beta nur fiktive oder anonymisierte Bewertungen anderer Personen.</p>' +
      '<form onsubmit="RefProCoachFiles.upload(event,' + quote(id) + ')">' +
      '<label>Coachingbögen auswählen<input name="attachments" type="file" multiple required accept=".jpg,.jpeg,.png,.heic,.heif,.pdf,image/jpeg,image/png,image/heic,image/heif,application/pdf"></label>' +
      '<label>Zugehöriges Spiel (optional)<select name="game"><option value="">Ohne Spielverknüpfung</option>' + gameOptions + '</select></label>' +
      '<button>Coachingbogen hinzufügen</button><p role="status" data-upload-status></p></form><div data-coaching-list></div>' +
      '<button type="button" class="secondary" onclick="RP17Dialog.dismiss()">Schließen</button></section>');
    refresh();
  }
  async function upload(event, coachId) {
    event.preventDefault();
    const form = event.currentTarget, status = form.querySelector('[data-upload-status]'), submit = form.querySelector('button');
    if (!get(coachId) || submit.disabled) return;
    const account = RP17.uid, files = [...form.elements.attachments.files], gameId = form.elements.game.value;
    if (!files.length) return;
    form.setAttribute('aria-busy','true');
    submit.disabled = true;
    status.textContent = 'Dateien werden für den Upload vorbereitet …';
    try {
      const entries = [];
      const documents = [];
      for (const file of files) {
        const blob = await prepareDocument15(file,true);
        const doc = {id:id(), name:filename(blob.name,blob.type), type:blob.type, created:new Date().toISOString()};
        documents.push(doc);
        entries.push([key(doc.id),blob]);
      }
      if (!get(coachId) || RP17.uid !== account) return;
      await RP17.savePrivateFiles(entries,next => {
        const coach = next.coaches.find(row => row.id === coachId);
        if (!coach) throw Error('Dieser Coaching-Einsatz ist nicht mehr verfügbar.');
        coach.documents15 = [...docs(coach),...documents];
        if (gameId && next.games.some(game => game.id === gameId)) coach.gameId19 = gameId;
        else delete coach.gameId19;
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
      '<button onclick="RefProCoachFiles.share(' + args + ')">Teilen / Download</button>' +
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
    if (navigator.canShare?.({files:[file]})) {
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
  async function remove(coachId, docId) {
    if (!docs(get(coachId)).some(item => item.id === docId) || !confirm('Diesen Coachingbogen auf allen Geräten löschen?')) return;
    if (await RP17.removeFiles([key(docId)],next => {
      const coach = next.coaches.find(row => row.id === coachId);
      if (coach) coach.documents15 = docs(coach).filter(item => item.id !== docId);
    })) refresh();
  }
  return {button,open,refresh,upload,preview,zoom,share,rename,remove};
})();
