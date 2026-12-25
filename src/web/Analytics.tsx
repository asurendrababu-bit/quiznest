import {useEffect,useState} from 'react';
import ThemedSelect from './ThemedSelect';
import StudentScores,{StudentFilter,ResultsTable} from './StudentScores';
import type {AnalyticsData,AnalyticsFilters} from '../shared/analytics';
import './analytics.css';

const percent=(n:number|null)=>n===null?'—':`${Number(n.toFixed(1))}%`;
function TopicBars({data}:{data:AnalyticsData}){
 return <section className="panel analytics-chart" aria-labelledby="topic-accuracy-title"><div className="section-head"><div><h2 id="topic-accuracy-title">Topic accuracy</h2><p>Lowest accuracy first · correct / questions presented</p></div></div>
  <div className="analytics-bars">{data.topics.map(t=><div className="analytics-bar-row" key={t.id}><div className="analytics-topic-label"><strong>{t.topic}</strong><span>{t.subjectName}</span></div><div className="analytics-bar-track" role="img" aria-label={`${t.subjectName}, ${t.topic}: ${percent(t.accuracy)}, ${t.correct} correct of ${t.total}, ${t.attempts} attempts`}><div className="analytics-bar-fill" style={{width:`${t.accuracy}%`}}/></div><div className="analytics-bar-value"><strong>{percent(t.accuracy)}</strong><span>{t.correct}/{t.total}</span></div></div>)}</div>
  <div className="analytics-bar-scale" aria-hidden="true"><span>0%</span><span>50%</span><span>100%</span></div>
  <p className="small muted">Unanswered questions count in the denominator. Topics from different subjects are kept separate.</p>
 </section>;
}

function LearnerHeatmap({data,onOpenAttempt,onTrack}:{data:AnalyticsData;onOpenAttempt:(id:string)=>void;onTrack:(id:string)=>void}){
 const [search,setSearch]=useState(''),[page,setPage]=useState(0),[selection,setSelection]=useState<{learner:string;topic:string}|null>(null);
 const matching=data.learners.filter(l=>`${l.name} ${l.employeeId||''}`.toLocaleLowerCase().includes(search.toLocaleLowerCase())),pageCount=Math.max(1,Math.ceil(matching.length/20)),shown=matching.slice(page*20,(page+1)*20);
 const totals=(id:string)=>{const rows=data.results.filter(r=>r.userId===id),correct=rows.reduce((n,r)=>n+r.correct,0),total=rows.reduce((n,r)=>n+r.total,0);return {correct,total,accuracy:total?correct/total*100:0,attempts:rows.length,lastAttemptId:rows.at(-1)?.id||''};};
 const learner=data.learners.find(l=>l.id===selection?.learner),topic=data.topics.find(t=>t.id===selection?.topic),cell=learner&&selection?(selection.topic==='overall'?totals(learner.id):learner.cells[selection.topic]):null;
 return <section className="panel analytics-chart" aria-labelledby="learner-heatmap-title"><div className="section-head"><div><h2 id="learner-heatmap-title">Students × topics</h2><p>{data.options.subjects.find(s=>s.id===data.filters.subjectId)?.name} · select a score for details</p></div></div>
  <div className="analytics-heatmap-tools"><input type="search" aria-label="Search analytics learners" placeholder="Search learner or employee ID" value={search} onChange={e=>{setSearch(e.target.value);setPage(0);}}/><span className="small muted">{matching.length} learners</span></div>
  <div className="analytics-heatmap-scroll"><table className="analytics-heatmap"><thead><tr><th scope="col">Student</th>{data.topics.map(t=><th key={t.id} scope="col">{t.topic}</th>)}<th scope="col">Overall<span>Selected subject</span></th></tr></thead><tbody>{shown.map(l=>{const overall=totals(l.id);return <tr key={l.id}><th scope="row"><strong>{l.name}</strong>{l.employeeId&&<small>{l.employeeId}</small>}</th>{data.topics.map(t=>{const c=l.cells[t.id];return <td key={t.id}>{c?<button className={`analytics-cell ${c.accuracy>=80?'high':c.accuracy>=60?'medium':'low'} ${c.total<5?'limited':''}`} aria-pressed={selection?.learner===l.id&&selection.topic===t.id} aria-label={`${l.name}, ${t.subjectName}, ${t.topic}: ${percent(c.accuracy)}, ${c.correct} of ${c.total}${c.total<5?', limited evidence':''}`} onClick={()=>setSelection({learner:l.id,topic:t.id})}><strong>{percent(c.accuracy)}</strong><small>{c.correct}/{c.total}</small></button>:<span className="analytics-no-data" aria-label="No questions presented">—</span>}</td>;})}<td><button className={`analytics-cell ${overall.accuracy>=80?'high':overall.accuracy>=60?'medium':'low'}`} aria-label={`${l.name}, overall: ${percent(overall.accuracy)}, ${overall.correct} of ${overall.total}`} aria-pressed={selection?.learner===l.id&&selection.topic==='overall'} onClick={()=>setSelection({learner:l.id,topic:'overall'})}><strong>{percent(overall.accuracy)}</strong><small>{overall.correct}/{overall.total}</small></button></td></tr>;})}</tbody></table></div>
  {!matching.length&&<p className="empty-inline">No learners match this search.</p>}
  <div className="analytics-heatmap-footer"><div className="analytics-heatmap-legend"><span><i className="low"/>Below 60%</span><span><i className="medium"/>60–79%</span><span><i className="high"/>80–100%</span><span><i className="limited"/>Fewer than 5 questions</span><span>— No data</span></div>{pageCount>1&&<div className="analytics-pagination"><button className="secondary small-button" disabled={page===0} onClick={()=>setPage(p=>p-1)}>Previous</button><span>{page+1} / {pageCount}</span><button className="secondary small-button" disabled={page+1>=pageCount} onClick={()=>setPage(p=>p+1)}>Next</button></div>}</div>
  {learner&&cell&&<div className="analytics-cell-detail" role="status"><div><strong>{learner.name} · {topic?`${topic.subjectName} / ${topic.topic}`:'Overall selected subject'}</strong><p>{cell.correct} correct of {cell.total} questions · {percent(cell.accuracy)} · {cell.attempts} attempt{cell.attempts===1?'':'s'}{cell.total<5?' · Limited evidence':''}</p></div><div className="heading-actions"><button className="secondary" onClick={()=>onOpenAttempt(cell.lastAttemptId)}>Review latest assessment</button><button className="secondary" onClick={()=>onTrack(learner.id)}>Track student progress</button></div></div>}
  <p className="small muted">Colour bands are guides, not pass/fail decisions. Striped cells have limited evidence.</p>
 </section>;
}

