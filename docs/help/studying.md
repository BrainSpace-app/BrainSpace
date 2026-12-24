# How studying works

BrainSpace shows you each card at the moment you are about to forget it. Cards you know well come back
rarely, cards you struggle with come back soon. The way it decides follows Anki's scheduler, so if you
know Anki, most of this will feel familiar.

## Studying a deck

Open a deck and click **Study**, or press [[⇧⌘S]]. Studying a deck always includes its subdecks.

1. You see the question. Think of the answer.
2. Click **Show answer**, or press [[Space]] or [[Enter]].
3. Say how well you knew it with one of the four answer buttons, or press [[1]], [[2]], [[3]] or [[4]].
   [[Space]] or [[Enter]] answers **Good**.

Each answer button shows when you would see the card again, for example "10m", "3d" or "2.5mo".

At the top you can **Undo** your last answer ([[Z]] or [[U]]), **Suspend** the current card,
**Bookmark** it ([[M]]), **Edit** it ([[E]]), or **End** the session ([[Esc]]). The bar below the header shows how far you are
through today's cards, and the timer next to the buttons shows how long this session has run.
The sidebar is hidden while you study. Press [[⌘\]] to end the session and show it.


When you save an edited card, it is asked again from the question, with your changes.

![An Algorithms card with its answer revealed. The counts, progress bar and study controls are above the card, and the four ratings and their intervals are below it.](screenshots/study.webp)

