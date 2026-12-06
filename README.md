<p align="center">
  <img src="https://files.catbox.moe/l09mf0.png" width="120" alt="SazaBot" />
</p>
<h1 align="center">Saza-Bot Whatsapp</h1>
<p align="center">
  WhatsApp bot powered by <strong>@baileys</strong> — Supports JS + TS, Bun + npm.
  <br/>Just drop a <code>.js</code> or <code>.ts</code> file → auto-loaded. Commands work instantly.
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
[`Versi Bahasa Indonesia`](README_ID.md)

## 📜 What is Saza?

**SAZA (Smart Assistant with Zero-delay Answer)** is a lightweight WhatsApp bot built on a _persistent connection_ and _multi-layer caching_ architecture. Once the initial connection is established, group metadata, identity resolution (LID → phone number), and plugins are cached in memory — so the first response is already fast, and subsequent messages are processed with almost no perceptible delay.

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

This project runs on **Bun** and **Node.js (npm)** with zero code changes. The SQLite backend auto-detects the runtime.

| | Bun | Node.js (npm) |
|---|---|---|
| **Command** | `bun --smol index.js` | `node index.js` |
| **SQLite** | `bun:sqlite` (built-in) | `node:sqlite` on Node 22.5+, else SQLite WASM, else `better-sqlite3` |
| **Images** | `sharp` (ships with baileys), else `ffmpeg` | same |
| **TS Plugins** | ✅ Native — `.ts` works directly | ⚠️ Requires `tsx` |
| **Base RAM** | ~10-20MB lower (JSC vs V8) | Slightly higher |
| **Startup** | ~500ms | ~2-3 seconds |
| **Hot reload** | `bun --watch index.js` | Use `nodemon` |

```bash
# Node.js (npm | recommended)
npm install
node index.js
node index.js --memlog     # + RAM logging

# Bun
bun install
bun --smol index.js        # --smol = more aggressive GC
bun --smol index.js --memlog  # + RAM logging
```

### CLI Flags

| Flag | Description |
|------|-------------|
| `--smol` | (Bun only) More aggressive GC, lower peak RAM |
| `--memlog` | Show RSS/heap/external memory at startup & after connect |

---

## 📦 Install

### Environment

- **Node.js 18+** (recommended) or **Bun** — on Node, **22.5+** gives you the
  built-in `node:sqlite` driver, so no native module is required at all
- **git** (for cloning)
- **ffmpeg + ffprobe** on `PATH` — used by the sticker/audio commands and as the
  image fallback when `sharp` is unavailable

```bash
git clone <repo-url> sazabot
cd sazabot
npm install          # or: bun install
npm run doctor       # tells you which SQLite driver and image backend you got
nano config.json     # fill in owner, bot number, name
node index.js        # or: bun --smol index.js
```

The bot auto-creates the `db/` directory on first startup. Scan the QR code in the terminal (or use a pairing code).

### Storage: four drivers, one that always works

SQLite is the only thing that could previously stop the bot from booting, so the
driver chain is explicit and each candidate is verified with a real query before
it is accepted:

| # | Driver | Needs | When it wins |
|---|---|---|---|
| 1 | `bun:sqlite` | Bun | Bun always |
| 2 | `node:sqlite` | Node **22.5+** | Node without a native addon |
| 3 | `node-sqlite3-wasm` | nothing — pure JS + WebAssembly | **every other case**: panels, Node 18/20, Termux, CPUs without prebuilds |
| 4 | `better-sqlite3` | compiled/optional native module | only when it really loads |

> A panel used to fail with
> `[boot] koneksi error: Could not locate the bindings file` because
> `better-sqlite3` was installed without its `.node` binding and nothing else
> could open the database. `node-sqlite3-wasm` ships as a normal dependency, so
> that state now boots fine — proven by `test/sqlite-drivers.test.js`, which runs
> with `node:sqlite` and `better-sqlite3` deliberately disabled.

