'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { loginScope } from '@/lib/participant-fetch';

// Duplicating a browser tab also copies sessionStorage. Acquire the tab lock before mounting any sensors.
export function ParticipantLease({ children }: { children: React.ReactNode }) {
  const enabled =
    /^\/(waiting-room|workspace|instruction|practice|practice-quiz|break|ready|pre-segment-instruction)(\/|$)/.test(
      usePathname(),
    );
  const [state, setState] = useState<'pending' | 'active' | 'duplicate' | 'expired'>('pending');
  useEffect(() => {
    if (!enabled) {
      setState('pending');
      return;
    }
    if (!sessionStorage.exp_login_token) {
      setState('expired');
      return;
    }
    let disposed = false;
    let release: () => void = () => {};
    const expired = () => {
      setState('expired');
      release();
    };
    window.addEventListener('experiment-login-expired', expired);
    if (navigator.locks) {
      void navigator.locks
        .request(`experiment:${loginScope()}`, { ifAvailable: true }, async (lock) => {
          if (disposed) return;
          if (!lock) return setState('duplicate');
          setState('active');
          await new Promise<void>((resolve) => {
            release = resolve;
          });
        })
        .catch(() => {
          if (!disposed) setState('active');
        });
    } else setState('active');
    return () => {
      disposed = true;
      release();
      window.removeEventListener('experiment-login-expired', expired);
    };
  }, [enabled]);
  if (!enabled || state === 'active') return children;
  if (state === 'pending') return null;
  return (
    <main role="alert" className="grid min-h-screen place-content-center gap-4 text-center">
      <h1 className="text-xl font-bold">
        {state === 'duplicate' ? '实验已在其他标签页打开' : '本页面的登录已失效'}
      </h1>
      <p>{state === 'duplicate' ? '请返回原页面继续实验。' : '本页面已停止记录，请在当前有效的实验页面继续。'}</p>
      <a href="/login" className="text-blue-700">
        返回登录
      </a>
    </main>
  );
}
