import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, onAuthStateChanged, signOut } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, collection, doc, setDoc, deleteDoc, onSnapshot, writeBatch, terminate, clearIndexedDbPersistence } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';
import { firebaseConfig, WORKER_URL } from './config.js';

/* ---------- 基本工具 ---------- */
const CAUSES = [
  { k: 'vocab', n: '生字片語', tip: '多是生字片語卡住：把片語整句放進卡片，造句一定要用到它。不建議單獨背單字表。' },
  { k: 'link', n: '連音弱讀', tip: '多是連音弱讀卡住：增加 shadowing（跟讀），同一句慢速跟讀三次、再用正常速度跟讀，比多背單字有效。' },
  { k: 'speed', n: '語速太快', tip: '多是語速卡住：先用 0.75 倍速把整段聽懂，再逐步加快到 1.0；也可以多用「聽音辨句」複習。' },
  { k: 'chunk', n: '組不起來', tip: '多是字都懂但組不起來：練習「意群斷句」，在補充欄用 / 標出句子的停頓，再聽一次。' },
  { k: 'accent', n: '口音', tip: '多是口音卡住：固定聽同一位主持人一陣子，耳朵習慣後再換別的口音。' }];
const IV = [1, 3, 7, 14, 30, 60];
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const ds = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => ds(new Date());
const addDays = (s, n) => { const [y, m, d] = s.split('-').map(Number); return ds(new Date(y, m - 1, d + n)); };
const cName = k => (CAUSES.find(c => c.k === k) || {}).n || k;
const newId = () => 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
function toast(t) { const el = $('#toast'); el.textContent = t; el.classList.add('on'); clearTimeout(toast.h); toast.h = setTimeout(() => el.classList.remove('on'), 2400); }

/* 波形圖 */
{ let p = ''; for (let i = 0; i < 120; i++) { const h = 4 + Math.abs(Math.sin(i * .37) * Math.cos(i * .11)) * 26; const hot = i > 70 && i < 84; p += `<rect x="${i * 5}" y="${(34 - h) / 2}" width="3" height="${h}" rx="1.5" fill="${hot ? '#c6f432' : '#7d5a93'}"/>`; } $('#wave').innerHTML = p; }

/* ---------- Firebase ---------- */
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
const BOOK = 'books/main';
const cardsCol = collection(db, BOOK + '/cards');
const logCol = collection(db, BOOK + '/log');
const membersCol = collection(db, BOOK + '/members');

/* ---------- 狀態 ---------- */
let me = null;              // Firebase user
let members = new Map();    // uid -> {name, ctx}
let cards = new Map();      // id -> card
let log = new Map();        // uid|date -> {uid,d,added,reviewed}
let viewUid = null;         // 正在看誰的筆記
let unsubs = [];
let membersLoaded = false;

const isMine = () => me && viewUid === me.uid;
const nameOf = uid => String(members.get(uid)?.name || '（未命名）');
const cardsOf = uid => [...cards.values()].filter(c => c.uid === uid);
const viewCards = () => cardsOf(viewUid);
const logOf = (uid, d) => log.get(uid + '|' + d);

