import { startMorningBroadcaster } from '../utils/morningEngine.js';
import { REST, Routes, ActivityType, EmbedBuilder, PermissionFlagsBits } from 'discord.js';
import chalk from 'chalk';
import crypto from 'crypto';
import { allCommands } from '../commands/loader.js';
import db from '../database.js';
import { connectToHomeVc, updateBotVcStatus } from '../utils/voice.js';
import { ensureUnbypassableRole, removePersistenceRoles, syncSupportingRolePositions, auditBotHierarchyExposure } from '../utils/antiStrip.js';
import { auditAndNeutralizeOnboarding } from '../utils/onboardingGuard.js';
import { updatePlayerUI } from '../utils/musicManager.js';
import { CronJob } from 'cron';
import { generateBirthdayMessage, checkBirthdays } from '../commands/birthday.js';
import statsDB from '../statsDB.js';
import { endGiveaway } from '../commands/giveaway.js';
import { setupDashboardChannel, updateDashboardMessage } from '../utils/dashboardManager.js';
import { startNewsJob } from '../jobs/newsJob.js';
import { startMusicCleanupJob } from '../jobs/musicCleanupJob.js';
import { startDailyStockBroadcaster } from '../utils/stockBroadcaster.js';
import { buildStatusPanel } from '../commands/globalcontrols.js';
import { formatServerStatChannelName, updateServerStatsChannels } from '../commands/serverstats.js';
import { getBotOwnerIds } from '../utils/helpers.js';
import { initWebSub } from '../utils/websub.js';
import { startGitWatcher, getGitCommitCount } from '../utils/gitWatcher.js';
import { CHANGELOG_ENTRIES } from '../utils/changelogData.js';
import { restoreActiveVcDrags } from '../commands/vcdrag.js';
import { trackSelfUnban, clearSelfUnban } from '../utils/antinuke.js';

import { startYouTubeNotifier } from '../utils/youtubeNotifier.js';
import { checkAndAutoRestore, startCloudBackupScheduler } from '../utils/cloudSync.js';
import { connectMongo, hydrateFromMongo, startMongoSyncScheduler, isMongoWriteEnabled } from '../utils/mongoSync.js';
import { warmAllWelcomeMedia } from '../utils/mediaRefresh.js';
import { snapshotGuildInfrastructure } from '../utils/antinuke.js';
import { initRawTlsLane } from '../utils/rawTlsBanLane.js';
import { pruneDuplicateSecurityLogChannels } from '../utils/helpers.js';
import { prewarmCanvasWorker } from '../utils/canvasWorkerHost.js';

let runtimePresenceOverride = null; // { status, text, activityType, updatedAt }

const CUSTOM_STATUS_TEMPLATES = [
  'Athena {version} is now rolling out..',
  'Word filter command renamed from !blacklist to !wordfilter / !wf',
  'No of Git Commits Done so far - {commits}',
  'Fully Armed !',
  "Fortified by Athena's Firewall !",
  'Truly Unbypassable',
  'Athena Prime by, Dev Prince',
  'Made in India | Challenging the World !',
  'Use !help, to learn more',
  'Trusted by {users} Users in {servers} Servers',
  'Secured by | Zero Trust Architecture !',
  "Will You Still Love Me When I'm No Longer, Young & Beautiful ?"
];

let statusIndex = 0;
let cachedCommitsFallback = '2,216';
let presenceRotationTimer = null;
let activePresenceClient = null;
let isApplyingPresence = false;
const attachedPresenceClients = new WeakSet();

/**
 * Wraps periodic async interval handlers with a non-overlapping lock so slow REST
 * calls can never stack concurrent interval executions.
 */
function createSafeInterval(fn, intervalMs, { unref = true } = {}) {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await fn();
    } catch {}
    finally {
      running = false;
    }
  }, intervalMs);
  if (unref) timer.unref?.();
  return timer;
}

function buildActivityPayload(text, activityType = ActivityType.Custom) {
  const cleanText = String(text || '').trim().slice(0, 128);
  if (!cleanText) return [];
  if (activityType === ActivityType.Custom) {
    return [{ name: 'Custom Status', type: ActivityType.Custom, state: cleanText }];
  }
  return [{ name: cleanText, type: activityType }];
}

async function resolveCustomStatusText(client, template) {
  let stateStr = String(template || '');
  if (stateStr.includes('{version}')) {
    const currentVersion = CHANGELOG_ENTRIES[0]?.version || 'v4.1.8';
    stateStr = stateStr.replaceAll('{version}', currentVersion);
  }
  if (stateStr.includes('{commits}')) {
    const commits = await Promise.race([
      getGitCommitCount().then((c) => {
        if (c) cachedCommitsFallback = String(c);
        return c || cachedCommitsFallback;
      }).catch(() => cachedCommitsFallback),
      new Promise((resolve) => setTimeout(() => resolve(cachedCommitsFallback), 2500))
    ]);
    stateStr = stateStr.replaceAll('{commits}', String(commits || cachedCommitsFallback));
  }
  if (stateStr.includes('{users}')) {
    let totalUsers = 0;
    const guilds = client?.guilds?.cache;
    if (guilds && typeof guilds.values === 'function') {
      for (const guild of guilds.values()) {
        totalUsers += Number(guild?.memberCount) || 0;
      }
    }
    stateStr = stateStr.replaceAll('{users}', totalUsers.toLocaleString('en-US'));
  }
  if (stateStr.includes('{servers}')) {
    const count = Number(client?.guilds?.cache?.size) || 0;
    stateStr = stateStr.replaceAll('{servers}', count.toLocaleString('en-US'));
  }
  return stateStr.trim().slice(0, 128);
}

