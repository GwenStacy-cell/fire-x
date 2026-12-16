import path from 'path';
import fetch from 'node-fetch';
import { AttachmentBuilder, MessageFlags } from 'discord.js';
import { BULLET_EMOJI } from './emojis.js';

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.apng', '.avif']);
const VIDEO_EXTS = new Set(['.mp4', '.mov', '.webm', '.mkv', '.avi', '.m4v']);

const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const MAX_PRECACHE_FILE_BYTES = 4_000_000; // ~4 MB per eager message download to keep hot chat light
const MAX_TOTAL_CACHE_BYTES = 24 * 1024 * 1024; // 24 MB global memory budget
const FETCH_TIMEOUT_MS = 3500;
const INFLIGHT_WAIT_CAP_MS = 2000;

// Map<messageId, { createdAt, totalBufferBytes, items: Array<CachedMediaEntry> }>
const mediaCache = new Map();
// Map<messageId, Promise<void>>
const inflightPrecache = new Map();
let currentCachedBytes = 0;

const cacheCleanupTimer = setInterval(() => {
  pruneMediaCache(Date.now());
}, 60_000);
if (typeof cacheCleanupTimer.unref === 'function') {
  cacheCleanupTimer.unref();
}

export function getGuildUploadLimitBytes(guild) {
  const tier = Number(guild?.premiumTier || 0);
  if (tier >= 3) return 95_000_000;
  if (tier === 2) return 48_000_000;
  return 9_500_000;
}

export function formatMediaBytes(bytes = 0) {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function getExtFromUrlOrName(name = '', url = '') {
  const cleanUrl = String(url || '').split('?')[0].split('#')[0];
  const fromName = path.extname(String(name || '')).toLowerCase();
  if (fromName && fromName.length <= 10) return fromName;
  const fromUrl = path.extname(cleanUrl).toLowerCase();
  if (fromUrl && fromUrl.length <= 10) return fromUrl;
  return '';
}

export function classifyMediaType({ contentType = '', name = '', url = '', kindHint = '' } = {}) {
  const ct = String(contentType || '').toLowerCase().trim();
  const ext = getExtFromUrlOrName(name, url);

  if (kindHint === 'video' || ct.startsWith('video/') || VIDEO_EXTS.has(ext)) {
    return 'video';
  }
  if (kindHint === 'image' || (ct.startsWith('image/') && !ct.includes('svg')) || IMAGE_EXTS.has(ext)) {
    return 'image';
  }
  return 'file';
}

export function sanitizeAttachmentFilename(rawName = '', kind = 'file', index = 0, url = '') {
  const cleanUrl = String(url || '').split('?')[0].split('#')[0];
  const base = path.basename(String(rawName || '') || cleanUrl || '') || '';
  let ext = getExtFromUrlOrName(base, cleanUrl);

  if (!ext) {
    if (kind === 'video') ext = '.mp4';
    else if (kind === 'image') ext = '.png';
  }

  let stem = base ? path.basename(base, path.extname(base)) : '';
  stem = stem.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 64);
  if (!stem) {
    stem = `deleted_${kind}_${index + 1}`;
  }

  const safeExt = ext.replace(/[^a-zA-Z0-9.]/g, '').slice(0, 10);
  return `${stem}${safeExt}`;
}

