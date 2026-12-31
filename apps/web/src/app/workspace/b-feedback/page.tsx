'use client';
import { participantFetch } from '@/lib/participant-fetch';

import { BFeedbackForm } from '@/components/b-feedback-form';
import { SessionTopbar } from '@/components/session-topbar';
import { OnlineIntegrityGuard } from '@/components/online-integrity-guard';
import { idempotencyHeaders } from '@/lib/idempotency';
import { useSessionRuntime, useTaskDraft } from '@/lib/session-runtime';
import { useRouter } from 'next/navigation';
import { useEffect,useRef } from 'react';
import { ReminderEntry } from '@/components/reminder-entry';

const serverBaseUrl = process.env.NEXT_PUBLIC_SERVER_BASE_URL ?? 'http://localhost:3001';

export default function WorkspaceBFeedbackPage() {
  const router = useRouter();
  const visitRef=useRef('');
  const { bootstrap, runtime, loading, connectionStatus, pendingDraftCount } = useSessionRuntime();
  const currentTaskId = runtime?.currentTask?.id;
  const { draft } = useTaskDraft(bootstrap?.sessionCode, runtime?.phase === 'formal_work' ? currentTaskId : undefined, 'B', 'feedback');

  useEffect(() => {
    if (!bootstrap || !currentTaskId || runtime?.phase !== 'formal_work' || runtime.currentTask?.bCompletedAt) return;
    sessionStorage.setItem(`b_feedback_resume:${bootstrap.sessionCode}`, currentTaskId);
  }, [bootstrap, currentTaskId, runtime?.currentTask?.bCompletedAt]);

  const redirectPath =
    !loading && !bootstrap
      ? '/login'
      : !loading && runtime?.assignedRole === 'A'
        ? '/workspace/a'
        : !loading && (runtime?.phase === 'practice' || runtime?.phase === 'formal_ready')
          ? runtime.phase === 'formal_ready' || runtime.currentTask?.bCompletedAt ? '/ready?target=formal' : '/workspace/b'
        : !loading && runtime?.phase === 'end'
          ? '/workspace/end'
          : !loading && runtime?.phase === 'pre_segment_instruction'
            ? '/pre-segment-instruction'
          : !loading && runtime?.phase === 'formal_break'
            ? '/break'
            : !loading && (!runtime?.currentTask || !runtime.bCanSubmit)
              ? '/workspace/b'
              : null;

  useEffect(() => {
    if (redirectPath) router.replace(redirectPath);
  }, [redirectPath, router]);

  if (redirectPath) return null;

  async function handleSubmitted() {
    if (!bootstrap || !runtime?.currentTask) return;
    const response = await participantFetch(`${serverBaseUrl}/experiment/session/${bootstrap.sessionCode}/tasks/${runtime.currentTask.id}/b-complete`, {
      method: 'POST',
      headers: idempotencyHeaders(`b-complete:${bootstrap.sessionCode}:${runtime.currentTask.id}`, { 'X-Participant-Id': bootstrap.participantId }),
    });
    if (!response.ok) throw new Error('提交未完成，请在工作段内重试');
    sessionStorage.removeItem(`b_feedback_resume:${bootstrap.sessionCode}`);
    router.push('/workspace/b');
  }

  return (
    <main className="h-screen w-screen overflow-hidden bg-[#f0f2f5] text-sm text-[#1d2129]">
      {bootstrap && runtime?.meeting13 && runtime.phase==='formal_work' && <ReminderEntry trackingOnly visitRef={visitRef}
        config={runtime.sideTaskConfig.reminders} participantId={bootstrap.participantId} code={bootstrap.sessionCode}
        segment={runtime.segmentIndex} taskAssignmentId={currentTaskId} companyId={runtime.currentTask?.company?.id}
        pending={runtime.sideTaskQueue.filter(p=>!p.answered).length} expanded={false} open={()=>{}} />}
      <OnlineIntegrityGuard bootstrap={bootstrap} runtime={runtime} />
      <div className="flex h-full flex-col">
        <SessionTopbar
          roleLabel="B"
          currentLabel={runtime?.currentTask?.company?.name ?? '当前项目'}
          stageLabel="当前阶段"
          countdownLabel="--:--"
          connectionStatus={connectionStatus}
          pendingDraftCount={pendingDraftCount}
        />
        <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto">
          {bootstrap && runtime?.currentTask?.company ? (
            <BFeedbackForm
              sessionCode={bootstrap.sessionCode}
              participantId={bootstrap.participantId}
              taskId={runtime.currentTask.id}
              companyId={runtime.currentTask.company.id}
              companyName={runtime.currentTask.company.name}
              companyNo={runtime.currentTask.sortOrder}
              initialData={draft}
              phase={runtime.phase === 'practice' ? 'practice' : 'formal'}
              segmentIndex={runtime.segmentIndex}
              onSubmitted={() => void handleSubmitted()}
            />
          ) : null}
        </div>
      </div>
    </main>
  );
}
