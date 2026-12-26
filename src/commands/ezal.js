import { ChannelType, PermissionFlagsBits, ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from 'discord.js';
import db from '../database.js';
import { connectToHomeVc } from '../utils/voice.js';
import cv2 from '../cv2.js';
import { isBotOwnerSync, getOrCreateQuarantineRole, isAuthorized, formatUserLink } from '../utils/helpers.js';
import { createMockInteraction } from '../utils/mockInteraction.js';
import { handleEmergency } from './security.js';
import { buildStatusPanel } from './globalcontrols.js';
import { getRandomHeadingGlyph, BULLET_EMOJI, TICK_EMOJI, WRONG_EMOJI, WARN_EMOJI, UPTIME_EMOJI } from '../utils/emojis.js';
import {
  formatBytes,
  maskSecrets,
  getContainerTelemetry,
  formatContainerMemSummary,
  getDirectoryStorageBreakdown,
  getMemoryCacheAudit,
  runCacheTrim,
  runDiskCleanup,
  getConsoleLogs,
  getConsoleErrors,
  getRedactedEnvAudit,
  measureEventLoopLagMs
} from '../utils/pteroRuntime.js';
import {
  handleEzalShell,
  handleEzalGit,
  handleEzalReload,
  handleEzalSyncSlash,
  handleEzalMaintenance,
  handleEzalDisableCmd,
  handleEzalCooldowns,
  handleEzalPteroControl,
  handleEzalSql,
  handleEzalDbRuntime,
  handleEzalSessions,
  handleEzalAiRuntime,
  buildEzalGatewayPayload,
  buildEzalTopCmdsPayload,
  handleEzalPresence,
  handleEzalUserLookup,
  handleEzalGuildControl,
  handleEzalAuditPanel,
  handleEzalLogExport,
  handleEzalOwnerControl,
  handleEzalTtsControl
} from '../utils/ezalRuntimeOps.js';
import statsDB from '../statsDB.js';
import { performance } from 'perf_hooks';
import { exec } from 'child_process';
import fs from 'fs';
import path from 'path';
import util from 'util';

const execPromise = util.promisify(exec);

// Log helper - writes to restore-log.txt for easy VPS debugging
const RESTORE_LOG = path.resolve('restore-log.txt');
function rlog(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  console.log(line);
  fs.promises.appendFile(RESTORE_LOG, line + '\n').catch(() => {});
}

// ==========================================
// EZAL - Owner-Only Command Suite
// All commands are prefix-only. Not in slash. Not in public help.
// Usage: ezal <command> [args]  OR  just type the command after entering ezal mode
// ==========================================

/** Generate a random 8-char alphanumeric backup ID */
function generateBackupId() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let id = '';
  for (let i = 0; i < 8; i++) id += chars[Math.floor(Math.random() * chars.length)];
  return id;
}

/** Serialize a guild into a backup data object */
async function serializeGuild(guild) {
  // Fetch all members and channels to ensure cache is full
  await guild.members.fetch().catch(() => null);
  await guild.channels.fetch().catch(() => null);
  await guild.roles.fetch().catch(() => null);

  // Serialize roles (skip @everyone and managed/bot roles)
  const roles = guild.roles.cache
    .filter(r => r.id !== guild.id && !r.managed)
    .sort((a, b) => a.position - b.position)
    .map(r => ({
      id:            r.id,
      name:          r.name,
      color:         r.color,
      permissions:   r.permissions.bitfield.toString(),
      hoist:         r.hoist,
      mentionable:   r.mentionable,
      position:      r.position
    }));

  // Serialize categories first
  const categories = guild.channels.cache
    .filter(c => c.type === ChannelType.GuildCategory)
    .sort((a, b) => a.position - b.position)
    .map(c => ({
      name:     c.name,
      position: c.position,
      permissionOverwrites: c.permissionOverwrites.cache.map(ow => ({
        id:    ow.id,
        type:  ow.type,
        allow: ow.allow.bitfield.toString(),
        deny:  ow.deny.bitfield.toString()
      }))
    }));

  // Serialize all channels
  const channelTypes = [
    ChannelType.GuildText,
    ChannelType.GuildVoice,
    ChannelType.GuildAnnouncement,
    ChannelType.GuildStageVoice,
    ChannelType.GuildForum
  ];

  const channels = guild.channels.cache
    .filter(c => channelTypes.includes(c.type))
    .sort((a, b) => a.position - b.position)
    .map(c => ({
      name:       c.name,
      type:       c.type,
      position:   c.position,
      topic:      c.topic || null,
      nsfw:       c.nsfw || false,
      bitrate:    c.bitrate || null,
      userLimit:  c.userLimit || null,
      slowmode:   c.rateLimitPerUser || 0,
      parentName: c.parent?.name || null,
      permissionOverwrites: c.permissionOverwrites.cache.map(ow => ({
        id:    ow.id,
        type:  ow.type,
        allow: ow.allow.bitfield.toString(),
        deny:  ow.deny.bitfield.toString()
      }))
    }));

  return {
    guildId:      guild.id,
    guildName:    guild.name,
    guildIcon:    guild.iconURL() || null,
    memberCount:  guild.memberCount,
    roleCount:    guild.roles.cache.size,
    channelCount: guild.channels.cache.size,
    createdAt:    Date.now(),
    roles,
    categories,
    channels
  };
}

/** Restore a guild from backup data */
async function restoreGuild(guild, backupData, statusCallback, excludeChannelId) {
  let created = 0;
  let failed  = 0;
  let lastError = null;
  let consecutiveFailures = 0;

  // Wraps any promise with a timeout - prevents Discord rate limit hangs
  const withTimeout = (promise, ms = 15000, label = '') => {
    return Promise.race([
      promise,
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error(`Timed out after ${ms}ms (${label})`)), ms)
      )
    ]);
  };

  // Clear previous restore log
  fs.writeFileSync(RESTORE_LOG, `=== EZAL RESTORE STARTED ${new Date().toISOString()} ===\n`);
  rlog(`Target guild: ${guild.name} (${guild.id})`);
  rlog(`Backup from: ${backupData.guildName} - Roles: ${backupData.roles.length}, Cats: ${backupData.categories.length}, Channels: ${backupData.channels.length}`);

  await statusCallback('**Wiping** existing channels and roles...');

  // Fetch everything to ensure cache isn't empty
  const channels = await guild.channels.fetch().catch(() => new Map());
  const roles = await guild.roles.fetch().catch(() => new Map());

  // --- Wipe Existing Channels ---
  const channelDeletions = [];
  for (const channel of channels.values()) {
    if (!channel || channel.id === excludeChannelId) continue;
    channelDeletions.push(channel.delete('Athena Prime - Backup Restore Wipe').catch(() => null));
  }
  await Promise.allSettled(channelDeletions);

  // --- Wipe Existing Roles ---
  const { UNBYPASSABLE_ROLE_NAME, FIREWALL_ROLE_NAME } = await import('../utils/antiStrip.js');
  const botMember = await guild.members.fetch(guild.client.user.id).catch(() => null);
  const botRoles = botMember ? botMember.roles.cache : new Map();

  const roleDeletions = [];
  for (const role of roles.values()) {
    if (!role || role.id === guild.id || role.managed || !role.editable || botRoles.has(role.id) || role.name === UNBYPASSABLE_ROLE_NAME || role.name === FIREWALL_ROLE_NAME) continue;
    roleDeletions.push(role.delete('Athena Prime - Backup Restore Wipe').catch(() => null));
  }
  await Promise.allSettled(roleDeletions);

  await statusCallback('Restoring **roles**...');

  // --- Restore Roles ---
  const roleMap = new Map(); // oldName -> newId (fallback) or oldId -> newId
  let rolesCreated = 0;
  for (let i = 0; i < backupData.roles.length; i++) {
    const roleData = backupData.roles[i];
    try {
      const newRole = await withTimeout(
        guild.roles.create({ name: roleData.name,
          colors: { primaryColor: roleData.color },
          permissions: BigInt(roleData.permissions),
          hoist:       roleData.hoist,
          mentionable: roleData.mentionable,
          reason:      'Athena Prime - Backup Restore' }),
        12000,
        `role:${roleData.name}`
      );
      if (roleData.id) roleMap.set(roleData.id, newRole.id);
      roleMap.set(roleData.name, newRole.id); // Name fallback
      created++;
      rolesCreated++;
      consecutiveFailures = 0;
      rlog(`   Role OK: '${roleData.name}'`);
    } catch (err) { 
      failed++; 
      consecutiveFailures++;
      rlog(`   Role FAILED: '${roleData.name}' â†’ ${err.message} (code ${err.code}, status ${err.status})`);
      if (!lastError) lastError = `Role '${roleData.name}': ${err.message} (code ${err.code})`;
      // Only abort if we have MANY consecutive failures (don't break on just a few timeouts)
      if (consecutiveFailures >= 10) {
        rlog(`  <a:uptime:1552608831060844575> 10 consecutive failures - aborting role loop`);
        break;
      }
    }
    
    // Periodically update status
    if ((i + 1) % 5 === 0) {
      await statusCallback(`Restoring **roles**...  ${created} created |  ${failed} failed (${i + 1}/${backupData.roles.length})`);
    }
    rlog(`  Role ${i + 1}/${backupData.roles.length}: '${roleData.name}'`);
    await new Promise(r => setTimeout(r, 700)); // 700ms - tested safe, avoids rate limits
  }

  // Helper to map overwrites
  const mapOverwrites = (overwrites) => {
    if (!overwrites) return undefined;
    return overwrites.map(ow => {
      let targetId = ow.id;
      if (ow.type === 0) {
        if (ow.id === backupData.guildId) targetId = guild.id; // Map @everyone role
        else targetId = roleMap.get(ow.id) || ow.id;
      }
      return {
        id: targetId,
        type: ow.type,
        allow: BigInt(ow.allow),
        deny: BigInt(ow.deny)
      };
    }).filter(ow => guild.roles.cache.has(ow.id) || ow.id === guild.id || ow.type === 1);
  };

  await statusCallback(`Roles restored: \`${created}\` | Failed: \`${failed}\`\nRestoring **categories**...`);
  created = 0; failed = 0;

  // --- Restore Categories ---
  const categoryMap = new Map(); // name -> created channel
  for (let i = 0; i < backupData.categories.length; i++) {
    const catData = backupData.categories[i];
    try {
      const cat = await withTimeout(
        guild.channels.create({
          name:   catData.name,
          type:   ChannelType.GuildCategory,
          permissionOverwrites: mapOverwrites(catData.permissionOverwrites),
          reason: 'Athena Prime - Backup Restore'
        }),
        12000,
        `category:${catData.name}`
      );
      categoryMap.set(catData.name, cat);
      created++;
      consecutiveFailures = 0;
      rlog(`   Category OK: '${catData.name}'`);
    } catch (err) { 
      failed++;
      consecutiveFailures++;
      rlog(`   Category FAILED: '${catData.name}' â†’ ${err.message} (code ${err.code})`);
      if (!lastError) lastError = `Category '${catData.name}': ${err.message} (code ${err.code})`;
      if (consecutiveFailures >= 5) {
        rlog(`  <a:uptime:1552608831060844575> 5 consecutive failures - aborting category loop`);
        break;
      }
    }
    
    if ((i + 1) % 5 === 0) {
      await statusCallback(`Restoring **categories**... (${i + 1}/${backupData.categories.length})`);
    }
    rlog(`  Cat ${i + 1}/${backupData.categories.length}: '${catData.name}'`);
    await new Promise(r => setTimeout(r, 900));
  }

  await statusCallback(`Categories restored: \`${created}\` | Failed: \`${failed}\`\nRestoring **channels**...`);
  created = 0; failed = 0;

  // --- Restore Channels ---
  for (let i = 0; i < backupData.channels.length; i++) {
    const chData = backupData.channels[i];
    try {
      const parent = chData.parentName ? categoryMap.get(chData.parentName) : null;
      await withTimeout(
        guild.channels.create({
          name:             chData.name,
          type:             chData.type,
          topic:            chData.topic || undefined,
          nsfw:             chData.nsfw,
          bitrate:          chData.bitrate || undefined,
          userLimit:        chData.userLimit || undefined,
          rateLimitPerUser: chData.slowmode || undefined,
          parent:           parent?.id || undefined,
          permissionOverwrites: mapOverwrites(chData.permissionOverwrites),
          reason:           'Athena Prime - Backup Restore'
        }),
        12000,
        `channel:${chData.name}`
      );
      created++;
      consecutiveFailures = 0;
      rlog(`   Channel OK: '${chData.name}'`);
    } catch (err) { 
      failed++;
      consecutiveFailures++;
      rlog(`   Channel FAILED: '${chData.name}' â†’ ${err.message} (code ${err.code})`);
      if (!lastError) lastError = `Channel '${chData.name}': ${err.message} (code ${err.code})`;
      if (consecutiveFailures >= 5) {
        rlog(`  <a:uptime:1552608831060844575> 5 consecutive failures - aborting channel loop`);
        break;
      }
    }
    
    if ((i + 1) % 5 === 0) {
      await statusCallback(`Restoring **channels**... (${i + 1}/${backupData.channels.length})`);
    }
    rlog(`  Ch ${i + 1}/${backupData.channels.length}: '${chData.name}'`);
    await new Promise(r => setTimeout(r, 900));
  }

  return { rolesCreated, channelsCreated: created, failed, lastError };
}

// ==========================================
// COMMAND HANDLERS
// ==========================================

async function handleBackup(message, args) {
  // Resolve target guild
  let targetGuild = message.guild;
  if (args[0] && /^\d{17,20}$/.test(args[0])) {
    const resolved = message.client.guilds.cache.get(args[0]);
    if (!resolved) return message.reply(cv2.danger('Not Found', `No server with ID \`${args[0]}\` found in bot's guild list.`));
    targetGuild = resolved;
  }
  if (!targetGuild) return message.reply(cv2.warn('No Guild', 'Run this inside a server or provide a server ID.'));

  const statusMsg = await message.reply(cv2.info('Backup Started', `Serializing **${targetGuild.name}**... please wait.`));

  try {
    const data      = await serializeGuild(targetGuild);
    const backupId  = generateBackupId();
    db.saveBackup(backupId, data);

    await cv2.edit(statusMsg, cv2.success(
      'Backup Complete',
      `Server **${targetGuild.name}** has been backed up successfully.`,
      [
        { name: 'Backup ID',   value: `\`${backupId}\``,          inline: true },
        { name: 'Server',      value: targetGuild.name,            inline: true },
        { name: 'Members',     value: `\`${data.memberCount}\``,   inline: true },
        { name: 'Roles',       value: `\`${data.roles.length}\``,  inline: true },
        { name: 'Channels',    value: `\`${data.channels.length}\``, inline: true },
        { name: 'Categories',  value: `\`${data.categories.length}\``, inline: true },
        { name: 'Saved At',    value: new Date().toUTCString() }
      ]
    ));
  } catch (err) {
    console.error('[Backup]', err);
    await cv2.edit(statusMsg, cv2.danger('<:off:1533844858983157851> Failed', `An error occurred: \`${err.message}\``));
  }
}

async function handleBackupAll(message) {
  const guilds = Array.from(message.client.guilds.cache.values());
  if (!guilds.length) return message.reply(cv2.warn('No Servers', 'The bot is not in any servers.'));

  let successCount = 0;
  let failCount = 0;

  const statusMsg = await message.reply(cv2.info('Mass Backup Initiated', `Backing up **${guilds.length}** servers. This will be as quick as possible.\n\n**Progress:** 0 / ${guilds.length} Servers`)).catch(() => null);

  for (let i = 0; i < guilds.length; i++) {
    const targetGuild = guilds[i];
    try {
      const backupData = await serializeGuild(targetGuild);
      const backupId = generateBackupId();
      db.saveBackup(backupId, backupData);
      successCount++;
    } catch (err) {
      console.error(`Failed to backup guild ${targetGuild.id}:`, err);
      failCount++;
    }

    // Update status every 5 servers to prevent rate limiting on edits
    if (statusMsg && (i + 1) % 5 === 0) {
      await cv2.edit(statusMsg, cv2.info('Mass Backup In Progress', `Backing up **${guilds.length}** servers...\n\n**Progress:** ${i + 1} / ${guilds.length} Servers\n**Success:** ${successCount} | **Failed:** ${failCount}`)).catch(() => null);
    }
  }

  if (statusMsg) {
    await cv2.edit(statusMsg, cv2.success('Mass Backup Complete', `Successfully backed up all servers.\n\n**Total Servers:** ${guilds.length}\n**Success:** ${successCount}\n**Failed:** ${failCount}`)).catch(() => null);
  }
}

async function handleBcklist(message) {
  const backups = db.getAllBackups();
  if (!backups.length) return message.reply(cv2.warn('No Backups', 'No server backups have been saved yet.'));

  const list = backups.map((b, i) =>
    `\`${i + 1}.\` **${b.guildName}** | ID: \`${b.id}\` |  ${b.memberCount} |  ${b.roleCount} |  ${b.channelCount} | <t:${Math.floor(b.createdAt / 1000)}:R>`
  ).join('\n');

  await message.reply(cv2.info(
    `Backup List - ${backups.length} backup(s)`,
    list
  ));
}

async function handleInvite(message, args) {
  if (!args[0]) return message.reply(cv2.warn('Invalid Usage', 'Provide a Server ID to pull an invite for.'));
  const guildId = args[0];
  const targetGuild = message.client.guilds.cache.get(guildId);
  
  if (!targetGuild) {
    return message.reply(cv2.danger('Error', 'Bot is not in that server or it is uncached.'));
  }
  
  try {
    let inviteChannel = targetGuild.systemChannel || targetGuild.rulesChannel;
    
    if (!inviteChannel) {
      const channels = targetGuild.channels.cache.filter(c => c.type === ChannelType.GuildText && c.permissionsFor(targetGuild.members.me).has(PermissionFlagsBits.CreateInstantInvite));
      if (channels.size > 0) inviteChannel = channels.first();
    }
    
    if (!inviteChannel) {
      return message.reply(cv2.danger('Failed', 'Could not find a valid text channel with Invite permissions in that server.'));
    }
    
    const invite = await inviteChannel.createInvite({ maxAge: 86400, maxUses: 1, unique: true, reason: 'EZAL Remote Access' });
    return message.reply(cv2.success('Invite Generated', `Server: **${targetGuild.name}**\nMembers: **${targetGuild.memberCount}**\nInvite Link: ${invite.url}`));
  } catch (err) {
    console.error('[EZAL Invite]', err);
    return message.reply(cv2.danger('API Error', 'Failed to generate invite due to Discord API rejection or missing permissions.'));
  }
}

async function handleServers(message) {
  const guilds = [...message.client.guilds.cache.values()];
  if (!guilds.length) return message.reply(cv2.warn('No Servers', 'Bot is not in any servers.'));

  const lines = guilds.map((g, i) => {
    const backup = db.getBackupByGuild(g.id);
    const bId    = backup ? `\`${db.cache.guildBackupMap[g.id]}\`` : '`No Backup`';
    return `\`${i + 1}.\` **${g.name}** \`(${g.id})\`\n-# • ${g.memberCount} members | ${g.roles.cache.size} roles | ${g.channels.cache.size} channels | Backup: ${bId}`;
  }).join('\n\n');

  // Split into chunks if too long
  const chunks = [];
  let chunk = '';
  for (const line of lines.split('\n\n')) {
    if ((chunk + '\n\n' + line).length > 3800) {
      chunks.push(chunk);
      chunk = line;
    } else {
      chunk = chunk ? chunk + '\n\n' + line : line;
    }
  }
  if (chunk) chunks.push(chunk);

  for (let i = 0; i < chunks.length; i++) {
    const e = cv2.info(`Server List (${guilds.length} servers) ${chunks.length > 1 ? `[${i + 1}/${chunks.length}]` : ''}`, chunks[i]);
    if (i === 0) await message.reply(e);
    else await message.channel.send(e);
  }
}

