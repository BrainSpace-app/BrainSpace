# Sync and sharing

Sync keeps your decks, cards, learning progress, review history, folders, spaces, calendar, notes, PDFs with their
highlights and other files the same on all your devices. The mobile app gets the decks, cards, images, progress and
reviews, but not the folders, spaces, notes and files yet. Appearance settings and assistant chats are not synced.
It is off until you set it up in **Settings › Sync**. BrainSpace works as before while a sync target cannot be
reached; changes wait and are sent later.

## Where to sync

- **Sync** (cloud storage): a folder that iCloud Drive, Dropbox, OneDrive, Syncthing or the Nextcloud client keeps in
  sync, a WebDAV server, or a storage a plug-in offers. Choose the same place on every device.
- **Sync server**: a BrainSpace sync server that you or someone you know runs. Enter its address, click **Check**,
  then **Sign in…**: the server's page opens in your browser.

You can use both at once. A device with both passes on what one brings to the other.

With a sync server, changes from your other devices arrive within seconds. While nothing changes, almost nothing is sent.
[Shared spaces](help:shared-spaces) update live while they are open.

The bottom of the sidebar shows the state of the sync. When a sync takes longer, a ring there shows how far it is, and next
to it about how long it still takes. Point at it to see how much is done.

## Notes and files

Notes and files are synced from your notes folder, also when you change, rename or move them in Finder or another
editor. **Settings › Sync › Sync notes and files** turns this off on a device. Folders and spaces are synced either way.

- **iCloud Drive, Dropbox and the like**: when your notes folder is in one, the switch starts off, because that app
  already brings the files to your other computers. Turn it on to have them on devices without that app.
- **The same note changed on two devices**: changes in different places are merged. When both changed the same place,
  the note keeps one version and the other is a note beside it, named "… (conflict 2026-12-21)". The same happens
  with a PDF or another file that changed on two devices.
- **Deleting**: what you delete on one device goes to the Trash on the others. When another device changed, renamed or
  moved it before it knew of the deletion, it comes back. If the notes folder is missing or
  suddenly empty, nothing is deleted anywhere.
- **Links**: a linked folder or file is not synced. When another device has something with the same name, that stays
  there, and the settings list it.
- **Size**: files over 50 MB and notes over 2 MB stay on their device. The settings list them.
- **Storage**: when a file changes, its old version still counts towards your storage on a sync server.

## Signed out of the server

The server can end a device's sign-in: when you sign it out under **Settings › Sync server**, sign out everywhere from
another device, or when the device was away for very long. Settings then says that the device is signed out. Click
**Sign in again…** and sign in with the same account: your data, the sync password and your shared decks stay, and
syncing goes on where it stopped. You do not need to disconnect.

To sign this device out yourself, click **Sign out…** at the top of **Settings › Sync server**. It stops syncing with the
server; your data here and on the server stays.

## The sync password

With a sync password, everything is encrypted on your device before it leaves it. A sync server always encrypts.
When you set the password, BrainSpace shows a **recovery key** once: keep it somewhere safe. With both lost, nobody
can read the synced data, but your devices keep theirs. Each further device asks for the password once.

## Sharing a deck

With a sync server, open a deck's **Share** dialog (the button on its page, its menu in the sidebar, or
**File › Share Current Deck…**). Enter the other person's user name on the server, click **Find**, and choose
**Can read** or **Can edit**. They get the deck with its cards and images, and every change after that. Everyone
keeps their own learning progress.

To share a whole course with its notes and files, share its space instead ([shared spaces](help:shared-spaces)).

To give someone a copy without a server, export it as a file instead ([deck files](help:data#deck-files)).

## Comparing keys

The Share dialog shows the other person's key as eleven words, and the words they see for your key. Read them to
each other by phone or in person: when they match, the server gave you the right person's key.

- BrainSpace remembers the key and warns when the server later gives another one for that person.
- As the owner, click **Verify** next to a member after comparing their words. If the server gives a different key at
  that moment, Verify is refused. A verified member whose key changes later is marked in the list: compare the words
  again before you share more.

## Invitations

With **Invite them first**, the other person gets nothing until they accept. They see the deck under
**Settings › Sync server › Invitations**, with its name, and can **Accept**, **Decline** or **Block** you there.

## Removing someone

**Remove** stops what they receive and gives the deck a new key, so they cannot read what is added later — except an
update another member's device had already written under the old key. On a server that can delete media (a newer
sync server; the app checks for its `media-delete` feature), the deck's images are also re-encrypted with the new key
and the old copies are deleted from the server. On an older server the images stay encrypted with the old key until
they are uploaded again, so keeping the removed person from them relies on the server's membership check
([BrainSpace-Server#61](https://github.com/BrainSpace-app/BrainSpace-Server/issues/61)).
What they already fetched stays with them. A
member can also **Leave** a deck; it then stays on their device as their own copy.

## Updating BrainSpace on several devices

When your devices sync with a newer BrainSpace (on another computer or the mobile app) that changed how data is
stored, an older one stops syncing and says to update. It changes nothing until it is updated, so it cannot damage
what the newer one wrote.

When one device updates to a version that writes a new sync format, stop sync on your older devices first
(**Settings › Sync › Disconnect**), sync once with the updated device, then connect the older ones again — they refuse
the target until they are updated too. An older device that stays connected meanwhile misses the changes the updated
one makes, until a snapshot covers them.

## Who edited a card

In a shared deck, the card view shows who is editing the card right now, who edited it last, and its **History**,
from which you can restore an older version. The name comes from the editing member's app, so it tells you which
app sent a change, but it is not proof of who made it.
