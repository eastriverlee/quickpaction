import type { On, PluginOptions, Register, SessionCompactInput, SessionCompactResult, SessionContextUsage } from 'claude-code';

import { compactConversation, type Budget, type Compaction } from '../src/compact.js';
import { totalCharacters } from '../src/size.js';
import type { Complete, Message } from '../src/types.js';

type QuicompactionConfiguration = {
  targetPercent: number;
  preserveRecentTurns: number;
};

const DEFAULT_CONFIGURATION: QuicompactionConfiguration = {
  targetPercent: 30,
  preserveRecentTurns: 2,
};

function numberOption(options: PluginOptions, key: keyof QuicompactionConfiguration): number {
  const value = options[key];
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : DEFAULT_CONFIGURATION[key];
}

function resolveConfiguration(options: PluginOptions): QuicompactionConfiguration {
  return {
    targetPercent: numberOption(options, 'targetPercent'),
    preserveRecentTurns: Math.floor(numberOption(options, 'preserveRecentTurns')),
  };
}

function percentPerCharacter(messages: readonly Message[], context: SessionContextUsage): number {
  const characters = totalCharacters(messages);
  const tokens = context.tokens !== undefined && context.tokens > 0 ? context.tokens : characters / 3;
  return characters === 0 ? 0 : (tokens * 100) / context.window / characters;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function replyText(reply: unknown): string {
  if (isRecord(reply) && reply['isAnswered'] === true && typeof reply['text'] === 'string') return reply['text'];
  const reason = isRecord(reply) && typeof reply['reason'] === 'string' ? reply['reason'] : 'unexpected reply';
  throw new Error(`the model did not answer (${reason})`);
}

function outcomeLine(compaction: Compaction, percentBefore: number, percentAfter: number, milliseconds: number): string {
  const steps = `stubbed ${compaction.stubbed}, stripped ${compaction.stripped}, folded ${compaction.folded} turns`;
  const duration = milliseconds < 1000 ? `${milliseconds}ms` : `${(milliseconds / 1000).toFixed(1)}s`;
  return `quickpaction: ~${Math.round(percentBefore)}% → ~${Math.round(percentAfter)}% of context in ${duration} (${steps})`;
}

type HookEngine = {
  model: { complete: (request: { model: string; prompt: string; system?: string; maxTokens?: number }) => Promise<unknown> };
  session: { usage: () => Promise<{ context: SessionContextUsage }>; model: () => Promise<string> };
  ui: { log: (text: string) => void };
};

async function compactWithSessionModel($: HookEngine, messages: readonly Message[], budget: Budget): Promise<Compaction | undefined> {
  const model = await $.session.model();
  const complete: Complete = async (completion) => replyText(await $.model.complete({ model, ...completion }));
  return compactConversation(messages, budget, complete);
}

async function compactSession(
  $: HookEngine,
  event: SessionCompactInput,
  next: (event: SessionCompactInput) => Promise<SessionCompactResult>,
  configuration: QuicompactionConfiguration,
): Promise<SessionCompactResult> {
  const started = Date.now();
  const { context } = await $.session.usage();
  const perCharacter = percentPerCharacter(event.messages, context);
  if (perCharacter === 0) return next(event);
  const targetPercent = Math.min(configuration.targetPercent, (totalCharacters(event.messages) * perCharacter) / 2);
  const budget = { targetCharacters: targetPercent / perCharacter, preserveRecentTurns: configuration.preserveRecentTurns };
  const outcome = await compactWithSessionModel($, event.messages, budget);
  if (outcome === undefined) {
    $.ui.log('quickpaction: the newest turns alone exceed the target; used the built-in summary');
    return next(event);
  }
  const percentOf = (messages: readonly Message[]): number => totalCharacters(messages) * perCharacter;
  $.ui.log(outcomeLine(outcome, percentOf(event.messages), percentOf(outcome.messages), Date.now() - started));
  return { messages: outcome.messages };
}

export const register: Register = (on: On, options: PluginOptions) => {
  const configuration = resolveConfiguration(options);
  on('session.compact', ($, event, next) => compactSession($, event, next, configuration));
};
