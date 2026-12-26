import { EmbedBuilder, AuditLogEvent, PermissionFlagsBits, MessageFlags } from 'discord.js';
import db from '../database.js';
import { sanitizeCV2Payload } from '../cv2.js';
import { isGuildUnderAttack, getRecentAuditEntry, isRestorationHandled } from './antinuke.js';
import { formatUserLink, formatChannelLink } from './helpers.js';
import { attachSavedMediaUrlsToSentLog } from './deletedMediaCache.js';

function cleanSnowflakeId(value) {
  if (!value) return null;
  const trimmed = String(value).trim();
  return /^\d{15,22}$/.test(trimmed) ? trimmed : null;
}

export function resolveServerLogChannelId(config, moduleName) {
  const serverLogs = config?.serverLogs;
  if (!serverLogs) return null;
  const moduleConfig = serverLogs.modules?.[moduleName];
  if (moduleConfig && moduleConfig.enabled === false) return null;

  let modChId = cleanSnowflakeId(moduleConfig?.channelId);
  if (!modChId && moduleName === 'invites') {
    modChId = cleanSnowflakeId(config?.inviteChannelId);
  } else if (!modChId && moduleName === 'voice') {
    modChId = cleanSnowflakeId(config?.voiceLogChannel);
  }

  const defChId = serverLogs.enabled ? cleanSnowflakeId(serverLogs.defaultChannelId) : null;
  return modChId || defChId || null;
}

// In-memory cache to prevent duplicate voice channel status log bursts
const voiceStatusCache = new Map();

/**
 * Format key-value pairs into a clean, aligned log description
 * matching the user reference layout.
 */
