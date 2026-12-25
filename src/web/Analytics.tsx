import {useEffect,useRef,useState} from 'react';
import ThemedSelect from './ThemedSelect';
import StudentScores,{StudentFilter} from './StudentScores';
import type {AnalyticsData,AnalyticsFilters} from '../shared/analytics';
import './analytics.css';

const initial:AnalyticsFilters={from:'',to:'',subjectId:'',qbankId:'',studentIds:'',attempts:'all',bucket:'week'};
function savedFilters():AnalyticsFilters{try{const saved=JSON.parse(sessionStorage.getItem('quiznest-analytics-filters-v2')||'{}'),result={...initial};for(const key of Object.keys(initial) as (keyof AnalyticsFilters)[])if(typeof saved[key]==='string')Object.assign(result,{[key]:saved[key]});return result;}catch{return {...initial};}}
const percent=(n:number|null)=>n===null?'—':`${Number(n.toFixed(1))}%`;
const shortDate=(value:string)=>new Date(`${value}T00:00:00Z`).toLocaleDateString(undefined,{month:'short',day:'numeric',year:'2-digit',timeZone:'UTC'});
type Point=AnalyticsData['trend'][number];
function periodNumber(value:string,bucket:AnalyticsFilters['bucket']){const d=new Date(`${value}T00:00:00Z`);return bucket==='month'?d.getUTCFullYear()*12+d.getUTCMonth():d.getTime()/86400000/(bucket==='week'?7:1);}

function SubjectLines({data}:{data:AnalyticsData}){
 const ref=useRef<HTMLDivElement>(null),[width,setWidth]=useState(600),[selected,setSelected]=useState<Point|null>(null);
 useEffect(()=>{const el=ref.current;if(!el)return;const observer=new ResizeObserver(([entry])=>setWidth(Math.max(200,entry.contentRect.width)));observer.observe(el);return()=>observer.disconnect();},[]);
 const subjects=[...new Map(data.trend.map(p=>[p.subjectId,p.subjectName])).entries()].sort((a,b)=>a[1].localeCompare(b[1]));
 const periods=[...new Set(data.trend.map(p=>p.period))].sort(),numbers=periods.map(p=>periodNumber(p,data.filters.bucket));
 let min=Math.min(...numbers),max=Math.max(...numbers);if(min===max){min-=.5;max+=.5;}
 const left=44,right=18,top=15,bottom=42,height=285;
 const x=(p:string)=>left+(periodNumber(p,data.filters.bucket)-min)/(max-min)*(width-left-right),y=(score:number)=>top+(100-score)/100*(height-top-bottom);
 const tickCount=width<460?3:6,ticks=periods.filter((_,i)=>i===0||i===periods.length-1||i%Math.max(1,Math.ceil(periods.length/tickCount))===0);
 const styles=(id:string)=>{const i=Math.max(0,data.options.subjects.findIndex(s=>s.id===id));return {color:`var(--analytics-series-${i%6+1})`,dash:[undefined,'6 3','2 3','8 3 2 3'][Math.floor(i/6)%4]};};
 return <section className="panel analytics-chart" aria-labelledby="subject-trends-title"><div className="section-head"><div><h2 id="subject-trends-title">Subject scores over time</h2><p>Average subject score per attempt · {data.filters.bucket==='week'?'weeks start Monday':data.filters.bucket==='month'?'monthly':'daily'} · UTC</p></div></div>
  <div className="analytics-line-legend">{subjects.map(([id,name])=><span key={id}><svg aria-hidden="true" style={{width:22,height:12,color:styles(id).color}}><line x1="0" y1="6" x2="22" y2="6" stroke="currentColor" strokeWidth="3" strokeDasharray={styles(id).dash}/></svg>{name}</span>)}</div>
  <div ref={ref} className="analytics-line-plot">
   <svg viewBox={`0 0 ${width} ${height}`} style={{width:'100%',height}} role="img" aria-label="Subject-wise average assessment scores over time; exact values are in the data table below.">
    {[0,20,40,60,80,100].map(n=><g key={n}><line className="analytics-gridline" x1={left} y1={y(n)} x2={width-right} y2={y(n)}/><text className="analytics-tick" x={left-9} y={y(n)+4} textAnchor="end">{n}%</text></g>)}
    {ticks.map(p=><text className="analytics-tick" key={p} x={x(p)} y={height-12} textAnchor={periods.length===1?'middle':p===periods[0]?'start':p===periods.at(-1)?'end':'middle'}>{shortDate(p)}</text>)}
    {subjects.map(([id])=>{const points=data.trend.filter(p=>p.subjectId===id);let last:number|null=null;const path=points.map(p=>{const n=periodNumber(p.period,data.filters.bucket),command=last!==null&&n-last<=1.01?'L':'M';last=n;return `${command}${x(p.period)},${y(p.score)}`;}).join(' ');return <g key={id} style={{color:styles(id).color}}><path d={path} fill="none" stroke="currentColor" strokeWidth="2.5" strokeDasharray={styles(id).dash}/>{points.map(p=><circle key={p.period} cx={x(p.period)} cy={y(p.score)} r="4.5" fill="currentColor" stroke="transparent" strokeWidth="16" role="button" tabIndex={0} aria-label={`${p.subjectName}, ${p.period}: ${percent(p.score)}, ${p.attempts} attempts`} onClick={()=>setSelected(p)} onFocus={()=>setSelected(p)} onMouseEnter={()=>setSelected(p)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();setSelected(p);}}}><title>{p.subjectName}: {percent(p.score)} · {p.attempts} attempts · {p.period}</title></circle>)}</g>;})}
   </svg>
  </div>
  <div className="analytics-point-detail" aria-live="polite">{selected?`${selected.subjectName} · ${shortDate(selected.period)} · ${percent(selected.score)} average · ${selected.attempts} attempt${selected.attempts===1?'':'s'}`:periods.length===1?'Only one period has data; further periods will form a trend. Select a point for details.':'Select a point to see its average and attempt count.'}</div>
  <p className="small muted">Each attempt has equal weight within its subject. Missing periods are gaps, not zero scores. These are group averages; learners and test difficulty may differ.</p>
  <details className="analytics-data-table"><summary>View subject trend data</summary><div className="table-scroll"><table><thead><tr><th>Period (UTC)</th>{subjects.map(([id,name])=><th key={id}>{name}</th>)}</tr></thead><tbody>{periods.map(p=><tr key={p}><th scope="row">{p}</th>{subjects.map(([id])=>{const point=data.trend.find(v=>v.period===p&&v.subjectId===id);return <td key={id}>{point?`${percent(point.score)} (${point.attempts} attempt${point.attempts===1?'':'s'})`:'—'}</td>;})}</tr>)}</tbody></table></div></details>
 </section>;
}