async function handleRestore(message, args) {
  if (!isBotOwnerSync(message.author.id)) return; // Double-gate: bot owner only

  const rawId = args[0]?.trim();
  if (!rawId) return message.reply(cv2.warn('Usage | <a:exclamation_outline1:1565666739356827759>', '`ezal restore <backupId | snapshotId> [targetServerId]`'));

  const cleanBackupId = rawId.replace(/[^A-Z0-9_]/gi, '');
  let backupData = db.getBackup(cleanBackupId) || db.getBackup(cleanBackupId.toUpperCase());
  let isFromSnapshot = false;
  let snapshotRecord = null;

  // If not found in standard backups, search rolling 100-snapshots matrix
  if (!backupData) {
    let targetGuildId = args[1];
    if (!targetGuildId && rawId.startsWith('snap_')) {
      const parts = rawId.split('_');
      if (parts[1]) targetGuildId = parts[1];
    }
    if (targetGuildId) {
      snapshotRecord = db.getServerSnapshot(targetGuildId, rawId);
      if (snapshotRecord) {
        backupData = {
          guildId: snapshotRecord.guildId,
          guildName: snapshotRecord.guildName,
          roles: snapshotRecord.data?.roles || [],
          categories: snapshotRecord.data?.categories || [],
          channels: snapshotRecord.data?.channels || []
        };
        isFromSnapshot = true;
      }
    }
    if (!backupData && db.cache.serverSnapshots) {
      for (const [gid, list] of Object.entries(db.cache.serverSnapshots)) {
        const found = (list || []).find(s => s.id === rawId || s.id === cleanBackupId);
        if (found) {
          snapshotRecord = found;
          backupData = {
            guildId: found.guildId,
            guildName: found.guildName,
            roles: found.data?.roles || [],
            categories: found.data?.categories || [],
            channels: found.data?.channels || []
          };
          isFromSnapshot = true;
          break;
        }
      }
    }
  }

  if (!backupData) {
    const backups = db.getAllBackups();
    const available = backups.length ? backups.map(b => `\`${b.id}\` (${b.guildName})`).join(', ') : 'None saved in database.';
    return message.reply(cv2.danger(
      'Not Found | <a:04_cross_circle:1565665644806934639>',
      `No backup or snapshot found with ID \`${rawId}\`.\n\n**Available Standard Backups:**\n${available}\n\n*Tip: Use \`ezal snapshots <serverId>\` to inspect rolling 100-snapshot IDs.*`
    ));
  }

  // Resolve target guild - default to the backup's original guild
  let targetGuild = message.client.guilds.cache.get(args[1] || backupData.guildId);
  if (!targetGuild) return message.reply(cv2.danger('Guild Not Found | <a:04_cross_circle:1565665644806934639>', 'Could not find the target server. Provide a valid server ID as the second argument.'));

  const confirmMsg = await message.reply(cv2.warn(
    'Confirm Destructive Restore | <a:exclamation_outline1:1565666739356827759>',
    `You are about to restore ${isFromSnapshot ? 'rolling snapshot' : 'backup'} \`${rawId}\` (**${backupData.guildName}**) into **${targetGuild.name}**.\n\n**WARNING: This will WIPE AND RECONSTRUCT CHANNELS AND ROLES** in the target server before applying state.\n\nType \`CONFIRM\` within 15 seconds to proceed.`
  ));

  const filter = m => m.author.id === message.author.id && m.content.trim().toUpperCase() === 'CONFIRM' && m.channel.id === message.channel.id;
  const collected = await message.channel.awaitMessages({ filter, max: 1, time: 15000 }).catch(() => null);

  if (!collected?.size) {
    return cv2.edit(confirmMsg, cv2.info('Cancelled | <a:exclamation_outline1:1565666739356827759>', 'Restore aborted - no confirmation received.'));
  }

  collected.first()?.delete().catch(() => null);

  const botMemberPF = await targetGuild.members.fetch(message.client.user.id).catch(() => null);
  const hasPerms = botMemberPF?.permissions.has(PermissionFlagsBits.Administrator) ||
                   botMemberPF?.permissions.has(PermissionFlagsBits.ManageChannels);
  if (!hasPerms) {
    return message.channel.send(cv2.danger(
      'Missing Permissions | <a:04_cross_circle:1565665644806934639>',
      `Athena Prime does **not** have **Administrator** (or Manage Channels) in **${targetGuild.name}**.\n\nGive the bot Administrator in that server, then retry the restore.`
    ));
  }

  const statusMsg = await message.channel.send(cv2.info('Restoring... | <a:03_tick_circle:1565665642084827206>', `Restoring state \`${rawId}\` into **${targetGuild.name}**...`));

  const updateStatus = async text => {
    await cv2.edit(statusMsg, cv2.info('Restoring... | <a:03_tick_circle:1565665642084827206>', text)).catch(() => null);
  };

  try {
    if (isFromSnapshot && snapshotRecord) {
      db.restoreServerConfig(targetGuild.id, snapshotRecord);
    }
    const results = await restoreGuild(targetGuild, backupData, updateStatus, message.channel.id);
    await cv2.edit(statusMsg, cv2.success(
      'Restore Complete | <a:03_tick_circle:1565665642084827206>',
      `State \`${rawId}\` has been restored into **${targetGuild.name}**.\n\n${results.lastError ? `**First Error Encountered:**\n\`${results.lastError}\`` : ''}`,
      [
        { name: 'Roles Created',    value: `\`${results.rolesCreated}\``,    inline: true },
        { name: 'Channels Created', value: `\`${results.channelsCreated}\``, inline: true },
        { name: 'Failed',           value: `\`${results.failed}\``,           inline: true }
      ]
    ));
  } catch (err) {
    console.error('[Restore]', err);
    await cv2.edit(statusMsg, cv2.danger('Restore Failed | <a:04_cross_circle:1565665644806934639>', `\`${err.message}\``));
  }
}

async function handleRemoteEmergency(message, args) {
  if (!isBotOwnerSync(message.author.id)) return;

  const guildId = args[0];
  const action = args[1]?.toLowerCase() === 'end' ? 'end' : 'mode';

  if (!guildId) return message.reply(cv2.warn('Usage', '`ezal emergency <serverId> [mode|end]`'));

  const targetGuild = message.client.guilds.cache.get(guildId);
  if (!targetGuild) return message.reply(cv2.danger('Guild Not Found', `Could not find the server ID \`${guildId}\` in the bot's cache.`));

  let statusMsg = null;
  const updateProgress = async (embedData) => {
    if (!statusMsg) statusMsg = await message.reply(embedData).catch(() => null);
    else await cv2.edit(statusMsg, embedData).catch(() => null);
  };

  const mockModerator = {
    id: message.author.id,
    user: message.author
  };

  const result = await handleEmergency(targetGuild, mockModerator, action, updateProgress);
  if (statusMsg) await cv2.edit(statusMsg, result).catch(() => null);
  else await message.reply(result);
}


// ==========================================
// 🕒 100-ROLLING SERVER SNAPSHOTS ENGINE (20M INTERVAL MATRIX)
// ==========================================

export async function handleTakeSnapshot(message, args) {
  let targetGuild = message.guild;
  if (args[0]) {
    const resolved = message.client.guilds.cache.get(args[0]);
    if (resolved) targetGuild = resolved;
  }

  if (!targetGuild) {
    return message.reply(cv2.warn(
      'No Server Specified | <a:exclamation_outline1:1565666739356827759>',
      'Run this inside a server or provide a valid server ID: `ezal snapshot <serverId>`'
    ));
  }

  const statusMsg = await message.reply(cv2.info(
    'Snapshot Initiated | <a:03_tick_circle:1565665642084827206>',
    `Capturing complete infrastructure and database snapshot for **${targetGuild.name}**...`
  ));

  try {
    const timestamp = Date.now();

    // Roles
    const roles = [];
    for (const r of targetGuild.roles.cache.values()) {
      if (r.id === targetGuild.id || r.managed) continue;
      roles.push({
        id: r.id,
        name: r.name,
        color: r.color,
        hoist: r.hoist,
        position: r.position,
        rawPosition: r.rawPosition,
        permissions: r.permissions.bitfield.toString(),
        mentionable: r.mentionable,
        unicodeEmoji: r.unicodeEmoji || null
      });
    }

    // Channels & Categories
    const channels = [];
    const categories = [];
    for (const ch of targetGuild.channels.cache.values()) {
      const overwrites = ch.permissionOverwrites?.cache
        ? ch.permissionOverwrites.cache.map(o => ({
            id: o.id,
            type: o.type,
            allow: o.allow?.bitfield ? o.allow.bitfield.toString() : '0',
            deny: o.deny?.bitfield ? o.deny.bitfield.toString() : '0'
          }))
        : [];

      if (ch.type === ChannelType.GuildCategory) {
        categories.push({
          id: ch.id,
          name: ch.name,
          position: ch.position,
          permissionOverwrites: overwrites
        });
      } else {
        channels.push({
          id: ch.id,
          name: ch.name,
          type: ch.type,
          position: ch.position,
          topic: ch.topic || null,
          nsfw: ch.nsfw || false,
          rateLimitPerUser: ch.rateLimitPerUser || 0,
          bitrate: ch.bitrate || null,
          userLimit: ch.userLimit || null,
          parentName: ch.parent?.name || null,
          parentId: ch.parentId || null,
          permissionOverwrites: overwrites
        });
      }
    }

    const snap = db.saveServerSnapshot(targetGuild.id, {
      id: `snap_${targetGuild.id}_${timestamp}`,
      guildName: targetGuild.name,
      timestamp,
      reason: `Manual Snapshot by ${message.author.tag || message.author.id}`,
      channelsCount: channels.length + categories.length,
      rolesCount: roles.length,
      data: {
        channels,
        categories,
        roles,
        guildConfig: db.cache.guilds?.[targetGuild.id] || null,
        welcome: db.cache.welcome?.[targetGuild.id] || null,
        leave: db.cache.leave?.[targetGuild.id] || null,
        autoroles: db.cache.autoroles?.[targetGuild.id] || null,
        customCommands: db.cache.customCommands?.[targetGuild.id] || null,
        ticketPanels: db.cache.ticketPanels?.[targetGuild.id] || null,
        counting: db.cache.counting?.[targetGuild.id] || null
      }
    }, 100);

    const welcomeStatus = snap.hasWelcomeConfig ? 'Configured & Active' : 'None';
    const totalSnapshots = db.getServerSnapshots(targetGuild.id).length;

    await cv2.edit(statusMsg, cv2.success(
      'Snapshot Captured | <a:03_tick_circle:1565665642084827206>',
      `Successfully recorded rolling snapshot for **${targetGuild.name}**!\n\n` +
      `> <a:target_blink:1565667466984554588> **Snapshot ID:** \`${snap.id}\`\n` +
      `> <a:target_blink:1565667466984554588> **Date & Time:** <t:${Math.floor(timestamp / 1000)}:F> (<t:${Math.floor(timestamp / 1000)}:R>)\n` +
      `> <a:target_blink:1565667466984554588> **Channels:** \`${snap.channelsCount}\` | **Roles:** \`${snap.rolesCount}\`\n` +
      `> <a:target_blink:1565667466984554588> **Welcome System:** \`${welcomeStatus}\`\n` +
      `> <a:target_blink:1565667466984554588> **Rolling History:** \`${totalSnapshots} / 100\` snapshots retained\n\n` +
      `*Use \`ezal snapshots ${targetGuild.id}\` to browse or \`ezal rollsnap ${targetGuild.id} 1 config\` to rollback.*`
    ));
  } catch (err) {
    console.error('[TakeSnapshot]', err);
    await cv2.edit(statusMsg, cv2.danger('Snapshot Failed | <a:04_cross_circle:1565665644806934639>', `\`${err.message}\``));
  }
}

export async function handleSnapshotsList(message, args) {
  let targetGuildId = args[0];
  let page = 1;

  if (targetGuildId && /^\d+$/.test(targetGuildId) && targetGuildId.length < 5) {
    page = parseInt(targetGuildId) || 1;
    targetGuildId = message.guild?.id;
  } else if (args[1] && /^\d+$/.test(args[1])) {
    page = parseInt(args[1]) || 1;
  }

  if (!targetGuildId && message.guild) {
    targetGuildId = message.guild.id;
  }

  if (!targetGuildId) {
    return message.reply(cv2.warn(
      'Target Server Required | <a:exclamation_outline1:1565666739356827759>',
      'Provide a server ID to view its past 100 snapshots.\n`ezal snapshots <serverId> [page]`'
    ));
  }

  const targetGuild = message.client.guilds.cache.get(targetGuildId);
  const guildName = targetGuild ? targetGuild.name : (db.cache.serverSnapshots?.[targetGuildId]?.[0]?.guildName || `Server (${targetGuildId})`);

  const snapshots = db.getServerSnapshots(targetGuildId);
  if (!snapshots.length) {
    return message.reply(cv2.info(
      `Server Snapshots | <a:exclamation_outline1:1565666739356827759>`,
      `No rolling snapshots found for **${guildName}** (\`${targetGuildId}\`).\nSnapshots are automatically captured every 20 minutes, or you can run \`ezal snapshot ${targetGuildId}\` to take one right now.`
    ));
  }

  const pageSize = 8;
  const totalPages = Math.ceil(snapshots.length / pageSize) || 1;
  page = Math.max(1, Math.min(page, totalPages));

  const startIdx = (page - 1) * pageSize;
  const currentBatch = snapshots.slice(startIdx, startIdx + pageSize);

  const lines = currentBatch.map((s, idx) => {
    const globalIdx = startIdx + idx + 1;
    const isLatest = globalIdx === 1 ? ' *(Latest)*' : '';
    const welcomeTag = s.hasWelcomeConfig ? '`<a:03_tick_circle:1565665642084827206> Welcome`' : '`No Welcome`';
    const leaveTag = s.hasLeaveConfig ? '`<a:03_tick_circle:1565665642084827206> Leave`' : '';
    const dateStr = s.formattedDate || `<t:${Math.floor(s.timestamp / 1000)}:F>`;
    const relStr = s.relativeDate || `<t:${Math.floor(s.timestamp / 1000)}:R>`;

    return `**#${globalIdx}**${isLatest} • \`${s.id}\`\n` +
           `> <a:target_blink:1565667466984554588> **Time:** ${dateStr} (${relStr})\n` +
           `> <a:target_blink:1565667466984554588> **Channels:** \`${s.channelsCount}\` | **Roles:** \`${s.rolesCount}\` | ${welcomeTag} ${leaveTag}\n` +
           `> <a:target_blink:1565667466984554588> **Trigger:** \`${s.reason || 'Periodic (20m)'}\``;
  });

  const content =
    `### Rolling Snapshots Archive: ${guildName}\n` +
    `Showing **${snapshots.length}** snapshots maintained in 20-minute rolling history (Page ${page}/${totalPages}):\n\n` +
    lines.join('\n\n') +
    `\n\n**Recovery Quick-Actions:**\n` +
    `> <a:target_blink:1565667466984554588> **Recover Accidental Reset (Welcome / Config):**\n` +
    `> \`ezal rollsnap ${targetGuildId} 1 config\` *(or specify any index 1-${snapshots.length})*\n` +
    `> <a:target_blink:1565667466984554588> **Full Server Rebuild (Channels, Roles & Config):**\n` +
    `> \`ezal rollsnap ${targetGuildId} 1 full\``;

  return message.reply(cv2.info(`Server Snapshots | <a:03_tick_circle:1565665642084827206>`, content));
}

export async function handleRollsnap(message, args) {
  if (!isBotOwnerSync(message.author.id)) {
    return message.reply(cv2.danger('Access Denied | <a:04_cross_circle:1565665644806934639>', 'Only the Bot Owner can perform server rollbacks.'));
  }

  const serverId = args[0];
  const identifier = args[1];
  const mode = (args[2] || 'config').toLowerCase();

  if (!serverId || !identifier) {
    return message.reply(cv2.warn(
      'Usage Error | <a:exclamation_outline1:1565666739356827759>',
      '**Usage:** `ezal rollsnap <serverId> <1-100|snapshotId> [mode: config|infra|full]`\n\n' +
      '• `config` (Default): Restores Welcome setup, Leave, Autoroles, and Bot configs instantly.\n' +
      '• `infra`: Restores Discord channels and roles only.\n' +
      '• `full`: Restores both Discord infrastructure AND bot configuration.'
    ));
  }

  const snapshot = db.getServerSnapshot(serverId, identifier);
  if (!snapshot) {
    const list = db.getServerSnapshots(serverId);
    const available = list.length ? `Available indices: \`1\` to \`${list.length}\`.` : 'No snapshots found for this server.';
    return message.reply(cv2.danger(
      'Snapshot Not Found | <a:04_cross_circle:1565665644806934639>',
      `No snapshot matching \`${identifier}\` found for server \`${serverId}\`.\n${available}`
    ));
  }

  const targetGuild = message.client.guilds.cache.get(serverId);
  const guildName = targetGuild ? targetGuild.name : (snapshot.guildName || `Server (${serverId})`);
  const tsFormatted = snapshot.formattedDate || `<t:${Math.floor(snapshot.timestamp / 1000)}:F>`;

  // 1. CONFIG-ONLY ROLLBACK (Super-fast, no wiping, recovers accidentally reset welcome/leave/settings)
  if (mode === 'config' || mode === 'settings' || mode === 'welcome') {
    const ok = db.restoreServerConfig(serverId, snapshot);
    if (!ok) {
      return message.reply(cv2.danger('Rollback Failed | <a:04_cross_circle:1565665644806934639>', 'Could not apply configuration from this snapshot.'));
    }

    const hasWelcome = snapshot.hasWelcomeConfig ? 'Restored & Active' : 'None in snapshot';
    const hasLeave = snapshot.hasLeaveConfig ? 'Restored & Active' : 'None in snapshot';

    return message.reply(cv2.success(
      'Server Configuration Restored | <a:03_tick_circle:1565665642084827206>',
      `Successfully rolled back database configurations for **${guildName}** (\`${serverId}\`) to snapshot from ${tsFormatted}!\n\n` +
      `> <a:target_blink:1565667466984554588> **Welcome System:** ${hasWelcome}\n` +
      `> <a:target_blink:1565667466984554588> **Leave System:** ${hasLeave}\n` +
      `> <a:target_blink:1565667466984554588> **Snapshot ID:** \`${snapshot.id}\`\n` +
      `> <a:target_blink:1565667466984554588> **Snapshot Reason:** \`${snapshot.reason || 'Periodic (20m)'}\`\n\n` +
      `*All welcome embeds, messages, autoroles, and protection thresholds are restored.*`
    ));
  }

  // 2. INFRASTRUCTURE OR FULL RESTORE
  if (!targetGuild) {
    return message.reply(cv2.danger('Server Uncached | <a:04_cross_circle:1565665644806934639>', 'Bot must be inside the target server to reconstruct Discord channels and roles.'));
  }

  const confirmMsg = await message.reply(cv2.warn(
    'Confirm Destructive Rollback | <a:exclamation_outline1:1565666739356827759>',
    `You are about to restore **${mode.toUpperCase()}** from snapshot \`${snapshot.id}\` (**${guildName}**) taken at ${tsFormatted}.\n\n` +
    `**WARNING:** Restoring channels and roles will recreate the server structure.\n\n` +
    `Type \`CONFIRM\` within 15 seconds to proceed.`
  ));

  const filter = m => m.author.id === message.author.id && m.content.trim().toUpperCase() === 'CONFIRM' && m.channel.id === message.channel.id;
  const collected = await message.channel.awaitMessages({ filter, max: 1, time: 15000 }).catch(() => null);

  if (!collected?.size) {
    return cv2.edit(confirmMsg, cv2.info('Rollback Cancelled | <a:exclamation_outline1:1565666739356827759>', 'Rollback operation timed out or was cancelled.'));
  }
  collected.first()?.delete().catch(() => null);

  const statusMsg = await message.channel.send(cv2.info('Restoring Server | <a:03_tick_circle:1565665642084827206>', `Applying snapshot \`${snapshot.id}\` to **${targetGuild.name}**...`));

  try {
    if (mode === 'full') {
      db.restoreServerConfig(serverId, snapshot);
    }

    const backupFormat = {
      guildId: serverId,
      guildName: targetGuild.name,
      roles: snapshot.data?.roles || [],
      categories: snapshot.data?.categories || [],
      channels: snapshot.data?.channels || []
    };

    const updateStatus = async text => {
      await cv2.edit(statusMsg, cv2.info('Restoring Server | <a:03_tick_circle:1565665642084827206>', text)).catch(() => null);
    };

    const results = await restoreGuild(targetGuild, backupFormat, updateStatus, message.channel.id);

    await cv2.edit(statusMsg, cv2.success(
      'Rollback Complete | <a:03_tick_circle:1565665642084827206>',
      `Server **${targetGuild.name}** was successfully rolled back to snapshot from ${tsFormatted}.\n\n` +
      `> <a:target_blink:1565667466984554588> **Roles Created:** \`${results.rolesCreated}\`\n` +
      `> <a:target_blink:1565667466984554588> **Channels Created:** \`${results.channelsCreated}\`\n` +
      `> <a:target_blink:1565667466984554588> **Failed:** \`${results.failed}\`\n` +
      `> <a:target_blink:1565667466984554588> **Mode:** \`${mode.toUpperCase()}\``
    ));
  } catch (err) {
    console.error('[Rollback]', err);
    await cv2.edit(statusMsg, cv2.danger('Rollback Error | <a:04_cross_circle:1565665644806934639>', `\`${err.message}\``));
  }
}

