import { write, readAll, STORES } from './db.js';
import { toXlsx } from './xlsx.js';
import { toIcs } from './ics.js';

const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const view = $('#view'), sheet = $('#sheet'), askBox = $('#ask');
let data = Object.fromEntries(STORES.map(s => [s, []]));
let tab = 'calendar', toastTimer;

const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const pad = n => String(n).padStart(2, '0');
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
const keyOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayKey = () => keyOf(new Date());
const at = k => new Date(k + 'T12:00');
const shift = (k, n) => { const d = at(k); d.setDate(d.getDate() + n); return keyOf(d); };
const shiftMonth = (m, n) => { const [y, mo] = m.split('-').map(Number), d = new Date(y, mo - 1 + n, 1, 12); return keyOf(d).slice(0, 7); };
const daysIn = m => { const [y, mo] = m.split('-').map(Number); return new Date(y, mo, 0).getDate(); };
const monthName = (m, o = { month: 'long', year: 'numeric' }) => at(m + '-01').toLocaleDateString('en-US', o);
const longDate = k => at(k).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
const shortDate = k => at(k).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const clock = t => new Date(`2000-01-01T${t}`).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const monthClass = k => 'm' + Number(k.slice(5, 7));
let day = todayKey(), month = day.slice(0, 7), spendMonth = month, lastDay = day;

const svg = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const CHECK = svg('M4 13l5 5L20 6'), BACK = svg('M15 5l-7 7 7 7'), NEXT = svg('M9 5l7 7-7 7'), PLUS = svg('M12 5v14M5 12h14'), CLOSE = svg('M6 6l12 12M18 6L6 18'), STAR = svg('M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z'), BELL = svg('M6 10a6 6 0 1112 0c0 6 2 7 2 7H4s2-1 2-7M10 21h4');

// Settings
const CURRENCIES = { '₹': 'en-IN', '$': 'en-US', '£': 'en-GB', '€': 'en-IE' };
const pref = (k, d) => localStorage.getItem('exp-tracker-' + k) || d;
const setPref = (k, v) => localStorage.setItem('exp-tracker-' + k, v);
const currency = () => { const c = pref('currency', /-IN$/i.test(navigator.language) ? '₹' : /-GB$/i.test(navigator.language) ? '£' : '$'); return CURRENCIES[c] ? c : '$'; };
const weekStart = () => Number(pref('week', '0')) === 1 ? 1 : 0;
// Amounts are whole cents, so totals never drift.
const money = c => currency() + (c / 100).toLocaleString(CURRENCIES[currency()], { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
function compact(c) {
  const n = c / 100;
  if (n < 0.5) return '<1';
  if (n < 999.5) return String(Math.round(n));
  const f = (v, u) => (v < 10 ? String(Math.round(v * 10) / 10) : String(Math.round(v))) + u;
  return n < 999500 ? f(n / 1e3, 'k') : f(n / 1e6, 'm');
}
function parseAmount(s) {
  let v = s.replace(/[\s₹$£€]/g, '');
  if (/^\d+,\d{1,2}$/.test(v)) v = v.replace(',', '.');
  else if (/^\d{1,3}(,\d{2,3})+(\.\d{0,2})?$/.test(v)) v = v.replace(/,/g, '');
  if (!/^(\d+\.?\d{0,2}|\.\d{1,2})$/.test(v)) return null;
  const c = Math.round(Number(v) * 100);
  return c > 0 && c <= 1e11 ? c : null;
}

async function refresh() { data = await readAll(); }
async function save(ops) {
  try { await write(ops); await refresh(); render(); return true; }
  catch (e) { console.error(e); toast('Could not save. Free up iPhone storage and try again.'); return false; }
}
function toast(msg, label, fn) {
  const t = $('#toast');
  t.innerHTML = `<span>${esc(msg)}</span>${label ? `<button>${esc(label)}</button>` : ''}`;
  if (label) t.querySelector('button').onclick = () => { t.className = ''; fn(); };
  t.className = 'on';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = ''; }, label ? 8000 : 3000);
}
const undo = fn => ['Undo', fn];
const sheetTop = t => `<div class="sheettop"><h1>${esc(t)}</h1><button type="button" class="icon" id="cancel" aria-label="Close">${CLOSE}</button></div>`;
function showSheet() { if (!sheet.open) sheet.showModal(); sheet.scrollTop = 0; $('#cancel').onclick = () => sheet.close(); }
// Resolves to the chosen option's index, or -1.
function choose(title, text, options) {
  askBox.innerHTML = `<h1>${esc(title)}</h1><p class="soft">${esc(text)}</p>${options.map((o, i) => `<button class="action quiet danger" data-i="${i}">${esc(o)}</button>`).join('')}<button class="action quiet" data-i="-1">Cancel</button>`;
  return new Promise(ok => {
    let pick = -1;
    askBox.querySelectorAll('button').forEach(b => { b.onclick = () => { pick = Number(b.dataset.i); askBox.close(); }; });
    askBox.onclose = () => ok(pick);
    askBox.showModal();
  });
}

