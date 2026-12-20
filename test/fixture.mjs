import { loadScript } from './load.mjs';
import { makeEnv } from './mocks.mjs';

const V = 'video/x-matroska';
let n = 0;
export const F = (name, parent, extra = {}) => ({ id: 'f' + ++n, name, mimeType: V, size: '1000', modifiedTime: `2024-01-${String(10 + (n % 15)).padStart(2, '0')}T00:00:00Z`, parents: [parent], ...extra });
export const D = (id, name, parent) => ({ id, name, mimeType: 'application/vnd.google-apps.folder', parents: [parent] });

export function fakeDrives() {
  n = 0;
  return {
    DF: [
      D('fMov', 'Movies', 'DF'),
      F('Inception (2010) 1080p.mkv', 'fMov'),
      F('Parasite.2019.mkv', 'fMov'),
      F('Obscure Indie Film (2001).mkv', 'fMov'),
      { id: 'x1', name: 'Notes.txt', mimeType: 'text/plain', parents: ['fMov'] },
    ],
    DS: [
      D('fBB', 'Breaking Bad', 'DS'), D('fBB1', 'Season 1', 'fBB'),
      F('S01E01.mkv', 'fBB1'), F('S01E02.mkv', 'fBB1'),
      D('fAn', 'Anime', 'DS'), D('fFr', 'Frieren', 'fAn'),
      F('[SubsPlease] Sousou no Frieren - 05 (1080p).mkv', 'fFr'), F('[SubsPlease] Sousou no Frieren - 06 (1080p).mkv', 'fFr'),
      F('Weird Local Show S01E01.mkv', 'DS'),
      F('S01E01.mkv', 'DS'), // tak punya judul → Skipped
    ],
  };
}

export function mockTmdb(queries, extra) {
  const resp = (b) => ({ getResponseCode: () => 200, getContentText: () => JSON.stringify(b) });
  return (path, params) => {
    queries.push(path + ' ' + (params.query || ''));
    if (extra) { const r = extra(path, params, resp); if (r) return r; }
    if (path === '/search/movie') {
      if (params.query === 'Inception') return resp({ results: [{ id: 27205, title: 'Inception', release_date: '2010-07-16', poster_path: '/inc.jpg', backdrop_path: '/incb.jpg', overview: 'Dream heist.', original_language: 'en' }] });
      if (params.query === 'Parasite') return resp({ results: [{ id: 496243, title: 'Parasite', original_title: 'Gisaengchung', release_date: '2019-05-30', poster_path: '/par.jpg', overview: 'x' }] });
      return resp({ results: [] });
    }
    if (path === '/search/tv') {
      if (params.query === 'Breaking Bad') return resp({ results: [{ id: 1396, name: 'Breaking Bad', first_air_date: '2008-01-20', poster_path: '/bb.jpg', overview: 'Chemistry.' }] });
      return resp({ results: [] });
    }
    if (path === '/movie/999') return resp({ id: 999, title: 'Obscure Indie Film', release_date: '2001-05-05', poster_path: '/oif.jpg', overview: 'Found by override.' });
    if (path === '/configuration') return resp({});
    return { getResponseCode: () => 404, getContentText: () => '{}' };
  };
}
export function mockAnilist() {
  const resp = (b) => ({ getResponseCode: () => 200, getContentText: () => JSON.stringify({ data: b }) });
  const frieren = { id: 154587, title: { romaji: 'Sousou no Frieren', english: "Frieren: Beyond Journey's End", native: '葬送のフリーレン' }, format: 'TV', countryOfOrigin: 'JP', seasonYear: 2023, startDate: { year: 2023 }, coverImage: { extraLarge: 'https://img/frieren.jpg' }, bannerImage: 'https://img/frierenb.jpg', description: 'An <b>elf</b> mage.' };
  return (query, v) => {
    if (query.includes('Page(')) return resp({ Page: { media: v.s === 'Sousou no Frieren' ? [frieren] : [] } });
    return resp({ Media: v.i === 154587 ? frieren : null });
  };
}

export function setup(extraProps = {}, opts = {}) {
  const queries = [];
  const env = makeEnv({ files: fakeDrives(), tmdb: mockTmdb(queries, opts.tmdbExtra), anilist: opts.anilist || mockAnilist() });
  env.setProps({ TMDB_KEY: 'k', DRIVES: 'Film=DF, Serial=DS', CF_ACCOUNT_ID: 'acc', CF_KV_NAMESPACE_ID: 'ns', CF_API_TOKEN: 'tok', ...extraProps });
  const s = loadScript(env.globals);
  return { env, s, queries };
}
export function runToIdle(s, env, max = 60) {
  for (let i = 0; i < max; i++) {
    s.continueScan();
    if (s.getState_().stage === 'idle') return i + 1;
  }
  throw new Error('tidak selesai: ' + JSON.stringify(s.getState_()));
}
export const titlesRows = (env) => env.sheetApp.sheets.Titles.data.slice(1).filter((r) => r && r[0]);
export const col = { key: 0, kind: 1, guess: 2, src: 4, ext: 5, name: 6, status: 11, override: 12, tmdb: 18 };

