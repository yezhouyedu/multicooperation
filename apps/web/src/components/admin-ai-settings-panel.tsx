'use client';

import { adminFetch } from '@/lib/admin-auth';
import { useEffect, useState } from 'react';
import { LoaderCircle, Radio } from 'lucide-react';

const serverBaseUrl = process.env.NEXT_PUBLIC_SERVER_BASE_URL ?? 'http://localhost:3001';
const fetch = adminFetch;

type AiSettings = {
  aiConfigVersion?: string;
  basicThinking?: boolean;
  advancedThinking?: boolean;
  advancedReasoningEffort?: string;
  basicBaseUrl: string;
  basicModel: string;
  basicDisplayName: string;
  basicApiKey: string;
  basicContextLimit: number;
  advancedBaseUrl: string;
  advancedModel: string;
  advancedDisplayName: string;
  advancedApiKey: string;
  advancedContextLimit: number;
  systemPromptMain: string;
  systemPromptSide: string;
};

function Probe({ level, settings, disabled }: { level: 'BASIC' | 'ADVANCED'; settings: AiSettings; disabled: boolean }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const advanced = level === 'ADVANCED';
  const thinking = advanced ? settings.advancedThinking : settings.basicThinking;
  async function run() {
    setBusy(true);
    setResult('');
    try {
      const response = await fetch(`${serverBaseUrl}/admin/ai-settings/probe`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ level }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || '连接失败');
      if (data.aiConfigVersion !== settings.aiConfigVersion) throw new Error('配置已变化，请刷新');
      setResult(`${data.responseModel || data.requestedModel} · 首正文 ${data.firstContentLatencyMs} ms · 全程 ${data.totalMs} ms · 输入 / 输出 / 推理 tokens：${data.promptTokens ?? '-'} / ${data.completionTokens ?? '-'} / ${data.reasoningTokens ?? '-'}`);
    } catch (err) { setResult(err instanceof Error ? err.message : '测试失败'); }
    finally { setBusy(false); }
  }
  return (
    <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-[#e5e6eb] pt-3 text-xs text-[#4e5969]">
      <span>思考：{thinking ? `开启 (${settings.advancedReasoningEffort})` : '关闭'}</span>
      <span>图片：{advanced ? '允许' : '禁止'}</span>
      <button type="button" disabled={disabled || busy} onClick={() => void run()}
        className="ml-auto inline-flex items-center gap-2 text-[#165dff] disabled:opacity-50">
        {busy ? <LoaderCircle size={15} className="animate-spin" /> : <Radio size={15} />}
        {busy ? '测试中' : '测试已保存配置（计费）'}
      </button>
      {result && <div role="status" className="w-full break-words">{result}</div>}
    </div>
  );
}