// Tasks
const REPEATS = { none: 'Never', daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly', yearly: 'Yearly' };
const EARLY = { 0: 'On time', 10: '10 min before', 30: '30 min before', 60: '1 hour before', 1440: '1 day before' };
function occurs(t, k) {
  if (k < t.date || t.skip.includes(k)) return false;
  if (k === t.date) return true;
  if (t.repeat === 'none') return false;
  if (t.repeat === 'daily') return true;
  if (t.repeat === 'weekly') return at(k).getDay() === at(t.date).getDay();
  // Dates that a month does not have fall on its last day.
  const same = Number(k.slice(8)) === Math.min(Number(t.date.slice(8)), daysIn(k.slice(0, 7)));
  return same && (t.repeat === 'monthly' || k.slice(5, 7) === t.date.slice(5, 7));
}
const isDone = (t, k) => t.done.includes(k);
const tasksOn = k => data.tasks.filter(t => occurs(t, k)).sort((a, b) => isDone(a, k) - isDone(b, k) || b.star - a.star || (a.time || '99').localeCompare(b.time || '99') || a.created - b.created);
const carried = () => data.tasks.filter(t => t.repeat === 'none' && t.date < todayKey() && t.date >= shift(todayKey(), -30) && !isDone(t, t.date)).sort((a, b) => b.star - a.star || a.date.localeCompare(b.date));
const spentOn = k => data.expenses.filter(e => e.date === k).sort((a, b) => a.created - b.created);
const total = l => l.reduce((n, e) => n + e.cents, 0);

function render() {
  document.body.className = monthClass(tab === 'spending' ? spendMonth : tab === 'calendar' ? month : todayKey());
  $$('nav button').forEach(b => b.dataset.tab === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  ({ calendar: renderCalendar, spending: renderSpending, settings: renderSettings })[tab]();
}
const touch = () => navigator.maxTouchPoints > 1;
const standalone = () => navigator.standalone || matchMedia('(display-mode: standalone)').matches;
const installNotice = () => !standalone() && /iPhone|iPad|Macintosh.*Mobile/.test(navigator.userAgent) ? '<p class="notice">Before you add anything: tap Share, then Add to Home Screen, and use the app from its icon.</p>' : '';

const meta = (t, extra) => [[extra, t.time && clock(t.time), t.repeat !== 'none' && 'repeats ' + REPEATS[t.repeat].toLowerCase()].filter(Boolean).join(', '), t.note].filter(Boolean).map(x => `<span>${esc(x[0].toUpperCase() + x.slice(1))}</span>`).join('<br>');
const taskRow = (t, k, extra = '') => `<div class="row ${t.star ? 'major' : ''} ${isDone(t, k) ? 'done' : ''}"><button class="tick" role="checkbox" aria-checked="${isDone(t, k)}" aria-label="${esc(t.title)}" data-tick="${esc(t.id)}" data-k="${k}"><i>${CHECK}</i></button><button class="what" data-task="${esc(t.id)}" data-k="${k}"><b>${esc(t.title)}</b>${meta(t, extra)}</button>${t.star ? `<span class="star" role="img" aria-label="Major">${STAR}</span>` : ''}${extra ? `<button class="small" data-move="${esc(t.id)}">Do today</button>` : ''}</div>`;
const spendRow = e => `<button class="row" data-exp="${esc(e.id)}"><span class="what"><b>${esc(e.what)}</b></span><span class="num">${money(e.cents)}</span></button>`;
function bindRows() {
  $$('[data-tick]').forEach(b => {
    b.onclick = async () => {
      const t = data.tasks.find(x => x.id === b.dataset.tick), k = b.dataset.k;
      const done = isDone(t, k) ? t.done.filter(x => x !== k) : [...t.done, k];
      if (await save([['tasks', 'put', { ...t, done }]])) $(`[data-tick="${t.id}"][data-k="${k}"]`)?.focus({ preventScroll: true });
    };
  });
  $$('[data-task]').forEach(b => { b.onclick = () => openTask(data.tasks.find(t => t.id === b.dataset.task), b.dataset.k); });
  $$('[data-exp]').forEach(b => { b.onclick = () => openExpense(data.expenses.find(e => e.id === b.dataset.exp)); });
  $$('[data-move]').forEach(b => {
    b.onclick = async () => {
      const t = data.tasks.find(x => x.id === b.dataset.move);
      if (await save([['tasks', 'put', { ...t, date: todayKey() }]])) toast('Moved to today', ...undo(() => save([['tasks', 'put', t]])));
    };
  });
}

function renderCalendar() {
  const today = todayKey(), n = daysIn(month), ws = weekStart();
  const lead = (at(month + '-01').getDay() - ws + 7) % 7;
  const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const cells = Array.from({ length: n }, (_, i) => {
    const k = `${month}-${pad(i + 1)}`, ts = tasksOn(k), open = ts.filter(t => !isDone(t, k)), sum = total(spentOn(k));
    const label = `${longDate(k)}${k === today ? ', today' : ''}${open.length ? `, ${open.length} to do` : ''}${sum ? `, ${money(sum)} spent` : ''}`;
    return `<button class="day ${k === today ? 'now' : ''} ${at(k).getDay() === 0 && k !== day ? 'sun' : ''}" data-day="${k}" aria-pressed="${k === day}" aria-label="${esc(label)}" ${i ? '' : `style="grid-column:${lead + 1}"`}>${i + 1}<span class="dots">${open.slice(0, 3).map(t => `<i class="${t.star ? 'late' : ''}"></i>`).join('')}</span>${sum ? `<small>${esc(compact(sum))}</small>` : ''}</button>`;
  }).join('');
  const ts = tasksOn(day), left = ts.filter(t => !isDone(t, day)).length, ex = spentOn(day), old = day === today ? carried() : [];
  const rel = { [shift(today, -1)]: 'Yesterday', [today]: 'Today', [shift(today, 1)]: 'Tomorrow' }[day];
  view.innerHTML = `<section class="month" id="cal" aria-label="Calendar"><div>
    <div class="mtop"><h1>${monthName(month, { month: 'long' })}<small>${month.slice(0, 4)}</small></h1>${day !== today || month !== today.slice(0, 7) ? '<button class="today" id="today">Today</button>' : ''}<button class="icon" id="prev" aria-label="Previous month">${BACK}</button><button class="icon" id="next" aria-label="Next month">${NEXT}</button></div>
    <div class="grid" aria-hidden="true">${names.map((_, i) => names[(i + ws) % 7]).map(d => `<span class="wd ${d === 'Sun' ? 'sun' : ''}">${d}</span>`).join('')}</div><div class="grid">${cells}</div></div></section>
    <div class="dayview">${installNotice()}<div class="dayhead"><h1>${longDate(day)}</h1>${rel ? `<span class="soft">${rel}</span>` : ''}</div>
    <div class="sec"><h2>To do</h2><span class="soft">${ts.length ? (left ? `${left} left` : 'All done') : ''}</span><button class="add" id="addt" aria-label="Add a to-do">${PLUS}To-do</button></div>${ts.map(t => taskRow(t, day)).join('') || '<p class="soft empty">Nothing planned.</p>'}
    ${old.length ? `<div class="sec"><h2>From earlier days</h2><span class="soft">${old.length} left</span></div>${old.map(t => taskRow(t, t.date, shortDate(t.date))).join('')}` : ''}
    <div class="sec"><h2>Spent</h2><b>${ex.length ? money(total(ex)) : ''}</b><button class="add" id="adde" aria-label="Add an expense">${PLUS}Expense</button></div>${ex.map(spendRow).join('') || '<p class="soft empty">No expenses.</p>'}</div>`;
  $$('[data-day]').forEach(b => { b.onclick = () => { const y = view.scrollTop; day = b.dataset.day; render(); view.scrollTop = y; $(`[data-day="${day}"]`).focus({ preventScroll: true }); }; });
  const go = n => {
    month = shiftMonth(month, n);
    day = month === todayKey().slice(0, 7) ? todayKey() : month + '-01';
    render();
  };
  $('#prev').onclick = () => { go(-1); $('#prev').focus(); };
  $('#next').onclick = () => { go(1); $('#next').focus(); };
  if ($('#today')) $('#today').onclick = () => { day = todayKey(); month = day.slice(0, 7); render(); };
  let x0, y0;
  $('#cal').ontouchstart = e => { x0 = e.touches.length === 1 ? e.touches[0].clientX : null; y0 = e.touches[0].clientY; };
  $('#cal').ontouchend = e => {
    if (x0 == null) return;
    const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0;
    if (Math.abs(dx) > 55 && Math.abs(dx) > 2 * Math.abs(dy)) { e.preventDefault(); go(dx < 0 ? 1 : -1); }
  };
  $('#addt').onclick = () => openTask(null, day);
  $('#adde').onclick = () => openExpense(null, day);
  bindRows();
}

const ready = () => sheet.querySelectorAll('input:not([type=date]):not([type=time])').forEach(i => { i.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); i.blur(); } }); });

