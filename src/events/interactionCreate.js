import crypto from 'crypto';
import { PermissionFlagsBits, EmbedBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder, MessageFlags, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, MessagePayload, AttachmentBuilder } from 'discord.js';
import { generateImageCaptcha, generateMathCaptcha, validateAnswer } from '../utils/captchaEngine.js';
import { buildXpDashboard } from '../commands/leveling.js';
import commandMap from '../commands/loader.js';
import cv2 from '../cv2.js';
import { createRoleStates, buildCreateRolePanel, createRoleStateKey, ALL_PERMISSIONS_COUNT, CREATE_ROLE_TTL_MS } from '../commands/rolemanager.js';
import { setGuildContext } from '../embed.js';

// Import all button handlers dynamically
import * as downloader from '../utils/mediaDownloader.js';
import db from '../database.js';

import { isAuthorized, isBotOwnerSync, isExtraOwner, isExtraOwnerOrHigher, isServerAdmin, getBotOwnerIds, checkCommandClearance, formatUserLink, formatChannelLink, logToSecurityChannel } from '../utils/helpers.js';
import { getRandomHeadingGlyph } from '../utils/emojis.js';
const TOGGLE_ON = '<:emoji_16:1533860111704002665>';

// ==========================================
// GLOBALLY PATCH CV2 RESPONSES TO BYPASS DJS V14 VALIDATION BUG
// ==========================================
export const isCV2 = (opts) => {
  if (!opts) return false;
  if (opts.flags != null && (opts.flags & 32768)) return true;
  if (Array.isArray(opts.components) && opts.components.some(c => c && (c.type === 17 || c.type === 9 || c.type === 14 || c.data?.type === 17))) return true;
  return false;
};

export const resolveFilesHelper = async (files) => {
  if (!files) return undefined;
  const arr = Array.isArray(files) ? files : [files];
  if (arr.length === 0) return undefined;
  return Promise.all(arr.map(async (file) => {
    if (!file) return file;
    if (file.data && file.name) return file;
    return MessagePayload.resolveFile(file);
  }));
};

export const prepareCV2Payload = (options, resolvedFiles) => {
  const flags = (options.flags != null ? options.flags : 0) | 32768;
  let comps = Array.isArray(options.components) ? [...options.components] : [];
  if (options.content) {
    const cIdx = comps.findIndex(c => c && (c.type === 17 || c.data?.type === 17));
    if (cIdx !== -1) {
      const c = { ...(comps[cIdx].toJSON ? comps[cIdx].toJSON() : comps[cIdx]) };
      c.components = Array.isArray(c.components) ? [...c.components] : [];
      c.components.unshift({ type: 14, divider: true });
      c.components.unshift({ type: 10, content: options.content });
      comps[cIdx] = c;
    } else {
      comps.unshift({ type: 17, components: [{ type: 10, content: options.content }] });
    }
  }
  const data = { components: comps, flags };
  const fileList = resolvedFiles || options.files;
  if (options.attachments && Array.isArray(options.attachments)) {
    data.attachments = options.attachments;
  } else if (fileList && Array.isArray(fileList)) {
    data.attachments = fileList.map((f, i) => ({
      id: String(i),
      filename: f.name || (typeof f === 'string' ? f.split(/[\/]/).pop() : ('file_' + i)),
      description: f.description
    }));
  }
  return data;
};

export function isStaleInteractionError(err) {
  if (!err) return false;
  const code = err.code ?? err.rawError?.code;
  const msg = String(err.message || err.rawError?.message || '');
  return (
    code === 50027 ||
    code === 10062 ||
    code === 10008 ||
    code === 40060 ||
    msg.includes('Invalid Webhook Token') ||
    msg.includes('Unknown interaction') ||
    msg.includes('Unknown message') ||
    msg.includes('Interaction has already been acknowledged')
  );
}

async function fallbackEditInteractionMessage(interaction, options) {
  const msg = interaction?.message;
  if (!msg || !msg.channelId || !msg.id) return null;
  if (isCV2(options) && interaction.client?.rest) {
    const resolvedFiles = await resolveFilesHelper(options.files).catch(() => undefined);
    const body = prepareCV2Payload(options, resolvedFiles);
    return interaction.client.rest
      .patch(`/channels/${msg.channelId}/messages/${msg.id}`, { body, files: resolvedFiles })
      .catch(() => null);
  }
  if (typeof msg.edit === 'function') {
    return msg.edit(options).catch(() => null);
  }
  return null;
}

export function patchInteractionCV2(interaction) {
  if (!interaction || interaction._cv2Patched) return;
  interaction._cv2Patched = true;

  if (interaction.editReply) {
    const _editReply = interaction.editReply.bind(interaction);
    interaction.editReply = async function(options) {
      if (!interaction.deferred && !interaction.replied) {
        return interaction.reply(options);
      }
      try {
        if (isCV2(options)) {
          interaction.replied = true;
          const resolvedFiles = await resolveFilesHelper(options.files);
          const body = prepareCV2Payload(options, resolvedFiles);
          return await interaction.client.rest.patch(`/webhooks/${interaction.client.user.id}/${interaction.token}/messages/@original`, {
            body, files: resolvedFiles, auth: false
          });
        }
        return await _editReply(options);
      } catch (err) {
        if (!isStaleInteractionError(err)) throw err;
        const code = err?.code ?? err?.rawError?.code;
        if (code === 50027) {
          return await fallbackEditInteractionMessage(interaction, options);
        }
        return null;
      }
    };
  }

  if (interaction.reply) {
    const _reply = interaction.reply.bind(interaction);
    interaction.reply = async function(options) {
      if (interaction.deferred || interaction.replied) {
        if (interaction.followUp) return interaction.followUp(options);
        return null;
      }
      try {
        if (isCV2(options)) {
          interaction.replied = true;
          const resolvedFiles = await resolveFilesHelper(options.files);
          const data = prepareCV2Payload(options, resolvedFiles);
          return await interaction.client.rest.post(`/interactions/${interaction.id}/${interaction.token}/callback`, {
            body: { type: 4, data }, files: resolvedFiles, auth: false
          });
        }
        return await _reply(options);
      } catch (err) {
        if (!isStaleInteractionError(err)) throw err;
        return null;
      }
    };
  }

  if (interaction.update) {
    const _update = interaction.update.bind(interaction);
    interaction.update = async function(options) {
      try {
        if (isCV2(options)) {
          interaction.replied = true;
          const resolvedFiles = await resolveFilesHelper(options.files);
          const data = prepareCV2Payload(options, resolvedFiles);
          return await interaction.client.rest.post(`/interactions/${interaction.id}/${interaction.token}/callback`, {
            body: { type: 7, data }, files: resolvedFiles, auth: false
          });
        }
        return await _update(options);
      } catch (err) {
        if (!isStaleInteractionError(err)) throw err;
        const code = err?.code ?? err?.rawError?.code;
        if (code === 50027) {
          return await fallbackEditInteractionMessage(interaction, options);
        }
        return null;
      }
    };
  }
  
  if (interaction.followUp) {
    const _followUp = interaction.followUp.bind(interaction);
    interaction.followUp = async function(options) {
      try {
        if (isCV2(options)) {
          const resolvedFiles = await resolveFilesHelper(options.files);
          const body = prepareCV2Payload(options, resolvedFiles);
          return await interaction.client.rest.post(`/webhooks/${interaction.client.user.id}/${interaction.token}`, {
            body, files: resolvedFiles, auth: false
          });
        }
        return await _followUp(options);
      } catch (err) {
        if (!isStaleInteractionError(err)) throw err;
        return null;
      }
    };
  }
}

