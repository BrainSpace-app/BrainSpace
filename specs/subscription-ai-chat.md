# BrainSpace study assistant powered by Claude Code

> The study assistant is no longer part of BrainSpace. AI features are now offered by plug-ins (see specs/plugins.md). This spec is kept as history.

## Goal

Give users a natural study companion inside BrainSpace: understand a topic, ask follow-up questions, practice recalling it, and turn what they learn into useful flashcards. The experience should feel like part of studying, with the responsiveness of T3 Code but a learning-focused interface and language. Underneath, it runs the user's installed `claude` CLI with its existing subscription login and uses BrainSpace's tools; BrainSpace never handles provider credentials or auth tokens.

## Acceptance criteria

### Use the installed Claude Code

- [ ] Run Claude Code through the Claude Agent SDK (`@anthropic-ai/claude-agent-sdk`), pointed at the user's installed `claude` executable (`pathToClaudeCodeExecutable`). Settings detects `claude` on `PATH`, shows its version, and allows a path override. When it is missing, show how to install it. Never install or update it automatically.
- [ ] BrainSpace has no sign-in flow and stores no credentials. Claude Code uses its own existing login. When it reports that the user is not signed in, show a message telling them to run `claude` in a terminal once and sign in, then retry.
- [ ] BrainSpace never reads, copies, stores, logs, or passes any credential, API key, or auth token, and never reads Claude Code's config or credential files.
- [ ] Remove `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` from the environment passed to Claude Code, so a key set in the user's shell cannot silently switch billing from the subscription to the API.
- [ ] Settings explains that messages and the deck/card content Claude reads are sent to Anthropic and that the user's subscription limits apply.

### A study companion, not a developer console

- [ ] Add an Assistant entry to the app navigation with a conversation list. Users can start, rename, reopen, and delete conversations. Use learning-focused labels throughout; no terminal, workspace, agent, SDK, MCP, raw JSON, or permission-mode terminology in normal study flows. Technical installation details belong in Settings and troubleshooting.
- [ ] The empty state invites a learning goal with actions such as "Explain a topic", "Practice with me", and "Make flashcards". These are lightweight entry points into one conversation, not separate configuration-heavy modes. A user can move naturally from explanation to practice to saving cards.
- [ ] Multiline composer: Enter sends, Shift+Enter adds a line, Escape or a Stop button interrupts the running turn. Sending is disabled while a turn runs.
- [ ] Stream text token by token as it arrives (partial messages enabled). Render Markdown and code blocks safely (sanitized, no scripts, external links open in the system browser). Auto-scroll while streaming unless the user has scrolled up.
- [ ] Keep tool plumbing out of the main conversation. Show quiet, readable progress such as "Looking through Biology" or "Adding your flashcards", then a compact result such as "Added 10 cards to Biology" with Open deck and Undo where supported. Do not show raw tool names, arguments, JSON, or a running execution log. Optional details show a readable account of the affected learning material.
- [ ] Use Claude Code's default model initially. Put model selection in a secondary conversation menu, using models the SDK reports, and persist the choice per conversation. Choosing a model is never a prerequisite for asking a question.
- [ ] Persist conversations, messages, tool rows, and the Claude Code session id in SQLite. Follow-ups resume the same session. Conversations survive navigation and app restart. If a session cannot resume, say so and offer a new conversation without losing the saved transcript.
- [ ] General topic questions work without any deck. Add "Ask AI" to the deck dashboard and card actions; it opens chat with that deck or card shown as an attachment chip the user can remove, and tells Claude its id.
- [ ] Starter prompts ("Explain this topic", "Create flashcards from my notes", "Help me understand this card") fill the composer without sending.

### Explain, practice, and remember