Storage problems no longer masquerade as connection errors: `lib/storageCheck.js`
proves the session database can be written and read **before** the socket opens,
and exits with an actionable message instead of reconnecting forever.

Databases are created with the rollback journal (`journal_mode = DELETE`), not
WAL, so a `db/` folder written on one machine opens on any other. If you already
have a WAL database from an older release:

```bash
npm run doctor -- --fix
```

| Env var | Purpose |
|---|---|
| `SAZA_SQLITE_DRIVER` | Force one driver: `bun` \| `node` \| `wasm` \| `better` |
| `SAZA_SQLITE_DISABLE` | Pretend drivers are missing, e.g. `node:sqlite,better-sqlite3` |
| `SAZA_IMAGE_BACKEND` | Force `ffmpeg` image work even when `sharp` exists |

Other optional modules:

| Need | First choice | Fallback |
|---|---|---|
| Image resize & thumbnails | `sharp` | `ffmpeg` → no thumbnails |
| Stickers, audio conversion | `ffmpeg` | none (ffmpeg is required) |

### Termux / Android

```bash
pkg install nodejs-lts git ffmpeg
cd ~ && git clone <repo-url> sazabot && cd sazabot
npm install --omit=optional     # skips better-sqlite3 + sharp (cannot build here)
npm run doctor                  # expect: node-sqlite3-wasm + ffmpeg backend
node index.js
```

### Panel / Pterodactyl

A panel gives you **Start** and **Stop** — no shell. That is all this bot needs:

| Egg setting | Value |
|---|---|
| Install step | `npm install` (no flags, nothing else) |
| Start command | `npm start` |
| Node image | anything 18+ — 18, 20, 22, 24, 26 all work |
| System package | `ffmpeg` — add `apt-get install -y ffmpeg` to the egg's install step. Stickers and media conversion need it; the bot still boots without it and says so. |

The repo deliberately has **no `postinstall` / `prepare` / `rebuild` script**, and
no native module is required at runtime, so a plain install is the whole setup.

> **Coming from an older copy?** If the install step fails with
> `npm error Unknown cli flag: --build-from-source`, that container still has the
> old `package.json` with a `postinstall` script. Delete `node_modules`,
> `package-lock.json` and `package.json`, then re-clone (or re-run the egg's
> reinstall). The current repo has no install scripts at all.

Diagnostics without a shell: `npm start` prints `storage: <driver> ok` before it
touches WhatsApp, and refuses to start with a readable reason instead of
reconnecting forever.

### Optional native modules

`sharp` arrives as a dependency of baileys; `better-sqlite3` is **not** listed at
all. Both are optional at runtime:

| Need | Used when available | Fallback |
|---|---|---|
| SQLite | `bun:sqlite`, `node:sqlite`, `better-sqlite3` | `node-sqlite3-wasm` (always installed) |
| Image resize & thumbnails | `sharp` | `ffmpeg` |

Want the native speed-ups on a box you control? Install them by hand — nothing
breaks if you do not:

```bash
npm i better-sqlite3        # faster SQLite, needs a toolchain or a prebuilt binary
```

### Termux / Android

```bash
pkg install nodejs-lts git ffmpeg
cd ~ && git clone <repo-url> sazabot && cd sazabot
npm install --ignore-scripts   # sharp has no Android build; the bot uses ffmpeg instead
node index.js
```

Bun has no Android build, so on Termux use **Node** (`node index.js`, not
`bun index.js`) and keep `.js` plugins — `.ts` plugins need `tsx`.

Set `SAZA_IMAGE_BACKEND=ffmpeg` if you want to force the ffmpeg image path even
where `sharp` is installed (useful for debugging).

### Switching Runtimes

```bash
# Bun → Node.js (npm)
rm bun.lock && npm install && npm start

# Node.js → Bun
rm package-lock.json && bun install && bun index.js
```

---

## 📖 Documentation

