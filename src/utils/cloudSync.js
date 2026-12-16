import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import util from 'util';
const gzipAsync = util.promisify(zlib.gzip);
const gunzipAsync = util.promisify(zlib.gunzip);
import { AttachmentBuilder, ChannelType, PermissionFlagsBits, EmbedBuilder, Routes } from 'discord.js';
import fetch from 'node-fetch';
import chalk from 'chalk';
import db from '../database.js';
import cv2 from '../cv2.js';
import statsDB from '../statsDB.js';
import { formatChannelLink } from './helpers.js';

const DATA_DIR = path.resolve('data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const STATS_FILE = path.join(DATA_DIR, 'stats.db');
const BACKUPS_DIR = path.join(DATA_DIR, 'backups');

if (!fs.existsSync(BACKUPS_DIR)) {
  fs.mkdirSync(BACKUPS_DIR, { recursive: true });
}

let backupInterval = null;
let isBackingUp = false;

/**
 * Calculates comprehensive current counts of all modular bot data for diagnostics and backup manifests.
 */
export function getDatabaseMetrics(client = null) {
  const cache = db.cache || {};
  const guilds = Object.values(cache.guilds || {});

  // Welcome & Leave detailed breakdown
  const welcomeConfigs = Object.values(cache.welcome || {});
  const leaveConfigs = Object.values(cache.leave || {});

  const welcomeActive = welcomeConfigs.filter(c => c && (c.channelId || c.enabled)).length;
  const welcomeMessages = welcomeConfigs.filter(c => c && c.message).length;
  const welcomeEmbeds = welcomeConfigs.filter(c => c && (c.title || c.description || c.from || c.footer)).length;
  const welcomeGifs = welcomeConfigs.filter(c => c && (c.image || c.thumbnailUrl)).length;
  const welcomeColors = welcomeConfigs.filter(c => c && c.color).length;

  const leaveActive = leaveConfigs.filter(c => c && (c.channelId || c.enabled)).length;
  const leaveMessages = leaveConfigs.filter(c => c && c.message).length;
  const leaveEmbeds = leaveConfigs.filter(c => c && (c.title || c.description || c.from || c.footer)).length;
  const leaveGifs = leaveConfigs.filter(c => c && (c.image || c.thumbnailUrl)).length;

  // Max Warnings breakdown across all guilds
  let maxWarningsSet = 0, maxWarningsTotal = 0;
  guilds.forEach(g => {
    if (g && g.maxWarnings !== undefined) {
      maxWarningsSet++;
      maxWarningsTotal += g.maxWarnings;
    }
  });
  const maxWarningsAvg = maxWarningsSet > 0 ? (maxWarningsTotal / maxWarningsSet).toFixed(1) : '3.0';

  // Antinuke & Security detailed modules breakdown
  const antiBotAddServers = guilds.filter(g => g && g.antinukeModules?.antiBotAdd).length;
  const antiLinkedRoleServers = guilds.filter(g => g && g.antinukeModules?.antiLinkedRole !== false).length;
  const antiRoleModulesServers = guilds.filter(g => g && (g.antinukeModules?.antiRoleCreate || g.antinukeModules?.antiRoleDelete)).length;
  const antiChannelModulesServers = guilds.filter(g => g && (g.antinukeModules?.antiChannelCreate || g.antinukeModules?.antiChannelDelete)).length;
  const antiWebhookServers = guilds.filter(g => g && g.antinukeModules?.antiWebhooks).length;
  const antiNukeThresholds = guilds.filter(g => g && g.antiNukeThreshold !== undefined).length;
  const raidModeServers = guilds.filter(g => g && g.raidMode).length;
  const firewallRolesCount = guilds.filter(g => g && g.firewallRoleId).length;
  const unbypassableRolesCount = guilds.filter(g => g && g.unbypassableRoleId).length;

  // Automod detailed module toggles breakdown
  const antiSpamServers = guilds.filter(g => g && g.antiSpamEnabled).length;
  const antiInviteServers = guilds.filter(g => g && g.antiInviteEnabled).length;
  const antiLinkServers = guilds.filter(g => g && g.antiLinkEnabled).length;
  const wordFilterServers = guilds.filter(g => g && g.wordFilterEnabled).length;
  const antiFloodServers = guilds.filter(g => g && (g.antiFloodEnabled || g.bigFontsEnabled)).length;
  const antiMentionServers = guilds.filter(g => g && g.antiSpamMentionEnabled).length;
  const blacklistedWordsCount = guilds.reduce((acc, g) => acc + (g?.blacklistWords?.length || 0), 0);
  const allowedLinksCount = guilds.reduce((acc, g) => acc + (g?.allowedLinks?.length || 0), 0);
  const automodBypassRolesCount = guilds.reduce((acc, g) => acc + Object.keys(g?.automodBypasses || {}).length, 0);
  const automodBypassServers = guilds.filter(g => g && g.automodBypasses && Object.keys(g.automodBypasses).length > 0).length;
  const aiToxicityServers = guilds.filter(g => g && g.aiToxicityEnabled).length;

  // AutoRole & Vanity Engine breakdown
  const autoroleHumanServers = guilds.filter(g => g && (Array.isArray(g.autoroleHuman) ? g.autoroleHuman.length > 0 : Boolean(g.autoroleHuman))).length;
  const autoroleBotServers = guilds.filter(g => g && (Array.isArray(g.autoroleBot) ? g.autoroleBot.length > 0 : Boolean(g.autoroleBot))).length;
  const vanityRewardServers = guilds.filter(g => g && (g.vanityString || (Array.isArray(g.vanityRole) ? g.vanityRole.length > 0 : Boolean(g.vanityRole)))).length;
  const totalAutoroleBindings = guilds.reduce((acc, g) => {
    let count = 0;
    if (Array.isArray(g?.autoroleHuman)) count += g.autoroleHuman.length;
    else if (g?.autoroleHuman) count += 1;
    if (Array.isArray(g?.autoroleBot)) count += g.autoroleBot.length;
    else if (g?.autoroleBot) count += 1;
    if (Array.isArray(g?.vanityRole)) count += g.vanityRole.length;
    else if (g?.vanityRole) count += 1;
    return acc + count;
  }, 0);

  // ModMail Support Bridge breakdown
  const modmailServers = guilds.filter(g => g && g.modmailEnabled && g.modmailChannelId).length;
  const modmailChannelsCount = guilds.filter(g => g && g.modmailChannelId).length;

  // Support Tickets Activity breakdown
  const ticketConfigs = Object.values(cache.tickets || {});
  const ticketSetups = Object.keys(cache.tickets || {}).length;
  const ticketsActive = ticketConfigs.reduce((acc, t) => acc + Object.keys(t?.activeTickets || {}).length, 0);
  const ticketsTotalCreated = ticketConfigs.reduce((acc, t) => acc + (t?.ticketCount || 0), 0);
  const ticketStaffRolesCount = ticketConfigs.reduce((acc, t) => acc + (Array.isArray(t?.staffRoleIds) ? t.staffRoleIds.length : 0), 0);
  const ticketAiTriageServers = ticketConfigs.filter(t => t && t.aiTriage).length;

  // Community Features: Suggestions, Starboard, Voice Roles, Chess Engines, JTC Chimes
  const suggestionChannels = guilds.filter(g => g && (g.suggestionChannelId || g.suggestionsChannelId)).length;
  const starboardChannels = guilds.filter(g => g && g.starboardChannelId).length;
  const starboardThresholdsCount = guilds.filter(g => g && g.starboardThreshold !== undefined).length;
  const voiceRolesCount = guilds.filter(g => g && g.voiceRoleId).length;
  const chessEnginesCount = guilds.filter(g => g && g.chessEngine).length;
  const chessThemesCount = guilds.filter(g => g && g.chessTheme).length;
  const chessGamesActive = client?.chessGames ? client.chessGames.size : 0;
  const jtcChimesCount = guilds.filter(g => g && g.jtcChime).length;
  const reactionRolesMappingsCount = Object.values(cache.reactionRoles || {}).reduce((acc, r) => acc + (Array.isArray(r?.mappings) ? r.mappings.length : 0), 0);

  // Global Action Logger
  const globalActionLogServers = guilds.filter(g => g && g.globalActionLogChannel).length;

  // Quarantine & Moderation channels/roles
  const quarantineRolesCount = guilds.filter(g => g && g.quarantineRoleId).length;
  const quarantineChannelsCount = guilds.filter(g => g && g.quarantineChannelId).length;
  const quarantineVcsCount = guilds.filter(g => g && g.quarantineVcId).length;
  const logChannelsCount = guilds.filter(g => g && g.logChannel).length;
  const serverLogsCount = guilds.filter(g => g && g.serverLogs).length;

  // Birthday detailed breakdown
  const birthdayConfigs = Object.values(cache.birthdays || {});
  const birthdayChannels = birthdayConfigs.filter(b => b && b.channelId).length;
  const birthdayServers = Object.keys(cache.birthdays || {}).length;
  const birthdayUsers = birthdayConfigs.reduce((acc, b) => acc + Object.keys(b?.users || {}).length, 0);

  // News feeds & announcement channels
  const newsFeeds = cache.newsFeeds || {};
  let newsChannels = 0, newsFeedsCount = 0, newsRolesCount = 0;
  for (const cfg of Object.values(newsFeeds)) {
    if (cfg && cfg.channelId) newsChannels++;
    if (cfg && cfg.roleId) newsRolesCount++;
    if (Array.isArray(cfg?.feeds)) newsFeedsCount += cfg.feeds.length;
  }
  const newsServers = Object.keys(newsFeeds).length;

  // Auto-Quote channel
  const quoteChannels = guilds.filter(g => g && g.quoteChannelId).length;

  // Auto-React channels & emojis
  let autoReactChannels = 0, autoReactEmojisCount = 0, autoReactServers = 0;
  guilds.forEach(g => {
    if (g && g.autoReacts && Object.keys(g.autoReacts).length > 0) {
      autoReactServers++;
      for (const emojis of Object.values(g.autoReacts)) {
        if (Array.isArray(emojis) && emojis.length > 0) {
          autoReactChannels++;
          autoReactEmojisCount += emojis.length;
        }
      }
    }
  });

  // Invite tracking & logging
  const inviteLogChannels = guilds.filter(g => g && g.inviteChannelId).length;
  const inviteBypassChannels = guilds.filter(g => g && g.inviteAllowedChannel).length;

  // Media downloader channel
  const mediaChannels = guilds.filter(g => g && g.mediaChannelId).length;

  // Message delete logs & server log breakdown
  const msgDeleteLogChannels = guilds.filter(g => g && (g.serverLogs?.modules?.msgDeletes?.channelId || (g.serverLogs?.modules?.msgDeletes?.enabled && g.serverLogs?.defaultChannelId))).length;
  const msgDeleteServers = guilds.filter(g => g && g.serverLogs?.modules?.msgDeletes?.enabled).length;
  const msgEditLogChannels = guilds.filter(g => g && (g.serverLogs?.modules?.msgEdits?.channelId || (g.serverLogs?.modules?.msgEdits?.enabled && g.serverLogs?.defaultChannelId))).length;

  // Heuristic threat engine & profiling breakdown (!learn)
  const nukeSignaturesCount = Object.values(cache.nukeSignatures || {}).reduce((acc, arr) => acc + (Array.isArray(arr) ? arr.length : 0), 0);
  const nukeSignatureServers = Object.keys(cache.nukeSignatures || {}).filter(k => (cache.nukeSignatures[k] || []).length > 0).length;
  const baselineProfiles = Object.keys(cache.baselineProfiles || {}).length;
  const staffBaselinedCount = Object.values(cache.baselineProfiles || {}).reduce((acc, p) => acc + (Array.isArray(p?.staffTracked) ? p.staffTracked.length : 0), 0);

  // Role Tier Authorization matrix (!auth / !tiers)
  const authTierServers = guilds.filter(g => g && g.authRoles && (
    (Array.isArray(g.authRoles.admin) && g.authRoles.admin.length > 0) || 
    (Array.isArray(g.authRoles.mod) && g.authRoles.mod.length > 0) || 
    (Array.isArray(g.authRoles.staff) && g.authRoles.staff.length > 0)
  )).length;
  const authTierRolesCount = guilds.reduce((acc, g) => {
    let count = 0;
    if (Array.isArray(g?.authRoles?.admin)) count += g.authRoles.admin.length;
    if (Array.isArray(g?.authRoles?.mod)) count += g.authRoles.mod.length;
    if (Array.isArray(g?.authRoles?.staff)) count += g.authRoles.staff.length;
    return acc + count;
  }, 0);

  // Emergencies, 2FA & Spam Permits
  const emergencySnapshots = Object.keys(cache.emergencies || {}).length;
  const spamPermittedUsers = (cache.spamPermitted || []).length;
  const twoFactorServers = guilds.filter(g => g && g.twoFactorVerified).length;

  // Music, Liked Songs & TTS
  const musicChannels = guilds.filter(g => g && g.musicChannelId).length;
  const likedSongsUsers = Object.keys(cache.likedSongs || {}).length;
  const likedSongsTotal = Object.values(cache.likedSongs || {}).reduce((acc, songs) => acc + (Array.isArray(songs) ? songs.length : 0), 0);
  const ttsUsers = Object.keys(cache.tts?.users || {}).length;
  const autoTtsChannels = Object.keys(cache.tts?.autoTts || {}).length;

  // AFK, Bump Reminders, Edit Ratings & Sticky Messages
  const afkUsers = Object.keys(cache.afk || {}).length;
  const bumpReminderGuilds = Object.keys(cache.bumpReminders || {}).length;
  const editRatingMessages = Object.keys(cache.editRatings || {}).length;
  const rateChannels = Object.keys(cache.rateChannels || {}).length;
  const stickyChannels = Object.values(cache.stickyMessages || {}).reduce((acc, g) => acc + Object.keys(g || {}).length, 0);

  // Server Join Applications & Gatekeeper (!entry / !gate / !screening)
  const entryConfigs = Object.values(cache.entryConfigs || {});
  const entryServers = Object.keys(cache.entryConfigs || {}).length;
  const entryActive = entryConfigs.filter(c => c && c.enabled).length;
  const entryGateChannels = entryConfigs.filter(c => c && c.gateChannelId).length;
  const entryLogChannels = entryConfigs.filter(c => c && c.logChannelId).length;
  const entryVerifiedRoles = entryConfigs.filter(c => c && c.verifiedRoleId).length;
  const entryHoldingRoles = entryConfigs.filter(c => c && c.holdingRoleId).length;
  const entryPendingTotal = Object.values(cache.entryPending || {}).reduce((acc, userMap) => acc + Object.keys(userMap || {}).length, 0);
  const entryPendingServers = Object.keys(cache.entryPending || {}).filter(k => Object.keys(cache.entryPending[k] || {}).length > 0).length;
  const botOwnerEntryRemote = cache.botOwnerEntryRemote !== false;

  // Stock Telemetry, Daily Briefings & Dynamically Learned Symbols (!stock / !symbols / !stockchannel)
  const stockChannels = guilds.filter(g => g && g.stockChannelId).length;
  const dailyStockEnabled = guilds.filter(g => g && g.dailyStockEnabled && g.stockChannelId).length;
  const dynamicStockSymbolsCount = Object.keys(cache.dynamicStockSymbols || {}).length;

  // Security Live Incident Forensic Stream (!security records / !security live)
  const securityLiveTotal = Object.values(cache.securityLiveRecords || {}).reduce((acc, arr) => acc + (Array.isArray(arr) ? arr.length : 0), 0);
  const securityLiveServers = Object.keys(cache.securityLiveRecords || {}).filter(k => (cache.securityLiveRecords[k] || []).length > 0).length;

  // Emergency Panic & Lockdown Historical Timeline (!panichistory / !lockdownhistory)
  const panicHistoryTotal = Object.values(cache.panicHistory || {}).reduce((acc, arr) => acc + (Array.isArray(arr) ? arr.length : 0), 0);
  const panicHistoryServers = Object.keys(cache.panicHistory || {}).filter(k => (cache.panicHistory[k] || []).length > 0).length;
  const channelLockSnapshotsCount = Object.keys(cache.channelLockSnapshots || {}).length;

  // Custom Server Commands & Managers (!ccmd)
  const customCommandsTotal = guilds.reduce((acc, g) => acc + (Array.isArray(g?.customCommands) ? g.customCommands.length : 0), 0);
  const customCommandsServers = guilds.filter(g => Array.isArray(g?.customCommands) && g.customCommands.length > 0).length;
  const ccmdManagersCount = guilds.reduce((acc, g) => acc + (Array.isArray(g?.ccmdManagers) ? g.ccmdManagers.length : (g?.ccmdManagers ? 1 : 0)), 0);

  // Auto-VC Dynamic Statuses (!autovcstatus)
  const autoVcStatusServers = guilds.filter(g => g && (g.autoVcStatus?.enabled || g.autoVcStatus?.channelId || g.vcStatusEnabled)).length;
  const customVcStatusesCount = guilds.reduce((acc, g) => acc + (Array.isArray(g?.customVcStatuses) ? g.customVcStatuses.length : 0), 0);

  // Auto-Delete Lists (!adel)
  const adelChannelsCount = Object.values(cache.adelList || {}).reduce((acc, cMap) => acc + Object.keys(cMap || {}).length, 0);
  const adelUsersCount = Object.values(cache.adelList || {}).reduce((acc, cMap) => acc + Object.values(cMap || {}).reduce((uAcc, uList) => uAcc + (Array.isArray(uList) ? uList.length : 0), 0), 0);

  // Ignored Channels & Categories (!ignore)
  const ignoredChannelsCount = guilds.reduce((acc, g) => acc + (Array.isArray(g?.ignoredChannels) ? g.ignoredChannels.length : 0), 0);
  const ignoredCategoriesCount = guilds.reduce((acc, g) => acc + (Array.isArray(g?.ignoredCategories) ? g.ignoredCategories.length : 0), 0);

  // Staff Applications (!app)
  const appsServers = Object.keys(cache.apps || {}).length;
  const appsActive = Object.values(cache.apps || {}).filter(a => a && (a.channelId || a.enabled)).length;

  // Anti-GhostPing Sentry & Ping Alert Blocks (!antighostping / !pingalert)
  const antiGhostPingServers = guilds.filter(g => g && g.antiGhostPing).length;
  const pingAlertBlockedUsers = Object.keys(cache.pingAlertBlocks || {}).length;

  // Move & VC Protection (!moveprotect / !vcprotect)
  const moveProtectedTotal = Object.values(cache.moveProtection || {}).reduce((acc, arr) => acc + (Array.isArray(arr) ? arr.length : 0), 0);
  const vcProtectedTotal = Object.values(cache.vcProtection || {}).reduce((acc, arr) => acc + (Array.isArray(arr) ? arr.length : 0), 0);

  // Active VC Drags (!vcdrag)
  const activeVcDragsCount = Object.values(cache.vcDrags || {}).reduce((acc, uMap) => acc + Object.keys(uMap || {}).length, 0);

  // Brand Accent Managers (!accent)
  const accentManagerRoles = guilds.filter(g => g && g.accentManagerRoleId).length;

  // YouTube Upload Notifiers (!yt)
  const youtubeNotifierFeeds = guilds.reduce((acc, g) => acc + (Array.isArray(g?.youtubeNotifiers) ? g.youtubeNotifiers.length : 0), 0);

  // Bot Analytics
  const botCommandsRun = Object.values(cache.botAnalytics?.cmds || {}).reduce((acc, n) => acc + (typeof n === 'number' ? n : 0), 0);

  // Exploit Taints
  const exploitTaintsCount = Object.values(cache.exploitTaints || {}).reduce((acc, uMap) => acc + Object.keys(uMap || {}).length, 0);

  // Mass Role Batches
  const massRolesCount = Object.values(cache.massRoles || {}).reduce((acc, rMap) => acc + Object.keys(rMap || {}).length, 0);

  // Athena Defense Expansion Metrics
  const timeMachineSnapshotsCount = Object.values(cache.timeMachineSnapshots || {}).reduce((acc, l) => acc + (Array.isArray(l) ? l.length : 0), 0);
  const incidentReportsCount = Object.values(cache.incidentReports || {}).reduce((acc, l) => acc + (Array.isArray(l) ? l.length : 0), 0);
  const staffPulseTrackedUsers = Object.values(cache.staffMetrics || {}).reduce((acc, m) => acc + Object.keys(m || {}).length, 0);
  const pendingDualKeyCount = Object.keys(cache.pendingDualKey || {}).length;
  const burnRoomsActive = Object.keys(cache.burnRooms || {}).length;
  const gatekeeperServers = guilds.filter(g => g && g.gatekeeper && g.gatekeeper.enabled).length;
  const anomalySentryServers = guilds.filter(g => g && g.anomalyDetection && g.anomalyDetection.enabled).length;
  const dualKeyServers = guilds.filter(g => g && g.dualKey && g.dualKey.enabled).length;
  const honeypotCanaries = guilds.filter(g => g && (g.honeypotChannelId || g.honeypotRoleId)).length;

  return {
    guilds: Object.keys(cache.guilds || {}).length,
    customPrefixes: guilds.filter(g => g && g.prefix && g.prefix !== '!').length,
    autoNicks: guilds.filter(g => g && g.autonick && (typeof g.autonick === 'object' ? g.autonick.enabled : Boolean(g.autonick))).length,
    accentColors: guilds.filter(g => g && g.accentColor).length,
    dashboardChannels: guilds.filter(g => g && g.dashboardChannelId).length,

    securityServers: guilds.filter(g => g && (g.securityEnabled || g.antiNukeEnabled)).length,
    antiBotAddServers,
    antiLinkedRoleServers,
    antiRoleModulesServers,
    antiChannelModulesServers,
    antiWebhookServers,
    antiNukeThresholds,
    raidModeServers,
    honeypots: guilds.filter(g => g && g.honeypotChannelId).length,
    firewallRolesCount,
    unbypassableRolesCount,

    automodServers: guilds.filter(g => g && (g.wordFilterEnabled || g.antiSpamEnabled || g.antiLinkEnabled || g.antiInviteEnabled || g.aiToxicityEnabled)).length,
    antiSpamServers,
    antiInviteServers,
    antiLinkServers,
    wordFilterServers,
    antiFloodServers,
    antiMentionServers,
    aiToxicityServers,
    blacklistedWordsCount,
    allowedLinksCount,
    automodBypassRolesCount,
    automodBypassServers,

    autoroleHumanServers,
    autoroleBotServers,
    vanityRewardServers,
    totalAutoroleBindings,

    modmailServers,
    modmailChannelsCount,

    ticketSetups,
    ticketsActive,
    ticketsTotalCreated,
    ticketStaffRolesCount,
    ticketAiTriageServers,

    suggestionChannels,
    starboardChannels,
    starboardThresholdsCount,
    voiceRolesCount,
    chessEnginesCount,
    chessThemesCount,
    chessGamesActive,
    jtcChimesCount,
    reactionRolesMappingsCount,
    globalActionLogServers,

    maxWarningsSet,
    maxWarningsAvg,
    quarantines: Object.keys(cache.quarantines || {}).length,
    quarantineRolesCount,
    quarantineChannelsCount,
    quarantineVcsCount,
    warnings: Object.values(cache.warnings || {}).reduce((acc, curr) => acc + Object.keys(curr || {}).length, 0),
    tempBans: Object.values(cache.tempBans || {}).reduce((acc, curr) => acc + Object.keys(curr || {}).length, 0),

    extraOwners: Object.keys(cache.extraOwners || {}).length,
    extraOwnersTotal: Object.values(cache.extraOwners || {}).reduce((acc, curr) => acc + (Array.isArray(curr) ? curr.length : 0), 0),
    botWhitelist: Object.keys(cache.botWhitelist || {}).length,
    whitelistedRoles: guilds.reduce((acc, g) => acc + (g?.linkBypassRoles?.length || 0) + (g?.inviteBypassRoles?.length || 0) + Object.keys(g?.whitelist?.roles || {}).length, 0),
    whitelistedUsers: guilds.reduce((acc, g) => acc + Object.keys(g?.whitelist?.users || {}).length, 0),
    botBlacklistUsers: Array.isArray(cache.botBlacklist) ? cache.botBlacklist.length : Object.keys(cache.botBlacklist || {}).length,
    botBlacklistList: Array.isArray(cache.botBlacklist) ? cache.botBlacklist : Object.keys(cache.botBlacklist || {}),
    botBlacklistData: cache.botBlacklistData || {},
    bannedServersCount: Array.isArray(cache.bannedServers) ? cache.bannedServers.length : 0,
    bannedServersList: Array.isArray(cache.bannedServers) ? cache.bannedServers : [],

    welcomeActive,
    welcomeMessages,
    welcomeEmbeds,
    welcomeGifs,
    welcomeColors,
    leaveActive,
    leaveMessages,
    leaveEmbeds,
    leaveGifs,

    newsChannels,
    newsFeedsCount,
    newsRolesCount,
    newsServers,
    quoteChannels,
    autoReactChannels,
    autoReactServers,
    autoReactEmojisCount,
    inviteLogChannels,
    inviteBypassChannels,
    mediaChannels,
    msgDeleteLogChannels,
    msgDeleteServers,
    msgEditLogChannels,

    xpSystems: Object.keys(cache.xpSystems || {}).length,
    xpUsers: Object.values(cache.usersXp || {}).reduce((acc, curr) => acc + Object.keys(curr || {}).length, 0),
    serverStats: Object.keys(cache.serverStats || {}).length,
    triggers: Object.keys(cache.triggers || {}).length + (cache.globalTriggers || []).length,
    autoRepliesCount: Object.values(cache.triggers || {}).reduce((acc, list) => acc + (Array.isArray(list) ? list.filter(t => t.type !== 'trigger').length : 0), 0),
    triggersOnlyCount: Object.values(cache.triggers || {}).reduce((acc, list) => acc + (Array.isArray(list) ? list.filter(t => t.type === 'trigger').length : 0), 0),
    triggersGuilds: Object.keys(cache.triggers || {}).filter(k => (cache.triggers[k] || []).length > 0).length,
    tickets: Object.keys(cache.tickets || {}).length,
    verification: Object.keys(cache.verification || {}).length,
    giveaways: Object.keys(cache.giveaways || {}).length,
    reactionRoles: Object.keys(cache.reactionRoles || {}).length,
    stickyMessages: Object.keys(cache.stickyMessages || {}).length,
    adel: Object.values(cache.adelList || {}).reduce((acc, c) => acc + Object.keys(c || {}).length, 0),
    
    birthdayChannels,
    birthdayServers,
    birthdayUsers,

    apps: Object.keys(cache.apps || {}).length,
    countingGuilds: Object.keys(cache.counting || {}).length,
    countingActive: Object.values(cache.counting || {}).filter(c => c && c.channelId).length,
    countingTotalCounts: Object.values(cache.counting || {}).reduce((acc, c) => acc + (c?.currentCount || 0), 0),
    countingPeakRecord: Object.values(cache.counting || {}).reduce((max, c) => Math.max(max, c?.highScore || 0), 0),
    countingTotalUsers: Object.values(cache.counting || {}).reduce((acc, c) => acc + Object.keys(c?.users || {}).length, 0),
    countingTotalValidatedCounts: Object.values(cache.counting || {}).reduce((acc, c) => 
      acc + Object.values(c?.users || {}).reduce((uAcc, u) => uAcc + (u?.count || 0), 0), 0),
    countingTotalRuins: Object.values(cache.counting || {}).reduce((acc, c) => 
      acc + Object.values(c?.users || {}).reduce((uAcc, u) => uAcc + (u?.ruins || 0), 0), 0),
    countingTotalSaves: Object.values(cache.counting || {}).reduce((acc, c) => acc + (c?.saves ?? 0), 0),
    countingMathEnabled: Object.values(cache.counting || {}).filter(c => c && c.allowMath !== false).length,
    countingAutoTopicEnabled: Object.values(cache.counting || {}).filter(c => c && c.autoTopic !== false).length,
    serverLogsCount: guilds.filter(g => g && g.serverLogs && (g.serverLogs.enabled || g.serverLogs.defaultChannelId)).length,
    logChannelsCount,
    voiceLogs: guilds.filter(g => g && g.voiceLogChannel).length,
    homeVc: guilds.filter(g => g && g.homeVcId).length,
    theaterModeVcs: guilds.filter(g => g && g.theaterModeVcId).length,
    jtc: Object.keys(cache.jtc || {}).length,
    jtcChannels: Object.keys(cache.jtcChannels || {}).length,
    vcProtection: Object.values(cache.vcProtection || {}).reduce((acc, u) => acc + (Array.isArray(u) ? u.length : 0), 0),
    vcDrags: Object.values(cache.vcDrags || {}).reduce((acc, curr) => acc + Object.keys(curr || {}).length, 0),

    serverBackups: Object.keys(cache.backups || {}).length,
    npUsers: Object.keys(cache.npUsers || {}).length,
    npServers: Object.keys(cache.npServers || {}).length,
    npManagers: (cache.npManagers || []).length,

    economyUsers: Object.values(cache.economy || {}).reduce((acc, g) => acc + Object.keys(g || {}).length, 0),
    economyCoinsTotal: Object.values(cache.economy || {}).reduce(
      (acc, g) => acc + Object.values(g || {}).reduce((uAcc, u) => uAcc + (Number(u?.wallet) || 0) + (Number(u?.bank) || 0), 0),
      0
    ),
    shopItemsCount: Object.values(cache.shopItems || {}).reduce((acc, g) => acc + (Array.isArray(g) ? g.length : 0), 0),
    shopGuilds: Object.keys(cache.shopItems || {}).filter(k => (cache.shopItems[k] || []).length > 0).length,
    aiModeServers: guilds.filter(g => g && g.aiModeEnabled).length,
    aiDedicatedChannels: guilds.reduce((acc, g) => acc + (Array.isArray(g?.aiChannelIds) && g.aiChannelIds.length > 0 ? g.aiChannelIds.length : (g?.aiChannelId ? 1 : 0)), 0),
    rankRewardsCount: Object.values(cache.xpSystems || {}).reduce((acc, s) => acc + Object.keys(s?.roleRewards || {}).length, 0),
    customThemesCount: Object.keys(cache.userRankThemes || {}).length,

    lockdownSnapshots: Object.keys(cache.lockdownSnapshots || {}).length,
    minigamesUsers: Object.values(cache.minigamesStats || {}).reduce((acc, g) => acc + Object.keys(g || {}).length, 0),
    minigamesWagered: Object.values(cache.minigamesStats || {}).reduce((acc, g) => acc + Object.values(g || {}).reduce((uAcc, u) => uAcc + (u?.totalWagered || 0), 0), 0),
    studioTemplates: Object.values(cache.studioTemplates || {}).reduce((acc, g) => acc + Object.keys(g || {}).length, 0),
    voiceAnalyticsServers: Object.keys(cache.voiceAnalytics || {}).length,
    captchaVerification: Object.values(cache.verification || {}).filter(v => v && (v.mode === 'captcha' || v.mode === 'math')).length,

    nukeSignaturesCount,
    nukeSignatureServers,
    baselineProfiles,
    staffBaselinedCount,

    authTierServers,
    authTierRolesCount,
    emergencySnapshots,
    spamPermittedUsers,
    twoFactorServers,

    musicChannels,
    likedSongsUsers,
    likedSongsTotal,
    ttsUsers,
    autoTtsChannels,

    afkUsers,
    bumpReminderGuilds,
    editRatingMessages,
    rateChannels,
    stickyChannels,

    entryServers,
    entryActive,
    entryGateChannels,
    entryLogChannels,
    entryVerifiedRoles,
    entryHoldingRoles,
    entryPendingTotal,
    entryPendingServers,
    botOwnerEntryRemote,

    stockChannels,
    dailyStockEnabled,
    dynamicStockSymbolsCount,

    securityLiveTotal,
    securityLiveServers,
    panicHistoryTotal,
    panicHistoryServers,
    channelLockSnapshotsCount,

    customCommandsTotal,
    customCommandsServers,
    ccmdManagersCount,

    autoVcStatusServers,
    customVcStatusesCount,

    adelChannelsCount,
    adelUsersCount,

    ignoredChannelsCount,
    ignoredCategoriesCount,

    appsServers,
    appsActive,

    antiGhostPingServers,
    pingAlertBlockedUsers,

    moveProtectedTotal,
    vcProtectedTotal,
    activeVcDragsCount,

    accentManagerRoles,
    youtubeNotifierFeeds,
    botCommandsRun,
    exploitTaintsCount,
    massRolesCount,

    timeMachineSnapshotsCount,
    incidentReportsCount,
    staffPulseTrackedUsers,
    pendingDualKeyCount,
    burnRoomsActive,
    gatekeeperServers,
    anomalySentryServers,
    dualKeyServers,
    honeypotCanaries
  };
}

/**
 * Formats full structured breakdown of all backed-up bot data.
 */
export function formatDatabaseMetrics(m, options = {}) {
  const { reason, timestamp, sizeKb, prefixText, channelId, fileName } = options;

  let text = '';
  if (prefixText) text += `${prefixText}\n\n`;
  if (channelId) text += `> -# **__Backup Channel:__** ${formatChannelLink(channelId)}\n\n`;
  if (fileName) text += `> -# **__Restored Snapshot:__** \`${fileName}\`\n\n`;

  text +=
    `-# **__Servers & Core Configs:__**\n` +
    `> -# Guilds: \`${m.guilds}\` | Prefixes: \`${m.customPrefixes}\` | Auto-Nicks: \`${m.autoNicks}\` | Colors: \`${m.accentColors}\` (${m.accentManagerRoles || 0}m) | Dashboards: \`${m.dashboardChannels}\` | 2FA: \`${m.twoFactorServers || 0}\`\n` +
    `> -# Cmds: \`Custom: ${m.customCommandsTotal || 0} (${m.customCommandsServers || 0}g) | AR: ${m.autoRepliesCount || 0} | Triggers: ${m.triggersOnlyCount || 0} (${m.triggersGuilds || 0}g) | Ignored: ${m.ignoredChannelsCount || 0} chs | Execs: ${m.botCommandsRun || 0}\`\n` +
    `> -# Setups: \`Welcome: ${m.welcomeActive} chs | Leave: ${m.leaveActive} chs | Stats: ${m.serverStats || 0} | Verify: ${m.verification} | RR: ${m.reactionRoles} (${m.reactionRolesMappingsCount || 0}) | Chess: ${m.chessEnginesCount || 0} | Stock: ${m.stockChannels || 0} | Quotes: ${m.quoteChannels} | Rate: ${m.rateChannels || 0} | Media: ${m.mediaChannels || 0}\`\n\n` +

    `-# **__Security, Anti-Nuke & AutoMod:__**\n` +
    `> -# Defense: \`Shields: ${m.securityServers} armed | Honeypots: ${m.honeypotCanaries || m.honeypots || 0} | Raid: ${m.raidModeServers} | GhostPing: ${m.antiGhostPingServers || 0} | Unbypassable: ${m.unbypassableRolesCount || 0}, FW: ${m.firewallRolesCount || 0}\`\n` +
    `> -# Incidents & Gates: \`Incidents: ${m.incidentReportsCount || m.securityLiveTotal || 0} | Panic: ${m.panicHistoryTotal || 0} | Locks: ${m.channelLockSnapshotsCount || 0} ch/${m.lockdownSnapshots || 0}t | Time-Machine: ${m.timeMachineSnapshotsCount || 0} | Entry: ${m.entryActive || 0}/${m.entryServers || 0}g\`\n` +
    `> -# AutoMod & WL: \`AutoMod: ${m.automodServers} | WF: ${m.wordFilterServers} (${m.blacklistedWordsCount}w) | ExtraOwners: ${m.extraOwners} (${m.extraOwnersTotal}u) | WL Roles: ${m.whitelistedRoles}, Users: ${m.whitelistedUsers}, Bots: ${m.botWhitelist} | GBan: ${m.botBlacklistUsers} | Warn/TB: ${m.warnings}/${m.tempBans} | Quar: ${m.quarantines}\`\n\n` +

    `-# **__Economy, Coins, XP & Community:__**\n` +
    `> -# Economy & Coins: \`Ledgers: ${m.economyUsers || 0} users | Available Coins: ${(m.economyCoinsTotal || 0).toLocaleString()} coins | Shop: ${m.shopItemsCount || 0} items (${m.shopGuilds || 0}g) | Minigames: ${m.minigamesUsers || 0} (${m.minigamesWagered || 0} chips)\`\n` +
    `> -# Engagement: \`XP: ${m.xpSystems}g (${m.xpUsers}u) | Counting: ${m.countingActive || 0} chs (Peak: ${m.countingPeakRecord || 0}) | Tickets: ${m.ticketSetups || 0} (${m.ticketsActive || 0}/${m.ticketsTotalCreated || 0}) | Giveaways: ${m.giveaways} | Sticky: ${m.stickyChannels || 0} | RSS/YT: ${m.newsFeedsCount || 0}/${m.youtubeNotifierFeeds || 0} | Music VCs: ${m.musicChannels || 0}\`\n\n` +

    `-# **__Voice, Logs, NP & Ptero Persistence:__**\n` +
    `> -# Voice Grid: \`Home: ${m.homeVc} | JTC: ${m.jtc} (${m.jtcChannels} temp) | AutoVC: ${m.autoVcStatusServers || 0} | VC/Move Protect: ${m.vcProtectedTotal || 0}/${m.moveProtectedTotal || 0} | Auto-TTS: ${m.autoTtsChannels || 0} VCs (${m.ttsUsers || 0}u)\`\n` +
    `> -# Admin & Storage: \`ServerLogs: ${m.serverLogsCount} | ModLogs: ${m.logChannelsCount} | NP: ${m.npUsers}u/${m.npServers}s (${m.npManagers}m) | AI: ${m.aiModeServers || 0}g (${m.aiDedicatedChannels || 0}ch) | Storage: Ptero + Discord DB Backups\`\n`;

  if (sizeKb !== undefined) text += `> -# **__Snapshot Size:__** \`${sizeKb} KB\`\n`;
  if (timestamp) {
    const tsSec = Math.floor(timestamp / 1000);
    text += `> -# **__Timestamp:__** <t:${tsSec}:F> (<t:${tsSec}:R>)\n`;
  }
  if (reason) text += `> -# **__Trigger Event:__** \`${reason}\`\n`;

  return text.trim();
}

/**
 * Resolves the Discord channel designated for database cloud backups.
 */
export async function getBackupChannel(client) {
  if (!client) return null;

  // 1. Check environment variable
  const envChannelId = process.env.DB_BACKUP_CHANNEL_ID || process.env.BACKUP_CHANNEL_ID;
  if (envChannelId) {
    const ch = client.channels.cache.get(envChannelId) || await client.channels.fetch(envChannelId).catch(() => null);
    if (ch && ch.isTextBased()) return ch;
  }

  // 2. Check database cached channel ID
  const dbChannelId = db.cache.dbBackupChannelId;
  if (dbChannelId) {
    const ch = client.channels.cache.get(dbChannelId) || await client.channels.fetch(dbChannelId).catch(() => null);
    if (ch && ch.isTextBased()) return ch;
  }

  // 3. Search across guilds for existing 'athena-db-backups' channel
  for (const guild of client.guilds.cache.values()) {
    const ch = guild.channels.cache.find(c => c.name === 'athena-db-backups' && c.isTextBased());
    if (ch) {
      db.cache.dbBackupChannelId = ch.id;
      db.flushSync?.() || db.save();
      return ch;
    }
  }

  // 4. Search across guilds for channel with backup topic signature
  for (const guild of client.guilds.cache.values()) {
    const ch = guild.channels.cache.find(c => c.topic && (c.topic.includes('athena-db-backups') || c.topic.includes('database cloud snapshots')) && c.isTextBased());
    if (ch) {
      db.cache.dbBackupChannelId = ch.id;
      db.flushSync?.() || db.save();
      return ch;
    }
  }

  // 5. Search for any channel whose name includes 'backup' or 'db' containing previous athena_db backups
  for (const guild of client.guilds.cache.values()) {
    const candidateChannels = guild.channels.cache.filter(c => 
      c.isTextBased() && 
      (c.name.includes('backup') || c.name.includes('db') || c.name.includes('snapshot'))
    );
    for (const ch of candidateChannels.values()) {
      try {
        const msgs = await fetchBackupMessagesUnified(client, ch, 10);
        if (msgs && msgs.some(m => extractMessageFiles(m).some(a => a.name?.startsWith('athena_db_')))) {
          db.cache.dbBackupChannelId = ch.id;
          db.flushSync?.() || db.save();
          console.log(chalk.cyan(`[CloudSync] Discovered previous cloud backup channel #${ch.name} in ${guild.name} (${ch.id})`));
          return ch;
        }
      } catch {}
    }
  }

  // 6. Auto-create private backup channel in first available guild where bot has Administrator
  for (const guild of client.guilds.cache.values()) {
    const me = guild.members.me;
    if (me && me.permissions.has(PermissionFlagsBits.Administrator)) {
      try {
        const newCh = await guild.channels.create({
          name: 'athena-db-backups',
          type: ChannelType.GuildText,
          topic: 'Encrypted automated database cloud snapshots - Athena Prime [athena-db-backups]',
          permissionOverwrites: [
            {
              id: guild.roles.everyone.id,
              deny: [PermissionFlagsBits.ViewChannel]
            },
            {
              id: me.id,
              allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.AttachFiles, PermissionFlagsBits.ReadMessageHistory]
            }
          ]
        });
        if (newCh) {
          db.cache.dbBackupChannelId = newCh.id;
          db.flushSync?.() || db.save();
          console.log(chalk.green(`[CloudSync] Auto-created private cloud backup channel in ${guild.name} (${newCh.id})`));
          return newCh;
        }
      } catch {}
    }
  }

  return null;
}

