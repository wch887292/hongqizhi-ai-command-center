/**
 * 虹启智AI指挥中心 - 后端服务入口
 * 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹
 *
 * 启动: pnpm dev (tsx watch) 或 pnpm build && pnpm start
 */

import express from 'express';
import http from 'http';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

import { config } from './config/index.js';
import { initDatabase, db } from './models/database.js';
import { authMiddleware, optionalAuthMiddleware } from './middleware/auth.js';
import { initSocket } from './socket.js';
import { shutdownExecutor } from './services/executor.js';

import authRoutes from './routes/auth.js';
import sessionRoutes from './routes/sessions.js';
import chatRoutes from './routes/chat.js';
import commandRoutes from './routes/commands.js';
import settingsRoutes from './routes/settings.js';
import fileRoutes from './routes/files.js';
import workflowRoutes from './routes/workflows.js';
import { startWorkflowScheduler, stopWorkflowScheduler } from './services/workflow.js';
import { recoverStaleTasks, startAutoBackup, stopAutoBackup } from './services/reliability.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ── 初始化数据库 ───────────────────────────────────────────────
initDatabase();
// 崩溃遗留任务认领（必须在 initDatabase 之后、服务启动之前）
recoverStaleTasks();

// ── Express 应用 ──────────────────────────────────────────────
const app = express();
const server = http.createServer(app);

// 安全与跨域
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(cors({ origin: config.frontendUrl, credentials: true }));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// 速率限制 (认证接口更严)
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: 'draft-6',
  legacyHeaders: false,
  message: { error: '请求过于频繁，请稍后再试' },
});
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-6',
  legacyHeaders: false,
  message: { error: '登录/注册过于频繁，请 15 分钟后再试' },
});

// 静态文件 (上传目录)
const uploadDir = path.resolve(__dirname, '../', config.upload.dir);
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
app.use('/files', express.static(uploadDir));

// ── 路由 ──────────────────────────────────────────────────────
// 健康检查
app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'hongqizhi-ai-command-backend',
    version: '1.0.0',
    timestamp: Date.now(),
  });
});

// 认证
app.use('/api/auth', authLimiter, authRoutes);

// 需要认证的接口
app.use('/api/sessions', authMiddleware, sessionRoutes);
app.use('/api/chat', authMiddleware, chatRoutes);
app.use('/api/commands', authMiddleware, commandRoutes);
app.use('/api/settings', authMiddleware, settingsRoutes);
app.use('/api/files', authMiddleware, fileRoutes);
app.use('/api/workflows', authMiddleware, workflowRoutes);

// 全局 API 限流 (放在认证路由之后不影响登录)
app.use('/api', apiLimiter);

// 404
app.use('/api', (_req, res) => {
  res.status(404).json({ error: '接口不存在' });
});

// 错误处理
app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('[Server] Unhandled error:', err);
  res.status(500).json({ error: '服务器内部错误' });
});

// ── Socket.IO 实时层 ──────────────────────────────────────────
initSocket(server, config.frontendUrl);

// ── 工作流定时调度器 + 每日备份 ───────────────────────────────
startWorkflowScheduler();
startAutoBackup();

// ── 启动 ──────────────────────────────────────────────────────
server.listen(config.port, () => {
  console.log('='.repeat(60));
  console.log('  虹启智AI指挥中心 - 后端服务');
  console.log('  晋江市虹启智信息咨询工作室 / 飞扬研发中心');
  console.log('  负责人: 吴赐虹');
  console.log('='.repeat(60));
  console.log(`[Server] 监听端口: ${config.port}`);
  console.log(`[Server] 环境: ${config.nodeEnv}`);
  console.log(`[Server] 前端地址: ${config.frontendUrl}`);
  console.log(`[Server] 数据库: ${config.database.path}`);
  const providers = config.ai.providers.map(p => p.name).join(', ');
  console.log(`[Server] AI 提供商: ${providers || '(未配置，请在 .env 填入 API Key)'}`);
  console.log('='.repeat(60));
});

// ── 优雅退出 ──────────────────────────────────────────────────
function shutdown() {
  console.log('\n[Server] 正在关闭...');
  shutdownExecutor();
  stopWorkflowScheduler();
  stopAutoBackup();
  server.close(() => {
    try {
      db.close();
    } catch {
      /* ignore */
    }
    console.log('[Server] 已关闭');
    process.exit(0);
  });
  // 兜底超时退出
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);