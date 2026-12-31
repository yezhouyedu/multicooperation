'use client';
import { participantFetch } from '@/lib/participant-fetch';

import { AiChatPanel } from '@/components/ai-chat-panel';
import { BTaskEditor } from '@/components/b-task-editor';
import { CompanyMaterialPanel, type CompanyMaterialPanelHandle } from '@/components/company-material-panel';
import { PracticeTutorialOverlay } from '@/components/practice-tutorial-overlay';
import { ScopedZoomSurface } from '@/components/scoped-zoom-surface';
import { SessionTopbar } from '@/components/session-topbar';
import { SideTaskStrip } from '@/components/sidetask-strip';
import { WorkbenchLayout } from '@/components/workbench-layout';
import { OnlineIntegrityGuard, requestExperimentQuit } from '@/components/online-integrity-guard';
import { idempotencyHeaders } from '@/lib/idempotency';
import { useSessionRuntime, useTaskDraft, type CompanyData, type MaterialItem } from '@/lib/session-runtime';
import { useBAOriginalMaterialExposure } from '@/lib/use-b-a-material-exposure';
import { recordTimestampEvent } from '@/lib/timestamp-events';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';

const serverBaseUrl = process.env.NEXT_PUBLIC_SERVER_BASE_URL ?? 'http://localhost:3001';

type NormalizedADraft = {
  materialClues: {
    materialName: string;
    opportunityStatus: '' | 'HAS' | 'NONE';
    opportunityEvidence: string;
    riskStatus: '' | 'HAS' | 'NONE';
    riskEvidence: string;
  }[];
  noteTypes: string[];
  handoffMemo: string;
};

function normalizeADraft(payload: unknown): NormalizedADraft {
  const data = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
  const materialClues = Array.isArray(data.materialClues)
    ? data.materialClues.map((item) => {
        const row = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
        return {
          materialName: String(row.materialName ?? '未命名材料'),
          opportunityStatus: (row.opportunityStatus === 'HAS' || row.opportunityStatus === 'NONE' ? row.opportunityStatus : '') as '' | 'HAS' | 'NONE',
          opportunityEvidence: String(row.opportunityEvidence ?? ''),
          riskStatus: (row.riskStatus === 'HAS' || row.riskStatus === 'NONE' ? row.riskStatus : '') as '' | 'HAS' | 'NONE',
          riskEvidence: String(row.riskEvidence ?? ''),
        };
      })
    : [];

  return {
    materialClues: Array.from({ length: 6 }, (_, i) => {
      const materialName = String(i + 1);
      return materialClues.find(row => row.materialName === materialName) ?? {
        materialName, opportunityStatus: '', riskStatus: '', opportunityEvidence: '', riskEvidence: '',
      };
    }),
    noteTypes: Array.isArray(data.noteTypes) ? data.noteTypes.map(String) : [],
    handoffMemo: String(data.handoffMemo ?? ''),
  };
}

