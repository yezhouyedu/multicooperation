import { participantFetch } from '@/lib/participant-fetch';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { createClientEventId, recordTimestampEvent } from './timestamp-events';
import { createIdempotencyKey } from './idempotency';
import { loginScope } from './participant-fetch';

type Context = { visitRef?:{current:string};taskAssignmentId?: string; companyId?: string; sideTaskPlanId?: string | null };

export function useSideVisit(sessionCode: string, participantId: string | undefined, role: 'A' | 'B',
  segmentIndex: number, open: boolean, context: Context) {
  const latest = useRef(context);
  const close = useRef((_source: string) => {});
  useLayoutEffect(() => { latest.current = context; });
  useLayoutEffect(() => {
    if (!open || !participantId) return;
    let visitId = '';
    const emit = (eventType: string, source: string) => {
      const input = { sessionCode, participantId, role, segmentIndex, taskAssignmentId:latest.current.taskAssignmentId,companyId:latest.current.companyId,sideTaskPlanId:latest.current.sideTaskPlanId,
        phase: 'formal' as const, eventType, payload: { visitId, source, clientEventId: `${visitId}:${eventType}` } };
      void recordTimestampEvent(input).then(ok => { if (!ok) void recordTimestampEvent(input); });
    };
    const enter = () => {
      if (visitId) return;
      visitId = latest.current.visitRef?.current || createClientEventId('visit');
      if(latest.current.visitRef)latest.current.visitRef.current='';
      emit('side_area_entered', 'side_task_panel_open');
    };
    close.current = source => {
      if (!visitId) return;
      emit('main_area_returned', source);
      visitId = '';
    };
    const hide = () => close.current('pagehide');
    enter();
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', enter);
    return () => {
      close.current('unmount');
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', enter);
    };
  }, [sessionCode, participantId, role, segmentIndex, open]);
  return close;
}

type Pending = { key: string; body: string; next?: string };
type Queue = Record<string, Pending>;

// Persist the original click, never a newly measured reaction time on retry.
export function useAnswerQueue(base: string, code: string, participantId: string | undefined, segment: number,
  confirmed: (plan: string, answer: string, next?: string) => void) {
  const scope = `side-pending:${loginScope()}:${code}:${participantId}:${segment}`;
  const [pending, setPending] = useState<Queue>({});
  const [failed, setFailed] = useState<string[]>([]);
  const queue = useRef<Queue>({});
  const inflight = useRef(new Set<string>());
  const update = useCallback((value: Queue) => {
    queue.current = value;
    setPending(value);
    try {
      if (Object.keys(value).length) sessionStorage.setItem(scope, JSON.stringify(value));
      else sessionStorage.removeItem(scope);
    } catch { /* Memory retry remains available. */ }
  }, [scope]);
  const send = useCallback(async (plan: string) => {
    const entry = queue.current[plan];
    if (!entry || inflight.current.has(entry.key)) return;
    inflight.current.add(entry.key);
    setFailed(list => list.filter(id => id !== plan));
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        if (attempt) await new Promise(resolve => setTimeout(resolve, attempt * 750));
        if (queue.current[plan] !== entry) return;
        try {
          const response = await participantFetch(`${base}/experiment/session/${code}/sidetask/${plan}/answer`, {
            method: 'POST', keepalive: true, signal: AbortSignal.timeout(10000),
            headers: { 'Content-Type': 'application/json', 'Idempotency-Key': entry.key }, body: entry.body,
          });
          const result = response.ok && await response.json();
          if (queue.current[plan] !== entry) return;
          if (result?.ok && typeof result.answer === 'string') {
            const rest = { ...queue.current };
            delete rest[plan];
            update(rest);
            confirmed(plan, result.answer, entry.next);
            return;
          }
          if (response.status === 400 || response.status === 403) break;
        } catch { /* Lost acknowledgement: replay the identical request. */ }
      }
      if (queue.current[plan] === entry) setFailed(ids => [...ids, plan]);
    } finally { inflight.current.delete(entry.key); }
  }, [base, code, confirmed, update]);
  const retry = useCallback(() => { Object.keys(queue.current).forEach(id => void send(id)); }, [send]);
  useLayoutEffect(() => {
    let saved: Queue = {};
    try { saved = JSON.parse(sessionStorage.getItem(scope) ?? '{}') ?? {}; } catch { /* No snapshot. */ }
    queue.current = saved;
    setPending(saved);
    setFailed([]);
    retry();
    window.addEventListener('online', retry);
    return () => {
      queue.current = {};
      window.removeEventListener('online', retry);
    };
  }, [scope, retry]);
  function submit(plan: string, answer: string, finish: (id: string) => unknown, next?: string) {
    if (!participantId || queue.current[plan]) return false;
    update({ ...queue.current, [plan]: { key: createIdempotencyKey('side-task-answer'),
      body: JSON.stringify({ participantId, answer, timing: finish(plan) }), next } });
    void send(plan);
    return true;
  }
  return { pending, failed, retry, submit };
}
