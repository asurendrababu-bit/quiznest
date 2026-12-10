import readExcelFile from 'read-excel-file/node';
import {unzipSync,strFromU8} from 'fflate';
import {randomUUID} from 'node:crypto';
import {AppError,demand,normalizeLearner,phoneDigits,type Question,type LearnerFields} from './domain.js';
const bankHeaders=['Question ID','Topic','Question','Option A','Option B','Option C','Option D'];
const keyHeaders=['Question ID','Correct answer','Explanation'];
function literal(v:unknown,row:number,column:number):string{
 if(v==null)return '';
 if(typeof v==='string'||typeof v==='number')return String(v).trim();
 throw new AppError(`Row ${row}, column ${column}: use literal text, not dates or errors.`);
}
function readSheet(book:{sheet:string;data:unknown[][]}[],name:string,headers:string[]){
 const sheet=book.find(s=>s.sheet===name)?.data;demand(sheet,`Missing worksheet: ${name}.`);
 demand(sheet.length<=10000,'A worksheet may contain at most 10,000 rows.');
 let headerRow=0;let columns:Record<string,number>={};
 for(let r=1;r<=Math.min(sheet.length,30);r++){
  const found:Record<string,number>={};(sheet[r-1]||[]).forEach((value,c)=>{if(typeof value==='string')found[value.trim().toLowerCase()]=c+1;});
  if(headers.every(h=>found[h.toLowerCase()])){headerRow=r;columns=found;break;}
 }
 demand(headerRow,`${name}: could not find headers: ${headers.join(', ')}.`);
 const rows:{row:number;values:Record<string,string>}[]=[];
 for(let r=headerRow+1;r<=sheet.length;r++){
  const values:Record<string,string>={};for(const h of headers){const c=columns[h.toLowerCase()];values[h]=literal(sheet[r-1]?.[c-1],r,c);}
  if(Object.values(values).every(x=>!x))continue;
  demand(Object.values(values).every(Boolean),`${name} row ${r}: every required field must have a value.`);
  demand(Object.values(values).every(x=>x.length<=30000),`${name} row ${r}: text exceeds 30,000 characters.`);
  rows.push({row:r,values});
 }
 return rows;
}
type Book={sheet:string;data:unknown[][]}[];
/** Reads every worksheet of an uploaded workbook, refusing oversized expansions, DTDs and formulas. */
async function readBook(bytes:Buffer):Promise<Book>{
 demand(bytes.length>0&&bytes.length<=5*1024*1024,'Upload an .xlsx workbook up to 5 MB.');
 try{
  let expanded=0;
  const entries=unzipSync(bytes,{filter:file=>{expanded+=file.originalSize;demand(expanded<=30*1024*1024&&file.originalSize<=20*1024*1024,'Workbook expands beyond the 30 MB limit.');return file.name.endsWith('.xml');}});
  for(const [name,data] of Object.entries(entries)){
   const xml=strFromU8(data);demand(!xml.includes('<!DOCTYPE'),'Workbook XML must not contain document type declarations.');
   if(name.startsWith('xl/worksheets/'))demand(!/<(?:\w+:)?f(?:\s|>)/.test(xml),'Use literal text, not formulas, in uploaded workbooks.');
  }
  return await readExcelFile(bytes,{worker:false}) as unknown as Book;
 }catch(e){if(e instanceof AppError)throw e;throw new AppError('Could not read this .xlsx workbook.');}
}
export async function parseWorkbook(bytes:Buffer):Promise<Question[]>{
 const book=await readBook(bytes);
 const bank=readSheet(book,'Question Bank',bankHeaders),keys=readSheet(book,'Instructor Key',keyHeaders);
 demand(bank.length>0&&bank.length<=5000,'Import between 1 and 5,000 questions.');
 const keyMap=new Map<string,Record<string,string>>();
 for(const {row,values:k} of keys){demand(!keyMap.has(k['Question ID']),`Instructor Key row ${row}: duplicate question ID ${k['Question ID']}.`);demand(/^[ABCD]$/.test(k['Correct answer']),`Instructor Key row ${row}: correct answer must be A, B, C, or D.`);keyMap.set(k['Question ID'],k);}
 const seen=new Set<string>();
 const questions=bank.map(({row,values:r})=>{
  const sourceId=r['Question ID'];demand(!seen.has(sourceId),`Question Bank row ${row}: duplicate question ID ${sourceId}.`);seen.add(sourceId);
  const k=keyMap.get(sourceId);demand(k,`Question Bank row ${row}: no answer key for question ${sourceId}.`);
  const options='ABCD'.split('').map(id=>({id,text:r[`Option ${id}`]}));
  demand(new Set(options.map(o=>o.text)).size===4,`Question Bank row ${row}: options must be distinct.`);
  return {id:randomUUID(),sourceId,topic:r.Topic,text:r.Question,options,correctOptionId:k['Correct answer'],explanation:k.Explanation};
 });
 demand(keys.length===questions.length,'Question Bank and Instructor Key must contain the same IDs.');return questions;
}

