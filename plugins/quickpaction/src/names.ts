import type { Message } from './types.js';

const NAMES_MAX_CHARACTERS = 400;
const NAME_MAX_CHARACTERS = 120;
const CANDIDATE = /[A-Za-z0-9_./:-]{5,}/g;
const OUTER_PUNCTUATION = /^[./:-]+|[./:-]+$/g;
const DISTINCTIVE = /[0-9/_.]|[a-z][A-Z]/;

export function distinctiveNames(text: string): Set<string> {
  const names = new Set<string>();
  for (const [candidate] of text.matchAll(CANDIDATE)) {
    const name = candidate.replace(OUTER_PUNCTUATION, '');
    if (name.length >= 5 && name.length <= NAME_MAX_CHARACTERS && DISTINCTIVE.test(name)) names.add(name);
  }
  return names;
}

function messageTexts(message: Message): string[] {
  return [message.text, ...message.toolUses.map((toolUse) => JSON.stringify(toolUse.input)), ...(message.toolResults ?? []).map((result) => result.text)];
}

/** Counts where each path, identifier and number is still visible, so a removal can say which ones it would lose. */
export class NameLedger {
  private readonly mentions = new Map<string, number>();
  private readonly visible = new Map<string, number>();

  constructor(messages: readonly Message[]) {
    for (const text of messages.flatMap(messageTexts)) {
      for (const name of distinctiveNames(text)) {
        this.mentions.set(name, (this.mentions.get(name) ?? 0) + 1);
        this.visible.set(name, (this.visible.get(name) ?? 0) + 1);
      }
    }
  }

  /** Removes the text and returns the names that would vanish with it, most mentioned first. */
  remove(text: string, stillShown = ''): string[] {
    const names = [...distinctiveNames(text)];
    this.count(names, -1);
    this.count(distinctiveNames(stillShown), 1);
    const vanishing = names.filter((name) => (this.visible.get(name) ?? 0) <= 0);
    const kept = this.fit(vanishing.sort((first, second) => (this.mentions.get(second) ?? 0) - (this.mentions.get(first) ?? 0)));
    this.count(kept, 1);
    return kept;
  }

  private fit(names: readonly string[]): string[] {
    let characters = 0;
    return names.filter((name) => {
      if (characters + name.length + 2 > NAMES_MAX_CHARACTERS) return false;
      characters += name.length + 2;
      return true;
    });
  }

  private count(names: Iterable<string>, change: number): void {
    for (const name of names) this.visible.set(name, (this.visible.get(name) ?? 0) + change);
  }
}
