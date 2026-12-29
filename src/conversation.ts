import { isNote } from './notes.js';
import { messageCharacters } from './size.js';
import type { Message } from './types.js';

export const HISTORY_HEADER = '[quickpaction history: earlier work, condensed]';
const SECTION_SEPARATOR = '\n\n---\n\n';
const PROMPTS_HEADING = 'What the user said, word for word, oldest first:';
const PROMPT_SEPARATOR = '\n\n';
const INJECTED_TEXT = /<(system-reminder|local-command-[a-z]+|command-[a-z]+)>[\s\S]*?<\/\1>/g;

export type History = {
  sections: readonly string[];
  prompts: readonly string[];
};

export type Conversation = {
  history: History;
  messages: readonly Message[];
};

function isHistory(message: Message | undefined): message is Message {
  return message?.role === 'user' && message.text.startsWith(HISTORY_HEADER);
}

export function userPrompts(messages: readonly Message[]): string[] {
  return messages
    .filter((message) => message.role === 'user' && !isNote(message.text))
    .map((message) => message.text.replace(INJECTED_TEXT, '').trim())
    .filter(Boolean);
}

function quote(prompt: string): string {
  return prompt.split('\n').map((line) => `> ${line}`).join('\n');
}

function unquote(quoted: string): string {
  return quoted.split('\n').map((line) => line.replace(/^> /, '')).join('\n');
}

function readPrompts(section: string): string[] {
  return section.slice(PROMPTS_HEADING.length).split(PROMPT_SEPARATOR).map((prompt) => prompt.trim()).filter(Boolean).map(unquote);
}

function readHistory(message: Message): History {
  const parts = message.text.slice(HISTORY_HEADER.length).split(SECTION_SEPARATOR).map((part) => part.trim()).filter(Boolean);
  return {
    sections: parts.filter((part) => !part.startsWith(PROMPTS_HEADING)),
    prompts: parts.filter((part) => part.startsWith(PROMPTS_HEADING)).flatMap(readPrompts),
  };
}

export function readConversation(messages: readonly Message[]): Conversation {
  const [first, ...rest] = messages;
  return isHistory(first) ? { history: readHistory(first), messages: rest } : { history: { sections: [], prompts: [] }, messages };
}

export function writeConversation({ history, messages }: Conversation): Message[] {
  const prompts = history.prompts.length === 0 ? [] : [[PROMPTS_HEADING, ...history.prompts.map(quote)].join(PROMPT_SEPARATOR)];
  const parts = [...prompts, ...history.sections];
  if (parts.length === 0) return [...messages];
  return [{ role: 'user', text: `${HISTORY_HEADER}\n\n${parts.join(SECTION_SEPARATOR)}`, toolUses: [] }, ...messages];
}

/** Tells for each position whether cutting there leaves every call with its result. Parallel calls may span several messages. */
export function findCleanCuts(messages: readonly Message[]): boolean[] {
  const answered = new Set(messages.flatMap((message) => (message.toolResults ?? []).map((result) => result.tool_use_id)));
  const open = new Set<string>();
  const cuts = [true];
  for (const message of messages) {
    for (const toolUse of message.toolUses) if (answered.has(toolUse.tool_use_id)) open.add(toolUse.tool_use_id);
    for (const result of message.toolResults ?? []) open.delete(result.tool_use_id);
    cuts.push(open.size === 0);
  }
  return cuts;
}

/** The newest results and the newest work that fits in the given room are never touched, even inside one long turn. */
export function findRecentStart(messages: readonly Message[], roomCharacters: number, resultCount: number): number {
  let results = 0;
  let characters = 0;
  let start = messages.length;
  for (const message of messages.toReversed()) {
    characters += messageCharacters(message);
    if (results >= resultCount && characters > roomCharacters) break;
    start -= 1;
    results += message.toolResults?.length ?? 0;
  }
  const isCleanCut = findCleanCuts(messages);
  while (start > 0 && !isCleanCut[start]) start -= 1;
  return start;
}
