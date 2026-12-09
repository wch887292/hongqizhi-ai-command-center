/**
 * 虹启智AI指挥中心 - 登录/注册页
 * 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹
 */

import { useState } from 'react';
import { useAuthStore } from '../stores/auth';
import { Cpu, ShieldCheck } from 'lucide-react';

export default function Login() {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const login = useAuthStore((s) => s.login);
  const register = useAuthStore((s) => s.register);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      if (mode === 'login') {
        await login(username, password);
      } else {
        await register({ username, password, email: email || undefined, displayName: displayName || undefined });
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-full items-center justify-center bg-gradient-to-br from-surface-950 via-surface-900 to-brand-900 p-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center">
          <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-500 text-white shadow-lg shadow-brand-500/30">
            <Cpu size={30} />
          </div>
          <h1 className="text-xl font-bold text-surface-50">虹启智AI指挥中心</h1>
          <p className="mt-1 flex items-center gap-1.5 text-xs text-surface-400">
            <ShieldCheck size={13} /> 晋江市虹启智信息咨询工作室 · 飞扬研发中心
          </p>
        </div>

        <div className="rounded-2xl border border-white/10 bg-surface-900/70 p-6 backdrop-blur">
          <div className="mb-5 flex rounded-lg bg-surface-800/60 p-1">
            <button
              onClick={() => setMode('login')}
              className={`flex-1 rounded-md py-2 text-sm transition-colors ${
                mode === 'login' ? 'bg-brand-500 text-white' : 'text-surface-400 hover:text-surface-100'
              }`}
            >
              登录
            </button>
            <button
              onClick={() => setMode('register')}
              className={`flex-1 rounded-md py-2 text-sm transition-colors ${
                mode === 'register' ? 'bg-brand-500 text-white' : 'text-surface-400 hover:text-surface-100'
              }`}
            >
              注册
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-3">
            <input
              className="w-full rounded-lg border border-white/10 bg-surface-800/50 px-3.5 py-2.5 text-sm text-surface-50 outline-none placeholder:text-surface-500 focus:border-brand-400"
              placeholder="用户名"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
            />
            {mode === 'register' && (
              <>
                <input
                  className="w-full rounded-lg border border-white/10 bg-surface-800/50 px-3.5 py-2.5 text-sm text-surface-50 outline-none placeholder:text-surface-500 focus:border-brand-400"
                  placeholder="邮箱（可选）"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
                <input
                  className="w-full rounded-lg border border-white/10 bg-surface-800/50 px-3.5 py-2.5 text-sm text-surface-50 outline-none placeholder:text-surface-500 focus:border-brand-400"
                  placeholder="显示名称（可选）"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                />
              </>
            )}
            <input
              className="w-full rounded-lg border border-white/10 bg-surface-800/50 px-3.5 py-2.5 text-sm text-surface-50 outline-none placeholder:text-surface-500 focus:border-brand-400"
              placeholder="密码"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            />

            {error && <div className="rounded-lg bg-red-500/15 px-3 py-2 text-xs text-red-400">{error}</div>}

            <button
              type="submit"
              disabled={submitting || !username || !password}
              className="w-full rounded-lg bg-brand-500 py-2.5 text-sm font-medium text-white transition-colors hover:bg-brand-600 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting ? '处理中…' : mode === 'login' ? '登录' : '注册并登录'}
            </button>
          </form>
        </div>

        <p className="mt-4 text-center text-[11px] text-surface-500">
          负责人：吴赐虹 · 数据仅存于本地
        </p>
      </div>
    </div>
  );
}