import { AiLevel, AiSettings } from '@prisma/client';
import { aiProfile, askFlash, inference, inferenceOptions, serverLevel, validateFlash } from './flash';

const settings = {
  basicApiKey: 'test-secret', advancedApiKey: 'test-secret',
  basicBaseUrl: 'https://api.deepseek.com', advancedBaseUrl: 'https://api.deepseek.com',
  basicModel: 'deepseek-flash', advancedModel: 'deepseek-flash',
  basicContextLimit: 20, advancedContextLimit: 20, systemPromptMain: 'main', systemPromptSide: 'side',
} as AiSettings;

describe('Flash intervention', () => {
  it('never sends implicit thinking or persists credentials in profiles', () => {
    expect(inferenceOptions('BASIC')).toEqual({ thinking: { type: 'disabled' }, temperature: 0.65 });
    expect(inferenceOptions('ADVANCED')).toEqual({ thinking: { type: 'enabled' }, reasoning_effort: 'high' });
    const profile = aiProfile(settings);
    expect(JSON.stringify(profile)).not.toContain('test-secret');
    expect(profile.id).toBe(aiProfile({ ...settings, basicApiKey: 'rotated' }).id);
    expect(profile.id).not.toBe(aiProfile({ ...settings, systemPromptSide: 'other' }).id);
    expect(() => validateFlash({ ...settings, basicBaseUrl: 'https://invalid.example' })).toThrow();
  });
  it.each(Array.from(['NONE','BASIC','ADVANCED','BASIC','BASIC','ADVANCED','ADVANCED','NONE','NONE'].entries()))('checks A%i', (i, level) => {
    const read = (value: string) => serverLevel({ experimentCondition: `A${i}`, aiCondition: value }, 1);
    if (level === 'NONE') expect(() => read(level)).toThrow();
    else expect(read(level)).toBe(level as AiLevel);
    expect(() => read(level === 'BASIC' ? 'ADVANCED' : 'BASIC')).toThrow();
  });
});

describe('DeepSeek SSE', () => {
  const original = global.fetch;
  afterEach(() => { global.fetch = original; });
  function request(frames: string) {
    global.fetch = jest.fn().mockResolvedValue(new Response(frames));
    const metadata = inference('ADVANCED', 'test');
    const onText = jest.fn();
    const promise = askFlash({ metadata, onText, startedAt: Date.now(), key: 'test',
      level: 'ADVANCED', messages: [], signal: new AbortController().signal, stream: true });
    return { promise, onText, metadata };
  }
  it('forwards only answer content, consumes the final usage chunk', async () => {
    const { promise, metadata, onText } = request([
      'data: {"choices":[{"delta":{"reasoning_content":"private"}}]}',
      'data: {"choices":[{"delta":{"content":"answer"},"finish_reason":"stop"}]}',
      'data: {"model":"deepseek-flash","usage":{"prompt_tokens":31,"completion_tokens":17,"completion_tokens_details":{"reasoning_tokens":12}}}',
      'data: [DONE]',
    ].join('\n\n'));
    await promise;
    expect(onText.mock.calls).toEqual([['answer']]);
    expect(metadata).toMatchObject({ reasoningTokens: 12, promptTokens: 31, completionTokens: 17 });
    expect(JSON.stringify(metadata)).not.toContain('private');
  });
  it.each(['data: {"choices":[{"delta":{"content":"partial"}}]}', 'data: [DONE]',
    'data: {"choices":[{"finish_reason":"length"}]}', 'data: {"error":{}}'])('rejects incomplete streams: %s', async frames => {
    await expect(request(frames).promise).rejects.toThrow();
  });
});