/**
 * Captures rolling infrastructure and database configuration snapshots for all servers.
 * Buffers up to 100 snapshots per server, tracking exact timestamp, channels, roles,
 * and full server configurations (Welcome, Leave, Autoroles, Automod, Logs).
 */
export function captureAllServerSnapshots(client, reason = 'Periodic (20m)') {
  if (!client || !client.guilds?.cache) return 0;
  let count = 0;
  const timestamp = Date.now();

  for (const guild of client.guilds.cache.values()) {
    try {
      // 1. Roles snapshot (excluding @everyone and managed/bot integration roles)
      const roles = [];
      for (const r of guild.roles.cache.values()) {
        if (r.id === guild.id || r.managed) continue;
        roles.push({
          id: r.id,
          name: r.name,
          color: r.color,
          hoist: r.hoist,
          position: r.position,
          rawPosition: r.rawPosition,
          permissions: r.permissions.bitfield.toString(),
          mentionable: r.mentionable,
          unicodeEmoji: r.unicodeEmoji || null
        });
      }

      // 2. Channels and categories snapshot with permission overwrites
      const channels = [];
      const categories = [];
      for (const ch of guild.channels.cache.values()) {
        const overwrites = ch.permissionOverwrites?.cache
          ? ch.permissionOverwrites.cache.map(o => ({
              id: o.id,
              type: o.type,
              allow: o.allow?.bitfield ? o.allow.bitfield.toString() : '0',
              deny: o.deny?.bitfield ? o.deny.bitfield.toString() : '0'
            }))
          : [];

        if (ch.type === ChannelType.GuildCategory) {
          categories.push({
            id: ch.id,
            name: ch.name,
            position: ch.position,
            permissionOverwrites: overwrites
          });
        } else {
          channels.push({
            id: ch.id,
            name: ch.name,
            type: ch.type,
            position: ch.position,
            topic: ch.topic || null,
            nsfw: ch.nsfw || false,
            rateLimitPerUser: ch.rateLimitPerUser || 0,
            bitrate: ch.bitrate || null,
            userLimit: ch.userLimit || null,
            parentName: ch.parent?.name || null,
            parentId: ch.parentId || null,
            permissionOverwrites: overwrites
          });
        }
      }

      // 3. Complete database configurations snapshot
      const guildConfig = db.cache.guilds?.[guild.id] || null;
      const welcome = db.cache.welcome?.[guild.id] || null;
      const leave = db.cache.leave?.[guild.id] || null;
      const autoroles = db.cache.autoroles?.[guild.id] || null;
      const customCommands = db.cache.customCommands?.[guild.id] || null;
      const ticketPanels = db.cache.ticketPanels?.[guild.id] || null;
      const counting = db.cache.counting?.[guild.id] || null;

      db.saveServerSnapshot(guild.id, {
        id: `snap_${guild.id}_${timestamp}`,
        guildName: guild.name,
        timestamp,
        reason,
        channelsCount: channels.length + categories.length,
        rolesCount: roles.length,
        data: {
          channels,
          categories,
          roles,
          guildConfig,
          welcome,
          leave,
          autoroles,
          customCommands,
          ticketPanels,
          counting
        }
      }, 10);

      count++;
    } catch (e) {
      console.warn(`[CloudSync] Snapshot failed for ${guild.name} (${guild.id}):`, e.message);
    }
  }

  return count;
}

