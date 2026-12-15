# Jimoty V2

A Chrome extension (Manifest V3) that cleans up [jmty.jp](https://jmty.jp/) (Jimoty, a Japanese local classifieds site): removes ads and clutter, filters out closed/shop/old listings, adds Google Maps transit links, translates the UI and listings to English, translates English search queries to Japanese, and replaces the search list with a modern 4-column card grid.

## Features

| Feature | What it does |
|---|---|
| **Master switch** | Toggle the entire extension on or off instantly to restore the native site |
| **Ad & clutter removal** | Hides ad slots, banners, sidebars, and sponsored blocks (`styles.css`) |
| **Hide closed & negotiating** | Filters out `受付終了`, `交渉中`, and `取引中` listings |
| **Hide shops / recycle stores** | Filters out commercial listings matching keywords like `店舗`, `買取`, `営業`, `リサイクルショップ` |
| **Recency filter** | Hides listings older than a configurable number of days (default: 7) |
| **Blacklist & dismiss (`✕`)** | Permanently hide individual listings or filter by comma-separated keywords |
| **Transit route link** | Adds a `🗺️ Route` link opening Google Maps transit directions from your configured home station/address |
| **3-tier auto-translation** | Translates UI chrome, listing cards, and detail pages to English; hover a translated title to see the original Japanese |
| **English → Japanese search** | Pressing Enter searches your exact query (great for English model/brand names); typing English also opens a live Japanese translation suggestion below the search bar that you can click to search in Japanese |
| **Modern card grid** | Replaces the native list with a responsive card grid, summary bar, and **Grid / Original** & **Show Hidden** toggles |

## Installation (Unpacked Extension)

1. Clone or download this repository to a folder you intend to keep (Chrome loads unpacked extensions directly from disk).
2. Open `chrome://extensions` in Chrome.
3. Enable **Developer mode** (top right).
4. Click **Load unpacked** and select the `clean-jimoty` folder.
5. Pin **Jimoty V2** from the Chrome extensions menu, open the popup, and configure translation:
   - **Gemini API (recommended):** Add your Google Gemini API key (default model: `gemini-2.5-flash`).
   - **Chrome built-in Translator (free, local):** Requires Chrome 138+ desktop; click **Download language pack** once in the popup.

> After editing any extension file, click the reload icon on the extension card in `chrome://extensions` and reload the `jmty.jp` tab.

## How Translation Works

1. **Tier 1 — Static dictionary (`dictionary.js`):** Instant, zero-cost exact matches and regex patterns for UI labels, navigation, categories, sort options, and result counts.
2. **Tier 2 — AI / On-device translation:** Listing titles, snippets, detail pages, and remaining UI text are translated in parallel batches (up to 40 strings × 3 concurrent calls with Gemini; 10 at a time with Chrome's built-in Translator).
3. **LRU cache:** Up to 2,000 translations are cached in `chrome.storage.local` so repeated phrases are instant.

### Page Handling

- **Search & category pages:** Server-rendered HTML, processed and converted into the card grid immediately (`run_at: document_start` prevents flicker).
- **Listing detail pages (`/article-...`):** React-hydrated pages; the content script waits for hydration, edits text nodes in place (preserving `<br>` and links), and re-applies on late re-renders.

## Project Structure

```text
clean-jimoty/
├── manifest.json     # Chrome Extension Manifest V3 config
├── background.js     # Service worker: default settings init & Gemini API proxy
├── content.js        # Filtering, cleanup, transit links, 3-tier translation, EN→JA search
├── ui-takeover.js    # Search results card grid & summary bar UI
├── dictionary.js     # Default settings + Tier 1 JP→EN dictionary & patterns
├── styles.css        # Ad hiding, native overrides, and card grid styling
├── popup.html        # Extension settings popup markup
├── popup.js          # Popup state management & Chrome Translator / EN→JA tester
├── popup.css         # Popup styling
└── INSTALL.md        # Quick install & reference notes
```

If Jimoty changes its markup, update the `SELECTORS` object at the top of `content.js`.

## Privacy

- All settings, dismissed listing IDs, translation cache, and your optional Gemini API key are stored locally in `chrome.storage.local`.
- **Gemini mode:** Visible Japanese text on `jmty.jp` (and English search queries) is sent to `generativelanguage.googleapis.com` via `background.js`.
- **Chrome built-in Translator mode:** All translation runs locally on your device.
