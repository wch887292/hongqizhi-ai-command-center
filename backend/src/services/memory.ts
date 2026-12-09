/**
 * 虹启智AI指挥中心 - 记忆系统（用户画像 + 会话摘要压缩）
 * 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹
 *
 * 设计原则：确定性压缩（不额外调用 AI）、工具轮边界对齐（不拆散 assistant/tool 配对）。
 */

import { db, dbUtils, now } from '../models/database.js';
import { rebuildHistory, type HistoryRow } from './agent.js';
import type { AIMessage } from './ai.js';

export interface MemoryRow extends HistoryRow {
  created_at?: number;
}

export interface MemoryOptions {
  /** 保留最近多少条完整消息，默认 20 */
  keepRecent?: number;
  /** 摘要中最多列出多少条要点，默认 30 */
  summaryMaxItems?: number;
}

/**
 * 生成用户画像 system 片段。
 * 让 AI 在任何会话里都知道"你在跟谁说话"，而不是每次都从零开始。
 */
export function buildUserProfile(userId: string): string {
  const user = dbUtils.getUserById.get(userId) as
    | { username: string; display_name: string | null; role: string; created_at: number; last_login_at: number | null }
    | undefined;
  if (!user) return '';

  const count = (sql: string): number =>
    (db.prepare(sql).get(userId) as { c: number }).c;
  const sessionCount = count('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?');
  const commandCount = count('SELECT COUNT(*) AS c FROM commands WHERE user_id = ?');

  const lines = [
    '【用户画像】',
    `- 称呼：${user.display_name || user.username}（账号 ${user.username}）`,
    `- 角色：${user.role}`,
    `- 注册时间：${new Date(user.created_at).toLocaleDateString('zh-CN')}`,
    `- 使用情况：${sessionCount} 个会话、${commandCount} 条指令`,
    `- 最近活跃：${user.last_login_at ? new Date(user.last_login_at).toLocaleString('zh-CN') : '首次使用'}`,
    '请用中文交流，直接称呼用户的名字，语气简洁务实。',
  ];
  return lines.join('\n');
}

/**
 * 工具轮边界对齐：调整切点，确保 assistant(tool_calls) 与其 tool 结果不被拆散。
 *
 * 规则：
 * - 切点落在 tool 消息上 → 向前回溯到对应的 assistant(tool_calls)
 * - 切点落在 assistant(tool_calls) 上 → 向后跳过其所有 tool 结果
 */
function alignCut(rows: HistoryRow[], cut: number): number {
  let aligned = cut;
  if (aligned < rows.length && rows[aligned].role === 'tool') {
    // 切点落在 tool 上 → 向前回溯到配对的 assistant(tool_calls)，整轮纳入 recent。
    // 绝不能让 tool 留在 recent 而 assistant 掉进摘要，否则 API 会拒绝 tool 消息。
    while (aligned > 0 && rows[aligned].role === 'tool') aligned--;
  }
  return aligned;
}

function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? clean.slice(0, max) + '…' : clean;
}

/** 把更早的消息压成结构化摘要（提取式，无 AI 调用） */
function buildSummary(rows: MemoryRow[], maxItems: number): string {
  const items: string[] = [];
  for (const row of rows) {
    if (items.length >= maxItems) break;
    if (row.role === 'user') {
      items.push(`用户：${truncate(row.content, 100)}`);
    } else if (row.role === 'assistant' && row.tool_calls) {
      let names = '?';
      try {
        const calls = JSON.parse(row.tool_calls) as Array<{ function?: { name?: string } }>;
        names = calls.map(c => c.function?.name || '?').join('、');
      } catch {
        /* 脏数据容错 */
      }
      items.push(`助手调用工具：${names}`);
    } else if (row.role === 'tool') {
      items.push(`工具结果：${truncate(row.content, 80)}`);
    } else if (row.role === 'assistant' && row.content.trim()) {
      items.push(`助手：${truncate(row.content, 100)}`);
    }
  }
  const omitted = rows.length - items.length;
  const span = rows.length >= 2 && rows[0].created_at && rows[rows.length - 1].created_at
    ? `\n时间跨度：${new Date(rows[0].created_at!).toLocaleString('zh-CN')} 至 ${new Date(rows[rows.length - 1].created_at!).toLocaleString('zh-CN')}`
    : '';
  const tail = omitted > 0 ? `\n（另有 ${omitted} 条更早消息已折叠）` : '';
  return `共 ${rows.length} 条更早消息${span}\n${items.join('\n')}${tail}`;
}

/**
 * 压缩会话历史：保留最近完整消息，更早的压成一条 system 摘要。
 */
export function compressHistory(rows: MemoryRow[], opts: MemoryOptions = {}): AIMessage[] {
  const keepRecent = opts.keepRecent ?? 20;
  const summaryMaxItems = opts.summaryMaxItems ?? 30;

  if (rows.length <= keepRecent) return rebuildHistory(rows);

  const rawCut = rows.length - keepRecent;
  const cut = alignCut(rows, rawCut);
  const older = rows.slice(0, cut);
  const recent = rows.slice(cut);

  if (older.length === 0) return rebuildHistory(recent);

  const summary: AIMessage = {
    role: 'system',
    content: `【历史会话摘要】\n${buildSummary(older, summaryMaxItems)}\n\n以下是最近的完整对话，请结合摘要继续。`,
  };

  return [summary, ...rebuildHistory(recent)];
}

/** 把画像与会话提示合并为 system 消息列表头 */
export function buildSystemContext(userId: string, sessionPrompt: string | null): AIMessage[] {
  const result: AIMessage[] = [];
  const profile = buildUserProfile(userId);
  const parts = [sessionPrompt, profile].filter(Boolean);
  if (parts.length > 0) result.push({ role: 'system', content: parts.join('\n\n') });
  return result;
}
