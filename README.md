<p align="center">
  <img src="https://capsule-render.vercel.app/api?type=waving&color=0:020c1b,50:0077b6,100:00e5ff&height=230&section=header&text=ArchiveTune%20Scraper&fontSize=52&fontColor=ffffff&animation=fadeIn&fontAlignY=36&desc=Node.js%20ESM%20%C2%B7%20InnerTube%20%C2%B7%20Direct%20Audio%20Streams&descAlignY=56&descSize=17" alt="ArchiveTune Scraper" />
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Node.js-%3E%3D18-020c1b?style=for-the-badge&logo=node.js&logoColor=00e5ff" alt="Node.js" />
  <img src="https://img.shields.io/badge/ESM-module-0077b6?style=for-the-badge" alt="ESM" />
  <img src="https://img.shields.io/badge/dependencies-0-00b4d8?style=for-the-badge" alt="Zero dependencies" />
  <img src="https://img.shields.io/badge/YouTube-Music-00e5ff?style=for-the-badge&logo=youtube&logoColor=020c1b" alt="YouTube Music" />
  <img src="https://img.shields.io/badge/License-MIT-0077b6?style=for-the-badge" alt="MIT" />
</p>

<p align="center">
  <a href="#arsitektur-mesin-yang-diekstrak">Arsitektur</a> ·
  <a href="#instalasi">Instalasi</a> ·
  <a href="#penggunaan">Penggunaan</a> ·
  <a href="#api-reference">API</a> ·
  <a href="#lisensi">Lisensi</a>
</p>

---

## Ringkasan

`archivetune-scraper` adalah library Node.js ESM tanpa server HTTP dan tanpa
dependency wajib. Scraper ini mereplikasi jalur request dan mesin pemilihan
audio yang dipakai **ArchiveTune 16.1.0** (`moe.rukamori.archivetune`), yang
diambil langsung dari APK yang terpasang di perangkat Android.

Yang disediakan:

- Pencarian lagu, album, artis, dan playlist YouTube Music.
- Metadata track dari endpoint `player`.
- Resolusi **direct audio stream URL** (tanpa iklan/redirect), termasuk pemilih
  bitrate terbaik yang identik dengan algoritma ArchiveTune.
- Radio/related queue melalui endpoint `next` (`RDAMVM…` automix).
- Lirik dari LrcLib, KuGou, BetterLyrics, dan Binimum Lyrics.

> Proyek ini adalah reimplementasi bersih. Tidak ada file APK, `classes*.dex`,
> aset GPL ArchiveTune, atau bundle QuickJS yang di-commit ke repository.

---

## Arsitektur Mesin yang Diekstrak

### 1. Alur request di dalam APK

ArchiveTune tidak memakai REST API publik. Seluruh komunikasi musik melewati
**InnerTube**, API internal YouTube/YouTube Music.

```text
UI / ViewModel
   │
   ├─ InnerTube (Kotlin) ──► https://music.youtube.com/youtubei/v1/{search,next,browse,player}
   │
   └─ ResolveAudioStreamUseCase
          │
          └─ YoutubeiResolver ──► QuickJS (libquickjs.so)
                    │
                    ├─ assets/module-host.js   (Web platform shim + fetch bridge)
                    ├─ assets/youtubei/youtubei.bundle.js (youtubei.js build 18.0.0)
                    │
                    └─ globalThis.ArchiveTuneYoutubei
                           .prepare(requestJson)
                           .resolvePrepared(requestJson)
```

Bundle `assets/youtubei/youtubei.bundle.js` adalah build kustom
**youtubei.js v18.0.0** yang mengekspos:

```js
globalThis.ArchiveTuneYoutubei = {
  version: "18.0.0",
  prepare(json),          // membuat sesi Innertube
  resolvePrepared(json),  // resolve player + decipher + pilih format
  reset()
}
```

Native bridge yang dipanggil bundle:

| Global | Fungsi |
| --- | --- |
| `__archiveTuneHttp(json)` | HTTP request generik (JSON → response base64) |
| `__archiveTunePlayerSource(json)` | Fetch `player_es6/base.js` dengan allowlist URL |
| `__archiveTuneVideoPoToken(id)` | Mint video-bound GVS PO token |
| `__archiveTuneCacheRead/Write/Remove` | Cache player/session |
| `__archiveTuneRandom(n)` / `__archiveTuneUuid()` | Visitor/session entropy |