export default {
  name: 'interactionCreate',
  async execute(interaction) {
    patchInteractionCV2(interaction);
    // ==========================================
    // GLOBALLY BLACKLISTED USER ENFORCEMENT
    // ==========================================
    if (db.isUserBotBlacklisted(interaction.user.id) && !isBotOwnerSync(interaction.user.id)) {
      const bData = db.cache.botBlacklistData?.[interaction.user.id];
      const reason = bData?.reason || 'Violation of Athena Bot Rules & Security Protocols';
      const banNotice = cv2.danger(
        'Globally Blacklisted',
        `-# **__Security Notice:__** You are globally banned from using Athena.\n\n` +
        `> -# **__Account:__** <@${interaction.user.id}> (\`${interaction.user.id}\`)\n` +
        `> -# **__Status:__** \`Permanently Blacklisted\`\n` +
        `> -# **__Reason:__** \`${reason}\`\n` +
        `> -# **__Enforcement:__** All commands and features are permanently locked for your account across all servers, including server-owner privileges.\n` +
        `> -# **__Appeal:__** If you believe this is an error, please contact the Bot Owner.`
      );
      if (interaction.isRepliable()) {
        return interaction.reply({ ...banNotice, flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2 }).catch(() => null);
      }
      return;
    }

    // ==========================================
    // INSTANT 2FA VERIFICATION BUTTON INTERCEPTOR
    // Evaluated at sub-1ms priority before any other handlers to guarantee Discord modal response SLA
    // ==========================================
    if (interaction.isButton() && (interaction.customId === 'btn_verify_2fa' || interaction.customId === 'btn_intercept_2fa')) {
      const isRootOwner = isBotOwnerSync(interaction.user.id) || interaction.user.id === interaction.guild?.ownerId;
      const canIntercept = isExtraOwnerOrHigher(interaction.user.id, interaction.guild);
      if ((interaction.customId === 'btn_verify_2fa' && !isRootOwner) || (interaction.customId === 'btn_intercept_2fa' && !canIntercept)) {
        return interaction.reply({ content: '-# <a:04_cross_circle:1565665644806934639> Access Denied: Insufficient ownership clearance for 2FA verification.', flags: MessageFlags.Ephemeral });
      }
      const modal = new ModalBuilder()
        .setCustomId(interaction.customId === 'btn_intercept_2fa' ? 'modal_2fa_intercept' : 'modal_2fa_verify')
        .setTitle('Two-Factor Authentication');
      const codeInput = new TextInputBuilder()
        .setCustomId('2fa_code')
        .setLabel('Enter the 6-digit code')
        .setPlaceholder('e.g. 123456')
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setMaxLength(6)
        .setMinLength(6);
      const row = new ActionRowBuilder().addComponents(codeInput);
      modal.addComponents(row);
      return interaction.showModal(modal);
    }

    if (interaction.customId && interaction.customId.startsWith('ann_')) {
      try {
        const announce = await import('../commands/announce.js');
        return await announce.handleAnnouncementInteractions(interaction);
      } catch (e) {
        console.error('[InteractionCreate] Announcement interaction error:', e);
        if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
          await interaction.reply({
            content: `Failed to process announcement action: ${e.message}`,
            flags: MessageFlags.Ephemeral
          }).catch(() => null);
        }
        return;
      }
    }

    if (interaction.customId && interaction.customId.startsWith('aian_')) {
      try {
        const aiannounce = await import('../commands/aiannounce.js');
        return await aiannounce.handleAIAnnouncementInteractions(interaction);
      } catch (e) {
        console.error(e);
        if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
          await interaction.reply({ content: `-# <a:04_cross_circle:1565665644806934639> Action failed: ${e.message}`, flags: MessageFlags.Ephemeral }).catch(() => null);
        }
        return;
      }
    }

    if (interaction.customId && interaction.customId.startsWith('tts_')) {
      try {
        const { handleTtsInteraction } = await import('../commands/tts.js');
        return await handleTtsInteraction(interaction);
      } catch (e) {
        console.error('[InteractionCreate] TTS interaction error:', e);
        if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
          await interaction.reply({ content: `-# <a:04_cross_circle:1565665644806934639> TTS action failed: ${e.message}`, flags: MessageFlags.Ephemeral }).catch(() => null);
        }
        return;
      }
    }

    if (interaction.customId && interaction.customId.startsWith('mrn_')) {
      try {
        const morning = await import('../commands/morning.js');
        return await morning.handleMorningInteraction(interaction);
      } catch (e) {
        console.error('[InteractionCreate] Morning interaction error:', e);
        if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
          await interaction.reply({
            content: `Failed to process morning action: ${e.message}`,
            flags: MessageFlags.Ephemeral
          }).catch(() => null);
        }
        return;
      }
    }

    if (interaction.customId && interaction.customId.startsWith('dm_')) {
      try {
        const { handleDmInteraction } = await import('../commands/dm.js');
        return await handleDmInteraction(interaction);
      } catch (e) {
        console.error('[InteractionCreate] DM interaction error:', e);
        if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
          await interaction.reply({ content: `-# <a:04_cross_circle:1565665644806934639> DM action failed: ${e.message}`, flags: MessageFlags.Ephemeral }).catch(() => null);
        }
        return;
      }
    }

    if (interaction.customId && interaction.customId.startsWith('emoj_')) {
      try {
        const { handleEmojiInteractions } = await import('../commands/emojis.js');
        return await handleEmojiInteractions(interaction);
      } catch (e) {
        console.error('[InteractionCreate] Emoji interaction error:', e);
        if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
          await interaction.reply({ content: `-# <a:04_cross_circle:1565665644806934639> Emoji action failed: ${e.message}`, flags: MessageFlags.Ephemeral }).catch(() => null);
        }
        return;
      }
    }

    if (interaction.customId && (interaction.customId.startsWith('spam_modal_') || interaction.customId.startsWith('spam_more_'))) {
      try {
        const spamMod = await import('../commands/spam.js');
        if (interaction.isModalSubmit() && interaction.customId.startsWith('spam_modal_') && typeof spamMod.handleSpamModal === 'function') {
          return await spamMod.handleSpamModal(interaction);
        }
        if (interaction.isButton() && interaction.customId.startsWith('spam_more_') && typeof spamMod.handleSpamMoreButton === 'function') {
          return await spamMod.handleSpamMoreButton(interaction);
        }
      } catch (e) {
        console.error('[InteractionCreate] Spam interaction error:', e);
        if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
          await interaction.reply({ content: `-# <a:04_cross_circle:1565665644806934639> Action failed: ${e.message}`, flags: MessageFlags.Ephemeral }).catch(() => null);
        }
        return;
      }
    }

    if (interaction.isStringSelectMenu() && interaction.customId === 'emojistealer_select') {
      try {
        const { handleEmojiStealerInteraction } = await import('../commands/emojistealer.js');
        return await handleEmojiStealerInteraction(interaction);
      } catch (e) {
        console.error('[InteractionCreate] EmojiStealer error:', e);
        if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
          await interaction.reply({ content: `-# <a:04_cross_circle:1565665644806934639> Transfer failed: ${e.message}`, flags: MessageFlags.Ephemeral }).catch(() => null);
        }
        return;
      }
    }

    // ==========================================
    // DEFENSE MATRIX: LOCKDOWN & EMERGENCY BUTTONS
    // ==========================================
    if (interaction.isButton() && (interaction.customId === 'lockdown_lift' || interaction.customId === 'lockdown_status' || interaction.customId === 'emergency_end')) {
      const { isBotOwnerSync, isExtraOwner } = await import('../utils/helpers.js');
      const { handleUnlockdown, handleEmergency } = await import('../commands/security.js');

      if (interaction.customId === 'lockdown_lift') {
        const isAuthorizedAdmin = isBotOwnerSync(interaction.user.id) || 
          interaction.user.id === interaction.guild?.ownerId || 
          isExtraOwner(interaction.guild?.id, interaction.user.id);
        if (!isAuthorizedAdmin) {
          return interaction.reply({ content: '-# You lack authorization to lift server panic lockdown. Server Owner or Extra Owner clearance required.', flags: MessageFlags.Ephemeral });
        }
        const dkCfg = interaction.guild ? db.getGuildConfig(interaction.guild.id)?.dualKey : null;
        if (dkCfg?.enabled && dkCfg.protectedCommands?.includes('lockdown') && !isBotOwnerSync(interaction.user.id)) {
          if (!db.consumeApprovedDualKey(interaction.guild.id, interaction.user.id, 'lockdown')) {
            const { buildDualKeyAuthCard } = await import('../commands/dualkey.js');
            const pendingAction = db.createPendingDualKey({
              guildId: interaction.guild.id,
              initiatorId: interaction.user.id,
              initiatorTag: interaction.user.tag || interaction.user.id,
              commandName: 'lockdown',
              rawArgs: ['off'],
              summary: 'Lift server panic lockdown'
            });
            return interaction.reply(buildDualKeyAuthCard(pendingAction)).catch(() => null);
          }
        }
        await interaction.deferUpdate().catch(() => null);
        const result = await handleUnlockdown(interaction.guild, interaction.member);
        return interaction.editReply(result).catch(() => null);
      }

      if (interaction.customId === 'lockdown_status') {
        const snapshot = db.getLockdownSnapshot(interaction.guild?.id);
        if (!snapshot) {
          return interaction.reply({ content: '-# No active panic lockdown snapshot in database. Server is operating under normal defense parameters.', flags: MessageFlags.Ephemeral });
        }
        return interaction.reply({
          content: `### Active Panic Lockdown Audit | <a:exclamation_outline1:1565666739356827759>\n` +
            `> **Tier:** \`${snapshot.tierLabel || 'Tier ' + snapshot.tier}\`\n` +
            `> **Channels Secured:** \`${snapshot.channels?.length || 0} channels\`\n` +
            `> **Enforcer:** ${formatUserLink(snapshot.moderatorId, interaction.guild)}\n` +
            `> **Raid Shield:** \`${snapshot.preRaidMode ? 'Active' : 'Standby'}\`\n` +
            `> **Verification Level:** \`${snapshot.preVerifLevel !== undefined ? 'Elevated (Phone Required)' : 'Standard'}\``,
          flags: MessageFlags.Ephemeral
        });
      }

      if (interaction.customId === 'emergency_end') {
        const isAuthorizedOwner = isBotOwnerSync(interaction.user.id) || interaction.user.id === interaction.guild?.ownerId;
        if (!isAuthorizedOwner) {
          return interaction.reply({ content: '-# Only the Server Owner or Bot Owner can resolve Emergency Blackout Mode.', flags: MessageFlags.Ephemeral });
        }
        const dkCfg = interaction.guild ? db.getGuildConfig(interaction.guild.id)?.dualKey : null;
        if (dkCfg?.enabled && dkCfg.protectedCommands?.includes('emergency') && !isBotOwnerSync(interaction.user.id)) {
          if (!db.consumeApprovedDualKey(interaction.guild.id, interaction.user.id, 'emergency')) {
            const { buildDualKeyAuthCard } = await import('../commands/dualkey.js');
            const pendingAction = db.createPendingDualKey({
              guildId: interaction.guild.id,
              initiatorId: interaction.user.id,
              initiatorTag: interaction.user.tag || interaction.user.id,
              commandName: 'emergency',
              rawArgs: ['end'],
              summary: 'End emergency blackout mode'
            });
            return interaction.reply(buildDualKeyAuthCard(pendingAction)).catch(() => null);
          }
        }
        await interaction.deferUpdate().catch(() => null);
        const result = await handleEmergency(interaction.guild, interaction.member, 'end');
        return interaction.editReply(result).catch(() => null);
      }
    }

    // ==========================================
    // STATBOT SERVER OVERVIEW INTERACTION BUTTONS & DROPDOWN
    // ==========================================
    if (interaction.customId && interaction.customId.startsWith('so_')) {
      const { handleServerOverviewInteraction } = await import('../commands/serveroverview.js');
      return handleServerOverviewInteraction(interaction);
    }

    // ==========================================
    // SERVER STATS (╭・Statistics) INTERACTIVE CONTROLS & REFRESH/RESET BUTTON
    // ==========================================
    if (interaction.customId && interaction.customId.startsWith('serverstats_')) {
      const { handleServerStatsInteraction } = await import('../commands/serverstats.js');
      return handleServerStatsInteraction(interaction);
    }

    // ==========================================
    // SERVER LOGS (╭・Logs) INTERACTIVE CONTROLS
    // ==========================================
    if (interaction.customId && interaction.customId.startsWith('serverlogs_btn_')) {
      const { handleServerLogsInteraction } = await import('../commands/serverlogs.js');
      return handleServerLogsInteraction(interaction);
    }

    // ==========================================
    // ROLE MANAGER (EDITROLE / ER) INTERACTIVE CONTROLS
    // ==========================================
    if (interaction.customId && interaction.customId.startsWith('rm_')) {
      const { handleRoleManagerInteraction } = await import('../commands/rolemanager.js');
      return handleRoleManagerInteraction(interaction);
    }

    // ==========================================
    // UNBYPASSABLE SENTINEL INTERACTIVE CONTROLS
    // ==========================================
    if (interaction.isButton() && interaction.customId.startsWith('unb_')) {
      const { handleUnbypassableButton } = await import('../commands/firewall.js');
      return handleUnbypassableButton(interaction);
    }

    // ==========================================
    // EZAL OWNER SUITE & 100-ROLLING SNAPSHOT INTERACTION BUTTONS
    // ==========================================
    if (interaction.isButton() && interaction.customId.startsWith('ezal_')) {
      const { isBotOwnerSync } = await import('../utils/helpers.js');
      if (!isBotOwnerSync(interaction.user.id)) {
        return interaction.reply({
          content: '-# You lack authorization for the Ezal Owner Suite. Clearance restricted to Bot Owner.',
          flags: MessageFlags.Ephemeral
        });
      }

      const { getEhelpPagePayload, handleTakeSnapshot, handleSnapshotsList, handleEzalRuntimeInteraction } = await import('../commands/ezal.js');

      if (
        interaction.customId === 'ezal_home' ||
        interaction.customId === 'ezal_jump_4' ||
        /^ezal_(?:prev|next)_[1-5]$/.test(interaction.customId) ||
        /^ezal_p[1-5]$/.test(interaction.customId) ||
        interaction.customId.startsWith('ezal_rt_')
      ) {
        return handleEzalRuntimeInteraction(interaction);
      }

      if (interaction.customId === 'ezal_takesnap') {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => null);
        const targetGuild = interaction.guild;
        if (!targetGuild) {
          return interaction.editReply({ content: 'Run this button inside a server or execute `ezal snapshot <serverId>`.' });
        }
        return handleTakeSnapshot({
          author: interaction.user,
          guild: targetGuild,
          client: interaction.client,
          reply: p => interaction.editReply(p)
        }, [targetGuild.id]);
      }

      if (interaction.customId === 'ezal_viewsnaps') {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => null);
        const targetGuild = interaction.guild;
        if (!targetGuild) {
          return interaction.editReply({ content: 'Run this button inside a server or execute `ezal snapshots <serverId>`.' });
        }
        return handleSnapshotsList({
          author: interaction.user,
          guild: targetGuild,
          client: interaction.client,
          reply: p => interaction.editReply(p)
        }, [targetGuild.id]);
      }

      if (interaction.customId === 'ezal_close') {
        return interaction.message.delete().catch(() => null);
      }
    }

    if (interaction.isButton() && (interaction.customId === 'hud_mode_telemetry' || interaction.customId === 'hud_mode_server' || interaction.customId === 'hud_mode_defcon' || interaction.customId === 'hud_mode_omni' || interaction.customId === 'dash_refresh')) {
      await interaction.deferUpdate().catch(() => null);
      if (interaction.customId === 'hud_mode_omni' || interaction.customId === 'dash_refresh') {
        const { buildDashboardResponse } = await import('../commands/dashboard.js');
        const result = await buildDashboardResponse(interaction.guild, interaction.client, interaction.user);
        return interaction.editReply(result).catch(() => null);
      }
      const { buildHudResponse } = await import('../commands/hud.js');
      const mode = interaction.customId.replace('hud_mode_', '');
      const result = await buildHudResponse(interaction.guild, interaction.client, mode, interaction.user);
      return interaction.editReply(result).catch(() => null);
    }

    if (interaction.isButton() && interaction.customId === 'dash_defcon_knowmore') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => null);
      const { buildDefconIntelContainer } = await import('../commands/dashboard.js');
      const prefix = interaction.guild?.id ? (db.getGuildConfig(interaction.guild.id)?.prefix || '!') : '!';
      const container = buildDefconIntelContainer(prefix);
      return interaction.editReply({ components: [container], flags: MessageFlags.IsComponentsV2 }).catch(() => null);
    }

    if (interaction.isButton() && interaction.customId === 'dash_tab_commands') {
      await interaction.deferUpdate().catch(() => null);
      const { buildDashboardCommandsResponse } = await import('../commands/dashboard.js');
      const result = await buildDashboardCommandsResponse(interaction.guild, interaction.client);
      return interaction.editReply(result).catch(() => null);
    }

    if (interaction.isStringSelectMenu() && interaction.customId === 'dash_cmd_suite_select') {
      await interaction.deferUpdate().catch(() => null);
      const moduleId = interaction.values?.[0] || '';
      const { buildDashboardCommandsResponse } = await import('../commands/dashboard.js');
      const result = await buildDashboardCommandsResponse(interaction.guild, interaction.client, { moduleId });
      return interaction.editReply(result).catch(() => null);
    }

    if (interaction.isButton() && interaction.customId === 'dash_cmd_search_modal') {
      const modal = new ModalBuilder().setCustomId('dash_modal_cmd_search').setTitle('Find Any Command or Alias');
      modal.addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('query')
            .setLabel('Command name, alias, or keyword')
            .setPlaceholder('e.g. vcshield, sticky, autonick, slogs, ban, mute')
            .setStyle(TextInputStyle.Short)
            .setRequired(true)
            .setMaxLength(64)
        )
      );
      return interaction.showModal(modal);
    }

    if (interaction.isModalSubmit() && interaction.customId === 'dash_modal_cmd_search') {
      await interaction.deferUpdate().catch(() => null);
      const query = interaction.fields.getTextInputValue('query')?.trim() || '';
      const { buildDashboardCommandsResponse } = await import('../commands/dashboard.js');
      const result = await buildDashboardCommandsResponse(interaction.guild, interaction.client, { query });
      return interaction.editReply(result).catch(() => null);
    }

    if (interaction.isButton() && interaction.customId === 'dash_tab_config') {
      await interaction.deferUpdate().catch(() => null);
      const { buildDashboardConfigResponse } = await import('../commands/dashboard.js');
      const result = await buildDashboardConfigResponse(interaction.guild, interaction.client, interaction.user);
      return interaction.editReply(result).catch(() => null);
    }

    if (interaction.isButton() && interaction.customId === 'dash_cfg_voice_sticky') {
      await interaction.deferUpdate().catch(() => null);
      const { buildDashboardVoiceStickyResponse } = await import('../commands/dashboard.js');
      const result = await buildDashboardVoiceStickyResponse(interaction.guild);
      if (result) return interaction.editReply(result).catch(() => null);
      return;
    }

    if (interaction.isStringSelectMenu() && interaction.customId === 'dash_cfg_toggle_select') {
      const { canConfigureFromDashboard, buildDashboardConfigResponse } = await import('../commands/dashboard.js');
      if (!canConfigureFromDashboard(interaction.guild, interaction.user)) {
        return interaction.reply({
          ...cv2.danger('Access Denied', `${formatUserLink(interaction.user, interaction.guild)} Only **Server Owner**, **Extra Owners**, or **Bot Owner** can toggle configurations from the dashboard.`),
          flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
        }).catch(() => null);
      }
      await interaction.deferUpdate().catch(() => null);
      const key = interaction.values?.[0];
      const cfg = db.getGuildConfig(interaction.guild.id);
      let label = key;
      let nextState = false;
      if (key === 'autonick') {
        const cur = cfg.autonick || { enabled: false, prefix: '', suffix: '', layout: '{name}' };
        nextState = !cur.enabled;
        db.updateGuildConfig(interaction.guild.id, { autonick: { ...cur, enabled: nextState } });
        label = 'Auto-Nickname Enforcer';
      } else if (key === 'shortcutsEnabled') {
        nextState = !(cfg.shortcutsEnabled !== false);
        db.updateGuildConfig(interaction.guild.id, { shortcutsEnabled: nextState });
        label = 'Shortcut Commands';
      } else if (key === 'antiLinkEnabled') {
        const cur = cfg.allowAllLinks !== true && cfg.antiLinkEnabled !== false;
        nextState = !cur;
        db.updateGuildConfig(interaction.guild.id, { antiLinkEnabled: nextState, allowAllLinks: !nextState });
      } else if (key === 'antiInviteEnabled') {
        const cur = cfg.allowInvitesGlobally !== true && cfg.antiInviteEnabled !== false;
        nextState = !cur;
        db.updateGuildConfig(interaction.guild.id, { antiInviteEnabled: nextState, allowInvitesGlobally: !nextState });
      } else if (key === 'antiSpamEnabled' || key === 'antiFloodEnabled') {
        const cur = cfg.antiFloodEnabled === true || cfg.antiSpamEnabled === true || (cfg.antiFloodEnabled !== false && cfg.antiSpamEnabled !== false);
        nextState = !cur;
        db.updateGuildConfig(interaction.guild.id, { antiSpamEnabled: nextState, antiFloodEnabled: nextState });
      } else if (key === 'wordFilterEnabled') {
        nextState = !(cfg.wordFilterEnabled !== false);
        db.updateGuildConfig(interaction.guild.id, { wordFilterEnabled: nextState });
      } else if (['antiGhostPing', 'antiSpamMentionEnabled', 'aiToxicityEnabled', 'raidAutoShield', 'autoVcStatus'].includes(key)) {
        nextState = !cfg[key];
        db.updateGuildConfig(interaction.guild.id, { [key]: nextState });
      }
      const feedback = `Updated **${label}** to \`${nextState ? 'ENABLED' : 'DISABLED'}\` (${formatUserLink(interaction.user, interaction.guild)})`;
      const result = await buildDashboardConfigResponse(interaction.guild, interaction.client, interaction.user, feedback);
      return interaction.editReply(result).catch(() => null);
    }

    if (interaction.isButton() && interaction.customId === 'dash_cfg_modal_core') {
      const { canConfigureFromDashboard } = await import('../commands/dashboard.js');
      if (!canConfigureFromDashboard(interaction.guild, interaction.user)) {
        return interaction.reply({
          ...cv2.danger('Access Denied', `${formatUserLink(interaction.user, interaction.guild)} Only **Server Owner**, **Extra Owners**, or **Bot Owner** can edit core server configuration.`),
          flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
        }).catch(() => null);
      }
      const cfg = db.getGuildConfig(interaction.guild.id);
      const modal = new ModalBuilder().setCustomId('dash_modal_cfg_core').setTitle('Edit Core Configuration');
      modal.addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder().setCustomId('prefix').setLabel('Command Prefix (1-5 chars)').setStyle(TextInputStyle.Short).setValue(cfg.prefix || '!').setRequired(true).setMaxLength(5)
        ),
        new ActionRowBuilder().addComponents(
          new TextInputBuilder().setCustomId('accent').setLabel('Accent Hex Color (#RRGGBB)').setStyle(TextInputStyle.Short).setValue(cfg.accentColor || '#00F0FF').setRequired(false).setMaxLength(7)
        ),
        new ActionRowBuilder().addComponents(
          new TextInputBuilder().setCustomId('maxwarns').setLabel('Max Warnings Before Auto-Action (1-25)').setStyle(TextInputStyle.Short).setValue(String(cfg.maxWarnings ?? 3)).setRequired(true).setMaxLength(2)
        )
      );
      return interaction.showModal(modal);
    }

    if (interaction.isModalSubmit() && interaction.customId === 'dash_modal_cfg_core') {
      const { canConfigureFromDashboard, buildDashboardConfigResponse } = await import('../commands/dashboard.js');
      if (!canConfigureFromDashboard(interaction.guild, interaction.user)) {
        return interaction.reply({
          ...cv2.danger('Access Denied', 'Insufficient clearance to update core configuration.'),
          flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
        }).catch(() => null);
      }
      await interaction.deferUpdate().catch(() => null);
      const nextPrefix = interaction.fields.getTextInputValue('prefix')?.trim().slice(0, 5) || '!';
      const rawAccent = interaction.fields.getTextInputValue('accent')?.trim() || '';
      const nextAccent = /^#[0-9a-f]{6}$/i.test(rawAccent) ? rawAccent.toUpperCase() : null;
      const nextWarns = Math.max(1, Math.min(25, Number.parseInt(interaction.fields.getTextInputValue('maxwarns'), 10) || 3));
      const updates = { prefix: nextPrefix, maxWarnings: nextWarns };
      if (nextAccent) updates.accentColor = nextAccent;
      db.updateGuildConfig(interaction.guild.id, updates);
      const feedback = `Saved Prefix \`${nextPrefix}\`, Accent \`${nextAccent || 'unchanged'}\`, Max Warnings \`${nextWarns}\` (${formatUserLink(interaction.user, interaction.guild)})`;
      const result = await buildDashboardConfigResponse(interaction.guild, interaction.client, interaction.user, feedback);
      return interaction.editReply(result).catch(() => null);
    }

    if (interaction.isButton() && interaction.customId === 'dash_weblogin') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => null);
      const { getGuildClearance, getAccessibleGuilds, createMagicLoginToken, resolvePublicDashboardUrl } = await import('../web/auth.js');
      const { buildPrivateMagicCard } = await import('../commands/weblogin.js');
      const user = interaction.user;
      const guild = interaction.guild || null;
      let clearance = guild ? await getGuildClearance(guild, user.id) : null;
      if (!clearance && !guild) {
        const accessible = await getAccessibleGuilds(interaction.client, user.id);
        if (accessible.length > 0) clearance = { roleLabel: accessible[0].roleLabel };
      }
      if (!clearance) {
        return interaction.editReply(cv2.danger(
          'Access Denied | <a:04_cross_circle:1565665644806934639>',
          `${formatUserLink(user, guild)} Web Dashboard login is strictly limited by Athena Ownership Mode to **Server Owners**, **Extra Owners**, and **Bot Owners**.`
        )).catch(() => null);
      }
      const diag = await resolvePublicDashboardUrl({ allowTunnel: process.env.WEBLOGIN_AUTO_TUNNEL !== '0' });
      const magic = createMagicLoginToken(user.id, guild?.id || null);
      const payload = buildPrivateMagicCard(user, guild, magic, clearance, diag);
      return interaction.editReply(payload).catch(() => null);
    }

    // ==========================================
    // AIMODE CONVERSATIONAL AI CHANNEL CONTROLS
    // ==========================================
    if (
      (interaction.isChannelSelectMenu?.() && interaction.customId === 'aimode_channel_select') ||
      (interaction.isButton() && ['aimode_toggle_btn', 'aimode_bind_here', 'aimode_mention_toggle', 'aimode_unbind_all'].includes(interaction.customId))
    ) {
      const { canManageAiMode, buildAiModePanel } = await import('../commands/ask.js');
      if (!interaction.guild || !canManageAiMode(interaction.guild, interaction.member, interaction.user)) {
        return interaction.reply({
          ...cv2.danger('Access Denied', `${formatUserLink(interaction.user, interaction.guild)} Only **Extra Owners**, **Server Owner**, or **Bot Owner** can modify Athena AI Mode settings.`),
          flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
        }).catch(() => null);
      }

      await interaction.deferUpdate().catch(() => null);
      const gid = interaction.guild.id;
      let notice = '';

      if (interaction.customId === 'aimode_channel_select') {
        const pickedIds = Array.isArray(interaction.values) ? interaction.values.filter(id => /^\d{15,22}$/.test(id)).slice(0, 5) : [];
        db.setAiChannels(gid, pickedIds, pickedIds.length > 0 ? { aiModeEnabled: true } : {});
        if (pickedIds.length > 0) {
          const chLinks = pickedIds.map(id => {
            const ch = interaction.guild.channels.cache.get(id);
            return ch ? formatChannelLink(ch, interaction.guild) : `\`${id}\``;
          }).join(', ');
          notice = `AI Mode active & bound to ${chLinks}.`;
        } else {
          notice = 'Cleared bound AI channels.';
        }
      } else if (interaction.customId === 'aimode_toggle_btn') {
        const cfg = db.getGuildConfig(gid);
        const nextOn = !cfg.aiModeEnabled;
        db.updateGuildConfig(gid, { aiModeEnabled: nextOn });
        notice = nextOn ? 'Conversational AI Mode enabled!' : 'Conversational AI Mode disabled.';
      } else if (interaction.customId === 'aimode_bind_here') {
        const existing = db.getAiChannels(gid);
        const nextIds = existing.includes(interaction.channel.id) ? existing : [...existing, interaction.channel.id];
        db.setAiChannels(gid, nextIds, { aiModeEnabled: true });
        notice = `Bound ${formatChannelLink(interaction.channel, interaction.guild)} and enabled AI Mode!`;
      } else if (interaction.customId === 'aimode_mention_toggle') {
        const cfg = db.getGuildConfig(gid);
        const nextMention = !(cfg.aiMentionEnabled !== false);
        db.updateGuildConfig(gid, { aiMentionEnabled: nextMention });
        notice = `@Mention & reply conversations set to \`${nextMention ? 'ENABLED' : 'BOUND CHANNELS ONLY'}\`.`;
      } else if (interaction.customId === 'aimode_unbind_all') {
        db.setAiChannels(gid, []);
        notice = 'Unbound all dedicated AI channels.';
      }

      const panel = await buildAiModePanel(interaction.guild, notice);
      return interaction.editReply(panel).catch(() => null);
    }

    if (interaction.isButton() && interaction.customId === 'play_tactical_dispatch') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => null);
      const { dispatchTacticalAudioToVc, createTacticalDispatchAttachment, TACTICAL_DISPATCH_SCRIPTS } = await import('../utils/tacticalAudio.js');
      const lockdown = db.getLockdownSnapshot(interaction.guild?.id);
      const isEmergency = Boolean(db.getEmergencyState(interaction.guild?.id));
      
      let script = 'Athena Prime Defense Matrix online. Operational status nominal. All perimeter shields locked and 32 security modules active.';
      if (isEmergency) script = TACTICAL_DISPATCH_SCRIPTS.panic;
      else if (lockdown) script = lockdown.tier === 1 ? TACTICAL_DISPATCH_SCRIPTS.lockdown_tier1 : lockdown.tier === 2 ? TACTICAL_DISPATCH_SCRIPTS.lockdown_tier2 : TACTICAL_DISPATCH_SCRIPTS.lockdown_tier3;

      if (interaction.member?.voice?.channel) {
        await dispatchTacticalAudioToVc(interaction.member, script);
        return interaction.editReply({
          content: `### Tactical Audio Briefing | <a:03_tick_circle:1565665642084827206>\n> <a:uptime:1552608831060844575> **Broadcasting live defense dispatch to ${formatChannelLink(interaction.member.voice.channel, interaction.guild)}...**\n> -# Script: *"${script}"*`
        });
      } else {
        const audioAtt = await createTacticalDispatchAttachment(script);
        return interaction.editReply({
          content: `### Tactical Audio Briefing | <a:03_tick_circle:1565665642084827206>\n> <a:uptime:1552608831060844575> **Synthesized Tactical Military Audio Dispatch.**\n> -# Join any Voice Channel to have Athena broadcast this dispatch live on command.\n> -# Script: *"${script}"*`,
          files: audioAtt ? [audioAtt] : []
        });
      }
    }


    
    // ==========================================
    // PING ALERTS SYSTEM (DM & Guild CV2 Safe)
    // ==========================================
    if (interaction.isButton() && interaction.customId === 'ping_ack') {
      try {
        const payload = cv2.success(
          `Notification Acknowledged | <a:03_tick_circle:1565665642084827206>`,
          `> <a:uptime:1552608831060844575> **Status:** Notification acknowledged cleanly.\n-# Action by ${formatUserLink(interaction.user, interaction.guild)}`,
          [],
          'Athena Prime Notification'
        );
        await interaction.update({ ...payload, flags: MessageFlags.IsComponentsV2 });
      } catch (err) {
        if (!interaction.replied && !interaction.deferred) {
          await interaction.reply({ content: '-# <a:03_tick_circle:1565665642084827206> Notification acknowledged.', flags: MessageFlags.Ephemeral }).catch(() => null);
        }
      }
      return;
    }

    if (interaction.isButton() && interaction.customId.startsWith('ping_block_')) {
      const guildId = interaction.customId.split('_')[2];
      if (!guildId) {
        return interaction.reply({ content: '-# <a:04_cross_circle:1565665644806934639> Could not resolve server ID for alert block.', flags: MessageFlags.Ephemeral }).catch(() => null);
      }
      db.addPingAlertBlock(interaction.user.id, guildId);
      const guildName = interaction.client.guilds?.cache?.get(guildId)?.name || `Server \`${guildId}\``;
      try {
        const payload = cv2.success(
          `Server Ping Alerts Blocked | <a:03_tick_circle:1565665642084827206>`,
          `> <a:target_blink:1565667466984554588> **Muted Server:** **${guildName}** (\`${guildId}\`)\n` +
          `> <a:target_blink:1565667466984554588> You will no longer receive DM ping notifications from this server.\n` +
          `> <a:target_blink:1565667466984554588> **How to Unblock:** Click **Unblock Server Messages** below anytime, or run \`!unblockpings ${guildId}\` / \`!pingalerts\` (in DMs or server chat).`,
          [],
          'Athena Prime Notification'
        );
        const container = payload.components[0];
        if (Array.isArray(container?.components)) {
          container.components.splice(Math.max(1, container.components.length - 2), 0, { type: 14, divider: true }, {
            type: 1,
            components: [
              { type: 2, style: 3, label: 'Unblock Server Messages', custom_id: `ping_unblock_${guildId}` }
            ]
          });
        }
        await interaction.update({ ...payload, flags: MessageFlags.IsComponentsV2 });
      } catch (err) {
        if (!interaction.replied && !interaction.deferred) {
          await interaction.reply({ content: `-# <a:03_tick_circle:1565665642084827206> Server ping notifications muted. Run \`!unblockpings ${guildId}\` anytime to unblock.`, flags: MessageFlags.Ephemeral }).catch(() => null);
        }
      }
      return;
    }

    if (interaction.isButton() && interaction.customId.startsWith('ping_unblock_')) {
      const guildId = interaction.customId.split('_')[2];
      if (!guildId) {
        return interaction.reply({ content: '-# <a:04_cross_circle:1565665644806934639> Could not resolve server ID to unblock.', flags: MessageFlags.Ephemeral }).catch(() => null);
      }
      db.removePingAlertBlock(interaction.user.id, guildId);
      const guildName = interaction.client.guilds?.cache?.get(guildId)?.name || `Server \`${guildId}\``;
      try {
        const payload = cv2.success(
          `Server Ping Alerts Unblocked | <a:03_tick_circle:1565665642084827206>`,
          `> <a:target_blink:1565667466984554588> **Restored Server:** **${guildName}** (\`${guildId}\`)\n` +
          `> <a:target_blink:1565667466984554588> You will receive DM ping notifications again whenever tagged in this server.\n` +
          `> <a:target_blink:1565667466984554588> Manage all muted servers anytime via \`!pingalerts\` or \`!unblockpings\`.`,
          [],
          'Athena Prime Notification'
        );
        const container = payload.components[0];
        if (Array.isArray(container?.components)) {
          container.components.splice(Math.max(1, container.components.length - 2), 0, { type: 14, divider: true }, {
            type: 1,
            components: [
              { type: 2, style: 2, label: 'Block Server Messages', custom_id: `ping_block_${guildId}` }
            ]
          });
        }
        await interaction.update({ ...payload, flags: MessageFlags.IsComponentsV2 });
      } catch (err) {
        if (!interaction.replied && !interaction.deferred) {
          await interaction.reply({ content: `-# <a:03_tick_circle:1565665642084827206> Unblocked DM ping alerts for **${guildName}**.`, flags: MessageFlags.Ephemeral }).catch(() => null);
        }
      }
      return;
    }

    if (interaction.customId && interaction.customId.startsWith('pingalerts_')) {
      try {
        const { handlePingAlertsInteraction } = await import('../commands/dm.js');
        const handled = await handlePingAlertsInteraction(interaction);
        if (handled !== false) return;
      } catch (err) {
        console.error('[PingAlertsInteraction Error]', err);
      }
    }

    if (interaction.isButton() && interaction.customId.startsWith('ping_reply_')) {
      if (!isBotOwnerSync(interaction.user.id)) {
        return interaction.reply({ content: '-# <a:04_cross_circle:1565665644806934639> The Reply feature is strictly restricted to the Bot Owner.', flags: MessageFlags.Ephemeral }).catch(() => null);
      }
      const parts = interaction.customId.split('_');
      const channelId = parts[2] || '';
      const messageId = parts[3] || '';
      if (!/^\d{15,22}$/.test(channelId)) {
        return interaction.reply({ content: '-# <a:04_cross_circle:1565665644806934639> Invalid destination channel ID on notification button.', flags: MessageFlags.Ephemeral }).catch(() => null);
      }

      const modal = new ModalBuilder()
        .setCustomId(`ping_modal_reply_${channelId}_${messageId}`)
        .setTitle('Reply to Ping (Owner Only)');
      modal.addComponents(new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('reply_text').setLabel('Your Reply').setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(2000)
      ));
      return interaction.showModal(modal).catch(async () => {
        if (!interaction.replied && !interaction.deferred) {
          await interaction.reply({ content: '-# <a:04_cross_circle:1565665644806934639> Could not open reply modal right now. Please try clicking again.', flags: MessageFlags.Ephemeral }).catch(() => null);
        }
      });
    }

    if (interaction.isModalSubmit() && interaction.customId.startsWith('ping_modal_reply_')) {
      if (!isBotOwnerSync(interaction.user.id)) {
        return interaction.reply({ content: '-# <a:04_cross_circle:1565665644806934639> The Reply feature is strictly restricted to the Bot Owner.', flags: MessageFlags.Ephemeral }).catch(() => null);
      }
      const parts = interaction.customId.split('_');
      const channelId = parts[3];
      const messageId = parts[4];
      const replyText = interaction.fields.getTextInputValue('reply_text');

      await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => null);
      try {
        const client = interaction.client;
        const channel = client.channels.cache.get(channelId) || await client.channels.fetch(channelId).catch(() => null);
        if (!channel || typeof channel.send !== 'function') {
          return interaction.editReply({ content: '-# <a:04_cross_circle:1565665644806934639> Failed to send reply: Destination channel not found or inaccessible.' }).catch(() => null);
        }

        let sent = null;
        if (messageId && /^\d{15,22}$/.test(messageId)) {
          sent = await channel.send({
            content: replyText,
            reply: { messageReference: messageId, failIfNotExists: false }
          }).catch(() => null);
        }
        if (!sent) {
          sent = await channel.send({ content: replyText }).catch(() => null);
        }
        if (sent) {
          return interaction.editReply({ content: `-# <a:03_tick_circle:1565665642084827206> Reply delivered cleanly to ${formatChannelLink(channel, channel.guild)}!` }).catch(() => null);
        }
        return interaction.editReply({ content: '-# <a:04_cross_circle:1565665644806934639> Failed to send message to the destination channel (check Send Messages permissions).' }).catch(() => null);
      } catch (e) {
        console.error('[ping_modal_reply] Error:', e);
        return interaction.editReply({ content: '-# <a:04_cross_circle:1565665644806934639> Unexpected error while sending reply.' }).catch(() => null);
      }
    }

    // Image Search Interactive Navigation Buttons (Works in both Guilds & DMs)
    if (interaction.isButton() && interaction.customId && (interaction.customId.startsWith('img:') || interaction.customId.startsWith('img_'))) {
      const customId = interaction.customId;
      try {
        const {
          buildImageResultPayload,
          imageSessions,
          getOrRecoverSession,
          fetchFreshBatchForSession,
          extractQueryFromMessage
        } = await import('../utils/imageSearch.js');

        let action = 'next';
        let sessionId = '';
        let targetIndex = 0;

        if (customId.startsWith('img:')) {
          const parts = customId.split(':');
          action = parts[1] || 'next';
          sessionId = parts[2] || '';
          targetIndex = parseInt(parts[3]) || 0;
        } else if (customId.startsWith('img_rand_')) {
          action = 'rand';
          sessionId = customId.replace('img_rand_', '');
        } else if (customId.startsWith('img_prev_')) {
          action = 'prev';
          const rem = customId.replace('img_prev_', '');
          const lastUnderscore = rem.lastIndexOf('_');
          sessionId = rem.substring(0, lastUnderscore);
          targetIndex = parseInt(rem.substring(lastUnderscore + 1)) || 0;
        } else if (customId.startsWith('img_next_')) {
          action = 'next';
          const rem = customId.replace('img_next_', '');
          const lastUnderscore = rem.lastIndexOf('_');
          sessionId = rem.substring(0, lastUnderscore);
          targetIndex = parseInt(rem.substring(lastUnderscore + 1)) || 0;
        }

        const fallbackQuery = extractQueryFromMessage(interaction.message);

        if (action === 'fresh') {
          await interaction.deferUpdate().catch(() => null);
          const session = await fetchFreshBatchForSession(sessionId, fallbackQuery);
          if (session && session.results.length > 0) {
            const payload = buildImageResultPayload(session.id || sessionId, 0);
            return await interaction.editReply(payload);
          }
          return await interaction.followUp({
            content: '-# <a:exclamation_outline1:1565666739356827759> Unable to fetch a fresh batch of images at this moment.',
            flags: MessageFlags.Ephemeral
          }).catch(() => null);
        }

        let session = imageSessions.get(sessionId);
        if (!session || !session.results || session.results.length === 0) {
          if (fallbackQuery) {
            await interaction.deferUpdate().catch(() => null);
            session = await getOrRecoverSession(sessionId, fallbackQuery);
            if (session && session.results.length > 0) {
              const reqIdx = action === 'rand'
                ? Math.floor(Math.random() * session.results.length)
                : targetIndex;
              const payload = buildImageResultPayload(session.id || sessionId, reqIdx);
              return await interaction.editReply(payload);
            }
            return await interaction.followUp({
              content: '-# <a:exclamation_outline1:1565666739356827759> Could not recover web images right now. Please run `!image <query>` again.',
              flags: MessageFlags.Ephemeral
            }).catch(() => null);
          }
          return await interaction.reply({
            content: '-# <a:exclamation_outline1:1565666739356827759> Image search session expired. Please run a new `!image <query>` command.',
            flags: MessageFlags.Ephemeral
          }).catch(() => null);
        }

        let nextIdx = targetIndex;
        if (action === 'rand') {
          nextIdx = Math.floor(Math.random() * session.results.length);
          if (session.results.length > 1 && nextIdx === session.index) {
            nextIdx = (nextIdx + 1) % session.results.length;
          }
        }
        const payload = buildImageResultPayload(sessionId, nextIdx);
        return await interaction.update(payload);
      } catch (err) {
        console.error('[ImageInteraction Error]', err);
        if (interaction.isRepliable()) {
          const msg = '-# <a:04_cross_circle:1565665644806934639> Could not load that image result cleanly. Try clicking Next or Fresh Batch again.';
          if (interaction.deferred || interaction.replied) {
            await interaction.followUp({ content: msg, flags: MessageFlags.Ephemeral }).catch(() => null);
          } else {
            await interaction.reply({ content: msg, flags: MessageFlags.Ephemeral }).catch(() => null);
          }
        }
      }
      return;
    }

    // Federated GIF Search Interactive Navigation Buttons (Works in both Guilds & DMs)
    if (interaction.isButton() && interaction.customId && interaction.customId.startsWith('gif:')) {
      const customId = interaction.customId;
      try {
        const {
          buildGifResultPayload,
          gifSessions,
          getOrRecoverGifSession,
          fetchFreshBatchForGifSession,
          extractQueryFromGifMessage,
          extractMetadataFromGifMessage
        } = await import('../utils/gifSearch.js');

        const parts = customId.split(':');
        const action = parts[1] || 'next';
        const sessionId = parts[2] || '';
        const targetIndex = parseInt(parts[3]) || 0;

        const meta = extractMetadataFromGifMessage(interaction.message);
        const fallbackQuery = meta.query || extractQueryFromGifMessage(interaction.message);

        if (action === 'fresh') {
          await interaction.deferUpdate().catch(() => null);
          const session = await fetchFreshBatchForGifSession(sessionId, fallbackQuery, meta);
          if (session && session.results.length > 0) {
            const payload = buildGifResultPayload(session.id || sessionId, 0);
            return await interaction.editReply(payload);
          }
          return await interaction.followUp({
            content: '-# <a:exclamation_outline1:1565666739356827759> Unable to fetch a fresh batch of GIFs at this moment.',
            flags: MessageFlags.Ephemeral
          }).catch(() => null);
        }

        let session = gifSessions.get(sessionId);
        if (!session || !session.results || session.results.length === 0) {
          if (fallbackQuery) {
            await interaction.deferUpdate().catch(() => null);
            session = await getOrRecoverGifSession(sessionId, fallbackQuery, meta);
            if (session && session.results.length > 0) {
              const reqIdx = action === 'rand'
                ? Math.floor(Math.random() * session.results.length)
                : targetIndex;
              const payload = buildGifResultPayload(session.id || sessionId, reqIdx);
              return await interaction.editReply(payload);
            }
            return await interaction.followUp({
              content: '-# <a:exclamation_outline1:1565666739356827759> Could not recover GIF session right now. Please run `!gif <query>` again.',
              flags: MessageFlags.Ephemeral
            }).catch(() => null);
          }
          return await interaction.reply({
            content: '-# <a:exclamation_outline1:1565666739356827759> GIF search session expired. Please run a new `!gif <query>` command.',
            flags: MessageFlags.Ephemeral
          }).catch(() => null);
        }

        let nextIdx = targetIndex;
        if (action === 'rand') {
          nextIdx = Math.floor(Math.random() * session.results.length);
          if (session.results.length > 1 && nextIdx === session.index) {
            nextIdx = (nextIdx + 1) % session.results.length;
          }
        }
        const payload = buildGifResultPayload(sessionId, nextIdx);
        return await interaction.update(payload);
      } catch (err) {
        console.error('[GifInteraction Error]', err);
        if (interaction.isRepliable()) {
          const msg = '-# <a:04_cross_circle:1565665644806934639> Could not update GIF preview cleanly. Please try again.';
          if (interaction.deferred || interaction.replied) {
            await interaction.followUp({ content: msg, flags: MessageFlags.Ephemeral }).catch(() => null);
          } else {
            await interaction.reply({ content: msg, flags: MessageFlags.Ephemeral }).catch(() => null);
          }
        }
      }
      return;
    }

    // Member Introductions Interactive Panel, Modal & Wave Controls
    if (interaction.customId && interaction.customId.startsWith('intro_')) {
      try {
        const { handleIntroInteraction } = await import('../commands/intro.js');
        const handled = await handleIntroInteraction(interaction);
        if (handled !== false) return;
      } catch (err) {
        console.error('[IntroInteraction Error]', err);
        if (interaction.isRepliable()) {
          const errMsg = '-# <a:04_cross_circle:1565665644806934639> Could not process introduction action right now. Please try again.';
          if (interaction.deferred || interaction.replied) {
            await interaction.followUp({ content: errMsg, flags: MessageFlags.Ephemeral }).catch(() => null);
          } else {
            await interaction.reply({ content: errMsg, flags: MessageFlags.Ephemeral }).catch(() => null);
          }
        }
      }
      return;
    }

    // ==========================================
    // CAPTCHA & MATH VERIFICATION MODAL SUBMISSION
    // ==========================================
    // --- UNIFIED VERIFICATION SYSTEM INTERACTIONS ---
    if (interaction.customId && interaction.customId.startsWith('verify_')) {
      import('../commands/verify.js')
        .then(m => m.handleVerifyInteraction(interaction))
        .catch(e => console.error('[Verify Router Error]:', e));
      return;
    }

    if (interaction.isModalSubmit() && (interaction.customId === 'verify_captcha_modal' || interaction.customId === 'verify_math_modal')) {
      const isMath = interaction.customId === 'verify_math_modal';
      const input = interaction.fields.getTextInputValue(isMath ? 'math_solution' : 'captcha_solution');
      const isValid = validateAnswer(interaction.guild.id, interaction.user.id, input);

      const verifyData = db.getVerification(interaction.guild.id);
      if (!isValid) {
        return interaction.reply({
          ...cv2.asEphemeral(cv2.danger('Verification Failed', 'Incorrect challenge answer. Please click Authenticate Identity again to receive a fresh verification challenge.')),
          flags: MessageFlags.Ephemeral
        }).catch(() => null);
      }

      if (!verifyData || !verifyData.roleId) {
        return interaction.reply({ content: '-# **Verification system is not configured.**', flags: MessageFlags.Ephemeral }).catch(() => null);
      }

      try {
        const role = interaction.guild.roles.cache.get(verifyData.roleId) || await interaction.guild.roles.fetch(verifyData.roleId).catch(() => null);
        if (!role) {
          return interaction.reply({ content: '-# **The verification role no longer exists.**', flags: MessageFlags.Ephemeral }).catch(() => null);
        }
        await interaction.member.roles.add(role);
        return interaction.reply({
          ...cv2.asEphemeral(cv2.success('Identity Authenticated', 'Challenge solution validated! You have been granted access to the server.')),
          flags: MessageFlags.Ephemeral
        }).catch(() => null);
      } catch (err) {
        return interaction.reply({ content: '-# **Failed to assign verification role. Ensure bot role is higher than the verification role.**', flags: MessageFlags.Ephemeral }).catch(() => null);
      }
    }

    // ==========================================
    // STUDIO CONTAINER MODAL & BUTTON
    // ==========================================
    if (interaction.isButton() && interaction.customId === 'studio_open_builder') {
      const modal = new ModalBuilder()
        .setCustomId(`studio_modal_${Date.now()}`)
        .setTitle('Container & Embed Studio');
      const titleInput = new TextInputBuilder()
        .setCustomId('studio_title')
        .setLabel('Container Heading / Title')
        .setStyle(TextInputStyle.Short)
        .setPlaceholder('e.g. Official Server Announcement')
        .setRequired(true)
        .setMaxLength(100);
      const descInput = new TextInputBuilder()
        .setCustomId('studio_description')
        .setLabel('Body Description (Markdown supported)')
        .setStyle(TextInputStyle.Paragraph)
        .setPlaceholder('Enter your formatted message body here...')
        .setRequired(true)
        .setMaxLength(3000);
      const templateIdInput = new TextInputBuilder()
        .setCustomId('studio_template_id')
        .setLabel('Save as Template ID (lowercase, no spaces)')
        .setStyle(TextInputStyle.Short)
        .setPlaceholder('e.g. rules_update or welcome_event')
        .setRequired(false)
        .setMaxLength(32);
      const footerInput = new TextInputBuilder()
        .setCustomId('studio_footer')
        .setLabel('Custom Footer Note')
        .setStyle(TextInputStyle.Short)
        .setPlaceholder('e.g. Athena Bulletproof Defense')
        .setRequired(false)
        .setMaxLength(100);
      modal.addComponents(
        new ActionRowBuilder().addComponents(titleInput),
        new ActionRowBuilder().addComponents(descInput),
        new ActionRowBuilder().addComponents(templateIdInput),
        new ActionRowBuilder().addComponents(footerInput)
      );
      return interaction.showModal(modal).catch(() => null);
    }

    if (interaction.isModalSubmit() && interaction.customId.startsWith('studio_')) {
      const title = interaction.fields.getTextInputValue('studio_title');
      const description = interaction.fields.getTextInputValue('studio_description');
      const templateId = interaction.fields.getTextInputValue('studio_template_id')?.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
      const footer = interaction.fields.getTextInputValue('studio_footer')?.trim();

      if (templateId) {
        db.saveStudioTemplate(interaction.guild.id, templateId, {
          title,
          description,
          footer
        });
      }

      const previewPayload = cv2.make(title, description, [], false, footer || 'Studio Container Preview');
      const confirmText = templateId ? `\n-# Saved to server templates as \`${templateId}\`. Dispatch with \`/studio action: send template_id: ${templateId}\`.` : '';

      return interaction.reply({
        content: `-# <a:03_tick_circle:1565665642084827206> **Container Studio Preview Generated:**${confirmText}`,
        components: previewPayload.components,
        flags: MessageFlags.Ephemeral
      }).catch(() => null);
    }

    // ==========================================
    // PERSISTENT HELP SYSTEM INTERACTIONS
    // ==========================================
    if (interaction.customId && interaction.customId.startsWith('help_')) {
      try {
        const { handleHelpInteraction } = await import('../commands/utility.js');
        if (handleHelpInteraction) {
          const handled = await handleHelpInteraction(interaction);
          if (handled) return;
        }
      } catch (e) {
        console.error('[InteractionCreate] Error handling help interaction:', e);
      }
    }

    // ==========================================
    // ROLEPLAY & AFFINITY SYSTEM INTERACTIONS
    // ==========================================
    if (interaction.customId && interaction.customId.startsWith('rp_')) {
      try {
        const { handleRoleplayButton } = await import('../utils/roleplayEngine.js');
        if (handleRoleplayButton) {
          const handled = await handleRoleplayButton(interaction);
          if (handled) return;
        }
      } catch (e) {
        console.error('[InteractionCreate] Error handling roleplay interaction:', e);
      }
    }

    // ==========================================
    // PERSISTENT ARCHITECTURE & EXPLAIN INTERACTIONS
    // ==========================================
    if (interaction.customId && (interaction.customId.startsWith('arch_') || interaction.customId.startsWith('explain_'))) {
      try {
        const { handleExplainInteraction } = await import('../commands/explain.js');
        if (handleExplainInteraction) {
          const handled = await handleExplainInteraction(interaction);
          if (handled) return;
        }
      } catch (e) {
        console.error('[InteractionCreate] Error handling explain interaction:', e);
      }
    }

    // ==========================================
    // --- MEDICAL AI COMPANION INTERACTIONS ---
    // ==========================================
    if (interaction.customId && interaction.customId.startsWith('med_')) {
      try {
        const { handleMedicalInteraction } = await import('../commands/medical.js');
        if (handleMedicalInteraction) {
          const handled = await handleMedicalInteraction(interaction);
          if (handled) return;
        }
      } catch (e) {
        console.error('[InteractionCreate] Error handling medical interaction:', e);
      }
    }

    // ==========================================
    // --- SERVER MANAGER INTERACTIONS ---
    // ==========================================
    if (interaction.customId && interaction.customId.startsWith('smgr_')) {
      try {
        const { handleServerManagerInteraction } = await import('../commands/servermanager.js');
        if (handleServerManagerInteraction) {
          const handled = await handleServerManagerInteraction(interaction);
          if (handled) return;
        }
      } catch (e) {
        console.error('[InteractionCreate] Error handling server manager interaction:', e);
      }
    }

    // ==========================================
    // --- LEARN MODE & HEURISTICS INTERACTIONS ---
    // ==========================================
    if (interaction.customId && (interaction.customId.startsWith('learn_') || interaction.customId.startsWith('lambda_'))) {
      try {
        const { handleLearnInteraction } = await import('../commands/learn.js');
        if (handleLearnInteraction) {
          const handled = await handleLearnInteraction(interaction);
          if (handled) return;
        }
      } catch (e) {
        console.error('[InteractionCreate] Error handling learn interaction:', e);
      }
    }

    // ==========================================
    // ATHENA EXPANSION SECURITY INTERACTIONS
    // ==========================================
    if (interaction.isButton() && interaction.customId) {
      const cid = interaction.customId;

      // 1. Ghost Honeypot Sentinel
      if (cid.startsWith('honeypot_')) {
        const { buildHoneypotPanel, setupHoneypot, removeHoneypot } = await import('../commands/honeypot.js');
        const guild = interaction.guild;
        if (!guild) return;
        const isAuth = isBotOwnerSync(interaction.user.id) || guild.ownerId === interaction.user.id || db.isExtraOwner(guild.id, interaction.user.id);
        if (!isAuth) {
          return interaction.reply({ content: `-# ${cv2.WRONG_EMOJI} Only the Server Owner or Extra Owners can configure Honeypots.`, flags: MessageFlags.Ephemeral });
        }
        await interaction.deferUpdate().catch(() => null);
        if (cid === 'honeypot_setup') {
          await setupHoneypot(guild, interaction.user);
        } else if (cid === 'honeypot_remove') {
          await removeHoneypot(guild);
        } else if (cid === 'honeypot_cycle_punish') {
          const cfg = db.getGuildConfig(guild.id);
          const current = (cfg.honeypotPunishment || 'ban').toLowerCase();
          const next = current === 'ban' ? 'timeout' : (current === 'timeout' ? 'kick' : 'ban');
          db.updateGuildConfig(guild.id, { honeypotPunishment: next });
        }
        const updatedPanel = buildHoneypotPanel(guild);
        return cv2.respond(interaction, updatedPanel, 7);
      }

      // 2. Exploit Scanner & Auto-Patch
      if (cid.startsWith('exploitscan_')) {
        const { buildExploitScanCard, executeAutoPatch } = await import('../commands/exploitscan.js');
        const guild = interaction.guild;
        if (!guild) return;
        const isAuth = isBotOwnerSync(interaction.user.id) || guild.ownerId === interaction.user.id || db.isExtraOwner(guild.id, interaction.user.id);
        if (!isAuth) {
          return interaction.reply({ content: '-# <:cross_red:1533860128015519895> Only the Server Owner or Extra Owners can patch server exploits.', flags: MessageFlags.Ephemeral });
        }
        await interaction.deferUpdate().catch(() => null);
        if (cid === 'exploitscan_autopatch') {
          await executeAutoPatch(guild, interaction.user);
        }
        const updatedCard = buildExploitScanCard(guild);
        return cv2.respond(interaction, updatedCard, 7);
      }

      // 3. Time-Machine Delta Rollback
      if (cid.startsWith('tm_restore_')) {
        const snapshotId = cid.replace('tm_restore_', '');
        const guild = interaction.guild;
        if (!guild) return;
        const isAuth = isBotOwnerSync(interaction.user.id) || guild.ownerId === interaction.user.id || db.isExtraOwner(guild.id, interaction.user.id);
        if (!isAuth) {
          return interaction.reply({ content: '-# <:cross_red:1533860128015519895> Only the Server Owner or Extra Owners can restore Time-Machine snapshots.', flags: MessageFlags.Ephemeral });
        }
        const snapshot = db.getTimeMachineSnapshot(guild.id, snapshotId);
        if (!snapshot) {
          return interaction.reply({ content: '-# Snapshot no longer exists in cache.', flags: MessageFlags.Ephemeral });
        }
        await interaction.deferUpdate().catch(() => null);
        const { restoreFromSnapshot } = await import('../commands/timemachine.js');
        const res = await restoreFromSnapshot(guild, snapshot);
        const doneCard = cv2.card(
          `Time-Machine Restoration Complete | ${cv2.TICK_EMOJI}`,
          `> -# <a:uptime:1552608831060844575> **Server Hierarchy Successfully Restored.**\n` +
          `> -# Restored \`${res.restoredRoles} roles\` and \`${res.restoredChannels} channels\`.`,
          [],
          'Athena Prime Security Suite • Time-Machine Engine'
        );
        return cv2.respond(interaction, doneCard, 7);
      }

      // 4. Staff Anomaly Sentry
      if (cid.startsWith('anomaly_')) {
        const guild = interaction.guild;
        if (!guild) return;
        const isAuth = isBotOwnerSync(interaction.user.id) || guild.ownerId === interaction.user.id || db.isExtraOwner(guild.id, interaction.user.id);
        if (!isAuth) {
          return interaction.reply({ content: '-# <:cross_red:1533860128015519895> Only the Server Owner and Extra Owners can manage Staff Anomaly controls.', flags: MessageFlags.Ephemeral });
        }
        const { buildAnomalyPanel } = await import('../commands/anomaly.js');
        if (cid === 'anomaly_toggle') {
          const cfg = db.getGuildConfig(guild.id);
          const current = Boolean(cfg.anomalyDetection?.enabled);
          db.updateAnomalyConfig(guild.id, { enabled: !current });
          await interaction.deferUpdate().catch(() => null);
          return cv2.respond(interaction, buildAnomalyPanel(guild), 7);
        }
        if (cid === 'anomaly_refresh') {
          await interaction.deferUpdate().catch(() => null);
          return cv2.respond(interaction, buildAnomalyPanel(guild), 7);
        }
        if (cid.startsWith('anomaly_restore_')) {
          const targetId = cid.replace('anomaly_restore_', '');
          const qRecord = db.cache.quarantines?.[guild.id]?.[targetId];
          const member = guild.members.cache.get(targetId) || await guild.members.fetch(targetId).catch(() => null);
          if (member && qRecord?.roles) {
            await member.roles.add(qRecord.roles, '[Athena Anomaly] Roles restored by Owner button authorization').catch(() => null);
          }
          if (db.cache.quarantines?.[guild.id]?.[targetId]) {
            delete db.cache.quarantines[guild.id][targetId];
            db.save();
          }
          await interaction.update({
            content: `-# <a:03_tick_circle:1565665642084827206> **Staff Account Cleared:** ${formatUserLink(targetId, interaction.guild)} has been restored.`,
            components: []
          }).catch(() => null);
          return;
        }
        if (cid.startsWith('anomaly_ban_')) {
          const targetId = cid.replace('anomaly_ban_', '');
          await guild.members.ban(targetId, { reason: '[Athena Anomaly] Compromised staff account confirmed and banned by Server Owner' }).catch(() => null);
          if (db.cache.quarantines?.[guild.id]?.[targetId]) {
            delete db.cache.quarantines[guild.id][targetId];
            db.save();
          }
          await interaction.update({
            content: `-# <a:04_cross_circle:1565665644806934639> **Breach Confirmed:** ${formatUserLink(targetId, interaction.guild)} has been permanently banned from the server.`,
            components: []
          }).catch(() => null);
          return;
        }
      }

      // 5. Gatekeeper Perimeter Sentry
      if (cid.startsWith('gk_')) {
        const guild = interaction.guild;
        if (!guild) return;
        const isAuth = isBotOwnerSync(interaction.user.id) || guild.ownerId === interaction.user.id || db.isExtraOwner(guild.id, interaction.user.id);
        if (!isAuth) {
          return interaction.reply({ content: '-# <:cross_red:1533860128015519895> Only the Server Owner or Extra Owners can configure Gatekeeper.', flags: MessageFlags.Ephemeral });
        }
        const { buildGatekeeperPanel } = await import('../commands/gatekeeper.js');
        const cfg = db.getGuildConfig(guild.id);
        const gk = cfg.gatekeeper || { enabled: false, minAgeHours: 24, requireAvatar: false, action: 'quarantine' };

        if (cid === 'gk_toggle') {
          db.updateGatekeeperConfig(guild.id, { enabled: !gk.enabled });
        } else if (cid === 'gk_avatar_toggle') {
          db.updateGatekeeperConfig(guild.id, { requireAvatar: !gk.requireAvatar });
        }
        await interaction.deferUpdate().catch(() => null);
        return cv2.respond(interaction, buildGatekeeperPanel(guild), 7);
      }

      // 6. Dual-Key Nuclear Authorizations
      if (cid.startsWith('dualkey_')) {
        const guild = interaction.guild;
        if (!guild) return;
        const isAuth = isBotOwnerSync(interaction.user.id) || guild.ownerId === interaction.user.id || db.isExtraOwner(guild.id, interaction.user.id);
        if (!isAuth) {
          return interaction.reply({ content: '-# <:cross_red:1533860128015519895> Only the Server Owner, Extra Owners, and Bot Owner can interact with Dual-Key Authorizations.', flags: MessageFlags.Ephemeral });
        }
        const { buildDualKeyDashboard } = await import('../commands/dualkey.js');

        if (cid === 'dualkey_toggle') {
          const cfg = db.getGuildConfig(guild.id);
          const current = Boolean(cfg.dualKey?.enabled);
          if (current && !isBotOwnerSync(interaction.user.id) && guild.ownerId !== interaction.user.id) {
            return interaction.reply({ content: '-# <a:04_cross_circle:1565665644806934639> Only the **Server Owner** or **Bot Owner** can disarm an active Dual-Key Protocol.', flags: MessageFlags.Ephemeral });
          }
          db.updateDualKeyConfig(guild.id, { enabled: !current });
          await interaction.deferUpdate().catch(() => null);
          return cv2.respond(interaction, buildDualKeyDashboard(guild), 7);
        }
        if (cid === 'dualkey_refresh') {
          await interaction.deferUpdate().catch(() => null);
          return cv2.respond(interaction, buildDualKeyDashboard(guild), 7);
        }
        if (cid.startsWith('dualkey_auth_')) {
          const actionId = cid.replace('dualkey_auth_', '');
          const action = db.getPendingDualKey(actionId);
          if (!action) {
            return interaction.reply({ content: '-# This authorization request has expired or was already completed.', flags: MessageFlags.Ephemeral });
          }
          if (action.initiatorId === interaction.user.id && !isBotOwnerSync(interaction.user.id)) {
            return interaction.reply({ content: '-# Two-man rule requires a DIFFERENT authorized administrator to sign off.', flags: MessageFlags.Ephemeral });
          }
          db.approvePendingDualKey(actionId, interaction.user.id);
          const approvedCard = cv2.success(
            'Nuclear Action Authorized | <a:03_tick_circle:1565665642084827206>',
            `> -# ${formatUserLink(interaction.user, guild)} granted secondary authorization for \`!${action.commandName}\` initiated by ${formatUserLink(action.initiatorId, guild)}.\n` +
            `> -# The initiator may now re-run \`!${action.commandName}\` (or \`/${action.commandName}\`) within 5 minutes to execute.`
          );
          await interaction.update(approvedCard).catch(() => null);
          return;
        }
        if (cid.startsWith('dualkey_abort_')) {
          const actionId = cid.replace('dualkey_abort_', '');
          db.removePendingDualKey(actionId);
          await interaction.update({
            content: `-# <a:04_cross_circle:1565665644806934639> **Nuclear Action Aborted:** The operational request was discarded by ${formatUserLink(interaction.user, interaction.guild)}.`,
            components: []
          }).catch(() => null);
          return;
        }
      }

      // 7. Ephemeral Burn Room Self-Destruction
      if (cid.startsWith('burn_destruct_')) {
        const channelId = cid.replace('burn_destruct_', '');
        db.removeBurnRoom(channelId);
        await interaction.reply({ content: '-# <a:03_tick_circle:1565665642084827206> Initiating immediate self-destruction...', flags: MessageFlags.Ephemeral }).catch(() => null);
        const channel = interaction.guild?.channels.cache.get(channelId);
        if (channel && channel.deletable) {
          setTimeout(() => channel.delete('[Athena Burn Room] Manual self-destruction requested').catch(() => null), 1500);
        }
        return;
      }
    }

    // --- COUNTING ENGINE INTERACTIONS ---
    if (interaction.customId && interaction.customId.startsWith('counting_')) {
      import('../commands/counting.js').then(m => {
        if (interaction.isButton() && m.handleCountingButton) {
          m.handleCountingButton(interaction).catch(e => console.error(e));
        } else if (interaction.isAnySelectMenu() && m.handleCountingMenu) {
          m.handleCountingMenu(interaction).catch(e => console.error(e));
        } else if (interaction.isModalSubmit() && m.handleCountingModal) {
          m.handleCountingModal(interaction).catch(e => console.error(e));
        }
      }).catch(e => console.error(e));
      return;
    }

    // --- JOIN TO CREATE (JTC) INTERACTIONS ---
    if (interaction.customId && interaction.customId.startsWith('jtc_')) {
      import('../commands/jtc.js').then(m => {
        if (interaction.isAnySelectMenu() && m.handleJtcSelectMenu) {
          m.handleJtcSelectMenu(interaction).catch(e => console.error('[JTC Select Menu Error]:', e));
        } else if (interaction.isModalSubmit() && m.handleJtcModal) {
          m.handleJtcModal(interaction).catch(e => console.error('[JTC Modal Error]:', e));
        } else if (interaction.isButton() && m.handleJtcButton) {
          m.handleJtcButton(interaction).catch(e => console.error('[JTC Button Error]:', e));
        }
      }).catch(e => console.error('[JTC Router Import Error]:', e));
      return;
    }

    // --- GLOBAL SHOP & INVENTORY INTERACTIONS ---
    if (interaction.customId && (interaction.customId.startsWith('shop_') || interaction.customId.startsWith('inv_'))) {
      import('../commands/economy.js').then(m => {
        if (interaction.isButton() && m.handleShopInteraction) {
          m.handleShopInteraction(interaction).catch(e => console.error('[Shop Interaction Error]:', e));
        }
      }).catch(e => console.error('[Shop Router Import Error]:', e));
      return;
    }

    // --- ATHENA GUIDE HUB & ASSISTANT INTERACTIONS ---
    if ((interaction.isButton() || interaction.isModalSubmit()) && interaction.customId.startsWith('athena_')) {
      import('../commands/athena.js').then(m => {
        if (m.handleAthenaGuideButtons) m.handleAthenaGuideButtons(interaction).catch(e => console.error(e));
      }).catch(e => console.error(e));
      return;
    }

    // --- SUGGESTION BUTTONS ---
    if (interaction.isButton() && interaction.customId.startsWith('ticket_')) {
      import('../commands/ticket.js').then(m => {
        if (m.handleTicketButtons) m.handleTicketButtons(interaction).catch(e => console.error(e));
      }).catch(e => console.error(e));
      return;
    }
    
    if (interaction.isModalSubmit() && interaction.customId.startsWith('ticket_')) {
      import('../commands/ticket.js').then(m => {
        if (m.handleTicketModals) m.handleTicketModals(interaction).catch(e => console.error(e));
      }).catch(e => console.error(e));
      return;
    }

    if (interaction.isButton() && interaction.customId.startsWith('tp_')) {
      import('../commands/ticketpanel.js').then(m => {
        if (m.handleTicketPanelButtons) m.handleTicketPanelButtons(interaction).catch(e => console.error(e));
      }).catch(e => console.error(e));
      return;
    }
    
    if (interaction.isAnySelectMenu() && interaction.customId === 'ticket_select_option') {
      import('../commands/ticket.js').then(m => {
        if (m.handleTicketSelectMenu) m.handleTicketSelectMenu(interaction).catch(e => console.error(e));
      }).catch(e => console.error(e));
      return;
    }
    
    if (interaction.isAnySelectMenu() && interaction.customId.startsWith('tp_')) {
      import('../commands/ticketpanel.js').then(m => {
        if (m.handleTicketPanelMenus) m.handleTicketPanelMenus(interaction).catch(e => console.error(e));
      }).catch(e => console.error(e));
      return;
    }
    
    if (interaction.isModalSubmit() && interaction.customId.startsWith('tp_')) {
      import('../commands/ticketpanel.js').then(m => {
        if (m.handleTicketPanelModals) m.handleTicketPanelModals(interaction).catch(e => console.error(e));
      }).catch(e => console.error(e));
      return;
    }

    if (interaction.isButton() && interaction.customId.startsWith('sug_')) {
      import('../commands/community.js').then(m => {
        if (m.handleSuggestionButtons) m.handleSuggestionButtons(interaction).catch(()=>{});
      }).catch(()=>{});
      return;
    }

    if ((interaction.isButton() || interaction.isAnySelectMenu()) && interaction.customId.startsWith('cinema_')) {
      import('../commands/cinema.js').then(m => {
        if (interaction.isAnySelectMenu() && m.handleCinemaSelectMenu) {
          m.handleCinemaSelectMenu(interaction).catch(e => console.error(e));
        } else if (m.handleCinemaButtons) {
          m.handleCinemaButtons(interaction).catch(e => console.error(e));
        }
      }).catch(e => console.error(e));
      return;
    }

    if (interaction.customId && interaction.customId.startsWith('vcrole_')) {
      import('../commands/community.js').then(m => {
        if (m.handleVoiceRoleInteraction) m.handleVoiceRoleInteraction(interaction).catch(()=>{});
      }).catch(()=>{});
      return;
    }

    // --- CHESS THEME DROPDOWN ---
    if (interaction.isStringSelectMenu() && interaction.customId === 'chess_theme_select') {
      import('../commands/chess.js').then(m => {
        if (m.handleChessThemeSelect) m.handleChessThemeSelect(interaction).catch(()=>{});
      }).catch(()=>{});
      return;
    }
    if (interaction.isButton() && interaction.customId.startsWith('chess_theme_apply_')) {
      import('../commands/chess.js').then(m => {
        if (m.handleChessThemeApply) m.handleChessThemeApply(interaction).catch(()=>{});
      }).catch(()=>{});
      return;
    }
    // --- CHESS ENGINE SELECT DROPDOWN ---
    if (interaction.isStringSelectMenu() && interaction.customId === 'chess_engine_select') {
      import('../commands/chess.js').then(m => {
        if (m.handleChessEngineSelect) m.handleChessEngineSelect(interaction).catch(()=>{});
      }).catch(()=>{});
      return;
    }

    // --- VC PANEL DROPDOWNS ---
    if (interaction.isStringSelectMenu() && interaction.customId === 'vcp_select') {
      const i = interaction;
      if (!isExtraOwnerOrHigher(i.user.id, i.guild)) {
        return i.reply({ content: 'Only the Server Owner, Bot Owner, and Extra Owners can use this panel.', flags: 64 }).catch(()=>{});
      }

      const vc = i.member.voice.channel;
      if (!vc) return i.reply({ content: 'You must be in a voice channel!', flags: 64 }).catch(()=>{});

      const actionFull = i.values[0].substring(0, i.values[0].lastIndexOf('_'));
      const targetId = i.values[0].substring(i.values[0].lastIndexOf('_') + 1);

      try {
        if (actionFull === 'vcp_unban_1') {
           await vc.permissionOverwrites.delete(targetId).catch(()=>{});
           return i.update({ content: `Successfully unbanned ${formatUserLink(targetId, i.guild)}.`, components: [] }).catch(()=>{});
        }

        const targetMember = vc.members.get(targetId);
        if (!targetMember) return i.update({ content: 'That user is no longer in the VC.', components: [] }).catch(()=>{});

        if (actionFull === 'vcp_mute_1') {
          await targetMember.voice.setMute(true).catch(()=>{});
          return i.update({ content: `Muted ${formatUserLink(targetMember, i.guild)}.`, components: [] }).catch(()=>{});
        } else if (actionFull === 'vcp_unmute_1') {
          await targetMember.voice.setMute(false).catch(()=>{});
          return i.update({ content: `Unmuted ${formatUserLink(targetMember, i.guild)}.`, components: [] }).catch(()=>{});
        } else if (actionFull === 'vcp_deafen_1') {
          await targetMember.voice.setDeaf(true).catch(()=>{});
          return i.update({ content: `Deafened ${formatUserLink(targetMember, i.guild)}.`, components: [] }).catch(()=>{});
        } else if (actionFull === 'vcp_undeafen_1') {
          await targetMember.voice.setDeaf(false).catch(()=>{});
          return i.update({ content: `Undeafened ${formatUserLink(targetMember, i.guild)}.`, components: [] }).catch(()=>{});
        } else if (actionFull === 'vcp_kick_1') {
          await targetMember.voice.disconnect().catch(()=>{});
          return i.update({ content: `Kicked ${formatUserLink(targetMember, i.guild)}.`, components: [] }).catch(()=>{});
        } else if (actionFull === 'vcp_ban_1') {
          await vc.permissionOverwrites.edit(targetId, { Connect: false }).catch(()=>{});
          await targetMember.voice.disconnect().catch(()=>{});
          return i.update({ content: `Banned ${formatUserLink(targetMember, i.guild)} from the VC.`, components: [] }).catch(()=>{});
        }
      } catch (error) {
        console.error('[VCPanel] Dropdown error:', error);
        if (!i.replied && !i.deferred) return i.update({ content: 'Failed to apply action.', components: [] }).catch(()=>{});
      }
    }

  if (
    !interaction.guild &&
    !(interaction.isButton() && interaction.customId.startsWith('gen_invite_')) &&
    !(interaction.isChatInputCommand() && ['medical', 'ask'].includes(interaction.commandName))
  ) return;

  // AUTO-REPLY MATRIX INTERACTIONS
  if (interaction.customId?.startsWith('ar_')) {
    const { handleAutoReplyInteractions } = await import('../commands/trigger.js');
    return handleAutoReplyInteractions(interaction);
  }

  // TRIGGER MATRIX INTERACTIONS
  if (interaction.customId?.startsWith('trig_')) {
    const { handleTriggerInteractions } = await import('../commands/trigger.js');
    return handleTriggerInteractions(interaction);
  }

  // --- APP BUILDER ---
  // XP STRING SELECT MENU (Announcement Mode)
      if (interaction.isStringSelectMenu() && interaction.customId === 'xp_mode_select') {
        const val = interaction.values[0];
        const system = db.getXpSystem(interaction.guild.id);

        if (val === 'channel_modal') {
          const { ModalBuilder, TextInputBuilder, TextInputStyle } = await import('discord.js');
          const modal = new ModalBuilder().setCustomId('xp_announce_modal').setTitle('Announcement Destination');
          modal.addComponents(new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('channel_id')
              .setLabel('Channel ID, mention, "current", or "dm"')
              .setPlaceholder('e.g. 123456789012345678, current, dm, or disabled')
              .setValue(system.announceChannelId || '')
              .setStyle(TextInputStyle.Short)
              .setRequired(true)
          ));
          return interaction.showModal(modal);
        }

        if (val === 'current') {
          db.setXpSystem(interaction.guild.id, { ...system, announceMode: 'current', announceChannelId: null });
        } else if (val === 'dm') {
          db.setXpSystem(interaction.guild.id, { ...system, announceMode: 'dm', announceChannelId: null });
        } else if (val === 'disabled') {
          db.setXpSystem(interaction.guild.id, { ...system, announceMode: 'disabled', announceChannelId: null });
        }

        const panel = await buildXpDashboard(interaction.guild.id);
        return cv2.respond(interaction, panel, 7);
      }

  // XP ROLE SELECT MENUS
      if (interaction.isRoleSelectMenu() && interaction.customId === 'xp_add_multiplier') {
        const system = db.getXpSystem(interaction.guild.id);
        const mults = system.multipliers || {};
        for (const [roleId] of interaction.roles) mults[roleId] = 1.5;
        db.setXpSystem(interaction.guild.id, { ...system, multipliers: mults });
        const panel = await buildXpDashboard(interaction.guild.id);
        return cv2.respond(interaction, panel, 7);
      }

      if (interaction.isRoleSelectMenu() && interaction.customId === 'xp_add_reward') {
        // Ask for level via modal — cache selected role IDs temporarily
        const { ModalBuilder, TextInputBuilder, TextInputStyle } = await import('discord.js');
        if (!interaction.client._xpRewardRoleCache) interaction.client._xpRewardRoleCache = new Map();
        const roleIds = [...interaction.roles.keys()];
        interaction.client._xpRewardRoleCache.set(interaction.user.id, roleIds);
        const cacheTimer = setTimeout(() => interaction.client._xpRewardRoleCache.delete(interaction.user.id), 120000);
        cacheTimer.unref?.();
        const modal = new ModalBuilder().setCustomId('xp_reward_level_modal').setTitle('Set Level for Role Reward');
        modal.addComponents(new ActionRowBuilder().addComponents(
          new TextInputBuilder().setCustomId('level').setLabel('At which level should this role be given?').setStyle(TextInputStyle.Short).setRequired(true)
        ));
        return interaction.showModal(modal);
      }

      if (interaction.isButton()) {
        import('../utils/liveOpsMonitor.js').then(m => m.recordButtonInteraction()).catch(() => null);
        if (interaction.customId.startsWith('xp_view_rank_')) {
          const targetUserId = interaction.customId.replace('xp_view_rank_', '');
          await interaction.deferReply({ flags: MessageFlags.Ephemeral });
          const targetMember = await interaction.guild.members.fetch(targetUserId).catch(() => interaction.member);
          const userXp = db.getUserXp(interaction.guild.id, targetUserId);
          const allUsers = db.getTopUsersXp(interaction.guild.id, 99999);
          let rank = allUsers.findIndex(u => u.userId === targetUserId) + 1;
          if (rank === 0 && userXp.xp > 0) rank = allUsers.length + 1;
          else if (rank === 0) rank = '-';
          const { calculateXpForLevel } = await import('../utils/xpEngine.js');
          const requiredXp = calculateXpForLevel(userXp.level + 1);
          const { generateRankCard } = await import('../utils/canvasCards.js');
          const attachment = await generateRankCard(targetMember, userXp.xp, userXp.level, rank, requiredXp);
          const { getRandomHeadingGlyph, TICK_EMOJI, BULLET_EMOJI } = await import('../utils/emojis.js');
          return interaction.editReply({
            content: `# ${getRandomHeadingGlyph()} Member XP Statistics | ${TICK_EMOJI}\n-# ${BULLET_EMOJI} **Rank Card for ${formatUserLink(targetUserId, interaction.guild)}**`,
            files: [attachment]
          });
        }

                // --- XP DASHBOARD BUTTONS ---
        if (interaction.customId === 'xp_dash') {
          const panel = await buildXpDashboard(interaction.guild.id);
          return cv2.respond(interaction, { ...panel, flags: (panel.flags || 32768) | MessageFlags.Ephemeral }, 4);
        }

        if (interaction.customId === 'xp_toggle') {
          const system = db.getXpSystem(interaction.guild.id);
          db.setXpSystem(interaction.guild.id, { ...system, enabled: !system.enabled });
          const panel = await buildXpDashboard(interaction.guild.id);
          return cv2.respond(interaction, panel, 7);
        }

        if (interaction.customId === 'xp_set_announce') {
          const { ModalBuilder, TextInputBuilder, TextInputStyle } = await import('discord.js');
          const system = db.getXpSystem(interaction.guild.id);
          const modal = new ModalBuilder().setCustomId('xp_announce_modal').setTitle('Announcement Destination');
          modal.addComponents(new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('channel_id')
              .setLabel('Channel ID, mention, "current", or "dm"')
              .setPlaceholder('e.g. 123456789012345678, current, dm, or disabled')
              .setValue(system.announceChannelId ? system.announceChannelId : (system.announceMode || 'current'))
              .setStyle(TextInputStyle.Short)
              .setRequired(true)
          ));
          return interaction.showModal(modal);
        }

        if (interaction.customId === 'xp_set_cmd') {
          const { ModalBuilder, TextInputBuilder, TextInputStyle } = await import('discord.js');
          const modal = new ModalBuilder().setCustomId('xp_cmd_modal').setTitle('Set Command Channel');
          modal.addComponents(new ActionRowBuilder().addComponents(
            new TextInputBuilder().setCustomId('channel_id').setLabel('Paste the Channel ID here').setStyle(TextInputStyle.Short).setRequired(true)
          ));
          return interaction.showModal(modal);
        }

        if (interaction.customId === 'xp_clear') {
          db.setXpSystem(interaction.guild.id, { enabled: false, announceChannelId: null, cmdChannelId: null, roleRewards: {}, multipliers: {} });
          const panel = await buildXpDashboard(interaction.guild.id);
          return cv2.respond(interaction, panel, 7);
        }

        if (interaction.customId === 'xp_save') {
          const saveContainer = {
            type: 17,
            components: [
              {
                type: 10,
                content:
                  `# Configuration Saved\n` +
                  `-# • **Status:** <a:uptime:1552608831060844575> **__XP Manager settings saved and synchronized__**`
              }
            ]
          };
          return interaction.reply({ components: [saveContainer], flags: (MessageFlags.IsComponentsV2 || 32768) | MessageFlags.Ephemeral });
        }

    // --- STICKY UI MANAGER BUTTONS ---
    if (interaction.customId.startsWith('sticky_btn:')) {
      try {
        const { hasStickyManageAccess, unsetStickyForChannel } = await import('../commands/sticky.js');
        const { sendStickyToChannel, clearStickyDebounce } = await import('../utils/stickyEngine.js');
        if (!hasStickyManageAccess(interaction.member, interaction.guild)) {
          return cv2.respond(
            interaction,
            cv2.e.danger('Permission Denied', `${cv2.BULLET_EMOJI} You need **Manage Messages** permissions to modify sticky messages.`),
            4
          ).catch(() => null);
        }

        const [, action, targetChannelId] = interaction.customId.split(':');
        const targetChannel = interaction.guild.channels.cache.get(targetChannelId)
          || await interaction.guild.channels.fetch(targetChannelId).catch(() => null);

        if (!targetChannel) {
          return cv2.respond(
            interaction,
            cv2.e.warn('Channel Not Found', `${cv2.BULLET_EMOJI} That target channel no longer exists.`),
            4
          ).catch(() => null);
        }

        if (action === 'unset') {
          const resultPayload = await unsetStickyForChannel(interaction.guild, targetChannel, interaction.user);
          return cv2.respond(interaction, resultPayload, 7).catch(() => null);
        }

        if (action === 'repost') {
          const stickyData = db.getStickyMessage(interaction.guild.id, targetChannel.id);
          if (!stickyData) {
            return cv2.respond(
              interaction,
              cv2.e.info('No Sticky Active', `${cv2.BULLET_EMOJI} No active sticky message is set in that channel anymore.`),
              4
            ).catch(() => null);
          }
          clearStickyDebounce(targetChannel.id);
          await sendStickyToChannel(interaction.guild, targetChannel, stickyData);
          return cv2.respond(
            interaction,
            cv2.e.success('Sticky Reposted', `${cv2.BULLET_EMOJI} Active sticky pushed to the bottom of ${formatChannelLink(targetChannel, interaction.guild)}.`),
            4
          ).catch(() => null);
        }
      } catch (stickyErr) {
        console.error('[Sticky Button] Error:', stickyErr);
        return cv2.respond(
          interaction,
          cv2.e.danger('Sticky Action Failed', `${cv2.BULLET_EMOJI} ${stickyErr?.message || 'Unexpected error.'}`),
          4
        ).catch(() => null);
      }
      return;
    }

    // --- VC PANEL BUTTONS ---
    if (interaction.customId.startsWith('vcp_')) {
      if (!isExtraOwnerOrHigher(interaction.user.id, interaction.guild)) {
          return interaction.reply({ content: 'Only the Server Owner, Bot Owner, and Extra Owners can use this panel.', flags: 64 }).catch(()=>{});
        }

      const vc = interaction.member.voice.channel;
      if (!vc) {
        return interaction.reply({ content: 'You must be in a voice channel to use these controls!', flags: 64 }).catch(()=>{});
      }

      const everyoneRole = interaction.guild.roles.everyone;
      const i = interaction;

      try {
        if (i.customId === 'vcp_mute_all') {
          vc.members.forEach(m => { if (m.id !== i.user.id) m.voice.setMute(true).catch(()=>{}); });
          return i.reply({ content: 'Muted all other members.', flags: 64 }).catch(()=>{});
        } 
        else if (i.customId === 'vcp_unmute_all') {
          vc.members.forEach(m => { m.voice.setMute(false).catch(()=>{}); });
          return i.reply({ content: 'Unmuted all members.', flags: 64 }).catch(()=>{});
        }
        else if (i.customId === 'vcp_deafen_all') {
          vc.members.forEach(m => { if (m.id !== i.user.id) m.voice.setDeaf(true).catch(()=>{}); });
          return i.reply({ content: 'Deafened all other members.', flags: 64 }).catch(()=>{});
        }
        else if (i.customId === 'vcp_undeafen_all') {
          vc.members.forEach(m => { m.voice.setDeaf(false).catch(()=>{}); });
          return i.reply({ content: 'Undeafened all members.', flags: 64 }).catch(()=>{});
        }
        else if (i.customId === 'vcp_kick_all') {
          vc.members.forEach(m => { if (m.id !== i.user.id) m.voice.disconnect().catch(()=>{}); });
          return i.reply({ content: 'Kicked all other members from VC.', flags: 64 }).catch(()=>{});
        }
        else if (i.customId === 'vcp_ban_all') {
          vc.members.forEach(m => {
            if (m.id !== i.user.id) {
              vc.permissionOverwrites.edit(m.id, { Connect: false }).catch(()=>{});
              m.voice.disconnect().catch(()=>{});
            }
          });
          return i.reply({ content: 'Banned all other members from this VC.', flags: 64 }).catch(()=>{});
        }
        else if (i.customId === 'vcp_unban_all') {
          const overwrites = vc.permissionOverwrites.cache;
          overwrites.forEach(overwrite => {
            if (overwrite.type === 1) {
              vc.permissionOverwrites.delete(overwrite.id).catch(()=>{});
            }
          });
          return i.reply({ content: 'Unbanned all individual members from this VC.', flags: 64 }).catch(()=>{});
        }
        else if (i.customId === 'vcp_lock') {
          await vc.permissionOverwrites.edit(everyoneRole, { Connect: false }).catch(()=>{});
          return i.reply({ content: 'Voice channel Locked.', flags: 64 }).catch(()=>{});
        }
        else if (i.customId === 'vcp_unlock') {
          await vc.permissionOverwrites.edit(everyoneRole, { Connect: null }).catch(()=>{});
          return i.reply({ content: 'Voice channel Unlocked.', flags: 64 }).catch(()=>{});
        }
        else if (i.customId === 'vcp_hide') {
          await vc.permissionOverwrites.edit(everyoneRole, { ViewChannel: false }).catch(()=>{});
          return i.reply({ content: 'Voice channel Hidden.', flags: 64 }).catch(()=>{});
        }
        else if (i.customId === 'vcp_unhide') {
          await vc.permissionOverwrites.edit(everyoneRole, { ViewChannel: null }).catch(()=>{});
          return i.reply({ content: 'Voice channel Unhidden.', flags: 64 }).catch(()=>{});
        }
        else if (['vcp_mute_1', 'vcp_unmute_1', 'vcp_deafen_1', 'vcp_undeafen_1', 'vcp_kick_1', 'vcp_ban_1', 'vcp_unban_1'].includes(i.customId)) {
          const actionMap = {
            'vcp_mute_1': 'Mute',
            'vcp_unmute_1': 'Unmute',
            'vcp_deafen_1': 'Deafen',
            'vcp_undeafen_1': 'Undeafen',
            'vcp_kick_1': 'Kick',
            'vcp_ban_1': 'Ban',
            'vcp_unban_1': 'Unban'
          };
          const actionName = actionMap[i.customId];
          let options = [];
          
          if (i.customId === 'vcp_unban_1') {
            const overwrites = vc.permissionOverwrites.cache.filter(o => o.type === 1 && o.deny.has('Connect'));
            if (overwrites.size === 0) return i.reply({ content: 'No users are banned from this VC.', flags: 64 }).catch(()=>{});
            for (const [id, overwrite] of overwrites) {
              options.push({ label: `User ID: ${id}`, value: `${i.customId}_${id}` });
            }
          } else {
            vc.members.forEach(m => {
              if (m.id !== i.user.id) {
                options.push({ label: m.user.tag, value: `${i.customId}_${m.id}` });
              }
            });
            if (options.length === 0) return i.reply({ content: 'No other members in VC to target.', flags: 64 }).catch(()=>{});
          }

          options = options.slice(0, 25);
          const selectMenu = new ActionRowBuilder().addComponents(
            new StringSelectMenuBuilder()
              .setCustomId('vcp_select')
              .setPlaceholder(`Select user to ${actionName}`)
              .addOptions(options)
          );

          return i.reply({ content: `Please select a user to **${actionName}**:`, components: [selectMenu], flags: 64 }).catch(()=>{});
        }
      } catch (error) {
        console.error('[VCPanel] Button error:', error);
        if (!i.replied && !i.deferred) return i.reply({ content: 'An error occurred.', flags: 64 }).catch(()=>{});
      }
    }

    if (interaction.customId === 'btn_app_apply') {
      try {
        const config = db.getAppConfig(interaction.guild.id);
        if (!config.questions || config.questions.length === 0) return interaction.reply({ content: 'There are no questions configured for this application.', ephemeral: true }).catch(()=>{});
        
        const modal = new ModalBuilder().setCustomId('modal_app_submit').setTitle('Staff Application');
        
        config.questions.forEach((q, i) => {
          const input = new TextInputBuilder()
            .setCustomId(`app_q_${i}`)
            .setLabel(q.length > 45 ? q.substring(0, 42) + '...' : q)
            .setStyle(TextInputStyle.Paragraph)
            .setRequired(true);
          modal.addComponents(new ActionRowBuilder().addComponents(input));
        });
        
        return await interaction.showModal(modal);
      } catch (err) {
        return interaction.reply({ content: `Crash detected: ${err.message}`, ephemeral: true }).catch(console.error);
      }
    }

    if (interaction.customId.startsWith('btn_app_review_')) {
      const action = interaction.customId.split('_')[3];
      const targetId = interaction.customId.split('_')[4];
      
      const modal = new ModalBuilder().setCustomId(`modal_app_review_${action}_${targetId}`).setTitle(action === 'accept' ? 'Accept Application' : 'Deny Application');
      const input = new TextInputBuilder().setCustomId('review_reason').setLabel('Reason (sent to user)').setStyle(TextInputStyle.Paragraph).setRequired(true);
      modal.addComponents(new ActionRowBuilder().addComponents(input));
      return await interaction.showModal(modal).catch(console.error);
    }

    // ==========================================
    // SERVER JOIN APPLICATION (GATEKEEPER) BUTTONS
    // ==========================================
    if (interaction.customId === 'btn_entry_apply') {
      try {
        const guildId = interaction.guild?.id;
        if (!guildId) return;

        // Check if user already has an active pending application
        const existing = db.getPendingEntryApp(guildId, interaction.user.id);
        if (existing) {
          return interaction.reply({ 
            content: '<a:uptime:1552608831060844575> You already have a pending join application under review by server staff.', 
            flags: 64 
          });
        }

        const config = db.getEntryConfig(guildId);
        const questions = config.questions?.length ? config.questions : [
          'What brings you to our community?',
          'How did you find this server (invite / friend)?',
          'Have you read and agree to all server rules?'
        ];

        const modal = new ModalBuilder()
          .setCustomId('modal_entry_submit')
          .setTitle('Server Join Application');

        questions.slice(0, 5).forEach((q, i) => {
          const input = new TextInputBuilder()
            .setCustomId(`entry_q_${i}`)
            .setLabel(q.length > 45 ? q.substring(0, 42) + '...' : q)
            .setStyle(TextInputStyle.Paragraph)
            .setRequired(true);
          modal.addComponents(new ActionRowBuilder().addComponents(input));
        });

        return await interaction.showModal(modal);
      } catch (err) {
        return interaction.reply({ content: `Application error: ${err.message}`, flags: 64 }).catch(() => null);
      }
    }

    if (interaction.customId.startsWith('btn_entry_accept_')) {
      const parts = interaction.customId.split('_');
      const targetGuildId = parts[3];
      const targetUserId = parts[4];

      const isBotOwner = isBotOwnerSync(interaction.user.id);
      const isDM = !interaction.guild;

      // Remote permission check: Only bot owner can accept remotely (in DMs or from another server)
      if (isDM && !isBotOwner) {
        return interaction.reply({ content: 'Only the Bot Owner can accept applications remotely.', flags: 64 });
      }
      if (!isDM && !isBotOwner && interaction.guild.id !== targetGuildId) {
        return interaction.reply({ content: 'Cross-server remote approval is restricted exclusively to the Bot Owner.', flags: 64 });
      }
      if (!isDM && !isBotOwner && !isServerAdmin(interaction.member, interaction.guild)) {
        return interaction.reply({ content: 'Only Extra Owners or the Server Owner can review join applications.', flags: 64 });
      }

      await interaction.deferUpdate().catch(() => null);

      const targetGuild = interaction.client.guilds.cache.get(targetGuildId) || await interaction.client.guilds.fetch(targetGuildId).catch(() => null);
      if (!targetGuild) {
        return interaction.followUp({ content: `Target server \`${targetGuildId}\` was not found.`, flags: 64 }).catch(() => null);
      }

      const entryCfg = db.getEntryConfig(targetGuildId);
      const member = targetGuild.members.cache.get(targetUserId) || await targetGuild.members.fetch(targetUserId).catch(() => null);

      if (!member) {
        db.deletePendingEntryApp(targetGuildId, targetUserId);
        return interaction.followUp({ content: `Applicant <@${targetUserId}> is no longer in **${targetGuild.name}**. Application discarded.`, flags: 64 }).catch(() => null);
      }

      try {
        // 1. Add verified role
        if (entryCfg.verifiedRoleId) {
          const vRole = targetGuild.roles.cache.get(entryCfg.verifiedRoleId);
          if (vRole && member.manageable) {
            await member.roles.add(vRole, `Join Application Approved by ${interaction.user.tag}`);
          }
        }

        // 2. Remove holding role
        if (entryCfg.holdingRoleId) {
          const hRole = targetGuild.roles.cache.get(entryCfg.holdingRoleId);
          if (hRole && member.roles.cache.has(hRole.id) && member.manageable) {
            await member.roles.remove(hRole, `Join Application Approved by ${interaction.user.tag}`).catch(() => null);
          }
        }

        // 3. Remove pending app from DB
        db.deletePendingEntryApp(targetGuildId, targetUserId);

        // 4. Send acceptance DM
        member.send(cv2.success(
          `Application Accepted | <a:03_tick_circle:1565665642084827206>`,
          `<a:uptime:1552608831060844575> Your join application for **${targetGuild.name}** has been **ACCEPTED**!\n\nWelcome to the community!`
        )).catch(() => null);

        // 5. Update the review card message
        const origComponents = interaction.message.components.map(c => c.toJSON());
        const filtered = origComponents.filter(c => c.type !== 1);
        filtered.push({
          type: 10,
          content: `### Result: Accepted | <a:03_tick_circle:1565665642084827206>\n> Approved by <@${interaction.user.id}> (\`${interaction.user.tag}\`)${isDM ? ' *(Remote Bot Owner Approval)*' : ''}`
        });

        await interaction.editReply({ components: filtered, flags: MessageFlags.IsComponentsV2 }).catch(() => null);
      } catch (err) {
        console.error('[Entry Accept Error]', err);
      }
      return;
    }

    if (interaction.customId.startsWith('btn_entry_deny_')) {
      const parts = interaction.customId.split('_');
      const targetGuildId = parts[3];
      const targetUserId = parts[4];

      const isBotOwner = isBotOwnerSync(interaction.user.id);
      const isDM = !interaction.guild;

      if (isDM && !isBotOwner) {
        return interaction.reply({ content: 'Only the Bot Owner can deny applications remotely.', flags: 64 });
      }
      if (!isDM && !isBotOwner && interaction.guild.id !== targetGuildId) {
        return interaction.reply({ content: 'Cross-server remote approval is restricted exclusively to the Bot Owner.', flags: 64 });
      }
      if (!isDM && !isBotOwner && !isServerAdmin(interaction.member, interaction.guild)) {
        return interaction.reply({ content: 'Only Extra Owners or the Server Owner can review join applications.', flags: 64 });
      }

      const modal = new ModalBuilder()
        .setCustomId(`modal_entry_deny_${targetGuildId}_${targetUserId}`)
        .setTitle('Deny Join Application');
      const input = new TextInputBuilder()
        .setCustomId('deny_reason')
        .setLabel('Reason for Rejection (sent to user)')
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(true);
      modal.addComponents(new ActionRowBuilder().addComponents(input));
      return await interaction.showModal(modal).catch(console.error);
    }
  }

  // XP MODAL SUBMITS (strictly Extra Owner+ and block dangerous roles from level rewards!)
      if (interaction.customId === 'xp_announce_modal') {
        if (!interaction.guild || !isExtraOwnerOrHigher(interaction.user.id, interaction.guild)) {
          return interaction.reply({ content: '<a:04_cross_circle:1565665644806934639> Only the **Server Owner**, **Extra Owners**, or **Bot Owner** can configure XP settings.', flags: 64 }).catch(() => null);
        }
        const rawInput = interaction.fields.getTextInputValue('channel_id').trim();
        const inputLower = rawInput.toLowerCase();
        const system = db.getXpSystem(interaction.guild.id);

        if (inputLower === 'current' || inputLower === 'current channel' || inputLower === 'chat') {
          db.setXpSystem(interaction.guild.id, { ...system, announceMode: 'current', announceChannelId: null });
        } else if (inputLower === 'dm' || inputLower === 'dms' || inputLower === 'direct message') {
          db.setXpSystem(interaction.guild.id, { ...system, announceMode: 'dm', announceChannelId: null });
        } else if (inputLower === 'off' || inputLower === 'disable' || inputLower === 'disabled' || inputLower === 'none') {
          db.setXpSystem(interaction.guild.id, { ...system, announceMode: 'disabled', announceChannelId: null });
        } else {
          const cleanId = rawInput.replace(/[<#>]/g, '').trim();
          const channel = interaction.guild.channels.cache.get(cleanId);
          if (!channel) {
            return interaction.reply({
              content: 'Invalid input. Please enter a valid channel ID/mention, or type `current`, `dm`, or `disabled`.',
              flags: 64
            });
          }
          db.setXpSystem(interaction.guild.id, { ...system, announceMode: 'channel', announceChannelId: channel.id });
        }

        const panel = await buildXpDashboard(interaction.guild.id);
        return cv2.respond(interaction, panel, 7);
      }

      if (interaction.customId === 'xp_reward_level_modal') {
        if (!interaction.guild || !isExtraOwnerOrHigher(interaction.user.id, interaction.guild)) {
          return interaction.reply({ content: '<a:04_cross_circle:1565665644806934639> Only the **Server Owner**, **Extra Owners**, or **Bot Owner** can bind XP role rewards.', flags: 64 }).catch(() => null);
        }
        const levelStr = interaction.fields.getTextInputValue('level').trim();
        const level = parseInt(levelStr);
        if (isNaN(level) || level < 1) return interaction.reply({ content: 'Invalid level. Please enter a number >= 1.', flags: 64 });
        const roleIds = interaction.client._xpRewardRoleCache?.get(interaction.user.id) || [];
        if (roleIds.length === 0) return interaction.reply({ content: 'Session expired. Please re-select the roles.', flags: 64 });
        const { hasDangerousPerms } = await import('../utils/antinuke.js');
        const blocked = [];
        for (const roleId of roleIds) {
          const r = interaction.guild.roles.cache.get(roleId) || await interaction.guild.roles.fetch(roleId).catch(() => null);
          if (r && (r.managed || hasDangerousPerms(r.permissions))) blocked.push(r.name);
        }
        if (blocked.length > 0) {
          return interaction.reply({ content: `<a:04_cross_circle:1565665644806934639> Blocked privileged/managed roles from XP rewards: \`${blocked.join(', ')}\`.`, flags: 64 }).catch(() => null);
        }
        const system = db.getXpSystem(interaction.guild.id);
        const rewards = system.roleRewards || {};
        for (const roleId of roleIds) rewards[level] = roleId;
        db.setXpSystem(interaction.guild.id, { ...system, roleRewards: rewards });
        const panel = await buildXpDashboard(interaction.guild.id);
        return cv2.respond(interaction, panel, 7);
      }

      if (interaction.customId === 'xp_cmd_modal') {
        if (!interaction.guild || !isExtraOwnerOrHigher(interaction.user.id, interaction.guild)) {
          return interaction.reply({ content: '<a:04_cross_circle:1565665644806934639> Only the **Server Owner**, **Extra Owners**, or **Bot Owner** can configure XP channels.', flags: 64 }).catch(() => null);
        }
        const channelId = interaction.fields.getTextInputValue('channel_id').trim();
        const channel = interaction.guild.channels.cache.get(channelId);
        if (!channel) return interaction.reply({ content: 'Invalid channel ID. Make sure you paste the channel ID, not the name.', flags: 64 });
        const system = db.getXpSystem(interaction.guild.id);
        db.setXpSystem(interaction.guild.id, { ...system, cmdChannelId: channelId });
        const panel = await buildXpDashboard(interaction.guild.id);
        return cv2.respond(interaction, panel, 7);
      }

      if (interaction.isModalSubmit()) {
      // CREATEROLE MODALS
      if (interaction.isModalSubmit() && interaction.customId === 'cr_modal_name') {
        if (!(await isAuthorized(interaction.user, interaction.guild))) {
          return interaction.reply({ content: 'Unauthorized.', flags: 64 });
        }
        const crKey = createRoleStateKey(interaction.guild?.id, interaction.user.id);
        const state = createRoleStates.get(crKey);
        if (!state || (Date.now() - (state.createdAt || 0)) > CREATE_ROLE_TTL_MS) {
          createRoleStates.delete(crKey);
          return interaction.reply({ content: 'Session expired.', flags: 64 });
        }
        state.name = interaction.fields.getTextInputValue('role_name').trim();
        state.createdAt = Date.now();
        createRoleStates.set(crKey, state);
        return interaction.update(buildCreateRolePanel(state));
      }

      if (interaction.isModalSubmit() && interaction.customId === 'cr_modal_color') {
        if (!(await isAuthorized(interaction.user, interaction.guild))) {
          return interaction.reply({ content: 'Unauthorized.', flags: 64 });
        }
        const crKey = createRoleStateKey(interaction.guild?.id, interaction.user.id);
        const state = createRoleStates.get(crKey);
        if (!state || (Date.now() - (state.createdAt || 0)) > CREATE_ROLE_TTL_MS) {
          createRoleStates.delete(crKey);
          return interaction.reply({ content: 'Session expired.', flags: 64 });
        }
        let hex = interaction.fields.getTextInputValue('role_color').trim();
        if (!hex.startsWith('#')) hex = '#' + hex;
        if (!/^#[0-9A-Fa-f]{6}$/.test(hex)) {
          return interaction.reply({ content: 'Invalid hex color! Use format #FF5733', flags: 64 });
        }
        state.color = hex;
        state.createdAt = Date.now();
        createRoleStates.set(crKey, state);
        return interaction.update(buildCreateRolePanel(state));
      }

      if (interaction.isModalSubmit() && interaction.customId === 'cr_modal_position') {
        if (!(await isAuthorized(interaction.user, interaction.guild))) {
          return interaction.reply({ content: 'Unauthorized.', flags: 64 });
        }
        const crKey = createRoleStateKey(interaction.guild?.id, interaction.user.id);
        const state = createRoleStates.get(crKey);
        if (!state || (Date.now() - (state.createdAt || 0)) > CREATE_ROLE_TTL_MS) {
          createRoleStates.delete(crKey);
          return interaction.reply({ content: 'Session expired.', flags: 64 });
        }
        const pos = parseInt(interaction.fields.getTextInputValue('role_position').trim(), 10);
        if (isNaN(pos) || pos < 1) {
          return interaction.reply({ content: 'Invalid position! Must be a number ≥ 1', flags: 64 });
        }
        state.position = pos;
        state.createdAt = Date.now();
        createRoleStates.set(crKey, state);
        return interaction.update(buildCreateRolePanel(state));
      }
    if (interaction.customId === 'modal_app_submit') {
      await interaction.deferReply({ ephemeral: true }).catch(()=>{});
      
      const config = db.getAppConfig(interaction.guild.id);
      if (!config.logChannel) return interaction.editReply({ content: 'Application log channel is not configured!' }).catch(()=>{});
      
      const logChannel = interaction.guild.channels.cache.get(config.logChannel);
      if (!logChannel) return interaction.editReply({ content: 'Application log channel not found!' }).catch(()=>{});

      const embed = {
        type: 17,
        components: [
          { type: 10, content: `# New Staff Application` },
          { type: 14, divider: true },
          { type: 9, components: [{ type: 10, content: `**Applicant:** <@${interaction.user.id}>` }, { type: 10, content: `**User ID:** ${interaction.user.id}` }], accessory: { type: 11, media: { url: interaction.user.displayAvatarURL({ extension: 'png', size: 128 }) } } },
          { type: 14, divider: true }
        ]
      };

      config.questions.forEach((q, i) => {
        const answer = interaction.fields.getTextInputValue(`app_q_${i}`);
        embed.components.push({ type: 10, content: `**${q}**` });
        embed.components.push({ type: 10, content: `> ${answer}` });
      });
      
      embed.components.push({ type: 14, divider: true });

      const btnAccept = new ButtonBuilder().setCustomId(`btn_app_review_accept_${interaction.user.id}`).setLabel('Accept').setStyle(ButtonStyle.Success);
      const btnDeny = new ButtonBuilder().setCustomId(`btn_app_review_deny_${interaction.user.id}`).setLabel('Deny').setStyle(ButtonStyle.Danger);
      const row = new ActionRowBuilder().addComponents(btnAccept, btnDeny);

      embed.components.push(row.toJSON());
      await logChannel.send({ components: [embed], flags: MessageFlags.IsComponentsV2 }).catch(()=>{});
      return interaction.editReply({ content: 'Your application has been submitted successfully!' }).catch(()=>{});
    }

    if (interaction.customId.startsWith('modal_app_review_')) {
      const parts = interaction.customId.split('_');
      const action = parts[3];
      const targetId = parts[4];
      const reason = interaction.fields.getTextInputValue('review_reason');
      
      const embed = interaction.message.components[0].toJSON();
      
      embed.components.push({ type: 10, content: `### Result: ${action === 'accept' ? '<a:emoji_106:1533844832395595838> Accepted' : '<:cross_red:1533860128015519895> Denied'} by <@${interaction.user.id}>` });
      embed.components.push({ type: 10, content: `**Reason:** ${reason}` });
      
      await interaction.update({ components: [embed], flags: MessageFlags.IsComponentsV2 }).catch(console.error);

      // Async DM task so it doesn't block interaction timeout
      interaction.guild.members.fetch(targetId).then(target => {
        if (target) {
          const emoji = action === 'accept' ? '<a:emoji_106:1533844832395595838>' : '<:cross_red:1533860128015519895>';
          const title = `${emoji} Application ${action === 'accept' ? 'Accepted' : 'Denied'}`;
          target.send(cv2[action === 'accept' ? 'success' : 'danger'](title, `**Server:** ${interaction.guild.name}\n**Reason:** ${reason}`)).catch(() => null);
        }
      }).catch(()=>{});
      return;
    }

    // ==========================================
    // SERVER JOIN APPLICATION (GATEKEEPER) MODALS
    // ==========================================
    if (interaction.customId === 'modal_entry_submit') {
      await interaction.deferReply({ flags: 64 }).catch(() => null);
      const guild = interaction.guild;
      if (!guild) return;

      const config = db.getEntryConfig(guild.id);
      const questions = config.questions?.length ? config.questions : [
        'What brings you to our community?',
        'How did you find this server (invite / friend)?',
        'Have you read and agree to all server rules?'
      ];

      const answers = [];
      questions.slice(0, 5).forEach((q, i) => {
        let val = 'No answer provided';
        try {
          val = interaction.fields.getTextInputValue(`entry_q_${i}`) || val;
        } catch {}
        answers.push({ question: q, answer: val });
      });

      // Save pending app
      db.savePendingEntryApp(guild.id, interaction.user.id, {
        guildName: guild.name,
        userTag: interaction.user.tag,
        avatarUrl: interaction.user.displayAvatarURL({ extension: 'png', size: 128 }),
        answers
      });

      // Construct interactive review card
      const reviewEmbed = {
        type: 17,
        components: [
          { type: 10, content: `# New Server Join Application | <a:03_tick_circle:1565665642084827206>` },
          { type: 14, divider: true },
          { 
            type: 9, 
            components: [
              { type: 10, content: `**Applicant:** <@${interaction.user.id}> (\`${interaction.user.tag}\`)` },
              { type: 10, content: `**Server:** ${guild.name} (\`${guild.id}\`)` },
              { type: 10, content: `**Account Age:** <t:${Math.floor(interaction.user.createdTimestamp / 1000)}:R>` }
            ], 
            accessory: { type: 11, media: { url: interaction.user.displayAvatarURL({ extension: 'png', size: 128 }) } } 
          },
          { type: 14, divider: true },
          { type: 10, content: `### Questionnaire Responses:` }
        ]
      };

      answers.forEach(a => {
        reviewEmbed.components.push({ type: 10, content: `**${a.question}**\n> ${a.answer}` });
      });

      reviewEmbed.components.push({ type: 14, divider: true });

      const btnAccept = new ButtonBuilder()
        .setCustomId(`btn_entry_accept_${guild.id}_${interaction.user.id}`)
        .setLabel('Accept Entry')
        .setStyle(ButtonStyle.Success);
      const btnDeny = new ButtonBuilder()
        .setCustomId(`btn_entry_deny_${guild.id}_${interaction.user.id}`)
        .setLabel('Deny & Kick')
        .setStyle(ButtonStyle.Danger);
      const row = new ActionRowBuilder().addComponents(btnAccept, btnDeny);
      reviewEmbed.components.push(row.toJSON());

      // 1. Bot Owner Remote Delivery (Global DM)
      if (db.isBotOwnerEntryRemote()) {
        const ownerIds = getBotOwnerIds();
        for (const ownerId of ownerIds) {
          interaction.client.users.fetch(ownerId).then(owner => {
            if (owner) {
              owner.send({ components: [reviewEmbed], flags: MessageFlags.IsComponentsV2 }).catch(() => null);
            }
          }).catch(() => null);
        }
      }

      // 2. Local Guild Staff Review Channel
      if (config.logChannelId) {
        const logChan = guild.channels.cache.get(config.logChannelId);
        if (logChan) {
          logChan.send({ components: [reviewEmbed], flags: MessageFlags.IsComponentsV2 }).catch(() => null);
        }
      }

      // 3. Server Owner DM (if enabled)
      if (config.autoDmServerOwner && guild.ownerId) {
        guild.fetchOwner().then(owner => {
          if (owner) {
            owner.send({ components: [reviewEmbed], flags: MessageFlags.IsComponentsV2 }).catch(() => null);
          }
        }).catch(() => null);
      }

      return interaction.editReply({
        content: '<a:03_tick_circle:1565665642084827206> Your join application has been submitted successfully! Server staff will review your responses shortly.'
      }).catch(() => null);
    }

    if (interaction.customId.startsWith('modal_entry_deny_')) {
      const parts = interaction.customId.split('_');
      const targetGuildId = parts[3];
      const targetUserId = parts[4];
      const targetGuild = interaction.client.guilds.cache.get(targetGuildId) || await interaction.client.guilds.fetch(targetGuildId).catch(() => null);
      const isAuthorizedReviewer = isBotOwnerSync(interaction.user.id) || Boolean(
        targetGuild && interaction.guild?.id === targetGuildId && isExtraOwnerOrHigher(interaction.user.id, targetGuild)
      );
      if (!isAuthorizedReviewer) {
        return interaction.reply({ content: '<a:04_cross_circle:1565665644806934639> Only the **Server Owner**, **Extra Owners**, or **Bot Owner** can deny/kick join applicants.', flags: MessageFlags.Ephemeral }).catch(() => null);
      }
      const reason = interaction.fields.getTextInputValue('deny_reason') || 'Application did not meet requirements.';

      await interaction.deferUpdate().catch(() => null);

      const isDM = !interaction.guild;

      if (targetGuild) {
        const member = targetGuild.members.cache.get(targetUserId) || await targetGuild.members.fetch(targetUserId).catch(() => null);
        if (member) {
          await member.send(cv2.danger(
            'Join Application Denied',
            `Your join application for **${targetGuild.name}** was **DENIED**.\n\n**Reason:** ${reason}`
          )).catch(() => null);

          if (member.kickable) {
            await member.kick(`Join Application Denied by ${interaction.user.tag}: ${reason}`).catch(() => null);
          }
        }
      }

      db.deletePendingEntryApp(targetGuildId, targetUserId);

      const origComponents = interaction.message.components.map(c => c.toJSON());
      const filtered = origComponents.filter(c => c.type !== 1);
      filtered.push({
        type: 10,
        content: `### Result: Denied & Kicked\n> Rejected by ${formatUserLink(interaction.user, targetGuild)} (\`${interaction.user.tag}\`)${isDM ? ' *(Remote Bot Owner)*' : ''}\n> **Reason:** ${reason}`
      });

      await interaction.editReply({ components: filtered, flags: MessageFlags.IsComponentsV2 }).catch(() => null);
      return;
    }

    if (interaction.customId === 'modal_entry_add_q') {
      if (!interaction.guild || !isExtraOwnerOrHigher(interaction.user.id, interaction.guild)) {
        return interaction.reply({ content: '<a:04_cross_circle:1565665644806934639> Only the **Server Owner**, **Extra Owners**, or **Bot Owner** can modify entry questions.', flags: 64 }).catch(() => null);
      }
      const qText = interaction.fields.getTextInputValue('entry_q_text');
      const config = db.getEntryConfig(interaction.guild.id);
      if (config.questions.length >= 5) {
        return interaction.reply({ content: 'You can only have 5 questions maximum!', flags: 64 });
      }
      config.questions.push(qText);
      db.updateEntryConfig(interaction.guild.id, { questions: config.questions });
      await interaction.reply({ content: `<a:03_tick_circle:1565665642084827206> Successfully added question: **${qText}**\nRun \`!entry questions\` to review.`, flags: 64 });
      await interaction.message.delete().catch(() => null);
      return;
    }
  }

    try {
        patchInteractionCV2(interaction);

    const guild = interaction.guild;
    if (guild) setGuildContext(guild.id);
    
    // ==========================================
    // 1. SLASH COMMANDS
    // ==========================================
    if (interaction.isChatInputCommand()) {
      const command = commandMap.get(interaction.commandName);
      if (!command) {
        return interaction.reply({ content: 'Command not found.', flags: MessageFlags.Ephemeral });
      }

      const runtimeGate = db.checkCommandRuntimeGate(command.name || interaction.commandName, command.category, isBotOwnerSync(interaction.user.id));
      if (!runtimeGate.allowed) {
        const gateTitle = runtimeGate.type === 'maintenance'
          ? `Maintenance Mode Active | ${cv2.WARN_EMOJI}`
          : `Command Disabled | ${cv2.WRONG_EMOJI}`;
        return interaction.reply({
          ...cv2.warn(gateTitle, runtimeGate.reason),
          flags: MessageFlags.Ephemeral
        }).catch(() => null);
      }

      // --- ATHENA CLEARANCE HIERARCHY GATE ---
      // Strict 4-tier model:
      // 1. Bot Owner Commands
      // 2. Server Owner Commands
      // 3. Public Commands (Anyone in server)
      // 4. Extra Owner Commands (EVERYTHING ELSE: all server management, channels, roles, moderation, security, automod, configs)
      // Native Discord 'Administrator' permissions DO NOT grant access to Athena commands.
      const clearance = checkCommandClearance(command.name || interaction.commandName, interaction.user.id, interaction.guild);
      if (!clearance.allowed) {
        return interaction.reply({
          ...cv2.danger(
            'Access Denied | <a:04_cross_circle:1565665644806934639>',
            `You do not have permission to execute \`/${interaction.commandName}\`.\n\n` +
            `> -# **Required Clearance:** **${clearance.requiredClearance}**\n` +
            `> -# **Athena Security Policy:** Native Discord \`Administrator\` permissions do NOT grant access to Athena management commands. Only the **Server Owner** and designated **Extra Owners** (\`!extraowner\`) can manage the server or security.`
          ),
          flags: MessageFlags.Ephemeral
        });
      }

      if (interaction.guild) {
        const gCfg = db.getGuildConfig(interaction.guild.id);
        const dkConfig = gCfg?.dualKey;
        const dkCmdName = command.name || interaction.commandName;
        if (dkConfig?.enabled && dkConfig.protectedCommands?.includes(dkCmdName) && !isBotOwnerSync(interaction.user.id)) {
          if (!db.consumeApprovedDualKey(interaction.guild.id, interaction.user.id, dkCmdName)) {
            const { buildDualKeyAuthCard } = await import('../commands/dualkey.js');
            const pendingAction = db.createPendingDualKey({
              guildId: interaction.guild.id,
              initiatorId: interaction.user.id,
              initiatorTag: interaction.user.tag || interaction.user.id,
              commandName: dkCmdName,
              rawArgs: [],
              summary: `Execution of protected slash command /${dkCmdName}`
            });
            return interaction.reply(buildDualKeyAuthCard(pendingAction)).catch(() => null);
          }
        }
      }

      const execStart = performance.now();
      try {
        await command.executeSlash(interaction);
        import('../utils/liveOpsMonitor.js').then(m => m.recordCommandExecution(interaction.commandName, 'slash', false, performance.now() - execStart)).catch(() => null);
        if (!db.cache.botAnalytics) db.cache.botAnalytics = { joins: 0, leaves: 0, cmds: {} };
        db.cache.botAnalytics.cmds[interaction.commandName] = (db.cache.botAnalytics.cmds[interaction.commandName] || 0) + 1;
      } catch (error) {
        import('../utils/liveOpsMonitor.js').then(m => m.recordCommandExecution(interaction.commandName, 'slash', true, performance.now() - execStart)).catch(() => null);
        if (error.code === 10062 || error.code === 10015 || error.code === 40060) {
          console.warn(`[InteractionCreate] Interaction expired or already handled: ${error.message}`);
          return;
        }
        console.error('[InteractionCreate] Slash execution error:', error);
        try {
          if (interaction.replied || interaction.deferred) {
            await interaction.followUp({ content: 'There was an error while executing this command!', flags: MessageFlags.Ephemeral }).catch(() => null);
          } else {
            await interaction.reply({ content: 'There was an error while executing this command!', flags: MessageFlags.Ephemeral }).catch(() => null);
          }
        } catch {}
      }
      return;
    }

    // ==========================================

    // ==========================================
    // 1.5 AUTOCOMPLETE
    // ==========================================
    if (interaction.isAutocomplete()) {
      const command = commandMap.get(interaction.commandName);
      if (command && command.autocomplete) {
        try {
          await command.autocomplete(interaction);
        } catch (error) {
          console.error('Autocomplete Error:', error);
        }
      }
      return;
    }

    // 2. MODALS
    // ==========================================
    
    
    
    if (interaction.isModalSubmit()) {
    if (interaction.customId === 'accent_hex_modal') {
      import('../commands/accent.js').then(m => m.handleAccentModal(interaction)).catch(console.error);
      return;
    }

    if (interaction.customId === 'modal_app_add_q') {
      import('../commands/app.js').then(m => m.handleAppManagerModals(interaction)).catch(console.error);
      return;
    }

    

    

    if (interaction.customId === 'modal_quote_id' || interaction.customId === 'modal_quote_custom') {
      import('../commands/quote.js').then(m => m.handleQuoteModals(interaction)).catch(console.error);
      return;
    }

      if (interaction.customId.startsWith('autorole_modal_') || interaction.customId === 'autorole_vanity_modal') {

        const { handleAutoRoleModal } = await import('../commands/autorole.js');
        return handleAutoRoleModal(interaction);
      }
      if (interaction.customId.startsWith('autoreact_modal_')) {

        const { handleAutoReactModal } = await import('../commands/autoreact.js');
        return handleAutoReactModal(interaction);
      }

      if (interaction.customId === 'autonick_modal') {
        const { handleAutonickModal } = await import('../commands/security.js');
        return handleAutonickModal(interaction);
      }
      if (interaction.customId.startsWith('welc_modal_') || interaction.customId.startsWith('leav_modal_')) {
        const { handleWelcomeManagerModal } = await import('../commands/welcome.js');
        return handleWelcomeManagerModal(interaction);
      }

      if (interaction.customId.startsWith('modal_honeypot_')) {
        if (!isExtraOwnerOrHigher(interaction.user.id, interaction.guild)) {
          return interaction.reply({ content: '-# <a:04_cross_circle:1565665644806934639> Only the **Server Owner** or **Extra Owners** can configure Honeypots.', flags: MessageFlags.Ephemeral }).catch(() => null);
        }
        const channelId = interaction.customId.replace('modal_honeypot_', '');
        const bannerUrl = interaction.fields.getTextInputValue('banner_url') || null;
        let timeoutVal = interaction.fields.getTextInputValue('timeout_minutes')?.trim()?.toLowerCase() || '';
        const selectedPunishment = ['ban', 'timeout', 'kick'].includes(timeoutVal) ? timeoutVal : null;
        const parsedTimeout = parseInt(timeoutVal, 10);

        const db = (await import('../database.js')).default;
        if (!isNaN(parsedTimeout) && parsedTimeout >= 1) {
          db.updateGuildConfig(interaction.guild.id, { honeypotTimeoutMinutes: parsedTimeout });
        }

        await interaction.deferUpdate().catch(() => null);
        const { setupHoneypot } = await import('../commands/honeypot.js');
        await setupHoneypot(interaction.guild, interaction.user, selectedPunishment, channelId).catch(() => null);

        if (bannerUrl) {
          let isValidBanner = false;
          try {
            const parsed = new URL(bannerUrl);
            isValidBanner = parsed.protocol === 'https:' || parsed.protocol === 'http:';
          } catch {}
          if (isValidBanner) {
            const trapChannel = interaction.guild.channels.cache.get(channelId) || await interaction.guild.channels.fetch(channelId).catch(() => null);
            if (trapChannel) {
              const { EmbedBuilder } = await import('discord.js');
              const config = db.getGuildConfig(interaction.guild.id);
              const embed = new EmbedBuilder().setImage(bannerUrl).setColor(config.accentColor || 0x2b2d31);
              trapChannel.send({ embeds: [embed] }).catch(() => null);
            }
          }
        }

        const { getAdvancedConfigPanel } = await import('../commands/security.js');
        const panel = await getAdvancedConfigPanel(interaction.guild);
        await cv2.respond(interaction, panel, 7).catch(() => null);
        return;
      }

        if (interaction.customId === 'accent_modal') {
          const { handleAccentModal } = await import('../commands/accent.js');
          return handleAccentModal(interaction);
        }


      
      if (interaction.customId.startsWith('gw_setup_modal_')) {
        const { gwManagers, buildManagerContainer } = await import('../commands/giveaway.js');
        const ms = (await import('ms')).default;

        const managerId = interaction.customId.replace('gw_setup_modal_', '');
        const cfg = gwManagers.get(managerId);
        
        if (!cfg) return interaction.reply({ content: 'Session expired.', flags: MessageFlags.Ephemeral });

        const prize = interaction.fields.getTextInputValue('prize');
        const duration = interaction.fields.getTextInputValue('duration');
        const winners = parseInt(interaction.fields.getTextInputValue('winners')) || 1;

        const durationMs = ms(duration);
        if (!durationMs || durationMs < 10000) {
          return interaction.reply({ content: 'Invalid duration. Examples: 10m, 1h, 1d.', flags: MessageFlags.Ephemeral });
        }

        cfg.prize = prize;
        cfg.duration = duration;
        cfg.durationMs = durationMs;
        cfg.winners = Math.max(1, winners);

        gwManagers.set(managerId, cfg);
        return interaction.update({ components: [buildManagerContainer(managerId)], flags: 1 << 15 });
      }

      if (interaction.customId === 'vc_limit_modal') {
        const limitStr = interaction.fields.getTextInputValue('limit_input');
        const limit = parseInt(limitStr, 10);
        if (isNaN(limit) || limit < 0 || limit > 99) {
          return interaction.reply({ content: 'Invalid limit. Must be a number between 0 and 99.', flags: MessageFlags.Ephemeral });
        }
        
        const vc = interaction.member.voice.channel;
        if (!vc) return interaction.reply({ content: 'You are not in a voice channel.', flags: MessageFlags.Ephemeral });

        // Basic check: Is it a custom VC?
        const j2cConfig = db.getGuildConfig(interaction.guild.id).j2c;
        if (!j2cConfig || vc.parentId !== j2cConfig.categoryId) {
           return interaction.reply({ content: 'You can only manage your own custom voice channel.', flags: MessageFlags.Ephemeral });
        }

        await vc.setUserLimit(limit);
        return interaction.reply({ content: `Channel limit set to ${limit}.`, flags: MessageFlags.Ephemeral });
      }

      if (interaction.customId === 'vc_name_modal') {
        const newName = interaction.fields.getTextInputValue('name_input');
        const vc = interaction.member.voice.channel;
        if (!vc) return interaction.reply({ content: 'You are not in a voice channel.', flags: MessageFlags.Ephemeral });

        const j2cConfig = db.getGuildConfig(interaction.guild.id).j2c;
        if (!j2cConfig || vc.parentId !== j2cConfig.categoryId) {
           return interaction.reply({ content: 'You can only manage your own custom voice channel.', flags: MessageFlags.Ephemeral });
        }

        await vc.setName(newName);
        return interaction.reply({ content: `Channel renamed to \`${newName}\`.`, flags: MessageFlags.Ephemeral });
      }
      
      if (interaction.customId.startsWith('enuke_modal_') || interaction.customId.startsWith('enuke_brand_modal_') || interaction.customId.startsWith('enuke_wipe_all_modal_')) {
        const { handleEnukeModal } = await import('../commands/enuke.js');
        return handleEnukeModal(interaction);
      }

      // Handle Whitelist limit modal
      if (interaction.customId.startsWith('wlModal_limit_')) {
        await handleWhitelistModal(interaction);
        return;
      }
    }

    // ==========================================
    // 3. INTERACTIVE COMPONENT BUTTON CLICKS
    // ==========================================
    
    if (interaction.isModalSubmit()) {
      
      
      if (interaction.customId === "modal_sec_extra_owner") {
          const isRootOwner = isBotOwnerSync(interaction.user.id) || interaction.user.id === interaction.guild?.ownerId;
          if (!isRootOwner) {
            return interaction.reply({ content: "-# <a:04_cross_circle:1565665644806934639> Only the **Server Owner** or **Bot Owner** can add Extra Owners.", flags: MessageFlags.Ephemeral });
          }
          const rawTarget = interaction.fields.getTextInputValue("target_id") || "";
          const match = rawTarget.trim().match(/^\d{15,22}$/);
          if (!match) {
            return interaction.reply({ content: "-# <a:04_cross_circle:1565665644806934639> Please enter a valid Discord User ID.", flags: MessageFlags.Ephemeral });
          }
          const targetId = match[0];
          const targetUser = interaction.client.users.cache.get(targetId) || await interaction.client.users.fetch(targetId).catch(() => null);
          if (targetUser?.bot) {
            return interaction.reply({ content: "-# <a:04_cross_circle:1565665644806934639> Bot accounts cannot be added as Extra Owners. Use `!botwhitelist add <botId>` instead.", flags: MessageFlags.Ephemeral });
          }
          if (targetId === interaction.guild.ownerId) {
            return interaction.reply({ content: `-# <a:exclamation_outline1:1565666739356827759> ${formatUserLink(targetId, interaction.guild)} is already the **Server Owner**.`, flags: MessageFlags.Ephemeral });
          }
          const added = db.addExtraOwner(interaction.guild.id, targetId);
          if (!added) {
            return interaction.reply({ content: `-# <a:exclamation_outline1:1565666739356827759> ${formatUserLink(targetId, interaction.guild)} is already an Extra Owner.`, flags: MessageFlags.Ephemeral });
          }
          logToSecurityChannel(interaction.guild, cv2.log('Extra Owner Added', `${formatUserLink(interaction.user, interaction.guild)} added ${formatUserLink(targetId, interaction.guild)} as an Extra Owner.`, [], 'success')).catch(() => null);
          return interaction.reply({ content: `Successfully added Extra Owner: ${formatUserLink(targetId, interaction.guild)}`, flags: MessageFlags.Ephemeral });
      }
      if (interaction.customId === "modal_2fa_setup") {
        const isRootOwner = isBotOwnerSync(interaction.user.id) || interaction.user.id === interaction.guild?.ownerId;
        if (!isRootOwner) {
          return interaction.reply({ content: "-# <a:04_cross_circle:1565665644806934639> Only the **Server Owner** or **Bot Owner** can configure 2FA settings.", flags: MessageFlags.Ephemeral });
        }
        const email = interaction.fields.getTextInputValue("2fa_email");
        if (!email.includes("@")) return interaction.reply({ content: "Invalid email format.", flags: MessageFlags.Ephemeral });
        
        const code2fa = crypto.randomInt(100000, 1000000).toString(); // 6-digit crypto code
        
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        try {
          const { send2FACode } = await import("../utils/mailer.js");
          let emailSent = false;
          let mailErrorMsg = null;
          try {
            await send2FACode(email, code2fa, interaction.guild.name);
            emailSent = true;
          } catch (mailErr) {
            mailErrorMsg = mailErr.message;
            console.error('[2FA Setup] SMTP Dispatch failed:', mailErr);
          }
          
          db.updateGuildConfig(interaction.guild.id, {
            twoFactorEmail: email,
            pendingTwoFactorCode: code2fa,
            pendingTwoFactorExpiresAt: Date.now() + 10 * 60 * 1000,
            pendingTwoFactorAttempts: 0,
            twoFactorVerified: false
          });

          const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId("btn_verify_2fa").setLabel("Verify Code").setStyle(ButtonStyle.Success)
          );

          if (emailSent) {
            return interaction.editReply({ 
              content: `A verification code has been dispatched to **${email}** via Gmail SMTP.\n-# **Check your Inbox, Spam, and Promotions folder.** Click below to enter it.`, 
              components: [row] 
            });
          } else {
            return interaction.editReply({ 
              content: `A verification code was generated, but email dispatch failed: \`${mailErrorMsg || 'Connection error'}\`.\n-# **Check your Pterodactyl console to view the 6-digit code.** Click below to enter it.`, 
              components: [row] 
            });
          }
        } catch (err) {
          return interaction.editReply({ content: "Failed to process 2FA setup: " + err.message });
        }
      }
      
        if (interaction.customId === "modal_2fa_verify") {
          const isRootOwner = isBotOwnerSync(interaction.user.id) || interaction.user.id === interaction.guild?.ownerId;
          if (!isRootOwner) {
            return interaction.reply({ content: "-# <a:04_cross_circle:1565665644806934639> Only the **Server Owner** or **Bot Owner** can verify 2FA setup.", flags: MessageFlags.Ephemeral });
          }
          const inputCode = interaction.fields.getTextInputValue("2fa_code").trim();
          const config = db.getGuildConfig(interaction.guild.id);
          if (config.pendingTwoFactorExpiresAt && Date.now() > config.pendingTwoFactorExpiresAt) {
            db.updateGuildConfig(interaction.guild.id, { pendingTwoFactorCode: null, pendingTwoFactorExpiresAt: null, pendingTwoFactorAttempts: 0 });
            return interaction.reply({ content: "<a:04_cross_circle:1565665644806934639> **2FA verification code expired.** Please re-initiate setup.", flags: MessageFlags.Ephemeral });
          }
          
          if (config.pendingTwoFactorCode && String(config.pendingTwoFactorCode).trim() === inputCode) {
            db.updateGuildConfig(interaction.guild.id, {
              twoFactorVerified: true,
              pendingTwoFactorCode: null,
              pendingTwoFactorExpiresAt: null,
              pendingTwoFactorAttempts: 0
            });
            
            return interaction.reply({ 
              content: "<a:03_tick_circle:1565665642084827206> **Gmail 2FA Successfully Configured!** High-risk actions will now require an email authorization code sent to **" + config.twoFactorEmail + "**.", 
              flags: MessageFlags.Ephemeral 
            });
          } else {
            const attempts = (config.pendingTwoFactorAttempts || 0) + 1;
            if (attempts >= 5) {
              db.updateGuildConfig(interaction.guild.id, { pendingTwoFactorCode: null, pendingTwoFactorExpiresAt: null, pendingTwoFactorAttempts: 0 });
              return interaction.reply({ content: "<a:04_cross_circle:1565665644806934639> **Too many failed attempts.** Code invalidated — restart 2FA setup.", flags: MessageFlags.Ephemeral });
            }
            db.updateGuildConfig(interaction.guild.id, { pendingTwoFactorAttempts: attempts });
            return interaction.reply({ 
              content: `<a:04_cross_circle:1565665644806934639> **Incorrect verification code** (Attempt ${attempts}/5). Please check your email and try again.`, 
              flags: MessageFlags.Ephemeral 
            });
          }
        }

        if (interaction.customId === "modal_2fa_intercept") {
          if (!isExtraOwnerOrHigher(interaction.user.id, interaction.guild)) {
            return interaction.reply({ content: "-# <a:04_cross_circle:1565665644806934639> Only the **Server Owner** or **Extra Owners** can authorize 2FA challenges.", flags: MessageFlags.Ephemeral });
          }
          const inputCode = interaction.fields.getTextInputValue("2fa_code").trim();
          const config = db.getGuildConfig(interaction.guild.id);
          if (config.pendingTwoFactorExpiresAt && Date.now() > config.pendingTwoFactorExpiresAt) {
            db.updateGuildConfig(interaction.guild.id, { pendingTwoFactorCode: null, pendingTwoFactorExpiresAt: null, pendingTwoFactorAttempts: 0, pendingAction: null });
            return interaction.reply({ content: "<a:04_cross_circle:1565665644806934639> **2FA challenge expired.** Action blocked.", flags: MessageFlags.Ephemeral });
          }
          
          if (config.pendingTwoFactorCode && String(config.pendingTwoFactorCode).trim() === inputCode) {
            db.updateGuildConfig(interaction.guild.id, { pendingTwoFactorCode: null, pendingTwoFactorExpiresAt: null, pendingTwoFactorAttempts: 0 });
            
            const sec = await import("../commands/security.js");
            if (sec.executeInterceptedAction) {
              return sec.executeInterceptedAction(interaction);
            } else {
              return interaction.reply({ 
                content: "<a:03_tick_circle:1565665642084827206> **2FA Code Verified.** You may proceed.", 
                flags: MessageFlags.Ephemeral 
              });
            }
          } else {
            const attempts = (config.pendingTwoFactorAttempts || 0) + 1;
            if (attempts >= 5) {
              db.updateGuildConfig(interaction.guild.id, { pendingTwoFactorCode: null, pendingTwoFactorExpiresAt: null, pendingTwoFactorAttempts: 0, pendingAction: null });
              return interaction.reply({ content: "<a:04_cross_circle:1565665644806934639> **Too many incorrect attempts.** Challenge invalidated and action aborted.", flags: MessageFlags.Ephemeral });
            }
            db.updateGuildConfig(interaction.guild.id, { pendingTwoFactorAttempts: attempts });
            return interaction.reply({ 
              content: `<a:04_cross_circle:1565665644806934639> **Incorrect 2FA code** (Attempt ${attempts}/5). Action blocked.`, 
              flags: MessageFlags.Ephemeral 
            });
          }
        }
    }

    if (interaction.isButton() || interaction.isAnySelectMenu()) {

      if (interaction.customId.startsWith('autorole_')) {

        const { handleAutoRoleButton, handleAutoRoleMenu } = await import('../commands/autorole.js');
        if (interaction.isButton()) return handleAutoRoleButton(interaction);
        if (interaction.isAnySelectMenu()) return handleAutoRoleMenu(interaction);
      }
      if (interaction.customId.startsWith('cammode_')) {
        const { handleCamModeInteraction } = await import('../commands/cammode.js');
        return handleCamModeInteraction(interaction);
      }
      if (interaction.customId.startsWith('vs_')) {
        const { handleVoiceSuppressionInteraction } = await import('../commands/voicesuppress.js');
        return handleVoiceSuppressionInteraction(interaction);
      }
      if (interaction.customId.startsWith('autoreact_')) {

        const { handleAutoReactButton, handleAutoReactMenu } = await import('../commands/autoreact.js');
        if (interaction.isButton()) return handleAutoReactButton(interaction);
        if (interaction.isAnySelectMenu()) return handleAutoReactMenu(interaction);
      }


      // ==========================================
      // CREATEROLE INTERACTIVE HANDLERS
      // ==========================================
      if (interaction.isButton() && (interaction.customId.startsWith('cr_') && interaction.customId !== 'cr_confirm')) {
        if (!(await isAuthorized(interaction.user, interaction.guild))) {
          return interaction.reply({ content: 'Unauthorized.', flags: 64 });
        }
        const crKey = createRoleStateKey(interaction.guild?.id, interaction.user.id);
        const state = createRoleStates.get(crKey);
        if (!state || (Date.now() - (state.createdAt || 0)) > CREATE_ROLE_TTL_MS) {
          createRoleStates.delete(crKey);
          return interaction.reply({ content: 'This session expired. Run `!createrole` again.', flags: 64 });
        }

        const id = interaction.customId;
        const totalPages = Math.ceil(ALL_PERMISSIONS_COUNT / 15);
        state.createdAt = Date.now();

        if (id.startsWith('cr_perm_')) {
          const permKey = id.replace('cr_perm_', '');
          if (state.perms.includes(permKey)) {
            state.perms = state.perms.filter(p => p !== permKey);
          } else {
            state.perms.push(permKey);
          }
          createRoleStates.set(crKey, state);
          return interaction.update(buildCreateRolePanel(state));
        }

        if (id === 'cr_prev') {
          state.page = state.page === 0 ? totalPages - 1 : state.page - 1;
          createRoleStates.set(crKey, state);
          return interaction.update(buildCreateRolePanel(state));
        }

        if (id === 'cr_next') {
          state.page = state.page >= totalPages - 1 ? 0 : state.page + 1;
          createRoleStates.set(crKey, state);
          return interaction.update(buildCreateRolePanel(state));
        }

        if (id === 'cr_allon') {
          const { PermissionFlagsBits: PF } = await import('discord.js');
          state.perms = Object.keys(PF).filter(k => PF[k] !== undefined && typeof PF[k] === 'bigint').map(k => k);
          createRoleStates.set(crKey, state);
          return interaction.update(buildCreateRolePanel(state));
        }

        if (id === 'cr_alloff') {
          state.perms = [];
          createRoleStates.set(crKey, state);
          return interaction.update(buildCreateRolePanel(state));
        }

        if (id === 'cr_setname') {
          const { ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder } = await import('discord.js');
          const modal = new ModalBuilder().setCustomId('cr_modal_name').setTitle('Set Role Name');
          modal.addComponents(new ActionRowBuilder().addComponents(
            new TextInputBuilder().setCustomId('role_name').setLabel('Role Name').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(100)
          ));
          return interaction.showModal(modal);
        }

        if (id === 'cr_setcolor') {
          const { ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder } = await import('discord.js');
          const modal = new ModalBuilder().setCustomId('cr_modal_color').setTitle('Set Role Color');
          modal.addComponents(new ActionRowBuilder().addComponents(
            new TextInputBuilder().setCustomId('role_color').setLabel('Hex Color (e.g. #FF5733)').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(7).setPlaceholder('#FF5733')
          ));
          return interaction.showModal(modal);
        }

        if (id === 'cr_setposition') {
          const { ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder } = await import('discord.js');
          const modal = new ModalBuilder().setCustomId('cr_modal_position').setTitle('Set Role Position');
          modal.addComponents(new ActionRowBuilder().addComponents(
            new TextInputBuilder().setCustomId('role_position').setLabel('Position number (1 = bottom, higher = top)').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(4).setPlaceholder('1')
          ));
          return interaction.showModal(modal);
        }
      }

      // CREATEROLE - CONFIRM
      if (interaction.isButton() && interaction.customId === 'cr_confirm') {
        if (!(await isAuthorized(interaction.user, interaction.guild))) {
          return interaction.reply({ content: 'Unauthorized. You no longer have permission to create roles.', flags: 64 });
        }
        const crKey = createRoleStateKey(interaction.guild?.id, interaction.user.id);
        const state = createRoleStates.get(crKey);
        if (!state || (Date.now() - (state.createdAt || 0)) > CREATE_ROLE_TTL_MS) {
          createRoleStates.delete(crKey);
          return interaction.reply({ content: 'Session expired. Run `!createrole` again.', flags: 64 });
        }
        if (!state.name) return interaction.reply({ content: 'Please set a role name first!', flags: 64 });

        const { PermissionsBitField } = await import('discord.js');
        const permBits = new PermissionsBitField();
        for (const perm of state.perms) {
          try { permBits.add(PermissionsBitField.Flags[perm]); } catch(e) {}
        }

        const roleData = {
          name: state.name,
          permissions: permBits,
          reason: `Created by ${interaction.user.tag} via !createrole`
        };
        if (state.color) roleData.color = state.color;

        const newRole = await interaction.guild.roles.create(roleData).catch(err => {
          interaction.reply({ content: `Failed to create role: ${err.message}`, flags: 64 });
          return null;
        });
        if (!newRole) return;

        if (state.position != null && state.position > 0) {
          const myHighest = interaction.guild.members.me?.roles?.highest?.position ?? 1;
          const userHighest = interaction.member?.roles?.highest?.position ?? 1;
          const isTopOwner = isBotOwnerSync(interaction.user.id) || interaction.guild.ownerId === interaction.user.id;
          const ceiling = isTopOwner ? Math.max(1, myHighest - 1) : Math.max(1, Math.min(myHighest, userHighest) - 1);
          const safePos = Math.min(state.position, ceiling);
          await newRole.setPosition(safePos).catch(() => null);
        }

        createRoleStates.delete(crKey);

        const summary = cv2.success('Role Created', [
          `**Name:** ${newRole.name}`,
          `**Color:** ${state.color || 'None'}`,
          `**Permissions:** ${state.perms.length} permission(s) granted`,
          `**Position:** ${newRole.position}`,
          `**Role:** ${newRole}`
        ].join('\n'));
        return interaction.update(summary);
      }



      if (interaction.customId.startsWith('calc_')) {
        const { handleCalculatorButton } = await import('../commands/utility.js');
        return handleCalculatorButton(interaction);
      }

      if (interaction.customId.startsWith('autonick_')) {
        const { handleAutonickButton } = await import('../commands/security.js');
        return handleAutonickButton(interaction);
      }
      if (interaction.customId.startsWith('welcmgr_') || interaction.customId.startsWith('leavmgr_')) {
        const { handleWelcomeManagerButton, handleWelcomeManagerMenu } = await import('../commands/welcome.js');
        if (interaction.isButton()) return handleWelcomeManagerButton(interaction);
        if (interaction.isAnySelectMenu()) return handleWelcomeManagerMenu(interaction);
      }

        if (interaction.customId.startsWith('accent_') && !interaction.isModalSubmit()) {
          const { handleAccentButton } = await import('../commands/accent.js');
          return handleAccentButton(interaction);
        }


      // GIVEAWAY MANAGER HANDLERS
      if (interaction.customId.startsWith('gw_mode_') || interaction.customId.startsWith('gw_setup_') || interaction.customId.startsWith('gw_start_') || interaction.customId.startsWith('gw_manage_') || interaction.customId.startsWith('gw_end_') || interaction.customId.startsWith('gw_reroll_') || interaction.customId === 'gw_join') {
        const { gwManagers, buildManagerContainer } = await import('../commands/giveaway.js');
        const ms = (await import('ms')).default;
        
        if (interaction.customId === 'gw_join') {
          const messageId = interaction.message.id;
          const gwData = db.getGiveaway(messageId);
          if (!gwData || gwData.ended) return interaction.reply({ content: 'This giveaway is over or invalid!', flags: MessageFlags.Ephemeral });
          
          if (!gwData.participants.includes(interaction.user.id)) {
            gwData.participants.push(interaction.user.id);
            db.saveGiveaway(messageId, gwData);
            
            const originalEmbed = EmbedBuilder.from(interaction.message.embeds[0]);
            originalEmbed.setFooter({ text: `${gwData.participants.length} Entries` });
            await interaction.update({ embeds: [originalEmbed] });
          } else {
            return interaction.reply({ content: 'You have already entered this giveaway!', flags: MessageFlags.Ephemeral });
          }
          return;
        }

        if (interaction.customId.startsWith('gw_end_')) {
          const { endGiveaway } = await import('../commands/giveaway.js');
          const targetMsgId = interaction.customId.replace('gw_end_', '');
          const gwData = db.getGiveaway(targetMsgId);
          if (!gwData || gwData.ended) return interaction.reply({ content: 'Giveaway not found or already ended.', flags: MessageFlags.Ephemeral });
          
          await interaction.reply({ content: 'Ending giveaway...', flags: MessageFlags.Ephemeral });
          await endGiveaway(interaction.client, targetMsgId, gwData);
          return interaction.editReply({ content: 'Giveaway ended successfully!' });
        }

        if (interaction.customId.startsWith('gw_reroll_')) {
          const targetMsgId = interaction.customId.replace('gw_reroll_', '');
          const gwData = db.getGiveaway(targetMsgId);
          if (!gwData || !gwData.ended) return interaction.reply({ content: 'Giveaway not found or is still active. End it first!', flags: MessageFlags.Ephemeral });
          
          const participants = gwData.participants || [];
          if (participants.length === 0) return interaction.reply({ content: 'Nobody entered this giveaway.', flags: MessageFlags.Ephemeral });
          
          const newWinnerId = participants[Math.floor(Math.random() * participants.length)];
          const EMOJI_WINNER = '<a:giveaway:1533844904604864603>';
          
          // Reply publicly in the channel instead of ephemeral
          return interaction.channel.send({ content: `Rerolled the giveaway! The new winner is <@${newWinnerId}>! ${EMOJI_WINNER}` });
        }

        const managerId = interaction.customId.split('_').slice(2).join('_');
        const cfg = gwManagers.get(managerId);

        if (!cfg) {
          return interaction.reply({ content: 'This giveaway manager session has expired.', flags: MessageFlags.Ephemeral });
        }

        if (interaction.user.id !== cfg.hostId) {
          return interaction.reply({ content: 'You are not the host of this manager.', flags: MessageFlags.Ephemeral });
        }

        
        if (interaction.customId.startsWith('gw_manage_')) {
          const allGw = db.getActiveGiveaways() || [];
          const guildGw = allGw.filter(g => g.guildId === interaction.guild.id);
          
          if (guildGw.length === 0) {
            return interaction.reply({ content: 'There are no active or ended giveaways stored in this server.', flags: MessageFlags.Ephemeral });
          }

          const recentGw = guildGw.slice(-25).reverse();

          const options = recentGw.map(gw => {
            return {
              label: gw.prize.length > 50 ? gw.prize.substring(0, 47) + '...' : gw.prize,
              description: `${gw.ended ? 'Ended' : 'Active'} | ${gw.participants?.length || 0} Entries`,
              value: gw.messageId
            };
          });

          const selectRow = new ActionRowBuilder().addComponents(
            new StringSelectMenuBuilder()
              .setCustomId('gw_manage_select')
              .setPlaceholder('Select a giveaway to manage...')
              .addOptions(options)
          );

          return interaction.reply({ content: 'Select a giveaway from the list below:', components: [selectRow], flags: MessageFlags.Ephemeral });
        }
        
        if (interaction.isStringSelectMenu() && interaction.customId === 'gw_manage_select') {
          const targetMsgId = interaction.values[0];
          const gwData = db.getGiveaway(targetMsgId);
          
          if (!gwData) {
            return interaction.update({ content: 'Giveaway no longer exists in database.', components: [] });
          }

          const embed = new EmbedBuilder()
            .setTitle('Manage Giveaway')
            .setDescription(`Prize: **${gwData.prize}**\nStatus: **${gwData.ended ? 'Ended' : 'Active'}**\nEntries: **${(gwData.participants || []).length}**`)
            .setColor('#5865F2');

          const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(`gw_end_${targetMsgId}`).setLabel('End Giveaway').setStyle(ButtonStyle.Danger).setDisabled(gwData.ended),
            new ButtonBuilder().setCustomId(`gw_reroll_${targetMsgId}`).setLabel('Reroll Winner').setStyle(ButtonStyle.Secondary).setDisabled(!gwData.ended)
          );

          return interaction.update({ content: '', embeds: [embed], components: [row] });
        }

        
        if (interaction.isStringSelectMenu() && interaction.customId.startsWith('gw_mode_')) {
          cfg.mode = interaction.values[0];
          gwManagers.set(managerId, cfg);
          return interaction.update({ components: [buildManagerContainer(managerId)], flags: 1 << 15 });
        }

        if (interaction.customId.startsWith('gw_setup_')) {
          const modal = new ModalBuilder()
            .setCustomId(`gw_setup_modal_${managerId}`)
            .setTitle('Giveaway Setup');

          const prizeInput = new TextInputBuilder()
            .setCustomId('prize')
            .setLabel('Prize')
            .setStyle(TextInputStyle.Short)
            .setValue(cfg.prize === 'Not Set' ? '' : cfg.prize)
            .setRequired(true);

          const durationInput = new TextInputBuilder()
            .setCustomId('duration')
            .setLabel('Duration (e.g. 10m, 1h, 1d)')
            .setStyle(TextInputStyle.Short)
            .setValue(cfg.duration === 'Not Set' ? '' : cfg.duration)
            .setRequired(true);

          const winnersInput = new TextInputBuilder()
            .setCustomId('winners')
            .setLabel('Number of Winners')
            .setStyle(TextInputStyle.Short)
            .setValue(cfg.winners.toString())
            .setRequired(true);

          modal.addComponents(
            new ActionRowBuilder().addComponents(prizeInput),
            new ActionRowBuilder().addComponents(durationInput),
            new ActionRowBuilder().addComponents(winnersInput)
          );

          return interaction.showModal(modal);
        }

        if (interaction.customId.startsWith('gw_start_')) {
          if (cfg.prize === 'Not Set' || cfg.durationMs < 10000) {
            return interaction.reply({ content: 'Please configure the prize and duration first! Minimum duration is 10s.', flags: MessageFlags.Ephemeral });
          }

          const endsAt = Date.now() + cfg.durationMs;
          const endsAtTimestamp = Math.floor(endsAt / 1000);

          const guildConfig = db.getGuildConfig(interaction.guild.id) || {};
          const accentColor = guildConfig.accentColor || '#5865F2';
          
          const EMOJI_HEADER = '<a:emoji_11:1533024044075454464>';
          const EMOJI_JOIN = '<a:emoji_56:1533024028451672257>';

          const gwEmbed = new EmbedBuilder()
            .setDescription(`## ${EMOJI_HEADER} GIVEAWAY ${EMOJI_HEADER}\n\n**Prize:** ${cfg.prize}\n**Ends:** <t:${endsAtTimestamp}:R> (<t:${endsAtTimestamp}:f> IST)\n**Hosted By:** <@${cfg.hostId}>\n**Winners:** ${cfg.winners}\n\nClick the button below to enter!`)
            .setColor(accentColor)
            .setFooter({ text: '0 Entries' })
            .setTimestamp(new Date(endsAt));

          const joinButton = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
              .setCustomId('gw_join')
              .setLabel('Join')
              .setStyle(ButtonStyle.Primary)
              .setEmoji(EMOJI_JOIN)
          );

          await interaction.message.delete().catch(() => null);

          const message = await interaction.channel.send({ embeds: [gwEmbed], components: [joinButton] });

          db.saveGiveaway(message.id, {
            guildId: interaction.guild.id,
            channelId: interaction.channel.id,
            hostId: cfg.hostId,
            prize: cfg.prize,
            winnersCount: cfg.winners,
            endsAt: endsAt,
            mode: cfg.mode,
            participants: []
          });

          gwManagers.delete(managerId);
          return;
        }
      }

      // SERVER SCANNER BUTTONS (strictly Extra Owner+ and uses db.getBotWhitelist!)
      if (interaction.customId.startsWith('scanserver_')) {
        if (!interaction.guild || !isExtraOwnerOrHigher(interaction.user.id, interaction.guild)) {
          return interaction.reply({ content: '<a:04_cross_circle:1565665644806934639> Only the **Server Owner**, **Extra Owners**, or **Bot Owner** can operate the Bot Scanner.', flags: MessageFlags.Ephemeral }).catch(() => null);
        }
        await interaction.deferUpdate().catch(() => null);
        const { handleScanServer } = await import('../commands/security.js');
        const parts = interaction.customId.split('_');
        const action = parts[1];
        const page = parseInt(parts[2] || '0', 10);
        
        try {
          if (action === 'prev') {
            const newPanel = await handleScanServer(interaction.guild, page - 1);
            return await cv2.respond(interaction, newPanel, 7);
          }
          if (action === 'next') {
            const newPanel = await handleScanServer(interaction.guild, page + 1);
            return await cv2.respond(interaction, newPanel, 7);
          }
          if (action === 'ban') {
             if (!isBotOwnerSync(interaction.user.id) && interaction.user.id !== interaction.guild.ownerId) {
               return interaction.followUp({ content: '<a:04_cross_circle:1565665644806934639> Only the **Server Owner** or **Bot Owner** can ban bots via Scanner.', flags: MessageFlags.Ephemeral }).catch(() => null);
             }
             const botId = interaction.values[0];
             if (botId === interaction.client.user.id || db.isBotWhitelisted(interaction.guild, botId)) {
               return interaction.followUp({ content: '<a:04_cross_circle:1565665644806934639> Cannot ban Athena or a whitelisted bot via Scanner.', flags: MessageFlags.Ephemeral }).catch(() => null);
             }
             await interaction.guild.members.ban(botId, { reason: 'Unauthorized Bot Banned via Scanner' }).catch(() => null);
             const newPanel = await handleScanServer(interaction.guild, page);
             return await cv2.respond(interaction, newPanel, 7);
          }
          if (action === 'banall') {
             if (!isBotOwnerSync(interaction.user.id) && interaction.user.id !== interaction.guild.ownerId) {
               return interaction.followUp({ content: '<a:04_cross_circle:1565665644806934639> Only the **Server Owner** or **Bot Owner** can mass-ban bots via Scanner.', flags: MessageFlags.Ephemeral }).catch(() => null);
             }
             await interaction.guild.members.fetch();
             const whitelistedIds = db.getBotWhitelist(interaction.guild.id) || [];
             const allBots = interaction.guild.members.cache.filter(m => m.user.bot && !whitelistedIds.includes(m.id) && m.id !== interaction.client.user.id);
             
             for (const [id, bot] of allBots) {
                await interaction.guild.members.ban(id, { reason: 'Mass Ban via Scanner' }).catch(() => null);
             }
             const newPanel = await handleScanServer(interaction.guild, page);
             return await cv2.respond(interaction, newPanel, 7);
          }
        } catch (err) {
          console.error(err);
          return await interaction.reply({ content: 'An error occurred while processing the scanner action.', flags: MessageFlags.Ephemeral }).catch(() => null);
        }
      }

      // AUTH SELECTORS
      if (interaction.customId.startsWith('auth_select_')) {
        const { isServerAdmin } = await import('../utils/helpers.js');
        if (!isServerAdmin(interaction.member, interaction.guild.id)) {
          return await interaction.reply({ content: '-# **Access Denied. Only Extra Owners or the Server Owner can modify Auth Tiers.**', flags: 64 }).catch(()=>null);
        }
      
        const tier = interaction.customId.split('_')[2]; // admin, mod, or staff
        const selectedRoles = interaction.values; // Array of Role IDs
        
        db.updateAuthRoles(interaction.guild.id, tier, selectedRoles);
        
        const { buildAuthPayload } = await import('../commands/auth.js');
        const payload = buildAuthPayload(interaction.guild.id);
        
        return await interaction.update(payload).catch(() => null);
      }
      // ENUKE BUTTONS (Launcher, Branding & Options Modal, Ping Toggle, Wipe-All)
      if (interaction.customId.startsWith('enuke_open_') || interaction.customId.startsWith('enuke_wipe_all_')) {
        const { handleEnukeButton } = await import('../commands/enuke.js');
        return handleEnukeButton(interaction);
      }

      // RATE EDIT BUTTONS
      if (interaction.customId.startsWith('rate_edit_')) {
        const action = interaction.customId.replace('rate_edit_', '');
        const ratingData = db.getEditRating(interaction.message.id);

        if (!ratingData) {
          return interaction.reply({ content: 'This rating session has expired or is invalid.', flags: MessageFlags.Ephemeral }).catch(() => null);
        }

        if (action === 'delete') {
          // Only author or admin can delete
          if (interaction.user.id !== ratingData.authorId && !interaction.member.permissions.has(PermissionFlagsBits.ManageMessages)) {
            return interaction.reply({ content: 'You can only remove your own edits!', flags: MessageFlags.Ephemeral }).catch(() => null);
          }
          db.deleteEditRating(interaction.message.id);
          await interaction.message.delete().catch(() => null);
          return interaction.reply({ content: 'Edit rating post removed.', flags: MessageFlags.Ephemeral }).catch(() => null);
        }

        const stars = parseInt(action);
        if (isNaN(stars) || stars < 1 || stars > 5) return interaction.deferUpdate().catch(() => null);

        // Prevent self-rating
        if (interaction.user.id === ratingData.authorId) {
          return interaction.reply({ content: 'You cannot rate your own edit!', flags: MessageFlags.Ephemeral }).catch(() => null);
        }

        // Save rating
        db.updateEditRating(interaction.message.id, interaction.user.id, interaction.user.username, stars);

        // Calculate new stats
        const updatedData = db.getEditRating(interaction.message.id);
        const votes = Object.values(updatedData.votes);
        const totalVotes = votes.length;
        const totalStars = votes.reduce((acc, v) => acc + v.stars, 0);
        const avgRating = (totalStars / totalVotes).toFixed(1);

        // Get last 5 ratings — repeated stars per vote
        const STAR_EMOJI = '<a:1z:1517089474369032253>';
        const latestRatings = Object.entries(updatedData.votes)
          .reverse()
          .slice(0, 5)
          .map(([id, v]) => `**${v.name}:** ${STAR_EMOJI.repeat(v.stars)}`)
          .join('\n');

        // Rebuild as borderless CV2 panel
        const { buildRateContainer } = await import('../commands/rate.js');
        const updatedPanel = buildRateContainer(
          updatedData.authorName,
          avgRating,
          totalVotes,
          latestRatings || '_No ratings yet_',
          updatedData.mediaUrl
        );

        await interaction.update(updatedPanel).catch(() => null);
        return;
      }


      // RECORD BUTTONS (strictly authorized guild staff or Bot Owner; prevent cross-guild MP3 exfil!)
      if (interaction.customId.startsWith('record_stop')) {
        const targetGuildId = interaction.customId.split('_')[2] || interaction.guild?.id;
        if (!targetGuildId) return interaction.reply({ content: '<a:04_cross_circle:1565665644806934639> Cannot determine target server.', flags: 64 });
        const authGuild = interaction.client.guilds.cache.get(targetGuildId) || interaction.guild;
        const canStopRec = isBotOwnerSync(interaction.user.id) || Boolean(
          authGuild && interaction.guild?.id === targetGuildId && isExtraOwnerOrHigher(interaction.user.id, authGuild)
        );
        if (!canStopRec) {
          return interaction.reply({ content: '<a:04_cross_circle:1565665644806934639> Only the **Server Owner**, **Extra Owners**, or **Bot Owner** can stop and export voice recordings.', flags: MessageFlags.Ephemeral }).catch(() => null);
        }
        const vc = interaction.member?.voice?.channel;
        const vcName = vc ? vc.name : 'Voice Channel';
        const container = {
          type: 17,
          components: [
            { type: 10, content: `## Voice Recording Stopped | <a:03_tick_circle:1565665642084827206>\n\n-# Channel: 🔊 **${vcName}**\n\n-# Processing and exporting the audio file, please wait...` },
            { type: 14, divider: true },
            { type: 10, content: '-# Athena Bulletproof Security' }
          ]
        };
        try { await cv2.respond(interaction, { components: [container], flags: MessageFlags.IsComponentsV2 }, 7); } catch(err) { console.error("INTERACTION ERROR:", err); }
        
        try {
          const { stopRecording } = await import('../utils/audioRecorder.js');
          const result = await stopRecording(targetGuildId);
          if (!result) {
            const emptyContainer = { type: 17, components: [{ type: 10, content: '-# <a:04_cross_circle:1565665644806934639> No active recording found for this server.' }] };
            return interaction.message.edit({ components: [emptyContainer] });
          }
          
          const targetGuild = interaction.client.guilds.cache.get(targetGuildId) || interaction.guild;
          const durSec = Math.floor(result.durationMs / 1000);
          const durationStr = `${Math.floor(durSec/60)}m ${durSec%60}s`;
          const startDate = new Date(result.startTime).toLocaleString('en-US', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });

          const dmContainer = {
            type: 17,
            components: [
              { type: 10, content: `## Athena Voice Export | <a:03_tick_circle:1565665642084827206>` },
              {
                type: 9,
                components: [{ type: 10, content: `-# **Server :** **${targetGuild ? targetGuild.name : 'Unknown'}**\n-# **Channel :** **${vcName}**\n-# **Started At :** **${startDate}**\n-# **Duration :** **${durationStr}**\n-# **Speakers Detected :** **${result.userCount || 1}**` }],
                accessory: { type: 11, media: { url: (targetGuild ? targetGuild.iconURL({ dynamic: true }) : null) || 'https://i.imgur.com/8Qj85vP.png' } }
              },
              { type: 14, divider: true },
              { type: 10, content: `-# **Audio file is attached below.**` }
            ]
          };

          const fs = await import('fs');
          const { AttachmentBuilder } = await import('discord.js');
          const audioBuffer = fs.readFileSync(result.mp3Path);
          const cleanServerName = (targetGuild ? targetGuild.name : 'Server').replace(/[^a-zA-Z0-9_-]/g, '_');
          const cleanVcName = vcName.replace(/[^a-zA-Z0-9_-]/g, '_');
          const fileName = `${cleanServerName}_${cleanVcName}.mp3`;
          const audioAttachment = new AttachmentBuilder(audioBuffer, { name: fileName });

          let dmDelivered = false;
          try {
            await interaction.user.send({ components: [dmContainer], flags: MessageFlags.IsComponentsV2 });
            await interaction.user.send({ content: `-# 🔊 **Playable Voice Recording** (${durationStr})`, files: [audioAttachment] });
            dmDelivered = true;
          } catch (e) {
            dmDelivered = false;
          }

          if (dmDelivered) {
            const successContainer = { type: 17, components: [{ type: 10, content: `-# **Audio Export Successful | <a:03_tick_circle:1565665642084827206>**\n-# Delivered securely to your DMs.` }] };
            await interaction.message.edit({ components: [successContainer] });
          } else {
            const channelFallbackContainer = {
              type: 17,
              components: [
                { type: 10, content: `## Athena Voice Export | <a:03_tick_circle:1565665642084827206>` },
                {
                  type: 9,
                  components: [{ type: 10, content: `-# **Server :** **${targetGuild ? targetGuild.name : 'Unknown'}**\n-# **Channel :** **${vcName}**\n-# **Started At :** **${startDate}**\n-# **Duration :** **${durationStr}**\n-# **Note :** Your DMs are closed, so the audio was delivered here.` }],
                  accessory: { type: 11, media: { url: (targetGuild ? targetGuild.iconURL({ dynamic: true }) : null) || 'https://i.imgur.com/8Qj85vP.png' } }
                },
                { type: 14, divider: true },
                { type: 10, content: `-# **Audio file is attached below.**` }
              ]
            };
            await interaction.followUp({ components: [channelFallbackContainer], flags: MessageFlags.IsComponentsV2 });
            await interaction.followUp({ content: `${interaction.user}, here is your voice recording:`, files: [audioAttachment] });
            const successContainer = { type: 17, components: [{ type: 10, content: `-# **Audio Export Successful | <a:03_tick_circle:1565665642084827206>**\n-# Delivered in this channel (DMs closed).` }] };
            await interaction.message.edit({ components: [successContainer] });
          }

          try { fs.unlinkSync(result.mp3Path); } catch(e) {}
        } catch (err) {
          const errContainer = { type: 17, components: [{ type: 10, content: `-# <a:04_cross_circle:1565665644806934639> **Recording Stopped:** ${err.message}` }] };
          await interaction.message.edit({ components: [errContainer] });
        }
        return;
      }

      if (interaction.customId.startsWith('record_status')) {
        const targetGuildId = interaction.customId.split('_')[2] || interaction.guild?.id;
        if (!targetGuildId) return interaction.reply({ content: '<a:04_cross_circle:1565665644806934639> Cannot determine target server.', flags: 64 });
        const { getRecordingStatus } = await import('../utils/audioRecorder.js');
        const isActive = getRecordingStatus(targetGuildId);
        const container = {
          type: 17,
          components: [
            { type: 10, content: `## Voice Recording Status | <a:03_tick_circle:1565665642084827206>\n-# Status: ${isActive ? '<a:uptime:1552608831060844575> **Recording Active**' : '<a:04_cross_circle:1565665644806934639> **Inactive**'}` },
            { type: 14, divider: true },
            { type: 10, content: '-# Athena Bulletproof Security' }
          ]
        };
        try { return await interaction.reply({ components: [container], flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral }); } catch(err) { console.error("INTERACTION ERROR:", err); }
      }

      // EXTRACT MP3 FROM DELIVERED VIDEO BUTTON
      if (interaction.customId.startsWith('extract_mp3_')) {
        const mediaKey = interaction.customId.replace('extract_mp3_', '');
        let url = downloader.mediaUrlCache.get(mediaKey) || downloader.mediaUrlCache.get(interaction.message.id);

        if (!url && interaction.message.content) {
          const match = interaction.message.content.match(/(https?:\/\/[^\s]+)/);
          if (match) url = match[0];
        }

        await interaction.reply({ content: '-# **Extracting MP3 audio track... Please wait.**', flags: MessageFlags.Ephemeral });

        // 1. FAST-PATH: Direct extraction from the delivered message attachment (Instant & 100% reliable)
        const videoAttachment = interaction.message.attachments ? interaction.message.attachments.find(a => 
          (a.name && (a.name.endsWith('.mp4') || a.name.endsWith('.webm') || a.name.endsWith('.mov') || a.name.endsWith('.mkv'))) ||
          (a.contentType && a.contentType.startsWith('video/'))
        ) : null;

        if (videoAttachment && videoAttachment.url) {
          try {
            const mp3Buf = await downloader.extractAudioFromVideoUrl(videoAttachment.url);
            if (mp3Buf) {
              const audioAttachment = new AttachmentBuilder(mp3Buf, { name: 'Athena_Audio.mp3' });
              await interaction.channel.send({
                content: `-# **Audio Extracted | <a:03_tick_circle:1565665642084827206>** Requested by ${interaction.user}`,
                files: [audioAttachment],
                reply: { messageReference: interaction.message.id, failIfNotExists: false }
              });
              await interaction.editReply({ content: '-# **MP3 audio extracted and posted above!**' }).catch(() => {});
              return;
            }
          } catch (errFast) {
            console.warn('[Extract MP3 Fast-Path Failed]:', errFast.message);
          }
        }

        // 2. FALLBACK: Full multi-platform downloader pipeline
        if (!url) {
          return interaction.editReply({ content: '-# **Could not resolve the source media URL for audio extraction.**' });
        }

        const mockMessage = {
          id: interaction.id,
          author: interaction.user,
          channel: interaction.channel,
          content: url,
          delete: async () => {},
          reply: async (data) => {
            const payload = typeof data === 'string' ? { content: data } : { ...data };
            payload.reply = { messageReference: interaction.message.id, failIfNotExists: false };
            return interaction.channel.send(payload);
          }
        };

        try {
          const success = await downloader.processMp3Link(interaction.client, mockMessage, url);
          if (success) {
            await interaction.editReply({ content: '-# **MP3 audio extracted and posted above!**' }).catch(() => {});
          } else {
            await interaction.editReply({ content: '-# **Failed to extract audio track from this media.**' }).catch(() => {});
          }
        } catch (err) {
          console.error('[Extract MP3 Error]:', err);
          await interaction.editReply({ content: '-# **An error occurred while extracting MP3 audio.**' }).catch(() => {});
        }
        return;
      }

      // MEDIA PROMPT BUTTONS
      if (interaction.customId.startsWith('dl_mp4') || interaction.customId.startsWith('dl_mp3')) {
        const isMp4 = interaction.customId.startsWith('dl_mp4');
        const parts = interaction.customId.split('_');
        const customMessageId = parts.length > 2 ? parts[2] : null;
        const originalMessageId = customMessageId || (interaction.message.reference ? interaction.message.reference.messageId : null);

        let url = customMessageId ? downloader.mediaUrlCache.get(customMessageId) : null;
        let originalMessage = null;

        if (originalMessageId) {
          try {
            originalMessage = await interaction.channel.messages.fetch(originalMessageId).catch(() => null);
          } catch (e) {}
        }

        if (!url && originalMessage) {
          const urlMatch = originalMessage.content.match(/(https?:\/\/[^\s]+)/);
          url = urlMatch ? urlMatch[0] : null;
        }

        if (!url) {
          return interaction.reply({ content: '-# **Could not retrieve media URL from that post.**', flags: MessageFlags.Ephemeral });
        }

        if (!originalMessage) {
          originalMessage = {
            id: originalMessageId || interaction.id,
            author: interaction.user,
            channel: interaction.channel,
            content: url,
            delete: async () => {},
            reply: async (data) => interaction.channel.send(data)
          };
        }

        await interaction.update({ content: `-# **Downloading ${isMp4 ? 'MP4' : 'MP3'}...**`, components: [] });

        let success = false;
        try {
          if (isMp4) {
            success = await downloader.processMediaLink(interaction.client, originalMessage, url);
          } else {
            success = await downloader.processMp3Link(interaction.client, originalMessage, url);
          }

          if (!success) {
            await interaction.message.edit({ content: `-# **Failed to download media.** The requested media may be private, age-restricted, or temporarily blocked by the platform.` }).catch(() => null);
          } else {
            await interaction.message.delete().catch(() => null);
          }
        } catch (error) {
          console.error('[Media Prompt Error]:', error);
          await interaction.message.edit({ content: `-# **An error occurred while downloading.**` }).catch(() => null);
        }
        return;
      }

      // GIVEAWAY BUTTONS
      if (interaction.customId.startsWith('gw_join_')) {
        const messageId = interaction.customId.split('_')[2];
        const gwData = db.getGiveaway(interaction.guild.id, messageId);
        
        if (!gwData || !gwData.active) {
          return interaction.reply(cv2.e.danger('Giveaway Ended', 'This giveaway has already ended or does not exist.'));
        }

        if (gwData.participants.includes(interaction.user.id)) {
          // Remove them
          gwData.participants = gwData.participants.filter(id => id !== interaction.user.id);
          db.saveGiveaways();
          await interaction.reply(cv2.e.info('Left Giveaway', 'You have left the giveaway.'));
        } else {
          // Add them
          gwData.participants.push(interaction.user.id);
          db.saveGiveaways();
          await interaction.reply(cv2.e.success('Joined Giveaway', 'You have successfully entered the giveaway! Good luck!'));
        }

        // Update the embed participant count
        const { getActiveGiveawayPanel } = await import('../commands/giveaway.js');
        const panel = getActiveGiveawayPanel(gwData);
        await interaction.message.edit(panel).catch(console.error);
        return;
      }
      
      // VOICE CONTROL BUTTONS
      if (interaction.customId.startsWith('vc_')) {
        const vc = interaction.member.voice.channel;
        if (!vc) {
          return interaction.reply(cv2.e.danger('Not in VC', 'You must be in a Voice Channel to use this control.'));
        }
        
        const j2cConfig = db.getGuildConfig(interaction.guild.id).j2c;
        if (!j2cConfig || vc.parentId !== j2cConfig.categoryId) {
          return interaction.reply(cv2.e.danger('Not a Custom VC', 'You can only control your own Join-to-Create custom channel.'));
        }

        const action = interaction.customId.split('_')[1];

        if (action === 'lock') {
          await vc.permissionOverwrites.edit(interaction.guild.roles.everyone, { Connect: false });
          return interaction.reply({ content: 'Channel Locked.', flags: MessageFlags.Ephemeral });
        }
        if (action === 'unlock') {
          await vc.permissionOverwrites.edit(interaction.guild.roles.everyone, { Connect: null });
          return interaction.reply({ content: 'Channel Unlocked.', flags: MessageFlags.Ephemeral });
        }
        if (action === 'hide') {
          await vc.permissionOverwrites.edit(interaction.guild.roles.everyone, { ViewChannel: false });
          return interaction.reply({ content: 'Channel Hidden.', flags: MessageFlags.Ephemeral });
        }
        if (action === 'unhide') {
          await vc.permissionOverwrites.edit(interaction.guild.roles.everyone, { ViewChannel: null });
          return interaction.reply({ content: 'Channel Visible.', flags: MessageFlags.Ephemeral });
        }
        if (action === 'limit') {
          const modal = new ModalBuilder()
            .setCustomId('vc_limit_modal')
            .setTitle('Set User Limit');
          const input = new TextInputBuilder()
            .setCustomId('limit_input')
            .setLabel('Enter limit (0-99, 0 for unlimited)')
            .setStyle(TextInputStyle.Short)
            .setRequired(true);
          modal.addComponents(new ActionRowBuilder().addComponents(input));
          return interaction.showModal(modal);
        }
        if (action === 'name') {
          const modal = new ModalBuilder()
            .setCustomId('vc_name_modal')
            .setTitle('Change Channel Name');
          const input = new TextInputBuilder()
            .setCustomId('name_input')
            .setLabel('New Channel Name')
            .setStyle(TextInputStyle.Short)
            .setRequired(true);
          modal.addComponents(new ActionRowBuilder().addComponents(input));
          return interaction.showModal(modal);
        }
        if (action === 'info') {
          return interaction.reply({ content: `**Channel Info**\nName: ${vc.name}\nBitrate: ${vc.bitrate / 1000}kbps\nLimit: ${vc.userLimit === 0 ? 'None' : vc.userLimit}\nConnected: ${vc.members.size}`, flags: MessageFlags.Ephemeral });
        }
        if (action === 'claim') {
          const currentOwner = vc.name.split("'s")[0]; 
          // It's a crude check, a real system tracks the owner ID in the DB.
          return interaction.reply({ content: 'Ownership claiming is not yet fully implemented.', flags: MessageFlags.Ephemeral });
        }
      }

      if (interaction.isButton() && interaction.customId.startsWith('gen_invite_')) {
        if (!isBotOwnerSync(interaction.user.id)) {
          return interaction.reply({ content: 'Only authorized Bot Owners can generate remote server invites.', flags: 64 });
        }
        const targetGuildId = interaction.customId.split('_')[2];
        const targetGuild = interaction.client.guilds.cache.get(targetGuildId);
        if (!targetGuild) {
          return interaction.reply({ content: 'I am no longer in that server.', flags: 64 });
        }
        
        // Find a suitable channel to create an invite
        const channel = targetGuild.channels.cache.find(c => c.type === 0 && c.permissionsFor(targetGuild.members.me).has('CreateInstantInvite'));
        if (!channel) {
          return interaction.reply({ content: 'I do not have permission to create invites in that server, or there are no text channels.', flags: 64 });
        }
        
        try {
          const invite = await channel.createInvite({ maxAge: 86400, maxUses: 1 });
          return interaction.reply({ content: `Here is your invite for **${targetGuild.name}**: ${invite.url}`, flags: 64 });
        } catch (err) {
          console.error(err);
          return interaction.reply({ content: 'Failed to create invite.', flags: 64 });
        }
      }

      await handleSecurityInteractions(interaction, guild);
    }

  } catch (error) {
    if (!isStaleInteractionError(error)) console.error('Interaction Error:', error);
  }
  } // close execute
}; // close object

