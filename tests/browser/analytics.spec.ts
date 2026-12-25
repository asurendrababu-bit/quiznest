import {test,expect,type Page} from '@playwright/test';
import type {AnalyticsData} from '../../src/shared/analytics';
import {analyticsFilters,buildAnalytics,type AnalyticsAttempt} from '../../src/server/analytics';
async function choose(page:Page,label:string,option:string){await page.getByRole('combobox',{name:label,exact:true}).click();const search=page.getByRole('textbox',{name:`Search ${label}`,exact:true});if(await search.count())await search.fill(option);await page.getByRole('option',{name:option,exact:true}).click();}

test('admin analytics uses saved assessments and supports filters, drill-down, themes and mobile layout',async({page,browser})=>{
 const base=process.env.TEST_BASE_URL||'http://localhost:8090',origin=new URL(base).origin;
 const login=await page.request.post('/api/login',{data:{phone:process.env.ADMIN_PHONE,password:process.env.ADMIN_PASSWORD},headers:{Origin:origin}});expect(login.status()).toBe(200);const {csrf}=await login.json();
 async function admin(path:string,data?:unknown,method='POST'){const response=await page.request.fetch(`/api${path}`,{method,...(data===undefined?{}:{data}),headers:{'x-csrf-token':csrf,Origin:origin}});expect(response.ok(),`${method} ${path}`).toBeTruthy();return response.json();}
 const stamp=Date.now(),dName=`Chart Docker ${stamp}`,aName=`Chart AWS ${stamp}`,learnerName=`Chart Learner ${stamp}`,qName=`Chart assessment ${stamp}`;
 const d=await admin('/admin/subjects',{name:dName}),a=await admin('/admin/subjects',{name:aName});
 const question={topic:'Networking',text:'Choose first.',options:['First','Second','Third','Fourth'],correctOptionId:'A',explanation:'First is correct.'};
 const dq=await admin(`/admin/subjects/${d.id}/questions`,question),aq=await admin(`/admin/subjects/${a.id}/questions`,question);
 const phone=`+1558${String(stamp).slice(-10)}`,password='Chart-Temporary-123!';const student=await admin('/admin/students',{name:learnerName,phone,password});
 const qb=await admin('/admin/qbanks',{name:qName,description:'',durationMinutes:5,questionCount:2,topicCounts:{},available:true,proctored:false,shuffleOptions:false,everyone:false,questionIds:[dq.id,aq.id],userIds:[student.id]});
 const context=await browser.newContext({baseURL:base});
 const l=await context.request.post('/api/login',{data:{phone,password},headers:{Origin:origin}});const learnerCsrf=(await l.json()).csrf;
 async function learner(path:string,data:unknown){const r=await context.request.post(`/api${path}`,{data,headers:{'x-csrf-token':learnerCsrf,Origin:origin}});expect(r.ok()).toBeTruthy();return r.json();}
 await learner('/password',{currentPassword:password,password:'Chart-Personal-123!'});const attempt=await learner(`/qbanks/${qb.id}/start`,{});
 for(const q of attempt.questions){const r=await context.request.put(`/api/attempts/${attempt.id}/answer`,{data:{questionId:q.id,optionId:q.id===dq.id?'A':'B'},headers:{'x-csrf-token':learnerCsrf,Origin:origin}});expect(r.ok()).toBeTruthy();}
 await learner(`/attempts/${attempt.id}/submit`,{});await context.close();
 await page.goto('/');await page.getByRole('button',{name:'Analytics',exact:true}).click();await expect(page.getByRole('heading',{name:'Assessment analytics',exact:true})).toBeVisible();
 await expect(page.getByRole('combobox',{name:'Analytics Q bank'})).toBeVisible();await expect(page.locator('.analytics-summary')).toBeVisible();
 await choose(page,'Analytics Q bank',qName);await expect(page.locator('.analytics-summary').getByText('1',{exact:true}).first()).toBeVisible();
 await expect(page.locator('.student-results-table')).toContainText('50%');await page.getByLabel('Choose analytics students',{exact:true}).click();await page.getByRole('searchbox',{name:'Find students to include'}).fill(learnerName);await page.getByRole('checkbox',{name:'Include '+learnerName,exact:true}).check();await expect(page.getByLabel('Choose analytics students',{exact:true})).toContainText('1 student selected');await page.getByLabel('Choose analytics students',{exact:true}).click();await page.locator('.student-comparison-row').click();await page.getByRole('button',{name:'Review selected assessment',exact:true}).click();await expect(page.getByRole('heading',{name:'Answer review',exact:true})).toBeVisible();await page.getByRole('button',{name:'Back to workspace',exact:true}).click();await expect(page.getByLabel('Choose analytics students',{exact:true})).toContainText('1 student selected');await expect(page.getByRole('img',{name:/Subject-wise average/})).toBeVisible();await expect(page.locator('.analytics-line-legend')).toContainText(dName);await expect(page.locator('.analytics-line-legend')).toContainText(aName);
 await expect(page.locator('.analytics-bar-row').filter({hasText:dName})).toContainText('100%');await expect(page.locator('.analytics-bar-row').filter({hasText:aName})).toContainText('0%');
 await page.getByText('View subject trend data',{exact:true}).click();await expect(page.locator('.analytics-data-table table')).toContainText('100% (1 attempt)');
 const cell=page.getByRole('button',{name:`${learnerName}, ${dName}, Networking: 100%, 1 of 1, limited evidence`,exact:true});await page.getByRole('heading',{name:'Learners × topics',exact:true}).hover();const cellColour=await cell.evaluate(el=>getComputedStyle(el).backgroundColor);await cell.hover();await expect.poll(()=>cell.evaluate(el=>getComputedStyle(el).backgroundColor)).toBe(cellColour);await cell.click();await expect(page.getByRole('status').filter({hasText:`${learnerName} · ${dName}`})).toBeVisible();
 await page.screenshot({path:'.local/analytics-desktop.png',fullPage:true});
 await page.getByRole('button',{name:'Review latest assessment',exact:true}).click();await expect(page.getByRole('heading',{name:'Answer review',exact:true})).toBeVisible();await page.getByRole('button',{name:'Back to workspace',exact:true}).click();
 await expect(page.getByRole('combobox',{name:'Analytics Q bank'})).toHaveText(qName);await expect(page.locator('.analytics-summary')).toBeVisible();
 const dockerPoint=page.locator('circle[aria-label^=' + JSON.stringify(dName+',') + ']');const dockerColour=await dockerPoint.evaluate(el=>getComputedStyle(el).fill);await choose(page,'Analytics subject',dName);await expect(page.locator('.analytics-bar-row')).toHaveCount(1);expect(await dockerPoint.evaluate(el=>getComputedStyle(el).fill)).toBe(dockerColour);await choose(page,'Analytics interval','Weekly');await expect(page.locator('.analytics-chart').filter({has:page.getByRole('heading',{name:'Subject scores over time',exact:true})})).toContainText('weeks start Monday');
 await choose(page,'Analytics subject','All subjects');await page.getByRole('button',{name:'Switch to dark theme'}).click();await page.screenshot({path:'.local/analytics-dark.png',fullPage:true});
 await page.setViewportSize({width:390,height:844});await expect(page.getByRole('heading',{name:'Assessment analytics'})).toBeVisible();expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);await page.screenshot({path:'.local/analytics-mobile.png',fullPage:true});
 await page.getByRole('button',{name:'Switch to light theme'}).click();
 await page.getByLabel('Analytics from date').fill('2100-01-01');await expect(page.getByRole('heading',{name:'No completed assessments match these filters'})).toBeVisible();
});

