<p align="center">
  <img src="https://files.catbox.moe/l09mf0.png" width="120" alt="SazaBot" />
</p>
<h1 align="center">Saza-Bot Whatsapp</h1>
<p align="center">
  WhatsApp bot dengan <strong>@baileys</strong> — Support JS + TS, Bun + npm.
  <br/>Tinggal taruh file <code>.js</code> atau <code>.ts</code> → auto-loaded. Command langsung jalan.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/js-ESM-yellow" />
  <img src="https://img.shields.io/badge/ts-supported-blue" />
  <img src="https://img.shields.io/badge/npm-supported-red" />
  <img src="https://img.shields.io/badge/bun-supported-orange" />
  <img src="https://img.shields.io/badge/session-SQLite-green" />
  <img src="https://img.shields.io/badge/license-MIT-lightgrey" />
</p>

---
[`Here for English Readme!`](README.md) 

## 📜 Apa itu Saza?

**SAZA (Smart Assistant with Zero-delay Answer)** adalah bot WhatsApp lightweight dengan arsitektur _persistent connection_ dan _multi-layer caching_. Setelah koneksi awal terbentuk, metadata grup, resolusi identitas (LID → nomor) serta plugin di-cache di memori — sehingga respons pertama sudah cepat, dan pesan selanjutnya diproses hampir tanpa delay yang terasa.

<table align="center">
  <tr>
    <td align="center">
      <img src="assets/ping.jpeg" width="200" alt="SazaBot ping — response speed">
      <br>
      <sub><b>Fast Answer</b></sub>
    </td>
    <td align="center">
      <img src="assets/airich.jpeg" height="200" alt="SazaBot AI Rich">
      <br>
      <sub><b>Meta AI Style</b></sub>
    </td>
  </tr>
</table>

<img src='https://i.imgur.com/LyHic3i.gif' width="100%"/>


## ⚡ Dual Runtime: Bun + npm

Project ini berjalan di **Bun** dan **Node.js (npm)** tanpa perubahan kode sedikit pun. Backend SQLite otomatis mendeteksi runtime.

| | Bun | Node.js (npm) |
|---|---|---|
| **Perintah** | `bun --smol index.js` | `node index.js` |
| **SQLite** | `bun:sqlite` (bawaan) | `node:sqlite` di Node 22.5+, kalau tidak SQLite WASM, kalau tidak `better-sqlite3` |
| **Gambar** | `sharp` (ikut baileys), kalau tidak `ffmpeg` | sama |
| **Plugin TS** | ✅ Native — `.ts` langsung jalan | ⚠️ Butuh `tsx` |
| **RAM dasar** | ~10-20MB lebih rendah (JSC vs V8) | Sedikit lebih tinggi |
| **Startup** | ~500ms | ~2-3 detik |
| **Hot reload** | `bun --watch index.js` | Pakai `nodemon` |

```bash
# Node.js (npm | recommended)
npm install
node index.js
node index.js --memlog     # + log RAM

# Bun
bun install
bun --smol index.js        # --smol = GC lebih agresif
bun --smol index.js --memlog  # + tampilkan log RAM
```

### Flag CLI

| Flag | Deskripsi |
|------|-------------|
| `--smol` | (Bun only) GC lebih agresif, mengurangi peak RAM |
| `--memlog` | Tampilkan RSS/heap/external memory di startup & after connect |

---

## 📦 Install

### Environment

- **Node.js 18+** (disarankan) atau **Bun**
- **git** (untuk clone)

```bash
git clone <repo-url> sazabot
cd sazabot
npm install          # atau: bun install
npm run doctor       # lihat driver SQLite + backend gambar yang kepakai
nano config.json     # isi owner, nomor bot, nama
node index.js        # atau: bun --smol index.js
```

Bot otomatis bikin direktori `db/` waktu pertama kali startup. Scan QR code di terminal (atau pakai pairing code).

### Storage: empat driver, satu yang selalu bisa

SQLite satu-satunya bagian yang bisa bikin bot gagal boot, jadi rantai drivernya
eksplisit dan setiap kandidat diuji dengan query beneran sebelum dipakai:

