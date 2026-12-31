'use client';
import { participantFetch } from '@/lib/participant-fetch';
import { ReminderEntry } from './reminder-entry';

import { AiChatPanel } from '@/components/ai-chat-panel';
import { CaptureRegion, type CaptureRegionHandle } from '@/components/capture-region';
import { WorkbenchLayout } from '@/components/workbench-layout';
import { PracticePresenceControls } from './session-topbar';
import { useAnswerQueue, useSideVisit } from '@/lib/side-recording';
import { RuntimeState } from '@/lib/session-runtime';
import { recordTimestampEvent } from '@/lib/timestamp-events';
import { useSideTiming } from '@/lib/side-timing';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const serverBaseUrl = process.env.NEXT_PUBLIC_SERVER_BASE_URL ?? 'http://localhost:3001';

type QueueItem = RuntimeState['sideTaskQueue'][number];
type SideTaskConfig = RuntimeState['sideTaskConfig'];
const practiceDemoPlanId = 'practice_demo_sidetask';

type Props = {
  taskAssignmentId?: string;
  companyId?: string;
  sessionCode: string;
  participantId?: string;
  role: 'A' | 'B';
  meeting13?: boolean;
  aiLevel?: 'BASIC' | 'ADVANCED';
  aiEnabled?: boolean;
  sideTaskQueue: QueueItem[];
  sideTaskConfig: SideTaskConfig;
  phase?: 'practice' | 'formal';
  segmentIndex?: number;
  showPracticeDemoTask?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
};

