import {test} from 'node:test';
import assert from 'node:assert/strict';
const base=process.env.TEST_BASE_URL;
test('analytics API: real saved answers, access control, retakes, and historical attribution',{skip:!base},async()=>{
 let cookie='',csrf='';
 async function call(url:string,method='GET',body?:unknown){const response=await fetch(`${base}/api${url}`,{method,headers:{'Content-Type':'application/json',Cookie:cookie,'x-csrf-token':csrf,Origin:process.env.APP_ORIGIN!},body:body===undefined?undefined:JSON.stringify(body)});if(response.headers.get('set-cookie'))cookie=response.headers.get('set-cookie')!.split(';')[0];return {status:response.status,data:await response.json()};}
 const login=await call('/login','POST',{phone:process.env.ADMIN_PHONE,password:process.env.ADMIN_PASSWORD});assert.equal(login.status,200);csrf=login.data.csrf;const admin={cookie,csrf};
 const stamp=Date.now(),docker=(await call('/admin/subjects','POST',{name:`Analytics Docker ${stamp}`})).data,aws=(await call('/admin/subjects','POST',{name:`Analytics AWS ${stamp}`})).data;
 const question={topic:'Networking',text:'Choose the first option.',options:['First','Second','Third','Fourth'],correctOptionId:'A',explanation:'The first option is correct.'};
 const make=async(s:any,text:string)=>{const result=await call(`/admin/subjects/${s.id}/questions`,'POST',{...question,text});assert.equal(result.status,201);return result.data;};
 const d1=await make(docker,'Docker network one?'),d2=await make(docker,'Docker network two?'),a1=await make(aws,'AWS networking?');
 const users=[];for(let i=0;i<2;i++){const phone=`+166${i}${String(stamp).slice(-10)}`,password='Analytics-Temporary-123!';const u=await call('/admin/students','POST',{name:`Analytics learner ${i} ${stamp}`,phone,password});assert.equal(u.status,201);users.push({...u.data,phone,password});}
 const qb=await call('/admin/qbanks','POST',{name:`Analytics assessment ${stamp}`,description:'',durationMinutes:5,questionCount:3,topicCounts:{},available:true,proctored:false,shuffleOptions:false,everyone:false,questionIds:[d1.id,d2.id,a1.id],userIds:users.map(u=>u.id)});assert.equal(qb.status,201);const id=qb.data.id;
 const query=`/admin/analytics?qbankId=${id}`;
 assert.equal((await call(query)).data.summary.includedAttempts,0);
 const anonymous=await fetch(`${base}/api${query}`);assert.equal(anonymous.status,401);
 const sessions=[];let original:any;
 for(let i=0;i<users.length;i++){
  const u=users[i],l=await call('/login','POST',{phone:u.phone,password:u.password});csrf=l.data.csrf;assert.equal((await call('/password','POST',{currentPassword:u.password,password:'Analytics-Personal-123!'})).status,200);
  assert.equal((await call(query)).status,403);
  const start=(await call(`/qbanks/${id}/start`,'POST',{})).data;assert.equal(start.questions.length,3);assert.ok(start.questions.every((q:any)=>!q.subjectId&&!q.correctOptionId));
  cookie=admin.cookie;csrf=admin.csrf;assert.equal((await call(query)).data.summary.includedAttempts,i); // Open attempt is excluded.
  const l2=await call('/login','POST',{phone:u.phone,password:'Analytics-Personal-123!'});csrf=l2.data.csrf;
  for(const q of start.questions){const answer=i===1?'A':q.id===d1.id?'A':q.id===d2.id?null:'B';if(answer)assert.equal((await call(`/attempts/${start.id}/answer`,'PUT',{questionId:q.id,optionId:answer})).status,200);}
  const submitted=await call(`/attempts/${start.id}/submit`,'POST',{});assert.equal(submitted.status,200);if(i===0)original=submitted.data;
  sessions.push({cookie,csrf});cookie=admin.cookie;csrf=admin.csrf;
 }
 const first=(await call(`${query}&attempts=all`)).data;assert.equal(first.summary.includedAttempts,2);assert.equal(first.summary.total,6);assert.equal(first.summary.correct,4);
 assert.deepEqual(first.results.map((r:any)=>r.score).sort((a:number,b:number)=>a-b),[33.33,100]);assert.equal(first.options.students.filter((s:any)=>users.some(u=>u.id===s.id)).length,2);
 const one=(await call(`${query}&attempts=all&studentIds=${users[0].id}&subjectId=${docker.id}`)).data;assert.equal(one.results.length,1);assert.equal(one.results[0].score,50);assert.equal(one.results[0].total,2);assert.equal(one.summary.learners,1);assert.equal(one.learners.length,1);
 const group=(await call(`${query}&attempts=all&studentIds=${users.map(u=>u.id).join(',')}`)).data;assert.equal(group.results.length,2);assert.equal((await call(`${query}&studentIds=bad`)).status,400);
 assert.equal(first.trend.find((p:any)=>p.subjectId===docker.id).score,75);assert.equal(first.trend.find((p:any)=>p.subjectId===aws.id).score,50);assert.equal(first.topics.length,2);
 assert.ok(!JSON.stringify(first).includes('correctOptionId'));assert.ok(!JSON.stringify(first).includes(question.explanation));
 assert.equal((await call(`${query}&subjectId=${docker.id}`)).data.summary.total,4);assert.equal((await call(`${query}&from=2026-02-30`)).status,400);assert.equal((await call(`${query}&attempts=best`)).status,400);
 assert.equal((await call('/admin/retakes','POST',{studentId:users[0].id,qbankId:id})).status,200);
 cookie=sessions[0].cookie;csrf=sessions[0].csrf;const again=(await call(`/qbanks/${id}/start`,'POST',{})).data;for(const q of again.questions)await call(`/attempts/${again.id}/answer`,'PUT',{questionId:q.id,optionId:'A'});await call(`/attempts/${again.id}/submit`,'POST',{});
 cookie=admin.cookie;csrf=admin.csrf;
 assert.equal((await call(query)).data.summary.accuracy,100);assert.equal((await call(`${query}&attempts=first`)).data.summary.correct,4);assert.equal((await call(`${query}&attempts=all`)).data.summary.correct,7);
 const timeline=(await call(`${query}&attempts=all&studentIds=${users[0].id}`)).data;assert.deepEqual(timeline.results.map((r:any)=>r.score),[33.33,100]);assert.equal(timeline.summary.includedAttempts,2);assert.ok(timeline.results.every((r:any)=>r.qbankId===id&&r.completedAt));
 // Current bank edits and deletions cannot alter snapshot-based historical analytics.
 assert.equal((await call(`/admin/questions/${d1.id}`,'PUT',{...question,text:question.text,correctOptionId:'B'})).status,200);
 assert.equal((await call(`/admin/questions/${a1.id}`,'DELETE',{})).status,200);
 const after=(await call(query)).data;assert.equal(after.summary.accuracy,100);assert.equal(after.summary.unmappedQuestions,0);assert.equal(after.topics.find((t:any)=>t.subjectId===aws.id).total,2);
 const review=(await call(`/attempts/${original.id}`)).data;assert.equal(review.result.percentage,original.result.percentage);assert.ok(review.questions.every((q:any)=>q.subjectId&&q.subjectName&&q.topicName));
 const missing=(await call('/admin/analytics?qbankId=00000000-0000-4000-8000-000000000000')).data;assert.equal(missing.summary.accuracy,null);assert.deepEqual(missing.trend,[]);
});
