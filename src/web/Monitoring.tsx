import {useEffect,useRef,useState} from 'react';

type Event={id:string;kind:string;observedAt:string;hidden:boolean;fullscreen:boolean;offscreenMs:number};
type Summary={offscreenMs:number;lastSeen?:string;events?:any[];proctored?:boolean;violations?:{id:string;kind:string;rule:string;detail:string;observed_at:string;outcome:string}[]};
type Send=(url:string,method?:string,body?:any)=>Promise<any>;
export function eventId(){const bytes=crypto.getRandomValues(new Uint8Array(16));bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;const h=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;}
export const duration=(ms:number)=>`${Math.floor(ms/60000)}m ${Math.floor(ms/1000)%60}s`;
/** Identifies this page load. A proctored attempt can be held by one page at a time; a refresh gets a new id. */
export const CLIENT_ID=eventId();
export type ProctorRule={kind:string;outcome:'warning'|'locked'|'recorded';rule:string};
export type Lock={reason:string;lockedAt:string;assessment?:string;automatic?:boolean};
export type ProctorState={proctored:boolean;warningsAllowed:number;warningsUsed:number;shuffleOptions:boolean;rules?:string[];lock:Lock|null;outcomes?:ProctorRule[];superseded?:boolean};
type Options={proctored?:boolean;onProctor?:(p:ProctorState)=>void};

export function useMonitoring(id:string,start:string,end:string,serverNow:string,initialMs:number,enabled:boolean,send:Send,{proctored=false,onProctor}:Options={}){
 const [total,setTotal]=useState(initialMs),[fullscreen,setFullscreen]=useState(!!document.fullscreenElement),[failed,setFailed]=useState(false);
 const flush=useRef<()=>Promise<void>>(async()=>{}),report=useRef<(kind:string)=>void>(()=>{}),proctorRef=useRef(onProctor);proctorRef.current=onProctor;
 const cutoff=useRef(Date.parse(end));cutoff.current=Date.parse(end);
 useEffect(()=>{
  if(!enabled){
   const key=`quiznest-monitor-${id}`;
   const retry=async()=>{try{const items:Event[]=JSON.parse(localStorage.getItem(key)||'[]');if(!items.length)return;await send(`/attempts/${id}/monitoring`,'POST',{events:items.slice(0,50)});localStorage.setItem(key,JSON.stringify(items.slice(50)));}catch{/* Retained for the next retry, without changing assessment answers or status. */}};
   void retry();const t=setInterval(()=>void retry(),15000);window.addEventListener('online',retry);return()=>{clearInterval(t);window.removeEventListener('online',retry);};
  }
  const key=`quiznest-monitor-${id}`,offset=Date.parse(serverNow)-Date.now(),started=Date.parse(start);
  let events:Event[]=[];try{events=JSON.parse(localStorage.getItem(key)||'[]');if(!Array.isArray(events))events=[];}catch{events=[];}
  let hidden=document.hidden,last=performance.now(),observed=0,stored=initialMs,stopped=false,inFlight:Promise<void>|null=null,leaving=false,leavingTimer=0;
  const clock=()=>Math.max(started,Math.min(cutoff.current,Date.now()+offset));
  let lastWall=clock();
  function persist(){try{localStorage.setItem(key,JSON.stringify(events));}catch{setFailed(true);}}
  function accrue(){const t=performance.now(),wall=clock();const delta=t-last>30000?0:Math.max(0,Math.min(t-last,wall-lastWall));if(hidden)observed+=delta;last=t;lastWall=wall;setTotal(stored+observed+events.reduce((n,e)=>n+e.offscreenMs,0));}
  function record(kind:string){accrue();events.push({id:eventId(),kind,observedAt:new Date(clock()).toISOString(),hidden:document.hidden,fullscreen:!!document.fullscreenElement,offscreenMs:Math.floor(observed)});observed=0;persist();}
  async function upload():Promise<void>{
   if(inFlight){await inFlight;return;}
   inFlight=(async()=>{try{
    while(events.length){const batch=events.slice(0,50);const result=await send(`/attempts/${id}/monitoring`,'POST',{events:batch});stored=result.offscreenMs;if(result.proctor&&!stopped)proctorRef.current?.(result.proctor);events=events.filter(e=>!batch.some(b=>b.id===e.id));persist();}
    if(!stopped){setFailed(false);accrue();}
   }catch{if(!stopped)setFailed(true);}})();
   await inFlight;inFlight=null;
  }
  flush.current=async()=>{record('checkpoint');await upload();};
  report.current=kind=>{record(kind);void upload();};
  // A page that is closing or reloading is hidden too. That is leaving the page, not switching tabs.
  // beforeunload and pagehide both fire before the closing page's visibilitychange.
  function markLeaving(){leaving=true;clearTimeout(leavingTimer);leavingTimer=window.setTimeout(()=>{leaving=false;},3000);}
  function visibility(){record(document.hidden?leaving?'leaving_hidden':'visibility_hidden':'visibility_visible');hidden=document.hidden;void upload();}
  function full(){setFullscreen(!!document.fullscreenElement);record(document.fullscreenElement?'fullscreen_enter':'fullscreen_exit');void upload();}
  function leave(){markLeaving();record('page_leave');void upload();if(proctored)void send(`/attempts/${id}/release`,'POST',{}).catch(()=>{});}
  record('monitor_started');if(!document.fullscreenElement)record('fullscreen_not_active');
  void upload();
  // Uploads are also the proctoring heartbeat that keeps this page's claim on the attempt.
  const tick=setInterval(accrue,1000),checkpoint=setInterval(()=>{record('checkpoint');void upload();},proctored?10000:15000);
  window.addEventListener('beforeunload',markLeaving);document.addEventListener('visibilitychange',visibility);document.addEventListener('fullscreenchange',full);window.addEventListener('pagehide',leave);window.addEventListener('online',upload);
  return()=>{stopped=true;clearInterval(tick);clearInterval(checkpoint);clearTimeout(leavingTimer);window.removeEventListener('beforeunload',markLeaving);document.removeEventListener('visibilitychange',visibility);document.removeEventListener('fullscreenchange',full);window.removeEventListener('pagehide',leave);window.removeEventListener('online',upload);record('checkpoint');void upload();};
 },[id,enabled,proctored]);
 return {total,fullscreen,failed,flush:()=>flush.current(),report:(kind:string)=>report.current(kind)};
}

