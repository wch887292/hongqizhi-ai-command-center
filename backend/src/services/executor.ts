/**
 * 虹启智AI指挥中心 - 指令执行器（异步任务调度 + Agent 化）
 * 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹
 *
 * 升级：接入共享 Agent 循环，支持多轮工具调用、进度推送、异常降级。
 */

import { dbUtils, now } from '../models/database.js';
import { aiService } from './ai.js';
import { runAgentLoop } from './agent.js';
import { buildUserProfile } from './memory.js';
import { emitToUser } from '../socket.js';

export type CommandType = 'chat' | 'code' | 'analysis' | 'workflow' | 'custom';

interface RunningTask {
  commandId: string;
  userId: string;
  controller: AbortController;
}

const runningTasks = new Map<string, RunningTask>();

// 工具使用策略：注入到每条指令的系统提示，让模型"先取证再回答"
const TOOL_POLICY = `

## 可用工具与工作原则
你拥有真实工具，凡涉及数字、统计、用户数据、会话内容，必须先调用工具取证，禁止凭空编造：
- calculate：精确数学计算（税费、统计、换算一律用它，不要心算）
- get_user_stats：查询当前用户的会话/消息/指令/文件统计
- list_sessions：列出当前用户最近的会话
- query_session：读取某个会话的历史消息内容
- write_note：把结果保存为 Markdown 笔记
- get_system_time：获取当前时间

执行原则：
1. 需要事实时主动调用工具，一次不够可以多轮调用。
2. 工具返回错误时换一种方式重试，仍失败则如实说明，不得编造数据。
3. 输出前自检：每个结论是否有工具证据支撑？明确区分「事实」与「推断」。
4. 最终结果清晰、结构化、可核对，附数据来源。`;

// 指令类型的系统提示词模板
const SYSTEM_PROMPTS: Record<CommandType, string> = {
  chat: '你是虹启智AI指挥中心助手，简洁、直接地回答用户问题。',
  code: '你是资深全栈工程师。请输出可直接运行的代码，附中文注释，说明依赖与运行步骤。',
  analysis: '你是数据分析专家。请基于真实数据做结构化分析，输出要点、结论与建议。',
  workflow: '你是流程设计顾问。请为用户梳理清晰的步骤化工作流程，可执行、可核对。',
  custom: '请根据用户的具体需求执行任务，输出结果清晰、有据可查。',
};

function buildSystemPrompt(type: CommandType, userId: string): string {
  return (SYSTEM_PROMPTS[type] || SYSTEM_PROMPTS.custom) + TOOL_POLICY + '\n\n' + buildUserProfile(userId);
}

function parseInput(raw: string | null): { prompt: string; sessionId?: string } {
  let prompt = '';
  let sessionId: string | undefined;
  if (raw) {
    try {
      const input = JSON.parse(raw) as Record<string, unknown>;
      if (typeof input.prompt === 'string') prompt = input.prompt;
      if (typeof input.sessionId === 'string') sessionId = input.sessionId;
    } catch {
      /* 输入非 JSON 时忽略 */
    }
  }
  return { prompt, sessionId };
}

function emitProgress(userId: string, commandId: string, progress: number, extra: Record<string, unknown> = {}): void {
  emitToUser(userId, 'command:update', { commandId, status: 'running', progress, ...extra });
}

