globalThis.RefProProfile = (() => {
  const avatars = {referee:'Schiedsrichter',head:'Hauptschiedsrichter',line:'Linienrichter',whistle:'Pfeife',
    helmet:'Helm',skates:'Schlittschuhe',puck:'Puck',rink:'Spielfeld'};
  const escape = value => String(value).replace(/[&<>"']/g,char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
  const pendingKey = 'refpro18-pending-avatar';
  const expires = 30 * 86400_000;
  const accepted = value => typeof value === 'string' && (value === '' || Object.hasOwn(avatars,value) ||
    value.length <= 96000 && /^data:image\/jpeg;base64,\/[\w+/=]+$/.test(value));
  const firstName = profile => String(profile?.givenName17 || profile?.name || '').trim().split(/\s+/)[0];
  const initials = profile => String(profile?.name || firstName(profile)).trim().split(/\s+/).slice(0,2)
    .map(word => [...word][0] || '').join('').toLocaleUpperCase('de-DE') || 'RP';
  function picture(value, profile, prefix = './') {
    const src = Object.hasOwn(avatars,value) ? prefix + 'assets/avatars/' + value + '.png' : accepted(value) ? value : '';
    return src ? `<img alt="" src="${src}" width="36" height="36">` : `<span aria-hidden="true">${escape(initials(profile))}</span>`;
  }
  function setTheme(theme) {
    const dark=theme!=='light';
    document.documentElement.dataset.theme=dark?'dark':'light';
    document.querySelector('meta[name=theme-color]')?.setAttribute('content',dark?'#15191e':'#ffffff');
    const toggle=document.querySelector('[data-theme-toggle]');
    if(toggle){
      toggle.textContent=dark?'☀':'☾';
      toggle.setAttribute('aria-label',dark?'Hellmodus einschalten':'Dunkelmodus einschalten');
    }
  }
  if(typeof document!=='undefined'){
    let theme='dark';
    try{theme=localStorage.getItem('refpro-theme19')||theme}catch{}
    setTheme(theme);
  }
  function header(profile, admin = false) {
    const mount = document.querySelector('[data-refpro-header]');
    if (!mount) return;
    const prefix = admin ? '../' : './';
    const logo = `<img src="${prefix}icon-192.png?v=official-1" alt="" width="34" height="34">`;
    if (!mount.querySelector('.rp18-home')) mount.innerHTML = (admin ?
      `<a class="rp18-home" aria-label="Zur App" href="../">${logo}</a>` :
      `<button class="rp18-home" type="button" aria-label="Zur Übersicht" onclick="RefProProfile.go('Home')">${logo}</button>`) +
      '<div class="rp18-brand"><strong>Ref<span>Pro</span></strong><small data-header-caption></small></div><button type="button" data-theme-toggle></button><div data-header-profile></div>';
    const toggle=mount.querySelector('[data-theme-toggle]');
    toggle.onclick=()=>{
      const next=document.documentElement.dataset.theme==='dark'?'light':'dark';
      setTheme(next);
      try{localStorage.setItem('refpro-theme19',next)}catch{}
    };
    setTheme(document.documentElement.dataset.theme);
    const caption = mount.querySelector('[data-header-caption]');
    const icon = mount.querySelector('[data-header-profile]');
    const name = firstName(profile);
    caption.textContent = name ? 'Schiedsrichter ' + name : (admin ? 'Administration' : 'EISHOCKEY') + ' · 0.18.0-rc.10';
    const content = profile ? (admin ? `<a class="rp18-profile-icon" href="../#profil" aria-label="Mein Profil">${picture(profile.avatar18,profile,prefix)}</a>` :
      `<button class="rp18-profile-icon" type="button" aria-label="Mein Profil" onclick="RefProProfile.go('Profil')">${picture(profile.avatar18,profile)}</button>`) : '';
    if (icon.dataset.content !== content) { icon.dataset.content = content; icon.innerHTML = content; }
  }
  function navigate(target) {
    if ($('#modal').open) {
      if (!RP17Dialog.confirmDiscard()) return;
      closeModal();
    }
    if (!RP17.nowActive) return;
    go(target);
  }
  function picker(profile = {}) {
    const value = accepted(profile.avatar18) ? profile.avatar18 : '';
    return `<section class="rp18-avatar-picker" data-avatar-picker><input type="hidden" name="avatar18" value="${escape(value)}">
      <div class="rp18-avatar-toolbar"><span class="rp18-profile-icon" data-avatar-preview>${picture(value,profile)}</span>
      <button type="button" class="secondary" onclick="RefProProfile.select(this,'')">Initialen verwenden</button></div>
      <div class="rp18-avatar-grid" aria-label="Avatare">${Object.entries(avatars).map(([id,label]) => `<button type="button" aria-label="${label}" aria-pressed="${value===id}" data-avatar-option="${id}" onclick="RefProProfile.select(this,'${id}')">${picture(id,profile)}</button>`).join('')}</div>
      <div class="rp17-fields"><label>Foto auswählen<input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif" onchange="RefProProfile.choose(this)"></label>
      <label>Kamera verwenden<input type="file" accept="image/*" capture="user" onchange="RefProProfile.choose(this)"></label></div>
      <fieldset data-avatar-crop hidden><legend>Bildausschnitt</legend>
        <label>Zoom<input data-avatar-zoom type="range" min="1" max="3" step="0.05" value="1" oninput="RefProProfile.crop(this)"></label>
        <label>Horizontal<input data-avatar-x type="range" min="0" max="1" step="0.02" value="0.5" oninput="RefProProfile.crop(this)"></label>
        <label>Vertikal<input data-avatar-y type="range" min="0" max="1" step="0.02" value="0.5" oninput="RefProProfile.crop(this)"></label>
      </fieldset><p role="status" data-avatar-message></p></section>`;
  }
  const sources = new WeakMap();
  function showValue(picker, value) {
    picker.querySelector('[name=avatar18]').value = value;
    picker.querySelector('[data-avatar-preview]').innerHTML = picture(value, typeof db === 'undefined' ? {} : db.profile);
    for (const button of picker.querySelectorAll('[data-avatar-option]')) button.setAttribute('aria-pressed',String(button.dataset.avatarOption === value));
  }
  function select(button,value) {
    const picker = button.closest('[data-avatar-picker]');
    sources.delete(picker);
    picker.querySelector('[data-avatar-crop]').hidden = true;
    picker.querySelector('[data-avatar-message]').textContent = '';
    for (const file of picker.querySelectorAll('input[type=file]')) file.value = '';
    showValue(picker,value);
  }
  function crop(input) {
    const picker = input.closest('[data-avatar-picker]');
    const source = sources.get(picker);
    if (!source?.image) return;
    const {image} = source;
    const size = Math.min(image.naturalWidth,image.naturalHeight)/Number(picker.querySelector('[data-avatar-zoom]').value);
    const x = (image.naturalWidth-size)*Number(picker.querySelector('[data-avatar-x]').value);
    const y = (image.naturalHeight-size)*Number(picker.querySelector('[data-avatar-y]').value);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const context = canvas.getContext('2d');
    context.fillStyle = '#eaf2ff'; context.fillRect(0,0,256,256);
    context.drawImage(image,x,y,size,size,0,0,256,256);
    let value = canvas.toDataURL('image/jpeg',.84);
    if (!accepted(value)) value = canvas.toDataURL('image/jpeg',.57);
    if (!accepted(value)) throw Error('Das Foto lässt sich nicht ausreichend verkleinern.');
    showValue(picker,value);
  }
  async function choose(input) {
    const file = input.files[0];
    if (!file) return;
    const picker = input.closest('[data-avatar-picker]');
    const message = picker.querySelector('[data-avatar-message]');
    const form = input.form, submit = form?.querySelector('button:not([type=button])');
    const request = {};
    sources.set(picker,request);
    if (submit) submit.disabled = true;
    let url;
    try {
      if (file.size > 12*1024*1024) throw Error('Das Foto darf bis zu 12 MB groß sein.');
      const head = new Uint8Array(await file.slice(0,24).arrayBuffer());
      const brand = String.fromCharCode(...head.slice(8,12));
      const imageType = head[0]===255 && head[1]===216 || head[0]===137 && String.fromCharCode(...head.slice(1,4))==='PNG' ||
        String.fromCharCode(...head.slice(0,4))==='RIFF' && String.fromCharCode(...head.slice(8,12))==='WEBP' ||
        String.fromCharCode(...head.slice(4,8))==='ftyp' && /^(heic|heix|hevc|heim|mif1|msf1)$/.test(brand);
      if (!imageType) throw Error('Wähle ein JPEG-, PNG-, WebP- oder HEIC-Foto.');
      url = URL.createObjectURL(file);
      const image = new Image(); image.src = url;
      await image.decode().catch(() => { throw Error('Dieses Foto kann hier nicht geöffnet werden. Wähle auf diesem Gerät ein JPEG- oder PNG-Foto.'); });
      if (sources.get(picker) !== request) return;
      if (!image.naturalWidth || image.naturalWidth * image.naturalHeight > 64000000) throw Error('Die Bildauflösung ist zu groß.');
      request.image = image;
      for (const slider of picker.querySelectorAll('[data-avatar-crop] input')) slider.value = slider.hasAttribute('data-avatar-zoom') ? 1 : .5;
      picker.querySelector('[data-avatar-crop]').hidden = false;
      crop(input);
      message.textContent = 'Der Ausschnitt ist bereit.';
    } catch (error) {
      if (sources.get(picker) !== request) return;
      sources.delete(picker);
      input.value = '';
      picker.querySelector('[data-avatar-crop]').hidden = true;
      message.textContent = error.message || 'Das Foto kann nicht geöffnet werden.';
    } finally {
      if (url) URL.revokeObjectURL(url);
      if (submit) submit.disabled = false;
    }
  }
  function edit() {
    if (!RP17.mayNavigate()) return;
    show(`<h2>Profilbild bearbeiten</h2><form onsubmit="RefProProfile.save(event)">${picker(db.profile)}<div class="row"><button>Speichern</button><button type="button" class="secondary" onclick="RP17Dialog.dismiss()">Abbrechen</button></div></form>`);
  }
  function save(event) {
    event.preventDefault();
    const form = event.target;
    const value = new FormData(form).get('avatar18');
    if (!accepted(value) || !RP17.storeProfile({avatar18:value})) {
      form.querySelector('[data-avatar-message]').textContent = 'Das Profilbild konnte nicht gespeichert werden.';
      return;
    }
    closeModal(); render();
  }
  function stage(email, value) {
    if (!value || !accepted(value)) return;
    try { localStorage.setItem(pendingKey,JSON.stringify({email:email.toLowerCase(),value,until:Date.now()+expires})); } catch {}
  }
  function restore(email) {
    try {
      const draft = JSON.parse(localStorage.getItem(pendingKey));
      if (!draft) return;
      if (draft.until < Date.now()) { localStorage.removeItem(pendingKey); return; }
      if (email?.toLowerCase() !== draft.email) return;
      if (!accepted(draft.value) || db.profile.avatar18) localStorage.removeItem(pendingKey);
      else if (RP17.storeProfile({avatar18:draft.value})) { localStorage.removeItem(pendingKey); return true; }
    } catch {}
  }
  return {header,go:navigate,edit,save,picker,select,choose,crop,stage,restore,firstName,accepted};
})();