export async function handleSecurityInteractions(interaction, guild) {
  if (!guild) return;
  const customId = interaction.customId;
  const config = db.getGuildConfig(guild.id);

  // Strict Zero-Trust Authorization Gate for all security UI controls
  const isRootOwner = isBotOwnerSync(interaction.user.id) || interaction.user.id === guild.ownerId;
  const isOwnerOnlyControl = customId === 'sec_extra_owner' || customId === 'sec_2fa_gmail';
  if (isOwnerOnlyControl && !isRootOwner) {
    return interaction.reply({
      content: '-# <a:04_cross_circle:1565665644806934639> Only the **Server Owner** or **Bot Owner** can configure Extra Owners or 2FA settings.',
      flags: MessageFlags.Ephemeral
    }).catch(() => null);
  }
  const isSecurityControl = (
    customId.startsWith('sec_') ||
    customId.startsWith('am_') ||
    customId.startsWith('bp_') ||
    customId.startsWith('wlo_') ||
    customId.startsWith('wl_') ||
    ['toggle_antinuke', 'toggle_spam', 'toggle_invite', 'toggle_blacklist_filter', 'cycle_punishment', 'antinuke_config', 'save_panel'].includes(customId)
  );
  if (isSecurityControl && !isExtraOwnerOrHigher(interaction.user.id, guild)) {
    return interaction.reply({
      content: '-# <a:04_cross_circle:1565665644806934639> Access Denied: Only the **Server Owner** or **Extra Owners** can operate Athena security controls.',
      flags: MessageFlags.Ephemeral
    }).catch(() => null);
  }

    if (customId === 'sec_module_manage') {
      try {
        await interaction.deferUpdate().catch(() => null);
        const sec = await import('../commands/security.js');
        const panel = await sec.getAntinukeConfigPanel(guild);
        return cv2.respond(interaction, panel, 7);
      } catch(e) { console.error(e); }
    }

    if (customId === 'sec_open_dashboard') {
      try {
        await interaction.deferUpdate().catch(() => null);
        const sec = await import('../commands/security.js');
        const panel = await sec.getSecureDashboardPanel(guild);
        return cv2.respond(interaction, panel, 7);
      } catch(e) { console.error(e); }
    }

    // ⚡ Real-Time Live Security Records Panel & Pagination
    if (customId === 'sec_live_records' || customId.startsWith('sec_records_refresh') || customId.startsWith('sec_records_page_')) {
      try {
        const sec = await import('../commands/security.js');
        let page = 0;
        if (customId.startsWith('sec_records_page_')) {
          page = parseInt(customId.replace('sec_records_page_', '')) || 0;
        } else if (customId.startsWith('sec_records_refresh_')) {
          page = parseInt(customId.replace('sec_records_refresh_', '')) || 0;
        }
        const panel = await sec.getSecurityLiveRecordsPanel(guild, page);
        return interaction.update(panel);
      } catch (e) { console.error(e); }
    }

    // ⚡ Clear Security Live Records History (Owner only)
    if (customId === 'sec_records_clear') {
      const isAllowed = isBotOwnerSync(interaction.user.id) || interaction.user.id === guild.ownerId || db.isExtraOwner(guild.id, interaction.user.id);
      if (!isAllowed) {
        return interaction.reply({ content: '-# <:cross_red:1533860128015519895> Only the **Server Owner** or **Extra Owners** can clear live audit records.', flags: MessageFlags.Ephemeral });
      }
      db.clearSecurityLiveRecords(guild.id);
      const sec = await import('../commands/security.js');
      const panel = await sec.getSecurityLiveRecordsPanel(guild, 0);
      return interaction.update(panel);
    }

    // ⚡ One-Click Engage All Security Shields
    if (customId === 'sec_enable_all') {
      const isBotOwner = isBotOwnerSync(interaction.user.id);
      const isAllowed = isBotOwner || interaction.user.id === guild.ownerId || db.isExtraOwner(guild.id, interaction.user.id);
      if (!isAllowed) {
        return interaction.reply({ content: '-# Only the **Server Owner**, **Extra Owners**, or **Bot Owner** can engage all security shields.', flags: MessageFlags.Ephemeral });
      }

      const sec = await import('../commands/security.js');
      const config = db.getGuildConfig(guild.id);
      if (config.securityEnabled && config.antiNukeEnabled && !isBotOwner) {
        const me = guild.members.me;
        const fwId = config.firewallRoleId;
        const unbId = config.unbypassableRoleId;
        const hasRoles = fwId && unbId && me?.roles?.cache?.has(fwId) && me?.roles?.cache?.has(unbId);
        if (hasRoles) {
          return interaction.reply({ content: '-# Security shields are already enabled on this server. To re-enable or refresh the system, please use `!security disable all` first, and then run `!security enable all` again.', flags: MessageFlags.Ephemeral });
        }
      }

      const req = sec.checkSecurityRequirements(guild, interaction.user);
      if (!req.canEnable) {
        const warningCard = sec.buildSecurityRequirementsWarning(guild, req);
        return interaction.reply({ ...warningCard, flags: (warningCard.flags || MessageFlags.IsComponentsV2) | MessageFlags.Ephemeral });
      }

      await interaction.deferUpdate().catch(() => null);
      
      // Step 1: Animated Setup Checklist
      const success = await sec.runSecurityEnableSequence(guild, async (payload) => {
        await interaction.editReply(payload).catch(() => null);
      }, interaction.user);

      if (!success) return;

      // Step 2: Terms of Service & Security Configuration Guide
      const tosPanel = await sec.getServerSecurityEnabledPanel();
      if (interaction.channel) await interaction.channel.send(tosPanel).catch(() => null);

      // Step 3: Interactive Security Dashboard with Action Row Buttons
      const panel = await sec.getSecureDashboardPanel(guild);
      if (interaction.channel) await interaction.channel.send(panel).catch(() => null);
      return;
    }

    if (customId === 'sec_disable_all_btn') {
      const isBotOwner = isBotOwnerSync(interaction.user.id);
      const isAllowed = isBotOwner || interaction.user.id === guild.ownerId;
      if (!isAllowed) {
        return interaction.reply({ content: '-# <a:04_cross_circle:1565665644806934639> Only the **Server Owner** or **Bot Owner** can disengage all 34 security shields.', flags: MessageFlags.Ephemeral });
      }
      const cfg = db.getGuildConfig(guild.id);
      if (!cfg.securityEnabled && !cfg.antiNukeEnabled) {
        return interaction.reply({
          ...cv2.warn('Security Inactive', 'Security is already disabled on this server.'),
          flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2
        });
      }
      const sec = await import('../commands/security.js');
      const challenge = await sec.create2FADisableChallenge?.(guild, true);
      if (challenge) {
        return interaction.reply(challenge).catch(() => null);
      }
      await interaction.deferReply().catch(() => null);
      const result = await sec.handleSecurityToggleAll(guild, interaction.member || interaction.user, false);
      return interaction.editReply(result);
    }

    
    if (customId === "sec_close_dash") {
      try {
        return interaction.message.delete();
      } catch(e) {}
    }

    if (customId === "sec_rescan_dash") {
      try {
        await interaction.deferUpdate().catch(() => null);
        const sec = await import("../commands/security.js");
        const panel = await sec.getSecureDashboardPanel(guild);
        return cv2.respond(interaction, panel, 7);
      } catch(e) { console.error(e); }
    }

            if (customId === "sec_extra_owner") {
      const modal = new ModalBuilder().setCustomId("modal_sec_extra_owner").setTitle("Add Extra Owner");
      const input = new TextInputBuilder().setCustomId("target_id").setLabel("User ID to add").setStyle(TextInputStyle.Short).setRequired(true);
      modal.addComponents(new ActionRowBuilder().addComponents(input));
      return interaction.showModal(modal);
    }
    
    if (customId === "sec_wl_user" || customId === "sec_wl_role") {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => null);
      const { getWhitelistSelectPanel } = await import("../commands/security.js");
      const wlType = customId === "sec_wl_user" ? "users" : "roles";
      const panel = await getWhitelistSelectPanel(interaction.guild, wlType, "add");
      return interaction.editReply({ ...panel, flags: (panel.flags || 32768) }).catch(() => null);
    }

    if (customId === "sec_2fa_gmail") {
      const modal = new ModalBuilder().setCustomId("modal_2fa_setup").setTitle("Configure Gmail 2FA");
      const emailInput = new TextInputBuilder()
        .setCustomId("2fa_email")
        .setLabel("Your Email Address (To Receive 2FA)")
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setPlaceholder("yourname@gmail.com");
      modal.addComponents(new ActionRowBuilder().addComponents(emailInput));
      return interaction.showModal(modal);
    }

    if (customId === 'sec_close') {
      try {
        return interaction.message.delete();
      } catch(e) { console.error(e); }
    }

    // 🍯 Honeypot Raider Sentry Controls
    if (customId === 'sec_honeypot_deploy') {
      try {
        await interaction.deferUpdate().catch(() => null);
        const sec = await import('../commands/security.js');
        const panel = await sec.handleHoneypotCommand(guild, interaction.member, 'deploy');
        return cv2.respond(interaction, panel, 7);
      } catch (e) { console.error(e); }
    }

    if (customId === 'sec_honeypot_remove') {
      try {
        await interaction.deferUpdate().catch(() => null);
        const sec = await import('../commands/security.js');
        const panel = await sec.handleHoneypotCommand(guild, interaction.member, 'remove');
        return cv2.respond(interaction, panel, 7);
      } catch (e) { console.error(e); }
    }

    // 👻 Anti-GhostPing Sentry Toggle
    if (customId === 'sec_antighostping_toggle') {
      try {
        await interaction.deferUpdate().catch(() => null);
        const sec = await import('../commands/security.js');
        const panel = await sec.handleAntiGhostPingCommand(guild, interaction.member, 'toggle');
        return cv2.respond(interaction, panel, 7);
      } catch (e) { console.error(e); }
    }

    // 🔒 Quarantine Vault Roster Actions
    if (customId === 'sec_mass_unquarantine') {
      try {
        await interaction.deferUpdate().catch(() => null);
        const sec = await import('../commands/security.js');
        const panel = await sec.handleMassUnquarantineAction(guild, interaction.member);
        return cv2.respond(interaction, panel, 7);
      } catch (e) { console.error(e); }
    }

    if (customId === 'sec_mass_ban_quarantine') {
      try {
        await interaction.deferUpdate().catch(() => null);
        const sec = await import('../commands/security.js');
        const panel = await sec.handleMassBanQuarantineAction(guild, interaction.member);
        return cv2.respond(interaction, panel, 7);
      } catch (e) { console.error(e); }
    }

    if (customId === 'sec_quarantine_extend') {
      try {
        await interaction.deferUpdate().catch(() => null);
        const sec = await import('../commands/security.js');
        const panel = await sec.handleExtendQuarantineAction(guild, interaction.member, 15);
        return cv2.respond(interaction, panel, 7);
      } catch (e) { console.error(e); }
    }

    if (customId === 'sec_quarantine_refresh') {
      try {
        await interaction.deferUpdate().catch(() => null);
        const sec = await import('../commands/security.js');
        const panel = await sec.getQuarantineListPanel(guild, interaction.member);
        return cv2.respond(interaction, panel, 7);
      } catch (e) { console.error(e); }
    }

    // 🏥 Server Health Scorecard & Auto-Fix
    if (customId === 'sec_health_rescan' || customId === 'sec_health_btn') {
      try {
        await interaction.deferUpdate().catch(() => null);
        const sec = await import('../commands/security.js');
        const panel = await sec.getSecurityHealthPanel(guild);
        return cv2.respond(interaction, panel, 7);
      } catch (e) { console.error(e); }
    }

    if (customId === 'sec_fix_vectors') {
      try {
        await interaction.deferUpdate().catch(() => null);
        const sec = await import('../commands/security.js');
        const panel = await sec.handleAutoFixHealthVectors(guild, interaction.member);
        return cv2.respond(interaction, panel, 7);
      } catch (e) { console.error(e); }
    }

    // ⚡ Zero-Risk Nuke Attack Simulator
    if (customId === 'sec_simnuke_rerun' || customId === 'sec_simnuke_btn') {
      await interaction.deferUpdate().catch(() => null);
      try {
        const sec = await import('../commands/security.js');
        const panel = await sec.handleSimNukeCommand(guild, interaction.member);
        return cv2.respond(interaction, panel, 7);
      } catch (e) { console.error(e); }
    }

    // 🎙️ Tactical Voice Briefing Quick Button
    if (customId === 'sec_briefing_btn') {
      try {
        const sec = await import('../commands/security.js');
        const panel = await sec.handleTacticalBriefing(guild, interaction.member, interaction.channel, interaction.member.voice?.channel);
        return interaction.reply({ ...panel, flags: (panel.flags || 32768) | MessageFlags.Ephemeral });
      } catch (e) { console.error(e); }
    }

    // 📜 Defense Matrix Black Box
    if (customId === 'sec_panichistory_btn') {
      await interaction.deferUpdate().catch(() => null);
      try {
        const sec = await import('../commands/security.js');
        const panel = await sec.getPanicHistoryPanel(guild, interaction.member);
        return cv2.respond(interaction, panel, 7);
      } catch (e) { console.error(e); }
    }

    if (customId === 'sec_clear_panic_history') {
      const isOwnerOrExtra = isBotOwnerSync(interaction.user.id) || interaction.user.id === guild.ownerId || db.isExtraOwner(guild.id, interaction.user.id);
      if (!isOwnerOrExtra) {
        return interaction.reply({ content: '-# Only the **Server Owner** or **Extra Owners** can purge the Black Box telemetry log.', flags: MessageFlags.Ephemeral });
      }
      db.clearPanicHistory(guild.id);
      const sec = await import('../commands/security.js');
      const panel = await sec.getPanicHistoryPanel(guild, interaction.member);
      return cv2.respond(interaction, panel, 7);
    }

    // 🎛️ Unified Security Matrix Control Room Jump & Module Selector
    if (customId === 'sec_matrix_jump') {
      await interaction.deferUpdate().catch(() => null);
      try {
        const sec = await import('../commands/security.js');
        const panel = await sec.getSecurityMatrixHub(guild, interaction.member);
        return cv2.respond(interaction, panel, 7);
      } catch (e) { console.error(e); }
    }

    if (interaction.isStringSelectMenu() && customId === 'sec_matrix_module_select') {
      await interaction.deferUpdate().catch(() => null);
      const sec = await import('../commands/security.js');
      const val = interaction.values[0];
      let panel;
      if (val === 'mod_antinuke') {
        panel = await sec.getAntinukeConfigPanel(guild);
      } else if (val === 'mod_honeypot') {
        panel = await sec.getHoneypotStatusPanel(guild);
      } else if (val === 'mod_ghostping') {
        panel = await sec.getAntiGhostPingPanel(guild);
      } else if (val === 'mod_quarantine') {
        panel = await sec.getQuarantineListPanel(guild, interaction.member);
      } else if (val === 'mod_defcon') {
        panel = await sec.getSecurityStatusPanel(guild);
      } else if (val === 'mod_health') {
        panel = await sec.getSecurityHealthPanel(guild);
      } else if (val === 'mod_simnuke') {
        panel = await sec.handleSimNukeCommand(guild, interaction.member);
      } else if (val === 'mod_blackbox') {
        panel = await sec.getPanicHistoryPanel(guild, interaction.member);
      }
      if (panel) return cv2.respond(interaction, panel, 7);
    }

    // 🌦️ Weather Telemetry Refresh Button
    if (customId && customId.startsWith('wtr_refresh_')) {
      try {
        const rawLoc = decodeURIComponent(customId.replace('wtr_refresh_', ''));
        const { resolveLocationInput, fetchWeatherData, buildWeatherReportPayload } = await import('../utils/weatherMap.js');
        const resolved = await resolveLocationInput(rawLoc);
        if (resolved && resolved.query) {
          const data = await fetchWeatherData(resolved.query);
          if (data && data.current_condition) {
            const payload = await buildWeatherReportPayload(data, resolved.query, resolved.sourceUrl);
            return interaction.update(payload);
          }
        }
        return interaction.reply({ content: '-# Meteorological telemetry could not be refreshed.', flags: MessageFlags.Ephemeral });
      } catch (err) {
        console.error('[WeatherInteraction Error]', err);
      }
    }

    // Stock Market & Indian Benchmark Interactive Buttons
    if (customId && (customId.startsWith('stk_') || customId.startsWith('nifty_'))) {
      try {
        const { handleStockButton } = await import('../commands/stock.js');
        return await handleStockButton(interaction);
      } catch (err) {
        console.error('[StockInteraction Error]', err);
      }
    }

    // Image, GIF & Casino interactions (`img:*` and `gif:*` also handled early for DM compatibility)

    // Casino, Minesweeper & OwO Interactive Buttons (`cas:*`)
    if (customId && customId.startsWith('cas:')) {
      try {
        const { handleCasinoInteraction } = await import('../utils/casinoGamesEngine.js');
        const handled = await handleCasinoInteraction(interaction);
        if (handled !== false) return;
      } catch (err) {
        console.error('[CasinoInteraction Error]', err);
        if (!interaction.replied && !interaction.deferred) {
          return interaction.reply({ content: '-# <a:exclamation_outline1:1565666739356827759> An error occurred in that casino action.', flags: MessageFlags.Ephemeral }).catch(() => null);
        }
      }
    }

    // Arcade & Casino Games Interactive Buttons
    if (customId && customId.startsWith('arc:')) {
      try {
        const { 
          activeGames, 
          buildTicTacToePayload, 
          buildBlackjackPayload, 
          calculateHandValue, 
          buildTriviaPayload 
        } = await import('../utils/arcadeEngine.js');

        const parts = customId.split(':');
        const subGame = parts[1]; // 'ttt', 'bj', 'trv'
        const gameId = parts[2];

        const game = activeGames.get(gameId);
        if (!game) {
          return interaction.reply({
            content: `-# <a:exclamation_outline1:1565666739356827759> This arcade game session has expired.`,
            flags: MessageFlags.Ephemeral
          });
        }

        // --- TIC TAC TOE ---
        if (subGame === 'ttt') {
          const row = parseInt(parts[3], 10);
          const col = parseInt(parts[4], 10);

          if (interaction.user.id !== game.currentTurn) {
            return interaction.reply({
              content: `-# <a:exclamation_outline1:1565666739356827759> It is not your turn! Waiting for <@${game.currentTurn}>.`,
              flags: MessageFlags.Ephemeral
            });
          }

          if (game.board[row][col] !== ' ') {
            return interaction.reply({
              content: `-# <a:exclamation_outline1:1565666739356827759> That tile is already taken!`,
              flags: MessageFlags.Ephemeral
            });
          }

          const mark = game.currentTurn === game.playerX.id ? 'X' : 'O';
          game.board[row][col] = mark;
          game.updatedAt = Date.now();

          // Check win
          let winMark = null;
          for (let i = 0; i < 3; i++) {
            if (game.board[i][0] !== ' ' && game.board[i][0] === game.board[i][1] && game.board[i][1] === game.board[i][2]) winMark = game.board[i][0];
            if (game.board[0][i] !== ' ' && game.board[0][i] === game.board[1][i] && game.board[1][i] === game.board[2][i]) winMark = game.board[0][i];
          }
          if (game.board[0][0] !== ' ' && game.board[0][0] === game.board[1][1] && game.board[1][1] === game.board[2][2]) winMark = game.board[0][0];
          if (game.board[0][2] !== ' ' && game.board[0][2] === game.board[1][1] && game.board[1][1] === game.board[2][0]) winMark = game.board[0][2];

          if (winMark) {
            game.status = 'win';
            game.winner = winMark;
            const winnerId = winMark === 'X' ? game.playerX.id : game.playerO.id;
            const loserId = winMark === 'X' ? game.playerO.id : game.playerX.id;
            db.recordArcadeGame(game.guildId, winnerId, 'tictactoe', 'win');
            db.recordArcadeGame(game.guildId, loserId, 'tictactoe', 'loss');
          } else if (game.board.every(r => r.every(c => c !== ' '))) {
            game.status = 'tie';
            db.recordArcadeGame(game.guildId, game.playerX.id, 'tictactoe', 'tie');
            db.recordArcadeGame(game.guildId, game.playerO.id, 'tictactoe', 'tie');
          } else {
            // Check if playing against Athena AI and it's AI's turn
            if (game.isAi && game.currentTurn === game.playerX.id) {
              const { getBestTicTacToeMove } = await import('../utils/arcadeEngine.js');
              const aiMove = getBestTicTacToeMove(game.board);
              if (aiMove) {
                game.board[aiMove.r][aiMove.c] = 'O';
                let aiWin = null;
                for (let i = 0; i < 3; i++) {
                  if (game.board[i][0] !== ' ' && game.board[i][0] === game.board[i][1] && game.board[i][1] === game.board[i][2]) aiWin = game.board[i][0];
                  if (game.board[0][i] !== ' ' && game.board[0][i] === game.board[1][i] && game.board[1][i] === game.board[2][i]) aiWin = game.board[0][i];
                }
                if (game.board[0][0] !== ' ' && game.board[0][0] === game.board[1][1] && game.board[1][1] === game.board[2][2]) aiWin = game.board[0][0];
                if (game.board[0][2] !== ' ' && game.board[0][2] === game.board[1][1] && game.board[1][1] === game.board[2][0]) aiWin = game.board[0][2];

                if (aiWin) {
                  game.status = 'win';
                  game.winner = 'O';
                  db.recordArcadeGame(game.guildId, game.playerX.id, 'tictactoe', 'loss');
                } else if (game.board.every(r => r.every(c => c !== ' '))) {
                  game.status = 'tie';
                  db.recordArcadeGame(game.guildId, game.playerX.id, 'tictactoe', 'tie');
                } else {
                  game.currentTurn = game.playerX.id;
                }
              }
            } else {
              game.currentTurn = game.currentTurn === game.playerX.id ? game.playerO.id : game.playerX.id;
            }
          }

          return interaction.update(buildTicTacToePayload(gameId));
        }

        // --- BLACKJACK ---
        if (subGame === 'bj') {
          const action = parts[3]; // 'hit', 'stand', 'double'
          if (interaction.user.id !== game.userId) {
            return interaction.reply({
              content: `-# <a:exclamation_outline1:1565666739356827759> You are not the player of this hand!`,
              flags: MessageFlags.Ephemeral
            });
          }

          if (game.status !== 'player_turn') {
            return interaction.reply({
              content: `-# <a:exclamation_outline1:1565666739356827759> This hand has already concluded.`,
              flags: MessageFlags.Ephemeral
            });
          }

          if (action === 'hit') {
            game.playerHand.push(game.deck.pop());
            const score = calculateHandValue(game.playerHand);
            if (score > 21) {
              game.status = 'ended';
              game.result = 'loss';
              db.recordArcadeGame(game.guildId, game.userId, 'blackjack', 'loss', -game.bet);
            }
          } else if (action === 'stand' || action === 'double') {
            if (action === 'double') {
              game.bet *= 2;
              game.playerHand.push(game.deck.pop());
            }

            const pScore = calculateHandValue(game.playerHand);
            if (pScore > 21) {
              game.status = 'ended';
              game.result = 'loss';
              db.recordArcadeGame(game.guildId, game.userId, 'blackjack', 'loss', -game.bet);
            } else {
              game.status = 'dealer_turn';
              while (calculateHandValue(game.dealerHand) < 17) {
                game.dealerHand.push(game.deck.pop());
              }
              const dScore = calculateHandValue(game.dealerHand);
              game.status = 'ended';

              if (dScore > 21 || pScore > dScore) {
                game.result = 'win';
                db.recordArcadeGame(game.guildId, game.userId, 'blackjack', 'win', game.bet);
              } else if (dScore > pScore) {
                game.result = 'loss';
                db.recordArcadeGame(game.guildId, game.userId, 'blackjack', 'loss', -game.bet);
              } else {
                game.result = 'push';
                db.recordArcadeGame(game.guildId, game.userId, 'blackjack', 'tie', 0);
              }
            }
          }

          return interaction.update(buildBlackjackPayload(gameId));
        }

        // --- TRIVIA ARENA ---
        if (subGame === 'trv') {
          const selectedIdx = parseInt(parts[3], 10);
          if (game.status === 'answered') {
            return interaction.reply({
              content: `-# <a:exclamation_outline1:1565666739356827759> This question has already been answered!`,
              flags: MessageFlags.Ephemeral
            });
          }

          game.status = 'answered';
          game.answeredBy = interaction.user.id;
          game.selectedIndex = selectedIdx;
          game.isCorrect = selectedIdx === game.correctIndex;

          db.recordArcadeGame(game.guildId, interaction.user.id, 'trivia', game.isCorrect ? 'win' : 'loss');

          return interaction.update(buildTriviaPayload(gameId));
        }
      } catch (err) {
        console.error('[ArcadeInteraction Error]:', err);
      }
    }

    // Family & Marriage Interactive Buttons
    if (customId && customId.startsWith('fam:')) {
      try {
        const { pendingProposals, pendingAdoptions } = await import('../utils/familyEngine.js');
        const parts = customId.split(':');
        const actionType = parts[1]; // 'prop', 'adopt'
        const decision = parts[2]; // 'accept', 'decline'
        const itemId = parts[3];

        if (actionType === 'prop') {
          const prop = pendingProposals.get(itemId);
          if (!prop) {
            return interaction.reply({
              content: `-# <a:exclamation_outline1:1565666739356827759> This marriage proposal has expired.`,
              flags: MessageFlags.Ephemeral
            });
          }

          if (interaction.user.id !== prop.targetId) {
            return interaction.reply({
              content: `-# <a:exclamation_outline1:1565666739356827759> Only ${formatUserLink(prop.targetId, guild)} can respond to this proposal!`,
              flags: MessageFlags.Ephemeral
            });
          }

          pendingProposals.delete(itemId);

          if (decision === 'accept') {
            db.setMarriage(guild.id, prop.proposerId, prop.targetId, prop.ring);
            const container = {
              type: 17,
              components: [
                {
                  type: 10,
                  content: `# ${getRandomHeadingGlyph()} Holy Matrimony Finalized | <a:03_tick_circle:1565665642084827206>\n` +
                           `> -# <a:uptime:1552608831060844575> **The crowd cheers!** ${formatUserLink(prop.targetId, guild)} has said **YES**!\n\n` +
                           `<a:target_blink:1565667466984554588> ${formatUserLink(prop.proposerId, guild)} and ${formatUserLink(prop.targetId, guild)} are now officially married.\n` +
                           `<a:target_blink:1565667466984554588> **Engagement Ring:** \`${prop.ring}\`\n` +
                           `<a:target_blink:1565667466984554588> View your lineage anytime using \`!family\`!`
                },
                { type: 14, divider: true },
                { type: 10, content: `-# **Athena Prime Social Matrix \u00b7 Wedding Registry**` }
              ]
            };
            return interaction.update({
              components: [container],
              flags: MessageFlags.IsComponentsV2
            });
          } else {
            const container = {
              type: 17,
              components: [
                {
                  type: 10,
                  content: `# ${getRandomHeadingGlyph()} Proposal Declined | <a:04_cross_circle:1565665644806934639>\n` +
                           `> -# <a:uptime:1552608831060844575> ${formatUserLink(prop.targetId, guild)} declined the proposal from ${formatUserLink(prop.proposerId, guild)}.`
                }
              ]
            };
            return interaction.update({
              components: [container],
              flags: MessageFlags.IsComponentsV2
            });
          }
        }

        if (actionType === 'adopt') {
          const adopt = pendingAdoptions.get(itemId);
          if (!adopt) {
            return interaction.reply({
              content: `-# <a:exclamation_outline1:1565666739356827759> This adoption request has expired.`,
              flags: MessageFlags.Ephemeral
            });
          }

          if (interaction.user.id !== adopt.childId) {
            return interaction.reply({
              content: `-# <a:exclamation_outline1:1565666739356827759> Only <@${adopt.childId}> can respond to this adoption request!`,
              flags: MessageFlags.Ephemeral
            });
          }

          pendingAdoptions.delete(itemId);

          if (decision === 'accept') {
            db.adoptChild(guild.id, adopt.parentId, adopt.childId);
            const container = {
              type: 17,
              components: [
                {
                  type: 10,
                  content: `# ${getRandomHeadingGlyph()} Family Adoption Finalized | <a:03_tick_circle:1565665642084827206>\n` +
                           `> -# <a:uptime:1552608831060844575> ${formatUserLink(adopt.childId, guild)} has officially accepted ${formatUserLink(adopt.parentId, guild)} as their parent!\n\n` +
                           `<a:target_blink:1565667466984554588> Check out the updated family tree with \`!family\`!`
                },
                { type: 14, divider: true },
                { type: 10, content: `-# **Athena Prime Social Matrix \u00b7 Family Registry**` }
              ]
            };
            return interaction.update({
              components: [container],
              flags: MessageFlags.IsComponentsV2
            });
          } else {
            const container = {
              type: 17,
              components: [
                {
                  type: 10,
                  content: `# ${getRandomHeadingGlyph()} Adoption Declined | <a:04_cross_circle:1565665644806934639>\n` +
                           `> -# <a:uptime:1552608831060844575> ${formatUserLink(adopt.childId, guild)} declined the adoption request from ${formatUserLink(adopt.parentId, guild)}.`
                }
              ]
            };
            return interaction.update({
              components: [container],
              flags: MessageFlags.IsComponentsV2
            });
          }
        }
      } catch (err) {
        console.error('[FamilyInteraction Error]:', err);
      }
    }

    // Voice Soundboard Interactive Buttons
    if (customId && customId.startsWith('sfx:')) {
      try {
        const { playSoundEffect, startRadioStream, stopVoicePlayback } = await import('../utils/soundboardEngine.js');
        const parts = customId.split(':');
        const action = parts[1]; // 'play', 'radio', 'stop'
        const soundKey = parts[2];

        const member = interaction.member;
        const voiceChannel = member?.voice?.channel;
        if (!voiceChannel && action !== 'stop') {
          return interaction.reply({
            content: `-# <a:exclamation_outline1:1565666739356827759> You must be in a voice channel to trigger soundboard effects!`,
            flags: MessageFlags.Ephemeral
          });
        }

        if (action === 'play') {
          await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => {});
          const res = await playSoundEffect(voiceChannel, soundKey);
          if (res.success) {
            return interaction.editReply({
              content: `-# <a:03_tick_circle:1565665642084827206> Triggered **${res.sound.name}** in ${formatChannelLink(voiceChannel, interaction.guild)}!`
            });
          } else {
            return interaction.editReply({
              content: `-# <a:04_cross_circle:1565665644806934639> Failed to play sound: \`${res.reason}\``
            });
          }
        }

        if (action === 'radio') {
          await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => {});
          const res = await startRadioStream(voiceChannel, soundKey);
          return interaction.editReply({
            content: `-# <a:03_tick_circle:1565665642084827206> Now streaming **${res.station.name}** in ${formatChannelLink(voiceChannel, interaction.guild)}!`
          });
        }

        if (action === 'stop') {
          const guildId = interaction.guildId || guild?.id;
          stopVoicePlayback(guildId);
          return interaction.reply({
            content: `-# <a:03_tick_circle:1565665642084827206> Soundboard & radio playback stopped. Disconnected from voice.`,
            flags: MessageFlags.Ephemeral
          });
        }
      } catch (err) {
        console.error('[SoundboardInteraction Error]:', err);
      }
    }

    // Live Real-Time Operational Monitor Interactive Buttons
    if (customId && customId.startsWith('livemon:')) {
      try {
        const { handleLiveOpsInteraction } = await import('../utils/liveOpsMonitor.js');
        return await handleLiveOpsInteraction(interaction);
      } catch (err) {
        console.error('[LiveOpsMonitor Interaction Error]:', err);
      }
    }

    // Security Telemetry & Tracking Interactive Buttons (!sectrack)
    if (customId && customId.startsWith('sectrack:')) {
      try {
        const { handleSectrackInteraction } = await import('../commands/sectrack.js');
        return await handleSectrackInteraction(interaction);
      } catch (err) {
        console.error('[Sectrack Interaction Error]:', err);
      }
    }

    // About & Botstats Interactive Quick Action Buttons
    if (customId && customId.startsWith('about:')) {
      try {
        if (customId === 'about:close') {
          return await interaction.message.delete().catch(() => null);
        }
        if (customId === 'about:help') {
          await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => null);
          const { buildHelpPayload } = await import('../commands/utility.js');
          const helpPayload = await buildHelpPayload(interaction.client, interaction.guild?.id, 'home');
          return interaction.editReply(helpPayload).catch(() => null);
        }
        if (customId === 'about:athena') {
          const prefix = interaction.guild?.id ? (db.getGuildConfig(interaction.guild.id)?.prefix || '!') : '!';
          const { buildGuideHubContainer } = await import('../utils/botGuideKnowledge.js');
          const hub = buildGuideHubContainer(interaction.guild, interaction.user, prefix);
          return interaction.reply({
            components: [hub],
            flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
          }).catch(() => null);
        }
        if (customId === 'about:changelog') {
          const { WRONG_EMOJI } = await import('../utils/emojis.js');
          if (!isExtraOwnerOrHigher(interaction.user.id, interaction.guild)) {
            return interaction.reply({
              ...cv2.danger(
                `Access Denied | ${WRONG_EMOJI}`,
                'Viewing the detailed Changelog is restricted to **Extra Owners** (or the Server Owner).'
              ),
              flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
            }).catch(() => null);
          }
          const { buildChangelogPayload } = await import('../utils/changelogData.js');
          const clPayload = buildChangelogPayload(1);
          return interaction.reply({
            ...clPayload,
            flags: (clPayload.flags || MessageFlags.IsComponentsV2) | MessageFlags.Ephemeral
          }).catch(() => null);
        }
        if (customId === 'about:combat' || customId === 'about:liveops') {
          const { WRONG_EMOJI } = await import('../utils/emojis.js');
          if (!isExtraOwnerOrHigher(interaction.user.id, interaction.guild)) {
            return interaction.reply({
              ...cv2.danger(
                `Access Denied | ${WRONG_EMOJI}`,
                'Only the **Server Owner** and authorized **Extra Owners** can view the LiveOps and Combat Operations dashboard.'
              ),
              flags: 64
            }).catch(() => null);
          }
          await interaction.deferUpdate().catch(() => null);
          const { buildLiveOpsPanel } = await import('../utils/liveOpsMonitor.js');
          const view = customId === 'about:combat' ? 'combat' : 'overview';
          const payload = await buildLiveOpsPanel(interaction.guild, interaction.client, view);
          return interaction.editReply(payload).catch(() => null);
        }
      } catch (err) {
        console.error('[About Interaction Error]:', err);
      }
    }

    // Changelog Interactive Pagination Buttons
    if (customId && customId.startsWith('changelog_')) {
      try {
        const { handleChangelogInteraction } = await import('../utils/changelogData.js');
        return await handleChangelogInteraction(interaction);
      } catch (err) {
        console.error('[Changelog Interaction Error]:', err);
      }
    }

    if (['toggle_antinuke', 'toggle_spam', 'toggle_invite', 'cycle_punishment', 'sec_status_back', 'sec_status_view', 'sec_architecture_guide', 'antinuke_config', 'save_panel'].includes(customId)) {
      try {
        let updated = false;
        const updateData = {};
        
        if (customId === 'toggle_antinuke') {
          const isBotOwner = isBotOwnerSync(interaction.user.id);
          const isAllowed = isBotOwner || interaction.user.id === guild.ownerId || db.isExtraOwner(guild.id, interaction.user.id);
          if (!isAllowed) {
            return interaction.reply({ content: '-# Only the **Server Owner**, **Extra Owners**, or **Bot Owner** can configure the Anti-Nuke Firewall.', flags: MessageFlags.Ephemeral });
          }

          const sec = await import('../commands/security.js');
          const isCurrentlyActive = Boolean(config.securityEnabled && config.antiNukeEnabled);
          const isEnabling = !isCurrentlyActive;
          if (!isEnabling && !isBotOwner && interaction.user.id !== guild.ownerId) {
            return interaction.reply({ content: '-# <a:04_cross_circle:1565665644806934639> Only the **Server Owner** or **Bot Owner** can disarm all 34 Anti-Nuke shields.', flags: MessageFlags.Ephemeral });
          }

          if (isEnabling) {
            const req = sec.checkSecurityRequirements(guild, interaction.user);
            if (!req.canEnable) {
              const warningCard = sec.buildSecurityRequirementsWarning(guild, req);
              return interaction.reply({ ...warningCard, flags: (warningCard.flags || MessageFlags.IsComponentsV2) | MessageFlags.Ephemeral });
            }

            const botMember = guild.members.me || await guild.members.fetch(interaction.client.user.id).catch(() => null);
            const hasManageRoles = botMember?.permissions?.has(PermissionFlagsBits.ManageRoles) || botMember?.permissions?.has(PermissionFlagsBits.Administrator);
            if (!hasManageRoles) {
              return interaction.reply({
                content: `-# <a:04_cross_circle:1565665644806934639> **Permission Denied:** Athena Prime lacks the **Manage Roles** permission required to create and bind defense sentinels.\n-# Please grant **Administrator** or **Manage Roles** to Athena Prime in Server Settings > Roles.`,
                flags: MessageFlags.Ephemeral
              });
            }

            // Acknowledge interaction immediately so Discord API's 3-second token limit does not expire during role creation
            await interaction.deferUpdate().catch(() => null);

            const { ensureUnbypassableRole } = await import('../utils/antiStrip.js');
            const roleRes = await ensureUnbypassableRole(guild, { force: true }).catch(err => {
              console.error('[toggle_antinuke] ensureUnbypassableRole error:', err);
              return null;
            });

            if (!roleRes || (!roleRes.unbypassableRole && !roleRes.firewallRole)) {
              return interaction.followUp({
                content: `-# <a:04_cross_circle:1565665644806934639> **Sentinel Generation Failed:** Could not create or bind the Anti-Nuke sentinel roles. Please ensure Athena Prime has **Manage Roles** permission and is positioned properly in Server Settings > Roles.`,
                flags: MessageFlags.Ephemeral
              }).catch(() => null);
            }

            updateData.securityEnabled = true;
            updateData.antiNukeEnabled = true;
            updateData.antiNukePunishment = config.antiNukePunishment || 'ban';
            updateData.antiNukeThreshold = 1;
            updateData.antiSpamEnabled = true;
            updateData.antiInviteEnabled = true;
            updateData.antiLinkEnabled = true;
            updateData.allowAllLinks = false;
            updateData.allowInvitesGlobally = false;
            updateData.botOwnerBypass = isBotOwner ? true : Boolean(config.botOwnerBypass);
            updateData.antinukeModules = Object.fromEntries(sec.ANTINUKE_ALL_KEYS.map(k => [k, true]));
            updateData.firewallRoleId = roleRes.firewallRole?.id || null;
            updateData.unbypassableRoleId = roleRes.unbypassableRole?.id || null;
            updateData.athenFirewallRoleId = roleRes.firewallRole?.id || null;
            updateData.athenaUnbypassableRoleId = roleRes.unbypassableRole?.id || null;
            updateData.pendingTwoFactorCode = null;
            updateData.pendingTwoFactorExpiresAt = null;
            updateData.pendingTwoFactorAttempts = 0;
            updateData.pendingAction = null;

            db.updateGuildConfig(guild.id, updateData);

            const { snapshotGuildInfrastructure } = await import('../utils/antinuke.js');
            snapshotGuildInfrastructure(guild);
            updated = true;
          } else {
            const challenge = await sec.create2FADisableChallenge?.(guild, true);
            if (challenge) {
              return interaction.reply(challenge).catch(() => null);
            }
            await interaction.deferUpdate().catch(() => null);
            await sec.handleSecurityToggleAll(guild, interaction.member || interaction.user, false);
            const panel = await sec.getAntinukeConfigPanel(guild);
            return await interaction.editReply(panel).catch(() => null);
          }
        }
        if (customId === 'toggle_spam') {
          if (!config.securityEnabled) {
            return interaction.reply({ content: '-# <a:04_cross_circle:1565665644806934639> Security is currently disabled on this server. Please execute `!security enable all` or click `⚡ Engage All Shields` in `!ss` first.', flags: MessageFlags.Ephemeral });
          }
          const nextSpam = !config.antiSpamEnabled;
          updateData.antiSpamEnabled = nextSpam;
          updateData.antiFloodEnabled = nextSpam;
          updated = true;
        }
        if (customId === 'toggle_invite') {
          if (!config.securityEnabled) {
            return interaction.reply({ content: '-# <a:04_cross_circle:1565665644806934639> Security is currently disabled on this server. Please execute `!security enable all` or click `⚡ Engage All Shields` in `!ss` first.', flags: MessageFlags.Ephemeral });
          }
          const nextInvite = config.antiInviteEnabled !== true;
          updateData.antiInviteEnabled = nextInvite;
          updateData.allowInvitesGlobally = !nextInvite;
          updated = true;
        }
        if (customId === 'cycle_punishment') {
          const current = config.antiNukePunishment || 'ban';
          updateData.antiNukePunishment = current === 'ban' ? 'kick' : current === 'kick' ? 'quarantine' : 'ban';
          updated = true;
        }
        if (customId === 'sec_architecture_guide') {
           const sec = await import('../commands/security.js');
           return interaction.update(await sec.getAntinukeArchitecturePanel(guild));
        }
        if (customId === 'sec_status_back' || customId === 'sec_status_view') {
           await interaction.deferUpdate().catch(() => null);
           const sec = await import('../commands/security.js');
           const panel = await sec.getSecurityStatusPanel(guild);
           if (interaction.deferred || interaction.replied) {
             return interaction.editReply(panel);
           }
           return interaction.update(panel);
        }
        if (customId === 'antinuke_config') {
           const sec = await import('../commands/security.js');
           return interaction.update(await sec.getAntinukeConfigPanel(guild));
        }
        if (customId === 'save_panel') {
           return interaction.message.delete();
        }

        if (updated) {
          const db = (await import('../database.js')).default;
          db.updateGuildConfig(guild.id, updateData);
          const sec = await import('../commands/security.js');
          const panel = await sec.getAntinukeConfigPanel(guild);
          if (interaction.deferred || interaction.replied) {
            return await interaction.editReply(panel).catch(() => null);
          }
          return await interaction.update(panel).catch(() => null);
        }
      } catch (e) { console.error(e); }
    }
    
    if (customId === 'toggle_blacklist_filter') {
        return interaction.reply({ content: 'Use `!wordfilter add <word>` (or `!wf`) to enable the word filter, or `!wordfilter remove <word>` to disable it.', flags: MessageFlags.Ephemeral });
    }

  // Security Overview Navigation
  if (customId === 'sec_back') {
    await interaction.deferUpdate().catch(() => null);
    try {
      const sec = await import('../commands/security.js');
      const panel = await sec.getSecurityStatusPanel(guild);
      return cv2.respond(interaction, panel, 7);
    } catch(e) { console.error(e); }
  }

  // Antilink / Anti-Spam Menu
  if (customId === 'sec_antilink') {
    try {
      const sec = await import('../commands/security.js');
      await interaction.deferUpdate().catch(() => null);
      const panel = await (sec.getAntilinkModulePanel || sec.getAutoModPanel)(guild);
      return cv2.respond(interaction, panel, 7);
    } catch(e) { console.error(e); }
  }

  
