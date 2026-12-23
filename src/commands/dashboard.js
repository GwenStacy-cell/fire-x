import {
  getRandomHeadingGlyph,
  BULLET_EMOJI,
  TICK_EMOJI,
  WRONG_EMOJI,
  WARN_EMOJI,
  UPTIME_EMOJI
} from '../utils/emojis.js';
import {
  MessageFlags,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder
} from 'discord.js';
import db, { ALL_ANTINUKE_MODULE_KEYS } from '../database.js';
import { getHoneypotSnapshot } from './honeypot.js';
import os from 'os';
import {
  cleanDisplayName,
  formatUserLink,
  formatChannelLink,
  isExtraOwnerOrHigher,
  isBotOwnerSync
} from '../utils/helpers.js';
import { getCommandDirectoryData, searchCommandsInDirectory } from '../utils/commandDirectory.js';

export const commands = [
  {
    name: 'dashboard',
    aliases: [
      'commandcenter',
      'omni',
      'omnihud',
      'warroomall',
      'fullhud',
      'matrix360',
      'allinone',
      'allstats',
      'masterhud',
      'cyberhud',
      'central'
    ],
    description: 'Displays the Athena Prime Unified Command Center — Telemetry, DEFCON Defense, All-Command Finder & Interactive Server Configurator.',
    category: 'utility',
    async executePrefix(message, args) {
      const sub = String(args[0] || '').toLowerCase().trim();
      if (['cmd', 'cmds', 'command', 'commands', 'find', 'search'].includes(sub)) {
        const query = args.slice(1).join(' ').trim();
        const result = await buildDashboardCommandsResponse(message.guild, message.client, { query });
        return message.reply(result);
      }
      if (['cfg', 'config', 'configs', 'settings', 'setup'].includes(sub)) {
        const result = await buildDashboardConfigResponse(message.guild, message.client, message.author);
        return message.reply(result);
      }
      if (['voice', 'vc', 'sticky', 'shields'].includes(sub)) {
        const result = await buildDashboardVoiceStickyResponse(message.guild);
        return message.reply(result);
      }
      const result = await buildDashboardResponse(message.guild, message.client, message.author);
      return message.reply(result);
    },
    async executeSlash(interaction) {
      await interaction.deferReply();
      const result = await buildDashboardResponse(interaction.guild, interaction.client, interaction.user);
      return interaction.editReply(result);
    }
  }
];

async function resolveChannelDisplay(guild, channelId, fallback = '`Not Configured`') {
  if (!guild || !channelId) return fallback;
  const ch = guild.channels.cache.get(channelId) || await guild.channels.fetch(channelId).catch(() => null);
  return ch ? formatChannelLink(ch, guild) : `\`Unreachable (${channelId})\``;
}

export function canConfigureFromDashboard(guild, user) {
  if (!user?.id) return false;
  if (isBotOwnerSync(user.id)) return true;
  if (!guild) return false;
  return isExtraOwnerOrHigher(user.id, guild);
}

