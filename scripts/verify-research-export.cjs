// Local PostgreSQL sandbox only. Real pairing and exports; deterministic synthetic observations.
const { createRequire } = require('node:module');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const req = createRequire(path.resolve(__dirname, '../apps/server/package.json'));
const JSZip = require('../node_modules/.pnpm/jszip@3.10.1/node_modules/jszip');
const database = `research_export_${Date.now()}`;
const url = `postgresql://postgres:local_sandbox_only@127.0.0.1:15436/${database}`;
process.env.DATABASE_URL = url;
const db = new (req('@prisma/client').PrismaClient)({ datasources: { db: { url } } });
const runs = new (req('./dist/src/experiment/experiment-condition-assignment.service').ExperimentConditionAssignmentService)(db);
const auth = new (req('./dist/src/auth/auth.service').AuthService)(db, {}, runs);
const storage = new (req('./dist/src/recording/storage.service').StorageService)({ get: () => path.resolve(__dirname, '../output/research-export') });
const exporter = new (req('./dist/src/recording/export.service').ExportService)(db, storage);
const runtime = new (req('./dist/src/experiment/experiment.service').ExperimentService)(db, {});
const admin = new (req('./dist/src/admin/admin.service').AdminService)(db, runs);
const { schema } = req('./dist/src/recording/research-tables');
const at = seconds => new Date(Date.UTC(2026,0,2) + seconds * 1000);
async function seed() {
  execFileSync('docker', ['exec','mc_review_1213_local','createdb','-U','postgres',database]);
  execFileSync(process.execPath,['node_modules/prisma/build/index.js','migrate','deploy'], {cwd:path.resolve(__dirname,'../apps/server')});
  await db.experimentConfig.upsert({ where:{id:'default'},create:{id:'default'},update:{} });
  const prompts={systemPromptMain:'任务一\n',systemPromptSide:'任务二'};
  await db.aiSettings.upsert({where:{id:'default'},create:{id:'default',...prompts},update:prompts});
  const groups = {
    '互补分工':'C1_divided_information C2_handoff_value C3_integration C4_complementary_roles C5_redundancy_boundary',
    '验证留痕':'V1_source_link V2_version_history V3_change_log V4_targeted_verification V5_avoid_full_recheck',
    '共同责任':'S1_joint_approval S2_sequential_responsibility S3_role_accountability S4_selective_crosscheck S5_escalation_feedback',
  };
  const items = [];
  for (const workSegment of [1,2,3]) {
    for(let j=0;j<40;j++) items.push({workSegment,poolType:'普通中性池'});
    for(const [narrativeCategory,subtypes] of Object.entries(groups)) for(const narrativeSubtype of subtypes.split(' '))
      for(let j=0;j<4;j++) items.push({workSegment,poolType:'合作叙事池',narrativeCategory,narrativeSubtype});
  }
  await db.sideTaskItem.createMany({data:items.map((x,i)=>({...x,itemCode:`fixture-${i}`,text:'测试',question:'?',optionA:'甲',optionB:'乙',goldAnswer:'A'}))});
  await db.company.createMany({data:['practice','formal','formal'].map((usage,i)=>({
    id:`fixture-${i}`,name:`测试${i}`,usage,roundLabel:`P0${i}`,sector:'test',summary:'',materials:[],tags:[],
  }))});
  await runs.activateRun((await runs.createRun('synthetic')).id);
  for(let i=0;i<18;i++) {
    const phone=`TEST-${i}`;
    await db.participant.create({data:{phone}});
    await auth.login(phone);
  }
}
async function verifySchedules(sessions) {
  const before = (await admin.getExperimentConfig()).config;
  const st = before.sideTask;
  assert.deepEqual([st.continuousIntervalSec, st.continuousJitterSec], [30, 5]);
  await assert.rejects(admin.saveExperimentConfig({sideTask:{...st, continuousIntervalSec:45}}), /40题/);
  await assert.rejects(admin.saveExperimentConfig({sideTask:{...st, continuousJitterSec:15}}), /乱序/);
  await assert.rejects(admin.saveExperimentConfig({sideTask:{...st, sideTaskContinuousIntervalSec:29}}), /版本/);
  const test = {...st, continuousIntervalSec:28, continuousJitterSec:0, holdSec:0, fadeSec:0};
  await admin.saveExperimentConfig({sideTask:test});
  assert.deepEqual((await admin.getExperimentConfig()).config, {...before,sideTask:test});
  const config = await db.experimentConfig.findUniqueOrThrow({where:{id:'default'}});
  for (const s of sessions) {
    assert.equal(s.experimentSnapshot.sideSchedule.version,'formal40_v2');
    // Roll back runtime state so the independent timing fixture below remains deterministic.
    await assert.rejects(db.$transaction(async tx => {
      for (const index of [1,3,5]) {
        await runtime.startFormalWorkSegmentTx(tx,s.id,index,{...config,workDurationMinutes:21},at(0));
        const state = await tx.session.findUniqueOrThrow({where:{id:s.id}});
        assert.equal(+state.currentSegmentEnds,+at(1200));
        const rows = await tx.sideTaskPlan.findMany({where:{sessionId:s.id,segmentIndex:index},include:{item:true},orderBy:{queueOrder:'asc'}});
        assert.equal(rows.length,40);
        assert.equal(rows.filter(r=>r.item.poolType==='合作叙事池').length,s.experimentSnapshot.narrativeGroup==='coop_narrative'?20:0);
        rows.forEach((r,i)=>{
          const seconds=(r.scheduledAt-at(0))/1000;
          assert(Math.abs(seconds-30*i)<=(i===0||i===39?0:5));
          assert(seconds>=0 && seconds<1200);
        });
      }
      throw Error('fixture rollback');
    },{timeout:30000}), /fixture rollback/);
  }
  await admin.saveExperimentConfig({sideTask:st});
  assert.deepEqual((await admin.getExperimentConfig()).config,before);
  console.log('27 work segments: 1080 in-window plans, fixed endpoints, pool balance, Admin isolation and frozen settings passed');
}
async function observe(s) {
  const sessionId=s.id, {participantAId:a,participantBId:b}=s.pairings[0];
  const [first,second]=s.tasks.filter(t=>t.phase==='FORMAL');
  const plan=s.sideTaskPlans.find(p=>p.segmentIndex===1);
  assert.equal(s.sideTaskPlans.length,120);
  for (const [segmentIndex,from,to] of [[1,0,100],[3,119.5,550],[5,600,900]])
    await db.sessionSegmentState.updateMany({where:{sessionId,segmentIndex},data:{startedAt:at(from),endsAt:at(to),completedAt:at(to+2)}});
  await db.taskAssignment.update({where:{id:first.id},data:{aStartedAt:at(1),aSubmittedAt:at(200),bAssignedAt:at(130),bSequenceIndex:1,
    bViewedAInfoAt:at(350),bCompletedAt:at(455),aDraft:{handoffMemo:'中文,\n"备注"'},bDraft:{overallAssessment:'投资'}}});
  await db.taskAssignment.update({where:{id:second.id},data:{aStartedAt:at(600),aDraft:{memo:'未交'}}});
  await db.taskSnapshot.create({data:{sessionId,participantId:a,taskAssignmentId:first.id,role:'A',segmentIndex:3,snapshotType:'test',label:'test',payload:{}}});
  await db.sideTaskPlan.create({data:{sessionId,itemId:plan.itemId,segmentIndex:0,queueOrder:1,dispatchMode:'test',narrativeGroup:'test'}});
  await db.sideTaskPlan.update({where:{id:plan.id},data:{releasedAt:at(3)}});
  await db.sideTaskExposureLog.createMany({data:['opened','answered'].map((kind,i)=>({
    sessionId,participantId:a,sideTaskPlanId:plan.id,eventType:`side_task_${kind}`,eventAt:at(4+i),payload:i?{answer:'甲'}:{},
  }))});
  await db.experimentEvent.createMany({data:['side_area_entered','main_area_returned','mainline_activity'].map((eventType,i)=>({
    sessionId,participantId:a,taskAssignmentId:first.id,segmentIndex:1,eventType,serverTime:at([3,10,12][i]),
  }))});
  const integrity=await db.participantIntegrityState.create({data:{sessionId,participantId:a,role:'A',hasConnectionLoss:true,
    hasFormalDropout:s.experimentCondition==='A0',formalDropoutAt:s.experimentCondition==='A0'?at(800):null}});
  await db.onlineIntegrityInterval.create({data:{sessionId,participantId:a,role:'A',integrityStateId:integrity.id,
    intervalType:'DISCONNECT',startedAt:at(5),endedAt:at(8)}});
  await db.questionnaireResponse.createMany({data:[
    {sessionId,participantId:a,phase:'PRACTICE',segmentIndex:0,answers:{selectedAnswers:{pq2:'错'},passed:false}},
    {sessionId,participantId:b,phase:'PRACTICE',segmentIndex:0,answers:{templateItems:[{id:'pq2',prompt:'旧题'}],selectedAnswers:{pq2:'对'},passed:true}},
    {sessionId,participantId:a,phase:'FORMAL',segmentIndex:2,answers:{items:[{code:'Q1',prompt:'题面'}],displayedItemCodes:['Q1'],answers:{Q1:0}}},
  ]});
  await db.questionnaireDraft.create({data:{sessionId,participantId:b,segmentIndex:2,questionnaireKind:'segment',answers:{Q2:'草稿'}}});
  if(s.experimentSnapshot.aiEnabled) await db.aiMessageLog.createMany({data:['user','assistant'].map((messageRole,i)=>({
    sessionId,participantId:a,taskAssignmentId:first.id,phase:'FORMAL',segmentIndex:1,contextType:'main',aiLevel:s.experimentSnapshot.aiCondition,
    requestId:`request-${s.code}`,messageRole,createdAt:at(2+i),content:i?'回复,\n"正文"':'=1+1',completedAt:i?at(9):null,
    inference:{requestedModel:'synthetic',reasoningTokens:0},firstVisibleLatencyMs:i?null:42,
  }))});
  await db.session.update({where:{id:sessionId},data:{status:s.experimentCondition==='A0'?'TERMINATED':'COMPLETED'}});
}
async function run(){
  await seed();
  const sessions=await db.session.findMany({include:{pairings:true,tasks:true,sideTaskPlans:true}});
  assert.deepEqual(sessions.map(s=>s.experimentCondition).sort(),Array.from({length:9},(_,i)=>`A${i}`));
  await verifySchedules(sessions);
  for(const s of sessions) await observe(s);
  const {job}=await exporter.createExportJob();
  assert.equal(job.status,'completed',job.errorMessage);
  const zip=await JSZip.loadAsync(fs.readFileSync(job.archivePath),{checkCRC32:true});
  const json=async name=>JSON.parse(await zip.file(name).async('string'));
  const manifest=await json('manifest.json');
  assert.equal(manifest.analysis.schemaVersion,6);
  assert.equal(manifest.aiConfigs.archived.length,1);
  assert.deepEqual(manifest.aiConfigs.missing,[]);
  const configPath=`ai_config/${manifest.aiConfigs.archived[0]}`;
  assert.equal(await zip.file(`${configPath}/task1_system_prompt.txt`).async('string'),'任务一\n');
  assert.equal(await zip.file(`${configPath}/task2_system_prompt.txt`).async('string'),'任务二');
  assert.equal((await json('variable_implementation_summary.json')).missingSource.length,0);
  assert.equal(zip.file(/^analysis\/.*\.csv$/).length,11);
  const dict=await zip.file('analysis/字段字典.md').async('string');
  assert((await zip.file('analysis/分析入门.md').async('string')).includes('11 张表如何拼'));
  for(const {name,fields} of Object.values(schema)){
    const data=await zip.file(`analysis/${name}`).async('string');
    assert.equal(data.charCodeAt(0),65279);
    assert.equal(data.slice(1).split('\r\n')[0],Object.keys(fields).join(','));
    for(const field of Object.keys(fields)) assert(dict.includes(`|${field}|`));
  }
  for(const s of sessions) {
    const dir=`sessions/${s.code}/participants/${s.pairings[0].participantAId}`;
    const v=await json(`${dir}/variables.json`);
    assert.equal(v.byPhase.ALL.sideTask.plannedCount,121);
    assert.equal(v.sideTask.plannedCount,120);
    assert.equal(v.mainline.companyCountTouched,2);
    assert.equal(v.questionnaire.practiceQuizPassed,false);
    assert.equal(v.sideTask.accuracy,1);
    const raw=(await zip.file(`${dir}/events/events.jsonl`).async('string')).trim().split('\n').map(JSON.parse);
    assert(raw.every((r,i)=>i===0||r.serverTime>=raw[i-1].serverTime));
  }
  const csv=JSON.parse(execFileSync('pwsh',['-NoProfile','-Command',`
    $result=@{}
    Get-ChildItem -LiteralPath $env:RESEARCH_TABLE_DIR -Filter '*.csv' | ForEach-Object {
      $result[$_.Name.Substring(0,2)]=@(Import-Csv -LiteralPath $_.FullName -Encoding utf8)
    }
    ConvertTo-Json -InputObject $result -Depth 5 -Compress`],{
    env:{...process.env,RESEARCH_TABLE_DIR:path.join(job.outputDir,'analysis')},encoding:'utf8',maxBuffer:16777216,
  }));
  const counts=Object.values(schema).map(({name,key})=>{
    const rows=csv[name.slice(0,2)];
    assert.equal(rows.length,manifest.analysis.counts[name]);
    assert.equal(new Set(rows.map(r=>JSON.stringify(key.map(k=>r[k])))).size,rows.length);
    return rows.length;
  });
  assert.deepEqual(counts.slice(0,7),[9,18,54,18,9,18,2160]);
  assert.equal(counts[7],sessions.filter(s=>s.experimentSnapshot.aiEnabled).length);
  assert.equal(counts[8],9);
  assert(csv['04'].filter(r=>r.submittedAt).every(r=>r.wallMs==='199000'&&r.nonWorkMs==='19500'&&r.validTotalMs==='176500'&&r.validSideMs==='4000'));
  assert(csv['05'].every(r=>r.workSegment==='2'&&r.bEarlyViewFlag==='1'&&r.bEarlySubmitFlag==='0'));
  assert.equal(csv['06'].filter(r=>r.bothSubmitted==='0').length,9);
  assert.equal(csv['07'].filter(r=>r.points==='0.5'&&r.reactionTimeMs==='1000').length,9);
  assert(csv['08'].every(r=>r.question==="'=1+1"&&r.response==='回复,\n"正文"'&&r.firstVisibleLatencyMs==='42'));
  assert(!csv['10'].some(r=>r.itemCode==='Q2'&&r.answer));
  assert.equal(csv['10'].filter(r=>r.draftAnswer==='草稿').length,9);
  assert(csv['10'].some(r=>r.responseState==='no_record'));
  assert(csv['04'].filter(r=>!r.submittedAt).every(r=>r.rightCensored==='1' && !r.exitedAt && r.observedUntil));
  assert(csv['03'].every(r=>r.scheduleVersion==='formal40_v2' && r.intervalSec==='30' && r.jitterSec==='5'));
  assert.equal(csv['10'].filter(r=>r.answer==='0'&&r.displayed==='1').length,9);
  assert(csv['11'].some(r=>r.flag==='formal_dropout'));
  if(process.env.AUDIT_TIMING==='1'){
    const [s]=await exporter.loadSessions({sessionCodes:[sessions.find(s=>s.experimentSnapshot.aiEnabled).code]});
    const id=s.aiMessages[0].participantId;
    const times=()=>exporter.buildTimestamps(s,{id},'A');
    const initial=times();
    const main=s.experimentEvents.find(e=>e.eventType==='mainline_activity');
    for(const [seconds,anchorType] of [[15,'side_return'],[18,'ai_response_end']]){
      s.experimentEvents.push({...main,id:anchorType,serverTime:at(seconds),payload:{anchorType}});
    }
    const anchored=times();
    s.experimentEvents=s.experimentEvents.filter(e=>e.eventType!=='main_area_returned');
    const open=times();
    assert.deepEqual([initial,anchored].map(t=>t.sideSwitches[0].restart?.delayMs),[2000,2000]);
    assert.deepEqual([initial,anchored].map(t=>t.aiWaitWindows[0].returnDelayAfterAIResponseMs),[3000,3000]);
    assert.deepEqual([initial,open].map(t=>t.sideSwitches[0].durationMs),[7000,9000]);
    assert.equal(initial.aiWaitWindows[0].sidePanelOverlapMs,6000);
    assert.equal(open.sideSwitches[0].restart,null);
    const entered=s.experimentEvents.find(e=>e.eventType==='side_area_entered');
    const first=s.tasks.find(t=>t.id===entered.taskAssignmentId);
    const second=s.tasks.find(t=>t.phase==='FORMAL' && t.id!==first.id);
    first.aSubmittedAt=at(5);
    second.aStartedAt=at(6);
    second.aSubmittedAt=at(30);
    entered.taskAssignmentId=null;
    s.experimentEvents.push({...entered,id:'close',eventType:'main_area_returned',serverTime:at(10)});
    const split=times();
    assert.equal(split.companyTimelines.find(t=>t.taskAssignmentId===first.id).sideMs,2000);
    assert.equal(split.companyTimelines.find(t=>t.taskAssignmentId===second.id).sideMs,4000);
    assert.equal(split.sideSwitches[0].unassignedMs,1000);
    assert(split.qualityFlags.includes('side_assignment_inferred'));
    second.aStartedAt=at(4);
    assert(times().qualityFlags.includes('side_assignment_ambiguous'));
    s.experimentEvents.push({...entered,id:'reopen',serverTime:at(7)});
    const legacy=times().sideSwitches;
    assert.deepEqual(legacy.map(r=>r.durationMs),[4000,3000]);
    assert.equal(legacy[0].returnedAt,null);
    assert.equal(legacy[1].closeEventId,'close');
    assert(csv['11'].some(r=>r.flag==='unassigned_ai'));
    assert.equal(zip.file(/\/ai_messages\.jsonl$/).length,18);
    console.log('Synthetic audit (ms)',{
      restart:[initial,anchored].map(t=>t.sideSwitches[0].restart?.delayMs),
      afterAI:[initial,anchored].map(t=>t.aiWaitWindows[0].returnDelayAfterAIResponseMs),
      visit:[initial,open].map(t=>t.sideSwitches[0].durationMs)
    });
  }
  assert.equal((await exporter.loadSessions({includeIncompleteSessions:false})).length,8);
  const old = sessions.find(s=>s.experimentSnapshot.aiEnabled);
  await db.pairing.update({where:{id:old.pairings[0].id},data:{participantAId:null}});
  const partial = (await exporter.createExportJob({sessionCodes:[old.code]})).job;
  assert.equal(partial.status,'completed',partial.errorMessage);
  const partialManifest=JSON.parse(fs.readFileSync(path.join(partial.outputDir,'manifest.json'),'utf8'));
  assert.equal(partialManifest.counts.unlinkedAiMessages,2);
  assert.equal(partialManifest.counts.participants,1);
  assert.equal(partialManifest.analysis.counts[schema.ai.name],0);
  assert(fs.readFileSync(path.join(partial.outputDir,'analysis',schema.quality.name),'utf8').includes('incomplete_pair'));
  console.log('A0-A8, ZIP CRC, keys, dictionary, timing, quiz, side, AI, survey and quality checks passed',counts,job.archivePath);
}
run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>db.$disconnect());
