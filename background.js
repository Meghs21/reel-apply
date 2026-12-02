// Reel Apply: background runner.
// Works through the queued reels one at a time in its own Instagram window:
// follow the creator, post the keyword comment, then wait a random 1–3 minutes.
// Stops at the daily limit, or immediately if Instagram shows "action blocked".

const DEF_SETTINGS = {
  inboxThread: '',      // URL of the chat you send reels to
  dailyCap: 15,
  minDelaySec: 60,
  maxDelaySec: 180,
  alwaysFollow: true,
  fallbackKeyword: '🔥', // used when the caption names no word
  autoMode: false,      // check the chat on a timer and comment on new reels by itself
  autoEveryMin: 30,
  autoDmKeyword: true, // DM the keyword to bots that say "tap below"
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => a + Math.random() * (b - a);
const today = () => new Date().toLocaleDateString('en-CA');

async function getAll() {
  const d = await chrome.storage.local.get(['items', 'settings', 'run', 'otherLinks', 'tapChats']);
  return {
    items: d.items || {},
    settings: { ...DEF_SETTINGS, ...d.settings },
    run: { active: false, job: '', note: '', day: today(), doneToday: 0, blockedUntil: 0, ...d.run },
    otherLinks: d.otherLinks || [],
    tapChats: d.tapChats || [],
  };
}

// All changes go through this queue so the dashboard and the runner never overwrite each other.
let chain = Promise.resolve();
function mutate(fn) {
  const p = chain.then(async () => {
    const all = await getAll();
    if (all.run.day !== today()) { all.run.day = today(); all.run.doneToday = 0; }
    const out = await fn(all);
    await chrome.storage.local.set({ items: all.items, settings: all.settings, run: all.run, otherLinks: all.otherLinks, tapChats: all.tapChats });
    return out;
  });
  chain = p.catch(() => {});
  return p;
}

const setNote = (note, extra = {}) => mutate((a) => { Object.assign(a.run, { note }, extra); });

/* ---------- reel codes ---------- */

const CODE_RE = /instagram\.com\/(?:[A-Za-z0-9._]+\/)?(?:p|reel|reels)\/([A-Za-z0-9_-]{5,})/;
const PATH_RE = /^\/(?:[A-Za-z0-9._]+\/)?(?:p|reel|reels)\/([A-Za-z0-9_-]{5,})/;
function codeOf(s) {
  const m = String(s).match(CODE_RE) || String(s).match(PATH_RE);
  return m ? m[1] : null;
}

function addReels(a, urls, source) {
  let added = 0;
  for (const u of urls) {
    const code = codeOf(u);
    if (!code || a.items[code]) continue;
    a.items[code] = {
      code, url: `https://www.instagram.com/p/${code}/`, addedAt: Date.now(), source,
      status: 'waiting', creator: '', caption: '', keyword: '', note: '', links: [],
    };
    added++;
  }
  return added;
}

/* ---------- the Instagram work window ---------- */

async function workTab(url) {
  const { run } = await getAll();
  if (run.tabId) {
    try {
      const tab = await chrome.tabs.get(run.tabId);
      const win = await chrome.windows.get(tab.windowId);
      if (win.width < 1100 && win.state === 'normal') await chrome.windows.update(win.id, { width: 1280, height: 900 });
      await chrome.tabs.update(run.tabId, { url });
      await waitLoaded(run.tabId);
      return run.tabId;
    } catch { /* closed: open a new one */ }
  }
  // Wide enough for Instagram's desktop layout (the phone layout hides the comment box).
  const win = await chrome.windows.create({ url, focused: false, width: 1280, height: 900 });
  const tabId = win.tabs[0].id;
  await mutate((a) => { a.run.tabId = tabId; });
  await waitLoaded(tabId);
  return tabId;
}

function waitLoaded(tabId) {
  return new Promise((resolve) => {
    const done = () => { chrome.tabs.onUpdated.removeListener(on); clearTimeout(t); setTimeout(resolve, 1500); };
    const on = (id, info) => { if (id === tabId && info.status === 'complete') done(); };
    const t = setTimeout(done, 30000);
    chrome.tabs.onUpdated.addListener(on);
  });
}

// Instagram only draws things (comment box, chat list) while its window is on screen.
async function showWork(tabId) {
  const { windowId } = await chrome.tabs.get(tabId);
  await chrome.windows.update(windowId, { state: 'normal', focused: true, width: 1280, height: 900 });
  await chrome.tabs.update(tabId, { active: true });
}
async function hideWork(tabId) {
  try {
    const { windowId } = await chrome.tabs.get(tabId);
    await chrome.windows.update(windowId, { state: 'minimized' });
  } catch { /* window closed */ }
}

async function ask(tabId, msg) {
  let lastErr = '';
  for (let i = 0; i < 12; i++) {
    try {
      const r = await chrome.tabs.sendMessage(tabId, msg);
      if (r) return r;
      lastErr = 'empty reply';
    } catch (e) {
      lastErr = e?.message || String(e);
      // The page's helper script is missing (e.g. the extension was just reloaded): put it in.
      if (i === 1 || i === 6) {
        await chrome.scripting.executeScript({ target: { tabId }, files: ['pagehook.js'], world: 'MAIN' }).catch(() => {});
        await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] }).catch(() => {});
      }
    }
    await sleep(1000);
  }
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (tab?.url?.includes('/accounts/login')) return { ok: false, why: 'Not logged in to Instagram in Chrome' };
  return { ok: false, why: `The Instagram page did not respond (${lastErr.slice(0, 80)})` };
}

