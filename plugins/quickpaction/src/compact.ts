import { findCleanCuts, findRecentStart, readConversation, writeConversation, type Conversation } from './conversation.js';
import { foldMessages, type FoldBudget } from './fold.js';
import { NameLedger } from './names.js';
import { removeCalls, shortenResults } from './shorten.js';
import { totalCharacters } from './size.js';
import type { Complete, Message } from './types.js';

const RECENT_RESULT_COUNT = 2;

/** Each step works toward the target. The next, more costly step runs only while the conversation is still over the limit. */
export type Budget = {
  targetCharacters: number;
  limitCharacters: number;
};

export type Compaction = {
  messages: Message[];
  shortened: number;
  removed: number;
  folded: number;
};

function foldBudget(budget: Budget): FoldBudget {
  const quarter = Math.floor(budget.targetCharacters / 4);
  return { sectionsCharacters: Math.min(quarter, 32_000), promptsCharacters: Math.min(quarter, 32_000) };
}

function countMessagesToFold(messages: readonly Message[], recentStart: number, roomCharacters: number): number {
  const isCleanCut = findCleanCuts(messages);
  let remaining = totalCharacters(messages);
  for (let count = 1; count < recentStart; count += 1) {
    remaining -= totalCharacters(messages.slice(count - 1, count));
    if (remaining <= roomCharacters && isCleanCut[count]) return count;
  }
  return recentStart;
}

export async function compactConversation(messages: readonly Message[], budget: Budget, complete: Complete, instructions?: string): Promise<Compaction | undefined> {
  const conversation = readConversation(messages);
  const historyCharacters = totalCharacters(messages) - totalCharacters(conversation.messages);
  const work = {
    recentStart: findRecentStart(conversation.messages, budget.targetCharacters / 2, RECENT_RESULT_COUNT),
    targetCharacters: budget.targetCharacters - historyCharacters,
    characters: totalCharacters(conversation.messages),
    names: new NameLedger(messages),
  };
  const recent = conversation.messages.slice(work.recentStart);
  const finish = (result: Conversation, counts: Omit<Compaction, 'messages'>): Compaction => ({ messages: writeConversation(result), ...counts });
  const fits = (result: Message[]): boolean => historyCharacters + totalCharacters(result) <= budget.limitCharacters;

  const results = shortenResults(conversation.messages, work);
  if (fits(results.messages)) return finish({ ...conversation, messages: results.messages }, { shortened: results.removed, removed: 0, folded: 0 });

  const calls = removeCalls(results.messages, { ...work, characters: results.characters });
  const counts = { shortened: results.removed, removed: calls.removed };
  if (fits(calls.messages)) return finish({ ...conversation, messages: calls.messages }, { ...counts, folded: 0 });

  const recentStart = calls.messages.length - recent.length;
  const limits = foldBudget(budget);
  const folded = countMessagesToFold(calls.messages, recentStart, budget.targetCharacters - limits.sectionsCharacters - limits.promptsCharacters);
  const kept = calls.messages.slice(folded);
  if (folded === 0 || totalCharacters(kept) > budget.limitCharacters) return undefined;
  const history = await foldMessages(complete, conversation.history, calls.messages.slice(0, folded), limits, instructions);
  const compaction = finish({ history, messages: kept }, { ...counts, folded });
  return totalCharacters(compaction.messages) <= budget.limitCharacters ? compaction : undefined;
}
