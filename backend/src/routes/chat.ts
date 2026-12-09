/**
 * 虹启智AI指挥中心 - 聊天路由（SSE 流式 + 工具调用）
 * 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹
 *
 * 升级：流式/非流式统一走共享 Agent 循环，能力一致、工具链闭环。
 */

import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { dbUtils, generateId, now } from '../models/database.js';
import { AuthRequest } from '../middleware/auth.js';
import { runAgentLoop, type HistoryRow } from '../services/agent.js';
import { compressHistory, buildSystemContext, type MemoryRow } from '../services/memory.js';
import type { AIMessage } from '../services/ai.js';

const router = Router();

const chatSchema = z.object({
  sessionId: z.string().min(1),
  content: z.string().min(1),
  model: z.string().min(1).optional(),
  provider: z.string().min(1).optional(),
  stream: z.boolean().default(true),
  enableTools: z.boolean().default(true),
  maxToolRounds: z.number().int().min(0).max(5).default(3),
});

interface SessionRow {
  user_id: string;
  title: string;
  model: string;
  provider: string;
  system_prompt: string | null;
  temperature: number;
  max_tokens: number;
  is_pinned: number;
}

function touchSession(session: SessionRow, sessionId: string, content: string): void {
  dbUtils.updateSession.run(
    autoTitle(session, content),
    session.model,
    session.provider,
    session.system_prompt,
    session.temperature,
    session.max_tokens,
    session.is_pinned ?? 0,
    now(),
    sessionId
  );
}

router.post('/', async (req: AuthRequest, res: Response) => {
  let parsed: z.infer<typeof chatSchema>;
  try {
    parsed = chatSchema.parse(req.body);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: '参数错误', details: error.errors });
    }
    return res.status(400).json({ error: '参数错误' });
  }

  if (!req.user) return res.status(401).json({ error: '未授权' });

  const session = dbUtils.getSession.get(parsed.sessionId) as SessionRow | undefined;
  if (!session || session.user_id !== req.user.id) {
    return res.status(404).json({ error: '会话不存在' });
  }

  const model = parsed.model || session.model;
  const provider = parsed.provider || session.provider;

  // 保存用户消息
  dbUtils.createMessage.run(
    generateId(),
    parsed.sessionId,
    'user',
    parsed.content,
    null,
    null,
    null,
    0,
    0,
    model,
    provider,
    now()
  );

  // 历史重建：多取一些用于摘要压缩，保留 tool_calls 字段（关键修复）
  const rawHistory = dbUtils.getRecentMessages.all(parsed.sessionId, 60) as MemoryRow[];
  rawHistory.reverse();
  const history: AIMessage[] = compressHistory(rawHistory);
  // 画像 + 会话提示作为 system 头，随后是压缩后的历史
  const baseMessages: AIMessage[] = buildSystemContext(req.user.id, session.system_prompt);
  baseMessages.push(...history);

  const common = {
    baseMessages,
    model,
    provider,
    temperature: session.temperature,
    maxTokens: session.max_tokens,
    maxRounds: parsed.maxToolRounds,
    useTools: parsed.enableTools,
    toolContext: { userId: req.user.id, sessionId: parsed.sessionId },
    persist: { sessionId: parsed.sessionId, model, provider },
  };

  // ── SSE 流式 ──────────────────────────────────────────────────
  if (parsed.stream) {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const send = (event: string, data: unknown) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    try {
      const result = await runAgentLoop({
        ...common,
        onChunk: (chunk) => {
          if (chunk.content) send('delta', { content: chunk.content, done: false });
          if (chunk.reasoning) send('reasoning', { content: chunk.reasoning, done: false });
        },
        onToolStart: (calls) => send('tool_start', { toolCalls: calls }),
        onToolResult: (r) => send('tool_result', r),
      });
      touchSession(session, parsed.sessionId, parsed.content);
      send('done', { message: result.finalMessageId, content: result.content });
      res.end();
    } catch (error) {
      console.error('[Chat] Stream error:', error);
      send('error', { error: error instanceof Error ? error.message : '流式响应异常' });
      res.end();
    }
    return;
  }

  // ── 非流式（与流式共用同一 Agent 循环）────────────────────────
  try {
    const result = await runAgentLoop(common);
    touchSession(session, parsed.sessionId, parsed.content);
    res.json({
      message: {
        id: result.finalMessageId,
        content: result.content,
        reasoning: result.reasoning,
        toolCalls: result.toolCalls,
      },
      usage: result.usage,
      meta: { rounds: result.rounds, toolsExecuted: result.toolsExecuted },
    });
  } catch (error) {
    console.error('[Chat] Complete error:', error);
    res.status(500).json({ error: error instanceof Error ? error.message : 'AI 请求失败' });
  }
});

// 自动标题
function autoTitle(session: { title: string }, content: string): string {
  if (session.title === '新会话' || session.title === '') {
    const clean = content.replace(/\s+/g, ' ').trim();
    return clean.slice(0, 30) || '新会话';
  }
  return session.title;
}

export default router;
