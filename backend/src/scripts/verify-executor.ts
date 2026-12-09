/**
 * 虹启智AI指挥中心 - 步骤③ 指令执行器 Agent 化验证脚本
 * 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹
 *
 * 运行: npx tsx src/scripts/verify-executor.ts
 * mock AI 响应，验证指令真正执行工具、结果落库、取消能中止。
 */

import assert from 'assert';
import { initDatabase, db, dbUtils, generateId, now } from '../models/database.js';
import { aiService, type AIMessage, type AIStreamChunk } from '../services/ai.js';
import { executeCommand, cancelCommand } from '../services/executor.js';

initDatabase();

const userId = 'exec-verify-user';
db.prepare('DELETE FROM users WHERE id = ?').run(userId);
dbUtils.createUser.run(userId, 'execverify', null, 'x', '执行器验证用户', 'user', now(), now());

// ── Mock AI ────────────────────────────────────────────────────
let secondRoundMessages: AIMessage[] = [];
let systemPromptSeen = '';
let delayCancelable = false;
let callIndex = 0;

(aiService as unknown as {
  streamComplete: (o: { messages: AIMessage[]; signal?: AbortSignal }) => AsyncGenerator<AIStreamChunk>;
}).streamComplete = async function* (opts) {
  callIndex++;
  systemPromptSeen = opts.messages.find(m => m.role === 'system')?.content || '';
  if (opts.signal?.aborted) throw new Error('aborted');

  if (callIndex === 1) {
    // 首轮：调用 get_user_stats
    yield {
      content: '',
      toolCalls: [{
        index: 0,
        id: 'call_stats_1',
        type: 'function',
        function: { name: 'get_user_stats', arguments: '{}' },
      }],
      done: false,
    };
    yield { content: '', done: true };
    return;
  }

  // 次轮：基于工具结果给结论
  if (delayCancelable) {
    await new Promise(r => setTimeout(r, 80));
    if (opts.signal?.aborted) throw new Error('aborted');
  }
  secondRoundMessages = opts.messages;
  yield { content: '统计完成：会话 0 个。', done: false };
  yield { content: '', done: true, usage: { promptTokens: 20, completionTokens: 8, totalTokens: 28 } };
};

let passed = 0;
async function check(label: string, fn: () => void | Promise<void>): Promise<void> {
  await fn();
  passed++;
  console.log(`  ✓ ${label}`);
}

function createCommand(type: string, title: string): string {
  const id = generateId();
  dbUtils.createCommand.run(id, userId, null, type, title, null, 'pending', null, now());
  return id;
}

async function waitStatus(id: string, statuses: string[], timeoutMs = 3000): Promise<string> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const row = dbUtils.getCommand.get(id) as { status: string } | undefined;
    if (row && statuses.includes(row.status)) return row.status;
    await new Promise(r => setTimeout(r, 20));
  }
  const row = dbUtils.getCommand.get(id) as { status: string } | undefined;
  return row?.status || 'missing';
}

console.log('='.repeat(60));
console.log('步骤③ 指令执行器 Agent 化验证');
console.log('='.repeat(60));

await check('analysis 指令执行真实工具并落库', async () => {
  callIndex = 0;
  const id = createCommand('analysis', '统计我的会话数');
  executeCommand(id);
  const status = await waitStatus(id, ['completed', 'failed']);
  assert.strictEqual(status, 'completed');

  const row = dbUtils.getCommand.get(id) as {
    status: string;
    progress: number;
    output_data: string;
  };
  assert.strictEqual(row.progress, 100);
  const output = JSON.parse(row.output_data) as {
    content: string;
    toolsExecuted: number;
    rounds: number;
    usage: { totalTokens: number };
  };
  assert.strictEqual(output.content, '统计完成：会话 0 个。');
  assert.strictEqual(output.toolsExecuted, 1);
  assert.strictEqual(output.rounds, 1);
  assert.strictEqual(output.usage.totalTokens, 28);
});

await check('系统提示注入工具策略与自检要求', () => {
  assert.match(systemPromptSeen, /数据分析专家/);
  assert.match(systemPromptSeen, /get_user_stats/);
  assert.match(systemPromptSeen, /自检/);
});

await check('工具真实结果进入第二轮上下文', () => {
  assert.ok(secondRoundMessages.some(m => m.role === 'tool' && m.content.includes('"sessions"')));
  assert.ok(secondRoundMessages.some(m => m.role === 'assistant' && m.tool_calls?.length === 1));
});

await check('取消指令真正中止后台任务', async () => {
  callIndex = 0;
  delayCancelable = true;
  const id = createCommand('custom', '可被取消的长任务');
  executeCommand(id);
  await new Promise(r => setTimeout(r, 10));
  assert.strictEqual(cancelCommand(id), true, '任务应处于 running 状态');
  const status = await waitStatus(id, ['cancelled', 'completed', 'failed']);
  assert.strictEqual(status, 'cancelled');
  delayCancelable = false;
});

console.log('='.repeat(60));
console.log(`步骤③ 验证通过：${passed}/${passed} 项`);
console.log('='.repeat(60));