function openTask(t, k) {
  let star = t?.star || false, repeat = t?.repeat || 'none', busy = false;
  sheet.innerHTML = `<form novalidate>${sheetTop(t ? 'Edit to-do' : 'New to-do')}
    <label>What do you need to do?<input id="title" maxlength="120" value="${esc(t?.title || '')}" autocomplete="off"></label><p class="err" id="err" role="alert"></p>
    <button type="button" class="toggle" id="star" aria-pressed="${star}"><span>Major to-do</span>${STAR}</button>
    <div class="two"><label>${t && t.repeat !== 'none' ? 'Starts' : 'Date'}<input id="date" type="date" value="${t?.date || k}"></label><div><div class="label">Time</div><button type="button" class="small" id="addtime">Add a time</button><div class="timebox" id="timebox"><input id="time" type="time" aria-label="Time" value="${t?.time || ''}"><button type="button" class="icon" id="notime" aria-label="Remove the time">${CLOSE}</button></div></div></div>
    <div id="early"><label>iPhone alert<select id="earlysel">${Object.entries(EARLY).map(([m, n]) => `<option value="${m}" ${Number(m) === (t?.early || 0) ? 'selected' : ''}>${n}</option>`).join('')}</select></label></div>
    <div class="label">Repeat</div><div class="seg tight">${Object.entries(REPEATS).map(([r, n]) => `<button type="button" data-rep="${r}" aria-pressed="${r === repeat}">${n}</button>`).join('')}</div>
    <label>Note (optional)<textarea id="note" maxlength="1000">${esc(t?.note || '')}</textarea></label>
    ${t && t.repeat !== 'none' ? '<p class="soft">Changes apply to every repeat.</p>' : ''}<button class="action">Save to-do</button>
    ${t?.time ? `<button type="button" class="action quiet" id="alert">${BELL}Add alert to iPhone Calendar</button>` : ''}
    ${t ? '<button type="button" class="action quiet danger" id="del">Delete to-do</button>' : ''}</form>`;
  const sync = () => { const on = !!$('#time').value; $('#addtime').hidden = on; $('#timebox').hidden = $('#early').hidden = !on; if ($('#alert')) $('#alert').hidden = !$('#time').value; };
  sync();
  $('#time').onchange = sync;
  $('#addtime').onclick = () => {
    // The next full hour today, or 9:00 on another day.
    const h = $('#date').value === todayKey() ? Math.min(23, new Date().getHours() + 1) : 9;
    $('#time').value = pad(h) + ':00';
    sync();
    $('#time').focus();
  };
  $('#notime').onclick = () => { $('#time').value = ''; sync(); $('#addtime').focus(); };
  $('#star').onclick = () => { star = !star; $('#star').setAttribute('aria-pressed', star); };
  $$('#sheet [data-rep]').forEach(b => { b.onclick = () => { repeat = b.dataset.rep; $$('#sheet [data-rep]').forEach(x => x.setAttribute('aria-pressed', x === b)); }; });
  showSheet();
  ready();
  if (!t) $('#title').focus();
  const bad = (msg, f) => { $('#err').textContent = msg; $(f).focus(); return null; };
  const read = () => {
    const title = $('#title').value.trim(), date = $('#date').value, time = $('#time').value || null;
    if (!title) return bad('Enter what you need to do.', '#title');
    if (!date) return bad('Choose a date.', '#date');
    let done = t?.done || [];
    // A one-off task keeps its tick when its date moves.
    if (t && t.repeat === 'none' && repeat === 'none' && done.includes(t.date)) done = [date];
    return { id: t?.id || uid(), created: t?.created || Date.now(), title, date, time, early: time ? Number($('#earlysel').value) : 0, repeat, star, note: $('#note').value.trim(), done, skip: repeat === 'none' ? [] : t?.skip || [] };
  };
  sheet.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    if (busy) return;
    const n = read();
    if (!n) return;
    busy = true;
    const ok = await save([['tasks', 'put', n]]);
    busy = false;
    if (!ok) return;
    sheet.close();
    const timing = !t || ['title', 'date', 'time', 'early', 'repeat', 'note'].some(f => t[f] !== n[f]);
    if (n.time && timing) toast(t ? 'Saved. Update the alert too?' : 'To-do saved', 'Add iPhone alert', () => sendAlerts([n]));
    else toast('To-do saved');
  };
  // Shares first, inside the tap, because iOS only opens the share sheet during one.
  if ($('#alert')) $('#alert').onclick = () => { const n = read(); if (!n) return; if (!n.time) return; sendAlerts([n]); save([['tasks', 'put', n]]).then(ok => { if (ok) sheet.close(); }); };
  if (t) $('#del').onclick = async () => {
    const back = () => save([['tasks', 'put', t]]);
    if (t.repeat === 'none') {
      if (await save([['tasks', 'delete', t.id]])) { sheet.close(); toast('To-do deleted', ...undo(back)); }
      return;
    }
    const pick = await choose(`Delete ${t.title}?`, 'An alert already in iPhone Calendar must be deleted there.', [`Only ${shortDate(k)}`, 'Every repeat']);
    if (pick < 0) return;
    if (await save([pick ? ['tasks', 'delete', t.id] : ['tasks', 'put', { ...t, skip: [...t.skip, k] }]])) { sheet.close(); toast('To-do deleted', ...undo(back)); }
  };
}
const sendAlerts = list => share(toIcs(list), list.length === 1 ? 'Reminder.ics' : 'Reminders.ics');

