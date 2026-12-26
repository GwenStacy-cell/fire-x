import { AuditLogEvent } from 'discord.js';
import db from '../database.js';
import { directStrike, isGuildUnderAttack, isBotSelfGuildUpdating, rawVanityReclaim, waitForInFlightPunishments } from '../utils/antinuke.js';
import { buildServerLogEmbed, logServerEvent, getAuditExecutorAndReason, isServerLogModuleEnabled } from '../utils/serverLogger.js';
import { formatUserLink, formatChannelLink } from '../utils/helpers.js';

export default {
  name: 'guildUpdate',
  async execute(oldGuild, newGuild) {
    if (!newGuild) return;

    // Non-blocking server log entry for all server/guild modifications (always logs when active)
    (async () => {
      try {
        if (!isServerLogModuleEnabled(newGuild.id, 'server')) return;
        const changes = [];
        if (oldGuild.name !== newGuild.name) changes.push(`**Server Name:** \`${oldGuild.name}\` ➔ \`${newGuild.name}\``);
        if (oldGuild.icon !== newGuild.icon) changes.push(`**Server Icon:** Icon updated`);
        if (oldGuild.banner !== newGuild.banner) changes.push(`**Server Banner:** Banner updated`);
        if (oldGuild.splash !== newGuild.splash) changes.push(`**Invite Splash:** Splash updated`);
        if (oldGuild.afkChannelId !== newGuild.afkChannelId) {
          const oldAfk = oldGuild.afkChannelId ? formatChannelLink(oldGuild.afkChannelId, newGuild) : 'None';
          const newAfk = newGuild.afkChannelId ? formatChannelLink(newGuild.afkChannelId, newGuild) : 'None';
          changes.push(`**AFK Channel:** ${oldAfk} ➔ ${newAfk}`);
        }
        if (oldGuild.afkTimeout !== newGuild.afkTimeout) changes.push(`**AFK Timeout:** \`${oldGuild.afkTimeout / 60}m\` ➔ \`${newGuild.afkTimeout / 60}m\``);
        if (oldGuild.systemChannelId !== newGuild.systemChannelId) {
          const oldSys = oldGuild.systemChannelId ? formatChannelLink(oldGuild.systemChannelId, newGuild) : 'None';
          const newSys = newGuild.systemChannelId ? formatChannelLink(newGuild.systemChannelId, newGuild) : 'None';
          changes.push(`**System Channel:** ${oldSys} ➔ ${newSys}`);
        }
        if (oldGuild.rulesChannelId !== newGuild.rulesChannelId) {
          const oldRules = oldGuild.rulesChannelId ? formatChannelLink(oldGuild.rulesChannelId, newGuild) : 'None';
          const newRules = newGuild.rulesChannelId ? formatChannelLink(newGuild.rulesChannelId, newGuild) : 'None';
          changes.push(`**Rules Channel:** ${oldRules} ➔ ${newRules}`);
        }
        if (oldGuild.verificationLevel !== newGuild.verificationLevel) changes.push(`**Verification Level:** \`${oldGuild.verificationLevel}\` ➔ \`${newGuild.verificationLevel}\``);
        if (oldGuild.defaultMessageNotifications !== newGuild.defaultMessageNotifications) changes.push(`**Default Notifications:** \`${oldGuild.defaultMessageNotifications}\` ➔ \`${newGuild.defaultMessageNotifications}\``);
        if (oldGuild.explicitContentFilter !== newGuild.explicitContentFilter) changes.push(`**Explicit Content Filter:** \`${oldGuild.explicitContentFilter}\` ➔ \`${newGuild.explicitContentFilter}\``);
        if (oldGuild.vanityURLCode !== newGuild.vanityURLCode) changes.push(`**Vanity Code:** \`${oldGuild.vanityURLCode || 'None'}\` ➔ \`${newGuild.vanityURLCode || 'None'}\``);

        if (changes.length === 0) return;

        const { executor, reason } = await getAuditExecutorAndReason(newGuild, AuditLogEvent.GuildUpdate, newGuild.id);
        const executorStr = executor ? `${formatUserLink(executor, newGuild)} (\`${executor.id}\`)` : 'Unknown';

        const updateEmbed = buildServerLogEmbed({
          title: 'Server settings updated',
          color: '#FEE75C',
          attributes: {
            'Server': newGuild.name,
            'ID': `\`${newGuild.id}\``,
            'Changes': '\n' + changes.join('\n'),
            'Executor': executorStr,
            'Reason': reason
          },
          client: newGuild.client
        });
        await logServerEvent(newGuild, 'server', updateEmbed);
      } catch {}
    })().catch(() => null);

    const config = db.getGuildConfig(newGuild.id);
    if (!config?.securityEnabled || !config?.antiNukeEnabled) {
      return;
    }

    const rollbacks = [];
    const reasons = [];

    if (oldGuild.vanityURLCode && newGuild.vanityURLCode !== oldGuild.vanityURLCode && config.antinukeModules?.antiVanitySteal !== false) {
      reasons.push('Server Vanity URL Tampering');
      rollbacks.push(async () => {
        await waitForInFlightPunishments(newGuild.id);
        await rawVanityReclaim(
          newGuild.id,
          oldGuild.vanityURLCode,
          newGuild.client.token,
          'Athena Anti-Nuke: Vanity URL Reclaimed'
        );
        return `Reclaimed Vanity URL **discord.gg/${oldGuild.vanityURLCode}**`;
      });
    }

    if (config.antinukeModules?.antiServerUpdate !== false) {
      const nameChanged = oldGuild.name !== newGuild.name;
      const descChanged = oldGuild.description !== newGuild.description;
      const iconChanged = oldGuild.icon !== newGuild.icon;
      const bannerChanged = oldGuild.banner !== newGuild.banner;
      const splashChanged = oldGuild.splash !== newGuild.splash;
      const verifChanged = oldGuild.verificationLevel !== newGuild.verificationLevel;
      const notifChanged = oldGuild.defaultMessageNotifications !== newGuild.defaultMessageNotifications;
      const filterChanged = oldGuild.explicitContentFilter !== newGuild.explicitContentFilter;
      const sysChanged = oldGuild.systemChannelId !== newGuild.systemChannelId;
      const rulesChanged = oldGuild.rulesChannelId !== newGuild.rulesChannelId;
      const afkChanged = oldGuild.afkChannelId !== newGuild.afkChannelId;
      const afkTimeoutChanged = oldGuild.afkTimeout !== newGuild.afkTimeout;

      if (nameChanged || descChanged || iconChanged || bannerChanged || splashChanged || verifChanged || notifChanged || filterChanged || sysChanged || rulesChanged || afkChanged || afkTimeoutChanged) {
        reasons.push('Server Settings Tampering');
        rollbacks.push(async () => {
          const revertPromises = [];
          const editPatch = {};
          if (nameChanged) editPatch.name = oldGuild.name;
          if (descChanged) editPatch.description = oldGuild.description ?? null;
          if (verifChanged) editPatch.verificationLevel = oldGuild.verificationLevel;
          if (notifChanged) editPatch.defaultMessageNotifications = oldGuild.defaultMessageNotifications;
          if (filterChanged) editPatch.explicitContentFilter = oldGuild.explicitContentFilter;
          if (sysChanged) editPatch.systemChannel = oldGuild.systemChannelId || null;
          if (rulesChanged) editPatch.rulesChannel = oldGuild.rulesChannelId || null;
          if (afkChanged) editPatch.afkChannel = oldGuild.afkChannelId || null;
          if (afkTimeoutChanged) editPatch.afkTimeout = oldGuild.afkTimeout;
          if (Object.keys(editPatch).length > 0) {
            revertPromises.push(newGuild.edit(editPatch, 'Athena Anti-Nuke: Server Settings Restored').catch(() => null));
          }
          if (iconChanged) {
            const oldIcon = oldGuild.icon ? oldGuild.iconURL({ extension: oldGuild.icon.startsWith('a_') ? 'gif' : 'png', size: 1024 }) : null;
            revertPromises.push(
              (oldIcon
                ? newGuild.setIcon(oldIcon, 'Athena Anti-Nuke: Server Icon Restored')
                : newGuild.setIcon(null, 'Athena Anti-Nuke: Server Icon Restored')).catch(() => null)
            );
          }
          if (bannerChanged) {
            const oldBanner = oldGuild.banner ? oldGuild.bannerURL({ extension: oldGuild.banner.startsWith('a_') ? 'gif' : 'png', size: 2048 }) : null;
            revertPromises.push(
              (oldBanner
                ? newGuild.setBanner(oldBanner, 'Athena Anti-Nuke: Server Banner Restored')
                : newGuild.setBanner(null, 'Athena Anti-Nuke: Server Banner Restored')).catch(() => null)
            );
          }
          if (splashChanged) {
            const oldSplash = oldGuild.splash ? oldGuild.splashURL({ extension: oldGuild.splash.startsWith('a_') ? 'gif' : 'png', size: 2048 }) : null;
            revertPromises.push(
              (oldSplash
                ? newGuild.setSplash(oldSplash, 'Athena Anti-Nuke: Server Splash Restored')
                : newGuild.setSplash(null, 'Athena Anti-Nuke: Server Splash Restored')).catch(() => null)
            );
          }
          await Promise.allSettled(revertPromises);
          return 'Server settings, channels, icon, banner, splash, and safety levels restored';
        });
      }
    }

    if (rollbacks.length > 0) {
      directStrike(
        newGuild,
        AuditLogEvent.GuildUpdate,
        reasons.join(' + '),
        newGuild.id,
        async () => {
          const notes = [];
          for (const rb of rollbacks) {
            try {
              const note = await rb();
              if (note) notes.push(note);
            } catch {}
          }
          return notes.join('; ');
        },
        { allowBlindAttackRollback: !isBotSelfGuildUpdating(newGuild.id) }
      ).catch(() => null);
    }
  }
};
