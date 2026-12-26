import {useEffect,useRef,useState} from 'react';
import ThemedSelect from './ThemedSelect';
import type {AnalyticsData} from '../shared/analytics';

const percent=(n:number)=>`${Number(n.toFixed(1))}%`;
const completed=(s:string)=>new Date(s).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short',timeZone:'UTC'});
type Result=AnalyticsData['results'][number];

export function StudentFilter({students,value,onChange}:{students:AnalyticsData['options']['students'];value:string;onChange:(ids:string)=>void}){
 const [search,setSearch]=useState('');const chosen=new Set(value?value.split(','):[]);
 const matching=students.filter(s=>`${s.name} ${s.employeeId||''}`.toLocaleLowerCase().includes(search.toLocaleLowerCase()));
 const dialog=useRef<HTMLDialogElement>(null);
 const searchInput=useRef<HTMLInputElement>(null);
 const summary=chosen.size?`${chosen.size} student${chosen.size===1?'':'s'} selected`:'All students';
 const close=()=>dialog.current?.close();
 return <>
  <div className="tsel">
   <button type="button" className="tsel-trigger" aria-label="Choose analytics students" aria-haspopup="dialog"
    onClick={()=>{dialog.current?.showModal();searchInput.current?.focus();}}>
    <span className="tsel-value">{summary}</span>
    <svg className="tsel-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
   </button>
  </div>
  <dialog ref={dialog} className="analytics-student-picker" aria-label="Choose students" onClose={()=>setSearch('')}>
   <div className="modal-head"><h2>Choose students</h2><button type="button" className="icon-button" aria-label="Close dialog" onClick={close}>×</button></div>
   <input ref={searchInput} type="search" aria-label="Find students to include" placeholder="Search name or employee ID" value={search} onChange={e=>setSearch(e.target.value)}/>
   <div className="student-picker-summary">
    <span aria-live="polite">{summary}</span>
    <button type="button" className="text-button" disabled={!chosen.size} onClick={()=>onChange('')}>Include all students</button>
   </div>
   <div className="analytics-student-options">
    {matching.map(s=><label key={s.id}>
     <input type="checkbox" aria-label={`Include ${s.name}${s.employeeId?` (${s.employeeId})`:''}`} checked={chosen.has(s.id)} onChange={e=>{
      const next=new Set(chosen);
      if(e.target.checked)next.add(s.id);else next.delete(s.id);
      onChange([...next].join(','));
     }}/>
     <span>{s.name}{s.employeeId&&<small>{s.employeeId}</small>}</span>
    </label>)}
    {!matching.length&&<p className="small muted">{students.length?'No students match your search.':'No students have completed assessments.'}</p>}
   </div>
   <div className="student-picker-footer"><p className="small muted">No selection includes everyone.</p><button type="button" onClick={close}>Done</button></div>
  </dialog>
 </>;
}

function Timeline({data,onSelect}:{data:AnalyticsData;onSelect:(r:Result)=>void}){
 const ref=useRef<HTMLDivElement>(null),[width,setWidth]=useState(600);
 useEffect(()=>{if(!ref.current)return;const observer=new ResizeObserver(([e])=>setWidth(Math.max(200,e.contentRect.width)));observer.observe(ref.current);return()=>observer.disconnect();},[]);
 const students=data.options.students.filter(s=>data.results.some(r=>r.userId===s.id));
 const times=[...new Set(data.results.map(r=>Date.parse(r.completedAt)))].sort((a,b)=>a-b);
 let min=times[0],max=times[times.length-1];if(min===max){min-=3600000;max+=3600000;}
 const left=44,right=20,top=16,height=300,bottom=52;
 const x=(s:string)=>left+(Date.parse(s)-min)/(max-min)*(width-left-right),y=(n:number)=>top+(100-n)/100*(height-top-bottom);
 const style=(id:string)=>{const index=Math.max(0,data.options.students.findIndex(s=>s.id===id));return {color:`var(--analytics-series-${index%6+1})`,dash:[undefined,'6 3','2 3','8 3 2 3'][Math.floor(index/6)%4]};};
 const sameDay=new Date(times[0]).toISOString().slice(0,10)===new Date(times.at(-1)!).toISOString().slice(0,10);
 const label=(t:number)=>new Date(t).toLocaleString(undefined,sameDay?{hour:'2-digit',minute:'2-digit',second:'2-digit',timeZone:'UTC'}:{month:'short',day:'numeric',year:'2-digit',timeZone:'UTC'});
 // Several students can finish minutes apart. Label each date once and leave
 // enough pixel space between ticks, while keeping every point's exact time.
 const dates=new Set<string>(),candidates=times.filter(t=>{const key=label(t);if(dates.has(key))return false;dates.add(key);return true;}),ticks=[candidates[0]],last=candidates.at(-1)!;
 const minGap=width<460?105:145,position=(t:number)=>x(new Date(t).toISOString());
 for(const t of candidates.slice(1,-1))if(position(t)-position(ticks.at(-1)!)>=minGap&&position(last)-position(t)>=minGap)ticks.push(t);
 if(last!==ticks[0]&&position(last)-position(ticks.at(-1)!)>=minGap)ticks.push(last);
 return <><div className="student-score-legend">{students.map(s=><span key={s.id}><svg aria-hidden="true" style={{width:22,height:12,color:style(s.id).color}}><line x1="0" y1="6" x2="22" y2="6" stroke="currentColor" strokeWidth="3" strokeDasharray={style(s.id).dash}/></svg>{s.name}{s.employeeId?` (${s.employeeId})`:''}</span>)}</div>
 <div ref={ref} className="student-score-plot"><svg viewBox={`0 0 ${width} ${height}`} style={{width:'100%',height}} role="img" aria-label="Student percentages by assessment completion time; each point is one assessment. Exact scores are in the assessment results table.">
  {[0,20,40,60,80,100].map(n=><g key={n}><line className="analytics-gridline" x1={left} y1={y(n)} x2={width-right} y2={y(n)}/><text className="analytics-tick" x={left-9} y={y(n)+4} textAnchor="end">{n}%</text></g>)}
  {ticks.map((t,i)=><text key={t} className="analytics-tick" x={x(new Date(t).toISOString())} y={height-20} textAnchor={ticks.length===1?'middle':i===0?'start':i===ticks.length-1?'end':'middle'}>{label(t)}</text>)}
  {students.map(s=>{const rows=data.results.filter(r=>r.userId===s.id);return <g key={s.id} style={{color:style(s.id).color}}><path d={rows.map((r,i)=>`${i?'L':'M'}${x(r.completedAt)},${y(r.score)}`).join(' ')} fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray={style(s.id).dash}/>{rows.map(r=><circle key={r.id} cx={x(r.completedAt)} cy={y(r.score)} r="4.5" fill="currentColor" stroke="transparent" strokeWidth="14" tabIndex={0} role="button" aria-label={`${r.name}, ${r.qbankName}, ${r.completedAt}: ${percent(r.score)}, ${r.correct} of ${r.total}`} onClick={()=>onSelect(r)} onFocus={()=>onSelect(r)} onMouseEnter={()=>onSelect(r)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();onSelect(r);}}}><title>{r.name} · {r.qbankName} · {completed(r.completedAt)} UTC · {percent(r.score)}</title></circle>)}</g>;})}
 </svg></div><p className="small muted">One line per student connects their observed assessments, even when tests are days apart. Each point is an exact assessment score; no daily averages or invented scores. Test difficulty can differ. Students with one assessment have one point.</p>{students.length>8&&<p className="small muted">Many students are shown. Select a student or a smaller group above for a clearer timeline.</p>}</>;
}

