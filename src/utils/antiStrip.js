import { PermissionFlagsBits } from 'discord.js';
import db from '../database.js';
import cv2 from '../cv2.js';
import { formatUserLink, isBotOwnerSync, logToSecurityChannel } from './helpers.js';
import { getRandomHeadingGlyph, BULLET_EMOJI } from './emojis.js';

export const UNBYPASSABLE_ROLE_NAME = 'Athena Unbypassable';
export const FIREWALL_ROLE_NAME = 'Athena Firewall';

const ensureLocks = new Map(); // guild.id => Promise<{ unbypassableRole, firewallRole }>

export async function removePersistenceRoles(guild) {
  if (!guild) return;
  try {
    await guild.roles.fetch().catch(() => null);
    const cfg = db.getGuildConfig(guild.id);
    const roleIdsToDelete = [
      cfg.firewallRoleId, 
      cfg.unbypassableRoleId, 
      cfg.athenFirewallRoleId, 
      cfg.athenaUnbypassableRoleId
    ].filter(Boolean);

    // 1. Immediately wipe persistence role IDs from database so DB is never stale
    db.updateGuildConfig(guild.id, {
      firewallRoleId: null,
      unbypassableRoleId: null,
      athenFirewallRoleId: null,
      athenaUnbypassableRoleId: null
    });

    const me = guild.members.me || (guild.members?.fetchMe ? await guild.members.fetchMe().catch(() => null) : null) || (guild.client?.user?.id && guild.members?.fetch ? await guild.members.fetch(guild.client.user.id).catch(() => null) : null);

    // 2. Remove roles from bot first if bot is wearing them
    if (me) {
      for (const rid of roleIdsToDelete) {
        if (me.roles.cache.has(rid)) {
          await me.roles.remove(rid, 'Athena Security Deactivation').catch(() => null);
        }
      }
    }

    // 3. Delete roles in Discord by tracked IDs
    for (const rid of roleIdsToDelete) {
      const r = guild.roles.cache.get(rid) || await guild.roles.fetch(rid).catch(() => null);
      if (r && !r.managed && r.id !== guild.id) {
        await r.delete('Athena Security Inactive (Idle Mode)').catch(() => null);
      }
    }

    // 4. Delete any remaining roles matching the names
    const remaining = guild.roles.cache.filter(role => 
      (role.name === UNBYPASSABLE_ROLE_NAME || role.name === FIREWALL_ROLE_NAME) && !role.managed && role.id !== guild.id
    );
    for (const role of remaining.values()) {
      if (me && me.roles.cache.has(role.id)) {
        await me.roles.remove(role.id, 'Athena Security Deactivation').catch(() => null);
      }
      await role.delete('Athena Security Inactive (Idle Mode)').catch(() => null);
    }

    if (me) await me.fetch(true).catch(() => null);

    // 5. Re-confirm erased in database
    db.updateGuildConfig(guild.id, {
      firewallRoleId: null,
      unbypassableRoleId: null,
      athenFirewallRoleId: null,
      athenaUnbypassableRoleId: null
    });
  } catch (err) {
    console.error(`[AntiStrip] Error removing persistence roles in ${guild.name}:`, err.message);
  }
}

