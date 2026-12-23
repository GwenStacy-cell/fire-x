import { AuditLogEvent, PermissionFlagsBits } from 'discord.js';
import { directStrike, rawBan, isRecentSelfUnban, getRecentAuditEntry, sharedFetchAuditLogs, isGuildUnderAttack } from '../utils/antinuke.js';
import { logServerEvent, isServerLogModuleEnabled } from '../utils/serverLogger.js';
import embed from '../embed.js';
import { getSafeUserAvatar, formatUserLink } from '../utils/helpers.js';

export default {
  name: 'guildBanRemove',
  async execute(ban) {
    if (!ban?.guild || !ban?.user?.id) return;
    if (ban.user.id === ban.guild.client.user.id) return;
    if (!isRecentSelfUnban(ban.guild.id, ban.user.id)) {
      directStrike(
        ban.guild,
        AuditLogEvent.MemberBanRemove,
        'Unauthorized Ban Removal',
        ban.user.id,
        async () => {
          if (isRecentSelfUnban(ban.guild.id, ban.user.id)) return;
          await rawBan(ban.guild.id, ban.user.id, ban.guild.client.token, '[ATHENA ANTI-NUKE] Re-applying unauthorized removed ban').catch(() => null);
        },
        { allowBlindAttackRollback: false }
      ).catch(() => null);
    }

    (async () => {
      try {
        if (!isServerLogModuleEnabled(ban.guild.id, 'bans')) return;
        let ring = getRecentAuditEntry(ban.guild.id, AuditLogEvent.MemberBanRemove, ban.user.id);
        if (!ring?.executor) {
          await new Promise(r => setTimeout(r, 700));
          ring = getRecentAuditEntry(ban.guild.id, AuditLogEvent.MemberBanRemove, ban.user.id);
        }
        if (!ring?.executor && !isGuildUnderAttack(ban.guild.id) && ban.guild.members?.me?.permissions?.has?.(PermissionFlagsBits.ViewAuditLog)) {
          const auditData = await sharedFetchAuditLogs(ban.guild.id, ban.guild.client?.token, AuditLogEvent.MemberBanRemove, 3).catch(() => null);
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
        const reason = ring?.reason || 'No reason provided';
        const unbanEmbed = embed.build({
          description: `__**Member Unbanned |**__ <a:uptime:1552608831060844575>\n> **User:** ${formatUserLink(ban.user, ban.guild)} (\`${ban.user.id}\`)\n> **Executor:** ${executor}\n> **Reason:** ${reason}`,
          color: '#2b2d31',
          thumbnail: getSafeUserAvatar(ban.user, 256)
        });
        await logServerEvent(ban.guild, 'bans', unbanEmbed);
      } catch {}
    })().catch(() => null);
  }
};
