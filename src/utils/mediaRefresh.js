import fs from 'fs';
import path from 'path';
import { AttachmentBuilder } from 'discord.js';
import { isValidImageUrl } from './helpers.js';

const WELCOME_MEDIA_DIR = path.resolve('data', 'welcome_media');
const MAX_LOCAL_CACHE_BYTES = 8 * 1024 * 1024;
const HEALTH_CACHE_TTL_MS = 15 * 60 * 1000;
const REFRESH_GRACE_SECONDS = 30 * 60;

const urlHealthCache = new Map(); // url -> { ok, contentType, checkedAt }

const MEDIA_FIELDS = ['image', 'thumbnailUrl', 'fromIcon', 'footerIcon'];
const EXT_BY_MIME = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/avif': 'avif'
};

/**
 * Matches Discord attachment CDN links that carry expiring signed query tokens (?ex=...&hm=...).
 */
export function isDiscordAttachmentCdnUrl(url) {
  if (!url || typeof url !== 'string') return false;
  return /^https?:\/\/(?:cdn\.discordapp\.com|media\.discordapp\.net)\/attachments\/\d+\/\d+\/[^?#]+/i.test(url.trim());
}

/**
 * Checks whether a Discord CDN attachment URL is expired or within `graceSeconds` of expiry.
 */
export function isDiscordCdnExpiredOrExpiring(url, graceSeconds = REFRESH_GRACE_SECONDS) {
  if (!isDiscordAttachmentCdnUrl(url)) return false;
  try {
    const parsed = new URL(url.trim());
    const exHex = parsed.searchParams.get('ex');
    if (!exHex) return true;
    const exSeconds = parseInt(exHex, 16);
    if (!Number.isFinite(exSeconds) || exSeconds <= 0) return true;
    return exSeconds * 1000 <= Date.now() + graceSeconds * 1000;
  } catch {
    return true;
  }
}

/**
 * Calls Discord's `/attachments/refresh-urls` endpoint in batches to obtain fresh signed URLs.
 */
export async function refreshDiscordCdnUrls(urls, client = null) {
  const unique = [...new Set((urls || []).filter(isDiscordAttachmentCdnUrl).map((u) => u.trim()))];
  const result = new Map();
  if (unique.length === 0) return result;

  const botToken = client?.token || client?.rest?.token || process.env.DISCORD_TOKEN;

  for (let i = 0; i < unique.length; i += 50) {
    const batch = unique.slice(i, i + 50);
    let data = null;

    if (client?.rest && typeof client.rest.post === 'function') {
      data = await client.rest.post('/attachments/refresh-urls', {
        body: { attachment_urls: batch }
      }).catch(() => null);
    }

    if (!data && botToken) {
      const resp = await fetch('https://discord.com/api/v10/attachments/refresh-urls', {
        method: 'POST',
        headers: {
          Authorization: `Bot ${botToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ attachment_urls: batch })
      }).catch(() => null);
      if (resp?.ok) {
        data = await resp.json().catch(() => null);
      }
    }

    for (const entry of (data?.refreshed_urls || [])) {
      if (entry?.original && entry?.refreshed) {
        result.set(entry.original, entry.refreshed);
      }
    }
  }

  return result;
}

export function invalidateMediaHealthCache(url = null) {
  if (!url) {
    urlHealthCache.clear();
    return;
  }
  urlHealthCache.delete(String(url).trim());
}

/**
 * Verifies HTTP reachability of an external/CDN media URL (`2xx`). Uses a short TTL cache.
 */
export async function probeMediaUrl(url, timeoutMs = 4500) {
  if (!isValidImageUrl(url)) return { ok: false, status: 0, contentType: null };
  const cleanUrl = url.trim();
  const cached = urlHealthCache.get(cleanUrl);
  if (cached && Date.now() - cached.checkedAt < HEALTH_CACHE_TTL_MS && !isDiscordCdnExpiredOrExpiring(cleanUrl, 120)) {
    return { ok: cached.ok, status: cached.status || 200, contentType: cached.contentType };
  }

  const attempt = async (method, extraHeaders = {}) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(cleanUrl, {
        method,
        headers: { 'User-Agent': 'AthenaPrimeBot/1.0', ...extraHeaders },
        signal: controller.signal
      });
      return res;
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    let res = await attempt('HEAD');
    if (res.status === 405 || res.status === 501 || res.status === 403) {
      res = await attempt('GET', { Range: 'bytes=0-0' });
    }
    if (res.status === 403 || res.status === 416) {
      res = await attempt('GET');
    }
    const ct = res.headers?.get?.('content-type') || '';
    const isMediaType = !ct || ct.startsWith('image/') || ct.startsWith('video/') || ct === 'application/octet-stream';
    const ok = res.ok && isMediaType;
    urlHealthCache.set(cleanUrl, { ok, status: res.status, contentType: ct, checkedAt: Date.now() });
    return { ok, status: res.status, contentType: ct };
  } catch {
    return { ok: false, status: 0, contentType: null };
  }
}

function sanitizeKeySegment(val) {
  return String(val || '').replace(/[^a-zA-Z0-9_-]/g, '');
}

function getLocalMediaMatches(guildId, type, field) {
  const prefix = `${sanitizeKeySegment(guildId)}_${sanitizeKeySegment(type)}_${sanitizeKeySegment(field)}.`;
  if (!fs.existsSync(WELCOME_MEDIA_DIR)) return [];
  try {
    return fs.readdirSync(WELCOME_MEDIA_DIR)
      .filter((name) => name.startsWith(prefix))
      .map((name) => path.join(WELCOME_MEDIA_DIR, name));
  } catch {
    return [];
  }
}

/**
 * Stores a local fallback copy of a live welcome/leave media image (`<= 8 MB`)
 * so even deleted external/Discord uploads remain renderable as attachments.
 */
export async function cacheWelcomeMediaFile(guildId, type, field, url) {
  if (!guildId || !type || !field || !isValidImageUrl(url)) return null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    let res;
    try {
      res = await fetch(url.trim(), { headers: { 'User-Agent': 'AthenaPrimeBot/1.0' }, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) return null;

    const ct = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const contentLen = Number(res.headers.get('content-length') || 0);
    if (contentLen > MAX_LOCAL_CACHE_BYTES) return null;

    const arrBuf = await res.arrayBuffer();
    if (!arrBuf || arrBuf.byteLength === 0 || arrBuf.byteLength > MAX_LOCAL_CACHE_BYTES) return null;

    const extFromUrl = (() => {
      try {
        const p = new URL(url.trim()).pathname.toLowerCase();
        const m = p.match(/\.([a-z0-9]{2,5})$/);
        return m ? m[1] : null;
      } catch {
        return null;
      }
    })();
    const ext = EXT_BY_MIME[ct] || (['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(extFromUrl) ? extFromUrl : 'png');

    fs.mkdirSync(WELCOME_MEDIA_DIR, { recursive: true });
    for (const oldFile of getLocalMediaMatches(guildId, type, field)) {
      if (!oldFile.endsWith(`.${ext}`)) {
        try { fs.unlinkSync(oldFile); } catch {}
      }
    }

    const fileName = `${sanitizeKeySegment(guildId)}_${sanitizeKeySegment(type)}_${sanitizeKeySegment(field)}.${ext}`;
    const fullPath = path.join(WELCOME_MEDIA_DIR, fileName);
    const tmpPath = `${fullPath}.tmp`;
    fs.writeFileSync(tmpPath, Buffer.from(arrBuf));
    try {
      fs.renameSync(tmpPath, fullPath);
    } catch {
      fs.writeFileSync(fullPath, Buffer.from(arrBuf));
    }
    return fullPath;
  } catch {
    return null;
  }
}

/**
 * Deletes local fallback cache for a specific welcome/leave field when cleared or updated.
 */
export function clearCachedWelcomeMediaFile(guildId, type, field) {
  for (const oldFile of getLocalMediaMatches(guildId, type, field)) {
    try { fs.unlinkSync(oldFile); } catch {}
  }
}

/**
 * Returns a local `AttachmentBuilder` + `attachment://...` reference if cached on disk.
 */
export function getCachedWelcomeMediaAttachment(guildId, type, field) {
  const matches = getLocalMediaMatches(guildId, type, field);
  for (const filePath of matches) {
    try {
      const stat = fs.statSync(filePath);
      if (stat.isFile() && stat.size > 0 && stat.size <= MAX_LOCAL_CACHE_BYTES) {
        const buffer = fs.readFileSync(filePath);
        const ext = path.extname(filePath) || '.png';
        const attachmentName = `${sanitizeKeySegment(type)}_${sanitizeKeySegment(field)}${ext}`;
        return {
          attachment: new AttachmentBuilder(buffer, { name: attachmentName }),
          attachmentUrl: `attachment://${attachmentName}`
        };
      }
    } catch {}
  }
  return null;
}

/**
 * Resolves, auto-refreshes, validates, and builds attachment fallbacks for welcome/leave media URLs.
 * Ensures Discord CDN `?ex=` expirations or deleted source attachments never leave broken black boxes.
 */
export async function resolveWelcomeConfigMedia(guildId, cfg, { client = null, type = 'welcome' } = {}) {
  if (!cfg || typeof cfg !== 'object') {
    return { resolvedCfg: cfg, files: [], dirty: false, brokenFields: [] };
  }

  const resolvedCfg = { ...cfg };
  const files = [];
  const brokenFields = [];
  let dirty = false;

  // Gather candidate CDN URLs that need proactive refresh
  const candidates = [];
  const fieldUrls = new Map();
  for (const field of MEDIA_FIELDS) {
    const raw = resolvedCfg[field];
    if (!raw || typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    // Skip dynamic placeholder tokens ({avatar}, {server.icon}, etc.)
    if (trimmed.includes('{')) continue;
    if (!isValidImageUrl(trimmed)) continue;
    fieldUrls.set(field, trimmed);
    if (isDiscordAttachmentCdnUrl(trimmed)) {
      candidates.push(trimmed);
    }
  }

  // Batch refresh Discord CDN URLs if expiring/expired OR if probing reports non-2xx
  const needRefresh = new Set();
  for (const u of candidates) {
    if (isDiscordCdnExpiredOrExpiring(u)) {
      needRefresh.add(u);
    } else {
      const probe = await probeMediaUrl(u);
      if (!probe.ok) needRefresh.add(u);
    }
  }

  const refreshedMap = needRefresh.size > 0
    ? await refreshDiscordCdnUrls([...needRefresh], client)
    : new Map();

  for (const [field, originalUrl] of fieldUrls.entries()) {
    const refreshedUrl = refreshedMap.get(originalUrl) || originalUrl;
    const probe = await probeMediaUrl(refreshedUrl);

    if (probe.ok) {
      if (refreshedUrl !== originalUrl) {
        resolvedCfg[field] = refreshedUrl;
        dirty = true;
      }
      // Keep local fallback copy warm whenever no local cache exists yet or URL changed
      if (guildId && (refreshedUrl !== originalUrl || getLocalMediaMatches(guildId, type, field).length === 0)) {
        cacheWelcomeMediaFile(guildId, type, field, refreshedUrl).catch(() => null);
      }
      continue;
    }

    // Remote URL returned 404/error even after refresh -> try local cached fallback attachment
    const cachedAtt = guildId ? getCachedWelcomeMediaAttachment(guildId, type, field) : null;
    if (cachedAtt) {
      resolvedCfg[field] = cachedAtt.attachmentUrl;
      files.push(cachedAtt.attachment);
    } else {
      brokenFields.push({ field, url: refreshedUrl, status: probe.status || 404 });
    }
  }

  return { resolvedCfg, files, dirty, brokenFields };
}

/**
 * Background startup warm-up: refreshes expiring Discord CDN links across all configured
 * welcome/leave setups and pre-caches healthy media files locally under `data/welcome_media/`.
 */
export async function warmAllWelcomeMedia(db, client = null) {
  if (!db?.cache) return { refreshedGuilds: 0 };
  const guildIds = new Set([
    ...Object.keys(db.cache.welcome || {}),
    ...Object.keys(db.cache.leave || {})
  ]);
  if (guildIds.size === 0) return { refreshedGuilds: 0 };

  let refreshedGuilds = 0;
  const { syncWelcomeLeaveToMongoNow } = await import('./mongoSync.js').catch(() => ({}));

  for (const gid of guildIds) {
    let changed = false;
    for (const [kind, getter, setter] of [
      ['welcome', (id) => db.getWelcomeConfig?.(id), (id, c) => db.setWelcomeConfig?.(id, c)],
      ['leave', (id) => db.getLeaveConfig?.(id), (id, c) => db.setLeaveConfig?.(id, c)]
    ]) {
      const cfg = getter(gid);
      if (!cfg) continue;
      const { resolvedCfg, dirty } = await resolveWelcomeConfigMedia(gid, cfg, { client, type: kind }).catch(() => ({ dirty: false }));
      if (dirty) {
        const nextCfg = { ...cfg };
        for (const f of MEDIA_FIELDS) {
          if (resolvedCfg[f] && !String(resolvedCfg[f]).startsWith('attachment://')) {
            nextCfg[f] = resolvedCfg[f];
          }
        }
        setter(gid, nextCfg);
        changed = true;
      }
    }
    if (changed) {
      refreshedGuilds++;
      await syncWelcomeLeaveToMongoNow?.(db, gid).catch(() => false);
    }
  }
  return { refreshedGuilds };
}
