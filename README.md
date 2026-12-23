# Drive Pribadi → Nuvio (addon Stremio, biaya $0)

> **Versi stabil** yang sudah berjalan baik dicatat di [STABLE.md](STABLE.md), lengkap dengan cara kembali ke versi itu.

Memutar film, serial, dan anime dari beberapa Google Shared Drive di Nuvio (Android TV dan HP), tanpa PC yang menyala.

```
Google Sheet + Apps Script  ──(scan, 1–2 hari pertama, lalu tiap bulan)──►  Cloudflare KV
        (akun Google Anda)                                                      │ dibaca
Nuvio ◄── manifest / katalog / stream ──  Cloudflare Worker (Free)  ◄───────────┘
Nuvio ◄── video (seek didukung) ────────  Worker ──(OAuth refresh token)──► Google Drive
```

**Biaya: $0.** Plan Cloudflare Free dan kuota Apps Script akun pribadi cukup, asal hasil scan dikirim bertahap (sudah diatur otomatis).

## Di mana hasil scan disimpan, dalam bentuk apa?

| Tempat | Isi | Untuk apa |
|---|---|---|
| Google Sheet `Titles` | 1 baris per judul: tebakan judul, hasil TMDB/AniList, status, kolom `override` | Dibaca dan dikoreksi manusia |
| Google Sheet `Files` | 1 baris per file video (ID file, drive, nama, ukuran, judul, season, episode, akhir rentang episode, nama Shared Drive, path folder) | Sumber data publish |
| Google Sheet `Skipped` | file yang judulnya tidak bisa ditebak | Untuk dicek |
| Google Sheet `Config` | pengaturan scanner (TMDB key, ID drive, dst.) | Diisi manusia |
| Cloudflare KV | JSON hasil akhir: 512 "bucket" judul, halaman katalog (100 judul), daftar nama untuk pencarian | Dibaca Worker setiap Nuvio meminta data |

Sheet adalah "database" Anda, KV adalah salinan siap saji untuk Worker. Kalau KV terhapus, jalankan scan lagi.

## Ringkasan langkah (±45 menit sekali setup)

1. Google Cloud: buat OAuth client, ambil **refresh token** (untuk Worker memutar video).
2. Cloudflare: buat KV, buat Worker (Create application → Hello World), isi secret, buat API token.
3. Google Sheet + Apps Script: tempel kode, isi pengaturan, jalankan scan.
4. Tambahkan addon di Nuvio.

---

## 1. Google Cloud: OAuth client + refresh token

Hasil akhirnya tiga nilai: `CLIENT_ID`, `CLIENT_SECRET`, `REFRESH_TOKEN`. Kerjakan berurutan dari A sampai E (±15 menit). Login dengan akun Google yang punya akses ke Shared Drive.

> **Jangan** menempelkan Client secret atau Refresh token ke chat, repo, atau Google Sheet. Simpan langsung di Cloudflare (bagian E).

### A. Buat project dan aktifkan API

1. Buka https://console.cloud.google.com.
2. Klik pemilih project di bagian atas → **New project** → nama `drive-addon` → **Create**. Pastikan project itu yang terpilih.
3. Buka **APIs & Services → Library**, cari **Google Drive API** → **Enable**.

### B. Layar persetujuan (consent screen)

1. Buka **APIs & Services → OAuth consent screen** (Google Auth Platform). Jika ada tombol **Get started**, klik.
2. Isi nama aplikasi (bebas, mis. `Drive Addon`) dan email Anda. Pilih Audience **External**, lalu selesaikan wizard-nya.
3. Di menu **Audience**, tambahkan email Anda sebagai **Test user**.
4. Masih di **Audience**, klik **Publish app** sampai statusnya **In production**.
   - **PENTING, lakukan sebelum bagian D.** Kalau tetap *Testing*, refresh token mati setiap **7 hari** dan video berhenti diputar.
   - Layar peringatan "app belum diverifikasi" boleh diabaikan karena aplikasi ini hanya untuk Anda sendiri.

### C. Buat OAuth client

1. Di menu **Google Auth Platform**, buka **Clients** → **Create client**. (Di tampilan lama: **APIs & Services → Credentials → Create credentials → OAuth client ID**.)
2. Application type: **Web application**.
3. Pada *Authorized redirect URIs* isi persis: `https://developers.google.com/oauthplayground`
4. Klik **Create**, lalu catat **Client ID** dan **Client secret**.

