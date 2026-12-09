import readExcelFile from 'read-excel-file/node';
import {unzipSync,strFromU8} from 'fflate';
import {randomUUID} from 'node:crypto';
import {AppError,demand,type Question} from './domain.js';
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
export async function parseWorkbook(bytes:Buffer):Promise<Question[]>{
 demand(bytes.length>0&&bytes.length<=5*1024*1024,'Upload an .xlsx workbook up to 5 MB.');
 let book:{sheet:string;data:unknown[][]}[];
 try{
  let expanded=0;
  const entries=unzipSync(bytes,{filter:file=>{expanded+=file.originalSize;demand(expanded<=30*1024*1024&&file.originalSize<=20*1024*1024,'Workbook expands beyond the 30 MB limit.');return file.name.endsWith('.xml');}});
  for(const [name,data] of Object.entries(entries)){
   const xml=strFromU8(data);demand(!xml.includes('<!DOCTYPE'),'Workbook XML must not contain document type declarations.');
   if(name.startsWith('xl/worksheets/'))demand(!/<(?:\w+:)?f(?:\s|>)/.test(xml),'Use literal text, not formulas, in uploaded workbooks.');
  }
  book=await readExcelFile(bytes,{worker:false}) as unknown as typeof book;
 }catch(e){if(e instanceof AppError)throw e;throw new AppError('Could not read this .xlsx workbook.');}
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