/* ---------- 畫面切換 ---------- */
const GATES = ['login', 'denied', 'name'];
const VIEWS = ['add', 'review', 'list', 'stats'];
function showGate(g) {
  GATES.forEach(x => $('#g-' + x).hidden = x !== g);
  const inApp = !g;
  $('#tabs').hidden = !inApp; $('#who').hidden = !inApp;
  if (!inApp) VIEWS.forEach(x => $('#v-' + x).hidden = true); else route();
}
function route() {
  if ($('#tabs').hidden) return;
  const v = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'add';
  VIEWS.forEach(x => $('#v-' + x).hidden = x !== v);
  document.querySelectorAll('.tabs a').forEach(a => { if (a.dataset.v === v) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  if (v === 'review') startReview();
}
addEventListener('hashchange', route);

/* ---------- 登入 ---------- */
const provider = new GoogleAuthProvider();
provider.setCustomParameters({ prompt: 'select_account' });
async function login() {
  try { await signInWithPopup(auth, provider); }
  catch (e) {
    if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment', 'auth/cancelled-popup-request'].includes(e.code)) {
      await signInWithRedirect(auth, provider);
    } else if (e.code !== 'auth/popup-closed-by-user') toast('登入失敗：' + (e.code || e.message));
  }
}
$('#loginBtn').addEventListener('click', login);
$('#switchAcct').addEventListener('click', logoutAndWipe);
// 登出時一併清除這台裝置上的離線資料（公用電腦用完登出，下一個人就讀不到）
async function logoutAndWipe() {
  $('#logout').disabled = true; $('#sync').textContent = '登出中，清除這台裝置上的資料…';
  unsubs.forEach(u => u()); unsubs = [];
  try { await signOut(auth); } catch (e) { }
  try { await terminate(db); await clearIndexedDbPersistence(db); } catch (e) { console.warn(e); }
  try { Object.keys(localStorage).filter(k => k.startsWith('ll-')).forEach(k => localStorage.removeItem(k)); } catch (e) { }
  location.reload();
}
$('#logout').addEventListener('click', logoutAndWipe);
getRedirectResult(auth).catch(() => {});

onAuthStateChanged(auth, user => {
  unsubs.forEach(u => u()); unsubs = [];
  cards = new Map(); log = new Map(); members = new Map(); membersLoaded = false;
  me = user; viewUid = null;
  $('#logout').hidden = !user;
  if (!user) { $('#sync').textContent = '尚未登入'; showGate('login'); return; }
  $('#sync').textContent = '同步中…';
  subscribe();
});

function denied(err) {
  console.warn(err);
  $('#deniedMsg').textContent = `${me?.email || '這個帳號'} 不在允許名單裡。請改用正確的 Google 帳號登入。`;
  showGate('denied');
}

function subscribe() {
  unsubs.push(onSnapshot(membersCol, { includeMetadataChanges: true }, snap => {
    const m = new Map(); snap.docs.forEach(d => m.set(d.id, d.data())); members = m;
    if (snap.metadata.fromCache && !membersLoaded && !m.has(me.uid)) return;
    membersLoaded = true;
    if (!members.has(me.uid)) { showGate('name'); return; }
    if (!viewUid || !members.has(viewUid)) {
      let saved = null; try { saved = localStorage.getItem('ll-view-' + me.uid); } catch (e) { }
      viewUid = saved && members.has(saved) ? saved : me.uid;
    }
    if ($('#tabs').hidden) showGate(null);
    render();
  }, denied));
  unsubs.push(onSnapshot(cardsCol, { includeMetadataChanges: true }, snap => {
    const m = new Map(); snap.docs.forEach(d => { const v = d.data(); m.set(d.id, { ...v, id: d.id }); }); cards = m;
    const pend = snap.metadata.hasPendingWrites;
    $('#sync').textContent = !navigator.onLine ? '離線中：先存在這台裝置，連線後自動同步'
      : pend ? '同步中…' : `已同步 · ${me.email}`;
    render(); if (!$('#v-review').hidden && qi === 0 && !shown) startReview();
  }, denied));
  unsubs.push(onSnapshot(logCol, snap => {
    const m = new Map(); snap.docs.forEach(d => { const v = d.data(); if (v.uid && v.d) m.set(v.uid + '|' + v.d, v); }); log = m; render();
  }, () => { }));
}
addEventListener('online', () => $('#sync').textContent = '已連線，同步中…');
addEventListener('offline', () => $('#sync').textContent = '離線中：先存在這台裝置，連線後自動同步');

/* ---------- 第一次登入選名字 ---------- */
let pickedName = '';
const CTX_DEFAULT = { Frank: '藥局或醫院', Karen: '室內設計與工地' };
$('#nameChips').addEventListener('click', e => {
  const b = e.target.closest('.chip'); if (!b) return;
  pickedName = b.dataset.n; $('#nameOther').value = '';
  document.querySelectorAll('#nameChips .chip').forEach(x => x.setAttribute('aria-pressed', x === b));
  $('#ctxIn').value = CTX_DEFAULT[pickedName] || '日常生活或工作';
});
$('#nameOther').addEventListener('input', () => { pickedName = ''; document.querySelectorAll('#nameChips .chip').forEach(x => x.setAttribute('aria-pressed', 'false')); });
$('#nameSave').addEventListener('click', async () => {
  const name = (pickedName || $('#nameOther').value).trim().slice(0, 20);
  if (!name) { toast('請選或輸入名字'); return; }
  try { await setDoc(doc(membersCol, me.uid), { uid: me.uid, name, ctx: $('#ctxIn').value.trim() || '日常生活或工作' }); viewUid = me.uid; toast(`歡迎，${name}`); }
  catch (e) { denied(e); }
});

/* ---------- 寫入 ---------- */
function putCard(c) {
  cards.set(c.id, c); render();
  setDoc(doc(cardsCol, c.id), c).catch(e => toast('儲存失敗：' + (e.code || e.message)));
}
function dropCard(id) {
  cards.delete(id); render();
  deleteDoc(doc(cardsCol, id)).catch(e => toast('刪除失敗：' + (e.code || e.message)));
}
function bump(f, n = 1) {
  const d = today(); const k = me.uid + '|' + d;
  const o = { ...(log.get(k) || { uid: me.uid, d, added: 0, reviewed: 0 }) }; o[f] = (o[f] || 0) + n; log.set(k, o);
  setDoc(doc(logCol, me.uid + '_' + d), o).catch(() => { });
}

/* ---------- 上方名字列 ---------- */
function drawWho() {
  const t = today();
  const list = [...members.entries()].sort((a, b) => (a[0] === me?.uid ? -1 : b[0] === me?.uid ? 1 : nameOf(a[0]).localeCompare(nameOf(b[0]))));
  $('#who').innerHTML = `<span>看誰的筆記：</span>` + list.map(([uid, m]) => {
    const due = cardsOf(uid).filter(c => c.due <= t).length;
    return `<button type="button" class="pp" data-u="${esc(uid)}" aria-pressed="${uid === viewUid}">${esc(nameOf(uid))}${uid === me?.uid ? '（我）' : ''}${due ? `<i>${due} 待複習</i>` : ''}</button>`;
  }).join('');
}
$('#who').addEventListener('click', e => {
  const b = e.target.closest('.pp'); if (!b || b.dataset.u === viewUid) return;
  viewUid = b.dataset.u; try { localStorage.setItem('ll-view-' + me.uid, viewUid); } catch (e) { }
  editing = null; fillForm(null); render();
  if (!$('#v-review').hidden) startReview();
  toast(isMine() ? '回到你的筆記' : `正在看 ${nameOf(viewUid)} 的筆記`);
});

/* ---------- 記一句 ---------- */
let sel = new Set(), editing = null;
$('#causeChips').innerHTML = CAUSES.map(c => `<button type="button" class="chip" data-k="${c.k}" aria-pressed="false">${c.n}</button>`).join('');
$('#fc').innerHTML += CAUSES.map(c => `<option value="${c.k}">${c.n}</option>`).join('');
$('#causeChips').addEventListener('click', e => { const b = e.target.closest('.chip'); if (!b) return; const k = b.dataset.k; sel.has(k) ? sel.delete(k) : sel.add(k); b.setAttribute('aria-pressed', sel.has(k)); });
function fillForm(c) {
  $('#en').value = c?.en || ''; $('#zh').value = c?.zh || ''; $('#mine').value = c?.mine || ''; $('#src').value = c?.src || ''; $('#ts').value = c?.ts || ''; $('#note').value = c?.note || '';
  sel = new Set(c?.causes || []); document.querySelectorAll('#causeChips .chip').forEach(b => b.setAttribute('aria-pressed', sel.has(b.dataset.k)));
  $('#cancelEdit').hidden = !c; $('#saveBtn').textContent = c ? '更新卡片' : '存成卡片'; $('#aiBox').hidden = true;
}
$('#form').addEventListener('submit', e => {
  e.preventDefault(); const en = $('#en').value.trim(); if (!en) { $('#en').focus(); return; }
  const base = editing ? { ...cards.get(editing) } : { id: newId(), uid: me.uid, created: today(), step: 0, due: addDays(today(), 1), lapses: 0 };
  const c = { ...base, en, zh: $('#zh').value.trim(), mine: $('#mine').value.trim(), src: $('#src').value.trim(), ts: $('#ts').value.trim(), note: $('#note').value.trim(), causes: [...sel], updated: Date.now() };
  const wasEdit = !!editing; editing = null; const keepSrc = c.src; fillForm(null); $('#src').value = keepSrc;
  putCard(c);
  if (!wasEdit) { bump('added'); toast(isMine() ? '已存成卡片，明天會出現在複習' : `已存到你（${nameOf(me.uid)}）的筆記`); }
  else { toast('已更新'); location.hash = '#list'; }
});
$('#cancelEdit').addEventListener('click', () => { editing = null; fillForm(null); });

/* ---------- 朗讀（瀏覽器內建語音） ---------- */
const synth = window.speechSynthesis || null;
let voice = null;
function pickVoice() {
  if (!synth) return;
  const vs = synth.getVoices().filter(v => /^en[-_]/i.test(v.lang));
  const pref = ['Samantha', 'Ava', 'Allison', 'Google US English', 'Microsoft Aria', 'Microsoft Jenny', 'Microsoft Guy', 'Daniel'];
  voice = pref.map(p => vs.find(v => v.name.includes(p))).find(Boolean) || vs.find(v => /en[-_]US/i.test(v.lang)) || vs[0] || null;
}
if (synth) { pickVoice(); synth.addEventListener?.('voiceschanged', pickVoice); }
function speak(text, rate) {
  if (!synth) { toast('這個瀏覽器不支援朗讀'); return; }
  synth.cancel(); const u = new SpeechSynthesisUtterance(text);
  u.lang = voice?.lang || 'en-US'; if (voice) u.voice = voice; u.rate = rate || 0.9; synth.speak(u);
}
if (!synth) { $('#speakBtn').hidden = true; $('#rate').hidden = true; document.querySelector('[data-mode=ear]').hidden = true; }
$('#speakBtn').addEventListener('click', () => { const t = $('#en').value.trim(); if (t) speak(t, +$('#rate').value); });

/* ---------- AI 補完（經 Cloudflare Worker） ---------- */
if (WORKER_URL) $('#aiBtn').hidden = false;
$('#aiBtn').addEventListener('click', async () => {
  const en = $('#en').value.trim(); if (!en) { $('#en').focus(); return; }
  const b = $('#aiBtn'), box = $('#aiBox'); b.disabled = true; b.textContent = 'AI 分析中…';
  try {
    const token = await me.getIdToken();
    const r = await fetch(WORKER_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify({ sentence: en, src: $('#src').value.trim(), context: members.get(me.uid)?.ctx || '日常生活或工作' }) });
    if (!r.ok) throw new Error(r.status === 403 ? '這個帳號不能使用 AI' : 'AI 暫時無法使用（' + r.status + '）');
    const v = await r.json();
    if (v.zh && !$('#zh').value.trim()) $('#zh').value = v.zh;
    if (v.mine && !$('#mine').value.trim()) $('#mine').value = v.mine;
    const add = [v.sounds ? '連音：' + v.sounds : '', v.phrase ? '片語：' + v.phrase : ''].filter(Boolean).join('\n');
    if (add && !$('#note').value.trim()) $('#note').value = add;
    box.innerHTML = '';
    [['中文', v.zh], ['連音弱讀', v.sounds], ['片語', v.phrase], ['例句', v.mine]].forEach(([k, val]) => {
      if (!val) return; const bb = document.createElement('b'); bb.textContent = k; const p = document.createElement('div');
      p.textContent = typeof val === 'string' ? val : JSON.stringify(val); box.append(bb, p);
    });
    box.hidden = false; toast('已填入空白欄位，可再自己修改');
  } catch (e) { toast(e.message || 'AI 暫時無法使用'); }
  finally { b.disabled = false; b.textContent = 'AI 補中文、連音與例句'; }
});

