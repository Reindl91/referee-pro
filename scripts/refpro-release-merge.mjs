import '../assets/data17.js';

const {equal,gameFinance,summarize}=globalThis.RefProData;
const text=value=>String(value ?? '').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/ß/g,'ss').replace(/[^a-z0-9]+/g,' ').trim();
const present=value=>value!==undefined && value!==null && value!=='';
const keyed=(value,prefix)=>present(value) ? prefix+String(value).trim() : '';
const finance=new Set(['fee','feeConfirmed','feeLocked','feeManual17','feeReason','feeSource','km','cost','hours',
  'travelTime','actualTravel17','actualExtra','extra','timeSurcharge','travelReimbursement17','vat','paymentState','paid','rate','tariff']);
const ignore=new Set(['id','liveCheckedAt','officialAssignmentChecked17','calendarSequence17']);
const allKeys=(a,b)=>[...new Set([...Object.keys(a ?? {}),...Object.keys(b ?? {})])].sort();
const competitionConflict=(a,b)=>['association','competitionAge17','competitionDivision17'].some(
  key=>present(a[key]) && present(b[key]) && text(a[key])!==text(b[key]));
const team=(game,side)=>text(game[side+'Club17'] || game[side]);
const sameSide=(a,b,side)=>Boolean(team(a,side) && team(a,side)===team(b,side) ||
  text(a[side]) && text(a[side])===text(b[side]));

function evidence(game,target) {
  const identities=row=>new Set([
    keyed(row.id,'id:'),keyed(row.calendarUid,'calendar:'),
    (row.officialKey17 || keyed(row.officialId15,'deb-online.live:')).trim().toLowerCase()
  ].filter(Boolean));
  const strong=[...identities(game)].some(key=>identities(target).has(key));
  const gameOfficial=(game.officialKey17 || keyed(game.officialId15,'deb-online.live:')).toLowerCase();
  const targetOfficial=(target.officialKey17 || keyed(target.officialId15,'deb-online.live:')).toLowerCase();
  if (gameOfficial && targetOfficial && gameOfficial!==targetOfficial) return strong ? 'review' : '';
  if (strong) return 'exact';
  if (!game.date || game.date!==target.date) return '';
  const teams=sameSide(game,target,'home') && sameSide(game,target,'away');
  const sameTime=present(game.time) && game.time===target.time;
  if (teams && sameTime && !competitionConflict(game,target)) return 'exact';
  const venueA=text(game.arenaId17 || game.venue || game.city);
  const venueB=text(target.arenaId17 || target.venue || target.city);
  const sparse=!game.home || !game.away || !target.home || !target.away;
  const compatibleTime=!present(game.time) || !present(target.time) || sameTime;
  return teams || sameTime && (sameSide(game,target,'home') || sameSide(game,target,'away')) ||
    sparse && venueA && venueA===venueB || sparse && compatibleTime && !competitionConflict(game,target) ? 'review' : '';
}

function differences(a,b,exclude=ignore) {
  const add=[], different=[];
  for(const key of allKeys(a,b)){
    if (exclude.has(key) || !present(b?.[key])) continue;
    if (!present(a?.[key])) add.push(key);
    else if (!equal(a[key],b[key])) different.push(key);
  }
  return {add,different};
}

export function previewOwnerReconciliation(production,beta) {
  const source=beta.games ?? [], target=production.games ?? [];
  const candidates = source.map(game=>target.flatMap(row=>{
    const rank=evidence(game,row);
    return rank ? [{row,rank}] : [];
  }));
  const counts=new Map();
  for(const options of candidates) for(const {row,rank} of options) {
    if(rank==='exact') counts.set(row.id,(counts.get(row.id) ?? 0)+1);
  }
  const games=source.map((incoming,i)=>{
    const options=candidates[i];
    const exact=options.filter(row=>row.rank==='exact');
    if (!options.length) return {state:'add',source:incoming.id};
    if (exact.length!==1 || counts.get(exact[0].row.id)!==1)
      return {state:'review',source:incoming.id,candidates:options.map(({row})=>row.id)};
    const {row:retained}=exact[0];
    const changes=differences(retained,incoming);
    return {state:'merge',source:incoming.id,target:retained.id,fill:changes.add,
      review:changes.different.filter(key=>!finance.has(key)),
      finance:changes.different.filter(key=>finance.has(key))
        .map(key=>({field:key,production:retained[key],beta:incoming[key]}))};
  });
  const retainedGame=new Map(games.filter(a=>a.state==='merge').map(a=>[a.source,a.target]));
  const receipts=(beta.receipts ?? []).map(receipt=>{
    const targetGame=retainedGame.get(receipt.g?.id);
    const candidates=(production.receipts ?? []).filter(row=>receipt.id===row.id ||
      present(receipt.number) && receipt.number===row.number || targetGame && row.g?.id===targetGame);
    return {source:receipt.id,retainedGame:targetGame,candidates:candidates.map(r=>r.id),
      state:candidates.length?'review':'add'};
  });
  const settings=Object.fromEntries(allKeys(production,beta).filter(key=>!['games','receipts'].includes(key))
    .map(key=>[key,{state:equal(production[key],beta[key])?'same':!present(production[key])?'incoming':
      !present(beta[key])?'existing':'review'}]));
  return {games,receipts,settings};
}

export function workspaceTotals(db) {
  const expenses=db.expenses ?? [];
  const financial=summarize((db.games ?? []).map(game=>gameFinance(game,db.profile?.cost)),expenses);
  return {games:financial.count,receipts:(db.receipts ?? []).length,expenses:expenses.length,coaches:(db.coaches ?? []).length,
    totalFees:financial.gross,travel:financial.travel,extra:financial.other,reimbursement:financial.reimbursement,
    missingFees:financial.missingGross,missingTravel:financial.missingTravel};
}
