'use client';

import { adminFetch, serverBaseUrl } from '@/lib/admin-auth';
import { ArrowDown, ArrowUp, RefreshCw, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';

type Config = { enabled: boolean; fields: string[]; guidance: string };
type Row = { id: string; phone: string; createdAt: string; session: string; status: string | null };
const input = 'min-w-0 rounded border border-[#d8dde5] px-3 py-2';
const command = 'rounded bg-[#1e80ff] px-4 py-2 text-white disabled:opacity-40';
async function request<T>(path: string, body?: unknown): Promise<T> {
  const res = await adminFetch(`${serverBaseUrl}/admin/finance/${path}`, {
    cache: 'no-store', method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(res.status < 500 ? data.message : '操作失败，请检查财务密钥及服务状态');
  return data;
}

export function FinanceSettings() {
  const [config, setConfig] = useState<Config>();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { void request<Config>('config').then(setConfig).catch(() => setMessage('身份信息补全配置加载失败')); }, []);
  if (!config) return <p>{message}</p>;
  const fields = config.fields;
  const replace = (fields: string[]) => { setConfig({ ...config, fields }); setMessage(''); };
  function move(from: number, to: number) {
    const next = [...fields];
    next.splice(to, 0, ...next.splice(from, 1));
    replace(next);
  }
  async function save() {
    setBusy(true);
    try {
      setConfig(await request<Config>('config', config));
      setMessage('已保存，仅对新登录生效。');
    } catch (e) { setMessage((e as Error).message); } finally { setBusy(false); }
  }
  return <fieldset disabled={busy} className="space-y-3 border-b pb-5 text-sm">
    <label className="flex items-center gap-2 font-semibold">
      <input type="checkbox" checked={config.enabled} onChange={e => { setConfig({ ...config, enabled: e.target.checked }); setMessage(''); }} />
      开启身份信息补全
    </label>
    <label className="block">财务指导语
      <textarea rows={3} className={`${input} mt-1 block w-full`} value={config.guidance}
        onChange={e => { setConfig({ ...config, guidance: e.target.value }); setMessage(''); }} />
    </label>
    <p>必填字段</p>
    {fields.map((field, i) => <div key={i} className="flex max-w-xl items-center gap-3">
      <input aria-label={`字段 ${i + 1}`} className={`${input} flex-1`} value={field} onChange={e => replace(fields.map((v,j) => i === j ? e.target.value : v))} />
      <button type="button" title="上移" disabled={!i} className="disabled:opacity-30" onClick={() => move(i, i - 1)}><ArrowUp size={16} /></button>
      <button type="button" title="下移" disabled={i === fields.length - 1} className="disabled:opacity-30" onClick={() => move(i, i + 1)}><ArrowDown size={16} /></button>
      <button type="button" title="删除字段" disabled={fields.length === 1} className="disabled:opacity-30" onClick={() => replace(fields.filter((_,j) => j !== i))}><Trash2 size={16} /></button>
    </div>)}
    <div className="flex items-center gap-4">
      <button type="button" onClick={() => replace([...fields, ''])}>添加字段</button>
      <button type="button" className={command} onClick={save}>保存身份配置</button>
      <span role="status">{message}</span>
    </div>
  </fieldset>;
}

export function FinanceRecords() {
  const [rows, setRows] = useState<Row[]>([]);
  const [ids, setIds] = useState<string[]>([]);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function reload() {
    setIds([]); setMessage('');
    try { setRows(await request<Row[]>('records')); }
    catch (e) { setRows([]); setMessage((e as Error).message); }
  }
  useEffect(() => { void reload(); }, []);
  async function execute(action: 'export' | 'delete') {
    const confirm = action === 'delete' ? window.prompt(`永久删除选中的 ${ids.length} 条财务资料？请输入“确认删除”`) : '';
    if (action === 'delete' && confirm !== '确认删除') return;
    setBusy(true); setPassword(''); setMessage('');
    try {
      const data = await request<{ records?: unknown[] }>('records', { action, ids, password, confirm });
      if (action === 'export') {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([JSON.stringify(data.records, null, 2)], { type: 'application/json' }));
        a.download = `finance-${Date.now()}.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 10000);
        setMessage('已发起下载，财务工作完成后请删除下载副本。');
      } else {
        await reload();
        setMessage(`已删除 ${ids.length} 条财务资料。`);
      }
    } catch (e) { setMessage((e as Error).message); } finally { setBusy(false); }
  }
  return <fieldset disabled={busy} className="space-y-4 text-sm">
    <h2 className="flex items-center gap-4 text-lg font-semibold">财务资料 ({rows.length})
      <button title="刷新" onClick={reload}><RefreshCw size={16} /></button>
    </h2>
    <div className="flex flex-wrap items-center gap-3">
      已选 {ids.length} 条
      <input className={input} type="password" autoComplete="new-password" placeholder="再次输入管理密码" value={password} onChange={e => setPassword(e.target.value)} />
      <button disabled={!ids.length || !password} className={command} onClick={() => execute('export')}>导出所选 JSON</button>
      <button disabled={!ids.length || !password} className="text-red-600 disabled:opacity-40" onClick={() => execute('delete')}>永久删除所选</button>
    </div>
    <p role="status">{message}</p>
    <table className="w-full text-left leading-10">
      <thead><tr><th><input type="checkbox" aria-label="全选" checked={!!rows.length && ids.length === rows.length} onChange={e => setIds(e.target.checked ? rows.map(r => r.id) : [])} /></th>
        <th>采集时间</th><th>场次</th><th>状态</th><th>报名手机号</th></tr></thead>
      <tbody>{rows.map(row => <tr className="border-t" key={row.id}>
        <td><input type="checkbox" aria-label={`选择 ${row.phone}`} checked={ids.includes(row.id)} onChange={e => setIds(e.target.checked ? [...ids, row.id] : ids.filter(id => id !== row.id))} /></td>
        <td>{new Date(row.createdAt).toLocaleString('zh-CN')}</td><td>{row.session}</td><td>{row.status}</td><td>{row.phone}</td>
      </tr>)}</tbody>
    </table>
  </fieldset>;
}
