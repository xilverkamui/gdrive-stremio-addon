# Versi stabil

Versi stabil saat ini sudah dipasang dan dites di Nuvio (HP dan Android TV): tambah film dan serial ke Trakt watchlist, anime dengan padanan TMDB, pemutaran episode, dan kedua jalur putar (Langsung dan Via Worker).

| | |
|---|---|
| Nama | v3.2.0-stable |
| Tanggal | 20 Desember 2026 |
| Tag GitHub | `v3.2.0-stable` (dibuat manual di GitHub) |
| Commit kode | `54e821d96aa84e275b11ba624e0a1218c8bb8086` (main setelah PR #28) |
| `worker.js` | manifest versi 3.2.0 |
| Termasuk | semua isi v3.1.2, ditambah ID `tmdb:<angka>` agar judul bisa masuk Trakt watchlist di Nuvio (PR #27) dan padanan TMDB untuk anime AniList lewat kolom `tmdb_id` (PR #28) |
| Format ID | `tmdb:<angka>` untuk judul TMDB dan anime AniList yang punya `tmdb_id`; `gd_anilist_…` dan `gd_local_…` untuk yang tidak punya padanan TMDB (belum bisa masuk Trakt) |

## Kembali ke versi ini

1. Buka `https://github.com/xilverkamui/gdrive-stremio-addon/tree/54e821d96aa84e275b11ba624e0a1218c8bb8086` (atau tag `v3.2.0-stable` jika sudah dibuat).
2. Salin `apps-script/Code.gs` ke Apps Script, lalu simpan.
3. Salin `worker.js` ke Worker `gd-index`, lalu Deploy.
4. Jika sebelumnya memakai versi lama (v3.1.2 atau lebih lama): jalankan **Kirim ke Cloudflare** supaya data KV memakai ID dan kunci penyimpanan baru, lalu buka `/purge` dan muat ulang Nuvio. Jika Nuvio masih kosong, hapus dan pasang ulang addon.

Data di Google Sheet tidak berubah oleh pergantian kode. Kolom `tmdb_id` di sheet Titles aman dibiarkan; versi lama tidak membacanya.

## Catatan pemakaian `tmdb_id` dan `override`

- `tmdb_id` hanya dipakai untuk baris `src = anilist`. Angka = ID TMDB, `none` = sudah dicari dan tidak ketemu, kosong = belum dicari. Isian manual tidak ditimpa.
- Baris `src = local` (status `local` atau `unmatched`) tidak memakai `tmdb_id`. Untuk memasukkannya ke Trakt, isi kolom `override` dengan `tmdb:tv:<id>` atau `tmdb:movie:<id>`.

## Versi stabil sebelumnya

| Nama | Commit | Catatan |
|---|---|---|
| v3.1.2-stable | `6ddd327d85f24155cd20635729b9d9c32a2a1f97` (main setelah PR #26) | ID lama `gd_tmdb…`; perbaikan parser dan pencocokan judul alternatif, cache katalog 1 jam, endpoint `/purge` |
| v3.1.1-stable | `00d6352b3350163310b2ea6a6873490a12a3e43e` (main setelah PR #21) | katalog Drama Korea, Drama China, Donghua; ID drive disembunyikan (PR #20); cadangan otomatis sheet Titles; STREAM_MODE |
| v3.1.0-stable | `d352c6341e5e67b803f4a8b2a4ca4e3a9b95bd45` (main setelah PR #19), tag `v3.1.0-stable` | versi sebelum v3.1.1 |

Kembali ke v3.1.2 atau yang lebih lama: pakai kode dari commit di tabel, lalu jalankan **Kirim ke Cloudflare** supaya data KV kembali ke format ID lama.

## Aturan pakai

- Setelah versi baru dites dan berjalan baik, perbarui file ini (nama, tanggal, commit, tag).
- Sebelum mengubah sesuatu yang besar, catat commit di atas dan buat tag di GitHub (Releases → Draft a new release), supaya mudah kembali bila ada yang rusak.
