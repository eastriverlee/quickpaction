import type { SessionUsage } from 'claude-code';
import { describe, expect, test } from 'claude-code/testing';

import { compactConversation, type Budget } from '../src/compact.js';
import { HISTORY_HEADER, readConversation, writeConversation } from '../src/conversation.js';
import { totalCharacters } from '../src/size.js';
import { stripTurn } from '../src/strip.js';
import { stubText, stubTurn } from '../src/stub.js';
import type { Complete, Message } from '../src/types.js';

const longOutput = 'export const a = 1;\n'.repeat(80);

function createToolTurn(name: string): Message[] {
  return [
    { role: 'user', text: `Read ${name}`, toolUses: [] },
    { role: 'assistant', text: '', toolUses: [{ tool_use_id: name, tool: 'Read', input: { file_path: name }, text: longOutput }] },
    { role: 'user', text: '', toolUses: [], toolResults: [{ tool_use_id: name, text: longOutput, isError: false }] },
    { role: 'assistant', text: `${name} looks fine.`, toolUses: [] },
  ];
}

function createSession(turnCount: number): Message[] {
  return Array.from({ length: turnCount }, (_, index) => createToolTurn(`file${index}.ts`)).flat();
}

const report = 'Measured and decided. '.repeat(140);

function createReportTurn(name: string): Message[] {
  return [...createToolTurn(name).slice(0, 3), { role: 'assistant', text: report, toolUses: [] }];
}

function createReportSession(turnCount: number, firstIndex = 0): Message[] {
  return Array.from({ length: turnCount }, (_, index) => createReportTurn(`file${firstIndex + index}.ts`)).flat();
}

const reportTurnSize = totalCharacters(createReportTurn('file0.ts'));
const strippedReportTurnSize = totalCharacters(stripTurn(createReportTurn('file0.ts')));
const foldingBudget = budgetFor(8000 + reportTurnSize + 100);

function budgetFor(characters: number): Budget {
  return { targetCharacters: characters, preserveRecentTurns: 1 };
}

function createFakeModel(prompts: string[] = []): Complete {
  return async (completion) => {
    prompts.push(completion.prompt);
    return `- section ${prompts.length}`;
  };
}

const unusedModel: Complete = async () => {
  throw new Error('no model call expected');
};

describe('demotions', () => {
  test('stubTurn replaces long results and is idempotent', () => {
    const turn = createToolTurn('a.ts');
    const stubbed = stubTurn(turn);
    expect(stubbed[2]?.toolResults?.[0]?.text).toBe(stubText(longOutput, false));
    expect(stubbed[1]?.toolUses[0]?.input).toEqual({ file_path: 'a.ts' });
    expect(stubbed[0]).toBe(turn[0]);
    expect(stubTurn(stubbed)).toBe(stubbed);
  });

  test('stripTurn keeps only the words and is idempotent', () => {
    const stripped = stripTurn(createToolTurn('a.ts'));
    expect(stripped.map((message) => message.text)).toEqual(['Read a.ts', 'a.ts looks fine.']);
    expect(stripTurn(stripped)).toBe(stripped);
  });

  test('a history message reads back into the same sections', () => {
    const conversation = { sections: ['- one', '- two'], turns: [createToolTurn('a.ts')] };
    const messages = writeConversation(conversation);
    expect(messages[0]?.text.startsWith(HISTORY_HEADER)).toBe(true);
    expect(readConversation(messages)).toEqual(conversation);
  });
});

