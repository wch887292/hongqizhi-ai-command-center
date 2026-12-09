/**
 * 虹启智AI指挥中心 - API 客户端 (封装 fetch + token)
 * 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹
 */

import type { Session, Message, Command, Provider, Stats, User } from '../types';

const BASE = '/api';
const TOKEN_KEY = 'hq_token';

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}
export function setToken(token: string | null) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string>),
  };
  const token = getToken();
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const res = await fetch(`${BASE}${path}`, { ...options, headers });
  const text = await res.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { raw: text };
  }
  if (!res.ok) {
    const err = body as { error?: string; details?: unknown };
    throw new ApiError(err?.error || `请求失败 (${res.status})`, res.status, err?.details);
  }
  return body as T;
}

export class ApiError extends Error {
  status: number;
  details?: unknown;
  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

// ── 认证 ───────────────────────────────────────────────────────
export const auth = {
  async register(payload: { username: string; email?: string; password: string; displayName?: string }) {
    const r = await request<{ user: User; token: string }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setToken(r.token);
    return r.user;
  },
  async login(payload: { username: string; password: string }) {
    const r = await request<{ user: User; token: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setToken(r.token);
    return r.user;
  },
  me() {
    return request<{ user: User }>('/auth/me');
  },
};

// ── 会话 ──────────────────────────────────────────────────────
export const sessions = {
  list() {
    return request<{ sessions: Session[] }>('/sessions');
  },
  create(payload: { title?: string; model?: string; provider?: string; systemPrompt?: string }) {
    return request<{ sessionId: string }>('/sessions', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  get(id: string) {
    return request<{ session: Session; messages: Message[] }>(`/sessions/${id}`);
  },
  update(id: string, payload: Partial<{ title: string; model: string; provider: string; systemPrompt: string; isPinned: boolean }>) {
    return request<{ message: string }>(`/sessions/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },
  remove(id: string) {
    return request<{ message: string }>(`/sessions/${id}`, { method: 'DELETE' });
  },
  clearMessages(id: string) {
    return request<{ message: string }>(`/sessions/${id}/messages`, { method: 'DELETE' });
  },
};

// ── 聊天 (SSE 流式) ────────────────────────────────────────────
export interface ChatOptions {
  sessionId: string;
  content: string;
  model?: string;
  provider?: string;
  enableTools?: boolean;
  onDelta?: (chunk: string) => void;
  onReasoning?: (chunk: string) => void;
  onToolStart?: (toolCalls: unknown[]) => void;
  onToolResult?: (r: { toolCallId?: string; name?: string; result: string }) => void;
  onDone?: (payload: { message: string; content: string }) => void;
  signal?: AbortSignal;
}

export async function chatStream(opts: ChatOptions): Promise<void> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
  };
  const token = getToken();
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const res = await fetch(`${BASE}/chat`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      sessionId: opts.sessionId,
      content: opts.content,
      model: opts.model,
      provider: opts.provider,
      stream: true,
      enableTools: opts.enableTools ?? true,
    }),
    signal: opts.signal,
  });

  if (!res.ok || !res.body) {
    const text = await res.text();
    let msg = `聊天请求失败 (${res.status})`;
    try {
      const j = JSON.parse(text);
      if (j.error) msg = j.error;
    } catch {
      /* ignore */
    }
    throw new ApiError(msg, res.status);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  // SSE 健壮状态机：支持分片到达、\r\n 换行、注释行、多行 data、末尾无空行
  const parser = createSSEParser((event, payload) => dispatchSSE(event, payload, opts));

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    parser.push(decoder.decode(value, { stream: true }));
  }
  parser.end();
}

/**
 * SSE 解析状态机（纯逻辑，可独立测试）
 * 处理：分片到达、\r\n、注释行、多行 data、末尾无空行、单个坏 JSON 容错
 */
export function createSSEParser(onEvent: (event: string, payload: Record<string, unknown>) => void) {
  let buffer = '';
  let eventName = 'message';
  let dataLines: string[] = [];

  const flush = () => {
    if (dataLines.length === 0) return;
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(dataLines.join('\n')) as Record<string, unknown>;
    } catch {
      dataLines = [];
      return; // 单个坏事件不中断整条流
    }
    onEvent(eventName || 'message', payload);
    dataLines = [];
  };

  const processLine = (line: string) => {
    const normalized = line.endsWith('\r') ? line.slice(0, -1) : line;
    if (normalized === '') {
      flush();
      eventName = 'message';
      return;
    }
    if (normalized.startsWith(':')) return; // 注释/心跳行
    const colon = normalized.indexOf(':');
    const field = colon === -1 ? normalized : normalized.slice(0, colon);
    let value = colon === -1 ? '' : normalized.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') eventName = value;
    else if (field === 'data') dataLines.push(value);
    // id / retry 等字段忽略
  };

  return {
    push(chunk: string) {
      buffer += chunk;
      let nl: number;
      while ((nl = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 1);
        processLine(line);
      }
    },
    end() {
      if (buffer.length > 0) processLine(buffer);
      flush();
    },
  };
}

function dispatchSSE(event: string, payload: Record<string, unknown>, opts: ChatOptions) {
  switch (event) {
    case 'delta':
      opts.onDelta?.(String(payload.content || ''));
      break;
    case 'reasoning':
      opts.onReasoning?.(String(payload.content || ''));
      break;
    case 'tool_start':
      opts.onToolStart?.(payload.toolCalls as unknown[]);
      break;
    case 'tool_result':
      opts.onToolResult?.(payload as { toolCallId?: string; name?: string; result: string });
      break;
    case 'done':
      opts.onDone?.(payload as { message: string; content: string });
      break;
    case 'error':
      opts.onDelta?.(`\n\n⚠️ ${String(payload.error || '未知错误')}`);
      break;
  }
}

// ── 指令 ──────────────────────────────────────────────────────
export const commands = {
  list() {
    return request<{ commands: Command[] }>('/commands');
  },
  create(payload: { type: Command['type']; title: string; description?: string; input?: Record<string, unknown>; sessionId?: string }) {
    return request<{ commandId: string; status: string }>('/commands', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  execute(id: string) {
    return request<{ message: string; commandId: string; status: string }>(`/commands/${id}/execute`, {
      method: 'POST',
    });
  },
  cancel(id: string) {
    return request<{ message: string; status: string }>(`/commands/${id}/cancel`, { method: 'POST' });
  },
  remove(id: string) {
    return request<{ message: string }>(`/commands/${id}`, { method: 'DELETE' });
  },
};

// ── 设置 ──────────────────────────────────────────────────────
export const settings = {
  providers() {
    return request<{ providers: Provider[] }>('/settings/providers');
  },
  get() {
    return request<{ settings: Record<string, string> }>('/settings');
  },
  update(payload: Record<string, string>) {
    return request<{ message: string }>('/settings', { method: 'PUT', body: JSON.stringify(payload) });
  },
  stats() {
    return request<{ stats: Stats }>('/settings/stats');
  },
};