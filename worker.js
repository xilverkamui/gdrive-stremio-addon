// Addon Stremio pribadi untuk Google Shared Drive — Worker "hanya melayani" (v3, paket Free cukup).
//
// Worker ini TIDAK memindai Drive. Pemindaian dilakukan Google Apps Script (apps-script/Code.gs)
// yang menulis hasilnya ke Cloudflare KV. Worker hanya:
//   1. membaca KV  → manifest, katalog, pencarian, meta, daftar stream untuk Nuvio/Stremio
//   2. proxy video → mengalirkan file dari Drive (mendukung seek/Range) memakai OAuth refresh token Anda
//
// Pengaturan (Cloudflare → Workers → Settings → Variables and Secrets / Bindings):
//   Secret : SECRET         string acak panjang; jadi bagian dari URL addon
//   Secret : CLIENT_ID      OAuth client ID (Google Cloud)
//   Secret : CLIENT_SECRET  OAuth client secret
//   Secret : REFRESH_TOKEN  refresh token akun Google Anda (scope drive.readonly)
//   Secret : TMDB_KEY       opsional; untuk mengenali permintaan stream ber-ID IMDb (tanpa ini memakai Cinemeta)
//   KV     : INDEX          binding ke KV namespace yang sama dengan yang diisi Apps Script
//
// Tata letak KV (ditulis scanner, dibaca di sini):
//   b:<3 hex>            bucket judul: { "<id>": { t, n, y, p, b, o, f:[[fileId, drive, nama, ukuran, season, episode], ...] } }
//   cat:movie:<n>        halaman katalog (100 meta per halaman), juga cat:series:<n>
//   names:movie|series   baris "namaLowercase \t id \t nama \t tahun \t poster" untuk pencarian
//   status               ringkasan scan terakhir

const BUCKETS = 512;   // HARUS sama dengan Code.gs
const PAGE_SIZE = 100; // HARUS sama dengan Code.gs
const SEARCH_LIMIT = 30;

// FNV-1a 32-bit. HARUS identik dengan Code.gs.
function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}
// Kunci penyimpanan satu judul: jenis + ID (film dan serial TMDB bisa berangka sama). HARUS identik dengan storeKey_ di Code.gs.
function storeKey(type, id) { return (type === 'movie' ? 'movie' : 'series') + '|' + id; }
function bucketKey(id) {
  return 'b:' + (fnv1a(id) % BUCKETS).toString(16).padStart(3, '0');
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET, HEAD, OPTIONS',
  'access-control-expose-headers': 'Content-Length, Content-Range, Accept-Ranges',
};
// Katalog boleh disimpan 1 jam (lalu tetap tampil sampai 1 hari sambil diperbarui) (data hanya berubah setelah "Kirim ke Cloudflare"). Meta/stream/status tetap no-store.
const CACHE_CATALOG = 'public, max-age=3600, stale-while-revalidate=86400';
const json = (obj, status = 200, cache = 'no-store') =>
  new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': cache, ...CORS } });
const text = (s, status = 200) => new Response(s, { status, headers: { 'content-type': 'text/plain; charset=utf-8', ...CORS } });
const safeDecode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };

// Katalog ↔ daftar di KV (cat:<list>:<halaman>, names:<list>). Harus sama dengan CATALOG_LISTS di Code.gs.
// Anime dipisah dari Film/Serial supaya tidak tampil dobel; jenisnya tetap movie/series agar addon lain tetap kompatibel.
const CATALOGS = [
  { id: 'gd-movies', type: 'movie', name: 'Drive • Film', list: 'movie' },
  { id: 'gd-series', type: 'series', name: 'Drive • Series', list: 'series' },
  { id: 'gd-kdrama', type: 'series', name: 'Drive • Drama Korea', list: 'kdrama' },
  { id: 'gd-cdrama', type: 'series', name: 'Drive • Drama China', list: 'cdrama' },
  { id: 'gd-anime', type: 'series', name: 'Drive • Anime', list: 'anime' },
  { id: 'gd-donghua', type: 'series', name: 'Drive • Donghua', list: 'donghua' },
  { id: 'gd-anime-movies', type: 'movie', name: 'Drive • Film Anime', list: 'animemovie' },
];
const MANIFEST = {
  id: 'local.gdrive.pribadi',
  version: '3.3.0',
  name: 'Drive Pribadi',
  description: 'Film, serial, dan anime dari Google Shared Drive pribadi.',
  resources: [
    'catalog',
    { name: 'meta', types: ['movie', 'series'], idPrefixes: ['gd_', 'tmdb:'] },
    // 'tt' hanya untuk stream: Nuvio mengubah 'tmdb:<angka>' menjadi ID IMDb sebelum meminta stream.
    // meta sengaja tidak menerima 'tt' supaya halaman detail judul lain tidak diambil alih addon ini.
    { name: 'stream', types: ['movie', 'series'], idPrefixes: ['gd_', 'tmdb:', 'tt'] },
  ],
  types: ['movie', 'series'],
  idPrefixes: ['gd_', 'tmdb:'],
  catalogs: CATALOGS.map((c) => ({ type: c.type, id: c.id, name: c.name, extra: [{ name: 'search' }, { name: 'skip' }] })),
  behaviorHints: { configurable: false },
};

