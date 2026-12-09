/**
 * 虹启智AI指挥中心 - 工作流编排引擎（串行/并行/条件分支/定时）
 * 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹
 *
 * 零新增依赖：精简 cron 解析 + 拓扑分批 + 条件表达式求值。
 */

import { db, generateId, now } from '../models/database.js';
import { aiService } from './ai.js';
import { runAgentLoop } from './agent.js';
import { buildUserProfile } from './memory.js';
import { emitToUser } from '../socket.js';

export interface WorkflowStepRow {
  id: string;
  workflow_id: string;
  step_key: string;
  name: string;
  command_type: string;
  prompt: string;
  depends_on: string | null;
  condition_expr: string | null;
  sort_order: number;
}

export interface WorkflowRow {
  id: string;
  user_id: string;
  name: string;
  description: string | null;
  enabled: number;
  schedule_cron: string | null;
  last_run_at: number | null;
  next_run_at: number | null;
}

export interface StepResult {
  stepKey: string;
  name: string;
  status: 'completed' | 'skipped' | 'failed';
  content?: string;
  error?: string;
  durationMs: number;
}

export interface WorkflowRunResult {
  runId: string;
  status: 'completed' | 'failed';
  steps: StepResult[];
}

// ── 条件表达式：极简安全求值（无 eval）──────────────────────────
/**
 * 语法： "stepKey.contains(文本)" 或 "stepKey.notContains(文本)"
 * 例： "research.contains(已完成)" ——  research 步骤输出包含"已完成"时才执行本步骤
 */
function evaluateCondition(
  expr: string | null,
  results: Map<string, StepResult>
): { ok: boolean; error?: string } {
  if (!expr || !expr.trim()) return { ok: true };
  const match = /^([\w-]+)\.(contains|notContains)\(([\s\S]*)\)$/.exec(expr.trim());
  if (!match) return { ok: false, error: `条件表达式语法错误: ${expr}` };

  const [, stepKey, op, needle] = match;
  const source = results.get(stepKey);
  if (!source) return { ok: false, error: `条件引用的步骤不存在或尚未执行: ${stepKey}` };
  const hit = (source.content || '').includes(needle);
  return { ok: op === 'contains' ? hit : !hit };
}

// ── 拓扑分批：同一批次内的步骤并行执行 ─────────────────────────
function buildBatches(steps: WorkflowStepRow[]): string[][] {
  const byKey = new Map(steps.map(s => [s.step_key, s]));
  const deps = new Map(steps.map(s => {
    const explicit = s.depends_on ? s.depends_on.split(',').map(x => x.trim()).filter(Boolean) : [];
    // 条件表达式隐含数据依赖：被引用的步骤必须先执行完才能求值
    const condMatch = s.condition_expr ? /^([\w-]+)\./.exec(s.condition_expr.trim()) : null;
    const implicit = condMatch && condMatch[1] !== s.step_key ? [condMatch[1]] : [];
    return [s.step_key, Array.from(new Set([...explicit, ...implicit]))] as [string, string[]];
  }));
  const batches: string[][] = [];
  const done = new Set<string>();
  const remaining = new Set(steps.map(s => s.step_key));

  while (remaining.size > 0) {
    const ready = Array.from(remaining).filter(key => {
      const d = deps.get(key) || [];
      return d.every(dep => done.has(dep) || !byKey.has(dep));
    });
    if (ready.length === 0) {
      // 循环依赖：把剩余全部放一批，让执行阶段报依赖缺失而不是死循环
      batches.push(Array.from(remaining));
      break;
    }
    ready.sort((a, b) => (byKey.get(a)!.sort_order - byKey.get(b)!.sort_order));
    batches.push(ready);
    ready.forEach(k => { done.add(k); remaining.delete(k); });
  }
  return batches;
}

// ── 精简 cron：支持 "*/N * * * *" "M H * * *" "@daily" "@hourly" ──
export function parseCron(expr: string): { kind: 'interval' | 'daily' | 'hourly'; minutes?: number; hour?: number; minute?: number } | null {
  const e = expr.trim();
  if (e === '@hourly') return { kind: 'hourly' };
  if (e === '@daily') return { kind: 'daily', hour: 0, minute: 0 };

  const every = /^\*\/(\d+)\s+\*\s+\*\s+\*\s+\*$/.exec(e);
  if (every) {
    const n = parseInt(every[1], 10);
    return n > 0 ? { kind: 'interval', minutes: n } : null;
  }

  const daily = /^(\d{1,2})\s+(\d{1,2})\s+\*\s+\*\s+\*$/.exec(e);
  if (daily) {
    const minute = parseInt(daily[1], 10);
    const hour = parseInt(daily[2], 10);
    if (minute >= 0 && minute < 60 && hour >= 0 && hour < 24) {
      return { kind: 'daily', hour, minute };
    }
  }
  return null;
}

/** 计算下一次运行时间（毫秒时间戳） */
export function nextRunTime(expr: string, fromMs: number = Date.now()): number | null {
  const parsed = parseCron(expr);
  if (!parsed) return null;
  const from = new Date(fromMs);
  if (parsed.kind === 'interval') {
    return fromMs + parsed.minutes! * 60 * 1000;
  }
  const next = new Date(from);
  next.setSeconds(0, 0);
  if (parsed.kind === 'hourly') {
    next.setMinutes(from.getMinutes() + 60);
  } else {
    next.setHours(parsed.hour!, parsed.minute!, 0, 0);
    if (next.getTime() <= fromMs) next.setDate(next.getDate() + 1);
  }
  return next.getTime();
}

