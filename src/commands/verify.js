import {
  PermissionFlagsBits,
  ChannelType,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  ChannelSelectMenuBuilder,
  RoleSelectMenuBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  AttachmentBuilder,
  ContainerBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  MessageFlags
} from 'discord.js';
import db from '../database.js';
import cv2 from '../cv2.js';
import { syncVerificationToMongoNow } from '../utils/mongoSync.js';
import { generateMathCaptcha, generateImageCaptcha, generatePinChallenge, validateAnswer } from '../utils/captchaEngine.js';
import { isExtraOwnerOrHigher, formatUserLink, formatChannelLink } from '../utils/helpers.js';
import { getRandomHeadingGlyph, BULLET_EMOJI, TICK_EMOJI, WRONG_EMOJI, WARN_EMOJI } from '../utils/emojis.js';
import { markPendingSelfCreate, markChannelRestoring, markRoleRestoring, markRestorationQueued } from '../utils/antinuke.js';

const VALID_MODES = new Set(['button', 'captcha', 'math', 'pin']);

const VERIFIED_STANDARD_PERMS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.SendMessagesInThreads,
  PermissionFlagsBits.ReadMessageHistory,
  PermissionFlagsBits.AddReactions,
  PermissionFlagsBits.EmbedLinks,
  PermissionFlagsBits.AttachFiles,
  PermissionFlagsBits.UseExternalEmojis,
  PermissionFlagsBits.UseExternalStickers,
  PermissionFlagsBits.Connect,
  PermissionFlagsBits.Speak,
  PermissionFlagsBits.Stream,
  PermissionFlagsBits.UseVAD,
  PermissionFlagsBits.UseApplicationCommands,
  PermissionFlagsBits.ChangeNickname
];

const MODE_META = {
  button: {
    label: 'One-Click Button',
    shortDesc: 'Instant access via a single Verify button click',
    buttonLabel: 'Verify Account',
    panelText: 'Click **Verify Account** below to complete verification and unlock full access to the server.'
  },
  captcha: {
    label: 'Graphic Image CAPTCHA',
    shortDesc: '6-character distorted visual image verification challenge',
    buttonLabel: 'Start Image CAPTCHA',
    panelText: 'Click **Start Image CAPTCHA** below, read the security image, and enter the 6 characters to unlock the server.'
  },
  math: {
    label: 'Arithmetic Math Challenge',
    shortDesc: 'Randomized math equation prompt modal to filter bots',
    buttonLabel: 'Solve Math Check',
    panelText: 'Click **Solve Math Check** below and submit the arithmetic answer to verify your membership.'
  },
  pin: {
    label: '6-Digit Security PIN',
    shortDesc: 'Ephemeral 6-digit anti-bot PIN entry modal challenge',
    buttonLabel: 'Verify with PIN',
    panelText: 'Click **Verify with PIN** below and enter your temporary 6-digit verification PIN to gain access.'
  }
};

function getVerifyDataNormalized(guildId) {
  const raw = db.getVerification(guildId) || {};
  const verifiedRoleId = raw.verifiedRoleId || raw.roleId || null;
  const unverifiedRoleId = raw.unverifiedRoleId || null;
  const mode = VALID_MODES.has(raw.mode) ? raw.mode : 'button';
  const configured = Boolean(verifiedRoleId || raw.channelId || unverifiedRoleId);
  return {
    enabled: configured ? raw.enabled !== false : false,
    mode,
    categoryId: raw.categoryId || null,
    channelId: raw.channelId || null,
    messageId: raw.messageId || null,
    unverifiedRoleId,
    roleId: verifiedRoleId,
    verifiedRoleId,
    autoAssignUnverified: raw.autoAssignUnverified !== false,
    removeUnverifiedOnVerify: raw.removeUnverifiedOnVerify !== false,
    updatedAt: raw.updatedAt || null
  };
}

async function resolveGuildEntityById(guild, kind, id) {
  if (!guild || !id) return null;
  if (kind === 'role') {
    return guild.roles.cache.get(id) || await guild.roles.fetch(id).catch(() => null);
  }
  return guild.channels.cache.get(id) || await guild.channels.fetch(id).catch(() => null);
}

/**
 * Applies verification channel overwrites using strictly DB-tracked IDs.
 * Allows Unverified members to see ONLY the verify channel, and hides verify channel once Verified.
 */
