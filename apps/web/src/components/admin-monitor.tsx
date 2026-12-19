'use client';

import { useEffect, useState } from 'react';
import { adminFetch } from '@/lib/admin-auth';
import { X } from 'lucide-react';

const base = process.env.NEXT_PUBLIC_SERVER_BASE_URL ?? 'http://localhost:3001';
type Member = {
  suffix?:string;
  role: string; link: string; step: string; last: number | null; waitingSince: number | null;
  disconnected: boolean; actionAt?: string; lastAction?: string;
};
type Row = {
  code: string; phase: string; complete: boolean; excluded: boolean; canStop: boolean; members: Member[]; issues: string[];
  history: {role?: string; kind: string; at: number; since?: number}[];
};
type Wait = { id:string;phone:string;state:string;round:number|null;enteredAt:string|null;last:string|null;endedAt:string|null };
type Data = { now: number; rows: Row[];queue:{round:number;now:number;entries:Wait[]} };
const states:Record<string,string>={online:'在线等待',paused:'暂时失联',confirm:'待确认继续',offline:'失联失效',unconfirmed:'未确认失效',
  admin:'管理员结束',admin_all:'批量结束',run_changed:'切换实验局',mode_changed:'切换模式',cancelled:'本人取消',legacy:'旧队列失效',round_closed:'本轮关闭',round_opened:'新一轮开放'};
