'use client';

import { persistDraft } from '@/lib/draft-sync';
import { bText } from '@/content/meeting-1213';
import { PerformanceText } from './performance-text';
import type { CompanyData } from '@/lib/session-runtime';
import { recordTimestampEvent } from '@/lib/timestamp-events';
import type { ReactNode } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';

type SourceOption = '自有材料' | 'A的任务结果' | 'A的备注' | 'A的材料' | '';

type InfoPoint = {
  text: string;
  source: SourceOption;
};

type BEditorData = {
  opportunities?: InfoPoint[];
  risks?: InfoPoint[];
  overallAssessment?: string;
  finalDecision?: '投资' | '不投资' | '';
  confidence?: 1 | 2 | 3 | 4 | 5 | null;
  noObviousOpportunity?: boolean;
  noObviousRisk?: boolean;
  ordinaryOpportunityCount?: number | null;
  ordinaryRiskCount?: number | null;
};

type Props = {
  sessionCode: string;
  participantId?: string;
  taskId?: string;
  initialData?: unknown;
  company?: CompanyData | null;
  disabled?: boolean;
  phase?: 'practice' | 'formal';
  segmentIndex?: number;
};

const sourceOptions: Exclude<SourceOption, ''>[] = ['自有材料', 'A的任务结果', 'A的备注', 'A的材料'];
const minInfoRows = 2;
const maxInfoLength = 50;

function createEmptyInfoPoint(): InfoPoint {
  return { text: '', source: '' };
}

function normalizeSourceOption(value: unknown): SourceOption {
  if (value === '\u4e0a\u6e38\u5c3d\u8c03\u4fe1\u606f' || value === '上游提取信息') return 'A的任务结果';
  if (value === '上游备注') return 'A的备注';
  if (value === '上游材料') return 'A的材料';
  return sourceOptions.includes(value as Exclude<SourceOption, ''>) ? value as SourceOption : '';
}

function padInfoPoints(points?: InfoPoint[]) {
  const normalized = Array.isArray(points)
    ? points.map((item) => ({ text: item.text ?? '', source: normalizeSourceOption(item.source) }))
    : [];
  while (normalized.length < minInfoRows) normalized.push(createEmptyInfoPoint());
  return normalized;
}

function normalizeData(value: unknown) {
  const data = (value && typeof value === 'object' ? value : {}) as BEditorData;
  return {
    opportunities: padInfoPoints(data.opportunities),
    risks: padInfoPoints(data.risks),
    overallAssessment: typeof data.overallAssessment === 'string' ? data.overallAssessment : '',
    finalDecision: data.finalDecision === '投资' || data.finalDecision === '不投资' ? data.finalDecision : '',
    confidence: typeof data.confidence === 'number' ? data.confidence : null,
    noObviousOpportunity: Boolean(data.noObviousOpportunity),
    noObviousRisk: Boolean(data.noObviousRisk),
    ordinaryOpportunityCount: typeof data.ordinaryOpportunityCount === 'number' ? data.ordinaryOpportunityCount : null,
    ordinaryRiskCount: typeof data.ordinaryRiskCount === 'number' ? data.ordinaryRiskCount : null,
  };
}

function DocTable({ children, minWidth }: { children: ReactNode; minWidth?: string }) {
  return (
    <div className="overflow-x-auto">
      <table className={`w-full border-collapse text-[13px] leading-6 text-[#1d2129] ${minWidth ?? ''}`}>{children}</table>
    </div>
  );
}