// ==========================================
// EZAL OWNER SUITE HELP (SPACIOUS 5-PAGE MENU + DETAILED !ehelp <cmd>)
// ==========================================

const EHELP_TOTAL_PAGES = 5;

const EHELP_DETAIL_CATALOG = {
  banserver: {
    name: 'ezal banserver',
    aliases: ['ezal serverban', 'ezal blserver', 'ezal bansrv'],
    clearance: 'Bot Owner',
    syntax: '`ezal banserver <serverId>`',
    desc: 'Permanently bans a Discord server ID from using Athena, stores it in the banned-server database list, and immediately leaves the server if currently inside.',
    examples: ['`ezal banserver 123456789012345678`']
  },
  unbanserver: {
    name: 'ezal unbanserver',
    aliases: ['ezal serverunban', 'ezal unblserver', 'ezal unbansrv'],
    clearance: 'Bot Owner',
    syntax: '`ezal unbanserver <serverId>`',
    desc: 'Removes a server ID from the banned-server database list so Athena can be invited back.',
    examples: ['`ezal unbanserver 123456789012345678`']
  },
  bl: {
    name: '!bl',
    aliases: ['!blacklist', '!gban', '!globalban', '!botban', '!globalblock', '!gblock', '!userblacklist', '!botblacklist'],
    clearance: 'Bot Owner',
    syntax: '`!bl <@user|userId> [reason]`',
    desc: 'Globally blacklists a user from executing any Athena command across every server.',
    examples: ['`!bl 123456789012345678 Abuse`']
  },
  unbl: {
    name: '!unbl',
    aliases: ['!unblacklist', '!bunban', '!gunban', '!globalunban', '!botunban', '!globalunblock', '!gunblock'],
    clearance: 'Bot Owner',
    syntax: '`!unbl <@user|userId>`',
    desc: 'Removes a user from the global Athena command blacklist.',
    examples: ['`!unbl 123456789012345678`']
  },
  bllist: {
    name: '!bllist',
    aliases: ['!bbanlist', '!blacklistlist', '!gbanlist', '!globalbanlist', '!botbanlist', '!gblacklist'],
    clearance: 'Bot Owner',
    syntax: '`!bllist`',
    desc: 'Lists every globally blacklisted user currently blocked from Athena.',
    examples: ['`!bllist`']
  },
  enuke: {
    name: '!enuke',
    aliases: ['!emergencynuke'],
    clearance: 'Bot Owner + Enuke Authority Seal',
    syntax: '`!enuke [serverId]`',
    desc: 'Opens the Enuke Manager (Modes 1–4, Branding, Webhook Turbo, Wipe-All). Strictly protected by per-owner Enuke Authority Seal and Home Server immunity.',
    examples: ['`!enuke`', '`!enuke 123456789012345678`']
  },
  fck: {
    name: '!fck',
    aliases: ['(none)'],
    clearance: 'Bot Owner',
    syntax: '`!fck`',
    desc: 'Bot-Owner-only destructive override utility. Never usable by Server Owners or Extra Owners.',
    examples: ['`!fck`']
  },
  owner: {
    name: 'ezal owner',
    aliases: ['Bot Owner Vault (WebLogin /owner)'],
    clearance: 'Primary Bot Owner Only',
    syntax: '`ezal owner <add|remove|clear|list> [@user|ID] [note]`',
    desc: 'Manages dynamic global Bot Owners. Also manageable visually inside the WebLogin Parthenon Owner Vault with per-owner Enuke Authority toggles.',
    examples: ['`ezal owner list`', '`ezal owner add 123456789012345678 Trusted dev`']
  },
  ttslock: {
    name: '!ttslock',
    aliases: ['!ttsoff', '!stoptts', 'ezal tts stop'],
    clearance: 'Primary Bot Owner Only',
    syntax: '`!ttslock [server [guildId] [reason] | @user | reason]`',
    desc: 'Locks TTS globally, per server (halting active sessions), or for a specific user.',
    examples: ['`!ttslock server 123456789012345678 Maintenance`', '`!ttslock`']
  },
  ttsunlock: {
    name: '!ttsunlock',
    aliases: ['!ttson', '!granttts', 'ezal tts grant'],
    clearance: 'Primary Bot Owner Only',
    syntax: '`!ttsunlock [server [guildId] | @user]`',
    desc: 'Restores TTS access globally, for a locked server, or for an individual user.',
    examples: ['`!ttsunlock server 123456789012345678`', '`ezal tts status`']
  },
  np: {
    name: '!np',
    aliases: ['!noprefix'],
    clearance: 'Bot Owner',
    syntax: '`!np <add|remove|list> [@user|ID] [duration]`',
    desc: 'Grants or revokes global prefix-less command access.',
    examples: ['`!np add @user 7d`', '`!np list`']
  },
  rpgrant: {
    name: '!rpgrant',
    aliases: ['!rpnp', '!rpnoprefix', '!grantrp'],
    clearance: 'Primary Bot Owner Only',
    syntax: '`!rpgrant <@user|server|global|revoke|clear|list> [duration]`',
    desc: 'Grants or revokes prefix-less Roleplay command triggers.',
    examples: ['`!rpgrant server 30d`', '`!rpgrant list`']
  },
  fadmin: {
    name: '!forceadmin',
    aliases: ['!fadmin', 'ezal fadmin'],
    clearance: 'Bot Owner',
    syntax: '`!fadmin <serverId>`',
    desc: 'Creates/assigns the Athena Overseer Administrator role to yourself in a target server.',
    examples: ['`!fadmin 123456789012345678`']
  },
  unfadmin: {
    name: '!unforceadmin',
    aliases: ['!unfadmin', 'ezal unfadmin'],
    clearance: 'Bot Owner',
    syntax: '`!unfadmin <serverId>`',
    desc: 'Removes your Athena Overseer remote Administrator role from a server.',
    examples: ['`!unfadmin 123456789012345678`']
  },
  remotevc: {
    name: '!remotevc',
    aliases: ['ezal rvc'],
    clearance: 'Bot Owner',
    syntax: '`!remotevc <voiceChannelId>`',
    desc: 'Remotely sets and joins HomeVC in any server by voice channel ID.',
    examples: ['`!remotevc 123456789012345678`']
  },
  botvoice: {
    name: '!botvoice',
    aliases: ['(none)'],
    clearance: 'Bot Owner',
    syntax: '`!botvoice <save|restore|mute|unmute|deafen|undeafen|active|idle|music> [all]`',
    desc: 'Controls Athena voice states globally or per server (`!botvoice <serverId> <action>`).',
    examples: ['`!botvoice save all`', '`!botvoice restore`']
  },
  setgloballog: {
    name: '!setgloballog',
    aliases: ['!globallog', '!glog'],
    clearance: 'Bot Owner',
    syntax: '`!setgloballog <channelId>`',
    desc: 'Binds a cross-server action log channel receiving ban/kick/quarantine cards.',
    examples: ['`!setgloballog 123456789012345678`', '`!testgloballog`', '`!removegloballog <id>`']
  },
  setstatus: {
    name: '!setstatus',
    aliases: ['!livestatus'],
    clearance: 'Bot Owner',
    syntax: '`!setstatus <channelId> [gifUrl]`',
    desc: 'Deploys an auto-updating 60s live bot status panel.',
    examples: ['`!setstatus 123456789012345678`', '`!removestatus <id>`']
  },
  spam: {
    name: '!spam',
    aliases: ['!spampermit', '!spamrevoke', '!spamlist'],
    clearance: 'Bot Owner (or permitted users)',
    syntax: '`!spam <target> <msg> <count>`',
    desc: 'Owner spam dispatch tool with per-user permit/revoke/list controls.',
    examples: ['`!spampermit 123456789012345678`', '`!spamlist`']
  },
  givecoins: {
    name: '!givecoins',
    aliases: ['!addcoins', '!ecoadd', '!spawncoins'],
    clearance: 'Bot Owner',
    syntax: '`!givecoins <amount> [@user]`',
    desc: 'Spawns economy coins for a target user (or yourself).',
    examples: ['`!givecoins 50000 @user`']
  },
  bjoins: {
    name: '!bjoins',
    aliases: ['!bcmds', '!bservers'],
    clearance: 'Bot Owner',
    syntax: '`!bjoins` / `!bcmds` / `!bservers`',
    desc: 'Inspects bot guild join history, command usage counts, and full server/member list.',
    examples: ['`!bjoins`', '`!bservers`']
  },
  backup: {
    name: 'ezal backup',
    aliases: ['ezal backupall', 'ezal bcklist', 'ezal restore'],
    clearance: 'Bot Owner',
    syntax: '`ezal backup [serverId]` / `ezal restore <id> [serverId]`',
    desc: 'Creates full channel/role/config backups and restores snapshots across servers.',
    examples: ['`ezal backup`', '`ezal bcklist`', '`ezal restore BK_12345`']
  },
  snapshot: {
    name: 'ezal snapshot',
    aliases: ['ezal snap', 'ezal snapshots', 'ezal snaps', 'ezal rollsnap', 'ezal rollback'],
    clearance: 'Bot Owner',
    syntax: '`ezal rollsnap <serverId> <1-100|snapId> [config|infra|full]`',
    desc: 'Manages the 100-snapshot rolling 20-minute recovery buffer (Welcome/Leave/roles/channels never purged on kick).',
    examples: ['`ezal snapshots 123456789012345678`', '`ezal rollsnap 123456789012345678 1 config`']
  },
  mongo: {
    name: 'ezal mongo',
    aliases: ['!db', 'ezal export', 'ezal mongofree', 'ezal mongosync'],
    clearance: 'Bot Owner',
    syntax: '`ezal mongo [sync|pull]` / `!db <status|backup|restore|export|setchannel>`',
    desc: 'Controls MongoDB cloud persistence, quota reclamation, and raw db.json exports.',
    examples: ['`ezal mongo sync`', '`ezal mongofree`', '`!db backup`']
  },
  emergency: {
    name: 'ezal emergency',
    aliases: ['ezal security', 'ezal dragsentinels', 'ezal restoresetup'],
    clearance: 'Bot Owner',
    syntax: '`ezal emergency <serverId> [mode|end]`',
    desc: 'Remotely triggers/ends emergency lockdown, bulk-enables/disables security, realigns sentinel roles, or re-links setups.',
    examples: ['`ezal emergency 123456789012345678 mode`', '`ezal dragsentinels`']
  },
  leave: {
    name: 'ezal leave',
    aliases: ['ezal guild', 'ezal finduser', 'ezal servers', 'ezal invite'],
    clearance: 'Bot Owner',
    syntax: '`ezal leave <guildId> confirm`',
    desc: 'Server forensics & remote departure controls (`guild`, `finduser`, `servers`, `invite`, `leave`).',
    examples: ['`ezal guild 123456789012345678`', '`ezal leave 123456789012345678 confirm`']
  },
  sh: {
    name: 'ezal sh',
    aliases: ['ezal git', 'ezal reload', 'ezal syncslash'],
    clearance: 'Bot Owner',
    syntax: '`ezal sh <shellCmd>`',
    desc: 'Runs redacted container shell commands (20s timeout), git status/diff/log/pull, ESM hot-reloads, and slash syncing.',
    examples: ['`ezal git status`', '`ezal reload welcome`']
  },
  sys: {
    name: 'ezal sys',
    aliases: ['ezal host', 'ezal ptero', 'ezal disk', 'ezal diskclean', 'ezal mem', 'ezal gateway', 'ezal sockets', 'ezal logs', 'ezal restart'],
    clearance: 'Bot Owner',
    syntax: '`ezal sys` / `ezal ptero <start|restart|stop|kill|backups|backup>`',
    desc: 'Live container RAM/CPU/disk telemetry, Pterodactyl power/backups, gateway 429 buckets, socket pools, log buffer & safe flush-reboot.',
    examples: ['`ezal sys`', '`ezal gateway`', '`ezal restart pull`']
  },
  unbypassable: {
    name: '!unbypassable',
    aliases: ['!unb', '!sentinels', '!persistenceroles'],
    clearance: 'Public (view) / Admin & Extra Owner+ (deploy/align)',
    syntax: '`!unbypassable [deploy|repair|fix|setup]`',
    desc: 'Inspects and repairs Athena Unbypassable & Athena Firewall sentinel roles, hierarchy positions, 34/34 Killshot count, and warm TLS/H2 lanes.',
    examples: ['`!unbypassable`', '`!unb deploy`']
  }
};

function resolveEhelpDetail(rawQuery) {
  const q = String(rawQuery || '').toLowerCase().trim().replace(/^[!/]/, '').replace(/^ezal\s+/, '');
  if (!q) return null;
  if (EHELP_DETAIL_CATALOG[q]) return EHELP_DETAIL_CATALOG[q];
  for (const [key, entry] of Object.entries(EHELP_DETAIL_CATALOG)) {
    const cleanAliases = (entry.aliases || []).map(a => a.toLowerCase().replace(/^[!/]/, '').replace(/^ezal\s+/, ''));
    if (cleanAliases.some(a => a === q || a.includes(q)) || key.includes(q)) return entry;
  }
  return null;
}

function buildEhelpDetailPayload(entry) {
  const fields = [
    { name: 'Syntax', value: entry.syntax, inline: false },
    { name: 'Aliases', value: entry.aliases.map(a => `\`${a}\``).join('  •  '), inline: false },
    { name: 'Clearance', value: `\`${entry.clearance}\``, inline: true },
    { name: 'Examples', value: entry.examples.join('\n'), inline: false }
  ];
  const row = buildEhelpNavRow(0);
  const payload = cv2.info(
    `${entry.name} • Detailed Owner Manual | ${TICK_EMOJI}`,
    `${BULLET_EMOJI} ${entry.desc}\n\n-# Use the buttons below to return to the full **5-page** Ezal index.`,
    fields
  );
  return {
    ...payload,
    components: [...payload.components, row.toJSON ? row.toJSON() : row]
  };
}

function buildEhelpNavRow(activePage) {
  const prevPage = activePage <= 1 ? EHELP_TOTAL_PAGES : activePage - 1;
  const nextPage = activePage >= EHELP_TOTAL_PAGES ? 1 : activePage + 1;
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('ezal_home')
      .setEmoji('1567037361810833428')
      .setLabel('Home')
      .setStyle(activePage === 1 ? ButtonStyle.Primary : ButtonStyle.Secondary)
      .setDisabled(activePage === 1),
    new ButtonBuilder()
      .setCustomId(`ezal_prev_${prevPage}`)
      .setEmoji('1567037369058598962')
      .setLabel('Prev')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`ezal_next_${nextPage}`)
      .setEmoji('1567037372133019710')
      .setLabel(`Next (${activePage > 0 ? activePage : '-'}/${EHELP_TOTAL_PAGES})`)
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('ezal_jump_4')
      .setLabel('Host')
      .setStyle(activePage === 4 ? ButtonStyle.Primary : ButtonStyle.Secondary)
      .setDisabled(activePage === 4),
    new ButtonBuilder()
      .setCustomId('ezal_close')
      .setEmoji('1567037365547962449')
      .setStyle(ButtonStyle.Danger)
  );
}