| Document | Description |
|-----|-------------|
| [`docs/eng/creating-plugins.md`](docs/eng/creating-plugins.md) | Complete plugin guide — context reference, sending messages, target resolution, premium integration, before hooks, hot-reload |
| [`docs/eng/airich-builder.md`](docs/eng/airich-builder.md) | **AIRich** — Meta AI-style rich response builder. Text formatting, code blocks with syntax highlighting, tables, images, video, products, reels, suggestions, source citations. Fluent API. |
| [`docs/eng/message-inspection.md`](docs/eng/message-inspection.md) | Raw payload inspection and replay — `.rawmsg`, `.runraw`, `.rstc` annotations, `.tema` group theme, `.rvo` view-once gate |

---

## 📋 Config — `config.json`

Edit `config.json` before the first run. All fields:

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `name` | string | Yes | Bot display name |
| `owner` | string | **Yes** | Your WhatsApp number — gets full access to owner commands. No `+`, no spaces (e.g. `6289876543210`) |
| `bot` | string | For pairing | Bot phone number. Used for pairing code + owner detection. |
| `prefix` | string | No | Command prefix, default `.` |
| `status` | string | No | `public` (default) — all chats. `ponly` — private only. `gonly` — groups only. `self` — owner+bot only. |
| `autoread` | string | No | `enable` (default) — auto mark messages as read. `disable` — leave unread. |
| `loginMethod` | string | No | `qr` (default) — scan QR in terminal. `pairs` — 8-digit code in WhatsApp app. |
| `pairscode` | string | No | Custom code for pairing (default `SAZA-SAZA`). Only used when `loginMethod` = `pairs`. |
| `markdown` | boolean | No | `true` (default) — WhatsApp natively renders `*bold*` `_italic_`. |

**Example:**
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

### Login Methods

**QR Code** (default):
```
[boot] scan the QR code below:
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
WhatsApp → Settings → Linked Devices → Link a Device → scan.

> **Passkey accounts:** some numbers require a WebAuthn passkey instead of a QR. Baileys does not support passkey linking yet. If a second QR appears right after the first scan, the bot prints a notice — use **Drx-Bot** or **SAZA-Bot-Go**, which ship a passkey bridge and the [shared Session-Helper extension](https://github.com/DranxX/Session-Helper).

**Session compatibility:** `db/session/session.db` uses Baileys' own auth schema. It cannot read the whatsmeow database used by Drx-Bot / SAZA-Bot-Go (`db/session/template-session.db`), so this bot needs its own login.

**Pairing Code:**
```
[boot] pairing code: SAZA-SAZA
[boot] enter this code in WhatsApp → Linked Devices
```
---

## 📋 Commands

| Command | Category | Description |
|---------|----------|-------------|
| `.ping` | utility | Speed, CPU, RAM |
| `.menu` / `.help` | info | Command list by category |
| `.profile` | info | Your premium status + credits |
| `.msgbuild` / `.airich` | info | Inspect message builder |
| `$ <command>` | owner | Execute terminal commands (owner only) |
| `.set <public\|self\|ponly\|gonly>` | owner | Change status mode |
| `.setp <prefix>` / `.setprefix` | owner | Change command prefix |
| `.ban <target> [duration]` | owner | Ban user (d/h/m/days, default permanent) |
| `.unban <target>` | owner | Unban user |
| `.listban` / `.banlist` | owner | Show all banned users |
| `.addprem <target> [duration]` | owner | Add premium user |
| `.delprem <target>` | owner | Remove premium user |
| `.listprem` | owner | Show all premium users |
| `.hello` / `.hi` | info | TypeScript plugin demo |
| `.s` / `.toimg` / `.togif` / `.tovid` | sticker | Image/video/GIF ↔ sticker conversions (Lottie and sound stickers included) |
| `.rstc [nomor\|all]` | utility | React to a message with a saved sticker (sticker annotation) |
| `.rstc --set` / `add` / `--reset` | utility | Owner: build, extend or clear the sticker set |
| `.rvo` / `.reveal` / `.resend` | owner | Re-send quoted media, including view-once (needs a phone-class session) |
| `.tema <warna\|#hex>` / `bubble` / `reset` | group | Beta: change a group's wallpaper and bubble scheme (group admin) |
| `.rawmsg` | owner | Dump the raw payload of a replied message plus its associated children |
| `.runraw [nomor]` | owner | Re-send a `.rawmsg` dump, bundle included (live photo, HD, album) |
| `.dbcheck` / `.dbstatus` | owner | Database health: size, tables, rows, journal mode, integrity check, active SQLite driver |