### 2. Manajemen sesi dan client context

Sesi Innertube dibuat dengan:

```js
Innertube.create({
  client_type: cookie ? "WEB_CREATOR" : "MWEB",
  visitor_data,
  po_token: sessionPoToken,
  lang, location, timezone,
  generate_session_locally: true,
  retrieve_innertube_config: false,
  retrieve_player: false
})
```

Client yang terdaftar di APK:

| Client | ID | Versi | Peran |
| --- | ---: | --- | --- |
| `WEB` | 1 | `2.20260623.01.00` | Web umum |
| `MWEB` | 2 | `2.20260205.04.01` | Client anonim utama |
| `VISIONOS` | 101 | `1.02` | Fallback anonim, sering mengembalikan URL audio langsung |
| `WEB_REMIX` | 67 | `1.20250219.01.00` | YouTube Music (search/browse/next) |
| `WEB_CREATOR` | 62 | `1.20260708.06.00` | Sesi login/cookie |
| `ANDROID_MUSIC` | 21 | `5.34.51` | Client musik Android |
| `iOS` | 5 | `20.11.6` | Client iOS |
| `ANDROID_VR` | 28 | `1.65.10` | Client VR |
| `TVHTML5` | 7 | `7.20260311.12.00` | TV |

Urutan fallback resolver:

```text
tanpa cookie : MWEB → VISIONOS
dengan cookie: WEB_CREATOR
```

Setiap request membawa context:

```json
{
  "client": {
    "hl": "en",
    "gl": "US",
    "visitorData": "Cgs…",
    "clientName": "VISIONOS",
    "clientVersion": "1.02",
    "osName": "visionOS",
    "osVersion": "26.5.23O471",
    "userAgent": "Mozilla/5.0 …",
    "platform": "MOBILE",
    "clientFormFactor": "UNKNOWN_FORM_FACTOR",
    "timeZone": "UTC",
    "originalUrl": "https://www.youtube.com"
  },
  "user": { "lockedSafetyMode": false },
  "request": { "useSsl": true }
}
```

`visitorData` dibuat lokal memakai Protobuf:

```text
field 1 (0x0A) = 11 karakter [A-Za-z0-9_-]
field 5 (0x28) = unix timestamp (varint)
→ base64
```

Header yang dipakai:

```http
X-Goog-Visitor-Id: <visitorData>
X-Youtube-Client-Name: <numeric id>
X-Youtube-Client-Version: <client version>
User-Agent: <client specific>
Origin: https://www.youtube.com
Referer: https://www.youtube.com/
Content-Type: application/json
```

API key yang ditemukan di bundle: `AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8`.
Request modern tetap berhasil tanpa header/query key ini.

### 3. Resolusi audio stream

`YoutubeiResolver.resolveWithWorker()` mengirim JSON:

```json
{
  "mediaId": "dQw4w9WgXcQ",
  "quality": "HIGHEST",
  "networkMetered": false,
  "cookie": null,
  "visitorData": "…",
  "sessionPoToken": null,
  "videoPoToken": null,
  "language": "en",
  "location": "US",
  "timezone": "UTC"
}
```

Alur di bundle:

1. `prepare` membuat sesi dan memvalidasi `mediaId` (`^[A-Za-z0-9_-]{6,32}$`).
2. `resolvePrepared` memilih client, memanggil `getBasicInfo()` → `youtubei/v1/player`.
3. Format difilter:
   - `has_audio && !has_video`
   - bukan OTF, bukan DRM/FairPlay
   - MIME hanya `audio/mp4`, `audio/webm`, `audio/ogg`, `audio/mpeg`, `audio/3gpp`
   - punya `url`, `signature_cipher`, atau `cipher`
4. Format diurutkan naik berdasarkan bitrate → sample rate → itag.
5. Format `is_original` (bukan dubbed/descriptive) diprioritaskan.
6. Kualitas:
   - `AUTO` → `HIGHEST`, atau `HIGH` bila jaringan metered
   - `LOW` → maksimum 70 kbps
   - `HIGH` → maksimum 160 kbps
   - `HIGHEST` → bitrate tertinggi
   - `pinnedItag` selalu menang
