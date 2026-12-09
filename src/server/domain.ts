import {randomInt} from 'node:crypto';
export type Option={id:string;text:string};
export type Question={id:string;sourceId?:string;topic:string;text:string;options:Option[];correctOptionId:string;explanation:string};
export type Config={durationMinutes:number;questionCount:number;topicCounts:Record<string,number>};
export class AppError extends Error {constructor(message:string,public status=400){super(message);}}
export function demand(ok:unknown,message:string,status=400):asserts ok{if(!ok)throw new AppError(message,status);}
export function validateConfig(config:Config,available:Record<string,number>){
 demand(Number.isInteger(config.durationMinutes)&&config.durationMinutes>=1&&config.durationMinutes<=240,'Duration must be 1–240 whole minutes.');
 demand(Number.isInteger(config.questionCount)&&config.questionCount>=1&&config.questionCount<=500,'Choose 1–500 questions.');
 demand(config.topicCounts&&typeof config.topicCounts==='object'&&!Array.isArray(config.topicCounts),'Topic counts are required.');
 let total=0;
 for(const [topic,count] of Object.entries(config.topicCounts)){
  demand(Object.hasOwn(available,topic),`Unknown topic: ${topic}`);
  demand(Number.isInteger(count)&&count>=0,`Use a nonnegative whole count for ${topic}.`);
  demand(count<=available[topic],`Not enough questions in ${topic}: ${available[topic]} available.`);total+=count;
 }
 demand(total===config.questionCount,`Topic counts total ${total}; expected ${config.questionCount}.`);
}
export function shuffle<T>(items:T[]):T[]{const out=[...items];for(let i=out.length-1;i>0;i--){const j=randomInt(i+1);[out[i],out[j]]=[out[j],out[i]];}return out;}
export function selectQuestions(bank:Question[],config:Config){
 const available:Record<string,number>=Object.create(null);for(const q of bank)available[q.topic]=(available[q.topic]||0)+1;
 validateConfig(config,available);
 return shuffle(Object.entries(config.topicCounts).flatMap(([topic,count])=>shuffle(bank.filter(q=>q.topic===topic)).slice(0,count)));
}
export function publicQuestion(q:Question){return {id:q.id,topic:q.topic,text:q.text,options:q.options};}
export function grade(questions:Question[],answers:Record<string,string>){
 let correct=0,incorrect=0,unanswered=0;const topics:Record<string,{correct:number;total:number}>=Object.create(null);
 for(const q of questions){topics[q.topic]??={correct:0,total:0};topics[q.topic].total++;
  if(!answers[q.id])unanswered++;else if(answers[q.id]===q.correctOptionId){correct++;topics[q.topic].correct++;}else incorrect++;
 }
 return {correct,incorrect,unanswered,total:questions.length,percentage:Math.round(correct/questions.length*10000)/100,topics};
}
export function deadlineExpired(expiresAt:string|Date,now=new Date()){return now.getTime()>=new Date(expiresAt).getTime();}
export function normalizePhone(value:unknown){const phone=String(value??'').replace(/[\s().-]/g,'');demand(/^\+[1-9]\d{7,14}$/.test(phone),'Enter a phone number with country code, for example +15551234567.');return phone;}
