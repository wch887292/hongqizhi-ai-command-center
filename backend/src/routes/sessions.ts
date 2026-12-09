/**
 * 虹启智AI指挥中心 - 会话路由
 * 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹
 */

import { Router } from 'express';
import { z } from 'zod';
import { dbUtils, generateId, now } from '../models/database.js';
import { AuthRequest } from '../middleware/auth.js';
import { aiService } from '../services/ai.js';

const router = Router();

// 创建会话
const createSessionSchema = z.object({
  title: z.string().min(1).max(200).default('新会话'),
  model: z.string().min(1).optional(),
  provider: z.string().min(1).optional(),
  systemPrompt: z.string().max(10000).optional().nullable(),
  temperature: z.number().min(0).max(2).optional(),
  maxTokens: z.number().int().min(1).max(32768).optional(),
});

router.post('/', (req: AuthRequest, res) => {
  try {
    if (!req.user) return res.status(401).json({ error: '未授权' });

    const data = createSessionSchema.parse(req.body);
    const provider = data.provider || aiService.getProviderName();
    const model = data.model || aiService.getDefaultModel(provider);
    const id = generateId();
    const ts = now();

    dbUtils.createSession.run(
      id,
      req.user.id,
      data.title,
      model,
      provider,
      data.systemPrompt || null,
      data.temperature ?? 0.7,
      data.maxTokens ?? 4096,
      ts,
      ts
    );

    res.status(201).json({ sessionId: id });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: '参数错误', details: error.errors });
    }
    console.error('[Sessions] Create error:', error);
    res.status(500).json({ error: '创建会话失败' });
  }
});

// 获取会话列表
router.get('/', (req: AuthRequest, res) => {
  if (!req.user) return res.status(401).json({ error: '未授权' });

  const sessions = dbUtils.getSessionsByUser.all(req.user.id) as Array<{
    id: string;
    title: string;
    model: string;
    provider: string;
    is_pinned: number;
    created_at: number;
    updated_at: number;
  }>;

  res.json({
    sessions: sessions.map(s => ({
      id: s.id,
      title: s.title,
      model: s.model,
      provider: s.provider,
      isPinned: !!s.is_pinned,
      createdAt: s.created_at,
      updatedAt: s.updated_at,
    })),
  });
});

// 获取会话详情
router.get('/:id', (req: AuthRequest, res) => {
  if (!req.user) return res.status(401).json({ error: '未授权' });

  const session = dbUtils.getSession.get(req.params.id) as
    | { id: string; user_id: string; title: string; model: string; provider: string; system_prompt: string | null; temperature: number; max_tokens: number; is_pinned: number; created_at: number; updated_at: number }
    | undefined;

  if (!session || session.user_id !== req.user.id) {
    return res.status(404).json({ error: '会话不存在' });
  }

  const messages = dbUtils.getMessagesBySession.all(session.id) as Array<{
    id: string;
    role: string;
    content: string;
    reasoning: string | null;
    tool_calls: string | null;
    created_at: number;
  }>;

  res.json({
    session: {
      id: session.id,
      title: session.title,
      model: session.model,
      provider: session.provider,
      systemPrompt: session.system_prompt,
      temperature: session.temperature,
      maxTokens: session.max_tokens,
      isPinned: !!session.is_pinned,
      createdAt: session.created_at,
      updatedAt: session.updated_at,
    },
    messages: messages.map(m => ({
      id: m.id,
      role: m.role,
      content: m.content,
      reasoning: m.reasoning,
      toolCalls: m.tool_calls ? JSON.parse(m.tool_calls) : undefined,
      createdAt: m.created_at,
    })),
  });
});

// 更新会话
const updateSessionSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  model: z.string().min(1).optional(),
  provider: z.string().min(1).optional(),
  systemPrompt: z.string().max(10000).optional().nullable(),
  temperature: z.number().min(0).max(2).optional(),
  maxTokens: z.number().int().min(1).max(32768).optional(),
  isPinned: z.boolean().optional(),
});

router.patch('/:id', (req: AuthRequest, res) => {
  try {
    if (!req.user) return res.status(401).json({ error: '未授权' });

    const session = dbUtils.getSession.get(req.params.id) as
      | { user_id: string; title: string; model: string; provider: string; system_prompt: string | null; temperature: number; max_tokens: number }
      | undefined;

    if (!session || session.user_id !== req.user.id) {
      return res.status(404).json({ error: '会话不存在' });
    }

    const data = updateSessionSchema.parse(req.body || {});
    const ts = now();

    dbUtils.updateSession.run(
      data.title ?? session.title,
      data.model ?? session.model,
      data.provider ?? session.provider,
      data.systemPrompt !== undefined ? data.systemPrompt : session.system_prompt,
      data.temperature ?? session.temperature,
      data.maxTokens ?? session.max_tokens,
      data.isPinned ? 1 : 0,
      ts,
      req.params.id
    );

    if (data.isPinned !== undefined) {
      dbUtils.pinSession.run(data.isPinned ? 1 : 0, ts, req.params.id);
    }

    res.json({ message: '更新成功' });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: '参数错误', details: error.errors });
    }
    console.error('[Sessions] Update error:', error);
    res.status(500).json({ error: '更新会话失败' });
  }
});

// 删除会话
router.delete('/:id', (req: AuthRequest, res) => {
  if (!req.user) return res.status(401).json({ error: '未授权' });

  const session = dbUtils.getSession.get(req.params.id) as
    | { user_id: string }
    | undefined;

  if (!session || session.user_id !== req.user.id) {
    return res.status(404).json({ error: '会话不存在' });
  }

  dbUtils.deleteSession.run(req.params.id);
  res.json({ message: '删除成功' });
});

// 清空会话消息
router.delete('/:id/messages', (req: AuthRequest, res) => {
  if (!req.user) return res.status(401).json({ error: '未授权' });

  const session = dbUtils.getSession.get(req.params.id) as
    | { user_id: string }
    | undefined;

  if (!session || session.user_id !== req.user.id) {
    return res.status(404).json({ error: '会话不存在' });
  }

  dbUtils.deleteMessagesBySession.run(req.params.id);
  res.json({ message: '消息已清空' });
});

export default router;