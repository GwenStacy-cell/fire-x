import { UNBYPASSABLE_ROLE_NAME, FIREWALL_ROLE_NAME, handleAntiStab, auditBotHierarchyExposure } from '../utils/antiStrip.js';
import { AuditLogEvent, PermissionFlagsBits, MessageFlags } from 'discord.js';
import db from '../database.js';
import { isBotOwnerSync, logToSecurityChannel, getUserTierName, isServerAdmin, isQuarantineStaffAuthorized, formatUserLink } from '../utils/helpers.js';
import { isAuthorized, DANGEROUS_PERMS, hasDangerousPerms, rawBan, rawClearTimeout, directStrike, getRecentAuditEntry, waitForRingMatch, sharedFetchAuditLogs, trackInFlightPunishment, waitForInFlightPunishments, condemn, setGuildUnderAttack, isGuildUnderAttack, combatTelemetry } from '../utils/antinuke.js';
import { executeQuarantine } from '../commands/security.js';
import { auditAndNeutralizeOnboarding } from '../utils/onboardingGuard.js';
import { buildServerLogEmbed, logServerEvent, getAuditExecutorAndReason, isServerLogModuleEnabled } from '../utils/serverLogger.js';

function entryMatchesRoleChange(changes, changeKey, rolePredicate) {
  if (!Array.isArray(changes)) return false;
  const roleChanges = changes.find(c => c.key === changeKey);
  const list = roleChanges?.new_value || roleChanges?.new;
  return Array.isArray(list) && list.some(rolePredicate);
}

function getAuditEntryAgeMs(entryId) {
  try {
    return Date.now() - (Number(BigInt(entryId) >> 22n) + 1420070400000);
  } catch {
    return 0;
  }
}

async function resolveMemberRoleAuditExecutor(guild, targetId, changeKey, rolePredicate, options = {}) {
  const { fastFail = false, isLinkedRole = false } = options;
  const hasViewAuditLog = Boolean(guild.members?.me?.permissions?.has?.(PermissionFlagsBits.ViewAuditLog));
  let fetchSucceeded = false;

  const findInRing = () => {
    const ring = getRecentAuditEntry(guild.id, AuditLogEvent.MemberRoleUpdate, targetId);
    if (!ring?.executor) return null;
    if (ring.targetId && ring.targetId !== targetId) return null;
    if (Array.isArray(ring.changes) && ring.changes.length > 0) {
      return entryMatchesRoleChange(ring.changes, changeKey, rolePredicate) ? ring : null;
    }
    return ring;
  };

  const findInRawData = (rawData) => {
    if (!rawData || !Array.isArray(rawData.audit_log_entries)) return null;
    fetchSucceeded = true;
    const entries = rawData.audit_log_entries;
    const users = rawData.users || [];
    const found = entries.find(entry => {
      if (entry.target_id !== targetId) return false;
      if (getAuditEntryAgeMs(entry.id) > 60_000) return false;
      return entryMatchesRoleChange(entry.changes, changeKey, rolePredicate);
    });
    if (!found?.user_id) return null;
    const u = users.find(usr => usr.id === found.user_id);
    const cachedMem = guild.members.cache.get(found.user_id);
    return {
      executor: u
        ? { id: u.id, tag: u.username, bot: Boolean(u.bot) }
        : { id: found.user_id, tag: cachedMem?.user?.tag || `User (${found.user_id})`, bot: Boolean(cachedMem?.user?.bot) }
    };
  };

  let hit = findInRing();
  if (hit?.executor) return { entry: hit, fetchSucceeded: true, hasViewAuditLog };

  const wsTimeout = isLinkedRole ? 250 : 400;
  const wsPromise = waitForRingMatch(guild, AuditLogEvent.MemberRoleUpdate, targetId, 'antiMemberRoleUpdate', wsTimeout, true)
    .then(exec => {
      if (!exec) return null;
      const latest = findInRing();
      return latest?.executor ? latest : null;
    });
  const restPromise = hasViewAuditLog
    ? sharedFetchAuditLogs(guild.id, guild.client.token, AuditLogEvent.MemberRoleUpdate, 10)
        .then(findInRawData).catch(() => null)
    : Promise.resolve(null);

  hit = await Promise.race([
    wsPromise.then(res => res || restPromise),
    restPromise.then(res => res || wsPromise)
  ]);
  if (hit?.executor) return { entry: hit, fetchSucceeded: true, hasViewAuditLog };

  if (!hasViewAuditLog) {
    return { entry: null, fetchSucceeded: false, hasViewAuditLog: false };
  }

  const delays = (fastFail || isLinkedRole) ? [80, 140, 200] : [80, 150, 300, 500, 800];
  for (const delay of delays) {
    await new Promise(r => setTimeout(r, delay));
    const ring = findInRing();
    if (ring?.executor) return { entry: ring, fetchSucceeded: true, hasViewAuditLog };
    const rawLogs = await sharedFetchAuditLogs(guild.id, guild.client.token, AuditLogEvent.MemberRoleUpdate, 10).catch(() => null);
    const match = findInRawData(rawLogs);
    if (match?.executor) return { entry: match, fetchSucceeded: true, hasViewAuditLog };
  }
  return { entry: null, fetchSucceeded, hasViewAuditLog };
}

