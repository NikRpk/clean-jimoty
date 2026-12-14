/* Jimoty V2 - background service worker.
   1) Writes default settings on install/update.
   2) Calls the Gemini API on behalf of content scripts (avoids CORS). */

importScripts('dictionary.js');

const SYSTEM_PROMPT =
  'You translate Japanese local-classifieds listings (jmty.jp) into natural, concise English. ' +
  'Keep exact dimensions (for example 140x200cm), brand names (MUJI, Nitori, IKEA), prices, and station names ' +
  '(write stations as "Name Station", for example "Fudomae Station"; wards as "Meguro Ward"). ' +
  'Clarify classifieds wording: 引き取り限定 = "Pickup only", 美品 = "Like new", ' +
  'ノークレームノーリターン = "Sold as-is", すのこ = "slatted wood". ' +
  'Keep line breaks. Do not add comments or explanations. ' +
  'You receive a JSON array of strings and must return a JSON array of translated strings, ' +
  'with exactly the same length and order.';

const SYSTEM_PROMPT_JA =
  'You turn English search words into the Japanese words a person would type into the jmty.jp search box ' +
  '(Japanese local classifieds). Example: "dining table" -> "ダイニングテーブル", "free bed" -> "ベッド". ' +
  'Use the most common everyday term, in the usual script (katakana for loanwords). Keep brand names and sizes. ' +
  'No explanations. You receive a JSON array of strings and must return a JSON array of strings, ' +
  'with exactly the same length and order.';

function setupActionRules() {
  chrome.action.disable();
  if (!chrome.declarativeContent || !chrome.declarativeContent.onPageChanged) return Promise.resolve();
  return new Promise((resolve) => {
    chrome.declarativeContent.onPageChanged.removeRules(undefined, () => {
      chrome.declarativeContent.onPageChanged.addRules([
        {
          conditions: [
            new chrome.declarativeContent.PageStateMatcher({
              pageUrl: { hostEquals: 'jmty.jp', schemes: ['https', 'http'] }
            })
          ],
          actions: [new chrome.declarativeContent.ShowAction()]
        }
      ], resolve);
    });
  });
}

chrome.runtime.onInstalled.addListener(async () => {
  const current = await chrome.storage.local.get(null);
  const missing = {};
  for (const key of Object.keys(CJ_DEFAULTS)) {
    if (!(key in current)) missing[key] = CJ_DEFAULTS[key];
  }
  if (Object.keys(missing).length) await chrome.storage.local.set(missing);
  await setupActionRules();
});

chrome.runtime.onStartup.addListener(() => {
  setupActionRules();
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const url = sender && sender.url;
  const allowed = !url || url.startsWith('chrome-extension://' + chrome.runtime.id + '/') || /^https:\/\/jmty\.jp(\/|$)/i.test(url);
  if (!allowed) return false;
  if (msg && msg.type === 'cj-translate') {
    geminiTranslate(msg.texts, msg.direction === 'en-ja')
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: 'network', detail: String(err) }));
    return true; // keep channel open for async response
  }
  return false;
});

async function geminiTranslate(texts, toJapanese) {
  if (!Array.isArray(texts) || !texts.length) return { ok: true, translations: [] };

  const { apiKey, model } = await chrome.storage.local.get(['apiKey', 'model']);
  if (!apiKey || !String(apiKey).trim()) return { ok: false, error: 'no-key' };
  const modelId = (model && String(model).trim()) || CJ_DEFAULTS.model;

  const url =
    'https://generativelanguage.googleapis.com/v1beta/models/' +
    encodeURIComponent(modelId) +
    ':generateContent?key=' +
    encodeURIComponent(String(apiKey).trim());

  const body = {
    systemInstruction: { parts: [{ text: toJapanese ? SYSTEM_PROMPT_JA : SYSTEM_PROMPT }] },
    contents: [
      {
        role: 'user',
        parts: [{ text: (toJapanese ? 'Translate these search words to Japanese. Return a JSON array.\n' : 'Translate these strings to English. Return a JSON array.\n') + JSON.stringify(texts) }]
      }
    ],
    generationConfig: {
      temperature: 0.2,
      responseMimeType: 'application/json',
      responseSchema: { type: 'ARRAY', items: { type: 'STRING' } }
    }
  };

  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
  } catch (err) {
    return { ok: false, error: 'network', detail: String(err) };
  }

  if (!res.ok) {
    let detail = '';
    try {
      const j = await res.json();
      detail = (j.error && j.error.message) || '';
    } catch (_) { /* ignore */ }
    if (res.status === 400 && /API key/i.test(detail)) return { ok: false, error: 'bad-key', detail };
    if (res.status === 401 || res.status === 403) return { ok: false, error: 'bad-key', detail };
    if (res.status === 429) return { ok: false, error: 'rate', detail };
    if (res.status === 404) return { ok: false, error: 'bad-model', detail };
    return { ok: false, error: 'http', status: res.status, detail };
  }

  try {
    const data = await res.json();
    const parts = data.candidates && data.candidates[0] && data.candidates[0].content.parts;
    const raw = parts && parts.map((p) => p.text || '').join('');
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr) || arr.length !== texts.length) {
      return { ok: false, error: 'bad-response', detail: 'Length mismatch' };
    }
    return { ok: true, translations: arr.map((s) => String(s)) };
  } catch (err) {
    return { ok: false, error: 'bad-response', detail: String(err) };
  }
}
