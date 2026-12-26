import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  ChannelType,
  MessageFlags,
  PermissionFlagsBits
} from 'discord.js';
import db from '../database.js';
import cv2 from '../cv2.js';
import {
  TICK_EMOJI,
  WRONG_EMOJI,
  WARN_EMOJI,
  BULLET_EMOJI,
  getRandomHeadingGlyph
} from '../utils/emojis.js';
import {
  isBotOwnerSync,
  formatUserLink,
  formatChannelLink
} from '../utils/helpers.js';
import { syncGuildConfigToMongoNow } from '../utils/mongoSync.js';

export const CAM_GRACE_MS = 3_000;
const NOTICE_COOLDOWN_MS = 5_000;

// Key: `${guildId}:${userId}` -> { token, channelId, timeout }
const camModeTimers = new Map();
// Key: `${guildId}:${userId}` -> timestampMs
const camModeNotices = new Map();

export function getCamModeTimerCount() {
  return camModeTimers.size;
}

export function listCamModeTimers() {
  const list = [];
  for (const [key, entry] of camModeTimers.entries()) {
    const [guildId, userId] = key.split(':');
    list.push({ guildId, userId, channelId: entry?.channelId || null });
  }
  return list;
}

/**
 * Checks whether a user is allowed to manage Cam-Mode (Server Owner & Bot Owner only).
 */
export function isCamModeController(guild, userId) {
  if (!guild || !userId) return false;
  const uid = String(userId);
  return uid === String(guild.ownerId) || isBotOwnerSync(uid);
}

/**
 * Checks whether a VC participant is exempt from Cam-Mode rules (Server Owner, Bot Owner, and bots).
 */
export function isCamModeExempt(guild, member, userId = null) {
  if (member?.user?.bot) return true;
  const uid = String(userId || member?.id || member?.user?.id || '');
  if (!uid) return true;
  if (guild && uid === String(guild.ownerId)) return true;
  return isBotOwnerSync(uid);
}

/**
 * Returns true if the voice state is undeafened and mic-unmuted.
 */
function hasAudioViolations(voiceState) {
  if (!voiceState) return false;
  return Boolean(
    voiceState.selfDeaf ||
    voiceState.serverDeaf ||
    voiceState.selfMute ||
    voiceState.serverMute
  );
}

/**
 * Clears any pending 3-second Cam-Mode grace timer for a specific member.
 */
export function clearCamModeTimer(guildId, userId) {
  const key = `${guildId}:${userId}`;
  const entry = camModeTimers.get(key);
  if (entry) {
    clearTimeout(entry.timeout);
    camModeTimers.delete(key);
  }
}

/**
 * Clears all pending Cam-Mode grace timers for a voice channel (or entire guild when channelId is null).
 */
export function clearCamModeTimersForChannel(guildId, channelId = null) {
  const prefix = `${guildId}:`;
  for (const [key, entry] of camModeTimers.entries()) {
    if (!key.startsWith(prefix)) continue;
    if (!channelId || entry.channelId === String(channelId)) {
      clearTimeout(entry.timeout);
      camModeTimers.delete(key);
    }
  }
}