/**
 * Extracts all attached files from BOTH legacy `message.attachments` AND Components V2 `type: 13` File components.
 * In Discord API v10, CV2 messages (`flags: IsComponentsV2`) store uploaded files inside `components` (`type: 13`),
 * leaving `message.attachments` empty!
 */
export function extractMessageFiles(msg) {
  const results = [];
  const seenUrls = new Set();

  const pushFile = (url, name = '', size = 0) => {
    if (!url || typeof url !== 'string') return;
    const cleanUrl = url.split('?')[0];
    const resolvedName = name || cleanUrl.split('/').pop() || 'file.bin';
    if (seenUrls.has(cleanUrl)) return;
    seenUrls.add(cleanUrl);
    results.push({ url, name: resolvedName, size: Number(size) || 0 });
  };

  if (msg?.attachments) {
    const attIter = typeof msg.attachments.values === 'function'
      ? [...msg.attachments.values()]
      : (Array.isArray(msg.attachments) ? msg.attachments : []);
    for (const a of attIter) {
      if (a?.url) pushFile(a.url, a.name || a.filename, a.size);
    }
  }

  const walkComponents = (node) => {
    if (!node) return;
    if (Array.isArray(node)) {
      for (const child of node) walkComponents(child);
      return;
    }
    if (typeof node === 'object') {
      const raw = (typeof node.toJSON === 'function')
        ? (() => { try { return node.toJSON(); } catch { return null; } })()
        : null;
      const data = (raw && typeof raw === 'object')
        ? raw
        : (node.data && typeof node.data === 'object' ? node.data : node);
      const compType = data?.type ?? node?.type;
      const fileUrl =
        data?.file?.url ||
        data?.file?.data?.url ||
        node?.file?.url ||
        node?.file?.data?.url ||
        data?.url ||
        node?.url ||
        '';

      if (compType === 13 && fileUrl) {
        const sizeVal = data?.size ?? data?.file?.size ?? node?.size ?? node?.data?.size ?? 0;
        const nameVal = data?.name ?? data?.file?.name ?? node?.name ?? node?.data?.name ?? '';
        pushFile(fileUrl, nameVal, sizeVal);
      }

      if (Array.isArray(data?.components)) walkComponents(data.components);
      if (Array.isArray(node?.components) && node.components !== data?.components) walkComponents(node.components);
    }
  };
  walkComponents(msg?.components);

  return results;
}

