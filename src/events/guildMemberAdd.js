import db from '../database.js';
import statsDB from '../statsDB.js';
import embed from '../embed.js';
import cv2 from '../cv2.js';
import { executeQuarantine } from '../commands/security.js';
import { PermissionFlagsBits, Routes, MessageFlags } from 'discord.js';
import { logToSecurityChannel, getOrCreateQuarantineRole, getOrCreateQuarantineChannel, isBotOwnerSync, getUserTierName, cleanDisplayName, getSafeUserAvatar, getSafeGuildIcon, formatUserLink, sendGuildMemberDM } from '../utils/helpers.js';
import { sendWelcomeMessage } from '../commands/welcome.js';
import { hasDangerousPerms, DANGEROUS_PERMS, isBotAuthorized, isAuthorized, rawBan, condemn, isCondemned, setGuildUnderAttack, trackInFlightPunishment, waitForInFlightPunishments, resolveBotInviter, combatTelemetry, isRestorationHandled } from '../utils/antinuke.js';
import { logServerEvent, resolveServerLogChannelId } from '../utils/serverLogger.js';
import { auditAndNeutralizeOnboarding } from '../utils/onboardingGuard.js';
import { auditBotHierarchyExposure } from '../utils/antiStrip.js';

// Tracks join velocity timestamps per guild for automated anti-raid shield
const guildJoinTracker = new Map(); // guildId -> Array<number>

// Periodic cleanup for guild join tracker (Prevents memory leaks in inactive guilds)
setInterval(() => {
  const now = Date.now();
  for (const [gid, timestamps] of guildJoinTracker.entries()) {
    if (!timestamps || timestamps.length === 0 || now - timestamps[timestamps.length - 1] > 30000) {
      guildJoinTracker.delete(gid);
    }
  }
}, 60_000).unref();