/* ---------- comment & follow runner ---------- */

async function step() {
  const { items, settings, run } = await getAll();
  if (!run.active) return;
  if (run.blockedUntil > Date.now()) {
    return setNote(`Paused: Instagram blocked an action. Try again after ${new Date(run.blockedUntil).toLocaleString()}.`, { active: false });
  }
  if (run.day === today() && run.doneToday >= settings.dailyCap) {
    return setNote(`Daily limit reached (${settings.dailyCap}). The rest wait for tomorrow.`, { active: false });
  }
  const next = Object.values(items).filter((i) => i.status === 'waiting').sort((x, y) => x.addedAt - y.addedAt)[0];
  if (!next) return setNote('All queued reels are done ✓', { active: false, current: '' });

  await setNote(`Working on reel ${next.code}…`, { current: next.code });
  const tabId = await workTab(next.url);
  // Instagram only builds the comment box while the page is actually on screen,
  // so bring the window to the front for this reel, then tuck it away again.
  await showWork(tabId);
  const res = await ask(tabId, {
    type: 'doReel', keyword: next.keywordManual ? next.keyword : '', follow: settings.alwaysFollow,
    fallback: settings.fallbackKeyword || '🔥',
  });
  hideWork(tabId);

  let delay = rand(settings.minDelaySec, settings.maxDelaySec) * 1000;
  await mutate((a) => {
    const it = a.items[next.code];
    if (!it) return;
    if (res.creator) it.creator = res.creator;
    if (res.caption) it.caption = res.caption.slice(0, 600);
    if (res.keyword) it.keyword = res.keyword;
    it.followed = res.followed || it.followed;
    if (res.blocked) {
      it.note = 'Instagram blocked the action';
      a.run.active = false;
      a.run.blockedUntil = Date.now() + 24 * 3600_000;
      a.run.note = 'Stopped: Instagram showed "action blocked". Paused for 24 hours to keep your account safe.';
    } else if (res.ok) {
      it.status = 'commented';
      it.commentedAt = Date.now();
      it.note = res.followed === 'already' ? 'Already following' : '';
      a.run.doneToday++;
    } else {
      it.status = res.skip ? 'skipped' : 'error';
      it.note = res.why || 'Something went wrong';
      delay = rand(5, 12) * 1000; // nothing was posted, so no need for a long wait
    }
    a.run.current = '';
    if (a.run.active) a.run.nextAt = Date.now() + delay;
  });

  const after = await getAll();
  if (res.blocked) notify('Reel Apply stopped', 'Instagram showed "action blocked". Paused for 24 hours.');
  if (after.run.active) chrome.alarms.create('next', { when: Date.now() + delay });
}

chrome.alarms.onAlarm.addListener((al) => {
  if (al.name === 'next') step();
  if (al.name === 'auto') autoCycle();
});

/* ---------- auto mode: check the chat every N minutes, then comment on what's new ---------- */

async function syncAutoAlarm() {
  const { settings } = await getAll();
  await chrome.alarms.clear('auto');
  if (settings.autoMode && settings.inboxThread) {
    chrome.alarms.create('auto', { delayInMinutes: 0.2, periodInMinutes: Math.max(10, settings.autoEveryMin) });
  }
}

