# Claude Code dynamic workflows

Dynamic workflows are JavaScript scripts that coordinate Claude Code agents through multiple steps. This directory contains `spec-to-pr.js`, which takes a project spec through implementation, review, and draft PR creation, and `issue-to-pr.js`, which does the same for a GitHub issue.

## Run `/spec-to-pr`

1. Write your feature plan in `specs/<name>.md`, following [`specs/TEMPLATE.md`](../../specs/TEMPLATE.md).
2. From the repository root, start the workflow:

   ```sh
   claude --bg "/spec-to-pr specs/<name>.md"
   ```

3. Review the implementation summary, checks, and draft PR before merging.

The workflow uses a Git worktree for implementation, a second agent for checks and review, and an agent to push the branch and open a draft PR. It may make up to two fix rounds if review finds problems.

## Run `/issue-to-pr`

The workflow version of the `issue-to-pr` skill in `.agents/skills/`, for running unattended in Claude Code:

```sh
claude --bg "/issue-to-pr 123"
```

1. A triage agent reads the issue and stops with its open questions if the issue is closed, already has a PR, is
   assigned to someone else, is an epic or is too unclear.
2. An agent implements it on `<type>/<number>-<slug>` from `origin/main` in its own worktree. A larger feature gets a
   spec in `specs/` first.
3. A second agent runs typecheck, lint and tests and reviews the diff against the acceptance criteria, with up to two
   fix rounds. Pass `--no-review` to run only the checks.
4. An agent pushes the branch and opens a draft PR that closes the issue.

The workflow runs without asking anything, so unlike the skill it does not ask before the review or show the spec
before implementing it. Read the spec and the diff in the draft PR before marking it ready.

## Sandbox warning

**Sandbox Claude Code whenever possible.** Workflows run commands and may access files, credentials, and configured tools. This workflow can push branches and create or update pull requests. A Git worktree isolates the code checkout; it does not restrict access to the rest of your system. Review the workflow and limit permissions before running it.
