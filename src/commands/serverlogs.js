import { 
  PermissionFlagsBits, 
  ChannelType, 
  ActionRowBuilder, 
  ButtonBuilder, 
  ButtonStyle, 
  MessageFlags,
  EmbedBuilder
} from 'discord.js';
import db from '../database.js';
import cv2 from '../cv2.js';
import { 
  getRandomHeadingGlyph, 
  BULLET_EMOJI, 
  TICK_EMOJI, 
  WRONG_EMOJI, 
  WARN_EMOJI, 
  UPTIME_EMOJI 
} from '../utils/emojis.js';
import { formatChannelLink, formatUserLink, isExtraOwnerOrHigher } from '../utils/helpers.js';
import { buildServerLogEmbed, logServerEvent } from '../utils/serverLogger.js';
import { markRestorationQueued } from '../utils/antinuke.js';

export const LOG_MODULES = [
  { id: 'joins', name: 'Member Joins', desc: 'New member arrivals, account age, and member counts' },
  { id: 'leaves', name: 'Member Leaves', desc: 'Voluntary server departures' },
  { id: 'kicks', name: 'Member Kicks', desc: 'Moderation kicks with executor and reason' },
  { id: 'bans', name: 'Moderation & Bans', desc: 'Member bans, unbans, and security purges' },
  { id: 'msgDeletes', name: 'Message Deletes & Ghost Pings', desc: 'Deleted messages, saved attachments, and ghost pings' },
  { id: 'msgEdits', name: 'Message Edits', desc: 'Before/after diffs on edited messages' },
  { id: 'invites', name: 'Invites & Vanity', desc: 'Server invite creations, deletions, and vanity updates' },
  { id: 'channels', name: 'Channel Events', desc: 'Create, delete, update, and permission modifications' },
  { id: 'voice', name: 'Voice & VC Statuses', desc: 'Voice channel joins, leaves, moves, and VC statuses' },
  { id: 'roles', name: 'Role & Perm Events', desc: 'Role create, delete, color, and permission diffs' },
  { id: 'server', name: 'Server Identity Events', desc: 'Server name, icon, banner, and security modifications' },
  { id: 'emojis', name: 'Emoji & Stickers', desc: 'Custom emoji and sticker additions and removals' },
  { id: 'webhooks', name: 'Webhooks & Integrations', desc: 'Webhook creations, updates, and token modifications' }
];

/**
 * Automatically create the logs category and a private staff-only server-logs channel.
 */
