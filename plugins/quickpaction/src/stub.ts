import type { Message, ToolResult, ToolUse, Turn } from './types.js';

const STUB_PREFIX = '[quickpaction removed this ';

export function stubText(text: string, isError: boolean): string {
  return `${STUB_PREFIX}${isError ? 'error ' : ''}result (${text.length} chars); re-run the tool if needed]`;
}

function shorterStub(text: string, isError: boolean): string | undefined {
  if (text.startsWith(STUB_PREFIX)) return undefined;
  const stub = stubText(text, isError);
  return stub.length < text.length ? stub : undefined;
}

function stubToolUse(toolUse: ToolUse): ToolUse {
  const text = toolUse.text === undefined ? undefined : shorterStub(toolUse.text, toolUse.isError ?? false);
  if (text === undefined) return toolUse;
  const stubbed: ToolUse = { tool_use_id: toolUse.tool_use_id, tool: toolUse.tool, input: toolUse.input, text };
  if (toolUse.isError) stubbed.isError = true;
  return stubbed;
}

function stubToolResult(result: ToolResult): ToolResult {
  const text = shorterStub(result.text, result.isError);
  return text === undefined ? result : { tool_use_id: result.tool_use_id, text, isError: result.isError };
}

function stubMessage(message: Message): Message {
  const toolUses = message.toolUses.map(stubToolUse);
  const toolResults = message.toolResults?.map(stubToolResult);
  const isUnchanged =
    toolUses.every((toolUse, index) => toolUse === message.toolUses[index]) &&
    (toolResults ?? []).every((result, index) => result === message.toolResults?.[index]);
  if (isUnchanged) return message;
  const stubbed: Message = { role: message.role, text: message.text, toolUses };
  if (toolResults) stubbed.toolResults = toolResults;
  return stubbed;
}

export function stubTurn(turn: Turn): Turn {
  const stubbed = turn.map(stubMessage);
  return stubbed.every((message, index) => message === turn[index]) ? turn : stubbed;
}
