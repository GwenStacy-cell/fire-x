import {
  PermissionFlagsBits,
  ChannelType,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ChannelSelectMenuBuilder,
  MessageFlags,
  AttachmentBuilder
} from 'discord.js';
import db from '../database.js';
import cv2 from '../cv2.js';
import {
  getRandomHeadingGlyph,
  BULLET_EMOJI,
  TICK_EMOJI,
  WRONG_EMOJI,
  WARN_EMOJI,
  UPTIME_EMOJI,
  BOUNCING_HEART
} from '../utils/emojis.js';
import {
  isExtraOwnerOrHigher,
  cleanDisplayName,
  formatUserLink,
  formatChannelLink,
  resolveGuildTargetUser
} from '../utils/helpers.js';
import { generateIntroCard } from '../utils/introCard.js';

const BOUNCING_HEART_ID = '1574534881776640010';
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatJoinDate(joinedAt) {
  const d = joinedAt ? new Date(joinedAt) : new Date();
  if (Number.isNaN(d.getTime())) return 'Joined Today';
  return `Joined ${MONTH_NAMES[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

function appendRowToCV2(payload, row) {
  if (!payload || !row) return payload;
  const rowJson = typeof row.toJSON === 'function' ? row.toJSON() : row;
  const container = payload.components?.[0];
  if (container && Array.isArray(container.components)) {
    const last = container.components[container.components.length - 1];
    const hasFooter = last && last.type === 10 && typeof last.content === 'string' && last.content.trim().startsWith('-#');
    const insertIdx = hasFooter
      ? Math.max(1, container.components.length - (container.components[container.components.length - 2]?.type === 14 ? 2 : 1))
      : container.components.length;
    container.components.splice(insertIdx, 0, { type: 14, divider: true }, rowJson);
    return cv2.sanitizeCV2Payload(payload);
  }
  return cv2.sanitizeCV2Payload({
    ...payload,
    components: [...(payload.components || []), rowJson]
  });
}

function estimateMemberNumber(guild, member) {
  if (!guild) return 1;
  const targetTs = member?.joinedTimestamp || 0;
  if (targetTs && guild.members?.cache?.size > 1 && guild.members.cache.size >= (guild.memberCount || 0) * 0.6) {
    let earlier = 1;
    for (const m of guild.members.cache.values()) {
      if (m.id !== member.id && m.joinedTimestamp && m.joinedTimestamp < targetTs) {
        earlier += 1;
      }
    }
    return earlier;
  }
  return guild.memberCount || guild.members?.cache?.size || 1;
}

async function resolveTargetChannelById(guild, channelId) {
  if (!guild || !channelId) return null;
  const cached = guild.channels?.cache?.get(channelId);
  if (cached) return cached;
  return await guild.channels?.fetch?.(channelId).catch(() => null);
}

/**
 * Builds the sleek persistent Intro Panel posted in an introductions channel.
 */
export function buildIntroPanelPayload(guild, cfg = {}) {
  const totalIntros = Object.keys(db.cache.intros?.[guild.id] || {}).length;
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('intro_open')
      .setLabel('Introduce Yourself')
      .setEmoji({ id: BOUNCING_HEART_ID, animated: true })
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('intro_mine')
      .setLabel('View My Card')
      .setStyle(ButtonStyle.Secondary)
  );

  const container = {
    type: 17,
    components: [
      {
        type: 10,
        content:
          `# ${getRandomHeadingGlyph()} Community Introductions | ${TICK_EMOJI}\n` +
          `> -# ${UPTIME_EMOJI} Introduce yourself to **${guild.name}** with a quick **1-step card** — your answers render into a **${guild.name}** Discord profile card featuring your server logo & avatar.\n\n` +
          `> ${BULLET_EMOJI} **5 Quick Fields:** \`Nickname\` · \`About Me\` · \`Hobbies\` · \`Favorite Games\` · \`Favorite Foods\`\n` +
          `> ${BULLET_EMOJI} **Saved Profiles:** \`${totalIntros}\` member${totalIntros === 1 ? '' : 's'} introduced`
      },
      { type: 14, divider: true },
      row.toJSON(),
      { type: 14, divider: true },
      { type: 10, content: '-# **Athena Prime Member Profiles · 1-Step Custom Artwork**' }
    ]
  };

  return cv2.sanitizeCV2Payload({
    components: [container],
    flags: MessageFlags.IsComponentsV2
  });
}

