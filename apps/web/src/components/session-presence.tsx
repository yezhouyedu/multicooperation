'use client';
import { participantFetch } from '@/lib/participant-fetch';

import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { PracticePresenceContext } from './session-topbar';
import { readSessionBootstrap } from '@/lib/session-runtime';

type Report = {
  legacy?: boolean;
  enabled: boolean; pre: boolean; phase: string; peer: string; longWait: boolean; recovering: boolean;
  waitingSince: number | null; now: number; stopped: boolean; quit: 'self' | 'peer' | null;
};

const base = process.env.NEXT_PUBLIC_SERVER_BASE_URL ?? 'http://localhost:3001';
async function send(quit: boolean) {
  const session = readSessionBootstrap();
  if (!session) return null;
  const response = await participantFetch(`${base}/experiment/session/${session.sessionCode}/${quit ? 'pre-formal-quit' : 'presence'}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ participantId: session.participantId, confirmed: quit }), signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error();
  return await response.json() as Report;
}

export function SessionPresence({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const [state, setState] = useState<{ path: string; report: Report }>();
  const [failure, setFailure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const sequence = useRef(0);
  const result = state?.path === path ? state.report : null;
  const bar = useRef<HTMLDivElement>(null);
  const workspace = path === '/workspace/a' || path === '/workspace/b';
  const visible = !workspace && !!(result?.enabled && !result.quit && !result.stopped && (result.pre || result.phase === 'PRE_SEGMENT_INSTRUCTION'));
  useEffect(() => {
    if (!visible || !bar.current) return;
    const observer = new ResizeObserver(([entry]) => {
      document.body.style.setProperty('--presence-height', `${entry.target.clientHeight + 1}px`);
    });
    observer.observe(bar.current);
    return () => { observer.disconnect(); document.body.style.removeProperty('--presence-height'); };
  }, [visible]);
  useEffect(() => {
    if (!/^\/(workspace|break|instruction|practice|practice-quiz|ready|pre-segment-instruction)(\/|$)/.test(path)) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      const version = ++sequence.current;
      try {
        const report = await send(false);
        if (disposed || !report) return;
        if (version === sequence.current) {
          setFailure(false);
          setState({ path, report });
        }
        // A pre-formal quit is held until the administrator confirms termination.
        if ((!report.enabled && !report.legacy) || report.stopped) return;
      } catch {
        if (!disposed && version === sequence.current) setFailure(true);
      }
      if (!disposed) timer = setTimeout(poll, 10000);
    };
    void poll();
    return () => { disposed = true; clearTimeout(timer); };
  }, [path]);
  useEffect(() => {
    if (!result?.waitingSince) return;
    const since = performance.now() - (result.now - result.waitingSince);
    const tick = () => setElapsed(Math.max(0, Math.floor((performance.now() - since) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [result]);
  async function quit() {
    if (!window.confirm('确认退出本次实验？退出后不能继续或重新配对，并会通知队友和实验负责人。')) return;
    setBusy(true);
    try {
      const report = await send(true);
      ++sequence.current;
      if (report) setState({ path, report });
    } catch {
      window.alert('尚未确认退出结果，请检查网络和当前阶段，或联系实验负责人。');
    } finally { setBusy(false); }
  }
  if (result?.quit || result?.stopped) return (
    <main role="alert" className="grid min-h-screen place-content-center bg-gray-50 px-6 text-center text-gray-800">
      <h1 className="mb-4 text-xl font-semibold">{result.stopped ? '本组实验已终止' : result.quit === 'self' ? '你已退出本次实验' : '队友已确认退出'}</h1>
      <p>{result.stopped || result.quit === 'self' ? '本次记录已保留，无需继续操作。' : '本组已暂停，请联系实验负责人，无需继续等待队友。'}</p>
    </main>
  );
  const message = failure ? '暂时无法连接平台，正在重试。'
    : result?.recovering && result.peer?.endsWith('断联') ? '平台正在恢复连接，请稍候。' : result?.peer === '长时间断联'
    ? '长时间未收到队友连接信号，请联系实验负责人。' : result?.peer === '暂时断联'
    ? '队友暂时断联，正在等待重新连接。' : result?.longWait
    ? '等待时间较长，请联系实验负责人。' : result?.waitingSince ? `队友${result.peer}` : '';
  // Both workspaces and the full-screen task 2 panel have their own header.
  const controls = workspace && result?.enabled && result.pre ? { message, busy, quit } : null;
  return <PracticePresenceContext.Provider value={controls}>
    {visible && result && <div ref={bar} className="sticky top-0 z-[140] flex min-h-9 shrink-0 items-center justify-end gap-3 border-b border-gray-200 bg-white px-4 py-1 text-sm text-gray-700" data-presence="">
      {result.waitingSince && <span className="shrink-0 tabular-nums">已等待 {Math.floor(elapsed/60)}:{String(elapsed%60).padStart(2,'0')}</span>}
      <span role="status" className={failure || result.longWait || result.peer?.endsWith('断联') ? 'text-amber-800' : ''}>{message}</span>
      {result.pre && <button disabled={busy} onClick={() => void quit()} className="shrink-0 text-red-700 hover:underline">退出实验</button>}
    </div>}
    {children}
  </PracticePresenceContext.Provider>;
}
