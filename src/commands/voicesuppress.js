import {
  ActionRowBuilder,
  AuditLogEvent,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  UserSelectMenuBuilder
} from 'discord.js';
import db from '../database.js';
import cv2 from '../cv2.js';
import {
  BULLET_EMOJI,
  TICK_EMOJI,
  UPTIME_EMOJI,
  WARN_EMOJI,
  WRONG_EMOJI,
  getRandomHeadingGlyph
} from '../utils/emojis.js';
import {
  formatChannelLink,
  formatUserLink,
  isBotOwnerSync,
  isExtraOwnerOrHigher
} from '../utils/helpers.js';
import { findVoiceAuditEntry, sharedFetchAuditLogs } from '../utils/antinuke.js';

// Per-panel transient selection cache (messageId -> { selectedIds, updatedAt })
const panelSelections = new Map();
// Burst deduplication (guildId:userId -> timestampMs)
const recentEnforceAt = new Map();

function snowflakeTimestampMs(id) {
  try {
    return Number(BigInt(id) >> 22n) + 1420070400000;
  } catch {
    return Date.now();
  }
}

export function isVoiceSuppressController(guild, userId) {
  if (!guild || !userId) return false;
  return isExtraOwnerOrHigher(userId, guild);
}

/**
 * Checks whether `actorId` may suppress `targetMemberOrId` in `guild`.
 * Always protects bots, Bot Owners, Server Owner, Extra Owners (against non-Root), and vcprotect users (against non-Root).
 */
export function evaluateSuppressTarget(guild, actorId, targetMemberOrId) {
  const targetId = String(targetMemberOrId?.id || targetMemberOrId?.user?.id || targetMemberOrId || '').trim();
  if (!/^\d{15,22}$/.test(targetId)) {
    return { allowed: false, reason: 'invalid' };
  }

  const clientId = guild?.client?.user?.id ? String(guild.client.user.id) : null;
  if (clientId && targetId === clientId) {
    return { allowed: false, reason: 'bot' };
  }
  if (targetMemberOrId?.user?.bot) {
    return { allowed: false, reason: 'bot' };
  }
  if (isBotOwnerSync(targetId)) {
    return { allowed: false, reason: 'bot_owner' };
  }
  if (guild && targetId === String(guild.ownerId)) {
    return { allowed: false, reason: 'server_owner' };
  }

  const actorUid = String(actorId || '');
  const actorIsRoot = Boolean((guild && actorUid === String(guild.ownerId)) || isBotOwnerSync(actorUid));

  if (!actorIsRoot && guild && db.isExtraOwner(guild.id, targetId)) {
    return { allowed: false, reason: 'extra_owner' };
  }
  if (!actorIsRoot && guild && db.isVcProtected(guild.id, targetId)) {
    return { allowed: false, reason: 'vc_protected' };
  }

  return { allowed: true, targetId };
}

function getTargetSuppressionMode(entry) {
  return entry?.mode === 'deafen' ? 'deafen' : 'mute';
}

/**
 * Applies Stage Suppress (in Stage VCs) or Server Mute (+ optional Deafen in regular VCs)
 * to a single connected member.
 */
export async function applySuppressionToMember(guild, memberOrId, entry, reason = 'Athena Voice Suppression') {
  if (!guild) return { inVc: false, updated: false, kind: null };
  const userId = String(memberOrId?.id || memberOrId?.user?.id || memberOrId || '').trim();
  if (!/^\d{15,22}$/.test(userId)) return { inVc: false, updated: false, kind: null };

  let member = (memberOrId && typeof memberOrId === 'object' && memberOrId.voice)
    ? memberOrId
    : (guild.members.cache.get(userId) || await guild.members.fetch(userId).catch(() => null));

  if (!member?.voice?.channelId) {
    return { inVc: false, updated: false, kind: null };
  }

  const vc = member.voice.channel || guild.channels.cache.get(member.voice.channelId) || null;
  const isStage = vc?.type === ChannelType.GuildStageVoice;
  const mode = getTargetSuppressionMode(entry);
  const me = guild.members.me || await guild.members.fetchMe?.().catch(() => null);
  const canMute = !me || me.permissions.has(PermissionFlagsBits.MuteMembers);
  const canDeaf = !me || me.permissions.has(PermissionFlagsBits.DeafenMembers);

  let updated = false;
  let kind = isStage ? 'stage_suppress' : 'vc_mute';

  if (isStage) {
    if (!member.voice.suppress && canMute) {
      const ok = await member.voice.setSuppressed(true, reason).then(() => true).catch(() => false);
      if (ok) updated = true;
    }
    if (mode === 'deafen' && !member.voice.serverDeaf && canDeaf) {
      const ok = await member.voice.setDeaf(true, reason).then(() => true).catch(() => false);
      if (ok) updated = true;
    }
  } else {
    if (!member.voice.serverMute && canMute) {
      const ok = await member.voice.setMute(true, reason).then(() => true).catch(() => false);
      if (ok) updated = true;
    }
    if (mode === 'deafen') {
      if (!member.voice.serverDeaf && canDeaf) {
        const ok = await member.voice.setDeaf(true, reason).then(() => true).catch(() => false);
        if (ok) updated = true;
      }
      kind = 'vc_mute_deaf';
    } else if (member.voice.serverDeaf && entry?._explicitModeDowngrade && canDeaf) {
      const ok = await member.voice.setDeaf(false, reason).then(() => true).catch(() => false);
      if (ok) updated = true;
    }
  }

  return { inVc: true, updated, kind };
}