export default function WorkspaceBPage() {
  const [sideTaskExpanded, setSideTaskExpanded] = useState(false);
  const router = useRouter();
  const materialPanelRef = useRef<CompanyMaterialPanelHandle>(null);
  const {
    bootstrap,
    runtime,
    loading,
    countdownLabel,
    taskCountdown,
    taskCountdownLabel,
    refresh,
    lastEvent,
    connectionStatus,
    pendingDraftCount,
  } = useSessionRuntime();
  const currentTaskId = runtime?.currentTask?.id;
  const { draft: diligenceDraftPayload, loading: loadingShared, refresh: refreshDiligenceDraft } = useTaskDraft(
    bootstrap?.sessionCode,
    runtime?.phase === 'formal_work' && runtime.aInfoUnlocked && runtime.bHasViewedAInfo ? currentTaskId : undefined,
    'A',
    'main',
  );
  const { draft: taskDraft } = useTaskDraft(bootstrap?.sessionCode, currentTaskId, 'B', 'main');
  const [activeSidebarKey, setActiveSidebarKey] = useState<string | undefined>(undefined);

  const redirectPath =
    !loading && !bootstrap
      ? '/login'
      : !loading && runtime?.assignedRole === 'A'
        ? '/workspace/a'
        : !loading && runtime?.phase === 'practice_quiz'
          ? '/practice-quiz'
          : !loading && runtime?.phase === 'practice_ready'
            ? runtime.syncState?.selfReady
              ? '/ready?target=practice'
              : null
            : !loading && runtime?.phase === 'practice' && runtime.currentTask?.bCompletedAt
              ? '/ready?target=formal'
            : !loading && runtime?.phase === 'formal_ready'
              ? '/ready?target=formal'
              : !loading && runtime?.phase === 'pre_segment_instruction'
                ? '/pre-segment-instruction'
              : !loading && runtime?.phase === 'formal_break'
                ? '/break'
                : !loading && runtime?.phase === 'end'
                  ? '/workspace/end'
                  : null;

  useEffect(() => {
    if (redirectPath) router.replace(redirectPath);
  }, [redirectPath, router]);

  useEffect(() => {
    const materials = runtime?.currentTask?.company?.materials ?? [];
    const firstMaterialId = materials.find((item) => {
      const role = item.metadata?.participantRole;
      return role === undefined || role === null || role === 'shared' || role === 'B';
    })?.id;
    setActiveSidebarKey((current) => {
      if (!currentTaskId) return firstMaterialId;
      if (current && (current === 'diligence-info' || materials.some((item) => item.id === current))) return current;
      return firstMaterialId;
    });
  }, [currentTaskId, runtime?.currentTask?.company?.id, runtime?.currentTask?.company?.materials?.length]);

  async function openDiligenceInfo() {
    if (!bootstrap || !runtime?.currentTask || !runtime.aInfoUnlocked) return;
    const res = await participantFetch(`${serverBaseUrl}/experiment/session/${bootstrap.sessionCode}/tasks/${runtime.currentTask.id}/view-a-info`, {
      method: 'POST',
      headers: idempotencyHeaders(`view-a-info:${bootstrap.sessionCode}:${runtime.currentTask.id}`, { 'X-Participant-Id': bootstrap.participantId }),
    });
    if (!res.ok) return void refresh();
    setActiveSidebarKey('diligence-info');
    await refresh();
  }

  async function openAMaterials() {
    if (!bootstrap || !runtime?.currentTask || !runtime.aInfoUnlocked) return;
    await participantFetch(`${serverBaseUrl}/experiment/session/${bootstrap.sessionCode}/tasks/${runtime.currentTask.id}/view-a-materials`, {
      method: 'POST',
      headers: idempotencyHeaders(`view-a-materials:${bootstrap.sessionCode}:${runtime.currentTask.id}`, { 'X-Participant-Id': bootstrap.participantId }),
    });
    await refresh();
  }

  const company = runtime?.currentTask?.company;
  const diligenceDraft = useMemo(() => normalizeADraft(diligenceDraftPayload), [diligenceDraftPayload]);
  const sharedReady = !!currentTaskId && (diligenceDraftPayload as { sharedTaskId?: string } | null)?.sharedTaskId === currentTaskId;
  const renderedTask = useRef<string | null>(null);
  useEffect(() => {
    if (!bootstrap || !runtime?.aInfoUnlocked || !runtime.bHasViewedAInfo || activeSidebarKey !== 'diligence-info'
      || !sharedReady || !currentTaskId || renderedTask.current === currentTaskId || redirectPath) return;
    renderedTask.current = currentTaskId;
    const rows = diligenceDraft.materialClues;
    void recordTimestampEvent({
      sessionCode: bootstrap.sessionCode, participantId: bootstrap.participantId, role: 'B',
      eventType: 'b_handoff_rendered', phase: 'formal', segmentIndex: runtime.segmentIndex, taskAssignmentId: currentTaskId,
      payload: {
        version: 'six_rows_v2', rowCount: rows.length,
        missingCount: rows.reduce((n, r) => n + Number(!r.opportunityStatus) + Number(!r.riskStatus), 0),
        clientEventId: `handoff:${currentTaskId}:six_rows_v2`,
      },
    }).then(ok => { if (!ok && renderedTask.current === currentTaskId) renderedTask.current = null; });
  }, [activeSidebarKey, bootstrap, currentTaskId, diligenceDraft, redirectPath, runtime, sharedReady]);

  useEffect(() => {
    if (!runtime?.aInfoUnlocked || !currentTaskId) return;
    void refreshDiligenceDraft();
  }, [currentTaskId, refreshDiligenceDraft, runtime?.aInfoUnlocked]);

  useEffect(() => {
    if (!runtime?.aInfoUnlocked || !currentTaskId) return;
    if (lastEvent?.type !== 'a_task_auto_submitted' && lastEvent?.type !== 'a_task_submitted' && lastEvent?.type !== 'practice_a_task_auto_submitted') return;
    const payload = lastEvent.data && typeof lastEvent.data === 'object' ? (lastEvent.data as { taskId?: string }) : null;
    if (payload?.taskId && payload.taskId !== currentTaskId) return;
    void refreshDiligenceDraft();
  }, [currentTaskId, lastEvent, refreshDiligenceDraft, runtime?.aInfoUnlocked]);

  useEffect(() => {
    if (!bootstrap || !runtime?.aiUpgradeNotice || runtime.aiUpgradeNotice.type !== 'workspace') return;
    const key = `ai_upgrade_notice_seen:${bootstrap.sessionCode}:${runtime.segmentIndex}:${runtime.assignedRole}`;
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, '1');
    void participantFetch(`${serverBaseUrl}/experiment/session/${bootstrap.sessionCode}/progress`, {
      method: 'POST',
      headers: idempotencyHeaders(`progress:${bootstrap.sessionCode}:${runtime.assignedRole}:ai_upgrade_notice_seen:${runtime.segmentIndex}`, {
        'Content-Type': 'application/json',
      }),
      body: JSON.stringify({
        role: runtime.assignedRole,
        stage: 'ai_upgrade_notice_seen',
        payload: { segmentIndex: runtime.segmentIndex, message: runtime.aiUpgradeNotice.message },
      }),
    }).catch(() => {});
  }, [bootstrap, runtime]);

  const sharedAndBMaterials = useMemo(
    () =>
      (company?.materials ?? []).filter((item) => {
        const role = item.metadata?.participantRole;
        return role === undefined || role === null || role === 'shared' || role === 'B';
      }),
    [company?.materials],
  );
  const aMaterials = useMemo(
    () => (company?.materials ?? []).filter((item) => String(item.metadata?.participantRole ?? '').toUpperCase() === 'A'),
    [company?.materials],
  );
  const companyForBMaterials = useMemo<CompanyData | null>(
    () => (company ? { ...company, materials: sharedAndBMaterials } : null),
    [company, sharedAndBMaterials],
  );
  const lockedAMaterialIds = useMemo(
    () => (!runtime?.bHasViewedAMaterials ? aMaterials.map((item) => item.id) : []),
    [aMaterials, runtime?.bHasViewedAMaterials],
  );
  const aMaterialIds = useMemo(() => aMaterials.map((item) => item.id), [aMaterials]);
  useBAOriginalMaterialExposure({
    sessionCode: bootstrap?.sessionCode,
    participantId: bootstrap?.participantId,
    taskAssignmentId: runtime?.currentTask?.id,
    companyId: runtime?.currentTask?.company?.id,
    phase: runtime?.phase === 'practice' ? 'practice' : 'formal',
    segmentIndex: runtime?.segmentIndex,
    activeItemKey: activeSidebarKey,
    aMaterialIds,
    unlocked: Boolean(runtime?.bHasViewedAMaterials),
    enabled: runtime?.phase === 'formal_work',
  });
  const isPractice = runtime?.phase === 'practice';
  const bReviewGateMessage = isPractice ? '测试轮不显示本信息'
    : runtime?.bCanSubmit ? '可提交' : taskCountdown ? `${taskCountdownLabel}后可提交` : '暂不可提交，请稍后';
  const lockedResultMessage = isPractice ? '测试轮不显示本信息' : 'A的任务结果尚未同步，请稍后';

  const diligenceTabContent = !runtime?.aInfoUnlocked ? (
    <div className="flex min-h-[260px] flex-col items-center justify-center rounded-xl border border-dashed border-[#c9cdd4] bg-gray-50 p-6 text-center text-sm text-[#86909c]">
      <div>{lockedResultMessage}</div>
    </div>
  ) : !runtime.bHasViewedAInfo ? (
    <div className="flex min-h-[260px] flex-col items-center justify-center rounded-xl border border-[#bfd8ff] bg-[#f7fbff] p-6 text-center text-sm text-[#4e5969]">
      <div className="mb-2 text-base font-bold text-[#1d2129]">A的任务结果已同步</div>
      <div className="mb-5 max-w-md leading-7">你现在可以查看A提交的任务结果，并按需核对A的原始材料。</div>
      <button
        type="button"
        onClick={() => void openDiligenceInfo()}
        className="rounded-lg bg-[#1e80ff] px-5 py-2.5 text-sm font-bold text-white hover:bg-blue-600"
      >
        查看A的任务结果
      </button>
    </div>
  ) : !sharedReady ? (
    <div className="p-5 text-sm">{loadingShared ? '正在加载A的任务结果…' :
      <button type="button" onClick={() => void refreshDiligenceDraft()}>加载失败，点击重试</button>}</div>
  ) : (
    <div className="space-y-4 text-xs leading-6 text-[#4e5969]">
      <div className="rounded-lg border border-[#e5e6eb] bg-gray-50 p-3">
        A会摘录标有*号的指标和数值，在材料中该记号仅作为A需要摘录的位置的提示，不代表其他含义。
      </div>
      <div className="rounded-lg border border-[#e5e6eb] bg-gray-50 p-3">
        <div className="mb-2 font-medium text-[#1d2129]">材料线索</div>
          <div className="space-y-2">
            {diligenceDraft.materialClues.map((row) => (
              <div key={row.materialName} className="rounded-md bg-white px-3 py-2">
                <div className="font-medium text-[#1d2129]">{row.materialName}</div>
                <div>
                  机会：
                  {row.opportunityStatus === 'HAS'
                    ? row.opportunityEvidence || '已标记但未填写证据'
                    : row.opportunityStatus === 'NONE'
                      ? '未发现'
                      : '未填写'}
                </div>
                <div>
                  风险：
                  {row.riskStatus === 'HAS'
                    ? row.riskEvidence || '已标记但未填写证据'
                    : row.riskStatus === 'NONE'
                      ? '未发现'
                      : '未填写'}
                </div>
              </div>
            ))}
          </div>
      </div>
      <div className="rounded-lg border border-[#e5e6eb] bg-gray-50 p-3">
        <div className="mb-2 font-medium text-[#1d2129]">交接备注</div>
        {diligenceDraft.noteTypes.length > 0 && <div>备注类型：{diligenceDraft.noteTypes.join('、')}</div>}
        <div className="mt-1 whitespace-pre-wrap">{diligenceDraft.handoffMemo || '暂无交接备注'}</div>
      </div>
    </div>
  );

  if (redirectPath) return null;

  return (
    <main className="fixed inset-0 overflow-hidden bg-[#f0f2f5] text-sm text-[#1d2129]">
      <OnlineIntegrityGuard bootstrap={bootstrap} runtime={runtime} />
      <div className="flex h-full min-h-0 flex-col overflow-hidden">
        <SessionTopbar
          roleLabel="B"
          practiceControls={isPractice && !sideTaskExpanded}
          currentLabel={company?.name ?? '当前项目'}
          stageLabel={isPractice ? '测试轮剩余时间' : '当前阶段剩余时间'}
          countdownLabel={countdownLabel}
          connectionStatus={connectionStatus}
          pendingDraftCount={pendingDraftCount}
          onQuit={runtime?.phase === 'formal_work' && !sideTaskExpanded && !['SELF_DROPPED', 'STOP_AFTER_A_DROPOUT'].includes(runtime.onlineIntegrity.outcome) ? requestExperimentQuit : undefined}
        />
        {bootstrap && runtime ? (
          <SideTaskStrip meeting13={runtime.meeting13}
            onExpandedChange={setSideTaskExpanded}
            sessionCode={bootstrap.sessionCode}
            participantId={bootstrap.participantId}
            role="B"
            aiLevel={runtime.aiLevel}
            aiEnabled={runtime.aiEnabled}
            taskAssignmentId={runtime.currentTask?.id}
            companyId={runtime.currentTask?.company?.id}
            sideTaskQueue={runtime.sideTaskQueue}
            sideTaskConfig={runtime.sideTaskConfig}
            phase={runtime.phase === 'practice' ? 'practice' : 'formal'}
            segmentIndex={runtime.segmentIndex}
            showPracticeDemoTask={runtime.phase === 'practice' && !runtime.practiceTutorialState?.completed}
          />
        ) : null}
        <div className="min-h-0 flex-1 overflow-hidden p-2">
          {!company || !runtime?.currentTask ? (
            <div className="flex h-full flex-col items-center justify-center rounded-xl border border-[#e5e6eb] bg-white text-sm text-[#86909c] shadow-sm">
              <div className="mb-2 text-base font-bold text-[#1d2129]">当前没有待处理项目</div>
              <div>你仍然可以处理任务2。</div>
            </div>
          ) : (
            <WorkbenchLayout
              aiEnabled={runtime.aiEnabled && !isPractice}
              key={runtime.currentTask.id}
              sidebar={
                <CompanyMaterialPanel
                  ref={materialPanelRef}
                  company={companyForBMaterials ?? company}
                  appendMaterials={isPractice ? [] : aMaterials as MaterialItem[]}
                  lockedMaterialIds={lockedAMaterialIds}
                  lockedMaterialMessage={
                    runtime.aInfoUnlocked
                      ? '点击查看后，本公司的全部 A 原始材料都会解锁。'
                  : 'A的材料尚未解锁，请稍后'
                  }
                  onUnlockMaterialGroup={runtime.aInfoUnlocked ? () => void openAMaterials() : undefined}
                  activeItemKey={activeSidebarKey}
                  onActiveItemChange={setActiveSidebarKey}
                  prependItems={[
                    {
                      key: 'diligence-info',
                      label: 'A的任务结果',
                      content: diligenceTabContent,
                    },
                  ]}
                />
              }
              sidebarTitle="参考材料"
              onSidebarCapture={runtime.phase === 'formal_work' && runtime.aiEnabled && runtime.aiLevel === 'ADVANCED' ? () => materialPanelRef.current?.startCapture() : undefined}
              taskPane={
                <div className="flex h-full min-h-0 flex-col">
                  <div className="flex shrink-0 items-center justify-between gap-4 border-b border-[#e5e6eb] px-5 py-3 text-xs text-[#86909c]">
                    <div className="flex flex-col gap-1">
                      {runtime.aiUpgradeNotice?.type === 'workspace' ? (
                        <span className="rounded-md border border-blue-100 bg-blue-50 px-2 py-1 font-semibold text-[#1e80ff]">
                          {runtime.aiUpgradeNotice.message}
                        </span>
                      ) : null}
                      <span>{isPractice ? '测试轮到点自动提交' : bReviewGateMessage}</span>
                    </div>
                    {!isPractice ? <button
                      type="button"
                      onClick={() => router.push('/workspace/b-feedback')}
                      disabled={!runtime.bCanSubmit}
                      title={!runtime.bCanSubmit ? bReviewGateMessage : undefined}
                      className="shrink-0 rounded-md bg-[#28a745] px-4 py-2 text-sm font-bold text-white shadow-sm hover:bg-green-600 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      提交并填写反馈
                    </button> : null}
                  </div>
                  <ScopedZoomSurface className="no-scrollbar min-h-0 flex-1 overflow-y-auto" contentClassName="min-h-full">
                    {bootstrap ? (
                      <BTaskEditor variant={runtime.bForm13} access={runtime.aInfoUnlocked}
                        sessionCode={bootstrap.sessionCode}
                        participantId={bootstrap.participantId}
                        taskId={runtime.currentTask.id}
                        initialData={taskDraft}
                        company={company}
                        disabled={runtime.isFrozen}
                        phase={runtime.phase === 'practice' ? 'practice' : 'formal'}
                        segmentIndex={runtime.segmentIndex}
                      />
                    ) : null}
                  </ScopedZoomSurface>
                </div>
              }
              aiPane={
                bootstrap ? (
                  <ScopedZoomSurface className="h-full overflow-hidden" contentClassName="h-full">
                    <AiChatPanel meeting13={runtime.meeting13}
                      sessionCode={bootstrap.sessionCode}
                      participantId={bootstrap.participantId}
                      role="B"
                      accent="purple"
                      contextType="main"
                      companyId={company.id}
                      taskAssignmentId={runtime.currentTask?.id}
                      phase={runtime.phase === 'practice' ? 'practice' : 'formal'}
                      segmentIndex={runtime.segmentIndex}
                      aiLevel={runtime.aiLevel}
                      disabledReason={
                        connectionStatus === 'offline'
                          ? '网络异常，AI助手将在网络恢复后可用'
                          : runtime.phase === 'practice'
                            ? '测试轮仅用于熟悉任务流程，AI助手将在正式任务开始后启用'
                            : undefined
                      }
                      onScreenshot={runtime.phase === 'formal_work' && runtime.aiEnabled && runtime.aiLevel === 'ADVANCED' ? () => materialPanelRef.current?.startCapture() : undefined}
                    />
                  </ScopedZoomSurface>
                ) : (
                  <div />
                )
              }
              taskTitle="任务表"
              aiTitle="AI助手"
            />
          )}
        </div>
      </div>
      {bootstrap && runtime?.phase === 'practice' && !runtime.practiceTutorialState?.completed ? (
        <PracticeTutorialOverlay
          sessionCode={bootstrap.sessionCode}
          participantId={bootstrap.participantId}
          role="B"
          aiLevel={runtime.aiLevel}
          aiEnabled={false}
          completedSteps={runtime.practiceTutorialState?.completedSteps ?? []}
        />
      ) : null}
    </main>
  );
}
