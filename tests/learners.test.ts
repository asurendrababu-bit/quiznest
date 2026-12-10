import {test} from 'node:test';import assert from 'node:assert/strict';import ExcelJS from 'exceljs';
// Learner upload, end to end through the API: preview, create with one temporary password, skip anyone already added.
const base=process.env.TEST_BASE_URL;const enabled=!!base;const origin=process.env.APP_ORIGIN||'http://localhost:8090';
type Session={cookie:string;csrf:string};
async function call(s:Session,url:string,method='GET',body?:unknown){
 const form=body instanceof FormData;
 const r=await fetch(`${base}/api${url}`,{method,headers:{Origin:origin,...(form||body===undefined?{}:{'Content-Type':'application/json'}),...(s.cookie?{Cookie:s.cookie}:{}),...(s.csrf?{'x-csrf-token':s.csrf}:{})},body:body===undefined?undefined:form?body:JSON.stringify(body)});
 if(r.headers.get('set-cookie'))s.cookie=r.headers.get('set-cookie')!.split(';')[0];return {status:r.status,data:await r.json()};
}
async function login(phone:string,password:string){const s={cookie:'',csrf:''};const r=await call(s,'/login','POST',{phone,password});assert.equal(r.status,200,JSON.stringify(r.data));s.csrf=r.data.csrf;return {s,user:r.data.user};}

test('API: administrators upload learners from an Excel list; new learners sign in with the temporary password',{skip:!enabled},async()=>{
 const {s:admin}=await login(process.env.ADMIN_PHONE!,process.env.ADMIN_PASSWORD!);const stamp=String(Date.now()).slice(-8),phone=(n:number)=>`66${stamp}${n}`;
 assert.equal((await call(admin,'/admin/students','POST',{name:'Existing Person',phone:phone(0),employeeId:`EX${stamp}`,designation:'Lead',password:'temp'})).status,201);
 const taken=await call(admin,'/admin/students','POST',{name:'Other Person',phone:phone(9),employeeId:`ex${stamp}`,password:'temp'});assert.equal(taken.status,409);assert.match(taken.data.error,/employee ID already exists/);
 // Shaped like an HR export: a title row, numeric phones, and S.no and Designation columns.
 const w=new ExcelJS.Workbook(),ws=w.addWorksheet('Sheet1');ws.addRow(['Exported data']);ws.addRow(['S.no','Emp ID','Full Name','Designation','Email','Phone']);
 ws.addRows([[1,`A${stamp}`,'Upload One','Software Trainee','one@example.com',Number(phone(1))],[2,`B${stamp}`,'Upload Two','','',Number(phone(2))],[3,`ex${stamp}`,'Existing By ID','','',Number(phone(3))],[4,'','Existing By Phone','','',phone(0)],[5,'','X','','',Number(phone(4))]]);
 const buffer=await w.xlsx.writeBuffer(),form=()=>{const f=new FormData();f.set('file',new Blob([new Uint8Array(buffer)]),'SoftwareTeam.xlsx');return f;};
 const preview=await call(admin,'/admin/students/import-preview','POST',form());assert.equal(preview.status,200,JSON.stringify(preview.data));
 assert.equal(preview.data.sheet,'Sheet1');
 assert.deepEqual(preview.data.rows.map((r:any)=>[r.row,r.name,r.status]),[[3,'Upload One','new'],[4,'Upload Two','new'],[5,'Existing By ID','exists'],[6,'Existing By Phone','exists'],[7,'X','problem']]);
 assert.match(preview.data.rows[2].note,/Existing Person has this employee ID/);assert.match(preview.data.rows[3].note,/Existing Person has this phone number/);assert.match(preview.data.rows[4].note,/name of 2–100/);
 const fresh=preview.data.rows.filter((r:any)=>r.status==='new').map(({name,phone,employeeId,designation,email}:any)=>({name,phone,employeeId,designation,email}));
 assert.equal((await call(admin,'/admin/students/import','POST',{password:'123',learners:fresh})).status,400);
 assert.equal((await call(admin,'/admin/students/import','POST',{password:'1234',learners:[]})).status,400);
 const created=await call(admin,'/admin/students/import','POST',{password:'1234',learners:fresh});assert.equal(created.status,201);assert.deepEqual(created.data,{created:2,skipped:[]});
 const again=await call(admin,'/admin/students/import','POST',{password:'1234',learners:[...fresh,{name:'Upload Three',phone:phone(5)},{name:'Upload Three Twin',phone:phone(5)}]});
 assert.equal(again.data.created,1);assert.deepEqual(again.data.skipped.map((x:any)=>x.name),['Upload One','Upload Two','Upload Three Twin']);
 const listed=(await call(admin,'/admin/students')).data.find((x:any)=>x.phone===phone(1));
 assert.deepEqual([listed.employee_id,listed.designation,listed.email],[`A${stamp}`,'Software Trainee','one@example.com']);
 const {s:learner,user}=await login(phone(1),'1234');assert.equal(user.mustChangePassword,true);
 assert.equal((await call(learner,'/admin/students/import-preview','POST',form())).status,403);
 const template=await fetch(`${base}/api/admin/students/template`,{headers:{Cookie:admin.cookie,Origin:origin}});assert.equal(template.status,200);assert.match(template.headers.get('content-disposition')!,/QuizNest learners\.xlsx/);
 const wrong=new FormData();wrong.set('file',new Blob(['name,phone']),'people.csv');assert.equal((await call(admin,'/admin/students/import-preview','POST',wrong)).status,400);
});
