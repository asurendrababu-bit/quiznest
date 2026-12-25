import {useEffect,useRef,useState} from 'react';
import ThemedSelect from './ThemedSelect';
import type {AnalyticsData} from '../shared/analytics';

const percent=(n:number)=>`${Number(n.toFixed(1))}%`;
const completed=(s:string)=>new Date(s).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short',timeZone:'UTC'});
type Result=AnalyticsData['results'][number];

export function StudentFilter({students,value,onChange}:{students:AnalyticsData['options']['students'];value:string;onChange:(ids:string)=>void}){
 const [search,setSearch]=useState('');const chosen=new Set(value?value.split(','):[]);
 const matching=students.filter(s=>`${s.name} ${s.employeeId||''}`.toLocaleLowerCase().includes(search.toLocaleLowerCase()));
 return <details className="analytics-student-filter"><summary aria-label="Choose analytics students">{chosen.size?`${chosen.size} student${chosen.size===1?'':'s'} selected`:'All students'}</summary><div className="analytics-student-picker"><input type="search" aria-label="Find students to include" placeholder="Search name or employee ID" value={search} onChange={e=>setSearch(e.target.value)}/><button type="button" className="text-button" onClick={()=>onChange('')}>Include all students</button><div className="analytics-student-options">{matching.map(s=><label key={s.id}><input type="checkbox" aria-label={`Include ${s.name}${s.employeeId?` (${s.employeeId})`:''}`} checked={chosen.has(s.id)} onChange={e=>{const next=new Set(chosen);if(e.target.checked)next.add(s.id);else next.delete(s.id);onChange([...next].join(','));}}/><span>{s.name}{s.employeeId&&<small>{s.employeeId}</small>}</span></label>)}{!matching.length&&<p className="small muted">No students with completed assessments match.</p>}</div><p className="small muted">Select one student or a group. No selection includes everyone.</p></div></details>;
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

export default function StudentScores({data,onOpenAttempt}:{data:AnalyticsData;onOpenAttempt:(id:string)=>void}){
 const [mode,setMode]=useState('auto'),[selected,setSelected]=useState<Result|null>(null),[sort,setSort]=useState('date'),[page,setPage]=useState(0);
 const repeated=new Set(data.results.map(r=>r.userId)).size<data.results.length,timeline=mode==='timeline'||mode==='auto'&&repeated;
 const rows=[...data.results].sort((a,b)=>sort==='score'?b.score-a.score||a.name.localeCompare(b.name):sort==='student'?a.name.localeCompare(b.name)||b.completedAt.localeCompare(a.completedAt):b.completedAt.localeCompare(a.completedAt)||a.name.localeCompare(b.name));
 const pages=Math.max(1,Math.ceil(rows.length/20)),shown=rows.slice(page*20,(page+1)*20);
 const scope=data.filters.subjectId?data.options.subjects.find(s=>s.id===data.filters.subjectId)?.name||'Selected subject':'Whole assessment';
 return <section className="panel analytics-chart student-scores" aria-labelledby="student-scores-title"><div className="section-head"><div><h2 id="student-scores-title">Student assessment scores</h2><p>{scope} · each student’s percentage for each completed test</p></div></div>
  <div className="student-score-controls"><label className="field"><span>Score view</span><ThemedSelect ariaLabel="Student score view" value={mode} onChange={v=>{setMode(v);setSelected(null);}} options={[{value:'auto',label:'Automatic'},{value:'comparison',label:'Compare students'},{value:'timeline',label:'Student timeline'}]}/></label><label className="field"><span>Results order</span><ThemedSelect ariaLabel="Student results order" value={sort} onChange={v=>{setSort(v);setPage(0);}} options={[{value:'date',label:'Newest first'},{value:'student',label:'Student name'},{value:'score',label:'Highest percentage'}]}/></label></div>
  {timeline?<Timeline data={data} onSelect={setSelected}/>:<><p className="small muted">Compare individual assessment percentages. Switch to Student timeline to follow a student across repeated tests.</p><div className="student-comparison-bars">{shown.map(r=><button key={r.id} className="secondary student-comparison-row" onClick={()=>setSelected(r)} aria-label={`Inspect ${r.name}, ${r.qbankName}: ${percent(r.score)}`}><span><strong>{r.name}</strong><small>{r.qbankName} · {completed(r.completedAt)} UTC</small></span><span className="analytics-bar-track"><span className="analytics-bar-fill" style={{width:`${r.score}%`,display:'block'}}/></span><strong>{percent(r.score)}</strong></button>)}</div></>}
  {selected&&<div className="analytics-cell-detail" role="status"><div><strong>{selected.name} · {selected.qbankName} · {percent(selected.score)}</strong><p>{completed(selected.completedAt)} UTC · {selected.correct}/{selected.total} correct · {scope}</p></div><button className="secondary" onClick={()=>onOpenAttempt(selected.id)}>Review selected assessment</button></div>}
  <h3>Assessment results</h3><p className="small muted">{data.results.length} assessment{data.results.length===1?'':'s'} · {data.filters.subjectId?'Percentages use only questions from the selected subject.':'Percentages use every question in each assessment.'} Unanswered questions count in the denominator. Completion dates are UTC.</p>
  <div className="table-scroll student-results-table"><table><thead><tr><th scope="col">Student</th><th scope="col">Q bank</th><th scope="col">Subjects</th><th scope="col">Completed (UTC)</th><th scope="col">Percentage</th><th scope="col">Correct / total</th><th scope="col">Status</th><th scope="col">Review</th></tr></thead><tbody>{shown.map(r=><tr key={r.id}><th scope="row">{r.name}{r.employeeId&&<small>{r.employeeId}</small>}</th><td>{r.qbankName}</td><td>{r.subjects.map(s=>s.name).join(', ')}</td><td>{completed(r.completedAt)}</td><td><strong>{percent(r.score)}</strong></td><td>{r.correct}/{r.total}</td><td>{r.status==='expired'?'Time expired':'Submitted'}</td><td><button className="text-button" aria-label={`Review ${r.name}, ${r.qbankName}, ${r.completedAt}`} onClick={()=>onOpenAttempt(r.id)}>Review</button></td></tr>)}</tbody></table></div>
  {pages>1&&<div className="analytics-pagination"><button className="secondary small-button" disabled={page===0} onClick={()=>setPage(p=>p-1)}>Previous results</button><span>{page+1} / {pages}</span><button className="secondary small-button" disabled={page+1>=pages} onClick={()=>setPage(p=>p+1)}>Next results</button></div>}
 </section>;
}