export async function buildDashboardResponse(guild, client, requester = null) {
  const config = guild ? db.getGuildConfig(guild.id) : null;
  const prefix = config?.prefix || '!';

  // 1. Gather Telemetry Data
  const uptime = Math.floor(process.uptime());
  const d = Math.floor(uptime / 86400);
  const h = Math.floor((uptime % 86400) / 3600);
  const m = Math.floor((uptime % 3600) / 60);
  const s = uptime % 60;

  const mem = process.memoryUsage();
  const heapMB = Math.round(mem.heapUsed / 1024 / 1024);
  const heapTotalMB = Math.round(mem.heapTotal / 1024 / 1024);
  const totalMemMB = Math.round(os.totalmem() / 1024 / 1024);
  const totalGuilds = client.guilds.cache.size;

  let totalCachedMembers = 0;
  client.guilds.cache.forEach(g => {
    totalCachedMembers += g.memberCount || g.members?.cache.size || 0;
  });

  // 2. Gather Server Data (if run inside a guild)
  let owner = null;
  let humans = 0;
  let bots = 0;
  let textChannels = 0;
  let voiceChannels = 0;
  let categories = 0;
  let stageChannels = 0;
  let totalChannels = 0;
  let totalRoles = 0;
  let boostLevel = 0;
  let boostCount = 0;
  let emojisCount = 0;
  let stickersCount = 0;
  let verifStr = 'N/A';

  if (guild) {
    owner = guild.members.cache.get(guild.ownerId) || (await guild.fetchOwner().catch(() => null));
    bots = guild.members.cache.filter(mbr => mbr.user.bot).size;
    humans = Math.max(0, guild.memberCount - bots);

    textChannels = guild.channels.cache.filter(c => c.type === 0).size;
    voiceChannels = guild.channels.cache.filter(c => c.type === 2).size;
    categories = guild.channels.cache.filter(c => c.type === 4).size;
    stageChannels = guild.channels.cache.filter(c => c.type === 13).size;
    totalChannels = guild.channels.cache.size;

    totalRoles = guild.roles.cache.size;
    boostLevel = guild.premiumTier || 0;
    boostCount = guild.premiumSubscriptionCount || 0;
    emojisCount = guild.emojis.cache.size;
    stickersCount = guild.stickers.cache.size;

    const verifLabels = [
      'None (Unrestricted)',
      'Low (Verified Email)',
      'Medium (Registered > 5 mins)',
      'High (Server Member > 10 mins)',
      'Very High (Phone Required)'
    ];
    verifStr = verifLabels[guild.verificationLevel] || `Level ${guild.verificationLevel}`;
  }

  // 3. Gather DEFCON & Config Snapshot
  const lockdown = guild ? db.getLockdownSnapshot(guild.id) : null;
  const raidActive = Boolean(config?.raidMode);
  const isEmergency = guild ? Boolean(db.getEmergencyState(guild.id)) : false;
  const isAlert = Boolean(lockdown || raidActive || isEmergency);
  const extraOwnersCount = guild ? db.getExtraOwners(guild.id).length : 0;
  const spamPermittedCount = db.getSpamPermitted()?.length || 0;

  const isSecured = Boolean(config?.securityEnabled && config?.antiNukeEnabled);
  const modsMap = config?.antinukeModules || {};
  const armedShields = isSecured ? ALL_ANTINUKE_MODULE_KEYS.filter(k => modsMap[k] !== false).length : 0;
  const vcProtectCount = guild ? (db.getVcProtectedUsers?.(guild.id)?.length || 0) : 0;
  const moveProtectCount = guild ? (db.getMoveProtectedUsers?.(guild.id)?.length || 0) : 0;
  const stickyCount = guild ? (db.getGuildStickyMessages?.(guild.id)?.length || 0) : 0;

  // 4. Construct Interactive Navigation Rows (Max 5 Buttons Per Row)
  const navRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('dash_refresh').setLabel('Refresh Matrix').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('dash_tab_commands').setLabel('Find Commands').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('dash_tab_config').setLabel('Quick Configs').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('dash_defcon_knowmore').setLabel('DEFCON Intel').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('dash_weblogin').setLabel('Web Dashboard').setStyle(ButtonStyle.Primary)
  );

  const secondaryRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('hud_mode_telemetry').setLabel('Telemetry Focus').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('hud_mode_server').setLabel('Server Focus').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('hud_mode_defcon').setLabel('DEFCON Focus').setStyle(ButtonStyle.Secondary)
  );

  if (lockdown) {
    secondaryRow.addComponents(
      new ButtonBuilder().setCustomId('lockdown_lift').setLabel('Lift Lockdown').setStyle(ButtonStyle.Danger)
    );
  }
  if (isEmergency) {
    secondaryRow.addComponents(
      new ButtonBuilder().setCustomId('emergency_end').setLabel('End Emergency').setStyle(ButtonStyle.Danger)
    );
  }
  if (secondaryRow.components.length < 5) {
    secondaryRow.addComponents(
      new ButtonBuilder().setCustomId('play_tactical_dispatch').setLabel('Audio Briefing').setStyle(ButtonStyle.Secondary)
    );
  }

  // 5. Build Discord Components V2 Container
  const containerComponents = [
    { type: 10, content: `# ${getRandomHeadingGlyph()} Athena Prime Unified Command Center | ${TICK_EMOJI}` },
    { type: 14, divider: true },
    {
      type: 10,
      content:
        `### **I. Core Bot Telemetry**\n` +
        `> -# ${UPTIME_EMOJI} **Gateway Ping:** \`${client.ws.ping}ms\` latency\n` +
        `> -# ${BULLET_EMOJI} **Active Clusters:** \`${totalGuilds.toLocaleString()}\` guilds \u2022 \`${totalCachedMembers.toLocaleString()}\` members\n` +
        `> -# ${BULLET_EMOJI} **Memory Usage:** \`${heapMB} MB\` heap / \`${heapTotalMB} MB\` total (\`${totalMemMB} MB\` system RAM)\n` +
        `> -# ${BULLET_EMOJI} **Continuous Uptime:** \`${d}d ${h}h ${m}m ${s}s\` \u2022 Node \`${process.version}\``
    },
    { type: 14, divider: true }
  ];

  if (guild) {
    const ownerDisplay = owner ? formatUserLink(owner, guild) : formatUserLink(guild.ownerId, guild);
    containerComponents.push(
      {
        type: 10,
        content:
          `### **II. Guild Operations & Active Configuration**\n` +
          `> -# ${BULLET_EMOJI} **Server:** **${cleanDisplayName(guild.name)}** (\`${guild.id}\`) \u2022 Owner: ${ownerDisplay}\n` +
          `> -# ${BULLET_EMOJI} **Members:** \`${guild.memberCount.toLocaleString()}\` (\`${humans.toLocaleString()}\` humans \u2022 \`${bots.toLocaleString()}\` bots)\n` +
          `> -# ${BULLET_EMOJI} **Channels:** \`${totalChannels}\` total (\`${textChannels}\` text \u2022 \`${voiceChannels}\` VC \u2022 \`${categories}\` cat \u2022 \`${stageChannels}\` stage)\n` +
          `> -# ${BULLET_EMOJI} **Roles & Boosts:** \`${totalRoles}\` roles \u2022 \`Level ${boostLevel}\` (${boostCount} boosts) \u2022 \`${emojisCount}\` emojis / \`${stickersCount}\` stickers\n` +
          `> -# ${BULLET_EMOJI} **Config Snapshot:** Prefix \`${prefix}\` \u2022 Shields \`${armedShields}/${ALL_ANTINUKE_MODULE_KEYS.length}\` \u2022 VC Protect \`${vcProtectCount}\` \u2022 Move Protect \`${moveProtectCount}\` \u2022 Stickies \`${stickyCount}\``
      },
      { type: 14, divider: true }
    );
  }

  containerComponents.push(
    {
      type: 10,
      content:
        `### **III. DEFCON Matrix & Quick Discovery**\n` +
        `> -# ${BULLET_EMOJI} **DEFCON State:** ${isAlert ? '`DEFCON 1 (CRITICAL THREAT ALERT)`' : '`DEFCON 5 (PEACETIME / NOMINAL)`'}\n` +
        `> -# ${BULLET_EMOJI} **Emergency / Lockdown / Raid:** Emergency \`${isEmergency ? 'ON' : 'OFF'}\` \u2022 Lockdown ${lockdown ? `\`${lockdown.tierLabel || 'Tier ' + lockdown.tier}\`` : '`OFF`'} \u2022 Raid \`${raidActive ? 'ARMED' : 'Standby'}\`\n` +
        `> -# ${BULLET_EMOJI} **Gate & Clearance:** \`${verifStr}\` \u2022 \`${extraOwnersCount}\` extra owners \u2022 \`${spamPermittedCount}\` spam bypasses\n\n` +
        `> -# ${BULLET_EMOJI} Tap **Find Commands** to search all \`390+\` commands & \`1,400+\` aliases (\`${prefix}dashboard cmds <query>\`), **Quick Configs** to toggle live settings (\`${prefix}dashboard config\`), or **Web Dashboard** for full control.`
    },
    { type: 14, divider: true },
    { type: 10, content: `-# **Athena Prime Tactical Command Center \u2022 Unified Operations**` }
  );

  return {
    components: [{ type: 17, components: containerComponents }, navRow, secondaryRow],
    files: [],
    flags: MessageFlags.IsComponentsV2
  };
}

