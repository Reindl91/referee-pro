globalThis.RefProGameLink = (() => {
  const {gameLink} = RefProScheduleData;
  const messages = {
    paused:'Kein Treffer im freigegebenen Spielplan. Der Onlinezugriff ist gesperrt. Dein Link bleibt erhalten.',
    invalid:'Füge den Spielbericht von deb-online.live ein. Ein Link zum gesamten Spielplan reicht nicht aus.',
    pending:'Das Spiel ist noch nicht im gemeinsamen Spielplan verfügbar. Prüfe den Link später erneut oder lege das Spiel manuell an.',
    missing:'Dieses Spiel wurde in den freigegebenen Spielplänen nicht gefunden. Prüfe den Link oder lege es manuell an.',
    conflict:'Die Spielkennung und die Gruppe passen nicht eindeutig zusammen. Kopiere den Link direkt aus dem Spielbericht.',
    login:'Melde dich an, um das Spiel im gemeinsamen Spielplan zu suchen.',
    offline:'Du bist offline und für diesen Link liegen auf diesem Gerät keine Spieldaten vor.',
    unavailable:'Der Spielplan ist derzeit nicht erreichbar. Dein Link bleibt erhalten.'
  };

  function add() {
    show('<h2>Spiel hinzufügen</h2><div class="row">' +
      '<button type="button" class="secondary" onclick="calendarImport()">Aus EasyRef importieren</button>' +
      '<button type="button" onclick="RefProGameLink.open()">Über Spiel-Link hinzufügen</button>' +
      '<button type="button" class="secondary" onclick="editGame()">Manuell hinzufügen</button></div>');
  }

  function open() {
    show('<h2>Über Spiel-Link hinzufügen</h2><form id="rp17-link-form" autocomplete="off" novalidate>' +
      field('DEB-LIVE-Spiel-Link','gameLink','','url','maxlength="1500" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false"') +
      '<p class="muted">RefPro sucht nach Spiel-ID und Gruppe. Mit der Übernahme erlaubst du den Abgleich dieses Spiels über den freigegebenen Spielplandienst. Ein Endstand bestätigt noch keinen eigenen Einsatz.</p>' +
      '<p data-link-status role="status"></p><div class="row"><button type="submit">Spiel übernehmen</button>' +
      (typeof navigator.clipboard?.readText === 'function' ?
        '<button type="button" class="secondary" onclick="RefProGameLink.paste(this.form)">Link aus Zwischenablage einfügen</button>' : '') +
      '<button type="button" class="secondary" onclick="RefProGameLink.manual()">Manuell hinzufügen</button></div></form>');
    $('#rp17-link-form').onsubmit = submit;
  }

  function manual() {
    if (RP17Dialog.confirmDiscard()) editGame();
  }

  async function paste(form) {
    const input = form.elements.gameLink;
    try {
      const value = await navigator.clipboard.readText();
      if (form.isConnected && value) input.value = value.trim().slice(0,1500);
    } catch {
      if (form.isConnected) form.querySelector('[data-link-status]').textContent = 'Halte das Eingabefeld gedrückt und wähle „Einfügen“.';
    }
    if (form.isConnected) input.focus();
  }

  async function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const status = form.querySelector('[data-link-status]');
    const submitButton = form.querySelector('[type=submit]');
    if (submitButton.disabled) return;
    const input = form.elements.gameLink;
    const link = gameLink(input.value);
    if (!link) { status.textContent = messages.invalid; return; }
    const account = RP17.uid;
    const value = input.value;
    submitButton.disabled = true;
    status.textContent = 'Spiel wird gesucht …';
    try {
      const stillOpen=()=>form.isConnected && $('#modal').open && account===RP17.uid && input.value===value;
      let result = await RefProOfficial.linkGame(link);
      // The first lookup can enqueue a competition. Read back the shared cache only.
      for (const delay of [3500,8500]) {
        if(result.state!=='pending'||!stillOpen()||document.hidden)break;
        status.textContent='Spielplan wird vorbereitet. RefPro prüft den gemeinsamen Speicher erneut …';
        await new Promise(resolve=>setTimeout(resolve,delay));
        if(!stillOpen()||document.hidden||!navigator.onLine)break;
        result=await RefProOfficial.linkGame(link,true);
      }
      if (!form.isConnected || !$('#modal').open || account !== RP17.uid) return;
      if (input.value !== value) { status.textContent = 'Klicke auf „Spiel übernehmen“, um den geänderten Link zu prüfen.'; return; }
      if (result.state === 'matched') inspect({...result.game,report:gameLink(result.game.report)?.url || link.url},result.checked);
      else status.textContent = messages[result.state] || messages.missing;
    } catch (error) {
      if (form.isConnected) status.textContent = error.status === 401 ? messages.login : messages.unavailable;
    } finally { submitButton.disabled = false; }
  }

  const duplicates = row => RefProSchedule.linkDuplicates(row,db.games,central15);

  function inspect(row, checked) {
    const {exact,possible} = duplicates(row);
    if (!exact.length && !possible.length) return editGame('',draft(row,checked));
    const games = exact.length ? exact : possible;
    show('<h2>' + (exact.length ? 'Spiel bereits vorhanden' : 'Möglicherweise bereits vorhanden') + '</h2>' +
      '<p>Öffne einen vorhandenen Eintrag, um deine Angaben zu prüfen.</p><div class="rp17-easyref-list">' +
      games.map(game => '<button class="secondary" type="button" onclick="RP17Features.gameDetails(' +
        esc(JSON.stringify(game.id)) + ')">' + esc([date(game.date),game.time,[game.home,game.away].join(' – ')].filter(Boolean).join(' · ')) +
        '</button>').join('') + '</div><div class="row">' +
      (exact.length ? '' : '<button type="button" data-link-other>Es ist ein anderes Spiel</button>') +
      '<button type="button" class="secondary" onclick="RefProGameLink.open()">Anderen Link prüfen</button></div>');
    const other = $('[data-link-other]');
    if (other) other.onclick = () => editGame('',draft(row,checked,possible.map(game=>game.id)));
  }

  function draft(row, checked, known = []) {
    const initial = RefProClubs.importVenue({home:row.home, away:row.away, date:row.date, time:row.time, league:row.league,
      venue:row.venue, city:row.city, address:row.address, number:row.number, season:RefProData.seasonFor(row.date),
      status:RefProSchedule.linkStatus(row.status), cost:db.profile.cost??.30, km:null, extra:0, actualExtra:baseCosts12()},central15);
    const game = RefProSchedule.apply(initial,row,central15,{today:today(),checked});
    game.linkImport17 = {...RefProSchedule.trackedLink(game),lookup181:true,officialVenue:{venue:row.venue,city:row.city,address:row.address}};
    return {row,game,known};
  }

  function preview(game) {
    return '<section class="rp17-editor-group" aria-label="Spielvorschau"><div data-link-teams>' + RP17ClubsFor(game,'import') +
      '</div><p data-link-fixture></p>' +
      '<p class="muted">'+esc([game.deb16?.org,game.deb16?.age,game.deb16?.division,
        game.number && 'Spiel Nr. '+game.number,game.address].filter(Boolean).join(' · '))+'</p>' +
      (game.colleagues ? '<p>Gespann · '+esc(game.colleagues)+'</p>' : '') +
      (game.result15 ? '<p>' + esc([game.result15.status, game.result15.hs != null && game.result15.as != null ?
        game.result15.hs+':'+game.result15.as : '',game.result15.periods,game.result15.finish].filter(Boolean).join(' · ')) +
        ' ' + RP17Features.reportLink(game) + '</p>' : '') +
      '<dl class="rp17-game-summary" data-link-travel></dl></section>';
  }

  const resultFields = [
    ['hs','Tore Heim'],['as','Tore Gast'],['periods','Drittelergebnisse'],
    ['overtime','Verlängerung'],['shootout','Penaltyschießen'],['finish','Entscheidung']
  ];
  function resultEditor(game) {
    const result = game.result15;
    if (result?.status !== 'Beendet') return '';
    return '<details class="rp17-editor-group"><summary>Ergebnis korrigieren</summary><div class="rp17-fields">' +
      resultFields.map(([key,label]) => key === 'finish' ?
        select(label,'linkScore_' + key,[...new Set(['','Regulär','Verlängerung','Penaltyschießen','Amtlich',result[key] || ''])],result[key]) :
        field(label,'linkScore_' + key,result[key] ?? '', ['hs','as'].includes(key) ? 'number' : 'text',
          ['hs','as'].includes(key) ? 'min="0" max="999" step="1" required' : 'maxlength="80"')).join('') + '</div></details>';
  }

  function applyResult(form,game) {
    if (!form.elements.linkScore_hs) return;
    const entries = resultFields.map(([key]) => {
      const value = form.elements['linkScore_' + key].value.trim();
      delete game['linkScore_' + key];
      return [key,['hs','as'].includes(key) ? Number(value) : value];
    });
    if (!entries.some(([key,value]) => value !== (game.result15[key] ?? ''))) return;
    game.result15 = {...game.result15,...Object.fromEntries(entries),checked:new Date().toISOString()};
    game.resultManual15 = true;
  }

  function bindPreview(form,game) {
    form.elements.home.required = true;
    form.elements.away.required = true;
    form.elements.role.required = true;
    form.elements.system.required = true;
    form.addEventListener('invalid', event => {
      for (let section = event.target.closest('details'); section; section = section.parentElement?.closest('details')) section.open = true;
    },true);
    function update() {
      const values = Object.fromEntries(new FormData(form));
      const draft = {...game,...values,route17:{outboundMinutes:values.trip_outboundMinutes,inboundMinutes:values.trip_inboundMinutes},
        timePlan19:{before:values.timeBefore19,duration:values.timeDuration19},deb16:game.deb16,competitionEdited17:true};
      const teams = $('#modal [data-link-teams]');
      const changed = draft.home !== game.home || draft.away !== game.away;
      if (changed) {
        teams.textContent = [draft.home,draft.away].filter(Boolean).join(' – ');
      } else if (teams.dataset.changed) teams.innerHTML = RP17ClubsFor(game,'import');
      teams.dataset.changed = changed ? '1' : '';
      $('#modal [data-link-fixture]').textContent = [draft.date && date(draft.date),draft.time,RefProAssignments.header(draft),draft.venue || draft.city]
        .filter(Boolean).join(' · ');
      const plan = RefProTime.plan(draft,db.profile), km = RefProData.number(draft.km);
      const totals = [
        ['Fahrtstrecke',km === null ? 'Offen' : km.toLocaleString('de-DE') + ' km'],
        ['Fahrtkosten',km === null ? 'Offen' : money(km * (RefProData.number(draft.cost) ?? .30))],
        ['Fahrzeit',RefProTime.duration(plan.travel)],['Gesamtabwesenheit',RefProTime.duration(plan.total)]
      ];
      if (plan.departure !== null) totals.push(['Abfahrt',RefProTime.clock(plan.departure)]);
      if (plan.home !== null) totals.push(['Rückkehr',RefProTime.clock(plan.home)]);
      $('#modal [data-link-travel]').innerHTML = totals.map(([label,value]) =>
        '<div><dt>' + esc(label) + '</dt><dd>' + esc(value) + '</dd></div>').join('');
    }
    form.addEventListener('input', () => queueMicrotask(() => { if (form.isConnected) update(); }));
    update();
  }

  function canSave(form, imported) {
    const {exact,possible} = duplicates(imported.row);
    const conflict = exact.length || possible.some(game=>!imported.known.includes(game.id));
    form.querySelector('[data-game-link-save-status]').textContent = conflict ?
      'Inzwischen ist ein passender Eintrag vorhanden. Prüfe den Spiel-Link erneut, um ihn zu öffnen.' : '';
    return !conflict;
  }

  return {add,open,manual,paste,preview,bindPreview,canSave,resultEditor,applyResult};
})();
