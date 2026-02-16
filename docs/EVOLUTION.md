# EVOLUTION — From Repetition to Tools

## Why Start from MCP Tool Call Repetition?

MCP tool calls are the ideal starting point for automatic recipe generation because they are **already structured**. Every call flowing through the KOTG gateway has:

- A named tool (`params.name`)
- Typed arguments (`params.arguments`)
- A clear request/response boundary

This structure means we don't need natural language parsing, intent classification, or fuzzy matching. We can cluster mechanically and propose recipes deterministically.

Compare this to alternatives:
- **Shell history**: Unstructured, context-dependent, full of pipes and redirects. Parsing `bash` into meaningful units is hard.
- **Editor events**: High frequency, low signal. Keystrokes don't map cleanly to tool-call equivalents.
- **Chat transcripts**: Need an LLM to extract intent. Expensive, non-deterministic, and error-prone.

MCP tool calls give us structured data for free, because the calling agent already did the work of breaking the task into tool invocations.

## How This Can Expand Later

The condensation loop (`analyze → propose → promote`) is designed to work with any structured event source, not just the KOTG audit log. Future extensions could include:

1. **Shell history** — Parse common command patterns (e.g., repeated `curl` calls with similar flags) into tool-call equivalents, then feed them through the same clustering pipeline.

2. **Editor events** — Watch for repetitive file transformations (rename patterns, boilerplate insertion) and propose recipes for them.

3. **Multi-gateway aggregation** — If multiple KOTG instances run (dev, staging, CI), merge their audit logs before analysis to find patterns that span environments.

4. **LLM-assisted propose** — After the mechanical `propose` generates a skeleton, optionally use an LLM to fill in the handler logic based on the fixtures. This remains optional and explicit — never automatic.

The key constraint is that the **promote** step always requires human review. No matter how the input data changes, the human decides what becomes a local recipe.

## What "varianceScore" Means

When the analyzer clusters audit records, each cluster groups calls to the same tool with the same **normalized** argument fingerprint. But the **raw** (un-normalized) arguments may still differ — timestamps stripped, IDs removed, numbers bucketed, etc.

The variance score measures how much the raw arguments differ within a cluster:

```
varianceScore = 1 - (countOfMostCommonRawArgs / totalCount)
```

### Examples

| Scenario | varianceScore | Meaning |
|----------|:------------:|---------|
| 10 calls, all identical args | 0.00 | Perfect repetition — strongest candidate |
| 10 calls, 8 identical + 2 slightly different | 0.20 | Mostly repetitive with minor variation |
| 10 calls, 5 of one pattern + 5 of another | 0.50 | Two distinct usage modes — investigate |
| 10 calls, all unique args | 0.90 | Highly varied — not a good recipe candidate |

### Why It Matters

A low variance score (< 0.25) indicates the tool is being called repetitively with effectively the same inputs. This is the sweet spot for a local recipe:

- The behavior is predictable
- The inputs are well-understood (captured as fixtures)
- A deterministic handler can replace the upstream round-trip

A high variance score suggests the tool's usage is diverse — it handles many different cases, and a single deterministic handler wouldn't cover them all.

## Why We Require Explicit Promote

The `promote` step is intentionally manual and requires the developer to:

1. Edit the generated handler to be deterministic
2. Run `kotg promote <slug>` which validates compilation
3. Restart the gateway

This is a **trust and safety** design choice:

### Trust
- Generated handlers start as pass-through stubs. They do nothing useful until a human edits them.
- The developer must understand what the handler does before it handles real requests.
- Fixtures provide concrete examples to verify against.

### Safety
- A broken recipe handler could silently return wrong data to the calling agent.
- The compilation check (`tsc --noEmit`) catches type errors before enabling.
- The gateway won't route to a recipe until it's explicitly promoted.
- If a promoted recipe causes issues, the developer can disable it in `recipes.generated.yaml` and restart.

### Reversibility
- Setting `enabled: false` in `recipes.generated.yaml` disables a promoted recipe.
- Deleting the handler directory and recipe entry removes it completely.
- The audit log tracks whether a call was routed to a recipe or upstream, so you can always verify what happened.

The principle: **automate discovery, require human judgment for action**. The machine is good at spotting patterns; the human is good at deciding which patterns are worth encoding as permanent local behavior.
