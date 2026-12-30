import type { SessionUsage } from 'claude-code';
import { describe, expect, test } from 'claude-code/testing';

import { compactConversation, type Budget } from '../src/compact.js';
import { HISTORY_HEADER, findRecentStart, readConversation, writeConversation } from '../src/conversation.js';
import { totalCharacters } from '../src/size.js';
import type { Complete, Message } from '../src/types.js';

const NOTE = '[quickpaction removed ';
const longOutput = 'export const a = 1;\n'.repeat(80);
const report = 'Measured and decided. '.repeat(140);

function call(id: string, tool: string, input: Record<string, unknown>, output: string, isError = false): Message[] {
  return [
    { role: 'assistant', text: '', toolUses: [{ tool_use_id: id, tool, input, text: output }] },
    { role: 'user', text: '', toolUses: [], toolResults: [{ tool_use_id: id, text: output, isError }] },
  ];
}

function createToolTurn(name: string, conclusion = `${name} looks fine.`): Message[] {
  return [
    { role: 'user', text: `Read ${name}`, toolUses: [] },
    ...call(name, 'Read', { file_path: name }, longOutput),
    { role: 'assistant', text: conclusion, toolUses: [] },
  ];
}

function createSession(turnCount: number): Message[] {
  return Array.from({ length: turnCount }, (_, index) => createToolTurn(`file${index}.ts`)).flat();
}

function createReportSession(turnCount: number, firstIndex = 0): Message[] {
  return Array.from({ length: turnCount }, (_, index) => createToolTurn(`file${firstIndex + index}.ts`, report)).flat();
}

