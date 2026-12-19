// Run through verify-meeting12.cjs --presence with its isolated database and test accounts.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

module.exports = async ({ db, app, browser, api, web, auth, session, a, b, prefix, ExportService, storage }) => {
  const {id:sessionId,code} = session;
  const pulse = id => api(`${prefix}/presence`, {participantId:id});
  const stop = `/admin/monitor/${code}/terminate`;
  const monitor = async () => (await api('/admin/monitor?scope=all',undefined,200,auth)).rows.find(r=>r.code===code);
  await api('/admin/monitor',undefined,401);
  await api(stop,{confirmCode:code},401);
  await api(`${prefix}/presence`,{participantId:'not-a-member'},400);
  await api(`${prefix}/pre-formal-quit`,{participantId:a},409);
  await Promise.all([pulse(a),pulse(b)]);
  const where={sessionId};
  const age = async (role,seconds) => {
    const {data}=await db.sessionPresence.findUniqueOrThrow({where});
    data[role].last=Date.now()-seconds*1000;
    await db.sessionPresence.update({where,data:{data}});
  };
  await age('A',181);
  await age('B',181);
  assert((await monitor()).members.every(m=>m.link==='长时间断联'));
  const outage=await db.experimentEvent.create({data:{sessionId,eventType:'platform_service_interruption'}});
  assert((await monitor()).recovering);
  await api(stop,{confirmCode:code},409,auth);
  await db.experimentEvent.delete({where:{id:outage.id}});
  await Promise.all([pulse(a),pulse(b)]);
  await api(stop,{confirmCode:code},409,auth);
  assert.equal((await monitor()).issues.length,0);
  await db.session.update({where:{id:sessionId},data:{status:'IN_PROGRESS',runtimePhase:'PRACTICE'}});
  const readyAt = new Date(Date.now()-360000);
  await db.taskProgress.create({data:{sessionId,participantId:a,stage:'formal_ready',createdAt:readyAt}});
  await db.experimentEvent.create({data:{sessionId,participantId:a,eventType:'formal_ready',serverTime:readyAt}});
  assert.equal((await pulse(a)).longWait,false);
  await db.session.update({where:{id:sessionId},data:{runtimePhase:'FORMAL_READY',currentSegmentIndex:1,practiceCompletedAt:readyAt}});
  assert((await pulse(a)).longWait);
  await age('B',35);
  assert.equal((await pulse(a)).peer,'暂时断联');
  await pulse(b);
  const open = async (participantId,role) => {
    const page = await browser.newPage({viewport:{width:1280,height:800}});
    page.setDefaultTimeout(16000);
    await page.goto(web+'/login');
    await page.evaluate(({participantId,role,code,token,credentials})=>{
      Object.assign(sessionStorage,credentials);
      sessionStorage.setItem('exp_session_code',code);
      sessionStorage.setItem('exp_participant_id',participantId);
      sessionStorage.setItem('exp_role',role);
      sessionStorage.setItem('admin_auth_token',token);
    },{participantId,role,code,token:auth.Authorization.slice(7),credentials:storage(participantId)});
    await page.goto(web+(participantId?'/ready?target=formal':'/admin'));
    return page;
  };
  const [left,right,admin]=await Promise.all([open(a,'A'),open(b,'B'),open('','')]);
  await left.getByText(/已等待/).first().waitFor();
  await left.reload();
  await left.getByText('等待时间较长，请联系实验负责人。').waitFor();
  const quit=right.getByRole('button',{name:'退出实验',exact:true});
  right.once('dialog',dialog=>dialog.dismiss());
  await quit.click();
  assert.equal((await monitor()).excluded,false);
  right.once('dialog',dialog=>dialog.accept());
  await quit.click();
  await right.getByText('你已退出本次实验').waitFor();
  await left.getByText('队友已确认退出').waitFor();
  await api(`${prefix}/ready-formal`,{participantId:a},409);
  assert((await monitor()).excluded);
  const exporter = app.get(ExportService);
  const loaded=async ()=>(await exporter.loadSessions({sessionCodes:[code],includeIncompleteSessions:true}))[0];
  assert.equal(exporter.buildSessionIntegrityFlags(await loaded()).excludeTeamForExit,true);
  await admin.getByText('B已退出',{exact:false}).first().waitFor();
  admin.once('dialog',dialog=>dialog.accept());
  await admin.getByRole('button',{name:'终止本组实验'}).click();
  await left.getByText('本组实验已终止').waitFor();
  await api(stop,{confirmCode:code},201,auth);
  assert.equal((await loaded()).status,'TERMINATED');
  assert.equal(await db.experimentEvent.count({where:{sessionId,eventType:'pre_formal_terminated'}}),1);
  const job=(await exporter.createExportJob({sessionCodes:[code],includeIncompleteSessions:true})).job;
  assert.equal(job.status,'completed',job.errorMessage);
  for(const [id,role] of [[a,'A'],[b,'B']]){
    const json=JSON.parse(fs.readFileSync(path.join(job.outputDir,'sessions',code,'participants',id,'variables.json')));
    assert(json.presence.excludeTeamForExit);
    assert.equal(json.presence.affectedByPartnerExit,role==='A');
    assert(json.presence.preFormalDisconnected);
    if(role==='A') assert(json.presence.formalReadyWaitSeconds>=360 && json.presence.abnormalWaiting);
    else assert.equal(json.presence.exitPhase,'FORMAL_READY');
  }
  for (const race of [false,true]) {
    let login;
    for (const suffix of ['a','b']) {
      const phone=`${code}-${race}-${suffix}`;
      await db.participant.create({data:{phone}});
      login=await api('/auth/login',{phone});
    }
    const x=await db.session.update({where:{code:login.sessionCode},data:{
      status:'IN_PROGRESS',runtimePhase:'PRE_SEGMENT_INSTRUCTION',currentSegmentIndex:1,currentPhase:'FORMAL',
    },include:{pairings:true}});
    const key=`/experiment/session/${x.code}`;
    const {participantAId:first,participantBId:second}=x.pairings[0];
    const per = id=>api(key+'/presence',{participantId:id});
    const confirm = (id,status=0)=>api(key+'/pre-segment-instruction/complete',{participantId:id},status);
    for(const participantId of [first,second]){
      await per(participantId);
      await db.taskProgress.create({data:{sessionId:x.id,participantId,stage:'pre_segment_instruction_opened',
        payload:{workSegment:1,pageOpenTime:new Date(Date.now()-60000).toISOString()}}});
    }
    await confirm(first);
    const sessionWhere={sessionId:x.id};
    const {data}=await db.sessionPresence.findUniqueOrThrow({where:sessionWhere});
    data.A.last-=35000;
    await db.sessionPresence.update({where:sessionWhere,data:{data}});
    await confirm(second,409);
    assert.equal(await db.taskProgress.count({where:{sessionId:x.id,stage:'pre_segment_instruction_completed'}}),1);
    await per(first);
    const quitNow=()=>api(key+'/pre-formal-quit',{participantId:first,confirmed:true});
    if(race) {
      const results=await Promise.allSettled([quitNow(),confirm(second)]);
      assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
      assert.match(results.find(x=>x.status==='rejected').reason.message,/409/);
    } else {
      await confirm(second);
      await assert.rejects(quitNow(),/409/);
    }
    const final=await db.session.findUniqueOrThrow({where:{id:x.id},include:{presence:true}});
    assert.equal(final.runtimePhase,final.presence.held?'PRE_SEGMENT_INSTRUCTION':'FORMAL_WORK');
    assert.equal(await db.experimentEvent.count({where:{sessionId:x.id,eventType:'formal_work_segment_started'}}),final.presence.held?0:1);
  }
  console.log('Presence: real pairing, two silent clients, recovery, timeout, refresh, quit/cancel, admin guard, termination and export passed.');
};
