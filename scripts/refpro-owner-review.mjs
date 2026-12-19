// Pure, operator-facing proposals. No decisions here authorize a write.
import {previewOwnerReconciliation} from './refpro-release-merge.mjs';

const {equal} = globalThis.RefProData;
const filled = value => value !== null && value !== undefined && value !== '';
const unique = (rows, label) => {
  const index = new Map(rows.map(row => [row.id, row]));
  if (index.size !== rows.length || rows.some(row => typeof row.id !== 'string' || !row.id.trim()))
    throw new Error('Missing or duplicate ' + label + ' ID');
  return index;
};
const fields = (left, right) => [...new Set([...Object.keys(left), ...Object.keys(right)])]
  .filter(key => !equal(left[key],right[key])).sort();
const importFields = new Set(['id','historyImport17','city','venue','arenaId17']);

function historyCandidate(game, existing) {
  // A similar imported row is a suggestion, never a fallback for conflicting official IDs.
  if (!game.historyImport17 || !existing.historyImport17 ||
      [game,existing].some(g => g.officialKey17 || g.officialId15 || g.calendarUid)) return false;
  return ['date','season','league','fee','hours'].every(k => filled(game[k]) && equal(game[k],existing[k])) &&
    fields(game,existing).every(k => importFields.has(k));
}

function expenseCandidate(expense, existing) {
  if (!expense.historyImport17 || !existing.historyImport17 || !filled(expense.date) ||
      !Number.isFinite(expense.amount)) return false;
  return fields(expense,existing).every(k => k === 'id' || k === 'historyImport17');
}

function oneToOne(rows) {
  const targets = new Map();
  for (const list of rows) for (const row of list) targets.set(row.id, (targets.get(row.id) ?? 0) + 1);
  return rows.map(list => list.length === 1 && targets.get(list[0].id) === 1 ? list[0] : null);
}

export function previewOwnerDecisions(production, beta) {
  for (const db of [production, beta]) {
    for (const key of ['games','expenses','receipts']) unique(db[key] ?? [], key);
  }
  const base = previewOwnerReconciliation(production, beta);
  const primary = unique(production.games ?? [], 'games');
  const incoming = unique(beta.games ?? [], 'games');
  const reserved = new Set(base.games.filter(g => g.state === 'merge').map(g => g.target));
  const history = oneToOne(base.games.map(row => row.state !== 'review' ? [] :
    row.candidates.map(id => primary.get(id)).filter(g => !reserved.has(g.id) &&
      historyCandidate(incoming.get(row.source),g))));
  const games = base.games.map((row,i) => {
    const target = history[i];
    if (!target) return row;
    return {...row, proposal:'retain-import', proposedTarget:target.id,
      changed:fields(incoming.get(row.source),target)};
  });
  const links = new Map(games.map(g => [g.source,g]));
  const receipts = base.receipts.map((row,i) => {
    const game = links.get(beta.receipts[i].g?.id);
    const proposedGame = game?.state === 'add' ? game.source : game?.target ?? game?.proposedTarget;
    return {...row, state:!proposedGame || row.candidates.length || game.state === 'review' ? 'review' : 'add',
      proposedGame:proposedGame ?? null};
  });
  const expenses = beta.expenses ?? [];
  const existing = production.expenses ?? [];
  const matches = oneToOne(expenses.map(x => existing.filter(y => expenseCandidate(x,y))));
  return {games,receipts,settings:base.settings,expenses:expenses.map((row,i) => ({
    source:row.id,state:'review',proposedTarget:matches[i]?.id ?? null
  }))};
}

// Requires a separately verified decision envelope. Only materialize a detached
// preview. Compare both values and identity before copying any selected field.
export function previewFinanceChoices(production, beta, official, decision, planHash) {
  if (decision?.purpose !== 'dry-run-only' || decision.format !== 'RefPro-Planung-1' ||
      !/^[0-9a-f]{64}$/.test(planHash) || decision.planHash !== planHash)
    throw new Error('Invalid simulation scope');
  const db = structuredClone(production);
  const primary = unique(db.games,'games'), incoming = unique(beta.games,'games');
  const seen = new Set(), applied = [];
  const claim = label => {
    if (seen.has(label)) throw new Error('Ambiguous plan');
    seen.add(label);
  };
  const supported = (key,v) => key === 'feeConfirmed' ? typeof v === 'boolean' :
    ['km','actualExtra'].includes(key) && ['number','string'].includes(typeof v) &&
    String(v).trim() !== '' && Number.isFinite(Number(v));
  for (const row of official) {
    const p = primary.get(row.target), b = incoming.get(row.source);
    if (!/^S[0-9]+$/.test(row.code) || !p || !b || !row.official ||
        [primary,incoming].some(index => [...index.values()].filter(g => g.officialKey17 === row.official).length !== 1) ||
        [p,b].some(g => g.officialKey17 !== row.official) ||
        ['date','time','home','away'].some(k => !filled(p[k]) || p[k] !== b[k]))
      throw new Error('Changed fixture identity');
    claim(row.code);
    claim('primary:' + p.id);
    claim('incoming:' + b.id);
    for (const item of row.finance) {
      const key = item.key, code = row.code + '.' + key;
      claim(code);
      const choice = decision.choices[code];
      if (!['beta','keep'].includes(choice) || !supported(key,p[key]) || !supported(key,b[key]) ||
          p[key] !== item.production || b[key] !== item.beta || p[key] === b[key])
        throw new Error('Unresolved or changed financial pair');
      if (choice === 'beta') {
        p[key] = b[key];
        applied.push(code);
      }
    }
  }
  if (Object.keys(decision.choices).some(code => code.includes('.') && !seen.has(code)))
    throw new Error('Unmatched decision');
  return {db,applied};
}
