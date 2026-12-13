import assert from 'node:assert/strict';
import { parseName, detectNumberedEpisodes, fillMissingYears } from './load.mjs';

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
  // musim + nomor tanpa "E", "Copy of", spesial bernomor dengan subjudul
  ['Gotham S4 01 (A Dark Knight) - Pax Penguina.mkv', [], { type: 'series', title: 'Gotham', season: 4, episode: 1 }],
  ["Gotham S4 22 (A Dark Knight) - No Men's Land.mkv", [], { type: 'series', title: 'Gotham', season: 4, episode: 22 }],
  ['Copy of 210610 乃木坂配信中 - うめのソロキャンプ.mp4', [], { type: 'series', title: '乃木坂配信中', season: 2021, episode: 610 }],
  ['Baka to Test to Shoukanjuu Special 2 - Mission Impossible Baka.mkv', [], { type: 'series', title: 'Baka to Test to Shoukanjuu', season: 0, episode: 2 }],
  ['Special Forces (2011).mkv', [], { type: 'movie', title: 'Special Forces', year: 2011 }],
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
  // rekaman acara bertanggal tanpa nomor episode → season = tahun, episode = MMDD
  ['180107 Nogizaka Under Construction 137 SP Nokehi com.mp4', [], { type: 'series', title: 'Nogizaka Under Construction', season: 2018, episode: 107 }],
  ['180212 Nogizaka Koujichuu 142.mp4', [], { type: 'series', title: 'Nogizaka Koujichuu', season: 2018, episode: 212 }],
  ['180107 Nogizaka46 Eigo (Nogi Eigo) New Year SP Nokehi.mp4', [], { type: 'series', title: 'Nogizaka46 Eigo', season: 2018, episode: 107 }],
  ['180304 AKB48 Team 8 Zenkoku Tour - Toyama (GYAO! ver - Main).mp4', [], { type: 'series', title: 'AKB48 Team 8 Zenkoku Tour', season: 2018, episode: 304 }],
  ['220514 Nogizaka46 10th YEAR BIRTHDAY LIVE DAY1 mp4-muxed.mp4', [], { type: 'series', title: 'Nogizaka46 10th YEAR BIRTHDAY LIVE', season: 2022, episode: 514 }],
  ['220515 Nogizaka46 10th YEAR BIRTHDAY LIVE DAY2 mp4-muxed.mp4', [], { type: 'series', title: 'Nogizaka46 10th YEAR BIRTHDAY LIVE', episode: 515 }],
  ['220322 Nogizaka46 11th Year Birthday LIVE.mp4', [], { type: 'series', title: 'Nogizaka46 11th Year Birthday LIVE', season: 2022, episode: 322 }],
  ['220831 Tokyo performance Jingu Baseball Stadium Day3.mp4', [], { type: 'series', title: 'Tokyo performance Jingu Baseball Stadium' }],
  ['220109 Sokosaku 63.mp4', [], { type: 'series', title: 'Sokosaku', episode: 109 }],
  ['250112 Soko Magattara, Sakurazaka #217.mp4', [], { type: 'series', title: 'Soko Magattara, Sakurazaka', season: 2025, episode: 112 }],
  ['250331 Soko Magattara, Sakurazaka #228 Lemino (1).mp4', [], { type: 'series', title: 'Soko Magattara, Sakurazaka', episode: 331 }],
  ['250209 Sakurazaka46『Chokosaku』#44 (1).mp4', [], { type: 'series', title: 'Sakurazaka46『Chokosaku』', episode: 209 }],
  ['Asuka_High_School_March!_S01E01_Episode_1.mp4', [], { type: 'series', title: 'Asuka High School March!', season: 1, episode: 1 }],
  ['5 Detik & Rasa Rindu E01A.mp4', [], { type: 'series', title: '5 Detik & Rasa Rindu', episode: 1 }],
  ['5 Detik & Rasa Rindu E01B.mp4', [], { type: 'series', title: '5 Detik & Rasa Rindu', episode: 1 }],
  ['Abyss EPS12.mp4', [], { type: 'series', title: 'Abyss', season: 1, episode: 12 }],
  ['2020-06-16 Nogizaka Skits 01 (v2).mp4', [], { type: 'series', title: 'Nogizaka Skits', season: 2020, episode: 616 }],
  ['2020-06-22 Nogizaka Skits 02.mp4', [], { type: 'series', title: 'Nogizaka Skits', season: 2020, episode: 622 }],
  ['Ataru SP 1.mp4', [], { type: 'series', title: 'Ataru', season: 0, episode: 1 }],
  ['Ataru SP2.mp4', [], { type: 'series', title: 'Ataru', season: 0, episode: 2 }],
  ['01) Strike Witches Operation Victory Arrow 02.mkv', [], { type: 'movie', title: 'Strike Witches Operation Victory Arrow 02' }],
  ['Accel World Infinite Burst BD 360p.mp4', [], { type: 'movie', title: 'Accel World Infinite Burst' }],
  ["A Nightmare on Elm Street 2 - Freddy's Revenge.mkv", ['Movies'], { type: 'movie' }],
  // dari analisa sheet Titles
  ['13 Reasons Why S04E04nior Camping Trip 720pWEBRip.mkv', [], { type: 'series', title: '13 Reasons Why', season: 4, episode: 4 }],
  ['Nogizaka46 4th Gen Drama Samu no Koto Eps 1 Subtitle Indonesia.mp4', [], { type: 'series', title: 'Nogizaka46 4th Gen Drama Samu no Koto', episode: 1 }],
  ['Aharen-san wa Hakarenai (2022) EP 12 END.mkv', [], { type: 'series', title: 'Aharen-san wa Hakarenai', year: 2022, episode: 12 }],
  ['NS 720 Epi 101 102.mp4', [], { type: 'series', title: 'NS', episode: 101 }],
  ['Nonbyri OVA.mkv', [], { type: 'series', title: 'Nonbyri', season: 0, episode: 1 }],
  ['NonbyriS2 OVA.mkv', [], { type: 'series', title: 'Nonbyri', season: 0, episode: 1 }],
  ['Oreimo SP01.mkv', [], { type: 'series', title: 'Oreimo', season: 0, episode: 1 }],
  ['Oregairu S02 OVA.mkv', [], { type: 'series', title: 'Oregairu', season: 0 }],
  ['1 Litre of Tears Special.mkv', [], { type: 'series', title: '1 Litre of Tears', season: 0, episode: 1 }],
  ['OVA 02 - Sagiri Izumi s First Kiss.mkv', ['Anime', 'Eromanga Sensei'], { type: 'series', title: 'Eromanga Sensei', season: 0, episode: 2 }],
  ['OP.mkv', ['Anime', 'Nyaruko'], { type: 'series', title: 'Nyaruko', season: 0, episode: 101 }],
  ['NCED 02.mkv', ['Anime', 'Nyaruko', 'Extras'], { type: 'series', title: 'Nyaruko', season: 0, episode: 202 }],
  ['Special Forces.mkv', ['Movies'], { type: 'movie', title: 'Special Forces' }],
  ['2021-05-10 01.mp4', ['Variety', 'Nogizaka Skits'], { type: 'series', title: 'Nogizaka Skits', season: 1, episode: 1 }],
  ['2021-10-11 S2 01.mp4', ['Variety', 'Nogizaka Skits'], { type: 'series', title: 'Nogizaka Skits', season: 2, episode: 1 }],
  ['Nogizaka46 7th Anniversary D1.mp4', [], { type: 'movie', title: 'Nogizaka46 7th Anniversary' }],
  ['Nogizaka46 6th YEAR BIRTHDAY LIVE Meiji Jingu Disc 02.mp4', [], { type: 'movie', title: 'Nogizaka46 6th YEAR BIRTHDAY LIVE Meiji Jingu' }],
  ['Ajin Part 2 Shoudou.mkv', [], { type: 'movie', title: 'Ajin Part 2 Shoudou' }],
  ['NoSubs Doraemon Movie (2017).mkv', [], { type: 'movie', title: 'Doraemon Movie', year: 2017 }],
  ['A3SubStream_Noblesse_The_Beginning_of_Destruction_480p_Kusonime.mkv', [], { type: 'movie', title: 'Noblesse The Beginning of Destruction' }],
  ['Oploverz Psycho-Pass Movie HD Kusonime.mkv', [], { type: 'movie', title: 'Psycho-Pass Movie HD' }],
  // analisa sheet Titles (putaran 2)
  ['Curious George - Season 06 - Episode 03B - Something.mp4', [], { type: 'series', title: 'Curious George', season: 6, episode: 3 }],
  ['Detective Conan - 748-749.mkv', [], { type: 'series', title: 'Detective Conan', episode: 748 }],
  ['Frieren - 05.mkv', [], { type: 'series', title: 'Frieren', episode: 5 }],
  ['Spider-Man - 3.mkv', ['Movies'], { type: 'movie' }],
  ['AnglBeats--OVA01.mkv', [], { type: 'series', title: 'AnglBeats', season: 0, episode: 1 }],
  ['Another--NCED.mkv', [], { type: 'series', title: 'Another', season: 0, episode: 201 }],
  ['BakaTestS1--OVA2.mkv', [], { type: 'series', title: 'BakaTest', season: 0, episode: 2 }],
  ['Baka to Test Spesial.mkv', [], { type: 'series', title: 'Baka to Test', season: 0, episode: 1 }],
  ['Ajin OVA - 01.mkv', ['Anime'], { type: 'series', title: 'Ajin', season: 0, episode: 1 }],
  ['2022 Kamen Rider Revice The Movie Battle Familia.mkv', [], { type: 'movie', title: 'Kamen Rider Revice The Movie Battle Familia' }],
  ['1957 Hati Malaya.mkv', [], { type: 'movie', title: 'Hati Malaya' }],
  ['2001 A Space Odyssey (1968).mkv', [], { type: 'movie', title: '2001 A Space Odyssey', year: 1968 }],
  ['1917 (2019).mkv', [], { type: 'movie', title: '1917', year: 2019 }],
  ['2012.mkv', [], { type: 'movie', title: '2012' }],
  ['2020.11.09 Nogizaka Skits Act 2 E01.mp4', [], { type: 'series', title: 'Nogizaka Skits Act 2', episode: 1 }],
  ['210613Nogichuu.mp4', [], { type: 'series', title: 'Nogichuu', season: 2021, episode: 613 }],
  ['28 RunSubs 210502 Soko Magattara Sakurazaka.mp4', [], { type: 'series', title: 'Soko Magattara Sakurazaka', season: 2021, episode: 502 }],
  ['Show 768p S01E02.mkv', [], { type: 'series', title: 'Show', episode: 2 }],
  ['07 S01E03.mkv', ['Drama', 'Hidden Love'], { type: 'series', title: 'Hidden Love', episode: 3 }],
  ['Another Sky Saito Asuka English Subtitles.mp4', [], { type: 'movie', title: 'Another Sky Saito Asuka' }],
  // dari sheet Skipped
  ['1923 S01E04.mkv', ['Series', '1923 [Season 1-2] [DigitalDrive]', 'Season 1'], { type: 'series', title: '1923', season: 1, episode: 4 }],
  ['E07 - A Dream and a Memory.mkv', ['Series', '1923 [Season 1-2] [DigitalDrive]', 'Season 2'], { type: 'series', title: '1923', season: 2, episode: 7 }],
  ['E06 - I Did What I Was Told.mkv', ['Series', '1992 (2024) [Season 1] [DigitalDrive]'], { type: 'series', title: '1992', year: 2024, episode: 6 }],
  ['Dual 2022 [720p] [DigitalDrive].mp4', ['Hardsub Movie [DigitalDrive]', 'Dual (2022) [DigitalDrive]'], { type: 'movie', title: 'Dual', year: 2022 }],
  ['Indo Rat Disaster 2021 [720p] [DigitalDrive].mp4', [], { type: 'movie', title: 'Indo Rat Disaster', year: 2021 }],
  ['Movie.Title.2019.DUAL.1080p.mkv', [], { type: 'movie', title: 'Movie Title', year: 2019 }],
  ['1080p.mkv', ['Movies', 'Inception (2010)'], { type: 'movie', title: 'Inception', year: 2010 }],
  ['[1080p] S01E02.mkv', ['Series', 'Dark'], { type: 'series', title: 'Dark', episode: 2 }],
  // satu file berisi beberapa episode
  ['BKL Balapan Mobil S1 001-025.mp4', [], { type: 'series', title: 'BKL Balapan Mobil', season: 1, episode: 1, episodeEnd: 25 }],
  ['BKL Balapan Mobil S2 026-051.mp4', [], { type: 'series', title: 'BKL Balapan Mobil', season: 2, episode: 26, episodeEnd: 51 }],
  ['Upin Ipin 101-110.mp4', [], { type: 'series', title: 'Upin Ipin', episode: 101, episodeEnd: 110 }],
  ['Detective Conan - 748-749.mkv', [], { type: 'series', title: 'Detective Conan', episode: 748, episodeEnd: 749 }],
  ['Some History 2019-2020.mkv', [], { type: 'movie' }],
  ['172 Days (2023).mkv', ['Movies'], { type: 'movie', title: '172 Days', year: 2023 }],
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
  // "Judul (10)" dan "Judul--01"
  const marr = mk(Array.from({ length: 6 }, (_, i) => `101 Marriages (${i + 1}).mkv`), 'fW', ['Drama']);
  const eyes = mk(Array.from({ length: 11 }, (_, i) => `11Eyes--${String(i + 1).padStart(2, '0')}.mkv`), 'fE', ['Anime']);
  // nomor di depan, judul episode berbeda, bertahun → serial dari nama folder
  const pp = mk(['172 Gopher Broke (1975).mkv', '173 The Super Bowler (1975).mkv', '174 Tricky Mc Trout (1975).mkv', '175 The Tennis Menace (1975).mkv', '176 Cosmic Cat and Meteor Mouse (1975).mkv'], 'fP', ['Kartun', 'The Pink Panther Show (1969)']);
  const numMovies = mk(['12 Angry Men (1957).mkv', '21 Jump Street (2012).mkv', '300 (2006).mkv', '101 Dalmatians (1961).mkv', '1917 (2019).mkv'], 'fN', ['Movies']);
  const genericOnly = mk(['10 A (2000).mkv', '11 B (2000).mkv', '12 C (2000).mkv', '13 D (2000).mkv', '14 E (2000).mkv'], 'fX', ['Movies']);
  // kode trek 1A/1B/… → satu film dengan beberapa file
  const kat = mk(['1A Everyday、カチューシャ センター上カメラVer.mp4', '1B Everyday、カチューシャ ライトカメラVer.mp4', '1C Everyday、カチューシャ センターカメラVer.mp4', '1D Everyday、カチューシャ レフトカメラVer.mp4'], 'fK', ['Music']);
  const imagin = mk(['2022 Imagin Anime 01 - Momotaros Si Momotaro.mp4', '2022 Imagin Anime 02 - Urataros Yang Licik.mp4', '2022 Imagin Anime 03 - Cinta Pertama Kin.mp4', '2022 Imagin Anime 07 - Momotaros Si Momotarou 2.mp4'], 'fI', ['Anime']);
  const knojo = mk(['3DKnojo--08.mkv', '3DKnojo--09.mkv', '3DKnojo--10.mkv', '3DKnojo--11.mkv', '3DKnojo--12 720.mkv'], 'fJ', ['Anime']);
  const upin = mk(['410.mp4', '411.mp4', '412.mp4', '425.mp4'], 'fU', ['Kartun', 'Upin & Ipin']);
  const bareGeneric = mk(['1.mp4', '2.mp4', '3.mp4'], 'fZ', ['Movies']);
  const solo300 = mk(['300.mkv'], 'f3', ['Movies', '300 (2006)']);
  const akane = mk(['Akaneiro Saka--01 72.mp4', 'Akaneiro Saka--02 72.mp4', 'Akaneiro Saka--03 72.mp4', 'Akaneiro Saka--12 End 72.mp4'], 'fAk', ['Anime']);
  const akb = mk(['AKB48 01 72.mp4', 'AKB48 02 72.mp4', 'AKB48 03 72.mp4'], 'fAkb', []);
  const sw = mk(['01) Strike Witches Operation Victory Arrow 01.mkv', '02) Strike Witches Operation Victory Arrow 02.mkv', '03) Strike Witches Operation Victory Arrow 03.mkv'], 'fSw', ['Anime']);
  const elm = mk(["A Nightmare on Elm Street 2 - Freddy's Revenge.mkv", 'A Nightmare on Elm Street 3 - Dream Warriors.mkv', 'A Nightmare on Elm Street 4 - The Dream Master.mkv', 'A Nightmare on Elm Street 5 - The Dream Child.mkv', 'A Nightmare on Elm Street 6 - Something.mkv'], 'fElm', ['Movies']);
  const opm = mk(['One Punch Man S2 [BD] 01 2.mkv', 'One Punch Man S2 [BD] 02 2.mkv', 'One Punch Man S2 [BD] 03 2.mkv', 'One Punch Man S2 [BD] 12 END.mkv'].map((n) => n.replace(/\[BD\]/, 'BD')), 'fOpm', ['Anime']);
  const ogbis = mk(['OGBIS--01 MK.mkv', 'OGBIS--02 MK.mkv', 'OGBIS--03 MK.mkv', 'OGBIS--12 END MK.mkv'], 'fOg', ['Anime']);
  const nonS2 = mk(['NonbyriS2--01.mkv', 'NonbyriS2--02.mkv', 'NonbyriS2--12 END.mkv'], 'fNb', ['Anime']);
  const nyS2 = mk(['NY S2--01.mkv', 'NY S2--02 (1).mkv', 'NY S2--03.mkv', 'NY S2--13 END.mkv'], 'fNy', ['Anime']);
  const owari = mk(['Owarigatari--01 Bagian01.mkv', 'Owarigatari--01 Bagian02.mkv', 'Owarigatari--02.mkv', 'Owarigatari--12 END.mkv'], 'fOw', ['Anime']);
  const ns = mk(['NS 057 058.mp4', 'NS 064 065.mp4', 'NS 068 069.mp4'], 'fNs', ['Anime']);
  // putaran 2: nomor terakhir, rentang, angka menempel, grup rilis, lintas folder, single bernomor
  const ajin2 = mk(['Ajin Season 2 - 01.mkv', 'Ajin Season 2 - 02.mkv', 'Ajin Season 2 - 03.mkv'], 'fAj', ['Anime']);
  const conan = ['Detective Conan 751 752.mkv', 'Detective Conan 754 756.mkv', 'Detective Conan 757 758.mkv', 'Detective Conan 759 760.mkv', 'Detective Conan 761 762.mkv'].map((n, i) => ({ parent: 'fC' + i, parts: ['Anime', 'Conan ' + i], info: parseName(n, []) }));
  const naruto = mk(['Naruto Shippuuden418.mp4', 'Naruto Shippuuden419.mp4', 'Naruto Shippuuden420.mp4', 'Naruto Shippuuden421.mp4', 'Naruto Shippuuden422.mp4'], 'fNa', ['Anime']);
  const beauty = mk(['Beauty.Strategy.11.1080p.WEB-DL.H264-ADWeb.mkv', 'Beauty.Strategy.12.1080p.WEB-DL.H264-ADWeb.mkv', 'Beauty.Strategy.13.1080p.WEB-DL.H264-ADWeb.mkv', 'Beauty.Strategy.14.1080p.WEB-DL.H264-ADWeb.mkv', 'Beauty.Strategy.15.1080p.WEB-DL.H264-ADWeb.mkv'], 'fBe', ['Drama']);
  const liu = Array.from({ length: 9 }, (_, i) => ({ parent: 'fL' + (i % 3), parts: ['Drama', 'Part ' + (i % 3)], info: parseName(`Are You the One - Hidden Charm - Liu Zhou Story ${i + 1}.mp4`, []) }));
  const akito = [1, 2, 3, 4, 5].map((n) => ({ parent: 'fK', parts: ['Anime', 'Akito ' + n], info: parseName(`Code Geass Boukoku no Akito ${n}.mkv`, []) }));
  const sequels = [2, 3, 4, 5, 6].map((n) => ({ parent: 'fS' + n, parts: ['Movies'], info: parseName(`Rocky ${n}.mkv`, ['Movies']) }));
  const akbSing = mk(['AKB48 17th 1 Heavy Rotation.mp4', 'AKB48 17th 2 Namida no Seesaw Game.mp4', 'AKB48 29th 1a Eien Pressure.mp4', 'AKB48 29th 1b Eien Pressure Drama Ver.mp4', 'AKB48 43rd Single Kimi wa Melody Senbatsu.mp4', 'AKB48 43rd Single Make Noise HKT48.mp4'], 'fAkS', ['Music']);
  const akbSep = mk(['AKB48 - 25th - 1. Give Me Five.mp4', 'AKB48 - 25th - 2. Give Me Five Drama Ver.mp4', 'AKB48 25th (3) Sweet and Bitter.mp4'], 'fAkSep', ['Music']);
  detectNumberedEpisodes(akbSep);
  assert.deepEqual(akbSep.map((x) => [x.info.type, x.info.title, x.info.season, x.info.episode]), [['series', 'AKB48', 25, 1], ['series', 'AKB48', 25, 2], ['series', 'AKB48', 25, 3]]);
  const live = mk(['Nogizaka46 10th Year Birthday Live Day 1.mp4', 'Nogizaka46 4th Year Birthday Day 2.mp4', 'Nogizaka46 8th Birthday Live.mp4'], 'fLv', ['Music']);
  detectNumberedEpisodes([...ajin2, ...conan, ...naruto, ...beauty, ...liu, ...akito, ...sequels, ...akbSing, ...live]);
  assert.deepEqual(ajin2.map((x) => [x.info.type, x.info.title, x.info.season, x.info.episode]), [['series', 'Ajin', 2, 1], ['series', 'Ajin', 2, 2], ['series', 'Ajin', 2, 3]]);
  assert.deepEqual(conan.map((x) => [x.info.type, x.info.title, x.info.episode]), [['series', 'Detective Conan', 751], ['series', 'Detective Conan', 754], ['series', 'Detective Conan', 757], ['series', 'Detective Conan', 759], ['series', 'Detective Conan', 761]]);
  assert.deepEqual(naruto.map((x) => [x.info.title, x.info.episode]), [['Naruto Shippuuden', 418], ['Naruto Shippuuden', 419], ['Naruto Shippuuden', 420], ['Naruto Shippuuden', 421], ['Naruto Shippuuden', 422]]);
  beauty.forEach((x, i) => assert.deepEqual([x.info.type, x.info.title, x.info.episode], ['series', 'Beauty Strategy', 11 + i]));
  liu.forEach((x, i) => assert.deepEqual([x.info.type, x.info.title, x.info.episode], ['series', 'Are You the One - Hidden Charm - Liu Zhou Story', i + 1]));
  akito.forEach((x, i) => assert.deepEqual([x.info.type, x.info.title, x.info.episode], ['series', 'Code Geass Boukoku no Akito', i + 1]));
  sequels.forEach((x) => assert.equal(x.info.type, 'movie', 'sekuel lintas folder tetap film'));
  assert.deepEqual(akbSing.map((x) => [x.info.type, x.info.title, x.info.season, x.info.episode]), [['series', 'AKB48', 17, 1], ['series', 'AKB48', 17, 2], ['series', 'AKB48', 29, 1], ['series', 'AKB48', 29, 2], ['series', 'AKB48', 43, 1], ['series', 'AKB48', 43, 2]]);
  live.forEach((x) => assert.equal(x.info.type, 'movie', 'konser tetap judul sendiri'));
  detectNumberedEpisodes([...opm, ...ogbis, ...nonS2, ...nyS2, ...owari, ...ns]);
  assert.deepEqual(opm.map((x) => [x.info.type, x.info.title, x.info.season, x.info.episode]), [['series', 'One Punch Man', 2, 1], ['series', 'One Punch Man', 2, 2], ['series', 'One Punch Man', 2, 3], ['series', 'One Punch Man', 2, 12]]);
  assert.deepEqual(ogbis.map((x) => [x.info.title, x.info.episode]), [['OGBIS', 1], ['OGBIS', 2], ['OGBIS', 3], ['OGBIS', 12]]);
  assert.deepEqual(nonS2.map((x) => [x.info.title, x.info.season, x.info.episode]), [['Nonbyri', 2, 1], ['Nonbyri', 2, 2], ['Nonbyri', 2, 12]]);
  assert.deepEqual(nyS2.map((x) => [x.info.title, x.info.season, x.info.episode]), [['NY', 2, 1], ['NY', 2, 2], ['NY', 2, 3], ['NY', 2, 13]]);
  assert.deepEqual(owari.map((x) => [x.info.title, x.info.episode]), [['Owarigatari', 1], ['Owarigatari', 1], ['Owarigatari', 2], ['Owarigatari', 12]]);
  assert.deepEqual(ns.map((x) => [x.info.title, x.info.episode]), [['NS', 57], ['NS', 64], ['NS', 68]]);
  // koleksi berkode di folder judul
  const mv = mk(['01a Nogizaka no Uta.mp4', '01b Aitakatta Kamoshirenai.mp4', '01c Ushinaitakunai Kara.mp4', '02a Guuzen wo Iiwake ni Shite.mp4', '02b Mizutama Moyou.mp4', '10a Korogatta Kane wo Narase.mp4'], 'fMv', ['Music', 'Nogizaka46 Type-B Videos']);
  const keya = mk(['1-1 Silent Majority.mp4', '1-2 Yamanotesen.mp4', '1-3 Shibuyagawa.mp4', '2-1 Sekai ni wa Ai Shika Nai.mp4', '2-2 Shibuya kara PARCO ga Kieta Hi.mp4'], 'fKy', ['Music', 'Keyakizaka46 Singles']);
  const akbS = mk(['1st 1 Aitakatta.mp4', '1st 2 Making of Aitakatta.mp4', '2nd 1 Seifuku ga Jama wo Suru.mp4', '10th 1 Oogoe Diamond.mp4', '10th 2 Oogoe Diamond Making of.mp4'], 'fAs', ['Music', 'AKB48 Singles']);
  const movies1st = mk(['1st Kiss (2025).mkv', '2nd Chance (2020).mkv', '3rd Rock (2000).mkv', '4th Man (1983).mkv', '5th Wave (2016).mkv'], 'fMo', ['Movies']);
  detectNumberedEpisodes([...mv, ...keya, ...akbS, ...movies1st]);
  assert.deepEqual(mv.map((x) => [x.info.type, x.info.title, x.info.episode]), [['series', 'Nogizaka46 Type-B Videos', 1], ['series', 'Nogizaka46 Type-B Videos', 2], ['series', 'Nogizaka46 Type-B Videos', 3], ['series', 'Nogizaka46 Type-B Videos', 4], ['series', 'Nogizaka46 Type-B Videos', 5], ['series', 'Nogizaka46 Type-B Videos', 6]]);
  assert.deepEqual(keya.map((x) => x.info.episode), [1, 2, 3, 4, 5]);
  keya.forEach((x) => assert.equal(x.info.title, 'Keyakizaka46 Singles'));
  assert.deepEqual(akbS.map((x) => [x.info.title, x.info.episode]), [['AKB48 Singles', 1], ['AKB48 Singles', 2], ['AKB48 Singles', 3], ['AKB48 Singles', 4], ['AKB48 Singles', 5]]);
  movies1st.forEach((x) => assert.equal(x.info.type, 'movie', 'folder Movies → tetap film'));
  detectNumberedEpisodes([...akane, ...akb, ...sw, ...elm]);
  assert.deepEqual(akane.map((x) => [x.info.type, x.info.title, x.info.episode]), [['series', 'Akaneiro Saka', 1], ['series', 'Akaneiro Saka', 2], ['series', 'Akaneiro Saka', 3], ['series', 'Akaneiro Saka', 12]]);
  assert.deepEqual(akb.map((x) => [x.info.title, x.info.episode]), [['AKB48', 1], ['AKB48', 2], ['AKB48', 3]]);
  assert.deepEqual(sw.map((x) => [x.info.type, x.info.title, x.info.episode]), [['series', 'Strike Witches Operation Victory Arrow', 1], ['series', 'Strike Witches Operation Victory Arrow', 2], ['series', 'Strike Witches Operation Victory Arrow', 3]]);
  elm.forEach((x) => assert.equal(x.info.type, 'movie', 'sekuel film "Judul N - Subjudul" tetap film'));
  detectNumberedEpisodes([...imagin, ...knojo, ...upin, ...bareGeneric, ...solo300]);
  imagin.forEach((x) => assert.deepEqual([x.info.type, x.info.title], ['series', 'Imagin Anime']));
  assert.deepEqual(imagin.map((x) => x.info.episode), [1, 2, 3, 7]);
  knojo.forEach((x, i) => assert.deepEqual([x.info.type, x.info.title, x.info.episode], ['series', '3DKnojo', 8 + i]));
  upin.forEach((x) => assert.deepEqual([x.info.type, x.info.title], ['series', 'Upin & Ipin']));
  assert.deepEqual(upin.map((x) => x.info.episode), [410, 411, 412, 425]);
  bareGeneric.forEach((x) => assert.notEqual(x.info.type, 'series', 'tanpa folder judul → bukan serial'));
  assert.equal(solo300[0].info.type, 'movie');
  detectNumberedEpisodes([...marr, ...eyes, ...pp, ...numMovies, ...genericOnly, ...kat]);
  marr.forEach((x, i) => assert.deepEqual([x.info.type, x.info.title, x.info.episode], ['series', '101 Marriages', i + 1]));
  eyes.forEach((x, i) => assert.deepEqual([x.info.type, x.info.title, x.info.episode], ['series', '11Eyes', i + 1]));
  pp.forEach((x, i) => assert.deepEqual([x.info.type, x.info.title, x.info.year, x.info.season, x.info.episode], ['series', 'The Pink Panther Show', 1969, 1, 172 + i]));
  numMovies.forEach((x) => assert.equal(x.info.type, 'movie', 'film berawalan angka tetap film: ' + x.info.title));
  genericOnly.forEach((x) => assert.equal(x.info.type, 'movie', 'tanpa folder judul → tetap film'));
  kat.forEach((x) => assert.deepEqual([x.info.type, x.info.title], ['movie', 'Everyday、カチューシャ']));
  console.log('episode bernomor dari file sejenis: OK');
}