export function MonitoringNotice({total,fullscreen,failed,proctor}:{total:number;fullscreen:boolean;failed:boolean;proctor?:ProctorState|null}){
 const [error,setError]=useState('');
 if(proctor?.proctored){const left=proctor.warningsAllowed-proctor.warningsUsed;
  // Only the rules this Q bank turned on. Attempts from before rules could be chosen have every rule.
  const has=(rule:string)=>!proctor.rules||proctor.rules.includes(rule);
  const stay=[has('fullscreen_exit')&&'in fullscreen',has('tab_hidden')&&'in this tab',has('second_screen')&&'on one screen'].filter(Boolean).join(', ');
  const breaks=!proctor.rules||proctor.rules.some(r=>r!=='block_copy'&&r!=='watermark');
  return <section className="monitoring-panel proctor-notice" aria-label="Assessment proctoring"><div><strong>Proctored assessment</strong><p className="small muted">{stay&&`Stay ${stay}. `}{breaks&&(left>0?`${left} warning${left===1?'':'s'} left before your account locks. `:'Breaking a rule now locks your account. ')}Off-screen time: <span data-testid="offscreen-time">{duration(total)}</span></p></div>{failed&&<p role="status" className="alert warning">Connection lost. Keep this page open: your answers and proctoring reports will be sent when you are back online.</p>}</section>;}
 return <section className="monitoring-panel" aria-label="Assessment monitoring"><div><strong>Off-screen time: <span data-testid="offscreen-time">{duration(total)}</span></strong><p className="small muted">Time this tab was hidden. Fullscreen changes are logged separately for administrator review. These signals never automatically fail your test.</p></div>{!fullscreen&&<div className="alert warning" role="status"><strong>Fullscreen is off.</strong> Please return to fullscreen to continue focusing on your assessment. Your timer continues.<button className="secondary" onClick={()=>{setError('');void document.documentElement.requestFullscreen().catch(()=>setError('Fullscreen is unavailable or was declined. You can continue; this will be logged.'));}}>Enter fullscreen</button>{error&&<p>{error}</p>}</div>}{failed&&<p role="status" className="alert warning">Monitoring sync is pending. Retrying every 15 seconds. Keep this browser open until your answers and monitoring data are saved.</p>}</section>;
}

const outcomeLabel:Record<string,string>={warning:'Warning',locked:'Locked account',recorded:'Recorded only'};
export function MonitoringReport({id,admin,send,refreshKey}:{id:string;admin:boolean;send:Send;refreshKey:string}){
 const [data,setData]=useState<Summary|null>(null),[error,setError]=useState(false);
 useEffect(()=>{let live=true;const load=()=>void send(`/attempts/${id}/monitoring`).then(s=>{if(live){setData(s);setError(false);}}).catch(()=>{if(live)setError(true);});load();const t=setInterval(load,15000);return()=>{live=false;clearInterval(t);};},[id,refreshKey]);
 return <section className="panel monitoring-panel"><h2>Assessment monitoring</h2>{error&&<p role="status">Monitoring data could not be loaded. Retrying automatically.</p>}{data&&<><p><strong>Recorded off-screen time: {duration(data.offscreenMs)}</strong></p>{data.proctored&&<div className="rule-breaks"><h3>Rule breaks ({data.violations?.filter(v=>v.outcome!=='recorded').length||0})</h3>{data.violations?.length?<div className="table-scroll"><table><thead><tr><th>Time</th><th>Rule</th><th>Result</th></tr></thead><tbody>{data.violations.map(v=><tr key={v.id}><td>{new Date(v.observed_at).toLocaleTimeString()}</td><td>{v.rule}{v.detail?` (${v.detail})`:''}</td><td><span className={`badge ${v.outcome==='locked'?'red':v.outcome==='warning'?'amber':'neutral'}`}>{outcomeLabel[v.outcome]||v.outcome}</span></td></tr>)}</tbody></table></div>:<p className="small muted">No rules broken.</p>}</div>}<p className="small muted">Last received: {data.lastSeen?new Date(data.lastSeen).toLocaleString():'No reports received'}. Browser-reported signals may be incomplete if the browser closes, is suspended, or loses connectivity. Missing reports are not counted as off-screen time. Review signals only; no automatic failure.</p>{admin&&<><p>Fullscreen exits: {data.events?.filter(e=>e.kind==='fullscreen_exit').length||0}</p><details><summary>Timestamped event log ({data.events?.length||0})</summary><div className="table-scroll"><table><thead><tr><th>Observed (UTC)</th><th>Received (UTC)</th><th>Event</th><th>Tab hidden</th><th>Fullscreen</th></tr></thead><tbody>{data.events?.map(e=><tr key={e.id}><td>{new Date(e.observed_at).toISOString()}</td><td>{new Date(e.received_at).toISOString()}</td><td>{e.kind.replaceAll('_',' ')}</td><td>{e.hidden?'Yes':'No'}</td><td>{e.fullscreen?'Yes':'No'}</td></tr>)}</tbody></table></div></details></>}</>}</section>;
}
