import { AuditLogEvent, PermissionFlagsBits } from 'discord.js';
import { getRecentAuditEntry, sharedFetchAuditLogs, isGuildUnderAttack } from '../utils/antinuke.js';
import db from '../database.js';
import statsDB from '../statsDB.js';
import { sendLeaveMessage } from '../commands/welcome.js';
import { logServerEvent, isServerLogModuleEnabled, resolveServerLogChannelId } from '../utils/serverLogger.js';
import embed from '../embed.js';
import { getSafeUserAvatar, getSafeGuildIcon, formatUserLink } from '../utils/helpers.js';

export default {
  name: 'guildMemberRemove',
  async execute(member) {
    const guild = member.guild;
    if (!guild) return;

    statsDB.logLeave(guild.id, member.id);
    db.deletePendingEntryApp(guild.id, member.id);

    // Send leave message and DM concurrently (non-blocking for server logs)
    sendLeaveMessage(member).catch(err => {
      console.error(`[LeaveMessage] Failed in guild ${guild.id}:`, err?.message || err);
    });
    if (!member.user?.bot) {
      try {
        const config = db.getGuildConfig(guild.id);
        const guildIcon = getSafeGuildIcon(guild);
        const leaveDm = embed.build({
          title: `Goodbye from ${guild.name}!`,
          description: `We're sorry to see you go from **${guild.name}**. We will miss you! <a:uptime:1552608831060844575>`,
          color: config.accentColor || '#2b2d31',
          ...(guildIcon ? { thumbnail: guildIcon } : {})
        });
        member.send({ embeds: [leaveDm] }).catch(() => null);
      } catch {}
    }

    // Non-blocking server logging — runs whenever either kicks or leaves logging is active
    (async () => {
      try {
        const kickLogOn = isServerLogModuleEnabled(guild.id, 'kicks');
        const leaveLogOn = isServerLogModuleEnabled(guild.id, 'leaves');
        if (!kickLogOn && !leaveLogOn) return;

        let kickRing = getRecentAuditEntry(guild.id, AuditLogEvent.MemberKick, member.id);
        let banRing = getRecentAuditEntry(guild.id, AuditLogEvent.MemberBanAdd, member.id);
        if ((!kickRing || kickRing.targetId !== member.id) && (!banRing || banRing.targetId !== member.id)) {
          await new Promise(r => setTimeout(r, 900));
          kickRing = getRecentAuditEntry(guild.id, AuditLogEvent.MemberKick, member.id);
          banRing = getRecentAuditEntry(guild.id, AuditLogEvent.MemberBanAdd, member.id);
        }

        // Bounded REST fallback if Gateway audit packet arrived late and guild is not under attack
        if ((!kickRing || kickRing.targetId !== member.id) && (!banRing || banRing.targetId !== member.id) && kickLogOn && !isGuildUnderAttack(guild.id) && guild.members?.me?.permissions?.has?.(PermissionFlagsBits.ViewAuditLog)) {
          const auditData = await sharedFetchAuditLogs(guild.id, guild.client?.token, AuditLogEvent.MemberKick, 3).catch(() => null);
          const entry = auditData?.audit_log_entries?.find(e => e.target_id === member.id && (Date.now() - (Number(BigInt(e.id) >> 22n) + 1420070400000) < 12_000));
          if (entry?.user_id) {
            const u = auditData?.users?.find(usr => usr.id === entry.user_id);
            kickRing = {
              targetId: entry.target_id,
              executor: u || { id: entry.user_id, username: `User (${entry.user_id})` },
              reason: entry.reason || null
            };
          }
        }

        const isKick = Boolean(kickRing && kickRing.targetId === member.id);
        const isBan = !isKick && Boolean(banRing && banRing.targetId === member.id);
        if (isKick && !kickLogOn) return;
        if (!isKick && !leaveLogOn) return;

        // Avoid posting a duplicate "Member Left" in the exact same channel that already received "Member Banned"
        if (isBan) {
          const latestCfg = db.getGuildConfig(guild.id);
          const banTargetCh = resolveServerLogChannelId(latestCfg, 'bans');
          const leaveTargetCh = resolveServerLogChannelId(latestCfg, 'leaves');
          if (banTargetCh && leaveTargetCh && banTargetCh === leaveTargetCh) {
            return;
          }
        }

        const ring = isKick ? kickRing : (isBan ? banRing : null);
        const executor = ring?.executor ? `${formatUserLink(ring.executor, guild)} (\`${ring.executor.id}\`)` : 'Unknown (Native/Other Bot)';
        const reason = ring?.reason || 'No reason provided';

        const memberUser = member.user || await member.client.users.fetch(member.id).catch(() => null);
        const userLink = formatUserLink(memberUser || member, guild);
        const avatarUrl = getSafeUserAvatar(memberUser || member, 256);

        if (isKick) {
          const kickEmbed = embed.build({
            description: `__**Member Kicked |**__ <a:uptime:1552608831060844575>\n> **User:** ${userLink} (\`${member.id}\`)\n> **Executor:** ${executor}\n> **Reason:** ${reason}`,
            color: '#2b2d31',
            thumbnail: avatarUrl
          });
          await logServerEvent(guild, 'kicks', kickEmbed);
        } else {
          const banNote = isBan ? `\n> **Departure:** Banned by ${executor}\n> **Reason:** ${reason}` : '';
          const leaveEmbed = embed.build({
            description: `__**Member Left |**__ <a:uptime:1552608831060844575>\n> **User:** ${userLink} (\`${member.id}\`)${banNote}`,
            color: '#2b2d31',
            thumbnail: avatarUrl
          });
          await logServerEvent(guild, 'leaves', leaveEmbed);
        }
      } catch (err) {
        console.warn(`[GuildMemberRemove] Leave log error in guild ${guild.id}:`, err?.message || err);
      }
    })().catch(() => null);

    // Auto-update server stats counters (Online & Total Members)
    import('../commands/serverstats.js').then(m => {
      m.scheduleServerStatsUpdate(guild, 'guildMemberRemove');
    }).catch(() => null);
  }
};
