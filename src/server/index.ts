import express from 'express';
import helmet from 'helmet';
import {rateLimit} from 'express-rate-limit';
import multer from 'multer';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {pool,transaction} from './db.js';
import {AppError,demand,normalizePhone,publicQuestion,grade,deadlineExpired,phoneDigits,normalizeQbank,selectQbankQuestions,checkTopicCounts,qbankAttemptLength,topicKey,normalizeQuestion,nextSourceId,compareSourceIds,MAX_QUESTIONS_PER_SUBJECT,type Question,type QbankFields,CLAIM_STALE_MS,LEAVE_LIMIT_MS,INCIDENT_MS,violationRules,violationForEvent,violationOutcome,lockReason,minutesAway,shuffleAnswerOptions,normalizeReason,normalizeLearner,PROCTOR_RULES,type Proctoring,type ViolationKind} from './domain.js';
import {hashPassword,verifyPassword,sessionHash,secret} from './security.js';
import {parseWorkbook,parseLearnerWorkbook} from './importer.js';
import {writeWorkbook,writeLearnerTemplate,exportDisposition} from './exporter.js';
import {validateMonitorEvents} from './monitoring.js';
import {analyticsFilters,buildAnalytics,type AnalyticsAttempt} from './analytics.js';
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
app.get('/api/me',async(_req,res)=>{const account=res.locals.account;res.json({user:userDTO(account),csrf:account.csrf_token,lock:account.role==='student'?await openLock(pool,account.id):null});});
// Proctoring. A proctored attempt can be open in one browser tab at a time, identified by the x-client-id header that
// each page load sends. Rule breaks lock the learner's account once the Q bank's warnings are used up. The attempt stays
// open and its timer keeps running; after an administrator unlocks the account, the learner continues if time is left.
type Queryable=Pick<PoolClient,'query'>;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function clientIdOf(req:express.Request){const v=req.headers['x-client-id'];return typeof v==='string'&&UUID.test(v)?v:null;}
const proctoringOf=(a:any):Proctoring|null=>a.config?.proctoring?.proctored?{...a.config.proctoring,rules:a.config.proctoring.rules??[...PROCTOR_RULES]}:null;
async function openLock(q:Queryable,userId:string){
 const {rows:[l]}=await q.query(`SELECT l.id,l.reason,l.locked_at AS "lockedAt",l.attempt_id AS "attemptId",t.subject_name AS assessment,(l.locked_by IS NULL) AS automatic
  FROM account_locks l LEFT JOIN attempts t ON t.id=l.attempt_id WHERE l.user_id=$1 AND l.unlocked_at IS NULL`,[userId]);return l||null;
}
async function demandUnlocked(q:Queryable,userId:string){const lock=await openLock(q,userId);demand(!lock,`Your account is locked. ${lock?.reason} Ask your administrator to unlock it.`,423);}
async function lockAccount(c:Queryable,userId:string,attemptId:string|null,reason:string,by:string|null){
 await c.query('INSERT INTO account_locks(id,user_id,attempt_id,reason,locked_by) VALUES($1,$2,$3,$4,$5) ON CONFLICT (user_id) WHERE unlocked_at IS NULL DO NOTHING',[randomUUID(),userId,attemptId,reason,by]);
}
/** Records a rule break on a proctored attempt whose row the caller has locked, and applies the Q bank's warning limit.
 * A rule the Q bank turned off is not a rule break: nothing is recorded. */
async function recordViolation(c:Queryable,a:any,{id=randomUUID(),kind,observedAt,detail=''}:{id?:string;kind:ViolationKind;observedAt:string|Date;detail?:string}){
 const rules=proctoringOf(a);if(!rules||!rules.rules.includes(kind))return null;
 const {rows:[v]}=await c.query(`SELECT count(*) FILTER (WHERE outcome<>'recorded')::integer AS counted,
  COALESCE(bool_or(abs(extract(epoch FROM observed_at-$2::timestamptz))*1000<$3),false) AS near FROM attempt_violations WHERE attempt_id=$1`,[a.id,observedAt,INCIDENT_MS]);
 const locked=!!await openLock(c,a.user_id);
 const outcome=a.status==='in_progress'?violationOutcome(v.counted,rules.warningsAllowed,{locked,sameIncident:v.near}):'recorded';
 const inserted=await c.query('INSERT INTO attempt_violations(attempt_id,id,kind,detail,observed_at,outcome) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING',[a.id,id,kind,detail,observedAt,outcome]);
 if(!inserted.rowCount)return null;
 if(outcome==='locked')await lockAccount(c,a.user_id,a.id,lockReason(kind,a.subject_name,detail),null);
 return {kind,outcome,rule:violationRules[kind]};
}
/** Gives the attempt (row locked by the caller) to this tab, unless another tab still holds it. Coming back after the
 * attempt was closed for longer than LEAVE_LIMIT_MS is a rule break. A refresh releases and reclaims within seconds. */
