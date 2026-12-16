import { AuditLogEvent, PermissionFlagsBits } from 'discord.js';
import { postGlobalActionLog } from '../utils/globalLog.js';
import { directStrike, getRecentAuditEntry, sharedFetchAuditLogs, isGuildUnderAttack, isRecentSelfBan, isCondemned, trackSelfUnban, clearSelfUnban } from '../utils/antinuke.js';
import { logServerEvent, isServerLogModuleEnabled } from '../utils/serverLogger.js';
import embed from '../embed.js';
import { getSafeUserAvatar, getSafeGuildIcon, formatUserLink } from '../utils/helpers.js';

export default {
  name: 'guildBanAdd',
  async execute(ban) {
    if (!ban.guild) return;

    // Athena never processes bans targeting itself
    if (ban.user.id === ban.guild.client.user.id) return;

    // ⚡ DIRECT STRIKE — skip rollback when Athena initiated the ban or user is already condemned
    if (!isRecentSelfBan(ban.guild.id, ban.user.id) && !isCondemned(ban.guild.id, ban.user.id)) {
      directStrike(
        ban.guild,
        AuditLogEvent.MemberBanAdd,
        'Member Ban (Mass Ban Attack)',
        ban.user.id,
        async () => {
          if (isRecentSelfBan(ban.guild.id, ban.user.id) || isCondemned(ban.guild.id, ban.user.id)) return;
          trackSelfUnban(ban.guild.id, ban.user.id);
          // Rollback: unban the victim
          const reverted = await ban.guild.members.unban(ban.user.id, 'Athena Anti-Nuke: Unauthorized Ban Reverted')
            .then(() => true)
            .catch(() => false);
          if (!reverted) clearSelfUnban(ban.guild.id, ban.user.id);
        }
      ).catch(() => null);
    }

    // Non-blocking server logging & global action broadcast (bans stay logged even after raid flag; skip waiting if bans log disabled)
    (async () => {
      try {
        const banLogActive = isServerLogModuleEnabled(ban.guild.id, 'bans');
        let ring = getRecentAuditEntry(ban.guild.id, AuditLogEvent.MemberBanAdd, ban.user.id);
        if (!ring?.executor && banLogActive) {
          await new Promise(r => setTimeout(r, 900));
          ring = getRecentAuditEntry(ban.guild.id, AuditLogEvent.MemberBanAdd, ban.user.id);
        }
        if (!ring?.executor && banLogActive && !isGuildUnderAttack(ban.guild.id) && ban.guild.members?.me?.permissions?.has?.(PermissionFlagsBits.ViewAuditLog)) {
          const auditData = await sharedFetchAuditLogs(ban.guild.id, ban.guild.client?.token, AuditLogEvent.MemberBanAdd, 3).catch(() => null);
          const entry = auditData?.audit_log_entries?.find(e => e.target_id === ban.user.id && (Date.now() - (Number(BigInt(e.id) >> 22n) + 1420070400000) < 12_000));
          if (entry?.user_id) {
            const u = auditData?.users?.find(usr => usr.id === entry.user_id);
            ring = {
              executor: u ? { id: u.id, tag: u.username } : { id: entry.user_id, tag: `User (${entry.user_id})` },
              reason: entry.reason || null
            };
          }
        }

        const executor = ring?.executor
          ? `${formatUserLink(ring.executor, ban.guild)} (\`${ring.executor.id}\`)`
          : 'Unknown (Native/Other Bot)';
        const reason = ring?.reason || ban.reason || 'No reason provided';
        const executorId = ring?.executor?.id || null;
        const executorTag = ring?.executor?.tag || null;
        const victimLink = formatUserLink(ban.user, ban.guild);

        if (banLogActive) {
          const logEmbed = embed.build({
            description: `__**Member Banned |**__ <a:uptime:1552608831060844575>\n> **User:** ${victimLink} (\`${ban.user.id}\`)\n> **Executor:** ${executor}\n> **Reason:** ${reason}`,
            color: '#2b2d31',
            thumbnail: getSafeUserAvatar(ban.user, 256)
          });
          await logServerEvent(ban.guild, 'bans', logEmbed);
        }

        // Global Action Log — cross-server broadcast (only when quiet)
        if (!isGuildUnderAttack(ban.guild.id)) {
          postGlobalActionLog(ban.guild.client, {
            action: 'BAN',
            guildId: ban.guild.id,
            guildName: ban.guild.name,
            guildIconUrl: getSafeGuildIcon(ban.guild, 256),
            targetId: ban.user.id,
            targetTag: ban.user.tag,
            executorId: executorId || ban.guild.client.user.id,
            executorTag: executorTag || 'Anti-Nuke / Bot',
            reason
          }).catch(() => null);
        }
      } catch {}
    })().catch(() => null);
  }
};