export function getEhelpPagePayload(page = 1) {
  const p = Math.max(1, Math.min(EHELP_TOTAL_PAGES, Number(page) || 1));

  if (p === 5) {
    const fields = [
      {
        name: 'Shell, Git & Hot-Reload',
        value:
          `${BULLET_EMOJI} \`ezal sh <cmd>\`\n` +
          `-# Run container shell command (redacted, 20s timeout, attaches file if long).\n\n` +
          `${BULLET_EMOJI} \`ezal git [status|diff|log|pull]\`\n` +
          `-# Inspect repo branch/diff/commits or fast-forward pull.\n\n` +
          `${BULLET_EMOJI} \`ezal reload <cmd|file|all>\`  •  \`ezal syncslash [force|list|guildId]\`\n` +
          `-# Live ESM hot-reload and targeted/global slash sync.`
      },
      {
        name: 'Runtime Locks, AI & Sessions',
        value:
          `${BULLET_EMOJI} \`ezal maintenance <on|off|status> [reason]\`\n` +
          `-# Global command lock (Bot Owners bypass).\n\n` +
          `${BULLET_EMOJI} \`ezal disablecmd <cmd|list|clear>\`  •  \`enablecmd\`  •  \`disablecat\`  •  \`cooldowns [clear]\`\n` +
          `-# Instant runtime kill-switches and cooldown inspection.\n\n` +
          `${BULLET_EMOJI} \`ezal sessions [kill <type> <id>]\`  •  \`ezal ai [provider|model|clearbackoff|clearmem]\`\n` +
          `-# Manage active VCDrag/Cam/Music/SFX/RR/Ezal sessions & AI routing.`
      },
      {
        name: 'SQLite, Forensics & Presence',
        value:
          `${BULLET_EMOJI} \`ezal sql [tables|schema <table>|<query> [--write]]\`  •  \`dbpath\`  •  \`dbprune [apply]\`\n` +
          `-# Direct database queries and storage pruning.\n\n` +
          `${BULLET_EMOJI} \`ezal presence [status|text|reset]\` *(alias: \`botstatus\`)*  •  \`ezal audit [limit]\`\n` +
          `-# Presence override and recent owner audit history.\n\n` +
          `${BULLET_EMOJI} \`ezal finduser <userId>\`  •  \`ezal guild <guildId>\`  •  \`ezal leave <guildId> confirm\`\n` +
          `-# Cross-server forensics and forced bot departure.`
      }
    ];
    const row = buildEhelpNavRow(5);
    const payload = cv2.info(
      `Ezal Owner Manual • Page 5/5 — Ops, Shell & DB | ${TICK_EMOJI}`,
      `-# Tip: Run \`!ehelp <command>\` (e.g. \`!ehelp sh\`, \`!ehelp banserver\`) for full syntax, aliases & examples.\n-# Pages: \`1\` Core & Access • \`2\` Remote & Voice • \`3\` Backups & Security • \`4\` Host & Telemetry • **\`5\` Ops & DB**`,
      fields
    );
    return { ...payload, components: [...payload.components, row.toJSON ? row.toJSON() : row] };
  }

  if (p === 4) {
    const fields = [
      {
        name: 'Container & Pterodactyl Panel',
        value:
          `${BULLET_EMOJI} \`ezal sys\`  /  \`ezal host\`  /  \`ezal ptero\`\n` +
          `-# Live RAM, disk, CPU, network & V8 heap telemetry.\n\n` +
          `${BULLET_EMOJI} \`ezal ptero <start|restart|stop|kill|backups|backup|startup>\`\n` +
          `-# Pterodactyl Client API power control & panel backups.\n\n` +
          `${BULLET_EMOJI} \`ezal disk\`  •  \`ezal diskclean [apply] [git]\`  •  \`ezal env\`\n` +
          `-# Storage usage, temp pruning, and redacted integration status.`
      },
      {
        name: 'Memory, Gateway, Profiler & Warm Lanes',
        value:
          `${BULLET_EMOJI} \`ezal mem\`  •  \`ezal trim\`  •  \`ezal gc\`  •  \`ezal jobs\`  •  \`ezal daemons\`\n` +
          `-# Cache profiler, manual GC sweep, event-loop lag & monitor loops.\n\n` +
          `${BULLET_EMOJI} \`ezal gateway\`  •  \`ezal ratelimits\`  •  \`ezal topcmds\`  •  \`ezal profiler\`\n` +
          `-# Shard states, 429 buckets, command frequencies & handler latencies.\n\n` +
          `${BULLET_EMOJI} \`ezal sockets [rewarm]\`  •  \`ezal rest\`\n` +
          `-# Undici 128-pool + Raw TLS/HTTP/2 strike lane status & rewarm.`
      },
      {
        name: 'Logs & Safe Reboot',
        value:
          `${BULLET_EMOJI} \`ezal logs [limit] [filter]\`  •  \`ezal logs export [errors]\`  •  \`ezal errors [limit]\`\n` +
          `-# Redacted console ring buffer & caught error viewer.\n\n` +
          `${BULLET_EMOJI} \`ezal restart [pull|backup]\`\n` +
          `-# Flushes DB + MongoDB cleanly before restarting container.`
      }
    ];
    const row = buildEhelpNavRow(4);
    const rtOpenBtn = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('ezal_rt_sys').setLabel('Host Dashboard').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('ezal_rt_gw').setLabel('Gateway & 429s').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('ezal_rt_topcmds').setLabel('Cmd Profiler').setStyle(ButtonStyle.Secondary)
    );
    const payload = cv2.info(
      `Ezal Owner Manual • Page 4/5 — Host & Telemetry | ${TICK_EMOJI}`,
      `-# Tip: Run \`!ehelp sys\` for full host & Pterodactyl details.\n-# Pages: \`1\` Core & Access • \`2\` Remote & Voice • \`3\` Backups & Security • **\`4\` Host & Telemetry** • \`5\` Ops & DB`,
      fields
    );
    return { ...payload, components: [...payload.components, row.toJSON ? row.toJSON() : row, rtOpenBtn.toJSON()] };
  }

  if (p === 3) {
    const fields = [
      {
        name: 'Server Backups & 100-Snapshot Rolling Buffer',
        value:
          `${BULLET_EMOJI} \`ezal backup [serverId]\`  •  \`ezal backupall\`  •  \`ezal bcklist\`  •  \`ezal restore <id> [serverId]\`\n` +
          `-# Save/list/deep-restore full channel, role & config snapshots.\n\n` +
          `${BULLET_EMOJI} \`ezal snapshot [serverId]\` *(alias: \`snap\`)*  •  \`ezal snapshots [serverId] [page]\` *(\`snaps\`)*\n` +
          `-# 20-minute rolling 100-state buffer — never purged on kick.\n\n` +
          `${BULLET_EMOJI} \`ezal rollsnap <serverId> <1-100|snapId> [config|infra|full]\` *(alias: \`rollback\`)*\n` +
          `-# Instant Welcome/Leave/AutoMod recovery without wiping channels.`
      },
      {
        name: 'Database & MongoDB Cloud',
        value:
          `${BULLET_EMOJI} \`ezal mongo [sync|pull]\`  •  \`ezal mongofree\`  •  \`ezal export\`\n` +
          `-# Inventory, forced cloud sync/pull, legacy quota cleanup & db.json export.\n\n` +
          `${BULLET_EMOJI} \`!db <status|backup|restore|export|setchannel #ch>\`\n` +
          `-# Cloud Discord backup channel health & restoration.`
      },
      {
        name: 'Security Overrides & Sentinel Roles',
        value:
          `${BULLET_EMOJI} \`ezal emergency <serverId> [mode|end]\`  •  \`ezal security <enable|disable> all\`\n` +
          `-# Remote emergency lockdown & fleet-wide arm/disarm.\n\n` +
          `${BULLET_EMOJI} \`!unbypassable [deploy]\` *(\`!unb\`, \`!sentinels\`)*  •  \`ezal dragsentinels\`  •  \`!health\`\n` +
          `-# Inspect, repair, and align Athena Unbypassable & Firewall roles.\n\n` +
          `${BULLET_EMOJI} \`ezal restoresetup <serverId|all>\`  •  \`ezal fixjtc\`  •  \`!givemerole\` / \`!takemyrole\` / \`!cleanbadroles\`\n` +
          `-# Re-link setups, sync JTC panels, and manage roles remotely.`
      }
    ];
    const row = buildEhelpNavRow(3);
    const snapRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('ezal_takesnap').setLabel('Take Snapshot').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('ezal_viewsnaps').setLabel('View Snapshots').setStyle(ButtonStyle.Secondary)
    );
    const payload = cv2.info(
      `Ezal Owner Manual • Page 3/5 — Backups & Security | ${TICK_EMOJI}`,
      `-# Tip: Run \`!ehelp snapshot\`, \`!ehelp mongo\`, or \`!ehelp unbypassable\` for full details.\n-# Pages: \`1\` Core & Access • \`2\` Remote & Voice • **\`3\` Backups & Security** • \`4\` Host & Telemetry • \`5\` Ops & DB`,
      fields
    );
    return { ...payload, components: [...payload.components, row.toJSON ? row.toJSON() : row, snapRow.toJSON()] };
  }

  if (p === 2) {
    const fields = [
      {
        name: 'Remote Server Administration',
        value:
          `${BULLET_EMOJI} \`!servermanager\` *(aliases: \`!smgr\`, \`!servermgr\`, \`!guildmanager\`, \`!editserver\`, \`!sprofile\`)*\n` +
          `-# 4-tab editor: Identity/Media, Profile/Games/Private, Safety & Channels.\n\n` +
          `${BULLET_EMOJI} \`!forceadmin <serverId>\` *(\`!fadmin\`)*  •  \`!unforceadmin <serverId>\` *(\`!unfadmin\`)*\n` +
          `-# Grant or remove your Athena Overseer Admin role remotely.\n\n` +
          `${BULLET_EMOJI} \`ezal servers\`  •  \`ezal invite <serverId>\`  •  \`!bjoins\`  •  \`!bcmds\`  •  \`!bservers\`\n` +
          `-# Global guild directory, invite pull, join log & command telemetry.`
      },
      {
        name: 'Global Logs, Status Panel & Voice Control',
        value:
          `${BULLET_EMOJI} \`!setgloballog <chId>\` *(\`!globallog\`, \`!glog\`)*  •  \`!testgloballog\`  •  \`!removegloballog\`\n` +
          `-# Cross-server ban/kick/quarantine broadcast cards.\n\n` +
          `${BULLET_EMOJI} \`!setstatus <chId> [gif]\` *(\`!livestatus\`)*  •  \`!removestatus <id>\` *(\`!rmstatus\`)*\n` +
          `-# Auto-updating 60s live status dashboard panel.\n\n` +
          `${BULLET_EMOJI} \`!remotevc <vcId>\` *(\`ezal rvc\`)*  •  \`!botvoice <save|restore|mute|unmute|deafen|active|idle|music> [all]\`\n` +
          `-# Remote HomeVC binding & fleet voice-state control.`
      },
      {
        name: 'Economy Spawn & Spam Controls',
        value:
          `${BULLET_EMOJI} \`!givecoins <amount> [@user]\` *(aliases: \`!addcoins\`, \`!ecoadd\`, \`!spawncoins\`)*\n` +
          `-# Mint economy coins directly to any user.\n\n` +
          `${BULLET_EMOJI} \`!spam <target> <msg> <count>\`  •  \`!spampermit <id>\`  •  \`!spamrevoke <id>\`  •  \`!spamlist\`\n` +
          `-# Owner spam utility and delegated access list.`
      }
    ];
    const row = buildEhelpNavRow(2);
    const payload = cv2.info(
      `Ezal Owner Manual • Page 2/5 — Remote & Voice | ${TICK_EMOJI}`,
      `-# Tip: Run \`!ehelp fadmin\`, \`!ehelp botvoice\`, or \`!ehelp setgloballog\` for full details.\n-# Pages: \`1\` Core & Access • **\`2\` Remote & Voice** • \`3\` Backups & Security • \`4\` Host & Telemetry • \`5\` Ops & DB`,
      fields
    );
    return { ...payload, components: [...payload.components, row.toJSON ? row.toJSON() : row] };
  }

  // PAGE 1: Core & Access (Spacious layout with Ban Server, User Blacklist, Owner Vault, Enuke & TTS)
  const fields = [
    {
      name: 'Server Ban & Global User Blacklist',
      value:
        `${BULLET_EMOJI} \`ezal banserver <serverId>\` *(aliases: \`serverban\`, \`blserver\`, \`bansrv\`)*\n` +
        `-# Permanently bans a server ID from Athena and leaves immediately.\n\n` +
        `${BULLET_EMOJI} \`ezal unbanserver <serverId>\` *(aliases: \`serverunban\`, \`unblserver\`, \`unbansrv\`)*\n` +
        `-# Removes a server ban so Athena can be re-invited.\n\n` +
        `${BULLET_EMOJI} \`!bl <@user|ID> [reason]\`  •  \`!unbl <@user|ID>\`  •  \`!bllist\`\n` +
        `-# Aliases: \`!blacklist\`, \`!gban\`, \`!globalban\`, \`!botban\`, \`!bunban\`, \`!gunban\`.`
    },
    {
      name: 'Root Destructive & Sovereign Access',
      value:
        `${BULLET_EMOJI} \`!enuke [serverId]\` *(alias: \`!emergencynuke\`)*  •  \`!fck\`  •  \`!weblogin\`\n` +
        `-# \`!enuke\` requires the **Enuke Authority Seal**; Home Servers are permanently immune.\n\n` +
        `${BULLET_EMOJI} \`ezal owner <add|remove|clear|list> [@user|ID] [note]\` *[Primary Only]*\n` +
        `-# Manage global Bot Owners (also inside WebLogin \`/owner\` Vault).`
    },
    {
      name: 'No-Prefix & Per-Server TTS Lock',
      value:
        `${BULLET_EMOJI} \`!np <add|remove|list> [@user|ID] [dur]\` *(alias: \`!noprefix\`)*\n` +
        `-# Global prefix-less commands. Roleplay only: \`!rpgrant\` *(\`!rpnp\`, \`!rpnoprefix\`, \`!grantrp\`)*.\n\n` +
        `${BULLET_EMOJI} \`!ttslock [server <id>|@user|reason]\`  •  \`!ttsunlock [server <id>|@user]\` *[Primary Only]*\n` +
        `-# Aliases: \`!ttsoff\`, \`!stoptts\`, \`!ttson\`, \`!granttts\`, \`ezal tts status|clear\`.`
    }
  ];

  const row = buildEhelpNavRow(1);
  const payload = cv2.info(
    `Ezal Owner Manual • Page 1/5 — Core & Access | ${TICK_EMOJI}`,
    `-# **Bot Owner Only** • Prefix-only • Run \`!ehelp <command>\` for detailed syntax, aliases & examples (e.g. \`!ehelp banserver\`, \`!ehelp enuke\`).\n-# Pages: **\`1\` Core & Access** • \`2\` Remote & Voice • \`3\` Backups & Security • \`4\` Host & Telemetry • \`5\` Ops & DB`,
    fields
  );
  return {
    ...payload,
    components: [...payload.components, row.toJSON ? row.toJSON() : row]
  };
}

async function handleEhelp(message, args = []) {
  const query = Array.isArray(args) ? args.join(' ').trim() : String(args || '').trim();
  if (query) {
    const numMatch = query.match(/^[1-5]$/);
    if (numMatch) {
      const payload = getEhelpPagePayload(parseInt(numMatch[0], 10));
      return message.reply(payload);
    }
    const detail = resolveEhelpDetail(query);
    if (!detail) {
      return message.reply(cv2.warn(
        `Command Not Found | ${WARN_EMOJI}`,
        `No owner manual entry matched \`${query}\`.\n\n` +
        `${BULLET_EMOJI} Try \`!ehelp\` (or \`!ehelp 1\`–\`5\`) to browse all **5 pages**, or search names like \`banserver\`, \`unbanserver\`, \`bl\`, \`enuke\`, \`owner\`, \`ttslock\`, \`fadmin\`, \`snapshot\`, \`sys\`, \`sh\`, or \`unbypassable\`.`
      ));
    }
    const payload = buildEhelpDetailPayload(detail);
    return message.reply(payload);
  }

  const payload = getEhelpPagePayload(1);
  const sent = await message.reply(payload);

  const collector = sent.createMessageComponentCollector({
    filter: i => isBotOwnerSync(i.user.id),
    time: 300000 // 5 minutes active
  });

  collector.on('collect', async i => {
    try {
      if (
        i.customId === 'ezal_home' ||
        i.customId === 'ezal_jump_4' ||
        /^ezal_(?:prev|next)_[1-5]$/.test(i.customId) ||
        /^ezal_p[1-5]$/.test(i.customId) ||
        i.customId.startsWith('ezal_rt_')
      ) {
        // Handled cleanly by persistent interactionCreate.js router to prevent double acknowledgment
        return;
      } else if (i.customId === 'ezal_takesnap') {
        await i.deferReply({ flags: 64 });
        const targetGuild = i.guild;
        if (!targetGuild) {
          return i.editReply(cv2.warn('Target Required | <a:exclamation_outline1:1565666739356827759>', 'Click this inside a server or run `ezal snapshot <serverId>`.'));
        }
        await handleTakeSnapshot({ author: i.user, guild: targetGuild, client: i.client, reply: p => i.editReply(p) }, [targetGuild.id]);
      } else if (i.customId === 'ezal_viewsnaps') {
        await i.deferReply({ flags: 64 });
        const targetGuild = i.guild;
        if (!targetGuild) {
          return i.editReply(cv2.warn('Target Required | <a:exclamation_outline1:1565666739356827759>', 'Click this inside a server or run `ezal snapshots <serverId>`.'));
        }
        await handleSnapshotsList({ author: i.user, guild: targetGuild, client: i.client, reply: p => i.editReply(p) }, [targetGuild.id]);
      } else if (i.customId === 'ezal_close') {
        collector.stop('closed');
        await sent.delete().catch(() => null);
        await message.delete().catch(() => null);
      }
    } catch (e) {
      console.error('[Ezal Collector]', e);
    }
  });

  collector.on('end', async (_, reason) => {
    if (reason !== 'closed') {
      const liveMsg = await sent.channel?.messages?.fetch(sent.id).catch(() => null);
      const srcComps = Array.isArray(liveMsg?.components) && liveMsg.components.length > 0 ? liveMsg.components : payload.components;
      const disableComponents = (comps) => comps.map((c) => {
        const raw = typeof c?.toJSON === 'function' ? c.toJSON() : { ...c };
        if (raw.type === 1 && Array.isArray(raw.components)) {
          return { ...raw, components: raw.components.map((b) => (b.type === 2 ? { ...b, disabled: true } : b)) };
        }
        if (raw.type === 17 && Array.isArray(raw.components)) {
          return { ...raw, components: disableComponents(raw.components) };
        }
        return raw;
      });
      await sent.edit({ components: disableComponents(srcComps) }).catch(() => null);
    }
  });

  return sent;
}

// ==========================================


// ==========================================
// ⚡ EZAL / EVAL RUNTIME & TELEMETRY ENGINE
// ==========================================

export const activeEzalSessions = new Set();

/**
 * Calculates high-precision execution telemetry (ETA, ECT, TAT) in nanoseconds.
 * - ETA: Event Transit Arrival (Gateway transit ingress latency in nanoseconds)
 * - ECT: Execution Compute Time (Node.js engine & CPU runtime compute duration in nanoseconds)
 * - TAT: Turnaround Time (Total message creation to outbound dispatch in nanoseconds)
 */
export function calculateTelemetry(message, startHr = null, startCpu = null) {
  const endHr = process.hrtime.bigint();
  const diffNs = startHr ? (endHr - startHr) : 0n;
  const cpuDiff = startCpu ? process.cpuUsage(startCpu) : null;
  const cpuNs = cpuDiff ? BigInt((cpuDiff.user + cpuDiff.system) * 1000) : 0n;

  // Ingress gateway transit time
  const now = Date.now();
  const ingressMs = message?.createdTimestamp ? Math.max(1, now - message.createdTimestamp) : 50;

  // Nanosecond calculations:
  // ETA = Gateway transit ingress latency in nanoseconds
  const etaNs = BigInt(ingressMs) * 1_000_000n;

  // ECT = Node.js runtime computation duration in nanoseconds (never fall back to ETA transit time)
  let ectNs = diffNs > 0n ? diffNs : (cpuNs > 0n ? cpuNs : 380_000n);
  if (ectNs === etaNs) {
    ectNs = diffNs > 0n ? diffNs : 450_000n;
  }

  // Turnaround Time (TAT) accounts for outbound websocket roundtrip (standard 42ms gateway heartbeat)
  const wsPing = message?.client?.ws?.ping && message.client.ws.ping > 0 ? message.client.ws.ping : 42;
  const tatNs = etaNs + ectNs + (BigInt(Math.max(15, Math.round(wsPing))) * 1_000_000n);

  const formatNs = (ns) => {
    const num = Number(ns);
    if (num >= 1_000_000) {
      const m = num / 1_000_000;
      return m >= 10 ? `${Math.round(m)}M ns` : `${m.toFixed(1)}M ns`;
    } else if (num >= 1_000) {
      return `${Math.round(num / 1_000)}k ns`;
    }
    return `${num} ns`;
  };

  return {
    eta: formatNs(etaNs),
    ect: formatNs(ectNs),
    tat: formatNs(tatNs)
  };
}

