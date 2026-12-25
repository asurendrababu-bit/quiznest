import {demand} from './domain.js';
import type {AnalyticsData,AnalyticsFilters,Accuracy} from '../shared/analytics.js';

export const UNMAPPED_SUBJECT='unmapped';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function analyticsFilters(query:Record<string,unknown>):AnalyticsFilters{
 const value=(key:string)=>{const v=query[key];demand(v===undefined||typeof v==='string',`Invalid ${key} filter.`);return (v as string|undefined)||'';};
 const from=value('from'),to=value('to'),subjectId=value('subjectId'),qbankId=value('qbankId'),studentIds=value('studentIds'),attempts=value('attempts')||'latest',bucket=value('bucket')||'day';
 const students=studentIds?studentIds.split(','):[];demand(students.length<=500&&students.every(id=>uuid.test(id)),'Choose valid student IDs (up to 500).');
 for(const d of [from,to])if(d){demand(/^[1-9]\d{3}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(`${d}T00:00:00Z`))&&new Date(`${d}T00:00:00Z`).toISOString().slice(0,10)===d,'Use valid dates in YYYY-MM-DD format.');}
 demand(!from||!to||from<=to,'The start date must be on or before the end date.');
 demand(!subjectId||subjectId===UNMAPPED_SUBJECT||uuid.test(subjectId),'Invalid subject filter.');demand(!qbankId||uuid.test(qbankId),'Invalid Q bank filter.');
 demand(['latest','first','all'].includes(attempts),'Choose latest, first, or all attempts.');demand(['day','week','month'].includes(bucket),'Choose day, week, or month.');
 return {from,to,subjectId,qbankId,studentIds:[...new Set(students)].join(','),attempts:attempts as AnalyticsFilters['attempts'],bucket:bucket as AnalyticsFilters['bucket']};
}
export type AnalyticsQuestion={id:string;topic:string;correctOptionId:string;subjectId?:string;subjectName?:string;topicName?:string};
export type AnalyticsAttempt={id:string;userId:string;name:string;employeeId:string|null;qbankId:string;status:string;submittedAt:string|Date;startedAt:string|Date;questions:AnalyticsQuestion[];answers:Record<string,string>};
type Ref={id:string;name:string};
export function periodStart(date:string|Date,bucket:AnalyticsFilters['bucket']){
 const d=new Date(date);d.setUTCHours(0,0,0,0);
 if(bucket==='week')d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7);
 if(bucket==='month')d.setUTCDate(1);
 return d.toISOString().slice(0,10);
}
const percentage=(correct:number,total:number)=>Math.round(correct/total*10000)/100;

/** Resolve original snapshot attribution first. Older snapshots stripped subject IDs;
 * current question links, migrated subject-test IDs, and explicit subject prefixes
 * can resolve them. Deleted, ambiguous history remains a visible unmapped group. */
