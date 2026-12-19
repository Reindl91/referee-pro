globalThis.RefProLibrary = (() => {
  const limits = {central:2*1024*1024, personal:10*1024*1024};
  const knownTypes = ['link','contact','document','note'];
  const labels = {link:'Link',contact:'Kontakt',document:'Dokument',note:'Notiz'};
  const escape = value => String(value ?? '').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const quote = value => escape(JSON.stringify(value));
  const select = (name,values,value) => '<select name="' + name + '" aria-label="' + (name==='kind' ? 'Art' : 'Sichtbar für') + '">' + Object.entries(values).map(([key,title]) =>
    '<option value="' + key + '"' + (value === key ? ' selected' : '') + '>' + escape(title) + '</option>').join('') + '</select>';
  const account = () => RP17.active() && RP17.uid;
  const fileKey = id => 'library17:' + id;
  let assigned, assignedGroup, central=[], centralLoaded=false, centralTask, loadedAt=0, adminRows=[];
  function https(value) {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
    } catch { return ''; }
  }
  function roundTrip(event, fn) {
    const form = event.currentTarget, status = form.querySelector('[role=status]'), submit = form.querySelector('button');
    if (submit.disabled) return;
    submit.disabled = true;
    fn(form).catch(error => {
      if (form.isConnected) status.textContent = error.message || 'Der Eintrag konnte nicht gespeichert werden.';
    }).finally(() => { submit.disabled = false; });
  }
  const input = (row,key,title,type='text',extra='') => '<label>' + title + '<input name="' + key + '" type="' + type +
    '" value="' + escape(row[key]) + '" ' + extra + '></label>';
  function fields(row, admin) {
    const types = Object.fromEntries(knownTypes.filter(key=>!admin || key!=='note').map(key=>[key,labels[key]]));
    return '<label>Art' + select('kind',types,row.kind || 'link') + '</label>' +
      input(row,'title','Titel oder vollständiger Name','text','required maxlength="160"') +
      input(row,'category','Kategorie (optional)','text','maxlength="80"') +
      input(row,'url','HTTPS-Adresse (für Link)','url','maxlength="500"') +
      '<details><summary>Kontaktdaten</summary><div class="rp17-fields">' +
      ['firstName','lastName','role','organization','phone','mobile','fax','email','address'].map((key,i)=>
        input(row,key,['Vorname','Nachname','Funktion','Organisation','Telefon','Mobil','Fax','E-Mail','Anschrift'][i],
          key==='email'?'email':['phone','mobile','fax'].includes(key)?'tel':'text','maxlength="200"')).join('') + '</div></details>' +
      '<label>Beschreibung oder persönliche Notiz<textarea name="note" maxlength="1600">' + escape(row.note) + '</textarea></label>' +
      '<label>' + (admin ? 'PDF-Datei bis 2 MiB' : 'Foto oder PDF bis 10 MiB') + '<input name="file" type="file" accept="' +
      (admin ? '.pdf,application/pdf' : '.jpg,.jpeg,.png,.heic,.heif,.pdf') + '"></label>' +
      (admin ? '<label>Sichtbar für' + select('scope',{all:'Alle freigeschalteten Benutzer',DEB:'DEB',BEV:'BEV'},row.scope || 'all') +
        '</label>' + input({...row,position:row.position??20},'position','Sortierreihenfolge','number','min="0" max="9999"') +
        '<label class="rp17-check"><input name="published" type="checkbox"' + (row.published?' checked':'') + '> Freigegeben</label>' :
        '<label class="rp17-check"><input name="favorite" type="checkbox"' + (row.favorite?' checked':'') + '> Favorit</label>') +
      '<p role="status"></p><button>Speichern</button>';
  }
  function actionLink(value, type, text) {
    const destination = type === 'tel' ? (value || '').replace(/[^+\d]/g,'') :
      /^[^\s@<>?&#]+@[^\s@<>?&#]+\.[^\s@<>?&#]+$/.test(value ?? '') ? value : '';
    return destination ? '<a href="' + type + ':' + escape(destination) + '">' + escape(text + ' ' + value) + '</a>' : '';
  }
  function card(row, mode) {
    const key = quote(row.id), url = https(row.url);
    const doc = row.hasFile || row.fileName;
    return '<article class="card" data-library-row data-category-name="' + escape(row.category||'') + '"><small>' + escape([row.category,labels[row.kind],mode==='admin'&&!row.published?'Ausgeblendet':''].filter(Boolean).join(' · ')) +
      '</small><h3>' + escape(row.title) + '</h3>' +
      (row.kind==='contact' ? '<p>' + escape([row.role,row.organization,row.address,row.fax && 'Fax '+row.fax].filter(Boolean).join(' · ')) +
        '</p><div class="row">' + [actionLink(row.phone,'tel','Telefon'),actionLink(row.mobile,'tel','Mobil'),actionLink(row.email,'mailto','E-Mail')].join(' ') + '</div>' : '') +
      (row.note ? '<p style="white-space:pre-line">' + escape(row.note) + '</p>' : '') +
      '<div class="row">' + (url && row.kind==='link' ? '<a href="' + escape(url) + '" target="_blank" rel="noopener noreferrer">Link öffnen</a>' : '') +
      (doc ? '<button class="secondary" onclick="RefProLibrary.showFile(' + key + ',' + (mode==='own') + ')">Dokument öffnen</button>' : '') +
      (mode==='central' ? '' : '<button class="secondary" onclick="RefProLibrary.' + (mode==='admin'?'adminEdit':'edit') + '(' + key + ')">Bearbeiten</button>' +
        '<button class="secondary" onclick="RefProLibrary.remove(' + key + ',' + (mode==='admin') + ')">Löschen</button>') +
      '</div>' + (row.fileName && mode==='own' ? RP17.fileStatus(fileKey(row.id)) : '') + '</article>';
  }
  function filteredRows(rows,mode) {
    return rows.slice().sort((a,b)=>Number(Boolean(b.favorite))-Number(Boolean(a.favorite)) ||
      Number(a.position ?? 0)-Number(b.position ?? 0) || a.title.localeCompare(b.title,'de')).map(row=>card(row,mode)).join('');
  }
  function draw() {
    const root = document.querySelector('[data-library-central]');
    if (!root || assigned !== account()) return;
    root.innerHTML = centralLoaded ? filteredRows(central.filter(row=>row.published), 'central') || '<p class="muted">Keine freigegebenen Einträge.</p>' :
      '<p class="muted">Zentrale Unterlagen sind gerade nicht verfügbar.</p>';
    const input=root.closest('section')?.querySelector('input[type=search]');
    if (input) search(input);
  }
  function panel() {
    const uid = account();
    if (!uid) return '';
    const group=db.profile.association ?? '';
    if (assigned !== uid || assignedGroup !== group) {
      assigned=uid; assignedGroup=group; central=[]; centralLoaded=false; centralTask=null; loadedAt=0;
    }
    if (!centralTask && Date.now()-loadedAt>60_000) {
      loadedAt=Date.now();
      centralTask = RefProAuth.request('rp17_library_list').then(rows=>{
      if (assigned===uid && assignedGroup===group && account()===uid) { central=Array.isArray(rows)?rows:[]; centralLoaded=true; draw(); }
    }).catch(()=>{ if (assigned===uid && assignedGroup===group) {central=[];centralLoaded=false;draw();} }).finally(()=>{ if (assigned===uid && assignedGroup===group) centralTask=null; });
    }
    queueMicrotask(()=>{const input=document.querySelector('#rp-private-library input[type=search]');if(input)search(input)});
    return '<section class="card" id="rp-private-library"><h2>Dokumente &amp; Links</h2>' +
      '<label>Einträge suchen<input type="search" oninput="RefProLibrary.search(this)"></label><label>Kategorie<select data-category onchange="RefProLibrary.search(this)"><option value="">Alle Kategorien</option></select></label><h3>Verbandsunterlagen und Kontakte</h3>' +
      '<div data-library-central>' + (centralLoaded ? filteredRows(central.filter(row=>row.published),'central') || '<p>Keine freigegebenen Einträge.</p>' : '<p>Zentrale Einträge werden geladen …</p>') +
      '</div><div class="row"><h3>Meine Unterlagen</h3><button onclick="RefProLibrary.edit()">+ Hinzufügen</button></div>' +
      (filteredRows(db.library17??[],'own') || '<p class="muted">Du hast noch keine persönlichen Einträge.</p>') + '</section>';
  }
  function search(input) {
    const section=input.closest('section'), select=section.querySelector('[data-category]');
    const fold=value=>value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/ß/g,'ss').replace(/([aou])e/g,'$1');
    const value=fold(section.querySelector('input[type=search]').value.trim());
    const rows=[...section.querySelectorAll('[data-library-row]')];
    if(select){
      const current=select.value;
      select.replaceChildren(new Option('Alle Kategorien',''));
      for(const key of [...new Set(rows.map(row=>row.dataset.categoryName).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'de')))
        select.add(new Option(key,key));
      select.value=current;
      if(select.selectedIndex<0)select.selectedIndex=0;
    }
    rows.forEach(row=>{
      row.hidden = Boolean(select?.value && row.dataset.categoryName!==select.value) || !fold(row.textContent).includes(value);
    });
  }
  function edit(identifier = '') {
    if (!account()) return;
    const row = (db.library17??[]).find(item=>item.id===identifier) || {};
    show('<h2>Persönlicher Eintrag</h2><form onsubmit="RefProLibrary.save(event,' + quote(identifier) + ',false)">' +
      fields(row,false) + '<button type="button" class="secondary" onclick="RP17Dialog.dismiss()">Abbrechen</button></form>');
  }
  function values(form, admin) {
    const values=Object.fromEntries(new FormData(form));
    const data=Object.fromEntries(Object.entries(values).filter(([key,value])=>key!=='file' && typeof value==='string')
      .map(([key,value])=>[key,value.trim()]));
    data.url=data.kind==='link'?https(data.url):'';
    if (!data.title || data.kind==='link' && !data.url) throw Error('Bitte gib einen Titel und für Links eine gültige HTTPS-Adresse ein.');
    if (admin) { data.published=form.elements.published.checked; data.position=Number(data.position)||0; }
    else data.favorite=form.elements.favorite.checked;
    return data;
  }
  async function save(event, identifier, admin) {
    event.preventDefault();
    roundTrip(event,async form=>{
      const data=values(form,admin), file=form.elements.file.files[0];
      if (file?.size > limits[admin?'central':'personal']) throw Error('Die Datei überschreitet die angezeigte Größenbegrenzung.');
      if (admin) {
        const payload=file && data.kind==='document' ? await base64(file) : null;
        await RefProAuth.request('rp17_library_save',{p_id:identifier||null,p_content:data,p_attachment:payload});
        await adminLoad();
        return;
      }
      const uid=account(), old=(db.library17??[]).find(row=>row.id===identifier), idValue=identifier||id();
      if (!uid) throw Error('Bitte melde dich erneut an.');
      const prepared=file && data.kind==='document'?await prepareDocument15(file,true):null;
      if (data.kind==='document' && !prepared && !old?.fileName) throw Error('Wähle ein Dokument aus.');
      if (uid!==account()) throw Error('Bitte melde dich erneut an.');
      const files=prepared?[[fileKey(idValue),prepared]]:old?.fileName && data.kind!=='document'?[[fileKey(idValue),undefined]]:[];
      await RP17.savePrivateFiles(files,next=>{
        next.library17=[...(next.library17??[]).filter(row=>row.id!==idValue),{...data,id:idValue,
          ...(data.kind==='document'?{fileName:prepared?.name??old.fileName,type:prepared?.type??old.type}:{})}];
      });
      closeModal();
      render();
    });
  }
  function base64(file) {
    return new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve(String(reader.result).split(',')[1]);
      reader.onerror=()=>reject(Error('Die Datei konnte nicht gelesen werden.'));
      reader.readAsDataURL(file);
    });
  }
  async function showFile(identifier, personal) {
    try {
      const onAdmin=Boolean(document.querySelector('[data-library-admin]'));
      const row=(personal ? db.library17 : onAdmin?adminRows:central)?.find(item=>item.id===identifier);
      if (!row || personal && !account()) return;
      let blob;
      if (personal) blob=await pdfAction('readonly',fileKey(identifier));
      else {
        const content=await RefProAuth.request('rp17_library_download',{p_id:identifier});
        if (typeof content==='string') blob=new Blob([Uint8Array.from(atob(content),char=>char.charCodeAt(0))],{type:'application/pdf'});
      }
      if (!blob) throw Error('Die Datei ist noch nicht verfügbar.');
      const url=URL.createObjectURL(blob);
      if (onAdmin) {
        const anchor=document.createElement('a');
        anchor.href=url;anchor.download=row.title+'.pdf';anchor.click();
        setTimeout(()=>URL.revokeObjectURL(url),60_000);
      } else {
        closeModal(); previewURL15=url;
        show('<h2>' + escape(row.title) + '</h2>' + (blob.type.startsWith('image/') ?
          '<img alt="Vorschau" style="max-width:100%" src="' + url + '">' :
          '<iframe title="PDF-Vorschau" style="width:100%;height:60vh;border:none" src="' + url + '"></iframe>') +
          '<a class="btn" href="' + url + '" download="' + escape(row.fileName || row.title+'.pdf') +
          '">Herunterladen</a>' + (personal && navigator.canShare?.({files:[new File([blob],row.fileName,{type:blob.type})]}) ?
            '<button type="button" class="secondary" onclick="RefProLibrary.share(' + quote(row.id) + ')">Teilen</button>' : '') +
          '<button type="button" class="secondary" onclick="RP17Dialog.dismiss()">Schließen</button>');
      }
    } catch (error) { alert(error.message || 'Die Datei konnte nicht geöffnet werden.'); }
  }
  async function share(identifier) {
    const uid=account();
    const row=(db.library17??[]).find(item=>item.id===identifier);
    if (!uid || !row?.fileName) return;
    try {
      const blob=await pdfAction('readonly',fileKey(identifier));
      if (!blob || uid!==account()) return;
      const files=[new File([blob],row.fileName,{type:blob.type})];
      if (navigator.canShare?.({files})) await navigator.share({files,title:row.title});
    } catch (error) { if (error.name!=='AbortError') alert('Diese Datei konnte nicht geteilt werden.'); }
  }
  async function remove(identifier,admin) {
    if (!confirm('Diesen Eintrag löschen?')) return;
    try {
      if (admin) { await RefProAuth.request('rp17_library_remove',{p_id:identifier}); await adminLoad(); return; }
      const row=(db.library17??[]).find(item=>item.id===identifier);
      if (account() && row && await RP17.removeFiles(row.fileName?[fileKey(identifier)]:[],next=>{
        next.library17=(next.library17??[]).filter(item=>item.id!==identifier);
      })) render();
    } catch (error) { alert(error.message || 'Der Eintrag konnte nicht gelöscht werden.'); }
  }
  async function adminLoad() {
    const root=document.querySelector('[data-library-admin]');
    if (!root) return;
    try {
      const [rows,members]=await Promise.all([RefProAuth.request('rp17_library_list'),RefProAuth.request('rp17_library_access_list')]);
      adminRows=Array.isArray(rows)?rows:[];
      const groups=(members??[]).map(member=>'<fieldset><legend>'+escape(member.name)+'</legend>' + ['DEB','BEV'].map(group=>
        '<label class="rp17-check"><input type="checkbox"' + (member[group.toLowerCase()]?' checked':'') +
        ' onchange="RefProLibrary.authorize(this,' + quote(member.id) + ',' + quote(group) + ')"> ' + group + '</label>').join('') + '</fieldset>');
      root.innerHTML='<details><summary>Verbandseinträge für Konten freigeben</summary>' +
        (groups.join('')||'<p>Keine aktiven Benutzer.</p>') + '</details>' +
        '<button onclick="RefProLibrary.adminEdit()">+ Neuer Eintrag</button><div data-library-edit></div>' +
        '<div>' + filteredRows(adminRows,'admin') + '</div>';
    } catch(error) { root.textContent=error.message||'Die Bibliothek konnte nicht geladen werden.'; }
  }
  async function authorize(control,id,group) {
    const checked=control.checked;
    control.disabled=true;
    try {
      await RefProAuth.request('rp17_library_access_set',{p_user:id,p_association:group,p_enabled:checked});
    } catch (error) {
      control.checked=!checked;
      alert(error.message || 'Die Freigabe konnte nicht geändert werden.');
    } finally { control.disabled=false; }
  }
  function adminEdit(identifier = '') {
    const row=adminRows.find(item=>item.id===identifier)||{};
    const target=document.querySelector('[data-library-edit]');
    target.innerHTML='<form class="card" onsubmit="RefProLibrary.save(event,' + quote(identifier) + ',true)">' + fields(row,true) +
      '<button class="secondary" type="button" onclick="this.closest(\'form\').remove()">Abbrechen</button></form>';
    target.querySelector('[name=title]')?.focus();
  }
  return {panel,search,edit,save,showFile,share,remove,adminLoad,adminEdit,authorize};
})();
