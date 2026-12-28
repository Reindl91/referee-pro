const RP17Features = (() => {
  const calendarPaused = () => globalThis.RefProConfig?.releaseSite ?
    globalThis.RefProConfig.easyRefOnline!==true : globalThis.RefProConfig?.easyRefOnline===false;
  const calendarHint = 'Der EasyRef-Onlineabruf ist in dieser Version nicht freigegeben. Der Import einer eigenen ICS-Datei ist verfügbar.';
  const settings = () => db.ui17 ??= {};
  let calendarBusy = false, calendarSummary = '', debTask, debQueued = false, debMessage = '';
  let addressMessage = '';
  let nextDeb = 0;
  const quote = value => esc(JSON.stringify(value));

  function calendarSettings() {
    if (calendarPaused()) return '<p>'+calendarHint+'</p>';
    return '<p>Du startest den Abruf unter Spiele. Prüfe neue oder geänderte Einteilungen vor der Übernahme.</p>';
  }

  function calendarActions() {
    return !calendarPaused() && RP17.active() ?
      '<button type="button" onclick="RP17Features.fetchSavedCalendar()">EasyRef – Spiele abrufen</button>' : '';
  }

  function openCalendarProfile() {
    closeModal();
    RefProShell.open('Profil');
    const section = $('[data-settings-group="calendar"]');
    if (section) {
      section.open = true;
      section.scrollIntoView();
    }
  }

  function setCalendarSummary(count, pending) {
    calendarSummary = count.added + ' neu übernommen · ' + count.changed + ' Einteilungen aktualisiert' +
      (count.linked ? ' · ' + count.linked + ' vorhandene Spiele verknüpft' : '') +
      (pending ? ' · ' + pending + ' zur Prüfung' : '');
  }

  async function fetchSavedCalendar() {
    if (calendarPaused() || !RP17.active() || calendarBusy) return;
    const link = RP17.calendarLink();
    if (!link) {
      show('<h2>EasyRef – Spiele abrufen</h2><p>Hinterlege zuerst deinen persönlichen Kalenderlink.</p>' +
        '<button onclick="RP17Features.openCalendarProfile()">EasyRef-Link im Profil hinterlegen</button>' +
        '<button class="secondary" onclick="closeModal()">Schließen</button>');
      return;
    }
    const uid = RP17.uid;
    show('<h2>EasyRef – Spiele abrufen</h2><p id="calmsg" role="status">Kalender wird geladen …</p>' +
      '<button class="secondary" onclick="closeModal()">Schließen</button>');
    const status = $('#calmsg');
    const accepts = () => RP17.active() && RP17.uid === uid && RP17.calendarLink() === link;
    const current = () => status.isConnected && $('#modal').open && accepts();
    calendarBusy = true;
    try {
      const calendar = await RefProAuth.service('calendar', {url: link},'POST',{accountId:uid});
      if (!current()) return;
      const feed = await RefProEasyRef.feedKey(link);
      if (!current()) return;
      const notice = calendar.stale ? 'EasyRef ist gerade nicht erreichbar. Gezeigt werden die zuletzt gespeicherten Einteilungen.' : '';
      await previewCalendar(calendar.ics, notice, {feed, fresh:!calendar.stale, current, accepts});
    } catch (error) {
      if (current()) status.textContent = error.status === 403 ?
        'Der EasyRef-Abruf ist derzeit nicht freigegeben.' : error.status === 429 ?
        'Das Abruflimit ist erreicht. Versuche es später erneut.' :
        'Der Kalender konnte nicht geladen werden. Prüfe die Verbindung und deinen gespeicherten EasyRef-Link.';
    } finally { calendarBusy = false; }
  }

  async function debSync(manual = false, specificId, assignments = false, followUp = false) {
    if (specificId && db.games.some(game=>game.id===specificId && !RefProSchedule.supportsDeb(game))) return '';
    if (globalThis.RefProConfig?.officialOnline===false && !db.games.some(g=>g.linkImport17?.lookup181)) return 'Spielplanabruf deaktiviert.';
    if (!RP17.active()) return debMessage;
    if (debTask) {
      if (followUp) debQueued = true;
      if (!assignments) return debTask;
      await debTask;
      return debSync(manual, specificId, assignments);
    }
    if (!manual && Date.now() < nextDeb) return debMessage;
    if (specificId && db.games.some(game => game.id === specificId && RefProSchedule.complete(game))) return 'Das Endergebnis ist bereits gespeichert.';
    nextDeb = Date.now() + 60_000;
    debTask = (async () => {
      try {
        if (assignments && navigator.onLine) await sync15();
        debMessage = await RefProOfficial.sync(assignments, Boolean(specificId),specificId);
      } catch { debMessage = 'Der Spielplanabgleich wird später erneut versucht.'; }
      finally {
        debTask = null;
        if (debQueued) {
          debQueued = false;
          const account = RP17.uid;
          setTimeout(() => { if (account === RP17.uid) debSync(true, null, false, true); }, 0);
        }
        if (['Home','Spiele'].includes(tab) && RP17.viewReady()) render();
      }
      return debMessage;
    })();
    if (['Spiele','Home'].includes(tab) && RP17.viewReady()) render();
    return debTask;
  }

  async function manualDeb(button, assignments = false) {
    button.disabled = true;
    const text = await debSync(true, null, assignments);
    button.disabled = false;
    const label = $('#rp17-deb-message');
    if (label) label.textContent = text || '';
  }

  async function feeLookup(i) {
    const status = $('#liveStatus'), form = $('#feeForm');
    if (!status || !form) return;
    if (db.games.some(game=>game.id===i && !RefProSchedule.supportsDeb(game))) return;
    if (!RP17.active()) { status.textContent = 'Online-Abgleich nach Anmeldung verfügbar.'; return; }
    status.textContent = 'DEB LIVE wird abgefragt …';
    const choice = form.elements.tariff.value;
    const message = await debSync(true, i);
    if (!status.isConnected) return;
    const saved = db.games.find(game => game.id === i);
    const proposed = saved?.tariff;
    if (proposed && tariffs[proposed] && form.elements.tariff.value === choice) {
      form.elements.tariff.value = proposed;
      form.dataset.liveTariff = proposed;
      form.dataset.liveSource = saved.deb16?.source || '';
      form.dispatchEvent(new Event('input'));
    }
    status.textContent = (saved?.officialLeague17 ? 'Offizielle Spielklasse: ' + saved.officialLeague17 + '. ' : '') + message;
  }

  function repairCalendarAddresses() {
    const original = db.games;
    let count = 0;
    const updated = original.map(game => {
      const address = RefProAddress.calendarAddressRepair(game);
      if (!address) return game;
      count++;
      const fixed = RefProAddress.normalizeCalendarVenue(game,central15?.venues ?? []);
      return fixed !== game ? fixed : {...game, venue:RefProAddress.venueName(game.venue), city:address.city, address17:address, address:RefProAddress.format(address)};
    });
    if (!count) return;
    db.games = updated;
    if (!save()) { db.games = original; return; }
    addressMessage = count === 1 ? 'Eine Stadionadresse wurde korrigiert.' : count + ' Stadionadressen wurden korrigiert.';
    render();
  }

  function gamesPanel() {
    const repairAvailable = db.games.some(RefProAddress.calendarAddressRepair);
    return '<div class="card"><h2>Spielplan und Ergebnisse</h2><p id="rp17-deb-message" class="muted" role="status">' + esc(debMessage) + '</p>' +
      (globalThis.RefProConfig?.officialOnline===false ? '<p>Der allgemeine Spielplanabruf ist pausiert. Einzelne Spiel-Links werden über freigegebene Quellen geprüft.</p>' :
        RP17.active() ? '<button class="secondary" onclick="RP17Features.manualDeb(this)">Mit DEB LIVE abgleichen</button> <button class="secondary" onclick="RP17Features.manualDeb(this,true)">Liga und Honorar neu prüfen</button>' :
        '<p>Melde dich für den automatischen Ergebnisabgleich an.</p>') +
      (calendarSummary ? '<p role="status">EasyRef · ' + esc(calendarSummary) + '</p>' : '') +
      (RP17.active() && db.games.some(game => game.calendarUid) ? '<p class="muted" role="status">' +
        esc(db.games.filter(game => game.calendarUid && game.officialId15).length + ' EasyRef-Spiele offiziell zugeordnet' +
          (debTask ? ' · Spielklassenerkennung läuft' : db.officialAssignmentChecked17 ?
            ' · Letzter erfolgreicher Abgleich: ' + new Date(db.officialAssignmentChecked17).toLocaleString('de-DE') : '')) + '</p>' : '') +
      (repairAvailable ? '<p><button class="secondary" onclick="RP17Features.repairCalendarAddresses()">EasyRef-Stadionadressen korrigieren</button></p>' : '') +
      (addressMessage ? '<p role="status">' + esc(addressMessage) + '</p>' : '') +
      (db.calendar17Conflicts?.length ? '<p>' + db.calendar17Conflicts.length +
        ' EasyRef-Einteilungen benötigen eine manuelle Prüfung. <button class="secondary" onclick="calendarImport()">EasyRef öffnen</button></p>' : '') + '</div>';
  }

  function officialCard(game) {
    if (!RefProSchedule.supportsDeb(game)) return reportLink(game);
    const row = game.result15;
    const source = RefProScheduleData.url(game.deb16?.source, 'report');
    return '<div class="rp17-official">' +
      (game.officialLeague17 ? '<small>Offizielle Spielklasse · ' + esc(game.officialLeague17) + '</small>' : '') +
      (row?.periods ? '<small>Drittel · ' + esc(row.periods) + '</small>' : '') +
      (row?.overtime ? '<small>Verlängerung · ' + esc(row.overtime) + '</small>' : '') +
      (row?.shootout ? '<small>Penaltyschießen · ' + esc(row.shootout) + '</small>' : '') +
      (source && source !== row?.source ? '<a target="_blank" rel="noopener noreferrer" href="' +
        esc(RefProScheduleData.reportHref(source)) + '">Offizieller Spielbericht</a>' : '') + '</div>';
  }

  function reportLink(game, officialOnly = false) {
    const fromDeb = RefProSchedule.supportsDeb(game);
    const official = fromDeb && (RefProScheduleData.url(game.result15?.source,'report') || RefProScheduleData.url(game.deb16?.source,'report') || RefProScheduleData.url(game.officialImportLink17,'report'));
    const manual = game.resultManual15 && safeURL15(game.result15?.source);
    const url = RefProScheduleData.reportHref(official) || ((!officialOnly || !fromDeb) && manual);
    return url ? '<a class="btn secondary" target="_blank" rel="noopener noreferrer" href="' + esc(url) + '">' +
      (official ? 'Offizieller Spielbericht' : 'Spielbericht öffnen') + '</a>' : '';
  }

  function resultLines(game) {
    const result = game.result15;
    if (!result) return '';
    const lines = [result.periods && 'Drittel · ' + result.periods,
      result.overtime && 'Verlängerung · ' + result.overtime,
      result.shootout && 'Penaltyschießen · ' + result.shootout,
      result.finish === 'Regulär' && result.status === 'Beendet' ? 'Reguläre Spielzeit' :
      !result.overtime && !result.shootout && result.finish,
      ['Abgesagt','Verschoben','Abgebrochen','Unterbrochen','Läuft'].includes(result.status) && 'Offizieller Spielstatus · ' + result.status].filter(Boolean);
    return lines.length ? '<div class="rp17-result-lines">' + lines.map(line => '<small>' + esc(line) + '</small>').join('') + '</div>' : '';
  }

  function gameDetails(id) {
    const game = db.games.find(row => row.id === id);
    if (!game) return;
    const key = quote(id);
    const result = game.result15;
    const heading = result && Number.isInteger(result.hs) && Number.isInteger(result.as) ? '' :
      '<h3 class="rp17-club-title rp17-club-detail">' + RP17ClubsFor(game,'game-details') + '</h3>';
    const values = [['Termin',[date(game.date),game.time].filter(Boolean).join(' · ')], ['Spielklasse',RefProAssignments.header(game)],
      ['Einsatz',[RefProFees.roleFrom(game.role) || game.role || game.officialRole181,game.system && RefProAssignments.labelSystem(RefProFees.systemFrom(game.system))].filter(Boolean).join(' · ')],
      ['Honorar',hasNum(game.fee) ? money(game.fee) : 'Offen']];
    const crew=RefProCrew.parse(game.colleagues);
    const lineup=crew.length?'<section class="crew19-list"><h3>Schiedsrichterteam</h3>'+
      (game.officialRole181?'<div class="row spread"><b>Ich</b><span>'+esc(game.officialRole181)+'</span></div>':'')+
      crew.filter(p=>RefProCrew.key(p.name)!==RefProCrew.key(db.profile.name)).map(p=>'<div class="row spread"><b>'+esc(p.name)+'</b><span>'+esc(p.role)+'</span></div>').join('')+'</section>':'';
    show('<h2>Spieldetails</h2>' + heading + score15(game) + '<dl class="rp17-game-summary">' + values.map(([label,value]) =>
      '<div><dt>' + label + '</dt><dd>' + esc(value || 'Offen') + '</dd></div>').join('') + '</dl>' +
      '<div class="row"><button onclick="editGame(' + key + ')">Bearbeiten</button>' +
      '<button class="secondary" onclick="receipt(' + key + ')">Abrechnung erstellen</button>' + (!result ? reportLink(game) : '') + '</div>' +
      lineup + RefProNavigation.panel(game) + RefProOfficial.details(game) + RefProTime.panel(game) + '<details class="rp17-secondary-actions"><summary>Fahrt und Ausgaben</summary>' +
      RP17Reports.perGame(game) + '</details><details class="rp17-secondary-actions"><summary>Weitere Aktionen</summary><div class="row">' +
      '<button class="secondary" onclick="result15(' + key + ')">Ergebnis bearbeiten</button>' +
      '<button class="secondary" onclick="docs15(' + key + ')">Dokumente</button>' +
      '<button class="secondary" onclick="calendar(' + key + ')">Kalender</button></div></details>');
  }

  function notes(id) {
    const game = db.games.find(row => row.id === id);
    if (!game) return;
    show('<h2>Notizen zum Spiel</h2><form onsubmit="RP17Features.saveNotes(event,' + quote(id) + ')">' +
      area('Persönliche Notizen','notes',game.notes || '') +
      '<div class="row"><button>Speichern</button><button type="button" class="secondary" onclick="RP17Dialog.dismiss()">Schließen</button></div></form>');
  }

  function saveNotes(event,id) {
    event.preventDefault();
    const game = db.games.find(row => row.id === id);
    if (!game) return;
    const previous = game.notes;
    game.notes = event.currentTarget.elements.notes.value;
    if (!save()) { game.notes = previous; return; }
    closeModal();
    render();
  }

  function archivedReceipts() {
    return '<section class="card"><h2>Archivierte Abrechnungen</h2>' + db.receipts.map(row =>
      '<div class="rp13-exp-row"><div><b>' + esc(row.number) + '</b><small>' + esc([row.g?.home, row.g?.away].filter(Boolean).join(' – ')) +
      ' · ' + money((row.net ?? originalReceiptTotal17(row.g)) + (row.vat || 0)) + '</small></div><div class="row"><button class="secondary" onclick="viewReceipt(' +
      quote(row.id) + ')">Öffnen</button><button class="secondary" onclick="deleteReceipt(' + quote(row.id) + ')">Löschen</button></div></div>').join('') +
      (db.receipts.length ? '' : '<p class="muted">Keine archivierten Abrechnungen.</p>') + '</section>';
  }

  function expenses() {
    const rows = seasonExpenses().slice().sort((a, b) => String(b.date || '').localeCompare(a.date || ''));
    return '<section class="card"><div class="row spread"><h2>Berufliche Ausgaben · ' + esc(season) +
      '</h2><button onclick="expense12()">Ausgabe erfassen</button></div>' + rows.map(row =>
        '<div class="rp13-exp-row"><div><b>' + esc(row.title) + '</b><small>' + esc(date(row.date) === '—' ? row.dateNote || 'Ohne Datum' : date(row.date)) +
        ' · ' + esc(row.category || 'Sonstiges') + (row.attachment ? ' · Beleg' : '') + '</small></div>' +
        '<button class="secondary" onclick="expense12(' + quote(row.id) + ')">' + money(row.amount) + '</button></div>').join('') +
      (rows.length ? '' : '<p class="muted">Keine beruflichen Ausgaben erfasst.</p>') + '</section>';
  }

  function pickSeason(value) {
    season = value;
    statFilters.month = '';
    statFilters.league = '';
    statFilters.age = '';
    Object.assign(settings(), {viewSeason: value, stat_month: '', stat_league: '', stat_age: ''});
    save();
    render();
  }

  function pickView(name, value) {
    if (name === 'gameTab') settings().gameTab = gameTab14 = value;
    else {
      const field = name === 'statState' ? 'state' : name;
      settings()['stat_' + field] = statFilters[field] = value;
    }
    save();
    render();
    if (name === 'gameTab' && value === 'past' && RP17.active() &&
        db.games.some(game=>RefProSchedule.supportsDeb(game) && game.officialId15 && ['done','unconfirmed'].includes(state12(game)) && !RefProSchedule.complete(game))) {
      const account = RP17.uid;
      // Read the shared cache as the user opens the results view; matching stays coalesced.
      RefProOfficial.load(true).then(() => { if (account === RP17.uid) debSync(true,null,false,true); });
    }
  }

  async function refreshResult(i) {
    if (db.games.some(game=>game.id===i && !RefProSchedule.supportsDeb(game))) return;
    await sync15();
    alert(await debSync(true, i));
  }

  const background = () => {
    if (!RP17.active() || !navigator.onLine || $('#modal').open) return;
    if (RP17Trips.useSaved() && (tab === 'Home' || tab === 'Spiele')) render();
    debSync();
    RP17Setup.ready();
  };

  return {calendarSettings, calendarActions, openCalendarProfile, setCalendarSummary, fetchSavedCalendar, background,
    manualDeb, feeLookup, gamesPanel, repairCalendarAddresses, officialCard, reportLink, resultLines, gameDetails, notes, saveNotes,
    archivedReceipts, expenses, pickSeason, pickView, refreshResult,
    syncOfficial: () => debSync(true, null, false, true)};
})();