export async function applyVerificationPermissions(guild, cfg) {
  const results = { channelUpdated: false, categoriesUpdated: 0, channelsUpdated: 0, rolesSynced: false, skipped: 0 };
  const botMember = guild.members.me;

  const verifyChannel = await resolveGuildEntityById(guild, 'channel', cfg.channelId);
  const unverifiedRole = await resolveGuildEntityById(guild, 'role', cfg.unverifiedRoleId);
  const verifiedRole = await resolveGuildEntityById(guild, 'role', cfg.verifiedRoleId || cfg.roleId);
  const everyoneRole = guild.roles.everyone;

  // 0. Enforce role-level base permissions: Unverified = 0n (no global access), Verified = standard safe member perms
  const botHighest = botMember?.roles?.highest?.position ?? 0;
  if (unverifiedRole && unverifiedRole.editable && unverifiedRole.position < botHighest && !unverifiedRole.permissions?.has?.(PermissionFlagsBits.Administrator)) {
    if (unverifiedRole.permissions?.bitfield !== 0n && typeof unverifiedRole.setPermissions === 'function') {
      markRoleRestoring(unverifiedRole.id, 5000);
      await unverifiedRole.setPermissions([], 'Athena Verification: Enforce zero global permissions on Unverified role').catch(() => null);
      results.rolesSynced = true;
    }
  }
  if (verifiedRole && verifiedRole.editable && verifiedRole.position < botHighest && typeof verifiedRole.setPermissions === 'function') {
    const missingBasePerm = VERIFIED_STANDARD_PERMS.some(p => !verifiedRole.permissions?.has?.(p));
    if (missingBasePerm) {
      markRoleRestoring(verifiedRole.id, 5000);
      const mergedPerms = typeof verifiedRole.permissions?.add === 'function'
        ? verifiedRole.permissions.add(...VERIFIED_STANDARD_PERMS)
        : VERIFIED_STANDARD_PERMS;
      await verifiedRole.setPermissions(mergedPerms, 'Athena Verification: Grant standard member permissions to Verified role').catch(() => null);
      results.rolesSynced = true;
    }
  }

  if (!botMember?.permissions?.has(PermissionFlagsBits.ManageChannels)) {
    return results;
  }

  // 1. Configure Verification Channel Overwrites (ONLY channel Unverified can view)
  if (verifyChannel && typeof verifyChannel.permissionOverwrites?.edit === 'function') {
    markChannelRestoring(verifyChannel.id, 6000);
    await verifyChannel.permissionOverwrites.edit(everyoneRole.id, {
      ViewChannel: true,
      SendMessages: false,
      AddReactions: false,
      CreatePublicThreads: false,
      CreatePrivateThreads: false,
      SendMessagesInThreads: false,
      ReadMessageHistory: true
    }, { reason: 'Athena Verification: Secure Verify Channel (@everyone)' }).catch(() => null);

    if (unverifiedRole) {
      await verifyChannel.permissionOverwrites.edit(unverifiedRole.id, {
        ViewChannel: true,
        SendMessages: false,
        AddReactions: false,
        CreatePublicThreads: false,
        CreatePrivateThreads: false,
        SendMessagesInThreads: false,
        AttachFiles: false,
        EmbedLinks: false,
        ReadMessageHistory: true,
        Connect: false,
        Speak: false
      }, { reason: 'Athena Verification: Allow Unverified to view #verify & click Verify only' }).catch(() => null);
    }

    if (verifiedRole) {
      await verifyChannel.permissionOverwrites.edit(verifiedRole.id, {
        ViewChannel: false
      }, { reason: 'Athena Verification: Hide Verify Channel after verification' }).catch(() => null);
    }
    results.channelUpdated = true;
  }

  // 2. Strictly isolate Unverified role from ALL other categories & channels
  if (unverifiedRole) {
    const protectedCategoryId = cfg.categoryId || verifyChannel?.parentId || null;
    const lockedCategoryIds = new Set();
    const failedCategoryIds = new Set();
    const strictDenyOverwrites = {
      ViewChannel: false,
      SendMessages: false,
      AddReactions: false,
      CreatePublicThreads: false,
      CreatePrivateThreads: false,
      SendMessagesInThreads: false,
      Connect: false,
      Speak: false,
      Stream: false
    };

    const isAlreadyStrictlyLocked = (ch) => {
      const existing = ch.permissionOverwrites?.cache?.get?.(unverifiedRole.id);
      return Boolean(
        existing &&
        existing.deny.has(PermissionFlagsBits.ViewChannel) &&
        existing.deny.has(PermissionFlagsBits.SendMessages) &&
        existing.deny.has(PermissionFlagsBits.Connect)
      );
    };

    // Pass A: Lock ALL categories first (including Verify category so sibling channels stay hidden while #verify overrides ViewChannel: true)
    for (const ch of guild.channels.cache.values()) {
      if (ch.type !== ChannelType.GuildCategory) continue;
      if (!ch.manageable) {
        failedCategoryIds.add(ch.id);
        results.skipped++;
        continue;
      }
      if (isAlreadyStrictlyLocked(ch)) {
        lockedCategoryIds.add(ch.id);
        continue;
      }
      markChannelRestoring(ch.id, 5000);
      const ok = await ch.permissionOverwrites.edit(
        unverifiedRole.id,
        strictDenyOverwrites,
        { reason: 'Athena Verification: Hide category from Unverified members' }
      ).then(() => true).catch(() => false);
      if (ok) {
        lockedCategoryIds.add(ch.id);
        results.categoriesUpdated++;
      } else {
        failedCategoryIds.add(ch.id);
        results.skipped++;
      }
    }

    // Pass B: Lock top-level channels, custom/unsynced channels, Verify category siblings, and children under failed categories
    for (const ch of guild.channels.cache.values()) {
      if (ch.type === ChannelType.GuildCategory || ch.id === cfg.channelId) continue;
      if (!ch.manageable) {
        results.skipped++;
        continue;
      }

      const parentLockedSynced = Boolean(ch.parentId && lockedCategoryIds.has(ch.parentId) && ch.permissionsLocked === true);
      const inVerifyCatSibling = Boolean(protectedCategoryId && ch.parentId === protectedCategoryId);
      if (parentLockedSynced && !inVerifyCatSibling) continue;
      if (isAlreadyStrictlyLocked(ch)) continue;

      markChannelRestoring(ch.id, 5000);
      const ok = await ch.permissionOverwrites.edit(
        unverifiedRole.id,
        strictDenyOverwrites,
        { reason: 'Athena Verification: Restrict channel from Unverified members until verified' }
      ).then(() => true).catch(() => false);
      if (ok) {
        results.channelsUpdated++;
      } else {
        results.skipped++;
      }
    }
  }

  return results;
}

/**
 * Builds the public verification panel payload for the verification channel.
 */
export function buildVerifyPanelPayload(guild, cfg) {
  const glyph = getRandomHeadingGlyph();
  const modeInfo = MODE_META[cfg.mode] || MODE_META.button;
  const verifiedRole = cfg.verifiedRoleId ? guild.roles.cache.get(cfg.verifiedRoleId) : null;
  const unverifiedRole = cfg.unverifiedRoleId ? guild.roles.cache.get(cfg.unverifiedRoleId) : null;

  const verifyBtn = new ButtonBuilder()
    .setCustomId('verify_button')
    .setLabel(modeInfo.buttonLabel)
    .setStyle(ButtonStyle.Success);

  const lines = [
    `# ${glyph} Server Verification | ${TICK_EMOJI}`,
    ``,
    `${modeInfo.panelText}`,
    ``,
    `> -# ${BULLET_EMOJI} **Challenge Type:** \`${modeInfo.label}\``,
    `> -# ${BULLET_EMOJI} **Role Granted:** ${verifiedRole ? `<@&${verifiedRole.id}>` : '`Verified Role`'}`,
    ...(unverifiedRole ? [`> -# ${BULLET_EMOJI} **Role Cleared:** <@&${unverifiedRole.id}>`] : []),
    `> -# ${BULLET_EMOJI} **Protection:** Anti-Bot Verification Matrix`
  ];

  const container = new ContainerBuilder()
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(lines.join('\n')))
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true))
    .addActionRowComponents(new ActionRowBuilder().addComponents(verifyBtn));

  return { flags: MessageFlags.IsComponentsV2, components: [container] };
}

/**
 * Deploys or updates the live verification panel inside the bound verification channel.
 */
export async function deployVerifyPanel(guild, cfg) {
  const channel = await resolveGuildEntityById(guild, 'channel', cfg.channelId);
  if (!channel || !channel.isTextBased()) {
    return { ok: false, error: 'Verification channel is missing or not text-based. Please set a channel first.' };
  }

  const verifiedRole = await resolveGuildEntityById(guild, 'role', cfg.verifiedRoleId || cfg.roleId);
  if (!verifiedRole) {
    return { ok: false, error: 'Verified role is missing or deleted. Bind or auto-create a Verified role first.' };
  }

  const payload = buildVerifyPanelPayload(guild, cfg);
  let msg = null;
  if (cfg.messageId) {
    msg = await channel.messages.fetch(cfg.messageId).catch(() => null);
  }

  if (msg && msg.editable) {
    await msg.edit(payload).catch(async () => {
      msg = await channel.send(payload);
    });
  } else {
    msg = await channel.send(payload);
  }

  const updated = {
    ...cfg,
    enabled: true,
    channelId: channel.id,
    categoryId: channel.parentId || cfg.categoryId || null,
    messageId: msg.id,
    roleId: verifiedRole.id,
    verifiedRoleId: verifiedRole.id
  };
  db.updateVerification(guild.id, updated);
  await syncVerificationToMongoNow(db, guild.id).catch(() => {});
  return { ok: true, channel, message: msg, cfg: updated };
}

/**
 * Runs complete Auto Setup: creates missing Unverified/Verified roles, Verification category & channel,
 * applies overwrites, and deploys the verification panel. All tracked strictly by DB IDs.
 */
