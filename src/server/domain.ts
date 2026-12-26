import {randomInt} from 'node:crypto';
export type Option={id:string;text:string};
export type Question={id:string;sourceId?:string;topic:string;text:string;options:Option[];correctOptionId:string;explanation:string;subjectId?:string;subjectName?:string;topicName?:string};
export class AppError extends Error {constructor(message:string,public status=400){super(message);}}
export function demand(ok:unknown,message:string,status=400):asserts ok{if(!ok)throw new AppError(message,status);}
export function shuffle<T>(items:T[]):T[]{const out=[...items];for(let i=out.length-1;i>0;i--){const j=randomInt(i+1);[out[i],out[j]]=[out[j],out[i]];}return out;}
export function publicQuestion(q:Question){return {id:q.id,topic:q.topic,text:q.text,options:q.options};}
export function grade(questions:Question[],answers:Record<string,string>){
 let correct=0,incorrect=0,unanswered=0;const topics:Record<string,{correct:number;total:number}>=Object.create(null);
 for(const q of questions){topics[q.topic]??={correct:0,total:0};topics[q.topic].total++;
  if(!answers[q.id])unanswered++;else if(answers[q.id]===q.correctOptionId){correct++;topics[q.topic].correct++;}else incorrect++;
 }
 return {correct,incorrect,unanswered,total:questions.length,percentage:Math.round(correct/questions.length*10000)/100,topics};
}
export function deadlineExpired(expiresAt:string|Date,now=new Date()){return now.getTime()>=new Date(expiresAt).getTime();}
/** Phone numbers are sign-in identifiers. A country code is optional; spaces, dashes, dots and brackets are ignored. */
export function normalizePhone(value:unknown){const phone=String(value??'').trim().replace(/[\s().-]/g,'');demand(/^\+?\d{6,15}$/.test(phone),'Enter a phone number of 6–15 digits. A country code is optional.');return phone;}
/** A learner as an administrator enters or uploads them. Only the name and phone are required. */
export type LearnerFields={name:string;phone:string;employeeId:string|null;designation:string;email:string};
const EMAIL=/^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export function normalizeLearner(input:unknown):LearnerFields{
 const body=(input&&typeof input==='object'?input:{}) as Record<string,unknown>;
 const text=(v:unknown)=>v==null?'':String(v).trim().replace(/\s+/g,' ');
 const name=text(body.name);demand(name.length>=2&&name.length<=100,'Enter a name of 2–100 characters.');
 const phone=normalizePhone(body.phone);
 const employeeId=text(body.employeeId);demand(employeeId.length<=50,'Employee ID must be at most 50 characters.');
 const designation=text(body.designation);demand(designation.length<=100,'Designation must be at most 100 characters.');
 const email=text(body.email);demand(!email||email.length<=200&&EMAIL.test(email),'Enter a valid email address, or leave it empty.');
 return {name,phone,employeeId:employeeId||null,designation,email};
}
/** Accounts are matched on digits alone, so "+91 77995 97377" and "917799597377" are the same number. */
export function phoneDigits(phone:string){return phone.replace(/\D/g,'');}
export const PASSWORD_MIN=4,PASSWORD_MAX=128;
// Manual question editing. Rules mirror the Excel importer so both paths accept the same questions.
export const MAX_QUESTIONS_PER_SUBJECT=5000;
export type QuestionFields={sourceId:string;topic:string;text:string;options:Option[];correctOptionId:string;explanation:string};
const field=(v:unknown)=>typeof v==='string'?v.trim():typeof v==='number'&&Number.isFinite(v)?String(v):'';
export function normalizeQuestion(input:unknown):QuestionFields{
 const body=(input&&typeof input==='object'?input:{}) as Record<string,unknown>;
 const sourceId=field(body.sourceId),topic=field(body.topic),text=field(body.text),explanation=field(body.explanation);
 demand(sourceId.length<=100,'Question ID is limited to 100 characters.');
 demand(topic,'Enter a topic.');demand(topic.length<=200,'Topic is limited to 200 characters.');
 demand(text,'Enter the question text.');
 demand(Array.isArray(body.options)&&body.options.length===4,'Provide exactly four answer options.');
 const options='ABCD'.split('').map((id,i)=>({id,text:field((body.options as unknown[])[i])}));
 demand(options.every(o=>o.text),'Every answer option needs text.');
 demand(new Set(options.map(o=>o.text)).size===4,'Answer options must be distinct.');
 const correctOptionId=field(body.correctOptionId);demand(/^[ABCD]$/.test(correctOptionId),'Choose the correct answer: A, B, C, or D.');
 demand(explanation,'Add an explanation for the correct answer.');
 demand([text,explanation,...options.map(o=>o.text)].every(x=>x.length<=30000),'Each text field is limited to 30,000 characters.');
 return {sourceId,topic,text,options,correctOptionId,explanation};
}
/** Next numeric Question ID after the highest numeric one, skipping any already used. */
export function nextSourceId(existing:string[]){const used=new Set(existing);let n=existing.reduce((max,id)=>/^\d{1,15}$/.test(id)?Math.max(max,Number(id)):max,0)+1;while(used.has(String(n)))n++;return String(n);}
export function compareSourceIds(a:string,b:string){return a.localeCompare(b,'en',{numeric:true});}
// Q banks are the assessments: questions from any subjects, the rules for an attempt, and who may take it.
export const MAX_QBANK_QUESTIONS=5000,MAX_QBANK_LEARNERS=5000;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function idList(value:unknown,label:string,max:number){demand(Array.isArray(value)&&value.every(v=>typeof v==='string'&&UUID.test(v)),`Choose ${label} from the list.`);const ids=[...new Set(value.map(v=>v.toLowerCase()))];demand(ids.length<=max,`A Q bank can include at most ${max.toLocaleString('en')} ${label}.`);return ids;}
/** Topic quotas are keyed by subject and topic, since two subjects can share a topic name. */
export const topicKey=(subjectId:string,topic:string)=>`${subjectId}:${topic}`;
const TOPIC_KEY=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[\s\S]{1,200}$/;
export type QbankFields={name:string;description:string;durationMinutes:number;questionCount:number|null;topicCounts:Record<string,number>;available:boolean;everyone:boolean;questionIds:string[];userIds:string[];proctored:boolean;warningsAllowed:number;shuffleOptions:boolean;proctorRules:ProctorRule[]};
export function normalizeQbank(input:unknown):QbankFields{
 const body=(input&&typeof input==='object'?input:{}) as Record<string,unknown>;
 const name=field(body.name),description=field(body.description);
 demand(name.length>=2&&name.length<=100,'Q bank name must be 2–100 characters.');
 demand(description.length<=500,'Description is limited to 500 characters.');
 const durationMinutes=body.durationMinutes;demand(Number.isInteger(durationMinutes)&&(durationMinutes as number)>=1&&(durationMinutes as number)<=240,'Time limit must be 1–240 whole minutes.');
 const questionCount=body.questionCount===null||body.questionCount===undefined||body.questionCount===''?null:body.questionCount;
 demand(questionCount===null||Number.isInteger(questionCount)&&(questionCount as number)>=1&&(questionCount as number)<=500,'Questions per attempt must be 1–500, or blank to use every selected question.');
 demand(typeof body.available==='boolean','Choose whether the Q bank is open to learners.');
 demand(body.everyone===undefined||typeof body.everyone==='boolean','Choose whether every learner can take the Q bank.');
 const rawCounts=body.topicCounts??{};demand(rawCounts&&typeof rawCounts==='object'&&!Array.isArray(rawCounts),'Questions per topic must list topics and counts.');
 const topicCounts:Record<string,number>={};let total=0;
 for(const [key,count] of Object.entries(rawCounts)){
  demand(TOPIC_KEY.test(key),'Choose topics from the selected questions.');
  demand(Number.isInteger(count)&&(count as number)>=0&&(count as number)<=500,'Use a whole number of questions for each topic.');
  if((count as number)>0){topicCounts[key]=count as number;total+=count as number;}
 }
 if(Object.keys(topicCounts).length){
  demand(questionCount!==null,'Set "Questions per attempt" before choosing questions per topic.');
  demand(total===questionCount,`Questions per topic add up to ${total}, but "Questions per attempt" is ${questionCount}.`);
 }
 const questionIds=idList(body.questionIds,'questions',MAX_QBANK_QUESTIONS),userIds=idList(body.userIds,'learners',MAX_QBANK_LEARNERS);
 demand(questionIds.length>0,'Select at least one question.');
 demand(questionCount===null||(questionCount as number)<=questionIds.length,`Questions per attempt (${questionCount}) is more than the ${questionIds.length} selected.`);
 demand(body.proctored===undefined||typeof body.proctored==='boolean','Choose whether the Q bank is proctored.');
 demand(body.shuffleOptions===undefined||typeof body.shuffleOptions==='boolean','Choose whether answer options are shuffled.');
 const warningsAllowed=body.warningsAllowed??0;demand(Number.isInteger(warningsAllowed)&&(warningsAllowed as number)>=0&&(warningsAllowed as number)<=MAX_WARNINGS,`Warnings before locking must be 0–${MAX_WARNINGS}.`);
 const proctored=body.proctored!==false,proctorRules=normalizeProctorRules(body.proctorRules);
 demand(!proctored||proctorRules.length>0,'Choose at least one proctoring rule, or untick Proctored.');
 return {name,description,durationMinutes:durationMinutes as number,questionCount:questionCount as number|null,topicCounts,available:body.available,everyone:body.everyone===true,questionIds,userIds,proctored,warningsAllowed:warningsAllowed as number,shuffleOptions:body.shuffleOptions!==false,proctorRules};
}
/** Checks topic quotas against the selected questions, counted per topic key. */
export function checkTopicCounts(topicCounts:Record<string,number>,available:Record<string,number>,label:(key:string)=>string){
 for(const [key,count] of Object.entries(topicCounts)){const left=available[key]||0;demand(count<=left,`"${label(key)}" has ${left} selected question${left===1?'':'s'}, fewer than the ${count} you asked for.`);}
}
/** How many questions an attempt gets: the topic quotas or the overall count, capped by the questions still in the pool.
 * Questions deleted from their subject since the Q bank was saved leave the pool, so a quota can shrink. */
