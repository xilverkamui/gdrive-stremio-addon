import assert from 'node:assert/strict';
import { loadScript } from './load.mjs';
import { makeEnv } from './mocks.mjs';
import { fakeDrives, setup, runToIdle, col, titlesRows, mockTmdb, mockAnilist, F } from './fixture.mjs';
// ---------- 1. scan penuh ----------
{
  const { env, s, queries } = setup();
  assert.ok(s.startScan_(false).includes('dimulai'));
  assert.equal(env.activeTriggers('continueScan'), 1, 'trigger lanjutan dibuat');
  const runs = runToIdle(s, env);
  assert.equal(env.activeTriggers('continueScan'), 0, 'trigger lanjutan dihapus saat selesai');

  const status = JSON.parse(env.kv.status);
  assert.equal(status.movies, 3); // Inception, Parasite, Obscure
  assert.equal(status.series, 3);
  assert.equal(status.files, 8);

  const rows = titlesRows(env);
  const by = Object.fromEntries(rows.map((r) => [r[col.guess], r]));
  assert.equal(by['Inception'][col.ext], 'movie:27205');
  assert.equal(by['Breaking Bad'][col.ext], 'tv:1396');
  assert.equal(by['Sousou no Frieren'][col.src], 'anilist');
  assert.equal(by['Obscure Indie Film'][col.status], 'unmatched');
  assert.equal(by['Weird Local Show'][col.status], 'unmatched');
  // anime tidak dicari ke TMDB dengan tebakan dari folder; TMDB baru dicari setelah AniList cocok, memakai judul dari AniList
  assert.deepEqual(queries.filter((q) => q.includes('Frieren') || q.includes('フリーレン')),
    ["/search/tv Frieren: Beyond Journey's End", '/search/tv Sousou no Frieren', '/search/tv 葬送のフリーレン']);
  assert.equal(by['Sousou no Frieren'][col.tmdb], 'none', 'tidak ada padanan TMDB → none');
  assert.equal(env.sheetApp.sheets.Skipped.data.slice(1).filter((r) => r && r[0]).length, 1);

  // bucket + katalog + pencarian
  const id = 'tmdb:27205';
  const sk = s.storeKey_('movie', id);
  const bucket = JSON.parse(env.kv[s.bucketKey(sk)]);
  assert.equal(bucket[sk].n, 'Inception');
  assert.equal(bucket[sk].f.length, 1);
  const cat = JSON.parse(env.kv['cat:movie:0']);
  assert.ok(cat.some((m) => m.id === id && m.type === 'movie' && m.releaseInfo === '2010'));
  const bb = JSON.parse(env.kv[s.bucketKey(s.storeKey_('series', 'tmdb:1396'))])[s.storeKey_('series', 'tmdb:1396')];
  assert.deepEqual(bb.f.map((f) => [f[4], f[5]]), [[1, 1], [1, 2]]);
  const fr = JSON.parse(env.kv[s.bucketKey(s.storeKey_('series', 'gd_anilist_154587'))])[s.storeKey_('series', 'gd_anilist_154587')];
  assert.equal(fr.n, "Frieren: Beyond Journey's End");
  assert.deepEqual(fr.f.map((f) => f[5]), [5, 6]);
  assert.ok(env.kv['names:movie'].includes('inception\ttmdb:27205\tInception\t2010'));
  assert.ok(Object.keys(env.kv).every((k) => /^(b:[0-9a-f]{3}|cat:(movie|series|kdrama|cdrama|anime|donghua|animemovie):\d+|names:(movie|series|kdrama|cdrama|anime|donghua|animemovie)|status)$/.test(k)), 'hanya kunci yang dikenal worker: ' + Object.keys(env.kv).join(','));
  // sheet Titles: bahasa asli dari TMDB/AniList
  const tdata = env.sheetApp.sheets.Titles.data;
  assert.equal(tdata[0].at(-1), 'tmdb_id');
  const L = tdata[0].indexOf('lang');
  assert.equal(tdata.find((r) => r[0] === 'movie|inception|2010')[L], 'en');
  assert.equal(tdata.find((r) => String(r[0]).startsWith('series|sousou no frieren'))[L], 'ja');
  // sheet Files: nama shared drive dan path folder
  const fdata = env.sheetApp.sheets.Files.data;
  assert.deepEqual(fdata[0].slice(9, 11), ['drive_name', 'path']);
  const fb = fdata.slice(1).filter((r) => r && r[0]);
  assert.ok(fb.every((r) => r[9] === 'Film' || r[9] === 'Serial'), 'drive_name dari DRIVES');
  assert.ok(fb.some((r) => String(r[10]).length > 0), 'path terisi');
  // DRIVES tanpa label → nama asli diambil sekali dari Drive API lalu disimpan
  env.propsStore.DRIVES = 'Film=DF, 0AXYZ'; s.ensureConfig_();
  assert.deepEqual(JSON.parse(JSON.stringify(s.driveNames_())), { Film: 'Film', '0AXYZ': 'Nama 0AXYZ' });
  s.driveNames_();
  assert.equal(env.log.drivesGet, 1, 'nama drive di-cache');
  env.propsStore.DRIVES = 'Film=DF, Serial=DS'; s.ensureConfig_();
  console.log(`scan penuh OK (${runs} eksekusi, ${env.log.kvWrites} tulis KV, ${env.log.tmdb} TMDB, ${env.log.anilist} AniList)`);

  // ---------- 2. scan ulang tanpa perubahan ----------
  const before = { ...env.log };
  const kvBefore = { ...env.kv };
  s.startScan_(false);
  runToIdle(s, env);
  assert.equal(env.log.tmdb - before.tmdb, 0, 'tidak ada TMDB ulang');
  assert.equal(env.log.anilist - before.anilist, 0, 'tidak ada AniList ulang');
  assert.equal(env.log.kvWrites - before.kvWrites, 1, 'hanya "status" yang ditulis');
  for (const k of Object.keys(kvBefore)) if (k !== 'status') assert.equal(env.kv[k], kvBefore[k]);
  console.log('scan ulang tanpa perubahan OK (1 tulis KV)');
}