// ── 执行单个步骤 ────────────────────────────────────────────────
async function executeStep(
  step: WorkflowStepRow,
  userId: string,
  provider: string,
  model: string
): Promise<StepResult> {
  const start = now();
  try {
    const result = await runAgentLoop({
      baseMessages: [
        { role: 'system', content: `你是工作流步骤「${step.name}」的执行器。${buildUserProfile(userId)}` },
        { role: 'user', content: step.prompt },
      ],
      model,
      provider,
      temperature: 0.7,
      maxTokens: 4096,
      maxRounds: 3,
      useTools: true,
      toolContext: { userId },
    });
    return {
      stepKey: step.step_key,
      name: step.name,
      status: 'completed',
      content: result.content,
      durationMs: now() - start,
    };
  } catch (error) {
    return {
      stepKey: step.step_key,
      name: step.name,
      status: 'failed',
      error: error instanceof Error ? error.message : String(error),
      durationMs: now() - start,
    };
  }
}

// ── 运行整个工作流 ──────────────────────────────────────────────
export async function runWorkflow(workflowId: string, triggeredBy: 'manual' | 'schedule' = 'manual'): Promise<WorkflowRunResult | null> {
  const wf = db.prepare('SELECT * FROM workflows WHERE id = ?').get(workflowId) as WorkflowRow | undefined;
  if (!wf) return null;

  const steps = db.prepare('SELECT * FROM workflow_steps WHERE workflow_id = ? ORDER BY sort_order ASC')
    .all(workflowId) as WorkflowStepRow[];
  if (steps.length === 0) return null;

  const runId = generateId();
  const startTs = now();
  db.prepare('INSERT INTO workflow_runs (id, workflow_id, user_id, status, step_results, started_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(runId, workflowId, wf.user_id, 'running', null, startTs);

  const provider = aiService.getProviderName();
  const model = aiService.getDefaultModel(provider);
  const results = new Map<string, StepResult>();
  const allResults: StepResult[] = [];
  const byKey = new Map(steps.map(s => [s.step_key, s]));
  const batches = buildBatches(steps);

  emitToUser(wf.user_id, 'workflow:update', { workflowId, runId, status: 'running', triggeredBy });

  let failed = false;
  for (const batch of batches) {
    // 批次内并行；每步先做条件判断
    const tasks = batch.map(async (key) => {
      const step = byKey.get(key)!;
      const cond = evaluateCondition(step.condition_expr, results);
      if (!cond.ok) {
        const r: StepResult = {
          stepKey: key,
          name: step.name,
          status: 'skipped',
          error: cond.error || '条件不满足',
          durationMs: 0,
        };
        results.set(key, r);
        return r;
      }
      // 依赖步骤失败则本步骤跳过
      const deps = step.depends_on ? step.depends_on.split(',').map(x => x.trim()).filter(Boolean) : [];
      if (deps.some(d => results.get(d)?.status === 'failed')) {
        const r: StepResult = {
          stepKey: key, name: step.name, status: 'skipped',
          error: '上游步骤失败', durationMs: 0,
        };
        results.set(key, r);
        return r;
      }
      const r = await executeStep(step, wf.user_id, provider, model);
      results.set(key, r);
      return r;
    });
    const batchResults = await Promise.all(tasks);
    allResults.push(...batchResults);
    if (batchResults.some(r => r.status === 'failed')) failed = true;
  }

  const status = failed ? 'failed' : 'completed';
  const doneTs = now();
  db.prepare('UPDATE workflow_runs SET status = ?, step_results = ?, completed_at = ? WHERE id = ?')
    .run(status, JSON.stringify(allResults), doneTs, runId);
  db.prepare('UPDATE workflows SET last_run_at = ?, next_run_at = ?, updated_at = ? WHERE id = ?')
    .run(doneTs, wf.schedule_cron ? nextRunTime(wf.schedule_cron, doneTs) : null, doneTs, workflowId);

  emitToUser(wf.user_id, 'workflow:update', { workflowId, runId, status, steps: allResults });
  return { runId, status, steps: allResults };
}

// ── 定时调度器（每 30 秒扫描一次到期工作流）─────────────────────
let schedulerTimer: ReturnType<typeof setInterval> | null = null;

export function startWorkflowScheduler(): void {
  if (schedulerTimer) return;
  schedulerTimer = setInterval(() => {
    try {
      const due = db.prepare(
        'SELECT id FROM workflows WHERE enabled = 1 AND schedule_cron IS NOT NULL AND (next_run_at IS NULL OR next_run_at <= ?)'
      ).all(now()) as Array<{ id: string }>;
      for (const wf of due) {
        // 先推进 next_run_at 再执行，避免重复触发
        const row = db.prepare('SELECT schedule_cron FROM workflows WHERE id = ?').get(wf.id) as { schedule_cron: string };
        db.prepare('UPDATE workflows SET next_run_at = ? WHERE id = ?')
          .run(nextRunTime(row.schedule_cron, now()), wf.id);
        void runWorkflow(wf.id, 'schedule');
      }
    } catch (error) {
      console.error('[Workflow] 调度器异常:', error);
    }
  }, 30 * 1000);
  console.log('[Workflow] 定时调度器已启动');
}

export function stopWorkflowScheduler(): void {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}
