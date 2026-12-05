import assert from 'node:assert/strict';
import { parseName, detectNumberedEpisodes } from './load.mjs';

const cases = [
  // [fileName, pathParts, expected subset]
  ['Inception (2010) 1080p BluRay x264.mkv', [], { type: 'movie', title: 'Inception', year: 2010 }],
  ['The.Dark.Knight.2008.2160p.UHD.BluRay.x265.mkv', ['Movies'], { type: 'movie', title: 'The Dark Knight', year: 2008 }],
  ['2001 A Space Odyssey (1968).mp4', [], { type: 'movie', title: '2001 A Space Odyssey', year: 1968 }],
  ['Interstellar.mkv', ['Movies'], { type: 'movie', title: 'Interstellar', year: null }],
  ['movie.mkv', ['Film', 'Parasite (2019)'], { type: 'movie', title: 'Parasite', year: 2019 }],
  ['Breaking.Bad.S01E02.720p.WEB-DL.mkv', [], { type: 'series', title: 'Breaking Bad', season: 1, episode: 2 }],
  ['Game of Thrones - 2x05 - The Ghost of Harrenhal.mkv', [], { type: 'series', title: 'Game of Thrones', season: 2, episode: 5 }],
  ['S03E10.mkv', ['Series', 'The Office (US) (2005)', 'Season 3'], { type: 'series', title: 'The Office (US)', year: 2005, season: 3, episode: 10 }],
  ['Episode 07.mp4', ['TV', 'Dark', 'Season 2'], { type: 'series', title: 'Dark', season: 2, episode: 7 }],
  ['[SubsPlease] Frieren - E12 [1080p].mkv', ['Anime', 'Frieren', 'Season 1'], { type: 'series', title: 'Frieren', season: 1, episode: 12 }],
  ['Money.Heist.S05E01-E02.mkv', [], { type: 'series', title: 'Money Heist', season: 5, episode: 1 }],
  ['Chernobyl (2019) S01E03 1080p.mkv', [], { type: 'series', title: 'Chernobyl', year: 2019, season: 1, episode: 3 }],
  ['1917.2019.1080p.mkv', [], { type: 'movie', title: '1917', year: 2019 }],
  // anime
  ['[SubsPlease] Sousou no Frieren - 05 (1080p) [ABCD1234].mkv', [], { type: 'series', title: 'Sousou no Frieren', season: 1, episode: 5 }],
  ['[Erai-raws] Kimetsu no Yaiba - 11v2 [720p].mkv', ['Anime'], { type: 'series', title: 'Kimetsu no Yaiba', season: 1, episode: 11 }],
  ['Jujutsu Kaisen 2nd Season - 03.mkv', ['Anime', 'Jujutsu Kaisen'], { type: 'series', title: 'Jujutsu Kaisen', season: 2, episode: 3 }],
  ['Re Zero S2 - 07.mkv', ['Anime'], { type: 'series', title: 'Re Zero', season: 2, episode: 7 }],
  ['One Piece - 1000.mkv', ['Anime', 'One Piece'], { type: 'series', title: 'One Piece', season: 1, episode: 1000 }],
  ['[Group] Mushishi E03.mkv', [], { type: 'series', title: 'Mushishi', season: 1, episode: 3 }],
  // folder kualitas/tag di dalam path tidak boleh dipakai sebagai judul
  ['S02E03.mkv', ['Anime Series [DigitalDrive]', 'Mairimashita! Iruma-kun (2019) [DigitalDrive]', 'Season 2', '720p'], { type: 'series', title: 'Mairimashita! Iruma-kun', year: 2019, season: 2, episode: 3 }],
  ['Episode 05.mkv', ['Anime Series', 'Mairimashita! Iruma-kun (2019)', 'Season 2', '1080p BluRay'], { type: 'series', title: 'Mairimashita! Iruma-kun', season: 2, episode: 5 }],
  ['[DigitalDrive] - 03 [720p].mkv', ['Anime Series [DigitalDrive]', 'Mairimashita! Iruma-kun (2019) [DigitalDrive]', 'Season 2', '720p'], { type: 'series', title: 'Mairimashita! Iruma-kun', season: 2, episode: 3 }],
  ['E16 - The Name of This Feeling.mkv', ['Anime Series [DigitalDrive]', 'Mairimashita! Iruma-kun (2019) [DigitalDrive]', 'Season 2', '720p'], { type: 'series', title: 'Mairimashita! Iruma-kun', year: 2019, season: 2, episode: 16 }],
  ['movie.mkv', ['Film', 'Parasite (2019)', '2160p'], { type: 'movie', title: 'Parasite', year: 2019 }],
  // "ep01" tanpa folder Season + tanggal tayang di awal nama
  ['081001 AKBINGO! ep01.mp4', [], { type: 'series', title: 'AKBINGO!', season: 1, episode: 1 }],
  ['081231 AKBINGO! ep14.avi', ['Variety'], { type: 'series', title: 'AKBINGO!', season: 1, episode: 14 }],
  ['20081001 Some Variety Ep.3.mkv', [], { type: 'series', title: 'Some Variety', episode: 3 }],
  ['Doraemon Episode 12.mkv', [], { type: 'series', title: 'Doraemon', episode: 12 }],
  ['123456 Show ep02.mkv', [], { type: 'series', title: '123456 Show' }], // bukan tanggal valid → tidak dibuang
  ['12 Nights E01 181012.mp4', [], { type: 'series', title: '12 Nights', season: 1, episode: 1 }],
  ['12 Nights E12 181228.mp4', [], { type: 'series', title: '12 Nights', episode: 12 }],
  ['12 Sai Chicchana Mune no Tokimeki - E05.mkv', [], { type: 'series', title: '12 Sai Chicchana Mune no Tokimeki', season: 1, episode: 5 }],
  ['Some Drama E03 (2018).mkv', [], { type: 'series', title: 'Some Drama', episode: 3 }],
  ['12 Rounds Reloaded (2013).mkv', [], { type: 'movie', title: '12 Rounds Reloaded', year: 2013 }],
  ['WALL-E (2008).mkv', [], { type: 'movie', title: 'WALL-E', year: 2008 }],
  // jangan salah deteksi
  ['Star Wars Episode 1 The Phantom Menace (1999).mkv', ['Movies'], { type: 'movie' }],
  ['Spider-Man - 2 (2004).mkv', ['Movies'], { type: 'movie' }],
];

