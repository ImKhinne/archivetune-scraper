import { Session, durationOf } from './client.js';
import {
  selectFormat,
  extractStreamUrl,
  needsPlayerDecipher,
  decipherWithYouTubeJS,
  parseTimestamp
} from './cipher.js';

const defaultSession = new Session();

const SEARCH_PARAMS = Object.freeze({
  song: 'EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D',
  album: 'EgWKAQIYAWoKEAkQChAFEAMQBA%3D%3D',
  artist: 'EgWKAQIgAWoKEAkQChAFEAMQBA%3D%3D',
  playlist: 'EgWKAQIoAWoKEAkQChAFEAMQBA%3D%3D'
});

const PAGE_TYPES = Object.freeze({
  MUSIC_PAGE_TYPE_ALBUM: 'album',
  MUSIC_PAGE_TYPE_AUDIOBOOK: 'album',
  MUSIC_PAGE_TYPE_ARTIST: 'artist',
  MUSIC_PAGE_TYPE_LIBRARY_ARTIST: 'artist',
  MUSIC_PAGE_TYPE_PLAYLIST: 'playlist',
  MUSIC_PAGE_TYPE_USER_CHANNEL: 'artist'
});

function walk(node, fn) {
  if (!node || typeof node !== 'object') return;
  fn(node);
  for (const value of Object.values(node)) walk(value, fn);
}

export function textOf(node) {
  if (node == null) return '';
  if (typeof node === 'string') return node;
  if (typeof node.simpleText === 'string') return node.simpleText;
  if (Array.isArray(node.runs)) return node.runs.map((run) => run.text || '').join('');
  if (typeof node.content === 'string') return node.content;
  if (typeof node.text === 'string') return node.text;
  return '';
}

function parseThumbnails(node) {
  let found = [];
  walk(node, (value) => {
    if (Array.isArray(value.thumbnails) && value.thumbnails.some((t) => t?.url)) {
      found = value.thumbnails.map((t) => t.url).filter(Boolean);
    }
  });
  return [...new Set(found)];
}

function parseDurationString(text) {
  const value = String(text || '').trim();
  if (!/^\d+:\d{2}(?::\d{2})?$/.test(value)) return 0;
  return durationOf(value);
}

function extractRuns(node) {
  const runs = [];
  walk(node, (value) => {
    if (Array.isArray(value.runs)) runs.push(...value.runs);
  });
  return runs;
}

function parseRunsMetadata(runs) {
  const artists = [];
  let album = null;
  let duration = 0;

  for (const run of runs) {
    const text = String(run.text || '').trim();
    if (!text) continue;

    const seconds = parseDurationString(text);
    if (seconds) {
      duration = seconds;
      continue;
    }

    const browse = run.navigationEndpoint?.browseEndpoint;
    const pageType = browse?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType;
    const kind = PAGE_TYPES[pageType];
    if (kind === 'artist' && !artists.includes(text)) artists.push(text);
    if (kind === 'album' && !album) album = text;
  }

  return { artists, album, duration };
}

