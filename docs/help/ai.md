# Working with AI

BrainSpace can work with AI in two ways. The MCP server lets an AI assistant such as Claude read and change your
cards. The dialog mode, a plug-in, lets an OpenAI model quiz you by voice. Neither works until you set it up.
Other plug-ins can bring AI features of their own; see [Plug-ins](help:plugins).

## MCP server

MCP (Model Context Protocol) is a standard way for AI assistants to use other apps. With the MCP server on,
you can ask an assistant to make cards from your notes, tidy up a deck, look things up, or quiz you.

### What the assistant can do

| Tool | What it does |
| ---- | ------------ |
| `list_decks` | Lists all decks as a tree, with what is due today and the share of cards that are well known (21 days or more between reviews; suspended cards are left out). |
| `create_deck` | Creates a deck, with a description and icon if wanted. `Semester 1::Math` creates both levels. |
| `get_deck` | Shows a deck's description, icon, background image and study options. |
| `update_deck` | Changes a deck's name, place in the tree, description, icon, background image and study options. |
| `delete_deck` | Deletes a deck with its cards. Can be undone. |
| `list_cards` | Lists all cards of a deck or of all decks, page by page. |
| `search_cards` | Finds cards by text or tag. |
| `add_cards` | Adds cards to a deck, with their [card types](help:card-types), and creates the deck if needed. Duplicates are skipped. |
| `add_image` | Stores an image from a web address, a file on this computer, or base64, to show on cards. |
| `get_card` | Shows one card. |
| `update_card` | Changes a card's front, back, tags, deck or card types. |
| `update_cards` | Changes up to 200 cards in one call. Saves the ones that are fine, lists the others with why. Can be undone. |
| `tag_cards` | Adds or removes tags on many cards, keeping their other tags. Can be undone. |
| `similar_cards` | Finds the cards most like a card or a text, also in other decks. |
| `find_duplicates` | Finds cards that say almost the same. |
| `problem_cards` | Lists the cards you forget most often. |
| `card_history` | Shows a card's answers over time. |
| `suspend_cards` | Suspends cards, or unsuspends them. |
| `bookmark_cards` | Bookmarks cards, or takes the bookmark off. Can be undone. `search_cards` finds them with the term `is:bookmarked`. |
| `move_cards` | Moves cards to another deck. Can be undone. |
| `delete_cards` | Deletes cards. Can be undone. |
| `undo_change` | Undoes deleting a deck or cards, or moving, suspending or bookmarking cards. |
| `undo_space_change` | Undoes a change of a space, for example an added or removed widget. |
| `undo_calendar_change` | Undoes a change of the calendar. |
| `read_note`, `write_note` | Reads a note, or replaces its text. Other files, such as PDFs, are never changed. |
| `create_items` | Creates up to 200 folders and notes in one call. If one of them cannot be made, none is. |
| `get_stats` | Card counts, retention, reviews and streaks of a deck or all decks. |
| `study_next` | The next card to study in a deck, with the intervals of the four answers. |
| `answer_card` | Answers a card while studying: 1 Again, 2 Hard, 3 Good, 4 Easy. |

When an assistant connects, BrainSpace tells it how cards can be designed: headings, highlights, colors,
tables, foldable hints, formulas and code. Cards written by an assistant may only use the formatting the card
editor knows. Anything else is removed.

Changes made by an assistant show up in the BrainSpace window right away, with a note at the bottom that says
what changed and an **Undo** where it can be undone.

When an assistant names a deck, card, image or plug-in widget that does not exist, the tool says so and changes
nothing.

### Turning it on

1. Open **Settings** ([[⌘,]]) and go to **MCP server**.
2. Switch **Server** on. The status next to it should say **Running**.

BrainSpace then shows the **Address**, the **Port** and the **Token**. The address is
`http://127.0.0.1:3917/mcp` unless you change the port. The port can be any number from 1024 to 65535. If
another program already uses the port, the status says so; choose a different one.

The token is like a password. Every request must include it. **Show** reveals it, **Copy** copies it, and
**New token** makes a new one. After a new token, assistants set up with the old one stop working until you
update them.

The server remembers that it is on. It starts again by itself the next time you open BrainSpace.

### Connecting Claude Code

Pick **Claude Code** below the token, then click **Copy** next to the command. Run it once in a terminal. It
looks like this, with your own token:

```
claude mcp add --transport http brainspace http://127.0.0.1:3917/mcp --header "Authorization: Bearer <your token>"
```

### Connecting Claude Desktop

Pick **Claude Desktop** and copy the setup. In Claude Desktop, open **Settings › Developer › Edit Config**,
add it to `claude_desktop_config.json`, and restart Claude. It looks like this:

