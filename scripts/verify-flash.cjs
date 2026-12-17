// Isolated integration test. The paid path is opt-in and expires with the approved window.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createRequire } = require('node:module');
const { chromium } = require('playwright');
const req = createRequire(path.resolve(__dirname, '../apps/server/package.json'));
const root = path.resolve(__dirname, '../output/flash-20261215');
fs.mkdirSync(root, { recursive: true });
const stamp = Date.now().toString();
const mode = process.argv[2] ?? 'mock';
const paid = ['smoke', 'load', 'browser-paid'].includes(mode);
const url = 'postgresql://postgres:local_sandbox_only@127.0.0.1:15435/flash_test';
process.env.DATABASE_URL = url;
process.env.STORAGE_ROOT = root;
process.env.ADMIN_PASSWORD = randomUUID();
const ledger = path.join(root, 'reserved');
function reserve(small = false) {
  if (new Date().toISOString() >= '2026-12-15T16:00:00.000Z') throw Error('Test window closed');
  fs.mkdirSync(ledger, { recursive: true });
  // 64k input at 2 CNY/M + 4096 output at 8 CNY/M < 0.20. Never refund an aborted call.
  // <= 16 KiB text-only requests: 24k input + 4096 output at peak rates < 0.10.
  const lock = path.join(root, 'reserve.lock');
  const fd = fs.openSync(lock, 'wx');
  try {
    const cents = fs.readdirSync(ledger).reduce((sum, file) =>
      sum + Math.round(JSON.parse(fs.readFileSync(path.join(ledger, file))).cny * 100), 0);
    const cost = small ? 10 : 20;
    if (!Number.isInteger(cents) || cents + cost > 2000) throw Error('Test budget exhausted');
    fs.writeFileSync(path.join(ledger, `${randomUUID()}.json`), JSON.stringify({ stamp, mode, cny: cost / 100 }), { flag: 'wx' });
  } finally { fs.closeSync(fd); fs.unlinkSync(lock); }
}
const db = new (req('@prisma/client').PrismaClient)({ datasources: { db: { url } } });
const { AiService } = require('../apps/server/dist/src/ai/ai.service');
const { aiProfile } = require('../apps/server/dist/src/ai/flash');
const { ExportService } = require('../apps/server/dist/src/recording/export.service');
const { StorageService } = require('../apps/server/dist/src/recording/storage.service');
const { ExperimentAuditService } = require('../apps/server/dist/src/recording/experiment-audit.service');
const config = new (req('@nestjs/config').ConfigService)();
const storage = new StorageService(config);
const ai = new AiService(config, db, new ExperimentAuditService(db), storage);
const originalFetch = global.fetch;
const prompts={systemPromptMain:' task-1\n',systemPromptSide:'task-2\n'};
let concurrent = 0, peak = 0, calls = 0;
const rows = [];
global.fetch = async (address, init) => {
  if (address !== 'https://api.deepseek.com/chat/completions') {
    assert.equal(new URL(address).hostname, '127.0.0.1');
    return originalFetch(address, init);
  }
  const body = JSON.parse(init.body);
  if (mode==='mock') {
    const system=body.messages.filter(m=>m.role==='system');
    assert.equal(system.length,1);
    assert.equal(system[0].content,body.messages.at(-1).content==='side'?prompts.systemPromptSide:prompts.systemPromptMain);
  }
  assert.equal(body.model, 'deepseek-flash');
  assert.ok(['enabled', 'disabled'].includes(body.thinking.type));
  assert.equal(body.reasoning_effort, body.thinking.type === 'enabled' ? 'high' : undefined);
  assert.ok(Buffer.byteLength(init.body) < 50000);
  calls++;
  if (!paid) {
    await new Promise(resolve => setTimeout(resolve, 150));
    const frame = JSON.stringify({ model: 'mock', choices: [{ delta: { content: ' 31' }, finish_reason: 'stop' }] });
    return new Response(new ReadableStream({ start(controller) {
      controller.enqueue(Buffer.from('data: {"choices":[{"delta":{"content":"##"}}]}\n\n'));
      setTimeout(() => { controller.enqueue(Buffer.from(`data: ${frame}\n\ndata: [DONE]\n`)); controller.close(); }, 130);
    } }));
  }
  const key = fs.readFileSync(process.env.FLASH_KEY_FILE, 'utf8').trim();
  body.max_tokens ??= 4096;
  assert.ok(body.max_tokens <= 4096);
  reserve(Buffer.byteLength(init.body) < 16000 && !init.body.includes('image_url'));
  return originalFetch(address, { ...init, body: JSON.stringify(body), headers: { ...init.headers, Authorization: `Bearer ${key}` } });
};
let browser, app;
async function user(i, profile) {
  const level = i % 2 ? 'ADVANCED' : 'BASIC';
  const code = `FLASH${stamp}T${i}`;
  const start = new Date();
  const snapshot = { experimentMode: 'formal', experimentCondition: level === 'BASIC' ? 'A1' : 'A2',
    aiCondition: level, aiEnabled: true, aiConfigVersion: profile.id, segmentAiStates: { 1: level, 2: level, 3: level },
    onlineIntegrity: { enabled: false } };
  const session = await db.session.create({ data: {
    code, status: 'IN_PROGRESS', currentPhase: 'FORMAL', currentSegmentIndex: 1, runtimePhase: 'FORMAL_WORK',
    currentSegmentType: 'WORK', currentSegmentStarts: start, currentSegmentEnds: new Date(+start + 1200000),
    experimentMode: 'formal', experimentCondition: snapshot.experimentCondition, experimentSnapshot: snapshot,
    randomizationAudit: { create: { roleAssignmentMethod: 'fixture', roleAssignmentSeed: code, roleAssignedAt: start,
      companySequenceMethod: 'fixture', companySequenceSeed: code, companySequenceGeneratedAt: start,
      companySequence: [{ companyId: 'FLASHCO', sequenceIndex: 1 }], experimentRandomization: snapshot } },
    pairings: { create: { participantA: { create: { role: 'A' } }, participantB: { create: { role: 'B' } } } },
    tasks: { create: { sortOrder: 1, sequenceIndex: 1, companyId: 'FLASHCO', aStartedAt: start, aDeadlineAt: new Date(+start + 300000),
      ...(mode==='mock' && i%8>=4 ? { bSequenceIndex:1, bAssignedAt:start } : {}) } },
    segmentStates: { create: { phase: 'FORMAL', segmentIndex: 1, type: 'WORK', startedAt: start, endsAt: new Date(+start + 1200000) } },
    sideTaskPlans: { create: { itemId: 'FLASHITEM', segmentIndex: 1, queueOrder: 1, dispatchMode: 'continuous', narrativeGroup: 'neutral_info' } },
  }, include: { pairings: true, tasks: true, sideTaskPlans: true } });
  const role=mode==='mock' && i%8>=4?'B':'A';
  return { participantId: session.pairings[0][`participant${role}Id`], sessionCode: code, phase: 'formal', segmentIndex: 1, role,
    taskAssignmentId: session.tasks[0].id, companyId: 'FLASHCO', contextType: 'main', aiLevel: level,
    message: mode==='mock'?(i%4>=2?'side':'main'):'材料称某公司营收增长，但未提供来源。请用三点说明如何核对证据，合计不超过80个汉字。',
    ...(i % 4 >= 2 ? { contextType: 'side', sideTaskPlanId: session.sideTaskPlans[0].id } : {}) };
}
async function run(input, size) {
  const begin = Date.now();
  let first, text = '', id;
  peak = Math.max(peak, ++concurrent);
  try {
    await ai.chatStream(input, { onStart: data => { id = data.requestId; }, onDelta: delta => {
      if (delta.trim()) first ??= Date.now() - begin;
      text += delta;
    } });
  } finally { concurrent--; }
  const total = Date.now() - begin;
  const logs = await db.aiMessageLog.findMany({ where: { requestId: id } });
  assert.equal(logs.length, 2);
  const answer = logs.find(m => m.messageRole === 'assistant');
  assert.equal(answer.content, text);
  assert.equal(answer.aiLevel, input.aiLevel);
  assert.equal(answer.inference.thinkingEnabled, input.aiLevel === 'ADVANCED');
  if(mode==='mock') {
    const text=input.contextType==='side'?prompts.systemPromptSide:prompts.systemPromptMain;
    assert.equal(answer.inference.systemPromptHash,require('node:crypto').createHash('sha256').update(text).digest('hex'));
    assert.equal(answer.inference.systemPromptLength,text.length);
    assert.equal(answer.inference.promptAssemblyVersion,'admin_only_v2');
  }
  const events = await db.experimentEvent.findMany({ where: { participantId: input.participantId, payload: { path: ['requestId'], equals: id } } });
  for (const type of ['ai_wait_started', 'ai_wait_ended']) assert.equal(events.filter(e => e.eventType === type).length, 1);
  assert.ok(!JSON.stringify(answer).includes('reasoning_content'));
  rows.push({ size, level: input.aiLevel, task: input.contextType, first, total, ...answer.inference });
  return text;
}
async function ui(input) {
  const { NestFactory } = req('@nestjs/core');
  const { AppModule } = require('../apps/server/dist/src/app.module');
  app = await NestFactory.create(AppModule, { cors: true, logger: false });
  await app.listen(3001, '127.0.0.1');
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  page.on('pageerror', e => console.log('browser error:', e.message.slice(0, 150)));
  page.on('requestfailed', r => console.log('network', new URL(r.url()).pathname, r.failure()?.errorText));
  page.on('response', async r => {
    if (!r.ok() && r.status() >= 400) console.log(new URL(r.url()).pathname, r.status(), (await r.text().catch(() => '')).slice(0,120));
  });
  await page.addInitScript(({ participantId, sessionCode }) => {
    sessionStorage.setItem('exp_participant_id', participantId);
    sessionStorage.setItem('exp_session_code', sessionCode);
    sessionStorage.setItem('exp_role', 'A');
  }, input);
  const origin = 'http://127.0.0.1:13000';
  await page.goto(origin + '/workspace/a');
  const field = page.locator('[data-tutorial-anchor="ai-input"]');
  await field.waitFor({ timeout: 6500 }).catch(async e => {
    console.log(page.url(), (await page.locator('body').innerText()).slice(0,250));
    throw e;
  });
  const visible = page.waitForResponse(r => r.url().endsWith('/ai/first-visible') && r.request().method() === 'POST', { timeout: 12000 }).catch(() => null);
  await field.fill(input.message);
  if(mode==='browser-covered') await page.addStyleTag({content:'body::after{content:"";position:fixed;inset:0;background:white;z-index:2147483647}'});
  await field.press('Enter');
  if(mode==='browser-covered'){
    await page.locator('[data-ai-stream]').waitFor();
    await page.waitForTimeout(700);
    const covered=await db.aiMessageLog.findFirstOrThrow({where:{participantId:input.participantId,messageRole:'user'}});
    assert.equal(covered.firstVisibleLatencyMs,null);
    await page.addStyleTag({content:'body::after{display:none!important}'});
  }
  const response = await visible;
  if (!response) {
    await page.screenshot({ path: path.join(root, 'visibility-check.png') });
    throw Error('firstVisible missing');
  }
  assert.equal((await response.json()).recorded, true);
  await page.locator('[data-ai-stream][data-ai-message-content-id]:not([data-ai-message-content-id^="assistant-stream"])').waitFor();
  await page.screenshot({ path: path.join(root, 'workspace.png') });
  const logs = await db.aiMessageLog.findMany({ where: { participantId: input.participantId } });
  assert.equal(logs.length, 2);
  const line = logs.find(m => m.messageRole === 'user');
  console.log({ visibleMs: line.firstVisibleLatencyMs, renderMs: line.renderLatencyMs, inference: logs.find(m => m.messageRole === 'assistant').inference });
  const auth = await page.request.post('http://127.0.0.1:3001/admin/auth/login', { data: { password: process.env.ADMIN_PASSWORD } });
  await page.evaluate(token => sessionStorage.setItem('admin_auth_token', token), (await auth.json()).token);
  await page.goto(origin + '/admin');
  await page.getByText('AI 参数', { exact: true }).first().click({ timeout: 8000 });
  await page.getByText('思考：开启 (high)').waitFor({ timeout: 6000 });
  await page.screenshot({ path: path.join(root, 'admin.png') });
  await page.getByText('测试已保存配置（计费）').first().click();
  await page.getByText(/首正文/).first().waitFor();
  assert.equal(await db.aiMessageLog.count({ where: { participantId: input.participantId } }), 2);
}
async function main() {
  const settings = await db.aiSettings.upsert({ where: { id: 'default' }, create: { id: 'default', basicApiKey: 'synthetic', advancedApiKey: 'synthetic', ...prompts }, update: paid?{}:prompts });
  const profile = aiProfile(settings);
  await db.aiProfile.upsert({ where: { id: profile.id }, create: profile, update: {} });
  await db.company.upsert({ where: { id: 'FLASHCO' }, create: { id: 'FLASHCO', name: '测试项目', sector: 'test', summary: '', tags: [], roundLabel: 'X', materials: [] }, update: {} });
  await db.sideTaskItem.upsert({ where: { id: 'FLASHITEM' }, create: { id: 'FLASHITEM', itemCode: 'FLASHITEM', poolType: '普通中性池', workSegment: 1, text: 'test', question: '?', optionA: 'A', optionB: 'B' }, update: {} });
  const sizes = mode === 'load' ? [20, 40] : mode === 'mock' ? [60] : [2];
  const users = await Promise.all(Array.from({ length: Math.max(...sizes) }, (_, i) => user(i, profile)));
  if(mode==='mock') {
    assert.equal(new Set(users.map(u=>`${u.role}:${u.contextType}:${u.aiLevel}`)).size,8);
    await db.aiSettings.update({where:{id:'default'},data:{systemPromptMain:'different after pairing'}});
  }
  if (mode.startsWith('browser') || mode === 'smoke') browser = await chromium.launch();
  if (mode.startsWith('browser')) await ui(users[0]);
  else if (mode === 'smoke') {
    await run(users[0], 1);
    const page = await browser.newPage({ viewport: { width: 260, height: 98 } });
    await page.setContent('<div style="font: bold 52px Arial">57219</div>');
    const image = 'data:image/png;base64,' + (await page.screenshot()).toString('base64');
    const first = await run({ ...users[1], attachments: [image], message: '仅回复图中五位数字。' }, 1);
    assert.ok(first.includes('57219'));
    const follow = await run({ ...users[1], message: '上一张图片的数字再加1是多少？仅回复数字。' }, 1);
    assert.ok(follow.includes('57220'));
    console.log('vision + follow-up OK');
  } else {
    for (const size of sizes) {
      const results = await Promise.allSettled(users.slice(0, size).map(u => run(u, size)));
      const errors = results.filter(r => r.status === 'rejected');
      console.log({ size, completed: size - errors.length, error: errors[0]?.reason?.message?.slice(0, 100), code: errors.map(e => e.reason.cause?.code) });
      if (errors.length) throw Error('Stopping load');
    }
  }
  if(mode==='mock') await db.taskAssignment.updateMany({
    where:{id:{in:users.filter(u=>u.role==='B' && u.contextType==='main').map(u=>u.taskAssignmentId)}},
    data:{bSequenceIndex:null,bAssignedAt:null},
  });
  const report = await new ExportService(db, storage).createExportJob({ sessionCodes: users.map(u => u.sessionCode), includeIncompleteSessions:true });
  assert.equal(report.job.status, 'completed');
  if(mode==='mock') {
    const csv=fs.readFileSync(path.join(report.job.outputDir,'analysis','08_AI交互.csv'),'utf8');
    assert.equal(csv.split('admin_only_v2').length-1,calls);
    const quality=fs.readFileSync(path.join(report.job.outputDir,'analysis','11_数据质量.csv'),'utf8');
    assert.equal(quality.split('unassigned_ai').length-1,users.filter(u=>u.role==='B' && u.contextType==='main').length);
    for(const row of rows) assert(csv.includes(row.systemPromptHash));
  }
  const files = fs.readdirSync(report.job.outputDir, { recursive: true }).filter(f => /\.jsonl?$/.test(f));
  let answers = 0, windows = 0;
  for (const file of files) {
    const raw = fs.readFileSync(path.join(report.job.outputDir, file), 'utf8');
    assert.ok(!/reasoning_content|base64,|[aA]piKey/.test(raw));
    if (file.endsWith('.jsonl')) {
      for (const line of raw.split('\n').filter(Boolean)) {
        const obj = JSON.parse(line);
        if (file.endsWith('ai_messages.jsonl') && obj.messageRole === 'assistant') {
          assert.equal(obj.aiConfigVersion, profile.id);
          assert.notEqual(obj.firstContentLatencyMs, null);
          answers++;
        }
      }
    } else if (file.endsWith('timestamps.json')) {
      for (const w of JSON.parse(raw).aiWaitWindows) {
        assert.ok(w.endedAt && w.startedAt && w.aiConfigVersion === profile.id);
        windows++;
      }
    } else JSON.parse(raw);
  }
  console.log({ calls, peak, files: files.length, answers, windows, archive: path.basename(report.job.archivePath) });
  assert.equal(windows, mode.startsWith('browser') ? 1 : calls);
  assert.equal(answers,windows);
}
main().catch(e => { console.error(e.message.slice(0, 250), e.stack?.split('\n').find(s => s.includes('verify-flash.cjs'))); process.exitCode = 1; })
  .finally(async () => {
    fs.writeFileSync(path.join(root, `${mode}-${stamp}.json`), JSON.stringify({ calls, peak, rows }, null, 2));
    await browser?.close(); await app?.close(); await db.$disconnect();
  });
