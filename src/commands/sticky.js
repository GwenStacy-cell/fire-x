import { MessageFlags, PermissionFlagsBits } from 'discord.js';
import cv2 from '../cv2.js';
import db from '../database.js';
import { BULLET_EMOJI, TICK_EMOJI, getRandomHeadingGlyph } from '../utils/emojis.js';
import { formatChannelLink, formatUserLink, isExtraOwnerOrHigher } from '../utils/helpers.js';
import {
  clearStickyDebounce,
  extractStickyPayloadFromMessage,
  invalidateChannelSticky,
  sendStickyToChannel
} from '../utils/stickyEngine.js';
import { syncStickyToMongoNow } from '../utils/mongoSync.js';

const UNSET_ACTIONS = new Set(['remove', 'unset', 'clear', 'off', 'delete', 'disable', 'stop']);
const STATUS_ACTIONS = new Set(['status', 'info', 'list', 'view', 'help']);
const MSG_LINK_RE = /^https?:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/channels\/(\d{17,20})\/(\d{17,20})\/(\d{17,20})(?:\/)?$/i;
const SNOWFLAKE_RE = /^\d{17,20}$/;
const CHANNEL_TOKEN_RE = /^(?:<#(\d{17,20})>|(\d{17,20}))$/;

export function hasStickyManageAccess(member, guild) {
  if (!member || !guild) return false;
  if (member.permissions?.has?.(PermissionFlagsBits.ManageMessages)) return true;
  if (member.permissions?.has?.(PermissionFlagsBits.Administrator)) return true;
  return isExtraOwnerOrHigher(member.id || member.user?.id, guild);
}

async function resolveGuildChannelByToken(guild, token, fallbackChannel = null) {
  if (!token || !guild) return fallbackChannel;
  const match = String(token).trim().match(CHANNEL_TOKEN_RE);
  if (!match) return null;
  const channelId = match[1] || match[2];
  const ch = guild.channels.cache.get(channelId) || await guild.channels.fetch(channelId).catch(() => null);
  if (!ch || typeof ch.send !== 'function') return null;
  return ch;
}

function parseMessageReferenceToken(token) {
  if (!token) return null;
  const trimmed = String(token).trim();
  const linkMatch = trimmed.match(MSG_LINK_RE);
  if (linkMatch) {
    return { guildId: linkMatch[1], channelId: linkMatch[2], messageId: linkMatch[3], isLink: true };
  }
  if (SNOWFLAKE_RE.test(trimmed)) {
    return { guildId: null, channelId: null, messageId: trimmed, isLink: false };
  }
  return null;
}

function describeStickyMode(stickyData) {
  if (!stickyData) return 'None';
  if (stickyData.mode === 'payload' && stickyData.payload) {
    if (stickyData.payload.isV2) return 'Components V2 Interactive UI';
    if (stickyData.payload.embeds?.length > 0 && stickyData.payload.components?.length > 0) return 'Embed + Button UI';
    if (stickyData.payload.embeds?.length > 0) return 'Embed UI';
    if (stickyData.payload.components?.length > 0) return 'Button / Select UI';
    if (stickyData.payload.attachments?.length > 0) return 'Media / Attachment';
    return 'Cloned Message';
  }
  return 'Text Card';
}

async function safeDeleteStickyMessage(channel, messageId) {
  if (!channel?.messages?.delete || !messageId) return;
  if (channel.client?.ignoredDeletes) {
    channel.client.ignoredDeletes.add(messageId);
    setTimeout(() => channel.client?.ignoredDeletes?.delete(messageId), 15_000).unref?.();
  }
  await channel.messages.delete(messageId).catch(() => null);
}

export async function unsetStickyForChannel(guild, channel, actorUser, options = {}) {
  if (!guild?.id || !channel?.id) {
    return cv2.danger('Invalid Channel', `${BULLET_EMOJI} Could not resolve target channel.`);
  }
  invalidateChannelSticky(channel.id);
  const existing = db.getStickyMessage(guild.id, channel.id);
  const removed = db.removeStickyMessage(guild.id, channel.id);
  db.flushSync?.();
  await syncStickyToMongoNow(db, guild.id).catch(() => null);

  if (!removed) {
    const otherStickies = db.getGuildStickyMessages(guild.id);
    const otherHint = otherStickies.length > 0
      ? `\n${BULLET_EMOJI} **Note:** ${otherStickies.length} sticky configuration(s) remain active in other channel(s) — run \`!sticky status\` to view or \`!unsticky all\` to clear all.`
      : '';
    return cv2.info(
      'No Sticky Active',
      `${BULLET_EMOJI} There is no active sticky message configured in ${formatChannelLink(channel, guild)}.${otherHint}\n` +
      `${BULLET_EMOJI} Reply to any UI/message with \`!sticky set\` or pass \`!sticky set <msgId/link>\` to pin one at the bottom.`
    );
  }

  if (existing?.lastMessageId) {
    await safeDeleteStickyMessage(channel, existing.lastMessageId);
  }
  if (options?.repliedMessageId && options.repliedMessageId !== existing?.lastMessageId) {
    const repliedMsg = await channel.messages?.fetch?.(options.repliedMessageId).catch(() => null);
    if (repliedMsg && repliedMsg.author?.id === guild.client?.user?.id) {
      await safeDeleteStickyMessage(channel, repliedMsg.id);
    }
  }

  const actorLine = actorUser ? `\n${BULLET_EMOJI} **Removed By:** ${formatUserLink(actorUser, guild)}` : '';
  return cv2.success(
    'Sticky Unset',
    `${BULLET_EMOJI} Sticky **${describeStickyMode(existing)}** has been permanently unset and cleaned up in ${formatChannelLink(channel, guild)}.${actorLine}`
  );
}

export async function unsetAllStickiesForGuild(guild, actorUser) {
  if (!guild?.id) {
    return cv2.danger('Invalid Server', `${BULLET_EMOJI} Could not resolve target server.`);
  }
  const existingStickies = db.getGuildStickyMessages(guild.id);
  for (const { channelId } of existingStickies) {
    invalidateChannelSticky(channelId);
  }
  const removedList = db.clearGuildStickyMessages ? db.clearGuildStickyMessages(guild.id) : [];
  db.flushSync?.();
  await syncStickyToMongoNow(db, guild.id).catch(() => null);

  if (!removedList || removedList.length === 0) {
    return cv2.info(
      'No Stickies Active',
      `${BULLET_EMOJI} There are no active sticky messages configured anywhere in this server.`
    );
  }

  for (const { channelId, data } of removedList) {
    if (!data?.lastMessageId) continue;
    const ch = guild.channels.cache.get(channelId) || await guild.channels.fetch(channelId).catch(() => null);
    if (ch) {
      await safeDeleteStickyMessage(ch, data.lastMessageId);
    }
  }

  const actorLine = actorUser ? `\n${BULLET_EMOJI} **Cleared By:** ${formatUserLink(actorUser, guild)}` : '';
  return cv2.success(
    'All Stickies Cleared',
    `${BULLET_EMOJI} Permanently removed **${removedList.length}** sticky configuration(s) across the server and synced database state.${actorLine}`
  );
}

export function buildStickyStatusPayload(guild, channel) {
  const currentSticky = db.getStickyMessage(guild.id, channel.id);
  const allStickies = db.getGuildStickyMessages(guild.id);
  const glyph = getRandomHeadingGlyph();

  const currentDetails = currentSticky
    ? `${BULLET_EMOJI} **Channel:** ${formatChannelLink(channel, guild)}\n` +
      `${BULLET_EMOJI} **Mode:** \`${describeStickyMode(currentSticky)}\`\n` +
      `${BULLET_EMOJI} **Preview:** \`${currentSticky.previewTitle || String(currentSticky.content || '').slice(0, 60) || 'Custom UI'}\``
    : `${BULLET_EMOJI} **Channel:** ${formatChannelLink(channel, guild)}\n` +
      `${BULLET_EMOJI} **Status:** \`No active sticky in this channel\``;

  const guildListLines = allStickies.length > 0
    ? allStickies.slice(0, 12).map(({ channelId, data }) => {
        const ch = guild.channels.cache.get(channelId);
        const chLabel = ch ? formatChannelLink(ch, guild) : `\`Deleted (${channelId})\``;
        const label = data.previewTitle || (data.mode === 'payload' ? 'UI Panel' : 'Text Sticky');
        return `${BULLET_EMOJI} ${chLabel} — \`${describeStickyMode(data)}\` (\`${label.slice(0, 35)}\`)`;
      }).join('\n')
    : `${BULLET_EMOJI} No sticky messages configured anywhere in this server.`;

  const inner = [
    {
      type: 10,
      content: `# ${glyph} **Sticky UI & Message Manager**\n` +
        `${BULLET_EMOJI} Keep any **Components V2 UI panel** (like \`!vcpanel\`), **embed card**, **button menu**, or **text notice** pinned at the bottom of a channel.`
    },
    { type: 14, divider: true },
    { type: 10, content: `-# **Current Channel State**\n${currentDetails}` },
    { type: 14, divider: true },
    { type: 10, content: `-# **Server Active Stickies (${allStickies.length})**\n${guildListLines}` },
    { type: 14, divider: true },
    {
      type: 10,
      content:
        `-# **Commands**\n` +
        `${BULLET_EMOJI} \`!sticky set\` *(reply to ANY UI/message)* — Clone that exact UI & buttons as sticky\n` +
        `${BULLET_EMOJI} \`!sticky set <msgId | msgLink> [#channel]\` — Clone a UI by message ID or Discord link\n` +
        `${BULLET_EMOJI} \`!sticky set <Title | Message>\` — Create a custom CV2 sticky card\n` +
        `${BULLET_EMOJI} \`!sticky unset [#channel]\` / \`!unsticky [all]\` — Remove & clean up sticky UIs\n` +
        `${BULLET_EMOJI} \`!sticky repost [#channel]\` — Push the active sticky back to the bottom`
    }
  ];

  if (currentSticky) {
    inner.push({
      type: 1,
      components: [
        { type: 2, custom_id: `sticky_btn:repost:${channel.id}`, label: 'Repost Now', style: 1 },
        { type: 2, custom_id: `sticky_btn:unset:${channel.id}`, label: 'Unset Sticky', style: 4 }
      ]
    });
  }

  inner.push({ type: 14, divider: true });
  inner.push({ type: 10, content: '-# **Athena Sticky UI System**' });

  return {
    components: [{ type: 17, accent_color: 0x5865F2, components: inner }],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [] }
  };
}

