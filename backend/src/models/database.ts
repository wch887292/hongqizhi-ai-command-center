/**
 * 虹启智AI指挥中心 - 数据库层 (better-sqlite3)
 * 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹
 */

import Database from 'better-sqlite3';
import type { Statement } from 'better-sqlite3';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import { config } from '../config/index.js';
import { v4 as uuidv4 } from 'uuid';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// 确保数据目录存在
const dbDir = path.dirname(config.database.path);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

// 创建数据库连接
export const db = new Database(config.database.path);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// 初始化表结构（幂等）
export function initDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      email TEXT UNIQUE,
      password_hash TEXT NOT NULL,
      display_name TEXT,
      avatar_url TEXT,
      role TEXT DEFAULT 'user',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      last_login_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      model TEXT NOT NULL,
      provider TEXT NOT NULL,
      system_prompt TEXT,
      temperature REAL DEFAULT 0.7,
      max_tokens INTEGER DEFAULT 4096,
      is_pinned INTEGER DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system', 'tool')),
      content TEXT NOT NULL,
      reasoning TEXT,
      tool_calls TEXT,
      tool_call_id TEXT,
      tokens_input INTEGER DEFAULT 0,
      tokens_output INTEGER DEFAULT 0,
      model TEXT,
      provider TEXT,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      description TEXT,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS files (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      session_id TEXT,
      original_name TEXT NOT NULL,
      stored_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size INTEGER NOT NULL,
      path TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS commands (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      session_id TEXT,
      type TEXT NOT NULL CHECK (type IN ('chat', 'code', 'analysis', 'workflow', 'custom')),
      title TEXT NOT NULL,
      description TEXT,
      status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'completed', 'failed', 'cancelled')),
      input_data TEXT,
      output_data TEXT,
      error_message TEXT,
      progress INTEGER DEFAULT 0,
      created_at INTEGER NOT NULL,
      started_at INTEGER,
      completed_at INTEGER,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE SET NULL
    );

    -- 工作流定义
    CREATE TABLE IF NOT EXISTS workflows (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT,
      enabled INTEGER DEFAULT 1,
      schedule_cron TEXT,
      last_run_at INTEGER,
      next_run_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    -- 工作流步骤：串行/并行靠 depends_on 表达，条件靠 condition 表达
    CREATE TABLE IF NOT EXISTS workflow_steps (
      id TEXT PRIMARY KEY,
      workflow_id TEXT NOT NULL,
      step_key TEXT NOT NULL,
      name TEXT NOT NULL,
      command_type TEXT NOT NULL DEFAULT 'custom',
      prompt TEXT NOT NULL,
      depends_on TEXT,
      condition_expr TEXT,
      sort_order INTEGER DEFAULT 0,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE
    );

    -- 工作流运行记录
    CREATE TABLE IF NOT EXISTS workflow_runs (
      id TEXT PRIMARY KEY,
      workflow_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed', 'cancelled')),
      step_results TEXT,
      error_message TEXT,
      started_at INTEGER NOT NULL,
      completed_at INTEGER,
      FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_updated_at ON sessions(updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_messages_session_id ON messages(session_id);
    CREATE INDEX IF NOT EXISTS idx_messages_created_at ON messages(created_at);
    CREATE INDEX IF NOT EXISTS idx_commands_user_id ON commands(user_id);
    CREATE INDEX IF NOT EXISTS idx_commands_status ON commands(status);
    CREATE INDEX IF NOT EXISTS idx_commands_created_at ON commands(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_workflows_user_id ON workflows(user_id);
    CREATE INDEX IF NOT EXISTS idx_workflow_steps_workflow_id ON workflow_steps(workflow_id);
    CREATE INDEX IF NOT EXISTS idx_workflow_runs_workflow_id ON workflow_runs(workflow_id);
  `);

  // 清空缓存的 prepared statement，确保拿到最新表结构
  stmtCache.clear();
  console.log('[Database] 初始化完成');
}

// ── 通用 CRUD 辅助（SQL 模板，惰性 prepare）─────────────────────
const DB_SQL: Record<string, string> = {
  // 用户
  createUser: `INSERT INTO users (id, username, email, password_hash, display_name, role, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  getUserById: 'SELECT * FROM users WHERE id = ?',
  getUserByUsername: 'SELECT * FROM users WHERE username = ?',
  getUserByEmail: 'SELECT * FROM users WHERE email = ?',
  updateUser: `UPDATE users SET display_name = ?, avatar_url = ?, updated_at = ?
    WHERE id = ?`,
  updateLastLogin: 'UPDATE users SET last_login_at = ? WHERE id = ?',
  updatePassword: 'UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?',

  // 会话
  createSession: `INSERT INTO sessions (id, user_id, title, model, provider, system_prompt, temperature, max_tokens, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  getSession: 'SELECT * FROM sessions WHERE id = ?',
  getSessionsByUser: 'SELECT * FROM sessions WHERE user_id = ? ORDER BY updated_at DESC',
  updateSession: `UPDATE sessions SET title = ?, model = ?, provider = ?, system_prompt = ?, temperature = ?, max_tokens = ?, is_pinned = ?, updated_at = ?
    WHERE id = ?`,
  deleteSession: 'DELETE FROM sessions WHERE id = ?',
  pinSession: 'UPDATE sessions SET is_pinned = ?, updated_at = ? WHERE id = ?',

  // 消息
  createMessage: `INSERT INTO messages (id, session_id, role, content, reasoning, tool_calls, tool_call_id, tokens_input, tokens_output, model, provider, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  getMessagesBySession: 'SELECT * FROM messages WHERE session_id = ? ORDER BY created_at ASC',
  getRecentMessages: 'SELECT * FROM messages WHERE session_id = ? ORDER BY created_at DESC LIMIT ?',
  deleteMessagesBySession: 'DELETE FROM messages WHERE session_id = ?',

  // 设置
  getSetting: 'SELECT value FROM settings WHERE key = ?',
  setSetting: `INSERT INTO settings (key, value, description, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, description = excluded.description, updated_at = excluded.updated_at`,
  getAllSettings: 'SELECT * FROM settings',

  // 文件
  createFile: `INSERT INTO files (id, user_id, session_id, original_name, stored_name, mime_type, size, path, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  getFilesByUser: 'SELECT * FROM files WHERE user_id = ? ORDER BY created_at DESC',
  getFilesBySession: 'SELECT * FROM files WHERE session_id = ? ORDER BY created_at DESC',
  getFile: 'SELECT * FROM files WHERE id = ?',
  deleteFile: 'DELETE FROM files WHERE id = ?',

  // 指令/任务
  createCommand: `INSERT INTO commands (id, user_id, session_id, type, title, description, status, input_data, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  getCommand: 'SELECT * FROM commands WHERE id = ?',
  getCommandsByUser: 'SELECT * FROM commands WHERE user_id = ? ORDER BY created_at DESC LIMIT 50',
  updateCommand: `UPDATE commands SET status = ?, output_data = ?, error_message = ?, progress = ?, started_at = ?, completed_at = ?
    WHERE id = ?`,
  deleteCommand: 'DELETE FROM commands WHERE id = ?',
};

const stmtCache = new Map<string, Statement>();

// 惰性 prepared statement 代理：首次访问才 db.prepare（表已建好）
export const dbUtils: Record<string, Statement> = new Proxy({} as Record<string, Statement>, {
  get(_target, prop: string) {
    if (typeof prop !== 'string' || !(prop in DB_SQL)) {
      return undefined as unknown as Statement;
    }
    let stmt = stmtCache.get(prop);
    if (!stmt) {
      stmt = db.prepare(DB_SQL[prop]);
      stmtCache.set(prop, stmt);
    }
    return stmt;
  },
});

// 生成 UUID
export function generateId(): string {
  return uuidv4();
}

// 当前时间戳(毫秒)
export function now(): number {
  return Date.now();
}