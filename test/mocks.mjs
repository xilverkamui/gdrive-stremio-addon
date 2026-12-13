// "Layanan Google" & internet palsu untuk menguji Code.gs tanpa akun asli.
import crypto from 'node:crypto';

export function makeSheetApp() {
  const sheets = {};
  function mkSheet(name) {
    const sh = { name, data: [], maxRows: 1000, hidden: false, frozen: 0 };
    sh.getMaxRows = () => sh.maxRows;
    sh.getMaxColumns = () => 26;
    sh.insertRowsAfter = (after, n) => { sh.maxRows += n; };
    sh.hideSheet = () => { sh.hidden = true; };
    sh.getName = () => sh.name;
    sh.setName = (n) => { delete sheets[sh.name]; sh.name = n; sheets[n] = sh; };
    sh.copyTo = (target) => { const c = mkSheet('Copy of ' + sh.name); sheets[c.name] = c; c.data = JSON.parse(JSON.stringify(sh.data)); return c; };
    sh.setFrozenRows = (n) => { sh.frozen = n; };
    sh.getLastRow = () => {
      for (let i = sh.data.length - 1; i >= 0; i--) if ((sh.data[i] || []).some((v) => v !== '' && v !== undefined)) return i + 1;
      return 0;
    };
    sh.getRange = (r, c, nr = 1, nc = 1) => ({
      getValues() {
        const out = [];
        for (let i = 0; i < nr; i++) { const row = []; for (let j = 0; j < nc; j++) row.push(((sh.data[r - 1 + i] || [])[c - 1 + j]) ?? ''); out.push(row); }
        return out;
      },
      setValues(vals) {
        sh.writtenCells = (sh.writtenCells || 0) + vals.length * (vals[0] ? vals[0].length : 0);
        if (r - 1 + vals.length > sh.maxRows) throw new Error(`Range beyond max rows (${r - 1 + vals.length} > ${sh.maxRows})`);
        vals.forEach((row, i) => { const d = (sh.data[r - 1 + i] ||= []); row.forEach((v, j) => { d[c - 1 + j] = v; }); });
      },
      clearContent() { sh.clears = (sh.clears || 0) + 1; for (let i = 0; i < nr; i++) { const d = sh.data[r - 1 + i]; if (d) for (let j = 0; j < nc; j++) d[c - 1 + j] = ''; } },
    });
    return sh;
  }
  const ss = {
    getUrl: () => 'https://docs.google.com/spreadsheets/d/TEST',
    getSheetByName: (n) => sheets[n] || null,
    insertSheet: (n) => (sheets[n] = mkSheet(n)),
    getSheets: () => Object.values(sheets),
    deleteSheet: (sh) => { delete sheets[sh.name]; },
  };
  const alerts = [];
  const confirm = { answer: 'YES', asked: [] };
  const Button = { YES: 'YES', NO: 'NO' };
  return {
    sheets, alerts, confirm,
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ss,
      getUi: () => ({
        Button, ButtonSet: { YES_NO: 'YES_NO' },
        // alert(pesan) → info; alert(judul, pesan, ButtonSet) → konfirmasi, jawabannya dari confirm.answer
        alert: (a, b, c) => { if (c) { confirm.asked.push(b); return confirm.answer; } alerts.push(a); return Button.YES; },
        createMenu: () => { const m = { addItem: () => m, addSeparator: () => m, addToUi: () => m }; return m; },
      }),
    },
  };
}

