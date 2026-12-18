'use client';

import { useEffect, useState } from 'react';
import { adminFetch } from '@/lib/admin-auth';

const base = process.env.NEXT_PUBLIC_SERVER_BASE_URL ?? 'http://localhost:3001';
type Member = {
  role: string; link: string; step: string; last: number | null; waitingSince: number | null;
  disconnected: boolean; actionAt?: string; lastAction?: string;
};
type Row = {
  code: string; phase: string; complete: boolean; excluded: boolean; canStop: boolean; members: Member[]; issues: string[];
  history: {role?: string; kind: string; at: number; since?: number}[];
};
type Data = { now: number; rows: Row[] };
const clock = (time?: number | string | null) => time ? new Date(time).toLocaleTimeString('zh-CN', { hour12: false }) : '无记录';
const actions: Record<string, string> = {
  instruction_viewed: '查看指导语', practice_ready: '测试准备', practice_quiz_passed: '测试通过',
  practice_timer_started: '测试计时开始', practice_tutorial_completed: '教学完成',
  practice_a_task_auto_submitted: '测试计时结束', practice_b_task_auto_completed: '测试计时结束',
  formal_ready: '正式准备', pre_segment_instruction_completed: '段前确认', payment_phone_confirmed: '报酬确认',
  experiment_completed: '完成实验', post_survey_submitted: '提交末问卷', segment_survey_submitted: '提交段后问卷',
};
function duration(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function AdminMonitor() {
  const [all,setAll] = useState(false);
  const [issues,setIssues] = useState(false);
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
  const visible = issues ? alerts : rows;
  return <section className="border-b border-gray-200 bg-white p-5 text-sm text-gray-800">
    <div className="flex flex-wrap items-center gap-4">
      <h2 className="font-semibold">实验现场</h2>
      <span className="text-xs text-gray-500">更新于 {clock(data?.now)}</span>
      {stale && <strong role="alert" className="text-red-700">连接中断，数据可能已过期</strong>}
      <select className="ml-auto border px-2 py-1" aria-label="监控批次" value={all?'all':'current'} onChange={e=>{setAll(e.target.value==='all');setData(undefined);}}>
        <option value="current">当前批次及待配对</option><option value="all">全部批次</option>
      </select>
      <label><input type="checkbox" checked={issues} onChange={e=>setIssues(e.target.checked)}/> 只看异常</label>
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
          {row.members.map(m=><td key={m.role} className="p-2">{m.step}<br/><span className={m.disconnected?'text-red-700':'text-gray-600'}>{m.link}
            {m.disconnected && m.last && ` ${duration(data!.now-m.last)}`}{m.waitingSince && ` · 已等 ${duration(data!.now-m.waitingSince)}`}</span></td>)}
          <td className="p-2 text-red-800">{row.issues.join('，')}{row.canStop && <button disabled={busy||stale} className="block py-1 font-semibold underline" onClick={()=>void stop(row)}>终止本组实验</button>}</td>
        </tr>)}</tbody>
      </table>
      {!visible.length && <div className="p-3 text-gray-500">{!data?'等待更新':issues?'暂无异常':'暂无场次'}</div>}
    </div>
  </section>;
}