/**
 * Extracts all displayable text from legacy content/embeds AND CV2 `type: 10` TextDisplay components.
 */
export function extractMessageText(msg) {
  const parts = [];
  if (msg?.content) parts.push(msg.content);
  if (Array.isArray(msg?.embeds)) {
    for (const e of msg.embeds) {
      if (e?.title) parts.push(e.title);
      if (e?.description) parts.push(e.description);
    }
  }
  const walkText = (node) => {
    if (!node) return;
    if (Array.isArray(node)) {
      for (const child of node) walkText(child);
      return;
    }
    if (typeof node === 'object') {
      const raw = (typeof node.toJSON === 'function')
        ? (() => { try { return node.toJSON(); } catch { return null; } })()
        : null;
      const data = (raw && typeof raw === 'object')
        ? raw
        : (node.data && typeof node.data === 'object' ? node.data : node);
      const compType = data?.type ?? node?.type;
      if (compType === 10 && (data?.content || node?.content)) {
        parts.push(data?.content || node?.content);
      }
      if (Array.isArray(data?.components)) walkText(data.components);
      if (Array.isArray(node?.components) && node.components !== data?.components) walkText(node.components);
    }
  };
  walkText(msg?.components);
  return parts.join('\n');
}

function normalizeRestMessage(raw) {
  if (!raw || typeof raw !== 'object') return raw;
  const tsMs = raw.createdTimestamp || (raw.timestamp ? Date.parse(raw.timestamp) : 0) || 0;
  return {
    ...raw,
    createdTimestamp: tsMs
  };
}