export async function setupServerLogsChannel(guild) {
  const config = db.getGuildConfig(guild.id);
  const sl = config.serverLogs || { enabled: false, defaultChannelId: null, categoryId: null, modules: {} };

  // 1. Ensure Logs Category: Logs (Pure letters, no emojis/decorations)
  let category = sl.categoryId 
    ? guild.channels.cache.get(sl.categoryId) || await guild.channels.fetch(sl.categoryId).catch(() => null)
    : null;

  if (!category) {
    category = await guild.channels.create({
      name: 'Logs',
      type: ChannelType.GuildCategory,
      permissionOverwrites: [
        {
          id: guild.id, // @everyone
          deny: [PermissionFlagsBits.ViewChannel]
        },
        {
          id: guild.client.user.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.ManageChannels,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.EmbedLinks,
            PermissionFlagsBits.AttachFiles
          ]
        }
      ],
      reason: 'Athena Server Logs Category Deployment'
    });
    sl.categoryId = category.id;
    markRestorationQueued(category.id);
  }

  // 2. Ensure Text Channel: server-logs (Pure letters, no emojis)
  let logChannel = sl.defaultChannelId
    ? guild.channels.cache.get(sl.defaultChannelId) || await guild.channels.fetch(sl.defaultChannelId).catch(() => null)
    : null;

  if (!logChannel) {
    logChannel = await guild.channels.create({
      name: 'server-logs',
      type: ChannelType.GuildText,
      parent: category.id,
      permissionOverwrites: [
        {
          id: guild.id,
          deny: [PermissionFlagsBits.ViewChannel]
        },
        {
          id: guild.client.user.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.EmbedLinks,
            PermissionFlagsBits.AttachFiles,
            PermissionFlagsBits.ReadMessageHistory
          ]
        }
      ],
      reason: 'Athena Server Logs Channel Auto-Creation'
    });
    markRestorationQueued(logChannel.id);
  }

  if (!sl.modules || typeof sl.modules !== 'object') sl.modules = {};
  for (const modDef of LOG_MODULES) {
    if (!sl.modules[modDef.id] || typeof sl.modules[modDef.id] !== 'object') {
      sl.modules[modDef.id] = { enabled: true, channelId: null };
    }
  }
  sl.defaultChannelId = logChannel.id;
  sl.enabled = true;
  db.updateGuildConfig(guild.id, { serverLogs: sl });

  // Send initial welcome message to log channel
  const welcomeEmbed = buildServerLogEmbed({
    title: 'Server Logs System Initialized',
    color: '#5865F2',
    attributes: {
      'Status': 'Active & Operational',
      'Target Channel': formatChannelLink(logChannel, guild),
      'Category': formatChannelLink(category, guild),
      'Monitored Events': 'Channels, Voice Status, Roles, Server Settings, Emojis, Webhooks, Invites'
    },
    client: guild.client
  });
  await logChannel.send({ embeds: [welcomeEmbed] }).catch(() => null);

  return { category, logChannel, sl };
}

/**
 * Bind an existing guild channel as the server logs channel.
 */
export async function bindServerLogsChannel(guild, targetChannel) {
  if (!targetChannel || !targetChannel.isTextBased()) {
    throw new Error('Target channel must be a valid text-based channel.');
  }

  const config = db.getGuildConfig(guild.id);
  const sl = config.serverLogs || { enabled: false, defaultChannelId: null, categoryId: null, modules: {} };

  sl.defaultChannelId = targetChannel.id;
  sl.enabled = true;
  db.updateGuildConfig(guild.id, { serverLogs: sl });

  const confirmEmbed = buildServerLogEmbed({
    title: 'Server Logs Channel Bound',
    color: '#43B581',
    attributes: {
      'Status': 'Successfully Bound',
      'Target Channel': formatChannelLink(targetChannel, guild),
      'Assigned By': 'Server Owner / Extra Owner',
      'Coverage': 'All live server modifications will now route to this channel.'
    },
    client: guild.client
  });
  await targetChannel.send({ embeds: [confirmEmbed] }).catch(() => null);

  return sl;
}

/**
 * Build interactive Components V2 Server Logs panel.
 */
