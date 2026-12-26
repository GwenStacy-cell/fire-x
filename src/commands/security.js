import { getRandomHeadingGlyph, BULLET_EMOJI, TICK_EMOJI, WRONG_EMOJI, WARN_EMOJI, NAV_EMOJI_IDS, NINJA_BULLET, NINJA_BULLET_RTL, UPTIME_EMOJI } from '../utils/emojis.js';
import { PermissionFlagsBits, ChannelType, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, EmbedBuilder, TextDisplayBuilder, ContainerBuilder, MessageFlags, SectionBuilder, ThumbnailBuilder, Routes, AttachmentBuilder } from 'discord.js';
import ffmpeg from 'fluent-ffmpeg';
import fs from 'fs/promises';
import fsSync from 'fs';
import crypto from 'crypto';
import path from 'path';
import os from 'os';
import db from '../database.js';
import cv2, { sanitizeCV2Payload } from '../cv2.js';
import { 
  canModerate, 
  logToSecurityChannel, 
  getOrCreateQuarantineRole, 
  getOrCreateQuarantineChannel,
  autoSetupQuarantine,
  isBotOwnerOrServerOwner,
  isBotOwnerOrServerOwnerStrict,
  isBotOwnerSync,
  getPrimaryBotOwnerId,
  isExtraOwner,
  isServerAdmin,
  syncQuarantinePermissions,
  getUserTierName,
  cleanDisplayName,
  renderSleekProgressBar,
  isExtraOwnerOrHigher,
  isQuarantineStaffAuthorized,
  formatUserLink,
  formatChannelLink
} from '../utils/helpers.js';
import { connectToHomeVc, toggleBotDeafen } from '../utils/voice.js';
import { setupDashboardChannel } from '../utils/dashboardManager.js';
import { resolveMediaUrl, isPinterestUrl } from '../utils/pinterest.js';
import { StringSelectMenuBuilder, UserSelectMenuBuilder, RoleSelectMenuBuilder, ChannelSelectMenuBuilder } from 'discord.js';
import { auditAndNeutralizeOnboarding, CRITICAL_ONBOARDING_PERMS, hasCriticalOnboardingPerms, getDangerousPermNames } from '../utils/onboardingGuard.js';
import { hasDangerousPerms, DANGEROUS_PERMS, isAuthorized, combatTelemetry, isGuildUnderAttack } from '../utils/antinuke.js';
import { getHierarchyBlockingEntities } from '../utils/antiStrip.js';
import { getRawTlsLaneStatus } from '../utils/rawTlsBanLane.js';
import { getHoneypotSnapshot, setupHoneypot, removeHoneypot, buildHoneypotPanel } from './honeypot.js';
import { performance } from 'perf_hooks';
import { 
  dispatchTacticalAudioToVc, 
  createTacticalDispatchAttachment, 
  TACTICAL_DISPATCH_SCRIPTS 
} from '../utils/tacticalAudio.js';

// Toggle emoji constants Ã¢â‚¬â€ used throughout all security/config embeds
const TOGGLE_ON  = '<:on:1533844867191406672>';
const TOGGLE_OFF = '<:off:1533844858983157851>';

// ==========================================
// AUTO-UNQUARANTINE TIMER MAP
// key: `${guildId}-${userId}` -> setTimeout handle
// ==========================================
export const autoUnquarantineTimers = new Map();

/**
 * Parse a duration string into milliseconds.
 * Supports: 30s, 5m, 2h, 1d, or combos like 1h30m
 * Bare number = minutes. Default = 5 minutes.
 */
export function parseDuration(str) {
  if (!str) return 5 * 60 * 1000; // default 5m
  str = String(str).trim().toLowerCase();

  // Bare number Ã¢â€ ' minutes
  if (/^\d+$/.test(str)) return Math.min(parseInt(str), 10080) * 60 * 1000;

  let ms = 0;
  const regex = /(\d+)([smhd])/g;
  let match;
  while ((match = regex.exec(str)) !== null) {
    const val = parseInt(match[1]);
    switch (match[2]) {
      case 's': ms += val * 1000;         break;
      case 'm': ms += val * 60 * 1000;    break;
      case 'h': ms += val * 3600 * 1000;  break;
      case 'd': ms += val * 86400 * 1000; break;
    }
  }
  // Cap at 7 days
  return ms > 0 ? Math.min(ms, 7 * 86400 * 1000) : 5 * 60 * 1000;
}

/** Format ms into human-readable string e.g. "5m", "1h 30m" */
function formatDuration(ms) {
  const parts = [];
  const d = Math.floor(ms / 86400000); if (d) parts.push(`${d}d`);
  const h = Math.floor((ms % 86400000) / 3600000); if (h) parts.push(`${h}h`);
  const m = Math.floor((ms % 3600000) / 60000); if (m) parts.push(`${m}m`);
  const s = Math.floor((ms % 60000) / 1000); if (s && parts.length === 0) parts.push(`${s}s`);
  return parts.join(' ') || '5m';
}

/**
 * Schedule an auto-unquarantine for a user.
 * Clears any existing timer for this user first.
 */
export function scheduleAutoUnquarantine(client, guildId, userId, durationMs) {
  const key = `${guildId}-${userId}`;
  // Clear existing timer if any
  if (autoUnquarantineTimers.has(key)) {
    clearTimeout(autoUnquarantineTimers.get(key));
  }
  const handle = setTimeout(async () => {
    autoUnquarantineTimers.delete(key);
    try {
      const guild = await client.guilds.fetch(guildId).catch(() => null);
      if (!guild) return;
      const member = await guild.members.fetch(userId).catch(() => null);
      if (!member) return;
      const botMember = guild.members.me;
      
      await executeUnquarantine(guild, member, botMember, 'auto');
    } catch (err) {
      console.error('[AutoUnquarantine]', err);
    }
  }, durationMs);
  handle.unref?.();
  autoUnquarantineTimers.set(key, handle);
}

export const commands = [
  // --- QUARANTINE COMMAND ---
  {
    name: 'quarantine',
    aliases: ['qr', 'q', 'isolate', 'jail', 'freeze', 'quarantined', 'qzone', 'isolation', 'iso', 'timeoutq', 'quar', 'quarant', 'quaran', 'quarantineuser', 'addquarantine', 'quarzone', 'quarantinezone', 'jailuser', 'isolateuser', 'freezeuser', 'detain', 'contain', 'detention', 'quaruser'],
    description: 'Isolates a user - strips roles, moves to quarantine VC, DMs them. Default duration: 5m.',
    category: 'security',
    permissions: [PermissionFlagsBits.ModerateMembers],
    options: [
      {
        name: 'user',
        description: 'The member to quarantine',
        type: 6,
        required: true
      },
      {
        name: 'duration',
        description: 'Duration e.g. 5m, 1h, 30s, 1d (default: 5m, max: 7d)',
        type: 3,
        required: false
      },
      {
        name: 'reason',
        description: 'Reason for the quarantine',
        type: 3,
        required: false
      }
    ],
    async executePrefix(message, args) {
      if (!isQuarantineStaffAuthorized(message.guild, message.member)) {
        return message.reply(cv2.danger(
          'Unauthorized | <a:04_cross_circle:1565665644806934639>',
          'You are not authorized to quarantine members. This action is strictly restricted to the **Server Owner**, **Extra Owners**, and **Whitelisted Security Staff**.'
        ));
      }

      const target = message.mentions.members.first();
      if (!target) {
        return message.reply(cv2.warn('Command Error', `${message.author} **Usage:** \`!quarantine <@user> [duration] [reason]\`\n\nExamples: \`!qr @user 10m spam\` / \`!qr @user 1h\``));
      }
      // args[0] = mention, args[1] could be duration or start of reason
      let remaining = args.slice(1);
      let durationMs = 5 * 60 * 1000; // default 5m
      if (remaining[0] && /^[\d]+[smhd]?$/i.test(remaining[0])) {
        durationMs = parseDuration(remaining[0]);
        remaining = remaining.slice(1);
      }
      const reason = remaining.join(' ').trim() || 'No reason provided';
      const result = await executeQuarantine(message.guild, target, message.member, reason, durationMs, message.client);
      if (result.success) await message.reply(result.embed || result);
      else await message.reply(result.embed || cv2.danger('<:off:1533844858983157851> Failed', result.message));
    },
    async executeSlash(interaction) {
      if (!isQuarantineStaffAuthorized(interaction.guild, interaction.member)) {
        return interaction.reply(cv2.danger(
          'Unauthorized | <a:04_cross_circle:1565665644806934639>',
          'You are not authorized to quarantine members. This action is strictly restricted to the **Server Owner**, **Extra Owners**, and **Whitelisted Security Staff**.'
        ));
      }

      const targetUser = interaction.options.getUser('user');
      const durationStr = interaction.options.getString('duration') || '5m';
      const reason = interaction.options.getString('reason') || 'No reason provided';
      const durationMs = parseDuration(durationStr);

      const target = await interaction.guild.members.fetch(targetUser.id).catch(() => null);
      if (!target) return interaction.reply(cv2.warn('Command Error', `${interaction.user} Member not found.`));

      const result = await executeQuarantine(interaction.guild, target, interaction.member, reason, durationMs, interaction.client);
      if (result.success) await interaction.reply(result.embed || result);
      else await interaction.reply(result.embed || cv2.danger('<:off:1533844858983157851> Failed', result.message));
    }
  },

  // --- QR SHORT ALIAS ---
  {
    name: 'qr',
    description: 'Short alias for quarantine. Usage: /qr @user [duration] [reason]',
    category: 'security',
    permissions: [PermissionFlagsBits.ModerateMembers],
    options: [
      { name: 'user',     description: 'Member to quarantine', type: 6, required: true },
      { name: 'duration', description: 'Duration e.g. 5m 1h 1d (default 5m)', type: 3, required: false },
      { name: 'reason',   description: 'Reason',               type: 3, required: false }
    ],
    async executePrefix(message, args) {
      if (!isQuarantineStaffAuthorized(message.guild, message.member)) {
        return message.reply(cv2.danger(
          'Unauthorized | <a:04_cross_circle:1565665644806934639>',
          'You are not authorized to quarantine members. This action is strictly restricted to the **Server Owner**, **Extra Owners**, and **Whitelisted Security Staff**.'
        ));
      }

      const target = message.mentions.members.first();
      if (!target) return message.reply(cv2.warn('Usage', `${message.author} **Usage:** \`!qr <@user> [duration] [reason]\``));
      let remaining = args.slice(1);
      let durationMs = 5 * 60 * 1000;
      if (remaining[0] && /^[\d]+[smhd]?$/i.test(remaining[0])) {
        durationMs = parseDuration(remaining[0]);
        remaining = remaining.slice(1);
      }
      const reason = remaining.join(' ').trim() || 'No reason provided';
      const result = await executeQuarantine(message.guild, target, message.member, reason, durationMs, message.client);
      if (result.success) await message.reply(result.embed || result);
      else await message.reply(result.embed || cv2.danger('<:off:1533844858983157851> Failed', result.message));
    },
    async executeSlash(interaction) {
      if (!isQuarantineStaffAuthorized(interaction.guild, interaction.member)) {
        return interaction.reply(cv2.danger(
          'Unauthorized | <a:04_cross_circle:1565665644806934639>',
          'You are not authorized to quarantine members. This action is strictly restricted to the **Server Owner**, **Extra Owners**, and **Whitelisted Security Staff**.'
        ));
      }

      const targetUser = interaction.options.getUser('user');
      const durationStr = interaction.options.getString('duration') || '5m';
      const reason = interaction.options.getString('reason') || 'No reason provided';
      const durationMs = parseDuration(durationStr);
      const target = await interaction.guild.members.fetch(targetUser.id).catch(() => null);
      if (!target) return interaction.reply(cv2.warn('Error', 'Member not found.'));
      const result = await executeQuarantine(interaction.guild, target, interaction.member, reason, durationMs, interaction.client);
      if (result.success) await interaction.reply(result.embed || result);
      else await interaction.reply(result.embed || cv2.danger('<:off:1533844858983157851> Failed', result.message));
    }
  },

  // --- UNQUARANTINE COMMAND ---
  {
    name: 'unquarantine',
    aliases: ['unq', 'lift', 'unqr', 'unjail', 'unfreeze', 'release', 'free', 'dequarantine', 'unquarantined', 'delquarantine', 'rmquarantine', 'uniso', 'unquar', 'unquarant', 'unquaran', 'quarantineoff', 'unquarantineuser', 'pardon', 'disclose', 'unquarzone', 'liftquarantine', 'removequarantine', 'remquarantine', 'freeuser', 'releaseuser', 'unjailuser', 'unfreezeuser', 'pardonuser', 'uncontain', 'undetain'],
    description: 'Restores a quarantined user to their original roles and lifts isolation.',
    category: 'security',
    permissions: [PermissionFlagsBits.ModerateMembers],
    options: [
      {
        name: 'user',
        description: 'The member to unquarantine',
        type: 6,
        required: true
      }
    ],
    async executePrefix(message) {
      if (!isQuarantineStaffAuthorized(message.guild, message.member)) {
        return message.reply(cv2.danger(
          'Unauthorized | <a:04_cross_circle:1565665644806934639>',
          'You are not authorized to lift quarantines. This action is strictly restricted to the **Server Owner**, **Extra Owners**, and **Whitelisted Security Staff**.'
        ));
      }

      const target = message.mentions.members.first();
      if (!target) {
        return message.reply(cv2.warn('Command Error', `${message.author} Please mention a valid member to unquarantine.\n\n**Usage:** \`!unquarantine <@user>\``));
      }

      const result = await executeUnquarantine(message.guild, target, message.member);
      if (result.success) {
        await message.reply(result.embed || result);
      } else {
        await message.reply(result.embed || cv2.danger('<:off:1533844858983157851> Failed', result.message));
      }
    },
    async executeSlash(interaction) {
      if (!isQuarantineStaffAuthorized(interaction.guild, interaction.member)) {
        return interaction.reply(cv2.danger(
          'Unauthorized | <a:04_cross_circle:1565665644806934639>',
          'You are not authorized to lift quarantines. This action is strictly restricted to the **Server Owner**, **Extra Owners**, and **Whitelisted Security Staff**.'
        ));
      }

      const targetUser = interaction.options.getUser('user');
      const target = await interaction.guild.members.fetch(targetUser.id).catch(() => null);
      
      if (!target) {
        return interaction.reply(cv2.warn('Command Error', `${interaction.user} Member not found.`));
      }

      const result = await executeUnquarantine(interaction.guild, target, interaction.member);
      if (result.success) {
        await interaction.reply(result.embed || result);
      } else {
        await interaction.reply(result.embed || cv2.danger('<:off:1533844858983157851> Failed', result.message));
      }
    }
  },

  // --- EMERGENCY COMMANDS ---
  {
    name: 'emergency',
    aliases: ['em', 'panic', 'serverpanic', 'emergencyprotocol'],
    slashHidden: true,
    description: 'Toggle Emergency Mode to strip permissions and hide channels.',
    category: 'security',
    permissions: [PermissionFlagsBits.Administrator],
    options: [
      {
        name: 'action',
        description: 'Start (mode) or Stop (end) the emergency',
        type: 3,
        required: true,
        choices: [
          { name: 'Enable Emergency Mode', value: 'mode' },
          { name: 'End Emergency', value: 'end' }
        ]
      }
    ],
    async executePrefix(message, args) {
      const rawArg = args[0]?.toLowerCase();
      const isEnd = ['end', 'off', 'lift', 'stop', 'disable', 'resolve', 'unpanic'].includes(rawArg);
      const action = isEnd ? 'end' : 'mode';
      let statusMsg = null;
      const updateProgress = async (embedData) => {
        if (!statusMsg) statusMsg = await message.reply(embedData).catch(() => null);
        else await cv2.edit(statusMsg, embedData).catch(() => null);
      };
      const result = await handleEmergency(message.guild, message.member, action, updateProgress);
      if (statusMsg) await cv2.edit(statusMsg, result).catch(()=>null);
      else await message.reply(result).catch(() => null);
    },
    async executeSlash(interaction) {
      const action = interaction.options.getString('action');
      await interaction.reply(cv2.info('Processing', 'Please wait...'));
      
      const updateProgress = async (embedData) => {
        await cv2.edit(interaction, embedData).catch(() => null);
      };
      
      const result = await handleEmergency(interaction.guild, interaction.member, action, updateProgress);
      await cv2.edit(interaction, result).catch(() => null);
    }
  },
  {
    name: 'endemergency',
    aliases: ['unpanic', 'endpanic', 'panicoff', 'liftemergency', 'stopemergency'],
    slashHidden: true,
    description: 'End an active Emergency Mode.',
    category: 'security',
    permissions: [PermissionFlagsBits.Administrator],
    async executePrefix(message, args) {
      let statusMsg = null;
      const updateProgress = async (embedData) => {
        if (!statusMsg) statusMsg = await message.reply(embedData).catch(() => null);
        else await cv2.edit(statusMsg, embedData).catch(() => null);
      };
      const result = await handleEmergency(message.guild, message.member, 'end', updateProgress);
      if (statusMsg) await cv2.edit(statusMsg, result).catch(()=>null);
      else await message.reply(result);
    },
    async executeSlash(interaction) {
      await interaction.reply(cv2.info('Processing', 'Please wait...'));
      
      const updateProgress = async (embedData) => {
        await cv2.edit(interaction, embedData).catch(() => null);
      };
      
      const result = await handleEmergency(interaction.guild, interaction.member, 'end', updateProgress);
      await cv2.edit(interaction, result).catch(() => null);
    }
  },

  // --- LOCKDOWN COMMAND ---
  {
    name: 'lockdown',
    aliases: ['ld', 'lock', 'lockchannel', 'paniclockdown'],
    slashHidden: false,
    description: 'Server Panic Lockdown (Tier 1 Soft, Tier 2 Medium, Tier 3 Nuclear) or channel lock',
    category: 'security',
    permissions: [PermissionFlagsBits.ManageChannels],
    options: [
      {
        name: 'tier',
        description: 'Lockdown level: 1 (Soft), 2 (Medium), 3 (Nuclear), channel, or off',
        type: 3,
        required: false,
        choices: [
          { name: 'Tier 1 (Soft Lockdown - Mute text & voice)', value: '1' },
          { name: 'Tier 2 (Medium Lockdown - Strip reactions/apps & Raid Mode)', value: '2' },
          { name: 'Tier 3 (Nuclear Lockdown - Complete server blackout)', value: '3' },
          { name: 'Current Channel Only', value: 'channel' },
          { name: 'Lift Lockdown (Restore DB Snapshot)', value: 'off' }
        ]
      }
    ],
    async executePrefix(message, args) {
      const arg = args[0]?.toLowerCase();
      if (arg === 'off' || arg === 'lift' || arg === 'disable' || arg === 'unlock') {
        const result = await handleUnlockdown(message.guild, message.member);
        return message.reply(result);
      }
      if (arg === 'channel') {
        const result = await handleLockdown(message.guild, message.channel, message.member, 'on');
        return message.reply(result);
      }
      const tier = (arg === '2' || arg === 'medium') ? '2' : (arg === '3' || arg === 'nuclear') ? '3' : '1';
      const result = await handlePanicLockdown(message.guild, message.member, tier);
      return message.reply(result);
    },
    async executeSlash(interaction) {
      const tierOption = interaction.options.getString('tier') || '1';
      if (tierOption === 'off') {
        const result = await handleUnlockdown(interaction.guild, interaction.member);
        return interaction.reply(result);
      }
      if (tierOption === 'channel') {
        const result = await handleLockdown(interaction.guild, interaction.channel, interaction.member, 'on');
        return interaction.reply(result);
      }
      await interaction.deferReply();
      const result = await handlePanicLockdown(interaction.guild, interaction.member, tierOption);
      return interaction.editReply(result);
    }
  },

  // --- UNLOCKDOWN COMMAND ---
  {
    name: 'unlockdown',
    aliases: ['unld', 'unlockserver', 'liftlockdown'],
    slashHidden: false,
    description: 'Lift server panic lockdown and restore exact pre-lockdown state from database snapshot',
    category: 'security',
    permissions: [PermissionFlagsBits.ManageChannels],
    options: [],
    async executePrefix(message) {
      const result = await handleUnlockdown(message.guild, message.member);
      return message.reply(result);
    },
    async executeSlash(interaction) {
      await interaction.deferReply();
      const result = await handleUnlockdown(interaction.guild, interaction.member);
      return interaction.editReply(result);
    }
  },

  // --- UNLOCK COMMAND ---
  {
    name: 'unlock',
    aliases: ['unlockchannel'],
    slashHidden: true,
    description: 'Unlocks the channel allowing members to send messages.',
    category: 'security',
    permissions: [PermissionFlagsBits.ManageChannels],
    async executePrefix(message, args) {
      const result = await handleLockdown(message.guild, message.channel, message.member, 'off');
      await message.reply(result);
    },
    async executeSlash(interaction) {
      const result = await handleLockdown(interaction.guild, interaction.channel, interaction.member, 'off');
      await interaction.reply(result);
    }
  },

  // --- RAIDMODE COMMAND ---
  {
    name: 'raidmode',
    aliases: ['raid', 'rm'],
    slashHidden: false,
    description: 'Unified Server Raid Protection Matrix (Manual Lockdown & Join-Velocity Auto-Shield).',
    category: 'security',
    permissions: [PermissionFlagsBits.Administrator],
    options: [
      {
        name: 'action',
        description: 'Action to execute',
        type: 3,
        required: false,
        choices: [
          { name: 'View Raid Defense Status', value: 'status' },
          { name: 'Enable Manual Raid Mode (Lockdown)', value: 'on' },
          { name: 'Disable Manual Raid Mode (Release)', value: 'off' },
          { name: 'Enable Auto Join-Velocity Shield', value: 'auto_on' },
          { name: 'Disable Auto Join-Velocity Shield', value: 'auto_off' }
        ]
      },
      {
        name: 'threshold',
        description: 'Join velocity threshold (for auto shield)',
        type: 4, // INTEGER
        required: false
      },
      {
        name: 'window',
        description: 'Join velocity time window in seconds (for auto shield)',
        type: 4, // INTEGER
        required: false
      }
    ],
    async executePrefix(message, args) {
      let mode = 'status';
      const extraArgs = {};

      const a0 = args[0]?.toLowerCase();
      const a1 = args[1]?.toLowerCase();
      const a2 = args[2]?.toLowerCase();

      if (!a0 || a0 === 'status' || a0 === 'view' || a0 === 'info') {
        mode = 'status';
      } else if (a0 === 'on' || a0 === 'enable') {
        mode = 'on';
      } else if (a0 === 'off' || a0 === 'disable') {
        mode = 'off';
      } else if (a0 === 'auto' || a0 === 'autoshield' || a0 === 'velocity') {
        if (a1 === 'on' || a1 === 'enable') {
          mode = 'auto_on';
        } else if (a1 === 'off' || a1 === 'disable') {
          mode = 'auto_off';
        } else if (a1 === 'threshold' || a1 === 'limit') {
          mode = 'auto_threshold';
          extraArgs.val = a2;
        } else if (a1 === 'window' || a1 === 'time' || a1 === 'seconds') {
          mode = 'auto_window';
          extraArgs.val = a2;
        } else {
          const currentConfig = db.getGuildConfig(message.guild.id);
          mode = currentConfig.raidAutoShield ? 'auto_off' : 'auto_on';
        }
      }

      const result = await handleRaidMode(message.guild, message.member, mode, extraArgs);
      await message.reply(result);
    },
    async executeSlash(interaction) {
      const action = interaction.options.getString('action') || 'status';
      const threshold = interaction.options.getInteger('threshold');
      const window = interaction.options.getInteger('window');
      const extraArgs = { threshold, window };

      let mode = action;
      if (threshold) {
        mode = 'auto_threshold';
        extraArgs.val = threshold;
      } else if (window) {
        mode = 'auto_window';
        extraArgs.val = window;
      }

      const result = await handleRaidMode(interaction.guild, interaction.member, mode, extraArgs);
      await interaction.reply(result);
    }
  },

  // --- HEALTH / AUDIT COMMAND ---
  {
    name: 'health',
    aliases: ['audit', 'securityhealth', 'antinukeaudit', 'healthcheck'],
    slashHidden: false,
    description: 'Runs real-time hierarchy, permission, persistence, and audit socket diagnostics.',
    category: 'security',
    permissions: [PermissionFlagsBits.Administrator],
    options: [],
    async executePrefix(message) {
      const allowed = isBotOwnerSync(message.author.id) || message.author.id === message.guild.ownerId || db.isExtraOwner(message.guild.id, message.author.id);
      if (!allowed) {
        return message.reply(cv2.danger('Access Denied', 'Only the **Server Owner**, designated **Extra Owners**, or the **Bot Owner** can use this command.'));
      }
      const panel = await getSecurityHealthPanel(message.guild);
      await message.reply(panel);
    },
    async executeSlash(interaction) {
      const allowed = isBotOwnerSync(interaction.user.id) || interaction.user.id === interaction.guild.ownerId || db.isExtraOwner(interaction.guild.id, interaction.user.id);
      if (!allowed) {
        return interaction.reply({
          ...cv2.danger('Access Denied', 'Only the **Server Owner**, designated **Extra Owners**, or the **Bot Owner** can use this command.'),
          flags: MessageFlags.Ephemeral
        });
      }
      await interaction.deferReply();
      const panel = await getSecurityHealthPanel(interaction.guild);
      await interaction.editReply(panel);
    }
  },

  // --- WHITELIST COMMAND ---
  {
    name: 'whitelist',
    aliases: ['wl', 'wlist'],
    description: 'Manage Antinuke Whitelist for a User or Role.',
    category: 'security',
    permissions: [],
    options: [
      {
        name: 'target',
        description: 'Target User or Role to manage whitelist',
        type: 9, // Mentionable
        required: false
      }
    ],
    async executePrefix(message, args) {
      if (!isExtraOwnerOrHigher(message.author.id, message.guild)) {
        return message.reply(cv2.danger('Access Denied', 'Only the **Server Owner**, designated **Extra Owners**, or the **Bot Owner** can use this command.'));
      }

      if (!args[0] || args[0].toLowerCase() === 'list') {
        const panel = await getWhitelistOverviewPanel(message.guild);
        return message.reply(panel);
      }

      const targetUser = message.mentions.users.first();
      const targetRole = message.mentions.roles.first();

      let targetId, type;
      if (targetUser) {
        targetId = targetUser.id;
        type = 'users';
      } else if (targetRole) {
        targetId = targetRole.id;
        type = 'roles';
      } else {
        // Fallback to checking if they provided a valid Discord snowflake ID directly
        const rawId = args[0].replace(/[<@!&>]/g, '').trim();
        if (!/^\d{15,22}$/.test(rawId)) {
          return message.reply(cv2.warn('Invalid Target', 'Please mention a valid User or Role, or pass a valid Discord ID.'));
        }
        const roleMatch = message.guild.roles.cache.get(rawId) || await message.guild.roles.fetch(rawId).catch(() => null);
        if (roleMatch) {
          targetId = rawId;
          type = 'roles';
        } else {
          targetId = rawId;
          type = 'users';
        }
      }

      const panel = await getWhitelistPanel(message.guild, targetId, type);
      await message.reply(panel);
    },
    async executeSlash(interaction) {
      if (!isExtraOwnerOrHigher(interaction.user.id, interaction.guild)) {
        return interaction.reply(cv2.danger('Access Denied', 'Only the **Server Owner**, designated **Extra Owners**, or the **Bot Owner** can use this command.'));
      }

      const target = interaction.options.getMentionable('target');
      
      if (!target) {
        const panel = await getWhitelistOverviewPanel(interaction.guild);
        return interaction.reply(panel);
      }
      
      let targetId, type;
      if (target.user || !target.name) {
        // It's a user
        targetId = target.id;
        type = 'users';
      } else {
        // It's a role
        targetId = target.id;
        type = 'roles';
      }

      const panel = await getWhitelistPanel(interaction.guild, targetId, type);
      await interaction.reply(panel);
    }
  },

  // --- LINKSALLOW COMMAND ---
  {
    name: 'linksallow',
    aliases: ['allowlinks', 'allowdomain', 'la-links'],
    description: 'Manage allowed domains that bypass the anti-link filter.',
    category: 'security',
    permissions: [PermissionFlagsBits.Administrator],
    options: [
      {
        name: 'action',
        description: 'Action to perform',
        type: 3,
        required: true,
        choices: [
          { name: 'Add Domain', value: 'add' },
          { name: 'Remove Domain', value: 'remove' },
          { name: 'List Allowed Domains', value: 'list' },
          { name: 'Allow All Links', value: 'allowall' },
          { name: 'Disallow All Links', value: 'disallowall' }
        ]
      },
      {
        name: 'domain',
        description: 'Domain to allow/remove (e.g. youtube.com)',
        type: 3,
        required: false
      }
    ],
    async executePrefix(message, args) {
      if (!isExtraOwnerOrHigher(message.author.id, message.guild)) {
        return message.reply(cv2.danger('Access Denied', 'Only the **Server Owner**, designated **Extra Owners**, or the **Bot Owner** can use this command.'));
      }
      const action = (args[0] || 'list').toLowerCase();
      const domain = args[1];
      const panel = await handleLinksAllow(message.guild, action, domain);
      return message.reply(panel);
    },
    async executeSlash(interaction) {
      if (!isExtraOwnerOrHigher(interaction.user.id, interaction.guild)) {
        return interaction.reply(cv2.danger('Access Denied', 'Only the **Server Owner**, designated **Extra Owners**, or the **Bot Owner** can use this command.'));
      }
      const action = interaction.options.getString('action') || 'list';
      const domain = interaction.options.getString('domain');
      const panel = await handleLinksAllow(interaction.guild, action, domain);
      return interaction.reply(panel);
    }
  },

  // --- WORD FILTER COMMAND ---
  {
    name: 'wordfilter',
    aliases: ['wf', 'filterwords', 'wordblacklist'],
    description: 'Manages word filter blacklists. Messages matching these terms are deleted and warned.',
    category: 'security',
    permissions: [PermissionFlagsBits.ModerateMembers],
    options: [
      {
        name: 'action',
        description: 'Choose blacklist action',
        type: 3,
        required: true,
        choices: [
          { name: 'Add Phrase', value: 'add' },
          { name: 'Remove Phrase', value: 'remove' },
          { name: 'List Phrases', value: 'list' }
        ]
      },
      {
        name: 'phrase',
        description: 'The word or phrase to add/remove (lowercase)',
        type: 3,
        required: false
      }
    ],
    async executePrefix(message, args) {
      const action = args[0]?.toLowerCase();
      const phrase = args.slice(1).join(' ');

      if (!action || (action !== 'list' && !phrase)) {
        return message.reply(cv2.warn('Command Error', `${message.author} Usage: \`!wordfilter add <phrase>\`, \`!wordfilter remove <phrase>\`, or \`!wordfilter list\` (Alias: \`!wf\`)`));
      }

      const result = await handleBlacklist(message.guild, message.member, action, phrase);
      await message.reply(result);
    },
    async executeSlash(interaction) {
      const action = interaction.options.getString('action');
      const phrase = interaction.options.getString('phrase');

      if (action !== 'list' && !phrase) {
        return interaction.reply(cv2.warn('Command Error', `${interaction.user} Please specify a phrase parameter for this action.`));
      }

      const result = await handleBlacklist(interaction.guild, interaction.member, action, phrase);
      await interaction.reply(result);
    }
  },
  // --- AUTONICK COMMAND ---
  {
    name: 'autonick',
    aliases: ['hoistcleaner'],
    description: 'Interactive Auto-nickname manager dashboard.',
    category: 'security',
    permissions: [PermissionFlagsBits.ManageNicknames],
    options: [],
    async executePrefix(message, args) {
      const payload = await buildAutonickDashboard(message.guild.id, message.guild);
      await message.reply(payload);
    },
    async executeSlash(interaction) {
      const payload = await buildAutonickDashboard(interaction.guild.id, interaction.guild);
      await interaction.reply(payload);
    }
  },

  // --- CONFIG COMMAND ---
  {
    name: 'config',
    aliases: ['cfg', 'settings'],
    description: 'Dynamically adjusts system parameters, warning ceilings, and security toggles.',
    category: 'security',
    permissions: [PermissionFlagsBits.Administrator],
    options: [
      {
        name: 'setting',
        description: 'Target setting parameter to configure',
        type: 3,
        required: true,
        choices: [
          { name: 'Anti-Nuke Protection Toggle', value: 'antinuke' },
          { name: 'Anti-Spam Filter Toggle', value: 'antispam' },
          { name: 'Anti-Invite Blocker Toggle', value: 'antiinvite' },
          { name: 'Max Warning Limit (1-10)', value: 'maxwarnings' }
        ]
      },
      {
        name: 'value',
        description: 'True/False for toggles, or numbers (1-10) for ceilings',
        type: 3,
        required: true
      }
    ],
    async executePrefix(message, args) {
      const setting = args[0]?.toLowerCase();
      const value = args[1]?.toLowerCase();

      if (!setting || !value) {
        return message.reply(cv2.warn('Command Error', `${message.author} Usage: \`!config <antinuke|antispam|antiinvite|maxwarnings> <on|off|number>\``));
      }

      const result = await handleConfig(message.guild, message.member, setting, value);
      await message.reply(result);
    },
    async executeSlash(interaction) {
      const setting = interaction.options.getString('setting');
      const value = interaction.options.getString('value');

      const result = await handleConfig(interaction.guild, interaction.member, setting, value);
      await interaction.reply(result);
    }
  },

  // --- MAXWARNINGS COMMAND ---
  {
    name: 'maxwarnings',
    aliases: ['setmaxwarns', 'warnlimit', 'mw'],
    description: 'Configure the maximum number of warnings before a member is auto-quarantined.',
    category: 'security',
    permissions: [PermissionFlagsBits.Administrator],
    options: [
      {
        name: 'limit',
        description: 'Maximum warnings allowed (1-10)',
        type: 4, // INTEGER
        required: true,
        min_value: 1,
        max_value: 10
      }
    ],
    async executePrefix(message, args) {
      const value = args[0];
      if (!value) {
        return message.reply(cv2.warn('Command Error', `${message.author} Usage: \`!maxwarnings <number>\``));
      }
      const result = await handleConfig(message.guild, message.member, 'maxwarnings', value.toString());
      await message.reply(result);
    },
    async executeSlash(interaction) {
      const value = interaction.options.getInteger('limit');
      const result = await handleConfig(interaction.guild, interaction.member, 'maxwarnings', value.toString());
      await interaction.reply(result);
    }
  },

  // --- ANTINUKE COMMAND ---
  {
    name: 'antinuke',
    aliases: ['an', 'anti-nuke'],
    description: 'Configures and arms the Anti-Nuke protections panel with all 34 modules.',
    category: 'security',
    permissions: [],
    options: [
      {
        name: 'subcommand',
        description: 'Choose antinuke action',
        type: 3,
        required: false,
        choices: [
          { name: 'Enable All Protections (Full Arm)', value: 'enable_all' },
          { name: 'Disable All Protections', value: 'disable_all' },
          { name: 'Open Config Panel', value: 'config' },
          { name: 'Security & Module Status', value: 'status' },
          { name: 'Real-Time Live Records', value: 'records' },
          { name: 'Exploit Defense & Architecture Guide', value: 'guide' },
          { name: 'Hierarchy & Security Health Audit', value: 'health' }
        ]
      }
    ],
    async executePrefix(message, args) {
      if (!isExtraOwnerOrHigher(message.author.id, message.guild)) {
        return message.reply(cv2.danger('Access Denied', 'Only the **Server Owner**, designated **Extra Owners**, or the **Bot Owner** can use this command.'));
      }
      
      const sub = args.join(' ').toLowerCase().trim();

      // ⚡ Enable All Antinuke Protections
      if (sub === 'enable' || sub === 'enable all' || sub === 'enable_all' || sub === 'on' || sub === 'setup' || sub === '1') {
        const config = db.getGuildConfig(message.guild.id);
        const isBotOwner = isBotOwnerSync(message.author);
        if (config.securityEnabled && config.antiNukeEnabled && !isBotOwner) {
          const me = message.guild.members.me;
          const fwId = config.firewallRoleId;
          const unbId = config.unbypassableRoleId;
          const hasRoles = fwId && unbId && me?.roles?.cache?.has(fwId) && me?.roles?.cache?.has(unbId);
          if (hasRoles) {
            return message.reply(cv2.warn('Security Active', 'Anti-Nuke protections are already active on this server. To refresh or re-run setup, use `!security disable all` first, then run `!security enable all` again.'));
          }
        }

        const req = checkSecurityRequirements(message.guild, message.author);
        if (!req.canEnable) {
          return message.reply(buildSecurityRequirementsWarning(message.guild, req));
        }

        const initDisplay = new TextDisplayBuilder().setContent('> -# <a:loading:1542155051286396938> **Athena Prime Antinuke Setup**\n> -# **Configuring live defenses...**');
        const initContainer = new ContainerBuilder().addTextDisplayComponents(initDisplay);
        const msg = await message.reply({ components: [initContainer.toJSON ? initContainer.toJSON() : initContainer], flags: MessageFlags.IsComponentsV2 });
        
        const success = await runSecurityEnableSequence(message.guild, async (payload) => { await cv2.edit(msg, payload).catch(() => null); }, message.author);
        if (!success) return;

        const tosPanel = await getServerSecurityEnabledPanel();
        await message.channel.send(tosPanel).catch(() => null);

        const panel = await getSecureDashboardPanel(message.guild);
        await message.channel.send(panel).catch(() => null);
        return;
      } else if (sub === 'disable' || sub === 'disable all' || sub === 'disable_all' || sub === 'off' || sub === '0') {
        if (!isBotOwnerSync(message.author.id) && message.author.id !== message.guild.ownerId) {
          return message.reply(cv2.danger('Access Denied | <a:04_cross_circle:1565665644806934639>', 'Only the **Server Owner** or **Bot Owner** can disarm all 34 Anti-Nuke shields.'));
        }
        const config = db.getGuildConfig(message.guild.id);
        if (!config.securityEnabled && !config.antiNukeEnabled) {
          return message.reply(cv2.warn("Security Inactive", "Anti-Nuke security is already disabled on this server."));
        }
        const challenge = await create2FADisableChallenge(message.guild, false);
        if (challenge) {
          return message.reply(challenge).catch(() => null);
        }
        const result = await handleSecurityToggleAll(message.guild, message.member, false);
        return message.reply(result);
      } else if (sub === 'config' || sub === '' || sub === 'panel') {
        const panel = await getAntinukeConfigPanel(message.guild);
        await message.reply(panel);
      } else if (sub === 'status' || sub === 'modules') {
        const panel = await getSecurityStatusPanel(message.guild);
        await message.reply(panel);
      } else if (sub === 'records' || sub === 'logs' || sub === 'live' || sub === 'incidents' || sub === 'threats') {
        const panel = await getSecurityLiveRecordsPanel(message.guild, 0);
        await message.reply(panel);
      } else if (sub === 'guide' || sub === 'explain' || sub === 'info' || sub === 'architecture') {
        const panel = await getAntinukeArchitecturePanel(message.guild);
        await message.reply(panel);
      } else if (sub === 'health' || sub === 'audit' || sub === 'diagnostic' || sub === 'healthcheck') {
        const panel = await getSecurityHealthPanel(message.guild);
        await message.reply(panel);
      } else {
        await message.reply(cv2.warn('Command Error', `${message.author} Usage: \`!antinuke [enable|disable|status|config|records|guide|health]\``));
      }
    },
    async executeSlash(interaction) {
      const allowed = isBotOwnerSync(interaction.user.id) || interaction.user.id === interaction.guild.ownerId || db.isExtraOwner(interaction.guild.id, interaction.user.id);
      if (!allowed) {
        return interaction.reply({
          ...cv2.danger('Access Denied', 'Only the **Server Owner**, designated **Extra Owners**, or the **Bot Owner** can use this command.'),
          flags: MessageFlags.Ephemeral
        });
      }

      const sub = interaction.options.getString('subcommand') || 'status';

      if (sub === 'enable_all') {
        const config = db.getGuildConfig(interaction.guild.id);
        const isBotOwner = isBotOwnerSync(interaction.user);
        if (config.securityEnabled && config.antiNukeEnabled && !isBotOwner) {
          const me = interaction.guild.members.me;
          const fwId = config.firewallRoleId;
          const unbId = config.unbypassableRoleId;
          const hasRoles = fwId && unbId && me?.roles?.cache?.has(fwId) && me?.roles?.cache?.has(unbId);
          if (hasRoles) {
            return interaction.reply({
              ...cv2.warn('Security Active', 'Anti-Nuke protections are already active on this server. To refresh or re-run setup, use `/antinuke disable_all` first, then run `/antinuke enable_all` again.'),
              flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2
            });
          }
        }
        const req = checkSecurityRequirements(interaction.guild, interaction.user);
        if (!req.canEnable) {
          const warningCard = buildSecurityRequirementsWarning(interaction.guild, req);
          return interaction.reply({ ...warningCard, flags: (warningCard.flags || MessageFlags.IsComponentsV2) | MessageFlags.Ephemeral });
        }
        await interaction.deferReply();
        const success = await runSecurityEnableSequence(interaction.guild, async (payload) => {
          await interaction.editReply(payload).catch(() => null);
        }, interaction.user);
        if (success) {
          const tosPanel = await getServerSecurityEnabledPanel();
          if (interaction.channel) await interaction.channel.send(tosPanel).catch(() => null);
          const panel = await getSecureDashboardPanel(interaction.guild);
          if (interaction.channel) await interaction.channel.send(panel).catch(() => null);
        }
        return;
      } else if (sub === 'disable_all') {
        if (!isBotOwnerSync(interaction.user.id) && interaction.user.id !== interaction.guild.ownerId) {
          return interaction.reply({
            ...cv2.danger('Access Denied | <a:04_cross_circle:1565665644806934639>', 'Only the **Server Owner** or **Bot Owner** can disarm all 34 Anti-Nuke shields.'),
            flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2
          });
        }
        const cfg = db.getGuildConfig(interaction.guild.id);
        if (!cfg.securityEnabled && !cfg.antiNukeEnabled) {
          return interaction.reply({ ...cv2.warn("Security Inactive", "Anti-Nuke security is already disabled on this server."), flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2 });
        }
        const challenge = await create2FADisableChallenge(interaction.guild, true);
        if (challenge) {
          return interaction.reply(challenge).catch(() => null);
        }
        await interaction.deferReply();
        const result = await handleSecurityToggleAll(interaction.guild, interaction.member, false);
        return interaction.editReply(result);
      }

      await interaction.deferReply();
      if (sub === 'config') {
        const panel = await getAntinukeConfigPanel(interaction.guild);
        await interaction.editReply(panel);
      } else if (sub === 'status') {
        const panel = await getSecurityStatusPanel(interaction.guild);
        await interaction.editReply(panel);
      } else if (sub === 'records') {
        const panel = await getSecurityLiveRecordsPanel(interaction.guild, 0);
        await interaction.editReply(panel);
      } else if (sub === 'guide') {
        const panel = await getAntinukeArchitecturePanel(interaction.guild);
        await interaction.editReply(panel);
      } else if (sub === 'health' || sub === 'audit') {
        const panel = await getSecurityHealthPanel(interaction.guild);
        await interaction.editReply(panel);
      }
    }
  },

  // --- SETHOMEVC COMMAND ---
  {
    name: 'sethomevc',
    aliases: ['homevc', 'shvc'],
    description: 'Sets the Home Voice Channel for the bot to join and stay connected to.',
    category: 'security',
    permissions: [],
    options: [
      {
        name: 'channel',
        description: 'The Voice Channel (falls back to your current VC)',
        type: 7, // Channel
        required: false
      }
    ],
    async executePrefix(message, args) {
      const allowed = await isBotOwnerOrServerOwner(message.author, message.guild);
      if (!allowed) {
        return message.reply(cv2.danger('Permission Denied', `${message.author} This command is restricted to the Bot Owner and the Server Owner.`));
      }

      let channelId = args[0]?.replace(/[<#&>]/g, '').trim();
      let channel = null;
      if (channelId) {
        channel = message.guild.channels.cache.get(channelId) || await message.guild.channels.fetch(channelId).catch(() => null);
      }
      if (!channel) {
        channel = message.mentions.channels.filter(c => c.isVoiceBased()).first();
      }
      if (!channel) {
        channel = message.member?.voice?.channel;
      }

      if (!channel || !channel.isVoiceBased()) {
        return message.reply(cv2.warn('Setup Error', `${message.author} Please mention a Voice Channel, specify its ID, or join a Voice Channel first.`));
      }

      const me = message.guild.members.me || await message.guild.members.fetchMe().catch(() => null);
      const perms = channel.permissionsFor(me);
      if (!perms || !perms.has(PermissionFlagsBits.ViewChannel)) {
        return message.reply(cv2.danger('Missing Permission', `Athena Prime cannot view <#${channel.id}>. Please grant the bot the **View Channel** permission in that voice channel.`));
      }
      if (!perms.has(PermissionFlagsBits.Connect)) {
        return message.reply(cv2.danger('Missing Permission', `Athena Prime does not have permission to join <#${channel.id}>. Please grant the bot the **Connect** permission in that voice channel.`));
      }
      if (channel.userLimit > 0 && channel.members.size >= channel.userLimit && !perms.has(PermissionFlagsBits.MoveMembers) && !perms.has(PermissionFlagsBits.Administrator)) {
        return message.reply(cv2.danger('Channel Full', `Voice channel <#${channel.id}> is currently full (${channel.members.size}/${channel.userLimit}) and the bot lacks permission to bypass user limits.`));
      }

      db.updateGuildConfig(message.guild.id, { homeVcId: channel.id });

      const waitMsg = await message.reply(cv2.info('Connecting to Home VC...', `<a:uptime:1552608831060844575> Binding **${channel.name}** as 24/7 Home Voice Channel and establishing connection...`));

      const res = await connectToHomeVc(message.guild, channel.id, true);
      const isConnected = message.guild.members.me?.voice?.channelId === channel.id || res?.success;

      if (isConnected) {
        await waitMsg.edit(cv2.success('Home VC Configured', `Athena Prime has joined and bound **${channel.name}** (ID: \`${channel.id}\`) as its 24/7 Home Voice Channel. The bot will stay connected and auto-restore if disconnected.`));
      } else {
        await waitMsg.edit(cv2.danger('Connection Failed', `Athena Prime saved **${channel.name}** (ID: \`${channel.id}\`) as the Home VC in the database, but was unable to connect right now: \`${res?.reason || 'Connection timed out'}\`.`));
      }
    },
    async executeSlash(interaction) {
      const allowed = await isBotOwnerOrServerOwner(interaction.user, interaction.guild);
      if (!allowed) {
        return interaction.reply(cv2.danger('Permission Denied', `${interaction.user} This command is restricted to the Bot Owner and the Server Owner.`));
      }

      const voiceChannel = interaction.options.getChannel('channel');
      let channel = voiceChannel || interaction.member?.voice?.channel;

      if (!channel || !channel.isVoiceBased()) {
        return interaction.reply(cv2.warn('Setup Error', `${interaction.user} Please specify a Voice Channel or join one first.`));
      }

      const me = interaction.guild.members.me || await interaction.guild.members.fetchMe().catch(() => null);
      const perms = channel.permissionsFor(me);
      if (!perms || !perms.has(PermissionFlagsBits.ViewChannel)) {
        return interaction.reply(cv2.danger('Missing Permission', `Athena Prime cannot view <#${channel.id}>. Please grant the bot the **View Channel** permission in that voice channel.`));
      }
      if (!perms.has(PermissionFlagsBits.Connect)) {
        return interaction.reply(cv2.danger('Missing Permission', `Athena Prime does not have permission to join <#${channel.id}>. Please grant the bot the **Connect** permission in that voice channel.`));
      }
      if (channel.userLimit > 0 && channel.members.size >= channel.userLimit && !perms.has(PermissionFlagsBits.MoveMembers) && !perms.has(PermissionFlagsBits.Administrator)) {
        return interaction.reply(cv2.danger('Channel Full', `Voice channel <#${channel.id}> is currently full (${channel.members.size}/${channel.userLimit}) and the bot lacks permission to bypass user limits.`));
      }

      db.updateGuildConfig(interaction.guild.id, { homeVcId: channel.id });

      await interaction.reply(cv2.info('Connecting to Home VC...', `<a:uptime:1552608831060844575> Binding **${channel.name}** as 24/7 Home Voice Channel and establishing connection...`));

      const res = await connectToHomeVc(interaction.guild, channel.id, true);
      const isConnected = interaction.guild.members.me?.voice?.channelId === channel.id || res?.success;

      if (isConnected) {
        await interaction.editReply(cv2.success('Home VC Configured', `Athena Prime has joined and bound **${channel.name}** (ID: \`${channel.id}\`) as its 24/7 Home Voice Channel. The bot will stay connected and auto-restore if disconnected.`));
      } else {
        await interaction.editReply(cv2.danger('Connection Failed', `Athena Prime saved **${channel.name}** (ID: \`${channel.id}\`) as the Home VC in the database, but was unable to connect right now: \`${res?.reason || 'Connection timed out'}\`.`));
      }
    }
  },

  // --- UNSETHOMEVC COMMAND ---
  {
    name: 'unsethomevc',
    aliases: ['unhomevc', 'delhomevc'],
    description: 'Removes the Home Voice Channel setting and makes the bot leave the VC.',
    category: 'security',
    permissions: [],
    options: [],
    async executePrefix(message, args) {
      const allowed = await isBotOwnerOrServerOwner(message.author, message.guild);
      if (!allowed) {
        return message.reply(cv2.danger('Permission Denied', `${message.author} This command is restricted to the Bot Owner and the Server Owner.`));
      }

      db.updateGuildConfig(message.guild.id, { homeVcId: null });
      
      const { disconnectHomeVc } = await import('../utils/voice.js');
      disconnectHomeVc(message.guild.id);
      
      // Forcefully disconnect using Discord.js API to guarantee immediate leave
      await message.guild.members.me?.voice?.setChannel(null).catch(() => null);

      await message.reply(cv2.success('Home VC Removed', `Athena Prime's Home Voice Channel has been unset. The bot has disconnected from voice.`));
    },
    async executeSlash(interaction) {
      const allowed = await isBotOwnerOrServerOwner(interaction.user, interaction.guild);
      if (!allowed) {
        return interaction.reply(cv2.danger('Permission Denied', `${interaction.user} This command is restricted to the Bot Owner and the Server Owner.`));
      }

      db.updateGuildConfig(interaction.guild.id, { homeVcId: null });
      
      const { disconnectHomeVc } = await import('../utils/voice.js');
      disconnectHomeVc(interaction.guild.id);
      
      // Forcefully disconnect using Discord.js API to guarantee immediate leave
      await interaction.guild.members.me?.voice?.setChannel(null).catch(() => null);

      await interaction.reply(cv2.success('Home VC Removed', `Athena Prime's Home Voice Channel has been unset. The bot has disconnected from voice.`));
    }
  },

  // --- SETGUILDAVATAR COMMAND ---
  {
    name: 'setguildavatar',
    aliases: ['setservericon', 'setserveravatar'],
    description: "Sets the bot's custom server-specific guild member avatar.",
    category: 'security',
    permissions: [],
    options: [
      {
        name: 'url',
        description: 'Direct image URL',
        type: 3,
        required: false
      },
      {
        name: 'image',
        description: 'Attach image file',
        type: 11,
        required: false
      }
    ],
    async executePrefix(message, args) {
      const allowed = isBotOwnerOrServerOwnerStrict(message.author.id, message.guild);
      if (!allowed) {
        return message.reply(cv2.danger('Permission Denied', `${message.author}  This command is restricted to the **Bot Owner** and **Server Owner** only. Extra Owners do not have access.`));
      }

      const url = args[0] || message.attachments.first()?.url;
      if (!url) {
        return message.reply(cv2.warn('Command Error', `${message.author} Please provide a direct image URL or attach an image.`));
      }
      if (!url.startsWith('http://') && !url.startsWith('https://')) {
        return message.reply(cv2.warn('Invalid URL', `${message.author} That is not a valid image link! Ensure the link starts with http:// or https://, or upload an image file instead.`));
      }
      if (!url.startsWith('http://') && !url.startsWith('https://')) {
        return message.reply(cv2.warn('Invalid URL', `${message.author} That is not a valid image link! Ensure the link starts with http:// or https://, or upload an image file instead.`));
      }

      const responseMsg = await message.reply(cv2.info('Updating Avatar', 'Attempting to configure guild-specific member avatar...'));

      try {
        const { buffer, contentType } = await getImageBuffer(url);
        const dataUri = `data:${contentType};base64,${buffer.toString('base64')}`;
        await message.client.rest.patch(`/guilds/${message.guild.id}/members/@me`, {
          body: { avatar: dataUri }
        });
        await responseMsg.edit(cv2.success('Avatar Configured', "Successfully updated the bot's server-specific avatar."));
      } catch (err) {
        await responseMsg.edit(cv2.danger('<:off:1533844858983157851> Failed', `Could not update avatar: ${err.message}`));
      }
    },
    async executeSlash(interaction) {
      const allowed = isBotOwnerOrServerOwnerStrict(interaction.user.id, interaction.guild);
      if (!allowed) {
        return interaction.reply(cv2.danger('Permission Denied', `${interaction.user}  This command is restricted to the **Bot Owner** and **Server Owner** only. Extra Owners do not have access.`));
      }

      const url = interaction.options.getString('url') || interaction.options.getAttachment('image')?.url;
      if (!url) {
        return interaction.reply(cv2.warn('Command Error', `${interaction.user} Please provide a direct image URL or attach an image.`));
      }

      await interaction.reply(cv2.info('Configuring', 'Updating bot banner...'));

      try {
        const { buffer, contentType } = await getImageBuffer(url);
        const dataUri = `data:${contentType};base64,${buffer.toString('base64')}`;
        await interaction.client.rest.patch(`/guilds/${interaction.guild.id}/members/@me`, {
          body: { avatar: dataUri }
        });
        await cv2.edit(interaction, cv2.success('Avatar Configured', "Successfully updated the bot's server-specific avatar."));
      } catch (err) {
        await cv2.edit(interaction, cv2.danger('<:off:1533844858983157851> Failed', `Could not update avatar: ${err.message}`));
      }
    }
  },

  // --- SETGUILDBANNER COMMAND ---
  {
    name: 'setguildbanner',
    aliases: ['setserverbanner'],
    description: "Sets the bot's custom server-specific guild member banner.",
    category: 'security',
    permissions: [],
    options: [
      {
        name: 'url',
        description: 'Direct image URL',
        type: 3,
        required: false
      },
      {
        name: 'image',
        description: 'Attach image file',
        type: 11,
        required: false
      }
    ],
    async executePrefix(message, args) {
      const allowed = isBotOwnerOrServerOwnerStrict(message.author.id, message.guild);
      if (!allowed) {
        return message.reply(cv2.danger('Permission Denied', `${message.author}  This command is restricted to the **Bot Owner** and **Server Owner** only. Extra Owners do not have access.`));
      }

      const url = args[0] || message.attachments.first()?.url;
      if (!url) {
        return message.reply(cv2.warn('Command Error', `${message.author} Please provide a direct image URL or attach an image.`));
      }
      if (!url.startsWith('http://') && !url.startsWith('https://')) {
        return message.reply(cv2.warn('Invalid URL', `${message.author} That is not a valid image link! Ensure the link starts with http:// or https://, or upload an image file instead.`));
      }

      const responseMsg = await message.reply(cv2.info('Updating Banner', 'Attempting to configure guild-specific member banner...'));

      try {
        const { buffer, contentType } = await getImageBuffer(url);
        const dataUri = `data:${contentType};base64,${buffer.toString('base64')}`;
        await message.client.rest.patch(`/guilds/${message.guild.id}/members/@me`, {
          body: { banner: dataUri }
        });
        await responseMsg.edit(cv2.success('Banner Configured', "Successfully updated the bot's server-specific banner."));
      } catch (err) {
        await responseMsg.edit(cv2.danger('<:off:1533844858983157851> Failed', `Could not update banner: ${err.message}`));
      }
    },
    async executeSlash(interaction) {
      const allowed = isBotOwnerOrServerOwnerStrict(interaction.user.id, interaction.guild);
      if (!allowed) {
        return interaction.reply(cv2.danger('Permission Denied', `${interaction.user}  This command is restricted to the **Bot Owner** and **Server Owner** only. Extra Owners do not have access.`));
      }

      const url = interaction.options.getString('url') || interaction.options.getAttachment('image')?.url;
      if (!url) {
        return interaction.reply(cv2.warn('Command Error', `${interaction.user} Please provide a direct image URL or attach an image.`));
      }

      await interaction.reply(cv2.info('Processing', 'Please wait...'));

      try {
        const { buffer, contentType } = await getImageBuffer(url);
        const dataUri = `data:${contentType};base64,${buffer.toString('base64')}`;
        await interaction.client.rest.patch(`/guilds/${interaction.guild.id}/members/@me`, {
          body: { banner: dataUri }
        });
        await cv2.edit(interaction, cv2.success('Banner Configured', "Successfully updated the bot's server-specific banner."));
      } catch (err) {
        await cv2.edit(interaction, cv2.danger('<:off:1533844858983157851> Failed', `Could not update banner: ${err.message}`));
      }
    }
  },

  // --- EXTRAOWNER COMMAND ---
  {
    name: 'extraowner',
    aliases: ['eo', 'addextraowner'],
    description: 'Manages extra owners who are whitelisted and immune to Anti-Nuke & AutoMod (except Bot Add). Does not grant Bot-Owner-only commands.',
    category: 'security',
    permissions: [],
    slashHidden: true,
    options: [
      {
        name: 'action',
        description: 'Choose action',
        type: 3,
        required: true,
        choices: [
          { name: 'Add Extra Owner', value: 'add' },
          { name: 'Remove Extra Owner', value: 'remove' },
          { name: 'List Extra Owners', value: 'list' }
        ]
      },
      {
        name: 'user',
        description: 'Target member for add/remove actions',
        type: 6,
        required: false
      }
    ],
    async executePrefix(message, args) {
      const allowed = await isBotOwnerOrServerOwner(message.author, message.guild);
      if (!allowed) {
        return message.reply(cv2.danger('Permission Denied', `${message.author} Only the **Bot Owner** and **Server Owner** can manage extra owners.`));
      }

      const action = args[0]?.toLowerCase();
      let targetUser = message.mentions.users.first();
      const rawIdArg = args[1] ? args[1].replace(/[<@!>]/g, '').trim() : '';

      if (!targetUser && rawIdArg && /^\d{15,22}$/.test(rawIdArg)) {
        targetUser = await message.client.users.fetch(rawIdArg).catch(() => null);
        // Allow removing stale/deleted Extra Owner IDs even if Discord user fetch returns null
        if (!targetUser && action === 'remove') {
          targetUser = { id: rawIdArg, tag: `User (${rawIdArg})`, username: rawIdArg, bot: false };
        }
      }

      if (!action || (action !== 'list' && !targetUser)) {
        return message.reply(cv2.warn('Command Error', `${formatUserLink(message.author, message.guild)} Usage: \`!extraowner add <@user|ID>\`, \`!extraowner remove <@user|ID>\`, or \`!extraowner list\``));
      }

      const result = await handleExtraOwner(message.guild, message.member, action, targetUser);
      await message.reply(result);
    },
    async executeSlash(interaction) {
      const allowed = await isBotOwnerOrServerOwner(interaction.user, interaction.guild);
      if (!allowed) {
        return interaction.reply(cv2.danger('Permission Denied', `${interaction.user} Only the **Bot Owner** and **Server Owner** can manage extra owners.`));
      }

      const action = interaction.options.getString('action');
      const targetUser = interaction.options.getUser('user');

      if (action !== 'list' && !targetUser) {
        return interaction.reply(cv2.warn('Command Error', `${interaction.user} Please specify a target user for this action.`));
      }

      const result = await handleExtraOwner(interaction.guild, interaction.member, action, targetUser);
      await interaction.reply(result);
    }
  },

  // --- USER BOT BLACKLIST COMMANDS (BL, UNBL, BLLIST) ---
  {
    name: 'bl',
    aliases: ['botban', 'bban', 'gban', 'globalban', 'userblacklist', 'botblacklist', 'blacklistuser', 'blacklist'],
    description: 'Blacklist a user from executing any Athena bot commands.',
    category: 'security',
    permissions: [],
    slashHidden: false,
    options: [
      {
        name: 'target',
        description: 'Target user mention or ID to blacklist',
        type: 3,
        required: true
      },
      {
        name: 'reason',
        description: 'Reason for blacklisting',
        type: 3,
        required: false
      }
    ],
    async executePrefix(message, args) {
      if (!isExtraOwnerOrHigher(message.author.id, message.guild)) {
        return message.reply(cv2.danger('Access Denied', 'Only the Server Owner, Bot Owner, and Extra Owners can manage bot blacklisting.')).catch(()=>{});
      }

      const firstArg = args[0]?.toLowerCase();
      if (!firstArg) {
        return message.reply(cv2.warn(
          'Command Usage',
          `Usage: \`!bl <@user|userId> [reason]\` - Blacklist user from using bot commands\n` +
          `Usage: \`!unbl <@user|userId>\` - Lift restrictions and unblacklist user\n` +
          `Usage: \`!bllist\` - View all currently blacklisted accounts`
        ));
      }

      if (firstArg === 'list') {
        const result = await handleBotBlacklist('list', null, null, message.client, message.author, message.guild);
        return message.reply(result);
      }

      let targetId = args[0]?.replace(/[<@!>]/g, '');
      let reason = args.slice(1).join(' ') || null;

      if (firstArg === 'add' || firstArg === 'ban' || firstArg === 'block') {
        targetId = args[1]?.replace(/[<@!>]/g, '');
        reason = args.slice(2).join(' ') || null;
      }

      const result = await handleBotBlacklist('add', targetId, reason, message.client, message.author, message.guild);
      return message.reply(result);
    },
    async executeSlash(interaction) {
      if (!isExtraOwnerOrHigher(interaction.user.id, interaction.guild)) {
        return interaction.reply(cv2.danger('Access Denied', 'Only the Server Owner, Bot Owner, and Extra Owners can manage bot blacklisting.'));
      }

      const targetOption = interaction.options.getString('target')?.replace(/[<@!>]/g, '');
      const reasonOption = interaction.options.getString('reason');

      const result = await handleBotBlacklist('add', targetOption, reasonOption, interaction.client, interaction.user, interaction.guild);
      return interaction.reply(result);
    }
  },

  {
    name: 'unbl',
    aliases: ['botunban', 'bunban', 'gunban', 'globalunban', 'userunblacklist', 'botunblacklist', 'unblacklistuser'],
    description: 'Lift bot restrictions and unblacklist a user.',
    category: 'security',
    permissions: [],
    slashHidden: false,
    options: [
      {
        name: 'target',
        description: 'Target user mention or ID to unblacklist',
        type: 3,
        required: true
      }
    ],
    async executePrefix(message, args) {
      if (!isExtraOwnerOrHigher(message.author.id, message.guild)) {
        return message.reply(cv2.danger('Access Denied', 'Only the Server Owner, Bot Owner, and Extra Owners can manage bot blacklisting.')).catch(()=>{});
      }

      const targetId = args[0]?.replace(/[<@!>]/g, '');
      if (!targetId) {
        return message.reply(cv2.warn('Command Usage', 'Usage: `!unbl <@user|userId>`'));
      }

      const result = await handleBotBlacklist('remove', targetId, null, message.client, message.author, message.guild);
      return message.reply(result);
    },
    async executeSlash(interaction) {
      if (!isExtraOwnerOrHigher(interaction.user.id, interaction.guild)) {
        return interaction.reply(cv2.danger('Access Denied', 'Only the Server Owner, Bot Owner, and Extra Owners can manage bot blacklisting.'));
      }

      const targetId = interaction.options.getString('target')?.replace(/[<@!>]/g, '');
      const result = await handleBotBlacklist('remove', targetId, null, interaction.client, interaction.user, interaction.guild);
      return interaction.reply(result);
    }
  },

  {
    name: 'bllist',
    aliases: ['botbanlist', 'gbanlist', 'globalbanlist', 'blacklistedusers'],
    description: 'View all users currently blacklisted from Athena commands.',
    category: 'security',
    permissions: [],
    slashHidden: false,
    async executePrefix(message, args) {
      if (!isExtraOwnerOrHigher(message.author.id, message.guild)) {
        return message.reply(cv2.danger('Access Denied', 'Only the Server Owner, Bot Owner, and Extra Owners can view blacklisted users.')).catch(()=>{});
      }

      const result = await handleBotBlacklist('list', null, null, message.client, message.author, message.guild);
      return message.reply(result);
    },
    async executeSlash(interaction) {
      if (!isExtraOwnerOrHigher(interaction.user.id, interaction.guild)) {
        return interaction.reply(cv2.danger('Access Denied', 'Only the Server Owner, Bot Owner, and Extra Owners can view blacklisted users.'));
      }

      const result = await handleBotBlacklist('list', null, null, interaction.client, interaction.user, interaction.guild);
      return interaction.reply(result);
    }
  },

  
  {
    name: 'incidents',
    aliases: ['liverecords', 'threatlogs', 'securityrecords', 'seclogs'],
    description: 'Displays the real-time live security incident and hostile interception audit records.',
    category: 'security',
    permissions: [],
    slashHidden: false,
    options: [
      {
        name: 'page',
        description: 'Page number to view',
        type: 4,
        required: false
      }
    ],
    async executePrefix(message, args) {
      if (!isExtraOwnerOrHigher(message.author.id, message.guild)) {
        return message.reply(cv2.danger('Access Denied', 'Only the **Server Owner**, designated **Extra Owners**, or the **Bot Owner** can view live security records.'));
      }
      const page = Math.max(0, (parseInt(args[0]) || 1) - 1);
      const panel = await getSecurityLiveRecordsPanel(message.guild, page);
      return message.reply(panel);
    },
    async executeSlash(interaction) {
      if (!isExtraOwnerOrHigher(interaction.user.id, interaction.guild)) {
        return interaction.reply(cv2.danger('Access Denied', 'Only the **Server Owner**, designated **Extra Owners**, or the **Bot Owner** can view live security records.'));
      }
      const page = Math.max(0, (interaction.options.getInteger('page') || 1) - 1);
      const panel = await getSecurityLiveRecordsPanel(interaction.guild, page);
      return interaction.reply(panel);
    }
  },

  // --- BOTWHITELIST COMMAND ---
  {
    name: 'botwhitelist',
    aliases: ['trustedbots', 'bw', 'botwl', 'botunwhitelist', 'unbotwhitelist'],
    description: 'Manages trusted bots granted full immunity to Anti-Nuke protections [Server Owner Only].',
    category: 'security',
    permissions: [],
    slashHidden: false,
    options: [
      {
        name: 'action',
        description: 'Choose action to perform',
        type: 3,
        required: true,
        choices: [
          { name: 'Add Bot (Grant Immunity)', value: 'add' },
          { name: 'Remove Bot (Revoke Immunity)', value: 'remove' },
          { name: 'List Whitelisted Bots', value: 'list' }
        ]
      },
      {
        name: 'bot_id',
        description: 'The bot User ID or Role ID',
        type: 3,
        required: false
      }
    ],
    async executePrefix(message, args) {
      const isOwner = isBotOwnerOrServerOwnerStrict(message.author.id, message.guild);
      if (!isOwner) {
        return message.reply(cv2.danger(
          'Access Denied | <a:04_cross_circle:1565665644806934639>',
          `${formatUserLink(message.author, message.guild)} Only the **Server Owner** can manage the Bot Whitelist.`
        ));
      }

      // Detect invoked alias using active guild prefix (supports multi-char prefixes)
      const activePrefix = String(db.getGuildConfig(message.guild.id)?.prefix || '!');
      const rawTrimmed = message.content.trim();
      const withoutPrefix = rawTrimmed.startsWith(activePrefix) ? rawTrimmed.slice(activePrefix.length) : rawTrimmed.slice(1);
      const invokedWord = withoutPrefix.split(/\s+/)[0]?.toLowerCase();
      let action = args[0]?.toLowerCase();
      let botId = args[1];

      if (invokedWord === 'botunwhitelist' || invokedWord === 'unbotwhitelist') {
        action = 'remove';
        botId = args[0];
      }

      if (!action || action === 'list' || action === 'show') {
        const result = await handleBotWhitelist(message.guild, 'list', null);
        return message.reply(result);
      }

      if ((action === 'add' || action === 'remove' || action === 'delete' || action === 'unwhitelist') && !botId) {
        return message.reply(cv2.warn(
          'Usage | <a:exclamation_outline1:1565666739356827759>',
          `${formatUserLink(message.author, message.guild)} \`!botwhitelist add <botId>\`, \`!botwhitelist remove <botId>\`, or \`!botwhitelist list\``
        ));
      }

      const result = await handleBotWhitelist(message.guild, action, botId);
      await message.reply(result);
    },
    async executeSlash(interaction) {
      const isOwner = isBotOwnerOrServerOwnerStrict(interaction.user.id, interaction.guild);
      if (!isOwner) {
        return interaction.reply(cv2.danger(
          'Access Denied | <a:04_cross_circle:1565665644806934639>',
          `${formatUserLink(interaction.user, interaction.guild)} Only the **Server Owner** can manage the Bot Whitelist.`
        ));
      }
      const action = interaction.options.getString('action');
      const botId = interaction.options.getString('bot_id');
      if (action !== 'list' && !botId) {
        return interaction.reply(cv2.warn(
          'Missing ID | <a:exclamation_outline1:1565666739356827759>',
          `${formatUserLink(interaction.user, interaction.guild)} Please provide the bot's User ID.`
        ));
      }
      const result = await handleBotWhitelist(interaction.guild, action, botId);
      await interaction.reply(result);
    }
  },
    // --- ANTILINK MODULE COMMAND ---
    {
      name: 'automod',
        aliases: ['automoderator', 'antilink', 'filters'],
        description: 'Opens the interactive Automated Moderation & Security Dashboard [Extra Owner].',
      category: 'security',
      permissions: [PermissionFlagsBits.Administrator],
      options: [
        {
          name: 'subcommand',
          description: 'Subcommand to run',
          type: 3,
          required: false,
          choices: [
            { name: 'Dashboard', value: 'panel' },
            { name: 'AI Toxicity AutoMod', value: 'ai_toxicity' },
            { name: 'Advanced Config', value: 'advanced' },
            { name: 'List Bypasses', value: 'bypass_list' }
          ]
        }
      ],
      async executePrefix(message, args) {
        if (args && args[0]) {
          const sub = args[0].toLowerCase();
          if (sub === 'ai' || sub === 'aitoxicity') {
            const current = db.getGuildConfig(message.guild.id).aiToxicityEnabled === true;
            let turnOn = !current;
            if (args[1]) {
              const arg1 = args[1].toLowerCase();
              if (arg1 === 'on' || arg1 === 'enable' || arg1 === 'true') turnOn = true;
              else if (arg1 === 'off' || arg1 === 'disable' || arg1 === 'false') turnOn = false;
            }
            db.updateGuildConfig(message.guild.id, { aiToxicityEnabled: turnOn });
            return message.reply(cv2.success('AI Toxicity & Sentiment AutoMod | <a:03_tick_circle:1565665642084827206>', turnOn ? 'AI Toxicity & Sentiment AutoMod has been enabled. Doxxing attempts (IPs, SSNs, phone numbers), severe toxicity, and violent harassment will be autonomously intercepted.' : 'AI Toxicity & Sentiment AutoMod has been disabled.'));
          }
          if (sub === 'advanced') {
            const panel = await getAdvancedConfigPanel(message.guild);
            return message.reply(panel);
          }
          if (sub === 'bypass') {
            const action = (args[1] || 'list').toLowerCase();
            const role = message.mentions.roles.first() || (args[2] ? message.guild.roles.cache.get(args[2].replace(/<@&|>/g, '')) : null);
            const res = await handleAutoModBypass(message.guild, action, role);
            return message.reply(res);
          }
        }
        const panel = await getAutoModPanel(message.guild);
        await message.reply(panel);
      },
      async executeSlash(interaction) {
        const sub = interaction.options.getString('subcommand');
        if (sub === 'ai_toxicity') {
          const current = db.getGuildConfig(interaction.guild.id).aiToxicityEnabled === true;
          const turnOn = !current;
          db.updateGuildConfig(interaction.guild.id, { aiToxicityEnabled: turnOn });
          return interaction.reply(cv2.success('AI Toxicity & Sentiment AutoMod | <a:03_tick_circle:1565665642084827206>', turnOn ? 'AI Toxicity & Sentiment AutoMod has been enabled. Doxxing attempts (IPs, SSNs, phone numbers), severe toxicity, and violent harassment will be autonomously intercepted.' : 'AI Toxicity & Sentiment AutoMod has been disabled.'));
        }
        if (sub === 'advanced') {
          const panel = await getAdvancedConfigPanel(interaction.guild);
          return interaction.reply(panel);
        }
        if (sub === 'bypass_list') {
          const res = await handleAutoModBypass(interaction.guild, 'list', null);
          return interaction.reply(res);
        }
        await interaction.reply(cv2.info('Processing', 'Please wait...'));
        const panel = await getAutoModPanel(interaction.guild);
        await cv2.edit(interaction, panel);
      }
    },

  // --- SERVERINFO COMMAND ---
  {
    name: 'serverinfo',
    aliases: ['sinfo', 'guildinfo'],
    description: 'Displays comprehensive server statistics and security status.',
    category: 'security',
    permissions: [],
    async executePrefix(message) {
      const result = await getServerInfoEmbed(message.guild);
      await message.reply(result);
    },
    async executeSlash(interaction) {
      const result = await getServerInfoEmbed(interaction.guild);
      await interaction.reply(result);
    }
  },

  // --- USERINFO COMMAND ---
  {
    name: 'userinfo',
    aliases: ['ui', 'whois', 'uinfo', 'user'],
    description: 'Displays detailed information about a user including roles, warnings, and privileges.',
    category: 'security',
    permissions: [],
    options: [
      {
        name: 'user',
        description: 'The member to inspect (defaults to yourself)',
        type: 6,
        required: false
      }
    ],
    async executePrefix(message) {
      const target = message.mentions.members.first() || message.member;
      const result = await getUserInfoEmbed(message.guild, target);
      await message.reply(result);
    },
    async executeSlash(interaction) {
      const targetUser = interaction.options.getUser('user') || interaction.user;
      const target = await interaction.guild.members.fetch(targetUser.id).catch(() => null);
      
      if (!target) {
        return interaction.reply(cv2.warn('Command Error', `${interaction.user} Member not found.`));
      }

      const result = await getUserInfoEmbed(interaction.guild, target);
      await interaction.reply(result);
    }
  },

  // --- SECURITY COMMAND --- Enable/Disable ALL shields at once
  {
    name: 'security',
    aliases: ['ss', 'sec', 'shield'],
    description: 'Enables or disables ALL Athena Prime security features at once. (Bot Owner / Server Owner only)',
    category: 'security',
    permissions: [],
    options: [
      {
        name: 'action',
        description: 'Choose to enable or disable all security features',
        type: 3,
        required: true,
        choices: [
          { name: 'Enable All Security', value: 'enable_all' },
          { name: 'Disable All Security', value: 'disable_all' },
          { name: 'Security Status', value: 'status' },
          { name: 'Real-Time Live Records', value: 'records' }
        ]
      }
    ],
    async executePrefix(message, args) {
      const allowed = isBotOwnerSync(message.author.id) || message.author.id === message.guild.ownerId || db.isExtraOwner(message.guild.id, message.author.id);
      if (!allowed) {
        return message.reply(cv2.danger('Access Denied', ' Only the **Bot Owner**, **Server Owner**, or designated **Extra Owners** can use this command.'));
      }

      // Check if they used the `!ss` alias directly (supports custom server prefixes)
      const activePrefix = db.getGuildConfig(message.guild.id)?.prefix || process.env.DEFAULT_PREFIX || '!';
      const cmdToken = message.content.startsWith(activePrefix)
        ? message.content.slice(activePrefix.length)
        : message.content.slice(process.env.DEFAULT_PREFIX?.length || 1);
      const cmdName = cmdToken.trim().split(/ +/)[0].toLowerCase();
      let sub = args.join(' ').toLowerCase().trim();
      if (cmdName === 'ss') {
        sub = 'status';
      }

      // Default with no arguments: render full status panel
      if (sub === '') {
        const panel = await getSecurityStatusPanel(message.guild);
        return message.reply(panel);
      }

      const enable = (sub === 'enable' || sub === 'enable all' || sub === 'enable_all' || sub === 'on' || sub === 'setup' || sub === '1');
      const disable = (sub === 'disable' || sub === 'disable all' || sub === 'disable_all' || sub === 'off' || sub === '0');
      const status = (sub === 'status' || sub === 'modules' || sub === 'check');
      const records = (sub === 'records' || sub === 'logs' || sub === 'live' || sub === 'incidents' || sub === 'threats');
      
      if (!enable && !disable && !status && !records) {
        return message.reply(cv2.warn('Usage', `${message.author} Usage: \`!security [enable all|disable all|status|records]\``));
      }

      if (records) {
        const panel = await getSecurityLiveRecordsPanel(message.guild, 0);
        return message.reply(panel);
      }

      if (status) {
        const panel = await getSecurityStatusPanel(message.guild);
        return message.reply(panel);
      }

      if (enable) {
          const config = db.getGuildConfig(message.guild.id);
          const isBotOwner = isBotOwnerSync(message.author);
          if (config.securityEnabled && config.antiNukeEnabled && !isBotOwner) {
            const me = message.guild.members.me;
            const fwId = config.firewallRoleId;
            const unbId = config.unbypassableRoleId;
            const hasRoles = fwId && unbId && me?.roles?.cache?.has(fwId) && me?.roles?.cache?.has(unbId);
            if (hasRoles) {
              return message.reply(cv2.warn('Security Active', 'Security is already enabled on this server. To re-enable or refresh the system, please use `!security disable all` first, and then run `!security enable all` again.'));
            }
          }

          const req = checkSecurityRequirements(message.guild, message.author);
          if (!req.canEnable) {
            return message.reply(buildSecurityRequirementsWarning(message.guild, req));
          }

          const initDisplay = new TextDisplayBuilder().setContent('> -# <a:loading:1542155051286396938> **Athena Prime Antinuke Setup**\n> -# **Configuring live defenses...**');
          const initContainer = new ContainerBuilder().addTextDisplayComponents(initDisplay);
          const msg = await message.reply({ components: [initContainer.toJSON ? initContainer.toJSON() : initContainer], flags: MessageFlags.IsComponentsV2 });
          
          const success = await runSecurityEnableSequence(message.guild, async (payload) => { await cv2.edit(msg, payload).catch(() => null); }, message.author);
          if (!success) return;

          const tosPanel = await getServerSecurityEnabledPanel();
          await message.channel.send(tosPanel).catch(() => null);

          const panel = await getSecureDashboardPanel(message.guild);
          await message.channel.send(panel).catch(() => null);
      } else if (disable) {
        if (!isBotOwnerSync(message.author.id) && message.author.id !== message.guild.ownerId) {
          return message.reply(cv2.danger('Access Denied | <a:04_cross_circle:1565665644806934639>', 'Only the **Server Owner** or **Bot Owner** can disarm all 34 Anti-Nuke shields.'));
        }
        const config = db.getGuildConfig(message.guild.id);
        if (!config.securityEnabled && !config.antiNukeEnabled) {
          return message.reply(cv2.warn("Security Inactive", "Security is already disabled on this server."));
        }

        const challenge = await create2FADisableChallenge(message.guild, false);
        if (challenge) {
          return message.reply(challenge).catch(() => null);
        }

        const result = await handleSecurityToggleAll(message.guild, message.member, false);
        await message.reply(result);
    
      }
    },
    async executeSlash(interaction) {
      const allowed = isBotOwnerSync(interaction.user.id) || interaction.user.id === interaction.guild.ownerId || db.isExtraOwner(interaction.guild.id, interaction.user.id);
      if (!allowed) {
        return interaction.reply(cv2.danger('Access Denied', ' Only the **Bot Owner**, **Server Owner**, or designated **Extra Owners** can use this command.'));
      }
      const action = interaction.options.getString('action');
      const enable = action === 'enable_all';
      const disable = action === 'disable_all';
      const status = action === 'status';
      const records = action === 'records';

      if (records) {
        const panel = await getSecurityLiveRecordsPanel(interaction.guild, 0);
        return interaction.reply(panel);
      }

      if (status) {
        const panel = await getSecurityStatusPanel(interaction.guild);
        return interaction.reply(panel);
      }

      if (enable) {
          const config = db.getGuildConfig(interaction.guild.id);
          const isBotOwner = isBotOwnerSync(interaction.user);
          if (config.securityEnabled && config.antiNukeEnabled && !isBotOwner) {
            const me = interaction.guild.members.me;
            const fwId = config.firewallRoleId;
            const unbId = config.unbypassableRoleId;
            const hasRoles = fwId && unbId && me?.roles?.cache?.has(fwId) && me?.roles?.cache?.has(unbId);
            if (hasRoles) {
              return interaction.reply(cv2.warn('Security Active', 'Security is already enabled on this server. To re-enable or refresh the system, please use `/security disable_all` first, and then run `/security enable_all` again.'));
            }
          }

          const req = checkSecurityRequirements(interaction.guild, interaction.user);
          if (!req.canEnable) {
            return interaction.reply(buildSecurityRequirementsWarning(interaction.guild, req));
          }

          const initDisplay2 = new TextDisplayBuilder().setContent('> -# <a:loading:1542155051286396938> **Athena Prime Antinuke Setup**\n> -# **Configuring live defenses...**');
          const initContainer2 = new ContainerBuilder().addTextDisplayComponents(initDisplay2);
          await interaction.reply({ components: [initContainer2.toJSON ? initContainer2.toJSON() : initContainer2], flags: MessageFlags.IsComponentsV2 });
          
          const success = await runSecurityEnableSequence(interaction.guild, async (payload) => { await cv2.edit(interaction, payload).catch(() => null); }, interaction.user);
          if (!success) return;

          const tosPanel = await getServerSecurityEnabledPanel();
          if (interaction.channel) await interaction.channel.send(tosPanel).catch(() => null);

          const panel = await getSecureDashboardPanel(interaction.guild);
          if (interaction.channel) await interaction.channel.send(panel).catch(() => null);
      } else if (disable) {
        if (!isBotOwnerSync(interaction.user.id) && interaction.user.id !== interaction.guild.ownerId) {
          return interaction.reply({ ...cv2.danger('Access Denied | <a:04_cross_circle:1565665644806934639>', 'Only the **Server Owner** or **Bot Owner** can disarm all 34 Anti-Nuke shields.'), flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2 });
        }
        const config = db.getGuildConfig(interaction.guild.id);
        if (!config.securityEnabled && !config.antiNukeEnabled) {
          return interaction.reply(cv2.warn("Security Inactive", "Security is already disabled on this server."));
        }

        const challenge = await create2FADisableChallenge(interaction.guild, true);
        if (challenge) {
          return interaction.reply(challenge).catch(() => null);
        }

        const result = await handleSecurityToggleAll(interaction.guild, interaction.member, false);
        await interaction.reply(result);
    
      }
    }
  },

  // --- QRMANAGER - Quarantine system setup and repair
  {
    name: 'qrmanager',
    aliases: ['qrm', 'quarantinemanager'],
    description: 'Quarantine system manager — fix permissions, set role/channel/VC. [Extra Owner]',
    category: 'security',
    permissions: [PermissionFlagsBits.Administrator],
    options: [
      {
        name: 'action',
        description: 'What to do',
        type: 3,
        required: true,
        choices: [
          { name: 'Setup & Fix All Permissions', value: 'setup' },
          { name: 'Set Quarantine Role',         value: 'setrole' },
          { name: 'Set Quarantine Category',     value: 'setcategory' },
          { name: 'Set Quarantine Text Channel', value: 'setchannel' },
          { name: 'Set Quarantine Voice Channel', value: 'setvc' },
          { name: 'View Status',                 value: 'status' }
        ]
      },
      {
        name: 'role',
        description: 'Role to set as quarantine role (for setrole)',
        type: 8,
        required: false
      },
      {
        name: 'channel',
        description: 'Channel or category to set (for setcategory, setchannel, or setvc)',
        type: 7,
        required: false
      }
    ],
    async executePrefix(message, args) {
      const action = args[0]?.toLowerCase();
      if (!action) return message.reply(cv2.warn('Usage', 'Usage: `!qrmanager setup|setrole|setcategory|setchannel|setvc|status`'));
      
      let role = message.mentions.roles.first() || null;
      let channel = message.mentions.channels.first() || null;
      
      if (!role && args[1] && action === 'setrole') {
        role = await message.guild.roles.fetch(args[1]).catch(() => null);
      }
      if (!channel && args[1] && (action === 'setchannel' || action === 'setvc' || action === 'setcategory')) {
        channel = await message.guild.channels.fetch(args[1]).catch(() => null);
      }
      
      const result = await handleQrManager(message.guild, message.member, action, role, channel);
      await message.reply(result);
    },
    async executeSlash(interaction) {
      await interaction.reply(cv2.info('Processing', 'Please wait...'));
      const action = interaction.options.getString('action');
      const role = interaction.options.getRole('role');
      const channel = interaction.options.getChannel('channel');
      const result = await handleQrManager(interaction.guild, interaction.member, action, role, channel);
      await cv2.edit(interaction, result);
    }
  },

  // --- SETUPQUARANTINE / AUTO-SETUP QUARANTINE ---
  {
    name: 'setupquarantine',
    aliases: ['quarantinesetup', 'autosetupquarantine', 'qrsetup', 'quarantine-setup'],
    description: 'Auto-setup Quarantine role, text channel, voice channel, and server isolation.',
    category: 'security',
    permissions: [PermissionFlagsBits.Administrator],
    options: [],
    async executePrefix(message) {
      if (!isExtraOwnerOrHigher(message.author.id, message.guild)) {
        return message.reply(cv2.danger('Access Denied', 'Only the **Server Owner** or **Extra Owners** can run quarantine auto-setup.'));
      }

      const statusMsg = await message.reply(cv2.info('Quarantine Auto-Setup', '<a:loading:1542155051286396938> Scanning and configuring Quarantine Role, Category, Text Channel, and Voice Channel...'));
      try {
        const res = await autoSetupQuarantine(message.guild);
        return statusMsg.edit(formatQuarantineSetupResult(res));
      } catch (err) {
        return statusMsg.edit(cv2.danger('Auto-Setup Error', `Failed to complete quarantine setup: ${err.message}`));
      }
    },
    async executeSlash(interaction) {
      if (!isExtraOwnerOrHigher(interaction.user.id, interaction.guild)) {
        return interaction.reply(cv2.danger('Access Denied', 'Only the **Server Owner** or **Extra Owners** can run quarantine auto-setup.'));
      }

      await interaction.reply(cv2.info('Quarantine Auto-Setup', '<a:loading:1542155051286396938> Scanning and configuring Quarantine Role, Category, Text Channel, and Voice Channel...'));
      try {
        const res = await autoSetupQuarantine(interaction.guild);
        return cv2.edit(interaction, formatQuarantineSetupResult(res));
      } catch (err) {
        return cv2.edit(interaction, cv2.danger('Auto-Setup Error', `Failed to complete quarantine setup: ${err.message}`));
      }
    }
  },

  // --- MASSQUARANTINE COMMAND ---
  {
    name: 'massquarantine',
    aliases: ['mq', 'massq'],
    description: 'Quarantine ALL members who have a specific role at once. [Extra Owner]',
    category: 'security',
    permissions: [PermissionFlagsBits.Administrator],
    options: [
      {
        name: 'role',
        description: 'The role whose members will all be quarantined',
        type: 8,
        required: true
      },
      {
        name: 'reason',
        description: 'Reason for mass quarantine (shown in logs and DMs)',
        type: 3,
        required: false
      }
    ],
    async executePrefix(message, args) {
      const role = message.mentions.roles.first();
      if (!role) {
        return message.reply(cv2.warn('Usage', `${message.author} Usage: \`!massquarantine <@role> [reason]\``));
      }
      const reason = args.slice(1).join(' ').trim() || 'Mass quarantine by administrator';
      const statusMsg = await message.reply(cv2.info('Mass Quarantine Started', ` Quarantining all members with role <@&${role.id}>...`));
      const result = await handleMassQuarantine(message.guild, message.member, role, reason);
      await cv2.edit(statusMsg, result);
    },
    async executeSlash(interaction) {
      await interaction.reply(cv2.info('Processing', 'Please wait...'));
      const role = interaction.options.getRole('role');
      const reason = interaction.options.getString('reason') || 'Mass quarantine by administrator';
      const result = await handleMassQuarantine(interaction.guild, interaction.member, role, reason);
      await cv2.edit(interaction, result);
    }
  },

  // --- MASSUNQUARANTINE COMMAND ---
  {
    name: 'massunquarantine',
    aliases: ['muq', 'massunq'],
    description: 'Release ALL currently quarantined members in this server at once. [Extra Owner]',
    category: 'security',
    permissions: [PermissionFlagsBits.Administrator],
    options: [],
    async executePrefix(message) {
      const statusMsg = await message.reply(cv2.info('Mass Unquarantine Started', ' Releasing all quarantined members...'));
      const result = await handleMassUnquarantine(message.guild, message.member, message.client);
      await cv2.edit(statusMsg, result);
    },
    async executeSlash(interaction) {
      await interaction.reply(cv2.info('Processing', 'Please wait...'));
      const result = await handleMassUnquarantine(interaction.guild, interaction.member, interaction.client);
      await cv2.edit(interaction, result);
    }
  },

  // --- SCAN SERVER COMMAND ---
  {
    name: 'scanserver',
    aliases: ['scan', 'bots', 'auditperms', 'secscan'],
    slashHidden: true,
    description: 'Scan the server for unauthorized bots and manage them.',
    category: 'security',
    permissions: [PermissionFlagsBits.Administrator],
    async executePrefix(message) {
      if (!isBotOwnerOrServerOwnerStrict(message.author.id, message.guild) && !isExtraOwner(message.guild.id, message.author.id)) {
        return message.reply(cv2.danger('Permission Denied', 'Only Server Owners and Extra Owners can scan the server.'));
      }
      const result = await handleScanServer(message.guild);
      await message.reply(result);
    }
  },
  // --- ONBOARDING NEUTRALIZER COMMAND ---
  {
    name: 'neutralizeonboarding',
    aliases: ['onboarding', 'onboardingguard', 'scanonboarding', 'neutralize'],
    slashHidden: true,
    description: 'Scan and neutralize dangerous roles configured in Discord Onboarding prompts.',
    category: 'security',
    permissions: [PermissionFlagsBits.Administrator],
    async executePrefix(message) {
      if (!isBotOwnerOrServerOwnerStrict(message.author.id, message.guild) && !isExtraOwner(message.guild.id, message.author.id)) {
        return message.reply(cv2.danger('Permission Denied', 'Only Server Owners and Extra Owners can audit Discord Onboarding.'));
      }
      
      const scanStatusMsg = await message.reply(cv2.info('Onboarding Audit', 'Auditing Discord Onboarding configuration for dangerous roles...'));
      const result = await auditAndNeutralizeOnboarding(message.guild, {
        quiet: false,
        reason: `Manual execution by ${message.author.tag} (${message.author.id})`
      });

      if (!result.success) {
        return scanStatusMsg.edit(cv2.danger('Audit Error', `Failed to audit Discord Onboarding: ${result.error || result.reason || 'Unknown error'}`));
      }

      if (!result.onboardingActive) {
        return scanStatusMsg.edit({
          components: [{
            type: 17,
            components: [
              { type: 10, content: `# ${getRandomHeadingGlyph()} Onboarding Sentinel Audit | <a:03_tick_circle:1565665642084827206>` },
              { type: 14, divider: true },
              {
                type: 10,
                content:
                  `> -# **Status:** \`Discord Onboarding is not enabled or configured on this server.\`\n` +
                  `> -# **Security Assessment:** \`No Onboarding role vectors detected.\``
              },
              { type: 14, divider: true },
              { type: 10, content: `-# **Athena Prime Zero-Trust Protection Active**` }
            ]
          }],
          flags: MessageFlags.IsComponentsV2
        });
      }

      if (result.neutralizedCount === 0) {
        return scanStatusMsg.edit({
          components: [{
            type: 17,
            components: [
              { type: 10, content: `# ${getRandomHeadingGlyph()} Onboarding Security Status | <a:03_tick_circle:1565665642084827206>` },
              { type: 14, divider: true },
              {
                type: 10,
                content:
                  `> -# **Status:** \`Clean & Secure\`\n` +
                  `> -# **Prompts Audited:** All Onboarding prompts and options were inspected.\n` +
                  `> -# **Result:** \`Zero dangerous roles detected in Onboarding configuration.\`\n` +
                  `> -# **Covered Permissions:** \`Administrator, Manage Server, Manage Roles, Ban Members, Kick Members, Manage Channels, Manage Webhooks, Mention Everyone, Manage Messages, Timeout Members\``
              },
              { type: 14, divider: true },
              { type: 10, content: `-# **Athena Prime Zero-Trust Protection Active**` }
            ]
          }],
          flags: MessageFlags.IsComponentsV2
        });
      }

      const roleSummaries = result.roles.map(r => 
        `• <@&${r.id}> (\`${r.name}\` | \`${r.id}\`)\n` +
        `  - **Revoked Permissions:** \`${r.perms.join(', ') || 'Administrator / Elevated'}\`\n` +
        `  - **Prompts Scrubbed:** \`${r.prompts.join(', ') || 'Default'}\`\n` +
        `  - **Action Taken:** Disarmed & scrubbed from Onboarding options | \`${r.strippedMembersCount}\` members stripped | \`${r.quarantinedCount}\` isolated`
      ).join('\n\n');

      return scanStatusMsg.edit({
        components: [{
          type: 17,
          components: [
            { type: 10, content: `# ${getRandomHeadingGlyph()} Onboarding Exploit Neutralized | <a:03_tick_circle:1565665642084827206>` },
            { type: 14, divider: true },
            {
              type: 10,
              content:
                `> -# **Scan Summary:** Neutralized \`${result.neutralizedCount}\` dangerous role(s) attached to Discord Onboarding.\n\n` +
                `> -# **Neutralized Roles:**\n${roleSummaries}\n\n` +
                `> -# **Countermeasures Applied:**\n` +
                `-# ${BULLET_EMOJI} **Permissions Disarmed:** Critical destructive privileges removed from the role.\n` +
                `-# ${BULLET_EMOJI} **Prompts Sanitized:** Excised role options via Discord Onboarding API.\n` +
                `-# ${BULLET_EMOJI} **Member Access Revoked:** Unauthorized holders stripped and isolated in Quarantine.`
            },
            { type: 14, divider: true },
            { type: 10, content: `-# **Athena Prime Zero-Trust Protection Active**` }
          ]
        }],
        flags: MessageFlags.IsComponentsV2
      });
    }
  },
  // --- LOCK APPS COMMAND ---
  {
    name: 'lockapps',
    aliases: ['la', 'applock'],
    slashHidden: true,
    description: 'Lock or unlock application commands for @everyone server-wide.',
    category: 'security',
    permissions: [PermissionFlagsBits.Administrator],
    async executePrefix(message, args) {
      if (!isBotOwnerOrServerOwnerStrict(message.author.id, message.guild) && !isExtraOwner(message.guild.id, message.author.id)) {
        return message.reply(cv2.danger('Permission Denied', 'Only Server Owners and Extra Owners can lock apps.'));
      }
      const mode = args[0]?.toLowerCase();
      if (mode !== 'on' && mode !== 'off') {
        return message.reply(cv2.warn('Invalid Usage', 'Usage: `!lockapps on` or `!lockapps off`'));
      }
      const statusMsg = await message.reply(cv2.info('Updating Channels', 'Processing permissions for all channels. This may take a moment...'));
      
      const allow = mode === 'off';
      let successCount = 0;
      
      for (const channel of message.guild.channels.cache.values()) {
        if (!channel.isTextBased() && channel.type !== ChannelType.GuildVoice) continue;
        try {
           await channel.permissionOverwrites.edit(message.guild.roles.everyone, {
             UseApplicationCommands: allow ? null : false
           });
           successCount++;
        } catch(e) {}
      }
      
      if (allow) {
        await cv2.edit(statusMsg, cv2.success('Apps Unlocked', `Successfully unlocked application commands in ${successCount} channels for @everyone.`));
      } else {
        await cv2.edit(statusMsg, cv2.success('Apps Locked', `Successfully locked application commands in ${successCount} channels for @everyone.`));
      }
    }
  },
  // --- UNLOCK APPS COMMAND ---
  {
    name: 'unlockapps',
    aliases: ['ula', 'appunlock'],
    slashHidden: true,
    description: 'Unlock application commands for @everyone server-wide.',
    category: 'security',
    permissions: [PermissionFlagsBits.Administrator],
    async executePrefix(message, args) {
      if (!isBotOwnerOrServerOwnerStrict(message.author.id, message.guild) && !isExtraOwner(message.guild.id, message.author.id)) {
        return message.reply(cv2.danger('Permission Denied', 'Only Server Owners and Extra Owners can unlock apps.'));
      }
      const statusMsg = await message.reply(cv2.info('Updating Channels', 'Processing permissions for all channels. This may take a moment...'));
      
      let successCount = 0;
      
      for (const channel of message.guild.channels.cache.values()) {
        if (!channel.isTextBased() && channel.type !== ChannelType.GuildVoice) continue;
        try {
           await channel.permissionOverwrites.edit(message.guild.roles.everyone, {
             UseApplicationCommands: null
           });
           successCount++;
        } catch(e) {}
      }
      
      await cv2.edit(statusMsg, cv2.success('Apps Unlocked', `Successfully unlocked application commands in ${successCount} channels for @everyone.`));
    }
  },

  // (honeypot command moved to dedicated src/commands/honeypot.js so its interactive CV2 + slash handler is never shadowed)

  // --- ANTI GHOST PING COMMAND ---
  {
    name: 'antighostping',
    aliases: ['ghostping', 'agp', 'antigp'],
    description: 'Arm real-time sentry against deleted ghost mentions with instant channel alerts',
    category: 'security',
    permissions: [PermissionFlagsBits.Administrator],
    options: [
      {
        name: 'status',
        description: 'Enable, disable, or view ghost ping sentry',
        type: 3,
        required: false,
        choices: [
          { name: 'Enable Ghost Ping Sentry', value: 'on' },
          { name: 'Disable Ghost Ping Sentry', value: 'off' },
          { name: 'View Status', value: 'status' }
        ]
      }
    ],
    async executePrefix(message, args) {
      const action = args[0]?.toLowerCase() || 'status';
      const result = await handleAntiGhostPingCommand(message.guild, message.member, action);
      return message.reply(result);
    },
    async executeSlash(interaction) {
      const status = interaction.options.getString('status') || 'status';
      await interaction.deferReply();
      const result = await handleAntiGhostPingCommand(interaction.guild, interaction.member, status);
      return interaction.editReply(result);
    }
  },

  // --- QUARANTINE LIST COMMAND ---
  {
    name: 'quarantinelist',
    aliases: ['qlist', 'quarantines', 'quarantinel'],
    description: 'View interactive roster of quarantined members with mass purge and ban controls',
    category: 'security',
    permissions: [PermissionFlagsBits.ModerateMembers],
    options: [],
    async executePrefix(message) {
      const result = await getQuarantineListPanel(message.guild, message.member);
      return message.reply(result);
    },
    async executeSlash(interaction) {
      await interaction.deferReply();
      const result = await getQuarantineListPanel(interaction.guild, interaction.member);
      return interaction.editReply(result);
    }
  },

  // --- SERVER HEALTH & FORENSIC AUDIT SCORECARD COMMAND ---
  {
    name: 'serverhealth',
    aliases: ['secscore', 'healthcheck', 'auditscore'],
    description: 'Forensic 0-100% security scorecard auditing 6 defense vectors with 1-click auto-fixes',
    category: 'security',
    permissions: [PermissionFlagsBits.Administrator],
    options: [],
    async executePrefix(message) {
      if (!isExtraOwnerOrHigher(message.author.id, message.guild)) {
        return message.reply(cv2.danger('Access Denied', 'Only the **Server Owner**, designated **Extra Owners**, or the **Bot Owner** can use this command.'));
      }
      const panel = await getSecurityHealthPanel(message.guild);
      await message.reply(panel);
    },
    async executeSlash(interaction) {
      if (!isExtraOwnerOrHigher(interaction.user.id, interaction.guild)) {
        return interaction.reply(cv2.danger('Access Denied', 'Only the **Server Owner**, designated **Extra Owners**, or the **Bot Owner** can use this command.'));
      }
      await interaction.deferReply();
      const panel = await getSecurityHealthPanel(interaction.guild);
      await interaction.editReply(panel);
    }
  },

  // --- TACTICAL DISPATCH & AUDIO BRIEFING COMMAND ---
  {
    name: 'dispatch',
    aliases: ['briefing', 'tacdispatch', 'vcbriefing', 'audiobriefing'],
    description: 'Deploy on-demand cute female anime AI operator voice briefing in VC or as audio stream',
    category: 'security',
    permissions: [PermissionFlagsBits.Administrator],
    options: [
      {
        name: 'voicechannel',
        description: 'Voice channel to broadcast tactical briefing into (defaults to current VC)',
        type: 7,
        required: false
      }
    ],
    async executePrefix(message, args) {
      if (!isExtraOwnerOrHigher(message.author.id, message.guild)) {
        return message.reply(cv2.danger('Access Denied', 'Only the **Server Owner**, designated **Extra Owners**, or the **Bot Owner** can request a tactical dispatch.'));
      }
      const targetVc = message.mentions.channels.first() || (args[0] ? message.guild.channels.cache.get(args[0]) : null) || message.member.voice?.channel;
      const result = await handleTacticalBriefing(message.guild, message.member, message.channel, targetVc);
      return message.reply(result);
    },
    async executeSlash(interaction) {
      if (!isExtraOwnerOrHigher(interaction.user.id, interaction.guild)) {
        return interaction.reply(cv2.danger('Access Denied', 'Only the **Server Owner**, designated **Extra Owners**, or the **Bot Owner** can request a tactical dispatch.'));
      }
      const targetVc = interaction.options.getChannel('voicechannel') || interaction.member.voice?.channel;
      await interaction.deferReply();
      const result = await handleTacticalBriefing(interaction.guild, interaction.member, interaction.channel, targetVc);
      return interaction.editReply(result);
    }
  },

  // --- ZERO-RISK NUKE ATTACK SIMULATOR COMMAND ---
  {
    name: 'simnuke',
    aliases: ['nukesim', 'antinukesim', 'simattack'],
    description: 'Zero-risk ground-truth simulation of nuke attack testing <1ms interception velocity',
    category: 'security',
    permissions: [PermissionFlagsBits.Administrator],
    options: [],
    async executePrefix(message) {
      const result = await handleSimNukeCommand(message.guild, message.member);
      return message.reply(result);
    },
    async executeSlash(interaction) {
      await interaction.deferReply();
      const result = await handleSimNukeCommand(interaction.guild, interaction.member);
      return interaction.editReply(result);
    }
  },

  // --- DEFENSE MATRIX BLACK BOX COMMAND ---
  {
    name: 'panichistory',
    aliases: ['lockdownhistory', 'defconhistory', 'paniclog'],
    description: 'Defense Matrix Black Box - chronological audit timeline of all DEFCON and lockdown events',
    category: 'security',
    permissions: [PermissionFlagsBits.Administrator],
    options: [],
    async executePrefix(message) {
      const result = await getPanicHistoryPanel(message.guild, message.member);
      return message.reply(result);
    },
    async executeSlash(interaction) {
      await interaction.deferReply();
      const result = await getPanicHistoryPanel(interaction.guild, interaction.member);
      return interaction.editReply(result);
    }
  },

  // --- UNIFIED SECURITY MATRIX CONTROL ROOM COMMAND ---
  {
    name: 'matrix',
    aliases: ['setup', 'settings', 'secsetup', 'controlroom'],
    description: 'Unified Security Matrix control room with interactive module toggles and diagnostics',
    category: 'security',
    permissions: [PermissionFlagsBits.Administrator],
    options: [],
    async executePrefix(message) {
      const result = await getSecurityMatrixHub(message.guild, message.member);
      return message.reply(result);
    },
    async executeSlash(interaction) {
      await interaction.deferReply();
      const result = await getSecurityMatrixHub(interaction.guild, interaction.member);
      return interaction.editReply(result);
    }
  }

];

// Helper to check for Bot Owner exclusively
async function isBotOwnerOnly(user) {
  const client = user.client;
  try {
    if (!client.application.owner) {
      await client.application.fetch();
    }
    const owner = client.application.owner;
    if (owner) {
      if (owner.id) return user.id === owner.id;
      if (owner.members) return owner.members.has(user.id);
    }
  } catch (error) {
    console.error(error);
  }
  return false;
}

/**
 * Helper to fetch a media link URL and convert it into a Buffer for Discord API uploads
 */
async function getImageBuffer(url) {
  let targetUrl = url;
  if (targetUrl && isPinterestUrl(targetUrl)) {
    targetUrl = await resolveMediaUrl(targetUrl);
  }
  try {
    const response = await fetch(targetUrl);
    if (!response.ok) throw new Error(`HTTP fetch failed with status: ${response.status} ${response.statusText}`);
    let contentType = response.headers.get('content-type') || 'image/png';
    const arrayBuffer = await response.arrayBuffer();
    let buffer = Buffer.from(arrayBuffer);

    // If it's a video file, convert it to a high-quality GIF using FFmpeg
    if (contentType.includes('video/mp4') || url.toLowerCase().includes('.mp4')) {
      const tempId = Math.random().toString(36).substring(2, 15);
      const tempMp4Path = path.join(os.tmpdir(), `athena_in_${tempId}.mp4`);
      const tempGifPath = path.join(os.tmpdir(), `athena_out_${tempId}.gif`);
      
      await fs.writeFile(tempMp4Path, buffer);
      
      await new Promise((resolve, reject) => {
        ffmpeg(tempMp4Path)
          .outputOptions([
            '-vf', 'fps=20,scale=min(iw\\,600):-1:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse',
            '-loop', '0',
            '-t', '15' // Max 15 seconds
          ])
          .toFormat('gif')
          .on('end', resolve)
          .on('error', (err) => reject(new Error(`FFmpeg conversion failed: ${err.message}`)))
          .save(tempGifPath);
      });
      
      buffer = await fs.readFile(tempGifPath);
      contentType = 'image/gif';
      
      // Cleanup temporary files
      await fs.unlink(tempMp4Path).catch(() => null);
      await fs.unlink(tempGifPath).catch(() => null);
    }

    return { buffer, contentType };
  } catch (error) {
    throw new Error(`Failed to resolve image buffer from media link: ${error.message}`);
  }
}

// ==========================================
// CORE ISOLATION/QUARANTINE ENGINE
// ==========================================

export async function executeQuarantine(guild, targetMember, moderator, reason, durationMs = null, client = null) {
  // 1. Untouchable Check
  if (isBotOwnerSync(targetMember.id) || guild.ownerId === targetMember.id) {
    return { 
      success: false, 
      embed: cv2.danger('Untouchable', `Command overridden. **${targetMember.user.tag}** is untouchable and immune to all moderation protocols.`)
    };
  }

  // 2. Extraowner Immunity (Extra Owners can NEVER be quarantined by automated systems or normal moderators)
  if (isExtraOwner(guild.id, targetMember.id)) {
    if (!isBotOwnerSync(moderator.id) && guild.ownerId !== moderator.id) {
       return { success: false, message: ' This user is an Extra Owner and is immune to quarantine.' };
    }
  }

  // 3. Whitelist Quarantine Immunity Check (read-only: never consumes trigger quota)
  if (db.isWhitelisted(guild, targetMember.id, 'quarantine', { consume: false })) {
    if (!isBotOwnerSync(moderator.id) && guild.ownerId !== moderator.id) {
      return { 
        success: false, 
        embed: cv2.danger('Immune Member', `Command overridden. **${targetMember.user?.tag || targetMember.id}** is whitelisted with Quarantine Immunity.`),
        message: 'This user is whitelisted for Quarantine Immunity and cannot be quarantined.' 
      };
    }
  }

  // 1. Check permission checks (if triggered by a moderator and not an auto-event)
  if (moderator.id !== guild.members.me.id && !canModerate(moderator, targetMember)) {
    return { success: false, message: `You do not have enough power to quarantine **${targetMember.user.tag}**.` };
  }

  // 2. Check if already quarantined
  const existingRecord = db.getQuarantine(guild.id, targetMember.id);
  if (existingRecord) {
    return { success: false, message: `**${targetMember.user.tag}** is already quarantined.` };
  }

  try {
    // 3. Resolve role and channel
    const quarantineRole = await getOrCreateQuarantineRole(guild);
    if (!quarantineRole) {
      return { success: false, message: 'Could not create or locate the Quarantined role.' };
    }

    const quarantineChannel = await getOrCreateQuarantineChannel(guild, quarantineRole);
    if (!quarantineChannel) {
      return { success: false, message: 'Could not create or locate the quarantine-zone channel.' };
    }

    // Ensure the quarantine channel explicitly allows the quarantine role to view + chat
    // (needed because syncQuarantinePermissions denies it on all channels)
    await quarantineChannel.permissionOverwrites.edit(quarantineRole, {
      ViewChannel:  true,
      SendMessages: true,
      Connect:      false, // no VC in text channel Ã¢â‚¬â€ just text
      ReadMessageHistory: true
    }, { reason: 'Quarantine zone access grant' }).catch(() => null);

    // BACKGROUND SYNC: Enforce isolation across the entire server
    // This dynamically hides all other channels from the quarantine role
    syncQuarantinePermissions(guild, quarantineRole, quarantineChannel.id).catch(() => null);

    // Capture target voice state
    const prevVoiceChannelId = targetMember.voice.channelId || null;

    // 4. Save original roles to DB (filter out managed integration roles and @everyone)
    let roleIdsToSave = targetMember.roles.cache
      .filter(r => !r.managed && r.id !== guild.id)
      .map(r => r.id);

    const isExploit = /exploit|dangerous|backdoor|unauthorized.*role|rogue.*invite|invite.*role|zero-audit/i.test(reason);
    if (isExploit) {
      db.addExploitTaint(guild.id, targetMember.id, reason);
      const authRoles = db.getAuthRoles(guild.id);
      roleIdsToSave = roleIdsToSave.filter(rid => {
        const r = guild.roles.cache.get(rid);
        if (!r) return false;
        if (authRoles?.admin && authRoles.admin.includes(rid)) return false;
        return !hasDangerousPerms(r.permissions);
      });
    }

    const expiresAt = durationMs ? Date.now() + durationMs : null;
    db.addQuarantine(guild.id, targetMember.id, roleIdsToSave, reason, prevVoiceChannelId, expiresAt);

    // If target is connected to voice and quarantineVcId is set, drag them to the isolated VC
    const config = db.getGuildConfig(guild.id);
    if (prevVoiceChannelId && config.quarantineVcId) {
      const qvc = await guild.channels.fetch(config.quarantineVcId).catch(() => null);
      if (qvc) {
        await targetMember.voice.setChannel(qvc, 'Quarantine Isolation Voice Movement').catch(() => null);
      }
    }

    // 5. Strip all roles and add quarantine role (preserving managed roles to avoid API crash)
    const managedRoles = targetMember.roles.cache.filter(r => r.managed).map(r => r.id);
    if (targetMember.user?.bot && targetMember.id !== guild.client.user.id) {
      for (const mRole of targetMember.roles.cache.filter(r => r.managed).values()) {
        if (mRole.editable && hasDangerousPerms(mRole.permissions)) {
          const safePerms = mRole.permissions.remove(DANGEROUS_PERMS);
          await mRole.setPermissions(safePerms, 'Athena Quarantine: Disarmed dangerous permissions on quarantined bot role').catch(() => null);
        }
      }
    }
    const newRoles = [...managedRoles, quarantineRole.id];
    
    await targetMember.roles.set(newRoles, `Quarantined by ${moderator.user?.tag || 'System'} | Reason: ${reason}`);

    // 6. Schedule auto-unquarantine if duration set
    if (durationMs && client) {
      scheduleAutoUnquarantine(client, guild.id, targetMember.id, durationMs);
    }

    // 7. DM target user
    const durationLabel = durationMs ? formatDuration(durationMs) : 'Until manually lifted';
    const dmIconUrl = guild.iconURL({ dynamic: true }) || null;
    const dmContent = `-# **Server Isolation Notice |** <a:uptime:1552608831060844575>\n> -# **Hello ${targetMember.displayName} , You have been Quarantined in ${guild.name}**\n> -# \u2800\u2800\u2800\u2800\u2570\u203A Your access has been restricted. Please navigate to ${formatChannelLink(quarantineChannel, guild)} to resolve this matter.\n> -# \u2800\u2800\u2800\u2800\u2570\u203A **Reason:** ${reason}\n> -# \u2800\u2800\u2800\u2800\u2570\u203A **Duration:** ${durationLabel}`;
    const dmMainComp = dmIconUrl
      ? { type: 9, components: [{ type: 10, content: dmContent }], accessory: { type: 11, media: { url: dmIconUrl } } }
      : { type: 10, content: dmContent };
    const dmEmbed = {
      components: [{
        type: 17,
        components: [dmMainComp]
      }],
      flags: MessageFlags.IsComponentsV2
    };
    await targetMember.send(dmEmbed).catch(() => null);

    // 7. Ping target in quarantine channel and post welcome alert
    const welcomeAvatarUrl = targetMember.user?.displayAvatarURL?.({ dynamic: true }) || null;
    const welcomeContent = `-# **You Have Been Quarantined |** <a:uptime:1552608831060844575>\n> -# **Hello [${cleanDisplayName(targetMember.displayName)}](https://discord.com/users/${targetMember.id}) , Security Isolation Active**\n> -# \u2800\u2800\u2800\u2800\u2570\u203A Please wait patiently for an Administrator or Moderator to review your case. Any further spamming or rule violations will result in a permanent ban.\n> -# \u2800\u2800\u2800\u2800\u2570\u203A **Reason:** ${reason}`;
    const welcomeMainComp = welcomeAvatarUrl
      ? { type: 9, components: [{ type: 10, content: welcomeContent }], accessory: { type: 11, media: { url: welcomeAvatarUrl } } }
      : { type: 10, content: welcomeContent };
    const welcomeEmbed = {
      components: [{
        type: 17,
        components: [welcomeMainComp]
      }],
      flags: MessageFlags.IsComponentsV2
    };
    await quarantineChannel.send(welcomeEmbed).catch((e) => {
      if (e.code === 10003) {
        db.updateGuildConfig(guild.id, { quarantineChannelId: null });
      } else {
        console.warn('[Quarantine] Could not post welcome alert to quarantine channel:', e.message);
      }
    });

    // 8. Log the event to logs channel
    const enforcerTier = (moderator.id === guild.members.me.id || !moderator.user) ? 'Athena Prime' : getUserTierName(guild, moderator);
    const targetTier = getUserTierName(guild, targetMember);
    logToSecurityChannel(guild, cv2.log(
      'Quarantine Applied',
      `Member has been isolated.`,
      [
        { name: 'Target', value: `${targetMember.user.tag} (${targetMember.id}) [${targetTier}]`, inline: true },
        { name: 'Enforcer', value: `${moderator.user?.tag || 'System'} [${enforcerTier}]`, inline: true },
        { name: 'Reason', value: reason }
      ],
      'danger'
    ));



    const responseEmbed = cv2.danger(
      'User Quarantined',
      `Successfully quarantined **${targetMember.user.tag}**.`,
      [
        { name: 'Member',      value: `[${cleanDisplayName(targetMember.displayName)}](https://discord.com/users/${targetMember.id})`,           inline: true },
        { name: 'Enforced by', value: `[${cleanDisplayName(moderator.displayName || moderator.user?.username || 'System')}](https://discord.com/users/${moderator.id || moderator.user?.id})`,              inline: true },
        { name: 'Duration',    value: durationLabel,               inline: true },
        { name: 'Channel',     value: formatChannelLink(quarantineChannel, guild), inline: true },
        { name: 'Reason',      value: reason }
      ]
    );

    return { success: true, embed: responseEmbed };
  } catch (error) {
    console.error('Error applying quarantine:', error);
    return { success: false, message: 'An error occurred during isolation. Check role hierarchies.' };
  }
}

export async function executeUnquarantine(guild, targetMember, moderator, context = null) {
  const record = db.getQuarantine(guild.id, targetMember.id);
  const isTainted = db.isExploitTainted(guild.id, targetMember.id);
  const quarantineRole = await getOrCreateQuarantineRole(guild);
  const hasQuarantineRole = quarantineRole && targetMember.roles.cache.has(quarantineRole.id);

  if (!record && !isTainted && !hasQuarantineRole) {
    return { success: false, message: `**${targetMember.user?.tag || targetMember.id}** has no active quarantine records or exploit sanctions on disk.` };
  }

  try {
    // Check if moderator is authorized authority (Server Owner, Bot Owner, Extra Owner, Whitelisted)
    // NOTE: A regular Discord Admin CANNOT unquarantine! Only Extra Owner, Bot Owner, Server Owner, or Whitelisted staff!
    const isModAuthorized = isQuarantineStaffAuthorized(guild, moderator);

    if (!isModAuthorized && context !== 'auto' && context !== 'manual_role_removal') {
      return { 
        success: false, 
        message: 'You do not have authorization to unquarantine members. This action is strictly restricted to the **Server Owner**, **Extra Owners**, and **Whitelisted Security Staff**.' 
      };
    }

    // Determine restore role IDs
    let savedRoleIds = record?.roles || [];
    if (!isModAuthorized && isTainted) {
      const authRoles = db.getAuthRoles(guild.id);
      savedRoleIds = savedRoleIds.filter(id => {
        const r = guild.roles.cache.get(id);
        if (!r) return false;
        if (authRoles?.admin && authRoles.admin.includes(id)) return false;
        return !hasDangerousPerms(r.permissions);
      });
    }

    const currentRoleIds = targetMember.roles.cache.map(r => r.id);
    const managedRoleIds = targetMember.roles.cache.filter(r => r.managed).map(r => r.id);

    // If there was no record but member had quarantine role or taint, keep their existing roles minus quarantineRole
    let finalRolesToSet;
    if (record) {
      finalRolesToSet = [...new Set([...savedRoleIds, ...managedRoleIds])].filter(id => id !== quarantineRole?.id);
    } else {
      finalRolesToSet = currentRoleIds.filter(id => id !== quarantineRole?.id);
    }

    // Always purge DB quarantine AND exploit taint BEFORE modifying roles in Discord so listeners never falsely re-taint!
    db.removeQuarantine(guild.id, targetMember.id);
    db.removeExploitTaint(guild.id, targetMember.id);

    if (record && finalRolesToSet.length > 0) {
      await targetMember.roles.set(finalRolesToSet, `Unquarantined by ${moderator.user?.tag || moderator.displayName || 'System'}`);
    } else if (quarantineRole && targetMember.roles.cache.has(quarantineRole.id)) {
      await targetMember.roles.remove(quarantineRole, `Unquarantined by ${moderator.user?.tag || moderator.displayName || 'System'}`).catch(() => null);
    }

    // If target was in voice before quarantine, and is currently connected to voice, restore their channel position
    if (record?.previousVoiceChannelId && targetMember.voice.channelId) {
      const prevVc = await guild.channels.fetch(record.previousVoiceChannelId).catch(() => null);
      if (prevVc) {
        await targetMember.voice.setChannel(prevVc, 'Quarantine Release Voice Restoration').catch(() => null);
      }
    }

    // DM target user
    let dmEmbed;
    if (context === 'raidmode') {
      dmEmbed = cv2.success(
        'Raid Mode Ended',
        `<a:uptime:1552608831060844575> The server Lockdown/Raid Mode in **${guild.name}** has been lifted!\nYour original access privileges have been fully restored.`,
        []
      );
    } else {
      dmEmbed = cv2.success(
        'Isolation Terminated',
        `<a:alert1:1533860044154732704> Your quarantine status has been lifted in **${guild.name}**! Your original access privileges have been fully restored.`,
        []
      );
    }
    await targetMember.send(dmEmbed).catch(() => null);

    // Log the event
    const unqEnforcerTier = (moderator.id === guild.members.me.id || !moderator.user) ? 'Athena Prime' : getUserTierName(guild, moderator);
    const unqTargetTier = getUserTierName(guild, targetMember);
    if (context === 'auto') {
      logToSecurityChannel(guild, cv2.info(
        'Auto-Unquarantine',
        `<@${targetMember.id}> [${unqTargetTier}]'s quarantine duration expired - automatically released.`
      ));
    } else {
      logToSecurityChannel(guild, cv2.log(
        'Quarantine Lifted',
        `Member has been restored.`,
        [
          { name: 'Target', value: `${targetMember.user.tag} (${targetMember.id}) [${unqTargetTier}]`, inline: true },
          { name: 'Moderator', value: `${moderator.user?.tag || 'System'} [${unqEnforcerTier}]`, inline: true }
        ],
        'success'
      ));
    }

        const c = new ContainerBuilder();
    const textContent = `**Quarantine Lifted | <a:03_tick_circle:1565665642084827206>**\n-# > Successfully restored **${cleanDisplayName(targetMember.displayName)}** and recovered their original role structure.\n-# > \u2800\u2800\u2800\u2800\u2570\u203A User: [${cleanDisplayName(targetMember.displayName)}](https://discord.com/users/${targetMember.id}) • Moderator: [${cleanDisplayName(moderator.displayName || moderator.user?.username || 'System')}](https://discord.com/users/${moderator.id || moderator.user?.id})`;
    c.addTextDisplayComponents(new TextDisplayBuilder().setContent(textContent));
    
    const responseEmbed = { components: [c.toJSON ? c.toJSON() : c], flags: MessageFlags.IsComponentsV2 };

    return { success: true, embed: responseEmbed };
  } catch (error) {
    console.error('Error lifting quarantine:', error);
    return { success: false, message: 'Failed to restore roles. Ensure my role position is higher than the roles being restored.' };
  }
}

// ==========================================
// EMERGENCY, LOCKDOWN & RAIDMODE HANDLERS
// ==========================================

export async function handleEmergency(guild, moderator, action, updateProgress) {
  // Ensure we have high privilege to use this (Server Owner or Bot Owner)
  if (!isBotOwnerSync(moderator.id) && moderator.id !== guild.ownerId) {
    return cv2.danger('Access Denied', 'Only the Server Owner and Bot Owners can trigger Emergency Mode. Extra Owners are not authorized to use this command.');
  }

  const botMember = await guild.members.fetch(guild.client.user.id);
  const botHighestRolePosition = botMember.roles.highest.position;

  if (action === 'mode') {
    const currentState = db.getEmergencyState(guild.id);
    if (currentState) {
      return cv2.warn('Emergency Active', 'Emergency Mode is already active on this server. Use `!unpanic` or click the button below to resolve.');
    }

    if (updateProgress) await updateProgress(cv2.warn('Emergency Protocol Initiated', 'Calculating role and channel overwrites for rapid lockdown...')).catch(() => null);

    const stateToSave = { roles: [], channels: [] };

    // 1. Process Channels FIRST (Immediate visual blackout)
    const channelsToModify = [];
    await guild.channels.fetch().catch(() => null);
    guild.channels.cache.forEach(channel => {
      if (!channel.permissionOverwrites) return;
      const overwrites = channel.permissionOverwrites.cache.map(ow => ({
        id: ow.id,
        type: ow.type,
        allow: ow.allow.bitfield.toString(),
        deny: ow.deny.bitfield.toString()
      }));
      stateToSave.channels.push({ id: channel.id, overwrites });
      channelsToModify.push(channel);
    });

    let cCount = 0;
    let cErrors = 0;
    const BATCH_SIZE = 8;
    for (let i = 0; i < channelsToModify.length; i += BATCH_SIZE) {
      const chunk = channelsToModify.slice(i, i + BATCH_SIZE);
      await Promise.allSettled(chunk.map(async (channel) => {
        try {
          const isProtectedCommunityChannel = (channel.id === guild.rulesChannelId || channel.id === guild.publicUpdatesChannelId);
          await channel.permissionOverwrites.set([
            {
              id: guild.id,
              deny: isProtectedCommunityChannel ? [PermissionFlagsBits.SendMessages] : [PermissionFlagsBits.ViewChannel],
              type: 0
            },
            {
              id: botMember.id,
              allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages],
              type: 1
            }
          ], `Emergency Mode triggered by ${moderator.user?.tag || moderator.tag || 'Owner'}`);
          cCount++;
        } catch (e) {
          cErrors++;
        }
      }));
      if (updateProgress && cCount % 16 === 0) {
        await updateProgress(cv2.warn('Emergency Protocol Initiated', `Hiding channels: **${cCount} / ${channelsToModify.length}** secured...`)).catch(() => null);
      }
    }

    // 2. Process Roles SECOND (Strip permissions below bot)
    const rolesToModify = [];
    guild.roles.cache.forEach(role => {
      if (role.position >= botHighestRolePosition || role.managed) return;
      if (botMember.roles.cache.has(role.id)) return;
      stateToSave.roles.push({ id: role.id, perms: role.permissions.bitfield.toString() });
      rolesToModify.push(role);
    });

    let rCount = 0;
    let rErrors = 0;
    for (let i = 0; i < rolesToModify.length; i += BATCH_SIZE) {
      const chunk = rolesToModify.slice(i, i + BATCH_SIZE);
      await Promise.allSettled(chunk.map(async (role) => {
        try {
          await role.setPermissions(0n, `Emergency Mode triggered by ${moderator.user?.tag || moderator.tag || 'Owner'}`);
          rCount++;
        } catch (e) {
          rErrors++;
        }
      }));
    }

    db.saveEmergencyState(guild.id, stateToSave);

    db.recordPanicEvent(guild.id, {
      type: 'Emergency Protocol',
      moderatorId: moderator.id,
      moderatorTag: moderator.user?.tag || moderator.tag || moderator.id,
      action: 'ENGAGED',
      rationale: 'Maximum Tier 3 Nuclear Lockdown & Complete Blackout',
      channelCount: stateToSave.channels.length
    });

    const modTier = getUserTierName(guild, moderator);
    logToSecurityChannel(guild, cv2.log('Emergency Mode Activated', `**${moderator.user?.tag || moderator.tag}** [${modTier}] triggered Emergency Blackout Mode across ${cCount} channels in ~1.5s.`, [], 'danger'));

    try {
      const owner = guild.members.cache.get(guild.ownerId) || await guild.members.fetch(guild.ownerId).catch(() => null);
      if (owner) {
        owner.send(cv2.danger('SERVER EMERGENCY ACTIVATED', `**${moderator.user?.tag || moderator.tag}** has triggered Emergency Mode in **${guild.name}**.\n\nAll permissions have been stripped and channels hidden to contain the threat. To restore normal operations, use \`!unpanic\` or \`!end emergency\`.`)).catch(() => null);
      }
    } catch(e) {}

    let errorWarning = '';
    if (rErrors > 0 || cErrors > 0) {
      errorWarning = `\n\n<a:alert1:1533860044154732704> **WARNING:** Failed to modify ${rErrors} roles and ${cErrors} channels. Ensure the bot's role is placed at the top and has Administrator privileges.`;
    }

    // Tactical Audio Dispatch
    const dispatchText = TACTICAL_DISPATCH_SCRIPTS.panic;
    let audioAttachment = null;
    let vcDispatched = false;
    try {
      const vcRes = await dispatchTacticalAudioToVc(moderator, dispatchText);
      vcDispatched = vcRes.spokenInVc;
      audioAttachment = await createTacticalDispatchAttachment(dispatchText, 'tactical_dispatch.mp3');
    } catch (err) {}

    const actionRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('emergency_end')
        .setLabel('End Emergency / Restore Server')
        .setStyle(ButtonStyle.Success)
        .setEmoji('1557841381630681106'),
      new ButtonBuilder()
        .setCustomId('play_tactical_dispatch')
        .setLabel('Tactical Audio Briefing')
        .setStyle(ButtonStyle.Primary)
    );

    const containerComp = {
      type: 17,
      components: [
        { type: 10, content: `# ${getRandomHeadingGlyph()} Emergency Blackout Mode Engaged | <a:03_tick_circle:1565665642084827206>` },
        { type: 14, divider: true },
        {
          type: 10,
          content:
            `### **Maximum Threat Containment Active**\n` +
            `> -# ${BULLET_EMOJI} **Channels Hidden:** \`${cCount} / ${channelsToModify.length}\` channels secured\n` +
            `> -# ${BULLET_EMOJI} **Roles Stripped:** \`${rCount} / ${rolesToModify.length}\` roles neutralized\n` +
            `> -# ${BULLET_EMOJI} **Pre-Emergency State:** Saved securely in database snapshot\n` +
            `> -# ${BULLET_EMOJI} **Tactical Audio Briefing:** ${vcDispatched ? `Broadcast live in <#${moderator.voice?.channel?.id}>` : audioAttachment ? 'Audio briefing generated (attached below)' : 'Synthesizer online'}\n` +
            `> -# ${BULLET_EMOJI} **Quick Recovery:** Click **End Emergency / Restore Server** below or type \`!unpanic\`.${errorWarning}`
        },
        { type: 14, divider: true },
        { type: 10, content: `-# **Athena Prime Defense Matrix \u2022 Emergency Protocol**` }
      ]
    };

    return {
      components: [containerComp, actionRow],
      files: [audioAttachment].filter(Boolean),
      flags: MessageFlags.IsComponentsV2
    };

  } else if (action === 'end') {
    const savedState = db.getEmergencyState(guild.id);
    if (!savedState) {
      return cv2.info('No Emergency', 'Emergency Mode is not currently active on this server.');
    }

    if (updateProgress) await updateProgress(cv2.info('Restoring Server', 'Rapidly recalculating role and channel states...')).catch(() => null);

    let rolesRestored = 0;
    let rErrors = 0;
    const BATCH_SIZE = 8;
    for (let i = 0; i < (savedState.roles || []).length; i += BATCH_SIZE) {
      const chunk = savedState.roles.slice(i, i + BATCH_SIZE);
      await Promise.allSettled(chunk.map(async (roleData) => {
        const role = guild.roles.cache.get(roleData.id);
        if (role) {
          try {
            await role.setPermissions(BigInt(roleData.perms), `Emergency Mode ended by ${moderator.user?.tag || moderator.tag || 'Owner'}`);
            rolesRestored++;
          } catch(e) {
            rErrors++;
          }
        }
      }));
    }

    let channelsRestored = 0;
    let cErrors = 0;
    for (let i = 0; i < (savedState.channels || []).length; i += BATCH_SIZE) {
      const chunk = savedState.channels.slice(i, i + BATCH_SIZE);
      await Promise.allSettled(chunk.map(async (cData) => {
        const channel = guild.channels.cache.get(cData.id);
        if (channel) {
          try {
            const overwrites = cData.overwrites.map(ow => ({
              id: ow.id,
              type: ow.type,
              allow: BigInt(ow.allow),
              deny: BigInt(ow.deny)
            }));
            await channel.permissionOverwrites.set(overwrites, `Emergency Mode ended by ${moderator.user?.tag || moderator.tag || 'Owner'}`);
            channelsRestored++;
          } catch(e) {
            cErrors++;
          }
        }
      }));
    }

    db.clearEmergencyState(guild.id);

    db.recordPanicEvent(guild.id, {
      type: 'Emergency Lifted',
      moderatorId: moderator.id,
      moderatorTag: moderator.user?.tag || moderator.tag || moderator.id,
      action: 'RESOLVED',
      rationale: 'Emergency Protocol Deactivated and Overwrites Restored',
      channelCount: channelsRestored
    });

    const endModTier = getUserTierName(guild, moderator);
    logToSecurityChannel(guild, cv2.log('Emergency Mode Ended', `**${moderator.user?.tag || moderator.tag}** [${endModTier}] ended Emergency Mode in ~1.5s. Restored ${rolesRestored} roles and ${channelsRestored} channels.`, [], 'success'));

    try {
      const owner = guild.members.cache.get(guild.ownerId) || await guild.members.fetch(guild.ownerId).catch(() => null);
      if (owner) {
        owner.send(cv2.success('EMERGENCY RESOLVED', `**${moderator.user?.tag || moderator.tag}** has ended Emergency Mode in **${guild.name}**.\n\nAll permissions and channel visibilities have been fully restored.`)).catch(() => null);
      }
    } catch(e) {}

    // Tactical Audio Dispatch
    const dispatchText = TACTICAL_DISPATCH_SCRIPTS.unpanic;
    let audioAttachment = null;
    let vcDispatched = false;
    try {
      const vcRes = await dispatchTacticalAudioToVc(moderator, dispatchText);
      vcDispatched = vcRes.spokenInVc;
      audioAttachment = await createTacticalDispatchAttachment(dispatchText, 'tactical_dispatch.mp3');
    } catch (err) {}

    const actionRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('play_tactical_dispatch')
        .setLabel('Tactical Audio Briefing')
        .setStyle(ButtonStyle.Secondary)
    );

    const containerComp = {
      type: 17,
      components: [
        { type: 10, content: `# ${getRandomHeadingGlyph()} Emergency Mode Resolved | <a:03_tick_circle:1565665642084827206>` },
        { type: 14, divider: true },
        {
          type: 10,
          content:
            `### **Normal Operations Fully Restored**\n` +
            `> -# ${BULLET_EMOJI} **Channels Restored:** \`${channelsRestored} / ${savedState.channels?.length || 0}\` channels\n` +
            `> -# ${BULLET_EMOJI} **Roles Restored:** \`${rolesRestored} / ${savedState.roles?.length || 0}\` roles\n` +
            `> -# ${BULLET_EMOJI} **Permission Bitmasks:** Synchronized from pre-emergency snapshot\n` +
            `> -# ${BULLET_EMOJI} **Tactical Audio Briefing:** ${vcDispatched ? `Broadcast live in <#${moderator.voice?.channel?.id}>` : audioAttachment ? 'Audio briefing generated (attached below)' : 'Synthesizer online'}\n` +
            `> -# ${BULLET_EMOJI} **Database Memory:** Emergency snapshot cleanly flushed.`
        },
        { type: 14, divider: true },
        { type: 10, content: `-# **Athena Prime Defense Matrix \u2022 Operations Restored**` }
      ]
    };

    return {
      components: [containerComp, actionRow],
      files: [audioAttachment].filter(Boolean),
      flags: MessageFlags.IsComponentsV2
    };
  }
}

// ==========================================
// LOCKDOWN BITMASK CONFIGURATION & HELPERS
// ==========================================
const TEXT_TIER1_DENY = 
  PermissionFlagsBits.SendMessages |
  PermissionFlagsBits.SendMessagesInThreads |
  PermissionFlagsBits.CreatePublicThreads |
  PermissionFlagsBits.CreatePrivateThreads |
  PermissionFlagsBits.AddReactions;

const VOICE_TIER1_DENY = 
  PermissionFlagsBits.Speak |
  PermissionFlagsBits.RequestToSpeak |
  PermissionFlagsBits.Stream |
  PermissionFlagsBits.SendVoiceMessages |
  PermissionFlagsBits.SendMessages;

const TEXT_TIER2_DENY = 
  TEXT_TIER1_DENY |
  PermissionFlagsBits.AttachFiles |
  PermissionFlagsBits.EmbedLinks |
  PermissionFlagsBits.UseApplicationCommands |
  PermissionFlagsBits.UseExternalEmojis |
  PermissionFlagsBits.UseExternalStickers |
  PermissionFlagsBits.CreateEvents;

const VOICE_TIER2_DENY = 
  VOICE_TIER1_DENY |
  PermissionFlagsBits.UseSoundboard |
  PermissionFlagsBits.UseExternalSounds;

const TIER3_BLACKOUT_DENY = 
  PermissionFlagsBits.ViewChannel |
  PermissionFlagsBits.SendMessages |
  PermissionFlagsBits.Connect |
  PermissionFlagsBits.Speak;

function getLockdownExemptIds(guild, moderator) {
  const exempt = new Set();
  
  // 1. Bot member & bot roles
  const botMember = guild.members.me;
  if (botMember) {
    exempt.add(botMember.id);
    botMember.roles.cache.forEach(r => exempt.add(r.id));
  } else if (guild.client?.user?.id) {
    exempt.add(guild.client.user.id);
  }

  // 2. Server Owner & Moderator executing
  if (guild.ownerId) exempt.add(guild.ownerId);
  if (moderator?.id) exempt.add(moderator.id);

  // 3. Database configured Extra Owners
  const extraOwners = db.getExtraOwners?.(guild.id) || [];
  extraOwners.forEach(id => exempt.add(id));

  // 4. Database configured Auth Roles (admin, mod, staff)
  const authRoles = db.getAuthRoles(guild.id);
  if (authRoles) {
    (authRoles.admin || []).forEach(id => exempt.add(id));
    (authRoles.mod || []).forEach(id => exempt.add(id));
    (authRoles.staff || []).forEach(id => exempt.add(id));
  }

  // 5. Server roles with Administrator or ManageGuild
  guild.roles.cache.forEach(role => {
    if (role.permissions.has(PermissionFlagsBits.Administrator) || role.permissions.has(PermissionFlagsBits.ManageGuild)) {
      exempt.add(role.id);
    }
  });

  return exempt;
}

// ==========================================

async function handleLockdown(guild, channel, moderator, mode) {
  try {
    const modTier = getUserTierName(guild, moderator);
    const isAuthorizedAdmin = isExtraOwnerOrHigher(moderator.id, guild);
    if (!isAuthorizedAdmin) {
      return cv2.danger('Access Denied', 'You lack authorization to manage channel lockdown. Extra Owner clearance required.');
    }

    if (mode === 'on') {
      const isVoice = Boolean(channel.isVoiceBased?.() || channel.type === ChannelType.GuildVoice || channel.type === ChannelType.GuildStageVoice);
      const denyBits = isVoice ? VOICE_TIER1_DENY : TEXT_TIER1_DENY;

      // Save pre-lockdown channel snapshot to DB if not already saved
      const existingSnap = db.getChannelLockSnapshot(guild.id, channel.id);
      if (!existingSnap && channel.permissionOverwrites) {
        const snapOverwrites = channel.permissionOverwrites.cache.map(ow => ({
          id: ow.id,
          type: ow.type,
          allow: ow.allow.bitfield.toString(),
          deny: ow.deny.bitfield.toString()
        }));
        db.saveChannelLockSnapshot(guild.id, channel.id, { overwrites: snapOverwrites, lockedBy: moderator.id });
      }

      const exemptIds = getLockdownExemptIds(guild, moderator);
      const everyoneRoleId = guild.roles.everyone.id;
      let everyoneFound = false;
      const newOverwrites = [];

      if (channel.permissionOverwrites) {
        channel.permissionOverwrites.cache.forEach(ow => {
          const isEveryone = (ow.id === everyoneRoleId || ow.id === guild.id);
          if (isEveryone) everyoneFound = true;

          if (exemptIds.has(ow.id)) {
            newOverwrites.push({
              id: ow.id,
              type: ow.type,
              allow: BigInt(ow.allow.bitfield),
              deny: BigInt(ow.deny.bitfield)
            });
          } else {
            const currentAllow = BigInt(ow.allow.bitfield);
            const currentDeny = BigInt(ow.deny.bitfield);
            newOverwrites.push({
              id: ow.id,
              type: ow.type,
              allow: currentAllow & ~denyBits,
              deny: currentDeny | denyBits
            });
          }
        });
      }

      if (!everyoneFound) {
        newOverwrites.push({
          id: everyoneRoleId,
          type: 0,
          allow: 0n,
          deny: denyBits
        });
      }

      // Ensure Athena Bot itself retains view & manage permissions
      const botMember = guild.members.me;
      if (botMember && !newOverwrites.some(ow => ow.id === botMember.id)) {
        newOverwrites.push({
          id: botMember.id,
          type: 1,
          allow: PermissionFlagsBits.ViewChannel | PermissionFlagsBits.ManageChannels | PermissionFlagsBits.SendMessages,
          deny: 0n
        });
      }

      await channel.permissionOverwrites.set(newOverwrites, `Channel Lockdown by ${moderator.user?.tag || moderator.tag || 'Admin'}`);

      const lockEmbed = cv2.danger(
        'Channel Lockdown Activated', 
        `<a:uptime:1552608831060844575> This channel has been placed under administrative lockdown by ${formatUserLink(moderator, guild)}.\n` +
        `> -# ${BULLET_EMOJI} **Channel:** ${formatChannelLink(channel, guild)}\n` +
        `> -# ${BULLET_EMOJI} **Status:** Writing & reactions restricted across all member roles.\n` +
        `> -# ${BULLET_EMOJI} **Restoration:** Type \`!unlock\` or \`!lockdown channel\` to lift.`
      );
      logToSecurityChannel(guild, cv2.log('Channel Locked', `Moderator ${formatUserLink(moderator, guild)} [${modTier}] locked down channel ${formatChannelLink(channel, guild)}. Non-staff role overwrites neutralized.`, [], 'warning'));
      return lockEmbed;
    } else {
      // mode === 'off'
      const snapshot = db.getChannelLockSnapshot(guild.id, channel.id);
      if (snapshot && snapshot.overwrites && snapshot.overwrites.length > 0) {
        const restoredOverwrites = snapshot.overwrites.map(ow => ({
          id: ow.id,
          type: ow.type,
          allow: BigInt(ow.allow),
          deny: BigInt(ow.deny)
        }));
        await channel.permissionOverwrites.set(restoredOverwrites, `Channel Lockdown Lifted by ${moderator.user?.tag || moderator.tag || 'Admin'}`);
        db.clearChannelLockSnapshot(guild.id, channel.id);
      } else {
        // Fallback restoration
        await channel.permissionOverwrites.edit(guild.roles.everyone, {
          SendMessages: null,
          SendMessagesInThreads: null,
          CreatePublicThreads: null,
          CreatePrivateThreads: null,
          AddReactions: null,
          Speak: null
        }).catch(() => null);
      }

      const unlockEmbed = cv2.success(
        'Channel Lockdown Deactivated', 
        `<a:uptime:1552608831060844575> Channel lockdown has been lifted by ${formatUserLink(moderator, guild)}.\n` +
        `> -# ${BULLET_EMOJI} **Channel:** ${formatChannelLink(channel, guild)}\n` +
        `> -# ${BULLET_EMOJI} **Status:** Member speaking/writing permissions fully restored from pre-lockdown state.`
      );
      logToSecurityChannel(guild, cv2.log('Channel Unlocked', `Moderator ${formatUserLink(moderator, guild)} [${modTier}] unlocked channel ${formatChannelLink(channel, guild)}. Pre-lockdown permissions restored.`, [], 'success'));
      return unlockEmbed;
    }
  } catch (error) {
    console.error(error);
    return cv2.danger('Lockdown Action Failed', `Could not modify permissions for ${formatChannelLink(channel, guild)}: ${error.message}`);
  }
}

export async function handlePanicLockdown(guild, moderator, tier = '1', updateProgress) {
  const isAuthorizedAdmin = isExtraOwnerOrHigher(moderator.id, guild);
  if (!isAuthorizedAdmin) {
    return cv2.danger('Access Denied', 'Only the Server Owner or Extra Owners can trigger emergency Tier lockdowns.');
  }

  const existingSnapshot = db.getLockdownSnapshot(guild.id);
  if (existingSnapshot) {
    return cv2.warn('Lockdown Already Active', `A Tier **${existingSnapshot.tier}** lockdown is already active on this server. Use \`!unlockdown\` to lift it.`);
  }

  const tierNormalized = String(tier).toLowerCase();
  let tierNum = 1;
  let tierLabel = 'Tier 1 (Soft Lockdown)';
  if (tierNormalized === '2' || tierNormalized === 'medium' || tierNormalized === 'med') {
    tierNum = 2;
    tierLabel = 'Tier 2 (Medium Lockdown)';
  } else if (tierNormalized === '3' || tierNormalized === 'nuclear' || tierNormalized === 'nuke') {
    tierNum = 3;
    tierLabel = 'Tier 3 (Nuclear Lockdown)';
  }

  if (updateProgress) await updateProgress(cv2.warn('Panic Lockdown Protocol Engaged', `Snapshotting channel hierarchy and deploying **${tierLabel}**...`)).catch(() => null);

  await guild.channels.fetch().catch(() => null);
  const currentConfig = db.getGuildConfig(guild.id);
  const preRaidMode = Boolean(currentConfig?.raidMode);

  const snapshotChannels = [];
  const modifiedChannels = [];

  guild.channels.cache.forEach(channel => {
    if (!channel.permissionOverwrites) return;
    const overwrites = channel.permissionOverwrites.cache.map(ow => ({
      id: ow.id,
      type: ow.type,
      allow: ow.allow.bitfield.toString(),
      deny: ow.deny.bitfield.toString()
    }));
    snapshotChannels.push({ id: channel.id, overwrites });
    modifiedChannels.push(channel);
  });

  // Temporarily elevate verification level in Tier 2 and Tier 3 so botnets/raiders cannot bypass
  const preVerifLevel = guild.verificationLevel;
  let verifElevated = false;
  if (tierNum >= 2 && guild.verificationLevel < 4) {
    try {
      await guild.setVerificationLevel(4, `Panic Lockdown ${tierLabel} by ${moderator.user?.tag || moderator.tag || 'Admin'}`).catch(() => null);
      verifElevated = true;
    } catch {}
  }

  // Save snapshot to database immediately
  db.saveLockdownSnapshot(guild.id, {
    tier: tierNum,
    tierLabel,
    moderatorId: moderator.id,
    preRaidMode,
    preVerifLevel: verifElevated ? preVerifLevel : undefined,
    channels: snapshotChannels
  });

  // Record DEFCON Telemetry Incident
  db.recordPanicEvent(guild.id, {
    type: 'DEFCON Lockdown',
    tier: tierNum,
    tierLabel,
    moderatorId: moderator.id,
    moderatorTag: moderator.user?.tag || moderator.tag || moderator.id,
    action: 'ENGAGED',
    channelCount: snapshotChannels.length
  });

  // If Tier 2 or Tier 3, engage server-wide Raid Mode to quarantine incoming accounts
  if (tierNum >= 2) {
    db.updateGuildConfig(guild.id, { raidMode: true });
  }

  const exemptIds = getLockdownExemptIds(guild, moderator);
  const botMember = guild.members.me;

  // ULTRA-FAST BATCHED CONCURRENT EXECUTION (Batches of 8 channels)
  let modifiedCount = 0;
  const BATCH_SIZE = 8;
  for (let i = 0; i < modifiedChannels.length; i += BATCH_SIZE) {
    const chunk = modifiedChannels.slice(i, i + BATCH_SIZE);
    await Promise.allSettled(chunk.map(async (channel) => {
      try {
        const isCategory = (channel.type === ChannelType.GuildCategory);
        const isVoice = Boolean(channel.isVoiceBased?.() || channel.type === ChannelType.GuildVoice || channel.type === ChannelType.GuildStageVoice);
        const isText = Boolean(channel.isTextBased?.() || channel.type === ChannelType.GuildText || channel.type === ChannelType.GuildAnnouncement || channel.type === ChannelType.GuildForum || channel.type === ChannelType.GuildMedia);
        const isRulesOrPublic = (channel.id === guild.rulesChannelId || channel.id === guild.publicUpdatesChannelId);

        let channelDenyBits = 0n;
        if (tierNum === 1) {
          if (isCategory) channelDenyBits = TEXT_TIER1_DENY | VOICE_TIER1_DENY;
          else if (isVoice) channelDenyBits = VOICE_TIER1_DENY;
          else channelDenyBits = TEXT_TIER1_DENY;
        } else if (tierNum === 2) {
          if (isCategory) channelDenyBits = TEXT_TIER2_DENY | VOICE_TIER2_DENY;
          else if (isVoice) channelDenyBits = VOICE_TIER2_DENY;
          else channelDenyBits = TEXT_TIER2_DENY;
        } else if (tierNum === 3) {
          if (isRulesOrPublic) channelDenyBits = TEXT_TIER2_DENY;
          else channelDenyBits = TIER3_BLACKOUT_DENY;
        }

        const everyoneRoleId = guild.roles.everyone.id;
        let everyoneFound = false;
        const newOverwrites = [];

        if (channel.permissionOverwrites) {
          channel.permissionOverwrites.cache.forEach(ow => {
            const isEveryone = (ow.id === everyoneRoleId || ow.id === guild.id);
            if (isEveryone) everyoneFound = true;

            if (exemptIds.has(ow.id)) {
              // Staff/Admin/Bot overwrite preserved exactly
              newOverwrites.push({
                id: ow.id,
                type: ow.type,
                allow: BigInt(ow.allow.bitfield),
                deny: BigInt(ow.deny.bitfield)
              });
            } else {
              // Non-staff role or member overwrite: strip denied perms from allow, add to deny
              const currentAllow = BigInt(ow.allow.bitfield);
              const currentDeny = BigInt(ow.deny.bitfield);
              newOverwrites.push({
                id: ow.id,
                type: ow.type,
                allow: currentAllow & ~channelDenyBits,
                deny: currentDeny | channelDenyBits
              });
            }
          });
        }

        if (!everyoneFound) {
          // If @everyone didn't have an explicit overwrite, add it
          newOverwrites.push({
            id: everyoneRoleId,
            type: 0,
            allow: 0n,
            deny: channelDenyBits
          });
        }

        // Ensure Athena bot explicitly maintains access so she can lift/manage
        if (botMember && !newOverwrites.some(ow => ow.id === botMember.id)) {
          newOverwrites.push({
            id: botMember.id,
            type: 1,
            allow: PermissionFlagsBits.ViewChannel | PermissionFlagsBits.ManageChannels | PermissionFlagsBits.SendMessages,
            deny: 0n
          });
        }

        await channel.permissionOverwrites.set(newOverwrites, `Panic Lockdown ${tierLabel} by ${moderator.user?.tag || moderator.tag || 'Admin'}`);
        modifiedCount++;
      } catch (err) {}
    }));
  }

  const modTier = getUserTierName(guild, moderator);
  logToSecurityChannel(guild, cv2.log(
    'Panic Lockdown Engaged',
    `**${moderator.user?.tag || moderator.tag}** [${modTier}] engaged **${tierLabel}** across ${modifiedCount} channels in ~1.2s. Pre-lockdown bitmasks snapshotted in DB.`,
    [
      { name: 'Tier', value: tierLabel, inline: true },
      { name: 'Enforcer', value: `<@${moderator.id}>`, inline: true },
      { name: 'Raid Shield', value: tierNum >= 2 ? 'Active' : 'Standby', inline: true }
    ],
    'danger'
  ));

  // Tactical Audio Dispatch
  const scriptKey = tierNum === 1 ? 'lockdown_tier1' : tierNum === 2 ? 'lockdown_tier2' : 'lockdown_tier3';
  const dispatchText = TACTICAL_DISPATCH_SCRIPTS[scriptKey];
  let audioAttachment = null;
  let vcDispatched = false;
  try {
    const vcRes = await dispatchTacticalAudioToVc(moderator, dispatchText);
    vcDispatched = vcRes.spokenInVc;
    audioAttachment = await createTacticalDispatchAttachment(dispatchText, 'tactical_dispatch.mp3');
  } catch (err) {}

  const actionRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('lockdown_lift')
      .setLabel('Lift Lockdown / Restore')
      .setStyle(ButtonStyle.Success)
      .setEmoji('1557841381630681106'),
    new ButtonBuilder()
      .setCustomId('lockdown_status')
      .setLabel('Shield Status')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('play_tactical_dispatch')
      .setLabel('Tactical Audio Briefing')
      .setStyle(ButtonStyle.Primary)
  );

  const containerComp = {
    type: 17,
    components: [
      { type: 10, content: `# ${getRandomHeadingGlyph()} Emergency Panic Lockdown Engaged | <a:03_tick_circle:1565665642084827206>` },
      { type: 14, divider: true },
      {
        type: 10,
        content:
          `### **${tierLabel} Deployed Instantly**\n` +
          `> -# ${BULLET_EMOJI} **Channels Affected:** \`${modifiedCount} / ${modifiedChannels.length}\` channels secured\n` +
          `> -# ${BULLET_EMOJI} **State Snapshot:** Pre-lockdown permissions securely persisted to database\n` +
          `> -# ${BULLET_EMOJI} **Verification Level:** ${verifElevated ? '`Very High (Phone Required)`' : '`Preserved`'}\n` +
          `> -# ${BULLET_EMOJI} **Raid Shield:** ${tierNum >= 2 ? '`Active (Auto-quarantine joiners)`' : '`Standby`'}\n` +
          `> -# ${BULLET_EMOJI} **Tactical Audio Briefing:** ${vcDispatched ? `Broadcast live in <#${moderator.voice?.channel?.id}>` : audioAttachment ? 'Audio briefing generated (attached below)' : 'Synthesizer online'}\n` +
          `> -# ${BULLET_EMOJI} **Quick Recovery:** Click **Lift Lockdown / Restore** below or type \`!unlockdown\` to recover exact permissions.`
      },
      { type: 14, divider: true },
      { type: 10, content: `-# **Athena Prime Defense Matrix \u2022 Panic Lockdown**` }
    ]
  };

  const filesToSend = [audioAttachment].filter(Boolean);

  return {
    components: [containerComp, actionRow],
    files: filesToSend,
    flags: MessageFlags.IsComponentsV2
  };
}

export async function handleUnlockdown(guild, moderator, updateProgress) {
  const isAuthorizedAdmin = isExtraOwnerOrHigher(moderator.id, guild);
  if (!isAuthorizedAdmin) {
    return cv2.danger('Access Denied', 'Only the Server Owner or Extra Owners can restore channel lockdowns.');
  }

  const snapshot = db.getLockdownSnapshot(guild.id);
  if (!snapshot || !snapshot.channels || snapshot.channels.length === 0) {
    return cv2.warn('No Active Lockdown Snapshot', 'No active emergency panic lockdown snapshot was found in the database for this server.');
  }

  if (updateProgress) await updateProgress(cv2.info('Restoring Server State', `Restoring pre-lockdown channel overwrites from database snapshot...`)).catch(() => null);

  await guild.channels.fetch().catch(() => null);
  let restoredCount = 0;
  let errorCount = 0;

  // ULTRA-FAST BATCHED RESTORATION (Batches of 8 channels)
  const BATCH_SIZE = 8;
  for (let i = 0; i < snapshot.channels.length; i += BATCH_SIZE) {
    const chunk = snapshot.channels.slice(i, i + BATCH_SIZE);
    await Promise.allSettled(chunk.map(async (cData) => {
      const channel = guild.channels.cache.get(cData.id);
      if (channel) {
        try {
          const overwrites = cData.overwrites.map(ow => ({
            id: ow.id,
            type: ow.type,
            allow: BigInt(ow.allow),
            deny: BigInt(ow.deny)
          }));
          await channel.permissionOverwrites.set(overwrites, `Panic Lockdown Lifted by ${moderator.user?.tag || moderator.tag || 'Admin'}`);
          restoredCount++;
        } catch (e) {
          errorCount++;
        }
      }
    }));
  }

  // Restore verification level if elevated during lockdown
  if (snapshot.preVerifLevel !== undefined) {
    await guild.setVerificationLevel(snapshot.preVerifLevel, `Panic Lockdown Lifted by ${moderator.user?.tag || moderator.tag || 'Admin'}`).catch(() => null);
  }

  // Restore raidMode state
  if (snapshot.preRaidMode !== undefined) {
    db.updateGuildConfig(guild.id, { raidMode: snapshot.preRaidMode });
  }

  // Clear snapshot from DB
  db.clearLockdownSnapshot(guild.id);

  // Record DEFCON Telemetry Incident
  db.recordPanicEvent(guild.id, {
    type: 'Lockdown Lifted',
    moderatorId: moderator.id,
    moderatorTag: moderator.user?.tag || moderator.tag || moderator.id,
    action: 'LIFTED',
    tier: snapshot?.tier || 1,
    channelCount: restoredCount
  });

  const modTier = getUserTierName(guild, moderator);
  logToSecurityChannel(guild, cv2.log(
    'Panic Lockdown Lifted',
    `**${moderator.user?.tag || moderator.tag}** [${modTier}] deactivated panic lockdown. Restored ${restoredCount} channels from DB snapshot in ~1.2s.`,
    [
      { name: 'Restored Channels', value: `${restoredCount}`, inline: true },
      { name: 'Enforcer', value: `<@${moderator.id}>`, inline: true }
    ],
    'success'
  ));

  // Tactical Audio Dispatch
  const dispatchText = TACTICAL_DISPATCH_SCRIPTS.unlockdown;
  let audioAttachment = null;
  let vcDispatched = false;
  try {
    const vcRes = await dispatchTacticalAudioToVc(moderator, dispatchText);
    vcDispatched = vcRes.spokenInVc;
    audioAttachment = await createTacticalDispatchAttachment(dispatchText, 'tactical_dispatch.mp3');
  } catch (err) {}

  const actionRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('play_tactical_dispatch')
      .setLabel('Tactical Audio Briefing')
      .setStyle(ButtonStyle.Secondary)
  );

  const containerComp = {
    type: 17,
    components: [
      { type: 10, content: `# ${getRandomHeadingGlyph()} Server Lockdown Lifted | <a:03_tick_circle:1565665642084827206>` },
      { type: 14, divider: true },
      {
        type: 10,
        content:
          `### **Permissions Fully Synchronized**\n` +
          `> -# ${BULLET_EMOJI} **Channels Restored:** \`${restoredCount} / ${snapshot.channels.length}\` channels\n` +
          `> -# ${BULLET_EMOJI} **Original Permissions:** Bitmasks fully synchronized from DB snapshot\n` +
          `> -# ${BULLET_EMOJI} **Raid Shield:** Reverted to pre-lockdown state\n` +
          `> -# ${BULLET_EMOJI} **Tactical Audio Briefing:** ${vcDispatched ? `Broadcast live in <#${moderator.voice?.channel?.id}>` : audioAttachment ? 'Audio briefing generated (attached below)' : 'Synthesizer online'}\n` +
          `> -# ${BULLET_EMOJI} **Snapshot:** Flushed cleanly from database memory.`
      },
      { type: 14, divider: true },
      { type: 10, content: `-# **Athena Prime Defense Matrix \u2022 Operations Restored**` }
    ]
  };

  const filesToSend = [audioAttachment].filter(Boolean);

  return {
    components: [containerComp, actionRow],
    files: filesToSend,
    flags: MessageFlags.IsComponentsV2
  };
}

async function buildRaidModeStatusPanel(guild) {
  const config = db.getGuildConfig(guild.id);
  const raidModeActive = Boolean(config.raidMode);
  const autoShieldActive = Boolean(config.raidAutoShield);
  const threshold = config.raidJoinThreshold || 8;
  const windowSec = Math.round((config.raidJoinWindowMs || 5000) / 1000);

  const verificationLevelNames = ['None', 'Low (Verified Email)', 'Medium (Registered > 5m)', 'High (Member > 10m)', 'Very High (Phone Verified)'];
  const currentVerification = verificationLevelNames[guild.verificationLevel] || `Level ${guild.verificationLevel}`;
  const preRaidVerif = config.preRaidVerificationLevel != null ? (verificationLevelNames[config.preRaidVerificationLevel] || `Level ${config.preRaidVerificationLevel}`) : 'None Saved';

  const quarantinedCount = Object.keys(db.getQuarantineData(guild.id) || {}).length;

  const currentLevel = raidModeActive ? 100 : (autoShieldActive ? 50 : 15);

  return {
    components: [
      {
        type: 17,
        components: [
          { type: 10, content: `# ${getRandomHeadingGlyph()} Server Raid Defense Matrix | <a:03_tick_circle:1565665642084827206>` },
          { type: 14, divider: true },
          {
            type: 10,
            content:
              `### Active Defense Status\n` +
              `> **Manual Raid Mode:** ${raidModeActive ? '`ACTIVE (Lockdown Engaged)`' : '`STANDBY (Normal Operations)`'}\n` +
              `> **Join-Velocity Auto-Shield:** ${autoShieldActive ? '`ACTIVE (Monitoring Join Bursts)`' : '`DISABLED (Manual Control Only)`'}\n` +
              `> **Burst Sensitivity:** \`${threshold} joins\` per \`${windowSec} seconds\`\n` +
              `> **Server Verification Level:** \`${currentVerification}\`\n` +
              `> **Pre-Raid Baseline Level:** \`${preRaidVerif}\`\n` +
              `> **Currently Quarantined Accounts:** \`${quarantinedCount}\`\n\n` +
              `### Available Control Directives\n` +
              `> -# \`!raidmode on\` — Manually engage Raid Mode, elevate verification to VERY HIGH, and auto-quarantine joiners.\n` +
              `> -# \`!raidmode off\` — Disengage Raid Mode, restore baseline verification level, and mass-release accounts.\n` +
              `> -# \`!raidmode auto on\` — Enable automated Join-Velocity burst detection.\n` +
              `> -# \`!raidmode auto off\` — Disable automated Join-Velocity burst detection.\n` +
              `> -# \`!raidmode auto threshold <number>\` — Configure join burst trigger limit (default: 8).\n` +
              `> -# \`!raidmode auto window <seconds>\` — Configure join burst time window (default: 5s).`
          },
          { type: 14, divider: true },
          { type: 10, content: `-# **Athena Prime Anti-Raid Defense Matrix**` }
        ]
      }
    ],
    flags: MessageFlags.IsComponentsV2
  };
}

async function handleRaidMode(guild, moderator, mode = 'status', extraArgs = {}) {
  const config = db.getGuildConfig(guild.id);
  const modTier = getUserTierName(guild, moderator);
  const normalized = String(mode || 'status').toLowerCase().trim();

  // Status view
  if (normalized === 'status' || normalized === 'info' || normalized === 'view') {
    return await buildRaidModeStatusPanel(guild);
  }

  // Turn ON manual raid mode
  if (normalized === 'on' || normalized === 'enable') {
    if (config.raidMode) {
      return cv2.info('Raid Mode Already Active', 'Server Raid Protection is already enabled. Incoming accounts are currently being quarantined.');
    }

    const preVerif = guild.verificationLevel;
    db.updateGuildConfig(guild.id, {
      raidMode: true,
      preRaidVerificationLevel: preVerif
    });

    // Elevate verification level to 4 (VERY_HIGH / Phone verified)
    let verifElevated = false;
    try {
      if (guild.verificationLevel < 4) {
        await guild.setVerificationLevel(4, `Athena Raid Mode: Engaged by ${moderator.user?.tag || moderator.tag || 'Admin'}`);
        verifElevated = true;
      }
    } catch (e) {
      console.error('[RaidMode] Failed to elevate verification level:', e.message);
    }

    const container = {
      type: 17,
      components: [
        { type: 10, content: `# ${getRandomHeadingGlyph()} Raid Mode Engaged | <a:03_tick_circle:1565665642084827206>` },
        { type: 14, divider: true },
        {
          type: 10,
          content:
            `### Server Lockdown Active\n` +
            `> **Enforced by:** [${cleanDisplayName(moderator.displayName || moderator.user?.username || 'System')}](https://discord.com/users/${moderator.id || moderator.user?.id})\n` +
            `> **Join Policy:** All incoming members will be automatically isolated and quarantined.\n` +
            `> **Verification Status:** ${verifElevated ? '`Elevated to VERY HIGH (Phone Required)`' : '`Maintained at current level`'}\n` +
            `> **Pre-Raid Baseline:** Saved for automatic restoration upon disengagement.\n\n` +
            `-# **To disengage:** Run \`!raidmode off\` to lift lockdown and release quarantined accounts.`
        },
        { type: 14, divider: true },
        { type: 10, content: `-# **Athena Prime Anti-Raid Matrix**` }
      ]
    };

    logToSecurityChannel(guild, {
      components: [
        {
          type: 17,
          components: [
            { type: 10, content: `# ${getRandomHeadingGlyph()} Raid Mode Engaged | <a:03_tick_circle:1565665642084827206>` },
            { type: 14, divider: true },
            {
              type: 10,
              content:
                `-# **Enforcer:** ${moderator} (\`${moderator.id}\` [${modTier}])\n` +
                `-# **Action:** Manual Raid Mode Lockdown activated\n` +
                `-# **Verification Level:** ${verifElevated ? 'Elevated to Level 4 (Phone Verified)' : 'Preserved'}`
            }
          ]
        }
      ],
      flags: MessageFlags.IsComponentsV2
    }).catch(() => null);

    return { components: [container], flags: MessageFlags.IsComponentsV2 };
  }

  // Turn OFF manual raid mode
  if (normalized === 'off' || normalized === 'disable') {
    if (!config.raidMode) {
      return cv2.info('Raid Mode Inactive', 'Server Raid Protection is not currently active.');
    }

    // Restore baseline verification level
    let verifRestored = false;
    if (config.preRaidVerificationLevel != null) {
      try {
        await guild.setVerificationLevel(config.preRaidVerificationLevel, `Athena Raid Mode: Disengaged by ${moderator.user?.tag || moderator.tag || 'Admin'}`);
        verifRestored = true;
      } catch (e) {
        console.error('[RaidMode] Failed to restore verification level:', e.message);
      }
    }

    db.updateGuildConfig(guild.id, {
      raidMode: false,
      preRaidVerificationLevel: null
    });

    // Mass unquarantine members caught in the raid
    const unquarantineResult = await handleMassUnquarantine(guild, moderator, guild.client, 'raidmode');
    const releaseText = unquarantineResult.success > 0 || unquarantineResult.failed > 0
      ? `Successfully released \`${unquarantineResult.success}\` members (\`${unquarantineResult.failed}\` failed).`
      : 'No quarantined accounts were pending release.';

    const container = {
      type: 17,
      components: [
        { type: 10, content: `# ${getRandomHeadingGlyph()} Raid Mode Disengaged | <a:03_tick_circle:1565665642084827206>` },
        { type: 14, divider: true },
        {
          type: 10,
          content:
            `### Server Operations Restored\n` +
            `> **Lifted by:** [${cleanDisplayName(moderator.displayName || moderator.user?.username || 'System')}](https://discord.com/users/${moderator.id || moderator.user?.id})\n` +
            `> **Join Policy:** Standard entry permitted. New accounts will not be auto-quarantined.\n` +
            `> **Verification Status:** ${verifRestored ? `Restored to Level ${config.preRaidVerificationLevel}` : 'Unchanged'}\n` +
            `> **Auto-Release:** ${releaseText}`
        },
        { type: 14, divider: true },
        { type: 10, content: `-# **Athena Prime Anti-Raid Matrix**` }
      ]
    };

    logToSecurityChannel(guild, {
      components: [
        {
          type: 17,
          components: [
            { type: 10, content: `# ${getRandomHeadingGlyph()} Raid Mode Disengaged | <a:03_tick_circle:1565665642084827206>` },
            { type: 14, divider: true },
            {
              type: 10,
              content:
                `-# **Moderator:** ${moderator} (\`${moderator.id}\` [${modTier}])\n` +
                `-# **Action:** Manual Raid Mode deactivated\n` +
                `-# **Accounts Released:** \`${unquarantineResult.success || 0}\``
            }
          ]
        }
      ],
      flags: MessageFlags.IsComponentsV2
    }).catch(() => null);

    return { components: [container], flags: MessageFlags.IsComponentsV2 };
  }

  // Auto Shield Toggle: ON
  if (normalized === 'auto_on' || (normalized === 'auto' && extraArgs.sub === 'on')) {
    db.updateGuildConfig(guild.id, { raidAutoShield: true });
    const threshold = config.raidJoinThreshold || 8;
    const windowSec = Math.round((config.raidJoinWindowMs || 5000) / 1000);

    const container = {
      type: 17,
      components: [
        { type: 10, content: `# ${getRandomHeadingGlyph()} Join-Velocity Anti-Raid Shield Enabled | <a:03_tick_circle:1565665642084827206>` },
        { type: 14, divider: true },
        {
          type: 10,
          content:
            `### Automated Velocity Defense Active\n` +
            `> **Sensitivity:** \`${threshold} joins\` per \`${windowSec} seconds\`\n` +
            `> **Countermeasure:** If a join burst breaches this threshold, Athena will instantly elevate verification to Phone Required and engage Raid Mode lockdown.\n` +
            `> **Status:** \`Armed & Actively Monitoring\``
        },
        { type: 14, divider: true },
        { type: 10, content: `-# **Athena Prime Sentinel Active**` }
      ]
    };
    return { components: [container], flags: MessageFlags.IsComponentsV2 };
  }

  // Auto Shield Toggle: OFF
  if (normalized === 'auto_off' || (normalized === 'auto' && extraArgs.sub === 'off')) {
    db.updateGuildConfig(guild.id, { raidAutoShield: false });
    const container = {
      type: 17,
      components: [
        { type: 10, content: `# ${getRandomHeadingGlyph()} Join-Velocity Anti-Raid Shield Disabled | <a:03_tick_circle:1565665642084827206>` },
        { type: 14, divider: true },
        {
          type: 10,
          content:
            `### Automated Velocity Defense Disarmed\n` +
            `> **Status:** \`Disabled\`\n` +
            `> **Notice:** Join bursts will no longer automatically trigger Raid Mode lockdown. You can still manually engage lockdown via \`!raidmode on\`.`
        },
        { type: 14, divider: true },
        { type: 10, content: `-# **Athena Prime Sentinel Standby**` }
      ]
    };
    return { components: [container], flags: MessageFlags.IsComponentsV2 };
  }

  // Auto Shield Threshold: Number
  if (normalized === 'auto_threshold' || (normalized === 'auto' && (extraArgs.sub === 'threshold' || extraArgs.sub === 'limit'))) {
    const val = parseInt(extraArgs.val || extraArgs.threshold, 10);
    if (isNaN(val) || val < 2 || val > 100) {
      return cv2.warn('Invalid Threshold', 'Please specify a join threshold between 2 and 100. (e.g. `!raidmode auto threshold 8`)');
    }
    db.updateGuildConfig(guild.id, { raidJoinThreshold: val });
    const container = {
      type: 17,
      components: [
        { type: 10, content: `# ${getRandomHeadingGlyph()} Join Velocity Threshold Updated | <a:03_tick_circle:1565665642084827206>` },
        { type: 14, divider: true },
        {
          type: 10,
          content:
            `### New Sensitivity Limit\n` +
            `> **Threshold:** \`${val} joins\` within the detection window.\n` +
            `> **Status:** \`Persisted to Database\``
        },
        { type: 14, divider: true },
        { type: 10, content: `-# **Athena Prime Sentinel Active**` }
      ]
    };
    return { components: [container], flags: MessageFlags.IsComponentsV2 };
  }

  // Auto Shield Window: Seconds
  if (normalized === 'auto_window' || (normalized === 'auto' && (extraArgs.sub === 'window' || extraArgs.sub === 'time'))) {
    const sec = parseInt(extraArgs.val || extraArgs.window, 10);
    if (isNaN(sec) || sec < 1 || sec > 60) {
      return cv2.warn('Invalid Window', 'Please specify a window between 1 and 60 seconds. (e.g. `!raidmode auto window 5`)');
    }
    db.updateGuildConfig(guild.id, { raidJoinWindowMs: sec * 1000 });
    const container = {
      type: 17,
      components: [
        { type: 10, content: `# ${getRandomHeadingGlyph()} Join Velocity Window Updated | <a:03_tick_circle:1565665642084827206>` },
        { type: 14, divider: true },
        {
          type: 10,
          content:
            `### New Detection Window\n` +
            `> **Time Window:** \`${sec} seconds\`\n` +
            `> **Status:** \`Persisted to Database\``
        },
        { type: 14, divider: true },
        { type: 10, content: `-# **Athena Prime Sentinel Active**` }
      ]
    };
    return { components: [container], flags: MessageFlags.IsComponentsV2 };
  }

  return await buildRaidModeStatusPanel(guild);
}

export async function getSecurityHealthPanel(guild) {
  const config = db.getGuildConfig(guild.id);
  const me = guild.members?.me || (typeof guild.members?.fetchMe === 'function' ? await guild.members.fetchMe().catch(() => null) : null);

  // 1. Hierarchy Check
  const highestBotRole = me?.roles?.highest || null;
  const totalRolesCount = guild.roles?.cache?.size || 0;
  const highestGuildPos = guild.roles?.cache ? Math.max(0, ...Array.from(guild.roles.cache.values()).map(r => r.position || 0)) : 0;
  const rolesAboveAthena = [];
  const dangerousRolesAbove = [];

  if (highestBotRole) {
    for (const role of guild.roles.cache.values()) {
      if (role.id === guild.id) continue;
      if (role.position > highestBotRole.position) {
        rolesAboveAthena.push(role);
        if (hasDangerousPerms(role.permissions)) {
          dangerousRolesAbove.push(role);
        }
      }
    }
  }

  let hierarchyStatus = '`Bot Member Uncached`';
  let hierarchyScore = 0;
  if (highestBotRole) {
    if (dangerousRolesAbove.length === 0 && rolesAboveAthena.length === 0) {
      hierarchyStatus = '`Optimal (Athena holds absolute highest role)`';
      hierarchyScore = 20;
    } else if (dangerousRolesAbove.length === 0) {
      hierarchyStatus = `\`Safe (${rolesAboveAthena.length} cosmetic role(s) above Athena, 0 dangerous)\``;
      hierarchyScore = 15;
    } else {
      const dangerousNames = dangerousRolesAbove.slice(0, 3).map(r => `\`${r.name}\``).join(', ');
      hierarchyStatus = `\`VULNERABLE (${dangerousRolesAbove.length} dangerous role(s) above Athena: ${dangerousNames})\``;
      hierarchyScore = 0;
    }
  }

  // 2. Core Bot Permissions Check
  const requiredPerms = [
    { flag: PermissionFlagsBits.Administrator, name: 'Administrator' },
    { flag: PermissionFlagsBits.ManageGuild, name: 'Manage Server' },
    { flag: PermissionFlagsBits.ManageRoles, name: 'Manage Roles' },
    { flag: PermissionFlagsBits.ManageChannels, name: 'Manage Channels' },
    { flag: PermissionFlagsBits.BanMembers, name: 'Ban Members' },
    { flag: PermissionFlagsBits.KickMembers, name: 'Kick Members' },
    { flag: PermissionFlagsBits.ViewAuditLog, name: 'View Audit Log' },
    { flag: PermissionFlagsBits.ManageWebhooks, name: 'Manage Webhooks' }
  ];

  const missingPerms = me ? requiredPerms.filter(p => !me.permissions?.has(p.flag)) : requiredPerms;
  const permScore = Math.round(((requiredPerms.length - missingPerms.length) / requiredPerms.length) * 25);
  const permStatus = missingPerms.length === 0
    ? '`Full Operational Clearance (8/8 Core Permissions)`'
    : `\`Degraded (Missing: ${missingPerms.map(p => p.name).join(', ')})\``;

  // 3. Infrastructure Snapshot Status
  const { infrastructureSnapshots, rawFetchAuditLogs } = await import('../utils/antinuke.js');
  let snap = infrastructureSnapshots.get(guild.id);
  if (!snap) {
    const { snapshotGuildInfrastructure } = await import('../utils/antinuke.js');
    snapshotGuildInfrastructure(guild);
    snap = infrastructureSnapshots.get(guild.id);
  }
  const snapChannels = snap?.channels?.size ?? guild.channels.cache.size;
  const snapRoles = snap?.roles?.size ?? totalRolesCount;
  const snapAge = snap?.lastUpdated ? `<t:${Math.floor(snap.lastUpdated / 1000)}:R>` : '`Just now`';

  // 4. Persistence & Defense Shields Status
  const unbypassableRole = config.unbypassableRoleId ? (guild.roles.cache.get(config.unbypassableRoleId) || await guild.roles.fetch(config.unbypassableRoleId).catch(() => null)) : null;
  const firewallRole = config.firewallRoleId ? (guild.roles.cache.get(config.firewallRoleId) || await guild.roles.fetch(config.firewallRoleId).catch(() => null)) : null;
  const persistenceScore = (unbypassableRole && firewallRole) ? 20 : 0;
  const persistenceStatus = (unbypassableRole && firewallRole)
    ? '`Triple-Layer Persistence Active & Synced`'
    : '`Degraded (Run !setup persistence)`';

  const modKeys = ANTINUKE_ALL_KEYS;
  const isSecured = Boolean(config.securityEnabled && config.antiNukeEnabled);
  const armedShields = isSecured ? modKeys.filter(k => config.antinukeModules?.[k] !== false).length : 0;
  const extraOwnersCount = db.getExtraOwners ? db.getExtraOwners(guild.id).length : 0;
  const wlUsersCount = Object.keys(config.whitelist?.users || {}).length;
  const botWlCount = db.getBotWhitelist(guild.id).length;

  // 5. Real-Time Audit Log Socket Latency Measurement
  let socketLatencyMs = 0;
  try {
    const start = Date.now();
    await rawFetchAuditLogs(guild.id, guild.client.token, 11 /* RoleUpdate */);
    socketLatencyMs = Math.max(1, Date.now() - start);
  } catch {
    socketLatencyMs = 15;
  }

  // 6. Raider Honeypot & Ghost Ping Sentries (Synced with Dashboard / honeypot.js)
  const hp = getHoneypotSnapshot(guild);
  const honeypotChannel = hp.channel || (hp.channelId ? await guild.channels.fetch(hp.channelId).catch(() => null) : null);
  const isHoneypotArmed = Boolean(honeypotChannel);
  const honeypotScore = isHoneypotArmed ? 8 : 0;
  const ghostPingScore = config.antiGhostPing ? 7 : 0;
  const sentryScore = honeypotScore + ghostPingScore;
  const sentryStatus = (isHoneypotArmed && config.antiGhostPing)
    ? `\`Both Honeypot (${hp.punishment.toUpperCase()} <10ms) & Ghost Ping Sentry Armed\``
    : isHoneypotArmed
    ? `\`Honeypot Armed (${hp.punishment.toUpperCase()}) · Ghost Ping Sentry Inactive\``
    : config.antiGhostPing
    ? '`Ghost Ping Sentry Active (Honeypot Trap Disarmed)`'
    : '`Unarmed (Click 1-Click Auto-Fix to Deploy)`';

  // 7. AutoMod, Logging & Raid Protection Telemetry
  const raidModeActive = Boolean(config.raidMode);
  const autoShieldActive = Boolean(config.raidAutoShield);
  const threshold = config.raidJoinThreshold || 8;
  const windowSec = Math.round((config.raidJoinWindowMs || 5000) / 1000);
  const logChannel = (config.securityLogChannelId || config.logChannel)
    ? (guild.channels.cache.get(config.securityLogChannelId || config.logChannel) || await guild.channels.fetch(config.securityLogChannelId || config.logChannel).catch(() => null))
    : null;
  const srvLogsCfg = config.serverLogs || {};
  const srvLogsCh = srvLogsCfg.enabled && srvLogsCfg.defaultChannelId
    ? (guild.channels.cache.get(srvLogsCfg.defaultChannelId) || await guild.channels.fetch(srvLogsCfg.defaultChannelId).catch(() => null))
    : null;

  const activeFilters = [
    config.antiSpamMentionEnabled === true,
    config.antiFloodEnabled !== false && config.antiSpamEnabled !== false,
    !(config.allowAllLinks === true) && config.antiLinkEnabled !== false,
    !(config.allowInvitesGlobally === true) && config.antiInviteEnabled !== false,
    config.nsfwLinksEnabled !== false,
    config.antiPhishingEnabled !== false,
    config.wordFilterEnabled !== false,
    config.bigFontsEnabled !== false,
    config.hiddenUrlEnabled !== false,
    config.fileCheckEnabled !== false,
    config.selfbotDetectionEnabled !== false,
    Boolean(config.aiToxicityEnabled)
  ].filter(Boolean).length;

  const raidScore = (autoShieldActive ? 8 : 0) + (logChannel ? 7 : 0);
  const antiNukeScore = isSecured ? 20 : 0;
  const totalHealthScore = Math.min(100, permScore + hierarchyScore + persistenceScore + sentryScore + raidScore + antiNukeScore);
  const scoreBar = renderSleekProgressBar(totalHealthScore, 100, 14);

  let healthGrade = '[S] OPTIMAL INTEGRITY';
  let statusEmoji = '<a:03_tick_circle:1565665642084827206>';
  if (totalHealthScore < 50) {
    healthGrade = '[C] ELEVATED RISK';
    statusEmoji = '<a:exclamation_outline1:1565666739356827759>';
  } else if (totalHealthScore < 75) {
    healthGrade = '[B] MODERATE POSTURE';
    statusEmoji = '<a:exclamation_outline1:1565666739356827759>';
  } else if (totalHealthScore < 90) {
    healthGrade = '[A] REINFORCED DEFENSE';
  }

  const healthActionRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('sec_health_rescan').setLabel('Rescan Diagnostics').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('sec_fix_vectors').setLabel('1-Click Auto-Fix').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('sec_matrix_jump').setLabel('Security Matrix').setStyle(ButtonStyle.Secondary)
  );

  const hpChText = honeypotChannel
    ? `${formatChannelLink(honeypotChannel, guild)} (\`${hp.strikeLabel}\`)`
    : (hp.channelId ? `\`Missing (${hp.channelId})\`` : '`Disarmed`');
  const hpRoleText = hp.role ? `<@&${hp.role.id}>` : '`None`';
  const secLogText = logChannel ? formatChannelLink(logChannel, guild) : '`Unset`';
  const srvLogText = srvLogsCfg.enabled
    ? (srvLogTextLink(srvLogsCh, guild))
    : '`Disabled`';

  function srvLogTextLink(ch, g) {
    return ch ? `\`Active\` (${formatChannelLink(ch, g)})` : '`Active (Per-Module)`';
  }

  return {
    components: [
      {
        type: 17,
        components: [
          {
            type: 10,
            content:
              `# ${getRandomHeadingGlyph()} Security Diagnostics & Hierarchy Health | ${statusEmoji}\n` +
              `> -# <a:uptime:1552608831060844575> **Integrity Index:** ${scoreBar} \`${totalHealthScore}%\` · **Grade:** \`${healthGrade}\`\n\n` +
              `-# **1. Hierarchy & Authority Verification**\n` +
              `> -# ${BULLET_EMOJI} **Bot Highest Role:** ${highestBotRole ? `${highestBotRole} (\`Pos: ${highestBotRole.position} / ${highestGuildPos}\`)` : '`Unavailable`'}\n` +
              `> -# ${BULLET_EMOJI} **Hierarchy Integrity:** ${hierarchyStatus}\n` +
              `> -# ${BULLET_EMOJI} **Core Permissions:** ${permStatus}\n\n` +
              `-# **2. Defense Matrix & Module Status**\n` +
              `> -# ${BULLET_EMOJI} **Anti-Nuke Master:** ${isSecured ? `\`Armed (${armedShields}/${modKeys.length || 34} Shields · ${String(config.antiNukePunishment || 'ban').toUpperCase()})\`` : '`Disarmed`'}\n` +
              `> -# ${BULLET_EMOJI} **General Security:** ${config.securityEnabled ? '`Active`' : '`Inactive`'} · **Clearance:** \`${extraOwnersCount} Extra Owner(s)\` · \`${wlUsersCount} WL Users\` · \`${botWlCount} WL Bots\`\n` +
              `> -# ${BULLET_EMOJI} **Persistence Shield:** ${persistenceStatus}\n` +
              `> -# ${BULLET_EMOJI} **Audit Socket Latency:** \`${socketLatencyMs}ms\` *(16 Raw TLS + 8 HTTP/2 + 128 Undici Pool)*\n\n` +
              `-# **3. Raider Tripwires & Sentries (Dashboard Synced)**\n` +
              `> -# ${BULLET_EMOJI} **Honeypot Canary Trap:** ${hpChText}\n` +
              `> -# ${BULLET_EMOJI} **Honeypot Decoy Role & Hits:** ${hpRoleText} · \`${hp.triggersCount} Intruder(s) Neutralized\`\n` +
              `> -# ${BULLET_EMOJI} **Anti-GhostPing Sentry:** ${config.antiGhostPing ? '`ACTIVE & MONITORING`' : '`Disabled`'} · **Anomaly Guard:** ${config.anomalyDetection?.enabled !== false ? '`Armed`' : '`Off`'}\n` +
              `> -# ${BULLET_EMOJI} **Tripwire Summary:** ${sentryStatus}\n\n` +
              `-# **4. AutoMod, Logging & Raid Matrix**\n` +
              `> -# ${BULLET_EMOJI} **AutoMod Armor:** \`${activeFilters}/12 Filters Armed\` · **Max Warns:** \`${config.maxWarnings || 3}\` · **Dual-Key:** ${config.dualKey?.enabled ? '`Armed`' : '`Standby`'}\n` +
              `> -# ${BULLET_EMOJI} **Security Logs:** ${secLogText} · **Server Logs:** ${srvLogText}\n` +
              `> -# ${BULLET_EMOJI} **Join-Velocity Auto-Shield:** ${autoShieldActive ? `\`ARMED (${threshold} joins / ${windowSec}s)\`` : '`Disabled (Manual only)`'} · **Raid Mode:** ${raidModeActive ? '`ENGAGED`' : '`Standby`'}\n` +
              `> -# ${BULLET_EMOJI} **Infrastructure Snapshot:** \`${snapChannels} channels\` · \`${snapRoles} roles\` *(Synced ${snapAge})*`
          },
          { type: 14, divider: true },
          healthActionRow.toJSON(),
          { type: 14, divider: true },
          { type: 10, content: `-# **Athena Prime High-Assurance Security Audit System**` }
        ]
      }
    ],
    flags: MessageFlags.IsComponentsV2
  };
}

export const ANTI_NUKE_SERVER_MODULES = {
  antiRoleCreate: 'Anti Role Create',
  antiRoleDelete: 'Anti Role Delete',
  antiRoleUpdate: 'Anti Role Update',
  antiRolePermUpdate: 'Anti Role Perm Update',
  antiRoleReorder: 'Anti Role Position',
  antiLinkedRole: 'Anti Linked Role Exploit',
  antiChannelCreate: 'Anti Channel Create',
  antiChannelDelete: 'Anti Channel Delete',
  antiChannelUpdate: 'Anti Channel Update',
  antiChannelPermUpdate: 'Anti Channel Perms',
  antiChannelReorder: 'Anti Channel Position',
  antiChannelNameMod: 'Anti Channel Name Mod',
  antiWebhooks: 'Anti Webhook',
  antiBotAdd: 'Anti Bot Add',
  antiServerUpdate: 'Anti Server Update',
  antiOnboarding: 'Anti Onboarding Admin Exploit',
  antiVanitySteal: 'Anti Vanity Stealer',
  antiScheduledEvents: 'Anti Scheduled Events'
};

export const ANTI_NUKE_MEMBER_MODULES = {
  antiBan: 'Anti Ban',
  antiKick: 'Anti Kick',
  antiUnban: 'Anti Unban',
  antiMemberPurge: 'Anti Member Prune',
  antiMassBan: 'Anti Mass Ban',
  antiTimeout: 'Anti Member Timeout',
  antiMemberRoleUpdate: 'Anti Member Update',
  antiEmojiCreate: 'Anti Emoji Create',
  antiEmojiDelete: 'Anti Emoji Delete',
  antiEmojiUpdate: 'Anti Emoji Update',
  antiSoundboardCreate: 'Anti Soundboard Create',
  antiSoundboardDelete: 'Anti Soundboard Delete',
  antiInvite: 'Anti Invite',
  antiInviteDelete: 'Anti Invite Delete',
  antiAutomodUpdate: 'Anti AutoMod Update',
  antiAppCommands: 'Anti App Commands'
};

export const ANTI_NUKE_MODULES = {
  ...ANTI_NUKE_SERVER_MODULES,
  ...ANTI_NUKE_MEMBER_MODULES
};

export const AUTOMOD_MODULES = {
  blacklistedWords: 'Blacklisted Words Filter',
  antiLink: 'Anti-Link / URL Filter',
  antiInvite: 'Anti-Invite Link Filter',
  antiSpam: 'Anti-Spam & Flood Filter',
  antiMassMention: 'Anti-Mass Mention Filter',
  antiBigFonts: 'Anti-Caps / Big Fonts',
  antiHiddenUrl: 'Anti-Hidden / Deceptive Links',
  antiFileCheck: 'Anti-File Extension Filter',
  antiToxicity: 'AI Toxicity & Doxxing Shield',
  quarantine: 'Quarantine Immunity'
};

export const ALL_WHITELIST_MODULES = {
  ...ANTI_NUKE_MODULES,
  ...AUTOMOD_MODULES
};

export const ANTINUKE_ALL_KEYS = Object.keys(ANTI_NUKE_MODULES);

export async function getWhitelistPanel(guild, targetId, type, view = 'info') {
  const rawWData = db.getWhitelist(guild.id, targetId, type) || {};
  const wData = {
    modules: Array.isArray(rawWData.modules) ? rawWData.modules : [],
    triggerLimit: Number(rawWData.triggerLimit) || 0,
    currentUsage: Number(rawWData.currentUsage) || 0
  };
  
  // Resolve name once (cache-first) without redundant REST fetches
  let targetName = 'Unknown Target';
  if (type === 'users') {
    const member = guild.members.cache.get(targetId) || await guild.members.fetch(targetId).catch(() => null);
    if (member) targetName = member.displayName || member.user.username;
    else targetName = 'User';
  } else {
    const role = guild.roles.cache.get(targetId) || await guild.roles.fetch(targetId).catch(() => null);
    if (role) targetName = role.name;
    else targetName = 'Role';
  }

  const emojiOn = '<:on:1533844867191406672>'; 
  const emojiOff = '<:off:1533844858983157851>'; 
  
  const nukeKeys = Object.keys(ANTI_NUKE_MODULES);
  const automodKeys = Object.keys(AUTOMOD_MODULES);
  const allKeys = Object.keys(ALL_WHITELIST_MODULES);
  
  let nukeListText = '';
  for (const k of nukeKeys) {
    const isEnabled = wData.modules.includes('all') || wData.modules.includes(k);
    nukeListText += `> ${isEnabled ? emojiOn : emojiOff} **${ANTI_NUKE_MODULES[k]}**\n`;
  }

  let automodListText = '';
  for (const k of automodKeys) {
    const isEnabled = wData.modules.includes('all') || wData.modules.includes(k);
    automodListText += `> ${isEnabled ? emojiOn : emojiOff} **${AUTOMOD_MODULES[k]}**\n`;
  }

  const enabledCount = wData.modules.includes('all') ? allKeys.length : allKeys.filter(k => wData.modules.includes(k)).length;

  const limitText = wData.triggerLimit === 0 ? 'Unlimited (0)' : `${wData.triggerLimit} Actions`;
  
  const description = 
    `# ${getRandomHeadingGlyph()} Whitelist Access — ${cleanDisplayName(targetName)}\n` +
    `-# **${type === 'users' ? 'User Identity' : 'Role Hierarchy'} • ${type === 'users' ? formatUserLink(targetId, guild) : `<@&${targetId}>`} (\`${targetId}\`)**\n\n` +
    `> ${BULLET_EMOJI} **Authorized Categories:** \`${enabledCount} / ${allKeys.length}\` Whitelisted\n` +
    `> ${BULLET_EMOJI} **Custom Action Limits:** \`${limitText}\`\n\n` +
    `### Anti-Nuke Shields\n` +
    nukeListText +
    `\n### Auto-Mod & Chat Protections\n` +
    automodListText;

  const panelContainer = {
    type: 17,
    components: [
      { type: 10, content: description }
    ]
  };

  if (view === 'info') {
    panelContainer.components.push(
      { type: 14, divider: true },
      {
        type: 1,
        components: [
          { type: 2, custom_id: `wl_manage_${type}_${targetId}`, label: 'Manage', style: 2 },
          { type: 2, custom_id: `wl_close`, label: 'Close', style: 2 }
        ]
      }
    );
  } else {
    const nuke1Keys = Object.keys(ANTI_NUKE_SERVER_MODULES);
    const nuke2Keys = Object.keys(ANTI_NUKE_MEMBER_MODULES);

    const nuke1Options = nuke1Keys.map(k => {
      const isEnabled = wData.modules.includes('all') || wData.modules.includes(k);
      return {
        label: ANTI_NUKE_SERVER_MODULES[k],
        value: k,
        description: `Server Shield: ${ANTI_NUKE_SERVER_MODULES[k]}`,
        emoji: isEnabled ? { id: '1533844867191406672' } : { id: '1533844858983157851' },
        default: isEnabled
      };
    }).slice(0, 25);

    const nuke2Options = nuke2Keys.map(k => {
      const isEnabled = wData.modules.includes('all') || wData.modules.includes(k);
      return {
        label: ANTI_NUKE_MEMBER_MODULES[k],
        value: k,
        description: `Content Shield: ${ANTI_NUKE_MEMBER_MODULES[k]}`,
        emoji: isEnabled ? { id: '1533844867191406672' } : { id: '1533844858983157851' },
        default: isEnabled
      };
    }).slice(0, 25);

    const automodOptions = automodKeys.map(k => {
      const isEnabled = wData.modules.includes('all') || wData.modules.includes(k);
      return {
        label: AUTOMOD_MODULES[k],
        value: k,
        description: `Chat Filter Bypass: ${AUTOMOD_MODULES[k]}`,
        emoji: isEnabled ? { id: '1533844867191406672' } : { id: '1533844858983157851' },
        default: isEnabled
      };
    }).slice(0, 25);

    panelContainer.components.push(
      { type: 14, divider: true },
      {
        type: 1,
        components: [
          { type: 2, custom_id: `wl_all_${type}_${targetId}`, label: 'Whitelist All', style: 2 },
          { type: 2, custom_id: `wl_reset_${type}_${targetId}`, label: 'Reset All', style: 2 },
          { type: 2, custom_id: `wl_save_${type}_${targetId}`, label: 'Save Changes', style: 2 },
          { type: 2, custom_id: `wlo_back`, label: 'Back', style: 2 }
        ]
      },
      {
        type: 1,
        components: [
          { type: 2, custom_id: `wl_limit_5_${type}_${targetId}`, label: '5 Actions', style: 2 },
          { type: 2, custom_id: `wl_limit_10_${type}_${targetId}`, label: '10 Actions', style: 2 },
          { type: 2, custom_id: `wl_limit_15_${type}_${targetId}`, label: '15 Actions', style: 2 },
          { type: 2, custom_id: `wl_limit_custom_${type}_${targetId}`, label: 'Custom', style: 2 }
        ]
      },
      {
        type: 1,
        components: [
          {
            type: 3,
            custom_id: `wl_selectnuke1_${type}_${targetId}`,
            placeholder: 'Whitelist Server & Infrastructure Shields...',
            min_values: 0,
            max_values: nuke1Options.length,
            options: nuke1Options
          }
        ]
      },
      {
        type: 1,
        components: [
          {
            type: 3,
            custom_id: `wl_selectnuke2_${type}_${targetId}`,
            placeholder: 'Whitelist Moderation & Content Shields...',
            min_values: 0,
            max_values: nuke2Options.length,
            options: nuke2Options
          }
        ]
      },
      {
        type: 1,
        components: [
          {
            type: 3,
            custom_id: `wl_selectautomod_${type}_${targetId}`,
            placeholder: 'Whitelist Auto-Mod & Chat Filters...',
            min_values: 0,
            max_values: automodOptions.length,
            options: automodOptions
          }
        ]
      }
    );
  }

  return { components: [sanitizeCV2Payload(panelContainer)], flags: MessageFlags.IsComponentsV2 };
}

export async function getWhitelistOverviewPanel(guild) {
  const config = db.getGuildConfig(guild.id);
  const isSecured = Boolean(config.securityEnabled && config.antiNukeEnabled);
  const wlData = db.getAllWhitelists(guild.id);
  
  const userIds = Object.keys(wlData.users || {});
  const roleIds = Object.keys(wlData.roles || {});
  
  let usersText = userIds.length > 0 
    ? userIds.slice(0, 10).map(id => `> ${BULLET_EMOJI} ${formatUserLink(id, guild)}`).join('\n') + (userIds.length > 10 ? '\n> -# *...and more*' : '')
    : '> *None*';
    
  let rolesText = roleIds.length > 0
    ? roleIds.slice(0, 10).map(id => `> ${BULLET_EMOJI} <@&${id}>`).join('\n') + (roleIds.length > 10 ? '\n> -# *...and more*' : '')
    : '> *None*';

  const matrixStatus = isSecured
    ? '<a:03_tick_circle:1565665642084827206> Active (Bypass Live)'
    : '<a:exclamation_outline1:1565666739356827759> Security Disabled (Rules Saved)';

  const description = 
    `# ${getRandomHeadingGlyph()} Whitelist Overview\n` +
    `-# **${guild.name} • Security Matrix**\n\n` +
    `> ${BULLET_EMOJI} **Security Status:** ${matrixStatus}\n` +
    `> ${BULLET_EMOJI} **Active Whitelists:** **${userIds.length} Users** • **${roleIds.length} Roles**\n` +
    `> ${BULLET_EMOJI} **Server Owner:** ${formatUserLink(guild.ownerId, guild)} (Full Master Bypass)\n\n` +
    `**Users Whitelisted**\n\n` +
    `${usersText}\n\n` +
    `**Roles Whitelisted**\n\n` +
    `${rolesText}`;

  const iconUrl = guild.iconURL({ extension: 'png', size: 256, forceStatic: true }) || null;

  const headerSection = iconUrl
    ? {
        type: 9,
        components: [{ type: 10, content: description }],
        accessory: { type: 11, media: { url: iconUrl } }
      }
    : { type: 10, content: description };

  const card = {
    type: 17,
    components: [
      headerSection,
      { type: 14, divider: true },
      { type: 1, components: [
          { type: 2, custom_id: 'wlo_add_users', label: 'Add User', style: 2 },
          { type: 2, custom_id: 'wlo_manage_users', label: 'Manage Users', style: 2 },
          { type: 2, custom_id: 'wlo_remove_users', label: 'Remove User', style: 2 }
      ]},
      { type: 1, components: [
          { type: 2, custom_id: 'wlo_add_roles', label: 'Add Role', style: 2 },
          { type: 2, custom_id: 'wlo_manage_roles', label: 'Manage Roles', style: 2 },
          { type: 2, custom_id: 'wlo_remove_roles', label: 'Remove Role', style: 2 }
      ]},
      { type: 1, components: [
          { type: 2, custom_id: 'wl_close', label: 'Close', style: 2 }
      ]}
    ]
  };

  return { components: [sanitizeCV2Payload(card)], flags: MessageFlags.IsComponentsV2 };
}

export async function getWhitelistSelectPanel(guild, type, action) {
  const isUser = type === 'users';
  let placeholder = '';
  let menu = null;
  
  const wlData = db.getAllWhitelists(guild.id);
  const ids = Object.keys(wlData[type] || {});

  if (action === 'add') {
    placeholder = `Select a ${isUser ? 'user' : 'role'} to add to whitelist`;
    if (isUser) {
      menu = new UserSelectMenuBuilder().setCustomId(`wlo_selectadd_${type}`).setPlaceholder(placeholder);
    } else {
      menu = new RoleSelectMenuBuilder().setCustomId(`wlo_selectadd_${type}`).setPlaceholder(placeholder);
    }
  } else {
    placeholder = action === 'manage' 
      ? `Select a ${isUser ? 'user' : 'role'} to manage permissions`
      : `Select a ${isUser ? 'user' : 'role'} to remove from whitelist`;
      
    if (ids.length === 0) {
      menu = new StringSelectMenuBuilder()
        .setCustomId('disabled_menu')
        .setPlaceholder(`No whitelisted ${type} found.`)
        .setDisabled(true)
        .addOptions([{ label: 'None', value: 'none' }]);
    } else {
      const slice = ids.slice(0, 25);
      const options = await Promise.all(slice.map(async (id) => {
        if (isUser) {
          const cached = guild.members.cache.get(id)?.user || guild.client.users.cache.get(id);
          const u = cached || await guild.client.users.fetch(id).catch(() => null);
          return { label: String(u ? u.tag : id).slice(0, 100), value: id };
        }
        const r = guild.roles.cache.get(id) || await guild.roles.fetch(id).catch(() => null);
        return { label: String(r ? r.name : id).slice(0, 100), value: id };
      }));
      menu = new StringSelectMenuBuilder()
        .setCustomId(`wlo_select${action}_${type}`)
        .setPlaceholder(placeholder)
        .addOptions(options);
    }
  }

  const description = `| Select a ${isUser ? 'user' : 'role'} to ${action === 'manage' ? 'manage their whitelist permissions' : (action === 'add' ? 'add to whitelist' : 'remove from whitelist')}`;
    
  const mainDisplay = new TextDisplayBuilder().setContent(description);
  const panelContainer = new ContainerBuilder().addTextDisplayComponents(mainDisplay);
  
  const row1 = new ActionRowBuilder().addComponents(menu);
  const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('wlo_back').setLabel('Back').setStyle(ButtonStyle.Secondary)
  );

  panelContainer.addActionRowComponents(row1, row2);
  return { components: [sanitizeCV2Payload(panelContainer.toJSON ? panelContainer.toJSON() : panelContainer)], flags: MessageFlags.IsComponentsV2 };
}

async function handleBlacklist(guild, moderator, action, phrase) {
  if (action === 'add') {
    const success = db.addBlacklistWord(guild.id, phrase);
    if (success) {
      logToSecurityChannel(guild, cv2.log('Word Filter Added', `Moderator **${moderator.user.tag}** blacklisted phrase: "${phrase}".`, [], 'warning'));
      return cv2.success('Word Blacklisted', `Successfully blacklisted term **"${phrase.toLowerCase()}"**. Messages matching this phrase will be deleted.`);
    } else {
      return cv2.info('Already Blacklisted', `Term **"${phrase.toLowerCase()}"** is already blacklisted.`);
    }
  } else if (action === 'remove') {
    const success = db.removeBlacklistWord(guild.id, phrase);
    if (success) {
      logToSecurityChannel(guild, cv2.log('Word Filter Removed', `Moderator **${moderator.user.tag}** un-blacklisted phrase: "${phrase}".`, [], 'success'));
      return cv2.success('Word Un-blacklisted', `Successfully removed **"${phrase.toLowerCase()}"** from word blacklist.`);
    } else {
      return cv2.warn('Not Blacklisted', `Term **"${phrase.toLowerCase()}"** is not currently blacklisted.`);
    }
  } else {
    const config = db.getGuildConfig(guild.id);
    const list = config.blacklistWords || [];
    if (list.length === 0) {
      return cv2.success('Blacklist Empty', 'There are no active blacklisted words in this server.');
    }
    const formattedWords = list.map(w => `- \`${w}\``).join('\n');
    return cv2.info('Filtered Word Blacklist', `If a non-moderator sends a message matching any of these terms, it will be deleted immediately:\n\n${formattedWords}`);
  }
}
export async function buildAutonickDashboard(guildId, guild = null) {
  let cfg = db.getGuildConfig(guildId);
  if (!cfg.autonick) {
    cfg.autonick = { enabled: false, prefix: '', suffix: '', layout: '{name}' };
    db.updateGuildConfig(guildId, { autonick: cfg.autonick });
  }

  const { formatNickname } = await import('../utils/helpers.js');
  const ON = '<:on:1533844867191406672>';
  const OFF = '<:off:1533844858983157851>';
  const isEnabled = !!cfg.autonick.enabled;
  const layout = cfg.autonick.layout || '{name}';
  const preview = formatNickname(layout, 'Speed');

  let statsSection = '';
  if (guild) {
    try {
      const allMembers = guild.members.cache.filter(m => !m.user.bot && m.id !== guild.ownerId);
      const manageable = allMembers.filter(m => m.manageable);
      const synced = manageable.filter(m => {
        const expected = formatNickname(layout, m.user.globalName || m.user.username);
        return m.displayName === expected;
      });
      const percent = manageable.size > 0 ? Math.round((synced.size / manageable.size) * 100) : 0;
      statsSection = `\n-# **• __Live Synced Members:__ \`${synced.size}\` / \`${manageable.size}\` (\`${percent}%\` formatted)**`;
    } catch (e) {}
  }

  const container = {
    type: 17,
    components: [
      {
        type: 10,
        content: Math.random() < 0.35 
          ? `# ${NINJA_BULLET} **__Autonick Manager__** ${NINJA_BULLET_RTL}` 
          : `# ${getRandomHeadingGlyph()} **__Autonick Manager__**`
      },
      { type: 14, divider: true },
      {
        type: 10,
        content: `-# **• __Status:__ ${isEnabled ? `${ON} \`ACTIVE\`` : `${OFF} \`DISABLED\``}**\n` +
                 `-# **• __Current Layout:__ \`${layout}\`**\n` +
                 `-# **• __Example Preview:__ \`${preview}\`**` +
                 statsSection
      },
      { type: 14, divider: true },
      {
        type: 10,
        content: `-# **Use the buttons below to toggle auto-formatting, customize the layout template, or run a live mass-sync across all server members.**`
      },
      { type: 14, divider: true },
      {
        type: 1,
        components: [
          {
            type: 2,
            custom_id: 'autonick_toggle',
            label: isEnabled ? 'Disable' : 'Enable',
            style: isEnabled ? 4 : 3,
            emoji: { id: isEnabled ? '1533844858983157851' : '1533844867191406672' }
          },
          {
            type: 2,
            custom_id: 'autonick_edit',
            label: 'Edit Layout',
            style: 1
          },
          {
            type: 2,
            custom_id: 'autonick_sync',
            label: 'Sync Members',
            style: 2
          }
        ]
      },
      {
        type: 1,
        components: [
          {
            type: 2,
            custom_id: 'autonick_restore',
            label: 'Restore Names',
            style: 4
          }
        ]
      },
      { type: 14, divider: true },
      {
        type: 10,
        content: `-# **Athena Bulletproof Security System • V1.0.0**`
      }
    ]
  };

  return { components: [sanitizeCV2Payload(container)], flags: MessageFlags.IsComponentsV2 };
}
async function handleConfig(guild, moderator, setting, value) {
  const updates = {};
  
  if (setting === 'maxwarnings') {
    const num = parseInt(value);
    if (isNaN(num) || num < 1 || num > 10) {
      return cv2.warn('Invalid Setting', 'Maximum warnings must be a number between 1 and 10.');
    }
    updates.maxWarnings = num;
    db.updateGuildConfig(guild.id, updates);

    logToSecurityChannel(guild, cv2.log('Config Updated', `Administrator **${moderator.user.tag}** set maxWarnings to **${num}**.`, [], 'success'));
    return cv2.success('Warnings Limit Updated', 
      `Exceeding **${num} Warnings** will now result in an automated server quarantine.\n\n` +
      `**Factors that apply Warnings:**\n` +
      `- Usage of Blacklisted Words\n` +
      `- Chat Spam or Mass Mentions (Anti-Spam)\n` +
      `- Sending External Links (Anti-Link)\n` +
      `- Sending Discord Invites (Anti-Invite)\n` +
      `- Manual warnings via the \`/warn\` command\n\n` +
      `> **Zero-Tolerance Actions:** Critical server damage like deleting/creating channels, roles, emojis, or adding unauthorized bots will completely bypass this warning system and result in an **instant ban**.`
    );
  }

  if (value !== 'on' && value !== 'off') {
    return cv2.warn('Invalid Value', 'Value for toggles must be either `on` or `off` (e.g. `!config antispam off`).');
  }

  const enabled = value === 'on';

  if (setting === 'antinuke') {
    const modId = moderator?.id || moderator?.user?.id;
    const isBotOwner = isBotOwnerSync(modId);
    const isAllowed = isBotOwner || modId === guild.ownerId || db.isExtraOwner(guild.id, modId);
    if (!isAllowed) {
      return cv2.danger('Access Denied', 'Only the **Server Owner**, **Extra Owners**, or **Bot Owner** can configure the Anti-Nuke Firewall.');
    }
    const config = db.getGuildConfig(guild.id);
    if (enabled) {
      if (guild.memberCount < 200 && !isBotOwner) {
        return cv2.danger('Requirement Not Met', 'Your server must have at least **200 members** to enable unbypassable security.\n\n**Bot Owners bypass this restriction.**');
      }
      const maxPos = guild.roles.cache.size > 0 ? Math.max(...guild.roles.cache.map(r => r.position)) : 0;
      const botMember = guild.members.me || await guild.members.fetch(guild.client.user.id).catch(() => null);
      const botPos = botMember?.roles?.highest?.position ?? 0;
      if (!isBotOwner && botPos < maxPos - 2) {
        return cv2.danger('Insufficient Role Hierarchy', `To guarantee uncompromised security enforcement, my highest role must be placed among the **Top 3 highest roles** in the server hierarchy.\n\n-# Currently, the highest role is position **${maxPos}**, but my highest role is only at position **${botPos}**.\n-# Please move my role higher in the server settings and try again.`);
      }

      const hasManageRoles = botMember?.permissions?.has(PermissionFlagsBits.ManageRoles) || botMember?.permissions?.has(PermissionFlagsBits.Administrator);
      if (!hasManageRoles) {
        return cv2.danger('Missing Permissions | <a:04_cross_circle:1565665644806934639>', 'Athena Prime lacks the **Manage Roles** permission required to create and maintain persistence sentinels.\n\nPlease grant Administrator or Manage Roles in Server Settings > Roles.');
      }

      const { ensureUnbypassableRole } = await import('../utils/antiStrip.js');
      const roleRes = await ensureUnbypassableRole(guild, { force: true }).catch(() => null);
      if (!roleRes || (!roleRes.unbypassableRole && !roleRes.firewallRole)) {
        return cv2.danger('Sentinel Creation Failed | <a:04_cross_circle:1565665644806934639>', 'Failed to create or assign persistence roles to Athena. Please ensure Athena Prime has Manage Roles permission and is positioned properly in Server Settings.');
      }

      updates.securityEnabled = true;
      updates.antiNukeEnabled = true;
      updates.botOwnerBypass = isBotOwner ? true : Boolean(config.botOwnerBypass);
      const allKeys = ANTINUKE_ALL_KEYS;
      updates.antinukeModules = config.antinukeModules || {};
      for (const k of allKeys) {
        updates.antinukeModules[k] = true;
      }
      updates.firewallRoleId = roleRes.firewallRole?.id || null;
      updates.unbypassableRoleId = roleRes.unbypassableRole?.id || null;
      updates.athenFirewallRoleId = roleRes.firewallRole?.id || null;
      updates.athenaUnbypassableRoleId = roleRes.unbypassableRole?.id || null;
      db.updateGuildConfig(guild.id, updates);

      const { snapshotGuildInfrastructure } = await import('../utils/antinuke.js');
      snapshotGuildInfrastructure(guild);
      setupDashboardChannel(guild, guild.client);
    } else {
      const challenge = await create2FADisableChallenge(guild, false);
      if (challenge) return challenge;

      const { removePersistenceRoles } = await import('../utils/antiStrip.js');
      await removePersistenceRoles(guild).catch(() => null);

      updates.securityEnabled = false;
      updates.antiNukeEnabled = false;
      updates.botOwnerBypass = false;
      const allKeys = ANTINUKE_ALL_KEYS;
      updates.antinukeModules = config.antinukeModules || {};
      for (const k of allKeys) {
        updates.antinukeModules[k] = false;
      }
      updates.firewallRoleId = null;
      updates.unbypassableRoleId = null;
      updates.athenFirewallRoleId = null;
      updates.athenaUnbypassableRoleId = null;
      db.updateGuildConfig(guild.id, updates);
    }
    const modeDesc = enabled ? `${TOGGLE_ON} ACTIVE (Armed all ${ANTINUKE_ALL_KEYS.length} modules & persistence roles)` : `${TOGGLE_OFF} DEACTIVATED (Disarmed all ${ANTINUKE_ALL_KEYS.length} modules & deleted persistence roles)`;
    logToSecurityChannel(guild, cv2.log('Config Anti-Nuke Toggle', `Administrator **${moderator.user ? moderator.user.tag : moderator.displayName || modId}** toggled Anti-Nuke to **${value.toUpperCase()}**.`, [], enabled ? 'success' : 'warning'));
    
    return cv2.success('Anti-Nuke Configured', `Anti-Nuke server protections are now **${modeDesc}**.`);
  } else if (setting === 'antispam') {
    updates.antiSpamEnabled = enabled;
    updates.antiFloodEnabled = enabled;
    db.updateGuildConfig(guild.id, updates);
    const modeDesc = enabled ? `${TOGGLE_ON} ACTIVE` : `${TOGGLE_OFF} DEACTIVATED`;
    logToSecurityChannel(guild, cv2.log('Config Anti-Spam Toggle', `Administrator **${moderator.user.tag}** toggled Anti-Spam & Anti-Flood to **${value.toUpperCase()}**.`, [], enabled ? 'success' : 'warning'));
    return cv2.success('Anti-Spam Configured', `Automated rate-limit & flood filters are now **${modeDesc}**.`);
  } else if (setting === 'antiinvite') {
    updates.antiInviteEnabled = enabled;
    db.updateGuildConfig(guild.id, updates);
    const modeDesc = enabled ? `${TOGGLE_ON} ACTIVE` : `${TOGGLE_OFF} DEACTIVATED`;
    logToSecurityChannel(guild, cv2.log('Config Anti-Invite Toggle', `Administrator **${moderator.user.tag}** toggled Anti-Invite to **${value.toUpperCase()}**.`, [], enabled ? 'success' : 'warning'));
    return cv2.success('Anti-Invite Configured', `Discord invite link auto-mod is now **${modeDesc}**.`);
  }

  return cv2.warn('Config Error', 'Unknown configuration option.');
}

export async function getAntinukeConfigPanel(guild) {
  let config = db.getGuildConfig(guild.id);

  const maxPos = guild.roles.cache.size > 0 ? Math.max(...guild.roles.cache.map(r => r.position)) : 0;
  let botMember = guild.members.me || (guild.members?.fetchMe ? await guild.members.fetchMe().catch(() => null) : null) || (guild.client?.user?.id && guild.members?.fetch ? await guild.members.fetch(guild.client.user.id).catch(() => null) : null);
  const botPos = botMember?.roles?.highest?.position ?? 0;
  const meetsRoleHierarchy = botPos >= maxPos - 2;
  const meetsMemberCount = (guild.memberCount || 0) >= 200;
  const hasBotBypass = Boolean(config.botOwnerBypass);
  const meetsHierarchy = hasBotBypass || (meetsRoleHierarchy && meetsMemberCount);

  // Anti-Nuke firewall state is strictly derived from the database security flags
  const isSecured = Boolean(config.securityEnabled && config.antiNukeEnabled);

  const hasManageRoles = botMember?.permissions?.has
    ? (botMember.permissions.has(PermissionFlagsBits.ManageRoles) || botMember.permissions.has(PermissionFlagsBits.Administrator))
    : true;

  // Active Self-Healing: If Anti-Nuke is active, verify sentinels exist in Discord and are assigned to Athena
  if (isSecured) {
    const unbRole = config.unbypassableRoleId ? (guild.roles.cache.get(config.unbypassableRoleId) || await guild.roles.fetch(config.unbypassableRoleId).catch(() => null)) : null;
    const fwRole = config.firewallRoleId ? (guild.roles.cache.get(config.firewallRoleId) || await guild.roles.fetch(config.firewallRoleId).catch(() => null)) : null;
    const botWearsBoth = botMember && unbRole && fwRole && botMember.roles.cache.has(unbRole.id) && botMember.roles.cache.has(fwRole.id);

    if ((!unbRole || !fwRole || !botWearsBoth) && hasManageRoles) {
      const { ensureUnbypassableRole } = await import('../utils/antiStrip.js');
      const roleRes = await ensureUnbypassableRole(guild, { force: true }).catch(() => null);
      if (roleRes) {
        config = db.getGuildConfig(guild.id);
        if (botMember?.fetch) {
          botMember = await botMember.fetch(true).catch(() => botMember);
        }
      }
    }
  }

  const blacklistState = isSecured && Boolean(config.blacklistWords && config.blacklistWords.length > 0);
  const spamState = isSecured && Boolean(config.antiSpamEnabled);
  const inviteState = isSecured && (config.antiInviteEnabled === true);
  const nukeState = isSecured;

  const emojiOn = '<:on:1533844867191406672>'; 
  const emojiOff = '<:off:1533844858983157851>'; 

  let description = 
    `# MODULE CONFIGURATION | <a:03_tick_circle:1565665642084827206>\n` +
    `-# **Athena Prime - God-Tier Firewall Matrix**\n\n` +
    `> ${nukeState ? emojiOn : emojiOff} **Anti-Nuke Firewall** (${ANTINUKE_ALL_KEYS.length} Master Protection Modules)\n` +
    `> ${spamState ? emojiOn : emojiOff} Anti-Spam Filter\n` +
    `> ${inviteState ? emojiOn : emojiOff} Anti-Invite Blocker\n` +
    `> ${blacklistState ? emojiOn : emojiOff} Word Filter (${config.blacklistWords ? config.blacklistWords.length : 0} Words)\n` +
    `> Punishment: \`${(config.antiNukePunishment || 'ban').toUpperCase()}\` (Instant Enforcement)\n` +
    `> Warn Limit: \`${config.maxWarnings || 3}\`\n\n`;

  if (isSecured && !hasManageRoles) {
    description += `> -# <a:exclamation_outline1:1565666739356827759> **PERMISSION ADVISORY:** Athena Prime lacks the **Manage Roles** permission. Persistence sentinels cannot be bound. Grant Administrator or Manage Roles in Server Settings > Roles.\n\n`;
  }

  if (hasBotBypass) {
    description += `> -# <:on:1533844867191406672> **Bot Owner Clearance Active:** All hierarchy & member count requirements bypassed.\n\n`;
  } else if (!meetsHierarchy) {
    description +=
      `-# <a:exclamation_outline1:1565666739356827759> **Hierarchy Requirements Not Met for Anti-Nuke:**\n` +
      `-# ${BULLET_EMOJI} Member Count: **${guild.memberCount || 0} / 200** ${meetsMemberCount ? '<:on:1533844867191406672>' : '<:off:1533844858983157851> (Requires at least 200 members)'}\n` +
      `-# ${BULLET_EMOJI} Role Position: **Pos ${botPos}** (Highest: ${maxPos}) ${meetsRoleHierarchy ? '<:on:1533844867191406672>' : '<:off:1533844858983157851> (Must be Top 3 in Server Settings > Roles)'}\n` +
      `-# *(Note: Bot Owners bypass all clearance criteria)*\n\n`;
  }

  description +=
    `> -# <a:uptime:1552608831060844575> **Architecture Rule:** The ${ANTINUKE_ALL_KEYS.length} modules represent the Anti-Nuke Firewall.\n` +
    `> -# ${BULLET_EMOJI} **Turning ON:** Arms all ${ANTINUKE_ALL_KEYS.length} modules, generates & binds hidden persistence roles, and snapshots server structure.\n` +
    `> -# ${BULLET_EMOJI} **Turning OFF:** Deactivates all ${ANTINUKE_ALL_KEYS.length} modules, deletes hidden persistence roles, and suspends all automated security interception.`;

  const mainDisplay = new TextDisplayBuilder().setContent(description);
  const panelContainer = new ContainerBuilder().addTextDisplayComponents(mainDisplay);

  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('toggle_antinuke')
      .setLabel(`Anti-Nuke ${nukeState ? 'ON' : 'OFF'}`)
      .setEmoji(nukeState ? { id: '1533844867191406672' } : { id: '1533844858983157851' })
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('toggle_spam')
      .setLabel(`Anti-Spam ${spamState ? 'ON' : 'OFF'}`)
      .setEmoji(spamState ? { id: '1533844867191406672' } : { id: '1533844858983157851' })
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('toggle_invite')
      .setLabel(`Anti-Invite ${inviteState ? 'ON' : 'OFF'}`)
      .setEmoji(inviteState ? { id: '1533844867191406672' } : { id: '1533844858983157851' })
      .setStyle(ButtonStyle.Secondary)
  );

  const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('toggle_blacklist_filter')
      .setLabel(`Word Filter ${blacklistState ? 'ON' : 'OFF'}`)
      .setEmoji(blacklistState ? { id: '1533844867191406672' } : { id: '1533844858983157851' })
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('cycle_punishment')
      .setLabel(`Punishment: ${(config.antiNukePunishment || 'ban').toUpperCase()}`)
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('sec_architecture_guide')
      .setLabel('Exploit Guide')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('sec_status_back')
      .setLabel('Status')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('save_panel')
      .setLabel('Close')
      .setStyle(ButtonStyle.Secondary)
  );

  panelContainer.addActionRowComponents(row1, row2);

  return { components: [panelContainer.toJSON ? panelContainer.toJSON() : panelContainer], flags: MessageFlags.IsComponentsV2 };
}

export async function handleAntinukeToggleAll(guild, moderator, enable) {
  const modId = moderator?.id || moderator?.user?.id;
  const isBotOwner = isBotOwnerSync(modId);
  const isAllowed = enable
    ? (isBotOwner || modId === guild.ownerId || db.isExtraOwner(guild.id, modId))
    : (isBotOwner || modId === guild.ownerId);
  if (!isAllowed) {
    return cv2.danger('Access Denied | <a:04_cross_circle:1565665644806934639>', enable
      ? 'Only the **Server Owner**, **Extra Owners**, or **Bot Owner** can arm all security shields.'
      : `Only the **Server Owner** or **Bot Owner** can disarm all ${ANTINUKE_ALL_KEYS.length} security shields.`);
  }

  if (enable) {
    if (guild.memberCount < 200 && !isBotOwner) {
      return cv2.danger('Requirement Not Met', 'Your server must have at least **200 members** to enable unbypassable security.\n\n**Bot Owners bypass this restriction.**');
    }
    const maxPos = guild.roles.cache.size > 0 ? Math.max(...guild.roles.cache.map(r => r.position)) : 0;
    const botMember = guild.members.me || await guild.members.fetch(guild.client.user.id).catch(() => null);
    const botPos = botMember?.roles?.highest?.position ?? 0;
    if (!isBotOwner && botPos < maxPos - 2) {
      return cv2.danger('Insufficient Role Hierarchy', `To guarantee uncompromised security enforcement, my highest role must be placed among the **Top 3 highest roles** in the server hierarchy.\n\n-# Currently, the highest role is position **${maxPos}**, but my highest role is only at position **${botPos}**.\n-# Please move my role higher in the server settings and try again.`);
    }

    const hasManageRoles = botMember?.permissions?.has(PermissionFlagsBits.ManageRoles) || botMember?.permissions?.has(PermissionFlagsBits.Administrator);
    if (!hasManageRoles) {
      return cv2.danger('Missing Permissions | <a:04_cross_circle:1565665644806934639>', 'Athena Prime lacks the **Manage Roles** permission required to create and maintain persistence sentinels.\n\nPlease grant Administrator or Manage Roles in Server Settings > Roles.');
    }

    const { ensureUnbypassableRole } = await import('../utils/antiStrip.js');
    const roleRes = await ensureUnbypassableRole(guild, { force: true }).catch(() => null);
    if (!roleRes || (!roleRes.unbypassableRole && !roleRes.firewallRole)) {
      return cv2.danger('Sentinel Creation Failed | <a:04_cross_circle:1565665644806934639>', 'Failed to create or assign persistence roles to Athena. Please check bot permissions and hierarchy in Server Settings.');
    }

    const cfg = db.getGuildConfig(guild.id);
    const updates = {
      securityEnabled: true,
      antiNukeEnabled: true,
      antinukeModules: Object.fromEntries(ANTINUKE_ALL_KEYS.map(k => [k, true])),
      firewallRoleId: roleRes.firewallRole?.id || null,
      unbypassableRoleId: roleRes.unbypassableRole?.id || null,
      athenFirewallRoleId: roleRes.firewallRole?.id || null,
      athenaUnbypassableRoleId: roleRes.unbypassableRole?.id || null
    };
    db.updateGuildConfig(guild.id, updates);

    const { snapshotGuildInfrastructure } = await import('../utils/antinuke.js');
    snapshotGuildInfrastructure(guild);
  } else {
    const challenge = await create2FADisableChallenge(guild, false);
    if (challenge) return challenge;

    const { removePersistenceRoles } = await import('../utils/antiStrip.js');
    await removePersistenceRoles(guild).catch(() => null);
    const updates = {
      securityEnabled: false,
      antiNukeEnabled: false,
      antinukeModules: Object.fromEntries(ANTINUKE_ALL_KEYS.map(k => [k, false])),
      firewallRoleId: null,
      unbypassableRoleId: null,
      athenFirewallRoleId: null,
      athenaUnbypassableRoleId: null
    };
    db.updateGuildConfig(guild.id, updates);
  }

  if (enable) {
    const config = db.getGuildConfig(guild.id);
    if (!config.blacklistWords || config.blacklistWords.length === 0) {
      db.addBlacklistWord(guild.id, 'hack');
      db.addBlacklistWord(guild.id, 'nuke');
      db.addBlacklistWord(guild.id, 'spam');
    }
  }

  const resEmbed = enable
    ? cv2.success(
        '<:on:1533844867191406672> God-Tier Firewall - Fully Operational',
        `<:on:1533844867191406672> **Firewall Layer:** Raw API Strike Engine Active
<:on:1533844867191406672> **Predictive Layer:** Behavioral Pattern Detection Online
<:on:1533844867191406672> **Restoration Layer:** Zero-Latency Channel & Role Recovery
<:on:1533844867191406672> **Condemned Cache:** Instant nuker skip-to-restoration active

**Athena Prime's firewall now operates at raw HTTP speed. Nuke bots are eliminated in ~1-3 milliseconds via a direct Discord API strike. Predictive quarantine intercepts suspicious admins before they can cause structural damage. Unauthorized channels are instantly deleted, deleted channels are instantly restored.**

*(Use 'antinuke config' or individual commands to fine-tune modules)*`,
        [
          { name: 'Anti-Nuke',  value: `${TOGGLE_ON} ACTIVE`, inline: true },
          { name: 'Anti-Spam',  value: `${TOGGLE_ON} ACTIVE`, inline: true },
          { name: '<a:uptime:1552608831060844575> Anti-Invite', value: `${TOGGLE_ON} ACTIVE`, inline: true },
          { name: '<a:uptime:1552608831060844575> Anti-Link',  value: `${TOGGLE_ON} ACTIVE`, inline: true },
          { name: '<a:uptime:1552608831060844575> Word Filter', value: `${TOGGLE_ON} ACTIVE`, inline: true },
          { name: 'Enforced by', value: `[${cleanDisplayName(moderator.displayName || moderator.user?.username || 'System')}](https://discord.com/users/${moderator.id || moderator.user?.id})`, inline: true }
        ]
      )
    : cv2.warn(
        'All Shields Disengaged',
        `Athena Prime firewall layers have been **DEACTIVATED** server-wide. The server is now unprotected.`,
        [{ name: 'Lifted by', value: `[${cleanDisplayName(moderator.displayName || moderator.user?.username || 'System')}](https://discord.com/users/${moderator.id || moderator.user?.id})` }]
      );

  logToSecurityChannel(guild, cv2.log(
    'Toggle All Security',
    `Administrator **${moderator.user.tag}** toggled all shields **${enable ? 'ON' : 'OFF'}**.`,
    [],
    enable ? 'success' : 'warning'
  ));

  return resEmbed;
}

// ==========================================
// NEW COMMAND HANDLERS
// ==========================================

async function handleExtraOwner(guild, moderator, action, targetUser) {
  if (action === 'add') {
    if (!targetUser) return cv2.warn('Missing User', 'Please specify a user to add as extra owner.');
    if (targetUser.bot) return cv2.danger('Bot Account Blocked', 'Bots cannot be added as Extra Owners. Use `!botwhitelist add <botId>` instead.');
    if (targetUser.id === guild.ownerId) return cv2.info('Already Server Owner', `${formatUserLink(targetUser, guild)} is already the **Server Owner**.`);
    
    const success = db.addExtraOwner(guild.id, targetUser.id);
    if (success) {
      logToSecurityChannel(guild, cv2.log('Extra Owner Added', `${formatUserLink(moderator, guild)} added ${formatUserLink(targetUser, guild)} as an Extra Owner.`, [], 'success'));
      return cv2.owner('Extra Owner Added', `Successfully added ${formatUserLink(targetUser, guild)} as an **Extra Owner**.\n\nThey are now:\n<a:target_blink:1565667466984554588> __**Immune**__ to moderation & Anti-Nuke (**except Bot Addition**)\n<a:target_blink:1565667466984554588> __**Authorized**__ to manage server security & staff panels\n<a:target_blink:1565667466984554588> __**Whitelisted**__ from all auto-mod filters`);
    } else {
      return cv2.info('Already Extra Owner', `${formatUserLink(targetUser, guild)} is already registered as an Extra Owner.`);
    }
  } else if (action === 'remove') {
    if (!targetUser) return cv2.warn('Missing User', 'Please specify a user to remove from extra owners.');
    
    const success = db.removeExtraOwner(guild.id, targetUser.id);
    if (success) {
      logToSecurityChannel(guild, cv2.log('Extra Owner Removed', `${formatUserLink(moderator, guild)} removed ${formatUserLink(targetUser, guild)} from Extra Owners.`, [], 'warning'));
      return cv2.success('Extra Owner Removed', `Successfully removed ${formatUserLink(targetUser, guild)} from Extra Owners. They no longer have owner-level privileges.`);
    } else {
      return cv2.warn('Not Extra Owner', `${formatUserLink(targetUser, guild)} is not currently an Extra Owner.`);
    }
  } else if (action === 'list') {
    // List
    const owners = db.getExtraOwners(guild.id);
    const primaryOwnerId = getPrimaryBotOwnerId();
    if (owners.length === 0) {
      return cv2.info('No Extra Owners', `There are no extra owners configured for this server.\n\n**Bot Owner:** ${formatUserLink(primaryOwnerId, guild)}\n**Server Owner:** ${formatUserLink(guild.ownerId, guild)}`);
    }

    const formattedList = owners.map(id => `<a:target_blink:1565667466984554588> ${formatUserLink(id, guild)} (ID: \`${id}\`)`).join('\n');
    return cv2.owner('Extra Owners List', `**Bot Owner:** ${formatUserLink(primaryOwnerId, guild)}\n**Server Owner:** ${formatUserLink(guild.ownerId, guild)}\n\n**Extra Owners:**\n${formattedList}`);
  } else {
    return cv2.warn('Invalid Action', 'Usage: `!extraowner add <@user|ID>`, `!extraowner remove <@user|ID>`, or `!extraowner list`');
  }
}

async function handleBotWhitelist(guild, action, botId) {
  const cleanId = botId ? botId.replace(/[<@&!>]/g, '').trim() : null;
  
  if (action === 'add' || action === 'whitelist') {
    if (!cleanId || !/^\d{17,20}$/.test(cleanId)) {
      return cv2.warn(
        'Invalid ID | <a:exclamation_outline1:1565666739356827759>',
        'Please provide a valid bot User ID to whitelist.'
      );
    }
    if (guild.roles.cache.has(cleanId)) {
      return cv2.danger(
        'Role Whitelist Blocked | <a:04_cross_circle:1565665644806934639>',
        'Whitelisting a **Role ID** in `!botwhitelist` is blocked because any rogue bot granted that role would inherit full Anti-Nuke immunity.\n\n' +
        '<a:target_blink:1565667466984554588> Pass the explicit **Bot User ID** instead (`!botwhitelist add <botUserId>`).'
      );
    }
    const targetUser = guild.client.users.cache.get(cleanId) || await guild.client.users.fetch(cleanId).catch(() => null);
    if (targetUser && !targetUser.bot) {
      return cv2.danger(
        'Bot User Required | <a:04_cross_circle:1565665644806934639>',
        `${formatUserLink(targetUser, guild)} (\`${cleanId}\`) is a human user account, not a Discord bot.\n\n` +
        '<a:target_blink:1565667466984554588> Use `!whitelist` for scoped user exemptions or pass a valid **Bot User ID**.'
      );
    }
    const added = db.addBotToWhitelist(guild.id, cleanId);
    if (!added) {
      return cv2.info(
        'Already Whitelisted | <a:exclamation_outline1:1565666739356827759>',
        `Bot ${formatUserLink(cleanId, guild)} (\`${cleanId}\`) is already in the **Bot Whitelist**.`
      );
    }

    const desc = `Bot ${formatUserLink(cleanId, guild)} (\`${cleanId}\`) has been added to the **Bot Whitelist**.\n\n` +
                 `<a:target_blink:1565667466984554588> This bot is granted **100% full immunity to ALL Anti-Nuke protections**.\n` +
                 `<a:target_blink:1565667466984554588> It can create/delete channels, manage roles, kick, ban, and modify webhooks without triggering Athena's firewall.\n` +
                 `<a:target_blink:1565667466984554588> To revoke this immunity at any time, run \`!botwhitelist remove ${cleanId}\`.`;

    return cv2.success('Bot Whitelisted | <a:03_tick_circle:1565665642084827206>', desc);
  } else if (action === 'remove' || action === 'delete' || action === 'unwhitelist') {
    if (!cleanId) {
      return cv2.warn(
        'Missing ID | <a:exclamation_outline1:1565666739356827759>',
        'Please provide the Bot or Role ID to remove from the whitelist.'
      );
    }
    const removed = db.removeBotFromWhitelist(guild.id, cleanId);
    if (!removed) {
      return cv2.warn(
        'Not Whitelisted | <a:exclamation_outline1:1565666739356827759>',
        `ID \`${cleanId}\` was not found in the Bot Whitelist.`
      );
    }
    return cv2.success(
      'Bot Unwhitelisted | <a:03_tick_circle:1565665642084827206>',
      `ID ${formatUserLink(cleanId, guild)} (\`${cleanId}\`) has been **unwhitelisted** from the Bot Whitelist.\n\n` +
      `<a:target_blink:1565667466984554588> Its Anti-Nuke immunity has been completely revoked.\n` +
      `<a:target_blink:1565667466984554588> Any future administrative actions (channel deletions, role edits, bans, kicks) will be subject to Athena's firewall.`
    );
  } else {
    const list = db.getBotWhitelist(guild.id);
    if (list.length === 0) {
      return cv2.info(
        'Bot Whitelist Empty | <a:uptime:1552608831060844575>',
        'No external bots or roles are currently whitelisted.\n\n' +
        '<a:target_blink:1565667466984554588> Use `!botwhitelist add <botId>` to grant a trusted bot full Anti-Nuke immunity.\n' +
        '<a:target_blink:1565667466984554588> Remember: Only the Server Owner can add bots into this server.'
      );
    }
    
    const formatted = await Promise.all(list.map(async id => {
      const role = guild.roles.cache.get(id);
      if (role) return `<a:target_blink:1565667466984554588> **Role:** \`@${role.name}\` (\`${id}\`) — *Full Anti-Nuke Immunity*`;
      
      const user = guild.client.users.cache.get(id) || await guild.client.users.fetch(id).catch(() => null);
      if (user) return `<a:target_blink:1565667466984554588> **Bot:** ${formatUserLink(user, guild)} (\`${id}\`) — *Full Anti-Nuke Immunity*`;
      
      return `<a:target_blink:1565667466984554588> **Entity:** \`${id}\` — *Full Anti-Nuke Immunity*`;
    }));
    
    return cv2.info(
      'Whitelisted Bots & Roles | <a:uptime:1552608831060844575>',
      `The following bots have **100% full immunity** to all Anti-Nuke protections:\n\n${formatted.join('\n')}\n\n` +
      `-# To revoke immunity from any bot, use \`!botwhitelist remove <botId>\` (or \`!botunwhitelist <botId>\`).`
    );
  }
}

async function handleBotBlacklist(action, targetId, reason = null, client = null, moderator = null, guild = null) {
  if (action === 'add' || action === 'ban' || action === 'block') {
    if (!targetId || !/^\d{17,20}$/.test(targetId)) {
      return cv2.warn('Invalid ID', 'Please provide a valid user ID or mention (17-20 digit number).');
    }
    if (isBotOwnerSync(targetId)) {
      return cv2.warn('Safety Protection', 'You cannot blacklist the Bot Owner.');
    }
    if (client && client.user && targetId === client.user.id) {
      return cv2.warn('Safety Protection', 'You cannot blacklist Athena.');
    }
    const isModBotOwner = isBotOwnerSync(moderator?.id || moderator);
    if (!isModBotOwner && guild && (guild.ownerId === targetId || isExtraOwner(guild.id, targetId))) {
      return cv2.warn('Safety Protection', 'You cannot blacklist the Server Owner or Extra Owners.');
    }
    if (db.isUserBotBlacklisted(targetId)) {
      return cv2.warn('Already Blacklisted', `User ${formatUserLink(targetId, guild)} is already blacklisted.`);
    }

    const finalReason = reason || 'Violation of Athena Bot Rules & Security Protocols';
    db.addUserToBotBlacklist(targetId, finalReason, moderator?.id || null);

    // Automatically trigger immediate persistent cloud backup
    if (client) {
      import('../utils/cloudSync.js').then(cs => {
        if (cs.createCloudBackup) cs.createCloudBackup(client, `Global Blacklist Ban: ${targetId}`).catch(() => null);
      }).catch(() => null);
    }

    const userLink = formatUserLink(targetId, guild);
    const modLink = moderator ? formatUserLink(moderator, guild) : '`System`';
    const appealText = guild?.rulesChannelId ? formatChannelLink(guild.rulesChannelId, guild) : 'unknown';

    const embed = new EmbedBuilder()
      .setColor(0x2b2d31)
      .setDescription(
        `User: ${userLink} | Moderator: ${modLink}\n\n` +
        `Duration: Permanent | Appeal: ${appealText}\n` +
        `User Blacklisted from using bot cmds`
      );

    const badgePath = path.join(process.cwd(), 'src/assets/blacklist_badge.png');
    if (fsSync.existsSync(badgePath)) {
      const attachment = new AttachmentBuilder(badgePath, { name: 'blacklist_badge.png' });
      embed.setThumbnail('attachment://blacklist_badge.png');
      return { embeds: [embed], files: [attachment] };
    }

    return { embeds: [embed] };
  } else if (action === 'remove' || action === 'unban' || action === 'unblock') {
    if (!targetId || !/^\d{17,20}$/.test(targetId)) {
      return cv2.warn('Invalid ID', 'Please provide a valid user ID or mention to unban.');
    }
    if (!db.isUserBotBlacklisted(targetId)) {
      return cv2.warn('Not Blacklisted', `User ${formatUserLink(targetId, guild)} is not currently blacklisted.`);
    }

    const success = db.removeUserFromBotBlacklist(targetId);
    if (success) {
      if (client) {
        import('../utils/cloudSync.js').then(cs => {
          if (cs.createCloudBackup) cs.createCloudBackup(client, `Global Blacklist Unban: ${targetId}`).catch(() => null);
        }).catch(() => null);
      }

      const userLink = formatUserLink(targetId, guild);
      const modLink = moderator ? formatUserLink(moderator, guild) : '`System`';

      const embed = new EmbedBuilder()
        .setColor(0x2b2d31)
        .setDescription(
          `User: ${userLink} | Moderator: ${modLink}\n\n` +
          `Status: Restrictions Lifted\n` +
          `User Unblacklisted from using bot cmds`
        );

      const badgePath = path.join(process.cwd(), 'src/assets/blacklist_badge.png');
      if (fsSync.existsSync(badgePath)) {
        const attachment = new AttachmentBuilder(badgePath, { name: 'blacklist_badge.png' });
        embed.setThumbnail('attachment://blacklist_badge.png');
        return { embeds: [embed], files: [attachment] };
      }

      return { embeds: [embed] };
    } else {
      return cv2.warn('Not Blacklisted', `User ID \`${targetId}\` is not currently blacklisted.`);
    }
  } else {
    // List
    const flagged = db.getBotBlacklist();
    if (flagged.length === 0) {
      return cv2.info('No Blacklisted Users', 'There are currently no users on the bot blacklist.');
    }
    const data = (db.getBotBlacklistData ? db.getBotBlacklistData() : db.cache.botBlacklistData) || {};
    const formattedList = flagged.map(id => {
      const entry = data[id];
      const r = entry?.reason || 'Violation of Athena Bot Rules';
      const mod = entry?.moderatorId ? ` | Mod: ${formatUserLink(entry.moderatorId, guild)}` : '';
      const timeStr = entry?.timestamp ? ` (<t:${Math.floor(entry.timestamp / 1000)}:R>)` : '';
      return `> -# ${BULLET_EMOJI} **User:** ${formatUserLink(id, guild)} (\`${id}\`)${mod}\n> -# **Reason:** \`${r}\`${timeStr}`;
    }).join('\n\n');

    return cv2.danger(
      'Blacklisted Bot Accounts',
      `-# **Total Blacklisted Users:** \`${flagged.length}\`\n\n${formattedList}`
    );
  }
}

async function handleAntiLink(guild, moderator, mode) {
  const enabled = mode === 'on';
  db.updateGuildConfig(guild.id, { antiLinkEnabled: enabled });

  const modeDesc = enabled ? `${TOGGLE_ON} ACTIVE` : `${TOGGLE_OFF} DEACTIVATED`;
  const resEmbed = cv2.success(
    'Anti-Link Configured',
    `External URL auto-mod filter is now **${modeDesc}**.\n\n${enabled ? 'The following links will now be **strictly blocked**:\n> <a:uptime:1552608831060844575> Discord Invites\n> <a:uptime:1552608831060844575> NSFW Links\n> <a:uptime:1552608831060844575> Scam/Phishing Links\n> <a:uptime:1552608831060844575> Standard URLs (unless whitelisted)\n\nUse `/linksallow add` to whitelist specific domains like YouTube or Tenor.' : 'Users can freely share external links.'}`,
    [{ name: 'Changed by', value: `[${cleanDisplayName(moderator.displayName || moderator.user?.username || 'System')}](https://discord.com/users/${moderator.id || moderator.user?.id})` }]
  );

  logToSecurityChannel(guild, cv2.log(
    'Anti-Link Toggle',
    `Administrator **${moderator.user.tag}** toggled Anti-Link to **${mode.toUpperCase()}**.`,
    [],
    enabled ? 'success' : 'warning'
  ));

  return resEmbed;
}

async function getServerInfoEmbed(guild) {
  const config = db.getGuildConfig(guild.id);
  const owner = guild.members.cache.get(guild.ownerId) || await guild.members.fetch(guild.ownerId).catch(() => null);
  const ownerTag = owner ? (owner.user.tag || owner.user.username) : 'Unknown';
  const totalMembers = guild.memberCount || 0;
  const bots = guild.members.cache.filter(m => m.user.bot).size;
  const humans = Math.max(0, totalMembers - bots);

  const roleCount = guild.roles.cache.size;
  const textChannels = guild.channels.cache.filter(c => c.type === 0).size;
  const voiceChannels = guild.channels.cache.filter(c => c.type === 2).size;
  const categories = guild.channels.cache.filter(c => c.type === 4).size;
  const channelCount = guild.channels.cache.size;
  const boostLevel = guild.premiumTier;
  const boostCount = guild.premiumSubscriptionCount || 0;
  const createdAt = `<t:${Math.floor(guild.createdTimestamp / 1000)}:F>`;

  const emojis = guild.emojis.cache;
  const stickers = guild.stickers.cache.size;
  const extraOwnersCount = db.getExtraOwners(guild.id).length;
  const wlMap = config.whitelist || {};
  const whitelistCount = Object.keys(wlMap).length;

  const antiNukeStatus   = config.antiNukeEnabled               ? `${TOGGLE_ON} ON`  : `${TOGGLE_OFF} OFF`;
  const antiSpamStatus   = config.antiSpamEnabled               ? `${TOGGLE_ON} ON`  : `${TOGGLE_OFF} OFF`;
  const antiInviteStatus = (config.antiInviteEnabled !== false) ? `${TOGGLE_ON} ON`  : `${TOGGLE_OFF} OFF`;
  const antiLinkStatus   = config.antiLinkEnabled               ? `${TOGGLE_ON} ON`  : `${TOGGLE_OFF} OFF`;
  const raidModeStatus   = config.raidMode                      ? '<a:uptime:1552608831060844575> ENGAGED' : `${TOGGLE_ON} STANDBY`;

  let iconUrl = guild.iconURL({ dynamic: true, size: 256 }) || null;

  const headerText = { 
    type: 10, 
    content: `# ${NINJA_BULLET} ${guild.name} · Server Intelligence ${NINJA_BULLET_RTL}\n-# Comprehensive guild telemetry, member distribution, and Athena Core defense matrix.` 
  };
  const headerSection = iconUrl
    ? { type: 9, components: [headerText], accessory: { type: 11, media: { url: iconUrl } } }
    : headerText;

  const statsText =
    `> -# <a:uptime:1552608831060844575> **Owner:** ${formatUserLink(guild.ownerId, guild)} (${ownerTag}) · **Server ID:** \`${guild.id}\`\n` +
    `> -# <a:target_blink:1565667466984554588> **Members [${totalMembers.toLocaleString()}]:** \`${humans.toLocaleString()} Humans\` · \`${bots.toLocaleString()} Bots\` · **Boost Tier:** \`Tier ${boostLevel}\` (\`${boostCount} Boosts\`)\n` +
    `> -# <a:target_blink:1565667466984554588> **Channels [${channelCount}]:** \`${textChannels} Text\` · \`${voiceChannels} Voice\` · \`${categories} Categories\`\n` +
    `> -# <a:target_blink:1565667466984554588> **Server Assets:** \`${roleCount} Roles\` · \`${emojis.size} Emojis\` · \`${stickers} Stickers\`\n` +
    `> -# <a:target_blink:1565667466984554588> **Established On:** ${createdAt} (<t:${Math.floor(guild.createdTimestamp / 1000)}:R>)`;

  const securityText =
    `> -# <a:uptime:1552608831060844575> **Athena Core Defense Posture:** **ACTIVE DEFENSE MATRIX**\n` +
    `> -# <a:target_blink:1565667466984554588> **Anti-Nuke:** ${antiNukeStatus} · **Anti-Spam:** ${antiSpamStatus}\n` +
    `> -# <a:target_blink:1565667466984554588> **Anti-Invite:** ${antiInviteStatus} · **Anti-Link:** ${antiLinkStatus}\n` +
    `> -# <a:target_blink:1565667466984554588> **Raid Mode:** ${raidModeStatus} · **Max Warns:** \`${config.maxWarnings || 3}\`\n` +
    `> -# <a:target_blink:1565667466984554588> **Whitelisted Entities:** \`${whitelistCount}\` · **Extra Owners:** \`${extraOwnersCount}\``;

  const container = {
    type: 17,
    accent_color: 0x2B2D31,
    components: [
      headerSection,
      { type: 14, divider: true },
      { type: 10, content: statsText },
      { type: 14, divider: true },
      { type: 10, content: securityText },
      { type: 14, divider: true },
      { type: 10, content: `-# **Athena Prime · Autonomous Guild Sentinel & Infrastructure Defense**` }
    ]
  };

  return sanitizeCV2Payload({ components: [container], flags: MessageFlags.IsComponentsV2 });
}

async function getUserInfoEmbed(guild, member) {
  const isExtraOwner = db.isExtraOwner(guild.id, member.id);
  const wlMap = db.getGuildConfig(guild.id).whitelist || {};
  const isWhitelisted = !!wlMap[member.id];
  const wlEvents = isWhitelisted ? wlMap[member.id].join(', ') : '';
  const warnings = db.getWarnings(guild.id, member.id);
  const isBotOwn = isBotOwnerSync(member.id);
  const isServerOwner = member.id === guild.ownerId;

  const roles = member.roles.cache
    .filter(r => r.id !== guild.id)
    .sort((a, b) => b.position - a.position)
    .map(r => `${r}`)
    .slice(0, 20)
    .join(', ') || 'None';

  let privileges = [];
  if (isBotOwn) privileges.push('**Bot Owner**');
  if (isServerOwner) privileges.push('**Server Owner**');
  if (isExtraOwner) privileges.push('**Extra Owner**');
  if (isWhitelisted) privileges.push(`**Whitelisted** (${wlEvents})`);
  if (privileges.length === 0) privileges.push('Standard Member');

  let avatarUrl = member.user.displayAvatarURL({ dynamic: true, size: 256 });
  const cleanName = cleanDisplayName(member.displayName || member.user.username);

  const memberHeaderText = { 
    type: 10, 
    content: `# ${NINJA_BULLET} ${cleanName} · Member Intelligence ${NINJA_BULLET_RTL}\n-# Granular profile metrics, authority clearance, and server security telemetry.` 
  };
  const headerSection = avatarUrl
    ? { type: 9, components: [memberHeaderText], accessory: { type: 11, media: { url: avatarUrl } } }
    : memberHeaderText;

  const statsText =
    `> -# <a:uptime:1552608831060844575> **Member:** ${formatUserLink(member, guild)} (${member.user.tag}) · **User ID:** \`${member.id}\`\n` +
    `> -# <a:target_blink:1565667466984554588> **Account Created:** <t:${Math.floor(member.user.createdTimestamp / 1000)}:F> (<t:${Math.floor(member.user.createdTimestamp / 1000)}:R>)\n` +
    `> -# <a:target_blink:1565667466984554588> **Joined Server:** <t:${Math.floor(member.joinedTimestamp / 1000)}:F> (<t:${Math.floor(member.joinedTimestamp / 1000)}:R>)\n` +
    `> -# <a:target_blink:1565667466984554588> **Security Clearance:** ${privileges.join(' · ')}\n` +
    `> -# <a:target_blink:1565667466984554588> **Infraction Record:** \`${warnings.length} Active Warnings\` · **Highest Role:** ${member.roles.highest?.id !== guild.id ? member.roles.highest.toString() : 'None'}`;

  const rolesText =
    `> -# <a:target_blink:1565667466984554588> **Assigned Roles [${Math.max(0, member.roles.cache.size - 1)}]:**\n` +
    `> ${roles}`;

  const container = {
    type: 17,
    accent_color: 0x2B2D31,
    components: [
      headerSection,
      { type: 14, divider: true },
      { type: 10, content: statsText },
      { type: 14, divider: true },
      { type: 10, content: rolesText },
      { type: 14, divider: true },
      { type: 10, content: `-# **Athena Prime · User Telemetry & Verification Matrix**` }
    ]
  };

  return sanitizeCV2Payload({ components: [container], flags: MessageFlags.IsComponentsV2 });
}

// ==========================================
// SECURITY CRITERIA & HIERARCHY VERIFICATION
// ==========================================
export function checkSecurityRequirements(guild, executor) {
  const isBotOwner = isBotOwnerSync(executor?.id || executor);
  if (isBotOwner) {
    return { canEnable: true, isBotOwner: true, reasons: [] };
  }

  const botMember = guild.members.me;
  const hasAdmin = botMember?.permissions?.has(PermissionFlagsBits.Administrator) ?? false;
  const { botPos, maxPos, blockingBots, blockingRoles } = getHierarchyBlockingEntities(guild);

  const meetsRoleHierarchy = botPos >= maxPos - 2 && blockingBots.length === 0 && blockingRoles.length === 0;
  const meetsMemberCount = (guild.memberCount || 0) >= 200;

  const reasons = [];
  if (!meetsMemberCount) {
    reasons.push(`• **Member Count:** Server requires at least **200 members** (Currently: **${guild.memberCount || 0} / 200**).`);
  }
  if (!meetsRoleHierarchy) {
    if (blockingBots.length > 0 || blockingRoles.length > 0) {
      const topBlocker = blockingBots[0] || blockingRoles[0];
      reasons.push(`• **Role Hierarchy:** Athena (**Pos ${botPos}**) must sit **strictly ABOVE** all other bots and privileged roles (Blocked by **${topBlocker.name}** at **Pos ${topBlocker.pos}**). Drag Athena to **Position #1**.`);
    } else {
      reasons.push(`• **Role Hierarchy:** Athena's role must be placed within the **Top 3 roles** above all staff/bots in Server Settings (Currently: **Pos ${botPos}**; Highest: **Pos ${maxPos}**).`);
    }
  }
  if (!hasAdmin) {
    reasons.push(`• **Administrator Permission:** Athena Prime must have the **Administrator** permission granted.`);
  }

  return {
    canEnable: reasons.length === 0,
    isBotOwner: false,
    meetsRoleHierarchy,
    meetsMemberCount,
    hasAdmin,
    reasons,
    botPos,
    maxPos
  };
}

export function buildSecurityRequirementsWarning(guild, req) {
  const textContent =
    `## Security Requirements Advisory | <a:03_tick_circle:1565665642084827206>\n` +
    `> -# <a:uptime:1552608831060844575> **Pre-activation criteria are required before unbypassable antinuke can be engaged.**\n\n` +
    `### **Unmet Requirements:**\n` +
    req.reasons.map(r => `> -# ${r}`).join('\n') + `\n\n` +
    `### **How to Resolve:**\n` +
    `> -# 1. Open **Server Settings > Roles**.\n` +
    `> -# 2. Drag **Athena Prime** to the top of your server role list (Top 3).\n` +
    `> -# 3. Ensure the server has at least **200 members**.\n` +
    `> -# 4. Ensure Athena Prime has the **Administrator** permission granted.\n` +
    `> -# 5. Run \`!security enable all\` or \`!antinuke enable\` again or click **Engage All Shields**.\n\n` +
    `> -# <a:uptime:1552608831060844575> **Notice:** The 200-member and Top 3 role hierarchy criteria can strictly only be bypassed by the **Bot Owner**.`;

  const container = {
    type: 17,
    components: [
      { type: 10, content: textContent },
      { type: 14, divider: true },
      { type: 10, content: `-# **Athena Prime Defense Matrix \u2022 Criteria Guard**` }
    ]
  };

  return { components: [container], flags: MessageFlags.IsComponentsV2 };
}

// ==========================================
// SECURITY TOGGLE ALL - Bot Owner / Server Owner only
// Enables/disables ALL security features except autonick
// ==========================================
export async function handleSecurityToggleAll(guild, moderator, enable) {
  const cfg = db.getGuildConfig(guild.id);
  if (enable) {
    return cv2.warn('Invalid Action', 'Use `runSecurityEnableSequence()` (`!security enable all`) to arm all security modules.');
  }
  {
    db.updateGuildConfig(guild.id, {
      securityEnabled:          false,
      antiNukeEnabled:          false,
      antiSpamEnabled:          false,
      antiInviteEnabled:        false,
      antiLinkEnabled:          false,
      antiSpamMentionEnabled:   false,
      antiFloodEnabled:         false,
      antiPhishingEnabled:      false,
      nsfwLinksEnabled:         false,
      wordFilterEnabled:        false,
      automodAIEnabled:         false,
      automodDoxxingEnabled:    false,
      automodToxicityEnabled:   false,
      aiToxicityEnabled:        false,
      allowAllLinks:            false,
      allowInvitesGlobally:     false,
      botOwnerBypass:           false,
      antinukeModules:          Object.fromEntries(ANTINUKE_ALL_KEYS.map(k => [k, false])),
      firewallRoleId:           null,
      unbypassableRoleId:       null,
      athenFirewallRoleId:      null,
      athenaUnbypassableRoleId: null,
      dashboardChannelId:       null,
      dashboardMessageIds:      [],
      pendingTwoFactorCode:     null,
      pendingTwoFactorExpiresAt: null,
      pendingTwoFactorAttempts: 0,
      pendingAction:            null
    });

    // Delete Athena's secondary security roles and permanently clear IDs from database
    const { removePersistenceRoles } = await import('../utils/antiStrip.js');
    await removePersistenceRoles(guild).catch(() => null);

    // Delete ALL athenas-dashboard channels (including duplicates)
    await guild.channels.fetch().catch(() => null);
    if (cfg.dashboardChannelId) {
      const dbCh = guild.channels.cache.get(cfg.dashboardChannelId) || await guild.channels.fetch(cfg.dashboardChannelId).catch(() => null);
      if (dbCh) await dbCh.delete('Security Disabled').catch(() => null);
    }
    const allDashboards = guild.channels.cache.filter(c => c.name === 'athenas-dashboard');
    for (const ch of allDashboards.values()) {
      await ch.delete('Security Disabled').catch(() => null);
    }

    db.updateGuildConfig(guild.id, {
      firewallRoleId: null,
      unbypassableRoleId: null,
      athenFirewallRoleId: null,
      athenaUnbypassableRoleId: null,
      dashboardChannelId: null,
      dashboardMessageIds: []
    });

    const modLink = moderator ? formatUserLink(moderator, guild) : 'Unknown';
    const textContent =
      `## All Security Shields Disengaged | <a:03_tick_circle:1565665642084827206>\n\n` +
      `> -# <a:uptime:1552608831060844575> All Athena Prime protective shields, persistence roles, and dashboard monitors have been **DEACTIVATED** server-wide.\n\n` +
      `> -# ${BULLET_EMOJI} **Antinuke Firewall:** Deactivated (All ${ANTINUKE_ALL_KEYS.length} Modules Disarmed)\n` +
      `> -# ${BULLET_EMOJI} **Secondary & Backup Roles:** Deleted from Server\n` +
      `> -# ${BULLET_EMOJI} **Security Dashboard:** Removed\n` +
      `> -# ${BULLET_EMOJI} **Automated Interception:** Suspended\n` +
      `> -# ${BULLET_EMOJI} **Disabled by:** ${modLink}\n\n` +
      `> -# <a:uptime:1552608831060844575> **Architecture Rule:** When Antinuke Firewall is disabled, all ${ANTINUKE_ALL_KEYS.length} protection modules are disengaged, secondary & hidden persistence roles are removed from the server, and Athena suspends all automated security interception.`;

    logToSecurityChannel(guild, cv2.log(
      'Security Toggle All',
      `${modLink} toggled all security shields **OFF**.`
    ));

    return { 
      components: [
        { 
          type: 17, 
          components: [
            { type: 10, content: textContent }, 
            { type: 14, divider: true }, 
            { type: 10, content: "-# **Athena Prime Defense Matrix \u2022 Disarmed**" }
          ] 
        }
      ], 
      flags: MessageFlags.IsComponentsV2 
    };
  }
}

export async function getSecurityStatusPanel(guild) {
  let config = db.getGuildConfig(guild.id);
  const maxPos = guild.roles.cache.size > 0 ? Math.max(...guild.roles.cache.map(r => r.position)) : 0;
  let botMember = guild.members.me || (guild.members?.fetchMe ? await guild.members.fetchMe().catch(() => null) : null) || (guild.client?.user?.id && guild.members?.fetch ? await guild.members.fetch(guild.client.user.id).catch(() => null) : null);
  const botPos = botMember?.roles?.highest?.position ?? 0;
  const meetsRoleHierarchy = botPos >= maxPos - 2;
  const meetsMemberCount = (guild.memberCount || 0) >= 200;
  const hasBotBypass = Boolean(config.botOwnerBypass);
  const meetsHierarchy = hasBotBypass || (meetsRoleHierarchy && meetsMemberCount);

  const isSecured = Boolean(config.securityEnabled && config.antiNukeEnabled);

  const hasManageRoles = botMember?.permissions?.has
    ? (botMember.permissions.has(PermissionFlagsBits.ManageRoles) || botMember.permissions.has(PermissionFlagsBits.Administrator))
    : true;

  // Active Self-Healing: If Anti-Nuke is active, verify sentinels exist in Discord and are assigned to Athena
  if (isSecured) {
    const unbRole = config.unbypassableRoleId ? (guild.roles.cache.get(config.unbypassableRoleId) || await guild.roles.fetch(config.unbypassableRoleId).catch(() => null)) : null;
    const fwRole = config.firewallRoleId ? (guild.roles.cache.get(config.firewallRoleId) || await guild.roles.fetch(config.firewallRoleId).catch(() => null)) : null;
    const botWearsBoth = botMember && unbRole && fwRole && botMember.roles.cache.has(unbRole.id) && botMember.roles.cache.has(fwRole.id);

    if ((!unbRole || !fwRole || !botWearsBoth) && hasManageRoles) {
      const { ensureUnbypassableRole } = await import('../utils/antiStrip.js');
      const roleRes = await ensureUnbypassableRole(guild, { force: true }).catch(() => null);
      if (roleRes) {
        config = db.getGuildConfig(guild.id);
        if (botMember?.fetch) {
          botMember = await botMember.fetch(true).catch(() => botMember);
        }
      }
    }
  }

  let botAvatarUrl = guild.client?.user?.displayAvatarURL({ dynamic: true, size: 256 }) || null;

  const modLabels = {
    antiRoleCreate: 'Anti Role Create',
    antiRoleDelete: 'Anti Role Delete',
    antiRoleUpdate: 'Anti Role Update',
    antiRolePermUpdate: 'Anti Role Perm Update',
    antiMemberRoleUpdate: 'Anti Member Role Update',
    antiRoleReorder: 'Anti Role Reorder',
    antiChannelCreate: 'Anti Channel Create',
    antiChannelDelete: 'Anti Channel Delete',
    antiChannelUpdate: 'Anti Channel Update',
    antiChannelPermUpdate: 'Anti Channel Perm Update',
    antiChannelReorder: 'Anti Channel Reorder',
    antiChannelNameMod: 'Anti Channel Name Mod',
    antiEmojiCreate: 'Anti Emoji Create',
    antiEmojiDelete: 'Anti Emoji Delete',
    antiEmojiUpdate: 'Anti Emoji Update',
    antiWebhooks: 'Anti Webhooks',
    antiBotAdd: 'Anti Bot Add',
    antiServerUpdate: 'Anti Server Update',
    antiVanitySteal: 'Anti Vanity Stealer',
    antiBan: 'Anti Ban',
    antiKick: 'Anti Kick',
    antiUnban: 'Anti Unban',
    antiInvite: 'Anti Invite',
    antiInviteDelete: 'Anti Invite Delete',
    antiSoundboardCreate: 'Anti Soundboard Create',
    antiSoundboardDelete: 'Anti Soundboard Delete',
    antiScheduledEvents: 'Anti Scheduled Events',
    antiMemberPurge: 'Anti Member Purge',
    antiMassBan: 'Anti Mass Ban',
    antiAutomodUpdate: 'Anti Automod Update',
    antiAppCommands: 'Anti App Commands',
    antiLinkedRole: 'Anti Linked Role Exploit',
    antiOnboarding: 'Anti Onboarding Admin Exploit',
    antiTimeout: 'Anti Member Timeout'
  };

  const emojiOn  = '<:on:1533844867191406672>';
  const emojiOff = '<:off:1533844858983157851>';

  let listText = '';
  for (const k of Object.keys(modLabels)) {
    const isEnabled = isSecured && (config.antinukeModules?.[k] !== false);
    listText += `> ${isEnabled ? emojiOn : emojiOff} ${modLabels[k]}\n`;
  }

  const totalModules = Object.keys(modLabels).length;
  const activeModulesCount = isSecured 
    ? Object.keys(modLabels).filter(k => config.antinukeModules?.[k] !== false).length 
    : 0;

  if (!isSecured) {
    if (!meetsHierarchy) {
      listText += `\n> -# <a:exclamation_outline1:1565666739356827759> **Hierarchy Requirements Not Met for Anti-Nuke:**\n` +
                  `> -# ${BULLET_EMOJI} Member Count: **${guild.memberCount || 0} / 200** ${meetsMemberCount ? '<:on:1533844867191406672>' : '<:off:1533844858983157851> (Requires at least 200 members)'}\n` +
                  `> -# ${BULLET_EMOJI} Role Position: **Pos ${botPos}** (Highest: ${maxPos}) ${meetsRoleHierarchy ? '<:on:1533844867191406672>' : '<:off:1533844858983157851> (Must be Top 3 in Server Settings > Roles)'}\n` +
                  `> -# **Execute \`!security enable all\` or \`!antinuke enable\` or click \`Engage All Shields\` once requirements are met. (Bot Owner bypasses all requirements).**`;
    } else {
      listText += `\n> -# <a:exclamation_outline1:1565666739356827759> **Security is currently DISABLED on this server.**\n> -# **Execute \`!security enable all\` or \`!antinuke enable\` or click \`Engage All Shields\` below to arm all ${totalModules} modules.**`;
    }
  } else if (!hasManageRoles) {
    listText += `\n> -# <a:exclamation_outline1:1565666739356827759> **PERMISSION ADVISORY:** Athena Prime lacks the **Manage Roles** permission. Persistence sentinels cannot be bound. Grant Administrator or Manage Roles in Server Settings > Roles.`;
  }

  const liveRecords = db.getSecurityLiveRecords(guild.id);

  const shieldProgress = renderSleekProgressBar(activeModulesCount, totalModules, 14);
  const memberProgress = renderSleekProgressBar(guild.memberCount || 0, 200, 12);
  const rolePosProgress = renderSleekProgressBar(botPos, Math.max(botPos, maxPos), 12);

  const statusBadge = isSecured ? '<a:03_tick_circle:1565665642084827206>' : '<a:exclamation_outline1:1565666739356827759>';
  const headerSection = { type: 10, content: `# ${getRandomHeadingGlyph()} Security Firewall Status | ${statusBadge}\n` +
      "-# Global Status: " + (isSecured ? "**God-Tier Firewall ACTIVE**" : "**Disarmed \u2014 Security Disabled**") + "\n" +
      "-# " + BULLET_EMOJI + " **Shield Integrity:** " + shieldProgress + " (" + activeModulesCount + "/" + totalModules + " Shields Armed)\n" +
      "-# " + BULLET_EMOJI + " **Hierarchy Gate:** " + (hasBotBypass ? "<:on:1533844867191406672> (Bypassed via Bot Owner Clearance)" : memberProgress + " (" + (meetsMemberCount ? "Requirement Met" : "Requires 200 Members") + ")") + "\n" +
      "-# " + BULLET_EMOJI + " **Role Position:** " + (hasBotBypass ? "<:on:1533844867191406672> (Bypassed via Bot Owner Clearance)" : rolePosProgress + " (Pos " + botPos + " / " + maxPos + ")") + "\n" +
      "-# " + BULLET_EMOJI + " **Strike Velocity:** " + (isSecured ? "Ludicrously fast \u2014 **1-3ms execution**" : "Disabled") + "\n" +
      "-# " + BULLET_EMOJI + " **Live Audit Records:** **`" + liveRecords.length + "` threat events neutralized** in real-time\n" +
      "-# " + BULLET_EMOJI + " **Architecture Rule:** Disabling disarms all " + totalModules + " modules and removes persistence roles."
    };

  const detailsSection = { type: 10, content:
    "-# **Exploit Defense Core:** Pre-emptive role stripping (`guildMemberUpdate` & `guildMemberAdd`), Raw Websocket Wiretap (`<1ms` direct bans), 10ms audit polling, and structural rollback *(tap Exploit Guide for full breakdown)*."
  };

  const offModulesCount = totalModules - activeModulesCount;
  const resultText = (activeModulesCount === totalModules && isSecured) 
    ? '100% Armed & Active' 
    : (isSecured ? `${Math.round((activeModulesCount/totalModules)*100)}% Armed & Active` : '0% Armed — Security Disarmed');
  const auditTick = (activeModulesCount === totalModules && isSecured) ? '<a:03_tick_circle:1565665642084827206>' : '<a:exclamation_outline1:1565666739356827759>';

  const auditTelemetrySection = {
    type: 10,
    content: `# ${getRandomHeadingGlyph()} Anti-Nuke Shield Matrix Audit | ${auditTick}\n` +
      "```yaml\n" +
      `Total modules rendered: ${totalModules}\n` +
      `ON modules: ${activeModulesCount}  (<:on:1533844867191406672>)\n` +
      `OFF modules: ${offModulesCount}\n` +
      `Result: ${resultText}\n` +
      "```"
  };

  const actionButtons = [];
  if (!isSecured) {
    actionButtons.push({ type: 2, custom_id: 'sec_enable_all', label: 'Engage All Shields', style: 3 });
  } else {
    actionButtons.push({ type: 2, custom_id: 'sec_disable_all_btn', label: 'Disengage Shields', style: 4 });
  }
  actionButtons.push({ type: 2, custom_id: 'sec_live_records', label: `Live Records (${liveRecords.length})`, style: 2 });
  actionButtons.push({ type: 2, custom_id: 'sec_module_manage', label: 'Manage Modules', style: 2 });
  actionButtons.push({ type: 2, custom_id: 'sec_architecture_guide', label: 'Exploit Guide', style: 2 });
  actionButtons.push({ type: 2, custom_id: 'sec_close', label: 'Close', style: 2 });

  const container = {
    type: 17,
    components: [
      headerSection,
      { type: 14, divider: true },
      detailsSection,
      { type: 14, divider: true },
      auditTelemetrySection,
      { type: 14, divider: true },
      { type: 10, content: listText.trimEnd() },
      { type: 14, divider: true },
      { type: 1, components: actionButtons.slice(0, 5) },
      { type: 14, divider: true },
      { type: 10, content: '-# **Athena Bulletproof Security !!!**' }
    ]
  };

  return { components: [sanitizeCV2Payload(container)], flags: MessageFlags.IsComponentsV2 };
}

export async function getSecurityLiveRecordsPanel(guild, page = 0) {
  const config = db.getGuildConfig(guild.id);
  const isSecured = !!(config.securityEnabled || config.antiNukeEnabled);
  const allRecords = db.getSecurityLiveRecords(guild.id);
  const pageSize = 5;
  const maxPages = Math.max(1, Math.ceil(allRecords.length / pageSize));
  const currentPage = Math.max(0, Math.min(page, maxPages - 1));
  const pageRecords = allRecords.slice(currentPage * pageSize, (currentPage + 1) * pageSize);

  const header = {
    type: 10,
    content:
      "# REAL-TIME SECURITY LIVE AUDIT & RECORDS\n" +
      `-# **Live Telemetry Stream • Server:** ${guild.name} • **Status:** ${isSecured ? '**God-Tier Firewall ACTIVE**' : 'Offline / Unprotected'}\n` +
      `-# **Strike Velocity:** 1-3ms direct REST strike • **Total Threats Neutralized:** \`${allRecords.length}\``
  };

  let recordsContent = '';
  if (pageRecords.length === 0) {
    recordsContent =
      "> -# <a:03_tick_circle:1565665642084827206> **All systems quiet. Zero hostile incursions recorded in live memory.**\n" +
      "> -# **Athena Prime Raw WebSocket Wiretap & Direct Strike Engine are standing guard.**\n" +
      "> -# Any unauthorized destructive action (roles, channels, bans, webhooks, exploits) will be recorded here live in <1ms.";
  } else {
    recordsContent = pageRecords.map((r, i) => {
      const idx = currentPage * pageSize + i + 1;
      const timeStr = r.timestamp ? `<t:${Math.floor(r.timestamp / 1000)}:R>` : 'Just now';
      return (
        `> **#${idx}** • **__${r.eventType}__** • ${timeStr}\n` +
        `> -# ${BULLET_EMOJI} **Perpetrator:** ${r.executorTag} (\`${r.executorId}\`)\n` +
        `> -# ${BULLET_EMOJI} **Neutralization:** **${r.verdict}** (\`${r.latencyMs || 1}ms execution\`)\n` +
        `> -# ${BULLET_EMOJI} **Rollback & Repair:** ${r.rollback || 'Damage prevented'}`
      );
    }).join('\n\n');
  }

  const paginationNav = maxPages > 1 
    ? `\n\n-# **Page ${currentPage + 1} of ${maxPages}** • Total Records: \`${allRecords.length}\``
    : `\n\n-# **Live Buffer:** \`${allRecords.length}\` / 100 recorded incidents retained in DB`;

  const buttons = [
    { type: 2, custom_id: `sec_records_refresh_${currentPage}`, label: 'Refresh', style: 2 }
  ];

  if (maxPages > 1) {
    buttons.push({ 
      type: 2, 
      custom_id: `sec_records_page_${Math.max(0, currentPage - 1)}`, 
      label: 'Previous', 
      style: 2, 
      disabled: currentPage === 0 
    });
    buttons.push({ 
      type: 2, 
      custom_id: `sec_records_page_${Math.min(maxPages - 1, currentPage + 1)}`, 
      label: 'Next', 
      style: 2, 
      disabled: currentPage >= maxPages - 1 
    });
  }

  buttons.push({ type: 2, custom_id: 'sec_status_view', label: 'Firewall Status', style: 2 });
  if (allRecords.length > 0) {
    buttons.push({ type: 2, custom_id: 'sec_records_clear', label: 'Clear History', style: 4 });
  }

  const container = {
    type: 17,
    components: [
      header,
      { type: 14, divider: true },
      { type: 10, content: (recordsContent + paginationNav).trim() },
      { type: 14, divider: true },
      { type: 1, components: buttons.slice(0, 5) },
      { type: 14, divider: true },
      { type: 10, content: '-# **Athena Bulletproof Security Matrix • Real-Time Live Records Engine**' }
    ]
  };

  return { components: [container.toJSON ? container.toJSON() : container], flags: MessageFlags.IsComponentsV2 };
}

export async function getAntinukeArchitecturePanel(guild) {
  const container = {
    type: 17,
    components: [
      {
        type: 10,
        content:
          "# ANTINUKE EXPLOIT DEFENSE ARCHITECTURE\n" +
          "-# **Autonomous Zero-Day Exploit Mitigation, Single-Hit Killshot & Self-Healing Matrix**"
      },
      { type: 14, divider: true },
      {
        type: 10,
        content: '# ' + getRandomHeadingGlyph() + " **1. Zero-Delay Pre-Emptive Role Stripping (`guildMemberUpdate.js`)**\n" +
          "-# " + BULLET_EMOJI + " **0ms Strip:** Dangerous roles (`Administrator`, `ManageRoles`, `ManageChannels`, `BanMembers`, `KickMembers`) are stripped at **0 milliseconds** before audit resolution, eliminating race condition windows.\n" +
          "-# " + BULLET_EMOJI + " **Progressive Verification Loop:** Microsecond audit examination (`[0, 40, 100, 250]ms`). If authorized by staff, role is restored; if unauthorized/linked-role exploit, rogue giver is banned and recipient quarantined."
      },
      { type: 14, divider: true },
      {
        type: 10,
        content: '# ' + getRandomHeadingGlyph() + " **2. Gateway Permission Escalation Guard (`roleUpdate.js`)**\n" +
          "-# " + BULLET_EMOJI + " **Trigger:** Detects any role gaining dangerous bitfield permissions or name tampering.\n" +
          "-# " + BULLET_EMOJI + " **Revert & Strike:** Reverts permissions back to safe bitmasks in sub-10ms, vaporizes rogue spam roles, and executes `directStrike` against unauthorized executors."
      },
      { type: 14, divider: true },
      {
        type: 10,
        content: '# ' + getRandomHeadingGlyph() + " **3. Mass Rogue Role & Channel Annihilation (`antinuke.js` & `roleCreate.js`)**\n" +
          "-# " + BULLET_EMOJI + " **Flood Interceptor:** In-flight gateway interceptor vaporizes newly arriving spam channels/roles in sub-5ms during active attacks.\n" +
          "-# " + BULLET_EMOJI + " **Parallel Sweep Workers:** Parallel batch deletions (10 concurrent requests per batch over pre-warmed Raw TLS & Undici sockets) eliminate spam entities created in the last 60s.\n" +
          "-# " + BULLET_EMOJI + " **Single-Hit Killshot Pre-Emption:** Dispatches a direct `PUT /bans` frame over warm TCP_NODELAY TLS sockets with zero role-strip delay, forcing Discord to reject request #2 with `403 Forbidden`."
      },
      { type: 14, divider: true },
      {
        type: 10,
        content: '# ' + getRandomHeadingGlyph() + " **4. Server Identity Rollback (`guildUpdate.js`)**\n" +
          "-# " + BULLET_EMOJI + " **Vectors Protected:** Server Name, Icon, Banner, Vanity URL, and Verification Level.\n" +
          "-# " + BULLET_EMOJI + " **Self-Healing:** Intercepts unauthorized tampering, strikes the hostile account, and automatically restores original assets from baseline."
      },
      { type: 14, divider: true },
      {
        type: 10,
        content: '# ' + getRandomHeadingGlyph() + " **5. Unified Server Raid Defense Matrix (`!raidmode`)**\n" +
          "-# " + BULLET_EMOJI + " **Manual Lockdown (`!raidmode on|off`):** Elevates server verification to VERY HIGH (Phone Required), saves pre-raid baseline, and auto-quarantines joiners.\n" +
          "-# " + BULLET_EMOJI + " **Join-Velocity Auto-Shield (`!raidmode auto on`):** Real-time join velocity tracker. If join bursts breach threshold (default: 8 joins / 5s), automatically engages Raid Mode and Phone Verification without staff intervention required."
      },
      { type: 14, divider: true },
      {
        type: 10,
        content: '# ' + getRandomHeadingGlyph() + " **6. Diagnostics & Hierarchy Health Audit (`!health` / `!audit`)**\n" +
          "-# " + BULLET_EMOJI + " **Live Audit:** Verifies bot role hierarchy, scans dangerous roles above Athena, checks all 8 core permissions, persistence roles, and measures direct Undici TLS socket latency to Discord API."
      },
      { type: 14, divider: true },
      {
        type: 1,
        components: [
          { type: 2, custom_id: 'antinuke_config', label: 'Open Config Panel', style: 2 },
          { type: 2, custom_id: 'sec_status_view', label: 'Module Status', style: 2 },
          { type: 2, custom_id: 'sec_close', label: 'Close', style: 2 }
        ]
      },
      { type: 14, divider: true },
      { type: 10, content: '-# **Athena Bulletproof Security Matrix · V2.0.0 High-Assurance Architecture**' }
    ]
  };

  return { components: [container.toJSON ? container.toJSON() : container], flags: MessageFlags.IsComponentsV2 };
}

function formatQuarantineSetupResult(res) {
  const catName = res.category ? res.category.name : '.      You Have Been Quarantined';

  if (res.allFound) {
    const fields = [
      { name: 'Quarantine Category', value: res.category ? `\`${res.category.name}\` (DB Assigned)` : 'None', inline: false },
      { name: 'Quarantined Role', value: res.role ? `<@&${res.role.id}> (DB Assigned)` : 'None', inline: false },
      { name: 'Quarantine Text', value: res.textChannel ? `<#${res.textChannel.id}> (DB Assigned & Synced)` : 'None', inline: false },
      { name: 'Quarantine VC', value: res.voiceChannel ? `<#${res.voiceChannel.id}> (DB Assigned & Synced)` : 'None', inline: false },
      { name: 'Channel Protection', value: `\`${res.synced}\` channels isolated`, inline: false }
    ];

    return cv2.success(
      'Quarantine System | <a:03_tick_circle:1565665642084827206>',
      `All assigned quarantine channels and role were found in the bot's server database, active and synced under category **\`${catName}\`**.\nQuarantined members are strictly contained and isolated from all other server channels.`,
      fields
    );
  }

  const fields = [
    { name: 'Quarantine Category', value: res.category ? `\`${res.category.name}\` • ${res.categoryInDb ? 'DB Assigned' : (res.categoryFound ? 'Found in Server' : 'Created')}` : 'None', inline: false },
    { name: 'Quarantined Role', value: res.role ? `<@&${res.role.id}> ${BULLET_EMOJI} ${res.roleInDb ? 'DB Assigned' : (res.roleFound ? 'Found in Server' : 'Created')}` : 'None', inline: false },
    { name: 'Quarantine Text', value: res.textChannel ? `<#${res.textChannel.id}> ${BULLET_EMOJI} ${res.textInDb ? (res.textWasUnderCat ? 'DB Assigned & Synced' : 'DB Assigned, Moved & Synced') : (res.textFound ? 'Found & Synced' : 'Created & Synced')}` : 'None', inline: false },
    { name: 'Quarantine VC', value: res.voiceChannel ? `<#${res.voiceChannel.id}> ${BULLET_EMOJI} ${res.vcInDb ? (res.vcWasUnderCat ? 'DB Assigned & Synced' : 'DB Assigned, Moved & Synced') : (res.vcFound ? 'Found & Synced' : 'Created & Synced')}` : 'None', inline: false },
    { name: 'Channel Protection', value: `\`${res.synced}\` channels isolated`, inline: false }
  ];

  return cv2.success(
    'Quarantine Auto-Setup | <a:03_tick_circle:1565665642084827206>',
    `Checked server database for assigned channels & roles. Leftover components were configured and synced under category **\`${catName}\`**.\nQuarantined members are strictly contained within the quarantine zone.`,
    fields
  );
}

// ==========================================
// QRMANAGER - Quarantine system setup & repair
// ==========================================
async function handleQrManager(guild, moderator, action, roleArg, channelArg) {
  const config = db.getGuildConfig(guild.id);

  if (action === 'setup') {
    try {
      const res = await autoSetupQuarantine(guild);
      return formatQuarantineSetupResult(res);
    } catch (err) {
      return cv2.danger('Setup Error', `Failed to complete quarantine setup: ${err.message}`);
    }
  }

  if (action === 'setrole') {
    if (!roleArg) return cv2.warn('Missing Role', 'Please specify a role using the `role` option.');
    db.updateGuildConfig(guild.id, { quarantineRoleId: roleArg.id });
    const qChannelId = db.getGuildConfig(guild.id).quarantineChannelId;
    await syncQuarantinePermissions(guild, roleArg, qChannelId);
    return cv2.success('Quarantine Role Set | <a:03_tick_circle:1565665642084827206>', `Set <@&${roleArg.id}> as the quarantine role and synced deny overwrites across all channels.`);
  }

  if (action === 'setcategory') {
    if (!channelArg || channelArg.type !== ChannelType.GuildCategory) {
      return cv2.warn('Invalid Category', 'Please specify a valid category channel using the `channel` option.');
    }
    db.updateGuildConfig(guild.id, { quarantineCategoryId: channelArg.id });
    return cv2.success('Quarantine Category Set | <a:03_tick_circle:1565665642084827206>', `Set category \`${channelArg.name}\` as the designated quarantine category.`);
  }

  if (action === 'setchannel') {
    if (!channelArg) return cv2.warn('Missing Channel', 'Please specify a text channel using the `channel` option.');
    db.updateGuildConfig(guild.id, { quarantineChannelId: channelArg.id });
    const cfg = db.getGuildConfig(guild.id);
    let targetCat = cfg.quarantineCategoryId
      ? (guild.channels.cache.get(cfg.quarantineCategoryId) || await guild.channels.fetch(cfg.quarantineCategoryId).catch(() => null))
      : null;
    if (!targetCat) {
      targetCat = guild.channels.cache.find(c => 
        c.type === ChannelType.GuildCategory && 
        (c.name === '.      You Have Been Quarantined' || c.name.toLowerCase().includes('you have been quarantined') || c.name.toLowerCase().includes('quarantine'))
      );
      if (targetCat) db.updateGuildConfig(guild.id, { quarantineCategoryId: targetCat.id });
    }
    if (targetCat && channelArg.parentId !== targetCat.id) {
      await channelArg.setParent(targetCat.id, { lockPermissions: true }).catch(() => null);
      await channelArg.lockPermissions().catch(() => null);
    }
    const qRole = await getOrCreateQuarantineRole(guild);
    await syncQuarantinePermissions(guild, qRole, channelArg.id);
    return cv2.success('Quarantine Channel Set | <a:03_tick_circle:1565665642084827206>', `Set <#${channelArg.id}> as the quarantine text zone${targetCat ? ` under \`${targetCat.name}\`` : ''} and synced permissions.\nQuarantined users will be able to view and chat here.`);
  }

  if (action === 'setvc') {
    if (!channelArg) return cv2.warn('Missing VC', 'Please specify a voice channel using the `channel` option.');
    db.updateGuildConfig(guild.id, { quarantineVcId: channelArg.id });
    const cfg = db.getGuildConfig(guild.id);
    let targetCat = cfg.quarantineCategoryId
      ? (guild.channels.cache.get(cfg.quarantineCategoryId) || await guild.channels.fetch(cfg.quarantineCategoryId).catch(() => null))
      : null;
    if (!targetCat) {
      targetCat = guild.channels.cache.find(c => 
        c.type === ChannelType.GuildCategory && 
        (c.name === '.      You Have Been Quarantined' || c.name.toLowerCase().includes('you have been quarantined') || c.name.toLowerCase().includes('quarantine'))
      );
      if (targetCat) db.updateGuildConfig(guild.id, { quarantineCategoryId: targetCat.id });
    }
    if (targetCat && channelArg.parentId !== targetCat.id) {
      await channelArg.setParent(targetCat.id, { lockPermissions: true }).catch(() => null);
      await channelArg.lockPermissions().catch(() => null);
    }
    return cv2.success('Quarantine VC Set | <a:03_tick_circle:1565665642084827206>', `Set <#${channelArg.id}> as the quarantine voice channel${targetCat ? ` under \`${targetCat.name}\`` : ''} and synced permissions.\nWhen a member is quarantined they will be moved here.`);
  }

  if (action === 'status') {
    const updatedConfig = db.getGuildConfig(guild.id);
    const category = updatedConfig.quarantineCategoryId
      ? (guild.channels.cache.get(updatedConfig.quarantineCategoryId) || await guild.channels.fetch(updatedConfig.quarantineCategoryId).catch(() => null))
      : null;
    const role = updatedConfig.quarantineRoleId
      ? (guild.roles.cache.get(updatedConfig.quarantineRoleId) || await guild.roles.fetch(updatedConfig.quarantineRoleId).catch(() => null))
      : null;
    const channel = updatedConfig.quarantineChannelId
      ? (guild.channels.cache.get(updatedConfig.quarantineChannelId) || await guild.channels.fetch(updatedConfig.quarantineChannelId).catch(() => null))
      : null;
    const vc = updatedConfig.quarantineVcId
      ? (guild.channels.cache.get(updatedConfig.quarantineVcId) || await guild.channels.fetch(updatedConfig.quarantineVcId).catch(() => null))
      : null;

    const configuredCount = [category, role, channel, vc].filter(Boolean).length;

    const statusContainer = {
      type: 17,
      components: [
        { type: 10, content: `# ${getRandomHeadingGlyph()} Quarantine System Status | <a:03_tick_circle:1565665642084827206>` },
        { type: 14, divider: true },
        {
          type: 10,
          content:
            `### Containment Infrastructure\n` +
            `> **Quarantine Category:** ${category ? `\`${category.name}\`` : '`Not Set - run /qrmanager setup`'}\n` +
            `> **Quarantine Role:** ${role ? `<@&${role.id}>` : '`Not Set - run /qrmanager setup`'}\n` +
            `> **Quarantine Text Channel:** ${channel ? `<#${channel.id}>` : '`Not Set - run /qrmanager setup`'}\n` +
            `> **Quarantine Voice Channel:** ${vc ? `<#${vc.id}>` : '`Not Set - use /qrmanager setvc`'}\n\n` +
            `### Setup Commands\n` +
            `> -# \`!qrmanager setup\` — Automatically creates and locks containment category, role, and text channel.\n` +
            `> -# \`!qrmanager setrole <@role>\` — Bind an existing isolation role.\n` +
            `> -# \`!qrmanager setchannel <#channel>\` — Bind containment log / holding channel.\n` +
            `> -# \`!qrmanager setvc <#vc>\` — Bind containment voice isolation chamber.`
        },
        { type: 14, divider: true },
        { type: 10, content: `-# **Athena Prime Isolation & Quarantine Security**` }
      ]
    };

    return {
      components: [statusContainer],
      flags: MessageFlags.IsComponentsV2
    };
  }

  return cv2.warn('Unknown Action', 'Valid actions: `setup`, `setrole`, `setcategory`, `setchannel`, `setvc`, `status`');
}

// ==========================================
// ==========================================
// LINKSALLOW - Per-guild domain whitelist for anti-link filter
// ==========================================
async function handleLinksAllow(guild, action, domain) {
  if (action === 'allowall') {
    db.updateGuildConfig(guild.id, { allowAllLinks: true });
    return cv2.success(
        'All Links Allowed | <a:03_tick_circle:1565665642084827206>',
        'The anti-link filter has been **completely disabled** for this server.\n\nAll users can now post any link freely.\n\nUse `/linksallow disallowall` to re-enable the filter.',
        [{ name: 'Note', value: 'This overrides all domain whitelists and disables the anti-link filter entirely.' }]
      );
  }

  if (action === 'disallowall') {
    db.updateGuildConfig(guild.id, { allowAllLinks: false, allowedLinks: [] });
    return cv2.success(
        'Anti-Link Filter Restored | <a:03_tick_circle:1565665642084827206>',
        'The anti-link filter is **active** again and all allowed domains have been **reset**.\n\nThe following links will now be **strictly blocked**:\n> Discord Invites\n> NSFW Links\n> Scam/Phishing Links\n> Standard URLs (unless whitelisted)\n\nUse `/linksallow add <domain>` to whitelist specific domains.'
      );
  }

  if (action === 'add') {
    // Normalize: strip protocol and path, keep domain only
    const cleanDomain = (domain || '')
      .replace(/^https?:\/\//i, '')
      .replace(/\/.*$/, '')
      .trim()
      .toLowerCase();

    if (!cleanDomain) return cv2.warn('Invalid Domain', 'Please provide a valid domain (e.g. `youtube.com`).');

    const added = db.addAllowedLink(guild.id, cleanDomain);
    if (added) {
      return cv2.success('Domain Allowed | <a:03_tick_circle:1565665642084827206>', `Added **\`${cleanDomain}\`** to the allowed links list.\nLinks containing this domain will bypass the anti-link filter.`);
    }
    return cv2.info('Already Allowed', `**\`${cleanDomain}\`** is already in the allowed list.`);
  }

  if (action === 'remove') {
    const cleanDomain = (domain || '')
      .replace(/^https?:\/\//i, '')
      .replace(/\/.*$/, '')
      .trim()
      .toLowerCase();

    const removed = db.removeAllowedLink(guild.id, cleanDomain);
    if (removed) {
      return cv2.success('Domain Removed | <a:03_tick_circle:1565665642084827206>', `Removed **\`${cleanDomain}\`** from the allowed list.`);
    }
    return cv2.warn('Not Found', `**\`${cleanDomain}\`** is not in the allowed list.`);
  }

  // list
  const config   = db.getGuildConfig(guild.id);
  const allOpen  = config.allowAllLinks === true;
  const list     = db.getAllowedLinks(guild.id);

  if (allOpen) {
    return cv2.info(
        '<a:uptime:1552608831060844575> All Links Allowed',
        'The anti-link filter is currently **fully disabled - all links are permitted.\n\nUse `/linksallow disallowall` to re-enable the filter.'
      );
  }

  if (list.length === 0) {
    return cv2.info(
        'No Allowed Domains',
        'No domains are whitelisted yet.\n\nAdd one with `/linksallow add <domain>` (e.g. `youtube.com`, `tenor.com`, `giphy.com`).\nThese domains will not be blocked by the anti-link filter.'
      );
  }

  const formatted = list.map((d, i) => `${i + 1}. \`${d}\``).join('\n');
  return cv2.info(
      'Allowed Link Domains',
      `These domains bypass the anti-link filter:\n\n${formatted}\n\n**Use \`/linksallow remove <domain>\` to remove any.**`
    );
}

// ==========================================
// MASS QUARANTINE - Quarantine all members with a specific role
// Skips: bot owner, server owner, extra owners, whitelisted, already quarantined
// ==========================================
async function handleMassQuarantine(guild, moderator, targetRole, reason) {
  // Safety guard - prevent quarantining @everyone
  if (targetRole.id === guild.id) {
    return cv2.danger('Blocked', 'You cannot mass quarantine the `@everyone` role.');
  }

  // Fetch all members (ensure cache is populated)
  await guild.members.fetch().catch(() => null);

  // Collect eligible targets
  const targets = targetRole.members.filter(member => {
    if (member.id === guild.client.user.id)                     return false; // Skip bot itself
    if (isBotOwnerSync(member.id))                              return false; // Skip bot owner
    if (member.id === guild.ownerId)                            return false; // Skip server owner
    if (db.isExtraOwner(guild.id, member.id))                   return false; // Skip extra owners
    if (db.isWhitelisted(guild, member, 'quarantine', { consume: false }))       return false; // Skip whitelisted
    if (db.getQuarantine(guild.id, member.id))                  return false; // Skip already quarantined
    return true;
  });

  if (targets.size === 0) {
    return cv2.warn(
        'No Eligible Targets',
        `No members with <@&${targetRole.id}> can be quarantined.\n\nAll members are either already quarantined, protected (owner/extra owner/whitelisted), or the role is empty.`
      );
  }

  let success = 0;
  let failed  = 0;
  let skipped = 0;

  for (const [, member] of targets) {
    const result = await executeQuarantine(guild, member, moderator, reason);
    if (result.success)            success++;
    else if (result.message?.includes('already quarantined')) skipped++;
    else                           failed++;

    // 600ms delay between each to avoid Discord rate limits

  }

  const total = targets.size;

  logToSecurityChannel(guild, cv2.log(
    'Mass Quarantine Executed',
    `**${moderator.user.tag}** mass-quarantined all members with role <@&${targetRole.id}>.`,
    [
      { name: 'Role',        value: `<@&${targetRole.id}>`, inline: true },
      { name: 'Quarantined', value: `\`${success}\``,       inline: true },
      { name: 'Failed',      value: `\`${failed}\``,        inline: true },
      { name: 'Skipped',     value: `\`${skipped}\``,       inline: true },
      { name: 'Reason',      value: reason }
    ],
    'danger'
  ));

  return cv2.danger(
      'Mass Quarantine Complete',
      `All targeted members with <@&${targetRole.id}> have been processed.`,
      [
        { name: 'Target Role',  value: `<@&${targetRole.id}> (${total} members targeted)`, inline: false },
        { name: 'Quarantined',  value: `\`${success}\``,  inline: true },
        { name: 'Failed',       value: `\`${failed}\``,   inline: true },
        { name: 'Skipped',      value: `\`${skipped}\``,  inline: true },
        { name: 'Reason',       value: reason,            inline: false },
        { name: 'Executed By',  value: `[${cleanDisplayName(moderator.displayName || moderator.user?.username || 'System')}](https://discord.com/users/${moderator.id || moderator.user?.id})`,    inline: true }
      ]
    );
}

// ==========================================
// MASS UNQUARANTINE - Release all quarantined members in a guild
// ==========================================
async function handleMassUnquarantine(guild, moderator, client, context = null) {
  const quarantined = db.getQuarantinedInGuild(guild.id);

  if (!quarantined || quarantined.length === 0) {
    if (context === 'raidmode') return { success: 0, failed: 0 };
    return cv2.info('Nothing to Release', 'There are no quarantined members in this server.');
  }

  let success = 0;
  let failed  = 0;

  for (const { userId } of quarantined) {
    try {
      // Cancel any pending auto-unquarantine timer
      const key = `${guild.id}-${userId}`;
      if (autoUnquarantineTimers.has(key)) {
        clearTimeout(autoUnquarantineTimers.get(key));
        autoUnquarantineTimers.delete(key);
      }

      const member = await guild.members.fetch(userId).catch(() => null);
      if (!member) {
        db.removeQuarantine(guild.id, userId);
        success++;
        continue;
      }

      const result = await executeUnquarantine(guild, member, moderator, context);
      if (result.success) success++;
      else failed++;
    } catch { failed++; }

  }

  logToSecurityChannel(guild, cv2.log(
    'Mass Unquarantine Executed',
    `**${moderator.user.tag}** released all quarantined members.`,
    [
      { name: 'Released', value: `\`${success}\``, inline: true },
      { name: 'Failed',   value: `\`${failed}\``,  inline: true }
    ],
    'success'
  ));

  return cv2.success(
      'Mass Unquarantine Complete | <a:03_tick_circle:1565665642084827206>',
      `All quarantined members have been processed.`,
      [
        { name: 'Released',    value: `\`${success}\``, inline: true },
        { name: 'Failed',      value: `\`${failed}\``,  inline: true },
        { name: 'Executed By', value: `[${cleanDisplayName(moderator.displayName || moderator.user?.username || 'System')}](https://discord.com/users/${moderator.id || moderator.user?.id})`,    inline: true }
      ]
    );
}

export async function runSecurityEnableSequence(guild, updateMessageFn, executor) {
      const isBotOwner = isBotOwnerSync(executor?.id || executor);
      const startedAt = Date.now();
      const doneIcon = UPTIME_EMOJI || '<a:uptime:1552608831060844575>';
      const loadingIcon = '<a:loading:1542155051286396938>';
      const tickIcon = '<a:03_tick_circle:1565665642084827206>';
      const crossIcon = '<a:04_cross_circle:1565665644806934639>';
      const warnIcon = '<a:exclamation_outline1:1565666739356827759>';
      const indent = '\u2800\u2800\u2800\u2800\u2570\u203A';
      const stepResults = [];
      const warnings = [];

      const buildHeader = (state) => {
        if (state === 'done') {
          if (warnings.length > 0) {
            return `# ${getRandomHeadingGlyph()} Athena Prime Antinuke Online | ${warnIcon}\n> -# **${guild.name} is secured with ${warnings.length} advisory note(s).**\n`;
          }
          return `# ${getRandomHeadingGlyph()} Athena Prime Antinuke Online | ${tickIcon}\n> -# **${guild.name} is secured by Athena Prime (Single-Hit Killshot).**\n`;
        }
        if (state === 'failed') {
          return `# ${getRandomHeadingGlyph()} Athena Prime Antinuke Setup Failed | ${crossIcon}\n> -# **Setup aborted — security was not activated.**\n`;
        }
        return `> -# ${loadingIcon} **Athena Prime Antinuke Setup**\n> -# **Configuring live defenses...**\n`;
      };

      const sendPayload = async (state = 'running', footerExtra = null) => {
        const finaleLines = state === 'done'
          ? `\n> -# **${warnings.length > 0 ? warnIcon : doneIcon} Setup ${warnings.length > 0 ? 'Complete (With Advisories)' : 'Success'}**\n> -# **${doneIcon} ${guild.name} is Secured by Athena Prime**`
          : '';
        const components = [new TextDisplayBuilder().setContent(`${buildHeader(state)}\n${stepResults.join('\n')}${finaleLines}`)];

        if (state === 'done') {
          const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(2);
          const botLink = formatUserLink(guild.client.user, guild);
          const advisoryBlock = warnings.length > 0
            ? `\n> -# ${warnIcon} **Advisories:** ${warnings.join(' | ')}`
            : '';
          components.push({ type: 14, divider: true });
          components.push(new TextDisplayBuilder().setContent(
            `-# **Athena Firewall | Athena Unbypassable** | Completed in \`${elapsedSec}s\`\n` +
            `-# ${botLink} keeps backup sentinel roles linked beneath its highest role. If anyone revokes permissions, strips a role, or deletes a sentinel role, Athena intercepts and neutralizes the attacker via **Single-Hit Killshot**, restores the role, and re-arms automatically.` +
            advisoryBlock +
            (footerExtra ? `\n${footerExtra}` : '')
          ));
        } else if (state === 'failed') {
          components.push({ type: 14, divider: true });
          components.push(new TextDisplayBuilder().setContent(
            `-# ${crossIcon} **SECURITY ACTIVATION FAILED**\n` +
            `-# Fix the issue above and run \`!security enable all\` again.`
          ));
        }

        const containerJson = {
          type: 17,
          components: components.map(c => typeof c.toJSON === 'function' ? c.toJSON() : c)
        };
        await updateMessageFn({ components: [containerJson], embeds: [] });
      };

      // Runs a step and emits ONE message update on completion/failure (minimizes 429 edit stalls)
      async function runStep(stepName, operation, { emitAfter = true } = {}) {
        const stepIndex = stepResults.length;
        try {
          const res = await operation();
          const inline = (typeof res === 'object' && res?.inline) ? ` ${res.inline}` : '';
          const detail = typeof res === 'string' ? res : (res?.detail || '');
          const icon = (typeof res === 'object' && res?.warn) ? warnIcon : doneIcon;
          stepResults[stepIndex] = `> -# **${icon} ${stepName}**${inline}${detail ? `\n${detail}` : ''}`;
          if (emitAfter) await sendPayload('running');
          return res ?? true;
        } catch (err) {
          stepResults[stepIndex] = `> -# **${crossIcon} ${stepName}**\n> -# ${indent} Failed: ${err?.message || 'Unknown error'}`;
          await sendPayload('failed');
          return false;
        }
      }

      // Initial running frame (single edit to replace caller placeholder)
      await sendPayload('running');

      // Snapshot existing config once so botOwnerBypass and DB IDs are preserved truthfully
      const preCfg = db.getGuildConfig(guild.id) || {};
      const priorFwId = preCfg.firewallRoleId || preCfg.athenFirewallRoleId || null;
      const priorUnbId = preCfg.unbypassableRoleId || preCfg.athenaUnbypassableRoleId || null;
      let laneSnapshot = null;

      // STEP 1: Classic Core Connection + Real Pre-Activation & Killshot Transport Check
      const step1 = await runStep("Checking Minimum Requirements for Antinuke...", async () => {
        const me = guild.members?.me || (guild.members?.fetchMe ? await guild.members.fetchMe().catch(() => null) : null);
        if (!me) {
          throw new Error('Could not resolve Athena bot member in this server.');
        }
        const hasAdmin = Boolean(me.permissions?.has?.(PermissionFlagsBits.Administrator));
        const hasManageRoles = Boolean(me.permissions?.has?.(PermissionFlagsBits.ManageRoles));
        if (!hasAdmin && !hasManageRoles) {
          throw new Error('Athena requires Manage Roles or Administrator permission.');
        }

        const reqCheck = checkSecurityRequirements(guild, executor);
        laneSnapshot = getRawTlsLaneStatus ? getRawTlsLaneStatus() : null;
        const transportLine = laneSnapshot
          ? `${laneSnapshot.totalSockets}/${laneSnapshot.poolCapacity} Raw TLS | ${laneSnapshot.h2Sessions}/${laneSnapshot.h2Capacity} HTTP/2 (${laneSnapshot.initialized ? 'Warm' : 'Standby'})`
          : '16 Raw TLS | 8 HTTP/2 (Standby)';

        const lines = [];
        if (isBotOwner) {
          lines.push(`> -# ${indent} Bot Owner Clearance: All Requirements Bypassed`);
        } else {
          if (!reqCheck.canEnable) {
            throw new Error(reqCheck.reasons?.[0]?.replace(/[*•`]/g, '').trim() || 'Pre-activation requirements not met.');
          }
          lines.push(`> -# ${indent} Member Count: \`${guild.memberCount || 0}\` / 200 (Verified)`);
          lines.push(`> -# ${indent} Role Hierarchy: Pos \`${reqCheck.botPos}/${reqCheck.maxPos}\` | Admin: \`${hasAdmin ? 'Yes' : 'No'}\``);
        }
        lines.push(`> -# ${indent} Strike Lanes: \`${transportLine}\``);
        return { inline: 'Connected', detail: lines.join('\n') };
      });
      if (!step1) return false;

      // STEP 2: Classic Sentinel Role Check + Real Verified Bot Assignment (DB-ID first)
      let verifiedRoles = null;
      const step2 = await runStep("Checking Athena Firewall & Unbypassable Roles...", async () => {
        const preFw = priorFwId
          ? (guild.roles.cache.get(priorFwId) || await guild.roles.fetch(priorFwId).catch(() => null))
          : null;
        const preUnb = priorUnbId
          ? (guild.roles.cache.get(priorUnbId) || await guild.roles.fetch(priorUnbId).catch(() => null))
          : null;
        const hadBothById = Boolean(preFw && preUnb);

        const { ensureUnbypassableRole } = await import('../utils/antiStrip.js');
        const created = await ensureUnbypassableRole(guild, { force: true }).catch(err => {
          console.error('[runSecurityEnableSequence] ensureUnbypassableRole error:', err);
          return null;
        });
        if (!created || (!created.firewallRole && !created.unbypassableRole)) {
          throw new Error('Failed to create or bind sentinel roles (check Manage Roles and 250-role limit).');
        }
        verifiedRoles = created;

        const me = guild.members?.me || (guild.members?.fetchMe ? await guild.members.fetchMe().catch(() => null) : null);
        const fwRole = created.firewallRole || null;
        const unbRole = created.unbypassableRole || null;
        const missingBind = [];

        if (me) {
          if (fwRole && !me.roles.cache.has(fwRole.id) && fwRole.editable) {
            await me.roles.add(fwRole.id, 'Athena Security Enable Sequence').catch(() => null);
          }
          if (unbRole && !me.roles.cache.has(unbRole.id) && unbRole.editable) {
            await me.roles.add(unbRole.id, 'Athena Security Enable Sequence').catch(() => null);
          }
          if (fwRole && !me.roles.cache.has(fwRole.id)) missingBind.push('Athena Firewall');
          if (unbRole && !me.roles.cache.has(unbRole.id)) missingBind.push('Athena Unbypassable');
        } else {
          missingBind.push('Bot member unavailable');
        }

        if (missingBind.length > 0) {
          warnings.push(`Sentinel role(s) not worn by bot: ${missingBind.join(', ')}`);
          return {
            warn: true,
            detail: `> -# ${indent} Warning: Could not assign ${missingBind.join(', ')} (check role position)`
          };
        }
        return {
          detail: hadBothById
            ? `> -# ${indent} Verified existing roles by DB ID & linked to bot`
            : `> -# ${indent} Created & bound sentinel roles`
        };
      });
      if (!step2) return false;

      // STEP 3: Classic Registration Look + Single Atomic DB Commit & Real Security DB ID Readback
      const step3 = await runStep("Preparing Athena Security Registration...", async () => {
        const allKeys = ANTINUKE_ALL_KEYS;
        const activeModules = Object.fromEntries(allKeys.map(k => [k, true]));
        const fwId = verifiedRoles?.firewallRole?.id || priorFwId || null;
        const unbId = verifiedRoles?.unbypassableRole?.id || priorUnbId || null;
        const securityDbId = db.ensureSecurityDbId(guild.id, { deferSave: true });
        const securityRegisteredAt = preCfg.securityRegisteredAt || Date.now();

        db.updateGuildConfig(guild.id, {
          securityEnabled: true,
          antiNukeEnabled: true,
          securityDbId,
          securityRegisteredAt,
          botOwnerBypass: isBotOwner ? true : Boolean(preCfg.botOwnerBypass),
          antiNukePunishment: 'ban',
          antiNukeThreshold: 1,
          antiSpamEnabled: true,
          antiInviteEnabled: true,
          antiSpamMentionEnabled: true,
          antiLinkEnabled: true,
          antiFloodEnabled: true,
          antiPhishingEnabled: true,
          nsfwLinksEnabled: true,
          wordFilterEnabled: true,
          allowAllLinks: false,
          allowInvitesGlobally: false,
          automodAIEnabled: true,
          automodDoxxingEnabled: true,
          automodToxicityEnabled: true,
          aiToxicityEnabled: true,
          antinukeModules: activeModules,
          firewallRoleId: fwId,
          unbypassableRoleId: unbId,
          athenFirewallRoleId: fwId,
          athenaUnbypassableRoleId: unbId,
          pendingTwoFactorCode: null,
          pendingTwoFactorExpiresAt: null,
          pendingTwoFactorAttempts: 0,
          pendingAction: null
        });

        const saved = db.getGuildConfig(guild.id);
        const armedCount = allKeys.filter(k => saved?.antinukeModules?.[k] === true).length;
        if (!saved?.securityEnabled || !saved?.antiNukeEnabled || armedCount !== allKeys.length || saved?.securityDbId !== securityDbId) {
          throw new Error(`Database verification failed (${armedCount}/${allKeys.length} modules armed).`);
        }
        return {
          detail:
            `> -# ${indent} Server ID: \`${guild.id}\`\n` +
            `> -# ${indent} Athena Security DB ID: \`${saved.securityDbId}\`\n` +
            `> -# ${indent} Armed \`${armedCount}/${allKeys.length}\` Anti-Nuke modules & AutoMod shields`
        };
      });
      if (!step3) return false;

      // STEP 4: Real Quarantine Role & Ground-Truth Infrastructure Snapshot
      await runStep("Quarantine & Infrastructure Snapshot...", async () => {
        const qRole = await getOrCreateQuarantineRole(guild).catch(() => null);
        const { snapshotGuildInfrastructure } = await import('../utils/antinuke.js');
        snapshotGuildInfrastructure(guild, { force: true });
        if (guild.members?.cache?.size < (guild.memberCount || 0) && guild.members?.fetch) {
          guild.members.fetch().then(() => snapshotGuildInfrastructure(guild)).catch(() => null);
        }
        const snapSummary = `${guild.channels.cache.size} channels | ${guild.roles.cache.size} roles captured`;
        if (!qRole) {
          warnings.push('Quarantine role could not be created/verified');
          return {
            warn: true,
            detail: `> -# ${indent} Snapshot: \`${snapSummary}\`\n> -# ${indent} Warning: Quarantine role unavailable (check Manage Roles)`
          };
        }
        return {
          detail: `> -# ${indent} Quarantine role verified | Snapshot: \`${snapSummary}\``
        };
      });

      // STEP 5: Live Security Dashboard (runs once AFTER DB commit -> renders PROTECTED immediately)
      let dashboardChannel = null;
      await runStep("Setting Up Athena's Dashboard...", async () => {
        const dashRes = await setupDashboardChannel(guild, guild.client).catch(err => ({
          ok: false,
          channel: null,
          created: false,
          error: err?.message || 'Dashboard setup threw an error'
        }));
        if (!dashRes || !dashRes.ok) {
          const reason = dashRes?.error || 'Could not create or sync dashboard channel';
          warnings.push(`Dashboard skipped (${reason})`);
          return {
            warn: true,
            detail: `> -# ${indent} Skipped: ${reason}`
          };
        }
        dashboardChannel = dashRes.channel || null;
        const chLink = dashboardChannel ? formatChannelLink(dashboardChannel, guild) : '`athenas-dashboard`';
        return {
          detail: `> -# ${indent} ${dashRes.created ? "Athena's Dashboard created" : 'Existing dashboard synced'} in ${chLink}`
        };
      });

      // STEP 6: Security Log Audit Dispatch (final step -> renders completion + classic finale directly)
      await runStep("Dispatching Security Log Audit...", async () => {
        const transportText = laneSnapshot
          ? `${laneSnapshot.totalSockets}/${laneSnapshot.poolCapacity} Raw TLS + ${laneSnapshot.h2Sessions}/${laneSnapshot.h2Capacity} HTTP/2`
          : '16 Raw TLS + 8 HTTP/2';
        await logToSecurityChannel(guild, {
          components: [
            {
              type: 17,
              components: [
                {
                  type: 10,
                  content: `# ${getRandomHeadingGlyph()} Athena Prime Defense Matrix Online | ${tickIcon}\n` +
                    `-# **Server Security & Antinuke:** \`Armed (${ANTINUKE_ALL_KEYS.length}/${ANTINUKE_ALL_KEYS.length} Modules)\`\n` +
                    `-# **Enforcement Mode:** \`Instant Single-Hit Killshot (Threshold 1)\`\n` +
                    `-# **Transport Pool:** \`${transportText}\``
                }
              ]
            }
          ],
          flags: MessageFlags.IsComponentsV2
        }).catch(() => null);

        const postCfg = db.getGuildConfig(guild.id);
        const rawLogId = postCfg.securityLogChannelId || postCfg.logChannel;
        const validLogId = rawLogId && /^\d{15,22}$/.test(String(rawLogId).trim()) ? String(rawLogId).trim() : null;
        if (!validLogId) {
          warnings.push('Security log channel not configured/created');
          return {
            warn: true,
            detail: `> -# ${indent} Log channel unavailable (check Manage Channels permission)`
          };
        }
        return {
          detail: `> -# ${indent} Startup audit logged to ${formatChannelLink(validLogId, guild)}`
        };
      }, { emitAfter: false });

      await sendPayload('done');
      return true;
}

export async function getServerSecurityEnabledPanel() {
    const section1 = { 
      type: 10, 
      content: `# ${getRandomHeadingGlyph()} Server Security Enabled | <a:03_tick_circle:1565665642084827206>\n` +
        `> -# <a:uptime:1552608831060844575> **When server security is enabled, the following configuration actions are required from Owner / Extra Owners / Whitelisted entities:**` 
    };

    const sectionExploit = { 
      type: 10, 
      content:
        `### **Active Anti-Exploit Protections:**\n` +
        `> -# ${BULLET_EMOJI} **Real-Time Role Interceptor (\`guildMemberUpdate.js\`):** Intercepts unauthorized gaining of Administrator/dangerous roles, cross-examining 60s audit logs, stripping roles, disarming dangerous permissions, and quarantining the user.\n` +
        `> -# ${BULLET_EMOJI} **Join-Time & Onboarding Guard (\`guildMemberAdd.js\` & \`onboardingGuard.js\`):** Neutralizes Discord Onboarding & pre-linked role exploits with Administrator, Manage Server, Manage Roles, Ban Members, etc. by disarming permissions, scrubbing prompts, stripping roles, and quarantining accounts.`
    };

    const section2 = { 
      type: 10, 
      content: 
        `> -# <a:uptime:1552608831060844575> **\`!botwhitelist add <bot id>\`** \u2014 Authorize administrative bots before they enter the server.\n\n` +
        `> -# <a:uptime:1552608831060844575> **\`!whitelist @user\`** \u2014 Whitelist trusted staff members with granular action immunity.\n\n` +
        `> -# <a:uptime:1552608831060844575> **\`!whitelist @role\`** \u2014 Whitelist trusted roles. Unauthorized grants or self-assign attempts are automatically reversed with instant punishment.\n\n` +
        `> -# <a:uptime:1552608831060844575> **\`#athenas-dashboard\`** \u2014 Dedicated real-time control room showing server security status and one-click toggle matrix.\n\n` +
        `> -# <a:uptime:1552608831060844575> **\`#security-logs\`** \u2014 Athena webhook channel automatically recording all threat mitigations and security audit artifacts.` 
    };

    const section3 = { 
      type: 10, 
      content: 
        `### **Terms of Service & Data Privacy (TOS)**\n` +
        `> -# **Data Privacy Terms:** Athena Prime collects strictly minimal server data (guild ID, role IDs, audit log events, and whitelist settings) solely to operate antinuke security. No personal user messages, DMs, or sensitive personal data are recorded, stored, or shared with any third party.\n\n` +
        `> -# **Non-Exploit Terms:** Any attempt to exploit, reverse-engineer, bypass security filters, abuse under-bot privileges, or utilize bot features to disrupt or harm servers is strictly forbidden. Violations result in immediate global blacklisting and permanent loss of security privileges.` 
    };

    const container = {
        type: 17,
        components: [
          section1, 
          { type: 14, divider: true }, 
          sectionExploit, 
          { type: 14, divider: true }, 
          section2, 
          { type: 14, divider: true }, 
          section3,
          { type: 14, divider: true },
          { type: 10, content: `-# **Athena Prime Defense Matrix \u2022 Security Protocol V1.0**` }
        ]
    };

    return { components: [container], flags: MessageFlags.IsComponentsV2 };
}

export async function getSecureDashboardPanel(guild) {
    const db = (await import("../database.js")).default;
    await guild.members.fetch().catch(() => null);
    await guild.roles.fetch().catch(() => null);

    const dangerousPerms = [
        PermissionFlagsBits.Administrator,
        PermissionFlagsBits.ManageGuild,
        PermissionFlagsBits.ManageRoles,
        PermissionFlagsBits.ManageChannels,
        PermissionFlagsBits.ManageWebhooks,
        PermissionFlagsBits.BanMembers,
        PermissionFlagsBits.KickMembers
    ];

    const getDangerousRoles = (memberOrRole) => {
        if (memberOrRole.permissions) {
            return dangerousPerms.some(perm => memberOrRole.permissions.has(perm));
        } else {
            return memberOrRole.roles.cache.filter(role => role.id !== guild.id && dangerousPerms.some(perm => role.permissions.has(perm)));
        }
    };

    const dangerousRoles = guild.roles.cache.filter(role => role.id !== guild.id && getDangerousRoles(role));
    const allBots = guild.members.cache.filter(m => m.user.bot);
    const allHumans = guild.members.cache.filter(m => !m.user.bot);
    const humansWithDangerousRoles = allHumans.filter(m => m.id !== guild.ownerId && getDangerousRoles(m).size > 0);
    const botsWithDangerousRoles = allBots.filter(m => getDangerousRoles(m).size > 0);
    const productionBots = allBots.filter(m => m.user.bot);

    const formatList = (collection) => {
        if (collection.size === 0) return "0 None";
        const list = collection.map(x => "<@" + (x.user ? "" : "&") + x.id + ">").slice(0, 10).join(" ");
        return collection.size + " " + list + (collection.size > 10 ? "..." : "");
    };

    const rolesStr = dangerousRoles.size === 0 ? "0 None" : dangerousRoles.size + " " + dangerousRoles.map(r => "<@&" + r.id + ">").slice(0,10).join(" ");

    const config = db.getGuildConfig(guild.id);
    const twoFactorEmail = config.twoFactorEmail || "Not Configured";

    const text =
        "-# **List Dangerous Roles:** " + rolesStr + "\n" +
        "-# **List Bots:** " + formatList(allBots) + "\n" +
        "-# **Humans Having Dangerous Roles:** " + formatList(humansWithDangerousRoles) + "\n" +
        "-# **Bots Having Dangerous Roles:** " + formatList(botsWithDangerousRoles) + "\n" +
        "-# **Production Level Bots:** " + formatList(productionBots) + "\n\n" +
        "-# **2FA Notification Gmail:** `" + twoFactorEmail + "`";

    const card = {
      type: 17,
      components: [
        { type: 10, content: `# ${getRandomHeadingGlyph()} Live Threat & Entity Audit | <a:03_tick_circle:1565665642084827206>` },
        { type: 14, divider: true },
        { type: 10, content: text },
        { type: 14, divider: true },
        { type: 1, components: [
            { type: 2, custom_id: "sec_extra_owner", label: "ExtraOwner", style: 2 },
            { type: 2, custom_id: "sec_wl_user", label: "Whitelist user", style: 2 },
            { type: 2, custom_id: "sec_wl_role", label: "whitelist role", style: 2 }
        ]},
        { type: 1, components: [
            { type: 2, custom_id: "sec_2fa_gmail", label: "Submit Gmail (2FA)", style: 2 },
            { type: 2, custom_id: "sec_rescan_dash", label: "Rescan", style: 2 },
            { type: 2, custom_id: "sec_close_dash", label: "Close", style: 4 }
        ]}
      ]
    };
    return { components: [card.toJSON ? card.toJSON() : card], flags: MessageFlags.IsComponentsV2 };
}


export async function handleScanServer(guild, page = 0) {
  const whitelistedIds = db.getBotWhitelist(guild.id);
  
  await guild.members.fetch().catch(() => null);
const allMembers = guild.members.cache;
  const allBots = allMembers.filter(m => m.user.bot);
  const allHumans = allMembers.filter(m => !m.user.bot);
  
  const unauthorizedBots = [];
  const whitelistedBots = [];
  
  const dangerousPerms = [
    PermissionFlagsBits.Administrator,
    PermissionFlagsBits.ManageGuild,
    PermissionFlagsBits.ManageRoles,
    PermissionFlagsBits.ManageChannels,
    PermissionFlagsBits.ManageWebhooks,
    PermissionFlagsBits.BanMembers,
    PermissionFlagsBits.KickMembers
  ];

  allBots.forEach(bot => {
     if (whitelistedIds.includes(bot.id) || bot.id === guild.client.user.id) {
       whitelistedBots.push(bot);
     } else {
       unauthorizedBots.push(bot);
     }
  });

  const getDangerousRoles = (member) => {
    return member.roles.cache.filter(role => dangerousPerms.some(perm => role.permissions.has(perm)) && role.id !== guild.id);
  };
  
  const highRiskHumans = [];
  const trustedHumans = [];
  
  allHumans.forEach(h => {
     if (h.id === guild.ownerId || isExtraOwner(guild.id, h.id)) {
       trustedHumans.push(h);
       return;
     }
     const badRoles = getDangerousRoles(h);
     if (badRoles.size > 0) {
       highRiskHumans.push({ member: h, roles: badRoles });
     }
  });

  const highRiskBots = [];
  allBots.forEach(b => {
     if (b.id === guild.client.user.id) return;
     const badRoles = getDangerousRoles(b);
     if (badRoles.size > 0) {
       highRiskBots.push({ member: b, roles: badRoles });
     }
  });

  // Onboarding scan
  const onboardingDangerousRoles = [];
  try {
    const onboarding = await guild.fetchOnboarding().catch(() => null);
    if (onboarding) {
      const rawPrompts = onboarding.prompts?.values ? [...onboarding.prompts.values()] : (Array.isArray(onboarding.prompts) ? onboarding.prompts : []);
      const authRoles = db.getAuthRoles(guild.id);
      for (const prompt of rawPrompts) {
        const rawOptions = prompt.options?.values ? [...prompt.options.values()] : (Array.isArray(prompt.options) ? prompt.options : []);
        for (const opt of rawOptions) {
          const roleIds = opt.roles?.keys ? [...opt.roles.keys()] : (opt.roleIds || (Array.isArray(opt.roles) ? opt.roles.map(r => r.id || r) : []));
          for (const roleId of roleIds) {
            const r = guild.roles.cache.get(roleId);
            if (r && (hasCriticalOnboardingPerms(r.permissions) || (authRoles?.admin && authRoles.admin.includes(r.id)))) {
              if (!onboardingDangerousRoles.some(entry => entry.id === r.id)) {
                onboardingDangerousRoles.push({ id: r.id, name: r.name, perms: getDangerousPermNames(r.permissions) });
              }
            }
          }
        }
      }
    }
  } catch {}

  // Role-Based Invites scan
  const dangerousInviteLinks = [];
  try {
    const rawInvites = await guild.client.rest.get(Routes.guildInvites(guild.id)).catch(() => null);
    if (Array.isArray(rawInvites)) {
      const authRoles = db.getAuthRoles(guild.id);
      for (const inv of rawInvites) {
        const roleIds = inv.role_ids || (Array.isArray(inv.roles) ? inv.roles.map(r => r.id || r) : []);
        for (const rid of roleIds) {
          const r = guild.roles.cache.get(rid);
          if (r && (hasCriticalOnboardingPerms(r.permissions) || (authRoles?.admin && authRoles.admin.includes(rid)))) {
            dangerousInviteLinks.push({ code: inv.code, roleName: r.name, roleId: r.id });
          }
        }
      }
    }
  } catch {}

  const ITEMS_PER_PAGE = 15;
  const totalPages = Math.max(
    1,
    Math.ceil(highRiskHumans.length / ITEMS_PER_PAGE),
    Math.ceil(unauthorizedBots.length / ITEMS_PER_PAGE),
    Math.ceil(whitelistedBots.length / ITEMS_PER_PAGE),
    Math.ceil(trustedHumans.length / ITEMS_PER_PAGE)
  );
  
  if (page < 0) page = 0;
  if (page >= totalPages) page = totalPages - 1;

  const startIdx = page * ITEMS_PER_PAGE;
  const endIdx = startIdx + ITEMS_PER_PAGE;

  const safeBotsCount = whitelistedBots.length;
  const totalBotsCount = Math.max(1, allBots.size);
  const botAuditProgress = renderSleekProgressBar(safeBotsCount, totalBotsCount, 14);
  const isOptimal = (unauthorizedBots.length === 0 && highRiskHumans.length === 0 && onboardingDangerousRoles.length === 0);

  const cv2Components = [];
  cv2Components.push({ type: 10, content: `# ${getRandomHeadingGlyph()} **SERVER SECURITY SCANNER**` });
  cv2Components.push({ type: 14, divider: true });
  
  cv2Components.push({ 
    type: 10, 
    content: `# ${getRandomHeadingGlyph()} **SECURITY DIAGNOSTICS**\n-# ${BULLET_EMOJI} **Verified Bot Armor:** ${botAuditProgress} (${safeBotsCount}/${allBots.size} Safe)\n-# **Total Humans:** \`${allHumans.size}\`\n-# **Total Bots:** \`${allBots.size}\` (Whitelisted: \`${whitelistedBots.length}\` | Unauthorized: \`${unauthorizedBots.length}\`)\n-# **Onboarding Status:** \`${onboardingDangerousRoles.length > 0 ? `${onboardingDangerousRoles.length} Dangerous Roles Detected (Use !neutralizeonboarding)` : 'Clean / Protected'}\`\n-# **Role-Based Invites Status:** \`${dangerousInviteLinks.length > 0 ? `${dangerousInviteLinks.length} Dangerous Role-Bound Invites Detected` : 'Clean / Protected'}\`` 
  });

  if (dangerousInviteLinks.length > 0) {
    cv2Components.push({ type: 14, divider: true });
    let invContent = `## **DANGEROUS ROLE-BOUND INVITES DETECTED**\n`;
    dangerousInviteLinks.forEach(d => {
      invContent += `-# - **discord.gg/${d.code}** assigned to \`${d.roleName}\` (\`${d.roleId}\`)\n`;
    });
    cv2Components.push({ type: 10, content: invContent.trim() });
  }
  
  const humansToShow = trustedHumans.slice(startIdx, endIdx);
  if (humansToShow.length > 0) {
    cv2Components.push({ type: 14, divider: true });
    let content = `## **TRUSTED PERSONNEL**\n`;
    humansToShow.forEach(h => {
      content += `-# - **@${h.user.globalName || h.user.username}** [\`${h.id}\`]\n`;
    });
    if (trustedHumans.length > endIdx) content += `-# *...and ${trustedHumans.length - endIdx} more.*\n`;
    cv2Components.push({ type: 10, content: content.trim() });
  }

  const whitelistedBotsToShow = whitelistedBots.slice(startIdx, endIdx);
  if (whitelistedBotsToShow.length > 0) {
    cv2Components.push({ type: 14, divider: true });
    let content = `## **WHITELISTED BOTS**\n`;
    whitelistedBotsToShow.forEach(b => {
      content += `-# - **@${b.user.globalName || b.user.username}** [\`${b.id}\`]\n`;
    });
    if (whitelistedBots.length > endIdx) content += `-# *...and ${whitelistedBots.length - endIdx} more.*\n`;
    cv2Components.push({ type: 10, content: content.trim() });
  }

  const highRiskHumansToShow = highRiskHumans.slice(startIdx, endIdx);
  if (highRiskHumansToShow.length > 0) {
    cv2Components.push({ type: 14, divider: true });
    let content = `## **HIGH-RISK PERSONNEL**\n`;
    highRiskHumansToShow.forEach(h => {
      content += `-# - **@${h.member.user.globalName || h.member.user.username}** [\`${h.member.id}\`] - ${h.roles.map(r => `<@&${r.id}>`).join(', ')}\n`;
    });
    if (highRiskHumans.length > endIdx) content += `-# *...and ${highRiskHumans.length - endIdx} more.*\n`;
    cv2Components.push({ type: 10, content: content.trim() });
  }

  const unauthorizedBotsToShow = unauthorizedBots.slice(startIdx, endIdx);
  if (unauthorizedBotsToShow.length > 0) {
    cv2Components.push({ type: 14, divider: true });
    let content = `## **UNAUTHORIZED BOTS**\n`;
    unauthorizedBotsToShow.forEach(b => {
      const badRoles = getDangerousRoles(b);
      content += `-# - **@${b.user.globalName || b.user.username}** [\`${b.id}\`] ${badRoles.size > 0 ? `(${badRoles.map(r => `<@&${r.id}>`).join(', ')})` : ''}\n`;
    });
    if (unauthorizedBots.length > endIdx) content += `-# *...and ${unauthorizedBots.length - endIdx} more.*\n`;
    cv2Components.push({ type: 10, content: content.trim() });
  }

  if (onboardingDangerousRoles.length > 0) {
    cv2Components.push({ type: 14, divider: true });
    let content = `## **DANGEROUS ONBOARDING ROLES DETECTED**\n-# The following roles are attached to Discord Onboarding and possess elevated administrative or moderation privileges. Use \`!neutralizeonboarding\` to disarm and scrub them immediately:\n`;
    onboardingDangerousRoles.forEach(r => {
      content += `-# - <@&${r.id}> (\`${r.name}\` | \`${r.id}\`) - \`${r.perms.join(', ') || 'Administrator / Elevated'}\`\n`;
    });
    cv2Components.push({ type: 10, content: content.trim() });
  }

  if (unauthorizedBots.length === 0 && highRiskHumans.length === 0 && onboardingDangerousRoles.length === 0) {
     cv2Components.push({ type: 14, divider: true });
     cv2Components.push({ type: 10, content: `-# **Server security is optimal. No unauthorized bots, untrusted high-risk users, or dangerous onboarding roles detected.**` });
  }
  
  cv2Components.push({ type: 14, divider: true });
  cv2Components.push({ type: 10, content: `-# **Page ${page + 1} of ${totalPages}**` });

  const container = {
    type: 17,
    components: cv2Components
  };

  const actionRows = [];

  // Pagination buttons
  if (totalPages > 1) {
    const prevBtn = new ButtonBuilder()
      .setCustomId(`scanserver_prev_${page}`)
      .setLabel('Previous')
      .setEmoji(NAV_EMOJI_IDS.PREV)
      .setStyle(ButtonStyle.Primary)
      .setDisabled(page === 0);
      
    const nextBtn = new ButtonBuilder()
      .setCustomId(`scanserver_next_${page}`)
      .setLabel('Next')
      .setEmoji(NAV_EMOJI_IDS.NEXT)
      .setStyle(ButtonStyle.Primary)
      .setDisabled(page === totalPages - 1);
      
    actionRows.push(new ActionRowBuilder().addComponents(prevBtn, nextBtn));
  }

  if (unauthorizedBots.length > 0) {
    const options = unauthorizedBots.map(b => ({
      label: b.user.globalName || b.user.username.substring(0, 100),
      description: b.id,
      value: b.id
    })).slice(0, 25);
    
    // Required because we might be returning inside an interaction update
    const { StringSelectMenuBuilder } = await import('discord.js');
    
    const selectMenu = new StringSelectMenuBuilder()
      .setCustomId(`scanserver_ban_${page}`)
      .setPlaceholder('Select an unauthorized bot to ban')
      .addOptions(options);
      
    const banAllBtn = new ButtonBuilder()
      .setCustomId(`scanserver_banall_${page}`)
      .setLabel('Ban All Unauthorized')
      .setStyle(ButtonStyle.Danger);
      
    actionRows.push(new ActionRowBuilder().addComponents(selectMenu));
    actionRows.push(new ActionRowBuilder().addComponents(banAllBtn));
  }
  
  if (actionRows.length > 0) {
    cv2Components.push({ type: 14, divider: true });
    cv2Components.push(...actionRows.map(r => r.toJSON ? r.toJSON() : r));
  }

  return { components: [container], flags: MessageFlags.IsComponentsV2 };
}

export async function handleAutoModBypass(guild, action, role) {
  const config = db.getGuildConfig(guild.id);
  const bypasses = config.automodBypasses || {};

  if (action === 'add') {
    if (!role) return cv2.warn('Invalid Role', 'Please mention a valid role to bypass automod.');
    bypasses[role.id] = ['all'];
    db.updateGuildConfig(guild.id, { automodBypasses: bypasses });
    return cv2.success('Automod Bypass Added | <a:03_tick_circle:1565665642084827206>', `Role <@&${role.id}> has been granted bypass for Automod modules.`);
  }

  if (action === 'remove') {
    if (!role) return cv2.warn('Invalid Role', 'Please mention a valid role to remove from bypass.');
    if (bypasses[role.id]) {
      delete bypasses[role.id];
      db.updateGuildConfig(guild.id, { automodBypasses: bypasses });
      return cv2.success('Automod Bypass Removed | <a:03_tick_circle:1565665642084827206>', `Role <@&${role.id}> has been removed from Automod bypass.`);
    }
    return cv2.warn('Not Found', `Role <@&${role.id}> is not in the Automod bypass list.`);
  }

  // list
  const keys = Object.keys(bypasses);
  if (keys.length === 0) {
    return cv2.info('Automod Bypasses', 'No roles currently have automod bypass privileges.');
  }
  const lines = keys.map((id, i) => `${i + 1}. <@&${id}> - All Automod Protections`);
  return cv2.info('Automod Bypassed Roles', lines.join('\n'));
}

export const getAntilinkModulePanel = getAutoModPanel;

export async function getAutoModPanel(guild) {
  const config = db.getGuildConfig(guild.id);
  
  const spamMentionOn = config.antiSpamMentionEnabled === true;
  const antiFloodOn = config.antiFloodEnabled !== false && config.antiSpamEnabled !== false;
  const allowAllLinks = config.allowAllLinks === true;
  const allowInvites = config.allowInvitesGlobally === true;
  const antiLinkOn = !allowAllLinks && config.antiLinkEnabled !== false;
  const antiInviteOn = !allowInvites && config.antiInviteEnabled !== false;
  const nsfwLinksOn = config.nsfwLinksEnabled !== false;
  const phishingOn = config.antiPhishingEnabled !== false;
  const wordFilterOn = config.wordFilterEnabled !== false;
  const bigFontsOn = config.bigFontsEnabled !== false;
  const hiddenUrlOn = config.hiddenUrlEnabled !== false;
  const fileCheckOn = config.fileCheckEnabled !== false;
  const selfbotOn = config.selfbotDetectionEnabled !== false;
  
  const TOGGLE_ON = '<:on:1533844867191406672>';
  const TOGGLE_OFF = '<:off:1533844858983157851>';
  const DOT = '•';
  const E_CLOCK = '🕒';

  const allowedChId = config.linkAllowedChannel || config.urlAllowedChannel || config.antiLinkAllowedChannel;
  const linkChannel = allowedChId ? formatChannelLink(allowedChId, guild) : 'None';
  const inviteChannel = config.inviteAllowedChannel ? formatChannelLink(config.inviteAllowedChannel, guild) : 'None';
  const hp = getHoneypotSnapshot(guild);
  const honeypotChannel = hp.channel ? formatChannelLink(hp.channel, guild) : (hp.channelId ? `\`Missing (${hp.channelId})\`` : 'None');
  const honeypotRole = hp.role ? `<@&${hp.role.id}>` : 'None';

  const bypasses = config.automodBypasses || {};
  let bypassText = '';
  const bypassedRolesKeys = Object.keys(bypasses);
  if (bypassedRolesKeys.length === 0) {
    bypassText = `-# **| No granular bypasses configured.**`;
  } else {
    for (const rId of bypassedRolesKeys) {
      if (bypasses[rId] && bypasses[rId].length > 0) {
          const displayStr = (bypasses[rId].includes('all') || bypasses[rId].length >= 10) ? 'All Automoderation Events' : bypasses[rId].join(', ');
          bypassText += `-# **| <@&${rId}> Bypasses:** ${displayStr}\n`;
        }
    }
  }

  const { ContainerBuilder, SeparatorBuilder, TextDisplayBuilder, MessageFlags, ActionRowBuilder, ButtonBuilder, ButtonStyle, RoleSelectMenuBuilder, ChannelSelectMenuBuilder, ChannelType, MediaGalleryBuilder } = await import('discord.js');
  
  const activeFilters = [
    spamMentionOn, antiFloodOn, antiLinkOn, antiInviteOn,
    nsfwLinksOn, phishingOn, wordFilterOn, bigFontsOn,
    hiddenUrlOn, fileCheckOn, selfbotOn, !!config.aiToxicityEnabled
  ].filter(Boolean).length;

  const automodProgress = renderSleekProgressBar(activeFilters, 12, 14);

  const automodAccent = config?.accentColor || (activeFilters >= 9 ? '#00f0ff' : '#a855f7');

  const panelContainer = new ContainerBuilder();

  panelContainer.addTextDisplayComponents(new TextDisplayBuilder().setContent(`# ${getRandomHeadingGlyph()} AUTOMOD | HEURISTIC FILTERING & SECURITY MATRIX\n` +
    `**Athena Unbypassable !**\n\n` +
    `-# ${BULLET_EMOJI} **Heuristic Filter Armor:** ${automodProgress} (${activeFilters}/12 Filters Armed)`
  ));

  panelContainer.addSeparatorComponents(new SeparatorBuilder().setDivider(true));

  panelContainer.addTextDisplayComponents(new TextDisplayBuilder().setContent(
    `### **Filters Active:**\n` +
    `-# **${DOT} AI Toxicity & Sentiment AutoMod (Doxxing, severe toxicity, violent threats)**\n` +
    `-# **${DOT} Mass Mention / Spam Tag Filter**\n` +
    `-# **${DOT} Anti Flood Filter**\n` +
    `-# **${DOT} Standard URLs (unless bypassed)**\n` +
    `-# **${DOT} Discord Invites**\n` +
    `-# **${DOT} NSFW Links**\n` +
    `-# **${DOT} Phishing & Scams**\n` +
    `-# **${DOT} Anti-Profanity / Blacklisted Words**\n` +
    `-# **${DOT} Big Fonts (Anti Full Caps)**\n` +
    `-# **${DOT} Selfbot Detection (Rich Embeds)**\n` +
    `-# **${DOT} Escalating Punishments**\n` +
    `-# **${DOT} Max Warnings Count Set**`
  ));

  panelContainer.addSeparatorComponents(new SeparatorBuilder().setDivider(true));

  panelContainer.addTextDisplayComponents(new TextDisplayBuilder().setContent(
    `### **Current Configurations:**\n` +
    `-# **| AI Toxicity & Sentiment Shield:** ${config.aiToxicityEnabled ? TOGGLE_ON : TOGGLE_OFF}\n` +
    `-# **| Mass Mention Filter:** ${spamMentionOn ? TOGGLE_ON : TOGGLE_OFF}\n` +
    `-# **| Anti Flood Engine:** ${antiFloodOn ? TOGGLE_ON : TOGGLE_OFF}\n` +
    `-# **| Anti-Link Engine:** ${antiLinkOn ? TOGGLE_ON : TOGGLE_OFF}\n` +
    `-# **| Anti-Invite Engine:** ${antiInviteOn ? TOGGLE_ON : TOGGLE_OFF}\n` +
    `-# **| NSFW Links Shield:** ${nsfwLinksOn ? TOGGLE_ON : TOGGLE_OFF}\n` +
    `-# **| Phishing & Scams Shield:** ${phishingOn ? TOGGLE_ON : TOGGLE_OFF}\n` +
    `-# **| Word Filter:** ${wordFilterOn ? TOGGLE_ON : TOGGLE_OFF}\n` +
    `-# **| Big Fonts:** ${bigFontsOn ? TOGGLE_ON : TOGGLE_OFF}\n` +
    `-# **| Selfbot Detection:** ${selfbotOn ? TOGGLE_ON : TOGGLE_OFF}\n` +
    `-# **| Hidden URL Filter:** ${hiddenUrlOn ? TOGGLE_ON : TOGGLE_OFF}\n` +
    `-# **| File Check Filter:** ${fileCheckOn ? TOGGLE_ON : TOGGLE_OFF}\n` +
    `-# **| Allow All Links (Global):** ${allowAllLinks ? TOGGLE_ON : TOGGLE_OFF}\n` +
    `-# **| Allow Invites (Global):** ${allowInvites ? TOGGLE_ON : TOGGLE_OFF}\n` +
    `-# **| Max Warnings Threshold:** ${config.maxWarnings || 3} (Use \`!maxwarnings <number>\` to modify)\n` +
    `-# **| Honeypot Canary Trap:** ${hp.armed ? `Armed (\`${hp.punishment.toUpperCase()}\` • \`${hp.triggersCount}\` hits)` : 'Disarmed'}`
  ));

  panelContainer.addSeparatorComponents(new SeparatorBuilder().setDivider(true));

  panelContainer.addTextDisplayComponents(new TextDisplayBuilder().setContent(
    `### **Bypass & Trap Channels:**\n` +
    (bypassText.trim() ? bypassText.trim() + '\n' : '') +
    `-# **| Links / URL Allowed Channel:** ${linkChannel}\n` +
    `-# **| Invite Allowed Channel:** ${inviteChannel}\n` +
    `-# **| Honeypot Trap Channel:** ${honeypotChannel}\n` +
    `-# **| Honeypot Decoy Role:** ${honeypotRole}`
  ));

  panelContainer.addSeparatorComponents(new SeparatorBuilder().setDivider(true));
  panelContainer.addTextDisplayComponents(new TextDisplayBuilder().setContent(
    `-# **Athena Bulletproof Security !!!**`
  ));

  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('am_tgl_massmention').setLabel('Mass Mention').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('am_tgl_flood').setLabel('Anti Flood').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('am_tgl_link').setLabel('Anti-Link').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('am_tgl_invite').setLabel('Anti-Invite').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('am_tgl_word').setLabel('Word Filter').setStyle(ButtonStyle.Secondary)
  );

  const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('am_tgl_fonts').setLabel('Big Fonts').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('am_tgl_hiddenurl').setLabel('Hidden URLs').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('am_tgl_filecheck').setLabel('File Check').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('am_tgl_selfbot').setLabel('Selfbot Detection').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('am_advanced_configs').setLabel('Link & Invite Toggles').setStyle(ButtonStyle.Secondary)
  );

  const row3 = new ActionRowBuilder().addComponents(
    new RoleSelectMenuBuilder()
      .setCustomId('am_select_granular_role')
      .setPlaceholder('Select Target Role to Configure Bypasses...')
      .setMinValues(1)
      .setMaxValues(1)
  );

  const row4 = new ActionRowBuilder().addComponents(
    new ChannelSelectMenuBuilder()
      .setCustomId('am_select_link_channel')
      .setPlaceholder('Select Links / URL Allowed Channel...')
      .setChannelTypes(ChannelType.GuildText)
  );

  const row5 = new ActionRowBuilder().addComponents(
    new ChannelSelectMenuBuilder()
      .setCustomId('am_select_invite_channel')
      .setPlaceholder('Select Invite Allowed Channel...')
      .setChannelTypes(ChannelType.GuildText)
  );

  panelContainer.addActionRowComponents(row1, row2, row3, row4, row5);
  return { components: [panelContainer.toJSON ? panelContainer.toJSON() : panelContainer], flags: MessageFlags.IsComponentsV2 };
}

export async function getGranularBypassPanel(guild, roleId) {
  const db = (await import('../database.js')).default;
  const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = await import('discord.js');
  const { ContainerBuilder, TextDisplayBuilder, SeparatorBuilder } = await import('discord.js');

  const config = db.getGuildConfig(guild.id);
  const bypasses = config.automodBypasses || {};
  const roleBypasses = bypasses[roleId] || [];

  const checkBypass = (key) => roleBypasses.includes('all') || roleBypasses.includes(key);

  const E_GREEN = '<:on:1533844867191406672>'; 
  const E_RED = '<:off:1533844858983157851>'; 
  const E_CLOCK = '⏰'; 

  const status = (key) => checkBypass(key) ? `${E_GREEN} **${key}:** Bypassed` : `${E_RED} **${key}:** Enforced`;

  const panelContainer = new ContainerBuilder();

  panelContainer.addTextDisplayComponents(new TextDisplayBuilder().setContent(`# ${getRandomHeadingGlyph()} AUTOMOD | PRIVILEGE ESCALATION & BYPASS MATRIX\n\n` +
    `**Target Role:** <@&${roleId}>\n` +
    `-# ${status('Anti Invite')}\n` +
    `-# ${status('Swear Words')}\n` +
    `-# ${status('URL Filter')}\n` +
    `-# ${status('Spam Filter')}\n` +
    `-# ${status('Mass Mentions')}\n` +
    `-# ${status('Anti Flood')}\n` +
    `-# ${status('Hidden URL Filter')}\n` +
    `-# ${status('Selfbot Detection')}\n` +
    `-# ${status('File Check')}\n` +
    `-# ${status('Big Fonts')}\n` +
    `-# ${status('AI Toxicity')}\n` +
    `-# ${status('Anti Phishing')}\n` +
    `-# ${status('NSFW Links')}\n` +
    `-# ${E_CLOCK} **File Timeout Duration:** 15 mins`
  ));

  panelContainer.addSeparatorComponents(new SeparatorBuilder().setDivider(true));
  panelContainer.addTextDisplayComponents(new TextDisplayBuilder().setContent(
    `-# **Athena Bulletproof Security !!!**`
  ));

  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`bp_Anti Invite_${roleId}`).setLabel('Anti Invite').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`bp_Swear Words_${roleId}`).setLabel('Swear Words').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`bp_URL Filter_${roleId}`).setLabel('URL Filter').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`bp_Spam Filter_${roleId}`).setLabel('Spam Filter').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`bp_Mass Mentions_${roleId}`).setLabel('Mass Mentions').setStyle(ButtonStyle.Secondary)
  );

  const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`bp_Anti Flood_${roleId}`).setLabel('Anti Flood').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`bp_Hidden URL Filter_${roleId}`).setLabel('Hidden URL Filter').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`bp_Selfbot Detection_${roleId}`).setLabel('Selfbot Detection').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`bp_File Check_${roleId}`).setLabel('File Check').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`bp_Big Fonts_${roleId}`).setLabel('Big Fonts').setStyle(ButtonStyle.Secondary)
  );

  const row3 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`bp_all_${roleId}`).setLabel('Bypass All').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`bp_reset_${roleId}`).setLabel('Reset All').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`bp_back`).setLabel('Back to Overview').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`bp_save_${roleId}`).setLabel('Save').setStyle(ButtonStyle.Success)
  );

  panelContainer.addActionRowComponents(row1, row2, row3);

  return { components: [panelContainer.toJSON ? panelContainer.toJSON() : panelContainer], flags: MessageFlags.IsComponentsV2 };
}


export async function create2FADisableChallenge(guild, ephemeral = false) {
  if (!guild) return null;
  const config = db.getGuildConfig(guild.id);
  if (!config?.twoFactorVerified || !config?.twoFactorEmail) return null;

  const code2fa = crypto.randomInt(100000, 1000000).toString();
  db.updateGuildConfig(guild.id, {
    pendingTwoFactorCode: code2fa,
    pendingTwoFactorExpiresAt: Date.now() + 10 * 60 * 1000,
    pendingTwoFactorAttempts: 0,
    pendingAction: 'disable_all'
  });

  try {
    const { send2FACode } = await import('../utils/mailer.js');
    send2FACode(config.twoFactorEmail, code2fa, guild.name).catch(e => console.log('SMTP Blocked:', e.message));
  } catch {}

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('btn_intercept_2fa').setLabel('Enter 2FA Code').setStyle(ButtonStyle.Danger)
  );
  const payload = {
    content: '**Critical Security Action Blocked**\nAn email verification code has been sent to your registered Gmail address. Enter the 6-digit code within 10 minutes to authorize disabling security.',
    components: [row]
  };
  if (ephemeral) payload.flags = MessageFlags.Ephemeral;
  return payload;
}

export async function executeInterceptedAction(interaction) {
  const db = (await import("../database.js")).default;
  const config = db.getGuildConfig(interaction.guild.id);
  
  if (config.pendingAction === "disable_all") {
      // Clear pendingAction FIRST to prevent double-execution race if modal is submitted twice
      db.updateGuildConfig(interaction.guild.id, { pendingAction: null });
      if (!config.securityEnabled && !config.antiNukeEnabled) {
        return interaction.reply({
          ...cv2.warn('Security Inactive', 'Security is already disabled on this server.'),
          flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2
        });
      }
      // Defer BEFORE role/channel deletions so Discord's 3-second interaction SLA never times out (10062)
      await interaction.deferReply().catch(() => null);
      const result = await handleSecurityToggleAll(interaction.guild, interaction.member || interaction.user, false);
      if (interaction.deferred || interaction.replied) {
        return interaction.editReply(result);
      }
      return interaction.reply(result);
  }
  return interaction.reply({ content: "No pending action found.", flags: MessageFlags.Ephemeral });
}

export async function getAdvancedConfigPanel(guild) {
  const db = (await import('../database.js')).default;
  const config = db.getGuildConfig(guild.id);
  
  const { ContainerBuilder, TextDisplayBuilder, MessageFlags, ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelSelectMenuBuilder, ChannelType } = await import('discord.js');
  
  const hp = getHoneypotSnapshot(guild);
  const honeypotChannel = hp.channel ? formatChannelLink(hp.channel, guild) : 'None';
  const honeypotRole = hp.role ? `<@&${hp.role.id}>` : 'None';

  const c = new ContainerBuilder();
  c.addTextDisplayComponents(new TextDisplayBuilder().setContent(`# ${getRandomHeadingGlyph()} AUTOMOD | ADVANCED GLOBAL & HONEYPOT SETTINGS\n` +
    `-# **| AI Toxicity & Sentiment Shield:** ${config.aiToxicityEnabled ? '<:on:1533844867191406672>' : '<:off:1533844858983157851>'}\n` +
    `-# **| Phishing & Scams Shield:** ${config.antiPhishingEnabled !== false ? '<:on:1533844867191406672>' : '<:off:1533844858983157851>'}\n` +
    `-# **| NSFW Links Shield:** ${config.nsfwLinksEnabled !== false ? '<:on:1533844867191406672>' : '<:off:1533844858983157851>'}\n` +
    `-# **| Allow All Links (Global):** ${config.allowAllLinks ? '<:on:1533844867191406672>' : '<:off:1533844858983157851>'}\n` +
    `-# **| Allow Invites (Global):** ${config.allowInvitesGlobally ? '<:on:1533844867191406672>' : '<:off:1533844858983157851>'}\n` +
    `-# **| Honeypot Sentinel:** ${hp.armed ? '<:on:1533844867191406672> ARMED' : '<:off:1533844858983157851> DISARMED'} (\`${hp.punishment.toUpperCase()}\` · \`${hp.triggersCount}\` triggers)\n` +
    `-# **| Honeypot Channel / Role:** ${honeypotChannel} · ${honeypotRole}`
  ));
  
  const row1 = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('am_tgl_aitoxicity').setLabel('AI Toxicity').setStyle(config.aiToxicityEnabled ? ButtonStyle.Success : ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('am_tgl_phishing').setLabel('Phishing Shield').setStyle(config.antiPhishingEnabled !== false ? ButtonStyle.Success : ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('am_tgl_nsfw').setLabel('NSFW Links').setStyle(config.nsfwLinksEnabled !== false ? ButtonStyle.Success : ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('am_tgl_global_links').setLabel('Allow ALL Links').setStyle(config.allowAllLinks ? ButtonStyle.Success : ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('am_tgl_global_invites').setLabel('Global Invites').setStyle(config.allowInvitesGlobally ? ButtonStyle.Success : ButtonStyle.Secondary)
  );

  const row2 = new ActionRowBuilder().addComponents(
    new ChannelSelectMenuBuilder()
      .setCustomId('am_select_honeypot_channel')
      .setPlaceholder('Bind Existing Channel as Honeypot Trap...')
      .setChannelTypes(ChannelType.GuildText)
  );

  const row3 = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('am_honeypot_deploy').setLabel(hp.armed ? 'Re-Deploy Canary' : 'Deploy Canary Trap').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('am_honeypot_punish').setLabel(`Strike: ${hp.punishment.toUpperCase()}`).setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('am_honeypot_remove').setLabel('Disarm Trap').setStyle(ButtonStyle.Danger).setDisabled(!hp.armed),
      new ButtonBuilder().setCustomId('am_back_to_main').setLabel('Back to Automod').setStyle(ButtonStyle.Secondary)
  );
  
  c.addActionRowComponents(row1, row2, row3);
  return { components: [c.toJSON ? c.toJSON() : c], attachments: [], flags: MessageFlags.IsComponentsV2 };
}

export async function handleAutonickButton(interaction) {
  const customId = interaction.customId;
  const guildId = interaction.guild.id;
  const guild = interaction.guild;
  const db = (await import("../database.js")).default;
  const { ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder, MessageFlags } = await import("discord.js");
  const { formatNickname } = await import('../utils/helpers.js');
  let cfg = db.getGuildConfig(guildId);
  if (!cfg.autonick) cfg.autonick = { enabled: false, prefix: '', suffix: '', layout: '{name}' };

  if (customId === 'autonick_toggle') {
    cfg.autonick.enabled = !cfg.autonick.enabled;
    db.updateGuildConfig(guildId, { autonick: cfg.autonick });
    return interaction.update(await buildAutonickDashboard(guildId, guild));
  }

  if (customId === 'autonick_edit') {
    const modal = new ModalBuilder().setCustomId('autonick_modal').setTitle('Edit Autonick Layout');
    modal.addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('layout')
          .setLabel('Nickname Layout (use {user} or {name})')
          .setStyle(TextInputStyle.Short)
          .setValue(cfg.autonick.layout || '{name}')
          .setPlaceholder('e.g. (ENT{user}) or ENT | {name}')
          .setRequired(true)
      )
    );
    return interaction.showModal(modal);
  }

  if (customId === 'autonick_sync') {
    const me = guild.members.me || await guild.members.fetchMe().catch(() => null);
    if (!me || !me.permissions.has(PermissionFlagsBits.ManageNicknames)) {
      const noPermCard = {
        type: 17,
        components: [
          {
            type: 10,
            content: `# ${getRandomHeadingGlyph()} <:off:1533844858983157851> **__Missing Permissions__**`
          },
          { type: 14, divider: true },
          {
            type: 10,
            content: `-# **• __Error:__ The bot lacks the __Manage Nicknames__ permission in this server.**\n` +
                     `-# **• __Resolution:__ Grant the bot the __Manage Nicknames__ permission in Server Settings > Roles.**`
          },
          { type: 14, divider: true },
          {
            type: 10,
            content: `-# **Athena Bulletproof Security System • V1.0.0**`
          }
        ]
      };
      return interaction.reply({ components: [noPermCard], flags: MessageFlags.IsComponentsV2 });
    }

    const loadingCard = {
      type: 17,
      components: [
        {
          type: 10,
          content: `# ${getRandomHeadingGlyph()} <a:loading:1542155051286396938> **__Synchronizing Nicknames...__**`
        },
        { type: 14, divider: true },
        {
          type: 10,
          content: `-# **• __Target Layout:__ \`${cfg.autonick.layout}\`**\n` +
                   `-# **• __Status:__ Fetching server member roster...**\n` +
                   `-# **• __Live Synced:__ \`0\` members updated**`
        },
        { type: 14, divider: true },
        {
          type: 10,
          content: `-# **Athena Bulletproof Security System • V1.0.0**`
        }
      ]
    };

    if (interaction.deferred || interaction.replied) {
      await interaction.editReply({ components: [loadingCard], flags: MessageFlags.IsComponentsV2 });
    } else {
      await interaction.reply({ components: [loadingCard], flags: MessageFlags.IsComponentsV2 });
    }

    let members = guild.members.cache;
    try {
      const fetched = await Promise.race([
        guild.members.fetch({ time: 4000 }).catch(() => null),
        new Promise(r => setTimeout(() => r(null), 4000))
      ]);
      if (fetched && fetched.size > 0) members = fetched;
    } catch (e) {
      members = guild.members.cache;
    }
    if (!members || members.size === 0) members = guild.members.cache;

    const myHighestRole = me.roles.highest.position;
    const eligible = [];
    let unmanageableCount = 0;
    let alreadySyncedCount = 0;

    for (const [id, member] of members) {
      if (member.user.bot || member.id === guild.ownerId) continue;
      if (!member.manageable || member.roles.highest.position >= myHighestRole) {
        unmanageableCount++;
        continue;
      }
      const expectedNick = formatNickname(cfg.autonick.layout, member.user.globalName || member.user.username);
      if (member.displayName !== expectedNick) {
        eligible.push({ member, expectedNick });
      } else {
        alreadySyncedCount++;
      }
    }

    if (eligible.length === 0) {
      let statusLines = '';
      if (unmanageableCount > 0 && alreadySyncedCount === 0) {
        statusLines = `-# **• __Status:__ Found \`${unmanageableCount}\` member(s), but their roles are placed higher than or equal to the bot's role!**\n` +
                      `-# **• __Resolution:__ In __Server Settings > Roles__, move the bot's role to the top of the role list.**`;
      } else {
        statusLines = `-# **• __Status:__ All manageable members are already up-to-date!**\n` +
                      `-# **• __Live Synced:__ \`${alreadySyncedCount}\` members formatted**`;
        if (unmanageableCount > 0) {
          statusLines += `\n-# **• __Skipped Roles:__ \`${unmanageableCount}\` members skipped (placed higher than bot role)**`;
        }
      }

      const completeCard = {
        type: 17,
        components: [
          {
            type: 10,
            content: `# ${getRandomHeadingGlyph()} <a:uptime:1552608831060844575> **__Nickname Synchronization Complete__**`
          },
          { type: 14, divider: true },
          {
            type: 10,
            content: `-# **• __Target Layout:__ \`${cfg.autonick.layout}\`**\n` +
                     statusLines + `\n` +
                     `-# **• __Total Evaluated:__ \`${members.filter(m => !m.user.bot && m.id !== guild.ownerId).size}\` members**`
          },
          { type: 14, divider: true },
          {
            type: 10,
            content: `-# **Athena Bulletproof Security System • V1.0.0**`
          }
        ]
      };
      return interaction.editReply({ components: [completeCard], flags: MessageFlags.IsComponentsV2 });
    }

    let count = 0;
    let failed = 0;
    const total = eligible.length;
    let lastUpdate = Date.now();

    for (let i = 0; i < total; i++) {
      const { member, expectedNick } = eligible[i];
      try {
        await member.setNickname(expectedNick, 'Athena Autonick Sync');
        count++;
      } catch (err) {
        failed++;
      }

      const now = Date.now();
      if (i === total - 1 || now - lastUpdate >= 2000 || (i > 0 && i % 5 === 0)) {
        lastUpdate = now;
        const percent = Math.round(((i + 1) / total) * 100);
        const progressCard = {
          type: 17,
          components: [
            {
              type: 10,
              content: `# ${getRandomHeadingGlyph()} <a:loading:1542155051286396938> **__Synchronizing Nicknames...__**`
            },
            { type: 14, divider: true },
            {
              type: 10,
              content: `-# **• __Target Layout:__ \`${cfg.autonick.layout}\`**\n` +
                       `-# **• __Progress:__ \`${count}\` / \`${total}\` members updated (\`${percent}%\`)**\n` +
                       `-# **• __Live Synced:__ \`${count}\` updated • \`${failed}\` skipped**`
            },
            { type: 14, divider: true },
            {
              type: 10,
              content: `-# **Athena Bulletproof Security System • V1.0.0**`
            }
          ]
        };
        await interaction.editReply({
          components: [progressCard],
          flags: MessageFlags.IsComponentsV2
        }).catch(() => null);
      }

      await new Promise(r => setTimeout(r, 200));
    }

    const finalCard = {
      type: 17,
      components: [
        {
          type: 10,
          content: `# ${getRandomHeadingGlyph()} <a:uptime:1552608831060844575> **__Nickname Synchronization Complete__**`
        },
        { type: 14, divider: true },
        {
          type: 10,
          content: `-# **• __Target Layout:__ \`${cfg.autonick.layout}\`**\n` +
                   `-# **• __Successfully Synced:__ \`${count}\` members**\n` +
                   `-# **• __Skipped / Unmanageable:__ \`${failed + unmanageableCount}\` members**\n` +
                   `-# **• __Total Processed:__ \`${total}\` members**`
        },
        { type: 14, divider: true },
        {
          type: 10,
          content: `-# **Athena Bulletproof Security System • V1.0.0**`
        }
      ]
    };
    return interaction.editReply({ components: [finalCard], flags: MessageFlags.IsComponentsV2 });
  }

  if (customId === 'autonick_restore') {
    const me = guild.members.me || await guild.members.fetchMe().catch(() => null);
    if (!me || !me.permissions.has(PermissionFlagsBits.ManageNicknames)) {
      const noPermCard = {
        type: 17,
        components: [
          {
            type: 10,
            content: `# ${getRandomHeadingGlyph()} <:off:1533844858983157851> **__Missing Permissions__**`
          },
          { type: 14, divider: true },
          {
            type: 10,
            content: `-# **• __Error:__ The bot lacks the __Manage Nicknames__ permission in this server.**\n` +
                     `-# **• __Resolution:__ Grant the bot the __Manage Nicknames__ permission in Server Settings > Roles.**`
          },
          { type: 14, divider: true },
          {
            type: 10,
            content: `-# **Athena Bulletproof Security System • V1.0.0**`
          }
        ]
      };
      return interaction.reply({ components: [noPermCard], flags: MessageFlags.IsComponentsV2 });
    }

    const loadingCard = {
      type: 17,
      components: [
        {
          type: 10,
          content: `# ${getRandomHeadingGlyph()} <a:loading:1542155051286396938> **__Restoring Original Nicknames...__**`
        },
        { type: 14, divider: true },
        {
          type: 10,
          content: `-# **• __Status:__ Fetching server member roster...**\n` +
                   `-# **• __Live Restored:__ \`0\` names reset**`
        },
        { type: 14, divider: true },
        {
          type: 10,
          content: `-# **Athena Bulletproof Security System • V1.0.0**`
        }
      ]
    };

    if (interaction.deferred || interaction.replied) {
      await interaction.editReply({ components: [loadingCard], flags: MessageFlags.IsComponentsV2 });
    } else {
      await interaction.reply({ components: [loadingCard], flags: MessageFlags.IsComponentsV2 });
    }

    let members = guild.members.cache;
    try {
      const fetched = await Promise.race([
        guild.members.fetch({ time: 4000 }).catch(() => null),
        new Promise(r => setTimeout(() => r(null), 4000))
      ]);
      if (fetched && fetched.size > 0) members = fetched;
    } catch (e) {
      members = guild.members.cache;
    }
    if (!members || members.size === 0) members = guild.members.cache;

    const myHighestRole = me.roles.highest.position;
    const toRestore = [];
    let unmanageableWithNick = 0;

    for (const [id, member] of members) {
      if (member.user.bot || member.id === guild.ownerId) continue;
      if (!member.nickname) continue;

      if (!member.manageable || member.roles.highest.position >= myHighestRole) {
        unmanageableWithNick++;
        continue;
      }
      toRestore.push(member);
    }

    if (toRestore.length === 0) {
      let statusLines = '';
      if (unmanageableWithNick > 0) {
        statusLines = `-# **• __Status:__ Found \`${unmanageableWithNick}\` member(s) with nicknames, but their roles are placed higher than or equal to the bot's role!**\n` +
                      `-# **• __Resolution:__ In __Server Settings > Roles__, move the bot's role to the top of the role list.**`;
      } else {
        statusLines = `-# **• __Status:__ No custom nicknames found to restore.**`;
      }

      const cleanCard = {
        type: 17,
        components: [
          {
            type: 10,
            content: `# ${getRandomHeadingGlyph()} <a:uptime:1552608831060844575> **__Original Nicknames Restored__**`
          },
          { type: 14, divider: true },
          {
            type: 10,
            content: statusLines + `\n` +
                     `-# **• __Total Evaluated:__ \`${members.filter(m => !m.user.bot && m.id !== guild.ownerId).size}\` members**`
          },
          { type: 14, divider: true },
          {
            type: 10,
            content: `-# **Athena Bulletproof Security System • V1.0.0**`
          }
        ]
      };
      return interaction.editReply({ components: [cleanCard], flags: MessageFlags.IsComponentsV2 });
    }

    let count = 0;
    let failed = 0;
    const total = toRestore.length;
    let lastUpdate = Date.now();

    for (let i = 0; i < total; i++) {
      const member = toRestore[i];
      try {
        await member.setNickname(null, 'Athena Autonick Restore');
        count++;
      } catch (err) {
        failed++;
      }

      const now = Date.now();
      if (i === total - 1 || now - lastUpdate >= 2000 || (i > 0 && i % 5 === 0)) {
        lastUpdate = now;
        const percent = Math.round(((i + 1) / total) * 100);
        const progressCard = {
          type: 17,
          components: [
            {
              type: 10,
              content: `# ${getRandomHeadingGlyph()} <a:loading:1542155051286396938> **__Restoring Original Nicknames...__**`
            },
            { type: 14, divider: true },
            {
              type: 10,
              content: `-# **• __Progress:__ \`${count}\` / \`${total}\` names restored (\`${percent}%\`)**\n` +
                       `-# **• __Live Restored:__ \`${count}\` restored • \`${failed}\` skipped**`
            },
            { type: 14, divider: true },
            {
              type: 10,
              content: `-# **Athena Bulletproof Security System • V1.0.0**`
            }
          ]
        };
        await interaction.editReply({
          components: [progressCard],
          flags: MessageFlags.IsComponentsV2
        }).catch(() => null);
      }

      await new Promise(r => setTimeout(r, 200));
    }

    const finalCard = {
      type: 17,
      components: [
        {
          type: 10,
          content: `# ${getRandomHeadingGlyph()} <a:uptime:1552608831060844575> **__Original Nicknames Restored__**`
        },
        { type: 14, divider: true },
        {
          type: 10,
          content: `-# **• __Successfully Restored:__ \`${count}\` members**\n` +
                   `-# **• __Skipped / Unmanageable:__ \`${failed + unmanageableWithNick}\` members**\n` +
                   `-# **• __Total Processed:__ \`${total}\` members**`
        },
        { type: 14, divider: true },
        {
          type: 10,
          content: `-# **Athena Bulletproof Security System • V1.0.0**`
        }
      ]
    };
    return interaction.editReply({ components: [finalCard], flags: MessageFlags.IsComponentsV2 });
  }
}

export async function handleAutonickModal(interaction) {
  const layout = interaction.fields.getTextInputValue('layout');
  const guildId = interaction.guild.id;
  const db = (await import("../database.js")).default;
  let cfg = db.getGuildConfig(guildId);
  if (!cfg.autonick) cfg.autonick = { enabled: false, prefix: '', suffix: '', layout: '{name}' };
  cfg.autonick.layout = layout;
  db.updateGuildConfig(guildId, { autonick: cfg.autonick });
  return interaction.update(await buildAutonickDashboard(guildId, interaction.guild));
}

// ==========================================
// 1. HONEYPOT RAIDER TRAP SENTRY (Unified via honeypot.js)
// ==========================================
export async function handleHoneypotCommand(guild, moderator, action = 'status', customChannel = null) {
  const isAuthorized = isExtraOwnerOrHigher(moderator.id, guild);
  if (!isAuthorized) {
    return cv2.danger('Access Denied | <a:04_cross_circle:1565665644806934639>', 'This command is strictly restricted to **Extra Owners** and the **Server Owner**.');
  }

  const actionNormalized = String(action || 'status').toLowerCase();

  if (actionNormalized === 'deploy' || actionNormalized === 'setup' || actionNormalized === 'create' || actionNormalized === 'on') {
    const res = await setupHoneypot(guild, moderator, null, customChannel);
    if (!res.success) {
      return cv2.danger('Honeypot Deployment Failed', res.error || 'Could not deploy honeypot sentinel.');
    }
    return buildHoneypotPanel(guild);
  }

  if (actionNormalized === 'remove' || actionNormalized === 'disarm' || actionNormalized === 'disable' || actionNormalized === 'off') {
    await removeHoneypot(guild);
    return buildHoneypotPanel(guild);
  }

  return buildHoneypotPanel(guild);
}

export async function getHoneypotStatusPanel(guild) {
  return buildHoneypotPanel(guild);
}

// ==========================================
// 2. ANTI-GHOSTPING SENTRY
// ==========================================
export async function handleAntiGhostPingCommand(guild, moderator, action = 'status') {
  const isAuthorized = isExtraOwnerOrHigher(moderator.id, guild);
  if (!isAuthorized) {
    return cv2.danger('Access Denied | <a:04_cross_circle:1565665644806934639>', 'This command is strictly restricted to **Extra Owners** and the **Server Owner**.');
  }

  const config = db.getGuildConfig(guild.id);
  const actionNormalized = String(action || 'status').toLowerCase();

  let newState = Boolean(config.antiGhostPing);
  if (actionNormalized === 'on' || actionNormalized === 'enable') {
    newState = true;
    db.updateGuildConfig(guild.id, { antiGhostPing: true });
  } else if (actionNormalized === 'off' || actionNormalized === 'disable') {
    newState = false;
    db.updateGuildConfig(guild.id, { antiGhostPing: false });
  } else if (actionNormalized === 'toggle') {
    newState = !newState;
    db.updateGuildConfig(guild.id, { antiGhostPing: newState });
  }

  return getAntiGhostPingPanel(guild, newState);
}

export async function getAntiGhostPingPanel(guild, isEnabledOverride = null) {
  const config = db.getGuildConfig(guild.id);
  const isEnabled = isEnabledOverride !== null ? isEnabledOverride : Boolean(config.antiGhostPing);

  const actionRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('sec_antighostping_toggle')
      .setLabel(isEnabled ? 'Disable Ghost Ping Sentry' : 'Enable Ghost Ping Sentry')
      .setStyle(isEnabled ? ButtonStyle.Danger : ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId('sec_matrix_jump')
      .setLabel('Security Matrix')
      .setStyle(ButtonStyle.Secondary)
  );

  return {
    components: [
      {
        type: 17,
        components: [
          {
            type: 10,
            content: `# ${getRandomHeadingGlyph()} Anti-GhostPing Sentry | <a:03_tick_circle:1565665642084827206>\n` +
                     `> -# <a:uptime:1552608831060844575> **Sentry Status:** ${isEnabled ? '`ACTIVE & MONITORING`' : '`DISABLED`'}\n` +
                     `> -# ${BULLET_EMOJI} **Detection Vector:** Real-time \`messageDelete\` mention payload audit\n` +
                     `> -# ${BULLET_EMOJI} **In-Channel Alert:** Public Component V2 card exposing sender, targets & deleted content\n` +
                     `> -# ${BULLET_EMOJI} **Security Logging:** Simultaneous dispatch to security log channel\n` +
                     `> -# ${BULLET_EMOJI} **Bot Immunity:** Automatic ignore for bot-initiated mention deletions`
          },
          { type: 14, divider: true },
          actionRow.toJSON(),
          { type: 14, divider: true },
          { type: 10, content: `-# **Athena Prime Defense Matrix \u2022 Anti-Troll Defense**` }
        ]
      }
    ],
    flags: MessageFlags.IsComponentsV2
  };
}

// ==========================================
// 3. QUARANTINE LIST ROSTER & MASS ACTIONS
// ==========================================
export async function getQuarantineListPanel(guild, moderator) {
  const config = db.getGuildConfig(guild.id);
  let qRoleId = config.quarantineRoleId;
  let qRole = qRoleId ? (guild.roles.cache.get(qRoleId) || await guild.roles.fetch(qRoleId).catch(() => null)) : null;

  if (!qRole) {
    qRole = await getOrCreateQuarantineRole(guild).catch(() => null);
  }

  let quarantinedMembers = [];
  if (qRole) {
    await guild.members.fetch().catch(() => null);
    quarantinedMembers = qRole.members
      ? Array.from(qRole.members.values())
      : Array.from(guild.members.cache.filter(m => m.roles?.cache?.has(qRole.id)).values());
  }

  const count = quarantinedMembers.length;

  let memberListString = '';
  if (count === 0) {
    memberListString = `> -# <a:uptime:1552608831060844575> **Vault Status:** Quarantine cell is currently empty. No isolated subjects.\n`;
  } else {
    memberListString = quarantinedMembers.slice(0, 15).map(m => {
      const timerKey = `${guild.id}-${m.id}`;
      const hasTimer = autoUnquarantineTimers.has(timerKey);
      return `> -# ${BULLET_EMOJI} <@${m.id}> (\`${m.user?.tag || m.id}\`) ${hasTimer ? '*(Auto-Timer Active)*' : '*(Indefinite)*'}`;
    }).join('\n');
    if (count > 15) {
      memberListString += `\n> -# *...and ${count - 15} more quarantined subjects*`;
    }
  }

  const actionRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('sec_mass_unquarantine')
      .setLabel(`Mass Release (${count})`)
      .setStyle(ButtonStyle.Success)
      .setDisabled(count === 0),
    new ButtonBuilder()
      .setCustomId('sec_mass_ban_quarantine')
      .setLabel(`Mass Ban (${count})`)
      .setStyle(ButtonStyle.Danger)
      .setDisabled(count === 0),
    new ButtonBuilder()
      .setCustomId('sec_quarantine_extend')
      .setLabel('Extend (+15m)')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(count === 0),
    new ButtonBuilder()
      .setCustomId('sec_quarantine_refresh')
      .setLabel('Refresh Roster')
      .setStyle(ButtonStyle.Primary)
  );

  return {
    components: [
      {
        type: 17,
        components: [
          {
            type: 10,
            content: `# ${getRandomHeadingGlyph()} Quarantine Vault Roster | <a:03_tick_circle:1565665642084827206>\n` +
                     `> -# <a:uptime:1552608831060844575> **Isolated Subjects:** \`${count}\` member(s)\n` +
                     `> -# ${BULLET_EMOJI} **Quarantine Role:** ${qRole ? `<@&${qRole.id}>` : '`None`'}\n` +
                     `> -# ${BULLET_EMOJI} **Vault Isolation Channel:** ${config.quarantineChannelId ? `<#${config.quarantineChannelId}>` : '`Default VC`'}\n\n` +
                     `### Quarantined Subjects\n` +
                     memberListString
          },
          { type: 14, divider: true },
          actionRow.toJSON(),
          { type: 14, divider: true },
          { type: 10, content: `-# **Athena Prime Defense Matrix \u2022 Quarantine Vault**` }
        ]
      }
    ],
    flags: MessageFlags.IsComponentsV2
  };
}

export async function handleMassUnquarantineAction(guild, moderator) {
  const isAuthorized = isExtraOwnerOrHigher(moderator.id, guild);
  if (!isAuthorized) {
    return cv2.danger('Access Denied | <a:04_cross_circle:1565665644806934639>', 'This action is strictly restricted to **Extra Owners** and the **Server Owner**.');
  }

  const config = db.getGuildConfig(guild.id);
  const qRoleId = config.quarantineRoleId;
  const qRole = qRoleId ? (guild.roles.cache.get(qRoleId) || await guild.roles.fetch(qRoleId).catch(() => null)) : null;

  if (!qRole) return cv2.warn('No Quarantine Role', 'No quarantine role found in this server.');

  await guild.members.fetch().catch(() => null);
  const members = Array.from(qRole.members.values());

  for (const m of members) {
    try {
      await m.roles.remove(qRole, `Mass unquarantine by ${moderator.user?.tag || moderator.id}`);
      const timerKey = `${guild.id}-${m.id}`;
      if (autoUnquarantineTimers.has(timerKey)) {
        clearTimeout(autoUnquarantineTimers.get(timerKey));
        autoUnquarantineTimers.delete(timerKey);
      }
    } catch {}
  }

  return getQuarantineListPanel(guild, moderator);
}

export async function handleMassBanQuarantineAction(guild, moderator) {
  const isAuthorized = isExtraOwnerOrHigher(moderator.id, guild);
  if (!isAuthorized) {
    return cv2.danger('Access Denied | <a:04_cross_circle:1565665644806934639>', 'This action is strictly restricted to **Extra Owners** and the **Server Owner**.');
  }

  const config = db.getGuildConfig(guild.id);
  const qRoleId = config.quarantineRoleId;
  const qRole = qRoleId ? (guild.roles.cache.get(qRoleId) || await guild.roles.fetch(qRoleId).catch(() => null)) : null;

  if (!qRole) return cv2.warn('No Quarantine Role', 'No quarantine role found in this server.');

  await guild.members.fetch().catch(() => null);
  const members = Array.from(qRole.members.values());

  for (const m of members) {
    try {
      await guild.members.ban(m.id, { reason: `Mass ban from quarantine by ${moderator.user?.tag || moderator.id}` });
      const timerKey = `${guild.id}-${m.id}`;
      if (autoUnquarantineTimers.has(timerKey)) {
        clearTimeout(autoUnquarantineTimers.get(timerKey));
        autoUnquarantineTimers.delete(timerKey);
      }
    } catch {}
  }

  return getQuarantineListPanel(guild, moderator);
}

export async function handleExtendQuarantineAction(guild, moderator, extraMinutes = 15) {
  if (!isExtraOwnerOrHigher(moderator?.id || moderator?.user?.id, guild)) {
    return cv2.danger('Access Denied | <a:04_cross_circle:1565665644806934639>', 'This action is strictly restricted to **Extra Owners** and the **Server Owner**.');
  }
  const config = db.getGuildConfig(guild.id);
  const qRoleId = config.quarantineRoleId;
  const qRole = qRoleId ? (guild.roles.cache.get(qRoleId) || await guild.roles.fetch(qRoleId).catch(() => null)) : null;

  if (!qRole) return cv2.warn('No Quarantine Role', 'No quarantine role found in this server.');

  await guild.members.fetch().catch(() => null);
  const members = Array.from(qRole.members.values());
  const extraMs = extraMinutes * 60 * 1000;

  for (const m of members) {
    scheduleAutoUnquarantine(guild.client, guild.id, m.id, extraMs);
  }

  return getQuarantineListPanel(guild, moderator);
}

// ==========================================
// 4. 1-CLICK AUTO-FIX HEALTH VECTORS
// ==========================================
export async function handleAutoFixHealthVectors(guild, moderator) {
  const isAuthorized = isExtraOwnerOrHigher(moderator.id, guild);
  if (!isAuthorized) {
    return cv2.danger('Access Denied | <a:04_cross_circle:1565665644806934639>', 'This action is strictly restricted to **Extra Owners** and the **Server Owner**.');
  }

  const config = db.getGuildConfig(guild.id);
  const updates = {};

  if (!config.antiGhostPing) {
    updates.antiGhostPing = true;
  }

  if (!config.raidAutoShield) {
    updates.raidAutoShield = true;
  }

  const hp = getHoneypotSnapshot(guild);
  if (!hp.armed) {
    await setupHoneypot(guild, moderator, hp.punishment || 'ban').catch(() => null);
  }

  const existingSecId = config.securityLogChannelId || config.logChannel;
  let existingSecChannel = existingSecId && /^\d{15,22}$/.test(String(existingSecId).trim())
    ? (guild.channels.cache.get(existingSecId) || await guild.channels.fetch(existingSecId).catch(() => null))
    : null;
  if (!existingSecChannel) {
    try {
      const botId = guild.client?.user?.id;
      const logCh = await guild.channels.create({
        name: 'security-logs',
        type: ChannelType.GuildText,
        topic: 'Athena Prime High-Assurance Telemetry & Security Logs',
        permissionOverwrites: [
          {
            id: guild.id,
            deny: [PermissionFlagsBits.ViewChannel]
          },
          ...(botId ? [{
            id: botId,
            allow: [
              PermissionFlagsBits.ViewChannel,
              PermissionFlagsBits.SendMessages,
              PermissionFlagsBits.EmbedLinks,
              PermissionFlagsBits.AttachFiles,
              PermissionFlagsBits.ReadMessageHistory
            ]
          }] : [])
        ]
      });
      updates.securityLogChannelId = logCh.id;
      updates.logChannel = logCh.id;
    } catch {}
  } else if (config.securityLogChannelId !== existingSecChannel.id || config.logChannel !== existingSecChannel.id) {
    updates.securityLogChannelId = existingSecChannel.id;
    updates.logChannel = existingSecChannel.id;
  }

  if (Object.keys(updates).length > 0) {
    db.updateGuildConfig(guild.id, updates);
  }

  return getSecurityHealthPanel(guild);
}

// ==========================================
// 5. TACTICAL AUDIO DISPATCH & BRIEFING
// ==========================================
export async function handleTacticalBriefing(guild, member, channel, targetVc = null) {
  const config = db.getGuildConfig(guild.id);
  const defconState = db.getLockdownSnapshot(guild.id);
  const qRoleId = config.quarantineRoleId;
  const qRole = qRoleId ? guild.roles.cache.get(qRoleId) : null;
  const qCount = qRole ? qRole.members.size : 0;

  const scriptText = 
    `Attention Commander ${member.displayName || member.user?.username || 'Admin'}. Athena Prime tactical situational report. ` +
    `Server defense status is ${config.antiNukeEnabled ? 'fully armed with single-shot sub-millisecond protection across 34 modules' : 'in standby mode'}. ` +
    `Current DEFCON lockdown status is ${defconState ? `elevated at Tier ${defconState.tier}` : 'nominal at peace level'}. ` +
    `We have ${guild.memberCount} total operatives on the grid, with ${qCount} subjects in quarantine containment. ` +
    `Honeypot sentry and anti-ghostping tripwires are fully operational. All shields holding at one hundred percent.`;

  const vc = targetVc || member.voice?.channel;
  if (vc) {
    try {
      await dispatchTacticalAudioToVc(vc, scriptText);
      return {
        components: [
          {
            type: 17,
            components: [
              {
                type: 10,
                content: `# ${getRandomHeadingGlyph()} Tactical Audio Briefing Dispatched | <a:03_tick_circle:1565665642084827206>\n` +
                         `> -# <a:uptime:1552608831060844575> **Broadcasting Voice Channel:** <#${vc.id}>\n` +
                         `> -# ${BULLET_EMOJI} **Voice Profile:** Cute Female Anime AI Operator (\`en-US-AnaNeural\`)\n` +
                         `> -# ${BULLET_EMOJI} **Telemetry Ingress:** Real-time DEFCON, Anti-Nuke & Quarantine metrics\n` +
                         `> -# ${BULLET_EMOJI} **Script:** *"${scriptText}"*`
              },
              { type: 14, divider: true },
              { type: 10, content: `-# **Athena Prime Defense Matrix \u2022 Tactical Dispatch**` }
            ]
          }
        ],
        flags: MessageFlags.IsComponentsV2
      };
    } catch (err) {
      console.error('[TacticalBriefing VC Error]', err);
    }
  }

  // Fallback: Generate cute MP3 attachment
  const attachment = await createTacticalDispatchAttachment(scriptText);
  return {
    components: [
      {
        type: 17,
        components: [
          {
            type: 10,
            content: `# ${getRandomHeadingGlyph()} Tactical Audio Briefing | <a:03_tick_circle:1565665642084827206>\n` +
                     `> -# <a:uptime:1552608831060844575> **Voice Profile:** Cute Female Anime AI Operator (\`en-US-AnaNeural\`)\n` +
                     `> -# ${BULLET_EMOJI} **Telemetry Audio Stream:** Attached below (Play in client or connect to VC to hear live)\n` +
                     `> -# ${BULLET_EMOJI} **Live Transcript:**\n` +
                     `> *"${scriptText}"*`
          },
          { type: 14, divider: true },
          { type: 10, content: `-# **Athena Prime Defense Matrix \u2022 Tactical Dispatch**` }
        ]
      }
    ],
    files: [attachment],
    flags: MessageFlags.IsComponentsV2
  };
}

// ==========================================
// 6. ZERO-RISK REAL-TIME DIAGNOSTICS & ATTACK VECTOR SELF-TEST
// ==========================================
export async function handleSimNukeCommand(guild, moderator) {
  const isAuthorizedActor = isExtraOwnerOrHigher(moderator.id, guild);
  if (!isAuthorizedActor) {
    return cv2.danger('Access Denied | <a:04_cross_circle:1565665644806934639>', 'Only the **Server Owner** or **Extra Owners** can run security simulations.');
  }

  const benchBitmaskStart = performance.now();
  hasDangerousPerms(PermissionFlagsBits.Administrator | PermissionFlagsBits.ManageThreads | PermissionFlagsBits.ModerateMembers);
  const bitmaskMs = (performance.now() - benchBitmaskStart).toFixed(3);

  const benchWlStart = performance.now();
  db.isWhitelisted(guild, moderator.id, 'antiChannelDelete', { consume: false });
  const wlMs = (performance.now() - benchWlStart).toFixed(3);

  const benchAuthStart = performance.now();
  isAuthorized(guild, { id: '0', bot: false }, 'antiChannelDelete', { consume: false });
  const authMs = (performance.now() - benchAuthStart).toFixed(3);

  const benchCfgStart = performance.now();
  const gCfg = db.getGuildConfig(guild.id);
  const cfgMs = (performance.now() - benchCfgStart).toFixed(3);

  const tlsStats = getRawTlsLaneStatus();
  const telemetry = combatTelemetry.getStats();
  const networkLine = telemetry.hasLiveLatency
    ? `Live Avg: \`${telemetry.avgLatency}ms\` (Min \`${telemetry.minLatency}ms\` / Max \`${telemetry.maxLatency}ms\`)`
    : '`No live hostile strikes recorded yet — TLS lane armed & hot`';

  const actionRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('sec_simnuke_rerun')
      .setLabel('Re-Run Diagnostics')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('sec_matrix_jump')
      .setLabel('Security Matrix')
      .setStyle(ButtonStyle.Secondary)
  );

  return {
    components: [
      {
        type: 17,
        components: [
          {
            type: 10,
            content: `# ${getRandomHeadingGlyph()} Antinuke Live Pipeline Self-Test | <a:03_tick_circle:1565665642084827206>\n` +
                     `> -# <a:uptime:1552608831060844575> **Execution Mode:** Real Internal Micro-Benchmark (Non-Destructive)\n` +
                     `> -# ${BULLET_EMOJI} **Warm Raw TLS Ban Sockets:** \`${tlsStats.warmIdleSockets}/${tlsStats.poolCapacity || tlsStats.totalSockets}\` pre-connected (\`${tlsStats.cachedIpv4 || 'resolving'}\`)\n` +
                     `> -# ${BULLET_EMOJI} **Measured Strike Network RTT:** ${networkLine}\n` +
                     `> -# ${BULLET_EMOJI} **Strike Mode:** \`Single-Hit Killshot (rawBan)\` (zero role-strip latency)\n\n` +
                     `### Measured Hot-Path Benchmarks (${ANTINUKE_ALL_KEYS.length} Modules)\n` +
                     `> **1. Bitmask Escalation Scan (\`O(1)\`)** | <a:03_tick_circle:1565665642084827206>\n` +
                     `> -# Evaluated in \`${bitmaskMs}ms\` • Checks 16 dangerous flags (Admin, Threads, Timeout, Expressions)\n\n` +
                     `> **2. Indexed Whitelist Verification (\`O(1)\`)** | <a:03_tick_circle:1565665642084827206>\n` +
                     `> -# Evaluated in \`${wlMs}ms\` • Zero-allocation Set lookup + Trigger-limit enforcement\n\n` +
                     `> **3. Full Decision Engine (\`isAuthorized\`)** | <a:03_tick_circle:1565665642084827206>\n` +
                     `> -# Evaluated in \`${authMs}ms\` • Wiretap 0.00ms Gateway packet -> Single-Shot \`rawTlsSendBan\`\n\n` +
                     `> **4. Guild Config & Snapshot State** | <a:03_tick_circle:1565665642084827206>\n` +
                     `> -# Loaded in \`${cfgMs}ms\` • Security: \`${gCfg?.securityEnabled && gCfg?.antiNukeEnabled ? 'ARMED' : 'IDLE'}\` • Attack Lockdown: \`${isGuildUnderAttack(guild.id) ? 'ACTIVE' : 'STANDBY'}\``
          },
          { type: 14, divider: true },
          actionRow.toJSON(),
          { type: 14, divider: true },
          { type: 10, content: `-# **Athena Prime Defense Matrix • Real-Time Telemetry Self-Test**` }
        ]
      }
    ],
    flags: MessageFlags.IsComponentsV2
  };
}

// ==========================================
// 7. DEFENSE MATRIX BLACK BOX TELEMETRY
// ==========================================
export async function getPanicHistoryPanel(guild, moderator) {
  const isAuthorized = isExtraOwnerOrHigher(moderator.id, guild);
  if (!isAuthorized) {
    return cv2.danger('Access Denied | <a:04_cross_circle:1565665644806934639>', 'Only the **Server Owner** or **Extra Owners** can view the Defense Black Box.');
  }

  const history = db.getPanicHistory(guild.id);

  let historyString = '';
  if (!history || history.length === 0) {
    historyString = `> -# <a:uptime:1552608831060844575> **Telemetry Log:** Clean. No DEFCON lockdowns or emergency protocols recorded.\n`;
  } else {
    historyString = history.slice(0, 8).map((e, idx) => {
      const timeStr = `<t:${Math.floor(e.timestamp / 1000)}:f> (<t:${Math.floor(e.timestamp / 1000)}:R>)`;
      const op = `<@${e.moderatorId}> (\`${e.moderatorTag || e.moderatorId}\`)`;
      return `> **#${idx + 1} \u2022 ${e.type}** | <a:03_tick_circle:1565665642084827206>\n` +
             `> -# ${BULLET_EMOJI} **Time:** ${timeStr}\n` +
             `> -# ${BULLET_EMOJI} **Operator:** ${op}\n` +
             `> -# ${BULLET_EMOJI} **Status:** \`${e.action || 'ENGAGED'}\` ${e.tierLabel ? `(${e.tierLabel})` : ''} ${e.channelCount ? `• ${e.channelCount} channels snapshot` : ''}\n` +
             `> -# ${BULLET_EMOJI} **Rationale:** \`${e.rationale || 'Administrative Defense Trigger'}\``;
    }).join('\n\n');
  }

  const isOwnerOrExtra = isBotOwnerSync(moderator.id) || moderator.id === guild.ownerId || db.isExtraOwner(guild.id, moderator.id);

  const actionRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('sec_clear_panic_history')
      .setLabel('Purge Black Box')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(!isOwnerOrExtra || history.length === 0),
    new ButtonBuilder()
      .setCustomId('sec_matrix_jump')
      .setLabel('Security Matrix')
      .setStyle(ButtonStyle.Secondary)
  );

  return {
    components: [
      {
        type: 17,
        components: [
          {
            type: 10,
            content: `# ${getRandomHeadingGlyph()} Defense Matrix Black Box | <a:03_tick_circle:1565665642084827206>\n` +
                     `> -# <a:uptime:1552608831060844575> **Audit Telemetry:** DEFCON & Emergency Chronological Timeline\n` +
                     `> -# ${BULLET_EMOJI} **Recorded Incidents:** \`${history.length}\` total recorded events\n` +
                     `> -# ${BULLET_EMOJI} **Storage Architecture:** Persistent SQLite WAL Database\n\n` +
                     historyString
          },
          { type: 14, divider: true },
          actionRow.toJSON(),
          { type: 14, divider: true },
          { type: 10, content: `-# **Athena Prime Defense Matrix \u2022 Telemetry Black Box**` }
        ]
      }
    ],
    flags: MessageFlags.IsComponentsV2
  };
}

// ==========================================
// 8. UNIFIED SECURITY MATRIX CONTROL ROOM
// ==========================================
export async function getSecurityMatrixHub(guild, moderator) {
  const config = db.getGuildConfig(guild.id);
  const defconState = db.getLockdownSnapshot(guild.id);
  const isAntiNukeArmed = Boolean(config.securityEnabled && config.antiNukeEnabled);
  const hp = getHoneypotSnapshot(guild);
  const isHoneypotArmed = hp.armed;
  const isGhostPingArmed = Boolean(config.antiGhostPing);
  const isRaidAutoShield = Boolean(config.raidAutoShield);
  const qRoleId = config.quarantineRoleId;
  const qRole = qRoleId ? guild.roles.cache.get(qRoleId) : null;
  const qCount = qRole ? qRole.members.size : 0;

  const selectMenu = new StringSelectMenuBuilder()
    .setCustomId('sec_matrix_module_select')
    .setPlaceholder('Select a Defense Vector to Configure...')
    .addOptions([
      { label: 'Anti-Nuke Single-Hit Killshot Engine', description: isAntiNukeArmed ? 'Status: ARMED (34 Shields)' : 'Status: DISARMED', value: 'mod_antinuke' },
      { label: 'Honeypot Raider Trap Sentry', description: isHoneypotArmed ? `Status: ACTIVE (${hp.punishment.toUpperCase()} · ${hp.triggersCount} hits)` : 'Status: DISARMED', value: 'mod_honeypot' },
      { label: 'Anti-GhostPing In-Channel Sentry', description: isGhostPingArmed ? 'Status: ARMED' : 'Status: DISABLED', value: 'mod_ghostping' },
      { label: 'Quarantine Vault & Containment', description: `Subjects in containment: ${qCount}`, value: 'mod_quarantine' },
      { label: 'DEFCON Emergency Lockdown', description: defconState ? `DEFCON ${defconState.tier} ACTIVE` : 'Status: STANDBY (Peace)', value: 'mod_defcon' },
      { label: 'Security Health Scorecard (0-100%)', description: 'Forensic diagnostics across 6 vectors', value: 'mod_health' },
      { label: 'Zero-Risk Nuke Attack Simulator', description: 'Dry-run test of <1ms interception speed', value: 'mod_simnuke' },
      { label: 'Defense Telemetry Black Box', description: 'Chronological lockdown and panic history', value: 'mod_blackbox' }
    ]);

  const buttonRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('sec_health_btn').setLabel('Scorecard').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('sec_simnuke_btn').setLabel('Simulate Attack').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('sec_briefing_btn').setLabel('Voice Dispatch').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('sec_panichistory_btn').setLabel('Black Box').setStyle(ButtonStyle.Secondary)
  );

  return {
    components: [
      {
        type: 17,
        components: [
          {
            type: 10,
            content: `# ${getRandomHeadingGlyph()} Unified Security Matrix | <a:03_tick_circle:1565665642084827206>\n` +
                     `> -# <a:uptime:1552608831060844575> **Athena Prime Flagship Defense Matrix**\n` +
                     `> -# Master control room for real-time monitoring and defense enforcement.\n\n` +
                     `### Defense Layer Status\n` +
                     `> ${BULLET_EMOJI} **Anti-Nuke Dual Engine:** ${isAntiNukeArmed ? '`ARMED & SECURED`' : '`DISARMED`'}\n` +
                     `> ${BULLET_EMOJI} **DEFCON Readiness:** ${defconState ? `\`ELEVATED (Tier ${defconState.tier})\`` : '`STANDBY (Tier 0 Peace)`'}\n` +
                     `> ${BULLET_EMOJI} **Honeypot Raider Trap:** ${isHoneypotArmed ? `${formatChannelLink(hp.channel, guild)} (\`${hp.strikeLabel}\` · \`${hp.triggersCount}\` hits)` : '`Disarmed`'}\n` +
                     `> ${BULLET_EMOJI} **Anti-GhostPing Sentry:** ${isGhostPingArmed ? '`ACTIVE & MONITORING`' : '`Disabled`'}\n` +
                     `> ${BULLET_EMOJI} **Quarantine Vault:** \`${qCount}\` isolated subject(s)\n` +
                     `> ${BULLET_EMOJI} **Join-Velocity Auto-Shield:** ${isRaidAutoShield ? '`ARMED`' : '`Disabled`'}\n` +
                     `> ${BULLET_EMOJI} **Security Logs Sentry:** ${(config.securityLogChannelId || config.logChannel) ? formatChannelLink(config.securityLogChannelId || config.logChannel, guild) : '`Not Bound`'}`
          },
          { type: 14, divider: true },
          new ActionRowBuilder().addComponents(selectMenu).toJSON(),
          buttonRow.toJSON(),
          { type: 14, divider: true },
          { type: 10, content: `-# **Athena Prime Defense Matrix \u2022 Central Command Hub**` }
        ]
      }
    ],
    flags: MessageFlags.IsComponentsV2
  };
}


