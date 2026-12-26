import { getRandomHeadingGlyph, stripHeadingGlyph, BULLET_EMOJI, TICK_EMOJI, WRONG_EMOJI, WARN_EMOJI } from '../utils/emojis.js';
import {
  PermissionFlagsBits,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  StringSelectMenuBuilder,
  MessageFlags
} from 'discord.js';
import cv2, { sanitizeCV2Payload } from '../cv2.js';
import { setGuildContext } from '../embed.js';
import db from '../database.js';
import { resolveMediaUrl, isPinterestUrl } from '../utils/pinterest.js';
import { formatChannelLink, isExtraOwnerOrHigher } from '../utils/helpers.js';

// In-memory active announcement drafts keyed by builder message ID
export const announcementDrafts = new Map();

// Regularly clean up drafts older than 6 hours (published records persist permanently in DB)
setInterval(() => {
  const now = Date.now();
  for (const [key, draft] of announcementDrafts.entries()) {
    if (now - (draft.lastUpdated || 0) > 6 * 60 * 60 * 1000) {
      announcementDrafts.delete(key);
    }
  }
}, 30 * 60 * 1000).unref();

const SNOWFLAKE_RE = /^\d{15,22}$/;
const MSG_LINK_RE = /https?:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/channels\/(\d{15,22})\/(\d{15,22})\/(\d{15,22})/i;

function isAnnouncementAuthorized(interaction) {
  if (!interaction?.guild || !interaction?.user) return false;
  if (isExtraOwnerOrHigher(interaction.user.id, interaction.guild)) return true;
  return Boolean(
    interaction.memberPermissions?.has?.(PermissionFlagsBits.ManageMessages) ||
    interaction.memberPermissions?.has?.(PermissionFlagsBits.Administrator)
  );
}

export function parseAnnouncementTarget(rawInput, fallbackChannelId = null) {
  const text = String(rawInput || '').trim();
  if (!text) return null;

  const linkMatch = text.match(MSG_LINK_RE);
  if (linkMatch) {
    return { guildId: linkMatch[1], channelId: linkMatch[2], messageId: linkMatch[3] };
  }

  const tokens = text.split(/\s+/).filter(Boolean);
  if (tokens.length >= 2) {
    const ch = tokens[0].replace(/[<#>]/g, '');
    const mid = tokens[1].replace(/[^\d]/g, '');
    if (SNOWFLAKE_RE.test(ch) && SNOWFLAKE_RE.test(mid)) {
      return { channelId: ch, messageId: mid };
    }
  }

  const bareId = tokens[0].replace(/[^\d]/g, '');
  if (SNOWFLAKE_RE.test(bareId)) {
    return { channelId: fallbackChannelId || null, messageId: bareId };
  }
  return null;
}

export function extractAnnouncementFromMessage(msg, guild = null) {
  if (!msg) return null;
  const comps = msg.components || [];
  const containerRaw = comps.find(c => c?.type === 17);
  const container = containerRaw ? (typeof containerRaw.toJSON === 'function' ? containerRaw.toJSON() : containerRaw) : null;

  let title = null;
  let description = null;
  let imageUrl = null;
  let thumbnailUrl = null;
  let color = (guild ? db.getGuildConfig(guild.id)?.accentColor : null) || '#5865F2';

  if (container && Array.isArray(container.components)) {
    if (typeof container.accent_color === 'number') {
      color = container.accent_color;
    }
    const bodyParts = [];
    for (const c of container.components) {
      if (c.type === 9) {
        const heading = c.components?.find(sub => sub.type === 10)?.content || '';
        if (!title && heading) {
          title = stripHeadingGlyph(heading.replace(/^#+\s*/, '').trim());
        }
        const accUrl = c.accessory?.media?.url;
        if (!thumbnailUrl && accUrl && /^https?:\/\//i.test(accUrl)) {
          thumbnailUrl = accUrl;
        }
      } else if (c.type === 10 && typeof c.content === 'string') {
        const trimmed = c.content.trim();
        if (!title && /^#\s+/.test(trimmed)) {
          title = stripHeadingGlyph(trimmed.replace(/^#+\s*/, '').trim());
        } else if (trimmed) {
          bodyParts.push(trimmed);
        }
      } else if (c.type === 12 && Array.isArray(c.items)) {
        const url = c.items[0]?.media?.url;
        if (!imageUrl && url && /^https?:\/\//i.test(url)) {
          imageUrl = url;
        }
      }
    }
    if (bodyParts.length > 0) {
      description = bodyParts.join('\n\n');
    }
  } else if (msg.embeds?.[0]) {
    const emb = msg.embeds[0];
    title = emb.title ? stripHeadingGlyph(emb.title) : null;
    description = emb.description || null;
    imageUrl = emb.image?.url || null;
    thumbnailUrl = emb.thumbnail?.url || null;
    if (typeof emb.color === 'number') color = emb.color;
  } else {
    return null;
  }

  return { title, description, imageUrl, thumbnailUrl, color };
}

export function buildAnnouncementActionRow(draft = null) {
  if (draft?.editingMessageId && draft?.editingChannelId) {
    return new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('ann_edit_text')
        .setLabel('Edit Content')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId('ann_edit_media')
        .setLabel('Edit Media')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId('ann_test')
        .setLabel('Test Output')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId('ann_save_edit')
        .setLabel('Save Changes')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId('ann_cancel_edit')
        .setLabel('Cancel')
        .setStyle(ButtonStyle.Danger)
    );
  }

  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('ann_edit_text')
      .setLabel('Edit Content')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('ann_edit_media')
      .setLabel('Edit Media')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('ann_edit_channel')
      .setLabel('Set Channel')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('ann_test')
      .setLabel('Test Output')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('ann_publish')
      .setLabel('Publish')
      .setStyle(ButtonStyle.Success)
  );
}

export function buildAnnouncementRows(draft = null, guildId = null) {
  const rows = [buildAnnouncementActionRow(draft)];
  if (!draft?.editingMessageId) {
    rows.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('ann_list_published')
          .setLabel('Edit Published')
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId('ann_load_target')
          .setLabel('Load by ID / Link')
          .setStyle(ButtonStyle.Primary)
      )
    );
  }
  return rows;
}

export function buildPublishedActionRow(guildId, channelId, messageId) {
  const jumpUrl = `https://discord.com/channels/${guildId}/${channelId}/${messageId}`;
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`ann_pub_status`)
      .setLabel('Published')
      .setStyle(ButtonStyle.Success)
      .setDisabled(true),
    new ButtonBuilder()
      .setCustomId(`ann_open_edit:${channelId}:${messageId}`)
      .setLabel('Edit Published')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setLabel('Jump to Message')
      .setStyle(ButtonStyle.Link)
      .setURL(jumpUrl)
  );
}

