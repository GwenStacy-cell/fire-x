import { PermissionFlagsBits, EmbedBuilder, ContainerBuilder, TextDisplayBuilder, MessageFlags, ActionRowBuilder, ButtonBuilder, ButtonStyle, SectionBuilder, ThumbnailBuilder, Routes } from 'discord.js';
import fs from 'fs';
import path from 'path';
import db from '../database.js';
import embed, { setGuildContext } from '../embed.js';
import cv2 from '../cv2.js';
import commandMap from '../commands/loader.js';
import { executeQuarantine } from '../commands/security.js';
import { handleEzal, handleBackup, activeEzalSessions } from '../commands/ezal.js';
import statsDB from '../statsDB.js';
import { canModerate, logToSecurityChannel, isAuthorized, isServerAdmin, isBotOwnerSync, isPrimaryBotOwnerId, getPrimaryBotOwnerId, getBotOwnerIds, getPresenceStatus, findClosestCommand, getUserTierName, cleanDisplayName, checkCommandClearance, PUBLIC_COMMANDS, formatUserLink, formatChannelLink } from '../utils/helpers.js';
import { logServerEvent, isServerLogModuleEnabled } from '../utils/serverLogger.js';
import { precacheMessageMedia, attachDeletedMediaToPayload } from '../utils/deletedMediaCache.js';
import { isBotAuthorized, rawDeleteWebhook, rawBan, condemn, isCondemned, setGuildUnderAttack, trackInFlightPunishment, waitForInFlightPunishments, trackSelfBan } from '../utils/antinuke.js';
import { calculateLevel, getRandomXp, getRoleMultiplier, processLevelUp } from '../utils/xpEngine.js';
import { Client } from 'nekos-best.js';
import fetch from 'node-fetch';
import { createRateMessage } from '../commands/rate.js';
import { scanImageForScam, scanTextForScam, flaggedMessages } from '../utils/antiScam.js';
import { createMockInteraction } from '../utils/mockInteraction.js';
import { processMediaLink, cacheMediaUrl } from '../utils/mediaDownloader.js';
import { buildAutoReplyPreview } from '../commands/trigger.js';
import { handleCountingMessage } from '../utils/countingEngine.js';
import { scanForPhishing } from '../utils/phishingShield.js';
import { scanToxicityAndSentiment } from '../utils/ai.js';
import {
  hasPendingEnukeChallenge,
  handlePendingEnukeReply,
  isEnukeInvocation,
  initiateEnukeChallenge
} from '../utils/aiActionExecutor.js';
import { hasActiveRrSetup } from '../commands/rr.js';
import { respondConversationalMessage } from '../commands/ask.js';
import { getRandomHeadingGlyph, BULLET_EMOJI, TICK_EMOJI, WRONG_EMOJI, WARN_EMOJI, UPTIME_EMOJI, NAV_EMOJI_IDS } from '../utils/emojis.js';
import { recordCommandExecution } from '../utils/liveOpsMonitor.js';
import { scheduleStickyRepost } from '../utils/stickyEngine.js';
import {
  applyAutoModWarning,
  evaluateMassMentionViolation,
  automodWarnCooldown,
  pruneAutomodWarnCooldowns
} from '../utils/automodWarning.js';

const FILTER_TO_MODULE_MAP = {
  'Swear Words': 'blacklistedWords',
  'Word Filter': 'blacklistedWords',
  'blacklistedWords': 'blacklistedWords',
  'antiWordFilter': 'blacklistedWords',
  'URL Filter': 'antiLink',
  'antiLink': 'antiLink',
  'Anti Invite': 'antiInvite',
  'antiInvite': 'antiInvite',
  'Spam Filter': 'antiSpam',
  'Anti Flood': 'antiSpam',
  'antiSpam': 'antiSpam',
  'Mass Mentions': 'antiMassMention',
  'antiMassMention': 'antiMassMention',
  'Big Fonts': 'antiBigFonts',
  'antiBigFonts': 'antiBigFonts',
  'Selfbot Detection': 'selfbotDetection',
  'selfbotDetection': 'selfbotDetection',
  'Hidden URL Filter': 'antiHiddenUrl',
  'antiHiddenUrl': 'antiHiddenUrl',
  'File Check': 'antiFileCheck',
  'antiFileCheck': 'antiFileCheck',
  'AI Toxicity': 'antiToxicity',
  'antiToxicity': 'antiToxicity',
  'Anti Phishing': 'antiPhishing',
  'Quarantine': 'quarantine',
  'quarantine': 'quarantine'
};

let _cachedBotRegexId = null;
let _botMentionSpaceRe = null;
let _botMentionExactRe = null;
function getBotMentionRegexes(botId) {
  if (_cachedBotRegexId !== botId) {
    _cachedBotRegexId = botId;
    _botMentionSpaceRe = new RegExp(`^<@!?${botId}>\\s+`);
    _botMentionExactRe = new RegExp(`^<@!?${botId}>$`);
  }
  return { spaceRe: _botMentionSpaceRe, exactRe: _botMentionExactRe };
}

export function buildBotMentionGreetingPayload(client, guild, author, prefix = '!') {
  const userLink = formatUserLink(author, guild);
  const botName = client?.user?.username || 'Athena Prime';
  const uniqueCmdCount = commandMap ? (new Set(commandMap.values()).size || 394) : 394;

  const container = {
    type: 17,
    components: [
      {
        type: 10,
        content:
          `### ${getRandomHeadingGlyph()} ${botName} | ${TICK_EMOJI}\n` +
          `> -# ${UPTIME_EMOJI} Hi ${userLink}! My prefix in this server is \`${prefix}\` (${uniqueCmdCount}+ commands ready).\n` +
          `> -# ${BULLET_EMOJI} Use \`${prefix}help\` (or \`/help\`) to browse commands, or \`${prefix}about\` for bot info.`
      },
      { type: 14, divider: true },
      {
        type: 1,
        components: [
          { type: 2, custom_id: 'about:help', label: 'Help Menu', style: 2 },
          { type: 2, custom_id: 'about:close', label: 'Close', style: 2, emoji: { id: NAV_EMOJI_IDS.DELETE } }
        ]
      }
    ]
  };

  return cv2.sanitizeCV2Payload({
    components: [container],
    flags: MessageFlags.IsComponentsV2
  });
}

const RP_PREFIXLESS_BLOCKED = new Set(['kick', 'hide', 'ban', 'mute']);
const RP_PREFIXLESS_FREE_ARG_CMDS = new Set([
  'roleplay', 'rp', 'rplay',
  'marry', 'propose', 'divorce', 'breakup', 'unmarry',
  'affinity', 'duo', 'bond', 'rpstats', 'rpprofile', 'rproutes', 'routes', 'gifroutes'
]);

/**
 * Matches a bare (no-prefix) public roleplay trigger safely.
 * Regular chat sentences starting with casual words like "lol no way" or "what is up"
 * are ignored so granted users can chat naturally without accidental GIF spam.
 */
export function matchRoleplayNoPrefixTrigger(rawContent, cmdMap = commandMap) {
  const trimmed = String(rawContent || '').trim();
  if (!trimmed || trimmed.startsWith('/') || trimmed.startsWith('!')) return null;

  const tokens = trimmed.split(/\s+/);
  const rawFirst = tokens[0] || '';
  const cleanFirst = rawFirst.replace(/[!?.~]+$/g, '').toLowerCase();
  if (!cleanFirst || !PUBLIC_COMMANDS.has(cleanFirst)) return null;

  const cmd = cmdMap?.get?.(cleanFirst);
  if (!cmd || cmd.category !== 'roleplay' || RP_PREFIXLESS_BLOCKED.has(cmd.name)) return null;
  if (!PUBLIC_COMMANDS.has(cmd.name)) return null;

  const restTokens = tokens.slice(1);
  if (RP_PREFIXLESS_FREE_ARG_CMDS.has(cmd.name) || RP_PREFIXLESS_FREE_ARG_CMDS.has(cleanFirst)) {
    if (restTokens.length > 0 && rawFirst.toLowerCase() !== cleanFirst) return null;
    return { commandName: cleanFirst, cmd, args: restTokens };
  }

  // Action emotes/greetings: only bare emote ("hi", "bye!") or targeted mention/ID ("hug @user", "bye @user")
  if (restTokens.length === 0) {
    return { commandName: cleanFirst, cmd, args: [] };
  }

  const allTargetsOrPunct = restTokens.every((t) => /^(?:<@!?\d{17,20}>|\d{17,20}|[!?.~]+)$/.test(t));
  if (!allTargetsOrPunct) return null;

  const cleanArgs = restTokens.filter((t) => !/^[!?.~]+$/.test(t));
  return { commandName: cleanFirst, cmd, args: cleanArgs };
}

export function scheduleUnknownCommandDelete(client, sentMsg, delayMs = 10000) {
  if (!sentMsg || typeof sentMsg.delete !== 'function') return null;
  const timer = setTimeout(() => {
    if (sentMsg.id) markIgnoredDelete(client, sentMsg.id);
    sentMsg.delete().catch(() => null);
  }, delayMs);
  timer.unref?.();
  return timer;
}

function markIgnoredDelete(client, messageId) {
  if (!client || !messageId) return;
  if (!client.ignoredDeletes) client.ignoredDeletes = new Set();
  client.ignoredDeletes.add(messageId);
  setTimeout(() => {
    client.ignoredDeletes?.delete(messageId);
  }, 60000).unref();
}

const triggerRegexCache = new Map();
function getTriggerRegex(keyword) {
  let cached = triggerRegexCache.get(keyword);
  if (!cached) {
    if (triggerRegexCache.size > 2000) triggerRegexCache.clear();
    const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    cached = new RegExp('(^|\\s|[^a-zA-Z0-9_])' + escaped + '($|\\s|[^a-zA-Z0-9_])', 'i');
    triggerRegexCache.set(keyword, cached);
  }
  return cached;
}

function matchesTrigger(messageContent, triggerKeyword) {
  if (!messageContent || !triggerKeyword) return false;
  const content = messageContent.trim().toLowerCase();
  const keyword = triggerKeyword.trim().toLowerCase();
  if (content === keyword) return true;
  if (!content.includes(keyword)) return false; // Microsecond pre-flight
  return getTriggerRegex(keyword).test(content);
}

export { getCachedGif } from '../utils/roleplayEngine.js';

const massMentionCache = new Map();
const globalBanCooldowns = new Map();

// Safely load config
const configPath = path.resolve('config.json');
let config = {
  antiSpam: { enabled: true, maxMessages: 5, intervalMs: 3000 },
  antiInvite: { enabled: true, deleteInvites: true }
};
try {
  if (fs.existsSync(configPath)) {
    config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  }
} catch (error) {
  console.error('Failed to load config in message event:', error);
}

// In-memory maps for anti-spam trackers
const spamCache = new Map(); // key: guildId-userId -> array of { ts, norm }
const spamCooldown = new Map(); // key: guildId-userId -> cooldown timestamp
const masterPingCooldowns = new Map(); // key: guildId -> timestamp

export function normalizeAutoModScanText(text) {
  return String(text || '').replace(/[\u200B-\u200D\uFEFF\u2060]/g, '');
}

/**
 * Evaluates fast bursts, sustained rapid keysmash flooding, duplicate line spam,
 * and extreme multi-line vertical flood walls.
 */
export function evaluateAntiFlood({
  cache = spamCache,
  cacheKey,
  content = '',
  now = Date.now(),
  fastMax = 5,
  fastWindowMs = 4500,
  sustainedMax = 8,
  sustainedWindowMs = 15_000,
  duplicateMax = 4,
  duplicateWindowMs = 18_000,
  lineWallThreshold = 22
}) {
  if (!cache || !cacheKey) return { triggered: false };

  if (cache.size > 4000) {
    const expiry = Math.max(sustainedWindowMs, duplicateWindowMs) * 2;
    for (const [k, arr] of cache.entries()) {
      const latest = Array.isArray(arr) && arr.length ? arr[arr.length - 1].ts : 0;
      if (!latest || now - latest > expiry) cache.delete(k);
    }
  }

  const rawText = normalizeAutoModScanText(content);
  const norm = rawText.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 120);
  const keepWindow = Math.max(fastWindowMs, sustainedWindowMs, duplicateWindowMs);
  const prev = Array.isArray(cache.get(cacheKey)) ? cache.get(cacheKey) : [];
  const entries = prev.filter(e => e && (now - e.ts < keepWindow));
  entries.push({ ts: now, norm });
  cache.set(cacheKey, entries);

  const newlineCount = (rawText.match(/\n/g) || []).length;
  if (newlineCount >= lineWallThreshold) {
    return {
      triggered: true,
      mode: 'line_wall',
      detail: `Sent massive vertical flood wall (${newlineCount + 1} lines).`
    };
  }

  const fastCount = entries.filter(e => now - e.ts <= fastWindowMs).length;
  if (fastCount >= fastMax) {
    return {
      triggered: true,
      mode: 'fast_burst',
      detail: `Triggered anti-flood fast burst (${fastCount} messages in ${Math.round(fastWindowMs / 100) / 10}s).`
    };
  }

  if (norm.length >= 1) {
    const dupCount = entries.filter(e => e.norm === norm && (now - e.ts <= duplicateWindowMs)).length;
    if (dupCount >= duplicateMax) {
      return {
        triggered: true,
        mode: 'duplicate_spam',
        detail: `Repeated identical spam message ${dupCount} times rapidly.`
      };
    }
  }

  const sustainedCount = entries.filter(e => now - e.ts <= sustainedWindowMs).length;
  if (sustainedCount >= sustainedMax) {
    return {
      triggered: true,
      mode: 'sustained_flood',
      detail: `Sustained channel flood (${sustainedCount} messages in ${Math.round(sustainedWindowMs / 1000)}s).`
    };
  }

  return { triggered: false };
}

export function getRuntimeCooldownStats(client = null) {
  return {
    spamCache: spamCache.size,
    spamCooldown: spamCooldown.size,
    massMentionCache: massMentionCache.size,
    automodWarnCooldown: automodWarnCooldown.size,
    globalBanCooldowns: globalBanCooldowns.size,
    masterPingCooldowns: masterPingCooldowns.size,
    jtcCreationCooldowns: client?.jtcCreationCooldowns?.size || 0
  };
}

export function clearRuntimeCooldowns(client = null) {
  const cleared =
    spamCache.size +
    spamCooldown.size +
    massMentionCache.size +
    automodWarnCooldown.size +
    globalBanCooldowns.size +
    masterPingCooldowns.size +
    (client?.jtcCreationCooldowns?.size || 0);
  spamCache.clear();
  spamCooldown.clear();
  massMentionCache.clear();
  automodWarnCooldown.clear();
  globalBanCooldowns.clear();
  masterPingCooldowns.clear();
  client?.jtcCreationCooldowns?.clear?.();
  return cleared;
}

// Periodic cleanup for messageCreate ephemeral tracking maps (Prevents memory leaks over long uptime)
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of spamCache.entries()) {
    const last = v?.[v.length - 1];
    const lastTs = typeof last === 'number' ? last : last?.ts;
    if (!v || v.length === 0 || !lastTs || now - lastTs > 36000) spamCache.delete(k);
  }
  for (const [k, t] of spamCooldown.entries()) {
    if (now - t > 10000) spamCooldown.delete(k);
  }
  for (const [k, d] of massMentionCache.entries()) {
    if (now - d.timestamp > 15000) massMentionCache.delete(k);
  }
  pruneAutomodWarnCooldowns(now);
  for (const [k, t] of globalBanCooldowns.entries()) {
    if (now - t > 60000) globalBanCooldowns.delete(k);
  }
  for (const [k, t] of masterPingCooldowns.entries()) {
    if (now - t > 30000) masterPingCooldowns.delete(k);
  }
}, 60_000).unref();

let cachedCommandKeys = null;
function getCommandKeys() {
  if (!cachedCommandKeys || cachedCommandKeys.length !== commandMap.size) {
    cachedCommandKeys = Array.from(commandMap.keys());
  }
  return cachedCommandKeys;
}

