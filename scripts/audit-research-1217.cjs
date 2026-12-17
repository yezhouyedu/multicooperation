// Read-only counts. No identifiers, answers, model input or credentials leave the database host.
async function audit(db) {
  const events = await db.experimentEvent.findMany({
    where:{segmentIndex:{in:[1,3,5]},eventType:{in:['side_area_entered','main_area_returned','side_activity','mainline_activity','main_context_activity']}},
    select:{sessionId:true,participantId:true,taskAssignmentId:true,companyId:true,segmentIndex:true,serverTime:true,eventType:true,payload:true},
    orderBy:{serverTime:'asc'},
  });
  const groups = new Map();
  for(const e of events) {
    const k=JSON.stringify([e.sessionId,e.participantId,e.segmentIndex]);
    if(!groups.has(k)) groups.set(k,[]);
    groups.get(k).push(e);
  }
  const counts={entries:0,unlinked:0,noReturnBeforeNext:0,returns:0,answerActions:0};
  for(const list of groups.values()) {
    let open=false;
    for(const e of list) {
      if(e.eventType==='side_area_entered'){
        counts.entries++;
        if(!e.taskAssignmentId&&!e.companyId) counts.unlinked++;
        if(open) counts.noReturnBeforeNext++;
        open=true;
      }
      if(e.eventType==='main_area_returned'){counts.returns++;open=false;}
      if(e.eventType==='side_activity'&&e.payload?.activityKind==='answer') counts.answerActions++;
    }
    if(open) counts.noReturnBeforeNext++;
  }
  const answers=await db.sideTaskExposureLog.findMany({where:{eventType:'side_task_answered',plan:{segmentIndex:{in:[1,3,5]}}},
    select:{sessionId:true,participantId:true,sideTaskPlanId:true,payload:true}});
  const v2=answers.filter(a=>a.payload?.reactionTimeVersion==='item_v2');
  const requests=await db.aiMessageLog.findMany({where:{segmentIndex:{in:[1,3,5]}},
    select:{sessionId:true,participantId:true,requestId:true,messageRole:true,firstVisibleLatencyMs:true,inference:true}});
  const pairs=new Map();
  for(const r of requests){
    const k=JSON.stringify([r.sessionId,r.participantId,r.requestId]);
    if(!pairs.has(k)) pairs.set(k,[]);
    pairs.get(k).push(r.messageRole);
  }
  const current=requests.filter(r=>r.messageRole==='user' && r.inference?.aiConfigVersion);
  const tasks=await db.taskAssignment.findMany({where:{phase:'FORMAL'},select:{aStartedAt:true,aSubmittedAt:true,bAssignedAt:true,bCompletedAt:true,bViewedAInfoAt:true,bViewedAMaterialsAt:true}});
  const sessions=await db.session.findMany({select:{experimentSnapshot:true}});
  return {...counts,answers:answers.length,v2:v2.length,v2Missing:v2.filter(a=>a.payload.reactionTimeMsV2==null).length,
    duplicateAnswers:answers.length-new Set(answers.map(a=>JSON.stringify([a.sessionId,a.participantId,a.sideTaskPlanId]))).size,
    requests:pairs.size,badPairs:[...pairs.values()].filter(x=>x.sort().join(',')!=='assistant,user').length,
    versionedUsers:current.length,missingFirstVisible:current.filter(r=>r.firstVisibleLatencyMs==null).length,
    aSubmitted:tasks.filter(t=>t.aSubmittedAt).length,aReversed:tasks.filter(t=>t.aSubmittedAt && t.aStartedAt && t.aSubmittedAt<t.aStartedAt).length,
    bCompleted:tasks.filter(t=>t.bCompletedAt).length,bMissingAssignment:tasks.filter(t=>t.bCompletedAt&&!t.bAssignedAt).length,
    bBeforeA:tasks.filter(t=>t.aSubmittedAt&&[t.bViewedAInfoAt,t.bViewedAMaterialsAt,t.bCompletedAt].some(d=>d&&d<t.aSubmittedAt)).length,
    sessions:sessions.length,versioned:sessions.filter(s=>s.experimentSnapshot?.aiConfigVersion).length};
}
if(require.main===module){
  if(process.argv[2]!=='--production-read-only') throw Error('Explicit read-only target required');
  const {remoteNode}=require('./capacity/lib.cjs');
  console.log(remoteNode(`const db=new (require('@prisma/client').PrismaClient)();
    (${audit})(db).then(x=>console.log(JSON.stringify(x))).finally(()=>db.$disconnect())`));
}