export async function ensureUnbypassableRole(guild, options = {}) {
  if (!guild) return null;

  // Resolve bot member reliably with a fresh fetch across all discord.js caching states
  let me = guild.members.me;
  try {
    if (guild.members?.fetchMe) {
      me = await guild.members.fetchMe().catch(() => null);
    } else if (guild.client?.user?.id && guild.members?.fetch) {
      me = await guild.members.fetch(guild.client.user.id).catch(() => null);
    }
  } catch (err) {
    me = guild.members.me;
  }
  if (!me) {
    console.error(`[AntiStrip] Could not resolve bot member in guild ${guild.name || guild.id}`);
    return null;
  }

  // Athena requires Manage Roles to create, position, and bind persistence sentinels
  const hasManageRoles = me.permissions?.has
    ? (me.permissions.has(PermissionFlagsBits.ManageRoles) || me.permissions.has(PermissionFlagsBits.Administrator))
    : true;
  if (!hasManageRoles) {
    console.warn(`[AntiStrip] Bot lacks ManageRoles permission in guild ${guild.name || guild.id}`);
    return null;
  }

  // De-duplicate concurrent calls: if a creation task is already in-flight for this guild, wait for it
  if (ensureLocks.has(guild.id)) {
    return await ensureLocks.get(guild.id);
  }

  const executionPromise = (async () => {
    try {
      const config = db.getGuildConfig(guild.id);
      if (!options?.force && (!config?.securityEnabled || !config?.antiNukeEnabled)) {
        await removePersistenceRoles(guild).catch(() => null);
        return null;
      }

      await guild.roles.fetch().catch(() => null);

      // Determine target permissions safe for this bot member
      const hasAdmin = me.permissions.has(PermissionFlagsBits.Administrator);
      const targetPermissions = hasAdmin
        ? [PermissionFlagsBits.Administrator]
        : [
            PermissionFlagsBits.ManageRoles,
            PermissionFlagsBits.ManageChannels,
            PermissionFlagsBits.ManageGuild,
            PermissionFlagsBits.KickMembers,
            PermissionFlagsBits.BanMembers,
            PermissionFlagsBits.ViewAuditLog,
            PermissionFlagsBits.ModerateMembers
          ].filter(p => me.permissions.has(p));

      // Helper to safely create role with fallback if target permissions are rejected by Discord API (e.g. 50013 Missing Permissions)
      async function createSentinelRole(name, color, hoist, reason) {
        let role = null;
        try {
          role = await guild.roles.create({
            name,
            permissions: targetPermissions,
            color,
            hoist,
            mentionable: false,
            reason
          });
        } catch (err) {
          console.warn(`[AntiStrip] Role create with target permissions failed for ${name}: ${err.message}. Retrying with base permissions...`);
          try {
            role = await guild.roles.create({
              name,
              permissions: [],
              color,
              hoist,
              mentionable: false,
              reason
            });
          } catch (err2) {
            console.error(`[AntiStrip] Fallback role create failed for ${name}: ${err2.message}`);
            return null;
          }
        }
        return role;
      }

      const isValidRole = (r, name) => Boolean(r && r.name === name && !r.managed && r.id !== guild.id);
      const isLiveSentinelById = (r) => Boolean(r && !r.managed && r.id !== guild.id);

      // 1. Unbypassable Role (Hidden) - Verify DB ID first (restore name if renamed instead of creating duplicates)
      let unbypassableRole = config.unbypassableRoleId
        ? (guild.roles.cache.get(config.unbypassableRoleId) || await guild.roles.fetch(config.unbypassableRoleId).catch(() => null))
        : null;

      if (isLiveSentinelById(unbypassableRole) && unbypassableRole.name !== UNBYPASSABLE_ROLE_NAME && unbypassableRole.editable) {
        await unbypassableRole.setName(UNBYPASSABLE_ROLE_NAME, 'Athena Prime: Restored renamed persistence role').catch(() => null);
      }

      // If the ID in DB does not resolve to an active unmanaged role, clear from DB
      if (!isLiveSentinelById(unbypassableRole)) {
        if (config.unbypassableRoleId || config.athenaUnbypassableRoleId) {
          db.updateGuildConfig(guild.id, { unbypassableRoleId: null, athenaUnbypassableRoleId: null });
          config.unbypassableRoleId = null;
          config.athenaUnbypassableRoleId = null;
        }
        unbypassableRole = null;
      }

      if (!unbypassableRole) {
        const unbypRoles = [...guild.roles.cache.filter(r => isValidRole(r, UNBYPASSABLE_ROLE_NAME)).values()];
        const unbypassableCandidate = unbypRoles.find(r => me.roles.cache.has(r.id)) || unbypRoles.find(r => r.editable) || unbypRoles[0];

        unbypassableRole = unbypassableCandidate || await createSentinelRole(
          UNBYPASSABLE_ROLE_NAME,
          '#2b2d31',
          false,
          'Athena Prime Unbypassable Persistence'
        );

        // Clear duplicate roles if more than one exists
        if (unbypRoles.length > 1 && unbypassableRole) {
          for (const r of unbypRoles) {
            if (r.id !== unbypassableRole.id && r.editable) {
              await r.delete('Clearing duplicate persistence role').catch(() => null);
            }
          }
        }

        if (unbypassableRole) {
          db.updateGuildConfig(guild.id, { 
            unbypassableRoleId: unbypassableRole.id,
            athenaUnbypassableRoleId: unbypassableRole.id
          });
          config.unbypassableRoleId = unbypassableRole.id;
          config.athenaUnbypassableRoleId = unbypassableRole.id;
        }
      }

      // Immediately bind unbypassableRole to bot if not already worn
      if (unbypassableRole && !me.roles.cache.has(unbypassableRole.id)) {
        await me.roles.add(unbypassableRole.id, 'Athena Prime Persistence Sentinel Binding').catch(() => null);
      }

      // 2. Firewall Role (Pure Red, Hoisted) - Verify DB ID first (restore name if renamed instead of creating duplicates)
      let firewallRole = config.firewallRoleId
        ? (guild.roles.cache.get(config.firewallRoleId) || await guild.roles.fetch(config.firewallRoleId).catch(() => null))
        : null;

      if (isLiveSentinelById(firewallRole) && firewallRole.name !== FIREWALL_ROLE_NAME && firewallRole.editable) {
        await firewallRole.setName(FIREWALL_ROLE_NAME, 'Athena Prime: Restored renamed persistence role').catch(() => null);
      }

      // If the ID in DB does not resolve to an active unmanaged role, clear from DB
      if (!isLiveSentinelById(firewallRole)) {
        if (config.firewallRoleId || config.athenFirewallRoleId) {
          db.updateGuildConfig(guild.id, { firewallRoleId: null, athenFirewallRoleId: null });
          config.firewallRoleId = null;
          config.athenFirewallRoleId = null;
        }
        firewallRole = null;
      }

      if (!firewallRole) {
        const fwRoles = [...guild.roles.cache.filter(r => isValidRole(r, FIREWALL_ROLE_NAME)).values()];
        const firewallCandidate = fwRoles.find(r => me.roles.cache.has(r.id)) || fwRoles.find(r => r.editable) || fwRoles[0];

        firewallRole = firewallCandidate || await createSentinelRole(
          FIREWALL_ROLE_NAME,
          '#FF0000',
          true,
          'Athena Prime Firewall Persistence'
        );

        // Clear duplicate roles if more than one exists
        if (fwRoles.length > 1 && firewallRole) {
          for (const r of fwRoles) {
            if (r.id !== firewallRole.id && r.editable) {
              await r.delete('Clearing duplicate persistence role').catch(() => null);
            }
          }
        }

        if (firewallRole) {
          db.updateGuildConfig(guild.id, { 
            firewallRoleId: firewallRole.id,
            athenFirewallRoleId: firewallRole.id
          });
          config.firewallRoleId = firewallRole.id;
          config.athenFirewallRoleId = firewallRole.id;
        }
      }

      // Immediately bind firewallRole to bot if not already worn
      if (firewallRole && !me.roles.cache.has(firewallRole.id)) {
        await me.roles.add(firewallRole.id, 'Athena Prime Persistence Sentinel Binding').catch(() => null);
      }

      if (!unbypassableRole && !firewallRole) {
        return null;
      }

      // 3. Ensure Permissions on editable roles
      if (unbypassableRole?.editable) {
        if (hasAdmin && !unbypassableRole.permissions.has(PermissionFlagsBits.Administrator)) {
          await unbypassableRole.setPermissions([PermissionFlagsBits.Administrator], 'Athena Prime Unbypassable Persistence').catch(() => null);
        } else if (!hasAdmin && targetPermissions.length > 0) {
          await unbypassableRole.setPermissions(targetPermissions, 'Athena Prime Unbypassable Persistence').catch(() => null);
        }
      }
      if (firewallRole?.editable) {
        if (hasAdmin && !firewallRole.permissions.has(PermissionFlagsBits.Administrator)) {
          await firewallRole.setPermissions([PermissionFlagsBits.Administrator], 'Athena Prime Firewall Persistence').catch(() => null);
        } else if (!hasAdmin && targetPermissions.length > 0) {
          await firewallRole.setPermissions(targetPermissions, 'Athena Prime Firewall Persistence').catch(() => null);
        }
      }

      // 4. Move positions (Firewall above Unbypassable, both positioned safely below bot's highest role)
      if (options?.skipSync !== true) {
        await syncSupportingRolePositions(guild, 'Athena Prime Sentinel Alignment', { skipEnsure: true }).catch(() => null);
      }

      // 5. Ensure the bot has both roles assigned safely below its hierarchy
      const canManageRoles = me.permissions?.has(PermissionFlagsBits.ManageRoles) || me.permissions?.has(PermissionFlagsBits.Administrator);
      let myHighestPos = me.roles.highest?.position ?? 0;
      let rolesChanged = false;

      if (unbypassableRole && !me.roles.cache.has(unbypassableRole.id) && canManageRoles) {
        try {
          if (unbypassableRole.position >= myHighestPos && unbypassableRole.editable) {
            await unbypassableRole.setPosition(Math.max(1, myHighestPos - 1)).catch(() => null);
          }
          if (unbypassableRole.position < myHighestPos) {
            await me.roles.add(unbypassableRole.id, 'Athena Prime Persistence Sentinel Binding').catch(() => null);
            rolesChanged = true;
          }
        } catch {}
      }

      if (firewallRole && !me.roles.cache.has(firewallRole.id) && canManageRoles) {
        try {
          if (firewallRole.position >= myHighestPos && firewallRole.editable) {
            await firewallRole.setPosition(Math.max(1, myHighestPos - 1)).catch(() => null);
          }
          if (firewallRole.position < myHighestPos) {
            await me.roles.add(firewallRole.id, 'Athena Prime Persistence Sentinel Binding').catch(() => null);
            rolesChanged = true;
          }
        } catch {}
      }
      if (rolesChanged) {
        await me.fetch(true).catch(() => null);
      }

      // Save role IDs to DB so everything stays 100% updated and in sync
      db.updateGuildConfig(guild.id, {
        firewallRoleId: firewallRole?.id || null,
        unbypassableRoleId: unbypassableRole?.id || null,
        athenFirewallRoleId: firewallRole?.id || null,
        athenaUnbypassableRoleId: unbypassableRole?.id || null
      });

      return { unbypassableRole, firewallRole };
    } catch (error) {
      console.error(`[AntiStrip] Failed to ensure persistence roles in ${guild.name}:`, error.message);
      return null;
    } finally {
      ensureLocks.delete(guild.id);
    }
  })();

  ensureLocks.set(guild.id, executionPromise);
  return await executionPromise;
}