export function makeEnv({ files = {}, tmdb, anilist, kvFail = false } = {}) {
  const sheetApp = makeSheetApp();
  const propsStore = {};
  const triggers = [];
  const log = { driveList: 0, fetch: 0, kvWrites: 0, kvCalls: 0, anilist: 0, tmdb: 0 };
  const kv = {};
  const clock = { offsetDays: 0, offsetMs: 0 };
  // Jam tiruan: Date di dalam Code.gs ikut maju saat tes memajukan clock.
  const shift = () => clock.offsetDays * 86400000 + clock.offsetMs;
  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + shift()); }
    static now() { return RealDate.now() + shift(); }
  }
  // Kuota UrlFetch "asli" Google tiruan: lempar error seperti Google jika terlampaui.
  const googleQuota = { limit: Infinity, used: 0 };
  const mails = [];
  const mailState = { fail: false };
  const MailApp = { sendEmail: (to, subject, body) => { if (mailState.fail) throw new Error('mail down'); mails.push({ to, subject, body }); } };

  const PropertiesService = {
    getScriptProperties: () => ({
      getProperty: (k) => (k in propsStore ? propsStore[k] : null),
      setProperty: (k, v) => { propsStore[k] = String(v); },
    }),
  };
  const resp = (code, body) => ({ getResponseCode: () => code, getContentText: () => (typeof body === 'string' ? body : JSON.stringify(body)) });

  function quotaCheck() {
    if (googleQuota.used >= googleQuota.limit) throw new Error('Service invoked too many times for one day: urlfetch.');
    googleQuota.used++;
  }
  function route(url, opts = {}) {
    quotaCheck();
    log.fetch++;
    const u = new URL(url);
    if (u.host === 'api.themoviedb.org') {
      log.tmdb++;
      return tmdb(u.pathname.replace(/^\/3/, ''), Object.fromEntries(u.searchParams), opts);
    }
    if (u.host === 'graphql.anilist.co') {
      log.anilist++;
      const body = JSON.parse(opts.payload);
      return anilist(body.query, body.variables);
    }
    if (u.host === 'api.cloudflare.com') {
      log.kvCalls++;
      if (kvFail) return resp(500, 'boom');
      const pairs = JSON.parse(opts.payload);
      pairs.forEach((p) => { kv[p.key] = p.value; log.kvWrites++; });
      return resp(200, { success: true });
    }
    throw new Error('URL tak dikenal: ' + url);
  }
  const UrlFetchApp = {
    fetch: (url, opts) => route(url, opts),
    fetchAll: (reqs) => {
      if (googleQuota.used + reqs.length > googleQuota.limit) throw new Error('Service invoked too many times for one day: urlfetch.');
      return reqs.map((r) => route(r.url, r));
    },
  };

  const Drive = {
    Drives: { get: (id) => { log.drivesGet = (log.drivesGet || 0) + 1; return { name: 'Nama ' + id }; } },
    Files: {
      list(args) {
        log.driveList++;
        const list = files[args.driveId] || [];
        const start = Number(args.pageToken || 0);
        const size = Math.min(args.pageSize || 1000, 3); // halaman kecil agar pagination teruji
        const slice = list.slice(start, start + size);
        return { files: slice, nextPageToken: start + size < list.length ? String(start + size) : undefined };
      },
    },
  };
  const ScriptApp = {
    getProjectTriggers: () => triggers.filter((t) => !t.deleted),
    deleteTrigger: (t) => { t.deleted = true; },
    newTrigger: (fn) => {
      const t = { fn, deleted: false, getHandlerFunction: () => fn };
      const b = { timeBased: () => b, everyMinutes: () => b, onMonthDay: () => b, atHour: () => b, create: () => { triggers.push(t); return t; } };
      return b;
    },
  };
  const lockState = { busy: false };
  const LockService = { getScriptLock: () => ({ tryLock: () => !lockState.busy, releaseLock: () => {} }) };
  const Utilities = {
    formatDate: (d) => new RealDate(d.getTime()).toISOString().slice(0, 10),
    computeDigest: (_a, s) => [...crypto.createHash('md5').update(s, 'utf8').digest()].map((b) => (b > 127 ? b - 256 : b)),
    sleep: () => {},
    DigestAlgorithm: { MD5: 'MD5' },
    Charset: { UTF_8: 'UTF_8' },
  };
  return {
    globals: { ...sheetApp, MailApp, PropertiesService, UrlFetchApp, Drive, ScriptApp, LockService, Utilities, Date: FakeDate },
    sheetApp, propsStore, triggers, log, kv, clock, resp, mails, mailState, googleQuota, lockState,
    setProps(o) { Object.assign(propsStore, o); },
    activeTriggers: (fn) => triggers.filter((t) => !t.deleted && t.fn === fn).length,
  };
}
