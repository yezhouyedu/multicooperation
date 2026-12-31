'use client';
import { meeting13 as cards } from '@/content/meeting-13';
import { participantFetch } from '@/lib/participant-fetch';

import { ClipboardEvent, KeyboardEvent, memo, useEffect, useMemo, useRef, useState } from 'react';
import imageCompression from 'browser-image-compression';
import { Camera } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

type Message = {
  id: string;
  streamId?: string;
  role: 'user' | 'assistant';
  text: string;
  attachments?: string[];
};

type FollowUpTarget = {
  messageId: string;
  preview: string;
  fullText: string;
};

type Props = {
  sessionCode: string;
  participantId?: string;
  role: 'A' | 'B';
  accent: 'blue' | 'purple';
  contextType?: 'main' | 'side';
  companyId?: string;
  taskAssignmentId?: string;
  sideTaskPlanId?: string;
  phase?: 'practice' | 'formal';
  segmentIndex?: number;
  meeting13?: boolean;
  aiLevel?: 'BASIC' | 'ADVANCED';
  disabledReason?: string;
  onScreenshot?: () => void;
};

type StreamStartChunk = {
  type: 'start';
  requestId: string;
};

type StreamDeltaChunk = {
  type: 'delta';
  delta: string;
};

type StreamDoneChunk = {
  type: 'done';
  messageId: string;
  createdAt: string;
  reply: string;
  mode: 'mock' | 'provider';
};

type StreamErrorChunk = {
  type: 'error';
  message: string;
};

type StreamChunk = StreamStartChunk | StreamDeltaChunk | StreamDoneChunk | StreamErrorChunk;

const serverBaseUrl = process.env.NEXT_PUBLIC_SERVER_BASE_URL ?? 'http://localhost:3001';

function buildPreview(text: string) {
  return text.replace(/\s+/g, ' ').trim().slice(0, 80);
}

function ThinkingIndicator() {
  return (
    <div className="flex items-center gap-2 text-sm text-[#667085]">
      <div className="flex items-center gap-1">
        <span className="h-2 w-2 animate-bounce rounded-full bg-[#60a5fa] [animation-delay:-0.2s]" />
        <span className="h-2 w-2 animate-bounce rounded-full bg-[#60a5fa] [animation-delay:-0.1s]" />
        <span className="h-2 w-2 animate-bounce rounded-full bg-[#60a5fa]" />
      </div>
      <span className="animate-pulse">正在等待回复</span>
    </div>
  );
}

