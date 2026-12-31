const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const {execFileSync}=require('node:child_process');
module.exports=async ({p,db,base,api,dir,shot,code})=>{
  const card=p.locator('div.rounded-xl.border.bg-white.p-5');
  const submit=p.getByRole('button',{name:'提交',exact:true});
  const fill=async()=>{
    for(const q of await card.all()){
      const buttons=q.locator('button');const n=await buttons.count();
      if(!n||await q.locator('button.bg-blue-50,button.z-10').count())continue;
      await buttons.nth(n===7?3:0).click();
    }
    for(const input of await p.locator('input[type=number]').all())await input.fill('22');
    for(const input of await p.locator('textarea').all())await input.fill('本地隔离验收');
  };
  const send=async index=>{
    await fill();assert(await submit.isEnabled());
    const received=p.waitForResponse(r=>r.url().endsWith('/questionnaire')&&r.request().method()==='POST');
    await submit.click();const response=await received;assert(response.ok(),await response.text());console.log('submitted',index);
  };
  await p.goto(base+'/workspace/end');await card.first().waitFor();await send(6);
  const template=await db.questionnaireTemplate.findUniqueOrThrow({where:{id:'three-chapter-questionnaire-v3-0'}});
  const items=template.items.postSurvey.commonSections.flatMap(s=>s.items);
  const freq=items.find(i=>i.code==='MC2-02'),topic=items.find(i=>i.code==='MC3-02');
  const mc2=card.filter({hasText:freq.prompt}),mc3=card.filter({hasText:topic.prompt});
  await mc3.waitFor();assert(!(await p.locator('body').innerText()).includes('新题在可作答列表'));
  for(const label of [freq.minLabel,freq.maxLabel])assert((await mc2.innerText()).includes(label));
  await mc2.evaluate(el=>el.scrollIntoView({block:'center'}));await shot(p,'MC2-02');
  const buttons=mc3.locator('button');const order=await buttons.allInnerTexts();
  assert.equal(order.length,4);assert.equal(order[3],topic.options[3]);assert.deepEqual([...order].sort(),[...topic.options].sort());
  await buttons.first().click();await buttons.nth(1).click();assert.equal(await mc3.locator('button.bg-blue-50').count(),1);
  const saved=p.waitForResponse(r=>r.url().endsWith('/questionnaire/draft')&&r.request().method()==='POST'&&r.request().postDataJSON().segmentIndex===99);
  await mc2.locator('button').nth(3).click();assert((await saved).ok());
  await p.reload();await mc3.waitFor();assert.deepEqual(await buttons.allInnerTexts(),order);
  assert.equal(await mc3.locator('button.bg-blue-50').innerText(),order[1]);
  await mc3.evaluate(el=>el.scrollIntoView({block:'center'}));await shot(p,'MC3-02');
  await send(99);
  const id=await p.evaluate(()=>sessionStorage.exp_participant_id);
  const result=await db.questionnaireResponse.findFirstOrThrow({where:{participantId:id,segmentIndex:99}});
  assert.equal(result.answers.answers['MC3-02'],order[1]);assert.equal(result.answers.answers['MC2-02'],4);
  assert(!result.answers.displayedItemCodes.includes('MC2-01'));
  const endpoint=api+'/admin';const scope={sessionCodes:[code],includeIncompleteSessions:true};
  const auth=await fetch(endpoint+'/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:process.env.ADMIN_PASSWORD})});
  assert.equal(auth.status,201);
  const headers={Authorization:'Bearer '+(await auth.json()).token,'Content-Type':'application/json'};
  const created=await fetch(endpoint+'/export-jobs',{method:'POST',headers,body:JSON.stringify(scope)});
  assert.equal(created.status,201);
  const job=(await created.json()).job;
  assert.equal(job.status,'completed',job.errorMessage);
  const file=await fetch(endpoint+'/export-jobs/'+job.id+'/download',{headers});assert.equal(file.status,200);
  const zip=path.join(dir,'admin-v8.zip');fs.writeFileSync(zip,Buffer.from(await file.arrayBuffer()));
  execFileSync('python',['-X','utf8','-c',String.raw`
import csv,io,zipfile,json,sys
z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None
m=json.loads(z.read('manifest.json'));assert m['analysis']['schemaVersion']==8
rows=list(csv.DictReader(io.TextIOWrapper(z.open(next(n for n in z.namelist() if n.startswith('analysis/10_'))),encoding='utf-8-sig',newline='')))
post=[r for r in rows if r['segmentIndex']=='99' and r['responseState']=='submitted']
assert post and {r['templateVersion'] for r in post}=={'three_chapter_v3_2_20261231'}
by={r['itemCode']:r for r in post};assert 'MC2-01' not in by
assert by['MC2-02']['answer']=='4' and by['MC3-02']['answer']==sys.argv[2]
print('v8 table 10 PASS',len(post),by['MC3-02']['answer'])`,zip,order[1]],{stdio:'inherit'});
};
