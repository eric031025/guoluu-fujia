// 國旅副駕 — Google 地圖連結解析服務（Cloudflare Worker，從 GitHub 自動部署）
// 用法：GET /?url=<Google 地圖連結>  →  { name, address, lat, lon, url, via, chain }
// 只接受 Google 地圖網址，也只回應下面列出的網站，不會變成任何人都能用的代理。

const ALLOWED_ORIGINS = [
  'https://eric031025.github.io',
  'http://localhost:8765',
];
const GOOGLE_HOSTS = /^(maps\.app\.goo\.gl|goo\.gl|(www\.|maps\.)?google\.com(\.tw)?)$/;
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

export default {
  async fetch(req) {
    const origin = req.headers.get('origin') || '';
    const cors = {
      'access-control-allow-origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
      'access-control-allow-methods': 'GET, OPTIONS',
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    };
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    const reply = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: cors });

    try {
      const input = new URL(req.url).searchParams.get('url') || '';
      let u;
      try { u = new URL(input.trim()); } catch { return reply({ error: '不是有效的網址' }, 400); }
      if (!GOOGLE_HOSTS.test(u.hostname)) return reply({ error: '只支援 Google 地圖的連結' }, 400);

      // 1. 只跟著短網址那一跳走。Google 會把雲端伺服器當機器人、轉去驗證頁，所以不去開 google.com 的頁面。
      let finalUrl = u.toString();
      const chain = [finalUrl];
      for (let i = 0; i < 4 && /goo\.gl$/.test(new URL(finalUrl).hostname); i++) {
        const r = await fetch(finalUrl, { redirect: 'manual', headers: { 'user-agent': UA, 'accept-language': 'zh-TW,zh;q=0.9' } });
        const loc = r.headers.get('location');
        if (!(r.status >= 300 && r.status < 400 && loc)) break;
        finalUrl = unwrap(new URL(loc, finalUrl).toString());
        chain.push(finalUrl);
      }
      if (/\/sorry\//.test(finalUrl)) return reply({ error: 'Google 暫時擋下了查詢，過幾分鐘再試', chain }, 503);

      const out = { url: finalUrl, ...fromUrl(finalUrl) };

      // 2. 網址裡沒有座標時，用地址或店名去查（OpenStreetMap）
      if (out.lat == null) {
        for (const q of candidates(out)) {
          const g = await geocode(q);
          if (g) { Object.assign(out, g, { via: 'geocode', matched: q }); break; }
          await new Promise(r => setTimeout(r, 1100)); // OpenStreetMap 規定每秒最多查一次
        }
      }
      out.chain = chain;
      delete out.addr;

      if (out.lat == null) return reply({ ...out, error: '找不到這個地點的座標' }, 422);
      return reply(out);
    } catch (e) {
      return reply({ error: '解析失敗：' + e.message }, 500);
    }
  },
};

// 有些轉址會把真正的網址包在 link= 或 continue= 裡
function unwrap(s) {
  try {
    const u = new URL(s);
    const inner = u.searchParams.get('link') || u.searchParams.get('continue');
    if (inner && /^https?:\/\//.test(inner) && !/\/sorry\//.test(inner)) return inner;
  } catch {}
  return s;
}

// 拆台灣地址：郵遞區號 + 縣市 + 鄉鎮市區 + 村里 + 路街(段) + 巷弄號，剩下的通常是店名
function parseAddr(t) {
  const m = String(t).trim().match(/^(\d{3,6})?\s*(?:台灣)?(\S{2}[縣市])(\S{1,4}?[鄉鎮市區])(\S{1,4}?[村里])?(\S+?(?:大道|[路街道])(?:\S{1,2}段)?)(\S*?號(?:之\d+)?(?:\S*?樓)?)?\s*(.*)$/);
  if (!m) return null;
  const [, , county, town, village = '', road, no = '', rest = ''] = m;
  return { county, town, village, road, no, rest: rest.trim(), full: county + town + village + road + no };
}

// 一路放寬：門牌 → 路名 → 店名＋鄉鎮 → 店名（OpenStreetMap 用「逗號分層」的寫法比較好查）
function candidates(o) {
  const a = o.addr, list = [];
  if (a) {
    if (a.no) list.push(`${a.road}${a.no.replace(/樓.*$/, '')}, ${a.town}, ${a.county}`);
    list.push(`${a.road}, ${a.town}, ${a.county}`);
    if (o.name) list.push(`${o.name}, ${a.town}, ${a.county}`);
  } else if (o.address) list.push(o.address.replace(/^\d{3,6}\s*/, ''));
  if (o.name) list.push(o.name);
  return [...new Set(list)];
}

function num(lat, lon) {
  lat = +lat; lon = +lon;
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0) ? { lat, lon } : null;
}

function fromUrl(s) {
  const out = {};
  const dec = decodeURIComponent(s);
  // 座標：!3d!4d 是店家本身的位置，比 @ 的地圖中心準
  const c = (dec.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) || []).slice(1);
  const at = (dec.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/) || []).slice(1);
  const u = new URL(s);
  const qp = u.searchParams.get('q') || u.searchParams.get('query') || u.searchParams.get('destination') || '';
  const ll = (qp.match(/^\s*(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)\s*$/) || []).slice(1);
  const ll2 = ((u.searchParams.get('ll') || '').match(/(-?\d+\.\d+),(-?\d+\.\d+)/) || []).slice(1);
  const p = num(...c) || num(...ll) || num(...ll2) || num(...at);
  if (p) Object.assign(out, p, { via: 'url' });
  // 名稱：/place/店名/ 或 q=店名, 地址
  const place = dec.match(/\/place\/([^/@?]+)/);
  if (place) out.name = place[1].replace(/\+/g, ' ').trim();
  if (qp && !ll.length) {
    out.query = qp.replace(/\+/g, ' ').trim();
    const parts = out.query.split(/[,，]\s*/);
    // 兩種格式：「店名, 地址」或「地址店名」（中間沒有分隔）
    const a = parseAddr(parts.length > 1 ? parts.slice(1).join(' ') : out.query);
    if (parts.length > 1) { if (!out.name) out.name = parts[0].trim(); }
    else if (a && a.rest) { if (!out.name) out.name = a.rest; }
    else if (!a && !out.name) out.name = out.query;
    if (a) { out.address = a.full; out.addr = a; }
  }
  return out;
}

async function geocode(q) {
  const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=tw&accept-language=zh-TW&q=${encodeURIComponent(q)}`,
    { headers: { 'user-agent': 'guoluu-fujia/1.1 (personal travel app)' } });
  if (!r.ok) return null;
  const j = await r.json();
  return j[0] ? num(j[0].lat, j[0].lon) : null;
}
