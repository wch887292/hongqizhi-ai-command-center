/**
 * 虹启智AI指挥中心 - 步骤⑤ 工作流编排验证脚本
 * 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹
 *
 * 运行: npx tsx src/scripts/verify-workflow.ts
 */

import assert from 'assert';
import { initDatabase, db, generateId, now } from '../models/database.js';
import { aiService, type AIMessage, type AIStreamChunk } from '../services/ai.js';
import { runWorkflow, parseCron, nextRunTime } from '../services/workflow.js';

initDatabase();

const userId = 'workflow-verify-user';
db.prepare('DELETE FROM users WHERE id = ?').run(userId);
db.prepare('INSERT INTO users (id, username, password_hash, display_name, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
  .run(userId, 'workflowverify', 'x', '工作流验证用户', 'user', now(), now());

// Mock AI：输出内容里包含步骤名，便于条件分支判断
(aiService as unknown as {
  streamComplete: (o: { messages: AIMessage[] }) => AsyncGenerator<AIStreamChunk>;
}).streamComplete = async function* (opts) {
  const content = opts.messages[opts.messages.length - 1]?.content || '';
  yield { content: `已执行: ${content}`, done: false };
  yield { content: '', done: true, usage: { promptTokens: 5, completionTokens: 5, totalTokens: 10 } };
};

let passed = 0;
async function check(label: string, fn: () => void | Promise<void>): Promise<void> {
  await fn();
  passed++;
  console.log(`  ✓ ${label}`);
}

function createWorkflow(name: string, steps: Array<{
  key: string; prompt: string; depends?: string[]; condition?: string;
}>, cron: string | null): string {
  const id = generateId();
  const ts = now();
  db.prepare('INSERT INTO workflows (id, user_id, name, enabled, schedule_cron, next_run_at, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?, ?, ?)')
    .run(id, userId, name, cron, cron ? nextRunTime(cron, ts) : null, ts, ts);
  const ins = db.prepare('INSERT INTO workflow_steps (id, workflow_id, step_key, name, command_type, prompt, depends_on, condition_expr, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  steps.forEach((s, i) => {
    ins.run(generateId(), id, s.key, s.key, 'custom', s.prompt,
      s.depends?.length ? JSON.stringify(s.depends) : null, s.condition || null, i, ts);
  });
  return id;
}

console.log('='.repeat(60));
console.log('步骤⑤ 工作流编排验证');
console.log('='.repeat(60));

await check('cron 解析：间隔/每日/每小时', () => {
  assert.deepStrictEqual(parseCron('*/15 * * * *'), { kind: 'interval', minutes: 15 });
  assert.deepStrictEqual(parseCron('30 9 * * *'), { kind: 'daily', hour: 9, minute: 30 });
  assert.deepStrictEqual(parseCron('@daily'), { kind: 'daily', hour: 0, minute: 0 });
  assert.deepStrictEqual(parseCron('@hourly'), { kind: 'hourly' });
  assert.strictEqual(parseCron('无效表达式'), null);
});

await check('nextRunTime 计算正确', () => {
  const base = new Date('2026-12-09T08:30:00').getTime();
  assert.strictEqual(nextRunTime('*/15 * * * *', base)! - base, 15 * 60 * 1000);
  // cron 格式为「分 时 日 月 周」：30 9 * * * = 每天 09:30
  const daily = nextRunTime('30 9 * * *', base)!;
  assert.strictEqual(new Date(daily).getHours(), 9);
  assert.strictEqual(new Date(daily).getMinutes(), 30);
});

await check('串行依赖按序执行', async () => {
  const id = createWorkflow('串行流程', [
    { key: 'stepA', prompt: '任务A' },
    { key: 'stepB', prompt: '任务B', depends: ['stepA'] },
  ], null);
  const result = await runWorkflow(id);
  assert.ok(result);
  assert.strictEqual(result.status, 'completed');
  assert.strictEqual(result.steps.length, 2);
  assert.ok(result.steps[0].stepKey === 'stepA' && result.steps[1].stepKey === 'stepB');
  assert.match(result.steps[0].content!, /任务A/);
});

await check('并行步骤同批执行', async () => {
  const id = createWorkflow('并行流程', [
    { key: 'p1', prompt: '并行1' },
    { key: 'p2', prompt: '并行2' },
    { key: 'join', prompt: '汇聚', depends: ['p1', 'p2'] },
  ], null);
  const result = await runWorkflow(id);
  assert.ok(result);
  assert.strictEqual(result.status, 'completed');
  const order = result.steps.map(s => s.stepKey);
  assert.deepStrictEqual(order.slice(0, 2).sort(), ['p1', 'p2']);
  assert.strictEqual(order[2], 'join');
});

await check('条件分支：满足则执行，不满足则跳过', async () => {
  const id = createWorkflow('条件流程', [
    { key: 'gate', prompt: '前置任务' },
    { key: 'yes', prompt: '通过后执行', condition: 'gate.contains(已执行)' },
    { key: 'no', prompt: '不应执行', condition: 'gate.contains(不存在的关键词)' },
  ], null);
  const result = await runWorkflow(id);
  assert.ok(result);
  const yes = result.steps.find(s => s.stepKey === 'yes')!;
  const no = result.steps.find(s => s.stepKey === 'no')!;
  assert.strictEqual(yes.status, 'completed');
  assert.strictEqual(no.status, 'skipped');
});

await check('运行记录落库', () => {
  const rows = db.prepare('SELECT status, step_results FROM workflow_runs ORDER BY started_at DESC LIMIT 1')
    .get() as { status: string; step_results: string };
  assert.strictEqual(rows.status, 'completed');
  assert.ok(JSON.parse(rows.step_results).length > 0);
});

await check('定时工作流写入 next_run_at', () => {
  const id = createWorkflow('定时流程', [{ key: 't1', prompt: '定时 tasks' }], '*/30 * * * *');
  const row = db.prepare('SELECT schedule_cron, next_run_at FROM workflows WHERE id = ?').get(id) as {
    schedule_cron: string; next_run_at: number;
  };
  assert.strictEqual(row.schedule_cron, '*/30 * * * *');
  assert.ok(row.next_run_at, 'next_run_at 不应为空');
  assert.ok(row.next_run_at > now(), `next_run_at=${row.next_run_at} now=${now()}`);
});

console.log('='.repeat(60));
console.log(`步骤⑤ 验证通过：${passed}/${passed} 项`);
console.log('='.repeat(60));
