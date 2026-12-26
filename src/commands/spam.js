import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ApplicationCommandOptionType,
  MessageFlags
} from 'discord.js';
import cv2 from '../cv2.js';
import db from '../database.js';
import { isBotOwner, formatUserLink, formatChannelLink } from '../utils/helpers.js';
import { TICK_EMOJI, WRONG_EMOJI, WARN_EMOJI, UPTIME_EMOJI } from '../utils/emojis.js';

// ==========================================
// SPAM MORE CACHE
// key: customId -> { text, targetUserId | channelId, mode, requesterId }
// mode: 'user_dm' | 'channel'
// Auto-expires after 10 minutes
// ==========================================
export const spamMoreCache = new Map();
let spamBtnSeq = 0;

function attachRow(payload, row) {
  if (payload.components && payload.components[0] && payload.components[0].type === 17) {
    payload.components[0].components.push(row.toJSON ? row.toJSON() : row);
  } else {
    payload.components.push(row);
  }
  return payload;
}

function withEphemeral(payload) {
  return { ...payload, flags: (payload.flags || 0) | MessageFlags.Ephemeral };
}

export const commands = [
  // SPAM - Spam a user's DM or the current channel
  {
    name: 'spam',
    aliases: [],
    description: "Spam a user's DM or current channel. (Permitted users only)",
    category: 'owner',
    hidden: true,
    slashHidden: true,
    permissions: [],
    options: [
      {
        name: 'target',
        description: 'User to spam in DMs (leave empty to spam current channel)',
        type: ApplicationCommandOptionType.User,
        required: false
      },
      {
        name: 'message',
        description: 'Message to spam',
        type: ApplicationCommandOptionType.String,
        required: false
      },
      {
        name: 'count',
        description: 'How many times (1-10, default 5)',
        type: ApplicationCommandOptionType.Integer,
        required: false,
        min_value: 1,
        max_value: 10
      }
    ],

    async executePrefix(message, args) {
      const userId = message.author.id;
      if (!(await isBotOwner(message.author)) && !db.isSpamPermitted(userId)) return;

      // Only treat args[0] as a DM target when it is explicitly a user mention (never match mentions inside message text)
      let targetUser = null;
      let remaining = [...args];
      let count = 5;

      const firstArgMention = args[0]?.match(/^<@!?(\d{15,22})>$/);
      if (firstArgMention) {
        const targetId = firstArgMention[1];
        targetUser = message.mentions.users.get(targetId)
          || await message.client.users.fetch(targetId).catch(() => null);
        if (targetUser) {
          remaining = args.slice(1);
        }
      }

      if (remaining[0] && /^\d+$/.test(remaining[0])) {
        count = Math.min(Math.max(parseInt(remaining[0], 10), 1), 10);
        remaining = remaining.slice(1);
      }
      const text = remaining.join(' ').trim();

      if (!text) {
        const authorLink = formatUserLink(message.member || message.author, message.guild);
        return message.reply(cv2.warn(
          `Spam Usage | ${WARN_EMOJI}`,
          `${authorLink} **Spam a user's DM:**\n\`!spam @user [count] <message>\`\n\n` +
          `**Spam current channel:**\n\`!spam [count] <message>\`\n\n` +
          `Count defaults to 5 (max 10).`
        )).catch(() => null);
      }

      // Delete trigger message in guild for anonymity
      if (message.guild) await message.delete().catch(() => null);

      if (targetUser) {
        const result = await spamUserDm(message.client, targetUser.id, text, count, userId);
        const row = buildSpamMoreRow(userId, null, targetUser.id, text, 'user_dm');
        const _r = result.success
          ? cv2.success(`DM Spam Deployed | ${TICK_EMOJI}`, `Sent **${result.sentCount}/${count}x** DM(s) to ${formatUserLink(targetUser, message.guild)}.`)
          : cv2.warn(`DM Spam Failed | ${WARN_EMOJI}`, result.message);
        if (result.success) attachRow(_r, row);
        await message.author.send(_r).catch(() => null);
      } else {
        const result = await executeChannelSpam(message.channel, text, count);
        const row = buildSpamMoreRow(userId, message.channel.id, null, text, 'channel');
        const chLink = message.guild ? formatChannelLink(message.channel, message.guild) : 'this DM';
        const _r = result.success
          ? cv2.success(`Channel Spam Deployed | ${TICK_EMOJI}`, `Message sent **${result.sentCount}/${count}x** anonymously in ${chLink}.`)
          : cv2.warn(`Channel Spam Failed | ${WARN_EMOJI}`, result.message || 'Could not deliver any messages to that channel.');
        if (result.success) attachRow(_r, row);
        await message.author.send(_r).catch(() => null);
      }
    },

    async executeSlash(interaction) {
      const userId = interaction.user.id;
      if (!(await isBotOwner(interaction.user)) && !db.isSpamPermitted(userId)) {
        return interaction.reply(withEphemeral(cv2.danger(`Access Denied | ${WRONG_EMOJI}`, 'You do not have permission to use this command.')));
      }

      const targetUser = interaction.options.getUser('target') || null;
      const text = interaction.options.getString('message');
      const count = Math.min(Math.max(interaction.options.getInteger('count') || 5, 1), 10);

      if (!text) {
        // Encode target user ID in customId so handleSpamModal preserves DM vs channel mode
        const modal = new ModalBuilder()
          .setCustomId(`spam_modal_${interaction.user.id}_${targetUser ? targetUser.id : 'ch'}`)
          .setTitle('Spam Manager');

        modal.addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('spam_message')
              .setLabel('Message to spam')
              .setStyle(TextInputStyle.Paragraph)
              .setPlaceholder('Type your message...')
              .setRequired(true)
              .setMaxLength(1000)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('spam_count')
              .setLabel('How many times? (1-10)')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder(String(count))
              .setRequired(false)
              .setMaxLength(2)
          )
        );
        return interaction.showModal(modal);
      }

      await interaction.deferReply({ flags: MessageFlags.Ephemeral });

      if (targetUser) {
        const result = await spamUserDm(interaction.client, targetUser.id, text, count, userId);
        const row = buildSpamMoreRow(userId, null, targetUser.id, text, 'user_dm');
        const _r = result.success
          ? cv2.success(`DM Spam Deployed | ${TICK_EMOJI}`, `Sent **${result.sentCount}/${count}x** DM(s) to ${formatUserLink(targetUser, interaction.guild)}.`)
          : cv2.warn(`DM Spam Failed | ${WARN_EMOJI}`, result.message);
        if (result.success) attachRow(_r, row);
        await interaction.editReply(_r);
      } else {
        const result = await executeChannelSpam(interaction.channel, text, count);
        const row = buildSpamMoreRow(userId, interaction.channel.id, null, text, 'channel');
        const _r = result.success
          ? cv2.success(`Channel Spam Deployed | ${TICK_EMOJI}`, `Message sent **${result.sentCount}/${count}x** anonymously.`)
          : cv2.warn(`Channel Spam Failed | ${WARN_EMOJI}`, result.message || 'Could not deliver any messages to that channel.');
        if (result.success) attachRow(_r, row);
        await interaction.editReply(_r);
      }
    }
  },

  // SPAMPERMIT
  {
    name: 'spampermit',
    aliases: ['spambypass'],
    description: 'Grant a user permission to use the spam command. (Bot Owner only)',
    category: 'owner',
    permissions: [],
    options: [
      {
        name: 'userid',
        description: 'The Discord User ID to permit',
        type: ApplicationCommandOptionType.String,
        required: true
      }
    ],

    async executePrefix(message, args) {
      if (!(await isBotOwner(message.author))) return;

      const targetId = args[0]?.replace(/\D/g, '');
      if (!targetId || targetId.length < 15) {
        return message.reply(cv2.warn(`Usage Error | ${WARN_EMOJI}`, `${formatUserLink(message.member || message.author, message.guild)} **Usage:** \`!spampermit <userId or @mention>\``));
      }

      const added = db.addSpamPermit(targetId);
      const u = await message.client.users.fetch(targetId).catch(() => null);
      const userLabel = u ? formatUserLink(u, message.guild) : `\`${targetId}\``;

      return message.reply(added
        ? cv2.success(`Spam Access Granted | ${TICK_EMOJI}`, `${userLabel} can now use the spam command.`)
        : cv2.warn(`Already Permitted | ${WARN_EMOJI}`, `${userLabel} already has spam access.`)
      );
    },

    async executeSlash(interaction) {
      if (!(await isBotOwner(interaction.user))) {
        return interaction.reply(withEphemeral(cv2.danger(`Access Denied | ${WRONG_EMOJI}`, 'Only the Bot Owner can do this.')));
      }
      const targetId = interaction.options.getString('userid').replace(/\D/g, '');
      if (!targetId || targetId.length < 15) {
        return interaction.reply(withEphemeral(cv2.warn(`Invalid ID | ${WARN_EMOJI}`, 'Provide a valid User ID.')));
      }
      const added = db.addSpamPermit(targetId);
      const u = await interaction.client.users.fetch(targetId).catch(() => null);
      const userLabel = u ? formatUserLink(u, interaction.guild) : `\`${targetId}\``;

      return interaction.reply(withEphemeral(added
        ? cv2.success(`Spam Access Granted | ${TICK_EMOJI}`, `${userLabel} can now use the spam command.`)
        : cv2.warn(`Already Permitted | ${WARN_EMOJI}`, `${userLabel} already has spam access.`)
      ));
    }
  },

  // SPAMREVOKE
  {
    name: 'spamrevoke',
    aliases: ['unspam', 'revokespam'],
    description: "Revoke a user's spam permission. (Bot Owner only)",
    category: 'owner',
    permissions: [],
    options: [
      {
        name: 'userid',
        description: 'The Discord User ID to revoke',
        type: ApplicationCommandOptionType.String,
        required: true
      }
    ],

    async executePrefix(message, args) {
      if (!(await isBotOwner(message.author))) return;
      const targetId = args[0]?.replace(/\D/g, '');
      if (!targetId || targetId.length < 15) {
        return message.reply(cv2.warn(`Usage Error | ${WARN_EMOJI}`, '**Usage:** `!spamrevoke <userId>`'));
      }
      const removed = db.removeSpamPermit(targetId);
      const u = await message.client.users.fetch(targetId).catch(() => null);
      const userLabel = u ? formatUserLink(u, message.guild) : `\`${targetId}\``;
      return message.reply(removed
        ? cv2.danger(`Spam Access Revoked | ${WRONG_EMOJI}`, `${userLabel}'s spam access has been revoked.`)
        : cv2.warn(`Not Found | ${WARN_EMOJI}`, `User \`${targetId}\` doesn't have spam access.`)
      );
    },

    async executeSlash(interaction) {
      if (!(await isBotOwner(interaction.user))) {
        return interaction.reply(withEphemeral(cv2.danger(`Access Denied | ${WRONG_EMOJI}`, 'Bot Owner only.')));
      }
      const targetId = interaction.options.getString('userid').replace(/\D/g, '');
      const removed = db.removeSpamPermit(targetId);
      const u = await interaction.client.users.fetch(targetId).catch(() => null);
      const userLabel = u ? formatUserLink(u, interaction.guild) : `\`${targetId}\``;
      return interaction.reply(withEphemeral(removed
        ? cv2.danger(`Spam Access Revoked | ${WRONG_EMOJI}`, `${userLabel}'s spam access has been revoked.`)
        : cv2.warn(`Not Found | ${WARN_EMOJI}`, "That user doesn't have spam access.")
      ));
    }
  },

  // SPAMLIST
  {
    name: 'spamlist',
    aliases: ['spammers', 'splist'],
    description: 'List all permitted spam users. (Bot Owner only)',
    category: 'owner',
    permissions: [],
    options: [],

    async executePrefix(message) {
      if (!(await isBotOwner(message.author))) return;
      const list = db.getSpamPermitted();
      if (list.length === 0) return message.reply(cv2.info('Spam Permitted List', `${UPTIME_EMOJI} No users have spam access yet.`));
      const lines = await Promise.all(list.map(async (id, i) => {
        const u = await message.client.users.fetch(id).catch(() => null);
        return u ? `${i + 1}. ${formatUserLink(u, message.guild)} (\`${id}\`)` : `${i + 1}. \`${id}\``;
      }));
      return message.reply(cv2.security('Spam Access List', `${UPTIME_EMOJI} **Permitted users:**\n\n${lines.join('\n')}\n\nTotal: **${list.length}**`));
    },

    async executeSlash(interaction) {
      if (!(await isBotOwner(interaction.user))) {
        return interaction.reply(withEphemeral(cv2.danger(`Access Denied | ${WRONG_EMOJI}`, 'Bot Owner only.')));
      }
      const list = db.getSpamPermitted();
      if (list.length === 0) return interaction.reply(withEphemeral(cv2.info('Spam Permitted List', `${UPTIME_EMOJI} No users have spam access yet.`)));
      const lines = await Promise.all(list.map(async (id, i) => {
        const u = await interaction.client.users.fetch(id).catch(() => null);
        return u ? `${i + 1}. ${formatUserLink(u, interaction.guild)} (\`${id}\`)` : `${i + 1}. \`${id}\``;
      }));
      return interaction.reply(withEphemeral(cv2.security('Spam Access List', `${UPTIME_EMOJI} **Permitted users:**\n\n${lines.join('\n')}\n\nTotal: **${list.length}**`)));
    }
  }
];

