import {zipSync,strToU8} from 'fflate';
import type {Question} from './domain.js';

// Writes a question bank in the exact workbook layout the importer reads (Question Bank + Instructor Key),
// so a downloaded bank can be edited in Excel and imported again. Cells are inline literal strings:
// nothing is ever written as a formula.
const NS='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG='http://schemas.openxmlformats.org/package/2006/relationships';
const XML='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

// XML 1.0 forbids most control characters and unpaired surrogates; drop them rather than emit a corrupt file.
const invalid=/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const escape=(s:string)=>s.replace(invalid,'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');

const HEADER_STYLE=2,BODY_STYLE=1;
function sheet(rows:string[][],widths:number[]){
 const cols=widths.map((w,i)=>`<col min="${i+1}" max="${i+1}" width="${w}" customWidth="1"/>`).join('');
 const body=rows.map((row,r)=>`<row r="${r+1}">${row.map((value,c)=>`<c r="${String.fromCharCode(65+c)}${r+1}" t="inlineStr" s="${r===0?HEADER_STYLE:BODY_STYLE}"><is><t xml:space="preserve">${escape(value)}</t></is></c>`).join('')}</row>`).join('');
 return `${XML}<worksheet xmlns="${NS}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${cols}</cols><sheetData>${body}</sheetData></worksheet>`;
}

const styles=`${XML}<styleSheet xmlns="${NS}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

type Sheet={name:string;rows:string[][];widths:number[]};
/** A workbook of literal-text sheets, each with a bold, frozen header row. */
function workbook(sheets:Sheet[]):Uint8Array{
 const n=sheets.map((_,i)=>i+1);
 return zipSync({
  '[Content_Types].xml':strToU8(`${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${n.map(i=>`<Override PartName="/xl/worksheets/sheet${i}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`),
  '_rels/.rels':strToU8(`${XML}<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
  'xl/workbook.xml':strToU8(`${XML}<workbook xmlns="${NS}" xmlns:r="${REL}"><sheets>${sheets.map((s,i)=>`<sheet name="${escape(s.name)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')}</sheets></workbook>`),
  'xl/_rels/workbook.xml.rels':strToU8(`${XML}<Relationships xmlns="${PKG}">${n.map(i=>`<Relationship Id="rId${i}" Type="${REL}/worksheet" Target="worksheets/sheet${i}.xml"/>`).join('')}<Relationship Id="rId${sheets.length+1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`),
  'xl/styles.xml':strToU8(styles),
  ...Object.fromEntries(sheets.map((s,i)=>[`xl/worksheets/sheet${i+1}.xml`,strToU8(sheet(s.rows,s.widths))])),
 });
}

export function writeWorkbook(questions:Question[]):Uint8Array{
 const option=(q:Question,id:string)=>q.options.find(o=>o.id===id)?.text??'';
 const bank=[['Question ID','Topic','Question','Option A','Option B','Option C','Option D'],...questions.map(q=>[q.sourceId??'',q.topic,q.text,option(q,'A'),option(q,'B'),option(q,'C'),option(q,'D')])];
 const key=[['Question ID','Correct answer','Explanation'],...questions.map(q=>[q.sourceId??'',q.correctOptionId,q.explanation])];
 return workbook([{name:'Question Bank',rows:bank,widths:[12,18,60,30,30,30,30]},{name:'Instructor Key',rows:key,widths:[12,16,70]}]);
}

/** An empty learner list in the layout the learner upload reads. Only Full Name and Phone are required. */
export function writeLearnerTemplate():Uint8Array{
 return workbook([{name:'Learners',rows:[['S.no','Emp ID','Full Name','Designation','Email','Phone']],widths:[8,14,30,28,34,18]}]);
}

/** A download filename from the subject name: ASCII fallback plus an RFC 5987 UTF-8 form. */
export function exportDisposition(subjectName:string){
 const base=`${subjectName} Question Bank.xlsx`;
 const ascii=base.replace(/[^A-Za-z0-9._ -]+/g,'_').replace(/\s+/g,'_');
 return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(base)}`;
}
