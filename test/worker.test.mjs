// Integrasi: hasil scanner (Apps Script, dengan mock) → KV palsu → Worker yang sama persis dengan yang dideploy.
import assert from 'node:assert/strict';
import worker from '../worker.js';
import { setup, runToIdle } from './fixture.mjs';
import { bucketKey as sc_bucketKey } from './load.mjs';

const { env: sc, s } = setup();
s.startScan_(false); runToIdle(s, sc);

const kvStore = sc.kv;
const INDEX = {
  async get(key, opts) {
    const type = typeof opts === 'string' ? opts : opts?.type;
    const v = kvStore[key];
    if (v === undefined) return null;
    return type === 'json' ? JSON.parse(v) : v;
  },
};
const env = { SECRET: 'rahasia123', CLIENT_ID: 'cid', CLIENT_SECRET: 'csec', REFRESH_TOKEN: 'rt', INDEX };
const B = 'https://addon.example.workers.dev/rahasia123';
const get = async (path, init) => worker.fetch(new Request(B + path, init), env);
const j = async (path) => (await get(path)).json();

// ---- akses ----
assert.equal((await worker.fetch(new Request('https://x.dev/salah/manifest.json'), env)).status, 404);
assert.equal((await worker.fetch(new Request('https://x.dev/'), env)).status, 200);
{ // endpoint purge
  const calls = [];
  const ok = await worker.fetch(new Request(B + '/purge'), env, { cache: { purge: async (o) => { calls.push(o); return { success: true }; } } });
  assert.equal(ok.status, 200);
  assert.deepEqual(calls, [{ purgeEverything: true }]);
  assert.equal((await worker.fetch(new Request(B + '/purge'), env)).status, 501, 'tanpa ctx.cache: pesan jelas, bukan crash');
  assert.equal((await worker.fetch(new Request('https://x.dev/salah/purge'), env, { cache: { purge: async () => { calls.push('x'); } } })).status, 404);
  assert.equal(calls.length, 1, 'kode rahasia salah: purge tidak dijalankan');
  const lim = await (await worker.fetch(new Request(B + '/purge'), env, { cache: { purge: async () => ({ success: false }) } })).json();
  assert.equal(lim.ok, false);
  console.log('endpoint purge OK');
}
const man = await j('/manifest.json');
assert.deepEqual(man.catalogs.map((c) => c.id), ['gd-movies', 'gd-series', 'gd-kdrama', 'gd-cdrama', 'gd-anime', 'gd-donghua', 'gd-anime-movies']);
assert.deepEqual(man.idPrefixes, ['gd_', 'tmdb:']);
assert.ok(man.resources.some((r) => r.name === 'stream' && r.idPrefixes.includes('gd_') && r.idPrefixes.includes('tmdb:')));
assert.equal(man.name, 'Drive Pribadi');
const man2 = await (await worker.fetch(new Request(B + '/manifest.json'), { ...env, ADDON_NAME: 'Koleksi Eri' })).json();
assert.equal(man2.name, 'Koleksi Eri', 'ADDON_NAME mengganti nama addon');
assert.equal(man2.id, man.id, 'ID addon tetap');
const opt = await get('/manifest.json', { method: 'OPTIONS' });
assert.equal(opt.status, 204);

// ---- katalog ----
const movies = (await j('/catalog/movie/gd-movies.json')).metas;
assert.equal(movies.length, 3);
assert.ok(movies.find((m) => m.name === 'Inception' && m.releaseInfo === '2010' && m.poster));
assert.equal((await j('/catalog/movie/gd-movies/skip=100.json')).metas.length, 0);
const series = (await j('/catalog/series/gd-series.json')).metas;
assert.equal(series.length, 2, 'anime tidak ikut di katalog Serial');
assert.ok(!series.find((m) => m.id === 'gd_anilist_154587'));
const anime = (await j('/catalog/series/gd-anime.json')).metas;
assert.deepEqual(anime.map((m) => m.id), ['gd_anilist_154587']);
assert.equal(anime[0].type, 'series');
assert.equal((await j('/catalog/series/gd-anime/search=frieren.json')).metas.length, 1);
assert.equal((await j('/catalog/series/gd-series/search=frieren.json')).metas.length, 0);
assert.deepEqual((await j('/catalog/movie/gd-anime-movies.json')).metas, []);
assert.deepEqual((await j('/catalog/movie/tidak-ada.json')).metas, []);
assert.equal((await j('/catalog/movie/gd-movies/search=incep.json')).metas[0].id, 'tmdb:27205');
assert.equal((await j('/catalog/series/gd-anime/search=frieren.json')).metas[0].id, 'gd_anilist_154587');
assert.equal((await j('/catalog/series/gd-series/search=Breaking%20Bad.json')).metas[0].name, 'Breaking Bad');
assert.equal((await j('/catalog/series/gd-series/search=zzzz.json')).metas.length, 0);
assert.equal((await j('/catalog/series/gd-series/search=bad&skip=0.json')).metas.length, 1);
assert.equal((await j('/catalog/tv/gd-series.json')).metas.length, 0);