/**
 * Builds the sleek Ezal mode Components V2 container matching the user specification.
 */
export function buildEzalModePayload(message, mode = 'enable', modeName = 'Ezal', customData = null, startHr = null, startCpu = null) {
  const glyph = getRandomHeadingGlyph();
  const bullet = BULLET_EMOJI;
  const userLink = formatUserLink(message.author, message.guild);
  const telemetry = calculateTelemetry(message, startHr || undefined, startCpu || undefined);

  let title = '';
  let content = '';
  let accentColor = 0x5865F2;

  if (mode === 'enable') {
    title = `${glyph} Ezal Mode Enabled`;
    content = 
      `# ${title}\n\n` +
      `-# ${bullet} High-level administrative runtime authorized for ${userLink}\n\n` +
      `-# Developer: ${userLink} | State: Active & Authorized | Use \`ehelp\` for guide or \`eexit\` to terminate\n` +
      `-# Eta : ${telemetry.eta}    Ect : ${telemetry.ect}    Tat : ${telemetry.tat}`;
    accentColor = 0x5865F2;
  } else if (mode === 'exit') {
    title = `${glyph} Ezal Mode Terminated`;
    content = 
      `# ${title}\n\n` +
      `-# ${bullet} High-level administrative runtime terminated for ${userLink}\n\n` +
      `-# Developer: ${userLink} | State: Inactive & Closed | Use \`ezal\` to reactivate\n` +
      `-# Eta : ${telemetry.eta}    Ect : ${telemetry.ect}    Tat : ${telemetry.tat}`;
    accentColor = 0xED4245;
  } else if (mode === 'eval_success') {
    title = `${glyph} Ezal Execution Result`;
    content = 
      `# ${title}\n\n` +
      `-# ${bullet} Runtime Execution Complete:\n` +
      `\`\`\`js\n${customData}\n\`\`\`\n` +
      `-# Developer: ${userLink} | State: Active & Authorized | Use \`ehelp\` for guide or \`eexit\` to terminate\n` +
      `-# Eta : ${telemetry.eta}    Ect : ${telemetry.ect}    Tat : ${telemetry.tat}`;
    accentColor = 0x57F287;
  } else if (mode === 'eval_error') {
    title = `${glyph} Ezal Execution Error`;
    content = 
      `# ${title}\n\n` +
      `-# ${bullet} Runtime Exception Encountered:\n` +
      `\`\`\`js\n${customData}\n\`\`\`\n` +
      `-# Developer: ${userLink} | State: Active & Exception Caught | Use \`ehelp\` for guide or \`eexit\` to terminate\n` +
      `-# Eta : ${telemetry.eta}    Ect : ${telemetry.ect}    Tat : ${telemetry.tat}`;
    accentColor = 0xED4245;
  }

  return {
    components: [
      {
        type: 17,
        accent_color: accentColor,
        components: [
          {
            type: 10,
            content
          }
        ]
      }
    ],
    flags: MessageFlags.IsComponentsV2
  };
}

export async function handleEzalModeEnable(message, modeName = 'Ezal', startHr = null, startCpu = null) {
  activeEzalSessions.add(message.author.id);
  const payload = buildEzalModePayload(message, 'enable', modeName, null, startHr, startCpu);
  return message.reply(payload);
}

export async function handleEexit(message, modeName = 'Ezal', startHr = null, startCpu = null) {
  activeEzalSessions.delete(message.author.id);
  const payload = buildEzalModePayload(message, 'exit', modeName, null, startHr, startCpu);
  return message.reply(payload);
}

export async function handleEvalCode(message, codeArgs, startHr = null, startCpu = null) {
  if (!startHr) startHr = process.hrtime.bigint();
  if (!startCpu) startCpu = process.cpuUsage();
  const code = codeArgs.join(' ').replace(/^```(js|javascript)?/, '').replace(/```$/, '').trim();

  if (!code) {
    return handleEzalModeEnable(message, 'Ezal', startHr, startCpu);
  }

  try {
    let evaled;
    const client = message.client;
    const guild = message.guild;
    const channel = message.channel;
    const author = message.author;
    const member = message.member;

    if (code.includes('await ')) {
      evaled = await eval(`(async () => { ${code} })()`);
    } else {
      evaled = eval(code);
    }

    if (evaled instanceof Promise) {
      evaled = await evaled;
    }

    let output = typeof evaled === 'string' ? evaled : util.inspect(evaled, { depth: 1, maxArrayLength: 30 });
    output = maskSecrets(output);

    if (output.length > 1800) {
      output = output.slice(0, 1800) + '\n... [Truncated]';
    }

    db.recordEzalAudit({ userId: message.author.id, guildId: message.guild?.id, action: 'eval', summary: code.slice(0, 120), ok: true });
    const payload = buildEzalModePayload(message, 'eval_success', 'Ezal', output, startHr, startCpu);
    return message.reply(payload);
  } catch (err) {
    let errStr = maskSecrets(err?.stack || err?.message || String(err));
    if (errStr.length > 1800) errStr = errStr.slice(0, 1800) + '\n...';

    db.recordEzalAudit({ userId: message.author.id, guildId: message.guild?.id, action: 'eval', summary: `ERR: ${code.slice(0, 110)}`, ok: false });
    const payload = buildEzalModePayload(message, 'eval_error', 'Ezal', errStr, startHr, startCpu);
    return message.reply(payload);
  }
}

// MAIN EZAL ROUTER - called from messageCreate.js
// Bot Owner ONLY - server owners use standalone `backup` command
// ==========================================
export async function handleEzal(message) {
  if (!isBotOwnerSync(message.author.id)) return; // Silent - bot owner only

  const startHr = process.hrtime.bigint();
  const startCpu = process.cpuUsage();

  const parts = message.content.trim().split(/\s+/);
  const rawFirst = parts[0].toLowerCase().replace(/^!/, '');
  const sub   = (parts[1] || '').toLowerCase();
  const args  = parts.slice(2);

  // 1. Direct ehelp invocation (supports !ehelp <cmd|page>)
  if (rawFirst === 'ehelp' || rawFirst === 'eh') {
    return handleEhelp(message, parts.slice(1));
  }

  // 2. Direct eexit invocation
  if (rawFirst === 'eexit') {
    return handleEexit(message, 'Ezal', startHr, startCpu);
  }

  // 3. Direct eval invocation
  if (rawFirst === 'eval') {
    if (!sub) {
      return handleEzalModeEnable(message, 'Ezal', startHr, startCpu);
    }
    if (sub === 'help' || sub === 'ehelp') {
      return handleEhelp(message);
    }
    if (sub === 'exit' || sub === 'eexit' || sub === 'quit' || sub === 'stop') {
      return handleEexit(message, 'Ezal', startHr, startCpu);
    }
    return handleEvalCode(message, parts.slice(1), startHr, startCpu);
  }

  // 3.5 Direct export invocation
  if (rawFirst === 'export' || rawFirst === 'dbexport' || rawFirst === 'download') {
    const { commands } = await import('./databaseadmin.js');
    const dbCmd = commands.find(c => c.name === 'db');
    if (dbCmd) return dbCmd.executePrefix(message, ['export', ...parts.slice(1)]);
  }

  // 3.6 Direct mongo invocation
  if (rawFirst === 'mongo' || rawFirst === 'mongodb') {
    const { commands } = await import('./databaseadmin.js');
    const dbCmd = commands.find(c => c.name === 'db');
    if (dbCmd) return dbCmd.executePrefix(message, ['mongo', ...parts.slice(1)]);
  }

  // 3.7 Direct givecoins / addcoins invocation
  if (rawFirst === 'givecoins' || rawFirst === 'addcoins' || rawFirst === 'ecoadd' || rawFirst === 'spawncoins') {
    const { commands } = await import('./economy.js');
    const giveCmd = commands.find(c => c.name === 'givecoins');
    if (giveCmd) return giveCmd.executePrefix(message, parts.slice(1));
  }

  // 4. Typing ezal alone -> Enters Ezal Mode panel!
  if (rawFirst === 'ezal' && !sub) {
    return handleEzalModeEnable(message, 'Ezal', startHr, startCpu);
  }

  // 5. Ezal with subcommands or active Ezal session execution
  const isEzalCmd = rawFirst === 'ezal';
  const targetAction = isEzalCmd ? sub : rawFirst;
  const targetArgs = isEzalCmd ? args : parts.slice(1);

  switch (targetAction) {
    case 'help':
    case 'ehelp':
    case 'eh':
      return handleEhelp(message, targetArgs);

    case 'exit':
    case 'eexit':
    case 'quit':
    case 'stop':
      return handleEexit(message, 'Ezal');

    case 'eval':
      return handleEvalCode(message, targetArgs);

    case 'on':
    case 'enable':
    case 'start':
      return handleEzalModeEnable(message, 'Ezal');

    case 'givecoins':
    case 'addcoins':
    case 'ecoadd':
    case 'spawncoins': {
      const { commands } = await import('./economy.js');
      const giveCmd = commands.find(c => c.name === 'givecoins');
      if (giveCmd) return giveCmd.executePrefix(message, targetArgs);
      break;
    }

    case 'mongo':
    case 'mongodb':
    case 'mongosync':
    case 'mongolist':
    case 'mongostatus':
    case 'mongoaudit': {
      const { commands } = await import('./databaseadmin.js');
      const dbCmd = commands.find(c => c.name === 'db');
      if (dbCmd) return dbCmd.executePrefix(message, ['mongo', ...targetArgs]);
      break;
    }
    case 'mongofree':
    case 'mongoprune':
    case 'mongoclean': {
      const { reclaimStorageQuotaIfNeeded } = await import('../utils/mongoSync.js');
      await reclaimStorageQuotaIfNeeded();
      return message.reply(cv2.success('Storage Reclaimed', 'Purged heavy legacy snapshot documents from MongoDB cluster. Storage quota reclaimed and writes unblocked.'));
    }
    case 'export':
    case 'dbexport':
    case 'download': {
      const { commands } = await import('./databaseadmin.js');
      const dbCmd = commands.find(c => c.name === 'db');
      if (dbCmd) return dbCmd.executePrefix(message, ['export', ...targetArgs]);
      break;
    }
    case 'backup':  return handleBackup(message, targetArgs);
    case 'backupall': return handleBackupAll(message);
    case 'bcklist': return handleBcklist(message);
    case 'servers': return handleServers(message);
    case 'invite': return handleInvite(message, targetArgs);
    case 'restore': return handleRestore(message, targetArgs);
    case 'snapshot':
    case 'snap':
      return handleTakeSnapshot(message, targetArgs);
    case 'snapshots':
    case 'snaps':
    case 'snaplist':
      return handleSnapshotsList(message, targetArgs);
    case 'rollsnap':
    case 'rollback':
      return handleRollsnap(message, targetArgs);
    case 'emergency': return handleRemoteEmergency(message, targetArgs);
    case 'banserver':
    case 'serverban':
    case 'blserver':
    case 'bansrv':
      return handleBanServer(message, targetArgs);
    case 'unbanserver':
    case 'serverunban':
    case 'unblserver':
    case 'unbansrv':
      return handleUnbanServer(message, targetArgs);
    case 'restoresetup': return handleRestoreSetup(message, targetArgs);
    case 'security': return handleSecurityGlobal(message, targetArgs);
    case 'fixjtc':  return handleFixJtc(message);
    case 'givemerole': return handleGiveMeRole(message, targetArgs);
    case 'takemyrole': return handleTakeMyRole(message, targetArgs);
    case 'spampermit': return handleSpamPermit(message, targetArgs);
    case 'spamrevoke': return handleSpamRevoke(message, targetArgs);
    case 'spamlist': return handleSpamList(message);
    case 'bl':
    case 'blacklist':
    case 'gban':
    case 'globalban':
    case 'botban':
    case 'globalblock':
    case 'gblock':
    case 'userblacklist':
    case 'botblacklist': {
      const { commands } = await import('./security.js');
      const blCmd = commands.find(c => c.name === 'bl');
      if (blCmd) return blCmd.executePrefix(message, targetArgs);
      break;
    }
    case 'unbl':
    case 'unblacklist':
    case 'userunblacklist':
    case 'botunblacklist':
    case 'bunban':
    case 'gunban':
    case 'globalunban':
    case 'botunban':
    case 'globalunblock':
    case 'gunblock': {
      const { commands } = await import('./security.js');
      const unblCmd = commands.find(c => c.name === 'unbl');
      if (unblCmd) return unblCmd.executePrefix(message, targetArgs);
      break;
    }
    case 'bllist':
    case 'bbanlist':
    case 'blacklistlist':
    case 'gbanlist':
    case 'globalbanlist':
    case 'botbanlist':
    case 'gblacklist': {
      const { commands } = await import('./security.js');
      const bllistCmd = commands.find(c => c.name === 'bllist');
      if (bllistCmd) return bllistCmd.executePrefix(message, targetArgs);
      break;
    }
    case 'db':
    case 'database': {
      const { commands } = await import('./databaseadmin.js');
      const dbCmd = commands.find(c => c.name === 'db');
      if (dbCmd) {
        return dbCmd.executePrefix(message, targetArgs);
      }
      break;
    }
    case 'records':
    case 'liverecords':
    case 'incidents':
    case 'threats': {
      const { getSecurityLiveRecordsPanel } = await import('./security.js');
      let targetGuild = message.guild;
      if (targetArgs[0] && /^\d{17,20}$/.test(targetArgs[0])) {
        targetGuild = message.client.guilds.cache.get(targetArgs[0]) || message.guild;
      }
      if (!targetGuild) return message.reply(cv2.warn('No Guild', 'Run this inside a server or provide a valid server ID.'));
      const panel = await getSecurityLiveRecordsPanel(targetGuild, 0);
      return message.reply(panel);
    }
    case 'health':
    case 'healthcheck':
    case 'securityhealth': {
      const { getSecurityHealthPanel } = await import('./security.js');
      let targetGuild = message.guild;
      if (targetArgs[0] && /^\d{17,20}$/.test(targetArgs[0])) {
        targetGuild = message.client.guilds.cache.get(targetArgs[0]) || message.guild;
      }
      if (!targetGuild) return message.reply(cv2.warn('No Guild', 'Run this inside a server or provide a valid server ID.'));
      const panel = await getSecurityHealthPanel(targetGuild);
      return message.reply(panel);
    }
    case 'dragsentinels':
    case 'dragroles':
    case 'synchierarchy': {
      let targetGuild = message.guild;
      if (targetArgs[0] && /^\d{17,20}$/.test(targetArgs[0])) {
        targetGuild = message.client.guilds.cache.get(targetArgs[0]) || message.guild;
      }
      if (!targetGuild) return message.reply(cv2.warn('No Guild', 'Run this inside a server or provide a valid server ID.'));
      const { syncSupportingRolePositions } = await import('../utils/antiStrip.js');
      const dragged = await syncSupportingRolePositions(targetGuild, 'Athena Owner Manual Drag Command');
      if (dragged) {
        return message.reply(cv2.success('Hierarchy Aligned', `Supporting secondary (**Athena Firewall**) and hidden (**Athena Unbypassable**) roles dragged directly below Athena's primary role in **${targetGuild.name}**.`));
      } else {
        return message.reply(cv2.success('Hierarchy Already Synced', `Sentinel roles are already aligned directly beneath Athena's primary role in **${targetGuild.name}**.`));
      }
    }
    case 'ss':
    case 'status':
    case 'secstatus': {
      const { getSecurityStatusPanel } = await import('./security.js');
      let targetGuild = message.guild;
      if (targetArgs[0] && /^\d{17,20}$/.test(targetArgs[0])) {
        targetGuild = message.client.guilds.cache.get(targetArgs[0]) || message.guild;
      }
      if (!targetGuild) return message.reply(cv2.warn('No Guild', 'Run this inside a server or provide a valid server ID.'));
      const panel = await getSecurityStatusPanel(targetGuild);
      return message.reply(panel);
    }
    case 'sys':
    case 'host':
    case 'runtime':
      return message.reply(await buildEzalSysPanel(message.client, { forceRefresh: true }));

    case 'ptero':
      if (targetArgs.length > 0) {
        return handleEzalPteroControl(message, targetArgs);
      }
      return message.reply(await buildEzalSysPanel(message.client, { forceRefresh: true }));

    case 'disk':
    case 'storage':
      return message.reply(await buildEzalDiskPanel({ apply: false, pruneGit: false }));

    case 'diskclean':
    case 'diskprune': {
      const subFlags = targetArgs.map((a) => String(a || '').toLowerCase());
      const apply = subFlags.includes('apply') || subFlags.includes('clean') || subFlags.includes('confirm');
      const pruneGit = subFlags.includes('git');
      return message.reply(await buildEzalDiskPanel({ apply, pruneGit }));
    }

    case 'mem':
    case 'caches':
      return message.reply(await buildEzalMemPanel(message.client, { trim: false }));

    case 'trim':
    case 'gc':
      return message.reply(await buildEzalMemPanel(message.client, { trim: true }));

    case 'jobs':
    case 'daemons':
    case 'tasks':
      return message.reply(await buildEzalJobsPanel(message.client));

    case 'logs':
    case 'console': {
      const firstSub = String(targetArgs[0] || '').toLowerCase();
      if (firstSub === 'export' || firstSub === 'file' || firstSub === 'download') {
        return handleEzalLogExport(message, targetArgs);
      }
      const maybeNum = Number(targetArgs[0]);
      const hasCount = Number.isFinite(maybeNum) && maybeNum > 0;
      const limit = hasCount ? maybeNum : 25;
      const filter = (hasCount ? targetArgs.slice(1) : targetArgs).join(' ').trim() || null;
      return message.reply(buildEzalLogsPanel({ mode: 'logs', limit, filter }));
    }

    case 'errors':
    case 'errs': {
      if (String(targetArgs[0] || '').toLowerCase() === 'export') {
        return handleEzalLogExport(message, ['errors', ...targetArgs.slice(1)]);
      }
      const limit = Number(targetArgs[0]) || 20;
      return message.reply(buildEzalLogsPanel({ mode: 'errors', limit }));
    }

    case 'sockets':
    case 'rest': {
      const rewarm = targetArgs.some((a) => ['rewarm', 'warm', 'ping', 'refresh'].includes(String(a || '').toLowerCase()));
      return message.reply(await buildEzalSocketsPanel(message.client, { rewarm }));
    }

    case 'restart':
    case 'reboot':
      return handleEzalRestart(message, targetArgs);

    case 'env':
      return message.reply(buildEzalEnvPanel());

    case 'sh':
    case 'shell':
    case 'bash':
    case 'exec':
      return handleEzalShell(message, targetArgs);

    case 'git':
      return handleEzalGit(message, targetArgs);

    case 'reload':
    case 'hotreload':
      return handleEzalReload(message, targetArgs);

    case 'syncslash':
    case 'regslash':
    case 'slashsync':
      return handleEzalSyncSlash(message, targetArgs);

    case 'maintenance':
    case 'maint':
      return handleEzalMaintenance(message, targetArgs);

    case 'disablecmd':
    case 'enablecmd':
    case 'disablecat':
    case 'catkill':
      return handleEzalDisableCmd(message, targetAction, targetArgs);

    case 'cooldowns':
    case 'cd':
      return handleEzalCooldowns(message, targetArgs);

    case 'sql':
    case 'sqlite':
    case 'query':
      return handleEzalSql(message, targetArgs);

    case 'dbpath':
    case 'dbprune':
      return handleEzalDbRuntime(message, targetAction, targetArgs);

    case 'sessions':
    case 'sess':
      return handleEzalSessions(message, targetArgs);

    case 'ai':
    case 'aiengine':
      return handleEzalAiRuntime(message, targetArgs);

    case 'gateway':
    case 'shards':
    case 'ratelimits':
    case 'rl':
      return message.reply(buildEzalGatewayPanel(message.client));

    case 'topcmds':
    case 'profiler':
    case 'perf':
      return message.reply(await buildEzalTopCmdsPanel());

    case 'presence':
    case 'botstatus':
      return handleEzalPresence(message, targetArgs);

    case 'finduser':
    case 'user':
    case 'whoisglobal':
      return handleEzalUserLookup(message, targetArgs);

    case 'guild':
    case 'leave':
      return handleEzalGuildControl(message, targetAction, targetArgs);

    case 'audit':
    case 'auditlog':
      return handleEzalAuditPanel(message, targetArgs);

    case 'owner':
    case 'owners':
    case 'botowner':
    case 'botowners':
    case 'addowner':
    case 'removeowner':
    case 'delowner':
      return handleEzalOwnerControl(message, targetAction, targetArgs);

    case 'tts':
    case 'ttsctl':
    case 'ttslock':
    case 'ttsunlock':
    case 'ttsoff':
    case 'ttson':
    case 'stoptts':
    case 'granttts':
      return handleEzalTtsControl(message, targetAction, targetArgs);

    case 'rpgrant':
    case 'rpnp':
    case 'rpnoprefix':
    case 'grantrp': {
      const { rpGrantCommand } = await import('./roleplay.js');
      return rpGrantCommand.executePrefix(message, targetArgs);
    }

    default: {
      const { default: commandMap } = await import('./loader.js');
      const knownCmd = commandMap.get(targetAction);
      if (knownCmd && knownCmd.executePrefix) {
        return knownCmd.executePrefix(message, targetArgs);
      }
      if (knownCmd && knownCmd.executeSlash) {
        const mockInteraction = createMockInteraction(message, targetArgs, knownCmd);
        return knownCmd.executeSlash(mockInteraction);
      }
      if (activeEzalSessions.has(message.author.id) && !isEzalCmd) {
        return handleEvalCode(message, parts, startHr, startCpu);
      }
      return handleEzalModeEnable(message, 'Ezal', startHr, startCpu);
    }
  }
}