// ---------- tahun yang hilang diisi dari file lain dengan judul sama ----------
{
  const mk = (n, parent = 'p') => ({ parent, parts: [], info: parseName(n, ['Movies']) });
  const items = [
    mk('99 Nama Cinta.mp4'), mk('99 Nama Cinta (2019).mp4'),
    mk('Adopt A Highway.mkv'), mk('Adopt.A.Highway.2019.1080p.mkv'),
    mk('Dune.mkv'), mk('Dune (1984).mkv'), mk('Dune (2021).mkv'), // remake → tetap tanpa tahun
    mk('99 Cahaya di Langit Eropa - Part 2.mp4'), mk('99 Cahaya di Langit Eropa (2013).mp4'),
  ];
  fillMissingYears(items);
  assert.equal(items[0].info.year, 2019);
  assert.equal(items[2].info.year, 2019);
  assert.equal(items[4].info.year, null, 'beberapa tahun → tidak diisi');
  assert.equal(items[7].info.year, null, 'Part 2 adalah judul lain');
  // apostrof: "Ocean's Eight" dan "Oceans Eight (2018)" judul yang sama
  const oc = [mk("Ocean's Eight.mkv"), mk('Oceans Eight (2018).mkv')];
  fillMissingYears(oc);
  assert.equal(oc[0].info.year, 2018);
  console.log('isi tahun yang hilang: OK');
}

