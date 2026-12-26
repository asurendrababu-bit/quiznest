import {test} from 'node:test';
import assert from 'node:assert/strict';
import {analyticsFilters,buildAnalytics,periodStart,UNMAPPED_SUBJECT,type AnalyticsAttempt,type AnalyticsQuestion} from '../src/server/analytics.js';
const docker='11111111-1111-4111-8111-111111111111',aws='22222222-2222-4222-8222-222222222222',bank='33333333-3333-4333-8333-333333333333';
const subjects=[{id:docker,name:'Docker'},{id:aws,name:'AWS'}],banks=[{id:bank,name:'Mixed assessment'}];
function q(id:string,subjectId=docker,topic='Networking'):AnalyticsQuestion{return {id,topic,topicName:topic,subjectId,subjectName:subjectId===docker?'Docker':'AWS',correctOptionId:'A'};}
function attempt(id:string,questions:AnalyticsQuestion[],answers:Record<string,string>,extra:Partial<AnalyticsAttempt>={}):AnalyticsAttempt{return {id,userId:id,name:id,employeeId:null,qbankId:bank,status:'submitted',startedAt:'2026-12-01T10:00:00Z',submittedAt:'2026-12-01T10:30:00Z',questions,answers,...extra};}
const build=(attempts:AnalyticsAttempt[],filters:Record<string,unknown>={})=>buildAnalytics(attempts,subjects,[],banks,analyticsFilters(filters));

test('subject trends use mean attempt percentages, while topics use all presented questions',()=>{
 const data=build([attempt('Alex',[q('d1'),q('d2'),q('a1',aws)],{d1:'A',a1:'B'}),attempt('Priya',[q('d3')],{d3:'A'},{status:'expired'}),attempt('not-final',[q('x')],{x:'A'},{status:'in_progress'})],{attempts:'all'});
 assert.equal(data.summary.includedAttempts,2);assert.equal(data.summary.learners,2);assert.equal(data.summary.total,4);assert.equal(data.summary.correct,2);
 assert.equal(data.trend.find(p=>p.subjectId===docker)!.score,75);assert.equal(data.topics.find(t=>t.subjectId===docker)!.accuracy,66.67);
 assert.equal(data.topics.find(t=>t.subjectId===aws)!.accuracy,0);assert.equal(data.topics.length,2);assert.notEqual(data.topics[0].id,data.topics[1].id);
 const alex=data.learners.find(l=>l.id==='Alex')!;assert.equal(alex.cells[data.topics.find(t=>t.subjectId===docker)!.id].total,2);
 assert.equal(Object.keys(data.learners.find(l=>l.id==='Priya')!.cells).length,1); // Missing AWS exposure is absent, not zero.
 assert.ok(!JSON.stringify(data).includes('correctOptionId'));assert.ok(!JSON.stringify(data).includes('answers'));
});
test('latest, first and all handle retakes per learner and Q bank, with deterministic drill-down',()=>{
 const rows=[attempt('a',[q('x')],{x:'B'},{userId:'same',submittedAt:'2026-12-01T11:00:00Z'}),attempt('c',[q('z')],{z:'A'},{userId:'same',submittedAt:'2026-12-03T11:00:00Z'}),attempt('b',[q('y')],{y:'B'},{userId:'same',qbankId:'another-bank',submittedAt:'2026-12-02T11:00:00Z'})];
 const latest=build(rows);assert.equal(latest.summary.completedAttempts,3);assert.equal(latest.summary.includedAttempts,2);assert.equal(latest.summary.correct,1);
 const topic=latest.topics[0];assert.equal(latest.learners[0].cells[topic.id].lastAttemptId,'c');
 assert.equal(build(rows,{attempts:'first'}).summary.correct,0);assert.equal(build(rows,{attempts:'all'}).summary.includedAttempts,3);
 assert.equal(build(rows,{from:'2026-12-01',to:'2026-12-01'}).summary.includedAttempts,1);
});
test('UTC date, subject and Q bank filters are inclusive and missing periods never become zero points',()=>{
 const rows=[attempt('early',[q('x')],{x:'A'},{submittedAt:'2026-12-01T00:00:00Z'}),attempt('late',[q('y',aws)],{y:'A'},{submittedAt:'2026-12-03T23:59:59.999Z'}),attempt('next',[q('z')],{z:'A'},{submittedAt:'2026-12-04T00:00:00Z'})];
 const data=build(rows,{from:'2026-12-01',to:'2026-12-03',attempts:'all'});
 assert.deepEqual(data.trend.map(p=>p.period),['2026-12-01','2026-12-03']);assert.equal(build(rows,{subjectId:aws}).summary.includedAttempts,1);
 assert.equal(build(rows,{qbankId:docker}).summary.includedAttempts,0);
 assert.equal(periodStart('2026-12-06T23:59:59Z','week'),'2026-11-30');assert.equal(periodStart('2026-12-07T00:00:00Z','week'),'2026-12-07');assert.equal(periodStart('2027-01-01T03:00:00Z','month'),'2027-01-01');
});
test('saved attribution survives deletion and rename; old history resolves only reliable links',()=>{
 const rows=[attempt('new',[q('deleted')],{deleted:'A'}),attempt('linked',[{id:'linked',topic:'Networking',correctOptionId:'A'}],{}),attempt('mixed',[{id:'old-prefix',topic:'AWS · Networking',correctOptionId:'A'}],{'old-prefix':'A'}),attempt('migrated',[{id:'lost',topic:'Images',correctOptionId:'A'}],{lost:'A'},{qbankId:docker}),attempt('unknown',[{id:'gone',topic:'Fundamentals',correctOptionId:'A'}],{})];
 const data=buildAnalytics(rows,subjects,[{id:'linked',subjectId:aws}],banks,analyticsFilters({attempts:'all'}));
 assert.equal(data.summary.total,5);assert.equal(data.summary.unmappedQuestions,1);assert.ok(data.options.subjects.some(s=>s.id===UNMAPPED_SUBJECT));
 assert.equal(data.topics.filter(t=>t.subjectId===aws).length,1);assert.equal(data.topics.find(t=>t.subjectId===aws)!.total,2);
 const renamed=buildAnalytics([attempt('renamed',[q('removed')],{removed:'A'})],[{id:docker,name:'Docker renamed'}],[],banks,analyticsFilters({}));assert.equal(renamed.topics[0].subjectName,'Docker renamed');
 const archived=buildAnalytics([rows[0]],[],[],banks,analyticsFilters({}));assert.equal(archived.topics[0].subjectName,'Docker');assert.equal(archived.summary.unmappedQuestions,0);
});
test('empty data is explicit and invalid filters are rejected',()=>{
 const empty=build([]);assert.equal(empty.summary.accuracy,null);assert.deepEqual(empty.trend,[]);assert.deepEqual(empty.learners,[]);
 for(const input of [{from:'2026-02-30'},{from:'bad'},{from:'2026-12-03',to:'2026-12-01'},{bucket:'year'},{attempts:'best'},{subjectId:'bad'},{qbankId:'bad'},{from:['2026-12-01']}])assert.throws(()=>analyticsFilters(input));
});
test('analytics includes history beyond the assessment list display limit',()=>{
 const rows=Array.from({length:1001},(_,i)=>attempt(`learner-${i}`,[q(`question-${i}`)],{[`question-${i}`]:'A'}));
 const data=build(rows);assert.equal(data.summary.includedAttempts,1001);assert.equal(data.summary.learners,1001);assert.equal(data.trend[0].attempts,1001);
});