export async function buildDashboardCommandsResponse(guild, client, { query = '', moduleId = '' } = {}) {
  const dir = await getCommandDirectoryData();
  const cfg = guild ? db.getGuildConfig(guild.id) : null;
  const prefix = cfg?.prefix || '!';

  const cleanQ = String(query || '').trim();
  const cleanMod = String(moduleId || '').trim();

  let bodyLines = '';
  if (cleanQ) {
    const matches = searchCommandsInDirectory(dir, cleanQ, {}).slice(0, 8);
    if (matches.length === 0) {
      bodyLines =
        `> -# ${WARN_EMOJI} No commands or aliases matched \`${cleanQ}\`.\n` +
        `> -# ${BULLET_EMOJI} Click **Search Command / Alias** below to try another keyword or pick a suite from the menu.`;
    } else {
      bodyLines = matches
        .map(({ cmd, matchedAlias }) => {
          const aliasLine = cmd.aliases.length
            ? ` (Aliases: ${cmd.aliases.slice(0, 4).map(a => `\`${prefix}${a}\``).join(', ')}${cmd.aliases.length > 4 ? ` +${cmd.aliases.length - 4}` : ''})`
            : '';
          const matchNote = matchedAlias ? ` *[Matched alias \`${prefix}${matchedAlias}\`]*` : '';
          const slashTag = cmd.hasSlash ? ` \u2022 \`/${cmd.name}\`` : '';
          const cfgTag = cmd.configLabel ? ` \u2022 Config: **${cmd.configLabel}**` : '';
          return (
            `> ${BULLET_EMOJI} \`${cmd.usage.replace(/^!/, prefix)}\`${slashTag} \`[${cmd.clearanceLabel}]\`${matchNote}\n` +
            `> -# ${cmd.description.slice(0, 110)}${aliasLine}${cfgTag}`
          );
        })
        .join('\n\n');
    }
  } else if (cleanMod) {
    const mod = dir.modules.find(m => m.id === cleanMod);
    if (mod) {
      const sample = mod.commands.slice(0, 14).map(line => `> -# ${BULLET_EMOJI} ${line.slice(0, 140)}`).join('\n');
      bodyLines =
        `### **Suite: ${mod.label}** (\`${mod.commands.length}\` entries)\n` +
        sample +
        (mod.commands.length > 14 ? `\n> -# *...plus ${mod.commands.length - 14} more — click **Search Command / Alias** or open **Web Dashboard** for full filtering.*` : '');
    }
  }

  if (!bodyLines) {
    const domainSummary = [
      `**Security & Anti-Nuke:** \`${prefix}security\`, \`${prefix}antinuke\`, \`${prefix}whitelist\`, \`${prefix}quarantine\`, \`${prefix}raidmode\`, \`${prefix}anomaly\`, \`${prefix}dualkey\`, \`${prefix}lockdown\``,
      `**Voice Shields & JTC:** \`${prefix}vcprotect\`, \`${prefix}moveprotect\`, \`${prefix}cammode\`, \`${prefix}jtcsetup\`, \`${prefix}voicerole\`, \`${prefix}sethomevc\`, \`${prefix}vcpanel\``,
      `**Moderation & Filters:** \`${prefix}automod\`, \`${prefix}antilink\`, \`${prefix}linksallow\`, \`${prefix}wordfilter\`, \`${prefix}antighostping\`, \`${prefix}ban\`, \`${prefix}warn\``,
      `**Server Automations:** \`${prefix}sticky\`, \`${prefix}autonick\`, \`${prefix}modmail\`, \`${prefix}welcome\`, \`${prefix}serverlogs\`, \`${prefix}verify\`, \`${prefix}counting\`, \`${prefix}xpsetup\``,
      `**Core Config:** \`${prefix}prefix\`, \`${prefix}accent\`, \`${prefix}maxwarnings\`, \`${prefix}auth\`, \`${prefix}ignore\`, \`${prefix}starboard\`, \`${prefix}setstatschannel\``
    ].map(l => `> -# ${BULLET_EMOJI} ${l}`).join('\n');

    bodyLines =
      `### **Indexed Registry: \`${dir.totalCommands}\` Commands \u2022 \`${dir.totalTriggers}\` Aliases & Triggers**\n` +
      `> -# ${UPTIME_EMOJI} Use **Search Command / Alias** to look up any command, shorthand alias, permissions, options, and where to configure it.\n\n` +
      domainSummary;
  }

  const suiteSelect = new StringSelectMenuBuilder()
    .setCustomId('dash_cmd_suite_select')
    .setPlaceholder('Browse any Command Suite...');

  for (const mod of dir.modules.slice(0, 25)) {
    suiteSelect.addOptions({
      label: (mod.shortLabel || mod.label || mod.id).slice(0, 100),
      description: `${mod.commands.length} commands \u2022 ${mod.category}`.slice(0, 100),
      value: mod.id,
      default: cleanMod === mod.id
    });
  }

  const selectRow = new ActionRowBuilder().addComponents(suiteSelect);
  const btnRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('dash_cmd_search_modal').setLabel('Search Command / Alias').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('dash_tab_config').setLabel('Quick Configs').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('dash_weblogin').setLabel('Web Armory').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('dash_refresh').setLabel('Command Center').setStyle(ButtonStyle.Secondary)
  );

  const container = {
    type: 17,
    components: [
      { type: 10, content: `# ${getRandomHeadingGlyph()} Athena Command Directory & Finder | ${TICK_EMOJI}` },
      { type: 14, divider: true },
      { type: 10, content: bodyLines.slice(0, 3900) },
      { type: 14, divider: true },
      { type: 10, content: `-# **Tip:** Type \`${prefix}dashboard cmds <keyword>\` anytime or use the Search Modal & Suite Menu below.` }
    ]
  };

  return {
    components: [container, selectRow, btnRow],
    files: [],
    flags: MessageFlags.IsComponentsV2
  };
}

