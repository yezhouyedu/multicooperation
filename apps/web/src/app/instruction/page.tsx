'use client';
import { participantFetch } from '@/lib/participant-fetch';

import { useSessionRuntime } from '@/lib/session-runtime';
import { meeting13 } from '@/content/meeting-13';
import { guide } from '@/content/meeting-1213';
import { idempotencyHeaders } from '@/lib/idempotency';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

const serverBaseUrl = process.env.NEXT_PUBLIC_SERVER_BASE_URL ?? 'http://localhost:3001';

// ========== UI 组件 ==========

/** 带序号的 section 标题 */
function SectionHeader({ num, title }: { num: string; title: string }) {
  return (
    <div className="mb-5 flex items-baseline gap-3">
      <span className="inline-flex h-7 min-w-[28px] items-center justify-center rounded-md bg-[#1e80ff] px-1.5 text-[13px] font-bold text-white">
        {num}
      </span>
      <h2 className="text-[16px] font-semibold text-[#1d2129]">{title}</h2>
    </div>
  );
}

function Paragraphs({ lines, headings = [] }: { lines: string[]; headings?: number[] }) {
  return <div className="space-y-3 text-sm leading-7 text-[#4e5969]">{lines.map((line, i) =>
    headings.includes(i) ? <h3 key={line} className="pt-2 font-semibold text-[#1d2129]">{line}</h3> : <p key={line}>{line}</p>
  )}</div>;
}

function TaskOneContent() {
  return <div className="space-y-4">
    <Paragraphs lines={guide.taskOne} headings={[1]} />
    <Paragraphs lines={guide.risks} headings={[0, 4]} />
    <table className="w-full table-fixed border-collapse text-left text-sm leading-6 text-[#4e5969]">
      <thead className="bg-[#f4f9ff]"><tr>{guide.columns.map((title, i) =>
        <th key={title} className={`border p-2 ${!i ? 'w-14' : ''}`}>{title}</th>)}</tr></thead>
      <tbody>{guide.grades.map(([grade, ...examples]) => <tr key={grade}>
        <th className="border p-2 text-center">{grade}</th>
        {[0, 2].map(k => <td key={k} className="border p-3 align-top">
          <Paragraphs lines={examples.slice(k, k + 2)} />
        </td>)}
      </tr>)}</tbody>
    </table>
    <Paragraphs lines={guide.decision} headings={[1, 3]} />
  </div>;
}

