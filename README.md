# Lovebridge VG Helper

An unofficial Chrome extension that adds some extras to [vugraph.lovebridge.com](https://vugraph.lovebridge.com). Not affiliated with LoveBridge.

## What it does

**On the Boards page (team matches)**
- Shows the players at each table in a small diagram.
- Hover a contract to see the full auction, with alerts explained.
- Hover "Open" or "Closed" to see the players' full names.
- Click an opening lead to step through the play, with the auction alongside. Use the buttons or the ← → keys; Esc closes it.

**On the Tables page**
- Shows the players in the open and closed rooms of each match.

**On a match score card**
- Hover a contract for the auction, or a room name for the players.
- Click an opening lead to step through the play.

**While watching a live table**
- Step back through the cards already played. New cards stay hidden until you click "Back to live".

**While kibitzing**
- Step through the auction one bid at a time.

## Install (Mac or Linux)

Needs Chrome 111 or newer. Paste this into Terminal:

```
curl -fsSL https://raw.githubusercontent.com/cduffie/add-on-for-lovebridge-vugraph/main/install.sh | bash
```

Then, the first time only:

1. Open `chrome://extensions` in Chrome.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the `lovebridge-extension` folder in your home folder.

Keep that folder: Chrome runs the extension from it.

## Update

Run the same command again, click the reload arrow on the extension in `chrome://extensions`, then refresh your vugraph tab.

## Install by hand (any system)

Choose **Code → Download ZIP** above, unzip it, and follow the three steps using the unzipped folder.