type Tab='results'|'progress';
const defaults=(tab:Tab):AnalyticsFilters=>({from:'',to:'',subjectId:'',qbankId:'',studentIds:'',attempts:tab==='results'?'latest':'all',bucket:'week'});
function restore(){const state={tab:'results' as Tab,results:defaults('results'),progress:defaults('progress')};try{const saved=JSON.parse(sessionStorage.getItem('quiznest-analytics-v3')||'{}');if(saved.tab==='progress')state.tab='progress';for(const tab of ['results','progress'] as Tab[])for(const key of Object.keys(state[tab]) as (keyof AnalyticsFilters)[])if(typeof saved[tab]?.[key]==='string')Object.assign(state[tab],{[key]:saved[tab][key]});}catch{/* Use defaults. */}return state;}

export default function Analytics({load,onOpenAttempt}:{load:(url:string)=>Promise<AnalyticsData>;onOpenAttempt:(id:string)=>void}){
 const [state,setState]=useState(restore),[data,setData]=useState<AnalyticsData|null>(null),[options,setOptions]=useState<AnalyticsData['options']>({subjects:[],qbanks:[],students:[]}),[loading,setLoading]=useState(true),[error,setError]=useState(''),[refresh,setRefresh]=useState(0);
 const tab=state.tab,filters=state[tab],needsSubject=tab==='results'&&!filters.subjectId;
 useEffect(()=>{try{sessionStorage.setItem('quiznest-analytics-v3',JSON.stringify(state));}catch{/* Storage is optional. */}},[state]);
 useEffect(()=>{let current=true;setLoading(true);setError('');setData(null);void load(`/admin/analytics?${new URLSearchParams(filters)}`).then(d=>{if(current){setData(d);setOptions(d.options);}}).catch(e=>{if(current)setError(e.message||'Unable to load analytics.');}).finally(()=>{if(current)setLoading(false);});return()=>{current=false;};},[filters,refresh]);
 const update=(key:keyof AnalyticsFilters,value:string)=>setState(s=>({...s,[tab]:{...s[tab],[key]:value}}));
 const switchTab=(value:Tab)=>setState(s=>({...s,tab:value}));
 const track=(id:string)=>setState(s=>({...s,tab:'progress',progress:{...s.results,studentIds:id,attempts:'all'}}));
 return <div className="analytics-page"><div className="page-heading"><div><p className="eyebrow">UNDERSTAND PERFORMANCE</p><h1>Assessment analytics</h1><p className="muted">Review test results or follow a student's progress.</p></div><button className="secondary" disabled={loading} onClick={()=>setRefresh(n=>n+1)}>Refresh analytics</button></div>
  <div className="analytics-tabs" role="tablist" aria-label="Analytics views">{([['results','Test results'],['progress','Progress over time']] as const).map(([id,label])=><button type="button" role="tab" id={`analytics-tab-${id}`} aria-selected={tab===id} aria-controls={`analytics-panel-${id}`} tabIndex={tab===id?0:-1} key={id} onClick={()=>switchTab(id)} onKeyDown={e=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){e.preventDefault();const next=e.key==='Home'?'results':e.key==='End'?'progress':tab==='results'?'progress':'results';switchTab(next);document.getElementById(`analytics-tab-${next}`)?.focus();}}}>{label}</button>)}</div>
  <div role="tabpanel" id={`analytics-panel-${tab}`} aria-labelledby={`analytics-tab-${tab}`}>
  <section className="panel analytics-filters" aria-label="Analytics filters">
   <label className="field"><span>Subject{tab==='results'?' (required)':''}</span><ThemedSelect ariaLabel="Analytics subject" value={filters.subjectId} onChange={v=>update('subjectId',v)} options={[{value:'',label:tab==='results'?'Choose a subject':'All subjects'},...options.subjects.map(s=>({value:s.id,label:s.name}))]}/></label>
   <label className="field"><span>Q bank</span><ThemedSelect ariaLabel="Analytics Q bank" value={filters.qbankId} onChange={v=>update('qbankId',v)} options={[{value:'',label:'All Q banks'},...options.qbanks.map(b=>({value:b.id,label:b.name}))]}/></label>
   <div className="field"><span>Students</span><StudentFilter students={options.students} value={filters.studentIds} onChange={v=>update('studentIds',v)}/></div>
   <details className="analytics-more-filters" key={tab}><summary>More filters</summary><div>
    <label className="field"><span>Completed from (UTC)</span><input aria-label="Analytics from date" type="date" value={filters.from} onChange={e=>update('from',e.target.value)}/></label>
    <label className="field"><span>Completed through (UTC)</span><input aria-label="Analytics to date" type="date" value={filters.to} onChange={e=>update('to',e.target.value)}/></label>
    <label className="field"><span>Attempts</span><ThemedSelect ariaLabel="Analytics attempts" value={filters.attempts} onChange={v=>update('attempts',v)} options={[{value:'latest',label:'Latest per student / Q bank'},{value:'first',label:'First per student / Q bank'},{value:'all',label:'All completed attempts'}]}/></label>
   </div></details><button className="text-button" onClick={()=>setState(s=>({...s,[tab]:defaults(tab)}))}>Reset filters</button>
  </section>
  {loading&&<div className="panel analytics-loading" role="status">Loading assessment analytics…</div>}
  {error&&<div className="alert error" role="alert">{error} <button className="text-button" onClick={()=>setRefresh(n=>n+1)}>Retry analytics</button></div>}
  {!loading&&!error&&needsSubject&&<section className="panel empty"><h2>Choose a subject to see test results</h2><p>Compare students by topic and overall percentage. Select a Q bank to focus on one test.</p></section>}
  {data&&!needsSubject&&<><div className="analytics-summary compact"><div><span>Students</span><strong>{data.summary.learners}</strong></div><div><span>Included assessments</span><strong>{data.summary.includedAttempts}</strong></div><div title="Correct answers divided by all questions presented in the selected assessments, including unanswered questions."><span>Correct answers (%)</span><strong>{percent(data.summary.accuracy)}</strong></div></div>
   {data.summary.unmappedQuestions>0&&<div className="alert warning" role="status">{data.summary.unmappedQuestions} question responses have unmapped historical subjects.</div>}
   {!data.summary.includedAttempts?<section className="panel empty"><h2>No completed assessments match these filters</h2><p>Adjust your subject, Q bank, students or dates.</p></section>:tab==='results'?<><LearnerHeatmap data={data} onOpenAttempt={onOpenAttempt} onTrack={track}/><details className="analytics-topic-summary"><summary>Topic summary</summary><TopicBars data={data}/></details><ResultsTable data={data} onOpenAttempt={onOpenAttempt}/></>:<StudentScores data={data} onOpenAttempt={onOpenAttempt}/>}
   <p className="small muted analytics-method">Submitted and expired assessments only · {filters.attempts==='all'?'All completed attempts':`${filters.attempts==='latest'?'Latest':'First'} attempt per student / Q bank within the selected dates`} · {data.summary.completedAttempts} matching assessments before attempt selection. Scores include unanswered questions in the denominator.{tab==='results'&&!filters.qbankId?' Overall percentages pool the selected subject’s questions across included Q banks.':''}</p>
  </>}
  </div>
 </div>;
}