async function resolveGuildChannelById(guild, channelId, meta = null) {
  if (!guild || !channelId) return null;
  const cid = String(channelId).replace(/[<#>]/g, '').trim();
  if (!/^\d{15,22}$/.test(cid)) return null;
  const cached = guild.channels.cache.get(cid);
  if (cached) return cached;
  return await guild.channels.fetch(cid).catch((err) => {
    if (meta && (err?.code === 10003 || err?.status === 404)) meta.deleted = true;
    return null;
  });
}

async function sendCamModeNotice(channel, guild, member, text) {
  if (!channel || !guild || !member || !text) return;
  const key = `${guild.id}:${member.id}`;
  const now = Date.now();
  const last = camModeNotices.get(key) || 0;
  if (now - last < NOTICE_COOLDOWN_MS) return;
  camModeNotices.set(key, now);

  if (camModeNotices.size > 400) {
    for (const [k, ts] of camModeNotices.entries()) {
      if (now - ts > 60_000) camModeNotices.delete(k);
    }
  }

  try {
    if (typeof channel.isTextBased !== 'function' || !channel.isTextBased()) return;
    const me = guild.members?.me || await guild.members?.fetchMe?.().catch(() => null);
    const perms = me ? channel.permissionsFor(me) : null;
    if (!perms || !perms.has(PermissionFlagsBits.ViewChannel) || !perms.has(PermissionFlagsBits.SendMessages)) {
      return;
    }
    const msg = await channel.send({ content: text }).catch(() => null);
    if (msg) {
      const delTimer = setTimeout(() => {
        msg.delete().catch(() => null);
      }, 10_000);
      delTimer.unref?.();
    }
  } catch {
    // Ignore non-critical notice failures
  }
}

async function disconnectNonCompliantMember(voiceState, guild, channel, auditReason, chatReason) {
  if (!voiceState || !guild) return false;
  const member = voiceState.member;
  const me = guild.members?.me || await guild.members?.fetchMe?.().catch(() => null);
  if (me && !me.permissions?.has(PermissionFlagsBits.MoveMembers)) return false;

  try {
    await voiceState.disconnect(auditReason);
    if (channel && member) {
      const userLink = formatUserLink(member, guild);
      const chLink = formatChannelLink(channel, guild);
      await sendCamModeNotice(
        channel,
        guild,
        member,
        `-# ${WARN_EMOJI} **Cam-Mode | Enforcement:** ${userLink} was disconnected from ${chLink} — ${chatReason}`
      );
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Schedules a strict 3-second grace countdown for a member inside a Cam-Mode VC to enable their camera.
 */
function startCamModeTimer(guild, channelId, memberOrUserId) {
  if (!guild || !channelId || !memberOrUserId) return;
  const userId = String(typeof memberOrUserId === 'string' ? memberOrUserId : (memberOrUserId.id || memberOrUserId.user?.id || ''));
  if (!userId) return;
  const cid = String(channelId);
  const key = `${guild.id}:${userId}`;

  const existing = camModeTimers.get(key);
  if (existing && existing.channelId === cid) {
    // Keep original 3s deadline rather than resetting on ancillary VoiceState updates
    return;
  }
  if (existing) {
    clearTimeout(existing.timeout);
    camModeTimers.delete(key);
  }

  const token = Symbol('camModeTimer');
  const timeout = setTimeout(async () => {
    const active = camModeTimers.get(key);
    if (!active || active.token !== token) return;
    camModeTimers.delete(key);

    try {
      if (!db.isCamModeVc(guild.id, cid)) return;
      let vs = guild.voiceStates?.cache?.get(userId) || null;
      const freshMember = vs?.member || guild.members.cache.get(userId) || await guild.members.fetch(userId).catch(() => null);
      if (!vs) vs = freshMember?.voice || null;
      if (!vs || vs.channelId !== cid) return;
      if (isCamModeExempt(guild, freshMember || vs.member, userId)) return;

      if (hasAudioViolations(vs)) {
        const channel = await resolveGuildChannelById(guild, cid);
        await disconnectNonCompliantMember(
          vs,
          guild,
          channel,
          'Athena Cam-Mode: Must remain undeafened and mic unmuted',
          'join **undeafened** and with your **mic unmuted**.'
        );
        return;
      }

      if (!vs.selfVideo) {
        const channel = await resolveGuildChannelById(guild, cid);
        await disconnectNonCompliantMember(
          vs,
          guild,
          channel,
          'Athena Cam-Mode: Camera must be turned ON within 3 seconds',
          'you must **turn ON your camera within 3 seconds** of joining.'
        );
      }
    } catch {
      // Ignore transient lookup errors
    }
  }, CAM_GRACE_MS);

  timeout.unref?.();
  camModeTimers.set(key, { token, channelId: cid, timeout });
}

/**
 * Enforces Cam-Mode audio and 3-second camera rules on voiceStateUpdate events.
 */
export async function handleCamModeVoiceState(oldState, newState) {
  const guild = newState?.guild || oldState?.guild;
  const userId = String(newState?.id || oldState?.id || newState?.member?.id || oldState?.member?.id || '');
  if (!guild || !userId) return;

  let member = newState?.member || oldState?.member || guild.members?.cache?.get(userId) || null;
  if (!member && guild.members?.fetch) {
    member = await guild.members.fetch(userId).catch(() => null);
  }

  if (isCamModeExempt(guild, member, userId)) {
    clearCamModeTimer(guild.id, userId);
    return;
  }

  const newChannelId = newState?.channelId || null;
  const oldChannelId = oldState?.channelId || null;

  if (!newChannelId || !db.isCamModeVc(guild.id, newChannelId)) {
    clearCamModeTimer(guild.id, userId);
    return;
  }

  if (hasAudioViolations(newState)) {
    clearCamModeTimer(guild.id, userId);
    const channel = newState.channel || await resolveGuildChannelById(guild, newChannelId);
    const reason = oldChannelId !== newChannelId
      ? 'you must join **undeafened** and with your **mic unmuted**.'
      : 'stay **undeafened** and keep your **mic unmuted**.';
    await disconnectNonCompliantMember(
      newState,
      guild,
      channel,
      'Athena Cam-Mode: Must stay undeafened and mic unmuted',
      reason
    );
    return;
  }

  if (newState.selfVideo) {
    clearCamModeTimer(guild.id, userId);
    return;
  }

  startCamModeTimer(guild, newChannelId, member || userId);
}

/**
 * Immediately enforces Cam-Mode rules on all non-exempt members currently inside a voice channel.
 */
export async function enforceCamModeOnChannel(guild, channel) {
  if (!guild || !channel || !channel.members) return { disconnected: 0, graceStarted: 0 };
  const disconnectTasks = [];
  let graceStarted = 0;

  for (const member of channel.members.values()) {
    if (isCamModeExempt(guild, member)) continue;
    const vs = member.voice;
    if (!vs || vs.channelId !== channel.id) continue;

    if (hasAudioViolations(vs)) {
      disconnectTasks.push(
        disconnectNonCompliantMember(
          vs,
          guild,
          channel,
          'Athena Cam-Mode: Must stay undeafened and mic unmuted',
          'you must be **undeafened** and **mic unmuted**.'
        )
      );
    } else if (!vs.selfVideo) {
      startCamModeTimer(guild, channel.id, member);
      graceStarted++;
    }
  }

  let disconnected = 0;
  if (disconnectTasks.length > 0) {
    const results = await Promise.allSettled(disconnectTasks);
    disconnected = results.filter((r) => r.status === 'fulfilled' && r.value === true).length;
  }

  if (graceStarted > 0 && typeof channel.isTextBased === 'function' && channel.isTextBased()) {
    const chLink = formatChannelLink(channel, guild);
    channel.send({
      content: `-# ${WARN_EMOJI} **Cam-Mode Activated in ${chLink}:** Turn ON your **camera within 3 seconds** and stay **unmuted & undeafened** or you will be disconnected.`
    }).then((msg) => {
      const t = setTimeout(() => msg?.delete?.().catch(() => null), 10_000);
      t.unref?.();
    }).catch(() => null);
  }

  return { disconnected, graceStarted };
}

/**
 * Re-applies Cam-Mode checks across all configured guild VCs after a bot reboot.
 */
export async function enforceAllCamModeVcs(client) {
  if (!client?.guilds?.cache) return;
  for (const guild of client.guilds.cache.values()) {
    const vcIds = db.getCamModeVcs(guild.id);
    if (!vcIds.length) continue;
    for (const vcId of vcIds) {
      const ch = await resolveGuildChannelById(guild, vcId);
      if (ch && ch.isVoiceBased?.() && ch.members?.size > 0) {
        await enforceCamModeOnChannel(guild, ch).catch(() => null);
      }
    }
  }
}

async function persistCamModeConfig(guildId) {
  if (typeof db.saveCritical === 'function') db.saveCritical();
  syncGuildConfigToMongoNow(db, guildId).catch(() => null);
}

async function pruneMissingCamModeVcs(guild) {
  const configured = db.getCamModeVcs(guild.id);
  const resolvedChannels = [];
  const staleIds = [];

  for (const cid of configured) {
    const meta = { deleted: false };
    const ch = await resolveGuildChannelById(guild, cid, meta);
    if (ch && ch.isVoiceBased?.()) {
      resolvedChannels.push(ch);
    } else if (meta.deleted || (ch && !ch.isVoiceBased?.())) {
      // Only prune on explicit Discord 10003/404 or non-voice channel — never transient API errors!
      staleIds.push(cid);
    }
  }
  for (const staleId of staleIds) {
    db.disableCamModeVc(guild.id, staleId);
  }
  if (staleIds.length > 0) {
    await persistCamModeConfig(guild.id);
  }
  return resolvedChannels;
}

/**
 * Builds the Components V2 status and interactive control panel for Cam-Mode.
 */
export async function buildCamModePanel(guild, currentVc = null, notice = null) {
  const activeVcs = await pruneMissingCamModeVcs(guild);
  const me = guild.members?.me || await guild.members?.fetchMe?.().catch(() => null);
  const canMove = Boolean(me?.permissions?.has(PermissionFlagsBits.MoveMembers));

  const vcListText = activeVcs.length > 0
    ? activeVcs.map((ch) => `-# ${BULLET_EMOJI} ${formatChannelLink(ch, guild)} (\`${ch.id}\`)`).join('\n')
    : `-# ${BULLET_EMOJI} \`None active\``;

  const permWarning = !canMove
    ? `\n\n-# **${WARN_EMOJI} Permission Required:** Grant **Move Members** to Athena so non-compliant users can be disconnected.`
    : '';

  const noticeLine = notice ? `\n\n-# **${TICK_EMOJI} ${notice}**` : '';

  const rowSelect = new ActionRowBuilder().addComponents(
    new ChannelSelectMenuBuilder()
      .setCustomId('cammode_channel_toggle')
      .setPlaceholder('Select a Voice Channel to Toggle Cam-Mode')
      .addChannelTypes(ChannelType.GuildVoice, ChannelType.GuildStageVoice)
  );

  const buttons = [];
  if (currentVc) {
    const isEnabledHere = activeVcs.some((c) => c.id === currentVc.id);
    buttons.push(
      new ButtonBuilder()
        .setCustomId(`cammode_toggle_vc:${currentVc.id}`)
        .setLabel(isEnabledHere ? `Turn Off (#${currentVc.name.slice(0, 22)})` : `Turn On (#${currentVc.name.slice(0, 22)})`)
        .setStyle(isEnabledHere ? ButtonStyle.Danger : ButtonStyle.Success)
    );
  }
  if (activeVcs.length > 0) {
    buttons.push(
      new ButtonBuilder()
        .setCustomId('cammode_disable_all')
        .setLabel('Turn Off All VCs')
        .setStyle(ButtonStyle.Danger)
    );
  }
  buttons.push(
    new ButtonBuilder()
      .setCustomId('cammode_close')
      .setLabel('Close')
      .setStyle(ButtonStyle.Secondary)
  );

  const rowButtons = new ActionRowBuilder().addComponents(...buttons);

  const container = {
    type: 17,
    components: [
      {
        type: 10,
        content:
          `# ${getRandomHeadingGlyph()} VC Cam-Mode Guard | ${activeVcs.length > 0 ? TICK_EMOJI : WARN_EMOJI}\n\n` +
          `-# Require members to join unmuted & undeafened and enable their camera within 3 seconds.`
      },
      { type: 14, divider: true },
      {
        type: 10,
        content:
          `-# **Active Rules:**\n` +
          `-# ${BULLET_EMOJI} **Join Audio:** Must join **undeafened** and **mic unmuted** (disconnects immediately otherwise).\n` +
          `-# ${BULLET_EMOJI} **Camera Timer:** Must turn **ON camera within 3 seconds** (and keep it on) or get disconnected.\n` +
          `-# ${BULLET_EMOJI} **Exemptions:** Only **Server Owner** and **Bot Owner** are exempt — everyone else must comply.${permWarning}`
      },
      { type: 14, divider: true },
      {
        type: 10,
        content:
          `-# **Active Cam-Mode Voice Channels (\`${activeVcs.length}\`):**\n` +
          `${vcListText}${noticeLine}`
      },
      { type: 14, divider: true },
      rowSelect.toJSON(),
      rowButtons.toJSON(),
      { type: 14, divider: true },
      {
        type: 10,
        content: `-# **Usage:** \`!cammode on [#vc]\` · \`!cammode off [#vc|all]\` · \`!cammode status\``
      }
    ]
  };

  return cv2.sanitizeCV2Payload({ components: [container], flags: MessageFlags.IsComponentsV2 });
}

async function applyCamModeAction(guild, member, action, rawChannel = null) {
  const fullMember = member?.id
    ? (guild.members.cache.get(member.id) || await guild.members.fetch(member.id).catch(() => member))
    : member;
  const currentVc = fullMember?.voice?.channel || null;

  if (action === 'all' || (action === 'off' && rawChannel === 'all')) {
    const res = db.disableCamModeVc(guild.id, 'all');
    clearCamModeTimersForChannel(guild.id, null);
    await persistCamModeConfig(guild.id);
    if (!res.removed) {
      return cv2.warn(`Cam-Mode Inactive | ${WARN_EMOJI}`, 'No voice channels currently have Cam-Mode enabled.');
    }
    return cv2.success(
      `Cam-Mode Disabled | ${TICK_EMOJI}`,
      `Turned OFF Cam-Mode in **${res.removedIds.length}** voice channel(s).`
    );
  }

  let targetVc = rawChannel && rawChannel !== 'all' ? rawChannel : currentVc;
  if (typeof targetVc === 'string') {
    targetVc = await resolveGuildChannelById(guild, targetVc);
  }

  if (action === 'status' || !action) {
    return await buildCamModePanel(guild, currentVc);
  }

  if (!targetVc || !targetVc.isVoiceBased?.()) {
    return cv2.warn(
      `Voice Channel Required | ${WARN_EMOJI}`,
      'Join a voice channel or provide a valid voice channel ID (`!cammode on #vc` / `!cammode off #vc`).'
    );
  }

  if (action === 'on') {
    const me = guild.members?.me || await guild.members?.fetchMe?.().catch(() => null);
    if (!me?.permissions?.has(PermissionFlagsBits.MoveMembers)) {
      return cv2.danger(
        `Missing Bot Permission | ${WRONG_EMOJI}`,
        `Grant **Move Members** to Athena before enabling Cam-Mode in ${formatChannelLink(targetVc, guild)}.`
      );
    }

    db.enableCamModeVc(guild.id, targetVc.id);
    await persistCamModeConfig(guild.id);
    const stats = await enforceCamModeOnChannel(guild, targetVc);
    return cv2.success(
      `Cam-Mode Enabled | ${TICK_EMOJI}`,
      `${BULLET_EMOJI} **Channel:** ${formatChannelLink(targetVc, guild)}\n` +
      `${BULLET_EMOJI} **Audio Rule:** Joined members must be **undeafened** and **mic unmuted**.\n` +
      `${BULLET_EMOJI} **Camera Rule:** Must enable **camera within 3 seconds** or get disconnected.\n` +
      `${BULLET_EMOJI} **Exempt:** Server Owner and Bot Owner only.\n` +
      `${BULLET_EMOJI} **Live Check:** Disconnected \`${stats.disconnected}\` muted/deafened user(s), started 3s countdown for \`${stats.graceStarted}\` user(s).`
    );
  }

  if (action === 'off') {
    const res = db.disableCamModeVc(guild.id, targetVc.id);
    clearCamModeTimersForChannel(guild.id, targetVc.id);
    await persistCamModeConfig(guild.id);
    if (!res.removed) {
      return cv2.warn(
        `Cam-Mode Not Active | ${WARN_EMOJI}`,
        `${formatChannelLink(targetVc, guild)} does not have Cam-Mode enabled.`
      );
    }
    return cv2.success(
      `Cam-Mode Disabled | ${TICK_EMOJI}`,
      `Cam-Mode is now turned **OFF** in ${formatChannelLink(targetVc, guild)}. Members may now join muted/deafened or with cameras off.`
    );
  }

  return await buildCamModePanel(guild, currentVc);
}

/**
 * Handles interactive panel buttons and ChannelSelect menus for `cammode_*`.
 */
export async function handleCamModeInteraction(interaction) {
  const guild = interaction.guild;
  if (!guild) return false;

  if (!isCamModeController(guild, interaction.user.id)) {
    return interaction.reply({
      ...cv2.danger(`Access Denied | ${WRONG_EMOJI}`, 'Only the **Server Owner** and **Bot Owner** can manage Cam-Mode.'),
      flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
    }).catch(() => null);
  }

  const cid = interaction.customId;
  if (cid === 'cammode_close') {
    return interaction.message.delete().catch(() => null);
  }

  const currentVc = interaction.member?.voice?.channel || null;

  if (cid === 'cammode_disable_all') {
    await interaction.deferUpdate().catch(() => null);
    db.disableCamModeVc(guild.id, 'all');
    clearCamModeTimersForChannel(guild.id, null);
    await persistCamModeConfig(guild.id);
    return interaction.editReply(await buildCamModePanel(guild, currentVc, 'Cam-Mode disabled across all voice channels.')).catch(() => null);
  }

  let targetVcId = null;
  if (cid === 'cammode_channel_toggle' && interaction.isAnySelectMenu()) {
    targetVcId = interaction.values?.[0] || null;
  } else if (cid.startsWith('cammode_toggle_vc:')) {
    targetVcId = cid.split(':')[1] || null;
  }

  if (targetVcId) {
    await interaction.deferUpdate().catch(() => null);
    const ch = await resolveGuildChannelById(guild, targetVcId);
    if (!ch || !ch.isVoiceBased?.()) {
      return interaction.editReply(await buildCamModePanel(guild, currentVc, 'Selected voice channel no longer exists.')).catch(() => null);
    }

    if (db.isCamModeVc(guild.id, ch.id)) {
      db.disableCamModeVc(guild.id, ch.id);
      clearCamModeTimersForChannel(guild.id, ch.id);
      await persistCamModeConfig(guild.id);
      return interaction.editReply(await buildCamModePanel(guild, currentVc, `Cam-Mode turned OFF in ${formatChannelLink(ch, guild)}.`)).catch(() => null);
    }

    const me = guild.members?.me || await guild.members?.fetchMe?.().catch(() => null);
    const chPerms = ch.permissionsFor ? ch.permissionsFor(me) : me?.permissions;
    if (!chPerms?.has(PermissionFlagsBits.MoveMembers)) {
      return interaction.editReply(await buildCamModePanel(guild, currentVc, 'Missing Move Members permission to enforce Cam-Mode.')).catch(() => null);
    }

    db.enableCamModeVc(guild.id, ch.id);
    await persistCamModeConfig(guild.id);
    await enforceCamModeOnChannel(guild, ch);
    return interaction.editReply(await buildCamModePanel(guild, currentVc, `Cam-Mode turned ON in ${formatChannelLink(ch, guild)}.`)).catch(() => null);
  }

  return false;
}

export const commands = [
  {
    name: 'cammode',
    aliases: ['camvc', 'camgate', 'vccam', 'forcecam'],
    description: 'Require unmuted/undeafened audio and camera ON within 3s in a VC (Server/Bot Owner only).',
    category: 'moderation',
    permissions: [PermissionFlagsBits.Administrator],
    options: [
      {
        name: 'action',
        description: 'Turn Cam-Mode on, off, off for all VCs, or view status panel',
        type: 3,
        required: false,
        choices: [
          { name: 'Enable (on)', value: 'on' },
          { name: 'Disable (off)', value: 'off' },
          { name: 'Disable All VCs (all)', value: 'all' },
          { name: 'Status Panel (status)', value: 'status' }
        ]
      },
      {
        name: 'channel',
        description: 'Target voice channel (defaults to your current VC)',
        type: 7,
        channel_types: [ChannelType.GuildVoice, ChannelType.GuildStageVoice],
        required: false
      }
    ],
    async executePrefix(message, args) {
      if (!isCamModeController(message.guild, message.author.id)) {
        return message.reply(
          cv2.danger(`Access Denied | ${WRONG_EMOJI}`, 'Only the **Server Owner** and **Bot Owner** can toggle Cam-Mode.')
        );
      }

      const rawFirst = (args[0] || '').toLowerCase();
      if (!rawFirst || rawFirst === 'status' || rawFirst === 'list' || rawFirst === 'panel') {
        const payload = await applyCamModeAction(message.guild, message.member, 'status');
        return message.reply(payload);
      }

      if (rawFirst === 'on' || rawFirst === 'enable') {
        const channelArg = message.mentions.channels.first() || args[1] || null;
        const payload = await applyCamModeAction(message.guild, message.member, 'on', channelArg);
        return message.reply(payload);
      }

      if (rawFirst === 'off' || rawFirst === 'disable') {
        const rawTarget = (args[1] || '').toLowerCase() === 'all'
          ? 'all'
          : (message.mentions.channels.first() || args[1] || null);
        const payload = await applyCamModeAction(message.guild, message.member, 'off', rawTarget);
        return message.reply(payload);
      }

      if (rawFirst === 'all') {
        const payload = await applyCamModeAction(message.guild, message.member, 'all');
        return message.reply(payload);
      }

      // Shorthand: `!cammode #vc` or `!cammode <vcId>` toggles that VC
      const ch = message.mentions.channels.first() || await resolveGuildChannelById(message.guild, args[0]);
      if (ch && ch.isVoiceBased?.()) {
        const nextAction = db.isCamModeVc(message.guild.id, ch.id) ? 'off' : 'on';
        const payload = await applyCamModeAction(message.guild, message.member, nextAction, ch);
        return message.reply(payload);
      }

      return message.reply(
        cv2.warn(`Invalid Usage | ${WARN_EMOJI}`, 'Usage: `!cammode on [#vc]`, `!cammode off [#vc|all]`, or `!cammode status`.')
      );
    },
    async executeSlash(interaction) {
      if (!isCamModeController(interaction.guild, interaction.user.id)) {
        return interaction.reply({
          ...cv2.danger(`Access Denied | ${WRONG_EMOJI}`, 'Only the **Server Owner** and **Bot Owner** can toggle Cam-Mode.'),
          flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
        });
      }

      const action = interaction.options.getString('action') || 'status';
      const channel = interaction.options.getChannel('channel');
      const payload = await applyCamModeAction(interaction.guild, interaction.member, action, channel);
      return interaction.reply(payload);
    }
  }
];
