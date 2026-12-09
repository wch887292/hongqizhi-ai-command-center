/**
 * 虹启智AI指挥中心 - 共享 Agent 循环（流式/非流式/指令执行器统一内核）
 * 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹
 *
 * 修复要点：
 * 1. 流式与非流式走同一条多轮工具循环，能力不再分裂
 * 2. assistant 的 tool_calls 落库并在历史重建时还原，工具链闭环
 * 3. 工具异常降级为结果文本，不中断整条链路
 */

import type OpenAI from 'openai';
import { aiService, type AIMessage, type AIStreamChunk, type AnyToolCall } from './ai.js';
import { executeTool, TOOLS, type ToolContext } from './tools.js';
import { dbUtils, generateId, now } from '../models/database.js';

export interface ToolResultEvent {
  toolCallId?: string;
  name?: string;
  result: string;
}

export interface PersistTarget {
  sessionId: string;
  model: string;
  provider: string;
}

export interface AgentLoopOptions {
  baseMessages: AIMessage[];
  model: string;
  provider: string;
  temperature: number;
  maxTokens: number;
  maxRounds?: number;
  useTools?: boolean;
  signal?: AbortSignal;
  toolContext: ToolContext;
  /** 传入则把中间工具轮与最终回复落库；指令执行器不传 */
  persist?: PersistTarget;
  onChunk?: (chunk: AIStreamChunk) => void;
  onToolStart?: (calls: AnyToolCall[]) => void;
  onToolResult?: (event: ToolResultEvent) => void;
  onRound?: (round: number, maxRounds: number) => void;
}

export interface AgentRunResult {
  finalMessageId: string;
  content: string;
  reasoning?: string;
  toolCalls?: AnyToolCall[];
  usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  rounds: number;
  toolsExecuted: number;
}

// ── 历史重建：关键修复点 ──────────────────────────────────────
export interface HistoryRow {
  role: string;
  content: string;
  reasoning: string | null;
  tool_calls: string | null;
  tool_call_id: string | null;
}

function safeParseToolCalls(raw: string): AnyToolCall[] | undefined {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as AnyToolCall[]) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 把数据库行还原成模型消息。
 * 旧实现漏掉了 tool_calls 字段，导致模型在第二轮不知道自己调过什么工具。
 */
export function rebuildHistory(rows: HistoryRow[]): AIMessage[] {
  return rows.map(m => ({
    role: (m.role === 'system' || m.role === 'user' || m.role === 'assistant' || m.role === 'tool'
      ? m.role
      : 'user') as AIMessage['role'],
    content: m.content,
    reasoning: m.reasoning || undefined,
    tool_calls: m.tool_calls ? safeParseToolCalls(m.tool_calls) : undefined,
    tool_call_id: m.tool_call_id || undefined,
  }));
}

// ── 流式 tool_calls 分片归一 ──────────────────────────────────
function normalizeCalls(raw: AnyToolCall[]): AnyToolCall[] {
  return raw
    .filter(tc => Boolean(tc.function?.name))
    .map((tc, i) => ({
      id: tc.id || `call_${generateId()}`,
      index: tc.index ?? i,
      type: 'function',
      function: {
        name: tc.function!.name!,
        arguments: tc.function?.arguments || '{}',
      },
    }));
}

function persistMessage(
  target: PersistTarget | undefined,
  role: 'assistant' | 'tool',
  content: string,
  reasoning: string | undefined,
  toolCalls: AnyToolCall[] | undefined,
  toolCallId: string | undefined
): string {
  const messageId = generateId();
  if (!target) return messageId;
  dbUtils.createMessage.run(
    messageId,
    target.sessionId,
    role,
    content,
    reasoning || null,
    toolCalls?.length ? JSON.stringify(toolCalls) : null,
    toolCallId || null,
    0,
    0,
    target.model,
    target.provider,
    now()
  );
  return messageId;
}

// ── 共享 Agent 循环 ───────────────────────────────────────────
export async function runAgentLoop(opts: AgentLoopOptions): Promise<AgentRunResult> {
  const maxRounds = opts.maxRounds ?? 3;
  const useTools = opts.useTools !== false;
  const working: AIMessage[] = opts.baseMessages.map(m => ({ ...m }));
  const totalUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
  let rounds = 0;
  let toolsExecuted = 0;

  for (;;) {
    let content = '';
    let reasoning = '';
    let rawCalls: AnyToolCall[] = [];
    let roundUsage: AgentRunResult['usage'] | undefined;

    const stream = await aiService.streamComplete({
      messages: working,
      model: opts.model,
      provider: opts.provider,
      temperature: opts.temperature,
      maxTokens: opts.maxTokens,
      tools: useTools ? TOOLS : undefined,
      signal: opts.signal,
    });

    for await (const chunk of stream) {
      if (chunk.content) content += chunk.content;
      if (chunk.reasoning) reasoning += chunk.reasoning;
      if (chunk.content || chunk.reasoning) opts.onChunk?.(chunk);
      if (chunk.usage) roundUsage = chunk.usage;

      if (chunk.toolCalls) {
        for (const tc of chunk.toolCalls) {
          const existing = rawCalls.find(
            x => x.index === tc.index || (!tc.id && x.function?.name === tc.function?.name)
          );
          if (existing) {
            if (!existing.function && tc.function) existing.function = { name: tc.function.name, arguments: '' };
            if (existing.function && tc.function?.arguments) {
              existing.function.arguments = (existing.function.arguments || '') + tc.function.arguments;
            }
            if (existing.function && tc.function?.name) existing.function.name = tc.function.name;
          } else {
            rawCalls.push({ ...tc });
          }
        }
      }
    }

    if (roundUsage) {
      totalUsage.promptTokens += roundUsage.promptTokens;
      totalUsage.completionTokens += roundUsage.completionTokens;
      totalUsage.totalTokens += roundUsage.totalTokens;
    }

    const calls = normalizeCalls(rawCalls);

    if (calls.length > 0 && useTools && rounds < maxRounds) {
      rounds++;
      opts.onRound?.(rounds, maxRounds);

      // 关键：带 tool_calls 的 assistant 消息必须落库并进入下一轮上下文
      persistMessage(opts.persist, 'assistant', content, reasoning || undefined, calls, undefined);
      working.push({
        role: 'assistant',
        content,
        reasoning: reasoning || undefined,
        tool_calls: calls,
      });

      opts.onToolStart?.(calls);
      for (const call of calls) {
        let args: Record<string, unknown> = {};
        try {
          args = call.function?.arguments ? JSON.parse(call.function.arguments) : {};
        } catch {
          args = {};
        }
        const name = call.function?.name || '';
        const result = await executeTool(name, args, opts.toolContext);
        persistMessage(opts.persist, 'tool', result, undefined, undefined, call.id);
        working.push({ role: 'tool', content: result, tool_call_id: call.id });
        opts.onToolResult?.({ toolCallId: call.id, name, result });
        toolsExecuted++;
      }
      continue;
    }

    // 最终回复：即使达到轮次上限仍带 tool_calls，也如实落库，便于回放
    const finalMessageId = persistMessage(opts.persist, 'assistant', content, reasoning || undefined, calls, undefined);
    return {
      finalMessageId,
      content,
      reasoning: reasoning || undefined,
      toolCalls: calls.length ? calls : undefined,
      usage: totalUsage,
      rounds,
      toolsExecuted,
    };
  }
}

// 便于调用方按需构造工具定义（保持与单一数据源一致）
export const AGENT_TOOLS = TOOLS;
export type { OpenAI };
