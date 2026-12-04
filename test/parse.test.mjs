import assert from 'node:assert/strict';
import { parseName } from './load.mjs';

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
