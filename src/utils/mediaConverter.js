import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import ffmpeg from 'fluent-ffmpeg';
import ffmpegPath from 'ffmpeg-static';
import { AttachmentBuilder } from 'discord.js';
import { isPinterestUrl, fetchPinterestMedia } from './pinterest.js';

const execFileAsync = promisify(execFile);

if (ffmpegPath) {
  try {
    ffmpeg.setFfmpegPath(ffmpegPath);
  } catch (err) {
    console.error('[MediaConverter] Failed to set ffmpeg-static path:', err.message);
  }
}

const TEMP_DIR = path.resolve('temp_media');
if (!fs.existsSync(TEMP_DIR)) fs.mkdirSync(TEMP_DIR, { recursive: true });

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const DIRECT_MEDIA_EXT_RE = /\.(mp4|mov|webm|mkv|avi|m4v|gif)(?:[?#].*)?$/i;
const MAX_INPUT_BYTES = 25 * 1024 * 1024; // 25MB

const KLIPY_CATEGORY_MAP = {
  gif: 'gifs',
  gifs: 'gifs',
  clip: 'clips',
  clips: 'clips',
  sticker: 'stickers',
  stickers: 'stickers',
  meme: 'memes',
  memes: 'memes'
};

/**
 * Normalizes and validates an HTTP(S) URL, rejecting loopback/private IPv4 targets.
 */
function normalizeSafeHttpUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  let cleaned = rawUrl.trim().replace(/^<+|>+$/g, '').replace(/[>\]\)\.,;]+$/, '').trim();
  if (!cleaned) return null;
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host === '169.254.169.254' ||
      host.startsWith('127.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Infers an ffmpeg-friendly extension from MIME type first, then URL pathname.
 */
function inferMediaExt(urlOrPath = '', contentType = '') {
  const ct = String(contentType || '').toLowerCase().split(';')[0].trim();
  const mimeMap = {
    'video/mp4': 'mp4',
    'video/webm': 'webm',
    'video/quicktime': 'mov',
    'video/x-matroska': 'mkv',
    'video/x-msvideo': 'avi',
    'image/gif': 'gif',
    'image/webp': 'webp'
  };
  if (mimeMap[ct]) return mimeMap[ct];

  try {
    const pathname = new URL(urlOrPath).pathname.toLowerCase();
    const match = pathname.match(/\.([a-z0-9]{2,5})$/i);
    if (match) {
      const ext = match[1].toLowerCase();
      if (ext === 'gifv') return 'mp4';
      if (['mp4', 'webm', 'mov', 'mkv', 'avi', 'm4v', 'gif', 'webp'].includes(ext)) return ext;
    }
  } catch {}
  return 'mp4';
}

function pickKlipyAsset(fileObj) {
  if (!fileObj || typeof fileObj !== 'object') return null;
  const tiers = ['hd', 'md', 'sm', 'xs'];
  const formats = ['mp4', 'webm', 'gif']; // Prefer video/gif over animated webp (unsupported by ffmpeg-static)
  for (const tier of tiers) {
    for (const fmt of formats) {
      const url = fileObj?.[tier]?.[fmt]?.url;
      if (url && typeof url === 'string') {
        return { url, ext: fmt };
      }
    }
  }
  return null;
}

async function resolveKlipyUrl(parsedUrl) {
  const apiKey = process.env.KLIPY_API_KEY || process.env.KILPY_API_KEY;
  const segments = parsedUrl.pathname.split('/').filter(Boolean);
  // Strip optional 2-letter locale prefix (e.g. /en/gifs/<slug>)
  const startIdx = (segments[0] && /^[a-z]{2}$/i.test(segments[0]) && segments.length > 2) ? 1 : 0;
  const rawCat = (segments[startIdx] || '').toLowerCase();
  const category = KLIPY_CATEGORY_MAP[rawCat] || 'gifs';
  const rawSlug = decodeURIComponent(segments[startIdx + 1] || segments[segments.length - 1] || '').trim();
  const slug = rawSlug.replace(/\.(html?|php)$/i, '');

  if (!apiKey || !slug) return null;

  const tryApiPath = async (apiPath) => {
    try {
      const res = await fetch(`https://api.klipy.com/api/v1/${apiKey}/${apiPath}`, {
        headers: { 'Accept': 'application/json', 'User-Agent': BROWSER_UA },
        signal: AbortSignal.timeout(8000)
      });
      if (!res.ok) return null;
      const json = await res.json();
      const data = json?.data;
      if (Array.isArray(data)) return data;
      if (Array.isArray(data?.data)) return data.data;
      if (data && typeof data === 'object' && data.file) return [data];
      return null;
    } catch {
      return null;
    }
  };

  // 1. Direct slug lookup -> items?slugs=... -> keyword search fallback
  let items = await tryApiPath(`${category}/${encodeURIComponent(slug)}`);
  if (!items?.length) {
    items = await tryApiPath(`${category}/items?slugs=${encodeURIComponent(slug)}`);
  }
  if (!items?.length) {
    const queryWords = slug.replace(/-[a-z0-9]{6,}$/i, '').replace(/[-_]+/g, ' ').trim();
    if (queryWords) {
      const searchItems = await tryApiPath(`${category}/search?q=${encodeURIComponent(queryWords)}&locale=en`);
      if (searchItems?.length) {
        const exact = searchItems.find(it => it?.slug === slug) || searchItems[0];
        items = exact ? [exact] : null;
      }
    }
  }

  const chosen = items?.[0];
  const asset = pickKlipyAsset(chosen?.file);
  if (!asset) return null;
  return {
    url: asset.url,
    ext: asset.ext,
    title: chosen?.slug || slug,
    source: 'klipy'
  };
}

async function resolveGiphyUrl(parsedUrl) {
  const pathStr = parsedUrl.pathname;
  const giphyIdMatch = pathStr.match(/\/(?:gifs|clips|stickers)\/(?:[^/]+-)?([a-zA-Z0-9]+)\/?$/i) ||
                       pathStr.match(/\/media\/(?:v\d+\.[^/]+\/)?([a-zA-Z0-9]+)\//i);
  const giphyId = giphyIdMatch?.[1];
  if (giphyId) {
    const mp4Candidate = `https://i.giphy.com/media/${giphyId}/giphy.mp4`;
    try {
      const headRes = await fetch(mp4Candidate, { method: 'HEAD', signal: AbortSignal.timeout(5000) });
      if (headRes.ok) return { url: mp4Candidate, ext: 'mp4', title: giphyId, source: 'giphy' };
    } catch {}
  }
  try {
    const oembedRes = await fetch(`https://giphy.com/services/oembed?url=${encodeURIComponent(parsedUrl.href)}`, {
      headers: { 'Accept': 'application/json', 'User-Agent': BROWSER_UA },
      signal: AbortSignal.timeout(6000)
    });
    if (oembedRes.ok) {
      const meta = await oembedRes.json();
      if (meta?.url) return { url: meta.url, ext: inferMediaExt(meta.url), title: giphyId || 'giphy', source: 'giphy' };
    }
  } catch {}
  return null;
}

async function resolveTenorUrl(parsedUrl) {
  try {
    const oembedRes = await fetch(`https://tenor.com/oembed?url=${encodeURIComponent(parsedUrl.href)}`, {
      headers: { 'Accept': 'application/json', 'User-Agent': BROWSER_UA },
      signal: AbortSignal.timeout(6000)
    });
    if (oembedRes.ok) {
      const meta = await oembedRes.json();
      if (meta?.url && DIRECT_MEDIA_EXT_RE.test(meta.url)) {
        return { url: meta.url, ext: inferMediaExt(meta.url), title: 'tenor_gif', source: 'tenor' };
      }
    }
  } catch {}
  return null;
}

function extractHtmlVideoUrl(html, baseUrl) {
  if (!html || typeof html !== 'string') return null;
  const patterns = [
    /<meta[^>]+property=["']og:video:secure_url["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:video:secure_url["']/i,
    /<meta[^>]+property=["']og:video(?::url)?["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:video(?::url)?["']/i,
    /<meta[^>]+name=["']twitter:player:stream["'][^>]+content=["']([^"']+)["']/i,
    /"contentUrl"\s*:\s*"([^"]+)"/i,
    /<(?:video|source)[^>]+src=["']([^"']+)["']/i,
    /(https:\/\/(?:static\.klipy\.com|media\d*\.tenor\.com|media\d*\.giphy\.com|i\.giphy\.com|v\.redd\.it|video\.twimg\.com)\/[^\s"'<>\\]+\.(?:mp4|webm|gif))/i
  ];
  for (const re of patterns) {
    const m = html.match(re);
    if (m?.[1]) {
      try {
        const resolved = new URL(m[1].replace(/\\u002F/gi, '/').replace(/&amp;/g, '&'), baseUrl).href;
        if (normalizeSafeHttpUrl(resolved)) return resolved;
      } catch {}
    }
  }
  return null;
}

/**
 * Resolves social/GIF share pages (Klipy, Tenor, Giphy, Pinterest, Imgur gifv) to a direct media asset URL.
 */
export async function resolveRemoteMediaUrl(rawUrl) {
  const parsed = normalizeSafeHttpUrl(rawUrl);
  if (!parsed) throw new Error('Invalid or unsupported media URL.');

  const href = parsed.href;
  const host = parsed.hostname.toLowerCase();

  // Imgur .gifv -> .mp4
  if (/\.gifv(?:[?#].*)?$/i.test(href)) {
    const mp4Href = href.replace(/\.gifv(?=[?#]|$)/i, '.mp4');
    return { url: mp4Href, ext: 'mp4', source: 'direct' };
  }

  // Fast pass-through for direct media CDN URLs
  if (DIRECT_MEDIA_EXT_RE.test(parsed.pathname)) {
    return { url: href, ext: inferMediaExt(href), source: 'direct' };
  }

  if (isPinterestUrl(href)) {
    const pinRes = await fetchPinterestMedia(href).catch(() => null);
    if (pinRes?.mediaUrl) {
      return { url: pinRes.mediaUrl, ext: inferMediaExt(pinRes.mediaUrl), title: 'pinterest_video', source: 'pinterest' };
    }
  }

  if (host === 'klipy.com' || host.endsWith('.klipy.com')) {
    const klipyRes = await resolveKlipyUrl(parsed);
    if (klipyRes) return klipyRes;
  }

  if (host === 'giphy.com' || host.endsWith('.giphy.com') || host === 'gph.is') {
    const giphyRes = await resolveGiphyUrl(parsed);
    if (giphyRes) return giphyRes;
  }

  if (host === 'tenor.com' || host.endsWith('.tenor.com')) {
    const tenorRes = await resolveTenorUrl(parsed);
    if (tenorRes) return tenorRes;
  }

  return { url: href, ext: inferMediaExt(href), source: 'direct' };
}

async function fetchMediaBinaryFromUrl(url) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': BROWSER_UA,
      'Accept': 'video/mp4,video/webm,video/*;q=0.9,image/gif;q=0.8,*/*;q=0.5',
      'Accept-Language': 'en-US,en;q=0.9'
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(20000)
  });

  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: Failed to fetch video resource`);
  }

  const contentType = String(res.headers.get('content-type') || '').toLowerCase();
  const declaredSize = Number(res.headers.get('content-length') || 0);
  if (declaredSize > MAX_INPUT_BYTES) {
    throw new Error('Remote video exceeds the 25MB processing limit.');
  }

  if (contentType.includes('text/html') || contentType.includes('application/xhtml')) {
    const html = (await res.text()).slice(0, 512 * 1024);
    const extractedUrl = extractHtmlVideoUrl(html, res.url || url);
    if (!extractedUrl) {
      throw new Error('The provided webpage does not expose a direct downloadable video or GIF.');
    }
    return fetchMediaBinaryFromUrl(extractedUrl);
  }

  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length > MAX_INPUT_BYTES) {
    throw new Error('Remote video exceeds the 25MB processing limit.');
  }
  if (buffer.length < 64) {
    throw new Error('Downloaded media stream is empty or invalid.');
  }

  const ext = inferMediaExt(res.url || url, contentType);
  if (ext === 'webp') {
    throw new Error('Animated WebP streams are not directly decodable without MP4/GIF source.');
  }
  return { buffer, ext, resolvedUrl: res.url || url };
}

async function tryYtDlpFallback(url, fileId) {
  try {
    const { downloadYtDlp } = await import('./mediaDownloader.js');
    const ytdlpPath = await downloadYtDlp();
    const ytdlpTarget = path.join(TEMP_DIR, `yt_${fileId}.mp4`);
    await execFileAsync(ytdlpPath, [
      ...(ffmpegPath ? ['--ffmpeg-location', ffmpegPath] : []),
      '-f', 'best[ext=mp4][filesize<25M]/bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[filesize<25M]/best',
      '--no-playlist',
      '--max-filesize', '25M',
      '-o', ytdlpTarget,
      url
    ], { timeout: 25000 });

    if (fs.existsSync(ytdlpTarget) && fs.statSync(ytdlpTarget).size > 64) {
      return { tempPath: ytdlpTarget, ext: 'mp4', sizeBytes: fs.statSync(ytdlpTarget).size };
    }
  } catch {}
  return null;
}

/**
 * Format raw bytes into human-readable unit
 */
export function formatBytes(bytes, decimals = 2) {
  if (!bytes || bytes === 0) return '0 B';
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
}

/**
 * Downloads a video from URL or writes a Buffer to a temporary file,
 * then converts it to an animated looping GIF using dual-pass palette generation.
 * 
 * @param {string|Buffer} input Video URL, local path, or raw Buffer
 * @param {object} [options]
 * @param {number} [options.duration=15] Max duration in seconds (1 to 30)
 * @param {number} [options.fps=15] Frames per second (8 to 25)
 * @param {number} [options.width=480] Max width in pixels (height auto-scaled)
 * @param {number} [options.speed=1.0] Speed multiplier (0.5 to 3.0)
 * @param {number} [options.maxBytes=8388608] Target maximum file size (8MB)
 * @param {boolean} [options.returnMetadata=false] If true, returns { buffer, ...meta }
 * @returns {Promise<Buffer|object>}
 */
export async function convertMp4ToGif(input, options = {}) {
  const fileId = crypto.randomBytes(8).toString('hex');
  let inputPath = path.join(TEMP_DIR, `in_${fileId}.mp4`);
  const outputPath = path.join(TEMP_DIR, `out_${fileId}.gif`);

  const maxDuration = Math.max(1, Math.min(Number(options.duration) || 15, 30));
  const targetFps = Math.max(8, Math.min(Number(options.fps) || 15, 25));
  const targetWidth = Math.max(160, Math.min(Number(options.width) || 480, 720));
  const speedMult = Math.max(0.5, Math.min(Number(options.speed) || 1.0, 3.0));
  const maxBytes = options.maxBytes || 8 * 1024 * 1024; // 8MB

  let inputSizeBytes = 0;

  try {
    // 1. Prepare input source
    if (Buffer.isBuffer(input)) {
      inputSizeBytes = input.length;
      fs.writeFileSync(inputPath, input);
    } else if (typeof input === 'string') {
      const normalized = normalizeSafeHttpUrl(input);
      if (normalized) {
        const primary = await resolveRemoteMediaUrl(normalized.href).catch(() => ({
          url: normalized.href,
          ext: inferMediaExt(normalized.href),
          source: 'direct'
        }));

        const candidates = [...new Set([
          primary?.url,
          ...(Array.isArray(options.fallbackUrls) ? options.fallbackUrls : []),
          normalized.href
        ].filter(Boolean))];

        let fetched = null;
        let lastErr = null;
        for (const candidateUrl of candidates) {
          if (!normalizeSafeHttpUrl(candidateUrl)) continue;
          try {
            fetched = await fetchMediaBinaryFromUrl(candidateUrl);
            if (fetched) break;
          } catch (err) {
            lastErr = err;
          }
        }

        if (fetched) {
          inputPath = path.join(TEMP_DIR, `in_${fileId}.${fetched.ext || 'mp4'}`);
          inputSizeBytes = fetched.buffer.length;
          fs.writeFileSync(inputPath, fetched.buffer);
        } else {
          // Universal yt-dlp fallback for social media/video page URLs (skipped if disabled in tests)
          const ytResult = options.disableYtDlp ? null : await tryYtDlpFallback(normalized.href, fileId);
          if (ytResult) {
            inputPath = ytResult.tempPath;
            inputSizeBytes = ytResult.sizeBytes;
          } else {
            throw lastErr || new Error('Failed to fetch video resource');
          }
        }
      } else if (/^https?:\/\//i.test(input.trim())) {
        throw new Error('Blocked or invalid remote media URL.');
      } else if (fs.existsSync(input)) {
        const stats = fs.statSync(input);
        inputSizeBytes = stats.size;
        inputPath = path.join(TEMP_DIR, `in_${fileId}.${inferMediaExt(input)}`);
        fs.copyFileSync(input, inputPath);
      } else {
        throw new Error('Invalid input source: File not found');
      }
    } else {
      throw new Error('Unsupported input type for video conversion');
    }

    // 2. Build high-quality dual-pass palette filter
    // Video speed filter: setpts=(1/speed)*PTS
    const speedFilter = speedMult !== 1.0 ? `setpts=${(1 / speedMult).toFixed(2)}*PTS,` : '';
    const vfPreset = `${speedFilter}fps=${targetFps},scale=${targetWidth}:-1:flags=lanczos,split[s0][s1];[s0]palettegen=stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3`;

    // 3. First-pass encoding
    await new Promise((resolve, reject) => {
      ffmpeg(inputPath)
        .duration(maxDuration)
        .outputOptions(['-vf', vfPreset, '-loop', '0'])
        .toFormat('gif')
        .on('end', resolve)
        .on('error', reject)
        .save(outputPath);
    });

    let gifBuffer = fs.readFileSync(outputPath);

    // 4. File-size safeguard: If output exceeds maxBytes (e.g. 8MB), perform auto-optimization
    if (gifBuffer.length > maxBytes) {
      const fallbackVf = `${speedFilter}fps=10,scale=340:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=128:stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=2`;
      const fallbackOut = path.join(TEMP_DIR, `fallback_${fileId}.gif`);
      try {
        await new Promise((resolve, reject) => {
          ffmpeg(inputPath)
            .duration(Math.min(maxDuration, 10))
            .outputOptions(['-vf', fallbackVf, '-loop', '0'])
            .toFormat('gif')
            .on('end', resolve)
            .on('error', reject)
            .save(fallbackOut);
        });
        if (fs.existsSync(fallbackOut)) {
          const compBuffer = fs.readFileSync(fallbackOut);
          if (compBuffer.length < gifBuffer.length) {
            gifBuffer = compBuffer;
          }
          fs.unlinkSync(fallbackOut);
        }
      } catch (fbErr) {
        // Fallback error, retain first-pass buffer
      }
    }

    // Attach metadata properties directly to Buffer for backwards compatibility
    gifBuffer.duration = maxDuration;
    gifBuffer.fps = targetFps;
    gifBuffer.width = targetWidth;
    gifBuffer.sizeBytes = gifBuffer.length;
    gifBuffer.originalSizeBytes = inputSizeBytes;

    if (options.returnMetadata) {
      return {
        buffer: gifBuffer,
        duration: maxDuration,
        fps: targetFps,
        width: targetWidth,
        sizeBytes: gifBuffer.length,
        originalSizeBytes: inputSizeBytes
      };
    }

    return gifBuffer;
  } finally {
    // Guaranteed cleanup
    try { if (fs.existsSync(inputPath)) fs.unlinkSync(inputPath); } catch {}
    try { if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath); } catch {}
  }
}

/**
 * Helper to upload the converted GIF buffer to Discord using a Webhook or Channel.
 */
export async function uploadGifToDiscord(interaction, gifBuffer, filename = 'converted.gif') {
  const attachment = new AttachmentBuilder(gifBuffer, { name: filename });
  
  const message = await interaction.channel.send({
    content: '*(Internal Processing: Uploading converted GIF)*',
    files: [attachment]
  });

  const attachmentUrl = message.attachments.first().url;
  await message.delete().catch(() => null);
  return attachmentUrl;
}
