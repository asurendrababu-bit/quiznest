import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {parseWorkbook} from '../src/server/importer.js';
const base=process.env.TEST_BASE_URL;const enabled=!!base;
// These tests cover Q bank rules, snapshots and expiry, so their Q banks are not proctored. tests/proctoring.test.ts covers proctoring.
test('API workflow: roles, import, Q bank quotas, snapshot, expiry, grading, and retakes',{skip:!enabled},async()=>{
 let cookie='',csrf='';
 async function call(url:string,method='GET',body?:unknown){const r=await fetch(`${base}/api${url}`,{method,headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{}),...(csrf?{'x-csrf-token':csrf}:{}),Origin:process.env.APP_ORIGIN||'http://localhost:8090'},body:body===undefined?undefined:JSON.stringify(body)});if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie')!.split(';')[0];return {status:r.status,data:await r.json()};}
 const login=await call('/login','POST',{phone:process.env.ADMIN_PHONE,password:process.env.ADMIN_PASSWORD});assert.equal(login.status,200);csrf=login.data.csrf;const adminCookie=cookie,adminCsrf=csrf;
 const info=await fetch(`${base}/info`).then(r=>r.json());assert.match(info.version,/^\d+\.\d+\.\d+-\d+$/);assert.equal(new Date(info.buildAt).toISOString(),info.buildAt);
 const uiInfo=await fetch(`${base}/ui-info`).then(r=>r.json());assert.equal(uiInfo.version,info.version);assert.equal(uiInfo.buildAt,info.buildAt);assert.notEqual(uiInfo.component,info.component);
 const subject=(await call('/admin/subjects','POST',{name:`Integration ${Date.now()}`})).data;
 const upload=new FormData();upload.set('file',new Blob([fs.readFileSync('data/banks/Docker_MCQ_Question_Bank.xlsx')]),'Docker.xlsx');
 const uploaded=await fetch(`${base}/api/admin/subjects/${subject.id}/import-preview`,{method:'POST',headers:{Cookie:cookie,'x-csrf-token':csrf,Origin:process.env.APP_ORIGIN!},body:upload});assert.equal(uploaded.status,200);assert.equal((await uploaded.json()).count,50);
 const rejected=await fetch(`${base}/api/admin/subjects`,{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify({name:'CSRF should fail'})});assert.equal(rejected.status,403);
 const preview=await call(`/admin/subjects/${subject.id}/prepared-preview`,'POST',{bank:'docker'});assert.equal(preview.data.count,50);
 assert.equal((await call(`/admin/imports/${preview.data.id}/confirm`,'POST',{})).status,200);
 assert.equal((await call(`/admin/imports/${preview.data.id}/confirm`,'POST',{})).status,409);
 const subjectQuestionIds=async()=>(await call('/admin/questions')).data.filter((q:any)=>q.subjectId===subject.id).map((q:any)=>q.id);
 const qb={name:`Integration ${Date.now()}`,description:'',durationMinutes:5,questionCount:2,topicCounts:{[`${subject.id}:Fundamentals`]:2},available:true,proctored:false,everyone:true,questionIds:await subjectQuestionIds(),userIds:[]};
 const made=await call('/admin/qbanks','POST',qb);assert.equal(made.status,201);const qbankId=made.data.id;
 const tooMany=await call('/admin/qbanks','POST',{...qb,name:`${qb.name} too many`,questionCount:9,topicCounts:{[`${subject.id}:Fundamentals`]:9}});assert.equal(tooMany.status,400);assert.match(tooMany.data.error,/Fundamentals" has \d+ selected questions?, fewer than the 9/);
 assert.equal((await call(`/admin/subjects/${subject.id}/config`,'PUT',{durationMinutes:5,questionCount:2,topicCounts:{},available:true})).status,404);
 const phone=`+1999${String(Date.now()).slice(-10)}`;const password='Integration-Temporary-123!';const u=await call('/admin/students','POST',{name:'Integration Learner',phone,password});assert.equal(u.status,201);
 const studentLogin=await call('/login','POST',{phone,password});csrf=studentLogin.data.csrf;
 assert.equal((await call('/qbanks')).status,403);
 assert.equal((await call('/password','POST',{currentPassword:password,password:'Integration-NewPassword-123!'})).status,200);
 assert.equal((await call('/admin/students')).status,403);
 const [start1,start2]=await Promise.all([call(`/qbanks/${qbankId}/start`,'POST',{}),call(`/qbanks/${qbankId}/start`,'POST',{})]);assert.equal(start1.status,200);assert.equal(start1.data.id,start2.data.id);const a=start1.data;
 assert.equal(a.questions.length,2);assert.ok(a.questions.every((q:any)=>q.topic==='Fundamentals'&&!('correctOptionId'in q)&&!('explanation'in q)));assert.equal(a.qbankId,qbankId);
 assert.equal((await call(`/subjects/${subject.id}/start`,'POST',{})).status,404);
 const read=await call(`/attempts/${a.id}`);assert.equal(read.data.expiresAt,a.expiresAt);assert.deepEqual(read.data.questions,a.questions);
 assert.equal((await call(`/attempts/${a.id}/answer`,'PUT',{questionId:'outside',optionId:'A'})).status,400);
 assert.equal((await call(`/attempts/${a.id}/answer`,'PUT',{questionId:a.questions[0].id,optionId:'E'})).status,400);
 assert.equal((await call(`/attempts/${a.id}/answer`,'PUT',{questionId:a.questions[0].id,optionId:'A'})).status,200);
 const saved=await call(`/attempts/${a.id}`);assert.equal(saved.data.answers[a.questions[0].id],'A');
 const event={id:crypto.randomUUID(),kind:'fullscreen_exit',observedAt:new Date().toISOString(),hidden:false,fullscreen:false,offscreenMs:1};
 assert.equal((await call(`/attempts/${a.id}/monitoring`,'POST',{events:[event]})).status,200);
 assert.equal((await call(`/attempts/${a.id}/monitoring`,'POST',{events:[event]})).status,200);
 const telemetry=await call(`/attempts/${a.id}/monitoring`);assert.equal(telemetry.data.offscreenMs,1);assert.deepEqual(telemetry.data.events,[]);
 assert.equal((await call(`/attempts/${a.id}`)).data.status,'in_progress');
 assert.equal((await call(`/attempts/${a.id}/monitoring`,'POST',{events:[{...event,id:'invalid'}]})).status,400);
 // An invalid batch must not partially persist its otherwise-valid events.
 const checkpoint={...event,id:crypto.randomUUID(),kind:'checkpoint',offscreenMs:2};
 assert.equal((await call(`/attempts/${a.id}/monitoring`,'POST',{events:[checkpoint,{...event,id:'invalid'}]})).status,400);
 assert.equal((await call(`/attempts/${a.id}/monitoring`)).data.offscreenMs,1);
 // Concurrent retries of the same checkpoint must count its duration once.
 const concurrent=await Promise.all([call(`/attempts/${a.id}/monitoring`,'POST',{events:[checkpoint]}),call(`/attempts/${a.id}/monitoring`,'POST',{events:[checkpoint]})]);
 assert.ok(concurrent.every(r=>r.status===200));
 assert.equal((await call(`/attempts/${a.id}/monitoring`)).data.offscreenMs,3);
 const noCsrf=await fetch(`${base}/api/attempts/${a.id}/monitoring`,{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/json',Origin:process.env.APP_ORIGIN!},body:JSON.stringify({events:[event]})});assert.equal(noCsrf.status,403);
 const submission=await call(`/attempts/${a.id}/submit`,'POST',{});assert.equal(submission.data.status,'submitted');assert.equal(submission.data.result.unanswered,1);assert.equal(submission.data.questions.length,0);
 assert.deepEqual((await call(`/attempts/${a.id}/submit`,'POST',{})).data.result,submission.data.result);
 assert.equal((await call(`/attempts/${a.id}/answer`,'PUT',{questionId:a.questions[0].id,optionId:'B'})).status,409);
 assert.equal((await call(`/qbanks/${qbankId}/start`,'POST',{})).status,409);
 const mine=(await call('/attempts')).data;assert.deepEqual(mine.map((x:any)=>[x.id,x.qbank_id,x.subject_name,x.status]),[[a.id,qbankId,qb.name,'submitted']]);
 assert.equal((await call(`/attempts/${a.id}/monitoring`,'POST',{events:[event]})).status,200);
 assert.equal((await call(`/attempts/${a.id}/monitoring`)).data.offscreenMs,3);
 // A new queued observation may arrive after submission; it cannot change the grade or deadline.
 const delayed={...event,id:crypto.randomUUID(),kind:'visibility_visible',offscreenMs:3};
 assert.equal((await call(`/attempts/${a.id}/monitoring`,'POST',{events:[delayed]})).status,200);
 assert.equal((await call(`/attempts/${a.id}/monitoring`,'POST',{events:[delayed]})).status,200);
 assert.equal((await call(`/attempts/${a.id}/monitoring`)).data.offscreenMs,6);
 const afterDelayed=(await call(`/attempts/${a.id}`)).data;
 assert.equal(afterDelayed.status,'submitted');assert.equal(afterDelayed.submittedAt,submission.data.submittedAt);assert.equal(afterDelayed.expiresAt,a.expiresAt);assert.deepEqual(afterDelayed.result,submission.data.result);
 const afterEnd={...event,id:crypto.randomUUID(),observedAt:new Date(Date.parse(submission.data.submittedAt)+3000).toISOString()};
 assert.equal((await call(`/attempts/${a.id}/monitoring`,'POST',{events:[afterEnd]})).status,400);
 assert.equal((await call(`/attempts/${a.id}/monitoring`)).data.offscreenMs,6);
 const studentCookie=cookie,studentCsrf=csrf;cookie=adminCookie;csrf=adminCsrf;
 const otherPhone=`+1777${String(Date.now()).slice(-10)}`;await call('/admin/students','POST',{name:'Other Integration Learner',phone:otherPhone,password});
 const otherLogin=await call('/login','POST',{phone:otherPhone,password});csrf=otherLogin.data.csrf;await call('/password','POST',{currentPassword:password,password:'Other-Learner-New-123!'});assert.equal((await call(`/attempts/${a.id}`)).status,404);assert.equal((await call(`/attempts/${a.id}/monitoring`)).status,404);assert.equal((await call(`/attempts/${a.id}/monitoring`,'POST',{events:[event]})).status,404);cookie=adminCookie;csrf=adminCsrf;
 const replacement=await call(`/admin/subjects/${subject.id}/prepared-preview`,'POST',{bank:'aws'});assert.equal((await call(`/admin/imports/${replacement.data.id}/confirm`,'POST',{replace:true})).status,200);
 const snapshot=await call(`/attempts/${a.id}`);assert.deepEqual(snapshot.data.questions.map((q:any)=>q.id),a.questions.map((q:any)=>q.id));
 // Replacing the bank removed the old questions from the Q bank; point it at the new EC2 questions with a one-minute limit.
 assert.equal((await call('/admin/qbanks')).data.find((b:any)=>b.id===qbankId).question_ids.length,0);
 assert.equal((await call(`/admin/qbanks/${qbankId}`,'PUT',{...qb,durationMinutes:1,topicCounts:{[`${subject.id}:EC2`]:2},questionIds:await subjectQuestionIds()})).status,200);
 const review=await call(`/attempts/${a.id}`);assert.ok(review.data.questions[0].correctOptionId);
 const log=await call(`/attempts/${a.id}/monitoring`);assert.equal(log.data.events.length,3);assert.ok(log.data.events.some((e:any)=>e.kind==='fullscreen_exit'));assert.ok(log.data.events.every((e:any)=>e.received_at));assert.equal(review.data.answers[a.questions[0].id],'A');
 assert.equal((await call('/admin/retakes','POST',{studentId:u.data.id,qbankId})).status,200);
 cookie=studentCookie;csrf=studentCsrf;const next=await call(`/qbanks/${qbankId}/start`,'POST',{});assert.equal(next.status,200);assert.notEqual(next.data.id,a.id);
 // A real one-minute attempt verifies expiry without an application clock override.
 await new Promise(resolve=>setTimeout(resolve,61000));
 const locked=await call(`/attempts/${next.data.id}/answer`,'PUT',{questionId:next.data.questions[0].id,optionId:'A'});assert.equal(locked.status,409);
 const expired=await call(`/attempts/${next.data.id}`);assert.equal(expired.data.status,'expired');assert.equal(expired.data.submittedAt,expired.data.expiresAt);assert.equal(expired.data.result.unanswered,2);
 // Offline observations made before expiry can still sync after the server locks answers.
 const queued={...event,id:crypto.randomUUID(),kind:'visibility_visible',offscreenMs:1000,observedAt:new Date(Date.parse(expired.data.expiresAt)-1000).toISOString()};
 assert.equal((await call(`/attempts/${next.data.id}/monitoring`,'POST',{events:[queued]})).status,200);
 assert.equal((await call(`/attempts/${next.data.id}/monitoring`,'POST',{events:[queued]})).status,200);
 assert.equal((await call(`/attempts/${next.data.id}/monitoring`)).data.offscreenMs,1000);
 const afterExpiry=(await call(`/attempts/${next.data.id}`)).data;assert.equal(afterExpiry.status,'expired');assert.equal(afterExpiry.submittedAt,expired.data.submittedAt);assert.deepEqual(afterExpiry.result,expired.data.result);
 assert.equal((await call(`/attempts/${next.data.id}/monitoring`,'POST',{events:[{...queued,id:crypto.randomUUID(),observedAt:new Date(Date.parse(expired.data.expiresAt)+3000).toISOString()}]})).status,400);
});
test('API: manual question add, edit, delete, Q bank pools, snapshots, and Excel export',{skip:!enabled},async()=>{
 let cookie='',csrf='';const origin=process.env.APP_ORIGIN||'http://localhost:8090';
 async function call(url:string,method='GET',body?:unknown){const r=await fetch(`${base}/api${url}`,{method,headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{}),...(csrf?{'x-csrf-token':csrf}:{}),Origin:origin},body:body===undefined?undefined:JSON.stringify(body)});if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie')!.split(';')[0];return {status:r.status,data:await r.json()};}
 const login=await call('/login','POST',{phone:process.env.ADMIN_PHONE,password:process.env.ADMIN_PASSWORD});assert.equal(login.status,200);csrf=login.data.csrf;const admin={cookie,csrf};
 const subject=(await call('/admin/subjects','POST',{name:`Manual ${Date.now()}`})).data;const questions=`/admin/subjects/${subject.id}/questions`;
 const subjectNow=async()=>(await call('/admin/subjects')).data.find((x:any)=>x.id===subject.id);
 assert.deepEqual((await call(questions)).data,[]);
 const q0={topic:'Networking',text:'Which port does HTTPS use?\n  (TCP)',options:['22','80','443','8080'],correctOptionId:'C',explanation:'HTTPS defaults to 443.'};
 const first=await call(questions,'POST',q0);assert.equal(first.status,201);assert.equal(first.data.sourceId,'1');assert.equal(first.data.text,q0.text);assert.equal(first.data.correctOptionId,'C');
 const second=await call(questions,'POST',{...q0,text:'Which port does SSH use?',correctOptionId:'A',explanation:'SSH uses 22.'});assert.equal(second.data.sourceId,'2');
 const storage=await call(questions,'POST',{sourceId:'NET-9',topic:'Storage',text:'Block or object?',options:['Block','Object','File','Tape'],correctOptionId:'B',explanation:'S3 is object storage.'});assert.equal(storage.status,201);
 const duplicate=await call(questions,'POST',{...q0,sourceId:'NET-9'});assert.equal(duplicate.status,409);assert.match(duplicate.data.error,/NET-9 is already used/);
 const invalid=await call(questions,'POST',{...q0,options:['1','1','2','3']});assert.equal(invalid.status,400);assert.match(invalid.data.error,/distinct/);
 assert.deepEqual((await call(questions)).data.map((q:any)=>q.sourceId),['1','2','NET-9']);
 let s=await subjectNow();assert.deepEqual(s.topic_available,{Networking:2,Storage:1});assert.equal(s.bank_count,3);
 const edited=await call(`/admin/questions/${first.data.id}`,'PUT',{...q0,text:'Edited?',correctOptionId:'D',explanation:'Changed.'});assert.equal(edited.status,200);assert.equal(edited.data.sourceId,'1');assert.equal(edited.data.correctOptionId,'D');
 assert.equal((await call(`/admin/questions/${first.data.id}`,'PUT',{...q0,sourceId:'2'})).status,409);
 // Q banks own topic quotas. Deleting or moving a question they draw from is allowed and only shrinks what an attempt gets.
 const net=`${subject.id}:Networking`,sto=`${subject.id}:Storage`;
 const qb={name:`Manual QB ${Date.now()}`,description:'',durationMinutes:5,questionCount:3,topicCounts:{[net]:2,[sto]:1},available:true,proctored:false,everyone:true,questionIds:[first.data.id,second.data.id,storage.data.id],userIds:[]};
 const made=await call('/admin/qbanks','POST',qb);assert.equal(made.status,201);
 const qbankNow=async()=>(await call('/admin/qbanks')).data.find((b:any)=>b.id===made.data.id);
 assert.equal((await qbankNow()).attempt_length,3);assert.deepEqual((await subjectNow()).qbank_names,[qb.name]);
 const extra=await call(questions,'POST',{...q0,text:'Which port does DNS use?',options:['53','25','110','143'],correctOptionId:'A',explanation:'DNS uses 53.'});assert.equal(extra.data.sourceId,'3');
 assert.equal((await call(`/admin/questions/${second.data.id}`,'DELETE',{})).status,200);
 let listed=await qbankNow();assert.equal(listed.question_ids.length,2);assert.equal(listed.attempt_length,2);assert.equal(listed.question_count,3);
 assert.equal((await call(`/admin/questions/${storage.data.id}`,'PUT',{...q0,sourceId:'NET-9',topic:'Networking'})).status,200);
 assert.equal((await qbankNow()).attempt_length,2);
 assert.equal((await call(`/admin/questions/${storage.data.id}`,'DELETE',{})).status,200);
 listed=await qbankNow();assert.equal(listed.question_ids.length,1);assert.equal(listed.attempt_length,1);
 // Manual edits bump the revision, so an import preview taken earlier must be redone.
 const preview=await call(`/admin/subjects/${subject.id}/prepared-preview`,'POST',{bank:'docker'});assert.equal(preview.status,200);
 assert.equal((await call(questions,'POST',{...q0,text:'One more?',options:['w','x','y','z'],correctOptionId:'A',explanation:'Because.'})).status,201);
 assert.equal((await call(`/admin/imports/${preview.data.id}/confirm`,'POST',{replace:true})).status,409);
 // The Excel download matches the bank and is accepted by the importer.
 const current=(await call(questions)).data;
 const exported=await fetch(`${base}/api/admin/subjects/${subject.id}/export`,{headers:{Cookie:cookie}});assert.equal(exported.status,200);
 assert.match(exported.headers.get('content-type')!,/spreadsheetml/);assert.match(exported.headers.get('content-disposition')!,/^attachment; filename="Manual_\d+_Question_Bank\.xlsx"/);assert.equal(exported.headers.get('cache-control'),'no-store');
 const bytes=Buffer.from(await exported.arrayBuffer());const shape=(q:any)=>[q.sourceId,q.topic,q.text,q.options,q.correctOptionId,q.explanation];
 assert.deepEqual((await parseWorkbook(bytes)).map(shape),current.map(shape));
 const upload=new FormData();upload.set('file',new Blob([bytes]),'export.xlsx');
 const reimport=await fetch(`${base}/api/admin/subjects/${subject.id}/import-preview`,{method:'POST',headers:{Cookie:cookie,'x-csrf-token':csrf,Origin:origin},body:upload});assert.equal(reimport.status,200);assert.equal((await reimport.json()).count,current.length);
 assert.equal((await call('/admin/questions/00000000-0000-0000-0000-000000000000','DELETE',{})).status,404);
 assert.equal((await call('/admin/questions/not-a-uuid','PUT',q0)).status,400);
 // Learners cannot read or change the bank, and editing never alters an assessment already started.
 assert.equal((await call(`/admin/qbanks/${made.data.id}`,'PUT',{...qb,questionCount:2,topicCounts:{[net]:2},questionIds:current.map((q:any)=>q.id)})).status,200);
 const phone=`+1998${String(Date.now()).slice(-10)}`;assert.equal((await call('/admin/students','POST',{name:'Manual Bank Learner',phone,password:'Manual-Temporary-123!'})).status,201);
 cookie='';csrf=(await call('/login','POST',{phone,password:'Manual-Temporary-123!'})).data.csrf;
 assert.equal((await call('/password','POST',{currentPassword:'Manual-Temporary-123!',password:'Manual-Personal-123!'})).status,200);
 assert.equal((await call(questions)).status,403);assert.equal((await call(questions,'POST',q0)).status,403);assert.equal((await call(`/admin/questions/${first.data.id}`,'DELETE',{})).status,403);
 assert.equal((await fetch(`${base}/api/admin/subjects/${subject.id}/export`,{headers:{Cookie:cookie}})).status,403);
 const attempt=await call(`/qbanks/${made.data.id}/start`,'POST',{});assert.equal(attempt.status,200);assert.equal(attempt.data.questions.length,2);const before=attempt.data.questions.map((q:any)=>q.text);
 const student={cookie,csrf};({cookie,csrf}=admin);
 for(const q of current)assert.equal((await call(`/admin/questions/${q.id}`,'PUT',{...q,sourceId:q.sourceId,options:q.options.map((o:any)=>o.text),text:`Rewritten ${q.sourceId}`})).status,200);
 ({cookie,csrf}=student);
 assert.deepEqual((await call(`/attempts/${attempt.data.id}`)).data.questions.map((q:any)=>q.text),before);
});
test('API: Q banks hold the rules and the audience; phones need no country code; short passwords',{skip:!enabled},async()=>{
 let cookie='',csrf='';const origin=process.env.APP_ORIGIN||'http://localhost:8090';
 async function call(url:string,method='GET',body?:unknown){const r=await fetch(`${base}/api${url}`,{method,headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{}),...(csrf?{'x-csrf-token':csrf}:{}),Origin:origin},body:body===undefined?undefined:JSON.stringify(body)});if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie')!.split(';')[0];return {status:r.status,data:await r.json()};}
 async function as(session:{cookie:string;csrf:string}){({cookie,csrf}=session);}
 const login=await call('/login','POST',{phone:process.env.ADMIN_PHONE,password:process.env.ADMIN_PASSWORD});csrf=login.data.csrf;const admin={cookie,csrf};
 // Learners: a local number without country code, and a 4-character password.
 const stamp=String(Date.now()).slice(-9);const local=`9${stamp}`;
 // Other tests leave Q banks open to all learners, so only count the ones this test creates (their names carry the stamp).
 const visible=async()=>(await call('/qbanks')).data.filter((b:any)=>b.name.includes(stamp));
 assert.equal((await call('/admin/students','POST',{name:'Too Short',phone:`8${stamp}`,password:'abc'})).status,400);
 const created=await call('/admin/students','POST',{name:'Local Learner',phone:`${local.slice(0,5)} ${local.slice(5)}`,password:'abcd'});assert.equal(created.status,201);assert.equal(created.data.phone,local);
 const clash=await call('/admin/students','POST',{name:'Same Digits',phone:`+${local}`,password:'abcd'});assert.equal(clash.status,409);
 const other=(await call('/admin/students','POST',{name:'Unassigned Learner',phone:`7${stamp}`,password:'wxyz'})).data;
 const signIn=async(phone:string,password:string)=>{cookie='';csrf='';const r=await call('/login','POST',{phone,password});csrf=r.data.csrf;return r.status;};
 assert.equal(await signIn(`${local.slice(0,3)}-${local.slice(3)}`,'abcd'),200);assert.equal((await call('/password','POST',{currentPassword:'abcd',password:'efgh'})).status,200);const learner={cookie,csrf};
 assert.equal(await signIn(`7${stamp}`,'wxyz'),200);assert.equal((await call('/password','POST',{currentPassword:'wxyz',password:'stuv'})).status,200);const outsider={cookie,csrf};
 // Questions from two subjects.
 await as(admin);const mk=async(name:string)=>(await call('/admin/subjects','POST',{name:`${name} ${stamp}`})).data;const docker=await mk('QB Docker'),aws=await mk('QB AWS');
 const q=async(subject:any,topic:string,text:string)=>(await call(`/admin/subjects/${subject.id}/questions`,'POST',{topic,text,options:['a','b','c','d'],correctOptionId:'B',explanation:'Because b.'})).data;
 const picks=[await q(docker,'Images','D1?'),await q(docker,'Images','D2?'),await q(aws,'S3','A1?'),await q(aws,'S3','A2?')];const spare=await q(aws,'S3','Unused?');
 const all=(await call('/admin/questions')).data;assert.ok(picks.every(p=>all.some((x:any)=>x.id===p.id&&x.subjectName)));
 const body={name:`Mixed check ${stamp}`,description:'Docker and AWS',durationMinutes:10,questionCount:3,available:true,proctored:false,questionIds:picks.map(p=>p.id),userIds:[created.data.id]};
 for(const [change,status] of [[{questionCount:5},400],[{questionIds:[crypto.randomUUID()],questionCount:null},409],[{userIds:[login.data.user.id]},409]] as const)assert.equal((await call('/admin/qbanks','POST',{...body,...change})).status,status);
 const made=await call('/admin/qbanks','POST',body);assert.equal(made.status,201);const id=made.data.id;
 assert.equal((await call('/admin/qbanks','POST',{...body,name:body.name.toUpperCase()})).status,409);
 let listed=(await call('/admin/qbanks')).data.find((b:any)=>b.id===id);assert.equal(listed.question_ids.length,4);assert.deepEqual(listed.user_ids,[created.data.id]);assert.deepEqual(listed.subject_counts,{[docker.name]:2,[aws.name]:2});
 // Only the assigned learner sees and can start it; questions are a random 3 with subject-labelled topics.
 await as(outsider);assert.deepEqual(await visible(),[]);assert.equal((await call(`/qbanks/${id}/start`,'POST',{})).status,404);
 await as(learner);const mine=await visible();assert.equal(mine.length,1);assert.equal(mine[0].question_count,3);assert.equal(mine[0].allowedAttempts,1);
 const [s1,s2]=await Promise.all([call(`/qbanks/${id}/start`,'POST',{}),call(`/qbanks/${id}/start`,'POST',{})]);assert.equal(s1.status,200);assert.equal(s1.data.id,s2.data.id);
 assert.equal(s1.data.qbankId,id);assert.ok(!('subjectId' in s1.data));assert.equal(s1.data.questions.length,3);assert.ok(s1.data.questions.every((x:any)=>/^QB (Docker|AWS) \d+ · (Images|S3)$/.test(x.topic)&&!('correctOptionId' in x)));
 const answer=s1.data.questions[0];assert.equal((await call(`/attempts/${s1.data.id}/answer`,'PUT',{questionId:answer.id,optionId:'B'})).status,200);
 const done=await call(`/attempts/${s1.data.id}/submit`,'POST',{});assert.equal(done.data.status,'submitted');assert.equal(done.data.result.correct,1);assert.equal(done.data.result.total,3);
 assert.equal((await call(`/qbanks/${id}/start`,'POST',{})).status,409);assert.deepEqual((await call('/attempts')).data.map((a:any)=>a.id),[s1.data.id]);
 // Retakes are per Q bank and only for learners who can take it.
 await as(admin);assert.equal((await call('/admin/retakes','POST',{studentId:other.id,qbankId:id})).status,404);assert.equal((await call('/admin/retakes','POST',{studentId:created.data.id,qbankId:id})).status,200);
 const attemptRow=(await call('/admin/attempts')).data.find((a:any)=>a.id===s1.data.id);assert.equal(attemptRow.qbank_id,id);assert.equal(attemptRow.subject_name,body.name);
 // Editing keeps granted retakes; removing a question from its subject shrinks the pool.
 assert.equal((await call(`/admin/qbanks/${id}`,'PUT',{...body,questionIds:[...body.questionIds,spare.id],userIds:[created.data.id,other.id]})).status,200);
 assert.equal((await call(`/admin/questions/${spare.id}`,'DELETE',{})).status,200);
 listed=(await call('/admin/qbanks')).data.find((b:any)=>b.id===id);assert.equal(listed.question_ids.length,4);assert.equal(listed.user_ids.length,2);
 await as(learner);const retake=await call(`/qbanks/${id}/start`,'POST',{});assert.equal(retake.status,200);assert.notEqual(retake.data.id,s1.data.id);
 // Questions edited later never change a started attempt.
 await as(admin);for(const p of picks)assert.equal((await call(`/admin/questions/${p.id}`,'PUT',{...p,options:p.options.map((o:any)=>o.text),text:'Rewritten later'})).status,200);
 await as(learner);assert.ok((await call(`/attempts/${retake.data.id}`)).data.questions.every((x:any)=>x.text!=='Rewritten later'));
 // Closing hides it but keeps the learner's history; a Q bank with history cannot be deleted, an unused one can.
 await as(admin);assert.equal((await call(`/admin/qbanks/${id}`,'DELETE',{})).status,409);
 assert.equal((await call(`/admin/qbanks/${id}/status`,'POST',{available:false})).status,200);assert.equal((await call(`/admin/qbanks/${id}/status`,'POST',{available:'no'})).status,400);
 await as(learner);assert.deepEqual(await visible(),[]);assert.equal((await call('/attempts')).data.length,2);
 // Closing never cuts off an attempt already in progress: starting again resumes it.
 const resumed=await call(`/qbanks/${id}/start`,'POST',{});assert.equal(resumed.status,200);assert.equal(resumed.data.id,retake.data.id);
 await as(admin);assert.equal((await call(`/admin/qbanks/${id}/status`,'POST',{available:true})).status,200);await as(learner);assert.equal((await visible()).length,1);
 await as(admin);const unused=await call('/admin/qbanks','POST',{...body,name:`Unused ${stamp}`});assert.equal((await call(`/admin/qbanks/${unused.data.id}`,'DELETE',{})).status,200);
 // Replacing a subject's bank by import warns about Q bank usage.
 const preview=await call(`/admin/subjects/${docker.id}/prepared-preview`,'POST',{bank:'docker'});assert.equal(preview.data.qbankUsage,1);
 // Topic quotas: each attempt takes exactly the requested count from each subject's topic, and can't ask for more than selected.
 await as(admin);const images=`${docker.id}:Images`,s3=`${aws.id}:S3`;
 const over=await call('/admin/qbanks','POST',{...body,name:`Over ${stamp}`,questionCount:3,topicCounts:{[images]:3}});assert.equal(over.status,400);assert.match(over.data.error,/"QB Docker \d+ · Images" has 2 selected questions, fewer than the 3/);
 assert.equal((await call('/admin/qbanks','POST',{...body,name:`Mismatch ${stamp}`,questionCount:3,topicCounts:{[images]:1}})).status,400);
 const balanced=await call('/admin/qbanks','POST',{...body,name:`Balanced ${stamp}`,questionCount:3,topicCounts:{[images]:2,[s3]:1}});assert.equal(balanced.status,201);
 const stored=(await call('/admin/qbanks')).data.find((b:any)=>b.id===balanced.data.id);assert.deepEqual(stored.topic_counts,{[images]:2,[s3]:1});assert.equal(stored.attempt_length,3);
 await as(learner);const quotaAttempt=(await call(`/qbanks/${balanced.data.id}/start`,'POST',{})).data;
 const topicsOf=(a:any)=>a.questions.map((x:any)=>x.topic.replace(/ \d+ · /,' · ')).sort();assert.deepEqual(topicsOf(quotaAttempt),['QB AWS · S3','QB Docker · Images','QB Docker · Images']);
 // "All learners" opens a Q bank to everyone, assigned or not, including learners added later; retakes need no assignment.
 await as(admin);const everyone=await call('/admin/qbanks','POST',{...body,name:`Everyone ${stamp}`,everyone:true,userIds:[]});assert.equal(everyone.status,201);
 assert.equal((await call('/admin/qbanks')).data.find((b:any)=>b.id===everyone.data.id).everyone,true);
 const lateLocal=`6${stamp}`;assert.equal((await call('/admin/students','POST',{name:'Late Learner',phone:lateLocal,password:'late'})).status,201);
 assert.equal(await signIn(lateLocal,'late'),200);assert.equal((await call('/password','POST',{currentPassword:'late',password:'last'})).status,200);
 assert.deepEqual((await visible()).map((b:any)=>b.id),[everyone.data.id]);
 await as(outsider);assert.ok((await call('/qbanks')).data.some((b:any)=>b.id===everyone.data.id));
 const first=(await call(`/qbanks/${everyone.data.id}/start`,'POST',{})).data;await call(`/attempts/${first.id}/submit`,'POST',{});assert.equal((await call(`/qbanks/${everyone.data.id}/start`,'POST',{})).status,409);
 await as(admin);assert.equal((await call('/admin/retakes','POST',{studentId:other.id,qbankId:everyone.data.id})).status,200);
 await as(outsider);const again=await call(`/qbanks/${everyone.data.id}/start`,'POST',{});assert.equal(again.status,200);assert.notEqual(again.data.id,first.id);
 // Learners cannot manage Q banks.
 await as(learner);assert.equal((await call('/admin/qbanks')).status,403);assert.equal((await call('/admin/questions')).status,403);assert.equal((await call(`/admin/qbanks/${id}/status`,'POST',{available:false})).status,403);
});