test('subject trend renders multiple dates without bridging a missing period',async({page})=>{
 const origin=new URL(process.env.TEST_BASE_URL||'http://localhost:8090').origin;
 const login=await page.request.post('/api/login',{data:{phone:process.env.ADMIN_PHONE,password:process.env.ADMIN_PASSWORD},headers:{Origin:origin}});expect(login.ok()).toBeTruthy();
 // Presentation fixture only: the other test uses real API-created assessments.
 const data:AnalyticsData={filters:{from:'',to:'',subjectId:'',qbankId:'',studentIds:'',attempts:'latest',bucket:'day'},options:{subjects:[{id:'docker',name:'Docker'},{id:'aws',name:'AWS'}],qbanks:[],students:[]},summary:{completedAttempts:4,includedAttempts:4,learners:4,correct:14,total:20,accuracy:70,unmappedQuestions:0},trend:[{period:'2026-12-01',subjectId:'docker',subjectName:'Docker',score:40,attempts:1,correct:2,total:5},{period:'2026-12-02',subjectId:'docker',subjectName:'Docker',score:80,attempts:1,correct:4,total:5},{period:'2026-12-03',subjectId:'aws',subjectName:'AWS',score:60,attempts:1,correct:3,total:5},{period:'2026-12-04',subjectId:'docker',subjectName:'Docker',score:100,attempts:1,correct:5,total:5}],results:[],topics:[],learners:[],generatedAt:'2026-12-04T12:00:00Z'};
 await page.route('**/api/admin/analytics?*',route=>route.fulfill({json:data}));await page.goto('/');await page.getByRole('button',{name:'Analytics',exact:true}).click();
 await expect(page.locator('.analytics-line-plot circle')).toHaveCount(4);
 const path=await page.locator('.analytics-line-plot g').filter({has:page.locator('circle[aria-label^="Docker,"]')}).first().locator('path').getAttribute('d');
 expect(path).toContain('L');expect(path!.match(/M/g)).toHaveLength(2);
 await page.locator('circle[aria-label^="Docker, 2026-12-04"]').focus();await expect(page.locator('.analytics-point-detail')).toContainText('100% average');
 await page.getByText('View subject trend data',{exact:true}).click();await expect(page.locator('.analytics-data-table table')).toContainText('2026-12-04');await expect(page.locator('.analytics-data-table table')).toContainText('—');
 await page.screenshot({path:'.local/analytics-trend-gaps.png',fullPage:true});
});

