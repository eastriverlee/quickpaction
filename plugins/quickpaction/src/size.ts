import type { Message } from './types.js';

export function messageCharacters(message: Message): number {
  const inputCharacters = message.toolUses.reduce((sum, toolUse) => sum + JSON.stringify(toolUse.input).length, 0);
  const resultCharacters = (message.toolResults ?? []).reduce((sum, result) => sum + result.text.length, 0);
  return message.text.length + inputCharacters + resultCharacters;
}

export function totalCharacters(messages: readonly Message[]): number {
  return messages.reduce((sum, message) => sum + messageCharacters(message), 0);
}
