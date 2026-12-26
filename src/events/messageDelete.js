import { getRandomHeadingGlyph, BULLET_EMOJI, TICK_EMOJI } from '../utils/emojis.js';
import db from '../database.js';
import { logServerEvent, isServerLogModuleEnabled } from '../utils/serverLogger.js';
import { prepareDeletedMediaForMessage, injectMediaIntoCV2Components } from '../utils/deletedMediaCache.js';
import { getRecentAuditEntry, isGuildUnderAttack } from '../utils/antinuke.js';
import { AuditLogEvent, PermissionFlagsBits } from 'discord.js';
import { cleanDisplayName, formatChannelLink, formatUserLink } from '../utils/helpers.js';

export default {
  name: 'messageDelete',
  async execute(message) {
    if (!message.guild) return;

    if (message.client.ignoredDeletes && message.client.ignoredDeletes.has(message.id)) {
      message.client.ignoredDeletes.delete(message.id);
      return; // Suppress individual log because this is being bulk-logged by Purge
    }

    // Check if the deleted message was a reaction role menu
    const rrConfig = db.getReactionRoleMenu(message.id);
    if (rrConfig) {
      db.deleteReactionRoleMenu(message.id);
      console.log(`[Reaction Roles] Automatically cleaned up deleted menu: ${message.id}`);
    }

    if (message.author?.bot) return; // Don't log bot message deletions to prevent spam

    const content = message.content ? (message.content.length > 1024 ? message.content.substring(0, 1021) + '...' : message.content) : 'No text content.';
    const imageUrl = message.attachments.first()?.proxyURL || message.attachments.first()?.url || null;
    
    // Save to Sniper Cache for !snipe command
    if (!message.client.snipeCache) {
      message.client.snipeCache = new Map();
    }
    message.client.snipeCache.set(message.channel.id, {
      content: content,
      author: message.author,
      image: imageUrl,
      timestamp: Date.now()
    });

    // Detect Ghost Pings upfront (O(1))
    const authorId = message.author ? message.author.id : 'System';
    const hasUserMentions = message.mentions.users.filter(u => u.id !== authorId && !u.bot).size > 0;
    const hasRoleMentions = message.mentions.roles.size > 0;
    const hasEveryone = message.mentions.everyone;
    const isGhostPing = hasUserMentions || hasRoleMentions || hasEveryone;

    const deleteLogsActive = isServerLogModuleEnabled(message.guild.id, 'msgDeletes');
    const guildConfig = db.getGuildConfig(message.guild.id);
    const antiGhostActive = Boolean(isGhostPing && guildConfig?.antiGhostPing && message.channel && !message.author?.bot);

    // Skip expensive audit log fetches and payload construction completely if neither logging nor ghost ping defense needs it
    if (!deleteLogsActive && !antiGhostActive) return;

    const formatUser = (userOrId) => {
      if (!userOrId) return 'Unknown';
      const id = typeof userOrId === 'object' ? userOrId.id : userOrId;
      return `${formatUserLink(userOrId, message.guild)} (\`${id}\`)`;
    };

    if (antiGhostActive) {
      const pinged = [];
      if (hasUserMentions) pinged.push(...message.mentions.users.filter(u => u.id !== authorId && !u.bot).map(u => formatUser(u)));
      if (hasRoleMentions) pinged.push(...message.mentions.roles.map(r => `@${r.name}`));
      if (hasEveryone) pinged.push('@everyone / @here');

      const ghostAlert = {
        components: [
          {
            type: 17,
            components: [
              {
                type: 10,
                content: `# ${getRandomHeadingGlyph()} Ghost Ping Intercepted | <a:03_tick_circle:1565665642084827206>\n` +
                         `> -# <a:uptime:1552608831060844575> **Sender:** ${formatUserLink(message.author, message.guild)} (\`${message.author.tag || message.author.id}\`)\n` +
                         `> -# ${BULLET_EMOJI} **Target(s):** ${pinged.join(', ').substring(0, 300)}\n` +
                         `> -# ${BULLET_EMOJI} **Deleted Content:** ${content.substring(0, 350)}`
              },
              { type: 14, divider: true },
              { type: 10, content: `-# **Athena Ghost Ping Sentry \u2022 Anti-Troll Defense**` }
            ]
          }
        ],
        flags: 32768
      };
      message.channel.send(ghostAlert).catch(() => null);
    }

    if (!deleteLogsActive) return;

    let deletedBy = 'Unknown';
    let deletionReason = '';

    if (!message.author) {
      deletedBy = 'Unknown (System or Webhook)';
    } else {
      try {
        const ring = getRecentAuditEntry(message.guild.id, AuditLogEvent.MessageDelete, message.author.id);
        let deleteLog = ring && ring.executor ? {
          executor: ring.executor,
          target: { id: ring.targetId },
          createdTimestamp: ring.timestamp || 0,
          extra: ring.extra,
          reason: ring.reason
        } : null;

        if (!deleteLog && !isGuildUnderAttack(message.guild.id) && message.guild.members.me?.permissions?.has(PermissionFlagsBits.ViewAuditLog)) {
          const auditLogs = await message.guild.fetchAuditLogs({
            limit: 1,
            type: AuditLogEvent.MessageDelete,
          }).catch(() => null);
          deleteLog = auditLogs?.entries?.first() || null;
        }

        if (deleteLog) {
          const { executor, target, createdTimestamp, extra, reason } = deleteLog;
          const channelMatch = !extra?.channel?.id || extra.channel.id === message.channel.id;
          if (target && target.id === message.author.id && channelMatch && createdTimestamp > (Date.now() - 6000)) {
            if (executor?.id === message.client.user.id) {
              deletedBy = `${formatUser(executor)} (Auto-Moderation / Blacklist)`;
            } else if (executor?.bot) {
              deletedBy = `${formatUser(executor)} (Bot)`;
            } else if (executor) {
              deletedBy = `${formatUser(executor)}`;
            }
            if (reason) deletionReason = `\n-# **Reason:** ${reason}`;
          } else {
            deletedBy = `${formatUser(message.author)} (Self-Deleted)`;
          }
        } else {
          deletedBy = `${formatUser(message.author)} (Self-Deleted)`;
        }
      } catch {
        deletedBy = `${formatUser(message.author)} (Self-Deleted / Unknown)`;
      }
    }

    const title = isGhostPing ? '<a:st_Ghost:1543537892717105212> **GHOST PING DETECTED**' : '**Message Sniped**';
    const authorMention = message.author ? formatUser(message.author) : 'System';

    const innerComps = [];
    innerComps.push({ type: 10, content: `-# ${title}` });
    innerComps.push({ type: 14, divider: true });
    innerComps.push({ type: 10, content: `-# **Author:** ${authorMention}` });
    innerComps.push({ type: 10, content: `-# **Deleted By:** ${deletedBy}${deletionReason}` });

    const urlMatches = content.match(/https?:\/\/[^\s]+/gi);
    if (urlMatches && urlMatches.length > 0) {
      const uniqueUrls = [...new Set(urlMatches)].slice(0, 8);
      innerComps.push({ type: 10, content: `-# **Filtered URL(s):** ${uniqueUrls.map(u => `\`||${u}||\``).join(', ').slice(0, 1200)}` });
    }

    innerComps.push({ type: 10, content: `-# **Channel:** ${formatChannelLink(message.channel, message.guild)}` });
    innerComps.push({ type: 14, divider: true });

    const formattedContent = content
      .split('\n')
      .map(line => `-# ${line}`)
      .join('\n')
      .slice(0, 1800);
    innerComps.push({ type: 10, content: `-# **Message Content:**\n${formattedContent}` });

    if (isGhostPing) {
      const pinged = [];
      if (hasUserMentions) pinged.push(...message.mentions.users.filter(u => u.id !== authorId && !u.bot).map(u => formatUser(u)));
      if (hasRoleMentions) pinged.push(...message.mentions.roles.map(r => `@${r.name}`));
      if (hasEveryone) pinged.push('@everyone / @here');
      innerComps.push({ type: 14, divider: true });
      innerComps.push({ type: 10, content: `-# **Ghost Pinged:**\n-# ${pinged.join(', ').substring(0, 1024)}` });
    }

    const mediaBundle = await prepareDeletedMediaForMessage(message);
    if (mediaBundle?.firstVisualUrl && !imageUrl) {
      const existingSnipe = message.client.snipeCache.get(message.channel.id);
      if (existingSnipe) existingSnipe.image = mediaBundle.firstVisualUrl;
    }

    // Footer
    innerComps.push({ type: 14, divider: true });
    innerComps.push({ type: 10, content: `-# **Athena Diagnostic Logs**` });

    const payload = {
      components: [
        { type: 17, components: innerComps }
      ],
      flags: 32768
    };

    if (mediaBundle?.hasMedia) {
      injectMediaIntoCV2Components(innerComps, mediaBundle);
      if (mediaBundle.files.length > 0) {
        payload.files = mediaBundle.files;
      }
    }

    await logServerEvent(message.guild, 'msgDeletes', payload);
  }
};
