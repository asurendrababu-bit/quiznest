import express from 'express';
import helmet from 'helmet';
import {rateLimit} from 'express-rate-limit';
import multer from 'multer';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {pool,transaction} from './db.js';
import {AppError,demand,normalizePhone,publicQuestion,grade,deadlineExpired,phoneDigits,normalizeQbank,selectQbankQuestions,checkTopicCounts,qbankAttemptLength,topicKey,normalizeQuestion,nextSourceId,compareSourceIds,MAX_QUESTIONS_PER_SUBJECT,type Question,type QbankFields} from './domain.js';
import {hashPassword,verifyPassword,sessionHash,secret} from './security.js';
import {parseWorkbook} from './importer.js';
import {writeWorkbook,exportDisposition} from './exporter.js';
import {validateMonitorEvents} from './monitoring.js';
import type {PoolClient} from 'pg';
for(const key of ['SESSION_SECRET','DB_PASSWORD','ADMIN_PHONE','ADMIN_PASSWORD'])if(!process.env[key])throw Error(`Missing environment variable: ${key}`);
if(process.env.SESSION_SECRET!.length<32)throw Error('SESSION_SECRET must be at least 32 characters.');
if(!['disable','verify-full'].includes(process.env.DB_SSL_MODE||'disable'))throw Error('DB_SSL_MODE must be disable or verify-full.');
const origin=process.env.APP_ORIGIN||'http://localhost:8090';
const cookieSecure=process.env.SESSION_COOKIE_SECURE==='true';
const app=express();app.disable('x-powered-by');app.set('trust proxy',Number(process.env.TRUST_PROXY||0));
app.use(helmet({contentSecurityPolicy:{directives:{'upgrade-insecure-requests':null}},strictTransportSecurity:cookieSecure?undefined:false}));
app.use('/api',(_req,res,next)=>{res.set('Cache-Control','no-store');next();});
app.use(express.json({limit:'512kb'}));
app.use((req,res,next)=>{if(!['GET','HEAD','OPTIONS'].includes(req.method)){
 if(req.headers.origin&&req.headers.origin!==origin)return res.status(403).json({error:'Request origin not allowed.'});
 if(!req.is('application/json')&&!req.is('multipart/form-data'))return res.status(415).json({error:'JSON or an Excel file is required.'});
}next();});
app.get('/health',async(_req,res)=>{await pool.query('SELECT 1');res.json({status:'ok'});});
function info(component:string){return JSON.parse(fs.readFileSync(path.resolve('metadata',`${component}.json`),'utf8'));}
app.get(['/info','/api/info'],(_req,res)=>res.json(info('api')));
app.get('/ui-info',(_req,res)=>res.json(info('ui')));
const authLimiter=rateLimit({windowMs:15*60*1000,limit:30,skipSuccessfulRequests:true,standardHeaders:'draft-7',legacyHeaders:false,message:{error:'Too many sign-in attempts. Try again later.'}});
function userDTO(u:any){return {id:u.id,name:u.name,phone:u.phone,role:u.role,mustChangePassword:u.must_change_password};}
const cookie=(token:string)=>`qn_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Number(process.env.SESSION_TTL_HOURS||12)*3600}${cookieSecure?'; Secure':''}`;
app.post('/api/login',authLimiter,async(req,res)=>{
 const digits=phoneDigits(normalizePhone(req.body.phone));const {rows:[user]}=await pool.query("SELECT * FROM accounts WHERE regexp_replace(phone,'[^0-9]','','g')=$1 AND active=true",[digits]);
 const valid=await verifyPassword(req.body.password,user?.password_hash||dummyHash);
 demand(user&&valid,'Phone number or password is incorrect.',401);
 const token=secret(),csrf=secret();await pool.query("INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at) VALUES($1,$2,$3,now()+($4 * interval '1 hour'))",[sessionHash(token),user.id,csrf,Number(process.env.SESSION_TTL_HOURS||12)]);
 res.setHeader('Set-Cookie',cookie(token));res.json({user:userDTO(user),csrf});
});
app.use('/api',async(req,res,next)=>{
 const token=req.headers.cookie?.split(';').map(x=>x.trim()).find(x=>x.startsWith('qn_session='))?.slice(11);
 if(!token)return res.status(401).json({error:'Please sign in.'});
 const {rows:[session]}=await pool.query('SELECT a.*,s.csrf_token,s.token_hash FROM sessions s JOIN accounts a ON a.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>now() AND a.active=true',[sessionHash(token)]);
 if(!session)return res.status(401).json({error:'Your session expired. Please sign in.'});
 res.locals.account=session;
 if(req.method!=='GET'&&req.headers['x-csrf-token']!==session.csrf_token)return res.status(403).json({error:'Session verification failed. Refresh and try again.'});
 if(session.must_change_password&&!['/me','/password','/logout'].includes(req.path))return res.status(403).json({error:'Change your temporary password first.'});
 next();
});
app.get('/api/me',(_req,res)=>res.json({user:userDTO(res.locals.account),csrf:res.locals.account.csrf_token}));
app.post('/api/logout',async(_req,res)=>{await pool.query('DELETE FROM sessions WHERE token_hash=$1',[res.locals.account.token_hash]);res.setHeader('Set-Cookie','qn_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');res.json({ok:true});});
app.post('/api/password',async(req,res)=>{
 demand(await verifyPassword(req.body.currentPassword,res.locals.account.password_hash),'Current password is incorrect.');
 const hash=await hashPassword(req.body.password);await transaction(async c=>{await c.query('UPDATE accounts SET password_hash=$1,must_change_password=false WHERE id=$2',[hash,res.locals.account.id]);await c.query('DELETE FROM sessions WHERE user_id=$1 AND token_hash<>$2',[res.locals.account.id,res.locals.account.token_hash]);});res.json({ok:true});
});
app.use('/api/admin',(_req,res,next)=>{if(res.locals.account.role!=='admin')return res.status(403).json({error:'Administrator access required.'});next();});
const preparedBanks=[
 {id:'docker',name:'Docker',file:'Docker_MCQ_Question_Bank.xlsx'},
 {id:'aws',name:'AWS',file:'AWS_MCQ_Question_Bank.xlsx'},
 {id:'playwright',name:'Playwright',file:'Playwright_MCQ_Question_Bank.xlsx'}
];
app.get('/api/admin/banks',(_req,res)=>res.json(preparedBanks.map(({file,...b})=>b)));
app.post('/api/admin/subjects/:id/prepared-preview',async(req,res)=>{
 const b=preparedBanks.find(b=>b.id===req.body.bank);demand(b,'Prepared bank not found.',404);
 const {rows:[s]}=await pool.query('SELECT * FROM subjects WHERE id=$1',[req.params.id]);demand(s,'Subject not found.',404);
 const parsed=await parseWorkbook(fs.readFileSync(path.resolve('data/banks',b.file)));const id=randomUUID();
 await pool.query("INSERT INTO import_previews(id,subject_id,user_id,subject_revision,questions,expires_at) VALUES($1,$2,$3,$4,$5,now()+interval '20 minutes')",[id,s.id,res.locals.account.id,s.revision,JSON.stringify(parsed)]);
 res.json({id,subject:s.name,count:parsed.length,qbankUsage:(await pool.query('SELECT count(DISTINCT qq.qbank_id)::integer n FROM qbank_questions qq JOIN questions q ON q.id=qq.question_id WHERE q.subject_id=$1',[s.id])).rows[0].n,existingCount:(await pool.query('SELECT count(*)::integer n FROM questions WHERE subject_id=$1',[s.id])).rows[0].n,topics:countTopics(parsed),sample:parsed.slice(0,3).map(publicQuestion)});
});
app.get('/api/admin/students',async(_req,res)=>{const {rows}=await pool.query("SELECT id,name,phone,active,created_at FROM accounts WHERE role='student' ORDER BY created_at DESC");res.json(rows);});
app.post('/api/admin/students',async(req,res)=>{const name=String(req.body.name||'').trim(),phone=normalizePhone(req.body.phone);demand(name.length>=2&&name.length<=100,'Enter a name of 2–100 characters.');const hash=await hashPassword(req.body.password);const {rows:[u]}=await pool.query("INSERT INTO accounts(id,name,phone,password_hash,role) VALUES($1,$2,$3,$4,'student') RETURNING id,name,phone,active",[randomUUID(),name,phone,hash]);res.status(201).json(u);});
app.post('/api/admin/students/:id/reset-password',async(req,res)=>{const hash=await hashPassword(req.body.password);await transaction(async c=>{const r=await c.query("UPDATE accounts SET password_hash=$1,must_change_password=true WHERE id=$2 AND role='student' RETURNING id",[hash,req.params.id]);demand(r.rowCount,'Student not found.',404);await c.query('DELETE FROM sessions WHERE user_id=$1',[req.params.id]);});res.json({ok:true});});
app.post('/api/admin/students/:id/status',async(req,res)=>{demand(typeof req.body.active==='boolean','Active must be true or false.');const r=await pool.query("UPDATE accounts SET active=$1 WHERE id=$2 AND role='student'",[req.body.active,req.params.id]);demand(r.rowCount,'Student not found.',404);res.json({ok:true});});
app.post('/api/admin/retakes',async(req,res)=>{await transaction(async c=>{
 const {rows:[u]}=await c.query("SELECT id FROM accounts WHERE id=$1 AND role='student'",[req.body.studentId]);demand(u,'Learner not found.',404);
 const {rows:[b]}=await c.query('SELECT b.id FROM qbanks b WHERE b.id=$1 AND (b.everyone OR EXISTS(SELECT 1 FROM qbank_assignments a WHERE a.qbank_id=b.id AND a.user_id=$2))',[req.body.qbankId,u.id]);demand(b,'That learner cannot take this Q bank. Assign them to it first.',404);
 await c.query('INSERT INTO qbank_retakes(qbank_id,user_id,additional) VALUES($1,$2,1) ON CONFLICT(qbank_id,user_id) DO UPDATE SET additional=qbank_retakes.additional+1',[b.id,u.id]);
});res.json({ok:true});});
app.get('/api/admin/subjects',async(_req,res)=>res.json(await subjects()));
async function subjects(){const {rows}=await pool.query(`SELECT s.*,COALESCE((SELECT jsonb_object_agg(t.topic,t.n) FROM (SELECT topic,count(*)::integer n FROM questions WHERE subject_id=s.id GROUP BY topic) t),'{}'::jsonb) AS topic_available,(SELECT count(*)::integer FROM questions WHERE subject_id=s.id) AS bank_count,
 COALESCE((SELECT array_agg(DISTINCT b.name ORDER BY b.name) FROM qbanks b JOIN qbank_questions qq ON qq.qbank_id=b.id JOIN questions q ON q.id=qq.question_id WHERE q.subject_id=s.id),'{}') AS qbank_names FROM subjects s ORDER BY s.created_at`);return rows;}