function openExpense(x, k) {
  let busy = false;
  const recent = [...new Set([...data.expenses].sort((a, b) => b.created - a.created).map(e => e.what))].slice(0, 6);
  sheet.innerHTML = `<form novalidate>${sheetTop(x ? 'Edit expense' : 'New expense')}
    <div class="amount"><b>${currency()}</b><input id="amount" inputmode="decimal" placeholder="0" aria-label="Amount paid" autocomplete="off" maxlength="16" value="${x ? String(x.cents / 100) : ''}"></div>
    <label>What was it for?<input id="what" maxlength="80" value="${esc(x?.what || '')}" autocomplete="off"></label>
    ${!x && recent.length ? `<div class="seg" aria-label="Recent">${recent.map((r, i) => `<button type="button" data-rec="${i}">${esc(r)}</button>`).join('')}</div>` : ''}
    <label>Date<input id="date" type="date" value="${x?.date || k}"></label>
    <p class="err" id="err" role="alert"></p><button class="action">Save expense</button>${x ? '<button type="button" class="action quiet danger" id="del">Delete expense</button>' : ''}</form>`;
  showSheet();
  ready();
  $$('[data-rec]').forEach(b => { b.onclick = () => { $('#what').value = recent[b.dataset.rec]; $('#err').textContent = ''; }; });
  if (!x) $('#amount').focus();
  const bad = (msg, f) => { $('#err').textContent = msg; $(f).focus(); };
  sheet.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    if (busy) return;
    const cents = parseAmount($('#amount').value), what = $('#what').value.trim(), date = $('#date').value;
    if (cents === null) return bad('Enter the amount, such as 250 or 99.50.', '#amount');
    if (!what) return bad('Enter what it was for.', '#what');
    if (!date) return bad('Choose a date.', '#date');
    busy = true;
    const ok = await save([['expenses', 'put', { id: x?.id || uid(), created: x?.created || Date.now(), date, what, cents }]]);
    busy = false;
    if (ok) { sheet.close(); toast('Expense saved'); }
  };
  if (x) $('#del').onclick = async () => { if (await save([['expenses', 'delete', x.id]])) { sheet.close(); toast('Expense deleted', ...undo(() => save([['expenses', 'put', x]]))); } };
}