7. Jika format butuh decipher (`signatureCipher`, `cipher`, atau parameter `n`):
   - fetch `https://www.youtube.com/iframe_api`
   - ambil player id
   - download `/s/player/<id>/player_es6.vflset/en_US/base.js`
   - ekstrak `signatureTimestamp` dan fungsi `n`/sig
   - jalankan transformasi, lalu tempelkan `pot` (PO token) bila ada
8. URL final diverifikasi harus `http(s):`, lalu dikembalikan bersama header
   playback (`Accept`, `Origin`, `Referer`, `User-Agent`).

Implementasi Node.js di proyek ini mengikuti aturan yang sama. Jalur
`VISIONOS` biasanya mengembalikan URL langsung tanpa cipher, sehingga scraper
tetap ringan. Untuk stream terenkripsi, tersedia fallback opsional ke
`youtubei.js` (MIT) yang di-*dynamic import* hanya bila dibutuhkan.

### 4. Endpoint internal yang dipakai

| Endpoint | Base | Fungsi |
| --- | --- | --- |
| `youtubei/v1/search` | `music.youtube.com` | Pencarian lagu/album/artis/playlist |
| `youtubei/v1/player` | `www.youtube.com` / `music.youtube.com` | Metadata + `streamingData` |
| `youtubei/v1/next` | `music.youtube.com` | Related/radio/queue |
| `youtubei/v1/browse` | `music.youtube.com` | Album, artis, playlist |
| `youtubei/v1/get_transcript` | `music.youtube.com` | Transkrip |
| `youtubei/v1/music/get_search_suggestions` | `music.youtube.com` | Suggestion |
| `iframe_api`, `/s/player/<id>/…/base.js` | `www.youtube.com` | Player & decipher |

### 5. Provider lirik yang diekstrak

| Provider | Endpoint |
| --- | --- |
| LrcLib | `https://lrclib.net/api/get`, `https://lrclib.net/api/search` |
| KuGou | `https://lyrics.kugou.com/search`, `https://lyrics.kugou.com/download` |
| BetterLyrics | `https://lyrics-api.boidu.dev/?s=&a=&al=&d=` |
| Binimum | `https://lyrics-api.binimum.org/?track=&artist=&album=&duration=` |
| lrc.red | `https://lrc.red/search.json?q=`, `https://lrc.red/s/<isrc>.ttml` |
| Unison | `https://unison.betterlyrics.org/song/<id>?variantId=` |

---

## Struktur Direktori

```text
archivetune-scraper/
├── src/
│   ├── index.js              # Entry point, semua export publik
│   └── engine/
│       ├── client.js         # Sesi, visitorData, header, rotasi client
│       ├── cipher.js         # Filter format, pemilih bitrate, URL solver
│       └── scraper.js        # search, track info, stream, up next, lyrics
├── test.js                   # Self-test end-to-end
├── package.json              # ESM, zero dependency
├── LICENSE                   # MIT
└── .gitignore
```

---

## Instalasi

```bash
git clone https://github.com/ImKhinne/archivetune-scraper.git
cd archivetune-scraper
node test.js
```

Tidak ada `npm install` yang diperlukan. Node.js 18+ sudah memiliki `fetch`,
`crypto`, dan `AbortSignal.timeout`.

Opsional, hanya untuk stream yang terenkripsi `signatureCipher`/`n`:

```bash
npm install youtubei.js
```

---

## Penggunaan

### Import sebagai library

```js
import {
  search,
  getTrackInfo,
  getStreamUrl,
  getUpNext,
  getLyrics
} from './src/index.js';

const songs = await search('Never Gonna Give You Up', {
  type: 'song',
  limit: 5
});

const info = await getTrackInfo(songs[0].id);
const stream = await getStreamUrl(songs[0].id, {
  quality: 'HIGHEST',
  networkMetered: false
});

console.log(info.title, stream.url);
```

### Stream langsung ke player

```js
const stream = await getStreamUrl('dQw4w9WgXcQ');

const response = await fetch(stream.url, {
  headers: { ...stream.headers, range: 'bytes=0-' }
});

// response.body → audio/mp4 atau audio/webm
```

### Radio / up next

```js
const queue = await getUpNext('dQw4w9WgXcQ', { limit: 10 });
for (const track of queue) {
  console.log(track.title, track.artists.join(', '), track.id);
}
```