export function qbankAttemptLength(available:Record<string,number>,questionCount:number|null,topicCounts:Record<string,number>){
 const quotas=Object.entries(topicCounts);if(quotas.length)return quotas.reduce((n,[key,count])=>n+Math.min(count,available[key]||0),0);
 const pool=Object.values(available).reduce((n,v)=>n+v,0);return Math.min(questionCount??pool,pool);
}
type PoolQuestion=Question&{subjectId:string;subjectName:string};
/** Picks a learner's questions from a Q bank: each topic's quota, or a random subset of the whole pool, in random order.
 * Topics are prefixed with their subject when the pool spans subjects, keeping the topic breakdown unambiguous. */
export function selectQbankQuestions(pool:PoolQuestion[],questionCount:number|null,topicCounts:Record<string,number>={}):Question[]{
 demand(pool.length>0,'This Q bank has no questions yet. Contact your administrator.',409);
 const quotas=Object.entries(topicCounts);
 const chosen=quotas.length?quotas.flatMap(([key,count])=>shuffle(pool.filter(q=>topicKey(q.subjectId,q.topic)===key)).slice(0,count)):shuffle(pool).slice(0,Math.min(questionCount??pool.length,pool.length));
 demand(chosen.length>0,'This Q bank has no questions for its topics yet. Contact your administrator.',409);
 const mixed=new Set(pool.map(q=>q.subjectId)).size>1;
 return shuffle(chosen).map(({subjectId,subjectName,...q})=>({...q,subjectId,subjectName,topicName:q.topic,topic:mixed?`${subjectName} · ${q.topic}`:q.topic}));
}