/**
 * Releases active Stage Suppress / Server Mute / Server Deafen from a connected member.
 */
export async function releaseSuppressionFromMember(guild, memberOrId, reason = 'Athena Voice Suppression Released') {
  if (!guild) return { inVc: false, updated: false };
  const userId = String(memberOrId?.id || memberOrId?.user?.id || memberOrId || '').trim();
  if (!/^\d{15,22}$/.test(userId)) return { inVc: false, updated: false };

  // Skip REST member fetch when user isn't even connected to voice in this guild
  if (!(memberOrId && typeof memberOrId === 'object' && memberOrId.voice) && !guild.voiceStates?.cache?.get(userId)?.channelId) {
    return { inVc: false, updated: false };
  }

  const member = (memberOrId && typeof memberOrId === 'object' && memberOrId.voice)
    ? memberOrId
    : (guild.members.cache.get(userId) || await guild.members.fetch(userId).catch(() => null));

  if (!member?.voice?.channelId) return { inVc: false, updated: false };

  const vc = member.voice.channel || guild.channels.cache.get(member.voice.channelId) || null;
  const isStage = vc?.type === ChannelType.GuildStageVoice;
  const me = guild.members.me || await guild.members.fetchMe?.().catch(() => null);
  const chPerms = vc && me && typeof vc.permissionsFor === 'function' ? vc.permissionsFor(me) : me?.permissions;
  const canMute = !chPerms || chPerms.has(PermissionFlagsBits.MuteMembers);
  const canDeaf = !chPerms || chPerms.has(PermissionFlagsBits.DeafenMembers);

  let updated = false;
  if (isStage && member.voice.suppress && canMute) {
    const ok = await member.voice.setSuppressed(false, reason).then(() => true).catch(() => false);
    if (ok) updated = true;
  }
  if (member.voice.serverMute && canMute) {
    const ok = await member.voice.setMute(false, reason).then(() => true).catch(() => false);
    if (ok) updated = true;
  }
  if (member.voice.serverDeaf && canDeaf) {
    const ok = await member.voice.setDeaf(false, reason).then(() => true).catch(() => false);
    if (ok) updated = true;
  }

  return { inVc: true, updated };
}

function storePanelSelection(messageId, guildId, selectedIds = []) {
  if (!messageId) return;
  const cleanIds = Array.from(new Set(selectedIds.filter((id) => /^\d{15,22}$/.test(String(id))))).slice(0, 25);
  panelSelections.set(String(messageId), {
    guildId: String(guildId),
    selectedIds: cleanIds,
    updatedAt: Date.now()
  });

  if (panelSelections.size > 400) {
    const cutoff = Date.now() - 2 * 60 * 60 * 1000;
    for (const [k, v] of panelSelections.entries()) {
      if (v.updatedAt < cutoff) panelSelections.delete(k);
    }
    if (panelSelections.size > 400) {
      const oldest = panelSelections.keys().next().value;
      if (oldest) panelSelections.delete(oldest);
    }
  }
}

function readSelectionFromMessage(message) {
  if (!message?.id) return [];
  const cached = panelSelections.get(String(message.id));
  if (cached?.selectedIds) return cached.selectedIds;

  // Stateless fallback after bot restarts: scan rendered container components for UserSelect defaultValues
  const found = [];
  const scan = (items) => {
    if (!Array.isArray(items)) return;
    for (const comp of items) {
      if (!comp) continue;
      if (comp.type === 5 && (comp.customId === 'vs_select_users' || comp.custom_id === 'vs_select_users')) {
        const defs = comp.defaultValues || comp.default_values || comp.data?.default_values || [];
        for (const d of defs) {
          if (d?.id) found.push(String(d.id));
        }
      }
      if (Array.isArray(comp.components)) scan(comp.components);
    }
  };
  scan(message.components);
  return Array.from(new Set(found)).slice(0, 25);
}

/**
 * Builds the interactive Components V2 Voice Suppression panel featuring a 1-25 multi-user dropdown.
 */
