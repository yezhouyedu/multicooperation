// Uses only the disposable database provisioned by verify-meeting12.cjs.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');

module.exports = async ({ db, browser, web, session, a, b, storage }) => {
  const output = path.resolve(__dirname, '../output/playwright/workspace-1219');
  fs.mkdirSync(output, { recursive: true });
  const sessionId = session.id;
  const [formal, other] = session.tasks.filter(t => t.phase === 'FORMAL');
  const start = new Date();
  const ends = new Date(+start + 300000);
  const practice = await db.taskAssignment.create({data:{sessionId,companyId:formal.companyId,
    phase:'PRACTICE',sortOrder:0,sequenceIndex:0,aStartedAt:start,aDeadlineAt:ends}});
  await db.taskProgress.createMany({data:[a,b].flatMap(participantId=>[
    {participantId,sessionId,stage:'practice_tutorial_completed'},
    {participantId,sessionId,stage:'practice_timer_started',payload:{startedAt:start.toISOString(),endsAt:ends.toISOString(),durationMinutes:5}},
  ])});
  const pages = [];
  const errors = [];
  for (const [role,id] of [['A',a],['B',b]]) {
    const page = await browser.newPage({viewport:{width:1366,height:820}});
    page.setDefaultTimeout(8000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(web+'/login');
    await page.evaluate(({role,id,code,credentials})=>{
      Object.assign(sessionStorage,credentials);
      sessionStorage.setItem('exp_participant_id',id);
      sessionStorage.setItem('exp_role',role);
      sessionStorage.setItem('exp_session_code',code);
    },{role,id,code:session.code,credentials:storage(id)});
    pages.push({role,page});
  }
  const legacy = process.argv.includes('--before');
  const button = (page,name)=>page.getByRole('button',{name,exact:true});
  async function hit(locator) {
    return locator.evaluate(el=>{
      const {x,y,width,height}=el.getBoundingClientRect();
      return [[.5,.5],[.15,.15],[.85,.85]].every(([u,v])=>el.contains(document.elementFromPoint(x+width*u,y+height*v)));
    });
  }
  async function rows(page,task) {
    const sections = page.locator('h3').filter({hasText:'信息点枚举区'}).locator('xpath=ancestor::section[1]');
    for(const [i,key] of ['opportunities','risks'].entries()) {
      const section = sections.nth(i);
      const fields = section.locator('textarea');
      const add = section.getByText('添加一条信息点',{exact:true});
      if(!legacy && i===0 && task.id===practice.id) {
        await add.scrollIntoViewIfNeeded();
        await section.screenshot({path:path.join(output,'add-point.png')});
      }
      await add.click();
      console.log(key,'row count after click',await fields.count());
      if(legacy) {
        assert.equal(await fields.count(),2);
        await button(section,'新增').click();
        assert.equal(await fields.count(),3);
        continue;
      }
      assert.equal(await fields.count(),3);
      await fields.nth(2).fill('示例信息点');
      await section.locator('input[type=radio]').nth(8).check();
      await page.getByText('已保存',{exact:true}).first().waitFor();
      const draft = (await db.taskAssignment.findUniqueOrThrow({where:{id:task.id}})).bDraft;
      assert.equal(draft[key][2].text,'示例信息点');
      assert.equal(draft[key][2].source,'自有材料');
      await page.reload();
      await page.waitForFunction(idx=>[...document.querySelectorAll('h3')].filter(h=>h.textContent.includes('信息点枚举区'))[idx]?.closest('section')?.querySelectorAll('textarea')[2]?.value==='示例信息点',i);
      await button(section,'删除').last().click();
      assert.equal(await fields.count(),2);
      await section.locator('input[type=checkbox]').check();
      assert(await section.getByRole('button',{name:/添加一条信息点/}).isDisabled());
      await section.locator('input[type=checkbox]').uncheck();
      await page.getByText('已保存',{exact:true}).first().waitFor();
    }
  }
  async function check(phase,task) {
    await Promise.all(pages.map(async ({role,page})=>{
      await page.goto(web+'/workspace/'+role.toLowerCase());
      await button(page,'退出实验').waitFor();
      await page.getByText('网络正常',{exact:true}).first().waitFor();
      await page.getByText('测试材料正文-'+role).first().waitFor();
    }));
    for (const {role,page} of pages) {
      for (const [width,height] of [[1366,820],[1024,640],[768,600],[1440,900]]) {
        await page.setViewportSize({width,height});
        const nav=page.getByRole('navigation',{name:'实验状态栏'});
        const controls=[button(page,'退出实验'),nav.getByText('网络正常'),nav.getByText(/阶段剩余时间|测试轮剩余时间/),button(page,'保存草稿').first()];
        if(role==='A' && phase==='formal') controls.push(nav.getByText('任务剩余：',{exact:false}));
        const hits=await Promise.all(controls.map(hit));
        console.log(phase,role,width,'control hits',hits);
        if(!legacy) assert(hits.every(Boolean));
      }
      await page.screenshot({path:path.join(output,`${legacy?'before-':''}${phase}-${role}.png`)});
      if(!legacy) {
        if(phase==='practice') {
          const dialog=page.waitForEvent('dialog').then(async d=>{assert.match(d.message(),/确认退出/);await d.dismiss();});
          await button(page,'退出实验').click();
          await dialog;
        } else {
          await button(page,'退出实验').click();
          await button(page,'取消').click();
        }
        await page.locator('[data-tutorial-anchor=sidetask-toggle]').click();
        const back=button(page,'返回主界面');
        await back.waitFor();
        await page.waitForTimeout(350);
        assert(await hit(back));
        if(phase==='practice') assert(await hit(button(page,'退出实验')));
        else assert.equal(await button(page,'退出实验').count(),0);
        await back.click();
        await button(page,'退出实验').waitFor();
      }
      if(role==='B') await rows(page,task);
      await page.goto('about:blank');
    }
  }
  await db.session.update({where:{id:sessionId},data:{status:'IN_PROGRESS',runtimePhase:'PRACTICE',
    currentPhase:'PRACTICE',currentSegmentType:'PRACTICE',currentSegmentIndex:0,currentSegmentStarts:start}});
  await check('practice',practice);
  const at=ms=>new Date(Date.now()+ms);
  await db.taskAssignment.update({where:{id:practice.id},data:{aSubmittedAt:at(-1000),bCompletedAt:at(-1000)}});
  await db.sessionSegmentState.updateMany({where:{sessionId,segmentIndex:1},data:{startedAt:at(-60000),endsAt:at(1140000)}});
  await db.session.update({where:{id:sessionId},data:{runtimePhase:'FORMAL_WORK',currentPhase:'FORMAL',
    currentSegmentType:'WORK',currentSegmentIndex:1,currentSegmentStarts:at(-60000),currentSegmentEnds:at(1140000)}});
  await db.taskAssignment.update({where:{id:formal.id},data:{aStartedAt:at(-90000),aSubmittedAt:at(-65000),aUnlockedForBAt:at(-65000),bAssignedAt:at(-60000),bSequenceIndex:1}});
  await db.taskAssignment.update({where:{id:other.id},data:{aStartedAt:at(-60000),aDeadlineAt:at(240000),resumedAt:at(-60000),aRemainingSeconds:300}});
  await check('formal',formal);
  assert.deepEqual(errors,[]);
  console.log('Workspace checks complete:',output);
};
