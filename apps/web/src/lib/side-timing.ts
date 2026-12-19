import { participantFetch } from '@/lib/participant-fetch';
import { useLayoutEffect, useRef } from 'react';

type History = { firstViewedAt: string; viewCount: number; cumulativeViewDurationMs: number; storageUnavailable?: boolean };

export function useSideTiming(base: string, code: string, participant: string | undefined, plan: string | null) {
  const history = useRef(new Map<string, History>());
  const active = useRef<{ plan: string; finish: () => History & { lastViewedAt: string; reactionTimeMsV2: number } } | null>(null);

  useLayoutEffect(() => {
    if (!plan || !participant) return;
    const key = `side-v2:${code}:${participant}:${plan}`;
    function report(eventType: string, data: History & { lastViewedAt: string; visitDurationMs?: number }) {
      void participantFetch(`${base}/experiment/session/${code}/sidetask/${plan}/exposure`, {
        method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ participantId: participant, eventType, payload: { reactionTimeVersion: 'item_v2', ...data } }),
      }).catch(() => {});
    }
    const end = () => {
      if (!active.current) return;
      const { reactionTimeMsV2, ...snapshot } = active.current.finish();
      report('side_task_view_ended', { ...snapshot, visitDurationMs: reactionTimeMsV2 });
    };
    const sync = () => {
      if (document.visibilityState !== 'visible') return end();
      if (active.current) return;
      const start = performance.now();
      const lastViewedAt = new Date().toISOString();
      let prior = history.current.get(key);
      let storageUnavailable = false;
      try {
        prior ??= JSON.parse(sessionStorage.getItem(key) ?? 'null');
      } catch { storageUnavailable = true; }
      const visit = {
        storageUnavailable: storageUnavailable || !!prior?.storageUnavailable,
        firstViewedAt: prior?.firstViewedAt ?? lastViewedAt, lastViewedAt,
        viewCount: (prior?.viewCount ?? 0) + 1,
        cumulativeViewDurationMs: prior?.cumulativeViewDurationMs ?? 0,
      };
      active.current = { plan, finish() {
        const reactionTimeMsV2 = Math.round(performance.now() - start);
        const snapshot = { ...visit, cumulativeViewDurationMs: visit.cumulativeViewDurationMs + reactionTimeMsV2 };
        active.current = null;
        history.current.set(key, snapshot);
        try { sessionStorage.setItem(key, JSON.stringify(snapshot)); } catch { snapshot.storageUnavailable = true; }
        return { ...snapshot, reactionTimeMsV2 };
      } };
      report('side_task_opened', visit);
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('pagehide', end);
    window.addEventListener('pageshow', sync);
    return () => {
      document.removeEventListener('visibilitychange', sync);
      window.removeEventListener('pagehide', end);
      window.removeEventListener('pageshow', sync);
      end();
    };
  }, [base, code, participant, plan]);

  // The answer is authoritative even when its opening report arrives late or is lost.
  return (id: string) => ({
    reactionTimeVersion: 'item_v2', clientAnsweredAt: new Date().toISOString(),
    ...(active.current?.plan === id ? active.current.finish() : {}),
  });
}
