// Reel Apply dashboard. Reads everything from chrome.storage; changes go through the background.
const $ = (id) => document.getElementById(id);
const send = (msg) => chrome.runtime.sendMessage(msg);
const LABEL = { waiting: 'Waiting', commented: 'Commented', tap: '📱 Tap on phone', link: 'Link received', applied: 'Applied', skipped: 'Skipped', error: 'Error' };

function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e[k] = v;
  }
  for (const k of kids.flat()) if (k != null) e.append(k);
  return e;
}
const safeHref = (u) => (/^https?:\/\//i.test(u) ? u : '#');

let state = null;
let settingsFilled = false;
let nextAuto = 0;

async function load() {
  nextAuto = (await chrome.alarms.get('auto'))?.scheduledTime || 0;
  const d = await chrome.storage.local.get(['items', 'settings', 'run', 'otherLinks', 'tapChats']);
  state = {
    items: Object.values(d.items || {}).sort((a, b) => b.addedAt - a.addedAt),
    settings: d.settings || {},
    run: d.run || {},
    otherLinks: d.otherLinks || [],
    tapChats: d.tapChats || [],
  };
  render();
}

function render() {
  const { items, run, otherLinks } = state;

  const count = (s) => items.filter((i) => i.status === s).length;
  $('counts').replaceChildren(
    ...['waiting', 'commented', 'tap', 'link', 'applied'].map((s) => el('span', {}, `${LABEL[s]}: ${count(s)}`)),
    el('span', {}, `Today: ${run.day === new Date().toLocaleDateString('en-CA') ? run.doneToday || 0 : 0}/${state.settings.dailyCap || 15}`),
  );

  $('note').textContent = run.note || 'Ready.';
  const subs = [];
  if (run.active && run.nextAt > Date.now()) subs.push(`Next reel in ${Math.max(0, Math.round((run.nextAt - Date.now()) / 1000))} s`);
  if (run.blockedUntil > Date.now()) subs.push(`Paused until ${new Date(run.blockedUntil).toLocaleString()}`);
  if (state.settings.autoMode) subs.push(nextAuto ? `🤖 Auto mode on · next chat check ${new Date(nextAuto).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : '🤖 Auto mode on');
  $('sub').textContent = subs.join(' · ');
  $('start').hidden = !!run.active;
  $('stop').hidden = !run.active;
  $('start').disabled = !count('waiting') || run.blockedUntil > Date.now();
  $('scan').disabled = $('dms').disabled = !!run.job || !!run.active;

  $('empty').hidden = items.length > 0;
  $('rows').replaceChildren(...items.map(row));

  const withLinks = items.filter((i) => i.links?.length);
  $('linkList').replaceChildren(...(withLinks.length
    ? withLinks.flatMap((i) => i.links.map((u) => el('li', {},
        el('a', { href: safeHref(u), target: '_blank', rel: 'noopener' }, u),
        el('span', {}, `@${i.creator || '?'}`),
        el('span', { class: `chip ${i.status}` }, LABEL[i.status]))))
    : [el('li', {}, el('span', {}, 'No links yet. After commenting, wait for the DMs, then press “Check DMs for links”.'))]));

  $('otherList').replaceChildren(...otherLinks.map((o) => el('li', {},
    el('a', { href: safeHref(o.url), target: '_blank', rel: 'noopener' }, o.url),
    el('span', {}, `@${o.username}`),
    el('button', { class: 'small', onclick: () => send({ type: 'removeOther', url: o.url }) }, '✕'))));

  // Chats where a bot says "tap below": the button only exists in the phone app.
  const tapItems = items.filter((i) => i.status === 'tap');
  const tapRows = [
    ...tapItems.map((i) => el('li', {},
      el('span', {}, `@${i.creator || '?'}`),
      el('a', { href: safeHref(i.thread || ''), target: '_blank', rel: 'noopener' }, i.isRequest ? 'Message request: Accept, then tap' : 'Open chat, tap the button'),
      i.dmSentAt ? el('span', {}, '✉️ keyword DM sent') : null,
      el('button', { class: 'small', onclick: () => send({ type: 'updateItem', code: i.code, patch: { status: 'commented', note: 'Tapped on phone, waiting for the link' } }) }, 'I tapped it'))),
    ...state.tapChats.map((t) => el('li', {},
      el('span', {}, `@${t.username}`),
      el('a', { href: safeHref(t.thread), target: '_blank', rel: 'noopener' }, t.isRequest ? 'Message request: Accept, then tap' : 'Open chat, tap the button'),
      el('button', { class: 'small', onclick: () => send({ type: 'removeTap', thread: t.thread }) }, 'Done'))),
  ];
  $('tapCard').hidden = tapRows.length === 0;
  $('tapList').replaceChildren(...tapRows);

  if (!settingsFilled && state.settings) fillSettings();
}

function row(i) {
  const kw = el('input', { class: 'kw', value: i.keyword || '', placeholder: 'auto', title: 'Word to comment (empty = read it from the caption)' });
  kw.addEventListener('change', () => send({ type: 'updateItem', code: i.code, patch: { keyword: kw.value.trim(), keywordManual: !!kw.value.trim() } }));
  const acts = [];
  if (i.status === 'skipped' || i.status === 'error') acts.push(el('button', { class: 'small', onclick: () => send({ type: 'updateItem', code: i.code, patch: { status: 'waiting', note: '' } }) }, 'Retry'));
  if (i.status === 'link') acts.push(el('button', { class: 'small', onclick: () => send({ type: 'updateItem', code: i.code, patch: { status: 'applied' } }) }, 'Mark applied'));
  acts.push(el('button', { class: 'small', title: 'Remove', onclick: () => send({ type: 'removeItem', code: i.code }) }, '✕'));
  return el('tr', {},
    el('td', {}, el('a', { href: i.url, target: '_blank', rel: 'noopener' }, i.code), i.caption ? el('div', { class: 'cap', title: i.caption }, i.caption) : null),
    el('td', {}, i.creator ? `@${i.creator}` : '—'),
    el('td', {}, kw),
    el('td', {}, el('span', { class: `chip ${i.status}` }, LABEL[i.status] || i.status), i.note ? el('div', { class: 'note' }, i.note) : null),
    el('td', {}, i.links?.length ? String(i.links.length) : '—'),
    el('td', {}, el('div', { class: 'acts' }, acts)),
  );
}

function fillSettings() {
  const s = { inboxThread: '', dailyCap: 15, minDelaySec: 60, maxDelaySec: 180, alwaysFollow: true, fallbackKeyword: '🔥', autoMode: false, autoEveryMin: 30, autoDmKeyword: true, ...state.settings };
  const f = $('settings');
  for (const [k, v] of Object.entries(s)) {
    const input = f.elements[k];
    if (!input) continue;
    if (input.type === 'checkbox') input.checked = !!v; else input.value = v;
  }
  settingsFilled = true;
}

function exportData() {
  return {
    exportedAt: new Date().toISOString(),
    note: 'Application links collected by Reel Apply. Fill forms; the user ticks consent and submits.',
    links: state.items.filter((i) => i.links?.length && i.status !== 'applied').flatMap((i) => i.links.map((url) => ({
      url, creator: i.creator, reel: i.url, caption: i.caption, status: i.status,
    }))),
    otherLinks: state.otherLinks,
  };
}

$('start').onclick = () => send({ type: 'start' });
$('stop').onclick = () => send({ type: 'stop' });
$('scan').onclick = async () => {
  const r = await send({ type: 'scanReelsChat' });
  if (r && r.ok === false) alert(r.why);
};
$('dms').onclick = () => send({ type: 'checkDms' });

$('add').onsubmit = async (e) => {
  e.preventDefault();
  const urls = $('addUrls').value.split(/[\s,]+/).filter(Boolean);
  const r = await send({ type: 'addReels', urls, source: 'pasted' });
  $('addUrls').value = '';
  $('addUrls').placeholder = `${r?.added || 0} added. Paste more…`;
};

$('settings').onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target.elements;
  let min = Math.max(30, +f.minDelaySec.value || 60);
  let max = Math.max(min, +f.maxDelaySec.value || 180);
  await send({ type: 'saveSettings', settings: {
    inboxThread: f.inboxThread.value.trim(),
    dailyCap: Math.min(40, Math.max(1, +f.dailyCap.value || 15)),
    minDelaySec: min, maxDelaySec: max,
    alwaysFollow: f.alwaysFollow.checked,
    fallbackKeyword: f.fallbackKeyword.value.trim(),
    autoMode: f.autoMode.checked,
    autoEveryMin: Math.min(720, Math.max(10, +f.autoEveryMin.value || 30)),
    autoDmKeyword: f.autoDmKeyword.checked,
  } });
  settingsFilled = false;
  $('saved').textContent = 'Saved ✓';
  setTimeout(() => { $('saved').textContent = ''; }, 2000);
};

$('copy').onclick = async () => {
  await navigator.clipboard.writeText(JSON.stringify(exportData(), null, 2));
  $('copy').textContent = '✓ Copied';
  setTimeout(() => { $('copy').textContent = '📋 Copy'; }, 1500);
};
$('export').onclick = () => {
  const blob = new Blob([JSON.stringify(exportData(), null, 2)], { type: 'application/json' });
  const a = el('a', { href: URL.createObjectURL(blob), download: 'reel-apply-links.json' });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

chrome.storage.onChanged.addListener((_c, area) => { if (area === 'local') load(); });
setInterval(() => { if (state?.run.active) render(); }, 1000);
load();