export function collectMessageMediaCandidates(message) {
  if (!message) return [];
  const candidates = [];
  const seenUrls = new Set();

  const attachments = message.attachments;
  if (attachments && typeof attachments[Symbol.iterator] === 'function') {
    const iter = typeof attachments.values === 'function' ? attachments.values() : attachments;
    for (const att of iter) {
      if (!att) continue;
      const url = att.url || att.proxyURL || '';
      if (!url) continue;
      const proxyURL = att.proxyURL || url;
      const kind = classifyMediaType({
        contentType: att.contentType,
        name: att.name,
        url
      });
      seenUrls.add(url.split('?')[0]);
      seenUrls.add(proxyURL.split('?')[0]);
      candidates.push({
        id: att.id || null,
        name: att.name || '',
        contentType: att.contentType || '',
        kind,
        url,
        proxyURL,
        size: Number(att.size || 0),
        source: 'attachment'
      });
    }
  }

  // Also capture embed images/videos (GIFV/Tenor/Giphy/direct video & image embeds)
  const embeds = Array.isArray(message.embeds) ? message.embeds : [];
  for (const emb of embeds) {
    if (!emb) continue;
    const embType = String(emb.data?.type || emb.type || '').toLowerCase();

    const vid = emb.video || emb.data?.video;
    const vidUrl = vid?.proxyURL || vid?.proxy_url || vid?.url || '';
    if (vidUrl && !seenUrls.has(vidUrl.split('?')[0])) {
      seenUrls.add(vidUrl.split('?')[0]);
      candidates.push({
        id: null,
        name: '',
        contentType: 'video/mp4',
        kind: 'video',
        url: vid?.url || vidUrl,
        proxyURL: vidUrl,
        size: 0,
        source: 'embed_video'
      });
    }

    const img = emb.image || emb.data?.image;
    const imgUrl = img?.proxyURL || img?.proxy_url || img?.url || '';
    if (imgUrl && !seenUrls.has(imgUrl.split('?')[0])) {
      seenUrls.add(imgUrl.split('?')[0]);
      candidates.push({
        id: null,
        name: '',
        contentType: '',
        kind: classifyMediaType({ name: '', url: imgUrl, kindHint: 'image' }),
        url: img?.url || imgUrl,
        proxyURL: imgUrl,
        size: 0,
        source: 'embed_image'
      });
    }

    if (!vidUrl && !imgUrl && ['image', 'gifv', 'video'].includes(embType)) {
      const thumb = emb.thumbnail || emb.data?.thumbnail;
      const thumbUrl = thumb?.proxyURL || thumb?.proxy_url || thumb?.url || '';
      if (thumbUrl && !seenUrls.has(thumbUrl.split('?')[0])) {
        seenUrls.add(thumbUrl.split('?')[0]);
        candidates.push({
          id: null,
          name: '',
          contentType: '',
          kind: classifyMediaType({ name: '', url: thumbUrl, kindHint: 'image' }),
          url: thumb?.url || thumbUrl,
          proxyURL: thumbUrl,
          size: 0,
          source: 'embed_thumbnail'
        });
      }
    }
  }

  return candidates;
}

function pruneMediaCache(now = Date.now()) {
  for (const [msgId, entry] of mediaCache.entries()) {
    if (!entry || now - entry.createdAt > CACHE_TTL_MS) {
      currentCachedBytes = Math.max(0, currentCachedBytes - (entry?.totalBufferBytes || 0));
      mediaCache.delete(msgId);
    }
  }
  // FIFO / LRU eviction when memory ceiling is exceeded
  while (currentCachedBytes > MAX_TOTAL_CACHE_BYTES && mediaCache.size > 0) {
    const oldestKey = mediaCache.keys().next().value;
    const oldest = mediaCache.get(oldestKey);
    currentCachedBytes = Math.max(0, currentCachedBytes - (oldest?.totalBufferBytes || 0));
    mediaCache.delete(oldestKey);
  }
}

function storeMessageCacheEntry(messageId, items) {
  if (!messageId) return;
  const existing = mediaCache.get(messageId);
  if (existing) {
    currentCachedBytes = Math.max(0, currentCachedBytes - (existing.totalBufferBytes || 0));
    mediaCache.delete(messageId);
  }
  const totalBufferBytes = items.reduce((sum, it) => sum + (it.buffer ? it.buffer.length : 0), 0);
  mediaCache.set(messageId, {
    createdAt: Date.now(),
    totalBufferBytes,
    items
  });
  currentCachedBytes += totalBufferBytes;
  pruneMediaCache();
}