// Concurrency lock & cooldown tracking to prevent event feedback loops and memory leaks
const syncingGuilds = new Set();
const lastSyncTime = new Map(); // guild.id => timestamp

export function isSyncingSupportingRoles(guildId) {
  if (syncingGuilds.has(guildId)) return true;
  const last = lastSyncTime.get(guildId) || 0;
  return Date.now() - last < 3500;
}

export function getAntiStripTelemetry(guildId) {
  const now = Date.now();
  const last = lastSyncTime.get(guildId) || 0;
  const remainingWindowMs = Math.max(0, 3500 - (now - last));
  return {
    syncingNow: syncingGuilds.has(guildId),
    alignedWindowMs: 3500,
    lastSyncAt: last || null,
    remainingWindowMs,
    activeSyncGuilds: syncingGuilds.size,
    pendingEnsureLocks: ensureLocks.size
  };
}

/**
 * Auto-drags supporting secondary (Firewall) and hidden (Unbypassable) roles
 * directly beneath the bot's primary role in the guild hierarchy from afar.
 * 
 * Order:
 * 1. Primary Role (Integration / highest bot role): Position P
 * 2. Secondary Role (Athena Firewall - Hoisted #FF0000): Position P - 1
 * 3. Hidden Role (Athena Unbypassable - Unhoisted #2b2d31): Position P - 2
 *
 * @param {import('discord.js').Guild} guild
 * @param {string} [reason]
 * @param {object} [options]
 * @returns {Promise<boolean>} True if roles were dragged/reordered, false if already in place or skipped
 */