test('student scores compare a test or connect exact assessments across dates for one student, a group or everyone',async({page})=>{
 const origin=new URL(process.env.TEST_BASE_URL||'http://localhost:8090').origin;
 expect((await page.request.post('/api/login',{data:{phone:process.env.ADMIN_PHONE,password:process.env.ADMIN_PASSWORD},headers:{Origin:origin}})).ok()).toBeTruthy();
 // Chart presentation fixture; persisted scoring and these filters are also covered by API integration tests.
 const alex='11111111-1111-4111-8111-111111111111',priya='22222222-2222-4222-8222-222222222222',docker='33333333-3333-4333-8333-333333333333',aws='44444444-4444-4444-8444-444444444444',week1='55555555-5555-4555-8555-555555555555',week2='66666666-6666-4666-8666-666666666666';
 const subjects=[{id:docker,name:'Docker'},{id:aws,name:'AWS'}],banks=[{id:week1,name:'Week 1'},{id:week2,name:'Week 2'}];
 const questions=subjects.map((s,i)=>({id:`question-${i}`,topic:'Fundamentals',topicName:'Fundamentals',subjectId:s.id,subjectName:s.name,correctOptionId:'A'}));
 const rows:AnalyticsAttempt[]=[
  {id:'a1',userId:alex,name:'Alex',employeeId:'E001',qbankId:week1,status:'submitted',startedAt:'2026-12-01T10:00:00Z',submittedAt:'2026-12-01T10:30:00Z',questions,answers:{'question-0':'A'}},
  {id:'p1',userId:priya,name:'Priya',employeeId:'E002',qbankId:week1,status:'submitted',startedAt:'2026-12-01T11:00:00Z',submittedAt:'2026-12-01T11:30:00Z',questions,answers:{'question-0':'A','question-1':'A'}},
  {id:'a2',userId:alex,name:'Alex',employeeId:'E001',qbankId:week2,status:'submitted',startedAt:'2026-12-15T10:00:00Z',submittedAt:'2026-12-15T10:30:00Z',questions,answers:{'question-0':'A','question-1':'A'}},
  {id:'p2',userId:priya,name:'Priya',employeeId:'E002',qbankId:week2,status:'expired',startedAt:'2026-12-15T11:00:00Z',submittedAt:'2026-12-15T11:30:00Z',questions,answers:{}}
 ];
 await page.route('**/api/admin/analytics?*',route=>route.fulfill({json:buildAnalytics(rows,subjects,[],banks,analyticsFilters(Object.fromEntries(new URL(route.request().url()).searchParams)))}));
 await page.goto('/');await page.getByRole('button',{name:'Analytics',exact:true}).click();await expect(page.getByRole('combobox',{name:'Analytics attempts'})).toHaveText('All completed attempts');
 await expect(page.locator('.student-score-plot circle')).toHaveCount(4);await expect(page.locator('.student-score-plot path')).toHaveCount(2);for(const path of await page.locator('.student-score-plot path').all())expect(await path.getAttribute('d')).toContain('L');
 const tickLabels=await page.locator('.student-score-plot svg > text').allTextContents();expect(tickLabels).toHaveLength(2);expect(new Set(tickLabels).size).toBe(2);
 await page.getByLabel('Choose analytics students',{exact:true}).click();await page.getByRole('checkbox',{name:'Include Alex (E001)',exact:true}).check();await expect(page.locator('.student-score-plot circle')).toHaveCount(2);await expect(page.locator('.student-results-table')).toContainText('50%');
 await page.getByRole('checkbox',{name:'Include Priya (E002)',exact:true}).check();await expect(page.locator('.student-score-plot circle')).toHaveCount(4);await page.getByRole('checkbox',{name:'Include Priya (E002)',exact:true}).uncheck();await expect(page.locator('.student-score-plot circle')).toHaveCount(2);await page.getByLabel('Choose analytics students',{exact:true}).click();
 await choose(page,'Analytics subject','AWS');await expect(page.locator('.student-results-table')).toContainText('0%');await expect(page.locator('.student-results-table')).not.toContainText('50%');
 await choose(page,'Analytics Q bank','Week 1');await expect(page.locator('.student-comparison-row')).toHaveCount(1);await expect(page.locator('.student-comparison-row')).toContainText('0%');
 await choose(page,'Analytics Q bank','All Q banks');await expect(page.locator('.student-score-plot circle')).toHaveCount(2);await page.locator('.student-score-plot circle').last().focus();await expect(page.locator('.student-scores [role=status]')).toContainText('Alex · Week 2 · 100%');
 await page.screenshot({path:'.local/student-timeline.png',fullPage:true});
 await choose(page,'Student score view','Compare students');await expect(page.locator('.student-comparison-row')).toHaveCount(2);await choose(page,'Student results order','Highest percentage');await expect(page.locator('.student-results-table tbody tr').first()).toContainText('100%');
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);await page.screenshot({path:'.local/student-comparison-mobile.png',fullPage:true});
 await page.getByLabel('Choose analytics students',{exact:true}).click();await page.getByRole('button',{name:'Include all students',exact:true}).click();await expect(page.getByLabel('Choose analytics students',{exact:true})).toContainText('All students');await page.getByLabel('Choose analytics students',{exact:true}).click();await choose(page,'Analytics subject','All subjects');await expect(page.locator('.student-results-table tbody tr')).toHaveCount(4);
});
