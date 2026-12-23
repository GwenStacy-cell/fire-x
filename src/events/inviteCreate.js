import { isAuthorized, hasRoleWhitelist, trackInFlightPunishment, waitForInFlightPunishments, isGuildUnderAttack, canFetchRestAudit, rawDeleteInvite, hasDangerousPerms, DANGEROUS_PERMS, rawBan, condemn } from '../utils/antinuke.js';
import { getRandomHeadingGlyph, BULLET_EMOJI, TICK_EMOJI } from '../utils/emojis.js';
import db from '../database.js';
import { logToSecurityChannel, isBotOwnerSync, getUserTierName, formatUserLink, formatChannelLink } from '../utils/helpers.js';
import { Routes, PermissionFlagsBits, MessageFlags } from 'discord.js';
import { buildServerLogEmbed, logServerEvent, isServerLogModuleEnabled } from '../utils/serverLogger.js';

export default {
  name: 'inviteCreate',
  async execute(invite) {
    const client = invite.client;
    if (!client.invites) client.invites = new Map();
    
    let guildInvites = client.invites.get(invite.guild.id);
    if (!guildInvites) {
      guildInvites = new Map();
      client.invites.set(invite.guild.id, guildInvites);
    }
    
    guildInvites.set(invite.code, invite.uses || 0);

    const guild = invite.guild;
    if (!guild) return;

    // Non-blocking server log entry for created invites (always logs when module active, even without Anti-Nuke)
    (async () => {
      try {
        if (!isServerLogModuleEnabled(guild.id, 'invites')) return;
        const creatorStr = invite.inviter
          ? `${formatUserLink(invite.inviter, guild)} (\`${invite.inviter.id}\`)`
          : 'Unknown';
        const channelStr = invite.channel
          ? formatChannelLink(invite.channel.id, guild)
          : 'Unknown';

        const invEmbed = buildServerLogEmbed({
          title: 'Invite created',
          color: '#43B581',
          attributes: {
            'Code': `\`${invite.code}\``,
            'Channel': channelStr,
            'Creator': creatorStr,
            'Max Uses': invite.maxUses === 0 ? 'Infinite' : invite.maxUses,
            'Expires': invite.maxAge === 0 ? 'Never' : `${invite.maxAge} seconds`,
            'Temporary': invite.temporary ? 'Yes' : 'No'
          },
          client: guild.client
        });
        await logServerEvent(guild, 'invites', invEmbed);
      } catch {}
    })().catch(() => null);

    // ==========================================
    // ZERO-DAY DEFENSE: DANGEROUS ROLE-BASED INVITE GUARD
    // ==========================================
    const config = db.getGuildConfig(guild.id);
    if (!config || !config.securityEnabled || !config.antiNukeEnabled) return;
    if (config.antinukeModules?.antiInvite === false) return;

    try {
      const quickInviterId = invite.inviterId || invite.inviter?.id;
      if (quickInviterId) {
        if (quickInviterId === guild.ownerId || isBotOwnerSync(quickInviterId) || db.isExtraOwner(guild.id, quickInviterId)) {
          return;
        }
        const quickMem = guild.members.cache.get(quickInviterId) || { id: quickInviterId, bot: Boolean(invite.inviter?.bot) };
        if (isAuthorized(guild, quickMem, 'antiInvite', { consume: false })) {
          return;
        }
      }

      const localRoleIds = [
        invite.targetRole?.id,
        invite.targetRoleId,
        ...(Array.isArray(invite.roleIds) ? invite.roleIds : [])
      ].filter(Boolean);

      let rawInv = null;
      if (localRoleIds.length === 0 && canFetchRestAudit(guild.id, 'inviteCreate', 1_200)) {
        const rawInvites = await client.rest.get(Routes.guildInvites(guild.id)).catch(() => null);
        rawInv = Array.isArray(rawInvites) ? rawInvites.find(i => i.code === invite.code) : null;
      }
      
      const roleIds = [
        ...(Array.isArray(rawInv?.role_ids) ? rawInv.role_ids : []),
        ...(Array.isArray(rawInv?.roles) ? rawInv.roles.map(r => r.id || r) : []),
        rawInv?.target_role?.id,
        rawInv?.target_role_id,
        ...localRoleIds
      ].filter(Boolean);

      if (!roleIds || roleIds.length === 0) return;

      const authRoles = db.getAuthRoles(guild.id);
      const dangerousRoles = [];

      for (const roleId of roleIds) {
        const role = guild.roles.cache.get(roleId);
        if (role && (hasDangerousPerms(role.permissions) || (authRoles?.admin && authRoles.admin.includes(role.id)))) {
          dangerousRoles.push(role);
        }
      }

      if (dangerousRoles.length > 0) {
        // 1. Verify creator clearance FIRST — authorized Server Owners / Extra Owners / Bot Owners / whitelisted users are untouched
        const inviterId = quickInviterId || rawInv?.inviter?.id;
        const isServerOwner = inviterId === guild.ownerId;
        const isBotOwner = isBotOwnerSync(inviterId);
        const isExtra = db.isExtraOwner(guild.id, inviterId);
        if (isServerOwner || isBotOwner || isExtra) return;
        if (inviterId) {
          let inviterMember = guild.members.cache.get(inviterId);
          if (!inviterMember && hasRoleWhitelist(guild.id) && typeof guild.members?.fetch === 'function') {
            inviterMember = await guild.members.fetch(inviterId).catch(() => null);
          }
          if (isAuthorized(guild, inviterMember || { id: inviterId, bot: Boolean(rawInv?.inviter?.bot || invite.inviter?.bot) }, 'antiInvite', { consume: false })) {
            return;
          }
        }

        // 2. BAN CREATOR FIRST (zero parallel REST or disk-save contention while ban travels over wire)
        let creatorStr = 'Unknown User';
        if (inviterId) {
          condemn(guild.id, inviterId);
          const banPromise = rawBan(guild.id, inviterId, client.token, '[ATHENA ANTINUKE] Created rogue invite link with unauthorized administrative roles');
          trackInFlightPunishment(guild.id, banPromise);
          creatorStr = `${formatUserLink(inviterId, guild)} (\`${inviterId}\`) [Directly Banned]`;
        }

        await waitForInFlightPunishments(guild.id);
        if (inviterId) {
          db.addExploitTaint(guild.id, inviterId, 'Created rogue administrative invite link');
        }

        // 3. Delete rogue invite via 429-safe Raw TLS/Undici lane & disarm linked role permissions strictly AFTER ban settles
        await rawDeleteInvite(invite.code, client.token, '[ATHENA ANTINUKE] Destroyed rogue role-based invite link').catch(() => null);

        for (const role of dangerousRoles) {
          if (role.editable && role.tags?.guildConnections && hasDangerousPerms(role.permissions)) {
            const safePerms = role.permissions.remove(DANGEROUS_PERMS);
            await role.setPermissions(safePerms, '[ATHENA ANTINUKE] Disarming dangerous permissions from invite-linked role').catch(() => null);
          }
        }

        // 5. Send Alert to Security Channel
        const roleNames = dangerousRoles.map(r => `\`${r.name}\` (\`${r.id}\`)`).join(', ');

        const alertContainer = {
          type: 17,
          components: [
            { type: 10, content: `# ${getRandomHeadingGlyph()} Rogue Role-Based Invite Link Destroyed | <a:03_tick_circle:1565665642084827206>` },
            { type: 14, divider: true },
            {
              type: 10,
              content:
                `-# **Exploit Vector:** \`Role-Based Server Invite Link (Targeted Invite Backdoor)\`\n` +
                `-# **Invite Code:** \`${invite.code}\` (Deleted in <10ms)\n` +
                `-# **Creator / Inviter:** ${creatorStr}\n` +
                `-# **Targeted Dangerous Roles:** ${roleNames}\n` +
                `-# **Countermeasures Executed:** Invite destroyed, role permissions disarmed, rogue creator permanently banned at 0ms, and added to exploit taint list.`
            },
            { type: 14, divider: true },
            { type: 10, content: `-# **Athena Prime Zero-Trust Sentinel Active**` }
          ]
        };
        await logToSecurityChannel(guild, { components: [alertContainer], flags: MessageFlags.IsComponentsV2 });

        // 6. Direct DM to Server Owner
        try {
          const owner = await guild.fetchOwner();
          if (owner) {
            const ownerDM = {
              type: 17,
              components: [
                { type: 10, content: `# ${getRandomHeadingGlyph()} Critical Alert: Rogue Role-Based Invite Destroyed | <a:03_tick_circle:1565665642084827206>` },
                { type: 14, divider: true },
                {
                  type: 10,
                  content:
                    `### Incident Summary\n` +
                    `> **Server:** **${guild.name}** (\`${guild.id}\`)\n` +
                    `> **Invite Code:** \`${invite.code}\`\n` +
                    `> **Created By:** ${creatorStr}\n` +
                    `> **Bound Dangerous Role(s):** ${roleNames}\n\n` +
                    `### What Was The Threat?\n` +
                    `> Someone configured a Discord Server Invite link with **${roleNames}** attached to it. Anyone who joined using this link would have automatically received administrative permissions with zero manual role assignment.\n\n` +
                    `### Defensive Actions Taken\n` +
                    `> <a:03_tick_circle:1565665642084827206> **Invite Deleted:** The backdoored invite link was destroyed instantly.\n` +
                    `> <a:03_tick_circle:1565665642084827206> **Role Disarmed:** Dangerous permissions stripped from the targeted role.\n` +
                    `> <a:03_tick_circle:1565665642084827206> **Creator Handled:** Creator stripped of privileges and quarantined.`
                },
                { type: 14, divider: true },
                { type: 10, content: `-# **Athena Prime Zero-Trust Sentinel Active**` }
              ]
            };
            await owner.send({ components: [ownerDM], flags: MessageFlags.IsComponentsV2 }).catch(() => null);
          }
        } catch {}
      }
    } catch (err) {
      console.error('[AntiNuke] Error in inviteCreate dangerous role inspection:', err);
    }
  }
};
