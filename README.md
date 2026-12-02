# Reel Apply

A Chrome extension for job reels on Instagram ("Comment APPLY and I'll DM you the link").

It reads the reels shared in one chat, follows each creator, comments the keyword from the caption, then collects the application links the creators send back in DMs, so they can be applied to in one go.

No AI and no server: everything runs in your browser with simple rules.

## Features

- **Reads your reels chat**: every reel shared in a chosen chat, whoever sent it. The first run reads the whole chat; after that it stops at the last reel it has already seen.
- **Comment & follow**: follows the creator, then comments the word the caption asks for ("Comment APPLY" → APPLY, "comment for link" → Link, nothing found → 🔥).
- **Safety limits**: 15 reels a day, random 1–3 minute waits, and a 24-hour pause as soon as Instagram shows "action blocked".
- **Collects DM links**: opens your inbox and message requests and matches each link to the reel it belongs to.
- **Comment-bot DMs**: recognises bots that say "tap below", DMs them the keyword once, and lists the ones that still need a tap in the phone app.
- **Auto mode**: does all of the above every 30 minutes while Chrome is open.
- **Export**: downloads the collected links as `reel-apply-links.json`.

## Install

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose this folder.
3. Click the extension's icon to open the dashboard.
4. Open your reels chat on instagram.com, copy its address (`https://www.instagram.com/direct/t/…`), paste it in **Settings** and save.

## Files

| File | What it does |
|---|---|
| `background.js` | Runs the queue, timers, daily limit, DM checks and Auto mode |
| `content.js` | Works on instagram.com pages: follow, comment, read chats, send DMs |
| `pagehook.js` | Reads the reel code behind shared reel cards in chats |
| `dashboard.*` | The dashboard page |

## Note

Automatic commenting, following and messaging goes against Instagram's terms of use and can get an account temporarily blocked. Keep the daily limit low and use it at your own risk.
