# Card types

Issue #4. The owner's decisions on its open questions:

- **Data model and scheduling:** a card keeps one schedule in the normal Anki/FSRS algorithm. Its other card types are
  *variants* of the same card, stored with it. While studying, BrainSpace picks at random which way the card is shown:
  as the basic card or as one of its variants. There are no groups of separate cards and no sibling burying.
- **AI:** an AI plug-in (the extension points `cards.suggestVariants` and `study.judgeTypedAnswer`, see specs/plugins.md)
  writes variants and can check typed answers; the app itself has no AI provider. The user decides in Settings what is
  used: which types come up while studying, whether any card may be asked as a typed answer, and whether AI checks typed
  answers. These settings show only while an enabled plug-in provides the feature.
- **MCP:** everything that can be done in the app can be done through the MCP server too.

## Goal

A card can be studied as multiple choice, true/false, matching, cloze, ordering, typed answer or reversed, not only front and
back. Variants are written by hand or suggested by an AI plug-in, and also set through MCP. BrainSpace checks the answer
and suggests the rating; for typed answers an AI plug-in can judge what was meant.

## Acceptance criteria

- [ ] A card has optional variants: `choice` (one or several right options), `trueFalse`, `matching` (pairs),
      `cloze` (gaps written as `{{answer}}`), `ordering` (steps in the right order), `typed` (an expected answer) and
      `reversed` (no fields: the back is asked and the front is the answer, studied and rated like the basic card;
      at most one per card, not printed as a quiz).
      They are stored with the card (`cards.variants`, JSON), validated when saved, and survive edits and undo.
- [ ] Existing cards, Anki import, CSV, deck files and printing keep working unchanged; a card without variants is
      studied exactly as before.
- [ ] While studying, the shown type is chosen at random among the basic card and the variants whose type is enabled
      in Settings. The choice is stable while the same card is on screen (it depends on the card and its number of
      reviews), so reloading the session does not switch it.
- [ ] Each type has its own study screen: options to tick, a true/false choice, two columns to connect, gaps to fill,
      steps to put in order, a field to type into. After checking, the right answer and the card's back are shown
      and a rating is suggested (right → Good, partly right → Hard, wrong → Again). The user can pick another rating.
- [ ] Typed answers: an exact or near-exact match (case, spacing, accents, one typo in longer answers) counts as
      right without AI. Otherwise, when enabled and an AI plug-in that judges answers is on, it judges the answer and gives a
      short explanation; without it, the user compares the answers and rates.
- [ ] Settings › Card types: which variant types come up while studying; "Ask for a typed answer on any card"
      (the card's back is the expected answer, so AI should check it); "AI checks typed answers".
- [ ] The card editor and "Add cards" have a Variants section: add, edit and remove each type by hand, and
      "Suggest card types with AI", which proposes variants for the front and back that the user keeps or discards before
      saving.
- [ ] "Add cards" starts simple (deck, front, back) and switches to Advanced for tags and card types; both choices
      are kept. A switch on the right, "Automatically add other card types", lets AI add types to each card added: the card is saved
      at once, the types follow in the background and are saved with it, and can be reviewed and edited afterwards,
      but need not be; while AI works, the card can already be reviewed and changed, and AI's types join it. Types show as tiles with an icon; in the card editor they are folded away until opened.
- [ ] Deck files carry card types (an optional `variants` field, no new format version); CSV exports them as JSON in a
      `types` column when there are some and imports them back; the Anki import turns cloze notes into cards with a
      cloze type.
- [ ] The PDF study sheet prints question and answer by default; "Quiz to tick" prints cards with other types as
      tasks to tick, match, number or fill in, with the answers below or at the end.
- [ ] Multiple choice is written as a list to tick, where several answers can be right; a pasted list fills in
      several options (or steps, or pairs) at once.
- [ ] The study questions and the card types editor load only when first needed.
- [ ] Settings › Card types has a main switch for the whole feature (off: every card is studied as front and back,
      the editors and the PDF quiz hide card types, AI calls for them are refused), "AI makes card types for every card
      you add" (the same switch as in Add cards). The choice of model belongs to the plug-in's own settings.
- [ ] The MCP server's instructions explain the benefits of card types, which type
      suits which knowledge, how to add them through the tools, and the learner's current card type settings.
- [ ] MCP: `add_cards` and `update_card` take `variants`; card listings return them; `study_next` says how the card
      is shown. The card guide explains the types.
- [ ] Tests cover validating variants, choosing the type, checking answers, the near-match of typed answers, the
      parsing of a plug-in's suggestions and judgements, storage and undo, and the MCP tools.

## Implementation notes

- `src/shared/cardTypes.ts`: the types, `parseVariants`, `presentationFor(card, settings)`, `checkAnswer`, no
  Electrobun or DOM.
- `src/main/db.ts`: a `variants` column (added by column check, like the deck file columns), in the snapshot columns.
- AI: the core only validates what a plug-in returns (`parseSuggestions`, `parseJudgement`); the requests, prompts and
  model choice are the plug-in's.
- Variant fields are plain text; the basic card keeps its rich formatting.

## Out of scope

- Variants in the voice dialog mode (it keeps using front and back).
- Rich formatting (formulas, images) inside variant fields.