export function buildPreviewEmbed(draft, guild = null) {
  const rawColor = draft?.color || 0x5865F2;
  const color = typeof rawColor === 'string'
    ? (parseInt(rawColor.replace('#', ''), 16) || 0x5865F2)
    : rawColor;
  const isEditing = Boolean(draft?.editingMessageId && draft?.editingChannelId);
  const embed = new EmbedBuilder()
    .setColor(color)
    .setAuthor({ name: isEditing ? 'Announcement Editor (Live Update)' : 'Announcement Builder' });

  if (draft?.title) {
    const clean = stripHeadingGlyph(draft.title);
    embed.setTitle(`${getRandomHeadingGlyph()} ${clean}`.slice(0, 256));
  } else {
    embed.setTitle(`${getRandomHeadingGlyph()} New Announcement`);
  }

  if (draft?.description) {
    embed.setDescription(draft.description.slice(0, 4096));
  } else {
    embed.setDescription(
      'Click the buttons below to edit this announcement. You can seamlessly add links, images, Pinterest URLs, and multiple lines of text!\n\n' +
      '-# **Edit Anytime:** Click **Load by ID / Link** to enter any message ID or link from **any channel**, pick from **Edit Published**, or run `!announce edit <messageLink | messageId>` (works on older Athena announcements too!).'
    );
  }

  if (draft?.imageUrl && /^https?:\/\//i.test(draft.imageUrl)) {
    embed.setImage(draft.imageUrl);
  }

  if (draft?.thumbnailUrl && /^https?:\/\//i.test(draft.thumbnailUrl)) {
    embed.setThumbnail(draft.thumbnailUrl);
  }

  if (isEditing) {
    embed.setFooter({ text: `Editing Published: ${draft.editingChannelId} | ${draft.editingMessageId}` });
  } else {
    const channelText = draft?.targetChannelId
      ? `Target Channel: ${draft.targetChannelId}`
      : 'Target Channel: Not Set';
    embed.setFooter({ text: channelText });
  }

  return embed;
}

export function buildAnnouncementContainer(draftOrEmbed, color = 0x5865F2) {
  let title = null;
  let desc = null;
  let thumbUrl = null;
  let imgUrl = null;
  let customColor = color;

  if (draftOrEmbed && draftOrEmbed.data) {
    title = draftOrEmbed.data.title?.trim() || null;
    desc = draftOrEmbed.data.description?.trim() || null;
    thumbUrl = draftOrEmbed.data.thumbnail?.url || null;
    imgUrl = draftOrEmbed.data.image?.url || null;
    customColor = draftOrEmbed.data.color || color;
  } else if (draftOrEmbed) {
    title = draftOrEmbed.title?.trim() || null;
    desc = draftOrEmbed.description?.trim() || null;
    thumbUrl = draftOrEmbed.thumbnailUrl?.trim() || null;
    imgUrl = draftOrEmbed.imageUrl?.trim() || null;
    customColor = draftOrEmbed.color || color;
  }

  const accentColor = typeof customColor === 'string'
    ? (parseInt(customColor.replace('#', ''), 16) || 0x5865F2)
    : (customColor || 0x5865F2);

  const container = {
    type: 17,
    accent_color: accentColor,
    components: []
  };

  if (title) {
    title = stripHeadingGlyph(title);
    const formattedTitle = `${getRandomHeadingGlyph()} ${title}`;
    if (thumbUrl && /^https?:\/\//i.test(thumbUrl)) {
      container.components.push({
        type: 9,
        components: [{ type: 10, content: `# ${formattedTitle}` }],
        accessory: { type: 11, media: { url: thumbUrl } }
      });
    } else {
      container.components.push({ type: 10, content: `# ${formattedTitle}` });
    }
    container.components.push({ type: 14, divider: true });
  } else if (thumbUrl && /^https?:\/\//i.test(thumbUrl)) {
    container.components.push({
      type: 9,
      components: [{ type: 10, content: `# ${getRandomHeadingGlyph()} Announcement` }],
      accessory: { type: 11, media: { url: thumbUrl } }
    });
    container.components.push({ type: 14, divider: true });
  }

  if (imgUrl && /^https?:\/\//i.test(imgUrl)) {
    container.components.push({ type: 12, items: [{ media: { url: imgUrl } }] });
    container.components.push({ type: 14, divider: true });
  }

  if (desc) {
    container.components.push({ type: 10, content: desc });
  }

  return sanitizeCV2Payload(container);
}

