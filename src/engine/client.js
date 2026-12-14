import { randomBytes } from 'node:crypto';

/**
 * Client profiles extracted from ArchiveTune 16.1.0
 * (assets/youtubei/youtubei.bundle.js + classes3.dex).
 */
export const CLIENTS = Object.freeze({
  MWEB: {
    name: 'MWEB',
    id: 2,
    version: '2.20260205.04.01',
    origin: 'https://www.youtube.com',
    music: false,
    osName: 'Windows',
    osVersion: '10.0',
    platform: 'MOBILE',
    formFactor: 'SMALL_FORM_FACTOR',
    browserName: 'Chrome',
    browserVersion: '125.0.0.0',
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0'
  },
  VISIONOS: {
    name: 'VISIONOS',
    id: 101,
    version: '1.02',
    origin: 'https://www.youtube.com',
    music: false,
    osName: 'visionOS',
    osVersion: '26.5.23O471',
    platform: 'MOBILE',
    formFactor: 'UNKNOWN_FORM_FACTOR',
    deviceMake: 'Apple',
    deviceModel: 'RealityDevice17,1',
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15'
  },
  WEB_REMIX: {
    name: 'WEB_REMIX',
    id: 67,
    version: '1.20250219.01.00',
    origin: 'https://music.youtube.com',
    music: true,
    osName: 'Windows',
    osVersion: '10.0',
    platform: 'DESKTOP',
    formFactor: 'UNKNOWN_FORM_FACTOR',
    browserName: 'Chrome',
    browserVersion: '120.0.0.0',
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
  },
  WEB_CREATOR: {
    name: 'WEB_CREATOR',
    id: 62,
    version: '1.20260708.06.00',
    origin: 'https://www.youtube.com',
    music: false,
    osName: 'Windows',
    osVersion: '10.0',
    platform: 'DESKTOP',
    formFactor: 'UNKNOWN_FORM_FACTOR',
    browserName: 'Chrome',
    browserVersion: '141.0.0.0',
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36'
  },
  ANDROID_MUSIC: {
    name: 'ANDROID_MUSIC',
    id: 21,
    version: '5.34.51',
    origin: 'https://www.youtube.com',
    music: true,
    osName: 'Android',
    osVersion: '14',
    platform: 'MOBILE',
    formFactor: 'SMALL_FORM_FACTOR',
    userAgent:
      'com.google.android.apps.youtube.music/5.34.51 (Linux; U; Android 14; en_US) gzip'
  },
  IOS: {
    name: 'iOS',
    id: 5,
    version: '20.11.6',
    origin: 'https://www.youtube.com',
    music: false,
    osName: 'iOS',
    osVersion: '16.7.7.20H330',
    platform: 'MOBILE',
    formFactor: 'UNKNOWN_FORM_FACTOR',
    deviceMake: 'Apple',
    deviceModel: 'iPhone10,4',
    userAgent: 'com.google.ios.youtube/20.11.6 (iPhone10,4; U; CPU iOS 16_7_7 like Mac OS X)'
  }
});

export const API_BASES = Object.freeze({
  YOUTUBE: 'https://www.youtube.com/youtubei/v1/',
  MUSIC: 'https://music.youtube.com/youtubei/v1/',
  GOOGLE: 'https://youtubei.googleapis.com/youtubei/v1/'
});

/** Public web key shipped inside the APK bundle. */
export const WEB_API_KEY = 'AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8';

const ID_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/**
 * Build the Protobuf visitorData token generated locally by ArchiveTune's
 * youtubei.js session (field 1 = 11-char id, field 5 = unix seconds).
 */
export function generateVisitorData(timestamp = Math.floor(Date.now() / 1000)) {
  const bytes = randomBytes(11);
  let id = '';
  for (let i = 0; i < 11; i += 1) id += ID_ALPHABET[bytes[i] & 63];

  const idBuf = Buffer.from(id, 'ascii');
  const parts = [Buffer.from([0x0a, idBuf.length]), idBuf, Buffer.from([0x28])];
  const encoded = [];
  let value = timestamp;
  while (value > 0x7f) {
    encoded.push((value & 0x7f) | 0x80);
    value = Math.floor(value / 128);
  }
  encoded.push(value);
  parts.push(Buffer.from(encoded));
  return Buffer.concat(parts).toString('base64');
}

function resolveClient(client) {
  if (typeof client !== 'string') return client;
  const found = CLIENTS[client];
  if (!found) throw new Error(`Unknown client: ${client}`);
  return found;
}

function parseDuration(value) {
  if (typeof value !== 'string') return 0;
  const parts = value.split(':').map(Number);
  if (parts.some(Number.isNaN)) return 0;
  return parts.reduce((total, part) => total * 60 + part, 0);
}

export class Session {
  constructor(options = {}) {
    this.language = options.language || 'en';
    this.location = options.location || 'US';
    this.timezone = options.timezone || 'UTC';
    this.cookie = options.cookie || '';
    this.visitorData = options.visitorData || generateVisitorData();
    this.fetch = options.fetch || globalThis.fetch;
    this._signatureTimestamp = 0;
  }

