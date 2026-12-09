/**
 * 虹启智AI指挥中心 - 主布局 (侧边栏 + 路由出口)
 * 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹
 */

import { NavLink, Outlet } from 'react-router-dom';
import { LayoutDashboard, MessageSquare, ListChecks, Settings, LogOut, Cpu } from 'lucide-react';
import { useAuthStore } from '../stores/auth';
import clsx from 'clsx';

const NAV = [
  { to: '/', label: '总览', icon: LayoutDashboard, end: true },
  { to: '/chat', label: 'AI 对话', icon: MessageSquare, end: false },
  { to: '/commands', label: '指令中心', icon: ListChecks, end: false },
  { to: '/settings', label: '设置', icon: Settings, end: false },
];

export default function Layout() {
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);

  return (
    <div className="flex h-full w-full overflow-hidden">
      {/* 侧边栏 */}
      <aside className="flex w-60 shrink-0 flex-col border-r border-white/10 bg-surface-950/80 backdrop-blur">
        <div className="flex items-center gap-2.5 px-4 py-4 border-b border-white/10">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-500 text-white">
            <Cpu size={20} />
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold">虹启智AI指挥中心</div>
            <div className="truncate text-[11px] text-surface-400">飞扬研发中心</div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 px-3 py-3">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                clsx(
                  'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition-colors',
                  isActive
                    ? 'bg-brand-500/15 text-brand-300'
                    : 'text-surface-400 hover:bg-white/5 hover:text-surface-100'
                )
              }
            >
              <item.icon size={18} />
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="border-t border-white/10 px-3 py-3">
          <div className="mb-2 truncate px-2 text-xs text-surface-400">
            {user?.displayName || user?.username}
          </div>
          <button
            onClick={logout}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-surface-400 transition-colors hover:bg-white/5 hover:text-red-400"
          >
            <LogOut size={18} />
            退出登录
          </button>
        </div>
      </aside>

      {/* 主内容区 */}
      <main className="flex-1 overflow-hidden">
        <Outlet />
      </main>
    </div>
  );
}