export function buildServerLogsPanel(guild, note = null) {
  const config = db.getGuildConfig(guild.id);
  const sl = config.serverLogs || { enabled: false, defaultChannelId: null, categoryId: null, modules: {} };

  const activeOverrideCount = LOG_MODULES.filter(m => sl.modules?.[m.id]?.enabled !== false && Boolean(sl.modules?.[m.id]?.channelId)).length;
  const isEnabled = Boolean(sl.enabled && (sl.defaultChannelId || activeOverrideCount > 0));
  const defaultChannelLink = sl.defaultChannelId 
    ? formatChannelLink(sl.defaultChannelId, guild) 
    : '`None (Not Configured)`';
  const categoryLink = sl.categoryId 
    ? formatChannelLink(sl.categoryId, guild) 
    : '`None`';

  const noteText = note ? `> **Note:** ${note}\n\n` : '';

  const modulesList = LOG_MODULES.map(m => {
    const mCfg = sl.modules?.[m.id];
    const resolvedChId = mCfg?.channelId || (sl.enabled ? sl.defaultChannelId : null);
    const isModActive = (mCfg?.enabled !== false) && Boolean(resolvedChId);
    const statusPill = isModActive ? '`Active`' : '`Disabled`';
    const overrideNote = mCfg?.channelId ? ` (${formatChannelLink(mCfg.channelId, guild)})` : '';
    return `> ${BULLET_EMOJI} **${m.name}:** ${statusPill}${overrideNote} — ${m.desc}`;
  }).join('\n');

  const activeOverrideEntry = LOG_MODULES.map(m => [m.id, sl.modules?.[m.id]])
    .find(([, mc]) => mc?.enabled !== false && Boolean(mc?.channelId));
  const testTargetChannelId = (sl.enabled && sl.defaultChannelId)
    ? sl.defaultChannelId
    : (activeOverrideEntry?.[1]?.channelId || sl.defaultChannelId || null);

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('serverlogs_btn_create')
      .setLabel('Auto-Create Channel')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('serverlogs_btn_toggle')
      .setLabel(sl.enabled ? 'Disable Logging' : 'Enable Logging')
      .setStyle(sl.enabled ? ButtonStyle.Secondary : ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId('serverlogs_btn_test')
      .setLabel('Dispatch Test Log')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(!testTargetChannelId),
    new ButtonBuilder()
      .setCustomId('serverlogs_btn_disable')
      .setLabel('Unbind Channel')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(!sl.defaultChannelId && activeOverrideCount === 0)
  );

  const container = {
    type: 17,
    components: [
      {
        type: 10,
        content: `# ${getRandomHeadingGlyph()} Server Logging Matrix | ${TICK_EMOJI}`
      },
      { type: 14, divider: true },
      {
        type: 10,
        content:
          noteText +
          `> -# ${UPTIME_EMOJI} **Master Switch:** \`${isEnabled ? 'Active & Logging' : 'Disabled'}\`\n` +
          `> -# ${BULLET_EMOJI} **Default Log Channel:** ${defaultChannelLink}\n` +
          `> -# ${BULLET_EMOJI} **Logs Category:** ${categoryLink}\n\n` +
          `> -# **__Monitored Logging Modules:__**\n` +
          modulesList +
          `\n\n> -# **__Commands & Usage:__**\n` +
          `> ${BULLET_EMOJI} \`!serverlogs setup\` — Auto-deploy \`Logs\` & \`server-logs\` for all events.\n` +
          `> ${BULLET_EMOJI} \`!serverlogs bind <#channel>\` — Bind an existing channel for all server logs.\n` +
          `> ${BULLET_EMOJI} \`!serverlogs module <name> <#channel|on|off>\` — Route or toggle any module (e.g. \`leaves\`, \`invites\`, \`msgDeletes\`).\n` +
          `> ${BULLET_EMOJI} \`!serverlogs test\` — Dispatch an immediate test verification embed.\n` +
          `> ${BULLET_EMOJI} \`!serverlogs disable\` — Toggle off or unbind logging.`
      },
      { type: 14, divider: true },
      row.toJSON(),
      { type: 14, divider: true },
      {
        type: 10,
        content: `-# **Athena Bulletproof Security Matrix • V1.0.0**`
      }
    ]
  };

  return {
    components: [container],
    flags: MessageFlags.IsComponentsV2
  };
}

/**
 * Handle button interactions for server logs panel.
 */