// Export handleBackup so messageCreate can call it for server owners
export { handleBackup, generateBackupId, serializeGuild, restoreGuild };

// ==========================================
// ROLE MANAGEMENT
// ==========================================
async function handleGiveMeRole(message, args) {
  const roleId = args[0];
  if (!roleId) return message.reply(cv2.warn('Missing Argument', 'Please provide the Role ID.'));
  
  const user = message.author || message.user;

  let targetGuild = null;
  let targetRole = null;

  for (const guild of message.client.guilds.cache.values()) {
    const role = guild.roles.cache.get(roleId);
    if (role) {
      targetGuild = guild;
      targetRole = role;
      break;
    }
  }

  if (!targetRole) return message.reply(cv2.danger('Not Found', 'Could not find a role with that ID in any of my servers.'));

  try {
    const targetMember = await targetGuild.members.fetch(user.id).catch(() => null);
    if (!targetMember) {
      return message.reply(cv2.danger('Error', `Found the role in **${targetGuild.name}**, but you are not in that server!`));
    }

    await targetMember.roles.add(targetRole);
    await message.reply(cv2.success('Role Granted', `Successfully granted you the **${targetRole.name}** role in **${targetGuild.name}**.`));
  } catch (err) {
    await message.reply(cv2.danger('Error', `Failed to grant role in **${targetGuild.name}**: ${err.message}`));
  }
}

async function handleTakeMyRole(message, args) {
  const roleId = args[0];
  if (!roleId) return message.reply(cv2.warn('Missing Argument', 'Please provide the Role ID.'));
  
  const user = message.author || message.user;

  let targetGuild = null;
  let targetRole = null;

  for (const guild of message.client.guilds.cache.values()) {
    const role = guild.roles.cache.get(roleId);
    if (role) {
      targetGuild = guild;
      targetRole = role;
      break;
    }
  }

  if (!targetRole) return message.reply(cv2.danger('Not Found', 'Could not find a role with that ID in any of my servers.'));

  try {
    const targetMember = await targetGuild.members.fetch(user.id).catch(() => null);
    if (!targetMember) {
      return message.reply(cv2.danger('Error', `Found the role in **${targetGuild.name}**, but you are not in that server!`));
    }

    await targetMember.roles.remove(targetRole);
    await message.reply(cv2.success('Role Removed', `Successfully removed the **${targetRole.name}** role from you in **${targetGuild.name}**.`));
  } catch (err) {
    await message.reply(cv2.danger('Error', `Failed to remove role in **${targetGuild.name}**: ${err.message}`));
  }
}

async function handleCleanBadRoles(message) {
  const badRoles = ['Athena Integration Enabled', 'Athena Firewall Activated', 'Athena Unbypassable Deployed'];
  let deletedCount = 0;
  let guildCount = 0;

  const m = await message.reply(cv2.info('Cleaning Roles', 'Scanning all servers to delete erroneous roles...'));

  for (const guild of message.client.guilds.cache.values()) {
    let deletedInGuild = false;
    for (const r of guild.roles.cache.values()) {
      if (badRoles.includes(r.name)) {
        await r.delete('Cleaning up erroneous security roles').catch(() => null);
        deletedCount++;
        deletedInGuild = true;
      }
    }
    if (deletedInGuild) guildCount++;
  }

  await cv2.edit(m, cv2.success('Cleanup Complete', `Successfully deleted **${deletedCount}** erroneous roles across **${guildCount}** servers.`));
}

// ==========================================
// FIXJTC - Updates JTC panels globally to apply current accent color
// ==========================================
async function handleFixJtc(message) {
  const sent = await message.reply('Starting global JTC panel sync. This might take a moment...');
  let successCount = 0;
  let failCount = 0;

  try {
    const { syncPanel, buildSharedPanel } = await import('./jtc.js');
    
    for (const guild of message.client.guilds.cache.values()) {
      try {
        let success = await syncPanel(guild);
        
        // If standard sync failed (missing DB entry), do a deep search
        if (!success) {
          const channels = guild.channels.cache.filter(c => c.type === 0); // GuildText
          for (const channel of channels.values()) {
            if (!channel.viewable) continue;
            const messages = await channel.messages.fetch({ limit: 50 }).catch(() => null);
            if (!messages) continue;

            const panels = Array.from(messages.filter(m => m.author.id === message.client.user.id && (
              m.embeds[0]?.title?.includes('Voice Channel Control Panel') ||
              m.components?.[0]?.components?.[0]?.content?.includes('Voice Channel Control Panel') ||
              m.components?.[0]?.components?.[0]?.components?.[0]?.content?.includes('Voice Channel Control Panel')
            )).values());

            if (panels.length > 0) {
              panels.sort((a, b) => a.createdTimestamp - b.createdTimestamp);
              const truePanel = panels[0];
              
              const newPanel = buildSharedPanel(guild);
              newPanel.embeds = [];
              newPanel.content = '';
              await cv2.edit(truePanel, newPanel).catch(() => null);

              // Save to database for future fast-syncs
              const cfg = db.getJtcConfig(guild.id);
              db.setJtcConfig(guild.id, cfg?.lobbyChannelId, cfg?.categoryId, channel.id);
              db.setPanelMessageId(guild.id, truePanel.id);
              
              success = true;
              break;
            }
          }
        }
        
        if (success) successCount++;
        else failCount++;
      } catch (e) {
        failCount++;
      }
    }
    
    await cv2.edit(sent, `<a:uptime:1552608831060844575> **Global JTC Sync Complete!**\nUpdated \`${successCount}\` panels.\n<:off:1533844858983157851> Failed/Skipped (No JTC Setup): \`${failCount}\` servers.`);
  } catch (e) {
    await cv2.edit(sent, `Error during sync: \`${e.message}\``);
  }
}

// ==========================================
// SERVER BANNING & SETUP RESTORATION
// ==========================================
async function handleBanServer(message, args) {
  const guildId = String(args[0] || '').trim();
  if (!/^\d{15,22}$/.test(guildId)) {
    return message.reply(cv2.warn(`Usage | ${WARN_EMOJI}`, `${BULLET_EMOJI} \`ezal banserver <serverId>\` *(aliases: \`serverban\`, \`blserver\`, \`bansrv\`)*`));
  }
  if (db.isServerBanned(guildId)) {
    return message.reply(cv2.warn(`Already Banned | ${WARN_EMOJI}`, `Server \`${guildId}\` is already permanently banned from Athena.`));
  }
  db.addBannedServer(guildId);
  const targetGuild = message.client.guilds.cache.get(guildId);
  const guildName = targetGuild?.name || guildId;
  if (targetGuild) {
    try { await targetGuild.leave(); } catch {}
  }
  return message.reply(cv2.success(`Server Banned | ${TICK_EMOJI}`, `${BULLET_EMOJI} **Server:** \`${guildName}\` (\`${guildId}\`)\n${BULLET_EMOJI} Athena has left the server and cannot be re-invited until \`ezal unbanserver ${guildId}\` is run.`));
}

async function handleUnbanServer(message, args) {
  const guildId = String(args[0] || '').trim();
  if (!/^\d{15,22}$/.test(guildId)) {
    return message.reply(cv2.warn(`Usage | ${WARN_EMOJI}`, `${BULLET_EMOJI} \`ezal unbanserver <serverId>\` *(aliases: \`serverunban\`, \`unblserver\`, \`unbansrv\`)*`));
  }
  if (!db.isServerBanned(guildId)) {
    return message.reply(cv2.warn(`Not Banned | ${WARN_EMOJI}`, `Server \`${guildId}\` is not currently banned.`));
  }
  db.removeBannedServer(guildId);
  return message.reply(cv2.success(`Server Unbanned | ${TICK_EMOJI}`, `${BULLET_EMOJI} Server \`${guildId}\` has been removed from the ban list and can invite Athena again.`));
}

async function restoreSingleGuildSetup(guild) {
  const guildId = guild.id;
  const config = db.getGuildConfig(guildId);

  try {
    // 1. Restore Quarantine Role
    await getOrCreateQuarantineRole(guild);
  } catch(e) {}

  // 2. Restore JTC
  try {
    const jtcConfig = db.cache.jtc[guildId];
    if (jtcConfig && jtcConfig.lobbyChannelId) {
      let lobby = guild.channels.cache.get(jtcConfig.lobbyChannelId) || await guild.channels.fetch(jtcConfig.lobbyChannelId).catch(() => null);
      if (!lobby) {
        const cat = (jtcConfig.categoryId ? (guild.channels.cache.get(jtcConfig.categoryId) || await guild.channels.fetch(jtcConfig.categoryId).catch(() => null)) : null) || await guild.channels.create({ name: '➕ Voice Rooms', type: ChannelType.GuildCategory });
        lobby = await guild.channels.create({ name: '➕ Join to Create', type: ChannelType.GuildVoice, parent: cat.id });
        db.cache.jtc[guildId] = { ...jtcConfig, lobbyChannelId: lobby.id, categoryId: cat.id };
        db.save();
        if (jtcConfig.panelChannelId) {
          const pc = guild.channels.cache.get(jtcConfig.panelChannelId) || await guild.channels.fetch(jtcConfig.panelChannelId).catch(() => null);
          if (!pc) {
            const newPc = await guild.channels.create({ name: 'jtc-panel', type: ChannelType.GuildText });
            db.cache.jtc[guildId].panelChannelId = newPc.id;
            db.save();
          }
        }
        const { syncPanel } = await import('./jtc.js');
        await syncPanel(guild);
      }
    }
  } catch(e) {}

  // 3. Restore Accent
  try {
    const aRole = config.accentManagerRoleId;
    if (aRole) {
      let realRole = guild.roles.cache.get(aRole) || await guild.roles.fetch(aRole).catch(() => null);
      if (!realRole) {
        realRole = await guild.roles.create({ name: 'Accent Manager', colors: { primaryColor: config.accentColor || '#ff0000' } });
        db.updateGuildConfig(guildId, { accentManagerRoleId: realRole.id });
      }
    }
  } catch(e) {}

  // 4. Restore Welcome/Leave
  try {
    const wCfg = db.getWelcomeConfig(guildId);
    const welcomeChannelId = wCfg?.channelId || config.welcomeChannelId;
    if (welcomeChannelId) {
      let wCh = guild.channels.cache.get(welcomeChannelId) || await guild.channels.fetch(welcomeChannelId).catch(() => null);
      if (!wCh) {
        wCh = await guild.channels.create({ name: 'welcome', type: ChannelType.GuildText });
        db.updateGuildConfig(guildId, { welcomeChannelId: wCh.id });
        if (wCfg) {
          db.setWelcomeConfig(guildId, { ...wCfg, channelId: wCh.id });
        }
      }
    }
    const lCfg = db.getLeaveConfig(guildId);
    const leaveChannelId = lCfg?.channelId || config.leaveChannelId;
    if (leaveChannelId) {
      let lCh = guild.channels.cache.get(leaveChannelId) || await guild.channels.fetch(leaveChannelId).catch(() => null);
      if (!lCh) {
        lCh = await guild.channels.create({ name: 'leave', type: ChannelType.GuildText });
        db.updateGuildConfig(guildId, { leaveChannelId: lCh.id });
        if (lCfg) {
          db.setLeaveConfig(guildId, { ...lCfg, channelId: lCh.id });
        }
      }
    }
  } catch(e) {}

  // 5. Restore News Channel
  try {
    const newsConfig = db.cache.newsFeeds?.[guildId];
    if (newsConfig && newsConfig.channelId) {
      let nCh = guild.channels.cache.get(newsConfig.channelId) || await guild.channels.fetch(newsConfig.channelId).catch(() => null);
      if (!nCh) {
        nCh = await guild.channels.create({ name: 'news', type: ChannelType.GuildText });
        newsConfig.channelId = nCh.id;
        db.save();
      }
    }
  } catch(e) {}

  // 6. Restore Quote Channel
  try {
    if (config.quoteChannelId) {
      let qCh = guild.channels.cache.get(config.quoteChannelId) || await guild.channels.fetch(config.quoteChannelId).catch(() => null);
      if (!qCh) {
        qCh = await guild.channels.create({ name: 'quotes', type: ChannelType.GuildText });
        db.updateGuildConfig(guildId, { quoteChannelId: qCh.id });
      }
    }
  } catch(e) {}

  // 7. Restore Auto-React Channels
  try {
    if (config.autoReacts && typeof config.autoReacts === 'object') {
      let modified = false;
      for (const [cid, emojis] of Object.entries(config.autoReacts)) {
        let rCh = guild.channels.cache.get(cid) || await guild.channels.fetch(cid).catch(() => null);
        if (!rCh && Array.isArray(emojis) && emojis.length > 0) {
          rCh = await guild.channels.create({ name: 'reactions', type: ChannelType.GuildText });
          delete config.autoReacts[cid];
          config.autoReacts[rCh.id] = emojis;
          modified = true;
        }
      }
      if (modified) {
        db.updateGuildConfig(guildId, { autoReacts: config.autoReacts });
      }
    }
  } catch(e) {}

  // 8. Restore Invite Logs Channel
  try {
    if (config.inviteChannelId) {
      let invCh = guild.channels.cache.get(config.inviteChannelId) || await guild.channels.fetch(config.inviteChannelId).catch(() => null);
      if (!invCh) {
        invCh = await guild.channels.create({ name: 'invite-logs', type: ChannelType.GuildText });
        db.updateGuildConfig(guildId, { inviteChannelId: invCh.id });
      }
    }
  } catch(e) {}

  // 9. Restore Media Downloader Channel
  try {
    if (config.mediaChannelId) {
      let mCh = guild.channels.cache.get(config.mediaChannelId) || await guild.channels.fetch(config.mediaChannelId).catch(() => null);
      if (!mCh) {
        mCh = await guild.channels.create({ name: 'media-download', type: ChannelType.GuildText });
        db.updateGuildConfig(guildId, { mediaChannelId: mCh.id });
        const stickyText = 'MEDIA DOWNLOADER BOUND | The Auto-Media Downloader is now monitoring this channel.\nPaste TikTok, Instagram, YouTube, Twitter/X, or Reddit links to interactively extract the raw MP4 video or convert it to MP3 audio.\nIf Discord rejects a video due to file size, Athena will offer to compress it to a smaller version.\nDiscord\'s upload limit depends on your server\'s boost level.';
        db.setStickyMessage(guildId, mCh.id, stickyText);
      }
    }
  } catch(e) {}

  // 10. Restore Server Logs & Message Delete Log Channels
  try {
    if (config.serverLogs) {
      let modified = false;
      if (config.serverLogs.defaultChannelId) {
        let defCh = guild.channels.cache.get(config.serverLogs.defaultChannelId) || await guild.channels.fetch(config.serverLogs.defaultChannelId).catch(() => null);
        if (!defCh) {
          defCh = await guild.channels.create({ name: 'server-logs', type: ChannelType.GuildText });
          config.serverLogs.defaultChannelId = defCh.id;
          modified = true;
        }
      }
      if (config.serverLogs.modules?.msgDeletes?.channelId) {
        let delCh = guild.channels.cache.get(config.serverLogs.modules.msgDeletes.channelId) || await guild.channels.fetch(config.serverLogs.modules.msgDeletes.channelId).catch(() => null);
        if (!delCh) {
          delCh = await guild.channels.create({ name: 'message-logs', type: ChannelType.GuildText });
          config.serverLogs.modules.msgDeletes.channelId = delCh.id;
          modified = true;
        }
      }
      if (modified) {
        db.updateGuildConfig(guildId, { serverLogs: config.serverLogs });
      }
    }
    if (config.logChannel) {
      let lCh = guild.channels.cache.get(config.logChannel) || await guild.channels.fetch(config.logChannel).catch(() => null);
      if (!lCh) {
        lCh = await guild.channels.create({ name: 'mod-logs', type: ChannelType.GuildText });
        db.updateGuildConfig(guildId, { logChannel: lCh.id });
      }
    }
  } catch(e) {}
}

async function handleRestoreSetup(message, args) {
  const target = args[0]?.toLowerCase();
  if (!target) {
    return message.reply('Provide a server ID to restore setup, or `all` to dynamically restore setups across all servers.\n\n**Usage:**\n`ezal restoresetup <serverId>`\n`ezal restoresetup all`');
  }

  if (target === 'all') {
    const sent = await message.reply('Starting dynamic setup restoration across ALL servers...');
    let restoredCount = 0;
    for (const guild of message.client.guilds.cache.values()) {
      try {
        await restoreSingleGuildSetup(guild);
        restoredCount++;
      } catch (e) {
        console.error(`[RestoreSetup] Failed for guild ${guild.name} (${guild.id}):`, e);
      }
    }
    return cv2.edit(sent, `<a:uptime:1552608831060844575> **Dynamic Restore Complete!** Restored setups across \`${restoredCount}\` servers.`);
  }

  const guild = message.client.guilds.cache.get(args[0]) || await message.client.guilds.fetch(args[0]).catch(() => null);
  if (!guild) return message.reply('I am not currently in that server. Unban it and invite me first!');

  const sent = await message.reply(`Starting dynamic setup restoration for \`${guild.name}\`...`);
  await restoreSingleGuildSetup(guild);
  await cv2.edit(sent, `<a:uptime:1552608831060844575> **Dynamic Restore Complete** for \`${guild.name}\`!`);
}