export function buildAnalytics(attempts:AnalyticsAttempt[],subjects:Ref[],questions:{id:string;subjectId:string}[],qbanks:Ref[],filters:AnalyticsFilters):AnalyticsData{
 const subjectMap=new Map(subjects.map(s=>[s.id,s.name])),questionMap=new Map(questions.map(q=>[q.id,q.subjectId]));
 const byName=[...subjects].sort((a,b)=>b.name.length-a.name.length),options=new Map(subjectMap);
 function resolve(q:AnalyticsQuestion,a:AnalyticsAttempt){
  let id=q.subjectId||questionMap.get(q.id)||(subjectMap.has(a.qbankId)?a.qbankId:'');
  let name=(id?subjectMap.get(id):'')||q.subjectName||'';
  if(!id){const prefix=byName.find(s=>q.topic.startsWith(`${s.name} · `));if(prefix){id=prefix.id;name=prefix.name;}}
  if(!id){id=UNMAPPED_SUBJECT;name='Unmapped historical';}else if(!name)name='Archived subject';
  options.set(id,name);
  const savedPrefix=`${q.subjectName||name} · `,prefix=`${name} · `,topic=q.topicName||(q.topic.startsWith(savedPrefix)?q.topic.slice(savedPrefix.length):q.topic.startsWith(prefix)?q.topic.slice(prefix.length):q.topic);
  return {subjectId:id,subjectName:name,topic,correct:a.answers[q.id]===q.correctOptionId};
 }
 // Snapshot-only subjects remain available as filters, even if the subject was renamed/deleted.
 const prepared=attempts.filter(a=>['submitted','expired'].includes(a.status)).map(a=>({a,day:new Date(a.submittedAt).toISOString().slice(0,10),responses:a.questions.filter(q=>q.id&&q.topic&&/^[ABCD]$/.test(q.correctOptionId)).map(q=>resolve(q,a))}));
 const selectedStudents=new Set(filters.studentIds?filters.studentIds.split(','):[]);
 const matching=prepared.filter(({a,day,responses})=>(!selectedStudents.size||selectedStudents.has(a.userId))&&(!filters.from||day>=filters.from)&&(!filters.to||day<=filters.to)&&(!filters.qbankId||a.qbankId===filters.qbankId)&&responses.some(r=>!filters.subjectId||r.subjectId===filters.subjectId));
 matching.sort((x,y)=>new Date(x.a.submittedAt).getTime()-new Date(y.a.submittedAt).getTime()||new Date(x.a.startedAt).getTime()-new Date(y.a.startedAt).getTime()||x.a.id.localeCompare(y.a.id));
 const chosen=new Map<string,typeof matching[number]>();
 for(const entry of matching){const key=JSON.stringify([entry.a.userId,entry.a.qbankId]);if(filters.attempts==='latest'||!chosen.has(key))chosen.set(key,entry);}
 const included=(filters.attempts==='all'?matching:[...chosen.values()]).sort((x,y)=>new Date(x.a.submittedAt).getTime()-new Date(y.a.submittedAt).getTime()||x.a.id.localeCompare(y.a.id));
 type Counter={correct:number;total:number;attemptIds:Set<string>};
 const counter=():Counter=>({correct:0,total:0,attemptIds:new Set()});
 const add=(c:Counter,correct:boolean,id:string)=>{c.total++;if(correct)c.correct++;c.attemptIds.add(id);};
 const finish=(c:Counter):Accuracy=>({correct:c.correct,total:c.total,accuracy:percentage(c.correct,c.total),attempts:c.attemptIds.size});
 const topicMap=new Map<string,Counter&{id:string;subjectId:string;subjectName:string;topic:string}>();
 const learnerMap=new Map<string,{id:string;name:string;employeeId:string|null;cells:Map<string,Counter&{lastAttemptId:string}>}>();
 const trends=new Map<string,Counter&{period:string;subjectId:string;subjectName:string;percentages:number[]}>();
 let correct=0,total=0,unmappedQuestions=0;
 const results:AnalyticsData['results']=[],bankNames=new Map(qbanks.map(b=>[b.id,b.name]));
 for(const {a,responses} of included){
  const learner=learnerMap.get(a.userId)||{id:a.userId,name:a.name,employeeId:a.employeeId,cells:new Map()};learnerMap.set(a.userId,learner);
  const perSubject=new Map<string,{name:string;correct:number;total:number}>();
  for(const r of responses){
   if(filters.subjectId&&r.subjectId!==filters.subjectId)continue;
   total++;if(r.correct)correct++;if(r.subjectId===UNMAPPED_SUBJECT)unmappedQuestions++;
   const id=JSON.stringify([r.subjectId,r.topic]);
   const topic=topicMap.get(id)||{...counter(),id,subjectId:r.subjectId,subjectName:r.subjectName,topic:r.topic};add(topic,r.correct,a.id);topicMap.set(id,topic);
   const cell=learner.cells.get(id)||{...counter(),lastAttemptId:a.id};add(cell,r.correct,a.id);cell.lastAttemptId=a.id;learner.cells.set(id,cell);
   const subject=perSubject.get(r.subjectId)||{name:r.subjectName,correct:0,total:0};subject.total++;if(r.correct)subject.correct++;perSubject.set(r.subjectId,subject);
  }
  for(const [subjectId,s] of perSubject){const period=periodStart(a.submittedAt,filters.bucket),key=JSON.stringify([period,subjectId]);const point=trends.get(key)||{...counter(),period,subjectId,subjectName:s.name,percentages:[]};point.correct+=s.correct;point.total+=s.total;point.attemptIds.add(a.id);point.percentages.push(s.correct/s.total*100);trends.set(key,point);}
  const relevant=responses.filter(r=>!filters.subjectId||r.subjectId===filters.subjectId),right=relevant.filter(r=>r.correct).length;
  results.push({id:a.id,userId:a.userId,name:a.name,employeeId:a.employeeId,qbankId:a.qbankId,qbankName:bankNames.get(a.qbankId)||'Archived Q bank',completedAt:new Date(a.submittedAt).toISOString(),status:a.status,correct:right,total:relevant.length,score:percentage(right,relevant.length),subjects:[...perSubject].map(([id,s])=>({id,name:s.name}))});
 }
 return {
  filters,options:{subjects:[...options].map(([id,name])=>({id,name})).sort((a,b)=>a.name.localeCompare(b.name)),qbanks:[...qbanks].sort((a,b)=>a.name.localeCompare(b.name)),students:[...new Map(prepared.map(({a})=>[a.userId,{id:a.userId,name:a.name,employeeId:a.employeeId}])).values()].sort((a,b)=>a.name.localeCompare(b.name)||a.id.localeCompare(b.id))},results,
  summary:{completedAttempts:matching.length,includedAttempts:included.length,learners:learnerMap.size,correct,total,accuracy:total?percentage(correct,total):null,unmappedQuestions},
  trend:[...trends.values()].map(p=>({period:p.period,subjectId:p.subjectId,subjectName:p.subjectName,score:Math.round(p.percentages.reduce((n,v)=>n+v,0)/p.percentages.length*100)/100,attempts:p.attemptIds.size,correct:p.correct,total:p.total})).sort((a,b)=>a.period.localeCompare(b.period)||a.subjectName.localeCompare(b.subjectName)),
  topics:[...topicMap.values()].map(t=>({id:t.id,subjectId:t.subjectId,subjectName:t.subjectName,topic:t.topic,...finish(t)})).sort((a,b)=>a.accuracy-b.accuracy||a.subjectName.localeCompare(b.subjectName)||a.topic.localeCompare(b.topic)),
  learners:[...learnerMap.values()].map(l=>({id:l.id,name:l.name,employeeId:l.employeeId,cells:Object.fromEntries([...l.cells].map(([id,c])=>[id,{...finish(c),lastAttemptId:c.lastAttemptId}]))})).sort((a,b)=>a.name.localeCompare(b.name)||a.id.localeCompare(b.id)),
  generatedAt:new Date().toISOString()
 };
}