export function buildVoiceSuppressionPanel(guild, selectedIds = [], notice = null) {
  const suppressedList = db.getVoiceSuppressedUsers(guild.id);
  const cleanSelected = Array.from(new Set(
    (selectedIds || []).map(String).filter((id) => /^\d{15,22}$/.test(id))
  )).slice(0, 25);

  const me = guild.members?.me || null;
  const missingPerms = [];
  if (me && !me.permissions.has(PermissionFlagsBits.MuteMembers)) missingPerms.push('Mute Members');
  if (me && !me.permissions.has(PermissionFlagsBits.DeafenMembers)) missingPerms.push('Deafen Members');
  if (me && !me.permissions.has(PermissionFlagsBits.MoveMembers)) missingPerms.push('Move Members');
  const permWarning = missingPerms.length > 0
    ? `\n> ${WARN_EMOJI} **Missing Bot Permission(s):** \`${missingPerms.join(', ')}\``
    : '';

  let activeText = `> ${BULLET_EMOJI} \`No users currently suppressed in this server.\``;
  if (suppressedList.length > 0) {
    const shown = suppressedList.slice(0, 12).map((entry) => {
      const m = guild.members?.cache?.get?.(entry.userId) || null;
      const inVc = Boolean(m?.voice?.channelId);
      const vc = inVc ? (m.voice.channel || guild.channels?.cache?.get?.(m.voice.channelId)) : null;
      const stateTag = entry.mode === 'deafen' ? 'Mute + Deafen' : 'Voice Suppressed';
      const locTag = inVc && vc
        ? `in ${formatChannelLink(vc, guild)}`
        : '`Idle (Enforces on join)`';
      return `> ${BULLET_EMOJI} ${formatUserLink(m || entry.userId, guild)} — \`${stateTag}\` · ${locTag}`;
    });
    if (suppressedList.length > 12) {
      shown.push(`> ${BULLET_EMOJI} *...and \`${suppressedList.length - 12}\` more suppressed user(s)*`);
    }
    activeText = shown.join('\n');
  }

  const selectedText = cleanSelected.length > 0
    ? cleanSelected.slice(0, 15).map((id) => formatUserLink(id, guild)).join(', ') +
      (cleanSelected.length > 15 ? ` *(+${cleanSelected.length - 15} more)*` : '')
    : '`None selected — pick 1 to 25 users from the dropdown below`';

  const noticeBlock = notice ? `\n\n> ${TICK_EMOJI} **Update:** ${notice}` : '';

  const userSelect = new UserSelectMenuBuilder()
    .setCustomId('vs_select_users')
    .setPlaceholder('Select 1 to 25 users to suppress or release...')
    .setMinValues(1)
    .setMaxValues(25);

  if (cleanSelected.length > 0 && typeof userSelect.setDefaultUsers === 'function') {
    userSelect.setDefaultUsers(cleanSelected);
  }

  const selectRow = new ActionRowBuilder().addComponents(userSelect);

  const actionRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('vs_act_suppress')
      .setLabel('Suppress Voice')
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId('vs_act_deafen')
      .setLabel('Suppress + Deafen')
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId('vs_act_release')
      .setLabel('Release / Unsuppress')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId('vs_act_disconnect')
      .setLabel('Disconnect VC')
      .setStyle(ButtonStyle.Secondary)
  );

  const utilityRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('vs_act_select_suppressed')
      .setLabel(`Load Active (${suppressedList.length})`)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(suppressedList.length === 0),
    new ButtonBuilder()
      .setCustomId('vs_act_clear_all')
      .setLabel(`Release All (${suppressedList.length})`)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(suppressedList.length === 0),
    new ButtonBuilder()
      .setCustomId('vs_act_refresh')
      .setLabel('Refresh')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('vs_act_close')
      .setLabel('Close')
      .setStyle(ButtonStyle.Secondary)
  );

  const container = {
    type: 17,
    components: [
      {
        type: 10,
        content:
          `# ${getRandomHeadingGlyph()} Voice Suppression Matrix | ${suppressedList.length > 0 ? TICK_EMOJI : WARN_EMOJI}\n` +
          `> -# ${UPTIME_EMOJI} Target **1–25 users** via dropdown to enforce server-wide **Stage Suppress** (Stage VCs) & **Persistent Server Mute** (Voice Channels).`
      },
      { type: 14, divider: true },
      {
        type: 10,
        content:
          `> ${BULLET_EMOJI} **Voice Channels:** Enforces persistent \`Server Mute\` (+ optional \`Deafen\`) across VC joins, hops & unauthorized unmutes.\n` +
          `> ${BULLET_EMOJI} **Stage Channels:** Enforces native Discord \`Stage Suppress\` automatically.\n` +
          `> ${BULLET_EMOJI} **Active Suppressed (\`${suppressedList.length}\`):**\n${activeText}${permWarning}`
      },
      { type: 14, divider: true },
      {
        type: 10,
        content:
          `> ${BULLET_EMOJI} **Selected Targets (\`${cleanSelected.length}\`):** ${selectedText}${noticeBlock}`
      },
      selectRow.toJSON(),
      actionRow.toJSON(),
      utilityRow.toJSON(),
      { type: 14, divider: true },
      {
        type: 10,
        content: '-# **Usage:** `!suppress` · `!suppress @u1 @u2` · `!suppress deafen @u1` · `!unsuppress @u1` · `!suppress clear`'
      }
    ]
  };

  return cv2.sanitizeCV2Payload({
    components: [container],
    flags: MessageFlags.IsComponentsV2
  });
}

/**
 * Executes batch suppression, deafen-suppression, release, or VC disconnect on an array of target user IDs.
 */
