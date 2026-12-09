/**
 * 虹启智AI指挥中心 - Socket.IO 实时层
 * 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹
 */

import { Server, Socket } from 'socket.io';
import type { Server as HttpServer } from 'http';
import { verifyToken } from './middleware/auth.js';

let io: Server | null = null;

export interface UserSocket {
  socket: Socket;
  userId: string;
}

// userId -> Set<socket.id>
const userSockets = new Map<string, Set<string>>();

export function initSocket(httpServer: HttpServer, corsOrigin: string) {
  io = new Server(httpServer, {
    cors: {
      origin: corsOrigin,
      methods: ['GET', 'POST'],
      credentials: true,
    },
  });

  // 认证握手
  io.use((socket, next) => {
    const token = socket.handshake.auth?.token as string | undefined;
    if (!token) {
      return next(new Error('未授权：缺少令牌'));
    }
    const payload = verifyToken(token);
    if (!payload) {
      return next(new Error('令牌无效或已过期'));
    }
    socket.data.userId = payload.id;
    next();
  });

  io.on('connection', (socket) => {
    const userId = socket.data.userId as string;
    socket.join(`user:${userId}`);

    let set = userSockets.get(userId);
    if (!set) {
      set = new Set();
      userSockets.set(userId, set);
    }
    set.add(socket.id);

    socket.emit('connected', { userId });

    socket.on('disconnect', () => {
      const s = userSockets.get(userId);
      if (s) {
        s.delete(socket.id);
        if (s.size === 0) userSockets.delete(userId);
      }
    });

    socket.on('ping', () => socket.emit('pong', Date.now()));
  });

  console.log('[Socket] 实时服务已启动');
  return io;
}

// 向指定用户广播
export function emitToUser(userId: string, event: string, data: unknown) {
  io?.to(`user:${userId}`).emit(event, data);
}

// 向所有连接广播
export function emitToAll(event: string, data: unknown) {
  io?.emit(event, data);
}

// 导出 io 引用 (供路由使用)
export function getIO(): Server | null {
  return io;
}

// 兼容 commands.ts 里的 io?.to(...) 写法：
// commands 通过 emitToUser(userId, event, data) 广播，此处提供命名别名便于阅读
export const ioProxy: {
  to: (userId: string) => { emit: (event: string, data: unknown) => void };
} = {
  to: (userId: string) => ({
    emit: (event: string, data: unknown) => emitToUser(userId, event, data),
  }),
};