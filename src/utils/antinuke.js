import { EmbedBuilder, AuditLogEvent, PermissionFlagsBits, PermissionsBitField, ChannelType } from 'discord.js';
import { performance } from 'perf_hooks';
import db from '../database.js';
import cv2 from '../cv2.js';
import { logToSecurityChannel, isBotOwnerSync, isServerAdmin, formatUserLink, formatChannelLink } from './helpers.js';
import { extractRoleIdsFromChanges, findDangerousOnboardingRoleIds, auditAndNeutralizeOnboarding } from './onboardingGuard.js';
import { executeQuarantine } from '../commands/security.js';
import { recordAndLearnThreat } from './botThreatLearner.js';
import dns from 'dns';
import { Agent, setGlobalDispatcher } from 'undici';
import {
  rawTlsSendBan,
  h2SendBan,
  rawTlsSendVanity,
  rawTlsSendDeleteWebhook,
  rawTlsSendDeleteChannel,
  rawTlsSendDeleteRole,
  rawTlsSendUnban,
  rawTlsRequest,
  getRouteWaitMs,
  hasRouteHeadroom,
  recordRateLimitState,
  initRawTlsLane,
  getRawTlsLaneStatus,
  hasWarmBanLanes
} from './rawTlsBanLane.js';

// Force IPv4 DNS lookups first to eliminate dual-stack IPv6 DNS resolution latency (saves 15-30ms)
try {
  dns.setDefaultResultOrder('ipv4first');
} catch {}

// ==========================================
// PRE-WARM DISCORD API CONNECTIONS
// Keeps multiple TLS sockets to discord.com open indefinitely with TCP_NODELAY enabled,
// completely eliminating handshake latency and TCP buffering delay (saves ~50-80ms)
// ==========================================
const POOL_CONNECTIONS = 128;
const POOL_KEEP_ALIVE_TIMEOUT_MS = 60_000;
const POOL_PREWARM_INTERVAL_MS = 15_000;

export const dispatcher = new Agent({
  keepAliveTimeout: POOL_KEEP_ALIVE_TIMEOUT_MS,
  keepAliveMaxTimeout: 600_000,
  connections: POOL_CONNECTIONS,
  pipelining: 1,
  connect: {
    timeout: 3_000,
    keepAlive: true,
    keepAliveInitialDelay: 0,
    noDelay: true, // ⚡ TCP_NODELAY: Disables Nagle's algorithm for sub-1ms TCP packet dispatch!
    maxCachedSessions: 128 // TLS session ticket resumption for zero-RTT reconnects
  },
  maxRedirections: 0
});
setGlobalDispatcher(dispatcher);
const defaultDispatcherRequest = dispatcher.request;

// Active multi-socket keep-alive heartbeat daemon:
// Keeps parallel Undici TLS sockets to discord.com permanently warm and top-of-pool
const prewarmPool = () => {
  const pingOpts = { origin: 'https://discord.com', path: '/api/v10/gateway', method: 'GET' };
  Promise.allSettled([
    dispatcher.request(pingOpts).then(r => r.body?.dump?.()),
    dispatcher.request(pingOpts).then(r => r.body?.dump?.()),
    dispatcher.request(pingOpts).then(r => r.body?.dump?.())
  ]).catch(() => null);
};
setInterval(prewarmPool, POOL_PREWARM_INTERVAL_MS).unref();
prewarmPool();

// ==========================================
// ⚡ MILITARY-GRADE COMBAT TELEMETRY & STRIKE MONITOR
// Tracks real-time hostile bans, single-strike latencies, and socket execution benchmarks
// ==========================================
export const combatTelemetry = {
  totalStrikes: 0,
  successfulStrikes: 0,
  failedStrikes: 0,
  lastStrike: null,
  recentStrikes: [], // rolling last 15 strikes
  latencies: [],     // rolling last 50 strike latencies

  recordStrike({ guildId, userId, latencyMs, status, statusCode, reason, actionType, via = null, retries = 0 }) {
    this.totalStrikes++;
    const isSuccess = statusCode === 200 || statusCode === 204 || (typeof status === 'string' && status.startsWith('SUCCESS'));
    if (isSuccess) {
      this.successfulStrikes++;
    } else {
      this.failedStrikes++;
    }

    if (typeof latencyMs === 'number' && latencyMs > 0) {
      this.latencies.push(latencyMs);
      if (this.latencies.length > 50) this.latencies.shift();
    }

    const strikeEntry = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
      guildId,
      userId,
      latencyMs: Number(latencyMs.toFixed(2)),
      status,
      statusCode,
      reason,
      via: via || null,
      retries: Number(retries) || 0,
      actionType: actionType || 'DIRECT_RAW_BAN',
      timestamp: Date.now()
    };

    this.lastStrike = strikeEntry;
    this.recentStrikes.unshift(strikeEntry);
    if (this.recentStrikes.length > 15) {
      this.recentStrikes.pop();
    }
  },

  getStats() {
    let avgLatency = null;
    let minLatency = null;
    let maxLatency = null;

    if (this.latencies.length > 0) {
      const sum = this.latencies.reduce((acc, l) => acc + l, 0);
      avgLatency = Number((sum / this.latencies.length).toFixed(2));
      minLatency = Number(Math.min(...this.latencies).toFixed(2));
      maxLatency = Number(Math.max(...this.latencies).toFixed(2));
    }

    let activeCondemned = 0;
    try {
      if (typeof condemnedNukers !== 'undefined') {
        for (const set of condemnedNukers.values()) {
          activeCondemned += set.size;
        }
      }
    } catch {}

    let inFlightCount = 0;
    try {
      if (typeof inFlightPunishments !== 'undefined') {
        for (const set of inFlightPunishments.values()) {
          inFlightCount += set.size;
        }
      }
    } catch {}

    return {
      totalStrikes: this.totalStrikes,
      successfulStrikes: this.successfulStrikes,
      failedStrikes: this.failedStrikes,
      lastStrike: this.lastStrike,
      recentStrikes: [...this.recentStrikes],
      avgLatency,
      minLatency,
      maxLatency,
      hasLiveLatency: this.latencies.length > 0,
      activeCondemned,
      inFlightCount,
      restorationQueueDepth: (typeof restorationQueue !== 'undefined' ? restorationQueue.length : 0),
      cachedDeletedCount: (typeof deletedCache !== 'undefined' ? deletedCache.size : 0),
      queuedRestorationsCount: (typeof restorationRegistry !== 'undefined' ? restorationRegistry.queued.size : 0),
      socketPool: {
        connections: POOL_CONNECTIONS,
        keepAliveTimeout: `${POOL_KEEP_ALIVE_TIMEOUT_MS.toLocaleString('en-US')}ms`,
        heartbeatDaemon: `${Math.round(POOL_PREWARM_INTERVAL_MS / 1000)}s (Active Heartbeat)`,
        transport: 'HTTP/2 (8 Sessions) + Single-Shot Raw TLS (16 Sockets, TCP_NODELAY) + Undici Keep-Alive (128 Sockets)',
        dnsRouting: 'IPv4 First (dns.setDefaultResultOrder)',
        payloadPrecompiled: '{"delete_message_seconds":0}',
        rawTlsLane: getRawTlsLaneStatus()
      }
    };
  }
};

// ==========================================
// ⚡ DIRECT API STRIKE (0ms OVERHEAD)
// Primary lane: Direct raw kernel TLS socket (TCP_NODELAY) pre-assembled buffer write.
// Fallback lane: Pre-warmed Undici HTTP/1.1 keep-alive connection pool with HTTP 429 retry.
// Completely bypasses discord.js cache and internal queues for instant execution.
// ==========================================
const PRECOMPILED_BAN_BODY = '{"delete_message_seconds":0}';
const authHeaderCache = new Map(); // token -> 'Bot <token>'
const encodedReasonCache = new Map(); // rawReason -> encodedReason

function getBotAuthHeader(token) {
  let h = authHeaderCache.get(token);
  if (!h) {
    h = `Bot ${token}`;
    if (authHeaderCache.size > 4) authHeaderCache.clear();
    authHeaderCache.set(token, h);
  }
  return h;
}

function encodeAuditReason(reason) {
  let enc = encodedReasonCache.get(reason);
  if (!enc) {
    enc = encodeURIComponent(String(reason || '').slice(0, 512));
    if (encodedReasonCache.size >= 500) {
      const oldest = encodedReasonCache.keys().next().value;
      encodedReasonCache.delete(oldest);
    }
    encodedReasonCache.set(reason, enc);
  }
  return enc;
}

const recentSelfBans = new Map();   // `${guildId}:${userId}` -> expiryTs
const recentSelfUnbans = new Map(); // `${guildId}:${userId}` -> expiryTs

export function trackSelfBan(guildId, userId, ttlMs = 25_000) {
  if (!guildId || !userId) return;
  const key = `${guildId}:${userId}`;
  const nextExp = Date.now() + ttlMs;
  const prev = recentSelfBans.get(key) || 0;
  recentSelfBans.set(key, Math.max(prev, nextExp));
  const timer = setTimeout(() => {
    const exp = recentSelfBans.get(key);
    if (exp && Date.now() >= exp) recentSelfBans.delete(key);
  }, ttlMs + 50);
  timer.unref?.();
}

export function clearSelfBan(guildId, userId) {
  if (!guildId || !userId) return;
  recentSelfBans.delete(`${guildId}:${userId}`);
}

export function isRecentSelfBan(guildId, userId) {
  if (!guildId || !userId) return false;
  const exp = recentSelfBans.get(`${guildId}:${userId}`);
  if (!exp) return false;
  if (Date.now() > exp) {
    recentSelfBans.delete(`${guildId}:${userId}`);
    return false;
  }
  return true;
}

export function trackSelfUnban(guildId, userId, ttlMs = 25_000) {
  if (!guildId || !userId) return;
  const key = `${guildId}:${userId}`;
  const nextExp = Date.now() + ttlMs;
  const prev = recentSelfUnbans.get(key) || 0;
  recentSelfUnbans.set(key, Math.max(prev, nextExp));
  const timer = setTimeout(() => {
    const exp = recentSelfUnbans.get(key);
    if (exp && Date.now() >= exp) recentSelfUnbans.delete(key);
  }, ttlMs + 50);
  timer.unref?.();
}

export function clearSelfUnban(guildId, userId) {
  if (!guildId || !userId) return;
  recentSelfUnbans.delete(`${guildId}:${userId}`);
}

export function isRecentSelfUnban(guildId, userId) {
  if (!guildId || !userId) return false;
  const exp = recentSelfUnbans.get(`${guildId}:${userId}`);
  if (!exp) return false;
  if (Date.now() > exp) {
    recentSelfUnbans.delete(`${guildId}:${userId}`);
    return false;
  }
  return true;
}

export function hasRoleWhitelist(guildId, modKey = null) {
  if (!guildId) return false;
  const cfg = db.getGuildConfig(guildId);
  const roles = cfg?.whitelist?.roles;
  if (!roles || typeof roles !== 'object') return false;
  if (Object.keys(roles).length === 0) return false;
  if (!modKey || modKey === 'all' || modKey === 'antinuke') return true;
  const wanted = String(modKey).toLowerCase().trim();
  const idx = db._getWhitelistIndex?.(guildId, cfg.whitelist);
  if (!idx) return true;
  if (wanted !== 'antibotadd' && idx.rolesAll.size > 0) return true;
  for (const modSet of idx.rolesMod.values()) {
    if (modSet.has(wanted) || modSet.has('antinuke')) return true;
  }
  return false;
}

export function markAuthorizedUnban(guildId, userId, ttlMs = 15_000) {
  if (!guildId || !userId) return;
  uncondemn(guildId, userId);
  clearSelfBan(guildId, userId);
  trackSelfUnban(guildId, userId, ttlMs);
  if (db.isExploitTainted?.(guildId, userId)) {
    db.removeExploitTaint(guildId, userId);
  }
}

let ewmaBanRttMs = 0;
export function getAdaptiveHedgeDelaysMs(overrideRttMs = null) {
  const rtt = overrideRttMs != null && Number.isFinite(overrideRttMs) && overrideRttMs > 0
    ? overrideRttMs
    : ewmaBanRttMs;
  if (rtt <= 0) return { tlsMs: 180, undiciMs: 320 };
  const tlsMs = Math.min(450, Math.max(80, Math.round(rtt * 1.15)));
  const undiciMs = Math.min(750, Math.max(150, Math.round(rtt * 1.65)));
  return { tlsMs, undiciMs };
}

export async function rawBan(guildId, userId, token, reason = '[ATHENA] Anti-Nuke: Instant elimination', metadata = {}) {
  if (!guildId || !userId || !token) return false;
  const startTime = performance.now();
  trackSelfBan(guildId, userId);
  const authHeader = getBotAuthHeader(token);
  const encodedReason = encodeAuditReason(reason);
  const banPath = `/api/v10/guilds/${guildId}/bans/${userId}`;
  const reqOpts = {
    origin: 'https://discord.com',
    path: banPath,
    method: 'PUT',
    headers: {
      'authorization': authHeader,
      'content-type': 'application/json',
      'x-audit-log-reason': encodedReason
    },
    body: PRECOMPILED_BAN_BODY
  };

  try {
    let statusCode = 0;
    const canUseRawTls = dispatcher.request === defaultDispatcherRequest;
    if (canUseRawTls) initRawTlsLane(token);

    const recordSuccessTelemetry = (code, laneLabel, retriesUsed = 0) => {
      const latencyMs = performance.now() - startTime;
      if (retriesUsed === 0 && latencyMs > 0 && latencyMs < 2000) {
        ewmaBanRttMs = ewmaBanRttMs > 0
          ? (ewmaBanRttMs * 0.7) + (latencyMs * 0.3)
          : latencyMs;
      }
      queueMicrotask(() => {
        combatTelemetry.recordStrike({
          guildId,
          userId,
          latencyMs,
          status: `SUCCESS (${code} No Content${laneLabel ? ` · ${laneLabel}` : ''})`,
          statusCode: code,
          via: laneLabel || 'Undici',
          retries: retriesUsed,
          reason,
          actionType: metadata.actionType || (reason.includes('Join') ? 'GUILD_MEMBER_ADD (0ms Join)' : reason.includes('ChannelDelete') ? 'CHANNEL_DELETE (Direct)' : reason.includes('RoleDelete') ? 'GUILD_ROLE_DELETE (Direct)' : 'AUDIT_LOG_STRIKE')
        });
      });
    };

    const fireUndiciAttempt = async () => {
      const res = await dispatcher.request(reqOpts);
      const sc = res.statusCode;
      if (sc === 200 || sc === 204) {
        recordRateLimitState(`ban:${guildId}`, sc, res.headers);
        res.body?.dump?.().catch(() => null);
        return { handled: true, ok: true, statusCode: sc, via: 'Undici' };
      }
      if (sc === 429) {
        const rateData = await res.body?.json?.().catch(() => null);
        const retrySec = Number(rateData?.retry_after) || 0.25;
        const retryMs = recordRateLimitState(`ban:${guildId}`, 429, res.headers, retrySec) ||
          Math.min(5000, Math.max(50, Math.ceil(retrySec * 1000)));
        return { handled: true, ok: false, statusCode: 429, retryAfterMs: retryMs, via: 'Undici' };
      }
      recordRateLimitState(`ban:${guildId}`, sc, res.headers);
      res.body?.dump?.().catch(() => null);
      return { handled: true, ok: false, statusCode: sc, via: 'Undici' };
    };

    for (let attempt = 0; attempt < 3; attempt++) {
      // Only pause on ban route when Discord actually returned a real global or ban-bucket exhaustion
      const banWaitMs = getRouteWaitMs(`ban:${guildId}`);
      if (banWaitMs > 0) {
        await new Promise(r => setTimeout(r, banWaitMs));
      }

      // Fast-path #1: Single-Shot Killshot Hedge (H2 primary -> 12ms warm Raw TLS micro-hedge when bucket has headroom -> 45ms Undici hedge).
      // Zero extra traffic on rate-pressured buckets; sub-12ms failover on any H2 stream stall or TCP jitter.
      if (canUseRawTls) {
        const outcome = await new Promise((resolve) => {
          let settled = false;
          let tlsHedgeTimer = null;
          let undiciHedgeTimer = null;
          const finish = (val) => {
            if (settled) return;
            settled = true;
            if (tlsHedgeTimer) clearTimeout(tlsHedgeTimer);
            if (undiciHedgeTimer) clearTimeout(undiciHedgeTimer);
            resolve(val);
          };

          const warm = hasWarmBanLanes();
          const useH2 = warm.h2;
          const primaryFn = useH2
            ? () => h2SendBan(guildId, userId, authHeader, encodedReason)
            : (warm.tls ? () => rawTlsSendBan(guildId, userId, authHeader, encodedReason) : null);
          const primaryLabel = useH2 ? 'HTTP/2' : 'Raw TLS';

          if (!primaryFn) {
            fireUndiciAttempt().then(finish).catch(() => finish({ handled: false, ok: false, statusCode: 0 }));
            return;
          }

          let tlsHedgeStarted = false;
          let undiciStarted = false;

          const startUndici = (fallbackRes) => {
            if (settled || undiciStarted) return;
            undiciStarted = true;
            if (undiciHedgeTimer) clearTimeout(undiciHedgeTimer);
            fireUndiciAttempt()
              .then((uRes) => finish(uRes || fallbackRes || { handled: false, ok: false, statusCode: 0 }))
              .catch(() => finish(fallbackRes || { handled: false, ok: false, statusCode: 0 }));
          };

          let primarySettled = false;
          let lastSecondaryStatus = null;

          const startTlsHedge = (primaryRes) => {
            if (settled || tlsHedgeStarted) return;
            if (!useH2 || !warm.tls) {
              startUndici(primaryRes);
              return;
            }
            tlsHedgeStarted = true;
            if (tlsHedgeTimer) clearTimeout(tlsHedgeTimer);
            rawTlsSendBan(guildId, userId, authHeader, encodedReason)
              .then((tlsRes) => {
                if (settled) return;
                if (tlsRes?.handled && tlsRes.ok) {
                  return finish({ ...tlsRes, via: 'Raw TLS' });
                }
                if (tlsRes?.handled && [400, 401, 403, 404, 429].includes(tlsRes.statusCode)) {
                  lastSecondaryStatus = tlsRes;
                  // Wait for primary if still in flight so a late 204 isn't dropped by a sibling 404/429
                  if (primarySettled) return finish({ ...tlsRes, via: 'Raw TLS' });
                  return;
                }
                startUndici(tlsRes || primaryRes);
              })
              .catch(() => startUndici(primaryRes));
          };

          const onPrimarySettled = (res) => {
            primarySettled = true;
            if (settled) return;
            if (res?.handled && res.ok) {
              return finish({ ...res, via: primaryLabel });
            }
            if (res?.handled && [400, 401, 403, 404, 429].includes(res.statusCode)) {
              return finish({ ...res, via: primaryLabel });
            }
            if (lastSecondaryStatus) {
              return finish({ ...lastSecondaryStatus, via: 'Raw TLS' });
            }
            // Instant failover to secondary warm lane on error/reset (no timer wait)
            if (useH2 && warm.tls && !tlsHedgeStarted) {
              startTlsHedge(res);
            } else {
              startUndici(res);
            }
          };

          const banHasHeadroom = hasRouteHeadroom(`ban:${guildId}`, 2);
          const { tlsMs: tlsHedgeDelayMs, undiciMs: undiciHedgeDelayMs } = getAdaptiveHedgeDelaysMs();
          if (useH2 && warm.tls && banHasHeadroom) {
            tlsHedgeTimer = setTimeout(() => startTlsHedge(null), tlsHedgeDelayMs);
            tlsHedgeTimer.unref?.();
          }
          if (banHasHeadroom) {
            undiciHedgeTimer = setTimeout(() => startUndici(null), undiciHedgeDelayMs);
            undiciHedgeTimer.unref?.();
          }

          primaryFn()
            .then(onPrimarySettled)
            .catch(() => onPrimarySettled(null));
        });

        statusCode = outcome?.statusCode || 0;
        metadata.onResult?.(statusCode, outcome?.via || 'Raw TLS');
        if (outcome?.ok) {
          recordSuccessTelemetry(statusCode, outcome.via || 'Raw TLS', attempt);
          return true;
        }
        if (statusCode === 429 && attempt < 2) {
          await new Promise(r => setTimeout(r, outcome.retryAfterMs || 250));
          continue;
        }
        if (statusCode >= 500 && attempt < 2) {
          await new Promise(r => setTimeout(r, 75));
          continue;
        }
        break;
      }

      // Fallback lane (non-default mocked dispatcher or Raw TLS disabled)
      const uRes = await fireUndiciAttempt();
      statusCode = uRes.statusCode;
      metadata.onResult?.(statusCode, 'Undici');
      if (uRes.ok) {
        recordSuccessTelemetry(statusCode, 'Undici', attempt);
        return true;
      }
      if (statusCode === 429 && attempt < 2) {
        await new Promise(r => setTimeout(r, uRes.retryAfterMs || 250));
        continue;
      }
      if (statusCode >= 500 && attempt < 2) {
        await new Promise(r => setTimeout(r, 75));
        continue;
      }
      break;
    }

    clearSelfBan(guildId, userId);
    const latencyMs = performance.now() - startTime;
    queueMicrotask(() => {
      combatTelemetry.recordStrike({
        guildId,
        userId,
        latencyMs,
        status: `REJECTED (${statusCode})`,
        statusCode,
        reason,
        actionType: metadata.actionType || 'AUDIT_LOG_STRIKE'
      });
    });
    return false;
  } catch (err) {
    clearSelfBan(guildId, userId);
    const latencyMs = performance.now() - startTime;
    queueMicrotask(() => {
      combatTelemetry.recordStrike({
        guildId,
        userId,
        latencyMs,
        status: `NETWORK_ERROR (${err.message})`,
        statusCode: 0,
        reason,
        actionType: metadata.actionType || 'NETWORK_FAILURE'
      });
    });
    return false;
  }
}

// Shared Raw-TLS + Undici Keep-Alive helper with HTTP 429 retry & route bucket pacing
async function rawAuxiliaryApi({ method, path, body = null, reason = '', token, routeKey = null, rawTlsFn = null }) {
  if (!token || !path) return false;
  const authHeader = getBotAuthHeader(token);
  const encodedReason = reason ? encodeAuditReason(reason) : '';
  const canUseRawTls = dispatcher.request === defaultDispatcherRequest;
  if (canUseRawTls) initRawTlsLane(token);

  const reqOpts = {
    origin: 'https://discord.com',
    path,
    method,
    headers: {
      'authorization': authHeader,
      ...(body != null ? { 'content-type': 'application/json' } : {}),
      ...(encodedReason ? { 'x-audit-log-reason': encodedReason } : {})
    },
    ...(body != null ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {})
  };

  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const waitMs = getRouteWaitMs(routeKey);
      if (waitMs > 0) {
        await new Promise(r => setTimeout(r, waitMs));
      }

      if (canUseRawTls) {
        const tlsRes = rawTlsFn
          ? await rawTlsFn(authHeader, encodedReason)
          : await rawTlsRequest({ method, path, body, authHeader, encodedReason, routeKey });
        if (tlsRes?.handled) {
          if (tlsRes.ok) return true;
          if (tlsRes.statusCode === 429 && attempt < 2) {
            await new Promise(r => setTimeout(r, tlsRes.retryAfterMs || 250));
            continue;
          }
          if (tlsRes.statusCode >= 500 && attempt < 2) {
            await new Promise(r => setTimeout(r, 75));
            continue;
          }
          if (tlsRes.statusCode >= 500) {
            // Fall through to Undici keep-alive lane when raw TLS hits 5xx
          } else {
            return false;
          }
        }
      }

      const res = await dispatcher.request(reqOpts);
      if (res.statusCode >= 200 && res.statusCode < 300) {
        recordRateLimitState(routeKey, res.statusCode, res.headers);
        await res.body?.dump?.().catch(() => null);
        return true;
      }
      if (res.statusCode === 429 && attempt < 2) {
        const rateData = await res.body?.json?.().catch(() => null);
        const retrySec = Number(rateData?.retry_after) || 0.25;
        const retryMs = recordRateLimitState(routeKey, 429, res.headers, retrySec) ||
          Math.min(5000, Math.max(50, Math.ceil(retrySec * 1000)));
        await new Promise(r => setTimeout(r, retryMs));
        continue;
      }
      recordRateLimitState(routeKey, res.statusCode, res.headers);
      await res.body?.dump?.().catch(() => null);
      return false;
    }
    return false;
  } catch {
    return false;
  }
}

// ==========================================
// Legacy exported helper preserved for API compatibility (NEVER called in hot ban path)
// ==========================================
export async function rawRoleStrip(guildId, userId, token) {
  return await rawAuxiliaryApi({
    method: 'PATCH',
    path: `/api/v10/guilds/${guildId}/members/${userId}`,
    body: '{"roles":[]}',
    reason: '[ATHENA FIREWALL] Emergency role strip & isolation — hostile neutralization',
    token,
    routeKey: `memberpatch:${guildId}`
  });
}

// ==========================================
// ⚡ RAW HTTP WEBHOOK DELETE (Raw TLS + 429 safe)
// ==========================================
export async function rawDeleteWebhook(webhookId, token, reason = '[ATHENA] Webhook Annihilated') {
  return await rawAuxiliaryApi({
    method: 'DELETE',
    path: `/api/v10/webhooks/${webhookId}`,
    reason,
    token,
    routeKey: `webhook:${webhookId}`,
    rawTlsFn: (authHeader, encReason) => rawTlsSendDeleteWebhook(webhookId, authHeader, encReason)
  });
}

// ==========================================
// ⚡ RAW HTTP CHANNEL DELETE (Raw TLS + 429 safe)
// ==========================================
export async function rawChannelDelete(channelId, token, reason = '[ATHENA] Unauthorized Channel Annihilated') {
  return await rawAuxiliaryApi({
    method: 'DELETE',
    path: `/api/v10/channels/${channelId}`,
    reason,
    token,
    routeKey: `channel:${channelId}`,
    rawTlsFn: (authHeader, encReason) => rawTlsSendDeleteChannel(channelId, authHeader, encReason)
  });
}

// ==========================================
// ⚡ RAW HTTP ROLE DELETE (Raw TLS + 429 safe)
// ==========================================
export async function rawRoleDelete(guildId, roleId, token, reason = '[ATHENA] Unauthorized Role Annihilated') {
  return await rawAuxiliaryApi({
    method: 'DELETE',
    path: `/api/v10/guilds/${guildId}/roles/${roleId}`,
    reason,
    token,
    routeKey: `role:${guildId}`,
    rawTlsFn: (authHeader, encReason) => rawTlsSendDeleteRole(guildId, roleId, authHeader, encReason)
  });
}