function MarkdownMessage({ text, isUser }: { text: string; isUser: boolean }) {
  return (
    <div
      className={`max-w-none cursor-text select-text text-sm [overflow-wrap:anywhere] [user-select:text] ${
        isUser ? 'text-white' : 'text-[#334155]'
      }`}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: ({ children }) => <h1 className="mb-2 text-base font-bold">{children}</h1>,
          h2: ({ children }) => <h2 className="mb-2 text-[15px] font-bold">{children}</h2>,
          h3: ({ children }) => <h3 className="mb-1.5 text-sm font-bold">{children}</h3>,
          p: ({ children }) => <p className="mb-2 leading-7 last:mb-0">{children}</p>,
          ul: ({ children }) => <ul className="mb-2 list-disc space-y-1 pl-5">{children}</ul>,
          ol: ({ children }) => <ol className="mb-2 list-decimal space-y-1 pl-5">{children}</ol>,
          li: ({ children }) => <li className="leading-7">{children}</li>,
          strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
          a: ({ href, children }) => (
            <a
              href={href}
              target="_blank"
              rel="noreferrer"
              className={
                isUser
                  ? 'underline decoration-white/50 underline-offset-2'
                  : 'text-[#1e80ff] underline underline-offset-2'
              }
            >
              {children}
            </a>
          ),
          code: ({ children, className }) =>
            className ? (
              <code className={className}>{children}</code>
            ) : (
              <code
                className={`rounded px-1.5 py-0.5 text-[12px] ${
                  isUser ? 'bg-white/16 text-white' : 'bg-[#f2f3f5] text-[#1d2129]'
                }`}
              >
                {children}
              </code>
            ),
          pre: ({ children }) => (
            <pre
              className={`mb-2 max-w-full overflow-x-auto rounded-2xl px-3 py-3 text-[12px] leading-6 ${
                isUser ? 'bg-white/12 text-white' : 'bg-[#0f172a] text-slate-100'
              }`}
            >
              {children}
            </pre>
          ),
          blockquote: ({ children }) => (
            <blockquote
              className={`mb-2 border-l-4 pl-3 italic ${
                isUser ? 'border-white/40 text-white/90' : 'border-[#bfd4ff] text-[#4e5969]'
              }`}
            >
              {children}
            </blockquote>
          ),
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}

const MemoizedMarkdownMessage = memo(
  MarkdownMessage,
  (prev, next) => prev.text === next.text && prev.isUser === next.isUser,
);
MemoizedMarkdownMessage.displayName = 'MemoizedMarkdownMessage';

function MessageActions({
  visible,
  onCopy,
  onRetry,
  onFollowUp,
}: {
  visible: boolean;
  onCopy?: () => void;
  onRetry?: () => void;
  onFollowUp?: () => void;
}) {
  if (!visible) return null;
  return (
    <div className="mt-2 flex select-none flex-wrap gap-2 text-xs">
      {onCopy ? (
        <button
          type="button"
          onMouseDown={(event) => event.preventDefault()}
          onClick={onCopy}
          className="rounded-full border border-[#d9dee7] bg-white px-3 py-1 text-[#4e5969] hover:bg-[#f7f8fa]"
        >
          复制
        </button>
      ) : null}
      {onRetry ? (
        <button
          type="button"
          onMouseDown={(event) => event.preventDefault()}
          onClick={onRetry}
          className="rounded-full border border-[#d9dee7] bg-white px-3 py-1 text-[#4e5969] hover:bg-[#f7f8fa]"
        >
          重新生成
        </button>
      ) : null}
      {onFollowUp ? (
        <button
          type="button"
          onMouseDown={(event) => event.preventDefault()}
          onClick={onFollowUp}
          className="rounded-full border border-[#d9dee7] bg-white px-3 py-1 text-[#4e5969] hover:bg-[#f7f8fa]"
        >
          继续追问
        </button>
      ) : null}
    </div>
  );
}

type MessageRowProps = {
  message: Message;
  previousUser: Message | null;
  isStreaming: boolean;
  showSlowNotice: boolean;
  copiedKind?: 'selection' | 'message';
  isDisabled: boolean;
  bubbleClass: string;
  onCopy: (message: Message) => void;
  onRetry: (message: Message) => void;
  onFollowUp: (message: Message) => void;
  onSelectionStart: () => void;
};

const AiMessageRow = memo(function AiMessageRow({
  message,
  previousUser,
  isStreaming,
  showSlowNotice,
  copiedKind,
  isDisabled,
  bubbleClass,
  onCopy,
  onRetry,
  onFollowUp,
  onSelectionStart,
}: MessageRowProps) {
  const isUserMessage = message.role === 'user';
  const showThinking = isStreaming && !message.text;

  return (
    <div className={`flex min-w-0 items-start gap-3 ${isUserMessage ? 'flex-row-reverse' : ''}`}>
      <div
        className={`flex h-8 w-8 shrink-0 select-none items-center justify-center rounded-full text-xs shadow-sm ${
          isUserMessage
            ? 'border border-gray-300 bg-white text-gray-500'
            : 'bg-gradient-to-br from-cyan-500 to-blue-600 text-white'
        }`}
      >
        {isUserMessage ? '我' : 'AI'}
      </div>
      <div
        data-ai-message-id={message.id}
        className={`flex min-w-0 flex-col ${isUserMessage ? 'max-w-[85%] items-end' : 'w-full max-w-none items-start'}`}
      >
        <div
          className={
            isUserMessage
              ? `w-full rounded-3xl rounded-tr-md border p-4 text-sm leading-relaxed text-white shadow-sm ${bubbleClass}`
              : 'w-full min-w-0 px-1 py-1 text-sm leading-relaxed text-gray-700'
          }
        >
          {message.attachments?.length ? (
            <div className="mb-3 select-none">
              <div className={`mb-2 text-xs font-semibold ${isUserMessage ? 'text-white/85' : 'text-[#86909c]'}`}>
                本轮参考图片
              </div>
              <div className="flex flex-wrap gap-2">
                {message.attachments.map((item, imageIndex) => (
                  <img
                    key={`${message.id}-${imageIndex}`}
                    src={item}
                    alt={`attachment-${imageIndex}`}
                    className="h-24 w-24 rounded-2xl border border-white/20 object-cover"
                  />
                ))}
              </div>
            </div>
          ) : null}

          {showThinking ? <ThinkingIndicator /> : null}
          {message.text ? (
            <article
              data-ai-message-content-id={message.id}
              data-ai-stream={message.streamId}
              className={`ai-message-copy-surface block min-w-0 cursor-text select-text [user-select:text] ${
                isUserMessage ? '' : 'w-full max-w-none'
              }`}
              onMouseDown={onSelectionStart}
              onPointerDown={onSelectionStart}
              onSelect={onSelectionStart}
            >
              <MemoizedMarkdownMessage text={message.text} isUser={isUserMessage} />
            </article>
          ) : null}
          {showSlowNotice ? (
            <div className="mt-3 select-none rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-700">
              AI 正在生成，可能需要较长时间，请先继续阅读材料或填写任务表。
            </div>
          ) : null}
        </div>

        {message.role === 'assistant' ? (
          <MessageActions
            visible={!isStreaming}
            onCopy={message.text ? () => onCopy(message) : undefined}
            onRetry={previousUser && !isDisabled ? () => onRetry(previousUser) : undefined}
            onFollowUp={message.text && !isDisabled ? () => onFollowUp(message) : undefined}
          />
        ) : null}

        {copiedKind ? (
          <div className="mt-2 select-none text-xs text-[#1e80ff]">
            {copiedKind === 'selection' ? '已复制选中内容' : '已复制本条回复'}
          </div>
        ) : null}
      </div>
    </div>
  );
}, areMessageRowsEqual);
AiMessageRow.displayName = 'AiMessageRow';

function areMessageRowsEqual(prev: MessageRowProps, next: MessageRowProps) {
  return (
    prev.message.id === next.message.id &&
    prev.message.role === next.message.role &&
    prev.message.text === next.message.text &&
    prev.message.attachments === next.message.attachments &&
    prev.previousUser?.id === next.previousUser?.id &&
    prev.previousUser?.text === next.previousUser?.text &&
    prev.previousUser?.attachments === next.previousUser?.attachments &&
    prev.isStreaming === next.isStreaming &&
    prev.showSlowNotice === next.showSlowNotice &&
    prev.copiedKind === next.copiedKind &&
    prev.isDisabled === next.isDisabled &&
    prev.bubbleClass === next.bubbleClass
  );
}

export function AiChatPanel({
  sessionCode,
  participantId = 'preview-participant',
  role,
  accent,
  meeting13,
  contextType = 'main',
  companyId,
  taskAssignmentId,
  sideTaskPlanId,
  phase = 'formal',
  segmentIndex = 0,
  aiLevel = 'BASIC',
  disabledReason,
  onScreenshot,
}: Props) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [copiedMessage, setCopiedMessage] = useState<{ id: string; kind: 'selection' | 'message' } | null>(null);
  const [streamingMessageId, setStreamingMessageId] = useState<string | null>(null);
  const [slowStreamingMessageId, setSlowStreamingMessageId] = useState<string | null>(null);
  const [lastSubmittedText, setLastSubmittedText] = useState('');
  const [lastSubmittedAttachments, setLastSubmittedAttachments] = useState<string[]>([]);
  const [followUpTarget, setFollowUpTarget] = useState<FollowUpTarget | null>(null);
  const messageListRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const imageEnabled = aiLevel === 'ADVANCED';
  const isDisabled = Boolean(disabledReason);
  const abortRef = useRef<AbortController | null>(null);
  const stickToBottom = useRef(true);
  const selectingTextRef = useRef(false);
  const selectedAiTextRef = useRef<{ messageId: string; text: string } | null>(null);

  const accentClass = useMemo(
    () =>
      accent === 'blue'
        ? {
            button: 'bg-[#1e80ff] hover:bg-[#1168e3]',
            bubble: 'bg-[linear-gradient(135deg,#3b82f6_0%,#1e6bff_100%)] border-[#1168e3]',
            softTag: 'border-[#bfdbfe] bg-[#eff6ff] text-[#1d4ed8]',
          }
        : {
            button: 'bg-[linear-gradient(135deg,#8b5cf6_0%,#7c3aed_100%)] hover:brightness-110',
            bubble: 'bg-[linear-gradient(135deg,#8b5cf6_0%,#7c3aed_100%)] border-purple-600',
            softTag: 'border-[#ddd6fe] bg-[#f5f3ff] text-[#6d28d9]',
          },
    [accent],
  );

  useEffect(() => {
    const messageList = messageListRef.current;
    if (!messageList || !stickToBottom.current) return;
    if (selectingTextRef.current || window.getSelection()?.toString()) return;
    messageList.scrollTop = messageList.scrollHeight;
  }, [messages, sending, streamingMessageId]);

  useEffect(() => {
    function currentAiSelection() {
      const selection = window.getSelection();
      const text = selection?.toString().trim();
      if (!selection || selection.rangeCount === 0 || !text) return null;
      const anchor = selection.anchorNode;
      const focus = selection.focusNode;
      const anchorElement = anchor instanceof Element ? anchor : anchor?.parentElement;
      const focusElement = focus instanceof Element ? focus : focus?.parentElement;
      const anchorContainer = anchorElement?.closest<HTMLElement>('[data-ai-message-content-id]');
      const focusContainer = focusElement?.closest<HTMLElement>('[data-ai-message-content-id]');
      if (!anchorContainer || !focusContainer || anchorContainer !== focusContainer) return null;
      const messageId = anchorContainer.dataset.aiMessageContentId;
      return messageId ? { messageId, text } : null;
    }

    function syncSelectionState() {
      const selected = currentAiSelection();
      selectingTextRef.current = Boolean(selected);
      if (selected) {
        selectedAiTextRef.current = selected;
      }
    }

    function endSelection() {
      window.setTimeout(syncSelectionState, 0);
    }

    document.addEventListener('selectionchange', syncSelectionState);
    window.addEventListener('mouseup', endSelection);
    window.addEventListener('pointerup', endSelection);
    window.addEventListener('blur', endSelection);
    return () => {
      document.removeEventListener('selectionchange', syncSelectionState);
      window.removeEventListener('mouseup', endSelection);
      window.removeEventListener('pointerup', endSelection);
      window.removeEventListener('blur', endSelection);
    };
  }, []);

  useEffect(() => {
    if (!streamingMessageId) {
      setSlowStreamingMessageId(null);
      return;
    }
    setSlowStreamingMessageId(null);
    const timer = window.setTimeout(() => setSlowStreamingMessageId(streamingMessageId), 10000);
    return () => window.clearTimeout(timer);
  }, [streamingMessageId]);

  useEffect(() => {
    let stale = false;
    stickToBottom.current = true;
    async function loadHistory() {
      setLoading(true);
      setError('');
      try {
        const params = new URLSearchParams({
          sessionCode,
          participantId,
          contextType,
          phase,
          segmentIndex: String(segmentIndex),
        });
        if (contextType === 'main' && companyId) {
          params.set('companyId', companyId);
        }
        const res = await participantFetch(`${serverBaseUrl}/ai/history?${params.toString()}`, { cache: 'no-store' });
        const data = (await res.json()) as { ok: boolean; messages: Message[] };
        if (!stale && !abortRef.current) setMessages((data.messages ?? []).map((message) => ({ ...message, attachments: message.attachments?.map((url) => url.startsWith('/ai/attachment?') ? `${serverBaseUrl}${url}` : url) })));
      } catch {
        setError('AI 历史记录加载失败');
      } finally {
        setLoading(false);
      }
    }

    void loadHistory();
    return () => { stale = true; };
  }, [sessionCode, participantId, contextType, companyId, phase, segmentIndex]);

  async function fileToDataUrl(file: File) {
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  async function handleFiles(files: FileList | File[] | null) {
    if (isDisabled || !imageEnabled || !files?.length) return;
    const picked = Array.from(files).slice(0, 3 - attachments.length);
    const results = await Promise.all(
      picked.map(async (file) => {
        const compressed = await imageCompression(file, {
          maxSizeMB: 0.2,
          maxWidthOrHeight: 1024,
          useWebWorker: true,
        });
        return fileToDataUrl(compressed);
      }),
    );
    setAttachments((prev) => [...prev, ...results].slice(0, 3));
  }

  async function readStreamChunks(response: Response, assistantMessageId: string, sent: number) {
    if (!response.body) throw new Error('流式响应为空');
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let frame = 0;
    let pending = '';
    let first = true;
    let requestId = '';
    let completed = false;
    const flush = () => {
      frame = 0;
      const text = pending;
      pending = '';
      if (text) setMessages(prev => prev.map(m => m.id === assistantMessageId ? { ...m, text: m.text + text } : m));
    };
    const measure = (received: number) => {
      const list = messageListRef.current;
      if (!list || !requestId) return;
      // A stream can start with a Markdown delimiter, or React may still be
      // committing a long answer. Never count a placeholder as visible text.
      const sample = () => {
        if (!list.isConnected || performance.now() - sent >= 3600000) return;
        const later = () => { window.setTimeout(sample, 250); };
        if (document.hidden) return later();
        const last = list.querySelector<HTMLElement>(`[data-ai-stream="${assistantMessageId}"]`);
        if (!last?.textContent?.trim()) {
          if (performance.now() - received < 5000) requestAnimationFrame(sample);
          else if (last) later();
          return;
        }
        const box = last.getBoundingClientRect();
        const view = list.getBoundingClientRect();
        const left = Math.max(0, view.left, box.left), right = Math.min(innerWidth, view.right, box.right);
        const top = Math.max(0, view.top, box.top), bottom = Math.min(innerHeight, view.bottom, box.bottom);
        if (right <= left || bottom <= top ||
            !last.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2))) return later();
        const now = performance.now();
        const report = () => participantFetch(`${serverBaseUrl}/ai/first-visible`, {
          method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ requestId, sessionCode, participantId,
            firstVisibleLatencyMs: Math.round(now - sent), renderLatencyMs: Math.round(now - received) }),
        }).then(r => r.ok).catch(() => false);
        void report().then(ok => { if (!ok) window.setTimeout(report, 1000); });
      };
      requestAnimationFrame(() => requestAnimationFrame(sample));
    };
    try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) continue;
        const chunk = JSON.parse(line) as StreamChunk;
        if (chunk.type === 'start') requestId = chunk.requestId;
        else if (chunk.type === 'delta') {
          pending += chunk.delta;
          if (first && pending.trim()) {
            first = false;
            flush();
            measure(performance.now());
          } else if (!first && !frame) frame = requestAnimationFrame(flush);
        } else if (chunk.type === 'done') {
          completed = true;
          cancelAnimationFrame(frame);
          pending = '';
          setMessages((prev) =>
            prev.map((message) =>
              message.id === assistantMessageId ? { ...message, id: chunk.messageId, text: chunk.reply } : message,
            ),
          );
          setStreamingMessageId(null);
          if (contextType === 'main') {
            window.dispatchEvent(new CustomEvent('timestamp-anchor', { detail: { anchorType: 'ai_response_end' } }));
          }
        } else if (chunk.type === 'error') throw new Error(chunk.message);
      }
    }
    if (!completed) throw new Error('响应流中断');
    } finally {
      cancelAnimationFrame(frame);
      reader.releaseLock();
    }
  }

  async function submitMessage(nextText?: string, nextAttachments?: string[]) {
    if (isDisabled || abortRef.current) return;
    const sent = performance.now();
    stickToBottom.current = true;
    const trimmed = (nextText ?? input).trim();
    const draftAttachments = nextAttachments ?? attachments;
    if (!trimmed && draftAttachments.length === 0) return;

    const activeFollowUp = followUpTarget;
    const userMessage: Message = {
      id: `user-${Date.now()}`,
      role: 'user',
      text: trimmed || '（发送了图片）',
      attachments: draftAttachments,
    };
    const assistantMessageId = `assistant-stream-${Date.now()}`;

    setMessages((prev) => [...prev, userMessage, { id: assistantMessageId, streamId: assistantMessageId, role: 'assistant', text: '' }]);
    setInput('');
    setAttachments([]);
    setSending(true);
    setError('');
    setStreamingMessageId(assistantMessageId);
    setLastSubmittedText(trimmed);
    setLastSubmittedAttachments(draftAttachments);
    setFollowUpTarget(null);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const response = await participantFetch(`${serverBaseUrl}/ai/chat-stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          sessionCode,
          participantId,
          role,
          message: trimmed,
          attachments: draftAttachments,
          contextType,
          companyId,
          taskAssignmentId,
          sideTaskPlanId,
          phase,
          segmentIndex,
          aiLevel,
          followUpContext: activeFollowUp?.fullText,
        }),
      });

      await readStreamChunks(response, assistantMessageId, sent);
      window.dispatchEvent(
        new CustomEvent('practice-tutorial-event', {
          detail: { type: contextType === 'side' ? 'sidetask_ai' : 'ai_message' },
        }),
      );
    } catch (err) {
      if (contextType === 'main') window.dispatchEvent(new CustomEvent('timestamp-anchor', { detail: { anchorType: 'ai_response_end' } }));
      const message = controller.signal.aborted ? '已停止生成' : err instanceof Error && err.message ? err.message : 'AI 请求失败';
      setError(message);
      setMessages((prev) =>
        prev.map((item) =>
          item.id === assistantMessageId
            ? {
                ...item,
                text: `${item.text}\n\n**${controller.signal.aborted ? '已停止生成' : '本次回复未完整生成'}**`,
              }
            : item,
        ),
      );
      setStreamingMessageId(null);
    } finally {
      abortRef.current = null;
      setSending(false);
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (isDisabled) return;
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void submitMessage();
    }
  }

  function onPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    if (isDisabled) return;
    if (!imageEnabled) return;
    const items = event.clipboardData?.items;
    if (!items) return;

    const imageFiles: File[] = [];
    for (let i = 0; i < items.length; i += 1) {
      if (items[i].type.startsWith('image/')) {
        const file = items[i].getAsFile();
        if (file) imageFiles.push(file);
      }
    }

    if (imageFiles.length === 0) return;
    event.preventDefault();
    void handleFiles(imageFiles);
  }

  function getSelectedTextInMessage(messageId: string) {
    const selection = window.getSelection();
    const selectedText = selection?.toString().trim();
    if (!selection || !selectedText || selection.rangeCount === 0) {
      return selectedAiTextRef.current?.messageId === messageId ? selectedAiTextRef.current.text : '';
    }
    const container = document.querySelector(`[data-ai-message-content-id="${messageId}"]`);
    if (!container) return selectedAiTextRef.current?.messageId === messageId ? selectedAiTextRef.current.text : '';
    const range = selection.getRangeAt(0);
    const anchorInside = selection.anchorNode ? container.contains(selection.anchorNode) : false;
    const focusInside = selection.focusNode ? container.contains(selection.focusNode) : false;
    if (anchorInside && focusInside && range.intersectsNode(container)) return selectedText;
    return selectedAiTextRef.current?.messageId === messageId ? selectedAiTextRef.current.text : '';
  }

  async function copyMessage(text: string, messageId: string) {
    const selectedText = getSelectedTextInMessage(messageId);
    const copyText = selectedText || text;
    const kind = selectedText ? 'selection' : 'message';
    await navigator.clipboard.writeText(copyText);
    setCopiedMessage({ id: messageId, kind });
    window.setTimeout(
      () => setCopiedMessage((current) => (current?.id === messageId && current.kind === kind ? null : current)),
      1200,
    );
  }

  function startFollowUp(message: Message) {
    if (isDisabled) return;
    setFollowUpTarget({
      messageId: message.id,
      preview: buildPreview(message.text),
      fullText: message.text,
    });
    inputRef.current?.focus();
  }

  return (
    <div data-meeting13-streaming={meeting13&&streamingMessageId?'true':undefined} className="flex h-full min-h-0 flex-col overflow-hidden">
      <div
        ref={messageListRef}
        onScroll={event => {
          const list = event.currentTarget;
          stickToBottom.current = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
        }}
        className="no-scrollbar flex-1 overflow-y-auto bg-[radial-gradient(circle_at_top,_rgba(30,128,255,0.08),_transparent_34%),linear-gradient(180deg,#f8fafc_0%,#f2f4f7_100%)] p-5"
      >
        {loading ? <div className="text-sm text-[#86909c]">AI 历史记录加载中...</div> : null}
        <div className="flex flex-col gap-6">
          {!loading && (meeting13 || messages.length === 0) ? (
            <div className="rounded-3xl border border-[#e5e6eb] bg-white/96 p-4 text-sm leading-7 text-[#4e5969] shadow-sm backdrop-blur-sm">
              {meeting13 ? cards[contextType==='side' ? imageEnabled?'sideADVANCED':'sideBASIC' : imageEnabled?'mainADVANCED':'mainBASIC'].map((line,i)=><p key={i}>{line}</p>) : 'AI助手可以帮你处理和分析资料。'}
            </div>
          ) : null}

          {messages.map((message, index) => {
            const previousUser = message.role === 'assistant' ? messages[index - 1] : null;
            const isStreaming = streamingMessageId === message.id;
            const showSlowNotice = slowStreamingMessageId === message.id;
            return (
              <AiMessageRow
                key={message.id}
                message={message}
                previousUser={previousUser}
                isStreaming={isStreaming}
                showSlowNotice={showSlowNotice}
                copiedKind={copiedMessage?.id === message.id ? copiedMessage.kind : undefined}
                isDisabled={isDisabled}
                bubbleClass={accentClass.bubble}
                onCopy={(item) => void copyMessage(item.text, item.id)}
                onRetry={(item) => void submitMessage(item.text, item.attachments)}
                onFollowUp={startFollowUp}
                onSelectionStart={() => {
                  selectingTextRef.current = true;
                }}
              />
            );
          })}
        </div>
      </div>

      <div className="relative border-t border-[#e5e6eb] bg-white p-3">
        {error ? (
          <div className="mb-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-500">
            {error}
            {lastSubmittedText || lastSubmittedAttachments.length > 0 ? (
              <button
                type="button"
                onClick={() => void submitMessage(lastSubmittedText, lastSubmittedAttachments)}
                className="ml-3 rounded-full border border-red-200 bg-white px-3 py-1 text-red-500"
              >
                重试
              </button>
            ) : null}
          </div>
        ) : null}

        {disabledReason ? (
          <div className="mb-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-[#4e5969]">
            {disabledReason}
          </div>
        ) : null}

        {followUpTarget ? (
          <div className={`mb-2 flex items-center justify-between gap-3 rounded-2xl border px-3 py-2 text-xs ${accentClass.softTag}`}>
            <div className="min-w-0">
              <div className="font-semibold">正在追问上一条回答</div>
              <div className="truncate opacity-80">{followUpTarget.preview}</div>
            </div>
            <button
              type="button"
              onClick={() => setFollowUpTarget(null)}
              className="shrink-0 rounded-full border border-current/20 px-2 py-0.5 text-[11px]"
            >
              取消
            </button>
          </div>
        ) : null}

        {attachments.length > 0 ? (
          <div className="mb-2">
            <div className="mb-2 text-xs font-semibold text-[#86909c]">待发送图片</div>
            <div className="flex flex-wrap gap-2">
              {attachments.map((src, index) => (
                <div key={`att-${index}`} className="group relative h-20 w-20 shrink-0">
                  <img
                    src={src}
                    alt={`附件 ${index + 1}`}
                    className="h-full w-full rounded-2xl border border-gray-200 object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== index))}
                    className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-red-500 text-xs text-white opacity-0 transition group-hover:opacity-100"
                    title="移除"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        <div className="flex items-end gap-2">
          {imageEnabled && onScreenshot ? (
            <button
              type="button"
              onClick={isDisabled ? undefined : onScreenshot}
              disabled={isDisabled}
              className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-gray-400 transition hover:bg-purple-50 hover:text-purple-500 disabled:cursor-not-allowed disabled:opacity-45"
              title="点击使用截图功能"
            >
              <Camera size={18} />
            </button>
          ) : imageEnabled ? (
            <button
              type="button"
              disabled
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gray-100 text-gray-400 opacity-45"
              title="当前区域不支持站内截图"
            >
              <Camera size={18} />
            </button>
          ) : null}
          <div className="flex flex-1 items-center rounded-2xl border border-gray-200 bg-gray-50 p-1.5 transition-all focus-within:border-purple-300 focus-within:bg-white focus-within:ring-2 focus-within:ring-purple-100">
            <textarea
              ref={inputRef}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={onKeyDown}
              onPaste={onPaste}
              disabled={isDisabled}
              data-tutorial-anchor="ai-input"
              placeholder={
                disabledReason
                  ? ''
                  : followUpTarget
                  ? '继续写你的追问，发送时不会复制整段原回答...'
                  : imageEnabled
                    ? '输入问题，或截图/粘贴图片让 AI 辅助分析...'
                    : '输入问题，让 AI 帮你整理判断...'
              }
              className="no-scrollbar h-9 w-full resize-none bg-transparent p-2 text-sm leading-6 outline-none disabled:cursor-not-allowed disabled:text-[#86909c]"
            />
          </div>
          {sending ? (
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="flex h-10 min-w-10 shrink-0 items-center justify-center rounded-full border border-red-200 bg-red-50 px-3 text-sm font-semibold text-red-500 shadow-sm"
            >
              停止
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => void submitMessage()}
            disabled={sending || isDisabled}
            className={`flex h-10 min-w-10 shrink-0 items-center justify-center rounded-full px-3 text-sm font-semibold text-white shadow-sm disabled:opacity-50 ${accentClass.button}`}
          >
            发送
          </button>
        </div>
      </div>
    </div>
  );
}