// ---------- 3. perubahan: file baru, override ----------
{
  const queries = [];
  const files = fakeDrives();
  const env = makeEnv({ files, tmdb: mockTmdb(queries), anilist: mockAnilist() });
  env.setProps({ TMDB_KEY: 'k', DRIVES: 'Film=DF, Serial=DS', CF_ACCOUNT_ID: 'acc', CF_KV_NAMESPACE_ID: 'ns', CF_API_TOKEN: 'tok' });
  const s = loadScript(env.globals);
  s.startScan_(false); runToIdle(s, env);

  // override film yang gagal
  const sh = env.sheetApp.sheets.Titles;
  const idx = sh.data.findIndex((r, i) => i > 0 && r && r[col.guess] === 'Obscure Indie Film');
  sh.data[idx][col.override] = 'tmdb:movie:999';
  const kvBefore = { ...env.kv };
  s.applyOverrides();
  runToIdle(s, env);
  const row = sh.data[idx];
  assert.equal(row[col.status], 'ok');
  assert.equal(row[col.ext], 'movie:999');
  assert.ok(env.kv[s.bucketKey(s.storeKey_('movie', 'tmdb:999'))].includes('Obscure Indie Film'));
  const changed = Object.keys(env.kv).filter((k) => env.kv[k] !== kvBefore[k]);
  assert.ok(changed.length <= 6, 'hanya bagian terkait yang berubah: ' + changed.join(','));
  assert.equal(JSON.parse(env.kv.status).unmatched, 1);

  // override salah format
  sh.data[idx][col.override] = 'ngawur';
  s.applyOverrides(); runToIdle(s, env);
  assert.equal(sh.data[idx][col.status], 'unmatched');

  // file baru muncul bulan depan (judul baru + episode baru)
  files.DS.push(F('S01E03.mkv', 'fBB1'));
  files.DF.push(F('Interstellar (2014).mkv', 'fMov'));
  const tmdbBefore = env.log.tmdb;
  s.startScan_(false); runToIdle(s, env);
  const bb = JSON.parse(env.kv[s.bucketKey(s.storeKey_('series', 'tmdb:1396'))])[s.storeKey_('series', 'tmdb:1396')];
  assert.equal(bb.f.length, 3);
  assert.ok(env.kv['names:movie'].includes('interstellar'));
  assert.ok(env.log.tmdb - tmdbBefore <= 3, 'hanya judul baru yang dicari: ' + (env.log.tmdb - tmdbBefore));
  console.log('override + file baru OK');
}

// ---------- 4. kuota tulis KV harian ----------
{
  const a = setup(); a.s.startScan_(false); runToIdle(a.s, a.env);
  const b = setup({ KV_DAILY_LIMIT: '3' });
  b.s.startScan_(false);
  for (let i = 0; i < 10; i++) b.s.continueScan();
  assert.equal(b.s.getState_().stage, 'publish', 'menunggu kuota');
  assert.ok(b.env.log.kvWrites <= 3, 'tidak melewati kuota: ' + b.env.log.kvWrites);
  let days = 0;
  while (b.s.getState_().stage !== 'idle' && days < 20) { b.env.clock.offsetDays++; days++; for (let i = 0; i < 3; i++) b.s.continueScan(); }
  assert.equal(b.s.getState_().stage, 'idle');
  for (const k of Object.keys(a.env.kv)) if (k !== 'status') assert.equal(b.env.kv[k], a.env.kv[k], 'isi sama: ' + k);
  console.log(`kuota KV OK (selesai dalam ${days + 1} hari simulasi)`);
}

// ---------- 5. kuota UrlFetch harian ----------
{
  const c = setup({ FETCH_DAILY_LIMIT: '12' });
  c.s.startScan_(false);
  for (let i = 0; i < 10; i++) c.s.continueScan();
  assert.ok(c.env.log.fetch <= 12, 'UrlFetch dibatasi: ' + c.env.log.fetch);
  assert.notEqual(c.s.getState_().stage, 'idle');
  let days = 0;
  while (c.s.getState_().stage !== 'idle' && days < 20) { c.env.clock.offsetDays++; days++; for (let i = 0; i < 4; i++) c.s.continueScan(); }
  assert.equal(c.s.getState_().stage, 'idle');
  console.log(`kuota UrlFetch OK (${days + 1} hari simulasi)`);
}

// ---------- 5b. serial dipecah per bahasa: Korea, Tiongkok, sisanya ----------
{
  const { env, s } = setup({ SKIP_PUBLISH: 'true' });
  s.startScan_(false); runToIdle(s, env);
  const rows = env.sheetApp.sheets.Titles.data;
  const L = 17; // kolom lang
  const bb = rows.find((r) => r && r[col.guess] === 'Breaking Bad');
  const weird = rows.find((r) => r && r[col.guess] === 'Weird Local Show');
  bb[L] = 'ko'; weird[L] = 'zh'; weird[col.status] = 'ok'; weird[col.name] = 'Weird Local Show';
  const e = s.buildEntries_().entries;
  const names = (k) => String(e['names:' + k]);
  assert.ok(names('kdrama').includes('breaking bad'), 'ko → kdrama');
  assert.ok(!names('cdrama').includes('breaking bad'));
  assert.ok(names('cdrama').includes('weird local show'), 'zh → cdrama');
  assert.ok(!names('series').includes('breaking bad') && !names('series').includes('weird local show'), 'tidak dobel di Serial');
  assert.ok(names('series').includes('frieren') === false, 'anime tetap terpisah');
  // anime berbahasa Tiongkok → Donghua; anime lain tetap di Anime
  const fr = rows.find((r) => r && r[col.guess] === 'Sousou no Frieren');
  fr[L] = 'zh';
  let e2 = s.buildEntries_().entries;
  assert.ok(String(e2['names:donghua']).includes('frieren') && !String(e2['names:anime']).includes('frieren'), 'anime zh → donghua');
  fr[L] = 'ja';
  e2 = s.buildEntries_().entries;
  assert.ok(String(e2['names:anime']).includes('frieren') && !String(e2['names:donghua']).includes('frieren'), 'anime ja tetap di anime');
  console.log('pemisahan drama Korea/China OK');
}