function normalizeResponsiveItem(renderer) {
  const videoId = renderer.navigationEndpoint?.watchEndpoint?.videoId
    || renderer.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer
      ?.playNavigationEndpoint?.watchEndpoint?.videoId
    || null;

  let browseId = renderer.navigationEndpoint?.browseEndpoint?.browseId || null;
  let pageType = renderer.navigationEndpoint?.browseEndpoint
    ?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType;
  let navType = null;

  if (!browseId || !pageType) {
    walk(renderer, (value) => {
      if (value.watchEndpoint?.videoId && !videoId) navType = 'watch';
      if (value.browseEndpoint?.browseId) {
        const type = value.browseEndpoint?.browseEndpointContextSupportedConfigs
          ?.browseEndpointContextMusicConfig?.pageType;
        if (type || !pageType) {
          browseId = value.browseEndpoint.browseId;
          pageType = type || pageType;
        }
      }
    });
  }

  const columns = renderer.flexColumns || [];
  const title = textOf(columns[0]?.musicResponsiveListItemFlexColumnRenderer?.text);
  const runs = columns.slice(1).flatMap((column) =>
    column?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || []
  );

  let { artists, album, duration } = parseRunsMetadata(runs);

  if (!duration) {
    const fixed = renderer.fixedColumns?.[0]?.musicResponsiveListItemFixedColumnRenderer?.text;
    duration = parseDurationString(textOf(fixed));
  }
  if (!artists.length) {
    const byline = renderer.longBylineText || renderer.shortBylineText;
    if (byline?.runs) {
      const meta = parseRunsMetadata(byline.runs);
      artists = meta.artists;
      album = album || meta.album;
      duration = duration || meta.duration;
    }
  }

  let type = PAGE_TYPES[pageType] || null;
  if (!type) {
    if (videoId || navType === 'watch') type = 'song';
    else if (browseId?.startsWith('MPRE')) type = 'album';
    else if (browseId?.startsWith('UC')) type = 'artist';
    else if (browseId?.startsWith('VL')) type = 'playlist';
    else if (browseId) type = 'playlist';
  }

  return {
    type,
    id: type === 'song' ? videoId : browseId,
    title,
    artists,
    album,
    duration,
    thumbnails: parseThumbnails(renderer.thumbnail || renderer),
    url: type === 'song'
      ? `https://music.youtube.com/watch?v=${videoId}`
      : `https://music.youtube.com/browse/${browseId}`
  };
}

function normalizeTwoRowItem(renderer) {
  const browse = renderer.navigationEndpoint?.browseEndpoint;
  const watch = renderer.navigationEndpoint?.watchEndpoint;
  const pageType = browse?.browseEndpointContextSupportedConfigs
    ?.browseEndpointContextMusicConfig?.pageType;

  const title = textOf(renderer.title);
  const runs = renderer.subtitle?.runs || [];
  const meta = parseRunsMetadata(runs);

  const videoId = watch?.videoId || null;
  const browseId = browse?.browseId || null;
  const type = PAGE_TYPES[pageType] || (videoId ? 'song' : browseId?.startsWith('MPRE') ? 'album' : 'playlist');

  return {
    type,
    id: type === 'song' ? videoId : browseId,
    title,
    artists: meta.artists,
    album: null,
    duration: 0,
    thumbnails: parseThumbnails(renderer.thumbnailRenderer || renderer),
    url: type === 'song'
      ? `https://music.youtube.com/watch?v=${videoId}`
      : `https://music.youtube.com/browse/${browseId}`
  };
}

function collectSearchItems(response) {
  const items = [];
  walk(response, (node) => {
    if (node.musicResponsiveListItemRenderer) {
      items.push(normalizeResponsiveItem(node.musicResponsiveListItemRenderer));
    }
    if (node.musicTwoRowItemRenderer) {
      items.push(normalizeTwoRowItem(node.musicTwoRowItemRenderer));
    }
  });
  return items;
}