export async function runVerifyAutoSetup(guild, modeOverride = null) {
  const current = getVerifyDataNormalized(guild.id);
  const mode = VALID_MODES.has(modeOverride) ? modeOverride : current.mode;

  // 1. Resolve or Create Unverified Role (plain default name so owner can customize font freely)
  let unverifiedRole = await resolveGuildEntityById(guild, 'role', current.unverifiedRoleId);
  if (!unverifiedRole) {
    markPendingSelfCreate(guild.id, 'role', 'Unverified', 10_000);
    unverifiedRole = await guild.roles.create({
      name: 'Unverified',
      color: 0x747F8D,
      permissions: [],
      mentionable: false,
      reason: 'Athena Verification Auto-Setup: Unverified Role'
    });
    markRoleRestoring(unverifiedRole.id, 5000);
  }

  // 2. Resolve or Create Verified Role (plain default name so owner can customize font freely)
  let verifiedRole = await resolveGuildEntityById(guild, 'role', current.verifiedRoleId || current.roleId);
  if (!verifiedRole) {
    markPendingSelfCreate(guild.id, 'role', 'Verified', 10_000);
    verifiedRole = await guild.roles.create({
      name: 'Verified',
      color: 0x57F287,
      permissions: VERIFIED_STANDARD_PERMS,
      mentionable: false,
      reason: 'Athena Verification Auto-Setup: Verified Role'
    });
    markRoleRestoring(verifiedRole.id, 5000);
  }

  // 3. Resolve or Create Verification Category
  let category = await resolveGuildEntityById(guild, 'channel', current.categoryId);
  if (!category || category.type !== ChannelType.GuildCategory) {
    markPendingSelfCreate(guild.id, 'channel', 'Verification', 10_000);
    category = await guild.channels.create({
      name: 'Verification',
      type: ChannelType.GuildCategory,
      reason: 'Athena Verification Auto-Setup: Category'
    });
    markRestorationQueued(category.id);
    markChannelRestoring(category.id, 5000);
  }

  // 4. Resolve or Create Verification Channel inside the Category
  let verifyChannel = await resolveGuildEntityById(guild, 'channel', current.channelId);
  if (!verifyChannel || !verifyChannel.isTextBased()) {
    markPendingSelfCreate(guild.id, 'channel', 'verify', 10_000);
    verifyChannel = await guild.channels.create({
      name: 'verify',
      type: ChannelType.GuildText,
      parent: category.id,
      topic: 'Complete verification here to unlock the server.',
      reason: 'Athena Verification Auto-Setup: Verification Channel'
    });
    markRestorationQueued(verifyChannel.id);
    markChannelRestoring(verifyChannel.id, 5000);
  }

  const nextCfg = {
    ...current,
    enabled: true,
    mode,
    categoryId: category.id,
    channelId: verifyChannel.id,
    unverifiedRoleId: unverifiedRole.id,
    roleId: verifiedRole.id,
    verifiedRoleId: verifiedRole.id,
    autoAssignUnverified: true,
    removeUnverifiedOnVerify: true
  };
  db.updateVerification(guild.id, nextCfg);
  await syncVerificationToMongoNow(db, guild.id).catch(() => {});

  const permResults = await applyVerificationPermissions(guild, nextCfg);
  const deployRes = await deployVerifyPanel(guild, nextCfg);

  return {
    cfg: deployRes.cfg || nextCfg,
    unverifiedRole,
    verifiedRole,
    category,
    verifyChannel,
    permResults,
    deployed: deployRes.ok
  };
}

/**
 * Builds the unified Verification Manager dashboard payload (supports 'main' and 'manual' views).
 */
export async function buildVerifyManagerPayload(guild, view = 'main', notice = null) {
  const cfg = getVerifyDataNormalized(guild.id);
  const glyph = getRandomHeadingGlyph();
  const modeInfo = MODE_META[cfg.mode] || MODE_META.button;

  const category = await resolveGuildEntityById(guild, 'channel', cfg.categoryId);
  const channel = await resolveGuildEntityById(guild, 'channel', cfg.channelId);
  const unverifiedRole = await resolveGuildEntityById(guild, 'role', cfg.unverifiedRoleId);
  const verifiedRole = await resolveGuildEntityById(guild, 'role', cfg.verifiedRoleId || cfg.roleId);

  const readyToVerify = Boolean(channel && verifiedRole);
  const statusTag = cfg.enabled && readyToVerify
    ? `ACTIVE`
    : (readyToVerify ? `PAUSED` : `NEEDS SETUP`);
  const headingEmoji = cfg.enabled && readyToVerify ? TICK_EMOJI : WARN_EMOJI;

  const catDisplay = category ? `\`${category.name}\`` : '`None Selected`';
  const chDisplay = channel ? formatChannelLink(channel, guild) : '`Not Bound`';
  const unverifiedDisplay = unverifiedRole ? `<@&${unverifiedRole.id}> (\`${unverifiedRole.name}\`)` : '`Not Set`';
  const verifiedDisplay = verifiedRole ? `<@&${verifiedRole.id}> (\`${verifiedRole.name}\`)` : '`Not Set`';
  const panelJump = (channel && cfg.messageId)
    ? `[Jump to Live Panel](https://discord.com/channels/${guild.id}/${channel.id}/${cfg.messageId})`
    : '`Not Deployed Yet`';

  const noticeBlock = notice ? `\n\n> -# ${BULLET_EMOJI} **Action Status:** ${notice}` : '';

  const headerText =
    `# ${glyph} Server Verification Manager | ${headingEmoji}\n\n` +
    `**Manage roles, channel bindings, challenge types, and auto-role security from one panel.**` +
    noticeBlock;

  const telemetryText =
    `> -# ${BULLET_EMOJI} **System State:** \`${statusTag}\` • **Mode:** \`${modeInfo.label}\`\n` +
    `> -# ${BULLET_EMOJI} **Category (ID-Tracked):** ${catDisplay}\n` +
    `> -# ${BULLET_EMOJI} **Verification Channel:** ${chDisplay}\n` +
    `> -# ${BULLET_EMOJI} **Unverified Role:** ${unverifiedDisplay}\n` +
    `> -# ${BULLET_EMOJI} **Verified Role:** ${verifiedDisplay}\n` +
    `> -# ${BULLET_EMOJI} **Join Auto-Unverified:** \`${cfg.autoAssignUnverified ? 'Enabled' : 'Disabled'}\` • **Panel:** ${panelJump}`;

  const container = new ContainerBuilder()
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(headerText))
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(telemetryText))
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true));

  if (view === 'manual') {
    const catSelect = new ChannelSelectMenuBuilder()
      .setCustomId('verify_mgr_select_category')
      .setPlaceholder(category ? `Category: ${category.name}` : 'Select Verification Category (Optional)')
      .setChannelTypes([ChannelType.GuildCategory])
      .setMinValues(1)
      .setMaxValues(1);

    const chSelect = new ChannelSelectMenuBuilder()
      .setCustomId('verify_mgr_select_channel')
      .setPlaceholder(channel ? `Channel: #${channel.name}` : 'Select Verification Channel')
      .setChannelTypes([ChannelType.GuildText, ChannelType.GuildAnnouncement])
      .setMinValues(1)
      .setMaxValues(1);

    const unverifiedSelect = new RoleSelectMenuBuilder()
      .setCustomId('verify_mgr_select_unverified')
      .setPlaceholder(unverifiedRole ? `Unverified Role: ${unverifiedRole.name}` : 'Select Unverified Role')
      .setMinValues(1)
      .setMaxValues(1);

    const verifiedSelect = new RoleSelectMenuBuilder()
      .setCustomId('verify_mgr_select_verified')
      .setPlaceholder(verifiedRole ? `Verified Role: ${verifiedRole.name}` : 'Select Verified Role')
      .setMinValues(1)
      .setMaxValues(1);

    const manualBtns = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('verify_mgr_home').setLabel('Back to Manager').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('verify_mgr_create_roles').setLabel('Auto-Create Missing Roles').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('verify_mgr_create_channel').setLabel('Auto-Create Channel').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('verify_mgr_deploy').setLabel('Deploy Panel').setStyle(ButtonStyle.Success)
    );

    container
      .addActionRowComponents(new ActionRowBuilder().addComponents(catSelect))
      .addActionRowComponents(new ActionRowBuilder().addComponents(chSelect))
      .addActionRowComponents(new ActionRowBuilder().addComponents(unverifiedSelect))
      .addActionRowComponents(new ActionRowBuilder().addComponents(verifiedSelect))
      .addActionRowComponents(manualBtns);
  } else {
    const modeSelect = new StringSelectMenuBuilder()
      .setCustomId('verify_mgr_mode')
      .setPlaceholder(`Challenge Type: ${modeInfo.label}`)
      .addOptions([
        { label: 'One-Click Button', value: 'button', description: 'Instant access click button', default: cfg.mode === 'button' },
        { label: 'Graphic Image CAPTCHA', value: 'captcha', description: '6-character distorted security image', default: cfg.mode === 'captcha' },
        { label: 'Arithmetic Math Challenge', value: 'math', description: 'Randomized math prompt modal', default: cfg.mode === 'math' },
        { label: '6-Digit Security PIN', value: 'pin', description: 'Unique temporary PIN code entry modal', default: cfg.mode === 'pin' }
      ]);

    const row1 = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('verify_mgr_autosetup').setLabel('Auto Setup').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('verify_mgr_view_manual').setLabel('Manual Bind').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('verify_mgr_deploy').setLabel('Deploy / Refresh Panel').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('verify_mgr_syncperms').setLabel('Sync Channel Perms').setStyle(ButtonStyle.Secondary)
    );

    const row2 = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('verify_mgr_toggle').setLabel(cfg.enabled ? 'Pause System' : 'Enable System').setStyle(cfg.enabled ? ButtonStyle.Secondary : ButtonStyle.Success),
      new ButtonBuilder().setCustomId('verify_mgr_toggle_join').setLabel(cfg.autoAssignUnverified ? 'Join Auto-Role: ON' : 'Join Auto-Role: OFF').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('verify_mgr_sync_members').setLabel('Sync Unverified Members').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('verify_mgr_reset').setLabel('Reset Config').setStyle(ButtonStyle.Danger)
    );

    container
      .addActionRowComponents(new ActionRowBuilder().addComponents(modeSelect))
      .addActionRowComponents(row1)
      .addActionRowComponents(row2);
  }

  return { flags: MessageFlags.IsComponentsV2, components: [container] };
}