let ok = 0;
for (const [name, path, exp] of cases) {
  const got = parseName(name, path);
  for (const [k, v] of Object.entries(exp)) {
    assert.equal(got[k], v, `${name}\n  field ${k}: got ${JSON.stringify(got[k])} want ${JSON.stringify(v)}\n  full: ${JSON.stringify(got)}`);
  }
  ok++;
}
console.log(`parse: ${ok}/${cases.length} OK`);

// ---------- nomor episode tanpa penanda, dikenali dari file sejenis di folder yang sama ----------
{
  const mk = (names, parent, parts = []) => names.map((n) => ({ parent, parts, info: parseName(n, parts) }));
  const ghost = mk(Array.from({ length: 15 }, (_, i) => `07-Ghost ${String(i + 1).padStart(2, '0')}.mkv`), 'fG', ['Anime', '07-Ghost']);
  const oceans = mk(["Ocean's 11.mkv", "Ocean's 12.mkv", "Ocean's 13.mkv"], 'fM', ['Movies']);
  const apollo = mk(['Apollo 13.mkv', 'Area 51.mkv', 'District 9.mkv'], 'fM', ['Movies']);
  const show = mk(['Some Show 1.mp4', 'Some Show 2.mp4', 'Some Show 3.mp4', 'Some Show 4.mp4', 'Some Show 5.mp4'], 'fS', ['Serial', 'Some Show', 'Season 2']);
  const rocky = mk(['Rocky 01 (1976).mkv', 'Rocky 02 (1979).mkv', 'Rocky 03 (1982).mkv'], 'fR', ['Movies']);
  const twoOnly = mk(['Foo 01.mkv', 'Foo 02.mkv'], 'fF', []);
  const split = [...mk(['Bar 01.mkv', 'Bar 02.mkv'], 'fA', []), ...mk(['Bar 03.mkv'], 'fB', [])];
  detectNumberedEpisodes([...ghost, ...oceans, ...apollo, ...show, ...rocky, ...twoOnly, ...split]);

  ghost.forEach((x, i) => assert.deepEqual([x.info.type, x.info.title, x.info.season, x.info.episode], ['series', '07-Ghost', 1, i + 1]));
  oceans.forEach((x) => assert.equal(x.info.type, 'movie', "Ocean's tetap film"));
  apollo.forEach((x) => assert.equal(x.info.type, 'movie'));
  show.forEach((x, i) => assert.deepEqual([x.info.type, x.info.title, x.info.season, x.info.episode], ['series', 'Some Show', 2, i + 1]));
  rocky.forEach((x) => assert.equal(x.info.type, 'movie', 'film bertahun tidak diubah'));
  twoOnly.forEach((x) => assert.equal(x.info.type, 'movie', 'kurang dari 3 file'));
  split.forEach((x) => assert.equal(x.info.type, 'movie', 'beda folder tidak digabung'));
  console.log('episode bernomor dari file sejenis: OK');
}
