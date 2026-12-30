# quickpaction

Compaction for Claude Code that keeps your conversation instead of retelling it.

When the context fills up, Claude Code's built-in compaction has the model summarize everything and continues from that summary. It takes most of a minute, and whatever the summary didn't mention is gone: the exact error message, the file path, the number from an hour ago.

quickpaction condenses the oldest turns first, a little at a time, and stops as soon as the conversation fits.

## How it works

A turn is one of your prompts and everything that follows it, up to your next prompt. The newest two turns are never touched. Each compaction aims for 30% of the context window, or half the current size if that is smaller, and applies three steps to the oldest turns first:

1. Tool results are replaced with a one-line stub. The call itself stays, so the model still knows what it ran and can run it again.

   ```
   [quickpaction removed this result (4213 chars); re-run the tool if needed]
   ```

2. Tool calls are dropped as well. What you and the model said remains.
3. The oldest turns are folded into a short history at the top of the conversation, written by the session's own model. When the history grows past its budget, its oldest sections are folded together the same way.

The first two steps take milliseconds and call no model. Most compactions end there.

Each step gives the same result when applied twice, so the next compaction is the same loop running over the previous one's output. A long session settles into a history at the top, older turns in reduced form below it, and the newest turns word for word.

If folding fails, or the newest turns alone are too large, the built-in compaction takes over.

## Measured

One real session of 192,679 tokens, forked so the original stayed untouched. Forty questions about facts needed to continue the work were written from the full transcript and answered from each compacted version. A correct answer counts 1, a partial one 0.5.

| | Time | Tokens after | Score |
| --- | ---: | ---: | ---: |
| No compaction | | 192,679 | 0.80 |
| quickpaction, default | 17 ms | 48,703 | 0.81 |
| quickpaction, forced to fold | 14.1 s | 1,153 | 0.43 |
| Built-in compaction | 45.6 s | 19,404 | 0.24 to 0.29 |

The default run stopped after stubbing. The forced run used `targetPercent: 1` to make it fold nearly everything. This is a single session, and questions drawn from the transcript reward keeping details, so treat the scores as a direction, not a benchmark.

## Install

```sh
claude plugin marketplace add onethreeeseven/plugins
claude plugin install quickpaction@13e7
```

Function hooks are still early access. Set `CLAUDE_CODE_ENABLE_FUNCTION_HOOKS=1` wherever Claude Code runs, for example in the `env` block of `~/.claude/settings.json`. Turn off any other compaction plugin.

## Options

Change them with `claude plugin configure quickpaction`, or under `pluginConfigs["quickpaction@13e7"].options` in settings.

| Option | Default | |
| --- | ---: | --- |
| `targetPercent` | `30` | Share of the context window to fit in |
| `preserveRecentTurns` | `2` | Newest turns that are never compacted |

## Development

```sh
CLAUDE_CODE_ENABLE_FUNCTION_HOOKS=1 claude plugin test plugins/quickpaction
claude plugin validate plugins/quickpaction
```

`plugins/quickpaction/types/claude-code.d.ts` was written by Claude Code 2.1.274. Regenerate it with `/plugin-types` after upgrading.
