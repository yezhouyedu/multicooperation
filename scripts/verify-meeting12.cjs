// Dedicated, disposable local database only. No provider calls or production credentials.
const { createRequire } = require('node:module');
const { randomBytes, randomUUID } = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const req = createRequire(path.resolve(__dirname, '../apps/server/package.json'));
const root = path.resolve(__dirname, '../output/1213');
fs.mkdirSync(root, { recursive: true });
const database = `review_test_${Date.now()}`;
const url = `postgresql://postgres:local_sandbox_only@127.0.0.1:15436/${database}`;
const password = randomUUID();
Object.assign(process.env, { DATABASE_URL: url, STORAGE_ROOT: root, ADMIN_PASSWORD: password,
  FINANCE_IDENTITY_KEY: randomBytes(32).toString('hex') });
const { AppModule } = req('./dist/src/app.module');
const { ExportService } = req('./dist/src/recording/export.service');
const { ExperimentService } = req('./dist/src/experiment/experiment.service');
const db = new (req('@prisma/client').PrismaClient)({ datasources: { db: { url } } });
const base = 'http://127.0.0.1:3001';
const web = 'http://127.0.0.1:13000';
const stamp = randomUUID();
let app, browser, auth;
const logins = new Map();
function storage(id) {
  const login=logins.get(id);
  return login ? {exp_login_token:login.token,exp_login_version:String(login.version),exp_admission_id:login.admissionId} : {};
}
async function api(route, body, expected = 0, headers = {}) {
  const participant=body?.participantId ?? headers['X-Participant-Id'];
  if(participant && logins.has(participant)) headers={'X-Experiment-Token':logins.get(participant).token,...headers};
  const response = await fetch(base + route, { method: body ? 'POST' : 'GET', body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', ...headers } });
  const data = await response.json();
  if(route==='/auth/login' && data.token) logins.set(data.participantId,data);
  if (expected ? response.status !== expected : !response.ok) throw Error(`${route}: ${response.status} ${data.message}`);
  return data;
}
const finance = (endpoint, body, expected) => api(`/admin/finance/${endpoint}`, body, expected, auth);
async function seed() {
  require('node:child_process').execFileSync('docker', ['exec', 'mc_review_1213_local', 'createdb', '-U', 'postgres', database]);
  require('node:child_process').execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], {
    cwd: path.resolve(__dirname, '../apps/server'), stdio: 'pipe',
  });
  const groups = {
    '互补分工': 'C1_divided_information C2_handoff_value C3_integration C4_complementary_roles C5_redundancy_boundary',
    '验证留痕': 'V1_source_link V2_version_history V3_change_log V4_targeted_verification V5_avoid_full_recheck',
    '共同责任': 'S1_joint_approval S2_sequential_responsibility S3_role_accountability S4_selective_crosscheck S5_escalation_feedback',
  };
  await db.experimentConfig.upsert({ where: { id: 'default' }, create: { id: 'default', onlineIntegrityEnabled: false }, update: {} });
  for (const i of [1,2,3]) {
    const id = `review-company-${i}`;
    fs.mkdirSync(path.join(root, 'materials', id), { recursive: true });
    for (const role of ['A','B']) fs.writeFileSync(path.join(root, 'materials', id, role+'.txt'), `测试材料正文-${role}`);
    const materials = ['A','B'].map(role => ({ id: role, displayName: `样例${role}`, kind: 'txt',
      storageKey: `${role}.txt`, metadata: { participantRole: role } }));
    await db.company.upsert({ where: { id }, update: { materials },
      create: { id, name: `测试公司${i}`, sector: 'test', summary: '', tags: [], roundLabel: `P0${i}`, materials } });
    await db.sideTaskItem.createMany({ data: Array.from({ length: 40 }, (_, j) => ({
      itemCode: `test-${i}-${j}`, poolType: '普通中性池', workSegment: i, text: '测试', question: '?', optionA: 'A', optionB: 'B',
    })), skipDuplicates: true });
    for (const [narrativeCategory, subtypes] of Object.entries(groups)) {
      await db.sideTaskItem.createMany({ data: subtypes.split(' ').flatMap(narrativeSubtype =>
        Array.from({length:4}, (_, n) => ({itemCode:`${i}-${narrativeSubtype}-${n}`, poolType:'合作叙事池', workSegment:i,
          narrativeCategory, narrativeSubtype, text:'测试',question:'?',optionA:'A',optionB:'B'}))) });
    }
  }
}
async function main() {
  await seed();
  app = await req('@nestjs/core').NestFactory.create(AppModule, { cors: true, logger: ['error'] });
  req('./dist/src/admin/materials').mountMaterials(app, root);
  await app.listen(3001, '127.0.0.1');
  const exp = app.get(ExperimentService);
  auth = { Authorization: `Bearer ${(await api('/admin/auth/login', { password })).token}` };
  const prompts={systemPromptMain:'完整任务一\n',systemPromptSide:'完整任务二',basicApiKey:'test-only',advancedApiKey:'test-only'};
  const saved=await api('/admin/ai-settings',prompts,0,auth);
  assert(saved.settings.aiConfigVersion.startsWith('flash-v2-'));
  await api('/admin/ai-settings',{systemPromptMain:'   '},400,auth);
  assert.equal((await api('/admin/ai-settings',undefined,0,auth)).settings.systemPromptMain,prompts.systemPromptMain);
  await api('/admin/finance/records', undefined, 401);
  const config = await finance('config');
  assert.equal(config.enabled, false);
  const phones = ['01','02','03'].map(n => (process.argv.includes('--admission')?'000000000':stamp) + n);
  await db.participant.createMany({ data: phones.map(phone => ({ phone })) });
  const before = async () => Promise.all([db.session.count(), db.experimentEvent.count(), db.pairing.count(), db.financeIdentity.count()]);
  const start = await before();
  await finance('config', { ...config, enabled: true });
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1366, height: 850 } });
  page.setDefaultTimeout(8000);
  page.on('pageerror', err => console.error('page error', err.message.slice(0, 100)));
  await page.goto(web + '/login');
  await page.getByText('实验开始5分钟后不再接受登录',{exact:false}).waitFor();
  await page.locator('input').fill(phones[0]);
  await page.getByRole('button', { name: '进入实验' }).click();
  await page.getByText('身份信息补全').waitFor();
  await page.locator('input').first().fill('TEST-PRIVATE');
  assert.equal(await page.getByText('提交并进入匹配').isDisabled(), true);
  assert.equal(await page.evaluate(() => JSON.stringify([sessionStorage,localStorage]).includes('TEST-PRIVATE')), false);
  await page.screenshot({ path: path.join(root,'identity.png') });
  await page.reload();
  assert.deepEqual(await before(), start);
  const first = await api('/auth/login', { phone: phones[0] });
  assert(first.needsIdentity && !first.sessionCode && !first.participantId);
  const identity = { ticket: first.identity.ticket, values: ['TEST-PRIVATE', 'NOT_AN_ID'] };
  await api('/auth/login', { phone: phones[1], identity }, 400);
  await api('/auth/login', { phone: phones[0], identity: { ...identity, values: [' ', 'z'] } }, 400);
  await api('/auth/login', { phone: phones[0], identity: { ...identity, ticket: 'invalid' } }, 400);
  assert.deepEqual(await before(), start);
  await finance('config', { ...config, enabled: true, fields: ['证件','姓名','测试'] });
  const results=await Promise.allSettled([1,2].map(() => api('/auth/login', { phone: phones[0], identity })));
  const pair=results.filter(r=>r.status==='fulfilled').map(r=>r.value);
  assert.equal(pair.length,1);
  assert.match(results.find(r=>r.status==='rejected').reason.message,/409/);
  assert.equal(await db.financeIdentity.count(), start[3] + 1);
  const next = await api('/auth/login', { phone: phones[1] });
  assert.equal(next.identity.fields.length, 3);
  await finance('config', config);
  const joined = await api('/auth/login', { phone: phones[1], identity: { ticket: next.identity.ticket, values: ['TEST-PRIVATE','NOT_AN_ID','x'] } });
  const code = joined.sessionCode;
  assert.equal(code, pair[0].sessionCode);
  const session = await db.session.findUniqueOrThrow({ where: { code }, include: { pairings: true, tasks: { orderBy: { sortOrder: 'asc' } }, randomizationAudit: true } });
  assert.equal(session.experimentSnapshot.sideCorrectPoints, 0.5);
  assert.deepEqual(session.randomizationAudit.experimentRandomization, session.experimentSnapshot);
  const { participantAId: a, participantBId: b } = session.pairings[0];
  const prefix = `/experiment/session/${code}`;
  if (process.argv.includes('--admission')) {
    await require('./verify-admission.cjs')({db,app,browser,api,web,auth,session,a,b,prefix,ExportService,logins,storage});
    return;
  }
  if (process.argv.includes('--workspace-ui')) {
    await require('./verify-workspace-ui.cjs')({ db, browser, web, session, a, b, storage });
    return;
  }
  if (process.argv.includes('--presence')) {
    await require('./verify-presence.cjs')({ db, app, browser, api, web, auth, session, a, b, prefix, ExportService, storage });
    return;
  }
  const rows = (await finance('records')).filter(r => r.session === code);
  assert.equal(rows.length,2);
  assert(!JSON.stringify(rows).includes('TEST-PRIVATE'));
  const ids = rows.map(r => r.id);
  await finance('records', { action: 'export', ids, password: 'wrong' }, 403);
  assert.equal((await finance('records', { action: 'export', ids, password })).records[0].values[0], 'TEST-PRIVATE');
  assert(!JSON.stringify(await db.financeIdentity.findMany()).includes('TEST-PRIVATE'));
  console.log('Identity abandonment, ticket binding, replay, config snapshot, masked list and protected export passed');
  await page.evaluate(token => sessionStorage.setItem('admin_auth_token',token), auth.Authorization.slice(7));
  await page.goto(web + '/admin');
  await page.getByRole('button',{name:'任务2调度',exact:true}).click();
  await page.getByText(/末题 19:30/).waitFor();
  const interval = page.getByRole('spinbutton',{name:/题目到达间隔/});
  assert.equal(await interval.inputValue(),'30');
  await interval.fill('45');
  assert(await page.getByRole('button',{name:'保存配置',exact:true}).isDisabled());
  await interval.fill('30');
  await page.getByRole('button',{name:'保存配置',exact:true}).click();
  await page.getByText('已保存并核对，新配对生效').waitFor();
  await page.getByRole('button',{name:'AI 参数',exact:true}).click();
  const promptBox=page.getByLabel('任务 1 完整系统提示词');
  await promptBox.waitFor();
  assert.equal(await promptBox.inputValue(),prompts.systemPromptMain);
  await promptBox.fill('  ');
  assert(await page.getByRole('button',{name:'保存配置',exact:true}).isDisabled());
  await page.getByRole('button',{ name:'实验配置',exact:true }).click();
  await page.getByText('开启身份信息补全').waitFor();
  await page.getByRole('button',{ name:'财务资料',exact:true }).click();
  await page.getByText(code).first().waitFor();
  assert(!(await page.locator('body').innerText()).includes('TEST-PRIVATE'));
  for (const [role, id] of [['A', a], ['B', b]]) {
    await page.evaluate(({role,id,code,credentials}) => {
      sessionStorage.clear();
      Object.assign(sessionStorage,credentials);
      sessionStorage.setItem('exp_participant_id', id);
      sessionStorage.setItem('exp_role', role);
      sessionStorage.setItem('exp_session_code', code);
    }, {role,id,code,credentials:storage(id)});
    await page.goto(web + '/instruction');
    await page.getByText('得 0.5 分', {exact:true}).waitFor();
    assert((await page.locator('body').innerText()).includes(role === 'A' ? '作为角色A' : '你的任务分为两个阶段'));
    await page.goto(web + '/instruction/task-preview');
    await page.getByText('团队绩效提醒').waitFor();
    assert((await page.locator('body').innerText()).includes(role === 'A' ? '本次不填写' : 'A端任务表中的材料线索记录。'));
  }
  await page.goto('about:blank');
  const [t, t2] = session.tasks;
  const zero = Date.now();
  const at = ms => new Date(zero + ms);
  const segment = (index, start, end, completedAt) => db.sessionSegmentState.updateMany({
    where: { sessionId: session.id, segmentIndex: index }, data: { startedAt: at(start), endsAt: at(end), completedAt },
  });
  await segment(1,-1500000,-200000,at(-200000));
  await segment(2,-200000,-140000,at(-140000));
  await segment(3,-100000,1100000,null);
  await db.session.update({where:{id:session.id},data:{ status:'IN_PROGRESS',runtimePhase:'FORMAL_WORK',currentPhase:'FORMAL',
    currentSegmentType:'WORK',currentSegmentIndex:3,currentSegmentStarts:at(-100000),currentSegmentEnds:at(1100000) }});
  await db.taskAssignment.update({where:{id:t.id},data:{bAssignedAt:at(-320000),bSequenceIndex:1,aSubmittedAt:at(-335000),aUnlockedForBAt:at(-335000),
    aDraft:{metrics:{content:'HIDDEN-METRIC'},materialClues:[{materialName:'1',riskStatus:'NONE',opportunityStatus:'HAS',opportunityEvidence:'样例线索'}],handoffMemo:'memo'}, bDraft:{overallAssessment:'BEFORE'}}});
  const taskUrl = `${prefix}/tasks/${t.id}`;
  const post = (op,status) => api(`${taskUrl}/${op}`,{},status,{'X-Participant-Id':b});
  const runtime = () => api(`${prefix}/runtime?participantId=${b}`);
  const pre = await runtime();
  assert(!pre.bCanSubmit && pre.taskRemainingSeconds <= 80 && pre.taskRemainingSeconds > 70);
  assert(!JSON.stringify(pre).includes('A.txt'));
  assert.equal((await fetch(base+`/uploads/materials/${t.companyId}/A.txt`)).status,403);
  assert.equal(await (await fetch(base+pre.currentTask.company.materials.find(m=>m.id==='B').url)).text(),'测试材料正文-B');
  for (const op of ['view-a-info','view-a-materials','b-complete']) await post(op,400);
  await api(`${taskUrl}/draft?role=A&participantId=${b}`,undefined,400);
  await api(`${prefix}/tasks`,undefined,401);
  await api(`${taskUrl}/snapshots`,undefined,401);
  await api(`${prefix}/progress`,undefined,401);
  await api(`${taskUrl}/draft`,{role:'B',section:'feedback',participantId:b,payload:{}},400);
  const scope = { sessionId: session.id, segmentIndex: 3 };
  const plans = await db.sideTaskPlan.findMany({where:scope,orderBy:{queueOrder:'asc'},take:3});
  assert.equal(plans.length,3);
  await db.sideTaskPlan.updateMany({where:scope,data:{scheduledAt:at(500000)}});
  await db.sideTaskPlan.updateMany({where:{id:{in:plans.slice(0,2).map(p=>p.id)}},data:{scheduledAt:at(-1000)}});
  await page.goto(web+'/workspace/b');
  await page.getByText(/后可提交/).first().waitFor();
  await page.getByText('测试材料正文-B').first().waitFor();
  await page.getByText('A的任务结果',{exact:true}).first().click();
  await page.getByText('A的任务结果尚未同步，请稍后').waitFor();
  assert.equal(await page.locator('strong').filter({hasText:'否则请至少填写一条'}).count(),2);
  await page.screenshot({path:path.join(root,'before.png')});
  if(process.env.AUDIT_TIMING==='1'){
    const toggle=page.locator('[data-tutorial-anchor=sidetask-toggle]');
    await toggle.click();
    await page.locator('[data-tutorial-anchor=sidetask-option]').waitFor();
    await page.keyboard.press('Escape');
    await page.getByText('任务2处理区',{exact:true}).waitFor({state:'hidden'});
    await page.waitForTimeout(500);
    const switches=await db.experimentEvent.findMany({where:{participantId:b,eventType:{in:['side_area_entered','main_area_returned']}}});
    console.log('Esc audit',switches.map(s=>[s.eventType,!!s.taskAssignmentId,!!s.companyId]));
    await toggle.click();
    assert.equal(switches.length,2);
    assert(switches.every(s=>s.taskAssignmentId===t.id && s.companyId && s.payload.visitId===switches[0].payload.visitId));
    assert.equal(switches.find(s=>s.eventType==='main_area_returned').payload.source,'escape');
    const attempts=[];
    let failing=true;
    await page.route(`**/sidetask/${plans[0].id}/answer`,r=>{
      if(r.request().method()!=='POST') return r.continue();
      attempts.push([r.request().headers()['idempotency-key'],r.request().postData()]);
      return failing ? r.fulfill({status:503,headers:{'access-control-allow-origin':'*'}}) : r.continue();
    });
    await page.locator('[data-tutorial-anchor=sidetask-option]').click();
    await page.getByText(/未确认保存/).waitFor({timeout:8000});
    const savedAnswers=await db.sideTaskExposureLog.count({where:{participantId:b,eventType:'side_task_answered'}});
    assert.equal(savedAnswers,0);
    assert(!(await page.locator('.side-panel-shell').innerText()).includes('已处理 (1)'));
    failing=false;
    const originalAnswer=exp.answerSideTask.bind(exp);
    let failOnce=true;
    exp.answerSideTask=(...args)=>{
      if(failOnce){failOnce=false;throw Error('Injected server failure before transaction');}
      return originalAnswer(...args);
    };
    await Promise.all([page.waitForResponse(r=>r.url().endsWith(`/${plans[0].id}/answer`) && r.request().method()==='POST' && r.ok()),page.reload()]);
    exp.answerSideTask=originalAnswer;
    assert.equal(attempts.length,5);
    assert.equal(new Set(attempts.map(a=>JSON.stringify(a))).size,1);
    const saved=await db.sideTaskExposureLog.findFirstOrThrow({where:{participantId:b,eventType:'side_task_answered'}});
    assert.equal(saved.payload.reactionTimeMsV2,JSON.parse(attempts[0][1]).timing.reactionTimeMsV2);
    const item=await db.sideTaskItem.findUniqueOrThrow({where:{id:plans[1].itemId}});
    const replies=await Promise.all([item.optionA,item.optionB].map(answer=>exp.answerSideTask(code,plans[1].id,b,answer)));
    assert.equal(replies[0].answer,replies[1].answer);
    for(const model of [db.sideTaskExposureLog,db.experimentEvent])
      assert.equal(await model.count({where:{participantId:b,eventType:'side_task_answered'}}),2);
    await assert.rejects(exp.answerSideTask(code,plans[2].id,b,item.optionA));
    console.log('503, reload, immutable click, concurrent answers and unreleased plan PASS');
    return;
  }
  const show = i => page.getByText(`任务2题目 #${plans[i].queueOrder}`,{exact:true}).waitFor({timeout:6000});
  const select = i => page.getByText(`#${plans[i].queueOrder}`,{exact:true}).click({timeout:6000});
  const answer = () => page.locator('[data-tutorial-anchor=sidetask-option]').click({timeout:6000});
  await page.locator('[data-tutorial-anchor=sidetask-toggle]').click();
  await show(0);
  await select(1);
  await show(1);
  await select(0);
  await show(0);
  let dropped = 0;
  await page.route(`**/sidetask/${plans[2].id}/exposure`,route=>{
    if(route.request().method()==='POST' && route.request().postDataJSON().eventType==='side_task_opened'){
      dropped++;
      return route.abort();
    }
    return route.continue();
  });
  await db.sideTaskPlan.update({where:{id:plans[2].id},data:{scheduledAt:at(-500)}});
  exp.emitRuntimeInvalidated(code);
  await page.getByText(`#${plans[2].queueOrder}`,{exact:true}).waitFor({timeout:10000});
  await answer();
  await show(1);
  await answer();
  await show(2);
  await page.waitForTimeout(150);
  await Promise.all([page.waitForResponse(r=>r.url().endsWith(`/${plans[2].id}/answer`) && r.request().method()==='POST' && r.ok()),answer()]);
  assert.equal(dropped,1);
  const details = await db.sideTaskExposureLog.findMany({where:{participantId:b,eventType:'side_task_answered'}});
  assert.equal(details.length,3);
  for(const [i,p] of plans.entries()){
    const payload = details.find(d=>d.sideTaskPlanId===p.id).payload;
    assert.equal(payload.viewCount,i===2?1:2);
    assert(payload.cumulativeViewDurationMs>=payload.reactionTimeMsV2);
    if(i===2) assert(payload.reactionTimeMsV2>=100);
  }
  await page.goto('about:blank');
  await segment(3,-180500,1019500,null);
  await db.session.update({where:{id:session.id},data:{currentSegmentStarts:at(-180500),currentSegmentEnds:at(1019500)}});
  await exp.saveTaskDraft(code,t.id,{role:'B',participantId:b,payload:{overallAssessment:'投资'.repeat(75)},expectedRevision:0,mutationId:'after'});
  await Promise.all([runtime(),runtime(),runtime()]);
  const snapshots = await db.taskSnapshot.findMany({where:{taskAssignmentId:t.id,snapshotType:'b_five_minute_snapshot'}});
  assert.equal(snapshots.length,1);
  assert.equal(snapshots[0].payload.bDraft.overallAssessment,'BEFORE');
  assert.equal(snapshots[0].payload.targetAt,at(-500).toISOString());
  assert((await runtime()).bCanSubmit);
  await page.goto(web+'/workspace/b');
  await page.getByText('可提交',{exact:true}).first().waitFor();
  await page.getByText('A的任务结果',{exact:true}).first().click();
  await page.getByText('A的任务结果已同步').waitFor();
  await page.getByRole('button',{name:'查看A的任务结果'}).click();
  await page.getByText('机会：样例线索').waitFor();
  assert.equal(await page.getByText('风险：未发现',{exact:true}).count(),1);
  assert.equal(await page.getByText('风险：未填写',{exact:true}).count(),5);
  await page.goto('about:blank');
  await api(`${taskUrl}/view-a-info`,{},400,{'X-Participant-Id':a});
  await Promise.all([post('view-a-info'),post('view-a-info'),post('view-a-materials')]);
  assert.equal(await db.experimentEvent.count({where:{sessionId:session.id,eventType:'b_viewed_a_info'}}),1);
  const handoff=await db.experimentEvent.findFirstOrThrow({where:{sessionId:session.id,eventType:'b_handoff_rendered'}});
  assert.deepEqual([handoff.payload.rowCount,handoff.payload.missingCount],[6,10]);
  assert.equal(await (await fetch(base+(await runtime()).currentTask.company.materials.find(m=>m.id==='A').url)).text(),'测试材料正文-A');
  const shared = await api(`${taskUrl}/draft?role=A&participantId=${b}`);
  assert(shared.shared && !JSON.stringify(shared).includes('HIDDEN-METRIC'));
  await db.taskAssignment.update({where:{id:t2.id},data:{aSubmittedAt:at(-2000),aUnlockedForBAt:at(-2000)}});
  await Promise.all([post('b-complete'),post('b-complete')]);
  const after = await runtime();
  assert.equal(after.currentTask.id,t2.id);
  assert(!after.bCanSubmit && after.taskRemainingSeconds >= 298);
  await db.taskAssignment.update({ where: { id: t2.id }, data: { bAssignedAt: at(-330000), aSubmittedAt: null, aUnlockedForBAt: null,
    aStartedAt: at(-5000), aDeadlineAt: at(150000) } });
  assert(!(await runtime()).bCanSubmit);
  assert.equal(await db.taskSnapshot.count({where:{taskAssignmentId:t2.id,snapshotType:'b_five_minute_snapshot'}}),1);
  await db.taskAssignment.update({where:{id:t2.id},data:{aDeadlineAt:at(-100)}});
  assert((await runtime()).bCanSubmit);
  await api(`${prefix}/tasks/${t2.id}/b-complete`,{},0,{'X-Participant-Id':b});
  assert.equal((await db.taskAssignment.findUnique({where:{id:t2.id}})).bViewedAInfoAt,null);
  console.log('Admin, both instruction/preview pages, B countdown, gates, first-view events, snapshot before draft, duplicate submit and reassignment passed');
  const job = await app.get(ExportService).createExportJob({sessionCodes:[code],includeIncompleteSessions:true});
  assert.equal(job.job.status,'completed');
  const csv=fs.readFileSync(path.join(job.job.outputDir,'analysis','07_任务2作答.csv'),'utf8');
  assert.equal(csv.split('\n').filter(line=>line.includes('item_v2')).length,3);
  assert(csv.includes('reactionTimeMsV2'));
  const files = fs.readdirSync(job.job.outputDir,{recursive:true}).filter(f=>/\.jsonl?$/.test(f));
  let verified=0, timed=0;
  for(const file of files) {
    const raw=fs.readFileSync(path.join(job.job.outputDir,file),'utf8');
    if(file.endsWith('side_responses.jsonl')) for(const line of raw.split(/\r?\n/).filter(Boolean)){
      const row=JSON.parse(line);
      if(row.participantId!==b || !row.answeredAt) continue;
      const saved=details.find(d=>d.sideTaskPlanId===row.planId).payload;
      assert.equal(row.reactionTimeMsV2,saved.reactionTimeMsV2);
      assert.equal(row.reactionTimeMs,row.reactionTimeMsV2);
      timed++;
    }
    assert(!/TEST-PRIVATE|NOT_AN_ID|ciphertext|FINANCE_IDENTITY_KEY/.test(raw));
    if(file.endsWith('company_metadata.json')) {
      const m=JSON.parse(raw);
      if(m.task.taskAssignmentId===t.id) {
        assert.equal(m.timing.bEarlyViewFlag,false);
        assert.equal(m.timing.bReviewThresholdAt,m.timing.bCanSubmitAt);
        assert.equal(m.timing.bPausedDurationMs,19500);
        verified++;
      }
    }
  }
  assert(verified);
  assert.equal(timed,3);
  await db.session.update({where:{id:session.id},data:{runtimePhase:'FORMAL_BREAK',currentSegmentIndex:4,currentSegmentEnds:new Date(Date.now()+60000)}});
  const survey = {participantId:b,segmentIndex:4,answers:{'SEG-FATIGUE':4}};
  await api(prefix+'/questionnaire/draft',{...survey,segmentIndex:2},400);
  await api(prefix+'/questionnaire',{...survey,segmentIndex:2},400);
  await api(prefix+'/questionnaire/draft',survey);
  await Promise.all([api(prefix+'/questionnaire',survey),api(prefix+'/questionnaire',survey)]);
  await api(prefix+'/questionnaire/draft',survey);
  const where = {sessionId:session.id,segmentIndex:4,participantId:b};
  assert.equal(await db.questionnaireResponse.count({where}),1);
  assert.equal((await db.questionnaireDraft.findFirstOrThrow({where})).status,'SUBMITTED');
  await db.session.update({where:{id:session.id},data:{currentSegmentEnds:new Date(Date.now()-1000)}});
  await runtime();
  const deadlines = await db.experimentEvent.findMany({where:{sessionId:session.id,eventType:'survey_deadline_unsubmitted'}});
  assert.deepEqual(deadlines.map(e=>e.participantId),[a]);
  console.log('Survey stage guard, duplicate submission, late draft and deadline passed');
  console.log('Side timing: revisit, live arrival, auto-advance, dropped opening, 3 answers and JSONL/CSV passed');
  await finance('records',{action:'delete',ids,password},400);
  await finance('records',{action:'delete',ids:[ids[0]],password,confirm:'确认删除'});
  assert.equal(await db.financeIdentity.count(),start[3]+1);
  await finance('records',{action:'delete',ids:[ids[1]],password,confirm:'确认删除'});
  assert.equal(await db.financeIdentity.count(),start[3]);
  assert.equal(await db.session.count(),start[0]+1);
  console.log(`Research isolation and corrected timing in ${files.length} JSON/JSONL files, scoped deletion passed`);
}
main().catch(err=>{console.error(err.stack?.slice(-1350));process.exitCode=1}).finally(async()=>{await browser?.close(); await app?.close(); await db.$disconnect();});
