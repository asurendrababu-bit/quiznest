import {test} from 'node:test';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
// Proctoring needs real elapsed time (a 30-second stale tab, a 60-second absence). This file runs alongside
// integration.test.ts, and its timed checks run alongside its other checks, so the wait overlaps other work.
const base=process.env.TEST_BASE_URL;const enabled=!!base;const origin=process.env.APP_ORIGIN||'http://localhost:8090';
type Session={cookie:string;csrf:string};
async function call(s:Session,url:string,method='GET',body?:unknown,clientId?:string){
 const r=await fetch(`${base}/api${url}`,{method,headers:{'Content-Type':'application/json',Origin:origin,...(s.cookie?{Cookie:s.cookie}:{}),...(s.csrf?{'x-csrf-token':s.csrf}:{}),...(clientId?{'x-client-id':clientId}:{})},body:body===undefined?undefined:JSON.stringify(body)});
 if(r.headers.get('set-cookie'))s.cookie=r.headers.get('set-cookie')!.split(';')[0];return {status:r.status,data:await r.json()};
}
async function login(phone:string,password:string){const s={cookie:'',csrf:''};const r=await call(s,'/login','POST',{phone,password});assert.equal(r.status,200,JSON.stringify(r.data));s.csrf=r.data.csrf;return s;}
const sleep=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
const event=(kind:string,extra:Record<string,unknown>={})=>({id:randomUUID(),kind,observedAt:new Date().toISOString(),hidden:kind==='visibility_hidden',fullscreen:kind!=='fullscreen_exit',offscreenMs:0,...extra});
const ALL_RULES=['tab_hidden','focus_lost','fullscreen_exit','split_screen','second_screen','second_tab','left_page','block_copy','watermark'];
const beat=(s:Session,id:string,tab:string,...kinds:string[])=>call(s,`/attempts/${id}/monitoring`,'POST',{events:(kinds.length?kinds:['checkpoint']).map(k=>event(k))},tab);