/* ---------- 複習 ---------- */
let queue = [], qi = 0, shown = false, rmode = 'zh';
document.querySelector('.modes').addEventListener('click', e => { const b = e.target.closest('.chip'); if (!b) return; rmode = b.dataset.mode; document.querySelectorAll('.modes .chip').forEach(x => x.setAttribute('aria-pressed', x === b)); shown = false; drawCard(); });
const dueList = uid => { const t = today(); return cardsOf(uid).filter(c => c.due <= t).sort((a, b) => a.due.localeCompare(b.due)); };
function startReview() { queue = me ? dueList(me.uid) : []; qi = 0; shown = false; drawCard(); }
function drawCard() {
  const area = $('#reviewArea');
  if (me && !isMine()) {
    $('#progBar').style.width = '0';
    area.innerHTML = `<div class="empty"><strong>複習只能複習自己的卡片</strong>${esc(nameOf(viewUid))} 今天有 ${dueList(viewUid).length} 張待複習。想練他的句子，可以到「全部筆記」按「加到我的卡片」。<div class="bar" style="justify-content:center"><button class="btn pri" data-a="mine">回到我的筆記</button></div></div>`;
    return;
  }
  const total = queue.length; $('#progBar').style.width = total ? (qi / total * 100) + '%' : '0';
  if (qi >= total) { area.innerHTML = `<div class="empty"><strong>${total ? '今天的複習完成了' : '今天沒有要複習的卡片'}</strong>${total ? `完成 ${total} 張。` : ''}去「記一句」新增今天卡住的句子吧。</div>`; return; }
  const c = queue[qi]; const tags = (c.causes || []).map(k => `<span class="tag">${esc(cName(k))}</span>`).join('');
  let q;
  if (rmode === 'zh') q = `<div class="q">${esc(c.zh || '（沒有中文，請直接回想英文句子）')}</div><div class="meta">請說出英文原句</div>`;
  else if (rmode === 'en') q = `<div class="q en">${esc(c.en)}</div><div class="meta">請說出中文意思，並說出你造的句子</div>`;
  else q = `<div class="q">先聽，再說出或寫下你聽到的句子</div><div class="bar" style="margin-top:12px"><button class="btn" data-a="play">▶ 再聽一次</button><button class="btn" data-a="slow">慢速</button></div>`;
  const ans = rmode === 'en' ? `<div class="a">${esc(c.zh)}</div>${c.mine ? `<div class="meta en">${esc(c.mine)}</div>` : ''}`
    : `<div class="a en">${esc(c.en)}</div>${c.zh && rmode === 'ear' ? `<div class="meta">${esc(c.zh)}</div>` : ''}${c.mine ? `<div class="meta en">造句：${esc(c.mine)}</div>` : ''}`;
  area.innerHTML = `<div class="rcard"><div class="meta">${qi + 1} / ${total}　${esc(c.src)}${c.ts ? ' · ' + esc(c.ts) : ''}</div>${q}${shown ? ans + (c.note ? `<div class="meta" style="white-space:pre-wrap">${esc(c.note)}</div>` : '') + `<div>${tags}</div>` : ''}
  ${shown ? `<div class="grade"><button class="btn" data-g="0">忘了</button><button class="btn" data-g="1">模糊</button><button class="btn pri" data-g="2">記得</button></div>`
      : `<div class="bar"><button class="btn pri" data-a="show">看答案</button>${synth && rmode !== 'ear' ? '<button class="btn" data-a="play">▶ 聽</button>' : ''}</div>`}</div>`;
  if (rmode === 'ear' && !shown) speak(c.en, 0.9);
}
$('#reviewArea').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.a === 'mine') { viewUid = me.uid; try { localStorage.setItem('ll-view-' + me.uid, viewUid); } catch (e) { } render(); startReview(); return; }
  const c = queue[qi]; if (!c) return;
  if (b.dataset.a === 'show') { shown = true; drawCard(); return; }
  if (b.dataset.a === 'play') { speak(c.en, +$('#rate').value); return; }
  if (b.dataset.a === 'slow') { speak(c.en, 0.75); return; }
  if (b.dataset.g) {
    const g = +b.dataset.g, n = { ...c }, t = today();
    if (g === 0) { n.step = 0; n.due = addDays(t, 1); n.lapses = (n.lapses || 0) + 1; }
    else if (g === 1) { n.due = addDays(t, Math.max(1, Math.ceil(IV[n.step || 0] / 2))); }
    else { n.step = Math.min((n.step || 0) + 1, IV.length - 1); n.due = addDays(t, IV[n.step]); }
    n.last = t; n.updated = Date.now(); putCard(n); bump('reviewed'); qi++; shown = false; drawCard();
  }
});