// ---- meta ----
const mm = (await j('/meta/series/tmdb:1396.json')).meta;
assert.equal(mm.name, 'Breaking Bad');
assert.deepEqual(mm.videos.map((v) => [v.id, v.season, v.episode]), [['tmdb:1396:1:1', 1, 1], ['tmdb:1396:1:2', 1, 2]]);
assert.ok(mm.videos[0].released < mm.videos[1].released);
const mi = (await j('/meta/movie/tmdb:27205.json')).meta;
assert.equal(mi.description, 'Dream heist.');
assert.equal(mi.videos, undefined);
assert.equal((await j('/meta/movie/gd_tidak_ada.json')).meta, null);
const an = (await j('/meta/series/gd_anilist_154587.json')).meta;
assert.deepEqual(an.videos.map((v) => v.episode), [5, 6]);

// ---- tiruan Google (OAuth + Drive) ----
let oauthCalls = 0, driveCalls = [], driveMode = 'ok', oauthFail = false;
globalThis.fetch = async (url, init = {}) => {
  url = String(url);
  if (url.startsWith('https://oauth2.googleapis.com/token')) {
    if (oauthFail) return new Response('{"error":"invalid_grant"}', { status: 400 });
    oauthCalls++;
    const p = new URLSearchParams(init.body);
    assert.equal(p.get('refresh_token'), 'rt'); assert.equal(p.get('grant_type'), 'refresh_token');
    return new Response(JSON.stringify({ access_token: 'tok' + oauthCalls, expires_in: 3600 }), { status: 200 });
  }
  if (url.startsWith('https://www.googleapis.com/drive/v3/files/')) {
    driveCalls.push({ url, auth: init.headers.authorization, range: init.headers.range, method: init.method });
    if (driveMode === 'expired' && init.headers.authorization === 'Bearer tok1') return new Response('', { status: 401 });
    if (driveMode === 'missing') return new Response('not found', { status: 404 });
    if (driveMode === 'quota') return new Response('{"error":"downloadQuotaExceeded"}', { status: 403 });
    const body = new Uint8Array(100).fill(7);
    if (init.headers.range) return new Response(body.slice(10, 20), { status: 206, headers: { 'content-range': 'bytes 10-19/100', 'content-length': '10', 'content-type': 'application/octet-stream' } });
    return new Response(body, { status: 200, headers: { 'content-length': '100', 'content-type': 'application/octet-stream' } });
  }
  if (url.startsWith('https://v3-cinemeta.strem.io/meta/')) {
    const map = { 'movie/tt1375666': 27205, 'series/tt0903747': 1396 };
    const n = map[url.match(/meta\/(.*)\.json$/)[1]];
    return new Response(JSON.stringify(n ? { meta: { moviedb_id: n } } : {}), { status: 200 });
  }
  if (url.startsWith('https://api.themoviedb.org/3/find/tt7777777'))
    return new Response('{"movie_results":[{"id":27205}],"tv_results":[]}', { status: 200 });
  if (url.startsWith('https://api.themoviedb.org/3/find/')) return new Response('', { status: 401 });
  throw new Error('fetch tak dikenal ' + url);
};
// ---- stream: dua jalur (langsung + via Worker) ----
const withMode = async (mode, path) => (await (await worker.fetch(new Request(B + path), { ...env, STREAM_MODE: mode })).json()).streams;
// OAuth gagal → hanya jalur Worker (juga pada mode direct, supaya tetap bisa diputar)
oauthFail = true;
const fb = await withMode('direct', '/stream/movie/tmdb:27205.json');
assert.deepEqual(fb.map((x) => x.name), ['Drive\nVia Worker']);
oauthFail = false;
let sm = (await j('/stream/movie/tmdb:27205.json')).streams;
assert.equal(sm.length, 2, 'bawaan: Langsung + Via Worker');
const direct = sm[0], viaW = sm[1];
assert.ok(direct.url.startsWith('https://www.googleapis.com/drive/v3/files/') && direct.url.includes('alt=media'));
assert.equal(direct.behaviorHints.proxyHeaders.request.Authorization, 'Bearer tok1');
assert.ok(direct.title.startsWith('Langsung (Google)'));
assert.ok(!/0A[A-Za-z0-9_-]{16,}/.test(sm.map((x) => x.title).join(' ')), 'ID Shared Drive tidak tampil di judul stream');
assert.ok(viaW.url.startsWith(B + '/file/'));
assert.ok(viaW.url.endsWith(encodeURIComponent('Inception (2010) 1080p.mkv')));
assert.ok(viaW.title.startsWith('Via Worker • Film'));
assert.ok(!JSON.stringify(viaW).includes('tok1'), 'jalur Worker tidak membocorkan token');
const ss = (await j('/stream/series/tmdb:1396%3A1%3A2.json')).streams;
assert.equal(ss.length, 2);
assert.deepEqual((await j('/stream/series/tmdb:1396%3A1%3A9.json')).streams, []);
assert.deepEqual((await j('/stream/series/tmdb:1396.json')).streams, []);
const fr = (await j('/stream/series/gd_anilist_154587:1:6.json')).streams;
assert.equal(fr.length, 2);
// ID IMDb (yang dikirim Nuvio) diterjemahkan ke ID addon
assert.ok(man.resources.find((r) => r.name === 'stream').idPrefixes.includes('tt'));
assert.ok(!man.resources.find((r) => r.name === 'meta').idPrefixes.includes('tt'));
assert.equal((await j('/stream/movie/tt1375666.json')).streams.length, 2);
assert.equal((await j('/stream/series/tt0903747%3A1%3A2.json')).streams.length, 2);
assert.deepEqual((await j('/stream/movie/tt0000000.json')).streams, []);
const viaKey = async (id) => (await (await worker.fetch(new Request(B + `/stream/movie/${id}.json`), { ...env, TMDB_KEY: 'k' })).json()).streams;
assert.equal((await viaKey('tt7777777')).length, 2, 'TMDB /find dipakai jika TMDB_KEY ada');
assert.equal((await viaKey('tt1375666')).length, 2, 'TMDB gagal → Cinemeta');
// STREAM_MODE
assert.deepEqual((await withMode('worker', '/stream/movie/tmdb:27205.json')).map((x) => x.name), ['Drive\nVia Worker']);
assert.deepEqual((await withMode('direct', '/stream/movie/tmdb:27205.json')).map((x) => x.name), ['Drive\nLangsung']);

