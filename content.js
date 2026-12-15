/* Jimoty V2 - Phase 1: cleanup, filtering, transit links, 3-tier translation.
   Phase 2 (grid) lives in ui-takeover.js and is called from here. */

/* ------------------------------------------------------------------ *
 * SELECTORS: every jmty.jp-specific selector lives here.
 * If the site changes, edit this object only.
 * Each entry is a list: the first selector that matches wins.
 * ------------------------------------------------------------------ */
const SELECTORS = {
  card: ['li.p-articles-list-item', '.p-articles-list-item'],
  cardLinkFallback: 'a[href*="/article-"]',
  title: ['.p-item-title a', '.p-item-title', 'a[href*="/article-"][class*="title"]'],
  articleLink: ['.p-item-title a[href*="/article-"]', 'a.p-item-image-link', 'a[href*="/article-"]'],
  image: ['img.p-item-image', '.p-item-image-component img', 'img'],
  imageHost: ['.p-item-image-component', '.p-item-image-link'],
  infoBox: ['.p-item-content-info', '.p-item-title'],
  price: ['.p-item-most-important', '.p-item-price'],
  closedLabel: ['.p-item-close-text', '.p-item-close'],
  labelField: ['.p-item-label-field', '.p-item-option-labels'],
  snippet: ['.p-item-detail'],
  history: ['.p-item-history', '.p-item-additional-info'],
  areaLink: ['.p-item-supplementary-info a[href*="/a-"]'],
  stationLink: ['.p-item-supplementary-info a[href*="/s-"]'],
  // Roots whose text nodes are checked against the Tier 1 dictionary.
  chromeRoots: [
    'header', '#header', '.p-header', '.navlist', '.c-paginate', '.c-paginate-navi',
    '#search_area', '.p-articles-search-area', '.p-articles-new-arrival',
    '.head_breadcrumbs', 'footer', '#footer', '.l-container-list-sub',
    'nav', '[class*="nav"]', '[class*="menu"]', '[class*="keyword"]', 'a[href*="-kw-"]',
    'h2', 'h3', 'h4', 'label', 'button'
  ],
  // Detail page (React app with hashed class names, so use tags).
  detail: {
    h1: 'h1',
    paragraph: 'p',
    tableRow: 'table tr',
    skipAncestors: 'header, footer, nav, .cj-skip'
  },
  // Elements that must never be touched by translation.
  searchInput: ['input[name="keyword"]', '#search_kw'],
  neverTranslate: 'script, style, textarea, input, select, option, .cj-skip, [contenteditable]'
};

const CJ_CONFIG = {
  shopWords: ['リサイクルショップ', '店舗', '買取', '営業', '法人', '中古販売', '在庫あり'],
  statusWords: ['受付終了', '交渉中', '取引中'],
  batchSize: 20,
  cacheLimit: 2000,
  jaRegex: /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff]/
};