// ann_ handled at top-level

    if (customId.startsWith('am_') || customId.startsWith('bp_')) {
      if (!isExtraOwnerOrHigher(interaction.user.id, guild)) {
        return interaction.reply(cv2.asEphemeral(cv2.danger(
          `Access Denied | ${cv2.WRONG_EMOJI}`,
          'Only the **Bot Owner**, **Server Owner**, or designated **Extra Owners** can modify AutoMod settings.'
        ))).catch(() => null);
      }
      if (customId !== 'am_select_honeypot_channel') {
        await interaction.deferUpdate().catch(() => null);
      }
      const liveCfg = db.getGuildConfig(guild.id) || {};
      let updated = false;
      let targetRoleForBypass = null;

      if (customId === 'am_tgl_massmention') {
        db.updateGuildConfig(guild.id, { antiSpamMentionEnabled: !liveCfg.antiSpamMentionEnabled });
        updated = true;
      }
      else if (customId === 'am_tgl_flood') {
        const nextFlood = !(liveCfg.antiFloodEnabled !== false && liveCfg.antiSpamEnabled !== false);
        db.updateGuildConfig(guild.id, { antiFloodEnabled: nextFlood, antiSpamEnabled: nextFlood });
        updated = true;
      }
      else if (customId === 'am_tgl_link') {
        const allowAll = liveCfg.allowAllLinks === true;
        const currentAntiLink = !allowAll && liveCfg.antiLinkEnabled !== false;
        const newAntiLink = !currentAntiLink;
        db.updateGuildConfig(guild.id, {
          antiLinkEnabled: newAntiLink,
          allowAllLinks: !newAntiLink
        });
        updated = true;
      }
      else if (customId === 'am_tgl_invite') {
        const allowInvites = liveCfg.allowInvitesGlobally === true;
        const currentAntiInvite = !allowInvites && liveCfg.antiInviteEnabled !== false;
        const newAntiInvite = !currentAntiInvite;
        db.updateGuildConfig(guild.id, {
          antiInviteEnabled: newAntiInvite,
          allowInvitesGlobally: !newAntiInvite
        });
        updated = true;
      }
      else if (customId === 'am_tgl_word') {
        db.updateGuildConfig(guild.id, { wordFilterEnabled: !(liveCfg.wordFilterEnabled !== false) });
        updated = true;
      }
      else if (customId === 'am_tgl_fonts') {
        db.updateGuildConfig(guild.id, { bigFontsEnabled: !(liveCfg.bigFontsEnabled !== false) });
        updated = true;
      }
      else if (customId === 'am_tgl_hiddenurl') {
        db.updateGuildConfig(guild.id, { hiddenUrlEnabled: !(liveCfg.hiddenUrlEnabled !== false) });
        updated = true;
      }
      else if (customId === 'am_tgl_filecheck') {
        db.updateGuildConfig(guild.id, { fileCheckEnabled: !(liveCfg.fileCheckEnabled !== false) });
        updated = true;
      }
      else if (customId === 'am_tgl_aitoxicity') {
        db.updateGuildConfig(guild.id, { aiToxicityEnabled: !(liveCfg.aiToxicityEnabled === true) });
        const { getAdvancedConfigPanel } = await import('../commands/security.js');
        const newPanel = await getAdvancedConfigPanel(guild);
        return cv2.respond(interaction, newPanel, 7).catch(() => null);
      }
      else if (customId === 'am_tgl_phishing') {
        db.updateGuildConfig(guild.id, { antiPhishingEnabled: !(liveCfg.antiPhishingEnabled !== false) });
        const { getAdvancedConfigPanel } = await import('../commands/security.js');
        const newPanel = await getAdvancedConfigPanel(guild);
        return cv2.respond(interaction, newPanel, 7).catch(() => null);
      }
      else if (customId === 'am_tgl_nsfw') {
        db.updateGuildConfig(guild.id, { nsfwLinksEnabled: !(liveCfg.nsfwLinksEnabled !== false) });
        const { getAdvancedConfigPanel } = await import('../commands/security.js');
        const newPanel = await getAdvancedConfigPanel(guild);
        return cv2.respond(interaction, newPanel, 7).catch(() => null);
      }
      else if (customId === 'am_tgl_global_links') {
        const newAllowAll = !(liveCfg.allowAllLinks === true);
        db.updateGuildConfig(guild.id, {
          allowAllLinks: newAllowAll,
          antiLinkEnabled: !newAllowAll
        });
        const { getAdvancedConfigPanel } = await import('../commands/security.js');
        const newPanel = await getAdvancedConfigPanel(guild);
        return cv2.respond(interaction, newPanel, 7).catch(() => null);
      }
      else if (customId === 'am_tgl_selfbot') {
        db.updateGuildConfig(guild.id, { selfbotDetectionEnabled: !(liveCfg.selfbotDetectionEnabled !== false) });
        const { getAutoModPanel } = await import('../commands/security.js');
        const newPanel = await getAutoModPanel(guild);
        return cv2.respond(interaction, newPanel, 7).catch(() => null);
      }
      else if (customId === 'am_tgl_global_invites') {
        const newAllowInvites = !(liveCfg.allowInvitesGlobally === true);
        db.updateGuildConfig(guild.id, {
          allowInvitesGlobally: newAllowInvites,
          antiInviteEnabled: !newAllowInvites
        });
        const { getAdvancedConfigPanel } = await import('../commands/security.js');
        const newPanel = await getAdvancedConfigPanel(guild);
        return cv2.respond(interaction, newPanel, 7).catch(() => null);
      }
      else if (customId === 'am_advanced_configs') {
        const { getAdvancedConfigPanel } = await import('../commands/security.js');
        const newPanel = await getAdvancedConfigPanel(guild);
        return cv2.respond(interaction, newPanel, 7).catch(() => null);
      }
      else if (customId === 'am_honeypot_deploy') {
        const { setupHoneypot } = await import('../commands/honeypot.js');
        await setupHoneypot(guild, interaction.user).catch(() => null);
        const { getAdvancedConfigPanel } = await import('../commands/security.js');
        const newPanel = await getAdvancedConfigPanel(guild);
        return cv2.respond(interaction, newPanel, 7).catch(() => null);
      }
      else if (customId === 'am_honeypot_punish') {
        const current = (config.honeypotPunishment || 'ban').toLowerCase();
        const next = current === 'ban' ? 'timeout' : (current === 'timeout' ? 'kick' : 'ban');
        db.updateGuildConfig(guild.id, { honeypotPunishment: next });
        const { getAdvancedConfigPanel } = await import('../commands/security.js');
        const newPanel = await getAdvancedConfigPanel(guild);
        return cv2.respond(interaction, newPanel, 7).catch(() => null);
      }
      else if (customId === 'am_honeypot_remove') {
        const { removeHoneypot } = await import('../commands/honeypot.js');
        await removeHoneypot(guild).catch(() => null);
        const { getAdvancedConfigPanel } = await import('../commands/security.js');
        const newPanel = await getAdvancedConfigPanel(guild);
        return cv2.respond(interaction, newPanel, 7).catch(() => null);
      }
      else if (customId === 'am_back_to_main') {
        const { getAutoModPanel } = await import('../commands/security.js');
        const newPanel = await getAutoModPanel(guild);
        return cv2.respond(interaction, newPanel, 7).catch(() => null);
      }
      else if (customId === 'am_timeout_cycle') {
        const current = (config.honeypotPunishment || 'ban').toLowerCase();
        const next = current === 'ban' ? 'timeout' : (current === 'timeout' ? 'kick' : 'ban');
        db.updateGuildConfig(guild.id, { honeypotPunishment: next });
        updated = true;
      }
      else if (customId === 'am_save') {
        return interaction.message.delete().catch(() => null);
      }
      else if (customId === 'am_select_link_channel') {
        const selected = interaction.values[0];
        const current = config.linkAllowedChannel || config.urlAllowedChannel || config.antiLinkAllowedChannel;
        const newChannel = current === selected ? null : selected;
        db.updateGuildConfig(guild.id, {
          linkAllowedChannel: newChannel,
          urlAllowedChannel: newChannel,
          antiLinkAllowedChannel: newChannel
        });
        updated = true;
      }
      else if (customId === 'am_select_invite_channel') {
        const selected = interaction.values[0];
        const current = config.inviteAllowedChannel;
        const newChannel = current === selected ? null : selected;
        db.updateGuildConfig(guild.id, { inviteAllowedChannel: newChannel });
        updated = true;
      }
      else if (customId === 'am_select_honeypot_channel') {
        const channelId = interaction.values[0];
        const { ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder } = await import('discord.js');
        const modal = new ModalBuilder()
          .setCustomId(`modal_honeypot_${channelId}`)
          .setTitle('Honeypot Trap Setup');

        const bannerInput = new TextInputBuilder()
          .setCustomId('banner_url')
          .setLabel('Banner Image URL (Optional)')
          .setStyle(TextInputStyle.Short)
          .setRequired(false)
          .setPlaceholder('https://example.com/banner.png');

        const timeoutInput = new TextInputBuilder()
          .setCustomId('timeout_minutes')
          .setLabel('Strike Mode (ban / timeout / kick)')
          .setStyle(TextInputStyle.Short)
          .setRequired(false)
          .setPlaceholder('ban, timeout, or kick');

        modal.addComponents(new ActionRowBuilder().addComponents(bannerInput), new ActionRowBuilder().addComponents(timeoutInput));
        return await interaction.showModal(modal);
      }
      else if (customId === 'am_select_granular_role') {
        targetRoleForBypass = interaction.values[0];
        updated = true;
      }
      else if (customId.startsWith('bp_')) {
        const parts = customId.split('_');
        if (parts[1] === 'back') {
          updated = true;
        } else if (parts[1] === 'all') {
          targetRoleForBypass = parts[2];
          const bypasses = { ...(liveCfg.automodBypasses || {}) };
          bypasses[targetRoleForBypass] = ['Anti Invite', 'Swear Words', 'URL Filter', 'Spam Filter', 'Mass Mentions', 'Anti Flood', 'Hidden URL Filter', 'Selfbot Detection', 'File Check', 'Big Fonts', 'AI Toxicity', 'Anti Phishing', 'NSFW Links'];
          db.updateGuildConfig(guild.id, { automodBypasses: bypasses });
          updated = true;
        } else if (parts[1] === 'reset') {
            targetRoleForBypass = parts[2];
            const bypasses = { ...(liveCfg.automodBypasses || {}) };
            bypasses[targetRoleForBypass] = [];
            db.updateGuildConfig(guild.id, { automodBypasses: bypasses });
            updated = true;
          } else if (parts[1] === 'save') {
            targetRoleForBypass = parts[2];
            const bypasses = liveCfg.automodBypasses || {};
            const roleBypasses = bypasses[targetRoleForBypass] || [];
            const filterStr = (roleBypasses.includes('all') || roleBypasses.length >= 13) ? 'All Automoderation Events' : (roleBypasses.length > 0 ? roleBypasses.join(', ') : 'None');
            
            await interaction.message.delete().catch(() => null);
            
            const { ContainerBuilder, TextDisplayBuilder, MessageFlags } = await import('discord.js');
            const c = new ContainerBuilder().addTextDisplayComponents(
              new TextDisplayBuilder().setContent(`-# > **${formatUserLink(interaction.member || interaction.user, guild)}** updated AutoMod bypasses (**${filterStr}**) for <@&${targetRoleForBypass}>`)
            );
            return interaction.channel.send({ components: [c], flags: MessageFlags.IsComponentsV2 }).catch(() => null);
          } else {
          const filterName = parts[1];
          targetRoleForBypass = parts[2];
          const bypasses = { ...(liveCfg.automodBypasses || {}) };
          const allBypassKeys = ['Anti Invite', 'Swear Words', 'URL Filter', 'Spam Filter', 'Mass Mentions', 'Anti Flood', 'Hidden URL Filter', 'Selfbot Detection', 'File Check', 'Big Fonts', 'AI Toxicity', 'Anti Phishing', 'NSFW Links'];
          const prevFilters = Array.isArray(bypasses[targetRoleForBypass]) ? bypasses[targetRoleForBypass] : [];
          let nextFilters = prevFilters.includes('all') ? [...allBypassKeys] : [...prevFilters];
          
          if (nextFilters.includes(filterName)) {
            nextFilters = nextFilters.filter(f => f !== filterName);
          } else {
            nextFilters.push(filterName);
          }
          bypasses[targetRoleForBypass] = nextFilters;
          db.updateGuildConfig(guild.id, { automodBypasses: bypasses });
          updated = true;
        }
      }

      if (updated) {
        try {
          const sec = await import('../commands/security.js');
          let panel;
          if (targetRoleForBypass) {
            panel = await sec.getGranularBypassPanel(guild, targetRoleForBypass);
          } else {
            panel = await sec.getAutoModPanel(guild);
          }
          return cv2.respond(interaction, panel, 7);
        } catch (e) {
          console.error(e);
        }
      }
      return;
    }

  // Whitelist Logic
  if (customId === 'wl_close') {
    return interaction.message.delete().catch(() => null);
  }

  if (customId === 'wlo_back') {
    await interaction.deferUpdate().catch(() => null);
    try {
      const sec = await import('../commands/security.js');
      const panel = await sec.getWhitelistOverviewPanel(guild);
      return cv2.respond(interaction, panel, 7);
    } catch(e) { console.error(e); }
  }

  if (customId.startsWith('wlo_')) {
    const actionParts = customId.split('_'); 
    
    if (interaction.isAnySelectMenu()) {
      if (customId.startsWith('wlo_select')) {
        await interaction.deferUpdate().catch(() => null);
        let type, targetId, viewAction;
        const subAction = actionParts[1].replace('select', ''); 
        type = actionParts[2]; 
        
        if (interaction.isUserSelectMenu() || interaction.isRoleSelectMenu()) {
          targetId = interaction.values[0];
        } else if (interaction.isStringSelectMenu()) {
          if (interaction.values[0] === 'none') return;
          targetId = interaction.values[0];
        }
        
        try {
          const sec = await import('../commands/security.js');
          if (subAction === 'remove') {
            db.updateWhitelist(guild.id, targetId, type, null);
            const panel = await sec.getWhitelistOverviewPanel(guild);
            return cv2.respond(interaction, panel, 7);
          } else {
            const panel = await sec.getWhitelistPanel(guild, targetId, type, 'manage');
            return cv2.respond(interaction, panel, 7);
          }
        } catch(e) { console.error(e); }
        return;
      }
    }
    
    if (interaction.isButton()) {
    

    

      const subAction = actionParts[1];
      const type = actionParts[2];
      
      try {
        await interaction.deferUpdate().catch(() => null);
        const sec = await import('../commands/security.js');
        const panel = await sec.getWhitelistSelectPanel(guild, type, subAction);
        return cv2.respond(interaction, panel, 7);
      } catch(e) { console.error(e); }
      return;
    }
  }

  const parts = customId.split('_');
  if (parts[0] !== 'wl') return;
  
  const action = parts[1];
  let type, targetId, limitVal;

  if (action === 'limit') {
    if (parts[2] === 'custom') {
      type = parts[3];
      targetId = parts[4];
      const modal = new ModalBuilder()
        .setCustomId(`wlModal_limit_${type}_${targetId}`)
        .setTitle('Custom Trigger Limit');
      
      const input = new TextInputBuilder()
        .setCustomId('limit_input')
        .setLabel('Enter custom limit (Number)')
        .setStyle(TextInputStyle.Short)
        .setRequired(true);
        
      modal.addComponents(new ActionRowBuilder().addComponents(input));
      return interaction.showModal(modal);
    }
    limitVal = parseInt(parts[2], 10);
    type = parts[3];
    targetId = parts[4];
  } else {
    type = parts[2];
    targetId = parts[3];
  }

  if (!['users', 'roles'].includes(type) || !/^\d{15,22}$/.test(String(targetId || ''))) {
    return interaction.deferUpdate().catch(() => null);
  }

  await interaction.deferUpdate().catch(() => null);
  // Determine which view to render after update
  let viewToRender = 'manage';
  if (action === 'save') {
    viewToRender = 'overview';
  } else if (action === 'manage') {
    viewToRender = 'manage';
  }

  const rawExistingWl = db.getWhitelist(guild.id, targetId, type);
  let wData = rawExistingWl
    ? {
        modules: Array.isArray(rawExistingWl.modules) ? [...rawExistingWl.modules] : [],
        triggerLimit: Number(rawExistingWl.triggerLimit) || 0,
        currentUsage: Number(rawExistingWl.currentUsage) || 0
      }
    : { modules: [], triggerLimit: 0, currentUsage: 0 };

  if (action === 'selectnuke1') {
    const { ANTI_NUKE_SERVER_MODULES, ALL_WHITELIST_MODULES } = await import('../commands/security.js');
    const serverKeys = Object.keys(ANTI_NUKE_SERVER_MODULES);
    const existingOther = wData.modules.includes('all')
      ? Object.keys(ALL_WHITELIST_MODULES).filter(m => !serverKeys.includes(m))
      : wData.modules.filter(m => !serverKeys.includes(m));
    const newModules = Array.from(new Set([...interaction.values, ...existingOther]));
    if (newModules.length === Object.keys(ALL_WHITELIST_MODULES).length) {
      wData.modules = ['all'];
    } else {
      wData.modules = newModules;
    }
  } else if (action === 'selectnuke2') {
    const { ANTI_NUKE_MEMBER_MODULES, ALL_WHITELIST_MODULES } = await import('../commands/security.js');
    const memberKeys = Object.keys(ANTI_NUKE_MEMBER_MODULES);
    const existingOther = wData.modules.includes('all')
      ? Object.keys(ALL_WHITELIST_MODULES).filter(m => !memberKeys.includes(m))
      : wData.modules.filter(m => !memberKeys.includes(m));
    const newModules = Array.from(new Set([...existingOther, ...interaction.values]));
    if (newModules.length === Object.keys(ALL_WHITELIST_MODULES).length) {
      wData.modules = ['all'];
    } else {
      wData.modules = newModules;
    }
  } else if (action === 'selectautomod') {
    const { AUTOMOD_MODULES, ALL_WHITELIST_MODULES } = await import('../commands/security.js');
    const automodKeys = Object.keys(AUTOMOD_MODULES);
    const existingOther = wData.modules.includes('all')
      ? Object.keys(ALL_WHITELIST_MODULES).filter(m => !automodKeys.includes(m))
      : wData.modules.filter(m => !automodKeys.includes(m));
    const newModules = Array.from(new Set([...existingOther, ...interaction.values]));
    if (newModules.length === Object.keys(ALL_WHITELIST_MODULES).length) {
      wData.modules = ['all'];
    } else {
      wData.modules = newModules;
    }
  } else if (action === 'selectnuke') {
    const { ANTI_NUKE_MODULES, AUTOMOD_MODULES, ALL_WHITELIST_MODULES } = await import('../commands/security.js');
    const automodKeys = Object.keys(AUTOMOD_MODULES);
    const existingAutomod = wData.modules.includes('all')
      ? automodKeys
      : wData.modules.filter(m => automodKeys.includes(m));
    const newModules = Array.from(new Set([...interaction.values, ...existingAutomod]));
    if (newModules.length === Object.keys(ALL_WHITELIST_MODULES).length) {
      wData.modules = ['all'];
    } else {
      wData.modules = newModules;
    }
  } else if (action === 'select') {
    wData.modules = interaction.values;
  } else if (action === 'all') {
    wData.modules = ['all'];
  } else if (action === 'reset') {
    wData.modules = [];
    wData.currentUsage = 0;
    wData.triggerLimit = 0;
  } else if (action === 'limit') {
    wData.triggerLimit = limitVal;
    wData.currentUsage = 0;
  }

  let warnEmptySave = false;
  if (action === 'save' && !rawExistingWl && wData.modules.length === 0 && wData.triggerLimit === 0) {
    viewToRender = 'manage';
    warnEmptySave = true;
  } else if (wData.modules.length === 0 && wData.triggerLimit === 0) {
    db.updateWhitelist(guild.id, targetId, type, null); 
  } else {
    db.updateWhitelist(guild.id, targetId, type, wData);
  }

  try {
    const sec = await import('../commands/security.js');
    if (viewToRender === 'overview') {
      const panel = await sec.getWhitelistOverviewPanel(guild);
      await cv2.respond(interaction, panel, 7);
    } else {
      if (sec.getWhitelistPanel) {
        const panel = await sec.getWhitelistPanel(guild, targetId, type, viewToRender);
        await cv2.respond(interaction, panel, 7);
        if (warnEmptySave) {
          await interaction.followUp({
            content: '-# <a:exclamation_outline1:1565666739356827759> Select at least one shield/filter module or click **Whitelist All** before saving.',
            flags: MessageFlags.Ephemeral
          }).catch(() => null);
        }
      } else {
        await interaction.editReply({ content: 'Saved.', components: [] }).catch(() => null);
      }
    }
  } catch(e) {
    console.error(e);
    await interaction.editReply({ content: 'Saved.', components: [] }).catch(() => null);
  }
}