async function fetchMediaBuffer(primaryUrl, fallbackUrl, maxBytes = MAX_PRECACHE_FILE_BYTES) {
  const urlsToTry = [...new Set([primaryUrl, fallbackUrl].filter(Boolean))];
  for (const targetUrl of urlsToTry) {
    if (!/^https?:\/\//i.test(targetUrl)) continue;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(targetUrl, {
        signal: controller.signal,
        headers: { 'User-Agent': 'AthenaPrimeBot/1.0' }
      });
      if (!res.ok) continue;

      const contentLength = Number(res.headers.get('content-length') || 0);
      if (contentLength > 0 && contentLength > maxBytes) {
        return { buffer: null, contentType: res.headers.get('content-type') || '', tooLarge: true };
      }

      const arrBuf = await res.arrayBuffer();
      const buf = Buffer.from(arrBuf);
      if (!buf.length) continue;
      if (buf.length > maxBytes) {
        return { buffer: null, contentType: res.headers.get('content-type') || '', tooLarge: true };
      }
      return {
        buffer: buf,
        contentType: res.headers.get('content-type') || '',
        tooLarge: false
      };
    } catch {
      // Try fallback URL
    } finally {
      clearTimeout(timer);
    }
  }
  return { buffer: null, contentType: '', tooLarge: false };
}

/**
 * Eagerly caches image and video attachment buffers before Discord invalidates CDN links upon delete.
 * Safe to invoke without awaiting in messageCreate / messageUpdate.
 */
export function precacheMessageMedia(message, { force = false, maxFileBytes = MAX_PRECACHE_FILE_BYTES } = {}) {
  try {
    if (!message?.guild?.id || !message?.id) return null;
    if (message.author?.bot || message.webhookId) return null;

    const candidates = collectMessageMediaCandidates(message);
    if (candidates.length === 0) return null;
    if (!force && mediaCache.has(message.id)) return null;
    if (inflightPrecache.has(message.id)) return inflightPrecache.get(message.id);

    const task = (async () => {
      const cachedItems = [];
      for (let i = 0; i < candidates.length; i++) {
        const cand = candidates[i];
        const isVisual = cand.kind === 'image' || cand.kind === 'video';
        const knownSize = Number(cand.size || 0);

        let buffer = null;
        let detectedContentType = cand.contentType;
        let tooLarge = knownSize > maxFileBytes;

        if (isVisual && !tooLarge) {
          const downloaded = await fetchMediaBuffer(cand.proxyURL, cand.url, maxFileBytes);
          buffer = downloaded.buffer;
          if (downloaded.contentType) detectedContentType = downloaded.contentType;
          tooLarge = downloaded.tooLarge;
        }

        const finalKind = classifyMediaType({
          contentType: detectedContentType,
          name: cand.name,
          url: cand.url,
          kindHint: cand.kind
        });

        cachedItems.push({
          id: cand.id,
          name: sanitizeAttachmentFilename(cand.name, finalKind, i, cand.url || cand.proxyURL),
          contentType: detectedContentType,
          kind: finalKind,
          url: cand.url,
          proxyURL: cand.proxyURL,
          size: knownSize || (buffer ? buffer.length : 0),
          buffer,
          tooLarge
        });
      }

      storeMessageCacheEntry(message.id, cachedItems);
    })().catch(() => null).finally(() => {
      inflightPrecache.delete(message.id);
    });

    inflightPrecache.set(message.id, task);
    return task;
  } catch {
    return null;
  }
}

/**
 * Resolves images, videos, and attachment URLs for one or more deleted messages.
 * Uses pre-cached RAM buffers first and falls back to live proxyURL/CDN download if needed.
 */