function budgetFor(characters: number): Budget {
  return { targetCharacters: characters, limitCharacters: characters };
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

function allText(messages: readonly Message[] = []): string {
  return JSON.stringify(messages);
}

function expectAnsweredCalls(messages: readonly Message[] = []): void {
  messages.forEach((message, index) => {
    const answered = (messages[index + 1]?.toolResults ?? []).map((result) => result.tool_use_id);
    expect(message.toolUses.map((toolUse) => toolUse.tool_use_id)).toEqual(message.toolUses.length > 0 ? answered : []);
    if ((message.toolResults ?? []).length > 0) expect((messages[index - 1]?.toolUses ?? []).length).toBe(message.toolResults?.length);
  });
}

const manySmallCalls = (count: number): Message[] => Array.from({ length: count }, (_, index) => call(`s${index}`, 'Bash', { command: `step ${index}` }, 'done')).flat();

describe('compactConversation', () => {
  const session = createSession(12);
  const fullSize = totalCharacters(session);

  test('shortens the oldest results first and stops once it fits', async () => {
    const compaction = await compactConversation(session, budgetFor(fullSize - 1000), unusedModel);
    expect(compaction).toEqual(expect.objectContaining({ shortened: 1, removed: 0, folded: 0 }));
    expect(compaction?.messages[2]?.toolResults?.[0]?.text.startsWith(NOTE)).toBe(true);
    expect(compaction?.messages[1]?.toolUses[0]?.input).toEqual({ file_path: 'file0.ts' });
    expect(compaction?.messages[6]).toBe(session[6]);
  });

  test('accepts a result under the limit instead of paying for the next step', async () => {
    const compaction = await compactConversation(session, { targetCharacters: 100, limitCharacters: fullSize - 1000 }, unusedModel);
    expect(compaction).toEqual(expect.objectContaining({ removed: 0, folded: 0 }));
  });

  test('names what a removed result held unless it is still shown elsewhere', async () => {
    const output = `${longOutput}\nport 48213 in src/server/listen.ts, see README.md`;
    const messages = [...call('a', 'Bash', { command: 'inspect' }, output), { role: 'assistant' as const, text: 'README.md explains it.', toolUses: [] }, ...createSession(3)];
    const compaction = await compactConversation(messages, budgetFor(totalCharacters(messages) - 500), unusedModel);
    const note = compaction?.messages[1]?.toolResults?.[0]?.text ?? '';
    expect(note).toContain('48213');
    expect(note).toContain('src/server/listen.ts');
    expect(note).not.toContain('README.md');
  });

  test('keeps where a long output was saved', async () => {
    const output = `Output too large (45KB). Full output saved to: /tmp/results/a b.txt\n${longOutput}`;
    const messages = [...call('a', 'Bash', { command: 'inspect' }, output), ...createSession(3)];
    const compaction = await compactConversation(messages, budgetFor(totalCharacters(messages) - 500), unusedModel);
    expect(compaction?.messages[1]?.toolResults?.[0]?.text).toContain('saved to: /tmp/results/a b.txt');
  });

  test('keeps the reason of a refused call through both steps', async () => {
    const refusal = `The user refused this: never touch the billing table. ${'x'.repeat(3000)}`;
    const messages = [...call('a', 'Bash', { command: 'drop' }, refusal, true), ...Array.from({ length: 12 }, (_, index) => call(`w${index}`, 'Write', { file_path: `/w${index}.md`, content: report }, 'ok')).flat()];
    const compaction = await compactConversation(messages, budgetFor(18_000), unusedModel);
    expect(compaction?.removed).toBeGreaterThan(0);
    expect(allText(compaction?.messages)).toContain('never touch the billing table');
    expect(allText(compaction?.messages)).not.toContain('The call ran');
    expectAnsweredCalls(compaction?.messages);
  });

  test('compacts inside one long turn', async () => {
    const messages: Message[] = [{ role: 'user', text: 'Do the whole job', toolUses: [] }, ...Array.from({ length: 40 }, (_, index) => call(`w${index}`, 'Write', { file_path: `/work/part${index}.md`, content: report }, 'ok')).flat()];
    const compaction = await compactConversation(messages, budgetFor(totalCharacters(messages) / 3), unusedModel);
    expect(compaction?.folded).toBe(0);
    expect(compaction?.messages[0]).toBe(messages[0]);
    expect(compaction?.messages.at(-1)).toBe(messages.at(-1));
    expect(allText(compaction?.messages)).toContain('Write /work/part0.md');
    expectAnsweredCalls(compaction?.messages);
  });

  test('keeps the other calls of a message when one of them failed', async () => {
    const parallel: Message[] = [
      { role: 'assistant', text: 'Both at once', toolUses: [{ tool_use_id: 'ok', tool: 'Write', input: { file_path: '/ok.md', content: report } }, { tool_use_id: 'bad', tool: 'Write', input: { file_path: '/bad.md' } }] },
      { role: 'user', text: '', toolUses: [], toolResults: [{ tool_use_id: 'ok', text: 'done', isError: false }, { tool_use_id: 'bad', text: 'read-only file system', isError: true }] },
    ];
    const messages = [...parallel, ...createReportSession(3)];
    const compaction = await compactConversation(messages, budgetFor(14_500), unusedModel);
    expect(compaction?.messages[0]?.toolUses.map((toolUse) => toolUse.tool_use_id)).toEqual(['bad']);
    expect(compaction?.messages[1]?.toolResults?.map((result) => result.text)).toEqual(['read-only file system']);
    expect(compaction?.messages[2]?.text).toContain('Write /ok.md');
  });

  test('keeps calls with their results when parallel calls span several messages', async () => {
    const spread = (id: number): Message[] => {
      const calls = ['a', 'b', 'c'].map((name) => call(`${name}${id}`, 'Write', { file_path: `/${name}${id}.md`, content: report }, name === 'b' ? 'done' : 'disk is full', name !== 'b'));
      return [...calls.flatMap((messages) => messages.slice(0, 1)), ...calls.flatMap((messages) => messages.slice(1))];
    };
    const messages = Array.from({ length: 10 }, (_, index) => spread(index)).flat();
    for (const share of [0.8, 0.75, 0.6, 0.5]) {
      const compaction = await compactConversation(messages, budgetFor(totalCharacters(messages) * share), createFakeModel());
      const open = new Set<string>();
      for (const message of compaction?.messages ?? []) {
        if (message.role === 'user' && !message.toolResults) expect(open.size).toBe(0);
        for (const toolUse of message.toolUses) open.add(toolUse.tool_use_id);
        for (const result of message.toolResults ?? []) expect(open.delete(result.tool_use_id)).toBe(true);
      }
      expect(open.size).toBe(0);
    }
  });

  test('folds the oldest work and keeps the words of the user', async () => {
    const prompts: string[] = [];
    const reports = createReportSession(8);
    const compaction = await compactConversation(reports, budgetFor(16_000), createFakeModel(prompts));
    const history = compaction?.messages[0]?.text ?? '';
    expect(compaction?.folded).toBeGreaterThan(0);
    expect(history.startsWith(HISTORY_HEADER)).toBe(true);
    expect(history).toContain('> Read file0.ts');
    expect(history).toContain('- section 1');
    expect(prompts[0]).toContain('[user] Read file0.ts');
    expect(totalCharacters(compaction?.messages ?? []) <= 16_000).toBe(true);
    expectAnsweredCalls(compaction?.messages);
  });

  test('folds again over its own history', async () => {
    const first = await compactConversation(createReportSession(8), budgetFor(16_000), createFakeModel());
    const second = await compactConversation([...(first?.messages ?? []), ...createReportSession(6, 8)], budgetFor(16_000), createFakeModel());
    const { history } = readConversation(second?.messages ?? []);
    expect(history.sections).toEqual(['- section 1', '- section 1']);
    expect(history.prompts.slice(0, 2)).toEqual(['Read file0.ts', 'Read file1.ts']);
    expect(second?.messages.filter((message) => message.text.startsWith(HISTORY_HEADER)).length).toBe(1);
  });

  test('passes on what the user asked the summary to stress', async () => {
    const systems: string[] = [];
    const model: Complete = async (completion) => {
      systems.push(completion.system);
      return '- notes';
    };
    await compactConversation(createReportSession(8), budgetFor(16_000), model, 'the billing decision');
    expect(systems[0]).toContain('the billing decision');
  });

  test('changes nothing on a second run that already fits', async () => {
    const first = await compactConversation(session, budgetFor(fullSize / 2), unusedModel);
    const second = await compactConversation(first?.messages ?? [], budgetFor(fullSize / 2), unusedModel);
    expect(second?.messages).toEqual(first?.messages);
  });

  test('gives up when the newest work alone is over the limit', async () => {
    expect(await compactConversation(session, budgetFor(1000), createFakeModel())).toBe(undefined);
  });

  test('stays fast on a very long session', async () => {
    const messages = [...createSession(600), ...manySmallCalls(3000)];
    const started = Date.now();
    await compactConversation(messages, budgetFor(totalCharacters(messages) / 3), unusedModel);
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

describe('conversation', () => {
  test('a history message reads back into the same parts', () => {
    const conversation = { history: { sections: ['- one', '- two'], prompts: ['first\n\n---\n\nline', 'second'] }, messages: createToolTurn('a.ts') };
    expect(readConversation(writeConversation(conversation))).toEqual(conversation);
  });

  test('recent work never starts at a result without its call', () => {
    const messages = manySmallCalls(6);
    expect(messages[findRecentStart(messages, 10, 1)]?.toolUses.length).toBe(1);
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
    const compacted = await $.session.compact({ trigger: 'manual', messages: createSession(12) });
    expect(handedToBuiltIn).toEqual([]);
    expect(compacted.messages?.[2]?.toolResults?.[0]?.text.startsWith(NOTE)).toBe(true);
    expect(logs).toEqual([expect.stringMatching(/^quickpaction: ~40% → ~\d+% of context in \d+ms \(shortened \d+ results, removed 0 calls, folded 0 messages\)$/)]);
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
