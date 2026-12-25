import {test} from 'node:test';
import assert from 'node:assert/strict';
import {grade,publicQuestion,deadlineExpired,normalizePhone,normalizeQuestion,nextSourceId,compareSourceIds,phoneDigits,normalizeQbank,selectQbankQuestions,checkTopicCounts,qbankAttemptLength,topicKey,violationOutcome,lockReason,minutesAway,shuffleAnswerOptions,positionDependent,normalizeReason,violationForEvent,normalizeProctorRules,normalizeLearner,PROCTOR_RULES,violationRules,type Question} from '../src/server/domain.js';
const bank:Question[]=Array.from({length:10},(_,i)=>({id:String(i),topic:i<5?'Network':'Storage',text:`Question ${i}`,options:'ABCD'.split('').map(id=>({id,text:id})),correctOptionId:'A',explanation:'Because A.'}));
test('grades correct, incorrect, and unanswered; ignores unrelated answer IDs',()=>{const result=grade(bank.slice(0,3),{'0':'A','1':'B','not-a-question':'A'});assert.equal(result.correct,1);assert.equal(result.incorrect,1);assert.equal(result.unanswered,1);assert.equal(result.percentage,33.33);assert.equal(result.topics.Network.total,3);});
test('public question has no answer key or explanation',()=>{assert.deepEqual(Object.keys(publicQuestion(bank[0])).sort(),['id','options','text','topic']);});
test('deadline locks exactly at expiry and cannot be reset by reading it',()=>{const deadline='2026-12-09T10:45:00Z';assert.equal(deadlineExpired(deadline,new Date('2026-12-09T10:44:59.999Z')),false);assert.equal(deadlineExpired(deadline,new Date(deadline)),true);assert.equal(deadlineExpired(deadline,new Date('2026-12-10T10:00:00Z')),true);});
test('phone numbers accept an optional country code and ignore separators',()=>{assert.equal(normalizePhone('+1 (555) 123-4567'),'+15551234567');assert.equal(normalizePhone(' 98765-43210 '),'9876543210');assert.equal(normalizePhone('077.9959.7377'),'07799597377');for(const bad of ['12345','+','98765x43210','1'.repeat(16),'++919876543210',null])assert.throws(()=>normalizePhone(bad),/6–15 digits/);assert.equal(phoneDigits('+91 98765 43210'),'919876543210');});
const valid={sourceId:' 7 ',topic:' Networking ',text:'  Which port?\n  (TCP)  ',options:['22','80',' 443 ','8080'],correctOptionId:'C',explanation:'HTTPS uses 443.'};
test('manual questions are trimmed and validated with the same rules as the importer',()=>{
 const q=normalizeQuestion(valid);assert.equal(q.sourceId,'7');assert.equal(q.topic,'Networking');assert.equal(q.text,'Which port?\n  (TCP)');assert.deepEqual(q.options.map(o=>o.id+o.text),['A22','B80','C443','D8080']);
 assert.equal(normalizeQuestion({...valid,sourceId:''}).sourceId,'');
 for(const [change,message] of [[{topic:' '},/topic/],[{text:''},/question text/],[{options:['a','b','c']},/four/],[{options:['a','b','c','']},/needs text/],[{options:['a','b','a','d']},/distinct/],[{correctOptionId:'E'},/correct answer/],[{correctOptionId:'b'},/correct answer/],[{explanation:' '},/explanation/],[{text:'x'.repeat(30001)},/30,000/],[{sourceId:'x'.repeat(101)},/100 characters/],[{topic:{}},/topic/]] as const)
  assert.throws(()=>normalizeQuestion({...valid,...change}),message);
 assert.throws(()=>normalizeQuestion(null),/topic/);
});
test('next question ID follows the highest numeric ID and skips used values',()=>{assert.equal(nextSourceId([]),'1');assert.equal(nextSourceId(['1','2','50']),'51');assert.equal(nextSourceId(['Q-1','Q-2']),'1');assert.equal(nextSourceId(['A','1','B','12']),'13');assert.equal(nextSourceId(['9'.repeat(16)]),'1');});
test('question IDs sort naturally',()=>{assert.deepEqual(['10','2','B','1','A'].sort(compareSourceIds),['1','2','10','A','B']);});
const ids=Array.from({length:4},(_,i)=>`00000000-0000-4000-8000-00000000000${i}`);
const qbank={name:' Week 1 ',description:'',durationMinutes:20,questionCount:'',available:true,questionIds:[ids[0],ids[1],ids[1].toUpperCase()],userIds:[ids[2]]};
test('Q banks are validated, de-duplicated, and blank per-attempt count means every question',()=>{
 const b=normalizeQbank(qbank);assert.equal(b.name,'Week 1');assert.equal(b.questionCount,null);assert.deepEqual(b.questionIds,[ids[0],ids[1]]);assert.deepEqual(b.userIds,[ids[2]]);
 assert.equal(normalizeQbank({...qbank,questionCount:2}).questionCount,2);assert.deepEqual(normalizeQbank({...qbank,userIds:[]}).userIds,[]);
 for(const [change,message] of [[{name:'x'},/2–100/],[{durationMinutes:0},/1–240/],[{durationMinutes:'20'},/1–240/],[{questionCount:3},/more than the 2 selected/],[{questionCount:1.5},/1–500/],[{available:'yes'},/open/],[{everyone:'yes'},/every learner/],[{questionIds:[]},/at least one question/],[{questionIds:['not-a-uuid']},/questions from the list/],[{userIds:'all'},/learners from the list/]] as const)
  assert.throws(()=>normalizeQbank({...qbank,...change}),message);
});
const docker='00000000-0000-4000-8000-0000000000d0',aws='00000000-0000-4000-8000-0000000000a0';
const pool=bank.map((q,i)=>({...q,subjectId:i<5?docker:aws,subjectName:i<5?'Docker':'AWS'}));
test('Q bank topic quotas are keyed by subject and topic, drop zeros, and must add up to the per-attempt count',()=>{
 const net=topicKey(docker,'Network'),sto=topicKey(aws,'Storage');
 const b=normalizeQbank({...qbank,questionCount:2,topicCounts:{[net]:1,[sto]:1,[topicKey(aws,'Gone')]:0}});
 assert.deepEqual(b.topicCounts,{[net]:1,[sto]:1});assert.equal(b.everyone,false);assert.equal(normalizeQbank({...qbank,everyone:true}).everyone,true);
 assert.deepEqual(normalizeQbank(qbank).topicCounts,{});
 for(const [change,message] of [[{questionCount:2,topicCounts:{[net]:1}},/add up to 1, but "Questions per attempt" is 2/],[{questionCount:'',topicCounts:{[net]:1}},/Set "Questions per attempt"/],[{questionCount:2,topicCounts:{Network:2}},/topics from the selected questions/],[{questionCount:2,topicCounts:{[net]:1.5,[sto]:0.5}},/whole number/],[{questionCount:2,topicCounts:{[net]:-1,[sto]:3}},/whole number/],[{topicCounts:[1]},/topics and counts/]] as const)
  assert.throws(()=>normalizeQbank({...qbank,...change}),message);
 checkTopicCounts({[net]:5},{[net]:5},k=>k);
 assert.throws(()=>checkTopicCounts({[net]:3},{[net]:2},()=>'Docker · Network'),/"Docker · Network" has 2 selected questions, fewer than the 3/);
 assert.throws(()=>checkTopicCounts({[sto]:1},{},()=>'Storage'),/has 0 selected questions/);
});
test('attempt length follows the quotas or the count, capped by the questions left',()=>{
 const net=topicKey(docker,'Network'),sto=topicKey(aws,'Storage'),left={[net]:5,[sto]:2};
 assert.equal(qbankAttemptLength(left,null,{}),7);assert.equal(qbankAttemptLength(left,4,{}),4);assert.equal(qbankAttemptLength(left,50,{}),7);
 assert.equal(qbankAttemptLength(left,6,{[net]:3,[sto]:3}),5);assert.equal(qbankAttemptLength({},6,{[net]:6}),0);
});
test('Q bank selection honors topic quotas without duplicates or mutating the pool',()=>{
 const net=topicKey(docker,'Network'),sto=topicKey(aws,'Storage');
 for(let n=0;n<25;n++){const picked=selectQbankQuestions(pool,5,{[net]:3,[sto]:2});assert.equal(picked.length,5);assert.equal(new Set(picked.map(q=>q.id)).size,5);assert.equal(picked.filter(q=>q.topic==='Docker · Network').length,3);assert.equal(picked.filter(q=>q.topic==='AWS · Storage').length,2);}
 assert.equal(pool[0].id,'0');assert.equal(pool[0].topic,'Network');
 // A quota larger than what is left takes what remains; a quota for a vanished topic takes nothing.
 assert.equal(selectQbankQuestions(pool,9,{[net]:9}).length,5);
 assert.throws(()=>selectQbankQuestions(pool,2,{[topicKey(aws,'Gone')]:2}),/no questions for its topics/);
});
test('Q bank selection draws a random subset, caps at the pool, and labels topics when subjects mix',()=>{
 const mixed=pool.slice(2,8);
 for(let n=0;n<20;n++){const picked=selectQbankQuestions(mixed,4);assert.equal(picked.length,4);assert.equal(new Set(picked.map(q=>q.id)).size,4);assert.ok(picked.every(q=>/^(Docker|AWS) · /.test(q.topic)&&!!q.subjectName&&!!q.subjectId&&!!q.topicName));}
 assert.equal(selectQbankQuestions(mixed,null).length,6);assert.equal(selectQbankQuestions(mixed,50).length,6);
 const single=selectQbankQuestions(pool.slice(0,3),null);assert.ok(single.every(q=>q.topic==='Network'));
 assert.throws(()=>selectQbankQuestions([],3),/no questions/);
});

