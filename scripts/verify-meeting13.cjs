// Local database integration checks. No credentials, no server .env, no AI requests.
const assert=require('node:assert/strict');
const {createRequire}=require('node:module');
const path=require('node:path');
const {randomUUID,randomBytes}=require('node:crypto');
const fs=require('node:fs');
const req=createRequire(path.resolve(__dirname,'../apps/server/package.json'));
const faults=process.argv.includes('--faults');
const pressureDb=process.argv.includes('--fresh-pressure')?'mc13_pressure_3':'mc13_pressure_2';
const polish=process.argv.includes('--polish');
if (polish && process.argv.slice(2).length !== 1) throw Error('Run --polish alone with its own local servers');
const dbName=polish?'mc13_polish_review':faults||process.argv.includes('--pressure')?pressureDb:process.argv.includes('--upgrade')?'mc13_upgrade':'mc13_empty';
const url=`postgresql://postgres@127.0.0.1:15483/${dbName}`;
process.env.DATABASE_URL=url;
const db=new (req('@prisma/client').PrismaClient)({datasources:{db:{url}}});
const {ExperimentConditionAssignmentService}=req('./dist/src/experiment/experiment-condition-assignment.service');
const {defaultPolicy,digest13,parsePolicy}=req('./dist/src/experiment/meeting13');
const {SideTaskAdminService}=req('./dist/src/admin/sidetask-admin.service');
const {MEETING13,experimentConditionDefinition}=req('./dist/src/experiment/experiment-conditions');
const {checkNormal48}=req('./dist/src/experiment/normal48');
const root=path.resolve(__dirname,'../output/playwright/meeting13');
fs.mkdirSync(root,{recursive:true});
let app,browser,web;
const zero=process.argv.includes('--a0');
const aiShots=process.argv.includes('--ai-shots');
const visuals=process.argv.includes('--visuals');
const evidence=process.argv.includes('--evidence');
const finish=process.argv.includes('--finish');
if(aiShots && process.argv.includes('--reuse')) throw Error('AI screenshots require a dedicated server lifetime');
const full=aiShots||visuals||evidence||finish||zero||process.argv.includes('--full');
const resume=process.argv.includes('--resume');
const pressure=process.argv.includes('--pressure');
async function survey(page,click){
        const questions=page.locator('div.rounded-xl.border.bg-white.p-5');
        for(const question of await questions.all()){
          const options=question.locator('button');
          const n=await options.count();
          if(n && !await question.locator('button.z-10,button.bg-blue-50,button.border-blue-500').count()) await options.nth(Math.floor(n/2)).click();
        }
        for(const input of await page.locator('input[type=number]').all()) if(await input.isVisible() && !await input.inputValue()) await input.fill(String(Math.max(1,Number(await input.getAttribute('min')))));
        for(const input of await page.locator('textarea').all()) if(await input.isVisible() && !await input.inputValue()) await input.fill('本地隔离验收');
        const groups=await page.locator('input[type=radio]').evaluateAll(els=>[...new Set(els.map(el=>el.name))]);
        for(const group of groups){
          const opts=page.locator(`input[name="${group}"]`);
          if(!await opts.evaluateAll(items=>items.some(item=>item.checked))) await opts.first().check();
        }
        await click(page.getByRole('button',{name:/^提交$|提交问卷|提交本段问卷|提交并继续|进入下一段/}));
}
async function exercise(page,label){
  const until=Date.now()+100*60000;
  let last='',lastState='',lastScreen=0;
  const shot=async key=>page.screenshot({path:path.join(root,`${label}-${key}.png`)});
  async function click(selector){
    const control=selector.first();
    if(await control.isVisible() && await control.isEnabled()) {
      await control.click({timeout:1800});return true;
    }
    return false;
  }
  const named=name=>page.getByRole('button',{name,exact:true});
  let practice=resume||process.argv.includes('--continue-evidence');
  let segments=finish?3:process.argv.includes('--continue-evidence')?1:0;
  while(Date.now()<until){
    const location=new URL(page.url());
    if(location.protocol==='chrome-error:') throw Error(`${label}: browser network error, check local web server lifetime`);
    const route=location.pathname;
    const text=await page.locator('body').innerText();
    const stage=route+' '+text.slice(-45).replace(/\d+/g,'#');
    if(lastState!==stage){
      lastState=stage;
      if(route!==last){last=route;console.log(new Date().toISOString(),label,stage);}
    }
    try {
      if(evidence&&label.endsWith('-B')&&page.sent&&route==='/workspace/b'){
        const t=await db.taskAssignment.findFirstOrThrow({where:{phase:'FORMAL',bSequenceIndex:1,session:{experimentCondition:label.split('-')[0]}}});
        if(t.bCompletedAt){for(const k of ['review','pre_unlock','pre_view_a','first_materials','final'])assert(t.meeting13Evidence[k],k);console.log(label,'all snapshots verified');return;}
      }
      if(visuals&&page.viewports&&Date.now()-page.capturedAt>800000)return;
      if(text.includes('请恢复实验全屏')){await click(named('恢复全屏并继续'));continue;}
      if(route==='/instruction/task-preview'){
        await click(page.getByRole('button',{name:/已阅读.*测试题/}));
      }else if(route==='/practice-quiz'){
        for(const name of await page.locator('input[type=radio]').evaluateAll(els=>[...new Set(els.map(el=>el.name))])){
          const radio=page.locator(`input[name="${name}"]`).first();
          if(!await radio.isChecked()) await radio.check();
        }
        await click(named('提交测试题并准备'));
      }else if(route==='/ready') {
        for(const option of await page.locator('input[type=checkbox]').all()) {
          if(await option.isVisible()&&!await option.isChecked()) await option.check();
        }
        await click(named('我已准备'));
      }else if(route==='/pre-segment-instruction'){
        if(!lastScreen && text.length>85) {await shot('reading-'+(segments+1));lastScreen=Date.now();}
        if(await click(named('继续'))) segments++;
      }else if(route==='/workspace/b-feedback'&&evidence){
        const radio=page.locator('input[type=radio]');
        const names=await radio.evaluateAll(els=>[...new Set(els.map(el=>el.name))]);
        for(const name of names) {
          const options=page.locator(`input[name="${name}"]`);
          if(!await options.evaluateAll(els=>els.some(e=>e.checked))) await options.first().check({timeout:1600});
        }
        if(names.length===5){await shot('feedback');page.sent=await click(named('提交反馈并进入下一家公司'));}
      }else if(route==='/workspace/end'){
        if(evidence) { const t=await db.taskAssignment.findFirstOrThrow({where:{phase:'FORMAL',bSequenceIndex:1,session:{experimentCondition:label.split('-')[0]}}});assert(t.bCompletedAt&&t.meeting13Evidence.final);return;}
        assert.equal(segments,3);
        await shot('end');
        if(text.includes('感谢你的参与')) {await shot('confirmed');await page.waitForTimeout(1500);return;}
        if(await click(named('手机号无误，确认提交'))) continue;
        await survey(page,click);
      }else if(route.startsWith('/workspace/')){
        if(text.includes('请恢复实验全屏')) {await click(named('恢复全屏并继续'));continue;}
        if(text.includes('仍在参与实验吗？')) {await click(named('我仍在参与，继续实验'));continue;}
        if(zero && segments && text.includes('任务 2') && !lastScreen && page.checkedWork) return;

        if(text.includes('仍在参与实验吗')) await click(named('我仍在参与，继续实验'));
        if(text.includes('请恢复实验全屏')) await click(named('恢复全屏并继续'));
        if(aiShots&&segments&&text.includes('AI助手')){
          const ticker=named('任务 2 有待答题目');
          if(!page.captureMain&&await named('任务 2').isVisible()){
            page.captureMain=true;await shot('strong-ai');
            if(label.startsWith('A5'))await click(named('任务 2'));
          }
          if(await ticker.isVisible()){
            await page.waitForTimeout(2100);await shot('ticker');assert(await click(ticker));
          }
          if(await named('进入任务 2').isVisible()) {await shot('confirm');await click(named('进入任务 2'));}
          if(await named('返回主界面').isVisible()){
            await page.waitForTimeout(1000);const body=await page.locator('body').innerText();
            assert(body.includes('AI助手')&&await page.locator('[title="点击使用截图功能"]:visible').count());await shot('strong-side');return;
          }
        }
        if(visuals&&segments>0 && !page.done && text.includes('任务 2')){
          if(text.includes('任务 2 提醒')){
            await shot('strong');await page.keyboard.press('Escape');await page.keyboard.press('Enter');
            assert(await named('稍后处理').isVisible());
            await click(named('前往任务 2'));
            await page.waitForTimeout(1100);await shot('side-from-modal');
            await click(page.locator('[data-tutorial-anchor="sidetask-option"]'));
            await page.waitForTimeout(1900);await click(named('返回主界面'));page.done=true;continue;
          }
          if(!page.viewports&&await named('任务 2').isVisible()&&(text.includes('AI助手')||['A7','A8'].includes(label.slice(0,2)))){
            assert(!text.includes('截图'));page.viewports=true;page.capturedAt=Date.now();lastScreen=0;
            for(const [width,height,zoom] of [[1440,900,1],[1280,720,1],[1024,640,1],[1280,720,1.25]]){
              const metrics=await page.context().newCDPSession(page);await metrics.send('Emulation.setDeviceMetricsOverride',{width,height,mobile:false,deviceScaleFactor:1});await page.evaluate(n=>document.body.style.zoom=String(n),zoom);
              await page.waitForTimeout(650);const capture=await metrics.send('Page.captureScreenshot',{format:'png'});const png=Buffer.from(capture.data,'base64');assert.equal(png.readUInt32BE(16),width);assert.equal(png.readUInt32BE(20),height);fs.writeFileSync(path.join(root,`${label}-formal-${width}-${zoom}.png`),png);await metrics.detach();
            }
            await page.evaluate(()=>document.body.style.zoom='1');
            await click(named('任务 2'));await page.waitForTimeout(400);await shot('near-confirm');
            if(label.endsWith('-B')||label.startsWith('A8')) await click(named('继续任务 1'));
            else {await click(named('进入任务 2'));await page.waitForTimeout(750);await shot('side-weak');await click(named('返回主界面'));}
          }

        }
        if(visuals&&page.viewports&&text.includes('任务 2 有待答题目')){await page.waitForTimeout(2300);await shot('ticker');await click(named('任务 2 有待答题目'));await page.waitForTimeout(400);await shot('ticker-confirm');await click(named('继续任务 1'));return;}
        if(!practice){
          if(text.includes('欢迎进入测试轮')) await click(named('我了解了'));
          else if(text.includes('查看材料')&&text.includes('标签')) await click(page.locator('[data-tutorial-anchor="material-tabs"] button:not(:disabled)').filter({hasText:/材料/}));
          else if(text.includes('填写表单')) await click(named('我了解了'));
          else if(text.includes('请点击顶部入口')) await click(page.locator('[data-tutorial-anchor="sidetask-toggle"]'));
          else if(text.includes('体验任务2答题流程')) await click(page.locator('[data-tutorial-anchor="sidetask-option"]'));
          else if(await named('开始测试轮').isVisible()){await shot('tutorial');practice=await click(named('开始测试轮'));}
          if(practice){await page.waitForTimeout(1500);await shot('practice');}
        } else if(text.includes('任务 2 提醒')){
          await shot('modal-'+segments);
          await click(named('稍后处理'));
        } else if(segments && lastScreen){
          await shot('work-'+segments);
          lastScreen=0;
          if(zero){
            assert(!text.includes('AI助手')&&!text.includes('截图'));
            await click(named('任务 2'));
            await page.waitForTimeout(900);await shot('no-ai-task2');
            const side=await page.locator('body').innerText();
            assert(!side.includes('AI助手')&&!side.includes('截图'));
            page.checkedWork=true;
          }
          if(label.startsWith('A5')){
            await click(named('任务 2'));
            await page.waitForTimeout(400);
            await shot('confirm-'+segments);
            await click(named('继续任务 1'));
          }
        }
        if(evidence&&segments&&route==='/workspace/a'&&!page.hasA && await page.locator('textarea:enabled').count()) {
          await page.locator('textarea:enabled').first().fill('本地验收');await page.waitForTimeout(1200);await shot('saved-A');page.hasA=true;
        }
        if(evidence&&segments&&route==='/workspace/b') {
          if(process.argv.includes('--feedback-only')){if(!page.sent)await click(named('提交并填写反馈'));await page.waitForTimeout(650);continue;}
          const fields=page.locator('fieldset[aria-label]');
          if(!page.sent&&!page.before && await fields.count()===6 && await fields.nth(0).locator('input').first().isEnabled()){
            assert(await fields.nth(2).locator('input').first().isDisabled());
            await fields.nth(0).locator('input').first().check({timeout:1600});
            await page.waitForTimeout(2300);await shot('locked-grid');page.before=true;
          }
          if(page.before&&!page.view && await fields.nth(2).locator('input').first().isEnabled()){
            await click(page.getByText('A的任务结果',{exact:true}));
            await page.waitForTimeout(400);
            if(await click(named('查看A的任务结果'))){page.view=true;await page.waitForTimeout(1300);await shot('view-result');}
          }
          if(page.view&&!page.material){
            await click(page.getByText('材料A',{exact:true}));await page.waitForTimeout(400);
            if(await click(named('解锁并查看'))){page.material=true;await page.waitForTimeout(1000);await shot('view-materials');}
          }
          if(page.material&&!page.sent){
            await fields.nth(2).locator('input').first().check({timeout:1600});
            assert(!await fields.nth(0).locator('input').first().isChecked());
            for(const i of [0,1,3,4,5]) await fields.nth(i).locator('input').last().check({timeout:1600});
            await page.locator('input[name=final-decision]').first().check({timeout:1600});
            await page.locator('input[name=confidence]').nth(2).check({timeout:1600});
            await page.waitForTimeout(1600);await shot('final-grid');
            page.sent=await click(named('提交并填写反馈'));
          }
          if(page.sent && route==='/workspace/b') {
            const task=await db.taskAssignment.findFirst({where:{phase:'FORMAL',bSequenceIndex:1,session:{experimentCondition:label.split('-')[0]}}});
            if(task?.bCompletedAt){for(const key of ['review','pre_unlock','pre_view_a','first_materials','final'])assert(task.meeting13Evidence[key],key);
              console.log(label,'all snapshots verified');return;}
          }
        }
        if(evidence&&label.endsWith('-A')&&page.hasA&&await db.taskAssignment.count({where:{phase:'FORMAL',bSequenceIndex:1,bCompletedAt:{not:null},session:{experimentCondition:label.split('-')[0]}}}))return;
      }else if(route==='/break'){
        await survey(page,click);
      }
    }catch(error){
      if(!/Timeout|navigation|detached/.test(error.message)) throw error;
    }
    if(Date.now()-Number(page.nextLog??0)>30000){page.nextLog=Date.now(); console.log(label,new Date().toISOString(),route,text.slice(-40));await shot('current');}
    await page.waitForTimeout(700);
  }
  throw Error(`Real-time run timed out ${label}: ${lastState}`);
}
async function matrix(run) {
  assert.equal(dbName,polish?'mc13_polish_review':pressure||faults?pressureDb:'mc13_empty');
  const port=faults||process.argv.includes('--admin')?0:pressure?13485:13483;
  Object.assign(process.env,{STORAGE_ROOT:root,ADMIN_PASSWORD:randomUUID(),FINANCE_IDENTITY_KEY:randomBytes(32).toString('hex'),
    BASIC_API_KEY:'',ADVANCED_API_KEY:'',DEEPSEEK_API_KEY:'',OPENAI_API_KEY:''});
  const {AppModule}=req('./dist/src/app.module');
  if(!process.argv.includes('--reuse')||process.argv.includes('--admin')){
  app=await req('@nestjs/core').NestFactory.create(AppModule,{cors:true,logger:['error']});
  req('./dist/src/admin/materials').mountMaterials(app,root);
  await app.listen(port,'127.0.0.1');
  }
  if(!process.argv.includes('--readback')&&!faults){
  const local={systemPromptMain:'isolated test',systemPromptSide:'isolated test',
    basicBaseUrl:'https://api.deepseek.com',advancedBaseUrl:'https://api.deepseek.com',
    basicApiKey:'local-fixture',advancedApiKey:'local-fixture'};
  await db.aiSettings.upsert({where:{id:'default'},create:{id:'default',...local},update:local});
  for(let i=0;i<14;i++){
    const id=`m13-local-${i}`;
    const materials=['A','B'].map(role=>{
      const dir=path.join(root,'materials',id);
      fs.mkdirSync(dir,{recursive:true});
      fs.writeFileSync(path.join(dir,role+'.txt'),`验收样例 ${i} ${role}\n`.repeat(150));
      return {id:`${id}-${role}`,displayName:`材料${role}`,kind:'txt',storageKey:`${role}.txt`,metadata:{participantRole:role}};
    });
    await db.company.upsert({where:{id},create:{id,sortOrder:i,usage:i?'formal':'practice',name:`验收${i}`,roundLabel:`T${i}`,sector:'test',tags:[],summary:'',materials},update:{materials}});
  }
  }
  const participants=[];
  const slots=await db.experimentConditionSlot.findMany({where:{experimentRunId:run.id,blockIndex:aiShots?2:1},orderBy:{globalPosition:'asc'}});
  const login=async phone=>{
    const res=await fetch(`http://127.0.0.1:${port}/auth/login`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({phone,meeting13Client:true,admissionVersion:1})});
    const data=await res.json();
    if(!res.ok) throw Error(`${res.status}: ${data.message}`);
    return data;
  };
  if(faults){
    assert.equal(dbName,pressureDb);
    const {ExperimentService}=req('./dist/src/experiment/experiment.service');
    const service=app.get(ExperimentService);
    const [a,b]=await db.session.findMany({include:{pairings:true,sideTaskPlans:{where:{segmentIndex:1}}},take:2});
    assert(a&&b&&a.experimentRunId===run.id);
    const participantId=a.pairings[0].participantBId;
    const claim=a.sideTaskPlans.find(p=>p.queueOrder===4).id;
    assert.equal((await service.receipts(a.code,{participantId,claim,segmentIndex:1,events:[]})).granted,false);
    await assert.rejects(service.receipts(a.code,{participantId:b.pairings[0].participantBId,claim,segmentIndex:1,events:[]}));
    await assert.rejects(service.receipts(a.code,{participantId,claim,segmentIndex:1,events:[{eventId:randomUUID(),kind:'permit',clientAt:Date.now()}]}));
    await assert.rejects(service.receipts(a.code,{participantId,segmentIndex:1,events:Array.from({length:65},()=>({eventId:randomUUID(),kind:'material',clientAt:Date.now()}))}));
    const before=await db.session.findUniqueOrThrow({where:{id:a.id}});
    const epoch=randomUUID();
    const pulse=(seq,visible=true,token=epoch)=>service.readingPulse(a.code,participantId,{seq,visible,epoch:token,segment:1,elapsed:1000000});
    try {
      await db.session.update({where:{id:a.id},data:{runtimePhase:'PRE_SEGMENT_INSTRUCTION'}});
      const init=await pulse(0,false);
      assert.equal((await pulse(1)).creditedMs,init.creditedMs);
      const again=await Promise.all(Array.from({length:8},()=>pulse(2)));
      assert.equal(new Set(again.map(p=>p.creditedMs)).size,1);
      assert(again[0].creditedMs-init.creditedMs<=2500);
      assert.equal((await pulse(4)).creditedMs,again[0].creditedMs);
      assert.equal((await pulse(5,true,randomUUID())).stale,true);
      assert.equal((await pulse(0,true,randomUUID())).creditedMs,again[0].creditedMs);
      await assert.rejects(service.readingPulse(a.code,participantId,{segment:2,epoch,seq:0,visible:true,elapsed:1}));
      await assert.rejects(service.readingPulse(a.code,participantId,{segment:1,epoch,seq:0,visible:true,elapsed:-1}));
    } finally {await db.session.update({where:{id:a.id},data:{runtimePhase:before.runtimePhase}});}
    await assert.rejects(app.get(ExperimentConditionAssignmentService).saveDebugPolicy(defaultPolicy));
    console.log('PASS: expired permit, membership, forged kind, batch cap, background, concurrent duplicate, sequence gap, stale epoch, refresh, wrong segment, negative delta, formal lock');
    return;
  }
  if(pressure){
    assert.equal(await db.session.count(),0,'Pressure gate requires a fresh upgraded database');
    await db.participant.upsert({where:{phone:'000014000011'},create:{phone:'000014000011'},update:{}});
    const old=await fetch(`http://127.0.0.1:${port}/auth/login`,{method:'POST',headers:{Origin:'http://127.0.0.1:13484','Content-Type':'application/json'},body:JSON.stringify({phone:'000014000011',admissionVersion:1})});
    assert.equal(old.status,409,'old browser must not enter a new run');
    const phones=Array.from({length:60},(_,i)=>'0000140'+String(i+1).padStart(4,'0'));
    if(!process.argv.includes('--readback')) await db.participant.createMany({data:phones.map(phone=>({phone})),skipDuplicates:true});
    async function measured(jobs){
      const start=performance.now();
      const elapsed=[];
      const values=await Promise.all(jobs.map(async job=>{
        const value=await job(); elapsed.push(performance.now()-start);return value;
      }));
      elapsed.sort((a,b)=>a-b);
      return {values,p95Ms:Math.round(elapsed[Math.ceil(elapsed.length*.95)-1]),maxMs:Math.round(elapsed.at(-1))};
    }
    const logins=await measured(phones.map(phone=>()=>login(phone)));
    const sessions=await db.session.findMany({include:{pairings:true,sideTaskPlans:{where:{segmentIndex:1,queueOrder:4}}}});
    assert.equal(sessions.length,30);
    assert.equal(await db.sideTaskPlan.count({where:{segmentIndex:{in:[1,3,5]}}}),5400);
    const ledger=await db.experimentConditionSlot.findMany({where:{experimentRunId:run.id,assignedSessionCode:{not:null}},orderBy:{globalPosition:'asc'}});
    assert.equal(ledger.length,30);
    assert.equal(new Set(ledger.map(slot=>slot.assignedSessionCode)).size,30);
    assert.deepEqual(ledger.map(slot=>slot.globalPosition),Array.from({length:30},(_,i)=>i+1));
    console.log('30 pairings, 5400 formal plans, 60 simultaneous logins',logins.p95Ms,logins.maxMs);
    // Performance-only synthetic fixtures. The A1/A5 clock is in a separate database.
    const now=new Date();
    await db.session.updateMany({data:{status:'IN_PROGRESS',runtimePhase:'FORMAL_WORK',currentSegmentIndex:1,currentSegmentEnds:new Date(+now+60000)}});
    await db.sideTaskPlan.updateMany({where:{segmentIndex:1,queueOrder:4},data:{scheduledAt:now}});
    const {ExperimentService}=req('./dist/src/experiment/experiment.service');
    const service=app.get(ExperimentService);
    const jobs=sessions.flatMap(s=>[s.pairings[0].participantAId,s.pairings[0].participantBId].map(participantId=>{
      const claim=s.sideTaskPlans[0].id;
      const events=Array.from({length:8},()=>({eventId:randomUUID(),kind:'material',clientAt:+now}));
      return ()=>Promise.all([0,1].map(()=>service.receipts(s.code,{participantId,segmentIndex:1,claim,events})));
    }));
    const batches=await measured(jobs);
    for(const pair of batches.values) assert.equal(pair.filter(result=>result.granted).length,1);
    assert.equal(await db.researchReceipt.count({where:{kind:'permit'}}),60);
    assert.equal(await db.researchReceipt.count({where:{kind:'material'}}),480);
    console.log('120 receipt batches, 60 unique permits, 480 unique material receipts',batches.p95Ms,batches.maxMs);
    return;
  }
  for(const slot of slots) {
    const prefix='0000130'+String(slot.globalPosition).padStart(3,'0');
    const phones=[prefix+'1',prefix+'2'];
    if(!process.argv.includes('--readback')) await db.participant.createMany({data:phones.map(phone=>({phone})),skipDuplicates:true});
    let code=slot.assignedSessionCode;
    if(!code){
      assert(!process.argv.includes('--readback'),'Readback cannot allocate slots');
      const first=await login(phones[0]);
      code=(await login(phones[1])).sessionCode;
      assert.equal(code,first.sessionCode);
    }
    const s=await db.session.findUniqueOrThrow({where:{code},include:{sideTaskPlans:{where:{segmentIndex:{in:[1,3,5]}}},pairings:true}});
    assert.equal(s.experimentCondition,slot.experimentCondition);
    assert.equal(s.sideTaskPlans.length,180);
    const regime=s.experimentSnapshot.sideDispatchMode;
    const counts=['modal','ticker','silent'].map(t=>s.sideTaskPlans.filter(p=>p.plannedReminderType===t).length);
    assert.deepEqual(counts,regime==='continuous'?[24,156,0]:[3,3,174]);
    assert.equal(s.sideTaskPlans.filter(p=>p.slotRole==='shared_neutral').length,90);
    console.log(s.experimentCondition,regime,s.experimentSnapshot.narrativeGroup,counts);
    participants.push({condition:s.experimentCondition,code,phones,roles:s.pairings[0]});
  }
  if(process.argv.includes('--readback')){
    const {ExportService}=req('./dist/src/recording/export.service');
    const {StorageService}=req('./dist/src/recording/storage.service');
    const exporter=app?.get(ExportService)??new ExportService(db,new StorageService(new (req('@nestjs/config').ConfigService)()));
    const scope={sessionCodes:participants.map(p=>p.code),includeIncompleteSessions:true};
    let job;
    if(process.argv.includes('--admin')){
      const endpoint=`http://127.0.0.1:${app.getHttpServer().address().port}/admin`;
      const auth=await fetch(endpoint+'/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:process.env.ADMIN_PASSWORD})});
      assert.equal(auth.status,201);
      const headers={Authorization:'Bearer '+(await auth.json()).token,'Content-Type':'application/json'};
      const created=await fetch(endpoint+'/export-jobs',{method:'POST',headers,body:JSON.stringify(scope)});
      assert.equal(created.status,201);
      job=(await created.json()).job;
      assert.equal(job.status,'completed',job.errorMessage);
      const link=endpoint+'/export-jobs/'+job.id+'/download';
      assert.equal((await fetch(link)).status,401);
      const file=await fetch(link,{headers});assert.equal(file.status,200);
      const archivePath=path.join(root,'admin-readback-v8.zip');
      fs.writeFileSync(archivePath,Buffer.from(await file.arrayBuffer()));
      assert(fs.readFileSync(archivePath).equals(fs.readFileSync(job.archivePath)));
      job.archivePath=archivePath;
    }else ({job}=await exporter.createExportJob(scope));
    assert.equal(job.status,'completed',job.errorMessage??'export failed');
    assert(path.resolve(job.archivePath).startsWith(root+path.sep));
    const source=String.raw`
import csv,json,zipfile,sys,io,hashlib
from pathlib import Path
with zipfile.ZipFile(sys.argv[1]) as z:
 assert z.testzip() is None
 manifest=json.loads(z.read('manifest.json'))
 assert manifest['analysis']['schemaVersion']==8
 assert manifest['counts']['sessions']==9 and manifest['counts']['participants']==18
 counts=manifest['analysis']['counts']
 assert len(counts)==12
 rows={}
 for name,n in counts.items():
  with io.TextIOWrapper(z.open('analysis/'+name),encoding='utf-8-sig',newline='') as stream:
   csvfile=csv.reader(stream)
   header=next(csvfile)
   assert len(set(header))==len(header),name
   total=0
   rows[name[:2]]=[]
   for row in csvfile:
    rows[name[:2]].append(dict(zip(header,row)))
    assert len(row)==len(header),name
    total+=1
   assert total==n,name
   if name.startswith('07_'): assert total==3240
   print(name,total)
 assert len({(r['participantId'],r['planId']) for r in rows['07']})==3240
 assert len({(r['participantId'],r['recordKind'],r['recordId']) for r in rows['12']})==len(rows['12'])
 for seg in rows['03']:
  if not seg['startedAt']:continue
  assert seg['creditedMs']=='15000'
  for k in ['modal','ticker']:
   assert int(seg[k+'PlannedCount'])==sum(int(seg[k+x+'Count']) for x in ['Shown','Skipped','Unknown'])
   plans=[r for r in rows['12'] if r['participantId']==seg['participantId'] and r['workSegment']==seg['workSegment'] and r['recordKind']==k]
   assert len(plans)==int(seg[k+'PlannedCount'])
   for r in plans:
    answer=next(a for a in rows['07'] if a['participantId']==r['participantId'] and a['planId']==r['planId'])
    assert answer['reminderShown']==r['shown']
 for person in rows['02']:
  for work in ('1','2','3'):
   def match(r):return r['participantId']==person['participantId'] and r['workSegment']==work
   tasks=[r for r in rows['07'] if match(r)]
   opponent=[r for r in rows['07'] if r['participantId']==person['partnerParticipantId'] and r['workSegment']==work]
   assert len(tasks)==len(opponent)==60
   assert sorted(int(r['queueOrder']) for r in tasks)==list(range(1,61))
   def common(items):return {(r['queueOrder'],r['itemCode']) for r in items if r['slotRole']=='shared_neutral'}
   assert len(common(tasks))==30 and common(tasks)==common(opponent)
   seg=next(r for r in rows['03'] if match(r))
   if seg['startedAt']:
    assert int(seg['answeredCount'])==sum(bool(r['answeredAt']) for r in tasks)
    assert int(seg['correctCount'])==sum(r['isCorrect']=='1' for r in tasks)
   for r in tasks:
    if r['answeredAt']:
     assert r['releasedAt'] and float(r['points'])==(float(r['sideCorrectPoints']) if r['isCorrect']=='1' else 0)
    elif not r['releasedAt']:assert r['points']=='' and r['isCorrect']==''
 assert not any(row['flag']=='paper_mismatch' for row in rows['11'])
 for r in rows['05']:
  if r['finalAt']:
   assert r['reviewAt'] and r['preUnlockAt'] and r['preViewAAt'] and r['firstMaterialsAt']
   assert r['changedFieldCount']!=''
   assert r['finalMentionedOpportunityIds']=='[1]' and r['finalOwnOpportunityZeroSelected']=='1'
  else:
   assert not r['changedFieldCount'] and not r['changedSinceUnlock']
 if '--completed' in sys.argv:
  from datetime import datetime
  parse=lambda v:datetime.fromisoformat(v.replace('Z','+00:00'))
  for c in ['A1','A5']:
   people=[r for r in rows['02'] if r['experimentCondition']==c]
   assert len(people)==2
   for p in people:
    assert p['paymentPhoneConfirmed']=='1' and p['segmentSurveySubmittedCount']=='3'
    for i in range(1,4):
     def segment(r):return r['participantId']==p['participantId'] and r['workSegment']==str(i)
     seg=next(r for r in rows['03'] if segment(r))
     assert (parse(seg['plannedEndsAt'])-parse(seg['startedAt'])).total_seconds()==1200
     plans=sorted([r for r in rows['07'] if segment(r)],key=lambda r:int(r['queueOrder']))
     assert [(parse(r['scheduledAt'])-parse(seg['startedAt'])).total_seconds() for r in plans]==list(range(10,1200,20))
     assert int(seg['modalPlannedCount'])==(8 if c=='A1' else 1)
   print(c,'both roles confirmed, 3x60 each, reminders shown/skipped/unknown',[(p['modalShownCount'],p['modalSkippedCount'],p['modalUnknownCount'],p['tickerShownCount'],p['tickerSkippedCount'],p['tickerUnknownCount']) for p in people])
 for key in ['07','12']:
  assert all(r['participantId'] for r in rows[key])
 for name in z.namelist():
  if name.endswith('.jsonl'):
   for line in z.read(name).splitlines():
    if line.strip(): json.loads(line)
  elif name.endswith('.json'):json.loads(z.read(name))
 print('archive sha256:',hashlib.sha256(Path(sys.argv[1]).read_bytes()).hexdigest())
`;
    require('node:child_process').execFileSync('python',['-X','utf8','-c',source,job.archivePath,...process.argv.slice(2)],{stdio:'inherit'});
    return;
  }
  if(!polish&&!process.argv.includes('--screens')&&!full) return;

  const frontend=path.resolve(__dirname,process.argv.includes('--isolated-web')?'../output/m13-frontend':'../apps/web');
  if(!process.argv.includes('--reuse')) web=require('node:child_process').spawn(process.execPath,['node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p','13484'],
    {cwd:frontend,windowsHide:true,stdio:'inherit',env:{...process.env,NEXT_TELEMETRY_DISABLED:'1'}});
  browser=await require('playwright').chromium.launch();
  if(polish) return require('./verify-meeting13-polish.cjs')({db,participants,browser,root,app,req});
  const live=[];
  for(const row of participants.filter(p=>(aiShots?['A2','A5']:visuals?(process.argv.includes('--additional')?['A7','A8']:['A3','A4']):evidence?['A2','A6']:zero?['A0']:full?['A1','A5']:['A0','A1','A5']).includes(p.condition))){
    for(const phone of row.phones){
      if(process.argv.includes('--feedback-only')&&row.roles.participantAId===(await db.participant.findUniqueOrThrow({where:{phone}})).id) continue;
      const page=await browser.newPage({viewport:{width:1440,height:900}});
      await page.route('**/*',route=>{
        const u=new URL(route.request().url());
        if(!['127.0.0.1','localhost'].includes(u.hostname)||u.pathname.includes('/chat')) return route.abort();
        if(u.port==='3001') return route.continue({url:`http://127.0.0.1:13483${u.pathname}${u.search}`});
        return route.continue();
      });
      page.setDefaultTimeout(12000);
      await page.goto('http://127.0.0.1:13484/login');
      await page.locator('input').first().fill(phone);
      const enter=page.getByRole('button',{name:'进入实验'});
      await enter.click();
      // Matrix setup uses a real login. On a cold run respect the server's 30 s lease.
      if(await page.getByText(/账号已在其他页面或设备使用/).waitFor({state:'visible',timeout:2000}).then(()=>true,()=>false)){
        await page.waitForTimeout(31000);await enter.click();
      }
      await page.waitForURL(/instruction|waiting-room|ready|workspace|pre-segment-instruction|break/,{timeout:45000}).catch(async error=>{console.log((await page.locator('body').innerText()).slice(-95));throw error;});
      await page.waitForURL(/instruction|ready|workspace|pre-segment-instruction|break/);
      const role=await page.evaluate(()=>sessionStorage.exp_role);
      if(process.argv.includes('--feedback-only')&&role==='A') {await page.close();continue;}
      if(process.argv.includes('--continue-evidence')){live.push(exercise(page,`${row.condition}-${role}${aiShots?"-extra":""}`));continue;}
      if(finish){live.push(exercise(page,`${row.condition}-${role}${aiShots?"-extra":""}`));continue;}
      if(resume){
        await page.goto('http://127.0.0.1:13484/ready?target=formal');
        live.push(exercise(page,`${row.condition}-${role}${aiShots?"-extra":""}`));
        continue;
      }
      for(const route of ['instruction','instruction/task-preview']){
        if(route!=='instruction'&&full){await page.locator('footer button').last().click({timeout:90000});await page.waitForURL(/task-preview/);}else if(route!=='instruction') await page.goto(`http://127.0.0.1:13484/${route}`);
        await page.waitForFunction(()=>document.body.innerText.length>90);

        for(const [width,height] of [[1280,720],[1440,900],[1024,640]]){
          const cdp=await page.context().newCDPSession(page);
          await cdp.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
          assert.deepEqual(await page.evaluate(()=>[innerWidth,innerHeight]),[width,height]);
          await page.screenshot({path:path.join(root,`${row.condition}-${role}${aiShots?"-extra":""}-${route.replace('/','-')}-${width}.png`),fullPage:true});
        }
      }
      if(full) live.push(exercise(page,`${row.condition}-${role}${aiShots?"-extra":""}`));
      else await page.close();
    }
  }
  await Promise.all(live);
  if(finish||process.argv.includes('--full')){
    for(const condition of ['A1','A5']){
      const s=await db.session.findFirstOrThrow({where:{experimentCondition:condition,experimentRunId:run.id},include:{segmentStates:true,questionnaireAnswers:true,readingCredits:true}});
      assert.equal(s.runtimePhase,'END');
      const segments=s.segmentStates.filter(x=>x.segmentIndex>0).sort((a,b)=>a.segmentIndex-b.segmentIndex);
      assert.deepEqual(segments.map(x=>(x.endsAt-x.startedAt)/1000),[1200,300,1200,300,1200]);
      assert(segments.every(x=>x.completedAt));
      assert.deepEqual(s.readingCredits.map(x=>x.creditedMs),Array(6).fill(15000));
      for(const stage of ['payment_phone_confirmed','experiment_completed'])assert.equal(new Set((await db.taskProgress.findMany({where:{sessionId:s.id,stage}})).map(r=>r.participantId)).size,2);
      for(const index of [2,4,6,99])assert.equal(new Set(s.questionnaireAnswers.filter(x=>x.segmentIndex===index).map(x=>x.participantId)).size,2);
      console.log(condition,'confirmed both roles; questionnaire segments',s.questionnaireAnswers.map(q=>q.segmentIndex));
    }
  }
}
async function check() {
  assert.equal((await db.$queryRaw`select current_database() as db`)[0].db,dbName);
  assert.throws(()=>parsePolicy({...defaultPolicy,batch:{...defaultPolicy.batch,ticker:[4]}}));
  assert.throws(()=>parsePolicy({...defaultPolicy,batch:{...defaultPolicy.batch,modal:[61]}}));
  const form={opportunities:[],risks:[],normal48:Object.fromEntries(['own','mentioned','other'].map(k=>[k,{
    opportunity:{selected:[1],zeroSelected:false},risk:{selected:[],zeroSelected:false}}]))};
  assert.throws(()=>checkNormal48(form,true));
  form.normal48.mentioned.opportunity.selected=[];
  form.normal48.other.opportunity.selected=[2];
  assert.throws(()=>checkNormal48(form,false));
  checkNormal48(form,true);
  const assignments=new ExperimentConditionAssignmentService(db);
  let run=await db.experimentRun.findFirst({where:{name:'meeting13-local-verification',designVersion:MEETING13}});
  if(!run){
    assert.equal(await db.session.count(),0,'Refusing to seed a populated database');
    await db.experimentConfig.upsert({where:{id:'default'},create:{id:'default'},update:{}});
    if(!await db.sideTaskItem.count()) {
      const dir=path.resolve(__dirname,'../00_start_materials/第十次开会');
      const name=fs.readdirSync(dir).find(f=>/^任务2题库\d+\.xlsx$/.test(f));
      assert(name);
      await new SideTaskAdminService(db).importExcel(path.join(dir,name));
    }
    run=await assignments.createRun('meeting13-local-verification',defaultPolicy);
  }
  const papers=await db.blockPaper.findMany({where:{runId:run.id}});
  assert.equal(papers.length,180);
  for(const paper of papers){
    assert.equal(digest13(paper.slots),paper.digest);
    assert.equal(paper.slots.length,60);
    assert.equal(paper.slots.filter(s=>s.shared).length,30);
    for(const side of ['neutral','collab']) assert.equal(new Set(paper.slots.map(s=>s[side])).size,60);
  }
  const slots=await db.experimentConditionSlot.findMany({where:{experimentRunId:run.id}});
  assert.equal(slots.length,540);
  for(let i=1;i<=60;i++) assert.equal(new Set(slots.filter(s=>s.blockIndex===i).map(s=>s.experimentCondition)).size,9);
  for(let i=0;i<9;i++){
    const def=experimentConditionDefinition(`A${i}`,MEETING13);
    assert.equal(def.sideDispatchMode,i<3?'continuous':'batch');
  }
  if(run.status!=='ACTIVE') await assignments.activateRun(run.id);
  const summary={dbName,runId:run.id,papers:papers.length,slots:slots.length,checkedAt:new Date(),scope:'DB only'};
  fs.writeFileSync(path.join(root,dbName+'.json'),JSON.stringify(summary));
  console.log(summary);
  if(polish||full||faults||pressure||process.argv.includes('--matrix')||process.argv.includes('--screens')||process.argv.includes('--readback')) return matrix(run);
  if(!process.argv.includes('--db')) throw Error('Choose --db, --matrix, --pressure --upgrade, --screens, --a0, --full or --readback.');
}
check().catch(error=>{console.error(error.message);process.exitCode=1;}).finally(async()=>{
  await browser?.close();web?.kill();await app?.close();await db.$disconnect();
});
