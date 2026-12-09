/**
 * 虹启智AI指挥中心 - 步骤⑥ 可靠性加固验证脚本（后端部分）
 * 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹
 *
 * 运行: npx tsx src/scripts/verify-reliability.ts
 */

import assert from 'assert';
import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { initDatabase, db, dbUtils, generateId, now } from '../models/database.js';
import { config } from '../config/index.js';
import { createBackup, pruneBackups, recoverStaleTasks } from '../services/reliability.js';

initDatabase();

let passed = 0;
async function check(label: string, fn: () => void | Promise<void>): Promise<void> {
  await fn();
  passed++;
  console.log(`  ✓ ${label}`);
}

console.log('='.repeat(60));
console.log('步骤⑥ 可靠性加固验证（后端）');
console.log('='.repeat(60));

await check('createBackup 生成一致性快照', () => {
  const r = createBackup();
  assert.ok(fs.existsSync(r.file), `备份文件应存在: ${r.file}`);
  assert.ok(r.size > 0, '备份文件非空');
  // 快照是可读的独立数据库
  const snap = new Database(r.file, { readonly: true });
  const tables = snap.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>;
  assert.ok(tables.some(t => t.name === 'users'));
  assert.ok(tables.some(t => t.name === 'commands'));
  snap.close();
});

await check('pruneBackups 只保留最近 N 份', () => {
  const removed = pruneBackups(2);
  assert.ok(removed >= 0, '返回删除数量');
  const dir = path.join(path.dirname(path.resolve(config.database.path)), 'backups');
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.db') || /\.db\.\d+$/.test(f));
  assert.ok(files.length <= 2, `应最多保留 2 份，实际 ${files.length}`);
});

await check('recoverStaleTasks 认领僵尸指令', () => {
  const uid = 'reliability-verify-user';
  db.prepare('DELETE FROM users WHERE id = ?').run(uid);
  dbUtils.createUser.run(uid, 'reliabilityverify', null, 'x', '可靠性验证用户', 'user', now(), now());
  const id = generateId();
  dbUtils.createCommand.run(id, uid, null, 'custom', '僵尸任务', null, 'running', null, now());
  const result = recoverStaleTasks();
  assert.ok(result.commands >= 1, `应认领至少 1 条僵尸指令，实际 ${result.commands}`);
  const row = dbUtils.getCommand.get(id) as { status: string; error_message: string };
  assert.strictEqual(row.status, 'failed');
  assert.match(row.error_message, /服务重启/);
});

await check('recoverStaleTasks 认领僵尸工作流', () => {
  const wid = generateId();
  const uid = 'reliability-verify-user';
  db.prepare('INSERT INTO workflows (id, user_id, name, enabled, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)')
    .run(wid, uid, '僵尸工作流', now(), now());
  db.prepare('INSERT INTO workflow_runs (id, workflow_id, user_id, status, started_at) VALUES (?, ?, ?, ?, ?)')
    .run(generateId(), wid, uid, 'running', now());
  const result = recoverStaleTasks();
  assert.ok(result.workflows >= 1, `应认领至少 1 条僵尸工作流，实际 ${result.workflows}`);
  const row = db.prepare('SELECT status, error_message FROM workflow_runs WHERE workflow_id = ?').get(wid) as {
    status: string; error_message: string;
  };
  assert.strictEqual(row.status, 'failed');
  assert.match(row.error_message, /服务重启/);
});

console.log('='.repeat(60));
console.log(`步骤⑥ 后端可靠性验证通过：${passed}/${passed} 项`);
console.log('='.repeat(60));
