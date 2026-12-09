/**
 * 虹启智AI指挥中心 - 工作流编排路由
 * 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹
 */

import { Router } from 'express';
import { z } from 'zod';
import { db, generateId, now } from '../models/database.js';
import { AuthRequest } from '../middleware/auth.js';
import { runWorkflow, nextRunTime, type WorkflowRow, type WorkflowStepRow } from '../services/workflow.js';

const router = Router();

const stepSchema = z.object({
  stepKey: z.string().min(1).max(50).regex(/^[\w-]+$/),
  name: z.string().min(1).max(200),
  commandType: z.string().max(32).default('custom'),
  prompt: z.string().min(1).max(10000),
  dependsOn: z.array(z.string()).default([]),
  condition: z.string().max(500).optional().nullable(),
});

const createWorkflowSchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(2000).optional().nullable(),
  scheduleCron: z.string().max(50).optional().nullable(),
  steps: z.array(stepSchema).min(1).max(20),
});

// 创建工作流
router.post('/', (req: AuthRequest, res) => {
  try {
    if (!req.user) return res.status(401).json({ error: '未授权' });
    const data = createWorkflowSchema.parse(req.body);
    const cron = data.scheduleCron?.trim() || null;
    if (cron && !nextRunTime(cron)) {
      return res.status(400).json({ error: '定时表达式无效，支持 */N * * * *、M H * * *、@daily、@hourly' });
    }

    const keys = data.steps.map(s => s.stepKey);
    if (new Set(keys).size !== keys.length) {
      return res.status(400).json({ error: '步骤标识 stepKey 不能重复' });
    }

    const id = generateId();
    const ts = now();
    db.transaction(() => {
      db.prepare('INSERT INTO workflows (id, user_id, name, description, enabled, schedule_cron, next_run_at, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)')
        .run(id, req.user!.id, data.name, data.description || null, cron, cron ? nextRunTime(cron, ts) : null, ts, ts);
      const insertStep = db.prepare(
        'INSERT INTO workflow_steps (id, workflow_id, step_key, name, command_type, prompt, depends_on, condition_expr, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      );
      data.steps.forEach((s, i) => {
        insertStep.run(generateId(), id, s.stepKey, s.name, s.commandType, s.prompt,
          s.dependsOn.length ? JSON.stringify(s.dependsOn) : null, s.condition || null, i, ts);
      });
    })();

    res.status(201).json({ workflowId: id, status: 'created', scheduledAt: cron ? nextRunTime(cron, ts) : null });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: '参数错误', details: error.errors });
    }
    console.error('[Workflow] Create error:', error);
    res.status(500).json({ error: '创建工作流失败' });
  }
});

// 列表
router.get('/', (req: AuthRequest, res) => {
  if (!req.user) return res.status(401).json({ error: '未授权' });
  const rows = db.prepare(
    'SELECT id, name, description, enabled, schedule_cron, last_run_at, next_run_at, created_at FROM workflows WHERE user_id = ? ORDER BY created_at DESC'
  ).all(req.user.id) as Array<Record<string, unknown>>;
  res.json({ workflows: rows.map(r => ({
    id: r.id, name: r.name, description: r.description, enabled: !!r.enabled,
    scheduleCron: r.schedule_cron, lastRunAt: r.last_run_at, nextRunAt: r.next_run_at, createdAt: r.created_at,
  })) });
});

// 详情（含步骤）
router.get('/:id', (req: AuthRequest, res) => {
  if (!req.user) return res.status(401).json({ error: '未授权' });
  const wf = db.prepare('SELECT * FROM workflows WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id) as WorkflowRow | undefined;
  if (!wf) return res.status(404).json({ error: '工作流不存在' });
  const steps = db.prepare('SELECT * FROM workflow_steps WHERE workflow_id = ? ORDER BY sort_order ASC')
    .all(wf.id) as WorkflowStepRow[];
  const runs = db.prepare('SELECT id, status, started_at, completed_at FROM workflow_runs WHERE workflow_id = ? ORDER BY started_at DESC LIMIT 20')
    .all(wf.id);
  res.json({
    workflow: {
      id: wf.id, name: wf.name, description: wf.description, enabled: !!wf.enabled,
      scheduleCron: wf.schedule_cron, lastRunAt: wf.last_run_at, nextRunAt: wf.next_run_at,
    },
    steps: steps.map(s => ({
      stepKey: s.step_key, name: s.name, commandType: s.command_type, prompt: s.prompt,
      dependsOn: s.depends_on ? JSON.parse(s.depends_on) : [], condition: s.condition_expr,
    })),
    runs,
  });
});

// 手动触发
router.post('/:id/run', async (req: AuthRequest, res) => {
  if (!req.user) return res.status(401).json({ error: '未授权' });
  const wf = db.prepare('SELECT id FROM workflows WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id) as { id: string } | undefined;
  if (!wf) return res.status(404).json({ error: '工作流不存在' });
  const result = await runWorkflow(wf.id, 'manual');
  if (!result) return res.status(400).json({ error: '工作流无可执行步骤' });
  res.json(result);
});

// 启用/停用
router.patch('/:id', (req: AuthRequest, res) => {
  if (!req.user) return res.status(401).json({ error: '未授权' });
  const schema = z.object({ enabled: z.boolean() });
  const data = schema.parse(req.body);
  const wf = db.prepare('SELECT id, schedule_cron FROM workflows WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.user.id) as { id: string; schedule_cron: string | null } | undefined;
  if (!wf) return res.status(404).json({ error: '工作流不存在' });
  db.prepare('UPDATE workflows SET enabled = ?, next_run_at = ?, updated_at = ? WHERE id = ?')
    .run(data.enabled ? 1 : 0, data.enabled && wf.schedule_cron ? nextRunTime(wf.schedule_cron) : null, now(), wf.id);
  res.json({ message: data.enabled ? '工作流已启用' : '工作流已停用' });
});

// 删除
router.delete('/:id', (req: AuthRequest, res) => {
  if (!req.user) return res.status(401).json({ error: '未授权' });
  const wf = db.prepare('SELECT id FROM workflows WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id) as { id: string } | undefined;
  if (!wf) return res.status(404).json({ error: '工作流不存在' });
  db.prepare('DELETE FROM workflows WHERE id = ?').run(wf.id);
  res.json({ message: '删除成功' });
});

export default router;