### Lirik

```js
const lyrics = await getLyrics('dQw4w9WgXcQ', { provider: 'lrclib' });
console.log(lyrics.lines[0]); // { timeMs, durationMs, text }
```

Atau tanpa videoId:

```js
const lyrics = await getLyrics({
  title: 'Never Gonna Give You Up',
  artists: ['Rick Astley'],
  album: 'Whenever You Need Somebody',
  duration: 213
});
```

### Sesi kustom (visitorData / bahasa / cookie)

```js
import { Session, search } from './src/index.js';

const session = new Session({
  language: 'id',
  location: 'ID',
  timezone: 'Asia/Jakarta',
  // cookie: 'SAPISID=...; __Secure-3PAPISID=...' // opsional
});

const results = await search('sheila on 7', { session });
```

---

## API Reference

### `search(query, options?)`

| Parameter | Tipe | Default | Keterangan |
| --- | --- | --- | --- |
| `query` | `string` | wajib | Kata kunci |
| `options.type` | `'all' \| 'song' \| 'album' \| 'artist' \| 'playlist'` | `'all'` | Filter hasil |
| `options.limit` | `number` | `20` | Jumlah maksimum |
| `options.session` | `Session` | global | Sesi kustom |

Output:

```json
[
  {
    "type": "song",
    "id": "lYBUbBu4W08",
    "title": "Never Gonna Give You Up",
    "artists": ["Rick Astley"],
    "album": null,
    "duration": 213,
    "thumbnails": ["https://…"],
    "url": "https://music.youtube.com/watch?v=lYBUbBu4W08"
  }
]
```

### `getTrackInfo(videoId, options?)`

| Parameter | Tipe | Default | Keterangan |
| --- | --- | --- | --- |
| `videoId` | `string` | wajib | ID video YouTube |
| `options.session` | `Session` | global | Sesi kustom |

Output:

```json
{
  "id": "dQw4w9WgXcQ",
  "title": "Never Gonna Give You Up",
  "artists": ["Rick Astley"],
  "album": null,
  "duration": 213,
  "thumbnails": ["https://i.ytimg.com/…"],
  "viewCount": 1800000000,
  "keywords": ["Rick Astley", "…"],
  "isLive": false,
  "isPrivate": false,
  "description": "…",
  "playabilityStatus": "UNPLAYABLE",
  "url": "https://music.youtube.com/watch?v=dQw4w9WgXcQ"
}
```

> `playabilityStatus` bisa `UNPLAYABLE` untuk video musik berhak cipta,
> tetapi `streamingData` dari client `VISIONOS` tetap menyediakan audio.

### `getStreamUrl(videoId, options?)`

| Parameter | Tipe | Default | Keterangan |
| --- | --- | --- | --- |
| `videoId` | `string` | wajib | ID video |
| `options.quality` | `'AUTO' \| 'HIGHEST' \| 'HIGH' \| 'LOW'` | `'AUTO'` | Kualitas audio |
| `options.networkMetered` | `boolean` | `false` | `AUTO` → `HIGH` bila `true` |
| `options.pinnedItag` | `number` | – | Paksa itag tertentu |
| `options.verify` | `boolean` | `true` | Verifikasi HTTP Range |
| `options.session` | `Session` | global | Sesi kustom |

Output:

```json
{
  "id": "dQw4w9WgXcQ",
  "url": "https://rr4---sn-….googlevideo.com/videoplayback?…",
  "itag": 140,
  "mimeType": "audio/mp4",
  "codecs": "mp4a.40.2",
  "bitrate": 129502,
  "sampleRate": 44100,
  "contentLength": 3449447,
  "audioQuality": "AUDIO_QUALITY_MEDIUM",
  "headers": {
    "accept": "*/*",
    "origin": "https://www.youtube.com",
    "referer": "https://www.youtube.com/",
    "user-agent": "Mozilla/5.0 …"
  },
  "client": "VISIONOS",
  "expiresAt": 1797283398000,
  "title": "Never Gonna Give You Up",
  "duration": 213
}
```

### `getUpNext(videoId, options?)`