/**
 * Builds the Extra Owner / Server Owner setup configuration dashboard for !intro.
 */
export async function buildIntroSetupPanel(guild, notice = null) {
  const cfg = db.getIntroConfig(guild.id) || {};
  const ch = cfg.channelId ? await resolveTargetChannelById(guild, cfg.channelId) : null;
  const chDisplay = ch ? formatChannelLink(ch, guild) : '`Not Bound`';
  const totalIntros = Object.keys(db.cache.intros?.[guild.id] || {}).length;
  const stickyOn = cfg.stickyPanel !== false;
  const active = Boolean(cfg.enabled && ch);

  const channelMenu = new ActionRowBuilder().addComponents(
    new ChannelSelectMenuBuilder()
      .setCustomId('intro_channel_select')
      .setPlaceholder('Select #introductions channel...')
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
  );

  const btnRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('intro_setup_deploy')
      .setLabel('Deploy Panel Here')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId('intro_setup_sticky')
      .setLabel(`Sticky Panel: ${stickyOn ? 'ON' : 'OFF'}`)
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('intro_setup_toggle')
      .setLabel(active ? 'Disable System' : 'Enable System')
      .setStyle(active ? ButtonStyle.Danger : ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('intro_open')
      .setLabel('Create My Intro')
      .setStyle(ButtonStyle.Primary)
  );

  const desc =
    (notice ? `> ${TICK_EMOJI} **${notice}**\n\n` : '') +
    `-# ${UPTIME_EMOJI} Configure where **Member Intro Artwork Cards** are posted and manage the 1-step intro prompt.\n\n` +
    `> ${BULLET_EMOJI} **Status:** \`${active ? 'ENABLED' : 'DISABLED'}\`\n` +
    `> ${BULLET_EMOJI} **Intro Channel:** ${chDisplay}\n` +
    `> ${BULLET_EMOJI} **Auto-Sticky Panel:** \`${stickyOn ? 'Enabled (stays at bottom)' : 'Disabled'}\`\n` +
    `> ${BULLET_EMOJI} **Member Cards Created:** \`${totalIntros}\`\n` +
    `> ${BULLET_EMOJI} **Questions Asked:** \`Nickname\`, \`About Me\`, \`Hobbies\`, \`Favorite Games\`, \`Favorite Foods\``;

  const container = {
    type: 17,
    components: [
      {
        type: 10,
        content: `# ${getRandomHeadingGlyph()} Member Introductions Matrix | ${active ? TICK_EMOJI : WARN_EMOJI}\n${desc}`
      },
      { type: 14, divider: true },
      channelMenu.toJSON(),
      btnRow.toJSON(),
      { type: 14, divider: true },
      { type: 10, content: '-# **Athena Prime Community Profiles · Use !intro setup #channel**' }
    ]
  };

  return cv2.sanitizeCV2Payload({
    components: [container],
    flags: MessageFlags.IsComponentsV2
  });
}

/**
 * Builds the public intro showcase card CV2 payload holding the generated PNG artwork.
 */
export function buildIntroShowcasePayload(guild, targetUserOrMember, entry, pngBuffer) {
  const waves = Array.isArray(entry?.waves) ? entry.waves : [];
  const targetId = targetUserOrMember?.id || entry?.userId || '';
  const userLink = formatUserLink(targetUserOrMember || targetId, guild);

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`intro_wave_${targetId}`)
      .setLabel(`Wave Hello (${waves.length})`)
      .setEmoji({ id: BOUNCING_HEART_ID, animated: true })
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('intro_open')
      .setLabel('Introduce Yourself')
      .setStyle(ButtonStyle.Primary)
  );

  const container = {
    type: 17,
    components: [
      {
        type: 10,
        content:
          `# ${getRandomHeadingGlyph()} Member Introduction | ${TICK_EMOJI}\n` +
          `> -# ${UPTIME_EMOJI} Say hello to ${userLink} in **${guild.name}**!`
      },
      {
        type: 12,
        items: [{ media: { url: 'attachment://intro_card.png' } }]
      },
      { type: 14, divider: true },
      row.toJSON(),
      { type: 14, divider: true },
      { type: 10, content: '-# **Athena Prime Member Profiles · Community Showcase**' }
    ]
  };

  return {
    ...cv2.sanitizeCV2Payload({
      components: [container],
      flags: MessageFlags.IsComponentsV2
    }),
    files: [new AttachmentBuilder(pngBuffer, { name: 'intro_card.png' })]
  };
}