// ---------- 5c. cadangan Titles sebelum scan besar ----------
{
  const { env, s } = setup({ SKIP_PUBLISH: 'true' });
  const backups = () => Object.keys(env.sheetApp.sheets).filter((n) => n.startsWith('Titles_cadangan_'));
  s.startScan_(false);
  assert.equal(backups().length, 0, 'scan pertama: Titles masih kosong, tidak ada cadangan');
  runToIdle(s, env);
  const bb = env.sheetApp.sheets.Titles.data.find((r) => r && r[col.guess] === 'Breaking Bad');
  bb[col.override] = 'tmdb:tv:1396';
  env.clock.offsetMs += 5000; s.startScan_(false);
  assert.equal(backups().length, 1, 'scan penuh membuat cadangan');
  const cp = env.sheetApp.sheets[backups()[0]].data.find((r) => r && r[col.guess] === 'Breaking Bad');
  assert.equal(cp[col.override], 'tmdb:tv:1396', 'cadangan memuat override');
  runToIdle(s, env);
  for (let i = 0; i < 3; i++) { env.clock.offsetMs += 5000; s.menuRegroup(); runToIdle(s, env); }
  assert.equal(backups().length, 2, 'hanya 2 cadangan terbaru disimpan');
  assert.ok(env.sheetApp.sheets.Titles.data.find((r) => r && r[col.guess] === 'Breaking Bad')[col.override] === 'tmdb:tv:1396', 'override tetap ada');
  console.log('cadangan Titles OK');
}

// ---------- 5d. judul alternatif (romaji/Indonesia) dan cari ulang yang belum cocok ----------
{
  const { env, s } = setup({ SKIP_PUBLISH: 'true' });
  const r = (id, title, orig, date) => ({ id, title, original_title: orig, release_date: date, poster_path: '/x.jpg', overview: 'o', original_language: 'ja' });
  // TMDB menemukan lewat judul alternatif: title (en) dan original (jepang) tidak mirip dengan nama file romaji
  const hit = s.tmdbPick_([r(1, 'Blue Summer', '青夏', '2018-07-01')], 'Ao Natsu', 2018, 'movie');
  assert.ok(hit && hit.ext_id === 'movie:1', 'hasil teratas + tahun persis dipercaya');
  assert.equal(s.tmdbPick_([r(1, 'Blue Summer', '青夏', '2018-07-01')], 'Ao Natsu', 2016, 'movie'), null, 'tahun beda → ditolak');
  assert.equal(s.tmdbPick_([r(1, 'Blue Summer', '青夏', '2018-07-01')], 'Ao Natsu', null, 'movie'), null, 'tanpa tahun → ditolak');
  assert.equal(s.tmdbPick_([r(9, 'X', 'Y', '2000-01-01'), r(1, 'Blue Summer', '青夏', '2018-07-01')], 'Ao Natsu', 2018, 'movie'), null, 'bukan hasil teratas → ditolak');
  assert.equal(s.tmdbPick_([r(1, 'Blue', '青', '2018-07-01')], 'Ao', 2018, 'movie'), null, 'satu kata → ditolak');

  s.startScan_(false); runToIdle(s, env);
  const rows = env.sheetApp.sheets.Titles.data;
  const unm = rows.filter((x, i) => i > 0 && x && x[col.status] === 'unmatched');
  assert.ok(unm.length >= 2);
  unm[0][col.override] = 'none'; // baris ber-override tidak ikut dicari ulang
  const nOverride = unm.filter((x) => String(x[col.override] || '').trim()).length;
  env.sheetApp.alerts.length = 0; env.sheetApp.confirm.asked.length = 0;
  s.menuRetryUnmatched();
  assert.ok(env.sheetApp.confirm.asked[0].includes('Judul yang belum cocok dicari lagi'), 'ada konfirmasi sebelum mulai');
  assert.ok(env.sheetApp.alerts.at(-1).startsWith((unm.length - nOverride) + ' judul'), 'hanya yang tanpa override: ' + env.sheetApp.alerts.at(-1));
  runToIdle(s, env);
  assert.equal(s.getState_().stage, 'idle');
  assert.equal(unm[0][col.status], 'unmatched', 'baris ber-override tidak diubah oleh cari ulang');
  s.applyOverrides(); runToIdle(s, env);
  assert.equal(unm[0][col.status], 'local', "override 'none' → status 'local', bukan 'unmatched'");
  assert.ok(Object.keys(env.sheetApp.sheets).some((n) => n.startsWith('Titles_cadangan_')), 'cadangan dibuat sebelum cari ulang');
  env.sheetApp.confirm.answer = 'NO'; env.sheetApp.alerts.length = 0;
  const before = JSON.stringify(env.sheetApp.sheets.Titles.data);
  s.menuRetryUnmatched();
  assert.equal(JSON.stringify(env.sheetApp.sheets.Titles.data), before, 'dibatalkan: tidak ada perubahan');
  env.sheetApp.confirm.answer = 'YES';
  console.log('judul alternatif dan cari ulang OK');
}

