/**
 * 虹启智AI指挥中心 - 配置管理
 * 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹
 */

import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// 加载环境变量
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

export const config = {
  // 服务器
  port: parseInt(process.env.PORT || '3001', 10),
  nodeEnv: process.env.NODE_ENV || 'development',
  frontendUrl: process.env.FRONTEND_URL || 'http://localhost:5173',

  // JWT
  jwt: {
    secret: process.env.JWT_SECRET || 'dev-secret-change-me',
    expiresIn: process.env.JWT_EXPIRES_IN || '7d',
  },

  // 数据库
  database: {
    path: process.env.DATABASE_PATH || './data/command-center.db',
  },

  // AI 提供商配置
  ai: {
    providers: [
      {
        name: process.env.AI_PROVIDER || 'siliconflow',
        baseURL: process.env.AI_BASE_URL || 'https://api.siliconflow.cn/v1',
        apiKey: process.env.AI_API_KEY || '',
        defaultModel: process.env.AI_DEFAULT_MODEL || 'Qwen/Qwen2.5-7B-Instruct',
        thinkingModel: process.env.AI_THINKING_MODEL || 'Qwen/Qwen2.5-7B-Instruct',
      },
      {
        name: process.env.AI_PROVIDER_2 || 'ollama',
        baseURL: process.env.AI_BASE_URL_2 || 'http://localhost:11434/v1',
        apiKey: process.env.AI_API_KEY_2 || 'ollama',
        defaultModel: process.env.AI_DEFAULT_MODEL_2 || 'qwen2.5:7b',
        thinkingModel: process.env.AI_THINKING_MODEL_2 || 'qwen2.5:7b',
      },
    ].filter(p => p.apiKey),
    defaultProviderIndex: 0,
  },

  // 文件上传
  upload: {
    dir: process.env.UPLOAD_DIR || './uploads',
    maxFileSize: parseInt(process.env.MAX_FILE_SIZE || '52428800', 10),
  },

  // 日志
  logLevel: process.env.LOG_LEVEL || 'info',
} as const;

export type Config = typeof config;