/**
 * Renders an intro card buffer for a guild member + stored intro answers.
 */
export async function renderMemberIntroBuffer(guild, memberOrUser, entry) {
  const user = memberOrUser?.user || memberOrUser;
  const member = memberOrUser?.joinedTimestamp ? memberOrUser : await guild?.members?.fetch?.(user?.id).catch(() => null);
  const avatarUrl = (member || user)?.displayAvatarURL?.({ extension: 'png', size: 512 }) || null;
  const guildIconUrl = guild?.iconURL?.({ extension: 'png', size: 256 }) || null;
  const displayName = cleanDisplayName(member?.displayName || user?.globalName || user?.username || entry?.name || 'Member');
  const nickname = cleanDisplayName(entry?.name || displayName);
  const username = user?.username || cleanDisplayName(entry?.name || 'member').toLowerCase().replace(/\s+/g, '');
  const presenceStatus = member?.presence?.status || 'online';

  // Graceful fallback for existing saved cards migrated from previous schema
  const about = entry?.about || entry?.vibe || '';
  const hobbies = entry?.hobbies || entry?.interests || '';
  const games = entry?.games || '';
  const foods = entry?.foods || '';

  return await generateIntroCard({
    guildName: guild?.name || 'Discord Server',
    guildIconUrl,
    nickname,
    displayName,
    name: nickname,
    username,
    avatarUrl,
    presenceStatus,
    about,
    hobbies,
    games,
    foods,
    joinedLabel: formatJoinDate(member?.joinedTimestamp || entry?.joinedAt || Date.now()),
    memberNumber: estimateMemberNumber(guild, member)
  });
}

function buildIntroModal(existing = null, defaultName = '') {
  const modal = new ModalBuilder()
    .setCustomId('intro_modal_submit')
    .setTitle('Introduce Yourself');

  modal.addComponents(
    new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId('intro_name')
        .setLabel('Nickname')
        .setPlaceholder('Your server nickname or what everyone should call you')
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setMaxLength(28)
        .setValue(String(existing?.name || defaultName || '').slice(0, 28))
    ),
    new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId('intro_about')
        .setLabel('About Me')
        .setPlaceholder('A few words about you, your vibe, or what brings you here...')
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(true)
        .setMaxLength(160)
        .setValue(String(existing?.about || existing?.vibe || '').slice(0, 160))
    ),
    new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId('intro_hobbies')
        .setLabel('Hobbies (Comma separated)')
        .setPlaceholder('e.g. Gaming, Anime, Music, Voice Chats')
        .setStyle(TextInputStyle.Short)
        .setRequired(false)
        .setMaxLength(90)
        .setValue(String(existing?.hobbies || existing?.interests || '').slice(0, 90))
    ),
    new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId('intro_games')
        .setLabel('Favorite Games (Comma separated)')
        .setPlaceholder('e.g. Valorant, GTA V, BGMI, Minecraft')
        .setStyle(TextInputStyle.Short)
        .setRequired(false)
        .setMaxLength(90)
        .setValue(String(existing?.games || '').slice(0, 90))
    ),
    new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId('intro_foods')
        .setLabel('Favorite Foods (Comma separated)')
        .setPlaceholder('e.g. Biryani, Ramen, Pizza')
        .setStyle(TextInputStyle.Short)
        .setRequired(false)
        .setMaxLength(90)
        .setValue(String(existing?.foods || '').slice(0, 90))
    )
  );

  return modal;
}

async function rotateStickyIntroPanel(guild, channel, cfg) {
  if (!guild || !channel || cfg?.stickyPanel === false) return null;
  if (cfg?.panelMessageId) {
    const prevChannel = cfg.panelChannelId ? await resolveTargetChannelById(guild, cfg.panelChannelId) : channel;
    if (prevChannel?.messages?.fetch) {
      const oldMsg = await prevChannel.messages.fetch(cfg.panelMessageId).catch(() => null);
      if (oldMsg) await oldMsg.delete().catch(() => null);
    }
  }
  const panelPayload = buildIntroPanelPayload(guild, cfg);
  const sentPanel = await channel.send(panelPayload).catch(() => null);
  if (sentPanel?.id) {
    db.setIntroConfig(guild.id, {
      panelChannelId: channel.id,
      panelMessageId: sentPanel.id
    });
  }
  return sentPanel;
}

