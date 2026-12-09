/**
 * 虹启智AI指挥中心 - 设置路由
 * 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹
 */

import { Router } from 'express';
import { z } from 'zod';
import { dbUtils, now, db } from '../models/database.js';
import { AuthRequest } from '../middleware/auth.js';
import { aiService } from '../services/ai.js';

const router = Router();

// 获取所有设置
router.get('/', (req: AuthRequest, res) => {
  if (!req.user) return res.status(401).json({ error: '未授权' });

  const settings = dbUtils.getAllSettings.all() as Array<{ key: string; value: string; description: string | null; updated_at: number }>;
  const map: Record<string, string> = {};
  for (const s of settings) {
    map[s.key] = s.value;
  }
  res.json({ settings: map });
});

// 获取 AI 提供商信息
router.get('/providers', (_req, res) => {
  res.json({
    providers: aiService.getAvailableProviders(),
  });
});

// 更新设置
const updateSettingsSchema = z.record(z.string());

router.put('/', (req: AuthRequest, res) => {
  try {
    if (!req.user) return res.status(401).json({ error: '未授权' });

    const data = updateSettingsSchema.parse(req.body);
    const ts = now();

    const allowedKeys = new Set([
      'ai_default_provider',
      'ai_default_model',
      'ai_temperature',
      'ai_max_tokens',
      'theme',
      'language',
      'notifications',
    ]);

    for (const [key, value] of Object.entries(data)) {
      if (!allowedKeys.has(key)) continue;
      dbUtils.setSetting.run(key, value, null, ts);
    }

    res.json({ message: '设置已更新' });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: '参数错误', details: error.errors });
    }
    console.error('[Settings] Update error:', error);
    res.status(500).json({ error: '更新设置失败' });
  }
});

// 系统统计 (仪表盘用)
router.get('/stats', (req: AuthRequest, res) => {
  if (!req.user) return res.status(401).json({ error: '未授权' });

  const userId = req.user!.id;
  const sessionCount = (db.prepare('SELECT COUNT(*) as c FROM sessions WHERE user_id = ?').get(userId) as { c: number }).c;
  const messageCount = (db.prepare(
    `SELECT COUNT(*) as c FROM messages m JOIN sessions s ON m.session_id = s.id WHERE s.user_id = ?`
  ).get(userId) as { c: number }).c;
  const commandCount = (db.prepare('SELECT COUNT(*) as c FROM commands WHERE user_id = ?').get(userId) as { c: number }).c;
  const runningCommands = (db.prepare(
    `SELECT COUNT(*) as c FROM commands WHERE user_id = ? AND status = 'running'`
  ).get(userId) as { c: number }).c;
  const fileCount = (db.prepare('SELECT COUNT(*) as c FROM files WHERE user_id = ?').get(userId) as { c: number }).c;

  res.json({
    stats: {
      sessions: sessionCount,
      messages: messageCount,
      commands: commandCount,
      runningCommands,
      files: fileCount,
    },
  });
});

export default router;