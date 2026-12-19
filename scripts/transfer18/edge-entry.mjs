// Initial production revision. This file has no database or Storage client.
// A browser receipt cannot move the server into its next execution phase.
import * as pgp from 'npm:openpgp@6.3.3';
import {lockedReceiver} from './pair-edge.mjs';
import {config} from './private-config.mjs';
const check=lockedReceiver(config,pgp);
const closed=()=>new Response(null,{status:403,headers:{'cache-control':'no-store'}});
Deno.serve({onError:closed},request=>{
  if(config.live!=='ricpnsfulcepzcseylnm' ||
    Deno.env.get('SUPABASE_URL')!=='https://'+config.live+'.supabase.co')return closed();
  return check(request);
});
