import type { Message, Turn } from './types.js';

function hasTools(message: Message): boolean {
  return message.toolUses.length > 0 || (message.toolResults ?? []).length > 0;
}

export function stripTurn(turn: Turn): Turn {
  if (!turn.some(hasTools)) return turn;
  return turn
    .filter((message) => message.text.trim().length > 0)
    .map((message) => (hasTools(message) ? { role: message.role, text: message.text, toolUses: [] } : message));
}