function buildStickySetConfirmation(guild, channel, previewTitle, modeLabel, actorUser) {
  const glyph = getRandomHeadingGlyph();
  return {
    components: [{
      type: 17,
      accent_color: 0x00E676,
      components: [
        {
          type: 10,
          content: `# ${glyph} **Sticky UI Bound | ${TICK_EMOJI}**`
        },
        { type: 14, divider: true },
        {
          type: 10,
          content:
            `${BULLET_EMOJI} **Channel:** ${formatChannelLink(channel, guild)}\n` +
            `${BULLET_EMOJI} **Type:** \`${modeLabel}\`\n` +
            `${BULLET_EMOJI} **Captured:** \`${previewTitle}\`\n` +
            `${BULLET_EMOJI} **Configured By:** ${formatUserLink(actorUser, guild)}\n` +
            `${BULLET_EMOJI} Use \`!sticky unset\` (or click **Unset Sticky** below) anytime to remove it.`
        },
        {
          type: 1,
          components: [
            { type: 2, custom_id: `sticky_btn:repost:${channel.id}`, label: 'Repost Now', style: 2 },
            { type: 2, custom_id: `sticky_btn:unset:${channel.id}`, label: 'Unset Sticky', style: 4 }
          ]
        }
      ]
    }],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [] }
  };
}

