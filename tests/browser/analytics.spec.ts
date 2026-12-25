import {test,expect,type Page} from '@playwright/test';
import type {AnalyticsData} from '../../src/shared/analytics';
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
 await expect(page.getByRole('img',{name:/Subject-wise average/})).toBeVisible();await expect(page.locator('.analytics-line-legend')).toContainText(dName);await expect(page.locator('.analytics-line-legend')).toContainText(aName);
 await expect(page.locator('.analytics-bar-row').filter({hasText:dName})).toContainText('100%');await expect(page.locator('.analytics-bar-row').filter({hasText:aName})).toContainText('0%');
 await page.getByText('View subject trend data',{exact:true}).click();await expect(page.locator('.analytics-data-table table')).toContainText('100% (1 attempt)');
 const cell=page.getByRole('button',{name:`${learnerName}, ${dName}, Networking: 100%, 1 of 1, limited evidence`,exact:true});await page.getByRole('heading',{name:'Learners × topics',exact:true}).hover();const cellColour=await cell.evaluate(el=>getComputedStyle(el).backgroundColor);await cell.hover();await expect.poll(()=>cell.evaluate(el=>getComputedStyle(el).backgroundColor)).toBe(cellColour);await cell.click();await expect(page.getByRole('status').filter({hasText:`${learnerName} · ${dName}`})).toBeVisible();
 await page.screenshot({path:'.local/analytics-desktop.png',fullPage:true});
 await page.getByRole('button',{name:'Review latest assessment',exact:true}).click();await expect(page.getByRole('heading',{name:'Answer review',exact:true})).toBeVisible();await page.getByRole('button',{name:'Back to workspace',exact:true}).click();
 await expect(page.getByRole('combobox',{name:'Analytics Q bank'})).toHaveText(qName);await expect(page.locator('.analytics-summary')).toBeVisible();
 const dockerPoint=page.locator('circle[aria-label^=' + JSON.stringify(dName+',') + ']');const dockerColour=await dockerPoint.evaluate(el=>getComputedStyle(el).fill);await choose(page,'Analytics subject',dName);await expect(page.locator('.analytics-bar-row')).toHaveCount(1);expect(await dockerPoint.evaluate(el=>getComputedStyle(el).fill)).toBe(dockerColour);await choose(page,'Analytics interval','Weekly');await expect(page.locator('.analytics-chart').first()).toContainText('weeks start Monday');
 await choose(page,'Analytics subject','All subjects');await page.getByRole('button',{name:'Switch to dark theme'}).click();await page.screenshot({path:'.local/analytics-dark.png',fullPage:true});
 await page.setViewportSize({width:390,height:844});await expect(page.getByRole('heading',{name:'Assessment analytics'})).toBeVisible();expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);await page.screenshot({path:'.local/analytics-mobile.png',fullPage:true});
 await page.getByRole('button',{name:'Switch to light theme'}).click();
 await page.getByLabel('Analytics from date').fill('2100-01-01');await expect(page.getByRole('heading',{name:'No completed assessments match these filters'})).toBeVisible();
});

test('subject trend renders multiple dates without bridging a missing period',async({page})=>{
 const origin=new URL(process.env.TEST_BASE_URL||'http://localhost:8090').origin;
 const login=await page.request.post('/api/login',{data:{phone:process.env.ADMIN_PHONE,password:process.env.ADMIN_PASSWORD},headers:{Origin:origin}});expect(login.ok()).toBeTruthy();
 // Presentation fixture only: the other test uses real API-created assessments.
 const data:AnalyticsData={filters:{from:'',to:'',subjectId:'',qbankId:'',attempts:'latest',bucket:'day'},options:{subjects:[{id:'docker',name:'Docker'},{id:'aws',name:'AWS'}],qbanks:[]},summary:{completedAttempts:4,includedAttempts:4,learners:4,correct:14,total:20,accuracy:70,unmappedQuestions:0},trend:[{period:'2026-12-01',subjectId:'docker',subjectName:'Docker',score:40,attempts:1,correct:2,total:5},{period:'2026-12-02',subjectId:'docker',subjectName:'Docker',score:80,attempts:1,correct:4,total:5},{period:'2026-12-03',subjectId:'aws',subjectName:'AWS',score:60,attempts:1,correct:3,total:5},{period:'2026-12-04',subjectId:'docker',subjectName:'Docker',score:100,attempts:1,correct:5,total:5}],topics:[],learners:[],generatedAt:'2026-12-04T12:00:00Z'};
 await page.route('**/api/admin/analytics?*',route=>route.fulfill({json:data}));await page.goto('/');await page.getByRole('button',{name:'Analytics',exact:true}).click();
 await expect(page.locator('.analytics-line-plot circle')).toHaveCount(4);
 const path=await page.locator('.analytics-line-plot g').filter({has:page.locator('circle[aria-label^="Docker,"]')}).first().locator('path').getAttribute('d');
 expect(path).toContain('L');expect(path!.match(/M/g)).toHaveLength(2);
 await page.locator('circle[aria-label^="Docker, 2026-12-04"]').focus();await expect(page.locator('.analytics-point-detail')).toContainText('100% average');
 await page.getByText('View subject trend data',{exact:true}).click();await expect(page.locator('.analytics-data-table table')).toContainText('2026-12-04');await expect(page.locator('.analytics-data-table table')).toContainText('—');
 await page.screenshot({path:'.local/analytics-trend-gaps.png',fullPage:true});
});
