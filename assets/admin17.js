(() => {
  const $ = id => document.getElementById(id);
  const el = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const labels = {
    title: 'Titel', org: 'Verband', season: 'Saison', category: 'Kategorie', language: 'Sprache', version: 'Dokumentversion',
    published: 'Veröffentlicht am', from: 'Gültig ab', to: 'Gültig bis', url: 'Offizielle Dokumentadresse',
    label: 'Wettbewerb / Runde', system: 'Schiedsrichtersystem', h: 'Hauptschiedsrichter €', l: 'Linienrichter €',
    source: 'Offizielle Quelle', verified: 'Satz anhand der angegebenen offiziellen Quelle geprüft', city: 'Ort',
    address: 'Vollständige Adresse', name: 'Name', aliases: 'Alternative Namen', text: 'Nachricht', id: 'Spiel-ID',
    date: 'Spieldatum', time: 'Uhrzeit', league: 'Spielklasse', home: 'Heimteam', away: 'Gastteam',
    hs: 'Tore Heim', as: 'Tore Gast', status: 'Spielstatus', finish: 'Entscheidung', periods: 'Drittelergebnisse'
  };
  const fields = {
    fees: ['label', 'season', 'system', 'h', 'l', 'from', 'to', 'source', 'verified'],
    rules: ['title', 'org', 'season', 'category', 'language', 'version', 'published', 'from', 'to', 'url'],
    venues: ['city', 'address', 'name', 'aliases'],
    messages: ['title', 'text'],
    leagues: ['name'],
    results: ['id', 'date', 'time', 'league', 'home', 'away', 'hs', 'as', 'status', 'finish', 'periods', 'source']
  };
  const types = {
    system: 'number', h: 'number', l: 'number', hs: 'number', as: 'number',
    published: 'date', from: 'date', to: 'date', date: 'date', time: 'time',
    url: 'url', source: 'url', verified: 'checkbox', text: 'textarea'
  };
  const call = RefProAuth.request;
  let section = 'users', ready = false, users = [], hasMore = false, listBusy = false, changed = false;
  let content = null, revision = 0, contentBusy = false;
  const statusLabels = {pending: 'Wartet auf Freischaltung', active: 'Freigeschaltet', blocked: 'Gesperrt'};
  const showError = error => setMessage(error instanceof Error && !('code' in error) ? error.message : RefProAuth.checked(error));
  const setMessage = value => { $('message').textContent = value; };

  async function authorized() {
    try {
      if (!(await RefProAuth.session())) throw Error('Bitte melde dich zuerst in der App an.');
      const profile = await call('rp17_profile');
      if (profile?.status !== 'active' || profile.role !== 'admin') throw Error('Für diesen Bereich brauchst du ein aktives Administratorkonto.');
      $('gate').hidden = true;
      $('admin').hidden = false;
      ready = true;
      return true;
    } catch (error) {
      $('admin').hidden = true;
      $('gate').hidden = false;
      $('gate').textContent = error?.code ? RefProAuth.checked(error) : error.message;
      ready = false;
      return false;
    }
  }

  function userRow(user) {
    const row = el('article', undefined, 'user');
    const info = el('div');
    info.append(el('strong', user.email || user.display_name || user.id), el('small',
      (user.role === 'admin' ? 'Administration' : 'Schiedsrichter') + ' · ' + (statusLabels[user.status] || user.status) +
      (user.created_at ? ' · seit ' + new Date(user.created_at).toLocaleDateString('de-DE', {timeZone: 'Europe/Berlin'}) : '')));
    row.append(info);
    if (user.role === 'referee') {
      const approve = user.status !== 'active';
      const button = el('button', approve ? 'Freischalten' : 'Sperren', approve ? '' : 'secondary');
      button.onclick = async () => {
        if (!confirm((user.email || 'Dieses Konto') + (approve ? ' freischalten?' : ' sperren?'))) return;
        button.disabled = true;
        try {
          const status = approve ? 'active' : 'blocked';
          if (!(await call('rp17_admin_set_status', {p_user: user.id, p_status: status}))) throw Error('Dieses Konto kann nicht geändert werden.');
          user.status = status;
          drawUsers();
          setMessage(approve ? 'Konto freigeschaltet.' : 'Konto gesperrt.');
        } catch (error) { showError(error); }
        finally { button.disabled = false; }
      };
      row.append(button);
    }
    return row;
  }

  function drawUsers() {
    const needle = $('search').value.toLowerCase().trim();
    const list = users.filter(user => [user.email, user.display_name, statusLabels[user.status]].some(value => String(value || '').toLowerCase().includes(needle)));
    $('user-list').replaceChildren(...(list.length ? list.map(userRow) : [el('p', 'Keine passenden Konten.')]));
    $('more').hidden = !hasMore;
  }

  async function loadUsers(more = false) {
    if (!ready || listBusy) return;
    listBusy = true;
    $('more').disabled = $('refresh-users').disabled = true;
    try {
      const rows = await call('rp17_admin_users', {p_after: more ? users.at(-1)?.id ?? null : null});
      users = more ? [...users, ...rows] : rows;
      hasMore = rows.length === 100;
      drawUsers();
    } catch (error) { showError(error); }
    finally { listBusy = false; $('more').disabled = $('refresh-users').disabled = false; }
  }

  function baseUrl(value) {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password && !url.port;
    } catch { return false; }
  }

  function validate(value) {
    if (!RefProData.safeTree(value) || value?.schema !== 'rp-content-15' ||
        typeof value.version !== 'string' || !value.version.trim() || value.version.length > 50 ||
        Object.keys(fields).some(key => !Array.isArray(value[key]) || value[key].length > 5000)) {
      throw Error('Ungültige RefPro-Inhaltsdatei.');
    }
    const error = (kind, position, reason) => { throw Error(kind + ', Eintrag ' + (position + 1) + ' · ' + reason); };
    const text = value => typeof value === 'string' && value.trim().length > 0;
    const validDate = value => !value || /^\d{4}-\d{2}-\d{2}$/.test(value);
    function each(key, name, valid, reason) {
      value[key].forEach((row, i) => { if (!row || !valid(row)) error(name, i, reason); });
    }
    each('fees', 'Gebühren', row => text(row.label) && /^\d{4}\/\d{2}$/.test(row.season || '') &&
      [1, 2, 3, 4].includes(+row.system) && [row.h, row.l].some(value => value != null) &&
      [row.h, row.l].every(value => value === null || typeof value === 'number' && Number.isFinite(value) && value >= 0) &&
      baseUrl(row.source) && validDate(row.from) && validDate(row.to) && !(row.from && row.to && row.from > row.to),
    'Wettbewerb, Saison, System, Betrag und gültige HTTPS-Quelle ergänzen.');
    for (const [index, a] of value.fees.entries()) {
      if (a.verified !== true) continue;
      if (value.fees.slice(0, index).some(b => b.verified === true && a.label.trim() === b.label.trim() &&
        a.season === b.season && +a.system === +b.system && (a.from || '') <= (b.to || '9999') && (b.from || '') <= (a.to || '9999'))) {
        error('Gebühren', index, 'Die Gültigkeit überschneidet sich mit einem bestätigten Satz für dasselbe System.');
      }
    }
    each('rules', 'Regelwerke', row => text(row.title) && baseUrl(row.url), 'Titel und HTTPS-Dokumentadresse ergänzen.');
    each('venues', 'Eishallen', row => text(row.city) && text(row.address) && !['km', 'travelTime', 'departure'].some(key => key in row),
      'Ort und öffentliche Hallenadresse ergänzen.');
    each('messages', 'Mitteilungen', row => text(row.title) && text(row.text), 'Titel und Nachricht ergänzen.');
    each('leagues', 'Spielklassen', text, 'Namen ergänzen.');
    each('results', 'Ergebnisse', row => row.date && validDate(row.date) && baseUrl(row.source) && [row.league, row.home, row.away].every(text) &&
      ['Beendet', 'Läuft', 'Geplant', 'Abgesagt', 'Unterbrochen', 'Verschoben', 'Abgebrochen'].includes(row.status) &&
      (row.status !== 'Beendet' || [row.hs, row.as].every(value => Number.isInteger(value) && value >= 0)),
    'Datum, Wettbewerb, Teams, Quelle und Status mit gültigem Endstand ergänzen.');
    return value;
  }

  function rowFor(kind, item, index, expand) {
    const box = el('details', undefined, 'content-row');
    const title = el('summary', (typeof item === 'string' ? item :
      item.title || item.label || item.city || [item.home, item.away].filter(Boolean).join(' – ')) || 'Neuer Eintrag');
    if (kind === 'fees' && item.label) title.textContent += ' · ' + item.season + ' · ' + item.system + 'er-System' +
      (item.verified ? '' : ' · Quellenprüfung ausstehend');
    box.open = expand === index;
    box.append(title);
    const group = el('div', undefined, 'fields');
    for (const key of fields[kind]) {
      const type = types[key] || 'text';
      const label = el('label', labels[key], key === 'text' || ['source', 'url', 'address'].includes(key) ? 'wide' : '');
      const input = el(type === 'textarea' ? 'textarea' : 'input');
      if (input.tagName === 'INPUT') input.type = type;
      if (type === 'number') { input.min = '0'; input.step = ['h', 'l'].includes(key) ? '0.01' : '1'; }
      const value = kind === 'leagues' ? item : item[key];
      if (type === 'checkbox') input.checked = value === true;
      else input.value = Array.isArray(value) ? value.join(', ') : value ?? '';
      input.oninput = () => {
        const entered = type === 'checkbox' ? input.checked : type === 'number' ? (input.value ? Number(input.value) : null) :
          key === 'aliases' ? input.value.split(',').map(value => value.trim()).filter(Boolean) : input.value;
        if (kind === 'leagues') content.leagues[index] = entered;
        else {
          item[key] = entered;
          if (kind === 'fees' && ['label', 'season', 'system', 'h', 'l', 'from', 'to', 'source'].includes(key)) {
            item.verified = false;
            group.querySelector('input[type=checkbox]').checked = false;
          }
        }
        changed = true;
      };
      label.append(input);
      group.append(label);
    }
    const remove = el('button', 'Eintrag entfernen', 'secondary');
    remove.onclick = () => {
      if (!confirm('Diesen Eintrag aus dem Entwurf entfernen?')) return;
      content[kind].splice(index, 1);
      changed = true;
      drawContent();
    };
    box.append(group, remove);
    return box;
  }

  function drawContent(expand = -1) {
    const kind = $('kind').value;
    $('version').value = content.version;
    $('content-details').textContent = (revision ? 'Cloud-Revision ' + revision : 'Ausgangsdaten aus dem Projekt') +
      ' · ' + content[kind].length + ' Einträge' +
      (kind === 'fees' ? '. Automatische Vorschläge verwenden bestätigte Sätze.' : '.');
    $('rows').replaceChildren(...content[kind].map((row, index) => rowFor(kind, row, index, expand)));
  }

  async function loadContent(force = false) {
    if (!ready || contentBusy || (force && changed && !confirm('Entwurf verwerfen und veröffentlichte Inhalte laden?'))) return;
    contentBusy = true;
    try {
      const published = await call('rp17_get_content');
      revision = published.revision;
      if (published.value) content = validate(published.value);
      else {
        const response = await fetch('../data/content.json', {cache: 'no-store'});
        if (!response.ok) throw Error('Ausgangsinhalte konnten nicht geladen werden.');
        content = validate(await response.json());
      }
      changed = false;
      drawContent();
    } catch (error) { showError(error); }
    finally { contentBusy = false; }
  }

  async function publish() {
    if (!ready || contentBusy || !content) return;
    try {
      validate(content);
      if (!confirm('Diese Inhalte für alle freigeschalteten Konten veröffentlichen?')) return;
      contentBusy = true;
      $('publish').disabled = true;
      const result = await call('rp17_publish', {p_revision: revision, p_value: content});
      if (result.conflict) throw Error('Seit dem Laden wurden Inhalte veröffentlicht. Exportiere deinen Entwurf und gleiche ihn mit der aktuellen Revision ab.');
      revision = result.revision;
      changed = false;
      drawContent();
      setMessage('Inhalte veröffentlicht. Revision ' + revision + '.');
    } catch (error) { showError(error); }
    finally { contentBusy = false; $('publish').disabled = false; }
  }

  async function loadStatus() {
    if (!ready) return;
    $('refresh-status').disabled = true;
    const list = $('status-list');
    const number = value => Number(value || 0).toLocaleString('de-DE');
    const entries = [];
    const panel = el('dl', undefined, 'status-grid');
    const add = (title, value) => {
      const box = el('div');
      box.append(el('dt', title), el('dd', value));
      entries.push(box);
    };
    try {
      const [db, worker] = await Promise.allSettled([call('rp17_admin_status'), RefProAuth.service('health')]);
      if (db.status === 'fulfilled') {
        add('Supabase', 'Erreichbar');
        add('Benutzerkonten', number(db.value.users));
        add('Private Speicherobjekte', number(db.value.documents));
        add('Privater Speicher', number((db.value.bytes / 1024 / 1024).toFixed(2)) + ' MiB');
      } else add('Supabase', RefProAuth.checked(db.reason));
      if (worker.status === 'fulfilled') {
        const {routing, deb, quotas, routingMetrics, browserRun} = worker.value;
        add('Routing', routing ? 'Eingerichtet' : 'Nicht eingerichtet');
        add('DEB LIVE', deb ? 'Eingerichtet' : 'Nicht eingerichtet');
        const names = {address: 'Adressvorschläge', route: 'Routingabrufe', deb: 'DEB-Abrufe', calendar: 'Kalenderabrufe'};
        for (const [key, quota] of Object.entries(quotas ?? {})) {
          if (!names[key] || !Number.isInteger(quota?.used) || !Number.isInteger(quota.limit)) continue;
          add(names[key] + ' (RefPro, pro UTC-Tag)', number(quota.used) + ' / ' + number(quota.limit) + ' · ' +
            number(Math.max(0, quota.limit - quota.used)) + ' frei');
        }
        for (const [key, name] of [['geocoding', 'HeiGIT-Adresssuche'], ['directions', 'HeiGIT-Routing']]) {
          const metrics = routingMetrics?.[key];
          if (!metrics || !routing) continue;
          add(name + ' · Anfragen von RefPro (UTC-Tag)', number(metrics.requests));
          const quota = metrics.providerQuota;
          if (quota) {
            const observed = new Date(quota.observedAt).toLocaleTimeString('de-DE', {hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin'});
            add(name + ' · Kontingent laut Anbieter', number(quota.limit - quota.remaining) + ' / ' + number(quota.limit) +
              ' · ' + number(quota.remaining) + ' frei · Stand ' + observed);
          } else add(name + ' · Kontingent laut Anbieter', 'Keine aktuellen Anbieterdaten');
        }
        if (browserRun) {
          const time = seconds => Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0') + ' Min.';
          const states = {
            available: 'Verfügbar', exhausted: 'Tageslimit erreicht', reserve: 'Tägl. Sicherheitsreserve erreicht',
            unavailable: 'Kontingent nicht prüfbar', rate: 'Sitzungslimit · kurze Wartezeit', inFlight: 'DEB-Abruf läuft'
          };
          const retry = browserRun.retryAt ? ' · bis ' + new Date(browserRun.retryAt).toLocaleString('de-DE', {
            day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin'
          }) : '';
          add('Browser Run · Status', (states[browserRun.state] || 'Unbekannt') + retry);
          add('Browser Run · Heute (UTC)', browserRun.usedSeconds == null ? 'Nicht verfügbar' :
            time(browserRun.usedSeconds) + ' / ' + time(browserRun.limitSeconds));
          if (browserRun.activeSessions != null) {
            add('Browser Run · Aktive Sitzungen', browserRun.activeSessions + ' / ' + browserRun.maximumSessions);
          }
        }
      } else add('RefPro-Dienst', worker.reason.message);
      panel.append(...entries);
      list.replaceChildren(panel);
    } finally { $('refresh-status').disabled = false; }
  }

  document.querySelectorAll('nav button').forEach(button => button.onclick = () => {
    section = button.dataset.section;
    document.querySelectorAll('nav button').forEach(item => item.setAttribute('aria-pressed', String(item === button)));
    for (const name of ['users', 'content', 'status']) $(name).hidden = name !== section;
    setMessage('');
    if (section === 'content' && !content) loadContent();
    if (section === 'status') loadStatus();
  });
  $('search').oninput = drawUsers;
  $('refresh-users').onclick = () => loadUsers();
  $('more').onclick = () => loadUsers(true);
  $('refresh-status').onclick = loadStatus;
  $('kind').onchange = () => { if (content) drawContent(); };
  $('version').oninput = () => { if (content) { content.version = $('version').value.trim(); changed = true; } };
  $('reload').onclick = () => loadContent(true);
  $('publish').onclick = publish;
  $('add').onclick = () => {
    if (!content) return;
    const kind = $('kind').value;
    content[kind].push(kind === 'leagues' ? '' : kind === 'fees' ? {h: null, l: null, verified: false} : {});
    changed = true;
    drawContent(content[kind].length - 1);
    $('rows').lastElementChild.querySelector('input')?.focus();
  };
  $('export').onclick = () => {
    if (!content) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(content, null, 2)], {type: 'application/json'}));
    const link = el('a');
    link.href = url;
    link.download = 'refpro-inhalte.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  $('import').onchange = async event => {
    const input = event.target;
    if (!input.files[0]) return;
    try {
      if (changed && !confirm('Aktuellen Entwurf durch diese Datei ersetzen?')) return;
      content = validate(JSON.parse(await input.files[0].text()));
      changed = true;
      drawContent();
      setMessage('Entwurf geladen. Prüfe die Daten vor der Veröffentlichung.');
    } catch (error) { showError(error); }
    finally { input.value = ''; }
  };
  addEventListener('beforeunload', event => { if (changed) event.preventDefault(); });
  RefProAuth.client.auth.onAuthStateChange(event => {
    if (event === 'SIGNED_OUT') setTimeout(authorized, 0);
  });
  authorized().then(ok => { if (ok) loadUsers(); });
})();
