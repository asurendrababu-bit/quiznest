import {test,expect,type Page} from '@playwright/test';import ExcelJS from 'exceljs';
/** Picks an option from a themed select: open the list, search when it offers a search box, click the option, and check the trigger shows it. */
async function choose(page:Page,label:string,option:string){
 const select=page.getByRole('combobox',{name:label,exact:true});await select.click();
 const search=page.getByRole('textbox',{name:`Search ${label}`,exact:true});if(await search.count())await search.fill(option);
 await page.getByRole('option',{name:option,exact:true}).click();await expect(select).toHaveText(option);
}
test('administrator builds a subject and a Q bank; a learner added later can start and submit',async({browser,page})=>{
 await page.goto('/');await page.getByLabel('Phone number',{exact:true}).fill(process.env.ADMIN_PHONE!);await page.getByLabel('Password',{exact:true}).fill(process.env.ADMIN_PASSWORD!);await page.getByRole('button',{name:'Sign in',exact:true}).click();await expect(page.getByRole('heading',{name:'A clearer picture of progress'})).toBeVisible();
 await page.screenshot({path:'.local/admin-preview.png',fullPage:true});
 await page.getByRole('button',{name:'Subjects & questions',exact:true}).click();await page.getByRole('button',{name:'+ Add subject'}).click();const name=`Browser Subject ${Date.now()}`;await page.getByLabel('Subject name').fill(name);await page.getByRole('button',{name:'Create subject',exact:true}).click();await expect(page.getByRole('combobox',{name:'Manage subject',exact:true})).toHaveText(name);
 // A new subject opens on its Import tab. One not named like a built-in bank offers every sample bank behind one disclosure.
 await expect(page.getByRole('tab',{name:'Import',exact:true})).toHaveAttribute('aria-selected','true');await expect(page.getByRole('button',{name:`Create a Q bank from ${name}`})).toBeDisabled();
 await page.getByText('No file? Try a built-in sample bank',{exact:true}).click();await page.getByRole('button',{name:'Docker questions',exact:true}).click();await expect(page.getByRole('heading',{name:`Review import into ${name}`})).toBeVisible();await page.getByRole('button',{name:'Confirm import',exact:true}).click();await expect(page.getByText('Questions imported. Add them to a Q bank to give them to learners.',{exact:true})).toBeVisible();
 // After importing, the Questions tab shows them; Topics lists their topics.
 await expect(page.getByRole('tab',{name:/^Questions/})).toHaveAttribute('aria-selected','true');await expect(page.getByRole('tab',{name:/^Questions/})).toContainText('50');await expect(page.getByRole('table')).toBeVisible();
 await page.getByRole('tab',{name:/^Topics/}).click();await expect(page.locator('.topic-grid li').filter({hasText:'Fundamentals'})).toBeVisible();
 await page.screenshot({path:'.local/subject-preview.png'});
 // Subjects only hold questions; the test itself is a Q bank, started here from the subject with its questions selected.
 await expect(page.getByRole('button',{name:'Save assessment settings'})).toHaveCount(0);await page.getByRole('button',{name:`Create a Q bank from ${name}`}).click();
 await expect(page.getByLabel('Q bank name')).toHaveValue(name);const questionsTab=page.getByRole('tab',{name:/^Questions/});await expect(questionsTab).toContainText('50');
 await questionsTab.click();await expect(page.getByText('50 selected from',{exact:false})).toBeVisible();
 await page.getByRole('button',{name:'Clear shown',exact:true}).click();await choose(page,'Filter questions by topic','Fundamentals');await page.getByRole('button',{name:/^Select all \d+ shown$/}).click();
 await page.getByRole('tab',{name:'Assessment settings',exact:true}).click();await page.getByLabel('Time limit (minutes)').fill('5');await page.getByLabel('Questions per attempt').fill('2');await page.getByLabel('Set how many questions come from each topic').check();
 await expect(page.getByRole('spinbutton',{name:/^Fundamentals/})).toHaveValue('2');await expect(page.getByLabel('Questions per attempt')).toBeDisabled();
 await page.getByRole('tab',{name:/^Learners/}).click();await page.getByLabel('All learners, including ones added later').check();await expect(page.getByLabel('Search learners to assign')).toHaveCount(0);
 // This first Q bank checks the advisory monitoring, so it is not proctored.
 await page.getByRole('tab',{name:/^Proctoring/}).click();await page.getByLabel('Proctored',{exact:true}).uncheck();await expect(page.getByRole('tab',{name:/^Proctoring/})).toContainText('Off');await expect(page.getByLabel('Warnings before locking')).toHaveCount(0);
 await page.getByRole('button',{name:'Create Q bank',exact:true}).click();await expect(page.getByText(`Q bank "${name}" created and open to all learners.`,{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Students',exact:true}).click();await page.getByRole('button',{name:'+ Add learner'}).click();const phone=`888${String(Date.now()).slice(-9)}`;await page.getByLabel('Full name').fill('Browser Learner');await page.getByLabel('Phone number',{exact:true}).fill(phone);await page.getByLabel('Temporary password',{exact:true}).fill('Browser-Temporary-123!');await page.getByRole('button',{name:'Create learner',exact:true}).click();await expect(page.getByRole('cell',{name:phone,exact:true})).toBeVisible();
 const context=await browser.newContext({baseURL:process.env.TEST_BASE_URL||'http://localhost:8090'});const student=await context.newPage();await student.goto('/');await student.getByLabel('Phone number',{exact:true}).fill(phone);await student.getByLabel('Password',{exact:true}).fill('Browser-Temporary-123!');await student.getByRole('button',{name:'Sign in',exact:true}).click();await student.getByLabel('Temporary password',{exact:true}).fill('Browser-Temporary-123!');await student.getByLabel('New password',{exact:true}).fill('Browser-Personal-123!');await student.getByLabel('Confirm new password').fill('Browser-Personal-123!');await student.getByRole('button',{name:'Save new password'}).click();
 const card=student.locator('article').filter({has:student.getByRole('heading',{name,exact:true})});await card.getByRole('button',{name:'Start test',exact:true}).click();await student.getByRole('dialog').getByRole('button',{name:'Start test',exact:true}).click();await expect(student.getByText('Question 1 of 2',{exact:true})).toBeVisible();await expect(student.getByLabel('Assessment monitoring')).toBeVisible();
 // Fail only the upload that carries the fullscreen exit. A late fullscreen_enter upload from the start can still arrive here; failing that one instead would clear before the check below.
 let failedOnce=false;await student.route('**/api/attempts/*/monitoring',async route=>{if(route.request().method()==='POST'&&!failedOnce&&(route.request().postData()||'').includes('"fullscreen_exit"')){failedOnce=true;await route.abort();}else await route.continue();});
 await student.evaluate(async()=>{if(document.fullscreenElement)await document.exitFullscreen();});
 await expect(student.getByText('Fullscreen is off.',{exact:true})).toBeVisible();await expect(student.getByText(/Monitoring sync is pending/)).toBeVisible();
 await student.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});document.dispatchEvent(new Event('visibilitychange'));});
 await student.waitForTimeout(2200);
 await student.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>false});document.dispatchEvent(new Event('visibilitychange'));});
 await expect(student.getByTestId('offscreen-time')).not.toHaveText('0m 0s');
 // Switching to another window or app often leaves fullscreen and the tab untouched. It is logged after 2 seconds.
 await student.evaluate(()=>{document.hasFocus=()=>false;window.dispatchEvent(new Event('blur'));});await student.waitForTimeout(2600);
 await student.evaluate(()=>{delete (document as {hasFocus?:unknown}).hasFocus;window.dispatchEvent(new Event('focus'));});
 await student.getByRole('button',{name:'Enter fullscreen',exact:true}).click();
 await student.screenshot({path:'.local/monitoring-preview.png',fullPage:true});
 await student.getByRole('radio').first().check();await expect(student.getByText('All changes saved',{exact:true})).toBeVisible();await student.reload();await card.getByRole('button',{name:'Continue assessment'}).click();await expect(student.getByRole('radio').first()).toBeChecked();await expect(student.getByTestId('offscreen-time')).not.toHaveText('0m 0s');await student.getByRole('button',{name:'Submit assessment',exact:true}).click();await student.getByRole('button',{name:'Submit now',exact:true}).click();await expect(student.getByText('ASSESSMENT COMPLETE',{exact:true})).toBeVisible();await expect(student.getByRole('heading',{name:'Topic breakdown'})).toBeVisible();await context.close();
 await page.getByRole('button',{name:'Assessments',exact:true}).click();await page.getByLabel('Search assessments').fill(name);await page.getByRole('button',{name:'View assessment',exact:true}).click();await expect(page.getByRole('heading',{name:'Answer review'})).toBeVisible();
 // Monitoring has its own tab: counts first, then the event log without routine checkpoints.
 await page.getByRole('tab',{name:/^Monitoring/}).click();await expect(page.getByRole('heading',{name:'Answer review'})).toBeHidden();
 await expect(page.locator('.monitor-stat').filter({hasText:'Window or app switches'}).locator('strong')).not.toHaveText('0');await expect(page.locator('.monitor-stat').filter({hasText:'Fullscreen exits'}).locator('strong')).not.toHaveText('0');
 await expect(page.getByRole('cell',{name:'Left fullscreen',exact:true}).first()).toBeVisible();await expect(page.getByRole('cell',{name:'Switched tab or minimized',exact:true}).first()).toBeVisible();await expect(page.getByRole('cell',{name:'Switched to another window or app',exact:true}).first()).toBeVisible();
 await expect(page.getByRole('cell',{name:'Checkpoint',exact:true})).toHaveCount(0);
 await page.screenshot({path:'.local/review-preview.png',fullPage:true});
 // Themed selects work from the keyboard, and inside a modal dialog, where Escape closes only the list.
 await page.getByRole('button',{name:'Assessments',exact:true}).click();const status=page.getByRole('combobox',{name:'Assessment status',exact:true});
 await status.focus();await page.keyboard.press('ArrowDown');await expect(page.getByRole('listbox',{name:'Assessment status'})).toBeVisible();await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');
 await expect(status).toHaveText('In progress');await expect(page.getByRole('listbox')).toHaveCount(0);await expect(status).toBeFocused();await choose(page,'Assessment status','All statuses');
 await page.getByRole('button',{name:'Students',exact:true}).click();await page.getByRole('row').filter({hasText:phone}).getByRole('button',{name:'Allow retake'}).click();
 const retakeQbank=page.getByRole('combobox',{name:'Q bank',exact:true});await retakeQbank.click();await expect(page.getByRole('listbox',{name:'Q bank'})).toBeVisible();await page.keyboard.press('Escape');
 await expect(page.getByRole('listbox')).toHaveCount(0);await expect(page.getByRole('dialog')).toBeVisible();
 await choose(page,'Q bank',name);await page.getByRole('button',{name:'Allow one additional attempt',exact:true}).click();await expect(page.getByText('One additional attempt authorized. Previous results are preserved.',{exact:true})).toBeVisible();
 // Q bank: pick this subject's questions, assign only this learner, and the learner can start it.
 await page.getByRole('button',{name:'Q banks',exact:true}).click();await page.getByRole('button',{name:'+ Create Q bank'}).click();
 // Tabs work in any order. Saving without a name opens the tab that needs one.
 await page.getByRole('tab',{name:/^Questions/}).click();await choose(page,'Filter questions by subject',name);await page.getByRole('button',{name:/^Select all \d+ shown$/}).click();
 await page.getByRole('button',{name:'Create Q bank',exact:true}).click();await expect(page.getByRole('tab',{name:'Assessment settings',exact:true})).toHaveAttribute('aria-selected','true');
 const qbankName=`Browser Q bank ${Date.now()}`;await page.getByLabel('Q bank name').fill(qbankName);
 await page.getByLabel('Questions per attempt').fill('2');
 await page.getByRole('tab',{name:/^Learners/}).click();await page.getByLabel('Search learners to assign').fill(phone);await page.locator('.learner-list label').filter({hasText:'Browser Learner'}).getByRole('checkbox').check();
 // Each proctoring rule can be turned off. This Q bank allows leaving fullscreen and has no watermark.
 await page.getByRole('tab',{name:/^Proctoring/}).click();await page.getByRole('button',{name:'Clear all',exact:true}).click();await expect(page.getByText('Choose at least one rule, or untick Proctored.',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Select all',exact:true}).click();await expect(page.getByText('Choose at least one rule, or untick Proctored.',{exact:true})).toHaveCount(0);
 await page.getByLabel('Leaving fullscreen').uncheck();await page.getByLabel("Show a watermark with the learner's name and phone").uncheck();
 await page.locator('.proctor-settings').screenshot({path:'.local/proctor-rules-preview.png'});
 await page.getByRole('button',{name:'Create Q bank',exact:true}).click();await expect(page.getByText(`Q bank "${qbankName}" created and assigned to 1 learner.`,{exact:true})).toBeVisible();
 await page.screenshot({path:'.local/qbanks-preview.png',fullPage:true});
 const learnerContext=await browser.newContext({baseURL:process.env.TEST_BASE_URL||'http://localhost:8090'});const learner=await learnerContext.newPage();await learner.goto('/');
 await learner.getByLabel('Phone number',{exact:true}).fill(phone);await learner.getByLabel('Password',{exact:true}).fill('Browser-Personal-123!');await learner.getByRole('button',{name:'Sign in',exact:true}).click();
 await expect(learner.getByRole('heading',{name:'Your assessments'})).toBeVisible();
 const qbankCard=learner.locator('article').filter({has:learner.getByRole('heading',{name:qbankName,exact:true})});await qbankCard.getByRole('button',{name:'Start test',exact:true}).click();
 // New Q banks are proctored: the learner must accept the rules before starting.
 const startButton=learner.getByRole('dialog').getByRole('button',{name:'Start test',exact:true});await expect(startButton).toBeDisabled();
 // Only the rules this Q bank turned on are listed.
 await expect(learner.getByText('Stay in this tab. Switching tabs or minimizing the browser breaks a rule.',{exact:true})).toBeVisible();
 await expect(learner.getByText(/runs in fullscreen|appear faintly/)).toHaveCount(0);
 await learner.getByLabel('I understand these rules').check();
 await startButton.click();await expect(learner.getByText('Question 1 of 2',{exact:true})).toBeVisible();await expect(learner.locator('.watermark')).toHaveCount(0);
 await learner.evaluate(async()=>{if(document.fullscreenElement)await document.exitFullscreen();});await learner.waitForTimeout(500);
 await expect(learner.getByText('Question 1 of 2',{exact:true})).toBeVisible();await expect(learner.getByText('Return to fullscreen to continue',{exact:true})).toHaveCount(0);
 await expect(learner.getByLabel('Assessment proctoring')).toContainText('Stay in this tab, on one screen.');await learnerContext.close();
});
test('mobile sign-in fits the viewport and shows its release version',async({page})=>{await page.setViewportSize({width:390,height:844});await page.goto('/');await expect(page.getByRole('heading',{name:'Welcome back'})).toBeVisible();await expect(page.locator('.login-version')).toContainText(/1\.0\.0-\d+/);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);await page.screenshot({path:'.local/mobile-preview.png',fullPage:true});});
test('themed selects open as a bottom sheet on phones',async({page})=>{
 await page.setViewportSize({width:390,height:844});await page.goto('/');
 await page.getByLabel('Phone number',{exact:true}).fill(process.env.ADMIN_PHONE!);await page.getByLabel('Password',{exact:true}).fill(process.env.ADMIN_PASSWORD!);await page.getByRole('button',{name:'Sign in',exact:true}).click();
 await page.getByRole('button',{name:'Assessments',exact:true}).click();const status=page.getByRole('combobox',{name:'Assessment status',exact:true});await status.click();
 const sheet=page.getByRole('dialog',{name:'Assessment status'});await expect(sheet).toBeVisible();await expect(sheet.getByRole('option',{name:'All statuses',exact:true})).toHaveAttribute('aria-selected','true');
 await sheet.getByRole('option',{name:'Submitted',exact:true}).click();await expect(sheet).toHaveCount(0);await expect(status).toHaveText('Submitted');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
});
test('proctored assessment: a tab switch locks the account with a reason; the administrator unlocks and the learner continues',async({browser,page})=>{
 await page.goto('/');await page.getByLabel('Phone number',{exact:true}).fill(process.env.ADMIN_PHONE!);await page.getByLabel('Password',{exact:true}).fill(process.env.ADMIN_PASSWORD!);await page.getByRole('button',{name:'Sign in',exact:true}).click();
 await expect(page.getByRole('heading',{name:'A clearer picture of progress'})).toBeVisible();
 // Set up through the API: a subject with the Docker bank, a learner, and a proctored Q bank with no warnings.
 const {csrf}=await (await page.request.get('/api/me')).json();const post=async(url:string,data:unknown)=>{const r=await page.request.post(`/api${url}`,{data,headers:{'x-csrf-token':csrf}});expect(r.ok(),await r.text()).toBe(true);return r.json();};
 const stamp=Date.now(),subject=await post('/admin/subjects',{name:`Proctored Subject ${stamp}`});const preview=await post(`/admin/subjects/${subject.id}/prepared-preview`,{bank:'docker'});await post(`/admin/imports/${preview.id}/confirm`,{});
 const questionIds=(await (await page.request.get('/api/admin/questions')).json()).filter((q:any)=>q.subjectId===subject.id).map((q:any)=>q.id);
 const phone=`66${String(stamp).slice(-9)}`,learner=await post('/admin/students',{name:'Proctored Learner',phone,password:'temp'});
 const qbankName=`Proctored Q bank ${stamp}`;await post('/admin/qbanks',{name:qbankName,description:'',durationMinutes:10,questionCount:3,topicCounts:{},available:true,everyone:false,questionIds,userIds:[learner.id],proctored:true,warningsAllowed:0});
 const context=await browser.newContext({baseURL:process.env.TEST_BASE_URL||'http://localhost:8090'});const student=await context.newPage();
 const signIn=await (await context.request.post('/api/login',{data:{phone,password:'temp'}})).json();expect((await context.request.post('/api/password',{data:{currentPassword:'temp',password:'mine'},headers:{'x-csrf-token':signIn.csrf}})).ok()).toBe(true);
 await student.goto('/');const card=student.locator('article').filter({has:student.getByRole('heading',{name:qbankName,exact:true})});await card.getByRole('button',{name:'Start test',exact:true}).click();
 await expect(student.getByRole('heading',{name:'This assessment is proctored'})).toBeVisible();await expect(student.getByText('Breaking any rule locks your account',{exact:false})).toBeVisible();
 await student.getByLabel('I understand these rules').check();await student.getByRole('dialog').getByRole('button',{name:'Start test',exact:true}).click();
 await expect(student.getByText('Question 1 of 3',{exact:true})).toBeVisible();await expect(student.getByLabel('Assessment proctoring')).toContainText('Breaking a rule now locks your account.');
 await expect(student.locator('.question-panel .watermark')).toHaveCount(1);
 await student.getByRole('radio').first().check();await expect(student.getByText('All changes saved',{exact:true})).toBeVisible();
 await student.keyboard.press('Control+C');
 await student.screenshot({path:'.local/proctored-preview.png',fullPage:true});
 // Switching tabs: the page reports it at once and the server locks the account.
 await student.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});document.dispatchEvent(new Event('visibilitychange'));});
 const gate=student.getByRole('alert').filter({hasText:'Your account is locked'});await expect(gate).toBeVisible();
 await expect(gate).toContainText(`Switched to another tab or minimized the browser during "${qbankName}".`);await expect(student.getByText('Question 1 of 3',{exact:true})).toHaveCount(0);
 await student.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>false});document.dispatchEvent(new Event('visibilitychange'));});
 await student.screenshot({path:'.local/locked-preview.png',fullPage:true});
 // The administrator sees who is locked and why, and unlocks from Live proctoring.
 await page.getByRole('button',{name:'Live proctoring',exact:true}).click();const lockedRow=page.locator('.locked-list li').filter({hasText:'Proctored Learner'});
 await expect(lockedRow).toContainText('Switched to another tab or minimized the browser');await expect(page.getByRole('row').filter({hasText:phone})).toContainText('Locked');
 await page.screenshot({path:'.local/live-preview.png',fullPage:true});
 await lockedRow.getByRole('button',{name:'Unlock',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Unlock Proctored Learner?'});await expect(dialog).toContainText('Locked automatically');
 await dialog.getByLabel('Note (optional)').fill('Checked with the learner');await dialog.getByRole('button',{name:'Unlock account',exact:true}).click();await expect(page.getByText('Proctored Learner is unlocked and can continue.',{exact:true})).toBeVisible();
 // The learner's page notices within seconds and carries on with the saved answer.
 await expect(student.getByText('Question 1 of 3',{exact:true})).toBeVisible({timeout:15000});await expect(student.getByRole('radio').first()).toBeChecked();
 await student.getByRole('button',{name:'Submit assessment',exact:true}).click();await student.getByRole('button',{name:'Submit now',exact:true}).click();await expect(student.getByRole('heading',{name:'A starting point for what’s next.'})).toBeVisible();
 // The review shows each rule break and what it did; blocked copying is in the event log.
 await page.getByRole('button',{name:'Assessments',exact:true}).click();await page.getByLabel('Search assessments').fill(qbankName);await page.getByRole('button',{name:'View assessment',exact:true}).click();
 const monitoringTab=page.getByRole('tab',{name:/^Monitoring/});await expect(monitoringTab).toContainText('flagged');await monitoringTab.click();
 await expect(page.getByRole('cell',{name:'Switched to another tab or minimized the browser',exact:true})).toBeVisible();await expect(page.getByRole('cell',{name:'Locked account',exact:true})).toBeVisible();
 await expect(page.getByRole('cell',{name:'Copy blocked',exact:true})).toBeVisible();
 await context.close();
});
test('administrator uploads learners from an Excel list; they sign in with the temporary password 1234',async({browser,page})=>{
 await page.goto('/');await page.getByLabel('Phone number',{exact:true}).fill(process.env.ADMIN_PHONE!);await page.getByLabel('Password',{exact:true}).fill(process.env.ADMIN_PASSWORD!);await page.getByRole('button',{name:'Sign in',exact:true}).click();
 await expect(page.getByRole('heading',{name:'A clearer picture of progress'})).toBeVisible();
 // Shaped like an HR export: a title row, then S.no, Emp ID, Full Name, Designation, Email and Phone, with numeric phones.
 const stamp=String(Date.now()).slice(-8),phone=(n:number)=>`55${stamp}${n}`;
 const w=new ExcelJS.Workbook(),ws=w.addWorksheet('Sheet1');ws.addRow(['Exported data']);ws.addRow(['S.no','Emp ID','Full Name','Designation','Email','Phone']);
 ws.addRows([[1,`U${stamp}1`,'Uploaded Trainee','Software Trainee','trainee@example.com',Number(phone(1))],[2,`U${stamp}2`,'Uploaded Engineer','Software Engineer','',Number(phone(2))],[3,'','Missing Phone','Intern','','']]);
 await page.getByRole('button',{name:'Students',exact:true}).click();await page.getByRole('button',{name:'Upload learners'}).click();
 const dialog=page.getByRole('dialog',{name:'Upload learners'});await expect(dialog.getByRole('link',{name:'Download template'})).toBeVisible();
 await dialog.getByLabel('Learner list Excel file').setInputFiles({name:'SoftwareTeam.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from(await w.xlsx.writeBuffer())});
 await expect(dialog.getByText('2 new',{exact:true})).toBeVisible();await expect(dialog.getByText('1 with problems',{exact:true})).toBeVisible();
 await expect(dialog.getByRole('row').filter({hasText:'Missing Phone'})).toContainText('Enter a phone number');
 await expect(dialog.getByLabel('Temporary password for new learners')).toHaveValue('1234');
 await page.screenshot({path:'.local/learner-upload-preview.png'});
 await dialog.getByRole('button',{name:'Add 2 learners',exact:true}).click();await expect(page.getByText(/^2 learners added\./)).toBeVisible();
 await page.getByLabel('Search learners').fill(`U${stamp}1`);await expect(page.getByRole('row').filter({hasText:'Uploaded Trainee'})).toContainText(`U${stamp}1 · Software Trainee`);
 const context=await browser.newContext({baseURL:process.env.TEST_BASE_URL||'http://localhost:8090'});const learner=await context.newPage();await learner.goto('/');
 await learner.getByLabel('Phone number',{exact:true}).fill(phone(1));await learner.getByLabel('Password',{exact:true}).fill('1234');await learner.getByRole('button',{name:'Sign in',exact:true}).click();
 await expect(learner.getByLabel('New password',{exact:true})).toBeVisible();await context.close();
});
