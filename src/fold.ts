import type { Complete, Message, Turn } from './types.js';

const SECTION_MAX_CHARACTERS = 2000;
export const HISTORY_MAX_CHARACTERS = 8000;
const CHUNK_CHARACTERS = 40_000;
const DETAIL_CHARACTERS = 300;

const FOLD_SYSTEM_PROMPT = `You condense the oldest part of a coding assistant's conversation into a short history section that replaces it.

Keep what the assistant needs to keep working: the user's instructions and rules still in force, decisions and their reasons, key results and numbers, file paths and commands, failed attempts and why, open tasks. Drop pleasantries and progress chatter. Write in the conversation's language, as terse bullet points, in chronological order.

Reply with the section only, at most ${SECTION_MAX_CHARACTERS} characters.`;

function clip(text: string): string {
  const oneLine = text.replace(/\s+/g, ' ').trim();
  return oneLine.length <= DETAIL_CHARACTERS ? oneLine : `${oneLine.slice(0, DETAIL_CHARACTERS)}…`;
}

function renderMessage(message: Message): string {
  const lines = message.text.trim() ? [`[${message.role}] ${message.text.trim()}`] : [];
  for (const toolUse of message.toolUses) lines.push(`  ${toolUse.tool} ${clip(JSON.stringify(toolUse.input))}`);
  for (const result of message.toolResults ?? []) lines.push(`  → ${result.isError ? 'error: ' : ''}${clip(result.text)}`);
  return lines.join('\n');
}

export function renderTurn(turn: Turn): string {
  return turn.map(renderMessage).filter(Boolean).join('\n');
}

function chunkTexts(texts: readonly string[]): string[][] {
  const chunks: string[][] = [];
  let current: string[] = [];
  let currentCharacters = 0;
  for (const text of texts) {
    if (current.length > 0 && currentCharacters + text.length > CHUNK_CHARACTERS) {
      chunks.push(current);
      current = [];
      currentCharacters = 0;
    }
    current.push(text);
    currentCharacters += text.length;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

async function foldTexts(complete: Complete, texts: readonly string[]): Promise<string> {
  const section = await complete({
    system: FOLD_SYSTEM_PROMPT,
    prompt: texts.join('\n\n'),
    maxTokens: SECTION_MAX_CHARACTERS,
  });
  return section.trim();
}

export async function foldTurns(complete: Complete, turns: readonly Turn[]): Promise<string[]> {
  return Promise.all(chunkTexts(turns.map(renderTurn)).map((chunk) => foldTexts(complete, chunk)));
}

function sectionsCharacters(sections: readonly string[]): number {
  return sections.reduce((sum, section) => sum + section.length, 0);
}

export async function condenseSections(complete: Complete, sections: readonly string[]): Promise<string[]> {
  let current = [...sections];
  while (current.length > 1 && sectionsCharacters(current) > HISTORY_MAX_CHARACTERS) {
    const oldestHalf = current.slice(0, Math.ceil(current.length / 2));
    current = [await foldTexts(complete, oldestHalf), ...current.slice(oldestHalf.length)];
  }
  return current;
}
