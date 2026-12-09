/**
 * 虹启智AI指挥中心 - AI 服务 (多提供商支持)
 * 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹
 */

import OpenAI from 'openai';
import { config } from '../config/index.js';
import { generateId, now } from '../models/database.js';

export interface AIMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  reasoning?: string;
  tool_calls?: AnyToolCall[];
  tool_call_id?: string;
}

// 宽松的工具调用类型：流式 delta 的 tool_calls 与完整消息的 tool_calls 形状不同，
// 统一用本地结构承载，避免 OpenAI 两套类型冲突。
export interface AnyToolCall {
  id?: string;
  index?: number;
  type?: string;
  function?: { name?: string; arguments?: string };
}

export interface AICompletionOptions {
  messages: AIMessage[];
  model?: string;
  provider?: string;
  temperature?: number;
  maxTokens?: number;
  stream?: boolean;
  tools?: OpenAI.Chat.Completions.ChatCompletionTool[];
  toolChoice?: 'auto' | 'none' | { type: 'function'; function: { name: string } };
  signal?: AbortSignal;
}

export interface AICompletionResult {
  id: string;
  content: string;
  reasoning?: string;
  toolCalls?: AnyToolCall[];
  usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  model: string;
  provider: string;
}

export interface AIStreamChunk {
  content: string;
  reasoning?: string;
  toolCalls?: AnyToolCall[];
  done: boolean;
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
}

class AIService {
  private clients: Map<string, OpenAI> = new Map();
  private defaultProviderIndex = 0;

  constructor() {
    this.initializeClients();
  }

  private initializeClients() {
    config.ai.providers.forEach((provider, index) => {
      const client = new OpenAI({
        baseURL: provider.baseURL,
        apiKey: provider.apiKey,
        dangerouslyAllowBrowser: false,
      });
      this.clients.set(provider.name, client);
      if (index === this.defaultProviderIndex) {
        this.defaultProviderIndex = index;
      }
    });
  }

  getClient(providerName?: string): OpenAI {
    if (providerName) {
      const client = this.clients.get(providerName);
      if (client) return client;
    }
    // 返回第一个可用的客户端
    const providers = Array.from(this.clients.entries());
    if (providers.length === 0) {
      throw new Error('未配置任何 AI 提供商，请检查环境变量');
    }
    return providers[0][1];
  }

  getProviderName(providerName?: string): string {
    if (providerName && this.clients.has(providerName)) {
      return providerName;
    }
    const providers = Array.from(this.clients.keys());
    return providers[0] || 'unknown';
  }

  getDefaultModel(providerName?: string): string {
    const provider = config.ai.providers.find(p => p.name === providerName) || config.ai.providers[0];
    return provider?.defaultModel || 'Qwen/Qwen2.5-7B-Instruct';
  }

  getThinkingModel(providerName?: string): string {
    const provider = config.ai.providers.find(p => p.name === providerName) || config.ai.providers[0];
    return provider?.thinkingModel || provider?.defaultModel || 'Qwen/Qwen2.5-7B-Instruct';
  }

  async complete(options: AICompletionOptions): Promise<AICompletionResult> {
    const providerName = options.provider || this.getProviderName();
    const client = this.getClient(providerName);
    const model = options.model || this.getDefaultModel(providerName);

    const completion = await client.chat.completions.create({
      model,
      messages: options.messages as OpenAI.Chat.Completions.ChatCompletionMessageParam[],
      temperature: options.temperature ?? 0.7,
      max_tokens: options.maxTokens ?? 4096,
      stream: false,
      tools: options.tools,
      tool_choice: options.toolChoice,
    }, options.signal ? { signal: options.signal } : undefined);

    const choice = completion.choices[0];
    return {
      id: generateId(),
      content: choice.message.content || '',
      reasoning: (choice.message as any).reasoning,
      toolCalls: choice.message.tool_calls as AnyToolCall[] | undefined,
      usage: {
        promptTokens: completion.usage?.prompt_tokens || 0,
        completionTokens: completion.usage?.completion_tokens || 0,
        totalTokens: completion.usage?.total_tokens || 0,
      },
      model: completion.model,
      provider: providerName,
    };
  }

  async *streamComplete(options: AICompletionOptions): AsyncGenerator<AIStreamChunk> {
    const providerName = options.provider || this.getProviderName();
    const client = this.getClient(providerName);
    const model = options.model || this.getDefaultModel(providerName);

    const stream = await client.chat.completions.create({
      model,
      messages: options.messages as OpenAI.Chat.Completions.ChatCompletionMessageParam[],
      temperature: options.temperature ?? 0.7,
      max_tokens: options.maxTokens ?? 4096,
      stream: true,
      tools: options.tools,
      tool_choice: options.toolChoice,
    }, options.signal ? { signal: options.signal } : undefined);

    let accumulatedContent = '';
    let accumulatedReasoning = '';
    let accumulatedToolCalls: AnyToolCall[] = [];
    let finalUsage: AIStreamChunk['usage'] = undefined;

    for await (const chunk of stream) {
      const choice = chunk.choices[0];
      if (!choice) continue;

      const delta = choice.delta;
      let chunkContent = '';
      let chunkReasoning = '';
      let chunkToolCalls: AnyToolCall[] = [];

      if (delta.content) {
        chunkContent = delta.content;
        accumulatedContent += chunkContent;
      }

      if ((delta as any).reasoning) {
        chunkReasoning = (delta as any).reasoning;
        accumulatedReasoning += chunkReasoning;
      }

      if (delta.tool_calls) {
        chunkToolCalls = delta.tool_calls as AnyToolCall[];
        // 累积 tool_calls (流式传输时需要合并)
        chunkToolCalls.forEach(tc => {
          const existing = accumulatedToolCalls.find(t => t.index === tc.index);
          if (existing) {
            if (tc.function?.arguments) {
              if (!existing.function) existing.function = { name: tc.function.name, arguments: '' };
              existing.function.arguments += tc.function.arguments;
            }
            if (tc.function?.name) {
              if (!existing.function) existing.function = { name: tc.function.name, arguments: '' };
              existing.function.name = tc.function.name;
            }
          } else {
            accumulatedToolCalls.push({ ...tc });
          }
        });
      }

      if (chunk.usage) {
        finalUsage = {
          promptTokens: chunk.usage.prompt_tokens,
          completionTokens: chunk.usage.completion_tokens,
          totalTokens: chunk.usage.total_tokens,
        };
      }

      yield {
        content: chunkContent,
        reasoning: chunkReasoning || undefined,
        toolCalls: chunkToolCalls.length > 0 ? chunkToolCalls : undefined,
        done: choice.finish_reason !== null,
        usage: finalUsage,
      };

      if (choice.finish_reason !== null) {
        break;
      }
    }
  }

  getAvailableProviders(): Array<{ name: string; models: string[] }> {
    return config.ai.providers.map(p => ({
      name: p.name,
      models: [p.defaultModel, p.thinkingModel].filter(Boolean),
    }));
  }
}

export const aiService = new AIService();