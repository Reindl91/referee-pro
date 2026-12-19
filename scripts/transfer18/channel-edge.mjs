// Inert until packaged outside Git with a verified release window. This entry
// accepts only browser WebSocket upgrades. No query tokens, HTTP RPC or CORS.
import * as pgp from './pgp.mjs';
import open from 'npm:postgres@3.4.8';
import {pairedStart,acceptSocket} from './receiver.mjs';
import {config,proof,current,tar,readVerifiedGate} from './window.mjs';
const env=Object.fromEntries(['SUPABASE_URL','SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY','SUPABASE_DB_URL']
  .map(k=>[k,Deno.env.get(k)]));
const closed=()=>new Response(null,{status:403,headers:{'cache-control':'no-store'}});
Deno.serve({onError:closed},async request=>{
  if(env.SUPABASE_URL!=='https://ricpnsfulcepzcseylnm.supabase.co'||request.method!=='GET'||
    request.headers.get('origin')!=='null'||request.headers.get('upgrade')?.toLowerCase()!=='websocket'||
    request.headers.get('sec-websocket-protocol')||new URL(request.url).search)return closed();
  const gate=await readVerifiedGate();
  if(!gate || !(gate.start<=Date.now() && gate.end>Date.now()+90000 && gate.end-gate.start<=900000) ||
    !gate.approved || !gate.sourceFrozen || !gate.targetFrozen || !gate.workersStopped ||
    !gate.rollbackPinned || !gate.restoreVerified || gate.publication!=='approved-0.18.0')return closed();
  const {socket,response}=Deno.upgradeWebSocket(request);
  acceptSocket({socket,proof,start:()=>pairedStart({config,proof,current,tar,readVerifiedGate,env,open,pgp})});
  return response;
});
