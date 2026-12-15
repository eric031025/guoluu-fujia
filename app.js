// 國旅副駕 v1 — 收藏的店（依距離）、附近停車場（TDX）、天氣（Open-Meteo）、回家
{
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

const VERSION = 'v1.13';
// 連結解析服務（Cloudflare Worker），內建，使用者不用設定
const RESOLVER = 'https://guoluu-resolve.eric031025.workers.dev';

// ---------- 儲存 ----------
const KEY = 'guoluu.v1';
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const S = Object.assign({ places: [], home: null, tdxId: '', tdxSecret: '', radius: 1500, center: 'gps', gps: null, resolver: '', trips: [], trip: 'all' }, load());
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch {} };
const cacheGet = (k, maxAgeMs) => { try { const o = JSON.parse(localStorage.getItem(k)); return o && Date.now() - o.t < maxAgeMs ? o.v : null; } catch { return null; } };
const cacheSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify({ t: Date.now(), v })); } catch {} };

// ---------- 距離 ----------
const R = 6371e3, rad = d => d * Math.PI / 180;
function dist(a, b) {
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const fmtDist = m => m < 1000 ? Math.round(m / 10) * 10 + ' m' : (m / 1000).toFixed(m < 10000 ? 1 : 0) + ' km';
// 位置是用地址推算的店：導航交給 Google 用「店名＋地址」找，才會停在正確門口
const navUrl = p => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(p.approx && p.note ? `${p.name} ${p.note}` : `${p.lat},${p.lon}`)}&travelmode=driving`;
const infoUrl = p => p.url || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.note ? `${p.name} ${p.note}` : p.name)}`;

// ---------- 行程 ----------
const newId = pre => pre + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const tripOf = id => S.trips.find(t => t.id === id);
// 目前行程裡的店；'all' 全部、'none' 未分組
const tripPlaces = () => S.trip === 'all' ? S.places : S.places.filter(p => (p.trip || 'none') === S.trip);
// 從地址抓縣市、鄉鎮：「302新竹縣竹北市…」→ 新竹縣、竹北市
function areaOf(note) {
  const m = String(note || '').replace(/^\d{3,6}\s*/, '').replace(/^台灣/, '').match(/^(\S{2}[縣市])(\S{1,4}?[鄉鎮市區])?/);
  return m ? { county: m[1], town: m[2] || '' } : null;
}