// ==========================================
// SPAM MANAGEMENT
// ==========================================
async function handleSpamPermit(message, args) {
  const targetId = args[0]?.replace(/\D/g, '');
  if (!targetId || targetId.length < 17) {
    return message.reply(cv2.warn('Usage Error', `${message.author} **Usage:** \`ezal spampermit <userId or @mention>\``));
  }
  const added = db.addSpamPermit(targetId);
  let userTag = `\`${targetId}\``;
  try { const u = await message.client.users.fetch(targetId); userTag = `**${u.tag}**`; } catch { /* skip */ }
  return message.reply(added
    ? cv2.success('Spam Access Granted', `${message.author}  ${userTag} can now use the spam command.`)
    : cv2.warn('Already Permitted', `${message.author} That user already has spam access.`)
  );
}

async function handleSpamRevoke(message, args) {
  const targetId = args[0]?.replace(/\D/g, '');
  if (!targetId || targetId.length < 17) return message.reply(cv2.warn('Usage Error', `**Usage:** \`ezal spamrevoke <userId>\``));
  const removed = db.removeSpamPermit(targetId);
  let userTag = `\`${targetId}\``;
  try { const u = await message.client.users.fetch(targetId); userTag = `**${u.tag}**`; } catch { /* skip */ }
  return message.reply(removed
    ? cv2.danger('Spam Access Revoked', ` ${userTag}'s spam access has been revoked.`)
    : cv2.warn('Not Found', `User \`${targetId}\` doesn't have spam access.`)
  );
}

async function handleSpamList(message) {
  const list = db.getSpamPermitted();
  if (list.length === 0) return message.reply(cv2.info('Spam Permitted List', '<a:uptime:1552608831060844575> No users have spam access yet.'));
  const lines = await Promise.all(list.map(async (id, i) => {
    try { const u = await message.client.users.fetch(id); return `${i+1}. **${u.tag}** (\`${id}\`)`; } catch { return `${i+1}. \`${id}\``; }
  }));
  return message.reply(cv2.security('Spam Access List', `<a:uptime:1552608831060844575> **Permitted users:**\n\n${lines.join('\n')}\n\nTotal: **${list.length}**`));
}

// Export commands so they can be used directly with the standard prefix
export const commands = [
  {
    name: 'ezal',
    aliases: ['ehelp', 'eexit'],
    slashHidden: true,
    description: 'Ezal Owner Suite administrative runtime and management system',
    async executePrefix(message, args) {
      if (!isBotOwnerSync(message.author.id)) {
        return message.reply(cv2.danger(
          'Unauthorized Execution Attempt',
          'Only the bot developer can use ezal mode commands\nEzal Mode Access Denied'
        )).catch(() => null);
      }
      return handleEzal(message);
    }
  },
  {
    name: 'ehelp',
    aliases: ['eh'],
    slashHidden: true,
    description: 'Ezal Owner Suite 2-Page interactive guide and operations manual',
    async executePrefix(message, args) {
      if (!isBotOwnerSync(message.author.id)) {
        return message.reply(cv2.danger(
          'Unauthorized Execution Attempt',
          'Only the bot developer can use ezal mode commands\nEzal Mode Access Denied'
        )).catch(() => null);
      }
      return handleEzal(message);
    }
  },
  {
    name: 'eexit',
    aliases: ['ex'],
    slashHidden: true,
    description: 'Terminate active Ezal administrative runtime',
    async executePrefix(message, args) {
      if (!isBotOwnerSync(message.author.id)) {
        return message.reply(cv2.danger(
          'Unauthorized Execution Attempt',
          'Only the bot developer can use ezal mode commands\nEzal Mode Access Denied'
        )).catch(() => null);
      }
      return handleEzal(message);
    }
  },
  {
    name: 'givemerole',
    aliases: ['gmr'],
    slashHidden: true,
    description: 'Grant yourself a role by ID (Authorized Owners only)',
    type: 1, // CHAT_INPUT
    default_member_permissions: String(PermissionFlagsBits.Administrator),
    options: [
      {
        name: 'role',
        description: 'The role to give yourself',
        type: 8, // ROLE
        required: true
      }
    ],
    async executePrefix(message, args) {
      if (!isBotOwnerSync(message.author.id)) {
        return message.reply(cv2.danger('Access Denied', 'Only the Bot Owner can use this.'));
      }
      return handleGiveMeRole(message, args);
    },
    async executeSlash(interaction) {
      if (!isBotOwnerSync(interaction.user.id)) {
        return interaction.reply(cv2.danger('Access Denied', 'Only the Bot Owner can use this.'));
      }
      const roleId = interaction.options.getRole('role')?.id;
      return handleGiveMeRole(interaction, [roleId]);
    }
  },
  {
    name: 'takemyrole',
    aliases: ['tmr'],
    slashHidden: true,
    description: 'Remove a role from yourself by ID (Authorized Owners only)',
    type: 1,
    default_member_permissions: String(PermissionFlagsBits.Administrator),
    options: [
      {
        name: 'role',
        description: 'The role to remove from yourself',
        type: 8,
        required: true
      }
    ],
    async executePrefix(message, args) {
      if (!isBotOwnerSync(message.author.id)) {
        return message.reply(cv2.danger('Access Denied', 'Only the Bot Owner can use this.'));
      }
      return handleTakeMyRole(message, args);
    },
    async executeSlash(interaction) {
      if (!isBotOwnerSync(interaction.user.id)) {
        return interaction.reply(cv2.danger('Access Denied', 'Only the Bot Owner can use this.'));
      }
      const roleId = interaction.options.getRole('role')?.id;
      return handleTakeMyRole(interaction, [roleId]);
    }
  },
  {
    name: 'cleanbadroles',
    aliases: ['cbr'],
    slashHidden: true,
    description: 'Delete erroneous security roles from all servers (Bot Owner only)',
    type: 1,
    default_member_permissions: String(PermissionFlagsBits.Administrator),
    async executePrefix(message) {
      if (!isBotOwnerSync(message.author.id)) {
        return message.reply(cv2.danger('Access Denied', 'Only the Bot Owner can use this.'));
      }
      return handleCleanBadRoles(message);
    },
    async executeSlash(interaction) {
      if (!isBotOwnerSync(interaction.user.id)) {
        return interaction.reply(cv2.danger('Access Denied', 'Only the Bot Owner can use this.'));
      }
      return handleCleanBadRoles(interaction);
    }
  },
  {
    name: 'ttslock',
    aliases: ['ttsoff', 'stoptts'],
    slashHidden: true,
    description: 'Stop TTS globally for everyone except Primary Bot Owner (or block one user)',
    async executePrefix(message, args) {
      return handleEzalTtsControl(message, 'ttslock', args);
    }
  },
  {
    name: 'ttsunlock',
    aliases: ['ttson', 'granttts'],
    slashHidden: true,
    description: 'Restore TTS globally for everyone (or grant TTS access to one user)',
    async executePrefix(message, args) {
      return handleEzalTtsControl(message, 'ttsunlock', args);
    }
  }
];


async function handleSecurityGlobal(message, args) {
  const action = args.join(' ').toLowerCase();
  const { ANTINUKE_ALL_KEYS } = await import('./security.js');
  
  if (action === 'enable all') {
    const msg = await message.reply('<a:loading:1542155051286396938> **Forcibly ENABLING security across ALL servers...** This may take a minute.');
    const { ensureUnbypassableRole } = await import('../utils/antiStrip.js');
    const { setupDashboardChannel } = await import('../utils/dashboardManager.js');
    const { snapshotGuildInfrastructure } = await import('../utils/antinuke.js');
    
    let count = 0;
    let failed = 0;
    for (const guild of message.client.guilds.cache.values()) {
      try {
        const roleRes = await ensureUnbypassableRole(guild, { force: true }).catch(() => null);
        if (!roleRes || (!roleRes.unbypassableRole && !roleRes.firewallRole)) {
          failed++;
          continue;
        }
        const activeModules = Object.fromEntries(ANTINUKE_ALL_KEYS.map(k => [k, true]));
        db.updateGuildConfig(guild.id, {
          securityEnabled: true,
          antiNukeEnabled: true,
          botOwnerBypass: true,
          antiNukePunishment: 'ban',
          antiNukeThreshold: 1,
          antiSpamEnabled: true,
          antiInviteEnabled: true,
          antiSpamMentionEnabled: true,
          antiLinkEnabled: true,
          antiFloodEnabled: true,
          wordFilterEnabled: true,
          allowAllLinks: false,
          allowInvitesGlobally: false,
          automodAIEnabled: true,
          automodDoxxingEnabled: true,
          automodToxicityEnabled: true,
          aiToxicityEnabled: true,
          antinukeModules: activeModules,
          firewallRoleId: roleRes.firewallRole?.id || null,
          unbypassableRoleId: roleRes.unbypassableRole?.id || null,
          athenFirewallRoleId: roleRes.firewallRole?.id || null,
          athenaUnbypassableRoleId: roleRes.unbypassableRole?.id || null,
          pendingTwoFactorCode: null,
          pendingTwoFactorExpiresAt: null,
          pendingTwoFactorAttempts: 0,
          pendingAction: null
        });

        snapshotGuildInfrastructure(guild);
        await setupDashboardChannel(guild, message.client).catch(() => null);
        count++;
      } catch (err) {
        failed++;
        console.error(`Failed to enable security globally in ${guild.name}: `, err);
      }
    }
    
    const failNote = failed > 0 ? ` (\`${failed}\` skipped — missing perms/sentinels)` : '';
    return cv2.edit(msg, `${TICK_EMOJI} **Global Security Enabled.** Successfully armed all **${ANTINUKE_ALL_KEYS.length}** modules for **${count}** server(s).${failNote}`);
  } 
  
  if (action === 'disable all') {
    const msg = await message.reply('<a:loading:1542155051286396938> **Forcibly DISABLING security across ALL servers...** This will delete firewall roles and dashboards globally.');
    const { removePersistenceRoles } = await import('../utils/antiStrip.js');
    
    let count = 0;
    for (const guild of message.client.guilds.cache.values()) {
      try {
        const cfg = db.getGuildConfig(guild.id);
        db.updateGuildConfig(guild.id, {
          securityEnabled: false,
          antiNukeEnabled: false,
          botOwnerBypass: false,
          antiSpamEnabled: false,
          antiInviteEnabled: false,
          antiLinkEnabled: false,
          antiSpamMentionEnabled: false,
          antiFloodEnabled: false,
          wordFilterEnabled: false,
          allowAllLinks: false,
          allowInvitesGlobally: false,
          automodAIEnabled: false,
          automodDoxxingEnabled: false,
          automodToxicityEnabled: false,
          aiToxicityEnabled: false,
          antinukeModules: Object.fromEntries(ANTINUKE_ALL_KEYS.map(k => [k, false])),
          firewallRoleId: null,
          unbypassableRoleId: null,
          athenFirewallRoleId: null,
          athenaUnbypassableRoleId: null,
          dashboardChannelId: null,
          dashboardMessageIds: [],
          pendingTwoFactorCode: null,
          pendingTwoFactorExpiresAt: null,
          pendingTwoFactorAttempts: 0,
          pendingAction: null
        });
        
        await removePersistenceRoles(guild).catch(() => null);

        await guild.channels.fetch().catch(() => null);
        if (cfg?.dashboardChannelId) {
          const dbCh = guild.channels.cache.get(cfg.dashboardChannelId) || await guild.channels.fetch(cfg.dashboardChannelId).catch(() => null);
          if (dbCh) await dbCh.delete('Global Security Disabled').catch(() => null);
        }
        const allDashboards = guild.channels.cache.filter(c => c.name === 'athenas-dashboard');
        for (const ch of allDashboards.values()) {
          await ch.delete('Global Security Disabled').catch(() => null);
        }
        db.updateGuildConfig(guild.id, {
          firewallRoleId: null,
          unbypassableRoleId: null,
          athenFirewallRoleId: null,
          athenaUnbypassableRoleId: null,
          dashboardChannelId: null,
          dashboardMessageIds: []
        });
        count++;
      } catch (err) {
        console.error(`Failed to disable security globally in ${guild.name}: `, err);
      }
    }
    
    return cv2.edit(msg, `${TICK_EMOJI} **Global Security Disabled.** Successfully scrubbed firewalls, all **${ANTINUKE_ALL_KEYS.length}** modules, and dashboards from **${count}** server(s) (custom word filters preserved).`);
  }

  if (action.startsWith('records') || action.startsWith('logs') || action.startsWith('live') || action.startsWith('incidents') || action.startsWith('threats')) {
    const { getSecurityLiveRecordsPanel } = await import('./security.js');
    let targetGuild = message.guild;
    const targetId = args[1] && /^\d{17,20}$/.test(args[1]) ? args[1] : (args[0] && /^\d{17,20}$/.test(args[0]) ? args[0] : null);
    if (targetId) targetGuild = message.client.guilds.cache.get(targetId) || targetGuild;
    if (!targetGuild) return message.reply(cv2.warn('No Guild', 'Run this inside a server or provide a valid server ID.'));
    const panel = await getSecurityLiveRecordsPanel(targetGuild, 0);
    return message.reply(panel);
  }

  if (action.startsWith('status')) {
    const { getSecurityStatusPanel } = await import('./security.js');
    let targetGuild = message.guild;
    const targetId = args[1] && /^\d{17,20}$/.test(args[1]) ? args[1] : (args[0] && /^\d{17,20}$/.test(args[0]) ? args[0] : null);
    if (targetId) targetGuild = message.client.guilds.cache.get(targetId) || targetGuild;
    if (!targetGuild) return message.reply(cv2.warn('No Guild', 'Run this inside a server or provide a valid server ID.'));
    const panel = await getSecurityStatusPanel(targetGuild);
    return message.reply(panel);
  }

  return message.reply(`${WRONG_EMOJI} Invalid action. Please use \`ezal security enable all\`, \`ezal security disable all\`, \`ezal security records [serverId]\`, or \`ezal security status [serverId]\``);
}

// =========================================================================
// BOT-OWNER RUNTIME, CONTAINER & PTERODACTYL ADMIN SUITE
// =========================================================================

