import {useEffect,useRef,useState,type ReactNode} from 'react';
import type {Lock} from './Monitoring';

/** Chrome and Edge report whether the device has more than one screen. Other browsers leave it undefined. */
export const screenExtended=()=>(window.screen as Screen&{isExtended?:boolean}).isExtended===true;
export const fullscreenSupported=()=>!!document.fullscreenEnabled;
/** In fullscreen the window fills the screen, unless it shares the screen (macOS Split View) or something shrank it. */
function splitScreen(){
 if(!document.fullscreenElement)return false;
 // Both sizes must be small. Page zoom changes only the inner size; some headless browsers report only the outer size wrongly.
 const w=Math.max(window.outerWidth,window.innerWidth),h=Math.max(window.outerHeight,window.innerHeight);
 return w<window.screen.width*0.8||h<window.screen.height*0.8;
}

/**
 * Browser-side proctoring for a learner's open proctored attempt.
 * - While `enabled`: blocks copying, pasting, the context menu, printing and developer shortcuts (logging each), and
 *   keeps the screen awake so an idle display does not hide the page.
 * - While `watching` (this tab holds the attempt and the account is unlocked): reports focus lost to another window,
 *   split screen, and a second screen being connected. Tab switches and fullscreen exits are reported by useMonitoring.
 * These are deterrents a determined learner with developer tools can bypass, not proof of anything.
 */
export function useProctorGuards(enabled:boolean,watching:boolean,report:(kind:string)=>void){
 const [extended,setExtended]=useState(screenExtended),[split,setSplit]=useState(splitScreen);
 const reportRef=useRef(report),watchRef=useRef(watching);reportRef.current=report;watchRef.current=watching;
 useEffect(()=>{
  if(!enabled)return;
  const send=(kind:string)=>{if(watchRef.current)reportRef.current(kind);};
  const last=new Map<string,number>();
  const note=(kind:string)=>{const now=Date.now();if(now-(last.get(kind)||0)<3000)return;last.set(kind,now);reportRef.current(kind);};
  const block=(kind:string)=>(e:Event)=>{e.preventDefault();note(kind);};
  const copy=block('copy_blocked'),paste=block('paste_blocked'),menu=block('menu_blocked');
  const quiet=(e:Event)=>{if(!(e.target instanceof HTMLInputElement))e.preventDefault();};
  function key(e:KeyboardEvent){
   const k=e.key.toLowerCase(),mod=e.ctrlKey||e.metaKey;
   const devtools=e.key==='F12'||mod&&e.shiftKey&&['i','j','c'].includes(k)||e.metaKey&&e.altKey&&['i','j','c','u'].includes(k);
   const kind=devtools?'shortcut_blocked':!mod||e.altKey?null:k==='p'?'print_blocked':['c','x','a'].includes(k)?'copy_blocked':k==='v'?'paste_blocked':['s','u'].includes(k)?'shortcut_blocked':null;
   if(kind){e.preventDefault();note(kind);}
  }
  const screenshot=(e:KeyboardEvent)=>{if(e.key==='PrintScreen')note('shortcut_blocked');};
  const printing=()=>note('print_blocked');
  // Focus moving to another window or app, without the tab being hidden, for more than 3 seconds.
  let focusTimer=0,lost=false;
  const blur=()=>{clearTimeout(focusTimer);focusTimer=window.setTimeout(()=>{if(!document.hasFocus()&&!document.hidden){lost=true;send('focus_lost');}},3000);};
  const focus=()=>{clearTimeout(focusTimer);if(lost){lost=false;send('focus_returned');}};
  const hidden=()=>{if(document.hidden)clearTimeout(focusTimer);else void wake();};
  let resizeTimer=0,wasSplit=splitScreen();
  const resize=()=>{clearTimeout(resizeTimer);resizeTimer=window.setTimeout(()=>{const now=splitScreen();setSplit(now);if(now&&!wasSplit)send('split_screen');wasSplit=now;},1000);};
  const scr=window.screen as Screen&EventTarget;let wasExtended=screenExtended();
  const screens=()=>{const now=screenExtended();setExtended(now);if(now&&!wasExtended)send('second_screen');wasExtended=now;};
  let sentinel:{release:()=>Promise<void>}|null=null;
  async function wake(){try{const lock=(navigator as Navigator&{wakeLock?:{request:(t:'screen')=>Promise<{release:()=>Promise<void>}>}}).wakeLock;if(lock&&document.visibilityState==='visible')sentinel=await lock.request('screen');}catch{/* Not allowed or unsupported: the page still works. */}}
  void wake();document.body.classList.add('proctored-attempt');
  const listeners:[EventTarget,string,EventListener][]=[[document,'copy',copy],[document,'cut',copy],[document,'paste',paste],[document,'contextmenu',menu],[document,'selectstart',quiet],[document,'dragstart',quiet],
   [document,'keydown',key as EventListener],[document,'keyup',screenshot as EventListener],[window,'beforeprint',printing],[window,'blur',blur],[window,'focus',focus],[document,'visibilitychange',hidden],
   [window,'resize',resize],[document,'fullscreenchange',resize],[scr,'change',screens]];
  for(const [target,type,fn] of listeners)target.addEventListener(type,fn);
  return()=>{for(const [target,type,fn] of listeners)target.removeEventListener(type,fn);clearTimeout(focusTimer);clearTimeout(resizeTimer);document.body.classList.remove('proctored-attempt');void sentinel?.release().catch(()=>{});};
 },[enabled]);
 return {extended,split};
}