function parseExtra(seg) {
  const out = {};
  if (!seg) return out;
  for (const part of seg.split('&')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i)] = part.slice(i + 1);
  }
  return out;
}
function fmtSize(n) {
  if (!n) return '';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return (n >= 10 || i === 0 ? Math.round(n) : n.toFixed(1)) + ' ' + u[i];
}
const kvJson = (env, key) => env.INDEX.get(key, { type: 'json', cacheTtl: 300 });
const kvText = (env, key) => env.INDEX.get(key, { type: 'text', cacheTtl: 300 });

async function getItem(env, type, id) {
  const sk = storeKey(type, id);
  const bucket = await kvJson(env, bucketKey(sk));
  return bucket && bucket[sk] ? bucket[sk] : null;
}

// ---------------------------------------------------------------------
// Katalog & pencarian
// ---------------------------------------------------------------------
async function catalog(env, cat, extra) {
  const type = cat.type;
  if (extra.search) {
    const q = extra.search.toLowerCase().replace(/[\t\r\n]+/g, ' ').trim();
    if (!q) return { metas: [] };
    const names = await kvText(env, 'names:' + cat.list);
    const metas = [];
    if (names && names !== '-') {
      let pos = 0;
      while (metas.length < SEARCH_LIMIT) {
        const i = names.indexOf(q, pos);
        if (i < 0) break;
        const start = names.lastIndexOf('\n', i) + 1;
        let end = names.indexOf('\n', i);
        if (end < 0) end = names.length;
        const line = names.slice(start, end);
        const f = line.split('\t');
        // cocok hanya jika ada di kolom pertama (nama huruf kecil)
        if (i < start + f[0].length) {
          const m = { id: f[1], type, name: f[2] };
          if (f[4]) m.poster = f[4];
          if (f[3]) m.releaseInfo = f[3];
          metas.push(m);
        }
        pos = end + 1;
      }
    }
    return { metas };
  }
  const skip = Math.max(0, parseInt(extra.skip || '0', 10) || 0);
  const page = Math.floor(skip / PAGE_SIZE);
  const metas = (await kvJson(env, `cat:${cat.list}:${page}`)) || [];
  return { metas };
}

// ---------------------------------------------------------------------
// Meta & stream
// ---------------------------------------------------------------------
// Tanggal buatan hanya untuk urutan musim/episode (data asli tidak dipindai).
const releasedFor = (season, ep) => new Date(946684800000 + ((season || 0) * 10000 + (ep || 0)) * 60000).toISOString();

async function meta(env, type, id) {
  const it = await getItem(env, type, id);
  if (!it) return { meta: null };
  const m = { id, type: it.t, name: it.n };
  if (it.p) m.poster = it.p;
  if (it.b) m.background = it.b;
  if (it.o) m.description = it.o;
  if (it.y) { m.year = it.y; m.releaseInfo = String(it.y); }
  if (it.t === 'series') {
    const seen = new Set();
    m.videos = [];
    for (const f of it.f) {
      const [, , , , season, ep, epEnd] = f;
      if (ep === null || ep === undefined) continue;
      const s = season ?? 1;
      const vid = `${id}:${s}:${ep}`;
      if (seen.has(vid)) continue;
      seen.add(vid);
      // file berisi beberapa episode (mis. 1–25) tampil sebagai satu entri "Episode 1–25"
      m.videos.push({ id: vid, title: epEnd ? `Episode ${ep}–${epEnd}` : `Episode ${ep}`, season: s, episode: ep, released: releasedFor(s, ep) });
    }
  }
  return { meta: m };
}

