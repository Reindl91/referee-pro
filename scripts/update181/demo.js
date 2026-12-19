// Included only in the isolated demonstration build. No remote credentials, sessions or writes.
;(()=>{
 const realFetch=window.fetch.bind(window);
 const id='10000000-0000-4000-8000-000000000181',email='demo@example.invalid';
 const user={id,email,status:'active',role:'admin',display_name:'Demo Administration',protected:true};
 const sample={id:'10000000-0000-4000-8000-000000000182',email:'spiel@example.invalid',display_name:'Demo Spiel',status:'active',role:'referee'};
 const saved='demo181-snapshot';
 const json=data=>new Response(JSON.stringify(data),{headers:{'Content-Type':'application/json'}});
 const auth=()=>({user:{id,email,app_metadata:{},user_metadata:{},aud:'authenticated'},token_type:'bearer',expires_in:3600,refresh_token:'demo',
    access_token:['eyJhbGciOiJIUzI1NiJ9',btoa(JSON.stringify({sub:id,exp:Math.floor(Date.now()/1000)+3600})).replace(/=/g,''),'ZGVtbw'].join('.')});
 const library=[
  {id:'a',kind:'link',title:'DEB-Spielnotiz · Beispiel',category:'Spielberichte',published:true,url:location.protocol==='https:'?new URL('/v181/version.json',location.href).href:'https://demo.invalid/v181/version.json'},
  {id:'b',kind:'contact',title:'Demo · Müller',organization:'Fiktiver Testkontakt',category:'Kontakte',published:true,mobile:'000000000'},
  {id:'c',kind:'document',title:'SpD-Zusatzmeldung · Beispiel',category:'Zusatzmeldungen',published:true,note:'Demoeintrag ohne Verbandsformular.'}];
 const daily=Array.from({length:14},(_,i)=>({day:new Date(Date.now()-i*86400000).toLocaleDateString('sv-SE',{timeZone:'Europe/Berlin'}),active:i%2+1,opens:2+i%4}));
 window.fetch=async(input,init)=>{
   const u=new URL(input.url||input,document.baseURI);
   if(u.origin===location.origin&&!u.pathname.startsWith('/v181/api/')&&(init?.method||input.method||'GET')==='GET')return realFetch(input,init);
   if(u.origin===location.origin && u.pathname==='/v181/api/deb/game-link'){
     const url=JSON.parse(init.body).url;
     const link=RefProScheduleData.gameLink(url);
     const game=globalThis.demoReports.find(g=>RefProScheduleData.linkMatches(link,g));
     return json(game?{state:'matched',game}:{state:'missing'});
   }
   if(u.origin===location.origin && u.pathname==='/v181/api/health')
     return json({healthSchema:1,workerVersion:'Demo',deb:true,issues:[],quotas:{},schedule:{accessEnabled:true,
       browserWorkerConfigured:true,browserWorkerUrlConfigured:true,browserWorkerTokenPresent:true,legacyEndpoints:[],
       progress:{monitor:{enabled:true,heartbeat:Date.now(),lastRun:Date.now(),successes:7,failures:1,lastSuccess:Date.now(),
       lastFailure:Date.now()-3600000,error:{message:'Zeitüberschreitung',code:'UPSTREAM_TIMEOUT'}},pendingResults:2,completedResults:5}}});
   if(u.origin===location.origin && u.pathname==='/v181/api/deb/feed')
     return json({officialRolling:true,games:globalThis.demoReports});
   if(u.hostname!=='demo.invalid')return json({});
   const rpc=u.pathname.split('/').pop();
   if(rpc==='token')return json(auth());
   if(rpc==='logout')return new Response(null,{status:204});
   if(rpc==='user')return json(auth().user);
   if(rpc==='rp17_beta_public')return json({registration:'closed',legal:{}});
   if(rpc==='rp17_profile')return json(user);
   if(rpc==='rp17_admin_users')return json([user,sample]);
   if(rpc==='rp17_admin_status')return json({users:2,documents:0,bytes:0});
   if(rpc==='rp17_get_content')return json({revision:0,value:null});
   if(rpc==='rp17_library_list')return json(library);
   if(rpc==='rp181_usage')return json({daily,accounts:Object.fromEntries([id,sample.id].map((key,j)=>[key,{series:daily.filter(d=>d.active>j).map(d=>({...d,opens:j?1:d.opens-d.active+1,last_seen:d.day+'T07:00:00Z'}))}]))});
   const prior=JSON.parse(localStorage.getItem(saved)||'null')||{revision:1,snapshot:{db:{
     profile:{name:'Demo Administration',association:'DEB',season:'2026/27',setup17:{done:true}},
     games:[1,2,3].map(i=>({id:'demo'+i,status:'Absolviert',date:'2026-10-1'+i,season:'2026/27',time:'17:30',league:'DEB Oberliga',
       home:'Demo Heim',away:'Demo Gast',role:'Linienrichter',colleagues:i===3?'HSR Kai Test':'HSR Kai Test; LSR Eva Beispiel',
       fee:55,feeLocked:true,personalStatus15:'confirmed'})),rules:[],coaches:[],receipts:[],rates:{}},files:{}}};
   if(rpc==='rp17_pull')return json(prior);
   if(rpc==='rp17_push'){
     const b=JSON.parse(init.body);
     if(b.p_revision!==prior.revision)return json({conflict:true});
     const revision=prior.revision+1;localStorage.setItem(saved,JSON.stringify({revision,snapshot:b.p_snapshot}));
     return json({conflict:false,revision});
   }
   if(rpc==='rp181_activity'||rpc==='rp181_open')return json(null);
   return new Response('{}',{status:403});
 };
 document.addEventListener('DOMContentLoaded',()=>{
   const bar=document.createElement('div');
   bar.style.cssText='padding:8px;background:#ffe9a7;color:#231905;text-align:center;font-size:14px;position:relative;z-index:3';
   bar.textContent='0.18.1-rc.4 · Lokale Demo · Nur Beispieldaten verwenden. ';
   const start=document.createElement('button');
   start.textContent='Demo öffnen';start.style.width='auto';
   start.onclick=()=>{
     if(!document.querySelector('#rp17-auth-form'))document.querySelector('.rp17-login-call button,button.rp17-login-call')?.click();
     const form=document.querySelector('#rp17-auth-form');
     if(!form)return;
     form.querySelector('input[type=email]').value=email;
     form.querySelector('input[type=password]').value='Demo-lokal-0181';
     const remember=form.querySelector('input[type=checkbox]');if(remember)remember.checked=true;
     form.requestSubmit();
   };
   bar.append(start);
   const list=document.createElement('details');
   list.innerHTML='<summary>Vier echte Spiel-Links zum Ausprobieren</summary><p>Gespeicherte Spielpläne und Ergebnisse vom Dezember 2026. Link kopieren und unter „Spiel hinzufügen“ einfügen.</p>';
   for(const game of globalThis.demoReports){
     const label=document.createElement('label'),input=document.createElement('input');
     label.textContent=game.org+' · '+game.date+' · '+game.home+' – '+game.away;
     input.type='text';input.readOnly=true;input.value=game.report;input.onclick=()=>input.select();
     label.append(input);list.append(label);
   }
   bar.append(list);
   const admin=document.createElement('a');admin.href='/v181/admin/';admin.textContent=' Statistik der Demo-Konten';admin.style.color='inherit';
   bar.append(admin);document.body.prepend(bar);
   setInterval(()=>{admin.hidden=!start.hidden;start.hidden=!document.querySelector('#rp17-auth-form,.rp17-login-call')},500);
 });
})();