/**
 * Grants Verified role and removes Unverified role cleanly by DB IDs.
 */
async function completeMemberVerification(interaction) {
  const guild = interaction.guild;
  const member = interaction.member;
  const verifyData = getVerifyDataNormalized(guild.id);
  const verifiedRoleId = verifyData.verifiedRoleId || verifyData.roleId;

  if (!verifyData.enabled || !verifiedRoleId) {
    return interaction.reply(cv2.e.warn(
      `Verification Paused | ${WARN_EMOJI}`,
      `The server verification system is currently disabled or incomplete. Please contact a server administrator.`
    )).catch(() => null);
  }

  const verifiedRole = await resolveGuildEntityById(guild, 'role', verifiedRoleId);
  if (!verifiedRole) {
    return interaction.reply(cv2.e.danger(
      `Role Missing | ${WRONG_EMOJI}`,
      `The configured Verified role no longer exists. Please alert a server administrator.`
    )).catch(() => null);
  }

  const unverifiedRole = verifyData.unverifiedRoleId
    ? await resolveGuildEntityById(guild, 'role', verifyData.unverifiedRoleId)
    : null;

  const botHighest = guild.members.me?.roles?.highest?.position ?? 0;
  if (verifiedRole.position >= botHighest || !verifiedRole.editable) {
    return interaction.reply(cv2.e.danger(
      `Hierarchy Error | ${WRONG_EMOJI}`,
      `I cannot assign <@&${verifiedRole.id}> because my highest role is below or equal to it. An admin must move my role higher.`
    )).catch(() => null);
  }
  if (unverifiedRole && (unverifiedRole.position >= botHighest || !unverifiedRole.editable)) {
    return interaction.reply(cv2.e.danger(
      `Hierarchy Error | ${WRONG_EMOJI}`,
      `I cannot remove <@&${unverifiedRole.id}> because my highest role is below it. An admin must move my role higher.`
    )).catch(() => null);
  }

  const hasVerified = member.roles.cache.has(verifiedRole.id);
  const hasUnverified = Boolean(unverifiedRole && member.roles.cache.has(unverifiedRole.id));

  // Resolve configured human AutoRoles (released after verification completes)
  const gCfg = db.getGuildConfig(guild.id);
  const humanIds = Array.isArray(gCfg?.autoroleHuman) ? gCfg.autoroleHuman : (gCfg?.autoroleHuman ? [gCfg.autoroleHuman] : []);
  const legacyIds = Array.isArray(gCfg?.autoroleIds) ? gCfg.autoroleIds : (gCfg?.autoroleIds ? [gCfg.autoroleIds] : []);
  const pendingAutoIds = (!member.user?.bot && verifyData.holdAutorole !== false)
    ? [...new Set([...legacyIds, ...humanIds])].filter(
      rid => rid && rid !== verifiedRole.id && (!unverifiedRole || rid !== unverifiedRole.id) && !member.roles.cache.has(rid)
    )
    : [];

  if (hasVerified && !hasUnverified && pendingAutoIds.length === 0) {
    return interaction.reply(cv2.e.info(
      `Already Verified | ${TICK_EMOJI}`,
      `You already hold <@&${verifiedRole.id}> and have full server access.`
    )).catch(() => null);
  }

  if (!hasVerified) {
    await member.roles.add(verifiedRole, 'Athena Verification: Member Verified');
  }
  if (hasUnverified && verifyData.removeUnverifiedOnVerify !== false) {
    await member.roles.remove(unverifiedRole, 'Athena Verification: Cleared Unverified role after verification');
  }

  // Release any held human AutoRoles once verification is complete
  const releasedRoleMentions = [];
  if (pendingAutoIds.length > 0) {
    const rolesToRelease = [];
    for (const rid of pendingAutoIds) {
      const r = await resolveGuildEntityById(guild, 'role', rid);
      if (r && r.editable && r.position < botHighest) {
        rolesToRelease.push(r);
      }
    }
    if (rolesToRelease.length > 0) {
      const bulkOk = await member.roles.add(rolesToRelease, 'Athena Verification: Released held human AutoRoles after verification')
        .then(() => true)
        .catch(() => false);
      if (bulkOk) {
        for (const r of rolesToRelease) releasedRoleMentions.push(`<@&${r.id}>`);
      } else {
        for (const r of rolesToRelease) {
          const singleOk = await member.roles.add(r, 'Athena Verification: Released held human AutoRole after verification').then(() => true).catch(() => false);
          if (singleOk) releasedRoleMentions.push(`<@&${r.id}>`);
        }
      }
    }
  }

  const userLink = formatUserLink(member, guild);
  const autoRoleText = releasedRoleMentions.length > 0 ? `\n> -# ${BULLET_EMOJI} **AutoRoles Granted:** ${releasedRoleMentions.join(' ')}` : '';
  const clearedText = hasUnverified ? `\n> -# ${BULLET_EMOJI} **Removed:** <@&${unverifiedRole.id}>` : '';
  return interaction.reply(cv2.e.success(
    `Verification Complete | ${TICK_EMOJI}`,
    `Welcome ${userLink}! You have been verified and granted access to **${guild.name}**.\n\n` +
    `> -# ${BULLET_EMOJI} **Granted:** <@&${verifiedRole.id}>${autoRoleText}${clearedText}`
  )).catch(() => null);
}

