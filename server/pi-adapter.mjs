import { Agent } from '@mariozechner/pi-agent-core';
import { createAssistantMessageEventStream } from '@mariozechner/pi-ai';
import { complete } from './inference.mjs';
import { fitPiHistory, toolExchange } from './tool-history.mjs';
import { guardOutput, RepetitionError, toolGuard } from './loop-guard.mjs';

export const PI_SDK_VERSION = '0.73.1';

export function isPiSdkAvailable() {
  return typeof Agent === 'function' && typeof createAssistantMessageEventStream === 'function';
}

function openAiToolsOf(piTools = []) {
  return piTools.map((t) => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description || '',
      parameters: t.parameters || { type: 'object', properties: {}, additionalProperties: false },
    },
  }));
}

function toOpenAiMessages(systemPrompt, piMessages = []) {
  const out = [];
  if (systemPrompt) out.push({ role: 'system', content: systemPrompt });
  for (const m of piMessages) {
    if (!m) continue;
    if (m.role === 'user') {
      const text = typeof m.content === 'string'
        ? m.content
        : (Array.isArray(m.content) ? m.content.filter((c) => c.type === 'text').map((c) => c.text).join('') : '');
      out.push({ role: 'user', content: text });
    } else if (m.role === 'assistant') {
      const parts = Array.isArray(m.content) ? m.content : [];
      const text = parts.filter((c) => c.type === 'text').map((c) => c.text).join('');
      const reasoning = parts.filter(c => c.type === 'thinking').map(c => c.thinking).join('');
      const calls = parts
        .filter((c) => c.type === 'toolCall')
        .map((c) => ({
          id: c.id,
          type: 'function',
          function: { name: c.name, arguments: JSON.stringify(c.arguments || {}) },
        }));
      out.push({
        role: 'assistant',
        content: text || (calls.length ? null : ''),
        ...(reasoning && { reasoning }),
        ...(calls.length ? { tool_calls: calls } : {}),
      });
    } else if (m.role === 'toolResult') {
      const text = Array.isArray(m.content)
        ? m.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n')
        : String(m.content || '');
      out.push({
        role: 'tool',
        tool_call_id: m.toolCallId,
        content: text,
      });
    }
  }
  return out;
}

/**
 * Runs a single user turn through the real @mariozechner/pi-agent-core Agent loop
 * using a restricted Bloom-backed streamFn (no ambient host tools, no startup files,
 * no inherited sessions, and provider credentials kept strictly server-side in Bloom).
 */
