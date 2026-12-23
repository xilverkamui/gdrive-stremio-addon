# Versi stabil

Versi stabil saat ini sudah dipasang dan dites di Nuvio (HP dan Android TV): tambah film dan serial ke Trakt watchlist, anime dengan padanan TMDB, pemutaran episode, dan kedua jalur putar (Langsung dan Via Worker).

| | |
|---|---|
| Nama | v3.3.0-stable |
| Tanggal | 23 Desember 2026 |
| Release GitHub | `v3.3.0-stable` (dibuat otomatis oleh workflow "Release stabil"; lampiran `Code.gs` dan `worker.js` bisa diunduh langsung dari halaman Releases) |
| Commit kode | `e8b65e02406953878739a48002cdc5daef2500ff` (main setelah PR #32) |
| `worker.js` | manifest versi 3.3.0 |
| Termasuk | semua isi v3.2.0, ditambah layanan stream untuk ID IMDb `tt…` yang dikirim Nuvio saat memutar (PR #32); secret opsional `TMDB_KEY` di Worker |
| Format ID | `tmdb:<angka>` untuk judul TMDB dan anime AniList yang punya `tmdb_id`; `gd_anilist_…` dan `gd_local_…` untuk yang tidak punya padanan TMDB (belum bisa masuk Trakt) |

## Kembali ke versi ini

1. Buka halaman Releases di GitHub dan pilih `v3.3.0-stable` (atau commit `e8b65e02406953878739a48002cdc5daef2500ff`).
2. Salin isi `Code.gs` (lampiran release) ke Apps Script, lalu simpan.
3. Salin isi `worker.js` (lampiran release) ke Worker `gd-index`, lalu Deploy.
4. Jika sebelumnya memakai versi lama (v3.1.2 atau lebih lama): jalankan **Kirim ke Cloudflare** supaya data KV memakai ID dan kunci penyimpanan baru, lalu buka `/purge` dan muat ulang Nuvio. Jika Nuvio masih kosong, hapus dan pasang ulang addon.

Data di Google Sheet tidak berubah oleh pergantian kode. Kolom `tmdb_id` di sheet Titles aman dibiarkan; versi lama tidak membacanya.

## Catatan pemakaian `tmdb_id` dan `override`

- `tmdb_id` hanya dipakai untuk baris `src = anilist`. Angka = ID TMDB, `none` = sudah dicari dan tidak ketemu, kosong = belum dicari. Isian manual tidak ditimpa.
- Baris `src = local` (status `local` atau `unmatched`) tidak memakai `tmdb_id`. Untuk memasukkannya ke Trakt, isi kolom `override` dengan `tmdb:tv:<id>` atau `tmdb:movie:<id>`.

## Versi stabil sebelumnya

| Nama | Commit | Catatan |
|---|---|---|
| v3.2.0-stable | `54e821d96aa84e275b11ba624e0a1218c8bb8086` (main setelah PR #28) | ID `tmdb:<angka>` untuk Trakt; stream belum menerima ID IMDb `tt…` |
| v3.1.2-stable | `6ddd327d85f24155cd20635729b9d9c32a2a1f97` (main setelah PR #26) | ID lama `gd_tmdb…`; perbaikan parser dan pencocokan judul alternatif, cache katalog 1 jam, endpoint `/purge` |
| v3.1.1-stable | `00d6352b3350163310b2ea6a6873490a12a3e43e` (main setelah PR #21) | katalog Drama Korea, Drama China, Donghua; ID drive disembunyikan (PR #20); cadangan otomatis sheet Titles; STREAM_MODE |
| v3.1.0-stable | `d352c6341e5e67b803f4a8b2a4ca4e3a9b95bd45` (main setelah PR #19), tag `v3.1.0-stable` | versi sebelum v3.1.1 |

Kembali ke v3.1.2 atau yang lebih lama: pakai kode dari commit di tabel, lalu jalankan **Kirim ke Cloudflare** supaya data KV kembali ke format ID lama.

## Aturan pakai

Menandai versi baru sebagai stabil (setelah dites di perangkat):

1. Buat PR yang memperbarui tabel pertama di atas: **Nama**, **Commit kode** (hash lengkap 40 karakter dari commit yang dites), dan **Termasuk**. Pindahkan versi lama ke "Versi stabil sebelumnya".
2. Merge PR itu ke `main`. Workflow **Release stabil** otomatis membuat tag, release dengan label Latest, dan melampirkan `Code.gs` dan `worker.js` dari commit tersebut.
3. Jika release tidak muncul, buka tab Actions → "Release stabil" untuk melihat penyebabnya. Workflow bisa dijalankan ulang dengan **Run workflow**; release yang sudah ada tidak dibuat dua kali.

Sebelum mengubah sesuatu yang besar, catat commit stabil di tabel ini supaya mudah kembali bila ada yang rusak.