// ---------- 6. Cloudflare error ----------
{
  const queries = [];
  const env = makeEnv({ files: fakeDrives(), tmdb: mockTmdb(queries), anilist: mockAnilist(), kvFail: true });
  env.setProps({ TMDB_KEY: 'k', DRIVES: 'Film=DF, Serial=DS', CF_ACCOUNT_ID: 'acc', CF_KV_NAMESPACE_ID: 'ns', CF_API_TOKEN: 'bad' });
  const s = loadScript(env.globals);
  s.startScan_(false);
  for (let i = 0; i < 8; i++) s.continueScan();
  const st = s.getState_();
  assert.notEqual(st.stage, 'idle');
  assert.ok(st.lastError.includes('Cloudflare KV gagal'), st.lastError);
  console.log('error Cloudflare ditangani OK');
}

// ---------- 6a. error sesaat saat kirim: Status menandai sudah pulih ----------
{
  const c = setup();
  const real = c.env.globals.UrlFetchApp.fetch;
  let failed = false;
  c.env.globals.UrlFetchApp.fetch = (url, opt) => {
    if (!failed && url.includes('/bulk')) { failed = true; throw new Error('Address unavailable: ' + url); }
    return real(url, opt);
  };
  c.s.startScan_(false);
  const cell = () => String(c.env.sheetApp.sheets.Status.data[9][1]);
  for (let i = 0; i < 20 && !failed; i++) c.s.continueScan();
  assert.ok(failed && cell().startsWith('Sedang dicoba lagi otomatis'), cell());
  runToIdle(c.s, c.env);
  assert.ok(cell().startsWith('SUDAH PULIH') && cell().includes('Address unavailable'), cell());
  // state dari versi lama (tanpa lastErrorAt) yang sudah selesai juga dibaca sebagai pulih
  const old = c.s.getState_(); delete old.lastErrorAt; delete old.recovered;
  c.env.globals.PropertiesService.getScriptProperties().setProperty('STATE', JSON.stringify(old));
  c.s.writeStatus_('cek');
  assert.ok(cell().startsWith('SUDAH PULIH'), cell());
  console.log('error yang sudah pulih ditandai di Status OK');
}

// ---------- 6b. SKIP_PUBLISH ----------
{
  const a = setup({ SKIP_PUBLISH: 'true', CF_ACCOUNT_ID: '', CF_KV_NAMESPACE_ID: '', CF_API_TOKEN: '' });
  a.s.startScan_(false); runToIdle(a.s, a.env);
  assert.equal(a.env.log.kvCalls, 0, 'tidak menyentuh Cloudflare');
  assert.equal(titlesRows(a.env).length, 6);
  assert.ok(a.env.sheetApp.sheets.Status.data[0][1].includes('SKIP_PUBLISH'));
  a.s.checkSetup();
  assert.ok(!a.env.sheetApp.alerts.at(-1).includes('KOSONG'), a.env.sheetApp.alerts.at(-1));
  // dimatikan lalu dikirim lewat menu
  a.env.propsStore.SKIP_PUBLISH = '';
  Object.assign(a.env.propsStore, { CF_ACCOUNT_ID: 'acc', CF_KV_NAMESPACE_ID: 'ns', CF_API_TOKEN: 'tok' });
  a.s.menuPublish(); runToIdle(a.s, a.env);
  assert.equal(JSON.parse(a.env.kv.status).movies, 3);
  console.log('SKIP_PUBLISH OK');
}

