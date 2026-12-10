import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import {unzipSync,strFromU8} from 'fflate';
import {writeWorkbook,writeLearnerTemplate,exportDisposition} from '../src/server/exporter.js';
import {parseWorkbook,parseLearnerWorkbook} from '../src/server/importer.js';
import type {Question} from '../src/server/domain.js';
const q=(sourceId:string,topic:string,text:string,options:string[],correctOptionId:string,explanation:string):Question=>({id:`id-${sourceId}`,sourceId,topic,text,options:'ABCD'.split('').map((id,i)=>({id,text:options[i]})),correctOptionId,explanation});
const strip=(qs:Question[])=>qs.map(({id:_id,...rest})=>rest);
test('exported workbook imports back with identical questions, IDs, answers, and explanations',async()=>{
 const questions=[
  q('1','Basics','What does this print?\n\n  console.log(typeof null);',['"null"','"object"','<undefined>','a & b'],'B','typeof null is "object" — a historic quirk.'),
  q('2','Unicode','Café, 日本語, and emoji 🚀?',['Oui','はい','🚀','=SUM(A1:A2)'],'D','Formulas are stored as literal text.'),
  q('M-10','Long','x'.repeat(30000),['A1','B1','C1','D1'],'A','Long text survives.'),
 ];
 const parsed=await parseWorkbook(Buffer.from(writeWorkbook(questions)));
 assert.deepEqual(strip(parsed),strip(questions));
});
test('writes literal strings only, freezes headers, and drops XML-invalid control characters',async()=>{
 const bytes=writeWorkbook([q('1','T','Bell\u0007 and\u0000 nul',['a','b','c','d'],'A','ok')]);
 const files=unzipSync(bytes);const sheet=strFromU8(files['xl/worksheets/sheet1.xml']);
 assert.doesNotMatch(sheet,/<f[\s>]/);assert.match(sheet,/state="frozen"/);
 const [parsed]=await parseWorkbook(Buffer.from(bytes));assert.equal(parsed.text,'Bell and nul');
});
test('an empty bank still produces a valid two-sheet template',()=>{const files=unzipSync(writeWorkbook([]));assert.match(strFromU8(files['xl/workbook.xml']),/Question Bank.*Instructor Key/);assert.match(strFromU8(files['xl/worksheets/sheet2.xml']),/Correct answer/);});
test('download filename is header-safe with a UTF-8 variant',()=>{const value=exportDisposition('Café "QA"; DROP');assert.doesNotMatch(value.split('filename*=')[0],/[^\x20-\x7e]|"QA"/);assert.match(value,/filename\*=UTF-8''Caf%C3%A9/);});
test('the supplied Docker bank survives an export and re-import unchanged',async()=>{const original=await parseWorkbook(fs.readFileSync('data/banks/Docker_MCQ_Question_Bank.xlsx'));assert.deepEqual(strip(await parseWorkbook(Buffer.from(writeWorkbook(original)))),strip(original));});
test('the learner template has the upload\'s headers, and the upload reads it',async()=>{const bytes=writeLearnerTemplate();assert.match(strFromU8(unzipSync(bytes)['xl/worksheets/sheet1.xml']),/Full Name.*Phone/);await assert.rejects(parseLearnerWorkbook(Buffer.from(bytes)),/"Learners" has no learners/);});
