# Clean Jimoty

A Chrome extension for jmty.jp (Jimoty, a Japanese local classifieds site).
It cleans the page, filters listings, translates to English, and shows a card grid.

## Install (5 steps)

1. Keep this repository folder in a permanent location on your machine. Chrome reads the unpacked files from disk—if you move or delete the folder, the extension stops.
2. Open `chrome://extensions`.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and pick the `clean-jimoty` folder.
5. Click the puzzle icon, pin **Clean Jimoty**, open the popup, and set up translation:
   - **Gemini** (recommended): paste your Gemini API (Application Programming Interface) key.
   - **Chrome built-in Translator** (free, local): press **Download language pack** once.

After you edit any file: click the reload arrow on the extension, then reload the Jimoty tab.

## What it does, and why

| Feature | What you see | Why |
|---|---|---|
| Master switch | One switch turns everything off | You can get the normal site back at once |
| Remove ads and clutter | No ad slots, banners, or side columns | Less noise, faster scanning |
| Hide closed / negotiating | 受付終了, 交渉中, 取引中 listings are hidden | You cannot buy these anyway |
| Hide shops | Listings with 店舗, 買取, 営業 and similar words are hidden | You want private sellers, not recycle shops |
| Last X days | Old listings are hidden (default 7 days) | Old listings are often already gone |
| Blacklist and ✕ button | Hide a listing for good, or hide by keyword | Remove things you never want, like マットレスのみ |
| Route link | 🗺️ Route opens Google Maps transit from your home | Shows at once if a pickup is too far |
| Auto-translate | The page turns English; hover a title to see the Japanese | You can read the site and still check the original |
| English search box | Type English, it is sent in Japanese | Jimoty only finds Japanese words |
| Card grid | 4 cards per row, price, title, place, date | Faster to scan than the long list |

## Why translation works in three tiers

1. **Word list (instant, free).** Fixed words like 価格 = Price. No cost.
2. **Listing text.** Titles, descriptions, tables, menus. These go to the translator.
3. **Cache.** Each phrase is translated once and saved (up to 2,000). Next time it is instant and free.

Why Gemini runs in the background file (`background.js`): a web page cannot call another site's server directly (CORS: browser cross-site rule). The background file can.

Why batches: the extension sends up to 40 phrases per call, three calls at once. This is fast and uses fewer calls.

## Why the pages needed special handling

- **Search pages** are plain server pages. The extension can change them right away.
- **Listing pages** are a React app (a framework that rebuilds the page after it loads). It would undo early edits. So the extension waits about one second, edits text in place, and translates again if the page is rebuilt.

## The files

| File | Job |
|---|---|
| `manifest.json` | Tells Chrome what the extension is and where it runs |
| `background.js` | Calls Gemini; sets default settings |
| `content.js` | Cleans, filters, adds links, translates |
| `ui-takeover.js` | Builds the card grid |
| `dictionary.js` | Word list and default settings |
| `styles.css` | Hides ads; styles the grid |
| `popup.html`, `popup.js`, `popup.css` | The settings window |

If Jimoty changes its page, edit only the `SELECTORS` list at the top of `content.js`.

## Privacy and risk

- Your Gemini key is stored in Chrome locally only.
- Jimoty text you view is sent to Google's Gemini service to be translated. With the Chrome built-in Translator, nothing leaves your machine.
- Undo: remove the extension at `chrome://extensions`. Nothing else changes.
