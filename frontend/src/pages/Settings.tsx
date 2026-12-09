/**
 * 虹启智AI指挥中心 - 设置页
 * 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹
 */

import { useEffect, useState } from 'react';
import { Save, Check, Server, Cpu } from 'lucide-react';
import { settings } from '../services/api';
import type { Provider } from '../types';

export default function Settings() {
  const [providers, setProviders] = useState<Provider[]>([]);
  const [theme, setTheme] = useState('dark');
  const [temperature, setTemperature] = useState('0.7');
  const [maxTokens, setMaxTokens] = useState('4096');
  const [provider, setProvider] = useState('');
  const [saved, setSaved] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    settings
      .providers()
      .then((r) => {
        setProviders(r.providers);
        if (r.providers[0]) setProvider(r.providers[0].name);
      })
      .catch(() => {});
    settings
      .get()
      .then((r) => {
        const s = r.settings;
        if (s.theme) setTheme(s.theme);
        if (s.ai_temperature) setTemperature(s.ai_temperature);
        if (s.ai_max_tokens) setMaxTokens(s.ai_max_tokens);
        if (s.ai_default_provider) setProvider(s.ai_default_provider);
      })
      .catch(() => {});
  }, []);

  async function handleSave() {
    setLoading(true);
    setSaved(false);
    try {
      await settings.update({
        theme,
        ai_temperature: temperature,
        ai_max_tokens: maxTokens,
        ai_default_provider: provider,
      });
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="h-full overflow-y-auto px-6 py-5">
      <div className="mx-auto max-w-2xl">
        <h1 className="mb-1 text-lg font-semibold">设置</h1>
        <p className="mb-6 text-xs text-surface-400">配置界面与 AI 模型参数</p>

        {/* AI 提供商 */}
        <section className="mb-6 rounded-xl border border-white/10 bg-surface-900/50 p-4">
          <div className="mb-3 flex items-center gap-2 text-sm font-medium">
            <Cpu size={16} className="text-brand-400" /> AI 提供商
          </div>
          {providers.length > 0 ? (
            <div className="space-y-2">
              {providers.map((p) => (
                <label
                  key={p.name}
                  className={`flex cursor-pointer items-center justify-between rounded-lg border p-3 text-sm transition-colors ${
                    provider === p.name ? 'border-brand-400 bg-brand-500/10' : 'border-white/10 bg-surface-800/40 hover:border-white/20'
                  }`}
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <Server size={14} className="text-surface-400" />
                      <span>{p.name}</span>
                    </div>
                    <div className="mt-0.5 pl-5 text-xs text-surface-500">{p.models[0]}</div>
                  </div>
                  <input
                    type="radio"
                    name="provider"
                    checked={provider === p.name}
                    onChange={() => setProvider(p.name)}
                    className="accent-brand-500"
                  />
                </label>
              ))}
            </div>
          ) : (
            <div className="rounded-lg bg-amber-500/10 p-3 text-xs text-amber-400">
              未检测到可用 AI 提供商。请在后端 .env 中配置 AI_API_KEY 后重启服务。
            </div>
          )}
        </section>

        {/* 参数 */}
        <section className="mb-6 rounded-xl border border-white/10 bg-surface-900/50 p-4">
          <div className="mb-4 flex items-center gap-2 text-sm font-medium">
            <Save size={16} className="text-brand-400" /> 生成参数
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1.5 block text-xs text-surface-400">温度 ({temperature})</span>
              <input
                type="range"
                min="0"
                max="2"
                step="0.1"
                value={temperature}
                onChange={(e) => setTemperature(e.target.value)}
                className="w-full accent-brand-500"
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs text-surface-400">最大 Token</span>
              <input
                type="number"
                min="256"
                max="32768"
                value={maxTokens}
                onChange={(e) => setMaxTokens(e.target.value)}
                className="w-full rounded-lg border border-white/10 bg-surface-800/50 px-3 py-2 text-sm outline-none focus:border-brand-400"
              />
            </label>
          </div>
        </section>

        {/* 主题 */}
        <section className="mb-6 rounded-xl border border-white/10 bg-surface-900/50 p-4">
          <div className="mb-3 flex items-center gap-2 text-sm font-medium">
            <Check size={16} className="text-brand-400" /> 界面主题
          </div>
          <div className="flex gap-2">
            {['dark', 'light'].map((t) => (
              <button
                key={t}
                onClick={() => setTheme(t)}
                className={`rounded-lg px-4 py-2 text-sm transition-colors ${
                  theme === t ? 'bg-brand-500 text-white' : 'bg-surface-800/60 text-surface-400 hover:text-surface-100'
                }`}
              >
                {t === 'dark' ? '深色' : '浅色'}
              </button>
            ))}
          </div>
        </section>

        <button
          onClick={handleSave}
          disabled={loading}
          className="mb-8 flex items-center gap-2 rounded-lg bg-brand-500 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-brand-600 disabled:opacity-50"
        >
          {saved ? <Check size={16} /> : <Save size={16} />}
          {loading ? '保存中…' : saved ? '已保存' : '保存设置'}
        </button>
      </div>
    </div>
  );
}