// ---------- 6c. pengaturan dari sheet Config ----------
{
  const queries = [];
  const env = makeEnv({ files: fakeDrives(), tmdb: mockTmdb(queries), anilist: mockAnilist() });
  const s = loadScript(env.globals); // TANPA Script Properties sama sekali
  s.onOpen();
  const cfgSheet = env.sheetApp.sheets.Config;
  assert.ok(cfgSheet, 'sheet Config dibuat saat dibuka');
  const keys = cfgSheet.data.slice(1).map((r) => r[0]);
  for (const k of ['TMDB_KEY', 'DRIVES', 'CF_API_TOKEN', 'SKIP_PUBLISH', 'ANIME_PATTERN']) assert.ok(keys.includes(k), 'baris ' + k);
  const setCfg = (k, v) => { cfgSheet.data[keys.indexOf(k) + 1][1] = v; };
  setCfg('TMDB_KEY', 'k'); setCfg('DRIVES', 'Film=DF, Serial=DS');
  setCfg('CF_ACCOUNT_ID', 'acc'); setCfg('CF_KV_NAMESPACE_ID', 'ns'); setCfg('CF_API_TOKEN', 'tok');
  setCfg('FETCH_DAILY_LIMIT', 5000); // angka dari sel harus tetap bekerja
  s.startScan_(false); runToIdle(s, env);
  assert.equal(JSON.parse(env.kv.status).movies, 3);
  // ensureConfig_ tidak menimpa nilai & tidak menggandakan baris
  s.ensureConfig_(); s.ensureConfig_();
  assert.equal(cfgSheet.data.slice(1).filter((r) => r && r[0]).length, keys.length);
  assert.equal(cfgSheet.data[keys.indexOf('TMDB_KEY') + 1][1], 'k');
  // prioritas: Config > Script Properties > bawaan
  env.propsStore.TMDB_LANG = 'id-ID';
  assert.equal(s.cfg('TMDB_LANG', 'en-US'), 'id-ID', 'cadangan dari Script Properties');
  setCfg('TMDB_LANG', 'fr-FR'); s.ensureConfig_(); // reset cache
  assert.equal(s.cfg('TMDB_LANG', 'en-US'), 'fr-FR', 'Config menang');
  setCfg('TMDB_LANG', ''); env.propsStore.TMDB_LANG = ''; s.ensureConfig_();
  assert.equal(s.cfg('TMDB_LANG', 'en-US'), 'en-US', 'bawaan');
  // penghitung kuota tidak ikut menulis ke Config
  assert.ok(!cfgSheet.data.some((r) => r && /FETCH_DAY|STATE|RUN_DAY/.test(r[0])));
  // kelompok: Wajib, Cloudflare, Google, ... dan baris judul kelompok tidak dibaca sebagai pengaturan
  const order = cfgSheet.data.slice(1).filter((r) => r && r[0]).map((r) => r[0]);
  assert.equal(order[0], '— Wajib —');
  assert.ok(order.indexOf('— Cloudflare (tujuan kirim data) —') < order.indexOf('KV_DAILY_LIMIT'));
  assert.ok(order.indexOf('— Batas Google Apps Script —') < order.indexOf('FETCH_DAILY_LIMIT'));
  assert.equal(s.cfg('— Wajib —', 'x'), 'x');
  // sheet versi lama (urutan lama + kunci tak dikenal) ditata ulang tanpa kehilangan nilai
  cfgSheet.data = [['key', 'value', 'keterangan'], ['FETCH_DAILY_LIMIT', 5000, 'lama'], ['TMDB_KEY', 'k', 'lama'], ['OLD_THING', 'abc', ''], ['DRIVES', 'Film=DF', 'lama']];
  s.ensureConfig_();
  const after = Object.fromEntries(cfgSheet.data.slice(1).filter((r) => r && r[0]).map((r) => [r[0], r[1]]));
  assert.equal(after.FETCH_DAILY_LIMIT, 5000); assert.equal(after.TMDB_KEY, 'k'); assert.equal(after.DRIVES, 'Film=DF'); assert.equal(after.OLD_THING, 'abc');
  assert.ok('— Tidak dikenal —' in after);
  assert.equal(s.cfg('FETCH_DAILY_LIMIT', 1), '5000');
  const n1 = cfgSheet.data.filter((r) => r && r[0]).length; s.ensureConfig_();
  assert.equal(cfgSheet.data.filter((r) => r && r[0]).length, n1, 'stabil');
  console.log('Config sheet OK');
}

// ---------- 6d. notifikasi email ----------
{
  // selesai (mode kirim ke Cloudflare)
  const a = setup({ NOTIFY_EMAIL: 'saya@example.com' });
  a.s.startScan_(false); runToIdle(a.s, a.env);
  assert.equal(a.env.mails.length, 1);
  assert.equal(a.env.mails[0].to, 'saya@example.com');
  assert.ok(a.env.mails[0].subject.includes('Scan selesai'));
  assert.ok(a.env.mails[0].body.includes('3 film, 3 serial'));
  // selesai (SKIP_PUBLISH)
  const b = setup({ NOTIFY_EMAIL: 'saya@example.com', SKIP_PUBLISH: 'true' });
  b.s.startScan_(false); runToIdle(b.s, b.env);
  assert.equal(b.env.mails.length, 1);
  assert.ok(b.env.mails[0].body.includes('SKIP_PUBLISH'));
  // tanpa NOTIFY_EMAIL: tidak ada email
  const c = setup(); c.s.startScan_(false); runToIdle(c.s, c.env);
  assert.equal(c.env.mails.length, 0);
  // email gagal terkirim tidak merusak scan
  const d = setup({ NOTIFY_EMAIL: 'saya@example.com' }); d.env.mailState.fail = true;
  d.s.startScan_(false); runToIdle(d.s, d.env);
  assert.equal(JSON.parse(d.env.kv.status).movies, 3);
  // berhenti karena error beruntun → satu email
  const e = makeEnv({ files: fakeDrives(), tmdb: mockTmdb([]), anilist: mockAnilist(), kvFail: true });
  e.setProps({ TMDB_KEY: 'k', DRIVES: 'Film=DF, Serial=DS', CF_ACCOUNT_ID: 'a', CF_KV_NAMESPACE_ID: 'n', CF_API_TOKEN: 'x', NOTIFY_EMAIL: 'saya@example.com' });
  const se = loadScript(e.globals); se.startScan_(false);
  for (let i = 0; i < 40; i++) se.continueScan();
  assert.equal(se.getState_().stage, 'idle');
  assert.equal(e.mails.length, 1);
  assert.ok(e.mails[0].subject.includes('error'));
  console.log('notifikasi email OK');
}

// ---------- 6e. proses ulang dari Raw ----------
{
  const a = setup();
  a.s.menuRegroup();
  assert.ok(a.env.sheetApp.alerts.at(-1).includes('kosong'), 'tanpa Raw → pesan');
  a.s.startScan_(false); runToIdle(a.s, a.env);
  const kvBefore = { ...a.env.kv };
  const before = { ...a.env.log };
  // proses ulang dari Raw: hasil harus identik dan tanpa panggilan ke drive/TMDB/AniList
  const rows = titlesRows(a.env);
  a.s.menuRegroup(); runToIdle(a.s, a.env);
  assert.equal(a.env.log.driveList - before.driveList, 0, 'drive tidak dibaca ulang');
  assert.equal(a.env.log.tmdb - before.tmdb, 0, 'tidak ada TMDB ulang');
  assert.equal(a.env.log.anilist - before.anilist, 0, 'tidak ada AniList ulang');
  assert.equal(titlesRows(a.env).length, rows.length);
  for (const k of Object.keys(kvBefore)) if (k !== 'status') assert.equal(a.env.kv[k], kvBefore[k]);
  // ditolak saat scan berjalan
  a.s.startScan_(false); a.s.menuRegroup();
  assert.ok(a.env.sheetApp.alerts.at(-1).includes('berjalan'));
  console.log('proses ulang dari Raw OK');
}