(() => {
  'use strict';
  if (!/^jmty\.jp$/i.test(location.hostname)) return;

  const CJ = (window.CJ = window.CJ || {});
  CJ.SELECTORS = SELECTORS;
  CJ.CONFIG = CJ_CONFIG;
  CJ.state = { showHidden: false, view: 'grid' };
  CJ.hasList = null; // null = unknown until the DOM is parsed
  CJ.stats = null;

  let S = Object.assign({}, CJ_DEFAULTS);
  CJ.settings = () => S;

  /* ---------------------------- helpers ---------------------------- */
  const qa = (root, list) => {
    for (const sel of list) {
      const el = root.querySelector(sel);
      if (el) return el;
    }
    return null;
  };
  const txt = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
  const hasJa = (s) => CJ_CONFIG.jaRegex.test(s);
  const isArticlePage = () => /\/article-[a-z0-9]+/i.test(location.pathname);
  CJ.qa = qa;
  CJ.txt = txt;

  function fnv1a(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(16) + ':' + str.length;
  }

  let statusLast = '';
  function setStatus(level, text) {
    const sig = level + '|' + text;
    if (sig === statusLast) return;
    statusLast = sig;
    try {
      chrome.storage.local.set({ status: { level, text, ts: Date.now() } });
    } catch (_) { /* extension reloaded */ }
  }

  /* ------------------------ root classes --------------------------- */
  function applyClasses() {
    const c = document.documentElement.classList;
    const on = !!S.master;
    c.toggle('cj-active', on);
    c.toggle('cj-no-ads', on && S.removeAds);
    c.toggle('cj-hide-filters', on && !!S.filtersHidden);
    c.toggle('cj-show-hidden', on && CJ.state.showHidden);
    const wantTakeover = on && S.takeover && CJ.state.view === 'grid' && !isArticlePage() && CJ.hasList !== false;
    c.toggle('cj-ui-takeover', wantTakeover);
  }
  CJ.applyClasses = applyClasses;

  CJ.setFiltersHidden = async function setFiltersHidden(v) {
    S.filtersHidden = !!v;
    applyClasses();
    updateFilterBar();
    try { await chrome.storage.local.set({ filtersHidden: S.filtersHidden }); } catch (_) { /* ignore */ }
    if (CJ.takeover && CJ.cards && CJ.cards.length) CJ.takeover.render(CJ.cards, CJ.stats);
  };

  /* --------------------------- date parsing ------------------------ */
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function parseSegment(seg, now) {
    let m;
    if ((m = seg.match(/(\d+)\s*分前/))) return { date: new Date(now - m[1] * 60000), label: m[1] + 'm ago' };
    if ((m = seg.match(/(\d+)\s*時間前/))) return { date: new Date(now - m[1] * 3600000), label: m[1] + 'h ago' };
    if ((m = seg.match(/(\d+)\s*日前/))) return { date: new Date(now - m[1] * 86400000), label: m[1] + 'd ago' };
    if (/たった今|今さっき|1分以内/.test(seg)) return { date: new Date(now), label: 'just now' };
    if (/昨日/.test(seg)) return { date: new Date(now - 86400000), label: '1d ago' };
    if (/今日/.test(seg)) return { date: new Date(now), label: 'today' };
    if ((m = seg.match(/(?:(\d{4})\s*年)?\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/))) {
      const nowD = new Date(now);
      let year = m[1] ? +m[1] : nowD.getFullYear();
      let d = new Date(year, +m[2] - 1, +m[3], 23, 59, 59);
      if (!m[1] && d.getTime() > now + 86400000) d = new Date(year - 1, +m[2] - 1, +m[3], 23, 59, 59);
      const todayStart = new Date(nowD.getFullYear(), nowD.getMonth(), nowD.getDate());
      const itemStart = new Date(d.getFullYear(), d.getMonth(), d.getDate());
      const daysAgo = Math.max(0, Math.round((todayStart - itemStart) / 86400000));
      const absLabel = (m[1] ? year + ' ' : '') + MONTHS[+m[2] - 1] + ' ' + +m[3];
      return { date: d, label: daysAgo === 0 ? 'today' : daysAgo + 'd ago', absLabel };
    }
    return null;
  }

  // "更新10月23日 作成10月18日" -> { date, label: "Listed 5d ago · upd. 1d ago", tooltip: "..." }
  CJ.dateInfo = function dateInfo(text) {
    const now = Date.now();
    const segs = {};
    const re = /(更新|作成|投稿)\s*([^更作投]+)/g;
    let m;
    while ((m = re.exec(text || ''))) segs[m[1]] = m[2].trim();
    const upd = segs['更新'] ? parseSegment(segs['更新'], now) : null;
    const creRaw = segs['作成'] || segs['投稿'] || '';
    const cre = creRaw ? parseSegment(creRaw, now) : null;
    const primary = upd || cre || parseSegment(text || '', now);
    if (!primary) return { date: null, label: '', tooltip: '' };

    let label = '';
    const tips = [];
    if (cre && upd) {
      label = cre.label === upd.label ? 'Listed ' + cre.label : 'Listed ' + cre.label + ' \u00B7 upd. ' + upd.label;
      if (cre.absLabel) tips.push('Listed ' + cre.absLabel);
      if (upd.absLabel) tips.push('Updated ' + upd.absLabel);
    } else if (cre) {
      label = 'Listed ' + cre.label;
      if (cre.absLabel) tips.push('Listed ' + cre.absLabel);
    } else if (upd) {
      label = 'Updated ' + upd.label;
      if (upd.absLabel) tips.push('Updated ' + upd.absLabel);
    } else {
      label = 'Listed ' + primary.label;
      if (primary.absLabel) tips.push('Listed ' + primary.absLabel);
    }
    return { date: primary.date, label, tooltip: tips.join(' \u00B7 ') };
  };

  CJ.routeUrl = function routeUrl(dest) {
    if (!dest) return '';
    const origin = (S.homeAddress || '').trim();
    let u = 'https://www.google.com/maps/dir/?api=1';
    if (origin) u += '&origin=' + encodeURIComponent(origin);
    u += '&destination=' + encodeURIComponent(dest) + ',+Tokyo,+Japan&travelmode=transit';
    return u;
  };

  /* ----------------------- Tier 1: dictionary ---------------------- */
  const dictUndo = []; // [node|el, attr|null, original]

  function dictLookup(raw) {
    const key = raw.replace(/\s+/g, ' ').trim();
    if (!key) return null;
    if (Object.prototype.hasOwnProperty.call(CJ_DICT, key)) return CJ_DICT[key];
    for (const [re, rep] of CJ_DICT_PATTERNS) {
      if (re.test(key)) return key.replace(re, rep);
    }
    return null;
  }

  function applyDictionary() {
    // Exact-match only, so scanning the whole body is safe: listing text never matches.
    const roots = new Set([document.body]);
    for (const root of roots) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const p = node.parentElement;
        if (!p || p.closest(SELECTORS.neverTranslate) || p.closest('[data-original-ja]')) continue;
        const en = dictLookup(node.nodeValue);
        if (en === null) continue;
        const lead = node.nodeValue.match(/^\s*/)[0];
        const trail = node.nodeValue.match(/\s*$/)[0];
        dictUndo.push([node, null, node.nodeValue]);
        node.nodeValue = lead + en + trail;
      }
      root.querySelectorAll('input[placeholder], input[type="submit"], input[type="button"]').forEach((el) => {
        for (const attr of ['placeholder', 'value']) {
          const v = el.getAttribute(attr);
          if (!v) continue;
          if (attr === 'value' && !/^(submit|button)$/.test(el.type)) continue;
          const en = dictLookup(v);
          if (en !== null) {
            dictUndo.push([el, attr, v]);
            el.setAttribute(attr, en);
          }
        }
      });
    }
    // <option> labels (sort, price range).
    document.querySelectorAll('option').forEach((opt) => {
      const n = opt.firstChild;
      if (!n || n.nodeType !== 3) return;
      const en = dictLookup(n.nodeValue);
      if (en !== null) {
        dictUndo.push([n, null, n.nodeValue]);
        n.nodeValue = en;
      }
    });
  }

  function undoDictionary() {
    nodeDone = new WeakSet();
    nodeFailed = new WeakSet();
    document.querySelectorAll('[data-cj-attr]').forEach((el) => delete el.dataset.cjAttr);
    while (dictUndo.length) {
      const [target, attr, original] = dictUndo.pop();
      if (attr) target.setAttribute(attr, original);
      else target.nodeValue = original;
    }
  }

  /* --------------------- card parsing & filtering ------------------ */
  function getCards() {
    let cards = [];
    for (const sel of SELECTORS.card) {
      cards = Array.from(document.querySelectorAll(sel));
      if (cards.length) break;
    }
    if (!cards.length) {
      const set = new Set();
      document.querySelectorAll(SELECTORS.cardLinkFallback).forEach((a) => {
        const li = a.closest('li, article');
        if (li && !li.closest('header, footer, nav')) set.add(li);
      });
      cards = Array.from(set);
    }
    return cards.filter((c) => c.querySelector(SELECTORS.cardLinkFallback));
  }

  function parseCard(li) {
    const link = qa(li, SELECTORS.articleLink);
    const url = link ? link.href : '';
    const idMatch = url.match(/article-([a-z0-9]+)/i);
    const titleHost = qa(li, SELECTORS.title);
    const titleEl = titleHost ? titleHost.querySelector('a') || titleHost : null;
    const snippetEl = qa(li, SELECTORS.snippet);
    const areaEl = qa(li, SELECTORS.areaLink);
    const stationEl = qa(li, SELECTORS.stationLink);
    const closedEl = qa(li, SELECTORS.closedLabel);
    const labelEl = qa(li, SELECTORS.labelField);
    const area = areaEl ? areaEl.dataset.originalJa || txt(areaEl) : '';
    const station = stationEl ? stationEl.dataset.originalJa || txt(stationEl) : '';
    return {
      li,
      id: idMatch ? idMatch[1] : '',
      url,
      titleEl,
      titleJa: titleEl ? titleEl.dataset.originalJa || txt(titleEl) : '',
      snippetEl,
      snippet: snippetEl ? snippetEl.dataset.originalJa || txt(snippetEl) : '',
      statusText: txt(closedEl) + ' ' + txt(labelEl),
      labelText: txt(labelEl),
      historyText: txt(qa(li, SELECTORS.history)),
      priceRaw: txt(qa(li, SELECTORS.price)),
      areaEl,
      stationEl,
      area,
      station,
      dest: station || area
    };
  }
  CJ.parseCard = parseCard;

  function blacklistWords() {
    return String(S.blacklist || '')
      .split(/[,\u3001\uff0c\n]/)
      .map((w) => w.trim().toLowerCase())
      .filter(Boolean);
  }

  function evaluate(d, words, cutoff) {
    if (S.blacklistOn && S.dismissed && S.dismissed[d.id]) return 'dismissed';
    if (S.hideClosed && CJ_CONFIG.statusWords.some((w) => d.statusText.includes(w))) return 'closed';
    const hay = (d.titleJa + ' ' + d.snippet + ' ' + d.labelText).toLowerCase();
    if (S.hideShops && CJ_CONFIG.shopWords.some((w) => hay.includes(w))) return 'shop';
    if (S.blacklistOn && words.some((w) => hay.includes(w))) return 'blacklist';
    if (S.recency) {
      const info = CJ.dateInfo(d.historyText);
      if (info.date && info.date.getTime() < cutoff) return 'old';
    }
    return '';
  }

  CJ.dismiss = async function dismiss(id) {
    const next = Object.assign({}, S.dismissed || {}, { [id]: Date.now() });
    S.dismissed = next;
    try { await chrome.storage.local.set({ dismissed: next }); } catch (_) { /* ignore */ }
    schedule();
  };

  function ensureCardButtons(d) {
    const li = d.li;
    // Dismiss button
    let x = li.querySelector(':scope .cj-x-native');
    if (S.blacklistOn) {
      if (!x) {
        const host = qa(li, SELECTORS.imageHost) || li;
        x = document.createElement('button');
        x.type = 'button';
        x.className = 'cj-x cj-x-native';
        x.title = 'Hide this listing';
        x.textContent = '\u2715';
        x.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          CJ.dismiss(li.__cj.id);
        });
        host.classList.add('cj-rel');
        host.appendChild(x);
      }
    } else if (x) x.remove();
    // Route link
    let r = li.querySelector(':scope .cj-route-native');
    if (S.transit && d.dest) {
      if (!r) {
        r = document.createElement('a');
        r.className = 'cj-route cj-route-native';
        r.target = '_blank';
        r.rel = 'noopener noreferrer';
        r.textContent = '\uD83D\uDDFA\uFE0F Route';
        (qa(li, SELECTORS.infoBox) || li).appendChild(r);
      }
      r.href = CJ.routeUrl(d.dest);
    } else if (r) r.remove();
  }

  function processCards(cards) {
    const words = blacklistWords();
    const days = Math.max(1, parseInt(S.recencyDays, 10) || 7);
    const cutoff = Date.now() - days * 86400000;
    const stats = { total: 0, visible: 0, hiddenCount: 0, reasons: { dismissed: 0, closed: 0, shop: 0, blacklist: 0, old: 0 }, days };
    const valid = [];
    for (const li of cards) {
      const d = parseCard(li);
      if (!d.id) continue;
      const reason = evaluate(d, words, cutoff);
      d.reason = reason;
      li.__cj = d;
      li.classList.toggle('cj-hidden', !!reason);
      if (reason) li.dataset.cjHidden = reason;
      else delete li.dataset.cjHidden;
      li.dataset.cjProcessed = 'true';
      ensureCardButtons(d);
      stats.total++;
      if (reason) {
        stats.hiddenCount++;
        stats.reasons[reason]++;
      } else stats.visible++;
      valid.push(d);
    }
    CJ.stats = stats;
    CJ.cards = valid;
    return valid;
  }

  /* -------------------- translation cache (LRU) -------------------- */
  let cache = new Map();
  let cacheDirty = false;
  let cacheTimer = null;

  async function loadCache() {
    try {
      const { translationCache } = await chrome.storage.local.get('translationCache');
      cache = new Map(Array.isArray(translationCache) ? translationCache : []);
    } catch (_) { cache = new Map(); }
  }
  function cacheGet(key) {
    if (!cache.has(key)) return undefined;
    const v = cache.get(key);
    cache.delete(key);
    cache.set(key, v);
    return v;
  }
  function cacheSet(key, val) {
    cache.delete(key);
    cache.set(key, val);
    while (cache.size > CJ_CONFIG.cacheLimit) cache.delete(cache.keys().next().value);
    cacheDirty = true;
    clearTimeout(cacheTimer);
    cacheTimer = setTimeout(saveCache, 1200);
  }
  async function saveCache() {
    if (!cacheDirty) return;
    cacheDirty = false;
    try {
      const { translationCache } = await chrome.storage.local.get('translationCache');
      const merged = new Map(Array.isArray(translationCache) ? translationCache : []);
      for (const [k, v] of cache) { merged.delete(k); merged.set(k, v); }
      while (merged.size > CJ_CONFIG.cacheLimit) merged.delete(merged.keys().next().value);
      await chrome.storage.local.set({ translationCache: Array.from(merged) });
    } catch (_) { /* ignore */ }
  }


  /* ------------- Search (preserve filters + EN to JA) -------------- */
  let enJaTranslator = null;

  function isListPagePath(pathname) {
    if (isArticlePage()) return false;
    if (/\/search\/?$/i.test(pathname)) return false;
    if (document.getElementById('search_area') || document.getElementById('list_conditions')) return true;
    return /^\/[^/]+\/(?:sale|est|rec|pet|eve|mem|ser|tou|les|car|act)(?:-[^/]+)?(?:\/|$)/i.test(pathname);
  }

  function buildFilteredSearchUrl(term) {
    const url = new URL(location.href);
    url.pathname = url.pathname
      .replace(/\/p-\d+(?=\/|$)/g, '')
      .replace(/\/kw-[^/]+(?=\/|$)/g, '')
      .replace(/\/{2,}/g, '/')
      .replace(/\/+$/, '') || '/';
    url.searchParams.delete('page');
    if (term) url.searchParams.set('keyword', term);
    else url.searchParams.delete('keyword');
    return url.toString();
  }

  function hasActiveFilters() {
    const url = new URL(location.href);
    const parts = url.pathname
      .split('/')
      .filter(Boolean)
      .filter((p) => !/^p-\d+$/i.test(p) && !/^kw-/i.test(p) && p !== 'g-all');
    if (parts.length > 2) return true;
    if (parts[1] && parts[1].includes('-') && !parts[1].endsWith('-all')) return true;
    for (const k of url.searchParams.keys()) {
      if (k !== 'keyword' && k !== 'page') return true;
    }
    return false;
  }

  function clearFiltersUrl() {
    const url = new URL(location.href);
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts.length >= 2) {
      url.pathname = '/' + parts[0] + '/' + parts[1].split('-')[0];
    } else {
      url.pathname = '/';
    }
    const kw = url.searchParams.get('keyword');
    url.search = '';
    if (kw) url.searchParams.set('keyword', kw);
    return url.toString();
  }

  function updateFilterBar() {
    const bar = document.getElementById('cj-filter-bar');
    if (!bar) return;
    const hidden = !!S.filtersHidden;
    const active = hasActiveFilters();
    const label = bar.querySelector('.cj-filter-label');
    const clearLink = bar.querySelector('.cj-filter-clear');
    const toggleBtn = bar.querySelector('.cj-filter-toggle');
    if (label) {
      label.textContent = hidden
        ? (active ? 'Filters hidden (active)' : 'Filters hidden')
        : (active ? 'Filters (active)' : 'Filters');
    }
    if (clearLink) {
      clearLink.hidden = !active;
      if (active) clearLink.href = clearFiltersUrl();
    }
    if (toggleBtn) {
      toggleBtn.textContent = hidden ? 'Show filters \u25BC' : 'Hide filters \u25B2';
      toggleBtn.setAttribute('aria-expanded', String(!hidden));
      toggleBtn.classList.toggle('cj-btn-on', hidden);
    }
  }

  function ensureFilterBar() {
    const area = document.getElementById('search_area');
    const existing = document.getElementById('cj-filter-bar');
    if (!area || isArticlePage()) {
      if (existing) existing.remove();
      return;
    }
    if (!existing) {
      const bar = document.createElement('div');
      bar.id = 'cj-filter-bar';
      bar.className = 'cj-filter-bar cj-skip';

      const left = document.createElement('span');
      left.className = 'cj-filter-label';

      const actions = document.createElement('div');
      actions.className = 'cj-filter-actions';

      const clearLink = document.createElement('a');
      clearLink.className = 'cj-btn cj-filter-clear';
      clearLink.textContent = 'Clear filters';
      clearLink.hidden = true;

      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'cj-btn cj-filter-toggle';
      toggleBtn.addEventListener('click', () => CJ.setFiltersHidden(!S.filtersHidden));

      actions.append(clearLink, toggleBtn);
      bar.append(left, actions);
      area.parentElement.insertBefore(bar, area);
    }
    updateFilterBar();
  }

  async function toJapanese(text) {
    const key = fnv1a('EN>' + text.toLowerCase());
    const hit = cacheGet(key);
    if (hit !== undefined) return hit;
    let ja;
    if (S.engine === 'chrome') {
      if (!('Translator' in self)) throw new Error('unsupported');
      if (!enJaTranslator) {
        const opts = { sourceLanguage: 'en', targetLanguage: 'ja' };
        if ((await Translator.availability(opts)) !== 'available') throw new Error('language pack');
        enJaTranslator = await Translator.create(opts);
      }
      ja = await enJaTranslator.translate(text);
    } else {
      const res = await chrome.runtime.sendMessage({ type: 'cj-translate', direction: 'en-ja', texts: [text] });
      if (!res || !res.ok) throw new Error((res && res.error) || 'failed');
      ja = res.translations[0];
    }
    ja = (ja || '').trim();
    if (ja) cacheSet(key, ja);
    return ja;
  }

  function submitSearch(form, input, term) {
    if (term !== input.value) input.value = term;
    if (isListPagePath(location.pathname)) {
      location.assign(buildFilteredSearchUrl(term));
      return;
    }
    form.dataset.cjSubmitting = '1';
    form.submit();
  }

  let suggestTimer = null;
  let suggestSeq = 0;
  const suggestWiredInputs = new WeakSet();

  function renderSuggestNote(box, text) {
    box.textContent = '';
    const note = document.createElement('div');
    note.className = 'cj-suggest-note';
    note.textContent = text;
    box.appendChild(note);
    box.hidden = false;
  }

  function renderSuggestReady(box, form, input, ja) {
    box.textContent = '';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cj-suggest-btn';

    const left = document.createElement('span');
    left.className = 'cj-suggest-left';
    const badge = document.createElement('span');
    badge.className = 'cj-suggest-badge';
    badge.textContent = 'JP';
    const prefix = document.createElement('span');
    prefix.className = 'cj-suggest-prefix';
    prefix.textContent = 'Search in Japanese:';
    const term = document.createElement('strong');
    term.className = 'cj-suggest-ja';
    term.textContent = ja;
    left.append(badge, prefix, term);

    const go = document.createElement('span');
    go.className = 'cj-suggest-go';
    go.textContent = 'Search \u2192';

    btn.append(left, go);
    btn.addEventListener('mousedown', (e) => e.preventDefault());
    btn.addEventListener('click', () => {
      box.hidden = true;
      submitSearch(form, input, ja);
    });
    box.appendChild(btn);
    box.hidden = false;
  }

  function ensureSearchSuggest() {
    const input = qa(document, SELECTORS.searchInput);
    const form = input && input.closest('form');
    let box = document.getElementById('cj-search-suggest');
    if (!input || !form || !S.master || !S.searchTranslate) {
      if (box) box.remove();
      document.querySelectorAll('.cj-search-host').forEach((el) => el.classList.remove('cj-search-host'));
      return;
    }
    form.classList.add('cj-search-host');
    if (!box) {
      box = document.createElement('div');
      box.id = 'cj-search-suggest';
      box.className = 'cj-search-suggest cj-skip';
      box.hidden = true;
      form.appendChild(box);
    }
    if (suggestWiredInputs.has(input)) return;
    suggestWiredInputs.add(input);

    let suppressed = '';

    const update = (immediate) => {
      const curBox = document.getElementById('cj-search-suggest');
      if (!curBox) return;
      clearTimeout(suggestTimer);
      const raw = input.value.trim();
      const eligible = S.master && S.searchTranslate && raw && !hasJa(raw) && /[A-Za-z]/.test(raw);
      if (!eligible) {
        suggestSeq++;
        curBox.hidden = true;
        return;
      }
      if (suppressed && suppressed === raw && !immediate) return;
      suppressed = '';

      const hit = cacheGet(fnv1a('EN>' + raw.toLowerCase()));
      if (hit !== undefined) {
        renderSuggestReady(curBox, form, input, hit);
        return;
      }

      const seq = ++suggestSeq;
      renderSuggestNote(curBox, 'Translating \u201C' + raw + '\u201D to Japanese\u2026');
      suggestTimer = setTimeout(() => {
        toJapanese(raw)
          .then((ja) => {
            const liveBox = document.getElementById('cj-search-suggest');
            if (!liveBox || seq !== suggestSeq || input.value.trim() !== raw) return;
            if (ja) renderSuggestReady(liveBox, form, input, ja);
            else liveBox.hidden = true;
          })
          .catch((err) => {
            const liveBox = document.getElementById('cj-search-suggest');
            if (!liveBox || seq !== suggestSeq || input.value.trim() !== raw) return;
            const msg = /key|bad|no-key/.test(String(err.message))
              ? 'Add a Gemini API key in Jimoty V2 popup to translate.'
              : 'Translation unavailable (' + err.message + ').';
            renderSuggestNote(liveBox, msg);
          });
      }, immediate ? 0 : 350);
    };

    input.addEventListener('input', () => {
      suppressed = '';
      update(false);
    });
    input.addEventListener('focus', () => {
      suppressed = '';
      update(true);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        suppressed = input.value.trim();
        const curBox = document.getElementById('cj-search-suggest');
        if (curBox) curBox.hidden = true;
      }
    });
    input.addEventListener('blur', () => {
      setTimeout(() => {
        const curBox = document.getElementById('cj-search-suggest');
        if (curBox && !form.contains(document.activeElement)) curBox.hidden = true;
      }, 140);
    });
  }

  function onSearchSubmit(e) {
    if (!S.master) return;
    const form = e.target;
    if (!form || form.tagName !== 'FORM' || form.dataset.cjSubmitting) return;
    let input = null;
    for (const sel of SELECTORS.searchInput) {
      input = form.querySelector(sel);
      if (input) break;
    }
    if (!input) return;
    const box = document.getElementById('cj-search-suggest');
    if (box) box.hidden = true;

    const value = input.value.trim();
    if (!isListPagePath(location.pathname)) return;

    e.preventDefault();
    e.stopImmediatePropagation();
    submitSearch(form, input, value);
  }
  document.addEventListener('submit', onSearchSubmit, true);

  /* ----------------------- translation engines --------------------- */
  let chromeTranslator = null;

  async function chromeEngine(texts) {
    if (!('Translator' in self)) {
      const e = new Error('unsupported');
      e.code = 'chrome-unsupported';
      throw e;
    }
    if (!chromeTranslator) {
      const opts = { sourceLanguage: 'ja', targetLanguage: 'en' };
      const avail = await Translator.availability(opts);
      if (avail !== 'available') {
        const e = new Error(avail);
        e.code = 'chrome-' + avail;
        throw e;
      }
      chromeTranslator = await Translator.create(opts);
    }
    const out = [];
    for (const t of texts) out.push(await chromeTranslator.translate(t));
    return out;
  }

  async function geminiEngine(texts) {
    let res;
    try {
      res = await chrome.runtime.sendMessage({ type: 'cj-translate', texts });
    } catch (err) {
      const e = new Error('messaging');
      e.code = 'network';
      throw e;
    }
    if (!res || !res.ok) {
      const e = new Error((res && res.detail) || 'gemini');
      e.code = (res && res.error) || 'network';
      throw e;
    }
    return res.translations;
  }

  const ERROR_TEXT = {
    'no-key': ['warn', 'No Gemini API key. Add one in this popup to translate. Showing Japanese.'],
    'bad-key': ['error', 'Gemini rejected the API key. Check the key. Showing Japanese.'],
    'bad-model': ['error', 'Gemini model not found. Check the Model ID. Showing Japanese.'],
    rate: ['warn', 'Gemini rate limit reached. Try again in a minute.'],
    network: ['warn', 'Could not reach the translation service. Showing Japanese.'],
    http: ['error', 'Gemini returned an error. Showing Japanese.'],
    'bad-response': ['error', 'Gemini returned an unexpected answer. Showing Japanese.'],
    'chrome-unsupported': ['error', 'This Chrome has no built-in Translator API. Switch to Gemini or update Chrome.'],
    'chrome-downloadable': ['warn', 'Chrome language pack not downloaded yet. Open this popup and press "Download language pack".'],
    'chrome-downloading': ['warn', 'Chrome is downloading the Japanese to English language pack. Reload the page in a few minutes.'],
    'chrome-unavailable': ['error', 'Chrome cannot translate Japanese to English on this device. Switch to Gemini.']
  };

  function applyTranslation(el, ja, en) {
    if (!en) return;
    el.dataset.originalJa = ja;
    el.title = ja;
    el.textContent = en;
    el.dataset.cjProcessed = 'true';
    delete el.dataset.cjFailed;
  }

  // Targets are {el, ja} (element text), {node, ja} (one text node) or {el, attr, ja}.
  let nodeDone = new WeakSet();
  let nodeFailed = new WeakSet();
  const isDone = (t) => (t.node ? nodeDone.has(t.node) : t.attr ? t.el.dataset.cjAttr === 'true' : t.el.dataset.cjProcessed === 'true');
  const isFailed = (t) => (t.node ? nodeFailed.has(t.node) : t.el.dataset.cjFailed);
  const markFailed = (t) => { if (t.node) nodeFailed.add(t.node); else t.el.dataset.cjFailed = '1'; };
  function putTranslation(t, en) {
    if (!en) return;
    if (t.node) {
      if (!t.node.isConnected || nodeDone.has(t.node)) return;
      const v = t.node.nodeValue;
      dictUndo.push([t.node, null, v]);
      t.node.nodeValue = v.match(/^\s*/)[0] + en + v.match(/\s*$/)[0];
      nodeDone.add(t.node);
      const p = t.node.parentElement;
      if (p && !p.title) p.title = t.ja;
    } else if (t.attr) {
      dictUndo.push([t.el, t.attr, t.el.getAttribute(t.attr)]);
      t.el.setAttribute(t.attr, en);
      t.el.dataset.cjAttr = 'true';
    } else if (t.el.isConnected) applyTranslation(t.el, t.ja, en);
  }

  let translating = false;
  let translateAgain = false;
  const inflight = new Set();

  async function translateTargets(targets) {
    if (!targets.length) return;
    if (translating) { translateAgain = true; return; }
    translating = true;
    try {
      // 1) cache hits
      const groups = new Map(); // ja -> [els]
      for (const t of targets) {
        if (isDone(t) || isFailed(t)) continue;
        const key = fnv1a(t.ja);
        const hit = cacheGet(key);
        if (hit !== undefined) { putTranslation(t, hit); continue; }
        if (!groups.has(t.ja)) groups.set(t.ja, []);
        groups.get(t.ja).push(t);
      }
      const pending = Array.from(groups.keys()).filter((ja) => !inflight.has(ja));
      if (!pending.length) return;

      // 2) batches: several run at the same time so a whole page is ready fast
      const useChrome = S.engine === 'chrome';
      const size = useChrome ? 10 : 40;
      const parallel = useChrome ? 1 : 3;
      const batches = [];
      for (let i = 0; i < pending.length; i += size) batches.push(pending.slice(i, i + size));
      let failed = false;
      const runBatch = async (batch) => {
        batch.forEach((b) => inflight.add(b));
        try {
          const out = useChrome ? await chromeEngine(batch) : await geminiEngine(batch);
          batch.forEach((ja, idx) => {
            const en = out[idx];
            if (typeof en !== 'string' || !en.trim()) return;
            cacheSet(fnv1a(ja), en);
            groups.get(ja).forEach((t) => putTranslation(t, en));
          });
          setStatus('ok', 'Translating with ' + (useChrome ? 'Chrome built-in Translator' : 'Gemini') + '. Cached: ' + cache.size + '.');
        } catch (err) {
          const info = ERROR_TEXT[err.code] || ['error', 'Translation failed. Showing Japanese.'];
          setStatus(info[0], info[1]);
          batch.forEach((ja) => groups.get(ja).forEach(markFailed));
          failed = true;
        } finally {
          batch.forEach((b) => inflight.delete(b));
        }
      };
      const worker = async () => {
        while (batches.length && !failed) await runBatch(batches.shift());
      };
      await Promise.all(Array.from({ length: parallel }, worker));
    } finally {
      translating = false;
      if (translateAgain) { translateAgain = false; schedule(); }
    }
  }

  function undoTranslations() {
    document.querySelectorAll('[data-original-ja]').forEach((el) => {
      el.textContent = el.dataset.originalJa;
      el.removeAttribute('title');
      delete el.dataset.originalJa;
      delete el.dataset.cjProcessed;
    });
    document.querySelectorAll('[data-cj-failed]').forEach((el) => delete el.dataset.cjFailed);
  }

  /* --------------------- Tier 2: collect targets ------------------- */
  function pushTarget(list, el) {
    if (!el || el.dataset.cjProcessed === 'true' || el.dataset.cjFailed) return;
    if (el.closest(SELECTORS.neverTranslate)) return;
    const ja = (el.innerText || el.textContent || '').trim();
    if (ja && hasJa(ja)) list.push({ el, ja });
  }

  function collectListTargets(cards) {
    const out = [];
    const grid = document.getElementById('cj-grid-root');
    if (document.documentElement.classList.contains('cj-ui-takeover') && grid) {
      grid.querySelectorAll('[data-cj-t]').forEach((el) => pushTarget(out, el));
      return out;
    }
    for (const d of cards) {
      if (d.reason && !CJ.state.showHidden) continue;
      pushTarget(out, d.titleEl);
      pushTarget(out, d.snippetEl);
      pushTarget(out, d.areaEl);
      pushTarget(out, d.stationEl);
    }
    return out;
  }

  // Everything else on the page: menus, headings, filter labels, breadcrumbs.
  // Works per text node, so mixed content like "<h2>text <span>..</span></h2>" is covered.
  const CHROME_SKIP = '.p-articles-list-item, #cj-grid-root, .cj-skip, .cj-route, .cj-multiline, .p-item-title, [data-original-ja]';
  function collectChromeTargets() {
    const out = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        const p = n.parentElement;
        if (!p || nodeDone.has(n) || nodeFailed.has(n)) return NodeFilter.FILTER_REJECT;
        const v = n.nodeValue.trim();
        if (!v || v.length > 120 || !hasJa(v)) return NodeFilter.FILTER_REJECT;
        if (p.closest(SELECTORS.neverTranslate) || p.closest(CHROME_SKIP)) return NodeFilter.FILTER_REJECT;
        if (isArticlePage() && p.closest('h1')) return NodeFilter.FILTER_REJECT; // handled by collectDetailTargets
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let n;
    while ((n = walker.nextNode())) out.push({ node: n, ja: n.nodeValue.trim() });
    document.querySelectorAll('input[placeholder], textarea[placeholder]').forEach((el) => {
      const v = (el.getAttribute('placeholder') || '').trim();
      if (v && hasJa(v) && el.dataset.cjAttr !== 'true') out.push({ el, attr: 'placeholder', ja: v });
    });
    return out;
  }

  // Text-node targets inside one element (keeps <br> and links intact, safe for React pages).
  function textNodeTargets(root, out) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      if (nodeDone.has(n) || nodeFailed.has(n)) continue;
      const v = n.nodeValue.trim();
      if (v && hasJa(v)) out.push({ node: n, ja: v });
    }
  }

  function collectDetailTargets() {
    const out = [];
    const D = SELECTORS.detail;
    const h1 = document.querySelector(D.h1);
    if (h1) textNodeTargets(h1, out);
    // Description: the longest paragraph outside header/footer/nav.
    let best = null;
    document.querySelectorAll(D.paragraph).forEach((p) => {
      if (p.closest(D.skipAncestors)) return;
      const len = (p.innerText || '').length;
      if (len > 0 && (!best || len > (best.innerText || '').length)) best = p;
    });
    if (best) textNodeTargets(best, out);
    // Table values, names and the rest are picked up by collectChromeTargets().
    return out;
  }

  function addDetailRoute() {
    document.querySelectorAll(SELECTORS.detail.tableRow).forEach((tr) => {
      const cells = tr.querySelectorAll('td, th');
      if (cells.length < 2) return;
      const value = cells[cells.length - 1];
      const st = value.querySelector('a[href*="/s-"]');
      const ar = value.querySelector('a[href*="/a-"]');
      const el = st || ar;
      if (!el) return;
      let r = value.querySelector('.cj-route-detail');
      const dest = el.dataset.originalJa || txt(el);
      if (!r) {
        r = document.createElement('a');
        r.className = 'cj-route cj-route-detail';
        r.target = '_blank';
        r.rel = 'noopener noreferrer';
        r.textContent = '\uD83D\uDDFA\uFE0F Route';
        value.appendChild(r);
      }
      r.href = CJ.routeUrl(dest);
    });
  }

  /* ------------------------ cleanup (master off) ------------------- */
  function cleanup() {
    document.querySelectorAll('.cj-hidden').forEach((el) => {
      el.classList.remove('cj-hidden');
      delete el.dataset.cjHidden;
      delete el.dataset.cjProcessed;
    });
    document.querySelectorAll('.cj-x-native, .cj-route-native, .cj-route-detail, #cj-filter-bar, #cj-search-suggest').forEach((el) => el.remove());
    document.querySelectorAll('.cj-search-host').forEach((el) => el.classList.remove('cj-search-host'));
    if (CJ.takeover) CJ.takeover.teardown();
    undoTranslations();
    undoDictionary();
    document.documentElement.classList.remove('cj-active', 'cj-ui-takeover', 'cj-no-ads', 'cj-hide-filters', 'cj-show-hidden', 'cj-ready');
  }

  /* ----------------------------- run loop -------------------------- */
  let running = false;
  let rerun = false;

  async function run() {
    if (running) { rerun = true; return; }
    running = true;
    try {
      do {
        rerun = false;
        await runOnce();
      } while (rerun);
    } catch (err) {
      console.warn('[Jimoty V2]', err);
      document.documentElement.classList.add('cj-ready');
    } finally {
      running = false;
    }
  }

  async function runOnce() {
    if (!S.master) { cleanup(); return; }
    applyClasses();
    ensureFilterBar();
    ensureSearchSuggest();

    if (S.translate) applyDictionary(); else undoDictionary();

    let targets = [];
    if (isArticlePage()) {
      CJ.hasList = false;
      if (CJ.takeover) CJ.takeover.teardown();
      if (S.translate) targets = collectDetailTargets();
      if (S.transit) addDetailRoute();
      else document.querySelectorAll('.cj-route-detail').forEach((el) => el.remove());
    } else {
      const cards = getCards();
      CJ.hasList = cards.length > 0;
      if (cards.length) {
        const valid = processCards(cards);
        if (S.takeover && CJ.takeover) CJ.takeover.render(valid, CJ.stats);
        else if (CJ.takeover) CJ.takeover.teardown();
        applyClasses();
        if (S.translate) targets = collectListTargets(valid);
      } else {
        if (CJ.takeover) CJ.takeover.teardown();
        applyClasses();
      }
    }
    document.documentElement.classList.add('cj-ready');

    if (S.translate) targets = targets.concat(collectChromeTargets());
    if (S.translate) await translateTargets(targets);
    else { undoTranslations(); setStatus('ok', 'Translation is off.'); }
  }

  let timer = null;
  function schedule(delay) {
    clearTimeout(timer);
    timer = setTimeout(run, delay == null ? 200 : delay);
  }
  CJ.refresh = schedule;

  CJ.setShowHidden = (v) => { CJ.state.showHidden = !!v; applyClasses(); schedule(0); };
  CJ.setView = (v) => { CJ.state.view = v; applyClasses(); schedule(0); };

  /* ------------------------------ boot ----------------------------- */
  async function boot() {
    const stored = await chrome.storage.local.get(null);
    S = Object.assign({}, CJ_DEFAULTS, stored);
    if (!S.dismissed || typeof S.dismissed !== 'object') S.dismissed = {};
    await loadCache();

    // Set root classes immediately (document_start) to prevent flicker.
    if (S.master) {
      const c = document.documentElement.classList;
      c.add('cj-active');
      if (S.removeAds) c.add('cj-no-ads');
      if (S.filtersHidden) c.add('cj-hide-filters');
      if (S.takeover && !isArticlePage()) c.add('cj-ui-takeover');
    }

    if (document.readyState === 'loading') {
      await new Promise((r) => document.addEventListener('DOMContentLoaded', r, { once: true }));
    }
    // Watch for new nodes (lazy loading, React hydration, re-renders).
    const obs = new MutationObserver((muts) => {
      for (const m of muts) {
        if (m.type !== 'childList') continue;
        const target = m.target;
        if (target.nodeType === 1 && target.closest && target.closest('#cj-grid-root')) continue;
        for (const n of m.addedNodes) {
          if (n.nodeType !== 1) continue;
          if (n.id === 'cj-grid-root' || (n.closest && n.closest('#cj-grid-root'))) continue;
          if (typeof n.className === 'string' && n.className.indexOf('cj-') !== -1) continue;
          if (n.hasAttribute && n.hasAttribute('data-original-ja')) continue;
          schedule(isArticlePage() ? 600 : 400);
          return;
        }
      }
    });
    obs.observe(document.body || document.documentElement, { childList: true, subtree: true });

    // React may reset <html class> while hydrating: put our classes back.
    new MutationObserver(() => {
      if (S.master && !document.documentElement.classList.contains('cj-active')) applyClasses();
    }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

    // Listing pages are React apps: wait for hydration, or React undoes our edits.
    if (isArticlePage()) {
      if (document.readyState !== 'complete') await new Promise((r) => window.addEventListener('load', r, { once: true }));
      await new Promise((r) => setTimeout(r, 1000));
    }
    await run();
    if (isArticlePage()) schedule(2500); // one more pass after late hydration
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    let relevant = false;
    for (const key of Object.keys(changes)) {
      if (key === 'translationCache' || key === 'status') continue;
      if (key in CJ_DEFAULTS) {
        S[key] = changes[key].newValue === undefined ? CJ_DEFAULTS[key] : changes[key].newValue;
        relevant = true;
      }
    }
    if (!relevant) return;
    if (!S.dismissed || typeof S.dismissed !== 'object') S.dismissed = {};
    // Settings that affect translation: allow a retry for earlier failures.
    if (['apiKey', 'engine', 'model', 'translate'].some((k) => k in changes)) {
      chromeTranslator = null;
      enJaTranslator = null;
      nodeFailed = new WeakSet();
      statusLast = '';
      document.querySelectorAll('[data-cj-failed]').forEach((el) => delete el.dataset.cjFailed);
    }
    if (!S.master) { cleanup(); return; }
    applyClasses();
    schedule(100);
  });

  boot();
})();
