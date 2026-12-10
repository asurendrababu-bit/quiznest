import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import ExcelJS from 'exceljs';
import {parseWorkbook,parseLearnerWorkbook} from '../src/server/importer.js';
function workbook(){const w=new ExcelJS.Workbook();w.addWorksheet('Question Bank').addRows([['Title'],[],['Question ID','Topic','Question','Option A','Option B','Option C','Option D'],[1,'Topic','Line 1\nLine 2','One','Two','Three','Four']]);w.addWorksheet('Instructor Key').addRows([['Explanation','Correct answer','Question ID'],['Why','B',1]]);return w;}
async function bytes(w:ExcelJS.Workbook){return Buffer.from(await w.xlsx.writeBuffer());}
test('reads all three existing 50-question workbooks and ignores other sheets',async()=>{for(const name of ['Docker','AWS','Playwright']){const qs=await parseWorkbook(fs.readFileSync(`data/banks/${name}_MCQ_Question_Bank.xlsx`));assert.equal(qs.length,50);assert.equal(new Set(qs.map(q=>q.sourceId)).size,50);assert.ok(qs.every(q=>q.topic&&q.explanation&&q.options.length===4));}});
test('matches keys by ID, detects headers after notes, maps reordered columns, preserves newlines',async()=>{const qs=await parseWorkbook(await bytes(workbook()));assert.equal(qs[0].correctOptionId,'B');assert.equal(qs[0].text,'Line 1\nLine 2');});
test('rejects missing topic and duplicate IDs',async()=>{let w=workbook();w.getWorksheet('Question Bank')!.getCell('B4').value='';await assert.rejects(parseWorkbook(await bytes(w)),/every required field/);w=workbook();w.getWorksheet('Question Bank')!.addRow([1,'Topic','Other','A','B','C','D']);await assert.rejects(parseWorkbook(await bytes(w)),/duplicate question ID/);});
test('rejects unmatched keys and invalid answers',async()=>{let w=workbook();w.getWorksheet('Instructor Key')!.getCell('C2').value=2;await assert.rejects(parseWorkbook(await bytes(w)),/no answer key/);w=workbook();w.getWorksheet('Instructor Key')!.getCell('B2').value='E';await assert.rejects(parseWorkbook(await bytes(w)),/must be A, B, C, or D/);});
test('rejects formulas instead of evaluating their cached results',async()=>{const w=workbook();w.getWorksheet('Question Bank')!.getCell('C4').value={formula:'1+1',result:'two'};await assert.rejects(parseWorkbook(await bytes(w)),/literal text/);});
// Learner lists, shaped like an HR export: a title row, then S.no, Emp ID, Full Name, Designation, Email, Phone, with phones as numbers.
function staff(rows:unknown[][]){const w=new ExcelJS.Workbook();const ws=w.addWorksheet('Sheet1');ws.addRow(['Exported data']);ws.mergeCells('A1:F1');ws.addRow(['S.no','Emp ID','Full Name','Designation','Email','Phone']);ws.addRows(rows);return w;}
test('reads a staff export: finds headers under a title row, reads numeric phones, keeps optional details',async()=>{
 const {sheet,rows}=await parseLearnerWorkbook(await bytes(staff([[1,'VAI0296','Vemuri Sai Manasa','Software Trainee','manasa@example.com',9292655555],[2,'VAI0292','Boyina Vamsi','Software Engineer','',9848567686],[],[3,'','Only Name','','','98480 22222']])));
 assert.equal(sheet,'Sheet1');assert.deepEqual(rows.map(r=>r.row),[3,4,6]);assert.ok(rows.every(r=>!r.problem));
 assert.deepEqual(rows[0].learner,{name:'Vemuri Sai Manasa',phone:'9292655555',employeeId:'VAI0296',designation:'Software Trainee',email:'manasa@example.com'});
 assert.equal(rows[2].learner?.phone,'9848022222');assert.equal(rows[2].learner?.employeeId,null);
});
test('marks bad rows and repeated phones or employee IDs instead of rejecting the file',async()=>{
 const {rows}=await parseLearnerWorkbook(await bytes(staff([[1,'E1','Asha Rao','','',9876543210],[2,'E2','B','','',9876543211],[3,'E3','Ravi Kumar','','',12],[4,'E4','Kiran','','nope',9876543212],[5,'E5','Asha Again','','','98765 43210'],[6,'e1','Same ID','','',9876543213]])));
 assert.deepEqual(rows.map(r=>[r.row,r.problem?.replace(/ of .*|: .*/,'')??null]),[[3,null],[4,'Enter a name'],[5,'Enter a phone number'],[6,'Enter a valid email address, or leave it empty.'],[7,'Same phone number as row 3.'],[8,'Same employee ID as row 3.']]);
 assert.ok(rows.slice(1).every(r=>r.learner===null),'a row with a problem is never added');
 assert.equal(rows[4].values.name,'Asha Again','the preview still shows what the row said');
});
test('matches loose column names on any worksheet, and explains a missing column or an empty list',async()=>{
 const w=new ExcelJS.Workbook();w.addWorksheet('Notes').addRow(['Read me']);w.addWorksheet('People').addRows([['name','Mobile No.','E-mail'],['Asha Rao','9876543210','a@example.com']]);
 const {sheet,rows}=await parseLearnerWorkbook(await bytes(w));assert.equal(sheet,'People');assert.equal(rows[0].learner?.email,'a@example.com');
 const noPhone=new ExcelJS.Workbook();noPhone.addWorksheet('S').addRows([['Full Name','Email'],['Asha','a@example.com']]);
 await assert.rejects(parseLearnerWorkbook(await bytes(noPhone)),/Full Name column and a Phone column/);
 await assert.rejects(parseLearnerWorkbook(await bytes(staff([]))),/"Sheet1" has no learners/);
});
test('a learner date cell is a problem, not a guess',async()=>{const {rows}=await parseLearnerWorkbook(await bytes(staff([[1,'E1','Asha Rao','',new Date('2024-01-01'),9876543210]])));assert.match(rows[0].problem!,/plain text for the email/);});