/**
 * Fetches channel messages via raw Discord REST API first (preserving all CV2 File/Container fields
 * regardless of discord.js wrapper version), falling back cleanly to `channel.messages.fetch`.
 */
export async function fetchBackupMessagesUnified(client, channel, limit = 100) {
  if (!channel) return [];
  const safeLimit = Math.max(1, Math.min(100, Number(limit) || 100));

  if (client?.rest && typeof client.rest.get === 'function' && channel.id) {
    try {
      const rawList = await client.rest.get(Routes.channelMessages(channel.id), {
        query: new URLSearchParams({ limit: String(safeLimit) })
      });
      if (Array.isArray(rawList)) {
        return rawList.map(normalizeRestMessage);
      }
    } catch {}
  }

  if (channel?.messages && typeof channel.messages.fetch === 'function') {
    const fetched = await channel.messages.fetch({ limit: safeLimit }).catch(() => null);
    if (fetched) {
      return typeof fetched.values === 'function'
        ? [...fetched.values()]
        : (Array.isArray(fetched) ? fetched : []);
    }
  }

  return [];
}

/**
 * Fetches a single message via raw REST API first with `channel.messages.fetch(id)` fallback.
 */
export async function fetchSingleBackupMessageUnified(client, channel, messageId) {
  if (!channel || !messageId) return null;
  if (client?.rest && typeof client.rest.get === 'function' && channel.id) {
    try {
      const raw = await client.rest.get(Routes.channelMessage(channel.id, String(messageId)));
      if (raw && raw.id) return normalizeRestMessage(raw);
    } catch {}
  }
  if (channel?.messages && typeof channel.messages.fetch === 'function') {
    return await channel.messages.fetch(String(messageId)).catch(() => null);
  }
  return null;
}

