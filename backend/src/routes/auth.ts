/**
 * 虹启智AI指挥中心 - 认证路由
 * 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹
 */

import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { dbUtils, generateId, now } from '../models/database.js';
import { generateToken, AuthRequest } from '../middleware/auth.js';
import { config } from '../config/index.js';

const router = Router();

// 验证 schema
const registerSchema = z.object({
  username: z.string().min(3).max(32).regex(/^[a-zA-Z0-9_]+$/),
  email: z.string().email().optional(),
  password: z.string().min(8).max(128),
  displayName: z.string().max(64).optional(),
});

const loginSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
});

// 注册
router.post('/register', async (req: Request, res: Response) => {
  try {
    const data = registerSchema.parse(req.body);

    // 检查用户名是否存在
    const existingUser = dbUtils.getUserByUsername.get(data.username);
    if (existingUser) {
      return res.status(409).json({ error: '用户名已存在' });
    }

    if (data.email) {
      const existingEmail = dbUtils.getUserByEmail.get(data.email);
      if (existingEmail) {
        return res.status(409).json({ error: '邮箱已被注册' });
      }
    }

    // 哈希密码
    const passwordHash = await bcrypt.hash(data.password, 12);

    const userId = generateId();
    const timestamp = now();

    dbUtils.createUser.run(
      userId,
      data.username,
      data.email || null,
      passwordHash,
      data.displayName || data.username,
      'user',
      timestamp,
      timestamp
    );

    const token = generateToken({ id: userId, username: data.username, role: 'user' });

    res.status(201).json({
      user: {
        id: userId,
        username: data.username,
        email: data.email,
        displayName: data.displayName || data.username,
        role: 'user',
      },
      token,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: '参数错误', details: error.errors });
    }
    console.error('[Auth] Register error:', error);
    res.status(500).json({ error: '注册失败' });
  }
});

// 登录
router.post('/login', async (req: Request, res: Response) => {
  try {
    const data = loginSchema.parse(req.body);

    const user = dbUtils.getUserByUsername.get(data.username) as
      | { id: string; username: string; password_hash: string; role: string; display_name: string | null }
      | undefined;

    if (!user) {
      return res.status(401).json({ error: '用户名或密码错误' });
    }

    const valid = await bcrypt.compare(data.password, user.password_hash);
    if (!valid) {
      return res.status(401).json({ error: '用户名或密码错误' });
    }

    const timestamp = now();
    dbUtils.updateLastLogin.run(timestamp, user.id);

    const token = generateToken({ id: user.id, username: user.username, role: user.role });

    res.json({
      user: {
        id: user.id,
        username: user.username,
        displayName: user.display_name,
        role: user.role,
      },
      token,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: '参数错误', details: error.errors });
    }
    console.error('[Auth] Login error:', error);
    res.status(500).json({ error: '登录失败' });
  }
});

// 获取当前用户信息
router.get('/me', (req: AuthRequest, res: Response) => {
  if (!req.user) {
    return res.status(401).json({ error: '未授权' });
  }

  const user = dbUtils.getUserById.get(req.user.id) as
    | { id: string; username: string; email: string | null; display_name: string | null; role: string; avatar_url: string | null; created_at: number }
    | undefined;

  if (!user) {
    return res.status(404).json({ error: '用户不存在' });
  }

  res.json({
    user: {
      id: user.id,
      username: user.username,
      email: user.email,
      displayName: user.display_name,
      role: user.role,
      avatarUrl: user.avatar_url,
      createdAt: user.created_at,
    },
  });
});

// 修改密码
const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8).max(128),
});

router.post('/change-password', async (req: AuthRequest, res: Response) => {
  try {
    if (!req.user) {
      return res.status(401).json({ error: '未授权' });
    }

    const data = changePasswordSchema.parse(req.body);

    const user = dbUtils.getUserById.get(req.user.id) as
      | { password_hash: string }
      | undefined;

    if (!user) {
      return res.status(404).json({ error: '用户不存在' });
    }

    const valid = await bcrypt.compare(data.currentPassword, user.password_hash);
    if (!valid) {
      return res.status(401).json({ error: '当前密码错误' });
    }

    const newHash = await bcrypt.hash(data.newPassword, 12);
    dbUtils.updatePassword.run(newHash, now(), req.user.id);

    res.json({ message: '密码修改成功，请重新登录' });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: '参数错误', details: error.errors });
    }
    console.error('[Auth] Change password error:', error);
    res.status(500).json({ error: '修改密码失败' });
  }
});

// 更新个人资料
const updateProfileSchema = z.object({
  displayName: z.string().max(64).optional(),
  avatarUrl: z.string().url().optional().nullable(),
});

router.patch('/profile', (req: AuthRequest, res: Response) => {
  try {
    if (!req.user) {
      return res.status(401).json({ error: '未授权' });
    }

    const data = updateProfileSchema.parse(req.body);
    const timestamp = now();

    dbUtils.updateUser.run(
      data.displayName || null,
      data.avatarUrl ?? null,
      timestamp,
      req.user.id
    );

    const user = dbUtils.getUserById.get(req.user.id) as
      | { id: string; username: string; email: string | null; display_name: string | null; role: string; avatar_url: string | null }
      | undefined;

    res.json({
      user: {
        id: user!.id,
        username: user!.username,
        email: user!.email,
        displayName: user!.display_name,
        role: user!.role,
        avatarUrl: user!.avatar_url,
      },
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: '参数错误', details: error.errors });
    }
    console.error('[Auth] Update profile error:', error);
    res.status(500).json({ error: '更新失败' });
  }
});

export default router;