// ---------- 現在看哪裡（我的位置，或某一間收藏的店） ----------
function center() {
  if (S.center !== 'gps') {
    const p = S.places.find(x => x.id === S.center);
    if (p) return { lat: p.lat, lon: p.lon, label: p.name, place: p };
  }
  return S.gps ? { lat: S.gps.lat, lon: S.gps.lon, label: '我的位置' } : null;
}
function renderCenter() {
  const sel = $('#centerSel');
  const list = tripPlaces().slice();
  const cur = S.places.find(p => p.id === S.center);
  if (cur && !list.includes(cur)) list.push(cur);
  list.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'));
  const group = S.trip === 'all' ? '收藏的店' : S.trip === 'none' ? '未分組' : (tripOf(S.trip)?.name || '收藏的店');
  sel.innerHTML = `<option value="gps"${S.center === 'gps' ? ' selected' : ''}>我的位置</option>` +
    (list.length ? `<optgroup label="${esc(group)}">${list.map(p => `<option value="${esc(p.id)}"${p.id === S.center ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</optgroup>` : '');
  const c = center(), w = $('#whereTxt');
  $('#locBtn').textContent = c?.place ? '回到我的位置' : '重新定位';
  if (!c) { w.textContent = '還沒定位，按「重新定位」或選一間收藏的店'; return; }
  if (c.place) {
    const a = areaOf(c.place.note);
    const parts = [a ? a.county + a.town : '', S.gps ? '離你 ' + (c.place.approx ? '約 ' : '') + fmtDist(dist(S.gps, c.place)) : ''].filter(Boolean);
    w.textContent = parts.join('・') || ' ';
  } else w.textContent = S.gps.town ? '你在 ' + S.gps.town : '已定位';
}
// 定位後查出所在鄉鎮（OpenStreetMap），只為了顯示「你在 竹北市」
async function whereAmI() {
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=14&accept-language=zh-TW&lat=${S.gps.lat}&lon=${S.gps.lon}`);
    const a = (await r.json()).address || {};
    const parts = [...new Set([a.county, a.city, a.town, a.suburb, a.city_district].filter(Boolean))].slice(0, 2);
    if (parts.length) { S.gps.town = parts.join(''); save(); renderCenter(); }
  } catch {}
}
function locate() {
  return new Promise(res => {
    if (!navigator.geolocation) { $('#whereTxt').textContent = '這個瀏覽器不能定位'; return res(null); }
    $('#whereTxt').textContent = '定位中…';
    navigator.geolocation.getCurrentPosition(
      p => { S.gps = { lat: p.coords.latitude, lon: p.coords.longitude, t: Date.now() }; save(); refresh(); whereAmI(); res(S.gps); },
      e => { $('#whereTxt').textContent = '定位失敗：' + (e.code === 1 ? '沒有給定位權限' : e.message); res(null); },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  });
}

// ---------- 收藏的店 ----------
function parseCoord(s) {
  s = decodeURIComponent(String(s || ''));
  const pats = [/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/, /@(-?\d+\.\d+),(-?\d+\.\d+)/, /[?&](?:q|ll|query|destination)=(-?\d+\.\d+),\s*(-?\d+\.\d+)/, /^\s*(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)\s*$/];
  for (const re of pats) { const m = s.match(re); if (m) { const lat = +m[1], lon = +m[2]; if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) return { lat, lon }; } }
  return null;
}
function addPlace(p) {
  const trip = p.trip !== undefined ? p.trip : (S.trip === 'all' || S.trip === 'none' ? null : S.trip);
  // 只在同一個行程裡檢查重複：同一間店可以出現在不同行程
  const dup = S.places.find(x => (x.trip || null) === (trip || null) && x.name === p.name && Math.abs(x.lat - p.lat) < 1e-4 && Math.abs(x.lon - p.lon) < 1e-4);
  if (dup) return false;
  S.places.push(Object.assign({ id: newId('p'), added: Date.now(), indoor: false, url: '' }, p, { trip }));
  save(); return true;
}
let openId = null;
const tripOptions = sel => `<option value="none"${!sel ? ' selected' : ''}>未分組</option>` + S.trips.map(t => `<option value="${esc(t.id)}"${t.id === sel ? ' selected' : ''}>${esc(t.name)}</option>`).join('');
function renderTrips() {
  const none = S.places.filter(p => !p.trip).length;
  if (S.trip !== 'all' && S.trip !== 'none' && !tripOf(S.trip)) S.trip = 'all';
  const chips = [['all', '全部']].concat(S.trips.map(t => [t.id, t.name]));
  if (none && S.trips.length) chips.push(['none', '未分組']);
  $('#tripChips').innerHTML = chips.map(([id, n]) => `<button class="chip${S.trip === id ? ' on' : ''}" type="button" data-trip="${esc(id)}">${esc(n)}</button>`).join('') +
    '<button class="chip add" type="button" data-trip="+">＋新行程</button>';
  const t = tripOf(S.trip), bar = [];
  if (t) bar.push(`<button class="b go" type="button" data-tact="share">分享行程</button>`, `<button class="b" type="button" data-tact="rename">改名稱</button>`, `<button class="b" type="button" data-tact="del">刪除行程</button>`);
  if (none && (S.trip === 'all' || S.trip === 'none')) bar.push(`<button class="b" type="button" data-tact="auto">依縣市自動分組（${none} 間未分組）</button>`);
  $('#tripBar').innerHTML = bar.join('');
}
function renderSaved() {
  renderTrips();
  const c = center(), mine = tripPlaces(), list = mine.map(p => ({ p, d: c ? dist(c, p) : null }));
  list.sort((a, b) => (a.d ?? 1e12) - (b.d ?? 1e12) || b.p.added - a.p.added);
  $('#savedCount').textContent = mine.length ? `${mine.length} 間` : '';
  $('#savedList').innerHTML = list.length ? list.map(({ p, d }) => `
    <div class="card"><div class="row">
      <div class="grow"><div class="name">${esc(p.name)}${p.indoor ? '<span class="tag">室內</span>' : ''}</div>
        ${p.note ? `<div class="sub">${esc(p.note)}</div>` : ''}</div>
      ${d != null ? `<div class="dist">${p.approx ? '約 ' : ''}${fmtDist(d)}</div>` : ''}
    </div>
    <div class="btns">
      <a class="b go" href="${esc(navUrl(p))}" target="_blank" rel="noopener">導航</a>
      <button class="b" type="button" data-act="more" data-id="${esc(p.id)}">${openId === p.id ? '收起' : '⋯ 更多'}</button>
    </div>
    ${openId === p.id ? `<div class="more"><div class="btns">
      <a class="b" href="${esc(infoUrl(p))}" target="_blank" rel="noopener">看營業時間</a>
      <button class="b" type="button" data-act="center" data-id="${esc(p.id)}">設為目的地</button>
      <button class="b" type="button" data-act="indoor" data-id="${esc(p.id)}">${p.indoor ? '取消室內' : '標成室內'}</button>
      <button class="b" type="button" data-act="del" data-id="${esc(p.id)}">刪除</button>
    </div>
    <label for="mv-${esc(p.id)}">移到行程</label>
    <select class="in" id="mv-${esc(p.id)}" data-move="${esc(p.id)}">${tripOptions(p.trip)}</select></div>` : ''}
    </div>`).join('') : `<div class="empty">${S.trip === 'all' ? '還沒有收藏。在 Google 地圖按「分享」→「拷貝」，回來按上面的貼上。' : '這個行程還沒有店。貼上連結時選這個行程，或從別的店的「更多」移過來。'}</div>`;
}
$('#savedList').addEventListener('click', e => {
  const b = e.target.closest('button[data-act]'); if (!b) return;
  const p = S.places.find(x => x.id === b.dataset.id); if (!p) return;
  if (b.dataset.act === 'more') { openId = openId === p.id ? null : p.id; renderSaved(); }
  if (b.dataset.act === 'center') { S.center = p.id; openId = null; save(); refresh(); window.scrollTo({ top: 0, behavior: 'smooth' }); }
  if (b.dataset.act === 'indoor') { p.indoor = !p.indoor; save(); renderSaved(); }
  if (b.dataset.act === 'del') {
    if (b.dataset.sure) { S.places = S.places.filter(x => x !== p); if (S.center === p.id) S.center = 'gps'; openId = null; save(); refresh(); }
    else { b.dataset.sure = 1; b.textContent = '再按一次確定刪除'; b.style.color = 'var(--bad)'; }
  }
});
$('#savedList').addEventListener('change', e => {
  const sel = e.target.closest('select[data-move]'); if (!sel) return;
  const p = S.places.find(x => x.id === sel.dataset.move); if (!p) return;
  p.trip = sel.value === 'none' ? null : sel.value; openId = null; save(); refresh();
});
$('#tripChips').addEventListener('click', e => {
  const b = e.target.closest('button[data-trip]'); if (!b) return;
  if (b.dataset.trip === '+') { $('#tripNew').hidden = false; $('#tripName').focus(); return; }
  S.trip = b.dataset.trip; openId = null;
  // 換行程時，如果目前看的店不在這個行程，就回到我的位置
  const cur = S.places.find(p => p.id === S.center);
  if (cur && S.trip !== 'all' && (cur.trip || 'none') !== S.trip) S.center = 'gps';
  save(); refresh();
});
$('#tripCreate').addEventListener('click', () => {
  const n = $('#tripName').value.trim(); if (!n) return $('#tripName').focus();
  const t = { id: newId('t'), name: n }; S.trips.push(t); S.trip = t.id;
  $('#tripName').value = ''; $('#tripNew').hidden = true; save(); refresh();
});
$('#tripCancel').addEventListener('click', () => { $('#tripName').value = ''; $('#tripNew').hidden = true; });
$('#tripBar').addEventListener('click', e => {
  const b = e.target.closest('button[data-tact]'); if (!b) return;
  const t = tripOf(S.trip);
  if (b.dataset.tact === 'share' && t) shareTrip(t);
  if (b.dataset.tact === 'rename' && t) {
    const row = $('#tripBar');
    row.innerHTML = `<input type="text" id="tripRename" value="${esc(t.name)}" style="flex:1 1 200px"><button class="b go" type="button" data-tact="renameOk">儲存</button>`;
    $('#tripRename').focus();
  }
  if (b.dataset.tact === 'renameOk' && t) { const n = $('#tripRename').value.trim(); if (n) t.name = n; save(); refresh(); }
  if (b.dataset.tact === 'del' && t) {
    if (b.dataset.sure) { S.places.forEach(p => { if (p.trip === t.id) p.trip = null; }); S.trips = S.trips.filter(x => x !== t); S.trip = 'all'; save(); refresh(); }
    else { b.dataset.sure = 1; b.textContent = '再按一次確定（店會變回未分組）'; b.style.color = 'var(--bad)'; }
  }
  if (b.dataset.tact === 'auto') {
    let n = 0;
    for (const p of S.places.filter(p => !p.trip)) {
      const a = areaOf(p.note); if (!a) continue;
      const name = a.county.replace(/[縣市]$/, '');
      let tr = S.trips.find(x => x.name === name);
      if (!tr) { tr = { id: newId('t'), name }; S.trips.push(tr); }
      p.trip = tr.id; n++;
    }
    save(); refresh();
  }
});
const addMsg = t => $('#addMsg').textContent = t;
function takeForm() { return { name: $('#pName').value.trim(), link: $('#pLink').value.trim(), indoor: $('#pIndoor').checked }; }
function clearForm() { $('#pName').value = ''; $('#pLink').value = ''; $('#pIndoor').checked = false; }
$('#addLink').addEventListener('click', () => {
  const f = takeForm(); if (!f.name) return addMsg('先填名稱');
  if (/goo\.gl|maps\.app/.test(f.link)) return addMsg('短網址讀不到座標：在瀏覽器打開這個連結，再把網址列的完整網址貼過來；或改用「用名稱搜尋位置」。');
  const c = parseCoord(f.link); if (!c) return addMsg('這個連結裡找不到座標。可以改貼「緯度,經度」，或用另外兩個按鈕。');
  addPlace({ name: f.name, ...c, url: /^https?:/.test(f.link) ? f.link : '', indoor: f.indoor }); clearForm(); addMsg('已加入 ' + f.name); refresh();
});
$('#addHere').addEventListener('click', async () => {
  const f = takeForm(); if (!f.name) return addMsg('先填名稱');
  const g = await locate(); if (!g) return addMsg('定位失敗，沒有加入');
  addPlace({ name: f.name, lat: g.lat, lon: g.lon, indoor: f.indoor }); clearForm(); addMsg('已用目前位置加入 ' + f.name); refresh();
});
$('#addSearch').addEventListener('click', async () => {
  const f = takeForm(); if (!f.name) return addMsg('先填名稱');
  addMsg('搜尋中…');
  try {
    const c = center();
    let u = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=tw&accept-language=zh-TW&q=${encodeURIComponent(f.name)}`;
    if (c) u += `&viewbox=${c.lon - .5},${c.lat + .5},${c.lon + .5},${c.lat - .5}`;
    const r = await fetch(u); const j = await r.json();
    if (!j.length) return addMsg('找不到這個名稱。小店常常搜不到，可以改用連結或到現場用目前位置。');
    const hit = j[0];
    addPlace({ name: f.name, lat: +hit.lat, lon: +hit.lon, indoor: f.indoor, note: hit.display_name.split(',').slice(0, 3).join(',') });
    clearForm(); addMsg('已加入，位置是：' + hit.display_name.split(',').slice(0, 3).join(',') + '（不對的話刪掉重加）'); refresh();
  } catch { addMsg('搜尋失敗，可能沒有網路'); }
});
// ---------- 貼上 Google 地圖連結 ----------
const pasteMsg = (t, bad) => { const m = $('#pasteMsg'); m.textContent = t; m.classList.toggle('err', !!bad); };
let pending = null;
function splitShare(text) {
  // Google 地圖分享出來的文字常是「店名\n連結」，也可能只有連結
  const url = (text.match(/https?:\/\/\S+/) || [])[0];
  const before = url ? text.slice(0, text.indexOf(url)).trim().split('\n').filter(Boolean).pop() || '' : '';
  return { url, hint: before.replace(/[「」"]/g, '').trim() };
}
// 把 Google 地圖分享出來的文字變成 { name, address, lat, lon, url, via }；失敗時丟出要給人看的訊息
async function lookupLink(text) {
  const { url, hint } = splitShare(text || '');
  if (!url) throw new Error('剪貼簿裡沒有網址。先到 Google 地圖按「分享」→「拷貝」。');
  const local = parseCoord(url);
  if (local && !/goo\.gl/.test(url)) return { name: hint || (decodeURIComponent(url).match(/\/place\/([^/@?]+)/) || [])[1]?.replace(/\+/g, ' ') || '', lat: local.lat, lon: local.lon, url };
  let r, j;
  try { r = await fetch((S.resolver || RESOLVER).replace(/\/+$/, '') + '/?url=' + encodeURIComponent(url)); j = await r.json(); }
  catch { throw new Error('連不上網路，等一下再試。'); }
  if (!r.ok || j.lat == null) throw new Error(j.error || '這個連結讀不到地點，換一個分享方式再試。');
  return { ...j, name: j.name || hint, url: j.url || url };
}
// ---------- 分享行程（整個行程壓縮進一個連結，不需要伺服器） ----------
const b64u = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = str => Uint8Array.from(atob(str.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
async function pipe(bytes, stream) { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer()); }
async function packTrip(t) {
  const data = { v: 1, n: t.name, p: S.places.filter(p => p.trip === t.id).map(p => [p.name, +p.lat.toFixed(5), +p.lon.toFixed(5), p.note || '', p.approx ? 1 : 0, p.indoor ? 1 : 0]) };
  const raw = new TextEncoder().encode(JSON.stringify(data));
  if (typeof CompressionStream !== 'undefined') { try { return 'z' + b64u(await pipe(raw, new CompressionStream('deflate-raw'))); } catch {} }
  return 'j' + b64u(raw);
}
async function unpackTrip(code) {
  let bytes = unb64u(code.slice(1));
  if (code[0] === 'z') bytes = await pipe(bytes, new DecompressionStream('deflate-raw'));
  const d = JSON.parse(new TextDecoder().decode(bytes));
  if (!d || !d.n || !Array.isArray(d.p)) throw new Error('bad');
  return d;
}
const appUrl = () => location.origin + location.pathname;
async function shareTrip(t) {
  const n = S.places.filter(p => p.trip === t.id).length;
  if (!n) return alertBar('這個行程還沒有店，先加幾間再分享。');
  const url = appUrl() + '#trip=' + await packTrip(t);
  const text = `我分享了國旅副駕的行程「${t.name}」（${n} 間店）\n\n已經有國旅副駕：複製這整則訊息，打開 App 按「貼上 Google 地圖連結」\n還沒有：點下面的連結打開\n${url}`;
  try { if (navigator.share) { await navigator.share({ text }); return; } } catch (e) { if (e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(text); alertBar('已複製分享訊息，貼到 LINE 傳給朋友就好。'); }
  catch { alertBar('這台裝置不能自動分享或複製。'); }
}
function alertBar(t) { pasteMsg(t); $('#pasteCard').scrollIntoView({ behavior: 'smooth', block: 'center' }); }
let pendingTrip = null;
async function showTripImport(code) {
  try { pendingTrip = await unpackTrip(code); }
  catch { pendingTrip = null; return pasteMsg('這個分享連結壞掉了，請朋友再分享一次。', true); }
  $('#confirmBox').hidden = true;
  $('#tiTitle').textContent = `朋友分享的行程「${pendingTrip.n}」，共 ${pendingTrip.p.length} 間店`;
  $('#tiList').textContent = pendingTrip.p.map(x => x[0]).join('、');
  $('#tripImport').hidden = false; pasteMsg('');
  show('saved'); $('#pasteCard').scrollIntoView({ behavior: 'smooth', block: 'center' });
}
$('#tiCancel').addEventListener('click', () => { pendingTrip = null; $('#tripImport').hidden = true; });
$('#tiAdd').addEventListener('click', () => {
  if (!pendingTrip) return;
  let name = pendingTrip.n, i = 2;
  while (S.trips.some(t => t.name === name)) name = `${pendingTrip.n} ${i++}`;
  const t = { id: newId('t'), name }; S.trips.push(t);
  let n = 0;
  for (const [nm, lat, lon, note, approx, indoor] of pendingTrip.p) if (addPlace({ name: nm, lat, lon, note, approx: !!approx, indoor: !!indoor, trip: t.id })) n++;
  if (n) S.trip = t.id; else S.trips = S.trips.filter(x => x !== t);
  pendingTrip = null; $('#tripImport').hidden = true; $('#pasteManual').hidden = true; $('#pasteInput').value = '';
  save(); refresh();
  pasteMsg(n ? `已加入行程「${name}」，共 ${n} 間店 ✓` : '這個行程是空的，沒有加入任何店。', !n);
});

async function resolveLink(text) {
  const code = (String(text || '').match(/#trip=([A-Za-z0-9_-]+)/) || [])[1];
  if (code) return showTripImport(code);
  pasteMsg('解析中…');
  try { showConfirm(await lookupLink(text)); } catch (e) { pasteMsg(e.message, true); }
}
function showConfirm(p) {
  pending = p;
  $('#cName').value = p.name || '';
  $('#cAddr').textContent = (p.address || '') + (p.via === 'geocode' ? '（位置是用地址推算的，距離會標「約」；導航會直接用店名和地址，停在正確門口）' : '');
  // 推算位置的店：打開 Google 地圖的店家頁面確認，而不是顯示推算出來的點
  $('#cCheck').href = p.via === 'geocode'
    ? (p.url || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${p.name || ''} ${p.address || ''}`)}`)
    : `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lon}`;
  $('#cCheck').textContent = p.via === 'geocode' ? '在 Google 地圖看這間店' : '在地圖上確認位置';
  $('#cIndoor').checked = false;
  $('#cTrip').innerHTML = tripOptions(S.trip === 'all' || S.trip === 'none' ? null : S.trip);
  $('#confirmBox').hidden = false; pasteMsg('');
  if (!p.name) $('#cName').focus();
}
$('#pasteBtn').addEventListener('click', async () => {
  try {
    const t = await navigator.clipboard.readText();
    await resolveLink(t);
  } catch {
    $('#pasteManual').hidden = false; $('#pasteInput').focus();
    pasteMsg('讀不到剪貼簿，請把連結貼在下面的框裡。');
  }
});
$('#pasteGo').addEventListener('click', () => resolveLink($('#pasteInput').value));
$('#cCancel').addEventListener('click', () => { pending = null; $('#confirmBox').hidden = true; });
$('#cAdd').addEventListener('click', () => {
  if (!pending) return;
  const name = $('#cName').value.trim(); if (!name) return $('#cName').focus();
  const ok = addPlace({ name, lat: pending.lat, lon: pending.lon, url: pending.url || '', note: pending.address || '', approx: pending.via === 'geocode', indoor: $('#cIndoor').checked, trip: $('#cTrip').value === 'none' ? null : $('#cTrip').value });
  pending = null; $('#confirmBox').hidden = true; $('#pasteInput').value = '';
  pasteMsg(ok ? `已加入「${name}」` : '這間已經在收藏裡了'); refresh();
});

$('#importFile').addEventListener('change', async e => {
  const file = e.target.files[0]; if (!file) return;
  try {
    const j = JSON.parse(await file.text()); let n = 0, skip = 0;
    for (const ft of j.features || []) {
      const [lon, lat] = ft.geometry?.coordinates || [], pr = ft.properties || {};
      const name = pr.location?.name || pr.Title || pr.name || pr.location?.address;
      if (!name || !lat || !lon) { skip++; continue; }
      if (addPlace({ name, lat, lon, url: pr.google_maps_url || pr['Google Maps URL'] || '', note: pr.location?.address || '' })) n++; else skip++;
    }
    $('#importMsg').textContent = `匯入 ${n} 間，略過 ${skip} 筆（重複或沒有座標）`; refresh();
  } catch { $('#importMsg').textContent = '讀不懂這個檔案，要選 Takeout 裡的「已儲存的地點.json」'; }
  e.target.value = '';
});

// ---------- 停車（TDX） ----------
const CITIES = [['Taipei',25.04,121.56],['NewTaipei',25.01,121.46],['Keelung',25.13,121.74],['Taoyuan',24.99,121.30],['Hsinchu',24.80,120.97],['HsinchuCounty',24.84,121.01],['MiaoliCounty',24.56,120.82],['Taichung',24.15,120.67],['ChanghuaCounty',24.07,120.54],['NantouCounty',23.91,120.68],['YunlinCounty',23.71,120.43],['Chiayi',23.48,120.45],['ChiayiCounty',23.46,120.25],['Tainan',23.00,120.20],['Kaohsiung',22.63,120.30],['PingtungCounty',22.67,120.49],['YilanCounty',24.75,121.75],['HualienCounty',23.99,121.60],['TaitungCounty',22.76,121.14],['PenghuCounty',23.57,119.58],['KinmenCounty',24.43,118.32],['LienchiangCounty',26.16,119.95]];
const nearCities = c => CITIES.map(([k, lat, lon]) => [k, dist(c, { lat, lon })]).sort((a, b) => a[1] - b[1]).slice(0, 3).map(x => x[0]);
const TDX = 'https://tdx.transportdata.tw/api/basic/v1/Parking/OffStreet';
async function tdxToken() {
  if (!S.tdxId || !S.tdxSecret) return null;
  const c = cacheGet('guoluu.tok', 20 * 3600e3); if (c) return c;
  const r = await fetch('https://tdx.transportdata.tw/auth/realms/TDXConnect/protocol/openid-connect/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: S.tdxId, client_secret: S.tdxSecret }) });
  if (!r.ok) throw new Error('金鑰錯誤（' + r.status + '）');
  const t = (await r.json()).access_token; cacheSet('guoluu.tok', t); return t;
}
async function tdxGet(path, tok) {
  const r = await fetch(`${TDX}/${path}${path.includes('?') ? '&' : '?'}$format=JSON`, { headers: tok ? { authorization: 'Bearer ' + tok } : {} });
  if (r.status === 429) throw new Error('今天的停車資料查詢次數用完了，先用上面的「在 Google 地圖看附近所有停車場」');
  if (r.status === 404) return [];
  if (!r.ok) throw new Error('停車資料讀取失敗（' + r.status + '）');
  const j = await r.json();
  return Array.isArray(j) ? j : (Object.values(j).find(Array.isArray) || []);
}
const zh = v => typeof v === 'string' ? v : (v?.Zh_tw || v?.En || '');
async function findParking() {
  const c = center(), box = $('#parkList'), msg = $('#parkMsg');
  if (!c) { msg.textContent = '先定位，或在上面選一間收藏的店當中心'; return; }
  $('#parkGoogle').href = `https://www.google.com/maps/search/${encodeURIComponent('停車場')}/@${c.lat},${c.lon},17z`;
  msg.textContent = '讀取中…'; box.innerHTML = '';
  try {
    const tok = await tdxToken(), lots = [];
    for (const city of nearCities(c)) {
      let parks = cacheGet('guoluu.cp.' + city, 24 * 3600e3);
      if (!parks) {
        parks = (await tdxGet('CarPark/City/' + city, tok)).map(p => ({ id: p.CarParkID, n: zh(p.CarParkName), lat: p.CarParkPosition?.PositionLat, lon: p.CarParkPosition?.PositionLon, a: p.Address || '' })).filter(p => p.lat && p.lon);
        cacheSet('guoluu.cp.' + city, parks);
      }
      lots.push(...parks.map(p => ({ ...p, d: dist(c, p) })).filter(p => p.d <= S.radius));
    }
    lots.sort((a, b) => a.d - b.d);
    msg.textContent = lots.length ? `政府登記的停車場：半徑 ${fmtDist(S.radius)} 內 ${lots.length} 個，近的排前面` : `半徑 ${fmtDist(S.radius)} 內找不到停車場，可以到設定把半徑調大`;
    // 導航用「停車場名稱＋地址」交給 Google 找，才會停在停車場入口，而不是政府資料裡的座標點
    const parkNav = p => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${p.n} ${p.a}`.trim())}&travelmode=driving`;
    box.innerHTML = lots.slice(0, 30).map(p => `
      <div class="card"><div class="row">
        <div class="grow"><div class="name">${esc(p.n)}</div><div class="sub">${esc(p.a)}</div></div>
        <div class="dist">${fmtDist(p.d)}</div>
      </div>
      <div class="btns"><a class="b go" href="${esc(parkNav(p))}" target="_blank" rel="noopener">導航到這裡</a></div></div>`).join('');
  } catch (e) {
    msg.innerHTML = `<span class="err">${esc(e.message === 'Failed to fetch' ? '連不上停車資料，可能沒網路，或瀏覽器擋了這個請求' : e.message)}</span>`;
  }
}
$('#parkBtn').addEventListener('click', findParking);

