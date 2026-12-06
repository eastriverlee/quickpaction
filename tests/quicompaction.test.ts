import type { SessionUsage } from 'claude-code';
import { describe, expect, test } from 'claude-code/testing';

import { summaryBoundary } from '../src/boundary.js';
import { stubOldToolResults, stubText } from '../src/stub.js';
import type { Message } from '../src/types.js';

const longOutput = 'export const a = 1;\n'.repeat(80);

function createPrompt(text: string): Message {
  return { role: 'user', text, toolUses: [] };
}

function createReply(text: string): Message {
  return { role: 'assistant', text, toolUses: [] };
}

function createCall(id: string, output: string): Message {
  return { role: 'assistant', text: '', toolUses: [{ tool_use_id: id, tool: 'Read', input: { file_path: `${id}.ts` }, text: output }] };
}

function createResult(id: string, output: string): Message {
  return { role: 'user', text: '', toolUses: [], toolResults: [{ tool_use_id: id, text: output, isError: false }] };
}

function createToolSession(): Message[] {
  return [createPrompt('Fix the test.'), createCall('a', longOutput), createResult('a', longOutput), createCall('b', 'ok'), createResult('b', 'ok'), createReply('Done.'), createPrompt('thanks')];
}

function createToolSessionWithRecentTurns(): Message[] {
  return [...createToolSession(), createReply('Anything else?'), createPrompt('no'), createReply('ok'), createPrompt('bye'), createReply('bye'), createPrompt('.')];
}

function createChatSession(turns: number): Message[] {
  return Array.from({ length: turns }, (_, index) => [createPrompt(`question ${index}`), createReply('x'.repeat(2000))]).flat();
}

describe('stubOldToolResults', () => {
  test('replaces long old results with a stub and keeps everything else as it was', () => {
    const messages = createToolSession();
    const { messages: stubbed, stubbedCount } = stubOldToolResults(messages, 2);
    expect(stubbedCount).toBe(1);
    expect(stubbed[2]?.toolResults?.[0]?.text).toBe(stubText(longOutput, false));
    expect(stubbed[1]?.toolUses[0]?.text).toBe(stubText(longOutput, false));
    expect(stubbed[1]?.toolUses[0]?.input).toEqual({ file_path: 'a.ts' });
    expect(stubbed.filter((message, index) => message !== messages[index]).length).toBe(2);
  });

  test('leaves a call alone when its result is among the recent messages', () => {
    const messages = createToolSession();
    expect(stubOldToolResults(messages, 5).stubbedCount).toBe(0);
    expect(stubOldToolResults(messages, 5).messages).toEqual(messages);
  });
});

describe('summaryBoundary', () => {
  test('picks the earliest user prompt whose tail fits', () => {
    const messages = createChatSession(10);
    expect(summaryBoundary(messages, 6100)).toBe(14);
  });

  test('finds none when the newest message alone is too large', () => {
    expect(summaryBoundary(createChatSession(3), 1000)).toBe(undefined);
  });
});

const summary: Message = { role: 'user', text: 'Summary of the earlier conversation.', toolUses: [] };

function answerUsageAt(percent: number) {
  const usage: SessionUsage = { context: { tokens: percent * 2000, window: 200_000, percent }, rateLimits: [], startedAt: 0 };
  return async () => ({ value: usage });
}

describe('session.compact hook', () => {
  test('stubs old tool results when that is enough', async ($, on) => {
    const logs: string[] = [];
    const summarized: Message[][] = [];
    on('session.usage', answerUsageAt(40));
    on('ui.log', async (_$, event) => {
      logs.push(event.text);
      return { value: undefined };
    });
    on('session.compact', async (_$, event) => {
      summarized.push([...event.messages]);
      return { messages: [summary] };
    });
    const compacted = await $.session.compact({ trigger: 'manual', messages: createToolSessionWithRecentTurns() });
    expect(summarized.length).toBe(0);
    expect(compacted.messages?.[2]?.toolResults?.[0]?.text).toBe(stubText(longOutput, false));
    expect(logs).toEqual([expect.stringMatching(/^quicompaction: stubbed 1 old tool results, ~40% → ~\d+% of context in \d+ms$/)]);
  });

  test('summarizes only the oldest messages when stubbing is not enough', async ($, on) => {
    const summarized: Message[][] = [];
    on('session.usage', answerUsageAt(90));
    on('ui.log', async () => ({ value: undefined }));
    on('session.compact', async (_$, event) => {
      summarized.push([...event.messages]);
      return { messages: [summary] };
    });
    const messages = createChatSession(20);
    const compacted = await $.session.compact({ trigger: 'manual', messages });
    const kept = (compacted.messages ?? []).slice(1);
    expect(summarized[0]?.length).toBe(messages.length - kept.length);
    expect(compacted.messages?.[0]?.text).toBe(summary.text);
    expect(kept.map((message) => message.text)).toEqual(messages.slice(-kept.length).map((message) => message.text));
    expect(kept[0]?.role).toBe('user');
  });

  test('hands everything to the built-in summary when recent messages are too large', async ($, on) => {
    const summarized: Message[][] = [];
    on('session.usage', answerUsageAt(90));
    on('ui.log', async () => ({ value: undefined }));
    on('session.compact', async (_$, event) => {
      summarized.push([...event.messages]);
      return { messages: [summary] };
    });
    const compacted = await $.session.compact({ trigger: 'manual', messages: createChatSession(2) });
    expect(summarized[0]?.length).toBe(4);
    expect(compacted.messages?.length).toBe(1);
  });
});