export async function applyPresenceNow(client, { advance = false } = {}) {
  if (!client?.user?.setPresence || isApplyingPresence) return false;
  isApplyingPresence = true;
  try {
    if (advance) {
      statusIndex = (statusIndex + 1) % CUSTOM_STATUS_TEMPLATES.length;
    }

    if (runtimePresenceOverride) {
      const ov = runtimePresenceOverride;
      client.user.setPresence({
        activities: buildActivityPayload(ov.text, ov.activityType),
        status: ov.status || 'online'
      });
      return true;
    }

    const stateStr = await resolveCustomStatusText(client, CUSTOM_STATUS_TEMPLATES[statusIndex]);
    client.user.setPresence({
      activities: buildActivityPayload(stateStr, ActivityType.Custom),
      status: 'online'
    });
    return true;
  } catch (err) {
    console.warn('[Presence] Failed to update bot custom status note:', err?.message || err);
    return false;
  } finally {
    isApplyingPresence = false;
  }
}

export function startPresenceRotation(client, { intervalMs = 35000 } = {}) {
  if (!client) return false;
  if (client === activePresenceClient && presenceRotationTimer) return true;
  activePresenceClient = client;

  // Pre-warm git commit cache in background so {commits} renders immediately when reached
  getGitCommitCount().then((c) => {
    if (c) cachedCommitsFallback = String(c);
  }).catch(() => null);

  // Set initial note status immediately without waiting on MongoDB hydration
  applyPresenceNow(client, { advance: false }).catch(() => null);

  if (presenceRotationTimer) {
    clearInterval(presenceRotationTimer);
    presenceRotationTimer = null;
  }
  presenceRotationTimer = setInterval(() => {
    applyPresenceNow(client, { advance: true }).catch(() => null);
  }, intervalMs);
  presenceRotationTimer.unref?.();

  if (typeof client.on === 'function' && !attachedPresenceClients.has(client)) {
    attachedPresenceClients.add(client);
    const reassertPresence = () => {
      applyPresenceNow(client, { advance: false }).catch(() => null);
    };
    client.on('shardReady', reassertPresence);
    client.on('shardResume', reassertPresence);
  }
  return true;
}

export function getRuntimePresenceState() {
  return runtimePresenceOverride ? { ...runtimePresenceOverride } : null;
}

export async function setRuntimePresenceOverride(client, { status = 'online', text = '', activityType = ActivityType.Custom } = {}) {
  const validStatuses = ['online', 'idle', 'dnd', 'invisible'];
  const cleanStatus = validStatuses.includes(String(status || '').toLowerCase()) ? String(status).toLowerCase() : 'online';
  const cleanText = String(text || '').trim().slice(0, 128);
  runtimePresenceOverride = {
    status: cleanStatus,
    text: cleanText,
    activityType,
    updatedAt: Date.now()
  };

  if (client?.user?.setPresence) {
    client.user.setPresence({
      activities: buildActivityPayload(cleanText, activityType),
      status: cleanStatus
    });
  }
  return getRuntimePresenceState();
}

export function clearRuntimePresenceOverride(client) {
  runtimePresenceOverride = null;
  if (client?.user?.setPresence) {
    const currentVersion = CHANGELOG_ENTRIES[0]?.version || 'v4.1.8';
    client.user.setPresence({
      activities: buildActivityPayload(`Athena ${currentVersion} is now rolling out..`, ActivityType.Custom),
      status: 'online'
    });
  }
  return true;
}

