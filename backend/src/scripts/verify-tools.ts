/**
 * 虹启智AI指挥中心 - 步骤① 工具集自测脚本
 * 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹
 *
 * 运行: npx tsx src/scripts/verify-tools.ts
 * 不依赖任何外部 AI API，直接验证工具的正确性与安全性。
 */

import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { executeTool, TOOLS } from '../services/tools.js';
import { config } from '../config/index.js';

const ctx = { userId: 'verify-user-0001' };
let passed = 0;

async function check(label: string, fn: () => Promise<void> | void): Promise<void> {
  await fn();
  passed++;
  console.log(`  ✓ ${label}`);
}

console.log('='.repeat(60));
console.log('步骤① 统一工具集验证');
console.log('='.repeat(60));

await check('工具定义完整（6 个真实工具）', () => {
  const names = TOOLS.map(t => t.function.name);
  assert.deepStrictEqual(names, [
    'get_system_time', 'calculate', 'get_user_stats',
    'list_sessions', 'query_session', 'write_note',
  ]);
});

await check('calculate：四则混合与括号', async () => {
  const r = await executeTool('calculate', { expression: '(123+456)*2^3' }, ctx);
  assert.strictEqual(r, '(123+456)*2^3 = 4632');
});

await check('calculate：小数与负数', async () => {
  const r = await executeTool('calculate', { expression: '-3^2 + 10/4' }, ctx);
  assert.strictEqual(r, '-3^2 + 10/4 = -6.5');
});

await check('calculate：幂运算右结合', async () => {
  const r = await executeTool('calculate', { expression: '2^3^2' }, ctx);
  assert.strictEqual(r, '2^3^2 = 512');
});

await check('calculate：除零安全降级', async () => {
  const r = await executeTool('calculate', { expression: '1/0' }, ctx);
  assert.match(r, /工具执行失败.*除数不能为零/);
});

await check('calculate：拒绝代码注入（无 eval）', async () => {
  const r = await executeTool('calculate', { expression: 'process.exit(1)' }, ctx);
  assert.match(r, /无法解析/);
});

await check('get_system_time 返回中文时间', async () => {
  const r = await executeTool('get_system_time', {}, ctx);
  assert.match(r, /^当前时间: \d{4}\//);
});

await check('get_user_stats 返回结构化 JSON', async () => {
  const r = await executeTool('get_user_stats', {}, ctx);
  const obj = JSON.parse(r) as Record<string, number>;
  for (const key of ['sessions', 'messages', 'commands', 'runningCommands', 'files']) {
    assert.strictEqual(typeof obj[key], 'number', `${key} 应为数字`);
  }
});

await check('query_session：越权查询被拦截', async () => {
  const r = await executeTool('query_session', { sessionId: 'not-exist-session' }, ctx);
  assert.match(r, /不属于当前用户|不存在/);
});

await check('write_note：正常写入且路径安全', async () => {
  const r = await executeTool('write_note', { title: '验证笔记', content: '# 标题\n正文' }, ctx);
  assert.match(r, /笔记已保存: notes\//);
  const match = /notes\/(.+\.md)/.exec(r);
  assert.ok(match);
  const full = path.resolve(process.cwd(), config.upload.dir, 'notes', match![1]);
  assert.ok(fs.existsSync(full), `文件应存在: ${full}`);
  assert.strictEqual(fs.readFileSync(full, 'utf8'), '# 标题\n正文');
});

await check('write_note：文件名清洗（拒绝路径穿越）', async () => {
  const r = await executeTool('write_note', { title: '../../evil', content: 'safe' }, ctx);
  const match = /notes\/(.+\.md)/.exec(r);
  assert.ok(match);
  assert.ok(!match![1].includes('..'), '清洗后文件名不应含 ..');
});

await check('未知工具返回可用清单而非崩溃', async () => {
  const r = await executeTool('no_such_tool', {}, ctx);
  assert.match(r, /未知工具.*calculate/);
});

console.log('='.repeat(60));
console.log(`步骤① 验证通过：${passed}/${passed} 项`);
console.log('='.repeat(60));