describe('compactConversation', () => {
  const session = createSession(4);
  const fullSize = totalCharacters(session);

  test('stops after stubbing the oldest turn when that is enough', async () => {
    const compaction = await compactConversation(session, budgetFor(fullSize - 1000), unusedModel);
    expect(compaction).toEqual(expect.objectContaining({ stubbed: 1, stripped: 0, folded: 0 }));
    expect(compaction?.messages[6]).toBe(session[6]);
  });

  test('strips the oldest turns once every old turn is stubbed', async () => {
    const oldTurnsStubbed = readConversation(session).turns.slice(0, 3).flatMap((turn) => [...stubTurn(turn)]);
    const stubbedSize = totalCharacters([...oldTurnsStubbed, ...createToolTurn('file3.ts')]);
    const compaction = await compactConversation(session, budgetFor(stubbedSize - 50), unusedModel);
    expect(compaction).toEqual(expect.objectContaining({ stubbed: 3, stripped: 1, folded: 0 }));
    expect(compaction?.messages.slice(0, 2).map((message) => message.text)).toEqual(['Read file0.ts', 'file0.ts looks fine.']);
  });

  test('folds the oldest turns into a history section when stripping is not enough', async () => {
    const prompts: string[] = [];
    const reports = createReportSession(4);
    const compaction = await compactConversation(reports, foldingBudget, createFakeModel(prompts));
    expect(compaction?.folded).toBe(3);
    expect(compaction?.messages[0]?.text).toBe(`${HISTORY_HEADER}\n\n- section 1`);
    expect(compaction?.messages.slice(1)).toEqual(createReportTurn('file3.ts'));
    expect(prompts[0]).toContain('[user] Read file0.ts');
  });

  test('runs the same loop again over its own output', async () => {
    const first = await compactConversation(createReportSession(4), foldingBudget, createFakeModel());
    const longer = [...(first?.messages ?? []), ...createReportSession(3, 4)];
    const second = await compactConversation(longer, foldingBudget, createFakeModel());
    expect(strippedReportTurnSize * 3 + reportTurnSize > foldingBudget.targetCharacters).toBe(true);
    expect(readConversation(second?.messages ?? []).sections).toEqual(['- section 1', '- section 1']);
    expect(second?.messages.slice(1)).toEqual(createReportTurn('file6.ts'));
  });

  test('gives up when the newest turns alone exceed the budget', async () => {
    expect(await compactConversation(session, budgetFor(1000), unusedModel)).toBe(undefined);
  });
});

function answerUsageAt(percent: number) {
  const usage: SessionUsage = { context: { tokens: percent * 2000, window: 200_000, percent }, rateLimits: [], startedAt: 0 };
  return async () => ({ value: usage });
}

const builtInSummary: Message = { role: 'user', text: 'Built-in summary.', toolUses: [] };
const usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };

describe('session.compact hook', () => {
  test('compacts in place when stubbing is enough', async ($, on) => {
    const logs: string[] = [];
    const handedToBuiltIn: number[] = [];
    on('session.usage', answerUsageAt(40));
    on('session.model', async () => ({ value: 'claude-opus-5-5' }));
    on('ui.log', async (_$, event) => {
      logs.push(event.text);
      return { value: undefined };
    });
    on('session.compact', async (_$, event) => {
      handedToBuiltIn.push(event.messages.length);
      return { messages: [builtInSummary] };
    });
    const compacted = await $.session.compact({ trigger: 'manual', messages: createSession(8) });
    expect(handedToBuiltIn).toEqual([]);
    expect(compacted.messages?.[2]?.toolResults?.[0]?.text).toBe(stubText(longOutput, false));
    expect(logs).toEqual([expect.stringMatching(/^quickpaction: ~40% → ~\d+% of context in \d+ms \(stubbed \d+, stripped 0, folded 0 turns\)$/)]);
  });

  test('folds with the session model', async ($, on) => {
    const models: string[] = [];
    on('session.usage', answerUsageAt(95));
    on('session.model', async () => ({ value: 'claude-opus-5-5' }));
    on('model.complete', async (_$, request) => {
      models.push(request.model);
      return { value: { isAnswered: true as const, text: '- history', usage } };
    });
    on('ui.log', async () => ({ value: undefined }));
    const compacted = await $.session.compact({ trigger: 'manual', messages: createReportSession(30) });
    expect(models.length > 0 && models.every((model) => model === 'claude-opus-5-5')).toBe(true);
    expect(compacted.messages?.[0]?.text.startsWith(HISTORY_HEADER)).toBe(true);
  });

  test('hands everything to the built-in summary when folding fails', async ($, on) => {
    const handedToBuiltIn: number[] = [];
    on('session.usage', answerUsageAt(95));
    on('session.model', async () => ({ value: 'claude-opus-5-5' }));
    on('model.complete', async () => ({ value: { isAnswered: false as const, reason: 'aborted' as const, usage } }));
    on('ui.log', async () => ({ value: undefined }));
    on('session.compact', async (_$, event) => {
      handedToBuiltIn.push(event.messages.length);
      return { messages: [builtInSummary] };
    });
    const compacted = await $.session.compact({ trigger: 'manual', messages: createReportSession(30) });
    expect(handedToBuiltIn).toEqual([120]);
    expect(compacted.messages).toEqual([builtInSummary]);
  });
});