function dedupe(items) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    if (!item.id || !item.title) continue;
    const key = `${item.type}:${item.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/**
 * Search YouTube Music.
 * type: 'all' | 'song' | 'album' | 'artist' | 'playlist'
 */
export async function search(query, options = {}) {
  if (!query || typeof query !== 'string') throw new TypeError('query is required');
  const session = options.session || defaultSession;
  const type = options.type || 'all';
  const limit = Number(options.limit || 20);

  const body = { query };
  if (type !== 'all' && SEARCH_PARAMS[type]) body.params = SEARCH_PARAMS[type];

  const response = await session.request('search', body, { client: 'WEB_REMIX' });
  let items = dedupe(collectSearchItems(response));

  if (type !== 'all') {
    const filtered = items.filter((item) => item.type === type);
    if (filtered.length) items = filtered;
  }

  return items.slice(0, limit);
}

/**
 * Get track metadata from the InnerTube player response.
 */
export async function getTrackInfo(videoId, options = {}) {
  if (!videoId) throw new TypeError('videoId is required');
  const session = options.session || defaultSession;

  let data;
  try {
    data = await session.player(videoId, { client: 'WEB_REMIX' });
  } catch {
    data = null;
  }
  if (!data?.videoDetails) {
    data = await session.player(videoId, { client: 'VISIONOS' });
  }

  const details = data?.videoDetails || {};
  const micro = data?.microformat?.microformatDataRenderer || {};
  const thumbnails = details.thumbnail?.thumbnails || [];

  return {
    id: videoId,
    title: details.title || micro.title || '',
    artists: details.author ? [details.author] : [],
    album: null,
    duration: Number(details.lengthSeconds || 0),
    thumbnails: thumbnails.map((t) => t.url).filter(Boolean),
    viewCount: Number(details.viewCount || 0),
    keywords: details.keywords || [],
    isLive: Boolean(details.isLiveContent || details.isLive),
    isPrivate: Boolean(details.isPrivate),
    description: details.shortDescription || micro.description || '',
    playabilityStatus: data?.playabilityStatus?.status || null,
    url: `https://music.youtube.com/watch?v=${videoId}`
  };
}

/**
 * Resolve the best direct audio stream URL.
 */
export async function getStreamUrl(videoId, options = {}) {
  if (!videoId) throw new TypeError('videoId is required');
  const session = options.session || defaultSession;
  const verify = options.verify !== false;

  const resolved = await session.resolvePlayer(videoId, options);
  if (!resolved?.formats?.length) {
    const error = new Error(
      `No direct audio format (playability: ${resolved?.data?.playabilityStatus?.status || 'unknown'})`
    );
    error.code = resolved?.data?.streamingData?.serverAbrStreamingUrl ? 'NO_FORMAT' : 'UNAVAILABLE';
    error.playabilityStatus = resolved?.data?.playabilityStatus || null;
    throw error;
  }

  const format = selectFormat(resolved.formats, options);
  let stream;

  if (needsPlayerDecipher(format) && !format.url) {
    const fallback = await decipherWithYouTubeJS(videoId, options);
    if (!fallback) {
      const error = new Error(
        'Stream is encrypted. Install optional dependency youtubei.js for signature/n deciphering.'
      );
      error.code = 'DECIPHER';
      throw error;
    }
    stream = fallback;
  } else {
    try {
      stream = extractStreamUrl(format, {
        userAgent: resolved.client ? session.headers(resolved.client)['user-agent'] : undefined
      });
    } catch (error) {
      if (error.code !== 'DECIPHER') throw error;
      const fallback = await decipherWithYouTubeJS(videoId, options);
      if (!fallback) throw error;
      stream = fallback;
    }
  }

  if (verify) {
    const check = await fetch(stream.url, {
      method: 'GET',
      headers: { ...stream.headers, range: 'bytes=0-1' },
      redirect: 'follow'
    });
    if (![200, 206].includes(check.status)) {
      const alternate = await tryAlternateClient(session, videoId, options, stream);
      if (alternate) {
        stream = alternate;
      } else {
        const error = new Error(`Stream URL verification failed with HTTP ${check.status}`);
        error.code = 'DECIPHER';
        error.status = check.status;
        throw error;
      }
    }
  }

  return {
    id: videoId,
    ...stream,
    client: resolved.client,
    expiresAt: (() => {
      const expire = Number(new URL(stream.url).searchParams.get('expire'));
      return Number.isFinite(expire) && expire > 0 ? expire * 1000 : null;
    })(),
    title: resolved.data?.videoDetails?.title || '',
    duration: Number(resolved.data?.videoDetails?.lengthSeconds || 0)
  };
}