/**
 * Unified interaction handler for ALL `verify_*` buttons, select menus, and challenge modals.
 */
export async function handleVerifyInteraction(interaction) {
  const customId = interaction.customId;
  const guild = interaction.guild;
  if (!guild || !customId) return;

  // ─────────────────────────────────────────────────────────────
  // PART 1: PUBLIC USER VERIFICATION BUTTON & CHALLENGE MODALS
  // ─────────────────────────────────────────────────────────────
  if (customId === 'verify_button') {
    const verifyData = getVerifyDataNormalized(guild.id);
    const verifiedRoleId = verifyData.verifiedRoleId || verifyData.roleId;
    if (!verifyData.enabled || !verifiedRoleId) {
      return interaction.reply(cv2.e.warn(
        `Verification Offline | ${WARN_EMOJI}`,
        `Server verification is currently paused or not configured yet.`
      )).catch(() => null);
    }

    const verifiedRole = await resolveGuildEntityById(guild, 'role', verifiedRoleId);
    if (!verifiedRole) {
      return interaction.reply(cv2.e.danger(
        `Role Missing | ${WRONG_EMOJI}`,
        `The configured Verified role was deleted. Please notify a server administrator.`
      )).catch(() => null);
    }

    const unverifiedRole = verifyData.unverifiedRoleId
      ? await resolveGuildEntityById(guild, 'role', verifyData.unverifiedRoleId)
      : null;
    const hasVerified = interaction.member.roles.cache.has(verifiedRole.id);
    const hasUnverified = Boolean(unverifiedRole && interaction.member.roles.cache.has(unverifiedRole.id));
    if (hasVerified && !hasUnverified) {
      return interaction.reply(cv2.e.info(
        `Already Verified | ${TICK_EMOJI}`,
        `You are already verified with <@&${verifiedRole.id}>.`
      )).catch(() => null);
    }

    if (verifyData.mode === 'captcha') {
      try {
        const buffer = generateImageCaptcha(guild.id, interaction.user.id);
        const attachment = new AttachmentBuilder(buffer, { name: 'captcha.png' });
        const promptRow = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId('verify_captcha_open_modal')
            .setLabel('Enter CAPTCHA Code')
            .setStyle(ButtonStyle.Primary)
        );
        const glyph = getRandomHeadingGlyph();
        const container = new ContainerBuilder()
          .addTextDisplayComponents(new TextDisplayBuilder().setContent(
            `# ${glyph} Security CAPTCHA Challenge | ${WARN_EMOJI}\n\n` +
            `Please inspect the security image attached below and click **Enter CAPTCHA Code** to submit the 6 characters.\n` +
            `> -# ${BULLET_EMOJI} Automated bot protection • Code expires in 5 minutes.`
          ))
          .addSeparatorComponents(new SeparatorBuilder().setDivider(true))
          .addActionRowComponents(promptRow);

        return await interaction.reply({
          components: [container],
          files: [attachment],
          flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
        }).catch(() => null);
      } catch (err) {
        console.error('[Verify CAPTCHA Render Error]:', err);
        return interaction.reply(cv2.e.danger(
          `Challenge Error | ${WRONG_EMOJI}`,
          `Could not render the CAPTCHA image. Please ask an admin to switch mode to Button, Math, or PIN in \`!verify\`.`
        )).catch(() => null);
      }
    }

    if (verifyData.mode === 'math') {
      const question = generateMathCaptcha(guild.id, interaction.user.id);
      const modal = new ModalBuilder()
        .setCustomId('verify_math_modal')
        .setTitle('Arithmetic Verification');
      const mathInput = new TextInputBuilder()
        .setCustomId('math_solution')
        .setLabel(question)
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setMaxLength(6);
      modal.addComponents(new ActionRowBuilder().addComponents(mathInput));
      return await interaction.showModal(modal).catch(() => null);
    }

    if (verifyData.mode === 'pin') {
      const pin = generatePinChallenge(guild.id, interaction.user.id);
      const promptRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('verify_pin_open_modal')
          .setLabel('Enter Verification PIN')
          .setStyle(ButtonStyle.Primary)
      );
      const glyph = getRandomHeadingGlyph();
      const container = new ContainerBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(
          `# ${glyph} 6-Digit PIN Verification | ${TICK_EMOJI}\n\n` +
          `Your one-time verification PIN is: **\`${pin}\`**\n\n` +
          `> -# ${BULLET_EMOJI} Click **Enter Verification PIN** below and type \`${pin}\` to unlock the server.`
        ))
        .addSeparatorComponents(new SeparatorBuilder().setDivider(true))
        .addActionRowComponents(promptRow);

      return await interaction.reply({
        components: [container],
        flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
      }).catch(() => null);
    }

    // Default: One-Click Button Mode
    return await completeMemberVerification(interaction);
  }

  if (customId === 'verify_captcha_open_modal') {
    const modal = new ModalBuilder()
      .setCustomId('verify_captcha_modal')
      .setTitle('Submit CAPTCHA Solution');
    const codeInput = new TextInputBuilder()
      .setCustomId('captcha_solution')
      .setLabel('Enter the 6 characters shown in the image')
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setMinLength(4)
      .setMaxLength(8);
    modal.addComponents(new ActionRowBuilder().addComponents(codeInput));
    return await interaction.showModal(modal).catch(() => null);
  }

  if (customId === 'verify_pin_open_modal') {
    const modal = new ModalBuilder()
      .setCustomId('verify_pin_modal')
      .setTitle('Submit 6-Digit Security PIN');
    const pinInput = new TextInputBuilder()
      .setCustomId('pin_solution')
      .setLabel('Enter your 6-digit verification PIN')
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setMinLength(6)
      .setMaxLength(6);
    modal.addComponents(new ActionRowBuilder().addComponents(pinInput));
    return await interaction.showModal(modal).catch(() => null);
  }

  if (interaction.isModalSubmit() && (customId === 'verify_captcha_modal' || customId === 'verify_math_modal' || customId === 'verify_pin_modal')) {
    const fieldId = customId === 'verify_math_modal'
      ? 'math_solution'
      : (customId === 'verify_pin_modal' ? 'pin_solution' : 'captcha_solution');
    const answer = interaction.fields.getTextInputValue(fieldId);
    const isValid = validateAnswer(guild.id, interaction.user.id, answer);
    if (!isValid) {
      return interaction.reply(cv2.e.danger(
        `Verification Failed | ${WRONG_EMOJI}`,
        `Incorrect code or your challenge expired. Click the Verify button again to generate a fresh challenge.`
      )).catch(() => null);
    }
    return await completeMemberVerification(interaction);
  }

  // ─────────────────────────────────────────────────────────────
  // PART 2: ADMIN UNIFIED VERIFICATION MANAGER CONTROLS
  // ─────────────────────────────────────────────────────────────
  if (!customId.startsWith('verify_mgr_')) return;

  if (!isExtraOwnerOrHigher(interaction.user.id, guild)) {
    return interaction.reply(cv2.e.danger(
      `Access Denied | ${WRONG_EMOJI}`,
      `${formatUserLink(interaction.user, guild)} Only the **Server Owner** or **Extra Owners** can configure the Verification Manager.`
    )).catch(() => null);
  }

  const cfg = getVerifyDataNormalized(guild.id);

  if (customId === 'verify_mgr_home') {
    const payload = await buildVerifyManagerPayload(guild, 'main');
    return interaction.update(payload).catch(() => null);
  }

  if (customId === 'verify_mgr_view_manual') {
    const payload = await buildVerifyManagerPayload(guild, 'manual', 'Choose Category, Channel, Unverified Role, or Verified Role below.');
    return interaction.update(payload).catch(() => null);
  }

  if (customId === 'verify_mgr_mode' && interaction.isStringSelectMenu()) {
    const selectedMode = interaction.values[0];
    if (!VALID_MODES.has(selectedMode)) return;
    const next = { ...cfg, mode: selectedMode };
    db.updateVerification(guild.id, next);
    let notice = `Challenge mode switched to \`${MODE_META[selectedMode].label}\`.`;
    if (next.channelId && next.verifiedRoleId) {
      const dep = await deployVerifyPanel(guild, next);
      if (dep.ok) notice += ' Live panel refreshed automatically.';
    }
    const payload = await buildVerifyManagerPayload(guild, 'main', notice);
    return interaction.update(payload).catch(() => null);
  }

  if (customId === 'verify_mgr_autosetup') {
    await interaction.deferUpdate().catch(() => null);
    try {
      const res = await runVerifyAutoSetup(guild);
      const notice = `Auto Setup complete in ${formatChannelLink(res.verifyChannel, guild)}! Panel ${res.deployed ? 'deployed' : 'ready'} & permissions locked for <@&${res.unverifiedRole.id}>.`;
      const payload = await buildVerifyManagerPayload(guild, 'main', notice);
      return interaction.editReply(payload).catch(() => null);
    } catch (err) {
      const payload = await buildVerifyManagerPayload(guild, 'main', `Auto Setup failed: ${err.message}`);
      return interaction.editReply(payload).catch(() => null);
    }
  }

  if (customId === 'verify_mgr_select_category' && interaction.isChannelSelectMenu()) {
    const catId = interaction.values[0];
    const next = { ...cfg, categoryId: catId };
    db.updateVerification(guild.id, next);
    const cat = await resolveGuildEntityById(guild, 'channel', catId);
    const payload = await buildVerifyManagerPayload(guild, 'manual', `Bound Verification Category to \`${cat?.name || catId}\`.`);
    return interaction.update(payload).catch(() => null);
  }

  if (customId === 'verify_mgr_select_channel' && interaction.isChannelSelectMenu()) {
    const chId = interaction.values[0];
    const ch = await resolveGuildEntityById(guild, 'channel', chId);
    const next = {
      ...cfg,
      channelId: chId,
      categoryId: ch?.parentId || cfg.categoryId || null
    };
    db.updateVerification(guild.id, next);
    const payload = await buildVerifyManagerPayload(guild, 'manual', `Bound Verification Channel to ${formatChannelLink(ch || chId, guild)}.`);
    return interaction.update(payload).catch(() => null);
  }

  if (customId === 'verify_mgr_select_unverified' && interaction.isRoleSelectMenu()) {
    const rId = interaction.values[0];
    const verifiedId = cfg.verifiedRoleId || cfg.roleId;
    if (verifiedId && rId === verifiedId) {
      const payload = await buildVerifyManagerPayload(guild, 'manual', 'Unverified role cannot be the exact same role as Verified role.');
      return interaction.update(payload).catch(() => null);
    }
    const next = { ...cfg, unverifiedRoleId: rId };
    db.updateVerification(guild.id, next);
    const payload = await buildVerifyManagerPayload(guild, 'manual', `Bound Unverified Role to <@&${rId}>.`);
    return interaction.update(payload).catch(() => null);
  }

  if (customId === 'verify_mgr_select_verified' && interaction.isRoleSelectMenu()) {
    const rId = interaction.values[0];
    if (cfg.unverifiedRoleId && rId === cfg.unverifiedRoleId) {
      const payload = await buildVerifyManagerPayload(guild, 'manual', 'Verified role cannot be the exact same role as Unverified role.');
      return interaction.update(payload).catch(() => null);
    }
    const next = { ...cfg, roleId: rId, verifiedRoleId: rId, enabled: true };
    db.updateVerification(guild.id, next);
    const payload = await buildVerifyManagerPayload(guild, 'manual', `Bound Verified Role to <@&${rId}>.`);
    return interaction.update(payload).catch(() => null);
  }

  if (customId === 'verify_mgr_create_roles') {
    await interaction.deferUpdate().catch(() => null);
    try {
      let unvRole = await resolveGuildEntityById(guild, 'role', cfg.unverifiedRoleId);
      let verRole = await resolveGuildEntityById(guild, 'role', cfg.verifiedRoleId || cfg.roleId);
      const created = [];
      if (!unvRole) {
        markPendingSelfCreate(guild.id, 'role', 'Unverified', 10_000);
        unvRole = await guild.roles.create({
          name: 'Unverified',
          color: 0x747F8D,
          permissions: [],
          reason: 'Athena Verification Manual Bind: Auto-create Unverified Role'
        });
        markRoleRestoring(unvRole.id, 5000);
        created.push(`<@&${unvRole.id}>`);
      }
      if (!verRole) {
        markPendingSelfCreate(guild.id, 'role', 'Verified', 10_000);
        verRole = await guild.roles.create({
          name: 'Verified',
          color: 0x57F287,
          permissions: VERIFIED_STANDARD_PERMS,
          reason: 'Athena Verification Manual Bind: Auto-create Verified Role'
        });
        markRoleRestoring(verRole.id, 5000);
        created.push(`<@&${verRole.id}>`);
      }
      db.updateVerification(guild.id, {
        ...cfg,
        unverifiedRoleId: unvRole.id,
        roleId: verRole.id,
        verifiedRoleId: verRole.id
      });
      const notice = created.length > 0
        ? `Auto-created role(s): ${created.join(', ')} (you may customize their fonts/names anytime).`
        : 'Both Unverified and Verified roles already exist and are bound by ID.';
      return interaction.editReply(await buildVerifyManagerPayload(guild, 'manual', notice)).catch(() => null);
    } catch (err) {
      return interaction.editReply(await buildVerifyManagerPayload(guild, 'manual', `Failed to create roles: ${err.message}`)).catch(() => null);
    }
  }

  if (customId === 'verify_mgr_create_channel') {
    await interaction.deferUpdate().catch(() => null);
    try {
      let category = await resolveGuildEntityById(guild, 'channel', cfg.categoryId);
      if (!category || category.type !== ChannelType.GuildCategory) {
        markPendingSelfCreate(guild.id, 'channel', 'Verification', 10_000);
        category = await guild.channels.create({
          name: 'Verification',
          type: ChannelType.GuildCategory,
          reason: 'Athena Verification: Create Category'
        });
        markRestorationQueued(category.id);
      }
      markPendingSelfCreate(guild.id, 'channel', 'verify', 10_000);
      const ch = await guild.channels.create({
        name: 'verify',
        type: ChannelType.GuildText,
        parent: category.id,
        topic: 'Complete verification here to unlock the server.',
        reason: 'Athena Verification: Create Verification Channel'
      });
      markRestorationQueued(ch.id);
      const next = { ...cfg, categoryId: category.id, channelId: ch.id };
      db.updateVerification(guild.id, next);
      await applyVerificationPermissions(guild, next).catch(() => null);
      return interaction.editReply(await buildVerifyManagerPayload(guild, 'manual', `Created & bound ${formatChannelLink(ch, guild)} inside \`${category.name}\`.`)).catch(() => null);
    } catch (err) {
      return interaction.editReply(await buildVerifyManagerPayload(guild, 'manual', `Failed to create channel: ${err.message}`)).catch(() => null);
    }
  }

  if (customId === 'verify_mgr_deploy') {
    await interaction.deferUpdate().catch(() => null);
    const deployRes = await deployVerifyPanel(guild, cfg);
    const notice = deployRes.ok
      ? `Verification panel deployed to ${formatChannelLink(deployRes.channel, guild)}!`
      : deployRes.error;
    return interaction.editReply(await buildVerifyManagerPayload(guild, 'main', notice)).catch(() => null);
  }

  if (customId === 'verify_mgr_syncperms') {
    await interaction.deferUpdate().catch(() => null);
    const res = await applyVerificationPermissions(guild, cfg);
    const notice = `Channel permissions synced (Categories locked: \`${res.categoriesUpdated}\`, Channels locked: \`${res.channelsUpdated}\`, Verify channel: \`${res.channelUpdated ? 'OK' : 'Skipped'}\`).`;
    return interaction.editReply(await buildVerifyManagerPayload(guild, 'main', notice)).catch(() => null);
  }

  if (customId === 'verify_mgr_toggle') {
    const next = { ...cfg, enabled: !cfg.enabled };
    db.updateVerification(guild.id, next);
    const notice = `Verification system is now \`${next.enabled ? 'ENABLED' : 'PAUSED'}\`.`;
    return interaction.update(await buildVerifyManagerPayload(guild, 'main', notice)).catch(() => null);
  }

  if (customId === 'verify_mgr_toggle_join') {
    const next = { ...cfg, autoAssignUnverified: !cfg.autoAssignUnverified };
    db.updateVerification(guild.id, next);
    const notice = `Auto-assign Unverified role on join is now \`${next.autoAssignUnverified ? 'ON' : 'OFF'}\`.`;
    return interaction.update(await buildVerifyManagerPayload(guild, 'main', notice)).catch(() => null);
  }

  if (customId === 'verify_mgr_sync_members') {
    await interaction.deferUpdate().catch(() => null);
    const unverifiedRole = await resolveGuildEntityById(guild, 'role', cfg.unverifiedRoleId);
    const verifiedRoleId = cfg.verifiedRoleId || cfg.roleId;
    if (!unverifiedRole) {
      return interaction.editReply(await buildVerifyManagerPayload(guild, 'main', 'Bind or Auto-Setup an Unverified role first.')).catch(() => null);
    }
    const botHighest = guild.members.me?.roles?.highest?.position ?? 0;
    if (unverifiedRole.position >= botHighest || !unverifiedRole.editable) {
      return interaction.editReply(await buildVerifyManagerPayload(guild, 'main', `Cannot assign <@&${unverifiedRole.id}> — move my role higher in Server Settings.`)).catch(() => null);
    }

    await guild.members.fetch().catch(() => null);
    let assigned = 0;
    let skipped = 0;
    for (const mem of guild.members.cache.values()) {
      if (mem.user?.bot) continue;
      if (mem.id === guild.ownerId || mem.permissions.has(PermissionFlagsBits.Administrator)) continue;
      if (verifiedRoleId && mem.roles.cache.has(verifiedRoleId)) continue;
      if (mem.roles.cache.has(unverifiedRole.id)) continue;
      if (!mem.manageable) {
        skipped++;
        continue;
      }
      const ok = await mem.roles.add(unverifiedRole, 'Athena Verification: Bulk sync missing Unverified role').then(() => true).catch(() => false);
      if (ok) assigned++;
      else skipped++;
    }
    const notice = `Synced existing members: added <@&${unverifiedRole.id}> to \`${assigned}\` unverified member(s)${skipped ? ` (\`${skipped}\` skipped)` : ''}.`;
    return interaction.editReply(await buildVerifyManagerPayload(guild, 'main', notice)).catch(() => null);
  }

  if (customId === 'verify_mgr_reset') {
    db.deleteVerification(guild.id);
    const payload = await buildVerifyManagerPayload(guild, 'main', 'Verification bindings cleared from database. Run **Auto Setup** or **Manual Bind** anytime to reconfigure.');
    return interaction.update(payload).catch(() => null);
  }
}

export const commands = [
  {
    name: 'verify',
    aliases: ['verification', 'verifymanager', 'vmanager', 'vsetup'],
    description: 'Unified Verification System Manager (Auto Setup, Manual Bind, Unverified/Verified Roles, Modes).',
    category: 'security',
    permissions: [PermissionFlagsBits.Administrator],
    options: [
      {
        name: 'manager',
        description: 'Open the unified interactive Verification Manager panel.',
        type: 1
      },
      {
        name: 'autosetup',
        description: 'Automatically create Unverified/Verified roles, channel, permissions & deploy panel.',
        type: 1,
        options: [
          {
            name: 'mode',
            description: 'Verification challenge type',
            type: 3,
            required: false,
            choices: [
              { name: 'One-Click Button', value: 'button' },
              { name: 'Graphic Image CAPTCHA', value: 'captcha' },
              { name: 'Arithmetic Math Challenge', value: 'math' },
              { name: '6-Digit Security PIN', value: 'pin' }
            ]
          }
        ]
      },
      {
        name: 'setup',
        description: 'Bind channel and roles manually and deploy verification panel.',
        type: 1,
        options: [
          { name: 'channel', description: 'Channel where the verification panel is posted', type: 7, required: true, channel_types: [ChannelType.GuildText, ChannelType.GuildAnnouncement] },
          { name: 'verified_role', description: 'Role granted after completing verification', type: 8, required: true },
          { name: 'unverified_role', description: 'Role auto-assigned on join & removed after verification', type: 8, required: false },
          {
            name: 'mode',
            description: 'Verification challenge type',
            type: 3,
            required: false,
            choices: [
              { name: 'One-Click Button', value: 'button' },
              { name: 'Graphic Image CAPTCHA', value: 'captcha' },
              { name: 'Arithmetic Math Challenge', value: 'math' },
              { name: '6-Digit Security PIN', value: 'pin' }
            ]
          }
        ]
      },
      {
        name: 'mode',
        description: 'Switch verification challenge type and refresh panel.',
        type: 1,
        options: [
          {
            name: 'type',
            description: 'Challenge type',
            type: 3,
            required: true,
            choices: [
              { name: 'One-Click Button', value: 'button' },
              { name: 'Graphic Image CAPTCHA', value: 'captcha' },
              { name: 'Arithmetic Math Challenge', value: 'math' },
              { name: '6-Digit Security PIN', value: 'pin' }
            ]
          }
        ]
      },
      {
        name: 'disable',
        description: 'Disable and reset the server verification system.',
        type: 1
      }
    ],

    async executeSlash(interaction) {
      if (!isExtraOwnerOrHigher(interaction.user.id, interaction.guild)) {
        return interaction.reply(cv2.e.danger(
          `Access Denied | ${WRONG_EMOJI}`,
          `${formatUserLink(interaction.user, interaction.guild)} Only the **Server Owner** or designated **Extra Owners** can manage server verification.`
        ));
      }

      const sub = interaction.options.getSubcommand(false) || 'manager';

      if (sub === 'manager') {
        const payload = await buildVerifyManagerPayload(interaction.guild, 'main');
        return interaction.reply(payload);
      }

      if (sub === 'autosetup') {
        await interaction.deferReply().catch(() => null);
        const mode = interaction.options.getString('mode');
        const res = await runVerifyAutoSetup(interaction.guild, mode);
        const payload = await buildVerifyManagerPayload(
          interaction.guild,
          'main',
          `Auto Setup complete! Bound ${formatChannelLink(res.verifyChannel, interaction.guild)}, <@&${res.unverifiedRole.id}>, and <@&${res.verifiedRole.id}>.`
        );
        return interaction.editReply(payload);
      }

      if (sub === 'setup') {
        await interaction.deferReply().catch(() => null);
        const channel = interaction.options.getChannel('channel');
        const verifiedRole = interaction.options.getRole('verified_role') || interaction.options.getRole('role');
        const unverifiedRole = interaction.options.getRole('unverified_role');
        const mode = interaction.options.getString('mode') || 'button';

        if (!channel || !channel.isTextBased()) {
          return interaction.editReply(cv2.warn(`Invalid Channel | ${WARN_EMOJI}`, 'Please pick a valid text channel.'));
        }
        if (unverifiedRole && unverifiedRole.id === verifiedRole.id) {
          return interaction.editReply(cv2.warn(`Invalid Roles | ${WARN_EMOJI}`, 'Unverified role and Verified role must be different.'));
        }

        const nextCfg = {
          ...getVerifyDataNormalized(interaction.guild.id),
          enabled: true,
          mode,
          categoryId: channel.parentId || null,
          channelId: channel.id,
          roleId: verifiedRole.id,
          verifiedRoleId: verifiedRole.id,
          ...(unverifiedRole ? { unverifiedRoleId: unverifiedRole.id } : {})
        };
        db.updateVerification(interaction.guild.id, nextCfg);
        await applyVerificationPermissions(interaction.guild, nextCfg).catch(() => null);
        await deployVerifyPanel(interaction.guild, nextCfg);
        return interaction.editReply(await buildVerifyManagerPayload(
          interaction.guild,
          'main',
          `Bound ${formatChannelLink(channel, interaction.guild)} and <@&${verifiedRole.id}>.`
        ));
      }

      if (sub === 'mode') {
        const mode = interaction.options.getString('type');
        const cfg = { ...getVerifyDataNormalized(interaction.guild.id), mode };
        db.updateVerification(interaction.guild.id, cfg);
        if (cfg.channelId && cfg.verifiedRoleId) {
          await deployVerifyPanel(interaction.guild, cfg).catch(() => null);
        }
        return interaction.reply(await buildVerifyManagerPayload(
          interaction.guild,
          'main',
          `Challenge type updated to \`${MODE_META[mode]?.label || mode}\`.`
        ));
      }

      if (sub === 'disable') {
        db.deleteVerification(interaction.guild.id);
        return interaction.reply(await buildVerifyManagerPayload(
          interaction.guild,
          'main',
          'Verification configuration cleared.'
        ));
      }
    },

    async executePrefix(message, args) {
      if (!isExtraOwnerOrHigher(message.author.id, message.guild)) {
        return message.reply(cv2.danger(
          `Access Denied | ${WRONG_EMOJI}`,
          `${formatUserLink(message.author, message.guild)} Only the **Server Owner** or designated **Extra Owners** can manage server verification.`
        ));
      }

      const sub = (args[0] || '').toLowerCase();

      if (!sub || sub === 'manager' || sub === 'panel' || sub === 'config' || sub === 'dashboard') {
        return message.reply(await buildVerifyManagerPayload(message.guild, 'main'));
      }

      if (sub === 'manual' || sub === 'bind') {
        return message.reply(await buildVerifyManagerPayload(message.guild, 'manual'));
      }

      if (sub === 'auto' || sub === 'autosetup') {
        const mode = VALID_MODES.has((args[1] || '').toLowerCase()) ? args[1].toLowerCase() : null;
        const res = await runVerifyAutoSetup(message.guild, mode);
        return message.reply(await buildVerifyManagerPayload(
          message.guild,
          'main',
          `Auto Setup complete! Bound ${formatChannelLink(res.verifyChannel, message.guild)}, <@&${res.unverifiedRole.id}>, and <@&${res.verifiedRole.id}>.`
        ));
      }

      if (sub === 'disable' || sub === 'off' || sub === 'reset') {
        db.deleteVerification(message.guild.id);
        return message.reply(cv2.success(
          `Verification Disabled | ${TICK_EMOJI}`,
          `The server verification configuration has been cleared. Run \`!verify\` anytime to reopen the Manager.`
        ));
      }

      if (sub === 'mode') {
        const mode = (args[1] || '').toLowerCase();
        if (!VALID_MODES.has(mode)) {
          return message.reply(cv2.warn(
            `Invalid Mode | ${WARN_EMOJI}`,
            `Choose one of: \`button\`, \`captcha\`, \`math\`, or \`pin\` — or run \`!verify\` to use the interactive Manager.`
          ));
        }
        const cfg = { ...getVerifyDataNormalized(message.guild.id), mode };
        db.updateVerification(message.guild.id, cfg);
        if (cfg.channelId && cfg.verifiedRoleId) {
          await deployVerifyPanel(message.guild, cfg).catch(() => null);
        }
        return message.reply(await buildVerifyManagerPayload(
          message.guild,
          'main',
          `Challenge type updated to \`${MODE_META[mode].label}\`.`
        ));
      }

      if (sub === 'setup') {
        const channel = message.mentions.channels.first() ||
          message.guild.channels.cache.get((args[1] || '').replace(/[<#>]/g, ''));
        const roleMentions = [...message.mentions.roles.values()];
        let verifiedRole = roleMentions[0] ||
          message.guild.roles.cache.get((args[2] || '').replace(/[<@&>]/g, ''));
        let unverifiedRole = roleMentions[1] ||
          (args[3] && !VALID_MODES.has(args[3].toLowerCase())
            ? message.guild.roles.cache.get(args[3].replace(/[<@&>]/g, ''))
            : null);
        const modeArg = args.slice(2).find(a => VALID_MODES.has(a.toLowerCase()))?.toLowerCase() || 'button';

        if (!channel || !verifiedRole) {
          return message.reply(await buildVerifyManagerPayload(
            message.guild,
            'main',
            `Tip: Use **Auto Setup** or **Manual Bind** below, or run \`!verify setup #channel @VerifiedRole [@UnverifiedRole] [button|captcha|math|pin]\`.`
          ));
        }
        if (unverifiedRole && unverifiedRole.id === verifiedRole.id) {
          unverifiedRole = null;
        }

        const nextCfg = {
          ...getVerifyDataNormalized(message.guild.id),
          enabled: true,
          mode: modeArg,
          categoryId: channel.parentId || null,
          channelId: channel.id,
          roleId: verifiedRole.id,
          verifiedRoleId: verifiedRole.id,
          ...(unverifiedRole ? { unverifiedRoleId: unverifiedRole.id } : {})
        };
        db.updateVerification(message.guild.id, nextCfg);
        await applyVerificationPermissions(message.guild, nextCfg).catch(() => null);
        await deployVerifyPanel(message.guild, nextCfg);
        return message.reply(await buildVerifyManagerPayload(
          message.guild,
          'main',
          `Bound ${formatChannelLink(channel, message.guild)} and <@&${verifiedRole.id}>.`
        ));
      }

      return message.reply(await buildVerifyManagerPayload(message.guild, 'main'));
    }
  }
];