async function executeBatchAction(guild, actorId, targetIds, actionType) {
  const uniqueIds = Array.from(new Set(targetIds.map(String).filter((id) => /^\d{15,22}$/.test(id))));
  if (uniqueIds.length === 0) {
    return { okCount: 0, inVcCount: 0, skippedReasons: [], notice: 'No target users selected.' };
  }

  const members = await Promise.all(
    uniqueIds.map((uid) =>
      guild.members.cache.get(uid) || guild.members.fetch(uid).catch(() => null)
    )
  );

  if (actionType === 'release') {
    const { removedIds } = db.removeVoiceSuppressions(guild.id, uniqueIds);
    const results = await Promise.all(
      uniqueIds.map((uid, i) =>
        releaseSuppressionFromMember(guild, members[i] || uid, 'Athena Voice Suppression Released')
      )
    );
    const releasedInVc = results.filter((r) => r.inVc && r.updated).length;
    const totalReleased = Math.max(removedIds.length, releasedInVc);
    const notice = removedIds.length > 0
      ? `Released **${removedIds.length}** user(s) from voice suppression (${releasedInVc} live in VC).`
      : (releasedInVc > 0
        ? `Unmuted/unsuppressed **${releasedInVc}** user(s) currently in VC.`
        : 'None of the selected users were suppressed.');
    return { okCount: totalReleased, inVcCount: releasedInVc, skippedReasons: [], notice };
  }

  if (actionType === 'disconnect') {
    const me = guild.members.me || await guild.members.fetchMe?.().catch(() => null);
    if (me && !me.permissions.has(PermissionFlagsBits.MoveMembers)) {
      return { okCount: 0, inVcCount: 0, skippedReasons: [], notice: 'Missing **Move Members** permission to disconnect users.' };
    }
    let kicked = 0;
    let skipped = 0;
    const tasks = [];
    for (let i = 0; i < uniqueIds.length; i++) {
      const m = members[i];
      const check = evaluateSuppressTarget(guild, actorId, m || uniqueIds[i]);
      if (!check.allowed) {
        skipped++;
        continue;
      }
      if (m?.voice?.channelId) {
        tasks.push(
          m.voice.disconnect('Athena Voice Suppression Disconnect')
            .then(() => { kicked++; })
            .catch(() => null)
        );
      }
    }
    await Promise.all(tasks);
    return {
      okCount: kicked,
      inVcCount: kicked,
      skippedReasons: [],
      notice: `Disconnected **${kicked}** selected user(s) from Voice.${skipped > 0 ? ` Skipped **${skipped}** protected/immune target(s).` : ''}`
    };
  }

  // actionType === 'suppress' or 'deafen'
  const mode = actionType === 'deafen' ? 'deafen' : 'mute';
  const eligibleIds = [];
  const eligibleMembers = new Map();
  let skippedProtected = 0;
  let skippedImmune = 0;

  for (let i = 0; i < uniqueIds.length; i++) {
    const uid = uniqueIds[i];
    const m = members[i];
    const check = evaluateSuppressTarget(guild, actorId, m || uid);
    if (!check.allowed) {
      if (check.reason === 'vc_protected' || check.reason === 'extra_owner') skippedProtected++;
      else skippedImmune++;
      continue;
    }
    eligibleIds.push(uid);
    if (m) eligibleMembers.set(uid, m);
  }

  if (eligibleIds.length === 0) {
    return {
      okCount: 0,
      inVcCount: 0,
      skippedReasons: [],
      notice: `No eligible targets suppressed (${skippedProtected} protected, ${skippedImmune} immune/bot).`
    };
  }

  const prevMap = db.getVoiceSuppressionMap(guild.id);
  db.addVoiceSuppressions(guild.id, eligibleIds, {
    mode,
    addedBy: actorId,
    reason: mode === 'deafen' ? 'Voice Suppression (Mute + Deafen)' : 'Voice Suppression (Mute / Stage Suppress)'
  });

  const applyResults = await Promise.all(
    eligibleIds.map((uid) => {
      const downgraded = prevMap[uid]?.mode === 'deafen' && mode === 'mute';
      return applySuppressionToMember(
        guild,
        eligibleMembers.get(uid) || uid,
        { mode, _explicitModeDowngrade: downgraded },
        `Athena Voice Suppression (${mode === 'deafen' ? 'Mute + Deafen' : 'Stage/VC Suppress'})`
      );
    })
  );
  const liveApplied = applyResults.filter((r) => r.inVc).length;

  const label = mode === 'deafen' ? 'Suppress + Deafen' : 'Voice Suppression';
  const skipNotes = [];
  if (skippedProtected > 0) skipNotes.push(`${skippedProtected} protected`);
  if (skippedImmune > 0) skipNotes.push(`${skippedImmune} immune`);
  const suffix = skipNotes.length > 0 ? ` (Skipped: ${skipNotes.join(', ')})` : '';

  return {
    okCount: eligibleIds.length,
    inVcCount: liveApplied,
    skippedReasons: skipNotes,
    notice: `Applied **${label}** to **${eligibleIds.length}** user(s) — **${liveApplied}** active in VC now (auto-enforces on join/hop).${suffix}`
  };
}

