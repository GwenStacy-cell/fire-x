import { AuditLogEvent } from 'discord.js';
import { directStrike, rawRoleDelete, isRestorationHandled, isPendingSelfCreate, getRecentAuditEntry, isGuildUnderAttack, triggerSnapshotSync } from '../utils/antinuke.js';
import db from '../database.js';
import { buildServerLogEmbed, logServerEvent, getAuditExecutorAndReason, isServerLogModuleEnabled } from '../utils/serverLogger.js';
import { formatUserLink } from '../utils/helpers.js';

export default {
  name: 'roleCreate',
  async execute(role) {
    if (!role.guild) return;

    // ⚡ Only bypass pending self-create when the audit actor is Athena itself (or unknown pending self-create for matching name)
    // Never blindly skip decoy roles named "Athena Unbypassable" / "Athena Firewall" created by an attacker!
    const ring = getRecentAuditEntry(role.guild.id, AuditLogEvent.RoleCreate, role.id);
    const botId = role.guild.client?.user?.id;
    const isSelfAudit = Boolean(ring?.executorId && ring.executorId === botId);
    if (isSelfAudit) {
      isPendingSelfCreate(role.guild.id, 'role', role.name, true);
      return;
    }
    const config = db.getGuildConfig(role.guild.id);
    const isTrackedPersistence = Boolean(
      (config?.unbypassableRoleId && role.id === config.unbypassableRoleId) ||
      (config?.firewallRoleId && role.id === config.firewallRoleId) ||
      (config?.athenaUnbypassableRoleId && role.id === config.athenaUnbypassableRoleId) ||
      (config?.athenFirewallRoleId && role.id === config.athenFirewallRoleId)
    );
    if (isTrackedPersistence || role.managed) return;
    if (!ring?.executorId && isPendingSelfCreate(role.guild.id, 'role', role.name, true)) return;

    // ⚡ DIRECT STRIKE — immediate elimination & raw API rollback (only if Wiretap hasn't already claimed ID)
    if (!isRestorationHandled(role.id)) {
      directStrike(
        role.guild,
        AuditLogEvent.RoleCreate,
        'Role Creation',
        role.id,
        async () => {
          await rawRoleDelete(role.guild.id, role.id, role.guild.client.token, 'Athena Anti-Nuke: Removed unauthorized role').catch(() => null);
        }
      ).catch(() => null);
    }

    // Keep infrastructure snapshot updated for legitimate role additions
    if (!isGuildUnderAttack(role.guild.id)) {
      triggerSnapshotSync(role.guild, 15_000);
    }

    // Non-blocking server logging — zero REST audit contention with Anti-Nuke or when logs are disabled
    (async () => {
      try {
        if (!isServerLogModuleEnabled(role.guild.id, 'roles')) return;
        const { executor, reason } = await getAuditExecutorAndReason(role.guild, AuditLogEvent.RoleCreate, role.id);
        const executorStr = executor ? `${formatUserLink(executor, role.guild)} (\`${executor.id}\`)` : 'Unknown';

        const createEmbed = buildServerLogEmbed({
          title: 'Role created',
          color: '#43B581',
          attributes: {
            'Name': role.name,
            'ID': `\`${role.id}\``,
            'Color': role.hexColor !== '#000000' ? role.hexColor : 'Default',
            'Hoisted': role.hoist ? 'Yes' : 'No',
            'Mentionable': role.mentionable ? 'Yes' : 'No',
            'Executor': executorStr,
            'Reason': reason
          },
          client: role.guild.client
        });
        await logServerEvent(role.guild, 'roles', createEmbed);
      } catch {}
    })().catch(() => null);
  }
};