// ID IMDb (tt…) → ID addon (tmdb:<angka>). Memakai TMDB jika secret TMDB_KEY diisi (paling cocok, karena
// Nuvio mengambil ID IMDb dari TMDB); tanpa itu, atau jika TMDB gagal, memakai Cinemeta (tanpa key).
async function lookupJson(url, headers = {}) {
  try {
    const res = await fetch(url, { headers, cf: { cacheTtlByStatus: { '200-299': 86400, '300-599': 0 } } });
    return res.ok ? await res.json() : null;
  } catch { return null; }
}
async function tmdbIdFromImdb(env, type, imdb) {
  const key = String(env.TMDB_KEY || '').trim();
  if (key) {
    const long = key.length > 40; // Read Access Token (v4) vs API key (v3)
    const data = await lookupJson(
      `https://api.themoviedb.org/3/find/${imdb}?external_source=imdb_id` + (long ? '' : '&api_key=' + encodeURIComponent(key)),
      long ? { authorization: 'Bearer ' + key } : {});
    const hit = data && (type === 'movie' ? data.movie_results : data.tv_results);
    if (hit && hit[0]) return 'tmdb:' + hit[0].id;
  }
  const data = await lookupJson(`https://v3-cinemeta.strem.io/meta/${type === 'movie' ? 'movie' : 'series'}/${imdb}.json`);
  const n = data && data.meta && data.meta.moviedb_id;
  return n ? 'tmdb:' + n : null;
}

// Dua jalur putar per file (STREAM_MODE: both | direct | worker; bawaan both):
//   direct = pemutar mengambil video langsung dari Google; Worker hanya memberi alamat + token di header
//            (behaviorHints.proxyHeaders). Video tidak lewat Cloudflare. Token berlaku ±1 jam.
//   worker = video dialirkan lewat Worker (/file/…), token diperbarui otomatis.
function streamMode(env) {
  const m = String(env.STREAM_MODE || 'both').toLowerCase().trim();
  return m === 'direct' || m === 'worker' ? m : 'both';
}
async function streams(env, type, rawId, origin) {
  let id = rawId, season = null, episode = null;
  if (type === 'series') {
    const m = rawId.match(/^(.*):(\d+):(\d+)$/);
    if (!m) return { streams: [] };
    id = m[1]; season = Number(m[2]); episode = Number(m[3]);
  }
  if (/^tt\d+$/.test(id)) {
    id = await tmdbIdFromImdb(env, type, id);
    if (!id) return { streams: [] };
  }
  const it = await getItem(env, type, id);
  if (!it) return { streams: [] };
  const files = it.f.filter((f) => (type === 'series' ? (f[4] ?? 1) === season && f[5] === episode : true));
  if (!files.length) return { streams: [] };
  const mode = streamMode(env);
  // token untuk jalur langsung: minta yang masih panjang masa berlakunya supaya tontonan panjang tidak putus
  let token = null;
  if (mode !== 'worker') {
    try { token = await accessToken(env, false, 50 * 60 * 1000); } catch (e) { token = null; } // gagal → jalur Worker saja
  }
  const out = [];
  for (const [fileId, drive, name, size] of files) {
    // Kolom drive berisi ID Shared Drive jika DRIVES tidak diberi label; ID tidak berguna dibaca → disembunyikan, label tetap tampil.
    const label = /^[A-Za-z0-9_-]{18,}$/.test(String(drive || '')) ? '' : drive;
    const info = [label, fmtSize(size)].filter(Boolean).join(' • ');
    if (token) {
      out.push({
        name: 'Drive\nLangsung',
        title: 'Langsung (Google)' + (info ? ' • ' + info : '') + '\n' + name,
        url: `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true&acknowledgeAbuse=true`,
        behaviorHints: { notWebReady: true, filename: name, bingeGroup: 'gd-direct', proxyHeaders: { request: { Authorization: 'Bearer ' + token } } },
      });
    }
    if (mode !== 'direct' || !token) {
      out.push({
        name: 'Drive\nVia Worker',
        title: 'Via Worker' + (info ? ' • ' + info : '') + '\n' + name,
        url: `${origin}/${env.SECRET}/file/${fileId}/${encodeURIComponent(name)}`,
        behaviorHints: { notWebReady: false, filename: name, bingeGroup: 'gd-worker' },
      });
    }
  }
  return { streams: out };
}