function TopicBars({data}:{data:AnalyticsData}){
 return <section className="panel analytics-chart" aria-labelledby="topic-accuracy-title"><div className="section-head"><div><h2 id="topic-accuracy-title">Topic accuracy</h2><p>Lowest accuracy first · correct / questions presented</p></div></div>
  <div className="analytics-bars">{data.topics.map(t=><div className="analytics-bar-row" key={t.id}><div className="analytics-topic-label"><strong>{t.topic}</strong><span>{t.subjectName}</span></div><div className="analytics-bar-track" role="img" aria-label={`${t.subjectName}, ${t.topic}: ${percent(t.accuracy)}, ${t.correct} correct of ${t.total}, ${t.attempts} attempts`}><div className="analytics-bar-fill" style={{width:`${t.accuracy}%`}}/></div><div className="analytics-bar-value"><strong>{percent(t.accuracy)}</strong><span>{t.correct}/{t.total}</span></div></div>)}</div>
  <div className="analytics-bar-scale" aria-hidden="true"><span>0%</span><span>50%</span><span>100%</span></div>
  <p className="small muted">Unanswered questions count in the denominator. Topics from different subjects are kept separate.</p>
 </section>;
}

function LearnerHeatmap({data,onOpenAttempt}:{data:AnalyticsData;onOpenAttempt:(id:string)=>void}){
 const [search,setSearch]=useState(''),[page,setPage]=useState(0),[selection,setSelection]=useState<{learner:string;topic:string}|null>(null);
 const matching=data.learners.filter(l=>`${l.name} ${l.employeeId||''}`.toLocaleLowerCase().includes(search.toLocaleLowerCase())),pageCount=Math.max(1,Math.ceil(matching.length/20)),shown=matching.slice(page*20,(page+1)*20);
 const learner=data.learners.find(l=>l.id===selection?.learner),topic=data.topics.find(t=>t.id===selection?.topic),cell=learner&&selection?learner.cells[selection.topic]:null;
 return <section className="panel analytics-chart" aria-labelledby="learner-heatmap-title"><div className="section-head"><div><h2 id="learner-heatmap-title">Learners × topics</h2><p>Percent correct · select a cell to review the evidence</p></div></div>
  <div className="analytics-heatmap-tools"><input type="search" aria-label="Search analytics learners" placeholder="Search learner or employee ID" value={search} onChange={e=>{setSearch(e.target.value);setPage(0);}}/><span className="small muted">{matching.length} learners</span></div>
  <div className="analytics-heatmap-scroll"><table className="analytics-heatmap"><thead><tr><th scope="col">Learner</th>{data.topics.map(t=><th key={t.id} scope="col"><span>{t.subjectName}</span>{t.topic}</th>)}</tr></thead><tbody>{shown.map(l=><tr key={l.id}><th scope="row"><strong>{l.name}</strong>{l.employeeId&&<small>{l.employeeId}</small>}</th>{data.topics.map(t=>{const c=l.cells[t.id];return <td key={t.id}>{c?<button className={`analytics-cell ${c.accuracy>=80?'high':c.accuracy>=60?'medium':'low'} ${c.total<5?'limited':''}`} aria-pressed={selection?.learner===l.id&&selection.topic===t.id} aria-label={`${l.name}, ${t.subjectName}, ${t.topic}: ${percent(c.accuracy)}, ${c.correct} of ${c.total}${c.total<5?', limited evidence':''}`} onClick={()=>setSelection({learner:l.id,topic:t.id})}><strong>{percent(c.accuracy)}</strong><small>{c.correct}/{c.total}</small></button>:<span className="analytics-no-data" aria-label="No questions presented">—</span>}</td>;})}</tr>)}</tbody></table></div>
  {!matching.length&&<p className="empty-inline">No learners match this search.</p>}
  <div className="analytics-heatmap-footer"><div className="analytics-heatmap-legend"><span><i className="low"/>Below 60%</span><span><i className="medium"/>60–79%</span><span><i className="high"/>80–100%</span><span><i className="limited"/>Fewer than 5 questions</span><span>— No data</span></div>{pageCount>1&&<div className="analytics-pagination"><button className="secondary small-button" disabled={page===0} onClick={()=>setPage(p=>p-1)}>Previous</button><span>{page+1} / {pageCount}</span><button className="secondary small-button" disabled={page+1>=pageCount} onClick={()=>setPage(p=>p+1)}>Next</button></div>}</div>
  {learner&&topic&&cell&&<div className="analytics-cell-detail" role="status"><div><strong>{learner.name} · {topic.subjectName} / {topic.topic}</strong><p>{cell.correct} correct of {cell.total} questions · {percent(cell.accuracy)} · {cell.attempts} attempt{cell.attempts===1?'':'s'}{cell.total<5?' · Limited evidence':''}</p></div><button className="secondary" onClick={()=>onOpenAttempt(cell.lastAttemptId)}>Review latest assessment</button></div>}
  <p className="small muted">Colour bands are guides, not pass/fail decisions. Striped cells have limited evidence.</p>
 </section>;
}