export default function InstructionPage() {
  const router = useRouter();
  const { runtime, loading } = useSessionRuntime();
  const intro = runtime?.meeting13 ? meeting13[runtime.assignedRole==='A'?'42E':'42F'] : null;
  const [role, setRole] = useState<'A' | 'B' | null>(null);
  const [sessionCode, setSessionCode] = useState<string | null>(null);
  const [participantId, setParticipantId] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    const nextRole = sessionStorage.getItem('exp_role') as 'A' | 'B' | null;
    const nextCode = sessionStorage.getItem('exp_session_code');
    const nextParticipantId = sessionStorage.getItem('exp_participant_id');
    if (!nextRole || !nextCode || !nextParticipantId) {
      router.replace('/login');
      return;
    }

    setRole(nextRole);
    setSessionCode(nextCode);
    setParticipantId(nextParticipantId);

    void participantFetch(`${serverBaseUrl}/experiment/session/${nextCode}/progress`, {
      method: 'POST',
      headers: idempotencyHeaders(`progress:${nextCode}:${nextRole}:instruction_viewed`, {
        'Content-Type': 'application/json',
      }),
      body: JSON.stringify({ role: nextRole, stage: 'instruction_viewed', payload: {} }),
    }).catch(() => {});
  }, [router]);

  useEffect(() => {
    if (loading || !runtime) return;
    if (runtime.phase === 'practice_quiz') {
      router.replace('/practice-quiz');
      return;
    }
    if (runtime.phase === 'practice_ready' && runtime.syncState?.selfReady) {
      router.replace('/ready?target=practice');
      return;
    }
    if (runtime.phase === 'practice') {
      router.replace('/practice');
      return;
    }
    if (runtime.phase === 'formal_ready') {
      router.replace('/ready?target=formal');
      return;
    }
    if (runtime.phase === 'formal_work') {
      router.replace(runtime.assignedRole === 'B' ? '/workspace/b' : '/workspace/a');
      return;
    }
    if (runtime.phase === 'pre_segment_instruction') {
      router.replace('/pre-segment-instruction');
      return;
    }
    if (runtime.phase === 'formal_break') {
      router.replace('/break');
      return;
    }
    if (runtime.phase === 'end') {
      router.replace('/workspace/end');
    }
  }, [loading, router, runtime]);

  async function handleStart() {
    if (!participantId || !sessionCode) return;
    setStarting(true);
    router.push('/instruction/task-preview');
  }

  if (loading || !runtime) return <main aria-busy="true" className="min-h-screen bg-[#f0f2f5]" />;

  return (
    <main className="flex min-h-screen flex-col bg-[#f0f2f5]">
      {/* 顶栏 */}
      <nav
        className="flex h-[52px] shrink-0 items-center border-b border-[#eaecf0] bg-white px-5"
        style={{ boxShadow: 'var(--shadow-topbar)' }}
      >
        <div className="text-[15px] font-semibold tracking-wide text-[#1e80ff]">实验任务平台</div>
      </nav>

      {/* 主体 */}
      <div className="flex flex-1 items-start justify-center px-4 py-8">
        <div className="w-full max-w-4xl">
          <div
            className="overflow-hidden rounded-2xl border border-[#eaecf0] bg-white"
            style={{ boxShadow: 'var(--shadow-elevated)' }}
          >
            {/* 头部 */}
            <header className="border-b border-[#eaecf0] px-5 py-7 sm:px-10 sm:py-8">
              <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-end">
                <div>
                  <h1 className="text-[22px] font-semibold text-[#1d2129]">开始前，请先阅读以下提示</h1>
                  <p className="mt-2 text-[14px] leading-6 text-[#86909c]">
                    {intro?.[1] ?? '下面内容会帮助你了解实验流程、计分方式和当前任务。阅读完成后进入任务表阅读页。'}
                  </p>
                </div>
                {role ? (
                  <div className="shrink-0 rounded-lg bg-[#f0f7ff] px-4 py-2 text-[13px] font-medium text-[#1e80ff]">
                    当前角色：{role === 'A' ? '角色A' : '角色B'}
                  </div>
                ) : null}
              </div>
            </header>

            {/* 内容 */}
            <div className="px-5 pb-2 sm:px-10">
              {intro ? <div className='space-y-3 py-7 text-sm leading-7 text-[#4e5969]'>
                {intro.slice(3,73).map((line,j)=>{
                  const i=j+3;
                  if(i===24) return <table key={i} className='w-full table-fixed border-collapse text-left'><thead><tr>{intro.slice(24,27).map(h=><th key={h} className='border bg-[#f4f9ff] p-2'>{h}</th>)}</tr></thead><tbody>{[27,32].map(k=><tr key={k}><th className='w-16 border p-2'>{intro[k]}</th>{[1,3].map(n=><td key={n} className='border p-2 align-top'>{intro[k+n]}<br/>{intro[k+n+1]}</td>)}</tr>)}</tbody></table>;
                  if((i>24 && i<37) || !line) return null;
                  return <p key={i} className={[3,9,12,15,39,46,51,56,61,69].includes(i)?'font-semibold text-[#165dba]':'whitespace-pre-wrap'}>{line}</p>;
                })}
              </div> : <>
              {/* 一、通用指导语 */}
              <section className="py-7">
                <SectionHeader num="一" title="通用指导语" />
                <Paragraphs lines={[guide.overview]} />
                <ol className="mt-4 grid grid-cols-2 gap-2 text-center text-sm text-[#165dba] sm:grid-cols-4">
                  {guide.flow.map(line => <li key={line} className="rounded bg-[#f0f7ff] px-2 py-3">{line}</li>)}
                </ol>
              </section>

              {/* 二、任务1 */}
              <section className="border-t border-[#f0f2f5] py-7">
                <SectionHeader num="二" title="公司信息处理" />
                <TaskOneContent />
              </section>

              {/* 三、任务2与报酬 */}
              <section className="border-t border-[#f0f2f5] py-7">
                <SectionHeader num="三" title="任务 2 与报酬" />
                <Paragraphs lines={guide.taskTwo} headings={[1]} />
                <dl className="my-4 grid grid-cols-3 gap-2 text-center text-sm">
                  {[0,2,4].map(k => <div key={k} className="rounded bg-[#f4f9ff] p-3">
                    <dt>{guide.scores[k]}</dt><dd className="mt-1 font-semibold text-[#165dba]">{guide.scores[k+1]}</dd>
                  </div>)}
                </dl>
                <Paragraphs lines={guide.payment} headings={[1, 3]} />
              </section>

              {/* 四、角色说明 */}
              <section className="border-t border-[#f0f2f5] py-7">
                <SectionHeader num="四" title="角色说明" />
                <Paragraphs lines={role === 'B' ? guide.roleB : guide.roleA} />
              </section>

              <section className="border-t border-[#f0f2f5] py-7">
                <SectionHeader num="五" title="线上实验参与规则" />
                <div className="space-y-3 text-[14px] leading-[1.9] text-[#4e5969]">
                  <p>为保证线上实验按照统一方式进行，请在进入后续实验前阅读以下规则。</p>
                  <p>1. 正式工作段内，请持续参与实验，不要长时间离开电脑，也不要处理与实验无关的事务。</p>
                  <p>2. 处理实验内容时，只能使用实验网站当前向你提供的材料和功能，不得使用实验网站之外的工具，包括AI、计算器、搜索引擎等帮助处理实验内容，也不得请他人帮助完成实验任务。</p>
                  <p>3. 实验网站可能记录长时间没有平台内操作、离开实验页面等情况。持续或严重偏离上述要求时，本次实验可能被判定为未完成，但是也不需要为了保持操作记录而反复点击、滚动页面或切换任务。</p>
                  <p>4. 如果出现短暂网络问题，请保持实验页面打开并尽快恢复连接。网络或实验平台本身的技术故障不会直接作为违反实验规则处理。</p>
                  <p className="font-medium text-[#1d2129]">主动中途退出，或者被正式判定为未完成实验时，将无法获得实验报酬。</p>
                </div>
              </section>

              <section className="border-t border-[#f0f2f5] py-7">
                <SectionHeader num="六" title="规则确认和知情同意说明" />
                <div className="space-y-3 rounded-lg border border-[#e8f3ff] bg-[#f4f9ff] px-5 py-4 text-[14px] leading-[2] text-[#4e5969]">
                  <p>我已阅读并理解上述参与规则。在接下来的实验中，我会持续参与，并只使用实验网站当前提供的材料和功能处理实验任务，不使用网站之外的工具、其他设备或他人帮助。</p>
                  <p>本实验用于学术研究，所有数据仅用于学术研究，所有研究成果均不会反映你的个人信息，研究团队也不会通过任何渠道向外泄露你的个人信息。本实验不评价你的个人能力，也不涉及真实投资建议。测试轮不计入正式绩效，正式任务中的绩效分会按统一规则折算为报酬。</p>
                  <p>参加实验是自愿的，点击“我已阅读，进入下一步”，即表示你已阅读并理解以上说明，并同意参加本实验。</p>
                </div>
              </section>
              </>}
            </div>

            {/* 底部 */}
            <footer className="flex flex-col items-start justify-between gap-4 border-t border-[#eaecf0] bg-[#fafbfc] px-5 py-5 sm:flex-row sm:items-center sm:px-10">
              <span className="text-[13px] text-[#86909c]">请保持页面开启，不要随意刷新或关闭浏览器窗口。</span>
              <button
                type="button"
                onClick={() => void handleStart()}
                disabled={starting || !role || !sessionCode || !participantId}
                className="h-10 w-full rounded-lg bg-[#1e80ff] px-8 text-[14px] font-semibold text-white shadow-sm transition hover:bg-[#1168e3] active:scale-[0.98] disabled:opacity-60 sm:w-auto"
              >
                {starting ? '正在进入下一步...' : intro?.[74] ?? '我已阅读，进行下一步'}
              </button>
            </footer>
          </div>
        </div>
      </div>
    </main>
  );
}
