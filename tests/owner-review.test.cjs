const test = require('node:test');
const assert = require('node:assert/strict');
const load = () => import('../scripts/refpro-owner-review.mjs');
const game = {id:'p', date:'2026-03-01', league:'U17', season:'25/26', fee:80, hours:4, historyImport17:'batch1', km:70};
const other = {...game, id:'b', historyImport17:'batch2', city:'Beispiel'};
const receipt = {id:'r', g:{id:'b'}};

test('a unique sparse import is review-only and the receipt follows the proposed ID', async () => {
  const {previewOwnerDecisions} = await load();
  const inputs = [{games:[game]},{games:[other],receipts:[receipt]}];
  const before = structuredClone(inputs);
  const result = previewOwnerDecisions(...inputs);
  assert.equal(result.games[0].state,'review');
  assert.equal(result.games[0].proposedTarget,'p');
  assert.equal(result.receipts[0].state,'review');
  assert.equal(result.receipts[0].proposedGame,'p');
  assert.deepEqual(inputs,before);
});

test('no history choice on ambiguity, official identity or different financial data',async () => {
  const {previewOwnerDecisions} = await load();
  for (const [prod,beta] of [
    [[game],[{...other,km:0}]],[[game],[{...other,officialKey17:'x'}]],
    [[game,{...game,id:'p2'}],[other]],[[game],[other,{...other,id:'b2'}]],
    [[game],[{...other,notes:'new'}]]
  ]) assert.equal(previewOwnerDecisions({games:prod},{games:beta}).games[0].proposedTarget,undefined);
});

test('reject duplicate IDs and do not silently add an unlinked receipt',async () => {
  const {previewOwnerDecisions} = await load();
  assert.throws(()=>previewOwnerDecisions({games:[game,game]},{}),/duplicate/);
  const result=previewOwnerDecisions({},{receipts:[receipt]});
  assert.equal(result.receipts[0].state,'review');
  assert.equal(result.receipts[0].proposedGame,null);
});

test('expense matches ignore only batch and ID, and still need review',async () => {
  const {previewOwnerDecisions}=await load();
  const expense={id:'a',title:'Train',amount:3,date:game.date,historyImport17:'old'};
  const review = rows=>previewOwnerDecisions({expenses:[expense]},{expenses:rows}).expenses;
  const incoming = {...expense,id:'b',historyImport17:'new'};
  assert.deepEqual(review([incoming]),[{source:'b',state:'review',proposedTarget:'a'}]);
  assert.equal(review([{...incoming,amount:0}])[0].proposedTarget,null);
  assert.ok(review([incoming,{...incoming,id:'c'}]).every(x=>!x.proposedTarget));
});

test('finance preview preserves zero, false and unselected fields without mutating inputs',async () => {
  const {previewFinanceChoices} = await load();
  const g = {officialKey17:'x',date:'2026-03-01',time:'19:30',home:'A',away:'B'};
  const p = {games:[{...g,id:'p',km:30,feeConfirmed:true,notes:'kept',actualExtra:4}]};
  const b = {games:[{...g,id:'b',km:0,feeConfirmed:false,notes:'other',actualExtra:'6'}]};
  const rows = [{code:'S01',source:'b',target:'p',official:'x',finance:['km','feeConfirmed','actualExtra']
    .map(key=>({key,production:p.games[0][key],beta:b.games[0][key]}))}];
  const planHash = 'a'.repeat(64);
  const decision = {format:'RefPro-Planung-1',purpose:'dry-run-only',planHash,
    choices:{'S01.km':'beta','S01.feeConfirmed':'beta','S01.actualExtra':'keep'}};
  const run = (beta=b,list=rows,d=decision) => previewFinanceChoices(p,beta,list,d,planHash);
  const before = structuredClone([p,b]);
  const result = run();
  assert.deepEqual(result.db.games,[{...p.games[0],km:0,feeConfirmed:false}]);
  assert.deepEqual([p,b],before);
  assert.throws(()=>run(b,rows,{...decision,purpose:'live'}),/scope/);
  assert.throws(()=>run(b,rows,{...decision,planHash:'b'.repeat(64)}),/scope/);
  assert.throws(()=>run(b,[...rows,...rows]),/Ambiguous/);
  assert.throws(()=>run(b,[]),/Unmatched/);
  assert.throws(()=>run({games:[{...b.games[0],km:1}]}),/changed financial/);
  assert.throws(()=>run({games:[{...b.games[0],time:'19:31'}]}),/identity/);
  assert.throws(()=>run(b,rows,{...decision,choices:{}}),/Unresolved/);
});