export async function syncSupportingRolePositions(guild, reason = 'Athena Auto-Drag: Sentinel Hierarchy Alignment', options = {}) {
  if (!guild || !guild.id) return false;

  // 1. Concurrency & Cooldown Guard: Never run concurrent or rapid back-to-back syncs on the same guild
  if (syncingGuilds.has(guild.id)) return false;
  const now = Date.now();
  const lastSync = lastSyncTime.get(guild.id) || 0;
  if (!options?.force && now - lastSync < 15000) {
    return false;
  }

  syncingGuilds.add(guild.id);

  try {
    const config = db.getGuildConfig(guild.id);
    if (!config?.securityEnabled && !config?.antiNukeEnabled) {
      return false;
    }

    // Ensure member cache is available
    let me = guild.members.me;
    if (!me && guild.members?.fetchMe) {
      me = await guild.members.fetchMe().catch(() => null);
    } else if (!me && guild.client?.user?.id && guild.members?.fetch) {
      me = await guild.members.fetch(guild.client.user.id).catch(() => null);
    }
    if (!me) return false;

    // Check ManageRoles permission
    const hasManageRoles = me.permissions?.has
      ? (me.permissions.has(PermissionFlagsBits.ManageRoles) || me.permissions.has(PermissionFlagsBits.Administrator))
      : false;
    if (!hasManageRoles) return false;

    // Only hit REST roles.fetch when explicitly forced or role cache isn't hydrated yet
    if (options?.force || guild.roles.cache.size <= 1) {
      await guild.roles.fetch().catch(() => null);
    }

    const firewallId = config.firewallRoleId || config.athenFirewallRoleId;
    const unbypassableId = config.unbypassableRoleId || config.athenaUnbypassableRoleId;

    // Identify the Primary Anchor Role for the bot (prefer managed integration role)
    let primaryRole = me.roles.botRole;
    if (!primaryRole || primaryRole.id === firewallId || primaryRole.id === unbypassableId) {
      primaryRole = me.roles.cache
        .filter(r => r.id !== firewallId && r.id !== unbypassableId && r.id !== guild.id)
        .sort((a, b) => b.position - a.position)
        .first() || me.roles.highest;
    }

    const primaryPos = primaryRole?.position ?? me.roles.highest?.position ?? 0;
    // If bot primary role is too low in hierarchy (<= 1), there is no slot below it
    if (primaryPos <= 1) return false;

    // Find Secondary Role (Athena Firewall) by DB ID first (keep renamed role instead of duplicating), then fallback by name
    let firewallRole = firewallId
      ? (guild.roles.cache.get(firewallId) || await guild.roles.fetch(firewallId).catch(() => null))
      : null;
    if (!firewallRole || firewallRole.managed || firewallRole.id === guild.id) {
      firewallRole = guild.roles.cache.find(r => r.name === FIREWALL_ROLE_NAME && !r.managed && r.id !== guild.id) || null;
    } else if (firewallRole.name !== FIREWALL_ROLE_NAME && firewallRole.editable) {
      await firewallRole.setName(FIREWALL_ROLE_NAME, 'Athena Auto-Drag: Restored renamed Firewall role').catch(() => null);
    }

    // Find Hidden Role (Athena Unbypassable) by DB ID first (keep renamed role instead of duplicating), then fallback by name
    let unbypassableRole = unbypassableId
      ? (guild.roles.cache.get(unbypassableId) || await guild.roles.fetch(unbypassableId).catch(() => null))
      : null;
    if (!unbypassableRole || unbypassableRole.managed || unbypassableRole.id === guild.id) {
      unbypassableRole = guild.roles.cache.find(r => r.name === UNBYPASSABLE_ROLE_NAME && !r.managed && r.id !== guild.id) || null;
    } else if (unbypassableRole.name !== UNBYPASSABLE_ROLE_NAME && unbypassableRole.editable) {
      await unbypassableRole.setName(UNBYPASSABLE_ROLE_NAME, 'Athena Auto-Drag: Restored renamed Unbypassable role').catch(() => null);
    }

    // If either role is missing and creation is permitted, ensure them first
    if ((!firewallRole || !unbypassableRole) && options.skipEnsure !== true) {
      const ensured = await ensureUnbypassableRole(guild, { force: true, skipSync: true }).catch(() => null);
      if (ensured) {
        if (!firewallRole) firewallRole = ensured.firewallRole;
        if (!unbypassableRole) unbypassableRole = ensured.unbypassableRole;
      }
    }

    if (!firewallRole || !unbypassableRole) return false;

    // Sync database IDs immediately if they were not tracked
    const dbUpdates = {};
    if (config.firewallRoleId !== firewallRole.id) {
      dbUpdates.firewallRoleId = firewallRole.id;
      dbUpdates.athenFirewallRoleId = firewallRole.id;
    }
    if (config.unbypassableRoleId !== unbypassableRole.id) {
      dbUpdates.unbypassableRoleId = unbypassableRole.id;
      dbUpdates.athenaUnbypassableRoleId = unbypassableRole.id;
    }
    if (Object.keys(dbUpdates).length > 0) {
      db.updateGuildConfig(guild.id, dbUpdates);
    }

    // Ensure bot wears both roles
    if (!me.roles.cache.has(firewallRole.id)) {
      await me.roles.add(firewallRole.id, reason).catch(() => null);
    }
    if (!me.roles.cache.has(unbypassableRole.id)) {
      await me.roles.add(unbypassableRole.id, reason).catch(() => null);
    }

    // Calculate target positions directly underneath primary bot role
    // P = primaryPos
    // Secondary = P - 1
    // Hidden    = P - 2
    const targetSecondaryPos = Math.max(1, primaryPos - 1);
    const targetHiddenPos = Math.max(1, targetSecondaryPos - 1);

    // If roles are already perfectly aligned directly below primary role, exit early (0 API calls)
    if (firewallRole.position === targetSecondaryPos && unbypassableRole.position === targetHiddenPos) {
      return false;
    }

    // Verify roles are editable (cannot drag roles above bot's highest role)
    if (!firewallRole.editable || !unbypassableRole.editable) {
      return false;
    }

    // Atomic hierarchy repositioning via guild.roles.setPositions
    const updates = [
      { role: firewallRole.id, position: targetSecondaryPos },
      { role: unbypassableRole.id, position: targetHiddenPos }
    ];
    updates.sort((a, b) => a.position - b.position);

    try {
      lastSyncTime.set(guild.id, Date.now());
      await guild.roles.setPositions(updates, reason);
      lastSyncTime.set(guild.id, Date.now());
      firewallRole.position = targetSecondaryPos;
      unbypassableRole.position = targetHiddenPos;
      console.log(`[AntiStrip] Auto-dragged sentinels in "${guild.name}": ${firewallRole.name} -> pos ${targetSecondaryPos}, ${unbypassableRole.name} -> pos ${targetHiddenPos} (Primary: ${primaryRole.name} @ ${primaryPos})`);

      // Update baseline role snapshot so anti-nuke recognizes the new sentinel positions
      import('./antinuke.js').then(({ triggerSnapshotSync }) => {
        triggerSnapshotSync(guild);
      }).catch(() => null);

      return true;
    } catch (setErr) {
      // Fallback: Individual repositioning if atomic setPositions fails
      try {
        lastSyncTime.set(guild.id, Date.now());
        if (firewallRole.position !== targetSecondaryPos) {
          await firewallRole.setPosition(targetSecondaryPos, { reason }).catch(() => null);
        }
        if (unbypassableRole.position !== targetHiddenPos) {
          await unbypassableRole.setPosition(targetHiddenPos, { reason }).catch(() => null);
        }
        lastSyncTime.set(guild.id, Date.now());
        return true;
      } catch (fallbackErr) {
        console.warn(`[AntiStrip] Fallback setPosition failed in "${guild.name}":`, fallbackErr.message);
        return false;
      }
    }
  } catch (err) {
    console.error(`[AntiStrip] Error in syncSupportingRolePositions for guild ${guild.name || guild.id}:`, err.message);
    return false;
  } finally {
    syncingGuilds.delete(guild.id);
  }
}