/** 异步执行一条指令 (fire-and-forget)，结果通过 Socket 推送 + 数据库落库 */
export function executeCommand(commandId: string): void {
  const cmd = dbUtils.getCommand.get(commandId) as
    | { id: string; user_id: string; type: string; title: string; input_data: string | null; session_id: string | null }
    | undefined;

  if (!cmd) return;

  const userId = cmd.user_id;
  const taskType = (cmd.type as CommandType) || 'custom';
  const controller = new AbortController();

  runningTasks.set(commandId, { commandId, userId, controller });
  const startTs = now();
  dbUtils.updateCommand.run('running', null, null, 10, startTs, null, commandId);
  emitProgress(userId, commandId, 10);

  (async () => {
    try {
      const parsed = parseInput(cmd.input_data);
      const userPrompt = parsed.prompt || cmd.title;
      const provider = aiService.getProviderName();
      const model = aiService.getDefaultModel(provider);

      const result = await runAgentLoop({
        baseMessages: [
          { role: 'system', content: buildSystemPrompt(taskType, userId) },
          { role: 'user', content: userPrompt },
        ],
        model,
        provider,
        temperature: 0.7,
        maxTokens: 4096,
        maxRounds: 5,
        useTools: true,
        signal: controller.signal,
        toolContext: { userId, sessionId: parsed.sessionId || cmd.session_id || undefined },
        onRound: (round, maxRounds) => {
          const progress = Math.min(10 + Math.floor((round / maxRounds) * 80), 90);
          dbUtils.updateCommand.run('running', null, null, progress, startTs, null, commandId);
          emitProgress(userId, commandId, progress, { round, maxRounds });
        },
        onToolStart: (calls) => emitProgress(userId, commandId, 50, { event: 'tool_start', toolCalls: calls }),
        onToolResult: (r) => emitProgress(userId, commandId, 60, { event: 'tool_result', ...r }),
      });

      // 取消请求可能在执行期间到达，落库前复查，防止覆盖 cancelled 状态
      const current = dbUtils.getCommand.get(commandId) as { status: string } | undefined;
      if (controller.signal.aborted || current?.status === 'cancelled') {
        dbUtils.updateCommand.run('cancelled', null, '用户取消', 0, startTs, now(), commandId);
        emitToUser(userId, 'command:update', { commandId, status: 'cancelled' });
        return;
      }

      const doneTs = now();
      dbUtils.updateCommand.run(
        'completed',
        JSON.stringify({
          content: result.content,
          reasoning: result.reasoning,
          usage: result.usage,
          model,
          provider,
          rounds: result.rounds,
          toolsExecuted: result.toolsExecuted,
        }),
        null,
        100,
        startTs,
        doneTs,
        commandId
      );
      emitToUser(userId, 'command:update', {
        commandId,
        status: 'completed',
        progress: 100,
        content: result.content,
        rounds: result.rounds,
        toolsExecuted: result.toolsExecuted,
      });
    } catch (error) {
      if (controller.signal.aborted) {
        dbUtils.updateCommand.run('cancelled', null, '用户取消', 0, startTs, now(), commandId);
        emitToUser(userId, 'command:update', { commandId, status: 'cancelled' });
      } else {
        const errMsg = error instanceof Error ? error.message : String(error);
        dbUtils.updateCommand.run('failed', null, errMsg, 0, startTs, now(), commandId);
        emitToUser(userId, 'command:update', { commandId, status: 'failed', error: errMsg });
      }
    } finally {
      runningTasks.delete(commandId);
    }
  })();
}

/** 立即执行并等待结果（同步语义，带超时） */
export async function executeCommandSync(
  commandId: string,
  timeoutMs = 60000
): Promise<{ content: string; usage: unknown; rounds: number; toolsExecuted: number }> {
  const cmd = dbUtils.getCommand.get(commandId) as
    | { user_id: string; type: string; title: string; input_data: string | null; session_id: string | null }
    | undefined;

  if (!cmd) throw new Error('指令不存在');

  const parsed = parseInput(cmd.input_data);
  const taskType = (cmd.type as CommandType) || 'custom';
  const provider = aiService.getProviderName();
  const model = aiService.getDefaultModel(provider);

  const result = await runAgentLoop({
    baseMessages: [
      { role: 'system', content: buildSystemPrompt(taskType, cmd.user_id) },
      { role: 'user', content: parsed.prompt || cmd.title },
    ],
    model,
    provider,
    temperature: 0.7,
    maxTokens: 4096,
    maxRounds: 5,
    useTools: true,
    signal: AbortSignal.timeout(timeoutMs),
    toolContext: { userId: cmd.user_id, sessionId: parsed.sessionId || cmd.session_id || undefined },
  });

  dbUtils.updateCommand.run(
    'completed',
    JSON.stringify({
      content: result.content,
      reasoning: result.reasoning,
      usage: result.usage,
      model,
      provider,
      rounds: result.rounds,
      toolsExecuted: result.toolsExecuted,
    }),
    null,
    100,
    now(),
    now(),
    commandId
  );

  return {
    content: result.content,
    usage: result.usage,
    rounds: result.rounds,
    toolsExecuted: result.toolsExecuted,
  };
}

// 取消单个任务：真正中止底层 AI 请求
export function cancelCommand(commandId: string): boolean {
  const task = runningTasks.get(commandId);
  if (!task) return false;
  task.controller.abort();
  return true;
}

// 优雅关闭：中止所有运行中任务
export function shutdownExecutor(): void {
  for (const task of runningTasks.values()) {
    task.controller.abort();
  }
  runningTasks.clear();
}

// 查询某用户运行中任务数
export function getRunningCount(userId: string): number {
  let count = 0;
  for (const task of runningTasks.values()) {
    if (task.userId === userId) count++;
  }
  return count;
}
