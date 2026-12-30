import { totalCharacters } from './size.js';
import type { Message, Turn } from './types.js';

export const HISTORY_HEADER = '[quickpaction history: earlier turns, condensed]';
const SECTION_SEPARATOR = '\n\n---\n\n';

export type Conversation = {
  sections: readonly string[];
  turns: readonly Turn[];
};

function isUserPrompt(message: Message): boolean {
  return message.role === 'user' && message.text.trim().length > 0 && (message.toolResults ?? []).length === 0;
}

function isHistory(message: Message | undefined): message is Message {
  return message?.role === 'user' && message.text.startsWith(HISTORY_HEADER);
}

function splitTurns(messages: readonly Message[]): Turn[] {
  const turns: Message[][] = [];
  for (const message of messages) {
    const current = turns.at(-1);
    if (current && !isUserPrompt(message)) current.push(message);
    else turns.push([message]);
  }
  return turns;
}

function readSections(history: Message): string[] {
  return history.text.slice(HISTORY_HEADER.length).split(SECTION_SEPARATOR).map((section) => section.trim()).filter(Boolean);
}

export function readConversation(messages: readonly Message[]): Conversation {
  const [first, ...rest] = messages;
  if (!isHistory(first)) return { sections: [], turns: splitTurns(messages) };
  return { sections: readSections(first), turns: splitTurns(rest) };
}

export function formatHistory(sections: readonly string[]): string {
  return `${HISTORY_HEADER}\n\n${sections.join(SECTION_SEPARATOR)}`;
}

export function writeConversation(conversation: Conversation): Message[] {
  const turns = conversation.turns.flat();
  if (conversation.sections.length === 0) return turns;
  return [{ role: 'user', text: formatHistory(conversation.sections), toolUses: [] }, ...turns];
}

export function conversationCharacters(conversation: Conversation): number {
  const historyCharacters = conversation.sections.length === 0 ? 0 : formatHistory(conversation.sections).length;
  return historyCharacters + totalCharacters(conversation.turns.flat());
}
