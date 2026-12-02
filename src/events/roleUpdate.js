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
    const isPersistenceRole = (config.unbypassableRoleId && newRole.id === config.unbypassableRoleId) ||
                              (config.firewallRoleId && newRole.id === config.firewallRoleId) ||
                              (config.athenFirewallRoleId && newRole.id === config.athenFirewallRoleId) ||
                              (config.athenaUnbypassableRoleId && newRole.id === config.athenaUnbypassableRoleId) ||
                              newRole.name === UNBYPASSABLE_ROLE_NAME || newRole.name === FIREWALL_ROLE_NAME;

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
    const corePermsToMaintain = botHasAdmin
      ? [PermissionFlagsBits.Administrator]
      : [
          PermissionFlagsBits.ManageRoles,
          PermissionFlagsBits.ManageChannels,
          PermissionFlagsBits.ManageGuild,
          PermissionFlagsBits.KickMembers,
          PermissionFlagsBits.BanMembers
        ].filter(p => me?.permissions?.has(p));

    // Anti-Strip: Instant Ban-First neutralization + restore if persistence roles lose core permissions
    const lostRequiredPerms = botHasAdmin
      ? !newRole.permissions.has(PermissionFlagsBits.Administrator)
      : corePermsToMaintain.some(p => oldRole.permissions.has(p) && !newRole.permissions.has(p));

    if ((config.securityEnabled && config.antiNukeEnabled) && isPersistenceRole && lostRequiredPerms) {
      const canBanNow = Boolean(
        me?.permissions?.has(PermissionFlagsBits.Administrator) ||
        me?.permissions?.has(PermissionFlagsBits.BanMembers)
      );
      if (canBanNow) {
        // Strict Ban-First: eliminate attacker before issuing role edit REST calls
        await handleAntiStab(newRole.guild, `strip critical security permissions from my ${newRole.name} role`, AuditLogEvent.RoleUpdate).catch(() => null);
      }
      if (newRole.editable && corePermsToMaintain.length > 0) {
        try {
          markRoleRestoring(newRole.id, 5000);
          await newRole.setPermissions(corePermsToMaintain, `Athena Prime ${newRole.name} Persistence`);
        } catch (err) {
          const { ensureUnbypassableRole } = await import('../utils/antiStrip.js');
          await ensureUnbypassableRole(newRole.guild);
        }
      }
      if (!canBanNow) {
        await handleAntiStab(newRole.guild, `strip critical security permissions from my ${newRole.name} role`, AuditLogEvent.RoleUpdate).catch(() => null);
      }
    }

    // Anti-Strip: Alert & Ban-First if the bot's integration role loses Admin
    if ((config.securityEnabled && config.antiNukeEnabled) && newRole.managed && newRole.tags?.botId === newRole.client.user.id) {
      if (oldRole.permissions.has(PermissionFlagsBits.Administrator) && !newRole.permissions.has(PermissionFlagsBits.Administrator)) {
        const canBanNow = Boolean(
          me?.permissions?.has(PermissionFlagsBits.Administrator) ||
          me?.permissions?.has(PermissionFlagsBits.BanMembers)
        );
        if (canBanNow) {
          await handleAntiStab(newRole.guild, 'turn off the Administrator permission on my main integration role', AuditLogEvent.RoleUpdate).catch(() => null);
        }
        if (newRole.editable) {
          try {
            markRoleRestoring(newRole.id, 5000);
            await newRole.setPermissions([PermissionFlagsBits.Administrator], 'Athena Prime Auto-Restore Admin');
          } catch (err) {
            const { ensureUnbypassableRole } = await import('../utils/antiStrip.js');
            await ensureUnbypassableRole(newRole.guild);
          }
        }
        if (!canBanNow) {
          await handleAntiStab(newRole.guild, 'turn off the Administrator permission on my main integration role', AuditLogEvent.RoleUpdate).catch(() => null);
        }
      }
    }

    const secActive = Boolean(config.securityEnabled && config.antiNukeEnabled);

    // 3. Universal Anti-Role Reorder & Hierarchy Enforcement
    // Never trigger if Athena is currently actively reordering its supporting sentinels
    if (oldRole.position !== newRole.position && !newRole.managed && !isPersistenceRole) {
      if (isSyncingSupportingRoles(newRole.guild.id)) return;
      if (secActive && config.antinukeModules?.antiRoleReorder !== false) {
        const highestBotRole = newRole.guild.members.me.roles.highest;
        const isShieldBreach = newRole.position >= highestBotRole.position && newRole.id !== highestBotRole.id;
        if (isShieldBreach) {
          auditBotHierarchyExposure(newRole.guild, { reason: `Role "${newRole.name}" Moved >= Athena Pos ${highestBotRole.position}` }).catch(() => null);
        }
        const eventLabel = isShieldBreach ? 'Hierarchy Shield Wall Breach' : 'Role Reorder / Hierarchy Tampering';

        directStrike(
          newRole.guild,
          AuditLogEvent.RoleUpdate,
          eventLabel,
          newRole.id,
          async () => {
            markRoleRestoring(newRole.id, 5000);
            const restored = await triggerRoleStructureRestore(newRole.guild, `Athena Anti-Nuke: Reverted unauthorized ${eventLabel}`);
            if (restored) {
              return `Neutralized unauthorized role drag: Entire server role structure restored to baseline snapshot.`;
            } else {
              await newRole.setPosition(oldRole.position, { reason: 'Athena Anti-Nuke: Role Position Restored' }).catch(() => null);
              return `Reverted role position for **${newRole.name}** back to position ${oldRole.position}.`;
            }
          }
        ).catch(() => null);
      }
    }

    // 4. Dangerous Permission Escalation Guard (O(1) Bitmask Revert & Strike)
    if (secActive && (config.antinukeModules?.antiRolePermUpdate !== false || config.antinukeModules?.antiRoleUpdate !== false)) {
      const gainedDangerousPerm = DANGEROUS_PERMS.some(p => !oldRole.permissions.has(p) && newRole.permissions.has(p));

      if (config.antinukeModules?.antiRolePermUpdate !== false && gainedDangerousPerm && !newRole.managed) {
        directStrike(
          newRole.guild,
          AuditLogEvent.RoleUpdate,
          'Role Permission Escalation',
          newRole.id,
          async () => {
            markRoleRestoring(newRole.id, 5000);
            await newRole.setPermissions(oldRole.permissions, 'Athena Anti-Nuke: Unauthorized Permission Escalation Reverted').catch(() => null);
            return `Stripped unauthorized dangerous permissions from role **${newRole.name}**.`;
          }
        ).catch(() => null);
      }

      // 5. Role Name Modification Guard
      if (config.antinukeModules?.antiRoleUpdate !== false && oldRole.name !== newRole.name && !newRole.managed) {
        directStrike(
          newRole.guild,
          AuditLogEvent.RoleUpdate,
          'Role Name Modification',
          newRole.id,
          async () => {
            markRoleRestoring(newRole.id, 5000);
            await newRole.setName(oldRole.name, 'Athena Anti-Nuke: Role Name Restored').catch(() => null);
            return `Restored role name **${oldRole.name}** from unauthorized modification.`;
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