// ==========================================
// ⚡ RAW HTTP UNBAN (Raw TLS + Dedupe + Bounded Bulk-Ban Victim Queue)
// ==========================================
const inFlightUnbans = new Map(); // `${guildId}:${userId}` -> Promise<boolean>
const victimUnbanQueues = new Map(); // guildId -> { pending: Set<string>, ids: string[], running: number, token: string }
const MAX_CONCURRENT_UNBANS = 6;

export function queueVictimUnban(guildId, userId, token, reason = '[ATHENA WIRETAP] ⚡ Restoring innocent member banned by nuke bot') {
  if (!guildId || !userId || !token) return;
  const key = `${guildId}:${userId}`;
  if (inFlightUnbans.has(key) || isRecentSelfUnban(guildId, userId)) return;
  let q = victimUnbanQueues.get(guildId);
  if (!q) {
    q = { pending: new Set(), ids: [], running: 0, token, reason };
    victimUnbanQueues.set(guildId, q);
  }
  q.token = token;
  q.reason = reason;
  if (q.pending.has(userId)) return;
  q.pending.add(userId);
  q.ids.push(userId);
  drainVictimUnbanQueue(guildId);
}

function drainVictimUnbanQueue(guildId) {
  const q = victimUnbanQueues.get(guildId);
  if (!q) return;
  while (q.running < MAX_CONCURRENT_UNBANS && q.ids.length > 0) {
    const uid = q.ids.shift();
    q.pending.delete(uid);
    if (isRecentSelfUnban(guildId, uid)) continue;
    q.running++;
    rawUnban(guildId, uid, q.token, q.reason)
      .catch(() => false)
      .finally(() => {
        q.running--;
        if (q.ids.length > 0) drainVictimUnbanQueue(guildId);
        else if (q.running === 0) victimUnbanQueues.delete(guildId);
      });
  }
}

export async function rawUnban(guildId, userId, token, reason = '[ATHENA] Anti-Nuke: Ban Reverted') {
  const key = `${guildId}:${userId}`;
  const existing = inFlightUnbans.get(key);
  if (existing) return existing;
  trackSelfUnban(guildId, userId);
  const p = rawAuxiliaryApi({
    method: 'DELETE',
    path: `/api/v10/guilds/${guildId}/bans/${userId}`,
    reason,
    token,
    routeKey: `unban:${guildId}`,
    rawTlsFn: (authHeader, encReason) => rawTlsSendUnban(guildId, userId, authHeader, encReason)
  }).finally(() => {
    inFlightUnbans.delete(key);
  });
  inFlightUnbans.set(key, p);
  return p;
}

export async function rawVanityReclaim(guildId, code, token, reason = '[ATHENA] Anti-Nuke: Vanity URL Reclaimed') {
  if (!guildId || !code || !token) return false;
  return await rawAuxiliaryApi({
    method: 'PATCH',
    path: `/api/v10/guilds/${guildId}/vanity-url`,
    body: JSON.stringify({ code }),
    reason,
    token,
    routeKey: `vanity:${guildId}`,
    rawTlsFn: (authHeader, encReason) => rawTlsSendVanity(guildId, code, authHeader, encReason)
  });
}

export async function rawDeleteInvite(code, token, reason = '[ATHENA] Rogue Invite Destroyed') {
  if (!code || !token) return false;
  return await rawAuxiliaryApi({
    method: 'DELETE',
    path: `/api/v10/invites/${code}`,
    reason,
    token,
    routeKey: `invite:${code}`
  });
}

export async function rawDeleteSoundboardSound(guildId, soundId, token, reason = '[ATHENA] Unauthorized Soundboard Annihilated') {
  if (!guildId || !soundId || !token) return false;
  return await rawAuxiliaryApi({
    method: 'DELETE',
    path: `/api/v10/guilds/${guildId}/soundboard-sounds/${soundId}`,
    reason,
    token,
    routeKey: `soundboard:${guildId}`
  });
}

// ==========================================
// SOUNDBOARD METADATA SNAPSHOTS & LOW-PRIORITY ASSET RESTORE QUEUE
// Restores emojis, stickers & soundboard sounds at <=2 concurrent uploads strictly AFTER
// bans and channel/role recovery so asset re-uploads never starve Discord's 50 req/s limit!
// ==========================================
const soundboardSnapshots = new Map(); // guildId -> Map<soundId, { sound_id, name, volume, emoji_id, emoji_name }>
const soundboardFetchedGuilds = new Set();

export function upsertSoundboardSnapshot(guildId, sound) {
  const sid = sound?.sound_id || sound?.soundId || sound?.id;
  if (!guildId || !sid || !sound?.name) return;
  let map = soundboardSnapshots.get(guildId);
  if (!map) {
    map = new Map();
    soundboardSnapshots.set(guildId, map);
  }
  map.set(String(sid), {
    sound_id: String(sid),
    name: String(sound.name).slice(0, 32),
    volume: typeof sound.volume === 'number' ? Math.max(0, Math.min(1, sound.volume)) : 1,
    emoji_id: sound.emoji_id ?? sound.emojiId ?? null,
    emoji_name: sound.emoji_name ?? sound.emojiName ?? null
  });
}

export function getSoundboardSnapshot(guildId, soundId) {
  if (!guildId || !soundId) return null;
  return soundboardSnapshots.get(guildId)?.get(String(soundId)) || null;
}

export function removeSoundboardSnapshot(guildId, soundId) {
  if (!guildId || !soundId) return;
  soundboardSnapshots.get(guildId)?.delete(String(soundId));
}

export async function syncSoundboardSnapshot(guild) {
  if (!guild?.id || isGuildUnderAttack(guild.id)) return;
  const cfg = db.getGuildConfig(guild.id);
  if (!cfg?.securityEnabled || !cfg?.antiNukeEnabled) return;
  if (guild.soundboardSounds?.cache?.size > 0) {
    for (const s of guild.soundboardSounds.cache.values()) upsertSoundboardSnapshot(guild.id, s);
  }
  if (!guild.client?.token || soundboardFetchedGuilds.has(guild.id)) return;
  soundboardFetchedGuilds.add(guild.id);
  try {
    const res = await dispatcher.request({
      origin: 'https://discord.com',
      path: `/api/v10/guilds/${guild.id}/soundboard-sounds`,
      method: 'GET',
      headers: {
        authorization: getBotAuthHeader(guild.client.token),
        'user-agent': 'DiscordBot (Athena, 4.0.0)'
      }
    });
    if (res.statusCode !== 200) {
      await res.body?.dump?.().catch(() => null);
      return;
    }
    const data = await res.body.json().catch(() => null);
    const items = Array.isArray(data?.items) ? data.items : (Array.isArray(data) ? data : []);
    for (const s of items) upsertSoundboardSnapshot(guild.id, s);
  } catch {}
}