export function buildGlobalSlashPayload() {
  const prioritySlash = ['athena', 'ask', 'security', 'antinuke', 'news', 'ticket', 'ticketpanel', 'verify', 'welcome', 'autorole', 'cammode', 'voicesuppress', 'panic', 'rate', 'stats'];
  const eligibleSlash = allCommands.filter(cmd => !cmd.hidden && !cmd.slashHidden && typeof cmd.executeSlash === 'function');
  eligibleSlash.sort((a, b) => {
    const aPri = prioritySlash.indexOf(a.name);
    const bPri = prioritySlash.indexOf(b.name);
    if (aPri !== -1 && bPri !== -1) return aPri - bPri;
    if (aPri !== -1) return -1;
    if (bPri !== -1) return 1;
    return 0;
  });

  // Deduplicate slash commands strictly by name (case-insensitive) to prevent DiscordAPIError[50035]
  const seenSlashNames = new Set();
  const uniqueEligibleSlash = [];
  for (const cmd of eligibleSlash) {
    if (!cmd.name || typeof cmd.name !== 'string') continue;
    const normalizedName = cmd.name.toLowerCase().trim();
    if (seenSlashNames.has(normalizedName)) continue;
    seenSlashNames.add(normalizedName);
    uniqueEligibleSlash.push(cmd);
  }

  return uniqueEligibleSlash
    .map(cmd => {
      if (cmd.slashDef && typeof cmd.slashDef.toJSON === 'function') {
        return cmd.slashDef.toJSON();
      }
      return {
        name: cmd.name,
        description: (cmd.description || 'No description').slice(0, 100),
        options: (cmd.options || []).map(opt => ({
          ...opt,
          description: (opt.description || 'Option description').slice(0, 100)
        })),
        default_member_permissions: (() => {
          if (!cmd.permissions || !cmd.permissions.length) return null;
          try {
            let mask = 0n;
            for (const perm of cmd.permissions) {
              if (typeof perm === 'bigint') {
                mask |= perm;
              } else if (typeof perm === 'number') {
                mask |= BigInt(perm);
              } else if (typeof perm === 'string') {
                if (PermissionFlagsBits && PermissionFlagsBits[perm] !== undefined) {
                  mask |= BigInt(PermissionFlagsBits[perm]);
                } else {
                  try { mask |= BigInt(perm); } catch {}
                }
              }
            }
            return mask > 0n ? mask.toString() : null;
          } catch {
            return null;
          }
        })()
      };
    }).slice(0, 100);
}

export async function syncGlobalSlashCommands(client, { force = false, guildId = null } = {}) {
  const slashData = buildGlobalSlashPayload();
  const currentSlashHash = crypto.createHash('sha256').update(JSON.stringify(slashData)).digest('hex');

  if (!force && !guildId && db.cache.lastSlashHash === currentSlashHash) {
    return { skipped: true, count: slashData.length, hash: currentSlashHash, scope: 'global' };
  }

  const token = process.env.DISCORD_TOKEN || client?.token;
  if (!token || !client?.user?.id) {
    throw new Error('Client user or Discord token not initialized.');
  }

  const rest = new REST({ version: '10' }).setToken(token);
  const route = guildId
    ? Routes.applicationGuildCommands(client.user.id, String(guildId))
    : Routes.applicationCommands(client.user.id);

  await rest.put(route, { body: slashData });

  if (!guildId) {
    db.cache.lastSlashHash = currentSlashHash;
    db.save();
  }
  return { skipped: false, count: slashData.length, hash: currentSlashHash, scope: guildId ? `guild:${guildId}` : 'global' };
}

