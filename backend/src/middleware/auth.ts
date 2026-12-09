/**
 * 虹启智AI指挥中心 - 认证中间件
 * 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹
 */

import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config/index.js';
import { dbUtils } from '../models/database.js';

export interface AuthRequest extends Request {
  user?: {
    id: string;
    username: string;
    role: string;
  };
}

export function authMiddleware(req: AuthRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: '未授权：缺少访问令牌' });
  }

  const token = authHeader.slice(7);

  try {
    const decoded = jwt.verify(token, config.jwt.secret) as {
      id: string;
      username: string;
      role: string;
    };

    // 验证用户是否仍存在
    const user = dbUtils.getUserById.get(decoded.id) as
      | { id: string; username: string; role: string }
      | undefined;

    if (!user) {
      return res.status(401).json({ error: '未授权：用户不存在' });
    }

    req.user = user;
    next();
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) {
      return res.status(401).json({ error: '令牌已过期，请重新登录' });
    }
    if (error instanceof jwt.JsonWebTokenError) {
      return res.status(401).json({ error: '无效的令牌' });
    }
    return res.status(500).json({ error: '认证服务异常' });
  }
}

export function optionalAuthMiddleware(req: AuthRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return next();
  }

  const token = authHeader.slice(7);

  try {
    const decoded = jwt.verify(token, config.jwt.secret) as {
      id: string;
      username: string;
      role: string;
    };

    const user = dbUtils.getUserById.get(decoded.id) as
      | { id: string; username: string; role: string }
      | undefined;

    if (user) {
      req.user = user;
    }
  } catch {
    // 忽略可选认证的错误
  }

  next();
}

export function generateToken(user: { id: string; username: string; role: string }): string {
  const expiresIn = config.jwt.expiresIn;
  return jwt.sign(
    { id: user.id, username: user.username, role: user.role },
    config.jwt.secret,
    { expiresIn: expiresIn as jwt.SignOptions['expiresIn'] }
  );
}

export function verifyToken(token: string): { id: string; username: string; role: string } | null {
  try {
    return jwt.verify(token, config.jwt.secret) as { id: string; username: string; role: string };
  } catch {
    return null;
  }
}