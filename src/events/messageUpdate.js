import { EmbedBuilder } from 'discord.js';
import { scanImageForScam, flaggedMessages } from '../utils/antiScam.js';
import { logToSecurityChannel, formatUserLink, formatChannelLink } from '../utils/helpers.js';
import { logServerEvent, isServerLogModuleEnabled } from '../utils/serverLogger.js';
import { precacheMessageMedia } from '../utils/deletedMediaCache.js';
import { runAutoModPipeline } from './messageCreate.js';
import db from '../database.js';
import embed from '../embed.js';

export default {
  name: 'messageUpdate',
  async execute(oldMessage, newMessage) {
    if (!newMessage?.guild) return;
    if (newMessage.partial) {
      await newMessage.fetch().catch(() => null);
    }
    if (newMessage.author?.bot || newMessage.webhookId) return;

    if ((newMessage.attachments?.size > 0 || newMessage.embeds?.length > 0) && isServerLogModuleEnabled(newMessage.guild.id, 'msgDeletes')) {
      precacheMessageMedia(newMessage, { force: true });
    }

    const contentChanged = !oldMessage.partial && oldMessage.content !== newMessage.content;
    const oldRichCount = Array.isArray(oldMessage.embeds) ? oldMessage.embeds.filter(e => e?.type === 'rich').length : 0;
    const newRichCount = Array.isArray(newMessage.embeds) ? newMessage.embeds.filter(e => e?.type === 'rich').length : 0;
    const guildConfig = db.getGuildConfig(newMessage.guild.id);

    // Block edit-to-bypass AutoMod (Invites, URLs, NSFW, Phishing, Word Filter, AI Toxicity, Big Fonts, Rich Embeds)
    if (contentChanged || newRichCount > oldRichCount) {
      if (!newMessage.member && newMessage.author?.id) {
        newMessage.member = newMessage.guild.members.cache.get(newMessage.author.id)
          || await newMessage.guild.members.fetch(newMessage.author.id).catch(() => null);
      }
      const modRes = await runAutoModPipeline(newMessage, guildConfig, { includeFloodAndFiles: false });
      if (modRes?.blocked) return;
    }

    // ==========================================
    // SERVER LOGS: Message Edit
    // ==========================================
    if (contentChanged && isServerLogModuleEnabled(newMessage.guild.id, 'msgEdits')) {
      const oldContent = oldMessage.content
        ? (oldMessage.content.length > 900 ? oldMessage.content.substring(0, 897) + '...' : oldMessage.content)
        : (oldMessage.partial ? '*Uncached before bot restart / cache sweep*' : 'No old content');
      const newContent = newMessage.content
        ? (newMessage.content.length > 900 ? newMessage.content.substring(0, 897) + '...' : newMessage.content)
        : 'No new content';
      const authorStr = newMessage.author
        ? `${formatUserLink(newMessage.member || newMessage.author, newMessage.guild)} (\`${newMessage.author.id}\`)`
        : 'Unknown Author';
      const chLink = formatChannelLink(newMessage.channel, newMessage.guild);

      const editEmbed = embed.build({
        description: `__**Message Edited |**__ <a:uptime:1552608831060844575>\n> **Author:** ${authorStr}\n> **Channel:** ${chLink}\n> [Jump to Message](${newMessage.url})\n> **Before:**\n> ${oldContent}\n> **After:**\n> ${newContent}`,
        color: '#2b2d31'
      });

      await logServerEvent(newMessage.guild, 'msgEdits', editEmbed).catch(() => null);
    }

    if (!guildConfig?.securityEnabled) return;

    const oldUrls = new Set();
    if (oldMessage.embeds?.length > 0) {
      oldMessage.embeds.forEach(e => {
        if (e.image?.url) oldUrls.add(e.image.url);
        if (e.thumbnail?.url) oldUrls.add(e.thumbnail.url);
      });
    }

    const urlsToScan = [];
    if (newMessage.embeds && newMessage.embeds.length > 0) {
      newMessage.embeds.forEach(e => {
        if (e.image?.url && !oldUrls.has(e.image.url)) urlsToScan.push(e.image.url);
        if (e.thumbnail?.url && !oldUrls.has(e.thumbnail.url)) urlsToScan.push(e.thumbnail.url);
      });
    }

    if (urlsToScan.length > 0) {
      for (const url of urlsToScan) {
        scanImageForScam(url).then(async (isScam) => {
          if (isScam && !flaggedMessages.has(newMessage.id)) {
            flaggedMessages.add(newMessage.id);

            await newMessage.delete().catch(() => null);

            const authorLink = formatUserLink(newMessage.member || newMessage.author, newMessage.guild);
            const chLink = formatChannelLink(newMessage.channel, newMessage.guild);

            // 1. Channel Warning
            const scamEmbed = new EmbedBuilder()
              .setColor('#ff0000')
              .setDescription(`<a:emoji_35:1533024049926639699> ${authorLink}, your image was flagged as a scam and removed.`);
            await newMessage.channel.send({ embeds: [scamEmbed] }).then(m => {
              const t = setTimeout(() => m.delete().catch(() => null), 5000);
              t.unref?.();
            }).catch(() => null);

            // 2. Security Channel Log
            const logEmbed = new EmbedBuilder()
              .setColor(guildConfig.accentColor || '#2b2d31')
              .setTitle('LOG: MALICIOUS SCAM IMAGE DELETED')
              .setDescription(`**User:** ${authorLink} (${newMessage.author.tag})\n**Action:** Posted a fraudulent image containing known scam keywords (Mr. Beast/Kasowin/Helawin/Crypto Casino).`)
              .addFields([{ name: 'Channel', value: chLink }])
              .setFooter({ text: 'Athena Bulletproof Security System • V1.0.0' })
              .setTimestamp();

            logToSecurityChannel(newMessage.guild, logEmbed);

            // 3. DM Server Owner
            try {
              const owner = await newMessage.guild.members.fetch(newMessage.guild.ownerId);
              if (owner) {
                const dmEmbed = new EmbedBuilder()
                  .setColor('#ff0000')
                  .setTitle('<a:emoji_35:1533024049926639699> Automated Scam Intervention')
                  .setDescription(`Hello **${owner.user.username}**,\nI have successfully intercepted and deleted a fraudulent scam image in your server **${newMessage.guild.name}**.\n\n**Offender:** ${authorLink} (\`${newMessage.author.id}\`)\n**Location:** ${chLink}\n**Detected Keywords:** Mr. Beast / Kasowin / Helawin / Crypto Casino`)
                  .setFooter({ text: 'Athena Bulletproof Security System • V1.0.0' });
                await owner.send({ embeds: [dmEmbed] }).catch(() => null);
              }
            } catch {
              // Ignore if owner can't be DMed
            }
          }
        }).catch(() => null);
      }
    }
  }
};