By default the question stays on screen above the answer. If you prefer to see only the answer, turn
this off in the [deck options](help:studying#deck-options).

### In which order cards come

- Learning cards that are due right now come first.
- Then reviews and new cards. New cards are spread evenly between the reviews, so you don't get all
  of them at the start or the end.
- Reviews are taken by the day they became due, in random order within a day. New cards come deck by
  deck, in the order you added them.
- When nothing else is left, a learning card due within the next 20 minutes is shown early, so you
  don't have to wait for it.

If the next learning card is further away, you see **Waiting for the next card** with the time left.
Stay on that screen and the card appears by itself when it is due. When everything is done, a summary shows the cards you studied, the time it took, how many you
remembered and how your answers were spread over Again, Hard, Good and Easy.

A new study day starts at 4 in the morning, not at midnight. Cards due "tomorrow" become due then.

## The study counts

While studying, and next to every deck, you see three numbers:

- **New**: cards you have never studied that you can still learn today. This is limited by the
  deck's "New cards per day".
- **Learning**: cards you are learning or relearning right now, that are due within the next 20
  minutes. This includes cards you forgot in a review.
- **Reviews**: cards you have learned that come back today, up to the deck's "Max reviews per day".

**Due** always means all three together: everything left to study today, new cards included, within the daily
limits. It is the number on the **Study** buttons, in the sidebar and in **Due today**.

While you study, the number of the queue the current card comes from is underlined.

### Why the Learning count does not go down

The Learning count counts **cards**, not steps. A card stays in it until it has passed its last
learning step. For example, with the default learning steps of 1 and 10 minutes:

- You answer a new card **Good**. It moves from New to Learning and comes back in 10 minutes.
- Because 10 minutes is within the 20-minute window, it still counts as Learning.
- You answer it **Good** again. Now it has passed all steps, leaves Learning and is scheduled for a
  later day.

So when you answer a learning card and it comes back in another step, the Learning count stays the
same. That is expected. It only drops when a card graduates, or when its next step is more than 20
minutes away.

## How well your cards are known

The progress bar of a deck or a space sorts its cards into four groups:

- **New**: not studied yet.
- **Learning**: in the learning or relearning steps.
- **Familiar**: a review card whose next review is planned less than 21 days after the last one.
- **Well known**: a review card with 21 days or more between the last review and the next one.

The percentage, for example **40% well known**, is the share of well known cards. Suspended cards are left out.
In a new deck it stays at 0% for the first weeks, because a card has to be remembered over longer and longer
breaks before it counts. Until then, watch the familiar part of the bar grow.

## Card types

A card can also be asked as multiple choice, true or false, matching, cloze, ordering, typed answer or
reversed. Then you answer, BrainSpace checks the answer and suggests a rating. See
[Card types](help:card-types).

## Answer buttons

There are four buttons. What they do depends on whether a card is still being learned or is already a
review card.

### While a card is new or learning

A new card goes through the deck's **learning steps** (by default 1 minute, then 10 minutes).

- **Again**: back to the first step. With the default steps, you see it again in 1 minute.
- **Hard**: repeats the current step. On the first step it waits a little longer than Again: halfway
  between the first and second step (about 6 minutes with the defaults).
- **Good**: moves on to the next step. After the last step the card "graduates" and becomes a review
  card, due on a later day.
- **Easy**: graduates the card right away, with a longer first interval than Good.

### While a card is a review

- **Again**: you forgot it. This counts as a lapse. The card goes into the deck's **relearning steps**
  (by default one step of 10 minutes) and then back to the reviews, with a much shorter interval than
  before.
- **Hard**: you remembered with a lot of effort. The card comes back sooner than with Good.
- **Good**: you remembered normally. The interval grows.
- **Easy**: it was very easy. The interval grows more than with Good.

### While a card is relearning

A card you forgot in a review works like a learning card again, but with the relearning steps:
**Again** starts the steps over, **Hard** repeats the current step, **Good** moves on (after the last
step it returns to the reviews), and **Easy** returns it to the reviews right away.

Intervals of a few days or more are varied a little at random, so cards you learned together don't
all come back on the same day.

## Deck options

Open a deck's options with **Options…** in the deck's **⋯** menu. Each deck has its own options. They apply to the cards in that
deck. A subdeck's cards follow the subdeck's own options.

- **Name** and **Inside**: the deck's name, and which deck it sits in ("Top level" for none).
- **New cards per day**: how many new cards you can start each day. Default 20. Use 0 to pause new
  cards.
- **Max reviews per day**: the most reviews you get each day. Default 200. New cards you study count
  against this limit too, so when reviews use it up, no more new cards are shown that day.
- **Learning steps (min)**: the waits, in minutes, between the first answers to a new card. Write
  them separated by spaces, for example `1 10`. Each **Good** moves the card one step further; after
  the last step it becomes a review card. Steps must be positive numbers. If you leave the field
  empty, a new card becomes a review card after its first answer.
- **Relearning steps (min)**: the same for a card you forgot in a review. Default `10`. With no
  relearning steps, a forgotten card goes straight back to the reviews.
- **Show the question together with the answer**: when on, the question stays above the answer.
  When off, only the answer is shown after you reveal it.
- **A card forgotten 8 times (a "leech")**: what happens to a leech. See
  [Suspend, leeches, forget and undo](help:studying#suspend-leeches-forget-and-undo).
- **Use FSRS (otherwise classic SM-2)**: which scheduling algorithm the deck uses. See
  [FSRS and SM-2](help:studying#fsrs-and-sm-2).
- **Desired retention**: only shown when FSRS is on.

Learning cards have no daily limit. Once you have started a card, you always get to finish its steps.

### Limits of a parent deck and its subdecks

When you study a deck, its subdecks are studied with it. A card is only shown while **its own deck
and every deck above it, up to the one you are studying,** still have room in their daily limits.

Example: "Languages" allows 20 new cards per day. Its subdecks "French" and "Spanish" allow 15 each.

- Studying **Languages**, you get at most 20 new cards in total, and at most 15 of them from French
  and at most 15 from Spanish.
- Studying **French** on its own, you get up to 15 new French cards. The limit of Languages does not
  apply here.
- Cards you studied today count everywhere. If you already did 15 new French cards, studying
  Languages afterwards gives you at most 5 more, all from Spanish.
- Deleting a card you studied today does not give its place back. Your answers stay in the limits, the
  statistics and the streaks. Only imported answers go with their card.

New cards come deck by deck, in the order the decks appear in the sidebar. The same rules apply to
reviews with "Max reviews per day".

### Daily limits of a folder or space

A folder or a [space](help:spaces) can have daily limits of its own, so you need not set them in every deck. Press
**Daily limits** at the top of its page and pick a pace:

| Pace | New cards a day | Reviews a day |
| --- | --- | --- |
| **Gentle** | 5 | 50 |
| **Steady** | 10 | 100 |
| **Focused** | 20 | 200 |
| **Sprint** | 40 | 400 |
| **Only repeat** | 0 | no limit |
| **No limit** | no limit | no limit |

With an exam in the calendar of the space, **On time for the exam** gives you as many new cards a day as it takes to
start them all before it. You can also set your own numbers in **New cards per day** and **Max reviews per day**; a
field left empty means no limit. The time a day is a rough guess: 20 seconds for a new card, 8 for a review, and about
8 reviews a day for each new card a day.

When you study the folder (or a group of a space), the limits count for all its decks together, also those in
subfolders and spaces inside it, in the same way as the limits of a parent deck above:

- A card is only shown while its deck, its folder and every folder around it still have room. Each deck's own
  limits apply as well.
- Cards you studied today count, also from decks you are not studying right now.
- New cards you study also use up the reviews limit.
- A folder inside another one can have its own limits too. They cut its own decks, and the outer ones cut all.
- The limits apply only when you study the folder itself, or a group of a space. Studying one deck on its own, from
  its page, or **Home** follows only each deck's own options, so the folder's limit can be exceeded that way.
- A folder's day starts at 4 am, whatever hour a deck's own day starts at.

The numbers on the folder's page, its Study buttons and in the sidebar are the ones studying the folder gives, with the limits
applied. While the limits hold cards back, the study view says which folder's limits it is.

## FSRS and SM-2

Each deck uses one of two algorithms to decide when a card comes back.

### FSRS (the default)

FSRS is a modern algorithm. From your answers it estimates, for every card, how well you remember it
and how fast you will forget it. It then schedules the card for the day your chance of still
remembering it drops to your **desired retention**.

**Desired retention** is set with the slider in the deck options, from 70% to 99%. Default 90%.

- Higher means you forget fewer cards, but you get more reviews each day.
- Lower means fewer reviews, but you forget more.
- 90% is a good choice for most people. Going above 95% costs a lot of extra reviews.

### SM-2 (classic)

SM-2 is the older algorithm that Anki used for many years. Each card has an "ease". Every interval is
the previous one times this ease, so intervals grow steadily. **Hard** and **Again** lower a card's
ease, **Easy** raises it. A card you graduate with **Good** comes back after 1 day, with **Easy**
after 4 days. Desired retention does not apply to SM-2.

### Which one to pick

- Pick **FSRS** in almost all cases. It usually needs fewer reviews for the same result, and you can
  choose how much you want to remember.
- Pick **SM-2** if you are used to it from Anki and want the same, predictable behaviour.

You can switch at any time. Your cards and their history stay; from the next answer on, the card is
scheduled with the algorithm you chose.

## Fitting FSRS to your answers

By default, FSRS uses parameters fitted to many learners. With **Settings › Scheduling › Fit to my answers**
switched on, BrainSpace learns from your own answers how fast you forget, once you have given a few hundred of
them, and refits now and then. If the default parameters predict your answers as well, it keeps them. Below the
switch you see when it last fitted and to how many answers. **Reset** goes back to the default parameters until
the next fit. A deck with its own FSRS parameters keeps them.

## Bookmarks

A bookmark marks a card you want to come back to: one you keep getting wrong, one to ask about, one with a
mistake, or one that matters for the exam. Bookmarking a card never changes when it is due.

You can bookmark and remove the bookmark:

- while studying, with the **Bookmark** button or [[M]], on the question and on the answer;
- in a card's preview and in its editor, with the bookmark button or [[M]] in the preview;
- in a deck's card list, from the bookmark icon on a row, the right-click menu, or for several selected cards at
  once with **Bookmark** in the bar above the list.

A bookmarked card shows a small bookmark in the study view, the preview and the list. To find your bookmarked cards
again, add **Bookmarked cards** to a [space](help:spaces), or press **Bookmarked** above a card list: it puts
`is:bookmarked` in front of the search, so you can still add words to search only among the bookmarked cards. The
same search works everywhere cards are searched, also for an [AI assistant](help:ai).

Bookmarks belong to you. They are kept in database backups and synced to your other devices, but they are
left out when you share a deck, like your progress. Undo while studying takes back a bookmark, and the
other places show an **Undo** button.

## Suspend, leeches, forget and undo

### Suspending cards

A suspended card no longer comes up for study, but keeps its progress. You can suspend:

- the current card while studying, with the **Suspend** button;
- cards in a deck's card list, from the **Suspend** button, a card's right-click menu or the pause
  icon on its row.

Suspended cards are marked "Suspended" in the card list. To bring them back, select them there and
choose **Unsuspend**.

### Leeches

A card you keep forgetting is called a leech. A card becomes a leech the 8th time you forget it in a
review (answer **Again**), and again at every 4 more lapses after that (the 12th, the 16th time, and so
on). You then see a message, and the card gets the tag "leech".

What else happens is set in the deck options under **A card forgotten 8 times (a "leech")**:

- **gets the tag "leech"** (the default): the card stays in your study.
- **gets the tag "leech" and is suspended**: the card is also taken out of your study until you
  unsuspend it.

A leech is usually a sign that the card is too hard or unclear. Try rewriting it, or splitting it
into smaller cards. You can find all leeches by searching for the tag "leech".

### Forget & relearn

**Forget & relearn** makes all cards of a deck and its subdecks new again, so you learn the deck from
the start. You find it in the deck's menu, in its right-click menu in the sidebar, and as a button on
the deck's dashboard. BrainSpace asks before it does anything.

To start over with only some cards, use **Reset progress** on a single card, or select cards in the
card list and choose **Reset progress** (or **Reset to new** in the right-click menu).

In both cases the review history is kept for the statistics. Answers you gave those cards earlier
today no longer count against today's limits.

### Undo

While studying, **Undo** (or [[Z]] or [[U]]) takes back your most recent answer: the card returns
to the state it had before, and it is shown again. Press it again to go back further, one answer at a
time. If the answer had made the card a leech, the "leech" tag and the suspension are taken back too.

Only answers of the current study session are taken back, not older ones or ones from another device. An
answer stays when its card changed since, for example because it was reset or answered on another device.

Undo while studying also takes back a card you just suspended or bookmarked there.

Other changes show a message with an **Undo** button for a few seconds: suspending, unsuspending,
bookmarking, resetting, moving or deleting cards, Forget & relearn, and deleting a deck. Click it to take the
change back.

## Study reminders

BrainSpace can tell you when cards are waiting. Turn on **Daily reminder** in **Settings › Study
defaults › Reminders** and choose a time. Switching it on shows a first notification right away; on macOS,
that is when the system asks whether BrainSpace may send notifications. Choose **Allow**. From that time on, once a day, a system notification says how
many cards there are to review (learning cards and reviews, not new cards) and in how many decks. Nothing shows
when there are none, even if new cards are left. On macOS, clicking the notification brings BrainSpace to the front.

The reminder comes only while BrainSpace is open. If the app was closed or the computer was asleep at that
time, the reminder comes when BrainSpace opens or wakes later that day.

If no notification appears, click **Send a test notification**. When that does not show either, allow
notifications for BrainSpace in your system settings (on macOS, **System Settings › Notifications**).
