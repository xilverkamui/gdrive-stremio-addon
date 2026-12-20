/**
 * Drive → Stremio/Nuvio scanner (Google Apps Script, gratis).
 *
 * Terikat ke sebuah Google Sheet (Extensions → Apps Script). Berjalan sebagai AKUN GOOGLE ANDA,
 * jadi tidak perlu service account. Alurnya:
 *   list   : baca semua video di Shared Drive (bertahap, bisa dilanjutkan)
 *   group  : tebak judul dari nama file/folder, kelompokkan jadi "title"
 *   lookup : cocokkan ke TMDB (film/serial) atau AniList (anime), hasil disimpan di sheet "Titles"
 *   publish: kirim hasil ke Cloudflare KV (hanya bagian yang berubah)
 *
 * Pengaturan: Project Settings → Script Properties (lihat README).
 */

// ---------------------------------------------------------------------
// 0. Konstanta & helper umum
// ---------------------------------------------------------------------
var BUCKETS = 512;          // HARUS sama dengan worker.js
var PAGE_SIZE = 100;        // HARUS sama dengan worker.js
var MAX_RUN_MS = 270 * 1000;      // satu eksekusi maksimal ±4,5 menit (batas Google 6 menit)
var HEAVY_MIN_LEFT_MS = 60 * 1000; // fase berat hanya mulai jika sisa waktu ≥ ini
var CONT_HANDLER = 'continueScan';
var MONTHLY_HANDLER = 'monthlyScan';
var VIDEO_EXT = /\.(mkv|mp4|m4v|avi|mov|wmv|ts|webm|mpg|mpeg)$/i;
var TITLE_COLS = ['key', 'kind', 'guess_title', 'guess_year', 'src', 'ext_id', 'name', 'year', 'poster', 'backdrop', 'overview', 'status', 'override', 'applied_override', 'checked_at', 'files', 'added', 'lang', 'tmdb_id'];
var FILE_COLS = ['fileId', 'drive', 'name', 'size', 'modified', 'key', 'season', 'episode', 'episode_end', 'drive_name', 'path'];
var RAW_COLS = ['id', 'name', 'mime', 'size', 'modified', 'parent', 'drive'];
var T = {}; TITLE_COLS.forEach(function (c, i) { T[c] = i; });

function props_() { return PropertiesService.getScriptProperties(); }
function prop_(k) { var v = props_().getProperty(k); return (v === null || v === undefined) ? '' : v; }

// ---- Pengaturan: sheet "Config" lebih dulu, lalu Script Properties (kompatibilitas), lalu nilai bawaan ----
var CONFIG_ROWS = [
  ['TMDB_KEY', 'WAJIB. API key TMDB (themoviedb.org/settings/api). RAHASIA, jangan bagikan sheet ini.'],
  ['DRIVES', 'WAJIB. Shared Drive yang di-scan, format label=ID dipisah koma. Contoh: Film=0ABcdef, Serial=0AXyz. ID ada di URL Shared Drive.'],
  ['CF_ACCOUNT_ID', 'Cloudflare Account ID. Tidak perlu jika SKIP_PUBLISH=true.'],
  ['CF_KV_NAMESPACE_ID', 'ID KV namespace di Cloudflare. Tidak perlu jika SKIP_PUBLISH=true.'],
  ['CF_API_TOKEN', 'Token Cloudflare (izin Workers KV Storage: Edit). RAHASIA. Tidak perlu jika SKIP_PUBLISH=true.'],
  ['SKIP_PUBLISH', 'Isi true untuk berhenti di sheet saja, tanpa kirim ke Cloudflare. Kosong = kirim.'],
  ['KV_DAILY_LIMIT', 'Batas CLOUDFLARE: tulis Workers KV per hari (paket Free 1.000/hari, reset 00:00 UTC). Bawaan: 900.'],
  ['FETCH_DAILY_LIMIT', 'Batas GOOGLE APPS SCRIPT: "URL Fetch calls" (akun pribadi 20.000 per 24 jam bergulir). Dipakai TMDB, AniList, dan kirim ke Cloudflare; baca daftar Google Drive ikut dihitung sebagai pengaman. Bawaan: 18000.'],
  ['RUNTIME_DAILY_MS', 'Batas GOOGLE APPS SCRIPT: "Triggers total runtime" (akun pribadi 90 menit/hari), dalam milidetik. Bawaan: 4800000 (80 menit).'],
  ['TMDB_LANG', 'Bahasa judul/sinopsis TMDB. Bawaan: en-US (mis. id-ID).'],
  ['ANIME_PATTERN', 'Kata (regex, pisahkan dengan |) pada label drive atau nama folder yang menandai anime. Judul bertanda anime dicari ke AniList lebih dulu dan tampil di katalog Anime. Bawaan: anime|donghua|ova'],
  ['ANILIST_FALLBACK', 'Judul yang tidak ditemukan di TMDB: anime = hanya judul bertanda anime yang dicari ke AniList (lebih cepat; AniList hanya berisi anime), all = semua dicoba ke AniList, judul bertanda anime tetap didahulukan. Bawaan: anime.'],
  ['GROUP_TITLED_EPISODES', 'Serial tanpa nomor episode: jika ≥ sekian file di satu folder berawalan nama yang sama (≥2 kata) dan tanpa tahun, dijadikan satu serial (episode diurutkan menurut tanggal ubah). 0 = nonaktif. Bawaan: 6.'],
  ['ANILIST_SLEEP_MS', 'Batas ANILIST (bukan Google): jeda antar permintaan supaya tidak melewati ±30 permintaan/menit. Bawaan: 2400.'],
  ['NOTIFY_EMAIL', 'Alamat email untuk pemberitahuan saat scan selesai atau berhenti karena error. Kosong = tanpa email.']
];
// Kelompok di sheet Config (baris judul kelompok diabaikan saat membaca pengaturan).
// Google Drive sendiri tidak punya baris batas: kuota Drive API jauh di atas kebutuhan scanner.
var CONFIG_SECTIONS = [
  ['Wajib', 'Tanpa ini scanner tidak bisa berjalan.', ['TMDB_KEY', 'DRIVES']],
  ['Cloudflare (tujuan kirim data)', 'Tiga baris pertama tidak perlu diisi jika SKIP_PUBLISH=true.', ['CF_ACCOUNT_ID', 'CF_KV_NAMESPACE_ID', 'CF_API_TOKEN', 'SKIP_PUBLISH', 'KV_DAILY_LIMIT']],
  ['Batas Google Apps Script', 'Kuota harian akun Google pribadi. Biarkan kosong untuk nilai bawaan.', ['FETCH_DAILY_LIMIT', 'RUNTIME_DAILY_MS']],
  ['Sumber metadata (TMDB & AniList)', 'Opsional.', ['TMDB_LANG', 'ANIME_PATTERN', 'ANILIST_FALLBACK', 'ANILIST_SLEEP_MS', 'GROUP_TITLED_EPISODES']],
  ['Lainnya', 'Opsional.', ['NOTIFY_EMAIL']]
];
var CFG_CACHE = null;
function cfgReset_() { CFG_CACHE = null; }
function configMap_() {
  if (CFG_CACHE) return CFG_CACHE;
  var m = {};
  try {
    var sh = ss_().getSheetByName('Config');
    if (sh) readAll_(sh, 2).forEach(function (r) {
      var k = String(r[0]).trim(), v = r[1];
      if (k && v !== '' && v !== null && v !== undefined) m[k] = String(v).trim();
    });
  } catch (e) { /* sheet belum ada: pakai Script Properties */ }
  CFG_CACHE = m;
  return m;
}
function cfg(k, d) {
  var m = configMap_();
  if (m[k]) return m[k];
  var v = prop_(k);
  return v === '' ? d : v;
}
// Membuat sheet Config bila belum ada dan menata ulang barisnya per kelompok (Wajib, Cloudflare, Google, ...).
// Nilai yang sudah diisi TIDAK pernah dihapus atau diubah; kunci yang tidak dikenal dipindah ke kelompok terakhir.
function isConfigHeader_(k) { return /^—/.test(String(k)); }
function ensureConfig_() {
  var sh = sheet_('Config', ['key', 'value', 'keterangan']);
  var old = readAll_(sh, 3);
  var val = {}, order = [];
  old.forEach(function (r) {
    var k = String(r[0]).trim();
    if (!k || isConfigHeader_(k)) return;
    if (!(k in val)) order.push(k);
    if (r[1] !== '' && r[1] !== null && r[1] !== undefined) val[k] = r[1]; else if (!(k in val)) val[k] = '';
  });
  var desc = {};
  CONFIG_ROWS.forEach(function (r) { desc[r[0]] = r[1]; });
  var rows = [], known = {};
  CONFIG_SECTIONS.forEach(function (sec) {
    rows.push(['— ' + sec[0] + ' —', '', sec[1]]);
    sec[2].forEach(function (k) { known[k] = 1; rows.push([k, k in val ? val[k] : '', desc[k] || '']); });
  });
  var extra = order.filter(function (k) { return !known[k]; });
  if (extra.length) {
    rows.push(['— Tidak dikenal —', '', 'Kunci ini tidak dipakai scanner versi sekarang. Boleh dihapus.']);
    extra.forEach(function (k) { rows.push([k, val[k], '']); });
  }
  var same = old.length === rows.length && rows.every(function (r, i) {
    return String(old[i][0]).trim() === r[0] && String(old[i][1]) === String(r[1]) && String(old[i][2]) === r[2];
  });
  if (!same) {
    ensureRows_(sh, rows.length + 1);
    if (old.length) sh.getRange(2, 1, old.length, 3).clearContent();
    sh.getRange(2, 1, rows.length, 3).setValues(rows);
  }
  cfgReset_();
  return sh;
}
function today_() { return Utilities.formatDate(new Date(), 'UTC', 'yyyy-MM-dd'); }
function counter_(name) {
  var raw = prop_(name); var p = raw.split(':');
  return p[0] === today_() ? Number(p[1]) || 0 : 0;
}
function bump_(name, n) {
  var c = counter_(name) + n;
  props_().setProperty(name, today_() + ':' + c);
  return c;
}
function fetchLimit_() { return Number(cfg('FETCH_DAILY_LIMIT', 18000)); }

// ---- Penghitung UrlFetch 24 jam bergulir ----
// Kuota UrlFetch Google (20.000/hari untuk akun pribadi) tidak reset pada jam tetap; yang dihitung
// adalah 24 jam terakhir. Karena itu pemakaian dicatat per jam dan dijumlahkan untuk 25 slot jam
// terakhir (1 slot ekstra supaya pembulatan ke jam tidak pernah membuat hitungan lebih kecil dari Google).
var HOUR_MS = 3600 * 1000;
var FETCH_WINDOW_HOURS = 25;
var FETCH_PAUSE_MS = 60 * 60 * 1000; // jeda setelah Google menolak karena kuota habis
function fetchHours_() {
  var raw = prop_('FETCH_HOURS');
  var map = {};
  if (raw) { try { map = JSON.parse(raw) || {}; } catch (e) { map = {}; } }
  else if (counter_('FETCH_DAY') > 0) {
    // migrasi dari penghitung harian lama: anggap pemakaian hari ini terjadi pada jam ini
    map[String(Math.floor(Date.now() / HOUR_MS))] = counter_('FETCH_DAY');
  }
  var oldest = Math.floor(Date.now() / HOUR_MS) - FETCH_WINDOW_HOURS;
  Object.keys(map).forEach(function (h) { if (Number(h) <= oldest) delete map[h]; });
  return map;
}
function fetchUsed_() {
  var map = fetchHours_(), sum = 0;
  Object.keys(map).forEach(function (h) { sum += Number(map[h]) || 0; });
  return sum;
}
function bumpFetch_(n) {
  var map = fetchHours_();
  var h = String(Math.floor(Date.now() / HOUR_MS));
  map[h] = (Number(map[h]) || 0) + n;
  props_().setProperty('FETCH_HOURS', JSON.stringify(map));
}
function fetchPausedUntil_() { return Number(prop_('FETCH_PAUSE_UNTIL')) || 0; }
function pauseFetch_() { props_().setProperty('FETCH_PAUSE_UNTIL', String(Date.now() + FETCH_PAUSE_MS)); }
function isQuotaError_(msg) { return /invoked too many times/i.test(String(msg || '')); }
function skipPublish_() { return /^(1|true|ya|yes)$/i.test(String(cfg('SKIP_PUBLISH', '')).trim()); }
function kvLimit_() { return Number(cfg('KV_DAILY_LIMIT', 900)); }
function runtimeLimit_() { return Number(cfg('RUNTIME_DAILY_MS', 80 * 60 * 1000)); }
function fetchRoom_() { return Date.now() < fetchPausedUntil_() ? 0 : fetchLimit_() - fetchUsed_(); }
function kvRoom_() { return kvLimit_() - counter_('KVW_DAY'); }

function getState_() {
  var s = prop_('STATE');
  if (!s) return { stage: 'idle' };
  try { return JSON.parse(s); } catch (e) { return { stage: 'idle' }; }
}
function setState_(st) { props_().setProperty('STATE', JSON.stringify(st)); }

