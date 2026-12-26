# Shared spaces

People who use the same sync server can work in one space together. Everyone gets its decks, notes, PDFs and files.
Everyone learns the cards for themselves.

You need three things:

1. A BrainSpace sync server that everyone can reach.
2. An account on that server for each person.
3. A link to the space, which its owner makes.

The names and addresses on this page are examples. Replace them with your own.

## Running the server

One person does this once. You need a computer that is always on, with Docker, and an address such as
`sync.example.org` that leads to it.

1. Get the server:

   ```
   git clone https://github.com/BrainSpace-app/BrainSpace-Server.git
   cd BrainSpace-Server
   cp .env.example .env
   ```

2. Open the file `.env` and enter the address that everyone will use:

   ```
   PUBLIC_URL=https://sync.example.org
   ```

3. Start it:

   ```
   docker compose up -d
   ```

4. Make the address work with `https://`. Apps refuse a server without it. With the web server Caddy on the same
   computer, this is all its `Caddyfile` needs:

   ```
   sync.example.org {
       reverse_proxy localhost:8080 {
           flush_interval -1
       }
   }
   ```

   Then add this line to `.env`, and run `docker compose up -d` again:

   ```
   TRUSTED_PROXY=172.16.0.0/12
   ```

5. Add an account for each person. The command asks for a password with at least 10 characters:

   ```
   docker compose exec server brainspace-sync user add ada ada@example.org
   ```

6. Give each person the address, their user name and their password.

To check it, open `https://sync.example.org` in a browser. People can also create accounts themselves, if you allow it.
This, backups and updates are described in the server's guide:
https://github.com/BrainSpace-app/BrainSpace-Server/blob/main/docs/self-hosting.md

An older server has to be updated first. Shared spaces need its features `shared-spaces` and `share-links`.

## Connecting to the server

Everyone does this once on each computer.

1. Open **Settings › Sync** and go to **Sync server**.
2. **Address:** enter `https://sync.example.org` and click **Check**.
3. Click **Sign in…**. Your browser opens. Enter your user name, for example `ada`, and the password of your account.
4. **Sync password:** choose a new one and repeat it. It is not the password of your account. It encrypts your data, and
   nobody can look it up for you.
5. Click **Start syncing**.
6. Save the **recovery key** that is shown.

On your second computer, enter the same sync password in step 4 and click **Connect and merge**.

Leave **Sync notes and files** on. Shared spaces need it.