- [ ] Explanations start with a clear, manageable answer and expand when asked. Prefer concrete examples, comparisons, and step-by-step reasoning appropriate to the user's question. The assistant can simplify an explanation or go deeper without losing the topic.
- [ ] With an attached card or deck, ground answers in retrieved learning material and link referenced cards/decks through readable titles. Distinguish what the user's cards say from additional explanation; do not fabricate sources or pretend an answer was found in a deck when it was not.
- [ ] "Practice with me" asks one question at a time, waits for the learner's answer, and gives specific feedback. Offer a hint before revealing the answer when requested, explain misunderstandings, and adapt the next question to the response. Avoid dumping a whole quiz or giving away every answer immediately.
- [ ] Informal practice never records ratings or changes due dates. Keep scheduled review in the existing Study flow; if a conversation requests a real study rating, use the existing explicit confirmation requirement.
- [ ] Flashcard requests produce focused, self-contained questions and answers, reuse the existing card-format guidance, and avoid redundant cards using the existing duplicate handling. Use the attached deck by default; if the destination is unclear, ask a short question in the conversation before saving.
- [ ] After an explanation or practice exchange, a discreet "Make flashcards" action can populate an editable request about the material just discussed. Never create cards merely because the user asked for an explanation, and do not repeatedly interrupt the conversation with suggestions.
- [ ] Saving cards is a natural continuation of the conversation: an explicit creation request runs without an extra approval dialog, followed by a readable count and destination. Users can open the saved cards in BrainSpace to inspect or edit them.
- [ ] Existing-card changes show a learning-focused preview of the affected questions/answers and destination, with action-specific buttons such as "Save changes" / "Keep original" or "Delete cards" / "Cancel". Avoid generic Allow/Deny dialogs and raw tool input.

### Smooth interaction

- [ ] Opening the assistant from a deck or card preserves the learner's place. Returning restores the prior dashboard/card view; navigating away and back restores the conversation, draft text, attached context, and scroll position.
- [ ] A sent message appears immediately with a quiet responding state before the first text arrives. Reuse a ready session where supported rather than restarting the CLI for every streamed event. Do not block rendering on tool completion, history loading, or provider setup checks.
- [ ] Stream updates in small UI batches so typing, scrolling, selecting text, and Stop remain responsive during long answers. Keep stable message layout and respect a user who has scrolled up; offer a "Latest response" affordance rather than forcing them to the bottom.
- [ ] The composer retains unsent text through navigation and recoverable errors. Keep keyboard focus predictable after sending or dismissing a change preview; actions have accessible labels, keyboard support, and readable focus states. Respect reduced-motion preferences.
- [ ] Loading old conversations is bounded/paginated. A long transcript does not require rendering every historical message or repeatedly parsing the full answer on each text delta.

### BrainSpace tools, in process, no token

- [ ] Give Claude BrainSpace's existing tools as an in-process SDK MCP server (`createSdkMcpServer`) running inside the BrainSpace main process. No HTTP server, no port, no bearer token. Build it from the same tool definitions as `src/main/mcp.ts` so card creation, HTML sanitization, duplicate detection, and change notifications are not reimplemented.
- [ ] Claude gets only the BrainSpace tools. Disable all built-in Claude Code tools (Bash, file read/write/edit, web search/fetch, subagents) and all other MCP servers, plugins, hooks, and project or user `CLAUDE.md` settings for these sessions, using the SDK's tool allowlist and setting sources rather than a prompt. Run in a dedicated empty BrainSpace working directory.
- [ ] Read-only tools (list/search decks and cards, get card) and card creation run without asking. Example flow: open Biology, ask a question, then "Create 10 flashcards about what we just discussed", and the cards appear in Biology with a tool row showing the actual created and skipped counts and a link to the deck.
- [ ] Every other write (edit, move, suspend, delete cards or decks, change deck options, record study answers) shows the learning-focused change preview described above. Enforce approval in the SDK's permission callback (`canUseTool`), not in the prompt. Cancellation returns a denial to Claude and the conversation continues naturally.
- [ ] Created and changed cards appear in dashboards and card lists immediately through the existing refresh notifications. When a tool returns an undo token, its result summary shows an Undo button.
- [ ] The existing external MCP server in Settings is unchanged and is not used or enabled by chat.