// Proctoring. A proctored attempt saves these rules in its config when it starts, so later Q bank edits never change it.
export const MAX_WARNINGS=5;
/** The rules a proctored Q bank turns on one by one. The first seven are rule breaks (a warning, then a lock) and match
 * violationRules. block_copy and watermark only deter. Q banks start with every rule on. */
export const PROCTOR_RULES=['tab_hidden','focus_lost','fullscreen_exit','split_screen','second_screen','second_tab','left_page','block_copy','watermark'] as const;
export type ProctorRule=typeof PROCTOR_RULES[number];
/** The rules in their canonical order. Leaving them out means every rule. */
export function normalizeProctorRules(value:unknown):ProctorRule[]{
 if(value===undefined)return [...PROCTOR_RULES];
 demand(Array.isArray(value)&&value.every(r=>typeof r==='string'&&(PROCTOR_RULES as readonly string[]).includes(r)),`Proctoring rules must be some of: ${PROCTOR_RULES.join(', ')}.`);
 return PROCTOR_RULES.filter(r=>(value as string[]).includes(r));
}
/** Attempts started before rules could be chosen saved no list, and keep every rule. */
export type Proctoring={proctored:boolean;warningsAllowed:number;shuffleOptions:boolean;rules:ProctorRule[]};
/** Another tab may take over an attempt once its holder has not been heard from for this long (a crash, or a refresh whose release was lost). */
export const CLAIM_STALE_MS=30_000;
/** Coming back to an attempt after closing it for longer than this is a rule break. A quick refresh stays well under it. */
export const LEAVE_LIMIT_MS=60_000;
/** Rule breaks this close together are one incident. Switching tabs also leaves fullscreen and loses focus. */
export const INCIDENT_MS=5_000;
export const violationRules={
 tab_hidden:'Switched to another tab or minimized the browser',
 focus_lost:'Switched to another window or app',
 fullscreen_exit:'Left fullscreen',
 split_screen:'Used split screen or made the window smaller',
 second_screen:'Connected a second screen',
 second_tab:'Opened the assessment in another tab or on another device',
 left_page:'Closed the assessment and came back later',
} as const;
export type ViolationKind=keyof typeof violationRules;
/** The browser events that break a rule in a proctored attempt. */
export const violationForEvent:Record<string,ViolationKind>={visibility_hidden:'tab_hidden',focus_lost:'focus_lost',fullscreen_exit:'fullscreen_exit',split_screen:'split_screen',second_screen:'second_screen'};
/** What a rule break does: part of an earlier incident or while already locked, it is only recorded.
 * Otherwise it uses up a warning, or locks the account once the warnings are gone. */
