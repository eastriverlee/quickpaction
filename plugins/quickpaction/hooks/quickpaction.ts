import type { On, PluginOptions, Register, SessionCompactInput, SessionCompactResult, SessionContextUsage } from 'claude-code';

import { compactConversation, type Budget, type Compaction } from '../src/compact.js';
import { totalCharacters } from '../src/size.js';
import type { Complete, Message } from '../src/types.js';

const DEFAULT_TARGET_PERCENT = 30;
const LIMIT_PERCENT = 60;
const LIMIT_SHARE_OF_CURRENT = 0.75;

function resolveTargetPercent(options: PluginOptions): number {
  const value = options['targetPercent'];
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : DEFAULT_TARGET_PERCENT;
}

function percentPerCharacter(messages: readonly Message[], context: SessionContextUsage, isSubagent: boolean): number {
  const characters = totalCharacters(messages);
  const isMeasured = !isSubagent && context.tokens !== undefined && context.tokens > 0;
  const tokens = isMeasured && context.tokens !== undefined ? context.tokens : characters / 3;
  return characters === 0 ? 0 : (tokens * 100) / context.window / characters;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function replyText(reply: unknown): string {
  if (typeof reply === 'string') return reply;
  if (isRecord(reply) && reply['isAnswered'] === true && typeof reply['text'] === 'string') return reply['text'];
  const reason = isRecord(reply) && typeof reply['reason'] === 'string' ? reply['reason'] : 'unexpected reply';
  throw new Error(`the model did not answer (${reason})`);
}

function outcomeLine(compaction: Compaction, percentBefore: number, percentAfter: number, milliseconds: number): string {
  const steps = `shortened ${compaction.shortened} results, removed ${compaction.removed} calls, folded ${compaction.folded} messages`;
  const duration = milliseconds < 1000 ? `${milliseconds}ms` : `${(milliseconds / 1000).toFixed(1)}s`;
  return `quickpaction: ~${Math.round(percentBefore)}% → ~${Math.round(percentAfter)}% of context in ${duration} (${steps})`;
}

type HookEngine = {
  model: { complete: (request: { model: string; prompt: string; system?: string; maxTokens?: number }) => Promise<unknown> };
  session: { usage: () => Promise<{ context: SessionContextUsage }>; model: () => Promise<string> };
  ui: { log: (text: string) => void };
};

async function compactWithSessionModel($: HookEngine, messages: readonly Message[], budget: Budget, instructions?: string): Promise<Compaction | undefined> {
  const model = await $.session.model();
  const complete: Complete = async (completion) => replyText(await $.model.complete({ model, ...completion }));
  return compactConversation(messages, budget, complete, instructions);
}

async function compactSession(
  $: HookEngine,
  event: SessionCompactInput,
  next: (event: SessionCompactInput) => Promise<SessionCompactResult>,
  configuredPercent: number,
): Promise<SessionCompactResult> {
  const started = Date.now();
  const { context } = await $.session.usage();
  const perCharacter = percentPerCharacter(event.messages, context, event.agentId !== undefined);
  if (perCharacter === 0) return next(event);
  const currentPercent = totalCharacters(event.messages) * perCharacter;
  const targetPercent = Math.min(configuredPercent, currentPercent / 2);
  const limitPercent = Math.max(targetPercent, Math.min(LIMIT_PERCENT, currentPercent * LIMIT_SHARE_OF_CURRENT));
  const budget = { targetCharacters: targetPercent / perCharacter, limitCharacters: limitPercent / perCharacter };
  const outcome = await compactWithSessionModel($, event.messages, budget, event.instructions);
  if (outcome === undefined) {
    $.ui.log('quickpaction: the newest work alone is over the limit; used the built-in summary');
    return next(event);
  }
  const percentOf = (messages: readonly Message[]): number => totalCharacters(messages) * perCharacter;
  $.ui.log(outcomeLine(outcome, percentOf(event.messages), percentOf(outcome.messages), Date.now() - started));
  return { messages: outcome.messages };
}

export const register: Register = (on: On, options: PluginOptions) => {
  const targetPercent = resolveTargetPercent(options);
  on('session.compact', ($, event, next) => compactSession($, event, next, targetPercent));
};