export async function handleServerLogsInteraction(interaction) {
  const customId = interaction.customId;
  if (!customId || !customId.startsWith('serverlogs_btn_')) return;

  const guild = interaction.guild;
  if (!guild) return;
  if (!isExtraOwnerOrHigher(interaction.user.id, guild)) {
    return interaction.reply({ ...cv2.warn(`Permission Denied | ${WARN_EMOJI}`, 'This panel is strictly restricted to Extra Owners (or Server Owner).'), ephemeral: true });
  }

  if (customId === 'serverlogs_btn_create') {
    await interaction.deferUpdate().catch(() => null);
    try {
      const { logChannel } = await setupServerLogsChannel(guild);
      return interaction.editReply(buildServerLogsPanel(guild, `Auto-created and bound ${formatChannelLink(logChannel, guild)} successfully!`));
    } catch (err) {
      console.error('[ServerLogs] Auto-setup button error:', err);
      return interaction.followUp(cv2.danger(`Setup Failed | ${WRONG_EMOJI}`, `Could not create channels: ${err.message}`));
    }
  }

  if (customId === 'serverlogs_btn_toggle') {
    await interaction.deferUpdate().catch(() => null);
    const config = db.getGuildConfig(guild.id);
    const sl = config.serverLogs || { enabled: false };
    sl.enabled = !sl.enabled;
    db.updateGuildConfig(guild.id, { serverLogs: sl });
    return interaction.editReply(buildServerLogsPanel(guild, `Master logging switch toggled to **${sl.enabled ? 'Enabled' : 'Disabled'}**.`));
  }

  if (customId === 'serverlogs_btn_test') {
    await interaction.deferUpdate().catch(() => null);
    const config = db.getGuildConfig(guild.id);
    const sl = config.serverLogs;
    const activeMod = LOG_MODULES.find(m => sl?.modules?.[m.id]?.enabled !== false && Boolean(sl?.modules?.[m.id]?.channelId));
    const targetModId = (sl?.enabled && sl?.defaultChannelId) ? 'server' : (activeMod?.id || null);
    const targetChId = targetModId === 'server' ? sl.defaultChannelId : sl?.modules?.[targetModId]?.channelId;

    if (!targetChId || !targetModId) {
      return interaction.followUp(cv2.warn(`Not Configured | ${WARN_EMOJI}`, 'No server logs channel is currently configured.'));
    }

    const testEmbed = buildServerLogEmbed({
      title: 'Server Logs Test Verification',
      color: '#43B581',
      attributes: {
        'Status': 'Verification Passed',
        'Triggered By': formatUserLink(interaction.user, guild),
        'Target Channel': formatChannelLink(targetChId, guild),
        'Module Tested': targetModId,
        'Latency': `${interaction.client.ws.ping}ms`
      },
      client: guild.client
    });

    const sent = await logServerEvent(guild, targetModId, testEmbed);
    if (!sent) {
      return interaction.followUp(cv2.danger(`Delivery Failed | ${WRONG_EMOJI}`, `Could not send test log to ${formatChannelLink(targetChId, guild)}. Verify bot permissions (\`ViewChannel\`, \`SendMessages\`, \`EmbedLinks\`).`));
    }
    return interaction.editReply(buildServerLogsPanel(guild, `Verification test log dispatched to ${formatChannelLink(targetChId, guild)}!`));
  }

  if (customId === 'serverlogs_btn_disable') {
    await interaction.deferUpdate().catch(() => null);
    const config = db.getGuildConfig(guild.id);
    const sl = config.serverLogs || {};
    sl.enabled = false;
    sl.defaultChannelId = null;
    if (sl.modules && typeof sl.modules === 'object') {
      for (const m of Object.values(sl.modules)) {
        if (m && typeof m === 'object') m.channelId = null;
      }
    }
    db.updateGuildConfig(guild.id, { serverLogs: sl });
    return interaction.editReply(buildServerLogsPanel(guild, 'Server logging system has been disabled and all log channels unbound.'));
  }
}