const render17Base = render;
render = () => {
  render17Base();
  if (!RP17.nowActive || !$('#nav').children.length) return;
  RP17Reports.preferences();
  if (tab === 'Home' || tab === 'Spiele') $('#main').insertAdjacentHTML('beforeend', RP17Setup.panel());
  RP17Setup.ready();
  if (tab === 'Spiele') $('#main').insertAdjacentHTML('beforeend', RP17Features.gamesPanel());
  if (tab === 'Statistik') {
    $('#main').insertAdjacentHTML('beforeend', RefProVenueStats.panel());
    RefProStatistics.layout();
  }
  if (tab === 'Finanzen') {
    // Replace legacy payment tracking with the direct-at-game income model.
    $('#main').innerHTML = '<h1>Finanzen</h1>' + RP17Reports.financePanel() + RP17Features.expenses() +
      RP17Reports.taxPanel() + RP17Features.archivedReceipts() +
      '<div class="card"><h2>Weitere Exporte</h2><button class="secondary" onclick="csv()">Spiele als CSV exportieren</button></div>';
  }
};
document.addEventListener('click', event => {
  const card = event.target.closest?.('[data-game-card]');
  if (card && !event.target.closest('button,a,input,label,select,textarea,summary,[data-dismiss-menu]') && !getSelection()?.toString()) {
    RP17Features.gameDetails(card.dataset.gameCard);
  }
});
lookupMatch = RP17Features.feeLookup;