`<prefix>help <command>` prints one command in detail (category, aliases, usage).

### Message inspection and replay

A live photo is an image plus an associated video message, an HD upload is an SD
parent plus an HD child, and an album is a container plus one message per item. A
plain JSON dump loses half of that, so the bot indexes every associated child it
receives and persists the index in `db/media/associated.db`:

```
.rawmsg          → JSON dump (root + children + annotations)
.runraw          → replay the whole bundle, rewriting parent IDs
.runraw 2        → replay only the second payload
```

See [`docs/eng/message-inspection.md`](docs/eng/message-inspection.md) for the
association table, storage layout and known limits, or
[`docs/id/message-inspection.md`](docs/id/message-inspection.md) for Indonesian.

---

### Log Format

Messages are tagged by type in the console:

| Tag | Message Type | Executes Command? |
|-----|-------------|---------------------|
| `[msg]` | Conversation / extended text | ✅ Yes |
| `[react]` | Reaction emoji (🍥) | ❌ Skipped |
| `[sticker]` | Sticker | ❌ Skipped |
| `[img]` | Image with caption | ✅ Yes (caption) |
| `[vid]` | Video with caption | ✅ Yes (caption) |
| `[audio]` | Voice note | ❌ Skipped |
| `[doc]` | Document with caption | ✅ Yes (caption) |
| `[self]` | Message from bot's own phone | ❌ No command execution |

---

### Ban System (`lib/banStore.js`)

SQLite-based with multi-alias matching (JID + LID + phone number). Expired bans auto-cleaned on read.

**Commands:** `.ban @user [duration]` \| `.unban @user` \| `.listban`

```text
.ban @user 1h       → ban for 1 hour
.ban @user 30m      → ban for 30 minutes
.ban @user 7d       → ban for 7 days
.ban @user          → permanent ban
.unban @user        → remove ban
```

Target via: reply to user's message, `@user` mention, or type their number directly.

### Premium System (`lib/premiumStore.js`)

SQLite-based with 10 credits/month. Credits auto-reset on first access after the monthly boundary (lazy reset — no cron). Multi-alias matching.

**Commands:** `.addprem @user [duration]` \| `.delprem @user` \| `.listprem`

```text
.addprem @user 30d  → premium 30 days, 10 credits
.addprem @user      → permanent premium
.listprem           → show all premium users with credits
```
---

### Session Management (`lib/sqlite-auth.js`)

- Session stored in `db/session/session.db` (SQLite, single file)
- On logout: auto-clear session, reconnect, show new QR
- **Bad MAC recovery:** If encryption keys are corrupted (Bad MAC error), the bot auto-clears the session & shows a new QR — no manual restart needed
- Exponential backoff: 3s → 6s → 12s → ... → max 60s
- Reconnect debounced: prevents duplicate reconnect loops
- WAL + SHM files auto-cleaned on session reset

---

## 💾 RAM & Performance

Baileys (WhatsApp Web library) dominates memory at ~80-150MB regardless of runtime. Bun's advantages:

| Aspect | Savings |
|------|---------|
| Baseline JSC vs V8 | ~10-20MB lower |
| `bun:sqlite` vs `better-sqlite3` | No native addon overhead |
| `--smol` flag | More aggressive GC, lower peak |
| `generateHighQualityLinkPreview: false` | Avoids loading image processing deps |

For most bots, the RAM difference is marginal since Baileys' crypto state is the bottleneck. Bun's main advantages are **startup speed** (~500ms vs 2-3 seconds) and **native TS support**.