export async function getOrFetchDraft(interaction) {
  const msgId = interaction.message?.id;
  let draft = msgId ? announcementDrafts.get(msgId) : null;
  if (draft) return draft;

  let msg = interaction.message;
  if (interaction.channel && msgId) {
    const fetched = await interaction.channel.messages.fetch(msgId).catch(() => null);
    if (fetched) msg = fetched;
  }

  const raw = msg?.embeds?.[0];
  const footerText = raw?.footer?.text || '';
  const editMatch = footerText.match(/Editing Published:\s*(\d{15,22})\s*\|\s*(\d{15,22})/i);
  const channelMatch = !editMatch ? footerText.match(/\b(\d{15,22})\b/) : null;

  const config = interaction.guild ? db.getGuildConfig(interaction.guild.id) : null;
  const color = config?.accentColor || raw?.color || 0x5865F2;

  draft = {
    guildId: interaction.guild?.id,
    authorId: interaction.user?.id,
    title: raw?.title ? stripHeadingGlyph(raw.title) : null,
    description: (raw?.description && !raw.description.startsWith('Click the buttons below')) ? raw.description : null,
    imageUrl: raw?.image?.url || null,
    thumbnailUrl: raw?.thumbnail?.url || null,
    targetChannelId: editMatch ? editMatch[1] : (channelMatch ? channelMatch[1] : null),
    editingChannelId: editMatch ? editMatch[1] : null,
    editingMessageId: editMatch ? editMatch[2] : null,
    color,
    lastUpdated: Date.now()
  };

  if (msgId) announcementDrafts.set(msgId, draft);
  return draft;
}

export async function resolveLiveAnnouncementDraft(guild, target, authorId, fallbackChannel = null) {
  if (!guild || !target?.messageId) {
    return { ok: false, error: 'Provide a valid message ID or Discord message link.' };
  }
  if (target.guildId && target.guildId !== guild.id) {
    return { ok: false, error: 'That message link belongs to a different server.' };
  }

  const saved = db.getPublishedAnnouncement?.(guild.id, target.messageId) || null;
  const explicitChannelId = target.channelId && target.channelId !== fallbackChannel?.id ? target.channelId : null;
  const primaryChannelId = explicitChannelId || saved?.channelId || target.channelId || fallbackChannel?.id || null;
  let targetChannel = null;
  let targetMsg = null;

  // 1. Direct lookup (explicit link/#channel, DB saved channel, or current channel)
  if (primaryChannelId) {
    const ch = guild.channels.cache.get(primaryChannelId) || await guild.channels.fetch(primaryChannelId).catch(() => null);
    if (ch?.isTextBased?.()) {
      const msg = await ch.messages?.fetch?.(target.messageId).catch(() => null);
      if (msg) {
        targetChannel = ch;
        targetMsg = msg;
      } else if (explicitChannelId) {
        return { ok: false, error: `Message \`${target.messageId}\` was not found in ${formatChannelLink(ch, guild)}.` };
      }
    } else if (explicitChannelId) {
      return { ok: false, error: 'Target announcement channel was not found or is not a text channel.' };
    }
  }

  // 2. Cross-channel scan when a bare message ID wasn't in DB or current channel (bounded, announcement-like channels first)
  if (!targetMsg && !explicitChannelId) {
    const me = guild.members?.me || null;
    const candidates = Array.from(guild.channels.cache.values())
      .filter(ch => {
        if (!ch || ch.id === primaryChannelId) return false;
        if (typeof ch.isTextBased !== 'function' || !ch.isTextBased()) return false;
        if (!ch.messages?.fetch) return false;
        if (me?.permissionsIn) {
          const perms = me.permissionsIn(ch);
          if (perms && (!perms.has(PermissionFlagsBits.ViewChannel) || !perms.has(PermissionFlagsBits.ReadMessageHistory))) {
            return false;
          }
        }
        return true;
      })
      .sort((a, b) => {
        const score = (c) => {
          const n = String(c.name || '').toLowerCase();
          if (c.type === 5) return 0; // GuildAnnouncement
          if (/announc|news|update|notice|event|info/.test(n)) return 1;
          return 2;
        };
        return score(a) - score(b);
      })
      .slice(0, 40);

    for (let i = 0; i < candidates.length && !targetMsg; i += 6) {
      const batch = candidates.slice(i, i + 6);
      const hits = await Promise.all(
        batch.map(async (ch) => {
          const m = await ch.messages.fetch(target.messageId).catch(() => null);
          return m ? { ch, m } : null;
        })
      );
      const found = hits.find(Boolean);
      if (found) {
        targetChannel = found.ch;
        targetMsg = found.m;
      }
    }
  }

  if (!targetMsg || !targetChannel) {
    return {
      ok: false,
      error: `Message \`${target.messageId}\` could not be found in this server. Paste the full Discord **message link** or \`#channel ${target.messageId}\` instead.`
    };
  }
  if (guild.client?.user?.id && targetMsg.author?.id !== guild.client.user.id) {
    return { ok: false, error: 'Athena can only edit announcements published by Athena itself.' };
  }

  const parsed = extractAnnouncementFromMessage(targetMsg, guild);
  const config = db.getGuildConfig(guild.id);
  const draft = {
    guildId: guild.id,
    authorId,
    title: saved?.title ?? parsed?.title ?? null,
    description: saved?.description ?? parsed?.description ?? null,
    imageUrl: saved?.imageUrl ?? parsed?.imageUrl ?? null,
    thumbnailUrl: saved?.thumbnailUrl ?? parsed?.thumbnailUrl ?? null,
    targetChannelId: targetChannel.id,
    editingChannelId: targetChannel.id,
    editingMessageId: targetMsg.id,
    color: saved?.color || parsed?.color || config?.accentColor || '#5865F2',
    lastUpdated: Date.now()
  };

  return { ok: true, draft, targetChannel, targetMsg };
}