/**
 * Handles all `vs_*` interactive panel actions (multi-user select menu + buttons).
 */
export async function handleVoiceSuppressionInteraction(interaction) {
  const guild = interaction.guild;
  if (!guild) return false;

  if (!isVoiceSuppressController(guild, interaction.user.id)) {
    return interaction.reply({
      ...cv2.danger(`Access Denied | ${WRONG_EMOJI}`, 'Only the **Server Owner**, **Bot Owner**, and **Extra Owners** can manage Voice Suppression.'),
      flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
    }).catch(() => null);
  }

  const cid = interaction.customId;
  if (cid === 'vs_act_close') {
    panelSelections.delete(String(interaction.message?.id || ''));
    return interaction.message.delete().catch(() => null);
  }

  if (cid === 'vs_select_users' && interaction.isAnySelectMenu()) {
    const selectedIds = Array.isArray(interaction.values) ? interaction.values : [];
    storePanelSelection(interaction.message?.id, guild.id, selectedIds);
    const notice = `Loaded **${selectedIds.length}** selected target(s). Click **Suppress Voice**, **Suppress + Deafen**, or **Release / Unsuppress**.`;
    return interaction.update(buildVoiceSuppressionPanel(guild, selectedIds, notice)).catch(() => null);
  }

  if (cid === 'vs_act_refresh') {
    const currentSelected = readSelectionFromMessage(interaction.message);
    return interaction.update(buildVoiceSuppressionPanel(guild, currentSelected, 'Refreshed live Voice Channel suppression status.')).catch(() => null);
  }

  if (cid === 'vs_act_select_suppressed') {
    const activeIds = db.getVoiceSuppressedUsers(guild.id).map((e) => e.userId).slice(0, 25);
    storePanelSelection(interaction.message?.id, guild.id, activeIds);
    const notice = activeIds.length > 0
      ? `Selected all **${activeIds.length}** currently suppressed member(s) in the dropdown.`
      : 'No active suppressed users to select.';
    return interaction.update(buildVoiceSuppressionPanel(guild, activeIds, notice)).catch(() => null);
  }

  if (cid === 'vs_act_clear_all') {
    await interaction.deferUpdate().catch(() => null);
    const { removedIds } = db.clearVoiceSuppressions(guild.id);
    let releasedInVc = 0;
    for (const uid of removedIds) {
      const res = await releaseSuppressionFromMember(guild, uid, 'Athena Voice Suppression Clear All');
      if (res.inVc && res.updated) releasedInVc++;
    }
    panelSelections.delete(String(interaction.message?.id || ''));
    const notice = removedIds.length > 0
      ? `Cleared all **${removedIds.length}** voice suppression(s) (${releasedInVc} live unmuted/unsuppressed in VC).`
      : 'Voice suppression list is already empty.';
    return interaction.editReply(buildVoiceSuppressionPanel(guild, [], notice)).catch(() => null);
  }

  const actionMap = {
    vs_act_suppress: 'suppress',
    vs_act_deafen: 'deafen',
    vs_act_release: 'release',
    vs_act_disconnect: 'disconnect'
  };
  const actionType = actionMap[cid];
  if (!actionType) return false;

  const selectedIds = readSelectionFromMessage(interaction.message);
  if (selectedIds.length === 0) {
    return interaction.update(
      buildVoiceSuppressionPanel(guild, [], 'Pick **1 to 25 users** in the dropdown first before applying an action.')
    ).catch(() => null);
  }

  await interaction.deferUpdate().catch(() => null);
  const res = await executeBatchAction(guild, interaction.user.id, selectedIds, actionType);
  storePanelSelection(interaction.message?.id, guild.id, selectedIds);
  return interaction.editReply(buildVoiceSuppressionPanel(guild, selectedIds, res.notice)).catch(() => null);
}

/**
 * Real-time `voiceStateUpdate` enforcer: applies Stage Suppress / VC Server-Mute on join, switch, or unauthorized unmute.
 */
