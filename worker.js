// 國旅副駕 — Google 地圖連結解析服務（Cloudflare Worker，從 GitHub 自動部署）
// 用法：GET /?url=<Google 地圖連結>  →  { name, address, lat, lon, url, via }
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

      // 1. 一路跟著轉址，拿到最後的完整網址
      let finalUrl = u.toString();
      for (let i = 0; i < 6; i++) {
        const r = await fetch(finalUrl, { redirect: 'manual', headers: { 'user-agent': UA, 'accept-language': 'zh-TW,zh;q=0.9' } });
        const loc = r.headers.get('location');
        if (!(r.status >= 300 && r.status < 400 && loc)) break;
        let next = new URL(loc, finalUrl);
        if (next.hostname.startsWith('consent.')) next = new URL(next.searchParams.get('continue') || finalUrl);
        finalUrl = next.toString();
      }

      const out = { url: finalUrl, ...fromUrl(finalUrl) };

      // 2. 網址裡沒有座標時，讀頁面內容找
      if (out.lat == null || !out.name) {
        const html = await (await fetch(finalUrl, { headers: { 'user-agent': UA, 'accept-language': 'zh-TW,zh;q=0.9', cookie: 'CONSENT=YES+' } })).text();
        const fromPage = fromHtml(html);
        if (out.lat == null && fromPage.lat != null) Object.assign(out, { lat: fromPage.lat, lon: fromPage.lon, via: 'page' });
        if (!out.name && fromPage.name) out.name = fromPage.name;
        if (!out.address && fromPage.address) out.address = fromPage.address;
      }

      // 3. 還是沒有，就用地址或店名去查（OpenStreetMap）
      if (out.lat == null) {
        for (const q of [out.address, out.query, out.name].filter(Boolean)) {
          const g = await geocode(q);
          if (g) { Object.assign(out, g, { via: 'geocode' }); break; }
        }
      }

      if (out.lat == null) return reply({ ...out, error: '找不到這個地點的座標' }, 422);
      return reply(out);
    } catch (e) {
      return reply({ error: '解析失敗：' + e.message }, 500);
    }
  },
};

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
    if (!out.name) out.name = parts[0];
    if (parts.length > 1) out.address = parts.slice(1).join(', ');
  }
  return out;
}

function meta(html, prop) {
  const m = html.match(new RegExp(`<meta[^>]+(?:property|itemprop|name)=["']${prop}["'][^>]*content=["']([^"']*)["']`, 'i'))
         || html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|itemprop|name)=["']${prop}["']`, 'i'));
  return m ? m[1].replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"') : '';
}

function fromHtml(html) {
  const out = {};
  const img = meta(html, 'og:image');
  const c = (img.match(/center=(-?\d+\.\d+)%2C(-?\d+\.\d+)/) || img.match(/center=(-?\d+\.\d+),(-?\d+\.\d+)/) || []).slice(1);
  const st = (html.match(/\[\[\[[\d.]+,(-?\d+\.\d+),(-?\d+\.\d+)\]/) || []).slice(1); // [zoom, lon, lat]
  const p = num(...c) || (st.length ? num(st[1], st[0]) : null);
  if (p) Object.assign(out, p);
  const title = meta(html, 'og:title') || (html.match(/<title>([^<]*)<\/title>/) || [])[1] || '';
  const t = title.replace(/\s*-\s*Google\s*(地圖|Maps)\s*$/i, '').split(/\s*·\s*/);
  if (t[0] && !/^Google/.test(t[0])) out.name = t[0].trim();
  if (t[1]) out.address = t.slice(1).join(' ').trim();
  return out;
}

async function geocode(q) {
  const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=tw&accept-language=zh-TW&q=${encodeURIComponent(q)}`,
    { headers: { 'user-agent': 'guoluu-fujia/1.1 (personal travel app)' } });
  if (!r.ok) return null;
  const j = await r.json();
  return j[0] ? num(j[0].lat, j[0].lon) : null;
}