async function tryAlternateClient(session, videoId, options, previous) {
  const order = session.cookie ? ['WEB_CREATOR'] : ['VISIONOS', 'MWEB'];
  for (const client of order) {
    if (client === previous.client) continue;
    try {
      const resolved = await session.resolvePlayer(videoId, { ...options, onlyClient: client });
      if (!resolved.formats?.length) continue;
      const format = selectFormat(resolved.formats, options);
      if (needsPlayerDecipher(format) && !format.url) continue;
      const stream = extractStreamUrl(format, {
        userAgent: session.headers(client)['user-agent']
      });
      const check = await fetch(stream.url, {
        method: 'GET',
        headers: { ...stream.headers, range: 'bytes=0-1' },
        redirect: 'follow'
      });
      if ([200, 206].includes(check.status)) return { ...stream, client };
    } catch {
      // try next client
    }
  }
  return null;
}

/**
 * Related/radio queue via the InnerTube next endpoint (RDAMVM automix).
 */
export async function getUpNext(videoId, options = {}) {
  if (!videoId) throw new TypeError('videoId is required');
  const session = options.session || defaultSession;
  const limit = Number(options.limit || 25);

  const response = await session.request(
    'next',
    {
      videoId,
      playlistId: options.playlistId || `RDAMVM${videoId}`,
      isAudioOnly: true
    },
    { client: 'WEB_REMIX' }
  );

  const items = [];
  walk(response, (node) => {
    const item = node.playlistPanelVideoRenderer;
    if (!item) return;
    const target = item.navigationEndpoint?.watchEndpoint?.videoId;
    if (!target) return;

    const runs = item.longBylineText?.runs || [];
    const artists = runs
      .map((run) => run.text)
      .filter((text) => text && !text.includes(' • '));

    items.push({
      type: 'song',
      id: target,
      title: textOf(item.title),
      artists: artists.length ? [artists[0]] : [],
      duration: parseDurationString(textOf(item.lengthText)),
      thumbnails: (item.thumbnail?.thumbnails || []).map((t) => t.url).filter(Boolean),
      url: `https://music.youtube.com/watch?v=${target}`
    });
  });

  return dedupe(items).slice(0, limit);
}

function decodeHtml(text) {
  return String(text || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'");
}

function stripTags(text) {
  return decodeHtml(String(text || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
}

export function parseLyrics(raw) {
  const text = String(raw || '').replace(/^\uFEFF/, '').trim();
  if (!text) return { synced: false, lines: [], plainLyrics: '' };

  if (/<[a-zA-Z:]*tt[\s>]|<p\b[^>]*\bbegin=/i.test(text)) {
    const lines = [];
    const pattern = /<p\b[^>]*\bbegin="([^"]+)"[^>]*>([\s\S]*?)<\/p>/gi;
    let match;
    while ((match = pattern.exec(text))) {
      const timeMs = parseTimestamp(match[1]);
      const lineText = stripTags(match[2]);
      if (lineText) lines.push({ timeMs, durationMs: 0, text: lineText });
    }
    return { synced: lines.length > 0, lines, plainLyrics: lines.map((l) => l.text).join('\n'), format: 'ttml' };
  }

  if (/\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]/.test(text)) {
    const lines = [];
    for (const row of text.split(/\r?\n/)) {
      const stamps = [...row.matchAll(/\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
      if (!stamps.length) continue;
      const lyric = row.replace(/\[[^\]]+\]/g, '').trim();
      if (!lyric) continue;
      for (const stamp of stamps) {
        const minutes = Number(stamp[1]);
        const seconds = Number(stamp[2]);
        const fraction = stamp[3] ? Number(stamp[3].padEnd(3, '0')) : 0;
        lines.push({ timeMs: minutes * 60000 + seconds * 1000 + fraction, durationMs: 0, text: lyric });
      }
    }
    lines.sort((a, b) => a.timeMs - b.timeMs);
    return { synced: true, lines, plainLyrics: lines.map((l) => l.text).join('\n'), format: 'lrc' };
  }

  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return { synced: false, lines: [], plainLyrics: lines.join('\n'), format: 'plain' };
}

async function fetchJson(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'user-agent': 'ArchiveTune-Scraper/1.0', accept: 'application/json', ...(options.headers || {}) },
    signal: AbortSignal.timeout(options.timeout || 15000)
  });
  if (!res.ok) {
    const error = new Error(`HTTP ${res.status} for ${url}`);
    error.status = res.status;
    throw error;
  }
  return res.json();
}

