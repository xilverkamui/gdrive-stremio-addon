# Versi stabil

Versi stabil saat ini sudah dipasang dan dites, berjalan baik di Nuvio (HP dan Android TV), dengan kedua jalur putar (Langsung dan Via Worker).

| | |
|---|---|
| Nama | v3.1.2-stable |
| Tanggal | 20 Desember 2026 (commit tanggal 16 Desember 2026) |
| Tag GitHub | `v3.1.2-stable` |
| Commit | `6ddd327d85f24155cd20635729b9d9c32a2a1f97` (main setelah PR #26) |
| `worker.js` | manifest versi 3.1.0 |
| Termasuk | semua isi v3.1.1, ditambah perbaikan parser dan pencocokan judul alternatif (PR #23), template Config terbaru (PR #24), cache katalog 1 jam (PR #25), dan endpoint `/purge` (PR #26) |
| Format ID | `gd_tmdbmovie_…`, `gd_tmdbtv_…`, `gd_anilist_…`, `gd_local_…` (belum bisa masuk Trakt watchlist dari Nuvio) |

## Kembali ke versi ini

1. Buka `https://github.com/xilverkamui/gdrive-stremio-addon/tree/6ddd327d85f24155cd20635729b9d9c32a2a1f97` (atau tag `v3.1.2-stable` jika sudah dibuat).
2. Salin `apps-script/Code.gs` ke Apps Script, lalu simpan.
3. Salin `worker.js` ke Worker `gd-index`, lalu Deploy.
4. Jika sebelumnya sudah memakai versi dengan ID `tmdb:` (setelah PR #27): jalankan **Kirim ke Cloudflare** supaya data KV kembali memakai ID dan kunci lama, lalu buka `/purge` dan muat ulang Nuvio.

Data di Google Sheet tidak berubah oleh pergantian kode. Kolom `tmdb_id` di sheet Titles (dari PR #28) tidak dibaca versi ini dan aman dibiarkan.

## Setelah versi stabil ini (belum dinyatakan stabil)

- PR #27: judul yang cocok di TMDB memakai ID `tmdb:<angka>` agar bisa masuk Trakt watchlist di Nuvio. Penyimpanan KV dibedakan per jenis (film/serial). Manifest 3.2.0.
- PR #28: anime yang cocok di AniList dicarikan padanan TMDB-nya, disimpan di kolom `tmdb_id`.

Saat dua perubahan ini sudah dites di perangkat dan berjalan baik, perbarui file ini (nama, tanggal, commit, tag) dan pindahkan isi bagian ini ke "Termasuk".

## Versi stabil sebelumnya

| Nama | Commit | Catatan |
|---|---|---|
| v3.1.1-stable | `00d6352b3350163310b2ea6a6873490a12a3e43e` (main setelah PR #21) | katalog Drama Korea, Drama China, Donghua; ID drive disembunyikan (PR #20); cadangan otomatis sheet Titles; STREAM_MODE |
| v3.1.0-stable | `d352c6341e5e67b803f4a8b2a4ca4e3a9b95bd45` (main setelah PR #19), tag `v3.1.0-stable` | versi sebelum v3.1.1 |

## Aturan pakai

- Setelah versi baru dites dan berjalan baik, perbarui file ini (nama, tanggal, commit, tag).
- Sebelum mengubah sesuatu yang besar, catat commit di atas dan buat tag di GitHub (Releases → Draft a new release), supaya mudah kembali bila ada yang rusak.