| Parameter | Tipe | Default | Keterangan |
| --- | --- | --- | --- |
| `videoId` | `string` | wajib | Seed track |
| `options.limit` | `number` | `25` | Jumlah item |
| `options.playlistId` | `string` | `RDAMVM<videoId>` | Playlist radio |

Output:

```json
[
  {
    "type": "song",
    "id": "yPYZpwSpKmA",
    "title": "Together Forever (2022 Remaster)",
    "artists": ["Rick Astley"],
    "duration": 210,
    "thumbnails": ["https://i.ytimg.com/…"],
    "url": "https://music.youtube.com/watch?v=yPYZpwSpKmA"
  }
]
```

### `getLyrics(input, options?)`

| Parameter | Tipe | Default | Keterangan |
| --- | --- | --- | --- |
| `input` | `string \| object` | wajib | `videoId` atau `{ title, artists, album, duration }` |
| `options.provider` | `'auto' \| 'lrclib' \| 'kugou' \| 'betterlyrics' \| 'binimum'` | `'auto'` | Provider lirik |
| `options.session` | `Session` | global | Sesi kustom |

Output:

```json
{
  "provider": "lrclib",
  "title": "Never Gonna Give You Up",
  "artist": "Rick Astley",
  "album": "Whenever You Need Somebody",
  "duration": 213,
  "syncedLyrics": "[00:18.07] We're no strangers to love\n…",
  "plainLyrics": "We're no strangers to love\n…",
  "synced": true,
  "format": "lrc",
  "lines": [
    { "timeMs": 18070, "durationMs": 0, "text": "We're no strangers to love" }
  ]
}
```

### Utilitas cipher

```js
import {
  selectFormat,
  extractStreamUrl,
  needsPlayerDecipher,
  generateVisitorData,
  CLIENTS
} from './src/index.js';

const itag = selectFormat(formats, { quality: 'HIGH' });
const stream = extractStreamUrl(itag);
```

| Fungsi | Keterangan |
| --- | --- |
| `generateVisitorData()` | Membuat token visitorData Protobuf |
| `selectFormat(formats, opts)` | Algoritma pemilih bitrate ArchiveTune |
| `extractStreamUrl(format, opts)` | URL langsung dari `url`/`signatureCipher` |
| `needsPlayerDecipher(format)` | Deteksi `s`/`n` yang butuh player script |
| `decipherWithYouTubeJS(id, opts)` | Fallback opsional via `youtubei.js` |
| `parseCipher(format)` | Parse `signatureCipher`/`cipher` |

---

## Kode Error

| `error.code` | Arti |
| --- | --- |
| `NO_FORMAT` | YouTube hanya menawarkan SABR / tidak ada audio langsung |
| `UNAVAILABLE` | Track tidak tersedia / geo-blocked |
| `DECIPHER` | URL butuh decipher `signature`/`n`; pasang `youtubei.js` |
| `LOGIN_REQUIRED` | Perlu cookie/akun |
| `PO_TOKEN` | Perlu PO token untuk playback |
| `TIMEOUT` | Request habis waktu |
| `NETWORK` | Kegagalan jaringan |

---

## Catatan Teknis

- `getStreamUrl()` memverifikasi URL dengan `Range: bytes=0-1`. Jika client
  pertama gagal, scraper mencoba client alternatif (`VISIONOS`/`MWEB`).
- URL `googlevideo` memiliki masa berlaku (`expire`, biasanya ±6 jam). Jangan
  menyimpan URL terlalu lama; simpan `videoId` dan resolve ulang.
- Jalur `VISIONOS` mengembalikan audio langsung tanpa iklan dan tanpa cipher
  untuk sebagian besar track musik. Stream yang memakai `signatureCipher`
  dengan parameter `s` atau `n` memerlukan player decipher.
- Proyek ini tidak memuat BotGuard/PO token minter. Untuk playback login,
  gunakan cookie dan/atau fallback `youtubei.js`.
- Hormati Terms of Service YouTube dan hak cipta. Gunakan untuk penggunaan
  pribadi, riset interoperabilitas, dan pendidikan.

---

## Lisensi

MIT © 2026 [ImKhinne](https://github.com/ImKhinne)

<p align="center">
  <img src="https://capsule-render.vercel.app/api?type=waving&color=0:00e5ff,50:0077b6,100:020c1b&height=120&section=footer" alt="footer" />
</p>