async function fetchSourceMessage(guild, sourceRef, fallbackChannel) {
  if (!sourceRef) return null;
  if (sourceRef.guildId && sourceRef.guildId !== guild.id) {
    return { crossGuildError: true };
  }
  const chId = sourceRef.channelId || fallbackChannel.id;
  const ch = guild.channels.cache.get(chId) || await guild.channels.fetch(chId).catch(() => null);
  if (!ch || typeof ch.messages?.fetch !== 'function') return null;
  const msg = await ch.messages.fetch(sourceRef.messageId).catch(() => null);
  return msg ? { message: msg } : null;
}

export const commands = [
  {
    name: 'sticky',
    slashHidden: true,
    category: 'utilities',
    description: 'Set any UI card, embed, or message as a channel sticky and unset anytime.',
    aliases: ['stick'],
    async executePrefix(message, args) {
      if (!message.guild || !message.channel) return;
      if (!hasStickyManageAccess(message.member, message.guild)) {
        return message.reply(cv2.danger(
          'Permission Denied',
          `${BULLET_EMOJI} ${formatUserLink(message.author, message.guild)}, you need **Manage Messages** permissions to manage sticky messages.`
        ));
      }

      const rawFirst = args[0]?.toLowerCase() || '';
      const hasReplyRef = Boolean(message.reference?.messageId);

      // Bare `!sticky` when replying directly to a message clones that UI immediately; otherwise opens status panel
      if (args.length === 0) {
        if (!hasReplyRef) {
          return message.reply(buildStickyStatusPayload(message.guild, message.channel));
        }
      } else if (STATUS_ACTIONS.has(rawFirst)) {
        const targetCh = await resolveGuildChannelByToken(message.guild, args[1], message.channel) || message.channel;
        return message.reply(buildStickyStatusPayload(message.guild, targetCh));
      } else if (UNSET_ACTIONS.has(rawFirst)) {
        const argTarget = args[1]?.toLowerCase() || '';
        if (argTarget === 'all' || argTarget === '*') {
          const resPayload = await unsetAllStickiesForGuild(message.guild, message.author);
          return message.reply(resPayload);
        }
        const targetCh = await resolveGuildChannelByToken(message.guild, args[1], message.channel);
        if (!targetCh) {
          return message.reply(cv2.warn('Channel Not Found', `${BULLET_EMOJI} Could not find that target channel in this server.`));
        }
        const resPayload = await unsetStickyForChannel(message.guild, targetCh, message.author, {
          repliedMessageId: targetCh.id === message.channel.id ? (message.reference?.messageId || null) : null
        });
        return message.reply(resPayload);
      } else if (rawFirst === 'repost' || rawFirst === 'refresh') {
        const targetCh = await resolveGuildChannelByToken(message.guild, args[1], message.channel);
        if (!targetCh) {
          return message.reply(cv2.warn('Channel Not Found', `${BULLET_EMOJI} Could not find that target channel in this server.`));
        }
        const stickyData = db.getStickyMessage(message.guild.id, targetCh.id);
        if (!stickyData) {
          return message.reply(cv2.info('No Sticky Active', `${BULLET_EMOJI} No sticky message is configured in ${formatChannelLink(targetCh, message.guild)}.`));
        }
        clearStickyDebounce(targetCh.id);
        await sendStickyToChannel(message.guild, targetCh, stickyData);
        if (targetCh.id !== message.channel.id) {
          return message.reply(cv2.success('Sticky Reposted', `${BULLET_EMOJI} Reposted active sticky in ${formatChannelLink(targetCh, message.guild)}.`));
        }
        return;
      } else if (rawFirst === 'footer') {
        const footerText = args.slice(1).join(' ').trim();
        if (!footerText) {
          return message.reply(cv2.warn('Missing Footer Text', `${BULLET_EMOJI} Provide footer text or \`clear\`.\n${BULLET_EMOJI} Example: \`!sticky footer Custom Footer Text\``));
        }
        const existing = db.getStickyMessage(message.guild.id, message.channel.id);
        if (!existing) {
          return message.reply(cv2.info('No Sticky Active', `${BULLET_EMOJI} There is no active sticky in ${formatChannelLink(message.channel, message.guild)}. Use \`!sticky set\` first.`));
        }
        if (existing.mode === 'payload') {
          return message.reply(cv2.warn('Cloned UI Preserved', `${BULLET_EMOJI} Cloned UI messages preserve their original layout without altering footers.`));
        }
        const nextFooter = footerText.toLowerCase() === 'clear' ? null : footerText;
        db.setStickyFooter(message.guild.id, message.channel.id, nextFooter);
        db.flushSync?.();
        await syncStickyToMongoNow(db, message.guild.id).catch(() => null);
        return message.reply(cv2.success(
          'Footer Updated',
          nextFooter
            ? `${BULLET_EMOJI} Sticky footer updated in ${formatChannelLink(message.channel, message.guild)}:\n\`${nextFooter}\``
            : `${BULLET_EMOJI} Cleared sticky footer in ${formatChannelLink(message.channel, message.guild)}.`
        ));
      }

      // Parse `set` (or bare reply-to-message invocation)
      if (rawFirst === 'set' || (args.length === 0 && hasReplyRef)) {
        const setArgs = rawFirst === 'set' ? args.slice(1) : [];

        // Resolve optional target channel + optional message reference token
        let targetChannel = message.channel;
        const remainingTokens = [];
        let msgRefToken = null;

        for (const tok of setArgs) {
          if (!msgRefToken) {
            const parsedRef = parseMessageReferenceToken(tok);
            if (parsedRef) {
              msgRefToken = parsedRef;
              continue;
            }
          }
          if (targetChannel.id === message.channel.id && remainingTokens.length === 0) {
            const maybeCh = await resolveGuildChannelByToken(message.guild, tok, null);
            if (maybeCh) {
              targetChannel = maybeCh;
              continue;
            }
          }
          remainingTokens.push(tok);
        }

        // Case 1: Reply reference OR explicit messageId / Discord message link -> Clone ANY UI / Embed / Message!
        let sourceMessage = null;
        if (msgRefToken) {
          const fetched = await fetchSourceMessage(message.guild, msgRefToken, message.channel);
          if (fetched?.crossGuildError) {
            return message.reply(cv2.danger('Cross-Server Link Blocked', `${BULLET_EMOJI} That message link belongs to a different Discord server.`));
          }
          if (!fetched?.message) {
            return message.reply(cv2.warn('Message Not Found', `${BULLET_EMOJI} Could not fetch that message. Check the message link/ID and permissions.`));
          }
          sourceMessage = fetched.message;
        } else if (hasReplyRef && remainingTokens.length === 0) {
          const fetched = await fetchSourceMessage(message.guild, {
            guildId: message.guild.id,
            channelId: message.reference.channelId || message.channel.id,
            messageId: message.reference.messageId
          }, message.channel);
          if (!fetched?.message) {
            return message.reply(cv2.warn('Reply Not Found', `${BULLET_EMOJI} Could not fetch the replied message.`));
          }
          sourceMessage = fetched.message;
        }

        if (sourceMessage) {
          const extracted = extractStickyPayloadFromMessage(sourceMessage);
          if (!extracted.ok) {
            return message.reply(cv2.warn('Cannot Clone UI', `${BULLET_EMOJI} ${extracted.error}`));
          }

          invalidateChannelSticky(targetChannel.id);
          const prevSticky = db.getStickyMessage(message.guild.id, targetChannel.id);
          if (prevSticky?.lastMessageId) {
            await safeDeleteStickyMessage(targetChannel, prevSticky.lastMessageId);
          }

          db.setStickyMessage(message.guild.id, targetChannel.id, {
            payload: extracted.payload,
            previewTitle: extracted.previewTitle,
            sourceMessageId: sourceMessage.id,
            sourceChannelId: sourceMessage.channelId,
            setBy: message.author.id
          }, { lastMessageId: null });

          const savedSticky = db.getStickyMessage(message.guild.id, targetChannel.id);
          const modeLabel = describeStickyMode(savedSticky);

          await message.reply(buildStickySetConfirmation(
            message.guild,
            targetChannel,
            extracted.previewTitle,
            modeLabel,
            message.author
          ));

          // Post live sticky at the very bottom immediately below the confirmation
          await sendStickyToChannel(message.guild, targetChannel, savedSticky).catch((err) => {
            console.error('[Sticky] Initial UI dispatch failed:', err?.message || err);
          });
          db.flushSync?.();
          await syncStickyToMongoNow(db, message.guild.id).catch(() => null);
          return;
        }

        // Case 2: Text / Title | Description fallback
        const content = remainingTokens.join(' ').trim();
        if (!content) {
          return message.reply(cv2.warn(
            'Missing UI or Message',
            `${BULLET_EMOJI} Reply directly to any UI card/panel (such as \`!vcpanel\`) and run \`!sticky set\`, pass a message link/ID, or provide text:\n` +
            `${BULLET_EMOJI} \`!sticky set\` *(replying to a UI)*\n` +
            `${BULLET_EMOJI} \`!sticky set <messageLink | messageId>\`\n` +
            `${BULLET_EMOJI} \`!sticky set Title | Description\``
          ));
        }

        invalidateChannelSticky(targetChannel.id);
        const prevSticky = db.getStickyMessage(message.guild.id, targetChannel.id);
        if (prevSticky?.lastMessageId) {
          await safeDeleteStickyMessage(targetChannel, prevSticky.lastMessageId);
        }

        db.setStickyMessage(message.guild.id, targetChannel.id, content, {
          setBy: message.author.id,
          lastMessageId: null
        });
        const savedSticky = db.getStickyMessage(message.guild.id, targetChannel.id);

        await message.reply(buildStickySetConfirmation(
          message.guild,
          targetChannel,
          content.split('|')[0].trim().slice(0, 60) || 'Text Sticky',
          'Text Card',
          message.author
        ));

        await sendStickyToChannel(message.guild, targetChannel, savedSticky).catch((err) => {
          console.error('[Sticky] Initial text sticky dispatch failed:', err?.message || err);
        });
        db.flushSync?.();
        await syncStickyToMongoNow(db, message.guild.id).catch(() => null);
        return;
      }

      return message.reply(cv2.warn(
        'Invalid Sticky Action',
        `${BULLET_EMOJI} Usage:\n` +
        `${BULLET_EMOJI} \`!sticky set\` *(reply to any UI card/message)*\n` +
        `${BULLET_EMOJI} \`!sticky set <msgId | msgLink> [#channel]\`\n` +
        `${BULLET_EMOJI} \`!sticky set <Title | Message>\`\n` +
        `${BULLET_EMOJI} \`!sticky unset [#channel]\` or \`!unsticky\`\n` +
        `${BULLET_EMOJI} \`!sticky status\` / \`!sticky repost\``
      ));
    }
  },
  {
    name: 'unsticky',
    slashHidden: true,
    category: 'utilities',
    description: 'Unset and remove the active sticky UI/message from a channel.',
    aliases: ['removesticky', 'unsetsticky'],
    async executePrefix(message, args) {
      if (!message.guild || !message.channel) return;
      if (!hasStickyManageAccess(message.member, message.guild)) {
        return message.reply(cv2.danger(
          'Permission Denied',
          `${BULLET_EMOJI} ${formatUserLink(message.author, message.guild)}, you need **Manage Messages** permissions to unset sticky messages.`
        ));
      }
      const rawArg = args[0]?.toLowerCase() || '';
      if (rawArg === 'all' || rawArg === '*') {
        const resPayload = await unsetAllStickiesForGuild(message.guild, message.author);
        return message.reply(resPayload);
      }
      const targetCh = await resolveGuildChannelByToken(message.guild, args[0], message.channel);
      if (!targetCh) {
        return message.reply(cv2.warn('Channel Not Found', `${BULLET_EMOJI} Could not find that target channel in this server.`));
      }
      const resPayload = await unsetStickyForChannel(message.guild, targetCh, message.author, {
        repliedMessageId: targetCh.id === message.channel.id ? (message.reference?.messageId || null) : null
      });
      return message.reply(resPayload);
    }
  }
];