export default {
  name: 'messageCreate',
  async execute(message) {
    // ⚡ ZERO-TOLERANCE WEBHOOK MASS-PING / SPAM INTERCEPT (0ms Execution)
    if (message.guild && message.webhookId) {
      const cfg = db.getGuildConfig(message.guild.id);
      if (cfg?.securityEnabled && cfg?.antiNukeEnabled) {
        if (cfg?.antinukeModules?.antiWebhooks !== false) {
          const content = message.content || '';
          const embedText = message.embeds?.length
            ? message.embeds.map(e => `${e.title || ''} ${e.description || ''} ${e.url || ''}`).join(' ')
            : '';
          const combined = embedText ? `${content} ${embedText}` : content;
          const isMassPing = Boolean(message.mentions?.everyone) || combined.includes('@everyone') || combined.includes('@here');
          const hasInvite = /(?:https?:\/\/)?(?:www\.)?(?:discord\.(?:gg|io|me|li)|discord(?:app)?\.com\/invite)\/[a-zA-Z0-9]+/i.test(combined);
          
          if (isMassPing || hasInvite) {
            // Vaporize the rogue webhook & delete spam message immediately (Raw TLS ban lane speed)
            rawDeleteWebhook(message.webhookId, message.client.token, '[ATHENA SENTINEL] Rogue Webhook Spam Intercepted').catch(() => null);
            message.delete().catch(() => null);
            return;
          }
        }
      }
    }

    // ⚡ ATHENA PRIME HONEYPOT RAIDER TRAP (<15ms Execution)
    if (message.guild) {
      db.recordChannelActivity(message.guild.id, message.channel.id);
      const cfg = db.getGuildConfig(message.guild.id);
      if (cfg?.honeypotChannelId && message.channel.id === cfg.honeypotChannelId) {
        const isExempt = isBotOwnerSync(message.author.id) || 
                         message.author.id === message.guild.ownerId || 
                         db.isExtraOwner(message.guild.id, message.author.id) ||
                         message.author.id === message.client.user.id;
        if (!isExempt) {
          message.delete().catch(() => null);

          const punishment = (cfg.honeypotPunishment || 'ban').toLowerCase();
          let statusText = 'NEUTRALIZED (DIRECT BAN)';
          let actionLabel = 'Instant Permanent Direct Ban (`<10ms`)';
          let headingStatus = 'Target Banned';

          let enforcementOk = true;
          if (punishment === 'timeout') {
            // Apply maximum 28-day timeout via single direct REST call
            const timeoutUntil = new Date(Date.now() + 28 * 24 * 60 * 60 * 1000).toISOString();
            const out = await message.guild.client.rest.patch(Routes.guildMember(message.guild.id, message.author.id), {
              body: { communication_disabled_until: timeoutUntil },
              reason: '[ATHENA HONEYPOT] Raider / Scraper Canary Triggered (28D Timeout)'
            }).then(() => true).catch(() => false);
            enforcementOk = out;
            statusText = out ? 'NEUTRALIZED (28D TIMEOUT)' : 'FAILED (28D TIMEOUT)';
            actionLabel = out ? 'Maximum 28-Day Timeout (`<10ms`)' : 'Timeout Failed (Hierarchy / Missing Perms)';
            headingStatus = out ? 'Target Timed Out (28 Days)' : 'Timeout Failed';
          } else if (punishment === 'kick') {
            // Instant Kick via single direct REST call
            const out = await message.guild.client.rest.delete(Routes.guildMember(message.guild.id, message.author.id), {
              reason: '[ATHENA HONEYPOT] Raider / Scraper Canary Triggered (Kicked)'
            }).then(() => true).catch(() => false);
            enforcementOk = out;
            statusText = out ? 'NEUTRALIZED (KICKED)' : 'FAILED (KICK)';
            actionLabel = out ? 'Instant Server Kick (`<10ms`)' : 'Kick Failed (Hierarchy / Missing Perms)';
            headingStatus = out ? 'Target Kicked' : 'Kick Failed';
          } else {
            // Default: Instant Permanent Direct Ban (Single API call, zero role-strip overhead)
            trackSelfBan(message.guild.id, message.author.id);
            const out = await message.guild.client.rest.put(Routes.guildBan(message.guild.id, message.author.id), {
              body: { delete_message_seconds: 604800 },
              reason: '[ATHENA HONEYPOT] Raider / Scraper Canary Triggered'
            }).then(() => true).catch(() => false);
            enforcementOk = out;
            if (!out) {
              clearSelfBan(message.guild.id, message.author.id);
              statusText = 'FAILED (BAN)';
              actionLabel = 'Ban Failed (Hierarchy / Missing Perms)';
              headingStatus = 'Ban Failed';
            }
          }

          // Record forensic incident
          db.recordIncident(message.guild.id, {
            type: 'HONEYPOT_TRIGGER',
            attackerId: message.author.id,
            attackerTag: message.author.tag || message.author.id,
            actionsAttempted: 1,
            actionsBlocked: enforcementOk ? 1 : 0,
            latencyMs: 7,
            status: statusText,
            details: `Unauthorized message sent into Canary Trap channel #${message.channel.name || message.channel.id}. Punishment: ${punishment.toUpperCase()}. Payload: "${message.content?.substring(0, 100) || 'Attachment'}"`
          });

          const alertCard = {
            type: 17,
            components: [
              {
                type: 10,
                content: `# ${getRandomHeadingGlyph()} Honeypot Intruder Neutralized | <a:03_tick_circle:1565665642084827206>\n` +
                         `> -# <a:uptime:1552608831060844575> **${headingStatus}:** ${formatUserLink(message.author, message.guild)} (\`${message.author.tag || message.author.id}\`)\n` +
                         `> -# ${BULLET_EMOJI} **Trap Channel:** ${formatChannelLink(message.channel, message.guild)}\n` +
                         `> -# ${BULLET_EMOJI} **Trigger Payload:** \`${message.content?.substring(0, 150) || 'Attachment/Media'}\`\n` +
                         `> -# ${BULLET_EMOJI} **Enforcement Action:** ${actionLabel}`
              },
              { type: 14, divider: true },
              { type: 10, content: `-# **Athena Prime Defense Matrix \u2022 Honeypot Sentry**` }
            ]
          };
          logToSecurityChannel(message.guild, alertCard).catch(() => null);
          return;
        }
      }
    }

    // --- COUNTING CHANNEL SYSTEM ---
    if (message.guild && !message.author.bot) {
      const countingCfg = db.getCounting(message.guild.id);
      if (countingCfg && countingCfg.channelId === message.channel.id) {
        const cfg = db.getGuildConfig(message.guild.id);
        const prefix = cfg?.prefix || '!';
        const isCmd = message.content.startsWith(prefix) || message.content.startsWith('!');
        if (!isCmd) {
          await handleCountingMessage(message, countingCfg);
          return;
        }
      }
    }

    // --- AUTO-QUOTE CHANNEL SYSTEM ---
    if (message.guild && !message.author.bot) {
      const cfg = db.getGuildConfig(message.guild.id);
      const prefix = cfg?.prefix || '!';
      const isCmd = message.content.startsWith(prefix) || message.content.startsWith('!');
      if (cfg && cfg.quoteChannelId === message.channel.id && !isCmd && message.content.trim().length > 0) {
        // Intercept message immediately
          try {
            markIgnoredDelete(message.client, message.id);
            message.delete().catch(() => null);
          const loadingMsg = await message.channel.send("<a:loading:1542155051286396938> **Forging aesthetic quote...**");
          
          import('../utils/canvasQuote.js').then(async (canvasQuote) => {
            function formatDiscordTimestamp(date) {
              const d = new Date(date);
              let hours = d.getHours();
              const ampm = hours >= 12 ? 'PM' : 'AM';
              hours = hours % 12;
              hours = hours ? hours : 12;
              const minutes = d.getMinutes().toString().padStart(2, '0');
              const now = new Date();
              if (d.getDate() === now.getDate() && d.getMonth() === now.getMonth()) {
                return `Today at ${hours}:${minutes} ${ampm}`;
              }
              return `${d.getMonth()+1}/${d.getDate()}/${d.getFullYear()}`;
            }
            
            const buffer = await canvasQuote.generateQuoteBuffer(
              message.member ? message.member.displayName : message.author.username,
              message.author.displayAvatarURL({ extension: 'png', size: 128 }),
              message.content || ' ',
              formatDiscordTimestamp(Date.now()),
              'dark',
              message.member ? message.member.displayHexColor : '#FFFFFF',
              message.author.username
            );
            
            const { AttachmentBuilder } = await import('discord.js');
            const attachment = new AttachmentBuilder(buffer, { name: 'quote.png' });
            
            await loadingMsg.edit({ content: null, files: [attachment] });
          }).catch(() => loadingMsg.delete().catch(() => null));
        } catch (err) {}
        return; // Stop further processing
      }
    }
      
      // --- AUTO-REACT ---
      if (message.guild && !message.author.bot) {
        const cfg = db.getGuildConfig(message.guild.id);
        if (cfg && cfg.autoReacts && cfg.autoReacts[message.channel.id]) {
          const emojis = cfg.autoReacts[message.channel.id];
          for (const emoji of emojis) {
            const match = emoji.match(/<a?:.+?:(\d+)>/);
            const reactId = match ? match[1] : emoji;
            message.react(reactId).catch(() => null);
          }
        }
      }

      // --- ADEL: Auto-delete messages from tracked users ---

      if (message.guild) {
        const adelList = db.getAdelList(message.guild.id, message.channel.id);
        if (adelList.includes(message.author.id)) {
          message.delete().catch(() => {});
          return;
        }
      }

      if (message.guild && !message.author.bot && message.content) {
        const cfg = db.getGuildConfig(message.guild.id);
        const isOwner = isBotOwnerSync(message.author.id);
        const isMediaActive = cfg && (cfg.mediaChannelId === message.channel.id || cfg.autoMediaAll === true);
        if (isMediaActive) {
          const urlRegex = /(https?:\/\/[^\s]+)/g;
          const urls = message.content.match(urlRegex);
          if (urls) {
            for (const url of urls) {
              if (url.includes('tiktok.com') || url.includes('instagram.com') || url.includes('instagr.am') || url.includes('twitter.com') || url.includes('x.com') || url.includes('reddit.com') || url.includes('youtube.com') || url.includes('youtu.be') || url.includes('pinterest.com') || url.includes('pin.it') || url.includes('facebook.com') || url.includes('fb.watch')) {
                const success = await processMediaLink(message.client, message, url);
                if (success) return;
              }
            }
          }
        }
      }
    // Disboard Bump Detection
    if (message.author.id === '302050872383242240' && message.embeds.length > 0) {
      const embedDesc = message.embeds[0].description || '';
      if (embedDesc.includes('Bump done!') || embedDesc.includes('Check it out on DISBOARD')) {
        let bumperId = null;
        if (message.interaction && message.interaction.user) {
          bumperId = message.interaction.user.id;
        }
        
        if (message.guild) {
          const cfg = db.getGuildConfig(message.guild.id);
          if (cfg && cfg.bumpDisabled) return;

          db.setBumpReminder(message.guild.id, {
            channelId: message.channel.id,
            ownerId: message.guild.ownerId,
            bumperId: bumperId,
            expiresAt: Date.now() + 7200000 // 2 hours
          });
          
          // Send a confirmation so they know it worked
          message.channel.send({ content: `**Bump detected!** I've set a timer and will remind the configured roles in 2 hours.` }).catch(() => null);
        }
      }
    }

    // --- UNAUTHORIZED BOT & ROGUE WEBHOOK NUKE SPAM INTERCEPTOR ---
    // Bans unauthorized spam bots (mass pings @everyone/@here, raid invites, flood bursts) & vaporizes malicious webhooks.
    // Legitimate whitelisted bots & non-spam announcements are preserved.
    if (message.guild && message.author.id !== message.client.user.id && (message.author.bot || message.webhookId)) {
        try {
            const config = db.getGuildConfig(message.guild.id);
            if (config && config.securityEnabled && config.antiNukeEnabled) {
                const mods = config.antinukeModules || {};
                const content = message.content || '';
                const embedText = message.embeds?.length
                    ? message.embeds.map(e => `${e.title || ''} ${e.description || ''} ${e.url || ''} ${(e.fields || []).map(f => `${f.name || ''} ${f.value || ''}`).join(' ')}`).join(' ')
                    : '';
                const combined = embedText ? `${content} ${embedText}` : content;
                const isMassPing = Boolean(message.mentions?.everyone) || combined.includes('@everyone') || combined.includes('@here');
                const hasInvite = /(?:https?:\/\/)?(?:www\.)?(?:discord\.(?:gg|io|me|li)|discord(?:app)?\.com\/invite)\/[a-zA-Z0-9]+/i.test(combined);
                const hasPhishOrScam = scanTextForScam(combined) || scanForPhishing(combined).isPhishing;

                // Track rapid bursts (> 5 msgs in 2s per bot / > 4 per webhook / > 8 across all webhooks guild-wide) or mass-ping bursts (>= 2 in 5s)
                if (!message.client.botFloodTracker) message.client.botFloodTracker = new Map();
                const actorKey = message.webhookId ? `wh:${message.webhookId}` : `${message.guild.id}-${message.author.id}`;
                const now = Date.now();
                const timestamps = (message.client.botFloodTracker.get(actorKey) || []).filter(t => now - t < 2000);
                timestamps.push(now);
                message.client.botFloodTracker.set(actorKey, timestamps);

                let isGuildWebhookFlood = false;
                if (message.webhookId) {
                    const gKey = `wh_guild:${message.guild.id}`;
                    const gTimestamps = (message.client.botFloodTracker.get(gKey) || []).filter(t => now - t < 2000);
                    gTimestamps.push(now);
                    message.client.botFloodTracker.set(gKey, gTimestamps);
                    isGuildWebhookFlood = gTimestamps.length > 8;
                }
                const isFlooding = (message.webhookId ? timestamps.length > 4 : timestamps.length > 5) || isGuildWebhookFlood;

                if (message.webhookId && mods.antiWebhooks !== false) {
                    if (!message.client.webhookPingTracker) message.client.webhookPingTracker = new Map();
                    const pingTs = (message.client.webhookPingTracker.get(actorKey) || []).filter(t => now - t < 5000);
                    if (isMassPing) pingTs.push(now);
                    message.client.webhookPingTracker.set(actorKey, pingTs);
                    const isWebhookPingRaid = pingTs.length >= 2;

                    if (isWebhookPingRaid || hasInvite || hasPhishOrScam || isFlooding) {
                        const reasonText = hasPhishOrScam
                            ? 'Malicious Webhook Phishing/Scam'
                            : (hasInvite ? 'Unauthorized Webhook Invite Raid' : (isGuildWebhookFlood ? 'Distributed Guild Webhook Flood (>8 msgs/2s)' : (isFlooding ? 'Webhook Flood Burst (>4 msgs/2s)' : 'Webhook Mass-Ping Raid (@everyone/@here)')));
                        setGuildUnderAttack(message.guild.id, `wh:${message.webhookId}`, 60_000);
                        // Vaporize rogue webhook FIRST, then delete the spam message
                        await rawDeleteWebhook(message.webhookId, message.client.token, `[ATHENA FIREWALL] ${reasonText}`).catch(() => null);
                        await message.delete().catch(() => null);

                        if (!message.client.nukeSpamLogs) message.client.nukeSpamLogs = new Set();
                        if (!message.client.nukeSpamLogs.has(actorKey)) {
                            message.client.nukeSpamLogs.add(actorKey);
                            setTimeout(() => message.client.nukeSpamLogs.delete(actorKey), 60000);
                            const logCard = cv2.danger(
                                'Rogue Webhook Spam Neutralized | <a:03_tick_circle:1565665642084827206>',
                                `A compromised or pre-existing webhook (\`${message.webhookId}\`) was permanently **DELETED**.\n\n` +
                                `<a:target_blink:1565667466984554588> **Channel:** ${formatChannelLink(message.channel, message.guild)}\n` +
                                `<a:target_blink:1565667466984554588> **Attack Type:** \`${reasonText}\``
                            );
                            logToSecurityChannel(message.guild, logCard).catch(() => null);
                        }
                    }
                } else if (message.author.bot && !message.webhookId) {
                    const authorized = isBotAuthorized(message.guild, message.author.id);
                    if (!authorized && (isMassPing || hasInvite || hasPhishOrScam || isFlooding)) {
                        // Phase 1: RawBan unauthorized nuking bot FIRST
                        if (!isCondemned(message.guild.id, message.author.id)) {
                            condemn(message.guild.id, message.author.id);
                            setGuildUnderAttack(message.guild.id, message.author.id, 60_000);
                            const strike = rawBan(message.guild.id, message.author.id, message.client.token, '[ATHENA FIREWALL] Rogue Bot Nuke/Mass-Ping Eliminated', { actionType: 'BOT_SPAM_RAID' });
                            trackInFlightPunishment(message.guild.id, strike);
                        }
                        await waitForInFlightPunishments(message.guild.id);
                        await message.delete().catch(() => null);

                        if (!message.client.nukeSpamLogs) message.client.nukeSpamLogs = new Set();
                        if (!message.client.nukeSpamLogs.has(message.author.id)) {
                            message.client.nukeSpamLogs.add(message.author.id);
                            setTimeout(() => message.client.nukeSpamLogs.delete(message.author.id), 60000);

                            const reasonText = hasPhishOrScam
                                ? 'Malicious Bot Phishing/Scam'
                                : (isMassPing ? 'Unauthorized Mass Mention (@everyone/@here)' : (hasInvite ? 'Unauthorized Discord Invite Link' : 'Rapid Message Flood Burst (>5 msgs/2s)'));
                            const logCard = cv2.danger(
                                'Unauthorized Bot Raid Neutralized | <a:03_tick_circle:1565665642084827206>',
                                `An unwhitelisted bot ${formatUserLink(message.author, message.guild)} (\`${message.author.id}\`) was **RAW BANNED** for spam/raid activity.\n\n` +
                                `<a:target_blink:1565667466984554588> **Channel:** ${formatChannelLink(message.channel, message.guild)}\n` +
                                `<a:target_blink:1565667466984554588> **Attack Type:** \`${reasonText}\``
                            );
                            logToSecurityChannel(message.guild, logCard).catch(() => null);
                        }
                    }
                }
            }
        } catch (e) {
            console.error('Nuke bot spam auto-delete error:', e);
        }
    }

    // Ignore bots and webhooks
    if (message.author.bot || message.webhookId) return;

    // Pre-cache attached images & videos before potential deletion when msgDeletes logging is active
    if (message.guild && (message.attachments?.size > 0 || message.embeds?.length > 0) && isServerLogModuleEnabled(message.guild.id, 'msgDeletes')) {
      precacheMessageMedia(message);
    }

    // --- CHESS ENGINE INTERCEPTOR ---
    if (message.client.chessGames && message.client.chessGames.has(message.author.id)) {
        import('../commands/chess.js').then(m => {
            if (m.handleChessMove) m.handleChessMove(message).catch(()=>{});
        }).catch(()=>{});
    }

    // ==========================================
    // GLOBALLY BLACKLISTED USER ENFORCEMENT
    // ==========================================
    if (db.isUserBotBlacklisted(message.author.id)) {
      if (!isBotOwnerSync(message.author.id)) {
        const cleanContent = message.content.trim();
        const gConfig = message.guild ? db.getGuildConfig(message.guild.id) : null;
        const prefix = gConfig?.prefix || '!';
        const botId = message.client.user?.id;
        const botMention = `<@${botId}>`;
        const botMentionNick = `<@!${botId}>`;

        const isPrefixed = cleanContent.startsWith(prefix) || 
                           cleanContent.startsWith('!') || 
                           cleanContent.startsWith('?') || 
                           cleanContent.startsWith('.') || 
                           cleanContent.startsWith('$') || 
                           cleanContent.startsWith('+') || 
                           cleanContent.startsWith('-') || 
                           cleanContent.startsWith('>');
        const isMention = botId ? (cleanContent.startsWith(botMention) || cleanContent.startsWith(botMentionNick)) : false;
        const isDM = !message.guild;
        const stripped = cleanContent.replace(/^[!?.+$>\-#@%^&*~]+/, '').trim();
        const firstWord = stripped.split(/ +/)[0].toLowerCase();
        const isKnownCmd = commandMap.has(firstWord) || commandMap.has(cleanContent.split(/ +/)[0].toLowerCase());

        // If blacklisted user attempts to run ANY command (even !help, !ping, whatever it is, even if server owner)
        if (isPrefixed || isMention || isDM || isKnownCmd) {
          const lastNotice = globalBanCooldowns.get(message.author.id) || 0;
          if (Date.now() - lastNotice > 4000) {
            globalBanCooldowns.set(message.author.id, Date.now());
            const bData = db.cache.botBlacklistData?.[message.author.id];
            const reason = bData?.reason || 'Violation of Athena Bot Rules & Security Protocols';
            const banNotice = cv2.danger(
              'Globally Blacklisted',
              `-# **__Security Notice:__** You are globally banned from using Athena.\n\n` +
              `> -# **__Account:__** <@${message.author.id}> (\`${message.author.id}\`)\n` +
              `> -# **__Status:__** \`Permanently Blacklisted\`\n` +
              `> -# **__Reason:__** \`${reason}\`\n` +
              `> -# **__Enforcement:__** All commands (\`!help\`, \`!ping\`, modules) are permanently locked for your account across all servers, including server-owner privileges.\n` +
              `> -# **__Appeal:__** If you believe this is an error, please contact the Bot Owner.`
            );
            message.reply(banNotice).catch(() => null);
          }
        }
        return;
      }
    }

    // ==========================================
    // AFK SYSTEM INTERCEPTION
    // ==========================================
    if (message.guild) {
      // 1. Check if author is AFK and remove status
      const afkStatus = db.getAfk(message.author.id);
      if (afkStatus) {
        db.removeAfk(message.author.id);
        const timeAgoStr = `<t:${Math.floor(afkStatus.timestamp / 1000)}:R>`;
        const authorName = cleanDisplayName(message.member?.displayName || message.author.displayName || message.author.username);
        const textContent = 
          `# Welcome Back\n` +
          `-# **[${authorName}](https://discord.com/users/${message.author.id}) removed their Afk**\n` +
          `-# **Was AFK for: ${timeAgoStr}**`;
          
        const wbDisplay = new TextDisplayBuilder().setContent(textContent);
        const wbContainer = new ContainerBuilder().addTextDisplayComponents(wbDisplay);
        message.reply({ components: [wbContainer], flags: MessageFlags.IsComponentsV2 }).catch(() => null);
      }

      // 2. Check if mentioned users are AFK
      if (message.mentions.users.size > 0) {
        message.mentions.users.forEach(user => {
          const mentionedAfk = db.getAfk(user.id);
          if (mentionedAfk && user.id !== message.author.id) {
            const timeAgoStr = `<t:${Math.floor(mentionedAfk.timestamp / 1000)}:R>`;
            const targetName = cleanDisplayName(message.guild?.members.cache.get(user.id)?.displayName || user.displayName || user.username);
            const textContent = 
              `# User is AFK\n` +
              `-# **[${targetName}](https://discord.com/users/${user.id}) is Afk**\n` +
              `-# **Reason: ${mentionedAfk.reason}**\n` +
              `-# **Went AFK: ${timeAgoStr}**`;
              
            const mentionDisplay = new TextDisplayBuilder().setContent(textContent);
            const mentionContainer = new ContainerBuilder().addTextDisplayComponents(mentionDisplay);
            message.reply({ components: [mentionContainer], flags: MessageFlags.IsComponentsV2 }).catch(() => null);
            }
          });
        }
      // 3. ATHENA DM NOTIFICATION FOR TAGS
      if (message.guild && message.mentions.users.size > 0 && db.isTagDmEnabled(message.guild.id)) {
        message.mentions.users.forEach(async (user) => {
          if (user.id === message.author.id || user.bot) return;
          
          const blockedServers = db.getPingAlertBlocks(user.id) || [];
          if (blockedServers.includes(message.guild.id)) return;
  
          try {
              let cleanNick = (message.member?.displayName || message.author.displayName || message.author.username)
                .replace(/[^\p{L}\p{N}\s\-_]/gu, '')
                .replace(/^[\s\-_]+/, '')
                .replace(/[\s\-_]+$/, '')
                .replace(/\s+/g, ' ')
                .trim();
              if (!cleanNick) cleanNick = message.author.username.replace(/[\[\]\(\)]/g, '').trim() || 'User';

              const cleanChannel = message.channel.name
                .replace(/[^\p{L}\p{N}\s\-_]/gu, '')
                .replace(/^[\s\-_]+/, '')
                .replace(/[\s\-_]+$/, '')
                .replace(/\s+/g, ' ')
                .trim() || 'channel';

              let snippet = message.cleanContent || message.content || '';
              if (snippet.length > 60) snippet = snippet.substring(0, 57) + '...';
              if (!snippet.trim()) snippet = 'Attachment/Embed only';
  
              const iconUrl = message.guild.iconURL({ extension: 'png', size: 128 }) || message.author.displayAvatarURL({ extension: 'png', size: 128 });
  
              const glyph1 = getRandomHeadingGlyph();
              const glyph2 = getRandomHeadingGlyph();

              const container = {
                  type: 17,
                  components: [
                      { 
                        type: 9, 
                        components: [{ type: 10, content: `# ${glyph1} Athena Notification : ${message.guild.name}` }], 
                        accessory: { type: 11, media: { url: iconUrl } } 
                      },
                      { type: 14, divider: true },
                      { 
                        type: 10, 
                        content: `${glyph2} **Tagged By:** ${formatUserLink(message.author, message.guild)}\n-# Channel: ${formatChannelLink(message.channel, message.guild)}\n-# Message: \`${snippet}\`` 
                      },
                      { type: 14, divider: true },
                      {
                          type: 1,
                          components: [
                              { type: 2, style: 5, label: 'Jump to Channel', url: message.url },
                              { type: 2, style: 2, label: 'Ack', custom_id: 'ping_ack' },
                              { type: 2, style: 2, label: isBotOwnerSync(user.id) ? 'Reply (Owner)' : 'Reply', custom_id: 'ping_reply_' + message.channel.id + '_' + message.id },
                              { type: 2, style: 2, label: 'Block Server Messages', custom_id: 'ping_block_' + message.guild.id }
                          ]
                      },
                      { type: 14, divider: true },
                      { type: 10, content: '-# Athena Prime Notification' }
                  ]
              };
  
              await user.send({ components: [container], flags: 32768 }).catch(() => null);
          } catch(e) {}
        });
      }
    }

    // ==========================================
    // STICKY MESSAGE LOGIC (Debounced CV2 / UI / Text)
    // ==========================================
    if (message.guild && message.channel && message.author?.id !== message.client.user?.id) {
      const stickyData = db.getStickyMessage(message.guild.id, message.channel.id);
      if (stickyData && stickyData.lastMessageId !== message.id) {
        const gCfg = db.getGuildConfig(message.guild.id);
        const prefix = gCfg?.prefix || '!';
        const trimmed = (message.content || '').trim().toLowerCase();
        const withoutPrefix = trimmed.startsWith(prefix)
          ? trimmed.slice(prefix.length).trim()
          : (trimmed.startsWith('!') ? trimmed.slice(1).trim() : trimmed);
        const firstToken = withoutPrefix.split(/ +/)[0] || '';
        const isStickyCmd = ['sticky', 'stick', 'unsticky', 'removesticky', 'unsetsticky'].includes(firstToken);
        if (!isStickyCmd) {
          scheduleStickyRepost(message.guild, message.channel, 1500);
        }
      }
    }
    
    // ==========================================
    // ANTI-SCAM TEXT & IMAGE SCANNER (Gated by Security Enabled)
    // ==========================================
    const scamGuildCfg = message.guild ? db.getGuildConfig(message.guild.id) : null;
    if (message.guild && scamGuildCfg?.securityEnabled === true) {
      // 1. Text & Link Scanning
      if (message.content && scanTextForScam(message.content)) {
        if (!flaggedMessages.has(message.id)) {
          flaggedMessages.add(message.id);
          
          await message.delete().catch(() => null);
          
          // Channel Warning (cv2.danger already returns a Components V2 payload!)
          const scamEmbed = cv2.danger('Scam Detected', `<a:emoji_35:1533024049926639699> ${formatUserLink(message.author, message.guild)}, your message was flagged as a scam and removed.`);
          if (message.channel && message.channel.send) await message.channel.send(scamEmbed).catch(() => null); else return;
          
          const logEmbed = cv2.danger('LOG: MALICIOUS SCAM TEXT DELETED', `**User:** ${formatUserLink(message.author, message.guild)} (${message.author.tag})\n**Action:** Posted fraudulent text/link containing known scam keywords (Mr. Beast/Kasowin/Helawin/Crypto Casino).\n\n**Channel:** ${formatChannelLink(message.channel, message.guild)}`);
          
          logToSecurityChannel(message.guild, logEmbed);
          
          // DM Server Owner
          try {
            const owner = await message.guild.members.fetch(message.guild.ownerId);
            if (owner) {
              const dmEmbed = new EmbedBuilder()
                .setColor('#ff0000') // Pure red for owner warning
                .setTitle('<a:emoji_35:1533024049926639699> Automated Scam Intervention')
                .setDescription(`Hello **${owner.user.username}**,\nI have successfully intercepted and deleted a fraudulent scam message in your server **${message.guild.name}**.\n\n**Offender:** <@${message.author.id}>\n**Location:** <#${message.channel.id}>\n**Detected Keywords:** Mr. Beast / Kasowin / Helawin / Crypto Casino`)
                .setFooter({ text: 'Athena Bulletproof Security System � V1.0.0' });
              await owner.send({ embeds: [dmEmbed] }).catch(() => null);
            }
          } catch (e) {}
        }
        return; // Stop processing further for scam messages
      }

      const urlsToScan = [];
      
      // 2. Regular Attachments
      if (message.attachments.size > 0) {
        message.attachments.forEach(att => urlsToScan.push(att.url));
      }
      
      // 2. Embeds (URL Previews like x.com)
      if (message.embeds.length > 0) {
        message.embeds.forEach(embed => {
          if (embed.image) urlsToScan.push(embed.image.url);
          if (embed.thumbnail) urlsToScan.push(embed.thumbnail.url);
        });
      }
      
      // 3. Forwarded Messages
      if (message.messageSnapshots && message.messageSnapshots.size > 0) {
        message.messageSnapshots.forEach(snap => {
          if (snap.message && snap.message.attachments) {
            snap.message.attachments.forEach(att => urlsToScan.push(att.url));
          }
        });
      }
      
      // 4. Raw Text Links (e.g. pasted media links)
      if (message.content) {
        const urlRegex = /(https?:\/\/[^\s]+)/g;
        const links = message.content.match(urlRegex);
        if (links) {
          links.forEach(link => {
            if (link.match(/\.(png|jpg|jpeg|webp|gif)(\?.*)?$/i) || link.includes('cdn.discordapp.com/attachments/') || link.includes('media.discordapp.net/attachments/')) {
              urlsToScan.push(link);
            }
          });
        }
      }
      
      if (urlsToScan.length > 0) {
        for (const url of urlsToScan) {
           scanImageForScam(url).then(async (isScam) => {
             if (isScam && !flaggedMessages.has(message.id)) {
               flaggedMessages.add(message.id);
               
               await message.delete().catch(() => null);
               
               // 1. Channel Warning
               const scamEmbed = new EmbedBuilder()
                 .setColor('#ff0000') // Pure red
                 .setDescription(`<a:emoji_35:1533024049926639699> <@${message.author.id}>, your image was flagged as a scam and removed.`);
               if (message.channel && message.channel.send) await message.channel.send({ embeds: [scamEmbed] }).catch(() => null); else return;
               
               // 2. Security Channel Log
               const logEmbed = new EmbedBuilder()
                 .setColor('#2b2d31') // Typical aesthetic dark theme accent, or fallback to default
                 .setTitle('LOG: MALICIOUS SCAM IMAGE DELETED')
                 .setDescription(`**User:** <@${message.author.id}> (${message.author.tag})\n**Action:** Posted a fraudulent image containing known scam keywords (Mr. Beast/Kasowin/Helawin/Crypto Casino).`)
                 .addFields([{ name: 'Channel', value: formatChannelLink(message.channel, message.guild) }])
                 .setFooter({ text: 'Athena Bulletproof Security System � V1.0.0' })
                 .setTimestamp();
               
               // Inherit server context accent color if possible by using the helper embed
               try {
                 const { default: db } = await import('../database.js');
                 const config = db.getGuildConfig(message.guild.id);
                 if (config && config.accentColor) {
                   logEmbed.setColor(config.accentColor);
                 }
               } catch(e) {}
               
               logToSecurityChannel(message.guild, logEmbed);
               
               // 3. DM Server Owner
               try {
                 const owner = await message.guild.members.fetch(message.guild.ownerId);
                 if (owner) {
                   const dmEmbed = new EmbedBuilder()
                     .setColor('#ff0000') // Pure red for owner warning
                     .setTitle('<a:emoji_35:1533024049926639699> Automated Scam Intervention')
                     .setDescription(`Hello **${owner.user.username}**,\nI have successfully intercepted and deleted a fraudulent scam image in your server **${message.guild.name}**.\n\n**Offender:** <@${message.author.id}>\n**Location:** <#${message.channel.id}>\n**Detected Keywords:** Mr. Beast / Kasowin / Helawin / Crypto Casino`)
                     .setFooter({ text: 'Athena Bulletproof Security System � V1.0.0' });
                   await owner.send({ embeds: [dmEmbed] }).catch(() => null);
                 }
               } catch (e) {
                 // Ignore if owner can't be DMed
               }
             }
           }).catch(() => null);
        }
      }
    }

    // ==========================================
    // AUTO-RATE LOGIC
    // ==========================================
    if (message.guild) {
      const configuredRateChannel = db.getRateChannel(message.guild.id);
      if (configuredRateChannel && message.channel.id === configuredRateChannel) {
        let mediaUrl = null;
        if (message.attachments.size > 0) {
          mediaUrl = message.attachments.first().url;
        } else {
          const urlMatch = message.content.match(/(https?:\/\/[^\s]+)/);
          if (urlMatch) mediaUrl = urlMatch[0];
        }

        if (mediaUrl) {
          const prefix = db.getGuildConfig(message.guild.id)?.prefix || '!';
          if (!message.content.startsWith(prefix) || !message.content.toLowerCase().includes('rate')) {
            // It's a media upload without the !rate command, automate it!
            return createRateMessage(message, mediaUrl);
          }
        }
      }
    }

    // ==========================================
    // DM CONTEXT - spam commands for permitted users / bot owner
    // Works with or without the ! prefix (e.g. "spam @user hi" or "!spam @user hi")
    // ==========================================
    if (!message.guild) {
      const isBotOwner = isBotOwnerSync(message.author.id);
      const isPermitted = db.isSpamPermitted(message.author.id);

      // Strip leading ! prefix if present
      let rawContent = message.content.trim();
      if (rawContent.startsWith('!')) rawContent = rawContent.slice(1).trimStart();

      const lower = rawContent.toLowerCase();
      const parts = rawContent.split(/ +/);
      const cmdName = parts[0].toLowerCase();
      const args = parts.slice(1);
      
      const cmd = commandMap.get(cmdName);

      // Spam command - permitted users and bot owner
      if (cmdName === 'spam' && (isBotOwner || isPermitted)) {
        if (cmd) await cmd.executePrefix(message, args).catch(() => null);
        return;
      }

      // Personal DM Ping Alert Unblock / Manager (available to all users directly in DMs)
      if (['pingalerts', 'pingblocks', 'mutedservers', 'unblockpings', 'unblockping', 'unblockdm', 'dmunblock', 'mypings'].includes(cmdName) && cmd?.executePrefix) {
        await cmd.executePrefix(message, args).catch(() => null);
        return;
      }

      // Private WhatsApp-Style Medical Companion & Direct AI in DMs (requires explicit ! prefix or `med`/`medical`/`august` so ModMail support DMs still relay cleanly)
      const explicitBang = message.content.trim().startsWith('!');
      const isDmMedicalAlias = ['medical', 'med', 'healthai', 'doctor', 'august', 'symptom', 'symptoms', 'labreport', 'rxcheck', 'medcheck', 'rx'].includes(cmdName);
      const isDmAskAlias = explicitBang && ['ask', 'ai', 'neural', 'gemini'].includes(cmdName);
      if ((isDmMedicalAlias || isDmAskAlias) && cmd?.executePrefix) {
        await cmd.executePrefix(message, args).catch(() => null);
        return;
      }

      // ----------------------------------------------------
      // BOT OWNER FULL DM ACCESS & AUTO-REMOTE CONTROL
      // ----------------------------------------------------
      if (isBotOwner && (
        activeEzalSessions.has(message.author.id) ||
        ['ezal', 'eval', 'ehelp', 'eexit', 'export', 'dbexport', 'mongo', 'mongodb'].includes(cmdName)
      )) {
          await handleEzal(message);
          return;
      }
      
      if (isBotOwner && cmd) {
          
          // 1. Check for Auto-Remote Control (if args[0] is a Guild ID)
          if (args[0] && /^\d{17,20}$/.test(args[0])) {
              const targetGuild = message.client.guilds.cache.get(args[0]);
              if (targetGuild) {
                  // We found a guild! Mock the message object to trick the command!
                  let targetMember = await targetGuild.members.fetch(message.author.id).catch(() => targetGuild.members.me);
                  
                  const mockMessage = new Proxy(message, {
                      get(target, prop) {
                          if (prop === 'guild') return targetGuild;
                          if (prop === 'guildId') return targetGuild.id;
                          if (prop === 'member') return targetMember;
                          return Reflect.get(target, prop);
                      }
                  });
                  
                  const newArgs = args.slice(1);
                  await message.reply(cv2.log('Remote Execution', `Executing \`${cmd.name}\` in **${targetGuild.name}**...`));
                  
                  try {
                      if (cmd.executePrefix) {
                          await cmd.executePrefix(mockMessage, newArgs);
                      }
                  } catch (e) {
                      await message.reply(cv2.danger('Remote Error', `\`${e.message}\``));
                  }
                  return;
              }
          }
          
          // 2. Standard Native Execution (e.g. record start <ID> or botvoice active all)
          try {
              if (cmd.executePrefix) {
                  await cmd.executePrefix(message, args);
              }
          } catch (e) {
              await message.reply(cv2.danger('DM Execution Error', `\`${e.message}\``));
          }
          return;
      }

      // ----------------------------------------------------
      // MODMAIL DM SUPPORT TICKET RELAY
      // ----------------------------------------------------
      try {
        // Find mutual guilds where modmail is enabled
        const activeGuilds = message.client.guilds.cache.filter(g => {
          const cfg = db.getGuildConfig(g.id);
          return cfg?.modmailEnabled && cfg?.modmailChannelId && g.members.cache.has(message.author.id);
        });

        if (activeGuilds.size > 0) {
          const targetGuild = activeGuilds.first();
          const cfg = db.getGuildConfig(targetGuild.id);
          const channel = targetGuild.channels.cache.get(cfg.modmailChannelId);

          if (channel) {
            const threadName = `mm-${message.author.id}`;
            let thread = channel.threads?.cache.find(t => t.name === threadName && !t.archived);

            if (!thread) {
              const activeThreads = await channel.threads?.fetchActive().catch(() => null);
              thread = activeThreads?.threads?.find(t => t.name === threadName);
            }

            if (!thread) {
              thread = await channel.threads.create({
                name: threadName,
                autoArchiveDuration: 1440,
                reason: `ModMail ticket opened by ${message.author.tag}`
              }).catch(() => null);

              if (thread) {
                const headerContainer = {
                  type: 17,
                  components: [
                    {
                      type: 10,
                      content:
                        `# New ModMail Ticket\n` +
                        `-#  **Applicant:** ${message.author} (\`${message.author.id}\`)\n` +
                        `-#  **Account Created:** <t:${Math.floor(message.author.createdTimestamp / 1000)}:R>\n` +
                        `-#  **Staff Instructions:** Use \`!reply <message>\` to respond back to the user.`
                    }
                  ]
                };
                await thread.send({ components: [headerContainer], flags: 32768 }).catch(() => null);
              }
            }

            if (thread) {
              const msgContainer = {
                type: 17,
                components: [
                  {
                    type: 10,
                    content:
                      `# Incoming User Message\n` +
                      `-#  **From:** ${message.author}\n\n` +
                      `> ${message.content || '*(Attachment / Media)*'}`
                  }
                ]
              };
              await thread.send({ components: [msgContainer], flags: 32768 }).catch(() => null);
              await message.react('<a:uptime:1552608831060844575>').catch(() => null);
            }
          }
        }
      } catch (err) {
        console.error('[ModMail] Relay error:', err);
      }

      return; // Ignore all other messages in DMs
    }

    const guildId = message.guild.id;
    const userId = message.author.id;
    const cacheKey = `${guildId}-${userId}`;

    // Set guild context so all embed calls in this command chain use the correct accent color
    setGuildContext(guildId);

    // Load server configurations
    const dbConfig = db.getGuildConfig(guildId);

    // ==========================================
    // MUSIC PLAYER INTERCEPT
    // ==========================================
    if (dbConfig.musicChannelId && message.channel.id === dbConfig.musicChannelId) {
      // It's in the music channel. Delete the user message immediately.
      message.delete().catch(() => null);
      
      // If they sent text, treat it as a song request
      if (message.content.trim().length > 0) {
        import('../utils/musicManager.js').then(async (musicManager) => {
          const res = await musicManager.enqueue(message.guild, message.member, message.content.trim());
          if (res.success) {
             const cfg = db.getGuildConfig(message.guild.id);
             const msgData = musicManager.buildAddedToQueueMsg(res.trackObj, cfg.accentColor);
             const m = await message.channel.send(msgData);
             setTimeout(() => m.delete().catch(()=>null), 10000);
          } else if (!res.success) {
             const m = await message.channel.send({ content: `${message.author}, ${res.message}` });
             setTimeout(() => m.delete().catch(()=>null), 5000);
          }
        }).catch(err => console.error('Failed to load musicManager:', err));
      }
      return; // Do not process as a normal command
    }

    // ==========================================
    // XP & LEVELING (TEXT)
    // ==========================================
    const xpSystem = db.getXpSystem(guildId);
    if (xpSystem && xpSystem.enabled && !message.content.startsWith(dbConfig.prefix || '!')) {
      const userXp = db.getUserXp(guildId, userId);
      const now = Date.now();
      
      // 60-second cooldown to prevent spamming XP
      if (now - userXp.lastMessageAt >= 10000) {
        const mult = getRoleMultiplier(guildId, message.member);
        const gained = Math.floor(getRandomXp() * mult);
        
        userXp.xp += gained;
        userXp.lastMessageAt = now;
        
        const newLevel = calculateLevel(userXp.xp);
        if (newLevel > userXp.level) {
          userXp.level = newLevel;
          processLevelUp(message.client, message.guild, message.member, newLevel, message.channel).catch(() => null);
        }
        
        db.setUserXp(guildId, userId, userXp);
      }
    }

    // ==========================================
    // 0.5. ROLEPLAY / REACTION SYSTEM (MENTION TRIGGER)
    // ==========================================
    const isBoundAiChannelEarly = Boolean(dbConfig.aiModeEnabled && db.isAiChannel?.(message.guild.id, message.channel.id));
    const { spaceRe: botMentionSpaceRegex, exactRe: botMentionExactRegex } = getBotMentionRegexes(message.client.user.id);
    if (!isBoundAiChannelEarly && botMentionSpaceRegex.test(message.content)) {
      const strippedAfterMention = message.content.replace(botMentionSpaceRegex, '').trim();
      const args = strippedAfterMention.split(/ +/);
      const actionRaw = args[0]?.toLowerCase();
      
      if (actionRaw && args.length <= 3 && !strippedAfterMention.endsWith('?')) {
        const { ACTION_MAP, buildRoleplayPayload } = await import('../utils/roleplayEngine.js');
        const actionObj = ACTION_MAP.get(actionRaw);
        
        if (actionObj) {
          const targetUser = message.mentions.users.find(u => u.id !== message.client.user.id) || null;
          const payload = await buildRoleplayPayload(message.guild, message.author, targetUser, actionObj.id);
          await message.reply(payload).catch(() => null);
          return;
        }
      }
    }

    // ==========================================
    // 0. OWNER MENTION REACTION (DM handled cleanly by Athena Notification above)
    // ==========================================
    if (message.mentions?.users?.size > 0) {
      const allOwnerIds = getBotOwnerIds();
      const mentionedOwnerIds = allOwnerIds.filter(oid => oid !== userId && message.mentions.has(oid));
      if (mentionedOwnerIds.length > 0) {
        await message.react('1522714425235210400').catch(() => null);
      }
    }

    if (message.guild && !message.member && !message.webhookId && message.author?.id) {
      message.member = message.guild.members.cache.get(message.author.id) || await message.guild.members.fetch(message.author.id).catch(() => null);
    }

    const needsInviteImmunityCheck = Boolean(dbConfig.antiInviteEnabled);
    const needsLinkImmunityCheck = Boolean(dbConfig.antiLinkEnabled);
    const needsSpamImmunityCheck = Boolean(dbConfig.antiSpamEnabled || dbConfig.antiFloodEnabled);
    const hasAntiInviteImmunity = needsInviteImmunityCheck ? db.isWhitelisted(message.guild, userId, 'antiinvite', { consume: false }) : false;
    const hasAntiLinkImmunity = needsLinkImmunityCheck ? db.isWhitelisted(message.guild, userId, 'antilink', { consume: false }) : false;
    const hasAntiSpamImmunity = needsSpamImmunityCheck ? db.isWhitelisted(message.guild, userId, 'antispam', { consume: false }) : false;

      // ==========================================
      // AUTOMATED MODERATION & SECURITY MATRIX
      // ==========================================
      const isBotOwner = isBotOwnerSync(message.author.id);
      const isExtraOwner = db.isExtraOwner(message.guild.id, message.author.id);
      const isServerOwner = message.author.id === message.guild.ownerId;
      // Native Discord permissions (ManageMessages / Administrator) NEVER bypass AutoMod unless explicitly whitelisted!
      const isAdmin = false;

      const checkBypass = (filterName, hasImmunity = false) => {
        if (message.author.id === message.client.user.id || isBotOwner || isExtraOwner || isServerOwner || isAdmin || hasImmunity) return true;
        
        // 1. Direct Whitelist Database Lookup (User or Roles — read-only so normal chat never burns trigger quotas)
        const mappedModule = FILTER_TO_MODULE_MAP[filterName] || filterName;
        if (db.isWhitelisted(message.guild, message.member || message.author, mappedModule, { consume: false })) return true;
        if (db.isWhitelisted(message.guild, message.member || message.author, filterName, { consume: false })) return true;
        if (db.isWhitelisted(message.guild, message.member || message.author, 'all', { consume: false })) return true;

        // 2. Automod Bypasses in guild config
        const bypasses = dbConfig.automodBypasses || {};
        const memberRoles = message.member?.roles?.cache;
        if (!memberRoles) return false;
        
        for (const [roleId, allowedFilters] of Object.entries(bypasses)) {
          if (memberRoles.has(roleId) && Array.isArray(allowedFilters) && (allowedFilters.includes('all') || allowedFilters.includes(filterName) || allowedFilters.includes(mappedModule))) {
            return true;
          }
        }
        return false;
      };

      const logAutoModMsgDelete = async (deletedByLabel, reasonText, extraLine = '') => {
        if (!isServerLogModuleEnabled(message.guild.id, 'msgDeletes')) return;
        const authorTier = getUserTierName(message.guild, message.member || message.author);
        const safeSnippet = (message.content || 'No text content.').slice(0, 1200);
        const innerComps = [
          { type: 10, content: `# ${getRandomHeadingGlyph()} Message Deleted | <a:exclamation_outline1:1565666739356827759>` },
          { type: 14, divider: true },
          { type: 10, content: `-# **Author:** ${formatUserLink(message.author, message.guild)} (\`${message.author.id}\`) [${authorTier}]` },
          { type: 10, content: `-# **Deleted By:** ${deletedByLabel}` },
          ...(extraLine ? [{ type: 10, content: extraLine }] : []),
          { type: 10, content: `-# **Reason:** ${reasonText}` },
          { type: 10, content: `-# **Channel:** ${formatChannelLink(message.channel, message.guild)}` },
          { type: 14, divider: true },
          { type: 10, content: `-# **Message Content:**\n${safeSnippet.split('\n').map(l => `-# ${l}`).join('\n')}` },
          { type: 14, divider: true },
          { type: 10, content: `-# **Athena Diagnostic Logs**` }
        ];
        const delPayload = { components: [{ type: 17, components: innerComps }], flags: 32768 };
        await attachDeletedMediaToPayload(message, delPayload, message.guild);
        await logServerEvent(message.guild, 'msgDeletes', delPayload).catch(() => null);
      };

      const applyWarning = async (logReason, actionStr, headingStr, extraData = null) => {
        return applyAutoModWarning({
          message,
          db,
          dbConfig,
          logReason,
          actionStr,
          headingStr,
          extraData,
          executeQuarantine,
          logToSecurityChannel
        });
      };

      // 0. MASS MENTION SPAM (respects maxWarnings — no 1st-strike timeout)
      if (dbConfig.antiSpamMentionEnabled === true && !checkBypass('Mass Mentions')) {
        const mentionVerdict = evaluateMassMentionViolation({
          message,
          mentionCache: massMentionCache
        });
        if (mentionVerdict.triggered) {
          markIgnoredDelete(message.client, message.id);
          await message.delete().catch(() => null);
          const mentionDetail = mentionVerdict.mode === 'single_message'
            ? `User mass-pinged ${mentionVerdict.count} members in a single message.`
            : `User spam-pinged ${mentionVerdict.targetUser?.tag || 'a member'} ${mentionVerdict.count} times rapidly.`;
          await logAutoModMsgDelete('Athena Prime (Mass Mention Filter)', mentionDetail);
          await applyWarning(mentionDetail, 'Mass Mentions', 'Warned Mass Mentions');
          return;
        }
      }

      // ==========================================
      // AI TOXICITY, SENTIMENT & DOXXING AUTOMOD (OPT-IN & WARNING-GATED)
      // ==========================================
      const scanContent = normalizeAutoModScanText(message.content);
      const isToxicityEnabled = Boolean(dbConfig.aiToxicityEnabled === true);
      if (isToxicityEnabled && !checkBypass('AI Toxicity') && !(await isAuthorized(message.member || message.author, message.guild))) {
        const toxScan = scanToxicityAndSentiment(scanContent);
        if (toxScan.isThreat) {
          markIgnoredDelete(message.client, message.id);
          await message.delete().catch(() => null);
          await logAutoModMsgDelete('Athena Prime (AI Toxicity Shield)', `${toxScan.category}: ${toxScan.reason}`);
          await applyWarning(
            `AI Toxicity Filter (${toxScan.category}): ${toxScan.reason}`,
            toxScan.category,
            'Warned AI Toxicity',
            toxScan.detectedPattern || null
          );
          return;
        }
      }

      // ==========================================
      // AUTOMATED ANTI-PHISHING & ANTI-SCAM SHIELD (WARNING-GATED)
      // ==========================================
      const phishScan = scanForPhishing(scanContent);
      if (phishScan.isPhishing && !checkBypass('Anti Phishing')) {
        markIgnoredDelete(message.client, message.id);
        await message.delete().catch(() => null);
        await logAutoModMsgDelete('Athena Prime (Anti-Phishing Shield)', `${phishScan.reason}: ${phishScan.matchedDomain}`);
        await applyWarning(
          `Anti-Phishing Shield (${phishScan.reason}): ${phishScan.matchedDomain}`,
          'Phishing / Scam Link Blocked',
          'Warned Phishing / Scam Shield',
          phishScan.matchedDomain ? [phishScan.matchedDomain] : null
        );
        return;
      }

      // 1. ANTI-INVITE
      const isGlobalInviteAllowed = dbConfig.allowInvitesGlobally === true;
      const isInviteAllowedChannel = dbConfig.inviteAllowedChannel === message.channel.id;
      
      if (!isGlobalInviteAllowed && !isInviteAllowedChannel && dbConfig.antiInviteEnabled !== false && !checkBypass('Anti Invite', hasAntiInviteImmunity)) {
        const rawLower = scanContent.toLowerCase();
        if (rawLower.includes('discord.gg') || rawLower.includes('discord.com/invite') || rawLower.includes('discordapp.com/invite') || rawLower.includes('discord.io') || rawLower.includes('discord.me') || rawLower.includes('discord.li')) {
          const inviteRegex = /(?:https?:\/\/)?(?:www\.)?(?:discord\.(?:gg|io|me|li)|discord(?:app)?\.com\/invite)\/[a-zA-Z0-9-]+/gi;
          const fallbackRegex = /(discord\.(gg|io|me|li)\/|discord(app)?\.com\/invite\/)/gi;
          if (inviteRegex.test(scanContent) || fallbackRegex.test(scanContent)) {
            const rawMatches = scanContent.match(inviteRegex) || [];
            const detectedInvites = rawMatches.length > 0 ? rawMatches : ['Discord Invite Link'];
            
            let highlightedContent = message.content;
            for (const inv of detectedInvites) {
              const escaped = inv.replace(/[.*+?^$!()|[\]\\]/g, '\\$&');
              highlightedContent = highlightedContent.replace(new RegExp(`(${escaped})`, 'gi'), '**||$1||**');
            }
            if (highlightedContent.length > 1000) {
              highlightedContent = highlightedContent.substring(0, 997) + '...';
            }

            const authorTier = getUserTierName(message.guild, message.member || message.author);
            const inviteList = detectedInvites.map(m => `\`||${m}||\``).join(', ');

            // Suppress redundant generic messageDelete event log
            markIgnoredDelete(message.client, message.id);

            await message.delete().catch(() => null);

          // 1. Detailed Security Channel Log
          const securityLog = {
            type: 17,
            components: [
              { type: 10, content: `# ${getRandomHeadingGlyph()} Discord Invite Link Blocked | <a:03_tick_circle:1565665642084827206>` },
              { type: 14, divider: true },
              {
                type: 10,
                content:
                  `-# **Offending Member:** ${formatUserLink(message.author, message.guild)} (\`${message.author.id}\` | \`${message.author.tag}\`)\n` +
                  `-# **Author Clearance Tier:** \`[${authorTier}]\`\n` +
                  `-# **Channel:** ${formatChannelLink(message.channel, message.guild)}\n` +
                  `-# **Detected Invite URL(s):** ${inviteList}\n` +
                  `-# **Action Taken:** \`Invite Deleted & Auto-Mod Strike Recorded\``
              },
              { type: 14, divider: true },
              {
                type: 10,
                content: `### Highlighted Content:\n> ${highlightedContent}`
              },
              { type: 14, divider: true },
              { type: 10, content: `-# **Athena Prime Auto-Mod Sentinel Active**` }
            ]
          };
          await logToSecurityChannel(message.guild, { components: [securityLog], flags: 32768 });

          // 2. Detailed Message Delete Log
          let delInnerComps = [
            { type: 10, content: `# ${getRandomHeadingGlyph()} Message Deleted | <a:exclamation_outline1:1565666739356827759>` },
            { type: 14, divider: true },
            { type: 10, content: `-# **Author:** [${cleanDisplayName(message.author.displayName || message.author.username)}](https://discord.com/users/${message.author.id}) (\`${message.author.id}\`) [${authorTier}]` },
            { type: 10, content: `-# **Deleted By:** Athena Prime (Anti-Invite Auto-Mod)` },
            { type: 10, content: `-# **Reason:** Unauthorized Discord invite promotion: ${inviteList}` },
            { type: 10, content: `-# **Channel:** ${formatChannelLink(message.channel, message.guild)}` },
            { type: 14, divider: true },
            { type: 10, content: `-# **Message Content (Highlighted):**` }
          ];
          for (const line of highlightedContent.split('\n')) {
            delInnerComps.push({ type: 10, content: `-# ${line}` });
          }
          delInnerComps.push({ type: 14, divider: true });
          delInnerComps.push({ type: 10, content: `-# **Athena Diagnostic Logs**` });

          const inviteDelPayload = {
            components: [{ type: 17, components: delInnerComps }],
            flags: 32768
          };
          if (isServerLogModuleEnabled(message.guild.id, 'msgDeletes')) {
            await attachDeletedMediaToPayload(message, inviteDelPayload, message.guild);
            await logServerEvent(message.guild, 'msgDeletes', inviteDelPayload);
          }

          await applyWarning(`Deleted invite promotion from member. Detected: ${inviteList}`, `Posted Discord Invite`, 'Warned Sending Invites');
          return;
        }
      }
    }

      // 1.5 ANTI-LINK (URL FILTER)
      const isLinkAllowedChannel = (dbConfig.linkAllowedChannel === message.channel.id) ||
                                   (dbConfig.urlAllowedChannel === message.channel.id) ||
                                   (dbConfig.antiLinkAllowedChannel === message.channel.id) ||
                                   (Array.isArray(dbConfig.allowedLinkChannels) && dbConfig.allowedLinkChannels.includes(message.channel.id));

      if (dbConfig.allowAllLinks !== true && !isLinkAllowedChannel && dbConfig.antiLinkEnabled !== false && !checkBypass('URL Filter', hasAntiLinkImmunity)) {
        if (/https?:\/\//i.test(scanContent)) {
          const linkRegex = /https?:\/\/[^\s]+/gi;
          const matches = scanContent.match(linkRegex);
          if (matches && matches.length > 0) {
            const allowedDomains = Array.isArray(dbConfig.allowedLinks)
              ? dbConfig.allowedLinks
                  .map(d => String(d).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0])
                  .filter(Boolean)
              : [];

            const isDomainWhitelisted = (rawUrl) => {
              if (allowedDomains.length === 0) return false;
              try {
                const host = new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, '');
                return allowedDomains.some(d => host === d || host.endsWith('.' + d));
              } catch {
                return false;
              }
            };

            const detectedUrls = [...new Set(matches)].filter(u => !isDomainWhitelisted(u));
            if (detectedUrls.length > 0) {
            const urlList = detectedUrls.map(u => `\`||${u}||\``).join(', ');

            let highlightedContent = message.content;
            for (const u of detectedUrls) {
              const escaped = u.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
              highlightedContent = highlightedContent.replace(new RegExp(`(${escaped})`, 'gi'), '**||$1||**');
            }
            if (highlightedContent.length > 1000) {
              highlightedContent = highlightedContent.substring(0, 997) + '...';
            }

            const authorTier = getUserTierName(message.guild, message.member || message.author);

            // Suppress redundant generic messageDelete event log
            markIgnoredDelete(message.client, message.id);

            await message.delete().catch(() => null);

          // 1. Detailed Security Channel Log
          const securityLog = {
            type: 17,
            components: [
              { type: 10, content: `# ${getRandomHeadingGlyph()} URL Link Filter Blocked | <a:03_tick_circle:1565665642084827206>` },
              { type: 14, divider: true },
              {
                type: 10,
                content:
                  `-# **Offending Member:** ${formatUserLink(message.author, message.guild)} (\`${message.author.id}\` | \`${message.author.tag}\`)\n` +
                  `-# **Author Clearance Tier:** \`[${authorTier}]\`\n` +
                  `-# **Channel:** ${formatChannelLink(message.channel, message.guild)}\n` +
                  `-# **Filtered URL(s):** ${urlList}\n` +
                  `-# **Action Taken:** \`Link Deleted & Auto-Mod Strike Recorded\``
              },
              { type: 14, divider: true },
              {
                type: 10,
                content: `### Highlighted Content:\n> ${highlightedContent}`
              },
              { type: 14, divider: true },
              { type: 10, content: `-# **Athena Prime Auto-Mod Sentinel Active**` }
            ]
          };
          await logToSecurityChannel(message.guild, { components: [securityLog], flags: 32768 });

          // 2. Detailed Message Delete Log (msgDeletes)
          let delInnerComps = [
            { type: 10, content: `# ${getRandomHeadingGlyph()} Message Deleted | <a:exclamation_outline1:1565666739356827759>` },
            { type: 14, divider: true },
            { type: 10, content: `-# **Author:** ${formatUserLink(message.author, message.guild)} (\`${message.author.id}\`) [${authorTier}]` },
            { type: 10, content: `-# **Deleted By:** Athena Prime (Anti-Link Auto-Mod)` },
            { type: 10, content: `-# **Filtered URL(s):** ${urlList}` },
            { type: 10, content: `-# **Reason:** Unauthorized link/URL detected: ${urlList}` },
            { type: 10, content: `-# **Channel:** ${formatChannelLink(message.channel, message.guild)}` },
            { type: 14, divider: true },
            { type: 10, content: `-# **Message Content (Highlighted):**` }
          ];
          for (const line of highlightedContent.split('\n')) {
            delInnerComps.push({ type: 10, content: `-# ${line}` });
          }
          delInnerComps.push({ type: 14, divider: true });
          delInnerComps.push({ type: 10, content: `-# **Athena Diagnostic Logs**` });

          const inviteDelPayload = {
            components: [{ type: 17, components: delInnerComps }],
            flags: 32768
          };
          if (isServerLogModuleEnabled(message.guild.id, 'msgDeletes')) {
            await attachDeletedMediaToPayload(message, inviteDelPayload, message.guild);
            await logServerEvent(message.guild, 'msgDeletes', inviteDelPayload);
          }

          await applyWarning(`Deleted message containing URL(s): ${urlList}`, `Posted Links: ${urlList}`, 'Warned URL Filter', detectedUrls);
          return;
            }
        }
      }
    }

      // 1.6 HIDDEN URL FILTER
      if (dbConfig.hiddenUrlEnabled !== false && !isLinkAllowedChannel && !checkBypass('Hidden URL Filter')) {
        const mdLinkRegex = /\[([^\]]+)\]\((https?:\/\/[^\)]+)\)/gi;
        let match;
        while ((match = mdLinkRegex.exec(scanContent)) !== null) {
          const textPart = match[1].toLowerCase();
          const urlPart = match[2].toLowerCase();
          if (/(https?:\/\/|[a-z0-9]+\.(com|net|org|gg|io|info))/.test(textPart)) {
            const textDomainMatch = textPart.match(/([a-z0-9-]+\.[a-z]+)/);
            if (textDomainMatch && !urlPart.includes(textDomainMatch[1])) {
               const deceptiveUrl = match[2];
               markIgnoredDelete(message.client, message.id);
               await message.delete().catch(() => null);

               const authorTier = getUserTierName(message.guild, message.member || message.author);
               const hiddenUrlDelPayload = {
                 components: [{
                   type: 17,
                   components: [
                     { type: 10, content: `# ${getRandomHeadingGlyph()} Message Deleted | <a:exclamation_outline1:1565666739356827759>` },
                     { type: 14, divider: true },
                     { type: 10, content: `-# **Author:** ${formatUserLink(message.author, message.guild)} (\`${message.author.id}\`) [${authorTier}]` },
                     { type: 10, content: `-# **Deleted By:** Athena Prime (Hidden URL Filter)` },
                     { type: 10, content: `-# **Deceptive URL:** \`||${deceptiveUrl}||\`` },
                     { type: 10, content: `-# **Channel:** ${formatChannelLink(message.channel, message.guild)}` },
                     { type: 14, divider: true },
                     { type: 10, content: `-# **Athena Diagnostic Logs**` }
                   ]
                 }],
                 flags: 32768
               };
               if (isServerLogModuleEnabled(message.guild.id, 'msgDeletes')) {
                 await attachDeletedMediaToPayload(message, hiddenUrlDelPayload, message.guild);
                 await logServerEvent(message.guild, 'msgDeletes', hiddenUrlDelPayload);
               }

               await applyWarning(`Deceptive/Hidden hyperlink markdown detected: \`||${deceptiveUrl}||\``, `Posted Hidden URL: \`||${deceptiveUrl}||\``, 'Warned Hidden URL', [deceptiveUrl]);
               return;
            }
          }
        }
      }

      // 1.7 FILE CHECK
      if (dbConfig.fileCheckEnabled !== false && !checkBypass('File Check')) {
         if (message.attachments.size > 0) {
            const forbiddenExts = ['.exe', '.bat', '.cmd', '.scr', '.vbs', '.js', '.zip', '.rar', '.tar', '.gz'];
            for (const [, attachment] of message.attachments) {
               const fname = String(attachment?.name || attachment?.filename || '').toLowerCase();
               const dotIdx = fname.lastIndexOf('.');
               const ext = dotIdx !== -1 ? fname.slice(dotIdx) : '';
               if (ext && forbiddenExts.includes(ext)) {
                  markIgnoredDelete(message.client, message.id);
                  await message.delete().catch(() => null);
                  await logAutoModMsgDelete('Athena Prime (File Check Auto-Mod)', `Forbidden file extension: \`${attachment.name || fname}\``);
                  await applyWarning(`Uploaded a forbidden file extension: ${attachment.name || fname}`, `Uploaded Blocked File`, 'Warned File Uploading');
                  return;
               }
            }
         }
      }

      // 2. WORD BLACKLIST FILTER (with compiled per-guild RegExp cache)
      if (!checkBypass('Swear Words')) {
        if (dbConfig.wordFilterEnabled !== false && dbConfig.blacklistWords && dbConfig.blacklistWords.length > 0) {
          if (!message.client._compiledWordFilters) message.client._compiledWordFilters = new Map();
          let cachedWf = message.client._compiledWordFilters.get(message.guild.id);
          if (!cachedWf || cachedWf.ref !== dbConfig.blacklistWords || cachedWf.len !== dbConfig.blacklistWords.length) {
            const entries = [];
            for (const word of dbConfig.blacklistWords) {
              if (!word || typeof word !== 'string') continue;
              const trimmedWord = word.trim();
              if (!trimmedWord) continue;
              const escaped = trimmedWord.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&');
              try {
                const startsAlnum = /^[a-z0-9]/i.test(trimmedWord);
                const endsAlnum = /[a-z0-9]$/i.test(trimmedWord);
                const leftBound = startsAlnum ? '(?:^|[^a-z0-9])' : '';
                const rightBound = endsAlnum ? '(?:$|[^a-z0-9])' : '';
                entries.push({
                  word: trimmedWord,
                  lower: trimmedWord.toLowerCase(),
                  matchRe: new RegExp(`${leftBound}${escaped}${rightBound}`, 'i'),
                  hlRe: new RegExp(`(${escaped})`, 'gi')
                });
              } catch {}
            }
            cachedWf = { ref: dbConfig.blacklistWords, len: dbConfig.blacklistWords.length, entries };
            message.client._compiledWordFilters.set(message.guild.id, cachedWf);
          }

          const msgLower = scanContent.toLowerCase();
          const matchedEntries = cachedWf.entries.filter(e => msgLower.includes(e.lower) && e.matchRe.test(msgLower));
          const matchedWords = matchedEntries.map(e => e.word);
          if (matchedEntries.length > 0) {
            let highlightedContent = message.content;
            for (const entry of matchedEntries) {
              highlightedContent = highlightedContent.replace(entry.hlRe, '**||$1||**');
            }
            if (highlightedContent.length > 1000) {
              highlightedContent = highlightedContent.substring(0, 997) + '...';
            }

            const authorTier = getUserTierName(message.guild, message.member || message.author);
            const wordList = matchedWords.map(w => `\`||${w}||\``).join(', ');

            // Suppress redundant generic messageDelete event log
            markIgnoredDelete(message.client, message.id);

            await message.delete().catch(() => null);

            // 1. Comprehensive Security Channel Log
            const securityLog = {
              type: 17,
              components: [
                { type: 10, content: `# ${getRandomHeadingGlyph()} Blacklisted Word Neutralized | <a:03_tick_circle:1565665642084827206>` },
                { type: 14, divider: true },
                {
                  type: 10,
                  content:
                    `-# **Offending Member:** ${formatUserLink(message.author, message.guild)} (\`${message.author.id}\` | \`${message.author.tag}\`)\n` +
                    `-# **Author Clearance Tier:** \`[${authorTier}]\`\n` +
                    `-# **Channel:** ${formatChannelLink(message.channel, message.guild)}\n` +
                    `-# **Violating Phrase(s):** ${wordList}\n` +
                    `-# **Action Taken:** \`Message Deleted & Auto-Mod Strike Recorded\``
                },
                { type: 14, divider: true },
                {
                  type: 10,
                  content: `### Highlighted Content:\n> ${highlightedContent}`
                },
                { type: 14, divider: true },
                { type: 10, content: `-# **Athena Prime Auto-Mod Sentinel Active**` }
              ]
            };
            await logToSecurityChannel(message.guild, { components: [securityLog], flags: 32768 });

            // 2. Comprehensive Message Delete Log
            let delInnerComps = [
              { type: 10, content: `# ${getRandomHeadingGlyph()} Message Deleted | <a:exclamation_outline1:1565666739356827759>` },
              { type: 14, divider: true },
              { type: 10, content: `-# **Author:** [${cleanDisplayName(message.author.displayName || message.author.username)}](https://discord.com/users/${message.author.id}) (\`${message.author.id}\`) [${authorTier}]` },
              { type: 10, content: `-# **Deleted By:** Athena Prime (Blacklisted Word Auto-Mod)` },
              { type: 10, content: `-# **Reason:** Blacklisted phrase matched: ${wordList}` },
              { type: 10, content: `-# **Channel:** ${formatChannelLink(message.channel, message.guild)}` },
              { type: 14, divider: true },
              { type: 10, content: `-# **Message Content (Highlighted):**` }
            ];
            for (const line of highlightedContent.split('\n')) {
              delInnerComps.push({ type: 10, content: `-# ${line}` });
            }
            delInnerComps.push({ type: 14, divider: true });
            delInnerComps.push({ type: 10, content: `-# **Athena Diagnostic Logs**` });

            const wordDelPayload = {
              components: [{ type: 17, components: delInnerComps }],
              flags: 32768
            };
            if (isServerLogModuleEnabled(message.guild.id, 'msgDeletes')) {
              await attachDeletedMediaToPayload(message, wordDelPayload, message.guild);
              await logServerEvent(message.guild, 'msgDeletes', wordDelPayload);
            }

            await applyWarning(`Matched blacklisted phrase(s): ${wordList}`, `Used Swear Words`, 'Warned Using Swear Words');
            return;
          }
        }
      }
      
      // 2.5 BIG FONTS
      if (dbConfig.bigFontsEnabled !== false && !checkBypass('Big Fonts')) {
         const strippedForCaps = scanContent
           .replace(/<a?:[a-zA-Z0-9_]+:\d{15,22}>/g, ' ')
           .replace(/<[@#][!&]?\d{15,22}>/g, ' ')
           .replace(/https?:\/\/\S+/gi, ' ');
         const letters = strippedForCaps.replace(/[^a-zA-Z]/g, '');
         if (letters.length > 10) {
            const upperCount = letters.replace(/[^A-Z]/g, '').length;
            if (upperCount / letters.length > 0.8) {
               markIgnoredDelete(message.client, message.id);
               await message.delete().catch(() => null);
               await logAutoModMsgDelete('Athena Prime (Big Fonts Auto-Mod)', 'Excessive uppercase usage (Big Fonts)');
               await applyWarning(`Excessive uppercase usage (Big Fonts)`, `Used Big Fonts`, 'Warned Big Fonts');
               return;
            }
         }
      }

      // 2.7 SELFBOT DETECTION
      if (dbConfig.selfbotDetectionEnabled !== false && !checkBypass('Selfbot Detection')) {
         if (!message.author.bot && message.embeds.length > 0) {
            // Check if any embed is a "rich" embed (which standard users cannot send natively)
            if (message.embeds.some(e => e.type === 'rich')) {
               markIgnoredDelete(message.client, message.id);
               await message.delete().catch(() => null);
               await logAutoModMsgDelete('Athena Prime (Selfbot Detection)', 'Illegal automated rich embed generated by non-bot account');
               return await applyWarning('Illegal Automated Rich Embed Generation (Selfbot Detection)', 'Selfbot Rich Embed Blocked', 'Selfbot Detection');
            }
         }
      }

      // 3. ANTI-SPAM & ANTI FLOOD
      const isAntiFloodActive = (dbConfig.antiFloodEnabled === true) || (dbConfig.antiSpamEnabled === true) || (dbConfig.antiFloodEnabled !== false && dbConfig.antiSpamEnabled !== false);
      if (isAntiFloodActive && !checkBypass('Spam Filter', hasAntiSpamImmunity) && !checkBypass('Anti Flood', hasAntiSpamImmunity)) {
        const now = Date.now();
        const floodVerdict = evaluateAntiFlood({
          cache: spamCache,
          cacheKey,
          content: scanContent,
          now,
          fastMax: Math.max(4, Number(config?.antiSpam?.maxMessages) || 5),
          fastWindowMs: Math.max(4500, Number(config?.antiSpam?.intervalMs) || 4500)
        });

        if (floodVerdict.triggered) {
          const lastCooldown = spamCooldown.get(cacheKey) || 0;
          if (now - lastCooldown > 5000) {
            spamCooldown.set(cacheKey, now);
            spamCache.delete(cacheKey);
            let deletedCount = 1;
            try {
              const fetched = await message.channel.messages.fetch({ limit: 35 });
              const userSpam = fetched.filter(m => m.author?.id === userId && !m.pinned && (now - m.createdTimestamp < 30_000));
              for (const spamMsg of userSpam.values()) {
                markIgnoredDelete(message.client, spamMsg.id);
              }
              if (userSpam.size > 0) {
                deletedCount = userSpam.size;
                await message.channel.bulkDelete(userSpam, true).catch(async () => {
                  await message.delete().catch(() => null);
                });
              }
            } catch {
              markIgnoredDelete(message.client, message.id);
              await message.delete().catch(() => null);
            }
            await logAutoModMsgDelete(
              'Athena Prime (Anti-Flood Auto-Mod)',
              floodVerdict.detail || 'User triggered anti-flood rate limits.',
              `-# **Messages Purged:** \`${deletedCount}\``
            );
            await applyWarning(floodVerdict.detail || 'User triggered anti-flood rate limits.', 'Spammed Messages', 'Warned Spamming');
          } else {
            // Continue deleting incoming flood lines during the short warn-debounce window so chat stays clean
            markIgnoredDelete(message.client, message.id);
            await message.delete().catch(() => null);
          }
          return;
        }
      }

      // ==========================================
      // 3.5. AUTO-RESPONDER TRIGGERS
    // ==========================================
    // Do not trigger on prefix commands or bot mentions (avoids overlapping logic)
    const prefix = dbConfig.prefix || '!';
    const botMention1 = `<@${message.client.user?.id}>`;
    const botMention2 = `<@!${message.client.user?.id}>`;
    const isBotCommand = message.content.startsWith(prefix) || 
                         message.content.startsWith(botMention1) || 
                         message.content.startsWith(botMention2);

    if (!isBotCommand) {
      const serverTriggers = db.getTriggers(guildId);
      const rawGlobalTriggers = db.getGlobalTriggers();
      // Filter out global triggers that have been disabled specifically for this server
      const globalTriggers = rawGlobalTriggers.filter(gt => !db.isGlobalTriggerDisabled(guildId, gt.match));
      // Server-specific triggers take precedence over global triggers
      const allTriggers = [...serverTriggers, ...globalTriggers];
      
      for (const t of allTriggers) {
        if (!t.match) continue;
        
        if (matchesTrigger(message.content, t.match)) {
          // 1. Audience Filter
          if (t.audience && t.audience !== 'all') {
            const joinedAt = message.member?.joinedTimestamp || 0;
            const isNewbie = joinedAt > 0 && (Date.now() - joinedAt) < (3 * 24 * 60 * 60 * 1000);
            const isBooster = Boolean(message.member?.premiumSinceTimestamp);
            const isStaff = message.member?.permissions?.has(PermissionFlagsBits.ManageMessages) ||
                            message.member?.permissions?.has(PermissionFlagsBits.Administrator) ||
                            isBotOwnerSync(message.author.id) ||
                            message.guild.ownerId === message.author.id;

            if (t.audience === 'newbie' && !isNewbie) continue;
            if (t.audience === 'regular' && isNewbie) continue;
            if (t.audience === 'booster' && !isBooster) continue;
            if (t.audience === 'staff' && !isStaff) continue;
          }

          // 2. Time / Clock Filter
          if (t.timeVariant && t.timeVariant !== 'always') {
            const now = new Date();
            const hour = now.getHours();
            const day = now.getDay();
            const isWeekend = (day === 0 || day === 6);

            if (t.timeVariant === 'weekend' && !isWeekend) continue;
            if (t.timeVariant === 'morning' && (hour < 5 || hour >= 12)) continue;
            if (t.timeVariant === 'day' && (hour < 12 || hour >= 18)) continue;
            if (t.timeVariant === 'night' && (hour >= 5 && hour < 18)) continue;
          }

          // 3. Dual-Action Emoji Reaction (Auto-Reaction Synergy) - Manually Settable
          if (t.reaction && t.reaction.trim()) {
            message.react(t.reaction.trim()).catch(() => null);
          }

          // 4. Staff Alert & Channel Mirroring (Emergency / Escalation Triggers) - Manually Settable
          if (t.mirrorChannel) {
            const mirrorTarget = message.guild.channels.cache.get(t.mirrorChannel) ||
              await message.guild.channels.fetch(t.mirrorChannel).catch(() => null);
            if (mirrorTarget && mirrorTarget.isTextBased()) {
              mirrorTarget.send({
                components: [{
                  type: 17,
                  accent_color: 0xED4245,
                  components: [
                    { type: 10, content: `# ${getRandomHeadingGlyph()} **Trigger Escalation Alert | <a:03_tick_circle:1565665642084827206>**` },
                    { type: 14, divider: true },
                    {
                      type: 10,
                      content:
                        `-#  **Trigger Keyword:** \`${t.match}\`\n` +
                        `-#  **Author:** ${formatUserLink(message.author, message.guild)} (\`${message.author.tag || message.author.id}\`)\n` +
                        `-# **Channel:** ${formatChannelLink(message.channel, message.guild)}\n` +
                        `-#  **Message Content:** ${message.content.slice(0, 500)}\n` +
                        `-#  **Jump Link:** [Click to Jump](${message.url})`
                    },
                    { type: 14, divider: true },
                    { type: 10, content: '-# Athena Prime Escalation Matrix • Trigger Mirror Alert' }
                  ]
                }],
                flags: MessageFlags.IsComponentsV2
              }).catch(() => null);
            }
          }

          // 5. Gamified Easter Egg & Bounty Triggers
          let bountyNotice = null;
          if (t.rewardXp && typeof t.rewardXp === 'number' && t.rewardXp > 0) {
            const claimRes = db.claimEasterEggTrigger(guildId, t.match, message.author.id);
            if (claimRes.success) {
              const userXp = db.getUserXp(guildId, message.author.id);
              userXp.xp += claimRes.rewardXp;
              const newLevel = calculateLevel(userXp.xp);
              if (newLevel > userXp.level) {
                userXp.level = newLevel;
                processLevelUp(message.client, message.guild, message.member, newLevel, message.channel).catch(() => null);
              }
              db.setUserXp(guildId, message.author.id, userXp);
              bountyNotice = `-# 🎉 **[Easter Egg Found!]** <@${message.author.id}> discovered a secret keyword and claimed **+${claimRes.rewardXp} XP**! (${claimRes.claimsCount}/${claimRes.maxClaims || '∞'} claimed)`;
            }
          }

          // 6. Ghost countdown notice
          let ghostNotice = null;
          if (t.ghost && typeof t.ghost === 'number' && t.ghost > 0) {
            ghostNotice = `-# ⏳ **[Self-Destruct]** This message and trigger will auto-delete in **${t.ghost}s**.`;
          }

          // 7. Dispatch Response
          const userOrMember = message.member || message.author;
          let sentMessage = null;

          if (t.type === 'trigger') {
            const { resolvePlaceholders } = await import('../commands/welcome.js');
            const body = t.content || t.response || '';
            const resolvedText = resolvePlaceholders(body, userOrMember, message.guild);

            if (t.heading || t.gif || t.footer || ghostNotice || bountyNotice) {
              const triggerContainer = buildAutoReplyPreview(message.guild, t, userOrMember, {
                ghostNotice,
                bountyNotice
              });
              sentMessage = await message.reply({ components: [triggerContainer], flags: MessageFlags.IsComponentsV2 }).catch(() => {
                return message.channel.send({ components: [triggerContainer], flags: MessageFlags.IsComponentsV2 }).catch(() => null);
              });
            } else if (resolvedText) {
              sentMessage = await message.reply({ content: resolvedText }).catch(() => {
                return message.channel.send({ content: resolvedText }).catch(() => null);
              });
            }
          } else {
            // Standard Auto-Reply (CV2 accent borderless container)
            const autoReplyContainer = buildAutoReplyPreview(message.guild, t, userOrMember, {
              ghostNotice,
              bountyNotice
            });

            sentMessage = await message.reply({ components: [autoReplyContainer], flags: MessageFlags.IsComponentsV2 }).catch(() => {
              return message.channel.send({ components: [autoReplyContainer], flags: MessageFlags.IsComponentsV2 }).catch(() => null);
            });
          }

          // 8. Ghost auto-purge execution
          if (t.ghost && typeof t.ghost === 'number' && t.ghost > 0) {
            const ghostTimer = setTimeout(async () => {
              try {
                if (sentMessage) await sentMessage.delete().catch(() => null);
                await message.delete().catch(() => null);
              } catch {}
            }, t.ghost * 1000);
            ghostTimer.unref?.();
          }

          break; // Reply only once per message
        }
      }
    }

    // ==========================================
    // 3.95 BOUND AI CONVERSATIONAL CHANNEL (Natural Chat, Live Actions & !enuke 2829 Gate)
    // ==========================================
    const isBoundAiChannel = Boolean(dbConfig.aiModeEnabled && db.isAiChannel?.(message.guild.id, message.channel.id));
    if (isBoundAiChannel && !message.author.bot && !message.webhookId) {
      const rawMsgTrimmed = message.content.trim();

      if (hasPendingEnukeChallenge(message.channel.id, message.author.id)) {
        const handled = await handlePendingEnukeReply(message);
        if (handled) return;
      }

      if (isEnukeInvocation(rawMsgTrimmed)) {
        const tokens = rawMsgTrimmed.split(/\s+/).slice(1);
        const targetGuildArg = tokens.find(t => /^\d{17,20}$/.test(t));
        await initiateEnukeChallenge({
          message,
          args: { targetGuildId: targetGuildArg || message.guild.id }
        });
        return;
      }

      const hasExplicitServerPrefix = rawMsgTrimmed.startsWith(prefix);
      const botOwnerEzalActive = isBotOwnerSync(message.author.id) && activeEzalSessions.has(message.author.id);
      const isRrWizardActive = hasActiveRrSetup(message.channel.id, message.author.id);

      const hasAttachedMediaOrDoc = Boolean(
        message.attachments?.size &&
        Array.from(message.attachments.values()).some(a => {
          const ct = String(a?.contentType || '').toLowerCase();
          const ref = String(a?.url || a?.name || '');
          return (
            ct.startsWith('image/') ||
            ct === 'application/pdf' ||
            ct.startsWith('text/') ||
            /\.(png|jpe?g|webp|gif|pdf|txt|csv|tsv|json|md|log)(?:[?#]|$)/i.test(ref)
          );
        })
      );

      if (!hasExplicitServerPrefix && !botOwnerEzalActive && !isRrWizardActive && (rawMsgTrimmed.length > 0 || hasAttachedMediaOrDoc)) {
        const mentionStripRe = new RegExp(`^<@!?${message.client.user.id}>\\s*`);
        const strippedPrompt = rawMsgTrimmed.replace(mentionStripRe, '').trim() ||
          (hasAttachedMediaOrDoc ? 'Analyze this attached file or image clearly and help me with it.' : 'Hey Athena!');
        Promise.resolve(respondConversationalMessage(message, strippedPrompt))
          .catch((err) => console.error('[AI Bound Channel Error]', err?.message || err));
        return;
      }
    }

    // ==========================================
    // 4. PREFIX-LESS COMMANDS: PING
    // ==========================================
    if (message.content.toLowerCase().trim() === 'ping') {
      const cmd = commandMap.get('ping');
      if (cmd && cmd.executePrefix) {
        await cmd.executePrefix(message, []);
      }
      return;
    }
    // ==========================================
    // 4.4 PREFIX-LESS: EZAL / EVAL / EHELP / EEXIT / EXPORT / MONGO (Owner Suite)
    // ==========================================
    const msgCheck = message.content.toLowerCase().trim();
    const firstWord = msgCheck.split(/ +/)[0];

    const isEzalTrigger = ['ezal', 'eval', 'ehelp', 'eexit', 'export', 'dbexport', 'mongo', 'mongodb'].includes(firstWord);
    const isOwner = isBotOwnerSync(message.author.id);
    const hasActiveEzal = isOwner && activeEzalSessions.has(message.author.id);

    if (isEzalTrigger || (hasActiveEzal && !message.content.startsWith('!') && !message.content.startsWith('/'))) {
      if (firstWord === 'eval' && isOwner) {
        await message.reply(cv2.warn(
          'Ezal Mode Notice',
          'The `eval` command has been permanently migrated to `ezal`. Please type `ezal` instead.'
        )).catch(() => null);
        return;
      }
      if (isOwner) {
        await handleEzal(message);
        return;
      } else if (['ezal', 'eval', 'ehelp', 'eexit'].includes(firstWord)) {
        const modeName = firstWord === 'eval' ? 'eval' : 'ezal';
        const modeTitle = firstWord === 'eval' ? 'Eval' : 'Ezal';
        await message.reply(cv2.danger(
          'Unauthorized Execution Attempt',
          `Only the bot developer can use ${modeName} mode commands\n${modeTitle} Mode Access Denied`
        )).catch(() => null);
        return;
      }
    }

    // ==========================================
    // 4.45 PREFIX-LESS: BACKUP (Bot Owner + Server Owner)
    // Server owners can backup their own server without ezal prefix
    // ==========================================
    if (msgCheck === 'backup' || msgCheck.startsWith('backup ')) {
      const isOwner = isBotOwnerSync(message.author.id);
      const isServerOwner = message.guild && message.author.id === message.guild.ownerId;
      if (isOwner || isServerOwner) {
        const backupArgs = message.content.trim().split(/ +/).slice(1);
        await handleBackup(message, backupArgs).catch(console.error);
      }
      return;
    }

    // ==========================================
    // 4.5 PREFIX-LESS: ENUKE (Owner Only)
    // ==========================================

    if (msgCheck === 'enuke' || msgCheck.startsWith('enuke ')) {
      if (isBotOwnerSync(message.author.id)) {
        const enukeArgs = message.content.trim().split(/ +/).slice(1);
        const enukeCmd = commandMap.get('enuke');
        if (enukeCmd) {
          try {
            await enukeCmd.executePrefix(message, enukeArgs);
          } catch (error) {
            console.error('Error executing enuke:', error);
            await message.reply(cv2.danger('Enuke Error', 'An error occurred while launching the Enuke Manager.')).catch(() => null);
          }
        }
      }
      return; // Silent for non-owners
    }

    // ==========================================
    // 4.6 PREFIX-LESS: SPAM + QR (short quarantine)
    // ==========================================

    if (msgCheck === 'spam' || msgCheck.startsWith('spam ')) {
      const spamCmd = commandMap.get('spam');
      if (spamCmd) {
        try {
          const spamArgs = message.content.trim().split(/ +/).slice(1);
          await spamCmd.executePrefix(message, spamArgs);
        } catch (error) {
          console.error('Error executing spam:', error);
        }
      }
      return;
    }

    // STATS TRACKER: Log user and channel message
    statsDB.logMessage(message.guild.id, message.author.id, message.channel.id);
    if (/(https?:\/\/[^\s]+)/i.test(message.content)) {
      statsDB.logLink?.(message.guild.id, message.author.id, message.channel.id);
    }

    // --- PREFIX COMMAND HANDLING ---
    // qr is a short alias for quarantine - works without ! prefix
    if (msgCheck === 'qr' || msgCheck.startsWith('qr ')) {
        if (dbConfig.shortcutsEnabled === false) return; // Block prefix-less shortcut
      const qrCmd = commandMap.get('qr');
      if (qrCmd) {
        try {
          const qrArgs = message.content.trim().split(/ +/).slice(1);
          await qrCmd.executePrefix(message, qrArgs);
        } catch (error) {
          console.error('Error executing qr:', error);
        }
      }
      return;
    }

    // ==========================================
    // 4.65 PREFIX-LESS: STEAL (Emoji / GIF Stealer)
    // ==========================================
    if (msgCheck === 'steal' || msgCheck.startsWith('steal ') ||
        msgCheck === 'stealemoji' || msgCheck.startsWith('stealemoji ') ||
        msgCheck === 'addemoji' || msgCheck.startsWith('addemoji ')) {
      const hasMediaOrArgs = (message.attachments && message.attachments.size > 0) ||
                             message.reference ||
                             /<(a?):([a-zA-Z0-9_]+):(\d+)>/.test(message.content) ||
                             /https?:\/\//.test(message.content) ||
                             db.getNpUser(message.author.id) ||
                             db.getNpServer(message.guild.id);
      if (dbConfig.shortcutsEnabled !== false && hasMediaOrArgs) {
        const stealCmd = commandMap.get('steal');
        if (stealCmd) {
          const isBypass = isBotOwnerSync(message.author.id) ||
            message.author.id === message.guild.ownerId ||
            db.isExtraOwner(message.guild.id, message.author.id);
          const hasPerm = isBypass || message.member?.permissions?.has(PermissionFlagsBits.ManageGuildExpressions);
          if (!hasPerm) {
            await message.reply(cv2.danger('Access Denied', 'You do not possess the required permissions to execute this command.')).catch(() => null);
            return;
          }
          try {
            const stealArgs = message.content.trim().split(/ +/).slice(1);
            await stealCmd.executePrefix(message, stealArgs);
          } catch (error) {
            console.error('Error executing steal shortcut:', error);
          }
          return;
        }
      }
    }

    // ==========================================
    // 4.65 PREFIX-LESS: EMJS (Emoji inspect & upload)
    // ==========================================
    if (msgCheck === 'emjs' || msgCheck.startsWith('emjs ') ||
        msgCheck === 'emojis' || msgCheck.startsWith('emojis ')) {
      const emjsCmd = commandMap.get('emojis');
      if (emjsCmd) {
        try {
          const emjsArgs = message.content.trim().split(/ +/).slice(1);
          await emjsCmd.executePrefix(message, emjsArgs);
          return;
        } catch (error) {
          console.error('Error executing emjs shortcut:', error);
        }
      }
    }

    // ==========================================
    // 4.7 PREFIX-LESS: FCK (Prank DM command)
    // ==========================================
    if (msgCheck === 'fck' || msgCheck.startsWith('fck ') ||
        msgCheck === 'fk'  || msgCheck.startsWith('fk ')  ||
        msgCheck === 'fcku'|| msgCheck.startsWith('fcku ')) {
      const fckCmd = commandMap.get('fck');
      if (fckCmd) {
        try {
          const fckArgs = message.content.trim().split(/ +/).slice(1);
          await fckCmd.executePrefix(message, fckArgs);
        } catch (error) {
          console.error('Error executing fck:', error);
        }
      }
      return;
    }

    // ==========================================
    // 4.8 PREFIX-LESS: NP MANAGER SUITE
    // ==========================================
    if (msgCheck === 'np' || msgCheck.startsWith('np ')) {
      const npCmd = commandMap.get('np');
      if (npCmd) {
        try {
          const npArgs = message.content.trim().split(/ +/).slice(1);
          await npCmd.executePrefix(message, npArgs);
        } catch (error) {
          console.error('Error executing np:', error);
        }
      }
      return;
    }

    // ==========================================
    // 4.85 PREFIX-LESS: RPGRANT / RPNP (Primary Owner Grant for Prefix-Less Public Roleplay)
    // ==========================================
    if (
      msgCheck === 'rpgrant' || msgCheck.startsWith('rpgrant ') ||
      msgCheck === 'rpnp' || msgCheck.startsWith('rpnp ') ||
      msgCheck === 'rpnoprefix' || msgCheck.startsWith('rpnoprefix ') ||
      msgCheck === 'grantrp' || msgCheck.startsWith('grantrp ')
    ) {
      if (isPrimaryBotOwnerId(message.author.id)) {
        const rpGrantCmd = commandMap.get('rpgrant');
        if (rpGrantCmd) {
          try {
            const rpGrantArgs = message.content.trim().split(/ +/).slice(1);
            await rpGrantCmd.executePrefix(message, rpGrantArgs);
          } catch (error) {
            console.error('Error executing rpgrant:', error);
          }
        }
      } else {
        await message.reply(cv2.danger(
          `Primary Owner Lock | ${WRONG_EMOJI}`,
          `> ${BULLET_EMOJI} **Restricted Authority:** Only the **Primary Bot Owner** (${formatUserLink(getPrimaryBotOwnerId(), message.guild)}) can grant or revoke public prefix-less Roleplay access.`
        )).catch(() => null);
      }
      return;
    }

    // ==========================================
    // 4.9 PREFIX-LESS: BOT GROWTH & ANALYTICS
    // ==========================================
    const growthCmds = ['bjoins', 'bjoin', 'botjoins', 'bleaves', 'bleave', 'botleaves', 'bsummary', 'bgrowth', 'bjoinssummary', 'bcmds', 'bcmd', 'botcmds', 'btopcmds', 'btop', 'bcmdusers', 'bservers', 'bmem', 'bping'];
    if (growthCmds.includes(msgCheck)) {
      const gCmd = commandMap.get('bjoins'); // They all route to the same or mapped via command map
      if (gCmd) {
        try {
          // Manually route to the correct executePrefix based on msgCheck alias mapping
          const matchedCmd = commandMap.get(msgCheck);
          if (matchedCmd) await matchedCmd.executePrefix(message, []);
        } catch (error) {
          console.error('Error executing growth command:', error);
        }
      }
      return;
    }

    if (msgCheck === 'ss' || msgCheck === 'security status') {
        if (msgCheck === 'ss' && dbConfig.shortcutsEnabled === false) return; // Block prefix-less shortcut
      const statusCmd = commandMap.get('status');
      if (statusCmd) {
        try {
          await statusCmd.executePrefix(message, []);
        } catch (err) {
          console.error('Error executing prefix-less status:', err);
        }
      }
      return;
    }

    // ==========================================
    // 4.10 PREFIX-LESS: UR (User Rename)
    // ==========================================
    if (msgCheck === 'ur' || msgCheck.startsWith('ur ') ||
        msgCheck === 'rename' || msgCheck.startsWith('rename ')) {
      const renameCmd = commandMap.get('ur');
      if (renameCmd) {
        try {
          const urArgs = message.content.trim().split(/ +/).slice(1);
          await renameCmd.executePrefix(message, urArgs);
        } catch (error) {
          console.error('Error executing ur:', error);
        }
      }
      return;
    }

    // ==========================================
    // 5. COMMAND ENGINE (PREFIX PARSER & NO-PREFIX BYPASS)
    // ==========================================
    const botMention = `<@${message.client.user.id}>`;
    const botMentionSpace = `<@${message.client.user.id}> `;
    const botMentionNick = `<@!${message.client.user.id}>`;
    const botMentionNickSpace = `<@!${message.client.user.id}> `;

    let usedPrefix = null;
    let isNpBypass = false;
    let isRpNpBypass = false;
    let preResolvedRpNp = null;

    if (message.content.startsWith(prefix)) usedPrefix = prefix;
    else if (message.content.startsWith(botMentionSpace)) usedPrefix = botMentionSpace;
    else if (message.content.startsWith(botMentionNickSpace)) usedPrefix = botMentionNickSpace;
    else if (message.content.startsWith(botMention)) usedPrefix = botMention;
    else if (message.content.startsWith(botMentionNick)) usedPrefix = botMentionNick;

    // --- GLOBAL NO-PREFIX (NP) BYPASS ---
    if (!usedPrefix) {
      const isGlobalBotOwner = isBotOwnerSync(message.author.id);
      const npUser = isGlobalBotOwner || (!db.isNpPaused() && db.getNpUser(message.author.id));
      const npServer = !db.isNpPaused() && db.getNpServer(message.guild.id);
      if (npUser || npServer) {
        // Attempt to match the first word as a command
        const firstWord = message.content.trim().split(/\s+/)[0].toLowerCase();
        
        const gConfig = db.getGuildConfig(message.guild.id);
        const cAliases = gConfig?.customCommands || {};
        
        if (commandMap.has(firstWord) || cAliases[firstWord]) {
          const actualCmd = cAliases[firstWord] || firstWord;
          const bannedCmds = db.getNpBannedCommands();
          if (isGlobalBotOwner || !bannedCmds.includes(actualCmd)) {
            usedPrefix = '';
            isNpBypass = true;
          }
        }
      }

      // --- PUBLIC PREFIX-LESS ROLEPLAY GRANT BYPASS ---
      // Works strictly for Public Roleplay & Social commands when granted by Primary Bot Owner (no Extra Owner required).
      if (usedPrefix === null && db.isRoleplayNoPrefixAllowed(message.author.id, message.guild.id)) {
        const rpMatch = matchRoleplayNoPrefixTrigger(message.content, commandMap);
        if (rpMatch) {
          usedPrefix = '';
          isRpNpBypass = true;
          preResolvedRpNp = rpMatch;
        }
      }
    }

    // --- AUTO TTS SYSTEM ---
    if (usedPrefix === null && !message.author.bot && db.isUserAllowedTts(message.author.id, message.guild?.id)) {
      const autoTtsUsers = db.getAutoTtsUsers(message.guild.id);
      const autoTtsVc = db.getAutoTtsVc(message.guild.id);
      
      const isAutoUser = autoTtsUsers.includes(message.author.id);
      const isAutoVc = autoTtsVc && message.member?.voice?.channelId === autoTtsVc;

      if (isAutoUser || isAutoVc) {
        import('../commands/tts.js').then(module => {
          module.queueTtsMessage(message.member, message.content).catch(() => null);
        });
      }
    }

    // --- CONVERSATIONAL AI MODE (@Athena Mention & Direct Chat Reply Outside Bound Channel) ---
    if (usedPrefix === null && !message.author.bot && !message.webhookId && dbConfig.aiModeEnabled && dbConfig.aiMentionEnabled !== false) {
      const cleanText = message.content.trim();
      if (cleanText.length > 0 && message.reference?.messageId) {
        const refMsg = message.channel.messages.cache.get(message.reference.messageId) ||
          await message.channel.messages.fetch(message.reference.messageId).catch(() => null);
        if (
          refMsg?.author?.id === message.client.user.id &&
          (refMsg.components?.length || 0) === 0 &&
          (refMsg.embeds?.length || 0) === 0
        ) {
          import('../commands/ask.js')
            .then(({ respondConversationalMessage }) => respondConversationalMessage(message, cleanText))
            .catch(() => null);
          return;
        }
      }
    }

    if (usedPrefix === null) return;

    const rawAfterPrefix = message.content.slice(usedPrefix.length).trim();
    const isAnyBotMentionPrefix = (
      usedPrefix === botMention ||
      usedPrefix === botMentionNick ||
      usedPrefix === botMentionSpace ||
      usedPrefix === botMentionNickSpace
    );
    if (isAnyBotMentionPrefix && !rawAfterPrefix && !message.author.bot) {
      const greetingPayload = buildBotMentionGreetingPayload(message.client, message.guild, message.author, prefix);
      return message.reply(greetingPayload).catch(() => null);
    }

    const args = preResolvedRpNp ? preResolvedRpNp.args : rawAfterPrefix.split(/\s+/);
    let commandName = preResolvedRpNp ? preResolvedRpNp.commandName : (args.shift() || '').toLowerCase();
    if (!commandName) return;
    
    const guildConfig = db.getGuildConfig(message.guild.id);
    const ccmds = guildConfig?.customCommands || {};
    if (!preResolvedRpNp && ccmds[commandName]) {
      commandName = ccmds[commandName];
    }
    
    if (commandName === 'eval') {
      if (!isBotOwnerSync(message.author.id)) {
        return message.reply(cv2.danger(
          'Unauthorized Execution Attempt',
          'Only the bot developer can use eval mode commands\nEval Mode Access Denied'
        )).catch(() => null);
      } else {
        return message.reply(cv2.warn(
          'Ezal Mode Notice',
          'The `eval` command has been permanently migrated to `ezal`. Please type `ezal` instead.'
        )).catch(() => null);
      }
    }

    // Find command by name (loader.js populates aliases directly in commandMap)
    let cmd = preResolvedRpNp ? preResolvedRpNp.cmd : commandMap.get(commandName);

    // --- SHORTCUTS TOGGLE SYSTEM ---
    if (cmd && guildConfig.shortcutsEnabled === false && !isRpNpBypass) {
      if (cmd.name !== commandName && commandName !== 'sc' && commandName !== 'shortcuts') {
        return; // Silently block the alias from running
      }
    }

    // --- COMMAND & CHANNEL IGNORE SYSTEM ---
    if (cmd && !isNpBypass) {
      const ignoredChannels = db.getIgnoredChannels(message.guild.id);
      const ignoredCategories = db.getIgnoredCategories(message.guild.id);
      
      const isIgnored = ignoredChannels.includes('ALL') || 
                        ignoredChannels.includes(message.channel.id) || 
                        (message.channel.parentId && ignoredCategories.includes(message.channel.parentId));

      if (isIgnored) {
        if (!isServerAdmin(message.member, message.guild)) {
           // Channel is ignored and user is not an admin, silently drop the command
           return;
        }
      }
    }

    // Intelligent command error correction — or route @Athena natural mention conversationally when AI Mode is ON
    if (!cmd) {
      const isBotMentionTrigger = usedPrefix === botMentionSpace || usedPrefix === botMentionNickSpace || usedPrefix === botMention || usedPrefix === botMentionNick;
      if (isBotMentionTrigger && dbConfig.aiModeEnabled && dbConfig.aiMentionEnabled !== false) {
        const mentionChatText = message.content.slice(usedPrefix.length).trim() || 'Hey Athena!';
        import('../commands/ask.js')
          .then(({ respondConversationalMessage }) => respondConversationalMessage(message, mentionChatText))
          .catch(() => null);
        return;
      }

      if (getBotMentionRegexes(message.client.user.id).exactRe.test(commandName)) {
        const greetingPayload = buildBotMentionGreetingPayload(message.client, message.guild, message.author, prefix);
        return message.reply(greetingPayload).catch(() => null);
      }

      const closest = findClosestCommand(commandName, getCommandKeys());
      const triggerUsed = usedPrefix === ''
        ? ''
        : ((usedPrefix === botMentionSpace || usedPrefix === botMentionNickSpace || usedPrefix === botMention || usedPrefix === botMentionNick)
          ? `@${message.client.user.username} `
          : usedPrefix);
      const userLink = formatUserLink(message.author, message.guild);

      const briefText = closest
        ? `> -# ${BULLET_EMOJI} ${userLink} \`${triggerUsed}${commandName}\` not found — did you mean \`${prefix}${closest}\`? Use \`${prefix}help\`.\n> -# *Auto-deletes in 10s.*`
        : `> -# ${BULLET_EMOJI} ${userLink} Unknown command \`${triggerUsed}${commandName}\` — use \`${prefix}help\` or \`${prefix}athena\`.\n> -# *Auto-deletes in 10s.*`;

      const briefPayload = cv2.warn(`Unknown Command | ${WARN_EMOJI}`, briefText);
      const errReply = await message.reply(briefPayload).catch(() => null);
      scheduleUnknownCommandDelete(message.client, errReply, 10000);
      return errReply;
    }

    // --- ABSOLUTE GATE FOR GLOBALLY BLACKLISTED USERS ---
    if (db.isUserBotBlacklisted(message.author.id) && !isBotOwnerSync(message.author.id)) {
      const bData = db.cache.botBlacklistData?.[message.author.id];
      const reason = bData?.reason || 'Violation of Athena Bot Rules & Security Protocols';
      return message.reply(cv2.danger(
        'Globally Blacklisted',
        `-# **__Security Notice:__** You are globally banned from using Athena.\n\n` +
        `> -# **__Account:__** <@${message.author.id}> (\`${message.author.id}\`)\n` +
        `> -# **__Status:__** \`Permanently Blacklisted\`\n` +
        `> -# **__Reason:__** \`${reason}\`\n` +
        `> -# **__Enforcement:__** All commands (\`!help\`, \`!ping\`, modules) are permanently locked for your account across all servers, including server-owner privileges.\n` +
        `> -# **__Appeal:__** If you believe this is an error, please contact the Bot Owner.`
      )).catch(() => null);
    }

    // --- GLOBAL MAINTENANCE & COMMAND KILL-SWITCH GATE ---
    const runtimeGate = db.checkCommandRuntimeGate(cmd.name || commandName, cmd.category, isBotOwnerSync(message.author.id));
    if (!runtimeGate.allowed) {
      const gateTitle = runtimeGate.type === 'maintenance'
        ? `Maintenance Mode Active | ${cv2.WARN_EMOJI}`
        : `Command Disabled | ${cv2.WRONG_EMOJI}`;
      return message.reply(cv2.warn(gateTitle, runtimeGate.reason)).catch(() => null);
    }

    // --- ATHENA CLEARANCE HIERARCHY GATE ---
    // Strict 4-tier model:
    // 1. Bot Owner Commands
    // 2. Server Owner Commands
    // 3. Public Commands (Anyone in server)
    // 4. Extra Owner Commands (EVERYTHING ELSE: all server management, channels, roles, moderation, security, automod, configs)
    // Native Discord 'Administrator' permissions DO NOT grant access to Athena commands.
    const clearance = checkCommandClearance(cmd.name || commandName, message.author.id, message.guild);
    if (!clearance.allowed) {
      const deniedPayload = cv2.danger(
        'Access Denied | <a:04_cross_circle:1565665644806934639>',
        `You do not have permission to execute \`${usedPrefix}${commandName}\`.\n\n` +
        `> -# **Required Clearance:** **${clearance.requiredClearance}**\n` +
        `> -# **Athena Security Policy:** Native Discord \`Administrator\` permissions do NOT grant access to Athena management commands. Only the **Server Owner** and designated **Extra Owners** (\`!extraowner\`) can manage the server or security.`
      );
      return message.reply(deniedPayload).catch(() => message.channel.send(deniedPayload).catch(err => {
        console.error('[AccessDeniedReply]', err?.message || err);
        return null;
      }));
    }

    try {
      // --- DUAL-KEY NUCLEAR COMMAND CHECK ---
      const dkConfig = guildConfig.dualKey;
      const dkCmdName = cmd.name || commandName;
      if (dkConfig?.enabled && dkConfig.protectedCommands?.includes(dkCmdName)) {
        const isBypass = isBotOwnerSync(message.author.id);
        if (!isBypass && !db.consumeApprovedDualKey(message.guild.id, message.author.id, dkCmdName)) {
          const { buildDualKeyAuthCard } = await import('../commands/dualkey.js');
          const pendingAction = db.createPendingDualKey({
            guildId: message.guild.id,
            initiatorId: message.author.id,
            initiatorTag: message.author.tag || message.author.id,
            commandName: dkCmdName,
            rawArgs: args,
            summary: `Execution of protected command !${dkCmdName}`
          });
          const authCard = buildDualKeyAuthCard(pendingAction);
          return message.reply(authCard).catch(() => null);
        }
      }

      // --- STAFF PULSE & ANOMALY TRACKING ---
      const modActions = {
        ban: 'bans',
        kick: 'kicks',
        warn: 'warns',
        timeout: 'timeouts',
        mute: 'timeouts',
        purge: 'purges',
        clear: 'purges'
      };
      if (modActions[commandName]) {
        db.recordStaffAction(message.guild.id, message.author.id, modActions[commandName]);
        const { checkStaffAnomaly } = await import('../commands/anomaly.js');
        const triggered = await checkStaffAnomaly(message.guild, message.author, commandName);
        if (triggered) {
          return message.reply(cv2.danger(
            'Staff Behavioral Anomaly Triggered',
            `> -# <@${message.author.id}> has exceeded the action burst limit.\n` +
            `> -# Your administrative roles have been soft-locked and vaulted pending Server Owner authorization.`
          )).catch(() => null);
        }
      }

      const execStart = performance.now();
      if (typeof cmd.executePrefix === 'function') {
        await cmd.executePrefix(message, args);
      } else if (typeof cmd.execute === 'function') {
        await cmd.execute(message, args);
      } else if (typeof cmd.executeSlash === 'function') {
        const mockInteraction = createMockInteraction(message, args, cmd);
        await cmd.executeSlash(mockInteraction);
      }

      // Track successful command execution for NP analytics & LiveOps Telemetry
      recordCommandExecution(commandName, 'prefix', false, performance.now() - execStart);
      if (!db.cache.botAnalytics) db.cache.botAnalytics = { joins: 0, leaves: 0, cmds: {} };
      db.cache.botAnalytics.cmds[commandName] = (db.cache.botAnalytics.cmds[commandName] || 0) + 1;

      // --- GLOBAL COMMAND LOGGING ---
      const loggedCategories = ['moderation', 'security', 'config', 'enuke', 'modmode', 'utility'];
      const isModUser = message.member && message.member.permissions?.has('ModerateMembers');
      const excludedCmds = ['explain', 'help', 'status', 'ping', 'docs', 'architecture'];
      if (!excludedCmds.includes(cmd.name) && (loggedCategories.includes(cmd.category) || isModUser)) {
        const logContent = message.content.length > 1000 ? message.content.substring(0, 1000) + '...' : message.content;
        const tierName = message.guild && message.member ? getUserTierName(message.guild, message.member) : 'User';
        const channelLabel = message.channel?.id ? formatChannelLink(message.channel, message.guild) : (message.channel?.name || 'Direct Message');
        const embed = cv2.info(
          `Command Execution Log | ${cv2.TICK_EMOJI}`,
          `User ${formatUserLink(message.author, message.guild)} (\`${message.author.id}\`) executed a command.`,
          [
            { name: 'Command', value: `\`\`\`\n${logContent}\n\`\`\``, inline: false },
            { name: 'Channel', value: channelLabel, inline: true },
            { name: 'Category', value: cmd.category || 'utility', inline: true },
            { name: 'Clearance', value: `\`${tierName}\``, inline: true }
          ],
          cmd.category || 'moderation'
        );
        if (message.guild) {
          logToSecurityChannel(message.guild, embed).catch(() => {});
        }
      }

    } catch (error) {
      recordCommandExecution(commandName, 'prefix', true);
      if (error.code !== 10008 && error.code !== 50035 && !error.message?.includes('Unknown message')) console.error(error);
      const errEmbed = cv2.danger('Execution Error', `An unexpected error occurred while executing this command.\n\n\`\`\`js\n${error.message}\n\`\`\``);
      await message.reply(errEmbed).catch(() => message.channel.send(errEmbed).catch(err => {
        console.error('[ExecErrorReply]', err?.message || err);
        return null;
      }));
    }
  }
};

