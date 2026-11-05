# Claude Code dynamic workflows

Dynamic workflows are JavaScript scripts that coordinate Claude Code agents through multiple steps. This directory contains `spec-to-pr.js`, which takes a project spec through implementation, review, and draft PR creation.

## Run `/spec-to-pr`

1. Write your feature plan in `specs/<name>.md`, following [`specs/TEMPLATE.md`](../../specs/TEMPLATE.md).
2. From the repository root, start the workflow:

   ```sh
   claude --bg "/spec-to-pr specs/<name>.md"
   ```

3. Review the implementation summary, checks, and draft PR before merging.

The workflow uses a Git worktree for implementation, a second agent for checks and review, and an agent to push the branch and open a draft PR. It may make up to two fix rounds if review finds problems.

## Sandbox warning

**Sandbox Claude Code whenever possible.** Workflows run commands and may access files, credentials, and configured tools. This workflow can push branches and create or update pull requests. A Git worktree isolates the code checkout; it does not restrict access to the rest of your system. Review the workflow and limit permissions before running it.