async function claimAttempt(c:Queryable,a:any,clientId:string,now:Date,{heartbeat=false,closing=false}={}):Promise<'held'|'claimed'|'busy'|'released'>{
 if(a.client_id===clientId){await c.query('UPDATE attempts SET client_seen_at=$2 WHERE id=$1',[a.id,now]);a.client_seen_at=now;return 'held';}
 // A heartbeat never reclaims an attempt its own tab released: it is a late upload from a page that has closed.
 // Nor does a closing page's last upload (it carries page_leave) compete with the page that replaced it.
 if(heartbeat&&(closing||!a.client_id&&a.released_client_id===clientId))return 'released';
 const seen=a.client_seen_at?new Date(a.client_seen_at).getTime():null;
 if(a.client_id&&seen!==null&&now.getTime()-seen<CLAIM_STALE_MS){await c.query('UPDATE attempts SET contender_at=$2 WHERE id=$1',[a.id,now]);return 'busy';}
 await c.query('UPDATE attempts SET client_id=$2,client_seen_at=$3,contender_at=NULL,released_client_id=NULL WHERE id=$1',[a.id,clientId,now]);Object.assign(a,{client_id:clientId,client_seen_at:now,contender_at:null,released_client_id:null});
 const away=seen===null?0:now.getTime()-seen;
 if(away>LEAVE_LIMIT_MS)await recordViolation(c,a,{kind:'left_page',observedAt:now,detail:`away ${minutesAway(away)}`});
 return 'claimed';
}
async function dbNow(c:Queryable){const {rows:[r]}=await c.query('SELECT clock_timestamp() AS now');return new Date(r.now);}
const BUSY='This assessment is open in another tab or on another device. Close it there to continue here.';
/** What a learner's page needs to enforce a proctored attempt. */
async function proctorState(q:Queryable,a:any){
 const rules=proctoringOf(a);if(!rules)return null;
 const {rows:[v]}=await q.query("SELECT count(*) FILTER (WHERE outcome<>'recorded')::integer AS counted FROM attempt_violations WHERE attempt_id=$1",[a.id]);
 return {...rules,warningsUsed:Math.min(v.counted,rules.warningsAllowed),lock:await openLock(q,a.user_id)};
}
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
app.get('/api/admin/students',async(_req,res)=>{const {rows}=await pool.query(`SELECT a.id,a.name,a.phone,a.employee_id,a.designation,a.email,a.active,a.created_at,
 CASE WHEN l.id IS NULL THEN NULL ELSE jsonb_build_object('reason',l.reason,'lockedAt',l.locked_at,'automatic',l.locked_by IS NULL,'assessment',t.subject_name) END AS lock
 FROM accounts a LEFT JOIN account_locks l ON l.user_id=a.id AND l.unlocked_at IS NULL LEFT JOIN attempts t ON t.id=l.attempt_id WHERE a.role='student' ORDER BY a.created_at DESC`);res.json(rows);});
app.post('/api/admin/students/:id/lock',async(req,res)=>{const reason=normalizeReason(req.body.reason);await transaction(async c=>{
 const {rows:[u]}=await c.query("SELECT id FROM accounts WHERE id=$1 AND role='student' FOR UPDATE",[req.params.id]);demand(u,'Learner not found.',404);
 demand(!await openLock(c,u.id),'This learner is already locked.',409);
 const {rows:[current]}=await c.query("SELECT id FROM attempts WHERE user_id=$1 AND status='in_progress' ORDER BY started_at DESC LIMIT 1",[u.id]);
 await lockAccount(c,u.id,current?.id||null,reason,res.locals.account.id);
});res.json({ok:true});});
// Unlocking clears the tab claims of the learner's open attempts, so returning to them is not a rule break.
app.post('/api/admin/students/:id/unlock',async(req,res)=>{const note=req.body.note?normalizeReason(req.body.note,'a note'):'';await transaction(async c=>{
 const {rows:[u]}=await c.query("SELECT id FROM accounts WHERE id=$1 AND role='student' FOR UPDATE",[req.params.id]);demand(u,'Learner not found.',404);
 const r=await c.query('UPDATE account_locks SET unlocked_at=clock_timestamp(),unlocked_by=$2,unlock_note=$3 WHERE user_id=$1 AND unlocked_at IS NULL',[u.id,res.locals.account.id,note]);demand(r.rowCount,'This learner is not locked.',409);
 await c.query("UPDATE attempts SET client_id=NULL,client_seen_at=NULL,contender_at=NULL,released_client_id=NULL WHERE user_id=$1 AND status='in_progress'",[u.id]);
});res.json({ok:true});});
app.get('/api/admin/students/:id/locks',async(req,res)=>{const {rows}=await pool.query(`SELECT l.id,l.reason,l.locked_at,l.unlocked_at,l.unlock_note,t.subject_name AS assessment,lb.name AS locked_by,ub.name AS unlocked_by
 FROM account_locks l LEFT JOIN attempts t ON t.id=l.attempt_id LEFT JOIN accounts lb ON lb.id=l.locked_by LEFT JOIN accounts ub ON ub.id=l.unlocked_by WHERE l.user_id=$1 ORDER BY l.locked_at DESC LIMIT 100`,[req.params.id]);res.json(rows);});
