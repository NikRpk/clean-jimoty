/* Clean Jimoty - popup. Every control is saved to chrome.storage.local immediately. */
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const BOOL = ['master', 'removeAds', 'hideClosed', 'hideShops', 'recency', 'blacklistOn', 'transit', 'translate', 'takeover', 'searchTranslate'];
  const TEXT = ['blacklist', 'homeAddress', 'apiKey', 'model', 'engine'];
  const LANG = { sourceLanguage: 'ja', targetLanguage: 'en' };

  let settings = Object.assign({}, CJ_DEFAULTS);

  function render() {
    BOOL.forEach((k) => { $(k).checked = !!settings[k]; });
    TEXT.forEach((k) => { if (document.activeElement !== $(k)) $(k).value = settings[k] || ''; });
    if (document.activeElement !== $('recencyDays')) $('recencyDays').value = settings.recencyDays;
    document.body.classList.toggle('off', !settings.master);
    $('geminiBox').hidden = settings.engine !== 'gemini';
    $('chromeBox').hidden = settings.engine !== 'chrome';
    const n = Object.keys(settings.dismissed || {}).length;
    $('dismissedCount').textContent = n + ' dismissed';
    if (settings.engine === 'chrome') checkChromeTranslator();
  }

  function save(patch) {
    Object.assign(settings, patch);
    chrome.storage.local.set(patch);
  }

  function renderStatus(status) {
    const el = $('status');
    el.className = 'note';
    if (!status || !status.text) { el.textContent = ''; return; }
    el.textContent = status.text;
    el.classList.add(status.level || 'ok');
  }

  /* ---------- Chrome built-in Translator status ---------- */
  async function checkChromeTranslator() {
    const note = $('chromeNote');
    const btn = $('downloadBtn');
    btn.hidden = true;
    note.className = 'note';
    if (!('Translator' in self)) {
      note.textContent = 'This Chrome has no built-in Translator API (needs Chrome 138 or newer on desktop). Switch to Gemini API.';
      note.classList.add('error');
      return;
    }
    try {
      const a = await Translator.availability(LANG);
      if (a === 'available') {
        note.textContent = 'Japanese to English language pack is ready.';
        note.classList.add('ok');
      } else if (a === 'downloadable') {
        note.textContent = 'One-time download needed (about a few hundred MB). Press the button once, then reload the Jimoty tab.';
        note.classList.add('warn');
        btn.hidden = false;
      } else if (a === 'downloading') {
        note.textContent = 'The language pack is downloading. Reload the Jimoty tab when it finishes.';
        note.classList.add('warn');
      } else {
        note.textContent = 'Chrome cannot translate Japanese to English on this device (not enough disk space or unsupported hardware). Switch to Gemini API.';
        note.classList.add('error');
      }
    } catch (err) {
      note.textContent = 'Could not check the Translator API: ' + err.message + '. Switch to Gemini API.';
      note.classList.add('error');
    }
  }

  $('downloadBtn').addEventListener('click', async () => {
    const note = $('chromeNote');
    const btn = $('downloadBtn');
    btn.disabled = true;
    try {
      // create() must run from a user click for the download to start.
      await Translator.create(Object.assign({}, LANG, {
        monitor(m) {
          m.addEventListener('downloadprogress', (e) => {
            note.className = 'note warn';
            note.textContent = 'Downloading language pack: ' + Math.round(e.loaded * 100) + '%';
          });
        }
      }));
      note.className = 'note ok';
      note.textContent = 'Language pack ready. Reload the Jimoty tab.';
      btn.hidden = true;
    } catch (err) {
      note.className = 'note error';
      note.textContent = 'Download failed: ' + err.message;
    } finally {
      btn.disabled = false;
    }
  });

  /* ---------- English -> Japanese tester ---------- */
  async function enToJa(text) {
    if (settings.engine === 'chrome') {
      if (!('Translator' in self)) throw new Error('No built-in Translator in this Chrome.');
      const opts = { sourceLanguage: 'en', targetLanguage: 'ja' };
      const a = await Translator.availability(opts);
      if (a === 'unavailable') throw new Error('Chrome cannot translate English to Japanese here.');
      // create() runs from a click, so it may start the one-time download.
      const t = await Translator.create(opts);
      return t.translate(text);
    }
    const res = await chrome.runtime.sendMessage({ type: 'cj-translate', direction: 'en-ja', texts: [text] });
    if (!res || !res.ok) throw new Error(res && res.error === 'no-key' ? 'Add a Gemini API key first.' : 'Translation failed (' + ((res && res.error) || 'no answer') + ').');
    return res.translations[0];
  }

  async function runEnJa() {
    const text = $('enInput').value.trim();
    if (!text) return;
    const out = $('enOut');
    out.textContent = '...';
    $('enCopy').hidden = true;
    try {
      out.textContent = await enToJa(text);
      $('enCopy').hidden = false;
    } catch (err) {
      out.textContent = err.message;
    }
  }
  $('enGo').addEventListener('click', runEnJa);
  $('enInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') runEnJa(); });
  $('enCopy').addEventListener('click', () => {
    navigator.clipboard.writeText($('enOut').textContent);
    $('enCopy').textContent = 'Copied';
    setTimeout(() => { $('enCopy').textContent = 'Copy'; }, 1200);
  });

  /* ---------- wiring ---------- */
  BOOL.forEach((k) => $(k).addEventListener('change', (e) => { save({ [k]: e.target.checked }); render(); }));

  let timers = {};
  TEXT.forEach((k) => {
    const ev = k === 'engine' ? 'change' : 'input';
    $(k).addEventListener(ev, (e) => {
      clearTimeout(timers[k]);
      const value = e.target.value;
      timers[k] = setTimeout(() => {
        save({ [k]: k === 'model' ? value.trim() : value });
        if (k === 'engine') render();
      }, k === 'engine' ? 0 : 350);
    });
  });

  $('recencyDays').addEventListener('input', (e) => {
    const n = Math.max(1, Math.min(365, parseInt(e.target.value, 10) || 7));
    clearTimeout(timers.days);
    timers.days = setTimeout(() => save({ recencyDays: n }), 350);
  });

  $('resetDismissed').addEventListener('click', () => {
    save({ dismissed: {} });
    render();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.status) renderStatus(changes.status.newValue);
    if (changes.dismissed) {
      settings.dismissed = changes.dismissed.newValue || {};
      $('dismissedCount').textContent = Object.keys(settings.dismissed).length + ' dismissed';
    }
  });

  $('version').textContent = 'v' + chrome.runtime.getManifest().version;

  chrome.storage.local.get(null).then((stored) => {
    settings = Object.assign({}, CJ_DEFAULTS, stored);
    render();
    renderStatus(stored.status);
  });
})();
