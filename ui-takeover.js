/* Jimoty V2 - Phase 2: Search Results UI Takeover.
   Reads the native list into plain objects and mounts a card grid.
   The native list is only hidden by CSS (class .cj-native-list), never removed,
   so switching to "Original" or turning the extension off restores it. */

(() => {
  'use strict';
  if (!/^jmty\.jp$/i.test(location.hostname)) return;

  const CJ = (window.CJ = window.CJ || {});
  const ROOT_ID = 'cj-grid-root';
  const REASON_TAG = { dismissed: 'Dismissed', closed: 'Closed', price: 'Price', shop: 'Shop', blacklist: 'Keyword', old: 'Old' };

  /* ---------- tiny DOM helper (textContent only, no innerHTML) ---------- */
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
        else el.setAttribute(k, v === true ? '' : v);
      }
    }
    for (const kid of kids.flat()) {
      if (kid === null || kid === undefined || kid === false) continue;
      el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }

  /* ---------- data extraction: DOM card -> plain object ---------- */
  function normalize(d) {
    const SEL = CJ.SELECTORS;
    const img = CJ.qa(d.li, SEL.image);
    const imageUrl = img ? img.getAttribute('src') || img.getAttribute('data-src') || '' : '';
    const raw = d.priceRaw || '';
    const isFree = /無料/.test(raw) || /^[¥￥]?\s*0\s*円?$/.test(raw.replace(/,/g, '')) || /^0\s*円/.test(raw);
    let priceText = raw;
    const m = raw.replace(/\s/g, '').match(/^([\d,]+)円/);
    if (isFree) priceText = '\u00A50';
    else if (m) priceText = '\u00A5' + m[1];
    const info = CJ.dateInfo(d.historyText);
    return {
      id: d.id,
      url: d.url,
      imageUrl,
      priceText,
      isFree,
      titleJa: d.titleJa,
      locationText: [d.area, d.station].filter(Boolean).join(' \u00B7 '),
      dateText: info.label,
      dateTooltip: info.tooltip || '',
      isClosed: CJ.CONFIG.statusWords.some((w) => d.statusText.includes(w)),
      dest: d.dest,
      reason: d.reason
    };
  }

  /* ---------- pieces ---------- */
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

  function summary(stats) {
    let t = 'Showing ' + plural(stats.visible, 'listing', 'listings');
    if (stats.hiddenCount) {
      const r = stats.reasons;
      const parts = [];
      if (r.closed) parts.push(r.closed + ' closed');
      if (r.price) parts.push(r.price + ' outside price');
      if (r.shop) parts.push(r.shop + ' shops');
      if (r.old) parts.push(r.old + ' older than ' + stats.days + ' days');
      if (r.blacklist) parts.push(r.blacklist + ' blacklisted');
      if (r.dismissed) parts.push(r.dismissed + ' dismissed');
      t += ' \u2014 ' + stats.hiddenCount + ' hidden: ' + parts.join(', ');
    }
    return t;
  }

  function buildBar(stats) {
    const showHidden = CJ.state.showHidden;
    const view = CJ.state.view;
    const S = CJ.settings();
    const hasSearchArea = !!document.getElementById('search_area');
    const filtersHidden = !!S.filtersHidden;
    return h('div', { class: 'cj-bar' },
      h('div', { class: 'cj-bar-text', text: summary(stats) }),
      h('div', { class: 'cj-bar-actions' },
        hasSearchArea
          ? h('button', {
              type: 'button',
              class: 'cj-btn' + (filtersHidden ? ' cj-btn-on' : ''),
              'aria-pressed': String(filtersHidden),
              text: filtersHidden ? 'Show Filters' : 'Hide Filters',
              onclick: () => CJ.setFiltersHidden(!filtersHidden)
            })
          : null,
        stats.hiddenCount
          ? h('button', {
              type: 'button',
              class: 'cj-btn' + (showHidden ? ' cj-btn-on' : ''),
              'aria-pressed': String(showHidden),
              text: showHidden ? 'Hide hidden' : 'Show Hidden',
              onclick: () => CJ.setShowHidden(!showHidden)
            })
          : null,
        h('div', { class: 'cj-seg', role: 'group', 'aria-label': 'View' },
          h('button', { type: 'button', class: 'cj-seg-btn' + (view === 'grid' ? ' cj-seg-on' : ''), text: 'Grid', onclick: () => CJ.setView('grid') }),
          h('button', { type: 'button', class: 'cj-seg-btn' + (view === 'original' ? ' cj-seg-on' : ''), text: 'Original', onclick: () => CJ.setView('original') })
        )
      )
    );
  }

  function buildCard(c, S) {
    const hidden = !!c.reason;
    const imgBox = h('a', { class: 'cj-card-img', href: c.url });
    if (c.imageUrl) {
      const img = h('img', { src: c.imageUrl, alt: '', loading: 'lazy', decoding: 'async' });
      img.addEventListener('load', () => imgBox.classList.add('cj-loaded'));
      img.addEventListener('error', () => imgBox.classList.add('cj-noimg'));
      imgBox.append(img);
      if (img.complete && img.naturalWidth) imgBox.classList.add('cj-loaded');
    } else imgBox.classList.add('cj-noimg');

    const tagText = hidden ? REASON_TAG[c.reason] : c.isClosed ? 'Closed' : '';
    if (tagText) imgBox.append(h('span', { class: 'cj-tag', text: tagText }));
    if (S.blacklistOn) {
      imgBox.append(h('button', {
        type: 'button',
        class: 'cj-x',
        title: 'Hide this listing',
        'aria-label': 'Hide this listing',
        text: '\u2715',
        onclick: (e) => { e.preventDefault(); e.stopPropagation(); CJ.dismiss(c.id); }
      }));
    }

    const price = c.isFree
      ? h('span', { class: 'cj-free', text: 'FREE' })
      : h('span', Object.assign({ text: c.priceText }, /[\u3040-\u30ff\u4e00-\u9fff]/.test(c.priceText) ? { 'data-cj-t': '1' } : {}));

    const hasRoute = S.transit && c.dest;
    const meta = (c.locationText || c.dateText || hasRoute)
      ? h('div', { class: 'cj-meta' },
          c.locationText ? h('div', { class: 'cj-meta-loc', 'data-cj-t': '1', text: c.locationText }) : null,
          (c.dateText || hasRoute)
            ? h('div', { class: 'cj-meta-row' },
                c.dateText ? h('span', { class: 'cj-date', title: c.dateTooltip || null, text: c.dateText }) : h('span'),
                hasRoute
                  ? h('a', { class: 'cj-route', href: CJ.routeUrl(c.dest), target: '_blank', rel: 'noopener noreferrer', text: '\uD83D\uDDFA\uFE0F Route' })
                  : null
              )
            : null
        )
      : null;

    return h('div', { class: 'cj-card' + (hidden ? ' cj-card-hidden' : ''), 'data-id': c.id },
      imgBox,
      h('div', { class: 'cj-card-body' },
        h('div', { class: 'cj-price' }, price),
        h('a', { class: 'cj-card-title', href: c.url, 'data-cj-t': '1', text: c.titleJa }),
        meta
      )
    );
  }

  function buildEmpty(stats) {
    return h('div', { class: 'cj-empty' },
      h('div', { class: 'cj-empty-icon', text: '\uD83E\uDDF9' }),
      h('h3', { text: 'All ' + stats.total + ' listings on this page were hidden by your filters' }),
      h('p', { text: summary(stats).replace(/^Showing 0 listings \u2014 /, '') }),
      h('button', { type: 'button', class: 'cj-btn cj-btn-primary', text: 'Show Hidden Listings', onclick: () => CJ.setShowHidden(true) })
    );
  }

  /* ---------- public API ---------- */
  function render(cards, stats) {
    const S = CJ.settings();
    if (!cards.length) { teardown(); return; }

    const parents = Array.from(new Set(cards.map((d) => d.li.parentElement).filter(Boolean)));
    parents.forEach((p) => p.classList.add('cj-native-list'));

    let root = document.getElementById(ROOT_ID);
    if (!root) {
      root = h('div', { id: ROOT_ID });
      parents[0].parentElement.insertBefore(root, parents[0]);
    }

    const view = CJ.state.view;
    const showHidden = CJ.state.showHidden;
    const sig = JSON.stringify([
      view, showHidden, !!S.filtersHidden, !!document.getElementById('search_area'), S.transit, S.blacklistOn, S.homeAddress, stats.days,
      cards.map((d) => d.id + ':' + (d.reason || '') + ':' + d.historyText)
    ]);
    if (root.dataset.sig === sig) return; // nothing changed: keep translated text
    root.dataset.sig = sig;
    root.textContent = '';

    root.append(buildBar(stats));
    if (view !== 'grid') return;

    const items = cards.filter((d) => showHidden || !d.reason).map(normalize);
    if (!items.length) {
      root.append(buildEmpty(stats));
      return;
    }
    const grid = h('div', { class: 'cj-grid' });
    items.forEach((c) => grid.append(buildCard(c, S)));
    root.append(grid);
  }

  function teardown() {
    const root = document.getElementById(ROOT_ID);
    if (root) root.remove();
    document.querySelectorAll('.cj-native-list').forEach((el) => el.classList.remove('cj-native-list'));
  }

  CJ.takeover = { render, teardown };
})();
