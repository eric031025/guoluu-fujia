// 國旅副駕 v1 — 收藏的店（依距離）、附近停車場（TDX）、天氣（Open-Meteo）、回家
{
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

const VERSION = 'v1.5';

// ---------- 儲存 ----------
const KEY = 'guoluu.v1';
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const S = Object.assign({ places: [], home: null, tdxId: '', tdxSecret: '', radius: 1500, center: 'gps', gps: null, resolver: '' }, load());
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

// ---------- 中心點 ----------
function center() {
  if (S.center !== 'gps') {
    const p = S.places.find(x => x.id === S.center);
    if (p) return { lat: p.lat, lon: p.lon, label: p.name };
  }
  return S.gps ? { lat: S.gps.lat, lon: S.gps.lon, label: '我的位置' } : null;
}
function renderCenter() {
  const sel = $('#centerSel');
  const opts = [['gps', '我的位置']].concat(S.places.slice().sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant')).map(p => [p.id, '目的地：' + p.name]));
  sel.innerHTML = opts.map(([v, t]) => `<option value="${esc(v)}"${v === S.center ? ' selected' : ''}>${esc(t)}</option>`).join('');
  const c = center();
  $('#whereTxt').textContent = c ? `以「${c.label}」為中心 · ${c.lat.toFixed(4)}, ${c.lon.toFixed(4)}` : '還沒定位，按「重新定位」或選一間收藏的店';
}
function locate() {
  return new Promise(res => {
    if (!navigator.geolocation) { $('#whereTxt').textContent = '這個瀏覽器不能定位'; return res(null); }
    $('#whereTxt').textContent = '定位中…';
    navigator.geolocation.getCurrentPosition(
      p => { S.gps = { lat: p.coords.latitude, lon: p.coords.longitude, t: Date.now() }; save(); refresh(); res(S.gps); },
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
  const dup = S.places.find(x => x.name === p.name && Math.abs(x.lat - p.lat) < 1e-4 && Math.abs(x.lon - p.lon) < 1e-4);
  if (dup) return false;
  S.places.push(Object.assign({ id: 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), added: Date.now(), indoor: false, url: '' }, p));
  save(); return true;
}
function renderSaved() {
  const c = center(), list = S.places.map(p => ({ p, d: c ? dist(c, p) : null }));
  list.sort((a, b) => (a.d ?? 1e12) - (b.d ?? 1e12) || b.p.added - a.p.added);
  $('#savedCount').textContent = S.places.length ? `${S.places.length} 間` : '';
  $('#savedList').innerHTML = list.length ? list.map(({ p, d }) => `
    <div class="card"><div class="row">
      <div class="grow"><div class="name">${esc(p.name)}${p.indoor ? '<span class="tag">室內</span>' : ''}</div>
        ${p.note ? `<div class="sub">${esc(p.note)}</div>` : ''}</div>
      ${d != null ? `<div class="dist">${p.approx ? '約 ' : ''}${fmtDist(d)}</div>` : ''}
    </div>
    <div class="btns">
      <a class="b go" href="${esc(navUrl(p))}" target="_blank" rel="noopener">導航</a>
      <a class="b" href="${esc(infoUrl(p))}" target="_blank" rel="noopener">看營業時間</a>
      <button class="b" type="button" data-act="center" data-id="${esc(p.id)}">設為中心</button>
      <button class="b" type="button" data-act="indoor" data-id="${esc(p.id)}">${p.indoor ? '取消室內' : '標成室內'}</button>
      <button class="b" type="button" data-act="del" data-id="${esc(p.id)}">刪除</button>
    </div></div>`).join('') : '<div class="empty">還沒有收藏。下面可以一間一間加，或直接匯入 Google 地圖存過的地點。</div>';
}
$('#savedList').addEventListener('click', e => {
  const b = e.target.closest('button[data-act]'); if (!b) return;
  const p = S.places.find(x => x.id === b.dataset.id); if (!p) return;
  if (b.dataset.act === 'center') { S.center = p.id; save(); refresh(); window.scrollTo({ top: 0, behavior: 'smooth' }); }
  if (b.dataset.act === 'indoor') { p.indoor = !p.indoor; save(); renderSaved(); }
  if (b.dataset.act === 'del') {
    if (b.dataset.sure) { S.places = S.places.filter(x => x !== p); if (S.center === p.id) S.center = 'gps'; save(); refresh(); }
    else { b.dataset.sure = 1; b.textContent = '再按一次確定刪除'; b.style.color = 'var(--bad)'; }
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
async function resolveLink(text) {
  const { url, hint } = splitShare(text || '');
  if (!url) return pasteMsg('剪貼簿裡沒有網址。先到 Google 地圖按「分享」→「拷貝」。', true);
  const local = parseCoord(url);
  if (local && !/goo\.gl/.test(url)) return showConfirm({ name: hint || (decodeURIComponent(url).match(/\/place\/([^/@?]+)/) || [])[1]?.replace(/\+/g, ' ') || '', lat: local.lat, lon: local.lon, url });
  if (!S.resolver) return pasteMsg('還沒設定連結解析服務：到「設定」貼上你的 Worker 網址。', true);
  pasteMsg('解析中…');
  try {
    const r = await fetch(S.resolver.replace(/\/+$/, '') + '/?url=' + encodeURIComponent(url));
    const j = await r.json();
    if (!r.ok || j.lat == null) return pasteMsg((j.error || '解析失敗') + (j.name ? `（店名：${j.name}）` : ''), true);
    showConfirm({ ...j, name: j.name || hint, url: j.url || url });
  } catch { pasteMsg('連不上解析服務，檢查網路或「設定」裡的 Worker 網址。', true); }
}
function showConfirm(p) {
  pending = p;
  $('#cName').value = p.name || '';
  $('#cAddr').textContent = (p.address ? p.address + ' · ' : '') + `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}` + (p.via === 'geocode' ? '（位置是用地址推算的，距離會標「約」；導航會直接用店名和地址，停在正確門口）' : '');
  // 推算位置的店：打開 Google 地圖的店家頁面確認，而不是顯示推算出來的點
  $('#cCheck').href = p.via === 'geocode'
    ? (p.url || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${p.name || ''} ${p.address || ''}`)}`)
    : `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lon}`;
  $('#cCheck').textContent = p.via === 'geocode' ? '在 Google 地圖看這間店' : '在地圖上確認位置';
  $('#cIndoor').checked = false;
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
  const ok = addPlace({ name, lat: pending.lat, lon: pending.lon, url: pending.url || '', note: pending.address || '', approx: pending.via === 'geocode', indoor: $('#cIndoor').checked });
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
  if (r.status === 429) throw new Error('今天的查詢次數用完了，到設定填 TDX 金鑰就能解除');
  if (r.status === 404) return [];
  if (!r.ok) throw new Error('停車資料讀取失敗（' + r.status + '）');
  const j = await r.json();
  return Array.isArray(j) ? j : (Object.values(j).find(Array.isArray) || []);
}
const zh = v => typeof v === 'string' ? v : (v?.Zh_tw || v?.En || '');
async function findParking() {
  const c = center(), box = $('#parkList'), msg = $('#parkMsg');
  if (!c) { msg.textContent = '先定位，或在上面選一間收藏的店當中心'; return; }
  msg.textContent = '讀取中…'; box.innerHTML = '';
  try {
    const tok = await tdxToken(), lots = [], avail = new Map();
    for (const city of nearCities(c)) {
      let parks = cacheGet('guoluu.cp.' + city, 24 * 3600e3);
      if (!parks) {
        parks = (await tdxGet('CarPark/City/' + city, tok)).map(p => ({ id: p.CarParkID, n: zh(p.CarParkName), lat: p.CarParkPosition?.PositionLat, lon: p.CarParkPosition?.PositionLon, a: p.Address || '', f: p.FareDescription || '' })).filter(p => p.lat && p.lon);
        cacheSet('guoluu.cp.' + city, parks);
      }
      const near = parks.map(p => ({ ...p, city, d: dist(c, p) })).filter(p => p.d <= S.radius);
      if (!near.length) continue;
      lots.push(...near);
      for (const a of await tdxGet('ParkingAvailability/City/' + city, tok)) avail.set(city + a.CarParkID, a);
    }
    lots.sort((a, b) => a.d - b.d);
    const rows = lots.slice(0, 30).map(p => {
      const a = avail.get(p.city + p.id), tot = a?.TotalSpaces, av = a?.AvailableSpaces;
      const live = a && av >= 0 && tot > 0, closed = a && a.ServiceStatus === 0;
      const ratio = live ? av / tot : null, col = ratio == null ? 'var(--mut)' : ratio > .2 ? 'var(--ok)' : ratio > .05 ? 'var(--warn)' : 'var(--bad)';
      return { p, live, av, tot, ratio, col, closed };
    });
    rows.sort((x, y) => (y.live && y.av > 0) - (x.live && x.av > 0) || x.p.d - y.p.d);
    const liveN = rows.filter(r => r.live).length;
    msg.textContent = lots.length
      ? `半徑 ${fmtDist(S.radius)} 內 ${lots.length} 個停車場，其中 ${liveN} 個有即時車位` + (liveN ? ' · 有空位的排前面' : '（這一區的停車場多半沒有回報即時車位）')
      : `半徑 ${fmtDist(S.radius)} 內找不到有登錄的停車場，可以到設定把半徑調大`;
    box.innerHTML = rows.map(({ p, live, av, tot, ratio, col, closed }) => `
      <div class="card park"><div class="row">
        <div class="grow"><div class="name">${esc(p.n)}</div><div class="sub">${esc(fmtDist(p.d))} · ${esc(p.a)}</div></div>
        <div class="num" style="color:${col}">${closed ? '休' : live ? esc(av) : '—'}<small>${closed ? '未營業' : live ? '剩 / ' + esc(tot) : '沒有即時資料'}</small></div>
      </div>
      ${live ? `<div class="bar"><i style="width:${Math.max(3, Math.round(ratio * 100))}%;background:${col}"></i></div>` : ''}
      ${p.f ? `<div class="sub" style="margin-top:8px">收費（政府資料，可能沒更新）：${esc(p.f.slice(0, 90))}${p.f.length > 90 ? '…' : ''}</div>` : ''}
      <div class="btns"><a class="b go" href="${esc(navUrl(p))}" target="_blank" rel="noopener">導航到這裡</a>
        <a class="b" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.n + ' ' + p.a)}" target="_blank" rel="noopener">看現場價格／評論</a></div></div>`).join('');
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
    const indoor = S.places.filter(p => p.indoor).map(p => ({ p, d: dist(c, p) })).sort((a, b) => a.d - b.d).slice(0, 5);
    $('#rainPlan').innerHTML = maxP >= 30 ? `<h2 style="margin-top:20px">雨天備案</h2>` + (indoor.length ? indoor.map(({ p, d }) => `
      <div class="card"><div class="row"><div class="grow name">${esc(p.name)}</div><div class="dist">${fmtDist(d)}</div></div>
      <div class="btns"><a class="b go" href="${esc(navUrl(p))}" target="_blank" rel="noopener">導航</a></div></div>`).join('')
      : '<div class="empty">還沒有標成「室內」的收藏。在收藏頁按「標成室內」，下雨時就會出現在這裡。</div>') : '';
  } catch { wxFor = ''; box.innerHTML = '<div class="empty err">天氣讀取失敗，可能沒有網路</div>'; }
}

// ---------- 回家 ----------
function renderHome() {
  const c = center(), card = $('#homeCard');
  $('#homeTxt').textContent = S.home ? `目前：${S.home.lat.toFixed(4)}, ${S.home.lon.toFixed(4)}` : '還沒設定';
  if (!S.home) { card.innerHTML = '<div class="empty">先到「設定」把家的位置存起來</div>'; return; }
  const d = c ? dist(c, S.home) : null;
  card.innerHTML = `${d != null ? `<div class="sub">從「${esc(c.label)}」直線距離</div><div class="big-sum">${fmtDist(d)}</div>` : ''}
    <div class="btns"><a class="b go big" href="${esc(navUrl(S.home))}" target="_blank" rel="noopener">導航回家（含即時路況）</a></div>`;
}

// ---------- 設定 ----------
const setMsg = t => $('#setMsg').textContent = t;
function fillSettings() { $('#tdxId').value = S.tdxId; $('#tdxSecret').value = S.tdxSecret; $('#radius').value = S.radius; $('#resolver').value = S.resolver; }
$('#resolverSave').addEventListener('click', async () => {
  let v = $('#resolver').value.trim(); if (v && !/^https?:\/\//.test(v)) v = 'https://' + v;
  S.resolver = v.replace(/\/+$/, ''); save(); fillSettings();
  if (!S.resolver) return $('#resolverMsg').textContent = '已清除';
  $('#resolverMsg').textContent = '測試連線中…';
  try { const r = await fetch(S.resolver + '/?url=' + encodeURIComponent('https://example.com')); $('#resolverMsg').textContent = r.status === 400 ? '已儲存，連線正常 ✓' : `已儲存，但回應怪怪的（${r.status}）`; }
  catch { $('#resolverMsg').textContent = '已儲存，但連不上：檢查網址，或 Worker 裡的 ALLOWED_ORIGINS'; }
});
$('#tdxSave').addEventListener('click', () => {
  S.tdxId = $('#tdxId').value.trim(); S.tdxSecret = $('#tdxSecret').value.trim();
  S.radius = Math.min(5000, Math.max(200, +$('#radius').value || 1500));
  try { localStorage.removeItem('guoluu.tok'); } catch {}
  save(); fillSettings(); setMsg('已儲存');
});
$('#homeHere').addEventListener('click', async () => { const g = await locate(); if (g) { S.home = { lat: g.lat, lon: g.lon }; save(); renderHome(); } });
$('#homeSave').addEventListener('click', () => { const c = parseCoord($('#homeCoord').value); if (!c) { $('#homeTxt').textContent = '座標格式要像 24.83,121.01'; return; } S.home = c; save(); renderHome(); });
$('#bkCopy').addEventListener('click', async () => {
  const t = JSON.stringify({ places: S.places, home: S.home, radius: S.radius });
  try { await navigator.clipboard.writeText(t); $('#bkMsg').textContent = '已複製，貼到備忘錄存起來'; } catch { $('#bkText').value = t; $('#bkMsg').textContent = '無法自動複製，備份已放在上面的框裡'; }
});
$('#bkLoad').addEventListener('click', () => {
  try { const j = JSON.parse($('#bkText').value); let n = 0; for (const p of j.places || []) if (p.name && p.lat && p.lon && addPlace(p)) n++; if (j.home) S.home = j.home; save(); refresh(); $('#bkMsg').textContent = `還原了 ${n} 間收藏`; }
  catch { $('#bkMsg').textContent = '備份格式不對'; }
});

// ---------- 分頁 ----------
let view = 'saved';
function show(v) {
  view = v;
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
  document.querySelectorAll('.view').forEach(s => s.classList.toggle('on', s.id === 'v-' + v));
  if (v === 'wx') loadWx();
  window.scrollTo(0, 0);
}
document.querySelector('nav').addEventListener('click', e => { const b = e.target.closest('button'); if (b) show(b.dataset.v); });
$('#centerSel').addEventListener('change', e => { S.center = e.target.value; save(); refresh(); });
$('#locBtn').addEventListener('click', () => { S.center = 'gps'; save(); locate(); });

function refresh() {
  renderCenter(); renderSaved(); renderHome();
  $('#parkList').innerHTML = ''; $('#parkMsg').textContent = center() ? `以「${center().label}」為中心，半徑 ${fmtDist(S.radius)}` : '';
  wxFor = ''; if (view === 'wx') loadWx();
}

fillSettings(); refresh();
$('#ver').textContent = VERSION;
if (!S.gps || Date.now() - S.gps.t > 10 * 60e3) locate();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