export async function prepareDeletedMediaForMessages(messagesInput, guild) {
  const messages = (Array.isArray(messagesInput) ? messagesInput : [messagesInput]).filter(Boolean);
  const maxTotalBytes = getGuildUploadLimitBytes(guild);
  const maxSingleBytes = Math.min(maxTotalBytes, 25_000_000);

  const files = [];
  const galleryItems = [];
  const records = [];
  const mediaTextLines = [];
  const usedNames = new Set();
  const seenRecordKeys = new Set();

  let totalAttachedBytes = 0;
  let firstVisualUrl = null;

  const reserveUniqueName = (rawName, kind, idx, url) => {
    const clean = sanitizeAttachmentFilename(rawName, kind, idx, url);
    if (!usedNames.has(clean)) {
      usedNames.add(clean);
      return clean;
    }
    const ext = path.extname(clean);
    const stem = path.basename(clean, ext);
    let counter = 2;
    while (usedNames.has(`${stem}_${counter}${ext}`)) {
      counter++;
    }
    const unique = `${stem}_${counter}${ext}`;
    usedNames.add(unique);
    return unique;
  };

  let globalIndex = 0;
  for (const msg of messages) {
    if (!msg?.id) continue;

    // Wait briefly for any in-flight pre-cache started during messageCreate
    const pending = inflightPrecache.get(msg.id);
    if (pending) {
      await Promise.race([
        pending,
        new Promise(resolve => setTimeout(resolve, INFLIGHT_WAIT_CAP_MS))
      ]);
    }

    const cachedEntry = mediaCache.get(msg.id);
    const liveCandidates = collectMessageMediaCandidates(msg);

    // Merge cached items with any live candidates not already present
    const resolvedCandidates = [];
    const seenUrls = new Set();
    if (cachedEntry?.items?.length) {
      for (const item of cachedEntry.items) {
        seenUrls.add(String(item.url || '').split('?')[0]);
        resolvedCandidates.push({ ...item });
      }
    }
    for (const live of liveCandidates) {
      const key = String(live.url || '').split('?')[0];
      if (!seenUrls.has(key)) {
        seenUrls.add(key);
        resolvedCandidates.push({
          ...live,
          name: sanitizeAttachmentFilename(live.name, live.kind, globalIndex, live.url),
          buffer: null,
          tooLarge: Number(live.size || 0) > maxSingleBytes
        });
      }
    }

    // Consume cache entry once extracted so deleted buffers do not linger
    if (cachedEntry) {
      currentCachedBytes = Math.max(0, currentCachedBytes - (cachedEntry.totalBufferBytes || 0));
      mediaCache.delete(msg.id);
    }

    // Prioritize videos & images before generic files
    resolvedCandidates.sort((a, b) => {
      const score = (k) => (k === 'video' ? 0 : k === 'image' ? 1 : 2);
      return score(a.kind) - score(b.kind);
    });

    for (const item of resolvedCandidates) {
      const dedupeKey = `${item.url}|${item.name}`;
      if (seenRecordKeys.has(dedupeKey)) continue;
      seenRecordKeys.add(dedupeKey);

      const originalUrl = item.url || item.proxyURL || '';
      if (!firstVisualUrl && (item.kind === 'image' || item.kind === 'video') && originalUrl) {
        firstVisualUrl = item.proxyURL || originalUrl;
      }

      let buf = item.buffer || null;
      let tooLarge = Boolean(item.tooLarge) || (Number(item.size || 0) > maxSingleBytes);

      if (!buf && !tooLarge && (item.kind === 'image' || item.kind === 'video')) {
        const downloaded = await fetchMediaBuffer(item.proxyURL, item.url, maxSingleBytes);
        buf = downloaded.buffer;
        tooLarge = downloaded.tooLarge;
        if (downloaded.contentType) {
          item.kind = classifyMediaType({
            contentType: downloaded.contentType,
            name: item.name,
            url: originalUrl,
            kindHint: item.kind
          });
        }
      }

      const uniqueName = reserveUniqueName(item.name, item.kind, globalIndex++, originalUrl);
      const byteSize = buf ? buf.length : Number(item.size || 0);

      let savedInFiles = false;
      let skipReason = null;

      if (buf && (item.kind === 'image' || item.kind === 'video')) {
        if (files.length >= 10) {
          skipReason = '10-file message limit reached';
        } else if (totalAttachedBytes + buf.length > maxTotalBytes) {
          skipReason = 'Exceeded server upload size budget';
        } else {
          files.push(new AttachmentBuilder(buf, { name: uniqueName }));
          totalAttachedBytes += buf.length;
          savedInFiles = true;
          if (galleryItems.length < 10) {
            galleryItems.push({ media: { url: `attachment://${uniqueName}` } });
          }
        }
      } else if (tooLarge) {
        skipReason = `Exceeds ${formatMediaBytes(maxSingleBytes)} file limit`;
      } else if (!buf && (item.kind === 'image' || item.kind === 'video')) {
        skipReason = 'Discord CDN expired before download';
      } else if (item.kind === 'file') {
        skipReason = 'Non-media file URL preserved';
      }

      const kindLabel = item.kind === 'video' ? 'Video' : (item.kind === 'image' ? 'Image' : 'Attachment');
      const sizeStr = byteSize > 0 ? ` (${formatMediaBytes(byteSize)})` : '';
      const statusTag = savedInFiles ? 'Saved in log' : (skipReason ? `${skipReason}` : 'URL only');
      const linkText = originalUrl ? `[${uniqueName}](${originalUrl})` : `\`${uniqueName}\``;

      mediaTextLines.push(
        `-# ${BULLET_EMOJI} **${kindLabel}:** ${linkText}${sizeStr} — \`${statusTag}\`` +
        (originalUrl ? `\n-# Original URL: \`${originalUrl}\`` : '')
      );

      records.push({
        name: uniqueName,
        kind: item.kind,
        originalUrl,
        proxyURL: item.proxyURL || originalUrl,
        size: byteSize,
        savedInFiles,
        skipReason
      });
    }
  }

  return {
    files,
    galleryItems,
    records,
    mediaTextLines,
    hasMedia: records.length > 0,
    firstVisualUrl
  };
}

