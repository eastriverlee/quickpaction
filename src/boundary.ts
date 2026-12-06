import { messageCharacters } from './size.js';
import type { Message } from './types.js';

function isUserPrompt(message: Message): boolean {
  return message.role === 'user' && message.text.trim().length > 0 && (message.toolResults ?? []).length === 0;
}

export function summaryBoundary(messages: readonly Message[], maxTailCharacters: number): number | undefined {
  let tailCharacters = 0;
  let boundary: number | undefined;
  for (let index = messages.length - 1; index > 0; index -= 1) {
    const message = messages[index];
    if (!message) break;
    tailCharacters += messageCharacters(message);
    if (tailCharacters > maxTailCharacters) break;
    if (isUserPrompt(message)) boundary = index;
  }
  return boundary;
}