export const commands = [
  {
    name: 'announce',
    aliases: ['announc', 'announcement'],
    description: 'Launch the Announcement Builder or edit any published announcement.',
    category: 'moderation',
    permissions: [PermissionFlagsBits.ManageMessages],
    options: [
      {
        name: 'edit',
        description: 'Optional: Discord message link or ID of a published announcement to edit',
        type: 3, // String
        required: false
      }
    ],
    async executePrefix(message, args) {
      if (message.guild) setGuildContext(message.guild.id);

      const sub = String(args?.[0] || '').toLowerCase();
      if (sub === 'edit' || sub === 'modify' || sub === 'update') {
        const rawTarget = args.slice(1).join(' ').trim();
        const target = parseAnnouncementTarget(rawTarget, message.channel?.id);
        if (!target) {
          return message.reply(cv2.warn(
            `Usage | ${WARN_EMOJI}`,
            `> ${BULLET_EMOJI} \`!announce edit <messageLink | messageId | #channel messageId>\`\n` +
            `> ${BULLET_EMOJI} Or run \`!announce\` and click **Edit Published** to pick from recent announcements.`
          ));
        }
        const resolved = await resolveLiveAnnouncementDraft(message.guild, target, message.author.id, message.channel);
        if (!resolved.ok) {
          return message.reply(cv2.danger(`Cannot Edit Announcement | ${WRONG_EMOJI}`, resolved.error));
        }
        const sent = await message.channel.send({
          embeds: [buildPreviewEmbed(resolved.draft, message.guild)],
          components: buildAnnouncementRows(resolved.draft, message.guild.id)
        });
        announcementDrafts.set(sent.id, resolved.draft);
        await message.delete().catch(() => null);
        return;
      }

      const config = db.getGuildConfig(message.guild.id);
      const draft = {
        guildId: message.guild.id,
        authorId: message.author.id,
        title: null,
        description: null,
        imageUrl: null,
        thumbnailUrl: null,
        targetChannelId: null,
        editingChannelId: null,
        editingMessageId: null,
        color: config.accentColor || '#5865F2',
        lastUpdated: Date.now()
      };

      const sent = await message.channel.send({
        embeds: [buildPreviewEmbed(draft, message.guild)],
        components: buildAnnouncementRows(draft, message.guild.id)
      });
      announcementDrafts.set(sent.id, draft);
      await message.delete().catch(() => null);
    },
    async executeSlash(interaction) {
      if (interaction.guild) setGuildContext(interaction.guild.id);

      const editArg = interaction.options?.getString?.('edit')?.trim() || '';
      if (editArg) {
        const target = parseAnnouncementTarget(editArg, interaction.channel?.id);
        const resolved = await resolveLiveAnnouncementDraft(interaction.guild, target, interaction.user.id, interaction.channel);
        if (!resolved.ok) {
          return interaction.reply(cv2.asEphemeral(cv2.danger(`Cannot Edit Announcement | ${WRONG_EMOJI}`, resolved.error)));
        }
        const reply = await interaction.reply({
          embeds: [buildPreviewEmbed(resolved.draft, interaction.guild)],
          components: buildAnnouncementRows(resolved.draft, interaction.guild.id),
          fetchReply: true
        });
        announcementDrafts.set(reply.id, resolved.draft);
        return;
      }

      const config = db.getGuildConfig(interaction.guild.id);
      const draft = {
        guildId: interaction.guild.id,
        authorId: interaction.user.id,
        title: null,
        description: null,
        imageUrl: null,
        thumbnailUrl: null,
        targetChannelId: null,
        editingChannelId: null,
        editingMessageId: null,
        color: config.accentColor || '#5865F2',
        lastUpdated: Date.now()
      };

      const reply = await interaction.reply({
        embeds: [buildPreviewEmbed(draft, interaction.guild)],
        components: buildAnnouncementRows(draft, interaction.guild.id),
        fetchReply: true
      });
      announcementDrafts.set(reply.id, draft);
    }
  }
];

