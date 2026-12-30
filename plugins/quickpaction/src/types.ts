export type ToolUse = {
  tool_use_id: string;
  tool: string;
  input: Record<string, unknown>;
  text?: string;
  isError?: true;
};

export type ToolResult = {
  tool_use_id: string;
  text: string;
  isError: boolean;
};

export type Message = {
  role: 'user' | 'assistant';
  text: string;
  toolUses: ToolUse[];
  toolResults?: ToolResult[];
};

export type Turn = readonly Message[];

export type Completion = {
  system: string;
  prompt: string;
  maxTokens: number;
};

export type Complete = (completion: Completion) => Promise<string>;