async function autoCycle() {
  const { settings, run } = await getAll();
  if (!settings.autoMode || run.active || run.job) return;
  if (run.blockedUntil > Date.now()) return;
  await checkDms();
  await scanReelsChat();
  const after = await getAll();
  const waiting = Object.values(after.items).some((i) => i.status === 'waiting');
  const capped = after.run.day === today() && after.run.doneToday >= after.settings.dailyCap;
  if (!waiting || capped) {
    if (capped && waiting) await setNote(`Auto mode: daily limit reached. New reels wait for tomorrow.`);
    return;
  }
  await mutate((a) => { a.run.active = true; a.run.note = 'Auto mode: new reels found, starting…'; });
  step();
}

chrome.runtime.onStartup.addListener(syncAutoAlarm);
chrome.runtime.onInstalled.addListener(syncAutoAlarm);

function notify(title, message) {
  chrome.notifications.create(`ra-${Date.now()}`, { type: 'basic', iconUrl: 'icon.png', title, message, priority: 2 });
}

/* ---------- collect reels from your chat ---------- */

async function scanReelsChat() {
  const { settings } = await getAll();
  if (!/instagram\.com\/direct\/t\//.test(settings.inboxThread)) return { ok: false, why: 'Set the chat link in Settings first.' };
  await setNote('Reading your reels chat…', { job: 'scan' });
  const { seenCodes = [] } = await chrome.storage.local.get('seenCodes');
  const tabId = await workTab(settings.inboxThread);
  await showWork(tabId);
  // First time: read the whole chat. After that: only until the last reel already seen.
  const res = await ask(tabId, { type: 'scanThread', scrollUp: 150, stopAt: seenCodes });
  hideWork(tabId);
  const codes = (res.reels || []).map(codeOf).filter(Boolean);
  const fresh = codes.filter((c) => !seenCodes.includes(c));
  // Remember every reel seen in the chat, so ones you removed (✕) don't come back.
  await chrome.storage.local.set({ seenCodes: [...new Set([...seenCodes, ...codes])].slice(-5000) });
  const added = await mutate((a) => addReels(a, fresh.map((c) => `https://www.instagram.com/reel/${c}/`), 'chat'));
  const how = res.stopped === 'top' ? 'read the whole chat' : res.stopped === 'seen' ? 'read up to the last reel seen before' : 'stopped at the scroll limit';
  await setNote(res.ok === false ? res.why : `Chat checked (${how}): ${added} new reels queued.`, { job: '' });
  return { ok: true, added };
}

/* ---------- collect links from DMs ---------- */

async function checkDms() {
  const { settings } = await getAll();
  const skip = (settings.inboxThread.match(/\/direct\/t\/(\d+)/) || [])[1] || '';
  await setNote('Checking your DMs for links…', { job: 'dms' });
  let found = 0, chats = 0, taps = 0, tabId = 0;
  const dmQueue = [];
  for (const box of ['https://www.instagram.com/direct/inbox/', 'https://www.instagram.com/direct/requests/']) {
    tabId = await workTab(box);
    await showWork(tabId);
    const res = await ask(tabId, { type: 'scanInbox', max: settings.dmChats || 15, skip });
    if (res.ok === false && !res.results) { await setNote(res.why, { job: '' }); hideWork(tabId); return res; }
    for (const r of res.results || []) {
      chats++;
      const out = await mutate((a) => {
        // Which queued reel is this chat about? Bot DMs link the exact reel ("See post");
        // otherwise fall back to the creator's username.
        const codes = r.bot ? (r.reels || []).map(codeOf).filter(Boolean) : [];
        const user = (r.username || '').toLowerCase();
        let match = Object.values(a.items).filter((i) => codes.includes(i.code));
        if (!match.length) match = Object.values(a.items).filter((i) => user && i.creator && i.creator.toLowerCase() === user);
        match.sort((x, y) => (y.commentedAt || 0) - (x.commentedAt || 0));
        let n = 0, tap = 0;
        for (const url of r.links || []) {
          if (match.length) {
            const it = match[0];
            if (!it.links.includes(url)) { it.links.push(url); n++; }
            if (['commented', 'waiting', 'tap'].includes(it.status)) { it.status = 'link'; it.note = ''; }
          } else if (!a.otherLinks.some((o) => o.url === url)) {
            a.otherLinks.push({ url, username: r.username || '?', thread: r.thread, seenAt: Date.now() });
            n++;
          }
        }
        if (r.needsTap) {
          const targets = match.length ? match.filter((i) => ['commented', 'waiting', 'tap'].includes(i.status)) : [];
          for (const it of targets) {
            it.status = 'tap';
            it.thread = r.thread;
            it.isRequest = !!r.isRequest;
            it.note = r.isRequest ? 'Message request: accept it on your phone, then tap the button' : 'Open the chat on your phone and tap the button';
            if (it.dmSentAt) it.note += ` · keyword DM sent ${new Date(it.dmSentAt).toLocaleString()}`;
            tap++;
            if (a.settings.autoDmKeyword !== false && !it.dmSentAt && !r.isRequest) dmQueue.push({ code: it.code, thread: r.thread, text: /^[A-Za-z0-9#]/.test(it.keyword || '') ? it.keyword : 'Link' });
          }
          if (!targets.length && !(a.tapChats || []).some((t) => t.thread === r.thread)) {
            a.tapChats = [...(a.tapChats || []), { thread: r.thread, username: r.username || '?', isRequest: !!r.isRequest, seenAt: Date.now() }];
            tap++;
          }
        }
        return { n, tap };
      });
      found += out.n;
      taps += out.tap;
    }
  }

  // Many comment bots also answer when you DM them the keyword: send it once per chat.
  let sent = 0;
  for (const q of dmQueue.slice(0, 8)) {
    const { run } = await getAll();
    if (run.blockedUntil > Date.now()) break;
    await setNote(`Sending the keyword DM "${q.text}"… (${sent + 1}/${Math.min(8, dmQueue.length)})`);
    tabId = await workTab(q.thread);
    await showWork(tabId);
    const res = await ask(tabId, { type: 'sendDm', text: q.text });
    await mutate((a) => {
      const it = a.items[q.code];
      if (res.blocked) {
        a.run.blockedUntil = Date.now() + 24 * 3600_000;
        a.run.active = false;
      }
      if (!it) return;
      if (res.ok) { it.dmSentAt = Date.now(); it.note = `Keyword DM "${q.text}" sent. If no link arrives, tap the button on your phone`; }
      else if (res.request) { it.isRequest = true; it.note = res.why; }
      else it.note = `Keyword DM failed: ${res.why || 'unknown'}. Tap the button on your phone`;
    });
    if (res.blocked) { notify('Reel Apply stopped', 'Instagram blocked a message. Paused for 24 hours.'); break; }
    if (res.ok) sent++;
    await sleep(rand(20, 45) * 1000);
  }

  if (tabId) hideWork(tabId);
  const parts = [`Checked ${chats} chats`, `${found} new links`];
  if (taps) parts.push(`${taps} waiting for a tap on your phone`);
  if (sent) parts.push(`${sent} keyword DMs sent`);
  await setNote(parts.join(', ') + '.', { job: '', lastDmCheck: Date.now() });
  return { ok: true, found };
}

/* ---------- messages from the dashboard and Instagram pages ---------- */

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  (async () => {
    switch (msg.type) {
      case 'ping':
        if (msg.note) await setNote(msg.note);
        return null;
      case 'addReels': return { added: await mutate((a) => addReels(a, msg.urls, msg.source || 'manual')) };
      case 'updateItem': return mutate((a) => { if (a.items[msg.code]) Object.assign(a.items[msg.code], msg.patch); });
      case 'removeItem': return mutate((a) => { delete a.items[msg.code]; });
      case 'removeTap': return mutate((a) => { a.tapChats = a.tapChats.filter((t) => t.thread !== msg.thread); });
      case 'removeOther': return mutate((a) => { a.otherLinks = a.otherLinks.filter((o) => o.url !== msg.url); });
      case 'saveSettings':
        await mutate((a) => { a.settings = { ...a.settings, ...msg.settings }; });
        await syncAutoAlarm();
        return { ok: true };
      case 'unblock': return mutate((a) => { a.run.blockedUntil = 0; a.run.note = 'Pause cleared.'; });
      case 'start':
        await mutate((a) => { a.run.active = true; a.run.note = 'Starting…'; });
        step();
        return { ok: true };
      case 'stop':
        await chrome.alarms.clear('next');
        return mutate((a) => { a.run.active = false; a.run.nextAt = 0; a.run.note = 'Stopped.'; });
      case 'scanReelsChat': return scanReelsChat();
      case 'checkDms': return checkDms();
      default: return null;
    }
  })().then(reply, (e) => reply({ ok: false, why: String(e) }));
  return true;
});

chrome.action.onClicked.addListener(async () => {
  const url = chrome.runtime.getURL('dashboard.html');
  const [tab] = await chrome.tabs.query({ url });
  if (tab) { chrome.tabs.update(tab.id, { active: true }); chrome.windows.update(tab.windowId, { focused: true }); }
  else chrome.tabs.create({ url });
});