export async function buildDashboardConfigResponse(guild, client, actorUser = null, feedbackLine = '') {
  if (!guild) {
    return {
      components: [{
        type: 17,
        components: [
          { type: 10, content: `# ${getRandomHeadingGlyph()} Server Config Unavailable | ${WRONG_EMOJI}\n> -# ${BULLET_EMOJI} Run \`!dashboard\` inside a server to inspect and update server configurations.` }
        ]
      }],
      files: [],
      flags: MessageFlags.IsComponentsV2
    };
  }

  const cfg = db.getGuildConfig(guild.id);
  const prefix = cfg.prefix || '!';
  const accentHex = cfg.accentColor || '#00f0ff';
  const maxWarns = cfg.maxWarnings ?? 3;
  const isSecured = Boolean(cfg.securityEnabled && cfg.antiNukeEnabled);
  const modsMap = cfg.antinukeModules || {};
  const armedShields = isSecured ? ALL_ANTINUKE_MODULE_KEYS.filter(k => modsMap[k] !== false).length : 0;

  const slMods = cfg.serverLogs?.modules || {};
  const firstActiveModCh = Object.values(slMods).find(m => m?.enabled !== false && m?.channelId)?.channelId || null;
  const resolvedSrvLogId = cfg.serverLogs?.defaultChannelId || firstActiveModCh;
  const [secLogStr, homeVcStr, srvLogStr, modmailStr, bdayStr] = await Promise.all([
    resolveChannelDisplay(guild, cfg.securityLogChannelId || cfg.logChannel),
    resolveChannelDisplay(guild, cfg.homeVcId),
    resolveChannelDisplay(guild, (cfg.serverLogs?.enabled || firstActiveModCh) ? resolvedSrvLogId : null),
    resolveChannelDisplay(guild, cfg.modmailEnabled ? cfg.modmailChannelId : null),
    resolveChannelDisplay(guild, db.getBirthdayConfig?.(guild.id)?.channelId || null)
  ]);

  const vcProtectCount = db.getVcProtectedUsers?.(guild.id)?.length || 0;
  const moveProtectCount = db.getMoveProtectedUsers?.(guild.id)?.length || 0;
  const camModeCount = db.getCamModeVcs?.(guild.id)?.length || 0;
  const stickyCount = db.getGuildStickyMessages?.(guild.id)?.length || 0;
  const allowedDomainsCount = Array.isArray(cfg.allowedLinks) ? cfg.allowedLinks.length : 0;
  const hp = getHoneypotSnapshot(guild);
  const hpStr = hp.armed ? `${formatChannelLink(hp.channel, guild)} (\`${hp.punishment.toUpperCase()}\` \u2022 \`${hp.triggersCount}\` hits)` : '`Disarmed`';
  const onOff = (b) => (b ? '`ON`' : '`OFF`');

  const feedbackBanner = feedbackLine ? `> ${TICK_EMOJI} ${feedbackLine}\n\n` : '';

  const antiLinkEff = cfg.allowAllLinks !== true && cfg.antiLinkEnabled !== false;
  const antiInviteEff = cfg.allowInvitesGlobally !== true && cfg.antiInviteEnabled !== false;
  const antiFloodEff = cfg.antiFloodEnabled === true || cfg.antiSpamEnabled === true || (cfg.antiFloodEnabled !== false && cfg.antiSpamEnabled !== false);
  const wordFilterEff = cfg.wordFilterEnabled !== false;

  const statusText =
    feedbackBanner +
    `### **Core & Security Configuration**\n` +
    `> -# ${BULLET_EMOJI} **Prefix / Accent / Warn Limit:** \`${prefix}\` \u2022 \`${accentHex}\` \u2022 \`${maxWarns}\` max warns \u2022 Shortcuts ${onOff(cfg.shortcutsEnabled !== false)}\n` +
    `> -# ${BULLET_EMOJI} **Master Anti-Nuke:** ${isSecured ? `\`ARMED (${armedShields}/${ALL_ANTINUKE_MODULE_KEYS.length} shields)\`` : '`DISARMED`'} \u2022 Punishment: \`${cfg.antiNukePunishment || 'ban'}\`\n` +
    `> -# ${BULLET_EMOJI} **Honeypot Canary Sentinel:** ${hpStr}\n` +
    `> -# ${BULLET_EMOJI} **Raid Auto-Shield:** ${onOff(cfg.raidAutoShield)} (\`${cfg.raidJoinThreshold ?? 8}\` joins / \`${Math.round((cfg.raidJoinWindowMs || 5000) / 1000)}s\`) \u2022 Manual Raid Lock: ${onOff(cfg.raidMode)}\n` +
    `> -# ${BULLET_EMOJI} **Anomaly Guard & Dual-Key:** Anomaly ${onOff(cfg.anomalyDetection?.enabled !== false)} \u2022 Dual-Key ${onOff(cfg.dualKey?.enabled)} \u2022 Anti-GhostPing ${onOff(cfg.antiGhostPing)}\n\n` +
    `### **AutoMod, Voice Shields & Automations**\n` +
    `> -# ${BULLET_EMOJI} **AutoMod Filters:** Link ${onOff(antiLinkEff)} (\`${allowedDomainsCount}\` allowed domains) \u2022 Invite ${onOff(antiInviteEff)} \u2022 Flood/Spam ${onOff(antiFloodEff)} \u2022 Words ${onOff(wordFilterEff)} \u2022 AI ${onOff(cfg.aiToxicityEnabled)}\n` +
    `> -# ${BULLET_EMOJI} **Voice Sentinels:** VC Shield \`${vcProtectCount}\` users \u2022 Move Protect \`${moveProtectCount}\` users \u2022 Camera VCs \`${camModeCount}\` \u2022 Auto-VC-Status ${onOff(cfg.autoVcStatus)}\n` +
    `> -# ${BULLET_EMOJI} **Automations:** Stickies \`${stickyCount}\` active \u2022 AutoNick ${onOff(cfg.autonick?.enabled)} (\`${cfg.autonick?.layout || '{name}'}\`) \u2022 Daily Stock ${onOff(cfg.dailyStockEnabled)}\n` +
    `> -# ${BULLET_EMOJI} **Bound Channels:** Security Log ${secLogStr} \u2022 Server Log ${srvLogStr} \u2022 Home VC ${homeVcStr} \u2022 ModMail ${modmailStr} \u2022 Birthday ${bdayStr}`;

  const toggleMenu = new StringSelectMenuBuilder()
    .setCustomId('dash_cfg_toggle_select')
    .setPlaceholder('Quick Toggle a Configuration Setting (Extra Owner+)...')
    .addOptions([
      { label: `Anti-GhostPing Sentry (${cfg.antiGhostPing ? 'ON -> OFF' : 'OFF -> ON'})`, value: 'antiGhostPing', description: 'Detect deleted ghost mentions in channels' },
      { label: `Anti-External Link Filter (${antiLinkEff ? 'ON -> OFF' : 'OFF -> ON'})`, value: 'antiLinkEnabled', description: 'Block unauthorized URLs outside !linksallow' },
      { label: `Anti-Invite Blocker (${antiInviteEff ? 'ON -> OFF' : 'OFF -> ON'})`, value: 'antiInviteEnabled', description: 'Delete unauthorized Discord invite links' },
      { label: `Anti-Spam & Flood Filter (${antiFloodEff ? 'ON -> OFF' : 'OFF -> ON'})`, value: 'antiFloodEnabled', description: 'Prevent rapid bursts, flooding & spam walls' },
      { label: `Mass Mention Filter (${cfg.antiSpamMentionEnabled ? 'ON -> OFF' : 'OFF -> ON'})`, value: 'antiSpamMentionEnabled', description: 'Block mass & repeated member pings' },
      { label: `Word Blacklist Filter (${wordFilterEff ? 'ON -> OFF' : 'OFF -> ON'})`, value: 'wordFilterEnabled', description: 'Filter configured blacklisted phrases' },
      { label: `AI Toxicity Shield (${cfg.aiToxicityEnabled ? 'ON -> OFF' : 'OFF -> ON'})`, value: 'aiToxicityEnabled', description: 'Autonomous toxicity & doxxing filter' },
      { label: `Raid Auto-Shield (${cfg.raidAutoShield ? 'ON -> OFF' : 'OFF -> ON'})`, value: 'raidAutoShield', description: 'Auto-trigger Raid Mode on join bursts' },
      { label: `Auto VC Status Subtitles (${cfg.autoVcStatus ? 'ON -> OFF' : 'OFF -> ON'})`, value: 'autoVcStatus', description: 'Rotate automated voice status lines' },
      { label: `Auto-Nickname Enforcer (${cfg.autonick?.enabled ? 'ON -> OFF' : 'OFF -> ON'})`, value: 'autonick', description: 'Format member nicknames on join' },
      { label: `Shortcut Commands (${cfg.shortcutsEnabled !== false ? 'ON -> OFF' : 'OFF -> ON'})`, value: 'shortcutsEnabled', description: 'Enable or disable custom command shortcuts' }
    ]);

  const rowSelect = new ActionRowBuilder().addComponents(toggleMenu);
  const rowButtons = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('dash_cfg_modal_core').setLabel('Edit Prefix / Accent / Warns').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('dash_cfg_voice_sticky').setLabel('Voice Shields & Stickies').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('dash_weblogin').setLabel('Open Full Web Configurator').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('dash_tab_commands').setLabel('Find Commands').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('dash_refresh').setLabel('Command Center').setStyle(ButtonStyle.Secondary)
  );

  const container = {
    type: 17,
    components: [
      { type: 10, content: `# ${getRandomHeadingGlyph()} Quick Configuration & Status Hub | ${TICK_EMOJI}` },
      { type: 14, divider: true },
      { type: 10, content: statusText.slice(0, 3900) },
      { type: 14, divider: true },
      { type: 10, content: `-# **Athena Prime Live Configuration Matrix \u2022 Use **Web Configurator** for channels, AutoMod domains, stickies, JTC, tickets & feeds**` }
    ]
  };

  return {
    components: [container, rowSelect, rowButtons],
    files: [],
    flags: MessageFlags.IsComponentsV2
  };
}