// ---------- 天氣（Open-Meteo） ----------
const WX = { 0: '晴', 1: '大致晴', 2: '多雲', 3: '陰', 45: '霧', 48: '霧', 51: '毛毛雨', 53: '毛毛雨', 55: '毛毛雨', 61: '小雨', 63: '雨', 65: '大雨', 80: '陣雨', 81: '陣雨', 82: '強陣雨', 95: '雷雨', 96: '雷雨', 99: '雷雨' };
let wxFor = '';
async function loadWx() {
  const c = center(), box = $('#wxBox');
  if (!c) { box.innerHTML = '<div class="empty">先定位，或選一間收藏的店當中心</div>'; $('#rainPlan').innerHTML = ''; return; }
  const k = c.lat.toFixed(2) + ',' + c.lon.toFixed(2); if (k === wxFor) return; wxFor = k;
  box.innerHTML = '<div class="empty">讀取天氣中…</div>';
  try {
    const u = `https://api.open-meteo.com/v1/forecast?latitude=${c.lat}&longitude=${c.lon}&hourly=temperature_2m,precipitation_probability,weather_code&timezone=Asia%2FTaipei&forecast_days=2`;
    const h = (await (await fetch(u)).json()).hourly;
    const now = new Date(), pad = n => String(n).padStart(2, '0');
    const nowKey = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:00`;
    let i0 = h.time.indexOf(nowKey); if (i0 < 0) i0 = 0;
    const hrs = h.time.slice(i0, i0 + 12).map((t, i) => ({ t: t.slice(11, 13) + '時', p: h.precipitation_probability[i0 + i] ?? 0, temp: Math.round(h.temperature_2m[i0 + i]), w: WX[h.weather_code[i0 + i]] || '' }));
    const firstRain = hrs.find(x => x.p >= 60), maxP = Math.max(...hrs.map(x => x.p));
    const sum = firstRain ? `${firstRain.t === hrs[0].t ? '現在' : firstRain.t.replace('時', ' 點')}開始很可能下雨（${firstRain.p}%）` : maxP >= 30 ? `接下來 12 小時可能有零星雨，最高 ${maxP}%` : '接下來 12 小時大致不會下雨';
    box.innerHTML = `<div class="card"><div class="sub">${esc(c.label)} · 現在 ${esc(hrs[0].temp)}° ${esc(hrs[0].w)}</div><div class="big-sum">${esc(sum)}</div></div>
      <div class="card"><div class="sub" style="margin-bottom:8px">逐時降雨機率</div><div class="hours">${hrs.map(x => `
        <div class="hr"><span>${esc(x.t)}</span><span class="rb"><i style="width:${x.p}%"></i></span><span>${esc(x.p)}%</span><span>${esc(x.temp)}°</span></div>`).join('')}</div></div>`;
    const indoor = tripPlaces().filter(p => p.indoor).map(p => ({ p, d: dist(c, p) })).sort((a, b) => a.d - b.d).slice(0, 5);
    $('#rainPlan').innerHTML = maxP >= 30 ? `<h2 style="margin-top:20px">雨天備案</h2>` + (indoor.length ? indoor.map(({ p, d }) => `
      <div class="card"><div class="row"><div class="grow name">${esc(p.name)}</div><div class="dist">${fmtDist(d)}</div></div>
      <div class="btns"><a class="b go" href="${esc(navUrl(p))}" target="_blank" rel="noopener">導航</a></div></div>`).join('')
      : '<div class="empty">還沒有標成「室內」的收藏。在收藏頁按「標成室內」，下雨時就會出現在這裡。</div>') : '';
  } catch { wxFor = ''; box.innerHTML = '<div class="empty err">天氣讀取失敗，可能沒有網路</div>'; }
}

// ---------- 回家 ----------
// 中心點是目的地時：起點設成那裡，預覽回家的路線；是「我的位置」時：從目前位置導航
const homeDest = () => encodeURIComponent(S.home.approx && S.home.address ? S.home.address : `${S.home.lat},${S.home.lon}`);
const homeUrl = c => `https://www.google.com/maps/dir/?api=1${S.center !== 'gps' && c ? `&origin=${c.lat},${c.lon}` : ''}&destination=${homeDest()}&travelmode=driving`;
function renderHome() {
  const c = center(), card = $('#homeCard');
  $('#homeTxt').textContent = S.home ? '目前：' + (S.home.address || '已設定') : '還沒設定，用下面任一個方式設定。';
  if (!S.home) { card.innerHTML = '<div class="empty">先到「設定」把家的位置存起來</div>'; return; }
  const d = c ? dist(c, S.home) : null;
  card.innerHTML = `${d != null ? `<div class="sub">從「${esc(c.label)}」直線距離</div><div class="big-sum">${fmtDist(d)}</div>` : ''}
    <div class="btns"><a class="b go big" href="${esc(homeUrl(c))}" target="_blank" rel="noopener">${S.center === 'gps' || !c ? '導航回家（含即時路況）' : `看從「${esc(c.label)}」回家要多久`}</a></div>
    ${S.center !== 'gps' && c ? '<p class="msg">上面選的是目的地，所以會顯示從那裡回家的路線和時間，方便出發前估回程。要從現在位置導航，按上面的「回到我的位置」。</p>' : ''}`;
}

// ---------- 設定 ----------
function fillSettings() {
  const sel = $('#radius'), v = String(S.radius);
  if (![...sel.options].some(o => o.value === v)) sel.insertAdjacentHTML('beforeend', `<option value="${esc(v)}">${esc(fmtDist(S.radius))}</option>`);
  sel.value = v;
}
$('#radius').addEventListener('change', e => { S.radius = +e.target.value; save(); $('#parkList').innerHTML = ''; });
const homeMsg = (t, bad) => { const m = $('#homeMsg'); m.textContent = t; m.classList.toggle('err', !!bad); };
async function setHomeFrom(text) {
  homeMsg('解析中…');
  try {
    const p = await lookupLink(text);
    S.home = { lat: p.lat, lon: p.lon, address: p.address || p.name || '', approx: p.via === 'geocode' };
    save(); renderHome(); homeMsg('已設定 ✓'); $('#homeManual').hidden = true; $('#homeInput').value = '';
  } catch (e) { homeMsg(e.message, true); }
}
$('#homePaste').addEventListener('click', async () => {
  try { await setHomeFrom(await navigator.clipboard.readText()); }
  catch { $('#homeManual').hidden = false; $('#homeInput').focus(); homeMsg('讀不到剪貼簿，請把連結貼在下面的框裡。'); }
});
$('#homeGo').addEventListener('click', () => setHomeFrom($('#homeInput').value));
$('#homeHere').addEventListener('click', async () => {
  homeMsg('定位中…');
  const g = await locate(); if (!g) return homeMsg('定位失敗，檢查定位權限', true);
  let address = '';
  try {
    const j = await (await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&accept-language=zh-TW&lat=${g.lat}&lon=${g.lon}`)).json();
    const a = j.address || {};
    address = [a.county, a.city, a.town, a.suburb, a.city_district, a.road, a.house_number && a.house_number + '號'].filter(Boolean).filter((x, i, arr) => arr.indexOf(x) === i).join('');
  } catch {}
  S.home = { lat: g.lat, lon: g.lon, address: address ? address + ' 附近' : '目前位置', approx: false };
  save(); renderHome(); homeMsg('已設定 ✓');
});
$('#bkCopy').addEventListener('click', async () => {
  const t = JSON.stringify({ places: S.places, trips: S.trips, home: S.home, radius: S.radius });
  try { await navigator.clipboard.writeText(t); $('#bkMsg').textContent = '已複製，貼到備忘錄存起來'; } catch { $('#bkText').value = t; $('#bkMsg').textContent = '無法自動複製，備份已放在上面的框裡'; }
});
$('#bkLoad').addEventListener('click', () => {
  try { const j = JSON.parse($('#bkText').value); let n = 0; for (const p of j.places || []) if (p.name && p.lat && p.lon && addPlace(p)) n++; if (j.home) S.home = j.home; for (const t of j.trips || []) if (!tripOf(t.id)) S.trips.push(t); save(); refresh(); $('#bkMsg').textContent = `還原了 ${n} 間收藏`; }
  catch { $('#bkMsg').textContent = '備份格式不對'; }
});

// ---------- 分頁 ----------
let view = 'saved';
function show(v) {
  view = v;
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
  document.querySelectorAll('.view').forEach(s => s.classList.toggle('on', s.id === 'v-' + v));
  if (v === 'wx') loadWx();
  if (v === 'park' && !$('#parkList').innerHTML.trim()) findParking();
  window.scrollTo(0, 0);
}
document.querySelector('nav').addEventListener('click', e => { const b = e.target.closest('button'); if (b) show(b.dataset.v); });
$('#centerSel').addEventListener('change', e => { S.center = e.target.value; save(); refresh(); });
$('#locBtn').addEventListener('click', () => { const back = S.center !== 'gps'; S.center = 'gps'; save(); if (back && S.gps) refresh(); else locate(); });

function refresh() {
  renderCenter(); renderSaved(); renderHome();
  $('#parkList').innerHTML = ''; $('#parkMsg').textContent = '';
  wxFor = ''; if (view === 'wx') loadWx();
}

fillSettings(); refresh();
{ const m = location.hash.match(/^#trip=([A-Za-z0-9_-]+)/); if (m) { history.replaceState(null, '', location.pathname); showTripImport(m[1]); } }
$('#ver').textContent = VERSION;
if (!S.gps || Date.now() - S.gps.t > 10 * 60e3) locate(); else if (!S.gps.town) whereAmI();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
