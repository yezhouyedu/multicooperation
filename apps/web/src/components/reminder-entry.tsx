'use client';

import { useEffect, useRef, useState } from 'react';
import { participantFetch,loginScope } from '@/lib/participant-fetch';
import type { RuntimeState } from '@/lib/session-runtime';

type Config=NonNullable<RuntimeState['sideTaskConfig']['reminders']>;
type Props={config?:Config;code:string;participantId:string;segment:number;pending:number;expanded:boolean;open:()=>void;visitRef:{current:string};taskAssignmentId?:string;companyId?:string;trackingOnly?:boolean};
type Box={id:string;type:'modal'|'confirm'|'ticker';start:number;source:string;visibleSince?:number;visible?:number};
const base=process.env.NEXT_PUBLIC_SERVER_BASE_URL ?? 'http://localhost:3001';
const blocked=()=>document.querySelector('[class*="z-[1"].fixed.inset-0');
const button='flex-1 rounded border border-gray-300 bg-white px-2 py-2 text-sm hover:bg-gray-100';

export function ReminderEntry(props:Props) {
  const current=useRef(props);
  current.current=props;
  const {config,participantId,segment,code}=props;
  const [box,setBox]=useState<Box|null>(null);
  const active=useRef<Box|null>(null);
  const panel=useRef<HTMLDivElement>(null);
  const anchor=useRef<HTMLButtonElement>(null);
  const pointer=useRef<number|null>(null);
  const tabbed=useRef(false);
  const endpoint=`${base}/experiment/session/${code}`;
  const pending=useRef<Record<string,unknown>[]>([]);
  const clock=useRef(0);
  const seen=useRef(new Set<string>());
  const scope=useRef('');
  const page=useRef('');
  const sequence=useRef(0);
  function persist(){
    const key=`m13:${scope.current}:${code}:${participantId}:${segment}`;
    try {
      if(pending.current.length) sessionStorage.setItem(key,JSON.stringify(pending.current));
      else sessionStorage.removeItem(key);
    } catch { /* retain in memory on quota exhaustion */ }
  }
  async function flush(claim?:string) {
    if(scope.current!==loginScope()) return false;
    const events=pending.current.slice(0,64);
    if(!events.length&&!claim) return false;
    try {
      const response=await participantFetch(`${endpoint}/receipts`,{method:'POST',keepalive:true,
        headers:{'Content-Type':'application/json'},body:JSON.stringify({participantId,segmentIndex:segment,events,claim})});
      if(!response.ok) return false;
      if(scope.current!==loginScope()) return false;
      pending.current=pending.current.filter(e=>!events.includes(e));
      persist();
      return (await response.json()).granted===true;
    } catch {return false;}
  }
  function log(kind:string,data:Record<string,unknown>) {
    pending.current.push({role:sessionStorage.exp_role,workSegment:(segment+1)/2,eventId:crypto.randomUUID(),clientAt:Date.now(),page:page.current,kind,sequence:++sequence.current,monotonicMs:performance.now(),clockDeltaMs:performance.now()+clock.current-Date.now(),
      taskAssignmentId:current.current.taskAssignmentId,companyId:current.current.companyId,...data});
    persist();
    if(pending.current.length>=16) void flush();
  }
  function visibleMs() {
    const box=active.current;
    return box?(box.visible??0)+(box.visibleSince===undefined?0:performance.now()-box.visibleSince):null;
  }
  function display(next:Box|null) {
    active.current=next;
    pointer.current=null;
    tabbed.current=false;
    setBox(next);
  }
  function choose(outcome:string,enter=false) {
    const previous=active.current;
    if(!previous) return;
    log('choice',{id:previous.id,source:previous.source,type:previous.type,outcome,durationMs:performance.now()-previous.start,
      pendingCount:current.current.pending,visibleMs:visibleMs()});
    display(null);
    if(enter) {
      current.current.visitRef.current=crypto.randomUUID();
      if(previous.type==='confirm') log('closed',{id:previous.id,visitId:current.current.visitRef.current});
      if(previous.type==='modal') log('entry',{id:crypto.randomUUID(),visitId:current.current.visitRef.current,source:previous.source,reminderId:previous.id});
      current.current.open();
    }
    void flush();
  }
  function request(source:string) {
    if(active.current?.type==='modal'||blocked()) return;
    if(active.current?.type==='confirm') {choose('stay_by_repeat_entry');return;}
    const id=crypto.randomUUID();
    const reminderId=source==='ticker'?active.current?.id:null;
    if(!config?.confirm) props.visitRef.current=crypto.randomUUID();
    log('entry',{id,source,visitId:config?.confirm?null:props.visitRef.current,reminderId,pendingCount:props.pending,confirm:config?.confirm});
    if(config?.confirm) display({id,type:'confirm',start:performance.now(),source});
    else {display(null);props.open();}
  }
  useEffect(()=>{
    scope.current=loginScope();
    page.current=crypto.randomUUID();
    try{
      const saved=JSON.parse(sessionStorage.getItem(`m13:${scope.current}:${code}:${participantId}:${segment}`)??'[]');
      if(Array.isArray(saved)) pending.current=saved;
    }catch { /* malformed local buffer is not research evidence */ }
    const interval=setInterval(()=>void flush(),1500);
    let last=-Infinity,delta=0,lastUserInput=-Infinity;
    const scrollState=new WeakMap<Element,{materialId:string;top:number;left:number}>();
    const scrollKeys=new Set(['ArrowDown','ArrowUp','ArrowLeft','ArrowRight','PageDown','PageUp','Home','End',' ']);
    function markInput(e:Event){
      if(!e.isTrusted) return;
      if(e instanceof KeyboardEvent && !scrollKeys.has(e.key)) return;
      lastUserInput=performance.now();
    }
    function material(event:Event) {
      if(current.current.trackingOnly||current.current.expanded||document.hidden||!document.hasFocus()||blocked()) return;
      const area=document.querySelector<HTMLElement>('[data-tutorial-anchor="material-panel"] [data-active-material]');
      if(!area) return;
      let detail=(event as CustomEvent).detail;
      if(event.type==='scroll'){
        const now=performance.now();
        if(now-lastUserInput>1200) return;
        const el=event.target;
        if(!(el instanceof HTMLElement)||!area.contains(el)) return;
        if(el.scrollHeight<=el.clientHeight&&el.scrollWidth<=el.clientWidth) return;
        const activeMat=area.dataset.activeMaterial;
        if(!activeMat) return;
        const top=el.scrollTop,left=el.scrollLeft;
        const prev=scrollState.get(el);
        scrollState.set(el,{materialId:activeMat,top,left});
        if(!prev||prev.materialId!==activeMat){
          if(top===0&&left===0) return;
          delta+=Math.abs(top)+Math.abs(left);
        }else{
          const moved=Math.abs(top-prev.top)+Math.abs(left-prev.left);
          if(moved===0) return;
          delta+=moved;
        }
        lastUserInput=now;
        if(delta<100||now-last<3000) return;
        delta=0;last=now;
        detail={materialId:activeMat,actionType:'scroll'};
      }
      if(!detail?.materialId) return;
      log('material',{...detail,isAMaterial:JSON.parse(area.dataset.aMaterials??'[]').includes(detail.materialId)});
    }
    window.addEventListener('meeting13-material',material);
    window.addEventListener('wheel',markInput,{passive:true,capture:true});
    window.addEventListener('pointerdown',markInput,{passive:true,capture:true});
    window.addEventListener('touchstart',markInput,{passive:true,capture:true});
    window.addEventListener('keydown',markInput,{passive:true,capture:true});
    window.addEventListener('scroll',material,{passive:true,capture:true});
    function leave(){persist();void flush();}
    window.addEventListener('pagehide',leave);
    return ()=>{
      window.removeEventListener('meeting13-material',material);
      window.removeEventListener('wheel',markInput,true);
      window.removeEventListener('pointerdown',markInput,true);
      window.removeEventListener('touchstart',markInput,true);
      window.removeEventListener('keydown',markInput,true);
      window.removeEventListener('scroll',material,true);
      clearInterval(interval);window.removeEventListener('pagehide',leave);leave();
    };
  },[endpoint,participantId,segment]);

  useEffect(()=>{
    if(!config) return;
    const ledgerKey=`m13.seen:${scope.current}:${code}:${participantId}:${segment}`;
    try {
      const previous=JSON.parse(sessionStorage.getItem(ledgerKey)??'[]');
      if(Array.isArray(previous)) for(const id of previous) if(typeof id==='string') seen.current.add(id);
    } catch { /* the server still arbitrates exclusive permits */ }
    function mark(id:string){
      seen.current.add(id);
      try {sessionStorage.setItem(ledgerKey,JSON.stringify([...seen.current]));} catch { /* use memory */ }
    }
    clock.current=config.serverAt-performance.now();
    for(const plan of config.plans) if(plan.at<=config.serverAt&&!seen.current.has(plan.planId)){
      mark(plan.planId);
      if(plan.type!=='silent') log('skipped',{planId:plan.planId,reason:'missed_while_disconnected_or_reload'});
    }
    let disposed=false;
    let timer:ReturnType<typeof setTimeout>;
    function reason(at:number) {
      if(blocked()) return 'blocked_by_integrity_overlay';
      if(document.hidden||!document.hasFocus()) return 'page_background';
      if(!navigator.onLine||performance.now()+clock.current-at>4000) return 'missed_while_disconnected_or_reload';
      if(location.pathname.includes('b-feedback')) return 'in_b_feedback';
      if(current.current.expanded) return 'in_side_task';
      if(active.current?.type==='modal') return 'modal_already_open';
      if(active.current?.type==='confirm') return 'confirm_already_open';
      return '';
    }
    async function wake(plan:Config['plans'][number]) {
      const {at,planId,type}=plan;
      if(type==='silent'||seen.current.has(planId)) return;
      mark(planId);
      const skip=(reason:string)=>log('skipped',{planId,reason});
      if(reason(at)) return skip(reason(at));
      try {
        const res=await participantFetch(`${endpoint}/runtime?participantId=${participantId}`,{cache:'no-store'});
        if(!res.ok) throw Error();
        const state:RuntimeState=await res.json();
        if(disposed||state.segmentIndex!==segment||state.phase!=='formal_work') return;
        if(!state.sideTaskQueue.some(q=>q.planId===planId)) return skip('missed_while_disconnected_or_reload');
        if(!await flush(planId)||disposed) return;
        if(reason(at)) return skip(reason(at));
        if(performance.now()+clock.current>=config!.endAt) return;
        display({type,id:planId,start:performance.now(),source:type});
      } catch {if(!disposed) skip('missed_while_disconnected_or_reload');}
    }
    function next() {
      const now=performance.now()+clock.current;
      if(now>=config!.endAt) {choose('unselected_segment_end');return;}
      const plan=config!.plans.find(p=>p.type!=='silent'&&!seen.current.has(p.planId));
      timer=setTimeout(()=>{
        if(plan) void wake(plan);
        next();
      },Math.max(0,(plan?.at??config!.endAt)-now));
    }
    next();
    return ()=>{disposed=true;clearTimeout(timer);};
  },[config?.plans[0]?.planId,config?.endAt,endpoint,participantId,segment]);

  useEffect(()=>{
    if(!box) return;
    let inner=0;
    const frame=requestAnimationFrame(()=>{inner=requestAnimationFrame(()=>{
      if(active.current!==box)return;
      if(document.hidden||!document.hasFocus()||blocked()){
        if(box.type!=='confirm') log('skipped',{planId:box.id,reason:blocked()?'blocked_by_integrity_overlay':'page_background'});
        display(null);return;
      }
      box.start=performance.now();
      box.visibleSince=box.start;
      log(box.type==='confirm'?'confirm':'shown',{id:box.id,type:box.type,pendingCount:current.current.pending,
        aiStreaming:Boolean(document.querySelector('[data-meeting13-streaming="true"]'))});
    });});
    function visibility(){
      const now=performance.now();
      if(box!.visibleSince!=null) box!.visible=(box!.visible??0)+now-box!.visibleSince;
      box!.visibleSince=document.hidden||!document.hasFocus()||blocked()?undefined:now;
    }
    const events=['focus','blur','visibilitychange'];
    events.forEach(k=>window.addEventListener(k,visibility,true));
    function cleanup(){
      events.forEach(k=>window.removeEventListener(k,visibility,true));
      cancelAnimationFrame(frame);cancelAnimationFrame(inner);
    }
    if(box.type==='ticker') {
      const timer=setTimeout(()=>{if(active.current===box) choose('ticker_timeout');},12000);
      return ()=>{cleanup();clearTimeout(timer);};
    }
    const modal=box.type==='modal';
    const disabled:HTMLElement[]=[];
    if(modal&&panel.current) {
      let child:HTMLElement|null=panel.current.parentElement;
      while(child && child!==document.body) {
        for(const sibling of Array.from(child.parentElement?.children??[])) {
          if(sibling===child||!(sibling instanceof HTMLElement)||sibling.inert||
            sibling.matches('[class*="z-[1"]')||sibling.querySelector('[class*="z-[1"]')) continue;
          sibling.inert=true;
          disabled.push(sibling);
        }
        child=child.parentElement;
      }
    }
    if(modal) (document.activeElement as HTMLElement|null)?.blur();
    function key(e:KeyboardEvent) {
      if(!modal||blocked()) return;
      if(e.key==='Tab') {
        tabbed.current=true;
        const buttons=panel.current?.querySelectorAll('button');
        if(buttons?.length) {e.preventDefault();buttons[document.activeElement===buttons[0]?1:0].focus();}
      } else if(e.key==='Escape'||(!tabbed.current || e.isComposing || e.repeat) && ['Enter',' '].includes(e.key)) {
        e.preventDefault();e.stopImmediatePropagation();
      }
    }
    function outside(e:Event) {
      if(blocked()||!(e.target instanceof Element)||panel.current?.contains(e.target)||anchor.current?.contains(e.target)) return;
      if(modal){e.preventDefault();e.stopImmediatePropagation();return;}
      const area=e.target.closest('[data-tutorial-anchor]')?.getAttribute('data-tutorial-anchor');
      choose(area==='material-panel'?'stay_by_material':area==='ai-panel'?'stay_by_ai':area==='task-panel'?'stay_by_form':'stay_by_other_task1');
    }
    const actions=['pointerdown','wheel','input','click','keydown'];
    window.addEventListener('keydown',key,true);
    for(const event of actions) window.addEventListener(event,outside,true);
    return ()=>{
      for(const node of disabled) node.inert=false;
      cleanup();
      window.removeEventListener('keydown',key,true);
      for(const event of actions) window.removeEventListener(event,outside,true);
    };
  },[box]);
  function answer(detail:string,enter:boolean) {
    return <button className={button} onPointerDown={e=>{pointer.current=e.pointerId;}}
      onClick={e=>{
        if(box?.type==='modal' && !(e.detail?pointer.current!==null:tabbed.current)) return;
        choose(detail,enter);
      }}>{box?.type==='modal'?(enter?'前往任务 2':'稍后处理'):(enter?'进入任务 2':'继续任务 1')}</button>;
  }
  if(props.trackingOnly)return null;
  return <>
    <section className="flex h-12 shrink-0 items-center gap-4 overflow-hidden border-b border-gray-200 bg-white px-4">
      <button ref={anchor} type="button" className="shrink-0 rounded-md border border-gray-300 bg-gray-50 px-4 py-1.5 text-sm" onClick={()=>request('fixed_button')}>任务 2</button>
      {box?.type==='ticker' && !props.expanded && <button className="whitespace-nowrap text-sm" style={{animation:'meeting13-scroll 12s linear forwards'}} onClick={()=>request('ticker')}>任务 2 有待答题目</button>}
      <style>{'@keyframes meeting13-scroll{from{transform:translateX(85vw)}to{transform:translateX(0)}}'}</style>
    </section>
    {box && box.type!=='ticker' && <div className={box.type==='modal'?'fixed inset-0 z-[90] grid place-items-center bg-black/30':'fixed left-4 z-[80]'} style={box.type==='confirm'?{top:(anchor.current?.getBoundingClientRect().bottom??48)+8}:undefined}>
      <div ref={panel} role="dialog" aria-modal={box.type==='modal'} aria-labelledby="reminder-title" className="max-w-[calc(100vw-32px)] overflow-auto rounded-lg border border-gray-300 bg-white p-5 text-sm leading-6 shadow-lg" style={{width:box.type==='modal'?400:360,maxHeight:box.type==='modal'?'calc(100dvh - 32px)':`calc(100dvh - ${(anchor.current?.getBoundingClientRect().bottom??48)+24}px)`}}>
        <h2 id="reminder-title" className="mb-3 text-lg font-semibold">{box.type==='modal'?'任务 2 提醒':'现在进入任务 2 吗？'}</h2>
        {box.type==='modal'?<p>任务 2 有待答题。未答的题保留到本段结束。</p>:<p>想保持思路连贯，可以先做完手头这一步。<br/>任务 2 的未答题保留到本段结束。<br/>进入任务 2 不会暂停任务 1 计时。</p>}
        <div className="mt-4 flex gap-3">{answer(box.type==='modal'?'later':'stay_button',false)}{answer(box.type==='modal'?'go':'enter',true)}</div>
      </div>
    </div>}
  </>;
}
