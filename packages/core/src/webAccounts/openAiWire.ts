// The OpenAI chat completions protocol as a web account speaks it: the chat format written as a request
// body, and the streamed chunks gathered back into one answer, its tool calls rebuilt from their deltas and
// their arguments read by the parser the wire protocols share.
// OpenRouter and TensorPass's plan gateway both answer in it.

import type {
  ChatMessage, ChatRequest, ChatResponse, ContentPart, FinishReason, ResponseFormat, ToolCall, ToolChoice,
  ToolDefinition, Usage,
} from '../types.ts';
import { parseToolArguments } from '../toolArguments.ts';

// The name OpenAI requires on a JSON schema, for a site that gave its schema none.
const SCHEMA_NAME = 'answer';

const FINISH_REASONS: Record<string, FinishReason> = {
  stop: 'stop',
  length: 'length',
  tool_calls: 'toolCalls',
  function_call: 'toolCalls',
  content_filter: 'contentFilter',
};

interface ToolCallDelta {
  index: number;
  id?: string;
  function?: { name?: string; arguments?: string };
}

interface WireUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  prompt_tokens_details?: { cached_tokens?: number };
}

export interface Chunk {
  model?: string;
  usage?: WireUsage;
  choices?: { delta?: { content?: string | null; tool_calls?: ToolCallDelta[] }; finish_reason?: string | null }[];
}

// Each part as OpenAI's chat completions write it. OpenRouter and the plan read a file part as OpenAI does.
function wirePart(part: ContentPart): Record<string, unknown> {
  switch (part.type) {
    case 'text':
      return { type: 'text', text: part.text };
    case 'image':
      return { type: 'image_url', image_url: { url: part.url } };
    case 'file':
      return { type: 'file', file: { filename: part.name, file_data: part.url } };
  }
}

function wireContent(content: string | ContentPart[]) {
  return typeof content === 'string' ? content : content.map(wirePart);
}

function wireMessage(message: ChatMessage): Record<string, unknown> {
  if (message.role === 'tool') {
    return { role: 'tool', tool_call_id: message.toolCallId, content: message.content };
  }
  if (message.role === 'assistant' && message.toolCalls?.length) {
    return {
      role: 'assistant',
      content: message.content || null,
      tool_calls: message.toolCalls.map((call) => ({
        id: call.id,
        type: 'function',
        function: { name: call.name, arguments: JSON.stringify(call.arguments) },
      })),
    };
  }
  return { role: message.role, content: wireContent(message.content) };
}

function wireTool(tool: ToolDefinition): Record<string, unknown> {
  const { name, description, inputSchema } = tool;
  return { type: 'function', function: { name, description, parameters: inputSchema } };
}

function wireToolChoice(choice?: ToolChoice) {
  return typeof choice === 'object' ? { type: 'function', function: { name: choice.name } } : choice;
}

function wireResponseFormat(format?: ResponseFormat) {
  if (!format) {
    return undefined;
  }
  if (!format.schema) {
    return { type: 'json_object' };
  }
  const { name = SCHEMA_NAME, schema, strict } = format;
  return { type: 'json_schema', json_schema: { name, schema, strict } };
}

// Fields left undefined are dropped by the JSON encoding.
export function requestBody(model: string, request: ChatRequest): Record<string, unknown> {
  const options = request.options ?? {};
  return {
    model,
    stream: true,
    stream_options: { include_usage: true },
    messages: request.messages.map(wireMessage),
    tools: request.tools?.length ? request.tools.map(wireTool) : undefined,
    tool_choice: wireToolChoice(options.toolChoice),
    response_format: wireResponseFormat(options.responseFormat),
    max_tokens: options.maxTokens,
    temperature: options.temperature,
    top_p: options.topP,
    stop: options.stop?.length ? options.stop : undefined,
  };
}

// The answer as its chunks arrive: the text, the tool calls, the finish reason, the model and the usage
// the provider reports on its last chunk.
export class AnswerAssembly {
  content = '';
  model: string;
  private reason: string | undefined;
  private usage: WireUsage | undefined;
  private readonly partials: { id: string; name: string; arguments: string }[] = [];

  constructor(model: string) {
    this.model = model;
  }

  // Takes one chunk and returns the text it adds.
  add(chunk: Chunk): string {
    this.model = chunk.model || this.model;
    this.usage = chunk.usage ?? this.usage;
    const choice = chunk.choices?.[0];
    this.reason = choice?.finish_reason || this.reason;
    for (const delta of choice?.delta?.tool_calls ?? []) {
      const partial = (this.partials[delta.index] ??= { id: '', name: '', arguments: '' });
      partial.id ||= delta.id ?? '';
      partial.name += delta.function?.name ?? '';
      partial.arguments += delta.function?.arguments ?? '';
    }
    const text = choice?.delta?.content ?? '';
    this.content += text;
    return text;
  }

  // Throws for a tool call whose arguments cannot run a tool: one cut at the token limit, whose arguments are
  // unfinished, or one whose arguments the shared parser refuses.
  response(): ChatResponse {
    const partials = this.partials.filter(Boolean);
    if (this.reason === 'length' && partials.length) {
      throw new Error('the answer reached its token limit in the middle of a tool call');
    }
    const toolCalls: ToolCall[] = partials.map((partial, index) => ({
      id: partial.id || `call_${index}`, name: partial.name, arguments: parseToolArguments(partial.arguments),
    }));
    const finishReason = toolCalls.length ? 'toolCalls' : FINISH_REASONS[this.reason ?? ''] ?? 'stop';
    return {
      message: { role: 'assistant', content: this.content, ...(toolCalls.length ? { toolCalls } : {}) },
      finishReason,
      model: this.model,
      usage: usageOf(this.usage),
    };
  }
}

function usageOf(usage: WireUsage | undefined): Usage | undefined {
  if (!usage) {
    return undefined;
  }
  return {
    inputTokens: usage.prompt_tokens ?? 0,
    outputTokens: usage.completion_tokens ?? 0,
    cachedInputTokens: usage.prompt_tokens_details?.cached_tokens ?? 0,
  };
}