// ==========================================
// MODAL HANDLER
// ==========================================
export async function handleSpamModal(interaction) {
  const userId = interaction.user.id;
  if (!(await isBotOwner(interaction.user)) && !db.isSpamPermitted(userId)) {
    return interaction.reply({ content: 'Access Denied.', flags: MessageFlags.Ephemeral });
  }

  // customId format: spam_modal_<ownerId> or spam_modal_<ownerId>_<targetUserId|'ch'>
  const parts = String(interaction.customId || '').split('_');
  const rawTarget = parts[3] || 'ch';
  const targetUserId = /^\d{15,22}$/.test(rawTarget) ? rawTarget : null;

  const text = interaction.fields.getTextInputValue('spam_message').trim();
  const countStr = interaction.fields.getTextInputValue('spam_count').trim();
  const count = Math.min(Math.max(parseInt(countStr, 10) || 5, 1), 10);

  if (!text) return interaction.reply(withEphemeral(cv2.warn(`Empty Message | ${WARN_EMOJI}`, 'You must enter a message.')));

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  if (targetUserId) {
    const result = await spamUserDm(interaction.client, targetUserId, text, count, userId);
    const targetUser = await interaction.client.users.fetch(targetUserId).catch(() => null);
    const targetLabel = targetUser ? formatUserLink(targetUser, interaction.guild) : `\`${targetUserId}\``;
    const row = buildSpamMoreRow(userId, null, targetUserId, text, 'user_dm');
    const _r = result.success
      ? cv2.success(`DM Spam Deployed | ${TICK_EMOJI}`, `Sent **${result.sentCount}/${count}x** DM(s) to ${targetLabel}.`)
      : cv2.warn(`DM Spam Failed | ${WARN_EMOJI}`, result.message);
    if (result.success) attachRow(_r, row);
    await interaction.editReply(_r).catch(() => null);
  } else {
    const result = await executeChannelSpam(interaction.channel, text, count);
    const row = buildSpamMoreRow(userId, interaction.channel.id, null, text, 'channel');
    const _r = result.success
      ? cv2.success(`Spam Deployed | ${TICK_EMOJI}`, `Message sent **${result.sentCount}/${count}x** anonymously.`)
      : cv2.warn(`Channel Spam Failed | ${WARN_EMOJI}`, result.message || 'Could not deliver any messages to that channel.');
    if (result.success) attachRow(_r, row);
    await interaction.editReply(_r).catch(() => null);
  }
}