/**
 * Handles all !intro buttons, select menus, and modal submissions.
 */
export async function handleIntroInteraction(interaction) {
  if (!interaction?.guild) {
    return interaction?.reply?.({
      content: `-# ${WARN_EMOJI} Member introductions are available inside servers only.`,
      flags: MessageFlags.Ephemeral
    }).catch(() => null);
  }

  const guild = interaction.guild;
  const customId = interaction.customId || '';

  // 1. Open concise 1-step 5-field intro modal
  if (interaction.isButton() && customId === 'intro_open') {
    const existing = db.getMemberIntro(guild.id, interaction.user.id);
    const defaultName = cleanDisplayName(interaction.member?.displayName || interaction.user.globalName || interaction.user.username);
    const modal = buildIntroModal(existing, defaultName);
    return interaction.showModal(modal).catch(async () => {
      if (!interaction.replied && !interaction.deferred) {
        await interaction.reply({ content: `-# ${WRONG_EMOJI} Could not open intro form right now. Please click again.`, flags: MessageFlags.Ephemeral }).catch(() => null);
      }
    });
  }

  // 2. View caller's own saved intro card ephemerally
  if (interaction.isButton() && customId === 'intro_mine') {
    const entry = db.getMemberIntro(guild.id, interaction.user.id);
    if (!entry) {
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('intro_open').setLabel('Introduce Yourself').setStyle(ButtonStyle.Primary)
      );
      const infoPayload = appendRowToCV2(
        cv2.info(
          `No Intro Card Yet | ${WARN_EMOJI}`,
          `> ${BULLET_EMOJI} You haven't created your introduction card in **${guild.name}** yet.\n> ${BULLET_EMOJI} Click **Introduce Yourself** below to make one in 10 seconds!`
        ),
        row
      );
      return interaction.reply({
        ...infoPayload,
        flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
      }).catch(() => null);
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => null);
    const buf = await renderMemberIntroBuffer(guild, interaction.member || interaction.user, entry);
    if (!buf) {
      return interaction.editReply(cv2.danger(`Render Failed | ${WRONG_EMOJI}`, 'Canvas artwork engine is unavailable on this host right now.')).catch(() => null);
    }
    const payload = buildIntroShowcasePayload(guild, interaction.member || interaction.user, entry, buf);
    return interaction.editReply(payload).catch(() => null);
  }

  // 3. Wave Hello reaction toggle on showcase card (preserves existing attachment URL seamlessly)
  if (interaction.isButton() && customId.startsWith('intro_wave_')) {
    const targetUserId = customId.replace('intro_wave_', '');
    if (targetUserId === interaction.user.id) {
      return interaction.reply({
        content: `-# ${WARN_EMOJI} Let other members wave hello to your card!`,
        flags: MessageFlags.Ephemeral
      }).catch(() => null);
    }

    const res = db.toggleIntroWave(guild.id, targetUserId, interaction.user.id);
    if (!res.ok) {
      return interaction.reply({
        content: `-# ${WARN_EMOJI} This intro record could not be updated right now.`,
        flags: MessageFlags.Ephemeral
      }).catch(() => null);
    }

    try {
      const rawMsg = interaction.message;
      const firstComp = rawMsg?.components?.[0];
      const containerJson = typeof firstComp?.toJSON === 'function'
        ? firstComp.toJSON()
        : (firstComp ? JSON.parse(JSON.stringify(firstComp)) : null);

      if (containerJson && Array.isArray(containerJson.components)) {
        for (const child of containerJson.components) {
          if (child.type === 1 && Array.isArray(child.components)) {
            for (const btn of child.components) {
              if (btn.custom_id === customId) {
                btn.label = `Wave Hello (${res.count})`;
              }
            }
          }
        }
        const existingAttachments = [...(rawMsg.attachments?.values?.() || [])].map((a) => ({
          id: a.id,
          filename: a.name,
          description: a.description
        }));
        const updatePayload = cv2.sanitizeCV2Payload({
          components: [containerJson],
          flags: MessageFlags.IsComponentsV2
        });
        if (existingAttachments.length > 0) updatePayload.attachments = existingAttachments;
        return await interaction.update(updatePayload);
      }
    } catch {}

    return interaction.reply({
      content: `-# ${TICK_EMOJI} ${res.waved ? 'Waved hello' : 'Removed wave'} (${res.count} total)!`,
      flags: MessageFlags.Ephemeral
    }).catch(() => null);
  }

  // 4. Submit Intro Modal -> Persist -> Render Image -> Post to #introductions -> Sticky Panel
  if (interaction.isModalSubmit() && customId === 'intro_modal_submit') {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => null);

    const name = interaction.fields.getTextInputValue('intro_name')?.trim() || cleanDisplayName(interaction.member?.displayName || interaction.user.username);
    const about = interaction.fields.getTextInputValue('intro_about')?.trim() || '';
    const hobbies = interaction.fields.getTextInputValue('intro_hobbies')?.trim() || '';
    const games = interaction.fields.getTextInputValue('intro_games')?.trim() || '';
    const foods = interaction.fields.getTextInputValue('intro_foods')?.trim() || '';

    const cfg = db.getIntroConfig(guild.id) || {};
    const boundChannel = cfg.channelId ? await resolveTargetChannelById(guild, cfg.channelId) : null;
    const destChannel = boundChannel || interaction.channel;

    const entry = db.setMemberIntro(guild.id, interaction.user.id, {
      userId: interaction.user.id,
      name,
      about,
      hobbies,
      games,
      foods,
      joinedAt: interaction.member?.joinedTimestamp || Date.now()
    });

    const pngBuf = await renderMemberIntroBuffer(guild, interaction.member || interaction.user, entry);
    if (!pngBuf) {
      return interaction.editReply(cv2.danger(`Card Render Error | ${WRONG_EMOJI}`, 'Could not render your intro card image cleanly.')).catch(() => null);
    }

    const showcasePayload = buildIntroShowcasePayload(guild, interaction.member || interaction.user, entry, pngBuf);
    const postedMsg = await destChannel?.send?.(showcasePayload).catch(() => null);

    if (!postedMsg) {
      return interaction.editReply(cv2.danger(
        `Permission Error | ${WRONG_EMOJI}`,
        `Could not post your Intro Card in ${destChannel ? formatChannelLink(destChannel, guild) : 'the channel'}. Please verify Athena has **Send Messages** & **Attach Files**.`
      )).catch(() => null);
    }

    db.setMemberIntro(guild.id, interaction.user.id, {
      messageId: postedMsg.id,
      channelId: destChannel.id
    });

    if (cfg.channelId && destChannel.id === cfg.channelId && cfg.stickyPanel !== false) {
      await rotateStickyIntroPanel(guild, destChannel, cfg).catch(() => null);
    }

    const cardUrl = `https://discord.com/channels/${guild.id}/${destChannel.id}/${postedMsg.id}`;
    return interaction.editReply(cv2.success(
      `Intro Card Posted | ${TICK_EMOJI}`,
      `> ${BULLET_EMOJI} Your custom introduction card is now live in ${formatChannelLink(destChannel, guild)}: **[Jump to Intro Card](${cardUrl})**`
    )).catch(() => null);
  }

  // 5. Admin / Extra Owner setup controls
  const isAdmin = isExtraOwnerOrHigher(interaction.user.id, guild);
  if (customId.startsWith('intro_setup_') || customId === 'intro_channel_select' || customId === 'intro_admin_panel') {
    if (!isAdmin) {
      return interaction.reply({
        content: `-# ${WRONG_EMOJI} Only the **Server Owner**, **Extra Owners**, or **Bot Owner** can configure Member Introductions.`,
        flags: MessageFlags.Ephemeral
      }).catch(() => null);
    }

    if (interaction.isButton() && customId === 'intro_admin_panel') {
      await interaction.deferUpdate().catch(() => null);
      const panel = await buildIntroSetupPanel(guild);
      return interaction.editReply(panel).catch(() => null);
    }

    if (interaction.isChannelSelectMenu() && customId === 'intro_channel_select') {
      await interaction.deferUpdate().catch(() => null);
      const pickedId = interaction.values?.[0];
      if (pickedId) {
        db.setIntroConfig(guild.id, { enabled: true, channelId: pickedId });
      }
      const chObj = pickedId ? await resolveTargetChannelById(guild, pickedId) : null;
      const cleanNotice = chObj ? `Bound intro showcase channel to ${formatChannelLink(chObj, guild)}. Click Deploy Panel Here to post it!` : null;
      return interaction.editReply(await buildIntroSetupPanel(guild, cleanNotice)).catch(() => null);
    }

    if (interaction.isButton() && customId === 'intro_setup_toggle') {
      await interaction.deferUpdate().catch(() => null);
      const cur = db.getIntroConfig(guild.id) || {};
      const nextOn = !cur.enabled;
      db.setIntroConfig(guild.id, { enabled: nextOn });
      return interaction.editReply(await buildIntroSetupPanel(guild, `Member Introductions ${nextOn ? 'ENABLED' : 'DISABLED'}.`)).catch(() => null);
    }

    if (interaction.isButton() && customId === 'intro_setup_sticky') {
      await interaction.deferUpdate().catch(() => null);
      const cur = db.getIntroConfig(guild.id) || {};
      const nextSticky = cur.stickyPanel === false;
      db.setIntroConfig(guild.id, { stickyPanel: nextSticky });
      return interaction.editReply(await buildIntroSetupPanel(guild, `Auto-sticky panel set to ${nextSticky ? 'ON' : 'OFF'}.`)).catch(() => null);
    }

    if (interaction.isButton() && customId === 'intro_setup_deploy') {
      await interaction.deferUpdate().catch(() => null);
      const cur = db.getIntroConfig(guild.id) || {};
      const targetChannel = (cur.channelId ? await resolveTargetChannelById(guild, cur.channelId) : null) || interaction.channel;
      const updatedCfg = db.setIntroConfig(guild.id, {
        enabled: true,
        channelId: targetChannel.id,
        panelChannelId: targetChannel.id
      });
      await rotateStickyIntroPanel(guild, targetChannel, updatedCfg).catch(() => null);
      return interaction.editReply(await buildIntroSetupPanel(guild, `Deployed Introduction Panel to ${formatChannelLink(targetChannel, guild)}.`)).catch(() => null);
    }
  }

  return false;
}