// Live proctoring: every attempt in progress with its tab's latest state, plus every locked account.
app.get('/api/admin/proctoring',async(_req,res)=>{await expireAll();
 const {rows:attempts}=await pool.query(`SELECT t.id,t.subject_name,t.started_at,t.expires_at,t.config->'proctoring' AS proctoring,t.client_id IS NOT NULL AS open,t.client_seen_at,t.client_hidden,t.client_fullscreen,
  a.id AS user_id,a.name,a.phone,l.reason AS lock_reason,l.locked_at,
  (SELECT count(*) FILTER (WHERE v.outcome<>'recorded') FROM attempt_violations v WHERE v.attempt_id=t.id)::integer AS violations,
  (SELECT jsonb_build_object('kind',v.kind,'at',v.observed_at,'outcome',v.outcome) FROM attempt_violations v WHERE v.attempt_id=t.id ORDER BY v.observed_at DESC,v.received_at DESC LIMIT 1) AS last_violation
  FROM attempts t JOIN accounts a ON a.id=t.user_id LEFT JOIN account_locks l ON l.user_id=t.user_id AND l.unlocked_at IS NULL
  WHERE t.status='in_progress' ORDER BY t.started_at DESC LIMIT 500`);
 const {rows:locks}=await pool.query(`SELECT l.id,l.user_id,a.name,a.phone,l.reason,l.locked_at,(l.locked_by IS NULL) AS automatic,t.subject_name AS assessment,t.status AS attempt_status
  FROM account_locks l JOIN accounts a ON a.id=l.user_id LEFT JOIN attempts t ON t.id=l.attempt_id WHERE l.unlocked_at IS NULL ORDER BY l.locked_at DESC`);
 res.json({serverNow:(await dbNow(pool)).toISOString(),staleAfterMs:CLAIM_STALE_MS,rules:violationRules,attempts,locks});
});
app.post('/api/admin/students',async(req,res)=>{const l=normalizeLearner(req.body);const hash=await hashPassword(req.body.password);const {rows:[u]}=await pool.query("INSERT INTO accounts(id,name,phone,employee_id,designation,email,password_hash,role) VALUES($1,$2,$3,$4,$5,$6,$7,'student') RETURNING id,name,phone,employee_id,designation,email,active",[randomUUID(),l.name,l.phone,l.employeeId,l.designation,l.email,hash]);res.status(201).json(u);});
// Learner upload: a preview marks each row new, already a learner, or a problem; creating then adds only the new rows.
// Everyone uploaded signs in with the same temporary password and chooses their own at first sign-in.
const learnerUpload=multer({storage:multer.memoryStorage(),limits:{fileSize:5*1024*1024,files:1,fields:0},fileFilter:(_req,file,cb)=>cb(null,file.originalname.toLowerCase().endsWith('.xlsx'))});
/** Existing accounts matching these learners' phone numbers or employee IDs, keyed by phone digits and lowercased ID. */
async function existingLearners(q:Queryable,learners:{phone:string;employeeId:string|null}[]){
 const {rows}=await q.query("SELECT name,regexp_replace(phone,'[^0-9]','','g') AS digits,lower(employee_id) AS emp FROM accounts WHERE regexp_replace(phone,'[^0-9]','','g')=ANY($1) OR lower(employee_id)=ANY($2)",[learners.map(l=>phoneDigits(l.phone)),learners.flatMap(l=>l.employeeId?[l.employeeId.toLowerCase()]:[])]);
 const phones=new Map<string,string>(),ids=new Map<string,string>();for(const r of rows){phones.set(r.digits,r.name);if(r.emp)ids.set(r.emp,r.name);}
 return (l:{phone:string;employeeId:string|null})=>{const byPhone=phones.get(phoneDigits(l.phone));if(byPhone)return `Already added: ${byPhone} has this phone number.`;const byId=l.employeeId&&ids.get(l.employeeId.toLowerCase());return byId?`Already added: ${byId} has this employee ID.`:null;};
}
app.get('/api/admin/students/template',(_req,res)=>{res.setHeader('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');res.setHeader('Content-Disposition','attachment; filename="QuizNest learners.xlsx"');res.send(Buffer.from(writeLearnerTemplate()));});
app.post('/api/admin/students/import-preview',learnerUpload.single('file'),async(req,res)=>{
 demand(req.file,'Select an .xlsx file up to 5 MB.');const {sheet,rows}=await parseLearnerWorkbook(req.file.buffer);
 const taken=await existingLearners(pool,rows.flatMap(r=>r.learner?[r.learner]:[]));
 res.json({sheet,rows:rows.map(r=>{const existing=r.learner&&taken(r.learner);return {row:r.row,...(r.learner||r.values),status:r.problem?'problem':existing?'exists':'new',note:r.problem||existing||''};})});
});
app.post('/api/admin/students/import',async(req,res)=>{
 demand(Array.isArray(req.body.learners)&&req.body.learners.length>0&&req.body.learners.length<=1000,'Choose 1–1,000 learners to add.');
 const learners=(req.body.learners as unknown[]).map(normalizeLearner);
 // Each account gets its own salt. scrypt runs on the thread pool, so hash a few at a time.
 const hashes:string[]=[];for(let i=0;i<learners.length;i+=8)hashes.push(...await Promise.all(learners.slice(i,i+8).map(()=>hashPassword(req.body.password))));
 const result=await transaction(async c=>{
  await c.query("SELECT pg_advisory_xact_lock(hashtext('quiznest-learner-import'))");const taken=await existingLearners(c,learners);
  const created:string[]=[],skipped:{name:string;reason:string}[]=[];
  for(const [i,l] of learners.entries()){
   const reason=taken(l);if(reason){skipped.push({name:l.name,reason});continue;}
   const {rows:[u]}=await c.query("INSERT INTO accounts(id,name,phone,employee_id,designation,email,password_hash,role) VALUES($1,$2,$3,$4,$5,$6,$7,'student') ON CONFLICT DO NOTHING RETURNING id",[randomUUID(),l.name,l.phone,l.employeeId,l.designation,l.email,hashes[i]]);
   if(u)created.push(u.id);else skipped.push({name:l.name,reason:'Same phone number or employee ID as another learner in this upload.'});
  }
  return {created:created.length,skipped};
 });
 res.status(201).json(result);
});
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
// An empty workbook in the layout the question import reads, so administrators can start a bank in Excel.
app.get('/api/admin/questions/template',(_req,res)=>{const bytes=writeWorkbook([]);res.set({'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':'attachment; filename="QuizNest questions template.xlsx"','Content-Length':String(bytes.length)}).send(Buffer.from(bytes));});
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
 await c.query('INSERT INTO qbanks(id,name,description,duration_minutes,question_count,topic_counts,available,everyone,proctored,warnings_allowed,shuffle_options,proctor_rules) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',[id,q.name,q.description,q.durationMinutes,q.questionCount,JSON.stringify(q.topicCounts),q.available,q.everyone,q.proctored,q.warningsAllowed,q.shuffleOptions,q.proctorRules]);await saveQbankMembers(c,id,q);
});res.status(201).json({id});});
app.put('/api/admin/qbanks/:id',async(req,res)=>{const q=normalizeQbank(req.body);await transaction(async c=>{
 const {rows:[b]}=await c.query('SELECT id FROM qbanks WHERE id=$1 FOR UPDATE',[req.params.id]);demand(b,'Q bank not found.',404);
 await c.query("SELECT pg_advisory_xact_lock(hashtext('quiznest-qbank-names'))");await demandFreeQbankName(c,q.name,b.id);
 await c.query('UPDATE qbanks SET name=$1,description=$2,duration_minutes=$3,question_count=$4,topic_counts=$5,available=$6,everyone=$7,proctored=$9,warnings_allowed=$10,shuffle_options=$11,proctor_rules=$12 WHERE id=$8',[q.name,q.description,q.durationMinutes,q.questionCount,JSON.stringify(q.topicCounts),q.available,q.everyone,b.id,q.proctored,q.warningsAllowed,q.shuffleOptions,q.proctorRules]);await saveQbankMembers(c,b.id,q);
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
 const {rows}=await pool.query(`SELECT b.id,b.name,b.description,b.duration_minutes,b.question_count,b.topic_counts,b.proctored,b.warnings_allowed,b.proctor_rules,COALESCE(r.additional,0) AS additional,
  ${topicPool} AS pool
  FROM qbanks b LEFT JOIN qbank_retakes r ON r.qbank_id=b.id AND r.user_id=$1 WHERE b.available AND ${accessible} ORDER BY b.created_at`,[me]);
 const {rows:attempts}=await pool.query('SELECT id,qbank_id,status,result,started_at,submitted_at FROM attempts WHERE user_id=$1 ORDER BY started_at DESC',[me]);
 res.json(rows.map(b=>({id:b.id,name:b.name,description:b.description,duration_minutes:b.duration_minutes,question_count:qbankAttemptLength(b.pool,b.question_count,b.topic_counts),proctored:b.proctored,warnings_allowed:b.warnings_allowed,proctor_rules:b.proctor_rules,attempts:attempts.filter(a=>a.qbank_id===b.id),allowedAttempts:1+b.additional})));
});
// A learner's own history, including attempts at Q banks that have since closed.
app.get('/api/attempts',async(_req,res)=>{await expireAll();const {rows}=await pool.query('SELECT id,qbank_id,subject_name,status,result,started_at,submitted_at FROM attempts WHERE user_id=$1 ORDER BY started_at DESC',[res.locals.account.id]);res.json(rows);});
app.post('/api/qbanks/:id/start',async(req,res)=>{
 demand(res.locals.account.role==='student','Use a student account to take assessments.',403);const me=res.locals.account.id;
 await demandUnlocked(pool,me);const clientId=clientIdOf(req);
 const result=await transaction(async c=>{
  await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${me}:qbank:${req.params.id}`]);
  const {rows:previous}=await c.query('SELECT * FROM attempts WHERE user_id=$1 AND qbank_id=$2 ORDER BY started_at DESC FOR UPDATE',[me,req.params.id]);
  for(const a of previous)await finalizeIfExpired(c,a);
  const active=previous.find(a=>a.status==='in_progress');if(active)return active;
  const {rows:[b]}=await c.query(`SELECT b.*,COALESCE(r.additional,0) AS additional FROM qbanks b LEFT JOIN qbank_retakes r ON r.qbank_id=b.id AND r.user_id=$1 WHERE b.id=$2 AND ${accessible} FOR SHARE OF b`,[me,req.params.id]);
  demand(b?.available,'This Q bank is not available to you.',404);
  demand(previous.length<1+b.additional,'You have completed your allowed attempts. Contact your administrator for a retake.',409);
  const {rows:candidates}=await c.query('SELECT q.id,q.source_id AS "sourceId",q.topic,q.text,q.options,q.correct_option AS "correctOptionId",q.explanation,q.subject_id AS "subjectId",s.name AS "subjectName" FROM qbank_questions qq JOIN questions q ON q.id=qq.question_id JOIN subjects s ON s.id=q.subject_id WHERE qq.qbank_id=$1',[b.id]);
  const proctoring:Proctoring={proctored:b.proctored,warningsAllowed:b.warnings_allowed,shuffleOptions:b.shuffle_options,rules:b.proctor_rules};
  const picked=selectQbankQuestions(candidates,b.question_count,b.topic_counts),qs=b.shuffle_options?picked.map(shuffleAnswerOptions):picked;
  const config={durationMinutes:b.duration_minutes,questionCount:qs.length,topicCounts:b.topic_counts,qbankId:b.id,proctoring};
  // The starting tab holds a proctored attempt from the first moment.
  const {rows:[a]}=await c.query("INSERT INTO attempts(id,user_id,qbank_id,subject_name,questions,config,started_at,expires_at,client_id,client_seen_at) VALUES($1,$2,$3,$4,$5,$6,clock_timestamp(),clock_timestamp()+($7 * interval '1 minute'),$8,CASE WHEN $8::uuid IS NULL THEN NULL ELSE clock_timestamp() END) RETURNING *",[randomUUID(),me,b.id,b.name,JSON.stringify(qs),JSON.stringify(config),b.duration_minutes,b.proctored?clientId:null]);return a;
 });res.json({...serializeAttempt(result,false,{holder:!!clientId&&result.client_id===clientId}),proctor:await proctorState(pool,result)});
});
app.get('/api/admin/attempts',async(_req,res)=>{await expireAll();const {rows}=await pool.query('SELECT t.id,t.user_id,t.qbank_id,t.subject_name,t.status,t.started_at,t.expires_at,t.submitted_at,t.result,a.name,a.phone FROM attempts t JOIN accounts a ON a.id=t.user_id ORDER BY t.started_at DESC LIMIT 1000');res.json(rows);});
app.get('/api/admin/analytics',async(req,res)=>{
 const filters=analyticsFilters(req.query);await expireAll();
 const data=await transaction(async c=>{
  await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  // Read all finalized history, not the assessment-list's 1,000-row display limit.
  // Project only the snapshot fields needed for scoring; question text and options never leave this query.
  const {rows}=await c.query(`SELECT t.id,t.user_id AS "userId",a.name,a.employee_id AS "employeeId",t.qbank_id AS "qbankId",t.status,t.submitted_at AS "submittedAt",t.started_at AS "startedAt",t.answers,
   COALESCE((SELECT jsonb_agg(jsonb_build_object('id',q->'id','topic',q->'topic','correctOptionId',q->'correctOptionId','subjectId',q->'subjectId','subjectName',q->'subjectName','topicName',q->'topicName')) FROM jsonb_array_elements(t.questions) q),'[]'::jsonb) AS questions
   FROM attempts t JOIN accounts a ON a.id=t.user_id WHERE t.status IN ('submitted','expired') AND t.result IS NOT NULL AND t.submitted_at IS NOT NULL`);
  const {rows:subjects}=await c.query('SELECT id,name FROM subjects');
  const {rows:questions}=await c.query('SELECT id,subject_id AS "subjectId" FROM questions');
  const {rows:qbanks}=await c.query('SELECT id,name FROM qbanks');
  return buildAnalytics(rows as AnalyticsAttempt[],subjects,questions,qbanks,filters);
 });res.json(data);
});
async function finalize(c:PoolClient,a:any,expired:boolean){if(a.status!=='in_progress')return a;const result=grade(a.questions,a.answers);const {rows:[updated]}=await c.query("WITH t AS MATERIALIZED (SELECT clock_timestamp() AS now) UPDATE attempts SET status=CASE WHEN $1 OR expires_at<=t.now THEN 'expired' ELSE 'submitted' END,submitted_at=CASE WHEN $1 OR expires_at<=t.now THEN expires_at ELSE t.now END,finalized_at=t.now,result=$2 FROM t WHERE id=$3 RETURNING attempts.*",[expired,JSON.stringify(result),a.id]);Object.assign(a,updated);return a;}
async function finalizeIfExpired(c:PoolClient,a:any){if(a.status==='in_progress'){
 const {rows:[clock]}=await c.query('SELECT clock_timestamp() AS now');if(deadlineExpired(a.expires_at,clock.now))await finalize(c,a,true);
}return a;}
async function expireAll(){await transaction(async c=>{const {rows}=await c.query("SELECT * FROM attempts WHERE status='in_progress' AND expires_at<=clock_timestamp() FOR UPDATE SKIP LOCKED");for(const a of rows)await finalize(c,a,true);});}
/** A learner sees a proctored attempt's questions only from the tab holding it. */
function serializeAttempt(a:any,admin:boolean,{holder=false}:{holder?:boolean}={}){const withheld=!admin&&a.status==='in_progress'&&!!proctoringOf(a)&&!holder;return {id:a.id,userId:a.user_id,qbankId:a.qbank_id,subject:a.subject_name,status:a.status,startedAt:a.started_at,expiresAt:a.expires_at,submittedAt:a.submitted_at,finalizedAt:a.finalized_at,serverNow:new Date().toISOString(),monitoring:{offscreenMs:Number(a.offscreen_ms||0),lastSeen:a.monitoring_last_seen},questions:admin?a.questions:a.status==='in_progress'&&!withheld?a.questions.map(publicQuestion):[],claimRequired:withheld,proctoring:proctoringOf(a),answers:a.status==='in_progress'||admin?a.answers:{},reviewFlags:a.review_flags,result:a.result,config:a.config};}
app.get('/api/attempts/:id/monitoring',async(req,res)=>{
 const {rows:[a]}=await pool.query('SELECT user_id,offscreen_ms,monitoring_last_seen,config FROM attempts WHERE id=$1',[req.params.id]);
 demand(a&&(res.locals.account.role==='admin'||a.user_id===res.locals.account.id),'Assessment not found.',404);
 const {rows:events}=await pool.query('SELECT id,kind,observed_at,received_at,hidden,fullscreen,offscreen_ms FROM attempt_monitor_events WHERE attempt_id=$1 ORDER BY observed_at,received_at',[req.params.id]);
 const {rows:violations}=await pool.query('SELECT id,kind,detail,observed_at,received_at,outcome FROM attempt_violations WHERE attempt_id=$1 ORDER BY observed_at,received_at',[req.params.id]);
 res.json({offscreenMs:Number(a.offscreen_ms),lastSeen:a.monitoring_last_seen,events:res.locals.account.role==='admin'?events:[],proctored:!!proctoringOf(a),violations:violations.map(v=>({...v,rule:violationRules[v.kind as ViolationKind]||v.kind}))});
});
// Monitoring uploads double as the proctoring heartbeat: they keep this tab's claim on the attempt, report its state for
// the live view, and turn rule-breaking events into warnings or a lock. A tab that has lost its claim is told so.
app.post('/api/attempts/:id/monitoring',async(req,res)=>{
 const clientId=clientIdOf(req);
 const result=await transaction(async c=>{
  const {rows:[a]}=await c.query('SELECT * FROM attempts WHERE id=$1 AND user_id=$2 FOR UPDATE',[req.params.id,res.locals.account.id]);demand(a,'Assessment not found.',404);
  const now=Date.now(),start=new Date(a.started_at).getTime(),end=Math.min(now,new Date(a.submitted_at||a.expires_at).getTime());
  const events=validateMonitorEvents(req.body.events,start,end);let added=0;const fresh:typeof events=[];
  for(const e of events){const inserted=await c.query('INSERT INTO attempt_monitor_events(attempt_id,id,kind,observed_at,hidden,fullscreen,offscreen_ms) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING',[a.id,e.id,e.kind,e.observedAt,e.hidden,e.fullscreen,e.offscreenMs]);if(inserted.rowCount){added+=e.offscreenMs;fresh.push(e);}}
  const {rows:[updated]}=await c.query('UPDATE attempts SET offscreen_ms=LEAST(offscreen_ms+$1,$2),monitoring_last_seen=clock_timestamp() WHERE id=$3 RETURNING *',[added,Math.max(0,end-start),a.id]);
  let proctor=null;
  if(proctoringOf(a)){
   const outcomes=[];let holder=false,superseded=false;
   if(a.status==='in_progress'&&clientId){
    const closing=events.some(e=>e.kind==='page_leave'||e.kind==='leaving_hidden');
    const at=await dbNow(c),state=await claimAttempt(c,a,clientId,at,{heartbeat:true,closing});superseded=state==='busy';holder=state==='held'||state==='claimed';
    if(holder){
     const latest=events.reduce((x,y)=>Date.parse(y.observedAt)>=Date.parse(x.observedAt)?y:x);
     await c.query('UPDATE attempts SET client_hidden=$2,client_fullscreen=$3 WHERE id=$1',[a.id,latest.hidden,latest.fullscreen]);
     // Another tab or device tried to open the attempt while this one was still active.
     if(state==='held'&&a.contender_at&&at.getTime()-new Date(a.contender_at).getTime()<CLAIM_STALE_MS){
      await c.query('UPDATE attempts SET contender_at=NULL WHERE id=$1',[a.id]);const r=await recordViolation(c,a,{kind:'second_tab',observedAt:a.contender_at});if(r)outcomes.push(r);
     }
    }
   }
   // Only the tab holding the attempt can break a rule. Events from a tab without the claim, or uploaded after the attempt ended, are recorded only.
   for(const e of fresh){const kind=violationForEvent[e.kind];if(!kind)continue;const r=await recordViolation(c,holder?a:{...a,status:'not_holder'},{id:e.id,kind,observedAt:e.observedAt});if(r)outcomes.push(r);}
   proctor={...await proctorState(c,a),outcomes,superseded};
  }
  return {offscreenMs:Number(updated.offscreen_ms),lastSeen:updated.monitoring_last_seen,proctor};
 });res.json(result);
});
app.post('/api/attempts/:id/claim',async(req,res)=>{
 const clientId=clientIdOf(req);demand(clientId,'Reload the page to open this assessment.');
 const out=await transaction(async c=>{
  const {rows:[a]}=await c.query('SELECT * FROM attempts WHERE id=$1 AND user_id=$2 FOR UPDATE',[req.params.id,res.locals.account.id]);demand(a,'Assessment not found.',404);
  await finalizeIfExpired(c,a);
  if(a.status!=='in_progress'||!proctoringOf(a))return {a,state:'held'};
  await demandUnlocked(c,a.user_id);
  return {a,state:await claimAttempt(c,a,clientId,await dbNow(c))};
 });
 if(out.state==='busy')return res.status(409).json({error:BUSY,busy:true});
 res.json({...serializeAttempt(out.a,false,{holder:true}),proctor:await proctorState(pool,out.a)});
});
// Sent with keepalive when the page closes or reloads, so the next page can claim the attempt straight away.
app.post('/api/attempts/:id/release',async(req,res)=>{
 const clientId=clientIdOf(req);
 if(clientId)await pool.query("UPDATE attempts SET client_id=NULL,client_seen_at=clock_timestamp(),contender_at=NULL,released_client_id=$3 WHERE id=$1 AND user_id=$2 AND client_id=$3 AND status='in_progress'",[req.params.id,res.locals.account.id,clientId]);
 res.json({ok:true});
});
/** Answers and submissions need an unlocked account, and for a proctored attempt, the tab that holds it. */
async function demandHolder(c:Queryable,a:any,req:express.Request){
 await demandUnlocked(c,a.user_id);if(!proctoringOf(a))return;
 const clientId=clientIdOf(req);demand(clientId,'Reload the page to continue this proctored assessment.',409);
 demand(await claimAttempt(c,a,clientId,await dbNow(c))!=='busy',BUSY,409);
}
app.get('/api/attempts/:id',async(req,res)=>{const admin=res.locals.account.role==='admin';const a=await transaction(async c=>{const {rows:[a]}=await c.query('SELECT * FROM attempts WHERE id=$1 FOR UPDATE',[req.params.id]);demand(a&&(admin||a.user_id===res.locals.account.id),'Assessment not found.',404);return finalizeIfExpired(c,a);});const clientId=clientIdOf(req);res.json(serializeAttempt(a,admin,{holder:!!clientId&&a.client_id===clientId}));});
app.put('/api/attempts/:id/answer',async(req,res)=>{
 const outcome=await transaction(async c=>{
  const {rows:[a]}=await c.query('SELECT * FROM attempts WHERE id=$1 AND user_id=$2 FOR UPDATE',[req.params.id,res.locals.account.id]);demand(a,'Assessment not found.',404);await finalizeIfExpired(c,a);
  if(a.status!=='in_progress')return {locked:true,attempt:serializeAttempt(a,false)};
  await demandHolder(c,a,req);
  const q=a.questions.find((q:Question)=>q.id===req.body.questionId);demand(q,'Question not found.');demand(req.body.optionId===null||q.options.some((o:any)=>o.id===req.body.optionId),'Choose a valid option.');
  const answers={...a.answers};if(req.body.optionId===null)delete answers[q.id];else answers[q.id]=req.body.optionId;
  const flags=new Set<string>(a.review_flags);if(typeof req.body.review==='boolean'){if(req.body.review)flags.add(q.id);else flags.delete(q.id);}
  const saved=await c.query("UPDATE attempts SET answers=$1,review_flags=$2 WHERE id=$3 AND expires_at>clock_timestamp() AND status='in_progress'",[JSON.stringify(answers),JSON.stringify([...flags]),a.id]);
  if(!saved.rowCount){await finalize(c,a,true);return {locked:true,attempt:serializeAttempt(a,false)};}return {saved:true};
 });res.status('locked'in outcome?409:200).json(outcome);
});
app.post('/api/attempts/:id/submit',async(req,res)=>{const a=await transaction(async c=>{const {rows:[a]}=await c.query('SELECT * FROM attempts WHERE id=$1 AND user_id=$2 FOR UPDATE',[req.params.id,res.locals.account.id]);demand(a,'Assessment not found.',404);await finalizeIfExpired(c,a);if(a.status==='in_progress')await demandHolder(c,a,req);return finalize(c,a,false);});res.json(serializeAttempt(a,false));});
app.use('/api',(_req,res)=>res.status(404).json({error:'API endpoint not found.'}));
app.use(express.static(path.resolve('dist/web'),{maxAge:'1h',setHeaders:(res,file)=>{if(file.endsWith('.html'))res.setHeader('Cache-Control','no-cache');}}));
app.get('/{*path}',(_req,res)=>res.set('Cache-Control','no-cache').sendFile(path.resolve('dist/web/index.html')));
app.use((error:any,_req:express.Request,res:express.Response,_next:express.NextFunction)=>{
 const status=error instanceof AppError?error.status:error.type==='entity.too.large'?413:error.code==='23505'?409:error.code==='22P02'||error instanceof SyntaxError?400:error instanceof multer.MulterError?400:500;
 if(status===500)console.error('Request failed',error.message);
 res.status(status).json({error:status===500?'Something went wrong. Please try again.':status===413?'This request is too large. Shorten the text and try again.':error.code==='23505'?error.constraint==='accounts_employee_id'?'This employee ID already exists.':'This name or phone number already exists.':status===400&&error.code==='22P02'?'Invalid record ID.':error.message});
});
const dummyHash=await hashPassword(secret());
await transaction(async c=>{await c.query("SELECT pg_advisory_xact_lock(hashtext('quiznest-bootstrap'))");const {rows:[exists]}=await c.query("SELECT id FROM accounts WHERE role='admin' LIMIT 1");if(!exists){await c.query("INSERT INTO accounts(id,name,phone,password_hash,role,must_change_password) VALUES($1,$2,$3,$4,'admin',false)",[randomUUID(),process.env.ADMIN_NAME||'Administrator',normalizePhone(process.env.ADMIN_PHONE),await hashPassword(process.env.ADMIN_PASSWORD!)]);for(const [name,description] of [['Docker','Containers, image builds, networking, and Compose.'],['AWS','Core cloud services, IAM, and container workloads.'],['Playwright','Reliable browser tests, from locators to assertions.']])await c.query('INSERT INTO subjects(id,name,description) VALUES($1,$2,$3) ON CONFLICT(name) DO NOTHING',[randomUUID(),name,description]);}});
const server=app.listen(Number(process.env.PORT||3000),'0.0.0.0',()=>console.log('QuizNest ready on port',process.env.PORT||3000));
let sweepRunning=false;const sweep=setInterval(async()=>{if(sweepRunning)return;sweepRunning=true;try{await expireAll();await pool.query('DELETE FROM sessions WHERE expires_at<now()');await pool.query('DELETE FROM import_previews WHERE expires_at<now()');}catch(e){console.error('Expiry sweep failed',String(e));}finally{sweepRunning=false;}},5000);sweep.unref();
process.on('SIGTERM',()=>{clearInterval(sweep);server.close(()=>{void pool.end();});});