export function formatLogDescription(attributes = {}) {
  return Object.entries(attributes)
    .filter(([_, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `**${k}:** ${v}`)
    .join('\n');
}

/**
 * Build a standardized, high-contrast server log embed.
 */
export function buildServerLogEmbed({
  title,
  color = '#5865F2',
  description = '',
  attributes = null,
  client = null,
  timestamp = new Date()
}) {
  const embed = new EmbedBuilder()
    .setTitle(title)
    .setColor(color)
    .setTimestamp(timestamp);

  const descContent = attributes ? formatLogDescription(attributes) : description;
  if (descContent) {
    embed.setDescription(descContent);
  }

  if (client?.user) {
    const avatar = client.user.displayAvatarURL?.();
    const footerObj = { text: client.user.tag || 'Athena Prime' };
    if (avatar && typeof avatar === 'string' && avatar.startsWith('http')) {
      footerObj.iconURL = avatar;
    }
    embed.setFooter(footerObj);
  }

  return embed;
}

/**
 * Query executor and reason with 0ms ring buffer lookup and safe fallback.
 */
export async function getAuditExecutorAndReason(guild, actionType, targetId) {
  if (!guild) return { executor: null, reason: null };
  try {
    // 1. Ring buffer lookup (sub-1ms, zero REST contention)
    const ring = getRecentAuditEntry(guild.id, actionType, targetId);
    if (ring?.executor) {
      return { 
        executor: ring.executor, 
        reason: ring.reason || null 
      };
    }

    // 2. Safe REST fallback if guild is quiet and bot has permission
    if (!isGuildUnderAttack(guild.id) && guild.members?.me?.permissions?.has(PermissionFlagsBits.ViewAuditLog)) {
      const audit = await guild.fetchAuditLogs({ type: actionType, limit: 1 }).catch(() => null);
      const entry = audit?.entries?.first();
      if (entry && (!targetId || entry.targetId === targetId)) {
        const diff = Date.now() - entry.createdTimestamp;
        if (diff < 10000) {
          return {
            executor: entry.executor,
            reason: entry.reason || null
          };
        }
      }
    }
  } catch {}
  return { executor: null, reason: null };
}

const HIGH_CHURN_MODULES = new Set(['channels', 'roles', 'webhooks', 'server']);

/**
 * Fast synchronous check for whether server logging is active for a given module.
 * Prevents wasted REST audit-log fetches when logging is disabled.
 */
export function isServerLogModuleEnabled(guildId, moduleName) {
  if (!guildId) return false;
  if (HIGH_CHURN_MODULES.has(moduleName) && isGuildUnderAttack(guildId)) return false;
  const config = db.getGuildConfig(guildId);
  return Boolean(resolveServerLogChannelId(config, moduleName));
}

/**
 * Core logging engine for Server Logs.
 * 
 * @param {Guild} guild - The Discord guild object
 * @param {string} moduleName - e.g., 'channels', 'roles', 'server', 'voice', 'emojis', 'webhooks', 'invites'
 * @param {EmbedBuilder|Object} embedData - The EmbedBuilder or payload
 */
export async function logServerEvent(guild, moduleName, embedData) {
  try {
    if (!guild?.id || !embedData) return null;
    // ⚡ Combat Rate-Limit Shield: Only pause noisy structural churn during active attacks;
    // keep joins, leaves, kicks, bans, invites, and deletes logging reliably.
    if (HIGH_CHURN_MODULES.has(moduleName) && isGuildUnderAttack(guild.id)) return null;
    
    const config = db.getGuildConfig(guild.id);
    const serverLogs = config.serverLogs;
    if (!serverLogs) return null;

    // Fast fail if module is explicitly disabled
    const moduleConfig = serverLogs.modules?.[moduleName];
    if (moduleConfig && moduleConfig.enabled === false) return null;

    // Resolve target channel: module-specific override (incl. synced legacy keys) OR master default channel
    const targetChannelId = resolveServerLogChannelId(config, moduleName);
    if (!targetChannelId) return null;

    // Fetch and validate channel — ONLY clear DB binding on explicit 10003 Unknown Channel (and never mid-restore)
    let channel = guild.channels.cache.get(targetChannelId) || null;
    if (!channel) {
      let deletedPermanently = false;
      try {
        channel = await guild.channels.fetch(targetChannelId);
      } catch (fetchErr) {
        if (fetchErr?.code === 10003) deletedPermanently = true;
      }
      if (!channel) {
        if (deletedPermanently && !isRestorationHandled(targetChannelId)) {
          if (moduleConfig?.channelId === targetChannelId) {
            moduleConfig.channelId = null;
            db.updateGuildConfig(guild.id, { serverLogs });
          } else if (serverLogs.defaultChannelId === targetChannelId) {
            serverLogs.defaultChannelId = null;
            db.updateGuildConfig(guild.id, { serverLogs });
          } else if (moduleName === 'invites' && config.inviteChannelId === targetChannelId) {
            db.updateGuildConfig(guild.id, { inviteChannelId: null });
          } else if (moduleName === 'voice' && config.voiceLogChannel === targetChannelId) {
            db.updateGuildConfig(guild.id, { voiceLogChannel: null });
          }
        }
        return null;
      }
    }
    if (!channel.isTextBased()) return null;

    // Dispatch the log payload cleanly
    let payload;
    if (embedData?.type === 17) {
      payload = { components: [embedData], flags: MessageFlags.IsComponentsV2 };
    } else if (embedData?.components || embedData?.content) {
      payload = { ...embedData };
      if (Array.isArray(payload.components) && payload.components.some(c => c?.type === 17) && !payload.flags) {
        payload.flags = MessageFlags.IsComponentsV2;
      }
    } else {
      payload = { embeds: [embedData] };
    }

    if ((payload.flags & MessageFlags.IsComponentsV2) || (Array.isArray(payload.components) && payload.components.some(c => c?.type === 17))) {
      sanitizeCV2Payload(payload);
    }

    const sentMsg = await channel.send(payload).catch(err => {
      if (err?.code === 10003 && !isRestorationHandled(targetChannelId)) {
        if (moduleConfig?.channelId === targetChannelId) {
          moduleConfig.channelId = null;
          db.updateGuildConfig(guild.id, { serverLogs });
        } else if (serverLogs.defaultChannelId === targetChannelId) {
          serverLogs.defaultChannelId = null;
          db.updateGuildConfig(guild.id, { serverLogs });
        } else if (moduleName === 'invites' && config.inviteChannelId === targetChannelId) {
          db.updateGuildConfig(guild.id, { inviteChannelId: null });
        } else if (moduleName === 'voice' && config.voiceLogChannel === targetChannelId) {
          db.updateGuildConfig(guild.id, { voiceLogChannel: null });
        }
      } else {
        console.warn(`[ServerLogger] Failed to dispatch ${moduleName} log to ${targetChannelId} in ${guild.id}: [${err?.code || 'ERR'}] ${err?.message}`);
      }
      return null;
    });
    if (sentMsg && moduleName === 'msgDeletes' && sentMsg.attachments?.size > 0) {
      await attachSavedMediaUrlsToSentLog(sentMsg, payload);
    }
    return sentMsg || null;
  } catch (error) {
    console.error(`[ServerLogger] Failed to log ${moduleName} event in guild ${guild?.id}:`, error);
    return null;
  }
}

/**
 * Log voice channel status update with in-memory deduplication.
 */
export async function logVoiceChannelStatusUpdate(guild, channelId, newStatus) {
  if (!guild || !channelId) return;
  if (!isServerLogModuleEnabled(guild.id, 'voice')) return;
  const normalizedStatus = newStatus || '';
  const prevStatus = voiceStatusCache.get(channelId);
  if (prevStatus === normalizedStatus) return; // Deduplicate identical status pulses
  if (voiceStatusCache.size > 5000) {
    const oldest = voiceStatusCache.keys().next().value;
    if (oldest) voiceStatusCache.delete(oldest);
  }
  voiceStatusCache.set(channelId, normalizedStatus);

  const channel = guild.channels.cache.get(channelId) || await guild.channels.fetch(channelId).catch(() => null);
  const channelName = channel ? channel.name : 'Unknown Voice Channel';
  const channelLink = channel 
    ? formatChannelLink(channel, guild) 
    : `\`${channelId}\``;

  const embed = buildServerLogEmbed({
    title: 'Voice channel status updated',
    color: '#5865F2',
    attributes: {
      'Name': `${channelName} (${channelLink})`,
      'ID': `\`${channelId}\``,
      'Status': newStatus || '*Status cleared*'
    },
    client: guild.client
  });

  await logServerEvent(guild, 'voice', embed);
}
