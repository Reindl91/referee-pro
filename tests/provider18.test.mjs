import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sha} from '../scripts/transfer18/prepare.mjs';
import {inspectProvider} from '../scripts/refpro-cloudflare18.mjs';
test('GET only verifies the current Cloudflare fallback and separates pending bindings from release readiness',async()=>{
  const versions=[{version_id:'old',percentage:100}];
  const check={SERVICE_STATE:'matched',PAGES_CHECK:sha('oldpage'),WORKER_CHECK:sha('active|'+JSON.stringify(versions))};
  const page={name:'ref-pro',domains:['ref-pro.de'],production_branch:'main',
    deployment_configs:{production:{services:{REFPRO_API:{service:'refpro-api'}}}},
    canonical_deployment:{environment:'production',latest_stage:{status:'success'},id:'oldpage'}};
  const history={deployments:[{id:'active',versions}]};
  const settings={bindings:[{name:'RP18_CONTACT_TO',type:'plain_text',text:'other@example.invalid'}]};
  const send=async(url,o)=>{
    assert.equal(new URL(url).origin,'https://api.cloudflare.com');
    assert.equal(o.method,'GET');assert.equal(o.redirect,'error');
    return Response.json({success:true,result:url.endsWith('/ref-pro')?page:url.endsWith('/deployments')?history:
      url.endsWith('/settings')?settings:[{cron:'*/15 * * * *'}]});
  };
  const opts={check,token:'fixture',publishable:'sb_publishable_fake',send};
  const {status}=await inspectProvider(opts);
  assert.equal(status.operator,false);
  assert.equal(status.storage,false);
  assert.equal(status.rollbackMatched,true);
  assert.deepEqual(status.pendingSchedules,[1,1]);
  assert.ok(!JSON.stringify(status).includes('@'));
  settings.bindings[0].text='kontakt@ref-pro.de';
  assert.equal((await inspectProvider(opts)).status.operator,true);
  history.deployments.unshift({id:'moved',versions});
  await assert.rejects(inspectProvider(opts),/rollback/);
  history.deployments.shift();
  page.deployment_configs.production.services.REFPRO_API.service='refpro-api-test';
  await assert.rejects(inspectProvider(opts),/route/);
});