// ---------- 6f. penghitung UrlFetch 24 jam bergulir ----------
{
  const c = setup({ FETCH_DAILY_LIMIT: '12', SKIP_PUBLISH: 'true' });
  c.s.startScan_(false);
  for (let i = 0; i < 10; i++) c.s.continueScan();
  const used1 = c.env.log.fetch;
  assert.ok(used1 <= 12, 'dibatasi: ' + used1);
  // ganti hari kalender UTC tapi belum 24 jam: kuota belum boleh pulih (dulu reset di 00:00 UTC)
  c.env.clock.offsetMs = 12 * 3600 * 1000;
  for (let i = 0; i < 5; i++) c.s.continueScan();
  assert.equal(c.env.log.fetch, used1, 'belum 24 jam → tidak ada UrlFetch baru');
  // lewat 25 jam: kuota pulih
  c.env.clock.offsetMs = 26 * 3600 * 1000;
  c.s.continueScan();
  assert.ok(c.env.log.fetch > used1, 'kuota pulih setelah 24 jam');
  // migrasi: hitungan harian lama (FETCH_DAY) ikut terhitung saat FETCH_HOURS belum ada
  const m = setup({ FETCH_DAILY_LIMIT: '505', SKIP_PUBLISH: 'true' });
  m.env.propsStore.FETCH_DAY = new Date().toISOString().slice(0, 10) + ':500';
  m.s.startScan_(false);
  for (let i = 0; i < 5; i++) m.s.continueScan();
  assert.ok(m.env.log.fetch <= 5, 'sisa kuota setelah migrasi: ' + m.env.log.fetch);
  console.log('penghitung UrlFetch 24 jam bergulir OK');
}

// ---------- 6g. Google menolak karena kuota habis → jeda, bukan error ----------
{
  const c = setup({ SKIP_PUBLISH: 'true', ANILIST_FALLBACK: 'all' });
  c.env.googleQuota.limit = 8; // Google kehabisan kuota lebih dulu dari hitungan kita (18000)
  c.s.startScan_(false);
  for (let i = 0; i < 40; i++) { c.s.continueScan(); c.env.clock.offsetMs += 10 * 60 * 1000; }
  let st = c.s.getState_();
  assert.notEqual(st.stage, 'idle', 'scan tidak dihentikan walau ditolak berkali-kali');
  assert.ok(!st.failRuns, 'tidak dihitung sebagai error beruntun');
  assert.equal(c.env.activeTriggers('continueScan'), 1, 'trigger tetap ada');
  assert.ok(/invoked too many times/.test(st.lastError));
  // jeda: dalam satu jam setelah ditolak tidak ada percobaan baru
  const statusRows = c.env.sheetApp.sheets.Status.data;
  assert.ok(String(statusRows[6][1]).includes('jeda sampai'), 'status menampilkan jeda: ' + statusRows[6][1]);
  // kuota Google pulih → scan selesai sendiri
  c.env.googleQuota.limit = Infinity;
  c.env.clock.offsetMs += 2 * 3600 * 1000;
  runToIdle(c.s, c.env);
  assert.ok(titlesRows(c.env).every((r) => r[col.status] !== 'pending'));
  console.log('kuota Google habis ditangani sebagai jeda OK');
}

// ---------- 6h. error biasa beruntun tetap menghentikan scan; run sukses mereset hitungan ----------
{
  const c = setup({ SKIP_PUBLISH: 'true' });
  c.s.startScan_(false);
  const realList = c.env.globals.Drive.Files.list;
  let fail = true;
  c.env.globals.Drive.Files.list = (a) => { if (fail) throw new Error('boom'); return realList(a); };
  for (let i = 0; i < 5; i++) c.s.continueScan();
  assert.equal(c.s.getState_().failRuns, 5);
  fail = false;
  c.s.continueScan();
  assert.ok(!c.s.getState_().failRuns, 'direset setelah run sukses');
  fail = true;
  for (let i = 0; i < 31; i++) c.s.continueScan();
  assert.equal(c.s.getState_().stage, 'idle', 'dihentikan setelah >30 error beruntun');
  console.log('error beruntun & reset OK');
}

// ---------- 6i. lanjutkan pencocokan yang terhenti ----------
{
  const c = setup({ SKIP_PUBLISH: 'true', FETCH_DAILY_LIMIT: '8' });
  c.s.startScan_(false);
  for (let i = 0; i < 6; i++) c.s.continueScan();
  assert.equal(c.s.getState_().stage, 'lookup');
  // simulasikan scan yang dihentikan di tengah lookup
  const st = c.s.getState_(); st.stage = 'idle'; c.env.propsStore.STATE = JSON.stringify(st);
  const pendingBefore = titlesRows(c.env).filter((r) => r[col.status] === 'pending').length;
  assert.ok(pendingBefore > 0);
  const listBefore = c.env.log.driveList;
  c.env.propsStore.FETCH_DAILY_LIMIT = '';
  c.s.menuResumeLookup();
  runToIdle(c.s, c.env);
  assert.equal(c.env.log.driveList, listBefore, 'tidak membaca drive lagi');
  assert.equal(titlesRows(c.env).filter((r) => r[col.status] === 'pending').length, 0);
  assert.ok(c.env.sheetApp.alerts.some((m) => m.includes('dilanjutkan')));
  // tidak ada yang pending → hanya pesan
  c.s.menuResumeLookup();
  assert.ok(c.env.sheetApp.alerts.at(-1).includes('Tidak ada judul'));
  console.log('lanjutkan pencocokan OK');
}

