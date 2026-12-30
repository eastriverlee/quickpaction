import type { History } from './conversation.js';
import { userPrompts } from './conversation.js';
import type { Complete, Message } from './types.js';

const SECTION_MAX_CHARACTERS = 4000;
const CHUNK_CHARACTERS = 40_000;
const DETAIL_CHARACTERS = 300;
const ERROR_CHARACTERS = 1000;
const PROMPT_MAX_CHARACTERS = 4000;

export type FoldBudget = {
  sectionsCharacters: number;
  promptsCharacters: number;
};

function foldSystemPrompt(instructions: string | undefined): string {
  const request = `You condense the oldest part of an assistant's working conversation into notes that replace it. Another model continues the work from them, so do not answer or continue the conversation.

Write only what is needed to continue without repeating work:
- the goal, and the instructions and corrections still in force
- what is finished and what it produced, so it is not done again
- decisions with their reasons, and approaches that failed with why
- exact file paths, commands, identifiers, numbers and error messages, copied character for character
- open questions and the next step

Leave out pleasantries, progress chatter and anything later notes made obsolete. Never state something the conversation does not show. Write in the conversation's language as terse bullet points in chronological order.

Reply with the notes only, at most ${SECTION_MAX_CHARACTERS} characters.`;
  return instructions?.trim() ? `${request}\n\nThe user asked the notes to stress this: ${instructions.trim()}` : request;
}

function clip(text: string, limit: number): string {
  const oneLine = text.replace(/\s+/g, ' ').trim();
  return oneLine.length <= limit ? oneLine : `${oneLine.slice(0, limit)}…`;
}

function renderMessage(message: Message): string {
  const lines = message.text.trim() ? [`[${message.role}] ${message.text.trim()}`] : [];
  for (const toolUse of message.toolUses) lines.push(`  ${toolUse.tool} ${clip(JSON.stringify(toolUse.input), DETAIL_CHARACTERS)}`);
  for (const result of message.toolResults ?? []) {
    lines.push(result.isError ? `  → error: ${clip(result.text, ERROR_CHARACTERS)}` : `  → ${clip(result.text, DETAIL_CHARACTERS)}`);
  }
  return lines.join('\n');
}

function splitLongText(text: string): string[] {
  const pieces: string[] = [];
  for (let start = 0; start < text.length; start += CHUNK_CHARACTERS) pieces.push(text.slice(start, start + CHUNK_CHARACTERS));
  return pieces;
}

function chunkTexts(texts: readonly string[]): string[][] {
  const chunks: string[][] = [];
  let current: string[] = [];
  let currentCharacters = 0;
  for (const text of texts.flatMap(splitLongText)) {
    if (current.length > 0 && currentCharacters + text.length > CHUNK_CHARACTERS) {
      chunks.push(current);
      current = [];
      currentCharacters = 0;
    }
    current.push(text);
    currentCharacters += text.length;
  }
  return current.length > 0 ? [...chunks, current] : chunks;
}

function sumCharacters(texts: readonly string[]): number {
  return texts.reduce((sum, text) => sum + text.length, 0);
}

async function condenseSections(foldTexts: (texts: readonly string[]) => Promise<string>, sections: readonly string[], limit: number): Promise<string[]> {
  let current = [...sections];
  while (current.length > 1 && sumCharacters(current) > limit) {
    const oldestHalf = current.slice(0, Math.max(2, Math.ceil(current.length / 2)));
    current = [await foldTexts(oldestHalf), ...current.slice(oldestHalf.length)];
  }
  return current;
}

function newestPrompts(prompts: readonly string[], limit: number): string[] {
  const kept: string[] = [];
  let characters = 0;
  for (const prompt of prompts.toReversed()) {
    const shown = prompt.length <= PROMPT_MAX_CHARACTERS ? prompt : `${prompt.slice(0, PROMPT_MAX_CHARACTERS)}…`;
    characters += shown.length;
    if (characters > limit) break;
    kept.unshift(shown);
  }
  return kept;
}

export async function foldMessages(complete: Complete, history: History, messages: readonly Message[], budget: FoldBudget, instructions?: string): Promise<History> {
  const system = foldSystemPrompt(instructions);
  const foldTexts = async (texts: readonly string[]): Promise<string> => {
    const section = (await complete({ system, prompt: texts.join('\n\n'), maxTokens: SECTION_MAX_CHARACTERS })).trim();
    if (section === '') throw new Error('the model returned empty notes');
    return section.replace(/^---$/gm, '***');
  };
  const sections = await Promise.all(chunkTexts(messages.map(renderMessage).filter(Boolean)).map(foldTexts));
  return {
    sections: await condenseSections(foldTexts, [...history.sections, ...sections], budget.sectionsCharacters),
    prompts: newestPrompts([...history.prompts, ...userPrompts(messages)], budget.promptsCharacters),
  };
}