export async function handleVoiceSuppressionState(oldState, newState) {
  const guild = newState?.guild || oldState?.guild;
  const userId = String(newState?.id || oldState?.id || newState?.member?.id || oldState?.member?.id || '');
  if (!guild || !userId) return;
  if (newState?.member?.user?.bot || oldState?.member?.user?.bot) return;

  const entry = db.getVoiceSuppressionEntry(guild.id, userId);
  if (!entry) return;

  // Never suppress Server Owner or Bot Owner
  if (userId === String(guild.ownerId) || isBotOwnerSync(userId)) {
    db.removeVoiceSuppressions(guild.id, [userId]);
    return;
  }

  if (!newState?.channelId) return;

  const vc = newState.channel || guild.channels.cache.get(newState.channelId) || null;
  const isStage = vc?.type === ChannelType.GuildStageVoice;
  const mode = getTargetSuppressionMode(entry);

  const channelChanged = oldState?.channelId !== newState.channelId;
  const becameUnmuted = !isStage && Boolean(oldState?.serverMute && !newState.serverMute);
  const becameUnsuppressed = isStage && Boolean(oldState?.suppress && !newState.suppress);
  const becameUndeafened = mode === 'deafen' && Boolean(oldState?.serverDeaf && !newState.serverDeaf);

  // Check if same-channel unmute/unsuppress came manually from Server Owner or Bot Owner
  if (!channelChanged && (becameUnmuted || becameUnsuppressed || becameUndeafened)) {
    const client = guild.client;
    let executor = null;
    const changeMatches = (c) => {
      const val = c.new_value !== undefined ? c.new_value : c.new;
      return (becameUnmuted && c.key === 'mute' && val === false) ||
        (becameUnsuppressed && c.key === 'suppress' && val === false) ||
        (becameUndeafened && c.key === 'deaf' && val === false);
    };

    const ring = findVoiceAuditEntry(guild.id, AuditLogEvent.MemberUpdate, {
      targetId: userId,
      excludeExecutorId: client?.user?.id,
      changeMatches,
      maxAgeMs: 10_000
    });
    if (ring?.executor) {
      executor = ring.executor;
    } else if (client?.token) {
      await new Promise((r) => setTimeout(r, 120));
      const rawLogs = await sharedFetchAuditLogs(guild.id, client.token, AuditLogEvent.MemberUpdate, 5).catch(() => null);
      const match = (rawLogs?.audit_log_entries || []).find((e) => {
        if (e.target_id !== userId || e.user_id === client.user?.id) return false;
        if (Date.now() - snowflakeTimestampMs(e.id) >= 12_000) return false;
        return Array.isArray(e.changes) && e.changes.some(changeMatches);
      });
      if (match?.user_id) executor = { id: match.user_id };
    }

    if (executor && (String(executor.id) === String(guild.ownerId) || isBotOwnerSync(executor.id))) {
      db.removeVoiceSuppressions(guild.id, [userId]);
      return;
    }
  }

  const missingStageSuppress = isStage && !newState.suppress;
  const missingVcMute = !isStage && !newState.serverMute;
  const missingDeaf = mode === 'deafen' && !newState.serverDeaf;

  if (!channelChanged && !missingStageSuppress && !missingVcMute && !missingDeaf) {
    return;
  }

  const dedupeKey = `${guild.id}:${userId}:${newState.channelId || 'none'}:${Number(Boolean(becameUnmuted))}${Number(Boolean(becameUnsuppressed))}${Number(Boolean(becameUndeafened))}`;
  const now = Date.now();
  if (now - (recentEnforceAt.get(dedupeKey) || 0) < 350) return;
  recentEnforceAt.set(dedupeKey, now);
  if (recentEnforceAt.size > 500) {
    const cutoff = now - 60_000;
    for (const [k, ts] of recentEnforceAt.entries()) {
      if (ts < cutoff) recentEnforceAt.delete(k);
    }
    while (recentEnforceAt.size > 500) {
      const oldest = recentEnforceAt.keys().next().value;
      if (!oldest) break;
      recentEnforceAt.delete(oldest);
    }
  }

  await applySuppressionToMember(
    guild,
    newState.member || userId,
    entry,
    'Athena Voice Suppression: Active persistent enforcement'
  );
}

/**
 * Startup sweep: enforces active database voice suppressions across all live VCs/Stages after bot restart.
 */
export async function enforceAllVoiceSuppressions(client) {
  if (!client?.guilds?.cache) return;
  for (const guild of client.guilds.cache.values()) {
    try {
      const list = db.getVoiceSuppressedUsers(guild.id);
      for (const entry of list) {
        const vs = guild.voiceStates?.cache?.get(entry.userId);
        if (vs?.channelId) {
          await applySuppressionToMember(guild, vs.member || entry.userId, entry, 'Athena Voice Suppression: Boot sync');
        }
      }
    } catch {}
  }
}

async function resolvePrefixTargets(message, args = []) {
  const collected = new Map();

  for (const [uid, member] of (message.mentions?.members || new Map()).entries()) {
    collected.set(uid, member);
  }
  for (const [uid, user] of (message.mentions?.users || new Map()).entries()) {
    if (!collected.has(uid)) {
      const m = await message.guild.members.fetch(uid).catch(() => null);
      collected.set(uid, m || user);
    }
  }

  for (const raw of args) {
    const match = String(raw || '').trim().match(/^(?:<@!?(\d{15,22})>|(\d{15,22}))$/);
    const id = match ? (match[1] || match[2]) : null;
    if (id && !collected.has(id)) {
      const m = message.guild.members.cache.get(id)
        || await message.guild.members.fetch(id).catch(() => null);
      if (m) collected.set(id, m);
      else collected.set(id, id);
    }
  }

  if (collected.size === 0 && message.reference?.messageId) {
    const ref = await message.channel.messages.fetch(message.reference.messageId).catch(() => null);
    if (ref?.author?.id) {
      const m = ref.member || await message.guild.members.fetch(ref.author.id).catch(() => null);
      collected.set(ref.author.id, m || ref.author);
    }
  }

  return Array.from(collected.keys());
}

