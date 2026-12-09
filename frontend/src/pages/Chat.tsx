/**
 * 虹启智AI指挥中心 - AI 对话页 (SSE 流式 + 工具调用)
 * 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹
 */

import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Send, Trash2, Settings, Sparkles, Wrench, ChevronDown } from 'lucide-react';
import { useAppStore } from '../stores/app';
import { chatStream } from '../services/api';
import type { Message, Session } from '../types';

interface ToolCallEvent {
  name?: string;
  args?: string;
  result?: string;
}

function RenderMessage({ content, isStreaming }: { content: string; isStreaming?: boolean }) {
  // 简化渲染：代码块 + 文本
  const parts = content.split(/(```[\s\S]*?```|```)/);
  return (
    <div className="markdown-body text-sm leading-7">
      {parts.map((p, i) => {
        if (p.startsWith('```')) {
          const inner = p.replace(/^```\w*\n?/, '').replace(/```$/, '');
          return (
            <pre key={i} className="my-2 overflow-x-auto rounded-lg bg-black/40 p-3 text-[13px]">
              <code>{inner}</code>
            </pre>
          );
        }
        return <span key={i}>{p}</span>;
      })}
      {isStreaming && <span className="ml-0.5 inline-block h-4 w-2 animate-pulse bg-brand-400 align-middle" />}
    </div>
  );
}