export function parseBackupMessageStats(msg) {
  const txt = extractMessageText(msg);
  const files = extractMessageFiles(msg);
  const dbFile = files.find(f => f.name?.endsWith('.json') || f.name?.endsWith('.json.gz') || f.name?.endsWith('.gz')) || null;

  const guilds = Number(txt.match(/Guilds:\s*`?(\d+)`?/i)?.[1] || 0);
  const shields = Number(txt.match(/Shields:\s*`?(\d+)/i)?.[1] || 0);
  const welcome = Number(txt.match(/Welcome:\s*`?(\d+)/i)?.[1] || 0);
  const leave = Number(txt.match(/Leave:\s*`?(\d+)/i)?.[1] || 0);
  const compressedKb = Number(txt.match(/(\d+(?:\.\d+)?)\s*KB\s+compressed/i)?.[1] || 0);
  const sizeBytes = dbFile?.size || (compressedKb > 0 ? Math.round(compressedKb * 1024) : 0);

  // Weighted health score prioritizes armed security shields, welcome/leave configs, guilds, and payload size
  const score = (guilds * 10) + (shields * 250) + (welcome * 220) + (leave * 200) + Math.round(sizeBytes / 4096);
  return { msg, dbFile, files, guilds, shields, welcome, leave, sizeBytes, score };
}

export function hasCloudRegression(cloudStats, localMetrics, localBytes = 0) {
  if (!cloudStats || !localMetrics) return false;
  const localScore =
    (localMetrics.guilds * 10) +
    (localMetrics.securityServers * 250) +
    (localMetrics.welcomeActive * 220) +
    (localMetrics.leaveActive * 200) +
    Math.round((Number(localBytes) || 0) / 4096);

  return Boolean(
    (cloudStats.guilds >= localMetrics.guilds + 5) ||
    (cloudStats.shields >= localMetrics.securityServers + 3) ||
    (cloudStats.welcome >= localMetrics.welcomeActive + 3) ||
    (cloudStats.leave >= localMetrics.leaveActive + 2) ||
    (cloudStats.shields > localMetrics.securityServers && cloudStats.welcome > localMetrics.welcomeActive && cloudStats.score >= Math.round(localScore * 1.08))
  );
}

function mergeAdditiveRecoveryState(restoredParsed, liveCurrent) {
  if (!liveCurrent || typeof liveCurrent !== 'object') return restoredParsed;
  const merged = restoredParsed;

  // Preserve guilds created purely after the restored snapshot that do not exist in restored
  if (liveCurrent.guilds && typeof liveCurrent.guilds === 'object') {
    if (!merged.guilds) merged.guilds = {};
    for (const [gid, cfg] of Object.entries(liveCurrent.guilds)) {
      if (!merged.guilds[gid] && cfg && typeof cfg === 'object') {
        merged.guilds[gid] = JSON.parse(JSON.stringify(cfg));
      }
    }
  }

  // Merge missing setups/ownership registries from current if restored didn't have them
  for (const key of ['welcome', 'leave']) {
    if (liveCurrent[key] && typeof liveCurrent[key] === 'object') {
      if (!merged[key]) merged[key] = {};
      for (const [gid, val] of Object.entries(liveCurrent[key])) {
        if (!merged[key][gid] && val && (val.channelId || val.enabled)) {
          merged[key][gid] = JSON.parse(JSON.stringify(val));
        }
      }
    }
  }

  for (const mapKey of ['extraOwners', 'triggers', 'xpSystems', 'introConfigs', 'intros']) {
    if (liveCurrent[mapKey] && typeof liveCurrent[mapKey] === 'object') {
      if (!merged[mapKey]) merged[mapKey] = {};
      for (const [gid, val] of Object.entries(liveCurrent[mapKey])) {
        if (!merged[mapKey][gid] && val) {
          merged[mapKey][gid] = JSON.parse(JSON.stringify(val));
        }
      }
    }
  }

  // Merge user economy balances safely: retain richer wallets/banks & newly active players
  if (liveCurrent.economy && typeof liveCurrent.economy === 'object') {
    if (!merged.economy) merged.economy = {};
    for (const [gid, users] of Object.entries(liveCurrent.economy)) {
      if (!users || typeof users !== 'object') continue;
      if (!merged.economy[gid]) {
        merged.economy[gid] = JSON.parse(JSON.stringify(users));
        continue;
      }
      for (const [uid, uCur] of Object.entries(users)) {
        const uRes = merged.economy[gid][uid];
        if (!uRes) {
          merged.economy[gid][uid] = JSON.parse(JSON.stringify(uCur));
        } else {
          const curTotal = (Number(uCur?.wallet) || 0) + (Number(uCur?.bank) || 0);
          const resTotal = (Number(uRes?.wallet) || 0) + (Number(uRes?.bank) || 0);
          if (curTotal > resTotal) {
            uRes.wallet = Number(uCur.wallet) || 0;
            uRes.bank = Number(uCur.bank) || 0;
          }
        }
      }
    }
  }

  // Merge higher counting records
  if (liveCurrent.counting && typeof liveCurrent.counting === 'object') {
    if (!merged.counting) merged.counting = {};
    for (const [gid, cCur] of Object.entries(liveCurrent.counting)) {
      const cRes = merged.counting[gid];
      if (!cRes) merged.counting[gid] = JSON.parse(JSON.stringify(cCur));
      else if ((Number(cCur?.count) || 0) > (Number(cRes?.count) || 0)) {
        cRes.count = cCur.count;
        cRes.lastUserId = cCur.lastUserId || cRes.lastUserId;
        if ((Number(cCur?.highest) || 0) > (Number(cRes?.highest) || 0)) cRes.highest = cCur.highest;
      }
    }
  }

  // Preserve zoo profiles created on live if absent in restored
  if (liveCurrent.zoo && typeof liveCurrent.zoo === 'object') {
    if (!merged.zoo) merged.zoo = {};
    for (const [gid, users] of Object.entries(liveCurrent.zoo)) {
      if (!users || typeof users !== 'object') continue;
      if (!merged.zoo[gid]) {
        merged.zoo[gid] = JSON.parse(JSON.stringify(users));
        continue;
      }
      for (const [uid, zCur] of Object.entries(users)) {
        if (!merged.zoo[gid][uid] && zCur) {
          merged.zoo[gid][uid] = JSON.parse(JSON.stringify(zCur));
        }
      }
    }
  }

  return merged;
}

/**
 * Creates and uploads a complete cloud backup to Discord.
 */
export async function createCloudBackup(client, reason = 'Automated Schedule') {
  if (isBackingUp) return { success: false, reason: 'Backup already in progress' };
  isBackingUp = true;

  try {
    // 0. Automatically capture rolling 10-snapshot states for all servers before saving
    if (client) {
      captureAllServerSnapshots(client, reason);
    }

    // Prune excessive snapshots to keep database lean and prevent Discord 40005 and MongoDB quota errors
    try {
      db.pruneSnapshots(10);
    } catch {}

    // 1. Flush any pending memory changes to Ptero disk synchronously + rotate local Ptero backup snapshots
    db.flushSync();
    await db.createLocalSnapshot?.().catch(() => null);

    // 2. Checkpoint SQLite WAL mode so all pending transactions are written to stats.db
    statsDB.checkpoint();

    if (!fs.existsSync(DB_FILE)) {
      return { success: false, reason: 'db.json does not exist' };
    }

    const channel = await getBackupChannel(client);
    if (!channel) {
      return { success: false, reason: 'No backup channel configured or accessible' };
    }

    const timestamp = Date.now();
    const rawDbBuffer = await fs.promises.readFile(DB_FILE);
    const compressedDbBuffer = await gzipAsync(rawDbBuffer);
    const dbFileName = `athena_db_${timestamp}.json.gz`;
    const dbAttachment = new AttachmentBuilder(compressedDbBuffer, { name: dbFileName });
    const files = [dbAttachment];
    const extraStatsFiles = [];

    if (fs.existsSync(STATS_FILE)) {
      try {
        const rawStats = await fs.promises.readFile(STATS_FILE);
        if (rawStats.length > 0) {
          const compressedStats = await gzipAsync(rawStats);
          const statsFileName = `stats_${timestamp}.db.gz`;
          const statsAtt = new AttachmentBuilder(compressedStats, { name: statsFileName });
          if ((compressedDbBuffer.length + compressedStats.length) <= 9.2 * 1024 * 1024) {
            files.push(statsAtt);
          } else {
            extraStatsFiles.push(statsAtt);
          }
        }
      } catch {}
    }

    const rawSizeKb = (rawDbBuffer.length / 1024).toFixed(1);
    const compressedSizeKb = (compressedDbBuffer.length / 1024).toFixed(1);
    const m = getDatabaseMetrics(client);

    // Inspect existing backups in channel to detect mass shrinkage / prevent pruning good anchors
    let recentChannelMsgs = [];
    let isRegressedBackup = false;
    let bestExistingAnchorId = null;
    try {
      recentChannelMsgs = await fetchBackupMessagesUnified(client, channel, 100);
      if (Array.isArray(recentChannelMsgs) && recentChannelMsgs.length > 0) {
        const parsedStats = recentChannelMsgs
          .map(msg => parseBackupMessageStats(msg))
          .filter(s => s.dbFile);
        if (parsedStats.length > 0) {
          parsedStats.sort((a, b) => b.score - a.score);
          const bestAnchor = parsedStats[0];
          bestExistingAnchorId = bestAnchor.msg.id;
          if (hasCloudRegression(bestAnchor, m, rawDbBuffer.length)) {
            isRegressedBackup = true;
            console.warn(chalk.yellow(`[CloudSync] Regression shield active: current (${m.guilds}g/${m.securityServers}s/${m.welcomeActive}w/${m.leaveActive}l) < channel best (${bestAnchor.guilds}g/${bestAnchor.shields}s/${bestAnchor.welcome}w/${bestAnchor.leave}l). Skipping backup overwrite/pruning.`));
            return { success: false, skipped: true, reason: 'Regression shield protected existing healthy cloud backups' };
          }
        }
      }
    } catch {}

    let formattedText = formatDatabaseMetrics(m, {
      prefixText: `Automated persistent cloud snapshot stored (${compressedSizeKb} KB compressed / ${rawSizeKb} KB raw).`,
      sizeKb: compressedSizeKb,
      timestamp,
      reason
    });
    if (formattedText.length > 3500) {
      formattedText = formattedText.slice(0, 3450) + '\n> -# **__[Snapshot manifest trimmed cleanly to preserve file components]__**';
    }

    const cv2Payload = cv2.info(
      `Database Cloud Backup | <a:03_tick_circle:1565665642084827206>`,
      formattedText,
      [],
      'Athena Bulletproof Defense Matrix • V1.0.0',
      0x5865F2
    );
    const mainContainer = cv2Payload?.components?.[0];
    if (mainContainer && Array.isArray(mainContainer.components)) {
      const fileComps = files.map((f) => ({
        type: 13,
        file: { url: `attachment://${f.name}` }
      }));
      const insertAt = Math.max(1, mainContainer.components.length - 2);
      mainContainer.components.splice(insertAt, 0, { type: 14, divider: true }, ...fileComps);
    }
    const sentMsg = await channel.send({ ...cv2Payload, files });
    if (extraStatsFiles.length > 0) {
      const statsPayload = cv2.info(
        `Database Stats Snapshot | <a:03_tick_circle:1565665642084827206>`,
        `-# Compressed SQLite telemetry database (\`stats.db.gz\`) paired with backup \`${timestamp}\`.`,
        [],
        'Athena Bulletproof Defense Matrix • V1.0.0',
        0x5865F2
      );
      if (statsPayload?.components?.[0]?.components) {
        statsPayload.components[0].components.splice(
          Math.max(1, statsPayload.components[0].components.length - 2),
          0,
          { type: 14, divider: true },
          ...extraStatsFiles.map((f) => ({ type: 13, file: { url: `attachment://${f.name}` } }))
        );
      }
      await channel.send({ ...statsPayload, files: extraStatsFiles }).catch(() => null);
    }

    // Save metadata
    db.cache.lastCloudBackup = timestamp;
    db.cache.lastCloudBackupMsgId = sentMsg?.id || null;
    db.save();

    // Rotate and prune old backup messages (keep latest 30 AND always keep the top healthy Gold Anchor untouched)
    if (!isRegressedBackup) {
      try {
        const messages = await fetchBackupMessagesUnified(client, channel, 100).catch(() => recentChannelMsgs);
        if (Array.isArray(messages) && messages.length > 0) {
          const botBackupMsgs = messages
            .filter(msg => msg?.author?.id === client.user?.id)
            .sort((a, b) => (b.createdTimestamp || 0) - (a.createdTimestamp || 0));
          const toDelete = botBackupMsgs.slice(30).filter(msg => msg.id !== bestExistingAnchorId && !msg.pinned);
          for (const msg of toDelete) {
            if (typeof msg.delete === 'function') {
              await msg.delete().catch(() => null);
            } else if (client?.rest?.delete) {
              await client.rest.delete(Routes.channelMessage(channel.id, msg.id)).catch(() => null);
            } else {
              await channel.messages?.delete?.(msg.id).catch(() => null);
            }
          }
        }
      } catch {}
    }

    console.log(chalk.cyan(`[CloudSync] Cloud backup saved to Discord channel #${channel.name} (${compressedSizeKb} KB compressed / ${rawSizeKb} KB raw, ${m.guilds} guilds)`));
    return { success: true, timestamp, messageId: sentMsg?.id, channelId: channel.id };
  } catch (err) {
    console.error(chalk.red('[CloudSync] Failed to create cloud backup:'), err);
    return { success: false, error: err.message };
  } finally {
    isBackingUp = false;
  }
}