export async function buildDashboardVoiceStickyResponse(guild) {
  if (!guild) return null;
  const cfg = db.getGuildConfig(guild.id);
  const vcUsers = db.getVcProtectedUsers?.(guild.id) || [];
  const moveUsers = db.getMoveProtectedUsers?.(guild.id) || [];
  const camVcs = db.getCamModeVcs?.(guild.id) || [];
  const stickies = db.getGuildStickyMessages?.(guild.id) || [];

  const formatUserList = (ids) => (ids.length ? ids.slice(0, 12).map(id => formatUserLink(id, guild)).join(', ') : '`None configured`');

  const camLinks = [];
  for (const cid of camVcs.slice(0, 10)) {
    const ch = guild.channels.cache.get(cid) || await guild.channels.fetch(cid).catch(() => null);
    camLinks.push(ch ? formatChannelLink(ch, guild) : `\`${cid}\``);
  }

  const stickyLines = [];
  for (const { channelId, data } of stickies.slice(0, 10)) {
    const ch = guild.channels.cache.get(channelId) || await guild.channels.fetch(channelId).catch(() => null);
    const chLabel = ch ? formatChannelLink(ch, guild) : `\`${channelId}\``;
    const modeLabel = data?.mode === 'payload' ? (data.previewTitle || 'Pinned UI Card') : 'Text Card';
    stickyLines.push(`> -# ${BULLET_EMOJI} ${chLabel} \u2014 \`${modeLabel}\``);
  }

  const prefix = cfg.prefix || '!';
  const content =
    `### **Voice Sentinel Shields & Active Stickies**\n` +
    `> -# ${BULLET_EMOJI} **VC Mute/Deafen Shield (\`${prefix}vcprotect\`):** ${formatUserList(vcUsers)}\n` +
    `> -# ${BULLET_EMOJI} **VC Move/Drag Shield (\`${prefix}moveprotect\`):** ${formatUserList(moveUsers)}\n` +
    `> -# ${BULLET_EMOJI} **Camera-Only VCs (\`${prefix}cammode\`):** ${camLinks.length ? camLinks.join(', ') : '`None configured`'}\n\n` +
    `### **Active Sticky Messages (\`${prefix}sticky\`)**\n` +
    (stickyLines.length ? stickyLines.join('\n') : `> -# ${BULLET_EMOJI} \`No active sticky messages in this server.\``) +
    `\n\n> -# *Manage all of these visually in the **Web Control Plane** (Voice Hub & Stickies tabs) or via prefix commands.*`;

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('dash_tab_config').setLabel('Back to Quick Configs').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('dash_weblogin').setLabel('Open Web Configurator').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('dash_refresh').setLabel('Command Center').setStyle(ButtonStyle.Secondary)
  );

  return {
    components: [{
      type: 17,
      components: [
        { type: 10, content: `# ${getRandomHeadingGlyph()} Voice Sentinels & Sticky Registry | ${TICK_EMOJI}` },
        { type: 14, divider: true },
        { type: 10, content: content.slice(0, 3900) }
      ]
    }, row],
    files: [],
    flags: MessageFlags.IsComponentsV2
  };
}