You only want to join a space? Then skip this and go to [Joining a space](help:shared-spaces#joining-a-space): it
connects you on the way.

## Sharing a space

1. Open the space and click **Share** next to its name. You can also choose **Share space…** in its menu,
   or **Space settings › Sharing**. All three show the same.
2. Click **Share and copy link**.
3. Send the link to the others, for example in a chat.

Whoever has this link can edit for 7 days. To change that, click **Options** before step 2:

- **Role:** `Can edit` or `Can read`.
- **Expires:** `1 day`, `7 days`, `30 days` or `Never`.
- **Works for:** how many people can join with it, for example `5 people`.

For someone who is new to BrainSpace, click **Copy invitation** next to the link. It copies a short message with the
link, the address of the server and the steps to join.

A link looks like `https://sync.example.org/join/1f0c…#Zk3…`. Send all of it: the part after `#` opens the space.
Whoever has the link and an account on the server can join, so send it only to people you trust. **New link** makes
another one. The bin next to a link makes it stop working. **Copy link** and **Copy invitation** are there only on the
device that made the link.

To add someone without a link, enter their user name under **Members**, click **Find**, compare the words and click
**Add**.

## Joining a space

On a Mac, open the link in your browser and click **Open in BrainSpace**. Then go on with step 4. If you are connected to
this server already, you do not sign in again. Everywhere else:

1. Copy the link, or the whole invitation.
2. Open **All spaces** and click **Join a shared space…**. It is also under **New** in the sidebar.
3. The link is there already. If not, paste it under **Link**. Click **Continue**.
4. Check the name and who shares it.
5. **Location:** choose the folder it goes into, or leave **Top level**.
6. Click **Join space**.

When a space is open, you can also press `⌘V` (`Ctrl+V` on Windows and Linux) on its page instead of steps 2 and 3.

The space opens at once. While its decks, notes and files arrive, the line at the top says how far it is. If you already
have a folder with this name, the new space gets another name. You can move and rename the space; the others do not see
that.

**Not connected yet?** If you opened the link in your browser, the window names its server first. Click **Continue** if you
know it. The window then helps you, and goes on with step 4:

1. Click **Sign in…**. Your browser opens. Enter your user name, for example `ada`, and the password of your account.
   Without an account, create one there, or ask whoever sent you the link. Then BrainSpace comes to the front again.
2. Choose a **sync password**, repeat it and click **Connect**. This is not a second sign-in: it encrypts your data and is
   not the password of your account. If you use this account on another device already, enter the sync password from there.
3. Save the **recovery key** and click **I have saved it**.

You do this once. If you close the window after step 1, open the link again: as long as BrainSpace stays open, it goes on
with step 2. For another account, click **Sign in differently**.

From then on all your decks and notes sync with this server, encrypted.

**On another server?** BrainSpace syncs with one server at a time. Click **Switch server** to leave yours and connect to
the one of the space. Your data stays on this device, but what others shared with you on the old server gets nothing new.

## What is shared

| Everyone gets | Only you have |
| --- | --- |
| Decks, cards and their images | Your learning progress and reviews |
| Notes, PDFs with highlights, other files | Bookmarks and suspended cards |
| Folders and spaces inside the space | Daily limits and starred spaces |
| The page with its groups and widgets | Everything marked with a lock |

While a shared space is open, changes of the others appear within a second or two. A space that is not open gets what is
new when you open it, or the next time BrainSpace starts. Your own changes are always sent. This saves data and battery.
With an older sync server, changes take a little longer.

When two people change the same place of a note, you find a second version next to it. What someone deletes goes to the
Trash of the others.

Highlights, regions, pins and comments on a PDF appear for the others while they have it open. When two people write
another text on the same line of one comment, the later one stays.

An exam countdown shows everyone the same date. If you linked it to an exam in your [calendar](help:calendar) that
belongs to this space, that exam moves when someone changes the date. The rest of your calendar stays yours.

The server passes everything on encrypted. Whoever runs it cannot read it.

In the space, the pictures next to its name show the members. A green dot means that someone is there now. Click them to
see everyone. The sidebar and **All spaces** mark shared spaces with an icon of two people.

The mobile app shows the decks of shared spaces, but not their notes and files yet.

## Writing a note together

When someone else opens the same note, you write in it together. You see what they type about a second later, and their
cursor with their name. There is nothing to turn on.

- **Undo** takes back only what you typed.
- With the role `Can read` you can follow, but not type, while someone else has the note open.
- Your own second device shows the changes at the next sync, without a cursor.

What the others see of it is encrypted like everything else.

## Who changed what

In the space, click the clock next to the pictures of the members. **Activity** shows what everyone did, the newest first.
A dot marks what is new since you last looked. In the sidebar and in **All spaces**, the same dot marks a space with
something new.

- **To see one person only:** choose their name in the menu at the top.
- **To open an item:** click its line. What was deleted cannot be opened.
- **To see the changes of one note or deck:** open it and click **Last edited by …** below its name.

Under **Now** you see what the others have open. Their small picture also shows on that item. It goes away about a minute
after they close it.

**What is recorded:** who added, edited, renamed, moved or deleted a note, PDF, file, folder, deck, card or the page, and
when; who joined and who left. Several changes to the same item within half an hour are one line. The last 500 stay.
Someone with the role `Can read` changes nothing for the others, so nothing of it is recorded.

**Who sees it:** all members of the space, also people who join later. Whoever runs the server cannot read it.

**What is never in it:** anything that is only for you, your learning progress and reviews, bookmarks, daily limits, and what
a note or card says. While you study, the others do not see which deck it is.

A name is what the other person's app says. BrainSpace does not prove it, so do not take it as evidence.

## Only for me

You decide for every widget, group, deck, note, file and folder of a shared space whether the others get it. A small lock
marks what is only for you. It syncs to your own devices only.

- **To keep something for yourself:** open its menu and choose **Only for me**. It disappears for the others, unless they
  have a copy.
- **To share it again:** choose **Share with everyone here** in its menu.
- **To take it back:** use **Undo**.
- **Several at once:** in the sidebar, hold `⌘` (`Ctrl` on Windows and Linux) and click each of them. `Shift` and a click
  selects all in between. Then open the menu of one of them and choose **Keep 3 items only for me**, or drag them.

**A group** takes everything in it along. What you add to it or move into it is only for you as well. A widget you move out
is shared, unless it was only for you on its own.

**Decks, notes, files and folders** move into the folder **Only for me** of the space. Their widgets keep their place on your
page. A subdeck goes with the deck above it, so you cannot keep it for yourself on its own. Two small people instead of the
lock mark something in such a group that the others still have.

What you shared before stays in the encrypted history of the space that the others already have on their devices; the app
does not show it there, but someone with technical knowledge could get it out.

With the role `Can read` you can keep decks, notes, files and folders for yourself, but not widgets and groups.

On your disk the folder is called `Private`. Do not rename it in Finder: under another name it is shared.

If you drag something out of **Only for me** into the space, BrainSpace asks first. A space you export or copy with **Save a
copy…** does not contain **Only for me**. To export or copy it as well, use the menu of the folder itself.

## Roles

- **Owner:** made the space shared. Makes links, adds and removes people, and can stop sharing.
- **Can edit:** changes, adds and deletes everything in the space, for everyone.
- **Can read:** gets everything. What they change stays on their device, and the app says so.
  If you let them edit later, the others get those changes too.

To change someone's role as the owner, open **Share** or **Space settings › Sharing** and choose
`Can edit` or `Can read` in the menu next to their name.
Changing it to `Can read` also ends the links with the role `Can edit`.

## Comparing words

When you add someone by name, BrainSpace shows eleven words. The other person sees the same words when the server gave
you the right key. Read them to each other by phone or in person. If they differ, do not add the person.

For members, choose **Compare words…** in the menu next to their name and click **They match**.

BrainSpace may say that it is not certain that you let someone in. That happens when the server lists a member who did
not come through your link, on an older server, or when someone changed their user name. Compare the words with them, or
remove them. Until then they get no new keys.

## Leaving and stopping

- **Leaving:** click **Leave space…** in the **Share** window or in **Space settings › Sharing**. The space stays on
  your device as your own. You get nothing new.
- **Removing someone:** choose **Remove…** next to their name. They keep what they have and get nothing new. All links
  stop working, so make a new one for the others.
- **Stopping:** as the owner, click **Stop sharing…**. Everyone keeps a copy. BrainSpace then deletes the space on the
  server, so it no longer counts for your storage. Your own copy syncs as before.

If you also sync to cloud storage without encryption, what you kept is not sent there until you click **Send without
encryption** in **Settings › Sync**.

To delete a shared space, leave it or stop sharing it first.

When you sign out of the sync server in **Settings › Sync server**, shared spaces become ordinary ones on this device. If you
also sync to cloud storage, that holds for your other devices with the same cloud storage too. You stay a member on the server,
and as the owner you stay the owner. To get a space back, connect the server again, click **All spaces › Join a shared space…**
and **Get back** next to the space. To end the membership too, leave the space first.

A deck you shared with people on its own keeps those people when you move it into a shared space: **Share…** on the deck
still shows them. The space gets the deck once you removed them.

## When something does not work

- **“Sharing needs a sync server that all of you can reach.”** Click **Open sync settings** and set up **Sync server**, not
  only the cloud folder.
- **“You are signed out of the sync server.”** Click **Sign in again…**.
- **“Sync is locked.”** Enter your sync password, not the password of your account, and click **Unlock**.
- **“Your sync server is too old to share spaces.”** Ask whoever runs the server to update it.
- **“Shared spaces need “Sync notes and files”.”** Click **Turn on**.
- **“The deck … is shared on its own.”** Click **Show** and remove its members. Then share the space.
- **“… in here is shared already.”** A shared space cannot be inside another one. Move it out first.
- **The link does not work.** It expired, was used up or revoked, or its end is missing. Someone was removed: that ends
  all links too. Ask for a new link.
- **The server cannot be reached.** Check that the address starts with `https://` and opens in your browser.
- **“Not everything is here yet.”** Click **Try again** once you are online.
- **Notes do not arrive.** Look in **Settings › Sync** for files that are not synced. Files over 50 MB and notes over
  2 MB stay on their device.
- **“The sync server does not list a key for this document that BrainSpace can trust.”** Your changes stay on this
  device. Open BrainSpace on the device you used before, so that it syncs, or ask whoever runs the server whether they
  restored an old backup.
- **“Removing … is not finished.”** Click **Finish now** while you are online. Until then, that person could still read
  new changes.