// ---- proxy video ----
const fileUrl = viaW.url.slice(B.length);
let r = await get(fileUrl);
assert.equal(r.status, 200);
assert.equal(r.headers.get('content-type'), 'video/x-matroska');
assert.equal(r.headers.get('accept-ranges'), 'bytes');
assert.equal((await r.arrayBuffer()).byteLength, 100);
r = await get(fileUrl, { headers: { range: 'bytes=10-19' } });
assert.equal(r.status, 206);
assert.equal(r.headers.get('content-range'), 'bytes 10-19/100');
assert.equal((await r.arrayBuffer()).byteLength, 10);
assert.equal(driveCalls[1].range, 'bytes=10-19');
assert.ok(driveCalls[0].url.includes('alt=media') && driveCalls[0].url.includes('supportsAllDrives=true'));
assert.equal(oauthCalls, 1, 'token di-cache antar permintaan');
r = await get(fileUrl, { method: 'HEAD' });
assert.equal(r.status, 200); assert.equal(driveCalls.at(-1).method, 'HEAD');

driveMode = 'expired';
await get('/file/abc/x.mp4'); // token tok1 ditolak → refresh → tok2
assert.equal(oauthCalls, 2);
r = await get('/file/abc/x.mp4'); assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'video/mp4');
driveMode = 'missing'; assert.equal((await get('/file/zzz/x.mkv')).status, 404);
driveMode = 'quota'; r = await get('/file/zzz/x.mkv'); assert.equal(r.status, 502); assert.ok((await r.text()).includes('downloadQuotaExceeded'));

// ---- status & KV kosong ----
assert.equal((await j('/status')).movies, 3);
const empty = { SECRET: 's', INDEX: { get: async () => null } };
const e1 = await worker.fetch(new Request('https://x.dev/s/catalog/movie/gd-movies.json'), empty);
assert.deepEqual(await e1.json(), { metas: [] });
const e2 = await worker.fetch(new Request('https://x.dev/s/catalog/movie/gd-movies/search=a.json'), empty);
assert.deepEqual(await e2.json(), { metas: [] });
assert.deepEqual(await (await worker.fetch(new Request('https://x.dev/s/status'), empty)).json().then((x) => Object.keys(x)), ['info']);
// Film dan serial TMDB berangka sama ('tmdb:555') tidak boleh saling menimpa
{
  const kv2 = {};
  const sm = 'movie|tmdb:555', ss = 'series|tmdb:555';
  const put = (k, o) => { const b = kv2[bucketKeyOf(k)] ? JSON.parse(kv2[bucketKeyOf(k)]) : {}; b[k] = o; kv2[bucketKeyOf(k)] = JSON.stringify(b); };
  const bucketKeyOf = (k) => sc_bucketKey(k);
  put(sm, { t: 'movie', n: 'Film 555', y: 2020, p: '', b: '', o: '', f: [['fM', 'D', 'a.mkv', 1, null, null]] });
  put(ss, { t: 'series', n: 'Serial 555', y: 2021, p: '', b: '', o: '', f: [['fS', 'D', 'b.mkv', 1, 1, 1]] });
  const env2 = { SECRET: 's', INDEX: { async get(key, opts) { const v = kv2[key]; if (v === undefined) return null; return (typeof opts === 'string' ? opts : opts?.type) === 'json' ? JSON.parse(v) : v; } } };
  const g = async (path) => (await worker.fetch(new Request('https://x.dev/s' + path), env2)).json();
  assert.equal((await g('/meta/movie/tmdb%3A555.json')).meta.name, 'Film 555');
  assert.equal((await g('/meta/series/tmdb%3A555.json')).meta.name, 'Serial 555');
}
console.log('WORKER (integrasi scanner → worker): semua tes lulus');
