// Called only from the disposable local verify-meeting12 database.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

module.exports = async ({
  db,
  app,
  browser,
  api,
  web,
  auth,
  session,
  b,
  prefix,
  ExportService,
  logins,
  storage,
}) => {
  const output = path.resolve(__dirname, '../output/playwright/admission');
  fs.mkdirSync(output, { recursive: true });
  const old = logins.get(b);
  await api('/auth/login', { phone: 'obsolete' }, 409, { Origin: web });
  const phone = (await db.participant.findUniqueOrThrow({ where: { id: b } })).phone;
  const age = (login, ms, field = 'lastSeenAt') =>
    db.admission.update({ where: { id: login.admissionId }, data: { [field]: new Date(Date.now() - ms) } });
  const wait = (login, action = 'pulse') =>
    api('/auth/queue', { id: login.admissionId, action }, 201, { 'X-Experiment-Token': login.token });
  const create = async (name) => {
    const phone = `test-${name}`;
    await db.participant.create({ data: { phone } });
    return api('/auth/login', { phone });
  };
  const queue = () => api('/admin/queue', undefined, 200, auth);
  const detail = `/admin/monitor/${session.code}/person/B`;
  await api(detail, undefined, 401);
  await api('/admin/queue', undefined, 401);
  await api('/admin/queue/end', {}, 401);
  const page = await browser.newPage({ viewport: { width: 1366, height: 800 } });
  page.setDefaultTimeout(14000);
  await page.goto(web + '/login');
  await page.locator('input').fill(phone);
  await page.getByRole('button', { name: '进入实验' }).click();
  await page.getByText(/该账号已在其他/).waitFor();
  const stale = await browser.newPage();
  await stale.goto(web + '/login');
  await stale.evaluate((data) => Object.assign(sessionStorage, data), {
    ...storage(b),
    exp_role: 'B',
    exp_session_code: session.code,
    exp_participant_id: b,
  });
  await stale.goto(web + '/instruction');
  await stale.getByText('得 0.5 分', { exact: true }).waitFor();
  await stale.context().setOffline(true);
  await age(old, 31000);
  const fresh = await api('/auth/login', { phone });
  assert.equal(fresh.sessionCode, session.code);
  assert.equal(fresh.version, 2);
  await api(prefix + '/presence', { participantId: b });
  const before = await db.experimentEvent.count();
  const bad = { 'X-Experiment-Token': old.token, 'X-Experiment-Participant': b };
  for (const suffix of [
    'progress',
    'questionnaire',
    'questionnaire/draft',
    'tasks/x/draft',
    'tasks/x/view-a-info',
    'sidetask/x/answer',
    'integrity/heartbeat',
    'integrity/quit',
    'pre-formal-quit',
    'presence',
  ])
    await api(prefix + '/' + suffix, { participantId: b, role: 'B' }, 401, bad);
  await api('/ai/chat', { sessionCode: session.code, participantId: b }, 401, bad);
  assert.equal(await db.experimentEvent.count(), before);
  await stale.context().setOffline(false);
  await stale.getByText('本页面的登录已失效').waitFor({ timeout: 22000 });
  await stale.close();
  const person = await api(detail, undefined, 200, auth);
  assert.equal(person.access.reloginCount, 1);
  assert(person.access.staleWriteRejectedCount >= 11);
  assert(person.access.duplicateLoginBlockedCount >= 1);
  assert(!JSON.stringify(person).includes(fresh.token));
  const exporter = app.get(ExportService);
  const job = (await exporter.createExportJob({ sessionCodes: [session.code], includeIncompleteSessions: true }))
    .job;
  assert.equal(job.status, 'completed', job.errorMessage);
  const json = JSON.parse(
    fs.readFileSync(path.join(job.outputDir, 'sessions', session.code, 'participants', b, 'variables.json')),
  );
  assert.equal(json.schemaVersion, 7);
  assert.equal(json.admission.queueEndReason, 'matched');
  assert.deepEqual(json.admission, person.access);
  const csv = fs.readFileSync(path.join(job.outputDir, 'analysis', '02_参与者信息.csv'), 'utf8');
  const guide = fs.readFileSync(path.join(job.outputDir, 'analysis', '分析入门.md'), 'utf8');
  const dictionary = fs.readFileSync(path.join(job.outputDir, 'analysis', '字段字典.md'), 'utf8');
  for (const key of Object.keys(json.admission)) {
    assert(csv.includes(key) && guide.includes(key) && dictionary.includes(key), key);
  }
  console.log('B+ duplicate refusal, takeover, stale page stop, write guards, admin and v7 passed');

  const overnight = await create('overnight');
  await age(overnight, 86400000);
  const paused = await create('paused');
  assert.notEqual(paused.sessionCode, overnight.sessionCode);
  assert.equal((await wait(overnight)).state, 'offline');
  await age(paused, 18000);
  const second = await create('next');
  assert.notEqual(second.sessionCode, paused.sessionCode);
  assert.equal((await wait(paused)).sessionCode, second.sessionCode);
  assert.equal((await wait(second)).state, 'matched');
  const again = await api('/auth/login', { phone: 'test-overnight' });
  const row = await age(again, 500, 'confirmAt');
  assert.equal(row.attempts, 2);
  assert.equal(row.expirations, 1);
  assert.equal((await wait(again)).state, 'confirm');
  assert.equal((await wait(again, 'confirm')).state, 'online');
  await age(again, 61000, 'confirmAt');
  assert.equal((await wait(again)).state, 'unconfirmed');
  const close = await create('close');
  for (const isActive of [false, true]) await api('/admin/participants/set-active', { isActive }, 201, auth);
  assert.equal((await wait(close)).state, 'round_closed');
  const end = await create('end');
  const { round } = await queue();
  const command = { round, ids: [end.admissionId], all: true, confirmed: true };
  await api('/admin/queue/end', command, 201, auth);
  assert.equal((await wait(end)).state, 'admin_all');
  await api('/admin/queue/end', command, 409, auth);
  const freshWait = await create('admin');
  const admin = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await admin.goto(web + '/login');
  await admin.evaluate((t) => sessionStorage.setItem('admin_auth_token', t), auth.Authorization.slice(7));
  await admin.goto(web + '/admin');
  const stop = admin.getByRole('button', { name: '结束等待', exact: true });
  await stop.waitFor();
  await admin.screenshot({ path: path.join(output, 'admin.png') });
  admin.once('dialog', (d) => d.accept());
  await stop.click();
  await stop.waitFor({ state: 'hidden' });
  assert.equal((await wait(freshWait)).state, 'admin');
  await admin.getByRole('searchbox', { name: '查找已配对被试' }).fill(phone.slice(-4));
  const team = admin.locator('tr').filter({ hasText: session.code }).filter({ hasText: 'B详情' }).first();
  await team.getByText('B详情').click();
  await admin.getByText('最近行为记录').waitFor();
  await admin.screenshot({ path: path.join(output, 'detail.png') });
  await admin.close();
  await page.goto(web + '/login');
  await page.locator('input').fill('test-admin');
  await page.getByRole('button', { name: '进入实验' }).click();
  const cancel = page.getByRole('button', { name: '取消等待', exact: true });
  await cancel.waitFor();
  await page.reload();
  await cancel.waitFor();
  const id = await page.evaluate(() => sessionStorage.exp_admission_id);
  await age({ admissionId: id }, 303000, 'enteredAt');
  await age({ admissionId: id }, 3000, 'confirmAt');
  await page.getByRole('button', { name: '继续等待' }).waitFor();
  await page.screenshot({ path: path.join(output, 'wait.png') });
  await page.getByRole('button', { name: '继续等待' }).click();
  await page.getByRole('button', { name: '继续等待' }).waitFor({ state: 'hidden' });
  page.once('dialog', (d) => d.accept());
  await cancel.click();
  await page.getByText('本次等待已结束', { exact: true }).waitFor();
  assert.equal(await db.session.count({ where: { status: 'WAITING' } }), 0);
  assert.equal(await db.session.count({ where: { status: 'MATCHED' } }), 2);
  await page.goto(web + '/login');
  await page.locator('input').fill('test-admin');
  await page.getByRole('button', { name: '进入实验' }).click();
  await cancel.waitFor();
  await create('live-peer');
  await page.getByText('得 0.5 分', { exact: true }).waitFor();
  await page.close();
  const manual = await create('before-activation');
  const { run } = await api('/admin/experiment-runs', { name: 'Local queue isolation' }, 201, auth);
  await api(`/admin/experiment-runs/${run.id}/activate`, {}, 201, auth);
  assert.equal((await wait(manual)).state, 'run_changed');
  const formal = await create('before-close');
  assert.equal((await wait(formal)).state, 'online');
  await api(`/admin/experiment-runs/${run.id}/close`, {}, 201, auth);
  assert.equal((await wait(formal)).state, 'run_changed');
  assert.equal(await db.experimentConditionSlot.count({ where: { experimentRunId: run.id, assignedSessionId: { not: null } } }), 0);
  const race = await create('cancel-race');
  const [cancelled, other] = await Promise.all([wait(race, 'cancel'), create('racing-peer')]);
  assert(['matched', 'cancelled'].includes(cancelled.state));
  assert.equal((await wait(other)).state, cancelled.state === 'matched' ? 'matched' : 'online');
  assert.equal(other.sessionCode === race.sessionCode, cancelled.state === 'matched');
  console.log(
    'Queue expiry, overlapping recovery, confirmation, cancellation, round isolation, single/bulk management and UI passed',
  );
};