// ---------------------------------------------------------------------
// Proxy video (OAuth refresh token → access token → Drive alt=media)
// ---------------------------------------------------------------------
let tokenCache = { token: null, exp: 0 };
// minValidMs: token dari cache hanya dipakai jika masih berlaku selama itu (jalur langsung butuh ±50 menit)
async function accessToken(env, force = false, minValidMs = 60000) {
  if (!force && tokenCache.token && Date.now() < tokenCache.exp - minValidMs) return tokenCache.token;
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.CLIENT_ID, client_secret: env.CLIENT_SECRET, refresh_token: env.REFRESH_TOKEN, grant_type: 'refresh_token',
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) throw new Error('OAuth gagal: ' + (data.error_description || data.error || res.status));
  tokenCache = { token: data.access_token, exp: Date.now() + (data.expires_in || 3600) * 1000 };
  return tokenCache.token;
}
const MIME = { mkv: 'video/x-matroska', mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', avi: 'video/x-msvideo', mov: 'video/quicktime', ts: 'video/mp2t', mpg: 'video/mpeg', mpeg: 'video/mpeg', wmv: 'video/x-ms-wmv' };

async function proxyFile(request, env, fileId, fileName) {
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true&acknowledgeAbuse=true`;
  const call = async (force) => {
    const headers = { authorization: 'Bearer ' + (await accessToken(env, force)) };
    const range = request.headers.get('range');
    if (range) headers.range = range;
    return fetch(url, { method: request.method === 'HEAD' ? 'HEAD' : 'GET', headers });
  };
  let up;
  try {
    up = await call(false);
    if (up.status === 401) up = await call(true);
  } catch (e) {
    return text(String(e.message || e), 502);
  }
  if (!up.ok && up.status !== 206) {
    const body = await up.text().catch(() => '');
    return text(`Drive menolak (HTTP ${up.status}). ${body.slice(0, 300)}`, up.status === 404 ? 404 : 502);
  }
  const h = new Headers(CORS);
  for (const k of ['content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified']) {
    const v = up.headers.get(k);
    if (v) h.set(k, v);
  }
  if (!h.has('accept-ranges')) h.set('accept-ranges', 'bytes');
  const ext = (fileName.match(/\.([a-z0-9]+)$/i) || [])[1];
  h.set('content-type', MIME[(ext || '').toLowerCase()] || up.headers.get('content-type') || 'application/octet-stream');
  h.set('cache-control', 'no-store');
  return new Response(request.method === 'HEAD' ? null : up.body, { status: up.status, headers: h });
}

// ---------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------
export default {
  async fetch(request, env, ctx) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const url = new URL(request.url);
    const parts = url.pathname.split('/').filter(Boolean).map(safeDecode);
    if (!env.SECRET || parts[0] !== env.SECRET) {
      return text('Addon pribadi. Buka URL lengkap yang berisi kode rahasia Anda.', parts.length ? 404 : 200);
    }
    const [, kind, a, b, c] = parts;
    const origin = url.origin;

    try {
      // nama addon bisa diganti lewat variabel ADDON_NAME di Cloudflare (Settings → Variables and Secrets), tanpa ubah kode
      if (kind === 'manifest.json') return json(env.ADDON_NAME ? { ...MANIFEST, name: String(env.ADDON_NAME) } : MANIFEST);

      // Hapus cache katalog di Cloudflare (Workers Cache). Buka alamatnya di browser setelah memublikasikan di luar jadwal.
      if (kind === 'purge') {
        const c = (ctx && ctx.cache) || null;
        if (!c || typeof c.purge !== 'function') return json({ ok: false, info: 'Purge tidak tersedia di runtime ini. Aktifkan Cache di Settings → Runtime lalu Deploy, atau deploy versi baru Worker.' }, 501);
        const r = await c.purge({ purgeEverything: true });
        return json({ ok: !r || r.success !== false, info: r && r.success === false ? 'Purge ditolak (kemungkinan kena batas laju). Coba lagi beberapa menit lagi.' : 'Cache katalog dihapus. Muat ulang Nuvio.' });
      }

      if (kind === 'status') {
        const s = await env.INDEX.get('status', 'json');
        return json(s || { info: 'Belum ada hasil scan. Jalankan scan dari Google Sheet.' });
      }

      if (kind === 'file' && a) {
        return await proxyFile(request, env, a, b || '');
      }

      const strip = (s) => (s || '').replace(/\.json$/i, '');
      if (kind === 'catalog' && a && b) {
        const cat = CATALOGS.find((x) => x.type === a && x.id === strip(b));
        if (!cat) return json({ metas: [] });
        const extra = parseExtra(strip(c));
        // hasil pencarian (extra.search) tidak disimpan; daftar katalog biasa disimpan 1 jam
        return json(await catalog(env, cat, extra), 200, extra.search ? 'no-store' : CACHE_CATALOG);
      }
      if (kind === 'meta' && a && b) {
        return json(await meta(env, a, strip(b)));
      }
      if (kind === 'stream' && a && b) {
        return json(await streams(env, a, strip(b), origin));
      }
      return text('Tidak ditemukan', 404);
    } catch (e) {
      return json({ error: String(e && e.message || e) }, 500);
    }
  },
};