async function fetchText(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'user-agent': 'ArchiveTune-Scraper/1.0', ...(options.headers || {}) },
    signal: AbortSignal.timeout(options.timeout || 15000)
  });
  if (!res.ok) {
    const error = new Error(`HTTP ${res.status} for ${url}`);
    error.status = res.status;
    throw error;
  }
  return res.text();
}

async function lyricsLrcLib(track) {
  const params = new URLSearchParams();
  if (track.title) params.set('track_name', track.title);
  if (track.artists?.[0]) params.set('artist_name', track.artists[0]);
  if (track.album) params.set('album_name', track.album);
  if (track.duration) params.set('duration', String(Math.round(track.duration)));

  let candidates;
  try {
    const exact = await fetchJson(`https://lrclib.net/api/get?${params}`);
    candidates = [exact];
  } catch {
    const search = new URLSearchParams();
    if (track.title) search.set('track_name', track.title);
    if (track.artists?.[0]) search.set('artist_name', track.artists[0]);
    candidates = await fetchJson(`https://lrclib.net/api/search?${search}`);
  }

  if (!Array.isArray(candidates)) candidates = [candidates];
  candidates = candidates.filter(Boolean);
  if (!candidates.length) throw new Error('Lyrics not found on LrcLib');

  if (track.duration) {
    candidates.sort(
      (a, b) => Math.abs((a.duration || 0) - track.duration) - Math.abs((b.duration || 0) - track.duration)
    );
  }
  const best = candidates.find((item) => item.syncedLyrics) || candidates[0];
  const synced = best.syncedLyrics || '';
  const plain = best.plainLyrics || '';
  return {
    provider: 'lrclib',
    title: best.trackName || track.title,
    artist: best.artistName || track.artists?.[0] || '',
    album: best.albumName || track.album || '',
    duration: Number(best.duration || track.duration || 0),
    syncedLyrics: synced,
    plainLyrics: plain,
    ...parseLyrics(synced || plain)
  };
}