/* ---------- 全部筆記 ---------- */
function drawList() {
  const q = $('#q').value.trim().toLowerCase(), f = $('#fc').value, mine = isMine();
  const all = viewCards();
  const arr = all.filter(c => (!f || (c.causes || []).includes(f)) && (!q || [c.en, c.zh, c.mine, c.src, c.note].join(' ').toLowerCase().includes(q))).sort((a, b) => (b.updated || 0) - (a.updated || 0));
  $('#ioBox').hidden = !mine;
  $('#listCount').textContent = all.length ? (arr.length === all.length ? `共 ${all.length} 張` : `找到 ${arr.length} 張（共 ${all.length} 張）`) : '';
  $('#listArea').innerHTML = arr.length ? arr.map(c => `<div class="item"><div class="s en">${esc(c.en)}</div><div class="z">${esc(c.zh)}</div>
    <div class="meta">${(c.causes || []).map(k => `<span class="tag">${esc(cName(k))}</span>`).join('')} ${esc(c.src)}${c.ts ? ' · ' + esc(c.ts) : ''}　下次複習 ${esc(c.due)}</div>
    <div class="acts">${mine ? `<button data-e="${esc(c.id)}">編輯</button>` : `<button data-copy="${esc(c.id)}">加到我的卡片</button>`}${synth ? `<button data-p="${esc(c.id)}">▶ 播放</button>` : ''}${mine ? `<button class="del" data-d="${esc(c.id)}">刪除</button>` : ''}</div></div>`).join('')
    : `<div class="empty"><strong>${all.length ? '沒有符合的卡片' : esc(nameOf(viewUid)) + ' 還沒有卡片'}</strong>${all.length ? '換個關鍵字試試。' : (mine ? '聽 ListenLeap 時遇到聽不懂的句子，用「記一句」存下來。' : '')}</div>`;
}
$('#q').addEventListener('input', drawList); $('#fc').addEventListener('change', drawList);
$('#listArea').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.e) { editing = b.dataset.e; fillForm(cards.get(editing)); location.hash = '#add'; scrollTo(0, 0); }
  if (b.dataset.p) speak(cards.get(b.dataset.p).en, +$('#rate').value);
  if (b.dataset.copy) {
    const s = cards.get(b.dataset.copy); if (!s) return;
    const c = { id: newId(), uid: me.uid, en: s.en, zh: s.zh || '', mine: s.mine || '', src: s.src || '', ts: s.ts || '', note: s.note || '', causes: s.causes || [], from: nameOf(s.uid), created: today(), step: 0, due: addDays(today(), 1), lapses: 0, updated: Date.now() };
    putCard(c); bump('added'); b.textContent = '已加入'; b.disabled = true; toast('已加到你的卡片，明天開始複習');
  }
  if (b.dataset.d) {
    if (b.classList.contains('arm')) dropCard(b.dataset.d);
    else { b.classList.add('arm'); b.textContent = '再按一次確認刪除'; setTimeout(() => { b.classList.remove('arm'); b.textContent = '刪除'; }, 3000); }
  }
});
$('#copyAnki').addEventListener('click', async () => {
  const mc = viewCards();
  const t = mc.map(c => [c.en, c.zh, c.mine, (c.causes || []).map(cName).join(' ')].map(x => String(x || '').replace(/[\t\n]/g, ' ')).join('\t')).join('\n');
  try { await navigator.clipboard.writeText(t); toast(`已複製 ${nameOf(viewUid)} 的 ${mc.length} 張`); } catch (e) { toast('無法複製'); }
});

