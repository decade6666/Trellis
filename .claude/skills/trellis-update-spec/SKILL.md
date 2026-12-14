---
name: trellis-update-spec
description: "Captures executable contracts and coding conventions into .trellis/spec/ documents. Use when learning something valuable from debugging, implementing, or discussion that should be preserved for future sessions."
---

# Update Spec

Capture something worth keeping into the relevant `.trellis/spec/` document: a
convention, a contract, a gotcha, or a decision that future work depends on.

## Code-spec vs guide

| Type | Location | Purpose |
|---|---|---|
| Code-spec | `.trellis/spec/<package>/<layer>/*.md` | How to implement safely: signatures, contracts, error matrices, cases, tests |
| Guide | `.trellis/spec/guides/*.md` | What to consider before writing: short checklists that point at specs |

Put "how to write the code" in a layer spec; put "what to think about" in a guide.
Guides stay short and link to specs instead of repeating them.

## When to update

After a feature, a bug fix, a design decision, a pattern, or a gotcha — when a
future session would otherwise repeat the same reasoning. Skip one-off details.

Prefer code over prose. If a rule can be enforced by types, a lint rule, or a test,
put it there. Write a spec when the reason is hard to reverse, surprising without
context, and a real trade-off. For a small non-obvious local choice, a `Why:`
comment next to the code is enough.

## What to write

For a contract or cross-layer change, include:

- scope / trigger
- signatures (command, API, DB)
- contracts (request / response / env fields)
- validation and error behavior
- good / base / bad cases
- tests required, with the assertion each proves

For a convention or pattern, state what, why, and a short example.

## Process

1. Decide which spec file owns the lesson; read it first to avoid duplication.
2. Make the smallest edit that captures the lesson, with concrete file paths and
   examples.
3. Update the layer's `index.md` only if the file set or status changed.
4. Confirm the spec is still accurate against the current code.