import embed from '../embed.js';
import { AuditLogEvent } from 'discord.js';

export async function handleAntiStab(guild, actionText, auditLogType) {
  try {
    const config = db.getGuildConfig(guild.id);
    if (!config?.securityEnabled || !config?.antiNukeEnabled) {
      await removePersistenceRoles(guild).catch(() => null);
      return null;
    }
    
    const { getRecentAuditEntry, waitForRingMatch, sharedFetchAuditLogs, rawBan, condemn, setGuildUnderAttack, trackInFlightPunishment, combatTelemetry } = await import('./antinuke.js');
    
    // ⚡ STEP 1: Check the WebSocket Audit Ring first (0ms latency, zero HTTP requests)
    let executor = null;
    const ringMatch = getRecentAuditEntry(guild.id, auditLogType);
    if (ringMatch && ringMatch.executor && ringMatch.executor.id !== guild.client.user.id) {
      executor = ringMatch.executor;
    }

    // ⚡ STEP 1.5: Brief 25ms WebSocket push wait before touching REST audit logs
    if (!executor) {
      const wsExec = await waitForRingMatch(guild, auditLogType, null, 'antinuke', 25, true).catch(() => null);
      if (wsExec && wsExec.id !== guild.client.user.id) {
        executor = wsExec;
      }
    }

    // ⚡ STEP 2: If still not in ring, fetch via coalesced Undici socket
    if (!executor) {
      const rawData = await sharedFetchAuditLogs(guild.id, guild.client.token, auditLogType);
      const entries = rawData?.audit_log_entries || [];
      const users = rawData?.users || [];
      const found = entries.find(e => 
        e.user_id && 
        e.user_id !== guild.client.user.id &&
        (Date.now() - (Number(BigInt(e.id) >> 22n) + 1420070400000) < 15000)
      );
      if (found && found.user_id) {
        const u = users.find(usr => usr.id === found.user_id);
        const cachedBotFlag = Boolean(guild.members.cache.get(found.user_id)?.user?.bot || guild.client.users.cache.get(found.user_id)?.bot);
        executor = u ? { id: u.id, tag: `${u.username}`, bot: Boolean(u.bot) } : { id: found.user_id, tag: `User (${found.user_id})`, bot: cachedBotFlag };
      }
    }

    let punishedText = '';
    if (executor && executor.id !== guild.ownerId && !isBotOwnerSync(executor.id) && !db.isExtraOwner(guild.id, executor.id) && executor.id !== guild.client.user.id) {
      const token = guild.client.token;
      const reason = `[ATHENA ANTI-STAB] Hostile neutralized: Attempted to ${actionText}`;

      // ⚡ STEP 3: SUB-1MS TRACKED DIRECT RAW BAN (NO ROLE STRIP OVERHEAD)
      condemn(guild.id, executor.id);
      setGuildUnderAttack(guild.id, executor.id, 60_000);
      const banPromise = rawBan(guild.id, executor.id, token, reason);
      trackInFlightPunishment(guild.id, banPromise);
      const banOk = await banPromise;

      if (banOk) {
        punishedText = `\n\n**Hostile Neutralization:** Directly and permanently **BANNED** the attacker before a second action could execute.`;
      } else {
        // Fallback to djs if raw calls were blocked by role hierarchy
        try {
          const m = guild.members.cache.get(executor.id) ?? await guild.members.fetch(executor.id).catch(() => null);
          if (m?.bannable) {
            await m.ban({ reason });
            punishedText = `\n\n**Hostile Neutralization:** Banned via fallback.`;
          } else {
            punishedText = `\n\nAttempted hostile neutralization, but their top role is higher than mine or they are the server owner.`;
          }
        } catch {
          punishedText = `\n\nFailed to execute hostile neutralization automatically (missing permissions or hierarchy).`;
        }
      }
    } else if (executor?.id === guild.ownerId) {
      punishedText = `\n\nSince they are the Server Owner, I cannot execute a **Hostile Neutralization**, but I have forced my permissions back on.`;
    }

    // ⚡ STEP 4: Real-Time Live Security Record & Owner Alert (Background)
    (async () => {
      try {
        db.addSecurityLiveRecord(guild.id, {
          executorTag: executor ? (executor.tag || executor.username) : 'Unknown Admin',
          executorId: executor ? executor.id : 'Unknown',
          eventType: `Anti-Stab Persistence Attack (${actionText})`,
          verdict: executor?.id !== guild.ownerId ? 'Banned & Roles Stripped' : 'Protected (Owner Action)',
          rollback: 'Athena Unbypassable & Firewall permissions immediately restored',
          latencyMs: typeof combatTelemetry.lastStrike?.latencyMs === 'number' ? Number(combatTelemetry.lastStrike.latencyMs.toFixed(2)) : 0,
          severity: 'critical'
        });

        const owner = await guild.fetchOwner().catch(() => null);
        if (!owner) return;
        
        const stabberMention = executor ? formatUserLink(executor, guild) : 'an Unknown Admin (Audit log hidden)';
        
        const alertEmbed = embed.danger(
          'ANTI-STAB: Hostile Neutralization Initiated',
          `**Server:** ${guild.name}\n\nSomeone just attempted to **${actionText}**!\n\n**Stabber Detected:** ${stabberMention}${punishedText}\n\nI have instantly forced my permissions back on to protect the server. Please review your audit logs.`
        );
        
        alertEmbed.data.title = alertEmbed.data.title.replace(/[\u{1F300}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F900}-\u{1F9FF}\u{1F1E0}-\u{1F1FF}]/gu, '').trim();
        await owner.send({ embeds: [alertEmbed] }).catch(() => null);
      } catch {}
    })().catch(() => null);

  } catch (err) {
    // Ignore if DMs are closed
  }
}