// ---------- 6j. proses ulang saat lookup + stopAll saat trigger sibuk ----------
{
  const c = setup({ SKIP_PUBLISH: 'true', FETCH_DAILY_LIMIT: '8' });
  c.s.startScan_(false);
  for (let i = 0; i < 6; i++) c.s.continueScan();
  assert.equal(c.s.getState_().stage, 'lookup');
  // trigger sedang berjalan → menu menolak, status tidak berubah
  c.env.lockState.busy = true;
  c.s.stopAll();
  assert.equal(c.s.getState_().stage, 'lookup');
  assert.ok(c.env.sheetApp.alerts.at(-1).includes('Coba lagi'));
  c.env.lockState.busy = false;
  // proses ulang langsung dari tahap lookup
  const listBefore = c.env.log.driveList;
  c.env.propsStore.FETCH_DAILY_LIMIT = '';
  c.s.menuRegroup();
  runToIdle(c.s, c.env);
  assert.equal(c.env.log.driveList, listBefore, 'tidak membaca drive lagi');
  assert.equal(titlesRows(c.env).filter((r) => r[col.status] === 'pending').length, 0);
  // stopAll memperbarui sheet Status
  c.s.startScan_(false); c.s.stopAll();
  assert.equal(c.s.getState_().stage, 'idle');
  assert.equal(c.env.sheetApp.sheets.Status.data[1][1], 'idle');
  console.log('proses ulang saat lookup + kunci menu OK');
}

// ---------- 6k. Mulai scan penuh minta konfirmasi ----------
{
  const c = setup({ SKIP_PUBLISH: 'true' });
  c.env.sheetApp.confirm.answer = 'NO';
  c.s.menuStart();
  assert.equal(c.s.getState_().stage || 'idle', 'idle', 'ditolak → tidak mulai');
  assert.equal(c.env.log.driveList, 0);
  assert.ok(c.env.sheetApp.confirm.asked[0].includes('Proses ulang dari data Raw'));
  assert.ok(c.env.sheetApp.alerts.at(-1).includes('Dibatalkan'));
  c.env.sheetApp.confirm.answer = 'YES';
  c.s.menuStart();
  assert.notEqual(c.s.getState_().stage || 'idle', 'idle', 'disetujui → scan dimulai');
  console.log('konfirmasi Mulai scan penuh OK');
}

// ---------- 6l. TMDB tidak dicari ulang saat judul menunggu AniList ----------
{
  let blocked = true;
  const real = (await import('./fixture.mjs')).mockAnilist();
  const anilist = (q, v) => (blocked ? { getResponseCode: () => 429, getContentText: () => '{}' } : real(q, v));
  const c = setup({ SKIP_PUBLISH: 'true' }, { anilist });
  c.s.startScan_(false);
  for (let i = 0; i < 4; i++) c.s.continueScan(); // AniList menolak terus → judul TMDB-miss tetap pending
  const missQ = (q) => c.queries.filter((x) => x.includes(q)).length;
  const pend = titlesRows(c.env).filter((r) => r[col.status] === 'pending');
  assert.ok(pend.length > 0, 'ada yang menunggu AniList');
  const before = c.queries.length;
  for (let i = 0; i < 4; i++) c.s.continueScan();
  assert.equal(c.queries.length, before, 'tidak ada pencarian TMDB ulang untuk judul yang sudah gagal di TMDB');
  assert.ok(String(c.env.sheetApp.sheets.Status.data[0][1]).includes('antre AniList'));
  blocked = false;
  runToIdle(c.s, c.env);
  assert.equal(titlesRows(c.env).filter((r) => r[col.status] === 'pending').length, 0);
  void missQ;
  console.log('TMDB tidak diulang saat menunggu AniList OK');
}

// ---------- 6m. lookup hanya menulis baris Titles yang berubah ----------
{
  const c = setup({ SKIP_PUBLISH: 'true' });
  c.s.startScan_(false);
  // jalankan sampai tahap lookup, lalu ukur tulisan ke sheet Titles selama lookup
  c.s.continueScan();
  const T = c.env.sheetApp.sheets.Titles;
  const n = titlesRows(c.env).length;
  // lookup susulan dengan satu override baru: hanya 1 baris yang berubah
  const rows = c.env.sheetApp.sheets.Titles.data;
  const hdr = rows[0];
  const iOv = hdr.indexOf('override'), iSt = hdr.indexOf('status');
  const target = rows.findIndex((r, i) => i > 0 && r[iSt] === 'unmatched');
  assert.ok(target > 0, 'ada judul unmatched di fixture');
  {
    rows[target][iOv] = 'tmdb:movie:999'; rows[target][iSt] = 'pending';
    T.writtenCells = 0; T.clears = 0;
    const st = c.s.getState_(); st.stage = 'lookup'; c.env.propsStore.STATE = JSON.stringify(st);
    c.s.continueScan();
    assert.equal(T.clears, 0, 'tidak menghapus seluruh sheet');
    assert.ok(T.writtenCells <= hdr.length * 2, 'hanya baris yang berubah: ' + T.writtenCells + ' sel dari ' + n * hdr.length);
  }
  console.log('lookup menulis baris yang berubah saja OK');
}

