import { conversationCharacters, readConversation, writeConversation, type Conversation } from './conversation.js';
import { condenseSections, foldTurns, HISTORY_MAX_CHARACTERS } from './fold.js';
import { totalCharacters } from './size.js';
import { stripTurn } from './strip.js';
import { stubTurn } from './stub.js';
import type { Complete, Message, Turn } from './types.js';

export type Budget = {
  targetCharacters: number;
  preserveRecentTurns: number;
};

export type Compaction = {
  messages: Message[];
  stubbed: number;
  stripped: number;
  folded: number;
};

type Demotion = (turn: Turn) => Turn;

function countOldTurns(conversation: Conversation, budget: Budget): number {
  return Math.max(0, conversation.turns.length - budget.preserveRecentTurns);
}

function fits(conversation: Conversation, budget: Budget): boolean {
  return conversationCharacters(conversation) <= budget.targetCharacters;
}

function demoteOldestUntilFits(conversation: Conversation, demote: Demotion, budget: Budget): { conversation: Conversation; demoted: number } {
  const turns = [...conversation.turns];
  let demoted = 0;
  for (let index = 0; index < countOldTurns(conversation, budget); index += 1) {
    if (fits({ ...conversation, turns }, budget)) break;
    const turn = turns[index];
    if (!turn) break;
    const lowered = demote(turn);
    if (lowered !== turn) demoted += 1;
    turns[index] = lowered;
  }
  return { conversation: { ...conversation, turns }, demoted };
}

function countTurnsToFold(conversation: Conversation, budget: Budget): number | undefined {
  const limit = countOldTurns(conversation, budget);
  for (let count = 1; count <= limit; count += 1) {
    const rest = conversation.turns.slice(count);
    if (HISTORY_MAX_CHARACTERS + totalCharacters(rest.flat()) <= budget.targetCharacters) return count;
  }
  return undefined;
}

async function foldOldest(complete: Complete, conversation: Conversation, count: number): Promise<Conversation> {
  const sections = [...conversation.sections, ...(await foldTurns(complete, conversation.turns.slice(0, count)))];
  return { sections: await condenseSections(complete, sections), turns: conversation.turns.slice(count) };
}

export async function compactConversation(messages: readonly Message[], budget: Budget, complete: Complete): Promise<Compaction | undefined> {
  const stubbing = demoteOldestUntilFits(readConversation(messages), stubTurn, budget);
  const stripping = demoteOldestUntilFits(stubbing.conversation, stripTurn, budget);
  const counts = { stubbed: stubbing.demoted, stripped: stripping.demoted };
  if (fits(stripping.conversation, budget)) return { messages: writeConversation(stripping.conversation), ...counts, folded: 0 };
  const count = countTurnsToFold(stripping.conversation, budget);
  if (count === undefined) return undefined;
  const folded = await foldOldest(complete, stripping.conversation, count);
  return { messages: writeConversation(folded), ...counts, folded: count };
}