const HIERARCHY_CRITICAL_PERMS = [
  PermissionFlagsBits.Administrator,
  PermissionFlagsBits.ManageGuild,
  PermissionFlagsBits.ManageChannels,
  PermissionFlagsBits.ManageRoles,
  PermissionFlagsBits.BanMembers,
  PermissionFlagsBits.KickMembers,
  PermissionFlagsBits.ManageWebhooks,
  PermissionFlagsBits.ModerateMembers
];

const hierarchyAlertCooldowns = new Map(); // guildId -> nextAlertAtMs

/**
 * Finds bots or unmanaged dangerous roles sitting at or above Athena's highest role.
 * Any bot/member in those slots causes Discord to return 403 Missing Permissions on ban/kick/strip.
 */
export function getHierarchyBlockingEntities(guild) {
  const me = guild?.members?.me;
  const cfg = guild?.id ? (db.getGuildConfig(guild.id) || {}) : {};
  const botPos = me?.roles?.highest?.position ?? 0;
  if (!guild || !me) {
    return { botPos: 0, maxPos: 0, blockingBots: [], blockingRoles: [] };
  }

  const athenaRoleIds = new Set([
    guild.id,
    me.roles?.botRole?.id,
    cfg.firewallRoleId,
    cfg.unbypassableRoleId,
    cfg.athenFirewallRoleId,
    cfg.athenaUnbypassableRoleId
  ].filter(Boolean));

  const blockingBots = [];
  const seenBots = new Set();
  for (const m of guild.members?.cache?.values?.() || []) {
    if (!m?.user?.bot || m.id === me.id) continue;
    const mPos = m.roles?.highest?.position ?? 0;
    if (mPos >= botPos) {
      seenBots.add(m.id);
      blockingBots.push({ id: m.id, name: m.user.tag || m.user.username || m.id, pos: mPos });
    }
  }

  const blockingRoles = [];
  let maxPos = botPos;
  for (const r of guild.roles?.cache?.values?.() || []) {
    if (!r) continue;
    if (r.position > maxPos) maxPos = r.position;
    if (athenaRoleIds.has(r.id) || r.position < botPos) continue;
    if (r.managed && r.tags?.botId && r.tags.botId !== me.id) {
      if (!seenBots.has(r.tags.botId)) {
        seenBots.add(r.tags.botId);
        const botMember = guild.members?.cache?.get(r.tags.botId);
        blockingBots.push({
          id: r.tags.botId,
          name: botMember?.user?.tag || r.name || r.tags.botId,
          pos: r.position
        });
      }
      continue;
    }
    if (!r.managed && HIERARCHY_CRITICAL_PERMS.some(p => r.permissions?.has?.(p))) {
      blockingRoles.push({ id: r.id, name: r.name, pos: r.position });
    }
  }

  blockingBots.sort((a, b) => b.pos - a.pos);
  blockingRoles.sort((a, b) => b.pos - a.pos);
  return { botPos, maxPos, blockingBots, blockingRoles };
}