---

## 📁 Directory Structure

```
template-jsts-bun/
├── index.js                 # Entry point — connect, reconnect, message loop
├── handler.js               # Message pipeline — command dispatch, ban check
├── config.json              # Bot settings
├── package.json             # Dual Bun + npm scripts
├── README.md
│
├── db/                      # SQLite databases (auto-created)
│   ├── session/session.db   # WhatsApp multi-device session
│   ├── banned/banned.db     # Banned users list
│   └── premium/premium.db   # Premium users
│
├── lib/
│   ├── sqlite.js            # SQLite wrapper — auto-detect Bun/Node
│   ├── sqlite-auth.js       # Baileys auth state via SQLite
│   ├── messages.js          # Message parser + helpers (.reply/.react/.delete)
│   ├── messageBuilder.js    # Interactive message builder
│   ├── pluginLoader.js      # JS+TS scanner + chokidar hot-reload
│   ├── config.js            # Config loader & saver
│   ├── banStore.js          # Ban system (SQLite)
│   └── premiumStore.js      # Premium system (SQLite)
│
└── plugins/
    ├── hello.ts             # TypeScript plugin demo
    ├── utility-ping.js      # .ping .stats .status
    ├── info-menu.js         # .menu .help
    ├── info-profile.js      # .profile
    ├── info-msgbuild.js     # .msgbuild .airich
    ├── owner-ban.js         # .ban .unban .listban
    ├── owner-premium.js     # .addprem .delprem .listprem
    ├── owner-exec.js        # $ (shell exec, owner only)
    ├── owner-set.js         # .set (status mode)
    ├── owner-setprefix.js   # .setp .setprefix
    └── hidden-autorespon.js # Auto-react (before hook)
```

---

## 🏗 Architecture

### Startup Flow

```
start()
  ├── loadAllPlugins()          → scan plugins/*.js + plugins/*.ts
  ├── watchPlugins()            → chokidar hot-reload (add/change/unlink)
  └── connect()
        ├── fetchLatestBaileysVersion()   → protocol version
        ├── useSQLiteAuthState()          → session from db/session/
        ├── makeWASocket()                → Baileys v7 WhatsApp Web socket
        │     ├── makeCacheableSignalKeyStore()  → Bun compat (async keys)
        │     └── generateHighQualityLinkPreview: false  → save RAM
        └── sock.ev handler
              ├── connection.update  → QR, loggedOut, reconnect
              ├── messages.upsert    → Messages() → msgHandler()
              ├── messages.update    → (internal)
              └── call               → auto-reject
```

### Message Pipeline

```
Incoming message (messages.upsert, type: notify)
  │
  ├── Skip if >60s old, status@broadcast, or no remoteJid
  ├── Unwrap ephemeral / viewOnce / documentWithCaption wrappers
  └── Messages() wrapper
        ├── Resolve sender (participantAlt for groups, LID→phone)
        ├── Extract text / caption / reaction content
        ├── Build quoted message if present
        └── Attach .reply() .react() .delete() helpers
              │
              ▼
        msgHandler()
          ├── Status filter (public / ponly / gonly / self)
          ├── LID → phone resolution (cached)
          ├── Owner detection (fromMe || number match)
          ├── Ban check (silent drop if banned)
          ├── Run all plugin before() hooks
          ├── Prefix detection (prefix or "$ " for owner)
          ├── Plugin lookup
          ├── AI concurrency guard (if category: ai)
          └── Execute plugin.handler(message, ctx)
```
<img src='https://i.imgur.com/LyHic3i.gif' width="100%"/>


## 📄 License

MIT — Free for personal & commercial use. Base built by **[@DranxX](https://github.com/DranXX)** and with contribution **[@RizzyFuzz](https://github.com/rizzbrew)**.

Powered by [Baileys](https://github.com/WhiskeySockets/Baileys) v7 · SQLite via `bun:sqlite` / `node:sqlite` / `node-sqlite3-wasm` (WASM, no native build)