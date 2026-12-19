import * as pgp from './pgp.mjs';
import open from 'npm:postgres@3.4.8';
import {downloadEndpoint} from './download.mjs';
import {config} from './private-config.mjs';
const env=Object.fromEntries(['SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY','SUPABASE_DB_URL'].map(k=>[k,Deno.env.get(k)]));
const reject=()=>new Response(null,{status:403,headers:{'cache-control':'private, no-store'}});
Deno.serve({onError:reject},downloadEndpoint({config,env,open,pgp}));