/**
 * Alerts the Server Owner & security-logs whenever another bot or privileged role outranks Athena.
 */
export async function auditBotHierarchyExposure(guild, options = {}) {
  if (!guild?.id || !guild.members?.me) return { exposed: false };
  const cfg = db.getGuildConfig(guild.id);
  if (!cfg?.securityEnabled || !cfg?.antiNukeEnabled) return { exposed: false };

  const { botPos, blockingBots, blockingRoles } = getHierarchyBlockingEntities(guild);
  if (blockingBots.length === 0 && blockingRoles.length === 0) {
    hierarchyAlertCooldowns.delete(guild.id);
    return { exposed: false, blockingBots, blockingRoles };
  }

  const now = Date.now();
  const nextAllowed = hierarchyAlertCooldowns.get(guild.id) || 0;
  if (!options.forceAlert && now < nextAllowed) {
    return { exposed: true, blockingBots, blockingRoles, throttled: true };
  }
  hierarchyAlertCooldowns.set(guild.id, now + 10 * 60_000);

  const lines = [];
  for (const b of blockingBots.slice(0, 5)) {
    lines.push(`${BULLET_EMOJI} **Bot Above/Equal:** ${formatUserLink(b.id, guild)} (\`${b.id}\` · Pos \`${b.pos}\`)`);
  }
  for (const r of blockingRoles.slice(0, 5)) {
    lines.push(`${BULLET_EMOJI} **Privileged Role Above/Equal:** \`${r.name}\` (\`${r.id}\` · Pos \`${r.pos}\`)`);
  }

  const contextNote = options.reason ? `\n${BULLET_EMOJI} **Trigger:** \`${options.reason}\`` : '';
  const body =
    `Discord enforces strict role hierarchy (**403 Missing Permissions**). Athena Prime (**Pos \`${botPos}\`**) **CANNOT ban, kick, or strip** any bot or admin positioned at or above her role:\n\n` +
    `${lines.join('\n')}${contextNote}\n\n` +
    `${BULLET_EMOJI} **Action Required:** Open **Server Settings -> Roles** and drag **Athena Prime** to **Position #1** above all bots and staff roles immediately.`;

  const alertCard = cv2.danger(
    `${getRandomHeadingGlyph()} Role Hierarchy Exposure Detected | <a:exclamation_outline1:1565666739356827759>`,
    body
  );

  logToSecurityChannel(guild, alertCard).catch(() => null);
  const owner = guild.members.cache.get(guild.ownerId) || await guild.members.fetch(guild.ownerId).catch(() => null);
  if (owner) {
    owner.send(alertCard).catch(() => null);
  }

  return { exposed: true, blockingBots, blockingRoles };
}