export const commands = [
  {
    name: 'voicesuppress',
    aliases: [
      'suppress', 'vcsuppress', 'suppressvc', 'suppressvoice',
      'voicesuppression', 'vsuppression', 'suppression', 'vs',
      'voicemute', 'mutevoice', 'quietvc', 'vcquiet',
      'silencemic', 'shh', 'gag', 'reducevoice', 'voicelimit'
    ],
    description: 'Suppress 1-25 users in Voice Channels (Server Mute) and Stage Channels (Suppress) via dropdown.',
    category: 'moderation',
    permissions: [PermissionFlagsBits.MuteMembers],
    options: [
      {
        name: 'action',
        description: 'Open multi-user dropdown panel or run an immediate action',
        type: 3,
        required: false,
        choices: [
          { name: 'Interactive Multi-User Panel (panel)', value: 'panel' },
          { name: 'Suppress Voice (add)', value: 'add' },
          { name: 'Suppress + Deafen (deafen)', value: 'deafen' },
          { name: 'Release / Unsuppress (remove)', value: 'remove' },
          { name: 'List Active Suppressed (list)', value: 'list' },
          { name: 'Clear All Suppressed (clear)', value: 'clear' }
        ]
      },
      { name: 'user', description: 'First target user', type: 6, required: false },
      { name: 'user2', description: 'Second target user', type: 6, required: false },
      { name: 'user3', description: 'Third target user', type: 6, required: false },
      { name: 'user4', description: 'Fourth target user', type: 6, required: false },
      { name: 'user5', description: 'Fifth target user', type: 6, required: false }
    ],
    async executePrefix(message, args) {
      const guild = message.guild;
      if (!isVoiceSuppressController(guild, message.author.id)) {
        return message.reply(cv2.danger(`Access Denied | ${WRONG_EMOJI}`, 'Only the **Server Owner**, **Bot Owner**, and **Extra Owners** can use Voice Suppression.'));
      }

      const sub = String(args[0] || '').toLowerCase().trim();
      const prefix = db.getGuildConfig(guild.id)?.prefix || '!';

      if (!sub || ['panel', 'menu', 'ui', 'dashboard'].includes(sub)) {
        const payload = buildVoiceSuppressionPanel(guild, []);
        const sent = await message.reply(payload);
        if (sent?.id) storePanelSelection(sent.id, guild.id, []);
        return sent;
      }

      if (['list', 'ls', 'active', 'status'].includes(sub)) {
        const payload = buildVoiceSuppressionPanel(guild, []);
        const sent = await message.reply(payload);
        if (sent?.id) storePanelSelection(sent.id, guild.id, []);
        return sent;
      }

      if (['clear', 'reset', 'releaseall', 'clearall'].includes(sub)) {
        const { removedIds } = db.clearVoiceSuppressions(guild.id);
        let released = 0;
        for (const uid of removedIds) {
          const r = await releaseSuppressionFromMember(guild, uid, 'Athena Voice Suppression Clear');
          if (r.inVc && r.updated) released++;
        }
        return message.reply(cv2.success(
          `Voice Suppressions Cleared | ${TICK_EMOJI}`,
          removedIds.length > 0
            ? `> ${BULLET_EMOJI} Cleared **${removedIds.length}** suppressed user(s) (**${released}** live in VC).`
            : `> ${BULLET_EMOJI} No users were suppressed in **${guild.name}**.`
        ));
      }

      if (['remove', 'rem', 'rm', 'release', 'unsuppress', 'off', 'stop', 'unmute'].includes(sub)) {
        const targetIds = await resolvePrefixTargets(message, args.slice(1));
        if (targetIds.length === 0) {
          return message.reply(cv2.warn(`Missing Target | ${WARN_EMOJI}`, `Mention one or more users to release: \`${prefix}suppress remove @user1 @user2\``));
        }
        const res = await executeBatchAction(guild, message.author.id, targetIds, 'release');
        return message.reply(cv2.success(
          `Voice Suppression Released | ${TICK_EMOJI}`,
          `> ${BULLET_EMOJI} ${res.notice}`
        ));
      }

      if (['kick', 'disconnect', 'dc'].includes(sub)) {
        const targetIds = await resolvePrefixTargets(message, args.slice(1));
        if (targetIds.length === 0) {
          return message.reply(cv2.warn(`Missing Target | ${WARN_EMOJI}`, `Mention one or more users to disconnect: \`${prefix}suppress kick @user1 @user2\``));
        }
        const res = await executeBatchAction(guild, message.author.id, targetIds, 'disconnect');
        return message.reply(cv2.success(
          `VC Disconnect Executed | ${TICK_EMOJI}`,
          `> ${BULLET_EMOJI} ${res.notice}`
        ));
      }

      const explicitDeafen = ['deafen', 'deaf', 'muteanddeaf'].includes(sub);
      const explicitAdd = ['add', 'on', 'mute', 'stage'].includes(sub);
      const targetArgs = (explicitDeafen || explicitAdd) ? args.slice(1) : args;
      const targetIds = await resolvePrefixTargets(message, targetArgs);

      if (targetIds.length === 0) {
        return message.reply(cv2.warn(
          `Usage | ${WARN_EMOJI}`,
          `> ${BULLET_EMOJI} Open multi-user dropdown panel: \`${prefix}suppress\`\n` +
          `> ${BULLET_EMOJI} Suppress user(s): \`${prefix}suppress @user1 @user2\`\n` +
          `> ${BULLET_EMOJI} Suppress + Deafen: \`${prefix}suppress deafen @user1\`\n` +
          `> ${BULLET_EMOJI} Release user(s): \`${prefix}unsuppress @user1 @user2\``
        ));
      }

      const actionMode = explicitDeafen ? 'deafen' : 'suppress';
      const res = await executeBatchAction(guild, message.author.id, targetIds, actionMode);
      const sent = await message.reply(buildVoiceSuppressionPanel(guild, targetIds, res.notice));
      if (sent?.id) storePanelSelection(sent.id, guild.id, targetIds);
      return sent;
    },
    async executeSlash(interaction) {
      const guild = interaction.guild;
      if (!isVoiceSuppressController(guild, interaction.user.id)) {
        return interaction.reply(cv2.asEphemeral(cv2.danger(`Access Denied | ${WRONG_EMOJI}`, 'Only the **Server Owner**, **Bot Owner**, and **Extra Owners** can use Voice Suppression.'))).catch(() => null);
      }

      const action = interaction.options.getString('action') || 'panel';
      const targetIds = [];
      for (const optName of ['user', 'user2', 'user3', 'user4', 'user5']) {
        const u = interaction.options.getUser(optName);
        if (u?.id && !targetIds.includes(u.id)) targetIds.push(u.id);
      }

      if (action === 'panel' || action === 'list') {
        if (targetIds.length > 0 && action === 'panel') {
          await interaction.deferReply().catch(() => null);
          const res = await executeBatchAction(guild, interaction.user.id, targetIds, 'suppress');
          return interaction.editReply(buildVoiceSuppressionPanel(guild, targetIds, res.notice)).catch(() => null);
        }
        return interaction.reply(buildVoiceSuppressionPanel(guild, []));
      }

      if (action === 'clear') {
        await interaction.deferReply().catch(() => null);
        const { removedIds } = db.clearVoiceSuppressions(guild.id);
        const relResults = await Promise.all(
          removedIds.map((uid) => releaseSuppressionFromMember(guild, uid, 'Athena Voice Suppression Clear'))
        );
        const released = relResults.filter((r) => r.inVc && r.updated).length;
        return interaction.editReply(buildVoiceSuppressionPanel(
          guild,
          [],
          removedIds.length > 0
            ? `Cleared **${removedIds.length}** voice suppression(s) (**${released}** live in VC).`
            : 'No users were suppressed.'
        )).catch(() => null);
      }

      if (targetIds.length === 0) {
        return interaction.reply(buildVoiceSuppressionPanel(guild, [], 'Select **1 to 25 users** in the dropdown below or pass a user option.'));
      }

      await interaction.deferReply().catch(() => null);
      const actionType = action === 'remove' ? 'release' : (action === 'deafen' ? 'deafen' : 'suppress');
      const res = await executeBatchAction(guild, interaction.user.id, targetIds, actionType);
      return interaction.editReply(buildVoiceSuppressionPanel(guild, targetIds, res.notice)).catch(() => null);
    }
  },
  {
    name: 'unsuppress',
    aliases: [
      'unvoicesuppress', 'unvcsuppress', 'unsuppressvc', 'unvs',
      'releasesuppress', 'releasevoice', 'unmutevoice', 'unquietvc',
      'unsilencemic', 'unshh', 'ungag'
    ],
    description: 'Release one or more users from Voice Suppression and unmute/unsuppress them in VC.',
    category: 'moderation',
    slashHidden: true,
    permissions: [PermissionFlagsBits.MuteMembers],
    async executePrefix(message, args) {
      const guild = message.guild;
      if (!isVoiceSuppressController(guild, message.author.id)) {
        return message.reply(cv2.danger(`Access Denied | ${WRONG_EMOJI}`, 'Only the **Server Owner**, **Bot Owner**, and **Extra Owners** can release Voice Suppression.'));
      }
      const prefix = db.getGuildConfig(guild.id)?.prefix || '!';
      const targetIds = await resolvePrefixTargets(message, args);
      if (targetIds.length === 0) {
        return message.reply(cv2.warn(`Missing Target | ${WARN_EMOJI}`, `Mention one or more users to release: \`${prefix}unsuppress @user1 @user2\``));
      }
      const res = await executeBatchAction(guild, message.author.id, targetIds, 'release');
      return message.reply(cv2.success(
        `Voice Suppression Released | ${TICK_EMOJI}`,
        `> ${BULLET_EMOJI} ${res.notice}`
      ));
    }
  }
];