export function buildDefconIntelContainer(prefix = '!') {
  return {
    type: 17,
    components: [
      { type: 10, content: `# ${getRandomHeadingGlyph()} Athena Prime DEFCON Defense Matrix Intel | ${TICK_EMOJI}` },
      { type: 14, divider: true },
      {
        type: 10,
        content:
          `### **What is the DEFCON Defense Matrix?**\n` +
          `> Athena Prime implements a military-grade 5-tier DEFCON (Defense Readiness Condition) posture system. ` +
          `It seamlessly bridges automated background zero-day heuristic interception with rapid one-click administrative panic overrides.\n\n` +
          `> ${UPTIME_EMOJI} **Operational Architecture:** Event interception fires at raw WebSocket wiretap speeds (<1ms), while batched REST mutations alter channels in parallel chunks without hitting Discord 429 secondary rate limits.`
      },
      { type: 14, divider: true },
      {
        type: 10,
        content:
          `### **The 5 DEFCON Readiness Levels**\n` +
          `> **DEFCON 5 \u2022 PEACETIME (Normal Operations)**\n` +
          `> -# ${BULLET_EMOJI} Standard community operations; all bot sub-systems monitoring in passive standby.\n` +
          `> -# ${BULLET_EMOJI} Raw WebSocket wiretap running in background (<1ms processing).\n` +
          `> -# ${BULLET_EMOJI} 60-second Linked Role audit log cross-examination active.\n\n` +
          `> **DEFCON 4 \u2022 GUARDED (Elevated Surveillance)**\n` +
          `> -# ${BULLET_EMOJI} Passive anomaly heuristics tracking staff velocity; automod strictness raised.\n` +
          `> -# ${BULLET_EMOJI} Phishing, token stealer, and fake nitro domain filters active.\n` +
          `> -# ${BULLET_EMOJI} Zero-day invite inspection verifies no dangerous permissions on invite links.\n\n` +
          `> **DEFCON 3 \u2022 ELEVATED (Heightened Raid Alert)**\n` +
          `> -# ${BULLET_EMOJI} Join-velocity burst monitoring triggered (default: 8 joins in 5 seconds).\n` +
          `> -# ${BULLET_EMOJI} Account age restrictions & anti-alt heuristics active.\n` +
          `> -# ${BULLET_EMOJI} Pre-lockdown bitmask snapshotting primed in database memory.\n\n` +
          `> **DEFCON 2 \u2022 SEVERE (Active Incursion / Raid Mode)**\n` +
          `> -# ${BULLET_EMOJI} Server Raid Mode armed (\`${prefix}raidmode on\`).\n` +
          `> -# ${BULLET_EMOJI} Verification level elevated to **Very High (Verified Phone Required)**.\n` +
          `> -# ${BULLET_EMOJI} Incoming members instantly stripped of roles & isolated in \`.   You Have Been Quarantined\`.\n\n` +
          `> **DEFCON 1 \u2022 MAXIMUM CRITICAL (Emergency Blackout / Panic Lockdown)**\n` +
          `> -# ${BULLET_EMOJI} Triggered via \`${prefix}panic\`, \`${prefix}emergency\`, or \`${prefix}lockdown 3\`.\n` +
          `> -# ${BULLET_EMOJI} Total server blackout: all public channels hidden or muted for \`@everyone\`.\n` +
          `> -# ${BULLET_EMOJI} Micro-batched parallel REST execution (chunks of 8) completes in **~1.2 seconds**.\n` +
          `> -# ${BULLET_EMOJI} Server verification elevated to Phone Required to block attacker alternate accounts.`
      },
      { type: 14, divider: true },
      {
        type: 10,
        content:
          `### **How It Works Under the Hood (Architecture & Mechanics)**\n` +
          `> -# ${BULLET_EMOJI} **1. Zero-Loss Bitmask Snapshots:** Before any channel is touched, Athena serializes exact bitmask integers (\`allow\` / \`deny\` BigInts) into database cache. Nothing is lost.\n` +
          `> -# ${BULLET_EMOJI} **2. Parallel Batched REST Engine:** Instead of sequential loops taking 20+ seconds, channels are processed in concurrent chunks of 8 using \`Promise.allSettled\`. Lockdown or rollback finishes in **~1.2 seconds**.\n` +
          `> -# ${BULLET_EMOJI} **3. Phone Verification Shield:** In DEFCON 1 and Tier 2/3 lockdowns, verification is elevated so attackers cannot bypass channel permissions using unverified alt accounts.`
      },
      { type: 14, divider: true },
      {
        type: 10,
        content:
          `### **Execution & Clearance Manual**\n` +
          `> **Emergency Activation Commands:**\n` +
          `> -# ${BULLET_EMOJI} \`${prefix}panic\` / \`${prefix}emergency\` \u2014 Total server channel blackout & verification elevation \`[Server Owner / Bot Owner]\`\n` +
          `> -# ${BULLET_EMOJI} \`${prefix}lockdown 1\` \u2014 Soft lockdown (mutes send & voice speak) \`[Extra Owner]\`\n` +
          `> -# ${BULLET_EMOJI} \`${prefix}lockdown 2\` \u2014 Medium lockdown (mutes send, files, reactions + arms raid mode) \`[Extra Owner]\`\n` +
          `> -# ${BULLET_EMOJI} \`${prefix}lockdown 3\` \u2014 Nuclear lockdown (total server channel blackout) \`[Extra Owner]\`\n` +
          `> -# ${BULLET_EMOJI} \`${prefix}raidmode on\` \u2014 Auto-quarantine incoming joins & phone verification \`[Extra Owner]\`\n\n` +
          `> **Recovery & Restoration Commands:**\n` +
          `> -# ${BULLET_EMOJI} \`${prefix}unpanic\` / \`${prefix}endemergency\` \u2014 Lifts emergency blackout & restores permissions \`[Server Owner / Bot Owner]\`\n` +
          `> -# ${BULLET_EMOJI} \`${prefix}unlockdown\` \u2014 Restores exact channels & bitmasks from database snapshot in ~1.2s \`[Extra Owner]\`\n` +
          `> -# ${BULLET_EMOJI} **Interactive Action Buttons:** \`[Lift Lockdown]\` & \`[End Emergency]\` buttons attached to alert messages allow instant 1-click restoration.`
      },
      { type: 14, divider: true },
      { type: 10, content: `-# **Athena Prime Defense Matrix \u2022 DEFCON Architectural Manual**` }
    ]
  };
}
