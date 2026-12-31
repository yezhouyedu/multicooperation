'use client';

import { persistDraft } from '@/lib/draft-sync';
import { meeting13 } from '@/content/meeting-13';
import { aText } from '@/content/meeting-1213';
import { PerformanceText } from './performance-text';
import type { CompanyData } from '@/lib/session-runtime';
import { recordTimestampEvent } from '@/lib/timestamp-events';
import type { ReactNode } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';

type MaterialClueRow = {
  materialName: string;
  opportunityStatus: '' | 'HAS' | 'NONE';
  opportunityEvidence: string;
  riskStatus: '' | 'HAS' | 'NONE';
  riskEvidence: string;
};

type AEditorData = {
  metrics?: Record<string, string | undefined>;
  materialClues?: MaterialClueRow[];
  noteTypes?: string[];
  handoffMemo?: string;
  handoffMemoChoice?: '填写' | '本次不填写' | '';
};

type Props = {
  variant?: '48A'|'48B';
  sessionCode: string;
  participantId?: string;
  taskId?: string;
  initialData?: unknown;
  company?: CompanyData | null;
  disabled?: boolean;
  phase?: 'practice' | 'formal';
  segmentIndex?: number;
};

const MAX_EVIDENCE_LENGTH = 30;

const memoOptions = ['填写', '本次不填写'] as const;

function buildMaterialNames(company?: CompanyData | null) {
  const names = (company?.materials ?? []).map((item) => item.displayName).filter(Boolean);
  return names.map((name, index) => `${index + 1}`);
}

function buildDefaultRows(company?: CompanyData | null): MaterialClueRow[] {
  return buildMaterialNames(company).map((materialName) => ({
    materialName,
    opportunityStatus: '',
    opportunityEvidence: '',
    riskStatus: '',
    riskEvidence: '',
  }));
}

