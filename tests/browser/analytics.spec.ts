import {test,expect,type Page} from '@playwright/test';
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
 await page.goto('/');await page.getByRole('button',{name:'Analytics',exact:true}).click();
 await expect(page.getByRole('tab',{name:'Test results',exact:true})).toHaveAttribute('aria-selected','true');await expect(page.getByRole('heading',{name:'Choose a subject to see test results'})).toBeVisible();
 await expect(page.locator('.student-score-plot')).toHaveCount(0);await expect(page.locator('.student-comparison-row')).toHaveCount(0);await expect(page.getByRole('heading',{name:'Subject scores over time'})).toHaveCount(0);
 await choose(page,'Analytics subject',dName);await choose(page,'Analytics Q bank',qName);await expect(page.getByRole('heading',{name:'Students × topics'})).toBeVisible();
 const overall=page.getByRole('button',{name:`${learnerName}, overall: 100%, 1 of 1`,exact:true});await expect(overall).toBeVisible();await overall.click();await expect(page.locator('.analytics-cell-detail')).toContainText('Overall selected subject');
 await expect(page.locator('.student-results-table')).not.toBeVisible();await expect(page.locator('.analytics-bar-row')).not.toBeVisible();
 await page.getByText('Topic summary',{exact:true}).click();await expect(page.locator('.analytics-bar-row')).toHaveCount(1);await expect(page.locator('.analytics-bar-row')).toContainText('100%');await page.getByText('Topic summary',{exact:true}).click();
 await page.getByRole('button',{name:'Review latest assessment',exact:true}).click();await expect(page.getByRole('heading',{name:'Answer review',exact:true})).toBeVisible();await page.getByRole('button',{name:'Back to workspace',exact:true}).click();
 await expect(page.getByRole('combobox',{name:'Analytics subject'})).toHaveText(dName);await expect(page.getByRole('tab',{name:'Test results',exact:true})).toHaveAttribute('aria-selected','true');
 const cell=page.getByRole('button',{name:`${learnerName}, ${dName}, Networking: 100%, 1 of 1, limited evidence`,exact:true});await cell.click();await page.getByRole('button',{name:'Track student progress',exact:true}).click();
 await expect(page.getByRole('tab',{name:'Progress over time',exact:true})).toHaveAttribute('aria-selected','true');await expect(page.locator('.student-score-plot circle')).toHaveCount(1);await expect(page.getByLabel('Choose analytics students',{exact:true})).toContainText('1 student selected');await expect(page.locator('.analytics-heatmap')).toHaveCount(0);
 await page.locator('.student-score-plot circle').focus();await page.getByRole('button',{name:'Review selected assessment',exact:true}).click();await expect(page.getByRole('heading',{name:'Answer review',exact:true})).toBeVisible();await page.getByRole('button',{name:'Back to workspace',exact:true}).click();await expect(page.getByRole('tab',{name:'Progress over time',exact:true})).toHaveAttribute('aria-selected','true');
 await page.getByText('View results table (1)',{exact:true}).click();await expect(page.locator('.student-results-table')).toContainText('100%');
 await page.getByText('More filters',{exact:true}).click();await expect(page.getByRole('combobox',{name:'Analytics attempts'})).toHaveText('All completed attempts');await page.getByLabel('Analytics from date').fill('2100-01-01');await expect(page.getByRole('heading',{name:'No completed assessments match these filters'})).toBeVisible();
 await page.getByRole('tab',{name:'Test results',exact:true}).click();await expect(overall).toBeVisible();await expect(page.getByLabel('Choose analytics students',{exact:true})).toContainText('All students');await choose(page,'Analytics subject',aName);await expect(page.getByRole('button',{name:`${learnerName}, overall: 0%, 0 of 1`,exact:true})).toBeVisible();
 await page.screenshot({path:'.local/analytics-tabs-desktop.png',fullPage:true});await page.getByRole('button',{name:'Switch to dark theme'}).click();await page.screenshot({path:'.local/analytics-tabs-dark.png',fullPage:true});
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);await page.screenshot({path:'.local/analytics-tabs-mobile.png',fullPage:true});
 await page.getByRole('tab',{name:'Test results',exact:true}).focus();await page.keyboard.press('ArrowRight');await expect(page.getByRole('tab',{name:'Progress over time',exact:true})).toBeFocused();await page.keyboard.press('Home');await expect(page.getByRole('tab',{name:'Test results',exact:true})).toBeFocused();
});