// ==========================================
// SPAM MORE BUTTON HANDLER
// Button only works for the user who triggered the original spam
// ==========================================
export async function handleSpamMoreButton(interaction) {
  const customId = interaction.customId; // spam_more_<userId>_<timestamp>[_<seq>]
  const parts = customId.split('_');
  const buttonOwnerId = parts[2];

  if (interaction.user.id !== buttonOwnerId) {
    return interaction.reply({ content: 'This button is not for you.', flags: MessageFlags.Ephemeral });
  }
  if (!(await isBotOwner(interaction.user)) && !db.isSpamPermitted(interaction.user.id)) {
    return interaction.reply({ content: 'Access revoked.', flags: MessageFlags.Ephemeral });
  }

  const cacheEntry = spamMoreCache.get(customId);
  if (!cacheEntry) {
    return interaction.reply({ content: 'This spam session has expired (10 min limit).', flags: MessageFlags.Ephemeral });
  }

  await interaction.reply({ content: 'Sending 5 more...', flags: MessageFlags.Ephemeral });

  try {
    if (cacheEntry.mode === 'user_dm') {
      const result = await spamUserDm(interaction.client, cacheEntry.targetUserId, cacheEntry.text, 5, interaction.user.id);
      const newRow = buildSpamMoreRow(interaction.user.id, null, cacheEntry.targetUserId, cacheEntry.text, 'user_dm');
      const _r = result.success
        ? cv2.success(`5 More Sent | ${TICK_EMOJI}`, `Sent **${result.sentCount}/5** more DMs. Press again to send 5 more.`)
        : cv2.warn(`DM Spam Failed | ${WARN_EMOJI}`, result.message);
      if (result.success) attachRow(_r, newRow);
      await interaction.followUp(withEphemeral(_r)).catch(() => null);
    } else {
      const channel = await interaction.client.channels.fetch(cacheEntry.channelId).catch(() => null);
      if (!channel) {
        await interaction.followUp(withEphemeral(cv2.warn(`Channel Unavailable | ${WARN_EMOJI}`, 'Target channel no longer exists or is inaccessible.'))).catch(() => null);
        return;
      }
      const result = await executeChannelSpam(channel, cacheEntry.text, 5);
      const newRow = buildSpamMoreRow(interaction.user.id, cacheEntry.channelId, null, cacheEntry.text, 'channel');
      const _r = result.success
        ? cv2.success(`5 More Sent | ${TICK_EMOJI}`, `Sent **${result.sentCount}/5** more messages. Press again for 5 more.`)
        : cv2.warn(`Channel Spam Failed | ${WARN_EMOJI}`, result.message || 'Could not deliver any messages to that channel.');
      if (result.success) attachRow(_r, newRow);
      await interaction.followUp(withEphemeral(_r)).catch(() => null);
    }
  } catch (err) {
    console.error('[SpamMore]', err);
    await interaction.followUp(withEphemeral(cv2.danger(`Spam Error | ${WRONG_EMOJI}`, err.message || 'Unexpected error.'))).catch(() => null);
  }
}

