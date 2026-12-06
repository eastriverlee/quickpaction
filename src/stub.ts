import type { Message, ToolResult, ToolUse } from './types.js';

export type Stubbed = {
  messages: Message[];
  stubbedCount: number;
};

export function stubText(text: string, isError: boolean): string {
  return `[quicompaction removed this ${isError ? 'error ' : ''}result (${text.length} chars); re-run the tool if needed]`;
}

function shorterStub(text: string, isError: boolean): string | undefined {
  const stub = stubText(text, isError);
  return stub.length < text.length ? stub : undefined;
}

function oldToolUseIDs(messages: readonly Message[], recentStart: number): Set<string> {
  const resultIndex = new Map<string, number>();
  messages.forEach((message, index) => {
    for (const result of message.toolResults ?? []) resultIndex.set(result.tool_use_id, index);
  });
  const isOld = (id: string): boolean => (resultIndex.get(id) ?? recentStart) < recentStart;
  return new Set(messages.slice(0, recentStart).flatMap((message) => message.toolUses.map((toolUse) => toolUse.tool_use_id).filter(isOld)));
}

function stubToolUse(toolUse: ToolUse, oldIDs: ReadonlySet<string>): ToolUse {
  if (!oldIDs.has(toolUse.tool_use_id) || toolUse.text === undefined) return toolUse;
  const text = shorterStub(toolUse.text, toolUse.isError ?? false);
  if (text === undefined) return toolUse;
  const stubbed: ToolUse = { tool_use_id: toolUse.tool_use_id, tool: toolUse.tool, input: toolUse.input, text };
  if (toolUse.isError) stubbed.isError = true;
  return stubbed;
}

function stubToolResult(result: ToolResult, oldIDs: ReadonlySet<string>): ToolResult {
  if (!oldIDs.has(result.tool_use_id)) return result;
  const text = shorterStub(result.text, result.isError);
  return text === undefined ? result : { tool_use_id: result.tool_use_id, text, isError: result.isError };
}

function stubMessage(message: Message, oldIDs: ReadonlySet<string>): Message {
  const toolUses = message.toolUses.map((toolUse) => stubToolUse(toolUse, oldIDs));
  const toolResults = message.toolResults?.map((result) => stubToolResult(result, oldIDs));
  const isUnchanged =
    toolUses.every((toolUse, index) => toolUse === message.toolUses[index]) &&
    (toolResults ?? []).every((result, index) => result === message.toolResults?.[index]);
  if (isUnchanged) return message;
  const stubbed: Message = { role: message.role, text: message.text, toolUses };
  if (toolResults) stubbed.toolResults = toolResults;
  return stubbed;
}

function countStubbedResults(before: readonly Message[], after: readonly Message[]): number {
  return after.reduce(
    (sum, message, index) => sum + (message.toolResults ?? []).filter((result, position) => result !== before[index]?.toolResults?.[position]).length,
    0,
  );
}

export function stubOldToolResults(messages: readonly Message[], preserveRecentMessages: number): Stubbed {
  const oldIDs = oldToolUseIDs(messages, Math.max(0, messages.length - preserveRecentMessages));
  const stubbed = messages.map((message) => stubMessage(message, oldIDs));
  return { messages: stubbed, stubbedCount: countStubbedResults(messages, stubbed) };
}