| # | Driver | Butuh | Kapan menang |
|---|---|---|---|
| 1 | `bun:sqlite` | Bun | selalu di Bun |
| 2 | `node:sqlite` | Node **22.5+** | Node tanpa native addon |
| 3 | `node-sqlite3-wasm` | nggak ada — JS murni + WebAssembly | **semua kasus lain**: panel, Node 18/20, Termux, CPU tanpa prebuild |
| 4 | `better-sqlite3` | native module (opsional) | hanya kalau benar-benar bisa load |

> Dulu panel gagal dengan
> `[boot] koneksi error: Could not locate the bindings file` karena
> `better-sqlite3` terpasang tanpa binding `.node` dan nggak ada driver lain yang
> bisa buka database. `node-sqlite3-wasm` sekarang dependency biasa, jadi kondisi
> itu boot normal — dibuktikan `test/sqlite-drivers.test.js`, yang jalan dengan
> `node:sqlite` dan `better-sqlite3` sengaja dimatikan.

Masalah storage nggak lagi menyamar jadi error koneksi: `lib/storageCheck.js`
menguji tulis-baca database session **sebelum** socket dibuka, lalu berhenti
dengan pesan yang jelas alih-alih reconnect terus-menerus.

Database dibuat dengan rollback journal (`journal_mode = DELETE`), bukan WAL,
supaya folder `db/` yang ditulis di satu mesin bisa dibuka di mesin lain. Kalau
masih ada database WAL dari rilis lama:

```bash
npm run doctor -- --fix
```

| Env var | Fungsi |
|---|---|
| `SAZA_SQLITE_DRIVER` | Paksa satu driver: `bun` \| `node` \| `wasm` \| `better` |
| `SAZA_SQLITE_DISABLE` | Anggap driver tertentu hilang, mis. `node:sqlite,better-sqlite3` |
| `SAZA_IMAGE_BACKEND` | Paksa jalur gambar `ffmpeg` walau `sharp` ada |

Modul opsional lainnya:

| Kebutuhan | Pilihan pertama | Cadangan |
|---|---|---|
| Resize gambar & thumbnail | `sharp` | `ffmpeg` → thumbnail dilewati |
| Sticker, konversi audio | `ffmpeg` | tidak ada (ffmpeg wajib) |

### Termux / Android

```bash
pkg install nodejs-lts git ffmpeg
cd ~ && git clone <repo-url> sazabot && cd sazabot
npm install --omit=optional     # lewati better-sqlite3 + sharp (nggak bisa build di sini)
npm run doctor                  # harusnya: node-sqlite3-wasm + backend ffmpeg
node index.js
```

### Panel / Pterodactyl

Panel cuma kasih **Start** dan **Stop** — tanpa shell. Itu sudah cukup:

| Setting egg | Nilai |
|---|---|
| Install step | `npm install` (tanpa flag, tanpa command lain) |
| Start command | `npm start` |
| Image Node | 18+ — 18, 20, 22, 24, 26 semua jalan |
| Paket sistem | `ffmpeg` — tambahkan `apt-get install -y ffmpeg` di install step egg. Sticker dan konversi media butuh itu; bot tetap boot tanpa itu dan memberi tahu. |

Repo ini sengaja **tanpa `postinstall` / `prepare` / `rebuild`**, dan nggak ada
native module yang wajib saat runtime, jadi install biasa sudah cukup.

> **Dari salinan lama?** Kalau install gagal dengan
> `npm error Unknown cli flag: --build-from-source`, container itu masih menyimpan
> `package.json` lama yang punya script `postinstall`. Hapus `node_modules`,
> `package-lock.json`, `package.json`, lalu re-clone (atau jalankan ulang reinstall
> dari egg). Repo sekarang sama sekali nggak punya install script.

Diagnosa tanpa shell: `npm start` mencetak `storage: <driver> ok` sebelum
menyentuh WhatsApp, dan menolak jalan dengan alasan yang jelas daripada
reconnect terus-menerus.

### Native module opsional

`sharp` ikut sebagai dependency baileys; `better-sqlite3` **tidak** didaftarkan
sama sekali. Dua-duanya opsional saat runtime:

