import {demand} from './domain.js';
export const monitorKinds=['checkpoint','visibility_hidden','visibility_visible','fullscreen_enter','fullscreen_exit','fullscreen_not_active','page_leave','monitor_started'] as const;
export function validateMonitorEvents(value:unknown,start:number,end:number){
 demand(Array.isArray(value)&&value.length>0&&value.length<=50,'Send 1–50 monitoring events.');
 return value.map((e:any)=>{
  demand(e&&typeof e.id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(e.id),'Invalid monitoring event ID.');
  demand(monitorKinds.includes(e.kind)&&typeof e.hidden==='boolean'&&typeof e.fullscreen==='boolean','Invalid monitoring state.');
  const at=Date.parse(e.observedAt);
  demand(Number.isFinite(at)&&at>=start&&at<=end+2000,'Monitoring timestamp is outside this assessment.');
  demand(Number.isInteger(e.offscreenMs)&&e.offscreenMs>=0&&e.offscreenMs<=end-start,'Invalid off-screen duration.');
  return {...e,observedAt:new Date(Math.min(at,end)).toISOString()};
 });
}
