const NOTE_PREFIX = '[quickpaction removed ';
const ERROR_KEPT_CHARACTERS = 1000;
const SAVED_OUTPUT = /(?:full|whole|complete) output (?:is )?saved (?:to|at):? *([^\n]+)/i;

export type RemovedCalls = {
  labels: readonly string[];
  names: readonly string[];
};

export function isNote(text: string): boolean {
  return text.startsWith(NOTE_PREFIX);
}

function namesSentence(names: readonly string[]): string {
  return names.length === 0 ? '' : ` Names in it: ${names.join(', ')}.`;
}

export function keptPart(text: string, isError: boolean): string {
  return isError ? text.slice(0, ERROR_KEPT_CHARACTERS) : (SAVED_OUTPUT.exec(text)?.[1]?.trim() ?? '');
}

export function resultNote(text: string, isError: boolean, names: readonly string[]): string {
  const kept = keptPart(text, isError);
  if (isError) return `${kept}\n${NOTE_PREFIX}the rest of this error (${text.length} chars) to free context.${namesSentence(names)}]`;
  const advice = kept ? `The full output is saved to: ${kept}` : 'Call it again only if its source has changed since or you need an exact value.';
  return `${NOTE_PREFIX}this result (${text.length} chars) to free context. The call ran, and your later messages say what you concluded.${namesSentence(names)} ${advice}]`;
}

export function callsNote(removed: RemovedCalls): string {
  return `${NOTE_PREFIX}finished calls to free context. They ran: ${removed.labels.join('; ')}.${namesSentence(removed.names)}]`;
}