function renderSpending() {
  const list = data.expenses.filter(e => e.date.startsWith(spendMonth)), days = [...new Set(list.map(e => e.date))].sort().reverse();
  const before = total(data.expenses.filter(e => e.date.startsWith(shiftMonth(spendMonth, -1)))), name = monthName(spendMonth);
  view.innerHTML = `<section class="month"><div><div class="mtop"><h1>${monthName(spendMonth, { month: 'long' })}<small>${spendMonth.slice(0, 4)}</small></h1><button class="icon" id="prev" aria-label="Previous month">${BACK}</button><button class="icon" id="next" aria-label="Next month">${NEXT}</button></div>
    <p class="total">${money(total(list))}</p><p class="cmp">${before ? `${monthName(shiftMonth(spendMonth, -1), { month: 'long' })} was ${money(before)}` : 'Spent this month'}</p></div></section>
    <div class="dayview"><div class="bar"><button class="add" id="adde">${PLUS}Expense</button><button class="small" id="export" ${list.length ? '' : 'disabled'}>Export to Excel</button></div>
    ${days.map(k => `<div class="sec"><h2>${longDate(k)}</h2><b>${money(total(spentOn(k)))}</b></div>${spentOn(k).map(spendRow).join('')}`).join('') || '<p class="soft empty">No expenses in this month.</p>'}</div>`;
  const go = n => { spendMonth = shiftMonth(spendMonth, n); view.scrollTo(0, 0); render(); };
  $('#prev').onclick = () => { go(-1); $('#prev').focus(); };
  $('#next').onclick = () => { go(1); $('#next').focus(); };
  $('#adde').onclick = () => openExpense(null, spendMonth === todayKey().slice(0, 7) ? todayKey() : spendMonth + '-01');
  $('#export').onclick = () => {
    if (!list.length) return toast('There are no expenses to export in this month.');
    const rows = list.sort((a, b) => a.date.localeCompare(b.date) || a.created - b.created).map(e => [e.date, e.what, e.cents / 100]);
    share(toXlsx([{ name, title: `Expenses, ${name}`, cols: [['Date', 14, 'date'], ['Description', 44, 'text'], [`Amount (${currency()})`, 18, 'decimal']], rows, total: 2 }]), `Expenses ${name}.xlsx`);
  };
  bindRows();
}