| Kebutuhan | Dipakai kalau ada | Cadangan |
|---|---|---|
| SQLite | `bun:sqlite`, `node:sqlite`, `better-sqlite3` | `node-sqlite3-wasm` (selalu terpasang) |
| Resize gambar & thumbnail | `sharp` | `ffmpeg` |

Mau versi native yang lebih cepat di mesin sendiri? Pasang manual — nggak ada yang
rusak kalau tidak:

```bash
npm i better-sqlite3        # SQLite lebih cepat, butuh toolchain atau binary prebuilt
```

### Termux / Android

```bash
pkg install nodejs-lts git ffmpeg
cd ~ && git clone <repo-url> sazabot && cd sazabot
npm install --ignore-scripts   # sharp nggak punya build Android; bot pakai ffmpeg
node index.js
```

Bun belum punya build Android, jadi di Termux pakai **Node** (`node index.js`,
bukan `bun index.js`) dan tetap pakai plugin `.js` — plugin `.ts` butuh `tsx`.

### Ganti Runtime

```bash
# Bun → Node.js (npm)
rm bun.lock && npm install && npm start

# Node.js → Bun
rm package-lock.json && bun install && bun index.js
```

---

## 📖 Dokumentasi

| Dokumen | Deskripsi |
|-----|-------------|
| [`docs/id/creating-plugins.md`](docs/id/creating-plugins.md) | Panduan lengkap plugin — referensi context, kirim pesan, resolusi target, integrasi premium, before hooks, hot-reload |
| [`docs/id/airich-builder.md`](docs/id/airich-builder.md) | **AIRich** — builder rich response ala Meta AI. Format teks, code block dengan syntax highlighting, tabel, gambar, video, produk, reels, suggestions, source citations. Fluent API. |
| [`docs/id/message-inspection.md`](docs/id/message-inspection.md) | Inspeksi dan replay payload mentah — `.rawmsg`, `.runraw`, annotation `.rstc`, tema grup `.tema`, gate view-once `.rvo` |

---

## 📋 Config — `config.json`

Edit `config.json` sebelum pertama kali menjalankan. Semua field:

| Field | Tipe | Wajib | Deskripsi |
|-------|------|----------|-------------|
| `name` | string | Ya | Nama tampilan bot |
| `owner` | string | **Ya** | Nomor WhatsApp kamu — dapat akses penuh ke command owner. Tanpa `+`, tanpa spasi (contoh: `6289876543210`) |
| `bot` | string | Untuk pairing | Nomor HP bot. Dipakai untuk pairing code + deteksi owner. |
| `prefix` | string | Tidak | Awalan command, default `.` |
| `status` | string | Tidak | `public` (default) — semua chat. `ponly` — private saja. `gonly` — grup saja. `self` — hanya owner+bot. |
| `autoread` | string | Tidak | `enable` (default) — otomatis tandai pesan sudah dibaca. `disable` — biarkan belum dibaca. |
| `loginMethod` | string | Tidak | `qr` (default) — scan QR di terminal. `pairs` — kode 8 digit di aplikasi WhatsApp. |
| `pairscode` | string | Tidak | Kode kustom untuk pairing (default `SAZA-SAZA`). Hanya dipakai jika `loginMethod` = `pairs`. |
| `markdown` | boolean | Tidak | `true` (default) — WhatsApp merender `*tebal*` `_miring_` secara native. |

**Contoh:**
```json
{
  "name": "MyBot",
  "bot": "6281234567890",
  "owner": "6289876543210",
  "prefix": ".",
  "status": "public",
  "autoread": "enable",
  "loginMethod": "qr",
  "pairscode": "SAZA-SAZA",
  "markdown": true
}
```

### Metode Login

