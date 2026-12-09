/**
 * 虹启智AI指挥中心 - 总览仪表盘
 * 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹
 */

import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { MessagesSquare, ListChecks, Bot, HardDrive, Activity, ArrowRight } from 'lucide-react';
import { settings } from '../services/api';
import type { Stats } from '../types';
import { useAuthStore } from '../stores/auth';

const QUICK = [
  { to: '/chat', label: '开始对话', desc: '与 AI 实时交互，支持工具调用', icon: MessagesSquare, color: 'bg-brand-500/15 text-brand-300' },
  { to: '/commands', label: '指令中心', desc: '创建并跟踪异步 AI 任务', icon: ListChecks, color: 'bg-emerald-500/15 text-emerald-300' },
  { to: '/settings', label: 'AI 设置', desc: '配置模型与提供商', icon: Bot, color: 'bg-amber-500/15 text-amber-300' },
];

export default function Dashboard() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const [stats, setStats] = useState<Stats | null>(null);

  useEffect(() => {
    settings
      .stats()
      .then((r) => setStats(r.stats))
      .catch(() => {});
  }, []);

  const cards = [
    { label: '会话', value: stats?.sessions ?? '—', icon: MessagesSquare },
    { label: '消息', value: stats?.messages ?? '—', icon: Activity },
    { label: '指令', value: stats?.commands ?? '—', icon: ListChecks },
    { label: '运行中', value: stats?.runningCommands ?? '—', icon: Bot },
    { label: '文件', value: stats?.files ?? '—', icon: HardDrive },
  ];

  return (
    <div className="h-full overflow-y-auto px-6 py-5">
      <div className="mx-auto max-w-5xl">
        <div className="mb-6 flex items-center justify-between">
          <div>
            <h1 className="text-lg font-semibold">总览</h1>
            <p className="mt-0.5 text-xs text-surface-400">
              欢迎，{user?.displayName || user?.username} · 虹启智AI指挥中心
            </p>
          </div>
        </div>

        {/* 统计卡片 */}
        <div className="mb-8 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {cards.map((c) => (
            <div key={c.label} className="rounded-xl border border-white/10 bg-surface-900/50 p-4">
              <div className="mb-3 flex items-center gap-2 text-surface-400">
                <c.icon size={16} />
                <span className="text-xs">{c.label}</span>
              </div>
              <div className="text-2xl font-semibold">{c.value}</div>
            </div>
          ))}
        </div>

        {/* 快捷入口 */}
        <h2 className="mb-3 text-sm font-medium text-surface-300">快捷操作</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          {QUICK.map((q) => (
            <button
              key={q.to}
              onClick={() => navigate(q.to)}
              className="group rounded-xl border border-white/10 bg-surface-900/40 p-4 text-left transition-all hover:border-brand-400/40 hover:bg-surface-900/70"
            >
              <div className={`mb-3 flex h-9 w-9 items-center justify-center rounded-lg ${q.color}`}>
                <q.icon size={18} />
              </div>
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium">{q.label}</span>
                <ArrowRight size={15} className="text-surface-500 transition-transform group-hover:translate-x-0.5 group-hover:text-brand-400" />
              </div>
              <div className="mt-1 text-xs text-surface-400">{q.desc}</div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}