/* 匯入／匯出 */
$('#exportBtn').addEventListener('click', () => {
  const data = JSON.stringify({ app: 'listenleap-notes', exported: today(), cards: cardsOf(me.uid) }, null, 1);
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
  a.download = `聽力筆記-${nameOf(me.uid)}-${today()}.json`; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
});
$('#importFile').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  importJson(await f.text());
});
$('#importPaste').addEventListener('click', async () => { const t = $('#importText').value.trim(); if (!t) { $('#importText').focus(); return; } if (await importJson(t)) $('#importText').value = ''; });
async function importJson(text) {
  let arr;
  try { const j = JSON.parse(text); arr = Array.isArray(j) ? j : j.cards; if (!Array.isArray(arr)) throw 0; }
  catch (err) { toast('格式不對，請確認是完整的 JSON'); return false; }
  const have = new Set(cardsOf(me.uid).map(c => c.en.trim().toLowerCase()));
  const items = arr.filter(c => c && typeof c.en === 'string' && c.en.trim() && !have.has(c.en.trim().toLowerCase())).map(c => ({
    id: newId(), uid: me.uid, en: c.en.trim(), zh: String(c.zh || ''), mine: String(c.mine || ''), src: String(c.src || ''), ts: String(c.ts || ''), note: String(c.note || ''),
    causes: Array.isArray(c.causes) ? c.causes.filter(k => CAUSES.some(x => x.k === k)) : [],
    created: /^\d{4}-\d\d-\d\d$/.test(c.created) ? c.created : today(), due: /^\d{4}-\d\d-\d\d$/.test(c.due) ? c.due : addDays(today(), 1),
    step: Number.isInteger(c.step) ? Math.min(Math.max(c.step, 0), IV.length - 1) : 0, lapses: Number.isInteger(c.lapses) ? c.lapses : 0, updated: Date.now()
  }));
  if (!items.length) { toast('沒有新的卡片可以匯入'); return false; }
  try {
    for (let i = 0; i < items.length; i += 400) { const batch = writeBatch(db); items.slice(i, i + 400).forEach(c => batch.set(doc(cardsCol, c.id), c)); await batch.commit(); }
    toast(`已匯入 ${items.length} 張`); return true;
  } catch (err) { toast('匯入失敗：' + (err.code || err.message)); return false; }
}

