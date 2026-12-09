/**
 * 虹启智AI指挥中心 - 步骤④ 记忆系统验证脚本
 * 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹
 *
 * 运行: npx tsx src/scripts/verify-memory.ts
 */

import assert from 'assert';
import { initDatabase, db, dbUtils, generateId, now } from '../models/database.js';
import { buildUserProfile, compressHistory, buildSystemContext, type MemoryRow } from '../services/memory.js';
import type { AIMessage } from '../services/ai.js';

initDatabase();

const userId = 'memory-verify-user';
db.prepare('DELETE FROM users WHERE id = ?').run(userId);
dbUtils.createUser.run(userId, 'memoryverify', null, 'x', '记忆验证用户', 'user', now(), now());

let passed = 0;
async function check(label: string, fn: () => void | Promise<void>): Promise<void> {
  await fn();
  passed++;
  console.log(`  ✓ ${label}`);
}

console.log('='.repeat(60));
console.log('步骤④ 记忆系统验证');
console.log('='.repeat(60));

await check('用户画像含称呼、角色与使用情况', () => {
  const profile = buildUserProfile(userId);
  assert.match(profile, /记忆验证用户/);
  assert.match(profile, /【用户画像】/);
  assert.match(profile, /账号 memoryverify/);
  assert.match(profile, /role|user/);
});

await check('不存在用户时画像为空字符串', () => {
  assert.strictEqual(buildUserProfile('no-such-user'), '');
});

await check('buildSystemContext 合并会话提示与画像', () => {
  const msgs = buildSystemContext(userId, '你是测试助手');
  assert.strictEqual(msgs.length, 1);
  assert.strictEqual(msgs[0].role, 'system');
  assert.match(msgs[0].content, /你是测试助手/);
  assert.match(msgs[0].content, /记忆验证用户/);
});

await check('短历史不压缩，原样返回', () => {
  const rows: MemoryRow[] = Array.from({ length: 10 }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'assistant',
    content: `消息${i}`,
    reasoning: null,
    tool_calls: null,
    tool_call_id: null,
    created_at: now(),
  }));
  const result = compressHistory(rows, { keepRecent: 20 });
  assert.strictEqual(result.length, 10);
  assert.ok(!result.some(m => m.content?.includes('历史会话摘要')));
});

await check('长历史压缩：摘要 + 最近完整消息', () => {
  const rows: MemoryRow[] = Array.from({ length: 40 }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'assistant',
    content: `消息${i}`,
    reasoning: null,
    tool_calls: null,
    tool_call_id: null,
    created_at: now() - (40 - i) * 1000,
  }));
  const result = compressHistory(rows, { keepRecent: 10 });
  assert.strictEqual(result[0].role, 'system');
  assert.match(result[0].content!, /历史会话摘要/);
  assert.match(result[0].content!, /共 30 条更早消息/);
  assert.strictEqual(result.length, 11); // 1 摘要 + 10 最近
  assert.ok(result.some(m => m.content?.includes('消息39')));
});

await check('工具轮边界对齐：tool 不脱离配对的 assistant', () => {
  // 共 30 条：0-18 旧消息，19 assistant(tool_calls)，20 tool，21-29 新消息
  // keepRecent=10 → rawCut=20 正好落在 tool 上，触发 alignCut 向前回溯
  const rows: MemoryRow[] = [];
  for (let i = 0; i < 19; i++) {
    rows.push({
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `旧消息${i}`,
      reasoning: null,
      tool_calls: null,
      tool_call_id: null,
      created_at: now() - (30 - i) * 1000,
    });
  }
  rows.push({
    role: 'assistant',
    content: '',
    reasoning: null,
    tool_calls: JSON.stringify([{ id: 'c1', function: { name: 'calculate', arguments: '{}' } }]),
    tool_call_id: null,
    created_at: now() - 11 * 1000,
  });
  rows.push({
    role: 'tool',
    content: '工具结果',
    reasoning: null,
    tool_calls: null,
    tool_call_id: 'c1',
    created_at: now() - 10 * 1000,
  });
  for (let i = 0; i < 9; i++) {
    rows.push({
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `新消息${i}`,
      reasoning: null,
      tool_calls: null,
      tool_call_id: null,
      created_at: now() - (9 - i) * 1000,
    });
  }
  assert.strictEqual(rows[20].role, 'tool', '前提：切点应落在 tool 上');

  const result: AIMessage[] = compressHistory(rows, { keepRecent: 10 });
  // 核心断言：任何 tool 消息的前面必须有带 tool_calls 的 assistant（不能落单在摘要里）
  for (let i = 0; i < result.length; i++) {
    if (result[i].role === 'tool') {
      const prev = result[i - 1];
      assert.ok(prev && prev.role === 'assistant' && prev.tool_calls?.length,
        `tool 消息 ${i} 前面必须有配对的 assistant(tool_calls)`);
    }
  }
  assert.ok(result.some(m => m.role === 'tool' && m.tool_call_id === 'c1'), '工具轮应完整保留在 recent');
});

await check('摘要包含工具调用名称与用户提问', () => {
  const rows: MemoryRow[] = Array.from({ length: 30 }, (_, i) => ({
    role: i % 3 === 0 ? 'user' : 'assistant',
    content: `关键问题${i}`,
    reasoning: null,
    tool_calls: i === 1 ? JSON.stringify([{ function: { name: 'get_user_stats' } }]) : null,
    tool_call_id: null,
    created_at: now() - (30 - i) * 1000,
  }));
  const result = compressHistory(rows, { keepRecent: 5 });
  assert.match(result[0].content!, /关键问题/);
  assert.match(result[0].content!, /get_user_stats/);
});

console.log('='.repeat(60));
console.log(`步骤④ 验证通过：${passed}/${passed} 项`);
console.log('='.repeat(60));