export async function handleAnnouncementInteractions(interaction) {
  if (!isAnnouncementAuthorized(interaction)) {
    return await interaction.reply({
      ...cv2.asEphemeral(cv2.danger(`Access Denied | ${WRONG_EMOJI}`, 'You need **Manage Messages** permission (or Extra Owner+) to manage announcements.')),
      flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
    }).catch(() => null);
  }

  if (interaction.isStringSelectMenu() && interaction.customId === 'ann_pick_published') {
    const val = String(interaction.values?.[0] || '');
    const [chId, msgId] = val.split(':');
    const resolved = await resolveLiveAnnouncementDraft(interaction.guild, { channelId: chId, messageId: msgId }, interaction.user.id, interaction.channel);
    if (!resolved.ok) {
      return await interaction.reply({
        ...cv2.asEphemeral(cv2.danger(`Cannot Load Announcement | ${WRONG_EMOJI}`, resolved.error)),
        flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
      });
    }
    const sent = await interaction.channel.send({
      embeds: [buildPreviewEmbed(resolved.draft, interaction.guild)],
      components: buildAnnouncementRows(resolved.draft, interaction.guild.id)
    });
    announcementDrafts.set(sent.id, resolved.draft);
    return await interaction.update(cv2.success(
      `Editor Opened | ${TICK_EMOJI}`,
      `> ${BULLET_EMOJI} Opened live editor for announcement in ${formatChannelLink(resolved.targetChannel, interaction.guild)}.`
    ));
  }

  if (interaction.isButton()) {
    const customId = interaction.customId;

    if (customId === 'ann_load_target') {
      const modal = new ModalBuilder()
        .setCustomId('ann_modal_load_target')
        .setTitle('Edit Announcement by ID / Link');

      const targetInput = new TextInputBuilder()
        .setCustomId('ann_target')
        .setLabel('Message Link, #channel ID, or Message ID')
        .setPlaceholder('https://discord.com/channels/... or bare message ID')
        .setStyle(TextInputStyle.Short)
        .setRequired(true);

      modal.addComponents(new ActionRowBuilder().addComponents(targetInput));
      try {
        return await interaction.showModal(modal);
      } catch (err) {
        console.error('[Announce] showModal ann_modal_load_target error:', err);
        if (!interaction.replied && !interaction.deferred) {
          return await interaction.reply({
            ...cv2.asEphemeral(cv2.danger(`Error | ${WRONG_EMOJI}`, `Failed to open loader modal: ${err.message}`)),
            flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
          }).catch(() => null);
        }
        return;
      }
    }

    if (customId === 'ann_list_published') {
      const records = db.getPublishedAnnouncements?.(interaction.guild.id, 25) || [];
      const loadBtnRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('ann_load_target')
          .setLabel('Load by ID / Link')
          .setStyle(ButtonStyle.Primary)
      );
      if (records.length === 0) {
        const emptyCard = cv2.warn(
          `No Saved Announcements | ${WARN_EMOJI}`,
          `No published announcements tracked yet.\n> ${BULLET_EMOJI} Click **Load by ID / Link** below to paste a message link or ID from any channel (works on older Athena announcements too!).`
        );
        if (emptyCard.components?.[0]?.type === 17) emptyCard.components[0].components.push(loadBtnRow.toJSON());
        else emptyCard.components.push(loadBtnRow);
        return await interaction.reply({ ...cv2.asEphemeral(emptyCard), flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
      }
      const options = records.map(r => {
        const chName = interaction.guild.channels.cache.get(r.channelId)?.name || r.channelId;
        const label = (r.title ? stripHeadingGlyph(r.title) : (r.description || 'Untitled Announcement')).slice(0, 95);
        const desc = `#${chName} • ${new Date(r.updatedAt || r.publishedAt || Date.now()).toLocaleDateString()}`.slice(0, 95);
        return {
          label: label || 'Announcement',
          description: desc,
          value: `${r.channelId}:${r.messageId}`
        };
      });
      const menuRow = new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('ann_pick_published')
          .setPlaceholder('Select a published announcement to edit...')
          .addOptions(options)
      );
      const infoCard = cv2.info(
        'Select Published Announcement',
        `> ${BULLET_EMOJI} Pick any saved announcement below, or click **Load by ID / Link** to enter any message ID/link from any channel.`
      );
      if (infoCard.components?.[0]?.type === 17) {
        infoCard.components[0].components.push(menuRow.toJSON(), loadBtnRow.toJSON());
      } else {
        infoCard.components.push(menuRow, loadBtnRow);
      }
      return await interaction.reply({ ...cv2.asEphemeral(infoCard), flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
    }

    if (customId.startsWith('ann_open_edit:')) {
      const [, chId, msgId] = customId.split(':');
      const resolved = await resolveLiveAnnouncementDraft(interaction.guild, { channelId: chId, messageId: msgId }, interaction.user.id, interaction.channel);
      if (!resolved.ok) {
        return await interaction.reply({
          ...cv2.asEphemeral(cv2.danger(`Cannot Edit Announcement | ${WRONG_EMOJI}`, resolved.error)),
          flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
        });
      }
      if (interaction.message?.id) announcementDrafts.set(interaction.message.id, resolved.draft);
      return await interaction.update({
        embeds: [buildPreviewEmbed(resolved.draft, interaction.guild)],
        components: buildAnnouncementRows(resolved.draft, interaction.guild.id)
      });
    }

    const draft = await getOrFetchDraft(interaction);

    if (customId === 'ann_cancel_edit') {
      const chId = draft.editingChannelId;
      const msgId = draft.editingMessageId;
      if (chId && msgId) {
        const ch = interaction.guild.channels.cache.get(chId);
        const embed = buildPreviewEmbed({ ...draft, editingChannelId: null, editingMessageId: null, targetChannelId: chId }, interaction.guild);
        embed.setFooter({ text: `Status: Published to #${ch?.name || chId} (Edit Cancelled)` });
        if (interaction.message?.id) announcementDrafts.delete(interaction.message.id);
        return await interaction.update({
          embeds: [embed],
          components: [buildPublishedActionRow(interaction.guild.id, chId, msgId)]
        });
      }
    }

    if (customId === 'ann_save_edit') {
      if (!draft.editingChannelId || !draft.editingMessageId) {
        return await interaction.reply({
          ...cv2.asEphemeral(cv2.warn(`Not Editing | ${WARN_EMOJI}`, 'No published announcement is loaded in this editor.')),
          flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
        });
      }
      const targetChannel = interaction.guild.channels.cache.get(draft.editingChannelId) || await interaction.guild.channels.fetch(draft.editingChannelId).catch(() => null);
      if (!targetChannel) {
        return await interaction.reply({
          ...cv2.asEphemeral(cv2.danger(`Channel Not Found | ${WRONG_EMOJI}`, 'The published announcement channel no longer exists.')),
          flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
        });
      }
      const targetMsg = await targetChannel.messages.fetch(draft.editingMessageId).catch(() => null);
      if (!targetMsg) {
        return await interaction.reply({
          ...cv2.asEphemeral(cv2.danger(`Message Deleted | ${WRONG_EMOJI}`, `Announcement message \`${draft.editingMessageId}\` could not be found in ${formatChannelLink(targetChannel, interaction.guild)}.`)),
          flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
        });
      }
      const config = db.getGuildConfig(interaction.guild.id);
      const color = config?.accentColor || draft.color || 0x5865F2;
      const container = buildAnnouncementContainer(draft, color);

      try {
        await targetMsg.edit({ content: null, embeds: [], components: [container], flags: MessageFlags.IsComponentsV2 });
        db.savePublishedAnnouncement?.(interaction.guild.id, {
          messageId: targetMsg.id,
          channelId: targetChannel.id,
          builderMessageId: interaction.message?.id || null,
          title: draft.title,
          description: draft.description,
          imageUrl: draft.imageUrl,
          thumbnailUrl: draft.thumbnailUrl,
          color,
          updatedBy: interaction.user.id
        });
        const embed = buildPreviewEmbed({ ...draft, editingChannelId: null, editingMessageId: null, targetChannelId: targetChannel.id }, interaction.guild);
        embed.setFooter({ text: `Status: Updated live in #${targetChannel.name || targetChannel.id} | Edit anytime with button or !announce edit` });
        if (interaction.message?.id) announcementDrafts.delete(interaction.message.id);
        return await interaction.update({
          embeds: [embed],
          components: [buildPublishedActionRow(interaction.guild.id, targetChannel.id, targetMsg.id)]
        });
      } catch (e) {
        return await interaction.reply({
          ...cv2.asEphemeral(cv2.danger(`Update Failed | ${WRONG_EMOJI}`, `Failed to edit announcement in ${formatChannelLink(targetChannel, interaction.guild)}: ${e.message}`)),
          flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
        });
      }
    }

    if (customId === 'ann_edit_text') {
      const modal = new ModalBuilder()
        .setCustomId('ann_modal_text')
        .setTitle('Edit Content');

      const titleInput = new TextInputBuilder()
        .setCustomId('ann_title')
        .setLabel('Title')
        .setStyle(TextInputStyle.Short)
        .setRequired(false);

      if (draft.title) titleInput.setValue(String(draft.title).slice(0, 250));

      const descInput = new TextInputBuilder()
        .setCustomId('ann_desc')
        .setLabel('Description (Content)')
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(true);

      if (draft.description) descInput.setValue(String(draft.description).slice(0, 4000));

      modal.addComponents(
        new ActionRowBuilder().addComponents(titleInput),
        new ActionRowBuilder().addComponents(descInput)
      );

      try {
        return await interaction.showModal(modal);
      } catch (err) {
        console.error('[Announce] showModal ann_modal_text error:', err);
        if (!interaction.replied && !interaction.deferred) {
          return await interaction.reply({
            ...cv2.asEphemeral(cv2.danger(`Error | ${WRONG_EMOJI}`, `Failed to open editor: ${err.message}`)),
            flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
          }).catch(() => null);
        }
        return;
      }
    }

    if (customId === 'ann_edit_media') {
      const modal = new ModalBuilder()
        .setCustomId('ann_modal_media')
        .setTitle('Edit Media');

      const imageInput = new TextInputBuilder()
        .setCustomId('ann_image')
        .setLabel('Large Image (URL or Pinterest link)')
        .setPlaceholder('https://example.com/banner.png or pin.it/... (blank to clear)')
        .setStyle(TextInputStyle.Short)
        .setRequired(false);

      if (draft.imageUrl) imageInput.setValue(String(draft.imageUrl).slice(0, 1000));

      const thumbInput = new TextInputBuilder()
        .setCustomId('ann_thumb')
        .setLabel('Thumbnail (URL or Pinterest link)')
        .setPlaceholder('https://example.com/thumb.png or pin.it/... (blank to clear)')
        .setStyle(TextInputStyle.Short)
        .setRequired(false);

      if (draft.thumbnailUrl) thumbInput.setValue(String(draft.thumbnailUrl).slice(0, 1000));

      modal.addComponents(
        new ActionRowBuilder().addComponents(imageInput),
        new ActionRowBuilder().addComponents(thumbInput)
      );

      try {
        return await interaction.showModal(modal);
      } catch (err) {
        console.error('[Announce] showModal ann_modal_media error:', err);
        if (!interaction.replied && !interaction.deferred) {
          return await interaction.reply({
            ...cv2.asEphemeral(cv2.danger(`Error | ${WRONG_EMOJI}`, `Failed to open media editor: ${err.message}`)),
            flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
          }).catch(() => null);
        }
        return;
      }
    }

    if (customId === 'ann_edit_channel') {
      const modal = new ModalBuilder()
        .setCustomId('ann_modal_channel')
        .setTitle('Set Target Channel');

      const chanInput = new TextInputBuilder()
        .setCustomId('ann_channel')
        .setLabel('Channel ID, #mention, or Name')
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setPlaceholder('e.g. 123456789012345678, #announcements');

      if (draft.targetChannelId) chanInput.setValue(draft.targetChannelId);

      modal.addComponents(new ActionRowBuilder().addComponents(chanInput));

      try {
        return await interaction.showModal(modal);
      } catch (err) {
        console.error('[Announce] showModal ann_modal_channel error:', err);
        if (!interaction.replied && !interaction.deferred) {
          return await interaction.reply({
            ...cv2.asEphemeral(cv2.danger(`Error | ${WRONG_EMOJI}`, `Failed to open channel editor: ${err.message}`)),
            flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
          }).catch(() => null);
        }
        return;
      }
    }

    if (customId === 'ann_test') {
      const config = db.getGuildConfig(interaction.guild.id);
      const color = config?.accentColor || draft.color || 0x5865F2;
      const container = buildAnnouncementContainer(draft, color);

      if (!container.components || container.components.length === 0) {
        return await interaction.reply({
          ...cv2.asEphemeral(cv2.warn(`Empty Announcement | ${WARN_EMOJI}`, 'Your announcement does not have any content, title, or media yet. Click **Edit Content** to add text.')),
          flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
        });
      }

      const testContainer = JSON.parse(JSON.stringify(container));
      testContainer.components.push(
        { type: 14, divider: true },
        {
          type: 1,
          components: [
            {
              type: 2,
              style: 2,
              label: 'Send Test to Current Channel',
              custom_id: 'ann_test_send_channel'
            }
          ]
        }
      );

      return await interaction.reply({
        components: [testContainer],
        flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
      });
    }

    if (customId === 'ann_test_send_channel') {
      const comps = interaction.message?.components || [];
      const container = comps.find(c => c.type === 17);
      if (!container) {
        return await interaction.reply({
          ...cv2.asEphemeral(cv2.warn(`Test Error | ${WARN_EMOJI}`, 'Could not locate announcement preview to dispatch.')),
          flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
        });
      }

      const rawContainer = container.toJSON ? container.toJSON() : JSON.parse(JSON.stringify(container));
      if (rawContainer.components && Array.isArray(rawContainer.components)) {
        rawContainer.components = rawContainer.components.filter(c => c.type !== 1);
        if (rawContainer.components.length > 0 && rawContainer.components[rawContainer.components.length - 1].type === 14) {
          rawContainer.components.pop();
        }
      }

      try {
        await interaction.channel.send({ components: [rawContainer], flags: MessageFlags.IsComponentsV2 });
        return await interaction.reply({
          ...cv2.asEphemeral(cv2.success(`Test Dispatched | ${TICK_EMOJI}`, `A live preview test of your announcement was dispatched to ${formatChannelLink(interaction.channel, interaction.guild)}.`)),
          flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
        });
      } catch (err) {
        return await interaction.reply({
          ...cv2.asEphemeral(cv2.danger(`Test Dispatch Failed | ${WRONG_EMOJI}`, `Failed to send test message: ${err.message}`)),
          flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
        });
      }
    }

    if (customId === 'ann_publish') {
      if (!draft.targetChannelId) {
        return await interaction.reply({
          ...cv2.asEphemeral(cv2.warn(`Target Channel Required | ${WARN_EMOJI}`, 'You must set a target channel first by clicking **Set Channel**.')),
          flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
        });
      }

      const targetChannel = interaction.guild.channels.cache.get(draft.targetChannelId) || await interaction.guild.channels.fetch(draft.targetChannelId).catch(() => null);
      if (!targetChannel) {
        return await interaction.reply({
          ...cv2.asEphemeral(cv2.danger(`Channel Not Found | ${WRONG_EMOJI}`, 'Target channel not found. Please provide a valid Channel ID or mention.')),
          flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
        });
      }

      const config = db.getGuildConfig(interaction.guild.id);
      const color = config?.accentColor || draft.color || 0x5865F2;
      const container = buildAnnouncementContainer(draft, color);

      try {
        const publishedMsg = await targetChannel.send({ components: [container], flags: MessageFlags.IsComponentsV2 });

        // Persist permanently so published announcements can be edited anytime (even after restarts)
        db.savePublishedAnnouncement?.(interaction.guild.id, {
          messageId: publishedMsg.id,
          channelId: targetChannel.id,
          builderMessageId: interaction.message?.id || null,
          authorId: draft.authorId || interaction.user.id,
          title: draft.title,
          description: draft.description,
          imageUrl: draft.imageUrl,
          thumbnailUrl: draft.thumbnailUrl,
          color,
          publishedAt: Date.now(),
          updatedBy: interaction.user.id
        });

        const publishedRow = buildPublishedActionRow(interaction.guild.id, targetChannel.id, publishedMsg.id);
        const embed = buildPreviewEmbed(draft, interaction.guild);
        embed.setFooter({ text: `Status: Published to #${targetChannel.name || draft.targetChannelId} | Edit anytime with button or !announce edit` });

        if (interaction.message?.id) announcementDrafts.delete(interaction.message.id);

        return await interaction.update({ embeds: [embed], components: [publishedRow] });
      } catch (e) {
        return await interaction.reply({
          ...cv2.asEphemeral(cv2.danger(`Dispatch Failed | ${WRONG_EMOJI}`, `Failed to send announcement to ${formatChannelLink(targetChannel, interaction.guild)}: ${e.message}. Please check my channel permissions.`)),
          flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
        });
      }
    }
  }

  if (interaction.isModalSubmit()) {
    const customId = interaction.customId;

    if (customId === 'ann_modal_load_target') {
      await interaction.deferUpdate().catch(() => null);
      const rawTarget = interaction.fields.getTextInputValue('ann_target')?.trim() || '';
      const target = parseAnnouncementTarget(rawTarget, interaction.channel?.id);
      if (!target) {
        return await interaction.followUp({
          ...cv2.asEphemeral(cv2.warn(`Invalid Target | ${WARN_EMOJI}`, `Enter a valid Discord **message link**, \`#channel <messageId>\`, or bare **message ID** (15–22 digits).`)),
          flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
        }).catch(() => null);
      }
      const resolved = await resolveLiveAnnouncementDraft(interaction.guild, target, interaction.user.id, interaction.channel);
      if (!resolved.ok) {
        return await interaction.followUp({
          ...cv2.asEphemeral(cv2.danger(`Cannot Load Announcement | ${WRONG_EMOJI}`, resolved.error)),
          flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
        }).catch(() => null);
      }

      // If opened from the main builder embed, switch it directly into Live Edit Mode;
      // if opened from the ephemeral picker card, send a fresh Live Edit card into the channel.
      const isBuilderEmbed = Boolean(interaction.message?.embeds?.length > 0);
      if (isBuilderEmbed) {
        if (interaction.message?.id) announcementDrafts.set(interaction.message.id, resolved.draft);
        return await interaction.editReply({
          embeds: [buildPreviewEmbed(resolved.draft, interaction.guild)],
          components: buildAnnouncementRows(resolved.draft, interaction.guild.id)
        });
      }
      const sent = await interaction.channel.send({
        embeds: [buildPreviewEmbed(resolved.draft, interaction.guild)],
        components: buildAnnouncementRows(resolved.draft, interaction.guild.id)
      });
      announcementDrafts.set(sent.id, resolved.draft);
      return await interaction.editReply(cv2.success(
        `Editor Opened | ${TICK_EMOJI}`,
        `> ${BULLET_EMOJI} Loaded announcement from ${formatChannelLink(resolved.targetChannel, interaction.guild)} for live editing.`
      )).catch(() => null);
    }

    const draft = await getOrFetchDraft(interaction);
    const rows = buildAnnouncementRows(draft, interaction.guild?.id);

    if (customId === 'ann_modal_text') {
      const rawTitle = interaction.fields.getTextInputValue('ann_title')?.trim();
      const desc = interaction.fields.getTextInputValue('ann_desc')?.trim();

      draft.title = rawTitle ? stripHeadingGlyph(rawTitle) : null;
      draft.description = desc || null;
      draft.lastUpdated = Date.now();
      if (interaction.message?.id) announcementDrafts.set(interaction.message.id, draft);

      return await interaction.update({ embeds: [buildPreviewEmbed(draft, interaction.guild)], components: rows });
    }

    if (customId === 'ann_modal_media') {
      await interaction.deferUpdate().catch(() => null);
      let image = interaction.fields.getTextInputValue('ann_image')?.trim() || null;
      let thumb = interaction.fields.getTextInputValue('ann_thumb')?.trim() || null;

      if (image) image = image.replace(/^<|>$/g, '').trim();
      if (thumb) thumb = thumb.replace(/^<|>$/g, '').trim();
      if (image && ['none', 'off', 'clear'].includes(image.toLowerCase())) image = null;
      if (thumb && ['none', 'off', 'clear'].includes(thumb.toLowerCase())) thumb = null;

      if (image && isPinterestUrl(image)) image = await resolveMediaUrl(image);
      if (thumb && isPinterestUrl(thumb)) thumb = await resolveMediaUrl(thumb);

      draft.imageUrl = (image && /^https?:\/\//i.test(image)) ? image : null;
      draft.thumbnailUrl = (thumb && /^https?:\/\//i.test(thumb)) ? thumb : null;
      draft.lastUpdated = Date.now();
      if (interaction.message?.id) announcementDrafts.set(interaction.message.id, draft);

      return await interaction.editReply({ embeds: [buildPreviewEmbed(draft, interaction.guild)], components: rows });
    }

    if (customId === 'ann_modal_channel') {
      let chanInput = interaction.fields.getTextInputValue('ann_channel')?.trim() || '';
      chanInput = chanInput.replace(/[<#>]/g, '').trim();

      let target = null;
      if (SNOWFLAKE_RE.test(chanInput)) {
        target = interaction.guild.channels.cache.get(chanInput) || await interaction.guild.channels.fetch(chanInput).catch(() => null);
      }
      if (!target) {
        target = interaction.guild.channels.cache.find(c => c.name.toLowerCase() === chanInput.toLowerCase() && c.isTextBased());
      }

      if (!target) {
        return await interaction.reply({
          ...cv2.asEphemeral(cv2.danger(`Invalid Channel | ${WRONG_EMOJI}`, 'Please provide a valid text Channel ID, #mention, or channel name.')),
          flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
        });
      }

      draft.targetChannelId = target.id;
      draft.lastUpdated = Date.now();
      if (interaction.message?.id) announcementDrafts.set(interaction.message.id, draft);

      return await interaction.update({ embeds: [buildPreviewEmbed(draft, interaction.guild)], components: rows });
    }
  }
}