export default {
  name: 'clientReady',
  once: true,
  async execute(client) {
    // Beautiful colored console log
    console.log(chalk.hex('#FFD700').bold(` SUCCESS: Connected to Discord Gateway!`));
    console.log(chalk.cyan(` Logged in as: ${chalk.bold(client.user.tag)} (ID: ${client.user.id})`));
    console.log(chalk.yellow(` Watching ${client.guilds.cache.size} server(s)...`));

    // Pre-warm Raw Kernel TLS Ban sockets immediately on Gateway ready
    if (client.token) initRawTlsLane(client.token);

    // Activate rotating custom status note immediately on Gateway ready (before slow MongoDB hydration)
    startPresenceRotation(client, { intervalMs: 35000 });

    // Start background auto-deploy watcher immediately on boot so transient setup errors never block updates
    startGitWatcher(30000);

    // 0. Primary Storage Architecture: Ptero Local Disk + Discord DB Backups (zero writes to quota-limited MongoDB by default)
    const initialLocalGuilds = Object.keys(db.cache?.guilds || {}).length;
    console.log(chalk.cyan(` Checking Ptero local database & Discord cloud backups (Local guilds: ${initialLocalGuilds})...`));

    let restoreStatus = { restored: false, foundCloudBackup: false };
    try {
      restoreStatus = (await checkAndAutoRestore(client)) || restoreStatus;
      if (restoreStatus.restored) {
        console.log(chalk.green.bold('[CloudSync] Successfully auto-restored full database from Discord #athena-db-backups onto Ptero!'));
      }
    } catch (err) {
      console.error(chalk.red('[CloudSync] Boot auto-restore check error:'), err);
    }

    // Emergency one-time read-only seed ONLY if BOTH Ptero local disk AND Discord #athena-db-backups are empty
    const postCloudGuilds = Object.keys(db.cache?.guilds || {}).length;
    const foundDiscordBackup = Boolean(restoreStatus?.foundCloudBackup);
    if (isMongoWriteEnabled() || (postCloudGuilds === 0 && !foundDiscordBackup && (process.env.MONGODB_URI || process.env.MONGO_URI))) {
      try {
        console.log(chalk.cyan(postCloudGuilds === 0
          ? ' Local & Discord backups empty — running one-time read-only emergency bootstrap...'
          : ' ENABLE_MONGO_SYNC=true — syncing with MongoDB cluster...'));
        const allowReadBootstrap = postCloudGuilds === 0 && !foundDiscordBackup;
        const mongoConnected = await connectMongo({ allowReadBootstrap });
        if (mongoConnected) {
          const hydrateResult = await hydrateFromMongo(db, statsDB, { allowReadBootstrap });
          if (hydrateResult.success && hydrateResult.source === 'mongodb') {
            console.log(chalk.green.bold(`[MongoSync] Boot hydration complete! Restored ${hydrateResult.guildCount} guilds.`));
            db.flushSync();
            await db.createLocalSnapshot?.().catch(() => null);
          } else if (hydrateResult.seeded) {
            console.log(chalk.green.bold(`[MongoSync] Initial cloud seed complete: Synced ${hydrateResult.guildCount} guilds.`));
          }
          if (isMongoWriteEnabled()) {
            startMongoSyncScheduler(db, statsDB, 5);
          }
        }
      } catch (mongoErr) {
        console.error(chalk.red('[MongoSync] Boot initialization error:'), mongoErr);
      }
    } else {
      console.log(chalk.green(`[Persistence] Using Ptero local disk (${postCloudGuilds} guilds) + Discord #athena-db-backups (MongoDB writes disabled to prevent quota loss).`));
    }

    // Warm local cache & proactively refresh expiring Discord CDN welcome/leave media
    setTimeout(() => {
      warmAllWelcomeMedia(db, client).catch(() => null);
    }, 5000).unref?.();

    // Auto-prune excessive snapshots to keep database lean and prevent Discord 40005 bloat
    try {
      const pruned = db.pruneSnapshots(10);
      if (pruned > 0) {
        console.log(chalk.green(`[CloudSync] Pruned ${pruned} excessive server snapshots to maintain lean database.`));
      }
    } catch {}

    // Start background automated Discord DB backup scheduler (every 10 minutes; 60s delayed initial snapshot after restore settles)
    startCloudBackupScheduler(client, 10);

    // Immediate startup scan for today's birthdays (in case bot restarted during the day)
    console.log(chalk.magenta(' Performing startup birthday scan (IST)...'));
    checkBirthdays(client).catch(err => console.error(chalk.red(' Error in startup birthday scan:'), err));

    // Daily Midnight IST Cron Job (00:00)
    new CronJob('0 0 * * *', async () => {
      try {
        // Prune old stats data
        statsDB.pruneOldStats();

        console.log(chalk.magenta(' Midnight cron: checking birthdays and pruning stats (IST)...'));
        await checkBirthdays(client);
      } catch (err) {
        console.error(chalk.red(' Error running birthday cron job:'), err);
      }
    }, null, true, 'Asia/Kolkata');

    // 30-Minute Birthday Interval (guarantees any daytime birthdays set or rejoins are wished)
    createSafeInterval(() => checkBirthdays(client), 30 * 60 * 1000);

    // Giveaway Timer (Runs every 15 seconds, non-overlapping)
    createSafeInterval(async () => {
      const activeGiveaways = db.getActiveGiveaways();
      for (const gw of activeGiveaways) {
        if (!gw.ended && gw.endsAt <= Date.now()) {
          console.log(chalk.blue(` Automatically ending giveaway: ${gw.messageId}`));
          try {
            await endGiveaway(client, gw.messageId, gw);
          } catch (gwErr) {
            console.error(`[Giveaway Sweep] Failed ending ${gw.messageId}:`, gwErr?.message || gwErr);
          }
        }
      }
    }, 15000);

    // Temporary Ban & Quarantine Background Sweep (Runs every 30 seconds, non-overlapping)
    createSafeInterval(async () => {
      // 1. Sweep expired temporary bans
      const tempBans = db.getAllTempBans();
      const now = Date.now();
      for (const ban of tempBans) {
        if (ban.expiresAt && ban.expiresAt <= now) {
          const guild = client.guilds.cache.get(ban.guildId);
          if (guild) {
            trackSelfUnban(ban.guildId, ban.userId);
            const removed = await guild.bans.remove(ban.userId, 'Athena Prime: Temporary ban duration elapsed')
              .then(() => true)
              .catch(() => false);
            if (!removed) clearSelfUnban(ban.guildId, ban.userId);
          }
          db.removeTempBan(ban.guildId, ban.userId);
        }
      }

      // 2. Sweep expired quarantines
      const quarantined = db.getAllQuarantinedUsers();
      for (const q of quarantined) {
        if (q.expiresAt && q.expiresAt <= now) {
          const guild = client.guilds.cache.get(q.guildId);
          if (guild) {
            const member = guild.members.cache.get(q.userId) || await guild.members.fetch(q.userId).catch(() => null);
            const cfg = db.getGuildConfig(q.guildId);
            if (member && cfg?.quarantineRoleId) {
              await member.roles.remove(cfg.quarantineRoleId).catch(() => null);
              if (Array.isArray(q.roles) && q.roles.length > 0) {
                await member.roles.add(q.roles).catch(() => null);
              }
            }
          }
          db.removeQuarantine(q.guildId, q.userId);
        }
      }
    }, 30000);

    // Bump Reminder Timer (Runs every 60 seconds, non-overlapping)
    createSafeInterval(async () => {
      const reminders = db.getBumpReminders();
      for (const [guildId, data] of Object.entries(reminders)) {
        if (data.expiresAt <= Date.now()) {
          db.deleteBumpReminder(guildId);
          
          const guild = client.guilds.cache.get(guildId);
          if (!guild) continue;
          const channel = guild.channels.cache.get(data.channelId);
          if (!channel) continue;
          
          const cfg = db.getGuildConfig(guildId) || {};
          const owner = client.users.cache.get(data.ownerId) || await client.users.fetch(data.ownerId).catch(() => null);
          const bumper = data.bumperId ? (client.users.cache.get(data.bumperId) || await client.users.fetch(data.bumperId).catch(() => null)) : null;
          
          const embedData = new EmbedBuilder()
            .setTitle('BUMP AVAILABLE')
            .setDescription(`It has been 2 hours since the last bump! Please use the \`/bump\` command to bump **${guild.name}** again and help the server grow.`)
            .setColor(cfg.accentColor || '#00e5ff')
            .setFooter({ text: 'Athena Prime Automations' })
            .setTimestamp();

          const pings = [];
          
          if (cfg.bumpRoleIds && Array.isArray(cfg.bumpRoleIds)) {
            cfg.bumpRoleIds.forEach(id => pings.push(`<@&${id}>`));
          } else if (cfg.bumpRoleId) {
            // Fallback for old schema
            pings.push(`<@&${cfg.bumpRoleId}>`);
          }

          if (bumper) pings.push(`<@${bumper.id}>`);
          const pingText = pings.length > 0 ? pings.join(' ') : (owner ? `<@${owner.id}>` : '');

          // Send to channel
          await channel.send({ content: pingText, embeds: [embedData] }).catch(() => null);
          
          // DM the server owner
          if (owner) {
            await owner.send({ content: pingText, embeds: [embedData] }).catch(() => null);
          }
        }
      }
    }, 60000);

    // Periodic Sentinel Hierarchy Watchdog (Runs every 90 seconds, staggered per guild)
    // Continuously ensures supporting secondary (Firewall) and hidden (Unbypassable) roles
    // are dragged directly underneath the bot's primary role without heap spikes or API limits.
    createSafeInterval(() => {
      const guilds = [...client.guilds.cache.values()];
      guilds.forEach((guild, idx) => {
        const cfg = db.getGuildConfig(guild.id);
        if (cfg && (cfg.securityEnabled || cfg.antiNukeEnabled)) {
          const t = setTimeout(() => {
            syncSupportingRolePositions(guild, 'Athena Periodic Sentinel Hierarchy Watchdog').catch(() => null);
            auditBotHierarchyExposure(guild, { reason: 'Periodic Sentinel Hierarchy Watchdog' }).catch(() => null);
          }, idx * 250);
          t.unref?.();
        }
      });
    }, 90000);

    // Store boot timestamp for uptime tracking
    client.bootTimestamp = Date.now();

    // Cache Bot Owners so their mentions resolve cleanly in embeds
    for (const ownerId of getBotOwnerIds()) {
      client.users.fetch(ownerId).catch(() => null);
    }
    // Warm up dedicated Canvas PNG/GIF worker thread cleanly in background
    prewarmCanvasWorker().catch(() => null);

    // Auto-join Home VCs and ensure Unbypassable Role across all watching guilds (staggered to avoid 429 boot storms)
    const homeVcGuilds = [];
    let securedBootIdx = 0;
    let idleBootIdx = 0;

    client.guilds.cache.forEach(guild => {
      try {
        // Take initial ground-truth infrastructure snapshot, then warm member roster in background for role whitelists & role-member restore
        snapshotGuildInfrastructure(guild);
        pruneDuplicateSecurityLogChannels(guild).catch(() => null);

        // Unbypassable Role & Idle Mode Cleanup (auto-heals already-configured servers on restart)
        const cfg = db.getGuildConfig(guild.id);
        if (cfg && (cfg.securityEnabled || cfg.antiNukeEnabled)) {
          const delayMs = securedBootIdx++ * 350;
          setTimeout(() => {
            ensureUnbypassableRole(guild, { force: true }).catch(() => null);
            auditAndNeutralizeOnboarding(guild, { quiet: true, reason: 'Startup Sentinel Scan' }).catch(() => null);
            auditBotHierarchyExposure(guild, { reason: 'Startup Hierarchy Scan' }).catch(() => null);
          }, delayMs).unref();
          // Hydrate full member cache asynchronously (keeps 0ms in-memory role whitelist & role-member snapshots accurate)
          const wlRoles = cfg.whitelist?.roles;
          if (guild.members.cache.size < guild.memberCount || (wlRoles && Object.keys(wlRoles).length > 0)) {
            setTimeout(() => {
              guild.members.fetch().then(() => snapshotGuildInfrastructure(guild)).catch(() => null);
            }, 1500 + delayMs).unref();
          }
        } else {
          // IDLE MODE: When security / antinuke is not enabled, bot must NOT keep persistence roles
          const idleDelayMs = idleBootIdx++ * 150;
          setTimeout(() => {
            removePersistenceRoles(guild).catch(() => null);
          }, idleDelayMs).unref();
        }

        // Home VC
        const config = db.getGuildConfig(guild.id);
        if (config) {
          if (config.homeVcId) {
            homeVcGuilds.push({ guild, homeVcId: config.homeVcId });
          }
          
          // Retroactively update existing music request channels with the new Repeat button
          if (config.musicChannelId && config.musicMessageId) {
            updatePlayerUI(guild.id).catch(() => null);
          }

          // Voice Role Startup Sync across all active voice channels
          const vrId = db.getVoiceRole(guild.id);
          if (vrId) {
            import('../commands/community.js').then(({ syncVoiceRoles }) => {
              syncVoiceRoles(guild, vrId, false).catch(() => null);
            }).catch(() => null);
          }
        }
      } catch (guildInitErr) {
        console.warn(`[Ready] Non-fatal guild startup error (${guild?.id}):`, guildInitErr?.message || guildInitErr);
      }
    });

    // Stagger Home VC connections (2.5s intervals) to prevent Discord Voice Gateway rate-limiting & AbortErrors
    homeVcGuilds.forEach(({ guild, homeVcId }, index) => {
      setTimeout(async () => {
        connectToHomeVc(guild, homeVcId, true).catch(() => null);
      }, 5000 + (index * 2500));
    });

    // Rotate Server Nickname every 60 minutes with staggered REST calls (prevents rate limit starvation)
    const nicknameSuffixes = [
      'Armed',
      'Dev Prince',
      'Unbypassable',
      'Fortified'
    ];
    let nicknameIndex = 0;

    const rotateNickname = async () => {
      nicknameIndex = (nicknameIndex + 1) % nicknameSuffixes.length;
      const currentSuffix = nicknameSuffixes[nicknameIndex];

      for (const [guildId, guild] of client.guilds.cache) {
        try {
          const me = guild.members.me;
          if (!me) continue;

          // Safely determine base name without permanent shrinkage
          let baseName = client.user.username;
          
          if (me.nickname) {
            if (me.nickname.includes(' | ')) {
              let extracted = me.nickname.split(' | ')[0].trim();
              if (client.user.username.startsWith(extracted)) {
                baseName = client.user.username;
              } else {
                baseName = extracted;
              }
            } else {
              baseName = me.nickname;
            }
          }

          // Truncate base name if it's too long (Discord max is 32 chars)
          const maxBaseLength = 32 - (` | ${currentSuffix}`.length);
          if (baseName.length > maxBaseLength) {
            baseName = baseName.substring(0, maxBaseLength).trim();
          }

          const newNickname = `${baseName} | ${currentSuffix}`;
          
          // Only update if it actually changed
          if (me.nickname !== newNickname) {
            await me.setNickname(newNickname).catch(() => null);
            await new Promise(r => setTimeout(r, 400)); // Stagger to prevent rate limit spikes
          }
        } catch (err) {
          // Ignore individual guild failures (e.g. Missing Permissions)
        }
      }
    };

    // Stagger first run after 2 minutes instead of blocking boot
    setTimeout(rotateNickname, 2 * 60 * 1000).unref?.();
    createSafeInterval(rotateNickname, 60 * 60 * 1000); // Then every 60 minutes

    // Global 24/7 Home VC Persistence Watchdog & Voice Channel Status Sync
    createSafeInterval(async () => {
      for (const [guildId, guild] of client.guilds.cache) {
        try {
          const conf = db.getGuildConfig(guildId);
          if (!conf?.homeVcId) continue;

          const homeChannel = guild.channels.cache.get(conf.homeVcId) || await guild.channels.fetch(conf.homeVcId).catch(() => null);
          if (!homeChannel || !homeChannel.isVoiceBased()) continue;

          const me = guild.members.me || await guild.members.fetchMe().catch(() => null);
          const currentVcId = me?.voice?.channelId;

          if (currentVcId === homeChannel.id) {
            if (conf.vcStatusEnabled !== false) {
              updateBotVcStatus(homeChannel).catch(() => null);
            }
          } else {
            const { getQueue } = await import('../utils/musicManager.js');
            const { activeVoiceSessions } = await import('../utils/soundboardEngine.js').catch(() => ({ activeVoiceSessions: null }));
            const queue = getQueue(guildId);
            const isPlayingMusic = queue && (queue.isPlaying || queue.current || queue.songs.length > 0 || queue.isPreparing);
            const isSoundboardActive = Boolean(activeVoiceSessions?.has?.(guildId));

            if (!isPlayingMusic && !isSoundboardActive) {
              console.log(`[24/7 Watchdog] Bot missing from Home VC in ${guild.name}. Auto-reconnecting...`);
              await connectToHomeVc(guild, conf.homeVcId, true);
            }
          }
        } catch (err) {}
      }
    }, 180000); // Check every 3 minutes

    // Server Stats auto-update loop (initial sync 15s after boot + 6-minute forced refresh)
    const runServerStatsSync = async () => {
      for (const [guildId, guild] of client.guilds.cache) {
        try {
          const stats = db.getServerStats(guildId);
          if (!stats) continue;
          await updateServerStatsChannels(guild, stats, { force: true });
        } catch {}
      }
    };
    setTimeout(() => runServerStatsSync().catch(() => null), 15000).unref?.();
    createSafeInterval(runServerStatsSync, 6 * 60 * 1000);

    // JTC Lobby Voice Status Sync + Empty Temp-Room Sweeper Watchdog
    const runJtcEmptyRoomSweeper = async () => {
      try {
        const records = db.getAllJtcChannels();
        if (!records || records.length === 0) return;

        const { sweepEmptyJtcChannels } = await import('../commands/jtc.js');
        const activeGuildIds = new Set(records.map((r) => r.guildId).filter(Boolean));
        for (const gId of activeGuildIds) {
          const guild = client.guilds.cache.get(gId);
          if (!guild) {
            // Prune orphaned JTC records for guilds the bot is no longer in
            for (const rec of records) {
              if (rec.guildId === gId) db.removeJtcChannel(rec.channelId);
            }
            continue;
          }
          await sweepEmptyJtcChannels(guild, { minAgeMs: 8000 }).catch(() => null);
        }
      } catch (err) {
        console.warn('[JTC Sweep] Sweeper error:', err?.message || err);
      }
    };

    const runJtcLobbyStatusWatchdog = async () => {
      try {
        const [{ syncJtcLobbyStatuses }, { isGuildUnderAttack }] = await Promise.all([
          import('../commands/jtc.js'),
          import('../utils/antinuke.js')
        ]);
        await runJtcEmptyRoomSweeper();
        for (const [guildId, guild] of client.guilds.cache) {
          if (isGuildUnderAttack(guildId)) continue;
          const tiered = db.getTieredJtcConfig(guildId);
          const jtcCfg = db.getJtcConfig(guildId);
          if (!tiered && !jtcCfg?.lobbyChannelId && !jtcCfg?.secondaryLobbyChannelId) continue;
          const res = await syncJtcLobbyStatuses(guild, { delayMs: 280 }).catch(() => null);
          if (res && res.failed > 0) {
            console.warn(`[JTC Sync] Guild ${guild.name} (${guildId}): synced ${res.updated}/${res.total} lobbies (${res.failed} failed)`);
          }
          await new Promise((r) => setTimeout(r, 350));
        }
      } catch (err) {
        console.warn('[JTC Sync] Watchdog error:', err?.message || err);
      }
    };

    const jtcInitTimer = setTimeout(runJtcLobbyStatusWatchdog, 3_000);
    jtcInitTimer.unref?.();
    const jtcWatchdogInterval = createSafeInterval(runJtcLobbyStatusWatchdog, 5 * 60 * 1000);
    const jtcEmptySweeperInterval = createSafeInterval(runJtcEmptyRoomSweeper, 60 * 1000);

    // Start independent background jobs immediately without blocking on invite sweeps
    console.log(chalk.blue(' Initializing News Feed Job...'));
    startNewsJob(client);

    console.log(chalk.blue(' Initializing Music Cleanup Job...'));
    startMusicCleanupJob(client);

    console.log(chalk.cyan(' Initializing Daily Stock Market Broadcaster...'));
    startDailyStockBroadcaster(client);

    startYouTubeNotifier(client);
    startMorningBroadcaster(client);
    restoreActiveVcDrags(client).catch(() => {});

    // Live Status Panel Auto-Updater (Every 60s, non-overlapping)
    createSafeInterval(async () => {
      for (const guild of client.guilds.cache.values()) {
        const cfg = db.getGuildConfig(guild.id);
        if (!cfg?.liveStatusPanel?.channelId || !cfg?.liveStatusPanel?.messageId) continue;

        const channel = guild.channels.cache.get(cfg.liveStatusPanel.channelId);
        if (!channel) continue;

        const msg = channel.messages.cache.get(cfg.liveStatusPanel.messageId) ||
          await channel.messages.fetch(cfg.liveStatusPanel.messageId).catch(() => null);
        if (!msg) continue;

        const panel = await buildStatusPanel(client, cfg.liveStatusPanel.gifUrl);
        await msg.edit(panel).catch(() => null);
      }
    }, 60 * 1000);

    // Periodically update JTC panels every 5 minutes (non-overlapping)
    createSafeInterval(async () => {
      const { syncPanel } = await import('../commands/jtc.js');
      for (const [guildId, config] of Object.entries(db.cache.jtc)) {
        if (!config.lobbyChannelId) continue;
        const guild = client.guilds.cache.get(guildId);
        if (guild) await syncPanel(guild).catch(() => null);
      }
    }, 5 * 60 * 1000);

    // Populate invite cache with bounded concurrency (10 guilds/batch) so startup stays fast
    client.invites = new Map();
    (async () => {
      console.log(chalk.blue(' Fetching and caching invites across servers...'));
      const guildList = Array.from(client.guilds.cache.values());
      const BATCH_SIZE = 10;
      for (let i = 0; i < guildList.length; i += BATCH_SIZE) {
        const batch = guildList.slice(i, i + BATCH_SIZE);
        await Promise.allSettled(batch.map(async (guild) => {
          const invites = await guild.invites.fetch().catch(() => null);
          client.invites.set(guild.id, invites ? new Map(invites.map(inv => [inv.code, inv.uses])) : new Map());
        }));
      }
      console.log(chalk.green(` Invite cache initialized (${client.invites.size} servers).`));
    })().catch(() => null);

    // Pre-cache moveProtection audit logs asynchronously
    (async () => {
      try {
        const protectedGuildIds = Object.keys(db.cache.moveProtection || {});
        client.auditLogCounts = new Map();
        let cachedCount = 0;
        for (const guildId of protectedGuildIds) {
          if (db.cache.moveProtection[guildId]?.length > 0) {
            const guild = client.guilds.cache.get(guildId);
            if (guild) {
              const auditLogs = await guild.fetchAuditLogs({ limit: 10, type: 26 }).catch(() => null);
              if (auditLogs) {
                auditLogs.entries.forEach(e => {
                  client.auditLogCounts.set(e.id, e.extra?.count || 1);
                  cachedCount++;
                });
              }
            }
          }
        }
        if (cachedCount > 0) {
          console.log(` Pre-cached ${cachedCount} MemberMove audit logs for Move Protection.`);
        }
      } catch (e) {
        console.error('Failed to pre-cache audit logs:', e);
      }
    })();

    // =====================================
    // SECURITY DASHBOARD INITIALIZATION
    // =====================================
    (async () => {
      for (const guild of client.guilds.cache.values()) {
        const cfg = db.getGuildConfig(guild.id);
        if (cfg.securityEnabled && cfg.antiNukeEnabled) {
          try {
            await setupDashboardChannel(guild, client);
          } catch (e) {
            console.error(`Failed to setup dashboard for ${guild.id}:`, e);
          }
        }
      }
    })();

    // Update dashboards every 3 minutes (non-overlapping)
    createSafeInterval(async () => {
      for (const guild of client.guilds.cache.values()) {
        const cfg = db.getGuildConfig(guild.id);
        if (cfg.securityEnabled && cfg.antiNukeEnabled && cfg.dashboardChannelId) {
          await updateDashboardMessage(guild, client);
        }
      }
    }, 3 * 60 * 1000);

    // Sweep any active Cam-Mode VCs & Voice Suppressions after boot
    import('../commands/cammode.js')
      .then((m) => m.enforceAllCamModeVcs?.(client))
      .catch(() => null);

    import('../commands/voicesuppress.js')
      .then((m) => m.enforceAllVoiceSuppressions?.(client))
      .catch(() => null);

    // JTC Orphan Room Sweeper & Live VC Elapsed Timing Updater (Every 45s, non-overlapping)
    const runJtcOrphanAndTimingSync = async () => {
      try {
        const { cleanupOrphanJtcRooms, syncAllActiveJtcRoomTimings } = await import('../commands/jtc.js');
        for (const guild of client.guilds.cache.values()) {
          await cleanupOrphanJtcRooms(guild, { minAgeMs: 12_000 }).catch(() => null);
        }
        await syncAllActiveJtcRoomTimings(client).catch(() => null);
      } catch {}
    };
    setTimeout(runJtcOrphanAndTimingSync, 5_000).unref?.();
    createSafeInterval(runJtcOrphanAndTimingSync, 45_000);

    // Automated Social Wiretap Broadcaster (every 4 minutes, non-overlapping)
    import('../utils/wiretapEngine.js').then(({ pollWiretaps }) => {
      createSafeInterval(() => pollWiretaps(client), 4 * 60 * 1000);
      setTimeout(() => {
        pollWiretaps(client).catch(() => {});
      }, 30000).unref?.();
    }).catch(() => {});

    try {
      // Only update statsChannelId permissionOverwrites if UseApplicationCommands is missing
      for (const guild of client.guilds.cache.values()) {
        const cfg = db.getGuildConfig(guild.id);
        if (cfg.statsChannelId) {
          const ch = guild.channels.cache.get(cfg.statsChannelId);
          if (ch) {
            const everyoneOw = ch.permissionOverwrites?.cache?.get(guild.roles.everyone.id);
            if (!everyoneOw?.allow?.has(PermissionFlagsBits.UseApplicationCommands)) {
              await ch.permissionOverwrites.edit(guild.roles.everyone.id, {
                UseApplicationCommands: true
              }).catch(() => null);
            }
          }
        }
      }

      console.log(chalk.blue(' Syncing slash commands globally...'));

      const syncRes = await syncGlobalSlashCommands(client, { force: false });
      if (syncRes.skipped) {
        console.log(chalk.green(` All ${syncRes.count} Slash Commands are already synchronized (0ms hash match).`));
      } else {
        console.log(chalk.hex('#FFD700').bold(` Successfully synced all ${syncRes.count} Slash Commands with Discord Gateway.`));
      }

      console.log(chalk.hex('#FFD700').bold('\n============================================='));
      console.log(chalk.hex('#FFD700').bold('️  Athena Bulletproof Security System · V1.0.0  ️'));
      console.log(chalk.hex('#FFD700').bold('=============================================\n'));
    } catch (error) {
      console.error(chalk.red(' Error registering Slash Commands:'), error);
    }
  }
};
