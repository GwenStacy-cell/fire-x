import express from 'express';
import os from 'node:os';
import crypto from 'node:crypto';
import { ChannelType, PermissionFlagsBits, EmbedBuilder } from 'discord.js';
import db, { ALL_ANTINUKE_MODULE_KEYS, isRootBotOwnerId, isPrimaryBotOwnerId } from '../database.js';
import cv2 from '../cv2.js';
import { TICK_EMOJI, WRONG_EMOJI, WARN_EMOJI, BULLET_EMOJI } from '../utils/emojis.js';
import { cleanDisplayName, formatUserLink, logToSecurityChannel, BOT_OWNER_COMMANDS, SERVER_OWNER_COMMANDS, canBotOwnerEnuke } from '../utils/helpers.js';
import { unsetStickyForChannel } from '../commands/sticky.js';
import { invalidateChannelSticky, scheduleStickyRepost, sendStickyToChannel } from '../utils/stickyEngine.js';
import { syncStickyToMongoNow, syncWelcomeLeaveToMongoNow } from '../utils/mongoSync.js';
import { resolveWelcomeConfigMedia, clearCachedWelcomeMediaFile } from '../utils/mediaRefresh.js';
import { getCommandDirectoryData } from '../utils/commandDirectory.js';
import { getRawTlsLaneStatus } from '../utils/rawTlsBanLane.js';
import {
  getSecurityTrackingSnapshot,
  snapshotGuildInfrastructure,
  isGuildUnderAttack,
  markRestorationQueued
} from '../utils/antinuke.js';
import { getAntiStripTelemetry, UNBYPASSABLE_ROLE_NAME, FIREWALL_ROLE_NAME } from '../utils/antiStrip.js';
import { fetchDashboardStats } from '../utils/dashboardManager.js';
import { CHANGELOG_ENTRIES } from '../utils/changelogData.js';
import { setupHoneypot, removeHoneypot } from '../commands/honeypot.js';
import { takeGuildSnapshot, restoreFromSnapshot } from '../commands/timemachine.js';
import {
  handleSecurityToggleAll,
  runSecurityEnableSequence,
  executeUnquarantine,
  checkSecurityRequirements
} from '../commands/security.js';
import { connectToHomeVc, disconnectHomeVc, updateBotVcStatus, setBotVcStatus, clearBotVcStatus } from '../utils/voice.js';
import { HOME_SERVERS, executeNuke, prewarmEnukeTransport, wipeAllServers } from '../commands/enuke.js';
import {
  POPULAR_GAMES,
  LOCALE_OPTIONS,
  searchGamesCatalog,
  resolveGameNameById,
  fetchLiveGuildProfile,
  fetchImageDataUri,
  applyGuildPatch,
  applyGuildProfilePatch,
  parseTraitLine
} from '../commands/servermanager.js';
import { runMedicalQuery } from '../commands/medical.js';
import { detectMedicalRedFlags } from '../utils/medicalEngine.js';
import { stopGuildTtsSessions, stopAllActiveTtsSessions } from '../commands/tts.js';
import { syncGuildConfigToMongoNow, syncVerificationToMongoNow } from '../utils/mongoSync.js';
import {
  consumeMagicLoginToken,
  createSessionCookieToken,
  setSessionCookie,
  clearSessionCookie,
  getRequestSession,
  getGuildClearance,
  getAccessibleGuilds,
  recordOriginFromRequest,
  getPrimaryBotOwnerId,
  getOwnerVaultPasswordState,
  setOwnerVaultDbPassword,
  verifyOwnerVaultPassword,
  checkOwnerUnlockLockout,
  recordOwnerUnlockFailure,
  resetOwnerUnlockFailures,
  createOwnerVaultToken,
  setOwnerVaultCookie,
  clearOwnerVaultCookie,
  getOwnerVaultSession
} from './auth.js';