function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }
function sheet_(name, header, hidden) {
  var ss = ss_(); var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    if (header) { sh.getRange(1, 1, 1, header.length).setValues([header]); sh.setFrozenRows(1); }
    if (hidden) sh.hideSheet();
  }
  return sh;
}
function ensureRows_(sh, needRows) {
  var max = sh.getMaxRows();
  if (needRows > max) sh.insertRowsAfter(max, needRows - max + 2000);
}
function readAll_(sh, ncols) {
  var last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, ncols).getValues();
}
function writeAll_(sh, ncols, rows) {
  var last = sh.getLastRow();
  if (last > 1) sh.getRange(2, 1, last - 1, sh.getMaxColumns()).clearContent();
  if (!rows.length) return;
  ensureRows_(sh, rows.length + 1);
  sh.getRange(2, 1, rows.length, ncols).setValues(rows);
}
function md5hex_(s) {
  var d = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, s, Utilities.Charset.UTF_8);
  var out = '';
  for (var i = 0; i < d.length; i++) { var b = (d[i] + 256) % 256; out += (b < 16 ? '0' : '') + b.toString(16); }
  return out;
}
// FNV-1a 32-bit. HARUS identik dengan fungsi di worker.js.
function fnv1a(str) {
  var h = 0x811c9dc5;
  for (var i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}
function bucketKey(id) {
  var n = fnv1a(id) % BUCKETS;
  var h = n.toString(16);
  while (h.length < 3) h = '0' + h;
  return 'b:' + h;
}

// ---------------------------------------------------------------------
// 1. PARSER nama file → { type, title, year, season, episode }
// ---------------------------------------------------------------------
var JUNK = /\b(240p|360p|bd|480p|576p|720p|1080p|1080i|2160p|4k|uhd|hdr10?|dv|bluray|blu-ray|bdrip|brrip|webrip|web-dl|webdl|web|hdrip|hdtv|dvdrip|dvd|remux|x264|x265|h264|h265|hevc|avc|10bit|8bit|aac|ac3|eac3|dd5|ddp5|dts|atmos|truehd|flac|amzn|nf|dsnp|hmax|repack|proper|extended|unrated|internal|multi|dual|sub|subs|indo|esub|hc|kusonime|animesave|pahe|samehadaku|meownime|oploverz|\d{3,4}p|hardsub|softsub|subbed|subtitles?|english subtitles?|eng ?subs?)\b/i;
var JUNK_G = new RegExp(JUNK.source, 'gi');
var GENERIC_FOLDER = /^(movies?|films?|series|tv|tv shows?|shows?|serial|drama|anime|cartoons?|kartun|kids|new|baru|download|downloads|video|videos|complete|season[ ._-]*\d+|s\d{1,2}|specials?|extras?|subs?|subtitles?|sample)$/i;
var SITE_TLD = 'net|com|org|info|id|me|tv|co|xyz|site|club|top|vip|cc|to|in|biz|io';
var SITE_TAG_LEAD = new RegExp('^\\s*[\\(\\[]\\s*[\\w-]+\\.(?:' + SITE_TLD + ')\\s*[\\)\\]]\\s*(?=\\S)', 'i');
var SITE_TAG_TAIL = new RegExp('\\s*[\\(\\[]\\s*[\\w-]+\\.(?:' + SITE_TLD + ')\\s*[\\)\\]]\\s*$', 'i');
var EP_PATTERNS = [
  /\bS(\d{1,2})[ ._-]?E(\d{1,3})(?:[ ._-]?E?\d{1,3})?(?!\d)/i, // (?!\d): "S04E04nior" juga terbaca
  /\b(\d{1,2})x(\d{2,3})\b/i,
  /\bseason[ ._-]*(\d{1,2})[ ._-]*(?:episode|ep|e)[ ._-]*(\d{1,3})[a-d]?(?!\d)/i, // "Season 06 - Episode 03B"
  /\bS(\d{1,2})[ ._]+(\d{2,3})(?=$|[\s\[(._-])/i // "Gotham S4 01 (A Dark Knight) - Pax Penguina": musim lalu nomor tanpa "E"
];
// Judul + nomor episode gaya anime: "Frieren - 05", "Title - 05v2"
var ANIME_DASH_EP = /\s-\s(\d{1,4})(?:v\d)?(-\d{1,4})?(?=[\s\[(._]|$)/; // juga rentang "748-749"
// Penanda musim di dalam judul: "S2", "Season 2", "2nd Season"
var TITLE_SEASON = /(?:\bseason[ ._-]*(\d{1,2})\b|\b(\d{1,2})(?:st|nd|rd|th)[ ._-]+season\b|\bS(\d{1,2})$)/i;

function isVideo(name, mimeType) {
  return String(mimeType || '').indexOf('video/') === 0 || VIDEO_EXT.test(name);
}
function stripExt(name) { return name.replace(VIDEO_EXT, ''); }
function tidy(s) {
  return s
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[._]+/g, ' ')
    .replace(/\s*-\s*$/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–]+|[\s\-–(\[]+$/g, '')
    .trim();
}
// Potong judul di label kualitas pertama. Label di AWAL judul diabaikan, karena itu bagian judul
// ("Dual (2022)", "Indo Rat Disaster", "Web Junkie").
// Hanya label teknis ("1080p", "BluRay x265", "[720p]")? Kata yang juga bisa jadi judul ("Dual", "Indo", "Web") tidak dihitung.
function onlyJunk_(s) { return !!s && !tidy(String(s).replace(JUNK_G, ' ')) && /\d|rip|ray|remux|hevc|web-?dl/i.test(s); }
function cutAtJunk(s) {
  var re = new RegExp(JUNK.source, 'gi'), m;
  while ((m = re.exec(s))) { if (tidy(s.slice(0, m.index))) return s.slice(0, m.index); }
  return s;
}
function findYear(s) {
  var re = /(?:^|[\s(\[._-])((?:19|20)\d{2})(?=$|[\s)\]._-])/g;
  var m, last = null;
  while ((m = re.exec(s))) {
    var idx = m.index + m[0].indexOf(m[1]);
    if (idx > 0 || !last) last = { year: Number(m[1]), index: idx };
  }
  if (last && last.index === 0 && s.slice(4).trim().length > 0) {
    var rest = findYear(s.slice(4));
    return rest ? { year: rest.year, index: rest.index + 4 } : null;
  }
  return last;
}
function folderYear(s) { var m = s.match(/\(((?:19|20)\d{2})\)/); return m ? Number(m[1]) : null; }
function seasonFromPath(pathParts) {
  for (var i = pathParts.length - 1; i >= 0; i--) {
    var m = pathParts[i].match(/\bseason[ ._-]*(\d{1,2})\b/i) || pathParts[i].match(/^S(\d{1,2})$/i);
    if (m) return Number(m[1]);
  }
  return null;
}
function nearestTitleFolder(pathParts) {
  for (var i = pathParts.length - 1; i >= 0; i--) {
    var f = pathParts[i].trim();
    if (GENERIC_FOLDER.test(f)) continue;
    // lewati folder yang hanya berisi kualitas/tag, mis. "720p", "1080p BluRay", "[DigitalDrive]"
    if (!tidy(f.replace(/\(((?:19|20)\d{2})\)/, ' ')) || onlyJunk_(tidy(f))) continue;
    return pathParts[i];
  }
  return null;
}
// Ambil penanda musim dari judul. Mengembalikan { title, season } (title sudah tanpa penanda).
function splitTitleSeason(title) {
  // "NonbyriS2", "OregairuS2": huruf kecil lalu S+angka di akhir, menempel
  var cm = String(title).match(/^(.*[a-z])S(\d{1,2})$/);
  if (cm && tidy(cm[1])) return { title: tidy(cm[1]), season: Number(cm[2]) };
  var m = title.match(TITLE_SEASON);
  if (!m) return { title: title, season: null };
  var n = Number(m[1] || m[2] || m[3]);
  var t = tidy(title.slice(0, m.index) + ' ' + title.slice(m.index + m[0].length));
  if (!t) return { title: title, season: null };
  return { title: t, season: n };
}

// Tanggal tayang di awal nama episode, mis. "081001 AKBINGO!" (YYMMDD) atau "20081001 Show" (YYYYMMDD).
// Dibuang dari judul serial supaya semua episode masuk satu judul.
function datePrefix(t) {
  // juga "28 RunSubs 210502 Judul" (nomor + tag di depan tanggal) dan "210613Nogichuu" (menempel)
  t = String(t).replace(/^\d{1,3}\s+(?:\S*subs?\s+)?(?=\d{6}(?!\d))/i, '');
  var m = t.match(/^(\d{6}|\d{8}|(?:19|20)\d{2}[-. ]\d{2}[-. ]\d{2})(?:[\s._-]+(?=\S)|(?=[A-Za-z]))/);
  if (!m) return null;
  var d = m[1].replace(/[-. ]/g, ''), y, mm, dd;
  if (d.length === 8) { if (!/^(19|20)/.test(d)) return null; y = Number(d.slice(0, 4)); mm = Number(d.slice(4, 6)); dd = Number(d.slice(6, 8)); }
  else { y = Number(d.slice(0, 2)); y += y >= 50 ? 1900 : 2000; mm = Number(d.slice(2, 4)); dd = Number(d.slice(4, 6)); }
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
  var rest = tidy(String(t).slice(m[0].length));
  return rest ? { year: y, month: mm, day: dd, rest: rest } : null;
}
// Tahun di depan judul biasanya hanya label ("2022 Kamen Rider Revice …", "1957 Hati Malaya") → dibuang,
// kecuali judulnya hanya tahun ("1917", "2012").
function stripLeadingYear(t) {
  var m = String(t).match(/^(?:19|20)\d{2}[\s._-]+(?=\S*[^\W\d_])(.+)$/);
  return m ? tidy(m[1]) : t;
}
function stripDatePrefix(t) { var d = datePrefix(t); return d ? d.rest : t; }

// rentang episode yang masuk akal: awal < akhir, bukan pasangan tahun ("2019-2020"), maksimal 300 episode
function rangeOk_(a, b) {
  var x = Number(a), y = Number(b);
  if (/^(19|20)\d\d$/.test(a) && /^(19|20)\d\d$/.test(b)) return false;
  return y > x && y - x <= 300;
}

function parseName(fileName, pathParts) {
  pathParts = pathParts || [];
  // "_" dianggap spasi (supaya "Judul_S01E01" terbaca), dan nomor urut "01) " di depan dibuang
  var base = stripExt(fileName).replace(/_/g, ' ').replace(/^\s*\d{1,3}\)\s+(?=\S)/, '').replace(/^\s*(?:copy of\s+)+(?=\S)/i, ''); // "Copy of " hasil salin di Drive dibuang
  base = base.replace(SITE_TAG_LEAD, '').replace(SITE_TAG_TAIL, ''); // "(Drakorstation.net) Judul" → "Judul"
  // tag fansub di depan tanpa kurung: "NoSubs Doraemon", "A3SubStream Noblesse", "Oploverz Psycho-Pass"
  base = base.replace(/^\s*(?:\S*?subs?(?:tream)?|oploverz|onanymous|nsfk|anifansia|animesi(?: com)?)\s+(?=\S)/i, '');
  var season = null, episode = null, epIndex = -1, animeStyle = false, epEnd = null;
  var i, m;
  // Satu file berisi beberapa episode: "BKL Balapan Mobil S1 001-025", "Judul 026-051"
  m = base.match(/\bS(\d{1,2})[ ._-]*(\d{2,4})\s*-\s*(\d{2,4})(?!\d)/i);
  if (m && rangeOk_(m[2], m[3])) { season = Number(m[1]); episode = Number(m[2]); epEnd = Number(m[3]); epIndex = m.index; }
  if (episode === null && !/(?:19|20)\d{2}[-. ]\d{2}[-. ]\d{2}/.test(base)) { // bukan tanggal "2020-06-16"
    m = base.match(/(^|[\s._-])(\d{2,4})\s*-\s*(\d{2,4})(?=$|[\s\[(._])/);
    if (m && rangeOk_(m[2], m[3]) && (m[2].charAt(0) === '0' || m[2].length >= 3)) { episode = Number(m[2]); epEnd = Number(m[3]); epIndex = m.index + m[1].length; }
  }
  for (i = 0; i < EP_PATTERNS.length && episode === null; i++) {
    m = base.match(EP_PATTERNS[i]);
    if (m) { season = Number(m[1]); episode = Number(m[2]); epIndex = m.index; break; }
  }
  var fansub = /^\s*\[[^\]]+\]/.test(base);
  var pathHint = pathParts.some(function (p) { return /anime|donghua|ova|series|serial|\btv\b|season|drama/i.test(p); });
  if (episode === null) {
    m = base.match(/\b(?:episode|ep|e)[ ._-]*(\d{1,3})\b/i);
    var s = seasonFromPath(pathParts);
    if (m && s !== null) { season = s; episode = Number(m[1]); epIndex = m.index; }
    else if (m && fansub) { season = null; episode = Number(m[1]); epIndex = m.index; animeStyle = true; }
  }
  if (episode === null) {
    // Tanpa folder Season:
    //  - bentuk rapat "E01", "ep01", "Ep.05" (≥2 digit) → selalu episode, walau ada tahun/tanggal di nama
    //  - bentuk longgar "Ep 5", "Episode 12", "E 3" → episode hanya jika nama tidak memuat tahun
    //    (supaya "Star Wars Episode 1 ... (1999)" tetap film)
    m = base.match(/\b(?:epi|eps|ep|e)\.?(\d{2,4})[a-d]?\b/i);
    if (!m) {
      // "Ep 12", "Eps 3", "Epi 101" boleh walau ada tahun; "Episode 1" / "E 1" hanya jika tanpa tahun
      var lm = base.match(/\b(episode|epi|eps|ep|e)[ ._-]*(\d{1,4})\b/i);
      if (lm && (/^(epi|eps|ep)$/i.test(lm[1]) || pathHint || !findYear(base))) m = [lm[0], lm[2]], m.index = lm.index;
    }
    if (m) { season = seasonFromPath(pathParts); episode = Number(m[1]); epIndex = m.index; }
  }
  if (episode === null) {
    m = base.match(ANIME_DASH_EP);
    if (m && /^(19|20)\d\d$/.test(m[1])) m = null; // 4 digit mirip tahun, bukan episode
    // tanpa tag fansub/folder serial: hanya jika jelas episode (rentang "748-749", ≥3 digit, atau berawalan nol)
    if (m && !(fansub || pathHint) && !(m[2] || m[1].length >= 3 || m[1].charAt(0) === '0')) m = null;
    if (m) { season = null; episode = Number(m[1]); epIndex = m.index; animeStyle = true; if (m[2] && rangeOk_(m[1], m[2].slice(1))) epEnd = Number(m[2].slice(1)); }
  }

  if (episode !== null) {
    var titleRaw = tidy(cutAtJunk(base.slice(0, epIndex)));
    if (onlyJunk_(titleRaw)) titleRaw = ''; // "[1080p] S01E01" → pakai folder
    if (/^(?:(?:19|20)?\d{2}[-. ]\d{2}[-. ]\d{2}|\d{6,8})$/.test(titleRaw)) titleRaw = ''; // judul hanya tanggal: "2021-10-11 S2 01" → pakai folder
    var year = null;
    var fy = findYear(titleRaw);
    if (fy && fy.index === 0 && /^(?:19|20)\d{2}$/.test(titleRaw)) fy = null; // judul hanya tahun: "1923 S01E01"
    if (fy) { year = fy.year; titleRaw = tidy(titleRaw.slice(0, fy.index)); }
    if (!titleRaw) {
      var folder = nearestTitleFolder(pathParts);
      if (folder) {
        year = year !== null ? year : folderYear(folder);
        titleRaw = tidy(cutAtJunk(folder.replace(/\(((?:19|20)\d{2})\)/, ' ')));
        var fy2 = findYear(titleRaw);
        if (fy2 && fy2.index === 0 && /^(?:19|20)\d{2}$/.test(titleRaw)) fy2 = null; // folder "1923 [Season 1-2]", "1992 (2024)"
        if (fy2) { year = year !== null ? year : fy2.year; titleRaw = tidy(titleRaw.slice(0, fy2.index)); }
      }
    }
    titleRaw = stripLeadingYear(tidy(stripDatePrefix(titleRaw).replace(/\s+(?:480|576|720|1080|2160)$/, '')));
    // "Ajin OVA - 01" → serial Ajin, season 0
    var ovaM = titleRaw.match(/^(.+?)\s+(?:OVA|OAD|ONA|Specials?|Spesial|SP)$/i);
    if (ovaM && season === null) { titleRaw = tidy(ovaM[1]); season = 0; }
    // judul hanya angka ("07", "20 END") → pakai nama folder
    if (/^\d+(?:\s+end)?$/i.test(titleRaw)) {
      var nf = nearestTitleFolder(pathParts);
      titleRaw = nf ? stripLeadingYear(tidy(cutAtJunk(nf.replace(/\(((?:19|20)\d{2})\)/, ' ')))) : titleRaw;
    }
    if (!titleRaw) return { type: 'unknown', reason: 'judul serial tidak ditemukan' };
    var ts = splitTitleSeason(titleRaw);
    titleRaw = ts.title;
    if (season === null) season = ts.season !== null ? ts.season : (seasonFromPath(pathParts) !== null ? seasonFromPath(pathParts) : 1);
    var res = { type: 'series', title: titleRaw, year: year, season: season, episode: episode, anime: animeStyle || fansub };
    if (epEnd !== null) res.episodeEnd = epEnd;
    return res;
  }

  // Rekaman acara TV bertanggal tanpa nomor episode, mis. "180107 Nogizaka Under Construction 137 SP":
  // serial = nama acara (dipotong sebelum nomor 2–4 digit, " - ", atau "("), season = tahun, episode = MMDD.
  var dp = datePrefix(tidy(base));
  if (dp) {
    // "2021 05 10 01", "2021 10 11 S2 01": setelah tanggal hanya nomor → serial bernama folder
    var dm = dp.rest.match(/^(?:s(\d{1,2})\s+)?(\d{1,4})(?:\s+end)?$/i);
    var dfold = dm ? nearestTitleFolder(pathParts) : null;
    if (dm && dfold) {
      var dshow = splitTitleSeason(tidy(cutAtJunk(dfold.replace(/\(((?:19|20)\d{2})\)/, ' '))));
      var dsp = seasonFromPath(pathParts);
      if (dshow.title) return { type: 'series', title: dshow.title, year: null, season: dm[1] ? Number(dm[1]) : (dshow.season !== null ? dshow.season : (dsp !== null ? dsp : 1)), episode: Number(dm[2]), anime: fansub };
    }
    var show = tidy(cutAtJunk(dp.rest));
    var cut = show.search(/\s\d{2,4}\b|\s*#\d|\s-\s|\s*\(|\s(?:day|part|pt)\s*\d/i);
    if (cut > 0) show = tidy(show.slice(0, cut));
    if (!show) { var fd = nearestTitleFolder(pathParts); if (fd) show = tidy(cutAtJunk(fd.replace(/\(((?:19|20)\d{2})\)/, ' '))); }
    if (show) return { type: 'series', title: show, year: null, season: dp.year, episode: dp.month * 100 + dp.day, anime: fansub };
  }

  // Spesial: "Ataru SP 1", "Ataru SP1", "Judul OVA 2" → serial, season 0 (spesial)
  // Tanpa nomor ("Nonbyri OVA", "1 Litre of Tears Special") → spesial nomor 1.
  var spm = tidy(cutAtJunk(base)).match(/^(.+?)(?:\s+|\s*-{1,3}\s*)(SP|Specials?|Spesial|OVA|OAD|ONA|NCOP|NCED)\s?(\d{1,2})?$/i);
  if (spm && !findYear(base)) {
    var sps = splitTitleSeason(stripLeadingYear(tidy(spm[1])));
    var spOff = /^ncop$/i.test(spm[2]) ? 100 : (/^nced$/i.test(spm[2]) ? 200 : 0);
    if (sps.title) return { type: 'series', title: sps.title, year: null, season: 0, episode: spOff + (spm[3] ? Number(spm[3]) : 1), anime: fansub };
  }
  // Spesial bernomor dengan subjudul: "Baka to Test Special 2 - Mission Impossible Baka" → serial "Baka to Test", season 0, episode 2
  var spm2 = tidy(cutAtJunk(base)).match(/^(.+?)\s+(SP|Specials?|Spesial|OVA|OAD|ONA)\s?(\d{1,2})\s*-\s*\S.*$/i);
  if (spm2 && !findYear(base)) {
    var sps2 = splitTitleSeason(stripLeadingYear(tidy(spm2[1])));
    if (sps2.title) return { type: 'series', title: sps2.title, year: null, season: 0, episode: Number(spm2[3]), anime: fansub };
  }
  // File ekstra yang namanya hanya "OVA 01", "OAD 1 - Judul", "OP", "NCED 02" → spesial dari serial bernama folder.
  // OVA/OAD/ONA/SP: episode n; OP/NCOP: 100+n; ED/NCED: 200+n.
  var xm = tidy(cutAtJunk(base)).match(/^(OVA|OAD|ONA|SP|Special|NCOP|NCED|OP|ED)(?:\s*(\d{1,2})(?:\s+.*)?)?$/i);
  if (xm) {
    var xf = nearestTitleFolder(pathParts);
    if (xf) {
      var xs = splitTitleSeason(tidy(cutAtJunk(xf.replace(/\(((?:19|20)\d{2})\)/, ' '))));
      var off = /^(nc)?op$/i.test(xm[1]) ? 100 : (/^(nc)?ed$/i.test(xm[1]) ? 200 : 0);
      if (xs.title) return { type: 'series', title: xs.title, year: folderYear(xf), season: 0, episode: off + (xm[2] ? Number(xm[2]) : 1), anime: fansub };
    }
  }

  var work = base, yr = null;
  var fy3 = findYear(work);
  if (fy3) { yr = fy3.year; work = work.slice(0, fy3.index); }
  var title = tidy(cutAtJunk(work));
  if (onlyJunk_(title)) title = ''; // "1080p.mkv" → pakai folder
  // bagian satu acara: "… Day 1", "… Disc 02", "… D3", "… CD1" → satu judul dengan beberapa file ("Part 2" tidak, itu sering film lain)
  var dayless = tidy(title.replace(/\s+(?:day|disc|disk|cd|d)\s?\d{1,2}$/i, ''));
  if (dayless) title = dayless;
  // kecuali ada tahun rilis lain yang berbeda: "2001 A Space Odyssey (1968)" tetap utuh
  var lead = title.match(/^((?:19|20)\d{2})\s/);
  if (lead && (yr === null || Number(lead[1]) === yr)) title = stripLeadingYear(title);
  var raw = tidy(work.replace(JUNK_G, ' ')); // judul tanpa memotong di label kualitas, untuk deteksi episode bernomor
  if (GENERIC_FOLDER.test(title) || /^(file|clip|part\s*\d*)$/i.test(title)) title = '';
  if (!title && fy3 && fy3.index === 0 && !tidy(cutAtJunk(base.slice(4)))) { title = String(fy3.year); yr = null; } // "2012.mkv"
  if (!title) {
    var fo = nearestTitleFolder(pathParts);
    if (fo) {
      yr = yr !== null ? yr : folderYear(fo);
      title = tidy(cutAtJunk(fo.replace(/\(((?:19|20)\d{2})\)/, ' ')));
    }
  }
  if (!title) return { type: 'unknown', reason: 'judul film tidak ditemukan' };
  return { type: 'movie', title: title, year: yr, anime: fansub, raw: raw };
}

// File tanpa penanda episode yang jelas, mis. "07-Ghost 01.mkv", "07-Ghost 02.mkv", terbaca sebagai film
// "07-Ghost 01", "07-Ghost 02", dst. Jika beberapa "film" tanpa tahun di folder yang sama hanya berbeda
// nomor di akhir judul, anggap itu episode satu serial.
// Syarat (supaya "Apollo 13" atau "Ocean's 11/12/13" tetap film):
//   - minimal 3 nomor berbeda dengan awalan judul yang sama di folder yang sama, dan
//   - ada nomor berawalan nol (01, 002) ATAU minimal 5 nomor berbeda.
// "172 Gopher Broke", "173 The Super Bowler": nomor episode di depan judul episode
// "Judul 01 - Judul Episode"
var EP_TITLE_NUM = /^(.+?)\s+(\d{1,4})\s+-\s+\S.*$/;
var LEADING_NUM = /^(\d{1,4})[\s._-]+(?=\D)(.+)$/;
// "1A Everyday…", "1B Everyday…": kode trek/varian di depan judul yang sama
var TRACK_CODE = /^(\d{1,3})([A-Z])\s+(.+)$/;
// kode di depan: angka [+ ordinal] [+ huruf] [+ angka kedua [+ huruf]] lalu judul
var ORD_SINGLE = /^(.+?)[\s\-–.]+(\d{1,3})(?:st|nd|rd|th)[\s\-–.]+(?:(single)[\s\-–.]+)?(?:\(?(\d{1,2})([a-e])?\)?[\s\-–.]+)?([^\s\-–.].*)$/i; // juga "AKB48 - 25th - 1. Judul", "25th (1) Judul"
var CODE_LEAD = /^(\d{1,3})(st|nd|rd|th)?([a-e])?(?:[\s._-]+(\d{1,2})([a-e])?)?[\s._-]+(?=[^\d\s])(.+)$/i;
function commonPrefix_(arr) {
  var p = arr[0] || '';
  for (var i = 1; i < arr.length && p; i++) { while (arr[i].indexOf(p) !== 0) p = p.slice(0, -1); }
  return p;
}
// Cara memecah "judul + nomor": yang mengambil nomor TERAKHIR ("Ajin Season 2 - 01" → 01) dicoba lebih dulu,
// lalu nomor PERTAMA dengan akhiran tetap ("Akaneiro Saka--01 72" → 01).
var NUM_TAIL = '(?:\\s*[-_.#]+\\s*|\\s+)\\(?(\\d{1,4})\\)?(?:v\\d)?(?:-\\d{1,4})?(?:\\s+[^\\s\\d][^\\s]{0,8}|\\s+\\d{1,3}){0,2}$';
var TRAILING_NUM_LAST = new RegExp('^(.+)' + NUM_TAIL);
var TRAILING_NUM_FIRST = new RegExp('^(.+?)' + NUM_TAIL);
// angka menempel di akhir: "Naruto Shippuuden418"
var GLUED_NUM = /^(.*[a-z])(\d{2,4})(?:\s+end)?$/;
function numCandidates_(t) {
  var out = [], seen = {};
  function add(m, strict, glued) {
    if (!m) return;
    var prefix = stripLeadingYear(tidy(m[1]));
    if (!prefix || seen[prefix + '|' + m[2]]) return;
    seen[prefix + '|' + m[2]] = 1;
    out.push({ prefix: prefix, num: m[2], strict: strict, glued: !!glued, end: /\bend\b/i.test(t) });
  }
  var ep = t.match(EP_TITLE_NUM);
  if (ep) { add(ep, true); return out; } // "Judul 01 - Judul Episode": wajib nomor berawalan nol
  add(t.match(TRAILING_NUM_LAST), false);
  add(t.match(TRAILING_NUM_FIRST), false);
  add(t.match(GLUED_NUM), false, true);
  return out;
}
function groupOk_(g, crossFolder) {
  var nums = {}, padded = false, end = false, strictAll = true, glued = false, min = Infinity, max = -Infinity;
  g.forEach(function (x) {
    var n = Number(x.num); nums[n] = 1; if (n < min) min = n; if (n > max) max = n;
    if (x.num.length >= 2 && x.num.charAt(0) === '0') padded = true;
    if (x.end) end = true;
    if (!x.strict) strictAll = false;
    if (x.glued) glued = true;
  });
  var distinct = Object.keys(nums).length;
  if (distinct < 3) return false;
  if (strictAll && !padded) return false; // "Judul N - Subjudul" tanpa nol di depan: sekuel film
  if (glued) return distinct >= 5; // "Shippuuden418": butuh bukti lebih banyak
  // lintas folder lebih ketat (supaya "Rocky 2" … "Rocky 6" di folder masing-masing tetap film):
  // nomor berawalan nol, ada "END", nomor ≥100, atau ≥8 nomor yang rapat
  if (crossFolder) return distinct >= 5 && (padded || end || min >= 100 || (distinct >= 8 && (max - min + 1) <= 1.5 * distinct));
  if (padded || (end && !strictAll)) return true; // "… 12 END" = episode terakhir
  return distinct >= 5 && !strictAll;
}
function detectNumberedEpisodes(items, opts) {
  // (g) Serial berjudul tanpa nomor episode: "Kereta Thomas & Friends Indonesia Charlie dan Eddie - Bagian 2",
  // "Spongebob Bahasa Indonesia - Adu Domba", "Ultraman Ginga 01 Kota Bintang Jatuh".
  // Syarat: ≥ GROUP_TITLED_EPISODES file (bawaan 6) di folder yang sama, tanpa tahun, berawalan ≥2 kata yang sama.
  // Folder yang berisi banyak film bertahun dengan awalan sama (mis. "Warkop DKI") dianggap koleksi film, bukan serial.
  // Episode = nomor setelah awalan bila semua file punya nomor berbeda; jika tidak, urutan tanggal ubah lalu nama.
  var minTitled = (opts && opts.titledMin !== undefined) ? opts.titledMin : 6;
  if (minTitled > 0) {
    var cl = {}, yc = {};
    items.forEach(function (it) {
      var info = it.info;
      if (!info || info.type !== 'movie' || info.grouped) return;
      var ws = String(info.title).split(/\s+/).filter(Boolean);
      if (ws.length < 3) return;
      var ck = (it.parent || '') + '|' + normTitle(ws[0] + ' ' + ws[1]);
      if (info.year) { yc[ck] = (yc[ck] || 0) + 1; return; }
      (cl[ck] || (cl[ck] = [])).push({ it: it, ws: ws });
    });
    Object.keys(cl).forEach(function (ck) {
      var g = cl[ck];
      if (g.length < minTitled || (yc[ck] || 0) >= 3) return;
      var pre = 0, ref = g[0].ws;
      while (pre < ref.length && g.every(function (x) { return x.ws.length > pre && normTitle(x.ws[pre]) === normTitle(ref[pre]); })) pre++;
      if (pre < 2 || g.some(function (x) { return x.ws.length <= pre; })) return;
      var title = tidy(ref.slice(0, pre).join(' ').replace(/[\s\-–:]+$/, ''));
      if (normTitle(title).length < 3) return;
      var nums = {}, allNum = true;
      g.forEach(function (x) {
        var w = x.ws[pre];
        if (/^\d{1,3}$/.test(w) && !nums[Number(w)]) nums[Number(w)] = 1; else allNum = false;
      });
      var ts = splitTitleSeason(title);
      var order = g.slice().sort(function (a, b) {
        var ma = String(a.it.r && a.it.r[4] || ''), mb = String(b.it.r && b.it.r[4] || '');
        return ma < mb ? -1 : ma > mb ? 1 : (String(a.it.info.title) < String(b.it.info.title) ? -1 : 1);
      });
      order.forEach(function (x, i) {
        var sp = seasonFromPath(x.it.parts || []);
        x.it.info = { type: 'series', title: ts.title, year: null, season: ts.season !== null ? ts.season : (sp !== null ? sp : 1), episode: allNum ? Number(x.ws[pre]) : i + 1, anime: !!x.it.info.anime };
        changed++;
      });
    });
  }

  var changed = 0;
  var cands = [];
  items.forEach(function (it) {
    var info = it.info;
    if (!info || info.type !== 'movie' || info.year) return;
    var list = [];
    [info.raw, info.title].forEach(function (src) {
      if (!src) return;
      var t = String(src).replace(/\s*-[A-Za-z][A-Za-z0-9]{1,15}$/, '') // grup rilis "-ADWeb"
        .replace(/\s+(?:480|576|720|1080|2160)$/, ''); // "Judul--12 720"
      numCandidates_(t).forEach(function (c) { list.push(c); });
    });
    if (list.length) cands.push({ it: it, list: list });
  });
  function apply(g) {
    g.forEach(function (x) {
      var ts = splitTitleSeason(x.c.prefix);
      var sp = seasonFromPath(x.it.parts || []);
      x.it.info = { type: 'series', title: ts.title, year: null, season: ts.season !== null ? ts.season : (sp !== null ? sp : 1), episode: Number(x.c.num), anime: !!x.it.info.anime };
      x.done = true;
      changed++;
    });
  }
  // putaran: (1) per folder, (2) lintas folder untuk sisanya. Satu file bisa punya beberapa cara pecah;
  // kelompok terbesar diproses lebih dulu dan tiap file hanya masuk satu kelompok.
  [false, true].forEach(function (cross) {
    var groups = {};
    cands.forEach(function (x) {
      if (x.done) return;
      var used = {};
      x.list.forEach(function (c) {
        var k = (cross ? '' : (x.it.parent || '')) + '|' + normTitle(c.prefix);
        if (used[k]) return; used[k] = 1;
        (groups[k] || (groups[k] = [])).push({ it: x.it, c: c, ref: x });
      });
    });
    Object.keys(groups).map(function (k) { return groups[k]; })
      .sort(function (a, b) { return b.length - a.length; })
      .forEach(function (g) {
        g = g.filter(function (y) { return !y.ref.done; });
        if (!g.length || !groupOk_(g.map(function (y) { return y.c; }), cross)) return;
        apply(g);
        g.forEach(function (y) { y.ref.done = true; });
      });
  });

  // (b) Nomor di depan, judul episode berbeda-beda (kartun pendek, dll.), boleh bertahun.
  // Syarat: ≥5 nomor berbeda di folder yang sama, nomornya rapat (rentang ≤ 2× jumlah),
  // dan ada folder judul yang bukan folder umum (dipakai sebagai nama serial).
  var lead = {};
  items.forEach(function (it) {
    var info = it.info;
    if (!info || info.type !== 'movie') return;
    var m = String(info.title).match(LEADING_NUM);
    if (!m || /^(19|20)\d\d$/.test(m[1])) return;
    (lead[it.parent || ''] || (lead[it.parent || ''] = [])).push({ it: it, num: Number(m[1]) });
  });
  Object.keys(lead).forEach(function (k) {
    var g = lead[k], nums = {}, min = Infinity, max = -Infinity;
    g.forEach(function (x) { nums[x.num] = 1; if (x.num < min) min = x.num; if (x.num > max) max = x.num; });
    var distinct = Object.keys(nums).length;
    if (distinct < 5 || (max - min + 1) > 2 * distinct) return;
    var folder = nearestTitleFolder(g[0].it.parts || []);
    if (!folder) return;
    var showYear = folderYear(folder);
    var show = tidy(cutAtJunk(folder.replace(/\(((?:19|20)\d{2})\)/, ' ')));
    if (!show) return;
    var ts = splitTitleSeason(show);
    g.forEach(function (x) {
      var sp = seasonFromPath(x.it.parts || []);
      x.it.info = { type: 'series', title: ts.title, year: showYear, season: ts.season !== null ? ts.season : (sp !== null ? sp : 1), episode: x.num, anime: !!x.it.info.anime };
      changed++;
    });
  });

  // (d) Nama file hanya angka ("410.mp4", "411.mp4") di folder judul → episode serial bernama folder.
  var bare = {};
  items.forEach(function (it) {
    var info = it.info;
    if (!info || info.type !== 'movie' || info.year) return;
    var m = String(info.title).match(/^#?(\d{1,4})$/);
    if (!m) return;
    (bare[it.parent || ''] || (bare[it.parent || ''] = [])).push({ it: it, num: Number(m[1]) });
  });
  Object.keys(bare).forEach(function (k) {
    var g = bare[k], nums = {};
    g.forEach(function (x) { nums[x.num] = 1; });
    if (Object.keys(nums).length < 3) return;
    var folder = nearestTitleFolder(g[0].it.parts || []);
    if (!folder) return;
    var show = tidy(cutAtJunk(folder.replace(/\(((?:19|20)\d{2})\)/, ' ')));
    if (!show) return;
    var ts = splitTitleSeason(show);
    g.forEach(function (x) {
      var sp = seasonFromPath(x.it.parts || []);
      x.it.info = { type: 'series', title: ts.title, year: folderYear(folder), season: ts.season !== null ? ts.season : (sp !== null ? sp : 1), episode: x.num, anime: !!x.it.info.anime };
      changed++;
    });
  });

  // (c) Kode trek/varian "1A …", "1B …" dengan judul yang sama → satu film dengan beberapa file.
  var track = {};
  items.forEach(function (it) {
    var info = it.info;
    if (!info || info.type !== 'movie') return;
    var m = String(info.title).match(TRACK_CODE);
    if (!m) return;
    var k = (it.parent || '') + '|' + m[1];
    (track[k] || (track[k] = [])).push({ it: it, letter: m[2], rest: m[3] });
  });
  Object.keys(track).forEach(function (k) {
    var g = track[k], letters = {};
    g.forEach(function (x) { letters[x.letter] = 1; });
    if (Object.keys(letters).length < 3) return;
    var title = tidy(commonPrefix_(g.map(function (x) { return x.rest; })).replace(/[\s、,，:：\-–]+$/, ''));
    if (normTitle(title).length < 3) return;
    g.forEach(function (x) { x.it.info = { type: 'movie', title: title, year: x.it.info.year || null, anime: !!x.it.info.anime, grouped: true }; changed++; });
  });

  // (f) Single bernomor urut: "AKB48 17th 2 Namida no Seesaw Game", "AKB48 29th 1a Eien Pressure",
  // "AKB48 43rd Single Kimi wa Melody" → serial AKB48, season = nomor single, episode = urutan trek.
  // Hanya jika ada nomor trek atau kata "Single" (supaya "Nogizaka46 10th Year Birthday Live" tidak ikut).
  var sing = {};
  items.forEach(function (it) {
    var info = it.info;
    if (!info || info.type !== 'movie' || info.grouped) return;
    var m = String(info.title).match(ORD_SINGLE);
    if (!m || (!m[3] && !m[4])) return;
    var prefix = stripLeadingYear(tidy(m[1]));
    if (!prefix) return;
    var k = normTitle(prefix);
    (sing[k] || (sing[k] = [])).push({ it: it, prefix: prefix, season: Number(m[2]), sort: [m[4] ? Number(m[4]) : 99, (m[5] || '').toLowerCase(), String(info.title)] });
  });
  Object.keys(sing).forEach(function (k) {
    var g = sing[k];
    if (g.length < 3) return;
    var bySeason = {};
    g.forEach(function (x) { (bySeason[x.season] || (bySeason[x.season] = [])).push(x); });
    Object.keys(bySeason).forEach(function (sn) {
      bySeason[sn].sort(function (a, b) {
        for (var i = 0; i < a.sort.length; i++) { if (a.sort[i] < b.sort[i]) return -1; if (a.sort[i] > b.sort[i]) return 1; }
        return 0;
      }).forEach(function (x, i) {
        x.it.info = { type: 'series', title: g[0].prefix, year: null, season: x.season, episode: i + 1, anime: !!x.it.info.anime };
        changed++;
      });
    });
  });

  // (e) Koleksi bernomor kode di satu folder judul: "01a Nogizaka no Uta", "1 1 Silent Majority",
  // "49 3a …", "10th 1 Oogoe Diamond", "1st 2 Making of …" (video musik, dll.).
  // Syarat: ≥5 file di folder yang sama dan ada folder judul yang bukan folder umum.
  // Serial = nama folder; episode = urutan kode.
  var coll = {};
  items.forEach(function (it) {
    var info = it.info;
    if (!info || info.type !== 'movie' || info.grouped) return;
    var m = String(info.title).match(CODE_LEAD);
    if (!m) return;
    if (!m[2] && !m[3] && m[4] === undefined) return; // angka polos ditangani bagian (b)
    var key = [Number(m[1]), (m[3] || '').toLowerCase(), m[4] === undefined ? -1 : Number(m[4]), (m[5] || '').toLowerCase(), String(info.title)];
    (coll[it.parent || ''] || (coll[it.parent || ''] = [])).push({ it: it, sort: key });
  });
  Object.keys(coll).forEach(function (k) {
    var g = coll[k];
    if (g.length < 5) return;
    var folder = nearestTitleFolder(g[0].it.parts || []);
    if (!folder) return;
    var show = splitTitleSeason(tidy(cutAtJunk(folder.replace(/\(((?:19|20)\d{2})\)/, ' '))));
    if (!show.title) return;
    g.sort(function (a, b) {
      for (var i = 0; i < a.sort.length; i++) { if (a.sort[i] < b.sort[i]) return -1; if (a.sort[i] > b.sort[i]) return 1; }
      return 0;
    });
    g.forEach(function (x, i) {
      var sp = seasonFromPath(x.it.parts || []);
      x.it.info = { type: 'series', title: show.title, year: folderYear(folder), season: show.season !== null ? show.season : (sp !== null ? sp : 1), episode: i + 1, anime: !!x.it.info.anime };
      changed++;
    });
  });
  return changed;
}

// Film yang sama kadang ada versi bertahun dan tanpa tahun ("99 Nama Cinta" dan "99 Nama Cinta (2019)").
// Jika untuk judul yang sama hanya ada SATU tahun, file tanpa tahun ikut memakai tahun itu.
// Jika ada beberapa tahun (remake), file tanpa tahun dibiarkan.
function fillMissingYears(items) {
  var years = {};
  items.forEach(function (it) {
    var info = it.info;
    if (info && info.type === 'movie' && info.year) (years[normTitle(info.title)] || (years[normTitle(info.title)] = {}))[info.year] = 1;
  });
  var n = 0;
  items.forEach(function (it) {
    var info = it.info;
    if (!info || info.type !== 'movie' || info.year) return;
    var ys = Object.keys(years[normTitle(info.title)] || {});
    if (ys.length === 1) { info.year = Number(ys[0]); n++; }
  });
  return n;
}

function normTitle(s) {
  return String(s).replace(/['’`]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/(^| )(and|dan)(?= |$)/g, ' ').replace(/\s+/g, ' ').trim(); // "Angels and Demons" = "Angels & Demons"
}
function tokens_(s) { return normTitle(s).split(' ').filter(Boolean); }
// Skor kemiripan 2 judul: { overlap: irisan/terkecil, jaccard }
function similarity(a, b) {
  var A = tokens_(a), B = tokens_(b);
  if (!A.length || !B.length) return { overlap: 0, jaccard: 0 };
  var setB = {}; B.forEach(function (t) { setB[t] = 1; });
  var seen = {}, inter = 0;
  A.forEach(function (t) { if (setB[t] && !seen[t]) { inter++; seen[t] = 1; } });
  var uniqA = Object.keys(A.reduce(function (o, t) { o[t] = 1; return o; }, {})).length;
  var uniqB = Object.keys(setB).length;
  return { overlap: inter / Math.min(uniqA, uniqB), jaccard: inter / (uniqA + uniqB - inter) };
}

// ---------------------------------------------------------------------
// 2. Menu & jadwal
// ---------------------------------------------------------------------
function onOpen() {
  try { ensureConfig_(); } catch (e) { console.log('config: ' + e); }
  SpreadsheetApp.getUi().createMenu('Drive Addon')
    .addItem('1. Cek pengaturan', 'checkSetup')
    .addItem('2. Mulai scan penuh', 'menuStart')
    .addItem('Proses ulang dari data Raw (tanpa baca drive)', 'menuRegroup')
    .addItem('Lanjutkan sekarang (manual)', 'menuContinue')
    .addItem('Lanjutkan pencocokan yang terhenti', 'menuResumeLookup')
    .addItem('Cari ulang judul yang belum cocok', 'menuRetryUnmatched')
    .addItem('Terapkan override & publish', 'applyOverrides')
    .addItem('Kirim ke Cloudflare sekarang', 'menuPublish')
    .addItem('Lihat status', 'showStatus')
    .addSeparator()
    .addItem('Aktifkan scan bulanan otomatis', 'enableMonthly')
    .addItem('Hentikan semua jadwal', 'stopAll')
    .addToUi();
}
function alert_(msg) { try { SpreadsheetApp.getUi().alert(msg); } catch (e) { console.log(msg); } }
// Tanya Ya/Tidak. Tanpa layar (trigger) → false, supaya tindakan berat tidak jalan tanpa persetujuan.
function confirm_(title, msg) {
  try { var ui = SpreadsheetApp.getUi(); return ui.alert(title, msg, ui.ButtonSet.YES_NO) === ui.Button.YES; } catch (e) { return false; }
}

function triggersFor_(handler) {
  return ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === handler; });
}
function ensureContinuation_() {
  if (!triggersFor_(CONT_HANDLER).length) ScriptApp.newTrigger(CONT_HANDLER).timeBased().everyMinutes(10).create();
}
function removeTriggers_(handler) {
  triggersFor_(handler).forEach(function (t) { ScriptApp.deleteTrigger(t); });
}
function enableMonthly() {
  removeTriggers_(MONTHLY_HANDLER);
  ScriptApp.newTrigger(MONTHLY_HANDLER).timeBased().onMonthDay(1).atHour(3).create();
  alert_('Scan bulanan aktif: setiap tanggal 1 sekitar jam 03.00.');
}
// Ambil kunci yang sama dengan continueScan, supaya perubahan status dari menu tidak ditimpa
// oleh eksekusi trigger yang sedang berjalan. Mengembalikan objek lock, atau null jika gagal.
function menuLock_() {
  var lock = LockService.getScriptLock();
  if (lock.tryLock(60000)) return lock;
  alert_('Scanner sedang memproses di latar belakang. Coba lagi 1–2 menit lagi.');
  return null;
}
function stopAll() {
  var lock = menuLock_();
  if (!lock) return;
  try {
    removeTriggers_(CONT_HANDLER);
    removeTriggers_(MONTHLY_HANDLER);
    var st = getState_(); st.stage = 'idle'; setState_(st);
    writeStatus_('Dihentikan manual. Semua jadwal dimatikan.');
  } finally { lock.releaseLock(); }
  alert_('Semua jadwal dihentikan. Scan yang sedang berjalan dibatalkan.');
}
function monthlyScan() { startScan_(false); }
function menuStart() {
  cfgReset_();
  var st = getState_();
  if (st.stage && st.stage !== 'idle') { alert_('Scan sedang berjalan (tahap: ' + st.stage + '). Lihat "Lihat status".'); return; }
  var ok = confirm_('Mulai scan penuh?',
    'Scanner akan membaca ULANG semua Shared Drive dari awal, lalu mengelompokkan dan mencocokkan judul.\n\n' +
    'Konsekuensi:\n' +
    '• Data Raw dikosongkan dan diisi ulang. Untuk ±190 ribu item butuh beberapa jam sampai 1–2 hari.\n' +
    '• Memakai jatah harian Google (UrlFetch dan waktu trigger), jadi pencocokan judul yang sedang berjalan ikut tertunda.\n' +
    '• Judul yang sudah cocok tetap tersimpan selama namanya tidak berubah.\n\n' +
    'Jika hanya ingin menerapkan aturan pengelompokan baru, pakai "Proses ulang dari data Raw" (tanpa membaca drive).\n\n' +
    'Lanjutkan?');
  if (!ok) { alert_('Dibatalkan. Tidak ada yang diubah.'); return; }
  var msg = startScan_(true);
  alert_(msg);
}
function menuPublish() {
  cfgReset_();
  var st = getState_();
  if (st.stage && st.stage !== 'idle') { alert_('Scan sedang berjalan (tahap: ' + st.stage + '). Tunggu selesai dulu.'); return; }
  if (!readAll_(sheet_('Titles', TITLE_COLS), TITLE_COLS.length).length) { alert_('Sheet Titles masih kosong. Jalankan scan dulu.'); return; }
  if (skipPublish_()) { alert_('SKIP_PUBLISH masih aktif. Kosongkan nilainya di sheet Config dulu.'); return; }
  st.stage = 'publish'; st.errors = 0; setState_(st);
  ensureContinuation_();
  alert_('Pengiriman ke Cloudflare dimulai, berjalan otomatis di latar belakang.');
  continueScan();
}
// Mengelompokkan ulang dari sheet Raw (hasil baca drive terakhir) tanpa membaca drive lagi.
// Berguna setelah aturan parser diperbarui: file yang dulu masuk Skipped diproses ulang,
// judul yang sudah dicocokkan tidak dicari lagi, hanya judul baru yang dicari.
// Boleh dijalankan saat tahap 'lookup': pencocokan yang sedang berjalan dihentikan dulu
// (judul yang sudah cocok tetap tersimpan), lalu dikelompokkan ulang dengan aturan parser terbaru.
function menuRegroup() {
  cfgReset_();
  var lock = menuLock_();
  if (!lock) return;
  var n;
  try {
    var st = getState_();
    if (st.stage && st.stage !== 'idle' && st.stage !== 'lookup') { alert_('Scan sedang berjalan (tahap: ' + st.stage + '). Tunggu sampai selesai.'); return; }
    n = readAll_(sheet_('Raw', RAW_COLS, true), RAW_COLS.length).length;
    if (!n) { alert_('Data Raw kosong. Jalankan "2. Mulai scan penuh" dulu.'); return; }
    backupTitles_();
    setState_({ stage: 'group', rawRows: n, startedAt: new Date().toISOString(), errors: 0 });
    ensureContinuation_();
    writeStatus_('Memproses ulang dari data Raw (' + n + ' item).');
  } finally { lock.releaseLock(); }
  alert_('Memproses ulang ' + n + ' item dari data Raw. Berjalan otomatis di latar belakang.');
  continueScan();
}
function menuContinue() { continueScan(); showStatus(); }
// Melanjutkan pencocokan judul yang masih 'pending' setelah scan terhenti (mis. dihentikan karena error),
// tanpa membaca drive dan tanpa mengelompokkan ulang. Judul yang sudah cocok tidak dicari lagi.
function menuResumeLookup() {
  cfgReset_();
  var st = getState_();
  if (st.stage && st.stage !== 'idle') { alert_('Scan masih berjalan (tahap: ' + st.stage + '). Tidak perlu dilanjutkan manual.'); return; }
  var rows = readAll_(sheet_('Titles', TITLE_COLS), TITLE_COLS.length);
  var waitTmdbId = rows.filter(function (r) { return r[T.status] === 'ok' && r[T.src] === 'anilist' && String(r[T.tmdb_id] || '') === ''; }).length;
  var left = rows.filter(function (r) { return r[T.status] === 'pending'; }).length + waitTmdbId;
  if (!left) { alert_('Tidak ada judul yang menunggu pencocokan.'); return; }
  st.stage = 'lookup'; st.failRuns = 0; st.pending = left;
  setState_(st);
  ensureContinuation_();
  writeStatus_('Pencocokan dilanjutkan: sisa ' + left + ' judul.');
  alert_('Pencocokan dilanjutkan untuk ' + left + ' judul. Berjalan otomatis di latar belakang.');
  continueScan();
}

// Pengaman: salin sheet Titles (termasuk kolom override dan hasil pencocokan) sebelum operasi besar.
// Hasilnya sheet "Titles_cadangan_<tanggal>_<jam UTC>"; hanya BACKUP_KEEP salinan terbaru yang disimpan.
// Kegagalan membuat cadangan tidak boleh menghentikan scan.
var BACKUP_PREFIX = 'Titles_cadangan_';
var BACKUP_KEEP = 2;
function backupTitles_() {
  try {
    var ss = ss_(), src = ss.getSheetByName('Titles');
    if (!src || src.getLastRow() < 2) return;
    var iso = new Date().toISOString();
    var name = BACKUP_PREFIX + iso.slice(0, 10) + '_' + iso.slice(11, 19).replace(/:/g, '');
    if (ss.getSheetByName(name)) return;
    var copy = src.copyTo(ss);
    copy.setName(name);
    var old = ss.getSheets().filter(function (s) { return s.getName().indexOf(BACKUP_PREFIX) === 0; })
      .sort(function (a, b) { return a.getName() < b.getName() ? 1 : -1; });
    old.slice(BACKUP_KEEP).forEach(function (s) { ss.deleteSheet(s); });
  } catch (e) { console.log('cadangan Titles gagal: ' + e); }
}

// Mencoba lagi semua judul 'unmatched' (tanpa override) setelah aturan pencocokan diperbaiki.
// Judul yang sudah cocok dan baris ber-override tidak disentuh.
function menuRetryUnmatched() {
  cfgReset_();
  var st = getState_();
  if (st.stage && st.stage !== 'idle') { alert_('Scan masih berjalan (tahap: ' + st.stage + '). Tunggu selesai dulu.'); return; }
  var sh = sheet_('Titles', TITLE_COLS);
  var rows = readAll_(sh, TITLE_COLS.length);
  var n = 0;
  rows.forEach(function (r) {
    if (r[T.status] === 'unmatched' && !String(r[T.override] || '').trim()) { r[T.status] = 'pending'; r[T.checked_at] = ''; n++; }
  });
  if (!n) { alert_('Tidak ada judul "unmatched" tanpa override.'); return; }
  if (!confirm_('Cari ulang ' + n + ' judul?', 'Judul yang belum cocok dicari lagi ke TMDB (dan AniList untuk anime). Memakai jatah UrlFetch harian dan bisa makan beberapa jam. Judul yang sudah cocok dan baris ber-override tidak berubah.\n\nLanjutkan?')) { alert_('Dibatalkan. Tidak ada yang diubah.'); return; }
  backupTitles_();
  writeAll_(sh, TITLE_COLS.length, rows);
  st.stage = 'lookup'; st.failRuns = 0; st.errors = 0; st.pending = n;
  setState_(st);
  ensureContinuation_();
  writeStatus_('Pencarian ulang: ' + n + ' judul.');
  alert_(n + ' judul dicari ulang. Berjalan otomatis di latar belakang.');
  continueScan();
}

function startScan_(manual) {
  ensureConfig_();
  var st = getState_();
  if (st.stage && st.stage !== 'idle') return 'Scan sebelumnya masih berjalan.';
  var drives = parseDrives(cfg('DRIVES', ''));
  if (!drives.length) { var m = 'DRIVES belum diisi di Script Properties.'; if (manual) alert_(m); return m; }
  backupTitles_();
  var raw = sheet_('Raw', RAW_COLS, true);
  raw.getRange(1, 1, 1, RAW_COLS.length).setValues([RAW_COLS]);
  var last = raw.getLastRow();
  if (last > 1) raw.getRange(2, 1, last - 1, raw.getMaxColumns()).clearContent();
  setState_({ stage: 'list', di: 0, pageToken: '', rawRows: 0, startedAt: new Date().toISOString(), errors: 0 });
  ensureContinuation_();
  writeStatus_('Scan dimulai.');
  return 'Scan dimulai. Proses berjalan otomatis di latar belakang (bisa 1–2 hari untuk koleksi besar). Pantau lewat menu "Lihat status".';
}

// Nama Shared Drive untuk kolom drive_name di sheet Files, dikunci dengan isi kolom drive di Raw (label atau ID).
// Jika DRIVES memakai label ("Film=0AB…"), label itu dipakai. Jika hanya ID, nama asli diambil sekali dari Drive API
// (Drive.Drives.get) lalu disimpan di Script Properties supaya tidak dipanggil ulang.
function driveNames_() {
  var out = {}, cache = {};
  try { cache = JSON.parse(prop_('DRIVE_NAMES') || '{}') || {}; } catch (e) { cache = {}; }
  var changed = false;
  parseDrives(cfg('DRIVES', '')).forEach(function (d) {
    if (d.name !== d.id) { out[d.name] = d.name; return; }
    if (!cache[d.id]) {
      try { cache[d.id] = Drive.Drives.get(d.id, { fields: 'name' }).name || ''; changed = true; } catch (e) { /* tanpa izin: biarkan kosong */ }
    }
    out[d.id] = cache[d.id] || '';
  });
  if (changed) props_().setProperty('DRIVE_NAMES', JSON.stringify(cache));
  return out;
}
function parseDrives(text) {
  return String(text || '').split(/[,\n]/).map(function (s) { return s.trim(); }).filter(Boolean).map(function (s) {
    var i = s.indexOf('=');
    return i > 0 ? { name: s.slice(0, i).trim(), id: s.slice(i + 1).trim() } : { name: s, id: s };
  });
}

// ---------------------------------------------------------------------
// 3. Mesin status (dipanggil trigger tiap 10 menit)
// ---------------------------------------------------------------------
function continueScan() {
  cfgReset_();
  var t0 = Date.now();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return;
  try {
    var st = getState_();
    if (!st.stage || st.stage === 'idle') { removeTriggers_(CONT_HANDLER); return; }
    if (counter_('RUN_DAY') >= runtimeLimit_()) {
      var q = st.stage === 'lookup' && st.pending ? ' Sisa ' + st.pending + ' judul (' + (st.pending - (st.pendingAniList || 0)) + ' antre TMDB, ' + (st.pendingAniList || 0) + ' antre AniList).' : '';
      writeStatus_('Menunggu: jatah waktu harian Apps Script habis, lanjut setelah 00:00 UTC (07:00 WIB).' + q); return;
    }
    var ctx = { t0: t0, deadline: t0 + MAX_RUN_MS };
    var guard = 0;
    while (guard++ < 6 && Date.now() < ctx.deadline) {
      st = getState_();
      var before = st.stage;
      if (st.stage === 'list') stageList_(st, ctx);
      else if (st.stage === 'group') stageGroup_(st, ctx);
      else if (st.stage === 'lookup') stageLookup_(st, ctx);
      else if (st.stage === 'publish') stagePublish_(st, ctx);
      else break;
      st = getState_();
      if (st.stage === before) break; // belum selesai / menunggu kuota → keluar
    }
    st = getState_();
    if (st.stage === 'idle') removeTriggers_(CONT_HANDLER);
    if (st.failRuns) { st.failRuns = 0; setState_(st); } // run berhasil → hitungan error beruntun mulai dari nol
    markRecovered_(st);
  } catch (e) {
    var msg = String(e && e.message || e);
    var s = getState_();
    if (isQuotaError_(msg)) {
      // Kuota Google habis lebih dulu dari hitungan kita: ini jeda, bukan error. Coba lagi setelah FETCH_PAUSE_MS.
      pauseFetch_();
      noteError_(s, msg);
      setState_(s);
      writeStatus_('Menunggu: kuota UrlFetch Google habis. Dicoba lagi otomatis setelah ' + new Date(fetchPausedUntil_()).toISOString() + '.');
      return;
    }
    s.errors = (s.errors || 0) + 1; s.failRuns = (s.failRuns || 0) + 1; noteError_(s, msg);
    setState_(s);
    writeStatus_('Error: ' + s.lastError);
    if (s.failRuns > 30) { s.stage = 'idle'; setState_(s); removeTriggers_(CONT_HANDLER); writeStatus_('Dihentikan: terlalu banyak error. ' + s.lastError); notify_('Scan dihentikan karena error', 'Scan berhenti setelah terlalu banyak error beruntun.\nError terakhir: ' + s.lastError + '\nPeriksa sheet Status, perbaiki penyebabnya, lalu jalankan Mulai scan penuh lagi.'); }
  } finally {
    bump_('RUN_DAY', Math.max(1000, Date.now() - t0));
    lock.releaseLock();
  }
}
function noteError_(st, msg) {
  st.lastError = msg.slice(0, 300); st.lastErrorAt = new Date().toISOString(); st.recovered = false;
}
// Tandai error lama sebagai sudah pulih, hanya bila run ini benar-benar bekerja (bukan sekadar menunggu kuota).
function markRecovered_(st) {
  if (!st.lastError || st.recovered) return;
  if (Date.now() < fetchPausedUntil_()) return;
  if (st.stage !== 'idle' && (fetchRoom_() < 1 || (st.stage === 'publish' && kvRoom_() < 1))) return;
  st.recovered = true; setState_(st);
  sheet_('Status', null).getRange(10, 2).setValues([[errorText_(st)]]); // baris "Error terakhir"
}
function errorText_(st) {
  if (!st.lastError) return '-';
  var idle = !st.stage || st.stage === 'idle';
  // State lama (sebelum ada lastErrorAt): selesai tanpa error beruntun berarti sudah pulih.
  var ok = st.recovered || (!st.lastErrorAt && idle && !st.failRuns);
  var label = ok ? 'SUDAH PULIH, tidak perlu tindakan' : idle ? 'BELUM TERATASI' : 'Sedang dicoba lagi otomatis';
  return label + (st.lastErrorAt ? ' (terjadi ' + st.lastErrorAt + ')' : '') + ': ' + st.lastError;
}
// Kirim email bila NOTIFY_EMAIL diisi. Kegagalan kirim tidak boleh menghentikan scan.
function notify_(subject, body) {
  var to = cfg('NOTIFY_EMAIL', '');
  if (!to) return;
  try { MailApp.sendEmail(to, '[Drive Addon] ' + subject, body + '\n\nSpreadsheet: ' + ss_().getUrl()); }
  catch (e) { console.log('email gagal: ' + e); }
}
function timeLeft_(ctx) { return ctx.deadline - Date.now(); }

// ---------------------------------------------------------------------
// 4. Tahap LIST — baca semua file video + folder dari Shared Drive
// ---------------------------------------------------------------------
function stageList_(st, ctx) {
  var drives = parseDrives(cfg('DRIVES', ''));
  var raw = sheet_('Raw', RAW_COLS, true);
  while (st.di < drives.length) {
    var d = drives[st.di];
    do {
      if (timeLeft_(ctx) < 20000) { setState_(st); writeStatus_('Membaca drive ' + d.name + ' … (' + st.rawRows + ' item)'); return; }
      if (fetchRoom_() < 1) { setState_(st); writeStatus_('Menunggu kuota harian UrlFetch.'); return; }
      bumpFetch_(1);
      var res = Drive.Files.list({
        corpora: 'drive', driveId: d.id, includeItemsFromAllDrives: true, supportsAllDrives: true,
        q: 'trashed = false', pageSize: 1000, pageToken: st.pageToken || undefined,
        fields: 'nextPageToken, files(id,name,mimeType,size,modifiedTime,parents)'
      });
      var rows = [];
      (res.files || []).forEach(function (f) {
        var isFolder = f.mimeType === 'application/vnd.google-apps.folder';
        if (!isFolder && !isVideo(f.name, f.mimeType)) return;
        rows.push([f.id, f.name, isFolder ? 'folder' : (f.mimeType || ''), Number(f.size || 0), f.modifiedTime || '', (f.parents && f.parents[0]) || '', d.name]);
      });
      if (rows.length) {
        ensureRows_(raw, st.rawRows + rows.length + 2);
        raw.getRange(st.rawRows + 2, 1, rows.length, RAW_COLS.length).setValues(rows);
        st.rawRows += rows.length;
      }
      st.pageToken = res.nextPageToken || '';
      setState_(st);
    } while (st.pageToken);
    st.di += 1; st.pageToken = '';
    setState_(st);
  }
  st.stage = 'group';
  setState_(st);
  writeStatus_('Pembacaan drive selesai (' + st.rawRows + ' item). Mengelompokkan…');
}

// ---------------------------------------------------------------------
// 5. Tahap GROUP — judul dari nama file/folder, kelompokkan per title
// ---------------------------------------------------------------------
function stageGroup_(st, ctx) {
  if (timeLeft_(ctx) < HEAVY_MIN_LEFT_MS) return;
  var raw = readAll_(sheet_('Raw', RAW_COLS, true), RAW_COLS.length);
  var animeRe = new RegExp(cfg('ANIME_PATTERN', 'anime|donghua|ova'), 'i');
  var folders = {};
  raw.forEach(function (r) { if (r[2] === 'folder') folders[r[0]] = { name: String(r[1]), parent: r[5] }; });

  var groups = {};
  var skipped = [];
  var fileRows = [];
  var items = [];
  var driveName = driveNames_();
  raw.forEach(function (r) {
    if (r[2] === 'folder') return;
    var parts = [], p = r[5], guard = 0;
    while (p && folders[p] && guard++ < 40) { parts.unshift(folders[p].name); p = folders[p].parent; }
    items.push({ r: r, parts: parts, parent: r[5], info: parseName(String(r[1]), parts) });
  });
  detectNumberedEpisodes(items, { titledMin: Number(cfg('GROUP_TITLED_EPISODES', 6)) });
  fillMissingYears(items);
  items.forEach(function (it) {
    var r = it.r, parts = it.parts, info = it.info;
    if (info.type === 'unknown') { skipped.push([r[0], r[1], parts.join(' / '), info.reason]); return; }
    var hint = animeRe.test(r[6] + ' ' + parts.join(' ')) || !!info.anime;
    var key = info.type === 'movie' ? 'movie|' + normTitle(info.title) + '|' + (info.year || '') : 'series|' + normTitle(info.title);
    var g = groups[key] || (groups[key] = { kind: info.type, titles: {}, years: {}, anime: false, files: 0, added: '' });
    g.titles[info.title] = (g.titles[info.title] || 0) + 1;
    if (info.year) g.years[info.year] = (g.years[info.year] || 0) + 1;
    if (hint) g.anime = true;
    g.files++;
    if (String(r[4]) > g.added) g.added = String(r[4]);
    fileRows.push([r[0], r[6], r[1], r[3], r[4], key, info.season === undefined ? '' : (info.season === null ? '' : info.season), info.episode === undefined ? '' : (info.episode === null ? '' : info.episode), info.episodeEnd ? info.episodeEnd : '', driveName[r[6]] || '', parts.join(' / ')]);
  });

  var oldRows = readAll_(sheet_('Titles', TITLE_COLS), TITLE_COLS.length);
  var old = {};
  oldRows.forEach(function (r) { old[r[T.key]] = r; });
  var top = function (o) { var best = null, n = -1; Object.keys(o).forEach(function (k) { if (o[k] > n) { n = o[k]; best = k; } }); return best; };

  var titles = Object.keys(groups).sort().map(function (key) {
    var g = groups[key];
    var gt = top(g.titles); var gy = top(g.years);
    var o = old[key];
    var row = new Array(TITLE_COLS.length).fill('');
    row[T.key] = key; row[T.kind] = g.kind; row[T.guess_title] = gt; row[T.guess_year] = gy ? Number(gy) : '';
    if (o) { for (var c = T.src; c <= T.checked_at; c++) row[c] = o[c]; row[T.lang] = o[T.lang] || ''; row[T.tmdb_id] = o[T.tmdb_id] || ''; }
    else { row[T.status] = 'pending'; }
    if (!row[T.status]) row[T.status] = 'pending';
    row[T.files] = g.files; row[T.added] = g.added;
    return row;
  });
  // petunjuk anime per judul disimpan di sheet tersembunyi AnimeKeys (dipakai tahap lookup)
  var animeKeys = {};
  Object.keys(groups).forEach(function (k) { if (groups[k].anime) animeKeys[k] = 1; });
  var animeSheet = sheet_('AnimeKeys', ['key'], true);
  writeAll_(animeSheet, 1, Object.keys(animeKeys).map(function (k) { return [k]; }));

  var titlesSh = sheet_('Titles', TITLE_COLS);
  titlesSh.getRange(1, 1, 1, TITLE_COLS.length).setValues([TITLE_COLS]); // sheet lama: tambah header lang
  writeAll_(titlesSh, TITLE_COLS.length, titles);
  var filesSh = sheet_('Files', FILE_COLS);
  filesSh.getRange(1, 1, 1, FILE_COLS.length).setValues([FILE_COLS]); // sheet lama: tambah header episode_end
  writeAll_(filesSh, FILE_COLS.length, fileRows);
  writeAll_(sheet_('Skipped', ['fileId', 'name', 'path', 'reason']), 4, skipped);

  st.stage = 'lookup';
  st.titles = titles.length; st.files = fileRows.length; st.skipped = skipped.length;
  setState_(st);
  var pending = titles.filter(function (t) { return t[T.status] === 'pending'; }).length;
  writeStatus_('Pengelompokan selesai: ' + titles.length + ' judul, ' + fileRows.length + ' file, ' + pending + ' perlu dicocokkan.');
}

// ---------------------------------------------------------------------
// 6. Tahap LOOKUP — TMDB (film/serial) dan AniList (anime)
// ---------------------------------------------------------------------
var TMDB_IMG = 'https://image.tmdb.org/t/p/';
function tmdbReq_(path, params) {
  var key = cfg('TMDB_KEY', '');
  var q = [];
  params = params || {};
  params.language = cfg('TMDB_LANG', 'en-US');
  Object.keys(params).forEach(function (k) { if (params[k] !== undefined && params[k] !== '') q.push(encodeURIComponent(k) + '=' + encodeURIComponent(params[k])); });
  var headers = {};
  if (key.length > 40) headers.Authorization = 'Bearer ' + key; else q.push('api_key=' + encodeURIComponent(key));
  return { url: 'https://api.themoviedb.org/3' + path + '?' + q.join('&'), muteHttpExceptions: true, headers: headers };
}
function tmdbGet_(path, params) {
  var req = tmdbReq_(path, params);
  return UrlFetchApp.fetch(req.url, { muteHttpExceptions: true, headers: req.headers });
}
function cut_(s, n) { s = String(s || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

function tmdbPick_(results, guess, year, kind) {
  var best = null, bestScore = -1;
  (results || []).slice(0, 5).forEach(function (r, i) {
    var names = [r.title || r.name, r.original_title || r.original_name].filter(Boolean);
    var sim = { overlap: 0, jaccard: 0 };
    names.forEach(function (n) { var s = similarity(guess, n); if (s.jaccard > sim.jaccard || s.overlap > sim.overlap) sim = { overlap: Math.max(sim.overlap, s.overlap), jaccard: Math.max(sim.jaccard, s.jaccard) }; });
    var ry = Number(String(r.release_date || r.first_air_date || '').slice(0, 4)) || null;
    var yearOk = year && ry && Math.abs(ry - year) <= 1;
    if (sim.overlap < 0.75) {
      // Nama di file bisa berupa judul alternatif (romaji, terjemahan Indonesia) yang tidak ada di title/original_title hasil pencarian,
      // padahal TMDB menemukannya lewat judul alternatif. Hasil teratas dengan tahun yang persis sama dipercaya.
      if (!(i === 0 && year && ry === year && tokens_(guess).length >= 2)) return;
      sim = { overlap: 0, jaccard: 0.3 };
    }
    if (!(sim.jaccard >= 0.4 || i === 0 || yearOk)) return;
    var score = sim.jaccard + (yearOk ? 0.5 : 0) - 0.01 * i;
    if (score > bestScore) { bestScore = score; best = r; }
  });
  if (!best) return null;
  return tmdbHit_(best, kind);
}
function tmdbHit_(r, kind) {
  var ry = Number(String(r.release_date || r.first_air_date || '').slice(0, 4)) || '';
  return {
    src: 'tmdb', ext_id: (kind === 'movie' ? 'movie:' : 'tv:') + r.id,
    name: r.title || r.name, year: ry,
    poster: r.poster_path ? TMDB_IMG + 'w342' + r.poster_path : '',
    backdrop: r.backdrop_path ? TMDB_IMG + 'w780' + r.backdrop_path : '',
    overview: cut_(r.overview, 300),
    lang: r.original_language || '' // bahasa asli dari hasil pencarian TMDB (tanpa permintaan tambahan): ko, zh, ja, en, …
  };
}
function anilistHit_(m) {
  var t = m.title || {};
  return {
    src: 'anilist', ext_id: 'anilist:' + m.id,
    name: t.english || t.romaji || t.native || ('AniList ' + m.id),
    year: m.seasonYear || (m.startDate && m.startDate.year) || '',
    poster: (m.coverImage && (m.coverImage.extraLarge || m.coverImage.large)) || '',
    backdrop: m.bannerImage || '',
    overview: cut_(m.description, 300),
    lang: ({ JP: 'ja', CN: 'zh', KR: 'ko', TW: 'zh' })[m.countryOfOrigin] || '',
    alt: [t.english, t.romaji, t.native].filter(Boolean) // dipakai mencari padanan TMDB; tidak disimpan di sheet
  };
}
var ANILIST_FIELDS = 'id title{romaji english native} format countryOfOrigin seasonYear startDate{year} coverImage{extraLarge large} bannerImage description(asHtml:false)';

// Satu panggilan AniList. Mengembalikan {status, data}. 429 → status 429.
function anilistCall_(query, variables) {
  if (fetchRoom_() < 1) return { status: 0, data: null };
  bumpFetch_(1);
  var res = UrlFetchApp.fetch('https://graphql.anilist.co', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    payload: JSON.stringify({ query: query, variables: variables })
  });
  var code = res.getResponseCode();
  if (code !== 200) return { status: code, data: null };
  try { return { status: 200, data: JSON.parse(res.getContentText()).data }; } catch (e) { return { status: 500, data: null }; }
}
function anilistSearch_(guess, year) {
  var q = 'query($s:String){Page(perPage:6){media(search:$s,type:ANIME,sort:SEARCH_MATCH){' + ANILIST_FIELDS + '}}}';
  var r = anilistCall_(q, { s: guess });
  if (r.status !== 200) return { status: r.status };
  var list = (r.data && r.data.Page && r.data.Page.media) || [];
  var best = null, bestScore = -1;
  list.forEach(function (m, i) {
    var t = m.title || {};
    var sim = { overlap: 0, jaccard: 0 };
    [t.english, t.romaji, t.native].filter(Boolean).forEach(function (n) {
      var s = similarity(guess, n);
      sim = { overlap: Math.max(sim.overlap, s.overlap), jaccard: Math.max(sim.jaccard, s.jaccard) };
    });
    var my = m.seasonYear || (m.startDate && m.startDate.year) || null;
    var yearOk = year && my && Math.abs(my - year) <= 1;
    if (sim.overlap < 0.75) return;
    if (!(sim.jaccard >= 0.4 || i === 0 || yearOk)) return;
    var score = sim.jaccard + (yearOk ? 0.5 : 0) - 0.01 * i;
    if (score > bestScore) { bestScore = score; best = m; }
  });
  return { status: 200, hit: best ? anilistHit_(best) : null };
}
// Padanan TMDB untuk judul yang cocok di AniList. Nuvio hanya bisa memasukkan item ke Trakt jika ID-nya tt…/tmdb:…,
// jadi anime yang hanya punya ID AniList perlu ID TMDB. Judul dari AniList (English, romaji, native) jauh lebih bersih
// daripada tebakan dari nama folder. Film: tahun harus cocok (±1). Serial: tahun tidak dipakai karena AniList mencatat per musim,
// sedangkan TMDB per serial. Hasil: {status, id}; id kosong = tidak ketemu. status 0/429 = coba lagi nanti.
function tmdbForAnime_(kind, alts, year) {
  var isMovie = kind === 'movie';
  var seen = {}, titles = [];
  (alts || []).forEach(function (t) { var k = normTitle(t); if (t && k && !seen[k]) { seen[k] = 1; titles.push(t); } });
  for (var i = 0; i < titles.length && i < 3; i++) {
    if (fetchRoom_() < 1) return { status: 0, id: '' };
    bumpFetch_(1);
    var rr = tmdbGet_(isMovie ? '/search/movie' : '/search/tv', { query: titles[i] });
    var code = rr.getResponseCode();
    if (code === 429) return { status: 429, id: '' };
    if (code !== 200) return { status: code, id: '' };
    var hit = tmdbPick_(JSON.parse(rr.getContentText()).results, titles[i], year, isMovie ? 'movie' : 'tv');
    if (!hit) continue;
    var hy = Number(hit.year) || null;
    if (isMovie && year && hy && Math.abs(hy - year) > 1) continue;
    return { status: 200, id: hit.ext_id.split(':')[1] };
  }
  return { status: 200, id: '' };
}
function anilistById_(id) {
  var r = anilistCall_('query($i:Int){Media(id:$i,type:ANIME){' + ANILIST_FIELDS + '}}', { i: Number(id) });
  if (r.status !== 200) return { status: r.status };
  return { status: 200, hit: r.data && r.data.Media ? anilistHit_(r.data.Media) : null };
}

// Override: "tmdb:tv:1396" | "tmdb:movie:27205" | "anilist:21" | "none"
function parseOverride_(s) {
  s = String(s || '').trim().toLowerCase();
  var m;
  if (s === 'none') return { type: 'none' };
  if ((m = s.match(/^tmdb:(tv|movie):(\d+)$/))) return { type: 'tmdb', kind: m[1], id: m[2] };
  if ((m = s.match(/^anilist:(\d+)$/))) return { type: 'anilist', id: m[1] };
  return null;
}

var TMDB_MISS_YEAR = 'tmdb-miss-year';
var TMDB_MISS_ALL = 'tmdb-miss';
function stageLookup_(st, ctx) {
  var sh = sheet_('Titles', TITLE_COLS);
  sh.getRange(1, 1, 1, TITLE_COLS.length).setValues([TITLE_COLS]); // sheet lama: tambah header tmdb_id
  var rows = readAll_(sh, TITLE_COLS.length);
  var animeKeys = {};
  readAll_(sheet_('AnimeKeys', ['key'], true), 1).forEach(function (r) { animeKeys[r[0]] = 1; });
  var dirty = false, dirtyRows = {};
  var stopReason = '';
  var nowIso = new Date().toISOString();
  var pending = [];
  rows.forEach(function (r, i) { if (r[T.status] === 'pending') pending.push(i); });

  function apply(i, hit, ov) { // ov 'none' → status 'local': sengaja tanpa metadata, beda dari 'unmatched' (belum ketemu)
    var r = rows[i];
    // tmdb_id (padanan TMDB untuk anime AniList) hanya dipertahankan jika judulnya tetap sama AniList-nya
    if (!(hit && hit.src === 'anilist' && r[T.ext_id] === hit.ext_id)) r[T.tmdb_id] = '';
    if (hit) {
      r[T.src] = hit.src; r[T.ext_id] = hit.ext_id; r[T.name] = hit.name; r[T.year] = hit.year;
      r[T.poster] = hit.poster; r[T.backdrop] = hit.backdrop; r[T.overview] = hit.overview; r[T.status] = 'ok'; r[T.lang] = hit.lang || '';
    } else {
      r[T.src] = 'local'; r[T.ext_id] = ''; r[T.name] = ''; r[T.year] = ''; r[T.poster] = ''; r[T.backdrop] = ''; r[T.overview] = ''; r[T.lang] = '';
      r[T.status] = (ov && ov.type === 'none') ? 'local' : 'unmatched';
    }
    r[T.applied_override] = r[T.override]; r[T.checked_at] = nowIso;
    mark(i);
  }
  function mark(i) { dirty = true; dirtyRows[i] = 1; }
  // Cari padanan TMDB untuk baris AniList. 429/kuota → biarkan kosong (diulang nanti); error lain → 'none' supaya tidak menahan publish.
  function fillTmdbId(i, alts, year) {
    var tr = tmdbForAnime_(rows[i][T.kind], alts, Number(year) || null);
    if (tr.status === 429) { stopReason = 'TMDB 429'; return; }
    if (tr.status === 0) { stopReason = 'kuota'; return; }
    rows[i][T.tmdb_id] = tr.id || 'none'; mark(i);
  }
  // Tulis hanya baris yang berubah (dikelompokkan per blok berurutan). Dulu seluruh sheet (±16 ribu baris)
  // dihapus lalu ditulis ulang setiap 10 judul, dan itu menghabiskan jatah waktu trigger harian.
  function save() {
    if (!dirty) return;
    var idx = Object.keys(dirtyRows).map(Number).sort(function (a, b) { return a - b; });
    if (idx.length > 400) {
      sh.getRange(2, 1, rows.length, TITLE_COLS.length).setValues(rows);
    } else {
      for (var s0 = 0; s0 < idx.length;) {
        var e0 = s0;
        while (e0 + 1 < idx.length && idx[e0 + 1] === idx[e0] + 1) e0++;
        sh.getRange(idx[s0] + 2, 1, e0 - s0 + 1, TITLE_COLS.length).setValues(rows.slice(idx[s0], idx[e0] + 1));
        s0 = e0 + 1;
      }
    }
    dirty = false; dirtyRows = {};
  }

  // (a) override manual lebih dulu
  var rest = [];
  for (var a = 0; a < pending.length; a++) {
    var i = pending[a], r = rows[i];
    var ovText = String(r[T.override] || '').trim();
    if (ovText === '' ) { rest.push(i); continue; }
    var ov = parseOverride_(ovText);
    if (!ov) { r[T.status] = 'unmatched'; r[T.applied_override] = ovText; r[T.overview] = 'Format override tidak dikenal: ' + ovText; mark(i); continue; }
    if (ov.type === 'none') { apply(i, null, ov); continue; }
    if (timeLeft_(ctx) < 15000 || fetchRoom_() < 1) { rest.push(i); continue; }
    if (ov.type === 'tmdb') {
      bumpFetch_(1);
      var rr = tmdbGet_('/' + ov.kind + '/' + ov.id, {});
      if (rr.getResponseCode() === 200) apply(i, tmdbHit_(JSON.parse(rr.getContentText()), ov.kind === 'movie' ? 'movie' : 'tv'), ov);
      else { r[T.status] = 'unmatched'; r[T.applied_override] = ovText; r[T.overview] = 'Override gagal (HTTP ' + rr.getResponseCode() + ')'; mark(i); }
    } else {
      var ar = anilistById_(ov.id);
      if (ar.status === 429) { stopReason = 'AniList 429'; rest.push(i); break; }
      if (ar.status === 200 && ar.hit) apply(i, ar.hit, ov);
      else { r[T.status] = 'unmatched'; r[T.applied_override] = ovText; r[T.overview] = 'Override AniList gagal (' + ar.status + ')'; mark(i); }
      Utilities.sleep(Number(cfg('ANILIST_SLEEP_MS', 2400)));
    }
  }
  save();

  // (b) pencarian otomatis
  // Penanda di kolom checked_at untuk judul yang masih 'pending' supaya TMDB tidak dicari ulang tiap eksekusi:
  //   TMDB_MISS_YEAR = pencarian dengan tahun sudah gagal (tinggal tanpa tahun)
  //   TMDB_MISS_ALL  = semua pencarian TMDB gagal (tinggal AniList)
  // Urutan AniList: judul bertanda anime dulu (animeQueue), baru judul yang gagal di TMDB (aniLater, hanya mode 'all').
  var tmdbQueue = [], animeQueue = [], aniLater = [], fallbackTmdb = [], needNoYearPre = [];
  // ANILIST_FALLBACK: 'anime' (bawaan) = judul yang gagal di TMDB hanya dicari ke AniList jika bertanda anime;
  // judul lain langsung 'unmatched' (AniList hanya berisi anime/manga). 'all' = semua dicoba ke AniList.
  var aniAll = String(cfg('ANILIST_FALLBACK', 'anime')).toLowerCase().trim() === 'all';
  rest.forEach(function (i) {
    var r = rows[i], mark = String(r[T.checked_at] || '');
    if (animeKeys[r[T.key]]) animeQueue.push(i);
    else if (mark === TMDB_MISS_ALL) { if (aniAll) aniLater.push(i); else apply(i, null); }
    else if (mark === TMDB_MISS_YEAR) needNoYearPre.push(i);
    else tmdbQueue.push(i);
  });

  // TMDB dalam batch (paralel)
  var BATCH = 20, p = 0;
  var tmdbMiss = [];
  while (p < tmdbQueue.length && !stopReason) {
    if (timeLeft_(ctx) < 20000) { stopReason = 'waktu'; break; }
    var room = fetchRoom_();
    if (room < 1) { stopReason = 'kuota'; break; }
    var size = Math.min(BATCH, room);
    var chunk = tmdbQueue.slice(p, p + size); p += size;
    var reqs = chunk.map(function (i) {
      var r = rows[i], isMovie = r[T.kind] === 'movie';
      var params = { query: r[T.guess_title] };
      if (r[T.guess_year]) params[isMovie ? 'year' : 'first_air_date_year'] = r[T.guess_year];
      return tmdbReq_(isMovie ? '/search/movie' : '/search/tv', params);
    });
    bumpFetch_(reqs.length);
    var resps = UrlFetchApp.fetchAll(reqs);
    for (var k = 0; k < chunk.length; k++) {
      var code = resps[k].getResponseCode();
      if (code === 429) { stopReason = 'TMDB 429'; continue; }
      if (code !== 200) { st.errors = (st.errors || 0) + 1; continue; }
      var ri = chunk[k], rw = rows[ri];
      var kind = rw[T.kind] === 'movie' ? 'movie' : 'tv';
      var hit = tmdbPick_(JSON.parse(resps[k].getContentText()).results, rw[T.guess_title], Number(rw[T.guess_year]) || null, kind);
      if (hit) apply(ri, hit);
      else {
        tmdbMiss.push(ri);
        rw[T.checked_at] = rw[T.guess_year] ? TMDB_MISS_YEAR : TMDB_MISS_ALL; mark(ri);
      }
    }
    save();
  }
  // tanpa tahun jika sebelumnya miss dengan tahun; sisanya → AniList sebagai cadangan
  var needNoYear = needNoYearPre.concat(tmdbMiss.filter(function (i) { return rows[i][T.guess_year]; }));
  var noYearDone = {};
  p = 0;
  while (p < needNoYear.length && !stopReason) {
    if (timeLeft_(ctx) < 20000) { stopReason = 'waktu'; break; }
    var room2 = fetchRoom_();
    if (room2 < 1) { stopReason = 'kuota'; break; }
    var size2 = Math.min(BATCH, room2);
    var chunk2 = needNoYear.slice(p, p + size2); p += size2;
    var reqs2 = chunk2.map(function (i) {
      var r = rows[i];
      return tmdbReq_(r[T.kind] === 'movie' ? '/search/movie' : '/search/tv', { query: r[T.guess_title] });
    });
    bumpFetch_(reqs2.length);
    var resps2 = UrlFetchApp.fetchAll(reqs2);
    for (var k2 = 0; k2 < chunk2.length; k2++) {
      var c2 = resps2[k2].getResponseCode();
      if (c2 === 429) { stopReason = 'TMDB 429'; continue; }
      if (c2 !== 200) continue;
      var ri2 = chunk2[k2], rw2 = rows[ri2];
      var h2 = tmdbPick_(JSON.parse(resps2[k2].getContentText()).results, rw2[T.guess_title], null, rw2[T.kind] === 'movie' ? 'movie' : 'tv');
      noYearDone[ri2] = true;
      if (h2) apply(ri2, h2);
      else { rw2[T.checked_at] = TMDB_MISS_ALL; mark(ri2); }
    }
    save();
  }
  // yang masih belum cocok di TMDB → coba AniList (kecuali kita berhenti karena kuota/waktu)
  tmdbMiss.concat(needNoYearPre).forEach(function (i) {
    if (rows[i][T.status] === 'pending' && String(rows[i][T.checked_at]) === TMDB_MISS_ALL) {
      if (aniAll) aniLater.push(i); else apply(i, null);
    }
  });
  animeQueue = animeQueue.concat(aniLater);

  var sleepMs = Number(cfg('ANILIST_SLEEP_MS', 2400));
  var anilistBlocked = false;
  for (var q = 0; q < animeQueue.length && !stopReason; q++) {
    var idx = animeQueue[q], row = rows[idx];
    if (row[T.status] !== 'pending') continue;
    if (timeLeft_(ctx) < 15000) { stopReason = 'waktu'; break; }
    if (fetchRoom_() < 2) { stopReason = 'kuota'; break; }
    var res = anilistSearch_(row[T.guess_title], Number(row[T.guess_year]) || null);
    Utilities.sleep(sleepMs);
    if (res.status === 429) { stopReason = 'AniList 429 (tunggu 1 menit)'; anilistBlocked = true; break; }
    if (res.status !== 200) { st.errors = (st.errors || 0) + 1; continue; }
    if (res.hit) { apply(idx, res.hit); fillTmdbId(idx, [res.hit.name].concat(res.hit.alt || []), res.hit.year); }
    else if (animeKeys[row[T.key]]) {
      // petunjuk anime tapi AniList tidak menemukan → coba TMDB satu per satu
      if (fetchRoom_() < 1) { stopReason = 'kuota'; break; }
      var isMovie = row[T.kind] === 'movie';
      var params = { query: row[T.guess_title] };
      if (row[T.guess_year]) params[isMovie ? 'year' : 'first_air_date_year'] = row[T.guess_year];
      bumpFetch_(1);
      var tr = tmdbGet_(isMovie ? '/search/movie' : '/search/tv', params);
      var th = null;
      if (tr.getResponseCode() === 200) th = tmdbPick_(JSON.parse(tr.getContentText()).results, row[T.guess_title], Number(row[T.guess_year]) || null, isMovie ? 'movie' : 'tv');
      apply(idx, th);
    } else {
      apply(idx, null);
    }
    if ((q % 10) === 9) save();
  }
  save();

  // (c) anime AniList yang belum punya padanan TMDB (hasil scan lama, atau yang tertunda karena kuota/429)
  var needTmdb = [];
  rows.forEach(function (r, i) { if (r[T.status] === 'ok' && r[T.src] === 'anilist' && String(r[T.tmdb_id] || '') === '') needTmdb.push(i); });
  for (var n = 0; n < needTmdb.length && !stopReason; n++) {
    if (timeLeft_(ctx) < 15000) { stopReason = 'waktu'; break; }
    if (fetchRoom_() < 3) { stopReason = 'kuota'; break; }
    var ri = needTmdb[n];
    fillTmdbId(ri, [rows[ri][T.name], rows[ri][T.guess_title]], rows[ri][T.year]);
    if ((n % 10) === 9) save();
  }
  save();

  // jika TMDB sudah miss total (tanpa AniList sempat dicoba karena berhenti), biarkan 'pending' agar dilanjutkan
  var waitTmdbId = rows.filter(function (r) { return r[T.status] === 'ok' && r[T.src] === 'anilist' && String(r[T.tmdb_id] || '') === ''; }).length;
  var left = rows.filter(function (r) { return r[T.status] === 'pending'; }).length + waitTmdbId;
  var waitAni = rows.filter(function (r) { return r[T.status] === 'pending' && ((aniAll && String(r[T.checked_at]) === TMDB_MISS_ALL) || animeKeys[r[T.key]]); }).length;
  st.pending = left; st.pendingAniList = waitAni; st.lastStop = stopReason;
  var skip = skipPublish_();
  if (left === 0) { st.stage = skip ? 'idle' : 'publish'; st.waitPublish = false; if (skip) st.finishedAt = new Date().toISOString(); }
  setState_(st);
  if (left === 0 && skip) {
    var unm = rows.filter(function (r) { return r[T.status] === 'unmatched'; }).length;
    notify_('Scan selesai', 'Scan selesai (SKIP_PUBLISH aktif).\nJudul: ' + rows.length + '\nBelum cocok: ' + unm + '\nHasil ada di sheet Titles dan Files, belum dikirim ke Cloudflare.');
  }
  writeStatus_(left === 0 ? (skip ? 'SELESAI (SKIP_PUBLISH aktif): hasil ada di sheet Titles dan Files, belum dikirim ke Cloudflare.' : 'Pencocokan selesai. Mengirim ke Cloudflare…') : 'Pencocokan berjalan: sisa ' + left + ' judul (' + (left - waitAni - waitTmdbId) + ' antre TMDB, ' + waitAni + ' antre AniList' + (waitTmdbId ? ', ' + waitTmdbId + ' antre padanan TMDB anime' : '') + ')' + (stopReason ? ' (jeda: ' + stopReason + ')' : '') + '.');
  if (anilistBlocked) Utilities.sleep(Math.min(60000, Math.max(0, timeLeft_(ctx) - 5000)));
}

// Menu: terapkan override yang baru diketik
function applyOverrides() {
  cfgReset_();
  var st = getState_();
  if (st.stage && st.stage !== 'idle' && st.stage !== 'publish') { alert_('Scan sedang berjalan (tahap: ' + st.stage + '). Coba lagi nanti.'); return; }
  var sh = sheet_('Titles', TITLE_COLS);
  var rows = readAll_(sh, TITLE_COLS.length);
  var n = 0;
  rows.forEach(function (r) {
    if (String(r[T.override] || '') !== String(r[T.applied_override] || '')) { r[T.status] = 'pending'; r[T.checked_at] = ''; n++; }
  });
  if (!n) { alert_('Tidak ada override baru di kolom "override".'); return; }
  writeAll_(sh, TITLE_COLS.length, rows);
  st.stage = 'lookup'; st.errors = 0;
  setState_(st);
  ensureContinuation_();
  alert_(n + ' override akan diproses. Hasilnya otomatis dikirim ke Cloudflare dalam beberapa menit.');
  continueScan();
}

// ---------------------------------------------------------------------
// 7. Tahap PUBLISH — susun bucket/katalog lalu kirim ke KV
// ---------------------------------------------------------------------
// ID judul yang dikirim ke Nuvio. Judul yang cocok di TMDB memakai 'tmdb:<angka>' karena itu salah satu format
// yang dikenali Nuvio untuk Trakt (tt…, tmdb:, trakt:, atau angka). Film dan serial TMDB bisa memakai angka yang sama,
// jadi penyimpanan di KV dibedakan per jenis lewat storeKey_().
function idOf_(t) {
  var src = t[T.src], ext = String(t[T.ext_id] || '');
  if (t[T.status] === 'ok' && ext) {
    if (src === 'tmdb') { var m = ext.match(/^(tv|movie):(\d+)$/); if (m) return 'tmdb:' + m[2]; }
    // anime AniList yang punya padanan TMDB (kolom tmdb_id, angka) memakai ID TMDB supaya bisa masuk Trakt lewat Nuvio
    if (src === 'anilist' && /^\d+$/.test(String(t[T.tmdb_id] || ''))) return 'tmdb:' + t[T.tmdb_id];
    if (src === 'anilist') { var a = ext.match(/^anilist:(\d+)$/); if (a) return 'gd_anilist_' + a[1]; }
  }
  return 'gd_local_' + md5hex_(String(t[T.key])).slice(0, 10);
}
// Kunci penyimpanan satu judul di KV: jenis + ID. HARUS identik dengan storeKey di worker.js.
function storeKey_(type, id) { return (type === 'movie' ? 'movie' : 'series') + '|' + id; }
function cleanText_(s) { return String(s === undefined || s === null ? '' : s).replace(/[\t\r\n]+/g, ' ').trim(); }

// Katalog di Nuvio ↔ kunci KV (cat:<list>:<halaman>, names:<list>). Harus sama dengan CATALOGS di worker.js.
var CATALOG_LISTS = [
  { list: 'movie', type: 'movie', anime: false },
  { list: 'series', type: 'series', anime: false, rest: true },
  { list: 'kdrama', type: 'series', anime: false, langs: ['ko'] },
  { list: 'cdrama', type: 'series', anime: false, langs: ['zh', 'cn'] },
  { list: 'anime', type: 'series', anime: true, rest: true },
  { list: 'donghua', type: 'series', anime: true, langs: ['zh', 'cn'] },
  { list: 'animemovie', type: 'movie', anime: true }
];
function isLangList_(lang, anime) {
  return CATALOG_LISTS.some(function (cl) { return cl.langs && cl.anime === anime && cl.langs.indexOf(lang) >= 0; });
}
function buildEntries_() {
  var titles = readAll_(sheet_('Titles', TITLE_COLS), TITLE_COLS.length);
  var files = readAll_(sheet_('Files', FILE_COLS), FILE_COLS.length);
  var idByKey = {}, items = {};
  // anime = cocok ke AniList, atau ditandai anime saat pengelompokan (ANIME_PATTERN / tag fansub)
  var animeKeys = {};
  readAll_(sheet_('AnimeKeys', ['key'], true), 1).forEach(function (r) { animeKeys[r[0]] = 1; });
  titles.forEach(function (t) {
    var type = t[T.kind] === 'movie' ? 'movie' : 'series';
    var pubId = idOf_(t);
    var id = storeKey_(type, pubId); idByKey[t[T.key]] = id; // di bawah, 'id' = kunci penyimpanan; ID publik ada di it.id
    var it = items[id];
    var anime = (t[T.status] === 'ok' && t[T.src] === 'anilist') || !!animeKeys[t[T.key]];
    if (it && anime) it.anime = true;
    if (!it) {
      var ok = t[T.status] === 'ok';
      var y = ok ? t[T.year] : t[T.guess_year];
      it = items[id] = {
        id: pubId, type: type, name: ok && t[T.name] ? String(t[T.name]) : String(t[T.guess_title]),
        year: y ? Number(y) : null, poster: ok ? String(t[T.poster] || '') : '', bg: ok ? String(t[T.backdrop] || '') : '',
        overview: ok ? String(t[T.overview] || '') : '', added: '', f: [], anime: anime, lang: ok ? String(t[T.lang] || '') : ''
      };
    }
  });
  files.forEach(function (f) {
    var id = idByKey[f[5]]; if (!id) return;
    var it = items[id];
    var added = String(f[4]);
    if (added > it.added) it.added = added;
    var season = f[6] === '' ? null : Number(f[6]), ep = f[7] === '' ? null : Number(f[7]);
    var fr = [String(f[0]), String(f[1]), String(f[2]), Number(f[3]) || 0, season, ep];
    if (f[8] !== '' && f[8] !== undefined && f[8] !== null) fr.push(Number(f[8])); // akhir rentang: file berisi beberapa episode
    it.f.push(fr);
  });
  var ids = Object.keys(items).filter(function (id) { return items[id].f.length; }).sort();
  var entries = {};
  var buckets = {};
  ids.forEach(function (id) {
    var it = items[id];
    it.f.sort(function (a, b) { return ((a[4] || 0) - (b[4] || 0)) || ((a[5] || 0) - (b[5] || 0)) || (a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : 0); });
    var bk = bucketKey(id);
    (buckets[bk] || (buckets[bk] = {}))[id] = { t: it.type, n: it.name, y: it.year, p: it.poster, b: it.bg, o: it.overview, f: it.f };
  });
  Object.keys(buckets).forEach(function (k) { entries[k] = JSON.stringify(buckets[k]); });

  // Daftar katalog (lihat CATALOG_LISTS): film & serial non-anime, lalu serial anime dan film anime.
  CATALOG_LISTS.forEach(function (cl) {
    var type = cl.type, listName = cl.list;
    // Serial dipecah per bahasa asli (kolom lang): non-anime → Korea/Tiongkok, anime → Donghua (Tiongkok); sisanya (termasuk yang belum cocok) tetap di 'series'/'anime'.
    var list = ids.map(function (id) { return items[id]; }).filter(function (it) {
      if (it.type !== type || !!it.anime !== cl.anime) return false;
      if (cl.langs) return cl.langs.indexOf(it.lang) >= 0;
      if (cl.rest) return !isLangList_(it.lang, cl.anime);
      return true;
    });
    list.sort(function (a, b) { return a.added < b.added ? 1 : a.added > b.added ? -1 : (a.name < b.name ? -1 : a.name > b.name ? 1 : 0); });
    for (var pg = 0; pg * PAGE_SIZE < list.length; pg++) {
      var metas = list.slice(pg * PAGE_SIZE, (pg + 1) * PAGE_SIZE).map(function (it) {
        var m = { id: it.id, type: type, name: it.name };
        if (it.poster) m.poster = it.poster;
        if (it.year) m.releaseInfo = String(it.year);
        return m;
      });
      entries['cat:' + listName + ':' + pg] = JSON.stringify(metas);
    }
    var lines = list.map(function (it) {
      return [cleanText_(it.name).toLowerCase(), it.id, cleanText_(it.name), it.year || '', it.poster].join('\t');
    });
    entries['names:' + listName] = lines.length ? lines.join('\n') : '-';
  });
  return { entries: entries, counts: { titles: ids.length, files: files.length, movies: ids.filter(function (i) { return items[i].type === 'movie'; }).length, series: ids.filter(function (i) { return items[i].type === 'series'; }).length, anime: ids.filter(function (i) { return items[i].anime; }).length, unmatched: titles.filter(function (t) { return t[T.status] === 'unmatched'; }).length } };
}

function kvBulk_(pairs) {
  var acc = cfg('CF_ACCOUNT_ID', ''), ns = cfg('CF_KV_NAMESPACE_ID', ''), tok = cfg('CF_API_TOKEN', '');
  var url = 'https://api.cloudflare.com/client/v4/accounts/' + acc + '/storage/kv/namespaces/' + ns + '/bulk';
  bumpFetch_(1);
  var res = UrlFetchApp.fetch(url, {
    method: 'put', contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + tok },
    payload: JSON.stringify(pairs.map(function (p) { return { key: p.key, value: p.value }; }))
  });
  var code = res.getResponseCode();
  if (code !== 200) throw new Error('Cloudflare KV gagal (HTTP ' + code + '): ' + String(res.getContentText()).slice(0, 200));
  bump_('KVW_DAY', pairs.length);
}

function stagePublish_(st, ctx) {
  if (timeLeft_(ctx) < HEAVY_MIN_LEFT_MS) return;
  var room = kvRoom_();
  if (room < 1) { writeStatus_('Menunggu: jatah tulis KV harian (' + kvLimit_() + ') habis. Lanjut otomatis besok (reset 00:00 UTC).'); return; }
  var built = buildEntries_();
  var entries = built.entries;
  var stSheet = sheet_('State', ['key', 'md5'], true);
  var prev = {};
  readAll_(stSheet, 2).forEach(function (r) { prev[r[0]] = r[1]; });
  var hashes = {};
  var todo = [];
  Object.keys(entries).sort().forEach(function (k) {
    var h = md5hex_(entries[k]); hashes[k] = h;
    if (prev[k] !== h) todo.push({ key: k, value: entries[k], hash: h });
  });
  // kunci lama yang sudah tidak ada → kosongkan
  Object.keys(prev).forEach(function (k) {
    if (hashes[k] !== undefined) return;
    var empty = k.indexOf('b:') === 0 ? '{}' : k.indexOf('cat:') === 0 ? '[]' : '-';
    todo.push({ key: k, value: empty, hash: null, stale: true });
  });
  var totalTodo = todo.length;
  var pushed = 0;
  var newState = {};
  Object.keys(prev).forEach(function (k) { newState[k] = prev[k]; });
  var chunk = [], bytes = 0;
  function flush() {
    if (!chunk.length) return;
    kvBulk_(chunk);
    chunk.forEach(function (p) { if (p.stale) delete newState[p.key]; else newState[p.key] = p.hash; });
    pushed += chunk.length;
    chunk = []; bytes = 0;
  }
  try {
    for (var i = 0; i < todo.length; i++) {
      if (pushed + chunk.length >= room) break;
      if (timeLeft_(ctx) < 25000) break;
      chunk.push(todo[i]); bytes += todo[i].value.length;
      if (chunk.length >= 100 || bytes > 3 * 1024 * 1024) flush();
    }
    flush();
  } finally {
    var rows = Object.keys(newState).sort().map(function (k) { return [k, newState[k]]; });
    writeAll_(stSheet, 2, rows);
  }
  var remaining = totalTodo - pushed;
  if (remaining > 0) {
    st.pendingKv = remaining; setState_(st);
    writeStatus_('Mengirim ke Cloudflare: ' + pushed + ' terkirim sesi ini, sisa ' + remaining + ' (lanjut otomatis).');
    return;
  }
  // semua terkirim → tulis status akhir (1 write)
  var status = { updated: new Date().toISOString(), titles: built.counts.titles, files: built.counts.files, movies: built.counts.movies, series: built.counts.series, unmatched: built.counts.unmatched };
  if (kvRoom_() >= 1) { kvBulk_([{ key: 'status', value: JSON.stringify(status) }]); }
  st.stage = 'idle'; st.finishedAt = status.updated; st.pendingKv = 0;
  setState_(st);
  notify_('Scan selesai', 'Scan selesai dan terkirim ke Cloudflare.\nJudul: ' + status.titles + ' (' + status.movies + ' film, ' + status.series + ' serial)\nBelum cocok: ' + status.unmatched + '\nKunci terkirim sesi terakhir: ' + pushed);
  writeStatus_('SELESAI. ' + status.titles + ' judul (' + status.movies + ' film, ' + status.series + ' serial), ' + status.unmatched + ' belum cocok. Terkirim ' + pushed + ' kunci ke Cloudflare.');
}

// ---------------------------------------------------------------------
// 8. Status, cek pengaturan
// ---------------------------------------------------------------------
function writeStatus_(msg) {
  try {
    var sh = sheet_('Status', null);
    var st = getState_();
    var rows = [
      ['Pesan', msg],
      ['Tahap', st.stage || 'idle'],
      ['Diperbarui', new Date().toISOString()],
      ['Judul / file', (st.titles || 0) + ' / ' + (st.files || 0)],
      ['Belum dicocokkan', st.pending === undefined ? '-' : st.pending],
      ['File dilewati (lihat sheet Skipped)', st.skipped || 0],
      ['Google: UrlFetch 24 jam terakhir', fetchUsed_() + ' / ' + fetchLimit_() + (Date.now() < fetchPausedUntil_() ? ' (jeda sampai ' + new Date(fetchPausedUntil_()).toISOString() + ')' : '')],
      ['Cloudflare: tulis KV hari ini', counter_('KVW_DAY') + ' / ' + kvLimit_()],
      ['Google: waktu trigger hari ini (menit)', Math.round(counter_('RUN_DAY') / 60000) + ' / ' + Math.round(runtimeLimit_() / 60000)],
      ['Error terakhir', errorText_(st)]
    ];
    ensureRows_(sh, rows.length + 1);
    sh.getRange(1, 1, rows.length, 2).setValues(rows);
  } catch (e) { console.log('status: ' + e); }
}
function showStatus() {
  cfgReset_();
  var st = getState_();
  writeStatus_(st.stage === 'idle' ? 'Tidak ada scan berjalan.' : 'Scan berjalan.');
  var sh = sheet_('Status', null);
  var rows = sh.getRange(1, 1, 10, 2).getValues();
  alert_(rows.map(function (r) { return r[0] + ': ' + r[1]; }).join('\n'));
}

function checkSetup() {
  ensureConfig_();
  var out = ['INFO   Pengaturan dibaca dari sheet Config (cadangan: Script Properties)'];
  var needed = ['TMDB_KEY', 'DRIVES'].concat(skipPublish_() ? [] : ['CF_ACCOUNT_ID', 'CF_KV_NAMESPACE_ID', 'CF_API_TOKEN']);
  needed.forEach(function (k) { out.push((cfg(k, '') ? 'OK     ' : 'KOSONG ') + k); });
  if (cfg('NOTIFY_EMAIL', '')) out.push('INFO   email notifikasi ke ' + cfg('NOTIFY_EMAIL', ''));
  if (skipPublish_()) out.push('INFO   SKIP_PUBLISH aktif: Cloudflare tidak dipakai/diperiksa');
  parseDrives(cfg('DRIVES', '')).forEach(function (d) {
    try {
      Drive.Files.list({ corpora: 'drive', driveId: d.id, includeItemsFromAllDrives: true, supportsAllDrives: true, pageSize: 1, fields: 'files(id)' });
      out.push('OK     drive "' + d.name + '" bisa dibaca');
    } catch (e) { out.push('GAGAL  drive "' + d.name + '": ' + String(e.message || e).slice(0, 120)); }
  });
  try {
    var r = tmdbGet_('/configuration', {});
    out.push((r.getResponseCode() === 200 ? 'OK     ' : 'GAGAL  ') + 'TMDB (HTTP ' + r.getResponseCode() + ')');
  } catch (e) { out.push('GAGAL  TMDB: ' + e); }
  if (!skipPublish_()) {
    try { kvBulk_([{ key: 'ping', value: new Date().toISOString() }]); out.push('OK     Cloudflare KV bisa ditulis'); }
    catch (e) { out.push('GAGAL  ' + String(e.message || e).slice(0, 160)); }
  }
  alert_(out.join('\n'));
}