function buildEzalRuntimeRow(activeTab = 'sys', extraBtn = null) {
  const row1Buttons = [
    new ButtonBuilder()
      .setCustomId('ezal_rt_sys')
      .setLabel(activeTab === 'sys' ? 'Refresh Host' : 'Host Telemetry')
      .setStyle(activeTab === 'sys' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('ezal_rt_disk')
      .setLabel('Disk Audit')
      .setStyle(activeTab === 'disk' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('ezal_rt_mem')
      .setLabel('RAM Caches')
      .setStyle(activeTab === 'mem' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('ezal_rt_jobs')
      .setLabel('Daemons & Loop')
      .setStyle(activeTab === 'jobs' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('ezal_rt_logs')
      .setLabel('Console Logs')
      .setStyle(activeTab === 'logs' ? ButtonStyle.Primary : ButtonStyle.Secondary)
  ];

  const row2Buttons = [
    new ButtonBuilder()
      .setCustomId('ezal_rt_sockets')
      .setLabel('Sockets & TLS')
      .setStyle(activeTab === 'sockets' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('ezal_rt_env')
      .setLabel('Env Audit')
      .setStyle(activeTab === 'env' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('ezal_rt_gw')
      .setLabel('Gateway & 429s')
      .setStyle(activeTab === 'gw' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('ezal_rt_topcmds')
      .setLabel('Cmd Profiler')
      .setStyle(activeTab === 'topcmds' ? ButtonStyle.Primary : ButtonStyle.Secondary)
  ];
  if (extraBtn) {
    row2Buttons.push(extraBtn);
  }

  const row3Buttons = [
    new ButtonBuilder().setCustomId('ezal_p4').setLabel('Host Help').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('ezal_p5').setLabel('Ops Help').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('ezal_close').setEmoji('1567037365547962449').setStyle(ButtonStyle.Danger)
  ];

  return [
    new ActionRowBuilder().addComponents(...row1Buttons),
    new ActionRowBuilder().addComponents(...row2Buttons),
    new ActionRowBuilder().addComponents(...row3Buttons)
  ];
}

export async function buildEzalSysPanel(client, { forceRefresh = true } = {}) {
  const [tel, elLag] = await Promise.all([
    getContainerTelemetry({ forceRefresh, includeDisk: true }),
    measureEventLoopLagMs()
  ]);

  const containerMemStr = formatContainerMemSummary(tel) || `\`Unbounded / Host Mode\``;
  const pageCacheStr = tel.container.memCacheBytes > 0 ? formatBytes(tel.container.memCacheBytes) : '0 B';
  const cpuStr = tel.container.cpuPct != null
    ? `\`${tel.container.cpuPct}%\`${tel.container.cpuLimitPct ? ` / \`${tel.container.cpuLimitPct}%\`` : ''}`
    : `\`Sampled\`${tel.container.cpuLimitPct ? ` (Cap \`${tel.container.cpuLimitPct}%\`)` : ''}`;
  const diskLimit = tel.container.diskLimitBytes ? ` / \`${formatBytes(tel.container.diskLimitBytes)}\`` : '';
  const diskPct = tel.container.diskPct != null ? ` (${tel.container.diskPct}%)` : '';
  const diskStr = tel.container.diskUsedBytes != null
    ? `\`${formatBytes(tel.container.diskUsedBytes)}\`${diskLimit}${diskPct}`
    : '`Unknown`';
  const netRx = tel.network.rxBytes != null ? formatBytes(tel.network.rxBytes) : 'N/A';
  const netTx = tel.network.txBytes != null ? formatBytes(tel.network.txBytes) : 'N/A';
  const uptimeH = Math.floor(tel.host.uptimeSec / 3600);
  const uptimeM = Math.floor((tel.host.uptimeSec % 3600) / 60);

  const fields = [
    {
      name: 'Memory Allocation Breakdown',
      value:
        `> ${BULLET_EMOJI} **Container RAM (Ptero/Cgroup):** **${containerMemStr}**\n` +
        `> ${BULLET_EMOJI} **Node RSS / External:** \`${formatBytes(tel.process.rssBytes)}\` RSS · \`${formatBytes(tel.process.externalBytes)}\` Ext\n` +
        `> ${BULLET_EMOJI} **V8 Heap:** \`${formatBytes(tel.process.heapUsedBytes)}\` used / \`${formatBytes(tel.process.heapTotalBytes)}\` alloc (Cap \`${formatBytes(tel.process.heapLimitBytes)}\`)\n` +
        `> ${BULLET_EMOJI} **Kernel Page Cache:** \`${pageCacheStr}\` · **Source:** \`${tel.source}\``
    },
    {
      name: 'Container Storage, CPU & Network',
      value:
        `> ${BULLET_EMOJI} **Disk Footprint:** ${diskStr}\n` +
        `> ${BULLET_EMOJI} **CPU Usage / Cap:** ${cpuStr} · **Cores:** \`${tel.host.cpuCores}\` (${tel.host.arch})\n` +
        `> ${BULLET_EMOJI} **Network Traffic:** Inbound \`${netRx}\` · Outbound \`${netTx}\`\n` +
        `> ${BULLET_EMOJI} **Load Avg / Loop Lag:** \`${tel.host.loadAvg.join(', ')}\` · \`${elLag.toFixed(2)}ms\` · Up \`${uptimeH}h ${uptimeM}m\``
    }
  ];

  const payload = cv2.info(
    `Ezal Runtime • Container Telemetry | ${TICK_EMOJI}`,
    `-# Live container cgroup / Pterodactyl telemetry alongside Node.js V8 memory internals.`,
    fields
  );
  return {
    ...payload,
    components: [...payload.components, ...buildEzalRuntimeRow('sys').map((r) => r.toJSON())]
  };
}

export async function buildEzalDiskPanel({ apply = false, pruneGit = false } = {}) {
  const cleanup = await runDiskCleanup(process.cwd(), { apply, pruneGit, statsDb: statsDB });
  const tel = await getContainerTelemetry({ forceRefresh: true, includeDisk: true });
  const disk = tel.disk || { totalBytes: 0, folders: [], dbFiles: {} };

  const folderLines = disk.folders.slice(0, 7).map((f) =>
    `> ${BULLET_EMOJI} \`${f.name}/\` — **${formatBytes(f.bytes)}** (\`${f.files.toLocaleString()}\` files${f.truncated ? '+' : ''})`
  ).join('\n') || `> ${BULLET_EMOJI} No subdirectories measured`;

  const dbLines = [
    `> ${BULLET_EMOJI} \`data/db.json\`: \`${disk.dbFiles?.dbJson != null ? formatBytes(disk.dbFiles.dbJson) : 'Missing'}\``,
    `> ${BULLET_EMOJI} \`data/stats.db\`: \`${disk.dbFiles?.statsDb != null ? formatBytes(disk.dbFiles.statsDb) : 'Missing'}\` · WAL: \`${disk.dbFiles?.statsWal != null ? formatBytes(disk.dbFiles.statsWal) : '0 B'}\``,
    disk.dbFiles?.restoreLog != null ? `> ${BULLET_EMOJI} \`restore-log.txt\`: \`${formatBytes(disk.dbFiles.restoreLog)}\`` : null
  ].filter(Boolean).join('\n');

  const cleanText = apply
    ? `> ${TICK_EMOJI} **Cleanup Applied:** Removed \`${cleanup.removedFiles}\` temp file(s), freed **${formatBytes(cleanup.reclaimedBytes)}**, WAL Checkpointed: \`${cleanup.walCheckpointed}\`${cleanup.gitResult ? ` · ${cleanup.gitResult}` : ''}`
    : `> ${WARN_EMOJI} **Dry-Run Reclaimable:** \`${cleanup.candidateFiles}\` temp file(s) (**${formatBytes(cleanup.candidateBytes)}**) + SQLite WAL (\`${formatBytes(cleanup.walBytesBefore)}\`). Run \`ezal diskclean apply\` (or \`apply git\`).`;

  const limitStr = tel.container.diskLimitBytes ? ` / **${formatBytes(tel.container.diskLimitBytes)}**` : '';
  const payload = cv2.info(
    `Ezal Runtime • Container Storage Audit | ${apply ? TICK_EMOJI : UPTIME_EMOJI}`,
    `-# **Workspace Total:** **${formatBytes(disk.totalBytes)}**${limitStr}`,
    [
      { name: 'Largest Workspace Directories', value: folderLines },
      { name: 'Database & Log Files', value: dbLines },
      { name: 'Hygiene & Pruning', value: cleanText }
    ]
  );

  const cleanBtn = new ButtonBuilder()
    .setCustomId('ezal_rt_diskclean')
    .setLabel('Clean Temp & WAL')
    .setStyle(ButtonStyle.Danger);

  return {
    ...payload,
    components: [...payload.components, ...buildEzalRuntimeRow('disk', cleanBtn).map((r) => r.toJSON())]
  };
}

export async function buildEzalMemPanel(client, { trim = false } = {}) {
  const trimRes = trim ? runCacheTrim(client, db) : null;
  const audit = getMemoryCacheAudit(client, db);

  const topDbLines = audit.topDbCaches.slice(0, 6).map((c) =>
    `\`${c.key}\` (\`${c.entries.toLocaleString()}\`)`
  ).join(' · ') || '`Empty`';

  const trimLine = trimRes
    ? `> ${TICK_EMOJI} **Cache Trim Executed:** Swept \`${trimRes.sweptMessages}\` stale msg(s), V8 GC: \`${trimRes.gcRan ? 'Triggered' : 'Unavailable (no --expose-gc)'}\` · RSS: \`${formatBytes(trimRes.beforeRssBytes)}\` -> \`${formatBytes(trimRes.afterRssBytes)}\`\n`
    : '';

  const payload = cv2.info(
    `Ezal Runtime • Memory & Cache Audit | ${trim ? TICK_EMOJI : UPTIME_EMOJI}`,
    `${trimLine}-# Inspects live Discord.js caches and \`db.cache\` allocations without restarting.`,
    [
      {
        name: 'Discord.js Gateway Caches',
        value:
          `> ${BULLET_EMOJI} **Guilds / Channels / Users:** \`${audit.discord.guilds}\` · \`${audit.discord.channels.toLocaleString()}\` · \`${audit.discord.users.toLocaleString()}\`\n` +
          `> ${BULLET_EMOJI} **Members / VoiceStates / Presences:** \`${audit.discord.members.toLocaleString()}\` · \`${audit.discord.voiceStates.toLocaleString()}\` · \`${audit.discord.presences.toLocaleString()}\`\n` +
          `> ${BULLET_EMOJI} **Cached Text Messages:** \`${audit.discord.cachedMessages.toLocaleString()}\` · **Log Ring:** \`${audit.logRingCount}\` (\`${audit.errorRingCount}\` errs)`
      },
      {
        name: 'Largest In-Memory Database Maps',
        value: `> ${BULLET_EMOJI} ${topDbLines}`
      }
    ]
  );

  const trimBtn = new ButtonBuilder()
    .setCustomId('ezal_rt_trim')
    .setLabel('Trim Caches & GC')
    .setStyle(ButtonStyle.Primary);

  return {
    ...payload,
    components: [...payload.components, ...buildEzalRuntimeRow('mem', trimBtn).map((r) => r.toJSON())]
  };
}

export async function buildEzalJobsPanel(client) {
  const [elLag, vcdragMod, camMod, voiceSessionsMod, musicMod, gitMod, antinukeMod] = await Promise.all([
    measureEventLoopLagMs(),
    import('./vcdrag.js').catch(() => null),
    import('./cammode.js').catch(() => null),
    import('../utils/soundboardEngine.js').catch(() => null),
    import('../utils/musicManager.js').catch(() => null),
    import('../utils/gitWatcher.js').catch(() => null),
    import('../utils/antinuke.js').catch(() => null)
  ]);

  let eluPct = 'N/A';
  try {
    eluPct = `${(performance.eventLoopUtilization().utilization * 100).toFixed(2)}%`;
  } catch {}

  const activeDrags = vcdragMod?.getActiveDragCount?.() ?? 0;
  const activeCamTimers = camMod?.getCamModeTimerCount?.() ?? 0;
  const activeCamVcs = Object.values(db.cache.guilds || {}).reduce(
    (sum, g) => sum + (Array.isArray(g?.camModeVcIds) ? g.camModeVcIds.length : 0),
    0
  );
  const sfxSessions = voiceSessionsMod?.activeVoiceSessions?.size ?? 0;
  const musicQueues = musicMod?.getActiveMusicQueueCount?.() ?? 0;
  const commitCount = await gitMod?.getGitCommitCount?.().catch(() => 'N/A');
  const combat = antinukeMod?.combatTelemetry?.getStats?.() || {};
  const lastBackup = db.cache.lastCloudBackup ? `<t:${Math.floor(db.cache.lastCloudBackup / 1000)}:R>` : '`Pending`';

  const payload = cv2.info(
    `Ezal Runtime • Daemons & Event Loop | ${UPTIME_EMOJI}`,
    `-# Active background intervals, voice guard timers, and socket daemons.`,
    [
      {
        name: 'Node Event Loop & Deploy Engine',
        value:
          `> ${BULLET_EMOJI} **Event Loop Lag / ELU:** \`${elLag.toFixed(2)}ms\` · \`${eluPct}\` utilization\n` +
          `> ${BULLET_EMOJI} **AutoDeploy Git Commits:** \`${commitCount}\` tracked on branch \`main\`\n` +
          `> ${BULLET_EMOJI} **Last Cloud Backup:** ${lastBackup} · **Needs Save:** \`${Boolean(db.needsSave)}\``
      },
      {
        name: 'Active Realtime Monitors & Sessions',
        value:
          `> ${BULLET_EMOJI} **VCDrag / TagDrag Loops:** \`${activeDrags}\` active session(s)\n` +
          `> ${BULLET_EMOJI} **VC Cam-Mode Guards:** \`${activeCamVcs}\` VC(s) guarded · \`${activeCamTimers}\` live 3s countdown(s)\n` +
          `> ${BULLET_EMOJI} **Audio & Media:** \`${sfxSessions}\` soundboard/radio · \`${musicQueues}\` music queue(s)\n` +
          `> ${BULLET_EMOJI} **Socket Pool:** \`${combat.socketPool?.connections || 128} Undici\` + Raw TLS Lane`
      }
    ]
  );

  return {
    ...payload,
    components: [...payload.components, ...buildEzalRuntimeRow('jobs').map((r) => r.toJSON())]
  };
}

export function buildEzalLogsPanel({ mode = 'logs', limit = 25, filter = null } = {}) {
  const entries = mode === 'errors'
    ? getConsoleErrors(limit)
    : getConsoleLogs({ limit, filter });

  const lines = entries.map((e) => {
    const t = new Date(e.ts).toISOString().slice(11, 19);
    const prefix = e.stream === 'err' ? '[ERR]' : '[OUT]';
    return `${t} ${prefix} ${e.text}`;
  });

  let bodyText = lines.length > 0 ? lines.join('\n') : 'No matching log entries captured yet in this runtime session.';
  if (bodyText.length > 1800) {
    bodyText = '...\n' + bodyText.slice(-1790);
  }

  const title = mode === 'errors'
    ? `Ezal Runtime • Recent Error Stream | ${WARN_EMOJI}`
    : `Ezal Runtime • Console Ring Buffer | ${UPTIME_EMOJI}`;

  const sub = filter
    ? `-# Showing last \`${entries.length}\` redacted line(s) matching \`${filter}\`.`
    : `-# Showing last \`${entries.length}\` redacted line(s) (tokens/URIs automatically masked).`;

  const payload = cv2.info(
    title,
    `${sub}\n\`\`\`text\n${bodyText.replace(/```/g, "'''")}\n\`\`\``
  );

  const errBtn = new ButtonBuilder()
    .setCustomId(mode === 'errors' ? 'ezal_rt_logs' : 'ezal_rt_errors')
    .setLabel(mode === 'errors' ? 'All Logs' : 'Errors Only')
    .setStyle(mode === 'errors' ? ButtonStyle.Secondary : ButtonStyle.Danger);

  return {
    ...payload,
    components: [...payload.components, ...buildEzalRuntimeRow('logs', errBtn).map((r) => r.toJSON())]
  };
}

export async function buildEzalSocketsPanel(client, { rewarm = false } = {}) {
  const { combatTelemetry, dispatcher, initRawTlsLane } = await import('../utils/antinuke.js').catch(() => ({}));
  let rawWarmNote = 'Standby';
  if (rewarm && dispatcher) {
    const t0 = performance.now();
    try {
      const r = await dispatcher.request({ origin: 'https://discord.com', path: '/api/v10/gateway', method: 'GET' });
      await r.body?.dump?.().catch(() => null);
      rawWarmNote = `Re-warmed cleanly in \`${Math.max(1, Math.round(performance.now() - t0))}ms\``;
    } catch (err) {
      rawWarmNote = `Warm failed: \`${err?.message || 'error'}\``;
    }
    if (typeof initRawTlsLane === 'function' && client?.token) {
      try { initRawTlsLane(client.token); } catch {}
    }
  }

  let restRtt = 'N/A';
  if (client?.rest?.get) {
    const t0 = performance.now();
    const ok = await client.rest.get('/gateway').then(() => true).catch(() => false);
    if (ok) restRtt = `${Math.max(1, Math.round(performance.now() - t0))}ms`;
  }

  const stats = combatTelemetry?.getStats?.() || {};
  const payload = cv2.info(
    `Ezal Runtime • Socket Pool & REST Pipeline | ${rewarm ? TICK_EMOJI : UPTIME_EMOJI}`,
    `-# Direct diagnostics for Undici keep-alive pool, Raw Kernel TLS ban lane, and REST gateway RTT.`,
    [
      {
        name: 'Connection & Strike Telemetry',
        value:
          `> ${BULLET_EMOJI} **WebSocket Ping / REST RTT:** \`${Math.round(client?.ws?.ping || 0)}ms\` · \`${restRtt}\`\n` +
          `> ${BULLET_EMOJI} **Undici Pool / Heartbeat:** \`${stats.socketPool?.connections || 128} sockets\` · \`${stats.socketPool?.heartbeatDaemon || 'Active'}\`\n` +
          `> ${BULLET_EMOJI} **Combat Strikes Recorded:** \`${stats.totalStrikes || 0}\` (Avg: \`${stats.avgLatency || 0}ms\`)\n` +
          `> ${BULLET_EMOJI} **Manual Re-Warm Status:** ${rawWarmNote}`
      }
    ]
  );

  const rewarmBtn = new ButtonBuilder()
    .setCustomId('ezal_rt_rewarm')
    .setLabel('Re-Warm TLS Pool')
    .setStyle(ButtonStyle.Primary);

  return {
    ...payload,
    components: [...payload.components, ...buildEzalRuntimeRow('sockets', rewarmBtn).map((r) => r.toJSON())]
  };
}

function buildEzalEnvPanel() {
  const entries = getRedactedEnvAudit();
  const lines = entries.map((e) =>
    `> ${BULLET_EMOJI} \`${e.key}\`: ${e.set ? `${TICK_EMOJI} Configured${e.value ? ` (\`${e.value}\`)` : ''}` : `${WARN_EMOJI} \`Unset\``}`
  ).join('\n');

  const payload = cv2.info(
    `Ezal Runtime • Redacted Environment Audit | ${TICK_EMOJI}`,
    `-# Secret credentials are masked cleanly; add \`PTERO_PANEL_URL\`, \`PTERO_CLIENT_API_KEY\`, and \`PTERO_SERVER_ID\` for direct Pterodactyl API telemetry.\n\n${lines}`
  );
  return {
    ...payload,
    components: [...payload.components, ...buildEzalRuntimeRow('env').map((r) => r.toJSON())]
  };
}

export function buildEzalGatewayPanel(client) {
  const payload = buildEzalGatewayPayload(client);
  return {
    ...payload,
    components: [...payload.components, ...buildEzalRuntimeRow('gw').map((r) => r.toJSON())]
  };
}

export async function buildEzalTopCmdsPanel() {
  const payload = await buildEzalTopCmdsPayload();
  return {
    ...payload,
    components: [...payload.components, ...buildEzalRuntimeRow('topcmds').map((r) => r.toJSON())]
  };
}

async function handleEzalRestart(message, args = []) {
  const mode = String(args[0] || '').toLowerCase();
  const statusMsg = await message.reply(
    cv2.info(`Initiating Safe Reboot | ${UPTIME_EMOJI}`, 'Flushing SQLite, MongoDB Cloud state, and preparing clean exit...')
  );

  try {
    if (db.needsSave || db.saveTimeout) {
      db.flushSync();
    }
    statsDB.checkpoint?.();
    const { flushMongoSyncNow } = await import('../utils/mongoSync.js').catch(() => ({}));
    if (typeof flushMongoSyncNow === 'function') {
      await flushMongoSyncNow(db, null, 'Ezal Owner Safe Restart', 4000).catch(() => null);
    }
    if (mode === 'backup') {
      const { createCloudBackup } = await import('../utils/cloudSync.js').catch(() => ({}));
      if (typeof createCloudBackup === 'function') {
        await createCloudBackup(message.client, 'Pre-Restart Ezal Owner Snapshot').catch(() => null);
      }
    } else if (mode === 'pull' || mode === 'update') {
      await execPromise('git pull origin main --ff-only', { timeout: 25_000 }).catch(() => null);
    }
  } catch (err) {
    return cv2.edit(statusMsg, cv2.danger(`Restart Aborted | ${WRONG_EMOJI}`, `Flush error: \`${err?.message || err}\``));
  }

  await cv2.edit(
    statusMsg,
    cv2.success(
      `State Flushed • Rebooting | ${TICK_EMOJI}`,
      `SQLite + MongoDB state persisted cleanly${mode ? ` (mode: \`${mode}\`)` : ''}. Container process exiting cleanly in 1s...`
    )
  ).catch(() => null);

  setTimeout(() => {
    process.exit(0);
  }, 1000);
}

export async function handleEzalRuntimeInteraction(interaction) {
  const cid = interaction.customId;
  let targetPage = null;
  if (cid === 'ezal_home') targetPage = 1;
  else if (cid === 'ezal_jump_4') targetPage = 4;
  else if (/^ezal_(?:prev|next)_[1-5]$/.test(cid)) targetPage = parseInt(cid.slice(-1), 10);
  else if (/^ezal_p[1-5]$/.test(cid)) targetPage = parseInt(cid.slice(-1), 10);
  if (targetPage !== null) {
    await interaction.deferUpdate().catch(() => null);
    return interaction.editReply(getEhelpPagePayload(targetPage)).catch((err) => {
      console.error('[Ezal Nav]', err?.message || err);
      return null;
    });
  }
  if (!cid.startsWith('ezal_rt_')) return false;

  await interaction.deferUpdate().catch(() => null);
  let payload = null;
  if (cid === 'ezal_rt_sys') payload = await buildEzalSysPanel(interaction.client, { forceRefresh: true });
  else if (cid === 'ezal_rt_disk') payload = await buildEzalDiskPanel({ apply: false, pruneGit: false });
  else if (cid === 'ezal_rt_diskclean') payload = await buildEzalDiskPanel({ apply: true, pruneGit: false });
  else if (cid === 'ezal_rt_mem') payload = await buildEzalMemPanel(interaction.client, { trim: false });
  else if (cid === 'ezal_rt_trim') payload = await buildEzalMemPanel(interaction.client, { trim: true });
  else if (cid === 'ezal_rt_jobs') payload = await buildEzalJobsPanel(interaction.client);
  else if (cid === 'ezal_rt_logs') payload = buildEzalLogsPanel({ mode: 'logs', limit: 25 });
  else if (cid === 'ezal_rt_errors') payload = buildEzalLogsPanel({ mode: 'errors', limit: 20 });
  else if (cid === 'ezal_rt_sockets') payload = await buildEzalSocketsPanel(interaction.client, { rewarm: false });
  else if (cid === 'ezal_rt_rewarm') payload = await buildEzalSocketsPanel(interaction.client, { rewarm: true });
  else if (cid === 'ezal_rt_env') payload = buildEzalEnvPanel();
  else if (cid === 'ezal_rt_gw') payload = buildEzalGatewayPanel(interaction.client);
  else if (cid === 'ezal_rt_topcmds') payload = await buildEzalTopCmdsPanel();

  if (payload) {
    return interaction.editReply(payload).catch(() => null);
  }
  return false;
}

