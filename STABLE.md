# Versi stabil

Versi ini sudah dipasang dan dites, berjalan baik di Nuvio (HP dan Android TV), dengan kedua jalur putar (Langsung dan Via Worker).

| | |
|---|---|
| Nama | v3.1.0-stable |
| Tanggal | 13 Desember 2026 |
| Commit | `d352c6341e5e67b803f4a8b2a4ca4e3a9b95bd45` (main setelah PR #19) |
| `worker.js` | manifest versi 3.1.0 |
| Belum termasuk | PR #20 (sembunyikan ID Shared Drive di deskripsi stream) |

## Kembali ke versi ini

1. Buka `https://github.com/xilverkamui/gdrive-stremio-addon/tree/d352c6341e5e67b803f4a8b2a4ca4e3a9b95bd45`.
2. Salin `apps-script/Code.gs` ke Apps Script, lalu simpan.
3. Salin `worker.js` ke Worker `gd-index`, lalu Deploy.

Data di Google Sheet dan Cloudflare KV tidak berubah oleh pergantian kode.

## Aturan pakai

- Setelah versi baru dites dan berjalan baik, perbarui file ini (nama, tanggal, commit).
- Sebelum mengubah sesuatu yang besar, catat commit di atas, supaya mudah kembali bila ada yang rusak.