// ==========================================
// BUILD SPAM MORE BUTTON ROW
// Caches session data and returns an ActionRowBuilder
// ==========================================
function buildSpamMoreRow(requesterId, channelId, targetUserId, text, mode) {
  const buttonId = `spam_more_${requesterId}_${Date.now()}_${++spamBtnSeq}`;
  spamMoreCache.set(buttonId, { text, channelId, targetUserId, mode, requesterId });
  const timer = setTimeout(() => spamMoreCache.delete(buttonId), 600_000); // 10 min TTL
  timer.unref?.();

  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(buttonId)
      .setLabel('Send 5 More')
      .setStyle(ButtonStyle.Primary)
  );
}

// ==========================================
// SPAM A TARGET USER'S DM
// Opens DM with target and sends the message N times
// ==========================================
async function spamUserDm(client, targetUserId, text, count, requesterId) {
  let sentCount = 0;
  let lastErr = null;
  try {
    const targetUser = await client.users.fetch(targetUserId);
    const dmChannel = await targetUser.createDM();

    for (let i = 0; i < count; i++) {
      try {
        await dmChannel.send(text);
        sentCount++;
      } catch (err) {
        lastErr = err;
        if (err?.code === 50007) break;
      }
      if (i < count - 1) await new Promise((r) => setTimeout(r, 400));
    }

    if (sentCount === 0) {
      if (lastErr?.code === 50007) {
        return { success: false, sentCount: 0, message: 'Cannot send DMs to that user — they have DMs closed or have blocked the bot.' };
      }
      return { success: false, sentCount: 0, message: `Failed to DM: ${lastErr?.message || 'Unknown error'}` };
    }

    return { success: true, sentCount, failedCount: count - sentCount };
  } catch (err) {
    console.error('[SpamUserDM]', err);
    if (err?.code === 50007) {
      return { success: false, sentCount: 0, message: 'Cannot send DMs to that user — they have DMs closed or have blocked the bot.' };
    }
    return { success: false, sentCount: 0, message: `Failed to DM: ${err.message}` };
  }
}