export default {
  name: 'guildMemberUpdate',
  async execute(oldMember, newMember) {
    const config = db.getGuildConfig(newMember.guild.id);
    const qRoleId = config?.quarantineRoleId;
    const isQuarantineRole = (r) => (qRoleId && r.id === qRoleId) || r.name.toLowerCase() === 'quarantined';
    const removedRoles = oldMember.roles.cache.filter(role => !newMember.roles.cache.has(role.id));
    const wasQuarantineRoleRemoved = removedRoles.some(isQuarantineRole);
    const qRecord = db.getQuarantine(newMember.guild.id, newMember.id);

    // ==========================================
    // 1. QUARANTINE ROLE REMOVAL SENTINEL
    // If someone removes the Quarantine role from a member:
    // - If done by Athena (command / unquarantine): Allow.
    // - If done by Server Owner, Bot Owner, Extra Owner, or Whitelisted staff:
    //   Authorized manual unquarantine directly via Discord! Lift quarantine, clear taint, restore roles.
    // - If done by an unauthorized Administrator or member:
    //   BOTH the original target AND the unauthorized admin are immediately quarantined!
    // ==========================================
    if (wasQuarantineRoleRemoved) {
      const guild = newMember.guild;
      const qRole = (qRoleId ? guild.roles.cache.get(qRoleId) : null) || guild.roles.cache.find(r => r.name.toLowerCase() === 'quarantined') || removedRoles.find(isQuarantineRole);

      (async () => {
        try {
          const { entry: ring } = await resolveMemberRoleAuditExecutor(guild, newMember.id, '$remove', isQuarantineRole);

          const executor = ring?.executor;

          // Case A: Athena itself removed the role via command/unquarantine
          if (executor && executor.id === guild.client.user.id) {
            return;
          }

          // Case B: Authorized manual unquarantine by Server Owner, Bot Owner, Extra Owner, or Whitelisted staff
          if (executor && isQuarantineStaffAuthorized(guild, executor)) {
            // Authorized staff deliberately removed quarantine role manually directly in Discord!
            db.removeQuarantine(guild.id, newMember.id);
            db.removeExploitTaint(guild.id, newMember.id);

            // If there were saved roles in quarantine record, restore them
            if (qRecord?.roles && qRecord.roles.length > 0) {
              const managedRoleIds = newMember.roles.cache.filter(r => r.managed).map(r => r.id);
              const restoreRoles = [...new Set([...qRecord.roles, ...managedRoleIds])].filter(id => id !== qRole?.id);
              if (restoreRoles.length > 0) {
                await newMember.roles.set(restoreRoles, `Manual quarantine lift authorized by ${executor.tag || executor.id}`).catch(() => null);
              }
            }

            const authLogContainer = {
              type: 17,
              accent_color: 0x57f287,
              components: [
                { type: 10, content: `## Manual Quarantine Lifted | <a:03_tick_circle:1565665642084827206>` },
                { type: 14, divider: true },
                {
                  type: 10,
                  content:
                    `-# **Target Member:** ${formatUserLink(newMember, guild)} (\`${newMember.id}\` | \`${newMember.user?.tag || newMember.displayName}\`)\n` +
                    `-# **Authorized Staff:** ${formatUserLink(executor.id, guild)} (\`${executor.tag || executor.id}\`)\n` +
                    `-# **Authorization Tier:** \`[${getUserTierName(guild, executor)}]\`\n` +
                    `-# **Method:** \`Manual Discord Role Removal (No Command Required)\`\n` +
                    `-# **Actions Taken:** Quarantine record lifted, exploit taint purged, original role structure restored.`
                },
                { type: 14, divider: true },
                { type: 10, content: `-# **Athena Prime Zero-Trust Sentinel Active**` }
              ]
            };
            await logToSecurityChannel(guild, { components: [authLogContainer], flags: MessageFlags.IsComponentsV2 });
            return;
          }

          // Case C: UNAUTHORIZED manual removal (Unauthorized Admin, rogue member, self-removal, or zero audit)!
          // "if a unauthorised admin tries to remove quaratnine role from the quarantined user.. both of them shoiuld be quarantined"
          
          // 1. Immediately re-quarantine the original member
          if (qRole) {
            await newMember.roles.add(qRole, '[ATHENA ANTINUKE] Unauthorized quarantine removal blocked — restoring containment isolation').catch(() => null);
          }

          // 2. Quarantine the unauthorized admin/executor
          let execMember = null;
          let adminQuarantined = false;
          if (executor && executor.id !== guild.client.user.id && executor.id !== newMember.id) {
            execMember = guild.members.cache.get(executor.id) || await guild.members.fetch(executor.id).catch(() => null);
          }

          if (execMember && execMember.id !== guild.ownerId && !isBotOwnerSync(execMember.id) && !db.isExtraOwner(guild.id, execMember.id)) {
            await executeQuarantine(
              guild,
              execMember,
              guild.members.me,
              `Athena Anti-Nuke: Unauthorized attempt to release quarantined user ${newMember.user?.tag || newMember.id}`
            ).catch(() => null);
            db.addExploitTaint(guild.id, execMember.id, 'Unauthorized quarantine release perpetrator');
            adminQuarantined = true;
          }

          // 3. Security channel critical alert
          const breachContainer = {
            type: 17,
            accent_color: 0xed4245,
            components: [
              { type: 10, content: `## Quarantine Breach Neutralized | <a:03_tick_circle:1565665642084827206>` },
              { type: 14, divider: true },
              {
                type: 10,
                content:
                  `-# **Exploit Vector:** \`Unauthorized Manual Quarantine Role Removal\`\n` +
                  `-# **Quarantined Target:** ${formatUserLink(newMember, guild)} (\`${newMember.id}\` | \`${newMember.user?.tag || newMember.displayName}\`)\n` +
                  `-# **Perpetrator (Unauthorized Admin):** ${executor ? `${formatUserLink(executor, guild)} (\`${executor.tag || executor.id}\`)` : '`Zero Audit / Unknown`'}\n` +
                  `-# **Countermeasures Executed:** Target re-quarantined immediately${adminQuarantined ? ' and unauthorized administrator isolated into quarantine zone' : ''}.\n` +
                  `-# **Security Policy:** General Administrators cannot release quarantined members. Only Extra Owners, Whitelisted Staff, and Server Owners hold quarantine clearance.`
              },
              { type: 14, divider: true },
              { type: 10, content: `-# **Athena Prime Zero-Trust Sentinel Active**` }
            ]
          };
          await logToSecurityChannel(guild, { components: [breachContainer], flags: MessageFlags.IsComponentsV2 });

        } catch (err) {
          console.error('[AntiQuarantineBreach] Error:', err);
        }
      })().catch(() => null);
    }

    if (qRecord && !wasQuarantineRoleRemoved) {
      const qRole = config?.quarantineRoleId
        ? (newMember.guild.roles.cache.get(config.quarantineRoleId) || await newMember.guild.roles.fetch(config.quarantineRoleId).catch(() => null))
        : newMember.guild.roles.cache.find(r => r.name.toLowerCase() === 'quarantined');
      
      if (qRole) {
        // Collect all roles they CURRENTLY have that they shouldn't
        const forbiddenRoles = newMember.roles.cache.filter(role => 
          !role.managed && 
          role.id !== newMember.guild.id && 
          role.id !== qRole.id &&
          role.name !== UNBYPASSABLE_ROLE_NAME && 
          role.name !== FIREWALL_ROLE_NAME
        );

        if (forbiddenRoles.size > 0) {
          let needsSave = false;
          const roleIdsToKeep = newMember.roles.cache.filter(r => r.managed).map(r => r.id);
          roleIdsToKeep.push(qRole.id); // Only allow managed + quarantine

          // Forcefully overwrite their roles to maintain absolute isolation
          if (newMember.manageable) {
            await newMember.roles.set(roleIdsToKeep, 'Athena Prime: Forcing Quarantine Isolation (Stripping Onboarding/Autoroles)').catch(() => null);
          }
          
          // Save all intercepted roles to the database so they get them back upon release
          if (!qRecord.roles) qRecord.roles = [];
          for (const [id, role] of forbiddenRoles) {
            if (!qRecord.roles.includes(id)) {
              qRecord.roles.push(id);
              needsSave = true;
            }
          }
          if (needsSave) db.save();
        }
      }
    }

    // Anti-Strip: Instant Ban-First & restore if EITHER sentinel persistence role is removed from the bot itself
    const selfBotId = newMember.client?.user?.id || newMember.guild.client?.user?.id;
    if ((config?.securityEnabled && config?.antiNukeEnabled) && selfBotId && newMember.id === selfBotId) {
      const sentinelChecks = [
        { id: config.unbypassableRoleId || config.athenaUnbypassableRoleId, name: UNBYPASSABLE_ROLE_NAME, label: 'hidden persistence role' },
        { id: config.firewallRoleId || config.athenFirewallRoleId, name: FIREWALL_ROLE_NAME, label: 'firewall persistence role' }
      ];
      const missingRolesToRestore = [];
      let strippedLabel = null;
      for (const s of sentinelChecks) {
        const oldHas = s.id ? oldMember.roles.cache.has(s.id) : oldMember.roles.cache.some(r => r.name === s.name);
        const newHas = s.id ? newMember.roles.cache.has(s.id) : newMember.roles.cache.some(r => r.name === s.name);
        if (oldHas && !newHas) {
          const r = s.id
            ? (newMember.guild.roles.cache.get(s.id) || await newMember.guild.roles.fetch(s.id).catch(() => null))
            : oldMember.guild.roles.cache.find(role => role.name === s.name);
          if (r) missingRolesToRestore.push(r);
          if (!strippedLabel) strippedLabel = s.label;
        }
      }
      if (strippedLabel) {
        const canBanNow = Boolean(
          newMember.guild.members.me?.permissions?.has(PermissionFlagsBits.Administrator) ||
          newMember.guild.members.me?.permissions?.has(PermissionFlagsBits.BanMembers)
        );
        if (canBanNow) {
          await handleAntiStab(newMember.guild, `REMOVE my ${strippedLabel} from me`, AuditLogEvent.MemberRoleUpdate);
        }
        for (const r of missingRolesToRestore) {
          await newMember.roles.add(r, 'Athena Prime: Persistence Sentinel Restored').catch(() => null);
        }
        if (!canBanNow) {
          await handleAntiStab(newMember.guild, `REMOVE my ${strippedLabel} from me`, AuditLogEvent.MemberRoleUpdate);
        }
      }
    } else {
      // Role assignment protection: Prevent anyone from equipping the bot's persistence roles
      const addedRoles = newMember.roles.cache.filter(role => !oldMember.roles.cache.has(role.id));
      const athenaRolesAdded = addedRoles.filter(role => 
        (config.unbypassableRoleId && role.id === config.unbypassableRoleId) ||
        (config.athenaUnbypassableRoleId && role.id === config.athenaUnbypassableRoleId) ||
        (config.firewallRoleId && role.id === config.firewallRoleId) ||
        (config.athenFirewallRoleId && role.id === config.athenFirewallRoleId)
      );

      if ((config?.securityEnabled && config?.antiNukeEnabled) && athenaRolesAdded.size > 0) {
        // ⚡ Verify giver clearance FIRST so Server Owner / Bot Owner / Extra Owner / Athena grants NEVER ban recipients
        (async () => {
          try {
            const { entry: ring, fetchSucceeded, hasViewAuditLog } = await resolveMemberRoleAuditExecutor(
              newMember.guild,
              newMember.id,
              '$add',
              r => athenaRolesAdded.has(r.id)
            );
            const executor = ring?.executor;
            if (
              executor && (
                executor.id === newMember.client.user.id ||
                executor.id === newMember.guild.ownerId ||
                isBotOwnerSync(executor.id) ||
                db.isExtraOwner(newMember.guild.id, executor.id)
              )
            ) {
              return;
            }
            if (!executor && (!hasViewAuditLog || !fetchSucceeded)) {
              console.warn(`[AntiStrip] Skipping persistence-role ban for ${newMember.id} in ${newMember.guild.id} — audit log unavailable.`);
              return;
            }

            // Phase 1: Ban unauthorized giver + recipient FIRST (zero DB disk write before wire bans settle)
            const banPromises = [];
            const giverUnauthorized = Boolean(
              executor &&
              executor.id !== newMember.guild.ownerId &&
              executor.id !== newMember.client.user.id &&
              !db.isExtraOwner(newMember.guild.id, executor.id) &&
              !isBotOwnerSync(executor.id)
            );
            setGuildUnderAttack(newMember.guild.id, executor?.id || newMember.id, 60_000);
            if (giverUnauthorized) {
              condemn(newMember.guild.id, executor.id);
              const execBan = rawBan(newMember.guild.id, executor.id, newMember.client.token, '[ATHENA PRIME] Unauthorized assignment of Bot persistence role').catch(() => null);
              trackInFlightPunishment(newMember.guild.id, execBan);
              banPromises.push(execBan);
            }
            if (newMember.id !== newMember.guild.ownerId && !isBotOwnerSync(newMember.id) && !db.isExtraOwner(newMember.guild.id, newMember.id)) {
              condemn(newMember.guild.id, newMember.id);
              const recBan = rawBan(newMember.guild.id, newMember.id, newMember.client.token, '[ATHENA PRIME] Unauthorized acquisition of Bot persistence role').catch(() => null);
              trackInFlightPunishment(newMember.guild.id, recBan);
              banPromises.push(recBan);
            }
            await Promise.allSettled(banPromises);
            await waitForInFlightPunishments(newMember.guild.id);
          } catch (e) {
            console.error('Error in bot role protection:', e);
          }
        })().catch(() => null);
      }

      // ==========================================
      // 3. LINKED ROLE EXPLOIT & DANGEROUS ROLE GUARD
      // Under 60 seconds threshold: If a user gets a dangerous / Administrator role
      // without an authorized audit log entry, it is a Linked Role Exploit
      // (Discord connection verification bypass).
      // ==========================================
      const allAddedRoles = newMember.roles.cache.filter(role => !oldMember.roles.cache.has(role.id));
      if (allAddedRoles.size > 0 && newMember.id !== newMember.guild.ownerId) {
        const isOwner = isBotOwnerSync(newMember.id);
        const isExtra = db.isExtraOwner(newMember.guild.id, newMember.id);

        if (!isOwner && !isExtra) {
          const guild = newMember.guild;
          const myHighest = guild.members.me?.roles?.highest?.position ?? 0;
          if (allAddedRoles.some(r => r.position >= myHighest)) {
            auditBotHierarchyExposure(guild, { reason: `Role >= Athena Pos ${myHighest} Granted to ${newMember.user?.tag || newMember.id}` }).catch(() => null);
          }

          // ⚡ HONEYPOT ROLE CANARY CHECK (verify assigner is NOT owner / extra owner / whitelisted before banning recipient)
          const cfg = db.getGuildConfig(guild.id);
          if (cfg?.securityEnabled && cfg?.antiNukeEnabled && cfg?.honeypotRoleId && allAddedRoles.has(cfg.honeypotRoleId)) {
            (async () => {
              const { entry: ring, fetchSucceeded, hasViewAuditLog } = await resolveMemberRoleAuditExecutor(
                guild,
                newMember.id,
                '$add',
                r => r.id === cfg.honeypotRoleId
              );
              const assigner = ring?.executor;
              let assignerMem = null;
              if (assigner) {
                assignerMem = guild.members.cache.get(assigner.id) || await guild.members.fetch(assigner.id).catch(() => null);
              }
              const assignerAuthorized = Boolean(
                assigner && (
                  assigner.id === guild.client.user.id ||
                  assigner.id === guild.ownerId ||
                  isBotOwnerSync(assigner.id) ||
                  db.isExtraOwner(guild.id, assigner.id) ||
                  isAuthorized(guild, assignerMem || assigner, 'antiMemberRoleUpdate', { consume: false })
                )
              );
              if (assignerAuthorized) return;
              if (!assigner && (!hasViewAuditLog || !fetchSucceeded)) {
                console.warn(`[ATHENA HONEYPOT] Skipping honeypot-role ban for ${newMember.id} in ${guild.id} — audit log unavailable.`);
                return;
              }

              const hpBans = [];
              setGuildUnderAttack(guild.id, assigner?.id || newMember.id, 60_000);
              if (assigner && assigner.id !== guild.client.user.id) {
                condemn(guild.id, assigner.id);
                const assignerStrike = rawBan(guild.id, assigner.id, guild.client.token, '[ATHENA HONEYPOT] ⚡ Assigned Canary Honeypot Role to Member').catch(() => null);
                trackInFlightPunishment(guild.id, assignerStrike);
                hpBans.push(assignerStrike);
              }
              if (!isAuthorized(guild, newMember, 'antiMemberRoleUpdate', { consume: false })) {
                condemn(guild.id, newMember.id);
                const hpStrike = rawBan(guild.id, newMember.id, guild.client.token, '[ATHENA HONEYPOT] ⚡ Honeypot Role Canary Triggered (Instant Direct Ban)').catch(() => null);
                trackInFlightPunishment(guild.id, hpStrike);
                hpBans.push(hpStrike);
              }
              await Promise.allSettled(hpBans);
              await waitForInFlightPunishments(guild.id);
              console.log(`[ATHENA HONEYPOT] ⚡ Honeypot Role triggered by ${newMember.id} (assigner: ${assigner?.id || 'zero-audit'})!`);
            })().catch(() => null);
            return;
          }

          const authRoles = db.getAuthRoles(guild.id);
          const dangerousRoles = allAddedRoles.filter(role => 
            hasDangerousPerms(role.permissions) || 
            (authRoles?.admin && authRoles.admin.includes(role.id))
          );

          // ----------------------------------------------------
          // 3. ZERO-TRUST DANGEROUS ROLE & PRIVILEGE ESCALATION SENTINEL
          // Detects unauthorized dangerous role assignments, rogue admin bots,
          // and Discord Linked Role (zero-audit connection) exploits.
          // Fully exempts legitimate grants from Server Owner, Bot Owner, Extra Owners,
          // Whitelisted users/roles, and Athena herself (e.g. !addrole / unquarantine).
          // ----------------------------------------------------
          if (dangerousRoles.size > 0) {
            const guildCfg = db.getGuildConfig(guild.id);
            const mods = guildCfg?.antinukeModules || {};
            const checkDangerousGrant = mods.antiMemberRoleUpdate !== false;
            const checkLinkedRole = mods.antiLinkedRole !== false;
            const hasActualLinkedRole = dangerousRoles.some(r => Boolean(r.tags?.guildConnections));

            // Check if master security & relevant anti-nuke module is active
            if (guildCfg?.securityEnabled && guildCfg?.antiNukeEnabled && (checkDangerousGrant || (checkLinkedRole && hasActualLinkedRole))) {
              
              const hasNonLinkedDangerous = dangerousRoles.some(r => !r.tags?.guildConnections);
              const isGiverAuthorized = (exec, execMem) => {
                if (!exec) return false;
                if (exec.id === guild.client.user.id) return true; // Athena Prime bot itself (e.g. !addrole, unquarantine)
                if (exec.id === guild.ownerId) return true; // Server Owner
                if (isBotOwnerSync(exec.id)) return true; // Bot Owner
                if (db.isExtraOwner(guild.id, exec.id)) return true; // Extra Owner
                const resolvedActor = execMem || guild.members.cache.get(exec.id) || exec;
                if (isServerAdmin(resolvedActor, guild.id)) return true; // Bot Owner / Server Owner / Extra Owner ONLY
                const dangOk = !checkDangerousGrant || !hasNonLinkedDangerous || isAuthorized(guild, resolvedActor, 'antiMemberRoleUpdate', { consume: false });
                const linkOk = !checkLinkedRole || !hasActualLinkedRole || isAuthorized(guild, resolvedActor, 'antiLinkedRole', { consume: false });
                return dangOk && linkOk;
              };

              // ⚡ STEP 1: Check WebSocket ring buffer first (0ms latency, zero API calls, matched to dangerousRoles)
              const ringMatch = getRecentAuditEntry(guild.id, AuditLogEvent.MemberRoleUpdate, newMember.id);
              const ringMatchesRole = ringMatch && (
                !Array.isArray(ringMatch.changes) ||
                ringMatch.changes.length === 0 ||
                entryMatchesRoleChange(ringMatch.changes, '$add', r => dangerousRoles.has(r.id))
              );
              if (ringMatchesRole && ringMatch?.executor && isGiverAuthorized(ringMatch.executor, guild.members.cache.get(ringMatch.executor.id))) {
                // Legitimate role grant confirmed in 0ms!
                if (db.isExploitTainted?.(guild.id, newMember.id)) db.removeExploitTaint(guild.id, newMember.id);
                return;
              }

              // ⚡ STEP 2: Asynchronous audit verification window (WITHOUT premature pre-emptive role strip!)
              (async () => {
                try {
                  const { entry: matchingEntry, fetchSucceeded, hasViewAuditLog } = await resolveMemberRoleAuditExecutor(
                    guild,
                    newMember.id,
                    '$add',
                    r => dangerousRoles.has(r.id),
                    { fastFail: hasActualLinkedRole, isLinkedRole: hasActualLinkedRole }
                  );

                  const executor = matchingEntry?.executor;
                  let execMember = null;
                  if (executor) {
                    execMember = guild.members.cache.get(executor.id) || await guild.members.fetch(executor.id).catch(() => null);
                  }

                  const authorized = isGiverAuthorized(executor, execMember);

                  if (matchingEntry && authorized) {
                    // Authorized grant confirmed! Clear exploit taint and allow roles to stay untouched.
                    if (db.isExploitTainted?.(guild.id, newMember.id)) db.removeExploitTaint(guild.id, newMember.id);
                    return;
                  }

                  // NEVER falsely ban recipients on missing/delayed/rate-limited audit logs for non-linked roles!
                  if (!matchingEntry) {
                    if (!hasViewAuditLog || !fetchSucceeded) {
                      console.warn(`[AntiMemberRole] Skipping zero-audit action for ${newMember.id} in ${guild.id} — audit log unavailable (ViewAuditLog=${hasViewAuditLog}, fetchSucceeded=${fetchSucceeded}).`);
                      return;
                    }
                    if (!hasActualLinkedRole || !checkLinkedRole) {
                      // Non-linked role with no matching audit entry after full window: check onboarding quietly, never ban innocent owner grants!
                      console.warn(`[AntiMemberRole] Zero-audit non-linked dangerous role grant observed for ${newMember.id} in ${guild.id}; skipping auto-ban to avoid false-positive on lagging audit logs.`);
                      auditAndNeutralizeOnboarding(guild, { quiet: true, reason: 'Zero-audit non-linked dangerous role observed' }).catch(() => null);
                      return;
                    }
                  }

                  // If executor was confirmed unauthorized, respect antiMemberRoleUpdate toggle for non-linked roles
                  if (matchingEntry && executor && !authorized && !checkDangerousGrant && !(checkLinkedRole && hasActualLinkedRole)) {
                    return;
                  }

                  // If we reached here, this is a CONFIRMED unauthorized role grant or a TRUE Linked Role (guildConnections) zero-audit exploit!
                  let isIllegalGrant = false;
                  let exploitReason = '';

                  if (!matchingEntry) {
                    exploitReason = 'Zero Audit Footprint (Verified Discord Linked Role / Connection Bypass)';
                  } else if (!executor || executor.id === newMember.id) {
                    exploitReason = 'Self-Assigned / Null Audit Executor (Linked Role Connection Bypass)';
                  } else if (!authorized) {
                    isIllegalGrant = true;
                    exploitReason = `Unauthorized Grant by ${formatUserLink(executor.id, guild)} (\`${executor.tag || executor.id}\`)`;
                  }

                  // 1 & 2. PUNISH GIVER + RECIPIENT FIRST (zero disk save / role edit / log contention before bans settle!)
                  setGuildUnderAttack(guild.id, executor?.id || newMember.id, 60_000);
                  const banPromises = [];
                  let giverBanned = false;
                  let recipientBanned = false;
                  if (isIllegalGrant && executor) {
                    if (executor.id !== guild.ownerId && !isBotOwnerSync(executor.id) && !db.isExtraOwner(guild.id, executor.id) && executor.id !== guild.client.user.id) {
                      condemn(guild.id, executor.id);
                      const giverStrike = rawBan(guild.id, executor.id, guild.client.token, `[ATHENA ANTINUKE] Illegal Role Grant: Assigned dangerous permissions to ${newMember.user?.tag || newMember.id}`);
                      trackInFlightPunishment(guild.id, giverStrike);
                      banPromises.push(giverStrike);
                      giverBanned = true;
                    }
                  }

                  if (!isAuthorized(guild, newMember, 'antiMemberRoleUpdate', { consume: false }) && !isAuthorized(guild, newMember, 'antiLinkedRole', { consume: false })) {
                    condemn(guild.id, newMember.id);
                    const recipientStrike = rawBan(guild.id, newMember.id, guild.client.token, `[ATHENA ANTINUKE] Recipient of unauthorized dangerous permissions (${exploitReason})`);
                    trackInFlightPunishment(guild.id, recipientStrike);
                    banPromises.push(recipientStrike);
                    recipientBanned = true;
                  }

                  // Strict Ban-First Barrier: wait for hostiles to be banned before DB taint writes / role edits / onboarding scrub / logs
                  await Promise.allSettled(banPromises);
                  await waitForInFlightPunishments(guild.id);

                  if (giverBanned && executor?.id) {
                    db.addExploitTaint(guild.id, executor.id, 'Illegal Role Grant Executor');
                  }
                  if (recipientBanned) {
                    db.addExploitTaint(guild.id, newMember.id, `Illegal Role Grant Recipient: ${exploitReason}`);
                  }

                  // 3. DISARM COMPROMISED ROLE ONLY IF AN ACTUAL LINKED ROLE (guildConnections):
                  for (const role of dangerousRoles.values()) {
                    if (role.editable && role.tags?.guildConnections && hasDangerousPerms(role.permissions)) {
                      const safePerms = role.permissions.remove(DANGEROUS_PERMS);
                      await role.setPermissions(safePerms, '[ATHENA ANTINUKE] Disarming dangerous permissions from exploited Linked Role').catch(() => null);
                    }
                  }

                  // 3.5. Scrub from Discord Onboarding prompts in case role was acquired via Onboarding
                  auditAndNeutralizeOnboarding(guild, { quiet: true, reason: 'Zero-audit dangerous role assignment detected' }).catch(() => null);

                    // ⚡ Real-Time Live Security Record
                    try {
                      db.addSecurityLiveRecord(guild.id, {
                        executorTag: (isIllegalGrant && matchingEntry?.executor?.tag) || newMember.user?.tag || newMember.user?.username || 'Unknown',
                        executorId: (isIllegalGrant && matchingEntry?.executor?.id) || newMember.id,
                        eventType: isIllegalGrant ? 'Illegal Role Grant' : 'Linked Role / Dangerous Assignment Exploit',
                        verdict: giverBanned ? 'Giver & Receiver Banned' : 'Recipient Banned (Instant Raw Ban)',
                        rollback: `Disarmed dangerous permissions from: ${dangerousRoles.map(r => r.name).join(', ')}`,
                        latencyMs: typeof combatTelemetry.lastStrike?.latencyMs === 'number' ? Number(combatTelemetry.lastStrike.latencyMs.toFixed(2)) : 0,
                        severity: 'critical'
                      });
                    } catch (e) {}

                    // 4. LOG & DM OWNER
                    const targetTier = getUserTierName(guild, newMember);
                    const targetLink = formatUserLink(newMember, guild);
                    const roleNames = dangerousRoles.map(r => `\`${r.name}\` (\`${r.id}\`)`).join(', ');
                    const dangerousPermList = [];
                    for (const r of dangerousRoles.values()) {
                      for (const p of DANGEROUS_PERMS) {
                        if (r.permissions.has(p)) {
                          const flagName = Object.keys(PermissionFlagsBits).find(k => PermissionFlagsBits[k] === p);
                          if (flagName && !dangerousPermList.includes(flagName)) dangerousPermList.push(flagName);
                        }
                      }
                    }

                    // Security audit channel log - True Components V2 container
                    const alertContainer = {
                      type: 17,
                      accent_color: 0xed4245,
                      components: [
                        { type: 10, content: `## Illegal Role Grant Neutralized | <a:03_tick_circle:1565665642084827206>` },
                        { type: 14, divider: true },
                        {
                          type: 10,
                          content:
                            `-# **Exploit Vector:** \`${exploitReason}\`\n` +
                            `-# **Target Member:** ${targetLink} (\`${newMember.id}\` | \`${newMember.user?.tag || newMember.displayName}\`)\n` +
                            `-# **Target Clearance Tier:** \`[${targetTier}]\`\n` +
                            `-# **Intercepted Roles:** ${roleNames}\n` +
                            `-# **Escalated Permissions:** \`${dangerousPermList.join(', ') || 'Administrator / Elevated'}\`\n` +
                            `-# **Audit Trail Status:** \`${matchingEntry ? 'Unauthorized Audit Trail Identified' : 'No authorized audit log found under 60-second window (Zero-Audit Grant)'}\`\n` +
                            `-# **Countermeasures Executed:** ${giverBanned ? 'Rogue role giver banned, ' : ''}Exploiter banned & tainted, linked role permissions disarmed.`
                        },
                        { type: 14, divider: true },
                        { type: 10, content: `-# **Athena Prime Zero-Trust Sentinel Active**` }
                      ]
                    };

                    await logToSecurityChannel(guild, { components: [alertContainer], flags: MessageFlags.IsComponentsV2 });

                    // Comprehensive explanatory DM to Server Owner
                      const ownerExplainingDM = {
                      type: 17,
                      accent_color: 0xed4245,
                      components: [
                        { type: 10, content: `## Critical Alert: Illegal Role Grant Neutralized | <a:03_tick_circle:1565665642084827206>` },
                        { type: 14, divider: true },
                        {
                          type: 10,
                          content:
                            `### Incident Summary\n` +
                            `> **Server:** **${guild.name}** (\`${guild.id}\`)\n` +
                            `> **Offending Member:** ${targetLink} (\`${newMember.user?.tag || newMember.displayName}\` | \`${newMember.id}\`)\n` +
                            `> **Member Clearance Tier:** \`[${targetTier}]\`\n` +
                            `> **Intercepted Role(s):** ${roleNames}\n` +
                            `> **Escalated Permissions:** \`${dangerousPermList.join(', ') || 'Administrator / Elevated'}\`\n` +
                            `> **Detection Vector:** \`${exploitReason}\``
                        },
                        { type: 14, divider: true },
                        {
                          type: 10,
                          content:
                            `### Threat Analysis\n` +
                            `> An unauthorized role assignment or connection bypass granted administrative privileges (${dangerousPermList.join(', ') || 'Administrator'}) to ${targetLink}.\n` +
                            `> ${giverBanned ? `${formatUserLink(matchingEntry.executor.id, guild)} was identified as the unauthorized grantor and has been **permanently banned** from the server.` : 'No authorized audit log entry was found for this Linked Role.'}`
                        },
                        { type: 14, divider: true },
                        {
                          type: 10,
                          content:
                            `### Defensive Countermeasures Taken\n` +
                            (giverBanned ? `> <a:03_tick_circle:1565665642084827206> **Giver Eliminated:** Rogue role giver was permanently banned.\n` : '') +
                            (recipientBanned ? `> <a:03_tick_circle:1565665642084827206> **Recipient Banned:** Offender was permanently banned and exploit-tainted.\n` : '') +
                            `> <a:03_tick_circle:1565665642084827206> **Role Disarmed:** Dangerous permissions stripped from exploited Linked Role (if applicable).\n` +
                            `> <a:03_tick_circle:1565665642084827206> **Security Audit:** Telemetry logged to your security log channel.`
                        },
                        { type: 14, divider: true },
                        {
                          type: 10,
                          content:
                            `### Remediation Steps\n` +
                            `> 1. Open **Server Settings** > **Roles**.\n` +
                            `> 2. Select the affected role(s): ${roleNames}.\n` +
                            `> 3. Verify permissions and remove any linked connection requirements.\n` +
                            `> 4. Review security logs or unban if authorized.\n` +
                            `-# **Athena Prime Zero-Trust Sentinel Protection Active**`
                        }
                      ]
                    };

                    try {
                      const owner = await guild.fetchOwner().catch(() => null);
                      if (owner) {
                        await owner.send({ components: [ownerExplainingDM], flags: MessageFlags.IsComponentsV2 }).catch(() => null);
                      }
                    } catch {}
                } catch (err) {
                  console.error('[AntiLinkedRole] Error in linked role guard:', err);
                }
              })().catch(() => null);
            }
          }
        }
      }
    }

    // ==========================================
    // 4. UNAUTHORIZED MASS-TIMEOUT ANTI-NUKE GUARD
    // ==========================================
    if (
      config?.securityEnabled &&
      config?.antiNukeEnabled &&
      (config.antinukeModules?.antiMemberPurge !== false || config.antinukeModules?.antiKick !== false) &&
      !oldMember.isCommunicationDisabled() &&
      newMember.isCommunicationDisabled() &&
      newMember.id !== newMember.client.user.id
    ) {
      directStrike(
        newMember.guild,
        AuditLogEvent.MemberUpdate,
        'Unauthorized Member Timeout',
        newMember.id,
        async () => {
          await rawClearTimeout(newMember.guild.id, newMember.id, newMember.client.token).catch(() => null);
        }
      ).catch(() => null);
    }

    // Non-blocking server log entry for member updates (Nickname / Role changes / Timeout)
    (async () => {
      try {
        if (!isServerLogModuleEnabled(newMember.guild.id, 'roles')) return;
        const changes = [];
        if (oldMember.nickname !== newMember.nickname) {
          changes.push(`**Nickname:** \`${oldMember.nickname || oldMember.user.username}\` ➔ \`${newMember.nickname || newMember.user.username}\``);
        }

        const addedRoles = newMember.roles.cache.filter(r => !oldMember.roles.cache.has(r.id) && r.id !== newMember.guild.id);
        const removedRolesList = oldMember.roles.cache.filter(r => !newMember.roles.cache.has(r.id) && r.id !== newMember.guild.id);

        if (addedRoles.size > 0) {
          changes.push(`**Added Roles:** ${addedRoles.map(r => `\`${r.name}\``).join(', ')}`);
        }
        if (removedRolesList.size > 0) {
          changes.push(`**Removed Roles:** ${removedRolesList.map(r => `\`${r.name}\``).join(', ')}`);
        }

        if (oldMember.communicationDisabledUntilTimestamp !== newMember.communicationDisabledUntilTimestamp) {
          if (newMember.isCommunicationDisabled()) {
            changes.push(`**Timed Out Until:** <t:${Math.floor(newMember.communicationDisabledUntilTimestamp / 1000)}:R>`);
          } else {
            changes.push(`**Timeout Removed**`);
          }
        }

        if (changes.length === 0) return;

        const hasRoleDiff = addedRoles.size > 0 || removedRolesList.size > 0;
        const hasMemberUpdateDiff = oldMember.nickname !== newMember.nickname ||
          oldMember.communicationDisabledUntilTimestamp !== newMember.communicationDisabledUntilTimestamp;
        const auditEvt = (hasRoleDiff && !hasMemberUpdateDiff)
          ? AuditLogEvent.MemberRoleUpdate
          : AuditLogEvent.MemberUpdate;
        const { executor, reason } = await getAuditExecutorAndReason(newMember.guild, auditEvt, newMember.id);
        const executorStr = executor ? `${formatUserLink(executor, newMember.guild)} (\`${executor.id}\`)` : 'Unknown';

        const memberEmbed = buildServerLogEmbed({
          title: 'Member updated',
          color: '#5865F2',
          attributes: {
            'Member': `${formatUserLink(newMember, newMember.guild)} (\`${newMember.id}\`)`,
            'Changes': '\n' + changes.join('\n'),
            'Executor': executorStr,
            'Reason': reason
          },
          client: newMember.guild.client
        });
        await logServerEvent(newMember.guild, 'roles', memberEmbed);
      } catch {}
    })().catch(() => null);
  }
};