export default {
  name: 'guildMemberAdd',
  async execute(member) {
    const guild = member.guild;
    const userId = member.id;
    const config = db.getGuildConfig(guild.id);

    // ==========================================
    // 0. BOT ADD GUARD � 1ms DIRECT STRIKE
    // ==========================================
    // ==========================================
    // 0. BOT ADD GUARD — STRICT SERVER OWNER EXCLUSIVE
    // Only the Server Owner can add bots inside a server.
    // ==========================================
    const assignBotAutorolesIfConfigured = async () => {
      const botRoleIds = Array.isArray(config.autoroleBot) ? config.autoroleBot : (config.autoroleBot ? [config.autoroleBot] : []);
      if (botRoleIds.length === 0) return;
      const rolesToAdd = [];
      for (const roleId of botRoleIds) {
        const role = guild.roles.cache.get(roleId) || await guild.roles.fetch(roleId).catch(() => null);
        if (role && role.editable) rolesToAdd.push(role);
      }
      if (rolesToAdd.length > 0) {
        await member.roles.add(rolesToAdd, 'Athena Prime: Bot AutoRole').catch(() => null);
      }
    };

    if (member.user.bot) {
      if ((config.securityEnabled && config.antiNukeEnabled) && config.antinukeModules?.antiBotAdd !== false) {
        // If bot is already explicitly in !botwhitelist (Server Owner pre-approved), permit entry immediately
        if (isBotAuthorized(guild, member.id)) {
          await assignBotAutorolesIfConfigured();
          const myHighest = guild.members.me?.roles?.highest?.position ?? 0;
          if ((member.roles?.highest?.position ?? 0) >= myHighest) {
            auditBotHierarchyExposure(guild, { forceAlert: true, reason: `Whitelisted Bot Joined Above/Equal Athena (${member.user.tag})` }).catch(() => null);
          }
          return;
        }

        // If Wiretap already condemned & queued rawBan for this bot at 0ms, avoid duplicate REST ban on the bot
        const botAlreadyCondemned = isCondemned(guild.id, member.id);

        // Resolve who invited/added this bot
        const inviterId = await resolveBotInviter(guild, member.id);
        const isAddedByOwner = inviterId && (inviterId === guild.ownerId || isBotOwnerSync(inviterId));

        if (isAddedByOwner) {
          // Authorized addition by Server Owner / Bot Owner! Stays ZERO-IMMUNITY (monitored 24/7 by Wiretap)
          console.log(`[AntiNuke] Bot ${member.id} was added by Owner (${inviterId}) with ZERO immunity (Not Whitelisted).`);
          logToSecurityChannel(guild, cv2.info(
            'Bot Added by Owner (Monitored) | <a:uptime:1552608831060844575>',
            `Owner ${formatUserLink(inviterId, guild)} added bot ${formatUserLink(member.id, guild)} (\`${member.id}\`) to the server.\n\n` +
            `<a:target_blink:1565667466984554588> **Anti-Nuke Immunity:** \`Not Whitelisted (Zero Immunity)\`\n` +
            `<a:target_blink:1565667466984554588> If this bot attempts ANY destructive action (even 1 delete/ban/create/webhook/timeout), Athena will execute an instant single-shot **Raw Ban** before its 2nd action.\n` +
            `<a:target_blink:1565667466984554588> To grant full Anti-Nuke immunity, run \`!botwhitelist add ${member.id}\`.`
          )).catch(() => null);
          await assignBotAutorolesIfConfigured();
          const myHighest = guild.members.me?.roles?.highest?.position ?? 0;
          if ((member.roles?.highest?.position ?? 0) >= myHighest) {
            auditBotHierarchyExposure(guild, { forceAlert: true, reason: `Owner-Added Bot Positioned Above/Equal Athena (${member.user.tag})` }).catch(() => null);
          }
          return;
        }

        // UNAUTHORIZED BOT ADDITION: Added by a non-owner user!
        condemn(guild.id, member.id);
        setGuildUnderAttack(guild.id, inviterId || member.id, 60_000);

        // 1 & 2. Phase 1: Raw Ban rogue bot FIRST (+ ban non-ExtraOwner unauthorized inviter)
        if (!botAlreadyCondemned) {
          console.warn(`[AntiNuke] UNAUTHORIZED bot ${member.id} added by non-owner ${inviterId || 'unknown'}. Vaporizing bot!`);
          const botBanPromise = rawBan(guild.id, member.id, guild.client.token, '[ATHENA ANTINUKE] Unauthorized Bot Addition: Only Server Owner & Bot Owner can add bots', { actionType: 'BOT_ADD_JOIN' });
          trackInFlightPunishment(guild.id, botBanPromise);
        }

        if (inviterId && inviterId !== guild.ownerId && !isBotOwnerSync(inviterId) && !isCondemned(guild.id, inviterId)) {
          condemn(guild.id, inviterId, { allowExtraOwner: true });
          const invBanPromise = rawBan(guild.id, inviterId, guild.client.token, `[ATHENA ANTINUKE] Unauthorized Bot Addition: Added rogue bot (${member.id})`, { actionType: 'BOT_ADD_INVITER' });
          trackInFlightPunishment(guild.id, invBanPromise);
        }

        // Wait until BOTH hostile bans settle over the wire before disk taint save / logging / DMing (Ban-First guarantee)
        await waitForInFlightPunishments(guild.id);
        if (inviterId && inviterId !== guild.ownerId && !isBotOwnerSync(inviterId)) {
          db.addExploitTaint(guild.id, inviterId, `Invited unauthorized bot (${member.id}) into server`);
        }
        if (botAlreadyCondemned) return;

        // 3. Log to security channel and DM Server Owner
        const inviterText = inviterId ? formatUserLink(inviterId, guild) : '`Unknown / Hidden OAuth2`';
        const alertMsg = cv2.danger(
          'Unauthorized Bot Addition Neutralized | <a:04_cross_circle:1565665644806934639>',
          `A non-owner user attempted to add a bot into the server. **Only the Server Owner is permitted to add bots.**\n\n` +
          `<a:target_blink:1565667466984554588> **Rogue Bot:** ${formatUserLink(member.id, guild)} (\`${member.id}\`) — **BANNED**\n` +
          `<a:target_blink:1565667466984554588> **Unauthorized Inviter:** ${inviterText} — **${inviterId ? 'BANNED' : 'INVESTIGATING'}**\n` +
          `<a:target_blink:1565667466984554588> **Policy:** Strict Server Owner Exclusive Bot Addition Enforced.`
        );
        logToSecurityChannel(guild, alertMsg).catch(() => null);
        sendGuildMemberDM(guild, guild.ownerId, alertMsg).catch(() => null);
        try {
          db.addSecurityLiveRecord(guild.id, {
            executorTag: inviterId || member.id,
            executorId: inviterId || member.id,
            eventType: 'Unauthorized Bot Addition',
            verdict: 'Bot & Inviter Raw Banned',
            rollback: 'Rogue bot and inviter eliminated on join',
            latencyMs: typeof combatTelemetry.lastStrike?.latencyMs === 'number' ? Number(combatTelemetry.lastStrike.latencyMs.toFixed(2)) : 0,
            severity: 'critical'
          });
        } catch {}
      } else {
        await assignBotAutorolesIfConfigured();
      }
      return;
    }

    // ==========================================
    // 0.5. PRE-ASSIGNED DANGEROUS ROLE GUARD (ONBOARDING / PRE-LINKED)
    // ==========================================
    const joinMods = config.antinukeModules || {};
    const checkJoinDanger = joinMods.antiMemberRoleUpdate !== false;
    const checkJoinLinked = joinMods.antiLinkedRole !== false;
    if (config.securityEnabled && config.antiNukeEnabled && (checkJoinDanger || checkJoinLinked) && !member.user.bot && member.id !== guild.ownerId) {
      const isOwner = isBotOwnerSync(member.id);
      const isExtra = db.isExtraOwner(guild.id, member.id);
      if (!isOwner && !isExtra) {
        const authRoles = db.getAuthRoles(guild.id);
        const dangerousJoinRoles = member.roles.cache.filter(r => {
          if (r.id === guild.id) return false;
          const isLinked = Boolean(r.tags?.guildConnections);
          const isDangerous = hasDangerousPerms(r.permissions) || (authRoles?.admin && authRoles.admin.includes(r.id));
          if (!isDangerous && !isLinked) return false;
          return (checkJoinDanger && isDangerous) || (checkJoinLinked && isLinked);
        });

        const hasLinkedJoinRole = dangerousJoinRoles.some(r => Boolean(r.tags?.guildConnections));
        const hasNonLinkedJoinRole = dangerousJoinRoles.some(r => !r.tags?.guildConnections);
        const needDangerCheck = checkJoinDanger && (hasNonLinkedJoinRole || !checkJoinLinked);
        const needLinkedCheck = checkJoinLinked && hasLinkedJoinRole;
        const isRoleWhitelisted = dangerousJoinRoles.size > 0 && (
          (!needDangerCheck || isAuthorized(guild, member, 'antiMemberRoleUpdate', { consume: false })) &&
          (!needLinkedCheck || isAuthorized(guild, member, 'antiLinkedRole', { consume: false }))
        );

        if (dangerousJoinRoles.size > 0 && !isRoleWhitelisted) {
          // 1. Instant Direct Raw Ban (tracked): Sub-10ms permanent eviction without disk/role-strip delay
          condemn(guild.id, member.id);
          setGuildUnderAttack(guild.id, member.id, 60_000);
          const memberBanPromise = rawBan(guild.id, member.id, guild.client.token, '[ATHENA ANTINUKE] Joined with unauthorized dangerous/administrative permissions (Linked Role / Onboarding bypass)', { actionType: 'DANGEROUS_JOIN' }).catch(() => null);
          trackInFlightPunishment(guild.id, memberBanPromise);
          await memberBanPromise;

          // 2. TRACE & BAN THE INVITER WHO CREATED/GAVE THIS DANGEROUS INVITE
          let inviterId = null;
          let rogueInviteCode = null;
          let inviteToDelete = null;
          let rawInviteCodeToDelete = null;

          try {
            const rawInvites = await guild.client.rest.get(Routes.guildInvites(guild.id)).catch(() => null);
            if (Array.isArray(rawInvites)) {
              for (const inv of rawInvites) {
                const invRoleIds = [
                  ...(Array.isArray(inv.role_ids) ? inv.role_ids : []),
                  ...(Array.isArray(inv.roles) ? inv.roles.map(r => r.id || r) : []),
                  inv.target_role?.id,
                  inv.target_role_id
                ].filter(Boolean);

                const hasMatch = invRoleIds.some(rid => dangerousJoinRoles.has(rid));
                if (hasMatch) {
                  rogueInviteCode = inv.code;
                  inviterId = inv.inviter?.id || inv.inviter_id;
                  rawInviteCodeToDelete = inv.code;
                  break;
                }
              }
            }

            // Fallback: check which invite incremented in uses
            if (!inviterId) {
              const newInvites = await guild.invites.fetch().catch(() => new Map());
              const oldInvites = member.client.invites?.get(guild.id) || new Map();
              for (const [code, inv] of newInvites) {
                const prevUses = oldInvites.get(code) || 0;
                if (inv.uses > prevUses) {
                  inviterId = inv.inviter?.id;
                  rogueInviteCode = code;
                  inviteToDelete = inv;
                  break;
                }
              }
            }
          } catch (e) {
            console.error('[AntiNuke] Failed to trace rogue invite:', e);
          }

          const isInviterWhitelisted = inviterId
            ? (() => {
                const invMem = guild.members.cache.get(inviterId) || { id: inviterId };
                return inviterId === guild.ownerId || isBotOwnerSync(inviterId) || db.isExtraOwner(guild.id, inviterId) || isAuthorized(guild, invMem, 'antiInvite', { consume: false });
              })()
            : true;

          if (inviterId && !isInviterWhitelisted) {
            // DIRECT BAN the inviter FIRST (tracked in inFlightPunishments)
            condemn(guild.id, inviterId);
            setGuildUnderAttack(guild.id, inviterId, 60_000);
            const inviterBanPromise = rawBan(guild.id, inviterId, guild.client.token, `[ATHENA ANTINUKE] Rogue Administrative Invite Creator (${rogueInviteCode || 'unknown'})`, { actionType: 'DANGEROUS_JOIN_INVITER' }).catch(() => null);
            trackInFlightPunishment(guild.id, inviterBanPromise);
          }

          // Strict Ban-First Barrier: ensure BOTH member & inviter bans settle BEFORE disk taint writes / invite / role / onboarding cleanup
          await waitForInFlightPunishments(guild.id);
          db.addExploitTaint(guild.id, member.id, 'Joined server with pre-assigned administrative role');
          if (inviterId && !isInviterWhitelisted) {
            db.addExploitTaint(guild.id, inviterId, `Created rogue administrative invite link (${rogueInviteCode || 'unknown'}) that granted administrative roles to joiners`);
          }

          if (rawInviteCodeToDelete) {
            await guild.client.rest.delete(Routes.invite(rawInviteCodeToDelete), {
              reason: '[ATHENA ANTINUKE] Rogue invite with dangerous roles destroyed upon member join'
            }).catch(() => null);
          } else if (inviteToDelete) {
            await inviteToDelete.delete('[ATHENA ANTINUKE] Rogue invite used to grant dangerous roles').catch(() => null);
          }

          // 3. Disarm dangerous permissions from the roles themselves ONLY if actual Linked Role (guildConnections)
          for (const role of dangerousJoinRoles.values()) {
            if (role.editable && role.tags?.guildConnections && hasDangerousPerms(role.permissions)) {
              const safePerms = role.permissions.remove(DANGEROUS_PERMS);
              await role.setPermissions(safePerms, '[ATHENA ANTINUKE] Disarming dangerous permissions from join-exploited role').catch(() => null);
            }
          }

          // 3.5. Scrub from Discord Onboarding prompts so future joiners cannot acquire it
          auditAndNeutralizeOnboarding(guild, { quiet: true, reason: 'Join-time dangerous role detected' }).catch(() => null);

          // 4. Log to Security Channel & DM Server Owner with full explanation
          const targetTier = getUserTierName(guild, member);
          const roleNames = dangerousJoinRoles.map(r => `\`${r.name}\` (\`${r.id}\`)`).join(', ');
          const dangerousPermList = [];
          for (const r of dangerousJoinRoles.values()) {
            for (const p of DANGEROUS_PERMS) {
              if (r.permissions.has(p)) {
                const flagName = Object.keys(PermissionFlagsBits).find(k => PermissionFlagsBits[k] === p);
                if (flagName && !dangerousPermList.includes(flagName)) dangerousPermList.push(flagName);
              }
            }
          }

          const inviterMember = inviterId ? (guild.members.cache.get(inviterId) || await guild.members.fetch(inviterId).catch(() => null)) : null;
          const inviterStr = inviterMember
            ? `${formatUserLink(inviterMember, guild)} (\`${inviterMember.id}\` | \`${inviterMember.user.tag}\`)`
            : (inviterId ? `${formatUserLink(inviterId, guild)} (\`${inviterId}\`)` : 'Unknown / Zero-Audit');

          const alertContainer = {
            type: 17,
            components: [
              { type: 10, content: `## Join-Time Dangerous Role Exploit Neutralized | <a:03_tick_circle:1565665642084827206>` },
              { type: 14, divider: true },
              {
                type: 10,
                content:
                  `-# **Exploit Vector:** \`Role-Based Server Invite Link Backdoor / Onboarding Bypass\`\n` +
                  `-# **Target Member:** ${formatUserLink(member, guild)} (\`${member.id}\` | \`${member.user.tag}\`)\n` +
                  `-# **Invite Creator (Giver):** ${inviterStr}\n` +
                  `-# **Target Clearance Tier:** \`[${targetTier}]\`\n` +
                  `-# **Intercepted Roles:** ${roleNames}\n` +
                  `-# **Escalated Permissions:** \`${dangerousPermList.join(', ') || 'Administrator / Elevated'}\`\n` +
                  `-# **Audit Trail Status:** \`Role pre-assigned upon guild entry without authorized moderator command\`\n` +
                  `-# **Countermeasures Executed:** Dangerous roles stripped, joiner quarantined, invite creator quarantined & all roles stripped, invite destroyed, both added to permanent exploit taint list.`
              },
              { type: 14, divider: true },
              { type: 10, content: `-# **Athena Prime Zero-Trust Sentinel Active**` }
            ]
          };
          await logToSecurityChannel(guild, { components: [alertContainer], flags: MessageFlags.IsComponentsV2 });

          const ownerExplainingDM = {
            type: 17,
            components: [
              { type: 10, content: `## Critical Alert: Join-Time Dangerous Role Exploit Neutralized | <a:03_tick_circle:1565665642084827206>` },
              { type: 14, divider: true },
              {
                type: 10,
                content:
                  `### Incident Summary\n` +
                  `> **Server:** **${guild.name}** (\`${guild.id}\`)\n` +
                  `> **Offending Member:** ${formatUserLink(member, guild)} (\`${member.user.tag}\` | \`${member.id}\`)\n` +
                  `> **Member Clearance Tier:** \`[${targetTier}]\`\n` +
                  `> **Intercepted Role(s):** ${roleNames}\n` +
                  `> **Escalated Permissions:** \`${dangerousPermList.join(', ') || 'Administrator / Elevated'}\`\n` +
                  `> **Detection Vector:** \`Member joined with pre-assigned dangerous roles via Role-Based Invite Link, Linked Role connection, or Onboarding\``
              },
              { type: 14, divider: true },
              {
                type: 10,
                content:
                  `### How Does This Exploit Work?\n` +
                  `> **What are Role-Based Invites & Linked Roles?** Discord allows server invites and third-party connections to automatically award roles upon server entry. If an invite link or connection is configured with administrative roles (${roleNames}), Discord awards that role immediately upon joining with **zero audit logs**.\n` +
                  `>\n` +
                  `> **The Join Backdoor:** Rogue setups or compromised staff can generate invite links attached to \`Admin\` roles, allowing anyone who clicks the link to enter the server with full Administrator authority.\n` +
                  `>\n` +
                  `> **Athena Detection:** Athena intercepted ${formatUserLink(member, guild)} entering the server with elevated privileges (${dangerousPermList.join(', ') || 'Administrator'}) and took immediate protective action.`
              },
              { type: 14, divider: true },
              {
                type: 10,
                content:
                  `### Defensive Countermeasures Taken\n` +
                  `> <a:03_tick_circle:1565665642084827206> **Roles Revoked:** Dangerous roles stripped from member immediately upon joining.\n` +
                  `> <a:03_tick_circle:1565665642084827206> **Role Disarmed:** Dangerous permissions stripped from the role itself.\n` +
                  `> <a:03_tick_circle:1565665642084827206> **Member Quarantined:** Offender isolated from all channels pending review.\n` +
                  `> <a:03_tick_circle:1565665642084827206> **Security Audit:** Telemetry logged to your security audit channel.`
              },
              { type: 14, divider: true },
              {
                type: 10,
                content:
                  `### Required Owner Remediation Steps\n` +
                  `> 1. Open **Server Settings** > **Roles**.\n` +
                  `> 2. Select the affected role(s): ${roleNames}.\n` +
                  `> 3. Click the **Links** tab at the top.\n` +
                  `> 4. **Delete / Remove all Connection Requirements** on this role.\n` +
                  `> 5. **Best Practice:** Never put Linked Role connection requirements on roles with administrative, management, or moderation permissions.\n` +
                  `> 6. Check the quarantined user in your quarantine channel or via \`!quarantine\`.\n` +
                  `-# **Athena Prime Zero-Trust Sentinel Protection Active**`
              }
            ]
          };

          try {
            const owner = await guild.fetchOwner().catch(() => null);
            if (owner) {
              await owner.send({ components: [ownerExplainingDM], flags: 32768 }).catch(() => null);
            }
          } catch {}
        }
      }
    }

    // ==========================================
    // 0.8. GATEKEEPER PERIMETER GATING (ACCOUNT AGE & AVATAR)
    // ==========================================
    if (!member.user.bot && member.id !== guild.ownerId && !isBotOwnerSync(member.id) && !db.isExtraOwner(guild.id, member.id)) {
      try {
        const { evaluateIncomingMember } = await import('../commands/gatekeeper.js');
        const gkResult = await evaluateIncomingMember(member);
        if (!gkResult.passed) {
          return;
        }
      } catch (err) {
        console.error('[Gatekeeper] Evaluation error:', err);
      }
    }

    // ==========================================
    // 1. QUARANTINE BYPASS PROTECTION
    // ==========================================
    const quarantineRecord = db.getQuarantine(guild.id, userId);

    if (quarantineRecord) {
      try {
        const role = await getOrCreateQuarantineRole(guild);
        const channel = await getOrCreateQuarantineChannel(guild, role);

        if (role) {
          // Immediately re-apply quarantine isolation
          await member.roles.set([role.id], 'Bypass containment: Member re-joined while under active quarantine.');

          // DM alert
          const bypassDM = embed.danger(
            'Quarantine Bypass Containment',
            `You tried to rejoin **${guild.name}** while your quarantine isolation was still active. Access has been re-restricted.`,
            [{ name: 'Reason', value: 'Quarantine bypass attempt detected.' }]
          );
          await member.send({ embeds: [bypassDM] }).catch(() => null);

          // Alert channel
          if (channel) {
            await channel.send({
              content: `${member}`,
              embeds: [embed.danger('Bypass Contained', `User **${member.user.tag}** has re-joined the server. Active quarantine has been re-applied instantly.`)]
            }).catch(() => null);
          }

          // Log security
          logToSecurityChannel(guild, embed.log(
            'Quarantine Bypass Contained',
            `User tried to leave and rejoin to escape quarantine.`,
            [
              { name: 'Target', value: `${member.user.tag} (${userId})`, inline: true },
              { name: 'Original Reason', value: quarantineRecord.reason }
            ],
            'danger'
          ));
        }
      } catch (error) {
        console.error('Failed to contain quarantine bypass:', error);
      }
      return; // Stop processing further checks
    }

    // ==========================================
    // 1.5. JOIN-VELOCITY ANTI-RAID AUTO-SHIELD
    // ==========================================
    if (config.raidAutoShield && !config.raidMode) {
      const now = Date.now();
      const windowMs = config.raidJoinWindowMs || 5000;
      const threshold = config.raidJoinThreshold || 8;

      const timestamps = (guildJoinTracker.get(guild.id) || []).filter(t => now - t < windowMs);
      timestamps.push(now);
      guildJoinTracker.set(guild.id, timestamps);

      if (timestamps.length >= threshold) {
        // Automatically engage Raid Mode and elevate verification level
        db.updateGuildConfig(guild.id, {
          raidMode: true,
          preRaidVerificationLevel: guild.verificationLevel
        });

        // Elevate verification level to 4 (VERY_HIGH / Phone verified)
        try {
          await guild.setVerificationLevel(4, '[ATHENA AUTO-SHIELD] Join-Velocity Burst Raid Detected — Emergency Phone Verification Enforced');
        } catch (e) {
          console.error('[Anti-Raid] Failed to elevate verification level:', e.message);
        }

        const alertContainer = {
          type: 17,
          components: [
            { type: 10, content: `## Join-Velocity Anti-Raid Shield Engaged | <a:03_tick_circle:1565665642084827206>` },
            { type: 14, divider: true },
            {
              type: 10,
              content:
                `-# **Threat Vector:** \`Rapid Mass-Join Velocity Flood (Token Raid Attack)\`\n` +
                `-# **Detected Velocity:** \`${timestamps.length}\` accounts joined within \`${Math.round(windowMs / 1000)}s\` (Threshold: \`${threshold}\`)\n` +
                `-# **Defensive Action 1:** \`Verification Level elevated to VERY HIGH (Phone Required)\`\n` +
                `-# **Defensive Action 2:** \`Server Raid Mode ENGAGED — Incoming members auto-quarantined\`\n` +
                `-# **Resolution:** Once the raid subsides, execute \`!raidmode off\` to restore verification level and release accounts.`
            },
            { type: 14, divider: true },
            { type: 10, content: `-# **Athena Prime Automated Defense Active**` }
          ]
        };

        logToSecurityChannel(guild, { components: [alertContainer], flags: MessageFlags.IsComponentsV2 }).catch(() => null);

        guild.fetchOwner().then(owner => {
          if (owner) {
            owner.send({ components: [alertContainer], flags: MessageFlags.IsComponentsV2 }).catch(() => null);
          }
        }).catch(() => null);
      }
    }

    // ==========================================
    // 2. RAIDMODE ACTIVE ENFORCEMENT
    // ==========================================
    const isRaidModeActive = Boolean(config.raidMode || db.getGuildConfig(guild.id)?.raidMode);
    if (isRaidModeActive && !isBotOwnerSync(member.id) && !db.isExtraOwner(guild.id, member.id)) {
      const reason = 'Automated Anti-Raid: Guild is currently under Lockdown / Raid Mode.';
      await executeQuarantine(guild, member, guild.members.me, reason);
      
      const raidLogContainer = {
        type: 17,
        components: [
          { type: 10, content: `## Anti-Raid Quarantine Applied | <a:03_tick_circle:1565665642084827206>` },
          { type: 14, divider: true },
          {
            type: 10,
            content:
              `-# **Target Account:** ${member} (\`${member.user.tag}\` | \`${userId}\`)\n` +
              `-# **Account Created:** <t:${Math.floor(member.user.createdTimestamp / 1000)}:R>\n` +
              `-# **Isolation Reason:** \`Account quarantined automatically during active Raid Mode\``
          },
          { type: 14, divider: true },
          { type: 10, content: `-# **Athena Prime Anti-Raid Sentinel Active**` }
        ]
      };

      logToSecurityChannel(guild, { components: [raidLogContainer], flags: MessageFlags.IsComponentsV2 }).catch(() => null);
      return; // Stop further checks if quarantined
    }

    // ==========================================
    // 3. AUTOMATED NICKNAME ON JOIN
    // ==========================================
    if (config.autonick && config.autonick.enabled) {
      const { applyAutonick } = await import('../utils/helpers.js');
      await applyAutonick(member, config.autonick);
    }

    // ==========================================
    // 4. AUTOROLE
    // ==========================================
    const botRoleIds = Array.isArray(config.autoroleBot) ? config.autoroleBot : (config.autoroleBot ? [config.autoroleBot] : []);
    const humanRoleIds = Array.isArray(config.autoroleHuman) ? config.autoroleHuman : (config.autoroleHuman ? [config.autoroleHuman] : []);
    const legacyRoleIds = Array.isArray(config.autoroleIds) ? config.autoroleIds : (config.autoroleIds ? [config.autoroleIds] : []);
    
    const verifyCfgForAutorole = db.getVerification(guild.id);
    const isVerificationActive = Boolean(
      verifyCfgForAutorole &&
      verifyCfgForAutorole.enabled !== false &&
      (verifyCfgForAutorole.verifiedRoleId || verifyCfgForAutorole.roleId)
    );
    const shouldHoldHumanAutorole = Boolean(
      !member.user.bot &&
      isVerificationActive &&
      verifyCfgForAutorole.holdAutorole !== false
    );
    const skipVerifiedRoleId = isVerificationActive
      ? (verifyCfgForAutorole.verifiedRoleId || verifyCfgForAutorole.roleId)
      : null;

    const allAutoroleIds = member.user.bot
      ? [...legacyRoleIds, ...botRoleIds]
      : (shouldHoldHumanAutorole
        ? []
        : Array.from(new Set([...legacyRoleIds, ...humanRoleIds])).filter(rid => !skipVerifiedRoleId || rid !== skipVerifiedRoleId));
    if (allAutoroleIds.length > 0) {
      try {
        const rolesToAdd = [];
        for (const roleId of allAutoroleIds) {
          const role = guild.roles.cache.get(roleId) || await guild.roles.fetch(roleId).catch(() => null);
          if (role && role.editable) {
            rolesToAdd.push(role);
          }
        }
        if (rolesToAdd.length > 0) {
          await member.roles.add(rolesToAdd, 'Athena Prime: Autorole').catch(() => null);
        }
      } catch (err) {
        console.error('Failed to assign autoroles:', err);
      }
    }

    // ==========================================
    // 4.1 ENTRY GATEKEEPER HOLDING ROLE
    // ==========================================
    if (!member.user.bot) {
      try {
        const entryCfg = db.getEntryConfig(guild.id);
        if (entryCfg?.enabled && entryCfg?.holdingRoleId) {
          const holdingRole = guild.roles.cache.get(entryCfg.holdingRoleId) || await guild.roles.fetch(entryCfg.holdingRoleId).catch(() => null);
          if (holdingRole && member.manageable) {
            await member.roles.add(holdingRole, 'Athena Prime: Gatekeeper Holding Role').catch(() => null);
          }
        }
      } catch (err) {
        console.error('Failed to assign gatekeeper holding role:', err);
      }
    }

    // ==========================================
    // 4.2 SERVER VERIFICATION: AUTO-ASSIGN UNVERIFIED ROLE
    // ==========================================
    if (!member.user.bot) {
      try {
        const verifyCfg = db.getVerification(guild.id);
        if (verifyCfg && verifyCfg.enabled !== false && verifyCfg.unverifiedRoleId && verifyCfg.autoAssignUnverified !== false) {
          const unverifiedRole = guild.roles.cache.get(verifyCfg.unverifiedRoleId) ||
            await guild.roles.fetch(verifyCfg.unverifiedRoleId).catch(() => null);
          const verifiedRoleId = verifyCfg.verifiedRoleId || verifyCfg.roleId;
          const alreadyVerified = Boolean(verifiedRoleId && member.roles.cache.has(verifiedRoleId));
          if (unverifiedRole && unverifiedRole.editable && member.manageable && !alreadyVerified) {
            await member.roles.add(unverifiedRole, 'Athena Verification: Auto-assigned Unverified role on join').catch(() => null);
          }
        }
      } catch (err) {
        console.error('Failed to assign verification unverified role:', err);
      }
    }

    // ==========================================
    // 5. WELCOME MESSAGE & NON-BLOCKING DM
    // ==========================================
    try {
      await sendWelcomeMessage(member);
    } catch (welcomeErr) {
      console.error(`[Welcome] Failed in guild ${guild.id}:`, welcomeErr?.message || welcomeErr);
    }

    try {
      const getOrdinal = (n) => {
        let s = ['th', 'st', 'nd', 'rd'], v = n % 100;
        return n + (s[(v - 20) % 10] || s[v] || s[0]);
      };

      const guildIcon = getSafeGuildIcon(guild);
      const welcomeDm = embed.build({
        title: `Welcome to ${guild.name}!`,
        description: `Thank you for joining **${guild.name}**! <a:uptime:1552608831060844575>\n\nYou are our **${getOrdinal(guild.memberCount)}** member! We hope you have a great time here. Stay safe!`,
        color: config.accentColor || '#2b2d31',
        ...(guildIcon ? { thumbnail: guildIcon } : {})
      });
      member.send({ embeds: [welcomeDm] }).catch(() => null);
    } catch {}

    // ==========================================
    // 5.5 SERVER LOGS ('joins')
    // ==========================================
    const accountAge = Date.now() - (member.user?.createdAt?.getTime() || member.user?.createdTimestamp || Date.now());
    const ageDays = Math.floor(accountAge / (1000 * 60 * 60 * 24));
    const userAvatar = getSafeUserAvatar(member, 256);
    const joinUserLink = formatUserLink(member, guild);
    const joinEmbed = embed.build({
      description: `__**Member Joined |**__ <a:uptime:1552608831060844575>\n> **User:** ${joinUserLink} (\`${member.id}\`)\n> **Account Age:** ${ageDays} days old\n> **Total Members:** ${guild.memberCount}`,
      color: '#2b2d31',
      thumbnail: userAvatar
    });
    logServerEvent(guild, 'joins', joinEmbed).catch(() => null);

    // ==========================================
    // 6. INVITE TRACKING
    // ==========================================
    const inviteModuleDisabled = config.serverLogs?.modules?.invites?.enabled === false;
    const effectiveInviteChannelId = inviteModuleDisabled
      ? null
      : (config.inviteChannelId || config.serverLogs?.modules?.invites?.channelId || null);

    if (effectiveInviteChannelId) {
      try {
        const canManageGuildInvites = Boolean(guild.members?.me?.permissions?.has?.(PermissionFlagsBits.ManageGuild));
        const newInvites = canManageGuildInvites
          ? await guild.invites.fetch().catch((invErr) => {
              console.warn(`[InviteTracker] Failed to fetch invites in guild ${guild.id}: ${invErr?.message || invErr}`);
              return null;
            })
          : null;
        if (!member.client.invites) member.client.invites = new Map();
        const oldInvites = member.client.invites.get(guild.id) || new Map();

        let usedInvite = null;
        if (newInvites) {
          const possibleInvites = [];
          for (const [code, invite] of newInvites) {
            if (oldInvites.has(code)) {
              if (invite.uses > oldInvites.get(code)) {
                possibleInvites.push(invite);
              }
            } else if (invite.uses > 0 && oldInvites.size > 0) {
              possibleInvites.push(invite);
            }
          }

          if (possibleInvites.length === 1) {
            usedInvite = possibleInvites[0];
          } else if (possibleInvites.length > 1) {
            const withBaseline = possibleInvites.filter(i => oldInvites.has(i.code));
            if (withBaseline.length === 1) {
              usedInvite = withBaseline[0];
            } else {
              possibleInvites.sort((a, b) => (b.createdTimestamp || 0) - (a.createdTimestamp || 0));
              usedInvite = possibleInvites[0];
            }
          }

          member.client.invites.set(guild.id, new Map(newInvites.map(i => [i.code, i.uses])));
        }

        if (usedInvite?.inviter) {
          statsDB.logInvite(guild.id, usedInvite.inviter.id, member.id);
        }

        const clearDeadInviteLogChannel = () => {
          const curCfg = db.getGuildConfig(guild.id);
          const patch = {};
          if (curCfg.inviteChannelId === effectiveInviteChannelId) patch.inviteChannelId = null;
          if (curCfg.serverLogs?.modules?.invites?.channelId === effectiveInviteChannelId) {
            patch.serverLogs = {
              ...curCfg.serverLogs,
              modules: {
                ...curCfg.serverLogs.modules,
                invites: { ...curCfg.serverLogs.modules.invites, channelId: null }
              }
            };
          }
          if (Object.keys(patch).length > 0) db.updateGuildConfig(guild.id, patch);
        };

        const inviteChannel = guild.channels.cache.get(effectiveInviteChannelId) ||
          await guild.channels.fetch(effectiveInviteChannelId).catch((fetchErr) => {
            if (fetchErr?.code === 10003 && !isRestorationHandled(effectiveInviteChannelId)) {
              clearDeadInviteLogChannel();
            }
            return null;
          });
        if (inviteChannel && inviteChannel.isTextBased()) {
          const inviter = usedInvite?.inviter;
          const isVanity = !usedInvite && Boolean(guild.vanityURLCode);
          const codeText = usedInvite ? usedInvite.code : (isVanity ? guild.vanityURLCode : 'Unknown');
          const usesText = usedInvite ? usedInvite.uses : 'N/A';
          const maxUses = usedInvite ? (usedInvite.maxUses === 0 ? 'Infinite' : usedInvite.maxUses) : 'N/A';
          const maxAge = usedInvite ? (usedInvite.maxAge === 0 ? 'Permanent' : `${usedInvite.maxAge} seconds`) : 'N/A';
          const createdTime = usedInvite?.createdTimestamp ? `<t:${Math.floor(usedInvite.createdTimestamp / 1000)}:F>` : 'N/A';
          const memberDisplayName = cleanDisplayName(member.nickname || member.user.displayName || member.user.username);
          const inviterDisplayName = inviter ? cleanDisplayName(inviter.displayName || inviter.username) : null;
          const fallbackCreator = !canManageGuildInvites
            ? 'Unknown (Bot lacks Manage Server permission)'
            : (oldInvites.size === 0 ? 'Unknown (Invite cache warming up)' : 'Unknown / Temp Invite');
          const inviterLine = inviter
            ? `[${inviterDisplayName}](https://discord.com/users/${inviter.id}) (\`${inviter.id}\`)`
            : (isVanity ? `Server Vanity (\`discord.gg/${guild.vanityURLCode}\`)` : fallbackCreator);

          const safeAvatar = getSafeUserAvatar(member, 256);
          const memberHeaderComp = safeAvatar && /^https?:\/\//i.test(safeAvatar)
            ? {
                type: 9,
                components: [
                  { type: 10, content: `**User Joined:** [${memberDisplayName}](https://discord.com/users/${member.id})\n**Account Created:** <t:${Math.floor((member.user?.createdTimestamp || Date.now()) / 1000)}:R>` }
                ],
                accessory: { type: 11, media: { url: safeAvatar } }
              }
            : {
                type: 10,
                content: `**User Joined:** [${memberDisplayName}](https://discord.com/users/${member.id})\n**Account Created:** <t:${Math.floor((member.user?.createdTimestamp || Date.now()) / 1000)}:R>`
              };

          const inviteEmbed = {
            type: 17,
            components: [
              { type: 10, content: `## **MEMBER JOINED**` },
              { type: 14, divider: true },
              memberHeaderComp,
              { type: 14, divider: true },
              { type: 10, content: `**INVITE DETAILS**\n**Creator:** ${inviterLine}\n**Invite Code:** \`${codeText}\`\n**Total Uses:** ${usesText} / ${maxUses}\n**Duration:** ${maxAge}\n**Created At:** ${createdTime}` }
            ]
          };

          const invitePayload = cv2.sanitizeCV2Payload({ components: [inviteEmbed], flags: 32768 });
          await inviteChannel.send(invitePayload).catch(err => {
            if (err?.code === 10003 && !isRestorationHandled(effectiveInviteChannelId)) {
              clearDeadInviteLogChannel();
            } else {
              console.warn(`[InviteTracker] Failed to send invite log in ${guild.id} -> ${effectiveInviteChannelId}: [${err?.code || 'ERR'}] ${err?.message}`);
            }
          });
        }
      } catch (err) {
        console.error('Failed to process invite tracking:', err);
      }
    }

    // Auto-update server stats counters (Online & Total Members)
    if (guild) {
      import('../commands/serverstats.js').then(m => {
        m.scheduleServerStatsUpdate(guild, 'guildMemberAdd');
      }).catch(() => null);
    }
  }
};