// ==========================================
// SPAM CURRENT CHANNEL (anonymous via webhook)
// ==========================================
async function executeChannelSpam(channel, text, count) {
  if (!channel) return { success: false, sentCount: 0, failedCount: count, message: 'Target channel is unavailable.' };
  let sentCount = 0;
  let lastErr = null;

  // Guild channel: use webhook for anonymity
  if (channel.guild) {
    let webhook = null;
    try {
      const existing = await channel.fetchWebhooks().catch(() => null);
      webhook = existing?.find((wh) => wh.name === 'Athena Relay') || null;
      if (!webhook) {
        webhook = await channel.createWebhook({ name: 'Athena Relay', reason: 'Spam relay' }).catch(() => null);
      }
    } catch { /* fallback below */ }

    if (webhook) {
      for (let i = 0; i < count; i++) {
        try {
          await webhook.send({ content: text, username: 'Message', avatarURL: 'https://cdn.discordapp.com/embed/avatars/0.png' });
          sentCount++;
        } catch (err) {
          lastErr = err;
        }
        if (i < count - 1) await new Promise((r) => setTimeout(r, 300));
      }
      if (sentCount > 0) return { success: true, sentCount, failedCount: count - sentCount };
    }
  }

  // DM channel or webhook failed: send directly
  for (let i = 0; i < count; i++) {
    try {
      await channel.send(text);
      sentCount++;
    } catch (err) {
      lastErr = err;
    }
    if (i < count - 1) await new Promise((r) => setTimeout(r, 300));
  }

  if (sentCount === 0) {
    return { success: false, sentCount: 0, failedCount: count, message: `Failed to send message: ${lastErr?.message || 'Missing permissions or inaccessible channel.'}` };
  }
  return { success: true, sentCount, failedCount: count - sentCount };
}
