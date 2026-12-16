import { PermissionFlagsBits } from 'discord.js';
import cv2 from '../cv2.js';
import db from '../database.js';
import { formatChannelLink } from '../utils/helpers.js';
import { TICK_EMOJI, WARN_EMOJI, WRONG_EMOJI } from '../utils/emojis.js';

export const commands = [
  {
    name: 'setdeletelog',
    aliases: ['deletelog', 'msgdeletelog'],
    description: 'Set a channel to log deleted messages.',
    category: 'utility',
    permissions: [PermissionFlagsBits.Administrator],
    async executePrefix(message, args) {
      try {
        const guild = message.guild;
        const rawId = (args?.[0] || '').replace(/[^0-9]/g, '');
        const channel = message.mentions.channels.first() ||
          (rawId ? (guild.channels.cache.get(rawId) || await guild.channels.fetch(rawId).catch(() => null)) : null);
        if (!channel || !channel.isTextBased()) {
          return await message.reply(cv2.warn(`Missing Channel | ${WARN_EMOJI}`, 'Please mention or pass the ID of a valid text channel.')).catch(() => null);
        }

        const config = db.getGuildConfig(guild.id);
        const sl = config.serverLogs || { enabled: false, defaultChannelId: null, categoryId: null, modules: {} };
        if (!sl.modules || typeof sl.modules !== 'object') sl.modules = {};
        if (!sl.modules.msgDeletes || typeof sl.modules.msgDeletes !== 'object') {
          sl.modules.msgDeletes = { enabled: true, channelId: null };
        }

        sl.modules.msgDeletes.channelId = channel.id;
        sl.modules.msgDeletes.enabled = true;
        sl.enabled = true;

        db.updateGuildConfig(guild.id, { serverLogs: sl });

        const res = cv2.success(
          `Ghost Ping & Delete Logs Set | ${TICK_EMOJI}`,
          `**Ghost Pings** and **Deleted Messages** will now be routed to ${formatChannelLink(channel, guild)}.`
        );
        await message.reply(res).catch(() => null);
      } catch (error) {
        console.error('Error in setdeletelog:', error);
        await message.reply(cv2.danger(`Error | ${WRONG_EMOJI}`, `Failed to set delete log channel: ${error.message}`)).catch(() => null);
      }
    }
  }
];