export const commands = [
  {
    name: 'serverlogs',
    aliases: ['slogs', 'logchannel', 'auditlogs', 'serverlog'],
    description: 'Configure automated server modification and voice status logging. [Extra Owner]',
    category: 'utility',
    permissions: [PermissionFlagsBits.Administrator],
    options: [
      {
        name: 'panel',
        description: 'Open the interactive Server Logs Control Panel',
        type: 1
      },
      {
        name: 'setup',
        description: 'Automatically create the logs category and server-logs channel',
        type: 1
      },
      {
        name: 'bind',
        description: 'Bind an existing text channel for server modification logs',
        type: 1,
        options: [
          { name: 'channel', description: 'The text channel to bind', type: 7, required: true }
        ]
      },
      {
        name: 'test',
        description: 'Dispatch a test log embed to verify delivery',
        type: 1
      },
      {
        name: 'disable',
        description: 'Disable server modification logging',
        type: 1
      }
    ],

    async executePrefix(message, args) {
      if (!isExtraOwnerOrHigher(message.author.id, message.guild)) {
        return message.reply(cv2.warn(`Permission Denied | ${WARN_EMOJI}`, 'This command is strictly restricted to Extra Owners (or Server Owner).'));
      }
      const sub = args[0]?.toLowerCase();

      // 1. Auto-Setup / Create: !serverlogs setup | !serverlogs create
      if (sub === 'setup' || sub === 'create' || sub === 'autosetup') {
        try {
          const { logChannel, category } = await setupServerLogsChannel(message.guild);
          return message.reply(cv2.success(
            `Logs Deployed | ${TICK_EMOJI}`,
            `Successfully deployed ${formatChannelLink(logChannel.id, message.guild)} under ${formatChannelLink(category.id, message.guild)}!\nAll server modifications and voice statuses are now actively tracked.`
          ));
        } catch (e) {
          return message.reply(cv2.danger(`Error | ${WRONG_EMOJI}`, `Failed to create log channel: ${e.message}`));
        }
      }

      // 2. Bind Existing Channel: !serverlogs bind #channel | !serverlogs set #channel
      if (sub === 'bind' || sub === 'set' || sub === 'channel') {
        const rawTarget = args[1] || '';
        const targetId = rawTarget.replace(/[^0-9]/g, '');
        const targetChannel = message.mentions.channels.first() ||
          (targetId ? (message.guild.channels.cache.get(targetId) || await message.guild.channels.fetch(targetId).catch(() => null)) : null);

        if (!targetChannel || !targetChannel.isTextBased()) {
          return message.reply(cv2.warn(`Usage | ${WARN_EMOJI}`, 'Please mention a text channel or pass its channel ID: `!serverlogs bind #channel`'));
        }

        try {
          await bindServerLogsChannel(message.guild, targetChannel);
          return message.reply(cv2.success(
            `Logs Bound | ${TICK_EMOJI}`,
            `Successfully bound server modification logs to ${formatChannelLink(targetChannel.id, message.guild)}!\nAll server modifications and voice statuses will now route here.`
          ));
        } catch (e) {
          return message.reply(cv2.danger(`Error | ${WRONG_EMOJI}`, e.message));
        }
      }

      // 3. Test Log: !serverlogs test
      if (sub === 'test') {
        const config = db.getGuildConfig(message.guild.id);
        const sl = config.serverLogs;
        const activeMod = LOG_MODULES.find(m => sl?.modules?.[m.id]?.enabled !== false && Boolean(sl?.modules?.[m.id]?.channelId));
        const targetModId = (sl?.enabled && sl?.defaultChannelId) ? 'server' : (activeMod?.id || null);
        const targetChId = targetModId === 'server' ? sl.defaultChannelId : sl?.modules?.[targetModId]?.channelId;

        if (!targetChId || !targetModId) {
          return message.reply(cv2.warn(`Not Configured | ${WARN_EMOJI}`, 'No server logs channel is configured. Run `!serverlogs setup` or `!serverlogs bind #channel`.'));
        }

        const testEmbed = buildServerLogEmbed({
          title: 'Server Logs Test Verification',
          color: '#43B581',
          attributes: {
            'Status': 'Verification Passed',
            'Triggered By': formatUserLink(message.author, message.guild),
            'Target Channel': formatChannelLink(targetChId, message.guild),
            'Module Tested': targetModId,
            'Latency': `${message.client.ws.ping}ms`
          },
          client: message.client
        });
        const sent = await logServerEvent(message.guild, targetModId, testEmbed);
        if (!sent) {
          return message.reply(cv2.danger(`Delivery Failed | ${WRONG_EMOJI}`, `Could not send test log to ${formatChannelLink(targetChId, message.guild)}. Check bot permissions.`));
        }
        return message.reply(cv2.success(`Test Sent | ${TICK_EMOJI}`, `Dispatched a test log embed to ${formatChannelLink(targetChId, message.guild)}.`));
      }

      // 4. Disable: !serverlogs disable | !serverlogs off
      if (sub === 'disable' || sub === 'off') {
        const config = db.getGuildConfig(message.guild.id);
        const sl = config.serverLogs || {};
        sl.enabled = false;
        db.updateGuildConfig(message.guild.id, { serverLogs: sl });
        return message.reply(cv2.success(`Logging Disabled | ${TICK_EMOJI}`, 'Server modification logging has been turned off.'));
      }

      // 5. Module Override: !serverlogs module <name> <#channel|on|off|clear>
      if (sub === 'module' || sub === 'mod') {
        const rawMod = args[1]?.toLowerCase();
        const modMatch = LOG_MODULES.find(m => m.id.toLowerCase() === rawMod);
        if (!modMatch) {
          return message.reply(cv2.warn(`Invalid Module | ${WARN_EMOJI}`, `Available modules:\n${LOG_MODULES.map(m => `\`${m.id}\``).join(', ')}`));
        }
        const optArg = args[2]?.toLowerCase();
        const mentionedCh = message.mentions.channels.first() ||
          (optArg && /^\d{17,21}$/.test(optArg.replace(/[^0-9]/g, ''))
            ? (message.guild.channels.cache.get(optArg.replace(/[^0-9]/g, '')) || await message.guild.channels.fetch(optArg.replace(/[^0-9]/g, '')).catch(() => null))
            : null);

        const config = db.getGuildConfig(message.guild.id);
        const sl = config.serverLogs || { enabled: true, defaultChannelId: null, categoryId: null, modules: {} };
        if (!sl.modules || typeof sl.modules !== 'object') sl.modules = {};
        if (!sl.modules[modMatch.id]) sl.modules[modMatch.id] = { enabled: true, channelId: null };

        if (mentionedCh && mentionedCh.isTextBased()) {
          sl.modules[modMatch.id].channelId = mentionedCh.id;
          sl.modules[modMatch.id].enabled = true;
          sl.enabled = true;
          db.updateGuildConfig(message.guild.id, { serverLogs: sl });
          return message.reply(cv2.success(`Module Channel Bound | ${TICK_EMOJI}`, `**${modMatch.name}** (\`${modMatch.id}\`) will now log to ${formatChannelLink(mentionedCh, message.guild)}.`));
        }
        if (optArg === 'on' || optArg === 'enable') {
          sl.modules[modMatch.id].enabled = true;
          db.updateGuildConfig(message.guild.id, { serverLogs: sl });
          return message.reply(cv2.success(`Module Enabled | ${TICK_EMOJI}`, `**${modMatch.name}** (\`${modMatch.id}\`) is now enabled.`));
        }
        if (optArg === 'off' || optArg === 'disable') {
          sl.modules[modMatch.id].enabled = false;
          db.updateGuildConfig(message.guild.id, { serverLogs: sl });
          return message.reply(cv2.success(`Module Disabled | ${TICK_EMOJI}`, `**${modMatch.name}** (\`${modMatch.id}\`) has been disabled.`));
        }
        if (optArg === 'clear' || optArg === 'reset') {
          sl.modules[modMatch.id].channelId = null;
          db.updateGuildConfig(message.guild.id, { serverLogs: sl });
          return message.reply(cv2.success(`Override Cleared | ${TICK_EMOJI}`, `**${modMatch.name}** (\`${modMatch.id}\`) reset to use the default server log channel.`));
        }
        return message.reply(cv2.warn(`Usage | ${WARN_EMOJI}`, `Use \`!serverlogs module ${modMatch.id} <#channel | on | off | clear>\`.`));
      }

      // Default: Display interactive panel
      return message.reply(buildServerLogsPanel(message.guild));
    },

    async executeSlash(interaction) {
      if (!isExtraOwnerOrHigher(interaction.user.id, interaction.guild)) {
        return interaction.reply({ ...cv2.warn(`Permission Denied | ${WARN_EMOJI}`, 'This command is strictly restricted to Extra Owners (or Server Owner).'), flags: MessageFlags.Ephemeral });
      }
      const sub = interaction.options.getSubcommand() || 'panel';

      if (sub === 'setup') {
        await interaction.deferReply();
        try {
          const { logChannel, category } = await setupServerLogsChannel(interaction.guild);
          return interaction.editReply(cv2.success(
            `Logs Deployed | ${TICK_EMOJI}`,
            `Successfully deployed ${formatChannelLink(logChannel.id, interaction.guild)} under ${formatChannelLink(category.id, interaction.guild)}!\nAll server modifications and voice statuses are now actively tracked.`
          ));
        } catch (e) {
          return interaction.editReply(cv2.danger(`Error | ${WRONG_EMOJI}`, `Failed to create log channel: ${e.message}`));
        }
      }

      if (sub === 'bind') {
        await interaction.deferReply();
        const targetChannel = interaction.options.getChannel('channel');
        try {
          await bindServerLogsChannel(interaction.guild, targetChannel);
          return interaction.editReply(cv2.success(
            `Logs Bound | ${TICK_EMOJI}`,
            `Successfully bound server modification logs to ${formatChannelLink(targetChannel.id, interaction.guild)}!\nAll server modifications and voice statuses will now route here.`
          ));
        } catch (e) {
          return interaction.editReply(cv2.danger(`Error | ${WRONG_EMOJI}`, e.message));
        }
      }

      if (sub === 'test') {
        await interaction.deferReply();
        const config = db.getGuildConfig(interaction.guild.id);
        const sl = config.serverLogs;
        const activeMod = LOG_MODULES.find(m => sl?.modules?.[m.id]?.enabled !== false && Boolean(sl?.modules?.[m.id]?.channelId));
        const targetModId = (sl?.enabled && sl?.defaultChannelId) ? 'server' : (activeMod?.id || null);
        const targetChId = targetModId === 'server' ? sl.defaultChannelId : sl?.modules?.[targetModId]?.channelId;

        if (!targetChId || !targetModId) {
          return interaction.editReply(cv2.warn(`Not Configured | ${WARN_EMOJI}`, 'No server logs channel is configured. Run `/serverlogs setup` or `/serverlogs bind`.'));
        }

        const testEmbed = buildServerLogEmbed({
          title: 'Server Logs Test Verification',
          color: '#43B581',
          attributes: {
            'Status': 'Verification Passed',
            'Triggered By': formatUserLink(interaction.user, interaction.guild),
            'Target Channel': formatChannelLink(targetChId, interaction.guild),
            'Module Tested': targetModId,
            'Latency': `${interaction.client.ws.ping}ms`
          },
          client: interaction.client
        });
        const sent = await logServerEvent(interaction.guild, targetModId, testEmbed);
        if (!sent) {
          return interaction.editReply(cv2.danger(`Delivery Failed | ${WRONG_EMOJI}`, `Could not send test log to ${formatChannelLink(targetChId, interaction.guild)}. Check bot permissions.`));
        }
        return interaction.editReply(cv2.success(`Test Sent | ${TICK_EMOJI}`, `Dispatched a test log embed to ${formatChannelLink(targetChId, interaction.guild)}.`));
      }

      if (sub === 'disable') {
        await interaction.deferReply();
        const config = db.getGuildConfig(interaction.guild.id);
        const sl = config.serverLogs || {};
        sl.enabled = false;
        db.updateGuildConfig(interaction.guild.id, { serverLogs: sl });
        return interaction.editReply(cv2.success(`Logging Disabled | ${TICK_EMOJI}`, 'Server modification logging has been turned off.'));
      }

      // Default: panel
      return interaction.reply(buildServerLogsPanel(interaction.guild));
    }
  }
];