export function SideTaskStrip({
  taskAssignmentId,
  companyId,
  sessionCode,
  participantId,
  role,
  meeting13,
  aiLevel = 'BASIC',
  aiEnabled = true,
  sideTaskQueue,
  sideTaskConfig,
  phase = 'formal',
  segmentIndex = 0,
  showPracticeDemoTask = false,
  onExpandedChange,
}: Props) {
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    onExpandedChange?.(expanded);
  }, [expanded, onExpandedChange]);
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null);
  const [confirmedAnswers, setConfirmedAnswers] = useState<Record<string, string>>({});
  const confirm = useCallback((id: string, answer: string, next?: string) => {
    setConfirmedAnswers(prev => ({ ...prev, [id]: answer }));
    if (next) setSelectedPlanId(current => current === id ? next : current);
  }, []);
  const saves = useAnswerQueue(serverBaseUrl, sessionCode, participantId, segmentIndex, confirm);
  const visitRef=useRef('');
  const close = useSideVisit(sessionCode, participantId, role, segmentIndex, expanded && phase === 'formal',
    { visitRef,taskAssignmentId, companyId, sideTaskPlanId: selectedPlanId ?? sideTaskQueue.find(i => !i.answered && !confirmedAnswers[i.planId])?.planId });
  const returnMain = useCallback((source: string) => {
    close.current(source);
    window.dispatchEvent(new CustomEvent('timestamp-anchor', { detail: { anchorType: 'side_return' } }));
    setExpanded(false);
    setSelectedPlanId(null);
  }, [close]);

  // Track known planIds for detecting new arrivals
  const knownPlanIdsRef = useRef<Set<string>>(new Set());

  // Ticker animation refs
  const tickerRef = useRef<HTMLButtonElement>(null);
  const rafRef = useRef<number>(0);
  const activeRef = useRef(false);
  const handledPulseIdsRef = useRef<Set<string>>(new Set());
  const captureRegionRef = useRef<CaptureRegionHandle>(null);

  // Detect new arrivals and report side_task_released
  const reportReleased = useCallback(
    async (planIds: string[]) => {
      if (!participantId || planIds.length === 0) return;
      for (const planId of planIds) {
        try {
          await participantFetch(`${serverBaseUrl}/experiment/session/${sessionCode}/sidetask/${planId}/exposure`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ participantId, eventType: 'side_task_released' }),
          });
        } catch {
          // ignore network errors for exposure reporting
        }
      }
    },
    [participantId, sessionCode],
  );

  // On queue change, detect new planIds
  useEffect(() => {
    const known = knownPlanIdsRef.current;
    const newPlanIds: string[] = [];
    for (const item of sideTaskQueue) {
      if (!known.has(item.planId)) {
        known.add(item.planId);
        newPlanIds.push(item.planId);
      }
    }
    if (newPlanIds.length > 0) {
      void reportReleased(newPlanIds);
    }
  }, [sideTaskQueue, reportReleased]);

  useEffect(() => {
    function handleReturnMain() {
      setExpanded(false);
    }

    window.addEventListener('practice-tutorial-return-main', handleReturnMain);
    return () => {
      window.removeEventListener('practice-tutorial-return-main', handleReturnMain);
    };
  }, []);

  useEffect(() => {
    if (!expanded) return;
    function handleEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.shiftKey) return;
      event.preventDefault();
      returnMain('escape');
    }

    window.addEventListener('keydown', handleEscape, true);
    return () => window.removeEventListener('keydown', handleEscape, true);
  }, [expanded, returnMain]);

  // SSE may arrive before or after the POST acknowledgement.
  const effectiveQueue = useMemo(() => {
    const merged = sideTaskQueue.map((item) => ({
        ...item,
        answered: item.answered || !!confirmedAnswers[item.planId],
        answer: item.answer ?? confirmedAnswers[item.planId] ?? null,
      }));
    if (showPracticeDemoTask && sideTaskQueue.length === 0) {
      merged.push({
        planId: practiceDemoPlanId,
        text: '教学演示题',
        question: '这是教学演示题。请选择任意一个选项，体验任务2作答流程。',
        optionA: '演示选项 A',
        optionB: '演示选项 B',
        directAiFlag: false,
        narrativeCategory: null,
        queueOrder: 1,
        batchNo: null,
        answered: Boolean(confirmedAnswers[practiceDemoPlanId]),
        answer: confirmedAnswers[practiceDemoPlanId] ?? null,
      });
    }
    return merged;
  }, [showPracticeDemoTask, sideTaskQueue, confirmedAnswers]);

  const reportNotified = useCallback(
    async (planIds: string[], pulse: NonNullable<SideTaskConfig['notificationPulse']>, displayed: boolean) => {
      if (!participantId || planIds.length === 0) return;
      for (const planId of planIds) {
        try {
          await participantFetch(`${serverBaseUrl}/experiment/session/${sessionCode}/sidetask/${planId}/exposure`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              participantId,
              eventType: 'side_task_notified',
              payload: {
                pulseId: pulse.id,
                reason: pulse.reason,
                newCount: pulse.newCount,
                windowStart: pulse.windowStart,
                windowEnd: pulse.windowEnd,
                displayed,
              },
            }),
          });
        } catch {
          // ignore network errors for exposure reporting
        }
      }
    },
    [participantId, sessionCode],
  );

  const pendingItems = useMemo(() => effectiveQueue.filter((i) => !i.answered), [effectiveQueue]);
  const answeredItems = useMemo(() => effectiveQueue.filter((i) => i.answered), [effectiveQueue]);
  const pendingCount = pendingItems.length;
  const realPendingCount = sideTaskQueue.filter((item) => !item.answered && !confirmedAnswers[item.planId]).length;

  useEffect(() => {
    if (pendingCount !== 0) return;
    activeRef.current = false;
    cancelAnimationFrame(rafRef.current);
    const el = tickerRef.current;
    if (!el) return;
    el.style.display = 'none';
    el.style.opacity = '0';
    el.style.left = '100%';
  }, [pendingCount]);

  const hideTicker = useCallback(() => {
    activeRef.current = false;
    cancelAnimationFrame(rafRef.current);
    const el = tickerRef.current;
    if (!el) return;
    el.style.display = 'none';
    el.style.opacity = '0';
    el.style.transform = 'translateY(-50%)';
    el.style.left = '100%';
  }, []);

  const playTickerOnce = useCallback(() => {
    const el = tickerRef.current;
    if (!el) return;

    cancelAnimationFrame(rafRef.current);
    activeRef.current = true;

    const SCROLL = Math.max(1, sideTaskConfig.scrollDurationSec) * 1000;
    const HOLD = Math.max(0, sideTaskConfig.holdSec) * 1000;
    const FADE = Math.max(0, sideTaskConfig.fadeSec) * 1000;
    const TOTAL = SCROLL + HOLD + FADE;

    el.style.display = '';
    el.style.position = 'absolute';
    el.style.top = '50%';
    el.style.transform = 'translateY(-50%)';
    el.style.whiteSpace = 'nowrap';
    el.style.left = '100%';
    el.style.opacity = '1';

    const t0 = performance.now();

    function tick(now: number) {
      if (!activeRef.current) return;
      const e = now - t0;

      if (e < SCROLL) {
        el!.style.left = `${100 - 200 * (e / SCROLL)}%`;
        el!.style.opacity = '1';
        rafRef.current = requestAnimationFrame(tick);
      } else if (e < SCROLL + HOLD) {
        el!.style.left = '-100%';
        el!.style.opacity = '1';
        rafRef.current = requestAnimationFrame(tick);
      } else if (e < TOTAL) {
        el!.style.left = '-100%';
        el!.style.opacity = String(1 - (e - SCROLL - HOLD) / Math.max(1, FADE));
        rafRef.current = requestAnimationFrame(tick);
      } else {
        hideTicker();
      }
    }

    rafRef.current = requestAnimationFrame(tick);
  }, [
    hideTicker,
    sideTaskConfig.fadeSec,
    sideTaskConfig.holdSec,
    sideTaskConfig.scrollDurationSec,
  ]);

  // Server notificationPulse is the visual reminder trigger:
  // continuous = one pulse when new items arrive; batch = one pulse at the configured batch window.
  useEffect(() => {
    const pulse = sideTaskConfig.notificationPulse;
    if (!pulse || handledPulseIdsRef.current.has(pulse.id)) return;
    handledPulseIdsRef.current.add(pulse.id);

    void reportNotified(pulse.planIds, pulse, !expanded && realPendingCount > 0);

    if (!expanded && realPendingCount > 0) {
      playTickerOnce();
    } else {
      hideTicker();
    }
  }, [expanded, hideTicker, playTickerOnce, realPendingCount, reportNotified, sideTaskConfig.notificationPulse]);

  useEffect(() => {
    if (!expanded && realPendingCount > 0) {
      return;
    }
    hideTicker();
  }, [expanded, hideTicker, realPendingCount]);

  // Auto-select first unanswered when opening
  useEffect(() => {
    if (expanded && !effectiveQueue.some(i => i.planId === selectedPlanId) && pendingItems.length > 0) {
      setSelectedPlanId(pendingItems[0].planId);
    }
  }, [expanded, selectedPlanId, pendingItems, effectiveQueue]);

  const selectedItem = effectiveQueue.find((i) => i.planId === selectedPlanId) ?? null;
  const [taskVisible, setTaskVisible] = useState(true);
  const finishAnswer = useSideTiming(serverBaseUrl, sessionCode, participantId,
    expanded && taskVisible && phase === 'formal' && selectedItem && !selectedItem.answered &&
    !saves.pending[selectedItem.planId] && selectedItem.planId !== practiceDemoPlanId ? selectedItem.planId : null);

  function answerSideTask(planId: string, answer: string) {
    const next = pendingItems[pendingItems.findIndex(i => i.planId === planId) + 1]?.planId;
    if (planId === practiceDemoPlanId) confirm(planId, answer, next);
    else if (!saves.submit(planId, answer, finishAnswer, next)) return;
    window.dispatchEvent(
      new CustomEvent('practice-tutorial-event', {
        detail: { type: 'sidetask_answer', planId, userInitiated: true },
      }),
    );

    if (planId === practiceDemoPlanId) {
      if (participantId) {
        void recordTimestampEvent({
          sessionCode,
          participantId,
          role,
          eventType: 'side_activity',
          phase,
          segmentIndex,
          payload: { activityKind: 'answer', source: 'practice_demo_sidetask', answer },
        });
      }
      return;
    }

    void recordTimestampEvent({
        taskAssignmentId, companyId,
        sessionCode,
        participantId,
        role,
        eventType: 'side_activity',
        sideTaskPlanId: planId,
        phase,
        segmentIndex,
        payload: { activityKind: 'answer', answer },
      });
  }

  function openPanel() {
    setExpanded(true);
    window.dispatchEvent(
      new CustomEvent('practice-tutorial-event', { detail: { type: 'sidetask_open', userInitiated: true } }),
    );
    // Report opened exposure
    if (participantId) {
      const firstPlanId = phase === 'formal' ? pendingItems[0]?.planId ?? null : null;
      void recordTimestampEvent({
        taskAssignmentId, companyId,
        sessionCode,
        participantId,
        role,
        eventType: 'side_activity',
        sideTaskPlanId: firstPlanId,
        phase,
        segmentIndex,
        payload: { activityKind: 'open' },
      });
    }
  }

  const tickerCount = sideTaskConfig.notificationPulse?.newCount ?? realPendingCount;
  const tickerMessage = sideTaskConfig.tickerMessage.replace('N', String(tickerCount));
  const formalAiEnabled = phase === 'formal' && aiEnabled;
  const saveStatus = saves.failed.length
    ? <button type="button" className="text-sm text-red-700 underline" onClick={saves.retry}>任务2 有 {saves.failed.length} 题未确认保存，点击重试</button>
    : Object.keys(saves.pending).length ? <span role="status" className="text-sm">任务2 答案保存中</span> : null;

  // Queue list sidebar
  const sidebar = (
    <div className="flex h-full flex-col text-sm">
      <div className="border-b border-[#e5e6eb] px-4 py-2 text-xs font-bold uppercase tracking-widest text-[#86909c]">
        任务2 ({realPendingCount})
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {pendingItems.map((item, index) => (
          <button
            key={item.planId}
            type="button"
            onClick={() => setSelectedPlanId(item.planId)}
            className={`block w-full border-b border-[#f0f1f2] px-4 py-3 text-left transition ${
              selectedPlanId === item.planId ? 'bg-blue-50 text-[#1e80ff]' : 'text-[#4e5969] hover:bg-gray-50'
            }`}
          >
            <div className="text-xs text-[#86909c]">#{item.queueOrder}</div>
            <div className="mt-0.5 line-clamp-2 font-medium">{item.text}</div>
          </button>
        ))}
        {pendingItems.length === 0 && (
            <div className="px-4 py-6 text-center text-xs text-[#c9cdd4]">暂无任务2题目</div>
        )}
      </div>

      {answeredItems.length > 0 && (
        <>
          <div className="border-t border-[#e5e6eb] px-4 py-2 text-xs font-bold uppercase tracking-widest text-[#86909c]">
            已处理 ({answeredItems.length})
          </div>
          <div className="max-h-48 overflow-y-auto">
            {answeredItems.map((item) => (
              <button
                key={item.planId}
                type="button"
                onClick={() => setSelectedPlanId(item.planId)}
                className={`block w-full border-b border-[#f0f1f2] px-4 py-2 text-left text-xs transition ${
                  selectedPlanId === item.planId ? 'bg-blue-50 text-[#1e80ff]' : 'text-[#c9cdd4] hover:bg-gray-50'
                }`}
              >
                <span className="line-clamp-1">#{item.queueOrder} {item.text}</span>
                <span className="ml-1 text-green-500">✓</span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );

  // Detail pane
  const taskPane = selectedItem ? (
    <div className="flex h-full min-h-0 flex-col p-5 text-sm text-[#4e5969]">
      <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto pr-1">
        <div className="mb-2 text-xs font-bold uppercase tracking-widest text-[#86909c]">
          任务2题目 #{selectedItem.queueOrder}
          {selectedItem.answered && <span className="ml-2 text-green-500">已作答</span>}
        </div>
        <div className="mb-4 leading-7">{selectedItem.text}</div>
        <div className="mb-5 text-base font-bold text-[#1d2129]">{selectedItem.question}</div>
        <div data-tutorial-anchor="sidetask-options" className="space-y-3">
          {[selectedItem.optionA, selectedItem.optionB].map((option, optionIndex) => {
            const selected = selectedItem.answer === option;
            return (
              <button
                key={option}
                type="button"
                data-tutorial-anchor={!selectedItem.answered && optionIndex === 0 ? 'sidetask-option' : undefined}
                onClick={() => !selectedItem.answered && answerSideTask(selectedItem.planId, option)}
                disabled={selectedItem.answered || !!saves.pending[selectedItem.planId]}
                className={`block w-full rounded-lg border px-4 py-3 text-left transition ${
                  selected
                    ? 'border-[#1e80ff] bg-blue-50 text-[#1e80ff]'
                    : selectedItem.answered
                      ? 'border-[#e5e6eb] bg-gray-50 text-[#c9cdd4] cursor-not-allowed'
                      : 'border-[#e5e6eb] bg-white hover:border-blue-200 hover:bg-blue-50/50'
                }`}
              >
                {option}
              </button>
            );
          })}
        </div>
      </div>

      <div className="mt-4 flex shrink-0 items-center justify-between border-t border-[#e5e6eb] pt-4">
        <div className="text-xs text-[#86909c]">
          待处理：{realPendingCount}
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => {
              const idx = effectiveQueue.findIndex((i) => i.planId === selectedPlanId);
              if (idx > 0) setSelectedPlanId(effectiveQueue[idx - 1].planId);
            }}
            disabled={!selectedPlanId || effectiveQueue.findIndex((i) => i.planId === selectedPlanId) <= 0}
            className="rounded-lg border border-[#e5e6eb] px-4 py-2 text-sm text-[#4e5969] hover:bg-gray-50 disabled:cursor-not-allowed disabled:text-[#c9cdd4]"
          >
            上一题
          </button>
          <button
            type="button"
            onClick={() => {
              const idx = effectiveQueue.findIndex((i) => i.planId === selectedPlanId);
              if (idx < effectiveQueue.length - 1) setSelectedPlanId(effectiveQueue[idx + 1].planId);
            }}
            disabled={!selectedPlanId || effectiveQueue.findIndex((i) => i.planId === selectedPlanId) >= effectiveQueue.length - 1}
            className="rounded-lg bg-[#1e80ff] px-4 py-2 text-sm font-medium text-white hover:bg-blue-600 disabled:cursor-not-allowed disabled:bg-blue-300"
          >
            下一题
          </button>
        </div>
      </div>
    </div>
  ) : (
    <div className="flex h-full items-center justify-center text-sm text-[#86909c]">暂无题目</div>
  );

  return (
    <>
      {meeting13 && phase==='formal' && participantId ? <ReminderEntry visitRef={visitRef} key={`${sessionCode}:${participantId}:${segmentIndex}`}
        config={sideTaskConfig.reminders} participantId={participantId} segment={segmentIndex} code={sessionCode}
        taskAssignmentId={taskAssignmentId} companyId={companyId}
        pending={realPendingCount} expanded={expanded} open={openPanel} /> :
      <section className="relative z-20 flex h-12 shrink-0 items-center overflow-hidden border-b border-blue-200 bg-blue-50/60 px-4">
        <button
          type="button"
          onClick={openPanel}
          data-tutorial-anchor="sidetask-toggle"
          className={meeting13?'mr-4 rounded-md border border-gray-300 bg-gray-50 px-4 py-1.5 text-sm text-gray-800':'mr-4 rounded-md bg-[#ef4444] px-4 py-1.5 text-sm font-bold text-white shadow-sm transition hover:bg-red-600'}
        >
          {meeting13?'任务 2':`${sideTaskConfig.pendingLabel} (${realPendingCount})`}
        </button>

        {!expanded && saveStatus}
        <div className="relative min-w-0 flex-1 overflow-hidden" style={{ minHeight: 32 }}>
          <button
            ref={tickerRef}
            type="button"
            onClick={openPanel}
            style={{ display: 'none' }}
            className="max-w-full rounded-full border border-blue-200 bg-white px-4 py-1.5 text-xs text-blue-800 shadow-sm"
          >
            【{tickerMessage}】
          </button>
        </div>
      </section>}

      {expanded ? (
        <div className="side-panel-backdrop fixed inset-0 z-50 bg-[#f0f2f5]">
          <div className="side-panel-shell flex h-full flex-col">
            <div className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#e5e6eb] bg-white px-5 py-2 shadow-sm">
              <div className="text-sm font-bold text-[#1d2129]">
                任务2处理区
              </div>
              {saveStatus}
              {phase === 'practice' && <PracticePresenceControls />}
              <button
                type="button"
                onClick={() => returnMain('return_button')}
                className="rounded-lg border border-[#e5e6eb] px-3 py-1 text-sm text-[#4e5969] hover:bg-gray-50"
              >
                返回主界面
              </button>
            </div>
            <CaptureRegion ref={captureRegionRef} className="min-h-0 flex-1 p-2">
              <WorkbenchLayout
                aiEnabled={formalAiEnabled}
                sidebar={sidebar}
                sidebarTitle="任务2队列"
                taskPane={taskPane}
                onTaskVisibleChange={setTaskVisible}
                aiPane={
                  participantId ? (
                    <AiChatPanel meeting13={meeting13}
                      sessionCode={sessionCode}
                      participantId={participantId}
                      role={role}
                      accent={role === 'A' ? 'blue' : 'purple'}
                      contextType="side"
                      taskAssignmentId={taskAssignmentId}
                      sideTaskPlanId={selectedPlanId ?? undefined}
                      phase={phase}
                      segmentIndex={segmentIndex}
                      aiLevel={aiLevel}
                      onScreenshot={phase === 'formal' && aiEnabled && aiLevel === 'ADVANCED' ? () => captureRegionRef.current?.startCapture() : undefined}
                    />
                  ) : (
                    <div className="p-4 text-sm text-[#86909c]">缺少参与者信息</div>
                  )
                }
                taskTitle="任务2作答"
                aiTitle="AI助手"
              />
            </CaptureRegion>
          </div>
        </div>
      ) : null}

      <style jsx>{`
        .side-panel-backdrop {
          animation: sidePanelFade 180ms ease-out both;
        }

        .side-panel-shell {
          animation: sidePanelEnter 260ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
          transform-origin: top center;
        }

        @keyframes sidePanelFade {
          from {
            opacity: 0;
          }
          to {
            opacity: 1;
          }
        }

        @keyframes sidePanelEnter {
          from {
            opacity: 0;
            transform: translateY(12px) scale(0.992);
          }
          to {
            opacity: 1;
            transform: translateY(0) scale(1);
          }
        }
      `}</style>
    </>
  );
}