export function ResultsTable({data,onOpenAttempt}:{data:AnalyticsData;onOpenAttempt:(id:string)=>void}){
 const [sort,setSort]=useState('date'),[page,setPage]=useState(0);
 const rows=[...data.results].sort((a,b)=>sort==='score'?b.score-a.score||a.name.localeCompare(b.name):sort==='student'?a.name.localeCompare(b.name)||b.completedAt.localeCompare(a.completedAt):b.completedAt.localeCompare(a.completedAt)||a.name.localeCompare(b.name)),pages=Math.max(1,Math.ceil(rows.length/20)),shown=rows.slice(page*20,(page+1)*20);
 return <details className="analytics-results"><summary>View results table ({rows.length})</summary><label className="field"><span>Results order</span><ThemedSelect ariaLabel="Student results order" value={sort} onChange={v=>{setSort(v);setPage(0);}} options={[{value:'date',label:'Newest first'},{value:'student',label:'Student name'},{value:'score',label:'Highest percentage'}]}/></label><div className="table-scroll student-results-table"><table><thead><tr><th scope="col">Student</th><th scope="col">Q bank</th><th scope="col">Completed (UTC)</th><th scope="col">Percentage</th><th scope="col">Correct / total</th><th scope="col">Review</th></tr></thead><tbody>{shown.map(r=><tr key={r.id}><th scope="row">{r.name}{r.employeeId&&<small>{r.employeeId}</small>}</th><td>{r.qbankName}</td><td>{completed(r.completedAt)}</td><td><strong>{percent(r.score)}</strong></td><td>{r.correct}/{r.total}</td><td><button className="text-button" aria-label={`Review ${r.name}, ${r.qbankName}, ${r.completedAt}`} onClick={()=>onOpenAttempt(r.id)}>Review</button></td></tr>)}</tbody></table></div>{pages>1&&<div className="analytics-pagination"><button className="secondary small-button" disabled={page===0} onClick={()=>setPage(p=>p-1)}>Previous results</button><span>{page+1} / {pages}</span><button className="secondary small-button" disabled={page+1>=pages} onClick={()=>setPage(p=>p+1)}>Next results</button></div>}</details>;
}

export default function StudentScores({data,onOpenAttempt}:{data:AnalyticsData;onOpenAttempt:(id:string)=>void}){
 const [selected,setSelected]=useState<Result|null>(null);
 return <section className="panel analytics-chart student-scores" aria-labelledby="student-scores-title"><div className="section-head"><div><h2 id="student-scores-title">Progress over time</h2><p>{data.filters.subjectId?data.options.subjects.find(s=>s.id===data.filters.subjectId)?.name:'Whole assessment'} · exact percentages at completion · UTC</p></div></div><Timeline data={data} onSelect={setSelected}/>{selected&&<div className="analytics-cell-detail" role="status"><div><strong>{selected.name} · {selected.qbankName} · {percent(selected.score)}</strong><p>{completed(selected.completedAt)} UTC · {selected.correct}/{selected.total} correct</p></div><button className="secondary" onClick={()=>onOpenAttempt(selected.id)}>Review selected assessment</button></div>}<ResultsTable data={data} onOpenAttempt={onOpenAttempt}/></section>;
}