type Detail = {
  panel?:string;
  phone:string;phase:string;step:string;link:string;last:number|string|null;active:boolean;activity:string|null;
  company?:string;completed:number;answered:number;questions:number;integrity?:string;issues:string[];
  access:{duplicateLoginBlockedCount:number|null;reloginCount:number|null;staleWriteRejectedCount:number|null};
  timeline:{kind:string;at:string}[];
};
const clock = (time?: number | string | null) => time ? new Date(time).toLocaleTimeString('zh-CN', { hour12: false }) : '无记录';
const actions: Record<string, string> = {
  a_form_saved:'保存A任务表',b_workspace_saved:'保存B任务表',b_feedback_saved:'保存B反馈',b_feedback_submitted:'提交B反馈',b_feedback_to_a:'向A反馈',
  participant_login:'登录',role_assigned:'分配角色',side_task_answered:'提交任务2答案',side_area_entered:'进入任务2',main_area_returned:'返回任务1',
  b_viewed_a_info:'查看A的任务结果',b_viewed_a_materials:'查看A的材料',b_handoff_rendered:'显示A的任务结果',a_task_submitted:'提交A任务表',
  b_task_completed:'完成B任务表',survey_opened:'打开问卷',survey_submit_attempt:'尝试提交问卷',ai_wait_started:'等待AI回复',ai_wait_ended:'AI等待结束',
  mainline_activity:'任务1操作',main_context_activity:'材料区操作',side_activity:'任务2操作',idle_prompt_shown:'无操作提醒',
  company_context_entered:'进入公司',company_context_exited:'离开公司',integrity_commitment_completed:'完成承诺确认',
  instruction_viewed: '查看指导语', practice_ready: '测试准备', practice_quiz_passed: '测试通过',
  practice_timer_started: '测试计时开始', practice_tutorial_completed: '教学完成',
  practice_a_task_auto_submitted: '测试计时结束', practice_b_task_auto_completed: '测试计时结束',
  formal_ready: '正式准备', pre_segment_instruction_completed: '段前确认', payment_phone_confirmed: '报酬确认',
  experiment_completed: '完成实验', post_survey_submitted: '提交末问卷', segment_survey_submitted: '提交段后问卷',
};
function MemberDetail({target,close}:{target:{code:string;role:string};close:()=>void}) {
  const [detail,setDetail]=useState<Detail>();
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    let gone=false;
    let timer:ReturnType<typeof setTimeout>;
    async function load(){
      try {
        const res=await adminFetch(`${base}/admin/monitor/${target.code}/person/${target.role}`,{cache:'no-store',signal:AbortSignal.timeout(8000)});
        if(!res.ok) throw Error();
        const data=await res.json();
        if(!gone){setDetail(data);setFailed(false);}
      } catch {if(!gone) setFailed(true);}
      if(!gone) timer=setTimeout(load,5000);
    }
    void load();
    return ()=>{gone=true;clearTimeout(timer);};
  },[target]);
  const d=detail;
  return <div className="fixed inset-0 z-[180] flex justify-end bg-black/25" onClick={close}>
    <aside role="dialog" aria-label="被试详情" className="h-full w-full max-w-md overflow-auto bg-white p-6 shadow-xl" onClick={e=>e.stopPropagation()}>
      <div className="flex items-center justify-between"><h3 className="font-semibold">被试详情 · {target.code} / {target.role}</h3>
        <button title="关闭详情" aria-label="关闭详情" onClick={close}><X size={20}/></button></div>
      {failed && <p role="alert" className="text-red-700">更新失败，数据可能已过期</p>}
      {d && <>
        <div className="mt-4 border-y py-3 leading-7">
          <p>{d.phone} · {d.phase}{d.step!==d.phase && ` · ${d.step}`}</p>
          <p>最近连接 {clock(d.last)} · {d.link} · {d.active?'30秒内有信号':'近期无信号'}</p>
          <p>最近有效操作 {clock(d.activity)}</p>
          {d.panel && <p>本段最近一次界面切换至 {d.panel}</p>}
          <p>当前公司 {d.company??'暂无'} · 正式累计完成 {d.completed} 家</p>
          <p>正式任务2已答 {d.answered} 题 · AI 提问 {d.questions} 次</p>
          <p>行为状态 {({ACTIVE:'正常',INACTIVITY:'无操作',OFFSCREEN:'离屏',DISCONNECT:'断联'} as Record<string,string>)[d.integrity??'']??d.integrity??'未监测'}</p>
          <p className="text-red-700">{d.issues.join('，')}</p>
          <p>拦截重复登录 {d.access.duplicateLoginBlockedCount??'未知'} · 重登 {d.access.reloginCount??'未知'} · 拒绝旧请求 {d.access.staleWriteRejectedCount??'未知'}</p>
        </div>
        <h4 className="my-3 font-semibold">最近行为记录</h4>
        {d.timeline.map((e,i)=><div key={i} className="flex gap-5 border-b py-2"><time className="tabular-nums text-gray-500">{clock(e.at)}</time>{actions[e.kind]??e.kind}</div>)}
      </>}
    </aside>
  </div>;
}
function duration(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function AdminMonitor() {
  const [target,setTarget]=useState<{code:string;role:string}>();
  const [all,setAll] = useState(false);
  const [issues,setIssues] = useState(false);
  const [query,setQuery] = useState('');
  const [data,setData] = useState<Data>();
  const [stale,setStale] = useState(false);
  const [version,refresh] = useState(0);
  const [busy,setBusy] = useState(false);
  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const res = await adminFetch(`${base}/admin/monitor?scope=${all ? 'all' : 'current'}`, { cache:'no-store', signal: AbortSignal.timeout(8000) });
        if (!res.ok) throw Error();
        const next = await res.json() as Data;
        if (!disposed) { setData(next); setStale(false); }
      } catch { if (!disposed) setStale(true); }
      if (!disposed) timer = setTimeout(load, 10000);
    }
    void load();
    return () => { disposed = true; clearTimeout(timer); };
  },[all,version]);
  async function stop(row: Row) {
    if (!confirm(`确认终止 ${row.code} 整组实验？\n${row.issues.join('，')}\n双方记录保留，整组排除，不能重新配对。`)) return;
    setBusy(true);
    try {
      const res = await adminFetch(`${base}/admin/monitor/${row.code}/terminate`, {
        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({confirmCode:row.code}),
      });
      if (!res.ok) throw Error();
    } catch { alert('未确认终止结果，可能已恢复连接或切换阶段。请核对最新状态。'); }
    finally { refresh(n=>n+1); setBusy(false); }
  }
  const rows = data?.rows ?? [];
  const alerts = rows.filter(r=>r.issues.length);
  const visible = (issues ? alerts : rows).filter(r=>r.code.includes(query.trim().toUpperCase()) ||
    r.members.some(m=>m.suffix?.endsWith(query.trim())));
  const entries=data?.queue?.entries??[];
  const waiting=entries.filter(e=>['online','paused','confirm'].includes(e.state));
  const history=entries.filter(e=>!waiting.includes(e));
  async function endWait(row?:Wait) {
    if(!data || !confirm(row?`确认结束 ${row.phone} 的等待？`:`确认结束当前队列中全部 ${waiting.length} 人的等待？已配对的实验不受影响。`)) return;
    setBusy(true);
    try {
      const res=await adminFetch(`${base}/admin/queue/end`,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({round:data.queue.round,ids:(row?[row]:waiting).map(e=>e.id),all:!row,confirmed:true})});
      if(!res.ok) throw Error();
    } catch {alert('队列可能已变化，请重新核实。');}
    finally {setBusy(false);refresh(n=>n+1);}
  }
  return <section className="border-b border-gray-200 bg-white p-5 text-sm text-gray-800">
    {target && <MemberDetail target={target} close={()=>setTarget(undefined)}/>}
    <div className="flex flex-wrap items-center gap-4">
      <h2 className="font-semibold">实验现场</h2>
      <span className="text-xs text-gray-500">更新于 {clock(data?.now)}</span>
      {stale && <strong role="alert" className="text-red-700">连接中断，数据可能已过期</strong>}
      <input type="search" className="rounded border px-2 py-1" placeholder="场次或手机号后四位" aria-label="查找已配对被试" value={query} onChange={e=>setQuery(e.target.value)}/>
      <select className="ml-auto border px-2 py-1" aria-label="监控批次" value={all?'all':'current'} onChange={e=>{setAll(e.target.value==='all');setData(undefined);}}>
        <option value="current">当前批次</option><option value="all">全部批次</option>
      </select>
      <label><input type="checkbox" checked={issues} onChange={e=>setIssues(e.target.checked)}/> 只看异常</label>
    </div>
    <div className="my-3 border-y py-3 text-xs">
      <div className="flex flex-wrap items-center gap-4"><strong>等待队列 · 第 {data?.queue?.round??'-'} 轮</strong>
        <span>可匹配 {waiting.filter(e=>e.state==='online').length} 人</span><span>暂时失联或待确认 {waiting.filter(e=>e.state!=='online').length} 人</span>
        <button className="ml-auto text-red-700 disabled:text-gray-400" disabled={busy||stale||!waiting.length} onClick={()=>void endWait()}>结束全部等待</button></div>
      {waiting.map(e=><div key={e.id} className="mt-2 flex flex-wrap gap-4 tabular-nums">
        <strong>{e.phone}</strong><span>{states[e.state]}</span><span>已等待 {duration(data!.queue.now-Date.parse(e.enteredAt!))}</span><span>最近连接 {clock(e.last)}</span>
        <button className="ml-auto text-red-700" disabled={busy||stale} onClick={()=>void endWait(e)}>结束等待</button></div>)}
      <details className="mt-2 max-h-40 overflow-auto leading-6"><summary className="cursor-pointer text-gray-600">未配对历史（全部轮次） {history.length}</summary>
        {history.map(e=><div key={e.id}>{e.phone} · 轮次 {e.round??'旧版'} · {states[e.state]??e.state} · {e.endedAt?new Date(e.endedAt).toLocaleString('zh-CN'):'正在归档'}</div>)}
      </details>
    </div>
    <div className="my-3 flex flex-wrap gap-5 tabular-nums">
      <span>场次 {rows.length}</span><span>工作中 {rows.filter(r=>r.phase.includes('正式工作')).length}</span>
      <span>等待队友 {rows.filter(r=>r.members.some(m=>m.waitingSince)).length}</span>
      <strong className={alerts.length?'text-red-700':''}>异常 {alerts.length}</strong>
      <span>断联 {rows.flatMap(r=>r.members).filter(m=>m.disconnected).length} 人</span>
      <span>双方完成 {rows.filter(r=>r.complete).length}</span><span>整组排除 {rows.filter(r=>r.excluded).length}</span>
    </div>
    <div className="max-h-[480px] overflow-auto">
      <table className="w-full min-w-[800px] text-left text-xs">
        <thead className="sticky top-0 bg-gray-100"><tr>{['场次 / 详情','当前阶段','角色 A','角色 B','异常与处置'].map(t=><th key={t} className="p-2">{t}</th>)}</tr></thead>
        <tbody>{visible.map(row=><tr key={row.code} className={`border-b border-gray-100 align-top ${row.issues.length?'bg-red-50':''}`}>
          <td className="p-2"><details>
            <summary className="cursor-pointer font-mono font-semibold text-blue-700">{row.code}</summary>
            {row.members.map(m=><div className="mt-2" key={m.role}>{m.role} 最近连接 {clock(m.last)}<br/>{m.lastAction ? actions[m.lastAction] : '进度'} {clock(m.actionAt)}</div>)}
            {row.history.map((h,i)=><div key={i}>{h.role} {h.since && `${clock(h.since)} 至 `}{clock(h.at)} {h.kind}</div>)}
          </details></td>
          <td className="p-2">{row.phase}{row.excluded && <div className="text-red-800">整组排除</div>}</td>
          {row.members.map(m=><td key={m.role} className="p-2">{m.step} <button className="text-blue-700" onClick={()=>setTarget({code:row.code,role:m.role})}>{m.role}详情</button>{m.suffix && ` · ${m.suffix}`}<br/><span className={m.disconnected?'text-red-700':'text-gray-600'}>{m.link}
            {m.disconnected && m.last && ` ${duration(data!.now-m.last)}`}{m.waitingSince && ` · 已等 ${duration(data!.now-m.waitingSince)}`}</span></td>)}
          <td className="p-2 text-red-800">{row.issues.join('，')}{row.canStop && <button disabled={busy||stale} className="block py-1 font-semibold underline" onClick={()=>void stop(row)}>终止本组实验</button>}</td>
        </tr>)}</tbody>
      </table>
      {!visible.length && <div className="p-3 text-gray-500">{!data?'等待更新':issues?'暂无异常':'暂无场次'}</div>}
    </div>
  </section>;
}
