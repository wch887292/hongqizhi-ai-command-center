/**
 * 虹启智AI指挥中心 - 前端类型定义
 * 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹
 */

export interface User {
  id: string;
  username: string;
  email?: string | null;
  displayName?: string | null;
  role: string;
  avatarUrl?: string | null;
  createdAt?: number;
}

export interface Session {
  id: string;
  title: string;
  model: string;
  provider: string;
  isPinned: boolean;
  createdAt: number;
  updatedAt: number;
}

export type MessageRole = 'user' | 'assistant' | 'system' | 'tool';

export interface Message {
  id: string;
  role: MessageRole;
  content: string;
  reasoning?: string | null;
  toolCalls?: unknown[];
  createdAt: number;
}

export type CommandStatus = 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';
export type CommandType = 'chat' | 'code' | 'analysis' | 'workflow' | 'custom';

export interface Command {
  id: string;
  type: CommandType;
  title: string;
  description?: string | null;
  status: CommandStatus;
  progress: number;
  input?: Record<string, unknown>;
  output?: Record<string, unknown>;
  createdAt: number;
  completedAt?: number | null;
}

export interface Provider {
  name: string;
  models: string[];
}

export interface Stats {
  sessions: number;
  messages: number;
  commands: number;
  runningCommands: number;
  files: number;
}