function renderSettings() {
  view.innerHTML = `<div class="page"><h1>Settings</h1>
    <h2>Currency</h2><div class="seg">${Object.keys(CURRENCIES).map(c => `<button data-cur="${c}" aria-pressed="${c === currency()}">${c}</button>`).join('')}</div>
    <h2>Week starts on</h2><div class="seg"><button data-week="0" aria-pressed="${weekStart() === 0}">Sunday</button><button data-week="1" aria-pressed="${weekStart() === 1}">Monday</button></div>
    <h2>iPhone alerts</h2><p class="soft">Your iPhone rings for reminders that you add to Apple Calendar. If you change or delete one here, change it in Calendar too.</p><button class="action quiet" id="all">${BELL}Add all upcoming alerts</button>
    <h2>Backup</h2><p class="soft">Everything is stored only on this phone. Deleting the app can delete it, so save a backup to iCloud Drive each month.</p>
    <button class="action quiet" id="backup">Save a backup</button><button class="action quiet" id="restore">Restore a backup</button><input id="file" type="file" accept=".json,application/json" hidden></div>`;
  $$('[data-cur]').forEach(b => { b.onclick = () => { setPref('currency', b.dataset.cur); render(); }; });
  $$('[data-week]').forEach(b => { b.onclick = () => { setPref('week', b.dataset.week); render(); }; });
  $('#all').onclick = () => {
    const now = new Date(), list = data.tasks.filter(t => t.time && (t.repeat !== 'none' || (!isDone(t, t.date) && new Date(`${t.date}T${t.time}`) > now)));
    if (!list.length) return toast('Add a to-do with a time first.');
    sendAlerts(list);
  };
  $('#backup').onclick = () => share(new Blob([JSON.stringify({ app: 'daybook', version: 1, currency: currency(), ...data })], { type: 'application/json' }), `Daybook_backup_${todayKey()}.json`);
  $('#restore').onclick = () => $('#file').click();
  $('#file').onchange = e => restore(e.target.files[0]);
}