// Handle Modal Submissions for Custom Limits
export async function handleWhitelistModal(interaction) {
  if (!interaction.isModalSubmit()) return;
  if (!interaction.customId.startsWith('wlModal_limit_')) return;
  if (!isExtraOwnerOrHigher(interaction.user.id, interaction.guild)) {
    return interaction.reply({
      content: '-# <a:04_cross_circle:1565665644806934639> Only the **Server Owner** or **Extra Owners** can configure whitelist limits.',
      flags: MessageFlags.Ephemeral
    }).catch(() => null);
  }
  
  const parts = interaction.customId.split('_');
  const type = parts[2];
  const targetId = parts[3];
  if (!['users', 'roles'].includes(type) || !/^\d{15,22}$/.test(String(targetId || ''))) {
    return interaction.reply({ content: 'Invalid whitelist target.', flags: MessageFlags.Ephemeral });
  }
  
  const limitStr = interaction.fields.getTextInputValue('limit_input');
  const limitVal = parseInt(limitStr, 10);
  
  if (isNaN(limitVal) || limitVal < 0) {
    return interaction.reply({ content: 'Invalid limit. Please enter a valid positive number.', flags: MessageFlags.Ephemeral });
  }

  await interaction.deferUpdate().catch(() => null);
  const rawExistingModalWl = db.getWhitelist(interaction.guild.id, targetId, type);
  let wData = rawExistingModalWl
    ? {
        modules: Array.isArray(rawExistingModalWl.modules) ? [...rawExistingModalWl.modules] : [],
        triggerLimit: Number(rawExistingModalWl.triggerLimit) || 0,
        currentUsage: Number(rawExistingModalWl.currentUsage) || 0
      }
    : { modules: [], triggerLimit: 0, currentUsage: 0 };
  wData.triggerLimit = limitVal;
  wData.currentUsage = 0;
  
  if (wData.modules.length === 0 && wData.triggerLimit === 0) {
    db.updateWhitelist(interaction.guild.id, targetId, type, null);
  } else {
    db.updateWhitelist(interaction.guild.id, targetId, type, wData);
  }
  
  try {
    const sec = await import('../commands/security.js');
    if (sec.getWhitelistPanel) {
      const panel = await sec.getWhitelistPanel(interaction.guild, targetId, type, 'manage');
      await cv2.respond(interaction, panel, 7);
    } else {
      await interaction.editReply({ content: 'Saved.', components: [] }).catch(() => null);
    }
  } catch(e) {
    console.error(e);
    await interaction.editReply({ content: 'Saved.', components: [] }).catch(() => null);
  }
}