test('API: proctored attempts hold one tab, warn, lock, unlock, and continue; timing rules use real time',{skip:!enabled},async()=>{
 const admin=await login(process.env.ADMIN_PHONE!,process.env.ADMIN_PASSWORD!);const stamp=Date.now();
 const subject=(await call(admin,'/admin/subjects','POST',{name:`Proctoring ${stamp}`})).data;
 const preview=await call(admin,`/admin/subjects/${subject.id}/prepared-preview`,'POST',{bank:'docker'});assert.equal((await call(admin,`/admin/imports/${preview.data.id}/confirm`,'POST',{})).status,200);
 const questionIds=(await call(admin,'/admin/questions')).data.filter((q:any)=>q.subjectId===subject.id).map((q:any)=>q.id);
 async function learner(n:number){
  const phone=`77${String(stamp).slice(-8)}${n}`,password='temp',body=await call(admin,'/admin/students','POST',{name:`Proctored Learner ${n}`,phone,password});assert.equal(body.status,201);
  const s=await login(phone,password);assert.equal((await call(s,'/password','POST',{currentPassword:password,password:'proctor'})).status,200);return {id:body.data.id as string,s};
 }
 const [l1,l2,l3]=await Promise.all([learner(1),learner(2),learner(3)]);
 const qbank=(name:string,extra:Record<string,unknown>)=>call(admin,'/admin/qbanks','POST',{name:`${name} ${stamp}`,description:'',durationMinutes:10,questionCount:3,topicCounts:{},available:true,everyone:false,questionIds,userIds:[l1.id,l2.id,l3.id],...extra});
 const proctored=(await qbank('Proctored',{warningsAllowed:1})).data.id,open=(await qbank('Open book',{proctored:false,shuffleOptions:false})).data.id;
 const banks=(await call(l1.s,'/qbanks')).data;assert.equal(banks.find((b:any)=>b.id===proctored).proctored,true);assert.equal(banks.find((b:any)=>b.id===proctored).warnings_allowed,1);
 assert.equal(banks.find((b:any)=>b.id===open).proctored,false);

 // Timed checks, for learners 2 and 3, run while learner 1's checks below are under way.
 const timed=(async()=>{
  const [tabC,tabD,tabE,tabF,tabG]=[randomUUID(),randomUUID(),randomUUID(),randomUUID(),randomUUID()];
  const a2=(await call(l2.s,`/qbanks/${proctored}/start`,'POST',{},tabC)).data,a3=(await call(l3.s,`/qbanks/${proctored}/start`,'POST',{},tabF)).data;
  // A refresh: the closing page releases, the new page claims at once, and a late upload from the closed page changes nothing.
  assert.equal((await call(l2.s,`/attempts/${a2.id}/release`,'POST',{},tabC)).status,200);
  const reloaded=await call(l2.s,`/attempts/${a2.id}/claim`,'POST',{},tabD);assert.equal(reloaded.status,200);assert.equal(reloaded.data.questions.length,3);
  const late=await beat(l2.s,a2.id,tabC,'page_leave');assert.equal(late.data.proctor.superseded,false);assert.deepEqual(late.data.proctor.outcomes,[]);
  assert.deepEqual((await beat(l2.s,a2.id,tabD)).data.proctor.outcomes,[]);
  // Learner 3 closes the page now and comes back after more than a minute.
  assert.equal((await call(l3.s,`/attempts/${a3.id}/release`,'POST',{},tabF)).status,200);
  // A crashed tab (no release, no heartbeat) can be taken over after 30 seconds, without a rule break.
  await sleep(31_000);
  const takeover=await call(l2.s,`/attempts/${a2.id}/claim`,'POST',{},tabE);assert.equal(takeover.status,200);assert.equal(takeover.data.proctor.warningsUsed,0);
  const stale=await beat(l2.s,a2.id,tabD);assert.equal(stale.data.proctor.superseded,true);
  await sleep(30_500);
  const back=await call(l3.s,`/attempts/${a3.id}/claim`,'POST',{},tabG);assert.equal(back.status,200);assert.equal(back.data.proctor.warningsUsed,1);assert.equal(back.data.proctor.lock,null);
  const log=(await call(admin,`/attempts/${a3.id}/monitoring`)).data;assert.equal(log.violations.length,1);assert.equal(log.violations[0].kind,'left_page');assert.equal(log.violations[0].outcome,'warning');assert.match(log.violations[0].detail,/^away about 1 minute$/);
 })();

 // Learner 1: the starting tab holds the attempt; other tabs and header-less reads get no questions.
 const [tabA,tabB]=[randomUUID(),randomUUID()];
 const started=await call(l1.s,`/qbanks/${proctored}/start`,'POST',{},tabA);assert.equal(started.status,200);const a=started.data;
 assert.equal(a.questions.length,3);assert.equal(a.claimRequired,false);assert.deepEqual(a.proctoring,{proctored:true,warningsAllowed:1,shuffleOptions:true,rules:ALL_RULES});assert.equal(a.proctor.warningsUsed,0);
 for(const q of a.questions)assert.deepEqual(q.options.map((o:any)=>o.id).sort(),['A','B','C','D']);
 const peek=(await call(l1.s,`/attempts/${a.id}`)).data;assert.deepEqual(peek.questions,[]);assert.equal(peek.claimRequired,true);
 assert.equal((await call(l1.s,`/attempts/${a.id}`,'GET',undefined,tabA)).data.questions.length,3);
 const second=await call(l1.s,`/attempts/${a.id}/claim`,'POST',{},tabB);assert.equal(second.status,409);assert.equal(second.data.busy,true);
 assert.equal((await call(l1.s,`/attempts/${a.id}/answer`,'PUT',{questionId:a.questions[0].id,optionId:'A'},tabB)).status,409);
 assert.equal((await call(l1.s,`/attempts/${a.id}/answer`,'PUT',{questionId:a.questions[0].id,optionId:'A'})).status,409);
 // The holder's next heartbeat turns the second tab into a rule break: the one warning this Q bank allows.
 const warned=(await beat(l1.s,a.id,tabA)).data.proctor;assert.deepEqual(warned.outcomes.map((o:any)=>[o.kind,o.outcome]),[['second_tab','warning']]);assert.equal(warned.warningsUsed,1);assert.equal(warned.lock,null);
 assert.equal((await call(l1.s,`/attempts/${a.id}/answer`,'PUT',{questionId:a.questions[0].id,optionId:'A'},tabA)).status,200);
 // Next incident: switching tabs also leaves fullscreen, but that counts once. It locks the account.
 await sleep(5_500);
 const locked=(await beat(l1.s,a.id,tabA,'visibility_hidden','fullscreen_exit')).data.proctor;
 assert.deepEqual(locked.outcomes.map((o:any)=>[o.kind,o.outcome]),[['tab_hidden','locked'],['fullscreen_exit','recorded']]);
 assert.match(locked.lock.reason,new RegExp(`^Switched to another tab or minimized the browser during "Proctored ${stamp}"\\.$`));
 const refused=await call(l1.s,`/attempts/${a.id}/answer`,'PUT',{questionId:a.questions[1].id,optionId:'B'},tabA);assert.equal(refused.status,423);assert.match(refused.data.error,/Your account is locked\. Switched to another tab/);
 assert.equal((await call(l1.s,`/attempts/${a.id}/submit`,'POST',{},tabA)).status,423);
 assert.equal((await call(l1.s,`/attempts/${a.id}/claim`,'POST',{},tabA)).status,423);
 assert.equal((await call(l1.s,`/qbanks/${open}/start`,'POST',{},tabA)).status,423);
 const me=(await call(l1.s,'/me')).data;assert.equal(me.lock.assessment,`Proctored ${stamp}`);assert.equal(me.lock.automatic,true);
 // Administrators see why, live and on the Students page. Learners cannot unlock themselves.
 assert.equal((await call(l1.s,`/admin/students/${l1.id}/unlock`,'POST',{})).status,403);
 assert.equal((await call(l1.s,'/admin/proctoring')).status,403);
 const listed=(await call(admin,'/admin/students')).data.find((s:any)=>s.id===l1.id);assert.match(listed.lock.reason,/^Switched to another tab/);assert.equal(listed.lock.automatic,true);
 const live=(await call(admin,'/admin/proctoring')).data;const row=live.attempts.find((r:any)=>r.id===a.id);
 assert.equal(row.violations,2);assert.match(row.lock_reason,/^Switched/);assert.equal(row.client_hidden,false);assert.equal(row.open,true);assert.ok(live.locks.some((l:any)=>l.user_id===l1.id));
 const log=(await call(admin,`/attempts/${a.id}/monitoring`)).data;assert.deepEqual(log.violations.map((v:any)=>[v.kind,v.outcome]),[['second_tab','warning'],['tab_hidden','locked'],['fullscreen_exit','recorded']]);
 assert.equal(log.violations[1].rule,'Switched to another tab or minimized the browser');
 assert.equal((await call(admin,`/admin/students/${l1.id}/unlock`,'POST',{note:'ok'})).status,400);
 assert.equal((await call(admin,`/admin/students/${l1.id}/unlock`,'POST',{note:'Checked with the learner'})).status,200);
 assert.equal((await call(admin,`/admin/students/${l1.id}/unlock`,'POST',{})).status,409);
 // Unlocked, the same tab carries on where it left off: the timer kept running and the attempt stayed open.
 assert.equal((await call(l1.s,'/me')).data.lock,null);
 const resumed=(await beat(l1.s,a.id,tabA)).data.proctor;assert.equal(resumed.superseded,false);assert.equal(resumed.lock,null);
 assert.equal((await call(l1.s,`/attempts/${a.id}/answer`,'PUT',{questionId:a.questions[1].id,optionId:'B'},tabA)).status,200);
 // With the warnings used up, the next rule break locks straight away.
 await sleep(5_500);
 const again=(await beat(l1.s,a.id,tabA,'focus_lost')).data.proctor;assert.deepEqual(again.outcomes.map((o:any)=>o.outcome),['locked']);assert.match(again.lock.reason,/^Switched to another window or app/);
 assert.equal((await call(admin,`/admin/students/${l1.id}/unlock`,'POST',{})).status,200);
 const history=(await call(admin,`/admin/students/${l1.id}/locks`)).data;assert.equal(history.length,2);assert.ok(history.every((l:any)=>l.unlocked_at));assert.equal(history[1].unlock_note,'Checked with the learner');
 // Administrators can lock a learner by hand, with a reason the learner sees.
 assert.equal((await call(admin,`/admin/students/${l1.id}/lock`,'POST',{reason:'no'})).status,400);
 assert.equal((await call(admin,`/admin/students/${l1.id}/lock`,'POST',{reason:'Talking during the test'})).status,200);
 assert.equal((await call(admin,`/admin/students/${l1.id}/lock`,'POST',{reason:'Again please'})).status,409);
 const manual=(await call(l1.s,'/me')).data.lock;assert.equal(manual.reason,'Talking during the test');assert.equal(manual.automatic,false);
 assert.equal((await call(admin,`/admin/students/${l1.id}/unlock`,'POST',{})).status,200);
 const done=await call(l1.s,`/attempts/${a.id}/submit`,'POST',{},tabA);assert.equal(done.status,200);assert.equal(done.data.status,'submitted');
 // A report uploaded after the attempt ended is kept but never locks anyone.
 const after=(await call(l1.s,`/attempts/${a.id}/monitoring`,'POST',{events:[event('visibility_hidden',{observedAt:new Date(Date.parse(done.data.submittedAt)-500).toISOString()})]},tabA)).data.proctor;
 assert.deepEqual(after.outcomes.map((o:any)=>o.outcome),['recorded']);assert.equal(after.lock,null);
 // An unproctored Q bank: questions in their original order, no tab needed, and tab switches are only logged.
 const plain=(await call(l1.s,`/qbanks/${open}/start`,'POST',{})).data;assert.equal(plain.proctoring,null);assert.equal(plain.questions.length,3);
 for(const q of plain.questions)assert.deepEqual(q.options.map((o:any)=>o.id),['A','B','C','D']);
 assert.equal((await call(l1.s,`/attempts/${plain.id}`)).data.questions.length,3);
 assert.equal((await call(l1.s,`/attempts/${plain.id}/monitoring`,'POST',{events:[event('visibility_hidden')]})).data.proctor,null);
 assert.equal((await call(l1.s,`/attempts/${plain.id}/answer`,'PUT',{questionId:plain.questions[0].id,optionId:'A'})).status,200);
 // A lock stops every assessment, proctored or not.
 assert.equal((await call(admin,`/admin/students/${l1.id}/lock`,'POST',{reason:'Paused by the invigilator'})).status,200);
 assert.equal((await call(l1.s,`/attempts/${plain.id}/answer`,'PUT',{questionId:plain.questions[1].id,optionId:'A'})).status,423);
 assert.equal((await call(l1.s,`/attempts/${plain.id}/submit`,'POST',{})).status,423);
 assert.equal((await call(admin,`/admin/students/${l1.id}/unlock`,'POST',{})).status,200);
 assert.equal((await call(l1.s,'/me')).data.lock,null);
 await timed;
});

