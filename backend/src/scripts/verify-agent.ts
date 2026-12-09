/**
 * 虹启智AI指挥中心 - 步骤② Agent 循环验证脚本
 * 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹
 *
 * 运行: npx tsx src/scripts/verify-agent.ts
 * 用 mock 的 AI 流式响应 + 真实 HTTP 请求，同时验证流式/非流式两条路径。
 */

import assert from 'assert';
import express from 'express';
import type { AddressInfo } from 'net';
import { initDatabase, db, dbUtils, now } from '../models/database.js';
import { authMiddleware, generateToken } from '../middleware/auth.js';
import chatRoutes from '../routes/chat.js';
import { aiService, type AIMessage, type AIStreamChunk } from '../services/ai.js';
import { rebuildHistory } from '../services/agent.js';

initDatabase();

// ── 测试数据 ──────────────────────────────────────────────────
const userId = 'agent-verify-user';
const sessionId = 'agent-verify-session';
// 幂等：清理上次运行留下的测试数据（外键级联清理会话与消息）
db.prepare('DELETE FROM users WHERE id = ?').run(userId);
dbUtils.createUser.run(userId, 'agentverify', null, 'x', 'Agent验证用户', 'user', now(), now());
dbUtils.createSession.run(sessionId, userId, 'Agent验证会话', 'test-model', 'test-provider', null, 0.7, 4096, now(), now());

// ── Mock AI：第 1 轮调 calculate，第 2 轮给最终答案 ────────────
let round = 0;
let secondRoundMessages: AIMessage[] = [];
(aiService as unknown as {
  streamComplete: (o: unknown) => AsyncGenerator<AIStreamChunk>;
}).streamComplete = async function* () {
  round++;
  if (round === 1) {
    yield {
      content: '',
      toolCalls: [{
        index: 0,
        id: 'call_calc_1',
        type: 'function',
        function: { name: 'calculate', arguments: '{"expression":"6*7"}' },
      }],
      done: false,
    };
    yield { content: '', done: true };
  } else {
    secondRoundMessages = (arguments[0] as { messages: AIMessage[] }).messages;
    yield { content: '答案是 42', done: false };
    yield {
      content: '',
      done: true,
      usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
    };
  }
};

// ── 起一个最小 HTTP 服务挂真实 chat 路由 ──────────────────────
const app = express();
app.use(express.json());
app.use('/api/chat', authMiddleware, chatRoutes);
const server = app.listen(0);
await new Promise<void>(resolve => server.once('listening', () => resolve()));
const port = (server.address() as AddressInfo).port;
const token = generateToken({ id: userId, username: 'agentverify', role: 'user' });

let passed = 0;
async function check(label: string, fn: () => void | Promise<void>): Promise<void> {
  await fn();
  passed++;
  console.log(`  ✓ ${label}`);
}

function postChat(stream: boolean): Promise<Response> {
  return fetch(`http://127.0.0.1:${port}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ sessionId, content: '算一下 6*7', stream, maxToolRounds: 3 }),
  });
}

console.log('='.repeat(60));
console.log('步骤② Agent 循环验证（真实 HTTP + mock AI）');
console.log('='.repeat(60));

// ── 1. 非流式路径也执行工具 ────────────────────────────────────
await check('非流式路径执行工具调用', async () => {
  round = 0;
  const res = await postChat(false);
  assert.strictEqual(res.status, 200);
  const body = await res.json() as {
    message: { content: string };
    meta: { rounds: number; toolsExecuted: number };
    usage: { totalTokens: number };
  };
  assert.strictEqual(body.message.content, '答案是 42');
  assert.strictEqual(body.meta.toolsExecuted, 1);
  assert.strictEqual(body.meta.rounds, 1);
  assert.strictEqual(body.usage.totalTokens, 15);

  assert.ok(secondRoundMessages.some(m => m.role === 'tool' && m.content.includes('6*7 = 42')),
    '第二轮上下文应包含工具结果');
  assert.ok(secondRoundMessages.some(m => m.role === 'assistant' && m.tool_calls?.length === 1),
    '第二轮上下文应包含带 tool_calls 的 assistant 消息');
});

// ── 2. 流式路径同样执行工具并发事件 ────────────────────────────
await check('流式路径执行工具并推送 SSE 事件', async () => {
  round = 0;
  const res = await postChat(true);
  assert.strictEqual(res.status, 200);
  assert.match(res.headers.get('content-type') || '', /text\/event-stream/);
  const text = await res.text();
  assert.match(text, /event: tool_start/);
  assert.match(text, /event: tool_result/);
  assert.match(text, /6\*7 = 42/);
  assert.match(text, /event: done/);
  assert.match(text, /答案是 42/);

  assert.ok(secondRoundMessages.some(m => m.role === 'tool' && m.content.includes('6*7 = 42')));
});

// ── 3. 工具链落库闭环 ──────────────────────────────────────────
await check('工具轮消息落库且历史重建保留 tool_calls', () => {
  const rows = dbUtils.getMessagesBySession.all(sessionId) as Array<{
    role: string;
    content: string;
    reasoning: string | null;
    tool_calls: string | null;
    tool_call_id: string | null;
  }>;
  const withTools = rows.filter(m => m.role === 'assistant' && m.tool_calls);
  const toolResults = rows.filter(m => m.role === 'tool');
  assert.ok(withTools.length >= 2, `应有 2 条带 tool_calls 的 assistant 消息，实际 ${withTools.length}`);
  assert.ok(toolResults.length >= 2, `应有 2 条 tool 消息，实际 ${toolResults.length}`);
  assert.ok(toolResults.some(m => m.tool_call_id === 'call_calc_1'));

  const rebuilt = rebuildHistory(rows);
  assert.ok(rebuilt.some(m => m.role === 'assistant' && m.tool_calls?.length === 1));
  assert.ok(rebuilt.some(m => m.role === 'tool' && m.tool_call_id === 'call_calc_1'));
});

// ── 4. 禁用工具时两条路径均不调工具 ────────────────────────────
await check('enableTools=false 时不执行工具', async () => {
  round = 0;
  const res = await fetch(`http://127.0.0.1:${port}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ sessionId, content: '只是聊天', stream: false, enableTools: false }),
  });
  assert.strictEqual(res.status, 200);
  const body = await res.json() as { meta: { toolsExecuted: number } };
  assert.strictEqual(body.meta.toolsExecuted, 0);
});

await new Promise<void>(resolve => server.close(() => resolve()));

console.log('='.repeat(60));
console.log(`步骤② 验证通过：${passed}/${passed} 项`);
console.log('='.repeat(60));
