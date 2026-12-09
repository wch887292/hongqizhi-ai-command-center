/**
 * 虹启智AI指挥中心 - 统一工具集（Agent 的"手"）
 * 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹
 *
 * 设计原则：零新增 npm 依赖、强制归属校验、拒绝 eval、路径白名单。
 * 所有工具定义与执行集中于此，供 chat.ts 与 executor.ts 共用。
 */

import type OpenAI from 'openai';
import fs from 'fs';
import path from 'path';
import { db, dbUtils, now } from '../models/database.js';
import { config } from '../config/index.js';

// ── 工具执行上下文 ────────────────────────────────────────────
export interface ToolContext {
  userId: string;
  sessionId?: string;
}

// ── 工具定义（模型看到的"能力菜单"）────────────────────────────
export const TOOLS: OpenAI.Chat.Completions.ChatCompletionTool[] = [
  {
    type: 'function',
    function: {
      name: 'get_system_time',
      description: '获取当前系统时间和日期。用于回答"现在几点""今天日期"等时间相关问题。',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'calculate',
      description: '精确计算数学表达式。支持 + - * / % ^ 与括号、小数、负数。禁止心算时调用本工具，例如税费、统计、单位换算。',
      parameters: {
        type: 'object',
        properties: {
          expression: { type: 'string', description: '待计算的表达式，如 (123+456)*2^3' },
        },
        required: ['expression'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_user_stats',
      description: '查询当前用户的统计数据：会话数、消息数、指令数、运行中指令数、文件数。用于回答"我有多少会话""使用情况"等问题。',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_sessions',
      description: '列出当前用户最近的会话（标题、模型、更新时间）。用于了解用户有哪些会话。',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'number', description: '返回条数，默认 20，最大 50' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'query_session',
      description: '读取某个会话的历史消息内容（仅当前用户自己的会话）。用于总结、分析、回忆之前的对话。',
      parameters: {
        type: 'object',
        properties: {
          sessionId: { type: 'string', description: '会话 ID；不传则读取最近一个会话' },
          limit: { type: 'number', description: '读取最近多少条消息，默认 20，最大 100' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_note',
      description: '把一段内容保存为 Markdown 笔记文件，供用户后续查看。用于"记下来""保存成笔记""写文件"等需求。',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: '笔记标题，将作为文件名的一部分' },
          content: { type: 'string', description: '笔记正文（Markdown 格式）' },
        },
        required: ['title', 'content'],
      },
    },
  },
];

// ── 安全计算器：递归下降解析器，绝不使用 eval ──────────────────
class CalcParser {
  private pos = 0;
  constructor(private readonly src: string) {}

  parse(): number {
    const value = this.expr();
    this.skipWs();
    if (this.pos !== this.src.length) {
      throw new Error(`无法解析的多余字符: ${this.src.slice(this.pos, this.pos + 12)}`);
    }
    if (!Number.isFinite(value)) throw new Error('结果超出有限数值范围');
    return value;
  }

  private skipWs(): void {
    while (this.pos < this.src.length && /\s/.test(this.src[this.pos])) this.pos++;
  }

  private peek(): string {
    this.skipWs();
    return this.src[this.pos] ?? '';
  }

  // expr := term (('+'|'-') term)*
  private expr(): number {
    let left = this.term();
    for (;;) {
      const op = this.peek();
      if (op !== '+' && op !== '-') break;
      this.pos++;
      const right = this.term();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  // term := factor (('*'|'/'|'%') factor)*
  private term(): number {
    let left = this.factor();
    for (;;) {
      const op = this.peek();
      if (op !== '*' && op !== '/' && op !== '%') break;
      this.pos++;
      const right = this.factor();
      if ((op === '/' || op === '%') && right === 0) throw new Error('除数不能为零');
      left = op === '*' ? left * right : op === '/' ? left / right : left % right;
    }
    return left;
  }

  // factor := ('+'|'-') factor | power
  private factor(): number {
    const op = this.peek();
    if (op === '+' || op === '-') {
      this.pos++;
      const value = this.factor();
      return op === '-' ? -value : value;
    }
    return this.power();
  }

  // power := primary ('^' factor)?  右结合
  private power(): number {
    const base = this.primary();
    if (this.peek() === '^') {
      this.pos++;
      return Math.pow(base, this.factor());
    }
    return base;
  }

  // primary := number | '(' expr ')'
  private primary(): number {
    this.skipWs();
    if (this.src[this.pos] === '(') {
      this.pos++;
      const value = this.expr();
      if (this.peek() !== ')') throw new Error('缺少右括号');
      this.pos++;
      return value;
    }
    const rest = this.src.slice(this.pos);
    const match = /^(?:\d+\.?\d*|\.\d+)/.exec(rest);
    if (!match) throw new Error(`无法解析的数字: ${rest.slice(0, 12) || '(空)'}`);
    this.pos += match[0].length;
    return Number(match[0]);
  }
}

// ── 工具执行 ──────────────────────────────────────────────────
export async function executeTool(
  name: string,
  args: Record<string, unknown>,
  ctx: ToolContext
): Promise<string> {
  try {
    switch (name) {
      case 'get_system_time': {
        const d = new Date();
        return `当前时间: ${d.toLocaleString('zh-CN', { hour12: false })}`;
      }

      case 'calculate': {
        const expression = String(args.expression ?? '').trim();
        if (!expression) throw new Error('表达式为空');
        if (expression.length > 200) throw new Error('表达式过长（上限 200 字符）');
        const result = new CalcParser(expression).parse();
        return `${expression} = ${result}`;
      }

      case 'get_user_stats': {
        const uid = ctx.userId;
        const count = (sql: string): number =>
          (db.prepare(sql).get(uid) as { c: number }).c;
        return JSON.stringify({
          sessions: count('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?'),
          messages: count('SELECT COUNT(*) AS c FROM messages m JOIN sessions s ON m.session_id = s.id WHERE s.user_id = ?'),
          commands: count('SELECT COUNT(*) AS c FROM commands WHERE user_id = ?'),
          runningCommands: count("SELECT COUNT(*) AS c FROM commands WHERE user_id = ? AND status = 'running'"),
          files: count('SELECT COUNT(*) AS c FROM files WHERE user_id = ?'),
        });
      }

      case 'list_sessions': {
        const limit = Math.min(Math.max(Number(args.limit) || 20, 1), 50);
        const rows = db.prepare(
          'SELECT id, title, model, updated_at FROM sessions WHERE user_id = ? ORDER BY updated_at DESC LIMIT ?'
        ).all(ctx.userId, limit) as Array<{ id: string; title: string; model: string; updated_at: number }>;
        if (rows.length === 0) return '当前用户暂无会话。';
        return rows.map(r =>
          `- ${r.title} | 模型: ${r.model} | 更新: ${new Date(r.updated_at).toLocaleString('zh-CN')} | ID: ${r.id}`
        ).join('\n');
      }

      case 'query_session': {
        let sid = typeof args.sessionId === 'string' ? args.sessionId : '';
        if (!sid && ctx.sessionId) sid = ctx.sessionId;
        if (!sid) {
          const latest = db.prepare(
            'SELECT id FROM sessions WHERE user_id = ? ORDER BY updated_at DESC LIMIT 1'
          ).get(ctx.userId) as { id: string } | undefined;
          if (!latest) return '当前用户暂无会话。';
          sid = latest.id;
        }
        // 强制归属校验：绝不允许跨用户读取
        const session = dbUtils.getSession.get(sid) as { user_id: string; title: string } | undefined;
        if (!session || session.user_id !== ctx.userId) {
          return '查询失败：会话不存在或不属于当前用户。';
        }
        const limit = Math.min(Math.max(Number(args.limit) || 20, 1), 100);
        const rows = db.prepare(
          'SELECT role, content, created_at FROM messages WHERE session_id = ? ORDER BY created_at DESC LIMIT ?'
        ).all(sid, limit) as Array<{ role: string; content: string; created_at: number }>;
        rows.reverse();
        const lines = rows.map(m => `[${m.role}] ${m.content.slice(0, 500)}`);
        return `会话「${session.title}」最近 ${lines.length} 条消息:\n${lines.join('\n')}`;
      }

      case 'write_note': {
        const rawTitle = String(args.title ?? '').trim() || '未命名笔记';
        // 点号一并过滤，杜绝 ".." 出现在文件名中（防御性加固）
        const safeTitle = rawTitle.replace(/[^\w\u4e00-\u9fa5\-]/g, '_').slice(0, 60);
        const content = String(args.content ?? '');
        if (!content.trim()) throw new Error('笔记内容为空');
        if (content.length > 100000) throw new Error('笔记内容超过 100KB 上限');
        const dir = path.resolve(process.cwd(), config.upload.dir, 'notes');
        fs.mkdirSync(dir, { recursive: true });
        const uidSafe = ctx.userId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'anon';
        const fileName = `${uidSafe}_${now()}_${safeTitle}.md`;
        const fullPath = path.join(dir, fileName);
        if (!fullPath.startsWith(dir + path.sep)) throw new Error('非法文件路径');
        fs.writeFileSync(fullPath, content, 'utf8');
        return `笔记已保存: notes/${fileName} (${content.length} 字符)`;
      }

      default:
        return `未知工具: ${name}。可用工具: ${TOOLS.map(t => t.function.name).join(', ')}`;
    }
  } catch (error) {
    // 工具异常降级：把错误作为结果返回，让模型自行纠正，而不是中断整条链路
    const message = error instanceof Error ? error.message : String(error);
    return `工具执行失败 [${name}]: ${message}`;
  }
}
