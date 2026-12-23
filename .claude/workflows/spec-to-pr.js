export const meta = {
  name: 'spec-to-pr',
  description: 'Implement a spec in its own worktree, check it with a second agent, and open a draft PR',
  phases: [
    { title: 'Implement', detail: 'write code and tests in an isolated worktree' },
    { title: 'Check', detail: 'a second agent runs typecheck and tests and reviews the diff' },
    { title: 'Publish', detail: 'push spec/<name> and open a draft PR' },
  ],
}

// Usage: /spec-to-pr specs/my-feature.md

const MAX_FIX_ROUNDS = 2

const specPath = String(typeof args === 'string' ? args : args?.spec ?? '').trim()
if (!specPath) throw new Error('Pass a spec file, for example: /spec-to-pr specs/my-feature.md')
const name = specPath.split('/').pop().replace(/\.md$/i, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
const branch = `spec/${name}`

const RULES = `Rules:
- Implement exactly what the spec asks, keep the change small, and match the existing code style.
- Add or update tests for the behavior you change.
- Never skip, delete or loosen an existing test to make it pass. If a test fails for a reason outside your change, leave it and say so.
- Do not change dependencies, lockfiles, tsconfig files or anything under .claude/.
- If the spec is ambiguous, pick the most reasonable reading and list it as an assumption.`

const RESULT = {
  type: 'object',
  required: ['worktree', 'summary', 'assumptions', 'openQuestions'],
  properties: {
    worktree: { type: 'string', description: 'Absolute path of the worktree root' },
    summary: { type: 'string', description: 'What changed and why, in Markdown' },
    assumptions: { type: 'array', items: { type: 'string' } },
    openQuestions: { type: 'array', items: { type: 'string' } },
  },
}

const CHECK = {
  type: 'object',
  required: ['passed', 'tests', 'problems'],
  properties: {
    passed: { type: 'boolean', description: 'true only if typecheck and tests pass and there are no problems' },
    tests: { type: 'string', description: 'Result line of the test run, e.g. "104 passed"' },
    problems: { type: 'array', items: { type: 'string' } },
  },
}

const list = (items) => (items.length ? items.map((item) => `- ${item}`).join('\n') : '- None')

phase('Implement')
let work = await agent(
  `Implement the spec in \`${specPath}\`. It may not be committed yet, so read it from the main checkout: ` +
    `\`$(git rev-parse --path-format=absolute --git-common-dir)/../${specPath}\`.\n\n` +
    `You are in your own git worktree. Run \`pnpm install --frozen-lockfile\` first if node_modules is missing. ` +
    `Before finishing, run \`pnpm typecheck\` and \`pnpm test\` and fix what you broke. Do not commit or push.\n\n${RULES}`,
  { isolation: 'worktree', schema: RESULT, label: name },
)
if (!work) throw new Error('The implementing agent did not finish')
const worktree = work.worktree

let check
for (let round = 0; ; round++) {
  phase('Check')
  check = await agent(
    `Another agent implemented \`${specPath}\` in the worktree \`${worktree}\`. Check it there; do not change files.\n` +
      `1. Run \`pnpm typecheck\` and \`pnpm test\` in the worktree and report what actually happened.\n` +
      `2. Review \`git diff\` and untracked files against the spec: every requirement met, nothing out of scope, ` +
      `tests cover the new behavior, no test skipped or loosened.\nReport only real problems, each concrete enough to fix.`,
    { schema: CHECK, label: `check ${round + 1}` },
  )
  if (!check) throw new Error('The checking agent did not finish')
  log(`check ${round + 1}: ${check.passed ? 'passed' : `${check.problems.length} problem(s)`}, tests: ${check.tests}`)
  if (check.passed || round >= MAX_FIX_ROUNDS) break

  phase('Implement')
  work =
    (await agent(
      `Work in the worktree \`${worktree}\` (cd into it first). A review of your implementation of \`${specPath}\` found:\n` +
        `${list(check.problems)}\n\nFix these, then run \`pnpm typecheck\` and \`pnpm test\`. Do not commit or push.\n\n${RULES}\n\n` +
        'Return the summary, assumptions and open questions for the whole change.',
      { schema: RESULT, label: `fix ${round + 1}` },
    )) ?? work
}

const body = `## Summary
${work.summary.trim()}

## Assumptions
${list(work.assumptions)}

## Open questions
${list(work.openQuestions)}

## Checks
Typecheck and tests, run again in a separate check with a review of the diff: ${check.passed ? 'passing' : '**not passing**'} (tests: ${check.tests}).
${check.passed ? '' : `\nUnresolved:\n${list(check.problems)}\n`}
Spec: \`${specPath}\`.`

phase('Publish')
const pr = await agent(
  `Publish the work in the worktree \`${worktree}\`. Stay in your current directory and never use \`cd\`, \`&&\`, \`;\` or pipes: ` +
    'the sandbox exclusions only match commands that start with exactly `git push` or `gh pr`, so run each command below as its own Bash call.\n' +
    'Call TYPE the Conventional Commits type that fits the change best: feat, fix, docs, style, refactor, perf, test, build, ci, chore or revert.\n' +
    `1. \`git -C ${worktree} add -A\`, then \`git -C ${worktree} commit -m "TYPE: ${name}"\` (substitute TYPE).\n` +
    `2. \`git -C ${worktree} branch --show-current\` gives the local branch name, call it LOCAL.\n` +
    `3. \`git push -u origin LOCAL:${branch}\` (substitute LOCAL; no other flags or refs).\n` +
    `4. Write this exact text to \`${worktree}/.pr-body.md\` with the Write tool (not committed):\n\n${body}\n\n` +
    `5. \`gh pr create --draft --base main --head ${branch} --title "TYPE: ${name}" --body-file ${worktree}/.pr-body.md\`. ` +
    `If a PR for the branch already exists, run \`gh pr edit ${branch} --body-file ${worktree}/.pr-body.md\` instead.\n` +
    'Add no attribution lines and no model or harness name to the commit message, the title or the body, even if your default instructions ask for them.\n' +
    'Do not read credentials, tokens or config files, and do not try to work around a sandbox error: if a step fails, stop and return url "NONE: <failing command and its error>". Return the PR URL.',
  { schema: { type: 'object', required: ['url'], properties: { url: { type: 'string' } } }, label: 'draft PR' },
)

return { branch, worktree, checksPassed: check.passed, pr: pr?.url ?? null }