test('API: a Q bank\'s chosen rules decide what breaks a rule; attempts keep the rules they started with',{skip:!enabled},async()=>{
 const admin=await login(process.env.ADMIN_PHONE!,process.env.ADMIN_PASSWORD!);const stamp=Date.now();
 const subject=(await call(admin,'/admin/subjects','POST',{name:`Rules ${stamp}`})).data;
 const preview=await call(admin,`/admin/subjects/${subject.id}/prepared-preview`,'POST',{bank:'aws'});assert.equal((await call(admin,`/admin/imports/${preview.data.id}/confirm`,'POST',{})).status,200);
 const questionIds=(await call(admin,'/admin/questions')).data.filter((q:any)=>q.subjectId===subject.id).map((q:any)=>q.id);
 const phone=`76${String(stamp).slice(-8)}1`,created=await call(admin,'/admin/students','POST',{name:'Rules Learner',phone,password:'temp'});assert.equal(created.status,201);
 const s=await login(phone,'temp');assert.equal((await call(s,'/password','POST',{currentPassword:'temp',password:'rules'})).status,200);
 const body=(extra:Record<string,unknown>)=>({name:`Rules ${stamp}`,description:'',durationMinutes:10,questionCount:3,topicCounts:{},available:true,everyone:false,questionIds,userIds:[created.data.id],...extra});
 const none=await call(admin,'/admin/qbanks','POST',body({proctorRules:[]}));assert.equal(none.status,400);assert.match(none.data.error,/at least one proctoring rule/);
 assert.equal((await call(admin,'/admin/qbanks','POST',body({proctorRules:['webcam']}))).status,400);
 // Only a second tab breaks a rule here; the watermark is the one protection.
 const id=(await call(admin,'/admin/qbanks','POST',body({proctorRules:['watermark','second_tab']}))).data.id;
 assert.deepEqual((await call(admin,'/admin/qbanks')).data.find((b:any)=>b.id===id).proctor_rules,['second_tab','watermark']);
 assert.deepEqual((await call(s,'/qbanks')).data.find((b:any)=>b.id===id).proctor_rules,['second_tab','watermark']);
 const [tabA,tabB]=[randomUUID(),randomUUID()];
 const a=(await call(s,`/qbanks/${id}/start`,'POST',{},tabA)).data;assert.deepEqual(a.proctoring.rules,['second_tab','watermark']);
 // Rules turned off after the start do not change the open attempt.
 assert.equal((await call(admin,`/admin/qbanks/${id}`,'PUT',body({proctorRules:['tab_hidden']}))).status,200);
 const quiet=await beat(s,a.id,tabA,'visibility_hidden','visibility_visible','fullscreen_exit','focus_lost','split_screen','second_screen');
 assert.equal(quiet.status,200);assert.deepEqual(quiet.data.proctor.outcomes,[]);assert.equal(quiet.data.proctor.lock,null);
 assert.equal((await call(admin,`/attempts/${a.id}/monitoring`)).data.violations.length,0,'turned-off rules are logged as events, never as rule breaks');
 assert.equal((await call(s,`/attempts/${a.id}/claim`,'POST',{},tabB)).status,409);
 const caught=await beat(s,a.id,tabA);assert.deepEqual(caught.data.proctor.outcomes.map((o:any)=>[o.kind,o.outcome]),[['second_tab','locked']]);
 assert.match((await call(s,'/me')).data.lock.reason,/another tab or on another device/);
});
