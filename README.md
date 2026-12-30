# quickpaction

Fast, dense compaction for Claude Code. It keeps your conversation instead of retelling it.

When the context fills up, Claude Code's built-in compaction has the model summarize everything and continues from that summary. It takes most of a minute, and whatever the summary didn't mention is gone: the exact error message, the file path, the number from an hour ago.

quickpaction clears the oldest tool output first, leaves a line naming what was in it, and stops as soon as the conversation fits. Most compactions finish in well under a second without calling a model.

## How it works

Each compaction aims for 30% of the context window, or half the current size if that is smaller. It works from the oldest message, in three steps. The next step runs only while the conversation is still over 60% of the window, or three quarters of its size before.

1. **Results.** An old tool result is replaced with a note. The call stays.

   ```
   [quickpaction removed this result (4213 chars) to free context. The call ran, and your later messages say what you concluded. Names in it: src/server/listen.ts, 48213. Call it again only if its source has changed since or you need an exact value.]
   ```

2. **Calls.** Finished calls go too, with whatever was written into them. One note lists what ran. Failed and refused calls stay, with their reason.
3. **Notes by the model.** The oldest messages are condensed by the session's own model. What you said is kept word for word next to those notes, newest first when room runs out.

**Names** are the paths, identifiers and numbers that would otherwise disappear from the conversation. A name still visible elsewhere is not repeated, and the ones mentioned most often come first.

**Recent work is never touched:** the last two results, and everything after them that fits in half of the target. This holds inside a single long turn, so an agent that works for hours on one prompt is compacted like any other.

If a tool saved its full output to a file, the note keeps the path. Text typed after `/compact` is passed on to step 3. If the newest work alone is too large, or the model does not answer, the built-in summary takes over.

## Results

Real sessions were cut at 41 points, compacted, and compared with the paths, identifiers and numbers the agent went on to use in its next steps. "Kept" is the share of those still in the context.

| | 0.2, 30% | 0.3, 30% to 60% |
| --- | ---: | ---: |
| Fell back to the built-in summary | 22 of 41 | 3 of 41 |
| Finished without a model | 17 of 41 | 38 of 41 |
| Kept, when finished without a model | 0.67 | 0.89 |
| Size left | 22% | 39% |
| Average time, without the model's own | 81 ms | 38 ms |

The two versions stop at different sizes and finished different sessions, so the "kept" scores are not a like-for-like comparison. In a separate simulation of 51 cuts at equal size (30%), an early form of leaving names raised the score from 0.75 to 0.82. All sessions came from one project, and the score favors keeping names, which is what this version does. Treat it as a direction, not a benchmark. The quality of step 3 was not measured.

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

## Development

```sh
CLAUDE_CODE_ENABLE_FUNCTION_HOOKS=1 claude plugin test plugins/quickpaction
claude plugin validate plugins/quickpaction
```

`plugins/quickpaction/types/claude-code.d.ts` was written by Claude Code 2.1.274. Regenerate it with `/plugin-types` after upgrading.