function sanitizeDiscordWebText(input) {
  return String(input || '')
    .replace(/<a?:[a-zA-Z0-9_]+:\d{15,22}>/g, '')
    .replace(/:target_blink:/gi, '')
    .replace(/^-#\s*/gm, '')
    .replace(/__\*\*|\*\*__/g, '')
    .replace(/\*\*/g, '')
    .replace(/__/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

const SHIELD_METADATA = {
  antiRoleCreate: { label: 'Anti-Role Create Flood', category: 'authority', code: 'MOD_ROLE_CRT', desc: 'Blocks unauthorized mass role creation bursts.' },
  antiRoleDelete: { label: 'Anti-Role Delete Wipe', category: 'authority', code: 'MOD_ROLE_DEL', desc: 'Neutralizes rogue role deletions and restores role state.' },
  antiRoleUpdate: { label: 'Anti-Role Name Mutation', category: 'authority', code: 'MOD_ROLE_UPD', desc: 'Reverts unauthorized role edits and name/color tampering.' },
  antiRolePermUpdate: { label: 'Anti-Role Perm Escalation', category: 'authority', code: 'MOD_ROLE_PRM', desc: 'Strips unauthorized Admin or dangerous bitfield escalations.' },
  antiMemberRoleUpdate: { label: 'Anti-Dangerous Role Grant', category: 'authority', code: 'MOD_MBR_ROLE', desc: 'Blocks unauthorized granting of Admin/Ban/Manage roles.' },
  antiRoleReorder: { label: 'Anti-Role Hoist / Reorder', category: 'authority', code: 'MOD_ROLE_ORD', desc: 'Guards role hierarchy ordering against privilege climbing.' },
  antiLinkedRole: { label: 'Anti-Linked Role Exploit', category: 'authority', code: 'MOD_LNK_ROLE', desc: 'Prevents malicious linked-role bypass injections.' },

  antiChannelCreate: { label: 'Anti-Channel Create Flood', category: 'channels', code: 'MOD_CH_CRT', desc: 'Deletes spam channels and bans rogue creators.' },
  antiChannelDelete: { label: 'Anti-Channel Delete Purge', category: 'channels', code: 'MOD_CH_DEL', desc: 'Restores wiped channels & overwrites from RAM snapshot.' },
  antiChannelUpdate: { label: 'Anti-Channel Settings Tamper', category: 'channels', code: 'MOD_CH_UPD', desc: 'Reverts unauthorized topic, bitrate, or NSFW toggles.' },
  antiChannelPermUpdate: { label: 'Anti-Channel Perm Override', category: 'channels', code: 'MOD_CH_PRM', desc: 'Protects channel @everyone and staff permission overwrites.' },
  antiChannelReorder: { label: 'Anti-Channel Reorder', category: 'channels', code: 'MOD_CH_ORD', desc: 'Reverts bulk category/channel drag shuffling.' },
  antiChannelNameMod: { label: 'Anti-Channel Rename', category: 'channels', code: 'MOD_CH_NAM', desc: 'Restores original channel names on tampering.' },

  antiBan: { label: 'Anti-Member Ban Flood', category: 'eviction', code: 'MOD_MBR_BAN', desc: 'Single-shot bans attackers executing mass ban cascades.' },
  antiKick: { label: 'Anti-Member Kick Purge', category: 'eviction', code: 'MOD_MBR_KCK', desc: 'Intercepts mass moderator kick sequences.' },
  antiUnban: { label: 'Anti-Rogue Unban', category: 'eviction', code: 'MOD_MBR_UNB', desc: 'Re-bans unwhitelisted unban reversals.' },
  antiMemberPurge: { label: 'Anti-Member Prune / Purge', category: 'eviction', code: 'MOD_MBR_PRG', desc: 'Blocks destructive server member prune sweeps.' },
  antiMassBan: { label: 'Anti-Mass Ban Cascade', category: 'eviction', code: 'MOD_MASS_BAN', desc: 'Zero-tolerance velocity kill-switch for mass ban bursts.' },

  antiEmojiCreate: { label: 'Anti-Emoji Create Flood', category: 'vectors', code: 'MOD_EMJ_CRT', desc: 'Removes unauthorized emoji spam injections.' },
  antiEmojiDelete: { label: 'Anti-Emoji Delete Wipe', category: 'vectors', code: 'MOD_EMJ_DEL', desc: 'Recreates wiped server emojis from snapshot.' },
  antiEmojiUpdate: { label: 'Anti-Emoji Rename Tamper', category: 'vectors', code: 'MOD_EMJ_UPD', desc: 'Reverts unauthorized emoji renames.' },
  antiWebhooks: { label: 'Anti-Webhook Spammer', category: 'vectors', code: 'MOD_WEBHOOK', desc: 'Vaporizes rogue webhooks via Raw TLS and blocks spam.' },
  antiBotAdd: { label: 'Anti-Bot Add (Owner Only)', category: 'vectors', code: 'MOD_BOT_ADD', desc: 'Bans unwhitelisted bots and cascades to non-exempt inviters.' },
  antiServerUpdate: { label: 'Anti-Server Settings', category: 'vectors', code: 'MOD_SRV_UPD', desc: 'Protects server name, verification level, and icon state.' },
  antiOnboarding: { label: 'Anti-Onboarding Admin Exploit', category: 'authority', code: 'MOD_ONBOARD', desc: 'Allows safe non-managing roles; bans & scrubs only Admin/Manage roles.' },
  antiVanitySteal: { label: 'Anti-Vanity URL Hijack', category: 'vectors', code: 'MOD_VANITY', desc: 'Reclaims hijacked vanity invite codes via Raw TLS lane.' },
  antiScheduledEvents: { label: 'Anti-Scheduled Events', category: 'vectors', code: 'MOD_EVENTS', desc: 'Blocks unauthorized event creation, edits, or deletion.' },
  antiTimeout: { label: 'Anti-Member Timeout Guard', category: 'eviction', code: 'MOD_MBR_TMO', desc: 'Clears unauthorized timeouts & logs warning (never bans; respects WL/Extra Owners).' },
  antiInvite: { label: 'Anti-Invite Leak', category: 'vectors', code: 'MOD_INV_CRT', desc: 'Purges unauthorized server invite links on creation.' },
  antiInviteDelete: { label: 'Anti-Invite Deletion', category: 'vectors', code: 'MOD_INV_DEL', desc: 'Intercepts intentional wiping of existing server invites.' },
  antiAutomodUpdate: { label: 'Anti-AutoMod Tamper', category: 'vectors', code: 'MOD_AUTOMOD', desc: 'Protects native Discord AutoMod rules from tampering.' },
  antiAppCommands: { label: 'Anti-Integration / Apps', category: 'vectors', code: 'MOD_APP_CMD', desc: 'Guards guild integrations and application command scopes.' },
  antiSoundboardCreate: { label: 'Anti-Soundboard Create', category: 'vectors', code: 'MOD_SND_CRT', desc: 'Removes unauthorized soundboard uploads.' },
  antiSoundboardDelete: { label: 'Anti-Soundboard Delete', category: 'vectors', code: 'MOD_SND_DEL', desc: 'Intercepts mass soundboard asset deletion.' }
};

// Lightweight cache for audit-heavy dashboard stats (30s TTL) so frequent UI polls never hammer REST
const guildStatsCache = new Map();
const STATS_CACHE_TTL_MS = 30_000;

function maskEmail(email) {
  if (!email || typeof email !== 'string' || !email.includes('@')) return null;
  const [local, domain] = email.split('@');
  if (!local) return `***@${domain}`;
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}***@${domain}`;
}

async function getCachedStats(guild) {
  const cached = guildStatsCache.get(guild.id);
  const now = Date.now();
  if (cached && now - cached.fetchedAt < STATS_CACHE_TTL_MS) {
    return cached.data;
  }
  const fresh = await fetchDashboardStats(guild).catch(() => null);
  if (fresh) {
    guildStatsCache.set(guild.id, { fetchedAt: now, data: fresh });
  }
  return fresh || cached?.data || null;
}

async function resolveUserMeta(client, guild, userId) {
  const uid = String(userId);
  const member = guild?.members?.cache?.get(uid) || null;
  let user = member?.user || client?.users?.cache?.get(uid) || null;
  if (!user && client?.users?.fetch) {
    user = await client.users.fetch(uid).catch(() => null);
  }
  const rawName = member?.displayName || user?.globalName || user?.username || `User ${uid.slice(-4)}`;
  return {
    id: uid,
    displayName: cleanDisplayName(rawName),
    username: user?.username || uid,
    bot: Boolean(user?.bot),
    avatarUrl: (member || user)?.displayAvatarURL?.({ size: 64 }) || null
  };
}

function resolveGuildChannelSummary(guild, channelId) {
  if (!channelId) return { id: null, name: null, exists: false };
  const ch = guild.channels.cache.get(channelId);
  return {
    id: channelId,
    name: ch ? ch.name : null,
    exists: Boolean(ch)
  };
}

/**
 * Validates permissions, updates guild homeVcId, and connects or disconnects 24/7 voice live.
 */
async function applyHomeVcBinding(guild, channelId) {
  if (!channelId) {
    db.updateGuildConfig(guild.id, { homeVcId: null });
    disconnectHomeVc(guild.id);
    await guild.members.me?.voice?.setChannel(null).catch(() => null);
    return {
      ok: true,
      connected: false,
      homeVcId: null,
      channelName: null,
      message: 'Home Voice Channel unset (!unsethomevc) — bot disconnected from voice.'
    };
  }

  const channel = guild.channels.cache.get(channelId) || await guild.channels.fetch(channelId).catch(() => null);
  if (!channel || !channel.isVoiceBased()) {
    return { ok: false, status: 400, error: 'Selected channel was not found or is not a voice/stage channel.' };
  }

  const me = guild.members.me || await guild.members.fetchMe().catch(() => null);
  const perms = me ? channel.permissionsFor(me) : null;
  if (!perms || !perms.has(PermissionFlagsBits.ViewChannel)) {
    return { ok: false, status: 400, error: `Missing ViewChannel permission in #${channel.name}.` };
  }
  if (!perms.has(PermissionFlagsBits.Connect)) {
    return { ok: false, status: 400, error: `Missing Connect permission in #${channel.name}.` };
  }
  if (
    channel.userLimit > 0 &&
    channel.members.size >= channel.userLimit &&
    !perms.has(PermissionFlagsBits.MoveMembers) &&
    !perms.has(PermissionFlagsBits.Administrator)
  ) {
    return { ok: false, status: 400, error: `Voice channel #${channel.name} is full (${channel.members.size}/${channel.userLimit}).` };
  }

  db.updateGuildConfig(guild.id, { homeVcId: channel.id });
  const res = await connectToHomeVc(guild, channel.id, true);
  const refreshedMe = guild.members.me || me;
  const isConnected = refreshedMe?.voice?.channelId === channel.id || Boolean(res?.success);

  return {
    ok: true,
    connected: isConnected,
    homeVcId: channel.id,
    channelName: channel.name,
    reason: res?.reason || null,
    message: isConnected
      ? `Home VC bound & connected 24/7 to #${channel.name} (!sethomevc).`
      : `Saved #${channel.name} as Home VC, but live connect pending: ${res?.reason || 'Connection timed out'}`
  };
}

function requireAuth(client) {
  return async (req, res, next) => {
    const session = getRequestSession(req);
    if (!session) {
      return res.status(401).json({ ok: false, error: 'Not authenticated. Run !weblogin in Discord for a login link.' });
    }
    const user = client.users.cache.get(session.uid) || await client.users.fetch(session.uid).catch(() => null);
    if (!user) {
      return res.status(401).json({ ok: false, error: 'Discord user session expired or unreachable.' });
    }
    req.dashSession = session;
    req.dashUser = user;
    next();
  };
}

function requireGuildAccess(client, capabilityFlag = null) {
  return async (req, res, next) => {
    const guildId = String(req.params.guildId || '').trim();
    if (!/^\d{15,22}$/.test(guildId)) {
      return res.status(400).json({ ok: false, error: 'Invalid guild ID format.' });
    }
    const guild = client.guilds.cache.get(guildId);
    if (!guild) {
      return res.status(404).json({ ok: false, error: 'Athena Prime is not active in this guild.' });
    }
    const clearance = await getGuildClearance(guild, req.dashUser.id);
    if (!clearance) {
      return res.status(403).json({ ok: false, error: 'Insufficient guild clearance.' });
    }
    if (capabilityFlag && !clearance[capabilityFlag]) {
      return res.status(403).json({
        ok: false,
        error: `Clearance denied: ${clearance.roleLabel} cannot perform this action.`
      });
    }
    req.targetGuild = guild;
    req.clearance = clearance;
    next();
  };
}

export function registerDashboardRoutes(app, client) {
  // Capture valid Host origin for automatic !weblogin base URL resolution
  app.use((req, _res, next) => {
    recordOriginFromRequest(req);
    next();
  });

  // Magic Link Landing Handler (Option 1 Passwordless Auth)
  app.get('/auth/magic', (req, res) => {
    const rawToken = String(req.query?.token || '').trim();
    const consumed = consumeMagicLoginToken(rawToken);
    if (!consumed) {
      return res.redirect('/#auth-expired');
    }
    const cookieVal = createSessionCookieToken(consumed.userId, consumed.guildId);
    setSessionCookie(res, req, cookieVal);
    return res.redirect(consumed.guildId ? `/#dashboard?guild=${encodeURIComponent(consumed.guildId)}` : '/#dashboard');
  });

  const api = express.Router();
  api.use(express.json({ limit: '8mb' }));

  // ---------------------------------------------------------------------------
  // PUBLIC TELEMETRY & AUTH ENDPOINTS
  // ---------------------------------------------------------------------------
  api.get('/public/overview', (_req, res) => {
    const tls = getRawTlsLaneStatus();
    const latestChangelog = CHANGELOG_ENTRIES[0] || { version: 'v4.1.45', headline: 'Athena Web Control Plane', date: '' };
    const guilds = Array.from(client?.guilds?.cache?.values?.() || []);
    let securedCount = 0;
    for (const g of guilds) {
      const cfg = db.getGuildConfig(g.id);
      if (cfg.securityEnabled && cfg.antiNukeEnabled) securedCount++;
    }

    res.json({
      ok: true,
      botReady: Boolean(client?.isReady?.()),
      botTag: client?.user?.tag || 'Athena Prime',
      botAvatar: client?.user?.displayAvatarURL?.({ size: 128 }) || null,
      version: latestChangelog.version,
      changelog: CHANGELOG_ENTRIES.slice(0, 5).map(e => ({
        version: e.version,
        date: e.date,
        headline: sanitizeDiscordWebText(e.headline),
        summary: sanitizeDiscordWebText(e.summary)
      })),
      guildsCount: guilds.length,
      securedGuildsCount: securedCount,
      wsPingMs: client?.ws?.ping > 0 ? Math.round(client.ws.ping) : 0,
      uptimeSec: Math.floor(process.uptime()),
      shieldCount: ALL_ANTINUKE_MODULE_KEYS.length,
      authMode: 'magic_link',
      tls: {
        initialized: tls.initialized,
        totalSockets: tls.totalSockets,
        warmIdleSockets: tls.warmIdleSockets,
        poolCapacity: tls.poolCapacity,
        h2Sessions: tls.h2Sessions || 0,
        h2Capacity: tls.h2Capacity || 8,
        h2StrikesServed: tls.h2StrikesServed || 0,
        strikesServed: tls.strikesServed,
        auxRequestsServed: tls.auxRequestsServed,
        rateLimitHits: tls.rateLimitHits
      }
    });
  });

  // Public + Authenticated Bot Command Directory (complete structured directory + modules)
  api.get('/public/commands', async (_req, res) => {
    try {
      const dir = await getCommandDirectoryData();
      res.json({ ok: true, ...dir });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  api.post('/auth/exchange', (req, res) => {
    const tokenInput = req.body?.token || req.body?.url || '';
    const consumed = consumeMagicLoginToken(tokenInput);
    if (!consumed) {
      return res.status(401).json({
        ok: false,
        error: 'Invalid or expired !weblogin token. Run !weblogin in Discord for a fresh 5-minute link.'
      });
    }
    const cookieVal = createSessionCookieToken(consumed.userId, consumed.guildId);
    setSessionCookie(res, req, cookieVal);
    return res.json({ ok: true, defaultGuildId: consumed.guildId || null });
  });

  api.post('/auth/logout', (req, res) => {
    clearSessionCookie(res, req);
    clearOwnerVaultCookie(res, req);
    res.json({ ok: true });
  });

  api.get('/me', requireAuth(client), async (req, res) => {
    const guilds = await getAccessibleGuilds(client, req.dashUser.id);
    const isBotOwner = isRootBotOwnerId(req.dashUser.id);
    const pwState = getOwnerVaultPasswordState();
    const vaultSession = isBotOwner ? getOwnerVaultSession(req, req.dashUser.id) : null;
    res.json({
      ok: true,
      defaultGuildId: req.dashSession.gid || guilds[0]?.id || null,
      user: {
        id: req.dashUser.id,
        username: req.dashUser.username,
        displayName: cleanDisplayName(req.dashUser.globalName || req.dashUser.username),
        avatarUrl: req.dashUser.displayAvatarURL({ size: 128 }),
        isBotOwner
      },
      ownerVault: isBotOwner
        ? {
            configured: pwState.configured,
            source: pwState.source,
            unlocked: Boolean(vaultSession),
            expiresAt: vaultSession?.exp || null
          }
        : null,
      botAvatar: client?.user?.displayAvatarURL?.({ size: 64, extension: 'png', forceStatic: false }) || null,
      botName: client?.user?.displayName || client?.user?.username || 'Athena Prime',
      guilds
    });
  });

  // ---------------------------------------------------------------------------
  // GUILD FULL STATE & TELEMETRY SNAPSHOT
  // ---------------------------------------------------------------------------
  api.get('/guilds/:guildId/state', requireAuth(client), requireGuildAccess(client), async (req, res) => {
    const guild = req.targetGuild;
    const cfg = db.getGuildConfig(guild.id);
    const isLite = req.query.lite === '1' || req.query.lite === 'true';
    const isSecured = Boolean(cfg.securityEnabled && cfg.antiNukeEnabled);

    const botMe = guild.members.me || (isLite ? null : await guild.members.fetchMe().catch(() => null));
    const allRolePos = guild.roles.cache.map(r => r.position);
    const maxPos = allRolePos.length ? Math.max(...allRolePos) : 0;
    const botPos = botMe?.roles?.highest?.position ?? 0;
    const hasManageRoles = Boolean(
      botMe?.permissions?.has(PermissionFlagsBits.ManageRoles) ||
      botMe?.permissions?.has(PermissionFlagsBits.Administrator)
    );

    const tls = getRawTlsLaneStatus();
    const track = getSecurityTrackingSnapshot(guild.id);
    const antiStrip = getAntiStripTelemetry(guild.id);
    const dashStats = isLite
      ? (guildStatsCache.get(guild.id)?.data || null)
      : await getCachedStats(guild);
    const shardId = Number.isInteger(guild.shardId) ? guild.shardId : 0;

    // Resolve Shields (all 34)
    const modsMap = cfg.antinukeModules || {};
    const shields = ALL_ANTINUKE_MODULE_KEYS.map(key => {
      const meta = SHIELD_METADATA[key] || { label: key, category: 'vectors', code: key.toUpperCase(), desc: '' };
      return {
        key,
        label: meta.label,
        category: meta.category,
        code: meta.code,
        desc: meta.desc,
        enabled: isSecured ? modsMap[key] !== false : false
      };
    });
    const armedCount = shields.filter(s => s.enabled).length;

    // Fast telemetry-only response for 5s !sectrack auto-polling (skips member/whitelist resolution)
    if (isLite) {
      return res.json({
        ok: true,
        lite: true,
        guild: {
          id: guild.id,
          name: guild.name,
          memberCount: guild.memberCount || 0,
          channelCount: guild.channels.cache.size,
          roleCount: guild.roles.cache.size,
          shardId
        },
        security: {
          securityEnabled: Boolean(cfg.securityEnabled),
          antiNukeEnabled: Boolean(cfg.antiNukeEnabled),
          isSecured,
          underAttack: isGuildUnderAttack(guild.id),
          armedCount,
          totalModules: ALL_ANTINUKE_MODULE_KEYS.length,
          integrity: dashStats?.integrity ?? (isSecured ? 100 : 70),
          shields
        },
        telemetry: {
          wsPingMs: client.ws.ping > 0 ? Math.round(client.ws.ping) : 0,
          uptimeSec: Math.floor(process.uptime()),
          tls,
          track,
          antiStrip,
          liveRecords: (db.getSecurityLiveRecords(guild.id, 30) || []).map(r => ({
            ...r,
            message: r?.message ? sanitizeDiscordWebText(r.message) : r?.message,
            summary: r?.summary ? sanitizeDiscordWebText(r.summary) : r?.summary
          }))
        }
      });
    }

    // Resolve Whitelist users & roles + Extra Owners + Bot Whitelist
    const rawWl = db.getAllWhitelists(guild.id);
    const userWlEntries = await Promise.all(
      Object.entries(rawWl.users || {}).map(async ([uid, entry]) => {
        const meta = await resolveUserMeta(client, guild, uid);
        return {
          ...meta,
          modules: Array.isArray(entry?.modules) ? entry.modules : ['all'],
          triggerLimit: Number(entry?.triggerLimit || 0),
          currentUsage: Number(entry?.currentUsage || 0)
        };
      })
    );

    const roleWlEntries = Object.entries(rawWl.roles || {}).map(([rid, entry]) => {
      const role = guild.roles.cache.get(rid);
      return {
        id: rid,
        name: role ? role.name : `Deleted Role (${rid.slice(-4)})`,
        colorHex: role?.hexColor && role.hexColor !== '#000000' ? role.hexColor : '#00f0ff',
        modules: Array.isArray(entry?.modules) ? entry.modules : ['all'],
        triggerLimit: Number(entry?.triggerLimit || 0),
        currentUsage: Number(entry?.currentUsage || 0)
      };
    });

    const extraOwnerIds = db.getExtraOwners(guild.id) || [];
    const extraOwners = await Promise.all(extraOwnerIds.map(uid => resolveUserMeta(client, guild, uid)));

    const botWlIds = db.getBotWhitelist(guild.id) || [];
    const botWhitelist = await Promise.all(botWlIds.map(bid => resolveUserMeta(client, guild, bid)));

    // Searchable picklists (safe cached subset up to 150) for quick modal dropdowns
    const availableRoles = guild.roles.cache
      .filter(r => r.id !== guild.roles.everyone.id && !r.managed)
      .sort((a, b) => b.position - a.position)
      .first(100)
      .map(r => ({ id: r.id, name: r.name, position: r.position }));

    const cachedMembers = guild.members.cache
      .first(120)
      .map(m => ({
        id: m.id,
        displayName: cleanDisplayName(m.displayName || m.user?.username || m.id),
        username: m.user?.username || m.id,
        bot: Boolean(m.user?.bot)
      }));

    // Honeypot state (aligned with getHoneypotSnapshot)
    const incidents = db.getIncidents(guild.id, 100);
    const honeypotChannel = resolveGuildChannelSummary(guild, cfg.honeypotChannelId);
    const honeypotRole = cfg.honeypotRoleId ? guild.roles.cache.get(cfg.honeypotRoleId) : null;
    const honeypotTriggers = incidents.filter(i => i.type === 'HONEYPOT_TRIGGER').length;

    // Quarantined members
    const rawQuarantines = db.getQuarantinedInGuild(guild.id) || [];
    const quarantined = await Promise.all(rawQuarantines.map(async q => {
      const meta = await resolveUserMeta(client, guild, q.userId);
      return { ...meta, ...q };
    }));

    // TagDrag rules
    const tagDragCfg = db.getTagDragConfig(guild.id);

    // Time Machine & Infra snapshots
    const tmSnapshots = (db.getTimeMachineSnapshots(guild.id) || []).slice(0, 15).map(s => ({
      id: s.id,
      timestamp: s.timestamp,
      label: s.label,
      creatorId: s.creatorId,
      creatorTag: s.creatorTag,
      channelsCount: s.channelsCount,
      rolesCount: s.rolesCount
    }));
    const infraSnap = db.cache?.infraSnapshots?.[guild.id] || null;
    const rollingSnaps = db.cache?.serverSnapshots?.[guild.id] || [];

    // Synced feature channels visibility (Database ID verification parity)
    const countingCfg = db.getCounting(guild.id);
    const welcomeCfg = db.getWelcomeConfig(guild.id);
    const leaveCfg = db.getLeaveConfig(guild.id);
    const rateChId = db.getRateChannel(guild.id);
    const slMods = cfg.serverLogs?.modules || {};
    const resolveLogMod = (modKey) => {
      const m = slMods[modKey];
      if (m && m.enabled === false) return null;
      return m?.channelId || (cfg.serverLogs?.enabled ? cfg.serverLogs?.defaultChannelId : null) || null;
    };
    const firstActiveModCh = Object.values(slMods).find(m => m?.enabled !== false && m?.channelId)?.channelId || null;
    const resolvedServerLogChId = cfg.serverLogs?.defaultChannelId || firstActiveModCh;
    const voiceLogChId = resolveLogMod('voice');
    const leaveLogChId = resolveLogMod('leaves');
    const inviteLogChId = cfg.inviteChannelId || resolveLogMod('invites');
    const syncSummary = {
      welcome: { enabled: Boolean(welcomeCfg?.enabled), channel: resolveGuildChannelSummary(guild, welcomeCfg?.channelId) },
      leave: { enabled: Boolean(leaveCfg?.enabled), channel: resolveGuildChannelSummary(guild, leaveCfg?.channelId) },
      serverLogs: { enabled: Boolean(cfg.serverLogs?.enabled && resolvedServerLogChId), channel: resolveGuildChannelSummary(guild, resolvedServerLogChId) },
      voiceLog: { enabled: Boolean(voiceLogChId), channel: resolveGuildChannelSummary(guild, voiceLogChId) },
      leaveLog: { enabled: Boolean(leaveLogChId), channel: resolveGuildChannelSummary(guild, leaveLogChId) },
      deleteLog: { enabled: Boolean(cfg.serverLogs?.modules?.msgDeletes?.enabled), channel: resolveGuildChannelSummary(guild, cfg.serverLogs?.modules?.msgDeletes?.channelId) },
      securityLog: { enabled: Boolean(cfg.securityLogChannelId || cfg.logChannel), channel: resolveGuildChannelSummary(guild, cfg.securityLogChannelId || cfg.logChannel) },
      inviteLog: { enabled: Boolean(inviteLogChId), channel: resolveGuildChannelSummary(guild, inviteLogChId) },
      rate: { enabled: Boolean(rateChId), channel: resolveGuildChannelSummary(guild, rateChId) },
      quote: { enabled: Boolean(cfg.quoteChannelId), channel: resolveGuildChannelSummary(guild, cfg.quoteChannelId) },
      counting: { enabled: Boolean(countingCfg?.channelId), currentCount: countingCfg?.currentCount || 0, channel: resolveGuildChannelSummary(guild, countingCfg?.channelId) },
      homeVc: { enabled: Boolean(cfg.homeVcId), channel: resolveGuildChannelSummary(guild, cfg.homeVcId) },
      dashboardChannel: { enabled: Boolean(cfg.dashboardChannelId), channel: resolveGuildChannelSummary(guild, cfg.dashboardChannelId) }
    };

    res.json({
      ok: true,
      guild: {
        id: guild.id,
        name: guild.name,
        iconUrl: guild.iconURL({ size: 128 }) || null,
        memberCount: guild.memberCount || 0,
        channelCount: guild.channels.cache.size,
        roleCount: guild.roles.cache.size,
        ownerId: guild.ownerId,
        shardId,
        // Guild-specific bot avatar (server profile pic if set, else global avatar)
        botGuildAvatar: botMe?.displayAvatarURL?.({ size: 64, forceStatic: false }) || client?.user?.displayAvatarURL?.({ size: 64 }) || null,
        hierarchy: {
          botPos,
          maxPos,
          meetsTop3: botPos >= maxPos - 2,
          meetsMemberCount: (guild.memberCount || 0) >= 200,
          hasManageRoles,
          hasBotBypass: Boolean(cfg.botOwnerBypass)
        }
      },
      clearance: req.clearance,
      security: {
        securityEnabled: Boolean(cfg.securityEnabled),
        antiNukeEnabled: Boolean(cfg.antiNukeEnabled),
        securityDbId: cfg.securityDbId || null,
        securityRegisteredAt: cfg.securityRegisteredAt || null,
        isSecured,
        underAttack: isGuildUnderAttack(guild.id),
        armedCount,
        totalModules: ALL_ANTINUKE_MODULE_KEYS.length,
        antiNukePunishment: cfg.antiNukePunishment || 'ban',
        antiNukeThreshold: cfg.antiNukeThreshold || 1,
        twoFactorVerified: Boolean(cfg.twoFactorVerified),
        twoFactorEmailMasked: maskEmail(cfg.twoFactorEmail),
        pendingDisarmChallenge: Boolean(
          cfg.pendingAction === 'disable_all' &&
          cfg.pendingTwoFactorExpiresAt &&
          cfg.pendingTwoFactorExpiresAt > Date.now()
        ),
        integrity: dashStats?.integrity ?? (isSecured ? 100 : 70),
        metrics: dashStats?.metrics || null,
        shields
      },
      telemetry: {
        wsPingMs: client.ws.ping > 0 ? Math.round(client.ws.ping) : 0,
        uptimeSec: Math.floor(process.uptime()),
        tls,
        track,
        antiStrip,
        liveRecords: (db.getSecurityLiveRecords(guild.id, 30) || []).map(r => ({
          ...r,
          message: r?.message ? sanitizeDiscordWebText(r.message) : r?.message,
          summary: r?.summary ? sanitizeDiscordWebText(r.summary) : r?.summary
        })),
        auditDigest: (dashStats?.logs || []).map(l => typeof l === 'string' ? sanitizeDiscordWebText(l) : l)
      },
      access: {
        whitelists: {
          users: userWlEntries,
          roles: roleWlEntries
        },
        extraOwners,
        botWhitelist,
        availableRoles,
        cachedMembers
      },
      controls: {
        automod: {
          antiLinkEnabled: !(cfg.allowAllLinks === true) && cfg.antiLinkEnabled !== false,
          allowAllLinks: cfg.allowAllLinks === true,
          antiInviteEnabled: !(cfg.allowInvitesGlobally === true) && cfg.antiInviteEnabled !== false,
          allowInvitesGlobally: cfg.allowInvitesGlobally === true,
          antiSpamEnabled: cfg.antiSpamEnabled === true || (cfg.antiSpamEnabled !== false && cfg.antiFloodEnabled !== false),
          antiSpamMentionEnabled: cfg.antiSpamMentionEnabled === true,
          antiFloodEnabled: cfg.antiFloodEnabled === true || cfg.antiSpamEnabled === true || (cfg.antiFloodEnabled !== false && cfg.antiSpamEnabled !== false),
          wordFilterEnabled: cfg.wordFilterEnabled !== false,
          bigFontsEnabled: cfg.bigFontsEnabled !== false,
          hiddenUrlEnabled: cfg.hiddenUrlEnabled !== false,
          fileCheckEnabled: cfg.fileCheckEnabled !== false,
          selfbotDetectionEnabled: cfg.selfbotDetectionEnabled !== false,
          aiToxicityEnabled: Boolean(cfg.aiToxicityEnabled),
          antiGhostPing: Boolean(cfg.antiGhostPing),
          maxWarnings: cfg.maxWarnings ?? 3,
          linkAllowedChannel: cfg.linkAllowedChannel || cfg.urlAllowedChannel || cfg.antiLinkAllowedChannel || '',
          inviteAllowedChannel: cfg.inviteAllowedChannel || '',
          blacklistWords: Array.isArray(cfg.blacklistWords) ? cfg.blacklistWords : [],
          allowedLinks: Array.isArray(cfg.allowedLinks) ? cfg.allowedLinks : [],
          linkBypassRoles: Array.isArray(cfg.linkBypassRoles) ? cfg.linkBypassRoles : [],
          inviteBypassRoles: Array.isArray(cfg.inviteBypassRoles) ? cfg.inviteBypassRoles : [],
          antiSpamMentionBypassRoles: Array.isArray(cfg.antiSpamMentionBypassRoles) ? cfg.antiSpamMentionBypassRoles : [],
          automodBypasses: (cfg.automodBypasses && typeof cfg.automodBypasses === 'object') ? cfg.automodBypasses : {}
        },
        defense: (() => {
          const mmActive = db.isModModeActive ? db.isModModeActive(guild.id) : false;
          const mm = mmActive && db.getModMode ? db.getModMode(guild.id) : null;
          const ld = db.getLockdownSnapshot ? db.getLockdownSnapshot(guild.id) : null;
          return {
            raidMode: Boolean(cfg.raidMode),
            raidAutoShield: Boolean(cfg.raidAutoShield),
            raidJoinThreshold: cfg.raidJoinThreshold ?? 8,
            raidJoinWindowSec: Math.max(1, Math.round((cfg.raidJoinWindowMs || 5000) / 1000)),
            anomalyDetection: cfg.anomalyDetection || { enabled: true, threshold: 4, windowSeconds: 15, action: 'softlock' },
            dualKey: cfg.dualKey || { enabled: false, protectedCommands: ['unbanall', 'emergency', 'wipeemojis', 'lockdown', 'nuke'] },
            modMode: mm ? { active: true, expiresAt: mm.expiresAt, startedBy: mm.startedBy } : { active: false, expiresAt: null, startedBy: null },
            lockdown: ld ? { active: true, tier: ld.tier, tierLabel: ld.tierLabel || 'Lockdown', channelsCount: ld.channels?.length || 0 } : { active: false }
          };
        })(),
        honeypot: {
          armed: honeypotChannel.exists,
          channelId: honeypotChannel.id,
          channelName: honeypotChannel.name,
          roleId: honeypotRole?.id || cfg.honeypotRoleId || null,
          roleName: honeypotRole?.name || null,
          punishment: (cfg.honeypotPunishment || 'ban').toLowerCase(),
          timeoutMinutes: cfg.honeypotTimeoutMinutes ?? 15,
          triggersCount: honeypotTriggers
        },
        tagdrag: {
          rules: tagDragCfg.rules || []
        },
        backups: {
          snapshots: tmSnapshots,
          rollingSnapshotsCount: Array.isArray(rollingSnaps) ? rollingSnaps.length : 0,
          infraLastUpdated: infraSnap?.lastUpdated || rollingSnaps?.[0]?.timestamp || null,
          channelsTracked: infraSnap?.channels?.length || guild.channels.cache.size,
          rolesTracked: infraSnap?.roles?.length || guild.roles.cache.size,
          overridesTracked: guild.channels.cache.reduce((acc, c) => acc + (c.permissionOverwrites?.cache?.size || 0), 0),
          vanityCode: guild.vanityURLCode || null
        }
      },
      incidents: (incidents || []).map(inc => ({
        ...inc,
        reason: inc?.reason ? sanitizeDiscordWebText(inc.reason) : inc?.reason,
        summary: inc?.summary ? sanitizeDiscordWebText(inc.summary) : inc?.summary,
        message: inc?.message ? sanitizeDiscordWebText(inc.message) : inc?.message
      })),
      quarantined,
      syncSummary
    });
  });

  // ---------------------------------------------------------------------------
  // SECURITY ARM / DISARM (WITH 2FA CHALLENGE GATE FOR TIER 0)
  // ---------------------------------------------------------------------------
  api.post('/guilds/:guildId/security/arm', requireAuth(client), requireGuildAccess(client, 'canArm'), async (req, res) => {
    const guild = req.targetGuild;
    const isBotOwner = isRootBotOwnerId(req.dashUser.id);
    const botMember = guild.members.me || await guild.members.fetchMe().catch(() => null);

    if (!isBotOwner) {
      const reqCheck = checkSecurityRequirements(guild, req.dashUser);
      if (!reqCheck.canEnable) {
        return res.status(400).json({
          ok: false,
          error: reqCheck.reasons.map(r => sanitizeDiscordWebText(r)).join(' ') || 'Pre-activation security requirements are not met.'
        });
      }
    }

    const hasManageRoles = Boolean(
      botMember?.permissions?.has(PermissionFlagsBits.ManageRoles) ||
      botMember?.permissions?.has(PermissionFlagsBits.Administrator)
    );
    if (!hasManageRoles) {
      return res.status(400).json({
        ok: false,
        error: 'Athena lacks Manage Roles / Administrator permission required for persistence sentinels.'
      });
    }

    const ok = await runSecurityEnableSequence(guild, async () => {}, req.dashUser).catch(err => {
      console.error('[WebDash Arm Error]', err);
      return false;
    });
    if (!ok) {
      return res.status(500).json({ ok: false, error: 'Failed to arm security sequence. Check bot permissions and role position.' });
    }

    snapshotGuildInfrastructure(guild);
    guildStatsCache.delete(guild.id);
    logToSecurityChannel(
      guild,
      cv2.log(
        `Web Dashboard Security Armed | ${TICK_EMOJI}`,
        `${formatUserLink(req.dashUser, guild)} armed all **${ALL_ANTINUKE_MODULE_KEYS.length} Anti-Nuke Shields** via Web Dashboard.`
      )
    );

    res.json({ ok: true, message: `All ${ALL_ANTINUKE_MODULE_KEYS.length} Anti-Nuke Shields & persistence sentinels armed.` });
  });

  api.post('/guilds/:guildId/security/disarm/challenge', requireAuth(client), requireGuildAccess(client, 'canDisarm'), async (req, res) => {
    const guild = req.targetGuild;
    const cfg = db.getGuildConfig(guild.id);
    if (!cfg.securityEnabled && !cfg.antiNukeEnabled) {
      return res.status(400).json({ ok: false, error: 'Security is already disarmed on this server.' });
    }

    if (cfg.twoFactorVerified && cfg.twoFactorEmail) {
      const code2fa = crypto.randomInt(100000, 1000000).toString();
      db.updateGuildConfig(guild.id, {
        pendingTwoFactorCode: code2fa,
        pendingTwoFactorExpiresAt: Date.now() + 10 * 60 * 1000,
        pendingTwoFactorAttempts: 0,
        pendingAction: 'disable_all'
      });

      let emailDispatched = true;
      let mailNote = '';
      try {
        const { send2FACode } = await import('../utils/mailer.js');
        await send2FACode(cfg.twoFactorEmail, code2fa, guild.name);
      } catch (err) {
        emailDispatched = false;
        mailNote = err?.message || 'SMTP dispatch error';
        console.log('[WebDash 2FA SMTP Blocked]', mailNote);
      }

      return res.json({
        ok: true,
        requiresOtp: true,
        emailDispatched,
        emailMasked: maskEmail(cfg.twoFactorEmail),
        message: emailDispatched
          ? `6-digit OTP dispatched to ${maskEmail(cfg.twoFactorEmail)}. Enter within 10 minutes.`
          : `SMTP failed (${mailNote}). Check server console for the active 6-digit OTP.`
      });
    }

    return res.json({
      ok: true,
      requiresOtp: false,
      requiresConfirmPhrase: true,
      message: 'Gmail 2FA is not bound on this server. Confirm with DISARM to disengage shields.'
    });
  });

  api.post('/guilds/:guildId/security/disarm/confirm', requireAuth(client), requireGuildAccess(client, 'canDisarm'), async (req, res) => {
    const guild = req.targetGuild;
    const cfg = db.getGuildConfig(guild.id);
    if (!cfg.securityEnabled && !cfg.antiNukeEnabled) {
      return res.status(400).json({ ok: false, error: 'Security is already disarmed on this server.' });
    }
    const has2FA = Boolean(cfg.twoFactorVerified && cfg.twoFactorEmail);

    if (has2FA) {
      const inputCode = String(req.body?.code || '').trim();
      if (!/^\d{6}$/.test(inputCode)) {
        return res.status(400).json({ ok: false, error: 'Enter the 6-digit verification OTP.' });
      }
      if (!cfg.pendingTwoFactorCode || !cfg.pendingTwoFactorExpiresAt || Date.now() > cfg.pendingTwoFactorExpiresAt) {
        db.updateGuildConfig(guild.id, { pendingTwoFactorCode: null, pendingTwoFactorExpiresAt: null, pendingTwoFactorAttempts: 0, pendingAction: null });
        return res.status(400).json({ ok: false, error: '2FA challenge expired. Request a new OTP code.' });
      }
      if (String(cfg.pendingTwoFactorCode).trim() !== inputCode) {
        const attempts = (cfg.pendingTwoFactorAttempts || 0) + 1;
        if (attempts >= 5) {
          db.updateGuildConfig(guild.id, { pendingTwoFactorCode: null, pendingTwoFactorExpiresAt: null, pendingTwoFactorAttempts: 0, pendingAction: null });
          return res.status(403).json({ ok: false, error: 'Too many failed OTP attempts. Challenge invalidated.' });
        }
        db.updateGuildConfig(guild.id, { pendingTwoFactorAttempts: attempts });
        return res.status(403).json({ ok: false, error: `Incorrect 2FA OTP (${attempts}/5 attempts).` });
      }

      db.updateGuildConfig(guild.id, {
        pendingTwoFactorCode: null,
        pendingTwoFactorExpiresAt: null,
        pendingTwoFactorAttempts: 0,
        pendingAction: null
      });
    } else {
      const phrase = String(req.body?.confirmPhrase || '').trim().toUpperCase();
      if (phrase !== 'DISARM') {
        return res.status(400).json({ ok: false, error: 'Type DISARM to confirm disengaging all security shields.' });
      }
    }

    const member = guild.members.cache.get(req.dashUser.id) || req.dashUser;
    await handleSecurityToggleAll(guild, member, false);
    guildStatsCache.delete(guild.id);
    logToSecurityChannel(
      guild,
      cv2.log(
        `Web Dashboard Security Disarmed | ${WARN_EMOJI}`,
        `${formatUserLink(req.dashUser, guild)} disengaged all **${ALL_ANTINUKE_MODULE_KEYS.length} Anti-Nuke Shields** via Web Dashboard 2FA Gate.`
      )
    );

    res.json({ ok: true, message: `All ${ALL_ANTINUKE_MODULE_KEYS.length} shields disengaged and persistence roles removed.` });
  });

  api.post('/guilds/:guildId/modules/toggle', requireAuth(client), requireGuildAccess(client, 'canToggleModules'), (req, res) => {
    const guild = req.targetGuild;
    const moduleKey = String(req.body?.moduleKey || '').trim();
    const enabled = Boolean(req.body?.enabled);

    if (!enabled && !req.clearance.canDisarm) {
      return res.status(403).json({
        ok: false,
        error: 'Only the Server Owner or Bot Owner can disable active Anti-Nuke shields.'
      });
    }

    if (!ALL_ANTINUKE_MODULE_KEYS.includes(moduleKey)) {
      return res.status(400).json({ ok: false, error: 'Unknown Anti-Nuke module key.' });
    }

    const cfg = db.getGuildConfig(guild.id);
    if (!cfg.securityEnabled || !cfg.antiNukeEnabled) {
      return res.status(400).json({ ok: false, error: 'Arm Master Security first before toggling individual modules.' });
    }

    const nextMods = { ...(cfg.antinukeModules || {}), [moduleKey]: enabled };
    db.updateGuildConfig(guild.id, { antinukeModules: nextMods });

    logToSecurityChannel(
      guild,
      cv2.log(
        `Web Shield Module Toggle | ${enabled ? TICK_EMOJI : WARN_EMOJI}`,
        `${formatUserLink(req.dashUser, guild)} set \`${moduleKey}\` to **${enabled ? 'ARMED' : 'DISABLED'}** via Web Dashboard.`
      )
    );

    res.json({ ok: true, moduleKey, enabled });
  });

  // ---------------------------------------------------------------------------
  // WHITELIST, EXTRA OWNERS, & BOT WHITELIST ACCESS CONTROL
  // ---------------------------------------------------------------------------
  api.post('/guilds/:guildId/whitelist/save', requireAuth(client), requireGuildAccess(client, 'canManageWhitelist'), async (req, res) => {
    const guild = req.targetGuild;
    const type = req.body?.type === 'roles' ? 'roles' : 'users';
    const targetId = String(req.body?.targetId || '').replace(/[<@!&>]/g, '').trim();
    if (!/^\d{15,22}$/.test(targetId)) {
      return res.status(400).json({ ok: false, error: 'Provide a valid Discord User or Role ID.' });
    }

    let rawMods = Array.isArray(req.body?.modules) ? req.body.modules.map(m => String(m).trim()).filter(Boolean) : ['all'];
    if (rawMods.length === 0 || rawMods.includes('all')) rawMods = ['all'];
    const triggerLimit = Math.max(0, Math.min(1000, Number.parseInt(req.body?.triggerLimit || '0', 10) || 0));

    if (type === 'roles' && !guild.roles.cache.has(targetId)) {
      return res.status(404).json({ ok: false, error: 'Role ID not found in this server.' });
    }

    db.updateWhitelist(guild.id, targetId, type, {
      modules: rawMods,
      triggerLimit,
      currentUsage: 0
    });

    logToSecurityChannel(
      guild,
      cv2.log(
        `Web Whitelist Updated | ${TICK_EMOJI}`,
        `${formatUserLink(req.dashUser, guild)} whitelisted **${type === 'roles' ? `Role ${targetId}` : formatUserLink(targetId, guild)}** (${rawMods.join(', ')}, limit: ${triggerLimit === 0 ? 'Unlimited' : triggerLimit}).`
      )
    );

    res.json({ ok: true, message: 'Whitelist entry saved into O(1) security table.' });
  });

  api.post('/guilds/:guildId/whitelist/remove', requireAuth(client), requireGuildAccess(client, 'canManageWhitelist'), (req, res) => {
    const guild = req.targetGuild;
    const type = req.body?.type === 'roles' ? 'roles' : 'users';
    const targetId = String(req.body?.targetId || '').trim();
    if (!/^\d{15,22}$/.test(targetId)) {
      return res.status(400).json({ ok: false, error: 'Invalid target ID.' });
    }
    db.updateWhitelist(guild.id, targetId, type, null);
    logToSecurityChannel(
      guild,
      cv2.log(
        `Web Whitelist Revoked | ${WARN_EMOJI}`,
        `${formatUserLink(req.dashUser, guild)} revoked whitelist clearance for \`${targetId}\` (${type}).`
      )
    );
    res.json({ ok: true, message: 'Whitelist clearance revoked.' });
  });

  api.post('/guilds/:guildId/extra-owners/add', requireAuth(client), requireGuildAccess(client, 'canManageExtraOwners'), async (req, res) => {
    const guild = req.targetGuild;
    const targetId = String(req.body?.userId || '').replace(/[<@!>]/g, '').trim();
    if (!/^\d{15,22}$/.test(targetId)) {
      return res.status(400).json({ ok: false, error: 'Provide a valid Discord User ID.' });
    }
    if (targetId === guild.ownerId) {
      return res.status(400).json({ ok: false, error: 'The Server Owner already holds Tier-0 Root clearance.' });
    }
    const targetUser = await client.users.fetch(targetId).catch(() => null);
    if (!targetUser) {
      return res.status(404).json({ ok: false, error: 'Could not resolve Discord user ID.' });
    }
    if (targetUser.bot) {
      return res.status(400).json({ ok: false, error: 'Bots cannot be granted Extra Owner status. Use Bot Whitelist instead.' });
    }

    const added = db.addExtraOwner(guild.id, targetId);
    if (added) {
      logToSecurityChannel(
        guild,
        cv2.log(
          `Extra Owner Granted (Web) | ${TICK_EMOJI}`,
          `${formatUserLink(req.dashUser, guild)} granted **Tier-1 Extra Owner** status to ${formatUserLink(targetUser, guild)}.`
        )
      );
    }
    res.json({ ok: true, added, message: added ? 'Extra Owner authorized.' : 'User is already an Extra Owner.' });
  });

  api.post('/guilds/:guildId/extra-owners/remove', requireAuth(client), requireGuildAccess(client, 'canManageExtraOwners'), (req, res) => {
    const guild = req.targetGuild;
    const targetId = String(req.body?.userId || '').trim();
    if (!/^\d{15,22}$/.test(targetId)) {
      return res.status(400).json({ ok: false, error: 'Invalid User ID.' });
    }
    const removed = db.removeExtraOwner(guild.id, targetId);
    if (removed) {
      logToSecurityChannel(
        guild,
        cv2.log(
          `Extra Owner Revoked (Web) | ${WARN_EMOJI}`,
          `${formatUserLink(req.dashUser, guild)} revoked Extra Owner status from ${formatUserLink(targetId, guild)}.`
        )
      );
    }
    res.json({ ok: true, removed, message: removed ? 'Extra Owner revoked.' : 'User was not listed as Extra Owner.' });
  });

  api.post('/guilds/:guildId/bot-whitelist/add', requireAuth(client), requireGuildAccess(client, 'canManageExtraOwners'), async (req, res) => {
    const guild = req.targetGuild;
    const botId = String(req.body?.botId || '').replace(/[<@!>]/g, '').trim();
    if (!/^\d{15,22}$/.test(botId)) {
      return res.status(400).json({ ok: false, error: 'Provide a valid Discord Bot Application/User ID.' });
    }
    const botUser = await client.users.fetch(botId).catch(() => null);
    if (!botUser) {
      return res.status(404).json({ ok: false, error: 'Bot user ID could not be resolved.' });
    }
    if (!botUser.bot) {
      return res.status(400).json({ ok: false, error: 'That ID belongs to a human user, not a bot application.' });
    }
    db.addBotToWhitelist(guild.id, botId);
    logToSecurityChannel(
      guild,
      cv2.log(
        `Bot Whitelisted (Web) | ${TICK_EMOJI}`,
        `${formatUserLink(req.dashUser, guild)} added bot ${formatUserLink(botUser, guild)} (\`${botId}\`) to the guild Bot Whitelist.`
      )
    );
    res.json({ ok: true, message: `Added ${botUser.username} to Bot Whitelist.` });
  });

  api.post('/guilds/:guildId/bot-whitelist/remove', requireAuth(client), requireGuildAccess(client, 'canManageExtraOwners'), (req, res) => {
    const guild = req.targetGuild;
    const botId = String(req.body?.botId || '').trim();
    if (!/^\d{15,22}$/.test(botId)) {
      return res.status(400).json({ ok: false, error: 'Invalid Bot ID.' });
    }
    const removed = db.removeBotFromWhitelist(guild.id, botId);
    logToSecurityChannel(
      guild,
      cv2.log(
        `Bot WhitelistRemoved (Web) | ${WARN_EMOJI}`,
        `${formatUserLink(req.dashUser, guild)} removed bot \`${botId}\` from the Bot Whitelist (Zero Immunity active).`
      )
    );
    res.json({ ok: true, removed, message: 'Bot removed from whitelist.' });
  });

  // ---------------------------------------------------------------------------
  // EXTRA CONTROLS: AUTOMOD, BLACKLIST WORDS, ALLOWED LINKS, HONEYPOT, DEFENSE, TAGDRAG, SNAPSHOTS
  // ---------------------------------------------------------------------------
  api.post('/guilds/:guildId/automod', requireAuth(client), requireGuildAccess(client, 'canManageControls'), (req, res) => {
    const guild = req.targetGuild;
    const cfg = db.getGuildConfig(guild.id);
    const { action, word, domain, field, op, roleId, toggles } = req.body || {};

    if (action === 'add_word') {
      const clean = String(word || '').trim().toLowerCase();
      if (!clean || clean.length > 64) {
        return res.status(400).json({ ok: false, error: 'Enter a valid blacklisted word or phrase (1-64 chars).' });
      }
      const added = db.addBlacklistWord(guild.id, clean);
      return res.json({ ok: true, added, blacklistWords: db.getGuildConfig(guild.id).blacklistWords });
    }

    if (action === 'remove_word') {
      const clean = String(word || '').trim().toLowerCase();
      const removed = db.removeBlacklistWord(guild.id, clean);
      return res.json({ ok: true, removed, blacklistWords: db.getGuildConfig(guild.id).blacklistWords });
    }

    if (action === 'add_allowed_link') {
      const clean = String(domain || '').trim().toLowerCase().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
      if (!clean || clean.length > 120 || !clean.includes('.')) {
        return res.status(400).json({ ok: false, error: 'Enter a valid domain (e.g. youtube.com or tenor.com).' });
      }
      const added = db.addAllowedLink ? db.addAllowedLink(guild.id, clean) : false;
      return res.json({ ok: true, added, allowedLinks: db.getGuildConfig(guild.id).allowedLinks || [] });
    }

    if (action === 'remove_allowed_link') {
      const clean = String(domain || '').trim().toLowerCase();
      const removed = db.removeAllowedLink ? db.removeAllowedLink(guild.id, clean) : false;
      return res.json({ ok: true, removed, allowedLinks: db.getGuildConfig(guild.id).allowedLinks || [] });
    }

    if (action === 'bypass_role') {
      const allowedFields = new Set(['linkBypassRoles', 'inviteBypassRoles', 'antiSpamMentionBypassRoles']);
      if (!allowedFields.has(field)) {
        return res.status(400).json({ ok: false, error: 'Unsupported bypass role field.' });
      }
      const rid = cleanId(roleId);
      if (!/^\d{15,22}$/.test(rid)) {
        return res.status(400).json({ ok: false, error: 'Valid Discord Role ID is required.' });
      }
      const current = Array.isArray(cfg[field]) ? [...cfg[field]] : [];
      const next = op === 'remove'
        ? current.filter(id => id !== rid)
        : (current.includes(rid) ? current : [...current, rid]);
      db.updateGuildConfig(guild.id, { [field]: next });
      return res.json({ ok: true, [field]: next });
    }

    if (action === 'set_channels_warn') {
      const updates = {};
      if (req.body?.maxWarnings !== undefined) {
        updates.maxWarnings = Math.max(1, Math.min(10, Number.parseInt(req.body.maxWarnings, 10) || 3));
      }
      if (req.body?.linkAllowedChannel !== undefined) {
        const chId = cleanId(req.body.linkAllowedChannel) || null;
        updates.linkAllowedChannel = chId;
        updates.urlAllowedChannel = chId;
        updates.antiLinkAllowedChannel = chId;
      }
      if (req.body?.inviteAllowedChannel !== undefined) {
        updates.inviteAllowedChannel = cleanId(req.body.inviteAllowedChannel) || null;
      }
      if (Object.keys(updates).length === 0) {
        return res.status(400).json({ ok: false, error: 'No AutoMod channel or maxWarnings updates supplied.' });
      }
      db.updateGuildConfig(guild.id, updates);
      return res.json({ ok: true, message: 'AutoMod thresholds & allowed channels updated.' });
    }

    if (action === 'granular_bypass') {
      const rid = cleanId(roleId);
      if (!/^\d{15,22}$/.test(rid)) {
        return res.status(400).json({ ok: false, error: 'Valid Discord Role ID is required.' });
      }
      const allowedBypassKeys = new Set([
        'Anti Invite', 'Swear Words', 'URL Filter', 'Spam Filter',
        'Mass Mentions', 'Anti Flood', 'Hidden URL Filter',
        'Selfbot Detection', 'File Check', 'Big Fonts', 'AI Toxicity', 'all'
      ]);
      const filters = Array.isArray(req.body?.filters)
        ? req.body.filters.map(f => String(f || '').trim()).filter(f => allowedBypassKeys.has(f))
        : [];
      const bypasses = { ...(cfg.automodBypasses || {}) };
      if (filters.length === 0) delete bypasses[rid];
      else bypasses[rid] = [...new Set(filters)];
      db.updateGuildConfig(guild.id, { automodBypasses: bypasses });
      return res.json({ ok: true, automodBypasses: bypasses, message: 'Granular role bypass updated.' });
    }

    if (toggles && typeof toggles === 'object') {
      const updates = {};
      const allowedBoolKeys = [
        'antiLinkEnabled',
        'allowAllLinks',
        'antiInviteEnabled',
        'allowInvitesGlobally',
        'antiSpamEnabled',
        'antiSpamMentionEnabled',
        'antiFloodEnabled',
        'wordFilterEnabled',
        'bigFontsEnabled',
        'hiddenUrlEnabled',
        'fileCheckEnabled',
        'selfbotDetectionEnabled',
        'aiToxicityEnabled',
        'antiGhostPing'
      ];
      for (const k of allowedBoolKeys) {
        if (typeof toggles[k] === 'boolean') {
          updates[k] = toggles[k];
        }
      }
      if (typeof toggles.antiLinkEnabled === 'boolean' && toggles.allowAllLinks === undefined) {
        updates.allowAllLinks = !toggles.antiLinkEnabled;
      } else if (typeof toggles.allowAllLinks === 'boolean' && toggles.antiLinkEnabled === undefined) {
        updates.antiLinkEnabled = !toggles.allowAllLinks;
      }
      if (typeof toggles.antiInviteEnabled === 'boolean' && toggles.allowInvitesGlobally === undefined) {
        updates.allowInvitesGlobally = !toggles.antiInviteEnabled;
      } else if (typeof toggles.allowInvitesGlobally === 'boolean' && toggles.antiInviteEnabled === undefined) {
        updates.antiInviteEnabled = !toggles.allowInvitesGlobally;
      }
      if (typeof toggles.antiFloodEnabled === 'boolean' && toggles.antiSpamEnabled === undefined) {
        updates.antiSpamEnabled = toggles.antiFloodEnabled;
      } else if (typeof toggles.antiSpamEnabled === 'boolean' && toggles.antiFloodEnabled === undefined) {
        updates.antiFloodEnabled = toggles.antiSpamEnabled;
      }

      db.updateGuildConfig(guild.id, updates);
      logToSecurityChannel(
        guild,
        cv2.log(
          `AutoMod Matrix Updated (Web) | ${TICK_EMOJI}`,
          `${formatUserLink(req.dashUser, guild)} updated AutoMod & Heuristic settings via Web Dashboard.`
        )
      );
      return res.json({ ok: true, message: 'AutoMod matrix updated.' });
    }

    res.status(400).json({ ok: false, error: 'Unsupported automod payload.' });
  });

  api.post('/guilds/:guildId/defense-config', requireAuth(client), requireGuildAccess(client, 'canManageControls'), async (req, res) => {
    const guild = req.targetGuild;
    const cfg = db.getGuildConfig(guild.id);
    const b = req.body || {};

    if (b.modModeAction === 'start' || b.modModeAction === 'stop') {
      try {
        const { scheduleModModeExpiry, cancelModModeTimer } = await import('../commands/modmode.js');
        if (b.modModeAction === 'stop') {
          cancelModModeTimer?.(guild.id);
          db.clearModMode?.(guild.id);
          return res.json({ ok: true, message: 'Maintenance ModMode stopped — full Anti-Nuke monitoring resumed.' });
        }
        if (!req.clearance?.canDisarm) {
          return res.status(403).json({ ok: false, error: 'Only the Server Owner or Bot Owner can arm Maintenance ModMode.' });
        }
        const mins = Math.max(1, Math.min(30, Number.parseInt(b.modModeMinutes, 10) || 15));
        const durationMs = mins * 60_000;
        const expiresAt = Date.now() + durationMs;
        db.setModMode?.(guild.id, expiresAt, req.dashUser.id);
        scheduleModModeExpiry?.(client, guild.id, durationMs);
        return res.json({ ok: true, message: `Maintenance ModMode armed for ${mins} minute(s) (max 30m).` });
      } catch (err) {
        return res.status(500).json({ ok: false, error: err.message });
      }
    }

    const updates = {};
    if (b.raidMode !== undefined) updates.raidMode = Boolean(b.raidMode);
    if (b.raidAutoShield !== undefined) updates.raidAutoShield = Boolean(b.raidAutoShield);
    if (b.raidJoinThreshold !== undefined) {
      updates.raidJoinThreshold = Math.max(3, Math.min(50, Number.parseInt(b.raidJoinThreshold, 10) || 8));
    }
    if (b.raidJoinWindowSec !== undefined) {
      const sec = Math.max(2, Math.min(60, Number.parseInt(b.raidJoinWindowSec, 10) || 5));
      updates.raidJoinWindowMs = sec * 1000;
    }
    if (b.honeypotTimeoutMinutes !== undefined) {
      updates.honeypotTimeoutMinutes = Math.max(1, Math.min(40320, Number.parseInt(b.honeypotTimeoutMinutes, 10) || 15));
    }
    if (b.anomalyDetection && typeof b.anomalyDetection === 'object') {
      const curA = cfg.anomalyDetection || { enabled: true, threshold: 4, windowSeconds: 15, action: 'softlock' };
      updates.anomalyDetection = {
        enabled: b.anomalyDetection.enabled !== undefined ? Boolean(b.anomalyDetection.enabled) : Boolean(curA.enabled),
        threshold: Math.max(2, Math.min(25, Number.parseInt(b.anomalyDetection.threshold, 10) || curA.threshold || 4)),
        windowSeconds: Math.max(5, Math.min(120, Number.parseInt(b.anomalyDetection.windowSeconds, 10) || curA.windowSeconds || 15)),
        action: ['softlock', 'quarantine', 'warn'].includes(b.anomalyDetection.action) ? b.anomalyDetection.action : (curA.action || 'softlock')
      };
    }
    if (b.dualKey && typeof b.dualKey === 'object') {
      if (req.dashUser.id !== guild.ownerId && !isRootBotOwnerId(req.dashUser.id)) {
        return res.status(403).json({ ok: false, error: 'Only the Server Owner or Bot Owner can change Dual-Key Two-Man Rule settings.' });
      }
      const curD = cfg.dualKey || { enabled: false, protectedCommands: ['unbanall', 'emergency', 'wipeemojis', 'lockdown', 'nuke'] };
      const cmdsList = Array.isArray(b.dualKey.protectedCommands)
        ? b.dualKey.protectedCommands.map(x => String(x || '').trim().toLowerCase()).filter(Boolean).slice(0, 15)
        : curD.protectedCommands;
      updates.dualKey = {
        enabled: b.dualKey.enabled !== undefined ? Boolean(b.dualKey.enabled) : Boolean(curD.enabled),
        protectedCommands: cmdsList
      };
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ ok: false, error: 'No valid defense settings provided.' });
    }
    db.updateGuildConfig(guild.id, updates);
    return res.json({ ok: true, message: 'Defense posture & guard thresholds saved.' });
  });

  api.post('/guilds/:guildId/honeypot', requireAuth(client), requireGuildAccess(client, 'canManageControls'), async (req, res) => {
    const guild = req.targetGuild;
    const action = String(req.body?.action || '').trim();
    const punishment = String(req.body?.punishment || '').toLowerCase().trim();

    if (action === 'deploy') {
      const result = await setupHoneypot(guild, req.dashUser, punishment || null);
      if (!result.success) {
        return res.status(400).json({ ok: false, error: result.error });
      }
      return res.json({ ok: true, ...result, message: 'Honeypot canary channel & decoy role deployed.' });
    }

    if (action === 'remove') {
      await removeHoneypot(guild);
      return res.json({ ok: true, message: 'Honeypot tripwire disarmed and cleaned up.' });
    }

    if (action === 'punishment') {
      if (!['ban', 'timeout', 'kick'].includes(punishment)) {
        return res.status(400).json({ ok: false, error: 'Punishment must be ban, timeout, or kick.' });
      }
      db.updateGuildConfig(guild.id, { honeypotPunishment: punishment });
      return res.json({ ok: true, punishment, message: `Honeypot punishment set to ${punishment.toUpperCase()}.` });
    }

    res.status(400).json({ ok: false, error: 'Invalid honeypot action.' });
  });

  api.post('/guilds/:guildId/tagdrag', requireAuth(client), requireGuildAccess(client, 'canManageControls'), (req, res) => {
    const guild = req.targetGuild;
    const { action, tag, identityGuildId, intervalSec, query } = req.body || {};

    if (action === 'add') {
      const cleanTag = tag ? String(tag).trim().toUpperCase().slice(0, 4) : null;
      const cleanId = identityGuildId ? String(identityGuildId).trim() : null;
      if (!cleanTag && !cleanId) {
        return res.status(400).json({ ok: false, error: 'Provide a Discord Server Tag (e.g. ATN) or Target Identity Guild ID.' });
      }
      if (cleanId && !/^\d{15,22}$/.test(cleanId)) {
        return res.status(400).json({ ok: false, error: 'Identity Guild ID must be a numeric Snowflake.' });
      }
      const resAdd = db.addTagDragRule(guild.id, {
        identityGuildId: cleanId,
        tag: cleanTag,
        intervalSec: intervalSec || 2,
        addedBy: req.dashUser.id
      });
      return res.json({ ok: true, rule: resAdd.rule, message: 'TagDrag inference rule saved.' });
    }

    if (action === 'toggle') {
      const toggled = db.toggleTagDragRule(guild.id, query);
      if (!toggled) return res.status(404).json({ ok: false, error: 'TagDrag rule not found.' });
      return res.json({ ok: true, rule: toggled, message: `Rule ${toggled.enabled ? 'enabled' : 'paused'}.` });
    }

    if (action === 'remove') {
      const removed = db.removeTagDragRule(guild.id, query);
      if (!removed) return res.status(404).json({ ok: false, error: 'TagDrag rule not found.' });
      return res.json({ ok: true, message: 'TagDrag rule removed.' });
    }

    res.status(400).json({ ok: false, error: 'Unsupported TagDrag action.' });
  });

  api.post('/guilds/:guildId/snapshots/create', requireAuth(client), requireGuildAccess(client, 'canCreateSnapshot'), (req, res) => {
    const guild = req.targetGuild;
    const label = String(req.body?.label || 'Web Dashboard Snapshot').trim().slice(0, 50);
    const snap = takeGuildSnapshot(guild, req.dashUser, label);
    snapshotGuildInfrastructure(guild);
    logToSecurityChannel(
      guild,
      cv2.log(
        `Manual Server Snapshot Created (Web) | ${TICK_EMOJI}`,
        `${formatUserLink(req.dashUser, guild)} captured Time-Machine snapshot \`${snap.id}\` (${snap.channelsCount} channels, ${snap.rolesCount} roles).`
      )
    );
    res.json({
      ok: true,
      snapshot: {
        id: snap.id,
        timestamp: snap.timestamp,
        label: snap.label,
        channelsCount: snap.channelsCount,
        rolesCount: snap.rolesCount
      },
      message: `Manual snapshot ${snap.id} sealed.`
    });
  });

  api.post('/guilds/:guildId/snapshots/restore', requireAuth(client), requireGuildAccess(client, 'canRestoreSnapshot'), async (req, res) => {
    const guild = req.targetGuild;
    const snapshotId = String(req.body?.snapshotId || '').trim();
    const snap = db.getTimeMachineSnapshot(guild.id, snapshotId);
    if (!snap) {
      return res.status(404).json({ ok: false, error: 'Snapshot ID not found.' });
    }
    const result = await restoreFromSnapshot(guild, snap);
    if (!result.success) {
      return res.status(400).json({ ok: false, error: result.error });
    }
    logToSecurityChannel(
      guild,
      cv2.log(
        `Time-Machine Snapshot Restored (Web) | ${TICK_EMOJI}`,
        `${formatUserLink(req.dashUser, guild)} restored missing structure from \`${snapshotId}\` (+${result.restoredRoles} roles, +${result.restoredChannels} channels).`
      )
    );
    res.json({ ok: true, ...result, message: `Restored ${result.restoredChannels} channels & ${result.restoredRoles} roles.` });
  });

  api.get('/guilds/:guildId/snapshots/export', requireAuth(client), requireGuildAccess(client), (req, res) => {
    const guild = req.targetGuild;
    const cfg = db.getGuildConfig(guild.id);
    // Explicitly strip internal auth/2FA secrets before JSON export
    const { pendingTwoFactorCode, twoFactorEmail, ...safeConfig } = cfg;
    const exportPayload = {
      exportedAt: new Date().toISOString(),
      guild: { id: guild.id, name: guild.name, memberCount: guild.memberCount },
      config: {
        ...safeConfig,
        twoFactorEmailMasked: maskEmail(twoFactorEmail)
      },
      extraOwners: db.getExtraOwners(guild.id),
      botWhitelist: db.getBotWhitelist(guild.id),
      snapshots: db.getTimeMachineSnapshots(guild.id).slice(0, 10)
    };
    const filename = `athena_state_${guild.id}_${Date.now()}.json`;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(JSON.stringify(exportPayload, null, 2));
  });

  // ---------------------------------------------------------------------------
  // INCIDENTS & QUARANTINE RELEASE
  // ---------------------------------------------------------------------------
  api.post('/guilds/:guildId/incidents/clear', requireAuth(client), requireGuildAccess(client, 'canClearIncidents'), (req, res) => {
    const guild = req.targetGuild;
    db.clearIncidents(guild.id);
    logToSecurityChannel(
      guild,
      cv2.log(
        `Incident History Cleared (Web) | ${WARN_EMOJI}`,
        `${formatUserLink(req.dashUser, guild)} purged forensic incident logs via Web Dashboard.`
      )
    );
    res.json({ ok: true, message: 'Incident history purged.' });
  });

  api.post('/guilds/:guildId/quarantine/release', requireAuth(client), requireGuildAccess(client, 'canManageWhitelist'), async (req, res) => {
    const guild = req.targetGuild;
    const userId = String(req.body?.userId || '').trim();
    if (!/^\d{15,22}$/.test(userId)) {
      return res.status(400).json({ ok: false, error: 'Invalid user ID.' });
    }
    const member = guild.members.cache.get(userId) || await guild.members.fetch(userId).catch(() => null);
    if (!member) {
      db.removeQuarantine(guild.id, userId);
      db.removeExploitTaint?.(guild.id, userId);
      return res.json({ ok: true, message: 'User left guild; quarantine DB record cleared.' });
    }
    const actor = guild.members.cache.get(req.dashUser.id) || { id: req.dashUser.id, user: req.dashUser, displayName: req.dashUser.username };
    const result = await executeUnquarantine(guild, member, actor, 'web-dashboard');
    if (result && result.success === false) {
      return res.status(400).json({ ok: false, error: result.message || 'Could not release quarantine.' });
    }
    logToSecurityChannel(
      guild,
      cv2.log(
        `Quarantine Released (Web) | ${TICK_EMOJI}`,
        `${formatUserLink(req.dashUser, guild)} released ${formatUserLink(member, guild)} from quarantine via Web Dashboard.`
      )
    );
    res.json({ ok: true, message: 'Member released from quarantine.' });
  });

  // ---------------------------------------------------------------------------
  // SETTINGS HELPERS
  // ---------------------------------------------------------------------------
  const cleanId = (val) => String(val || '').replace(/[<#@!&>]/g, '').trim();
  const cleanIdArr = (arr) => Array.isArray(arr)
    ? Array.from(new Set(arr.map(cleanId).filter(id => /^\d{15,22}$/.test(id))))
    : [];

  // ---------------------------------------------------------------------------
  // AUTOROLE & VANITY
  // ---------------------------------------------------------------------------
  const getUnifiedHumanAutoroles = (cfg) => {
    const h = Array.isArray(cfg?.autoroleHuman) ? cfg.autoroleHuman : (cfg?.autoroleHuman ? [cfg.autoroleHuman] : []);
    const legacy = Array.isArray(cfg?.autoroleIds) ? cfg.autoroleIds : (cfg?.autoroleIds ? [cfg.autoroleIds] : []);
    return Array.from(new Set([...h, ...legacy].map(cleanId).filter(id => /^\d{15,22}$/.test(id))));
  };

  const evaluateAutoroleWarnings = (guild, roleIds = []) => {
    if (!guild || !Array.isArray(roleIds) || roleIds.length === 0) return [];
    const me = guild.members?.me || null;
    const botTopPos = me?.roles?.highest?.position ?? 0;
    const warnings = [];
    for (const rid of roleIds) {
      const role = guild.roles?.cache?.get(rid);
      if (!role) {
        warnings.push(`Role ID ${rid} was not found in this server.`);
      } else if (role.managed) {
        warnings.push(`@${role.name} is integration-managed and cannot be assigned.`);
      } else if (botTopPos > 0 && role.position >= botTopPos) {
        warnings.push(`@${role.name} is at or above Athena's highest role — move Athena's role above it so joins/verifications can grant it.`);
      }
    }
    return warnings;
  };

  api.get('/guilds/:guildId/settings/autorole', requireAuth(client), requireGuildAccess(client), (req, res) => {
    const cfg = db.getGuildConfig(req.targetGuild.id);
    const vCfg = db.getVerification ? db.getVerification(req.targetGuild.id) : {};
    const verificationActive = Boolean(vCfg && vCfg.enabled !== false && (vCfg.verifiedRoleId || vCfg.roleId));
    const humanIds = getUnifiedHumanAutoroles(cfg);
    const botIds = Array.isArray(cfg.autoroleBot) ? cfg.autoroleBot : (cfg.autoroleBot ? [cfg.autoroleBot] : []);
    const vanityIds = Array.isArray(cfg.vanityRole) ? cfg.vanityRole : (cfg.vanityRole ? [cfg.vanityRole] : []);
    const roleWarnings = evaluateAutoroleWarnings(req.targetGuild, [...humanIds, ...botIds, ...vanityIds]);
    res.json({
      ok: true,
      autoroleHuman: humanIds,
      autoroleBot: botIds,
      vanityRole: vanityIds,
      vanityString: cfg.vanityString || '',
      verificationActive,
      roleWarnings
    });
  });

  api.post('/guilds/:guildId/settings/autorole', requireAuth(client), requireGuildAccess(client, 'canManageControls'), async (req, res) => {
    const { autoroleHuman, autoroleBot, vanityRole, vanityString } = req.body || {};
    const cleanHuman = cleanIdArr(autoroleHuman);
    const cleanBot = cleanIdArr(autoroleBot);
    const cleanVanity = cleanIdArr(vanityRole);
    const { hasDangerousPerms } = await import('../utils/antinuke.js');
    const dangerousBound = [];
    for (const rid of [...cleanHuman, ...cleanBot, ...cleanVanity]) {
      const r = req.targetGuild.roles.cache.get(rid) || await req.targetGuild.roles.fetch(rid).catch(() => null);
      if (r && (r.managed || hasDangerousPerms(r.permissions))) dangerousBound.push(r.name);
    }
    if (dangerousBound.length > 0 && !req.clearance?.canDisarm) {
      return res.status(403).json({
        ok: false,
        error: `Blocked privileged/managed roles from AutoRole/Vanity: ${dangerousBound.join(', ')}.`
      });
    }
    const cleanVanityStr = String(vanityString || '').trim();
    db.updateGuildConfig(req.targetGuild.id, {
      autoroleHuman: cleanHuman,
      autoroleIds: [],
      autoroleBot: cleanBot,
      vanityRole: cleanVanity,
      vanityString: cleanVanityStr
    });
    if (typeof db.flushSync === 'function') db.flushSync();
    await syncGuildConfigToMongoNow(db, req.targetGuild.id);
    const vCfg = db.getVerification ? db.getVerification(req.targetGuild.id) : {};
    const verificationActive = Boolean(vCfg && vCfg.enabled !== false && (vCfg.verifiedRoleId || vCfg.roleId));
    const roleWarnings = evaluateAutoroleWarnings(req.targetGuild, [...cleanHuman, ...cleanBot, ...cleanVanity]);
    res.json({
      ok: true,
      autoroleHuman: cleanHuman,
      autoroleBot: cleanBot,
      vanityRole: cleanVanity,
      vanityString: cleanVanityStr,
      verificationActive,
      roleWarnings,
      message: roleWarnings.length
        ? `AutoRole saved, but check hierarchy: ${roleWarnings[0]}`
        : 'AutoRole & Vanity settings saved & synced.'
    });
  });

  // ---------------------------------------------------------------------------
  // WELCOME & LEAVE (synced with db.setWelcomeConfig / db.setLeaveConfig)
  // ---------------------------------------------------------------------------
  api.get('/guilds/:guildId/settings/welcome', requireAuth(client), requireGuildAccess(client), (req, res) => {
    const guild = req.targetGuild;
    const cfg = db.getGuildConfig(guild.id);
    const welcome = db.getWelcomeConfig(guild.id) || {};
    const leave = db.getLeaveConfig(guild.id) || {};
    res.json({
      ok: true,
      accentColor: cfg.accentColor || '#00f0ff',
      welcome: {
        ...welcome,
        title: welcome.title || welcome.embedTitle || '',
        description: welcome.description || '',
        message: welcome.message || '',
        footer: welcome.footer || welcome.embedFooter || '',
        image: welcome.image || welcome.embedImage || '',
        thumbnailUrl: welcome.thumbnailUrl || '',
        from: welcome.from || '',
        avatarPos: welcome.avatarPos || 'thumbnail',
        nameFormat: welcome.nameFormat || 'mention',
        timestamp: welcome.timestamp !== false
      },
      leave: {
        ...leave,
        title: leave.title || leave.embedTitle || '',
        description: leave.description || '',
        message: leave.message || '',
        footer: leave.footer || leave.embedFooter || '',
        image: leave.image || leave.embedImage || '',
        thumbnailUrl: leave.thumbnailUrl || '',
        from: leave.from || '',
        avatarPos: leave.avatarPos || 'thumbnail',
        nameFormat: leave.nameFormat || 'mention',
        timestamp: leave.timestamp !== false,
        showDetails: Boolean(leave.showDetails)
      }
    });
  });

  api.post('/guilds/:guildId/settings/welcome', requireAuth(client), requireGuildAccess(client, 'canManageControls'), async (req, res) => {
    const guild = req.targetGuild;
    const body = req.body || {};
    const type = body.type === 'leave' ? 'leave' : 'welcome';

    if (body.action === 'test') {
      try {
        const { executeWelcomeTest } = await import('../commands/welcome.js');
        const member = guild.members.cache.get(req.dashUser.id) || await guild.members.fetch(req.dashUser.id).catch(() => null) || {
          id: req.dashUser.id,
          user: req.dashUser,
          displayName: req.dashUser.username,
          guild
        };
        const result = await executeWelcomeTest(guild, member, type);
        if (!result?.success) {
          return res.status(400).json({ ok: false, error: result?.error || `Failed to dispatch ${type} test.` });
        }
        return res.json({ ok: true, message: `Test ${type} message dispatched to Discord!` });
      } catch (err) {
        return res.status(500).json({ ok: false, error: err.message });
      }
    }

    const existing = (type === 'leave' ? db.getLeaveConfig(guild.id) : db.getWelcomeConfig(guild.id)) || {};
    const patch = {
      ...existing,
      enabled: body.enabled !== undefined ? Boolean(body.enabled) : Boolean(existing.enabled),
      channelId: body.channelId !== undefined ? cleanId(body.channelId) : (existing.channelId || ''),
      message: body.message !== undefined ? String(body.message || '') : (existing.message || ''),
      from: body.from !== undefined ? String(body.from || '') : (existing.from || ''),
      title: body.title !== undefined ? String(body.title || '') : (body.embedTitle !== undefined ? String(body.embedTitle || '') : (existing.title || '')),
      description: body.description !== undefined ? String(body.description || '') : (existing.description || ''),
      image: body.image !== undefined ? String(body.image || '').trim() : (body.embedImage !== undefined ? String(body.embedImage || '').trim() : (existing.image || '')),
      thumbnailUrl: body.thumbnailUrl !== undefined ? String(body.thumbnailUrl || '').trim() : (existing.thumbnailUrl || ''),
      fromIcon: body.fromIcon !== undefined ? String(body.fromIcon || '').trim() : (existing.fromIcon || ''),
      footer: body.footer !== undefined ? String(body.footer || '') : (body.embedFooter !== undefined ? String(body.embedFooter || '') : (existing.footer || '')),
      footerIcon: body.footerIcon !== undefined ? String(body.footerIcon || '').trim() : (existing.footerIcon || ''),
      avatarPos: ['thumbnail', 'author', 'image', 'footer', 'off'].includes(body.avatarPos) ? body.avatarPos : (existing.avatarPos || 'thumbnail'),
      nameFormat: ['tag', 'mention', 'user_link', 'nick_link'].includes(body.nameFormat) ? body.nameFormat : (existing.nameFormat || 'tag'),
      timestamp: body.timestamp !== undefined ? Boolean(body.timestamp) : (existing.timestamp !== false)
    };
    for (const f of ['image', 'thumbnailUrl', 'fromIcon', 'footerIcon']) {
      const cleaned = patch[f] ? String(patch[f]).replace(/^<|>$/g, '').trim() : '';
      if (!cleaned || ['none', 'off', 'clear', 'remove'].includes(cleaned.toLowerCase())) {
        delete patch[f];
        clearCachedWelcomeMediaFile(guild.id, type, f);
      } else {
        patch[f] = cleaned;
        if (existing[f] && existing[f] !== cleaned) {
          clearCachedWelcomeMediaFile(guild.id, type, f);
        }
      }
    }

    const { resolvedCfg, brokenFields } = await resolveWelcomeConfigMedia(guild.id, patch, { client, type });
    for (const f of ['image', 'thumbnailUrl', 'fromIcon', 'footerIcon']) {
      if (resolvedCfg[f] && !String(resolvedCfg[f]).startsWith('attachment://')) {
        patch[f] = resolvedCfg[f];
      }
    }

    if (type === 'leave') {
      patch.showDetails = body.showDetails !== undefined ? Boolean(body.showDetails) : Boolean(existing.showDetails);
      db.setLeaveConfig(guild.id, patch);
    } else {
      db.setWelcomeConfig(guild.id, patch);
    }
    await syncWelcomeLeaveToMongoNow(db, guild.id).catch(() => false);

    if (body.embedColor && /^#[0-9a-f]{6}$/i.test(String(body.embedColor).trim())) {
      db.updateGuildConfig(guild.id, { accentColor: String(body.embedColor).trim().toUpperCase() });
    }

    const warning = brokenFields?.length
      ? `Warning: ${brokenFields.map(b => `${b.field} (HTTP ${b.status})`).join(', ')} could not be reached even after Discord CDN refresh.`
      : null;
    res.json({ ok: true, warning, message: warning || `${type === 'leave' ? 'Leave' : 'Welcome'} config saved.` });
  });

  // ---------------------------------------------------------------------------
  // SERVER LOGS (all 13 modules + category + auto-setup + test log)
  // ---------------------------------------------------------------------------
  api.get('/guilds/:guildId/settings/serverlogs', requireAuth(client), requireGuildAccess(client), (req, res) => {
    const cfg = db.getGuildConfig(req.targetGuild.id);
    res.json({ ok: true, ...(cfg.serverLogs || { enabled: false, defaultChannelId: '', categoryId: '', modules: {} }) });
  });

  api.post('/guilds/:guildId/settings/serverlogs', requireAuth(client), requireGuildAccess(client, 'canManageControls'), async (req, res) => {
    const guild = req.targetGuild;
    const { action, enabled, defaultChannelId, categoryId, modules } = req.body || {};

    if (action === 'autosetup') {
      try {
        const { setupServerLogsChannel } = await import('../commands/serverlogs.js');
        const { category, logChannel } = await setupServerLogsChannel(guild);
        return res.json({
          ok: true,
          message: `Server Logs auto-setup complete (#${logChannel.name}).`,
          categoryId: category?.id || '',
          defaultChannelId: logChannel?.id || ''
        });
      } catch (err) {
        return res.status(500).json({ ok: false, error: err.message });
      }
    }

    if (action === 'test') {
      try {
        const { buildServerLogEmbed, logServerEvent, resolveServerLogChannelId } = await import('../utils/serverLogger.js');
        const cfg = db.getGuildConfig(guild.id);
        const modOrder = ['server', 'channels', 'msgDeletes', 'joins', 'leaves', 'bans', 'kicks', 'voice', 'invites', 'roles', 'msgEdits', 'emojis', 'webhooks'];
        const chosenMod = modOrder.find(m => Boolean(resolveServerLogChannelId(cfg, m))) || null;
        if (!chosenMod) {
          return res.status(400).json({ ok: false, error: 'No active Server Log channel is bound yet.' });
        }
        const targetChId = resolveServerLogChannelId(cfg, chosenMod);
        const embed = buildServerLogEmbed({
          title: 'Web Dashboard Test Log',
          color: '#00f0ff',
          attributes: {
            Status: 'Signal Verified',
            Operator: formatUserLink(req.dashUser, guild),
            'Target Channel': formatChannelLink(targetChId, guild),
            Module: chosenMod,
            Source: 'Athena Prime Web Dashboard'
          },
          client
        });
        const sent = await logServerEvent(guild, chosenMod, embed);
        if (!sent) {
          return res.status(400).json({ ok: false, error: 'Failed to send test log to the bound channel (check bot permissions).' });
        }
        return res.json({ ok: true, message: 'Test log embed dispatched.' });
      } catch (err) {
        return res.status(500).json({ ok: false, error: err.message });
      }
    }

    const existing = db.getGuildConfig(guild.id).serverLogs || {};
    const sanitizedModules = { ...(existing.modules || {}) };
    if (modules && typeof modules === 'object') {
      for (const [k, v] of Object.entries(modules)) {
        sanitizedModules[k] = {
          enabled: Boolean(v?.enabled),
          channelId: cleanId(v?.channelId) || null
        };
      }
    }

    db.updateGuildConfig(guild.id, {
      serverLogs: {
        ...existing,
        enabled: Boolean(enabled),
        defaultChannelId: cleanId(defaultChannelId),
        categoryId: cleanId(categoryId),
        modules: sanitizedModules
      }
    });
    res.json({ ok: true, message: 'Server Logs config saved.' });
  });

  // ---------------------------------------------------------------------------
  // TICKETS & INTERACTIVE !ticketpanel BUILDER
  // ---------------------------------------------------------------------------
  api.get('/guilds/:guildId/settings/tickets', requireAuth(client), requireGuildAccess(client), async (req, res) => {
    const guild = req.targetGuild;
    const tickets = db.getTickets ? db.getTickets(guild.id) : { activeTickets: {} };
    const activeEntries = await Promise.all(
      Object.entries(tickets.activeTickets || {}).map(async ([id, t]) => {
        const owner = await resolveUserMeta(client, guild, t.ownerId).catch(() => ({ id: t.ownerId, displayName: t.ownerId }));
        const ch = guild.channels.cache.get(t.textId);
        return {
          id,
          textId: t.textId,
          channelName: ch?.name || `ticket-${id}`,
          ownerId: t.ownerId,
          ownerName: owner.displayName,
          createdAt: t.createdAt || null
        };
      })
    );
    res.json({
      ok: true,
      categoryId: tickets.categoryId || '',
      staffRoleIds: tickets.staffRoleIds || [],
      closeTicketRoleIds: tickets.closeTicketRoleIds || [],
      panelChannelId: tickets.panelChannelId || tickets.targetChannelId || '',
      targetChannelId: tickets.targetChannelId || tickets.panelChannelId || '',
      logChannelId: tickets.logChannelId || '',
      aiTriage: Boolean(tickets.aiTriage),
      panelTitle: tickets.panelTitle || 'Support Tickets',
      panelDescription: tickets.panelDescription || 'Need help? Select an option from the dropdown below to open a private ticket.',
      panelPlaceholder: tickets.panelPlaceholder || 'Select the reason for your ticket...',
      panelImage: tickets.panelImage || '',
      panelThumbnail: tickets.panelThumbnail || '',
      panelOptions: Array.isArray(tickets.panelOptions) ? tickets.panelOptions : [],
      activeCount: activeEntries.length,
      activeTickets: activeEntries,
      closedCount: Object.keys(tickets.closedTickets || {}).length
    });
  });

  api.post('/guilds/:guildId/settings/tickets', requireAuth(client), requireGuildAccess(client, 'canManageControls'), async (req, res) => {
    const guild = req.targetGuild;
    const body = req.body || {};

    if (body.action === 'deploy' || body.action === 'test') {
      try {
        const cfg = db.getTickets(guild.id);
        const deployChId = cleanId(body.panelChannelId || body.targetChannelId || cfg.targetChannelId || cfg.panelChannelId);
        if (!deployChId) {
          return res.status(400).json({ ok: false, error: 'Select a Panel Deployment Channel first.' });
        }
        const ch = guild.channels.cache.get(deployChId) || await guild.channels.fetch(deployChId).catch(() => null);
        if (!ch || !ch.isTextBased()) {
          return res.status(404).json({ ok: false, error: 'Deployment channel not found or not text-based.' });
        }
        const { buildTicketPanelPayload } = await import('../commands/ticketpanel.js');
        const payload = buildTicketPanelPayload(guild.id);
        const sent = await ch.send(payload);
        if (body.action === 'deploy') {
          db.updateTicketConfig(guild.id, {
            panelChannelId: ch.id,
            targetChannelId: ch.id,
            panelMessageId: sent.id
          });
        }
        return res.json({ ok: true, message: `${body.action === 'test' ? 'Test' : 'Live'} ticket panel posted to #${ch.name}!` });
      } catch (err) {
        return res.status(500).json({ ok: false, error: err.message });
      }
    }

    const existing = db.getTickets(guild.id);
    const channelVal = body.panelChannelId !== undefined
      ? cleanId(body.panelChannelId)
      : (body.targetChannelId !== undefined ? cleanId(body.targetChannelId) : (existing.panelChannelId || existing.targetChannelId || ''));

    const cleanOptions = Array.isArray(body.panelOptions)
      ? body.panelOptions
          .filter(o => o && String(o.label || '').trim())
          .slice(0, 5)
          .map(o => ({
            label: String(o.label).trim().slice(0, 80),
            description: String(o.description || 'Open a ticket for this category').trim().slice(0, 100)
          }))
      : (existing.panelOptions || []);

    const ticketCfg = {
      categoryId: body.categoryId !== undefined ? cleanId(body.categoryId) : (existing.categoryId || ''),
      staffRoleIds: body.staffRoleIds !== undefined ? cleanIdArr(body.staffRoleIds) : (existing.staffRoleIds || []),
      closeTicketRoleIds: body.closeTicketRoleIds !== undefined ? cleanIdArr(body.closeTicketRoleIds) : (existing.closeTicketRoleIds || []),
      panelChannelId: channelVal,
      targetChannelId: channelVal,
      logChannelId: body.logChannelId !== undefined ? cleanId(body.logChannelId) : (existing.logChannelId || ''),
      aiTriage: body.aiTriage !== undefined ? Boolean(body.aiTriage) : Boolean(existing.aiTriage),
      panelTitle: body.panelTitle !== undefined ? String(body.panelTitle || 'Support Tickets').trim().slice(0, 100) : (existing.panelTitle || 'Support Tickets'),
      panelDescription: body.panelDescription !== undefined ? String(body.panelDescription || '').trim().slice(0, 1000) : existing.panelDescription,
      panelPlaceholder: body.panelPlaceholder !== undefined ? String(body.panelPlaceholder || 'Select the reason for your ticket...').trim().slice(0, 100) : existing.panelPlaceholder,
      panelImage: body.panelImage !== undefined ? String(body.panelImage || '').trim() : (existing.panelImage || ''),
      panelThumbnail: body.panelThumbnail !== undefined ? String(body.panelThumbnail || '').trim() : (existing.panelThumbnail || ''),
      panelOptions: cleanOptions
    };

    db.updateTicketConfig(guild.id, ticketCfg);
    res.json({ ok: true, message: 'Ticket configuration & !ticketpanel layout saved.' });
  });

  // ---------------------------------------------------------------------------
  // COUNTING (fixed: writes to db.updateCounting instead of guild config)
  // ---------------------------------------------------------------------------
  api.get('/guilds/:guildId/settings/counting', requireAuth(client), requireGuildAccess(client), async (req, res) => {
    const counting = db.getCounting(req.targetGuild.id) || {};
    const topCounters = Object.entries(counting.users || {})
      .map(([uid, d]) => ({ userId: uid, count: d?.count || 0, ruins: d?.ruins || 0 }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);
    res.json({
      ok: true,
      channelId: counting.channelId || '',
      currentCount: counting.currentCount || 0,
      highScore: counting.highScore || 0,
      allowMath: counting.allowMath !== false,
      autoTopic: counting.autoTopic !== false,
      saves: counting.saves ?? 2,
      maxSaves: counting.maxSaves ?? 2,
      topCounters
    });
  });

  api.post('/guilds/:guildId/settings/counting', requireAuth(client), requireGuildAccess(client, 'canManageControls'), (req, res) => {
    const guild = req.targetGuild;
    const { action, channelId, allowMath, autoTopic, saves } = req.body || {};
    if (action === 'reset') {
      db.resetCounting(guild.id);
      return res.json({ ok: true, message: 'Counting reset to 0.' });
    }
    const patch = {
      channelId: cleanId(channelId) || null,
      allowMath: Boolean(allowMath),
      autoTopic: Boolean(autoTopic)
    };
    if (saves !== undefined && saves !== '') {
      const parsedSaves = Math.max(0, Math.min(20, Number.parseInt(saves, 10) || 0));
      patch.saves = parsedSaves;
      patch.maxSaves = Math.max(parsedSaves, 2);
    }
    db.updateCounting(guild.id, patch);
    res.json({ ok: true, message: 'Counting config saved.' });
  });

  // ---------------------------------------------------------------------------
  // VERIFICATION
  // ---------------------------------------------------------------------------
  api.get('/guilds/:guildId/settings/verify', requireAuth(client), requireGuildAccess(client), (req, res) => {
    const v = db.getVerification ? db.getVerification(req.targetGuild.id) : null;
    res.json({
      ok: true,
      roleId: v?.verifiedRoleId || v?.roleId || '',
      unverifiedRoleId: v?.unverifiedRoleId || '',
      channelId: v?.channelId || '',
      mode: v?.mode || 'button',
      messageId: v?.messageId || ''
    });
  });

  api.post('/guilds/:guildId/settings/verify', requireAuth(client), requireGuildAccess(client, 'canManageControls'), async (req, res) => {
    const guild = req.targetGuild;
    const { action, roleId, channelId, mode } = req.body || {};
    if (action === 'delete') {
      const v = db.getVerification(guild.id);
      if (v?.channelId && v?.messageId) {
        const ch = guild.channels.cache.get(v.channelId) || await guild.channels.fetch(v.channelId).catch(() => null);
        if (ch) {
          const msg = await ch.messages.fetch(v.messageId).catch(() => null);
          if (msg) await msg.delete().catch(() => null);
        }
      }
      db.deleteVerification(guild.id);
      if (typeof db.flushSync === 'function') db.flushSync();
      await syncVerificationToMongoNow(db, guild.id);
      return res.json({ ok: true, message: 'Verification gate removed.' });
    }

    const cleanRoleId = cleanId(roleId);
    const cleanChannelId = cleanId(channelId);
    const safeMode = ['button', 'captcha', 'math', 'pin'].includes(mode) ? mode : 'button';
    const existing = db.getVerification(guild.id) || {};
    const nextRoleId = cleanRoleId || existing.verifiedRoleId || existing.roleId || '';
    const nextChannelId = cleanChannelId || existing.channelId || '';
    if (nextRoleId && !req.clearance?.canDisarm) {
      const { hasDangerousPerms } = await import('../utils/antinuke.js');
      const vRole = guild.roles.cache.get(nextRoleId) || await guild.roles.fetch(nextRoleId).catch(() => null);
      if (vRole && (vRole.managed || hasDangerousPerms(vRole.permissions))) {
        return res.status(403).json({
          ok: false,
          error: `Blocked privileged/managed role from Verification Gate: ${vRole.name}.`
        });
      }
    }

    if (action === 'deploy') {
      if (!nextRoleId || !nextChannelId) {
        return res.status(400).json({ ok: false, error: 'Select both a Verification Role and a Channel to deploy the panel.' });
      }
      const { deployVerifyPanel, applyVerificationPermissions } = await import('../commands/verify.js');
      const nextCfg = {
        ...existing,
        enabled: true,
        roleId: nextRoleId,
        verifiedRoleId: nextRoleId,
        channelId: nextChannelId,
        mode: safeMode
      };
      await applyVerificationPermissions(guild, nextCfg).catch(() => null);
      const dep = await deployVerifyPanel(guild, nextCfg);
      if (!dep.ok) {
        return res.status(400).json({ ok: false, error: dep.error || 'Could not deploy verification panel.' });
      }
      if (typeof db.flushSync === 'function') db.flushSync();
      await syncVerificationToMongoNow(db, guild.id);
      return res.json({ ok: true, message: `Verification panel deployed to #${dep.channel.name}!` });
    }

    db.updateVerification(guild.id, {
      ...existing,
      enabled: Boolean(nextRoleId && nextChannelId) ? existing.enabled !== false : existing.enabled,
      roleId: nextRoleId,
      verifiedRoleId: nextRoleId,
      channelId: nextChannelId,
      mode: safeMode
    });
    if (typeof db.flushSync === 'function') db.flushSync();
    await syncVerificationToMongoNow(db, guild.id);
    res.json({ ok: true, message: 'Verification gate settings saved.' });
  });

  // ---------------------------------------------------------------------------
  // XP / LEVELING (fixed: uses db.setXpSystem, resolves leaderboard names, rewards & multipliers)
  // ---------------------------------------------------------------------------
  api.get('/guilds/:guildId/settings/leveling', requireAuth(client), requireGuildAccess(client), async (req, res) => {
    const guild = req.targetGuild;
    const xp = db.getXpSystem(guild.id);
    const rawTop = db.getTopUsersXp(guild.id, 10) || [];
    const leaderboard = await Promise.all(rawTop.map(async u => {
      const meta = await resolveUserMeta(client, guild, u.userId).catch(() => ({ displayName: u.userId, username: u.userId }));
      return { ...u, username: meta.displayName || meta.username };
    }));
    const rawMode = xp.announceMode || (xp.announceChannelId ? 'channel' : 'current');
    const announceMode = rawMode === 'same' ? 'current' : rawMode;
    res.json({
      ok: true,
      enabled: Boolean(xp.enabled),
      announceMode,
      announceChannelId: xp.announceChannelId || '',
      cmdChannelId: xp.cmdChannelId || '',
      roleRewards: xp.roleRewards || {},
      multipliers: xp.multipliers || {},
      topUsers: leaderboard,
      leaderboard
    });
  });

  api.post('/guilds/:guildId/settings/leveling', requireAuth(client), requireGuildAccess(client, 'canManageControls'), (req, res) => {
    const guild = req.targetGuild;
    const existing = db.getXpSystem(guild.id);
    const { action, enabled, announceMode, announceChannelId, cmdChannelId, roleRewards, multipliers, level, roleId, multiplier } = req.body || {};

    if (action === 'addReward') {
      const lvl = Number.parseInt(level, 10);
      const rid = cleanId(roleId);
      if (!Number.isInteger(lvl) || lvl < 1 || lvl > 500 || !rid) {
        return res.status(400).json({ ok: false, error: 'Valid level (1-500) and Role required.' });
      }
      const nextRewards = { ...(existing.roleRewards || {}), [String(lvl)]: rid };
      db.setXpSystem(guild.id, { ...existing, roleRewards: nextRewards });
      return res.json({ ok: true, message: `Added Lv.${lvl} reward role.` });
    }

    if (action === 'removeReward') {
      const nextRewards = { ...(existing.roleRewards || {}) };
      delete nextRewards[String(level)];
      db.setXpSystem(guild.id, { ...existing, roleRewards: nextRewards });
      return res.json({ ok: true, message: `Removed Lv.${level} reward.` });
    }

    if (action === 'addMultiplier') {
      const rid = cleanId(roleId);
      const mult = Math.max(0.5, Math.min(10, Number.parseFloat(multiplier) || 1.5));
      if (!rid) return res.status(400).json({ ok: false, error: 'Select a valid Role.' });
      const nextMults = { ...(existing.multipliers || {}), [rid]: mult };
      db.setXpSystem(guild.id, { ...existing, multipliers: nextMults });
      return res.json({ ok: true, message: `Added ${mult}x XP boost.` });
    }

    if (action === 'removeMultiplier') {
      const rid = cleanId(roleId);
      const nextMults = { ...(existing.multipliers || {}) };
      delete nextMults[rid];
      db.setXpSystem(guild.id, { ...existing, multipliers: nextMults });
      return res.json({ ok: true, message: 'Multiplier removed.' });
    }

    const normalizedMode = announceMode === 'same' ? 'current' : (['current', 'dm', 'channel', 'disabled'].includes(announceMode) ? announceMode : (existing.announceMode || 'current'));
    db.setXpSystem(guild.id, {
      ...existing,
      enabled: enabled !== undefined ? Boolean(enabled) : Boolean(existing.enabled),
      announceMode: normalizedMode,
      announceChannelId: announceChannelId !== undefined ? (cleanId(announceChannelId) || null) : existing.announceChannelId,
      cmdChannelId: cmdChannelId !== undefined ? (cleanId(cmdChannelId) || null) : existing.cmdChannelId,
      roleRewards: roleRewards !== undefined ? roleRewards : (existing.roleRewards || {}),
      multipliers: multipliers !== undefined ? multipliers : (existing.multipliers || {})
    });
    res.json({ ok: true, message: 'XP / Leveling config saved.' });
  });

  // ---------------------------------------------------------------------------
  // REACTION ROLES (fixed: reads db.cache.reactionRoles & creates live panels)
  // ---------------------------------------------------------------------------
  api.get('/guilds/:guildId/settings/reactionroles', requireAuth(client), requireGuildAccess(client), (req, res) => {
    const guildId = req.targetGuild.id;
    const all = db.cache?.reactionRoles || {};
    const panels = Object.entries(all)
      .filter(([, p]) => p && p.guildId === guildId)
      .map(([messageId, p]) => {
        const mappingsObj = p.mappings && !Array.isArray(p.mappings) ? p.mappings : {};
        const entries = Array.isArray(p.mappings)
          ? p.mappings
          : Object.entries(mappingsObj).map(([emoji, roleId]) => ({ emoji, roleId }));
        return {
          messageId,
          channelId: p.channelId || '',
          title: p.title || 'Reaction Role Panel',
          mappings: mappingsObj,
          entries
        };
      });
    res.json({ ok: true, panels });
  });

  api.post('/guilds/:guildId/settings/reactionroles', requireAuth(client), requireGuildAccess(client, 'canManageControls'), async (req, res) => {
    const guild = req.targetGuild;
    const { action, messageId, channelId, title, description, entries } = req.body || {};
    if (action === 'delete') {
      const mid = String(messageId || '').trim();
      const existing = db.getReactionRoleMenu(mid);
      if (existing?.channelId) {
        const ch = guild.channels.cache.get(existing.channelId) || await guild.channels.fetch(existing.channelId).catch(() => null);
        if (ch) {
          const msg = await ch.messages.fetch(mid).catch(() => null);
          if (msg) await msg.delete().catch(() => null);
        }
      }
      db.deleteReactionRoleMenu(mid);
      return res.json({ ok: true, message: 'Reaction role panel deleted.' });
    }
    if (action === 'create') {
      const chId = cleanId(channelId);
      const ch = chId ? (guild.channels.cache.get(chId) || await guild.channels.fetch(chId).catch(() => null)) : null;
      if (!ch || !ch.isTextBased()) {
        return res.status(400).json({ ok: false, error: 'Select a valid text channel to post the panel.' });
      }
      const cleanEntries = Array.isArray(entries)
        ? entries.map(e => ({
            emojiRaw: String(e?.emoji || '').trim(),
            roleId: cleanId(e?.roleId),
            desc: String(e?.desc || '').trim()
          })).filter(e => e.emojiRaw && /^\d{15,22}$/.test(e.roleId))
        : [];
      if (cleanEntries.length === 0) {
        return res.status(400).json({ ok: false, error: 'Add at least one valid emoji + role pair.' });
      }
      try {
        let descText = description ? `${String(description).trim()}\n\n` : '';
        const dbMappings = {};
        for (const item of cleanEntries) {
          const customMatch = item.emojiRaw.match(/<a?:.+:(\d+)>/);
          const emojiKey = customMatch ? customMatch[1] : item.emojiRaw;
          dbMappings[emojiKey] = item.roleId;
          descText += item.desc
            ? `${item.emojiRaw} | <@&${item.roleId}> **${item.desc}**\n\n`
            : `${item.emojiRaw} | <@&${item.roleId}>\n\n`;
        }
        const cfg = db.getGuildConfig(guild.id);
        const embed = new EmbedBuilder()
          .setTitle(String(title || 'Reaction Roles').slice(0, 256))
          .setDescription(descText.slice(0, 4096))
          .setColor(cfg.accentColor || '#00f0ff');
        const postedMsg = await ch.send({ embeds: [embed] });
        db.saveReactionRoleMenu(postedMsg.id, {
          guildId: guild.id,
          channelId: ch.id,
          title: String(title || 'Reaction Roles'),
          mappings: dbMappings
        });
        for (const emojiKey of Object.keys(dbMappings)) {
          await postedMsg.react(emojiKey).catch(() => null);
        }
        return res.json({ ok: true, message: `Reaction role panel posted in #${ch.name}!`, messageId: postedMsg.id });
      } catch (err) {
        return res.status(500).json({ ok: false, error: err.message });
      }
    }
    res.status(400).json({ ok: false, error: 'Invalid reaction roles action.' });
  });

  // ---------------------------------------------------------------------------
  // CUSTOM COMMANDS / SHORTCUTS (!ccmd) — fixed command/response keys + managers
  // ---------------------------------------------------------------------------
  api.get('/guilds/:guildId/settings/ccmds', requireAuth(client), requireGuildAccess(client), async (req, res) => {
    const guild = req.targetGuild;
    const cfg = db.getGuildConfig(guild.id);
    const { default: commandMap, allCommands } = await import('../commands/loader.js').catch(() => ({ default: new Map(), allCommands: [] }));
    const managersRaw = Array.isArray(cfg.ccmdManagers) ? cfg.ccmdManagers : [];
    const managers = await Promise.all(managersRaw.map(uid => resolveUserMeta(client, guild, uid)));
    const availableCommands = Array.from(new Set((allCommands || []).map(c => c?.name).filter(Boolean))).sort();
    const commandsList = cfg.customCommands || {};
    res.json({
      ok: true,
      commands: commandsList,
      customCommands: commandsList,
      managers,
      availableCommands,
      prefix: cfg.prefix || '!'
    });
  });

  api.post('/guilds/:guildId/settings/ccmds', requireAuth(client), requireGuildAccess(client, 'canManageControls'), async (req, res) => {
    const guild = req.targetGuild;
    const { action, alias, command, response, userId } = req.body || {};
    const cfg = db.getGuildConfig(guild.id);
    const cmds = { ...(cfg.customCommands || {}) };

    if (action === 'add') {
      const cleanAlias = String(alias || '').trim().toLowerCase().replace(/^!/, '').slice(0, 32);
      const targetVal = String(command ?? response ?? '').trim().toLowerCase().replace(/^!/, '');
      if (!cleanAlias || !targetVal) return res.status(400).json({ ok: false, error: 'Shortcut alias and target Athena command are required.' });
      const { default: commandMap } = await import('../commands/loader.js').catch(() => ({ default: new Map() }));
      if (commandMap?.size && !commandMap.has(targetVal.split(/\s+/)[0])) {
        return res.status(400).json({ ok: false, error: `Target command "!${targetVal.split(/\s+/)[0]}" was not found in Athena's command list. Use Auto-Reply Triggers for custom text replies.` });
      }
      if (commandMap?.size && commandMap.has(cleanAlias)) {
        return res.status(400).json({ ok: false, error: `"!${cleanAlias}" is already a built-in Athena command.` });
      }
      cmds[cleanAlias] = targetVal;
      db.updateGuildConfig(guild.id, { customCommands: cmds });
      return res.json({ ok: true, message: `Shortcut !${cleanAlias} -> !${targetVal} saved.` });
    }
    if (action === 'delete') {
      delete cmds[String(alias || '').trim().toLowerCase()];
      db.updateGuildConfig(guild.id, { customCommands: cmds });
      return res.json({ ok: true, message: 'Shortcut deleted.' });
    }
    if (action === 'grant') {
      const uid = cleanId(userId);
      if (!/^\d{15,22}$/.test(uid)) return res.status(400).json({ ok: false, error: 'Valid Discord User ID required.' });
      const managers = Array.isArray(cfg.ccmdManagers) ? [...cfg.ccmdManagers] : [];
      if (!managers.includes(uid)) {
        managers.push(uid);
        db.updateGuildConfig(guild.id, { ccmdManagers: managers });
      }
      return res.json({ ok: true, message: 'Custom command manager access granted.' });
    }
    if (action === 'revoke') {
      const uid = cleanId(userId);
      const managers = (cfg.ccmdManagers || []).filter(id => id !== uid);
      db.updateGuildConfig(guild.id, { ccmdManagers: managers });
      return res.json({ ok: true, message: 'Manager access revoked.' });
    }
    res.status(400).json({ ok: false, error: 'Invalid ccmd action.' });
  });

  // ---------------------------------------------------------------------------
  // AUTO REACT (fixed: supports action: 'save' | 'remove' | 'clear')
  // ---------------------------------------------------------------------------
  api.get('/guilds/:guildId/settings/autoreact', requireAuth(client), requireGuildAccess(client), (req, res) => {
    const cfg = db.getGuildConfig(req.targetGuild.id);
    res.json({ ok: true, reacts: cfg.autoReacts || {} });
  });

  api.post('/guilds/:guildId/settings/autoreact', requireAuth(client), requireGuildAccess(client, 'canManageControls'), (req, res) => {
    const guild = req.targetGuild;
    const { action, channelId, emojis, reacts } = req.body || {};
    const cfg = db.getGuildConfig(guild.id);
    const current = { ...(cfg.autoReacts || {}) };

    if (action === 'clear') {
      db.updateGuildConfig(guild.id, { autoReacts: {} });
      return res.json({ ok: true, message: 'All auto-react rules cleared.' });
    }
    if (action === 'remove') {
      const cid = cleanId(channelId);
      delete current[cid];
      db.updateGuildConfig(guild.id, { autoReacts: current });
      return res.json({ ok: true, message: 'Auto-react rule removed.' });
    }
    if (action === 'save') {
      const cid = cleanId(channelId);
      const list = Array.isArray(emojis) ? emojis.map(e => String(e).trim()).filter(Boolean).slice(0, 10) : [];
      if (!/^\d{15,22}$/.test(cid) || list.length === 0) {
        return res.status(400).json({ ok: false, error: 'Valid Channel and at least one emoji are required.' });
      }
      current[cid] = list;
      db.updateGuildConfig(guild.id, { autoReacts: current });
      return res.json({ ok: true, message: 'Auto-react rule saved.' });
    }

    db.updateGuildConfig(guild.id, { autoReacts: reacts || current });
    res.json({ ok: true, message: 'Auto react settings saved.' });
  });

  // ---------------------------------------------------------------------------
  // AI PERSONA, AI CHAT MODE & MEDICAL COMPANION
  // ---------------------------------------------------------------------------
  api.get('/guilds/:guildId/settings/persona', requireAuth(client), requireGuildAccess(client), (req, res) => {
    const guild = req.targetGuild;
    const cfg = db.getGuildConfig(guild.id);
    const current = db.getGuildPersona ? db.getGuildPersona(guild.id) : 'default';
    const aiChannelIds = db.getAiChannels ? db.getAiChannels(guild.id) : (cfg.aiChannelId ? [cfg.aiChannelId] : []);
    const available = [
      { key: 'default', name: 'Default Athena', desc: 'Crisp tactical & everyday conversational assistant', tone: 'Neutral & helpful' },
      { key: 'medical', name: 'Medical (August AI)', desc: 'Warm clinical companion for symptoms, lab PDF/photo analysis & Rx decoding', tone: 'Clinical & empathetic' },
      { key: 'tsundere', name: 'Tsundere', desc: 'Feisty with hidden warmth', tone: 'Tsundere' },
      { key: 'cyberpunk', name: 'Cyberpunk', desc: 'Futuristic hacker aesthetic', tone: 'Neon dystopia' },
      { key: 'butler', name: 'Butler', desc: 'Formal & refined servant', tone: 'Ultra-polite' },
      { key: 'sensei', name: 'Sensei', desc: 'Wise mentor & teacher', tone: 'Educational' }
    ];
    res.json({
      ok: true,
      current: current || 'default',
      available,
      aiModeEnabled: Boolean(cfg.aiModeEnabled),
      aiMentionEnabled: cfg.aiMentionEnabled !== false,
      aiChannelIds
    });
  });

  api.post('/guilds/:guildId/settings/persona', requireAuth(client), requireGuildAccess(client, 'canManageControls'), (req, res) => {
    const guild = req.targetGuild;
    const b = req.body || {};
    if (b.key !== undefined) {
      const valid = ['default', 'medical', 'tsundere', 'cyberpunk', 'butler', 'sensei'];
      if (!valid.includes(b.key)) return res.status(400).json({ ok: false, error: 'Invalid persona key.' });
      if (db.setGuildPersona) db.setGuildPersona(guild.id, b.key);
      return res.json({ ok: true, message: `Persona set to ${b.key}.` });
    }
    const updates = {};
    if (b.aiModeEnabled !== undefined) updates.aiModeEnabled = Boolean(b.aiModeEnabled);
    if (b.aiMentionEnabled !== undefined) updates.aiMentionEnabled = Boolean(b.aiMentionEnabled);
    if (b.aiChannelIds !== undefined) {
      updates.aiChannelIds = cleanIdArr(b.aiChannelIds);
      updates.aiChannelId = updates.aiChannelIds[0] || null;
    }
    if (Object.keys(updates).length > 0) {
      db.updateGuildConfig(guild.id, updates);
      return res.json({ ok: true, message: 'AI chat mode & channel bindings updated.' });
    }
    return res.status(400).json({ ok: false, error: 'No persona or AI mode setting provided.' });
  });

  api.post('/guilds/:guildId/medical/consult', requireAuth(client), requireGuildAccess(client), async (req, res) => {
    const guild = req.targetGuild;
    const mode = String(req.body?.mode || 'triage').trim().toLowerCase();
    const rawQuery = String(req.body?.query || '').trim().slice(0, 3000);
    if (!rawQuery && mode !== 'emergency') {
      return res.status(400).json({ ok: false, error: 'Enter symptoms, lab values, or medication details to consult.' });
    }

    if (mode === 'emergency' && !rawQuery) {
      return res.json({
        ok: true,
        redFlag: true,
        model: 'clinical-triage-protocol',
        latencyMs: 0,
        answer:
          'URGENT EMERGENCY RED FLAGS — Seek ER care or call 112 / 108 / 911 / 999 immediately if experiencing:\n' +
          '• Chest pain/pressure spreading to left arm, jaw, neck, or back\n' +
          '• Severe trouble breathing, gasping, or blue lips (SpO2 < 92%)\n' +
          '• Stroke signs (FAST): face drooping, arm weakness, slurred speech, sudden vision loss\n' +
          '• Throat/tongue swelling, severe allergic anaphylaxis, coughing/vomiting blood, seizure, confusion, or fever >= 38C in an infant under 3 months\n' +
          '• Mental health crisis: India Tele-MANAS 14416 / 1800-891-4416 · US/CA 988 · UK 111 / 999'
      });
    }

    let focusedPrompt = rawQuery;
    if (mode === 'lab') focusedPrompt = `[Lab / Blood Report Inquiry]: ${rawQuery}`;
    else if (mode === 'rx') focusedPrompt = `[Prescription / Medicine Inquiry]: ${rawQuery}`;
    else if (mode === 'wellness') focusedPrompt = `[Nutrition & Wellness Inquiry]: ${rawQuery}`;

    const redFlags = detectMedicalRedFlags(rawQuery);
    try {
      const result = await runMedicalQuery({
        prompt: focusedPrompt,
        guild,
        user: req.dashUser,
        client
      });
      return res.json({
        ok: true,
        redFlag: redFlags.hasRedFlag,
        model: result?.model || 'athena-medical',
        latencyMs: result?.latencyMs || 0,
        answer: result?.text || 'No clinical guidance generated.'
      });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || 'Medical AI consultation failed.' });
    }
  });

  // ---------------------------------------------------------------------------
  // MORNING DISPATCHER (full options: ping, footerText, test send live)
  // ---------------------------------------------------------------------------
  api.get('/guilds/:guildId/settings/morning', requireAuth(client), requireGuildAccess(client), (req, res) => {
    const cfg = db.getMorningConfig(req.targetGuild.id);
    res.json({
      ok: true,
      enabled: Boolean(cfg.enabled),
      channelId: cfg.channelId || '',
      timezone: cfg.timezone || 'Asia/Kolkata',
      ping: cfg.ping || 'none',
      footerText: cfg.footerText || '',
      customQuotes: Array.isArray(cfg.customQuotes) ? cfg.customQuotes : [],
      lastSentDate: cfg.lastSentDate || null
    });
  });

  api.post('/guilds/:guildId/settings/morning', requireAuth(client), requireGuildAccess(client, 'canManageControls'), async (req, res) => {
    const guild = req.targetGuild;
    const { action, enabled, channelId, timezone, ping, footerText, customQuotes } = req.body || {};

    if (action === 'test') {
      try {
        const { dispatchMorningMessage } = await import('../utils/morningEngine.js');
        const ok = await dispatchMorningMessage(guild, client, true);
        if (!ok) return res.status(400).json({ ok: false, error: 'Failed to dispatch test morning thought (check channel/permissions).' });
        return res.json({ ok: true, message: 'Live morning thought sent to Discord!' });
      } catch (err) {
        return res.status(500).json({ ok: false, error: err.message });
      }
    }

    const patch = {
      enabled: Boolean(enabled),
      channelId: cleanId(channelId) || null,
      timezone: String(timezone || 'Asia/Kolkata').trim() || 'Asia/Kolkata'
    };
    if (ping !== undefined) {
      const cleanPing = cleanId(ping);
      patch.ping = (ping === 'here' || ping === 'none') ? ping : (cleanPing || 'none');
    }
    if (footerText !== undefined) {
      patch.footerText = String(footerText || '').trim().slice(0, 200);
    }
    if (Array.isArray(customQuotes)) {
      patch.customQuotes = customQuotes.map(q => String(q).trim()).filter(Boolean).slice(0, 50);
    }
    db.updateMorningConfig(guild.id, patch);
    res.json({ ok: true, message: 'Morning dispatcher saved.' });
  });

  // ---------------------------------------------------------------------------
  // ALL GUILD CHANNELS & ROLES (lightweight fresh endpoints for dropdowns)
  // ---------------------------------------------------------------------------
  api.get('/guilds/:guildId/channels', requireAuth(client), requireGuildAccess(client), async (req, res) => {
    try {
      const guild = req.targetGuild;
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      if (forceRefresh || guild.channels.cache.size === 0) {
        await guild.channels.fetch().catch(() => {});
      }
      const channels = guild.channels.cache
        .filter(c => [0, 2, 4, 5, 10, 11, 12, 13, 14, 15].includes(c.type))
        .map(c => ({
          id: c.id,
          name: c.name,
          type: c.type,
          parentId: c.parentId || null,
          position: c.rawPosition || 0
        }))
        .sort((a, b) => a.position - b.position);
      res.json({ ok: true, channels });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  api.get('/guilds/:guildId/roles', requireAuth(client), requireGuildAccess(client), async (req, res) => {
    try {
      const guild = req.targetGuild;
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      if (forceRefresh || guild.roles.cache.size <= 1) {
        await guild.roles.fetch().catch(() => {});
      }
      const roles = guild.roles.cache
        .filter(r => r.id !== guild.roles.everyone.id && !r.managed)
        .sort((a, b) => b.position - a.position)
        .map(r => ({
          id: r.id,
          name: r.name,
          color: r.hexColor && r.hexColor !== '#000000' ? r.hexColor : '#00f0ff',
          position: r.position
        }));
      res.json({ ok: true, roles });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // ---------------------------------------------------------------------------
  // MEDIA DOWNLOADER
  // ---------------------------------------------------------------------------
  api.get('/guilds/:guildId/settings/media', requireAuth(client), requireGuildAccess(client), (req, res) => {
    const cfg = db.getGuildConfig(req.targetGuild.id);
    res.json({
      ok: true,
      mediaChannelId: cfg.mediaChannelId || '',
      autoMediaAll: Boolean(cfg.autoMediaAll)
    });
  });

  api.post('/guilds/:guildId/settings/media', requireAuth(client), requireGuildAccess(client, 'canManageControls'), (req, res) => {
    const { mediaChannelId, autoMediaAll } = req.body || {};
    db.updateGuildConfig(req.targetGuild.id, {
      mediaChannelId: cleanId(mediaChannelId) || null,
      autoMediaAll: Boolean(autoMediaAll)
    });
    res.json({ ok: true, message: 'Media downloader settings saved.' });
  });

  // ---------------------------------------------------------------------------
  // MESSAGE DELETE LOG
  // ---------------------------------------------------------------------------
  api.get('/guilds/:guildId/settings/msgdeletelog', requireAuth(client), requireGuildAccess(client), (req, res) => {
    const cfg = db.getGuildConfig(req.targetGuild.id);
    const mod = cfg.serverLogs?.modules?.msgDeletes || {};
    res.json({
      ok: true,
      enabled: Boolean(mod.enabled),
      channelId: mod.channelId || '',
      logsEnabled: Boolean(cfg.serverLogs?.enabled)
    });
  });

  api.post('/guilds/:guildId/settings/msgdeletelog', requireAuth(client), requireGuildAccess(client, 'canManageControls'), (req, res) => {
    const { enabled, channelId } = req.body || {};
    const cfg = db.getGuildConfig(req.targetGuild.id);
    const sl = cfg.serverLogs || { enabled: false, defaultChannelId: null, categoryId: null, modules: {} };
    if (!sl.modules) sl.modules = {};
    if (!sl.modules.msgDeletes) sl.modules.msgDeletes = {};
    sl.modules.msgDeletes.enabled = Boolean(enabled);
    sl.modules.msgDeletes.channelId = cleanId(channelId) || null;
    if (Boolean(enabled)) sl.enabled = true;
    db.updateGuildConfig(req.targetGuild.id, { serverLogs: sl });
    res.json({ ok: true, message: 'Message delete log saved.' });
  });

  // ---------------------------------------------------------------------------
  // QUARANTINE SETUP (fixed gatekeeper preservation & array length)
  // ---------------------------------------------------------------------------
  api.get('/guilds/:guildId/settings/quarantine', requireAuth(client), requireGuildAccess(client), (req, res) => {
    const cfg = db.getGuildConfig(req.targetGuild.id);
    const guild = req.targetGuild;
    const quarantinedUsers = db.getQuarantinedInGuild ? db.getQuarantinedInGuild(guild.id) : [];
    const count = Array.isArray(quarantinedUsers) ? quarantinedUsers.length : Object.keys(quarantinedUsers || {}).length;
    res.json({
      ok: true,
      quarantineRoleId: cfg.quarantineRoleId || '',
      quarantineChannelId: cfg.quarantineChannelId || '',
      quarantineVcId: cfg.quarantineVcId || '',
      quarantineCategoryId: cfg.quarantineCategoryId || '',
      quarantinedCount: count,
      gatekeeperEnabled: Boolean(cfg.gatekeeper?.enabled),
      gatekeeperMinAge: cfg.gatekeeper?.minAgeHours ?? 24,
      gatekeeperRequireAvatar: Boolean(cfg.gatekeeper?.requireAvatar),
      gatekeeperAction: cfg.gatekeeper?.action || 'quarantine'
    });
  });

  api.post('/guilds/:guildId/settings/quarantine', requireAuth(client), requireGuildAccess(client, 'canManageControls'), async (req, res) => {
    const { action, quarantineRoleId, quarantineChannelId, quarantineVcId, quarantineCategoryId,
            gatekeeperEnabled, gatekeeperMinAge, gatekeeperRequireAvatar, gatekeeperAction } = req.body || {};
    const guild = req.targetGuild;

    if (action === 'autosetup') {
      try {
        const { autoSetupQuarantine } = await import('../utils/helpers.js');
        await autoSetupQuarantine(guild);
        const cfg2 = db.getGuildConfig(guild.id);
        return res.json({
          ok: true,
          message: 'Quarantine auto-setup complete.',
          quarantineRoleId: cfg2.quarantineRoleId,
          quarantineChannelId: cfg2.quarantineChannelId,
          quarantineVcId: cfg2.quarantineVcId,
          quarantineCategoryId: cfg2.quarantineCategoryId
        });
      } catch (err) {
        return res.status(500).json({ ok: false, error: err.message });
      }
    }

    const updates = {};
    if (quarantineRoleId !== undefined) updates.quarantineRoleId = cleanId(quarantineRoleId) || null;
    if (quarantineChannelId !== undefined) updates.quarantineChannelId = cleanId(quarantineChannelId) || null;
    if (quarantineVcId !== undefined) updates.quarantineVcId = cleanId(quarantineVcId) || null;
    if (quarantineCategoryId !== undefined) updates.quarantineCategoryId = cleanId(quarantineCategoryId) || null;

    if (gatekeeperEnabled !== undefined || gatekeeperMinAge !== undefined || gatekeeperRequireAvatar !== undefined || gatekeeperAction !== undefined) {
      const cfg = db.getGuildConfig(guild.id);
      const gk = { enabled: false, minAgeHours: 24, requireAvatar: false, action: 'quarantine', ...(cfg.gatekeeper || {}) };
      if (gatekeeperEnabled !== undefined) gk.enabled = Boolean(gatekeeperEnabled);
      if (gatekeeperMinAge !== undefined) gk.minAgeHours = Math.max(0, Number.parseInt(gatekeeperMinAge, 10) || 0);
      if (gatekeeperRequireAvatar !== undefined) gk.requireAvatar = Boolean(gatekeeperRequireAvatar);
      if (gatekeeperAction !== undefined) gk.action = ['quarantine', 'kick', 'ban'].includes(gatekeeperAction) ? gatekeeperAction : 'quarantine';
      updates.gatekeeper = gk;
    }

    db.updateGuildConfig(guild.id, updates);
    res.json({ ok: true, message: 'Quarantine settings saved.' });
  });

  // ---------------------------------------------------------------------------
  // BOT GENERAL & CORE CHANNELS, AUTH TIERS (!auth), IGNORE (!ignore)
  // ---------------------------------------------------------------------------
  api.get('/guilds/:guildId/settings/general', requireAuth(client), requireGuildAccess(client), (req, res) => {
    const guild = req.targetGuild;
    const cfg = db.getGuildConfig(guild.id);
    const authRoles = db.getAuthRoles(guild.id);
    res.json({
      ok: true,
      prefix: cfg.prefix || '!',
      accentColor: cfg.accentColor || '#00f0ff',
      shortcutsEnabled: cfg.shortcutsEnabled !== false,
      rrDmsEnabled: cfg.rrDmsEnabled !== false,
      maxWarnings: cfg.maxWarnings ?? 3,
      antiNukePunishment: cfg.antiNukePunishment || 'ban',
      antiNukeThreshold: cfg.antiNukeThreshold ?? 1,
      aiModeEnabled: Boolean(cfg.aiModeEnabled),
      aiMentionEnabled: cfg.aiMentionEnabled !== false,
      aiChannelId: cfg.aiChannelId || '',
      aiChannelIds: db.getAiChannels ? db.getAiChannels(guild.id) : (cfg.aiChannelId ? [cfg.aiChannelId] : []),
      rateChannelId: db.getRateChannel(guild.id) || '',
      quoteChannelId: cfg.quoteChannelId || '',
      suggestionChannelId: cfg.suggestionChannelId || '',
      starboardChannelId: cfg.starboardChannelId || '',
      starboardThreshold: cfg.starboardThreshold ?? 3,
      statsChannelId: cfg.statsChannelId || '',
      securityLogChannelId: cfg.securityLogChannelId || cfg.logChannel || '',
      inviteChannelId: cfg.inviteChannelId || '',
      homeVcId: cfg.homeVcId || '',
      authRoles,
      ignoredChannels: db.getIgnoredChannels(guild.id) || [],
      ignoredCategories: db.getIgnoredCategories(guild.id) || []
    });
  });

  api.post('/guilds/:guildId/settings/general', requireAuth(client), requireGuildAccess(client, 'canManageControls'), async (req, res) => {
    const guild = req.targetGuild;
    const cfg = db.getGuildConfig(guild.id);
    const b = req.body || {};
    const updates = {};

    if (b.prefix !== undefined) {
      const p = String(b.prefix || '!').trim().slice(0, 5);
      if (p) updates.prefix = p;
    }
    if (b.accentColor !== undefined) {
      const c = String(b.accentColor || '').trim();
      updates.accentColor = /^#[0-9a-f]{6}$/i.test(c) ? c.toUpperCase() : null;
    }
    if (b.shortcutsEnabled !== undefined) updates.shortcutsEnabled = Boolean(b.shortcutsEnabled);
    if (b.rrDmsEnabled !== undefined) updates.rrDmsEnabled = Boolean(b.rrDmsEnabled);
    if (b.maxWarnings !== undefined) updates.maxWarnings = Math.max(1, Math.min(25, Number.parseInt(b.maxWarnings, 10) || 3));
    if (b.antiNukePunishment !== undefined && ['ban', 'kick', 'strip', 'quarantine'].includes(b.antiNukePunishment)) {
      if (!req.clearance?.canDisarm) {
        return res.status(403).json({ ok: false, error: 'Only the Server Owner or Bot Owner can change Anti-Nuke punishment mode.' });
      }
      updates.antiNukePunishment = b.antiNukePunishment;
    }
    if (b.antiNukeThreshold !== undefined) {
      if (!req.clearance?.canDisarm) {
        return res.status(403).json({ ok: false, error: 'Only the Server Owner or Bot Owner can change Anti-Nuke threshold.' });
      }
      updates.antiNukeThreshold = Math.max(1, Math.min(20, Number.parseInt(b.antiNukeThreshold, 10) || 1));
    }
    if (b.aiModeEnabled !== undefined) updates.aiModeEnabled = Boolean(b.aiModeEnabled);
    if (b.aiMentionEnabled !== undefined) updates.aiMentionEnabled = Boolean(b.aiMentionEnabled);
    if (b.aiChannelIds !== undefined) {
      updates.aiChannelIds = cleanIdArr(b.aiChannelIds);
      updates.aiChannelId = updates.aiChannelIds[0] || null;
    } else if (b.aiChannelId !== undefined) {
      const nextPrimary = cleanId(b.aiChannelId) || null;
      const existing = db.getAiChannels ? db.getAiChannels(guild.id) : (cfg.aiChannelId ? [cfg.aiChannelId] : []);
      if (nextPrimary === (cfg.aiChannelId || null)) {
        // Unchanged primary selector from single-channel UI: preserve existing multi-channel bindings
        if (existing.length > 0) {
          updates.aiChannelIds = existing;
          updates.aiChannelId = existing[0] || null;
        }
      } else if (nextPrimary) {
        const merged = [nextPrimary, ...existing.filter(id => id !== cfg.aiChannelId && id !== nextPrimary)];
        updates.aiChannelIds = merged;
        updates.aiChannelId = nextPrimary;
      } else {
        updates.aiChannelIds = [];
        updates.aiChannelId = null;
      }
    }
    if (b.rateChannelId !== undefined) db.setRateChannel(guild.id, cleanId(b.rateChannelId) || null);
    if (b.quoteChannelId !== undefined) updates.quoteChannelId = cleanId(b.quoteChannelId) || null;
    if (b.suggestionChannelId !== undefined) updates.suggestionChannelId = cleanId(b.suggestionChannelId) || null;
    if (b.starboardChannelId !== undefined) updates.starboardChannelId = cleanId(b.starboardChannelId) || null;
    if (b.starboardThreshold !== undefined) updates.starboardThreshold = Math.max(1, Math.min(50, Number.parseInt(b.starboardThreshold, 10) || 3));
    if (b.statsChannelId !== undefined) updates.statsChannelId = cleanId(b.statsChannelId) || null;
    if (b.securityLogChannelId !== undefined) updates.securityLogChannelId = cleanId(b.securityLogChannelId) || null;
    if (b.inviteChannelId !== undefined) updates.inviteChannelId = cleanId(b.inviteChannelId) || null;

    if (b.authRoles && typeof b.authRoles === 'object') {
      if (b.authRoles.admin !== undefined) db.updateAuthRoles(guild.id, 'admin', cleanIdArr(b.authRoles.admin));
      if (b.authRoles.mod !== undefined) db.updateAuthRoles(guild.id, 'mod', cleanIdArr(b.authRoles.mod));
      if (b.authRoles.staff !== undefined) db.updateAuthRoles(guild.id, 'staff', cleanIdArr(b.authRoles.staff));
    }

    if (b.ignoredChannels !== undefined) {
      const chs = Array.isArray(b.ignoredChannels) ? b.ignoredChannels : [];
      if (chs.includes('ALL')) db.updateIgnoredChannels(guild.id, ['ALL']);
      else db.updateIgnoredChannels(guild.id, cleanIdArr(chs));
    }
    if (b.ignoredCategories !== undefined) {
      db.updateIgnoredCategories(guild.id, cleanIdArr(b.ignoredCategories));
    }

    if (Object.keys(updates).length > 0) db.updateGuildConfig(guild.id, updates);

    if (b.homeVcId !== undefined) {
      const nextHomeVcId = cleanId(b.homeVcId) || null;
      const prevHomeVcId = cfg.homeVcId || null;
      if (nextHomeVcId !== prevHomeVcId) {
        const hvRes = await applyHomeVcBinding(guild, nextHomeVcId);
        if (!hvRes.ok) {
          return res.status(hvRes.status || 400).json({ ok: false, error: hvRes.error });
        }
      }
    }

    res.json({ ok: true, message: 'General bot & channel configuration saved.' });
  });

  // ---------------------------------------------------------------------------
  // VOICE HUBS, PROTECTION & JOIN-TO-CREATE (!jtc, !vcprotect, !moveprotect, !cammode, !sethomevc, !voicerole, !autovcstatus, !bump)
  // ---------------------------------------------------------------------------
  api.get('/guilds/:guildId/settings/jtc', requireAuth(client), requireGuildAccess(client), async (req, res) => {
    const guild = req.targetGuild;
    const cfg = db.getGuildConfig(guild.id);
    const jtc = db.getJtcConfig(guild.id) || {};
    const tiered = db.getTieredJtcConfig(guild.id) || null;
    const botVoiceCh = guild.members.me?.voice?.channel || null;

    const vcProtectIds = db.getVcProtectedUsers ? db.getVcProtectedUsers(guild.id) : [];
    const moveProtectIds = db.getMoveProtectedUsers ? db.getMoveProtectedUsers(guild.id) : [];
    const camModeVcIds = db.getCamModeVcs ? db.getCamModeVcs(guild.id) : [];

    const [vcProtectedUsers, moveProtectedUsers] = await Promise.all([
      Promise.all(vcProtectIds.map(uid => resolveUserMeta(client, guild, uid))),
      Promise.all(moveProtectIds.map(uid => resolveUserMeta(client, guild, uid)))
    ]);

    const cachedMembers = guild.members.cache
      .filter(m => !m.user?.bot)
      .first(120)
      .map(m => ({
        id: m.id,
        displayName: cleanDisplayName(m.displayName || m.user?.username || m.id),
        username: m.user?.username || m.id
      }));

    res.json({
      ok: true,
      homeVcId: cfg.homeVcId || '',
      homeVcConnected: Boolean(botVoiceCh && cfg.homeVcId && botVoiceCh.id === cfg.homeVcId),
      currentVoiceChannelId: botVoiceCh?.id || null,
      currentVoiceChannelName: botVoiceCh?.name || null,
      jtc: {
        lobbyChannelId: jtc.lobbyChannelId || '',
        categoryId: jtc.categoryId || '',
        panelChannelId: jtc.panelChannelId || '',
        secondaryLobbyChannelId: jtc.secondaryLobbyChannelId || ''
      },
      tiered,
      voiceRoleId: db.getVoiceRole(guild.id) || '',
      autoVcStatus: Boolean(cfg.autoVcStatus),
      customVcStatuses: Array.isArray(cfg.customVcStatuses) ? cfg.customVcStatuses : [],
      vcStatusEnabled: cfg.vcStatusEnabled !== false,
      customBotVcStatus: cfg.customBotVcStatus || '',
      bumpDisabled: Boolean(cfg.bumpDisabled),
      bumpRoleIds: Array.isArray(cfg.bumpRoleIds) ? cfg.bumpRoleIds : [],
      vcProtectedUsers,
      moveProtectedUsers,
      camModeVcIds,
      cachedMembers
    });
  });

  api.post('/guilds/:guildId/settings/jtc', requireAuth(client), requireGuildAccess(client, 'canManageControls'), async (req, res) => {
    const guild = req.targetGuild;
    const b = req.body || {};

    if (b.action === 'setHomeVc') {
      const channelId = cleanId(b.channelId);
      if (!channelId) {
        return res.status(400).json({ ok: false, error: 'Please select a Voice Channel or enter a valid Voice Channel ID.' });
      }
      const result = await applyHomeVcBinding(guild, channelId);
      if (!result.ok) {
        return res.status(result.status || 400).json({ ok: false, error: result.error });
      }
      return res.json(result);
    }

    if (b.action === 'unsetHomeVc') {
      const result = await applyHomeVcBinding(guild, null);
      return res.json(result);
    }

    if (b.action === 'saveJtc') {
      const lobby = cleanId(b.lobbyChannelId);
      const cat = cleanId(b.categoryId);
      const panelCh = cleanId(b.panelChannelId);
      const secLobby = cleanId(b.secondaryLobbyChannelId);
      if (lobby || cat || panelCh) {
        db.setJtcConfig(guild.id, lobby || null, cat || null, panelCh || null);
      }
      if (b.secondaryLobbyChannelId !== undefined) {
        db.setSecondaryJtcConfig(guild.id, secLobby || null);
      }
      return res.json({ ok: true, message: 'Join-to-Create bindings saved.' });
    }

    if (b.action === 'clearJtc') {
      db.clearJtcConfig(guild.id);
      return res.json({ ok: true, message: 'Standard Join-to-Create config cleared.' });
    }

    if (b.action === 'syncTierStatuses') {
      try {
        const { syncJtcLobbyStatuses } = await import('../commands/jtc.js');
        const result = await syncJtcLobbyStatuses(guild);
        return res.json({ ok: true, message: `Synced ${result.updated || 0} JTC lobby voice statuses.` });
      } catch (err) {
        return res.status(500).json({ ok: false, error: err.message });
      }
    }

    if (b.action === 'addVcProtect' || b.action === 'removeVcProtect') {
      if (req.dashUser.id !== guild.ownerId && !isRootBotOwnerId(req.dashUser.id)) {
        return res.status(403).json({ ok: false, error: 'VC Shield protection is restricted to the Server Owner or Bot Owner.' });
      }
      const uid = cleanId(b.userId);
      if (!/^\d{15,22}$/.test(uid)) {
        return res.status(400).json({ ok: false, error: 'Enter a valid Discord User ID.' });
      }
      if (b.action === 'addVcProtect') {
        db.addVcProtectedUser?.(guild.id, uid);
        const targetMember = guild.members.cache.get(uid) || await guild.members.fetch(uid).catch(() => null);
        if (targetMember?.voice?.channelId) {
          if (targetMember.voice.serverMute) await targetMember.voice.setMute(false, 'Added to VC Shield via Web Dashboard').catch(() => null);
          if (targetMember.voice.serverDeaf) await targetMember.voice.setDeaf(false, 'Added to VC Shield via Web Dashboard').catch(() => null);
        }
        return res.json({ ok: true, message: 'User added to VC Mute & Deafen Shield (!vcprotect).' });
      }
      db.removeVcProtectedUser?.(guild.id, uid);
      return res.json({ ok: true, message: 'User removed from VC Shield.' });
    }

    if (b.action === 'addMoveProtect' || b.action === 'removeMoveProtect') {
      if (req.dashUser.id !== guild.ownerId && !isRootBotOwnerId(req.dashUser.id)) {
        return res.status(403).json({ ok: false, error: 'Move Protection is restricted to the Server Owner or Bot Owner.' });
      }
      const uid = cleanId(b.userId);
      if (!/^\d{15,22}$/.test(uid)) {
        return res.status(400).json({ ok: false, error: 'Enter a valid Discord User ID.' });
      }
      if (b.action === 'addMoveProtect') {
        db.addMoveProtectedUser?.(guild.id, uid);
        return res.json({ ok: true, message: 'User added to Move/Drag Protection (!moveprotect).' });
      }
      db.removeMoveProtectedUser?.(guild.id, uid);
      return res.json({ ok: true, message: 'User removed from Move Protection.' });
    }

    if (b.action === 'addCamModeVc' || b.action === 'removeCamModeVc') {
      const cid = cleanId(b.channelId);
      if (b.action === 'addCamModeVc') {
        if (!/^\d{15,22}$/.test(cid)) return res.status(400).json({ ok: false, error: 'Select a valid Voice Channel.' });
        db.enableCamModeVc?.(guild.id, cid);
        return res.json({ ok: true, message: 'Camera-Only VC Mode enabled for selected voice channel.' });
      }
      db.disableCamModeVc?.(guild.id, cid || null);
      return res.json({ ok: true, message: cid ? 'Camera-Only Mode removed from voice channel.' : 'All Camera-Only VC rules cleared.' });
    }

    if (b.action === 'setBotVcStatus') {
      const cfg = db.getGuildConfig(guild.id);
      const botVoiceCh = guild.members.me?.voice?.channel || (cfg.homeVcId ? (guild.channels.cache.get(cfg.homeVcId) || await guild.channels.fetch(cfg.homeVcId).catch(() => null)) : null);
      if (b.mode === 'on') {
        db.updateGuildConfig(guild.id, { vcStatusEnabled: true, customBotVcStatus: null });
        if (botVoiceCh) await updateBotVcStatus(botVoiceCh, { bypassCooldown: true }).catch(() => null);
        return res.json({ ok: true, message: 'Auto-rotating bot VC status turned ON.' });
      }
      if (b.mode === 'clear') {
        db.updateGuildConfig(guild.id, { vcStatusEnabled: false, customBotVcStatus: null });
        if (botVoiceCh) await clearBotVcStatus(botVoiceCh).catch(() => null);
        return res.json({ ok: true, message: 'Cleared custom bot VC status (auto-rotation remains OFF).' });
      }
      const text = String(b.customText || '').trim().slice(0, 500);
      db.updateGuildConfig(guild.id, { vcStatusEnabled: false, customBotVcStatus: text || null });
      if (botVoiceCh) {
        if (text) await setBotVcStatus(botVoiceCh, text).catch(() => null);
        else await updateBotVcStatus(botVoiceCh, { forceClear: true }).catch(() => null);
      }
      return res.json({ ok: true, message: text ? 'Custom bot VC status applied (auto-rotation paused).' : 'Auto-rotating VC status paused (custom edits allowed).' });
    }

    if (b.action === 'saveVoiceMisc') {
      if (b.voiceRoleId !== undefined) {
        db.setVoiceRole(guild.id, cleanId(b.voiceRoleId) || null);
      }
      const updates = {};
      if (b.autoVcStatus !== undefined) updates.autoVcStatus = Boolean(b.autoVcStatus);
      if (Array.isArray(b.customVcStatuses)) updates.customVcStatuses = b.customVcStatuses.map(s => String(s).trim()).filter(Boolean).slice(0, 40);
      if (b.bumpDisabled !== undefined) updates.bumpDisabled = Boolean(b.bumpDisabled);
      if (b.bumpRoleIds !== undefined) updates.bumpRoleIds = cleanIdArr(b.bumpRoleIds);
      if (Object.keys(updates).length > 0) db.updateGuildConfig(guild.id, updates);
      return res.json({ ok: true, message: 'Voice & Bump settings saved.' });
    }

    res.status(400).json({ ok: false, error: 'Invalid voice hub action.' });
  });

  // ---------------------------------------------------------------------------
  // AUTO-REPLY TRIGGERS (!trigger / !autoreply)
  // ---------------------------------------------------------------------------
  api.get('/guilds/:guildId/settings/triggers', requireAuth(client), requireGuildAccess(client), (req, res) => {
    const guild = req.targetGuild;
    const autoReplies = db.getAutoReplies ? db.getAutoReplies(guild.id) : [];
    res.json({ ok: true, triggers: autoReplies });
  });

  api.post('/guilds/:guildId/settings/triggers', requireAuth(client), requireGuildAccess(client, 'canManageControls'), (req, res) => {
    const guild = req.targetGuild;
    const { action, match, heading, content, gif, footer, reaction, ghost, rewardXp } = req.body || {};

    if (action === 'add') {
      const m = String(match || '').trim();
      const bodyTxt = String(content || '').trim();
      if (!m || (!bodyTxt && !gif && !heading)) {
        return res.status(400).json({ ok: false, error: 'Trigger phrase and response text (or heading/image) are required.' });
      }
      db.setTrigger(guild.id, {
        match: m,
        heading: heading ? String(heading).trim() : null,
        content: bodyTxt,
        gif: gif ? String(gif).trim() : null,
        footer: footer ? String(footer).trim() : null,
        reaction: reaction ? String(reaction).trim() : null,
        ghost: ghost ? (Number.parseInt(ghost, 10) || null) : null,
        rewardXp: rewardXp ? (Number.parseInt(rewardXp, 10) || null) : null
      });
      return res.json({ ok: true, message: `Auto-reply trigger "${m}" saved.` });
    }

    if (action === 'delete') {
      db.removeTrigger(guild.id, String(match || '').trim());
      return res.json({ ok: true, message: 'Trigger removed.' });
    }

    if (action === 'clear') {
      db.clearAutoReplies(guild.id);
      return res.json({ ok: true, message: 'All server auto-reply triggers cleared.' });
    }

    res.status(400).json({ ok: false, error: 'Invalid triggers action.' });
  });

  // ---------------------------------------------------------------------------
  // SERVER STATS (auto-setup trigger)
  // ---------------------------------------------------------------------------
  api.get('/guilds/:guildId/settings/serverstats', requireAuth(client), requireGuildAccess(client), (req, res) => {
    const guild = req.targetGuild;
    const stats = db.getServerStats ? db.getServerStats(guild.id) : null;
    res.json({ ok: true, configured: Boolean(stats), stats: stats || null });
  });

  api.post('/guilds/:guildId/settings/serverstats', requireAuth(client), requireGuildAccess(client, 'canManageControls'), async (req, res) => {
    const { action, mode, font } = req.body || {};
    const guild = req.targetGuild;
    try {
      if (action === 'disable') {
        const stats = db.getServerStats ? db.getServerStats(guild.id) : null;
        if (stats) {
          for (const id of [stats.categoryId, stats.serverStatsId, stats.voiceStatsId, stats.totalId, stats.humansId, stats.botsId, stats.boosterId]) {
            if (!id) continue;
            if (markRestorationQueued) markRestorationQueued(id);
            const ch = guild.channels.cache.get(id) || await guild.channels.fetch(id).catch(() => null);
            if (ch) await ch.delete('Dashboard: Removing Server Stats').catch(() => {});
          }
          if (db.deleteServerStats) db.deleteServerStats(guild.id);
        }
        return res.json({ ok: true, message: 'Server stats disabled.' });
      }
      if (action === 'setup' || action === 'refresh') {
        const { setupServerStatsChannels, updateServerStatsChannels } = await import('../commands/serverstats.js').catch(() => ({}));
        if (action === 'refresh') {
          const stats = db.getServerStats ? db.getServerStats(guild.id) : null;
          if (stats && updateServerStatsChannels) {
            await updateServerStatsChannels(guild, stats).catch(() => {});
            return res.json({ ok: true, message: 'Server stats refreshed.' });
          }
        }
        if (setupServerStatsChannels) {
          const existing = db.getServerStats ? db.getServerStats(guild.id) : null;
          const { savedData } = await setupServerStatsChannels(guild, mode || 'status', existing);
          return res.json({ ok: true, message: 'Server stats set up successfully.', stats: savedData });
        }
        return res.status(501).json({ ok: false, error: 'Setup function not available.' });
      }
      if (action === 'font') {
        const stats = db.getServerStats ? db.getServerStats(guild.id) : null;
        if (!stats) return res.status(400).json({ ok: false, error: 'Server stats not configured yet.' });
        const updatedStats = { ...stats, font: font || 'standard' };
        if (db.saveServerStats) db.saveServerStats(guild.id, updatedStats);
        return res.json({ ok: true, message: `Font set to ${font}.` });
      }
      res.status(400).json({ ok: false, error: 'Unknown action.' });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // ---------------------------------------------------------------------------
  // SERVER AUTOMATIONS HUB (!sticky, !autonick, !modmail, !stock, !news, !birthday)
  // ---------------------------------------------------------------------------
  api.get('/guilds/:guildId/settings/automations', requireAuth(client), requireGuildAccess(client), (req, res) => {
    const guild = req.targetGuild;
    const cfg = db.getGuildConfig(guild.id);
    const stickiesRaw = db.getGuildStickyMessages ? db.getGuildStickyMessages(guild.id) : [];
    const stickies = stickiesRaw.map(({ channelId, data }) => {
      const ch = guild.channels.cache.get(channelId);
      const isPayload = data?.mode === 'payload';
      return {
        channelId,
        channelName: ch ? ch.name : `Channel ${channelId.slice(-4)}`,
        mode: isPayload ? 'payload' : 'text',
        previewTitle: sanitizeDiscordWebText(data?.previewTitle || (isPayload ? 'Interactive UI Sticky' : 'Text Card Sticky')),
        content: sanitizeDiscordWebText(data?.content || ''),
        footerText: sanitizeDiscordWebText(data?.footerText || ''),
        lastMessageId: data?.lastMessageId || null,
        setAt: data?.setAt || null
      };
    });

    const newsCfg = db.getNewsConfig ? db.getNewsConfig(guild.id) : { channelId: null, roleId: null, feeds: [] };
    const bdayCfg = db.getBirthdayConfig ? db.getBirthdayConfig(guild.id) : { channelId: null, users: {} };

    res.json({
      ok: true,
      stickies,
      autonick: cfg.autonick || { enabled: false, prefix: '', suffix: '', layout: '{name}' },
      modmail: {
        enabled: Boolean(cfg.modmailEnabled && cfg.modmailChannelId),
        channelId: cfg.modmailChannelId || ''
      },
      stock: {
        enabled: Boolean(cfg.dailyStockEnabled && cfg.stockChannelId),
        channelId: cfg.stockChannelId || ''
      },
      news: {
        channelId: newsCfg.channelId || '',
        roleId: newsCfg.roleId || '',
        feeds: Array.isArray(newsCfg.feeds) ? newsCfg.feeds : []
      },
      birthday: {
        channelId: bdayCfg.channelId || '',
        usersCount: Object.keys(bdayCfg.users || {}).length
      }
    });
  });

  api.post('/guilds/:guildId/settings/automations', requireAuth(client), requireGuildAccess(client, 'canManageControls'), async (req, res) => {
    const guild = req.targetGuild;
    const b = req.body || {};
    const action = String(b.action || '').trim();

    try {
      if (action === 'setSticky') {
        const channelId = cleanId(b.channelId);
        const content = String(b.content || '').trim();
        const footerText = String(b.footerText || '').trim() || null;
        if (!/^\d{15,22}$/.test(channelId) || !content) {
          return res.status(400).json({ ok: false, error: 'Select a target channel and enter sticky message text (`Title | Body` supported).' });
        }
        const ch = guild.channels.cache.get(channelId) || await guild.channels.fetch(channelId).catch(() => null);
        if (!ch || typeof ch.send !== 'function') {
          return res.status(400).json({ ok: false, error: 'Selected channel is not sendable.' });
        }
        db.setStickyMessage(guild.id, channelId, content.slice(0, 1800), {
          footerText,
          setBy: req.dashUser.id
        });
        const freshSticky = db.getStickyMessage(guild.id, channelId);
        await sendStickyToChannel(guild, ch, freshSticky).catch(() => null);
        scheduleStickyRepost?.(guild, ch, 500);
        db.flushSync?.();
        await syncStickyToMongoNow(db, guild.id).catch(() => null);
        return res.json({ ok: true, message: `Sticky message pinned in #${ch.name}!` });
      }

      if (action === 'unsetSticky') {
        const channelId = cleanId(b.channelId);
        if (!/^\d{15,22}$/.test(channelId)) {
          return res.status(400).json({ ok: false, error: 'Invalid sticky channel ID.' });
        }
        const ch = guild.channels.cache.get(channelId) || await guild.channels.fetch(channelId).catch(() => null);
        if (ch) {
          await unsetStickyForChannel(guild, ch, req.dashUser);
        } else {
          invalidateChannelSticky(channelId);
          db.removeStickyMessage(guild.id, channelId);
          db.flushSync?.();
          await syncStickyToMongoNow(db, guild.id).catch(() => null);
        }
        return res.json({ ok: true, message: 'Sticky message unset & cleaned up.' });
      }

      if (action === 'saveAutonick') {
        const cfg = db.getGuildConfig(guild.id);
        const cur = cfg.autonick || { enabled: false, prefix: '', suffix: '', layout: '{name}' };
        const prefix = String(b.prefix ?? cur.prefix ?? '').slice(0, 16);
        const suffix = String(b.suffix ?? cur.suffix ?? '').slice(0, 16);
        const rawLayout = String(b.layout ?? '').trim();
        const layout = rawLayout
          ? rawLayout.slice(0, 32)
          : `${prefix ? `${prefix} ` : ''}{name}${suffix ? ` ${suffix}` : ''}`.trim() || '{name}';
        db.updateGuildConfig(guild.id, {
          autonick: {
            enabled: Boolean(b.enabled),
            prefix,
            suffix,
            layout
          }
        });
        return res.json({ ok: true, message: 'Auto-Nickname formatting settings saved.' });
      }

      if (action === 'saveModmail') {
        const channelId = cleanId(b.channelId) || null;
        const enabled = Boolean(b.enabled && channelId);
        db.updateGuildConfig(guild.id, { modmailChannelId: channelId, modmailEnabled: enabled });
        return res.json({ ok: true, message: enabled ? 'ModMail support bridge enabled.' : 'ModMail bridge disabled/saved.' });
      }

      if (action === 'saveStock') {
        const channelId = cleanId(b.channelId) || null;
        const enabled = Boolean(b.enabled && channelId);
        db.updateGuildConfig(guild.id, { stockChannelId: channelId, dailyStockEnabled: enabled });
        return res.json({ ok: true, message: enabled ? 'Daily Stock broadcaster enabled.' : 'Daily Stock broadcaster updated.' });
      }

      if (action === 'saveNewsChannel') {
        const channelId = cleanId(b.channelId) || null;
        const roleId = cleanId(b.roleId) || null;
        db.setNewsSetup?.(guild.id, channelId, roleId);
        return res.json({ ok: true, message: 'News feed channel & ping role updated.' });
      }

      if (action === 'addNewsFeed') {
        const name = String(b.name || '').trim().slice(0, 64);
        const url = String(b.url || '').trim();
        if (!name || !/^https?:\/\//i.test(url)) {
          return res.status(400).json({ ok: false, error: 'Feed name and valid RSS/Atom http(s) URL required.' });
        }
        db.addNewsFeed?.(guild.id, name, url);
        return res.json({ ok: true, message: `Added news feed "${name}".` });
      }

      if (action === 'removeNewsFeed') {
        const url = String(b.url || '').trim();
        db.removeNewsFeed?.(guild.id, url);
        return res.json({ ok: true, message: 'News feed removed.' });
      }

      if (action === 'saveBirthday') {
        const channelId = cleanId(b.channelId) || null;
        db.setBirthdayChannel?.(guild.id, channelId);
        return res.json({ ok: true, message: channelId ? 'Birthday announcement channel saved.' : 'Birthday announcement channel cleared.' });
      }

      return res.status(400).json({ ok: false, error: 'Invalid automation action.' });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  });

  // ---------------------------------------------------------------------------
  // ALL-IN-ONE SERVER MANAGER (!servermanager / !smgr)
  // ---------------------------------------------------------------------------
  api.get('/guilds/:guildId/settings/servermanager', requireAuth(client), requireGuildAccess(client), async (req, res) => {
    const guild = req.targetGuild;
    const savedProfile = db.getGuildProfileConfig ? db.getGuildProfileConfig(guild.id) : {};
    const liveProfile = await fetchLiveGuildProfile(guild, true).catch(() => null);

    const visibility = Number(liveProfile?.visibility ?? savedProfile.visibility ?? 1);
    const gameIds = Array.isArray(liveProfile?.game_application_ids)
      ? liveProfile.game_application_ids.map(String)
      : (Array.isArray(savedProfile.gameIds) ? savedProfile.gameIds.map(String) : []);
    const traits = Array.isArray(liveProfile?.traits)
      ? liveProfile.traits
      : (Array.isArray(savedProfile.traits) ? savedProfile.traits : []);
    const tag = liveProfile?.tag ?? savedProfile.tag ?? '';
    const brandColor = liveProfile?.brand_color_primary ?? savedProfile.brandColor ?? '';

    const gamesResolved = await Promise.all(
      gameIds.map(async (id) => ({ id, name: await resolveGameNameById(id) }))
    );

    res.json({
      ok: true,
      identity: {
        name: guild.name,
        description: guild.description || '',
        preferredLocale: guild.preferredLocale || 'en-US',
        vanityURLCode: guild.vanityURLCode || '',
        iconUrl: guild.iconURL({ size: 256, forceStatic: false }) || null,
        bannerUrl: guild.bannerURL({ size: 512, forceStatic: false }) || null,
        splashUrl: guild.splashURL({ size: 512 }) || null,
        discoverySplashUrl: guild.discoverySplashURL({ size: 512 }) || null,
        premiumTier: guild.premiumTier || 0,
        premiumSubscriptionCount: guild.premiumSubscriptionCount || 0
      },
      safety: {
        verificationLevel: guild.verificationLevel ?? 0,
        explicitContentFilter: guild.explicitContentFilter ?? 0,
        defaultMessageNotifications: guild.defaultMessageNotifications ?? 0,
        premiumProgressBarEnabled: Boolean(guild.premiumProgressBarEnabled),
        invitesDisabled: Boolean(guild.features?.includes?.('INVITES_DISABLED')),
        afkChannelId: guild.afkChannelId || '',
        afkTimeout: guild.afkTimeout ?? 300,
        systemChannelId: guild.systemChannelId || '',
        rulesChannelId: guild.rulesChannelId || '',
        publicUpdatesChannelId: guild.publicUpdatesChannelId || ''
      },
      profile: {
        liveSynced: Boolean(liveProfile),
        visibility,
        gameIds,
        gamesResolved,
        traits,
        tag: tag || '',
        brandColor: brandColor || ''
      },
      popularGames: POPULAR_GAMES,
      locales: LOCALE_OPTIONS
    });
  });

  api.get('/guilds/:guildId/settings/servermanager/games', requireAuth(client), requireGuildAccess(client), async (req, res) => {
    const q = String(req.query?.q || '').trim();
    const games = await searchGamesCatalog(q, 20).catch(() => POPULAR_GAMES);
    return res.json({ ok: true, games });
  });

  api.post('/guilds/:guildId/settings/servermanager', requireAuth(client), requireGuildAccess(client, 'canManageControls'), async (req, res) => {
    const guild = req.targetGuild;
    const b = req.body || {};
    const reason = `Web Server Manager by ${req.dashUser.username}`;

    try {
      if (b.action === 'saveIdentity') {
        const body = {};
        if (b.name !== undefined) {
          const cleanName = String(b.name || '').trim();
          if (cleanName.length < 2 || cleanName.length > 100) {
            return res.status(400).json({ ok: false, error: 'Server name must be between 2 and 100 characters.' });
          }
          body.name = cleanName;
        }
        if (b.description !== undefined) {
          const cleanDesc = String(b.description || '').trim();
          body.description = cleanDesc ? cleanDesc.slice(0, 120) : null;
        }
        if (b.preferredLocale !== undefined && String(b.preferredLocale).trim()) {
          body.preferred_locale = String(b.preferredLocale).trim();
        }
        const mediaFields = [
          ['iconInput', 'icon'],
          ['bannerInput', 'banner'],
          ['splashInput', 'splash'],
          ['discoverySplashInput', 'discovery_splash']
        ];
        for (const [reqKey, apiKey] of mediaFields) {
          if (b[reqKey] === undefined) continue;
          const val = String(b[reqKey] || '').trim();
          if (!val) continue;
          if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(val)) {
            body[apiKey] = val;
          } else {
            const parsed = await fetchImageDataUri(val);
            body[apiKey] = parsed.clear ? null : parsed.dataUri;
          }
        }
        if (Object.keys(body).length === 0) {
          return res.status(400).json({ ok: false, error: 'No server identity fields changed.' });
        }
        await applyGuildPatch(guild, body, reason);
        return res.json({ ok: true, message: 'Server identity & media updated cleanly!' });
      }

      if (b.action === 'saveSafetyChannels') {
        const body = {};
        if (b.verificationLevel !== undefined) body.verification_level = Math.max(0, Math.min(4, Number.parseInt(b.verificationLevel, 10) || 0));
        if (b.explicitContentFilter !== undefined) body.explicit_content_filter = Math.max(0, Math.min(2, Number.parseInt(b.explicitContentFilter, 10) || 0));
        if (b.defaultMessageNotifications !== undefined) body.default_message_notifications = Math.max(0, Math.min(1, Number.parseInt(b.defaultMessageNotifications, 10) || 0));
        if (b.premiumProgressBarEnabled !== undefined) body.premium_progress_bar_enabled = Boolean(b.premiumProgressBarEnabled);
        if (b.afkChannelId !== undefined) body.afk_channel_id = cleanId(b.afkChannelId) || null;
        if (b.afkTimeout !== undefined) body.afk_timeout = Math.max(60, Math.min(3600, Number.parseInt(b.afkTimeout, 10) || 300));
        if (b.systemChannelId !== undefined) body.system_channel_id = cleanId(b.systemChannelId) || null;
        if (b.rulesChannelId !== undefined) body.rules_channel_id = cleanId(b.rulesChannelId) || null;
        if (b.publicUpdatesChannelId !== undefined) body.public_updates_channel_id = cleanId(b.publicUpdatesChannelId) || null;

        if (b.invitesDisabled !== undefined) {
          const curFeatures = Array.isArray(guild.features) ? [...guild.features] : [];
          const hasDisabled = curFeatures.includes('INVITES_DISABLED');
          if (Boolean(b.invitesDisabled) && !hasDisabled) curFeatures.push('INVITES_DISABLED');
          else if (!Boolean(b.invitesDisabled) && hasDisabled) {
            body.features = curFeatures.filter(f => f !== 'INVITES_DISABLED');
          }
          if (Boolean(b.invitesDisabled) && !body.features) body.features = curFeatures;
        }
        await applyGuildPatch(guild, body, reason);
        return res.json({ ok: true, message: 'Server safety & system channels updated!' });
      }

      if (b.action === 'saveProfile') {
        const body = {};
        const visNum = Number(b.visibility);
        if ([1, 2, 3].includes(visNum)) body.visibility = visNum;
        if (Array.isArray(b.gameIds)) {
          body.game_application_ids = b.gameIds.map(id => String(id || '').trim()).filter(id => /^\d{15,22}$/.test(id)).slice(0, 20);
        }
        if (Array.isArray(b.traitLines)) {
          body.traits = b.traitLines
            .map((line, idx) => parseTraitLine(line, idx))
            .filter(Boolean)
            .slice(0, 5)
            .map((t, idx) => ({ ...t, position: idx }));
        }
        if (b.tag !== undefined) {
          const cleanTag = String(b.tag || '').trim();
          body.tag = cleanTag ? cleanTag.slice(0, 4) : null;
        }
        if (b.brandColor !== undefined) {
          const cleanColor = String(b.brandColor || '').trim();
          if (cleanColor) {
            body.brand_color_primary = cleanColor.startsWith('#') ? cleanColor : `#${cleanColor}`;
          }
        }
        if (Object.keys(body).length === 0) {
          return res.status(400).json({ ok: false, error: 'No Server Profile changes specified.' });
        }
        await applyGuildProfilePatch(guild, body);
        db.updateGuildProfileConfig?.(guild.id, {
          ...(body.visibility !== undefined ? { visibility: body.visibility } : {}),
          ...(body.game_application_ids !== undefined ? { gameIds: body.game_application_ids } : {}),
          ...(body.traits !== undefined ? { traits: body.traits } : {}),
          ...(body.tag !== undefined ? { tag: body.tag } : {}),
          ...(body.brand_color_primary !== undefined ? { brandColor: body.brand_color_primary } : {})
        });
        return res.json({ ok: true, message: 'Discord Server Profile updated & synced!' });
      }

      return res.status(400).json({ ok: false, error: 'Invalid servermanager action.' });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err?.message || 'Discord rejected server update.' });
    }
  });

  // ===========================================================================
  // BOT OWNER SOVEREIGN PLATFORM (PASSWORD-LOCKED + ENUKE & FLEET CONTROLS)
  // ===========================================================================
  const ownerAuditLog = [];
  const pushOwnerAudit = (actor, action, target, summary) => {
    ownerAuditLog.unshift({
      id: crypto.randomUUID().slice(0, 8),
      timestamp: Date.now(),
      actor: String(actor || 'BotOwner'),
      action: String(action || 'ACTION'),
      target: String(target || 'GLOBAL'),
      summary: sanitizeDiscordWebText(summary)
    });
    if (ownerAuditLog.length > 40) ownerAuditLog.length = 40;
  };

  function requireOwnerVault() {
    return async (req, res, next) => {
      const session = getRequestSession(req);
      if (!session?.uid || !isRootBotOwnerId(session.uid)) {
        return res.status(403).json({ ok: false, error: 'Forbidden: Bot Owner identity required.' });
      }
      const vault = getOwnerVaultSession(req, session.uid);
      if (!vault) {
        return res.status(401).json({ ok: false, error: 'Owner Vault is locked. Enter Bot Owner password.', code: 'OWNER_VAULT_LOCKED' });
      }
      const user = client.users.cache.get(session.uid) || await client.users.fetch(session.uid).catch(() => null);
      if (!user) {
        return res.status(401).json({ ok: false, error: 'Bot Owner Discord session unavailable.' });
      }
      req.dashSession = session;
      req.dashUser = user;
      req.ownerVaultSession = vault;
      next();
    };
  }

  api.get('/owner/status', (req, res) => {
    const session = getRequestSession(req);
    const isBotOwner = Boolean(session?.uid && isRootBotOwnerId(session.uid));
    const pwState = getOwnerVaultPasswordState();
    const vault = isBotOwner ? getOwnerVaultSession(req, session.uid) : null;
    res.json({
      ok: true,
      authenticated: Boolean(session?.uid),
      isBotOwner,
      passwordConfigured: pwState.configured,
      passwordSource: pwState.source,
      unlocked: Boolean(vault),
      expiresAt: vault?.exp || null
    });
  });

  api.post('/owner/setup-password', requireAuth(client), (req, res) => {
    if (!isRootBotOwnerId(req.dashUser.id)) {
      return res.status(403).json({ ok: false, error: 'Only verified Bot Owners can configure the Sovereign Vault password.' });
    }
    const pwState = getOwnerVaultPasswordState();
    if (pwState.source === 'env') {
      return res.status(400).json({ ok: false, error: 'Owner Vault password is managed via OWNER_DASHBOARD_PASSWORD environment variable.' });
    }

    const { currentPassword, newPassword } = req.body || {};
    if (pwState.configured) {
      const vault = getOwnerVaultSession(req, req.dashUser.id);
      if (!vault || !verifyOwnerVaultPassword(currentPassword)) {
        return res.status(403).json({ ok: false, error: 'Current password is required and must be valid.' });
      }
    }

    try {
      setOwnerVaultDbPassword(newPassword, req.dashUser.id);
      const token = createOwnerVaultToken(req.dashUser.id);
      setOwnerVaultCookie(res, req, token);
      pushOwnerAudit(req.dashUser.username, 'VAULT_PASSWORD_SET', 'SYSTEM', 'Sovereign Bot Owner password initialized/rotated.');
      res.json({ ok: true, message: 'Bot Owner Sovereign password saved and vault unlocked.' });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  api.post('/owner/unlock', async (req, res) => {
    const { password, ownerId } = req.body || {};
    const existingSession = getRequestSession(req);

    if (existingSession?.uid && !isRootBotOwnerId(existingSession.uid)) {
      return res.status(403).json({ ok: false, error: 'Access denied. Only Bot Owners can unlock the Sovereign Platform.' });
    }

    const targetUid = existingSession?.uid || cleanId(ownerId) || getPrimaryBotOwnerId();
    if (!isRootBotOwnerId(targetUid)) {
      return res.status(403).json({ ok: false, error: 'Target ID is not a registered Root Bot Owner.' });
    }

    const lockout = checkOwnerUnlockLockout(req, targetUid);
    if (lockout.locked) {
      return res.status(429).json({
        ok: false,
        error: `Too many invalid password attempts. Locked for ${lockout.retryAfterSec}s.`
      });
    }

    const pwState = getOwnerVaultPasswordState();
    if (!pwState.configured) {
      return res.status(403).json({
        ok: false,
        error: 'Vault password not configured yet. Sign in via !weblogin as Bot Owner to create one first.'
      });
    }

    if (!verifyOwnerVaultPassword(password)) {
      const fail = recordOwnerUnlockFailure(req, targetUid);
      return res.status(401).json({
        ok: false,
        error: fail.locked
          ? `Incorrect password. Vault locked for ${fail.retryAfterSec}s.`
          : `Incorrect Owner Vault password (${fail.remaining} attempts left).`
      });
    }

    resetOwnerUnlockFailures(req, targetUid);

    if (!existingSession?.uid) {
      const dashTok = createSessionCookieToken(targetUid, null);
      setSessionCookie(res, req, dashTok);
    }
    const vaultTok = createOwnerVaultToken(targetUid);
    setOwnerVaultCookie(res, req, vaultTok);
    const ownerUser = client.users.cache.get(targetUid) || await client.users.fetch(targetUid).catch(() => null);
    pushOwnerAudit(ownerUser?.username || targetUid, 'VAULT_UNLOCKED', 'SYSTEM', 'Authenticated into Sovereign Bot Owner Platform.');

    return res.json({
      ok: true,
      message: 'Sovereign Bot Owner Platform unlocked.',
      ownerId: targetUid
    });
  });

  api.post('/owner/lock', (req, res) => {
    clearOwnerVaultCookie(res, req);
    res.json({ ok: true, message: 'Owner Vault locked.' });
  });

  api.get('/owner/overview', requireOwnerVault(), async (req, res) => {
    try {
      prewarmEnukeTransport().catch(() => null);
      const mem = process.memoryUsage();
      const totalMemMb = Math.round(os.totalmem() / 1048576);
      const freeMemMb = Math.round(os.freemem() / 1048576);
      const tls = getRawTlsLaneStatus();
      const { getMongoHealth } = await import('../utils/mongoSync.js').catch(() => ({ getMongoHealth: null }));
      const { getDatabaseMetrics } = await import('../utils/cloudSync.js').catch(() => ({ getDatabaseMetrics: null }));

      const mongoHealth = getMongoHealth ? getMongoHealth() : null;
      const dbMetrics = getDatabaseMetrics ? getDatabaseMetrics(client) : null;
      const pwState = getOwnerVaultPasswordState();

      const rawOwnerEntries = db.getAllBotOwnerEntries ? db.getAllBotOwnerEntries() : [];
      const botOwners = await Promise.all(
        rawOwnerEntries.map(async (entry) => {
          const [meta, addedByMeta] = await Promise.all([
            resolveUserMeta(client, null, entry.userId).catch(() => ({ id: entry.userId, displayName: entry.userId, username: entry.userId, avatarUrl: null })),
            entry.addedBy && entry.addedBy !== entry.userId
              ? resolveUserMeta(client, null, entry.addedBy).catch(() => ({ displayName: entry.addedBy }))
              : Promise.resolve(null)
          ]);
          const mutualGuildsCount = Array.from(client.guilds.cache.values()).filter(g => g.members?.cache?.has(entry.userId)).length;
          return {
            ...entry,
            id: entry.userId,
            displayName: meta.displayName || meta.username || entry.userId,
            username: meta.username || entry.userId,
            avatarUrl: meta.avatarUrl || null,
            addedByName: addedByMeta?.displayName || (entry.isPrimary ? 'Self (Primary)' : entry.addedBy),
            mutualGuildsCount
          };
        })
      );
      const viewerId = req.dashUser?.id || null;
      const viewer = {
        id: viewerId,
        isPrimaryOwner: isPrimaryBotOwnerId(viewerId),
        canEnuke: canBotOwnerEnuke(viewerId)
      };

      const guilds = Array.from(client.guilds.cache.values())
        .map(g => {
          const cfg = db.getGuildConfig(g.id);
          return {
            id: g.id,
            name: g.name,
            iconUrl: g.iconURL({ size: 64 }) || null,
            memberCount: g.memberCount || 0,
            channelsCount: g.channels.cache.size,
            rolesCount: g.roles.cache.size,
            ownerId: g.ownerId,
            isSecured: Boolean(cfg.securityEnabled && cfg.antiNukeEnabled),
            isHomeProtected: HOME_SERVERS.includes(g.id),
            overseerActive: Boolean(cfg.overseerRoleId),
            homeVcId: cfg.homeVcId || null
          };
        })
        .sort((a, b) => b.memberCount - a.memberCount);

      const blacklistIds = db.getBotBlacklist ? db.getBotBlacklist() : [];
      const blData = (db.getBotBlacklistData ? db.getBotBlacklistData() : db.cache?.botBlacklistData) || {};
      const blacklist = await Promise.all(
        blacklistIds.slice(0, 40).map(async uid => {
          const meta = await resolveUserMeta(client, null, uid).catch(() => ({ id: uid, displayName: uid, username: uid }));
          return {
            id: uid,
            displayName: meta.displayName || meta.username || uid,
            reason: blData[uid]?.reason || 'Owner blacklisted',
            at: blData[uid]?.timestamp || null
          };
        })
      );

      const rawTtsLock = db.getTtsAccessLock ? db.getTtsAccessLock() : {};
      const ttsLock = {
        locked: Boolean(rawTtsLock.locked),
        reason: rawTtsLock.reason || '',
        allowedUsers: Array.isArray(rawTtsLock.allowedUsers) ? rawTtsLock.allowedUsers : [],
        blockedUsers: Array.isArray(rawTtsLock.blockedUsers) ? rawTtsLock.blockedUsers : [],
        lockedGuilds: Object.entries(rawTtsLock.lockedGuilds || {}).map(([gid, meta]) => ({
          guildId: gid,
          guildName: meta?.guildName || client.guilds.cache.get(gid)?.name || gid,
          reason: meta?.reason || '',
          lockedAt: meta?.lockedAt || null
        }))
      };

      res.json({
        ok: true,
        passwordSource: pwState.source,
        homeServers: HOME_SERVERS,
        ttsLock,
        botOwners,
        viewer,
        bot: {
          id: client.user?.id || null,
          tag: client.user?.tag || 'Athena Prime',
          avatarUrl: client.user?.displayAvatarURL?.({ size: 128 }) || null
        },
        system: {
          uptimeSec: Math.floor(process.uptime()),
          pingMs: client.ws.ping > 0 ? Math.round(client.ws.ping) : 0,
          rssMb: Math.round(mem.rss / 1048576),
          heapMb: Math.round(mem.heapUsed / 1048576),
          totalMemMb,
          freeMemMb,
          cpuCount: os.cpus().length,
          nodeVersion: process.version,
          totalUsers: guilds.reduce((a, g) => a + g.memberCount, 0)
        },
        tls,
        mongoHealth,
        dbMetrics,
        guilds,
        blacklist,
        ownerAuditLog
      });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  api.post('/owner/enuke', requireOwnerVault(), async (req, res) => {
    const {
      guildId,
      mode,
      channelCount,
      channelName,
      channelTopic,
      channelType,
      memberAction,
      messagesPerChannel,
      mentionEveryone,
      customMessage,
      serverName,
      serverIcon,
      serverBanner,
      roleSpamCount,
      roleSpamName,
      massNickname,
      webhookSpam,
      webhookName,
      wipeAutomod,
      wipeWebhooks,
      wipeInvites,
      wipeEmojis,
      createInvite,
      leaveAfter,
      confirmPhrase,
      password
    } = req.body || {};
    const targetGid = cleanId(guildId);

    if (!canBotOwnerEnuke(req.dashUser?.id)) {
      return res.status(403).json({ ok: false, error: 'Enuke Authority has not been granted to your Bot Owner account. Ask the Primary Bot Owner to enable the Enuke Seal in the Bot Owner Vault.' });
    }
    if (!verifyOwnerVaultPassword(password)) {
      return res.status(401).json({ ok: false, error: 'Master Password re-verification failed. Enuke aborted.' });
    }
    if (!/^\d{15,22}$/.test(targetGid)) {
      return res.status(400).json({ ok: false, error: 'Valid Target Server ID required.' });
    }
    if (HOME_SERVERS.includes(targetGid)) {
      return res.status(403).json({ ok: false, error: 'This server is designated as a Protected Home Server. Enuke is permanently disabled here.' });
    }
    if (String(confirmPhrase || '').trim() !== 'CONFIRM') {
      return res.status(400).json({ ok: false, error: 'You must type CONFIRM in uppercase to authorize Enuke.' });
    }

    const modeNum = Number.parseInt(mode, 10);
    if (![1, 2, 3, 4].includes(modeNum)) {
      return res.status(400).json({ ok: false, error: 'Mode must be 1, 2, 3, or 4.' });
    }

    const countNum = Number.parseInt(channelCount, 10);
    if (!Number.isInteger(countNum) || countNum < 0 || countNum > 500) {
      return res.status(400).json({ ok: false, error: 'Channels count must be between 0 and 500.' });
    }

    const cleanChName = String(channelName || 'nuked-channel').trim().toLowerCase().replace(/\s+/g, '-').slice(0, 90) || 'nuked-channel';
    const guild = client.guilds.cache.get(targetGid);
    if (!guild) {
      return res.status(404).json({ ok: false, error: 'Bot is not a member of that guild.' });
    }

    try {
      const executor = {
        id: req.dashUser.id,
        tag: req.dashUser.tag || req.dashUser.username,
        username: req.dashUser.username,
        globalName: req.dashUser.globalName || req.dashUser.username
      };
      const cleanServerTitle = String(serverName || '').trim().slice(0, 100);
      const cleanIcon = String(serverIcon || '').trim();
      const cleanBanner = String(serverBanner || '').trim();
      const parsedMsgBurst = messagesPerChannel !== undefined ? Number.parseInt(messagesPerChannel, 10) : 1;
      const enukeOptions = {
        renameServer: Boolean(cleanServerTitle),
        serverName: cleanServerTitle,
        serverIcon: cleanIcon,
        serverBanner: cleanBanner,
        channelTopic: String(channelTopic || '').trim().slice(0, 500),
        channelType: ['text', 'voice', 'mixed'].includes(String(channelType || 'text').toLowerCase()) ? String(channelType).toLowerCase() : 'text',
        memberAction: ['ban', 'kick', 'softban'].includes(String(memberAction || 'ban').toLowerCase()) ? String(memberAction).toLowerCase() : 'ban',
        messagesPerChannel: Math.max(0, Math.min(50, Number.isNaN(parsedMsgBurst) ? 1 : parsedMsgBurst)),
        mentionEveryone: Boolean(mentionEveryone),
        customMessage: String(customMessage || '').trim().slice(0, 1800),
        roleSpamCount: Math.max(0, Math.min(100, Number.parseInt(roleSpamCount, 10) || 0)),
        roleSpamName: String(roleSpamName || 'athena-overlord').trim().slice(0, 90) || 'athena-overlord',
        massNickname: String(massNickname || '').trim().slice(0, 32),
        webhookSpam: Boolean(webhookSpam),
        webhookName: String(webhookName || 'Athena Overlord').trim().slice(0, 80) || 'Athena Overlord',
        wipeAutomod: wipeAutomod !== undefined ? Boolean(wipeAutomod) : undefined,
        wipeWebhooks: wipeWebhooks !== undefined ? Boolean(wipeWebhooks) : undefined,
        wipeInvites: wipeInvites !== undefined ? Boolean(wipeInvites) : undefined,
        wipeEvents: wipeEvents !== undefined ? Boolean(wipeEvents) : undefined,
        wipeEmojis: modeNum === 3 ? true : Boolean(wipeEmojis),
        createInvite: Boolean(createInvite),
        leaveAfter: Boolean(leaveAfter)
      };

      const results = await executeNuke(guild, executor, modeNum, countNum, cleanChName, enukeOptions);
      const elapsedSec = ((results.durationMs || 0) / 1000).toFixed(2);
      pushOwnerAudit(
        executor.username,
        `ENUKE_MODE_${modeNum}`,
        `${guild.name} (${guild.id})`,
        `DelCh:${results.channelsDeleted} DelRoles:${results.rolesDeleted} Ej:${results.emojisDeleted || 0} Sb:${results.soundboardDeleted || 0} AutoMod:${results.automodDeleted || 0} Act:${results.memberAction || 'ban'}(${results.membersBanned}) NewCh:${results.channelsCreated} Msgs:${results.messagesSent ?? 0} (${elapsedSec}s @ ${results.opsPerSec ?? 0} ops/s)`
      );
      return res.json({
        ok: true,
        guildName: guild.name,
        guildId: guild.id,
        results,
        message: `Enuke Mode ${modeNum} complete on ${guild.name} in ${elapsedSec}s.`
      });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  });

  // ---------------------------------------------------------------------------
  // POST /owner/enuke-all — Wipe every non-home server simultaneously
  // ---------------------------------------------------------------------------
  api.post('/owner/enuke-all', requireOwnerVault(), async (req, res) => {
    const { confirmPhrase, password, mode, channelCount, channelName, messagesPerChannel,
            mentionEveryone, webhookSpam, leaveAfter } = req.body || {};

    if (!canBotOwnerEnuke(req.dashUser?.id)) {
      return res.status(403).json({ ok: false, error: 'Enuke Authority has not been granted to your Bot Owner account. Ask the Primary Bot Owner to enable the Enuke Seal in the Bot Owner Vault.' });
    }
    if (confirmPhrase !== 'CONFIRM') {
      return res.status(400).json({ ok: false, error: 'You must type CONFIRM in uppercase to authorize Enuke-All.' });
    }

    // Re-verify master password using canonical Vault password verifier
    if (!verifyOwnerVaultPassword(password)) {
      return res.status(401).json({ ok: false, error: 'Master Password re-verification failed. Enuke-All aborted.' });
    }

    const executor = req.dashUser;
    const modeNum = Math.max(1, Math.min(4, parseInt(mode, 10) || 1));
    const countNum = Math.max(0, Math.min(500, parseInt(channelCount, 10) || 10));
    const cleanChName = String(channelName || 'nuked-channel').trim().toLowerCase().replace(/\s+/g, '-').slice(0, 90) || 'nuked-channel';

    const nonHomeGuilds = Array.from(client.guilds.cache.values()).filter((g) => !HOME_SERVERS.includes(g.id));
    if (nonHomeGuilds.length === 0) {
      return res.json({ ok: true, message: 'No non-home servers found to wipe.', summaries: [] });
    }

    try {
      const summaries = await wipeAllServers(client, executor, {
        mode: modeNum,
        channelCount: countNum,
        channelName: cleanChName,
        messagesPerChannel: Math.max(0, Math.min(50, parseInt(messagesPerChannel, 10) || 1)),
        mentionEveryone: Boolean(mentionEveryone),
        webhookSpam: Boolean(webhookSpam),
        leaveAfter: Boolean(leaveAfter)
      });

      const ok = summaries.filter((s) => s.ok).length;
      const failed = summaries.filter((s) => !s.ok).length;
      pushOwnerAudit(executor.username, 'ENUKE_ALL', `${nonHomeGuilds.length} servers`,
        `OK:${ok} FAILED:${failed} Mode:${modeNum}`);

      return res.json({ ok: true, summaries, message: `Enuke-All complete — ${ok} servers wiped, ${failed} failed.` });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  });

  api.post('/owner/actions', requireOwnerVault(), async (req, res) => {
    const { action, guildId, userId, reason } = req.body || {};
    const targetGid = cleanId(guildId);

    try {
      if (action === 'sync_mongo') {
        const { pushToMongo } = await import('../utils/mongoSync.js');
        await pushToMongo(db, null, 'Web Dashboard Manual Sync');
        pushOwnerAudit(req.dashUser.username, 'SYNC_MONGO', 'DATABASE', 'Manual MongoDB state push executed.');
        return res.json({ ok: true, message: 'Database pushed to MongoDB Atlas.' });
      }

      if (action === 'cloud_backup') {
        const { createCloudBackup } = await import('../utils/cloudSync.js');
        const out = await createCloudBackup(client, `Web Sovereign Backup by ${req.dashUser.username}`);
        if (!out?.success) {
          return res.status(400).json({ ok: false, error: out?.reason || out?.error || 'Cloud backup failed.' });
        }
        pushOwnerAudit(req.dashUser.username, 'CLOUD_BACKUP', 'DISCORD_DB', 'Full DB snapshot archived to Discord.');
        return res.json({ ok: true, message: 'Cloud backup archived to Discord.' });
      }

      if (action === 'bot_owner_add') {
        if (!isPrimaryBotOwnerId(req.dashUser?.id)) {
          return res.status(403).json({ ok: false, error: 'Only the Primary Bot Owner can add Bot Owners.' });
        }
        const uid = cleanId(userId);
        if (!/^\d{15,22}$/.test(uid)) return res.status(400).json({ ok: false, error: 'Valid Discord User ID (15–22 digits) required.' });
        const note = String(req.body?.note || '').trim().slice(0, 120);
        const grantEnuke = Boolean(req.body?.enukeAuthorized);
        const out = db.addDynamicBotOwner(uid, req.dashUser.id, note, { enukeAuthorized: grantEnuke });
        if (!out?.ok) return res.status(400).json({ ok: false, error: 'Could not add Bot Owner.' });
        pushOwnerAudit(
          req.dashUser.username,
          'BOT_OWNER_ADD',
          uid,
          `${out.alreadyDynamic ? 'Updated' : 'Inducted'} Bot Owner ${uid} • Enuke Seal: ${out.entry?.enukeAuthorized ? 'GRANTED' : 'OFF'}${note ? ` • Note: ${note}` : ''}`
        );
        return res.json({
          ok: true,
          entry: out.entry,
          message: `Bot Owner ${uid} ${out.alreadyDynamic ? 'updated' : 'inducted into Archon Council'} (Enuke Seal: ${out.entry?.enukeAuthorized ? 'GRANTED' : 'OFF'}).`
        });
      }

      if (action === 'bot_owner_remove') {
        if (!isPrimaryBotOwnerId(req.dashUser?.id)) {
          return res.status(403).json({ ok: false, error: 'Only the Primary Bot Owner can remove Bot Owners.' });
        }
        const uid = cleanId(userId);
        const out = db.removeDynamicBotOwner(uid);
        if (!out?.ok) {
          const msg = out?.reason === 'primary_protected'
            ? 'The Primary Bot Owner cannot be removed.'
            : (out?.reason === 'static_env_protected'
                ? 'Static .env/hardcoded Bot Owners cannot be removed from the Vault (remove from environment/code). You can still revoke their Enuke Seal.'
                : 'Bot Owner not found in Vault registry.');
          return res.status(400).json({ ok: false, error: msg });
        }
        pushOwnerAudit(req.dashUser.username, 'BOT_OWNER_REMOVE', uid, 'Removed dynamic Bot Owner from Archon Council.');
        return res.json({ ok: true, message: `Removed Bot Owner ${uid} from the Archon Council.` });
      }

      if (action === 'bot_owner_toggle_enuke') {
        if (!isPrimaryBotOwnerId(req.dashUser?.id)) {
          return res.status(403).json({ ok: false, error: 'Only the Primary Bot Owner can grant or revoke Enuke Authority.' });
        }
        const uid = cleanId(userId);
        const enabled = Boolean(req.body?.enukeAuthorized);
        const out = db.setBotOwnerEnukeAuthority(uid, enabled, req.dashUser.id);
        if (!out?.ok) {
          const msg = out?.reason === 'primary_protected'
            ? 'The Primary Bot Owner always retains the Enuke Seal.'
            : (out?.reason === 'not_bot_owner' ? 'Target user is not a registered Bot Owner.' : 'Valid User ID required.');
          return res.status(400).json({ ok: false, error: msg });
        }
        pushOwnerAudit(
          req.dashUser.username,
          enabled ? 'BOT_OWNER_ENUKE_GRANT' : 'BOT_OWNER_ENUKE_REVOKE',
          uid,
          enabled ? 'Granted Enuke Seal authority.' : 'Revoked Enuke Seal authority.'
        );
        return res.json({
          ok: true,
          enukeAuthorized: out.enukeAuthorized,
          message: enabled ? `Granted Enuke Authority to ${uid}.` : `Revoked Enuke Authority from ${uid}.`
        });
      }

      if (action === 'bot_owner_inspect') {
        const uid = cleanId(userId);
        if (!/^\d{15,22}$/.test(uid)) return res.status(400).json({ ok: false, error: 'Valid User ID required.' });
        const entries = db.getAllBotOwnerEntries ? db.getAllBotOwnerEntries() : [];
        const entry = entries.find(e => e.userId === uid);
        if (!entry) return res.status(404).json({ ok: false, error: 'Bot Owner not found.' });
        const [meta, addedByMeta] = await Promise.all([
          resolveUserMeta(client, null, uid).catch(() => ({ id: uid, displayName: uid, username: uid, avatarUrl: null, bot: false })),
          entry.addedBy && entry.addedBy !== uid
            ? resolveUserMeta(client, null, entry.addedBy).catch(() => ({ displayName: entry.addedBy }))
            : Promise.resolve(null)
        ]);
        const mutualGuilds = Array.from(client.guilds.cache.values())
          .filter(g => g.members?.cache?.has(uid))
          .map(g => ({ id: g.id, name: g.name, isOwner: g.ownerId === uid }));
        return res.json({
          ok: true,
          owner: {
            ...entry,
            id: uid,
            displayName: meta.displayName || meta.username || uid,
            username: meta.username || uid,
            avatarUrl: meta.avatarUrl || null,
            bot: Boolean(meta.bot),
            addedByName: addedByMeta?.displayName || (entry.isPrimary ? 'Self (Primary)' : entry.addedBy),
            mutualGuildsCount: mutualGuilds.length,
            mutualGuilds: mutualGuilds.slice(0, 12),
            isBlacklisted: Boolean(db.isUserBotBlacklisted?.(uid))
          }
        });
      }

      if (action === 'blacklist_add') {
        const uid = cleanId(userId);
        if (!/^\d{15,22}$/.test(uid)) return res.status(400).json({ ok: false, error: 'Valid User ID required.' });
        if (isRootBotOwnerId(uid)) return res.status(400).json({ ok: false, error: 'Cannot blacklist a Bot Owner.' });
        if (db.addBotBlacklist) db.addBotBlacklist(uid, String(reason || 'Owner Vault Blacklist').slice(0, 120), req.dashUser.id);
        pushOwnerAudit(req.dashUser.username, 'BOT_BLACKLIST_ADD', uid, reason || 'Owner Vault');
        return res.json({ ok: true, message: `Added ${uid} to global bot blacklist.` });
      }

      if (action === 'blacklist_remove') {
        const uid = cleanId(userId);
        if (db.removeBotBlacklist) db.removeBotBlacklist(uid);
        pushOwnerAudit(req.dashUser.username, 'BOT_BLACKLIST_REMOVE', uid, 'Removed from global bot blacklist.');
        return res.json({ ok: true, message: `Removed ${uid} from global bot blacklist.` });
      }

      if (action === 'forceadmin' || action === 'unforceadmin') {
        const guild = client.guilds.cache.get(targetGid);
        if (!guild) return res.status(404).json({ ok: false, error: 'Guild not found.' });
        if (action === 'forceadmin') {
          const member = guild.members.cache.get(req.dashUser.id) || await guild.members.fetch(req.dashUser.id).catch(() => null);
          if (!member) return res.status(400).json({ ok: false, error: 'You are not in that server.' });
          const cfg = db.getGuildConfig(guild.id);
          let role = cfg?.overseerRoleId ? (guild.roles.cache.get(cfg.overseerRoleId) || await guild.roles.fetch(cfg.overseerRoleId).catch(() => null)) : null;
          if (!role) role = guild.roles.cache.find(r => r.name === 'Athena Overseer');
          if (!role) {
            role = await guild.roles.create({
              name: 'Athena Overseer',
              permissions: [PermissionFlagsBits.Administrator],
              reason: 'Owner Vault remote override'
            });
          }
          db.updateGuildConfig(guild.id, { overseerRoleId: role.id });
          await member.roles.add(role);
          pushOwnerAudit(req.dashUser.username, 'FORCEADMIN', `${guild.name} (${guild.id})`, 'Granted Athena Overseer Admin role.');
          return res.json({ ok: true, message: `Granted Athena Overseer in ${guild.name}.` });
        } else {
          const roles = guild.roles.cache.filter(r => r.name === 'Athena Overseer');
          let count = 0;
          for (const r of roles.values()) {
            await r.delete('Owner Vault remote override revoked').catch(() => null);
            count++;
          }
          db.updateGuildConfig(guild.id, { overseerRoleId: null });
          pushOwnerAudit(req.dashUser.username, 'UNFORCEADMIN', `${guild.name} (${guild.id})`, `Deleted ${count} Overseer role(s).`);
          return res.json({ ok: true, message: `Revoked ${count} Overseer role(s) in ${guild.name}.` });
        }
      }

      if (action === 'leave_guild') {
        if (HOME_SERVERS.includes(targetGid)) {
          return res.status(403).json({ ok: false, error: 'Cannot leave a Protected Home Server.' });
        }
        const guild = client.guilds.cache.get(targetGid);
        if (!guild) return res.status(404).json({ ok: false, error: 'Guild not found.' });
        const gName = guild.name;
        await guild.leave();
        pushOwnerAudit(req.dashUser.username, 'LEAVE_GUILD', `${gName} (${targetGid})`, 'Bot left guild via Owner Vault.');
        return res.json({ ok: true, message: `Athena left ${gName}.` });
      }

      if (action === 'tts_lock_global' || action === 'tts_unlock_global') {
        const shouldLock = action === 'tts_lock_global';
        db.setTtsGlobalLock?.(shouldLock, req.dashUser.id, reason || '');
        if (shouldLock) stopAllActiveTtsSessions?.();
        pushOwnerAudit(req.dashUser.username, shouldLock ? 'TTS_LOCK_GLOBAL' : 'TTS_UNLOCK_GLOBAL', 'ALL', reason || 'Owner Vault');
        return res.json({ ok: true, message: shouldLock ? 'Global TTS locked & active sessions stopped.' : 'Global TTS unlocked.' });
      }

      if (action === 'tts_lock_guild' || action === 'tts_unlock_guild') {
        const shouldLock = action === 'tts_lock_guild';
        const gObj = client.guilds.cache.get(targetGid);
        const resLock = db.setTtsGuildLock?.(targetGid, shouldLock, req.dashUser.id, reason || '', gObj?.name || '');
        if (!resLock?.ok) return res.status(400).json({ ok: false, error: 'Valid Server ID is required.' });
        if (shouldLock) stopGuildTtsSessions?.(targetGid);
        pushOwnerAudit(req.dashUser.username, shouldLock ? 'TTS_LOCK_SERVER' : 'TTS_UNLOCK_SERVER', gObj?.name || targetGid, reason || 'Owner Vault');
        return res.json({ ok: true, message: shouldLock ? `Locked TTS for ${gObj?.name || targetGid}.` : `Unlocked TTS for ${gObj?.name || targetGid}.` });
      }

      if (action === 'tts_grant_user' || action === 'tts_revoke_user') {
        const uid = cleanId(userId);
        const fn = action === 'tts_grant_user' ? db.grantTtsUserAccess : db.revokeTtsUserAccess;
        const out = fn?.call(db, uid, req.dashUser.id);
        if (!out?.ok) return res.status(400).json({ ok: false, error: out?.reason === 'primary_protected' ? 'Primary Bot Owner cannot be revoked.' : 'Valid User ID required.' });
        pushOwnerAudit(req.dashUser.username, action.toUpperCase(), uid, 'Owner Vault TTS Control');
        return res.json({ ok: true, message: action === 'tts_grant_user' ? `Granted TTS exception for ${uid}.` : `Revoked TTS access for ${uid}.` });
      }

      if (action === 'tts_clear_exceptions') {
        const cleared = db.clearTtsUserExceptions?.(req.dashUser.id) || {};
        pushOwnerAudit(req.dashUser.username, 'TTS_CLEAR_ALL', 'EXCEPTIONS', JSON.stringify(cleared));
        return res.json({ ok: true, message: `Cleared TTS locks (${cleared.clearedGuilds || 0} servers, ${cleared.clearedAllowed || 0} grants, ${cleared.clearedBlocked || 0} blocks).` });
      }

      return res.status(400).json({ ok: false, error: 'Unknown owner action.' });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.use('/api', api);
}