app.post('/api/admin/subjects',async(req,res)=>{const name=String(req.body.name||'').trim();demand(name.length>=2&&name.length<=100,'Subject name must be 2–100 characters.');const {rows:[s]}=await pool.query('INSERT INTO subjects(id,name,description) VALUES($1,$2,$3) RETURNING *',[randomUUID(),name,String(req.body.description||'').slice(0,500)]);res.status(201).json(s);});
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:5*1024*1024,files:1,fields:2},fileFilter:(_req,file,cb)=>cb(null,file.originalname.toLowerCase().endsWith('.xlsx'))});
app.post('/api/admin/subjects/:id/import-preview',upload.single('file'),async(req,res)=>{
 demand(req.file,'Select an .xlsx file up to 5 MB.');const {rows:[s]}=await pool.query('SELECT * FROM subjects WHERE id=$1',[req.params.id]);demand(s,'Subject not found.',404);
 const parsed=await parseWorkbook(req.file.buffer);const id=randomUUID();await pool.query("INSERT INTO import_previews(id,subject_id,user_id,subject_revision,questions,expires_at) VALUES($1,$2,$3,$4,$5,now()+interval '20 minutes')",[id,s.id,res.locals.account.id,s.revision,JSON.stringify(parsed)]);
 res.json({id,subject:s.name,count:parsed.length,qbankUsage:(await pool.query('SELECT count(DISTINCT qq.qbank_id)::integer n FROM qbank_questions qq JOIN questions q ON q.id=qq.question_id WHERE q.subject_id=$1',[s.id])).rows[0].n,existingCount:(await pool.query('SELECT count(*)::integer n FROM questions WHERE subject_id=$1',[s.id])).rows[0].n,topics:countTopics(parsed),sample:parsed.slice(0,3).map(publicQuestion)});
});
function countTopics(qs:Question[]){const out:Record<string,number>=Object.create(null);for(const q of qs)out[q.topic]=(out[q.topic]||0)+1;return out;}
app.post('/api/admin/imports/:id/confirm',async(req,res)=>{await transaction(async c=>{
 const {rows:[p]}=await c.query('SELECT * FROM import_previews WHERE id=$1 AND user_id=$2 AND expires_at>now() FOR UPDATE',[req.params.id,res.locals.account.id]);demand(p,'Preview expired or already imported. Upload the file again.',409);
 const {rows:[s]}=await c.query('SELECT * FROM subjects WHERE id=$1 FOR UPDATE',[p.subject_id]);demand(s.revision===p.subject_revision,'The subject changed. Upload again to review the latest bank.',409);
 const {rows:[count]}=await c.query('SELECT count(*)::integer n FROM questions WHERE subject_id=$1',[s.id]);demand(count.n===0||req.body.replace===true,'Confirm replacing the existing question bank.');
 await c.query('DELETE FROM questions WHERE subject_id=$1',[s.id]);for(const q of p.questions as Question[])await c.query('INSERT INTO questions(id,subject_id,source_id,topic,text,options,correct_option,explanation) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[q.id,s.id,q.sourceId,q.topic,q.text,JSON.stringify(q.options),q.correctOptionId,q.explanation]);
 await c.query('UPDATE subjects SET revision=revision+1 WHERE id=$1',[s.id]);await c.query('DELETE FROM import_previews WHERE id=$1',[p.id]);
});res.json({ok:true});});
// Manual question bank editing. Each change locks the subject row (as import does) and bumps the revision,
// so any pending import preview must be redone.
// Attempts keep their own question snapshots, so edits never alter past or in-progress assessments.
const questionColumns='id,source_id AS "sourceId",topic,text,options,correct_option AS "correctOptionId",explanation';
async function lockSubject(c:PoolClient,id:string){const {rows:[s]}=await c.query('SELECT * FROM subjects WHERE id=$1 FOR UPDATE',[id]);demand(s,'Subject not found.',404);return s;}
async function afterBankChange(c:PoolClient,s:any){await c.query('UPDATE subjects SET revision=revision+1 WHERE id=$1',[s.id]);}
async function demandFreeSourceId(c:PoolClient,subjectId:string,sourceId:string,exceptId:string|null){const {rows:[taken]}=await c.query('SELECT 1 FROM questions WHERE subject_id=$1 AND source_id=$2 AND ($3::uuid IS NULL OR id<>$3::uuid)',[subjectId,sourceId,exceptId]);demand(!taken,`Question ID ${sourceId} is already used in this subject.`,409);}
async function subjectQuestions(subjectId:string){const {rows}=await pool.query(`SELECT ${questionColumns} FROM questions WHERE subject_id=$1`,[subjectId]);return (rows as Question[]).sort((a,b)=>compareSourceIds(a.sourceId!,b.sourceId!));}
app.get('/api/admin/subjects/:id/questions',async(req,res)=>{const {rows:[s]}=await pool.query('SELECT id FROM subjects WHERE id=$1',[req.params.id]);demand(s,'Subject not found.',404);res.json(await subjectQuestions(s.id));});
app.post('/api/admin/subjects/:id/questions',async(req,res)=>{const q=normalizeQuestion(req.body);const created=await transaction(async c=>{
 const s=await lockSubject(c,req.params.id);const {rows:ids}=await c.query('SELECT source_id FROM questions WHERE subject_id=$1',[s.id]);
 demand(ids.length<MAX_QUESTIONS_PER_SUBJECT,`A subject can hold at most ${MAX_QUESTIONS_PER_SUBJECT.toLocaleString('en')} questions.`);
 const sourceId=q.sourceId||nextSourceId(ids.map(r=>r.source_id));await demandFreeSourceId(c,s.id,sourceId,null);
 const {rows:[row]}=await c.query(`INSERT INTO questions(id,subject_id,source_id,topic,text,options,correct_option,explanation) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING ${questionColumns}`,[randomUUID(),s.id,sourceId,q.topic,q.text,JSON.stringify(q.options),q.correctOptionId,q.explanation]);
 await afterBankChange(c,s);return row;
});res.status(201).json(created);});
app.put('/api/admin/questions/:id',async(req,res)=>{const q=normalizeQuestion(req.body);const updated=await transaction(async c=>{
 const {rows:[current]}=await c.query('SELECT subject_id,source_id FROM questions WHERE id=$1',[req.params.id]);demand(current,'Question not found.',404);
 const s=await lockSubject(c,current.subject_id);const sourceId=q.sourceId||current.source_id;await demandFreeSourceId(c,s.id,sourceId,req.params.id);
 const {rows:[row]}=await c.query(`UPDATE questions SET source_id=$1,topic=$2,text=$3,options=$4,correct_option=$5,explanation=$6 WHERE id=$7 AND subject_id=$8 RETURNING ${questionColumns}`,[sourceId,q.topic,q.text,JSON.stringify(q.options),q.correctOptionId,q.explanation,req.params.id,s.id]);
 demand(row,'Question not found.',404);await afterBankChange(c,s);return row;
});res.json(updated);});
app.delete('/api/admin/questions/:id',async(req,res)=>{await transaction(async c=>{
 const {rows:[current]}=await c.query('SELECT subject_id FROM questions WHERE id=$1',[req.params.id]);demand(current,'Question not found.',404);
 const s=await lockSubject(c,current.subject_id);const removed=await c.query('DELETE FROM questions WHERE id=$1 AND subject_id=$2',[req.params.id,s.id]);
 demand(removed.rowCount,'Question not found.',404);await afterBankChange(c,s);
});res.json({ok:true});});
app.get('/api/admin/subjects/:id/export',async(req,res)=>{const {rows:[s]}=await pool.query('SELECT id,name FROM subjects WHERE id=$1',[req.params.id]);demand(s,'Subject not found.',404);
 const bytes=writeWorkbook(await subjectQuestions(s.id));
 res.set({'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':exportDisposition(s.name),'Content-Length':String(bytes.length)}).send(Buffer.from(bytes));
});
// Q banks are the assessments. Admins pick questions from any subjects, set the rules, and choose who may take them:
// every learner, or only those assigned.
app.get('/api/admin/questions',async(_req,res)=>{const {rows}=await pool.query('SELECT q.id,q.subject_id AS "subjectId",s.name AS "subjectName",q.source_id AS "sourceId",q.topic,q.text FROM questions q JOIN subjects s ON s.id=q.subject_id');res.json(rows.sort((a,b)=>a.subjectName.localeCompare(b.subjectName)||compareSourceIds(a.sourceId,b.sourceId)));});
// Questions left in a Q bank's pool, counted per topic key, so attempt lengths reflect deletions since it was saved.
const topicPool=`COALESCE((SELECT jsonb_object_agg(t.key,t.n) FROM (SELECT q.subject_id::text||':'||q.topic AS key,count(*)::integer n FROM qbank_questions qq JOIN questions q ON q.id=qq.question_id WHERE qq.qbank_id=b.id GROUP BY 1) t),'{}'::jsonb)`;
app.get('/api/admin/qbanks',async(_req,res)=>{const {rows}=await pool.query(`SELECT b.*,${topicPool} AS topic_pool,
 COALESCE((SELECT array_agg(question_id) FROM qbank_questions WHERE qbank_id=b.id),'{}') AS question_ids,
 COALESCE((SELECT array_agg(user_id) FROM qbank_assignments WHERE qbank_id=b.id),'{}') AS user_ids,
 COALESCE((SELECT jsonb_object_agg(t.name,t.n) FROM (SELECT s.name,count(*)::integer n FROM qbank_questions qq JOIN questions q ON q.id=qq.question_id JOIN subjects s ON s.id=q.subject_id WHERE qq.qbank_id=b.id GROUP BY s.name) t),'{}'::jsonb) AS subject_counts,
 (SELECT count(*)::integer FROM attempts WHERE qbank_id=b.id) AS attempt_count FROM qbanks b ORDER BY b.created_at DESC`);
 res.json(rows.map(({topic_pool,...b})=>({...b,attempt_length:qbankAttemptLength(topic_pool,b.question_count,b.topic_counts)})));});
async function saveQbankMembers(c:PoolClient,id:string,q:QbankFields){
 const {rows:found}=await c.query('SELECT q.subject_id,q.topic,s.name,count(*)::integer n FROM questions q JOIN subjects s ON s.id=q.subject_id WHERE q.id=ANY($1::uuid[]) GROUP BY q.subject_id,q.topic,s.name',[q.questionIds]);
 demand(found.reduce((n,r)=>n+r.n,0)===q.questionIds.length,'Some selected questions no longer exist. Reload and choose again.',409);
 const subjectNames=new Map(found.map(r=>[r.subject_id,r.name]));
 checkTopicCounts(q.topicCounts,Object.fromEntries(found.map(r=>[topicKey(r.subject_id,r.topic),r.n])),key=>{const name=subjectNames.get(key.slice(0,36));return name?`${name} · ${key.slice(37)}`:key.slice(37);});
 const {rows:[learners]}=await c.query("SELECT count(*)::integer n FROM accounts WHERE id=ANY($1::uuid[]) AND role='student'",[q.userIds]);demand(learners.n===q.userIds.length,'Assign Q banks to learners only. Reload and choose again.',409);
 // Diff rather than replace, so learners who stay assigned keep their original assignment date.
 await c.query('DELETE FROM qbank_questions WHERE qbank_id=$1 AND NOT (question_id=ANY($2::uuid[]))',[id,q.questionIds]);
 await c.query('INSERT INTO qbank_questions(qbank_id,question_id) SELECT $1,unnest($2::uuid[]) ON CONFLICT DO NOTHING',[id,q.questionIds]);
 await c.query('DELETE FROM qbank_assignments WHERE qbank_id=$1 AND NOT (user_id=ANY($2::uuid[]))',[id,q.userIds]);
 await c.query('INSERT INTO qbank_assignments(qbank_id,user_id) SELECT $1,unnest($2::uuid[]) ON CONFLICT DO NOTHING',[id,q.userIds]);
}
async function demandFreeQbankName(c:PoolClient,name:string,exceptId:string|null){const {rows:[taken]}=await c.query('SELECT 1 FROM qbanks WHERE lower(name)=lower($1) AND ($2::uuid IS NULL OR id<>$2::uuid)',[name,exceptId]);demand(!taken,`A Q bank named "${name}" already exists.`,409);}
app.post('/api/admin/qbanks',async(req,res)=>{const q=normalizeQbank(req.body);const id=randomUUID();await transaction(async c=>{
 await c.query("SELECT pg_advisory_xact_lock(hashtext('quiznest-qbank-names'))");await demandFreeQbankName(c,q.name,null);
 await c.query('INSERT INTO qbanks(id,name,description,duration_minutes,question_count,topic_counts,available,everyone) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[id,q.name,q.description,q.durationMinutes,q.questionCount,JSON.stringify(q.topicCounts),q.available,q.everyone]);await saveQbankMembers(c,id,q);
});res.status(201).json({id});});
app.put('/api/admin/qbanks/:id',async(req,res)=>{const q=normalizeQbank(req.body);await transaction(async c=>{
 const {rows:[b]}=await c.query('SELECT id FROM qbanks WHERE id=$1 FOR UPDATE',[req.params.id]);demand(b,'Q bank not found.',404);
 await c.query("SELECT pg_advisory_xact_lock(hashtext('quiznest-qbank-names'))");await demandFreeQbankName(c,q.name,b.id);
 await c.query('UPDATE qbanks SET name=$1,description=$2,duration_minutes=$3,question_count=$4,topic_counts=$5,available=$6,everyone=$7 WHERE id=$8',[q.name,q.description,q.durationMinutes,q.questionCount,JSON.stringify(q.topicCounts),q.available,q.everyone,b.id]);await saveQbankMembers(c,b.id,q);
});res.json({ok:true});});
// Opening or closing keeps every other setting, even ones the current questions no longer satisfy.
app.post('/api/admin/qbanks/:id/status',async(req,res)=>{demand(typeof req.body.available==='boolean','Choose whether the Q bank is open.');const r=await pool.query('UPDATE qbanks SET available=$1 WHERE id=$2',[req.body.available,req.params.id]);demand(r.rowCount,'Q bank not found.',404);res.json({ok:true});});
app.delete('/api/admin/qbanks/:id',async(req,res)=>{await transaction(async c=>{
 const {rows:[b]}=await c.query('SELECT id FROM qbanks WHERE id=$1 FOR UPDATE',[req.params.id]);demand(b,'Q bank not found.',404);
 const {rows:[used]}=await c.query('SELECT 1 FROM attempts WHERE qbank_id=$1 LIMIT 1',[b.id]);demand(!used,'Learners have already taken this Q bank, so its results are kept. Close it instead: untick "Open to learners".',409);
 await c.query('DELETE FROM qbanks WHERE id=$1',[b.id]);
});res.json({ok:true});});
// Learners see the open Q banks they may take, with the length an attempt will actually have.
const accessible="(b.everyone OR EXISTS(SELECT 1 FROM qbank_assignments a WHERE a.qbank_id=b.id AND a.user_id=$1))";
app.get('/api/qbanks',async(_req,res)=>{await expireAll();const me=res.locals.account.id;
 const {rows}=await pool.query(`SELECT b.id,b.name,b.description,b.duration_minutes,b.question_count,b.topic_counts,COALESCE(r.additional,0) AS additional,
  ${topicPool} AS pool
  FROM qbanks b LEFT JOIN qbank_retakes r ON r.qbank_id=b.id AND r.user_id=$1 WHERE b.available AND ${accessible} ORDER BY b.created_at`,[me]);
 const {rows:attempts}=await pool.query('SELECT id,qbank_id,status,result,started_at,submitted_at FROM attempts WHERE user_id=$1 ORDER BY started_at DESC',[me]);
 res.json(rows.map(b=>({id:b.id,name:b.name,description:b.description,duration_minutes:b.duration_minutes,question_count:qbankAttemptLength(b.pool,b.question_count,b.topic_counts),attempts:attempts.filter(a=>a.qbank_id===b.id),allowedAttempts:1+b.additional})));
});
// A learner's own history, including attempts at Q banks that have since closed.
app.get('/api/attempts',async(_req,res)=>{await expireAll();const {rows}=await pool.query('SELECT id,qbank_id,subject_name,status,result,started_at,submitted_at FROM attempts WHERE user_id=$1 ORDER BY started_at DESC',[res.locals.account.id]);res.json(rows);});
app.post('/api/qbanks/:id/start',async(req,res)=>{
 demand(res.locals.account.role==='student','Use a student account to take assessments.',403);const me=res.locals.account.id;
 const result=await transaction(async c=>{
  await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${me}:qbank:${req.params.id}`]);
  const {rows:previous}=await c.query('SELECT * FROM attempts WHERE user_id=$1 AND qbank_id=$2 ORDER BY started_at DESC FOR UPDATE',[me,req.params.id]);
  for(const a of previous)await finalizeIfExpired(c,a);
  const active=previous.find(a=>a.status==='in_progress');if(active)return active;
  const {rows:[b]}=await c.query(`SELECT b.*,COALESCE(r.additional,0) AS additional FROM qbanks b LEFT JOIN qbank_retakes r ON r.qbank_id=b.id AND r.user_id=$1 WHERE b.id=$2 AND ${accessible} FOR SHARE OF b`,[me,req.params.id]);
  demand(b?.available,'This Q bank is not available to you.',404);
  demand(previous.length<1+b.additional,'You have completed your allowed attempts. Contact your administrator for a retake.',409);
  const {rows:candidates}=await c.query('SELECT q.id,q.source_id AS "sourceId",q.topic,q.text,q.options,q.correct_option AS "correctOptionId",q.explanation,q.subject_id AS "subjectId",s.name AS "subjectName" FROM qbank_questions qq JOIN questions q ON q.id=qq.question_id JOIN subjects s ON s.id=q.subject_id WHERE qq.qbank_id=$1',[b.id]);
  const qs=selectQbankQuestions(candidates,b.question_count,b.topic_counts);const config={durationMinutes:b.duration_minutes,questionCount:qs.length,topicCounts:b.topic_counts,qbankId:b.id};
  const {rows:[a]}=await c.query("INSERT INTO attempts(id,user_id,qbank_id,subject_name,questions,config,started_at,expires_at) VALUES($1,$2,$3,$4,$5,$6,clock_timestamp(),clock_timestamp()+($7 * interval '1 minute')) RETURNING *",[randomUUID(),me,b.id,b.name,JSON.stringify(qs),JSON.stringify(config),b.duration_minutes]);return a;
 });res.json(serializeAttempt(result,false));
});
app.get('/api/admin/attempts',async(_req,res)=>{await expireAll();const {rows}=await pool.query('SELECT t.id,t.user_id,t.qbank_id,t.subject_name,t.status,t.started_at,t.expires_at,t.submitted_at,t.result,a.name,a.phone FROM attempts t JOIN accounts a ON a.id=t.user_id ORDER BY t.started_at DESC LIMIT 1000');res.json(rows);});
async function finalize(c:PoolClient,a:any,expired:boolean){if(a.status!=='in_progress')return a;const result=grade(a.questions,a.answers);const {rows:[updated]}=await c.query("WITH t AS MATERIALIZED (SELECT clock_timestamp() AS now) UPDATE attempts SET status=CASE WHEN $1 OR expires_at<=t.now THEN 'expired' ELSE 'submitted' END,submitted_at=CASE WHEN $1 OR expires_at<=t.now THEN expires_at ELSE t.now END,finalized_at=t.now,result=$2 FROM t WHERE id=$3 RETURNING attempts.*",[expired,JSON.stringify(result),a.id]);Object.assign(a,updated);return a;}
async function finalizeIfExpired(c:PoolClient,a:any){if(a.status==='in_progress'){
 const {rows:[clock]}=await c.query('SELECT clock_timestamp() AS now');if(deadlineExpired(a.expires_at,clock.now))await finalize(c,a,true);
}return a;}
async function expireAll(){await transaction(async c=>{const {rows}=await c.query("SELECT * FROM attempts WHERE status='in_progress' AND expires_at<=clock_timestamp() FOR UPDATE SKIP LOCKED");for(const a of rows)await finalize(c,a,true);});}
function serializeAttempt(a:any,admin:boolean){return {id:a.id,userId:a.user_id,qbankId:a.qbank_id,subject:a.subject_name,status:a.status,startedAt:a.started_at,expiresAt:a.expires_at,submittedAt:a.submitted_at,finalizedAt:a.finalized_at,serverNow:new Date().toISOString(),monitoring:{offscreenMs:Number(a.offscreen_ms||0),lastSeen:a.monitoring_last_seen},questions:admin?a.questions:a.status==='in_progress'?a.questions.map(publicQuestion):[],answers:a.status==='in_progress'||admin?a.answers:{},reviewFlags:a.review_flags,result:a.result,config:a.config};}
app.get('/api/attempts/:id/monitoring',async(req,res)=>{
 const {rows:[a]}=await pool.query('SELECT user_id,offscreen_ms,monitoring_last_seen FROM attempts WHERE id=$1',[req.params.id]);
 demand(a&&(res.locals.account.role==='admin'||a.user_id===res.locals.account.id),'Assessment not found.',404);
 const {rows:events}=await pool.query('SELECT id,kind,observed_at,received_at,hidden,fullscreen,offscreen_ms FROM attempt_monitor_events WHERE attempt_id=$1 ORDER BY observed_at,received_at',[req.params.id]);
 res.json({offscreenMs:Number(a.offscreen_ms),lastSeen:a.monitoring_last_seen,events:res.locals.account.role==='admin'?events:[]});
});
app.post('/api/attempts/:id/monitoring',async(req,res)=>{
 const result=await transaction(async c=>{
  const {rows:[a]}=await c.query('SELECT * FROM attempts WHERE id=$1 AND user_id=$2 FOR UPDATE',[req.params.id,res.locals.account.id]);demand(a,'Assessment not found.',404);
  const now=Date.now(),start=new Date(a.started_at).getTime(),end=Math.min(now,new Date(a.submitted_at||a.expires_at).getTime());
  const events=validateMonitorEvents(req.body.events,start,end);let added=0;
  for(const e of events){const inserted=await c.query('INSERT INTO attempt_monitor_events(attempt_id,id,kind,observed_at,hidden,fullscreen,offscreen_ms) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING',[a.id,e.id,e.kind,e.observedAt,e.hidden,e.fullscreen,e.offscreenMs]);if(inserted.rowCount)added+=e.offscreenMs;}
  const {rows:[updated]}=await c.query('UPDATE attempts SET offscreen_ms=LEAST(offscreen_ms+$1,$2),monitoring_last_seen=clock_timestamp() WHERE id=$3 RETURNING *',[added,Math.max(0,end-start),a.id]);
  return {offscreenMs:Number(updated.offscreen_ms),lastSeen:updated.monitoring_last_seen};
 });res.json(result);
});
app.get('/api/attempts/:id',async(req,res)=>{const admin=res.locals.account.role==='admin';const a=await transaction(async c=>{const {rows:[a]}=await c.query('SELECT * FROM attempts WHERE id=$1 FOR UPDATE',[req.params.id]);demand(a&&(admin||a.user_id===res.locals.account.id),'Assessment not found.',404);return finalizeIfExpired(c,a);});res.json(serializeAttempt(a,admin));});
app.put('/api/attempts/:id/answer',async(req,res)=>{
 const outcome=await transaction(async c=>{
  const {rows:[a]}=await c.query('SELECT * FROM attempts WHERE id=$1 AND user_id=$2 FOR UPDATE',[req.params.id,res.locals.account.id]);demand(a,'Assessment not found.',404);await finalizeIfExpired(c,a);
  if(a.status!=='in_progress')return {locked:true,attempt:serializeAttempt(a,false)};
  const q=a.questions.find((q:Question)=>q.id===req.body.questionId);demand(q,'Question not found.');demand(req.body.optionId===null||q.options.some((o:any)=>o.id===req.body.optionId),'Choose a valid option.');
  const answers={...a.answers};if(req.body.optionId===null)delete answers[q.id];else answers[q.id]=req.body.optionId;
  const flags=new Set<string>(a.review_flags);if(typeof req.body.review==='boolean'){if(req.body.review)flags.add(q.id);else flags.delete(q.id);}
  const saved=await c.query("UPDATE attempts SET answers=$1,review_flags=$2 WHERE id=$3 AND expires_at>clock_timestamp() AND status='in_progress'",[JSON.stringify(answers),JSON.stringify([...flags]),a.id]);
  if(!saved.rowCount){await finalize(c,a,true);return {locked:true,attempt:serializeAttempt(a,false)};}return {saved:true};
 });res.status('locked'in outcome?409:200).json(outcome);
});
app.post('/api/attempts/:id/submit',async(req,res)=>{const a=await transaction(async c=>{const {rows:[a]}=await c.query('SELECT * FROM attempts WHERE id=$1 AND user_id=$2 FOR UPDATE',[req.params.id,res.locals.account.id]);demand(a,'Assessment not found.',404);await finalizeIfExpired(c,a);return finalize(c,a,false);});res.json(serializeAttempt(a,false));});
app.use('/api',(_req,res)=>res.status(404).json({error:'API endpoint not found.'}));
app.use(express.static(path.resolve('dist/web'),{maxAge:'1h',setHeaders:(res,file)=>{if(file.endsWith('.html'))res.setHeader('Cache-Control','no-cache');}}));
app.get('/{*path}',(_req,res)=>res.set('Cache-Control','no-cache').sendFile(path.resolve('dist/web/index.html')));
app.use((error:any,_req:express.Request,res:express.Response,_next:express.NextFunction)=>{
 const status=error instanceof AppError?error.status:error.type==='entity.too.large'?413:error.code==='23505'?409:error.code==='22P02'||error instanceof SyntaxError?400:error instanceof multer.MulterError?400:500;
 if(status===500)console.error('Request failed',error.message);
 res.status(status).json({error:status===500?'Something went wrong. Please try again.':status===413?'This request is too large. Shorten the text and try again.':error.code==='23505'?'This name or phone number already exists.':status===400&&error.code==='22P02'?'Invalid record ID.':error.message});
});
const dummyHash=await hashPassword(secret());
await transaction(async c=>{await c.query("SELECT pg_advisory_xact_lock(hashtext('quiznest-bootstrap'))");const {rows:[exists]}=await c.query("SELECT id FROM accounts WHERE role='admin' LIMIT 1");if(!exists){await c.query("INSERT INTO accounts(id,name,phone,password_hash,role,must_change_password) VALUES($1,$2,$3,$4,'admin',false)",[randomUUID(),process.env.ADMIN_NAME||'Administrator',normalizePhone(process.env.ADMIN_PHONE),await hashPassword(process.env.ADMIN_PASSWORD!)]);for(const [name,description] of [['Docker','Containers, image builds, networking, and Compose.'],['AWS','Core cloud services, IAM, and container workloads.'],['Playwright','Reliable browser tests, from locators to assertions.']])await c.query('INSERT INTO subjects(id,name,description) VALUES($1,$2,$3) ON CONFLICT(name) DO NOTHING',[randomUUID(),name,description]);}});
const server=app.listen(Number(process.env.PORT||3000),'0.0.0.0',()=>console.log('QuizNest ready on port',process.env.PORT||3000));
let sweepRunning=false;const sweep=setInterval(async()=>{if(sweepRunning)return;sweepRunning=true;try{await expireAll();await pool.query('DELETE FROM sessions WHERE expires_at<now()');await pool.query('DELETE FROM import_previews WHERE expires_at<now()');}catch(e){console.error('Expiry sweep failed',String(e));}finally{sweepRunning=false;}},5000);sweep.unref();
process.on('SIGTERM',()=>{clearInterval(sweep);server.close(()=>{void pool.end();});});