// ---------- 6n. ANILIST_FALLBACK: bawaan hanya judul bertanda anime yang dicari ke AniList ----------
{
  const mockA = (await import('./fixture.mjs')).mockAnilist;
  const run = (extra) => {
    const real = mockA(); const asked = [];
    const anilist = (q, v) => { asked.push(JSON.stringify(v)); return real(q, v); };
    const c = setup({ SKIP_PUBLISH: 'true', ...extra }, { anilist });
    c.s.startScan_(false); runToIdle(c.s, c.env);
    return { c, asked };
  };
  const all = run({ ANILIST_FALLBACK: 'all' });
  const def = run({});
  assert.ok(def.asked.length < all.asked.length, `lebih sedikit permintaan AniList (${def.asked.length} < ${all.asked.length})`);
  const st = (c) => titlesRows(c.env).map((r) => r[col.status]).join(',');
  assert.equal(titlesRows(def.c.env).filter((r) => r[col.status] === 'pending').length, 0);
  // judul anime tetap ketemu lewat AniList
  assert.ok(titlesRows(def.c.env).some((r) => String(r[0]).startsWith('series|sousou no frieren') && r[col.status] === 'ok'));
  void st;
  // mode all: judul bertanda anime didahulukan, juga setelah AniList sempat menolak (antrean dari eksekusi sebelumnya)
  {
    const real = mockA(); const asked = []; let blocked = true;
    const anilist = (q, v) => { if (blocked) return { getResponseCode: () => 429, getContentText: () => '{}' }; asked.push(JSON.stringify(v)); return real(q, v); };
    const c = setup({ SKIP_PUBLISH: 'true', ANILIST_FALLBACK: 'all' }, { anilist });
    c.s.startScan_(false);
    for (let i = 0; i < 4; i++) c.s.continueScan();
    blocked = false;
    runToIdle(c.s, c.env);
    assert.ok(asked[0].includes('Frieren'), 'anime lebih dulu: ' + asked.join(' | '));
  }
  console.log('ANILIST_FALLBACK anime-only OK');
}

// ---------- 7. DRIVES kosong & menu ----------
{
  const env = makeEnv({ files: {} });
  const s = loadScript(env.globals);
  assert.ok(s.startScan_(false).includes('DRIVES'));
  s.enableMonthly();
  assert.equal(env.activeTriggers('monthlyScan'), 1);
  s.stopAll();
  assert.equal(env.activeTriggers('monthlyScan'), 0);
  console.log('menu & pengaturan kosong OK');
}
// ---------- Padanan TMDB untuk anime AniList (supaya bisa masuk Trakt lewat Nuvio) ----------
{
  const frierenTv = { id: 209867, name: "Frieren: Beyond Journey's End", first_air_date: '2023-09-29', poster_path: '/fr.jpg', overview: 'x', original_language: 'ja' };
  const tmdbExtra = (path, params, resp) => (path === '/search/tv' && params.query === "Frieren: Beyond Journey's End") ? resp({ results: [frierenTv] }) : null;
  const { env, s } = setup({}, { tmdbExtra });
  s.startScan_(false); runToIdle(s, env);
  const tdata = () => env.sheetApp.sheets.Titles.data;
  const fr = () => tdata().find((r) => String(r[0]).startsWith('series|sousou no frieren'));
  // A. cocok di AniList → padanan TMDB tersimpan; ID publik tmdb:, tetap di katalog Anime
  assert.equal(fr()[col.src], 'anilist');
  assert.equal(String(fr()[col.tmdb]), '209867');
  const sk = s.storeKey_('series', 'tmdb:209867');
  assert.equal(JSON.parse(env.kv[s.bucketKey(sk)])[sk].n, "Frieren: Beyond Journey's End");
  assert.ok(JSON.parse(env.kv['cat:anime:0']).some((m) => m.id === 'tmdb:209867'), 'tetap di katalog Anime');
  assert.ok(!JSON.parse(env.kv['cat:series:0']).some((m) => m.id === 'tmdb:209867'), 'tidak pindah ke Series');
  // B. hasil scan lama (kolom tmdb_id kosong) → diisi oleh tahap lookup tanpa mencari ulang AniList
  const anilistBefore = env.log.anilist;
  fr()[col.tmdb] = '';
  s.menuResumeLookup(); runToIdle(s, env);
  assert.equal(String(fr()[col.tmdb]), '209867');
  assert.equal(env.log.anilist, anilistBefore, 'AniList tidak dicari ulang');
  // C. isi manual di kolom tmdb_id dipakai apa adanya dan tidak ditimpa
  fr()[col.tmdb] = '555';
  s.menuResumeLookup(); // tidak ada yang menunggu → tidak berubah
  s.menuPublish(); runToIdle(s, env);
  assert.equal(String(fr()[col.tmdb]), '555');
  const sk2 = s.storeKey_('series', 'tmdb:555');
  assert.ok(env.kv[s.bucketKey(sk2)].includes(sk2), 'ID manual dipublikasikan');
  // D. film: tahun harus cocok (±1); serial: tahun tidak dipakai (AniList per musim, TMDB per serial)
  const q = setup({}, { tmdbExtra: (path, params, resp) => path === '/search/movie' && params.query === 'Film X' ? resp({ results: [{ id: 7, title: 'Film X', release_date: '2020-01-01' }] }) : (path === '/search/tv' && params.query === 'Serial Y' ? resp({ results: [{ id: 8, name: 'Serial Y', first_air_date: '2015-01-01' }] }) : null) });
  assert.equal(q.s.tmdbForAnime_('movie', ['Film X'], 2010).id, '', 'tahun film beda jauh → ditolak');
  assert.equal(q.s.tmdbForAnime_('movie', ['Film X'], 2020).id, '7');
  assert.equal(q.s.tmdbForAnime_('series', ['Serial Y'], 2023).id, '8', 'musim lanjutan tetap cocok ke serialnya');
  console.log('padanan TMDB untuk anime OK');
}

console.log('SCANNER: semua tes lulus');
