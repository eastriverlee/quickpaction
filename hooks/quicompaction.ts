import type { On, PluginOptions, Register, SessionCompactInput, SessionCompactResult, SessionContextUsage } from 'claude-code';

import { summaryBoundary } from '../src/boundary.js';
import { totalCharacters } from '../src/size.js';
import { stubOldToolResults } from '../src/stub.js';
import type { Message } from '../src/types.js';

type QuicompactionConfiguration = {
  targetPercent: number;
  preserveRecentMessages: number;
};

export const DEFAULT_CONFIGURATION: QuicompactionConfiguration = {
  targetPercent: 30,
  preserveRecentMessages: 6,
};

function numberOption(options: PluginOptions, key: keyof QuicompactionConfiguration): number {
  const value = options[key];
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : DEFAULT_CONFIGURATION[key];
}

export function resolveConfiguration(options: PluginOptions): QuicompactionConfiguration {
  return {
    targetPercent: numberOption(options, 'targetPercent'),
    preserveRecentMessages: Math.floor(numberOption(options, 'preserveRecentMessages')),
  };
}

function contextPercentPerCharacter(messages: readonly Message[], context: SessionContextUsage): number {
  const characters = totalCharacters(messages);
  const tokens = context.tokens !== undefined && context.tokens > 0 ? context.tokens : characters / 3;
  return characters === 0 ? 0 : (tokens * 100) / context.window / characters;
}

function rounded(percent: number): string {
  return `~${Math.round(percent)}%`;
}

type CompactNext = (event: SessionCompactInput) => Promise<SessionCompactResult>;

type HookEngine = {
  session: { usage: () => Promise<{ context: SessionContextUsage }> };
  ui: { log: (text: string) => void };
};

async function summarizeOldest(
  $: HookEngine,
  event: SessionCompactInput,
  next: CompactNext,
  stubbed: readonly Message[],
  boundary: number,
): Promise<SessionCompactResult> {
  const started = Date.now();
  const summarized = await next({ ...event, messages: event.messages.slice(0, boundary) });
  if (summarized.messages === undefined) return summarized;
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  $.ui.log(`quicompaction: summarized the oldest ${boundary} messages and kept ${stubbed.length - boundary} verbatim in ${seconds}s`);
  return { messages: [...summarized.messages, ...stubbed.slice(boundary)] };
}

export async function compactSession(
  $: HookEngine,
  event: SessionCompactInput,
  next: CompactNext,
  configuration: QuicompactionConfiguration,
): Promise<SessionCompactResult> {
  const started = Date.now();
  const { context } = await $.session.usage();
  const percentPerCharacter = contextPercentPerCharacter(event.messages, context);
  const percentOf = (messages: readonly Message[]): number => totalCharacters(messages) * percentPerCharacter;
  const { messages: stubbed, stubbedCount } = stubOldToolResults(event.messages, configuration.preserveRecentMessages);
  if (percentOf(stubbed) <= configuration.targetPercent) {
    const change = `${rounded(percentOf(event.messages))} → ${rounded(percentOf(stubbed))}`;
    $.ui.log(`quicompaction: stubbed ${stubbedCount} old tool results, ${change} of context in ${Date.now() - started}ms`);
    return { messages: stubbed };
  }
  const boundary = percentPerCharacter === 0 ? undefined : summaryBoundary(stubbed, configuration.targetPercent / 2 / percentPerCharacter);
  if (boundary !== undefined) return summarizeOldest($, event, next, stubbed, boundary);
  $.ui.log('quicompaction: recent messages alone are too large to keep verbatim; used the built-in summary');
  return next(event);
}

export const register: Register = (on: On, options: PluginOptions) => {
  const configuration = resolveConfiguration(options);
  on('session.compact', ($, event, next) => compactSession($, event, next, configuration));
};