### Reliability and verification

- [ ] Not signed in, subscription limit reached, offline, missing or unsupported `claude`, and crashes each show a clear message in the conversation and keep the transcript. Never automatically retry a turn that may have already created or changed cards.
- [ ] Stop interrupts the turn and cancels pending approvals. Changes already made stay and remain visible. Late events from a stopped turn are ignored.
- [ ] Leaving the chat view does not lose or duplicate a running turn. App shutdown ends running sessions. On restart, unfinished turns are marked as interrupted.
- [ ] Add Node-compatible tests with a fake SDK query stream covering streaming, session resume, stop, crash, not-signed-in, the stripped environment variables, the tool allowlist, approval allow and deny, card creation through the in-process tools, and undo. Test imports never pull in `electrobun/main`. Existing MCP tests keep passing.
- [ ] Run `pnpm typecheck` and `pnpm test`. Manually verify with a signed-in `claude`: ask a question, resume after restart, ask about a deck, create cards, deny a delete, and stop a turn. Report anything that could not be tested by hand.
- [ ] Manually verify the complete learning journey: open a card that is confusing, ask for a simpler explanation, practice with a hint, ask a follow-up, create cards from the discussion, inspect them, and return to the original card. Verify that practice did not alter review scheduling. Check a long streamed answer and a long saved conversation for responsive typing, scrolling, cancellation, and preserved position; record observed delays and bottlenecks rather than asserting performance from mocked streams.

## Implementation notes (optional)

- Check the current Agent SDK docs (https://code.claude.com/docs/en/agent-sdk) at implementation time for exact option names: `pathToClaudeCodeExecutable`, `includePartialMessages`, `resume`, `interrupt()`, `allowedTools`/`tools`, `settingSources`, `canUseTool`, `createSdkMcpServer`, `tool`, `env`, `cwd`, `model`.
- Confirm the SDK runs under Bun in the main process. If it does not, report this rather than switching to a different integration.
- Extract the tool definitions in `src/main/mcp.ts` into a shared function that registers them on any server, so the external HTTP server and the in-process chat server use the same code. Keep the external server's behavior unchanged.
- Put the chat session logic in `src/main/chat.ts` (session map, event normalization, approvals) so React only sees normalized events: text delta, tool started, tool finished, approval requested, turn done, error.
- Translate internal events into study-focused progress, result summaries, and change previews in the renderer. Follow BrainSpace's existing theme, typography, spacing, and card components rather than introducing a terminal or coding-client visual style. Keep technical diagnostics separate from the learner-facing transcript.
- Give the assistant a concise learning-oriented system instruction covering explanation style, one-question-at-a-time practice, hints, grounding in attached material, and when a user has actually requested card creation. Tool restrictions and write approvals remain enforced in code.
- `src/main/db.ts`: add conversation tables with a migration.
- `src/main/index.ts`, `src/main/handlers.ts`, `src/shared/api.ts`, `src/shared/rpc.ts`, `src/renderer/src/bridge.ts`: typed requests and streamed chat events.
- Leave the existing voice dialog feature untouched.
- README: install and sign in to Claude Code yourself, what is sent to Anthropic, which actions need approval, where transcripts are stored and how to delete them.

## Out of scope

- Codex or any provider other than Claude Code (possible follow-up spec).
- Any sign-in, OAuth, API key, or token handling in BrainSpace, and any API-key billing fallback.
- Shell, file, or web access for Claude.
- A full T3 Code clone: coding projects, terminals, worktrees, diffs, multi-agent work.
- Developer-console UI, exposed execution traces, or technical setup steps inside ordinary learning conversations.
- Importing claude.ai history, cloud sync, sharing.
- Voice chat.
- Changes to scheduling, the card format, or the external MCP server's behavior.

Image and PDF attachments were added to this PR as a scope extension: learners can attach study material to a message. Files are stored with the conversation, sent to Anthropic, and deleted with the conversation; attachment limits and validation are described in the README.