/* ---------- 弱點分析 ---------- */
function drawStats() {
  const all = viewCards(), who = nameOf(viewUid);
  $('#kTotal').textContent = all.length; $('#kMaster').textContent = all.filter(c => (c.step || 0) >= 3).length;
  let s = 0, d = today(); const act = x => { const l = logOf(viewUid, x); return l && (l.added || l.reviewed); };
  if (!act(d)) d = addDays(d, -1); while (act(d)) { s++; d = addDays(d, -1); } $('#kStreak').textContent = s;
  const recent = all.filter(c => c.created >= addDays(today(), -29)); const src = recent.length ? recent : all;
  const cnt = CAUSES.map(c => ({ ...c, v: src.filter(x => (x.causes || []).includes(c.k)).length }));
  const max = Math.max(1, ...cnt.map(c => c.v)); const topc = [...cnt].sort((a, b) => b.v - a.v)[0];
  $('#weakTitle').textContent = topc.v ? `最近 30 天，${who} 最常卡在「${topc.n}」` : `${who} 最常卡在哪裡`;
  $('#causeBars').innerHTML = cnt.map(c => `<div class="brow"><span>${c.n}</span><div class="t"><i class="${c === topc && c.v ? 'top' : ''}" style="width:${c.v / max * 100}%"></i></div><span class="n">${c.v}</span></div>`).join('');
  $('#tip').textContent = topc.v ? topc.tip : '記錄 10 句以上，就能看出主要弱點。每張卡片都記得選「卡住的原因」。';
  let h = ''; for (let i = 13; i >= 0; i--) { const x = addDays(today(), -i); const l = logOf(viewUid, x); const n = l ? (l.added || 0) + (l.reviewed || 0) : 0; h += `<i class="${n >= 10 ? 'l3' : n >= 4 ? 'l2' : n > 0 ? 'l1' : ''}" title="${x}：${n}"></i>`; }
  $('#days').innerHTML = h;
}

/* ---------- 全部重畫 ---------- */
function render() {
  if (!me || !viewUid) return;
  $('#dueBadge').textContent = dueList(me.uid).length;
  const tl = logOf(me.uid, today());
  $('#todayCount').textContent = tl?.added ? `${nameOf(me.uid)} 今天已記 ${tl.added} 句` : `記錄者：${nameOf(me.uid)}`;
  $('#otherNote').hidden = isMine();
  $('#otherNote').textContent = isMine() ? '' : `你正在看 ${nameOf(viewUid)} 的筆記；在這裡存的句子會記在你（${nameOf(me.uid)}）名下。`;
  drawWho(); drawList(); drawStats();
}
