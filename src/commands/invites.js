import { PermissionFlagsBits, ChannelType } from 'discord.js';
import db from '../database.js';
import cv2 from '../cv2.js';
import { BULLET_EMOJI, TICK_EMOJI, WARN_EMOJI, WRONG_EMOJI } from '../utils/emojis.js';
import { formatChannelLink } from '../utils/helpers.js';

export const commands = [
  {
    name: 'invitesetup',
    description: 'Setup the invite tracking channel for the server',
    permissions: [PermissionFlagsBits.Administrator],
    aliases: ['setinvites', 'invitetracker'],
    options: [
      {
        name: 'channel',
        description: 'The channel to send invite logs to (leave blank to auto-create)',
        type: 7, // Channel
        channel_types: [ChannelType.GuildText, ChannelType.GuildAnnouncement],
        required: false
      }
    ],
    executePrefix: async (message, args) => {
      let targetChannel = message.mentions.channels.first() || null;
      if (!targetChannel && args[0]) {
        const rawId = args[0].replace(/[^0-9]/g, '');
        if (/^\d{15,22}$/.test(rawId)) {
          targetChannel = message.guild.channels.cache.get(rawId) ||
            await message.guild.channels.fetch(rawId).catch(() => null);
        }
        if (!targetChannel || !targetChannel.isTextBased()) {
          return message.reply(cv2.warn(`Invalid Channel | ${WARN_EMOJI}`, 'Please mention a valid text channel or pass its channel ID (or leave blank to auto-create).'));
        }
      }
      await setupInviteTracker(message.guild, message.channel, message.member, null, targetChannel, message);
    },
    executeSlash: async (interaction) => {
      const targetChannel = interaction.options.getChannel('channel');
      await setupInviteTracker(interaction.guild, interaction.channel, interaction.member, interaction, targetChannel);
    }
  },
  {
    name: 'invitedisable',
    description: 'Disable invite tracking for the server',
    permissions: [PermissionFlagsBits.Administrator],
    aliases: ['disableinvites', 'inviteoff'],
    executePrefix: async (message) => {
      const cfg = db.getGuildConfig(message.guild.id);
      const sl = cfg.serverLogs || { enabled: false, defaultChannelId: null, categoryId: null, modules: {} };
      if (!sl.modules) sl.modules = {};
      sl.modules.invites = { enabled: false, channelId: null };
      db.updateGuildConfig(message.guild.id, { inviteChannelId: null, serverLogs: sl });
      return message.reply(cv2.success(`Invite Tracker Disabled | ${TICK_EMOJI}`, 'Invite tracking and invite event logs have been turned off.'));
    },
    executeSlash: async (interaction) => {
      const cfg = db.getGuildConfig(interaction.guild.id);
      const sl = cfg.serverLogs || { enabled: false, defaultChannelId: null, categoryId: null, modules: {} };
      if (!sl.modules) sl.modules = {};
      sl.modules.invites = { enabled: false, channelId: null };
      db.updateGuildConfig(interaction.guild.id, { inviteChannelId: null, serverLogs: sl });
      return interaction.reply(cv2.success(`Invite Tracker Disabled | ${TICK_EMOJI}`, 'Invite tracking and invite event logs have been turned off.'));
    }
  }
];

async function setupInviteTracker(guild, replyChannel, member, interaction = null, targetChannel = null, sourceMessage = null) {
  const reply = async (msg) => {
    if (interaction) {
      if (interaction.deferred || interaction.replied) {
        await interaction.followUp(msg);
      } else {
        await interaction.reply(msg);
      }
    } else if (sourceMessage) {
      await sourceMessage.reply(msg);
    } else {
      await replyChannel.send(msg);
    }
  };

  try {
    let inviteChannel = targetChannel;
    const cfg = db.getGuildConfig(guild.id);

    if (!inviteChannel || !inviteChannel.isTextBased()) {
      const boundId = cfg?.inviteChannelId || cfg?.serverLogs?.modules?.invites?.channelId;
      if (boundId) {
        inviteChannel = guild.channels.cache.get(boundId) || await guild.channels.fetch(boundId).catch(() => null);
      }
      if (!inviteChannel) {
        const parentCat = cfg?.serverLogs?.categoryId
          ? (guild.channels.cache.get(cfg.serverLogs.categoryId) || await guild.channels.fetch(cfg.serverLogs.categoryId).catch(() => null))
          : null;
        const botId = guild.client?.user?.id;
        inviteChannel = await guild.channels.create({
          name: 'invite-logs',
          type: ChannelType.GuildText,
          ...(parentCat?.type === ChannelType.GuildCategory ? { parent: parentCat.id } : {}),
          permissionOverwrites: [
            {
              id: guild.roles.everyone.id,
              deny: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]
            },
            ...(botId ? [{
              id: botId,
              allow: [
                PermissionFlagsBits.SendMessages,
                PermissionFlagsBits.ViewChannel,
                PermissionFlagsBits.EmbedLinks,
                PermissionFlagsBits.AttachFiles,
                PermissionFlagsBits.ReadMessageHistory
              ]
            }] : [])
          ],
          reason: 'Setup Invite Tracking'
        });
      }
    }

    const sl = cfg.serverLogs || { enabled: false, defaultChannelId: null, categoryId: null, modules: {} };
    if (!sl.modules) sl.modules = {};
    sl.modules.invites = { enabled: true, channelId: inviteChannel.id };
    sl.enabled = true;
    db.updateGuildConfig(guild.id, { inviteChannelId: inviteChannel.id, serverLogs: sl });

    // Warm invite cache immediately so very first member join after setup detects who invited them
    if (guild.invites?.fetch) {
      const invs = await guild.invites.fetch().catch(() => null);
      if (invs && guild.client) {
        if (!guild.client.invites) guild.client.invites = new Map();
        guild.client.invites.set(guild.id, new Map(invs.map(i => [i.code, i.uses])));
      }
    }

    await reply(
      cv2.success(
        `Invite Tracker Setup Complete | ${TICK_EMOJI}`,
        `Invite tracking has been enabled and synced with Server Logs!\n\n` +
        `> ${BULLET_EMOJI} **Logs Channel:** ${formatChannelLink(inviteChannel, guild)}\n` +
        `> ${BULLET_EMOJI} **Status:** \`Active & Listening\`\n\n` +
        `Athena will now monitor joins, invite creations, and invite deletions in this channel.`
      )
    );
  } catch (err) {
    console.error('Error setting up invite tracker:', err);
    await reply(
      cv2.danger(`Failed | ${WRONG_EMOJI}`, 'I lack permissions to create the channel or modify server settings.')
    );
  }
}