### D. Ambil refresh token

Kerjakan **setelah** bagian B selesai (status In production). Token yang dibuat saat masih *Testing* tetap kedaluwarsa 7 hari.

1. Buka https://developers.google.com/oauthplayground.
2. Klik ikon gerigi (kanan atas) → centang **Use your own OAuth credentials** → isi Client ID dan Client secret.
3. Di kolom scope (kiri) ketik `https://www.googleapis.com/auth/drive.readonly` → **Authorize APIs**.
4. Pilih akun Google yang punya akses ke Shared Drive. Jika muncul peringatan: *Advanced → Go to … (unsafe)* → **Allow**.
5. Klik **Exchange authorization code for tokens**, lalu salin **Refresh token**.

### E. Simpan di Cloudflare

Di Worker `gd-index` → **Settings → Variables and Secrets** (setelah Worker dibuat di langkah 2.2):

- `CLIENT_ID` sebagai variabel biasa
- `CLIENT_SECRET` dan `REFRESH_TOKEN` sebagai **Secret**

Lalu **Deploy**.

## 2. Cloudflare

Lakukan di laptop (dashboard Cloudflare kurang nyaman di HP). Tampilan dashboard bisa sedikit berubah; nama menu di bawah sesuai tampilan Desember 2026.

### 2.1 KV namespace (tempat data)
1. https://dash.cloudflare.com → **Storage & Databases → Workers KV → Create**.
2. Nama bebas, mis. `gd-index`. Catat **Namespace ID** (untuk `CF_KV_NAMESPACE_ID`).

### 2.2 Worker (server addon)
1. **Workers & Pages → Create application → Start with Hello World!**
2. Beri nama (mis. `gd-index`; boleh sama dengan nama KV). Biarkan **Protect with Cloudflare Access** mati (kalau aktif, Nuvio diminta login dan tidak bisa membuka addon) → **Deploy**.
3. Di halaman Worker → **Edit code** (ikon `</>`) → hapus seluruh kode contoh → tempel seluruh isi `worker.js` → **Deploy**.
4. **Settings → Bindings → Add binding → KV namespace**: *Variable name* **`INDEX`** (huruf besar, persis), pilih namespace dari 2.1, biarkan *Use production value* tercentang → **Add Binding**.
5. **Settings → Variables and Secrets → Add**: *Key* **`SECRET`**, centang **Secret**, *Value* string acak ±32 huruf/angka (dari password manager), environment **Production** → **Add variable and deploy**. Simpan nilainya: setelah disimpan Cloudflare tidak menampilkannya lagi, dan nilai ini jadi bagian URL addon.
6. (Opsional) Tambahkan variabel biasa (tanpa centang Secret) **`ADDON_NAME`**, mis. `Koleksi Eri`, untuk mengganti nama addon yang tampil di Nuvio. Tanpa variabel ini namanya `Drive Pribadi`.
7. Uji di browser: `https://<nama-worker>.<subdomain>.workers.dev/<SECRET>/manifest.json`
   - Muncul JSON berisi `Drive • Film`, `Drive • Serial`, `Drive • Anime`, `Drive • Film Anime` → berhasil (katalog masih kosong sampai data dikirim).
   - `Hello World!` → kode `worker.js` belum tertempel (langkah 3).
   - `Addon pribadi. Buka URL lengkap…` → `SECRET` belum tersimpan atau tidak sama persis dengan URL (cek spasi di awal/akhir; timpa nilainya lalu Deploy, tunggu ±30 detik).
