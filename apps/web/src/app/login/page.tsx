'use client';

import { requestExperimentFullscreen } from '@/components/experiment-fullscreen';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

const serverBaseUrl = process.env.NEXT_PUBLIC_SERVER_BASE_URL ?? 'http://localhost:3001';
type Identity = { ticket: string; fields: string[]; guidance: string };

export default function LoginPage() {
  const router = useRouter();
  const [phone, setPhone] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [values, setValues] = useState<string[]>([]);

  async function handleLogin() {
    if (loading) return;
    const trimmed = phone.trim();
    if (!trimmed) { setError('请输入手机号'); return; }
    setLoading(true);
    setError('');
    try {
      requestExperimentFullscreen();
      const res = await fetch(`${serverBaseUrl}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: trimmed, admissionVersion: 1, meeting13Client: true, identity: identity ? { ticket: identity.ticket, values } : undefined }),
        cache: 'no-store',
      });
      const data = await res.json();
      if (!res.ok) {
        setError(res.status < 500 && typeof data.message === 'string' ? data.message : '登录失败，请稍后重试');
        if (res.status === 400 || res.status === 403) { setIdentity(null); setValues([]); }
        return;
      }
      if (data.needsIdentity) {
        setIdentity(data.identity);
        setValues(data.identity.fields.map(() => ''));
        return;
      }
      setValues([]);
      sessionStorage.setItem('exp_login_token',data.token);
      sessionStorage.setItem('exp_login_version',String(data.version));
      sessionStorage.setItem('exp_admission_id',data.admissionId);
      sessionStorage.setItem('exp_prefer_fullscreen', '1');
      sessionStorage.setItem('exp_participant_id', data.participantId);
      if (data.role) {
        sessionStorage.setItem('exp_role', data.role);
      } else {
        sessionStorage.removeItem('exp_role');
      }
      sessionStorage.setItem('exp_session_code', data.sessionCode);
      router.push('/waiting-room');
    } catch {
      setError('网络错误，请检查连接');
    } finally {
      setLoading(false);
    }
  }

  if (identity) return (
    <main className="min-h-screen bg-[#f0f2f5] px-4 py-8 text-[#1d2129]">
      <form autoComplete="off" className="mx-auto max-w-3xl rounded-lg border border-[#eaecf0] bg-white p-6 shadow-sm sm:p-8"
        onSubmit={event => { event.preventDefault(); void handleLogin(); }}>
        <h1 className="mb-4 text-2xl font-semibold">身份信息补全</h1>
        <p className="mb-6 whitespace-pre-wrap break-words rounded-lg border border-blue-100 bg-blue-50/70 p-4 text-sm leading-7 text-[#165dba]">{identity.guidance}</p>
        {identity.fields.map((field, index) => <label key={field} className="mb-5 block break-words rounded-lg border border-[#eaecf0] p-5 font-semibold">
          Q{index + 1}. {field} <span className="text-red-600">*</span>
          <input required type="text" autoComplete="off" spellCheck={false} disabled={loading}
            className="mt-3 block w-full rounded-md border border-[#d8dde5] px-3 py-2 font-normal outline-blue-500"
            value={values[index]} onChange={e => setValues(values.map((v,i) => i === index ? e.target.value : v))} />
        </label>)}
        {error && <p role="alert" className="mb-3 text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-5 text-sm">
          <button type="button" disabled={loading} onClick={() => { setIdentity(null); setValues([]); setError(''); }}>返回登录</button>
          <button disabled={loading || values.some(v => !v.trim())} className="rounded-md bg-[#1e80ff] px-5 py-3 font-semibold text-white disabled:opacity-50">
            {loading ? '提交中...' : '提交并进入匹配'}
          </button>
        </div>
      </form>
    </main>
  );

  return (
    <>
      <main className="flex min-h-screen items-center justify-center bg-[#f0f2f5]">
        <div
          className="w-full max-w-sm rounded-2xl border border-[#eaecf0] bg-white p-8"
          style={{ boxShadow: 'var(--shadow-elevated)' }}
        >
          <div className="mb-8 text-center">
            <div className="mb-2 text-[15px] font-semibold tracking-wide text-[#1e80ff]">实验任务平台</div>
            <div className="text-sm text-[#86909c]">请使用实验账号登录<br />实验开始5分钟后不再接受登录</div>
          </div>

          <div className="space-y-4">
            <div>
              <label className="mb-1.5 block text-sm font-medium text-[#1d2129]">手机号</label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void handleLogin()}
                placeholder="请输入参与实验的手机号"
                className="w-full rounded-lg border border-[#eaecf0] bg-[#f5f7fa] px-3 py-2.5 text-sm text-[#1d2129] outline-none transition focus:border-[#1e80ff] focus:bg-white focus:ring-2 focus:ring-[#1e80ff]/20"
              />
            </div>

            {error ? <div className="text-xs text-red-500">{error}</div> : null}

            <button
              type="button"
              onClick={() => void handleLogin()}
              disabled={loading}
              className="w-full rounded-lg bg-[#1e80ff] py-2.5 text-sm font-semibold text-white hover:bg-[#1168e3] active:scale-[0.98] disabled:opacity-60"
            >
              {loading ? '登录中…' : '进入实验'}
            </button>
          </div>
        </div>
      </main>
      <footer className="beian-footer" aria-label="网站备案信息">
        <a href="https://beian.miit.gov.cn/" rel="noreferrer" target="_blank">
          <span>鲁ICP备2026032213号</span>
        </a>
        <a
          href="https://beian.mps.gov.cn/#/query/webSearch?code=37098202000886"
          rel="noreferrer"
          target="_blank"
        >
          <img src="/beian-police.png" alt="" aria-hidden="true" />
          <span>鲁公网安备37098202000886号</span>
        </a>
      </footer>
    </>
  );
}