export default function Chat() {
  const navigate = useNavigate();
  const {
    sessions,
    activeSessionId,
    messages,
    messagesLoading,
    streaming,
    streamContent,
    reasoningContent,
    loadSessions,
    selectSession,
    newSession,
    deleteSession,
    appendStream,
    appendReasoning,
    finalizeStream,
    setStreaming,
  } = useAppStore();

  const [input, setInput] = useState('');
  const [showReasoning, setShowReasoning] = useState(false);
  const [toolEvents, setToolEvents] = useState<ToolCallEvent[]>([]);
  const [showTools, setShowTools] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    loadSessions();
  }, [loadSessions]);

  // 切换会话时加载消息
  useEffect(() => {
    if (activeSessionId) {
      selectSession(activeSessionId);
      setToolEvents([]);
      setShowTools(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSessionId]);

  // 自动滚动
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, streamContent]);

  async function handleSend() {
    if (!input.trim() || streaming) return;
    let sessionId = activeSessionId;
    if (!sessionId) {
      sessionId = await newSession(input.trim().slice(0, 30));
    }
    const userText = input.trim();
    setInput('');
    setToolEvents([]);
    setShowTools(false);
    appendStream('');

    // 把用户消息加进当前列表
    const userMsg: Message = {
      id: `local-u-${Date.now()}`,
      role: 'user',
      content: userText,
      createdAt: Date.now(),
    };
    useAppStore.setState((s) => ({ messages: [...s.messages, userMsg] }));
    setStreaming(true);

    try {
      await chatStream({
        sessionId,
        content: userText,
        onDelta: (c) => appendStream(c),
        onReasoning: (c) => appendReasoning(c),
        onToolStart: (calls) => {
          setShowTools(true);
          setToolEvents((prev) => [
            ...prev,
            ...((calls as Array<{ id?: string; function?: { name?: string; arguments?: string } }>).map((tc) => ({
              name: tc.function?.name,
              args: tc.function?.arguments,
            }))),
          ]);
        },
        onToolResult: (r) => {
          setToolEvents((prev) => {
            const next = [...prev];
            const idx = r.name ? next.findIndex((t) => t.name === r.name && !t.result) : -1;
            if (idx >= 0) next[idx] = { ...next[idx], result: r.result };
            else next.push({ name: r.name, result: r.result });
            return next;
          });
        },
        onDone: () => finalizeStream(),
      });
    } catch (e) {
      appendStream(`\n\n⚠️ ${(e as Error).message}`);
      finalizeStream();
    }
  }

  function handleNewChat() {
    useAppStore.setState({ activeSessionId: null, messages: [], streamContent: '', reasoningContent: '' });
    setToolEvents([]);
    setShowTools(false);
  }

  async function handleDelete(id: string) {
    await deleteSession(id);
  }

  const activeSession = sessions.find((s) => s.id === activeSessionId);

  return (
    <div className="flex h-full overflow-hidden">
      {/* 会话列表 */}
      <div className="flex w-64 shrink-0 flex-col border-r border-white/10 bg-surface-950/50">
        <div className="flex items-center justify-between px-4 py-3.5 border-b border-white/10">
          <span className="text-sm font-medium">会话</span>
          <div className="flex gap-1">
            <button
              onClick={handleNewChat}
              title="新建会话"
              className="rounded-lg p-1.5 text-surface-400 hover:bg-white/10 hover:text-brand-300"
            >
              <Plus size={16} />
            </button>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto px-2 py-2 space-y-1">
          {sessions.map((s) => (
            <div
              key={s.id}
              className={`group flex items-center gap-2 rounded-lg px-3 py-2.5 cursor-pointer transition-colors ${
                s.id === activeSessionId ? 'bg-brand-500/15' : 'hover:bg-white/5'
              }`}
              onClick={() => selectSession(s.id)}
            >
              <span className="flex-1 truncate text-sm">{s.title}</span>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  handleDelete(s.id);
                }}
                className="opacity-0 group-hover:opacity-100 text-surface-500 hover:text-red-400"
                title="删除"
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
          {sessions.length === 0 && (
            <div className="px-3 py-6 text-center text-xs text-surface-500">暂无会话，开始对话吧</div>
          )}
        </div>
      </div>

      {/* 对话区 */}
      <div className="flex flex-1 flex-col overflow-hidden">
        {/* 顶栏 */}
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-3">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles size={17} className="text-brand-400 shrink-0" />
            <span className="truncate text-sm font-medium">{activeSession?.title || '新会话'}</span>
            {activeSession && (
              <span className="shrink-0 rounded-full bg-brand-500/15 px-2 py-0.5 text-[11px] text-brand-300">
                {activeSession.model}
              </span>
            )}
          </div>
          <button
            onClick={() => navigate('/settings')}
            className="rounded-lg p-2 text-surface-400 hover:bg-white/10 hover:text-surface-100"
            title="AI 设置"
          >
            <Settings size={17} />
          </button>
        </div>

        {/* 消息区 */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {messagesLoading && <div className="text-sm text-surface-500">加载中…</div>}

          {messages.map((m) => (
            <MessageBubble key={m.id} msg={m} />
          ))}

          {/* 流式中的占位气泡 */}
          {streaming && (
            <div className="fade-in flex gap-3">
              <Avatar kind="ai" />
              <div className="min-w-0 flex-1 space-y-2">
                {reasoningContent && (
                  <div>
                    <button
                      onClick={() => setShowReasoning((v) => !v)}
                      className="mb-1 flex items-center gap-1 text-[11px] text-surface-400 hover:text-brand-300"
                    >
                      <ChevronDown size={12} className={showReasoning ? 'rotate-180 transition-transform' : 'transition-transform'} />
                      思考过程
                    </button>
                    {showReasoning && (
                      <div className="rounded-lg border border-white/10 bg-surface-800/40 p-3 text-xs text-surface-300">
                        {reasoningContent}
                      </div>
                    )}
                  </div>
                )}
                {toolEvents.length > 0 && (
                  <div>
                    <button
                      onClick={() => setShowTools((v) => !v)}
                      className="mb-1 flex items-center gap-1 text-[11px] text-surface-400 hover:text-brand-300"
                    >
                      <Wrench size={11} /> 工具调用 ({toolEvents.length})
                    </button>
                    {showTools && (
                      <div className="space-y-1.5">
                        {toolEvents.map((t, i) => (
                          <div key={i} className="rounded-lg border border-white/10 bg-surface-800/40 p-2.5 text-xs">
                            <div className="font-mono text-brand-300">{t.name}</div>
                            {t.args && <div className="mt-1 break-all text-surface-400">{t.args}</div>}
                            {t.result && <div className="mt-1.5 border-t border-white/10 pt-1.5 text-surface-200">{t.result}</div>}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {streamContent && <RenderMessage content={streamContent} isStreaming />}
              </div>
            </div>
          )}

          {/* 空状态 */}
          {!activeSessionId && !streaming && (
            <div className="flex h-full flex-col items-center justify-center text-center">
              <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-500/15 text-brand-400">
                <Sparkles size={26} />
              </div>
              <p className="text-sm text-surface-400">在左侧新建会话，或直接输入开始与 AI 对话</p>
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        {/* 输入框 */}
        <div className="border-t border-white/10 px-5 py-3">
          <div className="flex items-end gap-3 rounded-xl border border-white/10 bg-surface-900/60 p-2 focus-within:border-brand-400">
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              placeholder="输入指令，Enter 发送 / Shift+Enter 换行"
              rows={1}
              className="max-h-40 flex-1 resize-none bg-transparent py-1.5 text-sm outline-none placeholder:text-surface-500"
            />
            <button
              onClick={handleSend}
              disabled={streaming || !input.trim()}
              className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-500 text-white transition-colors hover:bg-brand-600 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Send size={17} />
            </button>
          </div>
          <div className="mt-1.5 px-1 text-[11px] text-surface-500">
            模型: {activeSession?.model || 'Qwen/Qwen2.5-7B-Instruct'} · 提供商: {activeSession?.provider || 'siliconflow'}
          </div>
        </div>
      </div>
    </div>
  );
}

function Avatar({ kind }: { kind: 'user' | 'ai' }) {
  return kind === 'ai' ? (
    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-500/20 text-brand-400">
      <Sparkles size={16} />
    </div>
  ) : (
    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface-800 text-surface-300 text-xs font-medium">
      我
    </div>
  );
}

function MessageBubble({ msg }: { msg: Message }) {
  const isUser = msg.role === 'user';
  if (msg.role === 'tool') {
    return (
      <div className="fade-in flex gap-3">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface-800/60 text-surface-400">
          <Wrench size={15} />
        </div>
        <div className="min-w-0 flex-1 rounded-lg border border-white/10 bg-surface-800/40 p-3 text-xs text-surface-300">
          <span className="font-mono text-brand-300">工具结果</span>
          <div className="mt-1 break-words">{msg.content}</div>
        </div>
      </div>
    );
  }
  return (
    <div className={`fade-in flex gap-3 ${isUser ? 'justify-end' : ''}`}>
      {!isUser && <Avatar kind="ai" />}
      <div
        className={`max-w-[80%] rounded-xl px-4 py-2.5 ${
          isUser ? 'bg-brand-500 text-white' : 'border border-white/10 bg-surface-800/50 text-surface-100'
        }`}
      >
        <RenderMessage content={msg.content} />
      </div>
      {isUser && <Avatar kind="user" />}
    </div>
  );
}