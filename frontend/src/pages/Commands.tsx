/**
 * 虹启智AI指挥中心 - 指令中心页
 * 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹
 */

import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { Play, X, Trash2, Code2, BarChart3, Workflow, Plus, Circle } from 'lucide-react';
import { commands } from '../services/api';
import type { Command, CommandType } from '../types';
import { useSocket } from '../hooks/useSocket';

const TYPE_META: Record<CommandType, { label: string; icon: typeof Code2 }> = {
  chat: { label: '对话', icon: Code2 },
  code: { label: '代码', icon: Code2 },
  analysis: { label: '分析', icon: BarChart3 },
  workflow: { label: '流程', icon: Workflow },
  custom: { label: '自定义', icon: Plus },
};

const STATUS_COLOR: Record<Command['status'], string> = {
  pending: 'bg-surface-500',
  running: 'bg-amber-400 animate-pulse',
  completed: 'bg-emerald-400',
  failed: 'bg-red-400',
  cancelled: 'bg-surface-500',
};

export default function Commands() {
  const navigate = useNavigate();
  const socketRef = useSocket();
  const [list, setList] = useState<Command[]>([]);
  const [title, setTitle] = useState('');
  const [type, setType] = useState<CommandType>('chat');
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const { commands: cmds } = await commands.list();
      setList(cmds);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Socket 实时刷新指令状态
  useEffect(() => {
    const socket = socketRef.current;
    if (!socket) return;
    const onCmd = () => refresh();
    socket.on('command:update', onCmd);
    return () => {
      socket.off('command:update', onCmd);
    };
  }, [socketRef, refresh]);

  async function handleCreate() {
    if (!title.trim()) return;
    setBusy(true);
    try {
      const { commandId } = await commands.create({
        type,
        title: title.trim(),
        input: prompt.trim() ? { prompt: prompt.trim() } : undefined,
      });
      await commands.execute(commandId);
      setTitle('');
      setPrompt('');
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleCancel(id: string) {
    await commands.cancel(id);
    refresh();
  }

  async function handleDelete(id: string) {
    await commands.remove(id);
    refresh();
  }

  return (
    <div className="h-full overflow-y-auto px-6 py-5">
      <div className="mx-auto max-w-4xl">
        <h1 className="mb-4 text-lg font-semibold">指令中心</h1>

        {/* 新建指令 */}
        <div className="mb-6 rounded-xl border border-white/10 bg-surface-900/50 p-4">
          <div className="mb-3 flex flex-wrap gap-2">
            {(Object.keys(TYPE_META) as CommandType[]).map((t) => {
              const M = TYPE_META[t];
              return (
                <button
                  key={t}
                  onClick={() => setType(t)}
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs transition-colors ${
                    type === t ? 'bg-brand-500 text-white' : 'bg-surface-800/60 text-surface-400 hover:text-surface-100'
                  }`}
                >
                  <M.icon size={13} />
                  {M.label}
                </button>
              );
            })}
          </div>
          <input
            className="mb-2 w-full rounded-lg border border-white/10 bg-surface-800/50 px-3 py-2 text-sm outline-none focus:border-brand-400"
            placeholder="指令标题"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <textarea
            className="mb-3 w-full resize-none rounded-lg border border-white/10 bg-surface-800/50 px-3 py-2 text-sm outline-none focus:border-brand-400"
            placeholder="具体需求描述（可选，会作为提示词传给 AI）"
            rows={2}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
          />
          <div className="flex justify-end">
            <button
              onClick={handleCreate}
              disabled={busy || !title.trim()}
              className="flex items-center gap-2 rounded-lg bg-brand-500 px-4 py-2 text-sm text-white transition-colors hover:bg-brand-600 disabled:opacity-50"
            >
              <Play size={15} />
              {busy ? '提交中…' : '创建并执行'}
            </button>
          </div>
        </div>

        {/* 指令列表 */}
        <div className="space-y-2">
          {list.map((c) => {
            const M = TYPE_META[c.type] || TYPE_META.custom;
            return (
              <div key={c.id} className="fade-in rounded-xl border border-white/10 bg-surface-900/40 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="flex items-center gap-1.5 text-[11px] text-surface-400">
                        <M.icon size={13} /> {M.label}
                      </span>
                      <span className="truncate text-sm font-medium">{c.title}</span>
                    </div>
                    {/* 进度条 */}
                    <div className="mt-2 flex items-center gap-2">
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-800">
                        <div
                          className={`h-full rounded-full transition-all ${
                            c.status === 'failed' ? 'bg-red-400' : c.status === 'completed' ? 'bg-emerald-400' : 'bg-brand-400'
                          }`}
                          style={{ width: `${c.progress}%` }}
                        />
                      </div>
                      <span className="w-8 text-right text-[11px] text-surface-400">{c.progress}%</span>
                    </div>
                    {!!c.output?.content && (
                      <pre className="mt-3 max-h-40 overflow-auto whitespace-pre-wrap rounded-lg bg-black/30 p-3 text-xs text-surface-200">
                        {String(c.output!.content)}
                      </pre>
                    )}
                    {c.status === 'failed' && !c.output && (
                      <div className="mt-2 text-xs text-red-400">执行失败</div>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="flex items-center gap-1.5 text-[11px] text-surface-400">
                      <span className={`h-2 w-2 rounded-full ${STATUS_COLOR[c.status]}`} />
                      {c.status}
                    </span>
                    {(c.status === 'running' || c.status === 'pending') && (
                      <button onClick={() => handleCancel(c.id)} className="text-surface-400 hover:text-amber-400" title="取消">
                        <X size={15} />
                      </button>
                    )}
                    <button onClick={() => handleDelete(c.id)} className="text-surface-500 hover:text-red-400" title="删除">
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
          {list.length === 0 && (
            <div className="rounded-xl border border-dashed border-white/10 py-12 text-center text-sm text-surface-500">
              暂无指令，在上方创建第一条
              <button onClick={() => navigate('/chat')} className="mt-2 block text-brand-400 hover:underline">
                或去 AI 对话 →
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}