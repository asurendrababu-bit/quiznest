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
