import { AuditLogEvent } from 'discord.js';
import db from '../database.js';
import { directStrike, isChannelRestoring, markChannelRestoring, isGuildUnderAttack, triggerSnapshotSync, suppressGuildChannelReorder, isGuildChannelReorderSuppressed } from '../utils/antinuke.js';
import { buildServerLogEmbed, logServerEvent, getAuditExecutorAndReason, isServerLogModuleEnabled } from '../utils/serverLogger.js';
import { formatUserLink, formatChannelLink } from '../utils/helpers.js';

export default {
  name: 'channelUpdate',
  async execute(oldChannel, newChannel) {
    if (!newChannel.guild) return;

    // ⚡ Ignore update events fired by Athena's own restoration, JTC rooms, or JTC infrastructure
    if (isChannelRestoring(newChannel.id) || db.isJtcChannel(newChannel.id) || db.isJtcInfrastructure(newChannel.guild.id, newChannel.id)) return;

    const guild = newChannel.guild;

    // Non-blocking server log entry for channel updates (runs regardless of Anti-Nuke toggle)
    (async () => {
      try {
        if (!isServerLogModuleEnabled(guild.id, 'channels')) return;
        const changes = [];
        if (oldChannel.name !== newChannel.name) changes.push(`**Name:** \`${oldChannel.name}\` ➔ \`${newChannel.name}\``);
        if (oldChannel.topic !== newChannel.topic) changes.push(`**Topic:** \`${oldChannel.topic || 'None'}\` ➔ \`${newChannel.topic || 'None'}\``);
        if (oldChannel.parentId !== newChannel.parentId) changes.push(`**Category:** \`${oldChannel.parent?.name || 'None'}\` ➔ \`${newChannel.parent?.name || 'None'}\``);
        if (oldChannel.nsfw !== newChannel.nsfw) changes.push(`**NSFW:** \`${oldChannel.nsfw}\` ➔ \`${newChannel.nsfw}\``);
        if (oldChannel.bitrate !== newChannel.bitrate) changes.push(`**Bitrate:** \`${(oldChannel.bitrate / 1000) || 0}kbps\` ➔ \`${(newChannel.bitrate / 1000) || 0}kbps\``);
        if (oldChannel.userLimit !== newChannel.userLimit) changes.push(`**User Limit:** \`${oldChannel.userLimit || 'Unlimited'}\` ➔ \`${newChannel.userLimit || 'Unlimited'}\``);
        if (oldChannel.rateLimitPerUser !== newChannel.rateLimitPerUser) changes.push(`**Slowmode:** \`${oldChannel.rateLimitPerUser || 0}s\` ➔ \`${newChannel.rateLimitPerUser || 0}s\``);

        if (changes.length === 0) return;

        const { executor, reason } = await getAuditExecutorAndReason(guild, AuditLogEvent.ChannelUpdate, newChannel.id);
        const executorStr = executor ? `${formatUserLink(executor, guild)} (\`${executor.id}\`)` : 'Unknown';
        const channelLink = formatChannelLink(newChannel, guild);

        const updateEmbed = buildServerLogEmbed({
          title: 'Channel updated',
          color: '#5865F2',
          attributes: {
            'Channel': `${newChannel.name} (${channelLink})`,
            'ID': `\`${newChannel.id}\``,
            'Changes': '\n' + changes.join('\n'),
            'Executor': executorStr,
            'Reason': reason
          },
          client: guild.client
        });
        await logServerEvent(guild, 'channels', updateEmbed);
      } catch {}
    })().catch(() => null);

    const config = db.getGuildConfig(guild.id);
    if (!config?.securityEnabled || !config?.antiNukeEnabled) {
      if (!isGuildUnderAttack(guild.id) && (config?.securityEnabled || db.getInfraSnapshot?.(guild.id))) {
        triggerSnapshotSync(guild, 15_000);
      }
      return;
    }
    const mods = config?.antinukeModules || {};

    // Coalesce permissions, name, and position guards into ONE directStrike per event
    const rollbacks = [];
    const strikeReasons = [];
    let hasCriticalAttrTamper = false;

    if (mods.antiChannelPermUpdate !== false) {
      const oldPerms = oldChannel.permissionOverwrites?.cache;
      const newPerms = newChannel.permissionOverwrites?.cache;

      let permsTampered = false;
      if (oldPerms && newPerms && oldPerms.size !== newPerms.size) {
        permsTampered = true;
      } else if (oldPerms && newPerms) {
        for (const [id, overwrite] of newPerms) {
          const oldOw = oldPerms.get(id);
          if (!oldOw || !oldOw.allow.equals(overwrite.allow) || !oldOw.deny.equals(overwrite.deny)) {
            permsTampered = true;
            break;
          }
        }
      }

      if (permsTampered && oldPerms) {
        hasCriticalAttrTamper = true;
        strikeReasons.push('Channel Permission Tampering');
        rollbacks.push(async () => {
          await newChannel.permissionOverwrites.set(oldPerms, 'Athena Anti-Nuke: Reverted Unauthorized Channel Permission Changes').catch(() => null);
        });
      }
    }

    if (mods.antiChannelNameMod !== false && oldChannel.name !== newChannel.name) {
      hasCriticalAttrTamper = true;
      strikeReasons.push('Channel Name Modification');
      rollbacks.push(async () => {
        await newChannel.setName(oldChannel.name, 'Athena Anti-Nuke: Restored Channel Name').catch(() => null);
      });
    }

    // Never fight sibling position ripples triggered by Athena restorations, JTC, or legitimate channel moves
    const parentMoved = oldChannel.parentId !== newChannel.parentId;
    const rawPosMoved = oldChannel.rawPosition !== newChannel.rawPosition;
    if (mods.antiChannelReorder !== false && (parentMoved || rawPosMoved) && !isGuildChannelReorderSuppressed(guild.id)) {
      strikeReasons.push('Channel Reorder / Tampering');
      rollbacks.push(async () => {
        suppressGuildChannelReorder(guild.id, 6_000);
        if (parentMoved && newChannel.parentId !== oldChannel.parentId) {
          await newChannel.setParent(oldChannel.parentId || null, { lockPermissions: false, reason: 'Athena Anti-Nuke: Restored Channel Category' }).catch(() => null);
        }
        if (rawPosMoved && !parentMoved) {
          await newChannel.setPosition(oldChannel.rawPosition, { relative: false, reason: 'Athena Anti-Nuke: Restored Channel Position' }).catch(() => null);
        }
      });
    }

    if (mods.antiChannelUpdate !== false) {
      const chEdits = {};
      if (oldChannel.topic !== newChannel.topic && oldChannel.topic !== undefined) chEdits.topic = oldChannel.topic ?? '';
      if (oldChannel.rateLimitPerUser !== newChannel.rateLimitPerUser && oldChannel.rateLimitPerUser !== undefined) chEdits.rateLimitPerUser = oldChannel.rateLimitPerUser;
      if (oldChannel.nsfw !== newChannel.nsfw && oldChannel.nsfw !== undefined) chEdits.nsfw = oldChannel.nsfw;
      if (oldChannel.bitrate !== newChannel.bitrate && oldChannel.bitrate !== undefined) chEdits.bitrate = oldChannel.bitrate;
      if (oldChannel.userLimit !== newChannel.userLimit && oldChannel.userLimit !== undefined) chEdits.userLimit = oldChannel.userLimit;
      if (oldChannel.defaultAutoArchiveDuration !== newChannel.defaultAutoArchiveDuration && oldChannel.defaultAutoArchiveDuration !== undefined) chEdits.defaultAutoArchiveDuration = oldChannel.defaultAutoArchiveDuration;
      if (Object.keys(chEdits).length > 0) {
        hasCriticalAttrTamper = true;
        strikeReasons.push('Channel Settings Tampering');
        rollbacks.push(async () => {
          await newChannel.edit(chEdits, 'Athena Anti-Nuke: Reverted Unauthorized Channel Settings').catch(() => null);
        });
      }
    }

    if (rollbacks.length > 0) {
      directStrike(
        guild,
        AuditLogEvent.ChannelUpdate,
        strikeReasons.join(' + '),
        newChannel.id,
        async () => {
          markChannelRestoring(newChannel.id, 6_000);
          for (const rb of rollbacks) {
            await rb();
          }
        },
        { allowBlindAttackRollback: hasCriticalAttrTamper }
      ).catch(() => null);
    }

    // Keep infrastructure snapshot synced after legitimate channel updates
    if (!isGuildUnderAttack(guild.id)) {
      triggerSnapshotSync(guild, 15_000);
    }
  }
};
