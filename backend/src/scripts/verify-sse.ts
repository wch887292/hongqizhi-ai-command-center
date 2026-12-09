/**
 * 虹启智AI指挥中心 - 步骤⑥ SSE 状态机验证脚本（前端部分）
 * 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹
 *
 * 运行: npx tsx src/scripts/verify-sse.ts
 */

import assert from 'assert';

// 前端 api.ts 不在后端 rootDir 内，用运行时动态 import 避免污染后端 tsc 构建。
// @ts-expect-error 跨 rootDir 的动态 import 仅运行时解析
const { createSSEParser } = await import('../../../frontend/src/services/api.js') as {
  createSSEParser: (onEvent: (event: string, payload: Record<string, unknown>) => void) => {
    push: (chunk: string) => void;
    end: () => void;
  };
};

let passed = 0;
async function check(label: string, fn: () => void | Promise<void>): Promise<void> {
  await fn();
  passed++;
  console.log(`  ✓ ${label}`);
}

function collect(chunks: string[]): Array<{ event: string; payload: Record<string, unknown> }> {
  const events: Array<{ event: string; payload: Record<string, unknown> }> = [];
  const parser = createSSEParser((event, payload) => events.push({ event, payload }));
  chunks.forEach(c => parser.push(c));
  parser.end();
  return events;
}

console.log('='.repeat(60));
console.log('步骤⑥ SSE 状态机验证（前端）');
console.log('='.repeat(60));

await check('标准单事件解析', () => {
  const events = collect(['event: delta\ndata: {"content":"你好"}\n\n']);
  assert.strictEqual(events.length, 1);
  assert.strictEqual(events[0].event, 'delta');
  assert.strictEqual(events[0].payload.content, '你好');
});

await check('分片到达（半个事件跨 chunk）', () => {
  const events = collect([
    'event: delta\ndata: {"content":',
    '"分片"}\n\nevent: done\ndata: {"message":"m1"}\n\n',
  ]);
  assert.strictEqual(events.length, 2);
  assert.strictEqual(events[0].payload.content, '分片');
  assert.strictEqual(events[1].event, 'done');
});

await check('CRLF 换行兼容', () => {
  const events = collect(['event: reasoning\r\ndata: {"content":"思考"}\r\n\r\n']);
  assert.strictEqual(events.length, 1);
  assert.strictEqual(events[0].event, 'reasoning');
  assert.strictEqual(events[0].payload.content, '思考');
});

await check('注释/心跳行被忽略', () => {
  const events = collect([': heartbeat\n\nevent: delta\ndata: {"content":"OK"}\n\n']);
  assert.strictEqual(events.length, 1);
  assert.strictEqual(events[0].payload.content, 'OK');
});

await check('多行 data 拼接', () => {
  const events = collect(['event: delta\ndata: {"content":\ndata: "多行"}\n\n']);
  assert.strictEqual(events.length, 1);
  assert.strictEqual(events[0].payload.content, '多行');
});

await check('末尾无空行也能 flush', () => {
  const events = collect(['event: done\ndata: {"message":"末尾"}']);
  assert.strictEqual(events.length, 1);
  assert.strictEqual(events[0].payload.message, '末尾');
});

await check('坏 JSON 被跳过但不中断后续事件', () => {
  const events = collect([
    'event: delta\ndata: 坏JSON\n\n',
    'event: delta\ndata: {"content":"正常"}\n\n',
  ]);
  assert.strictEqual(events.length, 1);
  assert.strictEqual(events[0].payload.content, '正常');
});

await check('多个事件连续无遗漏', () => {
  const raw = ['delta', 'reasoning', 'delta', 'done']
    .map((e, i) => `event: ${e}\ndata: {"content":"c${i}"}\n\n`).join('');
  const events = collect([raw]);
  assert.strictEqual(events.length, 4);
  assert.deepStrictEqual(events.map(e => e.event), ['delta', 'reasoning', 'delta', 'done']);
});

console.log('='.repeat(60));
console.log(`步骤⑥ SSE 状态机验证通过：${passed}/${passed} 项`);
console.log('='.repeat(60));
