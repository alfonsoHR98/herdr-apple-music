# apple-music

A [Herdr](https://herdr.dev) mod for Apple Music (the **Music** app on macOS): a bar with the current
song and its controls, and a search over your library (with a **Downloaded** filter) and over the whole
Apple Music catalog (**Catalog**), so you can find music without leaving Herdr.

![Apple Music for Herdr](preview.png)

macOS only. It talks to the Music app through `osascript`. No accounts, no keys. It only uses the network
when you search **Catalog** (see below). It stores downsized covers (about 5 KB each) in
`~/.config/herdr-app/data/apple-music/art/`.

## Install

Ask your agent: *"Read ~/.config/herdr-app/AGENTS.md, then add this mod:
github.com/alfonsoHR98/herdr-apple-music"*. Or by hand:

```sh
cp -R mods/apple-music ~/.config/herdr-app/mods/
herdr-app check ~/.config/herdr-app/mods/apple-music
```

Merge [keys.json](keys.json) into yours (`alt-shift-m` opens the search) and add the bar as a block in
your layout, for example in the sidebar above its footer:

```json
{ "id": "music", "type": "block", "size": { "px": 0 }, "min": 0, "content": { "mod": "apple-music" } }
```

The block id must be `music`: the mod shrinks it to 0 px while nothing is playing and grows it to 92 px
when something is. Without the block, the search still works.

The first time, macOS asks to let Herdr control **Music**. Accept it (System Settings → Privacy &
Security → Automation).

## Use

- **Bar:** song, artist, progress and the buttons previous · back 10 s · play/pause · forward 10 s ·
  next · search.
- **Search (`alt-shift-m`):** filters your library by title, artist or album (case and accent
  insensitive). Each row has its cover; **Downloaded** shows only songs stored on this Mac (marked ↓);
  **All** adds streaming ones. Switch filters with **Tab** (and **Shift+Tab** to go back). Move with
  **↑ ↓** (also Page Up, Page Down, Home and End) and press **Enter** to play the selected row, or click
  one. Esc closes.
- **Add to a playlist (`ctrl-s`):** on a library song, opens the list of your playlists (type to filter);
  Enter adds it, without duplicating it if it was already there, and notifies you. Backspace on an empty
  field goes back to the search. Only works with songs in your library.
- **Catalog:** searches all of Apple Music (the public iTunes search API). Rows come with their cover.
  **Enter** (or a click) plays the 30 s preview of the selected row without leaving Herdr (again, or
  closing the dialog, stops it). **ctrl-o** opens the song in the Music app, where you play or add it.
  The store country comes from your Mac's region.

## What it touches

**Network:** only with **Catalog**, and only to `itunes.apple.com` (the search), `is*-ssl.mzstatic.com`
(covers) and `audio-ssl.itunes.apple.com` (the preview). What you type in the search is sent, nothing
else. It runs `curl` and `afplay` (ships with macOS) — the preview runs as a herdr-core terminal named
`am-preview`, which doesn't show in Herdr and deletes itself when done — and, only with ctrl-o,
`open -a Music <music.apple.com link>`.

Only the Music app, through `osascript -l JavaScript`: it reads titles, artists, albums, ids and covers
from your library and the player state, and plays, pauses and seeks. Covers are downsized with `sips`,
which ships with macOS. The bar checks that Music is running before asking it anything, so it never
opens it; the search does.

## Limits

- "Downloaded" means the track has class `fileTrack` in Music.
- Very large libraries (tens of thousands of songs) take a couple of seconds to load when opening the
  search.
- Covers are requested for the first 30 rows of the current list; the rest show a music note.
- Music has no AppleScript command to play or add a catalog song (it answers *Can only duplicate
  subscription tracks to library source*): so from Herdr you can only hear previews and open the song in
  Music (ctrl-o); playing or adding it is done there.
- The preview lasts 30 s and is what Apple publishes; it is not the full song.
- It plays one track; it doesn't build a queue.

Code: MIT. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