export async function prepareDeletedMediaForMessage(message) {
  return prepareDeletedMediaForMessages(message ? [message] : [], message?.guild || null);
}

function findFooterInsertIndex(componentsList = []) {
  for (let i = componentsList.length - 1; i >= 0; i--) {
    const comp = componentsList[i];
    if (comp?.type === 10 && typeof comp.content === 'string' && comp.content.includes('Athena Diagnostic Logs')) {
      if (i > 0 && componentsList[i - 1]?.type === 14) {
        return i - 1;
      }
      return i;
    }
  }
  return componentsList.length;
}

function totalCV2TextLength(containerComps = []) {
  let len = 0;
  for (const c of containerComps) {
    if (c?.type === 10 && typeof c.content === 'string') len += c.content.length;
  }
  return len;
}

/**
 * Inserts original media URLs and inline MediaGallery (images + videos) into a CV2 container
 * cleanly before the diagnostic footer while staying within Discord's 4000-character limit.
 */
export function injectMediaIntoCV2Components(innerComps, mediaBundle) {
  if (!Array.isArray(innerComps) || !mediaBundle?.hasMedia) return innerComps;

  const insertAt = findFooterInsertIndex(innerComps);
  const additions = [{ type: 14, divider: true }];

  if (mediaBundle.galleryItems.length > 0) {
    additions.push({ type: 12, items: mediaBundle.galleryItems.slice(0, 10) });
  }

  const currentChars = totalCV2TextLength(innerComps);
  const availableChars = Math.max(200, 3400 - currentChars);
  let header = `-# **Deleted Media & Original URL(s) (${mediaBundle.records.length}):**`;
  const fittedLines = [];
  let runningLen = header.length;

  for (const line of mediaBundle.mediaTextLines) {
    if (runningLen + line.length + 1 <= availableChars) {
      fittedLines.push(line);
      runningLen += line.length + 1;
    } else {
      fittedLines.push(`-# ${BULLET_EMOJI} *+${mediaBundle.mediaTextLines.length - fittedLines.length} more attachment(s) omitted for length*`);
      break;
    }
  }

  additions.push({
    type: 10,
    content: [header, ...fittedLines].join('\n')
  });

  innerComps.splice(insertAt, 0, ...additions);
  return innerComps;
}

