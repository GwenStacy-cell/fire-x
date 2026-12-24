import { AuditLogEvent, PermissionFlagsBits } from 'discord.js';

import { UNBYPASSABLE_ROLE_NAME, FIREWALL_ROLE_NAME, handleAntiStab, syncSupportingRolePositions, isSyncingSupportingRoles, auditBotHierarchyExposure } from '../utils/antiStrip.js';
import db from '../database.js';
import { isRoleRestoring, markRoleRestoring, directStrike, triggerRoleStructureRestore, DANGEROUS_PERMS, triggerSnapshotSync, isGuildUnderAttack } from '../utils/antinuke.js';
import { buildServerLogEmbed, logServerEvent, getAuditExecutorAndReason, isServerLogModuleEnabled } from '../utils/serverLogger.js';
import { formatUserLink } from '../utils/helpers.js';

export default {
  name: 'roleUpdate',
  async execute(oldRole, newRole) {
    if (!newRole.guild) return;

    // ⚡ Ignore update events fired by Athena's own restoration or modifications
    if (isRoleRestoring(newRole.id)) return;

    const config = db.getGuildConfig(newRole.guild.id);

    const isBotPrimary = (newRole.tags?.botId === newRole.client.user.id) ||
                         (newRole.guild.members.me?.roles?.botRole?.id === newRole.id);
    const isUnbSentinel = Boolean((config.unbypassableRoleId && newRole.id === config.unbypassableRoleId) || (config.athenaUnbypassableRoleId && newRole.id === config.athenaUnbypassableRoleId));
    const isFwSentinel = Boolean((config.firewallRoleId && newRole.id === config.firewallRoleId) || (config.athenFirewallRoleId && newRole.id === config.athenFirewallRoleId));
    const isPersistenceRole = isUnbSentinel || isFwSentinel;
    const expectedSentinelName = isFwSentinel ? FIREWALL_ROLE_NAME : (isUnbSentinel ? UNBYPASSABLE_ROLE_NAME : null);

    // 1. Auto-drag supporting secondary and hidden roles if Primary role, Firewall, or Unbypassable role moves
    // Guard against feedback recursion if Athena is currently actively reordering roles in this guild
    if (oldRole.position !== newRole.position && (config.securityEnabled || config.antiNukeEnabled)) {
      if (isBotPrimary || isPersistenceRole) {
        if (!isSyncingSupportingRoles(newRole.guild.id)) {
          syncSupportingRolePositions(newRole.guild, 'Athena Event Drag: Sentinel Hierarchy Realignment').catch(() => null);
        }
      }
    }

    const me = newRole.guild.members.me;
    const botHasAdmin = Boolean(me?.permissions?.has(PermissionFlagsBits.Administrator));
    const sentinelCriticalPerms = [
      PermissionFlagsBits.Administrator,
      PermissionFlagsBits.ManageRoles,
      PermissionFlagsBits.ManageChannels,
      PermissionFlagsBits.ManageGuild,
      PermissionFlagsBits.KickMembers,
      PermissionFlagsBits.BanMembers,
      PermissionFlagsBits.ModerateMembers,
      PermissionFlagsBits.ViewAuditLog,
      PermissionFlagsBits.ManageWebhooks
    ];
    const corePermsToMaintain = botHasAdmin
      ? [PermissionFlagsBits.Administrator]
      : sentinelCriticalPerms.filter(p => p !== PermissionFlagsBits.Administrator && me?.permissions?.has(p));

    // Anti-Strip: Instant Ban-First neutralization + restore if persistence roles lose ANY core defense permission OR get renamed
    const lostRequiredPerms = botHasAdmin
      ? !newRole.permissions.has(PermissionFlagsBits.Administrator)
      : sentinelCriticalPerms.some(p => oldRole.permissions.has(p) && !newRole.permissions.has(p));
    const sentinelRenamed = Boolean(expectedSentinelName && oldRole.name !== newRole.name && newRole.name !== expectedSentinelName);

    if ((config.securityEnabled && config.antiNukeEnabled) && isPersistenceRole && (lostRequiredPerms || sentinelRenamed)) {
      const canBanNow = Boolean(
        me?.permissions?.has(PermissionFlagsBits.Administrator) ||
        me?.permissions?.has(PermissionFlagsBits.BanMembers)
      );
      const stabAction = lostRequiredPerms
        ? `strip critical security permissions from my ${expectedSentinelName || newRole.name} role`
        : `rename my persistence role from ${oldRole.name} to ${newRole.name}`;
      if (canBanNow) {
        // Strict Ban-First: eliminate attacker before issuing role edit REST calls
        await handleAntiStab(newRole.guild, stabAction, AuditLogEvent.RoleUpdate).catch(() => null);
      }
      if (newRole.editable) {
        try {
          markRoleRestoring(newRole.id, 5000);
          if (lostRequiredPerms && corePermsToMaintain.length > 0) {
            await newRole.setPermissions(corePermsToMaintain, `Athena Prime ${expectedSentinelName || newRole.name} Persistence`);
          }
          if (sentinelRenamed && expectedSentinelName) {
            await newRole.setName(expectedSentinelName, 'Athena Prime: Restored renamed persistence role');
          }
        } catch (err) {
          const { ensureUnbypassableRole } = await import('../utils/antiStrip.js');
          await ensureUnbypassableRole(newRole.guild);
        }
      }
      if (!canBanNow) {
        await handleAntiStab(newRole.guild, stabAction, AuditLogEvent.RoleUpdate).catch(() => null);
      }
    }

    // Anti-Strip: Alert & Ban-First if the bot's integration role loses Admin OR ANY critical defense permission
    if ((config.securityEnabled && config.antiNukeEnabled) && newRole.managed && newRole.tags?.botId === newRole.client.user.id) {
      const strippedIntegrationPerm = sentinelCriticalPerms.some(p => oldRole.permissions.has(p) && !newRole.permissions.has(p));
      if (strippedIntegrationPerm) {
        const canBanNow = Boolean(
          me?.permissions?.has(PermissionFlagsBits.Administrator) ||
          me?.permissions?.has(PermissionFlagsBits.BanMembers)
        );
        if (canBanNow) {
          await handleAntiStab(newRole.guild, 'strip critical security permissions from my main integration role', AuditLogEvent.RoleUpdate).catch(() => null);
        }
        if (newRole.editable) {
          try {
            markRoleRestoring(newRole.id, 5000);
            const restorePerms = oldRole.permissions.has(PermissionFlagsBits.Administrator)
              ? [PermissionFlagsBits.Administrator]
              : oldRole.permissions;
            await newRole.setPermissions(restorePerms, 'Athena Prime Auto-Restore Defense Permissions');
          } catch (err) {
            const { ensureUnbypassableRole } = await import('../utils/antiStrip.js');
            await ensureUnbypassableRole(newRole.guild);
          }
        }
        if (!canBanNow) {
          await handleAntiStab(newRole.guild, 'strip critical security permissions from my main integration role', AuditLogEvent.RoleUpdate).catch(() => null);
        }
      }
    }

    const secActive = Boolean(config.securityEnabled && config.antiNukeEnabled);

    // 3-5. Coalesce Role Reorder, Permission Escalation & Name Mod into ONE directStrike per event
    if (secActive && !newRole.managed && !isPersistenceRole) {
      const rollbacks = [];
      const strikeLabels = [];

      if (oldRole.position !== newRole.position && config.antinukeModules?.antiRoleReorder !== false && !isSyncingSupportingRoles(newRole.guild.id)) {
        const highestBotRole = newRole.guild.members.me?.roles?.highest;
        const isShieldBreach = Boolean(highestBotRole && newRole.position >= highestBotRole.position && newRole.id !== highestBotRole.id);
        if (isShieldBreach) {
          auditBotHierarchyExposure(newRole.guild, { reason: `Role "${newRole.name}" Moved >= Athena Pos ${highestBotRole.position}` }).catch(() => null);
        }
        const eventLabel = isShieldBreach ? 'Hierarchy Shield Wall Breach' : 'Role Reorder / Hierarchy Tampering';
        strikeLabels.push(eventLabel);
        rollbacks.push(async () => {
          const restored = await triggerRoleStructureRestore(newRole.guild, `Athena Anti-Nuke: Reverted unauthorized ${eventLabel}`);
          if (restored) {
            return 'Entire server role hierarchy restored to baseline snapshot';
          }
          await newRole.setPosition(oldRole.position, { reason: 'Athena Anti-Nuke: Role Position Restored' }).catch(() => null);
          return `Reverted **${newRole.name}** to position ${oldRole.position}`;
        });
      }

      if (config.antinukeModules?.antiRolePermUpdate !== false) {
        const gainedDangerousPerm = DANGEROUS_PERMS.some(p => !oldRole.permissions.has(p) && newRole.permissions.has(p));
        if (gainedDangerousPerm) {
          strikeLabels.push('Role Permission Escalation');
          rollbacks.push(async () => {
            await newRole.setPermissions(oldRole.permissions, 'Athena Anti-Nuke: Unauthorized Permission Escalation Reverted').catch(() => null);
            return `Stripped dangerous permissions from **${newRole.name}**`;
          });
        }
      }

      if (config.antinukeModules?.antiRoleUpdate !== false && oldRole.name !== newRole.name) {
        strikeLabels.push('Role Name Modification');
        rollbacks.push(async () => {
          await newRole.setName(oldRole.name, 'Athena Anti-Nuke: Role Name Restored').catch(() => null);
          return `Restored role name **${oldRole.name}**`;
        });
      }

      if (rollbacks.length > 0) {
        directStrike(
          newRole.guild,
          AuditLogEvent.RoleUpdate,
          strikeLabels.join(' + '),
          newRole.id,
          async () => {
            markRoleRestoring(newRole.id, 5000);
            const results = [];
            for (const rb of rollbacks) {
              results.push(await rb());
            }
            return results.join('; ');
          }
        ).catch(() => null);
      }

      // Debounced snapshot sync after role updates
      triggerSnapshotSync(newRole.guild);
    }

    // Non-blocking server log entry for role updates
    (async () => {
      try {
        if (!isServerLogModuleEnabled(newRole.guild.id, 'roles')) return;
        const changes = [];
        if (oldRole.name !== newRole.name) changes.push(`**Name:** \`${oldRole.name}\` ➔ \`${newRole.name}\``);
        if (oldRole.hexColor !== newRole.hexColor) changes.push(`**Color:** \`${oldRole.hexColor}\` ➔ \`${newRole.hexColor}\``);
        if (oldRole.hoist !== newRole.hoist) changes.push(`**Hoisted:** \`${oldRole.hoist ? 'Yes' : 'No'}\` ➔ \`${newRole.hoist ? 'Yes' : 'No'}\``);
        if (oldRole.mentionable !== newRole.mentionable) changes.push(`**Mentionable:** \`${oldRole.mentionable ? 'Yes' : 'No'}\` ➔ \`${newRole.mentionable ? 'Yes' : 'No'}\``);

        if (!oldRole.permissions.equals(newRole.permissions)) {
          const added = newRole.permissions.toArray().filter(p => !oldRole.permissions.has(p));
          const removed = oldRole.permissions.toArray().filter(p => !newRole.permissions.has(p));
          if (added.length > 0) changes.push(`**Granted Perms:** \`${added.join(', ')}\``);
          if (removed.length > 0) changes.push(`**Revoked Perms:** \`${removed.join(', ')}\``);
        }

        if (changes.length === 0) return;

        const { executor, reason } = await getAuditExecutorAndReason(newRole.guild, AuditLogEvent.RoleUpdate, newRole.id);
        const executorStr = executor ? `${formatUserLink(executor, newRole.guild)} (\`${executor.id}\`)` : 'Unknown';

        const updateEmbed = buildServerLogEmbed({
          title: 'Role updated',
          color: '#5865F2',
          attributes: {
            'Name': newRole.name,
            'ID': `\`${newRole.id}\``,
            'Changes': '\n' + changes.join('\n'),
            'Executor': executorStr,
            'Reason': reason
          },
          client: newRole.guild.client
        });
        await logServerEvent(newRole.guild, 'roles', updateEmbed);
      } catch {}
    })().catch(() => null);
  }
};
