// Reel Apply: runs on instagram.com pages.
// Does what the background runner asks (follow + comment on a reel, read a DM chat),
// and adds a small "+ Queue" button on reel/post pages.
(() => {
  if (window.__reelApply) return;
  window.__reelApply = true;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const jitter = (a, b) => sleep(a + Math.random() * (b - a));
  const visible = (el) => !!el && el.getClientRects().length > 0;
  async function waitFor(fn, timeout = 15000, step = 300) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const v = fn();
      if (v) return v;
      await sleep(step);
    }
    return null;
  }
  const clickables = (root = document) =>
    [...root.querySelectorAll('button, div[role="button"], a[role="button"], span[role="button"]')].filter(visible);
  const byText = (re, root) => clickables(root).filter((b) => re.test((b.innerText || b.textContent || '').trim()));

  const BLOCK_RE = /try again later|action blocked|we restrict certain activity|couldn.?t post comment|temporarily blocked|we limit how often|suspicious activity/i;
  function blocked() {
    return [...document.querySelectorAll('[role="dialog"], [role="alert"], [role="status"]')]
      .some((d) => visible(d) && BLOCK_RE.test(d.innerText || ''));
  }

  /* ---------- reading a reel ---------- */

  const NOT_USERS = new Set(['explore', 'reels', 'direct', 'accounts', 'p', 'reel', 'stories', 'about', 'legal', 'developer', 'web']);
  const profileOf = (href) => {
    const m = (href || '').match(/^(?:https:\/\/www\.instagram\.com)?\/([A-Za-z0-9._]{1,30})\/?$/);
    return m && !NOT_USERS.has(m[1].toLowerCase()) ? m[1] : '';
  };

  function reelInfo() {
    const meta = document.querySelector('meta[property="og:description"]')?.content
      || document.querySelector('meta[name="description"]')?.content || '';
    // e.g. 1,234 likes, 56 comments - someuser on March 3, 2026: "Comment APPLY for the link".
    let creator = (meta.match(/-\s*([A-Za-z0-9._]+)\s+on\s/) || [])[1] || '';
    let caption = (meta.match(/:\s*["“]([\s\S]*)["”]\.?\s*$/) || [])[1] || '';
    const root = document.querySelector('main') || document;
    const h1 = root.querySelector('h1');
    if (h1 && (h1.innerText || '').length > caption.length) caption = h1.innerText;
    if (!creator) {
      const a = [...root.querySelectorAll('header a[href], a[href]')].find((x) => profileOf(x.getAttribute('href')) && visible(x));
      creator = a ? profileOf(a.getAttribute('href')) : '';
    }
    return { creator, caption: caption.trim() };
  }

  const STOP = new Set(['below', 'down', 'your', 'the', 'a', 'an', 'me', 'it', 'and', 'for', 'to', 'on', 'in', 'this',
    'that', 'with', 'word', 'us', 'here', 'now', 'if', 'you', 'or', 'my', 'any', 'keyword', 'comment', 'comments',
    'get', 'and', 'i', 'we', 'will', 'more', 'info', 'details', 'dm', 'box', 'section', 'anything', 'something', 'is', 'are']);
  function findKeyword(text) {
    // 1) An explicit word: "Comment APPLY", "type 'JOB'", "comment the word GOOGLE", "drop a comment with REFERRAL"
    const re = /\b(?:comment|type|drop|write|reply|say)\b\s*(?:(?:the|a|with|word|below|down|us|in|comments?|section|box)\s+)*[:\-–]?\s*["“”'‘’`*_]*([A-Za-z0-9#][A-Za-z0-9#_-]{1,24})["“”'‘’`*_]*/gi;
    for (const m of text.matchAll(re)) {
      const w = m[1];
      if (!STOP.has(w.toLowerCase())) return w;
    }
    // 2) "Comment for link" / "comment to get the link" / "comment and I'll DM you the link" → comment "Link"
    if (/\bcomment\b[^.!?\n]{0,40}\blinks?\b/i.test(text)) return 'Link';
    // 3) "Comment for details / info / form"
    const m = text.match(/\bcomment\b\s+(?:for|to\s+get)\s+(?:the\s+)?(details|info|form|pdf|apply|job|referral)\b/i);
    if (m) return m[1][0].toUpperCase() + m[1].slice(1).toLowerCase();
    return '';
  }

  /* ---------- follow + comment ---------- */

  async function follow() {
    const root = document.querySelector('main') || document;
    await waitFor(() => byText(/^(follow|following|requested)$/i, root).length, 8000);
    if (byText(/^(following|requested)$/i, root).length && !byText(/^follow$/i, root).length) return 'already';
    const b = byText(/^follow$/i, root)[0];
    if (!b) return 'not found';
    b.click();
    const r = await waitFor(() => (blocked() ? 'blocked' : byText(/^(following|requested)$/i, root).length ? 'yes' : null), 8000);
    return r || 'unsure';
  }

  function commentBox() {
    const all = [...document.querySelectorAll('textarea, [contenteditable="true"], [role="textbox"]')].filter(visible);
    return all.find((t) => /comment/i.test(`${t.getAttribute('aria-label') || ''} ${t.getAttribute('placeholder') || ''} ${t.getAttribute('aria-placeholder') || ''}`))
      || all.find((t) => t.tagName === 'TEXTAREA' && !t.closest('[role="dialog"] [aria-label*="Search" i]'));
  }

  function commentsOff() {
    return /comments on this post have been (limited|turned off)|commenting has been turned off/i.test(document.querySelector('main')?.innerText || '');
  }

  async function comment(text) {
    let box = await waitFor(commentBox, 8000);
    if (!box) {
      // Click the speech-bubble icon to open the comment box.
      for (const icon of document.querySelectorAll('svg[aria-label="Comment"], svg[aria-label="comment"]')) {
        const b = icon.closest('button, div[role="button"], a');
        if (b && visible(b)) { b.click(); break; }
      }
      box = await waitFor(commentBox, 8000);
    }
    if (!box) {
      if (commentsOff()) return { ok: false, skip: true, why: 'The creator turned comments off on this reel' };
      const n = document.querySelectorAll('textarea').length;
      return { ok: false, why: `Comment box not found (page ${innerWidth}px wide, ${n} text boxes, ${location.pathname})` };
    }

    // Instagram swaps the comment box for a new element once it is clicked or typed in,
    // so always look it up again instead of keeping the old one.
    const valueOf = (b) => (b ? (b.value ?? b.innerText ?? '') : '').trim();
    box.scrollIntoView({ block: 'center' });
    box.click();
    box.focus();
    await jitter(500, 1100);
    box = commentBox() || box;
    box.focus();
    for (const ch of text) {
      const cur = commentBox();
      if (cur && document.activeElement !== cur) cur.focus();
      document.execCommand('insertText', false, ch);
      await jitter(70, 190);
    }
    await jitter(400, 800);
    box = commentBox();
    if (valueOf(box) !== text) {
      // Typing was lost: clear and put the whole word in at once.
      box?.focus();
      if (box?.select) box.select();
      document.execCommand('insertText', false, text);
      await sleep(600);
      box = commentBox();
    }
    if (valueOf(box) !== text) return { ok: false, why: `Could not type the comment (box shows "${valueOf(box).slice(0, 30)}")` };
    await jitter(500, 1200);

    const postBtn = () => {
      const b = commentBox();
      const form = b?.closest('form');
      return (form && byText(/^post$/i, form)[0]) || byText(/^post$/i)[0];
    };
    const post = await waitFor(postBtn, 5000);
    if (post) {
      const o = { bubbles: true, cancelable: true, view: window };
      post.dispatchEvent(new PointerEvent('pointerdown', o));
      post.dispatchEvent(new MouseEvent('mousedown', o));
      post.dispatchEvent(new PointerEvent('pointerup', o));
      post.dispatchEvent(new MouseEvent('mouseup', o));
      post.click();
    } else {
      commentBox()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
    }

    let r = await waitFor(() => (blocked() ? 'blocked' : valueOf(commentBox()) === '' ? 'ok' : null), 12000);
    if (!r && valueOf(commentBox()) === text) {
      // Still sitting in the box: try pressing Enter once.
      const b = commentBox();
      b?.focus();
      b?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
      r = await waitFor(() => (blocked() ? 'blocked' : valueOf(commentBox()) === '' ? 'ok' : null), 8000);
    }
    if (r === 'blocked') return { ok: false, blocked: true };
    if (r === 'ok') return { ok: true };
    return { ok: false, why: `Typed "${text}" but Instagram did not post it (Post button ${post ? 'clicked' : 'not found'})` };
  }

  async function doReel({ keyword, follow: wantFollow, fallback }) {
    if (/\/accounts\/login/.test(location.pathname)) return { ok: false, why: 'Not logged in to Instagram' };
    await waitFor(() => document.querySelector('main article, main h1, main textarea'), 15000);
    await jitter(1500, 3500); // look at the reel for a moment, like a person would
    if (blocked()) return { ok: false, blocked: true };
    const info = reelInfo();
    const word = keyword || findKeyword(info.caption) || fallback;
    if (!word) return { ok: false, skip: true, why: 'No comment word found in the caption. Set one and retry.', ...info };

    let followed = '';
    if (wantFollow) {
      followed = await follow();
      if (followed === 'blocked') return { ok: false, blocked: true, ...info, keyword: word };
      await jitter(1200, 2800);
    }
    const c = await comment(word);
    return { ...c, ...info, keyword: word, followed };
  }

  /* ---------- DMs ---------- */
  // Instagram's chat list has no links: each chat is a clickable row. So we click
  // the rows one by one (like a person would) and read each chat as it opens.

  const COMPOSER = 'main textarea, main [contenteditable="true"][role="textbox"], main div[contenteditable="true"]';

  function threadRows(root) {
    const scope = root || document.querySelector('main') || document;
    return [...scope.querySelectorAll('div[role="button"]')].filter((r) => {
      if (!visible(r) || !r.querySelector('img')) return false;
      const lines = (r.innerText || '').split('\n').filter((s) => s.trim()).length;
      const b = r.getBoundingClientRect();
      return lines >= 2 && b.width > 200 && b.height >= 48 && b.height <= 120;
    });
  }

  /** The column that holds the chat list (so we can ignore its previews when reading a chat). */
  function listBox(rows) {
    if (rows.length < 2) return null;
    let c = rows[0].parentElement;
    while (c && !rows.every((r) => c.contains(r))) c = c.parentElement;
    const composer = document.querySelector(COMPOSER);
    if (!c || c === document.querySelector('main') || (composer && c.contains(composer))) return null;
    return c;
  }

  function scrollList(list) {
    let s = list;
    while (s && !(s.scrollHeight > s.clientHeight + 20)) s = s.parentElement;
    if (s && s !== document.documentElement) s.scrollTop += 450;
  }

  const SKIP_HOST = /(^|\.)(instagram\.com|cdninstagram\.com|fbcdn\.net|facebook\.com|fb\.me)$/i;
  function cleanLink(href) {
    try {
      let u = new URL(href, location.origin);
      if (/^l\.instagram\.com$/i.test(u.hostname) && u.searchParams.get('u')) u = new URL(u.searchParams.get('u'));
      if (!/^https?:$/.test(u.protocol) || SKIP_HOST.test(u.hostname)) return null;
      return u.href;
    } catch { return null; }
  }

  /** Reads the open chat: who it's with, shared reels, and outside links. Ignores the chat list column. */
  function collectThread(exclude) {
    const main = document.querySelector('main') || document.body;
    const outside = (e) => !exclude || !exclude.contains(e);
    const reels = new Set();
    const links = new Set();
    let username = '';
    for (const a of main.querySelectorAll('a[href]')) {
      if (!outside(a)) continue;
      const h = a.getAttribute('href');
      if (/\/(p|reel|reels)\/[A-Za-z0-9_-]{5,}/.test(h)) reels.add(new URL(h, location.origin).href);
      else if (!username && profileOf(h)) username = profileOf(h);
      else { const l = cleanLink(h); if (l) links.add(l); }
    }
    // Shared reel cards (labelled by pagehook.js with their reel code).
    for (const c of main.querySelectorAll('[data-ra-code]')) {
      if (outside(c)) reels.add(`https://www.instagram.com/reel/${c.getAttribute('data-ra-code')}/`);
    }
    const texts = [];
    for (const t of main.querySelectorAll('[dir="auto"]')) {
      if (!outside(t)) continue;
      texts.push(t.innerText || '');
      for (const m of (t.innerText || '').matchAll(/https?:\/\/[^\s"'<>]+/g)) {
        const l = cleanLink(m[0].replace(/[).,!?…]+$/, ''));
        if (l) links.add(l);
      }
    }
    // Comment-bot DMs say "… messaged you about a comment that you made on their post. See post".
    const all = texts.join('\n');
    const bot = /messaged you about a comment (that )?you made/i.test(all);
    // "Tap below and I'll send you access": the button only exists in the phone app.
    const needsTap = bot && !links.size
      && /\b(tap|click|press|hit)\b[^.\n]{0,40}\b(below|here|button|link)\b|\bbelow\b[^.\n]{0,20}\b(button|link)\b/i.test(all);
    const isRequest = /accept message request from/i.test(all);
    return { username, reels: [...reels], links: [...links], bot, needsTap, isRequest };
  }

  /** Types a message into the open chat and sends it. */
  function messageBox() {
    return [...document.querySelectorAll('main [contenteditable="true"][role="textbox"], main div[contenteditable="true"], main textarea')]
      .filter(visible).find((b) => !/comment/i.test(b.getAttribute('aria-label') || ''));
  }
  async function sendDm({ text }) {
    if (/accept message request from/i.test(document.querySelector('main')?.innerText || '')) {
      return { ok: false, request: true, why: 'Message request: accept it on your phone first' };
    }
    let box = await waitFor(messageBox, 10000);
    if (!box) return { ok: false, why: 'No message box in this chat' };
    await jitter(1500, 3000);
    box.click();
    box.focus();
    await jitter(400, 900);
    for (const ch of text) {
      const cur = messageBox();
      if (cur && document.activeElement !== cur) cur.focus();
      document.execCommand('insertText', false, ch);
      await jitter(80, 200);
    }
    await jitter(500, 1000);
    box = messageBox();
    const val = (box?.value ?? box?.innerText ?? '').trim();
    if (val !== text) return { ok: false, why: `Could not type the message (box shows "${val.slice(0, 30)}")` };
    const send = byText(/^send$/i)[0]
      || [...document.querySelectorAll('main [aria-label="Send" i]')].map((e) => e.closest('[role="button"], button') || e).find(visible);
    if (send) send.click();
    else box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
    const r = await waitFor(() => (blocked() ? 'blocked' : ((messageBox()?.value ?? messageBox()?.innerText ?? '').trim() === '' ? 'ok' : null)), 10000);
    if (r === 'blocked') return { ok: false, blocked: true };
    return r === 'ok' ? { ok: true } : { ok: false, why: 'Message did not send' };
  }

  const ping = (note) => chrome.runtime.sendMessage({ type: 'ping', note }).catch(() => {});

  /** Opened directly at /direct/t/<id>/: read this one chat (scrolling up to load older messages). */
  async function scanThread({ scrollUp = 0, stopAt = [] }) {
    const known = new Set(stopAt);
    const codeOf = (u) => (u.match(/\/(?:p|reel|reels)\/([A-Za-z0-9_-]{5,})/) || [])[1];
    if (/\/accounts\/login/.test(location.pathname)) return { ok: false, why: 'Not logged in to Instagram' };
    await waitFor(() => document.querySelector(COMPOSER), 15000);
    await sleep(2000);
    const list = listBox(threadRows());
    const all = { reels: new Set(), links: new Set(), username: '' };
    const add = () => {
      const r = collectThread(list);
      r.reels.forEach((x) => all.reels.add(x));
      r.links.forEach((x) => all.links.add(x));
      all.username ||= r.username;
    };
    add();
    // The messages area: the scrollable box around a message (not the chat list).
    const main = document.querySelector('main') || document.body;
    const scrollable = (el) => el.scrollHeight > el.clientHeight + 50 && /(auto|scroll)/.test(getComputedStyle(el).overflowY);
    let sc = null;
    const msg = [...main.querySelectorAll('[data-ra-code], [role="article"], [role="row"]')].find((e) => !list || !list.contains(e));
    for (let e = msg; e && e !== main && !sc; e = e.parentElement) if (scrollable(e)) sc = e;
    if (!sc) {
      for (const el of main.querySelectorAll('div')) {
        if (list && list.contains(el)) continue;
        if (scrollable(el) && (!sc || el.scrollHeight > sc.scrollHeight)) sc = el;
      }
    }
    // Scroll up until we reach a reel we've already seen (everything older was read before),
    // or the very start of the chat.
    const reachedKnown = () => known.size > 0 && [...all.reels].some((u) => known.has(codeOf(u)));
    let stuck = 0;
    let stopped = reachedKnown() ? 'seen' : '';
    for (let i = 0; i < scrollUp && sc && !stopped; i++) {
      const before = [sc.scrollHeight, sc.scrollTop];
      // Newest messages sit at the bottom; in a reversed column "up" means a negative scrollTop.
      sc.scrollTop = getComputedStyle(sc).flexDirection === 'column-reverse' ? -sc.scrollHeight : 0;
      const fresh = [...all.reels].filter((u) => !known.has(codeOf(u))).length;
      ping(`Reading the chat… ${fresh} new reels so far`);
      await jitter(1800, 2800);
      add();
      if (reachedKnown()) stopped = 'seen';
      else if (sc.scrollHeight === before[0] && Math.abs(sc.scrollTop - before[1]) < 5) { if (++stuck >= 3) stopped = 'top'; }
      else stuck = 0;
    }
    return { ok: true, username: all.username, reels: [...all.reels], links: [...all.links], stopped: stopped || 'limit' };
  }

  /** On the inbox (or requests) page: open the top chats one by one and read each. */
  async function scanInbox({ max = 15, skip = '' }) {
    if (/\/accounts\/login/.test(location.pathname)) return { ok: false, why: 'Not logged in to Instagram' };
    await waitFor(() => threadRows().length, 15000);
    await sleep(1200);
    const list = listBox(threadRows());
    const results = [];
    const seen = new Set();
    for (let i = 0; i < max; i++) {
      let rows = threadRows(list || undefined);
      if (i >= rows.length) {
        if (list) scrollList(list);
        await sleep(1800);
        rows = threadRows(list || undefined);
        if (i >= rows.length) break;
      }
      const before = location.pathname;
      rows[i].scrollIntoView({ block: 'nearest' });
      rows[i].click();
      const id = await waitFor(() => {
        const m = location.pathname.match(/\/direct\/t\/(\d+)/);
        return m && location.pathname !== before ? m[1] : null;
      }, 8000);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      if (id === skip) continue;
      ping(`Checking DMs… chat ${i + 1}`);
      await waitFor(() => document.querySelector(COMPOSER), 8000);
      await jitter(1500, 2600);
      results.push({ thread: `https://www.instagram.com/direct/t/${id}/`, ...collectThread(list) });
    }
    return { ok: true, results };
  }

  /* ---------- messages ---------- */

  chrome.runtime.onMessage.addListener((msg, _s, reply) => {
    const run = {
      doReel: () => doReel(msg),
      scanInbox: () => scanInbox(msg),
      scanThread: () => scanThread(msg),
      sendDm: () => sendDm(msg),
    }[msg.type];
    if (!run) return false;
    // Keep the background awake during long jobs.
    const keep = setInterval(() => ping(), 10000);
    run().then(reply, (e) => reply({ ok: false, why: String(e) })).finally(() => clearInterval(keep));
    return true;
  });

  /* ---------- "+ Queue" button on reel pages ---------- */

  let btn;
  function syncButton() {
    const onReel = /^\/(?:[A-Za-z0-9._]+\/)?(p|reel|reels)\/[A-Za-z0-9_-]{5,}/.test(location.pathname);
    if (!onReel) { btn?.remove(); btn = null; return; }
    if (btn) return;
    btn = document.createElement('button');
    btn.textContent = '+ Queue for Reel Apply';
    Object.assign(btn.style, {
      position: 'fixed', left: '16px', bottom: '16px', zIndex: 2147483647, padding: '8px 14px',
      borderRadius: '999px', border: '0', background: '#7c5cff', color: '#fff', font: '600 13px system-ui',
      boxShadow: '0 4px 14px rgba(0,0,0,.35)', cursor: 'pointer',
    });
    btn.onclick = async () => {
      const r = await chrome.runtime.sendMessage({ type: 'addReels', urls: [location.href], source: 'button' });
      btn.textContent = r?.added ? '✓ Queued' : '✓ Already queued';
    };
    document.body.append(btn);
  }
  let last = '';
  setInterval(() => { if (location.pathname !== last) { last = location.pathname; btn?.remove(); btn = null; } syncButton(); }, 1000);
})();