function normalizeData(value: unknown, company?: CompanyData | null) {
  const data = (value && typeof value === 'object' ? value : {}) as AEditorData;
  const metrics = data.metrics && typeof data.metrics === 'object' ? data.metrics : {};
  const defaultRows = buildDefaultRows(company);
  const sourceRows = Array.isArray(data.materialClues) ? data.materialClues : [];

  return {
    metrics: {
      indicator: metrics.indicator ?? metrics.starIndicator ?? '',
      content: metrics.content ?? metrics.starContent ?? '',
    },
    materialClues: defaultRows.map((row, index) => ({
      materialName: sourceRows[index]?.materialName || row.materialName,
      opportunityStatus: sourceRows[index]?.opportunityStatus ?? '',
      opportunityEvidence: sourceRows[index]?.opportunityEvidence ?? '',
      riskStatus: sourceRows[index]?.riskStatus ?? '',
      riskEvidence: sourceRows[index]?.riskEvidence ?? '',
    })),
    noteTypes: Array.isArray(data.noteTypes) ? data.noteTypes : [],
    handoffMemo: data.handoffMemo ?? '',
    handoffMemoChoice: data.handoffMemoChoice ?? (data.handoffMemo?.trim() ? '填写' : ''),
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

function choiceLabel(value: '' | 'HAS' | 'NONE') {
  if (value === 'HAS') return '有';
  if (value === 'NONE') return '未发现';
  return '';
}

export function ATaskEditor({
  variant,
  sessionCode,
  participantId,
  taskId,
  initialData,
  company,
  disabled = false,
  phase = 'formal',
  segmentIndex = 0,
}: Props) {
  const copy=variant ? meeting13[variant] : null;
  const normalized = useMemo(() => normalizeData(initialData, company), [company, initialData]);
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
        role: 'A',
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
        role: 'A',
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
      metrics: form.metrics,
      materialClues: form.materialClues,
      noteTypes: form.noteTypes,
      ...(copy?{handoffMemo:form.handoffMemo,handoffMemoFilled:Boolean(form.handoffMemo.trim())}:{
      handoffMemoChoice: form.handoffMemoChoice,
      handoffMemo: form.handoffMemoChoice === '本次不填写' ? '' : form.handoffMemo,
      handoffMemoFilled: form.handoffMemoChoice !== '本次不填写' && !!form.handoffMemo.trim(),
      }),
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
      const result = await persistDraft({ sessionCode, taskId, role: 'A', section: 'main', payload });
      if (!result.synced) {
        setStatus(result.conflict ? '草稿版本冲突：本地内容已保留，请勿清缓存，联系研究员处理' : 'local saved, waiting to sync');
        return;
      }
      if (editVersion !== editVersionRef.current) return;
      setIsDirty(false);
      setStatus(silent ? 'autosaved' : 'saved');
      window.dispatchEvent(new CustomEvent('task-draft-saved', { detail: { taskId, role: 'A', section: 'main', payload } }));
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
      if (!item || item.sessionCode !== sessionCode || item.taskId !== taskId || item.role !== 'A' || item.section !== 'main') return;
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

  function updateMetric(key: 'indicator' | 'content', value: string) {
    setForm((prev) => ({ ...prev, metrics: { ...prev.metrics, [key]: value } }));
    touch();
  }

  function updateClueRow(index: number, patch: Partial<MaterialClueRow>) {
    setForm((prev) => ({
      ...prev,
      materialClues: prev.materialClues.map((row, rowIndex) => {
        if (rowIndex !== index) return row;
        const nextRow = { ...row, ...patch };
        if (patch.opportunityStatus === 'NONE') nextRow.opportunityEvidence = '';
        if (patch.riskStatus === 'NONE') nextRow.riskEvidence = '';
        return nextRow;
      }),
    }));
    touch();
  }

  const profile = company?.researchProfile;
  const alias = profile?.alias || company?.name || '';

  return (
    <div className="mx-auto max-w-[1080px] px-6 py-6 text-[#1d2129]">
      <div className="rounded-lg border border-[#e2e5ea] bg-white px-8 py-7 shadow-sm">
        <div className="space-y-6">
          <div>
            <h2 className="text-center text-[22px] font-bold tracking-[0.02em]">A端任务表</h2>
            <div className="mt-6 space-y-1 text-[13px] leading-7 text-[#4e5969]">
              <div className="font-semibold text-[#1d2129]">填写说明</div>
              {(copy ? copy.slice(2,6) : aText.intro).map(line => <div key={line}>{line}</div>)}
            </div>
          </div>

          {(status || isAutosaving) && (
            <div className="text-xs text-[#86909c]">{isAutosaving ? '自动保存中...' : status}</div>
          )}

          {copy && <section className='space-y-2 text-sm leading-6'><h3 className='font-bold'>{copy[6]}</h3><p>{copy[7]}</p><DocTable><tbody>{[8,11,14,17].map(i=><tr key={i}>{copy.slice(i,i+3).map((v,j)=><Td key={j}>{v}</Td>)}</tr>)}</tbody></DocTable></section>}
          <section className="space-y-3">
            <h3 className="text-[16px] font-bold">一、公司信息</h3>
            <DocTable>
              <tbody>
                <tr>
                  <Th className="w-[220px]">字段</Th>
                  <Th>填写内容</Th>
                </tr>
                <tr>
                  <Td>公司简称</Td>
                  <Td>{alias}</Td>
                </tr>
              </tbody>
            </DocTable>
          </section>

          <section className="space-y-3">
            <div>
              <h3 className="text-[16px] font-bold">二、A.1 基础数值摘录区</h3>
              <p className="mt-1 text-[13px] leading-6 text-[#4e5969]">
                {copy?.[26]??aText.extract}
              </p>
            </div>
            <DocTable>
              <tbody>
                <tr>
                  <Th className="w-[280px]">指标</Th>
                  <Th>记录</Th>
                </tr>
                <tr>
                  <Td>
                    <input
                      value={form.metrics.indicator}
                      onChange={(event) => updateMetric('indicator', event.target.value)}
                      disabled={disabled}
                      placeholder={copy?.[29]??'例：总资产'}
                      className="w-full border-none bg-transparent px-0 py-0 text-[13px] outline-none focus:bg-[#fafbff] placeholder:text-[#4e5969] disabled:opacity-60"
                    />
                  </Td>
                  <Td>
                    <input
                      value={form.metrics.content}
                      onChange={(event) => updateMetric('content', event.target.value)}
                      disabled={disabled}
                      placeholder={copy?.[30]??'例：2亿元'}
                      className="w-full border-none bg-transparent px-0 py-0 text-[13px] outline-none focus:bg-[#fafbff] placeholder:text-[#4e5969] disabled:opacity-60"
                    />
                  </Td>
                </tr>
              </tbody>
            </DocTable>
          </section>

          <section className="space-y-3">
            <div>
              <h3 className="text-[16px] font-bold">三、A.2 材料线索记录区</h3>
              <p className="mt-1 text-[13px] leading-6 text-[#4e5969]">
                {copy?.[32]??aText.clues}
              </p>
            </div>
            <DocTable minWidth="min-w-[980px]">
              <tbody>
                <tr>
                  <Th className="w-[120px]">材料编号</Th>
                  <Th className="w-[180px]">是否发现机会</Th>
                  <Th>证据片段（≤30字）</Th>
                  <Th className="w-[180px]">是否发现风险</Th>
                  <Th>证据片段（≤30字）</Th>
                </tr>
                {form.materialClues.map((row, index) => (
                  <tr key={`${row.materialName}-${index}`}>
                    <Td>{row.materialName}</Td>
                    <Td>
                      <div className="space-y-1">
                        <label className="flex items-center gap-2">
                          <input
                            type="radio"
                            checked={row.opportunityStatus === 'HAS'}
                            onChange={() => updateClueRow(index, { opportunityStatus: 'HAS' })}
                            disabled={disabled}
                          />
                          <span>有</span>
                        </label>
                        <label className="flex items-center gap-2">
                          <input
                            type="radio"
                            checked={row.opportunityStatus === 'NONE'}
                            onChange={() => updateClueRow(index, { opportunityStatus: 'NONE' })}
                            disabled={disabled}
                          />
                          <span>未发现</span>
                        </label>
                      </div>
                    </Td>
                    <Td>
                      <input
                        value={row.opportunityEvidence}
                        onChange={(event) =>
                          updateClueRow(index, { opportunityEvidence: event.target.value.slice(0, MAX_EVIDENCE_LENGTH) })
                        }
                        disabled={disabled || row.opportunityStatus !== 'HAS'}
                        placeholder={choiceLabel(row.opportunityStatus) === '有' ? '选择“有”后必填，≤30字' : ''}
                        className="w-full border-none bg-transparent px-0 py-0 text-[13px] outline-none focus:bg-[#fafbff] placeholder:text-[#b0b7c3] disabled:opacity-60"
                      />
                    </Td>
                    <Td>
                      <div className="space-y-1">
                        <label className="flex items-center gap-2">
                          <input
                            type="radio"
                            checked={row.riskStatus === 'HAS'}
                            onChange={() => updateClueRow(index, { riskStatus: 'HAS' })}
                            disabled={disabled}
                          />
                          <span>有</span>
                        </label>
                        <label className="flex items-center gap-2">
                          <input
                            type="radio"
                            checked={row.riskStatus === 'NONE'}
                            onChange={() => updateClueRow(index, { riskStatus: 'NONE' })}
                            disabled={disabled}
                          />
                          <span>未发现</span>
                        </label>
                      </div>
                    </Td>
                    <Td>
                      <input
                        value={row.riskEvidence}
                        onChange={(event) =>
                          updateClueRow(index, { riskEvidence: event.target.value.slice(0, MAX_EVIDENCE_LENGTH) })
                        }
                        disabled={disabled || row.riskStatus !== 'HAS'}
                        placeholder={choiceLabel(row.riskStatus) === '有' ? '选择“有”后必填，≤30字' : ''}
                        className="w-full border-none bg-transparent px-0 py-0 text-[13px] outline-none focus:bg-[#fafbff] placeholder:text-[#b0b7c3] disabled:opacity-60"
                      />
                    </Td>
                  </tr>
                ))}
              </tbody>
            </DocTable>
          </section>

          <section className="space-y-3">
            <div>
              <h3 className="text-[16px] font-bold">{copy?.[68]??aText.memoTitle}</h3>
              <p className="mt-1 text-[13px] leading-6 text-[#4e5969]">
                {copy?.[69]??aText.memo}
              </p>
            </div>
            <DocTable>
              <tbody>
                <tr>
                  <Th className="w-[220px]">字段</Th>
                  <Th>填写内容</Th>
                </tr>
                {!copy && <>                 <tr>
                  <Td>备注</Td>
                  <Td>
                    <div className="grid gap-2 md:grid-cols-2">
                      {memoOptions.map((option) => (
                        <label key={option} className="flex items-center gap-2">
                          <input
                            type="radio" name="handoffMemoChoice"
                            checked={form.handoffMemoChoice === option}
                            onChange={() => { setForm(prev => ({ ...prev, handoffMemoChoice: option })); touch(); }}
                            disabled={disabled}
                          />
                          <span>{option}</span>
                        </label>
                      ))}
                    </div>
                  </Td>
                </tr>
                </>}
                <tr>
                  <Td>{copy?.[72]??'给 B 的判断建议'}</Td>
                  <Td>
                    <textarea
                      value={form.handoffMemoChoice === '本次不填写' ? '' : form.handoffMemo}
                      onChange={(event) => {
                        setForm((prev) => ({ ...prev, handoffMemoChoice: '填写', handoffMemo: event.target.value }));
                        touch();
                      }}
                      disabled={disabled || form.handoffMemoChoice === '本次不填写'}
                      rows={6}
                      placeholder={copy?undefined:'没有特别需要提醒的内容，可保持留空。'}
                      className="w-full resize-none border-none bg-transparent px-0 py-0 text-[13px] leading-7 outline-none focus:bg-[#fafbff] placeholder:text-[#b0b7c3] disabled:opacity-60"
                    />
                  </Td>
                </tr>
              </tbody>
            </DocTable>
            <p className="text-[12px] leading-6 text-[#86909c]">
              {copy?.[74]??aText.tip}
            </p>
          </section>

          <section className="space-y-3">
            <h3 className="text-[16px] font-bold">五、绩效说明</h3>
            {copy ? copy.slice(76).map((line, offset) => {
              const index = offset + 76;
              // Word flattens each scoring table into pairs of adjacent cells.
              const table = (copy as readonly string[]).lastIndexOf('计分项目', index);
              const rows = (copy as readonly string[])[table + 2] === '判断' ? 2 : 3;
              if (table < 0 || index >= table + 2 * (rows + 1)) return <p key={index} className="text-sm leading-6">{line}</p>;
              if (index !== table) return null;
              return (
                <DocTable key={index}>
                  <thead><tr><Th className="w-36 whitespace-nowrap">{line}</Th><Th>{copy[index + 1]}</Th></tr></thead>
                  <tbody>
                    {Array.from({ length: rows }, (_, row) => (
                      <tr key={row}>
                        <Td>{copy[index + 2 + row * 2]}</Td>
                        <Td>{copy[index + 3 + row * 2]}</Td>
                      </tr>
                    ))}
                  </tbody>
                </DocTable>
              );
            }) : <PerformanceText personal={aText.personal} />}
          </section>
        </div>
      </div>
    </div>
  );
}
