/**
 * 虹启智AI指挥中心 - 指令/任务路由 (指挥中心核心)
 * 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹
 */

import { Router } from 'express';
import { z } from 'zod';
import { dbUtils, generateId, now } from '../models/database.js';
import { AuthRequest } from '../middleware/auth.js';
import { emitToUser } from '../socket.js';
import { executeCommand, cancelCommand } from '../services/executor.js';

const router = Router();

const createCommandSchema = z.object({
  type: z.enum(['chat', 'code', 'analysis', 'workflow', 'custom']).default('chat'),
  title: z.string().min(1).max(200),
  description: z.string().max(5000).optional().nullable(),
  sessionId: z.string().min(1).optional().nullable(),
  input: z.record(z.any()).optional(),
});

// 创建指令
router.post('/', (req: AuthRequest, res) => {
  try {
    if (!req.user) return res.status(401).json({ error: '未授权' });

    const data = createCommandSchema.parse(req.body);
    const id = generateId();
    const ts = now();

    dbUtils.createCommand.run(
      id,
      req.user.id,
      data.sessionId || null,
      data.type,
      data.title,
      data.description || null,
      'pending',
      data.input ? JSON.stringify(data.input) : null,
      ts
    );

    res.status(201).json({ commandId: id, status: 'pending' });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: '参数错误', details: error.errors });
    }
    console.error('[Commands] Create error:', error);
    res.status(500).json({ error: '创建指令失败' });
  }
});

// 执行指令 (创建后立即调度，或单独触发待执行指令)
router.post('/:id/execute', (req: AuthRequest, res) => {
  if (!req.user) return res.status(401).json({ error: '未授权' });

  const command = dbUtils.getCommand.get(req.params.id) as
    | { user_id: string; status: string }
    | undefined;

  if (!command || command.user_id !== req.user.id) {
    return res.status(404).json({ error: '指令不存在' });
  }

  if (command.status === 'completed' || command.status === 'cancelled') {
    return res.status(400).json({ error: '指令已结束，无法再次执行' });
  }

  // 调度异步执行
  executeCommand(req.params.id);

  res.json({ message: '指令已调度执行', commandId: req.params.id, status: 'running' });
});

// 获取指令列表
router.get('/', (req: AuthRequest, res) => {
  if (!req.user) return res.status(401).json({ error: '未授权' });

  const commands = dbUtils.getCommandsByUser.all(req.user.id) as Array<{
    id: string;
    type: string;
    title: string;
    description: string | null;
    status: string;
    progress: number;
    created_at: number;
    completed_at: number | null;
  }>;

  res.json({
    commands: commands.map(c => ({
      id: c.id,
      type: c.type,
      title: c.title,
      description: c.description,
      status: c.status,
      progress: c.progress,
      createdAt: c.created_at,
      completedAt: c.completed_at,
    })),
  });
});

// 获取单个指令
router.get('/:id', (req: AuthRequest, res) => {
  if (!req.user) return res.status(401).json({ error: '未授权' });

  const command = dbUtils.getCommand.get(req.params.id) as
    | { id: string; user_id: string; type: string; title: string; status: string; input_data: string | null; output_data: string | null; progress: number; created_at: number; completed_at: number | null }
    | undefined;

  if (!command || command.user_id !== req.user.id) {
    return res.status(404).json({ error: '指令不存在' });
  }

  res.json({
    command: {
      id: command.id,
      type: command.type,
      title: command.title,
      status: command.status,
      input: command.input_data ? JSON.parse(command.input_data) : undefined,
      output: command.output_data ? JSON.parse(command.output_data) : undefined,
      progress: command.progress,
      createdAt: command.created_at,
      completedAt: command.completed_at,
    },
  });
});

// 取消指令
router.post('/:id/cancel', (req: AuthRequest, res) => {
  if (!req.user) return res.status(401).json({ error: '未授权' });

  const command = dbUtils.getCommand.get(req.params.id) as
    | { user_id: string; status: string }
    | undefined;

  if (!command || command.user_id !== req.user.id) {
    return res.status(404).json({ error: '指令不存在' });
  }

  const ts = now();
  // 关键修复：真正中止底层 AI 请求，否则任务仍在后台跑完并覆盖为 completed
  cancelCommand(req.params.id);
  dbUtils.updateCommand.run('cancelled', null, '用户取消', 0, ts, ts, req.params.id);

  // 推送取消事件
  emitToUser(req.user.id, 'command:update', { commandId: req.params.id, status: 'cancelled' });

  res.json({ message: '指令已取消', status: 'cancelled' });
});

// 删除指令
router.delete('/:id', (req: AuthRequest, res) => {
  if (!req.user) return res.status(401).json({ error: '未授权' });

  const command = dbUtils.getCommand.get(req.params.id) as
    | { user_id: string }
    | undefined;

  if (!command || command.user_id !== req.user.id) {
    return res.status(404).json({ error: '指令不存在' });
  }

  dbUtils.deleteCommand.run(req.params.id);
  res.json({ message: '删除成功' });
});

export default router;