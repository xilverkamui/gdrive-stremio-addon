// Memuat apps-script/Code.gs (gaya Apps Script: fungsi global, tanpa export) di dalam vm,
// dengan "layanan Google" palsu yang disuntikkan lewat parameter.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const code = readFileSync(new URL('../apps-script/Code.gs', import.meta.url), 'utf8');

export function loadScript(globals = {}) {
  const ctx = vm.createContext({ console, Math, Date, JSON, Object, Array, Number, String, RegExp, Error, ...globals });
  const names = ['parseName', 'detectNumberedEpisodes', 'fillMissingYears', 'similarity', 'normTitle', 'fnv1a', 'bucketKey', 'parseDrives', 'driveNames_', 'startScan_', 'continueScan',
    'applyOverrides', 'checkSetup', 'enableMonthly', 'stopAll', 'getState_', 'monthlyScan', 'buildEntries_', 'idOf_', 'storeKey_', 'tmdbForAnime_', 'menuStart', 'onOpen', 'menuPublish', 'menuRegroup', 'menuResumeLookup', 'menuRetryUnmatched', 'tmdbPick_', 'writeStatus_', 'ensureConfig_', 'cfg'];
  const exp = vm.runInContext(code + `\n;({${names.join(',')}, BUCKETS, PAGE_SIZE})`, ctx);
  return { ...exp, ctx };
}
export const { parseName, detectNumberedEpisodes, fillMissingYears, similarity, fnv1a, bucketKey } = loadScript();