export const commands = [
  {
    name: 'intro',
    aliases: [
      'introduce', 'intropanel', 'setintro', 'myintro', 'introcard',
      'introduction', 'introductions', 'editintro', 'viewintro', 'memberintro', 'discordcard'
    ],
    description: 'Create custom member introduction card artwork or setup the server intro panel',
    category: 'utility',
    permissions: [],
    options: [
      {
        name: 'action',
        description: 'Choose action: create, view, setup, config, or disable',
        type: 3,
        required: false,
        choices: [
          { name: 'Introduce Yourself (1-Step Card)', value: 'create' },
          { name: 'View Member Intro Card', value: 'view' },
          { name: 'Deploy Intro Panel Here (Owner/Extra Owner)', value: 'setup' },
          { name: 'Open Intro Setup Controls (Owner/Extra Owner)', value: 'config' },
          { name: 'Disable Intro Panel (Owner/Extra Owner)', value: 'disable' }
        ]
      },
      {
        name: 'member',
        description: 'Member whose intro card to view',
        type: 6,
        required: false
      },
      {
        name: 'channel',
        description: 'Channel for the persistent intro showcase & panel',
        type: 7,
        required: false
      }
    ],

    async executePrefix(message, args) {
      if (!message.guild) {
        return message.reply(cv2.warn(`Server Required | ${WARN_EMOJI}`, 'Member Introductions can only be used inside a Discord server.')).catch(() => null);
      }

      const guild = message.guild;
      const sub = String(args[0] || '').toLowerCase().trim();
      const isAdmin = isExtraOwnerOrHigher(message.author.id, guild);

      // Admin Setup / Panel Deployment
      if (['setup', 'panel', 'set', 'bind'].includes(sub)) {
        if (!isAdmin) {
          return message.reply(cv2.danger(`Access Denied | ${WRONG_EMOJI}`, 'Only the **Server Owner**, **Extra Owners**, or **Bot Owner** can set up the Introduction Panel.'));
        }
        const mentionedCh = message.mentions?.channels?.first?.();
        const chIdArg = args[1]?.replace(/[<#>]/g, '').trim();
        const targetCh = mentionedCh || (/^\d{15,22}$/.test(chIdArg || '') ? await resolveTargetChannelById(guild, chIdArg) : null) || message.channel;

        if (!targetCh?.isTextBased?.()) {
          return message.reply(cv2.warn(`Invalid Channel | ${WARN_EMOJI}`, 'Please specify a valid text channel for member introductions.'));
        }

        const cfg = db.setIntroConfig(guild.id, {
          enabled: true,
          channelId: targetCh.id,
          panelChannelId: targetCh.id,
          stickyPanel: db.getIntroConfig(guild.id)?.stickyPanel !== false
        });
        const sent = await rotateStickyIntroPanel(guild, targetCh, cfg);
        if (!sent) {
          return message.reply(cv2.danger(`Delivery Failed | ${WRONG_EMOJI}`, `Could not post the Intro Panel in ${formatChannelLink(targetCh, guild)}. Verify Athena has **Send Messages** permission.`));
        }
        return message.reply(cv2.success(
          `Intro Panel Deployed | ${TICK_EMOJI}`,
          `> ${BULLET_EMOJI} **Channel:** ${formatChannelLink(targetCh, guild)}\n` +
          `> ${BULLET_EMOJI} Members can click **Introduce Yourself** for a fast **1-step 5-field** custom card with their avatar.`
        ));
      }

      if (['config', 'settings', 'manage'].includes(sub)) {
        if (!isAdmin) {
          return message.reply(cv2.danger(`Access Denied | ${WRONG_EMOJI}`, 'Only the **Server Owner**, **Extra Owners**, or **Bot Owner** can configure Introductions.'));
        }
        return message.reply(await buildIntroSetupPanel(guild));
      }

      if (['disable', 'off', 'reset'].includes(sub)) {
        if (!isAdmin) {
          return message.reply(cv2.danger(`Access Denied | ${WRONG_EMOJI}`, 'Only the **Server Owner**, **Extra Owners**, or **Bot Owner** can disable Introductions.'));
        }
        if (sub === 'reset') {
          db.setIntroConfig(guild.id, { enabled: false, channelId: null, panelChannelId: null, panelMessageId: null });
          return message.reply(cv2.success(`Intro Setup Cleared | ${TICK_EMOJI}`, 'Unbound the introduction channel and reset panel configuration.'));
        }
        db.setIntroConfig(guild.id, { enabled: false });
        return message.reply(cv2.success(`Intro System Disabled | ${TICK_EMOJI}`, 'Member introduction panel setup has been disabled for this server.'));
      }

      // View a member's intro card (!intro view [@user] or !intro @user)
      const mentionedTarget = await resolveGuildTargetUser(message, args[sub === 'view' || sub === 'card' ? 1 : 0]).catch(() => null);
      if (['view', 'card', 'profile'].includes(sub) || mentionedTarget) {
        const targetUser = mentionedTarget || message.author;
        const entry = db.getMemberIntro(guild.id, targetUser.id);
        if (!entry) {
          const warnPayload = cv2.warn(
            `No Intro Card Found | ${WARN_EMOJI}`,
            `> ${BULLET_EMOJI} ${formatUserLink(targetUser, guild)} hasn't created an introduction card in **${guild.name}** yet.`
          );
          if (targetUser.id === message.author.id) {
            const btnRow = new ActionRowBuilder().addComponents(
              new ButtonBuilder().setCustomId('intro_open').setLabel('Introduce Yourself').setStyle(ButtonStyle.Primary)
            );
            return message.reply(appendRowToCV2(warnPayload, btnRow));
          }
          return message.reply(warnPayload);
        }
        const pngBuf = await renderMemberIntroBuffer(guild, targetUser, entry);
        if (!pngBuf) {
          return message.reply(cv2.danger(`Render Error | ${WRONG_EMOJI}`, 'Could not generate intro card image right now.'));
        }
        return message.reply(buildIntroShowcasePayload(guild, targetUser, entry, pngBuf));
      }

      // Admin hitting bare !intro with no channel set -> Setup Hub
      const cfg = db.getIntroConfig(guild.id);
      if (isAdmin && !cfg?.channelId && sub !== 'create' && sub !== 'edit') {
        return message.reply(await buildIntroSetupPanel(guild));
      }

      // Default / !intro create: Fast CV2 Intro Card Launcher
      const existing = db.getMemberIntro(guild.id, message.author.id);
      const actionButtons = [
        new ButtonBuilder()
          .setCustomId('intro_open')
          .setLabel(existing ? 'Edit My Intro' : 'Introduce Yourself')
          .setEmoji({ id: BOUNCING_HEART_ID, animated: true })
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId('intro_mine')
          .setLabel('View My Card')
          .setStyle(ButtonStyle.Secondary)
      ];
      if (isAdmin) {
        actionButtons.push(
          new ButtonBuilder()
            .setCustomId('intro_admin_panel')
            .setLabel('Setup Controls')
            .setStyle(ButtonStyle.Secondary)
        );
      }

      const introChannel = cfg?.channelId ? await resolveTargetChannelById(guild, cfg.channelId) : null;
      const desc =
        `> -# ${UPTIME_EMOJI} Click below to fill out your **5-field intro** in one clean popup and generate your **${guild.name}** Discord profile card!\n\n` +
        `> ${BULLET_EMOJI} **Questions:** \`Nickname\` · \`About Me\` · \`Hobbies\` · \`Favorite Games\` · \`Favorite Foods\`\n` +
        (introChannel ? `> ${BULLET_EMOJI} **Showcase Channel:** ${formatChannelLink(introChannel, guild)}\n` : '') +
        `> ${BULLET_EMOJI} **Your Card:** \`${existing ? 'Saved (Ready to view or update)' : 'Not Created Yet'}\``;

      const container = {
        type: 17,
        components: [
          {
            type: 10,
            content: `# ${getRandomHeadingGlyph()} Member Introductions | ${TICK_EMOJI}\n${desc}`
          },
          { type: 14, divider: true },
          new ActionRowBuilder().addComponents(...actionButtons).toJSON(),
          { type: 14, divider: true },
          { type: 10, content: '-# **Athena Prime Member Profiles · Fast 1-Step Artwork Generator**' }
        ]
      };

      return message.reply(cv2.sanitizeCV2Payload({
        components: [container],
        flags: MessageFlags.IsComponentsV2
      }));
    },

    async executeSlash(interaction) {
      if (!interaction.guild) {
        return interaction.reply({
          content: `-# ${WARN_EMOJI} Member Introductions can only be used inside a Discord server.`,
          flags: MessageFlags.Ephemeral
        });
      }

      const guild = interaction.guild;
      const action = interaction.options.getString('action') || 'create';
      const isAdmin = isExtraOwnerOrHigher(interaction.user.id, guild);

      if (action === 'create') {
        const existing = db.getMemberIntro(guild.id, interaction.user.id);
        const defaultName = cleanDisplayName(interaction.member?.displayName || interaction.user.globalName || interaction.user.username);
        return interaction.showModal(buildIntroModal(existing, defaultName));
      }

      if (action === 'view') {
        const targetUser = interaction.options.getUser('member') || interaction.user;
        const entry = db.getMemberIntro(guild.id, targetUser.id);
        if (!entry) {
          return interaction.reply({
            ...cv2.warn(`No Intro Card Found | ${WARN_EMOJI}`, `> ${BULLET_EMOJI} ${formatUserLink(targetUser, guild)} hasn't created an introduction card in **${guild.name}** yet.`),
            flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
          });
        }
        await interaction.deferReply().catch(() => null);
        const pngBuf = await renderMemberIntroBuffer(guild, targetUser, entry);
        return interaction.editReply(buildIntroShowcasePayload(guild, targetUser, entry, pngBuf));
      }

      if (!isAdmin) {
        return interaction.reply({
          ...cv2.danger(`Access Denied | ${WRONG_EMOJI}`, 'Only the **Server Owner**, **Extra Owners**, or **Bot Owner** can configure Introductions.'),
          flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
        });
      }

      if (action === 'disable') {
        db.setIntroConfig(guild.id, { enabled: false });
        return interaction.reply({
          ...cv2.success(`Intro System Disabled | ${TICK_EMOJI}`, 'Member introduction panel has been disabled for this server.'),
          flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
        });
      }

      if (action === 'config') {
        return interaction.reply({
          ...(await buildIntroSetupPanel(guild)),
          flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
        });
      }

      if (action === 'setup') {
        const targetCh = interaction.options.getChannel('channel') || interaction.channel;
        if (!targetCh?.isTextBased?.()) {
          return interaction.reply({
            ...cv2.warn(`Invalid Channel | ${WARN_EMOJI}`, 'Please choose a text channel for introductions.'),
            flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
          });
        }
        await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => null);
        const cfg = db.setIntroConfig(guild.id, {
          enabled: true,
          channelId: targetCh.id,
          panelChannelId: targetCh.id,
          stickyPanel: db.getIntroConfig(guild.id)?.stickyPanel !== false
        });
        await rotateStickyIntroPanel(guild, targetCh, cfg);
        return interaction.editReply(cv2.success(
          `Intro Panel Deployed | ${TICK_EMOJI}`,
          `> ${BULLET_EMOJI} **Channel:** ${formatChannelLink(targetCh, guild)}`
        ));
      }
    }
  }
];