test('Q banks are proctored with no warnings and shuffled options unless told otherwise',()=>{
 const b=normalizeQbank(qbank);assert.equal(b.proctored,true);assert.equal(b.warningsAllowed,0);assert.equal(b.shuffleOptions,true);
 const relaxed=normalizeQbank({...qbank,proctored:false,warningsAllowed:5,shuffleOptions:false});assert.equal(relaxed.proctored,false);assert.equal(relaxed.warningsAllowed,5);assert.equal(relaxed.shuffleOptions,false);
 for(const change of [{warningsAllowed:6},{warningsAllowed:-1},{warningsAllowed:1.5},{warningsAllowed:'2'}])assert.throws(()=>normalizeQbank({...qbank,...change}),/Warnings before locking must be 0–5/);
 assert.throws(()=>normalizeQbank({...qbank,proctored:'yes'}),/proctored/);assert.throws(()=>normalizeQbank({...qbank,shuffleOptions:1}),/shuffled/);
});
test('rule breaks use up warnings, then lock; the same incident or an existing lock is only recorded',()=>{
 const fresh={locked:false,sameIncident:false};
 assert.equal(violationOutcome(0,0,fresh),'locked');
 assert.equal(violationOutcome(0,2,fresh),'warning');assert.equal(violationOutcome(1,2,fresh),'warning');assert.equal(violationOutcome(2,2,fresh),'locked');
 assert.equal(violationOutcome(0,2,{locked:false,sameIncident:true}),'recorded');assert.equal(violationOutcome(5,0,{locked:true,sameIncident:false}),'recorded');
 // Only browser events that mean leaving the assessment are rule breaks. Blocked copying is logged, not punished.
 assert.deepEqual(Object.keys(violationForEvent).sort(),['focus_lost','fullscreen_exit','second_screen','split_screen','visibility_hidden']);
});
test('lock reasons name the rule and the assessment',()=>{
 assert.equal(lockReason('tab_hidden','AWS basics'),'Switched to another tab or minimized the browser during "AWS basics".');
 assert.equal(lockReason('left_page','Week 1','away about 3 minutes'),'Closed the assessment and came back later (away about 3 minutes) during "Week 1".');
 assert.equal(minutesAway(20_000),'under a minute');assert.equal(minutesAway(65_000),'about 1 minute');assert.equal(minutesAway(185_000),'about 3 minutes');
 assert.equal(normalizeReason('  Talking   to a friend '),'Talking to a friend');assert.throws(()=>normalizeReason('no'),/3–300/);assert.throws(()=>normalizeReason('x'.repeat(301)),/3–300/);
});
test('answer options shuffle as a whole, except questions whose options depend on their position',()=>{
 const q=bank[0];const orders=new Set<string>();
 for(let i=0;i<40;i++){const s=shuffleAnswerOptions(q);assert.deepEqual(s.options.map(o=>o.id).sort(),['A','B','C','D']);assert.deepEqual(Object.fromEntries(s.options.map(o=>[o.id,o.text])),{A:'A',B:'B',C:'C',D:'D'});orders.add(s.options.map(o=>o.id).join(''));}
 assert.ok(orders.size>1,'options were never reordered');
 for(const text of ['All of the above','None of these','Both A and B','A or C','Neither of them','Option B is wrong'])assert.equal(positionDependent([{id:'A',text:'x'},{id:'B',text}]),true,text);
 assert.equal(positionDependent([{id:'A',text:'Always use above-average memory'},{id:'B',text:'A bucket and a queue'}]),false);
 const fixed={...q,options:[...q.options.slice(0,3),{id:'D',text:'All of the above'}]};assert.deepEqual(shuffleAnswerOptions(fixed).options,fixed.options);
});
test('proctored Q banks keep every rule unless told otherwise, in a fixed order, and need at least one',()=>{
 assert.deepEqual(normalizeQbank(qbank).proctorRules,[...PROCTOR_RULES]);
 assert.deepEqual(PROCTOR_RULES.slice(0,7),Object.keys(violationRules),'every rule break is a rule a Q bank can turn off');
 assert.deepEqual(normalizeProctorRules(['watermark','tab_hidden','tab_hidden']),['tab_hidden','watermark']);
 assert.deepEqual(normalizeQbank({...qbank,proctorRules:['second_tab']}).proctorRules,['second_tab']);
 assert.throws(()=>normalizeQbank({...qbank,proctorRules:[]}),/at least one proctoring rule/);
 assert.deepEqual(normalizeQbank({...qbank,proctored:false,proctorRules:[]}).proctorRules,[],'an unproctored Q bank may have none');
 for(const bad of [['webcam'],'tab_hidden',[1]])assert.throws(()=>normalizeQbank({...qbank,proctorRules:bad}),/Proctoring rules must be some of/);
});
test('learners need a name and phone; employee ID, designation and email are optional and checked',()=>{
 assert.deepEqual(normalizeLearner({name:'  Vemuri   Sai ',phone:9292655555}),{name:'Vemuri Sai',phone:'9292655555',employeeId:null,designation:'',email:''});
 assert.deepEqual(normalizeLearner({name:'Asha',phone:'+91 98765-43210',employeeId:' VAI0296 ',designation:'Software Trainee',email:'asha@example.com'}),{name:'Asha',phone:'+919876543210',employeeId:'VAI0296',designation:'Software Trainee',email:'asha@example.com'});
 for(const [change,message] of [[{name:'A'},/name of 2–100/],[{phone:'12'},/6–15 digits/],[{email:'not-an-email'},/valid email/],[{employeeId:'x'.repeat(51)},/Employee ID/],[{designation:'x'.repeat(101)},/Designation/]] as const)
  assert.throws(()=>normalizeLearner({name:'Asha',phone:'9876543210',...change}),message);
});