function Gate({tone='brand',title,children,action}:{tone?:'brand'|'danger';title:string;children:ReactNode;action?:ReactNode}){
 return <section className={`panel proctor-gate proctor-gate-${tone}`} role="alert"><span className="proctor-gate-icon" aria-hidden="true">{tone==='danger'?'!':'i'}</span><h2>{title}</h2>{children}{action&&<div className="proctor-gate-actions">{action}</div>}</section>;
}
export function LockedGate({lock,children}:{lock:Lock;children?:ReactNode}){
 return <Gate tone="danger" title="Your account is locked"><p className="lock-reason">{lock.reason}</p><p className="small muted">Locked {new Date(lock.lockedAt).toLocaleString()}{lock.automatic===false?' by an administrator':''}.</p><p>Ask your administrator to unlock your account. Any assessment you have open stays open and its timer keeps running. This page continues by itself once you are unlocked.</p>{children}</Gate>;
}
export function BusyGate({onRetry}:{onRetry:()=>void}){
 return <Gate title="This assessment is open somewhere else" action={<button className="secondary" onClick={onRetry}>Check now</button>}><p>It can only be open in one tab on one device. Close it in the other tab or device to continue here. Opening it in two places is a rule break.</p><p className="small muted">Checking again every few seconds…</p></Gate>;
}
export function FullscreenGate({onEnter,error}:{onEnter:()=>void;error:string}){
 return <Gate title="Return to fullscreen to continue" action={<button onClick={onEnter}>Enter fullscreen</button>}><p>This assessment is proctored. Your questions are hidden until QuizNest fills your screen. Your timer keeps running.</p>{error&&<p className="invalid">{error}</p>}</Gate>;
}
export function ScreenGate(){
 return <Gate title="Disconnect your second screen"><p>This assessment allows one screen. Unplug or turn off mirroring to any other display. Your questions come back as soon as only one screen is connected. Your timer keeps running.</p></Gate>;
}
export function SplitGate(){
 return <Gate title="Make QuizNest fill your screen"><p>Close split screen or anything sharing the screen with QuizNest. Your questions come back when QuizNest fills the screen. Your timer keeps running.</p></Gate>;
}
export function WarningDialog({rule,left,onClose}:{rule:string;left:number;onClose:()=>void}){
 const ref=useRef<HTMLDialogElement>(null);useEffect(()=>{ref.current?.showModal();return()=>ref.current?.close();},[]);
 return <dialog ref={ref} className="proctor-warning" onCancel={e=>{e.preventDefault();onClose();}} aria-labelledby="proctor-warning-title"><h2 id="proctor-warning-title">Warning: {rule.toLowerCase()}</h2><p>This assessment is proctored. {left>0?`You have ${left} warning${left===1?'':'s'} left. After that, breaking a rule locks your account.`:'The next rule you break locks your account.'}</p><div className="modal-actions"><button onClick={onClose}>I understand</button></div></dialog>;
}
const xml=(text:string)=>text.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'})[c]!);
/** A faint, repeated name and phone over the questions, so photos and screenshots show who took them. */
export function Watermark({text}:{text:string}){
 const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="340" height="190"><text x="170" y="100" text-anchor="middle" transform="rotate(-22 170 95)" fill="rgba(128,128,128,0.17)" font-family="system-ui,sans-serif" font-size="15" font-weight="600">${xml(text)}</text></svg>`;
 return <div className="watermark" aria-hidden="true" style={{backgroundImage:`url("data:image/svg+xml,${encodeURIComponent(svg)}")`}}/>;
}
