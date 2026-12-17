import { BadRequestException } from '@nestjs/common';
import { AiLevel, AiSettings } from '@prisma/client';
import { createHash } from 'crypto';
import { experimentConditionDefinition, isExperimentCondition } from '../experiment/experiment-conditions';

export const flashBase = 'https://api.deepseek.com';
export const flashModel = 'deepseek-flash';
export const legacySettings = 'before-flash-20261215';

export function inferenceOptions(level: AiLevel) {
  return level === 'ADVANCED'
    ? { thinking: { type: 'enabled' }, reasoning_effort: 'high' }
    : { thinking: { type: 'disabled' }, temperature: 0.65 };
}

export function validateFlash(settings: AiSettings) {
  for (const tier of ['basic', 'advanced'] as const) {
    if (![flashBase, `${flashBase}/v1`].includes(settings[`${tier}BaseUrl`]?.replace(/\/$/, '')) ||
        settings[`${tier}Model`] !== flashModel) {
      throw new BadRequestException('本轮实验仅允许 DeepSeek 官方地址与 deepseek-flash');
    }
    const limit = settings[`${tier}ContextLimit`];
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new BadRequestException('上下文条数应为 1 至 100');
  }
}

export function requirePrompts(s: Pick<AiSettings, 'systemPromptMain' | 'systemPromptSide'>) {
  if (![s.systemPromptMain, s.systemPromptSide].every(p => typeof p === 'string' && p.trim())) {
    throw new BadRequestException('请填写任务 1 和任务 2 的完整系统提示词');
  }
}

export function promptEvidence(text: string, adminOnly: boolean) {
  return {
    promptAssemblyVersion: adminOnly ? 'admin_only_v2' : 'composed_v1',
    systemPromptSource: adminOnly ? 'admin' : 'legacy_composed',
    systemPromptHash: createHash('sha256').update(text, 'utf8').digest('hex'),
    systemPromptLength: Array.from(text).length,
  };
}

export function aiProfile(s: AiSettings, legacy = false) {
  validateFlash(s);
  if (!legacy) requirePrompts(s);
  // Only this allowlist may be frozen. API credentials are rotated independently.
  const settings = {
    basicBaseUrl: s.basicBaseUrl, advancedBaseUrl: s.advancedBaseUrl,
    basicModel: s.basicModel, advancedModel: s.advancedModel,
    basicContextLimit: s.basicContextLimit, advancedContextLimit: s.advancedContextLimit,
    basicDisplayName: s.basicDisplayName, advancedDisplayName: s.advancedDisplayName,
    systemPromptMain: s.systemPromptMain, systemPromptSide: s.systemPromptSide,
    basicThinking: false, advancedThinking: true, advancedReasoningEffort: 'high',
    ...(!legacy ? { promptAssemblyVersion: 'admin_only_v2' } : {}),
  };
  const id = (legacy ? 'flash-v1-' : 'flash-v2-') + createHash('sha256').update(JSON.stringify(settings)).digest('hex').slice(0, 24);
  return { id, settings };
}

export function serverLevel(snapshot: Record<string, unknown>, index: number) {
  const condition = snapshot.experimentCondition;
  const states = snapshot.segmentAiStates as Record<string, unknown> | undefined;
  const segment = states?.[String((index + 1) / 2)];
  const level = isExperimentCondition(condition)
    ? experimentConditionDefinition(condition).aiCondition
    : segment ?? snapshot.aiCondition;
  if (snapshot.aiEnabled === false || snapshot.aiCondition === 'NONE' ||
      (level !== 'BASIC' && level !== 'ADVANCED') ||
      (isExperimentCondition(condition) && (snapshot.aiCondition !== level || (states && segment !== level))) ||
      (snapshot.experimentMode === 'formal' && !isExperimentCondition(condition))) {
    throw new BadRequestException('实验条件不提供 AI 或档位不一致');
  }
  return level;
}

export function inference(level: AiLevel, version: string) {
  return {
    provider: 'deepseek', aiConfigVersion: version, requestedModel: flashModel,
    thinkingEnabled: level === 'ADVANCED', reasoningEffort: level === 'ADVANCED' ? 'high' : null,
    responseModel: null as string | null, reasoningTokens: null as number | null,
    promptTokens: null as number | null, completionTokens: null as number | null,
    firstContentLatencyMs: null as number | null,
  };
}

export type Inference = ReturnType<typeof inference> & Partial<ReturnType<typeof promptEvidence>>;

export function captureUsage(meta: Inference, frame: any) {
  const usage = frame?.usage;
  if (typeof frame?.model === 'string') meta.responseModel = frame.model;
  if (Number.isInteger(usage?.prompt_tokens)) meta.promptTokens = usage.prompt_tokens;
  if (Number.isInteger(usage?.completion_tokens)) meta.completionTokens = usage.completion_tokens;
  const reasoning = usage?.completion_tokens_details?.reasoning_tokens ?? usage?.reasoning_tokens;
  if (Number.isInteger(reasoning)) meta.reasoningTokens = reasoning;
}

export async function askFlash(input: {
  level: AiLevel; key: string; messages: unknown[]; signal: AbortSignal;
  metadata: Inference; onText: (text: string) => void; startedAt: number;
  stream: boolean; probe?: boolean;
}) {
  const { level, key, signal, metadata, onText, stream } = input;
  if (!key) throw new BadRequestException('模型未配置，请联系研究员');
  const response = await fetch(`${flashBase}/chat/completions`, {
    method: 'POST', signal, redirect: 'error',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: flashModel, stream, ...inferenceOptions(level), messages: input.messages,
      ...(stream ? { stream_options: { include_usage: true } } : {}),
      ...(input.probe ? { max_tokens: 2048 } : {}),
    }),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new BadRequestException(`上游模型请求失败（HTTP ${response.status}）`);
  }
  let stop = false;
  const consume = (frame: any) => {
    if (frame?.error) throw new BadRequestException('模型返回错误');
    captureUsage(metadata, frame);
    const choice = frame?.choices?.[0];
    const text = (stream ? choice?.delta : choice?.message)?.content;
    if (typeof text === 'string' && text) {
      if (text.trim()) metadata.firstContentLatencyMs ??= Date.now() - input.startedAt;
      onText(text);
    }
    if (choice?.finish_reason) {
      if (choice.finish_reason !== 'stop') throw new BadRequestException('模型回答未完整生成');
      stop = true;
    }
  };
  if (!stream) {
    consume(await response.json());
  } else {
    if (!response.body) throw new BadRequestException('模型未返回响应流');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let tail = '';
    let done = false;
    try {
      while (!done) {
        const chunk = await reader.read();
        signal.throwIfAborted();
        tail += decoder.decode(chunk.value, { stream: !chunk.done });
        const lines = tail.split('\n');
        tail = chunk.done ? '' : lines.pop()!;
        for (const line of lines) {
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (payload === '[DONE]') { done = true; break; }
          let frame: unknown;
          try { frame = JSON.parse(payload); } catch { throw new BadRequestException('模型响应格式异常'); }
          consume(frame);
        }
        if (chunk.done) break;
      }
      if (!done) throw new BadRequestException('模型响应中断');
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  }
  signal.throwIfAborted();
  if (!stop || metadata.firstContentLatencyMs === null) throw new BadRequestException('模型未返回完整正文');
}
