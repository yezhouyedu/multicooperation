'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { participantFetch } from '@/lib/participant-fetch';

const base = process.env.NEXT_PUBLIC_SERVER_BASE_URL ?? 'http://localhost:3001';
const reasons: Record<string, string> = {
  cancelled: '你已取消本次等待。',
  offline: '连接中断超过一分钟，本次等待已结束。',
  unconfirmed: '未在一分钟内确认继续等待，本次等待已结束。',
  admin: '研究人员已结束本次等待。',
  admin_all: '研究人员已结束本轮等待。',
};

export default function WaitingRoomPage() {
  const router = useRouter();
  const action = useRef((_action: string) => {});
  const [report, setReport] = useState<{
    state: string;
    now: number;
    enteredAt: number;
    confirmAt: number;
    received: number;
  }>();
  const [tick, setTick] = useState(0);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let disposed = false,
      running = false,
      finished = false;
    let timer: ReturnType<typeof setTimeout>;
    const id = sessionStorage.exp_admission_id;
    if (!id) {
      router.replace('/login');
      return;
    }
    async function pulse(kind = 'pulse') {
      if (disposed || running || finished) return;
      clearTimeout(timer);
      running = true;
      setBusy(true);
      try {
        const res = await participantFetch(`${base}/auth/queue`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id, action: kind }),
          signal: AbortSignal.timeout(9000),
        });
        if (!res.ok) throw Error();
        const result = await res.json();
        if (disposed) return;
        if (['matched', 'legacy_matched'].includes(result.state)) {
          const code = result.sessionCode;
          sessionStorage.setItem('exp_session_code', code);
          const runtime = await fetch(
            `${base}/experiment/session/${code}/runtime?participantId=${sessionStorage.exp_participant_id}`,
            { cache: 'no-store', signal: AbortSignal.timeout(9000) },
          );
          if (!runtime.ok) throw Error();
          const { assignedRole } = await runtime.json();
          if (disposed) return;
          if (!assignedRole) throw Error();
          sessionStorage.setItem('exp_role', assignedRole);
          finished = true;
          router.replace('/instruction');
          return;
        }
        finished = !['online', 'confirm'].includes(result.state);
        setFailed(false);
        setReport({ ...result, received: Date.now() });
      } catch {
        if (!disposed) setFailed(true);
      } finally {
        running = false;
        if (!disposed) {
          setBusy(false);
          if (!finished) timer = setTimeout(() => void pulse(), 5000);
        }
      }
    }
    action.current = (kind) => void pulse(kind);
    const recover = () => void pulse();
    window.addEventListener('online', recover);
    const clock = setInterval(() => setTick(Date.now()), 1000);
    void pulse();
    return () => {
      disposed = true;
      clearTimeout(timer);
      clearInterval(clock);
      window.removeEventListener('online', recover);
    };
  }, [router]);
  const ended = report && !['online', 'confirm'].includes(report.state);
  const now = report ? report.now + Math.max(0, tick - report.received) : 0;
  const seconds = report ? Math.floor((now - report.enteredAt) / 1000) : 0;
  const confirm = report && now >= report.confirmAt;
  return (
    <main className="grid min-h-screen place-items-center bg-gray-100 p-5 text-center text-gray-900">
      <section className="w-full max-w-md rounded-lg border bg-white p-8 shadow-sm">
        <h1 className="mb-4 text-xl font-bold">{ended ? '本次等待已结束' : '正在为您匹配队友'}</h1>
        {ended ? (
          <>
            <p role="status">{reasons[report.state] ?? '本轮配对已结束，请联系研究人员。'}</p>
            <a href="/login" className="mt-5 inline-block text-blue-700">
              返回登录
            </a>
          </>
        ) : (
          <>
            <p className="text-2xl tabular-nums">
              已等待 {String(Math.floor(seconds / 60)).padStart(2, '0')}:{String(seconds % 60).padStart(2, '0')}
            </p>
        <p className="my-5 text-balance text-sm text-gray-700" role="status">
              {failed
                ? '暂时无法连接，正在重新核对等待状态。'
                : confirm
                  ? `等待时间较长，请联系实验负责人。请在 ${Math.max(0, Math.ceil((report.confirmAt + 60000 - now) / 1000))} 秒内确认继续等待。`
                  : '请保持页面开启，配对成功后将自动进入实验。'}
            </p>
            {confirm && (
              <button
                disabled={busy}
                className="mr-4 rounded bg-blue-600 px-4 py-2 text-white"
                onClick={() => action.current('confirm')}
              >
                继续等待
              </button>
            )}
            <button
              disabled={busy || !report}
              className="rounded border px-4 py-2 disabled:opacity-50"
              onClick={() => {
                if (window.confirm('确认取消本次等待？未配对时可重新登录排队。')) action.current('cancel');
              }}
            >
              取消等待
            </button>
          </>
        )}
      </section>
    </main>
  );
}