test('progress tab retains exact student timelines, group filters and gaps between assessment dates',async({page})=>{
 const origin=new URL(process.env.TEST_BASE_URL||'http://localhost:8090').origin;
 expect((await page.request.post('/api/login',{data:{phone:process.env.ADMIN_PHONE,password:process.env.ADMIN_PASSWORD},headers:{Origin:origin}})).ok()).toBeTruthy();
 const alex='11111111-1111-4111-8111-111111111111',priya='22222222-2222-4222-8222-222222222222',docker='33333333-3333-4333-8333-333333333333',aws='44444444-4444-4444-8444-444444444444',bank='55555555-5555-4555-8555-555555555555';
 const subjects=[{id:docker,name:'Docker'},{id:aws,name:'AWS'}],banks=[{id:bank,name:'Weekly assessment'}],questions=subjects.map((s,i)=>({id:`q${i}`,topic:'Fundamentals',subjectId:s.id,subjectName:s.name,correctOptionId:'A'}));
 const rows:AnalyticsAttempt[]=[alex,priya].flatMap((id,i)=>[0,1].map(week=>({id:`a-${i}-${week}`,userId:id,name:i?'Priya':'Alex',employeeId:null,qbankId:bank,status:'submitted',startedAt:`2026-12-${week?'15':'01'}T10:00:00Z`,submittedAt:`2026-12-${week?'15':'01'}T${i?'11':'10'}:30:00Z`,questions,answers:week?{q0:'A',q1:'A'}:{q0:'A'}})));
 await page.route('**/api/admin/analytics?*',route=>route.fulfill({json:buildAnalytics(rows,subjects,[],banks,analyticsFilters(Object.fromEntries(new URL(route.request().url()).searchParams)))}));
 await page.goto('/');await page.getByRole('button',{name:'Analytics',exact:true}).click();await page.getByRole('tab',{name:'Progress over time',exact:true}).click();await expect(page.locator('.student-score-plot circle')).toHaveCount(4);for(const path of await page.locator('.student-score-plot path').all())expect(await path.getAttribute('d')).toContain('L');
 const ticks=await page.locator('.student-score-plot svg > text').allTextContents();expect(ticks).toHaveLength(2);expect(new Set(ticks).size).toBe(2);
 const picker=page.getByLabel('Choose analytics students',{exact:true});
 const filters=page.locator('.analytics-filters');
 const before=await filters.boundingBox();
 await picker.click();
 const popup=page.getByRole('dialog',{name:'Choose students'});
 await expect(popup).toBeVisible();
 expect(await filters.boundingBox()).toEqual(before);
 const search=popup.getByRole('searchbox');
 await expect(search).toBeFocused();
 await search.fill('Alex');
 await expect(popup.getByText('Priya')).toHaveCount(0);
 await popup.getByRole('checkbox',{name:'Include Alex',exact:true}).check();
 await expect(page.locator('.student-score-plot circle')).toHaveCount(2);
 await search.clear();
 const priyaBox=popup.getByRole('checkbox',{name:'Include Priya',exact:true});
 await priyaBox.check();
 await expect(page.locator('.student-score-plot circle')).toHaveCount(4);
 await priyaBox.uncheck();
 await expect(page.locator('.student-score-plot circle')).toHaveCount(2);
 await popup.getByRole('button',{name:'Done'}).click();
 await expect(picker).toBeFocused();
 await picker.click();
 await page.keyboard.press('Escape');
 await expect(popup).toBeHidden();
 await choose(page,'Analytics subject','AWS');await page.getByText('View results table (2)',{exact:true}).click();await expect(page.locator('.student-results-table')).toContainText('0%');await expect(page.locator('.student-results-table')).not.toContainText('50%');await choose(page,'Student results order','Highest percentage');await expect(page.locator('.student-results-table tbody tr').first()).toContainText('100%');
 await page.locator('.student-score-plot circle').last().focus();await expect(page.locator('.student-scores [role=status]')).toContainText('Alex · Weekly assessment · 100%');await page.screenshot({path:'.local/analytics-progress-desktop.png',fullPage:true});
 await page.getByRole('tab',{name:'Test results',exact:true}).click();await expect(page.getByRole('heading',{name:'Choose a subject to see test results'})).toBeVisible();await choose(page,'Analytics subject','Docker');await expect(page.locator('.analytics-heatmap tbody tr')).toHaveCount(2);await page.getByText('More filters',{exact:true}).click();await expect(page.getByRole('combobox',{name:'Analytics attempts'})).toHaveText('Latest per student / Q bank');
 await page.getByRole('tab',{name:'Progress over time',exact:true}).click();await expect(page.getByRole('combobox',{name:'Analytics subject'})).toHaveText('AWS');await expect(page.getByLabel('Choose analytics students',{exact:true})).toContainText('1 student selected');
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);await page.screenshot({path:'.local/analytics-progress-mobile.png',fullPage:true});
 await picker.click();
 await expect(popup).toBeInViewport({ratio:1});
 await popup.getByRole('button',{name:'Include all students'}).click();
 await popup.getByRole('button',{name:'Done'}).click();
 await expect(picker).toContainText('All students');
});