// Learner lists. Any worksheet with a name column and a phone column works, such as an HR export with a title row
// above the headers. Column names are matched loosely; other columns (S.no, department) are ignored.
export const MAX_LEARNER_ROWS=1000;
const learnerHeaders:Record<keyof LearnerFields,string[]>={
 name:['full name','name','learner name','employee name','student name'],
 phone:['phone','phone number','phone no','mobile','mobile number','mobile no','contact number'],
 employeeId:['emp id','employee id','emp no','employee no','emp code','employee code'],
 designation:['designation','job title','title','role','position'],
 email:['email','email id','e mail','email address','mail'],
};
const headerKey=(v:unknown)=>typeof v==='string'?v.trim().toLowerCase().replace(/[._-]+/g,' ').replace(/\s+/g,' ').trim():'';
export type LearnerRow={row:number;learner:LearnerFields|null;values:Record<keyof LearnerFields,string>;problem:string|null};
/** One entry per non-empty row. Rows with a problem, or repeating an earlier row's phone or employee ID, carry it in `problem`. */
export async function parseLearnerWorkbook(bytes:Buffer):Promise<{sheet:string;rows:LearnerRow[]}>{
 const book=await readBook(bytes);
 for(const {sheet,data} of book){
  for(let r=1;r<=Math.min(data.length,30);r++){
   const columns:Partial<Record<keyof LearnerFields,number>>={};
   (data[r-1]||[]).forEach((value,c)=>{const key=headerKey(value);for(const [field,names] of Object.entries(learnerHeaders) as [keyof LearnerFields,string[]][])if(columns[field]===undefined&&names.includes(key))columns[field]=c;});
   if(columns.name===undefined||columns.phone===undefined)continue;
   const rows:LearnerRow[]=[],phones=new Map<string,number>(),ids=new Map<string,number>();
   for(let i=r;i<data.length;i++){
    const cells=data[i]||[],values={} as Record<keyof LearnerFields,string>;let problem:string|null=null;
    for(const field of Object.keys(learnerHeaders) as (keyof LearnerFields)[]){
     const v=columns[field]===undefined?null:cells[columns[field]!];
     if(v==null)values[field]='';
     else if(typeof v==='string'||typeof v==='number')values[field]=String(v).trim();
     else{values[field]='';problem??=`Use plain text for the ${field==='employeeId'?'employee ID':field}, not a date or formula result.`;}
    }
    if(Object.values(values).every(x=>!x))continue;
    demand(rows.length<MAX_LEARNER_ROWS,`Upload at most ${MAX_LEARNER_ROWS} learners at a time.`);
    let learner:LearnerFields|null=null;
    if(!problem){try{learner=normalizeLearner(values);}catch(e){if(!(e instanceof AppError))throw e;problem=e.message;}}
    if(learner){
     const digits=phoneDigits(learner.phone),id=learner.employeeId?.toLowerCase();
     if(phones.has(digits))problem=`Same phone number as row ${phones.get(digits)}.`;
     else if(id&&ids.has(id))problem=`Same employee ID as row ${ids.get(id)}.`;
     else{phones.set(digits,i+1);if(id)ids.set(id,i+1);}
    }
    rows.push({row:i+1,learner:problem?null:learner,values,problem});
   }
   demand(rows.length>0,`"${sheet}" has no learners under its headers.`);
   return {sheet,rows};
  }
 }
 throw new AppError('Could not find a Full Name column and a Phone column in the first 30 rows of any worksheet.');
}