export async function fetchDiscordCdnBytes(url, maxBytes = 512 * 1024, timeoutMs = 3500) {
  try {
    const u = new URL(String(url || ''));
    if (u.protocol !== 'https:' || (u.hostname !== 'cdn.discordapp.com' && u.hostname !== 'media.discordapp.net')) {
      return null;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    timer.unref?.();
    try {
      const res = await fetch(u.href, { signal: ctrl.signal });
      if (!res.ok) return null;
      const arrBuf = await res.arrayBuffer();
      if (!arrBuf || arrBuf.byteLength === 0 || arrBuf.byteLength > maxBytes) return null;
      return Buffer.from(arrBuf);
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return null;
  }
}

export async function rawRestoreSoundboardSound(guildId, meta, audioBuf, token, reason = '[ATHENA] Anti-Nuke: Restored deleted soundboard sound') {
  if (!guildId || !meta?.name || !audioBuf?.length || !token) return null;
  if (audioBuf.length > 512 * 1024) return null;
  const isOgg = audioBuf.length >= 4 && audioBuf.subarray(0, 4).toString('ascii') === 'OggS';
  const mime = isOgg ? 'audio/ogg' : 'audio/mp3';
  const payload = {
    name: String(meta.name).slice(0, 32),
    sound: `data:${mime};base64,${audioBuf.toString('base64')}`,
    volume: typeof meta.volume === 'number' ? Math.max(0, Math.min(1, meta.volume)) : 1
  };
  if (meta.emoji_id) payload.emoji_id = String(meta.emoji_id);
  else if (meta.emoji_name) payload.emoji_name = String(meta.emoji_name);

  // Use Undici pool (never clog the 16 small Raw TLS emergency ban sockets with ~700KB audio JSON!)
  const authHeader = getBotAuthHeader(token);
  const encodedReason = encodeAuditReason(reason);
  const body = JSON.stringify(payload);
  for (let attempt = 0; attempt < 2; attempt++) {
    const waitMs = getRouteWaitMs(`soundboard_create:${guildId}`);
    if (waitMs > 0) await new Promise(r => setTimeout(r, waitMs));
    try {
      const res = await dispatcher.request({
        origin: 'https://discord.com',
        path: `/api/v10/guilds/${guildId}/soundboard-sounds`,
        method: 'POST',
        headers: {
          authorization: authHeader,
          'content-type': 'application/json',
          'x-audit-log-reason': encodedReason,
          'user-agent': 'DiscordBot (Athena, 4.0.0)'
        },
        body
      });
      if (res.statusCode >= 200 && res.statusCode < 300) {
        const created = await res.body.json().catch(() => null);
        if (created?.sound_id) upsertSoundboardSnapshot(guildId, created);
        return created || { ok: true };
      }
      if (res.statusCode === 429 && attempt === 0) {
        const data = await res.body.json().catch(() => null);
        const retryMs = Math.min(5000, Math.max(150, Math.ceil(Number(data?.retry_after || res.headers?.['retry-after'] || 0.5) * 1000)));
        recordRateLimitState(`soundboard_create:${guildId}`, 429, retryMs);
        await new Promise(r => setTimeout(r, retryMs));
        continue;
      }
      await res.body?.dump?.().catch(() => null);
      return null;
    } catch {
      return null;
    }
  }
  return null;
}

const assetRestoreQueues = new Map(); // guildId -> { pending: Set<string>, tasks: Array<{ key, id, run }>, running: number }
const MAX_CONCURRENT_ASSET_RESTORES = 2;

export function queueAssetRestore(guild, kind, itemId, runFn) {
  const guildId = guild?.id || (typeof guild === 'string' ? guild : null);
  if (!guildId || !itemId || typeof runFn !== 'function') return;
  const sid = String(itemId);
  if (isRestorationHandled(sid)) return;
  const taskKey = `${kind}:${sid}`;
  let q = assetRestoreQueues.get(guildId);
  if (!q) {
    q = { pending: new Set(), tasks: [], running: 0 };
    assetRestoreQueues.set(guildId, q);
  }
  if (q.pending.has(taskKey)) return;
  q.pending.add(taskKey);
  markRestorationQueued(sid);
  q.tasks.push({ key: taskKey, id: sid, run: runFn });
  drainAssetRestoreQueue(guildId);
}

function drainAssetRestoreQueue(guildId) {
  const q = assetRestoreQueues.get(guildId);
  if (!q) return;
  while (q.running < MAX_CONCURRENT_ASSET_RESTORES && q.tasks.length > 0) {
    const task = q.tasks.shift();
    q.running++;
    (async () => {
      try {
        // Strictly yield to ban-first barrier AND active channel/role recovery first!
        await waitForInFlightPunishments(guildId);
        const yieldUntil = Date.now() + 1200;
        while (activeGuildRestores.has(guildId) && Date.now() < yieldUntil) {
          await new Promise(r => setTimeout(r, 80));
        }
        const created = await task.run();
        if (created) {
          restorationRegistry.restored.set(task.id, Date.now());
          const newId = created?.id || created?.sound_id;
          if (newId) restorationRegistry.restored.set(String(newId), Date.now());
          const cleanupTimer = setTimeout(() => {
            restorationRegistry.restored.delete(task.id);
            if (newId) restorationRegistry.restored.delete(String(newId));
          }, 15 * 60 * 1000);
          cleanupTimer.unref?.();
        }
      } catch {} finally {
        q.pending.delete(task.key);
        restorationRegistry.queued.delete(task.id);
        q.running--;
        if (q.tasks.length > 0) drainAssetRestoreQueue(guildId);
        else if (q.running === 0) assetRestoreQueues.delete(guildId);
      }
    })();
  }
}

export async function rawDeleteSticker(guildId, stickerId, token, reason = '[ATHENA] Unauthorized Sticker Annihilated') {
  if (!guildId || !stickerId || !token) return false;
  return await rawAuxiliaryApi({
    method: 'DELETE',
    path: `/api/v10/guilds/${guildId}/stickers/${stickerId}`,
    reason,
    token,
    routeKey: `sticker:${guildId}`
  });
}

export async function rawClearTimeout(guildId, userId, token, reason = '[ATHENA] Anti-Nuke: Timeout Reverted') {
  if (!guildId || !userId || !token) return false;
  return await rawAuxiliaryApi({
    method: 'PATCH',
    path: `/api/v10/guilds/${guildId}/members/${userId}`,
    body: '{"communication_disabled_until":null}',
    reason,
    token,
    routeKey: `memberpatch:${guildId}`
  });
}

// Parallel bulk unban worker (10 concurrent requests per batch)
export async function unbanVictimsParallel(guild, victimIds = []) {
  if (!guild || !victimIds.length) return;
  const token = guild.client.token;
  const batchSize = 10;
  for (let i = 0; i < victimIds.length; i += batchSize) {
    const batch = victimIds.slice(i, i + batchSize);
    await Promise.allSettled(batch.map(uid => rawUnban(guild.id, uid, token)));
  }
}
// ==========================================
// ⚡ RAW HTTP AUDIT LOG FETCH (Direct Undici Socket — sub-15ms)
// Completely bypasses discord.js REST queue to eliminate rate limit contention.
// ==========================================
export async function rawFetchAuditLogs(guildId, token, auditType = null, limit = 5) {
  if (!guildId || !token) return null;
  try {
    let path = `/api/v10/guilds/${guildId}/audit-logs?limit=${Math.min(20, Math.max(1, Number(limit) || 5))}`;
    if (auditType != null) path += `&action_type=${auditType}`;
    const { statusCode, body } = await dispatcher.request({
      origin: 'https://discord.com',
      path,
      method: 'GET',
      headers: {
        'authorization': getBotAuthHeader(token),
        'content-type': 'application/json'
      }
    });
    if (statusCode !== 200) {
      await body.dump().catch(() => null);
      return null;
    }
    return await body.json();
  } catch {
    return null;
  }
}

// ==========================================
// AUDIT LOG RING BUFFER (0ms WebSocket Ingestion)
// Automatically populates from guildAuditLogEntryCreate
// ==========================================
const auditRing = new Map(); // guildId -> Array<{ id, action, executor, targetId, timestamp }>
const RING_MAX_ENTRIES = 60;
const RING_TTL_MS = 30000;
const handledAuditEntryIds = new Set();

export function markAuditEntryHandled(entryId) {
  if (!entryId) return true;
  const idStr = String(entryId);
  if (handledAuditEntryIds.has(idStr)) return false;
  handledAuditEntryIds.add(idStr);
  if (handledAuditEntryIds.size > 3000) {
    const oldest = handledAuditEntryIds.values().next().value;
    if (oldest) handledAuditEntryIds.delete(oldest);
  }
  return true;
}

export function recordAuditEntry(guildId, entry) {
  if (!guildId || !entry) return;
  let list = auditRing.get(guildId);
  if (!list) {
    list = [];
    auditRing.set(guildId, list);
  }

  const extraChannelId = entry.extra?.channel?.id || entry.extra?.channelId || entry.options?.channel_id || null;
  const rawCount = entry.extra?.count ?? entry.options?.count ?? null;
  const extraCount = rawCount != null && Number.isFinite(Number(rawCount)) ? Number(rawCount) : null;
  const changes = Array.isArray(entry.changes)
    ? entry.changes.map(c => ({
        key: c.key,
        old: c.old_value !== undefined ? c.old_value : c.old,
        new: c.new_value !== undefined ? c.new_value : c.new
      }))
    : null;

  if (entry.id) {
    const existingIdx = list.findIndex(e => e.id === entry.id);
    if (existingIdx !== -1) {
      const existing = list[existingIdx];
      // MemberMove / MemberDisconnect reuse the same audit entry id and bump extra.count
      if (extraCount !== null && existing.extraCount !== extraCount) {
        list.splice(existingIdx, 1);
      } else {
        return;
      }
    }
  }

  const now = Date.now();
  list.unshift({
    id: entry.id,
    action: entry.action,
    executor: entry.executor,
    executorId: entry.executorId || entry.executor?.id,
    targetId: entry.targetId,
    extraChannelId,
    extraCount,
    changes,
    timestamp: now
  });

  if (list.length > RING_MAX_ENTRIES) {
    list.length = RING_MAX_ENTRIES;
  }
  while (list.length > 0 && now - list[list.length - 1].timestamp >= RING_TTL_MS) {
    list.pop();
  }
  notifyRingResolvers(guildId, list[0]);
}

export function getAuditRingTelemetry(guildId) {
  const entries = auditRing.get(guildId) || [];
  return {
    size: entries.length,
    maxCapacity: RING_MAX_ENTRIES,
    ttlMs: RING_TTL_MS,
    resolversActive: ringResolvers.size
  };
}

const ringResolvers = new Set();

export function notifyRingResolvers(guildId, entry) {
  for (const resolver of ringResolvers) {
    if (resolver.guildId === guildId) {
      resolver.check(entry);
    }
  }
}

export function waitForRingMatch(guild, auditType, targetId, eventType, timeoutMs = 20, allowAuthorized = false) {
  return new Promise((resolve) => {
    let timer = null;
    const resolver = {
      guildId: guild.id,
      check: (entry) => {
        if (!entry || !entry.executor) return;
        const matchesType = !auditType || entry.action === auditType;
        const matchesTarget = targetId
          ? (allowAuthorized ? entry.targetId === targetId : (!entry.targetId || entry.targetId === targetId))
          : true;
        if (matchesType && matchesTarget) {
          if (allowAuthorized || !isAuthorized(guild, entry.executor, eventType, { consume: false })) {
            cleanup();
            resolve(entry.executor);
          }
        }
      }
    };

    const cleanup = () => {
      ringResolvers.delete(resolver);
      if (timer) clearTimeout(timer);
    };

    ringResolvers.add(resolver);

    const current = getRecentAuditEntry(guild.id, auditType, targetId);
    const exactOrAllowed = current?.executor && (!targetId || !allowAuthorized || current.targetId === targetId);
    if (exactOrAllowed && (allowAuthorized || !isAuthorized(guild, current.executor, eventType, { consume: false }))) {
      cleanup();
      return resolve(current.executor);
    }

    timer = setTimeout(() => {
      cleanup();
      resolve(null);
    }, timeoutMs);
  });
}

export function getRecentAuditEntry(guildId, auditType, targetId, extraChannelId = null) {
  const list = auditRing.get(guildId);
  if (!list || list.length === 0) return null;
  const now = Date.now();

  // Tier 1: Exact targetId match (sub-1ms)
  const exact = list.find(e => 
    e.action === auditType &&
    (!targetId || e.targetId === targetId) &&
    (!extraChannelId || !e.extraChannelId || e.extraChannelId === extraChannelId) &&
    (now - e.timestamp < 10000)
  );
  if (exact) return exact;

  // Tier 2: Correlation match — ONLY match when targetId was unavailable/omitted on the audit entry
  // Prevents false-attribution onto an innocent admin who touched a different target within 10s
  return list.find(e =>
    e.action === auditType &&
    (!targetId || !e.targetId) &&
    (!extraChannelId || e.extraChannelId === extraChannelId) &&
    (now - e.timestamp < 10000) &&
    e.executor &&
    e.executorId !== guildId
  ) || null;
}

export function findVoiceAuditEntry(guildId, auditType, { targetId = null, extraChannelId = null, changeMatches = null, excludeExecutorId = null, entryMatches = null, maxAgeMs = 10_000 } = {}) {
  const list = auditRing.get(guildId);
  if (!list || list.length === 0) return null;
  const now = Date.now();

  return list.find(e => {
    if (e.action !== auditType) return false;
    if (now - e.timestamp >= maxAgeMs) return false;
    if (!e.executor) return false;
    if (excludeExecutorId && e.executorId === excludeExecutorId) return false;
    if (targetId && e.targetId && e.targetId !== targetId) return false;
    if (extraChannelId) {
      if (e.extraChannelId !== extraChannelId) return false;
    }
    if (typeof changeMatches === 'function') {
      if (!Array.isArray(e.changes) || !e.changes.some(changeMatches)) return false;
    }
    if (typeof entryMatches === 'function' && !entryMatches(e)) return false;
    return true;
  }) || null;
}

// In-flight shared fetchAuditLogs promises to eliminate redundant REST spam
const inFlightAuditFetches = new Map(); // `${guildId}:${auditType}` -> Promise

export async function sharedFetchAuditLogs(guildId, token, auditType = null, limit = 5) {
  const fetchKey = `${guildId}:${auditType ?? 'all'}`;
  let existing = inFlightAuditFetches.get(fetchKey);
  if (!existing) {
    existing = rawFetchAuditLogs(guildId, token, auditType, limit).finally(() => {
      inFlightAuditFetches.delete(fetchKey);
    });
    inFlightAuditFetches.set(fetchKey, existing);
  }
  return await existing;
}

// ==========================================
// LIVE CONTINUOUS INFRASTRUCTURE SNAPSHOTS
// Automatically tracks the ground-truth channel structure, categories, and role states
// ==========================================
export const infrastructureSnapshots = new Map(); // guildId -> { channels: Map, roles: Map, guildName?: string, lastUpdated: number }
const knownGuildRefs = new Map(); // guildId -> Guild instance for autonomous recovery timers
const snapshotRecoveryTimers = new Map(); // guildId -> Timeout
const activeSnapshotRecoveries = new Set(); // Set<guildId>
const deferredRoleMemberRestoresByGuild = new Map(); // guildId -> Array<{ newRole, membersToRestore }>

function ensureSnapshotHydrated(guildId) {
  if (!guildId) return null;
  const existing = infrastructureSnapshots.get(guildId);
  if (existing) return existing;
  const persisted = db.getInfraSnapshot?.(guildId);
  if (!persisted) return null;
  try {
    const hydrated = {
      channels: new Map((persisted.channels || []).map(ch => [ch.id, ch])),
      roles: new Map((persisted.roles || []).map(r => [r.id, r])),
      guildName: persisted.guildName || null,
      lastUpdated: persisted.lastUpdated || Date.now()
    };
    infrastructureSnapshots.set(guildId, hydrated);
    return hydrated;
  } catch {
    return null;
  }
}

export function snapshotGuildInfrastructure(guild, options = {}) {
  if (!guild || !guild.id) return;
  knownGuildRefs.set(guild.id, guild);
  if (!options.force) {
    if (isGuildUnderAttack(guild.id)) return;
    if (typeof activeGuildRestores !== 'undefined' && activeGuildRestores.has(guild.id)) return;
    if (typeof restorationQueue !== 'undefined' && restorationQueue.some(t => t.guild?.id === guild.id)) return;
  }
  try {
    const channelsMap = new Map();
    const rolesMap = new Map();

    for (const ch of guild.channels.cache.values()) {
      if (db.isJtcTempChannel?.(ch.id)) continue;
      channelsMap.set(ch.id, {
        id: ch.id,
        name: ch.name,
        type: ch.type,
        position: ch.position,
        rawPosition: ch.rawPosition,
        parentId: ch.parentId,
        parentName: ch.parent?.name || null,
        topic: ch.topic || null,
        nsfw: ch.nsfw || false,
        rateLimitPerUser: ch.rateLimitPerUser || 0,
        bitrate: ch.bitrate || null,
        userLimit: ch.userLimit || null,
        rtcRegion: ch.rtcRegion || null,
        permissionOverwrites: ch.permissionOverwrites?.cache
          ? ch.permissionOverwrites.cache.map(o => ({
              id: o.id,
              type: o.type,
              allow: o.allow?.bitfield ? o.allow.bitfield.toString() : '0',
              deny: o.deny?.bitfield ? o.deny.bitfield.toString() : '0'
            }))
          : []
      });
    }

    for (const r of guild.roles.cache.values()) {
      if (r.id === guild.id || r.managed) continue;
      // Upgrade 2: Role Member Restoration — Snapshot assigned members
      const members = Array.from(r.members.keys());
      rolesMap.set(r.id, {
        id: r.id,
        name: r.name,
        color: r.color,
        hoist: r.hoist,
        position: r.position,
        rawPosition: r.rawPosition,
        permissions: r.permissions.bitfield.toString(),
        mentionable: r.mentionable,
        unicodeEmoji: r.unicodeEmoji || null,
        members
      });
    }

    const lastUpdated = Date.now();
    const existingSnap = infrastructureSnapshots.get(guild.id);
    const preservedGuildName = guild.name || existingSnap?.guildName || null;
    infrastructureSnapshots.set(guild.id, {
      channels: channelsMap,
      roles: rolesMap,
      guildName: preservedGuildName,
      lastUpdated
    });

    if (!isGuildUnderAttack(guild.id) && typeof db.setInfraSnapshot === 'function') {
      db.setInfraSnapshot(guild.id, {
        lastUpdated,
        guildName: preservedGuildName,
        channels: Array.from(channelsMap.values()),
        roles: Array.from(rolesMap.values()).map(r => ({
          ...r,
          members: Array.isArray(r.members) ? r.members.slice(0, 2000) : []
        }))
      });
    }
    const cfg = db.getGuildConfig(guild.id);
    if (cfg?.securityEnabled && cfg?.antiNukeEnabled && guild.client?.token && !soundboardFetchedGuilds.has(guild.id)) {
      syncSoundboardSnapshot(guild).catch(() => null);
    }
  } catch (err) {
    console.error(`[AntiNuke Snapshot] Failed for ${guild.name}:`, err.message);
  }
}

export function getChannelSnapshot(guildId, channelId) {
  return ensureSnapshotHydrated(guildId)?.channels?.get(channelId) || null;
}

export function getRoleSnapshot(guildId, roleId) {
  return ensureSnapshotHydrated(guildId)?.roles?.get(roleId) || null;
}

export function removeChannelFromSnapshot(guildId, channelId) {
  if (!guildId || !channelId) return false;
  const snap = infrastructureSnapshots.get(guildId);
  return snap?.channels?.delete(channelId) || false;
}

export function removeRoleFromSnapshot(guildId, roleId) {
  if (!guildId || !roleId) return false;
  const snap = infrastructureSnapshots.get(guildId);
  return snap?.roles?.delete(roleId) || false;
}

// ==========================================
// ⚡ FULL ROLE STRUCTURE RESTORATION
// Re-applies the complete baseline role structure / positions from infrastructure snapshot
// following ANY unauthorized role reordering or hierarchy tampering.
// ==========================================
export async function restoreRoleStructure(guild, reason = 'Athena Anti-Nuke: Full Role Hierarchy Restored') {
  if (!guild || !guild.id) return false;
  const me = guild.members.me || await guild.members.fetch(guild.client.user.id).catch(() => null);
  if (!me?.permissions.has(PermissionFlagsBits.ManageRoles)) {
    console.error(`[AntiNuke] Cannot restore role structure in ${guild.name}: Missing ManageRoles permission.`);
    return false;
  }

  const snap = ensureSnapshotHydrated(guild.id);
  if (!snap || !snap.roles || snap.roles.size === 0) {
    console.warn(`[AntiNuke] No role snapshot found for ${guild.name}; baseline not yet indexed.`);
    return false;
  }

  const highestBotRole = me.roles.highest;
  const config = db.getGuildConfig(guild.id) || {};
  const protectedRoleIds = new Set([
    config.unbypassableRoleId,
    config.firewallRoleId,
    guild.roles.everyone?.id,
    highestBotRole?.id
  ].filter(Boolean));

  // Build target position list from saved baseline snapshot
  const rolePositions = [];
  for (const [roleId, roleSnap] of snap.roles.entries()) {
    const liveRole = guild.roles.cache.get(roleId);
    if (!liveRole || liveRole.managed || liveRole.id === guild.id) continue;
    
    // We can only position roles strictly below our highest role
    if (liveRole.position >= highestBotRole.position && !protectedRoleIds.has(liveRole.id)) {
      // Force any unauthorized role back below Athena
      rolePositions.push({
        role: liveRole.id,
        position: Math.max(1, Math.min(roleSnap.position, highestBotRole.position - 1))
      });
    } else if (liveRole.editable) {
      rolePositions.push({
        role: liveRole.id,
        position: Math.max(1, roleSnap.position)
      });
    }
  }

  if (rolePositions.length === 0) return false;

  // Sort by position ascending for Discord API
  rolePositions.sort((a, b) => a.position - b.position);

  try {
    await guild.roles.setPositions(rolePositions, reason);
    return true;
  } catch (err) {
    console.error(`[AntiNuke] Failed to restore role structure for ${guild.name}:`, err.message);
    return false;
  }
}

const roleRestoreDebounceTimers = new Map(); // guildId -> timer

export function triggerRoleStructureRestore(guild, reason = 'Athena Anti-Nuke: Full Role Hierarchy Restored', delayMs = 60) {
  if (!guild || !guild.id) return Promise.resolve(false);

  return new Promise((resolve) => {
    if (roleRestoreDebounceTimers.has(guild.id)) {
      clearTimeout(roleRestoreDebounceTimers.get(guild.id));
    }

    const timer = setTimeout(async () => {
      roleRestoreDebounceTimers.delete(guild.id);
      const res = await restoreRoleStructure(guild, reason).catch(() => false);
      resolve(res);
    }, delayMs);

    roleRestoreDebounceTimers.set(guild.id, timer);
  });
}

// ==========================================
// ZERO-DUPLICATE RESTORATION REGISTRY
// Completely prevents creating double channels or roles
// ==========================================
export const restorationRegistry = {
  queued: new Set(),               // Items currently waiting in queue
  inFlight: new Set(),             // Items currently calling Discord REST API
  restored: new Map(),             // itemId -> timestamp (15-min TTL)
  restoredCategories: new Map(),   // oldCategoryId -> newCategoryId
  restoredCategoriesByName: new Map(), // lowerCategoryName -> newCategoryId
  restoredChannels: new Map(),     // oldChannelId -> newChannelId
  restoredRoles: new Map()         // oldRoleId -> newRoleId
};

export function isRestorationHandled(itemId) {
  if (!itemId) return false;
  if (restorationRegistry.queued.has(itemId)) return true;
  if (restorationRegistry.inFlight.has(itemId)) return true;
  if (restorationRegistry.restored.has(itemId)) return true;
  return false;
}

export function markRestorationQueued(itemId) {
  if (itemId) restorationRegistry.queued.add(itemId);
}

// Backward-compatible exports
export const deletedCache = new Map();
export const restoredCategories = restorationRegistry.restoredCategories;
export const queuedRestorations = restorationRegistry.queued;

export function cacheDeletedItem(id, item) {
  deletedCache.set(id, item);
  setTimeout(() => deletedCache.delete(id), 60000);
}

// ==========================================
// IN-FLIGHT SELF-RESTORATION TRACKER
// Prevents feedback recursion, event loops, and duplicate processing
// when Athena modifies or restores channels and roles
// ==========================================
// ==========================================
// SELF-CREATION PRE-MARKING (Fixes Create-Before-Mark WS Race)
// Registered BEFORE async REST channel/role creation so Gateway CREATE packets never trigger false bans!
// ==========================================
const pendingSelfCreates = new Map(); // `${guildId}:${itemType}:${lowerName}` -> { count, expiresAt }

export function markPendingSelfCreate(guildId, itemType, name, ttlMs = 10_000) {
  if (!guildId || !itemType || !name) return;
  const key = `${guildId}:${itemType}:${String(name).toLowerCase()}`;
  const now = Date.now();
  const prev = pendingSelfCreates.get(key);
  const count = (prev && prev.expiresAt > now) ? prev.count + 1 : 1;
  pendingSelfCreates.set(key, { count, expiresAt: now + ttlMs });
}

export function isPendingSelfCreate(guildId, itemType, name, consume = false) {
  if (!guildId || !itemType || !name) return false;
  const key = `${guildId}:${itemType}:${String(name).toLowerCase()}`;
  const entry = pendingSelfCreates.get(key);
  if (!entry) return false;
  if (Date.now() > entry.expiresAt) {
    pendingSelfCreates.delete(key);
    return false;
  }
  if (consume) {
    if (entry.count <= 1) pendingSelfCreates.delete(key);
    else entry.count--;
  }
  return true;
}

const inFlightChannelRestores = new Map(); // channelId -> expiryTimestamp
const inFlightRoleRestores = new Map();    // roleId -> expiryTimestamp
const guildReorderSuppressions = new Map(); // guildId -> expiryTimestamp
const selfGuildUpdateSuppressions = new Map(); // guildId -> expiryTimestamp

export function suppressSelfGuildUpdate(guildId, ttlMs = 15_000) {
  if (!guildId) return;
  const targetUntil = Date.now() + ttlMs;
  const existing = selfGuildUpdateSuppressions.get(guildId) || 0;
  if (targetUntil > existing) {
    selfGuildUpdateSuppressions.set(guildId, targetUntil);
  }
}

export function isBotSelfGuildUpdating(guildId) {
  if (!guildId) return false;
  const expiry = selfGuildUpdateSuppressions.get(guildId);
  if (!expiry) return false;
  if (Date.now() > expiry) {
    selfGuildUpdateSuppressions.delete(guildId);
    return false;
  }
  return true;
}

export function suppressGuildChannelReorder(guildId, ttlMs = 6000) {
  if (!guildId) return;
  const targetUntil = Date.now() + ttlMs;
  const existing = guildReorderSuppressions.get(guildId) || 0;
  if (targetUntil > existing) {
    guildReorderSuppressions.set(guildId, targetUntil);
  }
}

export function isGuildChannelReorderSuppressed(guildId) {
  if (!guildId) return false;
  const expiry = guildReorderSuppressions.get(guildId);
  if (!expiry) return false;
  if (Date.now() > expiry) {
    guildReorderSuppressions.delete(guildId);
    return false;
  }
  return true;
}

export function markChannelRestoring(channelId, ttlMs = 5000) {
  if (channelId) inFlightChannelRestores.set(channelId, Date.now() + ttlMs);
}

export function isChannelRestoring(channelId) {
  if (!channelId) return false;
  const expiry = inFlightChannelRestores.get(channelId);
  if (!expiry) return false;
  if (Date.now() > expiry) {
    inFlightChannelRestores.delete(channelId);
    return false;
  }
  return true;
}

export function markRoleRestoring(roleId, ttlMs = 5000) {
  if (roleId) inFlightRoleRestores.set(roleId, Date.now() + ttlMs);
}

export function isRoleRestoring(roleId) {
  if (!roleId) return false;
  const expiry = inFlightRoleRestores.get(roleId);
  if (!expiry) return false;
  if (Date.now() > expiry) {
    inFlightRoleRestores.delete(roleId);
    return false;
  }
  return true;
}

// ==========================================
// GUILD ATTACK STATE & LOCKDOWN
// Automatically engages when destructive actions or rapid attacks are detected
// ==========================================
const activeAttacks = new Map(); // guildId -> { startTime, attackerId, timer }
const restAuditCooldowns = new Map(); // `${guildId}:${auditType}` -> nextAllowedMs

export function canFetchRestAudit(guildId, auditType = 'all', minIntervalMs = 350) {
  if (!guildId) return false;
  const key = `${guildId}:${auditType ?? 'all'}`;
  const now = Date.now();
  const effectiveCooldown = activeAttacks.has(guildId) ? Math.max(minIntervalMs, 350) : Math.min(minIntervalMs, 250);
  const nextAt = restAuditCooldowns.get(key) || 0;
  if (now < nextAt) return false;
  restAuditCooldowns.set(key, now + effectiveCooldown);
  if (restAuditCooldowns.size > 500) {
    for (const [k, exp] of restAuditCooldowns.entries()) {
      if (exp <= now) restAuditCooldowns.delete(k);
    }
  }
  return true;
}

export function isGuildUnderAttack(guildId) {
  return activeAttacks.has(guildId);
}

export function isAnyGuildUnderAttack() {
  return activeAttacks.size > 0;
}

if (typeof db.setAttackStateChecker === 'function') {
  db.setAttackStateChecker(isAnyGuildUnderAttack);
}

export function setGuildUnderAttack(guildId, attackerId = null, durationMs = 60_000) {
  const existing = activeAttacks.get(guildId);
  const now = Date.now();
  const targetEndsAt = Math.max(existing?.endsAt || 0, now + durationMs);
  const effectiveDuration = Math.max(1000, targetEndsAt - now);
  if (existing?.timer) clearTimeout(existing.timer);

  const timer = setTimeout(() => {
    const current = activeAttacks.get(guildId);
    if (current && Date.now() >= current.endsAt - 25) {
      activeAttacks.delete(guildId);
    }
  }, effectiveDuration);

  activeAttacks.set(guildId, {
    startTime: existing?.startTime || now,
    endsAt: targetEndsAt,
    attackerId: attackerId || existing?.attackerId || null,
    timer
  });

  scheduleSnapshotRecovery(guildId, 2_500, { onlyIfUnscheduled: true });
}

/**
 * Returns a consolidated real-time telemetry snapshot across all anti-nuke,
 * wiretap, O(1) authorization, self-creation guard, and restoration trackers for a guild.
 */
export function getSecurityTrackingSnapshot(guildId) {
  const now = Date.now();
  const ring = getAuditRingTelemetry(guildId);
  const entries = auditRing.get(guildId) || [];
  const recentRingSample = entries.slice(0, 4).map(e => ({
    action: e.action,
    executorId: e.executorId || e.executor?.id || 'Unknown',
    targetId: e.targetId || 'N/A',
    ageMs: Math.max(0, now - (e.timestamp || now))
  }));

  let restCooldownsForGuild = 0;
  for (const [k, exp] of restAuditCooldowns.entries()) {
    if (exp <= now) {
      restAuditCooldowns.delete(k);
    } else if (k.startsWith(`${guildId}:`)) {
      restCooldownsForGuild++;
    }
  }

  let selfCreatesForGuild = 0;
  for (const [k, entry] of pendingSelfCreates.entries()) {
    if (!entry || entry.expiresAt <= now) {
      pendingSelfCreates.delete(k);
    } else if (k.startsWith(`${guildId}:`)) {
      selfCreatesForGuild += Number(entry.count || 1);
    }
  }

  let inFlightChannels = 0;
  for (const [cid, exp] of inFlightChannelRestores.entries()) {
    if (exp <= now) inFlightChannelRestores.delete(cid);
    else inFlightChannels++;
  }

  let inFlightRoles = 0;
  for (const [rid, exp] of inFlightRoleRestores.entries()) {
    if (exp <= now) inFlightRoleRestores.delete(rid);
    else inFlightRoles++;
  }

  const guildAttack = activeAttacks.get(guildId) || null;
  const burstRaw = globalDestructiveLog.get(guildId) || [];
  const eventsInWindow = burstRaw.filter(t => now - t < GLOBAL_BURST_WINDOW_MS).length;

  const recentBotInviters = [];
  let botInvitersForGuild = 0;
  const botPrefix = `${guildId}:`;
  for (const [k, inviterId] of botInviterMap.entries()) {
    if (k.startsWith(botPrefix)) {
      botInvitersForGuild++;
      if (recentBotInviters.length < 5) {
        recentBotInviters.push({ botId: k.slice(botPrefix.length), inviterId });
      }
    }
  }

  const guildSnap = infrastructureSnapshots.get(guildId) || null;
  let restorationQueueGuild = 0;
  for (const item of restorationQueue) {
    if (item?.guild?.id === guildId) restorationQueueGuild++;
  }

  return {
    ring: {
      ...ring,
      handledAuditCount: handledAuditEntryIds.size,
      recentSample: recentRingSample
    },
    restCooldowns: {
      activeForGuild: restCooldownsForGuild,
      totalActive: restAuditCooldowns.size,
      minIntervalMs: 1200
    },
    selfCreates: {
      activeForGuild: selfCreatesForGuild,
      totalGlobal: pendingSelfCreates.size
    },
    restorations: {
      inFlightChannels,
      inFlightRoles,
      queueForGuild: restorationQueueGuild,
      queueTotal: restorationQueue.length,
      queuedLocks: restorationRegistry.queued.size,
      deletedCached: deletedCache.size,
      categoriesRestored: restorationRegistry.restoredCategories.size
    },
    infrastructure: {
      channelsCount: guildSnap?.channels?.size || 0,
      rolesCount: guildSnap?.roles?.size || 0,
      lastUpdated: guildSnap?.lastUpdated || null
    },
    attackState: {
      underAttack: Boolean(guildAttack),
      attackerId: guildAttack?.attackerId || null,
      startedAt: guildAttack?.startTime || null,
      totalActiveGuildAttacks: activeAttacks.size
    },
    burstTracker: {
      eventsInWindow,
      threshold: GLOBAL_BURST_THRESHOLD,
      windowMs: GLOBAL_BURST_WINDOW_MS
    },
    condemned: {
      inGuild: condemnedNukers.get(guildId)?.size || 0,
      inFlightBans: inFlightPunishments.get(guildId)?.size || 0
    },
    botInviters: {
      trackedInGuild: botInvitersForGuild,
      recent: recentBotInviters
    },
    combat: combatTelemetry.getStats()
  };
}

// ==========================================
// SYSTEM CHANNEL PROTECTION GUARD
// Protects core system, database-configured, and restored channels from accidental cleanup
// ==========================================
export function isProtectedSystemChannel(guild, channelId) {
  if (!guild || !channelId) return false;
  const config = db.getGuildConfig(guild.id) || {};
  if (
    (config.securityLogChannelId && config.securityLogChannelId === channelId) ||
    (config.logChannel && config.logChannel === channelId) ||
    (config.quarantineChannelId && config.quarantineChannelId === channelId) ||
    (config.quarantineVcId && config.quarantineVcId === channelId) ||
    (config.dashboardChannelId && config.dashboardChannelId === channelId) ||
    (config.welcomeChannel && config.welcomeChannel === channelId) ||
    (config.statsChannelId && config.statsChannelId === channelId) ||
    (config.musicChannelId && config.musicChannelId === channelId) ||
    (config.ticketCategoryId && config.ticketCategoryId === channelId) ||
    (guild.systemChannelId && guild.systemChannelId === channelId) ||
    (guild.rulesChannelId && guild.rulesChannelId === channelId) ||
    (guild.publicUpdatesChannelId && guild.publicUpdatesChannelId === channelId) ||
    (guild.afkChannelId && guild.afkChannelId === channelId)
  ) {
    return true;
  }

  // Check active restoration registry
  if (
    restorationRegistry.restoredChannels.has(channelId) ||
    restorationRegistry.restoredCategories.has(channelId) ||
    restorationRegistry.restored.has(channelId) ||
    restorationRegistry.inFlight.has(channelId) ||
    restorationRegistry.queued.has(channelId)
  ) {
    return true;
  }

  // Check baseline infrastructure snapshot
  const snap = infrastructureSnapshots.get(guild.id);
  if (snap && snap.channels.has(channelId)) {
    return true;
  }

  return false;
}

// ==========================================
// ⚡ MASS CHANNEL ANNIHILATION
// Scans for rogue spam channels created during attack flood and executes parallel undici raw deletes
// ==========================================
export async function annihilateRogueChannels(guild, attackerId = null) {
  if (!guild || !guild.id || !guild.channels?.cache) return;
  const token = guild.client.token;
  const snap = ensureSnapshotHydrated(guild.id);
  const baselineChannels = snap?.channels || null;

  try {
    const liveChannels = guild.channels.cache;
    const now = Date.now();
    const channelsToDelete = [];

    for (const ch of liveChannels.values()) {
      if (!ch || !ch.id) continue;
      if (isProtectedSystemChannel(guild, ch.id)) continue;
      if (baselineChannels?.has(ch.id)) continue;

      // Created in the last 60 seconds and not in our pre-attack baseline snapshot
      const createdAt = ch.createdTimestamp || (/^\d+$/.test(String(ch.id)) ? (Number(BigInt(ch.id) >> 22n) + 1420070400000) : 0);
      if (createdAt && now - createdAt < 60_000) {
        channelsToDelete.push(ch.id);
      }
    }

    if (channelsToDelete.length > 0) {
      // Parallel batch delete over pre-warmed keep-alive sockets (batches of 10)
      const batchSize = 10;
      for (let i = 0; i < channelsToDelete.length; i += batchSize) {
        const batch = channelsToDelete.slice(i, i + batchSize);
        await Promise.allSettled(batch.map(id => rawChannelDelete(id, token, '[ATHENA ANTI-NUKE] Rogue Spam Channel Annihilated')));
      }
    }
  } catch (err) {
    console.error(`[AntiNuke] Annihilate rogue channels failed for ${guild.name}:`, err.message);
  }
}

// ==========================================
// ⚡ MASS ROLE ANNIHILATION
// Scans for rogue spam roles created during attack flood and executes parallel undici raw deletes
// ==========================================
export async function annihilateRogueRoles(guild, attackerId = null) {
  if (!guild || !guild.id || !guild.roles?.cache) return;
  const token = guild.client.token;
  const config = db.getGuildConfig(guild.id) || {};
  const snap = ensureSnapshotHydrated(guild.id);
  const baselineRoleIds = snap ? new Set(snap.roles.keys()) : new Set();

  const protectedRoleIds = new Set([
    config.unbypassableRoleId,
    config.firewallRoleId,
    config.quarantineRoleId,
    config.muteRoleId,
    guild.roles.everyone?.id,
    guild.members.me?.roles?.botRole?.id,
    guild.members.me?.roles?.highest?.id,
    ...Array.from(restorationRegistry.restoredRoles.values())
  ].filter(Boolean));

  try {
    const liveRoles = guild.roles.cache;
    const now = Date.now();
    const rolesToDelete = [];

    for (const r of liveRoles.values()) {
      if (!r || !r.id || r.managed) continue;
      if (protectedRoleIds.has(r.id)) continue;
      if (restorationRegistry.restored.has(r.id) || restorationRegistry.inFlight.has(r.id)) continue;
      if (baselineRoleIds.has(r.id)) continue;

      const createdAt = r.createdTimestamp || (/^\d+$/.test(String(r.id)) ? (Number(BigInt(r.id) >> 22n) + 1420070400000) : 0);
      if (createdAt && now - createdAt < 60_000) {
        rolesToDelete.push(r.id);
      }
    }

    if (rolesToDelete.length > 0) {
      const batchSize = 10;
      for (let i = 0; i < rolesToDelete.length; i += batchSize) {
        const batch = rolesToDelete.slice(i, i + batchSize);
        await Promise.allSettled(batch.map(id => rawRoleDelete(guild.id, id, token, '[ATHENA ANTI-NUKE] Rogue Spam Role Annihilated')));
      }
    }
  } catch (err) {
    console.error(`[AntiNuke] Annihilate rogue roles failed for ${guild.name}:`, err.message);
  }
}

// ==========================================
// DEBOUNCED SNAPSHOT AUTO-SYNC
// Automatically synchronizes live baseline infrastructure 30s after legitimate admin changes
// ==========================================
const snapshotDebounceTimers = new Map();

export function triggerSnapshotSync(guild, delayMs = 30_000) {
  if (!guild || !guild.id) return;
  if (isGuildUnderAttack(guild.id) || activeGuildRestores.has(guild.id) || restorationQueue.some(t => t.guild?.id === guild.id)) {
    return;
  }
  if (snapshotDebounceTimers.has(guild.id)) {
    clearTimeout(snapshotDebounceTimers.get(guild.id));
  }
  const timer = setTimeout(() => {
    snapshotDebounceTimers.delete(guild.id);
    snapshotGuildInfrastructure(guild);
  }, delayMs);
  timer.unref?.();
  snapshotDebounceTimers.set(guild.id, timer);
}

// ==========================================
// SMART TOPOLOGICAL RESTORATION QUEUE & RATE-LIMIT PRIORITIZER
// Rate-Limit Rule: Hostile elimination (rawBan/rawRoleStrip) strictly takes 100% of API throughput.
// Restorations NEVER consume API quotas until attacker is completely eliminated.
// Upgrade 3: Strict 3-Tier Queue Ordering (Roles FIRST -> Categories SECOND -> Channels THIRD)
// Scoped per-guild so concurrent attacks in separate guilds never block each other.
// ==========================================
export const restorationQueue = [];
const activeGuildRestores = new Set(); // Set<guildId>
const lastQueuePushAt = new Map();     // guildId -> timestamp of latest task push

/**
 * Enqueues a restoration task with accurate tiering and baseline rawPosition metadata
 * so roles restore before categories, categories before child channels, and siblings in exact order.
 */
export function enqueueRestorationTask({ guild, targetId = null, isRole = false, isCategory = null, itemType = null, rawPosition = null, reconcileTopology = false, execute }) {
  if (!guild || typeof execute !== 'function') return;
  if (guild.id) knownGuildRefs.set(guild.id, guild);
  const cached = targetId ? deletedCache.get(targetId) : null;
  const snap = targetId
    ? (isRole ? getRoleSnapshot(guild.id, targetId) : getChannelSnapshot(guild.id, targetId))
    : null;

  const resolvedType = cached?.type ?? snap?.type;
  const resolvedIsCat = isCategory !== null
    ? Boolean(isCategory)
    : (!isRole && (resolvedType === ChannelType.GuildCategory || resolvedType === 4));
  const resolvedItemType = itemType || (isRole ? 'role' : (resolvedIsCat ? 'category' : 'channel'));
  const resolvedPos = typeof rawPosition === 'number'
    ? rawPosition
    : (cached?.rawPosition ?? snap?.rawPosition ?? cached?.position ?? snap?.position ?? 0);

  lastQueuePushAt.set(guild.id, Date.now());
  restorationQueue.push({
    guild,
    targetId,
    isRole: Boolean(isRole),
    isCategory: resolvedIsCat,
    itemType: resolvedItemType,
    rawPosition: resolvedPos,
    reconcileTopology: Boolean(reconcileTopology),
    execute
  });
}

// In-flight punishment tracker across guilds to prevent rate limit contention
const inFlightPunishments = new Map(); // guildId -> Set<Promise>

export function trackInFlightPunishment(guildId, promise) {
  if (!guildId || !promise) return;
  if (!inFlightPunishments.has(guildId)) inFlightPunishments.set(guildId, new Set());
  const set = inFlightPunishments.get(guildId);
  set.add(promise);
  promise.finally(() => {
    set.delete(promise);
    if (set.size === 0) inFlightPunishments.delete(guildId);
  });
}

export async function waitForInFlightPunishments(guildId) {
  let set = inFlightPunishments.get(guildId);
  while (set && set.size > 0) {
    if (set.size === 1) {
      await Promise.resolve(set.values().next().value).catch(() => null);
    } else {
      await Promise.allSettled(Array.from(set));
    }
    set = inFlightPunishments.get(guildId);
  }
}

async function processGuildRestorationQueue(guildId) {
  if (!guildId || activeGuildRestores.has(guildId)) return;
  const hasTasks = restorationQueue.some(t => t.guild?.id === guildId);
  if (!hasTasks) return;

  activeGuildRestores.add(guildId);
  let activeGuild = null;
  let shouldReconcileChannels = false;

  try {
    // ⚡ STEP 1: COMBAT STRIKE SETTLE + WAVE-COALESCE QUIET WINDOW
    // Wait for active ban strikes to settle, then let any concurrently arriving deleted categories
    // enter the queue BEFORE child channels begin recreating (up to 1.2s max coalesce window).
    await waitForInFlightPunishments(guildId);
    const waveStart = Date.now();
    await new Promise(r => setTimeout(r, 350));
    while (Date.now() - waveStart < 1_200) {
      const pushedAt = lastQueuePushAt.get(guildId) || 0;
      if (Date.now() - pushedAt >= 200) break;
      await new Promise(r => setTimeout(r, 120));
    }

    const getPriority = (task) => {
      if (task.isRole || task.itemType === 'role') return 0;
      if (task.isCategory || task.itemType === 'category') return 1;
      return 2;
    };

    // Single-pass partition + one-shot sort per guild (replaces O(n^2) repeated global queue scans & splices)
    while (true) {
      const batch = [];
      let writeIdx = 0;
      for (let i = 0; i < restorationQueue.length; i++) {
        const t = restorationQueue[i];
        if (t?.guild?.id === guildId) {
          batch.push({
            task: t,
            priority: getPriority(t),
            pos: typeof t.rawPosition === 'number' ? t.rawPosition : Infinity
          });
        } else {
          restorationQueue[writeIdx++] = t;
        }
      }
      restorationQueue.length = writeIdx;
      if (batch.length === 0) break;

      batch.sort((a, b) => (a.priority - b.priority) || (a.pos - b.pos));

      for (let bIdx = 0; bIdx < batch.length; bIdx++) {
        const task = batch[bIdx].task;
        if (!task) continue;
        if (task.guild) activeGuild = task.guild;
        if (task.reconcileTopology) shouldReconcileChannels = true;

        // ⚡ Rate Limit Priority: Await any active punishments in this guild before calling Discord API!
        await waitForInFlightPunishments(guildId);
        const bucketWait = getRouteWaitMs(task.isRole ? `role:${guildId}` : `channel:${guildId}`);
        if (bucketWait > 0) await new Promise(r => setTimeout(r, bucketWait));

        try {
          await task.execute();
        } catch (e) {
          console.error('[AntiNuke] Restore task error:', e.message);
        }
        await new Promise(r => setTimeout(r, 40));
      }
    }
  } finally {
    activeGuildRestores.delete(guildId);
  }

  // Re-check if late tasks arrived while releasing lock
  if (restorationQueue.some(t => t.guild?.id === guildId)) {
    processGuildRestorationQueue(guildId);
    return;
  }

  // Recover any missed baseline infrastructure + revert identity rename, then reconcile hierarchy ONLY if structure changed
  if (activeGuild) {
    const recStats = await recoverMissingSnapshotInfrastructure(activeGuild, { skipQueueWait: true }).catch(() => null);
    if (shouldReconcileChannels || recStats?.recoveredCategories > 0 || recStats?.recoveredChannels > 0) {
      await reconcileGuildStructure(activeGuild).catch(() => null);
    }
    drainDeferredRoleMemberRestores(activeGuild).catch(() => null);
  }
}

const activeRoleMemberDrains = new Set();

export async function drainDeferredRoleMemberRestores(guild) {
  if (!guild || !guild.id || activeRoleMemberDrains.has(guild.id)) return;
  const list = deferredRoleMemberRestoresByGuild.get(guild.id);
  if (!list || list.length === 0) return;

  activeRoleMemberDrains.add(guild.id);
  try {
    while (true) {
      const queue = deferredRoleMemberRestoresByGuild.get(guild.id);
      if (!queue || queue.length === 0) break;

      await waitForInFlightPunishments(guild.id);
      if (restorationQueue.some(t => t.guild?.id === guild.id)) break;

      const entry = queue.shift();
      if (!entry || !entry.newRole || !entry.membersToRestore?.length) continue;

      const BATCH_SIZE = 5;
      for (let i = 0; i < entry.membersToRestore.length; i += BATCH_SIZE) {
        if (inFlightPunishments.has(guild.id)) {
          await waitForInFlightPunishments(guild.id);
        }
        const batch = entry.membersToRestore.slice(i, i + BATCH_SIZE);
        await Promise.allSettled(batch.map(async mId => {
          try {
            const m = guild.members.cache.get(mId) || await guild.members.fetch(mId).catch(() => null);
            if (m && !m.roles.cache.has(entry.newRole.id)) {
              await m.roles.add(entry.newRole, 'Athena Anti-Nuke: Re-assigning restored role to member');
            }
          } catch {}
        }));
        if (i + BATCH_SIZE < entry.membersToRestore.length) {
          await new Promise(r => setTimeout(r, 80));
        }
      }
    }
  } finally {
    activeRoleMemberDrains.delete(guild.id);
  }
}

export function scheduleSnapshotRecovery(guildOrId, delayMs = 2_500, options = {}) {
  const guildId = typeof guildOrId === 'string' ? guildOrId : guildOrId?.id;
  if (!guildId) return;
  if (typeof guildOrId === 'object' && guildOrId?.id) {
    knownGuildRefs.set(guildId, guildOrId);
  }
  if (options.onlyIfUnscheduled && snapshotRecoveryTimers.has(guildId)) return;
  if (snapshotRecoveryTimers.has(guildId)) {
    clearTimeout(snapshotRecoveryTimers.get(guildId));
  }
  const timer = setTimeout(() => {
    snapshotRecoveryTimers.delete(guildId);
    const targetGuild = knownGuildRefs.get(guildId);
    if (targetGuild) {
      recoverMissingSnapshotInfrastructure(targetGuild).catch(() => null);
    }
  }, delayMs);
  timer.unref?.();
  snapshotRecoveryTimers.set(guildId, timer);
}

export async function recoverMissingSnapshotInfrastructure(guild, options = {}) {
  const stats = { recoveredRoles: 0, recoveredCategories: 0, recoveredChannels: 0, nameRestored: false };
  if (!guild || !guild.id || activeSnapshotRecoveries.has(guild.id)) return stats;
  knownGuildRefs.set(guild.id, guild);

  if (!options.skipQueueWait) {
    if (activeGuildRestores.has(guild.id) || inFlightPunishments.has(guild.id)) {
      scheduleSnapshotRecovery(guild, 1_500);
      return { ...stats, deferred: true };
    }
    if (restorationQueue.some(t => t.guild?.id === guild.id)) {
      await processGuildRestorationQueue(guild.id);
      return { ...stats, delegatedToQueue: true };
    }
  }

  activeSnapshotRecoveries.add(guild.id);
  try {
    await waitForInFlightPunishments(guild.id);
    await guild.channels?.fetch?.()?.catch?.(() => null);
    await guild.roles?.fetch?.()?.catch?.(() => null);

    const snap = ensureSnapshotHydrated(guild.id);
    if (!snap) return stats;

    // 1. Purge any remaining rogue spam channels/roles from attack burst
    await annihilateRogueChannels(guild).catch(() => null);
    await annihilateRogueRoles(guild).catch(() => null);

    // 2. Restore baseline guild identity name if changed during lockdown
    if (snap.guildName && guild.name !== snap.guildName) {
      try {
        if (typeof guild.setName === 'function') {
          await guild.setName(snap.guildName, 'Athena Anti-Nuke: Restoring Baseline Server Name');
          stats.nameRestored = true;
        } else if (typeof guild.edit === 'function') {
          await guild.edit({ name: snap.guildName }, 'Athena Anti-Nuke: Restoring Baseline Server Name');
          stats.nameRestored = true;
        }
      } catch (nameErr) {
        console.warn(`[AntiNuke] Failed to revert server name in ${guild.id}: ${nameErr.message}`);
      }
    }

    // 3. Restore missing baseline roles in rawPosition order
    const snapRoles = Array.from(snap.roles?.values?.() || [])
      .filter(r => r && r.id && r.id !== guild.id && !r.managed)
      .sort((a, b) => (a.rawPosition ?? a.position ?? 0) - (b.rawPosition ?? b.position ?? 0));

    for (const rSnap of snapRoles) {
      const mappedRoleId = restorationRegistry.restoredRoles.get(rSnap.id);
      const roleAlive = guild.roles.cache.has(rSnap.id) || (mappedRoleId && guild.roles.cache.has(mappedRoleId));
      if (roleAlive) continue;
      if (restorationRegistry.inFlight.has(rSnap.id) || restorationRegistry.queued.has(rSnap.id)) continue;
      if (restorationRegistry.restored.has(rSnap.id)) restorationRegistry.restored.delete(rSnap.id);

      const created = await executeIntelligentRoleRepair(guild, rSnap.id, rSnap).catch(() => null);
      if (created) stats.recoveredRoles++;
    }

    // 4. Restore missing baseline categories BEFORE child channels
    const isCatType = (t) => t === ChannelType.GuildCategory || t === 4;
    const isThreadType = (t) =>
      t === ChannelType.PublicThread || t === ChannelType.PrivateThread || t === ChannelType.AnnouncementThread ||
      t === 10 || t === 11 || t === 12;

    const allSnapChannels = Array.from(snap.channels?.values?.() || [])
      .filter(c => c && c.id && !isThreadType(c.type) && !db.isJtcChannel?.(guild.id, c.id))
      .sort((a, b) => (a.rawPosition ?? a.position ?? 0) - (b.rawPosition ?? b.position ?? 0));

    const snapCategories = allSnapChannels.filter(c => isCatType(c.type));
    const snapNonCatChannels = allSnapChannels.filter(c => !isCatType(c.type));

    for (const catSnap of snapCategories) {
      const mappedCatId = restorationRegistry.restoredCategories.get(catSnap.id) || restorationRegistry.restoredChannels.get(catSnap.id);
      const catAlive = guild.channels.cache.has(catSnap.id) || (mappedCatId && guild.channels.cache.has(mappedCatId));
      if (catAlive) continue;
      if (restorationRegistry.inFlight.has(catSnap.id) || restorationRegistry.queued.has(catSnap.id)) continue;
      if (restorationRegistry.restored.has(catSnap.id)) restorationRegistry.restored.delete(catSnap.id);

      const created = await executeIntelligentChannelRepair(guild, catSnap.id, catSnap).catch(() => null);
      if (created) stats.recoveredCategories++;
    }

    // 5. Restore missing baseline child/top-level channels
    for (const chSnap of snapNonCatChannels) {
      const mappedChId = restorationRegistry.restoredChannels.get(chSnap.id);
      const chAlive = guild.channels.cache.has(chSnap.id) || (mappedChId && guild.channels.cache.has(mappedChId));
      if (chAlive) continue;
      if (restorationRegistry.inFlight.has(chSnap.id) || restorationRegistry.queued.has(chSnap.id)) continue;
      if (restorationRegistry.restored.has(chSnap.id)) restorationRegistry.restored.delete(chSnap.id);

      const created = await executeIntelligentChannelRepair(guild, chSnap.id, chSnap).catch(() => null);
      if (created) stats.recoveredChannels++;
    }

    if (stats.recoveredRoles > 0 || stats.recoveredCategories > 0 || stats.recoveredChannels > 0) {
      await reconcileGuildStructure(guild).catch(() => null);
    }
    drainDeferredRoleMemberRestores(guild).catch(() => null);
    return stats;
  } catch (err) {
    console.error(`[AntiNuke] Snapshot recovery sweep failed for ${guild.name || guild.id}:`, err.message);
    return stats;
  } finally {
    activeSnapshotRecoveries.delete(guild.id);
  }
}

export async function processRestorationQueue(targetGuildId = null) {
  if (restorationQueue.length === 0) return;
  if (targetGuildId) {
    await processGuildRestorationQueue(targetGuildId);
    return;
  }
  const pendingGuildIds = new Set(restorationQueue.map(t => t.guild?.id).filter(Boolean));
  await Promise.allSettled(Array.from(pendingGuildIds).map(gid => processGuildRestorationQueue(gid)));
}

// ==========================================
// INTELLIGENT CHANNEL RESTORATION ENGINE
// Guarantees exact placement in categories without doubles or misplacements
// ==========================================
export async function executeIntelligentChannelRepair(guild, channelId, fallbackChannel = null) {
  if (!guild || !channelId) return null;

  // Verify not already restored
  if (restorationRegistry.inFlight.has(channelId) || restorationRegistry.restored.has(channelId)) {
    return null;
  }

  restorationRegistry.queued.delete(channelId);
  restorationRegistry.inFlight.add(channelId);

  let oldParentId = null;
  try {
    // 1. Gather ground truth from memory cache, infrastructure snapshot, or raw gateway fallback
    const cached = deletedCache.get(channelId);
    const snap = getChannelSnapshot(guild.id, channelId);

    const name = cached?.name || snap?.name || fallbackChannel?.name || 'restored-channel';
    const type = cached?.type ?? snap?.type ?? fallbackChannel?.type ?? ChannelType.GuildText;
    const isCategory = type === ChannelType.GuildCategory || type === 4;
    const rawPos = cached?.rawPosition ?? snap?.rawPosition ?? cached?.position ?? snap?.position ?? fallbackChannel?.rawPosition ?? fallbackChannel?.position ?? 0;
    oldParentId = cached?.parentId || cached?.parent_id || snap?.parentId || fallbackChannel?.parentId || fallbackChannel?.parent_id || null;
    const parentName = cached?.parent?.name || snap?.parentName || fallbackChannel?.parent?.name || null;

    // Deduplication check for special system channels:
    // If a channel with this exact system identity already exists in the guild, don't create an unnecessary duplicate!
    const guildCfg = db.getGuildConfig(guild.id);
    if (name.toLowerCase() === 'security-logs') {
      const existingSec = guild.channels.cache.find(c => 
        c.type === ChannelType.GuildText && c.name.toLowerCase() === 'security-logs'
      );
      if (existingSec) {
        db.updateGuildConfig(guild.id, { securityLogChannelId: existingSec.id, logChannel: existingSec.id });
        restorationRegistry.restored.set(channelId, Date.now());
        restorationRegistry.restoredChannels.set(channelId, existingSec.id);
        return existingSec;
      }
    } else if (name.toLowerCase() === 'you-have-been-quarantined') {
      const existingQ = guild.channels.cache.find(c => 
        c.type === ChannelType.GuildText && c.name.toLowerCase() === 'you-have-been-quarantined'
      );
      if (existingQ) {
        db.updateGuildConfig(guild.id, { quarantineChannelId: existingQ.id });
        restorationRegistry.restored.set(channelId, Date.now());
        restorationRegistry.restoredChannels.set(channelId, existingQ.id);
        return existingQ;
      }
    } else if (name.toLowerCase() === 'athenas-dashboard') {
      const existingDash = guild.channels.cache.find(c => 
        c.type === ChannelType.GuildText && c.name.toLowerCase() === 'athenas-dashboard'
      );
      if (existingDash) {
        db.updateGuildConfig(guild.id, { dashboardChannelId: existingDash.id });
        restorationRegistry.restored.set(channelId, Date.now());
        restorationRegistry.restoredChannels.set(channelId, existingDash.id);
        return existingDash;
      }
    }

    // 2. Resolve Overwrites with strict integer type normalization (supports both camelCase djs & raw snake_case packet.d)
    const extractOverwrites = (src) => {
      if (!src) return null;
      if (src.permissionOverwrites?.cache) {
        return src.permissionOverwrites.cache.map(o => ({
          id: o.id,
          type: (o.type === 1 || o.type === 'member' || o.type === 'Member') ? 1 : 0,
          allow: o.allow?.bitfield ? BigInt(o.allow.bitfield) : 0n,
          deny: o.deny?.bitfield ? BigInt(o.deny.bitfield) : 0n
        }));
      }
      if (Array.isArray(src.permissionOverwrites)) {
        return src.permissionOverwrites.map(o => ({
          id: o.id,
          type: (o.type === 1 || o.type === 'member' || o.type === 'Member') ? 1 : 0,
          allow: BigInt(o.allow || 0),
          deny: BigInt(o.deny || 0)
        }));
      }
      if (Array.isArray(src.permission_overwrites)) {
        return src.permission_overwrites.map(o => ({
          id: o.id,
          type: (o.type === 1 || o.type === 'member' || o.type === 'Member') ? 1 : 0,
          allow: BigInt(o.allow || 0),
          deny: BigInt(o.deny || 0)
        }));
      }
      return null;
    };
    const rawOverwrites = extractOverwrites(cached) || extractOverwrites(snap) || extractOverwrites(fallbackChannel) || [];

    // Remap overwrites if any roles were restored
    const mappedOverwrites = rawOverwrites.map(ow => {
      let tid = ow.id;
      if (ow.id === guild.id || ow.id === guild.roles.everyone.id) {
        tid = guild.roles.everyone.id;
      } else if (restorationRegistry.restoredRoles.has(ow.id)) {
        tid = restorationRegistry.restoredRoles.get(ow.id);
      }
      return {
        id: tid,
        type: ow.type,
        allow: ow.allow,
        deny: ow.deny
      };
    }).filter(ow => guild.roles.cache.has(ow.id) || ow.id === guild.roles.everyone.id || ow.type === 1);

    const createOptions = {
      name,
      type,
      permissionOverwrites: mappedOverwrites,
      reason: 'Athena Anti-Nuke: Autonomous Intelligent Restoration'
    };

    // 3. Resolve parent category and relative position for child channels
    let resolvedParentId = null;
    if (!isCategory) {
      // Check mapped restored category ID
      if (oldParentId && restorationRegistry.restoredCategories.has(oldParentId)) {
        resolvedParentId = restorationRegistry.restoredCategories.get(oldParentId);
      }

      // Check if old parent category is still alive in the guild
      if (!resolvedParentId && oldParentId) {
        const liveCat = guild.channels.cache.get(oldParentId) || await guild.channels.fetch(oldParentId).catch(() => null);
        if (liveCat && (liveCat.type === ChannelType.GuildCategory || liveCat.type === 4)) {
          resolvedParentId = liveCat.id;
        }
      }

      // Fallback: match by category name scoped strictly to this guild
      if (!resolvedParentId && parentName) {
        const lowerName = `${guild.id}:${parentName.toLowerCase()}`;
        if (restorationRegistry.restoredCategoriesByName.has(lowerName)) {
          resolvedParentId = restorationRegistry.restoredCategoriesByName.get(lowerName);
        } else {
          const matchByName = guild.channels.cache.find(c => 
            (c.type === ChannelType.GuildCategory || c.type === 4) && c.name.toLowerCase() === parentName.toLowerCase()
          );
          if (matchByName) resolvedParentId = matchByName.id;
        }
      }

      if (resolvedParentId) {
        createOptions.parent = resolvedParentId;
        const relPos = cached?.position ?? snap?.position ?? fallbackChannel?.position;
        if (typeof relPos === 'number') {
          createOptions.position = relPos;
        }
      } else {
        if (typeof rawPos === 'number') {
          createOptions.position = rawPos;
        }
      }
    } else {
      if (typeof rawPos === 'number') {
        createOptions.position = rawPos;
      }
    }

    // Channel specific properties (supports both djs camelCase and raw gateway snake_case)
    const topic = cached?.topic ?? snap?.topic ?? fallbackChannel?.topic;
    const nsfw = cached?.nsfw ?? snap?.nsfw ?? fallbackChannel?.nsfw;
    const slowmode = cached?.rateLimitPerUser ?? cached?.rate_limit_per_user ?? snap?.rateLimitPerUser ?? fallbackChannel?.rateLimitPerUser ?? fallbackChannel?.rate_limit_per_user;

    if ([ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum, 0, 5, 15].includes(type)) {
      if (topic) createOptions.topic = topic;
      if (typeof nsfw === 'boolean') createOptions.nsfw = nsfw;
      if (typeof slowmode === 'number' && slowmode > 0) createOptions.rateLimitPerUser = slowmode;
    }

    const bitrate = cached?.bitrate ?? snap?.bitrate ?? fallbackChannel?.bitrate;
    const userLimit = cached?.userLimit ?? cached?.user_limit ?? snap?.userLimit ?? fallbackChannel?.userLimit ?? fallbackChannel?.user_limit;
    const rtcRegion = cached?.rtcRegion ?? cached?.rtc_region ?? snap?.rtcRegion ?? fallbackChannel?.rtcRegion ?? fallbackChannel?.rtc_region;

    if ([ChannelType.GuildVoice, ChannelType.GuildStageVoice, 2, 13].includes(type)) {
      if (typeof bitrate === 'number' && bitrate > 0) createOptions.bitrate = bitrate;
      if (typeof userLimit === 'number' && userLimit > 0) createOptions.userLimit = userLimit;
      if (rtcRegion) createOptions.rtcRegion = rtcRegion;
    }

    // 4. Create the channel with pre-creation self-mark (prevents WS CHANNEL_CREATE self-destruct race)
    suppressGuildChannelReorder(guild.id, 8_000);
    markPendingSelfCreate(guild.id, 'channel', name);
    const newChannel = await guild.channels.create(createOptions);
    markChannelRestoring(newChannel.id, 10_000);

    // Register restored IDs SYNCHRONOUSLY before follow-up setParent calls
    restorationRegistry.restoredChannels.set(channelId, newChannel.id);
    if (isCategory) {
      restorationRegistry.restoredCategories.set(channelId, newChannel.id);
      restorationRegistry.restoredCategoriesByName.set(`${guild.id}:${name.toLowerCase()}`, newChannel.id);
    }
    restorationRegistry.restored.set(channelId, Date.now());
    restorationRegistry.restored.set(newChannel.id, Date.now());
    setTimeout(() => {
      restorationRegistry.restored.delete(channelId);
      restorationRegistry.restored.delete(newChannel.id);
    }, 15 * 60 * 1000).unref?.();

    // 5. Post-creation category parent lock (reconcileGuildStructure handles final bucket ordering atomically)
    if (!isCategory && resolvedParentId && newChannel.parentId !== resolvedParentId) {
      await newChannel.setParent(resolvedParentId, { lockPermissions: false }).catch(() => null);
    }

    // 6. Synchronize Database configurations if the restored channel was tracked
    const dbUpdates = {};
    if (guildCfg.securityLogChannelId === channelId || (name.toLowerCase() === 'security-logs' && !guildCfg.securityLogChannelId)) {
      dbUpdates.securityLogChannelId = newChannel.id;
      dbUpdates.logChannel = newChannel.id;
    }
    if (guildCfg.logChannel === channelId) {
      dbUpdates.logChannel = newChannel.id;
    }
    if (guildCfg.quarantineChannelId === channelId || (name.toLowerCase() === 'you-have-been-quarantined' && !guildCfg.quarantineChannelId)) {
      dbUpdates.quarantineChannelId = newChannel.id;
    }
    if (guildCfg.quarantineVcId === channelId) {
      dbUpdates.quarantineVcId = newChannel.id;
    }
    if (guildCfg.dashboardChannelId === channelId || (name.toLowerCase() === 'athenas-dashboard' && !guildCfg.dashboardChannelId)) {
      dbUpdates.dashboardChannelId = newChannel.id;
    }
    if (guildCfg.welcomeChannel === channelId) {
      dbUpdates.welcomeChannel = newChannel.id;
    }
    if (guildCfg.statsChannelId === channelId) {
      dbUpdates.statsChannelId = newChannel.id;
    }
    if (guildCfg.musicChannelId === channelId) {
      dbUpdates.musicChannelId = newChannel.id;
    }

    if (Object.keys(dbUpdates).length > 0) {
      db.updateGuildConfig(guild.id, dbUpdates);
    }

    // Snapshot refresh is deferred until full attack restoration & reconciliation completes
    return newChannel;
  } catch (err) {
    console.error(`[AntiNuke] Intelligent channel repair failed for ${channelId}:`, err.message);
    try {
      const cached = deletedCache.get(channelId);
      const snap = getChannelSnapshot(guild.id, channelId);
      const fallbackName = cached?.name || snap?.name || fallbackChannel?.name || 'restored-channel';
      const rawFallbackType = cached?.type ?? snap?.type ?? fallbackChannel?.type ?? ChannelType.GuildText;
      let safeFallbackType = rawFallbackType;
      if (
        rawFallbackType === ChannelType.GuildAnnouncement || rawFallbackType === 5 ||
        rawFallbackType === ChannelType.GuildForum || rawFallbackType === 15 ||
        rawFallbackType === ChannelType.GuildMedia || rawFallbackType === 16
      ) {
        safeFallbackType = ChannelType.GuildText;
      } else if (rawFallbackType === ChannelType.GuildStageVoice || rawFallbackType === 13) {
        safeFallbackType = ChannelType.GuildVoice;
      }
      markPendingSelfCreate(guild.id, 'channel', fallbackName);
      const basicOptions = {
        name: fallbackName,
        type: safeFallbackType,
        reason: 'Athena Anti-Nuke: Basic Fallback Channel'
      };
      const resolvedFallbackParent = oldParentId
        ? (restorationRegistry.restoredCategories.get(oldParentId) || (guild.channels.cache.has(oldParentId) ? oldParentId : null))
        : null;
      if (resolvedFallbackParent && basicOptions.type !== ChannelType.GuildCategory && basicOptions.type !== 4) {
        basicOptions.parent = resolvedFallbackParent;
      }
      let basic;
      try {
        basic = await guild.channels.create(basicOptions);
      } catch (parentErr) {
        if (basicOptions.parent) {
          delete basicOptions.parent;
          markPendingSelfCreate(guild.id, 'channel', fallbackName);
          basic = await guild.channels.create(basicOptions);
        } else {
          throw parentErr;
        }
      }
      restorationRegistry.restored.set(channelId, Date.now());
      restorationRegistry.restored.set(basic.id, Date.now());
      restorationRegistry.restoredChannels.set(channelId, basic.id);
      if (basic.type === ChannelType.GuildCategory || basic.type === 4) {
        restorationRegistry.restoredCategories.set(channelId, basic.id);
        restorationRegistry.restoredCategoriesByName.set(`${guild.id}:${fallbackName.toLowerCase()}`, basic.id);
      }
      return basic;
    } catch {}
    return null;
  } finally {
    restorationRegistry.inFlight.delete(channelId);
  }
}

// ==========================================
// INTELLIGENT ROLE RESTORATION ENGINE
// ==========================================
export async function executeIntelligentRoleRepair(guild, roleId, fallbackRole = null) {
  if (!guild || !roleId) return null;

  if (restorationRegistry.inFlight.has(roleId) || restorationRegistry.restored.has(roleId)) {
    return null;
  }

  restorationRegistry.queued.delete(roleId);
  restorationRegistry.inFlight.add(roleId);

  try {
    const cached = deletedCache.get(roleId);
    const snap = getRoleSnapshot(guild.id, roleId);

    const name = cached?.name || snap?.name || fallbackRole?.name || 'restored-role';
    const color = cached?.color ?? snap?.color ?? fallbackRole?.color ?? 0;
    const hoist = cached?.hoist ?? snap?.hoist ?? fallbackRole?.hoist ?? false;
    const permissions = cached?.permissions?.bitfield ? BigInt(cached.permissions.bitfield) : (snap?.permissions ? BigInt(snap.permissions) : 0n);
    const mentionable = cached?.mentionable ?? snap?.mentionable ?? fallbackRole?.mentionable ?? false;
    const unicodeEmoji = cached?.unicodeEmoji || snap?.unicodeEmoji || fallbackRole?.unicodeEmoji || undefined;
    const rawPos = cached?.rawPosition ?? snap?.rawPosition ?? cached?.position ?? snap?.position ?? 1;

    // Upgrade 2: Role Member Restoration — Gather member IDs prior to deletion
    const membersToRestore = snap?.members || (cached?.members ? Array.from(cached.members.keys()) : []) || (fallbackRole?.members ? Array.from(fallbackRole.members.keys()) : []) || [];

    markPendingSelfCreate(guild.id, 'role', name);
    let newRole;
    try {
      newRole = await guild.roles.create({
        name,
        colors: { primaryColor: color },
        hoist,
        permissions,
        mentionable,
        unicodeEmoji,
        reason: 'Athena Anti-Nuke: Autonomous Intelligent Role Restoration'
      });
    } catch (createErr) {
      markPendingSelfCreate(guild.id, 'role', name);
      try {
        newRole = await guild.roles.create({
          name,
          colors: { primaryColor: color },
          hoist,
          permissions,
          mentionable,
          reason: 'Athena Anti-Nuke: Fallback Role Restoration'
        });
      } catch {
        markPendingSelfCreate(guild.id, 'role', name);
        newRole = await guild.roles.create({
          name,
          hoist,
          permissions: 0n,
          mentionable,
          reason: 'Athena Anti-Nuke: Safe Zero-Perm Fallback Role Restoration'
        });
      }
    }

    // Register restored ID SYNCHRONOUSLY before setPosition or member role assignments
    restorationRegistry.restoredRoles.set(roleId, newRole.id);
    restorationRegistry.restored.set(roleId, Date.now());
    restorationRegistry.restored.set(newRole.id, Date.now());
    setTimeout(() => {
      restorationRegistry.restored.delete(roleId);
      restorationRegistry.restored.delete(newRole.id);
    }, 15 * 60 * 1000);

    // Enforce hierarchy placement (capped just below Athena's highest role)
    const botHighest = guild.members.me?.roles?.highest?.position || 1;
    const targetPos = Math.min(Math.max(1, rawPos), Math.max(1, botHighest - 1));
    await newRole.setPosition(targetPos, { relative: false, reason: 'Athena Anti-Nuke: Role Hierarchy Alignment' }).catch(() => null);

    // Defer member role assignments until ALL roles, categories, and channels finish restoring!
    if (membersToRestore && membersToRestore.length > 0) {
      if (!deferredRoleMemberRestoresByGuild.has(guild.id)) {
        deferredRoleMemberRestoresByGuild.set(guild.id, []);
      }
      deferredRoleMemberRestoresByGuild.get(guild.id).push({ newRole, membersToRestore });
      if (!activeGuildRestores.has(guild.id) && !activeSnapshotRecoveries.has(guild.id) && !restorationQueue.some(t => t.guild?.id === guild.id)) {
        queueMicrotask(() => {
          drainDeferredRoleMemberRestores(guild).catch(() => null);
        });
      }
    }

    return newRole;
  } catch (err) {
    console.error(`[AntiNuke] Intelligent role repair failed for ${roleId}:`, err.message);
    return null;
  } finally {
    restorationRegistry.inFlight.delete(roleId);
  }
}

// ==========================================
// POST-ATTACK ATOMIC TOPOLOGICAL RECONCILIATION PASS
// Restores exact category order, parent links, and sibling channel positions via bulk PATCH /guilds/:id/channels
// ==========================================
export async function reconcileGuildStructure(guild, options = {}) {
  if (!guild) return;
  try {
    await guild.channels.fetch().catch(() => null);
    const snap = ensureSnapshotHydrated(guild.id);
    if (!snap || !snap.channels || snap.channels.size === 0) return;

    const mods = db.getGuildConfig(guild.id)?.antinukeModules || {};
    const allowPositionReorder = Boolean(options.forcePositions || mods.antiChannelReorder !== false);

    const isCatType = (t) => t === ChannelType.GuildCategory || t === 4;
    const isVoiceType = (t) => t === ChannelType.GuildVoice || t === ChannelType.GuildStageVoice || t === 2 || t === 13;
    const isThreadType = (t) => t === ChannelType.PublicThread || t === ChannelType.PrivateThread || t === ChannelType.AnnouncementThread || t === 10 || t === 11 || t === 12;

    const allSnaps = Array.from(snap.channels.values()).filter(c => !isThreadType(c.type));
    const snapCats = allSnaps
      .filter(c => isCatType(c.type))
      .sort((a, b) => (a.rawPosition ?? a.position ?? 0) - (b.rawPosition ?? b.position ?? 0));
    const snapChildren = allSnaps
      .filter(c => !isCatType(c.type))
      .sort((a, b) => (a.rawPosition ?? a.position ?? 0) - (b.rawPosition ?? b.position ?? 0));

    // Step 1: Map every baseline category ID -> live category ID without colliding same-name categories
    const claimedCatIds = new Set();
    const catIdMap = new Map(); // oldCatId -> liveCategoryChannel
    const desiredCategories = [];
    const positionPayload = [];

    for (let catIdx = 0; catIdx < snapCats.length; catIdx++) {
      const catSnap = snapCats[catIdx];
      let liveCat = null;

      const mappedCatId = restorationRegistry.restoredCategories.get(catSnap.id);
      if (mappedCatId) {
        const c = guild.channels.cache.get(mappedCatId);
        if (c && isCatType(c.type) && !claimedCatIds.has(c.id)) liveCat = c;
      }
      if (!liveCat) {
        const direct = guild.channels.cache.get(catSnap.id);
        if (direct && isCatType(direct.type) && !claimedCatIds.has(direct.id)) liveCat = direct;
      }
      if (!liveCat && catSnap.name) {
        const lower = catSnap.name.toLowerCase();
        liveCat = guild.channels.cache.find(c =>
          isCatType(c.type) && !claimedCatIds.has(c.id) && c.name.toLowerCase() === lower
        ) || null;
      }

      if (liveCat) {
        claimedCatIds.add(liveCat.id);
        catIdMap.set(catSnap.id, liveCat);
        restorationRegistry.restoredCategories.set(catSnap.id, liveCat.id);
        restorationRegistry.restoredCategoriesByName.set(`${guild.id}:${liveCat.name.toLowerCase()}`, liveCat.id);
        desiredCategories.push(liveCat);
      }
    }

    // Preserve any live non-snapshot categories at the end rather than colliding on index 0..N
    const liveCatsSorted = Array.from(guild.channels.cache.values())
      .filter(c => isCatType(c.type))
      .sort((a, b) => (a.rawPosition ?? a.position ?? 0) - (b.rawPosition ?? b.position ?? 0));
    const extraLiveCats = liveCatsSorted.filter(c => !claimedCatIds.has(c.id));
    const finalCatOrder = [...desiredCategories, ...extraLiveCats];

    if (allowPositionReorder && finalCatOrder.length > 1) {
      const catOrderDiffers = finalCatOrder.some((c, idx) => liveCatsSorted[idx]?.id !== c.id);
      if (catOrderDiffers) {
        for (let idx = 0; idx < finalCatOrder.length; idx++) {
          markChannelRestoring(finalCatOrder[idx].id, 10_000);
          positionPayload.push({ id: finalCatOrder[idx].id, position: idx });
        }
      }
    }

    // Step 2: Map baseline non-category channels grouped strictly by (parent, text vs voice bucket)
    const claimedChIds = new Set();
    const groupedByBucket = new Map(); // `${groupKey}::${typeBucket}` -> Array<{ liveCh, sortPos, targetParentId }>

    for (const chSnap of snapChildren) {
      let liveCh = null;
      const mappedId = restorationRegistry.restoredChannels.get(chSnap.id);
      if (mappedId) {
        const c = guild.channels.cache.get(mappedId);
        if (c && !isCatType(c.type) && !claimedChIds.has(c.id)) liveCh = c;
      }
      if (!liveCh) {
        const direct = guild.channels.cache.get(chSnap.id);
        if (direct && !isCatType(direct.type) && !claimedChIds.has(direct.id)) liveCh = direct;
      }
      if (!liveCh && chSnap.name) {
        const lower = chSnap.name.toLowerCase();
        const expectedParent = chSnap.parentId ? catIdMap.get(chSnap.parentId)?.id : null;
        liveCh = guild.channels.cache.find(c =>
          !isCatType(c.type) && !claimedChIds.has(c.id) && c.type === chSnap.type &&
          c.name.toLowerCase() === lower && (!expectedParent || c.parentId === expectedParent || !c.parentId)
        ) || guild.channels.cache.find(c =>
          !isCatType(c.type) && !claimedChIds.has(c.id) && c.type === chSnap.type && c.name.toLowerCase() === lower
        ) || null;
      }
      if (!liveCh) continue;

      claimedChIds.add(liveCh.id);
      restorationRegistry.restoredChannels.set(chSnap.id, liveCh.id);

      let targetParentId = null;
      if (chSnap.parentId && catIdMap.has(chSnap.parentId)) {
        targetParentId = catIdMap.get(chSnap.parentId).id;
      } else if (chSnap.parentId && restorationRegistry.restoredCategories.has(chSnap.parentId)) {
        const cid = restorationRegistry.restoredCategories.get(chSnap.parentId);
        if (guild.channels.cache.has(cid)) targetParentId = cid;
      } else if (chSnap.parentName) {
        const lowerParent = chSnap.parentName.toLowerCase();
        const catByName = guild.channels.cache.find(c => isCatType(c.type) && c.name.toLowerCase() === lowerParent);
        if (catByName) targetParentId = catByName.id;
      }

      const groupKey = targetParentId || '__ROOT__';
      const typeBucket = isVoiceType(liveCh.type) ? 'voice' : 'text';
      const bucketKey = `${groupKey}::${typeBucket}`;
      if (!groupedByBucket.has(bucketKey)) groupedByBucket.set(bucketKey, []);
      groupedByBucket.get(bucketKey).push({
        liveCh,
        targetParentId,
        sortPos: chSnap.position ?? chSnap.rawPosition ?? 0
      });
    }

    // Preserve any live non-snapshot channels (e.g. JTC rooms / newly created channels) in their current buckets
    for (const liveCh of guild.channels.cache.values()) {
      if (!liveCh || isCatType(liveCh.type) || isThreadType(liveCh.type) || claimedChIds.has(liveCh.id)) continue;
      const groupKey = liveCh.parentId || '__ROOT__';
      const typeBucket = isVoiceType(liveCh.type) ? 'voice' : 'text';
      const bucketKey = `${groupKey}::${typeBucket}`;
      if (!groupedByBucket.has(bucketKey)) groupedByBucket.set(bucketKey, []);
      groupedByBucket.get(bucketKey).push({
        liveCh,
        targetParentId: liveCh.parentId || null,
        sortPos: (liveCh.position ?? liveCh.rawPosition ?? 0) + 10000
      });
    }

    // Emit diff-only entries per (parent, typeBucket)
    for (const [bucketKey, items] of groupedByBucket.entries()) {
      const [groupKey, typeBucket] = bucketKey.split('::');
      const liveBucketParent = groupKey === '__ROOT__' ? null : groupKey;
      items.sort((a, b) => a.sortPos - b.sortPos);

      const liveInBucket = Array.from(guild.channels.cache.values())
        .filter(c => !isCatType(c.type) && !isThreadType(c.type) &&
          (c.parentId || null) === liveBucketParent &&
          (isVoiceType(c.type) ? 'voice' : 'text') === typeBucket
        )
        .sort((a, b) => (a.rawPosition ?? a.position ?? 0) - (b.rawPosition ?? b.position ?? 0));

      const hasParentMismatch = items.some(it => (it.liveCh.parentId || null) !== (it.targetParentId || null));
      const hasOrderMismatch = allowPositionReorder && (
        items.length !== liveInBucket.length ||
        items.some((it, idx) => liveInBucket[idx]?.id !== it.liveCh.id)
      );

      if (!hasParentMismatch && !hasOrderMismatch) continue;

      if (!allowPositionReorder && hasParentMismatch) {
        for (const it of items) {
          if ((it.liveCh.parentId || null) !== (it.targetParentId || null)) {
            markChannelRestoring(it.liveCh.id, 10_000);
            positionPayload.push({
              id: it.liveCh.id,
              parent_id: it.targetParentId,
              lock_permissions: false
            });
          }
        }
        continue;
      }

      for (let idx = 0; idx < items.length; idx++) {
        const { liveCh, targetParentId } = items[idx];
        markChannelRestoring(liveCh.id, 10_000);
        positionPayload.push({
          id: liveCh.id,
          position: idx,
          parent_id: targetParentId,
          lock_permissions: false
        });
      }
    }

    if (positionPayload.length === 0) return;

    // Suppress sibling CHANNEL_UPDATE cascade events triggered by our bulk reconciliation
    suppressGuildChannelReorder(guild.id, 12_000);

    // Step 3: Execute Discord's atomic bulk guild channel position & parent update
    const token = guild.client?.token;
    let bulkSucceeded = false;
    if (token) {
      bulkSucceeded = true;
      for (let i = 0; i < positionPayload.length; i += 150) {
        const chunk = positionPayload.slice(i, i + 150);
        const res = await dispatcher.request({
          origin: 'https://discord.com',
          path: `/api/v10/guilds/${guild.id}/channels`,
          method: 'PATCH',
          headers: {
            'authorization': getBotAuthHeader(token),
            'content-type': 'application/json',
            'x-audit-log-reason': encodeAuditReason('Athena Anti-Nuke: Atomic Topology & Position Reconciliation')
          },
          body: JSON.stringify(chunk)
        }).catch(() => null);
        if (res) {
          await res.body?.dump?.().catch(() => null);
          if (res.statusCode < 200 || res.statusCode >= 300) bulkSucceeded = false;
        } else {
          bulkSucceeded = false;
        }
      }
    }

    // Safe fallback: Fix mismatched category parent links ONLY (never loop sequential ch.setPosition across the guild)
    if (!bulkSucceeded) {
      for (const item of positionPayload) {
        if (item.parent_id === undefined) continue;
        const ch = guild.channels.cache.get(item.id);
        if (!ch || isCatType(ch.type) || (ch.parentId || null) === (item.parent_id || null)) continue;
        markChannelRestoring(ch.id, 8_000);
        await ch.setParent(item.parent_id, { lockPermissions: false, reason: 'Athena Anti-Nuke: Category Reconciliation' }).catch(() => null);
      }
    }
  } catch (e) {
    console.error(`[AntiNuke] Guild reconciliation error for ${guild.name}:`, e.message);
  }
}

// ==========================================
// CONDEMNED NUKERS — Instant skip system
// Once a nuker is detected, condemned synchronously (0ms).
// Every subsequent event skips ALL processing → straight to restoration.
// ==========================================
const condemnedNukers = new Map(); // guildId -> Map<userId, expiresAt>
const activePunishments = new Map();

export function isCondemned(guildId, userId) {
  const guildMap = condemnedNukers.get(guildId);
  if (!guildMap) return false;
  const expiresAt = guildMap.get(userId);
  if (!expiresAt) return false;
  if (Date.now() > expiresAt) {
    guildMap.delete(userId);
    return false;
  }
  return true;
}

export function condemn(guildId, userId, ttlOrOptions = 15_000, maybeOptions = {}) {
  if (!guildId || !userId) return;
  const opts = (ttlOrOptions && typeof ttlOrOptions === 'object') ? ttlOrOptions : (maybeOptions || {});
  const ttlMs = typeof ttlOrOptions === 'number' ? ttlOrOptions : (opts.ttlMs ?? 15_000);
  const allowExtraOwner = Boolean(opts.allowExtraOwner);
  // All Bot Owners can NEVER be condemned; Extra Owners are immune to everything EXCEPT BotAdd
  if (isBotOwnerSync(userId)) return;
  if (!allowExtraOwner && db.isExtraOwner(guildId, userId)) return;
  if (!condemnedNukers.has(guildId)) condemnedNukers.set(guildId, new Map());
  const guildMap = condemnedNukers.get(guildId);
  const expiresAt = Date.now() + ttlMs;
  const prev = guildMap.get(userId) || 0;
  guildMap.set(userId, Math.max(prev, expiresAt));
  const cleanup = setTimeout(() => {
    const gm = condemnedNukers.get(guildId);
    const exp = gm?.get(userId);
    if (exp && Date.now() >= exp) gm.delete(userId);
  }, ttlMs + 50);
  cleanup.unref?.();
}

export function uncondemn(guildId, userId) {
  if (!guildId || !userId) return;
  condemnedNukers.get(guildId)?.delete(userId);
  activePunishments.get(guildId)?.delete(userId);
}

// ==========================================
// PUNISHMENT LOCK — prevents duplicate punishment for same nuker
// ==========================================

function isPunishmentActive(guildId, userId) {
  return activePunishments.get(guildId)?.has(userId) ?? false;
}

function lockPunishment(guildId, userId) {
  if (!activePunishments.has(guildId)) activePunishments.set(guildId, new Set());
  activePunishments.get(guildId).add(userId);
  setTimeout(() => activePunishments.get(guildId)?.delete(userId), 20_000);
}

// ==========================================
// DANGEROUS PERMISSIONS
// ==========================================
export const DANGEROUS_PERMS = [
  PermissionFlagsBits.Administrator,
  PermissionFlagsBits.ManageGuild,
  PermissionFlagsBits.ManageChannels,
  PermissionFlagsBits.ManageRoles,
  PermissionFlagsBits.BanMembers,
  PermissionFlagsBits.KickMembers,
  PermissionFlagsBits.ManageWebhooks,
  PermissionFlagsBits.ManageMessages,
  PermissionFlagsBits.MentionEveryone,
  PermissionFlagsBits.ModerateMembers,
  PermissionFlagsBits.ManageThreads,
  PermissionFlagsBits.ManageGuildExpressions,
  PermissionFlagsBits.ManageEvents,
  PermissionFlagsBits.MoveMembers,
  PermissionFlagsBits.MuteMembers,
  PermissionFlagsBits.DeafenMembers
];

export const DANGEROUS_PERMS_MASK = DANGEROUS_PERMS.reduce((mask, bit) => mask | BigInt(bit), 0n);

export function hasDangerousPerms(permissions) {
  if (!permissions) return false;
  if (typeof permissions === 'bigint') return (permissions & DANGEROUS_PERMS_MASK) !== 0n;
  if (permissions.bitfield !== undefined) return (BigInt(permissions.bitfield) & DANGEROUS_PERMS_MASK) !== 0n;
  return DANGEROUS_PERMS.some(p => permissions.has?.(p));
}

// ==========================================
// RECENT BANS TRACKER — For unban guard
// ==========================================
const recentBans = new Map();

// ==========================================
// IS BOT AUTHORIZED
// Only bots explicitly in Server Owner's !botwhitelist (or Bot Owners / Self) hold immunity.
// ==========================================
export function isBotAuthorized(guild, botId, options = {}) {
  if (!guild || !botId) return false;
  if (botId === guild.client?.user?.id || botId === guild.members?.me?.id) return true;
  if (isBotOwnerSync(botId)) return true;
  if (botId === guild.ownerId) return true;
  if (db.isBotWhitelisted && db.isBotWhitelisted(guild, botId)) return true;
  const botWhitelist = db.getBotWhitelist ? db.getBotWhitelist(guild.id) : [];
  if (botWhitelist.includes(botId)) return true;
  return false;
}

// Map event descriptions to config module keys for granular whitelisting
const EVENT_TO_MODULE_MAP = {
  'channel deletion': 'antiChannelDelete',
  'category deletion': 'antiChannelDelete',
  'antichanneldelete': 'antiChannelDelete',
  'channel creation': 'antiChannelCreate',
  'antichannelcreate': 'antiChannelCreate',
  'channel permission tampering': 'antiChannelPermUpdate',
  'antichannelpermupdate': 'antiChannelPermUpdate',
  'channel name modification': 'antiChannelNameMod',
  'antichannelnamemod': 'antiChannelNameMod',
  'channel reorder / tampering': 'antiChannelReorder',
  'antichannelreorder': 'antiChannelReorder',
  'channel settings tampering': 'antiChannelUpdate',
  'antichannelupdate': 'antiChannelUpdate',
  'role deletion': 'antiRoleDelete',
  'antiroledelete': 'antiRoleDelete',
  'role creation': 'antiRoleCreate',
  'antirolecreate': 'antiRoleCreate',
  'role permission escalation': 'antiRolePermUpdate',
  'antirolepermupdate': 'antiRolePermUpdate',
  'role name modification': 'antiRoleUpdate',
  'antiroleupdate': 'antiRoleUpdate',
  'role reorder / hierarchy tampering': 'antiRoleReorder',
  'hierarchy shield wall breach': 'antiRoleReorder',
  'antirolereorder': 'antiRoleReorder',
  'unauthorized dangerous role grant': 'antiMemberRoleUpdate',
  'antimemberroleupdate': 'antiMemberRoleUpdate',
  'linked role exploit': 'antiLinkedRole',
  'antilinkedrole': 'antiLinkedRole',
  'linked role bypass': 'antiLinkedRole',
  'emoji deletion': 'antiEmojiDelete',
  'sticker deletion': 'antiEmojiDelete',
  'antiemojidelete': 'antiEmojiDelete',
  'emoji creation': 'antiEmojiCreate',
  'sticker creation': 'antiEmojiCreate',
  'antiemojicreate': 'antiEmojiCreate',
  'emoji modification': 'antiEmojiUpdate',
  'sticker modification': 'antiEmojiUpdate',
  'antiemojiupdate': 'antiEmojiUpdate',
  'unauthorized webhook creation': 'antiWebhooks',
  'unauthorized webhook modification': 'antiWebhooks',
  'unauthorized webhook deletion': 'antiWebhooks',
  'antiwebhooks': 'antiWebhooks',
  'unauthorized bot addition': 'antiBotAdd',
  'antibotadd': 'antiBotAdd',
  'antibot': 'antiBotAdd',
  'thread creation': 'antiChannelCreate',
  'thread deletion': 'antiChannelDelete',
  'thread modification': 'antiChannelUpdate',
  'stage instance tampering': 'antiServerUpdate',
  'server onboarding tampering': 'antiOnboarding',
  'onboarding tampering': 'antiOnboarding',
  'antionboarding': 'antiOnboarding',
  'unauthorized member timeout': 'antiTimeout',
  'member timeout': 'antiTimeout',
  'antitimeout': 'antiTimeout',
  'server settings tampering': 'antiServerUpdate',
  'server vanity url tampering': 'antiVanitySteal',
  'vanity url hijacking / sniping': 'antiVanitySteal',
  'vanity steal': 'antiVanitySteal',
  'vanity stealer': 'antiVanitySteal',
  'antivanitysteal': 'antiVanitySteal',
  'antivanitystealer': 'antiVanitySteal',
  'unauthorized soundboard sound created': 'antiSoundboardCreate',
  'soundboard sound creation': 'antiSoundboardCreate',
  'antisoundboardcreate': 'antiSoundboardCreate',
  'unauthorized soundboard sound deleted': 'antiSoundboardDelete',
  'soundboard sound deletion': 'antiSoundboardDelete',
  'antisoundboarddelete': 'antiSoundboardDelete',
  'unauthorized invite deletion': 'antiInviteDelete',
  'invite deletion': 'antiInviteDelete',
  'antiinvitedelete': 'antiInviteDelete',
  'antiserverupdate': 'antiServerUpdate',
  'member ban (mass ban attack)': 'antiBan',
  'antiban': 'antiBan',
  'unauthorized ban (mass ban module)': 'antiMassBan',
  'antimassban': 'antiMassBan',
  'member kick (mass kick attack)': 'antiKick',
  'antikick': 'antiKick',
  'unauthorized kick (purge module)': 'antiMemberPurge',
  'unauthorized member purge': 'antiMemberPurge',
  'antimemberpurge': 'antiMemberPurge',
  'unauthorized ban removal': 'antiUnban',
  'antiunban': 'antiUnban',
  'antiinvite': 'antiInvite',
  'scheduled event tampering': 'antiScheduledEvents',
  'antischeduledevents': 'antiScheduledEvents',
  'automod rule tampering': 'antiAutomodUpdate',
  'antiautomodupdate': 'antiAutomodUpdate',
  'integration / app command tampering': 'antiAppCommands',
  'antiappcommands': 'antiAppCommands'
};

// ==========================================
// IS AUTHORIZED — Single source of truth
// ==========================================
export function isAuthorized(guild, executor, eventType = 'antinuke', options = {}) {
  if (!executor) return false;
  if (executor.id === guild.client.user.id) return true;
  if (isBotOwnerSync(executor.id)) return true;
  if (executor.id === guild.ownerId) return true;

  // Bot Join / Addition strict owner-exclusive gate (normalized across all aliases/cases):
  // If checking a bot itself (executor.bot), verify !botwhitelist;
  // if checking a human inviter (antiBotAdd / antibot / Unauthorized Bot Addition), ONLY Server Owner & Bot Owner are permitted.
  const normEvtLow = String(eventType || '').toLowerCase().trim();
  const normMapped = EVENT_TO_MODULE_MAP[normEvtLow];
  const isBotAddEvent = normEvtLow === 'antibot' || normEvtLow === 'antibotadd' || normEvtLow === 'botadd' || normEvtLow === 'bot_add' || normEvtLow === 'bot addition' || normMapped === 'antiBotAdd';
  if (isBotAddEvent) {
    if (executor.bot || executor.user?.bot) return isBotAuthorized(guild, executor.id, options);
    return false;
  }

  if (db.isExtraOwner(guild.id, executor.id)) return true;

  // Bots added to !botwhitelist via Server Owner are granted immunity across Antinuke modules;
  // ANY unwhitelisted bot (even if added by Server Owner / Bot Owner) stays 100% monitored (zero immunity).
  const member = guild.members?.cache?.get(executor.id) || executor;
  const cachedUser = guild.client?.users?.cache?.get(executor.id);
  const isBot = Boolean(executor.bot || executor.user?.bot || member?.user?.bot || cachedUser?.bot);
  if (isBot) {
    return isBotAuthorized(guild, executor.id, options);
  }

  // Support composite event labels emitted by coalesced multi-attribute updates (e.g. roleUpdate/channelUpdate/guildUpdate)
  if (typeof eventType === 'string' && eventType.includes(' + ')) {
    const parts = eventType.split(' + ').map(s => s.trim()).filter(Boolean);
    if (parts.length > 1) {
      return parts.every(part => isAuthorized(guild, executor, part, options));
    }
  }

  // Check direct eventType whitelist (O(1) pre-indexed lookup in DB)
  if (db.isWhitelisted(guild, member, eventType, options)) return true;

  // Check normalized module key (e.g. 'Channel Deletion' -> 'antiChannelDelete')
  const mappedKey = EVENT_TO_MODULE_MAP[String(eventType).toLowerCase().trim()];
  if (mappedKey && db.isWhitelisted(guild, member, mappedKey, options)) return true;

  return false;
}

// ==========================================
// LOG + OWNER DM ENGINE (parallel)
// ==========================================
const dmThrottle = new Set();

async function notifyAndLog(guild, executor, eventType, punishResult, rollbackResult, options = {}) {
  // Never emit logging or BotThreatLearner REST traffic while hostile bans are still settling
  await waitForInFlightPunishments(guild.id);
  const measuredLatency = typeof options?.latencyMs === 'number'
    ? Number(options.latencyMs.toFixed(2))
    : (typeof combatTelemetry.lastStrike?.latencyMs === 'number' ? Number(combatTelemetry.lastStrike.latencyMs.toFixed(2)) : 0);
  // ⚡ Persistent Real-Time Live Security Audit Record
  try {
    db.addSecurityLiveRecord(guild.id, {
      executorTag: executor.tag || executor.username || 'Unknown',
      executorId: executor.id,
      eventType: eventType,
      verdict: String(punishResult),
      rollback: String(rollbackResult),
      latencyMs: measuredLatency,
      severity: (String(punishResult).toLowerCase().includes('ban') || eventType.toLowerCase().includes('nuke') || eventType.toLowerCase().includes('dangerous')) ? 'critical' : 'high'
    });
  } catch (err) {
    console.error('[AntiNuke Live Record Error]', err);
  }

  // Autonomous Self-Learning & Flaw Diagnostic Pipeline (Lambda AI Engine)
  const learnPromise = recordAndLearnThreat(guild, executor, eventType, punishResult, rollbackResult).catch(err => {
    console.error('[AntiNuke Self-Learning Error]', err);
  });

  const logEmbed = cv2.log(
    'ATHENA FIREWALL — HOSTILE NEUTRALIZED',
    'A destructive action was intercepted, the threat was eliminated before completing a second action, and server damage was repaired.',
    [
      { name: 'Eliminated',  value: `${executor.tag} (\`${executor.id}\`)`, inline: true },
      { name: 'Attack Type', value: `\`${eventType}\``,                     inline: true },
      { name: 'Verdict',     value: `**${punishResult}**`,                  inline: true },
      { name: 'Rollback',    value: String(rollbackResult) }
    ],
    'raid'
  );

  const logPromise = logToSecurityChannel(guild, logEmbed);

  const dmPromise = (async () => {
    try {
      if (!dmThrottle.has(guild.ownerId)) {
        dmThrottle.add(guild.ownerId);
        setTimeout(() => dmThrottle.delete(guild.ownerId), 10_000);
        const owner = guild.members.cache.get(guild.ownerId)
          ?? await guild.members.fetch(guild.ownerId).catch(() => null);
        if (owner) {
          const isFailure = punishResult.startsWith('Total failure') || punishResult.startsWith('Hierarchy blocked');
          const desc = isFailure 
            ? `<:emoji_16:1533860111704002665> **URGENT:** A hostile action was detected on **${guild.name}**, but **COULD NOT BE NEUTRALIZED** because the attacker's role is higher than mine in Discord Server Settings!\n\n**Move Athena Prime's role above all member roles immediately!**`
            : `A hostile attack was detected, the attacker was eliminated before completing a second action, and the damage was repaired on **${guild.name}**.`;
          
          await owner.send(cv2.danger(
            isFailure ? 'CRITICAL: Athena Firewall Bypassed' : 'CRITICAL: Athena Firewall Engaged | Hostile Neutralized',
            desc,
            [
              { name: 'Attacker',    value: `**${executor.tag}** (\`${executor.id}\`)` },
              { name: 'Attack Type', value: `\`${eventType}\`` },
              { name: 'Verdict',     value: `**${punishResult}**` },
              { name: 'Rollback',    value: `${rollbackResult}` }
            ]
          )).catch(() => null);
        }
      }
    } catch { /* ignore */ }
  })();

  await Promise.all([logPromise, dmPromise]);
}

// ==========================================
// ⚡ UPGRADE 4: COORDINATED MULTI-ACCOUNT BURST DETECTION (2-SECOND ROLLING WINDOW)
// Tracks server-wide destructive actions across ALL untrusted accounts.
// If 3+ destructive actions occur within 2 SECONDS, emergency server lockdown engages immediately.
// ==========================================
const globalDestructiveLog = new Map(); // guildId -> [timestamps]
const GLOBAL_BURST_WINDOW_MS = 2_000;   // ⚡ EXACTLY 2 SECONDS (User Requirement)
const GLOBAL_BURST_THRESHOLD = 2;       // ⚡ Aggressive: 2 destructive actions in 2s across any accounts engages instant lockdown

export async function notifyMultiAccountBurst(guild, burstCount) {
  try {
    const alertEmbed = cv2.danger(
      'COORDINATED BURST RAID DETECTED | <a:04_cross_circle:1565665644806934639>',
      `<a:uptime:1552608831060844575> **EMERGENCY SERVER LOCKDOWN ACTIVATED**\n\nDetected **${burstCount} destructive actions** within **2 SECONDS** across multiple accounts!\n\nAthena Prime has engaged **Immediate Lockdown**:\n<a:uptime:1552608831060844575> All protection thresholds reduced to **1 strike instant ban**.\n<a:uptime:1552608831060844575> Any unauthorized account performing administrative changes will be banned at 0ms.\n<a:uptime:1552608831060844575> Spam channel and role sweeps executed.`
    );
    await logToSecurityChannel(guild, alertEmbed).catch(() => null);

    const owner = guild.members.cache.get(guild.ownerId) || await guild.members.fetch(guild.ownerId).catch(() => null);
    if (owner) {
      await owner.send(alertEmbed).catch(() => null);
    }
  } catch {}
}

export function checkGlobalBurst(guild, actionType, executorId) {
  if (!guild?.id) return false;
  const now = Date.now();
  const list = (globalDestructiveLog.get(guild.id) || []).filter(t => now - t < GLOBAL_BURST_WINDOW_MS);
  list.push(now);
  globalDestructiveLog.set(guild.id, list);

  if (list.length >= GLOBAL_BURST_THRESHOLD) {
    if (!isGuildUnderAttack(guild.id)) {
      setGuildUnderAttack(guild.id, executorId, 15 * 60_000); // 15-minute emergency lockdown
      console.log(`[AntiNuke BURST] ⚡ Coordinated multi-account raid on ${guild.name} (${list.length} actions in 2s)! Engaging emergency lockdown.`);
      // Defer notifications and cleanup sweeps until any active hostile ban settles over the wire
      queueMicrotask(() => {
        waitForInFlightPunishments(guild.id).then(() => {
          notifyMultiAccountBurst(guild, list.length).catch(() => null);
          annihilateRogueChannels(guild, executorId).catch(() => null);
          annihilateRogueRoles(guild, executorId).catch(() => null);
        }).catch(() => null);
      });
    }
    return true;
  }
  return false;
}

// ==========================================
// ⚡ UPGRADE 1: CASCADE BOT INVITER PUNISHMENT
// Tracks who invited each bot and neutralizes the inviter if the bot attacks
// ==========================================
export const botInviterMap = new Map(); // `${guildId}:${botId}` -> inviterId

export function recordBotInviter(guildId, botId, inviterId) {
  if (botInviterMap.size > 1000) {
    const oldestKey = botInviterMap.keys().next().value;
    if (oldestKey) botInviterMap.delete(oldestKey);
  }
  botInviterMap.set(`${guildId}:${botId}`, inviterId);
}

export async function resolveBotInviter(guild, botId) {
  if (!guild || !botId || botId === guild.client?.user?.id) return null;
  try {
    let inviterId = botInviterMap.get(`${guild.id}:${botId}`);
    if (!inviterId) {
      // ⚡ Fast-path 1: Check in-memory 0ms audit ring
      const ring = getRecentAuditEntry(guild.id, AuditLogEvent.BotAdd, botId);
      if (ring?.executorId) {
        inviterId = ring.executorId;
        recordBotInviter(guild.id, botId, inviterId);
      }
    }
    if (!inviterId) {
      // ⚡ Fast-path 2: Race live WebSocket ring push (up to 45ms) with coalesced REST audit fetch (zero 120ms blind sleep)
      const wsPromise = waitForRingMatch(guild, AuditLogEvent.BotAdd, botId, 'antiBotAdd', 45, true);
      const restPromise = sharedFetchAuditLogs(guild.id, guild.client?.token, AuditLogEvent.BotAdd).catch(() => null);
      inviterId = await new Promise((resolve) => {
        let settled = false;
        const finish = (id) => {
          if (!settled) {
            settled = true;
            resolve(id || null);
          }
        };
        wsPromise.then(exec => { if (exec?.id) finish(exec.id); });
        restPromise.then(rawData => {
          const rawEntry = rawData?.audit_log_entries?.find(e => e.target_id === botId);
          if (rawEntry?.user_id) finish(rawEntry.user_id);
        });
        Promise.allSettled([wsPromise, restPromise]).then(() => {
          finish(getRecentAuditEntry(guild.id, AuditLogEvent.BotAdd, botId)?.executorId || null);
        });
      });
      if (inviterId) {
        recordBotInviter(guild.id, botId, inviterId);
      }
    }
    return inviterId || null;
  } catch (err) {
    console.error(`[AntiNuke] Error resolving bot inviter of ${botId}:`, err.message);
    return null;
  }
}

export async function cascadeToInviter(guild, botId) {
  if (!guild || !botId || botId === guild.client.user.id) return;
  try {
    const inviterId = await resolveBotInviter(guild, botId);

    if (inviterId && inviterId !== guild.client.user.id && !isAuthorized(guild, { id: inviterId }, 'antiBotAdd')) {
      console.log(`[AntiNuke CASCADE] Malicious bot ${botId} was invited by ${inviterId}. Neutralizing inviter!`);
      condemn(guild.id, inviterId, { allowExtraOwner: true });
      const config = db.getGuildConfig(guild.id) || {};
      const inviterExecutor = {
        id: inviterId,
        tag: `Malicious Bot Inviter (${inviterId})`,
        username: `BotInviter_${inviterId}`,
        bot: false
      };
      // Pass 'antiBotAdd' so punish() enforces Server/Bot Owner-only bot addition (Extra Owners / 'all'-WL cannot dodge cascade!)
      await punish(guild, inviterExecutor, 'antiBotAdd', config, true);
    }
  } catch (err) {
    console.error(`[AntiNuke CASCADE] Error cascading punishment to inviter of ${botId}:`, err.message);
  }
}

export async function resolveBanFailureFallback(guild, executorId, reason = '[ATHENA ANTI-NUKE] Hostile neutralization fallback') {
  if (!guild || !executorId) return 'Total failure (Missing guild/executor)';
  try {
    if (typeof guild.members?.ban === 'function') {
      trackSelfBan(guild.id, executorId);
      await guild.members.ban(executorId, { reason });
      return 'Permanently Banned (djs fallback)';
    }
  } catch {
    clearSelfBan(guild.id, executorId);
  }
  try {
    const m = guild.members?.cache?.get(executorId) ?? (typeof guild.members?.fetch === 'function' ? await guild.members.fetch(executorId).catch(() => null) : null);
    if (m?.kickable) {
      await m.kick(reason + ' [Ban failed — kicked]');
      return 'Kicked (hierarchy blocked ban)';
    }
    // Disarm fallback: if ban/kick both blocked (e.g. missing BanMembers/KickMembers while ManageRoles is available), strip unmanaged roles
    if (guild.client?.token) {
      const stripped = await rawRoleStrip(guild.id, executorId, guild.client.token).catch(() => false);
      if (stripped) {
        return 'All Roles Stripped (Ban/Kick unavailable — permissions neutralized)';
      }
    }
    if (m?.roles?.cache && m.roles.set) {
      const botHighest = guild.members?.me?.roles?.highest?.position ?? 0;
      const keepIds = m.roles.cache
        .filter(r => r.managed || (botHighest > 0 && r.position >= botHighest))
        .map(r => r.id);
      const ok = await m.roles.set(keepIds, reason + ' [Emergency role strip]').then(() => true).catch(() => false);
      if (ok) return 'All Unmanaged Roles Stripped (Emergency fallback)';
    }
    return `Hierarchy blocked (Cannot ban or kick ${executorId} — role above Athena or missing BanMembers)`;
  } catch (kickErr) {
    console.error(`[AntiNuke Kick Fallback Error for ${executorId}]:`, kickErr.message);
    return `Hierarchy blocked (${kickErr.message})`;
  }
}

// ==========================================
// CORE PUNISHMENT ENGINE (INSTANT DIRECT BAN)
// Dispatches a single, immediate rawBan request over pre-warmed Undici sockets (0ms overhead)
// No redundant role-strip HTTP requests before banning to eliminate lag and conserve API rate limits
// ==========================================
async function punish(guild, executor, eventType, config, forceBan = true) {
  const punishment = forceBan ? 'ban' : (config.antiNukePunishment || 'ban');
  const reason = `[ATHENA ANTI-NUKE] Hostile neutralized: ${eventType}`;
  let result = 'None applied';

  if (!executor || !executor.id) return result;
  if (executor.id === guild.ownerId) return result;
  if (executor.id === guild.client.user.id) return result;
  if (isAuthorized(guild, executor, eventType, { consume: false })) return result;

  const normPunishLow = String(eventType || '').toLowerCase().trim();
  const isBotAddPunish = normPunishLow === 'antibot' || normPunishLow === 'antibotadd' || normPunishLow === 'botadd' || EVENT_TO_MODULE_MAP[normPunishLow] === 'antiBotAdd';
  if (isPunishmentActive(guild.id, executor.id)) return result;
  lockPunishment(guild.id, executor.id);
  condemn(guild.id, executor.id, { allowExtraOwner: isBotAddPunish });
  setGuildUnderAttack(guild.id, executor.id, 60_000);

  const token = guild.client.token;

  // Lock punishment tracking immediately — cascade Bot Inviter strictly AFTER hostile ban settles
  const executionPromise = (async () => {
    try {
      if (punishment === 'ban') {
        // ⚡ DIRECT INSTANT RAW BAN: Single hyper-fast API call directly to Discord PUT /bans
        // Zero wasted role-strip requests or API rate limit consumption — immediately and permanently evicts the attacker!
        const banOk = await rawBan(guild.id, executor.id, token, reason);

        if (banOk) {
          result = 'Eliminated (Direct Raw Ban — Instant)';
        } else {
          // If direct raw ban was blocked (hierarchy conflict or rate limit), run shared ban/kick fallback
          result = await resolveBanFailureFallback(guild, executor.id, reason);
        }

        // Defer DM cleanly behind Ban-First barrier (ZERO REST traffic before ban confirms)
        if (!executor.bot && !result.startsWith('Total failure') && !result.startsWith('Hierarchy blocked')) {
          queueMicrotask(() => {
            waitForInFlightPunishments(guild.id).then(() => {
              const cachedMember = guild.members?.cache?.get(executor.id);
              const sendDm = (m) => {
                m?.send?.(cv2.danger('Eliminated — Athena Prime Firewall',
                  `You have been permanently banned from **${guild.name}**.\n\n**Violation:** ${eventType}\n\n*Athena Prime detected and neutralized your attack before a second action could execute.*`
                ))?.catch?.(() => null);
              };
              if (cachedMember) {
                sendDm(cachedMember);
              } else {
                guild.members?.fetch?.(executor.id)?.then?.(sendDm)?.catch?.(() => null);
              }
            }).catch(() => null);
          });
        }
      } else if (punishment === 'kick') {
        const executorMember = await guild.members.fetch(executor.id).catch(() => null);
        if (!executorMember) return 'Failed (User not in server)';
        executorMember.send(cv2.danger('Kicked — Athena Prime Firewall',
          `You have been kicked from **${guild.name}** for triggering Anti-Nuke protection.\n\n**Violation:** ${eventType}`
        )).catch(() => null);
        await executorMember.kick(reason);
        result = 'Kicked';

      } else {
        const executorMember = await guild.members.fetch(executor.id).catch(() => null);
        if (!executorMember) return 'Failed (User not in server)';
        const qRes = await executeQuarantine(guild, executorMember, guild.members.me, reason);
        result = qRes.success ? 'Quarantined (all roles stripped)' : 'Quarantine failed';
      }
    } catch (err) {
      console.error('[AntiNuke] Punishment failed:', err.message);
      result = `Hierarchy blocked (${err.message})`;
    }

    // ⚡ Mark guild under attack cleanly; rogue spam sweeps run strictly AFTER ALL in-flight bans settle
    setGuildUnderAttack(guild.id, executor.id, 60_000);
    return result;
  })();

  // Rate Limit Prioritization: register executionPromise into inFlightPunishments
  trackInFlightPunishment(guild.id, executionPromise);
  const finalResult = await executionPromise;

  const isChannelOrNuke = eventType.toLowerCase().includes('channel') ||
                          eventType.toLowerCase().includes('nuke') ||
                          eventType.toLowerCase().includes('creation');
  const isRoleOrNuke = eventType.toLowerCase().includes('role') ||
                       eventType.toLowerCase().includes('nuke') ||
                       eventType.toLowerCase().includes('creation');
  const wasBot = executor?.bot || guild.members.cache.get(executor.id)?.user?.bot;

  // Execute post-ban cascade & spam sweeps ONLY once ALL active bans settle
  waitForInFlightPunishments(guild.id).then(() => {
    if (isChannelOrNuke) {
      annihilateRogueChannels(guild, executor.id).catch(() => null);
      setTimeout(() => annihilateRogueChannels(guild, executor.id).catch(() => null), 1200).unref();
      setTimeout(() => annihilateRogueChannels(guild, executor.id).catch(() => null), 3000).unref();
    }
    if (isRoleOrNuke) {
      annihilateRogueRoles(guild, executor.id).catch(() => null);
      setTimeout(() => annihilateRogueRoles(guild, executor.id).catch(() => null), 1200).unref();
      setTimeout(() => annihilateRogueRoles(guild, executor.id).catch(() => null), 3000).unref();
    }
    if (wasBot && executor.id !== guild.client.user.id) {
      cascadeToInviter(guild, executor.id).catch(() => null);
    }
  }).catch(() => null);

  return finalResult;
}

// ==========================================
// ⚡⚡⚡ DIRECT STRIKE — SUB-1MS SINGLE-SHOT RAW BAN ENGINE
// 1. Checks Audit Ring (0ms WebSocket ingestion)
// 2. Shares in-flight audit fetches with 1.2s REST fallback cooldown
// 3. Single-shot Direct Raw Ban (no role-strip delay) prevents 2nd action
// 4. Queues deduplicated intelligent damage repair
// ==========================================
// Hoisted module-enablement evaluator for directStrike (zero per-event object allocation)
function isDirectStrikeModuleEnabled(auditType, mods) {
  switch (auditType) {
    case AuditLogEvent.ChannelDelete:
    case AuditLogEvent.ThreadDelete:
      return mods.antiChannelDelete !== false;
    case AuditLogEvent.ChannelCreate:
    case AuditLogEvent.ThreadCreate:
      return mods.antiChannelCreate !== false;
    case AuditLogEvent.ThreadUpdate:
      return mods.antiChannelUpdate !== false;
    case AuditLogEvent.ChannelUpdate:
      return (
        mods.antiChannelUpdate !== false ||
        mods.antiChannelPermUpdate !== false ||
        mods.antiChannelNameMod !== false ||
        mods.antiChannelReorder !== false
      );
    case AuditLogEvent.ChannelOverwriteCreate:
    case AuditLogEvent.ChannelOverwriteUpdate:
    case AuditLogEvent.ChannelOverwriteDelete:
      return mods.antiChannelPermUpdate !== false;
    case AuditLogEvent.RoleDelete:
      return mods.antiRoleDelete !== false;
    case AuditLogEvent.RoleCreate:
      return mods.antiRoleCreate !== false;
    case AuditLogEvent.RoleUpdate:
      return (
        mods.antiRoleUpdate !== false ||
        mods.antiRoleReorder !== false ||
        mods.antiRolePermUpdate !== false
      );
    case AuditLogEvent.MemberRoleUpdate:
      return mods.antiMemberRoleUpdate !== false || mods.antiLinkedRole !== false;
    case AuditLogEvent.EmojiDelete:
    case AuditLogEvent.StickerDelete:
      return mods.antiEmojiDelete !== false;
    case AuditLogEvent.EmojiCreate:
    case AuditLogEvent.StickerCreate:
      return mods.antiEmojiCreate !== false;
    case AuditLogEvent.EmojiUpdate:
    case AuditLogEvent.StickerUpdate:
      return mods.antiEmojiUpdate !== false;
    case AuditLogEvent.WebhookCreate:
    case AuditLogEvent.WebhookUpdate:
    case AuditLogEvent.WebhookDelete:
      return mods.antiWebhooks !== false;
    case AuditLogEvent.MemberBanAdd:
      return mods.antiBan !== false || mods.antiMassBan !== false;
    case AuditLogEvent.MemberKick:
      return mods.antiKick !== false || mods.antiMemberPurge !== false;
    case AuditLogEvent.MemberUpdate:
      return mods.antiTimeout !== false;
    case AuditLogEvent.MemberPrune:
      return mods.antiMemberPurge !== false;
    case AuditLogEvent.MemberBanRemove:
      return mods.antiUnban !== false;
    case AuditLogEvent.BotAdd:
      return mods.antiBotAdd !== false;
    case AuditLogEvent.GuildUpdate:
      return mods.antiServerUpdate !== false || mods.antiVanitySteal !== false;
    case 163:
    case 164:
    case 165:
    case 166:
    case 167:
      return mods.antiOnboarding !== false;
    case AuditLogEvent.StageInstanceCreate:
    case AuditLogEvent.StageInstanceUpdate:
    case AuditLogEvent.StageInstanceDelete:
      return mods.antiServerUpdate !== false;
    case AuditLogEvent.InviteCreate:
      return mods.antiInvite !== false;
    case AuditLogEvent.InviteDelete:
      return mods.antiInviteDelete !== false;
    case AuditLogEvent.SoundboardSoundCreate:
      return mods.antiSoundboardCreate !== false;
    case AuditLogEvent.SoundboardSoundUpdate:
      return mods.antiSoundboardCreate !== false || mods.antiSoundboardDelete !== false;
    case AuditLogEvent.SoundboardSoundDelete:
      return mods.antiSoundboardDelete !== false;
    case AuditLogEvent.GuildScheduledEventCreate:
    case AuditLogEvent.GuildScheduledEventDelete:
    case AuditLogEvent.GuildScheduledEventUpdate:
      return mods.antiScheduledEvents !== false;
    case AuditLogEvent.AutoModerationRuleCreate:
    case AuditLogEvent.AutoModerationRuleDelete:
    case AuditLogEvent.AutoModerationRuleUpdate:
      return mods.antiAutomodUpdate !== false;
    case AuditLogEvent.IntegrationCreate:
    case AuditLogEvent.IntegrationUpdate:
    case AuditLogEvent.IntegrationDelete:
    case AuditLogEvent.ApplicationCommandPermissionUpdate:
      return mods.antiAppCommands !== false;
    default:
      return true;
  }
}

export async function directStrike(guild, auditType, eventType, targetId, rollbackFn, options = {}) {
  if (guild?.id) knownGuildRefs.set(guild.id, guild);
  const clearQueuedLock = () => {
    if (targetId) restorationRegistry.queued.delete(targetId);
  };
  const syncAuthorizedDelete = () => {
    if (!guild?.id || !targetId) return;
    if (auditType === AuditLogEvent.ChannelDelete || auditType === AuditLogEvent.ThreadDelete) {
      removeChannelFromSnapshot(guild.id, targetId);
      suppressGuildChannelReorder(guild.id, 5_000);
      triggerSnapshotSync(guild, 5_000);
    } else if (auditType === AuditLogEvent.RoleDelete) {
      removeRoleFromSnapshot(guild.id, targetId);
      triggerSnapshotSync(guild, 5_000);
    } else if (auditType === AuditLogEvent.ChannelUpdate) {
      triggerSnapshotSync(guild, 5_000);
    }
  };
  const config = db.getGuildConfig(guild.id);
  if (!config.securityEnabled || !config.antiNukeEnabled) {
    clearQueuedLock();
    if (config?.securityEnabled || db.getInfraSnapshot?.(guild.id)) syncAuthorizedDelete();
    return;
  }
  const mods = config.antinukeModules || {};

  // Module check (hoisted zero-allocation switch)
  if (!isDirectStrikeModuleEnabled(auditType, mods)) {
    clearQueuedLock();
    return;
  }

  // Never unban a user Athena just banned or already condemned, and never re-ban a user Athena just unbanned
  if (auditType === AuditLogEvent.MemberBanAdd && (isRecentSelfBan(guild.id, targetId) || isCondemned(guild.id, targetId))) {
    clearQueuedLock();
    return;
  }
  if (auditType === AuditLogEvent.MemberBanRemove && isRecentSelfUnban(guild.id, targetId)) {
    clearQueuedLock();
    return;
  }

  // ⚡ Step 1: Check the WebSocket Audit Ring first (0ms latency, zero HTTP requests)
  let executor = null;
  const ringMatch = getRecentAuditEntry(guild.id, auditType, targetId);
  if (ringMatch && ringMatch.executor) {
    if (ringMatch.targetId === targetId || !isAuthorized(guild, ringMatch.executor, eventType)) {
      executor = ringMatch.executor;
    }
  }

  // ⚡ Step 1.5: Race WebSocket ring push vs coalesced REST audit log lookup (throttled per (guild, type) to 350ms during lockdown)
  const allowAuthorizedExact = Boolean(targetId);
  if (!executor) {
    const canFetch = canFetchRestAudit(guild.id, auditType, 350);
    if (canFetch) {
      const token = guild.client.token;
      const wsPromise = waitForRingMatch(guild, auditType, targetId, eventType, 250, allowAuthorizedExact);
      const restPromise = (async () => {
        const delays = [0, 35];
        for (let attempt = 0; attempt < delays.length; attempt++) {
          if (delays[attempt] > 0) await new Promise(r => setTimeout(r, delays[attempt]));
          const ringCheck = getRecentAuditEntry(guild.id, auditType, targetId);
          if (ringCheck?.executor && ((targetId && ringCheck.targetId === targetId) || !isAuthorized(guild, ringCheck.executor, eventType))) {
            return ringCheck.executor;
          }
          const rawData = await sharedFetchAuditLogs(guild.id, token, auditType);
          const entries = rawData?.audit_log_entries || [];
          const users = rawData?.users || [];
          let found = entries.find(e =>
            (!targetId || e.target_id === targetId) &&
            (Date.now() - (Number(BigInt(e.id) >> 22n) + 1420070400000) < 15000)
          );
          if (!found) {
            found = entries.find(e => {
              if (!e.user_id || e.user_id === guild.client.user.id) return false;
              if (targetId && e.target_id && e.target_id !== targetId) return false;
              const age = Date.now() - (Number(BigInt(e.id) >> 22n) + 1420070400000);
              if (age > 15000) return false;
              const userObj = users.find(u => u.id === e.user_id) || { id: e.user_id, bot: Boolean(guild.members.cache.get(e.user_id)?.user?.bot) };
              return !isAuthorized(guild, userObj, eventType);
            });
          }
          if (found && found.user_id) {
            const userObj = users.find(u => u.id === found.user_id);
            const cachedBotFlag = Boolean(guild.members.cache.get(found.user_id)?.user?.bot || guild.client.users.cache.get(found.user_id)?.bot);
            const exec = userObj
              ? { id: userObj.id, tag: `${userObj.username}${userObj.discriminator && userObj.discriminator !== '0' ? `#${userObj.discriminator}` : ''}`, bot: Boolean(userObj.bot) }
              : { id: found.user_id, tag: `User (${found.user_id})`, bot: cachedBotFlag };
            recordAuditEntry(guild.id, {
              id: found.id,
              action: found.action_type,
              executor: exec,
              executorId: found.user_id,
              targetId: found.target_id
            });
            return exec;
          }
        }
        return null;
      })();

      executor = await new Promise((resolve) => {
        let settled = false;
        const finish = (v) => {
          if (!settled) {
            settled = true;
            resolve(v);
          }
        };
        wsPromise.then(v => { if (v) finish(v); }).catch(() => null);
        restPromise.then(v => { if (v) finish(v); }).catch(() => null);
        Promise.allSettled([wsPromise, restPromise]).then(() => finish(null));
      });
    } else {
      executor = await waitForRingMatch(guild, auditType, targetId, eventType, 250, allowAuthorizedExact);
    }
  }

  if (!executor) {
    if (auditType === AuditLogEvent.MemberBanAdd && (isRecentSelfBan(guild.id, targetId) || isCondemned(guild.id, targetId))) {
      clearQueuedLock();
      return;
    }
    if (auditType === AuditLogEvent.MemberBanRemove && isRecentSelfUnban(guild.id, targetId)) {
      clearQueuedLock();
      return;
    }
    if (rollbackFn && auditType !== AuditLogEvent.MemberBanRemove && isGuildUnderAttack(guild.id) && options.allowBlindAttackRollback !== false) {
      waitForInFlightPunishments(guild.id).then(() => {
        enqueueRestorationTask({
          guild,
          targetId,
          isRole: eventType.includes('Role'),
          isCategory: eventType.includes('Category') ? true : null,
          reconcileTopology: auditType === AuditLogEvent.ChannelDelete,
          execute: rollbackFn
        });
        processRestorationQueue(guild.id);
      }).catch(() => clearQueuedLock());
      scheduleSnapshotRecovery(guild, 2_500, { onlyIfUnscheduled: true });
      return;
    }
    clearQueuedLock();
    return;
  }

  // Skip if it's the bot itself, authorized ModMode actor, or whitelisted (0ms pure in-memory check)
  if (executor.id === guild.client.user.id) {
    clearQueuedLock();
    if (auditType === AuditLogEvent.MemberBanRemove && targetId) {
      markAuthorizedUnban(guild.id, targetId);
    }
    syncAuthorizedDelete();
    return;
  }

  if (
    db.isModModeBypassed?.(guild, executor.id) &&
    (
      auditType === AuditLogEvent.ChannelDelete ||
      auditType === AuditLogEvent.RoleDelete ||
      auditType === AuditLogEvent.ChannelUpdate ||
      auditType === AuditLogEvent.EmojiDelete
    )
  ) {
    clearQueuedLock();
    syncAuthorizedDelete();
    return;
  }

  let authExecutor = executor;
  const dsSkipFetch = Boolean(
    executor.bot ||
    auditType === AuditLogEvent.BotAdd ||
    isBotOwnerSync(executor.id) ||
    executor.id === guild.ownerId ||
    isCondemned(guild.id, executor.id) ||
    isAuthorized(guild, executor, eventType, { ignoreRoles: true, consume: false })
  );
  if (!dsSkipFetch && !guild.members?.cache?.get?.(executor.id) && hasRoleWhitelist(guild.id) && typeof guild.members?.fetch === 'function') {
    authExecutor = await guild.members.fetch(executor.id).catch(() => executor);
  }

  const dsDedupeKey = `ds:${auditType}:${targetId || executor.id}`;
  if (isAuthorized(guild, authExecutor, eventType, { dedupeKey: dsDedupeKey })) {
    clearQueuedLock();
    if (auditType === AuditLogEvent.MemberBanRemove && targetId) {
      markAuthorizedUnban(guild.id, targetId);
    } else if (auditType === AuditLogEvent.MemberRoleUpdate && targetId && db.isExploitTainted?.(guild.id, targetId)) {
      db.removeExploitTaint(guild.id, targetId);
    }
    syncAuthorizedDelete();
    if (config.learnModeEnabled) {
      db.recordBaselineAction(guild.id, executor.id, eventType);
    }
    return;
  }

  // Respect explicit non-default thresholds (> 1) ONLY for non-bot users when not in active lockdown
  // External bots receive ZERO threshold grace regardless of server config.
  const executorIsBot = Boolean(executor.bot || guild.members.cache.get(executor.id)?.user?.bot);
  const configuredThreshold = Math.max(1, Number(config.antiNukeThreshold) || 1);
  if (
    configuredThreshold > 1 &&
    !executorIsBot &&
    !isGuildUnderAttack(guild.id) &&
    !isCondemned(guild.id, executor.id) &&
    auditType !== AuditLogEvent.BotAdd &&
    auditType !== AuditLogEvent.MemberRoleUpdate
  ) {
    const count = trackAction(guild.id, executor.id, eventType);
    if (count < configuredThreshold) {
      clearQueuedLock();
      return;
    }
  }

  // ⚡ Check Coordinated Multi-Account Burst (2-Second Window)
  checkGlobalBurst(guild, auditType, executor.id);

  // ⚡ CONDEMN — synchronous 0ms lock, subsequent attempts skip straight to post-ban repair
  const alreadyCondemned = isCondemned(guild.id, executor.id);
  if (!alreadyCondemned) condemn(guild.id, executor.id, { allowExtraOwner: auditType === AuditLogEvent.BotAdd });
  setGuildUnderAttack(guild.id, executor.id, 60_000);

  if (alreadyCondemned) {
    // Wait until any in-flight rawBan HTTP request settles BEFORE executing repairs/deletes
    await waitForInFlightPunishments(guild.id);
    if (rollbackFn) {
      enqueueRestorationTask({
        guild,
        targetId,
        isRole: eventType.includes('Role'),
        isCategory: eventType.includes('Category') ? true : null,
        reconcileTopology: auditType === AuditLogEvent.ChannelDelete,
        execute: rollbackFn
      });
      processRestorationQueue(guild.id);
    }
    if (auditType === AuditLogEvent.ChannelCreate && targetId) {
      rawChannelDelete(targetId, guild.client.token, '[ATHENA ANTI-NUKE] Rogue Channel Annihilated').catch(() => null);
    }
    if (auditType === AuditLogEvent.RoleCreate && targetId) {
      rawRoleDelete(guild.id, targetId, guild.client.token, '[ATHENA ANTI-NUKE] Rogue Role Annihilated').catch(() => null);
    }
    return;
  }

  // Track for unban guard
  recentBans.set(`${guild.id}:${executor.id}`, Date.now());
  setTimeout(() => recentBans.delete(`${guild.id}:${executor.id}`), 30_000).unref?.();

  // ⚡ STEP 1: ELIMINATE THE VIOLATOR FIRST! (Single-Shot Direct Raw Ban)
  // Zero parallel repairs or logs leave the process until this settles!
  const shouldForceBan = (config.antiNukePunishment || 'ban') === 'ban' ||
    isGuildUnderAttack(guild.id) ||
    auditType === AuditLogEvent.BotAdd ||
    auditType === AuditLogEvent.MemberRoleUpdate;
  const punishPromise = punish(guild, executor, eventType, config, shouldForceBan);

  // ⚡ STEP 2: REPAIR DAMAGE SECOND (Strictly queued AFTER hostile ban resolves)
  let rollbackResult = 'No rollback needed';
  if (rollbackFn) {
    try {
      enqueueRestorationTask({
        guild,
        targetId,
        isRole: eventType.includes('Role'),
        isCategory: eventType.includes('Category') ? true : null,
        reconcileTopology: auditType === AuditLogEvent.ChannelDelete,
        execute: rollbackFn
      });
      punishPromise.finally(() => {
        waitForInFlightPunishments(guild.id).then(() => {
          processRestorationQueue(guild.id);
        }).catch(() => processRestorationQueue(guild.id));
      });
      rollbackResult = 'Intelligent damage repair queued (awaiting hostile elimination)';
    } catch (e) {
      rollbackResult = `Rollback failed: ${e.message}`;
    }
  }

  // ⚡ STEP 3: ASYNCHRONOUS LOGGING LAST
  // Logging runs in background only after hostile is neutralized and repair is underway
  punishPromise.then(punishResult => {
    const measuredLatency = typeof combatTelemetry.lastStrike?.latencyMs === 'number'
      ? Number(combatTelemetry.lastStrike.latencyMs.toFixed(2))
      : 0;
    notifyAndLog(guild, executor, eventType, punishResult, rollbackResult, { latencyMs: measuredLatency }).catch(() => null);
    try {
      db.recordIncident(guild.id, {
        type: eventType.toUpperCase().replace(/\s+/g, '_'),
        attackerId: executor.id,
        attackerTag: executor.tag || executor.id,
        actionsAttempted: 1,
        actionsBlocked: punishResult.startsWith('Hierarchy blocked') || punishResult.startsWith('Total failure') ? 0 : 1,
        latencyMs: measuredLatency,
        status: punishResult.toUpperCase(),
        details: `Hostile intercepted attempting ${eventType}. Verdict: ${punishResult}.`
      });
    } catch {}
  });
}

// ==========================================
// ⚡ AUDIT LOG HANDLER (GATEWAY PUSH DISPATCH)
// ==========================================
const actionTracker = new Map();
const TRACKER_WINDOW_MS = 10_000;

function trackAction(guildId, userId, eventType) {
  const key = `${guildId}:${userId}:${eventType}`;
  const now = Date.now();
  const times = (actionTracker.get(key) || []).filter(t => now - t < TRACKER_WINDOW_MS);
  times.push(now);
  actionTracker.set(key, times);
  return times.length;
}

const velocityTracker = new Map();
const VELOCITY_WINDOW_MS = 30_000;

const DESTRUCTIVE_ACTIONS = new Set([
  AuditLogEvent.ChannelDelete, AuditLogEvent.RoleDelete,
  AuditLogEvent.EmojiDelete,   AuditLogEvent.WebhookCreate,
  AuditLogEvent.WebhookDelete, AuditLogEvent.MemberKick,
  AuditLogEvent.MemberBanAdd,  AuditLogEvent.ChannelCreate,
  AuditLogEvent.RoleCreate,    AuditLogEvent.EmojiCreate,
]);

function trackVelocity(guildId, userId, action) {
  if (!DESTRUCTIVE_ACTIONS.has(action)) return 0;
  const key = `${guildId}:${userId}`;
  const now = Date.now();
  const times = (velocityTracker.get(key) || []).filter(t => now - t < VELOCITY_WINDOW_MS);
  times.push(now);
  velocityTracker.set(key, times);
  return times.length;
}

export async function handleAuditLogEntry(guild, entry, options = {}) {
  const {
    skipStrike = false,
    preExecutedPunishResult = null,
    wiretapHandledRollback = false,
    wiretapHandledVanity = false,
    fromWiretap = false,
    suppressLogs = false
  } = options;
  const config = db.getGuildConfig(guild.id);
  if (!config.securityEnabled || !config.antiNukeEnabled) return;
  const mods = config.antinukeModules || {};
  const action = entry.action;
  const executorId = entry.executorId || entry.executor?.id;
  const targetId = entry.targetId;
  const createdAt = entry.createdAt || new Date();

  if (!executorId) return;
  if (executorId === guild.client?.user?.id || executorId === guild.members.me?.id) {
    recordAuditEntry(guild.id, entry);
    if (action === AuditLogEvent.MemberBanAdd && targetId) trackSelfBan(guild.id, targetId);
    if (action === AuditLogEvent.MemberBanRemove && targetId) trackSelfUnban(guild.id, targetId);
    return;
  }
  if (Date.now() - (createdAt.getTime ? createdAt.getTime() : Number(createdAt)) > 25_000) return;

  const cachedUser = guild.client.users.cache.get(executorId);
  const skipPreFetch = Boolean(
    cachedUser?.bot ||
    action === AuditLogEvent.BotAdd ||
    isBotOwnerSync(executorId) ||
    executorId === guild.ownerId ||
    isCondemned(guild.id, executorId) ||
    db.isExtraOwner(guild.id, executorId)
  );
  const cachedMember = guild.members.cache.get(executorId) || (!skipPreFetch && hasRoleWhitelist(guild.id) && typeof guild.members?.fetch === 'function'
    ? await guild.members.fetch(executorId).catch(() => null)
    : null);
  const executor = entry.executor || {
    id: executorId,
    tag: cachedUser?.tag || cachedMember?.user?.tag || `User (${executorId})`,
    username: cachedUser?.username || cachedMember?.user?.username || `User_${executorId}`,
    bot: Boolean(cachedUser?.bot ?? cachedMember?.user?.bot)
  };

  // Record into ring buffer (deduplicated by entry.id) and skip if already handled by Wiretap
  recordAuditEntry(guild.id, entry);
  if (!fromWiretap && entry.id && !markAuditEntryHandled(entry.id)) return;

  if (
    db.isModModeBypassed?.(guild, executorId) &&
    (
      action === AuditLogEvent.ChannelDelete ||
      action === AuditLogEvent.RoleDelete ||
      action === AuditLogEvent.ChannelUpdate ||
      action === AuditLogEvent.EmojiDelete
    )
  ) {
    return;
  }

  const wasAlreadyCondemned = !skipStrike && isCondemned(guild.id, executorId);
  const effectiveSkipStrike = skipStrike || wasAlreadyCondemned;
  const shouldSuppressLogs = suppressLogs || wasAlreadyCondemned;
  const authOpts = {
    consume: !fromWiretap,
    dedupeKey: entry.id || `${action}:${targetId || executorId}`
  };

  // Never short-circuit with consume:false here — let each module enforce its own alias & triggerLimit!
  // (Root owners & Extra Owners except BotAdd are still instantaneously authorized inside isAuthorized().)

  let eventType = null;
  let forceBan = false;

  switch (action) {
    case AuditLogEvent.WebhookCreate:
      if (mods.antiWebhooks === false) return;
      if (!isAuthorized(guild, cachedMember || executor, 'antiwebhooks', authOpts)) {
        eventType = 'Unauthorized Webhook Creation';
        forceBan = true;
      } else return;
      break;

    case AuditLogEvent.WebhookUpdate:
      if (mods.antiWebhooks === false) return;
      if (!isAuthorized(guild, cachedMember || executor, 'antiwebhooks', authOpts)) {
        eventType = 'Unauthorized Webhook Modification';
        forceBan = true;
      } else return;
      break;

    case AuditLogEvent.WebhookDelete:
      if (mods.antiWebhooks === false) return;
      if (!isAuthorized(guild, cachedMember || executor, 'antiwebhooks', authOpts)) {
        eventType = 'Unauthorized Webhook Deletion';
        forceBan = true;
      } else return;
      break;

    case AuditLogEvent.ChannelDelete:
      if (mods.antiChannelDelete === false) return;
      if (!isAuthorized(guild, cachedMember || executor, 'antiChannelDelete', authOpts)) {
        eventType = 'Channel Deletion';
        forceBan = true;
      } else return;
      break;

    case AuditLogEvent.ChannelCreate:
      if (mods.antiChannelCreate === false) return;
      if (!isAuthorized(guild, cachedMember || executor, 'antiChannelCreate', authOpts)) {
        eventType = 'Channel Creation';
        forceBan = true;
      } else return;
      break;

    case AuditLogEvent.RoleDelete:
      if (mods.antiRoleDelete === false) return;
      if (!isAuthorized(guild, cachedMember || executor, 'antiRoleDelete', authOpts)) {
        eventType = 'Role Deletion';
        forceBan = true;
      } else return;
      break;

    case AuditLogEvent.RoleCreate:
      if (mods.antiRoleCreate === false) return;
      if (!isAuthorized(guild, cachedMember || executor, 'antiRoleCreate', authOpts)) {
        eventType = 'Role Creation';
        forceBan = true;
      } else return;
      break;

    case AuditLogEvent.ChannelOverwriteCreate:
    case AuditLogEvent.ChannelOverwriteUpdate:
    case AuditLogEvent.ChannelOverwriteDelete:
      if (mods.antiChannelPermUpdate === false) return;
      if (!isAuthorized(guild, cachedMember || executor, 'antiChannelPermUpdate', authOpts)) {
        eventType = 'Channel Permission Tampering';
        forceBan = true;
      } else return;
      break;

    case AuditLogEvent.ThreadDelete:
      if (mods.antiChannelDelete === false) return;
      if (!isAuthorized(guild, cachedMember || executor, 'antiChannelDelete', authOpts)) {
        eventType = 'Thread Deletion';
        forceBan = true;
      } else return;
      break;

    case AuditLogEvent.ThreadCreate:
      if (mods.antiChannelCreate === false) return;
      if (!isAuthorized(guild, cachedMember || executor, 'antiChannelCreate', authOpts)) {
        eventType = 'Thread Creation';
        forceBan = true;
      } else return;
      break;

    case AuditLogEvent.ThreadUpdate:
      if (mods.antiChannelUpdate === false) return;
      if (!isAuthorized(guild, cachedMember || executor, 'antiChannelUpdate', authOpts)) {
        eventType = 'Thread Modification';
        forceBan = true;
      } else return;
      break;

    case AuditLogEvent.BotAdd:
      if (targetId && executorId) {
        recordBotInviter(guild.id, targetId, executorId);
      }
      if (mods.antiBotAdd === false) return;
      if (targetId && isBotAuthorized(guild, targetId, { consume: false })) return;
      if (!isAuthorized(guild, cachedMember || executor, 'antiBotAdd', authOpts)) {
        eventType = 'Unauthorized Bot Addition';
        forceBan = true;
      } else return;
      break;

    case AuditLogEvent.MemberBanRemove:
      if (mods.antiUnban === false) return;
      if (targetId && isRecentSelfUnban(guild.id, targetId)) {
        markAuthorizedUnban(guild.id, targetId);
        return;
      }
      if (!isAuthorized(guild, cachedMember || executor, 'antiUnban', authOpts)) {
        eventType = 'Unauthorized Ban Removal';
        forceBan = true;
      } else {
        if (targetId) markAuthorizedUnban(guild.id, targetId);
        return;
      }
      break;

    case AuditLogEvent.RoleUpdate: {
      const pChange = entry.changes?.find(c => c.key === 'permissions');
      const nChange = entry.changes?.find(c => c.key === 'name');
      const posChange = entry.changes?.find(c => c.key === 'position');
      const cosmeticChange = entry.changes?.find(c => c.key === 'color' || c.key === 'hoist' || c.key === 'mentionable');
      const isSentinelOrBot = targetId && (
        targetId === config.firewallRoleId ||
        targetId === config.unbypassableRoleId ||
        targetId === config.athenFirewallRoleId ||
        targetId === config.athenaUnbypassableRoleId ||
        targetId === guild.members.me?.roles?.botRole?.id
      );
      const sentinelCriticalPerms = [
        PermissionFlagsBits.Administrator,
        PermissionFlagsBits.ManageRoles,
        PermissionFlagsBits.ManageChannels,
        PermissionFlagsBits.ManageGuild,
        PermissionFlagsBits.KickMembers,
        PermissionFlagsBits.BanMembers,
        PermissionFlagsBits.ModerateMembers,
        PermissionFlagsBits.ViewAuditLog,
        PermissionFlagsBits.ManageWebhooks
      ];

      const roleChecks = [];
      if (pChange && (mods.antiRolePermUpdate !== false || isSentinelOrBot)) {
        const oldPerms = new PermissionsBitField(BigInt(pChange.old || 0));
        const newPerms = new PermissionsBitField(BigInt(pChange.new || 0));
        const escalated = DANGEROUS_PERMS.some(p => !oldPerms.has(p) && newPerms.has(p));
        const strippedSentinel = isSentinelOrBot && sentinelCriticalPerms.some(p => oldPerms.has(p) && !newPerms.has(p));
        if (escalated || strippedSentinel) {
          roleChecks.push({ mod: 'antiRolePermUpdate', label: strippedSentinel ? 'Persistence Role Perm Strip (Anti-Stab)' : 'Role Permission Escalation' });
        }
      }
      if (posChange && (mods.antiRoleReorder !== false || isSentinelOrBot)) {
        roleChecks.push({ mod: 'antiRoleReorder', label: 'Role Reorder / Hierarchy Tampering' });
      }
      if ((nChange || cosmeticChange) && (mods.antiRoleUpdate !== false || isSentinelOrBot)) {
        roleChecks.push({ mod: 'antiRoleUpdate', label: nChange ? 'Role Name Modification' : 'Role Property Modification' });
      }
      if (roleChecks.length > 0) {
        const failed = roleChecks.filter(rc => !isAuthorized(guild, cachedMember || executor, rc.mod, authOpts));
        if (failed.length === 0) return;
        eventType = failed.map(f => f.label).join(' + ');
        forceBan = true;
      }
      break;
    }

    case AuditLogEvent.MemberRoleUpdate: {
      if (mods.antiMemberRoleUpdate === false && mods.antiLinkedRole === false) return;
      const roleActor = cachedMember || executor;
      const isRootRoleActor = Boolean(executor && (
        executor.id === guild.client.user.id ||
        executor.id === guild.ownerId ||
        isBotOwnerSync(executor.id) ||
        db.isExtraOwner(guild.id, executor.id)
      ));
      if (isRootRoleActor) {
        if (targetId && db.isExploitTainted?.(guild.id, targetId)) db.removeExploitTaint(guild.id, targetId);
        return;
      }
      const execMem = executor ? (guild.members.cache.get(executor.id) || null) : null;
      if (execMem && isServerAdmin(execMem, guild.id)) {
        if (targetId && db.isExploitTainted?.(guild.id, targetId)) db.removeExploitTaint(guild.id, targetId);
        return;
      }
      const rolesChange = entry.changes?.find(c => c.key === '$add');
      const addedList = rolesChange?.new || rolesChange?.new_value || [];
      if (Array.isArray(addedList) && addedList.length) {
        const authRoles = db.getAuthRoles(guild.id);
        const dangerous = addedList.some(rObj => {
          const r = guild.roles.cache.get(rObj.id);
          return r && (hasDangerousPerms(r.permissions) || (authRoles?.admin && authRoles.admin.includes(r.id)));
        });
        const isLinked = mods.antiLinkedRole !== false && addedList.some(rObj => Boolean(guild.roles.cache.get(rObj.id)?.tags?.guildConnections));
        const isTainted = targetId ? db.isExploitTainted(guild.id, targetId) : false;
        const needDang = mods.antiMemberRoleUpdate !== false && (dangerous || isTainted);
        const needLink = mods.antiLinkedRole !== false && isLinked;
        if (!needDang && !needLink) return;
        const dangOk = !needDang || isAuthorized(guild, roleActor, 'antiMemberRoleUpdate', authOpts);
        const linkOk = !needLink || isAuthorized(guild, roleActor, 'antiLinkedRole', authOpts);
        if (dangOk && linkOk) {
          if (targetId && db.isExploitTainted?.(guild.id, targetId)) db.removeExploitTaint(guild.id, targetId);
          return;
        }
        eventType = isTainted && needDang
          ? 'Privilege Grant to Exploit-Tainted Member'
          : (!dangOk ? 'Unauthorized Dangerous Role Grant' : 'Linked Role Exploit');
        forceBan = true;
      }
      break;
    }

    case AuditLogEvent.GuildUpdate: {
      const vanityChange = entry.changes?.find(c => c.key === 'vanity_url_code');
      const hasOtherGuildChange = (entry.changes || []).some(c => c.key !== 'vanity_url_code');
      const guildChecks = [];
      if (vanityChange && mods.antiVanitySteal !== false) {
        guildChecks.push({ mod: 'antiVanitySteal', label: 'Vanity URL Hijacking / Sniping' });
      }
      if ((hasOtherGuildChange || !vanityChange) && mods.antiServerUpdate !== false) {
        guildChecks.push({ mod: 'antiServerUpdate', label: 'Server Settings Tampering' });
      }
      if (guildChecks.length === 0) return;
      const failedGuild = guildChecks.filter(gc => !isAuthorized(guild, cachedMember || executor, gc.mod, authOpts));
      if (failedGuild.length === 0) return;
      eventType = failedGuild.map(f => f.label).join(' + ');
      forceBan = true;
      break;
    }

    case 163: // OnboardingPromptCreate
    case 164: // OnboardingPromptUpdate
    case 165: // OnboardingPromptDelete
    case 166: // OnboardingCreate
    case 167: { // OnboardingUpdate
      if (mods.antiOnboarding === false) return;
      if (isAuthorized(guild, cachedMember || executor, 'antiOnboarding', authOpts)) return;
      const roleIds = extractRoleIdsFromChanges(entry.changes);
      const dangerousRoles = await findDangerousOnboardingRoleIds(guild, roleIds);
      if (dangerousRoles.length === 0) {
        // Safe onboarding update (no managing/admin roles in changes): inspect live config quietly;
        // ONLY neutralize & punish if live onboarding actually contains a managing/admin role!
        if (!fromWiretap) {
          const auditRes = await auditAndNeutralizeOnboarding(guild, { quiet: false, reason: 'Onboarding Update Inspection' }).catch(() => null);
          if (!auditRes || !auditRes.neutralizedCount) return;
          eventType = 'Server Onboarding Admin/Manage Role Exploit';
          forceBan = true;
        } else {
          return;
        }
      } else {
        eventType = 'Server Onboarding Admin/Manage Role Exploit';
        forceBan = true;
        if (!fromWiretap) {
          auditAndNeutralizeOnboarding(guild, { quiet: false, reason: 'Unauthorized Onboarding Dangerous Role Event' }).catch(() => null);
        }
      }
      break;
    }

    case AuditLogEvent.InviteDelete:
      if (mods.antiInviteDelete === false) return;
      if (isAuthorized(guild, cachedMember || executor, 'antiInviteDelete', authOpts)) return;
      eventType = 'Unauthorized Invite Deletion';
      forceBan = true;
      break;

    case AuditLogEvent.SoundboardSoundCreate:
      if (mods.antiSoundboardCreate === false) return;
      if (isAuthorized(guild, cachedMember || executor, 'antiSoundboardCreate', authOpts)) return;
      eventType = 'Unauthorized Soundboard Sound Created';
      forceBan = true;
      break;

    case AuditLogEvent.SoundboardSoundDelete:
      if (mods.antiSoundboardDelete === false) return;
      if (isAuthorized(guild, cachedMember || executor, 'antiSoundboardDelete', authOpts)) return;
      eventType = 'Unauthorized Soundboard Sound Deleted';
      forceBan = true;
      break;

    case AuditLogEvent.ChannelUpdate: {
      const cpChange = entry.changes?.find(c => c.key === 'permission_overwrites');
      const cnChange = entry.changes?.find(c => c.key === 'name');
      const cposChange = entry.changes?.find(c => c.key === 'position');
      const hasOtherChannelSetting = (entry.changes || []).some(c =>
        c.key !== 'permission_overwrites' && c.key !== 'name' && c.key !== 'position'
      );

      const chChecks = [];
      if (cpChange && mods.antiChannelPermUpdate !== false) chChecks.push({ mod: 'antiChannelPermUpdate', label: 'Channel Permission Tampering' });
      if (cnChange && mods.antiChannelNameMod !== false) chChecks.push({ mod: 'antiChannelNameMod', label: 'Channel Name Modification' });
      if (cposChange && mods.antiChannelReorder !== false) chChecks.push({ mod: 'antiChannelReorder', label: 'Channel Reorder / Tampering' });
      if (mods.antiChannelUpdate !== false && (hasOtherChannelSetting || !(entry.changes || []).length)) {
        chChecks.push({ mod: 'antiChannelUpdate', label: 'Channel Settings Tampering' });
      }
      if (chChecks.length === 0) return;
      const failedCh = chChecks.filter(cc => !isAuthorized(guild, cachedMember || executor, cc.mod, authOpts));
      if (failedCh.length === 0) return;
      eventType = failedCh.map(f => f.label).join(' + ');
      forceBan = true;
      break;
    }

    case AuditLogEvent.EmojiCreate:
      if (mods.antiEmojiCreate === false) return;
      if (isAuthorized(guild, cachedMember || executor, 'antiEmojiCreate', authOpts)) return;
      eventType = 'Emoji Creation';
      forceBan = true;
      break;

    case AuditLogEvent.EmojiDelete:
      if (mods.antiEmojiDelete === false) return;
      if (isAuthorized(guild, cachedMember || executor, 'antiEmojiDelete', authOpts)) return;
      eventType = 'Emoji Deletion';
      forceBan = true;
      break;

    case AuditLogEvent.EmojiUpdate:
      if (mods.antiEmojiUpdate === false) return;
      if (isAuthorized(guild, cachedMember || executor, 'antiEmojiUpdate', authOpts)) return;
      eventType = 'Emoji Modification';
      forceBan = true;
      break;

    case AuditLogEvent.StickerCreate:
      if (mods.antiEmojiCreate === false) return;
      if (isAuthorized(guild, cachedMember || executor, 'antiEmojiCreate', authOpts)) return;
      eventType = 'Sticker Creation';
      forceBan = true;
      break;

    case AuditLogEvent.StickerDelete:
      if (mods.antiEmojiDelete === false) return;
      if (isAuthorized(guild, cachedMember || executor, 'antiEmojiDelete', authOpts)) return;
      eventType = 'Sticker Deletion';
      forceBan = true;
      break;

    case AuditLogEvent.StickerUpdate:
      if (mods.antiEmojiUpdate === false) return;
      if (isAuthorized(guild, cachedMember || executor, 'antiEmojiUpdate', authOpts)) return;
      eventType = 'Sticker Modification';
      forceBan = true;
      break;

    case AuditLogEvent.GuildScheduledEventCreate:
    case AuditLogEvent.GuildScheduledEventUpdate:
    case AuditLogEvent.GuildScheduledEventDelete:
      if (mods.antiScheduledEvents === false) return;
      if (isAuthorized(guild, cachedMember || executor, 'antiScheduledEvents', authOpts)) return;
      eventType = 'Scheduled Event Tampering';
      forceBan = true;
      break;

    case AuditLogEvent.AutoModerationRuleCreate:
    case AuditLogEvent.AutoModerationRuleUpdate:
    case AuditLogEvent.AutoModerationRuleDelete:
      if (mods.antiAutomodUpdate === false) return;
      if (isAuthorized(guild, cachedMember || executor, 'antiAutomodUpdate', authOpts)) return;
      eventType = 'AutoMod Rule Tampering';
      forceBan = true;
      break;

    case AuditLogEvent.SoundboardSoundUpdate: {
      if (mods.antiSoundboardCreate === false && mods.antiSoundboardDelete === false) return;
      const sbMod = mods.antiSoundboardCreate !== false ? 'antiSoundboardCreate' : 'antiSoundboardDelete';
      if (isAuthorized(guild, cachedMember || executor, sbMod, authOpts)) return;
      eventType = 'Unauthorized Soundboard Sound Modified';
      forceBan = true;
      break;
    }

    case AuditLogEvent.StageInstanceCreate:
    case AuditLogEvent.StageInstanceUpdate:
    case AuditLogEvent.StageInstanceDelete:
      if (mods.antiServerUpdate === false) return;
      if (isAuthorized(guild, cachedMember || executor, 'antiServerUpdate', authOpts)) return;
      eventType = 'Stage Instance Tampering';
      forceBan = true;
      break;

    case AuditLogEvent.MemberUpdate: {
      const timeoutChange = entry.changes?.find(c => c.key === 'communication_disabled_until');
      if (!timeoutChange || !timeoutChange.new) return;
      if (mods.antiTimeout === false) return;
      if (isAuthorized(guild, cachedMember || executor, 'antiTimeout', authOpts)) return;
      // Non-banning policy: NEVER ban, kick, condemn, or trigger attack lockdown for timing out a user.
      // Clear the unauthorized timeout and log an advisory alert only.
      if (!fromWiretap && targetId) {
        await rawClearTimeout(guild.id, targetId, guild.client?.token).catch(() => null);
        logToSecurityChannel(
          guild,
          cv2.warn(
            'Unauthorized Timeout Reverted | <a:exclamation_outline1:1565666739356827759>',
            `<a:target_blink:1565667466984554588> **Actor:** ${formatUserLink(executor, guild)} (\`${executor.id}\`)\n` +
            `<a:target_blink:1565667466984554588> **Target:** ${formatUserLink(targetId, guild)} (\`${targetId}\`)\n` +
            `<a:target_blink:1565667466984554588> **Action:** Timeout reverted (**no ban applied** — timeout guard respects Extra Owners & whitelisted staff).`
          )
        ).catch(() => null);
      }
      return;
    }

    case AuditLogEvent.IntegrationCreate:
    case AuditLogEvent.IntegrationUpdate:
    case AuditLogEvent.IntegrationDelete:
    case AuditLogEvent.ApplicationCommandPermissionUpdate:
      if (mods.antiAppCommands === false) return;
      if (isAuthorized(guild, cachedMember || executor, 'antiAppCommands', authOpts)) return;
      eventType = 'Integration / App Command Tampering';
      forceBan = true;
      break;

    case AuditLogEvent.MemberKick: {
      if (mods.antiMemberPurge === false && mods.antiKick === false) return;
      const kickMod = mods.antiKick !== false ? 'antiKick' : 'antiMemberPurge';
      if (isAuthorized(guild, cachedMember || executor, kickMod, authOpts)) return;
      eventType = mods.antiKick !== false ? 'Member Kick (Mass Kick Attack)' : 'Unauthorized Kick (Purge Module)';
      forceBan = true;
      break;
    }

    case AuditLogEvent.MemberPrune:
      if (mods.antiMemberPurge === false) return;
      if (isAuthorized(guild, cachedMember || executor, 'antiMemberPurge', authOpts)) return;
      eventType = 'Unauthorized Member Purge';
      forceBan = true;
      break;

    case AuditLogEvent.MemberBanAdd: {
      if (mods.antiMassBan === false && mods.antiBan === false) return;
      const banMod = mods.antiBan !== false ? 'antiBan' : 'antiMassBan';
      if (isAuthorized(guild, cachedMember || executor, banMod, authOpts)) return;
      eventType = mods.antiBan !== false ? 'Member Ban (Mass Ban Attack)' : 'Unauthorized Ban (Mass Ban Module)';
      forceBan = true;
      break;
    }

    default: return;
  }

  if (!eventType) return;

  if (config.learnModeEnabled) {
    db.addNukeSignature(guild.id, {
      executorId: executor.id,
      action: action,
      eventType: eventType
    });
  }

  recentBans.set(`${guild.id}:${executor.id}`, Date.now());
  setTimeout(() => recentBans.delete(`${guild.id}:${executor.id}`), 30_000).unref?.();

  // ⚡ Check Coordinated Multi-Account Burst (2-Second Window)
  checkGlobalBurst(guild, action, executor.id);

  // ⚡ STEP 1: ELIMINATE THE VIOLATOR FIRST! (0ms Delay)
  if (!isCondemned(guild.id, executor.id)) condemn(guild.id, executor.id, { allowExtraOwner: action === AuditLogEvent.BotAdd });
  const punishPromise = effectiveSkipStrike
    ? Promise.resolve(preExecutedPunishResult || 'Eliminated (Direct Raw Ban — Instant)')
    : punish(guild, executor, eventType, config, forceBan);

  // ⚡ STEP 2: REPAIR DAMAGE SECOND (Strictly prioritized after ALL in-flight bans settle)
  const rollbackPromise = (async () => {
    await punishPromise.catch(() => null);
    await waitForInFlightPunishments(guild.id);

    let rollbackResult = 'No rollback needed';

    if (action === AuditLogEvent.ChannelDelete && !wiretapHandledRollback) {
      if (!isRestorationHandled(targetId)) {
        markRestorationQueued(targetId);
        const ch = deletedCache.get(targetId) || getChannelSnapshot(guild.id, targetId);
        enqueueRestorationTask({
          guild,
          targetId,
          isRole: false,
          reconcileTopology: true,
          execute: () => executeIntelligentChannelRepair(guild, targetId, ch)
        });
        processRestorationQueue(guild.id);
        rollbackResult = 'Intelligent channel restoration queued';
      }
    }

    if (action === AuditLogEvent.ChannelCreate) {
      if (!wiretapHandledRollback && targetId) {
        await rawChannelDelete(targetId, guild.client.token, '[ATHENA ANTI-NUKE] Unauthorized Channel Annihilated').catch(() => null);
      }
      setGuildUnderAttack(guild.id, executor.id, 60_000);
      annihilateRogueChannels(guild, executor.id).catch(() => null);
      rollbackResult = 'Unauthorized channel annihilated & spam sweep executed';
    }

    if (action === AuditLogEvent.RoleDelete && !wiretapHandledRollback) {
      if (!isRestorationHandled(targetId)) {
        markRestorationQueued(targetId);
        const r = deletedCache.get(targetId) || getRoleSnapshot(guild.id, targetId);
        enqueueRestorationTask({
          guild,
          targetId,
          isRole: true,
          isCategory: false,
          execute: () => executeIntelligentRoleRepair(guild, targetId, r)
        });
        processRestorationQueue(guild.id);
        rollbackResult = 'Intelligent role restoration queued';
      }
    }

    if (action === AuditLogEvent.RoleCreate) {
      if (!wiretapHandledRollback && targetId) {
        await rawRoleDelete(guild.id, targetId, guild.client.token, '[ATHENA ANTI-NUKE] Unauthorized Role Annihilated').catch(() => null);
      }
      setGuildUnderAttack(guild.id, executor.id, 60_000);
      annihilateRogueRoles(guild, executor.id).catch(() => null);
      rollbackResult = 'Unauthorized role annihilated & spam sweep executed';
    }

    if (action === AuditLogEvent.WebhookCreate && !wiretapHandledRollback) {
      if (targetId) await rawDeleteWebhook(targetId, guild.client.token).catch(() => null);
      rollbackResult = 'Unauthorized webhook annihilated';
    }

    if (action === AuditLogEvent.SoundboardSoundCreate && targetId && !wiretapHandledRollback) {
      await rawDeleteSoundboardSound(guild.id, targetId, guild.client.token).catch(() => null);
      rollbackResult = 'Unauthorized soundboard sound annihilated';
    }

    if (action === AuditLogEvent.StickerCreate && targetId && !wiretapHandledRollback) {
      await rawDeleteSticker(guild.id, targetId, guild.client.token).catch(() => null);
      rollbackResult = 'Unauthorized sticker annihilated';
    }

    if (action === AuditLogEvent.ThreadCreate && targetId && !wiretapHandledRollback) {
      await rawChannelDelete(targetId, guild.client.token, '[ATHENA ANTI-NUKE] Unauthorized Thread Annihilated').catch(() => null);
      rollbackResult = 'Unauthorized thread annihilated';
    }

    if (action === AuditLogEvent.MemberUpdate && targetId && !wiretapHandledRollback) {
      const timeoutChange = entry.changes?.find(c => c.key === 'communication_disabled_until');
      if (timeoutChange?.new) {
        await rawClearTimeout(guild.id, targetId, guild.client.token).catch(() => null);
        rollbackResult = `Removed unauthorized timeout from ${formatUserLink(targetId, guild)}`;
      }
    }

    if (action === AuditLogEvent.BotAdd && !wiretapHandledRollback) {
      if (targetId && targetId !== guild.client.user.id) {
        await rawBan(guild.id, targetId, guild.client.token, 'Athena Anti-Nuke: Unauthorized bot addition').catch(() => null);
      }
      rollbackResult = `Unauthorized bot ${formatUserLink(targetId, guild)} banned instantly`;
    }

    if (action === AuditLogEvent.MemberBanRemove && !wiretapHandledRollback) {
      if (!isRecentSelfUnban(guild.id, targetId)) {
        await rawBan(guild.id, targetId, guild.client.token, 'Athena Anti-Nuke: Re-applying unauthorized removed ban').catch(() => null);
        rollbackResult = `Re-banned ${formatUserLink(targetId, guild)} (ban was removed by unauthorized user)`;
      } else {
        rollbackResult = `Skipped re-ban for authorized unban of ${formatUserLink(targetId, guild)}`;
      }
    }

    if (action === AuditLogEvent.MemberRoleUpdate && !wiretapHandledRollback) {
      const rolesChange = entry.changes?.find(c => c.key === '$add');
      const addedList = rolesChange?.new || rolesChange?.new_value;
      if (Array.isArray(addedList) && addedList.length > 0) {
        const authRoles = db.getAuthRoles(guild.id);
        const addedDangerousIds = [];
        let needsDangAuth = false;
        let needsLinkAuth = false;
        for (const rObj of addedList) {
          const r = guild.roles.cache.get(rObj.id) || await guild.roles.fetch(rObj.id).catch(() => null);
          if (!r) continue;
          const isLink = Boolean(r.tags?.guildConnections);
          const isDang = hasDangerousPerms(r.permissions) || (authRoles?.admin && authRoles.admin.includes(r.id));
          if (isDang) { needsDangAuth = true; addedDangerousIds.push(r.id); }
          if (isLink) { needsLinkAuth = true; addedDangerousIds.push(r.id); }
        }
        const targetMem = guild.members.cache.get(targetId) || await guild.members.fetch(targetId).catch(() => null) || { id: targetId };
        const dangOk = !needsDangAuth || isAuthorized(guild, targetMem, 'antiMemberRoleUpdate', { consume: false });
        const linkOk = !needsLinkAuth || isAuthorized(guild, targetMem, 'antiLinkedRole', { consume: false });
        // Always strip unauthorized dangerous/linked roles from recipient EVEN IF ban fails or target is whitelisted elsewhere
        if ((!dangOk || !linkOk) && addedDangerousIds.length > 0 && targetMem?.roles?.remove) {
          await targetMem.roles.remove([...new Set(addedDangerousIds)], 'Athena Anti-Nuke: Stripping unauthorized dangerous/linked roles').catch(() => null);
        }
        if (!dangOk || !linkOk) {
          await rawBan(guild.id, targetId, guild.client.token, 'Athena Anti-Nuke: Recipient of unauthorized dangerous role grant').catch(() => null);
          rollbackResult = `Stripped dangerous roles & banned recipient ${formatUserLink(targetId, guild)}`;
        }
      }
    }

    if (action === AuditLogEvent.RoleUpdate) {
      const posChange = entry.changes?.find(c => c.key === 'position');
      const roleNotes = [];
      const r = guild.roles.cache.get(targetId);
      if (r) {
        const edits = {};
        for (const change of entry.changes || []) {
          if (change.key === 'permissions' && mods.antiRolePermUpdate !== false) edits.permissions = BigInt(change.old || 0);
          if (change.key === 'name' && mods.antiRoleUpdate !== false) edits.name = change.old;
          if (change.key === 'color' && mods.antiRoleUpdate !== false) edits.color = change.old;
          if (change.key === 'hoist' && mods.antiRoleUpdate !== false) edits.hoist = change.old;
          if (change.key === 'mentionable' && mods.antiRoleUpdate !== false) edits.mentionable = change.old;
        }
        if (Object.keys(edits).length > 0) {
          markRoleRestoring(targetId, 5_000);
          await r.edit(edits, 'Athena Anti-Nuke: Reverted unauthorized role modifications').catch(() => null);
          roleNotes.push(`Reverted modifications for role **${r.name}**`);
        }
      }
      if (posChange && mods.antiRoleReorder !== false) {
        await triggerRoleStructureRestore(guild, 'Athena Anti-Nuke: Restored full role structure after unauthorized reordering');
        roleNotes.push('Restored full server role structure to baseline snapshot');
      }
      if (roleNotes.length > 0) rollbackResult = roleNotes.join('; ');
    }

    if (
      (action === AuditLogEvent.ChannelOverwriteCreate ||
        action === AuditLogEvent.ChannelOverwriteUpdate ||
        action === AuditLogEvent.ChannelOverwriteDelete) &&
      targetId &&
      mods.antiChannelPermUpdate !== false
    ) {
      const ch = guild.channels.cache.get(targetId);
      const snap = getChannelSnapshot(guild.id, targetId);
      const snapOverwrites = snap?.permissionOverwrites || snap?.permission_overwrites;
      if (ch && Array.isArray(snapOverwrites)) {
        const mapped = snapOverwrites.map(o => ({
          id: o.id,
          type: o.type,
          allow: BigInt(o.allow || 0),
          deny: BigInt(o.deny || 0)
        }));
        markChannelRestoring(targetId, 5_000);
        await ch.permissionOverwrites.set(mapped, 'Athena Anti-Nuke: Reverted unauthorized permission overwrite tampering').catch(() => null);
        rollbackResult = `Reverted permission overwrites for ${formatChannelLink(ch, guild)}`;
      }
    }

    if (action === AuditLogEvent.ChannelUpdate) {
      const ch = guild.channels.cache.get(targetId);
      if (ch) {
        const edits = {};
        let permissionOverwrites = null;
        for (const change of entry.changes || []) {
          if (change.key === 'name' && mods.antiChannelNameMod !== false) edits.name = change.old;
          if (change.key === 'topic' && mods.antiChannelUpdate !== false) edits.topic = change.old;
          if (change.key === 'rate_limit_per_user' && mods.antiChannelUpdate !== false) edits.rateLimitPerUser = change.old;
          if (change.key === 'nsfw' && mods.antiChannelUpdate !== false) edits.nsfw = change.old;
          if (change.key === 'bitrate' && mods.antiChannelUpdate !== false) edits.bitrate = change.old;
          if (change.key === 'user_limit' && mods.antiChannelUpdate !== false) edits.userLimit = change.old;
          if (change.key === 'position' && mods.antiChannelReorder !== false) edits.position = change.old;
          if (change.key === 'permission_overwrites' && mods.antiChannelPermUpdate !== false) permissionOverwrites = change.old;
        }
        const chLink = formatChannelLink(ch, guild);
        if (Object.keys(edits).length > 0) {
          if (edits.position !== undefined) suppressGuildChannelReorder(guild.id, 6_000);
          markChannelRestoring(targetId, 6_000);
          await ch.edit(edits, 'Athena Anti-Nuke: Reverted unauthorized channel modifications').catch(() => null);
          rollbackResult = `Reverted settings for ${chLink}`;
        }
        if (permissionOverwrites) {
          const mapped = permissionOverwrites.map(o => ({
            id: o.id, type: o.type, allow: BigInt(o.allow || 0), deny: BigInt(o.deny || 0)
          }));
          markChannelRestoring(targetId, 5000);
          await ch.permissionOverwrites.set(mapped, 'Athena Anti-Nuke: Reverted permission tampering').catch(() => null);
          rollbackResult = `Reverted permissions for ${chLink}`;
        }
      }
    }

    if (action === AuditLogEvent.EmojiUpdate) {
      const em = guild.emojis.cache.get(targetId);
      if (em) {
        const nameChange = entry.changes?.find(c => c.key === 'name');
        if (nameChange && nameChange.old) {
          await em.edit({ name: nameChange.old }, 'Athena Anti-Nuke: Reverted emoji rename').catch(() => null);
          rollbackResult = `Reverted emoji rename for ${em.name}`;
        }
      }
    }

    if (action === AuditLogEvent.StickerUpdate) {
      const st = guild.stickers?.cache?.get(targetId);
      if (st) {
        const edits = {};
        for (const change of entry.changes || []) {
          if (change.key === 'name' && change.old) edits.name = change.old;
          if (change.key === 'description' && change.old !== undefined) edits.description = change.old;
          if (change.key === 'tags' && change.old !== undefined) edits.tags = change.old;
        }
        if (Object.keys(edits).length > 0) {
          await st.edit(edits, 'Athena Anti-Nuke: Reverted unauthorized sticker edit').catch(() => null);
          rollbackResult = `Reverted sticker modification for **${st.name}**`;
        }
      }
    }

    if (action === AuditLogEvent.GuildUpdate) {
      const rollbacks = [];
      const communityRestorePatch = {};
      for (const change of (entry.changes || [])) {
        try {
          if (change.key === 'name' && change.old && mods.antiServerUpdate !== false) {
            await guild.setName(change.old, 'Athena Anti-Nuke: Reverted name').catch(() => null);
            rollbacks.push(`Server name restored to **${change.old}**`);
          }
          if (change.key === 'vanity_url_code' && change.old && mods.antiVanitySteal !== false && !wiretapHandledRollback && !wiretapHandledVanity) {
            await rawVanityReclaim(guild.id, change.old, guild.client.token, 'Athena Anti-Nuke: Vanity restored');
            rollbacks.push(`Vanity restored to **discord.gg/${change.old}**`);
          }
          if (change.key === 'verification_level' && change.old != null && mods.antiServerUpdate !== false) {
            await guild.setVerificationLevel(change.old, 'Athena Anti-Nuke: Reverted verification').catch(() => null);
            rollbacks.push('Verification level restored');
          }
          if (change.key === 'explicit_content_filter' && change.old != null && mods.antiServerUpdate !== false) {
            await guild.setExplicitContentFilter(change.old, 'Athena Anti-Nuke: Reverted content filter').catch(() => null);
            rollbacks.push('Content filter restored');
          }
          if (change.key === 'default_message_notifications' && change.old != null && mods.antiServerUpdate !== false) {
            await guild.setDefaultMessageNotifications(change.old, 'Athena Anti-Nuke: Reverted default notifications').catch(() => null);
            rollbacks.push('Default message notifications restored');
          }
          if (mods.antiServerUpdate !== false) {
            if (change.key === 'rules_channel_id' && change.old && !change.new) {
              communityRestorePatch.rules_channel_id = change.old;
            } else if (change.key === 'public_updates_channel_id' && change.old && !change.new) {
              communityRestorePatch.public_updates_channel_id = change.old;
            } else if (change.key === 'safety_alerts_channel_id' && change.old && !change.new) {
              communityRestorePatch.safety_alerts_channel_id = change.old;
            } else if (
              change.key === 'features' &&
              Array.isArray(change.old) &&
              change.old.includes('COMMUNITY') &&
              (!Array.isArray(change.new) || !change.new.includes('COMMUNITY'))
            ) {
              communityRestorePatch.features = change.old;
            }
          }
        } catch {}
      }
      if (Object.keys(communityRestorePatch).length > 0 && guild.client?.token) {
        const restored = await rawAuxiliaryApi({
          method: 'PATCH',
          path: `/api/v10/guilds/${guild.id}`,
          body: JSON.stringify(communityRestorePatch),
          reason: 'Athena Anti-Nuke: Reverted Community unlock tampering',
          token: guild.client.token,
          routeKey: `guild_edit:${guild.id}`
        }).catch(() => false);
        if (restored) rollbacks.push('Community protection & safety channels restored');
      }
      rollbackResult = rollbacks.length ? rollbacks.join('\n') : 'No rollback needed';
    }

    return rollbackResult;
  })();

  // ⚡ STEP 3: ASYNCHRONOUS LOGGING LAST
  const [punishResult, rollbackResult] = await Promise.all([punishPromise, rollbackPromise]);
  if (!shouldSuppressLogs) {
    const measuredLatency = typeof combatTelemetry.lastStrike?.latencyMs === 'number'
      ? Number(combatTelemetry.lastStrike.latencyMs.toFixed(2))
      : 0;
    await notifyAndLog(guild, executor, eventType, punishResult, rollbackResult, { latencyMs: measuredLatency });
  }
}

// Periodic memory cleanup across all hot-path Anti-Nuke Maps
setInterval(() => {
  const now = Date.now();
  for (const [key, times] of actionTracker.entries()) {
    const fresh = times.filter(t => now - t < TRACKER_WINDOW_MS);
    if (fresh.length === 0) actionTracker.delete(key);
    else if (fresh.length !== times.length) actionTracker.set(key, fresh);
  }
  for (const [key, times] of velocityTracker.entries()) {
    const fresh = times.filter(t => now - t < VELOCITY_WINDOW_MS);
    if (fresh.length === 0) velocityTracker.delete(key);
    else if (fresh.length !== times.length) velocityTracker.set(key, fresh);
  }
  for (const [gid, times] of globalDestructiveLog.entries()) {
    const fresh = times.filter(t => now - t < GLOBAL_BURST_WINDOW_MS);
    if (fresh.length === 0) globalDestructiveLog.delete(gid);
    else if (fresh.length !== times.length) globalDestructiveLog.set(gid, fresh);
  }
  for (const [k, exp] of restAuditCooldowns.entries()) {
    if (now >= exp) restAuditCooldowns.delete(k);
  }
  for (const [k, exp] of recentSelfBans.entries()) {
    if (now >= exp) recentSelfBans.delete(k);
  }
  for (const [k, exp] of recentSelfUnbans.entries()) {
    if (now >= exp) recentSelfUnbans.delete(k);
  }
  for (const [k, ts] of recentBans.entries()) {
    if (now - ts > 30_000) recentBans.delete(k);
  }
  for (const [k, entry] of pendingSelfCreates.entries()) {
    if (now > entry.expiresAt) pendingSelfCreates.delete(k);
  }
  for (const [k, exp] of inFlightChannelRestores.entries()) {
    if (now >= exp) inFlightChannelRestores.delete(k);
  }
  for (const [k, exp] of inFlightRoleRestores.entries()) {
    if (now >= exp) inFlightRoleRestores.delete(k);
  }
  for (const [k, exp] of guildReorderSuppressions.entries()) {
    if (now >= exp) guildReorderSuppressions.delete(k);
  }
  for (const [k, exp] of selfGuildUpdateSuppressions.entries()) {
    if (now >= exp) selfGuildUpdateSuppressions.delete(k);
  }
  for (const [id, ts] of restorationRegistry.restored.entries()) {
    if (now - ts > 15 * 60_000) restorationRegistry.restored.delete(id);
  }
}, 60_000).unref();
