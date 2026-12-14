import assert from 'node:assert/strict';
import {
  search,
  getTrackInfo,
  getStreamUrl,
  getUpNext,
  getLyrics
} from './src/index.js';

const QUERY = process.env.QUERY || 'Never Gonna Give You Up Rick Astley';
const VIDEO_ID = process.env.VIDEO_ID || 'dQw4w9WgXcQ';

function line(label, value) {
  console.log(`${label.padEnd(14)} ${value}`);
}

async function main() {
  console.log('\nArchiveTune scraper self-test');
  console.log('='.repeat(60));

  line('Search', QUERY);
  const songs = await search(QUERY, { type: 'song', limit: 5 });
  assert.ok(songs.length > 0, 'search returned no songs');
  assert.ok(songs[0].id && songs[0].title, 'search item missing id/title');
  line('Results', songs.length);
  line('First', `${songs[0].title} — ${songs[0].artists.join(', ')} (${songs[0].id})`);

  const albums = await search('Taylor Swift', { type: 'album', limit: 3 });
  assert.ok(albums.length > 0, 'album search returned nothing');
  line('Albums', albums.map((item) => item.title).join(' | '));

  line('Track info', VIDEO_ID);
  const info = await getTrackInfo(VIDEO_ID);
  assert.equal(info.id, VIDEO_ID);
  assert.ok(info.title, 'track info missing title');
  line('Title', info.title);
  line('Artist', info.artists.join(', ') || 'unknown');
  line('Duration', `${info.duration}s`);

  line('Stream URL', VIDEO_ID);
  const stream = await getStreamUrl(VIDEO_ID);
  assert.match(stream.url, /^https:\/\//, 'stream URL must be HTTPS');
  assert.ok(stream.itag, 'stream missing itag');
  assert.ok(stream.mimeType.startsWith('audio/'), 'stream must be audio');
  line('itag', stream.itag);
  line('Mime', `${stream.mimeType} ${stream.codecs}`.trim());
  line('Bitrate', `${stream.bitrate} bps`);
  line('Client', stream.client);

  const check = await fetch(stream.url, {
    headers: { ...stream.headers, range: 'bytes=0-2047' },
    redirect: 'follow'
  });
  assert.ok([200, 206].includes(check.status), `direct stream HTTP ${check.status}`);
  const bytes = Buffer.from(await check.arrayBuffer());
  assert.ok(bytes.length > 0, 'direct stream returned empty body');
  line('HTTP', `${check.status} (${bytes.length} bytes)`);
  line('Content-Type', check.headers.get('content-type') || 'unknown');

  line('Up next', VIDEO_ID);
  const upNext = await getUpNext(VIDEO_ID, { limit: 5 });
  assert.ok(upNext.length > 0, 'up next returned nothing');
  assert.ok(upNext[0].id, 'up next item missing id');
  line('Items', upNext.map((item) => item.title).join(' | '));

  line('Lyrics', 'lrclib');
  const lyrics = await getLyrics(VIDEO_ID, { provider: 'lrclib' });
  assert.ok(lyrics.plainLyrics || lyrics.syncedLyrics, 'lyrics are empty');
  line('Provider', lyrics.provider);
  line('Lines', lyrics.lines.length);
  line('Preview', (lyrics.plainLyrics || '').split('\n').slice(0, 2).join(' / '));

  console.log('='.repeat(60));
  console.log('OK — all scraper checks passed\n');
}

main().catch((error) => {
  console.error('\nFAILED:', error.message);
  if (error.code) console.error('Code:', error.code);
  if (error.status) console.error('Status:', error.status);
  console.error(error.stack);
  process.exitCode = 1;
});