**QR Code** (default):
```
[boot] scan QR code di bawah:
▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄
█ ▄▄▄▄▄ █ ▀▀▄ ██▄██ ▄▄▄▄▄ █
█ █   █ ███ ▄▄ ▄  █ █   █ █
█ █▄▄▄█ █ ▄▄ █▄▄███ █▄▄▄█ █
█▄▄▄▄▄▄▄█ █ ▀ █▄▀ █▄▄▄▄▄▄▄█
█   ██ ▄█   █▄▄█▀ ▄▄ ▄█▀  █
██▀▀▀██▄▄▄▀█▄▀█ ▄█▄ ▄▄ █▀▄█
██▄▀█▄▄▄ █ █  █▀  ▀ ▄█▄█▄ █
█▄▄ ▀ ▀▄▄▄▄▄  █▄ ▄ █ ▄█▄▀ █
█▄▄▄██▄▄▄▀▄█ ▀██  ▄▄▄  ▀ ▄█
█ ▄▄▄▄▄ █▀▄█▄█▄▀▀ █▄█ ▀▄▀ █
█ █   █ ██  ▀ ██▄▄▄▄  ▄▄ ██
█ █▄▄▄█ █  ▀▄ ▄ █▄▄█▀  █▄▄█
█▄▄▄▄▄▄▄█▄▄▄▄████▄▄▄██▄██▄█
...
```
WhatsApp → Setelan → Perangkat Tertaut → Tautkan Perangkat → scan.

**Pairing Code:**
```
[boot] pairing code: SAZA-SAZA
[boot] masukkan kode ini di WhatsApp → Perangkat Tertaut
```

