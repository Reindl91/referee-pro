globalThis.RefProCoachFiles = (() => {
  const available = () => RP17.active() && RP17Beta.has('coaching');
  const get = id => available() ? uniqueReport(id) : undefined;
  function uniqueReport(id) {
    const rows = db.coaches.filter(row => row?.id === id);
    if (rows.length === 1 && received(rows[0])) return rows[0];
  }
  function exclusive(coach, files) {
    const ids = new Set(files.map(file=>file.id));
    if (!db.coaches.some(other=>other!==coach && docs(other).some(doc=>ids.has(doc.id)))) return true;
    alert('Anhang mehrfach zugeordnet. Zum Schutz der anderen Einträge wird nichts gelöscht.');
    return false;
  }
  const docs = coach => coach?.documents15 ?? [];
  const key = id => 'coach15:' + id;
  const quote = value => esc(JSON.stringify(value));
  const types = {'application/pdf':'.pdf','image/jpeg':'.jpg','image/png':'.png','image/heic':'.heic','image/heif':'.heif',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document':'.docx',
    'application/vnd.oasis.opendocument.text':'.odt','text/plain':'.txt'};
  const fileLabel = (label, required = false) => '<label>' + label +
    '<input name="attachments" type="file" multiple ' + (required ? 'required ' : '') +
    'accept=".docx,.odt,.txt,.jpg,.jpeg,.png,.heic,.heif,.pdf,image/jpeg,image/png,image/heic,image/heif,application/pdf"></label>';
  function filename(name, type) {
    const base = String(name ?? '').replace(/[\x00-\x1f\x7f/\\]/g,' ').replace(/\.[a-z0-9]+$/i,'').trim().slice(0,110);
    return (base || 'Coachingbericht') + types[type];
  }
  const received = coach => coach?.kind19 === 'received';
  const selectableGames = () => db.games.filter(game => state12(game) === 'done');
  const label = game => [date(game.date),[game.home,game.away].filter(Boolean).join(' – '),RefProAssignments.header(game)]
    .filter(Boolean).join(' · ');
  function gameOptions(selected) {
    const games = selectableGames().slice().sort((a,b)=>String(b.date).localeCompare(String(a.date)));
    return (selected && !games.some(game=>game.id===selected) ?
      '<option selected value="'+esc(selected)+'">Bisherige Zuordnung beibehalten</option>' : '') +
      games.map(game => '<option value="' + esc(game.id) + '"' + (selected === game.id ? ' selected' : '') + '>' +
        esc(label(game)) + '</option>').join('');
  }
  function section() {
    const title = '<div class="row spread"><h1>Meine Coachingberichte</h1>';
    if (!available()) return title+'</div><p>Melde dich mit einem freigeschalteten Konto an.</p>' +
      (!RP17.uid && db.coaches.length ? '<p>Lokale Einträge ('+db.coaches.length+') bleiben in der vollständigen Sicherung erhalten.</p>' : '');
    const games = new Map(db.games.map(g=>[g.id,g]));
    const rows = db.coaches.filter(received).map(report=>{
      const game = games.get(report.gameId19);
      const day = report.date || game?.date || '';
      const season = game?.season || (/^\d{4}-\d{2}-\d{2}$/.test(day) ? RefProData.seasonFor(day) : '');
      return {report,game,day,season};
    }).sort((a,b)=>b.season.localeCompare(a.season)||b.day.localeCompare(a.day));
    const old = db.coaches.length - rows.length;
    return title + '<button onclick="RefProCoachFiles.edit()">Bericht hinzufügen</button></div>' +
      '<p class="muted">Nur persönlich erhaltene Berichte zu deinen Einsätzen. Prüfe vor dem Hochladen deine Berechtigung und die Vertraulichkeitsvorgaben.</p>' +
      (old ? '<p role="status">Einträge aus der früheren Bewertungsfunktion ('+old+') bleiben mit ihren Anhängen in der vollständigen Sicherung erhalten. Sie werden hier nicht als eigene Berichte angezeigt.</p>' : '') +
      (rows.length ? rows.map(({report,game,day,season},i)=>{
        const arg = quote(report.id);
        const match = game ? [game.home,game.away].filter(Boolean).join(' – ') : '';
        const details = [game && RefProAssignments.header(game),game?.role,report.person && 'Coach '+report.person,
          docs(report).length === 1 ? '1 Datei' : docs(report).length+' Dateien'].filter(Boolean);
        return (!i || rows[i-1].season!==season ? '<h2>'+esc(season ? 'Saison '+season : 'Ohne Saison')+'</h2>' : '') +
          '<article class="card"><small>'+esc(day ? date(day) : 'Ohne Datum')+'</small><h3>'+esc(match || report.match || 'Coachingbericht')+'</h3>' +
          '<p>'+esc(details.join(' · '))+'</p>' +
          (report.gameId19 && !game ? '<p>Das zugeordnete Spiel ist nicht mehr vorhanden. Der Bericht bleibt erhalten.</p>' : '') +
          '<div class="row"><button onclick="RefProCoachFiles.open('+arg+')">Bericht öffnen</button>' +
          '<button class="secondary" onclick="RefProCoachFiles.edit('+arg+')">Bearbeiten</button>' +
          '<button class="secondary" onclick="RefProCoachFiles.deleteReport('+arg+')">Löschen</button></div></article>';
      }).join('') : '<p>Noch keine Berichte vorhanden.</p>');
  }
  function edit(identifier = '') {
    if (!available() || (identifier && !received(get(identifier)))) return;
    if ($('#modal').open && !RP17Dialog.confirmDiscard()) return;
    const coach = get(identifier) || {};
    show('<h2>' + (identifier ? 'Erhaltenen Bericht bearbeiten' : 'Erhaltenen Coachingbericht hinzufügen') + '</h2>' +
      '<form onsubmit="RefProCoachFiles.saveReport(event,' + quote(identifier) + ')"><label>Absolviertes Spiel (optional)' +
      '<select name="game"><option value="">Manuell erfassen</option>' + gameOptions(coach.gameId19) + '</select></label>' +
      field('Berichtsdatum (leer für Spieldatum)','date',coach.date || '','date') +
      field('Spiel oder Titel ohne Spielverknüpfung','match',coach.match,'text','maxlength="160"') +
      field('Coach (optional)','person',coach.person,'text','maxlength="120"') + area('Persönliche Notizen','ownNotes19',coach.ownNotes19) +
      fileLabel('Berichte als PDF, Foto, DOCX, ODT oder TXT', !identifier) +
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
    const prior = get(identifier);
    const preserve = !game && values.game && prior?.gameId19 === values.game;
    const day = values.date || game?.date || (preserve && prior.date);
    const status = form.querySelector('[data-upload-status]');
    if (values.game && !game && !preserve) { status.textContent='Die Spielzuordnung hat sich geändert. Bitte erneut auswählen.'; return; }
    if (!day || (!match && !game && !preserve)) { status.textContent = 'Wähle ein Spiel oder gib Datum und Titel ein.'; return; }
    const reportId = identifier || id();
    const account = RP17.uid;
    const files = [...form.elements.attachments.files];
    submit.disabled = true;
    form.setAttribute('aria-busy','true');
    if (files.length) status.textContent = 'Anhänge werden vorbereitet …';
    try {
      const {entries,documents} = await prepareFiles(files);
      if (!form.isConnected || RP17.uid!==account || !available()) return;
      await RP17.savePrivateFiles(entries,next => {
        const existing = next.coaches.find(coach => coach.id === identifier);
        const row = {kind19:'received',id:reportId,date:day,match,person:values.person.trim(),
          ownNotes19:values.ownNotes19.trim(),gameId19:values.game};
        if (game && !next.games.some(g=>g.id===game.id)) throw Error('Spiel nicht mehr verfügbar.');
        if (existing && received(existing)) Object.assign(existing,row,{documents15:[...docs(existing),...documents]});
        else if (!identifier) next.coaches.push({...row,documents15:documents});
        else throw Error('Dieser Bericht ist nicht mehr verfügbar.');
      });
      if (!form.isConnected || RP17.uid!==account || !available()) return;
      closeModal();
      render();
      open(reportId);
    } catch (error) { status.textContent = error.message || 'Der Bericht konnte nicht gespeichert werden.'; }
    finally { submit.disabled = false; form.removeAttribute('aria-busy'); }
  }
  async function deleteReport(identifier) {
    const coach = get(identifier);
    if (!received(coach) || !exclusive(coach,docs(coach)) || !confirm('Erhaltenen Coachingbericht und alle Anhänge löschen?')) return;
    if (await RP17.removeFiles(docs(coach).map(doc=>key(doc.id)),next=>{
      next.coaches=next.coaches.filter(row=>row.id!==identifier || !received(row));
    })) { if ($('#modal').open) closeModal(); render(); }
  }

  function list(coach) {
    return docs(coach).map(doc => {
      const args = quote(coach.id) + ',' + quote(doc.id);
      return '<article class="card"><small>' + (doc.type?.startsWith('image/') ? 'Bild' : esc(types[doc.type]?.slice(1).toUpperCase() || 'Dokument')) + '</small><h3>' + esc(doc.name) + '</h3>' +
        RP17.fileStatus(key(doc.id)) + '<div class="row">' +
        (types[doc.type] ?
          '<button type="button" onclick="RefProCoachFiles.preview(' + args + ')">Vorschau</button>' :
          '<small>Keine Vorschau verfügbar.</small>') +
        '<button type="button" class="secondary" onclick="RefProCoachFiles.downloadReport(' + args + ')">Herunterladen</button>' +
        '<button type="button" class="secondary" onclick="RefProCoachFiles.remove(' + args + ')">Löschen</button></div></article>';
    }).join('') || '<p class="muted">Hier sind noch keine Berichtsdateien hinterlegt.</p>';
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
    show('<section data-coaching-files="' + esc(id) + '" data-document-sync-view><h2>Mein Coachingbericht</h2>' +
      '<p>'+esc([coach.date && date(coach.date),coach.match,coach.person].filter(Boolean).join(' · '))+'</p>' +
      (coach.ownNotes19 ? '<p style="white-space:pre-wrap">'+esc(coach.ownNotes19)+'</p>' : '') +
      '<form onsubmit="RefProCoachFiles.upload(event,' + quote(id) + ')">' +
      fileLabel('Berichtsdateien auswählen',true) +
      '<button>Dateien hinzufügen' +
      '</button><p role="status" data-upload-status></p></form><div data-coaching-list></div>' +
      '<button type="button" class="secondary" onclick="RP17Dialog.dismiss()">Schließen</button></section>');
    refresh();
  }
  async function prepareReport(file) {
    const ext = /\.[^.]+$/.exec(file.name)?.[0].toLowerCase();
    if (!['.docx','.odt','.txt'].includes(ext)) return prepareDocument15(file,true);
    if (!file.size || file.size > RefProSync.sizeLimit) throw Error('Das Dokument ist leer oder größer als 50 MB.');
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (ext === '.txt') {
      if (bytes.length > 2*1024*1024 || bytes.includes(0)) throw Error('Bitte eine UTF-8-Textdatei bis 2 MB auswählen.');
      new TextDecoder('utf-8',{fatal:true}).decode(bytes);
    } else {
      // Validate the package directory without decompressing untrusted contents.
      const names = new Set();
      try {
        fflate.unzipSync(bytes,{filter:entry=>{names.add(entry.name);return false;}});
      } catch { throw Error('Ungültiges Office-Dokument.'); }
      const required = ext==='.docx' ? ['[Content_Types].xml','word/document.xml'] : ['mimetype','content.xml','META-INF/manifest.xml'];
      if (!required.every(x=>names.has(x)) || [...names].some(x=>/vbaProject\.bin|^Basic\/|^Scripts\//i.test(x)))
        throw Error('Bitte wähle ein gültiges Dokument ohne Makros.');
    }
    const type = Object.keys(types).find(key=>types[key]===ext);
    return new File([bytes],file.name,{type});
  }
  async function prepareFiles(files) {
    const entries = [], documents = [];
    for (const file of files) {
      const blob = await prepareReport(file);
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
    const account = RP17.uid, files = [...form.elements.attachments.files];
    if (!files.length) return;
    form.setAttribute('aria-busy','true');
    submit.disabled = true;
    status.textContent = 'Dateien werden für den Upload vorbereitet …';
    try {
      const {entries,documents} = await prepareFiles(files);
      if (!get(coachId) || RP17.uid !== account) return;
      await RP17.savePrivateFiles(entries,next => {
        const coach = next.coaches.find(row => row.id === coachId && received(row));
        if (!coach) throw Error('Dieser Bericht ist nicht mehr verfügbar.');
        coach.documents15 = [...docs(coach),...documents];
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
  // Read only the report body. Never render Office markup, external parts or embedded objects.
  function officeText(bytes,ext) {
    const target = ext==='.docx' ? 'word/document.xml' : 'content.xml';
    let size=0, complete=false, entries=0;
    const chunks=[];
    const zip=new fflate.Unzip(file=>{
      if (++entries>2000) throw Error();
      if (file.name!==target) return;
      if (complete || file.originalSize>2*1024*1024) throw Error();
      file.ondata=(error,data,final)=>{
        if (error || (size+=data.length)>2*1024*1024) throw Error();
        chunks.push(data);
        complete=final;
      };
      file.start();
    });
    zip.register(fflate.UnzipInflate);
    for (let i=0;i<bytes.length && !complete;i+=2048)
      zip.push(bytes.subarray(i,i+2048),i+2048>=bytes.length);
    if (!complete) throw Error();
    const decoder=new TextDecoder('utf-8',{fatal:true});
    const xml=chunks.map(chunk=>decoder.decode(chunk,{stream:true})).join('')+decoder.decode();
    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw Error();
    const tree=new DOMParser().parseFromString(xml,'application/xml');
    if (tree.querySelector('parsererror')) throw Error();
    const text=Array.from(tree.getElementsByTagNameNS('*','p'),p=>p.textContent.trim())
      .filter(Boolean).join('\n');
    if (!text) throw Error();
    return text;
  }
  async function preview(coachId, docId) {
    if ($('#modal').open && !RP17Dialog.confirmDiscard()) return;
    const result = await read(coachId, docId);
    if (!result) return;
    const ext=types[result.doc.type];
    if (['.txt','.odt','.docx'].includes(ext)) {
      const account=RP17.uid;
      let text;
      try {
        text=ext==='.txt' ? await result.blob.text() :
          'Textvorschau ohne Bilder und Formatierung\n\n'+officeText(new Uint8Array(await result.blob.arrayBuffer()),ext);
      } catch { text='Keine Textvorschau verfügbar. Lade das Original herunter, um es lokal zu öffnen.'; }
      if (account!==RP17.uid || !get(coachId)) return;
      closeModal();
      show('<h2>'+esc(result.doc.name)+'</h2><pre style="white-space:pre-wrap;overflow-wrap:anywhere">'+esc(text)+'</pre>' +
        '<button onclick="closeModal();RefProCoachFiles.open('+quote(coachId)+')">Zurück</button>');
      return;
    }
    if (!result.doc.type.startsWith('image/') && result.doc.type!=='application/pdf') return;
    closeModal();
    const {doc,blob} = result;
    previewURL15 = URL.createObjectURL(blob.slice(0,blob.size,doc.type));
    const args = quote(coachId) + ',' + quote(docId);
    const image = doc.type.startsWith('image/');
    show('<h2>' + esc(doc.name) + '</h2>' +
      (image ? '<div style="overflow:auto;max-height:60vh"><img alt="Coachingbericht" style="max-width:100%;height:auto" src="' + previewURL15 +
        '" onerror="this.hidden=true;this.parentElement.nextElementSibling.hidden=false"></div><p hidden>Dieses Bildformat lässt sich auf diesem Gerät nach dem Herunterladen öffnen.</p>' +
        '<button class="secondary" onclick="RefProCoachFiles.zoom(this)">Vergrößern</button>' :
        '<iframe title="PDF-Vorschau" style="width:100%;height:60vh;border:0" src="' + previewURL15 + '"></iframe>') +
      '<button onclick="RefProCoachFiles.downloadReport(' + args + ')">' +
        'Herunterladen' + '</button>' +
      '<button class="secondary" onclick="closeModal();RefProCoachFiles.open(' + quote(coachId) + ')">Zurück</button>');
  }
  function zoom(button) {
    const image = $('#modal img[alt="Coachingbericht"]');
    if (!image || image.hidden) return;
    const zoomed = image.style.maxWidth === 'none';
    image.style.maxWidth = zoomed ? '100%' : 'none';
    image.style.width = zoomed ? '' : '200%';
    button.textContent = zoomed ? 'Vergrößern' : 'Verkleinern';
  }
  async function downloadReport(coachId, docId) {
    const result = await read(coachId,docId);
    if (!result) return;
    const {doc,blob} = result;
    download(filename(doc.name,doc.type),blob,doc.type);
  }
  async function remove(coachId, docId) {
    if (!docs(get(coachId)).some(item => item.id === docId) || !exclusive(get(coachId),[{id:docId}]) || !confirm('Diesen Coachingbericht auf allen Geräten löschen?')) return;
    if (await RP17.removeFiles([key(docId)],next => {
      const coach = next.coaches.find(row => row.id === coachId && received(row));
      if (coach) coach.documents15 = docs(coach).filter(item => item.id !== docId);
    })) refresh();
  }
  return {section,edit,saveReport,deleteReport,open,refresh,upload,preview,zoom,downloadReport,remove};
})();
