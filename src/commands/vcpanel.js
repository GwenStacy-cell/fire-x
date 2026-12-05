import cv2 from '../cv2.js';
import { getRandomHeadingGlyph, BULLET_EMOJI, TICK_EMOJI, WRONG_EMOJI, WARN_EMOJI } from '../utils/emojis.js';
import { 
  ActionRowBuilder, 
  ButtonBuilder, 
  ButtonStyle, 
  EmbedBuilder, 
  ComponentType,
  StringSelectMenuBuilder,
  ContainerBuilder,
  TextDisplayBuilder,
  MessageFlags
} from 'discord.js';

import { isBotOwnerSync, isExtraOwner, isExtraOwnerOrHigher, formatUserLink, formatChannelLink } from '../utils/helpers.js';

export const commands = [
  {
    name: 'vcpanel',
    aliases: ['vcp', 'voicepanel'],
    description: 'Server Owner Voice Control Panel',
    category: 'moderation',
    async executePrefix(message, args) {
      // 1. Permission Check (Guild Owner or Bot Owner only)
      if (!isExtraOwnerOrHigher(message.author.id, message.guild)) {
        return message.reply(cv2.danger('Access Denied', 'Only the Server Owner, Bot Owner, and Extra Owners can use this panel.')).catch(()=>{});
      }

      // 2. VC Check
      const voiceChannel = message.member.voice.channel;
      if (!voiceChannel) {
        return message.reply(cv2.warn("Voice Required", "You must be connected to an active voice channel to use the Voice Control Panel."));
      }

      // 3. Build UI Function
      const generatePayload = () => {
        const currentMembers = voiceChannel.members;
        const connectedTags = currentMembers.size > 0 
          ? currentMembers.map(m => formatUserLink(m, message.guild)).join(', ') 
          : '`None`';

        const ownerLink = formatUserLink(message.guild.ownerId, message.guild);
        const channelLink = formatChannelLink(voiceChannel, message.guild);

        const container = {
          type: 17,
          components: [
            {
              type: 10,
              content: 
                `# ${getRandomHeadingGlyph()} **Server Owner Voice | Control Panel**\n` +
                `-# **Server Owner:** ${ownerLink} • **Channel:** ${channelLink}\n` +
                `-# **Connected Members (${currentMembers.size}):** ${connectedTags}`
            },
            { type: 14, divider: true },
            {
              type: 10,
              content:
                `-# **Active Voice Controls & Instant Dispatch**\n` +
                `-# Tap any button below to manage connected members, audio states, and channel privacy.`
            },
            {
              type: 1,
              components: [
                { type: 2, custom_id: 'vcp_mute_all', label: 'Mute All', style: 2 },
                { type: 2, custom_id: 'vcp_unmute_all', label: 'Unmute All', style: 2 },
                { type: 2, custom_id: 'vcp_deafen_all', label: 'Deafen All', style: 2 },
                { type: 2, custom_id: 'vcp_undeafen_all', label: 'Undeafen All', style: 2 }
              ]
            },
            {
              type: 1,
              components: [
                { type: 2, custom_id: 'vcp_mute_1', label: 'VMute 1', style: 2 },
                { type: 2, custom_id: 'vcp_unmute_1', label: 'VUnmute 1', style: 2 },
                { type: 2, custom_id: 'vcp_deafen_1', label: 'Deafen 1', style: 2 },
                { type: 2, custom_id: 'vcp_undeafen_1', label: 'Undeafen 1', style: 2 }
              ]
            },
            {
              type: 1,
              components: [
                { type: 2, custom_id: 'vcp_kick_1', label: 'VC Kick', style: 2 },
                { type: 2, custom_id: 'vcp_ban_1', label: 'VC Ban', style: 2 },
                { type: 2, custom_id: 'vcp_unban_1', label: 'VC Unban', style: 2 },
                { type: 2, custom_id: 'vcp_kick_all', label: 'Kick All', style: 2 },
                { type: 2, custom_id: 'vcp_ban_all', label: 'Ban All', style: 2 }
              ]
            },
            {
              type: 1,
              components: [
                { type: 2, custom_id: 'vcp_unban_all', label: 'Unban All', style: 2 },
                { type: 2, custom_id: 'vcp_lock', label: 'Lock VC', style: 2 },
                { type: 2, custom_id: 'vcp_unlock', label: 'Unlock VC', style: 2 },
                { type: 2, custom_id: 'vcp_hide', label: 'Hide VC', style: 2 },
                { type: 2, custom_id: 'vcp_unhide', label: 'Unhide VC', style: 2 }
              ]
            },
            { type: 14, divider: true },
            {
              type: 10,
              content: '-# Athena Prime Voice Sentinel Matrix'
            }
          ]
        };

        return { components: [container], flags: MessageFlags.IsComponentsV2 };
      };

      const panelMsg = await message.channel.send(generatePayload());

      // Live Updater for Connected Members (auto-detaches on message deletion, missing access, or idle expiry)
      let listenerTimer = null;
      const detachVoiceListener = () => {
        if (listenerTimer) {
          clearTimeout(listenerTimer);
          listenerTimer = null;
        }
        message.client.off('voiceStateUpdate', voiceUpdateListener);
      };

      const voiceUpdateListener = async (oldState, newState) => {
        if (oldState.channelId === voiceChannel.id || newState.channelId === voiceChannel.id) {
          try {
            await panelMsg.edit(generatePayload());
          } catch (err) {
            const code = err?.code;
            const status = err?.status;
            if (code === 10008 || code === 10003 || code === 50001 || status === 404 || status === 403) {
              detachVoiceListener();
            }
          }
        }
      };

      message.client.on('voiceStateUpdate', voiceUpdateListener);
      listenerTimer = setTimeout(detachVoiceListener, 60 * 60 * 1000);
      listenerTimer.unref?.();

          }
  }
];