{
  const mk = (n, m = '2024-01-01') => ({ parent: 'p', parts: ['Anak'], r: ['', '', '', 0, m], info: parseName(n, ['Anak']) });
  assert.equal(parseName('(Drakorstation.net) Never Gone S01E01.mkv', []).title, 'Never Gone', 'awalan situs dibuang');
  const th = ['Charlie dan Eddie - Bagian 2', 'Hari Sibuk Thomas - Bagian 1', 'Menjadi Percy', 'Oh memalukan', 'Lompatan Kayu Jobi', 'Kekacauan Pak Gendut']
    .map((n, i) => mk('Kereta Thomas & Friends Indonesia ' + n + '.mp4', '2024-01-0' + (i + 1)));
  detectNumberedEpisodes(th);
  assert.ok(th.every((x) => x.info.type === 'series' && x.info.title === 'Kereta Thomas & Friends Indonesia'));
  assert.deepEqual(th.map((x) => x.info.episode), [1, 2, 3, 4, 5, 6], 'urut tanggal ubah');
  const ug = ['01 Kota Bintang Jatuh', '02 Mimpi Malam', '03 Monster Api', '04 Ragon', '05 Pembenci', '06 Pertarungan'].map((n) => mk('Ultraman Ginga ' + n + '.mp4'));
  detectNumberedEpisodes(ug);
  assert.deepEqual(ug.map((x) => x.info.episode), [1, 2, 3, 4, 5, 6]);
  const wk = ['Maju Kena (1983)', 'Gengsi Dong (1980)', 'Dongkrak Antik (1982)', 'Chips (1982)', 'Pintar Bodoh (1980)', 'Manusia 6 Juta (1981)'].map((n) => mk('Warkop DKI ' + n + '.mkv'));
  detectNumberedEpisodes(wk);
  assert.ok(wk.every((x) => x.info.type === 'movie'), 'film bertahun tetap film');
  const few = ['A', 'B', 'C'].map((n) => mk('Judul Panjang Sekali ' + n + '.mp4'));
  detectNumberedEpisodes(few);
  assert.ok(few.every((x) => x.info.type === 'movie'), 'kurang dari 6 file: tidak dijadikan serial');
  console.log('serial tanpa nomor episode: OK');
}
