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
    source: 'Offizielle Quelle', sourceNote: 'Dokumentabschnitt und Seite', phase: 'Wettbewerbsphase', verified: 'Satz anhand der angegebenen offiziellen Quelle geprüft', city: 'Ort',
    address: 'Vollständige Adresse', name: 'Name', aliases: 'Alternative Namen', text: 'Nachricht', id: 'Spiel-ID', clubId: 'Stabile Vereinskennung', leagues: 'Spielklassen (mit Komma trennen)', arena: 'Eishalle',
    rights: 'Nachweis der Nutzungsberechtigung', logoApproved: 'Nutzung dieses Logos ist geklärt', logoSource: 'Offizielle Logoquelle',
    logoGrant: 'Geltungsbereich der Logofreigabe', logoAsset: 'Direkter DEB-LIVE-Bildlink', logoDisabled: 'Logo für diesen Verein ausblenden',
    excludedAliases: 'Beim Abgleich ignorierte Mannschaftsnamen (mit Komma trennen)', arenaIds: 'Hallenkennungen (mit Komma trennen)',
    statisticsName17:'Vereinsname in der Statistik', localityAliases17:'Alternative Ortsbezeichnungen', venueId: 'Stabile Hallenkennung', venueSource: 'Offizieller Beleg für die Spielstätte', addressVerified: 'Hallenadresse mit offizieller Quelle geprüft',
    venueStreet:'Straße', venueHouseNumber:'Hausnummer', venuePostalCode:'Postleitzahl', venueCountry:'Land',
    date: 'Spieldatum', time: 'Uhrzeit', league: 'Spielklasse', home: 'Heimteam', away: 'Gastteam',
    hs: 'Tore Heim', as: 'Tore Gast', status: 'Spielstatus', finish: 'Entscheidung', periods: 'Drittelergebnisse'
  };
  const fields = {
    fees: ['label', 'season', 'phase', 'system', 'h', 'l', 'from', 'to', 'version', 'source', 'sourceNote', 'verified'],
    rules: ['title', 'org', 'season', 'category', 'language', 'version', 'published', 'from', 'to', 'url'],
    clubs: ['clubId', 'name', 'statisticsName17', 'aliases', 'excludedAliases', 'leagues', 'city', 'arenaIds', 'arena', 'address', 'source', 'logoSource', 'logoAsset', 'logoGrant', 'rights', 'logoApproved', 'logoDisabled'],
    venues: ['venueId', 'name', 'aliases', 'localityAliases17', 'venueStreet', 'venueHouseNumber', 'venuePostalCode', 'city', 'venueCountry', 'venueSource', 'source', 'addressVerified'],
    messages: ['title', 'text'],
    leagues: ['name'],
    results: ['id', 'date', 'time', 'league', 'home', 'away', 'hs', 'as', 'status', 'finish', 'periods', 'source']
  };
  const types = {
    system: 'number', h: 'number', l: 'number', hs: 'number', as: 'number',
    published: 'date', from: 'date', to: 'date', date: 'date', time: 'time',
    url: 'url', source: 'url', venueSource: 'url', logoSource: 'url', logoAsset: 'url', logoGrant: 'select',
    verified: 'checkbox', logoApproved: 'checkbox', logoDisabled: 'checkbox', text: 'textarea'
  };
  const call = RefProAuth.request;
  let section = 'users', ready = false, users = [], hasMore = false, listBusy = false, changed = false;
  let content = null, revision = 0, contentBusy = false;
  const statusLabels = {pending: 'Wartet auf Freischaltung', active: 'Freigeschaltet', blocked: 'Gesperrt'};
  const showError = error => setMessage(error instanceof Error && !('code' in error) ? error.message : RefProAuth.checked(error));
  const setMessage = value => { $('message').textContent = value; };

  RefProProfile.header(null,true);
  async function authorized() {
    try {
      if (!(await RefProAuth.session())) throw Error('Bitte melde dich zuerst in der App an.');
      const profile = await call('rp17_profile');
      if (profile?.status !== 'active' || profile.role !== 'admin') throw Error('Für diesen Bereich brauchst du ein aktives Administratorkonto.');
      $('gate').hidden = true;
      $('admin').hidden = false;
      ready = true;
      RP17BetaAdmin.setup(profile,loadUsers);
      call('rp17_pull').then(response => RefProProfile.header(response?.snapshot?.db?.profile || {name:profile.display_name},true)).catch(() =>
        RefProProfile.header({name:profile.display_name},true));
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
    const name = user.display_name?.trim();
    const label = name || user.email || 'Benutzerkonto';
    const identity = el('div', undefined, 'admin-user-identity');
    const initials = Array.from((name || user.email?.split('@')[0] || 'Konto').trim()
      .split(/[\s._-]+/).filter(Boolean).slice(0, 2).map(part => Array.from(part)[0]).join('')).join('');
    const avatar = el('span', initials.toLocaleUpperCase('de-DE'), 'admin-user-avatar');
    avatar.setAttribute('aria-hidden', 'true');
    const info = el('div');
    info.append(el('strong', label));
    if (name && user.email) info.append(el('small', user.email));
    const tags = el('div', undefined, 'admin-user-tags');
    const status = el('span', statusLabels[user.status] || 'Status unbekannt', 'admin-tag');
    status.dataset.accountState = user.status;
    tags.append(el('span', RP17BetaAdmin.roles[user.role] || 'Schiedsrichter', 'admin-tag'), status);
    if (user.deletion_requested) tags.append(el('span', 'Löschung beantragt', 'admin-tag'));
    if (user.usage181) {
      const m=user.usage181;
      const seen=new Date(m.last_seen).toLocaleString('de-DE',{timeZone:'Europe/Berlin',dateStyle:'short',timeStyle:'short'});
      info.append(el('small',m.opens+' Aufrufe · '+m.days+ ' von '+usageDays+' Tagen · zuletzt '+seen+' Uhr (Berlin)'));
    } else if (user.usage181===null) info.append(el('small','Keine Aufrufe im gewählten Zeitraum'));
    info.append(tags);
    identity.append(avatar, info);
    row.append(identity);

    const beta = RP17BetaAdmin.available();
    const canChange = !user.protected && !user.deletion_requested && (beta ? user.role !== 'admin' : user.role === 'referee');
    const action = () => {
      const approve = user.status !== 'active';
      const text = user.status === 'blocked' ? 'Entsperren' : approve ? 'Freischalten' : 'Sperren';
      const button = el('button', text, 'secondary');
      button.type = 'button';
      button.onclick = async () => {
        if (!confirm(label + ' ' + text.toLocaleLowerCase('de-DE') + '?')) return;
        button.disabled = true;
        try {
          const status = approve ? 'active' : 'blocked';
          if (!(await call('rp17_admin_set_status', {p_user: user.id, p_status: status}))) throw Error('Dieses Konto kann nicht geändert werden.');
          user.status = status;
          drawUsers();
          if (beta) await RP17BetaAdmin.load();
          setMessage(approve ? 'Konto freigeschaltet.' : 'Konto gesperrt.');
        } catch (error) { showError(error); }
        finally { button.disabled = false; }
      };
      return button;
    };
    if (beta) {
      const menu = el('details', undefined, 'admin-user-menu');
      const trigger = el('summary', 'Aktionen');
      trigger.setAttribute('aria-label', 'Aktionen für ' + label);
      const list = el('div', undefined, 'admin-user-menu-list');
      const detail = el('button', 'Kontodetails', 'secondary');
      detail.type = 'button';
      detail.onclick = () => {
        menu.open = false;
        trigger.focus();
        RP17BetaAdmin.account(user);
      };
      list.append(detail);
      if (canChange) list.append(action());
      menu.append(trigger, list);
      row.append(menu);
    } else if (canChange) row.append(action());
    return row;
  }

  function searchKey(value) {
    return String(value || '').toLocaleLowerCase('de-DE').normalize('NFD').replace(/\p{M}/gu, '').replace(/ß/g, 'ss');
  }

  function drawUsers() {
    const terms = searchKey($('search').value).trim().split(/\s+/);
    const role = $('account-role').value, status = $('account-status').value, sort = $('account-order').value;
    const nameOrder = (a,b) => String(a.display_name || a.email || '').localeCompare(b.display_name || b.email || '', 'de');
    const activity = user => [user.last_active, user.last_sign_in_at].filter(Boolean).sort().at(-1) || '';
    const list = users.filter(user => {
      const searchable = searchKey([user.email,user.display_name,statusLabels[user.status],RP17BetaAdmin.roles[user.role]].filter(Boolean).join(' '));
      return (!role || role === user.role) && (!status || status === user.status) && terms.every(term => searchable.includes(term));
    }).sort((a,b) => {
      if (sort === 'new') return String(b.created_at || '').localeCompare(a.created_at || '') || nameOrder(a,b);
      if (sort === 'activity') return activity(b).localeCompare(activity(a)) || nameOrder(a,b);
      if (sort === 'deletion') return Number(Boolean(b.deletion_requested)) - Number(Boolean(a.deletion_requested)) || nameOrder(a,b);
      return nameOrder(a,b);
    });
    $('user-list').replaceChildren(...list.map(userRow));
    const shown = list.length === 1 ? '1 Konto' : list.length + ' Konten';
    $('user-list-status').textContent = list.length ? shown + (hasMore ? ' in den geladenen Konten' : '') :
      users.length ? 'Keine passenden Konten.' : 'Keine Konten vorhanden.';
    $('more').hidden = !hasMore;
  }

  let usageDays=14;
  function metrics181(user) {
    const summary=user.usageSummary;
    if(!summary?.series) return {...user,usage181:summary||null,last_active:summary?.last_seen||null};
    const series=summary.series.filter(item=>usageDates.has(item.day));
    const metric=series.length?{opens:series.reduce((n,row)=>n+Number(row.opens),0),days:series.length,last_seen:series[0].last_seen}:null;
    return {...user,usage181:metric,last_active:metric?.last_seen||null};
  }
  let usageDates=new Set();
  async function usage(rows) {
    if (globalThis.RefProConfig?.usage181 !== true) return rows;
    const target=$('usage-181');
    target.hidden=true;
    target.replaceChildren();
    try {
      const report=await call('rp181_usage',{p_users:rows.map(row=>row.id)});
      if (!ready) return [];
      const summary=el('summary'), select=el('select'), chart=el('div',undefined,'usage181-chart');
      select.setAttribute('aria-label','Zeitraum der Nutzung');
      for(const n of [1,3,7,14]) select.add(new Option(n===1?'Heute':'Letzte '+n+' Tage',String(n)));
      select.value=String(usageDays);
      function update(){
        const days=report.daily.slice(0,usageDays);
        usageDates=new Set(days.map(row=>row.day));
        const sum=days.reduce((total,row)=>total+Number(row.opens),0);
        summary.textContent=report.daily[0].active+' heute aktiv · '+sum+' App-Aufrufe '+(usageDays===1?'heute':'in '+usageDays+' Tagen');
        chart.replaceChildren();
        const max=Math.max(1,...days.map(x=>x.opens));
        for(const d of days.slice().reverse()){
          const row=el('div'), label=el('time',d.day.slice(5).split('-').reverse().join('.')+'.');
          label.dateTime=d.day;
          const bars=el('div');
          for(const value of [d.active,d.opens]){
            const bar=el('i');
            bar.style.width=100*value/max+'%'; bars.append(bar);
          }
          row.append(label,bars,el('span',d.active+' aktiv · '+d.opens+' Aufrufe'));
          chart.append(row);
        }
      }
      select.onchange=()=>{if(!ready)return; usageDays=Number(select.value);update();users=users.map(metrics181);drawUsers()};
      target.append(summary,select,chart,el('p','Aktive Konten und Aufrufe je Tag in Berlin. Pro Konto maximal ein Start je Minute. Eine Rückkehr nach 30 Minuten zählt erneut. Offline fehlt. Letzte Aktivität auf fünf Minuten angenähert.'));
      update();
      target.hidden=false;
      return rows.map(user=>metrics181({...user,usageSummary:report.accounts[user.id]}));
    } catch {
      if(!ready)return [];
      target.replaceChildren(el('summary','Nutzungsstatistik nicht verfügbar'));
      target.hidden=false;
      return rows;
    }
  }

  async function loadUsers(more = false) {
    if (!ready || listBusy) return;
    listBusy = true;
    $('user-list').setAttribute('aria-busy', 'true');
    $('user-list-status').textContent = 'Konten werden geladen …';
    $('more').disabled = $('refresh-users').disabled = true;
    try {
      const rows = await call('rp17_admin_users', {p_after: more ? users.at(-1)?.id ?? null : null});
      const page=await usage(rows);
      if (!ready) return;
      users = more ? [...users, ...page] : page;
      hasMore = rows.length === 100;
      drawUsers();
    } catch (error) {
      $('user-list-status').textContent = users.length ? 'Die vorhandene Liste konnte nicht aktualisiert werden.' :
        'Konten konnten nicht geladen werden. Versuche es über „Aktualisieren“ erneut.';
      showError(error);
    } finally {
      listBusy = false;
      $('user-list').setAttribute('aria-busy', 'false');
      $('more').disabled = $('refresh-users').disabled = false;
    }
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
        Object.keys(fields).some(key => key !== 'clubs' && (!Array.isArray(value[key]) || value[key].length > 5000)) ||
        !RefProClubs.validate(value)) {
      throw Error('Ungültige RefPro-Inhaltsdatei.');
    }
    if (value.schedule17) {
      const plan = RefProScheduleData.feed(value.schedule17);
      if (!plan || plan.games.length !== value.schedule17.games.length ||
          typeof value.schedule17.rights !== 'string' || !value.schedule17.rights.trim()) {
        throw Error('Der Spielplan braucht gültige öffentliche Spielzeilen und einen Nutzungsnachweis.');
      }
      value = {...value, schedule17:{...plan, rights:value.schedule17.rights.trim().slice(0,350)}};
    }
    value = RefProClubs.withDefaults(RefProFees.withDefaults(value));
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
      if (!a.from || !a.to || !text(a.version) || !text(a.sourceNote)) {
        error('Gebühren', index, 'Für geprüfte Sätze Gültigkeitszeitraum, Versionsstand und Dokumentabschnitt ergänzen.');
      }
      if (value.fees.slice(0, index).some(b => b.verified === true && a.label.trim() === b.label.trim() &&
        a.season === b.season && (a.phase || '') === (b.phase || '') && +a.system === +b.system && (a.from || '') <= (b.to || '9999') && (b.from || '') <= (a.to || '9999'))) {
        error('Gebühren', index, 'Die Gültigkeit überschneidet sich mit einem bestätigten Satz für dasselbe System.');
      }
    }
    each('rules', 'Regelwerke', row => text(row.title) && baseUrl(row.url), 'Titel und HTTPS-Dokumentadresse ergänzen.');
    const arenaIds = new Set();
    each('venues', 'Eishallen', row => {
      row.id ||= RefProArenas.record({name:row.name,city:row.city,address:row.address17 || row.address},true)?.id || '';
      if (!text(row.city) || !text(row.address) && !(row.id && text(row.name) && (baseUrl(row.venueSource) || row.calendarCandidate === true)) ||
          ['km', 'travelTime', 'departure'].some(key => key in row) ||
          row.localityAliases17 != null && (!Array.isArray(row.localityAliases17) || row.localityAliases17.length>80 ||
            row.localityAliases17.some(alias=>typeof alias!=='string' || alias.length>180)) ||
          row.id && (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(row.id) || arenaIds.has(row.id)) ||
          row.verified === true && (!RefProAddress.fullAddress(RefProAddress.venueEntry(row).address) || !baseUrl(row.source))) return false;
      if (row.id) arenaIds.add(row.id);
      return true;
    }, 'Ort, öffentliche Adresse und eindeutige Hallenkennung prüfen. Eine bestätigte Adresse benötigt eine HTTPS-Quelle.');
    each('clubs', 'Vereine', row => (row.arenaIds ?? []).every(id => arenaIds.has(id)) &&
      (row.logoApproved !== true || RefProClubs.validLogoApproval(row)),
    'Verknüpfte Hallenkennungen und die Logofreigabe prüfen. Die DEB-Freigabe benötigt die offizielle DEB-Quelle und das Originalbild oder einen gültigen DEB-LIVE-Bildlink.');
    each('messages', 'Mitteilungen', row => text(row.title) && text(row.text), 'Titel und Nachricht ergänzen.');
    each('leagues', 'Spielklassen', text, 'Namen ergänzen.');
    each('results', 'Ergebnisse', row => row.date && validDate(row.date) && baseUrl(row.source) && [row.league, row.home, row.away].every(text) &&
      ['Beendet', 'Läuft', 'Geplant', 'Abgesagt', 'Unterbrochen', 'Verschoben', 'Abgebrochen'].includes(row.status) &&
      (row.status !== 'Beendet' || [row.hs, row.as].every(value => Number.isInteger(value) && value >= 0)),
    'Datum, Wettbewerb, Teams, Quelle und Status mit gültigem Endstand ergänzen.');
    value.clubs ??= structuredClone(RefProClubSeed);
    if (new Blob([JSON.stringify(value)]).size > 1_000_000) throw Error('Die Inhaltsdatei überschreitet 1 MB. Entferne Einträge oder verwende die kleinere Originaldatei des Herausgebers.');
    return value;
  }

  function rowFor(kind, item, index, expand) {
    const box = el('details', undefined, 'content-row');
    const title = el('summary', (typeof item === 'string' ? item :
      item.title || item.label || item.name || item.city || [item.home, item.away].filter(Boolean).join(' – ')) || 'Neuer Eintrag');
    if (kind === 'fees' && item.label) title.textContent += ' · ' + item.season + ' · ' + item.system + 'er-System' +
      (item.verified ? '' : ' · Quellenprüfung ausstehend');
    if (kind === 'venues' && item.city) title.textContent += ' · ' + (item.verified ? 'Adresse geprüft' : item.address ? 'Quellenprüfung ausstehend' : 'Adresse fehlt');
    if (kind === 'clubs' && item.name) title.textContent += item.officialTeams?.length ? ' · ' + item.officialTeams.length + ' bestätigte Meldungen' : ' · Saisonmeldung offen';
    box.open = expand === index;
    box.append(title);
    if (kind==='venues' && item.name) {
      const current=RefProAddress.venueEntry(item);
      const duplicates=content.venues.filter(row=>row!==item && (RefProClubs.norm(row.name)===RefProClubs.norm(item.name) &&
        RefProClubs.norm(row.city)===RefProClubs.norm(item.city) ||
        RefProAddress.fullAddress(current.address) && RefProAddress.fullAddress(RefProAddress.venueEntry(row).address) &&
        RefProAddress.addressKey(current.address)===RefProAddress.addressKey(RefProAddress.venueEntry(row).address)));
      if (duplicates.length) box.append(el('p','Mögliche Dubletten · '+duplicates.map(row=>row.name || row.city).join(', '),'muted'));
    }
    const group = el('div', undefined, 'fields');
    const addressField = {venueStreet:'street',venueHouseNumber:'houseNumber',venuePostalCode:'postalCode',city:'city',venueCountry:'country'};
    for (const labelKey of fields[kind]) {
      const key = ['clubId', 'venueId'].includes(labelKey) ? 'id' : labelKey === 'addressVerified' ? 'verified' : labelKey;
      const type = types[key] || 'text';
      const label = el('label', labels[labelKey], key === 'text' || ['source', 'url', 'address'].includes(key) ? 'wide' : '');
      const input = el(['textarea', 'select'].includes(type) ? type : 'input');
      if (key === 'logoGrant') {
        const individual = el('option', 'Individuelle Freigabe für die App');
        individual.value = '';
        const deb = el('option', 'DEB-Online · Anzeige innerhalb von RefPro');
        deb.value = 'deb-platform';
        input.append(individual, deb);
      }
      if (input.tagName === 'INPUT') input.type = type;
      input.name = key;
      if (type === 'number') { input.min = '0'; input.step = ['h', 'l'].includes(key) ? '0.01' : '1'; }
      const part = kind === 'venues' ? addressField[key] : null;
      const value = kind === 'leagues' ? item : part ? RefProAddress.venueEntry(item).address[part] : item[key];
      if (type === 'checkbox') input.checked = value === true;
      else input.value = Array.isArray(value) ? value.join(', ') : value ?? '';
      input.oninput = () => {
        const entered = type === 'checkbox' ? input.checked : type === 'number' ? (input.value ? Number(input.value) : null) :
          ['aliases', 'excludedAliases', 'leagues', 'arenaIds', 'localityAliases17'].includes(key) ? input.value.split(',').map(value => value.trim()).filter(Boolean) : input.value;
        if (kind === 'leagues') content.leagues[index] = entered;
        else {
          if (part) {
            item.address17 = RefProAddress.cleanAddress({...RefProAddress.venueEntry(item).address,[part]:entered});
            item.address = RefProAddress.format(item.address17);
            item.city = item.address17.city;
          } else item[key] = entered;
          if (kind === 'clubs' && ['rights', 'logoSource', 'logoAsset', 'logoGrant'].includes(key)) {
            item.logoApproved = false;
            group.querySelector('[name=logoApproved]').checked = false;
          }
          if (kind === 'fees' && ['label', 'season', 'phase', 'system', 'h', 'l', 'from', 'to', 'source', 'version', 'sourceNote'].includes(key)) {
            item.verified = false;
            group.querySelector('input[type=checkbox]').checked = false;
          }
          if (kind === 'venues' && (part || ['name','source'].includes(key))) {
            item.verified = false;
            group.querySelector('input[type=checkbox]').checked = false;
          }
        }
        changed = true;
      };
      label.append(input);
      group.append(label);
    }
    if (kind === 'clubs' && item.id) {
      if (item.mergedInto17) {
        const target = content.clubs.find(club=>club.id===item.mergedInto17);
        group.append(el('p','Zusammengeführt mit ' + (target?.name || 'einem anderen Verein'),'wide'));
      } else {
        const ownNames = new Set([item.name,...item.aliases].map(RefProClubs.norm));
        const active = RefProClubs.selectable(content).filter(club=>club.id!==item.id && club.id);
        const duplicates = active.filter(club=>[club.name,...club.aliases].some(name=>ownNames.has(RefProClubs.norm(name))));
        if (duplicates.length) group.append(el('p','Mögliche Dubletten · '+duplicates.map(club=>club.name).join(', '),'wide'));
        const label=el('label','Zusammenführen mit','wide');
        const choices=el('select');
        const initial=el('option','Verein wählen');
        initial.value='';
        choices.append(initial);
        active.sort((a,b)=>a.name.localeCompare(b.name,'de')).forEach(club=>{
          const option=el('option',club.name); option.value=club.id; choices.append(option);
        });
        const merge=el('button','Vereine im Entwurf zusammenführen','secondary');
        merge.onclick=()=>{
          const target=active.find(club=>club.id===choices.value);
          if (!target || !confirm('„'+item.name+'“ künftig unter „'+target.name+'“ führen?')) return;
          const union=(a,b)=>[...new Set([...a,...b])];
          const update={...target,aliases:union(target.aliases,[item.name,...item.aliases]),
            leagues:union(target.leagues,item.leagues),arenaIds:union(target.arenaIds||[],item.arenaIds||[]),
            officialTeams:[...new Map([...(target.officialTeams||[]),...(item.officialTeams||[])]
              .map(team=>[[team.source,team.name,team.season].join('|'),team])).values()]};
          const next=content.clubs.map(club=>club===target?update:club===item?{...club,mergedInto17:target.id}:club);
          if (!RefProClubs.validate({...content,clubs:next})) { setMessage('Zusammenführung überschreitet die Kataloggrenzen oder enthält einen ungültigen Eintrag.'); return; }
          content.clubs=next;
          changed=true;
          drawContent(index);
          setMessage('Zusammenführung im Entwurf gespeichert. Bitte prüfe und veröffentliche den Entwurf.');
        };
        label.append(choices,merge);
        group.append(label);
      }
    }
    if (kind === 'clubs' && item.officialTeams?.length) {
      const notes = el('details', undefined, 'wide');
      const list = el('ul');
      for (const team of item.officialTeams) {
        const line = el('li', [team.name, team.alias, team.league, team.season].filter(Boolean).join(' · ') + ' ');
        if (baseUrl(team.source)) {
          const link = el('a', 'Quelle');
          link.href = team.source;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          line.append(link);
        }
        list.append(line);
      }
      notes.append(el('summary', 'Offizielle Mannschaftsmeldungen'), list);
      group.append(notes);
    }
    const remove = el('button', 'Eintrag entfernen', 'secondary');
    remove.onclick = () => {
      if (!confirm('Diesen Eintrag aus dem Entwurf entfernen?')) return;
      content[kind].splice(index, 1);
      changed = true;
      drawContent();
    };
    if (kind === 'clubs') group.append(logoInput(item, group));
    box.append(group, remove);
    return box;
  }

  function logoInput(item, group) {
    const wrap = el('div', undefined, 'wide');
    const label = el('label', 'Original-Logo hochladen (PNG, JPEG oder WebP)');
    const file = el('input');
    file.type = 'file';
    file.accept = 'image/png,image/jpeg,image/webp';
    const note = el('small', item.logoOriginal ? 'Originaldatei hinterlegt.' : item.logo ? 'Logo hinterlegt.' : 'Kein Logo hinterlegt.');
    function clearApproval() {
      item.logoApproved = false;
      group.querySelector('[name=logoApproved]').checked = false;
      changed = true;
    }
    file.onchange = async () => {
      const selected = file.files[0];
      if (!selected) return;
      try {
        if (selected.size > RefProClubs.maxLogoBytes || !['image/png', 'image/jpeg', 'image/webp'].includes(selected.type)) {
          throw Error('Bitte wähle eine Originaldatei im Format PNG, JPEG oder WebP mit höchstens 500 KB.');
        }
        const value = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(Error('Die Originaldatei konnte nicht gelesen werden.'));
          reader.readAsDataURL(selected);
        });
        if (!RefProClubs.safeLogo(value)) throw Error('Die Datei entspricht keinem unterstützten Bildformat.');
        const image = new Image();
        image.src = value;
        try { await image.decode(); }
        catch { throw Error('Die Originaldatei konnte nicht als Bild geöffnet werden.'); }
        item.logo = value;
        item.logoOriginal = true;
        if (item.logoAsset) {
          delete item.logoAsset;
          group.querySelector('[name=logoAsset]').value = '';
        }
        clearApproval();
        note.textContent = 'Originaldatei unverändert hinterlegt. Bitte Nutzungsrecht dokumentieren und bestätigen.';
      } catch (error) { showError(error); }
      finally { file.value = ''; }
    };
    const remove = el('button', 'Logo entfernen', 'secondary');
    remove.type = 'button';
    remove.onclick = () => { delete item.logo; delete item.logoOriginal; clearApproval(); note.textContent = 'Kein Logo hinterlegt.'; };
    label.append(file);
    wrap.append(label, note, remove);
    const defaultLogo = RefProDebLogos[item.id];
    if (defaultLogo) {
      const source = el('a', 'Automatisch zugeordnetes Logo bei DEB LIVE ansehen');
      source.href = defaultLogo.source;
      source.target = '_blank';
      source.rel = 'noopener noreferrer';
      wrap.append(el('br'), source);
    }
    return wrap;
  }

  function drawContent(expand = -1) {
    const kind = $('kind').value;
    $('version').value = content.version;
    $('club-logo-switch').hidden = kind !== 'clubs';
    $('venue-review').hidden = kind !== 'venues';
    $('schedule-upload').hidden = kind !== 'results';
    $('schedule-summary').textContent = content.schedule17 ? content.schedule17.games.length + ' offizielle Spielzeilen im Entwurf.' :
      'Für diesen Bereich liegt noch kein veröffentlichter Spielplan vor.';
    $('schedule-rights').value = content.schedule17?.rights || $('schedule-rights').value;
    $('club-logos-enabled').checked = content.clubLogosEnabled !== false;
    $('content-details').textContent = (revision ? 'Cloud-Revision ' + revision : 'Ausgangsdaten aus dem Projekt') +
      ' · ' + content[kind].length + ' Einträge' +
      (kind === 'fees' ? '. Automatische Vorschläge verwenden bestätigte Sätze.' : '.');
    const query = RefProClubs.norm($('content-filter').value);
    const rows = content[kind].map((row, index) => ({row, index})).filter(({row, index}) => index === expand ||
      !query || RefProClubs.norm(typeof row === 'string' ? row : [row.name, row.id, row.title, row.city, row.address,
        row.label, row.season, row.home, row.away, ...(Array.isArray(row.aliases) ? row.aliases : []), ...(row.leagues ?? []),
        ...(row.officialTeams ?? []).flatMap(team => [team.name, team.alias])].join(' ')).includes(query));
    if (kind === 'fees' || kind === 'leagues') rows.sort((a,b) => RefProFees.compareClasses(a.row.label ?? a.row,b.row.label ?? b.row));
    $('rows').replaceChildren(...(rows.length ? rows.map(({row, index}) => rowFor(kind, row, index, expand)) : [el('p', 'Keine passenden Einträge.')]));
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
      const publishable = validate({...content,venues:content.venues.filter(row => !row.calendarCandidate || row.verified)});
      if (!confirm('Diese Inhalte für alle freigeschalteten Konten veröffentlichen?')) return;
      contentBusy = true;
      $('publish').disabled = true;
      const result = await call('rp17_publish', {p_revision: revision, p_value: publishable});
      if (result.conflict) throw Error('Seit dem Laden wurden Inhalte veröffentlicht. Exportiere deinen Entwurf und gleiche ihn mit der aktuellen Revision ab.');
      revision = result.revision;
      content = publishable;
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
      try {
        const mail = await call('rp17_approval_mail_status');
        if (mail) add('Freigabemails', number(mail.queued) + ' ausstehend · ' + number(mail.sent) +
          ' angenommen · ' + number(mail.failed) + ' fehlgeschlagen');
      } catch { /* Optional outbox migration. */ }
      add('Geladene App-Version','0.18.0-rc.10');
      const [db, worker, account, beta] = await Promise.allSettled([
        call('rp17_admin_status'), RefProAuth.service('health'), call('rp17_pull'), call('rp17_beta_overview')
      ]);
      if (db.status === 'fulfilled') {
        add('Supabase', 'Erreichbar');
        add('Benutzerkonten', number(db.value.users));
        add('Private Speicherobjekte', number(db.value.documents));
        add('Privater Speicher', number((db.value.bytes / 1024 / 1024).toFixed(2)) + ' MiB');
      } else add('Supabase', RefProAuth.checked(db.reason));
      if (beta.status === 'fulfilled' && beta.value?.accounts) {
        add('Freigeschaltete Konten',number(beta.value.accounts.active));
        add('Offene Freischaltungen',number(beta.value.accounts.pending));
        add('Synchronisationsprobleme (24 Std.)',number(beta.value.syncIssues));
        if (beta.value.lastSyncAt) add('Letzte erfolgreiche Synchronisation',
          new Date(beta.value.lastSyncAt).toLocaleString('de-DE',{timeZone:'Europe/Berlin'}));
      }
      if (account.status === 'fulfilled') {
        const games = account.value?.snapshot?.db?.games ?? [];
        if (Array.isArray(games)) add('Offiziell zugeordnete Spiele (eigenes Konto)', number(games.filter(game => game.officialId15 && game.deb16?.org).length));
      }
      if (worker.status === 'fulfilled') {
        const {deb, quotas, browserRun, schedule, healthSchema, workerVersion, issues} = worker.value;
        const resetTime = timestamp => new Date(timestamp).toLocaleString('de-DE', {
          day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit', timeZone:'Europe/Berlin'});
        add('RefPro-Dienst', healthSchema === 1 ? 'Erreichbar · Worker-Version ' + (workerVersion || 'nicht gemeldet') :
          'Diese Worker-Version liefert die aktuellen Diagnosedaten nicht. Prüfe die Service-Bindung der aktuellen Umgebung.');
        for (const issue of issues ?? []) add('Dienstdiagnose', issue);
        $('beta-queue-settings').hidden=!worker.value.manualUsage;
        const usage=worker.value.manualUsage;
        if (usage) {
          add('Cache-Treffer bei manuellen Abrufen',number(usage.cacheHits));
          for (const [role,label] of Object.entries(RP17BetaAdmin.roles)) {
            add('Manuelle DEB-Abrufe · ' + label,number(usage.roles?.[role] ?? 0));
          }
        }
        add('DEB LIVE', deb ? 'Eingerichtet' : 'Nicht eingerichtet');
        if (schedule) {
          const form = $('deb-settings');
          form.hidden = !schedule.settings;
          if (schedule.settings) {
            for (const key of ['dailyLimit','queueLimit','intervalMinutes']) form.elements[key].value = schedule.settings[key];
            for (const [key,fallback] of Object.entries({stopSeconds:540,upcomingDays:3,recentDays:3,priorityReferee:1,priorityBeta:1,priorityAdmin:1})) {
              form.elements[key].value=schedule.settings[key] ?? fallback;
            }
            add('Warteschlangenintervall', schedule.settings.intervalMinutes + ' Min.');
          }
          add('Automatischer Spielplanabruf', schedule.accessEnabled ? 'Aktiviert' : 'Deaktiviert · DEB_ACCESS_ENABLED=false');
          add('Freigegebener Spielplanfeed', schedule.feedConfigured ? 'Adresse hinterlegt' : 'Keine gültige Adresse hinterlegt');
          add('DEB-Worker mit Browser Run', schedule.browserWorkerConfigured ? 'Zugang hinterlegt · ' + schedule.legacyEndpoints.join(', ') : 'Zugang nicht vollständig hinterlegt');
          if (healthSchema === 1 && !schedule.feedConfigured) {
            add('DEB-Worker-Adresse', schedule.browserWorkerUrlConfigured ? 'Gültig' : 'DEB_UPSTREAM fehlt oder ist ungültig');
            add('DEB-Worker-Zugangstoken', schedule.browserWorkerTokenPresent ? 'Secret vorhanden' : 'DEB_UPSTREAM_TOKEN fehlt');
          }
          add('Wettbewerbe für den gemeinsamen Browser-Run-Spielplan', String(schedule.browserScheduleSources ?? 0));
          const progress = schedule.progress;
          if (progress) {
            const date = value => value ? resetTime(value) + ' Uhr' : 'Noch kein erfolgreicher Abruf';
            const upstream = progress.upstream;
            add('Erreichbarkeit des DEB-Workers', ({reachable:'Erreichbar',unreachable:'Nicht erreichbar'})[upstream?.reachability] || 'Noch nicht geprüft');
            add('Authentifizierung am DEB-Worker', ({confirmed:'Bestätigt',rejected:'Abgelehnt'})[upstream?.authentication] ||
              (schedule.browserWorkerConfigured ? 'Noch nicht geprüft' : 'Serverzugang fehlt'));
            if (upstream?.version) add('Antwortversion des DEB-Workers', upstream.version);
            add('Letzter erfolgreicher Spielplanabruf', date(progress.scheduleAt));
            const m=progress.monitor;
            add('Letzter erfolgreicher Ergebnisabruf', date(m?.lastSuccess || progress.resultsAt));
            if(m){
              if(m.lastVerifiedSheet)add('Letzter bestätigter Ergebnisimport aus einem Einzelbericht',date(m.lastVerifiedSheet));
              add('Letzter Hintergrundlauf',m.lastRun ? date(m.lastRun) : 'Noch kein Lauf');
              add('Stündlicher Zeitgeber',!m.enabled ? 'Nicht aktiviert' : !m.heartbeat ? 'Erste Ausführung ausstehend' :
                (m.heartbeat<Date.now()-75*60000?'Überfällig · ':'Aktiv · ')+date(m.heartbeat));
              add('Ergebnisabrufe einschließlich Archiv',number(m.successes)+' erfolgreich · '+number(m.failures)+' fehlgeschlagen'+
                (m.since?' seit '+date(m.since):''));
              if(m.backfill){
                const b=m.backfill;
                const errors={auth:'Supabase hat den API-Schlüssel abgelehnt (401)',access:'Zugriff verweigert (403)',
                  configuration:'Projektbindung prüfen',transport:'Verbindung unterbrochen',read:'Lesen fehlgeschlagen',
                  write:'Speichern fehlgeschlagen',processing:'Verarbeitung unterbrochen'};
                add('Letzte Nachholung',date(b.at)+' · '+(b.ok?number(b.changed)+' Einsätze ergänzt':errors[b.error]||'Fehlgeschlagen'));
                if(m.autoSave)add('Speicherung nach Ergebnisabruf',date(m.autoSave.at)+' · '+
                  (m.autoSave.ok?number(m.autoSave.changed)+' Einsätze ergänzt':errors[m.autoSave.error]||'Fehlgeschlagen'));
                if(b.ok && b.queued!=null){
                  if(b.requested!=null)add('Archivabdeckung',number(b.windows)+' von '+number(b.requested)+' Monatsgruppen geprüft · '+number(b.completeWindows)+' mit vollständigem Spielplan');
                  add('Archiv und Zuordnung',number(b.queued)+' Zeitfenster vorgemerkt · '+number(b.ambiguous)+' Prüffälle · '+number(b.conflicts)+' Speicherkonflikte');
                  const reports={idle:'Kein Abruf nötig',empty:'Keine Daten',confirmed:'Eigenen Einsatz erkannt',identity:'Name oder Rolle nicht bestätigt',
                    disagreement:'Abweichende Spieldaten',blocked:'Zugriff gesperrt',cooldown:'Einzelbericht kürzlich geprüft',
                    busy:'Browser-Sitzung vorübergehend belegt',quota:'DEB-Tageslimit erreicht',
                    'browser-budget':'Kostenloses Browser-Kontingent pausiert','budget-status':'Browser-Kontingent nicht prüfbar',
                    failed:'Abruf fehlgeschlagen',recent:'Bereits geprüft'};
                  add('Einzelberichte',number(b.waitingSheets)+' vor dem Lauf vorgemerkt · '+(reports[b.sheet]||'Offen'));
                }
              }
              if(m.error)add('Letzter Ergebnisfehler',date(m.lastFailure)+' · '+m.error.message+' ('+m.error.code+')');
              if(progress.pendingResults==null)add('Offene Ergebnisse','Noch kein Spielplan ausgewertet');
            }
            add('Geladene Spiele im gemeinsamen Cache', number(progress.loadedGames));
            if (!schedule.feedConfigured) {
              add('Nächster Versuch der gemeinsamen Warteschlange', progress.nextAt ? date(progress.nextAt) :
                progress.activeUntil > Date.now() ? 'Derzeit kein Folgeabruf geplant. Bei anhaltendem Zustand den Status erneut prüfen.' :
                  'Kein Folgeabruf geplant. Ein Spielabgleich in der App startet die Warteschlange.');
            }
            if (progress.problem) add('Letzte allgemeine Abrufstörung', progress.problem + ' (' + (progress.problemCode || 'Abruffehler') + ')');
            if (progress.windowTrimmed) add('Spiele außerhalb des verfügbaren Cachefensters', number(progress.windowTrimmed));
            const competitions = progress.competitions ?? [];
            const current = competitions.filter(row => !row.archived);
            const schedules = current.filter(row => row.scheduleAt).length;
            const results = competitions.filter(row => row.resultsAt).length;
            add('Wettbewerbe · Spielpläne', schedules + ' geladen · ' + (current.length-schedules) + ' offen');
            if (current.length !== competitions.length) add('Archivierte Gruppen ohne laufende Spielplanabrufe', number(competitions.length-current.length));
            add('Wettbewerbe · Ergebnisse', results + ' geprüft · ' + (competitions.length-results) + ' offen');
            if (progress.pendingResults != null) add('Ergebnisse im gemeinsamen Cache',number(progress.completedResults) +
              ' vollständig · ' + number(progress.pendingResults) + ' nach erwartetem Ende offen');
            if (progress.nextResultsAt) add('Ergebnisprüfung frühestens fällig',date(progress.nextResultsAt));
            add('Zielintervalle für priorisierte Ergebnisse','Erstmals 3 Std. nach Spielbeginn · danach stündlich · nach 24 Std. alle 6 Std.');
            add('Wettbewerbe mit technischen Abruffehlern', number(competitions.filter(row => row.scheduleIssue || row.resultIssue).length));
            if (competitions.length) {
              const details = el('details');
              details.append(el('summary', 'Abrufstatus je Wettbewerb'));
              const items = el('ul');
              for (const row of competitions) {
                const name = [row.org,row.league,row.division,row.phase].filter(Boolean).join(' · ');
                const errors = [['Spielplan',row.scheduleIssue],['Ergebnisse',row.resultIssue]].filter(([,issue]) => issue)
                  .map(([stage,issue]) => stage + ' · ' + issue.message + ' (' + issue.code + ')' +
                    (issue.retryAt ? ' · nächster Versuch frühestens ' + date(issue.retryAt) : ''));
                items.append(el('li', [name,row.archived ? 'Historische Gruppe' : 'Spielplan · ' + date(row.scheduleAt),
                  'Ergebnisse · ' + date(row.resultsAt),...errors].join(' — ')));
              }
              details.append(items);
              const box = el('div'), content = el('dd');
              content.append(details);
              box.append(el('dt','Quellenübersicht'), content);
              entries.push(box);
            }
          }
          const quota = schedule.queueQuota;
          if (quota) add('Gemeinsame DEB-Warteschlange (pro UTC-Tag)', quota.used + ' / ' + quota.limit + ' · ' + quota.remaining +
            ' frei · Rücksetzung ' + resetTime(quota.resetAt) + ' Uhr');
        }
        const privateDb = account.status === 'fulfilled' && account.value?.snapshot?.db;
        if (Array.isArray(privateDb?.games)) {
          const games = privateDb.games;
          const imported = games.filter(game => game.calendarUid && !game.historyImport17);
          const pending = imported.filter(game => !game.officialId15);
          add('EasyRef · Importierte Spiele',number(imported.length));
          add('EasyRef · Gespeicherte Zuordnungen',number(imported.length - pending.length));
          add('EasyRef · Ohne Zuordnung',number(pending.length));
          add('EasyRef · Letzter gespeicherter Zuordnungsabgleich',privateDb.officialAssignmentChecked17 ?
            resetTime(privateDb.officialAssignmentChecked17) + ' Uhr' : 'Noch kein Abgleich gespeichert');
          add('EasyRef · Nächster automatischer Versuch', 'Beim Öffnen der App, anschließend regelmäßig bei geöffneter App' +
            (schedule?.progress?.nextAt ? ' · gemeinsamer Spielplanabruf ' + resetTime(schedule.progress.nextAt) + ' Uhr' : ''));
          if (pending.length) try {
            const [cache, officialContent] = await Promise.all([
              RefProAuth.service('deb/feed?cache=only',undefined,'GET',{cacheOnly:true,schedule:true}).catch(() => null), call('rp17_get_content')
            ]);
            const catalog = RefProClubs.withDefaults(officialContent?.value ?? {});
            const shared = RefProScheduleData.feed(cache?.data);
            const index = RefProSchedule.cachedIndex(shared,RefProScheduleData.feed(catalog.schedule17),cache?.stale);
            const issuesByUrl = new Map((schedule?.progress?.competitions ?? []).filter(source => source.scheduleIssue)
              .map(source => [source.url,source.scheduleIssue]));
            const reasons = {'coverage-pending':'Spielplanstand für diese Begegnung noch nicht ausreichend',
              'already-assigned':'Offizielles Spiel ist einem anderen Einsatz zugeordnet', 'no-fixture':'Begegnung fehlt in den geprüften Spielplänen',
              'ambiguous':'Mehrere Begegnungen gefunden', 'time-or-venue':'Uhrzeit oder Spielstätte nicht ausreichend bestätigt',
              'source-error':'Abruf eines relevanten Wettbewerbs fehlgeschlagen'};
            const stats = {waiting:0, absent:0, ambiguous:0, ready:0};
            const list = el('ul');
            for (const game of pending) {
              const eligible = RefProSchedule.openAssignment(game);
              const answer = eligible ? RefProSchedule.available(game,games,index,catalog) : {};
              if (answer.state === 'matched') stats.ready++;
              else if (answer.ambiguous) stats.ambiguous++;
              else if (answer.state === 'unmatched') stats.absent++;
              else if (eligible) stats.waiting++;
              const sources = eligible ? RefProSchedule.competitionSources(game,catalog).shared : [];
              const issue = answer.state !== 'matched' && [...issuesByUrl].find(([url]) => sources.some(value => RefProSchedule.sourceMatches(value,url)))?.[1];
              const caption = [game.date?.split('-').reverse().join('.'),game.time,game.home + ' – ' + game.away].filter(Boolean).join(' · ');
              const reason = answer.state === 'matched' ? 'Eindeutiger Treffer, noch nicht im Konto übernommen' :
                reasons[answer.reason] || (eligible ? 'Der gemeinsame Cache ist noch nicht verfügbar' : 'Termin, Mannschaften oder Einsatzstatus prüfen');
              list.append(el('li',caption + ' · ' + reason + (issue ? ' · ' + issue.message +
                (issue.retryAt ? ' · Quellenabruf frühestens ' + resetTime(issue.retryAt) + ' Uhr' : '') : '')));
            }
            add('EasyRef · Spielpläne oder Terminbelege ausstehend', number(stats.waiting));
            add('EasyRef · Begegnung fehlt in den geprüften Spielplänen', number(stats.absent));
            add('EasyRef · Mehrdeutige Zuordnungen', number(stats.ambiguous));
            add('EasyRef · Eindeutige Treffer für den nächsten App-Abgleich', number(stats.ready));
            const details = el('details'), box = el('div'), content = el('dd');
            details.append(el('summary','Noch offene EasyRef-Spiele'),list);
            content.append(details);
            box.append(el('dt','Zuordnungsdiagnose je Spiel'),content);
            entries.push(box);
          } catch { add('EasyRef · Zuordnungsdiagnose', 'Der gemeinsame Spielplancache oder der Mannschaftskatalog ist nicht lesbar.'); }
        }
        const names = {deb: 'DEB-Abrufe', calendar: 'Kalenderabrufe', logos: 'Logo-Abrufe'};
        for (const [key, quota] of Object.entries(quotas ?? {})) {
          if (!names[key] || !Number.isInteger(quota?.used) || !Number.isInteger(quota.limit)) continue;
          add(names[key] + ' (RefPro, pro UTC-Tag)', number(quota.used) + ' / ' + number(quota.limit) + ' · ' +
            number(quota.remaining ?? Math.max(0, quota.limit - quota.used)) + ' frei' +
            (quota.resetAt ? ' · Rücksetzung ' + resetTime(quota.resetAt) + ' Uhr' : '') +
            (quota.perAccountLimit ? ' · bis zu ' + number(quota.perAccountLimit) + ' pro Konto' : ''));
          if (quota.providerRetryAt) add('EasyRef · Anbieterpause', 'Bis ' + resetTime(quota.providerRetryAt) + ' Uhr');
        }
        if (browserRun) {
          const time = seconds => Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0') + ' Min.';
          const states = {
            available: 'Verfügbar', exhausted: 'Tageslimit erreicht', reserve: 'Tägl. Sicherheitsreserve erreicht',
            accounting:'Tagesreserve mit vorgemerkter Zeit erreicht',
            unavailable: 'Kontingent nicht prüfbar', rate: 'Sitzungslimit · kurze Wartezeit', inFlight: 'DEB-Abruf läuft'
          };
          const retry = browserRun.retryAt ? ' · bis ' + new Date(browserRun.retryAt).toLocaleString('de-DE', {
            day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin'
          }) : '';
          add('Browser Run · Status', (states[browserRun.state] || 'Unbekannt') + retry);
          const detail = {
            'binding-missing':'Die Browser-Run-Bindung BROWSER fehlt.',
            'binding-unsupported':'Diese Bindung stellt den Cloudflare-Kontingentabruf nicht bereit.',
            'binding-request-failed':'Cloudflare konnte die Kontingentabfrage nicht abschließen.',
            'usage-missing':'Cloudflare liefert keine verbrauchte Browserzeit für dieses Konto.',
            'limits-incomplete':'Cloudflare liefert unvollständige Sitzungslimits.'
          };
          if (browserRun.detail) add('Browser Run · Kontingentprüfung', detail[browserRun.detail] ||
            (/^http-\d{3}$/.test(browserRun.detail) ? 'Cloudflare antwortet mit HTTP ' + browserRun.detail.slice(5) + '.' : 'Unbekannter Fehler'));
          add('Browser Run · Heute (UTC)', browserRun.usedSeconds == null ? 'Nicht verfügbar' :
            time(browserRun.usedSeconds) + ' / ' + time(browserRun.limitSeconds));
          if (Number.isFinite(browserRun.projectedSeconds)) add('Browser Run · Mit einem weiteren Abruf',
            time(browserRun.projectedSeconds) + ' · RefPro-Stopp bei ' + time(browserRun.stopSeconds));
          if (Number.isFinite(browserRun.estimatedSeconds)) add('Browser Run · Sicherheit für den nächsten Abruf', time(browserRun.estimatedSeconds));
          if (Number.isFinite(browserRun.unsettledSeconds) && browserRun.unsettledSeconds > 0) {
            add('Browser Run · Vorgemerkt einschließlich Sicherheitspuffer',time(browserRun.unsettledSeconds));
          }
          if (Number.isFinite(browserRun.lastDurationSeconds)) add('Letzte Abrufdauer (Server)', time(browserRun.lastDurationSeconds));
          if (browserRun.usedSeconds != null) add('Browser Run · Cloudflare-Rest vor Reservierungen', time(Math.max(0, browserRun.limitSeconds-browserRun.usedSeconds)) +
            (browserRun.resetAt ? ' · Rücksetzung ' + resetTime(browserRun.resetAt) + ' Uhr' : ''));
          if (browserRun.activeSessions != null) {
            add('Browser Run · Aktive Sitzungen', browserRun.activeSessions + ' / ' + browserRun.maximumSessions);
          }
        }
      } else {
        $('deb-settings').hidden = true;
        add('RefPro-Dienst', worker.reason.message + (worker.reason.code ? ' (' + worker.reason.code + ')' : ''));
      }
      panel.append(...entries);
      list.replaceChildren(panel);
    } finally { $('refresh-status').disabled = false; }
  }

  document.querySelectorAll('nav button').forEach(button => button.onclick = () => {
    section = button.dataset.section;
    document.querySelectorAll('nav button').forEach(item => item.setAttribute('aria-pressed', String(item === button)));
    for (const name of ['users', 'content', 'status', 'beta']) $(name).hidden = name !== section;
    setMessage('');
    if (section === 'content' && !content) loadContent();
    if (section === 'status') loadStatus();
    if (section === 'beta') RP17BetaAdmin.load();
  });
  document.addEventListener('click', event => {
    for (const menu of document.querySelectorAll('.admin-user-menu[open]'))
      if (!menu.contains(event.target)) menu.open = false;
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    const menu = event.target.closest('.admin-user-menu[open]');
    if (!menu) return;
    menu.open = false;
    menu.querySelector('summary').focus();
  });
  $('search').oninput = drawUsers;
  $('refresh-users').onclick = () => loadUsers();
  $('more').onclick = () => loadUsers(true);
  $('refresh-status').onclick = loadStatus;
  $('deb-settings').onsubmit = async event => {
    event.preventDefault();
    const form = event.currentTarget, button = form.querySelector('button'), message = $('deb-settings-message');
    if (!ready || button.disabled) return;
    button.disabled = true;
    try {
      const settings = Object.fromEntries(['dailyLimit','queueLimit','intervalMinutes'].map(key => [key,form.elements[key].valueAsNumber]));
      if (!$('beta-queue-settings').hidden) {
        for (const key of ['stopSeconds','upcomingDays','recentDays','priorityReferee','priorityBeta','priorityAdmin']) {
          if (form.elements[key].value!=='') settings[key]=form.elements[key].valueAsNumber;
        }
      }
      await RefProAuth.service('deb/settings', settings, 'PUT');
      message.textContent = 'Abrufkontingente gespeichert.';
      await loadStatus();
    } catch (error) { message.textContent = error.message; }
    finally { button.disabled = false; }
  };
  $('club-logos-enabled').onchange = e => { content.clubLogosEnabled = e.target.checked; changed = true; };
  $('kind').onchange = () => { $('content-filter').value = ''; if (content) drawContent(); };
  $('content-filter').oninput = () => { if (content) drawContent(); };
  $('version').oninput = () => { if (content) { content.version = $('version').value.trim(); changed = true; } };
  $('reload').onclick = () => loadContent(true);
  $('venue-review').onclick = async () => {
    const button = $('venue-review');
    if (!content || contentBusy || button.disabled) return;
    button.disabled = true;
    try {
      const {rows} = await RefProAuth.service('venues/review');
      if (!Array.isArray(rows)) throw Error('Die Spielortvorschläge sind gerade nicht verfügbar.');
      content.venues = RefProArenas.merge(content.venues,rows);
      changed = true;
      drawContent();
      setMessage('Spielortvorschläge im Entwurf. Bitte Anschriften prüfen und bestätigte Einträge veröffentlichen.');
    } catch (error) { showError(error); }
    finally { button.disabled = false; }
  };
  $('publish').onclick = publish;
  $('add').onclick = () => {
    if (!content) return;
    const kind = $('kind').value;
    content[kind].push(kind === 'leagues' ? '' : kind === 'fees' ? {h: null, l: null, verified: false} : kind === 'clubs' ? {id: '', name: '', aliases: [], leagues: []} : {});
    changed = true;
    drawContent(content[kind].length - 1);
    $('rows').querySelector('details[open] input')?.focus();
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
  function readScheduleSheet(buffer, extension) {
    return new Promise((resolve, reject) => {
      const worker = new Worker(new URL('../assets/import-worker17.js', document.baseURI));
      const finish = (callback, value) => { clearTimeout(timeout); worker.terminate(); callback(value); };
      const timeout = setTimeout(() => finish(reject, Error('Der Tabellenleser hat das Zeitlimit erreicht.')), 20_000);
      worker.onmessage = ({data}) => data.error ? finish(reject, Error(data.error)) : finish(resolve, data.sheets);
      worker.onerror = event => { event.preventDefault(); finish(reject, Error('Der Tabellenleser konnte nicht gestartet werden.')); };
      worker.postMessage({buffer, extension}, [buffer]);
    });
  }

  $('schedule-template').onclick = () => {
    const headers = 'Spiel-ID;Datum;Spielbeginn;Heimmannschaft;Gastmannschaft;Liga;Verband;Altersklasse;Division;Wettbewerbsphase;Eishalle;Spielort;Offizieller Spielbericht;Spielplanquelle';
    const link = el('a');
    const url = URL.createObjectURL(new Blob(['\ufeff' + headers + '\r\n'], {type:'text/csv;charset=utf-8'}));
    link.href = url;
    link.download = 'RefPro-Spielplanvorlage.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  $('schedule-file').onchange = async event => {
    const input = event.target;
    const file = input.files[0];
    if (!content || !file) return;
    try {
      const extension = file.name.split('.').at(-1).toLowerCase();
      if (!['json','csv','xlsx','xls'].includes(extension) || file.size > 12_000_000) throw Error('Bitte wähle JSON, CSV, XLSX oder XLS mit höchstens 12 MB.');
      const rights = $('schedule-rights').value.trim();
      if (!rights) throw Error('Bitte dokumentiere die Nutzungsberechtigung für diese Spielplandatei.');
      const defaults = {league:$('schedule-league').value.trim(), scheduleSource:$('schedule-source').value.trim()};
      const incoming = extension === 'json' ? JSON.parse(await file.text()) :
        {games:RefProScheduleImport.readRows(await readScheduleSheet(await file.arrayBuffer(), extension), defaults)};
      if (!Array.isArray(incoming?.games) || !incoming.games.length) throw Error('Die Datei enthält keine gültige Liste offizieller Spiele.');
      const declared = $('schedule-complete').checked ? {complete:true, from:$('schedule-from').value, to:$('schedule-to').value} : null;
      const coverage = declared ? RefProScheduleData.coverage(declared) : RefProScheduleData.coverage(incoming.coverage);
      if (declared && !coverage) throw Error('Gib Anfang und Ende des vollständig abgedeckten Zeitraums an.');
      const supplied = incoming.games.map(row => ({...defaults, ...row}));
      if (supplied.some(row => { const game=RefProScheduleData.row(row); return !game?.league || !game.org; }))
        throw Error('Prüfe Liga, Verband, offizielle Spiel-ID und Quelle der eingelesenen Spiele.');
      const normalized = RefProScheduleData.feed({games:supplied, coverage});
      if (!normalized || normalized.games.length !== supplied.length) throw Error('Der Spielplan enthält ungültige Zeilen.');
      const merged = new Map((content.schedule17?.games ?? []).map(game => [game.key, game]));
      for (const game of normalized.games) merged.set(game.key, game);
      const schedule17 = {...normalized, coverage:normalized.coverage ?? RefProScheduleData.coverage(content.schedule17?.coverage),
        games:[...merged.values()], rights};
      content = validate({...content, schedule17});
      changed = true;
      drawContent();
      setMessage(normalized.games.length + ' offizielle Spielzeilen geladen. Prüfe den Entwurf vor der Veröffentlichung.');
    } catch (error) { showError(error); }
    finally { input.value = ''; }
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
    if (event === 'SIGNED_OUT') {
      ready=false;
      $('admin').hidden=true;
      users=[];
      $('usage-181').replaceChildren();
      $('user-list').replaceChildren();
      setTimeout(authorized,0);
    }
  });
  for (const id of ['account-role','account-status','account-order']) $(id).onchange=drawUsers;
  authorized().then(ok => { if (ok) loadUsers(); });
})();
