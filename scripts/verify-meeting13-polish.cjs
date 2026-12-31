// node scripts/verify-meeting13.cjs --polish (fresh disposable mc13_polish_review only)
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
module.exports=async ({db,participants,browser,root,app,req})=>{
  assert.equal((await db.$queryRaw`select current_database() as db`)[0].db,'mc13_polish_review');
  const dir=path.join(root,'polish');fs.mkdirSync(dir,{recursive:true});
  const base='http://127.0.0.1:13484';
  const api='http://127.0.0.1:13483';
  const row=c=>participants.find(p=>p.condition===c);
  const {ExperimentService}=req('./dist/src/experiment/experiment.service');
  const service=app.get(ExperimentService);
  const shot=(p,name)=>p.screenshot({path:path.join(dir,name+'.png')});
  const sessions=await db.session.findMany();
  const session=c=>sessions.find(s=>s.code===row(c).code);
  console.log(sessions.map(s=>[s.experimentCondition,s.experimentSnapshot.taskFormVariant]));
  const pages=[];
  const paths=[];
  const roles=['A','B'];
  async function open(c,role){
    const id=row(c).roles['participant'+role+'Id'];
    const phone=(await db.participant.findUniqueOrThrow({where:{id}})).phone;
    const p=await browser.newPage({viewport:{width:1280,height:720}});pages.push(p);
    p.setDefaultTimeout(18000);
    p.on('framenavigated',f=>{
      if(f!==p.mainFrame())return;
      const url=new URL(f.url());
      paths.push(url.pathname);
      console.log(new Date().toISOString(),c,role,url.protocol,url.pathname);
    });
    p.on('requestfailed',r=>{if(r.isNavigationRequest())console.log('navigation failed',new URL(r.url()).pathname,r.failure());});
    p.on('pageerror',e=>console.log('page error',e.message.slice(0,140)));
    await p.route('**/*',async route=>{
      const u=new URL(route.request().url());
      if(!['127.0.0.1','localhost'].includes(u.hostname)||u.pathname.includes('/chat'))return route.abort();
      if(u.pathname.startsWith('/experiment/')&&p.hold)await p.hold;
      if(u.port==='3001')return route.continue({url:api+u.pathname+u.search});
      return route.continue();
    });
    await p.goto(base+'/login');
    await p.locator('input').first().fill(phone);
    const enter=p.getByRole('button',{name:'进入实验'});await enter.click();
    if(await p.getByText(/账号已在其他页面或设备使用/).waitFor({timeout:1800}).then(()=>true,()=>false)){
      await p.waitForTimeout(31000);await enter.click();
    }
    await p.waitForURL(/instruction|workspace|pre-segment-instruction/);
    assert.equal(await p.evaluate(()=>sessionStorage.exp_role),role);
    return p;
  }
  async function preview(c,role){
    const p=await open(c,role);
    const key=session(c).experimentSnapshot.taskFormVariant[role];
    const source=fs.readFileSync(path.resolve(__dirname,'../apps/web/src/content/meeting-13.ts'),'utf8');
    const copy=JSON.parse(source.slice(source.indexOf('{'),source.lastIndexOf('}')+1))[key];
    for(const route of ['instruction','instruction/task-preview']){
      let release;p.hold=new Promise(resolve=>{release=resolve;});
      const pending=p.waitForRequest(r=>r.url().includes('/runtime?'));
      await p.goto(base+'/'+route,{waitUntil:'domcontentloaded'});await pending;
      await p.waitForTimeout(1150);
      const body=await p.locator('body').innerText();assert(!/计分项目|0.5 分|实验任务平台|请先阅读 [0-9]+s/.test(body),body.slice(0,100));
      release();p.hold=null;
      await p.waitForFunction(()=>document.body.innerText.length>100);
      assert(!(await p.locator('body').innerText()).includes('0.5 分'));
      if(route==='instruction'){await shot(p,key+'-instruction');continue;}
      assert.match(await p.locator('footer button').innerText(),/30s/);
      const tables=p.locator('table').filter({hasText:'计分项目'});
      assert.deepEqual(await tables.evaluateAll(els=>els.map(e=>e.rows.length)),role==='A'?[3,4]:[4]);
      for(const table of await tables.all()){
        const cells=await table.locator('th,td').allTextContents();
        const start=copy.indexOf('计分项目',cells.length===6?0:85);
        assert.deepEqual(cells,copy.slice(start,start+cells.length));
      }
      const heading=p.getByText(/^[五六]、绩效说明$/);await heading.evaluate(el=>el.scrollIntoView());
      await shot(p,key+'-preview');
      await tables.last().scrollIntoViewIfNeeded();await shot(p,key+'-team');
    }
    if(c==='A2')return p;
    await p.close();
  }
  try{
    const other=sessions.find(s=>s.experimentSnapshot.taskFormVariant.A!==session('A2').experimentSnapshot.taskFormVariant.A);
    const previews=await Promise.all(['A','B'].flatMap(role=>['A2',other.experimentCondition].map(c=>preview(c,role))));
    for(const c of ['A2','A8'])await db.$transaction(tx=>service.startPreSegmentInstructionTx(tx,session(c).id,1,new Date(),true));
    const pair=previews.filter(Boolean);
    await Promise.all(pair.map(async(p,i)=>{
      await p.goto(base+'/pre-segment-instruction');
      const reading=p.locator('.whitespace-pre-line');await p.waitForFunction(()=>document.querySelector('.whitespace-pre-line')?.innerText.includes('\n\n'));
      assert.equal(await reading.evaluate(el=>getComputedStyle(el).whiteSpace),'pre-line');
      await shot(p,'A2-'+roles[i]+'-reading');
      await p.getByRole('button',{name:'继续',exact:true}).click({timeout:45000});
      await p.waitForURL(base+'/workspace/'+roles[i].toLowerCase(),{timeout:40000});
      await p.getByText('任务 2',{exact:true}).first().waitFor();await p.waitForTimeout(3500);await shot(p,'A2-'+roles[i]+'-formal');
      assert(p.url().includes('/workspace/'));
    }));
    assert(!paths.includes('/'));
    const a=await open('A8','A');
    await db.$transaction(tx=>service.startFormalWorkSegmentTx(tx,session('A8').id,1,undefined,new Date(),true));
    await a.goto(base+'/workspace/a');await a.getByText('任务 2',{exact:true}).first().waitFor();
    const restore=a.getByRole('button',{name:'恢复全屏并继续'});
    if(await restore.isVisible())await restore.click();
    await a.evaluate(()=>document.body.style.zoom='1.25');await a.waitForTimeout(1400);
    assert(await a.evaluate(()=>document.querySelector('main').getBoundingClientRect().right<=innerWidth));
    if(await restore.isVisible())await restore.click();
    await a.waitForTimeout(700);assert(!await restore.isVisible());
    await shot(a,'A8-A-formal-1280-1.25');
    await pair[1].close();
    // Survey-only fixture: skip the remaining work clock; never count this as a full session.
    await db.session.update({where:{code:row('A2').code},data:{runtimePhase:'END',status:'COMPLETED',currentSegmentIndex:5,currentSegmentEnds:new Date()}});
    await require('./verify-meeting13-survey.cjs')({p:pair[0],db,base,api,dir,shot,code:row('A2').code});
  }catch(e){for(const [i,p] of pages.entries())if(!p.isClosed())await shot(p,'debug-'+i).catch(()=>{});throw e;}
};