function Th({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <th className={`border border-[#dde1e7] bg-[#f5f7fa] px-3 py-2 text-left font-semibold ${className}`}>{children}</th>;
}

function Td({ children, className = '' }: { children?: ReactNode; className?: string }) {
  return <td className={`border border-[#dde1e7] px-3 py-2 align-top ${className}`}>{children}</td>;
}

function InfoPointSection({
  title,
  hint,
  checked,
  checkedLabel,
  rows,
  disabled,
  onToggle,
  onTextChange,
  onSourceChange,
  onAddRow,
  onRemoveRow,
}: {
  title: string;
  hint: string;
  checked: boolean;
  checkedLabel: string;
  rows: InfoPoint[];
  disabled: boolean;
  onToggle: (value: boolean) => void;
  onTextChange: (index: number, value: string) => void;
  onSourceChange: (index: number, value: SourceOption) => void;
  onAddRow: () => void;
  onRemoveRow: (index: number) => void;
}) {
  return (
    <section className="space-y-3">
      <div>
        <h3 className="text-[16px] font-bold">{title}</h3>
        {hint ? <p className="mt-1 text-[13px] leading-6 text-[#4e5969]">{hint}</p> : null}
      </div>
      <label className="flex items-center gap-2 text-[13px] text-[#1d2129]">
        <input type="checkbox" checked={checked} onChange={(event) => onToggle(event.target.checked)} disabled={disabled} />
        <strong className="font-bold">{checkedLabel}</strong>
      </label>
      <DocTable minWidth="min-w-[920px]">
        <tbody>
          <tr>
            <Th className="w-[90px]">序号</Th>
            <Th>信息简述（≤50字）</Th>
            <Th className="w-[280px]">证据来源（四选一）</Th>
            <Th className="w-[90px]">操作</Th>
          </tr>
          {rows.map((row, index) => (
            <tr key={`${title}-${index}`}>
              <Td>{index + 1}</Td>
              <Td>
                <textarea
                  value={row.text}
                  onChange={(event) => onTextChange(index, event.target.value.slice(0, maxInfoLength))}
                  disabled={disabled || checked}
                  rows={2}
                  className="w-full resize-none border-none bg-transparent px-0 py-0 text-[13px] leading-6 outline-none focus:bg-[#fafbff] placeholder:text-[#b0b7c3] disabled:opacity-60"
                  placeholder="尽量写成会影响投资判断的事实或线索"
                />
              </Td>
              <Td>
                <div className="grid gap-1">
                  {sourceOptions.map((option) => (
                    <label key={`${title}-${index}-${option}`} className="flex items-center gap-2">
                      <input
                        type="radio"
                        name={`${title}-${index}`}
                        checked={row.source === option}
                        onChange={() => onSourceChange(index, option)}
                        disabled={disabled || checked}
                      />
                      <span>{option}</span>
                    </label>
                  ))}
                </div>
              </Td>
              <Td>
                <button
                  type="button"
                  onClick={() => onRemoveRow(index)}
                  disabled={disabled || checked || rows.length <= minInfoRows}
                  className="rounded border border-[#d0d7e2] px-2 py-1 text-xs text-[#4e5969] transition-colors duration-150 hover:bg-[#f5f7fa] disabled:opacity-50"
                >
                  删除
                </button>
              </Td>
            </tr>
          ))}
          <tr>
            <Td>+</Td>
            <Td className="text-[#86909c]">添加一条信息点</Td>
            <Td />
            <Td>
              <button
                type="button"
                onClick={onAddRow}
                disabled={disabled || checked}
                className="rounded border border-[#1e80ff] px-2 py-1 text-xs text-[#1e80ff] transition-colors duration-150 hover:bg-blue-50 disabled:opacity-50"
              >
                新增
              </button>
            </Td>
          </tr>
        </tbody>
      </DocTable>
    </section>
  );
}

export function BTaskEditor({
  sessionCode,
  participantId,
  taskId,
  initialData,
  company,
  disabled = false,
  phase = 'formal',
  segmentIndex = 0,
}: Props) {
  const normalized = useMemo(() => normalizeData(initialData), [initialData]);
  const [form, setForm] = useState(normalized);
  const [status, setStatus] = useState('');
  const [isDirty, setIsDirty] = useState(false);
  const [isAutosaving, setIsAutosaving] = useState(false);
  const lastTaskIdRef = useRef(taskId);
  const pendingAnchorRef = useRef<string | null>(null);
  const lastMainContextEventAtRef = useRef(0);

  useEffect(() => {
    const taskChanged = taskId !== lastTaskIdRef.current;
    if (taskChanged || !isDirty) {
      setForm(normalized);
      if (taskChanged) {
        setStatus('');
        setIsDirty(false);
      }
    }
    lastTaskIdRef.current = taskId;
  }, [normalized, taskId, isDirty]);

  function touch() {
    editVersionRef.current += 1;
    setIsDirty(true);
    window.dispatchEvent(new CustomEvent('workbench-draft-dirty'));
    if (!taskId) return;
    const now = Date.now();
    if (now - lastMainContextEventAtRef.current > 2000) {
      lastMainContextEventAtRef.current = now;
      void recordTimestampEvent({
        sessionCode,
        participantId,
        role: 'B',
        eventType: 'main_context_activity',
        taskAssignmentId: taskId,
        companyId: company?.id,
        phase,
        segmentIndex,
        payload: { activityKind: 'edit' },
      });
    }
    if (pendingAnchorRef.current) {
      const anchorType = pendingAnchorRef.current;
      pendingAnchorRef.current = null;
      void recordTimestampEvent({
        sessionCode,
        participantId,
        role: 'B',
        eventType: 'mainline_activity',
        taskAssignmentId: taskId,
        companyId: company?.id,
        phase,
        segmentIndex,
        payload: { activityKind: 'edit', anchorType },
      });
    }
  }

  useEffect(() => {
    function handleAnchor(event: Event) {
      const detail = (event as CustomEvent<{ anchorType?: string }>).detail;
      pendingAnchorRef.current = detail?.anchorType ?? null;
    }
    window.addEventListener('timestamp-anchor', handleAnchor);
    return () => window.removeEventListener('timestamp-anchor', handleAnchor);
  }, []);

  function buildPayload() {
    return {
      opportunities: form.opportunities,
      risks: form.risks,
      overallAssessment: form.overallAssessment,
      finalDecision: form.finalDecision,
      confidence: form.confidence,
      noObviousOpportunity: form.noObviousOpportunity,
      noObviousRisk: form.noObviousRisk,
      ordinaryOpportunityCount: form.ordinaryOpportunityCount,
      ordinaryRiskCount: form.ordinaryRiskCount,
    };
  }

  const editVersionRef = useRef(0);
  const latestSaveRef = useRef<{ json: string; version: number } | null>(null);
  async function saveDraft(silent = false) {
    if (!sessionCode || !taskId) {
      setStatus('preview mode, not saved');
      return;
    }
    if (silent) setIsAutosaving(true);
    else setStatus('saving...');

    const payload = buildPayload();
    const editVersion = editVersionRef.current;
    latestSaveRef.current = { json: JSON.stringify(payload), version: editVersion };
    try {
      const result = await persistDraft({ sessionCode, taskId, role: 'B', section: 'main', payload });
      if (!result.synced) {
        setStatus(result.conflict ? '草稿版本冲突：本地内容已保留，请勿清缓存，联系研究员处理' : 'local saved, waiting to sync');
        return;
      }
      if (editVersion !== editVersionRef.current) return;
      setIsDirty(false);
      setStatus(silent ? 'autosaved' : 'saved');
      window.dispatchEvent(new CustomEvent('task-draft-saved', { detail: { taskId, role: 'B', section: 'main', payload } }));
      window.dispatchEvent(new CustomEvent('workbench-draft-saved'));
    } catch (error) {
      setStatus('保存失败，请勿关闭页面，联系研究员处理');
    } finally {
      setIsAutosaving(false);
    }
  }

  useEffect(() => {
    const handler = () => void saveDraft();
    window.addEventListener('workbench-save-draft', handler);
    return () => window.removeEventListener('workbench-save-draft', handler);
  });

  useEffect(() => {
    const synced = (event: Event) => {
      const item = (event as CustomEvent<{ sessionCode: string; taskId: string; role: string; section: string; payload: unknown }>).detail;
      if (!item || item.sessionCode !== sessionCode || item.taskId !== taskId || item.role !== 'B' || item.section !== 'main') return;
      if (latestSaveRef.current?.version !== editVersionRef.current || latestSaveRef.current.json !== JSON.stringify(item.payload)) return;
      if (JSON.stringify(item.payload) !== JSON.stringify(buildPayload())) return;
      window.dispatchEvent(new CustomEvent('task-draft-saved', { detail: item }));
      setIsDirty(false);
      setStatus('autosaved');
      window.dispatchEvent(new CustomEvent('workbench-draft-saved'));
    };
    window.addEventListener('task-draft-synced', synced);
    return () => window.removeEventListener('task-draft-synced', synced);
  });

  useEffect(() => {
    if (!isDirty || disabled || !sessionCode || !taskId) return;
    const timer = window.setTimeout(() => void saveDraft(true), 900);
    return () => window.clearTimeout(timer);
  }, [disabled, form, isDirty, sessionCode, taskId]);

  function updateList(key: 'opportunities' | 'risks', updater: (rows: InfoPoint[]) => InfoPoint[]) {
    setForm((prev) => ({ ...prev, [key]: updater(prev[key]) }));
    touch();
  }

  const profile = company?.researchProfile;
  const alias = profile?.alias || company?.name || '';
  const opportunityCount = form.noObviousOpportunity ? 0 : form.opportunities.filter((item) => item.text.trim()).length;
  const riskCount = form.noObviousRisk ? 0 : form.risks.filter((item) => item.text.trim()).length;

  return (
    <div className="mx-auto max-w-[1080px] px-6 py-6 text-[#1d2129]">
      <div className="rounded-lg border border-[#e2e5ea] bg-white px-8 py-7 shadow-sm">
        <div className="space-y-6">
          <div>
            <h2 className="text-center text-[22px] font-bold tracking-[0.02em]">B端任务表</h2>
            <div className="mt-6 space-y-1 text-[13px] leading-7 text-[#4e5969]">
              <div className="font-semibold text-[#1d2129]">填写说明</div>
              {bText.intro.map(line => <div key={line}>{line}</div>)}
            </div>
          </div>

          {(status || isAutosaving) && (
            <div className="text-xs text-[#86909c]">{isAutosaving ? '自动保存中...' : status}</div>
          )}

          <section className="space-y-3">
            <h3 className="text-[16px] font-bold">证据来源选项说明</h3>
            <DocTable>
              <tbody>
                <tr>
                  <Th className="w-[220px]">证据来源选项</Th>
                  <Th>含义</Th>
                </tr>
                <tr>
                  <Td>自有材料</Td>
                  <Td>{bText.sources[0]}</Td>
                </tr>
                <tr>
                  <Td>A的任务结果</Td>
                  <Td>{bText.sources[1]}</Td>
                </tr>
                <tr>
                  <Td>A的备注</Td>
                  <Td>{bText.sources[2]}</Td>
                </tr>
                <tr>
                  <Td>A的材料</Td>
                  <Td>{bText.sources[3]}</Td>
                </tr>
              </tbody>
            </DocTable>
          </section>

          <section className="space-y-3">
            <h3 className="text-[16px] font-bold">一、公司信息</h3>
            <DocTable>
              <tbody>
                <tr>
                  <Td className="w-[220px]">公司简称/匿名代号</Td>
                  <Td>{alias}</Td>
                </tr>
              </tbody>
            </DocTable>
          </section>

          <InfoPointSection
            title="二、重要机会信息点枚举区（不用填写普通机会）"
            hint=""
            checked={form.noObviousOpportunity}
            checkedLabel="若未发现重要机会，可勾选此处：未发现重要机会。否则请至少填写一条。"
            rows={form.opportunities}
            disabled={disabled}
            onToggle={(value) => {
              setForm((prev) => ({ ...prev, noObviousOpportunity: value }));
              touch();
            }}
            onTextChange={(index, value) =>
              updateList('opportunities', (rows) => rows.map((row, rowIndex) => (rowIndex === index ? { ...row, text: value } : row)))
            }
            onSourceChange={(index, value) =>
              updateList('opportunities', (rows) => rows.map((row, rowIndex) => (rowIndex === index ? { ...row, source: value } : row)))
            }
            onAddRow={() => updateList('opportunities', (rows) => [...rows, createEmptyInfoPoint()])}
            onRemoveRow={(index) => updateList('opportunities', (rows) => rows.filter((_, rowIndex) => rowIndex !== index))}
          />

          <InfoPointSection
            title="三、重要风险信息点枚举区（不用填写普通风险）"
            hint=""
            checked={form.noObviousRisk}
            checkedLabel="若未发现重要风险，可勾选此处：未发现重要风险。否则请至少填写一条。"
            rows={form.risks}
            disabled={disabled}
            onToggle={(value) => {
              setForm((prev) => ({ ...prev, noObviousRisk: value }));
              touch();
            }}
            onTextChange={(index, value) =>
              updateList('risks', (rows) => rows.map((row, rowIndex) => (rowIndex === index ? { ...row, text: value } : row)))
            }
            onSourceChange={(index, value) =>
              updateList('risks', (rows) => rows.map((row, rowIndex) => (rowIndex === index ? { ...row, source: value } : row)))
            }
            onAddRow={() => updateList('risks', (rows) => [...rows, createEmptyInfoPoint()])}
            onRemoveRow={(index) => updateList('risks', (rows) => rows.filter((_, rowIndex) => rowIndex !== index))}
          />

          <section className="space-y-3">
            <div>
              <h3 className="text-[16px] font-bold">四、综合判断</h3>
              <p className="mt-1 text-[13px] leading-6 text-[#4e5969]">{bText.reason}</p>
            </div>
            <DocTable>
              <tbody>
                <tr>
                  <Th className="w-[280px]">综合判断（建议≤120字）</Th>
                  <Td>
                    <textarea
                      value={form.overallAssessment}
                      onChange={(event) => {
                        setForm((prev) => ({ ...prev, overallAssessment: event.target.value }));
                        touch();
                      }}
                      disabled={disabled}
                      rows={5}
                      className="w-full resize-none border-none bg-transparent px-0 py-0 text-[13px] leading-7 outline-none focus:bg-[#fafbff] placeholder:text-[#b0b7c3] disabled:opacity-60"
                    />
                    {form.overallAssessment.length > 120 && <p className="text-xs text-amber-700">已超过建议的 120 字，全文将保留。</p>}
                  </Td>
                </tr>
              </tbody>
            </DocTable>
          </section>

          <section className="space-y-3">
            <div>
              <h3 className="text-[16px] font-bold">五、最终投资建议</h3>
              <p className="mt-1 text-[12px] leading-6 text-[#86909c]">提示：请在最终提交前检查机会/风险信息点、来源、综合判断和最终投资建议是否完整。</p>
              <div className="mt-2 rounded-lg border border-blue-100 bg-blue-50/70 px-3 py-2 text-[12px] leading-6 text-[#1e80ff]">
                {bText.rules.map((line, i) => <div key={line} className={i === 0 ? 'font-semibold' : ''}>{line}</div>)}
              </div>
            </div>
            <DocTable>
              <tbody>
                <tr>
                  <Td className="w-[280px]">识别到重要风险数量</Td>
                  <Td>{riskCount}</Td>
                </tr>
                <tr>
                  <Td>识别到重要机会数量</Td>
                  <Td>{opportunityCount}</Td>
                </tr>
                <tr>
                  <Td>识别到普通风险数量</Td>
                  <Td>
                    <input
                      type="number"
                      min={0}
                      value={form.ordinaryRiskCount ?? ''}
                      onChange={(event) => {
                        const value = event.target.value === '' ? null : Math.max(0, Number(event.target.value) || 0);
                        setForm((prev) => ({ ...prev, ordinaryRiskCount: value }));
                        touch();
                      }}
                      disabled={disabled}
                      className="w-28 border-none bg-transparent px-0 py-0 text-[13px] outline-none focus:bg-[#fafbff] disabled:opacity-60"
                    />
                  </Td>
                </tr>
                <tr>
                  <Td>识别到普通机会数量</Td>
                  <Td>
                    <input
                      type="number"
                      min={0}
                      value={form.ordinaryOpportunityCount ?? ''}
                      onChange={(event) => {
                        const value = event.target.value === '' ? null : Math.max(0, Number(event.target.value) || 0);
                        setForm((prev) => ({ ...prev, ordinaryOpportunityCount: value }));
                        touch();
                      }}
                      disabled={disabled}
                      className="w-28 border-none bg-transparent px-0 py-0 text-[13px] outline-none focus:bg-[#fafbff] disabled:opacity-60"
                    />
                  </Td>
                </tr>
                <tr>
                  <Td>最终投资建议</Td>
                  <Td>
                    <div className="flex flex-wrap gap-6">
                      {(['投资', '不投资'] as const).map((option) => (
                        <label key={option} className="flex items-center gap-2">
                          <input
                            type="radio"
                            name="final-decision"
                            checked={form.finalDecision === option}
                            onChange={() => {
                              setForm((prev) => ({ ...prev, finalDecision: option }));
                              touch();
                            }}
                            disabled={disabled}
                          />
                          <span>{option}</span>
                        </label>
                      ))}
                    </div>
                  </Td>
                </tr>
                <tr>
                  <Td>最终判断信心</Td>
                  <Td>
                    <div className="flex flex-wrap gap-5">
                      {[1, 2, 3, 4, 5].map((value) => (
                        <label key={value} className="flex items-center gap-2">
                          <input
                            type="radio"
                            name="confidence"
                            checked={form.confidence === value}
                            onChange={() => {
                              setForm((prev) => ({ ...prev, confidence: value as 1 | 2 | 3 | 4 | 5 }));
                              touch();
                            }}
                            disabled={disabled}
                          />
                          <span>
                            {value}
                            {value === 1 ? ' 很不确定' : value === 5 ? ' 很确定' : ''}
                          </span>
                        </label>
                      ))}
                    </div>
                  </Td>
                </tr>
              </tbody>
            </DocTable>
          </section>

          <section className="space-y-3">
            <h3 className="text-[16px] font-bold">六、绩效说明</h3>
            <PerformanceText personal={bText.personal} />
          </section>
        </div>
      </div>
    </div>
  );
}