export function violationOutcome(counted:number,warningsAllowed:number,{locked,sameIncident}:{locked:boolean;sameIncident:boolean}):'warning'|'locked'|'recorded'{
 if(locked||sameIncident)return 'recorded';
 return counted<warningsAllowed?'warning':'locked';
}
export function lockReason(kind:ViolationKind,assessment:string,detail=''){return `${violationRules[kind]}${detail?` (${detail})`:''} during "${assessment}".`;}
export function minutesAway(ms:number){const minutes=Math.round(ms/60000);return minutes<1?'under a minute':minutes===1?'about 1 minute':`about ${minutes} minutes`;}
/** Options such as "All of the above" or "Both A and B" depend on their position, so those questions keep their order. */
const POSITIONAL=/\b(all|none|both|neither) of (the )?(above|these|them)\b|^\s*(all|none|both|neither)\b|\b[A-D] (and|or|&) [A-D]\b|\boptions? [A-D]\b/i;
export function positionDependent(options:Option[]){return options.some(o=>POSITIONAL.test(o.text));}
export function shuffleAnswerOptions<T extends {options:Option[]}>(question:T):T{return positionDependent(question.options)?question:{...question,options:shuffle(question.options)};}
export function normalizeReason(value:unknown,label='a reason'){const text=String(value??'').trim().replace(/\s+/g,' ');demand(text.length>=3&&text.length<=300,`Enter ${label} of 3–300 characters.`);return text;}
