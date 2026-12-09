import {useEffect,useRef,useState} from 'react';

type Event={id:string;kind:string;observedAt:string;hidden:boolean;fullscreen:boolean;offscreenMs:number};
type Summary={offscreenMs:number;lastSeen?:string;events?:any[]};
type Send=(url:string,method?:string,body?:any)=>Promise<any>;
function eventId(){const bytes=crypto.getRandomValues(new Uint8Array(16));bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;const h=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;}
export const duration=(ms:number)=>`${Math.floor(ms/60000)}m ${Math.floor(ms/1000)%60}s`;

export function useMonitoring(id:string,start:string,end:string,serverNow:string,initialMs:number,enabled:boolean,send:Send){
 const [total,setTotal]=useState(initialMs),[fullscreen,setFullscreen]=useState(!!document.fullscreenElement),[failed,setFailed]=useState(false);
 const flush=useRef<()=>Promise<void>>(async()=>{});
 const cutoff=useRef(Date.parse(end));cutoff.current=Date.parse(end);
 useEffect(()=>{
  if(!enabled){
   const key=`quiznest-monitor-${id}`;
   const retry=async()=>{try{const items:Event[]=JSON.parse(localStorage.getItem(key)||'[]');if(!items.length)return;await send(`/attempts/${id}/monitoring`,'POST',{events:items.slice(0,50)});localStorage.setItem(key,JSON.stringify(items.slice(50)));}catch{/* Retained for the next retry, without changing assessment answers or status. */}};
   void retry();const t=setInterval(()=>void retry(),15000);window.addEventListener('online',retry);return()=>{clearInterval(t);window.removeEventListener('online',retry);};
  }
  const key=`quiznest-monitor-${id}`,offset=Date.parse(serverNow)-Date.now(),started=Date.parse(start);
  let events:Event[]=[];try{events=JSON.parse(localStorage.getItem(key)||'[]');if(!Array.isArray(events))events=[];}catch{events=[];}
  let hidden=document.hidden,last=performance.now(),observed=0,stored=initialMs,stopped=false,inFlight:Promise<void>|null=null;
  const clock=()=>Math.max(started,Math.min(cutoff.current,Date.now()+offset));
  let lastWall=clock();
  function persist(){try{localStorage.setItem(key,JSON.stringify(events));}catch{setFailed(true);}}
  function accrue(){const t=performance.now(),wall=clock();const delta=t-last>30000?0:Math.max(0,Math.min(t-last,wall-lastWall));if(hidden)observed+=delta;last=t;lastWall=wall;setTotal(stored+observed+events.reduce((n,e)=>n+e.offscreenMs,0));}
  function record(kind:string){accrue();events.push({id:eventId(),kind,observedAt:new Date(clock()).toISOString(),hidden:document.hidden,fullscreen:!!document.fullscreenElement,offscreenMs:Math.floor(observed)});observed=0;persist();}
  async function upload():Promise<void>{
   if(inFlight){await inFlight;return;}
   inFlight=(async()=>{try{
    while(events.length){const batch=events.slice(0,50);const result=await send(`/attempts/${id}/monitoring`,'POST',{events:batch});stored=result.offscreenMs;events=events.filter(e=>!batch.some(b=>b.id===e.id));persist();}
    if(!stopped){setFailed(false);accrue();}
   }catch{if(!stopped)setFailed(true);}})();
   await inFlight;inFlight=null;
  }
  flush.current=async()=>{record('checkpoint');await upload();};
  function visibility(){record(document.hidden?'visibility_hidden':'visibility_visible');hidden=document.hidden;void upload();}
  function full(){setFullscreen(!!document.fullscreenElement);record(document.fullscreenElement?'fullscreen_enter':'fullscreen_exit');void upload();}
  function leave(){record('page_leave');void upload();}
  record('monitor_started');if(!document.fullscreenElement)record('fullscreen_not_active');
  void upload();
  const tick=setInterval(accrue,1000),checkpoint=setInterval(()=>{record('checkpoint');void upload();},15000);
  document.addEventListener('visibilitychange',visibility);document.addEventListener('fullscreenchange',full);window.addEventListener('pagehide',leave);window.addEventListener('online',upload);
  return()=>{stopped=true;clearInterval(tick);clearInterval(checkpoint);document.removeEventListener('visibilitychange',visibility);document.removeEventListener('fullscreenchange',full);window.removeEventListener('pagehide',leave);window.removeEventListener('online',upload);record('checkpoint');void upload();};
 },[id,enabled]);
 return {total,fullscreen,failed,flush:()=>flush.current()};
}

export function MonitoringNotice({total,fullscreen,failed}:{total:number;fullscreen:boolean;failed:boolean}){
 const [error,setError]=useState('');
 return <section className="monitoring-panel" aria-label="Assessment monitoring"><div><strong>Off-screen time: <span data-testid="offscreen-time">{duration(total)}</span></strong><p className="small muted">Time this tab was hidden. Fullscreen changes are logged separately for administrator review. These signals never automatically fail your test.</p></div>{!fullscreen&&<div className="alert warning" role="status"><strong>Fullscreen is off.</strong> Please return to fullscreen to continue focusing on your assessment. Your timer continues.<button className="secondary" onClick={()=>{setError('');void document.documentElement.requestFullscreen().catch(()=>setError('Fullscreen is unavailable or was declined. You can continue; this will be logged.'));}}>Enter fullscreen</button>{error&&<p>{error}</p>}</div>}{failed&&<p role="status" className="alert warning">Monitoring sync is pending. Retrying every 15 seconds. Keep this browser open until your answers and monitoring data are saved.</p>}</section>;
}

export function MonitoringReport({id,admin,send,refreshKey}:{id:string;admin:boolean;send:Send;refreshKey:string}){
 const [data,setData]=useState<Summary|null>(null),[error,setError]=useState(false);
 useEffect(()=>{let live=true;const load=()=>void send(`/attempts/${id}/monitoring`).then(s=>{if(live){setData(s);setError(false);}}).catch(()=>{if(live)setError(true);});load();const t=setInterval(load,15000);return()=>{live=false;clearInterval(t);};},[id,refreshKey]);
 return <section className="panel monitoring-panel"><h2>Assessment monitoring</h2>{error&&<p role="status">Monitoring data could not be loaded. Retrying automatically.</p>}{data&&<><p><strong>Recorded off-screen time: {duration(data.offscreenMs)}</strong></p><p className="small muted">Last received: {data.lastSeen?new Date(data.lastSeen).toLocaleString():'No reports received'}. Browser-reported signals may be incomplete if the browser closes, is suspended, or loses connectivity. Missing reports are not counted as off-screen time. Review signals only; no automatic failure.</p>{admin&&<><p>Fullscreen exits: {data.events?.filter(e=>e.kind==='fullscreen_exit').length||0}</p><details><summary>Timestamped event log ({data.events?.length||0})</summary><div className="table-scroll"><table><thead><tr><th>Observed (UTC)</th><th>Received (UTC)</th><th>Event</th><th>Tab hidden</th><th>Fullscreen</th></tr></thead><tbody>{data.events?.map(e=><tr key={e.id}><td>{new Date(e.observed_at).toISOString()}</td><td>{new Date(e.received_at).toISOString()}</td><td>{e.kind.replaceAll('_',' ')}</td><td>{e.hidden?'Yes':'No'}</td><td>{e.fullscreen?'Yes':'No'}</td></tr>)}</tbody></table></div></details></>}</>}</section>;
}