export function AdminAiSettingsPanel() {
  const [settings, setSettings] = useState<AiSettings>({
    basicBaseUrl: 'https://api.deepseek.com',
    basicModel: 'deepseek-flash',
    basicDisplayName: 'aiseek',
    basicApiKey: '',
    basicContextLimit: 20,
    advancedBaseUrl: 'https://api.deepseek.com',
    advancedModel: 'deepseek-flash',
    advancedDisplayName: 'aiseek pro',
    advancedApiKey: '',
    advancedContextLimit: 20,
    systemPromptMain: '',
    systemPromptSide: '',
  });
  const [loaded, setLoaded] = useState(false);
  const [saved, setSaved] = useState<AiSettings>();
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');
  const [showBasicKey, setShowBasicKey] = useState(false);
  const [showAdvancedKey, setShowAdvancedKey] = useState(false);

  async function loadSettings() {
    setStatus('加载中...');
    try {
      const res = await fetch(`${serverBaseUrl}/admin/ai-settings`, { cache: 'no-store' });
      const data = (await res.json()) as { settings: AiSettings };
      if (!res.ok || !data.settings) throw new Error();
      setSettings(data.settings);
      setSaved(data.settings);
      setLoaded(true);
      setStatus('');
    } catch {
      setStatus('加载失败，请确认后端已启动');
    }
  }

  useEffect(() => {
    void loadSettings();
  }, []);

  async function saveSettings() {
    setSaving(true);
    setStatus('保存中...');
    try {
      const res = await fetch(`${serverBaseUrl}/admin/ai-settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      });
      const data = await res.json();
      if (!res.ok || !data.settings) throw new Error(data.message || '请检查配置');
      setSettings(data.settings);
      setSaved(data.settings);
      setShowBasicKey(false);
      setShowAdvancedKey(false);
      setStatus('保存成功');
    } catch (err) {
      setStatus(`保存失败：${err instanceof Error ? err.message : '请检查配置'}`);
    } finally {
      setSaving(false);
    }
  }

  if (!loaded) {
    return (
      <div className="space-y-4">
        <div className="text-sm text-[#86909c]">{status || '加载中...'}</div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2 text-xs text-[#4e5969]">
        新配对配置：<code className="break-all">{saved?.aiConfigVersion || '尚未切换'}</code>
        {saved !== settings && <span className="text-amber-700">未保存</span>}
      </div>
      {/* Basic AI */}
      <div className="rounded-xl border border-[#e5e6eb] bg-white p-5">
        <div className="mb-4 text-sm font-bold text-[#1d2129]">基础版 AI (Basic)</div>
        <div className="grid gap-4 md:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-xs text-[#86909c]">Base URL</span>
            <input
              type="text"
              value={settings.basicBaseUrl}
              onChange={(e) => setSettings((s) => ({ ...s, basicBaseUrl: e.target.value }))}
              className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm outline-none focus:border-[#1e80ff] focus:ring-2 focus:ring-blue-100"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs text-[#86909c]">Model</span>
            <input
              type="text"
              value={settings.basicModel}
              onChange={(e) => setSettings((s) => ({ ...s, basicModel: e.target.value }))}
              className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm outline-none focus:border-[#1e80ff] focus:ring-2 focus:ring-blue-100"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs text-[#86909c]">前台显示名</span>
            <input
              type="text"
              value={settings.basicDisplayName}
              onChange={(e) => setSettings((s) => ({ ...s, basicDisplayName: e.target.value }))}
              className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm outline-none focus:border-[#1e80ff] focus:ring-2 focus:ring-blue-100"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs text-[#86909c]">API Key</span>
            <div className="relative">
              <input
                type={showBasicKey ? 'text' : 'password'}
                value={settings.basicApiKey}
                onChange={(e) => setSettings((s) => ({ ...s, basicApiKey: e.target.value }))}
                className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 pr-16 text-sm outline-none focus:border-[#1e80ff] focus:ring-2 focus:ring-blue-100"
              />
              <button
                type="button"
                onClick={() => setShowBasicKey((v) => !v)}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded px-2 py-0.5 text-xs text-[#86909c] hover:bg-gray-100"
              >
                {showBasicKey ? '隐藏' : '显示'}
              </button>
            </div>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs text-[#86909c]">上下文条数</span>
            <input
              type="number"
              min={1}
              max={100}
              value={settings.basicContextLimit}
              onChange={(e) => setSettings((s) => ({ ...s, basicContextLimit: Number(e.target.value) || 20 }))}
              className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm outline-none focus:border-[#1e80ff] focus:ring-2 focus:ring-blue-100"
            />
          </label>
        </div>
        <Probe key={`basic-${saved?.aiConfigVersion}`} level="BASIC" settings={settings} disabled={saving || saved !== settings || !saved?.aiConfigVersion} />
      </div>

      {/* Advanced AI */}
      <div className="rounded-xl border border-[#e5e6eb] bg-white p-5">
        <div className="mb-4 text-sm font-bold text-[#1d2129]">高级版 AI (Advanced)</div>
        <div className="grid gap-4 md:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-xs text-[#86909c]">Base URL</span>
            <input
              type="text"
              value={settings.advancedBaseUrl}
              onChange={(e) => setSettings((s) => ({ ...s, advancedBaseUrl: e.target.value }))}
              className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm outline-none focus:border-[#1e80ff] focus:ring-2 focus:ring-blue-100"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs text-[#86909c]">Model</span>
            <input
              type="text"
              value={settings.advancedModel}
              onChange={(e) => setSettings((s) => ({ ...s, advancedModel: e.target.value }))}
              className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm outline-none focus:border-[#1e80ff] focus:ring-2 focus:ring-blue-100"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs text-[#86909c]">前台显示名</span>
            <input
              type="text"
              value={settings.advancedDisplayName}
              onChange={(e) => setSettings((s) => ({ ...s, advancedDisplayName: e.target.value }))}
              className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm outline-none focus:border-[#1e80ff] focus:ring-2 focus:ring-blue-100"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs text-[#86909c]">API Key</span>
            <div className="relative">
              <input
                type={showAdvancedKey ? 'text' : 'password'}
                value={settings.advancedApiKey}
                onChange={(e) => setSettings((s) => ({ ...s, advancedApiKey: e.target.value }))}
                className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 pr-16 text-sm outline-none focus:border-[#1e80ff] focus:ring-2 focus:ring-blue-100"
              />
              <button
                type="button"
                onClick={() => setShowAdvancedKey((v) => !v)}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded px-2 py-0.5 text-xs text-[#86909c] hover:bg-gray-100"
              >
                {showAdvancedKey ? '隐藏' : '显示'}
              </button>
            </div>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs text-[#86909c]">上下文条数</span>
            <input
              type="number"
              min={1}
              max={100}
              value={settings.advancedContextLimit}
              onChange={(e) => setSettings((s) => ({ ...s, advancedContextLimit: Number(e.target.value) || 20 }))}
              className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm outline-none focus:border-[#1e80ff] focus:ring-2 focus:ring-blue-100"
            />
          </label>
        </div>
        <Probe key={`advanced-${saved?.aiConfigVersion}`} level="ADVANCED" settings={settings} disabled={saving || saved !== settings || !saved?.aiConfigVersion} />
      </div>

      {/* System Prompts */}
      <div className="rounded-xl border border-[#e5e6eb] bg-white p-5">
        <div className="mb-4 text-sm font-bold text-[#1d2129]">系统提示词</div>
        <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-[#92600a]">
          以下为 AI 实际使用的完整系统提示词。角色 A、B 和两档 AI 共用各任务的提示词，系统不再追加角色或场景规则。保存后仅对新配对生效。
        </div>
        <div className="space-y-4">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-[#4e5969]">任务 1 完整系统提示词</span>
            <textarea
              value={settings.systemPromptMain}
              onChange={(e) => setSettings((s) => ({ ...s, systemPromptMain: e.target.value }))}
              rows={20}
              required
              className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm outline-none focus:border-[#1e80ff] focus:ring-2 focus:ring-blue-100"
            />
            {!settings.systemPromptMain.trim() && <span className="text-xs text-red-600">请填写任务 1 提示词</span>}
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-[#4e5969]">任务 2 完整系统提示词</span>
            <textarea
              value={settings.systemPromptSide}
              onChange={(e) => setSettings((s) => ({ ...s, systemPromptSide: e.target.value }))}
              rows={10}
              required
              className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm outline-none focus:border-[#1e80ff] focus:ring-2 focus:ring-blue-100"
            />
            {!settings.systemPromptSide.trim() && <span className="text-xs text-red-600">请填写任务 2 提示词</span>}
          </label>
        </div>
      </div>

      <div className="flex items-center gap-4">
        <button
          type="button"
          onClick={() => void saveSettings()}
          disabled={saving || !settings.systemPromptMain.trim() || !settings.systemPromptSide.trim()}
          className="rounded-lg bg-[#1e80ff] px-5 py-2 text-sm text-white hover:bg-[#1168e3] disabled:opacity-50"
        >
          {saving ? '保存中...' : '保存配置'}
        </button>
        {status ? (
          <span className={`text-sm ${status.includes('失败') ? 'text-red-500' : 'text-green-600'}`}>
            {status}
          </span>
        ) : null}
      </div>

      <div className="rounded-lg border border-blue-100 bg-blue-50 px-4 py-3 text-xs leading-5 text-[#4e5969]">
        本轮固定使用 DeepSeek 官方 deepseek-flash。模型参数、上下文和提示词在配对时锁定，密钥轮换即时生效。连通性测试不进入实验记录。
      </div>
    </div>
  );
}
