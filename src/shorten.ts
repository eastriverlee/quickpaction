import { findCleanCuts } from './conversation.js';
import type { NameLedger } from './names.js';
import { callsNote, isNote, keptPart, resultNote, type RemovedCalls } from './notes.js';
import { messageCharacters } from './size.js';
import type { Message, ToolResult, ToolUse } from './types.js';

const LABEL_ARGUMENT_CHARACTERS = 120;

export type Shortened = {
  messages: Message[];
  characters: number;
  removed: number;
};

type Work = {
  recentStart: number;
  targetCharacters: number;
  characters: number;
  names: NameLedger;
};

function shortenResult(result: ToolResult, names: NameLedger): ToolResult {
  if (isNote(result.text) || resultNote(result.text, result.isError, []).length >= result.text.length) return result;
  const text = resultNote(result.text, result.isError, names.remove(result.text, keptPart(result.text, result.isError)));
  return { tool_use_id: result.tool_use_id, text, isError: result.isError };
}

function withResultText(toolUse: ToolUse, texts: ReadonlyMap<string, string>): ToolUse {
  const text = texts.get(toolUse.tool_use_id);
  if (text === undefined || toolUse.text === undefined) return toolUse;
  const shown: ToolUse = { tool_use_id: toolUse.tool_use_id, tool: toolUse.tool, input: toolUse.input, text };
  return toolUse.isError ? { ...shown, isError: true } : shown;
}

export function shortenResults(messages: readonly Message[], work: Work): Shortened {
  const shortened = [...messages];
  const texts = new Map<string, string>();
  let characters = work.characters;
  for (let index = 0; index < work.recentStart && characters > work.targetCharacters; index += 1) {
    const message = shortened[index];
    if (!message?.toolResults) continue;
    const toolResults = message.toolResults.map((result) => shortenResult(result, work.names));
    const changed = toolResults.filter((result, position) => result !== message.toolResults?.[position]);
    if (changed.length === 0) continue;
    for (const result of changed) texts.set(result.tool_use_id, result.text);
    const next: Message = { role: message.role, text: message.text, toolUses: message.toolUses, toolResults };
    characters += messageCharacters(next) - messageCharacters(message);
    shortened[index] = next;
  }
  const mirrored = shortened.map((message) =>
    message.toolUses.some((toolUse) => texts.has(toolUse.tool_use_id))
      ? { role: message.role, text: message.text, toolUses: message.toolUses.map((toolUse) => withResultText(toolUse, texts)) }
      : message,
  );
  return { messages: mirrored, characters, removed: texts.size };
}

function callLabel(toolUse: ToolUse): string {
  const argument = Object.values(toolUse.input).find((value): value is string => typeof value === 'string' && value.trim().length > 0);
  if (argument === undefined) return toolUse.tool;
  const oneLine = argument.replace(/\s+/g, ' ').trim();
  return `${toolUse.tool} ${oneLine.length <= LABEL_ARGUMENT_CHARACTERS ? oneLine : `${oneLine.slice(0, LABEL_ARGUMENT_CHARACTERS)}…`}`;
}

function removedCalls(toolUses: readonly ToolUse[], results: ReadonlyMap<string, ToolResult>, names: NameLedger): RemovedCalls {
  const labels = toolUses.map(callLabel);
  const text = toolUses.map((toolUse) => `${JSON.stringify(toolUse.input)}\n${results.get(toolUse.tool_use_id)?.text ?? ''}`).join('\n');
  return { labels, names: names.remove(text, labels.join('\n')) };
}

function withoutToolUses(message: Message, removedIds: ReadonlySet<string>): Message | undefined {
  const toolUses = message.toolUses.filter((toolUse) => !removedIds.has(toolUse.tool_use_id));
  const toolResults = message.toolResults?.filter((result) => !removedIds.has(result.tool_use_id));
  if (toolUses.length === message.toolUses.length && toolResults?.length === message.toolResults?.length) return message;
  if (message.text.trim() === '' && toolUses.length === 0 && (toolResults ?? []).length === 0) return undefined;
  const kept: Message = { role: message.role, text: message.text, toolUses };
  return toolResults && toolResults.length > 0 ? { ...kept, toolResults } : kept;
}

function writeRemoved(messages: readonly Message[], removedAt: ReadonlyMap<number, RemovedCalls>, removedIds: ReadonlySet<string>): Message[] {
  const written: Message[] = [];
  const keptMessages = messages.map((message) => withoutToolUses(message, removedIds));
  const isCleanCut = findCleanCuts(keptMessages.map((message) => message ?? { role: 'user', text: '', toolUses: [] }));
  let pending: RemovedCalls | undefined;
  const flush = (): void => {
    if (pending) written.push({ role: 'user', text: callsNote(pending), toolUses: [] });
    pending = undefined;
  };
  keptMessages.forEach((kept, index) => {
    if (kept && isCleanCut[index]) flush();
    if (kept) written.push(kept);
    const removed = removedAt.get(index);
    if (removed) pending = { labels: [...(pending?.labels ?? []), ...removed.labels], names: [...(pending?.names ?? []), ...removed.names] };
  });
  flush();
  return written;
}

/** Drops finished calls whole. A failed or refused call stays, so its reason is not lost. */
export function removeCalls(messages: readonly Message[], work: Work): Shortened {
  const results = new Map(messages.flatMap((message) => message.toolResults ?? []).map((result) => [result.tool_use_id, result]));
  const removedAt = new Map<number, RemovedCalls>();
  const removedIds = new Set<string>();
  let characters = work.characters;
  for (let index = 0; index < work.recentStart && characters > work.targetCharacters; index += 1) {
    const finished = (messages[index]?.toolUses ?? []).filter((toolUse) => results.get(toolUse.tool_use_id)?.isError === false);
    if (finished.length === 0) continue;
    const removed = removedCalls(finished, results, work.names);
    removedAt.set(index, removed);
    for (const toolUse of finished) {
      removedIds.add(toolUse.tool_use_id);
      characters -= JSON.stringify(toolUse.input).length + (results.get(toolUse.tool_use_id)?.text.length ?? 0);
    }
    characters += [...removed.labels, ...removed.names].join(', ').length;
  }
  return { messages: writeRemoved(messages, removedAt, removedIds), characters, removed: removedIds.size };
}