export default function Analytics({load,onOpenAttempt}:{load:(url:string)=>Promise<AnalyticsData>;onOpenAttempt:(id:string)=>void}){
 const [filters,setFilters]=useState<AnalyticsFilters>(savedFilters),[data,setData]=useState<AnalyticsData|null>(null),[options,setOptions]=useState<AnalyticsData['options']>({subjects:[],qbanks:[],students:[]}),[loading,setLoading]=useState(true),[error,setError]=useState(''),[refresh,setRefresh]=useState(0);
 useEffect(()=>{try{sessionStorage.setItem('quiznest-analytics-filters-v2',JSON.stringify(filters));}catch{/* Filters still work when storage is unavailable. */}},[filters]);
 useEffect(()=>{let current=true;setLoading(true);setError('');setData(null);const query=new URLSearchParams(filters);void load(`/admin/analytics?${query}`).then(d=>{if(current){setData(d);setOptions(d.options);}}).catch(e=>{if(current)setError(e.message||'Unable to load analytics.');}).finally(()=>{if(current)setLoading(false);});return()=>{current=false;};},[filters,refresh]);
 function update<K extends keyof AnalyticsFilters>(key:K,value:AnalyticsFilters[K]){setFilters(f=>({...f,[key]:value}));}
 return <div className="analytics-page"><div className="page-heading"><div><p className="eyebrow">UNDERSTAND PERFORMANCE</p><h1>Assessment analytics</h1><p className="muted">Compare student percentages for a test or follow assessments over time.</p></div><button className="secondary" disabled={loading} onClick={()=>setRefresh(n=>n+1)}>Refresh analytics</button></div>
  <section className="panel analytics-filters" aria-label="Analytics filters">
   <label className="field"><span>Subject</span><ThemedSelect ariaLabel="Analytics subject" value={filters.subjectId} onChange={v=>update('subjectId',v)} options={[{value:'',label:'All subjects'},...options.subjects.map(s=>({value:s.id,label:s.name}))]}/></label>
   <label className="field"><span>Q bank</span><ThemedSelect ariaLabel="Analytics Q bank" value={filters.qbankId} onChange={v=>update('qbankId',v)} options={[{value:'',label:'All Q banks'},...options.qbanks.map(b=>({value:b.id,label:b.name}))]}/></label>
   <div className="field"><span>Students</span><StudentFilter students={options.students} value={filters.studentIds} onChange={v=>update('studentIds',v)}/></div>
   <label className="field"><span>Completed from (UTC)</span><input aria-label="Analytics from date" type="date" value={filters.from} onChange={e=>update('from',e.target.value)}/></label>
   <label className="field"><span>Completed through (UTC)</span><input aria-label="Analytics to date" type="date" value={filters.to} onChange={e=>update('to',e.target.value)}/></label>
   <label className="field"><span>Attempts</span><ThemedSelect ariaLabel="Analytics attempts" value={filters.attempts} onChange={v=>update('attempts',v as AnalyticsFilters['attempts'])} options={[{value:'latest',label:'Latest per learner / Q bank'},{value:'first',label:'First per learner / Q bank'},{value:'all',label:'All completed attempts'}]}/></label>
   <label className="field"><span>Subject average interval</span><ThemedSelect ariaLabel="Analytics interval" value={filters.bucket} onChange={v=>update('bucket',v as AnalyticsFilters['bucket'])} options={[{value:'day',label:'Daily'},{value:'week',label:'Weekly'},{value:'month',label:'Monthly'}]}/></label>
   <button className="text-button" onClick={()=>setFilters({...initial})}>Reset filters</button>
  </section>
  {loading&&<div className="panel analytics-loading" role="status">Loading assessment analytics…</div>}
  {error&&<div className="alert error" role="alert">{error} <button className="text-button" onClick={()=>setRefresh(n=>n+1)}>Retry analytics</button></div>}
  {data&&<><div className="analytics-summary"><div className="panel"><span>Included attempts</span><strong>{data.summary.includedAttempts}</strong><small>{data.summary.completedAttempts} completed attempts match the filters</small></div><div className="panel"><span>Learners</span><strong>{data.summary.learners}</strong><small>Distinct learners in the selected attempts</small></div><div className="panel"><span>Question accuracy</span><strong>{percent(data.summary.accuracy)}</strong><small>{data.summary.correct} correct / {data.summary.total} questions presented</small></div></div>
   <p className="small muted analytics-method">Submitted and expired attempts are included. In-progress attempts are excluded. First/latest selection is per learner and Q bank within the active filters.</p>
   {data.summary.unmappedQuestions>0&&<div className="alert warning" role="status">{data.summary.unmappedQuestions} historical question responses cannot be reliably linked to a subject. They are included under “Unmapped historical”.</div>}
   {!data.summary.includedAttempts?<section className="panel empty"><h2>No completed assessments match these filters</h2><p>Adjust the filters or return after learners submit an assessment.</p></section>:<><StudentScores data={data} onOpenAttempt={onOpenAttempt}/><SubjectLines data={data}/><TopicBars data={data}/><LearnerHeatmap data={data} onOpenAttempt={onOpenAttempt}/></>}
  </>}
 </div>;
}