/**
 * Downloads and restores the best/latest snapshot directly from the Discord cloud backup channel.
 * Supports BOTH legacy attachments AND Components V2 Type 13 File components.
 */
export async function restoreFromCloud(client, target = null, options = {}) {
  const channel = await getBackupChannel(client);
  if (!channel) {
    return { success: false, reason: 'No cloud backup channel found or configured.' };
  }

  const messages = await fetchBackupMessagesUnified(client, channel, 100);
  if (!messages || messages.length === 0) {
    return { success: false, reason: 'Backup channel has no messages.' };
  }

  // Extract backups from BOTH m.attachments AND CV2 Type 13 m.components (via raw REST + DJS fallback)
  const backupStats = messages
    .map(m => parseBackupMessageStats(m))
    .filter(s => Boolean(s.dbFile))
    .sort((a, b) => (b.msg.createdTimestamp || 0) - (a.msg.createdTimestamp || 0));

  if (!backupStats || backupStats.length === 0) {
    return { success: false, reason: 'No database backup attachment found in recent channel messages.' };
  }

  let selected = null;
  if (target) {
    const rawTarget = String(target).trim();
    const linkMatch = rawTarget.match(/\/(\d{17,20})$/);
    const targetId = linkMatch ? linkMatch[1] : (rawTarget.match(/^\d{17,20}$/) ? rawTarget : null);

    if (targetId) {
      selected = backupStats.find(s => s.msg.id === targetId);
      if (!selected) {
        const fetched = await fetchSingleBackupMessageUnified(client, channel, targetId);
        if (fetched) selected = parseBackupMessageStats(fetched);
      }
    } else if (/^\d+$/.test(rawTarget)) {
      const idx = parseInt(rawTarget, 10) - 1;
      if (idx >= 0 && idx < backupStats.length) selected = backupStats[idx];
    } else if (rawTarget === 'previous' || rawTarget === 'prev' || rawTarget === 'older' || rawTarget === 'last') {
      selected = backupStats[1] || backupStats[0];
    }
  }

  if (!selected || !selected.dbFile) {
    // Smart auto-selection: compute peak richness score across channel and pick newest message >= 85% of peak!
    const maxScore = Math.max(...backupStats.map(s => s.score));
    const minAcceptable = Math.floor(maxScore * 0.85);
    selected = backupStats.find(s => s.score >= minAcceptable) || backupStats[0];
  }

  const backupMsg = selected.msg;
  const attachment = selected.dbFile;
  if (!attachment) {
    return { success: false, reason: 'Database attachment missing from target backup message.' };
  }

  console.log(chalk.cyan(`[CloudSync] Downloading cloud backup ${attachment.name} (${(attachment.size / 1024).toFixed(1)} KB, ${selected.guilds}g/${selected.shields}s/${selected.welcome}w)...`));

  const response = await fetch(attachment.url);
  if (!response.ok) {
    throw new Error(`Download failed HTTP ${response.status}`);
  }

  const arrayBuffer = await response.arrayBuffer();
  let text;
  if (attachment.name.endsWith('.gz') || attachment.url.includes('.gz')) {
    text = zlib.gunzipSync(Buffer.from(arrayBuffer)).toString('utf8');
  } else {
    text = Buffer.from(arrayBuffer).toString('utf8');
  }
  let parsed = JSON.parse(text);

  if (!parsed || typeof parsed !== 'object' || !parsed.guilds) {
    throw new Error('Downloaded backup file has invalid schema (missing guilds).');
  }

  if (options.mergeFromCurrent && db.cache && typeof db.cache === 'object') {
    parsed = mergeAdditiveRecoveryState(parsed, db.cache);
  }

  // Keep a safety copy of whatever local file existed
  if (fs.existsSync(DB_FILE)) {
    try {
      await fs.promises.copyFile(DB_FILE, path.join(BACKUPS_DIR, `pre_restore_${Date.now()}.json`));
    } catch {}
  }

  // Write restored database to disk atomically (compact JSON to avoid bloat)
  const tmpRestore = `${DB_FILE}.restore.${process.pid}.tmp`;
  await fs.promises.writeFile(tmpRestore, JSON.stringify(parsed), 'utf8');
  try {
    await fs.promises.rename(tmpRestore, DB_FILE);
  } catch {
    await fs.promises.writeFile(DB_FILE, JSON.stringify(parsed), 'utf8');
  }

  // Also restore stats.db if attached (supports both legacy attachments and CV2 Type 13!)
  const statsAtt = selected.files.find(a => a.name?.endsWith('.db') || a.name?.endsWith('.db.gz'));
  if (statsAtt && !options.skipStatsRestore) {
    try {
      const statsRes = await fetch(statsAtt.url);
      if (statsRes.ok) {
        let statsBuffer = Buffer.from(await statsRes.arrayBuffer());
        if (statsAtt.name.endsWith('.gz')) {
          statsBuffer = await gunzipAsync(statsBuffer);
        }
        statsDB.close();
        const walFile = path.join(DATA_DIR, 'stats.db-wal');
        const shmFile = path.join(DATA_DIR, 'stats.db-shm');
        if (fs.existsSync(walFile)) { try { await fs.promises.unlink(walFile); } catch {} }
        if (fs.existsSync(shmFile)) { try { await fs.promises.unlink(shmFile); } catch {} }
        await fs.promises.writeFile(STATS_FILE, statsBuffer);
        statsDB.reopen();
        console.log(chalk.cyan('[CloudSync] Restored stats.db from cloud backup.'));
      }
    } catch (e) {
      console.warn('[CloudSync] Could not restore stats.db:', e.message);
    }
  }

  // Hot-reload in-memory database + rotate healthy Ptero snapshot immediately
  db.load();
  await db.createLocalSnapshot?.().catch(() => null);

  const m = getDatabaseMetrics(client);
  return {
    success: true,
    fileName: attachment.name,
    timestamp: backupMsg.createdTimestamp,
    metrics: m
  };
}