> **Akun passkey:** sebagian nomor mewajibkan passkey WebAuthn, bukan QR. Baileys belum mendukung passkey linking. Kalau QR kedua muncul setelah scan pertama, bot mencetak pemberitahuan — pakai **Drx-Bot** atau **SAZA-Bot-Go**, yang sudah punya bridge passkey + extension [Session-Helper](https://github.com/DranxX/Session-Helper).

---

## 📋 Command

| Command | Kategori | Deskripsi |
|---------|----------|-------------|
| `.ping` | utility | Kecepatan, CPU, RAM |
| `.menu` / `.help` | info | Daftar command per kategori |
| `.profile` | info | Status premium + kredit kamu |
| `.msgbuild` / `.airich` | info | Inspeksi message builder |
| `$ <command>` | owner | Execute terminal commands (owner only) |
| `.set <public\|self\|ponly\|gonly>` | owner | Ubah mode status |
| `.setp <prefix>` / `.setprefix` | owner | Ubah prefix command |
| `.ban <target> [durasi]` | owner | Ban user (d/m/j/h, default permanen) |
| `.unban <target>` | owner | Unban user |
| `.listban` / `.banlist` | owner | Tampilkan semua user yang di-ban |
| `.addprem <target> [durasi]` | owner | Tambah user premium |
| `.delprem <target>` | owner | Hapus user premium |
| `.listprem` | owner | Tampilkan semua user premium |
| `.hello` / `.hi` | info | Demo plugin TypeScript |
| `.s` / `.toimg` / `.togif` / `.tovid` | sticker | Konversi gambar/video/GIF ↔ sticker (termasuk Lottie dan sound sticker) |
| `.rstc [nomor\|all]` | utility | React pesan pakai sticker tersimpan (sticker annotation) |
| `.rstc --set` / `add` / `--reset` | utility | Owner: menyusun, menambah, atau menghapus set sticker |
| `.rvo` / `.reveal` / `.resend` | owner | Kirim ulang media yang di-reply, termasuk view-once (butuh session kelas phone) |
| `.tema <warna\|#hex>` / `bubble` / `reset` | group | Beta: ubah wallpaper dan skema bubble grup (admin grup) |
| `.rawmsg` | owner | Dump payload mentah pesan yang di-reply beserta pasangannya |
| `.runraw [nomor]` | owner | Kirim ulang hasil `.rawmsg`, termasuk bundle (live photo, HD, album) |
| `.dbcheck` / `.dbstatus` | owner | Kesehatan database: ukuran, tabel, baris, journal mode, integrity check, driver SQLite yang aktif |

`<prefix>help <command>` menampilkan detail satu command (kategori, alias, cara pakai).

### Inspeksi dan replay pesan

Live photo itu satu image plus satu video berasosiasi, upload HD itu parent SD
plus anak HD, dan album itu container plus satu pesan per item. Dump JSON biasa
kehilangan separuh informasinya, jadi bot meng-index setiap anak berasosiasi yang
masuk dan menyimpannya di `db/media/associated.db`:

```
.rawmsg          → dump JSON (root + anak + annotation)
.runraw          → kirim ulang seluruh bundle, ID parent ditulis ulang
.runraw 2        → kirim payload kedua saja
```

Detail tabel association, layout penyimpanan, dan batasannya ada di
[`docs/id/message-inspection.md`](docs/id/message-inspection.md).

---

### Format Log

Pesan ditandai berdasarkan tipe di konsol:

| Tag | Tipe Pesan | Mengeksekusi Command? |
|-----|-------------|---------------------|
| `[msg]` | Teks percakapan / extended text | ✅ Ya |
| `[react]` | Reaction emoji (🍥) | ❌ Dilewati |
| `[sticker]` | Stiker | ❌ Dilewati |
| `[img]` | Gambar dengan caption | ✅ Ya (caption) |
| `[vid]` | Video dengan caption | ✅ Ya (caption) |
| `[audio]` | Voice note | ❌ Dilewati |
| `[doc]` | Dokumen dengan caption | ✅ Ya (caption) |
| `[self]` | Pesan dari HP bot sendiri | ❌ Tanpa eksekusi command |

---

### Sistem Ban (`lib/banStore.js`)

Berbasis SQLite dengan pencocokan multi-alias (JID + LID + nomor HP). Ban kedaluwarsa otomatis dibersihkan saat dibaca.

**Command:** `.ban @user [durasi]` \| `.unban @user` \| `.listban`

```text
.ban @user 1j       → ban selama 1 jam
.ban @user 30m      → ban selama 30 menit
.ban @user 7h       → ban selama 7 hari
.ban @user          → ban permanen
.unban @user        → hapus ban
```

Target melalui: reply pesan user, mention `@user`, atau ketik nomornya langsung.

### Sistem Premium (`lib/premiumStore.js`)

Berbasis SQLite dengan 10 kredit/bulan. Kredit otomatis reset saat pertama diakses setelah batas bulan (lazy reset — tanpa cron). Pencocokan multi-alias.

**Command:** `.addprem @user [durasi]` \| `.delprem @user` \| `.listprem`

```text
.addprem @user 30h  → premium 30 hari, 10 kredit
.addprem @user      → premium permanen
.listprem           → tampilkan semua user premium dengan kredit
```
---

### Manajemen Session (`lib/sqlite-auth.js`)

- Session disimpan di `db/session/session.db` (SQLite, satu file)
- Saat logout: otomatis bersihkan session, reconnect, tampilkan QR baru
- **Bad MAC recovery:** Jika kunci enkripsi corrupt (Bad MAC error), bot otomatis clear session & tampilkan QR baru — tanpa restart manual
- Exponential backoff: 3dtk → 6dtk → 12dtk → ... → maks 60dtk
- Reconnect di-debounce: mencegah duplikasi loop reconnect
- File WAL + SHM otomatis dibersihkan saat session di-reset

---

## 💾 RAM & Performa

Baileys (library WhatsApp Web) mendominasi memori di ~80-150MB terlepas dari runtime. Keunggulan Bun:

| Aspek | Penghematan |
|------|---------|
| Baseline JSC vs V8 | ~10-20MB lebih rendah |
| `bun:sqlite` vs `better-sqlite3` | Tanpa overhead native addon |
| Flag `--smol` | GC lebih agresif, peak lebih rendah |
| `generateHighQualityLinkPreview: false` | Hindari loading dependency pemrosesan gambar |

Untuk kebanyakan bot, perbedaan RAM tidak terlalu besar karena state kripto Baileys adalah bottleneck. Keunggulan utama Bun adalah **kecepatan startup** (~500ms vs 2-3 detik) dan **dukungan TS native**.

---

## 📁 Struktur Direktori

```
template-jsts-bun/
├── index.js                 # Entry point — connect, reconnect, message loop
├── handler.js               # Pipeline pesan — dispatch command, cek ban
├── config.json              # Pengaturan bot
├── package.json             # Script dual Bun + npm
├── README.md
│
├── db/                      # Database SQLite (auto-created)
│   ├── session/session.db   # Session multi-device WhatsApp
│   ├── banned/banned.db     # Daftar banned
│   └── premium/premium.db   # Pengguna premium
│
├── lib/
│   ├── sqlite.js            # Wrapper SQLite — auto deteksi Bun/Node
│   ├── sqlite-auth.js       # Auth state Baileys via SQLite
│   ├── messages.js          # Parser pesan + helper (.reply/.react/.delete)
│   ├── messageBuilder.js    # Builder pesan interaktif
│   ├── pluginLoader.js      # Scanner JS+TS + hot-reload chokidar
│   ├── config.js            # Loader & simpan config
│   ├── banStore.js          # Sistem ban (SQLite)
│   └── premiumStore.js      # Sistem premium (SQLite)
│
└── plugins/
    ├── hello.ts             # Demo plugin TypeScript
    ├── utility-ping.js      # .ping .stats .status
    ├── info-menu.js         # .menu .help
    ├── info-profile.js      # .profile
    ├── info-msgbuild.js     # .msgbuild .airich
    ├── owner-ban.js         # .ban .unban .listban
    ├── owner-premium.js     # .addprem .delprem .listprem
    ├── owner-exec.js        # $ (shell exec, owner only)
    ├── owner-set.js         # .set (mode status)
    ├── owner-setprefix.js   # .setp .setprefix
    └── hidden-autorespon.js # Auto-react (before hook)
```

---

## 🏗 Arsitektur

### Alur Startup

```
start()
  ├── loadAllPlugins()          → scan plugins/*.js + plugins/*.ts
  ├── watchPlugins()            → hot-reload chokidar (add/change/unlink)
  └── connect()
        ├── fetchLatestBaileysVersion()   → versi protokol
        ├── useSQLiteAuthState()          → session dari db/session/
        ├── makeWASocket()                → socket Baileys v7 WhatsApp Web
        │     ├── makeCacheableSignalKeyStore()  → kompat Bun (kunci async)
        │     └── generateHighQualityLinkPreview: false  → hemat RAM
        └── sock.ev handler
              ├── connection.update  → QR, loggedOut, reconnect
              ├── messages.upsert    → Messages() → msgHandler()
              ├── messages.update    → (internal)
              └── call               → auto-tolak
```

### Pipeline Pesan

```
Pesan masuk (messages.upsert, type: notify)
  │
  ├── Lewati jika >60 detik, status@broadcast, atau tidak ada remoteJid
  ├── Buka wrappers ephemeral / viewOnce / documentWithCaption
  └── Wrapper Messages()
        ├── Resolve pengirim (participantAlt untuk grup, LID→phone)
        ├── Ekstrak teks / caption / konten reaction
        ├── Bangun quoted message jika ada
        └── Pasang helper .reply() .react() .delete()
              │
              ▼
        msgHandler()
          ├── Filter status (public / ponly / gonly / self)
          ├── Resolusi LID → phone (di-cache)
          ├── Deteksi owner (fromMe || cocok nomor)
          ├── Cek ban (silent drop jika dibanned)
          ├── Jalankan semua before() hooks plugin
          ├── Deteksi prefix (prefix atau "$ " untuk owner)
          ├── Pencarian plugin
          ├── Guard konkurensi AI (jika category: ai)
          └── Eksekusi plugin.handler(message, ctx)
```


<img src='https://i.imgur.com/LyHic3i.gif' width="100%"/>



## 📄 Lisensi & Kredit

MIT — Bebas untuk penggunaan pribadi & komersial. Base dibuat oleh **[@DranxX](https://github.com/DranXX)** dengan kontributor **[@RizzyFuzz](https://github.com/rizzbrew)**.

Didukung oleh [Baileys](https://github.com/WhiskeySockets/Baileys) v7 · SQLite via `bun:sqlite` / `node:sqlite` / `node-sqlite3-wasm` (WASM, tanpa build native)