async function restore(file) {
  let clean, cur;
  try {
    const d = JSON.parse(await file.text());
    const must = ok => { if (!ok) throw new Error('invalid backup'); };
    const text = (v, max) => { must(typeof v === 'string' && v.length <= max); return v; };
    const dayKey = v => { must(/^\d{4}-\d\d-\d\d$/.test(v) && !isNaN(at(v)) && keyOf(at(v)) === v); return v; };
    const num = v => { must(Number.isFinite(v)); return v; };
    const id = v => { must(/^[a-z0-9]{1,40}$/.test(v)); return v; };
    must(d.app === 'daybook');
    cur = CURRENCIES[d.currency] ? d.currency : null;
    clean = {
      tasks: d.tasks.map(t => {
        must(t.time === null || /^([01]\d|2[0-3]):[0-5]\d$/.test(t.time));
        must(Object.hasOwn(REPEATS, t.repeat) && Object.hasOwn(EARLY, t.early));
        return { id: id(t.id), created: num(t.created), title: text(t.title, 200), date: dayKey(t.date), time: t.time, early: Number(t.early), repeat: t.repeat, star: t.star === true, note: text(t.note, 2000), done: t.done.map(dayKey), skip: t.skip.map(dayKey) };
      }),
      expenses: d.expenses.map(e => { must(Number.isInteger(e.cents) && e.cents > 0 && e.cents <= 1e11); return { id: id(e.id), created: num(e.created), date: dayKey(e.date), what: text(e.what, 200), cents: e.cents }; }),
    };
  } catch (e) { console.warn(e); return toast('That file is not a Daybook backup.'); }
  if (cur && !data.expenses.length) setPref('currency', cur);
  if (await save(STORES.flatMap(s => clean[s].filter(x => !data[s].some(y => y.id === x.id)).map(x => [s, 'put', x])))) toast('Backup restored');
}

async function share(blob, filename) {
  const file = new File([blob], filename, { type: blob.type });
  if (touch() && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); } catch (e) { if (e.name !== 'AbortError') toast('Could not open the share sheet. Tap the button again.'); }
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

$$('nav button').forEach(b => { b.onclick = () => { if (tab === b.dataset.tab && tab === 'calendar') { day = todayKey(); month = day.slice(0, 7); } tab = b.dataset.tab; view.scrollTo(0, 0); render(); }; });
document.addEventListener('input', e => { const m = e.target.closest('form')?.querySelector('.err'); if (m) m.textContent = ''; });
document.addEventListener('visibilitychange', () => {
  const now = todayKey();
  if (document.visibilityState !== 'visible' || now === lastDay) return;
  if (day === lastDay) { day = now; month = now.slice(0, 7); }
  if (spendMonth === lastDay.slice(0, 7)) spendMonth = now.slice(0, 7);
  lastDay = now;
  if (!sheet.open) render();
});
refresh().then(render, e => { console.error(e); view.innerHTML = '<div class="page"><h1>Your data could not be opened</h1><p>Close the app fully and open it again. If you are in Private Browsing, turn it off.</p></div>'; });
navigator.storage?.persist?.().catch(() => {});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(console.error);