async function lyricsKuGou(track) {
  const keyword = [track.title, track.artists?.[0]].filter(Boolean).join(' - ');
  const search = new URLSearchParams({
    ver: '1',
    man: 'yes',
    client: 'pc',
    keyword
  });
  if (track.duration) search.set('duration', String(Math.round(track.duration)));
  const searchRes = await fetchJson(`https://lyrics.kugou.com/search?${search}`);
  const candidate = searchRes?.candidates?.[0];
  if (!candidate?.id || !candidate?.accesskey) throw new Error('Lyrics not found on KuGou');

  const download = new URLSearchParams({
    ver: '1',
    client: 'pc',
    id: String(candidate.id),
    accesskey: String(candidate.accesskey),
    fmt: 'lrc',
    charset: 'utf8'
  });
  const res = await fetchJson(`https://lyrics.kugou.com/download?${download}`);
  let content = res?.content || '';
  if (content && !/^\[|^</.test(content)) {
    try {
      content = Buffer.from(content, 'base64').toString('utf8');
    } catch {
      // keep raw
    }
  }
  if (!content) throw new Error('Lyrics not found on KuGou');
  const parsed = parseLyrics(content);
  return {
    provider: 'kugou',
    title: track.title,
    artist: track.artists?.[0] || '',
    album: track.album || '',
    duration: track.duration || 0,
    syncedLyrics: parsed.format === 'lrc' ? content : '',
    plainLyrics: parsed.plainLyrics,
    ...parsed
  };
}

function findLyricsStrings(node, out = []) {
  if (!node) return out;
  if (typeof node === 'string') {
    if (node.length > 20 && (/\[\d{1,2}:\d{2}/.test(node) || /<[^>]*tt[\s>]/i.test(node) || /\n/.test(node))) {
      out.push(node);
    }
    return out;
  }
  if (Array.isArray(node)) {
    node.forEach((child) => findLyricsStrings(child, out));
    return out;
  }
  if (typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      if (/^(ttml|lyrics|syncedLyrics|plainLyrics|content|data)$/i.test(key) && typeof value === 'string') {
        out.push(value);
      } else {
        findLyricsStrings(value, out);
      }
    }
  }
  return out;
}

async function lyricsBetterLyrics(track) {
  const params = new URLSearchParams();
  params.set('s', track.title || '');
  params.set('a', track.artists?.[0] || '');
  if (track.album) params.set('al', track.album);
  if (track.duration) params.set('d', String(Math.round(track.duration)));
  const data = await fetchJson(`https://lyrics-api.boidu.dev/?${params}`);
  const strings = findLyricsStrings(data);
  let content = strings.find((value) => /\[\d{1,2}:\d{2}|<[^>]*tt[\s>]/i.test(value)) || strings[0];
  if (!content) throw new Error('Lyrics not found on BetterLyrics');
  if (!/^\[|^</.test(content)) {
    try {
      const decoded = Buffer.from(content, 'base64').toString('utf8');
      if (/\[|<[^>]*tt[\s>]/.test(decoded)) content = decoded;
    } catch {
      // ignore
    }
  }
  const parsed = parseLyrics(content);
  return {
    provider: 'betterlyrics',
    title: track.title,
    artist: track.artists?.[0] || '',
    album: track.album || '',
    duration: track.duration || 0,
    syncedLyrics: parsed.format === 'lrc' ? content : '',
    plainLyrics: parsed.plainLyrics,
    ...parsed
  };
}

async function lyricsBinimum(track) {
  const params = new URLSearchParams();
  params.set('track', track.title || '');
  params.set('artist', track.artists?.[0] || '');
  if (track.album) params.set('album', track.album);
  if (track.duration) params.set('duration', String(Math.round(track.duration)));
  const data = await fetchJson(`https://lyrics-api.binimum.org/?${params}`);
  const strings = findLyricsStrings(data);
  const content = strings.find((value) => /\[\d{1,2}:\d{2}|<[^>]*tt[\s>]/i.test(value)) || strings[0];
  if (!content) throw new Error('Lyrics not found on Binimum Lyrics');
  const parsed = parseLyrics(content);
  return {
    provider: 'binimum',
    title: track.title,
    artist: track.artists?.[0] || '',
    album: track.album || '',
    duration: track.duration || 0,
    syncedLyrics: parsed.format === 'lrc' ? content : '',
    plainLyrics: parsed.plainLyrics,
    ...parsed
  };
}

const LYRIC_PROVIDERS = {
  lrclib: lyricsLrcLib,
  kugou: lyricsKuGou,
  betterlyrics: lyricsBetterLyrics,
  binimum: lyricsBinimum
};

/**
 * Fetch lyrics. Accepts a videoId string or { title, artists, album, duration }.
 */
export async function getLyrics(input, options = {}) {
  const session = options.session || defaultSession;
  let track;

  if (typeof input === 'string') {
    const info = await getTrackInfo(input, { session });
    track = info;
  } else if (input && typeof input === 'object') {
    track = {
      title: input.title || '',
      artists: Array.isArray(input.artists) ? input.artists : input.artist ? [input.artist] : [],
      album: input.album || null,
      duration: Number(input.duration || 0)
    };
  } else {
    throw new TypeError('videoId or track object is required');
  }

  const requested = options.provider || 'auto';
  const order = requested === 'auto' ? ['lrclib', 'kugou', 'betterlyrics'] : [requested];
  let lastError;

  for (const name of order) {
    const fn = LYRIC_PROVIDERS[name];
    if (!fn) throw new Error(`Unknown lyrics provider: ${name}`);
    try {
      return await fn(track);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error('Lyrics not found');
}

export { defaultSession, SEARCH_PARAMS, fetchText };
