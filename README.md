# quicompaction

Claude Code plugin that compacts a conversation in milliseconds without rewriting it, and falls back to the built-in summary only for what does not fit.

## How it works

1. Every old tool result (outside the newest `preserveRecentMessages` messages) is replaced with a one-line stub: `[quicompaction removed this result (4213 chars); re-run the tool if needed]`. Messages and tool inputs stay verbatim. No model is called.
2. If the stubbed conversation fits in `targetPercent` of the context window, that is the compaction.
3. Otherwise the conversation is split at a user prompt: the newest part that fits in half of `targetPercent` stays verbatim (stubbed), and only the older part goes to Claude Code's built-in summary.
4. If not even the newest messages fit, or the hook fails, the built-in summary handles everything.

The session prints one line, e.g. `quicompaction: stubbed 83 old tool results, ~19% → ~5% of context in 17ms`.

## Measured on a real session

One tortoise session, 192,679 tokens before compaction, forked so the original was untouched. The questions were 40 facts the assistant needs to keep working, generated from the full transcript and answered from each compacted context (correct = 1, partial = 0.5).

| | Time | Tokens after | Score |
| --- | ---: | ---: | ---: |
| Full transcript | | 192,679 | 0.80 |
| quicompaction (stubs) | 17 ms | 47,255 | 0.85–0.90 |
| Built-in summary | 45.6 s | 19,404 | 0.24–0.29 |

## Install

```sh
CLAUDE_CODE_ENABLE_FUNCTION_HOOKS=1 claude --plugin-dir /path/to/quicompaction
```

or install it from this repository:

```sh
claude plugin marketplace add eastriverlee/quickpaction
claude plugin install quicompaction@quicompaction
```

Disable other compaction plugins first. Function hooks are early access, so `CLAUDE_CODE_ENABLE_FUNCTION_HOOKS=1` must be set wherever Claude Code runs.

## Options

| Option | Default |
| --- | ---: |
| `targetPercent` | `30` |
| `preserveRecentMessages` | `6` |

## Development

```sh
CLAUDE_CODE_ENABLE_FUNCTION_HOOKS=1 claude plugin test .
claude plugin validate .
```

`types/claude-code.d.ts` was written by Claude Code 2.1.274; regenerate it with `/plugin-types`.