export async function runPiAgentTurn({
  systemPrompt,
  history = [],
  lookup = undefined,
  reasoning = false,
  prompt,
  tools = [],
  fetcher,
  conn,
  profile,
  checkCodingModel = undefined,
  signal,
  onText = undefined,
  onUsage = undefined,
  onToolEvent = undefined,
  onReady = undefined,
  onDelivered = undefined,
  maxToolRounds = 6,
}) {
  let toolRounds = 0;
  let toolLimitReached = false;
  let truncated = false;
  let guard = toolGuard();
  let loopFailure;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  const toolLog = [];

  /** @type {import('@mariozechner/pi-ai').Model<'openai-completions'>} */
  const syntheticModel = {
    id: profile.model,
    name: profile.model,
    api: 'openai-completions',
    provider: 'bloom',
    baseUrl: conn.url,
    reasoning: false,
    input: ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: profile.context ?? 128000,
    maxTokens: profile.params?.max_tokens ?? profile.params?.max_completion_tokens ?? 4096,
  };

  const streamFn = (_model, context, options) => {
    const stream = createAssistantMessageEventStream();
    const runSignal = options?.signal || signal;

    (async () => {
      try {
        runSignal?.throwIfAborted();
        let messages = toOpenAiMessages(context.systemPrompt || systemPrompt, context.messages);
        let fallbackMessages;
        const oaTools = openAiToolsOf(context.tools || []);
        // A read or patch can exceed the coding model's window on a later step.
        const current = checkCodingModel?.() ?? profile;
        if (checkCodingModel) {
          const input = Math.ceil(JSON.stringify({ messages, tools: oaTools }).length / 3) + 6 * messages.length;
          if (input + Math.max(1, current.reserve) > current.context) {
            throw Error('This build exceeds the coding model context. Choose a larger context or request a smaller change.');
          }
        } else if (lookup || Number.isFinite(current.context)) {
          const fitted = fitPiHistory(messages, oaTools, history.length, lookup, current, reasoning);
          if (fitted.overflow) throw Error('This Pi request exceeds the model context. Reduce the reply limit or request smaller results.');
          fallbackMessages = fitted.fallbackMessages;
          messages = fitted.messages;
        }
        let text = '', thought = '';
        let stepIn = 0;
        let stepOut = 0;

        /** @type {import('@mariozechner/pi-ai').AssistantMessage} */
        const partial = {
          role: 'assistant',
          content: [],
          api: syntheticModel.api,
          provider: syntheticModel.provider,
          model: syntheticModel.id,
          usage: {
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 0,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          },
          stopReason: 'stop',
          timestamp: Date.now(),
        };
        stream.push({ type: 'start', partial });

        const res = await complete(
          fetcher,
          conn,
          current,
          messages,
          false,
          runSignal,
          (chunk, thinking, usage) => {
            if (reasoning) thought += thinking;
            if (typeof chunk === 'string' && chunk) {
              text += chunk;
              onText?.(chunk, text);
            }
            if (Number.isSafeInteger(usage?.prompt_tokens)) stepIn = usage.prompt_tokens;
            if (Number.isSafeInteger(usage?.completion_tokens)) stepOut = usage.completion_tokens;
          },
          { tools: oaTools.length ? oaTools : null, requireTools: !!checkCodingModel, fallbackMessages, guardOutput },
        ).catch(error => {
          runSignal?.throwIfAborted();
          if (error instanceof RepetitionError) {
            loopFailure = error;
            throw error;
          }
          // A second provider can echo credentials or source in errors. Keep it
          // out of both the Pi run log and the character's tool receipt.
          if (checkCodingModel) throw Error('Coding model request failed. Check the connection and tool support in Models.');
          throw error;
        });

        runSignal?.throwIfAborted();
        if (res.finishReason === 'length') truncated = true;
        if (checkCodingModel && res.finishReason === 'length') {
          throw Error('The coding model reached its output limit before finishing. Try a smaller change.');
        }
        totalInputTokens += stepIn;
        totalOutputTokens += stepOut;
        onUsage?.({ inputTokens: totalInputTokens || null, outputTokens: totalOutputTokens || null });

        /** @type {import('@mariozechner/pi-ai').AssistantMessage['content']} */
        const content = [];
        if (thought) content.push({ type: 'thinking', thinking: thought });
        if (text) {
          content.push({ type: 'text', text });
        }
        const toolCalls = Array.isArray(res.toolCalls) ? res.toolCalls : [];
        if (toolCalls.length && toolRounds >= maxToolRounds) toolLimitReached = true;
        if (toolCalls.length && toolRounds < maxToolRounds) {
          toolRounds++;
          for (let i = 0; i < toolCalls.length; i++) {
            const call = toolCalls[i];
            let parsedArgs = {};
            try {
              parsedArgs = call.function?.arguments ? JSON.parse(call.function.arguments) : {};
            } catch {
              parsedArgs = {};
            }
            content.push({
              type: 'toolCall',
              id: call.id || `call_${toolRounds}_${i}`,
              name: call.function.name,
              arguments: parsedArgs,
            });
          }
        }

        const hasCalls = content.some((b) => b.type === 'toolCall');
        /** @type {import('@mariozechner/pi-ai').AssistantMessage} */
        const finalMsg = {
          ...partial,
          content: content.length ? content : [{ type: 'text', text: '' }],
          usage: {
            ...partial.usage,
            input: stepIn,
            output: stepOut,
            totalTokens: stepIn + stepOut,
          },
          stopReason: hasCalls ? 'toolUse' : 'stop',
          timestamp: Date.now(),
        };
        stream.push({ type: 'done', reason: hasCalls ? 'toolUse' : 'stop', message: finalMsg });
      } catch (err) {
        const aborted = runSignal?.aborted || /aborted|cancel/i.test(err?.message || '');
        /** @type {import('@mariozechner/pi-ai').AssistantMessage} */
        const errMsg = {
          role: 'assistant',
          content: [{ type: 'text', text: '' }],
          api: syntheticModel.api,
          provider: syntheticModel.provider,
          model: syntheticModel.id,
          usage: {
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 0,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          },
          stopReason: aborted ? 'aborted' : 'error',
          errorMessage: err instanceof Error ? err.message : String(err || 'Model call failed.'),
          timestamp: Date.now(),
        };
        stream.push({ type: 'error', reason: aborted ? 'aborted' : 'error', error: errMsg });
      } finally {
        stream.end();
      }
    })();

    return stream;
  };

  /** @type {import('@mariozechner/pi-ai').Message[]} */
  const initialMessages = history.map((m) =>
    m.role === 'assistant'
      ? {
          role: 'assistant',
          content: [{ type: 'text', text: String(m.content || '') }],
          api: syntheticModel.api,
          provider: syntheticModel.provider,
          model: syntheticModel.id,
          usage: {
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 0,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          },
          stopReason: 'stop',
          timestamp: m.createdAt || Date.now(),
        }
      : {
          role: 'user',
          content: [{ type: 'text', text: String(m.content || '') }],
          timestamp: m.createdAt || Date.now(),
        },
  );

  const agent = new Agent({
    initialState: {
      systemPrompt,
      model: syntheticModel,
      tools,
      messages: initialMessages,
    },
    streamFn,
    async beforeToolCall({ toolCall, args }) {
      if (!loopFailure && !guard.blocked(toolCall.name, args)) return;
      loopFailure ??= new RepetitionError('tools');
      agent.abort();
      return { block:true, reason:loopFailure.message };
    },
    async afterToolCall({ toolCall, args, result, isError }) {
      const text = result.content[0];
      /** @type {any} */
      let output = text?.type === 'text' ? text.text : '';
      try { output = JSON.parse(output); } catch { /* Plain text receipt. */ }
      guard.record(toolCall.name, args, output, isError || !!output?.exit_code);
      return undefined;
    },
    getApiKey: () => undefined,
    toolExecution: 'sequential',
  });

  const onAbort = () => agent.abort();
  signal?.addEventListener('abort', onAbort, { once: true });

  // Core drains steering at the next model boundary and follow-ups only
  // after a finished answer. Keep undelivered input out of prompt history.
  let previousAnswer = '';
  let replay;
  const unsubscribe = agent.subscribe((ev) => {
    if (ev.type === 'message_end' && ev.message.role === 'assistant' && ev.message.stopReason === 'stop') {
      previousAnswer = ev.message.content.filter(c => c.type === 'text').map(c => c.text).join('').trim();
      // The SDK appends the finished answer before notifying subscribers.
      // Attach only its own calls, even if a queued follow-up starts next.
      const msgs = agent.state.messages;
      if (lookup && !truncated && !toolLimitReached && previousAnswer)
        replay = toolExchange(toOpenAiMessages('', msgs.slice(msgs.findLastIndex(m => m.role === 'user') + 1)),
          name => ['bash', 'read', 'write', 'edit'].includes(name) || /^(files|notes)_/.test(name));
    }
    if (ev.type === 'message_end' && ev.message.role === 'user' && 'queueId' in ev.message && ev.message.queueId) {
      guard = toolGuard();
      onDelivered?.(ev.message, previousAnswer, replay);
      previousAnswer = '';
      replay = undefined;
    }
    if (ev.type === 'tool_execution_start') {
      const entry = { tool: ev.toolName, status: 'running', at: Date.now() };
      toolLog.push(entry);
      onToolEvent?.(entry);
    } else if (ev.type === 'tool_execution_end') {
      const summary = ev.result?.details?.summary || (Array.isArray(ev.result?.content)
        ? ev.result.content.filter((c) => c.type === 'text').map((c) => c.text).join(' ').slice(0, 180)
        : '');
      const entry = {
        tool: ev.toolName,
        status: ev.isError ? 'error' : 'ok',
        summary,
        at: Date.now(),
      };
      toolLog.push(entry);
      onToolEvent?.(entry);
    }
  });

  try {
    onReady?.((mode, message) => mode === 'steer' ? agent.steer(message) : agent.followUp(message));
    await agent.prompt(prompt);
    signal?.throwIfAborted();
    if (loopFailure) throw loopFailure;
    if (agent.state.errorMessage) {
      throw Error(agent.state.errorMessage);
    }
    const msgs = agent.state.messages;
    const lastAssistant = [...msgs].reverse().find((m) => m.role === 'assistant');
    const finalText = Array.isArray(lastAssistant?.content)
      ? lastAssistant.content.filter((c) => c.type === 'text').map((c) => c.text).join('').trim()
      : '';
    return {
      text: finalText,
      replay,
      toolLog,
      toolLimitReached,
      inputTokens: totalInputTokens || null,
      outputTokens: totalOutputTokens || null,
    };
  } finally {
    onReady?.(null);
    unsubscribe();
    signal?.removeEventListener('abort', onAbort);
  }
}