8. Untuk memutar video, Worker juga butuh **`CLIENT_ID`**, **`CLIENT_SECRET`**, **`REFRESH_TOKEN`** dari langkah 1. Tambahkan ketiganya dengan cara yang sama seperti `SECRET` dan centang **Secret**. (`CLIENT_ID` sebenarnya bukan rahasia, tapi menyimpannya sebagai Secret tidak ada ruginya; `CLIENT_SECRET` dan `REFRESH_TOKEN` **wajib** Secret karena siapa pun yang memegang keduanya bisa membaca seluruh Google Drive Anda.) Katalog, poster, dan pencarian sudah jalan tanpa ketiganya.
9. (Opsional) Variabel biasa **`STREAM_MODE`** mengatur jalur putar video, lihat [Jalur putar video](#jalur-putar-video).

### 2.3 Token untuk scanner (Google Sheet → KV)
1. Ikon profil → **My Profile → API Tokens → Create Token → Create Custom Token**.
2. *Token name* bebas (mis. `gd-scanner`); *Permissions*: **Account → Workers KV Storage → Edit**; *Account Resources*: Include → akun Anda → **Continue to summary → Create Token**. Salin token (hanya tampil sekali) → `CF_API_TOKEN`.
3. **Account ID**: sidebar kanan halaman **Workers & Pages**, atau bagian URL `dash.cloudflare.com/<account-id>/…` → `CF_ACCOUNT_ID`.
4. Isi ketiganya di sheet `Config` (kelompok Cloudflare). Untuk menguji tanpa memicu publish: kosongkan `SKIP_PUBLISH` → **Drive Addon → 1. Cek pengaturan** → harus muncul `OK Cloudflare KV bisa ditulis` → isi lagi `SKIP_PUBLISH` = `true` jika pencocokan judul belum selesai.

## 3. Google Sheet + Apps Script (scanner)

1. Siapkan Google Sheet (akun Google yang sama dengan yang mengakses Shared Drive). Dua cara:
   - **Pakai template (disarankan):** unggah `template/gdrive-stremio-template.xlsx` ke Google Drive, buka, lalu *File → Save as Google Sheets*. Isinya sheet `Titles`, `Files`, `Skipped`, dan `Config` yang sudah berlabel.
   - **Atau Sheet kosong:** buat Google Sheet baru. Sheet `Config` dibuat otomatis saat langkah 4.
2. **Extensions → Apps Script**. Hapus isi `Code.gs`, tempel isi `apps-script/Code.gs`. (Template tidak membawa kode, jadi langkah ini tetap perlu.)
3. **Project Settings** → centang *Show "appsscript.json" manifest file* → buka file itu di editor → ganti isinya dengan `apps-script/appsscript.json`. (Ini mengaktifkan layanan Drive API v3 dan zona waktu UTC.)
4. Kembali ke Sheet, muat ulang halaman. Muncul menu **Drive Addon** dan sheet **Config** (jika belum ada).
5. Isi kolom **value** (kuning) di sheet `Config`. Barisnya dikelompokkan; baris berawalan `—` hanya judul kelompok:

| Kelompok | key | Isi |
|---|---|---|
| Wajib | `TMDB_KEY` | API key dari https://www.themoviedb.org/settings/api (gratis) |
| Wajib | `DRIVES` | `Film=0ABcdef..., Serial=0AXyz...`. Format `label=ID`. **ID Shared Drive wajib benar** (ada di URL saat membuka drive: `drive.google.com/drive/folders/<ID>`). Label hanya nama tampilan |
| Cloudflare | `CF_ACCOUNT_ID`, `CF_KV_NAMESPACE_ID`, `CF_API_TOKEN` | dari langkah 2.1 dan 2.3 (tidak perlu jika `SKIP_PUBLISH=true`) |
| Cloudflare | `SKIP_PUBLISH` | isi `true` untuk berhenti di Google Sheet saja. Pakai menu "Kirim ke Cloudflare sekarang" setelah dikosongkan |
| Cloudflare | `KV_DAILY_LIMIT` | batas **Cloudflare** Workers KV: paket Free 1.000 tulis/hari (reset 00:00 UTC). Bawaan 900 |
| Batas Google Apps Script | `FETCH_DAILY_LIMIT` | kuota **Google Apps Script** "URL Fetch calls": 20.000 per 24 jam bergulir untuk akun pribadi. Dipakai TMDB, AniList, dan kirim ke Cloudflare; baca daftar Google Drive ikut dihitung sebagai pengaman. Bawaan 18000 |
| Batas Google Apps Script | `RUNTIME_DAILY_MS` | kuota **Google Apps Script** "Triggers total runtime": 90 menit/hari. Bawaan 80 menit (4800000 ms) |
| Sumber metadata | `TMDB_LANG` | default `en-US`, mis. `id-ID` |
| Sumber metadata | `ANIME_PATTERN` | default `anime\|donghua\|ova`. Kata (regex) pada label drive di `DRIVES` atau nama folder mana pun di path file. Judul yang cocok ditandai anime: dicari ke AniList lebih dulu dan tampil di katalog **Drive • Anime** / **Drive • Film Anime**. Contoh: `anime\|donghua\|ova\|kartun jepang` |
| Sumber metadata | `ANILIST_FALLBACK` | `anime` (bawaan): judul yang tidak ditemukan di TMDB hanya dicari ke AniList jika bertanda anime; judul lain langsung `unmatched` (AniList hanya berisi anime/manga, jadi ini menghemat banyak waktu). `all`: semua judul yang gagal di TMDB dicoba ke AniList, tetapi judul bertanda anime selalu didahulukan. Pengiriman ke Cloudflare tetap menunggu seluruh antrean selesai |
| Sumber metadata | `ANILIST_SLEEP_MS` | batas **AniList** (bukan Google): jeda antar permintaan supaya tidak melewati ±30 permintaan/menit. Bawaan 2400 |
| Lainnya | `NOTIFY_EMAIL` | alamat email untuk pemberitahuan saat scan selesai atau berhenti karena error. Kosong = tanpa email |

   Google Drive tidak punya baris batas: kuota Drive API jauh di atas kebutuhan scanner. Saat scanner dibuka, sheet `Config` versi lama otomatis ditata ulang ke kelompok di atas; nilai yang sudah diisi tidak berubah, dan kunci yang tidak dikenal dipindah ke kelompok "Tidak dikenal".

   Kolom `value` yang kosong berarti: pakai Script Properties dengan nama yang sama (jika Anda dulu mengisinya di sana), lalu nilai bawaan. Status scan dan penghitung kuota harian tetap disimpan di Script Properties dan bukan bagian dari `Config`.

   **Peringatan:** `TMDB_KEY` dan `CF_API_TOKEN` tersimpan di sheet ini. Jangan bagikan atau publikasikan Google Sheet-nya. Token Cloudflare hanya bisa menulis KV, tidak bisa membaca Drive Anda. `REFRESH_TOKEN` yang membuka file Drive tidak pernah masuk sheet, hanya ada di Cloudflare.

6. **Drive Addon → 1. Cek pengaturan** (pertama kali Google meminta izin, klik *Advanced → Go to … → Allow*). Semua baris harus `OK`.
7. **Drive Addon → 2. Mulai scan penuh**, lalu **Aktifkan scan bulanan otomatis**.

Setelah itu Anda boleh menutup semuanya. Scan berjalan sendiri di server Google lewat trigger tiap 10 menit.

### Berapa lama?

Perkiraan untuk koleksi besar (puluhan ribu file), berdasarkan kuota Google dan Cloudflare yang berlaku saat ini:

| Tahap | Pembatas | Perkiraan |
|---|---|---|
| Membaca drive | 1000 item per panggilan | menit |
| Pencocokan TMDB | 20 paralel per detik | jam |
| Pencocokan AniList (anime) | ±25 permintaan/menit (jeda 2,4 detik) | bisa makan waktu jam sampai ±1 hari kalau anime ribuan judul |
| Kirim ke Cloudflare KV | Free: 1000 tulis/hari, scanner memakai maks. 900 | ±1 hari (512 bucket + halaman katalog; bisa 2 hari jika judul sangat banyak) |
| Scan bulanan berikutnya | hanya judul/episode baru | umumnya beberapa menit |

Pantau lewat **Drive Addon → Lihat status** atau sheet `Status`. Jika kuota habis, scanner menunggu dan lanjut sendiri. Anda tidak perlu melakukan apa pun.

- Kuota UrlFetch Google (20.000 per hari untuk akun pribadi) tidak reset pada jam tetap; Google menghitung 24 jam terakhir. Scanner menghitung dengan cara yang sama dan berhenti di 18.000.
- Jika Google tetap menolak dengan pesan *Service invoked too many times for one day: urlfetch*, scanner menganggapnya jeda (bukan error) dan mencoba lagi setiap 1 jam. Status menampilkan "jeda sampai …".
- Scan baru dihentikan otomatis jika terjadi lebih dari 30 error **beruntun** (bukan error kuota). Satu eksekusi yang berhasil mereset hitungan ini.
- Jika scan terhenti di tengah pencocokan, pilih **Drive Addon → Lanjutkan pencocokan yang terhenti**. Menu ini melanjutkan judul yang masih `pending` tanpa membaca drive lagi. Jangan pakai **Mulai scan penuh** untuk ini, karena menu itu membaca ulang semua drive.

Urutan kirim: bucket judul dulu, lalu katalog dan pencarian. Katalog baru muncul di Nuvio setelah bagian itu terkirim.

### Setelah aturan parser diperbarui

File yang hanya bernomor di akhir nama, mis. `07-Ghost 01.mkv`, `07-Ghost 02.mkv`, dikenali sebagai episode jika di folder yang sama ada minimal 3 nomor berbeda dengan awalan judul sama, dan ada nomor berawalan nol (`01`) atau minimal 5 nomor. Bentuk lain yang juga dikenali: `Judul (10)`, `Judul--01`, `Judul ep01`/`E01`, nomor di depan judul episode di dalam folder serial (`172 Gopher Broke (1975)` di folder `The Pink Panther Show`), dan rekaman acara bertanggal (`180107 Nama Acara 137 SP` → season 2018, episode 0107). Varian berkode `1A …`, `1B …` dengan judul yang sama digabung menjadi satu film dengan beberapa file. Film seperti `Apollo 13` atau `Ocean's 11/12/13` tetap film. Jika ada yang salah tebak, perbaiki lewat kolom `override`.

**Status `local`:** isi kolom `override` dengan `none` untuk judul yang memang tidak ada di TMDB/AniList (konser AKB48, film Indonesia lama, dsb.). Statusnya jadi `local` (sudah diputuskan lokal), tidak dihitung "belum cocok", tidak ikut dicari ulang, dan tetap tampil di katalog dengan nama dari file.

**Serial tanpa nomor episode** (Kereta Thomas, Spongebob): jika ≥ 6 file di satu folder berawalan nama sama (≥ 2 kata) dan tidak ada tahun, semuanya dijadikan satu serial. Nomor episode diambil dari angka setelah judul bila ada (Ultraman Ginga 01 …); jika tidak, diurutkan menurut tanggal ubah lalu nama. Batas 6 bisa diubah lewat Config `GROUP_TITLED_EPISODES` (0 = nonaktif). Film bertahun (Warkop DKI) sengaja tidak diubah jadi serial.

**Judul `unmatched` setelah aturan pencocokan diperbaiki:** pilih **Drive Addon → Cari ulang judul yang belum cocok**. Hanya judul `unmatched` tanpa `override` yang dicari lagi (Titles dicadangkan dulu). Menu ini memakai jatah UrlFetch harian dan bisa makan beberapa jam. Judul yang salah dikelompokkan (mis. serial yang terbaca sebagai film) baru benar setelah **Proses ulang dari data Raw**; lakukan itu dulu, lalu cari ulang.

Jika scan sedang di tahap pencocokan (`lookup`) dan Anda ingin aturan baru langsung dipakai: tempel `Code.gs` baru, muat ulang Sheet, lalu **Proses ulang dari data Raw**. Pencocokan yang berjalan dihentikan otomatis dan judul yang sudah cocok tidak dicari ulang.

**Pengaman otomatis:** sebelum **Mulai scan penuh**, scan bulanan, dan **Proses ulang dari data Raw**, scanner menyalin sheet `Titles` menjadi `Titles_cadangan_<tanggal>_<jam UTC>` (isinya sama, termasuk kolom `override`). Hanya 2 salinan terbaru yang disimpan; yang lebih lama dihapus otomatis. Jika ada override yang hilang, buka salinan itu dan tempel nilainya kembali ke `Titles` (cocokkan lewat kolom `key`, mis. dengan VLOOKUP). Sheet cadangan boleh disembunyikan, tapi jangan diganti namanya karena itu penanda untuk pembersihan otomatis.

Sheet `Skipped` dibangun ulang pada setiap pengelompokan, jadi tidak ada status yang tersangkut. Setelah memperbarui `Code.gs`, tunggu scan yang berjalan selesai, lalu pilih **Drive Addon → Proses ulang dari data Raw (tanpa baca drive)**. Menu ini memakai hasil baca drive terakhir (sheet `Raw`), tidak membaca drive lagi, dan tidak memakai kuota UrlFetch untuk judul yang sudah cocok. Judul baru dari file yang tadinya dilewati langsung dicari. Gunakan **Mulai scan penuh** hanya jika isi drive berubah.

## 4. Tambahkan di Nuvio

Nuvio → **Settings → Addons → Add Addon** → tempel:

```
https://<nama-worker>.<akun>.workers.dev/<SECRET>/manifest.json
```

Nama addon di Nuvio bisa diganti lewat variabel `ADDON_NAME` (langkah 2.2.6). Nuvio menyimpan manifest saat addon dipasang, jadi setelah mengganti nama: hapus addon lalu tambahkan lagi dengan URL yang sama.

Akun Nuvio menyinkronkan addon antara HP dan Android TV. Katalog **Drive • Film**, **Drive • Serial**, **Drive • Anime**, dan **Drive • Film Anime** muncul di Home dan hasil pencarian. Judul masuk katalog anime jika cocok ke AniList atau ditandai anime saat pengelompokan (`ANIME_PATTERN` atau tag fansub `[...]` di depan nama file); judul anime tidak muncul lagi di Film/Serial.

## Jalur putar video

Setiap file punya dua pilihan stream di Nuvio:

| Pilihan | Cara kerja | Catatan |
|---|---|---|
| **Langsung (Google)** | Worker hanya memberi alamat file Google Drive + token di header (`behaviorHints.proxyHeaders`); pemutar mengambil video langsung dari Google | Video tidak lewat Cloudflare. Butuh dukungan `proxyHeaders` di pemutar. Token berlaku ±1 jam (Worker memberi token yang masih ≥50 menit), jadi menggeser posisi setelah lebih dari ±50 menit menonton bisa gagal → buka ulang stream |
| **Via Worker** | Video dialirkan lewat Worker; token diperbarui otomatis | Pasti jalan, tapi seluruh data video lewat Cloudflare (area abu-abu di ketentuan Cloudflare untuk video yang tidak di-host di Cloudflare) |

Variabel `STREAM_MODE` di Worker (opsional, variabel biasa):
- `both` (bawaan): tampilkan keduanya, untuk menguji di perangkat Anda.
- `direct`: hanya Langsung. Jika token gagal dibuat, otomatis kembali ke Via Worker supaya tetap bisa diputar.
- `worker`: hanya Via Worker.

Cara mengubahnya: Cloudflare → Worker `gd-index` → **Settings → Variables and Secrets** → tambah variabel biasa `STREAM_MODE` dengan nilai `both`, `direct`, atau `worker` → **Deploy**. Tidak perlu menambahkan ulang addon di Nuvio, karena daftar stream diminta saat judul dibuka.

Teks stream menampilkan ukuran file, dan nama drive hanya jika `DRIVES` diisi dengan label (`Film=0AB…`). ID Shared Drive tanpa label tidak ditampilkan.

**Menghapus cache katalog (purge).** Katalog disimpan 1 jam di Cloudflare dan di aplikasi (lihat `Cache-Control` di `worker.js`). Setelah memublikasikan di luar jadwal bulanan dan Home belum berubah, buka di browser:

```
https://<nama-worker>.<akun>.workers.dev/<SECRET>/purge
```

Hasilnya `{"ok":true,...}`. Purge ini hanya menghapus cache di Cloudflare; Nuvio bisa masih menyimpan salinan sampai 1 jam, jadi tutup lalu buka lagi aplikasinya (atau hapus cache aplikasinya). Syarat: **Settings → Runtime → Cache** di Worker harus *Enabled*; bila tidak, endpoint menjawab 501 dan tidak ada yang perlu dihapus. Alamat ini dilindungi `SECRET` yang sama seperti endpoint lain, jadi jangan dibagikan. Alternatif tanpa endpoint: deploy versi baru Worker (cache terikat pada versi).

Keamanan jalur Langsung: token sementara (±1 jam, izin baca Drive) ikut terkirim ke perangkat pemutar. Token hanya bisa didapat lewat URL addon yang berisi `SECRET`, jadi jangan bagikan URL itu.

## Mengoreksi judul yang salah / anime tak ditemukan

Buka sheet `Titles`, filter kolom `status` = `unmatched` (atau lihat `name` yang keliru). Isi kolom **override**:

| Ingin memakai | Tulis | Cara mendapat ID |
|---|---|---|
| Serial TMDB | `tmdb:tv:1396` | URL `themoviedb.org/tv/1396-breaking-bad` |
| Film TMDB | `tmdb:movie:27205` | URL `themoviedb.org/movie/27205-inception` |
| Anime AniList | `anilist:154587` | URL `anilist.co/anime/154587/...` |
| Tetap lokal (nama dari file, tanpa poster) | `none` | |

Lalu **Drive Addon → Terapkan override & publish**. Hanya baris itu yang diproses, hasil dikirim dalam beberapa menit. Override tersimpan dan tidak hilang saat scan ulang.

Judul yang tidak cocok ke mana pun tetap muncul dan bisa diputar dengan nama dari file, hanya tanpa poster.

## Catatan penting

- **Tanpa IMDb ID.** Karena anime sering tidak ada di IMDb, katalog addon tidak memakai ID IMDb. Permintaan **stream** ber-ID IMDb (`tt…`) tetap dilayani, karena Nuvio mengubah `tmdb:<angka>` menjadi `tt…` saat memutar; Worker menerjemahkannya balik lewat TMDB (jika secret opsional `TMDB_KEY` diisi di Worker) atau Cinemeta. Judul yang cocok di TMDB memakai ID `tmdb:<angka>` (dikenali Nuvio untuk Trakt watchlist); judul yang hanya cocok di AniList memakai `gd_anilist_…` dan yang belum cocok memakai `gd_local_…` (keduanya tidak bisa dimasukkan ke Trakt dari Nuvio). Anime yang cocok di AniList dicarikan padanannya di TMDB (memakai judul English, romaji, dan native dari AniList); hasilnya disimpan di kolom `tmdb_id` di sheet Titles dan, bila ada, ID-nya menjadi `tmdb:<angka>` sehingga bisa masuk Trakt, sementara judulnya tetap di katalog Anime. Isi kolom `tmdb_id`: angka = ID TMDB (film/serial mengikuti kolom `kind`), `none` = sudah dicari dan tidak ketemu, kosong = belum dicari (diisi otomatis pada pencocokan berikutnya). Anda boleh mengisi angka sendiri jika pencarian otomatis salah atau tidak ketemu; isian manual tidak ditimpa. Untuk judul yang tidak cocok di mana pun, isi kolom `override` dengan `tmdb:tv:<id>` atau `tmdb:movie:<id>` (judul itu lalu masuk katalog sesuai TMDB, kecuali foldernya bertanda anime). Addon subtitle yang mencari lewat IMDb tidak akan menemukan item ini. Subtitle tertanam di file (mkv) tetap jalan.
- **Setelah memperbarui ke versi ini**, deploy `worker.js` dan `Code.gs`, lalu jalankan "Kirim ke Cloudflare" supaya data KV memakai ID dan kunci penyimpanan baru. Progres tonton di Nuvio untuk ID lama (`gd_tmdb…`) tidak ikut pindah.
- **Anime per musim.** AniList menganggap tiap musim sebagai entri terpisah. Semua musim satu judul digabung ke satu entri (biasanya musim 1). Untuk memisahkan, beri nama folder/judul berbeda atau pakai override per judul.
- **Kuota unduhan Google.** Drive membatasi unduhan per file per hari. File besar yang diputar berulang bisa kena `downloadQuotaExceeded`. Worker meneruskan pesan error itu. Shared Drive yang melarang viewer mengunduh juga bisa memblokir pemutaran.
- **Refresh token** bisa tidak berlaku jika Anda mengganti password Google, mencabut akses di akun Google, atau token tidak dipakai ±6 bulan. Ulangi langkah 1.5, lalu ganti secret `REFRESH_TOKEN`.
- **URL addon rahasia.** Siapa pun yang punya URL (termasuk `SECRET`) bisa memutar file Anda. Jangan dibagikan. Mengganti `SECRET` memutus akses lama.
- **Kuota bisa berubah.** Batas Apps Script dan Cloudflare yang dipakai di sini diverifikasi saat ini dan bisa berubah. Cek `Status` di sheet jika scan terasa macet.
- **Syarat layanan Cloudflare** soal mengalirkan video lewat Worker tidak saya verifikasi sampai tuntas. Ini pemakaian pribadi berskala kecil. Periksa sendiri jika trafik besar.

## Pengembangan / tes

```
npm test
```

Tes menjalankan `Code.gs` dengan layanan Google tiruan (Sheets, Drive, UrlFetch, Properties, Trigger) dan internet tiruan (TMDB, AniList, Cloudflare), lalu memasukkan hasilnya ke `worker.js`. Ini membuktikan logika dan alur data, **bukan** perilaku asli Google, TMDB, AniList, Cloudflare, atau Nuvio. Uji pertama sebenarnya adalah langkah "Cek pengaturan" dan scan pertama Anda.

Template xlsx dibuat ulang dari definisi di `Code.gs` dengan `python3 tools/make_template.py` (butuh `openpyxl`), supaya header sheet selalu sama dengan yang dipakai scanner.