/**
 * Convenience wrapper for CV2 msgDeletes payloads: resolves media from one or more deleted messages,
 * injects MediaGallery + original URLs before footer, and attaches files onto payload.
 */
export async function attachDeletedMediaToPayload(messagesInput, payload, guild) {
  if (!payload || !guild) return payload;
  const mediaBundle = await prepareDeletedMediaForMessages(messagesInput, guild);
  if (!mediaBundle?.hasMedia) return payload;

  const container = Array.isArray(payload.components)
    ? payload.components.find(c => c?.type === 17 && Array.isArray(c.components))
    : null;
  if (container) {
    injectMediaIntoCV2Components(container.components, mediaBundle);
  }

  if (mediaBundle.files.length > 0) {
    payload.files = Array.isArray(payload.files)
      ? [...payload.files, ...mediaBundle.files]
      : mediaBundle.files;
  }

  return payload;
}

/**
 * After Discord uploads the attached image/video files onto the msgDeletes log message,
 * edits the log message to append the permanent Discord CDN URLs of the saved files.
 */
export async function attachSavedMediaUrlsToSentLog(sentMsg, payload) {
  try {
    if (!sentMsg?.attachments || sentMsg.attachments.size === 0) return sentMsg;

    const savedAttachments = Array.from(sentMsg.attachments.values());
    if (savedAttachments.length === 0) return sentMsg;

    // Preserve existing attachments on PATCH so Discord keeps attachment:// references intact
    const preservedAttachments = savedAttachments.map(att => ({
      id: att.id,
      filename: att.name
    }));

    // Handle Components V2 container payloads (standard msgDeletes format)
    if (Array.isArray(payload?.components) && payload.components.length > 0) {
      const clonedComps = JSON.parse(JSON.stringify(payload.components));
      const container = clonedComps.find(c => c?.type === 17 && Array.isArray(c.components));
      if (!container) return sentMsg;

      const existingChars = totalCV2TextLength(container.components);
      const maxBlockChars = Math.max(220, 3900 - existingChars);

      const urlLines = ['-# **Saved Media URL(s) (Permanent Log Copies):**'];
      let blockLen = urlLines[0].length;

      for (const att of savedAttachments) {
        const kind = classifyMediaType({ contentType: att.contentType, name: att.name, url: att.url });
        const kindLabel = kind === 'video' ? 'Saved Video' : (kind === 'image' ? 'Saved Image' : 'Saved File');
        const fullLine = `-# ${BULLET_EMOJI} **${kindLabel}:** [${att.name}](${att.url})\n-# \`${att.url}\``;
        const shortLine = `-# ${BULLET_EMOJI} **${kindLabel}:** [${att.name}](${att.url})`;

        if (blockLen + fullLine.length + 1 <= maxBlockChars) {
          urlLines.push(fullLine);
          blockLen += fullLine.length + 1;
        } else if (blockLen + shortLine.length + 1 <= maxBlockChars) {
          urlLines.push(shortLine);
          blockLen += shortLine.length + 1;
        } else {
          break;
        }
      }

      if (urlLines.length <= 1) return sentMsg;

      const insertAt = findFooterInsertIndex(container.components);
      container.components.splice(insertAt, 0, {
        type: 10,
        content: urlLines.join('\n')
      });

      const edited = await sentMsg.edit({
        components: clonedComps,
        flags: MessageFlags.IsComponentsV2,
        attachments: preservedAttachments
      }).catch(() => null);

      return edited || sentMsg;
    }

    return sentMsg;
  } catch {
    return sentMsg;
  }
}

export function __getMediaCacheStatsForTesting() {
  return {
    entries: mediaCache.size,
    inflight: inflightPrecache.size,
    totalBytes: currentCachedBytes
  };
}

export function __clearMediaCacheForTesting() {
  mediaCache.clear();
  inflightPrecache.clear();
  currentCachedBytes = 0;
}
