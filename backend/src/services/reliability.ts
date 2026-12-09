/**
 * 虹启智AI指挥中心 - 可靠性加固（SQLite 备份 + 崩溃任务认领）
 * 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹
 *
 * 零新增依赖：用 better-sqlite3 的 VACUUM INTO 做一致性快照。
 */

import fs from 'fs';
import path from 'path';
import { db, now } from '../models/database.js';
import { config } from '../config/index.js';

// config 里没有直接导出 upload 之外的路径，用数据库文件的同目录
const dbPath = path.resolve(config.database.path);
const backupDir = path.join(path.dirname(dbPath), 'backups');

export interface BackupResult {
  file: string;
  size: number;
  createdAt: number;
}

/**
 * 创建一致性备份快照。VACUUM INTO 是原子操作，可在数据库运行时安全执行。
 */
export function createBackup(keepLast = 7): BackupResult {
  if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });

  const d = new Date();
  const stamp = [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
    '_',
    String(d.getHours()).padStart(2, '0'),
    String(d.getMinutes()).padStart(2, '0'),
    String(d.getSeconds()).padStart(2, '0'),
  ].join('');
  const file = path.join(backupDir, `command-center_${stamp}.db`);

  // 避免同秒重复
  if (fs.existsSync(file)) {
    let i = 1;
    while (fs.existsSync(`${file}.${i}`)) i++;
    db.exec(`VACUUM INTO '${file}.${i}'`);
    return { file: `${file}.${i}`, size: fs.statSync(`${file}.${i}`).size, createdAt: now() };
  }

  db.exec(`VACUUM INTO '${file}'`);
  pruneBackups(keepLast);
  return { file, size: fs.statSync(file).size, createdAt: now() };
}

/** 只保留最近 N 份备份 */
export function pruneBackups(keepLast = 7): number {
  if (!fs.existsSync(backupDir)) return 0;
  const files = fs.readdirSync(backupDir)
    .filter(f => f.endsWith('.db') || /\.db\.\d+$/.test(f))
    .map(f => ({ name: f, mtime: fs.statSync(path.join(backupDir, f)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);
  let removed = 0;
  for (const f of files.slice(keepLast)) {
    fs.unlinkSync(path.join(backupDir, f.name));
    removed++;
  }
  return removed;
}

/**
 * 启动时认领崩溃遗留的任务：进程重启后，running 状态的任务已不可能继续执行。
 * 标记为 failed 并写入错误信息，避免"僵尸任务"永久卡住。
 */
export function recoverStaleTasks(): { commands: number; workflows: number } {
  const ts = now();
  const staleCommands = (db.prepare(
    "SELECT COUNT(*) AS c FROM commands WHERE status = 'running'"
  ).get() as { c: number }).c;

  if (staleCommands > 0) {
    db.prepare(
      "UPDATE commands SET status = 'failed', error_message = '服务重启，任务中断', completed_at = ? WHERE status = 'running'"
    ).run(ts);
  }

  let staleWorkflows = 0;
  if (db.prepare("SELECT COUNT(*) AS c FROM workflow_runs WHERE status = 'running'").get()) {
    staleWorkflows = (db.prepare(
      "SELECT COUNT(*) AS c FROM workflow_runs WHERE status = 'running'"
    ).get() as { c: number }).c;
    if (staleWorkflows > 0) {
      db.prepare(
        "UPDATE workflow_runs SET status = 'failed', error_message = '服务重启，工作流中断', completed_at = ? WHERE status = 'running'"
      ).run(ts);
    }
  }

  if (staleCommands > 0 || staleWorkflows > 0) {
    console.log(`[Recovery] 已认领崩溃遗留任务：指令 ${staleCommands} 条，工作流 ${staleWorkflows} 条`);
  }
  return { commands: staleCommands, workflows: staleWorkflows };
}

/** 每日自动备份调度器（每 6 小时检查一次，同一天只备份一次） */
let backupTimer: ReturnType<typeof setInterval> | null = null;
let lastBackupDay = '';

export function startAutoBackup(): void {
  const doCheck = () => {
    const today = new Date().toISOString().slice(0, 10);
    if (today === lastBackupDay) return;
    try {
      const r = createBackup();
      lastBackupDay = today;
      console.log(`[Backup] 每日备份完成: ${path.basename(r.file)} (${(r.size / 1024).toFixed(1)} KB)`);
    } catch (error) {
      console.error('[Backup] 备份失败:', error);
    }
  };
  doCheck();
  backupTimer = setInterval(doCheck, 6 * 60 * 60 * 1000);
  console.log('[Backup] 自动备份已启动（每日一次）');
}

export function stopAutoBackup(): void {
  if (backupTimer) {
    clearInterval(backupTimer);
    backupTimer = null;
  }
}