  headers(client, extra = {}) {
    const c = resolveClient(client);
    return {
      'content-type': 'application/json',
      accept: '*/*',
      'accept-language': '*',
      'x-goog-visitor-id': this.visitorData,
      'x-youtube-client-name': String(c.id),
      'x-youtube-client-version': c.version,
      'user-agent': c.userAgent,
      origin: c.origin,
      referer: `${c.origin}/`,
      'x-origin': c.origin,
      ...extra
    };
  }

  context(client, extra = {}) {
    const c = resolveClient(client);
    const base = {
      hl: this.language,
      gl: this.location,
      visitorData: this.visitorData,
      clientName: c.name,
      clientVersion: c.version,
      osName: c.osName,
      osVersion: c.osVersion,
      userAgent: c.userAgent,
      platform: c.platform,
      clientFormFactor: c.formFactor,
      timeZone: this.timezone,
      originalUrl: c.origin,
      utcOffsetMinutes: 0,
      memoryTotalKbytes: '8000000'
    };
    if (c.deviceMake) base.deviceMake = c.deviceMake;
    if (c.deviceModel) base.deviceModel = c.deviceModel;
    if (c.browserName) base.browserName = c.browserName;
    if (c.browserVersion) base.browserVersion = c.browserVersion;
    base.mainAppWebInfo = {
      graftUrl: c.origin,
      pwaInstallabilityStatus: 'PWA_INSTALLABILITY_STATUS_UNKNOWN',
      webDisplayMode: 'WEB_DISPLAY_MODE_BROWSER',
      isWebNativeShareAvailable: true
    };
    return {
      client: { ...base, ...extra },
      user: { lockedSafetyMode: false, enableSafetyMode: false },
      request: { useSsl: true, internalExperimentFlags: [] }
    };
  }

  async request(endpoint, body = {}, options = {}) {
    const c = resolveClient(options.client || 'WEB_REMIX');
    const base = options.base || (c.music ? API_BASES.MUSIC : API_BASES.YOUTUBE);
    const url = new URL(endpoint.replace(/^\//, ''), base);
    url.searchParams.set('prettyPrint', 'false');

    const payload = { ...body, context: options.context || this.context(c) };
    const res = await this.fetch(url, {
      method: options.method || 'POST',
      headers: this.headers(c, options.headers),
      body: options.method === 'GET' ? undefined : JSON.stringify(payload)
    });

    const text = await res.text();
    if (!res.ok) {
      const error = new Error(`InnerTube ${endpoint} failed with HTTP ${res.status}`);
      error.status = res.status;
      error.body = text.slice(0, 500);
      throw error;
    }
    try {
      return JSON.parse(text);
    } catch {
      const error = new Error(`InnerTube ${endpoint} returned malformed JSON`);
      error.body = text.slice(0, 500);
      throw error;
    }
  }

  async player(videoId, options = {}) {
    const c = resolveClient(options.client || 'VISIONOS');
    const body = {
      videoId,
      racyCheckOk: true,
      contentCheckOk: true,
      playbackContext: {
        contentPlaybackContext: {
          vis: 0,
          splay: false,
          lactMilliseconds: '-1'
        }
      }
    };

    if (options.signatureTimestamp) {
      body.playbackContext.contentPlaybackContext.signatureTimestamp = options.signatureTimestamp;
    }
    if (options.poToken) {
      body.serviceIntegrityDimensions = { poToken: options.poToken };
    }

    return this.request('player', body, { client: c });
  }

  async signatureTimestamp() {
    if (this._signatureTimestamp) return this._signatureTimestamp;
    try {
      const iframe = await this.fetch(`${CLIENTS.MWEB.origin}/iframe_api`, {
        headers: { 'user-agent': CLIENTS.MWEB.userAgent }
      });
      const html = await iframe.text();
      const playerId = /player\/([A-Za-z0-9._-]+)\//.exec(html)?.[1];
      if (!playerId) return 0;
      const base = await this.fetch(
        `${CLIENTS.MWEB.origin}/s/player/${playerId}/player_es6.vflset/en_US/base.js`,
        { headers: { 'user-agent': CLIENTS.MWEB.userAgent } }
      );
      const source = await base.text();
      const sts = Number(/signatureTimestamp\s*:\s*(\d{5,})/.exec(source)?.[1] || 0);
      this._signatureTimestamp = sts;
      return sts;
    } catch {
      return 0;
    }
  }

  /**
   * ArchiveTune resolver order:
   *   anonymous: MWEB -> VISIONOS
   *   logged in: WEB_CREATOR
   */
  async resolvePlayer(videoId, options = {}) {
    const order = options.onlyClient
      ? [options.onlyClient]
      : this.cookie
        ? ['WEB_CREATOR']
        : ['MWEB', 'VISIONOS'];

    let last;
    for (const client of order) {
      const data = await this.player(videoId, { client, ...options });
      last = { data, client };
      const formats = collectAudioFormats(data);
      if (data?.playabilityStatus?.status === 'OK' && formats.length > 0) {
        return { ...last, formats };
      }
    }
    return { ...last, formats: collectAudioFormats(last?.data) };
  }
}

/** Collect adaptive + progressive formats that look like audio. */
export function collectAudioFormats(data) {
  const streaming = data?.streamingData || {};
  return [...(streaming.adaptiveFormats || []), ...(streaming.formats || [])].filter(
    (format) => /^audio\//i.test(String(format.mimeType || ''))
  );
}

export function durationOf(value) {
  return parseDuration(value);
}

export default Session;