test('student assessment results retain every exact score, timestamp and Q bank across a timeline',()=>{
 const alex='44444444-4444-4444-8444-444444444444',priya='55555555-5555-4555-8555-555555555555';
 const rows=[attempt('first',[q('d'),q('a',aws)],{d:'A'},{userId:alex,name:'Alex',submittedAt:'2026-12-01T11:30:00Z'}),attempt('second',[q('d2'),q('a2',aws)],{d2:'A',a2:'A'},{userId:alex,name:'Alex',submittedAt:'2026-12-08T11:30:00Z'}),attempt('third',[q('d3')],{},{userId:priya,name:'Priya',submittedAt:'2026-12-08T12:00:00Z',status:'expired'})];
 const all=build(rows,{attempts:'all'});assert.equal(all.results.length,3);assert.deepEqual(all.results.map(r=>r.score),[50,100,0]);assert.equal(all.results[0].completedAt,'2026-12-01T11:30:00.000Z');assert.equal(all.results[0].qbankName,'Mixed assessment');assert.equal(all.results[0].subjects.length,2);assert.equal(all.results[2].status,'expired');
 const single=build(rows,{attempts:'all',studentIds:alex,subjectId:docker});assert.equal(single.results.length,2);assert.deepEqual(single.results.map(r=>[r.score,r.total]),[[100,1],[100,1]]);assert.equal(single.summary.learners,1);assert.equal(single.learners.length,1);assert.equal(single.topics[0].total,2);assert.equal(single.options.students.length,2);
 const group=build(rows,{attempts:'all',studentIds:`${alex},${priya}`});assert.equal(group.results.length,3);assert.equal(group.summary.learners,2);
 assert.equal(build(rows,{studentIds:alex}).results.length,1);assert.equal(build(rows,{studentIds:bank}).results.length,0);assert.equal(build(rows,{studentIds:alex,from:'2026-12-08'}).results[0].id,'second');
 assert.equal(analyticsFilters({studentIds:`${alex},${alex}`}).studentIds,alex);
 for(const studentIds of ['bad',`${alex},`,[alex],Array(501).fill(alex).join(',')])assert.throws(()=>analyticsFilters({studentIds}));
});
