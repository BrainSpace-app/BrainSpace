---
name: write-spec
description: Turn a feature idea into specs/<name>.md following specs/TEMPLATE.md, ready for the /spec-to-pr workflow. Use when the user wants to write, draft or plan a spec, or describes a feature to be built later by /spec-to-pr.
argument-hint: "<feature idea>"
---

# Write a spec

A spec is the input of the `/spec-to-pr` workflow (`.claude/workflows/spec-to-pr.js`): an agent implements it in a
worktree, a second one reviews it against the acceptance criteria, and a draft PR is opened. The spec must be clear
enough for that to work without asking anyone.

## 1. Understand the feature

- Read `specs/TEMPLATE.md` and one or two existing specs in `specs/` for tone and detail.
- Find the code the feature touches (views, `src/main/`, `src/shared/`) and the help page in `docs/help/` that
  describes it. Name real files and functions in the implementation notes.
- If the goal, the scope or a key behavior is unclear, ask the user (at most a few questions at once). Do not invent
  product decisions; list open ones in the spec instead.

## 2. Write `specs/<feature-name>.md`

The file name is kebab-case; it becomes the branch `spec/<feature-name>`. Use the template's sections:

- **Goal**: what changes for the user, in one or two sentences.
- **Acceptance criteria**: checkboxes, each a concrete behavior a test or a reviewer can check. Include the edge cases
  (empty deck, many cards, undo, sync, both themes for UI) and "the help page `docs/help/<page>.md` describes it" when
  users see the change.
- **Implementation notes**: files, functions, existing components or patterns to reuse; constraints from `AGENTS.md`
  that matter (shadcn components, CSS modules, tests that run in Node without `electrobun/main`).
- **Out of scope**: what must not change.

Write plain, short sentences, like the existing docs.

## 3. Hand off

When the `issue-to-pr` skill asked for the spec, return to it; it commits the spec and implements it.

Otherwise, commit it (`docs(specs): add the <feature> spec`) only if the user asks. Tell them how to run it:

```sh
claude --bg "/spec-to-pr specs/<feature-name>.md"
```