```
{
  "mcpServers": {
    "brainspace": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "http://127.0.0.1:3917/mcp", "--header", "Authorization: Bearer <your token>"]
    }
  }
}
```

This uses a small helper called `mcp-remote`, which `npx` downloads the first time. For that, Node.js must be
installed on your computer.

### Other assistants

**Cursor & others** shows a setup for assistants that connect by address, for example Cursor in
`~/.cursor/mcp.json`. It contains the address and the token.

### Safety

- The server only listens on this computer (`127.0.0.1`). Other computers on your network cannot reach it.
- It only runs while BrainSpace is open and the switch is on.
- Every request needs the token. The setups you copy contain it, so keep them to yourself.
- An assistant can change and delete cards. Deleting, moving, suspending and bookmarking can be undone, so you can ask it
  to take a change back.

## Dialog mode

In the dialog mode you study by talking. BrainSpace reads each due card aloud as a question, listens to your
answer, and an OpenAI model checks it and tells you what was missing. The card is then scheduled with that
grade, as if you had pressed the button yourself.

The dialog mode is a plug-in. It is not part of BrainSpace itself: until you install it, there is no **Talk**
button, no menu item and no **Dialog mode** in Settings. Install `dialog.bsplugin` (built with `pnpm plugins:build`
into `build/plugins/`) in the plug-in manager. The plug-in works on macOS only for now, because it uses the Mac's
own speech recognition, and it must be built on a Mac with the Xcode command line tools for that.

### Setting it up

Open **Settings** and go to **Dialog mode** (the plug-in's own section).

- **OpenAI API key:** you need your own key. Create one at platform.openai.com under API keys, paste it in
  and click **Save**. Afterwards only its last four characters are shown. **Remove** deletes it.
- **Model:** the default, gpt-5.4-nano, is the fastest and cheapest. gpt-5.4-mini grades more carefully.
  **Other model…** lets you type any other model name.
- **Card images:** whether the cards' images are sent to OpenAI. See below.
- **Language:** the language the questions are asked in. **Language of the card** follows each card. You can
  also pick German, English, French, Spanish, Italian or Dutch.
- **Voice from:** **OpenAI voice** sounds the most natural and speaks any language. **System voice (Siri)**
  uses the voice set in System Settings › Accessibility › Spoken Content, which can be a Siri voice.
  **macOS voices** lets you pick one of the voices installed on your Mac.
- **Voice** and **Speed:** pick a voice and click **Listen** to hear it.

The first time you answer, macOS asks whether "BrainSpace Speech" may use the microphone and speech
recognition. Allow both.

### Using it

Open a deck with due cards and click **Talk**.

- Answer out loud. BrainSpace stops listening when you pause, or click **Done answering** ([[Space]]).
- You can also type your answer and press [[Enter]], or click **I don't know**.
- Say "repeat" to hear the question again, or "stop" to end.
- After the feedback you can change the grade with the four buttons, or [[1]] to [[4]].
- **Pause** and **Continue** stop and resume. **End** ([[Esc]]) goes back to the deck.
- The menu at the top sets the language of this deck. Without it, the deck uses the default
  from Settings.

The model remembers the last few cards of the session, so each question can lead on from the one before.

Images on the front are shown while the question is asked. When the back has an image, you are asked to
describe it. If **Card images** is off, the model cannot see the image, so you grade yourself: say "again",
"hard", "good" or "easy", or click.

### What it costs

OpenAI charges your own account for what you use. With the default model, a card costs a fraction of a
cent. The OpenAI voice costs extra, roughly 1 to 2 cents per minute of speech. The system voice and the macOS
voices are free.

### Privacy

- **To OpenAI:** the text of each card (front and back, without formatting), the question, what you
  answered, and the questions, answers and grades of the last few cards. With the OpenAI voice, also the text
  that is read aloud.
- **Images** are only sent if **Card images** is on: up to four per side, at low detail.
- **Your voice is not sent to OpenAI.** The speech recognition is done by macOS, on your Mac for languages
  that support it. For other languages, macOS may use Apple's servers. BrainSpace only sends the recognized
  text to OpenAI.
- **Your API key** is only used to talk to OpenAI. The BrainSpace window never sees it. It is kept in your system's
  keychain (Keychain on macOS, Credential Manager on Windows, the Secret Service on Linux). If the keychain cannot keep
  it (it is locked, does not answer within a minute, or your system has none), BrainSpace tells you and does not save
  the key anywhere else; enter it again once the keychain works. A key an older version saved in the plug-in's settings folder (readable only by your user account on macOS and Linux) is moved to the keychain by itself; an older BrainSpace version will not find it there. Any program that runs as you
  can still ask the keychain. Remove the key, or uninstall the plug-in with its data, when you stop using it.
