globalThis.RP17History = (() => {
  const isImported = game => Boolean(game.historyImport17 || game.excelId);
  const allowed = () => RP17Beta.has('excelImport');
  const quote = value => esc(JSON.stringify(value));
  const pageSize = 12;
  const {inspect,apply,undo:revert,localKey} = RefProHistoryMatch;
  let run;
  const messages = {
    ambiguous:'Mehrere mögliche Begegnungen',
    review:'Wahrscheinliche Begegnung · bitte prüfen',
    duplicate:'Offizielles Spiel bereits in einem anderen Eintrag vorhanden',
    unavailable:'Für diesen Termin fehlen offizielle Spielplandaten',
    missing:'Keine passende Begegnung im geprüften Spielplan'
  };

  function open() {
    if (!allowed()) return;
    if (run?.running) run.stopped = true;
    run = {user:RP17.uid,results:[],page:0};
    show('<h2>Spieldaten vervollständigen</h2><p>RefPro prüft deine bisherigen Tabellenimporte im gemeinsamen Spielplanspeicher.</p>' +
      '<p data-history-progress role="status"></p><div class="row"><button type="button" data-history-start>Prüfung starten</button>' +
      '<button class="secondary" type="button" data-history-stop hidden>Prüfung anhalten</button>' +
      '<button class="secondary" type="button" onclick="closeModal()">Schließen</button></div><div data-history-results></div>');
    $('[data-history-start]').onclick = () => start(run);
    $('[data-history-stop]').onclick = () => { run.stopped = true; };
  }

  const current = job => run === job && job.user === RP17.uid && $('#modal').open && $('[data-history-progress]');
  function persist(games) {
    const previous = db.games;
    db.games = previous.map(game=>games.get(game.id) ?? game);
    if (save()) return true;
    db.games = previous;
    return false;
  }

  async function start(job) {
    if (!allowed() || !current(job) || job.running) return;
    job.running = true;
    job.stopped = false;
    job.page = 0;
    job.results = [];
    job.examined = 0;
    job.matched = 0;
    job.failed = false;
    const ids = db.games.filter(game=>isImported(game) && !localKey(game)).map(game=>game.id);
    const startButton = $('[data-history-start]');
    const stopButton = $('[data-history-stop]');
    startButton.disabled = true;
    stopButton.hidden = false;
    $('[data-history-progress]').textContent = 'Gespeicherte Spielpläne werden geladen …';
    $('[data-history-results]').replaceChildren();
    try {
      await RefProOfficial.load();
      const index = RefProOfficial.historyIndex();
      const content = central15;
      const remote = new WeakMap();
      const proposed = new Map();
      const indexed = new Map(db.games.map(game=>[game.id,game]));
      for (let offset=0; offset<ids.length && current(job) && !job.stopped; offset+=25) {
        for (const id of ids.slice(offset,offset+25)) {
          const game = indexed.get(id);
          if (!game || localKey(game)) continue;
          job.examined++;
          const answer = inspect(game,index,content,remote);
          if (answer.state==='matched') {
            const key = answer.row.key;
            proposed.set(key,[...(proposed.get(key) ?? []),{game:structuredClone(game),answer}]);
          } else job.results.push({id,state:answer.state,choices:answer.choices});
        }
        $('[data-history-progress]').textContent = job.examined + ' von ' + ids.length + ' Spielen geprüft …';
        await new Promise(resolve=>setTimeout(resolve,0));
      }
      if (!current(job) || job.stopped) return;
      const candidates = [...proposed.values()];
      for (let offset=0; offset<candidates.length && current(job) && !job.stopped; offset+=25) {
        const claims = new Map(db.games.flatMap(game=>localKey(game) ? [[localKey(game),game.id]] : []));
        const latest = new Map(db.games.map(game=>[game.id,game]));
        const changes = new Map();
        for (const matches of candidates.slice(offset,offset+25)) {
          for (const {game,answer} of matches) {
            const id = game.id, previous = latest.get(id);
            if (!previous || localKey(previous)) continue;
            const key = answer.row.key;
            if (matches.length > 1 || claims.has(key))
              job.results.push({id,state:'duplicate',choices:answer.choices});
            else if (!RefProData.equal(previous,game))
              job.results.push({id,state:'review',choices:answer.choices});
            else {
              changes.set(id,apply(previous,answer.row,content));
              claims.set(key,id);
            }
          }
        }
        if (changes.size && !persist(changes)) {
          job.failed = true;
          break;
        }
        job.matched += changes.size;
        $('[data-history-progress]').textContent = job.matched + ' Zuordnungen gespeichert …';
        await new Promise(resolve=>setTimeout(resolve,0));
      }
    } catch {
      job.failed = true;
    } finally {
      job.running = false;
      if (current(job)) {
        startButton.disabled = false;
        startButton.textContent = 'Erneut prüfen';
        stopButton.hidden = true;
        results();
      }
      if (job.user===RP17.uid && job.matched) render();
    }
  }

  function results() {
    if (!run || !current(run) || run.running) return;
    const totals = state => run.results.filter(row=>row.state===state).length;
    const review = totals('review') + totals('ambiguous') + totals('duplicate');
    const unavailable = totals('unavailable'), missing = totals('missing');
    $('[data-history-progress]').textContent = (run.failed ? 'Prüfung unterbrochen. Du kannst sie erneut starten. ' : run.stopped ? 'Prüfung angehalten. ' : '') +
      run.examined + ' geprüft · ' + run.matched + ' zugeordnet · ' + review + ' zu prüfen · ' +
      unavailable + ' ohne verfügbare Spielplandaten · ' + missing + ' ohne Treffer.';
    const pages = Math.ceil(run.results.length/pageSize);
    run.page = Math.max(0,Math.min(run.page,pages-1));
    const page = run.results.slice(run.page*pageSize,(run.page+1)*pageSize);
    $('[data-history-results]').innerHTML = page.map(item=>{
      const game = db.games.find(row=>row.id===item.id);
      if (!game) return '';
      const label = [date(game.date),game.time,game.venue||game.city,game.league||game.competitionAge17].filter(Boolean).join(' · ');
      const options = (item.choices ?? []).map(row=>{
        const claimed = db.games.find(other=>other.id!==game.id && localKey(other)===row.key);
        const description = RefProOfficial.label(row);
        return '<article class="rp17-import-review">' + RefProClubs.title(row,central15,'import') + '<p>' + esc(description) + '</p>' +
          (claimed ? '<button type="button" class="secondary" onclick="RP17Features.gameDetails(' + quote(claimed.id) +
            ')">Vorhandenes Spiel öffnen</button>' : '<button type="button" class="secondary" onclick="RP17History.choose(' +
            quote(item.id) + ',' + quote(row.key) + ')">Zuordnen</button>') + '</article>';
      }).join('');
      return '<details class="rp17-import-sheet"><summary>' + esc(label) + '</summary><p>' + esc(messages[item.state]) + '</p>' + options + '</details>';
    }).join('') + (pages > 1 ? '<div class="row"><button type="button" class="secondary" onclick="RP17History.page(-1)"' +
      (!run.page ? ' disabled' : '') + '>Zurück</button><span>Seite ' + (run.page+1) + ' von ' + pages +
      '</span><button type="button" class="secondary" onclick="RP17History.page(1)"' + (run.page+1===pages ? ' disabled' : '') +
      '>Weiter</button></div>' : '');
  }

  function choose(id,key) {
    if (!allowed() || !current(run) || run.running) return;
    const game = db.games.find(row=>row.id===id);
    if (!game || localKey(game)) return;
    const answer = inspect(game,RefProOfficial.historyIndex(),central15);
    const row = answer.choices?.find(match=>match.key===key);
    if (!row || db.games.some(other=>other.id!==id && localKey(other)===key)) return;
    if (!persist(new Map([[id,apply(game,row,central15)]]))) return;
    run.results = run.results.filter(item=>item.id!==id);
    run.matched++;
    results();
    render();
  }

  function undo(id) {
    if (!allowed()) return;
    const game = db.games.find(item=>item.id===id);
    if (!game?.historyOfficial17 || !RP17Dialog.confirmDiscard()) return;
    if (persist(new Map([[id,revert(game)]]))) RP17Features.gameDetails(id);
  }

  function page(delta) { if (current(run)) { run.page+=delta; results(); } }

  return {isImported,open,choose,undo,page};
})();
