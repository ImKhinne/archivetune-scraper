/**
 * Audio format selection + URL extraction.
 * Mirrors ArchiveTune's youtubei.bundle.js:
 *   isEligibleAudioFormat / compareFormats / preferredFormat / selectedFormat
 */

export const ELIGIBLE_AUDIO_MIMES = new Set([
  'audio/mp4',
  'audio/webm',
  'audio/ogg',
  'audio/mpeg',
  'audio/3gpp'
]);

export function bitrateOf(format) {
  return Number(format.averageBitrate || format.bitrate || 0);
}

export function sampleRateOf(format) {
  return Number(format.audioSampleRate || 0);
}

export function mimeOf(format) {
  return String(format.mimeType || '').split(';', 1)[0].toLowerCase();
}

export function isEligibleAudioFormat(format) {
  const mime = mimeOf(format);
  const hasAudio = format.hasAudio === true || /^audio\//i.test(String(format.mimeType || ''));
  const hasVideo = format.hasVideo === true;
  if (!hasAudio || hasVideo) return false;
  if (format.isTypeOtf || format.is_type_otf) return false;
  if (format.fairPlayKeyUri || format.fair_play_key_uri) return false;
  if (format.drmTrackType || format.drm_track_type) return false;
  if (format.drmFamilies?.length) return false;
  if (!ELIGIBLE_AUDIO_MIMES.has(mime)) return false;
  return Boolean(format.url || format.signatureCipher || format.cipher);
}

function isOriginal(format) {
  if (typeof format.is_original === 'boolean') return format.is_original;
  const track = format.audioTrack || format.audio_track;
  if (!track) return true;
  const text = JSON.stringify(track).toLowerCase();
  return !text.includes('dubbed') && !text.includes('descriptive');
}

export function compareFormats(a, b) {
  return (
    bitrateOf(a) - bitrateOf(b) ||
    sampleRateOf(a) - sampleRateOf(b) ||
    String(a.itag).localeCompare(String(b.itag))
  );
}

/**
 * quality: AUTO | HIGHEST | HIGH | LOW
 * AUTO -> HIGHEST unless networkMetered -> HIGH (ArchiveTune behaviour).
 */
export function preferredFormat(formats, options = {}) {
  const requested = options.quality || 'AUTO';
  const quality =
    requested === 'AUTO'
      ? options.networkMetered
        ? 'HIGH'
        : 'HIGHEST'
      : requested;

  const cap = quality === 'LOW' ? 70000 : quality === 'HIGH' ? 160000 : null;
  if (cap === null) return formats[formats.length - 1];

  const underCap = formats.filter((format) => bitrateOf(format) <= cap);
  return underCap.length ? underCap[underCap.length - 1] : formats[0];
}

export function selectFormat(formats, options = {}) {
  const eligible = formats.filter(isEligibleAudioFormat).sort(compareFormats);
  if (!eligible.length) {
    const error = new Error('No eligible audio format');
    error.code = 'NO_FORMAT';
    throw error;
  }

  if (options.pinnedItag) {
    const pinned = eligible.find((format) => Number(format.itag) === Number(options.pinnedItag));
    if (pinned) return pinned;
  }

  const original = eligible.filter(isOriginal);
  return preferredFormat(original.length ? original : eligible, options);
}

export function parseCipher(format) {
  const raw = format.signatureCipher || format.cipher;
  if (!raw) return null;
  const params = new URLSearchParams(raw);
  return {
    url: params.get('url') || params.get('u') || '',
    signature: params.get('sig') || params.get('signature') || '',
    obfuscated: params.get('s') || '',
    sparams: params.get('sparams') || params.get('sp') || 'signature'
  };
}

export function needsPlayerDecipher(format) {
  const cipher = parseCipher(format);
  if (cipher?.obfuscated) return true;
  const url = format.url || cipher?.url || '';
  if (!url) return true;
  try {
    return new URL(url).searchParams.has('n');
  } catch {
    return true;
  }
}

/**
 * Extract a direct playable URL. Handles:
 *  - plain "url"
 *  - signatureCipher/cipher containing "url" + "sig"
 *  - already deciphered "sig" URLs
 * Obfuscated "s" and throttling "n" require the player script (see
 * decipherWithYouTubeJS()).
 */
export function extractStreamUrl(format, options = {}) {
  const headers = {
    accept: '*/*',
    origin: 'https://www.youtube.com',
    referer: 'https://www.youtube.com/',
    'user-agent':
      options.userAgent ||
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15'
  };

  const info = {
    itag: Number(format.itag),
    mimeType: mimeOf(format),
    codecs: /codecs="([^"]+)"/.exec(String(format.mimeType || ''))?.[1] || '',
    bitrate: bitrateOf(format),
    sampleRate: sampleRateOf(format),
    contentLength: Number(format.contentLength || 0),
    audioQuality: format.audioQuality || null,
    headers
  };

  if (format.url && !new URL(format.url).searchParams.has('n')) {
    return { ...info, url: format.url };
  }

  const cipher = parseCipher(format);
  if (!cipher?.url) {
    const error = new Error('Format has no playable URL');
    error.code = 'NO_FORMAT';
    throw error;
  }

  if (cipher.obfuscated) {
    const error = new Error('Format requires obfuscated signature deciphering');
    error.code = 'DECIPHER';
    error.format = format;
    throw error;
  }

  const url = new URL(cipher.url);
  if (cipher.signature) url.searchParams.set(cipher.sparams, cipher.signature);

  if (url.searchParams.has('n')) {
    const error = new Error('Format URL requires n-parameter deciphering');
    error.code = 'DECIPHER';
    error.format = format;
    error.url = url.toString();
    throw error;
  }

  return { ...info, url: url.toString(), headers };
}

/**
 * Optional fallback for encrypted/throttled formats.
 * Requires the MIT-licensed `youtubei.js` package (not bundled):
 *   npm install youtubei.js
 */
export async function decipherWithYouTubeJS(videoId, options = {}) {
  let Innertube;
  try {
    ({ Innertube } = await import('youtubei.js'));
  } catch {
    return null;
  }

  const yt = await Innertube.create({
    lang: options.language || 'en',
    location: options.location || 'US',
    retrieve_player: true
  });
  const info = await yt.getInfo(videoId);
  const format = info.chooseFormat({
    type: 'audio',
    quality: options.quality === 'LOW' ? 'lowest' : 'best',
    format: options.format
  });
  const url = await format.decipher(yt.session.player);
  return {
    url,
    itag: Number(format.itag),
    mimeType: String(format.mime_type || '').split(';', 1)[0],
    codecs: format.codecs || '',
    bitrate: Number(format.bitrate || 0),
    sampleRate: Number(format.audio_sample_rate || 0),
    contentLength: Number(format.content_length || 0),
    headers: {
      accept: '*/*',
      origin: 'https://www.youtube.com',
      referer: 'https://www.youtube.com/'
    },
    decipheredWith: 'youtubei.js'
  };
}

export function parseTimestamp(value) {
  if (typeof value === 'number') return value;
  const text = String(value || '').trim();
  if (!text) return 0;

  const clock = /^(\d+):(\d{2})(?::(\d{2}))?/.exec(text);
  if (clock) {
    const a = Number(clock[1]);
    const b = Number(clock[2]);
    const c = clock[3] ? Number(clock[3]) : null;
    return c === null ? (a * 60 + b) * 1000 : (a * 3600 + b * 60 + c) * 1000;
  }

  const seconds = /^(\d+(?:\.\d+)?)s$/.exec(text);
  if (seconds) return Math.round(Number(seconds[1]) * 1000);
  return 0;
}