/**
 * Checks on boot whether local DB is empty OR suffered a mass regression vs Discord #athena-db-backups.
 * Automatically restores/merges the richest verified snapshot before services start!
 */
export async function checkAndAutoRestore(client) {
  try {
    const guildCount = Object.keys(db.cache.guilds || {}).length;
    const localMetrics = getDatabaseMetrics(client);
    const forceRestore = process.env.FORCE_DB_RESTORE === 'true';

    // Fast path: when local DB is already populated on boot (e.g., 20+ guilds, healthy security/welcome),
    // verify Discord #athena-db-backups asynchronously in background so startup never blocks on REST scans.
    if (guildCount >= 20 && !forceRestore) {
      setTimeout(async () => {
        try {
          const channel = await getBackupChannel(client).catch(() => null);
          if (!channel) return;
          const msgs = await fetchBackupMessagesUnified(client, channel, 40);
          if (!Array.isArray(msgs) || msgs.length === 0) return;
          const list = msgs.map(m => parseBackupMessageStats(m)).filter(s => Boolean(s.dbFile)).sort((a, b) => b.score - a.score);
          const bestCloud = list[0];
          if (!bestCloud) return;
          let localBytes = 0;
          try { if (fs.existsSync(DB_FILE)) localBytes = fs.statSync(DB_FILE).size || 0; } catch {}
          if (hasCloudRegression(bestCloud, getDatabaseMetrics(client), localBytes)) {
            console.warn(chalk.yellow('[CloudSync] Background regression check detected shrunk local DB; auto-healing...'));
            await restoreFromCloud(client, bestCloud?.msg?.id || null, { mergeFromCurrent: true, skipStatsRestore: true });
          }
        } catch {}
      }, 8000).unref?.();
      return { restored: false, foundCloudBackup: true, deferredCheck: true, reason: 'Database already populated; background cloud check queued' };
    }

    // Inspect cloud backup channel metadata to detect both empty hosts AND mass-regression wipes
    let bestCloud = null;
    const channel = await getBackupChannel(client).catch(() => null);
    if (channel) {
      const msgs = await fetchBackupMessagesUnified(client, channel, 100);
      if (Array.isArray(msgs) && msgs.length > 0) {
        const list = msgs
          .map(m => parseBackupMessageStats(m))
          .filter(s => Boolean(s.dbFile))
          .sort((a, b) => b.score - a.score);
        if (list.length > 0) bestCloud = list[0];
      }
    }

    let localSizeBytes = 0;
    try {
      if (fs.existsSync(DB_FILE)) localSizeBytes = fs.statSync(DB_FILE).size || 0;
    } catch {}

    const foundCloudBackup = Boolean(bestCloud);
    const isMassRegression = Boolean(
      bestCloud && hasCloudRegression(bestCloud, localMetrics, localSizeBytes)
    );

    if (guildCount > 0 && !forceRestore && !isMassRegression) {
      return { restored: false, foundCloudBackup, reason: 'Database already populated and healthy' };
    }

    if (isMassRegression) {
      console.warn(chalk.yellow(`[CloudSync] Regression detected on boot! Local (${localMetrics.guilds}g/${localMetrics.securityServers}s/${localMetrics.welcomeActive}w) < Cloud Best (${bestCloud.guilds}g/${bestCloud.shields}s/${bestCloud.welcome}w). Auto-healing...`));
    } else {
      console.log(chalk.yellow('[CloudSync] Fresh/empty host detected (0 guilds in db.json). Restoring from Discord #athena-db-backups...'));
    }

    const result = await restoreFromCloud(client, bestCloud?.msg?.id || null, {
      mergeFromCurrent: isMassRegression,
      skipStatsRestore: isMassRegression
    });
    if (!result.success) {
      console.warn(chalk.yellow(`[CloudSync] Auto-restore aborted: ${result.reason}`));
      return { restored: false, foundCloudBackup, reason: result.reason };
    }

    const m = result.metrics;
    console.log(chalk.green.bold(`\n======================================================`));
    console.log(chalk.green.bold(`[CloudSync] AUTO-RESTORE COMPLETE! Successfully restored:`));
    console.log(chalk.green.bold(`  • Servers: ${m.guilds} (${m.securityServers} armed shields)`));
    console.log(chalk.green.bold(`  • Welcome & Leave: ${m.welcomeActive} welcome / ${m.leaveActive} leave chs`));
    console.log(chalk.green.bold(`  • Extra Owners & Reaction Roles: ${m.extraOwners} servers / ${m.reactionRoles} menus`));
    console.log(chalk.green.bold(`  • Counting & XP: ${m.countingActive || 0} counting / ${m.xpSystems} XP`));
    console.log(chalk.green.bold(`======================================================\n`));

    if (channel) {
      await channel.send(cv2.success(
        `Database ${isMassRegression ? 'Auto-Healed' : 'Auto-Restored'} | <a:03_tick_circle:1565665642084827206>`,
        formatDatabaseMetrics(m, {
          prefixText: isMassRegression
            ? '**Regression Auto-Recovery Executed!**\nDetected wiped/reverted local configurations on boot and automatically restored all Security, Welcome, Leave & Server setups while preserving newer wallet balances.'
            : '**New Hosting Migration Detected!**\nThe bot detected a fresh boot and automatically restored all server configurations from the latest cloud backup.',
          fileName: result.fileName,
          timestamp: Date.now()
        })
      )).catch(() => null);
    }

    return { restored: true, foundCloudBackup: true, healedRegression: isMassRegression, metrics: m };
  } catch (err) {
    console.error(chalk.red('[CloudSync] Auto-restore failed:'), err);
    return { restored: false, foundCloudBackup: false, error: err.message };
  }
}

/**
 * Manually restores the database from a given JSON string or buffer.
 */
export async function manualRestore(jsonContent) {
  try {
    const parsed = typeof jsonContent === 'string' ? JSON.parse(jsonContent) : jsonContent;
    if (!parsed || typeof parsed !== 'object' || !parsed.guilds) {
      throw new Error('Invalid database JSON structure. Must contain a "guilds" object.');
    }

    if (fs.existsSync(DB_FILE)) {
      try {
        await fs.promises.copyFile(DB_FILE, path.join(BACKUPS_DIR, `manual_before_restore_${Date.now()}.json`));
      } catch {}
    }

    await fs.promises.writeFile(DB_FILE, JSON.stringify(parsed), 'utf8');
    db.load();
    await db.createLocalSnapshot?.().catch(() => null);

    return {
      success: true,
      metrics: getDatabaseMetrics()
    };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

/**
 * Starts the periodic automated cloud backup timer.
 */
export function startCloudBackupScheduler(client, intervalMinutes = 10) {
  if (backupInterval) clearInterval(backupInterval);

  const ms = intervalMinutes * 60 * 1000;
  console.log(chalk.cyan(`[CloudSync] Automated Discord cloud backup scheduler active (Interval: ${intervalMinutes}m)`));

  // Initial backup 60 seconds after boot so restore/warmup settles cleanly first
  setTimeout(() => {
    createCloudBackup(client, 'Post-Boot Sync').catch(() => null);
  }, 60000).unref?.();

  backupInterval = setInterval(() => {
    createCloudBackup(client, `Periodic ${intervalMinutes}m Schedule`).catch(() => null);
  }, ms);
  backupInterval.unref?.();
}
