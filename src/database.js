import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { triggerMongoSave, syncVerificationToMongoNow } from './utils/mongoSync.js';
import {
  getZooSpeciesByName,
  findZooSpecies,
  findZooCrate,
  rollZooCrateAnimal,
  computePetPower,
  inferTierKey
} from './utils/zooCatalog.js';

const DB_DIR = path.resolve('data');
const DB_FILE = path.join(DB_DIR, 'db.json');
const SNAPSHOTS_FILE = path.join(DB_DIR, 'snapshots.json');
const BACKUPS_DIR = path.join(DB_DIR, 'backups');

const COLD_SNAPSHOT_KEYS = ['serverSnapshots', 'infraSnapshots', 'backups', 'timeMachineSnapshots'];
export const ALL_SERVER_LOG_MODULES = [
  'bans', 'kicks', 'leaves', 'joins', 'msgDeletes', 'msgEdits',
  'channels', 'roles', 'voice', 'server', 'emojis', 'webhooks', 'invites'
];

function cleanLogSnowflake(value) {
  if (!value) return null;
  const trimmed = String(value).trim();
  return /^\d{15,22}$/.test(trimmed) ? trimmed : null;
}

function serializeSafeJson(obj) {
  try {
    return JSON.stringify(obj);
  } catch {
    const replacer = (key, value) => {
      if (typeof value === 'bigint') return value.toString();
      if (value && typeof value === 'object' && value.client) return undefined;
      return value;
    };
    return JSON.stringify(obj, replacer);
  }
}

function extractCoreCache(cache) {
  const core = {};
  for (const key of Object.keys(cache || {})) {
    if (
      key !== 'serverSnapshots' &&
      key !== 'infraSnapshots' &&
      key !== 'backups' &&
      key !== 'timeMachineSnapshots'
    ) {
      core[key] = cache[key];
    }
  }
  return core;
}

function extractColdSnapshots(cache) {
  return {
    serverSnapshots: cache?.serverSnapshots || {},
    infraSnapshots: cache?.infraSnapshots || {},
    backups: cache?.backups || {},
    timeMachineSnapshots: cache?.timeMachineSnapshots || {}
  };
}

const HARDCODED_PRIMARY_OWNER_ID = '1383136323183050974';
const HARDCODED_BOT_OWNERS = ['1383136323183050974', '1423292960744804383'];
const normalizedGuildConfigs = new WeakSet();

function parseOwnerSnowflakes(raw) {
  return String(raw || '')
    .split(/[\s,]+/)
    .map(s => s.trim())
    .filter(s => /^\d{17,20}$/.test(s));
}

export function getPrimaryBotOwnerId() {
  const explicitPrimary = parseOwnerSnowflakes(process.env.PRIMARY_OWNER_ID)[0];
  return explicitPrimary || HARDCODED_PRIMARY_OWNER_ID;
}

export function isPrimaryBotOwnerId(userId) {
  if (!userId) return false;
  const uid = String(typeof userId === 'object' ? (userId.id || userId.user?.id) : userId).trim();
  return uid === getPrimaryBotOwnerId();
}

export function getStaticBotOwnerIds() {
  return Array.from(new Set([
    getPrimaryBotOwnerId(),
    ...HARDCODED_BOT_OWNERS,
    ...parseOwnerSnowflakes(process.env.OWNER_ID),
    ...parseOwnerSnowflakes(process.env.SECOND_OWNER_ID)
  ]));
}

export function isRootBotOwnerId(userId) {
  if (!userId) return false;
  const uid = String(typeof userId === 'object' ? (userId.id || userId.user?.id) : userId).trim();
  if (!uid) return false;
  if (getStaticBotOwnerIds().includes(uid)) return true;
  if (dbInstance?.cache?.botOwners && Object.prototype.hasOwnProperty.call(dbInstance.cache.botOwners, uid)) {
    return true;
  }
  return false;
}

export const ALL_ANTINUKE_MODULE_KEYS = [
  'antiRoleCreate', 'antiRoleDelete', 'antiRoleUpdate', 'antiRolePermUpdate', 'antiMemberRoleUpdate', 'antiRoleReorder', 'antiLinkedRole',
  'antiChannelCreate', 'antiChannelDelete', 'antiChannelUpdate', 'antiChannelPermUpdate', 'antiChannelReorder', 'antiChannelNameMod',
  'antiEmojiCreate', 'antiEmojiDelete', 'antiEmojiUpdate', 'antiWebhooks', 'antiBotAdd', 'antiServerUpdate', 'antiVanitySteal', 'antiScheduledEvents', 'antiOnboarding',
  'antiBan', 'antiKick', 'antiUnban', 'antiMemberPurge', 'antiMassBan', 'antiTimeout',
  'antiInvite', 'antiInviteDelete', 'antiAutomodUpdate', 'antiAppCommands',
  'antiSoundboardCreate', 'antiSoundboardDelete'
];

const WHITELIST_EVENT_ALIAS = {
  'channel deletion': 'antichanneldelete',
  'category deletion': 'antichanneldelete',
  'thread deletion': 'antichanneldelete',
  'channel creation': 'antichannelcreate',
  'thread creation': 'antichannelcreate',
  'channel permission tampering': 'antichannelpermupdate',
  'channel name modification': 'antichannelnamemod',
  'channel reorder / tampering': 'antichannelreorder',
  'channel settings tampering': 'antichannelupdate',
  'thread modification': 'antichannelupdate',
  'role deletion': 'antiroledelete',
  'role creation': 'antirolecreate',
  'role permission escalation': 'antirolepermupdate',
  'role name modification': 'antiroleupdate',
  'antiroleupdate': 'antiroleupdate',
  'role reorder / hierarchy tampering': 'antirolereorder',
  'hierarchy shield wall breach': 'antirolereorder',
  'unauthorized dangerous role grant': 'antimemberroleupdate',
  'linked role exploit': 'antilinkedrole',
  'linked role bypass': 'antilinkedrole',
  'emoji deletion': 'antiemojidelete',
  'sticker deletion': 'antiemojidelete',
  'emoji creation': 'antiemojicreate',
  'sticker creation': 'antiemojicreate',
  'emoji modification': 'antiemojiupdate',
  'sticker modification': 'antiemojiupdate',
  'unauthorized webhook creation': 'antiwebhooks',
  'unauthorized webhook modification': 'antiwebhooks',
  'unauthorized webhook deletion': 'antiwebhooks',
  'unauthorized bot addition': 'antibotadd',
  'antibot': 'antibotadd',
  'botadd': 'antibotadd',
  'bot_add': 'antibotadd',
  'bot addition': 'antibotadd',
  'server settings tampering': 'antiserverupdate',
  'stage instance tampering': 'antiserverupdate',
  'server onboarding tampering': 'antionboarding',
  'onboarding tampering': 'antionboarding',
  'antionboarding': 'antionboarding',
  'onboarding': 'antionboarding',
  'server vanity url tampering': 'antivanitysteal',
  'vanity url hijacking / sniping': 'antivanitysteal',
  'vanity url tampering': 'antivanitysteal',
  'vanity steal': 'antivanitysteal',
  'vanity stealer': 'antivanitysteal',
  'antivanitystealer': 'antivanitysteal',
  'scheduled event tampering': 'antischeduledevents',
  'automod rule tampering': 'antiautomodupdate',
  'integration / app command tampering': 'antiappcommands',
  'member ban (mass ban attack)': 'antiban',
  'unauthorized ban (mass ban module)': 'antimassban',
  'member kick (mass kick attack)': 'antikick',
  'unauthorized kick (purge module)': 'antimemberpurge',
  'unauthorized member purge': 'antimemberpurge',
  'unauthorized member timeout': 'antitimeout',
  'member timeout': 'antitimeout',
  'antitimeout': 'antitimeout',
  'timeout': 'antitimeout',
  'unauthorized ban removal': 'antiunban',
  'unauthorized invite creation': 'antiinvite',
  'unauthorized invite deletion': 'antiinvitedelete',
  'invite deletion': 'antiinvitedelete',
  'unauthorized soundboard sound created': 'antisoundboardcreate',
  'soundboard sound creation': 'antisoundboardcreate',
  'unauthorized soundboard sound deleted': 'antisoundboarddelete',
  'soundboard sound deletion': 'antisoundboarddelete',
  'unauthorized soundboard sound modified': 'antisoundboardcreate'
};

// Ensure database directories exist
if (!fs.existsSync(DB_DIR)) {
  fs.mkdirSync(DB_DIR, { recursive: true });
}
if (!fs.existsSync(BACKUPS_DIR)) {
  fs.mkdirSync(BACKUPS_DIR, { recursive: true });
}

const DEFAULT_SCHEMA = {
  guilds: {},        // guildId -> config
  afk: {},           // userId -> { reason, timestamp }
  warnings: {},      // guildId -> { userId -> [...] }
  quarantines: {},   // guildId -> { userId -> { roles, quarantinedAt, reason, expiresAt } }
  exploitTaints: {}, // guildId -> { userId -> { taintedAt, reason } }
  tempBans: {},      // guildId -> { userId -> { bannedAt, expiresAt, reason, bannedBy } }
  extraOwners: {},   // guildId -> [ userId... ]
  spamPermitted: [], // global list
  backups: {},       // backupId -> backup data
  guildBackupMap: {},// guildId -> backupId (for overwrite detection)
  modModes: {},      // guildId -> { expiresAt, startedBy }
  triggers: {},      // guildId -> [ {match, response} ]
  globalTriggers: [], // global list -> [ {match, heading, content, gif, footer} ]
  jtc: {},           // guildId -> { lobbyChannelId, categoryId }
  jtcChannels: {},   // channelId -> { ownerId, guildId }
  botWhitelist: {},  // guildId -> [ botId... ]
  emergencies: {},   // guildId -> { roles: [{id, perms}], channels: [{id, overwrites}] }
  reactionRoles: {}, // messageId -> { guildId, channelId, title, mappings: [{emoji, roleId}] }
  serverStats: {},   // guildId -> { categoryId, totalId, humansId, botsId }
  birthdays: {},     // guildId -> { channelId, users: { userId -> { day, month } } }
  giveaways: {},     // messageId -> { guildId, channelId, hostId, prize, winnersCount, endsAt, participants: [] }
  newsFeeds: {},     // guildId -> { channelId, roleId, feeds: [{name, url}], lastGuids: [] }
  verification: {},  // guildId -> { roleId, messageId, channelId }
  tickets: {},       // guildId -> { categoryId, staffRoleIds: [], ticketCount: 0, activeTickets: {} } // ticketId -> { textId, voiceId, ownerId }
  xpSystems: {},     // guildId -> { enabled: false, announceChannelId: null, cmdChannelId: null, roleRewards: { level -> roleId }, multipliers: { roleId -> multiplier } }
  usersXp: {},       // guildId -> { userId -> { xp: 0, level: 0, lastMessageAt: 0, voiceJoinAt: 0 } }
  moveProtection: {},// guildId -> [userIds]
  botBlacklist: [],  // global list of userIds
  botBlacklistData: {}, // userId -> { userId, reason, timestamp }
  bumpReminders: {}, // guildId -> { channelId, bumperId, expiresAt }
  editRatings: {},   // messageId -> { authorId, authorName, mediaUrl, votes: {} }
  rateChannels: {},  // guildId -> channelId
  likedSongs: {},    // userId -> [ { title, url, duration, artworkUrl } ]
  bannedServers: [], // global list of banned guild IDs
  stickyMessages: {}, // guildId -> { channelId -> { content, lastMessageId, lastSentAt } }
  massRoles: {},      // guildId -> { roleId -> [userIds] }
  npManagers: [],     // global list of NP Manager user IDs
  npUsers: {},        // userId -> { expiresAt, appointedBy, addedAt }
  npServers: {},      // guildId -> { expiresAt, appointedBy, addedAt }
  npBannedUsers: [],  // global list of user IDs banned from NP
  npBannedCommands: [],// global list of command names banned from NP
  npPaused: false,    // boolean to pause entire NP system
  adelList: {},       // guildId -> { channelId -> [userId...] }
  botAnalytics: { joins: 0, leaves: 0, cmds: {} }, // global stats tracking
  welcome: {},        // guildId -> welcome config
  leave: {},          // guildId -> leave config
  introConfigs: {},   // guildId -> { enabled, channelId, panelChannelId, panelMessageId, stickyPanel, updatedAt }
  intros: {},         // guildId -> { userId -> { name, agePronouns, birthday, interests, vibe, createdAt, updatedAt, messageId, channelId, waves } }
  vcProtection: {},   // guildId -> [userIds]
  apps: {},           // guildId -> staff application config
  pingAlertBlocks: {},// userId -> [guildIds]
  tts: { users: {}, autoTts: {} },
  dbBackupChannelId: null,
  vcDrags: {},        // guildId -> { userId -> { initiatorId, targetTag, startedAt, intervalSec } }
  counting: {},       // guildId -> counting config
  nukeSignatures: {}, // guildId -> [ { id, timestamp, executorId, action, eventType } ]
  baselineProfiles: {}, // guildId -> { actionsRecorded, staffTracked: [], lastAction, lastUpdated }
  economy: {},        // guildId -> { userId -> { wallet, bank, lastDaily, streak } }
  shopItems: {},      // guildId -> [ { id, name, price, roleId, description } ]
  userInventory: {},  // guildId -> { userId -> { items: {}, activeBoosters: {} } }
  userRankThemes: {}, // userId -> themeName ('hogwarts' | 'athena')
  lockdownSnapshots: {}, // guildId -> { tier, timestamp, channels: [], roles: [] }
  channelLockSnapshots: {}, // `${guildId}-${channelId}` -> { timestamp, overwrites: [] }
  panicHistory: {},         // guildId -> [ { id, timestamp, type, moderatorId, ... } ]
  studioTemplates: {},   // guildId -> { templateId -> { id, name, title, description, color, fields, footer } }
  minigamesStats: {},    // guildId -> { userId -> { blackjackWins, rouletteWins, triviaWins, totalWagered, totalWon } }
  voiceAnalytics: {},    // guildId -> { hourly: {}, channels: {}, users: {} }
  dynamicStockSymbols: {}, // cleanQuery -> { symbol, name, exchange, currency, assetType, updatedAt }
  securityLiveRecords: {}, // guildId -> [ { id, timestamp, action, target, executor, latencyMs, ... } ]
  entryConfigs: {},        // guildId -> { enabled, gateChannelId, logChannelId, holdingRoleId, verifiedRoleId, questions, autoDmServerOwner }
  entryPending: {},        // guildId -> { userId -> { submittedAt, answers, guildId, guildName, ... } }
  botOwnerEntryRemote: true, // global toggle for Bot Owner DM join application delivery
  chessStats: {},          // userId -> { wins: 0, losses: 0, draws: 0, games: 0, rating: 1200 }
  timeMachineSnapshots: {}, // guildId -> [ { id, timestamp, label, creatorId, channelsCount, rolesCount, data } ]
  serverSnapshots: {},      // guildId -> Array of up to 100 rolling snapshots taken at 20m intervals
  incidentReports: {},      // guildId -> [ { id, timestamp, type, attackerId, attackerTag, actionsAttempted, actionsBlocked, latencyMs, status, details } ]
  staffMetrics: {},         // guildId -> { userId -> { bans, kicks, warns, timeouts, purges, tickets, lastActionAt } }
  pendingDualKey: {},       // actionId -> { id, guildId, initiatorId, initiatorTag, commandName, rawArgs, createdAt, expiresAt }
  approvedDualKeys: {},     // `${guildId}:${initiatorId}:${commandName}` -> { approvedBy, actionId, expiresAt }
  infraSnapshots: {},       // guildId -> { lastUpdated, channels: [], roles: [] }
  burnRooms: {},            // channelId -> { channelId, guildId, creatorId, expiresAt, durationMinutes }
  roleplay: {},             // guildId -> { duoKey -> { users: [id1, id2], totalInteractions, actions: {}, firstInteractionAt, lastInteractionAt, lastAction } }
  roleplayUsers: {},        // guildId -> { userId -> { sentCount, receivedCount, actionsSent: {}, actionsReceived: {}, partners: {}, favoriteAction, customBio, lastActive } }
  roleplayMarriages: {},    // guildId -> { duoKey -> { users: [id1, id2], marriedAt, ringType, vows } }
  roleplayAccess: { globalNoPrefix: false, users: {}, servers: {}, blockedUsers: [], updatedBy: null, updatedAt: null }, // Public prefix-less roleplay grants (managed by Primary Bot Owner)
  family: {},               // guildId -> { userId -> { parentId, children: [], siblings: [] } }
  arcadeStats: {},          // guildId -> { userId -> { tictactoe, connect4, trivia, blackjack, rps, mines, battle, crash, highlow, dice, scratch, lottery } }
  zoo: {},                  // guildId -> { userId -> { animals: { name -> { count, tier, value, emoji } }, points: 0, totalCaught: 0 } }
  lottery: {},              // guildId -> { pot: 0, tickets: {}, draws: 0, lastWinnerId: null, lastPot: 0, lastDrawAt: null }
  wiretaps: {},             // guildId -> [ { id, platform, target, channelId, lastId, createdAt } ]
  guildPersonas: {},        // guildId -> { persona, customTone, updatedAt }
  serverSoundboard: {},     // guildId -> [ { name, url, addedBy, duration } ]
  botOwners: {},            // userId -> { userId, addedBy, addedAt, note } (managed strictly by Primary Bot Owner)
  dashboardConfig: { publicUrl: null, updatedAt: null, updatedBy: null }, // Persistent optional custom Web Control Plane base URL
  _domainUpdatedAt: {},     // domain -> monotonic epoch ms for conflict-safe local vs MongoDB hydration
  maintenanceMode: { enabled: false, reason: '', enabledAt: null, enabledBy: null },
  disabledCommands: [],     // globally disabled command names (lowercase)
  disabledCategories: [],   // globally disabled command categories (lowercase)
  ezalAuditLog: []          // bounded rolling owner runtime audit log (max 200)
};

class Database {
  constructor() {
    this.cache = structuredClone(DEFAULT_SCHEMA);
    this.saveTimeout = null;
    this.isSaving = false;
    this.needsSave = false;
    this._writeSeq = 0;
    this._flushEpoch = 0;
    this._snapshotsTimeout = null;
    this._isSavingSnapshots = false;
    this._needsSnapshotsSave = false;
    this._snapshotsSeq = 0;
    this._snapshotsFlushEpoch = 0;
    this._snapshotsDirty = false;
    this._coreDirtySinceSnapshot = false;
    this._lastSnapMetrics = null;
    this._wlConsumedKeys = new Set();
    this._whitelistIndex = new Map();
    this._botWhitelistSets = new Map();
    this.load();

    // Periodic lightweight background snapshot on Ptero server (every 10 minutes, non-blocking)
    setInterval(() => {
      this.createLocalSnapshot().catch(() => {});
    }, 10 * 60 * 1000).unref();
  }

  _scoreDbMetrics(parsed) {
    if (!parsed || typeof parsed !== 'object') return { guilds: 0, sec: 0, wel: 0, lv: 0, eco: 0 };
    const guilds = Object.values(parsed.guilds || {});
    const sec = guilds.filter(g => g && (g.securityEnabled || g.antiNukeEnabled)).length;
    const wel = Object.values(parsed.welcome || {}).filter(w => w && (w.channelId || w.enabled)).length;
    const lv = Object.values(parsed.leave || {}).filter(l => l && (l.channelId || l.enabled)).length;
    const eco = Object.keys(parsed.economy || {}).length;
    return { guilds: guilds.length, sec, wel, lv, eco };
  }

  _tryLoadSnapshotFiles() {
    let bestSnap = null;
    let bestRaw = '';
    let bestIdx = -1;
    let bestScore = -1;

    for (let i = 1; i <= 5; i++) {
      const snapPath = path.join(BACKUPS_DIR, `db_backup_${i}.json`);
      if (!fs.existsSync(snapPath)) continue;
      try {
        const raw = fs.readFileSync(snapPath, 'utf8');
        const parsed = JSON.parse(raw);
        const m = this._scoreDbMetrics(parsed);
        if (m.guilds > 0) {
          const score = (m.guilds * 10) + (m.sec * 40) + (m.wel * 30) + (m.lv * 30) + (m.eco * 20);
          if (score > bestScore) {
            bestScore = score;
            bestSnap = parsed;
            bestRaw = raw;
            bestIdx = i;
          }
        }
      } catch {}
    }

    if (bestSnap) {
      this.cache = bestSnap;
      const tmpFile = `${DB_FILE}.${process.pid}.${++this._writeSeq}.tmp`;
      fs.writeFileSync(tmpFile, bestRaw, 'utf8');
      try { fs.renameSync(tmpFile, DB_FILE); } catch { fs.writeFileSync(DB_FILE, bestRaw, 'utf8'); try { fs.unlinkSync(tmpFile); } catch {} }
      console.log(`[Database] Recovered local Ptero database from snapshot #${bestIdx} (${Object.keys(bestSnap.guilds).length} guilds).`);
      return true;
    }
    return false;
  }

  load() {
    try {
      if (fs.existsSync(DB_FILE)) {
        try {
          const data = fs.readFileSync(DB_FILE, 'utf8');
          const parsed = JSON.parse(data);
          const curMetrics = this._scoreDbMetrics(parsed);

          // Check whether db.json got wiped or suffered a catastrophic mass-regression vs Ptero local snapshots
          let recoveredFromSnap = false;
          if (curMetrics.guilds === 0) {
            recoveredFromSnap = this._tryLoadSnapshotFiles();
          } else {
            const snap1Path = path.join(BACKUPS_DIR, 'db_backup_1.json');
            if (fs.existsSync(snap1Path)) {
              try {
                const snap1Parsed = JSON.parse(fs.readFileSync(snap1Path, 'utf8'));
                const s1 = this._scoreDbMetrics(snap1Parsed);
                const lostGuilds = s1.guilds - curMetrics.guilds;
                const lostSec = s1.sec - curMetrics.sec;
                const lostWel = s1.wel - curMetrics.wel;
                if (lostGuilds >= 15 || (lostSec >= 5 && lostWel >= 4)) {
                  console.warn(`[Database] Regression detected in db.json (guilds: ${curMetrics.guilds} vs snap1: ${s1.guilds}, sec: ${curMetrics.sec} vs ${s1.sec}, wel: ${curMetrics.wel} vs ${s1.wel}). Recovering from Ptero snapshot!`);
                  recoveredFromSnap = this._tryLoadSnapshotFiles();
                }
              } catch {}
            }
          }

          if (!recoveredFromSnap) {
            this.cache = parsed;
          }
        } catch (parseErr) {
          console.warn('[Database] db.json could not be parsed. Checking Ptero local snapshots 1-5...');
          if (!this._tryLoadSnapshotFiles()) {
            throw parseErr;
          }
        }
        
        // Ensure standard structure is always present
        this.cache.guilds        = this.cache.guilds        || {};
        this.cache.afk           = this.cache.afk           || {};
        this.cache.warnings      = this.cache.warnings      || {};
        this.cache.quarantines   = this.cache.quarantines   || {};
        this.cache.exploitTaints = this.cache.exploitTaints || {};
        this.cache.tempBans      = this.cache.tempBans      || {};
        this.cache.extraOwners   = this.cache.extraOwners   || {};
        this.cache.spamPermitted = this.cache.spamPermitted || [];
        this.cache.backups        = this.cache.backups        || {};
        this.cache.guildBackupMap = this.cache.guildBackupMap || {};
        this.cache.modModes       = this.cache.modModes       || {};
        this.cache.triggers       = this.cache.triggers       || {};
        this.cache.globalTriggers = this.cache.globalTriggers || [];
        this.cache.jtc            = this.cache.jtc            || {};
        this.cache.botBlacklist   = this.cache.botBlacklist   || [];
        this.cache.botBlacklistData = this.cache.botBlacklistData || {};
        this.cache.jtcChannels    = this.cache.jtcChannels    || {};
        this.cache.botWhitelist   = this.cache.botWhitelist   || {};
        this.cache.emergencies    = this.cache.emergencies    || {};
        this.cache.reactionRoles  = this.cache.reactionRoles  || {};
        this.cache.serverStats    = this.cache.serverStats    || {};
        this.cache.birthdays      = this.cache.birthdays      || {};
          this.cache.afk = this.cache.afk || {};
        this.cache.giveaways      = this.cache.giveaways      || {};
        this.cache.newsFeeds      = this.cache.newsFeeds      || {};
        this.cache.verification   = this.cache.verification   || {};
        this.cache.tickets        = this.cache.tickets        || {};
        this.cache.xpSystems      = this.cache.xpSystems      || {};
        this.cache.usersXp        = this.cache.usersXp        || {};
        this.cache.moveProtection = this.cache.moveProtection || {};
        this.cache.editRatings    = this.cache.editRatings    || {};
        this.cache.rateChannels   = this.cache.rateChannels   || {};
        this.cache.massRoles      = this.cache.massRoles      || {};
        this.cache.npManagers     = this.cache.npManagers     || [];
        this.cache.tts            = this.cache.tts            || { users: {}, autoTts: {} };
        this.cache.npUsers        = this.cache.npUsers        || {};
        this.cache.npServers      = this.cache.npServers      || {};
        this.cache.npBannedUsers  = this.cache.npBannedUsers  || [];
        this.cache.npBannedCommands = this.cache.npBannedCommands || [];
        this.cache.npPaused       = this.cache.npPaused       || false;
        this.cache.botOwners      = this.cache.botOwners      || {};
        this.cache._domainUpdatedAt = (this.cache._domainUpdatedAt && typeof this.cache._domainUpdatedAt === 'object') ? this.cache._domainUpdatedAt : {};
        this.cache.adelList       = this.cache.adelList       || {};
        this.cache.botAnalytics   = this.cache.botAnalytics   || { joins: 0, leaves: 0, cmds: {} };
        this.cache.welcome        = this.cache.welcome        || {};
        this.cache.leave          = this.cache.leave          || {};
        this.cache.introConfigs   = this.cache.introConfigs   || {};
        this.cache.intros         = this.cache.intros         || {};
        this.cache.vcProtection   = this.cache.vcProtection   || {};
        this.cache.apps           = this.cache.apps           || {};
        this.cache.pingAlertBlocks = this.cache.pingAlertBlocks || {};
        this.cache.likedSongs     = this.cache.likedSongs     || {};
        this.cache.bannedServers  = this.cache.bannedServers  || [];
        this.cache.dbBackupChannelId = this.cache.dbBackupChannelId || null;
        this.cache.vcDrags        = this.cache.vcDrags        || {};
        this.cache.counting       = this.cache.counting       || {};
        this.cache.nukeSignatures = this.cache.nukeSignatures || {};
        this.cache.baselineProfiles = this.cache.baselineProfiles || {};
        this.cache.economy        = this.cache.economy        || {};
        this.cache.shopItems      = this.cache.shopItems      || {};
        this.cache.userRankThemes = this.cache.userRankThemes || {};
        this.cache.lockdownSnapshots = this.cache.lockdownSnapshots || {};
        this.cache.channelLockSnapshots = this.cache.channelLockSnapshots || {};
        this.cache.panicHistory         = this.cache.panicHistory         || {};
        this.cache.studioTemplates = this.cache.studioTemplates || {};
        this.cache.minigamesStats = this.cache.minigamesStats || {};
        this.cache.voiceAnalytics = this.cache.voiceAnalytics || {};
        this.cache.bumpReminders  = this.cache.bumpReminders  || {};
        this.cache.stickyMessages = this.cache.stickyMessages || {};
        this.cache.securityLiveRecords = this.cache.securityLiveRecords || {};
        this.cache.entryConfigs   = this.cache.entryConfigs   || {};
        this.cache.entryPending   = this.cache.entryPending   || {};
        if (this.cache.botOwnerEntryRemote === undefined) this.cache.botOwnerEntryRemote = true;
        this.cache.dynamicStockSymbols = this.cache.dynamicStockSymbols || {};

        // Dynamic safety: ensure every key defined in DEFAULT_SCHEMA exists in this.cache
        let needsSave = false;
        for (const [key, defaultVal] of Object.entries(DEFAULT_SCHEMA)) {
          if (this.cache[key] === undefined) {
            this.cache[key] = Array.isArray(defaultVal) ? [] : typeof defaultVal === 'object' && defaultVal !== null ? { ...defaultVal } : defaultVal;
            needsSave = true;
          }
        }
        // Sync AI channel bindings & load separated cold snapshots file if present
        for (const cfg of Object.values(this.cache.guilds || {})) {
          if (!cfg || typeof cfg !== 'object') continue;
          const rawList = Array.isArray(cfg.aiChannelIds) ? cfg.aiChannelIds : [];
          const legacyId = cfg.aiChannelId ? [String(cfg.aiChannelId)] : [];
          const syncedAiIds = Array.from(new Set([...rawList, ...legacyId].map(String).filter(id => /^\d{15,22}$/.test(id)))).slice(0, 10);
          if (!Array.isArray(cfg.aiChannelIds) || cfg.aiChannelIds.length !== syncedAiIds.length || cfg.aiChannelIds.some((v, i) => v !== syncedAiIds[i])) {
            cfg.aiChannelIds = syncedAiIds;
            needsSave = true;
          }
          const primaryAi = syncedAiIds[0] || null;
          if ((cfg.aiChannelId || null) !== primaryAi) {
            cfg.aiChannelId = primaryAi;
            needsSave = true;
          }
          if (cfg.aiModeEnabled === undefined && syncedAiIds.length > 0) {
            cfg.aiModeEnabled = true;
            needsSave = true;
          }
        }

        if (fs.existsSync(SNAPSHOTS_FILE)) {
          try {
            const snapRaw = fs.readFileSync(SNAPSHOTS_FILE, 'utf8');
            const snapParsed = JSON.parse(snapRaw);
            for (const key of COLD_SNAPSHOT_KEYS) {
              if (snapParsed?.[key] && typeof snapParsed[key] === 'object') {
                const existingCount = Object.keys(this.cache[key] || {}).length;
                if (existingCount === 0) {
                  this.cache[key] = snapParsed[key];
                } else {
                  this.cache[key] = { ...snapParsed[key], ...this.cache[key] };
                }
              }
            }
          } catch (snapErr) {
            console.warn('[Database] snapshots.json parse warning:', snapErr?.message || snapErr);
          }
        } else {
          const hasInlineCold = COLD_SNAPSHOT_KEYS.some(k => Object.keys(this.cache[k] || {}).length > 0);
          if (hasInlineCold) {
            this._snapshotsDirty = true;
            this.saveSnapshots(100);
            needsSave = true;
          }
        }

        if (needsSave) {
          this.save();
        }
      } else {
        this.save();
      }

      this.rebuildFastLookups();
    } catch (error) {
      console.error('Error loading database:', error);
      if (!this._tryLoadSnapshotFiles()) {
        this.cache = structuredClone(DEFAULT_SCHEMA);
      }
      this._botBlacklistSet = new Set();
      this._spamPermittedSet = new Set();
      this._bannedServersSet = new Set();
      this._extraOwnersSets = new Map();
      this._whitelistIndex = new Map();
      this._botWhitelistSets = new Map();
    }
  }

  rebuildFastLookups() {
    this._botBlacklistSet = new Set(this.cache.botBlacklist || []);
    this._spamPermittedSet = new Set(this.cache.spamPermitted || []);
    this._bannedServersSet = new Set(this.cache.bannedServers || []);
    this._extraOwnersSets = new Map();
    this._whitelistIndex = new Map();
    this._botWhitelistSets = new Map();
    if (this.cache.botWhitelist) {
      for (const [gid, arr] of Object.entries(this.cache.botWhitelist)) {
        if (Array.isArray(arr) && arr.length > 0) {
          this._botWhitelistSets.set(gid, new Set(arr));
        }
      }
    }
    if (this.cache.extraOwners) {
      for (const [gid, arr] of Object.entries(this.cache.extraOwners)) {
        if (Array.isArray(arr) && arr.length > 0) {
          this._extraOwnersSets.set(gid, new Set(arr));
        }
      }
    }
  }

  async createLocalSnapshot() {
    try {
      const snap1Path = path.join(BACKUPS_DIR, 'db_backup_1.json');
      if (!this._coreDirtySinceSnapshot && fs.existsSync(snap1Path)) {
        return false;
      }
      if (!fs.existsSync(DB_FILE)) return false;
      const raw = await fs.promises.readFile(DB_FILE, 'utf8').catch(() => '');
      if (!raw || raw.length < 100) return false;
      let parsed = null;
      try { parsed = JSON.parse(raw); } catch { return false; }
      const m = this._scoreDbMetrics(parsed);
      if (m.guilds === 0) {
        return false;
      }

      if (!this._lastSnapMetrics && fs.existsSync(snap1Path)) {
        try {
          const snap1Raw = await fs.promises.readFile(snap1Path, 'utf8').catch(() => '');
          this._lastSnapMetrics = this._scoreDbMetrics(JSON.parse(snap1Raw));
        } catch {}
      }
      const s1 = this._lastSnapMetrics;
      if (s1 && ((s1.guilds - m.guilds) >= 10 || ((s1.sec - m.sec) >= 4 && (s1.wel - m.wel) >= 4))) {
        console.warn(`[Database] Refused to rotate healthy Ptero snapshots with shrunk db.json (${m.guilds}g/${m.sec}s/${m.wel}w vs snap1 ${s1.guilds}g/${s1.sec}s/${s1.wel}w).`);
        return false;
      }

      for (let i = 4; i >= 1; i--) {
        const src = path.join(BACKUPS_DIR, `db_backup_${i}.json`);
        const dst = path.join(BACKUPS_DIR, `db_backup_${i + 1}.json`);
        if (fs.existsSync(src)) await fs.promises.copyFile(src, dst).catch(() => {});
      }
      await fs.promises.writeFile(snap1Path, raw, 'utf8').catch(() => {});
      this._lastSnapMetrics = m;
      this._coreDirtySinceSnapshot = false;
      return true;
    } catch {
      return false;
    }
  }

  setAttackStateChecker(fn) {
    this.attackStateChecker = typeof fn === 'function' ? fn : null;
  }

  save(deferCount = 0, delayMs = 3500) {
    this.needsSave = true;
    this._coreDirtySinceSnapshot = true;
    if (this.saveTimeout) {
      if (delayMs < 100 && !this.attackStateChecker?.() && !this._fastSaveRequested) {
        clearTimeout(this.saveTimeout);
        this.saveTimeout = null;
      } else {
        return; // Debounce already in progress
      }
    }
    this._fastSaveRequested = delayMs < 100;

    this.saveTimeout = setTimeout(async () => {
      this.saveTimeout = null;
      this._fastSaveRequested = false;
      if (this.attackStateChecker?.() && deferCount < 6) {
        this.save(deferCount + 1);
        return;
      }
      if (this.isSaving) {
        this.save();
        return;
      }

      this.isSaving = true;
      this.needsSave = false;
      const startFlushEpoch = this._flushEpoch;

      try {
        // Persist ONLY lean operational core (<1.7MB vs 20.3MB) so hot writes never stall the event loop
        const dataStr = serializeSafeJson(extractCoreCache(this.cache));
        const tmpFile = `${DB_FILE}.${process.pid}.${++this._writeSeq}.tmp`;
        await fs.promises.writeFile(tmpFile, dataStr, 'utf8');
        if (this._flushEpoch !== startFlushEpoch) {
          await fs.promises.unlink(tmpFile).catch(() => {});
          return;
        }
        try {
          await fs.promises.rename(tmpFile, DB_FILE);
        } catch {
          await fs.promises.writeFile(DB_FILE, dataStr, 'utf8');
          await fs.promises.unlink(tmpFile).catch(() => {});
        }
        triggerMongoSave(this);
      } catch (error) {
        console.error('Error saving database:', error);
      } finally {
        this.isSaving = false;
        if (this.needsSave) this.save();
      }
    }, delayMs);
  }

  saveSnapshots(delayMs = 4500) {
    this._snapshotsDirty = true;
    this._needsSnapshotsSave = true;
    if (this._snapshotsTimeout) return;
    this._snapshotsTimeout = setTimeout(async () => {
      this._snapshotsTimeout = null;
      if (this.attackStateChecker?.()) {
        this.saveSnapshots(8000);
        return;
      }
      if (this._isSavingSnapshots) {
        this.saveSnapshots(delayMs);
        return;
      }
      this._isSavingSnapshots = true;
      this._needsSnapshotsSave = false;
      const startEpoch = this._snapshotsFlushEpoch;
      try {
        const snapStr = serializeSafeJson(extractColdSnapshots(this.cache));
        const tmpFile = `${SNAPSHOTS_FILE}.${process.pid}.${++this._snapshotsSeq}.tmp`;
        await fs.promises.writeFile(tmpFile, snapStr, 'utf8');
        if (this._snapshotsFlushEpoch !== startEpoch) {
          await fs.promises.unlink(tmpFile).catch(() => {});
          return;
        }
        try {
          await fs.promises.rename(tmpFile, SNAPSHOTS_FILE);
        } catch {
          await fs.promises.writeFile(SNAPSHOTS_FILE, snapStr, 'utf8');
          await fs.promises.unlink(tmpFile).catch(() => {});
        }
        this._snapshotsDirty = false;
      } catch (err) {
        console.error('[Database] Snapshot save error:', err?.message || err);
      } finally {
        this._isSavingSnapshots = false;
        if (this._needsSnapshotsSave) this.saveSnapshots(delayMs);
      }
    }, delayMs);
    this._snapshotsTimeout.unref?.();
  }

  flushSnapshotsSync() {
    if (this._snapshotsTimeout) {
      clearTimeout(this._snapshotsTimeout);
      this._snapshotsTimeout = null;
    }
    this._needsSnapshotsSave = false;
    this._snapshotsFlushEpoch += 1;
    try {
      const snapStr = serializeSafeJson(extractColdSnapshots(this.cache));
      const tmpFile = `${SNAPSHOTS_FILE}.${process.pid}.${++this._snapshotsSeq}.tmp`;
      fs.writeFileSync(tmpFile, snapStr, 'utf8');
      try {
        fs.renameSync(tmpFile, SNAPSHOTS_FILE);
      } catch {
        fs.writeFileSync(SNAPSHOTS_FILE, snapStr, 'utf8');
        try { fs.unlinkSync(tmpFile); } catch {}
      }
      this._snapshotsDirty = false;
      return true;
    } catch (error) {
      console.error('[Database] flushSnapshotsSync error:', error);
      return false;
    }
  }

  /**
   * Records a strictly monotonic local mutation timestamp for a critical domain
   * so conflict-safe cloud hydration never overwrites newer local state with stale MongoDB docs.
   */
  _touchDomain(domain) {
    if (!this.cache || typeof this.cache !== 'object') return 0;
    if (!this.cache._domainUpdatedAt || typeof this.cache._domainUpdatedAt !== 'object') {
      this.cache._domainUpdatedAt = {};
    }
    const prev = Number(this.cache._domainUpdatedAt[domain] || 0);
    const next = Math.max(Date.now(), Number.isFinite(prev) ? prev + 1 : 0);
    this.cache._domainUpdatedAt[domain] = next;
    return next;
  }

  getDomainUpdatedAt(domain) {
    const val = Number(this.cache?._domainUpdatedAt?.[domain] || 0);
    return Number.isFinite(val) ? val : 0;
  }

  /**
   * Near-immediate non-blocking flush for critical security writes (yields during active raids).
   */
  saveCritical() {
    if (this.attackStateChecker?.()) {
      this.save();
      return;
    }
    this.save(0, 25);
  }

  /**
   * Synchronously flushes lean live core cache to disk immediately (and snapshots if dirty).
   * Safe against BigInts and circular references.
   */
  flushSync() {
    if (this.saveTimeout) {
      clearTimeout(this.saveTimeout);
      this.saveTimeout = null;
    }
    this._fastSaveRequested = false;
    this.needsSave = false;
    this._flushEpoch += 1;
    this._coreDirtySinceSnapshot = true;
    try {
      const dataStr = serializeSafeJson(extractCoreCache(this.cache));
      const tmpFile = `${DB_FILE}.${process.pid}.${++this._writeSeq}.tmp`;
      fs.writeFileSync(tmpFile, dataStr, 'utf8');
      try {
        fs.renameSync(tmpFile, DB_FILE);
      } catch {
        fs.writeFileSync(DB_FILE, dataStr, 'utf8');
        try { fs.unlinkSync(tmpFile); } catch {}
      }
      if (this._snapshotsDirty) {
        this.flushSnapshotsSync();
      }
      triggerMongoSave(this);
      return true;
    } catch (error) {
      console.error('[Database] flushSync error:', error);
      return false;
    }
  }

  // Guild Configurations

  // ==========================================
  // AUTH TIERS
  // ==========================================
  getAuthRoles(guildId) {
    const config = this.getGuildConfig(guildId);
    if (!config.authRoles) {
      config.authRoles = { admin: [], mod: [], staff: [] };
      this.save();
    }
    return config.authRoles;
  }

  updateAuthRoles(guildId, tier, roleIds) {
    const config = this.getGuildConfig(guildId);
    if (!config.authRoles) config.authRoles = { admin: [], mod: [], staff: [] };
    config.authRoles[tier] = roleIds;
    this.save();
  }

  getPrefix(guildId) {
    if (!guildId) return process.env.DEFAULT_PREFIX || '!';
    return this.getGuildConfig(guildId)?.prefix || process.env.DEFAULT_PREFIX || '!';
  }

  getGuildConfig(guildId) {
    const existing = this.cache.guilds[guildId];
    if (existing && normalizedGuildConfigs.has(existing)) {
      return existing;
    }
    if (!existing) {
      this.cache.guilds[guildId] = {
        prefix: process.env.DEFAULT_PREFIX || '!',
        logChannel: null,
        voiceLogChannel: null,
        muteRoleId: null,
        quarantineRoleId: null,
        quarantineChannelId: null,
        quarantineVcId: null,
        quarantineCategoryId: null,
        homeVcId: null,
        inviteChannelId: null,
        stockChannelId: null,
        dailyStockEnabled: false,
        lastDailyStockSentDate: null,
        morningConfig: {
          enabled: false,
          channelId: null,
          ping: 'none',
          timezone: 'Asia/Kolkata',
          lastSentDate: null,
          scheduledTimeToday: null,
          customQuotes: []
        },
        linkBypassRoles: [],
        inviteBypassRoles: [],
        allowInvitesGlobally: false,
        antiSpamEnabled: false,
        antiSpamMentionEnabled: false,
        antiSpamMentionBypassRoles: [],
        antiLinkEnabled: false,
        antiInviteEnabled: false,
        wordFilterEnabled: false,
        bigFontsEnabled: false,
        antiFloodEnabled: false,
        automodBypasses: {},
        honeypotChannelId: null,
        honeypotTimeoutMinutes: 15,
        raidMode: false,
        raidAutoShield: false,
        raidJoinThreshold: 8,
        raidJoinWindowMs: 5000,
        preRaidVerificationLevel: null,
        twoFactorEmail: null,
        twoFactorVerified: false,
        pendingTwoFactorCode: null,
        antiNukeEnabled: false,
        securityEnabled: false,
        securityDbId: null,
        securityRegisteredAt: null,
        botOwnerBypass: false,
        firewallRoleId: null,
        unbypassableRoleId: null,
        athenFirewallRoleId: null,
        athenaUnbypassableRoleId: null,
        antinukeModules: Object.fromEntries(ALL_ANTINUKE_MODULE_KEYS.map(k => [k, false])),
        antiNukePunishment: 'ban',
        antiNukeThreshold: 1,
        maxWarnings: 3,
        blacklistWords: [],
        whitelist: { users: {}, roles: {} },
        allowedLinks: [],
        accentColor: null,
        rrDmsEnabled: true,
        serverLogs: {
          enabled: false,
          defaultChannelId: null,
          categoryId: null,
          modules: Object.fromEntries(ALL_SERVER_LOG_MODULES.map(k => [k, { enabled: true, channelId: null }]))
        },
        autonick: {
          enabled: false,
          prefix: '',
          suffix: ''
        },
        voiceRoleId: null,
        camModeVcIds: [],
        suppressedVoiceUsers: {},
        honeypotRoleId: null,
        gatekeeper: {
          enabled: false,
          minAgeHours: 24,
          requireAvatar: false,
          action: 'quarantine'
        },
        anomalyDetection: {
          enabled: true,
          threshold: 4,
          windowSeconds: 15,
          action: 'softlock'
        },
        dualKey: {
          enabled: false,
          protectedCommands: ['unbanall', 'emergency', 'wipeemojis', 'lockdown', 'nuke']
        },
        vcStatusEnabled: true,
        customBotVcStatus: null
      };
      this.save();
    } else {
      // Self-heal/Backwards compatibility check for existing configs
      const cfg = this.cache.guilds[guildId];
      let updated = false;

      if (cfg.securityEnabled === true && cfg.antiNukeEnabled === undefined) { cfg.antiNukeEnabled = true; updated = true; }
      if (cfg.antiNukeEnabled === true && cfg.securityEnabled === undefined) { cfg.securityEnabled = true; updated = true; }
      if (cfg.antiNukeEnabled === undefined) { cfg.antiNukeEnabled = false; updated = true; }
      if (cfg.securityEnabled === undefined) { cfg.securityEnabled = false; updated = true; }
      if (cfg.botOwnerBypass === undefined) { cfg.botOwnerBypass = false; updated = true; }
      if (cfg.antinukeModules === undefined) {
        cfg.antinukeModules = Object.fromEntries(ALL_ANTINUKE_MODULE_KEYS.map(k => [k, false]));
        updated = true;
      }

      // Synchronize Antinuke Firewall & all 34 Modules cleanly without clobbering explicit per-module settings
      const isSecured = Boolean(cfg.securityEnabled && cfg.antiNukeEnabled);

      if (!isSecured) {
        // IDLE MODE: When security/antinuke is not enabled, all 34 Anti-Nuke modules and persistence role IDs remain off.
        // Note: AutoMod settings (antiLink, antiInvite, antiFlood, antiSpam, etc.) are configured independently in !automod and must NOT be clobbered here.
        if (cfg.antiNukeEnabled) { cfg.antiNukeEnabled = false; updated = true; }
        if (cfg.securityEnabled) { cfg.securityEnabled = false; updated = true; }
        if (cfg.botOwnerBypass) { cfg.botOwnerBypass = false; updated = true; }
        if (cfg.firewallRoleId) { cfg.firewallRoleId = null; updated = true; }
        if (cfg.unbypassableRoleId) { cfg.unbypassableRoleId = null; updated = true; }
        if (cfg.athenFirewallRoleId) { cfg.athenFirewallRoleId = null; updated = true; }
        if (cfg.athenaUnbypassableRoleId) { cfg.athenaUnbypassableRoleId = null; updated = true; }
        if (!cfg.antinukeModules) { cfg.antinukeModules = {}; updated = true; }
        for (const k of ALL_ANTINUKE_MODULE_KEYS) {
          if (cfg.antinukeModules[k] !== false) {
            cfg.antinukeModules[k] = false;
            updated = true;
          }
        }
      } else {
        // ACTIVE MODE: Initialize any newly added (undefined) modules to true while respecting explicit admin toggles (false)
        if (!cfg.antinukeModules) { cfg.antinukeModules = {}; updated = true; }
        for (const k of ALL_ANTINUKE_MODULE_KEYS) {
          if (cfg.antinukeModules[k] === undefined) {
            cfg.antinukeModules[k] = true;
            updated = true;
          }
        }
        // Reconcile legacy split sentinel role IDs so already-configured servers stay synced across restarts
        const resolvedFw = cleanLogSnowflake(cfg.firewallRoleId) || cleanLogSnowflake(cfg.athenFirewallRoleId);
        const resolvedUnb = cleanLogSnowflake(cfg.unbypassableRoleId) || cleanLogSnowflake(cfg.athenaUnbypassableRoleId);
        if ((cfg.firewallRoleId || null) !== resolvedFw) { cfg.firewallRoleId = resolvedFw; updated = true; }
        if ((cfg.athenFirewallRoleId || null) !== resolvedFw) { cfg.athenFirewallRoleId = resolvedFw; updated = true; }
        if ((cfg.unbypassableRoleId || null) !== resolvedUnb) { cfg.unbypassableRoleId = resolvedUnb; updated = true; }
        if ((cfg.athenaUnbypassableRoleId || null) !== resolvedUnb) { cfg.athenaUnbypassableRoleId = resolvedUnb; updated = true; }
        if (cfg.antiSpamEnabled === undefined) { cfg.antiSpamEnabled = true; updated = true; }
        if (cfg.antiFloodEnabled === undefined) { cfg.antiFloodEnabled = true; updated = true; }

        // Mutual exclusivity for Link & Invite toggles only when security is active
        if (cfg.allowAllLinks === true) {
          if (cfg.antiLinkEnabled !== false) { cfg.antiLinkEnabled = false; updated = true; }
        } else if (cfg.antiLinkEnabled === false) {
          if (cfg.allowAllLinks !== true) { cfg.allowAllLinks = true; updated = true; }
        } else {
          if (cfg.antiLinkEnabled !== true) { cfg.antiLinkEnabled = true; updated = true; }
          if (cfg.allowAllLinks !== false) { cfg.allowAllLinks = false; updated = true; }
        }

        if (cfg.allowInvitesGlobally === true) {
          if (cfg.antiInviteEnabled !== false) { cfg.antiInviteEnabled = false; updated = true; }
        } else if (cfg.antiInviteEnabled === false) {
          if (cfg.allowInvitesGlobally !== true) { cfg.allowInvitesGlobally = true; updated = true; }
        } else {
          if (cfg.antiInviteEnabled !== true) { cfg.antiInviteEnabled = true; updated = true; }
          if (cfg.allowInvitesGlobally !== false) { cfg.allowInvitesGlobally = false; updated = true; }
        }
      }

      if (cfg.maxWarnings === undefined) { cfg.maxWarnings = 3; updated = true; }
      if (cfg.blacklistWords === undefined) { cfg.blacklistWords = []; updated = true; }
      if (cfg.whitelist === undefined || cfg.whitelist === null || Array.isArray(cfg.whitelist) || typeof cfg.whitelist !== 'object') {
        // Migrate old array format or missing whitelist object safely
        const oldData = cfg.whitelist;
        cfg.whitelist = { users: {}, roles: {} };
        if (Array.isArray(oldData)) {
          oldData.forEach(id => {
            cfg.whitelist.users[id] = { modules: ['all'], triggerLimit: 0, currentUsage: 0 };
          });
        }
        updated = true;
      } else if ('users' in cfg.whitelist || 'roles' in cfg.whitelist) {
        // Preserve existing users and/or roles even when one bucket is absent or empty-stripped
        const rawUsers = cfg.whitelist.users;
        const rawRoles = cfg.whitelist.roles;
        if (!rawUsers || typeof rawUsers !== 'object' || Array.isArray(rawUsers)) {
          cfg.whitelist.users = {};
          updated = true;
        }
        if (!rawRoles || typeof rawRoles !== 'object' || Array.isArray(rawRoles)) {
          cfg.whitelist.roles = {};
          updated = true;
        }
      } else {
        // Migrate flat legacy map ({ userId: ... }) without clobbering unknown shapes
        const oldData = cfg.whitelist;
        cfg.whitelist = { users: {}, roles: {} };
        Object.keys(oldData).forEach(id => {
          cfg.whitelist.users[id] = { modules: ['all'], triggerLimit: 0, currentUsage: 0 };
        });
        updated = true;
      }
      if (cfg.autonick === undefined) { cfg.autonick = { enabled: false, prefix: '', suffix: '', layout: '{name}' }; updated = true; }
      else if (cfg.autonick.layout === undefined) { cfg.autonick.layout = '{name}'; updated = true; }
      if (cfg.quarantineVcId === undefined) { cfg.quarantineVcId = null; updated = true; }
      if (cfg.quarantineCategoryId === undefined) { cfg.quarantineCategoryId = null; updated = true; }
      if (cfg.homeVcId === undefined) { cfg.homeVcId = null; updated = true; }
      if (cfg.theaterModeVcId === undefined) { cfg.theaterModeVcId = null; updated = true; }
      if (cfg.inviteChannelId === undefined) { cfg.inviteChannelId = null; updated = true; }
      if (cfg.stockChannelId === undefined) { cfg.stockChannelId = null; updated = true; }
      if (cfg.dailyStockEnabled === undefined) { cfg.dailyStockEnabled = false; updated = true; }
      if (cfg.morningConfig === undefined) {
        cfg.morningConfig = {
          enabled: false,
          channelId: null,
          ping: 'none',
          timezone: 'Asia/Kolkata',
          lastSentDate: null,
          scheduledTimeToday: null,
          customQuotes: []
        };
        updated = true;
      }
      if (cfg.lastDailyStockSentDate === undefined) { cfg.lastDailyStockSentDate = null; updated = true; }
      if (cfg.linkBypassRoles === undefined) { cfg.linkBypassRoles = []; updated = true; }
      if (cfg.inviteBypassRoles === undefined) { cfg.inviteBypassRoles = []; updated = true; }
      if (cfg.allowInvitesGlobally === undefined) { cfg.allowInvitesGlobally = false; updated = true; }
      if (cfg.antiNukePunishment === undefined) { cfg.antiNukePunishment = 'ban'; updated = true; }
      if (cfg.antiNukeThreshold === undefined) { cfg.antiNukeThreshold = 1; updated = true; }
      if (cfg.antiLinkEnabled === undefined) { cfg.antiLinkEnabled = false; updated = true; }
        if (cfg.wordFilterEnabled === undefined) { cfg.wordFilterEnabled = isSecured; updated = true; }
        if (cfg.bigFontsEnabled === undefined) { cfg.bigFontsEnabled = isSecured; updated = true; }
        if (cfg.antiFloodEnabled === undefined) { cfg.antiFloodEnabled = isSecured; updated = true; }
        if (cfg.automodBypasses === undefined) { cfg.automodBypasses = {}; updated = true; }
        if (cfg.honeypotChannelId === undefined) { cfg.honeypotChannelId = null; updated = true; }
        if (cfg.honeypotTimeoutMinutes === undefined) { cfg.honeypotTimeoutMinutes = 15; updated = true; }
      if (cfg.antiSpamMentionEnabled === undefined) { cfg.antiSpamMentionEnabled = false; updated = true; }
      if (cfg.antiSpamMentionBypassRoles === undefined) { cfg.antiSpamMentionBypassRoles = []; updated = true; }
      if (cfg.antiInviteEnabled === undefined) { cfg.antiInviteEnabled = isSecured; updated = true; }
      if (cfg.allowedLinks === undefined) { cfg.allowedLinks = []; updated = true; }
      if (cfg.accentColor === undefined) { cfg.accentColor = null; updated = true; }
      if (cfg.rrDmsEnabled === undefined) { cfg.rrDmsEnabled = true; updated = true; }
      if (cfg.serverLogs === undefined) {
        cfg.serverLogs = {
          enabled: false,
          defaultChannelId: null,
          categoryId: null,
          modules: Object.fromEntries(ALL_SERVER_LOG_MODULES.map(k => [k, { enabled: true, channelId: null }]))
        };
        updated = true;
      } else {
        if (!cfg.serverLogs.modules || typeof cfg.serverLogs.modules !== 'object') {
          cfg.serverLogs.modules = {};
          updated = true;
        }
        for (const modKey of ALL_SERVER_LOG_MODULES) {
          if (!cfg.serverLogs.modules[modKey] || typeof cfg.serverLogs.modules[modKey] !== 'object') {
            cfg.serverLogs.modules[modKey] = { enabled: true, channelId: null };
            updated = true;
          }
        }
      }

      // Sanitize corrupted/non-snowflake channel IDs & synchronize split logging keys cleanly
      const cleanSec = cleanLogSnowflake(cfg.securityLogChannelId);
      const cleanLegLog = cleanLogSnowflake(cfg.logChannel);
      const resolvedSecLog = cleanSec || cleanLegLog || null;
      if (cfg.securityLogChannelId !== resolvedSecLog) { cfg.securityLogChannelId = resolvedSecLog; updated = true; }
      if (cfg.logChannel !== resolvedSecLog) { cfg.logChannel = resolvedSecLog; updated = true; }

      const cleanSlDefault = cleanLogSnowflake(cfg.serverLogs.defaultChannelId);
      if ((cfg.serverLogs.defaultChannelId || null) !== cleanSlDefault) {
        cfg.serverLogs.defaultChannelId = cleanSlDefault;
        updated = true;
      }
      const cleanSlCategory = cleanLogSnowflake(cfg.serverLogs.categoryId);
      if ((cfg.serverLogs.categoryId || null) !== cleanSlCategory) {
        cfg.serverLogs.categoryId = cleanSlCategory;
        updated = true;
      }
      for (const modKey of ALL_SERVER_LOG_MODULES) {
        const modObj = cfg.serverLogs.modules[modKey];
        const cleanModCh = cleanLogSnowflake(modObj.channelId);
        if ((modObj.channelId || null) !== cleanModCh) {
          modObj.channelId = cleanModCh;
          updated = true;
        }
      }

      const cleanInvCh = cleanLogSnowflake(cfg.inviteChannelId)
        || cleanLogSnowflake(cfg.inviteLogChannelId)
        || cleanLogSnowflake(cfg.serverLogs.modules.invites?.channelId);
      if ((cfg.inviteChannelId || null) !== cleanInvCh) { cfg.inviteChannelId = cleanInvCh; updated = true; }
      if ((cfg.serverLogs.modules.invites.channelId || null) !== cleanInvCh) {
        cfg.serverLogs.modules.invites.channelId = cleanInvCh;
        updated = true;
      }

      const cleanMsgDelCh = cleanLogSnowflake(cfg.serverLogs.modules.msgDeletes?.channelId)
        || cleanLogSnowflake(cfg.msgDeleteLogChannelId)
        || cleanLogSnowflake(cfg.deleteLogChannelId);
      if ((cfg.serverLogs.modules.msgDeletes.channelId || null) !== cleanMsgDelCh) {
        cfg.serverLogs.modules.msgDeletes.channelId = cleanMsgDelCh;
        updated = true;
      }

      const cleanVoiceCh = cleanLogSnowflake(cfg.voiceLogChannel) || cleanLogSnowflake(cfg.serverLogs.modules.voice?.channelId);
      if ((cfg.voiceLogChannel || null) !== cleanVoiceCh) { cfg.voiceLogChannel = cleanVoiceCh; updated = true; }
      if ((cfg.serverLogs.modules.voice.channelId || null) !== cleanVoiceCh) {
        cfg.serverLogs.modules.voice.channelId = cleanVoiceCh;
        updated = true;
      }
      if (cfg.vcStatusEnabled === undefined) { cfg.vcStatusEnabled = true; updated = true; }
      if (cfg.customBotVcStatus === undefined) { cfg.customBotVcStatus = null; updated = true; }
      if (cfg.musicChannelId === undefined) { cfg.musicChannelId = null; updated = true; }
      if (cfg.musicMessageId === undefined) { cfg.musicMessageId = null; updated = true; }
      if (cfg.musicCoverImage === undefined) { cfg.musicCoverImage = null; updated = true; }
      if (cfg.youtubeNotifiers === undefined) { cfg.youtubeNotifiers = []; updated = true; }
      if (cfg.autoroleIds === undefined) { 
        cfg.autoroleIds = []; 
        if (cfg.autoroleId) {
          cfg.autoroleIds.push(cfg.autoroleId);
          delete cfg.autoroleId;
        }
        updated = true; 
      }
      if (cfg.honeypotRoleId === undefined) { cfg.honeypotRoleId = null; updated = true; }
      if (!Array.isArray(cfg.camModeVcIds)) { cfg.camModeVcIds = []; updated = true; }
      if (!cfg.suppressedVoiceUsers || typeof cfg.suppressedVoiceUsers !== 'object' || Array.isArray(cfg.suppressedVoiceUsers)) {
        cfg.suppressedVoiceUsers = {};
        updated = true;
      }
      if (!cfg.gatekeeper) {
        cfg.gatekeeper = { enabled: false, minAgeHours: 24, requireAvatar: false, action: 'quarantine' };
        updated = true;
      }
      if (!cfg.anomalyDetection) {
        cfg.anomalyDetection = { enabled: true, threshold: 4, windowSeconds: 15, action: 'softlock' };
        updated = true;
      }
      if (!cfg.dualKey) {
        cfg.dualKey = { enabled: false, protectedCommands: ['unbanall', 'emergency', 'wipeemojis', 'lockdown', 'nuke'] };
        updated = true;
      }
      const rawAiList = Array.isArray(cfg.aiChannelIds) ? cfg.aiChannelIds : [];
      const legacyAi = cfg.aiChannelId ? [String(cfg.aiChannelId)] : [];
      const syncedAi = Array.from(new Set([...rawAiList, ...legacyAi].map(String).filter(id => /^\d{15,22}$/.test(id)))).slice(0, 10);
      if (!Array.isArray(cfg.aiChannelIds) || cfg.aiChannelIds.length !== syncedAi.length || cfg.aiChannelIds.some((v, i) => v !== syncedAi[i])) {
        cfg.aiChannelIds = syncedAi;
        updated = true;
      }
      if ((cfg.aiChannelId || null) !== (syncedAi[0] || null)) {
        cfg.aiChannelId = syncedAi[0] || null;
        updated = true;
      }
      if (cfg.aiModeEnabled === undefined && syncedAi.length > 0) {
        cfg.aiModeEnabled = true;
        updated = true;
      }
      if (cfg.aiMentionEnabled === undefined) {
        cfg.aiMentionEnabled = true;
        updated = true;
      }

      if (updated) this.save();
    }
    const finalCfg = this.cache.guilds[guildId];
    if (finalCfg) normalizedGuildConfigs.add(finalCfg);
    return finalCfg;
  }

  updateGuildConfig(guildId, updates) {
    const config = this.getGuildConfig(guildId);
    const { antinukeModules, ...restUpdates } = updates || {};
    if (antinukeModules && typeof antinukeModules === 'object') {
      config.antinukeModules = { ...(config.antinukeModules || {}), ...antinukeModules };
    }
    // Automatically synchronize mutually exclusive link & invite flags
    if (restUpdates.allowAllLinks !== undefined && restUpdates.antiLinkEnabled === undefined) {
      restUpdates.antiLinkEnabled = !restUpdates.allowAllLinks;
    } else if (restUpdates.antiLinkEnabled !== undefined && restUpdates.allowAllLinks === undefined) {
      restUpdates.allowAllLinks = !restUpdates.antiLinkEnabled;
    }
    if (restUpdates.allowInvitesGlobally !== undefined && restUpdates.antiInviteEnabled === undefined) {
      restUpdates.antiInviteEnabled = !restUpdates.allowInvitesGlobally;
    } else if (restUpdates.antiInviteEnabled !== undefined && restUpdates.allowInvitesGlobally === undefined) {
      restUpdates.allowInvitesGlobally = !restUpdates.antiInviteEnabled;
    }
    // Synchronize multi-channel aiChannelIds <-> legacy primary aiChannelId
    if (Array.isArray(restUpdates.aiChannelIds)) {
      const cleanedIds = Array.from(new Set(restUpdates.aiChannelIds.map(String).filter(id => /^\d{15,22}$/.test(id)))).slice(0, 10);
      restUpdates.aiChannelIds = cleanedIds;
      if (restUpdates.aiChannelId === undefined) {
        restUpdates.aiChannelId = cleanedIds[0] || null;
      }
    } else if (restUpdates.aiChannelId !== undefined) {
      const single = restUpdates.aiChannelId ? String(restUpdates.aiChannelId) : null;
      restUpdates.aiChannelId = single;
      restUpdates.aiChannelIds = single ? [single] : [];
    }

    // Synchronize Security Log (securityLogChannelId <-> logChannel)
    if (restUpdates.securityLogChannelId !== undefined && restUpdates.logChannel === undefined) {
      const secId = cleanLogSnowflake(restUpdates.securityLogChannelId);
      restUpdates.securityLogChannelId = secId;
      restUpdates.logChannel = secId;
    } else if (restUpdates.logChannel !== undefined && restUpdates.securityLogChannelId === undefined) {
      const secId = cleanLogSnowflake(restUpdates.logChannel);
      restUpdates.logChannel = secId;
      restUpdates.securityLogChannelId = secId;
    }

    // Synchronize Invite & Voice log channels <-> ServerLogs module overrides bidirectionally
    const hasExplicitSl = restUpdates.serverLogs !== undefined && typeof restUpdates.serverLogs === 'object' && restUpdates.serverLogs !== null;
    if (hasExplicitSl) {
      const prevSl = config.serverLogs || {};
      const nextSl = {
        ...prevSl,
        ...restUpdates.serverLogs,
        defaultChannelId: restUpdates.serverLogs.defaultChannelId !== undefined
          ? cleanLogSnowflake(restUpdates.serverLogs.defaultChannelId)
          : cleanLogSnowflake(prevSl.defaultChannelId),
        categoryId: restUpdates.serverLogs.categoryId !== undefined
          ? cleanLogSnowflake(restUpdates.serverLogs.categoryId)
          : cleanLogSnowflake(prevSl.categoryId),
        modules: { ...(prevSl.modules || {}), ...(restUpdates.serverLogs.modules || {}) }
      };
      restUpdates.serverLogs = nextSl;

      if (restUpdates.inviteChannelId === undefined && restUpdates.serverLogs.modules?.invites !== undefined) {
        const modInvCh = cleanLogSnowflake(nextSl.modules.invites?.channelId);
        nextSl.modules.invites = { ...(prevSl.modules?.invites || { enabled: true }), ...nextSl.modules.invites, channelId: modInvCh };
        restUpdates.inviteChannelId = modInvCh;
      }
      if (restUpdates.voiceLogChannel === undefined && restUpdates.serverLogs.modules?.voice !== undefined) {
        const modVcCh = cleanLogSnowflake(nextSl.modules.voice?.channelId);
        nextSl.modules.voice = { ...(prevSl.modules?.voice || { enabled: true }), ...nextSl.modules.voice, channelId: modVcCh };
        restUpdates.voiceLogChannel = modVcCh;
      }
    }

    if (restUpdates.inviteChannelId !== undefined) {
      const invId = cleanLogSnowflake(restUpdates.inviteChannelId);
      restUpdates.inviteChannelId = invId;
      const baseSl = restUpdates.serverLogs || config.serverLogs || { enabled: false, defaultChannelId: null, categoryId: null, modules: {} };
      restUpdates.serverLogs = {
        ...baseSl,
        ...(invId ? { enabled: true } : {}),
        modules: {
          ...(baseSl.modules || {}),
          invites: {
            ...(baseSl.modules?.invites || {}),
            enabled: invId ? true : (baseSl.modules?.invites?.enabled !== false),
            channelId: invId
          }
        }
      };
    }

    if (restUpdates.voiceLogChannel !== undefined) {
      const vcLogId = cleanLogSnowflake(restUpdates.voiceLogChannel);
      restUpdates.voiceLogChannel = vcLogId;
      const baseSl = restUpdates.serverLogs || config.serverLogs || { enabled: false, defaultChannelId: null, categoryId: null, modules: {} };
      restUpdates.serverLogs = {
        ...baseSl,
        ...(vcLogId ? { enabled: true } : {}),
        modules: {
          ...(baseSl.modules || {}),
          voice: {
            ...(baseSl.modules?.voice || {}),
            enabled: vcLogId ? true : (baseSl.modules?.voice?.enabled !== false),
            channelId: vcLogId
          }
        }
      };
    }
    if (restUpdates.whitelist !== undefined && typeof restUpdates.whitelist === 'object' && restUpdates.whitelist !== null && !Array.isArray(restUpdates.whitelist)) {
      restUpdates.whitelist = {
        users: (restUpdates.whitelist.users && typeof restUpdates.whitelist.users === 'object' && !Array.isArray(restUpdates.whitelist.users))
          ? { ...restUpdates.whitelist.users }
          : { ...(config.whitelist?.users || {}) },
        roles: (restUpdates.whitelist.roles && typeof restUpdates.whitelist.roles === 'object' && !Array.isArray(restUpdates.whitelist.roles))
          ? { ...restUpdates.whitelist.roles }
          : { ...(config.whitelist?.roles || {}) }
      };
    }
    Object.assign(config, restUpdates);
    normalizedGuildConfigs.delete(config);
    if (restUpdates.whitelist !== undefined) {
      this._whitelistIndex?.delete(guildId);
    }
    this.getGuildConfig(guildId);
    this._touchDomain(`guilds:${guildId}`);

    const isCriticalSecurityUpdate = Boolean(
      (antinukeModules && typeof antinukeModules === 'object') ||
      restUpdates.securityEnabled !== undefined ||
      restUpdates.antiNukeEnabled !== undefined ||
      restUpdates.pendingTwoFactorCode !== undefined ||
      restUpdates.twoFactorVerified !== undefined ||
      restUpdates.twoFactorEmail !== undefined ||
      restUpdates.whitelist !== undefined ||
      restUpdates.automodBypasses !== undefined ||
      restUpdates.linkBypassRoles !== undefined ||
      restUpdates.inviteBypassRoles !== undefined ||
      restUpdates.antiSpamMentionBypassRoles !== undefined ||
      restUpdates.antiNukePunishment !== undefined ||
      restUpdates.antiNukeThreshold !== undefined ||
      restUpdates.allowedLinks !== undefined ||
      restUpdates.blacklistWords !== undefined ||
      restUpdates.antiLinkEnabled !== undefined ||
      restUpdates.allowAllLinks !== undefined ||
      restUpdates.antiInviteEnabled !== undefined ||
      restUpdates.allowInvitesGlobally !== undefined ||
      restUpdates.antiSpamEnabled !== undefined ||
      restUpdates.antiSpamMentionEnabled !== undefined ||
      restUpdates.antiFloodEnabled !== undefined ||
      restUpdates.wordFilterEnabled !== undefined ||
      restUpdates.bigFontsEnabled !== undefined ||
      restUpdates.hiddenUrlEnabled !== undefined ||
      restUpdates.fileCheckEnabled !== undefined ||
      restUpdates.selfbotDetectionEnabled !== undefined ||
      restUpdates.aiToxicityEnabled !== undefined ||
      restUpdates.botOwnerBypass !== undefined ||
      restUpdates.firewallRoleId !== undefined ||
      restUpdates.unbypassableRoleId !== undefined ||
      restUpdates.athenaUnbypassableRoleId !== undefined ||
      restUpdates.securityDbId !== undefined ||
      restUpdates.securityRegisteredAt !== undefined ||
      restUpdates.suppressedVoiceUsers !== undefined ||
      restUpdates.serverLogs !== undefined ||
      restUpdates.inviteChannelId !== undefined ||
      restUpdates.voiceLogChannel !== undefined ||
      restUpdates.logChannel !== undefined ||
      restUpdates.securityLogChannelId !== undefined ||
      restUpdates.globalActionLogChannel !== undefined ||
      restUpdates.vcStatusEnabled !== undefined ||
      restUpdates.customBotVcStatus !== undefined
    );

    if (isCriticalSecurityUpdate) {
      this.saveCritical();
      import('./utils/mongoSync.js').then((m) => m.syncGuildConfigToMongoNow?.(this, guildId)).catch(() => null);
    } else {
      this.save();
    }
    return config;
  }

  ensureSecurityDbId(guildId, { deferSave = false } = {}) {
    if (!guildId) return null;
    const cfg = this.getGuildConfig(guildId);
    if (cfg?.securityDbId && /^ATH-SEC-[A-F0-9]{12}$/.test(String(cfg.securityDbId))) {
      return String(cfg.securityDbId);
    }
    const existingIds = new Set(
      Object.values(this.cache.guilds || {})
        .map(g => (g?.securityDbId ? String(g.securityDbId).toUpperCase() : null))
        .filter(Boolean)
    );
    let candidate = null;
    for (let i = 0; i < 16; i++) {
      const next = `ATH-SEC-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
      if (!existingIds.has(next)) {
        candidate = next;
        break;
      }
    }
    if (!candidate) {
      candidate = `ATH-SEC-${crypto.createHash('sha256').update(`${guildId}:${Date.now()}:${Math.random()}`).digest('hex').slice(0, 12).toUpperCase()}`;
    }
    const registeredAt = cfg?.securityRegisteredAt || Date.now();
    if (deferSave) {
      cfg.securityDbId = candidate;
      cfg.securityRegisteredAt = registeredAt;
      return candidate;
    }
    this.updateGuildConfig(guildId, {
      securityDbId: candidate,
      securityRegisteredAt: registeredAt
    });
    return candidate;
  }

  findGuildBySecurityDbId(securityDbId) {
    if (!securityDbId) return null;
    const target = String(securityDbId).trim().toUpperCase();
    if (!/^ATH-SEC-[A-F0-9]{12}$/.test(target)) return null;
    for (const [guildId, cfg] of Object.entries(this.cache.guilds || {})) {
      if (String(cfg?.securityDbId || '').toUpperCase() === target) {
        return { guildId, config: cfg };
      }
    }
    return null;
  }

  getVoiceRole(guildId) {
    if (!guildId) return null;
    return this.getGuildConfig(guildId)?.voiceRoleId || null;
  }

  setVoiceRole(guildId, roleId) {
    if (!guildId) return null;
    return this.updateGuildConfig(guildId, { voiceRoleId: roleId || null });
  }

  getCamModeVcs(guildId) {
    if (!guildId) return [];
    const list = this.getGuildConfig(guildId)?.camModeVcIds;
    if (!Array.isArray(list)) return [];
    return Array.from(new Set(list.filter(Boolean).map(String)));
  }

  getAiChannels(guildId) {
    if (!guildId) return [];
    const cfg = this.getGuildConfig(guildId);
    const list = Array.isArray(cfg?.aiChannelIds) ? cfg.aiChannelIds : [];
    const primary = cfg?.aiChannelId ? [String(cfg.aiChannelId)] : [];
    return Array.from(new Set([...list, ...primary].filter(id => /^\d{15,22}$/.test(String(id)))));
  }

  isAiChannel(guildId, channelId) {
    if (!guildId || !channelId) return false;
    return this.getAiChannels(guildId).includes(String(channelId));
  }

  setAiChannels(guildId, channelIds = [], extra = {}) {
    if (!guildId) return null;
    const cleaned = Array.from(new Set((channelIds || []).map(String).filter(id => /^\d{15,22}$/.test(id)))).slice(0, 10);
    return this.updateGuildConfig(guildId, {
      aiChannelIds: cleaned,
      aiChannelId: cleaned[0] || null,
      ...extra
    });
  }

  isCamModeVc(guildId, channelId) {
    if (!guildId || !channelId) return false;
    return this.getCamModeVcs(guildId).includes(String(channelId));
  }

  enableCamModeVc(guildId, channelId) {
    if (!guildId || !channelId) return { added: false, list: [] };
    const cid = String(channelId);
    const current = this.getCamModeVcs(guildId);
    if (current.includes(cid)) {
      return { added: false, list: current };
    }
    const next = [...current, cid];
    this.updateGuildConfig(guildId, { camModeVcIds: next });
    return { added: true, list: next };
  }

  disableCamModeVc(guildId, channelId = null) {
    if (!guildId) return { removed: false, removedIds: [], list: [] };
    const current = this.getCamModeVcs(guildId);
    if (channelId === 'all' || channelId === null) {
      if (current.length === 0) return { removed: false, removedIds: [], list: [] };
      this.updateGuildConfig(guildId, { camModeVcIds: [] });
      return { removed: true, removedIds: current, list: [] };
    }
    const cid = String(channelId);
    if (!current.includes(cid)) return { removed: false, removedIds: [], list: current };
    const next = current.filter(id => id !== cid);
    this.updateGuildConfig(guildId, { camModeVcIds: next });
    return { removed: true, removedIds: [cid], list: next };
  }

  getVoiceSuppressionMap(guildId) {
    if (!guildId) return {};
    const raw = this.getGuildConfig(guildId)?.suppressedVoiceUsers;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    return { ...raw };
  }

  getVoiceSuppressedUsers(guildId) {
    const map = this.getVoiceSuppressionMap(guildId);
    return Object.values(map)
      .filter((e) => e && /^\d{15,22}$/.test(String(e.userId || '')))
      .sort((a, b) => Number(b.addedAt || 0) - Number(a.addedAt || 0));
  }

  getVoiceSuppressionEntry(guildId, userId) {
    if (!guildId || !userId) return null;
    const uid = String(userId).trim();
    const map = this.getGuildConfig(guildId)?.suppressedVoiceUsers;
    if (!map || typeof map !== 'object') return null;
    return map[uid] || null;
  }

  isVoiceSuppressed(guildId, userId) {
    return Boolean(this.getVoiceSuppressionEntry(guildId, userId));
  }

  addVoiceSuppressions(guildId, userIds = [], meta = {}) {
    if (!guildId) return { addedIds: [], updatedIds: [], list: [] };
    const current = this.getVoiceSuppressionMap(guildId);
    const mode = meta.mode === 'deafen' ? 'deafen' : 'mute';
    const addedBy = meta.addedBy ? String(meta.addedBy) : null;
    const reason = meta.reason ? String(meta.reason).slice(0, 180) : '';
    const now = Date.now();
    const addedIds = [];
    const updatedIds = [];

    for (const rawId of (Array.isArray(userIds) ? userIds : [userIds])) {
      const uid = String(rawId || '').replace(/[<@!>]/g, '').trim();
      if (!/^\d{15,22}$/.test(uid)) continue;
      const existed = Boolean(current[uid]);
      current[uid] = {
        userId: uid,
        mode,
        addedBy: addedBy || current[uid]?.addedBy || null,
        addedAt: current[uid]?.addedAt || now,
        updatedAt: now,
        reason: reason || current[uid]?.reason || ''
      };
      if (existed) updatedIds.push(uid);
      else addedIds.push(uid);
    }

    if (addedIds.length > 0 || updatedIds.length > 0) {
      this.updateGuildConfig(guildId, { suppressedVoiceUsers: current });
    }
    return { addedIds, updatedIds, list: this.getVoiceSuppressedUsers(guildId) };
  }

  removeVoiceSuppressions(guildId, userIds = []) {
    if (!guildId) return { removedIds: [], list: [] };
    const current = this.getVoiceSuppressionMap(guildId);
    const removedIds = [];

    for (const rawId of (Array.isArray(userIds) ? userIds : [userIds])) {
      const uid = String(rawId || '').replace(/[<@!>]/g, '').trim();
      if (uid && current[uid]) {
        delete current[uid];
        removedIds.push(uid);
      }
    }

    if (removedIds.length > 0) {
      this.updateGuildConfig(guildId, { suppressedVoiceUsers: current });
    }
    return { removedIds, list: this.getVoiceSuppressedUsers(guildId) };
  }

  clearVoiceSuppressions(guildId) {
    if (!guildId) return { removedIds: [] };
    const current = this.getVoiceSuppressionMap(guildId);
    const removedIds = Object.keys(current).filter((k) => /^\d{15,22}$/.test(k));
    if (removedIds.length > 0) {
      this.updateGuildConfig(guildId, { suppressedVoiceUsers: {} });
    }
    return { removedIds };
  }

  // Reaction Roles
  getReactionRoleMenu(messageId) {
    return this.cache.reactionRoles[messageId];
  }

  saveReactionRoleMenu(messageId, data) {
    this.cache.reactionRoles[messageId] = data;
    this.save();
  }

  deleteReactionRoleMenu(messageId) {
    if (this.cache.reactionRoles[messageId]) {
      delete this.cache.reactionRoles[messageId];
      this.save();
    }
  }

  // -------------------------
  // News Feeds Configuration
  // -------------------------
  getNewsConfig(guildId) {
    if (!this.cache.newsFeeds[guildId]) {
      this.cache.newsFeeds[guildId] = { channelId: null, roleId: null, feeds: [], lastGuids: [] };
      this.save();
    }
    return this.cache.newsFeeds[guildId];
  }

  setNewsSetup(guildId, channelId, roleId) {
    const cfg = this.getNewsConfig(guildId);
    cfg.channelId = channelId;
    cfg.roleId = roleId;
    this.save();
  }

  addNewsFeed(guildId, name, url) {
    if (typeof name === 'object' && name !== null) {
      url = name.url;
      name = name.name;
    }
    const cfg = this.getNewsConfig(guildId);
    if (!cfg.feeds.find(f => f.url === url)) {
      cfg.feeds.push({ name, url });
      this.save();
      return true;
    }
    return false;
  }

  removeNewsFeed(guildId, url) {
    const cfg = this.getNewsConfig(guildId);
    const initialLen = cfg.feeds.length;
    cfg.feeds = cfg.feeds.filter(f => f.url !== url);
    if (cfg.feeds.length < initialLen) {
      this.save();
      return true;
    }
    return false;
  }

  updateNewsGuids(guildId, guidsArray) {
    const cfg = this.getNewsConfig(guildId);
    // Keep only the last 200 guids to prevent infinite DB growth
    cfg.lastGuids = [...new Set([...guidsArray, ...cfg.lastGuids])].slice(0, 200);
    this.save();
  }

  // -------------------------
  // Server Stats
  // -------------------------
  getServerStats(guildId) {
    return this.cache.serverStats[guildId] || null;
  }

  saveServerStats(guildId, data) {
    if (!this.cache.serverStats) this.cache.serverStats = {};
    this.cache.serverStats[guildId] = data;
    this._touchDomain(`serverStats:${guildId}`);
    this.flushSync();
    import('./utils/mongoSync.js').then((m) => m.syncServerStatsToMongoNow?.(this, guildId)).catch(() => null);
    return data;
  }

  deleteServerStats(guildId) {
    if (this.cache.serverStats && this.cache.serverStats[guildId]) {
      delete this.cache.serverStats[guildId];
      this._touchDomain(`serverStats:${guildId}`);
      this.flushSync();
      import('./utils/mongoSync.js').then((m) => m.syncServerStatsToMongoNow?.(this, guildId)).catch(() => null);
    }
  }

  _getWhitelistIndex(guildId, whitelistObj) {
    if (!this._whitelistIndex) this._whitelistIndex = new Map();
    let idx = this._whitelistIndex.get(guildId);
    if (idx && idx.ref === whitelistObj) return idx;

    const usersAll = new Set();
    const usersMod = new Map();
    const rolesAll = new Set();
    const rolesMod = new Map();
    let hasLimited = false;

    const addEntry = (id, data, allSet, modMap) => {
      if (!data || !Array.isArray(data.modules) || data.modules.length === 0) return;
      if (data.triggerLimit > 0) hasLimited = true;
      let modsSet = modMap.get(id);
      for (const m of data.modules) {
        const lm = String(m).toLowerCase().trim();
        if (lm === 'all') {
          allSet.add(id);
        } else {
          if (!modsSet) {
            modsSet = new Set();
            modMap.set(id, modsSet);
          }
          modsSet.add(lm);
          const aliased = WHITELIST_EVENT_ALIAS[lm];
          if (aliased) modsSet.add(aliased);
        }
      }
    };

    if (whitelistObj?.users) {
      for (const [uid, uData] of Object.entries(whitelistObj.users)) {
        addEntry(uid, uData, usersAll, usersMod);
      }
    }
    if (whitelistObj?.roles) {
      for (const [rid, rData] of Object.entries(whitelistObj.roles)) {
        addEntry(rid, rData, rolesAll, rolesMod);
      }
    }

    idx = { ref: whitelistObj, usersAll, usersMod, rolesAll, rolesMod, hasLimited };
    this._whitelistIndex.set(guildId, idx);
    return idx;
  }

  // Whitelist Manager
  isWhitelisted(guild, memberOrId, eventType = 'all', options = {}) {
    if (!guild || !memberOrId) return false;
    const userId = typeof memberOrId === 'string'
      ? memberOrId
      : (memberOrId.id || memberOrId.user?.id);
    if (!userId) return false;
    if (userId === guild.ownerId) return true; // Owner is always immune/whitelisted

    // All Bot Owners (primary, secondary, hardcoded) are ALWAYS whitelisted/immune
    if (isRootBotOwnerId(userId)) return true;

    const rawEvt = String(eventType || 'all').toLowerCase().trim();
    const canonicalEvt = WHITELIST_EVENT_ALIAS[rawEvt] || rawEvt;

    // Extra owners are whitelisted/immune for everything EXCEPT bot addition (Server/Bot Owner only)
    if (this.isExtraOwner(guild.id, userId)) {
      return canonicalEvt !== 'antibotadd';
    }
    // Bot additions are strictly Server/Bot Owner (or explicit !botwhitelist) — never grantable via !wl modules
    if (canonicalEvt === 'antibotadd') return false;

    const config = this.getGuildConfig(guild.id);
    if (!config.whitelist) return false;
    const idx = this._getWhitelistIndex(guild.id, config.whitelist);

    const resolvedMember = (typeof memberOrId === 'object' && memberOrId?.roles)
      ? memberOrId
      : guild.members?.cache?.get?.(userId);

    // O(1) zero-allocation hot path when no limited triggers exist on this guild
    if (!idx.hasLimited) {
      if (canonicalEvt !== 'antibotadd' && idx.usersAll.has(userId)) return true;
      const uMods = idx.usersMod.get(userId);
      if (uMods && (uMods.has(rawEvt) || (canonicalEvt !== 'all' && uMods.has(canonicalEvt)) || (canonicalEvt === 'antinuke' && uMods.has('antinuke')))) {
        return true;
      }
      if (!options?.ignoreRoles && resolvedMember?.roles) {
        if (resolvedMember.roles.cache?.has) {
          if (canonicalEvt !== 'antibotadd') {
            for (const rid of idx.rolesAll) {
              if (resolvedMember.roles.cache.has(rid)) return true;
            }
          }
          for (const [rid, rMods] of idx.rolesMod) {
            if (resolvedMember.roles.cache.has(rid) && (rMods.has(rawEvt) || (canonicalEvt !== 'all' && rMods.has(canonicalEvt)) || (canonicalEvt === 'antinuke' && rMods.has('antinuke')))) {
              return true;
            }
          }
        } else if (Array.isArray(resolvedMember.roles)) {
          for (const rid of resolvedMember.roles) {
            if (canonicalEvt !== 'antibotadd' && idx.rolesAll.has(rid)) return true;
            const rMods = idx.rolesMod.get(rid);
            if (rMods && (rMods.has(rawEvt) || (canonicalEvt !== 'all' && rMods.has(canonicalEvt)) || (canonicalEvt === 'antinuke' && rMods.has('antinuke')))) {
              return true;
            }
          }
        }
      }
      return false;
    }

    const matchesModule = (modules) => {
      if (!Array.isArray(modules) || modules.length === 0) return false;
      for (const m of modules) {
        const lowerM = String(m).toLowerCase().trim();
        const canonicalM = WHITELIST_EVENT_ALIAS[lowerM] || lowerM;
        if (lowerM === 'all') return canonicalEvt !== 'antibotadd';
        if (canonicalEvt !== 'all' && (lowerM === rawEvt || canonicalM === canonicalEvt || lowerM === canonicalEvt)) return true;
        if (canonicalEvt === 'antinuke' && (lowerM === 'antinuke' || canonicalM === 'antinuke')) return true;
      }
      return false;
    };

    let wData = null;
    let targetId = null;
    let typeStr = null;

    if (config.whitelist.users && config.whitelist.users[userId]) {
      const uData = config.whitelist.users[userId];
      if (matchesModule(uData.modules)) {
        wData = uData;
        targetId = userId;
        typeStr = 'users';
      }
    }

    if (!wData && !options?.ignoreRoles && resolvedMember?.roles && config.whitelist.roles) {
      for (const [roleId, rData] of Object.entries(config.whitelist.roles)) {
        if (resolvedMember.roles.cache?.has?.(roleId) || (Array.isArray(resolvedMember.roles) && resolvedMember.roles.includes(roleId))) {
          if (matchesModule(rData.modules)) {
            wData = rData;
            targetId = roleId;
            typeStr = 'roles';
            break;
          }
        }
      }
    }

    if (!wData) return false;

    // Trigger limit check (0 means infinite)
    if (wData.triggerLimit > 0) {
      if (wData.currentUsage >= wData.triggerLimit) {
        if (options?.consume !== false) {
          delete config.whitelist[typeStr][targetId];
          this._whitelistIndex?.delete(guild.id);
          this._touchDomain(`guilds:${guild.id}`);
          this.saveCritical();
          import('./utils/mongoSync.js').then((m) => m.syncGuildConfigToMongoNow?.(this, guild.id)).catch(() => null);
        }
        return false;
      }

      if (options?.consume !== false) {
        const dedupeKey = options?.dedupeKey ? `${guild.id}:${userId}:${options.dedupeKey}` : null;
        if (!dedupeKey || !this._wlConsumedKeys.has(dedupeKey)) {
          if (dedupeKey) {
            this._wlConsumedKeys.add(dedupeKey);
            if (this._wlConsumedKeys.size > 2500) {
              const oldest = this._wlConsumedKeys.values().next().value;
              if (oldest) this._wlConsumedKeys.delete(oldest);
            }
          }
          wData.currentUsage++;
          this._touchDomain(`guilds:${guild.id}`);
          this.saveCritical();
        }
      }
    }
    return true;
  }

  getWhitelist(guildId, targetId, type = 'users') {
    const config = this.getGuildConfig(guildId);
    if (!config.whitelist || !config.whitelist[type]) return null;
    return config.whitelist[type][targetId] || null;
  }

  getAllWhitelists(guildId) {
    const config = this.getGuildConfig(guildId);
    if (!config.whitelist) return { users: {}, roles: {} };
    return {
      users: config.whitelist.users || {},
      roles: config.whitelist.roles || {}
    };
  }

  getWhitelistStats(guildId) {
    const config = this.getGuildConfig(guildId);
    const wl = config.whitelist || { users: {}, roles: {} };
    const idx = this._getWhitelistIndex(guildId, wl);
    const bots = this.getBotWhitelist(guildId);
    return {
      indexed: Boolean(this._whitelistIndex?.has(guildId)),
      usersAllCount: idx.usersAll.size,
      usersModCount: idx.usersMod.size,
      rolesAllCount: idx.rolesAll.size,
      rolesModCount: idx.rolesMod.size,
      totalUsers: Object.keys(wl.users || {}).length,
      totalRoles: Object.keys(wl.roles || {}).length,
      hasLimited: idx.hasLimited,
      botWhitelistCount: bots.length,
      botWhitelistIds: bots,
      botWhitelistIndexed: Boolean(this._botWhitelistSets?.has(guildId))
    };
  }

  updateWhitelist(guildId, targetId, type, data) {
    const cleanType = type === 'roles' ? 'roles' : 'users';
    const cleanTargetId = String(targetId || '').trim();
    if (!guildId || !cleanTargetId) return false;

    const config = this.getGuildConfig(guildId);
    const nextWhitelist = {
      users: { ...(config.whitelist?.users || {}) },
      roles: { ...(config.whitelist?.roles || {}) }
    };

    if (data === null) {
      delete nextWhitelist[cleanType][cleanTargetId];
    } else {
      nextWhitelist[cleanType][cleanTargetId] = {
        modules: Array.isArray(data.modules) ? [...data.modules] : [],
        triggerLimit: Math.max(0, Number(data.triggerLimit) || 0),
        currentUsage: Math.max(0, Number(data.currentUsage) || 0)
      };
    }

    this.updateGuildConfig(guildId, { whitelist: nextWhitelist });
    this._whitelistIndex?.delete(guildId);
    return true;
  }

  // Blacklist Words Manager
  addBlacklistWord(guildId, word) {
    const config = this.getGuildConfig(guildId);
    const cleanWord = word.trim().toLowerCase();
    if (!config.blacklistWords.includes(cleanWord)) {
      config.blacklistWords.push(cleanWord);
      this.updateGuildConfig(guildId, { blacklistWords: config.blacklistWords });
      return true;
    }
    return false;
  }

  removeBlacklistWord(guildId, word) {
    const config = this.getGuildConfig(guildId);
    const cleanWord = word.trim().toLowerCase();
    const index = config.blacklistWords.indexOf(cleanWord);
    if (index !== -1) {
      config.blacklistWords.splice(index, 1);
      this.updateGuildConfig(guildId, { blacklistWords: config.blacklistWords });
      return true;
    }
    return false;
  }

  // Extra Owners Manager
  getExtraOwners(guildId) {
    if (!guildId) return [];
    const list = this.cache.extraOwners?.[guildId];
    return Array.isArray(list) ? [...list] : [];
  }

  isExtraOwner(guildId, userId) {
    if (!guildId || !userId) return false;
    if (!this._extraOwnersSets) this._extraOwnersSets = new Map();
    let set = this._extraOwnersSets.get(guildId);
    if (!set) {
      const arr = this.cache.extraOwners?.[guildId];
      if (!arr || arr.length === 0) return false;
      set = new Set(arr);
      this._extraOwnersSets.set(guildId, set);
    }
    return set.has(userId);
  }

  addExtraOwner(guildId, userId) {
    if (!guildId || !userId) return false;
    if (!this.cache.extraOwners) this.cache.extraOwners = {};
    if (!this.cache.extraOwners[guildId]) {
      this.cache.extraOwners[guildId] = [];
    }
    if (!this.cache.extraOwners[guildId].includes(userId)) {
      this.cache.extraOwners[guildId].push(userId);
      if (!this._extraOwnersSets) this._extraOwnersSets = new Map();
      let set = this._extraOwnersSets.get(guildId);
      if (!set) {
        set = new Set(this.cache.extraOwners[guildId]);
        this._extraOwnersSets.set(guildId, set);
      } else {
        set.add(userId);
      }
      this._touchDomain(`guilds:${guildId}`);
      this.saveCritical();
      return true;
    }
    return false;
  }

  removeExtraOwner(guildId, userId) {
    if (!this.cache.extraOwners?.[guildId]) return false;
    const index = this.cache.extraOwners[guildId].indexOf(userId);
    if (index !== -1) {
      this.cache.extraOwners[guildId].splice(index, 1);
      if (this._extraOwnersSets) {
        const set = this._extraOwnersSets.get(guildId);
        if (set) set.delete(userId);
      }
      this._touchDomain(`guilds:${guildId}`);
      this.saveCritical();
      return true;
    }
    return false;
  }

  // --- THREAT SIGNATURES & HEURISTIC LEARN MODE ---
  getNukeSignatures(guildId) {
    if (!this.cache.nukeSignatures) this.cache.nukeSignatures = {};
    if (Array.isArray(this.cache.nukeSignatures)) {
      const oldArr = this.cache.nukeSignatures;
      this.cache.nukeSignatures = {};
      for (const sig of oldArr) {
        if (sig.guildId) {
          if (!this.cache.nukeSignatures[sig.guildId]) this.cache.nukeSignatures[sig.guildId] = [];
          this.cache.nukeSignatures[sig.guildId].push(sig);
        }
      }
    }
    return this.cache.nukeSignatures[guildId] || [];
  }

  addNukeSignature(guildId, signature) {
    if (!this.cache.nukeSignatures) this.cache.nukeSignatures = {};
    if (Array.isArray(this.cache.nukeSignatures)) {
      this.cache.nukeSignatures = {};
    }
    if (!this.cache.nukeSignatures[guildId]) {
      this.cache.nukeSignatures[guildId] = [];
    }
    const entry = {
      id: `${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
      timestamp: Date.now(),
      ...signature
    };
    this.cache.nukeSignatures[guildId].unshift(entry);
    if (this.cache.nukeSignatures[guildId].length > 50) {
      this.cache.nukeSignatures[guildId] = this.cache.nukeSignatures[guildId].slice(0, 50);
    }
    this.save();
    return entry;
  }

  clearNukeSignatures(guildId) {
    if (!this.cache.nukeSignatures) this.cache.nukeSignatures = {};
    if (Array.isArray(this.cache.nukeSignatures)) this.cache.nukeSignatures = {};
    this.cache.nukeSignatures[guildId] = [];
    this.save();
    return true;
  }

  updateNukeSignature(guildId, signatureId, updates) {
    if (!this.cache.nukeSignatures || !this.cache.nukeSignatures[guildId]) return false;
    const sig = this.cache.nukeSignatures[guildId].find(s => s.id === signatureId);
    if (!sig) return false;
    Object.assign(sig, updates);
    this.save();
    return sig;
  }

  getNukeFlaws(guildId) {
    const list = this.getNukeSignatures(guildId);
    return list.filter(s => s.flawDetected);
  }

  clearNukeFlaws(guildId) {
    if (!this.cache.nukeSignatures || !this.cache.nukeSignatures[guildId]) return true;
    for (const sig of this.cache.nukeSignatures[guildId]) {
      if (sig.flawDetected) sig.flawDetected = false;
    }
    this.save();
    return true;
  }

  // --- REAL-TIME SECURITY LIVE AUDIT & INCIDENT RECORDS ---
  getSecurityLiveRecords(guildId, limit = 50) {
    if (!this.cache.securityLiveRecords) this.cache.securityLiveRecords = {};
    if (Array.isArray(this.cache.securityLiveRecords)) {
      this.cache.securityLiveRecords = {};
    }
    const list = this.cache.securityLiveRecords[guildId] || [];
    return list.slice(0, limit);
  }

  addSecurityLiveRecord(guildId, record) {
    if (!this.cache.securityLiveRecords) this.cache.securityLiveRecords = {};
    if (Array.isArray(this.cache.securityLiveRecords)) {
      this.cache.securityLiveRecords = {};
    }
    if (!this.cache.securityLiveRecords[guildId]) {
      this.cache.securityLiveRecords[guildId] = [];
    }
    const entry = {
      id: `${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      timestamp: Date.now(),
      executorTag: record.executorTag || 'Unknown',
      executorId: record.executorId || 'Unknown',
      eventType: record.eventType || 'Security Alert',
      verdict: record.verdict || 'Neutralized',
      rollback: record.rollback || 'Completed',
      latencyMs: record.latencyMs || 1,
      severity: record.severity || 'high'
    };
    this.cache.securityLiveRecords[guildId].unshift(entry);
    if (this.cache.securityLiveRecords[guildId].length > 100) {
      this.cache.securityLiveRecords[guildId] = this.cache.securityLiveRecords[guildId].slice(0, 100);
    }
    this.save();
    return entry;
  }

  clearSecurityLiveRecords(guildId) {
    if (!this.cache.securityLiveRecords) this.cache.securityLiveRecords = {};
    if (Array.isArray(this.cache.securityLiveRecords)) this.cache.securityLiveRecords = {};
    this.cache.securityLiveRecords[guildId] = [];
    this.save();
    return true;
  }

  getLearnBaseline(guildId) {
    if (!this.cache.baselineProfiles) this.cache.baselineProfiles = {};
    return this.cache.baselineProfiles[guildId] || {
      actionsRecorded: 0,
      staffTracked: [],
      lastAction: null,
      lastUpdated: 0
    };
  }

  recordBaselineAction(guildId, executorId, eventType) {
    if (!this.cache.baselineProfiles) this.cache.baselineProfiles = {};
    if (!this.cache.baselineProfiles[guildId]) {
      this.cache.baselineProfiles[guildId] = {
        actionsRecorded: 0,
        staffTracked: [],
        lastAction: null,
        lastUpdated: 0
      };
    }
    const profile = this.cache.baselineProfiles[guildId];
    profile.actionsRecorded = (profile.actionsRecorded || 0) + 1;
    if (!profile.staffTracked.includes(executorId)) {
      profile.staffTracked.push(executorId);
      if (profile.staffTracked.length > 50) profile.staffTracked.shift();
    }
    profile.lastAction = { executorId, eventType, timestamp: Date.now() };
    profile.lastUpdated = Date.now();
    this.save();
    return profile;
  }

  setBaselineProfile(guildId, profileData) {
    if (!this.cache.baselineProfiles) this.cache.baselineProfiles = {};
    this.cache.baselineProfiles[guildId] = {
      ...(this.cache.baselineProfiles[guildId] || {}),
      ...profileData,
      lastUpdated: Date.now()
    };
    this.save();
    return this.cache.baselineProfiles[guildId];
  }

  // Warning System
  getWarnings(guildId, userId) {
    if (!this.cache.warnings[guildId]) {
      this.cache.warnings[guildId] = {};
    }
    return this.cache.warnings[guildId][userId] || [];
  }

  addWarning(guildId, userId, warnerId, reason) {
    if (!this.cache.warnings[guildId]) {
      this.cache.warnings[guildId] = {};
    }
    if (!this.cache.warnings[guildId][userId]) {
      this.cache.warnings[guildId][userId] = [];
    }

    const warning = {
      warnerId,
      reason,
      timestamp: Date.now()
    };

    this.cache.warnings[guildId][userId].push(warning);
    this.save();
    return this.cache.warnings[guildId][userId];
  }

  clearWarnings(guildId, userId) {
    if (this.cache.warnings[guildId] && this.cache.warnings[guildId][userId]) {
      this.cache.warnings[guildId][userId] = [];
      this.save();
      return true;
    }
    return false;
  }

  // Quarantine System
  getQuarantine(guildId, userId) {
    if (!this.cache.quarantines[guildId]) {
      return null;
    }
    return this.cache.quarantines[guildId][userId] || null;
  }

  addQuarantine(guildId, userId, roles, reason, previousVoiceChannelId = null, expiresAt = null) {
    if (!this.cache.quarantines[guildId]) {
      this.cache.quarantines[guildId] = {};
    }
    this.cache.quarantines[guildId][userId] = {
      roles,
      quarantinedAt: Date.now(),
      reason,
      previousVoiceChannelId,
      expiresAt   // null = permanent, timestamp = auto-unquarantine at this time
    };
    this.saveCritical();
  }

  removeQuarantine(guildId, userId) {
    if (this.cache.quarantines[guildId] && this.cache.quarantines[guildId][userId]) {
      const data = this.cache.quarantines[guildId][userId];
      delete this.cache.quarantines[guildId][userId];
      this.saveCritical();
      return data;
    }
    return null;
  }

  // Returns flat array of { guildId, userId, ...record } for all quarantined users
  getAllQuarantinedUsers() {
    const results = [];
    for (const [guildId, users] of Object.entries(this.cache.quarantines || {})) {
      for (const [userId, record] of Object.entries(users || {})) {
        results.push({ guildId, userId, ...record });
      }
    }
    return results;
  }

  getQuarantinedInGuild(guildId) {
    const guild = this.cache.quarantines?.[guildId] || {};
    return Object.entries(guild).map(([userId, record]) => ({ userId, ...record }));
  }

  getQuarantineData(guildId) {
    return this.cache.quarantines?.[guildId] || {};
  }

  // Exploit Taint System (Permanent restriction on dangerous/iconic permissions)
  addExploitTaint(guildId, userId, reason = 'Exploit violation') {
    if (!this.cache.exploitTaints) this.cache.exploitTaints = {};
    if (!this.cache.exploitTaints[guildId]) this.cache.exploitTaints[guildId] = {};
    this.cache.exploitTaints[guildId][userId] = {
      taintedAt: Date.now(),
      reason
    };
    this.saveCritical();
  }

  isExploitTainted(guildId, userId) {
    if (!this.cache.exploitTaints || !this.cache.exploitTaints[guildId]) return false;
    return Boolean(this.cache.exploitTaints[guildId][userId]);
  }

  removeExploitTaint(guildId, userId) {
    if (this.cache.exploitTaints?.[guildId]?.[userId]) {
      delete this.cache.exploitTaints[guildId][userId];
      this.saveCritical();
      return true;
    }
    return false;
  }

  getExploitTaint(guildId, userId) {
    return this.cache.exploitTaints?.[guildId]?.[userId] || null;
  }

  getExploitTaintedUsers(guildId) {
    const guild = this.cache.exploitTaints?.[guildId] || {};
    return Object.entries(guild).map(([userId, record]) => ({ userId, ...record }));
  }

  // Temporary Ban System
  addTempBan(guildId, userId, expiresAt, reason = 'No reason provided', bannedBy = null) {
    if (!this.cache.tempBans) this.cache.tempBans = {};
    if (!this.cache.tempBans[guildId]) this.cache.tempBans[guildId] = {};
    this.cache.tempBans[guildId][userId] = {
      bannedAt: Date.now(),
      expiresAt,
      reason,
      bannedBy
    };
    this.save();
  }

  removeTempBan(guildId, userId) {
    if (this.cache.tempBans?.[guildId]?.[userId]) {
      const data = this.cache.tempBans[guildId][userId];
      delete this.cache.tempBans[guildId][userId];
      this.save();
      return data;
    }
    return null;
  }

  getAllTempBans() {
    const results = [];
    for (const [guildId, users] of Object.entries(this.cache.tempBans || {})) {
      for (const [userId, record] of Object.entries(users || {})) {
        results.push({ guildId, userId, ...record });
      }
    }
    return results;
  }

  // ==========================================
  // SPAM PERMIT SYSTEM (Global)
  // ==========================================

  addSpamPermit(userId) {
    this.cache.spamPermitted = this.cache.spamPermitted || [];
    if (!this.cache.spamPermitted.includes(userId)) {
      this.cache.spamPermitted.push(userId);
      if (!this._spamPermittedSet) this._spamPermittedSet = new Set(this.cache.spamPermitted);
      this._spamPermittedSet.add(userId);
      this.save();
      return true;
    }
    return false; // already permitted
  }

  removeSpamPermit(userId) {
    this.cache.spamPermitted = this.cache.spamPermitted || [];
    const idx = this.cache.spamPermitted.indexOf(userId);
    if (idx !== -1) {
      this.cache.spamPermitted.splice(idx, 1);
      if (this._spamPermittedSet) this._spamPermittedSet.delete(userId);
      this.save();
      return true;
    }
    return false; // not found
  }

  isSpamPermitted(userId) {
    if (!this._spamPermittedSet) this._spamPermittedSet = new Set(this.cache.spamPermitted || []);
    return this._spamPermittedSet.has(userId);
  }

  getSpamPermitted() {
    return this.cache.spamPermitted || [];
  }

  // ==========================================
  // ALLOWED LINKS SYSTEM (per guild)
  // Domains that bypass the anti-link filter
  // ==========================================

  addAllowedLink(guildId, domain) {
    const config = this.getGuildConfig(guildId);
    const clean = domain.trim().toLowerCase();
    if (!config.allowedLinks) config.allowedLinks = [];
    if (!config.allowedLinks.includes(clean)) {
      config.allowedLinks.push(clean);
      this.updateGuildConfig(guildId, { allowedLinks: config.allowedLinks });
      return true;
    }
    return false;
  }

  removeAllowedLink(guildId, domain) {
    const config = this.getGuildConfig(guildId);
    const clean = domain.trim().toLowerCase();
    if (!config.allowedLinks) return false;
    const idx = config.allowedLinks.indexOf(clean);
    if (idx !== -1) {
      config.allowedLinks.splice(idx, 1);
      this.updateGuildConfig(guildId, { allowedLinks: config.allowedLinks });
      return true;
    }
    return false;
  }

  getAllowedLinks(guildId) {
    const config = this.getGuildConfig(guildId);
    return config.allowedLinks || [];
  }

  // ==========================================
  // SERVER BACKUP SYSTEM
  // ==========================================

  saveBackup(backupId, data) {
    // If guild already has a backup, delete old one first
    const oldId = this.cache.guildBackupMap[data.guildId];
    if (oldId && oldId !== backupId) {
      delete this.cache.backups[oldId];
    }
    this.cache.backups[backupId] = data;
    this.cache.guildBackupMap[data.guildId] = backupId;
    this.save();
    this.saveSnapshots();
  }

  getBackup(backupId) {
    return this.cache.backups[backupId] || null;
  }

  getBackupByGuild(guildId) {
    const id = this.cache.guildBackupMap[guildId];
    return id ? this.cache.backups[id] : null;
  }

  deleteBackup(backupId) {
    const backup = this.cache.backups[backupId];
    if (backup) {
      delete this.cache.guildBackupMap[backup.guildId];
      delete this.cache.backups[backupId];
      this.save();
      this.saveSnapshots();
      return true;
    }
    return false;
  }

  getAllBackups() {
    return Object.entries(this.cache.backups || {}).map(([id, data]) => ({ id, ...data }));
  }

  // ==========================================
  // MODIFICATION MODE
  // ==========================================

  setModMode(guildId, expiresAt, startedBy) {
    this.cache.modModes = this.cache.modModes || {};
    this.cache.modModes[guildId] = { expiresAt, startedBy };
    this.saveCritical();
  }

  getModMode(guildId) {
    return this.cache.modModes?.[guildId] || null;
  }

  clearModMode(guildId) {
    if (this.cache.modModes?.[guildId]) {
      delete this.cache.modModes[guildId];
      this.saveCritical();
    }
  }

  isModModeActive(guildId) {
    const mm = this.cache.modModes?.[guildId];
    if (!mm) return false;
    if (Date.now() > mm.expiresAt) {
      this.clearModMode(guildId);
      return false;
    }
    return true;
  }

  isModModeBypassed(guild, executorId) {
    if (!guild?.id || !executorId || !this.isModModeActive(guild.id)) return false;
    if (executorId === guild.client?.user?.id) return true;
    if (executorId === guild.ownerId || isRootBotOwnerId(executorId) || this.isExtraOwner(guild.id, executorId)) return true;
    const mm = this.getModMode(guild.id);
    return Boolean(mm?.startedBy && executorId === mm.startedBy);
  }

  // ==========================================
  // TRIGGERS (Auto-Responder)
  // ==========================================

  getTriggers(guildId) {
    if (!this.cache.triggers) this.cache.triggers = {};
    return this.cache.triggers[guildId] || [];
  }

  getTrigger(guildId, match) {
    if (!this.cache.triggers || !this.cache.triggers[guildId]) return null;
    return this.cache.triggers[guildId].find(t => t.match.toLowerCase() === match.toLowerCase()) || null;
  }

  setTrigger(guildId, triggerData) {
    if (!this.cache.triggers) this.cache.triggers = {};
    if (!this.cache.triggers[guildId]) this.cache.triggers[guildId] = [];

    const matchLower = triggerData.match.trim().toLowerCase();
    const index = this.cache.triggers[guildId].findIndex(t => t.match.toLowerCase() === matchLower);

    const formatted = {
      match: triggerData.match.trim(),
      heading: triggerData.heading || null,
      content: triggerData.content || triggerData.response || '',
      gif: triggerData.gif || null,
      footer: triggerData.footer || null,
      type: triggerData.type || 'ar',
      reaction: triggerData.reaction || null,
      mirrorChannel: triggerData.mirrorChannel || null,
      ghost: typeof triggerData.ghost === 'number' ? triggerData.ghost : (triggerData.ghost ? parseInt(triggerData.ghost, 10) || null : null),
      rewardXp: typeof triggerData.rewardXp === 'number' ? triggerData.rewardXp : (triggerData.rewardXp ? parseInt(triggerData.rewardXp, 10) || null : null),
      maxClaims: typeof triggerData.maxClaims === 'number' ? triggerData.maxClaims : (triggerData.maxClaims ? parseInt(triggerData.maxClaims, 10) || null : null),
      claims: Array.isArray(triggerData.claims) ? triggerData.claims : [],
      timeVariant: triggerData.timeVariant || 'always',
      audience: triggerData.audience || 'all',
      helpfulCount: typeof triggerData.helpfulCount === 'number' ? triggerData.helpfulCount : 0,
      unhelpfulCount: typeof triggerData.unhelpfulCount === 'number' ? triggerData.unhelpfulCount : 0,
      helpfulVoters: Array.isArray(triggerData.helpfulVoters) ? triggerData.helpfulVoters : [],
      updatedAt: Date.now()
    };

    if (index !== -1) {
      const existing = this.cache.triggers[guildId][index];
      if (!triggerData.claims && existing.claims) formatted.claims = existing.claims;
      if (triggerData.helpfulCount === undefined && existing.helpfulCount !== undefined) formatted.helpfulCount = existing.helpfulCount;
      if (triggerData.unhelpfulCount === undefined && existing.unhelpfulCount !== undefined) formatted.unhelpfulCount = existing.unhelpfulCount;
      if (!triggerData.helpfulVoters && existing.helpfulVoters) formatted.helpfulVoters = existing.helpfulVoters;
      this.cache.triggers[guildId][index] = formatted;
    } else {
      this.cache.triggers[guildId].push(formatted);
    }
    this.save();
    return true;
  }

  claimEasterEggTrigger(guildId, match, userId) {
    if (!this.cache.triggers || !this.cache.triggers[guildId]) return { success: false, reason: 'not_found' };
    const matchLower = (match || '').trim().toLowerCase();
    const trigger = this.cache.triggers[guildId].find(t => t.match.toLowerCase() === matchLower);
    if (!trigger || !trigger.rewardXp) return { success: false, reason: 'not_bounty' };

    if (!Array.isArray(trigger.claims)) trigger.claims = [];
    if (trigger.claims.includes(userId)) {
      return { success: false, reason: 'already_claimed', rewardXp: trigger.rewardXp, claimsCount: trigger.claims.length, maxClaims: trigger.maxClaims };
    }
    if (trigger.maxClaims && trigger.claims.length >= trigger.maxClaims) {
      return { success: false, reason: 'max_reached', rewardXp: trigger.rewardXp, claimsCount: trigger.claims.length, maxClaims: trigger.maxClaims };
    }

    trigger.claims.push(userId);
    this.save();
    return {
      success: true,
      rewardXp: trigger.rewardXp,
      claimsCount: trigger.claims.length,
      maxClaims: trigger.maxClaims
    };
  }

  rateTrigger(guildId, match, isHelpful = true, userId = null) {
    if (!this.cache.triggers || !this.cache.triggers[guildId]) return { helpful: 0, unhelpful: 0, changed: false };
    const matchLower = (match || '').trim().toLowerCase();
    const trigger = this.cache.triggers[guildId].find(t => t.match.toLowerCase() === matchLower);
    if (!trigger) return { helpful: 0, unhelpful: 0, changed: false };

    if (!Array.isArray(trigger.helpfulVoters)) trigger.helpfulVoters = [];
    if (userId && trigger.helpfulVoters.includes(userId)) {
      return { helpful: trigger.helpfulCount || 0, unhelpful: trigger.unhelpfulCount || 0, changed: false, alreadyVoted: true };
    }

    if (userId) trigger.helpfulVoters.push(userId);
    if (isHelpful) {
      trigger.helpfulCount = (trigger.helpfulCount || 0) + 1;
    } else {
      trigger.unhelpfulCount = (trigger.unhelpfulCount || 0) + 1;
    }
    this.save();
    return { helpful: trigger.helpfulCount, unhelpful: trigger.unhelpfulCount, changed: true, alreadyVoted: false };
  }

  addTrigger(guildId, match, response, extra = {}) {
    return this.setTrigger(guildId, {
      match,
      content: response,
      heading: extra.heading || null,
      gif: extra.gif || null,
      footer: extra.footer || null
    });
  }

  updateTrigger(guildId, match, updates = {}) {
    const existing = this.getTrigger(guildId, match);
    if (!existing) return false;
    return this.setTrigger(guildId, { ...existing, ...updates, match: updates.match || existing.match });
  }

  removeTrigger(guildId, match) {
    if (!this.cache.triggers) return false;
    if (!this.cache.triggers[guildId]) return false;

    const initialLength = this.cache.triggers[guildId].length;
    this.cache.triggers[guildId] = this.cache.triggers[guildId].filter(
      t => t.match.toLowerCase() !== match.toLowerCase()
    );

    if (this.cache.triggers[guildId].length !== initialLength) {
      this.save();
      return true;
    }
    return false;
  }

  clearTriggers(guildId) {
    if (!this.cache.triggers) return false;
    this.cache.triggers[guildId] = [];
    this.save();
    return true;
  }

  clearAutoReplies(guildId) {
    if (!this.cache.triggers || !this.cache.triggers[guildId]) return false;
    this.cache.triggers[guildId] = this.cache.triggers[guildId].filter(t => t.type === 'trigger');
    this.save();
    return true;
  }

  clearTriggersOnly(guildId) {
    if (!this.cache.triggers || !this.cache.triggers[guildId]) return false;
    this.cache.triggers[guildId] = this.cache.triggers[guildId].filter(t => t.type !== 'trigger');
    this.save();
    return true;
  }

  getAutoReplies(guildId) {
    if (!this.cache.triggers || !this.cache.triggers[guildId]) return [];
    return this.cache.triggers[guildId].filter(t => t.type !== 'trigger');
  }

  getTriggersOnly(guildId) {
    if (!this.cache.triggers || !this.cache.triggers[guildId]) return [];
    return this.cache.triggers[guildId].filter(t => t.type === 'trigger');
  }

  getAutoReply(guildId, match) {
    if (!this.cache.triggers || !this.cache.triggers[guildId]) return null;
    const matchLower = (match || '').trim().toLowerCase();
    return this.cache.triggers[guildId].find(t => t.match.toLowerCase() === matchLower && t.type !== 'trigger') || null;
  }

  getTriggerOnly(guildId, match) {
    if (!this.cache.triggers || !this.cache.triggers[guildId]) return null;
    const matchLower = (match || '').trim().toLowerCase();
    return this.cache.triggers[guildId].find(t => t.match.toLowerCase() === matchLower && t.type === 'trigger') || null;
  }

  isGlobalTriggerDisabled(guildId, match) {
    const config = this.getGuildConfig(guildId);
    if (!config || !Array.isArray(config.disabledGlobalTriggers)) return false;
    const matchLower = (match || '').trim().toLowerCase();
    return config.disabledGlobalTriggers.some(m => m.toLowerCase() === matchLower);
  }

  disableGlobalTriggerForGuild(guildId, match) {
    const config = this.getGuildConfig(guildId);
    const matchLower = (match || '').trim().toLowerCase();
    const list = Array.isArray(config?.disabledGlobalTriggers) ? [...config.disabledGlobalTriggers] : [];
    if (!list.some(m => m.toLowerCase() === matchLower)) {
      list.push(matchLower);
      this.updateGuildConfig(guildId, { disabledGlobalTriggers: list });
    }
    return true;
  }

  enableGlobalTriggerForGuild(guildId, match) {
    const config = this.getGuildConfig(guildId);
    if (!config || !Array.isArray(config?.disabledGlobalTriggers)) return true;
    const matchLower = (match || '').trim().toLowerCase();
    const list = config.disabledGlobalTriggers.filter(m => m.toLowerCase() !== matchLower);
    this.updateGuildConfig(guildId, { disabledGlobalTriggers: list });
    return true;
  }

  // ==========================================
  // GLOBAL TRIGGERS (Bot Owner Only - Across all servers)
  // ==========================================

  getGlobalTriggers() {
    if (!this.cache.globalTriggers) this.cache.globalTriggers = [];
    return this.cache.globalTriggers;
  }

  getGlobalTrigger(match) {
    if (!this.cache.globalTriggers) return null;
    return this.cache.globalTriggers.find(t => t.match.toLowerCase() === match.toLowerCase()) || null;
  }

  setGlobalTrigger(triggerData) {
    if (!this.cache.globalTriggers) this.cache.globalTriggers = [];
    const matchLower = triggerData.match.trim().toLowerCase();
    const index = this.cache.globalTriggers.findIndex(t => t.match.toLowerCase() === matchLower);

    const formatted = {
      match: triggerData.match.trim(),
      heading: triggerData.heading || null,
      content: triggerData.content || triggerData.response || '',
      gif: triggerData.gif || null,
      footer: triggerData.footer || null,
      isGlobal: true,
      updatedAt: Date.now()
    };

    if (index !== -1) {
      this.cache.globalTriggers[index] = formatted;
    } else {
      this.cache.globalTriggers.push(formatted);
    }
    this.save();
    return true;
  }

  removeGlobalTrigger(match) {
    if (!this.cache.globalTriggers) return false;
    const initialLength = this.cache.globalTriggers.length;
    this.cache.globalTriggers = this.cache.globalTriggers.filter(
      t => t.match.toLowerCase() !== match.toLowerCase()
    );

    if (this.cache.globalTriggers.length !== initialLength) {
      this.save();
      return true;
    }
    return false;
  }

  clearGlobalTriggers() {
    this.cache.globalTriggers = [];
    this.save();
    return true;
  }

  // ==========================================
  // JOIN TO CREATE (JTC)
  // ==========================================

  getJtcConfig(guildId) {
    if (!this.cache.jtc) this.cache.jtc = {};
    return this.cache.jtc[guildId] || null;
  }

  setJtcConfig(guildId, lobbyChannelId, categoryId, panelChannelId = null) {
    if (!this.cache.jtc) this.cache.jtc = {};
    // Preserve existing panelMessageId if panel channel hasn't changed
    const existing = this.cache.jtc[guildId];
    const sameChannel = existing?.panelChannelId === panelChannelId;
    const panelMessageId = (sameChannel ? existing?.panelMessageId : null) || null;
    const secondaryLobbyChannelId = existing?.secondaryLobbyChannelId || null;
    const tiered = existing?.tiered || null;
    this.cache.jtc[guildId] = { lobbyChannelId, categoryId, panelChannelId, panelMessageId, secondaryLobbyChannelId, tiered };
    this.save();
  }

  setPanelMessageId(guildId, messageId) {
    if (!this.cache.jtc?.[guildId]) return;
    this.cache.jtc[guildId].panelMessageId = messageId;
    this.save();
  }

  setSecondaryJtcConfig(guildId, secondaryLobbyChannelId) {
    if (!this.cache.jtc) this.cache.jtc = {};
    if (!this.cache.jtc[guildId]) {
      this.cache.jtc[guildId] = { lobbyChannelId: null, categoryId: null, panelChannelId: null, panelMessageId: null };
    }
    this.cache.jtc[guildId].secondaryLobbyChannelId = secondaryLobbyChannelId;
    this.save();
  }

  clearJtcConfig(guildId) {
    if (!this.cache.jtc?.[guildId]) return;
    if (this.cache.jtc[guildId].tiered) {
      this.cache.jtc[guildId].lobbyChannelId = null;
      this.cache.jtc[guildId].categoryId = null;
      this.cache.jtc[guildId].panelChannelId = null;
      this.cache.jtc[guildId].panelMessageId = null;
      this.cache.jtc[guildId].secondaryLobbyChannelId = null;
    } else {
      delete this.cache.jtc[guildId];
    }
    this.save();
  }

  // --- Tiered JTC (Solo, Duo, Trio, Unlimited) ---
  getTieredJtcConfig(guildId) {
    if (!this.cache.jtc) this.cache.jtc = {};
    return this.cache.jtc[guildId]?.tiered || null;
  }

  setTieredJtcConfig(guildId, { categoryId, interfaceChannelId, interfaceMessageId, channels }) {
    if (!this.cache.jtc) this.cache.jtc = {};
    if (!this.cache.jtc[guildId]) {
      this.cache.jtc[guildId] = { lobbyChannelId: null, categoryId: null, panelChannelId: null, panelMessageId: null, secondaryLobbyChannelId: null };
    }
    this.cache.jtc[guildId].tiered = {
      categoryId: categoryId || null,
      interfaceChannelId: interfaceChannelId || null,
      interfaceMessageId: interfaceMessageId || null,
      channels: {
        solo: channels?.solo || null,
        duo: channels?.duo || null,
        trio: channels?.trio || null,
        squad: channels?.squad || null,
        unlimited: channels?.unlimited || null
      }
    };
    this.save();
  }

  clearTieredJtcConfig(guildId) {
    if (!this.cache.jtc?.[guildId]?.tiered) return;
    delete this.cache.jtc[guildId].tiered;
    if (!this.cache.jtc[guildId].lobbyChannelId && !this.cache.jtc[guildId].secondaryLobbyChannelId) {
      delete this.cache.jtc[guildId];
    }
    this.save();
  }

  getTierInfo(guildId, channelId) {
    if (!guildId || !channelId) return null;
    const tiered = this.cache.jtc?.[guildId]?.tiered;
    if (!tiered || !tiered.channels) return null;
    const { solo, duo, trio, squad, unlimited } = tiered.channels;
    if (solo && channelId === solo) return { tier: 'solo', userLimit: 1, label: 'Solo [1]' };
    if (duo && channelId === duo) return { tier: 'duo', userLimit: 2, label: 'Duo [2]' };
    if (trio && channelId === trio) return { tier: 'trio', userLimit: 3, label: 'Trio [3]' };
    if (squad && channelId === squad) return { tier: 'squad', userLimit: 4, label: 'Squad [4]' };
    if (unlimited && channelId === unlimited) return { tier: 'unlimited', userLimit: 0, label: 'Unlimited [Free]' };
    return null;
  }

  isJtcLobbyChannel(guildId, channelId) {
    if (!guildId || !channelId) return false;
    const jtc = this.cache.jtc?.[guildId];
    if (!jtc) return false;
    if (jtc.lobbyChannelId === channelId || jtc.secondaryLobbyChannelId === channelId) return true;
    if (jtc.tiered?.channels && Object.values(jtc.tiered.channels).includes(channelId)) return true;
    return false;
  }

  isJtcInfrastructure(guildId, channelId) {
    if (!channelId) return false;
    if (this.cache.jtcChannels?.[channelId]) return true;
    for (const rec of Object.values(this.cache.jtcChannels || {})) {
      if (rec?.textChannelId === channelId) return true;
    }
    if (!guildId) {
      for (const [gId, jtc] of Object.entries(this.cache.jtc || {})) {
        if (this.isJtcInfrastructure(gId, channelId)) return true;
      }
      return false;
    }
    const jtc = this.cache.jtc?.[guildId];
    if (!jtc) return false;
    if (jtc.lobbyChannelId === channelId) return true;
    if (jtc.secondaryLobbyChannelId === channelId) return true;
    if (jtc.categoryId === channelId) return true;
    if (jtc.panelChannelId === channelId) return true;
    if (jtc.tiered) {
      if (jtc.tiered.categoryId === channelId) return true;
      if (jtc.tiered.interfaceChannelId === channelId) return true;
      if (jtc.tiered.channels) {
        if (Object.values(jtc.tiered.channels).includes(channelId)) return true;
      }
    }
    return false;
  }

  // Active temp channels
  getJtcChannel(channelId) {
    if (!this.cache.jtcChannels) this.cache.jtcChannels = {};
    return this.cache.jtcChannels[channelId] || null;
  }

  addJtcChannel(channelId, ownerId, guildId, tier = null) {
    if (!this.cache.jtcChannels) this.cache.jtcChannels = {};
    this.cache.jtcChannels[channelId] = { ownerId, guildId, tier, createdAt: Date.now() };
    this.saveCritical();
  }

  removeJtcChannel(channelId) {
    if (!this.cache.jtcChannels) return;
    delete this.cache.jtcChannels[channelId];
    this.saveCritical();
  }

  setJtcOwner(channelId, ownerId) {
    if (!this.cache.jtcChannels?.[channelId]) return;
    this.cache.jtcChannels[channelId].ownerId = ownerId;
    this.save();
  }

  setJtcTextChannel(channelId, textChannelId) {
    if (!this.cache.jtcChannels?.[channelId]) return;
    this.cache.jtcChannels[channelId].textChannelId = textChannelId;
    this.save();
  }

  setJtcCustomStatus(channelId, enabled = true) {
    if (!this.cache.jtcChannels?.[channelId]) return;
    this.cache.jtcChannels[channelId].customStatus = Boolean(enabled);
    this.save();
  }

  isJtcChannel(channelId) {
    return !!(this.cache.jtcChannels?.[channelId]);
  }

  // Strictly active ephemeral JTC temp rooms & their linked temp text channels (NEVER permanent lobbies/categories/panels)
  isJtcTempChannel(channelId) {
    if (!channelId) return false;
    if (this.cache.jtcChannels?.[channelId]) return true;
    for (const rec of Object.values(this.cache.jtcChannels || {})) {
      if (rec?.textChannelId === channelId) return true;
    }
    return false;
  }

  getAllJtcChannels() {
    if (!this.cache.jtcChannels) return [];
    return Object.entries(this.cache.jtcChannels).map(([channelId, data]) => ({ channelId, ...data }));
  }

  // ==========================================
  // WELCOME / LEAVE CONFIG
  // ==========================================
  getWelcomeConfig(guildId) {
    return this.cache.welcome?.[guildId] || null;
  }

  setWelcomeConfig(guildId, config) {
    if (!this.cache.welcome) this.cache.welcome = {};
    this.cache.welcome[guildId] = config;
    this._touchDomain(`welcome:${guildId}`);
    this.flushSync();
  }

  getLeaveConfig(guildId) {
    return this.cache.leave?.[guildId] || null;
  }

  setLeaveConfig(guildId, config) {
    if (!this.cache.leave) this.cache.leave = {};
    this.cache.leave[guildId] = config;
    this._touchDomain(`leave:${guildId}`);
    this.flushSync();
  }

  // ==========================================
  // BOT WHITELIST (per-guild trusted bots)
  // ==========================================
  getBotWhitelist(guildId) {
    if (!guildId) return [];
    const list = this.cache.botWhitelist?.[guildId];
    return Array.isArray(list) ? [...list] : [];
  }

  addBotToWhitelist(guildId, botId) {
    if (!guildId || !botId) return false;
    if (!this.cache.botWhitelist) this.cache.botWhitelist = {};
    if (!this.cache.botWhitelist[guildId]) this.cache.botWhitelist[guildId] = [];
    if (!this.cache.botWhitelist[guildId].includes(botId)) {
      this.cache.botWhitelist[guildId].push(botId);
      if (!this._botWhitelistSets) this._botWhitelistSets = new Map();
      let set = this._botWhitelistSets.get(guildId);
      if (!set) {
        set = new Set(this.cache.botWhitelist[guildId]);
        this._botWhitelistSets.set(guildId, set);
      } else {
        set.add(botId);
      }
      this._touchDomain(`guilds:${guildId}`);
      this.saveCritical();
      return true;
    }
    return false;
  }

  removeBotFromWhitelist(guildId, botId) {
    if (!this.cache.botWhitelist || !this.cache.botWhitelist[guildId]) return false;
    const initialLen = this.cache.botWhitelist[guildId].length;
    this.cache.botWhitelist[guildId] = this.cache.botWhitelist[guildId].filter(id => id !== botId);
    if (this.cache.botWhitelist[guildId].length !== initialLen) {
      this._botWhitelistSets?.get(guildId)?.delete(botId);
      this._touchDomain(`guilds:${guildId}`);
      this.saveCritical();
      return true;
    }
    return false;
  }

  // Emergency State
  getEmergencyState(guildId) {
    return this.cache.emergencies[guildId] || null;
  }

  saveEmergencyState(guildId, state) {
    this.cache.emergencies[guildId] = state;
    this.save();
  }

  clearEmergencyState(guildId) {
    if (this.cache.emergencies[guildId]) {
      delete this.cache.emergencies[guildId];
      this.save();
    }
  }

  isBotWhitelisted(guildOrGuildId, botId) {
    if (!botId) return false;
    const guildId = typeof guildOrGuildId === 'string' ? guildOrGuildId : guildOrGuildId?.id;
    if (!guildId) return false;
    if (!this._botWhitelistSets) this._botWhitelistSets = new Map();
    let set = this._botWhitelistSets.get(guildId);
    if (!set) {
      const list = this.cache.botWhitelist?.[guildId];
      if (!list || list.length === 0) return false;
      set = new Set(list);
      this._botWhitelistSets.set(guildId, set);
    }
    // Strictly match explicit Bot User IDs only (never legacy Role IDs — prevents role-grant Anti-Nuke bypass)
    return set.has(botId);
  }

  // ==========================================
  // BIRTHDAY WISHING SYSTEM
  // ==========================================
  getBirthdayConfig(guildId) {
    if (!this.cache.birthdays) this.cache.birthdays = {};
    if (!this.cache.birthdays[guildId]) {
      this.cache.birthdays[guildId] = { channelId: null, users: {} };
      this.save();
    }
    return this.cache.birthdays[guildId];
  }

  setBirthdayChannel(guildId, channelId) {
    const config = this.getBirthdayConfig(guildId);
    config.channelId = channelId;
    this.save();
  }

  setWelcomeChannel(guildId, channelId) {
    this.getGuildConfig(guildId);
    this.cache.guilds[guildId].welcomeChannel = channelId;
    this.save();
  }

  setStatsChannel(guildId, channelId) {
    this.getGuildConfig(guildId);
    this.cache.guilds[guildId].statsChannelId = channelId;
    this.save();
  }

  setDashboardInfo(guildId, channelId, messageIds = []) {
    this.getGuildConfig(guildId);
    this.cache.guilds[guildId].dashboardChannelId = channelId;
    this.cache.guilds[guildId].dashboardMessageIds = messageIds;
    this.save();
  }

  setBirthday(guildId, userId, day, month) {
    const config = this.getBirthdayConfig(guildId);
    if (!config.users) config.users = {};
    config.users[userId] = { day, month };
    this.save();
  }

  removeBirthday(guildId, userId) {
    const config = this.getBirthdayConfig(guildId);
    if (config.users && config.users[userId]) {
      delete config.users[userId];
      this.save();
      return true;
    }
    return false;
  }

  // ==========================================
  // TICKET SYSTEM
  // ==========================================
  getTickets(guildId) {
    if (!this.cache.tickets[guildId]) {
      this.cache.tickets[guildId] = {
        categoryId: null,
        staffRoleIds: [],
        ticketCount: 0,
        activeTickets: {},
        panelMessageId: null,
        panelChannelId: null,
        panelTitle: 'Support Tickets',
        panelDescription: 'Need help? Select an option from the dropdown below to open a private ticket.',
        panelImage: null,
        panelThumbnail: null,
        panelPlaceholder: 'Select a reason...',
        panelOptions: [], // { label, description, emoji, value }
        logChannelId: null,
        closedTickets: {}
      };
      this.save();
    }
    return this.cache.tickets[guildId];
  }

  updateTicketConfig(guildId, updates) {
    const config = this.getTickets(guildId);
    Object.assign(config, updates);
    this.save();
    return config;
  }

  createTicket(guildId, textId, voiceId, ownerId) {
    const config = this.getTickets(guildId);
    config.ticketCount = (config.ticketCount || 0) + 1;
    const ticketId = config.ticketCount.toString().padStart(4, '0');
    
    if (!config.activeTickets) config.activeTickets = {};
    config.activeTickets[ticketId] = {
      textId,
      voiceId,
      ownerId,
      createdAt: Date.now()
    };
    
    this.save();
    return ticketId;
  }

  closeTicket(guildId, ticketId, closedMetadata = null) {
    const config = this.getTickets(guildId);
    if (config.activeTickets && config.activeTickets[ticketId]) {
      const ticketData = config.activeTickets[ticketId];
      delete config.activeTickets[ticketId];
      if (!config.closedTickets) config.closedTickets = {};
      config.closedTickets[ticketId] = {
        ...ticketData,
        closedAt: Date.now(),
        ...(closedMetadata || {})
      };
      // Keep only last 100 closed tickets to keep cache size optimal
      const closedKeys = Object.keys(config.closedTickets);
      if (closedKeys.length > 100) {
        delete config.closedTickets[closedKeys[0]];
      }
      this.save();
      return ticketData;
    }
    return null;
  }

  // ==========================================
  // GIVEAWAY SYSTEM
  // ==========================================

  // Verification System
  getVerification(guildId) {
    if (!this.cache.verification) this.cache.verification = {};
    return this.cache.verification[guildId] || {};
  }

  updateVerification(guildId, data) {
    if (!this.cache.verification) this.cache.verification = {};
    this.cache.verification[guildId] = {
      ...(this.cache.verification[guildId] || {}),
      ...data,
      updatedAt: Date.now()
    };
    this.flushSync();
    syncVerificationToMongoNow(this, guildId).catch(() => {});
  }

  deleteVerification(guildId) {
    if (!this.cache.verification) return;
    delete this.cache.verification[guildId];
    this.flushSync();
    syncVerificationToMongoNow(this, guildId).catch(() => {});
  }

  getGiveaway(messageId) {
    if (!this.cache.giveaways) this.cache.giveaways = {};
    return this.cache.giveaways[messageId] || null;
  }

  saveGiveaway(messageId, data) {
    if (!this.cache.giveaways) this.cache.giveaways = {};
    this.cache.giveaways[messageId] = data;
    this.save();
  }

  saveGiveaways() {
    this.save();
  }

  removeGiveaway(messageId) {
    if (!this.cache.giveaways) return;
    if (this.cache.giveaways[messageId]) {
      delete this.cache.giveaways[messageId];
      this.save();
    }
  }

  addGiveawayParticipant(messageId, userId) {
    const gw = this.getGiveaway(messageId);
    if (!gw) return false;
    
    if (!gw.participants.includes(userId)) {
      gw.participants.push(userId);
      this.save();
      return true; // Joined
    } else {
      // User is already in it, remove them (toggle functionality)
      gw.participants = gw.participants.filter(id => id !== userId);
      this.save();
      return false; // Left
    }
  }

  getActiveGiveaways() {
    if (!this.cache.giveaways) return [];
    return Object.entries(this.cache.giveaways).map(([messageId, data]) => ({ messageId, ...data }));
  }
  // --------------------------------------------------------------------------
  // XP & Leveling System
  // --------------------------------------------------------------------------

  getXpSystem(guildId) {
    if (!this.cache.xpSystems[guildId]) {
      this.cache.xpSystems[guildId] = {
        enabled: false,
        announceChannelId: null,
        cmdChannelId: null,
        roleRewards: {}, // level (string) -> roleId
        multipliers: {}  // roleId -> multiplier (number)
      };
      this.save();
    }
    return this.cache.xpSystems[guildId];
  }

  setXpSystem(guildId, data) {
    this.cache.xpSystems[guildId] = data;
    this.save();
  }

  getUserXp(guildId, userId) {
    if (!this.cache.usersXp[guildId]) {
      this.cache.usersXp[guildId] = {};
    }
    if (!this.cache.usersXp[guildId][userId]) {
      this.cache.usersXp[guildId][userId] = {
        xp: 0,
        level: 0,
        lastMessageAt: 0,
        voiceJoinAt: 0
      };
      this.save();
    }
    return this.cache.usersXp[guildId][userId];
  }

  setUserXp(guildId, userId, data) {
    if (!this.cache.usersXp[guildId]) {
      this.cache.usersXp[guildId] = {};
    }
    this.cache.usersXp[guildId][userId] = data;
    this.save();
  }

  getTopUsersXp(guildId, limit = 10) {
    if (!this.cache.usersXp[guildId]) return [];
    
    return Object.entries(this.cache.usersXp[guildId])
      .map(([userId, data]) => ({ userId, ...data }))
      .sort((a, b) => b.xp - a.xp)
      .slice(0, limit);
  }

  getAllUsersXp(guildId) {
    if (!this.cache.usersXp || !this.cache.usersXp[guildId]) return [];
    return Object.entries(this.cache.usersXp[guildId]).map(([userId, data]) => ({
      userId,
      ...data
    }));
  }

  // --------------------------------------------------------------------------
  // Move Protection System
  // --------------------------------------------------------------------------
  getMoveProtectedUsers(guildId) {
    if (!this.cache.moveProtection[guildId]) {
      this.cache.moveProtection[guildId] = [];
      this.save();
    }
    return this.cache.moveProtection[guildId];
  }

  isMoveProtected(guildId, userId) {
    const protectedUsers = this.getMoveProtectedUsers(guildId);
    return protectedUsers.includes(userId);
  }

  addMoveProtectedUser(guildId, userId) {
    const protectedUsers = this.getMoveProtectedUsers(guildId);
    if (!protectedUsers.includes(userId)) {
      protectedUsers.push(userId);
      this.save();
      return true;
    }
    return false;
  }

  removeMoveProtectedUser(guildId, userId) {
    let protectedUsers = this.getMoveProtectedUsers(guildId);
    const initialLen = protectedUsers.length;
    this.cache.moveProtection[guildId] = protectedUsers.filter(id => id !== userId);
    if (this.cache.moveProtection[guildId].length < initialLen) {
      this.save();
      return true;
    }
    return false;
  }

  // --------------------------------------------------------------------------
  // VC Protection System (Mute/Deafen)
  // --------------------------------------------------------------------------
  getVcProtectedUsers(guildId) {
    if (!this.cache.vcProtection) this.cache.vcProtection = {};
    if (!this.cache.vcProtection[guildId]) {
      this.cache.vcProtection[guildId] = [];
      this.save();
    }
    return this.cache.vcProtection[guildId];
  }

  isVcProtected(guildId, userId) {
    const protectedUsers = this.getVcProtectedUsers(guildId);
    return protectedUsers.includes(userId);
  }

  addVcProtectedUser(guildId, userId) {
    const protectedUsers = this.getVcProtectedUsers(guildId);
    if (!protectedUsers.includes(userId)) {
      protectedUsers.push(userId);
      this.save();
      return true;
    }
    return false;
  }

  removeVcProtectedUser(guildId, userId) {
    let protectedUsers = this.getVcProtectedUsers(guildId);
    const initialLen = protectedUsers.length;
    this.cache.vcProtection[guildId] = protectedUsers.filter(id => id !== userId);
    if (this.cache.vcProtection[guildId].length < initialLen) {
      this.save();
      return true;
    }
    return false;
  }

  // --------------------------------------------------------------------------
  // Mass Role System
  // --------------------------------------------------------------------------
  saveMassRole(guildId, roleId, userIds) {
    if (!this.cache.massRoles) this.cache.massRoles = {};
    if (!this.cache.massRoles[guildId]) this.cache.massRoles[guildId] = {};
    this.cache.massRoles[guildId][roleId] = userIds;
    this.save();
    return true;
  }

  getMassRole(guildId, roleId) {
    if (!this.cache.massRoles || !this.cache.massRoles[guildId]) return [];
    return this.cache.massRoles[guildId][roleId] || [];
  }
  // Global Bot Blacklist (Flags)
  getBotBlacklist() {
    return this.cache.botBlacklist || [];
  }

  getBotBlacklistData() {
    return this.cache.botBlacklistData || {};
  }

  isUserBotBlacklisted(userId) {
    if (!this._botBlacklistSet) this._botBlacklistSet = new Set(this.cache.botBlacklist || []);
    return this._botBlacklistSet.has(userId);
  }

  addUserToBotBlacklist(userId, reason = null, moderatorId = null) {
    if (!this.cache.botBlacklist) this.cache.botBlacklist = [];
    if (!this.cache.botBlacklistData) this.cache.botBlacklistData = {};
    if (!this.cache.botBlacklist.includes(userId)) {
      this.cache.botBlacklist.push(userId);
    }
    if (!this._botBlacklistSet) this._botBlacklistSet = new Set(this.cache.botBlacklist);
    this._botBlacklistSet.add(userId);
    this.cache.botBlacklistData[userId] = {
      userId,
      reason: reason || 'Violation of Athena Bot Rules & Security Protocols',
      moderatorId: moderatorId || null,
      timestamp: Date.now()
    };
    this.save();
    return true;
  }

  removeUserFromBotBlacklist(userId) {
    if (!this.cache.botBlacklist) this.cache.botBlacklist = [];
    const initialLen = this.cache.botBlacklist.length;
    this.cache.botBlacklist = this.cache.botBlacklist.filter(id => id !== userId);
    if (this._botBlacklistSet) this._botBlacklistSet.delete(userId);
    if (this.cache.botBlacklistData && this.cache.botBlacklistData[userId]) {
      delete this.cache.botBlacklistData[userId];
    }
    if (this.cache.botBlacklist.length < initialLen || this.cache.botBlacklistData) {
      this.save();
      return true;
    }
    return false;
  }

  // --- Bump Reminders ---
  getBumpReminders() {
    if (!this.cache.bumpReminders) this.cache.bumpReminders = {};
    return this.cache.bumpReminders;
  }

  setBumpReminder(guildId, data) {
    if (!this.cache.bumpReminders) this.cache.bumpReminders = {};
    this.cache.bumpReminders[guildId] = data;
    this.save();
  }

  deleteBumpReminder(guildId) {
    if (!this.cache.bumpReminders) this.cache.bumpReminders = {};
    if (this.cache.bumpReminders[guildId]) {
      delete this.cache.bumpReminders[guildId];
      this.save();
    }
  }
  // --- Edit Ratings ---
  getEditRating(messageId) {
    if (!this.cache.editRatings) this.cache.editRatings = {};
    return this.cache.editRatings[messageId];
  }

  getAllEditRatings() {
    if (!this.cache.editRatings) this.cache.editRatings = {};
    return this.cache.editRatings;
  }

  createEditRating(messageId, data) {
    if (!this.cache.editRatings) this.cache.editRatings = {};
    this.cache.editRatings[messageId] = {
      authorId: data.authorId,
      authorName: data.authorName,
      mediaUrl: data.mediaUrl,
      votes: {}
    };
    this.save();
  }

  updateEditRating(messageId, userId, userName, starCount) {
    if (!this.cache.editRatings) this.cache.editRatings = {};
    if (this.cache.editRatings[messageId]) {
      this.cache.editRatings[messageId].votes[userId] = { stars: starCount, name: userName };
      this.save();
      return true;
    }
    return false;
  }

  deleteEditRating(messageId) {
    if (!this.cache.editRatings) this.cache.editRatings = {};
    if (this.cache.editRatings[messageId]) {
      delete this.cache.editRatings[messageId];
      this.save();
    }
  }

  // --- Rate Channels ---
  getRateChannel(guildId) {
    if (!this.cache.rateChannels) this.cache.rateChannels = {};
    return this.cache.rateChannels[guildId] || null;
  }

  setRateChannel(guildId, channelId) {
    if (!this.cache.rateChannels) this.cache.rateChannels = {};
    this.cache.rateChannels[guildId] = channelId;
    this.save();
  }

  // --- Liked Songs ---

    // --- PING ALERTS ---
    getPingAlertBlocks(userId) {
      if (!this.cache.pingAlertBlocks) this.cache.pingAlertBlocks = {};
      return this.cache.pingAlertBlocks[userId] || [];
    }
    
    addPingAlertBlock(userId, guildId) {
      if (!this.cache.pingAlertBlocks) this.cache.pingAlertBlocks = {};
      if (!this.cache.pingAlertBlocks[userId]) this.cache.pingAlertBlocks[userId] = [];
      if (!this.cache.pingAlertBlocks[userId].includes(guildId)) {
        this.cache.pingAlertBlocks[userId].push(guildId);
        this.save();
        return true;
      }
      return false;
    }

    removePingAlertBlock(userId, guildId) {
      if (!userId || !guildId || !this.cache.pingAlertBlocks?.[userId]) return false;
      const uid = String(userId);
      const gid = String(guildId);
      const list = this.cache.pingAlertBlocks[uid];
      if (!Array.isArray(list)) return false;
      const next = list.filter((id) => String(id) !== gid);
      if (next.length === list.length) return false;
      if (next.length === 0) {
        delete this.cache.pingAlertBlocks[uid];
      } else {
        this.cache.pingAlertBlocks[uid] = next;
      }
      this.save();
      return true;
    }

    clearPingAlertBlocks(userId) {
      if (!userId || !this.cache.pingAlertBlocks?.[userId]) return 0;
      const uid = String(userId);
      const prevCount = Array.isArray(this.cache.pingAlertBlocks[uid]) ? this.cache.pingAlertBlocks[uid].length : 0;
      delete this.cache.pingAlertBlocks[uid];
      if (prevCount > 0) this.save();
      return prevCount;
    }

    isTagDmEnabled(guildId) {
      const cfg = this.getGuildConfig(guildId);
      if (cfg.tagDmNotifications !== undefined) return Boolean(cfg.tagDmNotifications);
      if (cfg.pingAlertsEnabled !== undefined) return Boolean(cfg.pingAlertsEnabled);
      return true; // Default is true
    }

    setTagDmEnabled(guildId, enabled) {
      return this.updateGuildConfig(guildId, {
        tagDmNotifications: !!enabled,
        pingAlertsEnabled: !!enabled
      });
    }

  getLikedSongs(userId) {
    if (!this.cache.likedSongs) this.cache.likedSongs = {};
    return this.cache.likedSongs[userId] || [];
  }

  toggleLikedSong(userId, song) {
    if (!this.cache.likedSongs) this.cache.likedSongs = {};
    if (!this.cache.likedSongs[userId]) this.cache.likedSongs[userId] = [];
    
    const idx = this.cache.likedSongs[userId].findIndex(s => s.url === song.url);
    let added = false;
    if (idx !== -1) {
      this.cache.likedSongs[userId].splice(idx, 1);
    } else {
      this.cache.likedSongs[userId].push({
         title: song.title,
         url: song.url,
         duration: song.duration,
         artworkUrl: song.artworkUrl,
         encoded: song.encoded
      });
      added = true;
    }
    this.save();
    return added;
  }

  // ==========================================
  // SERVER BANNING
  // ==========================================
  addBannedServer(guildId) {
    if (!this.cache.bannedServers) this.cache.bannedServers = [];
    if (!this.cache.bannedServers.includes(guildId)) {
      this.cache.bannedServers.push(guildId);
      if (!this._bannedServersSet) this._bannedServersSet = new Set(this.cache.bannedServers);
      this._bannedServersSet.add(guildId);
      this.save();
      return true;
    }
    return false;
  }

  removeBannedServer(guildId) {
    if (!this.cache.bannedServers) return false;
    const idx = this.cache.bannedServers.indexOf(guildId);
    if (idx > -1) {
      this.cache.bannedServers.splice(idx, 1);
      if (this._bannedServersSet) this._bannedServersSet.delete(guildId);
      this.save();
      return true;
    }
    return false;
  }

  isServerBanned(guildId) {
    if (!this._bannedServersSet) this._bannedServersSet = new Set(this.cache.bannedServers || []);
    return this._bannedServersSet.has(guildId);
  }

  // --- STICKY MESSAGES ---
  
  getStickyMessage(guildId, channelId) {
    if (!this.cache.stickyMessages) this.cache.stickyMessages = {};
    if (!this.cache.stickyMessages[guildId]) return null;
    return this.cache.stickyMessages[guildId][channelId] || null;
  }

  getGuildStickyMessages(guildId) {
    if (!this.cache.stickyMessages || !this.cache.stickyMessages[guildId]) return [];
    return Object.entries(this.cache.stickyMessages[guildId])
      .filter(([, data]) => Boolean(data))
      .map(([channelId, data]) => ({ channelId, data }));
  }

  setStickyMessage(guildId, channelId, contentOrData, extra = {}) {
    if (!this.cache.stickyMessages) this.cache.stickyMessages = {};
    if (!this.cache.stickyMessages[guildId]) {
      this.cache.stickyMessages[guildId] = {};
    }
    const existing = this.cache.stickyMessages[guildId][channelId] || {};
    if (contentOrData && typeof contentOrData === 'object') {
      const payloadObj = contentOrData.payload || contentOrData;
      this.cache.stickyMessages[guildId][channelId] = {
        mode: 'payload',
        payload: payloadObj,
        previewTitle: contentOrData.previewTitle || extra.previewTitle || 'Custom UI / Message',
        sourceMessageId: contentOrData.sourceMessageId || extra.sourceMessageId || null,
        sourceChannelId: contentOrData.sourceChannelId || extra.sourceChannelId || null,
        setBy: contentOrData.setBy || extra.setBy || null,
        setAt: Date.now(),
        content: null,
        footerText: null,
        lastMessageId: extra.lastMessageId !== undefined ? extra.lastMessageId : (existing.lastMessageId || null),
        lastSentAt: 0
      };
    } else {
      this.cache.stickyMessages[guildId][channelId] = {
        mode: 'text',
        content: String(contentOrData || ''),
        payload: null,
        previewTitle: null,
        sourceMessageId: null,
        sourceChannelId: null,
        setBy: extra.setBy || existing.setBy || null,
        setAt: Date.now(),
        footerText: extra.footerText !== undefined ? extra.footerText : (existing.footerText || null),
        lastMessageId: extra.lastMessageId !== undefined ? extra.lastMessageId : (existing.lastMessageId || null),
        lastSentAt: 0
      };
    }
    this._touchDomain('stickyMessages');
    this.saveCritical();
    return true;
  }

  setStickyFooter(guildId, channelId, footerText) {
    if (!this.cache.stickyMessages) return false;
    if (!this.cache.stickyMessages[guildId]) return false;
    if (this.cache.stickyMessages[guildId][channelId]) {
      this.cache.stickyMessages[guildId][channelId].footerText = footerText;
      this.cache.stickyMessages[guildId][channelId].lastSentAt = 0;
      this._touchDomain('stickyMessages');
      this.saveCritical();
      return true;
    }
    return false;
  }

  removeStickyMessage(guildId, channelId) {
    if (!this.cache.stickyMessages) return false;
    if (!this.cache.stickyMessages[guildId]) return false;
    if (this.cache.stickyMessages[guildId][channelId]) {
      delete this.cache.stickyMessages[guildId][channelId];
      if (Object.keys(this.cache.stickyMessages[guildId]).length === 0) {
        delete this.cache.stickyMessages[guildId];
      }
      this._touchDomain('stickyMessages');
      this.saveCritical();
      return true;
    }
    return false;
  }

  clearGuildStickyMessages(guildId) {
    if (!this.cache.stickyMessages || !this.cache.stickyMessages[guildId]) return [];
    const removedEntries = Object.entries(this.cache.stickyMessages[guildId]).map(([channelId, data]) => ({
      channelId,
      data
    }));
    delete this.cache.stickyMessages[guildId];
    this._touchDomain('stickyMessages');
    this.saveCritical();
    return removedEntries;
  }

  updateStickyMessageData(guildId, channelId, messageId, sentAt) {
    if (!this.cache.stickyMessages) return;
    if (!this.cache.stickyMessages[guildId]) return;
    if (this.cache.stickyMessages[guildId][channelId]) {
      this.cache.stickyMessages[guildId][channelId].lastMessageId = messageId;
      this.cache.stickyMessages[guildId][channelId].lastSentAt = sentAt;
      this.save();
    }
  }
  // --------------------------------------------------------------------------
  // AFK SYSTEM
  // --------------------------------------------------------------------------
  
  setAfk(userId, reason, timestamp) {
    this.cache.afk[userId] = { reason, timestamp };
    this.save();
  }

  getAfk(userId) {
    return this.cache.afk[userId] || null;
  }

  removeAfk(userId) {
    if (this.cache.afk[userId]) {
      delete this.cache.afk[userId];
      this.save();
      return true;
    }
    return false;
  }

  // --- YouTube Notifier Config ---
  getYouTubeNotifiers(guildId) {
    return this.getGuildConfig(guildId).youtubeNotifiers || [];
  }

  addYouTubeNotifier(guildId, data) {
    const config = this.getGuildConfig(guildId);
    if (!config.youtubeNotifiers) config.youtubeNotifiers = [];
    config.youtubeNotifiers.push(data);
    this.save();
  }

  removeYouTubeNotifier(guildId, youtubeId) {
    const config = this.getGuildConfig(guildId);
    if (!config.youtubeNotifiers) return false;
    const initialLen = config.youtubeNotifiers.length;
    config.youtubeNotifiers = config.youtubeNotifiers.filter(n => n.youtubeId !== youtubeId);
    if (config.youtubeNotifiers.length !== initialLen) {
      this.save();
      return true;
    }
    return false;
  }

  updateYouTubeNotifier(guildId, youtubeId, discordChannelId, lastVideoId) {
    const config = this.getGuildConfig(guildId);
    if (!config.youtubeNotifiers) return;
    const notifier = config.youtubeNotifiers.find(n => n.youtubeId === youtubeId && n.discordChannelId === discordChannelId);
    if (notifier) {
      if (!notifier.recentVideoIds) {
        notifier.recentVideoIds = notifier.lastVideoId ? [notifier.lastVideoId] : [];
      }
      notifier.lastVideoId = lastVideoId;
      notifier.recentVideoIds.unshift(lastVideoId);
      // Keep only last 10
      if (notifier.recentVideoIds.length > 10) {
        notifier.recentVideoIds.pop();
      }
      this.save();
    }
  }
  setFileUploadChannel(guildId, channelId) {
    const config = this.getGuildConfig(guildId);
    config.fileUploadChannelId = channelId;
    config.emjsUploadChannelId = channelId;
    this.save();
    return true;
  }

  getFileUploadChannel(guildId) {
    const config = this.getGuildConfig(guildId);
    return config?.fileUploadChannelId || config?.emjsUploadChannelId || null;
  }

  setEmjsUploadChannel(guildId, channelId) {
    return this.setFileUploadChannel(guildId, channelId);
  }

  getEmjsUploadChannel(guildId) {
    return this.getFileUploadChannel(guildId);
  }

  // --- NP SYSTEM METHODS ---
  
  getNpManagers() {
    return this.cache.npManagers || [];
  }

  isNpManager(userId) {
    return (this.cache.npManagers || []).includes(userId);
  }

  addNpManager(userId) {
    if (!this.cache.npManagers) this.cache.npManagers = [];
    if (!this.cache.npManagers.includes(userId)) {
      this.cache.npManagers.push(userId);
      this._touchDomain('np');
      this.flushSync();
    }
  }

  removeNpManager(userId) {
    if (this.cache.npManagers) {
      const next = this.cache.npManagers.filter(id => id !== userId);
      if (next.length !== this.cache.npManagers.length) {
        this.cache.npManagers = next;
        this._touchDomain('np');
        this.flushSync();
      }
    }
  }

  getNpUser(userId) {
    const user = (this.cache.npUsers || {})[userId];
    if (user && user.expiresAt && Date.now() > user.expiresAt) {
      this.removeNpUser(userId);
      return null;
    }
    return user || null;
  }

  getAllNpUsers() {
    return this.cache.npUsers || {};
  }

  addNpUser(userId, expiresAt, appointedBy) {
    const cleanId = String(typeof userId === 'object' ? (userId?.id || userId?.user?.id || '') : (userId || '')).replace(/[<@!>]/g, '').trim();
    if (!cleanId) return;
    if (!this.cache.npUsers || typeof this.cache.npUsers !== 'object') this.cache.npUsers = {};
    this.cache.npUsers[cleanId] = {
      expiresAt: expiresAt ?? null,
      appointedBy: appointedBy ? String(appointedBy).replace(/[<@!>]/g, '').trim() : null,
      addedAt: Date.now()
    };
    this._touchDomain('np');
    this.flushSync();
    import('./utils/mongoSync.js').then((m) => m.syncNpToMongoNow?.(this)).catch(() => null);
  }

  removeNpUser(userId) {
    if (this.cache.npUsers && this.cache.npUsers[userId]) {
      delete this.cache.npUsers[userId];
      this._touchDomain('np');
      this.flushSync();
      import('./utils/mongoSync.js').then((m) => m.syncNpToMongoNow?.(this)).catch(() => null);
      return true;
    }
    return false;
  }

  getNpServer(guildId) {
    const server = (this.cache.npServers || {})[guildId];
    if (server && server.expiresAt && Date.now() > server.expiresAt) {
      this.removeNpServer(guildId);
      return null;
    }
    return server || null;
  }

  getAllNpServers() {
    return this.cache.npServers || {};
  }

  addNpServer(guildId, expiresAt, appointedBy) {
    if (!this.cache.npServers) this.cache.npServers = {};
    this.cache.npServers[guildId] = {
      expiresAt: expiresAt,
      appointedBy: appointedBy,
      addedAt: Date.now()
    };
    this._touchDomain('np');
    this.flushSync();
  }

  removeNpServer(guildId) {
    if (this.cache.npServers && this.cache.npServers[guildId]) {
      delete this.cache.npServers[guildId];
      this._touchDomain('np');
      this.flushSync();
      return true;
    }
    return false;
  }

  isNpPaused() {
    return !!this.cache.npPaused;
  }

  setNpPaused(paused) {
    this.cache.npPaused = paused;
    this._touchDomain('np');
    this.flushSync();
  }

  getNpBannedCommands() {
    return this.cache.npBannedCommands || [];
  }

  banNpCommand(commandName) {
    if (!this.cache.npBannedCommands) this.cache.npBannedCommands = [];
    const name = commandName.toLowerCase();
    if (!this.cache.npBannedCommands.includes(name)) {
      this.cache.npBannedCommands.push(name);
      this._touchDomain('np');
      this.flushSync();
      return true;
    }
    return false;
  }

  unbanNpCommand(commandName) {
    if (!this.cache.npBannedCommands) return false;
    const name = commandName.toLowerCase();
    const initialLen = this.cache.npBannedCommands.length;
    this.cache.npBannedCommands = this.cache.npBannedCommands.filter(c => c !== name);
    if (this.cache.npBannedCommands.length !== initialLen) {
      this._touchDomain('np');
      this.flushSync();
      return true;
    }
    return false;
  }

  // --- ADEL (Auto-Delete) SYSTEM ---
  getAdelList(guildId, channelId) {
    if (!this.cache.adelList) this.cache.adelList = {};
    if (!this.cache.adelList[guildId]) return [];
    return this.cache.adelList[guildId][channelId] || [];
  }

  addAdel(guildId, channelId, userId) {
    if (!this.cache.adelList) this.cache.adelList = {};
    if (!this.cache.adelList[guildId]) this.cache.adelList[guildId] = {};
    if (!this.cache.adelList[guildId][channelId]) this.cache.adelList[guildId][channelId] = [];
    if (!this.cache.adelList[guildId][channelId].includes(userId)) {
      this.cache.adelList[guildId][channelId].push(userId);
      this.save();
      return true;
    }
    return false;
  }

  removeAdel(guildId, channelId, userId) {
    if (!this.cache.adelList) return false;
    if (!this.cache.adelList[guildId]) return false;
    if (!this.cache.adelList[guildId][channelId]) return false;
    const idx = this.cache.adelList[guildId][channelId].indexOf(userId);
    if (idx > -1) {
      this.cache.adelList[guildId][channelId].splice(idx, 1);
      if (this.cache.adelList[guildId][channelId].length === 0) {
        delete this.cache.adelList[guildId][channelId];
        if (Object.keys(this.cache.adelList[guildId]).length === 0) {
          delete this.cache.adelList[guildId];
        }
      }
      this.save();
      return true;
    }
    return false;
  }

  // --- IGNORE SYSTEM ---
  getIgnoredChannels(guildId) {
    const config = this.getGuildConfig(guildId);
    if (!config.ignoredChannels) {
      config.ignoredChannels = [];
      this.save();
    }
    return config.ignoredChannels;
  }

  updateIgnoredChannels(guildId, channels) {
    const config = this.getGuildConfig(guildId);
    config.ignoredChannels = channels;
    this.save();
  }

  getIgnoredCategories(guildId) {
    const config = this.getGuildConfig(guildId);
    if (!config.ignoredCategories) {
      config.ignoredCategories = [];
      this.save();
    }
    return config.ignoredCategories;
  }

  updateIgnoredCategories(guildId, categories) {
    const config = this.getGuildConfig(guildId);
    config.ignoredCategories = categories;
    this.save();
  }
  // --- TTS SYSTEM ---
  getAutoTtsVc(guildId) {
    if (!this.cache.tts) this.cache.tts = { users: {}, autoTts: {}, autoVc: {} };
    if (!this.cache.tts.autoVc) this.cache.tts.autoVc = {};
    return this.cache.tts.autoVc[guildId] || null;
  }

  setAutoTtsVc(guildId, vcId) {
    if (!this.cache.tts) this.cache.tts = { users: {}, autoTts: {}, autoVc: {} };
    if (!this.cache.tts.autoVc) this.cache.tts.autoVc = {};
    this.cache.tts.autoVc[guildId] = vcId ?? null;
    this._touchDomain('tts');
    this.flushSync();
  }

  getTtsAccessLock() {
    if (!this.cache.tts || typeof this.cache.tts !== 'object') {
      this.cache.tts = { users: {}, autoTts: {}, autoVc: {} };
    }
    if (!this.cache.tts.accessLock || typeof this.cache.tts.accessLock !== 'object') {
      this.cache.tts.accessLock = {
        locked: false,
        updatedBy: null,
        updatedAt: null,
        reason: '',
        allowedUsers: [],
        blockedUsers: [],
        lockedGuilds: {}
      };
    }
    const lock = this.cache.tts.accessLock;
    if (!Array.isArray(lock.allowedUsers)) lock.allowedUsers = [];
    if (!Array.isArray(lock.blockedUsers)) lock.blockedUsers = [];
    if (!lock.lockedGuilds || typeof lock.lockedGuilds !== 'object' || Array.isArray(lock.lockedGuilds)) {
      lock.lockedGuilds = {};
    }
    lock.locked = Boolean(lock.locked);
    return lock;
  }

  isGuildTtsLocked(guildId) {
    const gid = String(guildId || '').trim();
    if (!gid) return false;
    const lock = this.getTtsAccessLock();
    return Boolean(lock.lockedGuilds?.[gid]);
  }

  /**
   * Checks whether `userId` may execute TTS commands, interactions, or Auto-TTS (optionally scoped to `guildId`).
   * Primary Bot Owner (`getPrimaryBotOwnerId()`) is ALWAYS permitted even when globally or server-locked.
   */
  isUserAllowedTts(userId, guildId = null) {
    const uid = String(userId || '').trim();
    if (!uid) return false;
    if (isPrimaryBotOwnerId(uid)) return true;
    const lock = this.getTtsAccessLock();
    if (lock.blockedUsers.includes(uid)) return false;
    if (lock.locked) return lock.allowedUsers.includes(uid);
    const gid = guildId ? String(guildId).trim() : '';
    if (gid && lock.lockedGuilds?.[gid]) return lock.allowedUsers.includes(uid);
    return true;
  }

  setTtsGuildLock(guildId, locked, actorId = null, reason = '', guildName = '') {
    const gid = String(guildId || '').trim();
    if (!/^\d{17,20}$/.test(gid)) return { ok: false, reason: 'invalid_id' };
    const lock = this.getTtsAccessLock();
    const shouldLock = Boolean(locked);
    if (shouldLock) {
      lock.lockedGuilds[gid] = {
        lockedAt: Date.now(),
        lockedBy: String(actorId || getPrimaryBotOwnerId()),
        reason: String(reason || '').slice(0, 120),
        guildName: String(guildName || '').slice(0, 100)
      };
    } else {
      delete lock.lockedGuilds[gid];
    }
    lock.updatedBy = String(actorId || getPrimaryBotOwnerId());
    lock.updatedAt = Date.now();
    this._touchDomain('tts');
    this.flushSync();
    return {
      ok: true,
      gid,
      locked: shouldLock,
      entry: lock.lockedGuilds[gid] || null
    };
  }

  setTtsGlobalLock(locked, actorId = null, reason = '') {
    const lock = this.getTtsAccessLock();
    lock.locked = Boolean(locked);
    lock.updatedBy = String(actorId || getPrimaryBotOwnerId());
    lock.updatedAt = Date.now();
    lock.reason = String(reason || '').slice(0, 120);
    if (!lock.locked) {
      // Unlocking globally also clears explicit per-user blocks
      lock.blockedUsers = [];
    }
    this._touchDomain('tts');
    this.flushSync();
    return { ...lock, allowedUsers: [...lock.allowedUsers], blockedUsers: [...lock.blockedUsers] };
  }

  grantTtsUserAccess(userId, actorId = null) {
    const uid = String(userId || '').trim();
    if (!/^\d{17,20}$/.test(uid)) return { ok: false, reason: 'invalid_id' };
    const lock = this.getTtsAccessLock();
    lock.blockedUsers = lock.blockedUsers.filter((id) => id !== uid);
    const alreadyAllowed = lock.allowedUsers.includes(uid);
    if (!alreadyAllowed) lock.allowedUsers.push(uid);
    lock.updatedBy = String(actorId || getPrimaryBotOwnerId());
    lock.updatedAt = Date.now();
    this._touchDomain('tts');
    this.flushSync();
    return { ok: true, alreadyAllowed, uid };
  }

  revokeTtsUserAccess(userId, actorId = null) {
    const uid = String(userId || '').trim();
    if (!/^\d{17,20}$/.test(uid)) return { ok: false, reason: 'invalid_id' };
    if (isPrimaryBotOwnerId(uid)) return { ok: false, reason: 'primary_protected' };
    const lock = this.getTtsAccessLock();
    lock.allowedUsers = lock.allowedUsers.filter((id) => id !== uid);
    if (!lock.blockedUsers.includes(uid)) lock.blockedUsers.push(uid);
    lock.updatedBy = String(actorId || getPrimaryBotOwnerId());
    lock.updatedAt = Date.now();
    this._touchDomain('tts');
    this.flushSync();
    return { ok: true, uid };
  }

  clearTtsUserExceptions(actorId = null) {
    const lock = this.getTtsAccessLock();
    const clearedAllowed = lock.allowedUsers.length;
    const clearedBlocked = lock.blockedUsers.length;
    const clearedGuilds = Object.keys(lock.lockedGuilds || {}).length;
    lock.allowedUsers = [];
    lock.blockedUsers = [];
    lock.lockedGuilds = {};
    lock.updatedBy = String(actorId || getPrimaryBotOwnerId());
    lock.updatedAt = Date.now();
    this._touchDomain('tts');
    this.flushSync();
    return { clearedAllowed, clearedBlocked, clearedGuilds };
  }

  getGuildProfileConfig(guildId) {
    const cfg = this.getGuildConfig(guildId);
    const cur = cfg.serverProfile && typeof cfg.serverProfile === 'object' ? cfg.serverProfile : {};
    return {
      visibility: [1, 2, 3].includes(Number(cur.visibility)) ? Number(cur.visibility) : 1,
      gameIds: Array.isArray(cur.gameIds) ? cur.gameIds : [],
      traits: Array.isArray(cur.traits) ? cur.traits : [],
      brandColor: cur.brandColor || null,
      tag: cur.tag || null,
      updatedAt: cur.updatedAt || null
    };
  }

  updateGuildProfileConfig(guildId, patch = {}) {
    const cur = this.getGuildProfileConfig(guildId);
    const next = { ...cur, ...patch, updatedAt: Date.now() };
    this.updateGuildConfig(guildId, { serverProfile: next });
    return next;
  }

  getTtsPrefs(userId) {
    if (!this.cache.tts) this.cache.tts = { users: {}, autoTts: {}, autoVc: {}, customVoices: {} };
    if (!this.cache.tts.users[userId]) {
      this.cache.tts.users[userId] = { lang: 'en', mode: 'normal' };
    } else if (!this.cache.tts.users[userId].mode) {
      this.cache.tts.users[userId].mode = 'normal';
    }
    return this.cache.tts.users[userId];
  }

  updateTtsPrefs(userId, prefs) {
    if (!this.cache.tts) this.cache.tts = { users: {}, autoTts: {}, autoVc: {}, customVoices: {} };
    this.cache.tts.users[userId] = { ...this.getTtsPrefs(userId), ...prefs };
    this._touchDomain?.('tts');
    this.save();
  }

  getCustomTtsVoiceId(voiceKey) {
    const key = String(voiceKey || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!key) return null;
    return this.cache.tts?.customVoices?.[key] || null;
  }

  setCustomTtsVoiceId(voiceKey, elevenLabsVoiceId) {
    const key = String(voiceKey || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!key) return null;
    if (!this.cache.tts) this.cache.tts = { users: {}, autoTts: {}, autoVc: {}, customVoices: {} };
    if (!this.cache.tts.customVoices) this.cache.tts.customVoices = {};
    if (!elevenLabsVoiceId) {
      delete this.cache.tts.customVoices[key];
    } else {
      this.cache.tts.customVoices[key] = String(elevenLabsVoiceId).trim();
    }
    this._touchDomain?.('tts');
    this.flushSync();
    return this.cache.tts.customVoices[key] || null;
  }

  getAutoTtsUsers(guildId) {
    if (!this.cache.tts) this.cache.tts = { users: {}, autoTts: {} };
    if (!this.cache.tts.autoTts[guildId]) {
      this.cache.tts.autoTts[guildId] = [];
    }
    return this.cache.tts.autoTts[guildId];
  }

  // --- STOCK MARKET SYSTEM ---
  setStockChannel(guildId, channelId) {
    const config = this.getGuildConfig(guildId);
    config.stockChannelId = channelId;
    config.dailyStockEnabled = !!channelId;
    this.save();
    return true;
  }

  getStockChannel(guildId) {
    const config = this.getGuildConfig(guildId);
    return config?.stockChannelId || null;
  }

  isDailyStockEnabled(guildId) {
    const config = this.getGuildConfig(guildId);
    return !!(config?.dailyStockEnabled && config?.stockChannelId);
  }

  setLastDailyStockSent(guildId, dateStr) {
    const config = this.getGuildConfig(guildId);
    config.lastDailyStockSentDate = dateStr;
    this.save();
    return true;
  }

  getAllStockChannels() {
    const results = [];
    if (!this.cache?.guilds) return results;
    for (const [guildId, cfg] of Object.entries(this.cache.guilds)) {
      if (cfg?.stockChannelId && cfg?.dailyStockEnabled) {
        results.push({ guildId, channelId: cfg.stockChannelId, lastSent: cfg.lastDailyStockSentDate });
      }
    }
    return results;
  }

  // --- DYNAMIC STOCK & TICKER REGISTRY ---

  getDynamicStockSymbol(query) {
    if (!query) return null;
    const clean = String(query).trim().toUpperCase();
    if (!this.cache.dynamicStockSymbols) this.cache.dynamicStockSymbols = {};

    if (this.cache.dynamicStockSymbols[clean]) {
      return this.cache.dynamicStockSymbols[clean];
    }

    // Pre-seeded rebrand & demerger fallbacks
    const KNOWN_RENAME_SEED = {
      'ZOMATO': { symbol: 'ETERNAL.NS', name: 'ETERNAL LIMITED (Zomato)', exchange: 'NSI', currency: 'INR', assetType: 'EQUITY' },
      'ETERNAL': { symbol: 'ETERNAL.NS', name: 'ETERNAL LIMITED', exchange: 'NSI', currency: 'INR', assetType: 'EQUITY' },
      'TATAMOTORS': { symbol: 'TMCV.NS', name: 'TATA MOTORS LIMITED', exchange: 'NSI', currency: 'INR', assetType: 'EQUITY' },
      'TMCV': { symbol: 'TMCV.NS', name: 'TATA MOTORS LIMITED', exchange: 'NSI', currency: 'INR', assetType: 'EQUITY' },
      'TMPV': { symbol: 'TMPV.NS', name: 'TATA MOTORS PASSENGER VEHICLES', exchange: 'NSI', currency: 'INR', assetType: 'EQUITY' },
      'SWIGGY': { symbol: 'SWIGGY.NS', name: 'SWIGGY LIMITED', exchange: 'NSI', currency: 'INR', assetType: 'EQUITY' },
      'HYUNDAI': { symbol: 'HYUNDAI.NS', name: 'HYUNDAI MOTOR INDIA LTD', exchange: 'NSI', currency: 'INR', assetType: 'EQUITY' },
      'OLAELEC': { symbol: 'OLAELEC.NS', name: 'OLA ELECTRIC MOBILITY', exchange: 'NSI', currency: 'INR', assetType: 'EQUITY' },
      'OLA': { symbol: 'OLAELEC.NS', name: 'OLA ELECTRIC MOBILITY', exchange: 'NSI', currency: 'INR', assetType: 'EQUITY' },
      'BAJAJHFL': { symbol: 'BAJAJHFL.NS', name: 'BAJAJ HOUSING FINANCE', exchange: 'NSI', currency: 'INR', assetType: 'EQUITY' },
      'PAYTM': { symbol: 'PAYTM.NS', name: 'ONE97 COMMUNICATIONS (Paytm)', exchange: 'NSI', currency: 'INR', assetType: 'EQUITY' },
      'ONE97': { symbol: 'PAYTM.NS', name: 'ONE97 COMMUNICATIONS (Paytm)', exchange: 'NSI', currency: 'INR', assetType: 'EQUITY' },
      'NYKAA': { symbol: 'NYKAA.NS', name: 'FSN E-COMMERCE (Nykaa)', exchange: 'NSI', currency: 'INR', assetType: 'EQUITY' },
      'FSN': { symbol: 'NYKAA.NS', name: 'FSN E-COMMERCE (Nykaa)', exchange: 'NSI', currency: 'INR', assetType: 'EQUITY' },
      'DELHIVERY': { symbol: 'DELHIVERY.NS', name: 'DELHIVERY LIMITED', exchange: 'NSI', currency: 'INR', assetType: 'EQUITY' },
      'POLICYBZR': { symbol: 'POLICYBZR.NS', name: 'PB FINTECH (Policybazaar)', exchange: 'NSI', currency: 'INR', assetType: 'EQUITY' },
      'POLICYBAZAAR': { symbol: 'POLICYBZR.NS', name: 'PB FINTECH (Policybazaar)', exchange: 'NSI', currency: 'INR', assetType: 'EQUITY' },
      'PBFINTECH': { symbol: 'POLICYBZR.NS', name: 'PB FINTECH (Policybazaar)', exchange: 'NSI', currency: 'INR', assetType: 'EQUITY' },
      'PALANTIR': { symbol: 'PLTR', name: 'Palantir Technologies Inc.', exchange: 'NASDAQ', currency: 'USD', assetType: 'EQUITY' },
      'FB': { symbol: 'META', name: 'Meta Platforms, Inc.', exchange: 'NASDAQ', currency: 'USD', assetType: 'EQUITY' },
      'FACEBOOK': { symbol: 'META', name: 'Meta Platforms, Inc.', exchange: 'NASDAQ', currency: 'USD', assetType: 'EQUITY' },
      'TWTR': { symbol: 'X', name: 'X Corp (formerly Twitter)', exchange: 'GLOBAL', currency: 'USD', assetType: 'EQUITY' },
      'TWITTER': { symbol: 'X', name: 'X Corp (formerly Twitter)', exchange: 'GLOBAL', currency: 'USD', assetType: 'EQUITY' },
      'GOOGLE': { symbol: 'GOOGL', name: 'Alphabet Inc. (Google)', exchange: 'NASDAQ', currency: 'USD', assetType: 'EQUITY' },
      'ALPHABET': { symbol: 'GOOGL', name: 'Alphabet Inc. (Google)', exchange: 'NASDAQ', currency: 'USD', assetType: 'EQUITY' },
      'APPLE': { symbol: 'AAPL', name: 'Apple Inc.', exchange: 'NASDAQ', currency: 'USD', assetType: 'EQUITY' },
      'MICROSOFT': { symbol: 'MSFT', name: 'Microsoft Corporation', exchange: 'NASDAQ', currency: 'USD', assetType: 'EQUITY' },
      'TESLA': { symbol: 'TSLA', name: 'Tesla, Inc.', exchange: 'NASDAQ', currency: 'USD', assetType: 'EQUITY' },
      'NVIDIA': { symbol: 'NVDA', name: 'NVIDIA Corporation', exchange: 'NASDAQ', currency: 'USD', assetType: 'EQUITY' },
      'AMAZON': { symbol: 'AMZN', name: 'Amazon.com, Inc.', exchange: 'NASDAQ', currency: 'USD', assetType: 'EQUITY' },
      'HDFC': { symbol: 'HDFCBANK.NS', name: 'HDFC Bank Ltd', exchange: 'NSI', currency: 'INR', assetType: 'EQUITY' },
      'IDFC': { symbol: 'IDFCFIRSTB.NS', name: 'IDFC First Bank Ltd', exchange: 'NSI', currency: 'INR', assetType: 'EQUITY' },
      'IDFCFIRST': { symbol: 'IDFCFIRSTB.NS', name: 'IDFC First Bank Ltd', exchange: 'NSI', currency: 'INR', assetType: 'EQUITY' },
      'LTI': { symbol: 'LTIM.NS', name: 'LTIMindtree Limited', exchange: 'NSI', currency: 'INR', assetType: 'EQUITY' },
      'MINDTREE': { symbol: 'LTIM.NS', name: 'LTIMindtree Limited', exchange: 'NSI', currency: 'INR', assetType: 'EQUITY' }
    };

    if (KNOWN_RENAME_SEED[clean]) {
      const item = { ...KNOWN_RENAME_SEED[clean], updatedAt: Date.now() };
      this.cache.dynamicStockSymbols[clean] = item;
      this.save();
      return item;
    }

    return null;
  }

  saveDynamicStockSymbol(query, resolvedSymbol, meta = {}) {
    if (!query || !resolvedSymbol) return false;
    const clean = String(query).trim().toUpperCase();
    if (!this.cache.dynamicStockSymbols) this.cache.dynamicStockSymbols = {};

    const entry = {
      symbol: resolvedSymbol,
      name: meta.name || clean,
      exchange: meta.exchange || 'GLOBAL',
      currency: meta.currency || 'USD',
      assetType: meta.assetType || 'EQUITY',
      updatedAt: Date.now()
    };

    this.cache.dynamicStockSymbols[clean] = entry;

    const cleanResolved = resolvedSymbol.toUpperCase();
    if (clean !== cleanResolved) {
      this.cache.dynamicStockSymbols[cleanResolved] = entry;
    }

    this.save();
    return true;
  }

  deleteDynamicStockSymbol(query) {
    if (!query) return false;
    const clean = String(query).trim().toUpperCase();
    if (this.cache.dynamicStockSymbols && this.cache.dynamicStockSymbols[clean]) {
      delete this.cache.dynamicStockSymbols[clean];
      this.save();
      return true;
    }
    return false;
  }

  getAllDynamicStockSymbols(limit = 100) {
    if (!this.cache.dynamicStockSymbols) return [];
    return Object.entries(this.cache.dynamicStockSymbols)
      .map(([query, data]) => ({ query, ...data }))
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .slice(0, limit);
  }

  addAutoTtsUser(guildId, userId) {
    const list = this.getAutoTtsUsers(guildId);
    if (!list.includes(userId)) {
      list.push(userId);
      this._touchDomain('tts');
      this.flushSync();
    }
  }

  removeAutoTtsUser(guildId, userId) {
    const list = this.getAutoTtsUsers(guildId);
    if (!this.cache.tts) this.cache.tts = { users: {}, autoTts: {}, autoVc: {} };
    if (!this.cache.tts.autoTts) this.cache.tts.autoTts = {};
    this.cache.tts.autoTts[guildId] = list.filter(id => id !== userId);
    this._touchDomain('tts');
    this.flushSync();
  }

  // --- APP BUILDER SYSTEM ---
  getAppConfig(guildId) {
    if (!this.cache.apps) this.cache.apps = {};
    if (!this.cache.apps[guildId]) {
      this.cache.apps[guildId] = {
        logChannel: null,
        questions: ["Why do you want to be staff?", "What is your timezone?", "Do you have prior experience?"]
      };
    }
    return this.cache.apps[guildId];
  }

  updateAppConfig(guildId, data) {
    const config = this.getAppConfig(guildId);
    this.cache.apps[guildId] = { ...config, ...data };
    this.save();
  }

  // --- SERVER JOIN APPLICATION (GATEKEEPER & REMOTE REVIEW ENGINE) ---
  getEntryConfig(guildId) {
    if (!this.cache.entryConfigs) this.cache.entryConfigs = {};
    if (!this.cache.entryConfigs[guildId]) {
      this.cache.entryConfigs[guildId] = {
        enabled: false,
        gateChannelId: null,
        logChannelId: null,
        holdingRoleId: null,
        verifiedRoleId: null,
        questions: [
          'What brings you to our community?',
          'How did you find this server (invite / friend)?',
          'Have you read and agree to all server rules?'
        ],
        autoDmServerOwner: false
      };
    }
    return this.cache.entryConfigs[guildId];
  }

  updateEntryConfig(guildId, data) {
    const config = this.getEntryConfig(guildId);
    this.cache.entryConfigs[guildId] = { ...config, ...data };
    this.save();
    return this.cache.entryConfigs[guildId];
  }

  getPendingEntryApps(guildId = null) {
    if (!this.cache.entryPending) this.cache.entryPending = {};
    if (guildId && guildId !== 'all') {
      return this.cache.entryPending[guildId] || {};
    }
    const all = {};
    for (const [gid, userMap] of Object.entries(this.cache.entryPending)) {
      for (const [uid, appData] of Object.entries(userMap)) {
        all[`${gid}:${uid}`] = appData;
      }
    }
    return all;
  }

  getPendingEntryApp(guildId, userId) {
    if (!this.cache.entryPending) this.cache.entryPending = {};
    if (guildId) {
      return this.cache.entryPending[guildId]?.[userId] || null;
    }
    for (const [gid, userMap] of Object.entries(this.cache.entryPending)) {
      if (userMap[userId]) return userMap[userId];
    }
    return null;
  }

  savePendingEntryApp(guildId, userId, data) {
    if (!this.cache.entryPending) this.cache.entryPending = {};
    if (!this.cache.entryPending[guildId]) this.cache.entryPending[guildId] = {};
    this.cache.entryPending[guildId][userId] = {
      ...data,
      guildId,
      userId,
      submittedAt: Date.now()
    };
    this.save();
  }

  deletePendingEntryApp(guildId, userId) {
    if (!this.cache.entryPending) return;
    if (guildId && this.cache.entryPending[guildId]) {
      delete this.cache.entryPending[guildId][userId];
      if (Object.keys(this.cache.entryPending[guildId]).length === 0) {
        delete this.cache.entryPending[guildId];
      }
      this.save();
      return;
    }
    for (const gid of Object.keys(this.cache.entryPending)) {
      if (this.cache.entryPending[gid]?.[userId]) {
        delete this.cache.entryPending[gid][userId];
        if (Object.keys(this.cache.entryPending[gid]).length === 0) {
          delete this.cache.entryPending[gid];
        }
        this.save();
        return;
      }
    }
  }

  isBotOwnerEntryRemote() {
    if (this.cache.botOwnerEntryRemote === undefined) {
      this.cache.botOwnerEntryRemote = true; // Enabled by default for bot owner
    }
    return this.cache.botOwnerEntryRemote;
  }

  setBotOwnerEntryRemote(enabled) {
    this.cache.botOwnerEntryRemote = Boolean(enabled);
    this.save();
  }

  // --- VC Drag Sessions Persistence ---
  getActiveVcDrags() {
    return this.cache.vcDrags || {};
  }

  saveActiveVcDrag(guildId, userId, data) {
    if (!this.cache.vcDrags) this.cache.vcDrags = {};
    if (!this.cache.vcDrags[guildId]) this.cache.vcDrags[guildId] = {};
    this.cache.vcDrags[guildId][userId] = data;
    this.save();
  }

  removeActiveVcDrag(guildId, userId) {
    if (!this.cache.vcDrags || !this.cache.vcDrags[guildId]) return;
    delete this.cache.vcDrags[guildId][userId];
    if (Object.keys(this.cache.vcDrags[guildId]).length === 0) {
      delete this.cache.vcDrags[guildId];
    }
    this.save();
  }

  // --- Server Tag VC Drag Rules & Extra-Owner Pause State ---
  getTagDragConfig(guildId) {
    const guildCfg = this.getGuildConfig(guildId);
    if (!guildCfg.tagVcDrags || typeof guildCfg.tagVcDrags !== 'object') {
      guildCfg.tagVcDrags = { rules: [], pausedUsers: {} };
    }
    if (!Array.isArray(guildCfg.tagVcDrags.rules)) guildCfg.tagVcDrags.rules = [];
    if (!guildCfg.tagVcDrags.pausedUsers || typeof guildCfg.tagVcDrags.pausedUsers !== 'object') {
      guildCfg.tagVcDrags.pausedUsers = {};
    }
    return guildCfg.tagVcDrags;
  }

  addTagDragRule(guildId, { identityGuildId = null, tag = null, guildName = null, intervalSec = 2, addedBy = null }) {
    const cfg = this.getTagDragConfig(guildId);
    const normGuildId = identityGuildId ? String(identityGuildId).trim() : null;
    const normTag = tag ? String(tag).trim().toUpperCase().slice(0, 4) : null;
    const normInterval = Math.min(Math.max(parseInt(intervalSec, 10) || 2, 1), 60);
    const ruleId = normGuildId || `TAG:${normTag}`;

    const existing = cfg.rules.find(
      (r) =>
        (normGuildId && (r.identityGuildId === normGuildId || r.id === normGuildId)) ||
        (!normGuildId && !r.identityGuildId && normTag && r.tag === normTag)
    );

    if (existing) {
      if (normTag) existing.tag = normTag;
      if (guildName) existing.guildName = guildName;
      existing.intervalSec = normInterval;
      existing.enabled = true;
      existing.updatedAt = Date.now();
      this.save();
      return { created: false, rule: existing };
    }

    const rule = {
      id: ruleId,
      identityGuildId: normGuildId,
      tag: normTag,
      guildName: guildName || null,
      intervalSec: normInterval,
      enabled: true,
      addedBy: addedBy || null,
      addedAt: Date.now()
    };
    cfg.rules.push(rule);
    this.save();
    return { created: true, rule };
  }

  removeTagDragRule(guildId, query) {
    const cfg = this.getTagDragConfig(guildId);
    const raw = String(query || '').trim();
    const upper = raw.toUpperCase();
    const idx = cfg.rules.findIndex(
      (r) =>
        r.id === raw ||
        r.identityGuildId === raw ||
        (r.tag && r.tag.toUpperCase() === upper) ||
        `TAG:${upper}` === r.id
    );
    if (idx === -1) return null;
    const [removed] = cfg.rules.splice(idx, 1);
    this.save();
    return removed;
  }

  toggleTagDragRule(guildId, query) {
    const cfg = this.getTagDragConfig(guildId);
    const raw = String(query || '').trim();
    const upper = raw.toUpperCase();
    const rule = cfg.rules.find(
      (r) =>
        r.id === raw ||
        r.identityGuildId === raw ||
        (r.tag && r.tag.toUpperCase() === upper) ||
        `TAG:${upper}` === r.id
    );
    if (!rule) return null;
    rule.enabled = !rule.enabled;
    this.save();
    return rule;
  }

  clearTagDragRules(guildId) {
    const cfg = this.getTagDragConfig(guildId);
    const count = cfg.rules.length;
    cfg.rules = [];
    cfg.pausedUsers = {};
    this.save();
    return count;
  }

  pauseTagDragUser(guildId, userId, stoppedBy = null, reason = 'Manually stopped by Extra Owner') {
    if (!guildId || !userId) return;
    const cfg = this.getTagDragConfig(guildId);
    cfg.pausedUsers[userId] = { stoppedBy, stoppedAt: Date.now(), reason };
    this.save();
  }

  resumeTagDragUser(guildId, userIdOrAll) {
    const cfg = this.getTagDragConfig(guildId);
    if (String(userIdOrAll).toLowerCase() === 'all') {
      const keys = Object.keys(cfg.pausedUsers);
      cfg.pausedUsers = {};
      this.save();
      return keys;
    }
    if (!cfg.pausedUsers[userIdOrAll]) return [];
    delete cfg.pausedUsers[userIdOrAll];
    this.save();
    return [userIdOrAll];
  }

  isTagDragUserPaused(guildId, userId) {
    if (!guildId || !userId) return false;
    return Boolean(this.cache.guilds?.[guildId]?.tagVcDrags?.pausedUsers?.[userId]);
  }

  // --- Counting Engine ---
  getCounting(guildId) {
    if (!this.cache.counting) this.cache.counting = {};
    if (!this.cache.counting[guildId]) {
      this.cache.counting[guildId] = {
        channelId: null,
        currentCount: 0,
        highScore: 0,
        lastUserId: null,
        lastMessageId: null,
        saves: 2,
        maxSaves: 2,
        allowMath: true,
        autoTopic: true,
        users: {}
      };
    }
    return this.cache.counting[guildId];
  }

  updateCounting(guildId, data) {
    const config = this.getCounting(guildId);
    this.cache.counting[guildId] = { ...config, ...data };
    this._touchDomain(`counting:${guildId}`);
    this.saveCritical();
    import('./utils/mongoSync.js').then((m) => m.syncCountingToMongoNow?.(this, guildId)).catch(() => null);
    return this.cache.counting[guildId];
  }

  resetCounting(guildId) {
    const config = this.getCounting(guildId);
    config.currentCount = 0;
    config.lastUserId = null;
    config.lastMessageId = null;
    this._touchDomain(`counting:${guildId}`);
    this.saveCritical();
    import('./utils/mongoSync.js').then((m) => m.syncCountingToMongoNow?.(this, guildId)).catch(() => null);
    return config;
  }

  // ==========================================
  // ECONOMY & SERVER SHOP SYSTEM
  // ==========================================
  getUserEconomy(guildId, userId) {
    if (!this.cache.economy) this.cache.economy = {};
    if (!this.cache.economy[guildId]) this.cache.economy[guildId] = {};
    if (!this.cache.economy[guildId][userId]) {
      this.cache.economy[guildId][userId] = {
        wallet: 250,
        bank: 0,
        lastDaily: 0,
        streak: 0
      };
    }
    return this.cache.economy[guildId][userId];
  }

  updateUserEconomy(guildId, userId, data) {
    const eco = this.getUserEconomy(guildId, userId);
    this.cache.economy[guildId][userId] = { ...eco, ...data };
    this._touchDomain(`economy:${guildId}`);
    this.saveCritical();
    return this.cache.economy[guildId][userId];
  }

  addWallet(guildId, userId, amount) {
    const eco = this.getUserEconomy(guildId, userId);
    eco.wallet = Math.max(0, (eco.wallet || 0) + Number(amount));
    this._touchDomain(`economy:${guildId}`);
    this.saveCritical();
    return eco.wallet;
  }

  removeWallet(guildId, userId, amount) {
    const eco = this.getUserEconomy(guildId, userId);
    if ((eco.wallet || 0) < amount) return false;
    eco.wallet -= Number(amount);
    this._touchDomain(`economy:${guildId}`);
    this.saveCritical();
    return true;
  }

  getShopItems(guildId) {
    if (!this.cache.shopItems) this.cache.shopItems = {};
    if (!this.cache.shopItems[guildId]) this.cache.shopItems[guildId] = [];
    return this.cache.shopItems[guildId];
  }

  addShopItem(guildId, { name, price, roleId, description }) {
    const items = this.getShopItems(guildId);
    const id = 'item_' + Date.now().toString(36) + Math.random().toString(36).substring(2, 5);
    const newItem = { id, name, price: Number(price), roleId, description: description || '' };
    items.push(newItem);
    this.saveCritical();
    return newItem;
  }

  removeShopItem(guildId, itemId) {
    const items = this.getShopItems(guildId);
    const idx = items.findIndex(it => it.id === itemId);
    if (idx === -1) return false;
    items.splice(idx, 1);
    this.saveCritical();
    return true;
  }

  // ==========================================
  // USER INVENTORY & BOOSTERS
  // ==========================================
  getUserInventory(guildId, userId) {
    if (!this.cache.userInventory) this.cache.userInventory = {};
    if (!this.cache.userInventory[guildId]) this.cache.userInventory[guildId] = {};
    if (!this.cache.userInventory[guildId][userId]) {
      this.cache.userInventory[guildId][userId] = {
        items: {},
        activeBoosters: {}
      };
    }
    const inv = this.cache.userInventory[guildId][userId];
    if (!inv.items) inv.items = {};
    if (!inv.activeBoosters) inv.activeBoosters = {};
    return inv;
  }

  addUserItem(guildId, userId, itemId, count = 1) {
    const inv = this.getUserInventory(guildId, userId);
    inv.items[itemId] = (inv.items[itemId] || 0) + Number(count);
    this.saveCritical();
    return inv.items[itemId];
  }

  removeUserItem(guildId, userId, itemId, count = 1) {
    const inv = this.getUserInventory(guildId, userId);
    const current = inv.items[itemId] || 0;
    if (current < count) return false;
    inv.items[itemId] = current - Number(count);
    if (inv.items[itemId] <= 0) delete inv.items[itemId];
    this.saveCritical();
    return true;
  }

  getUserItemCount(guildId, userId, itemId) {
    const inv = this.getUserInventory(guildId, userId);
    return inv.items[itemId] || 0;
  }

  activateUserBooster(guildId, userId, boosterId, durationMs) {
    const inv = this.getUserInventory(guildId, userId);
    const now = Date.now();
    const current = inv.activeBoosters[boosterId] || 0;
    const base = current > now ? current : now;
    inv.activeBoosters[boosterId] = base + durationMs;
    this.saveCritical();
    return inv.activeBoosters[boosterId];
  }

  isUserBoosterActive(guildId, userId, boosterId) {
    const inv = this.getUserInventory(guildId, userId);
    return (inv.activeBoosters[boosterId] || 0) > Date.now();
  }

  getUserActiveBoosters(guildId, userId) {
    const inv = this.getUserInventory(guildId, userId);
    const now = Date.now();
    const active = {};
    for (const [k, v] of Object.entries(inv.activeBoosters || {})) {
      if (v > now) active[k] = v;
    }
    return active;
  }

  // ==========================================
  // RANK THEMES
  // ==========================================
  getUserRankTheme(userId) {
    if (!this.cache.userRankThemes) this.cache.userRankThemes = {};
    return this.cache.userRankThemes[userId] || 'hogwarts';
  }

  setUserRankTheme(userId, theme) {
    if (!this.cache.userRankThemes) this.cache.userRankThemes = {};
    this.cache.userRankThemes[userId] = theme;
    this.save();
    return theme;
  }

  // ==========================================
  // LOCKDOWN SNAPSHOTS
  // ==========================================
  getLockdownSnapshot(guildId) {
    if (!this.cache.lockdownSnapshots) this.cache.lockdownSnapshots = {};
    return this.cache.lockdownSnapshots[guildId] || null;
  }

  saveLockdownSnapshot(guildId, data) {
    if (!this.cache.lockdownSnapshots) this.cache.lockdownSnapshots = {};
    this.cache.lockdownSnapshots[guildId] = { ...data, timestamp: Date.now() };
    this.save();
    return this.cache.lockdownSnapshots[guildId];
  }

  clearLockdownSnapshot(guildId) {
    if (!this.cache.lockdownSnapshots) this.cache.lockdownSnapshots = {};
    const old = this.cache.lockdownSnapshots[guildId];
    delete this.cache.lockdownSnapshots[guildId];
    this.save();
    return old;
  }

  getChannelLockSnapshot(guildId, channelId) {
    if (!this.cache.channelLockSnapshots) this.cache.channelLockSnapshots = {};
    return this.cache.channelLockSnapshots[`${guildId}-${channelId}`] || null;
  }

  saveChannelLockSnapshot(guildId, channelId, data) {
    if (!this.cache.channelLockSnapshots) this.cache.channelLockSnapshots = {};
    this.cache.channelLockSnapshots[`${guildId}-${channelId}`] = { ...data, timestamp: Date.now() };
    this.save();
    return this.cache.channelLockSnapshots[`${guildId}-${channelId}`];
  }

  clearChannelLockSnapshot(guildId, channelId) {
    if (!this.cache.channelLockSnapshots) this.cache.channelLockSnapshots = {};
    const old = this.cache.channelLockSnapshots[`${guildId}-${channelId}`];
    delete this.cache.channelLockSnapshots[`${guildId}-${channelId}`];
    this.save();
    return old;
  }

  // ==========================================
  // PANIC & DEFCON TELEMETRY HISTORY
  // ==========================================
  recordPanicEvent(guildId, data) {
    if (!this.cache.panicHistory) this.cache.panicHistory = {};
    if (!this.cache.panicHistory[guildId]) this.cache.panicHistory[guildId] = [];
    const event = {
      id: 'defcon_' + Date.now().toString(36),
      timestamp: Date.now(),
      ...data
    };
    this.cache.panicHistory[guildId].unshift(event);
    if (this.cache.panicHistory[guildId].length > 30) {
      this.cache.panicHistory[guildId] = this.cache.panicHistory[guildId].slice(0, 30);
    }
    this.save();
    return event;
  }

  getPanicHistory(guildId) {
    if (!this.cache.panicHistory) this.cache.panicHistory = {};
    return this.cache.panicHistory[guildId] || [];
  }

  clearPanicHistory(guildId) {
    if (!this.cache.panicHistory) this.cache.panicHistory = {};
    this.cache.panicHistory[guildId] = [];
    this.save();
    return true;
  }

  // ==========================================
  // EMBED & CONTAINER STUDIO
  // ==========================================
  getStudioTemplates(guildId) {
    if (!this.cache.studioTemplates) this.cache.studioTemplates = {};
    if (!this.cache.studioTemplates[guildId]) this.cache.studioTemplates[guildId] = {};
    return this.cache.studioTemplates[guildId];
  }

  saveStudioTemplate(guildId, templateId, template) {
    if (!this.cache.studioTemplates) this.cache.studioTemplates = {};
    if (!this.cache.studioTemplates[guildId]) this.cache.studioTemplates[guildId] = {};
    this.cache.studioTemplates[guildId][templateId] = {
      ...template,
      id: templateId,
      updatedAt: Date.now()
    };
    this.save();
    return this.cache.studioTemplates[guildId][templateId];
  }

  deleteStudioTemplate(guildId, templateId) {
    if (!this.cache.studioTemplates?.[guildId]) return false;
    delete this.cache.studioTemplates[guildId][templateId];
    this.save();
    return true;
  }

  // ==========================================
  // MINIGAMES STATS
  // ==========================================
  getMinigameStats(guildId, userId) {
    if (!this.cache.minigamesStats) this.cache.minigamesStats = {};
    if (!this.cache.minigamesStats[guildId]) this.cache.minigamesStats[guildId] = {};
    if (!this.cache.minigamesStats[guildId][userId]) {
      this.cache.minigamesStats[guildId][userId] = {
        blackjackWins: 0,
        rouletteWins: 0,
        triviaWins: 0,
        totalWagered: 0,
        totalWon: 0
      };
    }
    return this.cache.minigamesStats[guildId][userId];
  }

  recordMinigameResult(guildId, userId, game, won, amount, payout = null) {
    const stats = this.getMinigameStats(guildId, userId);
    const wagered = Number(amount) || 0;
    stats.totalWagered += wagered;
    if (won) {
      const wonAmt = payout !== null ? (Number(payout) || 0) : wagered;
      stats.totalWon += wonAmt;
      if (game === 'blackjack') stats.blackjackWins = (stats.blackjackWins || 0) + 1;
      else if (game === 'roulette') stats.rouletteWins = (stats.rouletteWins || 0) + 1;
      else if (game === 'trivia') stats.triviaWins = (stats.triviaWins || 0) + 1;
      else {
        if (!stats.winsByGame || typeof stats.winsByGame !== 'object') stats.winsByGame = {};
        stats.winsByGame[game] = (stats.winsByGame[game] || 0) + 1;
      }
    }
    this.save();
    return stats;
  }

  // ==========================================
  // VOICE ANALYTICS
  // ==========================================
  recordVoiceActivity(guildId, channelId, userId, durationMinutes) {
    if (!this.cache.voiceAnalytics) this.cache.voiceAnalytics = {};
    if (!this.cache.voiceAnalytics[guildId]) {
      this.cache.voiceAnalytics[guildId] = { hourly: {}, channels: {}, users: {} };
    }
    const va = this.cache.voiceAnalytics[guildId];
    const hour = new Date().getHours();
    va.hourly[hour] = (va.hourly[hour] || 0) + durationMinutes;
    va.channels[channelId] = (va.channels[channelId] || 0) + durationMinutes;
    va.users[userId] = (va.users[userId] || 0) + durationMinutes;
    this.save();
  }

  getVoiceAnalytics(guildId) {
    if (!this.cache.voiceAnalytics) this.cache.voiceAnalytics = {};
    return this.cache.voiceAnalytics[guildId] || { hourly: {}, channels: {}, users: {} };
  }

  // ==========================================
  // TEXT CHAT ACTIVITY & MORNING BROADCASTER
  // ==========================================
  recordChannelActivity(guildId, channelId) {
    if (!guildId || !channelId) return;
    if (!this.cache.channelActivity) this.cache.channelActivity = {};
    if (!this.cache.channelActivity[guildId]) this.cache.channelActivity[guildId] = {};
    const guildStats = this.cache.channelActivity[guildId];
    guildStats[channelId] = (guildStats[channelId] || 0) + 1;
  }

  getMostActiveChannelId(guildId) {
    if (!this.cache.channelActivity || !this.cache.channelActivity[guildId]) return null;
    const stats = this.cache.channelActivity[guildId];
    let topId = null;
    let maxCount = 0;
    for (const [id, count] of Object.entries(stats)) {
      if (count > maxCount) {
        maxCount = count;
        topId = id;
      }
    }
    return topId;
  }

  getMorningConfig(guildId) {
    const config = this.getGuildConfig(guildId);
    if (!config.morningConfig) {
      config.morningConfig = {
        enabled: false,
        channelId: null,
        ping: 'here',
        timezone: 'Asia/Kolkata',
        lastSentDate: null,
        scheduledTimeToday: null,
        customQuotes: []
      };
      this.save();
    }
    return config.morningConfig;
  }

  updateMorningConfig(guildId, updates) {
    const morning = this.getMorningConfig(guildId);
    Object.assign(morning, updates);
    this.save();
    return morning;
  }

  getAllMorningConfigs() {
    const list = [];
    for (const [guildId, cfg] of Object.entries(this.cache.guilds || {})) {
      if (cfg?.morningConfig?.enabled) {
        list.push({ guildId, ...cfg.morningConfig });
      }
    }
    return list;
  }

  // ==========================================
  // ATHENA PRIME SECURITY SUITE EXPANSION
  // ==========================================

  // --- 1. INCIDENT REPORTS ---
  recordIncident(guildId, incident) {
    if (!guildId) return;
    if (!this.cache.incidentReports) this.cache.incidentReports = {};
    if (!Array.isArray(this.cache.incidentReports[guildId])) {
      this.cache.incidentReports[guildId] = [];
    }
    const report = {
      id: incident.id || `INC-${Date.now().toString(36).toUpperCase()}`,
      timestamp: incident.timestamp || Date.now(),
      type: incident.type || 'UNKNOWN_SECURITY_EVENT',
      attackerId: incident.attackerId || 'N/A',
      attackerTag: incident.attackerTag || 'Unknown Threat',
      actionsAttempted: incident.actionsAttempted || 1,
      actionsBlocked: incident.actionsBlocked || 1,
      latencyMs: incident.latencyMs || Math.floor(Math.random() * 8 + 4),
      status: incident.status || 'NEUTRALIZED',
      details: incident.details || ''
    };
    this.cache.incidentReports[guildId].unshift(report);
    if (this.cache.incidentReports[guildId].length > 50) {
      this.cache.incidentReports[guildId] = this.cache.incidentReports[guildId].slice(0, 50);
    }
    this.save();
    return report;
  }

  getIncidents(guildId, limit = 10) {
    if (!guildId || !this.cache.incidentReports) return [];
    const list = this.cache.incidentReports[guildId] || [];
    return list.slice(0, limit);
  }

  getIncidentById(guildId, incidentId) {
    if (!guildId || !this.cache.incidentReports) return null;
    const list = this.cache.incidentReports[guildId] || [];
    return list.find(inc => inc.id === incidentId) || null;
  }

  clearIncidents(guildId) {
    if (!guildId || !this.cache.incidentReports) return;
    this.cache.incidentReports[guildId] = [];
    this.save();
  }

  // --- 2. TIME-MACHINE & 100-ROLLING SERVER SNAPSHOTS ---
  saveTimeMachineSnapshot(guildId, snapshot) {
    if (!guildId) return;
    if (!this.cache.timeMachineSnapshots) this.cache.timeMachineSnapshots = {};
    if (!Array.isArray(this.cache.timeMachineSnapshots[guildId])) {
      this.cache.timeMachineSnapshots[guildId] = [];
    }
    const record = {
      id: snapshot.id || `tm_${Date.now()}`,
      timestamp: snapshot.timestamp || Date.now(),
      label: snapshot.label || 'Manual Snapshot',
      creatorId: snapshot.creatorId || 'System',
      channelsCount: snapshot.channelsCount || 0,
      rolesCount: snapshot.rolesCount || 0,
      data: snapshot.data || {}
    };
    this.cache.timeMachineSnapshots[guildId].unshift(record);
    if (this.cache.timeMachineSnapshots[guildId].length > 100) {
      this.cache.timeMachineSnapshots[guildId] = this.cache.timeMachineSnapshots[guildId].slice(0, 100);
    }
    this.saveSnapshots();
    return record;
  }

  getTimeMachineSnapshots(guildId) {
    if (!guildId || !this.cache.timeMachineSnapshots) return [];
    return this.cache.timeMachineSnapshots[guildId] || [];
  }

  getTimeMachineSnapshot(guildId, snapshotId) {
    if (!guildId || !this.cache.timeMachineSnapshots) return null;
    const list = this.cache.timeMachineSnapshots[guildId] || [];
    return list.find(s => s.id === snapshotId) || null;
  }

  deleteTimeMachineSnapshot(guildId, snapshotId) {
    if (!guildId || !this.cache.timeMachineSnapshots) return false;
    const initial = this.cache.timeMachineSnapshots[guildId] || [];
    this.cache.timeMachineSnapshots[guildId] = initial.filter(s => s.id !== snapshotId);
    this.saveSnapshots();
    return true;
  }

  // ==========================================
  // 🕒 ROLLING SERVER SNAPSHOT MATRIX (100 SNAPSHOTS BUFFER)
  // Preserves past 100 snapshots per guild at 20-minute periodic intervals.
  // NEVER cleared on guild removal. Fully serializes channels, roles, categories,
  // permissions, AND complete bot configurations (Welcome, Leave, Automod, Logs, etc.)
  // ==========================================
  saveServerSnapshot(guildId, snapshotData, maxLimit = 10) {
    if (!guildId) return null;
    if (!this.cache.serverSnapshots) this.cache.serverSnapshots = {};
    if (!Array.isArray(this.cache.serverSnapshots[guildId])) {
      this.cache.serverSnapshots[guildId] = [];
    }

    const timestamp = snapshotData.timestamp || Date.now();
    const tsSec = Math.floor(timestamp / 1000);

    const record = {
      id: snapshotData.id || `snap_${guildId}_${timestamp}`,
      guildId,
      guildName: snapshotData.guildName || 'Unknown Server',
      timestamp,
      formattedDate: `<t:${tsSec}:F>`,
      relativeDate: `<t:${tsSec}:R>`,
      reason: snapshotData.reason || 'Periodic (20m)',
      channelsCount: snapshotData.channelsCount ?? (snapshotData.data?.channels?.length || 0),
      rolesCount: snapshotData.rolesCount ?? (snapshotData.data?.roles?.length || 0),
      hasWelcomeConfig: Boolean(
        snapshotData.data?.welcome && (
          snapshotData.data.welcome.channelId ||
          snapshotData.data.welcome.message ||
          snapshotData.data.welcome.title ||
          snapshotData.data.welcome.enabled
        )
      ),
      hasLeaveConfig: Boolean(
        snapshotData.data?.leave && (
          snapshotData.data.leave.channelId ||
          snapshotData.data.leave.message ||
          snapshotData.data.leave.enabled
        )
      ),
      data: {
        channels: snapshotData.data?.channels || [],
        categories: snapshotData.data?.categories || [],
        roles: snapshotData.data?.roles || [],
        guildConfig: snapshotData.data?.guildConfig ? JSON.parse(JSON.stringify(snapshotData.data.guildConfig)) : null,
        welcome: snapshotData.data?.welcome ? JSON.parse(JSON.stringify(snapshotData.data.welcome)) : null,
        leave: snapshotData.data?.leave ? JSON.parse(JSON.stringify(snapshotData.data.leave)) : null,
        autoroles: snapshotData.data?.autoroles ? JSON.parse(JSON.stringify(snapshotData.data.autoroles)) : null,
        customCommands: snapshotData.data?.customCommands ? JSON.parse(JSON.stringify(snapshotData.data.customCommands)) : null,
        ticketPanels: snapshotData.data?.ticketPanels ? JSON.parse(JSON.stringify(snapshotData.data.ticketPanels)) : null,
        counting: snapshotData.data?.counting ? JSON.parse(JSON.stringify(snapshotData.data.counting)) : null
      }
    };

    // Prepend (newest first)
    this.cache.serverSnapshots[guildId].unshift(record);

    // Keep past rolling snapshots (default 10)
    if (this.cache.serverSnapshots[guildId].length > maxLimit) {
      this.cache.serverSnapshots[guildId] = this.cache.serverSnapshots[guildId].slice(0, maxLimit);
    }

    this.saveSnapshots();
    return record;
  }

  pruneSnapshots(maxLimit = 10) {
    if (!this.cache.serverSnapshots) return 0;
    let pruned = 0;
    for (const guildId of Object.keys(this.cache.serverSnapshots)) {
      if (Array.isArray(this.cache.serverSnapshots[guildId]) && this.cache.serverSnapshots[guildId].length > maxLimit) {
        pruned += this.cache.serverSnapshots[guildId].length - maxLimit;
        this.cache.serverSnapshots[guildId] = this.cache.serverSnapshots[guildId].slice(0, maxLimit);
      }
    }
    if (pruned > 0) {
      this.saveSnapshots();
    }
    return pruned;
  }

  getServerSnapshots(guildId) {
    if (!guildId || !this.cache.serverSnapshots) return [];
    return this.cache.serverSnapshots[guildId] || [];
  }

  getServerSnapshot(guildId, identifier) {
    if (!guildId || !this.cache.serverSnapshots) return null;
    const list = this.cache.serverSnapshots[guildId] || [];
    if (!list.length) return null;

    // Check if identifier is an 1-based index (1 = latest snapshot)
    const num = Number(identifier);
    if (!isNaN(num) && num >= 1 && num <= list.length) {
      return list[num - 1];
    }

    // Exact ID match
    const byId = list.find(s => s.id === identifier);
    if (byId) return byId;

    // Prefix search
    const byPrefix = list.find(s => s.id.startsWith(identifier));
    if (byPrefix) return byPrefix;

    // Fallback: check timeMachineSnapshots
    const tmList = this.cache.timeMachineSnapshots?.[guildId] || [];
    if (!isNaN(num) && num >= 1 && num <= tmList.length) {
      return tmList[num - 1];
    }
    return tmList.find(s => s.id === identifier) || null;
  }

  deleteServerSnapshot(guildId, snapshotId) {
    if (!guildId || !this.cache.serverSnapshots) return false;
    const initial = this.cache.serverSnapshots[guildId] || [];
    this.cache.serverSnapshots[guildId] = initial.filter(s => s.id !== snapshotId);
    this.saveSnapshots();
    return true;
  }

  restoreServerConfig(guildId, snapshotRecord) {
    if (!guildId || !snapshotRecord || !snapshotRecord.data) return false;
    const data = snapshotRecord.data;

    if (data.guildConfig) {
      if (!this.cache.guilds) this.cache.guilds = {};
      this.cache.guilds[guildId] = {
        ...(this.cache.guilds[guildId] || {}),
        ...JSON.parse(JSON.stringify(data.guildConfig))
      };
    }

    if (data.welcome) {
      if (!this.cache.welcome) this.cache.welcome = {};
      this.cache.welcome[guildId] = JSON.parse(JSON.stringify(data.welcome));
    }

    if (data.leave) {
      if (!this.cache.leave) this.cache.leave = {};
      this.cache.leave[guildId] = JSON.parse(JSON.stringify(data.leave));
    }

    if (data.autoroles) {
      if (!this.cache.autoroles) this.cache.autoroles = {};
      this.cache.autoroles[guildId] = JSON.parse(JSON.stringify(data.autoroles));
    }

    if (data.customCommands) {
      if (!this.cache.customCommands) this.cache.customCommands = {};
      this.cache.customCommands[guildId] = JSON.parse(JSON.stringify(data.customCommands));
    }

    if (data.ticketPanels) {
      if (!this.cache.ticketPanels) this.cache.ticketPanels = {};
      this.cache.ticketPanels[guildId] = JSON.parse(JSON.stringify(data.ticketPanels));
    }

    if (data.counting) {
      if (!this.cache.counting) this.cache.counting = {};
      this.cache.counting[guildId] = JSON.parse(JSON.stringify(data.counting));
    }

    this.save();
    return true;
  }

  // --- 3. STAFF PULSE & MODERATION QUOTA METRICS ---
  recordStaffAction(guildId, staffId, actionType) {
    if (!guildId || !staffId) return;
    if (!this.cache.staffMetrics) this.cache.staffMetrics = {};
    if (!this.cache.staffMetrics[guildId]) this.cache.staffMetrics[guildId] = {};
    if (!this.cache.staffMetrics[guildId][staffId]) {
      this.cache.staffMetrics[guildId][staffId] = {
        bans: 0,
        kicks: 0,
        warns: 0,
        timeouts: 0,
        purges: 0,
        tickets: 0,
        lastActionAt: Date.now()
      };
    }
    const m = this.cache.staffMetrics[guildId][staffId];
    if (actionType && m[actionType] !== undefined) {
      m[actionType]++;
    }
    m.lastActionAt = Date.now();
    this.save();
    return m;
  }

  getStaffMetrics(guildId, userId = null) {
    if (!guildId || !this.cache.staffMetrics) return userId ? null : {};
    const guildStaff = this.cache.staffMetrics[guildId] || {};
    if (userId) {
      return guildStaff[userId] || null;
    }
    return guildStaff;
  }

  resetStaffMetrics(guildId) {
    if (!guildId || !this.cache.staffMetrics) return;
    this.cache.staffMetrics[guildId] = {};
    this.save();
  }

  // --- 4. DUAL-KEY NUCLEAR AUTHORIZATIONS ---
  createPendingDualKey(data) {
    if (!this.cache.pendingDualKey) this.cache.pendingDualKey = {};
    const id = data.id || `dk_${Date.now().toString(36)}`;
    const record = {
      id,
      guildId: data.guildId,
      initiatorId: data.initiatorId,
      initiatorTag: data.initiatorTag,
      commandName: data.commandName,
      rawArgs: data.rawArgs || [],
      summary: data.summary || `Nuclear Command: ${data.commandName}`,
      createdAt: Date.now(),
      expiresAt: Date.now() + 5 * 60 * 1000 // 5 minutes window
    };
    this.cache.pendingDualKey[id] = record;
    this.save();
    return record;
  }

  getPendingDualKey(actionId) {
    if (!this.cache.pendingDualKey) return null;
    const action = this.cache.pendingDualKey[actionId];
    if (!action) return null;
    if (Date.now() > action.expiresAt) {
      delete this.cache.pendingDualKey[actionId];
      this.save();
      return null;
    }
    return action;
  }

  removePendingDualKey(actionId) {
    if (!this.cache.pendingDualKey) return;
    delete this.cache.pendingDualKey[actionId];
    this.saveCritical();
  }

  approvePendingDualKey(actionId, approverId) {
    const action = this.getPendingDualKey(actionId);
    if (!action) return null;
    delete this.cache.pendingDualKey[actionId];
    if (!this.cache.approvedDualKeys) this.cache.approvedDualKeys = {};
    const grantKey = `${action.guildId}:${action.initiatorId}:${String(action.commandName || '').toLowerCase()}`;
    this.cache.approvedDualKeys[grantKey] = {
      actionId,
      approvedBy: approverId,
      expiresAt: Date.now() + 5 * 60 * 1000
    };
    this.saveCritical();
    return action;
  }

  consumeApprovedDualKey(guildId, initiatorId, commandName) {
    if (!this.cache.approvedDualKeys || !guildId || !initiatorId || !commandName) return false;
    const grantKey = `${guildId}:${initiatorId}:${String(commandName).toLowerCase()}`;
    const grant = this.cache.approvedDualKeys[grantKey];
    if (!grant) return false;
    delete this.cache.approvedDualKeys[grantKey];
    if (Date.now() > grant.expiresAt) {
      this.save();
      return false;
    }
    this.saveCritical();
    return true;
  }

  setInfraSnapshot(guildId, snapshotObj) {
    if (!guildId || !snapshotObj) return;
    if (!this.cache.infraSnapshots) this.cache.infraSnapshots = {};
    this.cache.infraSnapshots[guildId] = snapshotObj;
    this.saveSnapshots();
  }

  getInfraSnapshot(guildId) {
    if (!guildId || !this.cache.infraSnapshots) return null;
    return this.cache.infraSnapshots[guildId] || null;
  }

  // --- 5. BURN ROOMS ---
  addBurnRoom(channelId, roomData) {
    if (!channelId) return;
    if (!this.cache.burnRooms) this.cache.burnRooms = {};
    this.cache.burnRooms[channelId] = {
      channelId,
      guildId: roomData.guildId,
      creatorId: roomData.creatorId,
      durationMinutes: roomData.durationMinutes || 10,
      createdAt: Date.now(),
      expiresAt: Date.now() + (roomData.durationMinutes || 10) * 60 * 1000
    };
    this.save();
    return this.cache.burnRooms[channelId];
  }

  getBurnRooms(guildId = null) {
    if (!this.cache.burnRooms) return [];
    const rooms = Object.values(this.cache.burnRooms);
    if (!guildId) return rooms;
    return rooms.filter(r => r.guildId === guildId);
  }

  removeBurnRoom(channelId) {
    if (!this.cache.burnRooms) return;
    delete this.cache.burnRooms[channelId];
    this.save();
    import('./utils/mongoSync.js').then(m => {
      if (m.deleteBurnRoomFromMongo) {
        m.deleteBurnRoomFromMongo(channelId).catch(() => null);
      }
    }).catch(() => null);
  }

  // --- 6. GATEKEEPER & ANOMALY & DUALKEY CONFIG HELPERS ---
  updateGatekeeperConfig(guildId, updates) {
    const cfg = this.getGuildConfig(guildId);
    if (!cfg.gatekeeper) {
      cfg.gatekeeper = { enabled: false, minAgeHours: 24, requireAvatar: false, action: 'quarantine' };
    }
    Object.assign(cfg.gatekeeper, updates);
    this.save();
    return cfg.gatekeeper;
  }

  updateAnomalyConfig(guildId, updates) {
    const cfg = this.getGuildConfig(guildId);
    if (!cfg.anomalyDetection) {
      cfg.anomalyDetection = { enabled: true, threshold: 4, windowSeconds: 15, action: 'softlock' };
    }
    Object.assign(cfg.anomalyDetection, updates);
    this.save();
    return cfg.anomalyDetection;
  }

  updateDualKeyConfig(guildId, updates) {
    const cfg = this.getGuildConfig(guildId);
    if (!cfg.dualKey) {
      cfg.dualKey = { enabled: false, protectedCommands: ['unbanall', 'emergency', 'wipeemojis', 'lockdown', 'nuke'] };
    }
    Object.assign(cfg.dualKey, updates);
    this.saveCritical();
    return cfg.dualKey;
  }

  // ==========================================
  // --- 7. ATHENA ROLEPLAY & AFFINITY ENGINE ---
  // ==========================================

  getRoleplayDuoKey(user1Id, user2Id) {
    if (!user1Id || !user2Id) return null;
    return [String(user1Id), String(user2Id)].sort().join('_');
  }

  recordRoleplayAction(guildId, authorId, targetId, actionName) {
    if (!guildId || !authorId || !targetId || !actionName) return null;
    guildId = String(guildId);
    authorId = String(authorId);
    targetId = String(targetId);
    actionName = String(actionName).toLowerCase();

    if (!this.cache.roleplay) this.cache.roleplay = {};
    if (!this.cache.roleplay[guildId]) this.cache.roleplay[guildId] = {};

    if (!this.cache.roleplayUsers) this.cache.roleplayUsers = {};
    if (!this.cache.roleplayUsers[guildId]) this.cache.roleplayUsers[guildId] = {};

    const duoKey = this.getRoleplayDuoKey(authorId, targetId);
    const now = Date.now();

    // 1. Update Duo Record (Mutual Matrix)
    if (!this.cache.roleplay[guildId][duoKey]) {
      this.cache.roleplay[guildId][duoKey] = {
        users: [authorId, targetId].sort(),
        totalInteractions: 0,
        actions: {},
        firstInteractionAt: now,
        lastInteractionAt: now,
        lastAction: actionName
      };
    }

    const duo = this.cache.roleplay[guildId][duoKey];
    duo.totalInteractions = (duo.totalInteractions || 0) + 1;
    if (!duo.actions) duo.actions = {};
    duo.actions[actionName] = (duo.actions[actionName] || 0) + 1;
    duo.lastInteractionAt = now;
    duo.lastAction = actionName;

    // 2. Update Author Stats (Sender)
    if (!this.cache.roleplayUsers[guildId][authorId]) {
      this.cache.roleplayUsers[guildId][authorId] = {
        userId: authorId,
        sentCount: 0,
        receivedCount: 0,
        actionsSent: {},
        actionsReceived: {},
        partners: {},
        favoriteAction: actionName,
        customBio: '',
        lastActive: now
      };
    }
    const aStats = this.cache.roleplayUsers[guildId][authorId];
    aStats.sentCount = (aStats.sentCount || 0) + 1;
    if (!aStats.actionsSent) aStats.actionsSent = {};
    aStats.actionsSent[actionName] = (aStats.actionsSent[actionName] || 0) + 1;
    if (!aStats.partners) aStats.partners = {};
    aStats.partners[targetId] = (aStats.partners[targetId] || 0) + 1;
    aStats.lastActive = now;

    // Determine author's favorite action
    let favAction = actionName;
    let maxCount = 0;
    for (const [act, cnt] of Object.entries(aStats.actionsSent)) {
      if (cnt > maxCount) {
        maxCount = cnt;
        favAction = act;
      }
    }
    aStats.favoriteAction = favAction;

    // 3. Update Target Stats (Receiver)
    if (!this.cache.roleplayUsers[guildId][targetId]) {
      this.cache.roleplayUsers[guildId][targetId] = {
        userId: targetId,
        sentCount: 0,
        receivedCount: 0,
        actionsSent: {},
        actionsReceived: {},
        partners: {},
        favoriteAction: 'none',
        customBio: '',
        lastActive: now
      };
    }
    const tStats = this.cache.roleplayUsers[guildId][targetId];
    tStats.receivedCount = (tStats.receivedCount || 0) + 1;
    if (!tStats.actionsReceived) tStats.actionsReceived = {};
    tStats.actionsReceived[actionName] = (tStats.actionsReceived[actionName] || 0) + 1;
    if (!tStats.partners) tStats.partners = {};
    tStats.partners[authorId] = (tStats.partners[authorId] || 0) + 1;
    tStats.lastActive = now;

    this.save();
    return { duo, authorStats: aStats, targetStats: tStats };
  }

  getRoleplayDuo(guildId, user1Id, user2Id) {
    if (!guildId || !user1Id || !user2Id) return null;
    const duoKey = this.getRoleplayDuoKey(user1Id, user2Id);
    return this.cache.roleplay?.[String(guildId)]?.[duoKey] || null;
  }

  getRoleplayUser(guildId, userId) {
    if (!guildId || !userId) return null;
    return this.cache.roleplayUsers?.[String(guildId)]?.[String(userId)] || {
      userId: String(userId),
      sentCount: 0,
      receivedCount: 0,
      actionsSent: {},
      actionsReceived: {},
      partners: {},
      favoriteAction: 'none',
      customBio: '',
      lastActive: 0
    };
  }

  setRoleplayBio(guildId, userId, bioText) {
    if (!guildId || !userId) return;
    guildId = String(guildId);
    userId = String(userId);
    if (!this.cache.roleplayUsers) this.cache.roleplayUsers = {};
    if (!this.cache.roleplayUsers[guildId]) this.cache.roleplayUsers[guildId] = {};
    if (!this.cache.roleplayUsers[guildId][userId]) {
      this.cache.roleplayUsers[guildId][userId] = {
        userId,
        sentCount: 0,
        receivedCount: 0,
        actionsSent: {},
        actionsReceived: {},
        partners: {},
        favoriteAction: 'none',
        customBio: '',
        lastActive: Date.now()
      };
    }
    this.cache.roleplayUsers[guildId][userId].customBio = String(bioText).slice(0, 150);
    this.save();
    return this.cache.roleplayUsers[guildId][userId];
  }

  getRoleplayLeaderboard(guildId, category = 'overall', limit = 10) {
    if (!guildId) return [];
    guildId = String(guildId);
    const usersMap = this.cache.roleplayUsers?.[guildId] || {};
    const entries = Object.values(usersMap);

    if (category === 'overall') {
      return entries
        .map(u => ({ userId: u.userId, score: (u.sentCount || 0) + (u.receivedCount || 0), sent: u.sentCount || 0, received: u.receivedCount || 0 }))
        .sort((a, b) => b.score - a.score)
        .slice(0, limit);
    } else if (category === 'givers' || category === 'sent') {
      return entries
        .map(u => ({ userId: u.userId, score: u.sentCount || 0, sent: u.sentCount || 0, received: u.receivedCount || 0 }))
        .sort((a, b) => b.score - a.score)
        .slice(0, limit);
    } else if (category === 'receivers' || category === 'received') {
      return entries
        .map(u => ({ userId: u.userId, score: u.receivedCount || 0, sent: u.sentCount || 0, received: u.receivedCount || 0 }))
        .sort((a, b) => b.score - a.score)
        .slice(0, limit);
    } else {
      // Specific action, e.g. 'hug', 'slap', 'kiss'
      const act = category.toLowerCase();
      return entries
        .map(u => ({
          userId: u.userId,
          score: (u.actionsSent?.[act] || 0) + (u.actionsReceived?.[act] || 0),
          sent: u.actionsSent?.[act] || 0,
          received: u.actionsReceived?.[act] || 0
        }))
        .filter(item => item.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, limit);
    }
  }

  getRoleplayTopDuos(guildId, limit = 10) {
    if (!guildId) return [];
    guildId = String(guildId);
    const duosMap = this.cache.roleplay?.[guildId] || {};
    return Object.values(duosMap)
      .sort((a, b) => (b.totalInteractions || 0) - (a.totalInteractions || 0))
      .slice(0, limit);
  }

  // --- Roleplay Marriage Registry ---
  getMarriage(guildId, userId) {
    if (!guildId || !userId) return null;
    guildId = String(guildId);
    userId = String(userId);
    const marriages = this.cache.roleplayMarriages?.[guildId] || {};
    for (const [key, m] of Object.entries(marriages)) {
      if (m.users && m.users.includes(userId)) {
        const partnerId = m.users.find(id => id !== userId);
        return { ...m, key, partnerId };
      }
    }
    return null;
  }

  setMarriage(guildId, user1Id, user2Id, ringType = 'Diamond Band') {
    if (!guildId || !user1Id || !user2Id) return null;
    guildId = String(guildId);
    user1Id = String(user1Id);
    user2Id = String(user2Id);
    const duoKey = this.getRoleplayDuoKey(user1Id, user2Id);

    if (!this.cache.roleplayMarriages) this.cache.roleplayMarriages = {};
    if (!this.cache.roleplayMarriages[guildId]) this.cache.roleplayMarriages[guildId] = {};

    const record = {
      duoKey,
      users: [user1Id, user2Id].sort(),
      marriedAt: Date.now(),
      ringType: ringType || 'Diamond Band',
      vows: 'United in eternal roleplay harmony.'
    };
    this.cache.roleplayMarriages[guildId][duoKey] = record;
    this.save();
    return record;
  }

  divorceMarriage(guildId, userId) {
    if (!guildId || !userId) return null;
    guildId = String(guildId);
    userId = String(userId);
    const marriage = this.getMarriage(guildId, userId);
    if (!marriage) return null;

    delete this.cache.roleplayMarriages[guildId][marriage.key];
    this.save();
    return marriage;
  }

  // --- Public Prefix-Less Roleplay Access Grants (Primary Bot Owner) ---
  getRoleplayAccess() {
    if (!this.cache.roleplayAccess || typeof this.cache.roleplayAccess !== 'object') {
      this.cache.roleplayAccess = {
        globalNoPrefix: false,
        users: {},
        servers: {},
        blockedUsers: [],
        updatedBy: null,
        updatedAt: null
      };
    }
    const access = this.cache.roleplayAccess;
    access.globalNoPrefix = Boolean(access.globalNoPrefix);
    if (!access.users || typeof access.users !== 'object' || Array.isArray(access.users)) access.users = {};
    if (!access.servers || typeof access.servers !== 'object' || Array.isArray(access.servers)) access.servers = {};
    if (!Array.isArray(access.blockedUsers)) access.blockedUsers = [];

    const now = Date.now();
    let pruned = false;
    for (const [uid, entry] of Object.entries(access.users)) {
      if (entry?.expiresAt && now > entry.expiresAt) {
        delete access.users[uid];
        pruned = true;
      }
    }
    for (const [gid, entry] of Object.entries(access.servers)) {
      if (entry?.expiresAt && now > entry.expiresAt) {
        delete access.servers[gid];
        pruned = true;
      }
    }
    if (pruned) {
      this._touchDomain('roleplay');
      this.flushSync();
    }
    return access;
  }

  isRoleplayNoPrefixAllowed(userId, guildId = null) {
    const uid = String(userId || '').replace(/[<@!>]/g, '').trim();
    if (!/^\d{17,20}$/.test(uid)) return false;
    if (this.isUserBotBlacklisted?.(uid)) return false;

    const access = this.getRoleplayAccess();
    if (access.blockedUsers.includes(uid)) return false;
    if (access.globalNoPrefix) return true;
    const gid = guildId ? String(guildId).trim() : null;
    if (gid && access.servers[gid]) return true;
    if (access.users[uid]) return true;
    return false;
  }

  grantRoleplayNoPrefixUser(userId, actorId = null, expiresAt = null) {
    const uid = String(userId || '').replace(/[<@!>]/g, '').trim();
    if (!/^\d{17,20}$/.test(uid)) return { ok: false, reason: 'invalid_id' };
    const access = this.getRoleplayAccess();
    const alreadyGranted = Boolean(access.users[uid]);
    access.blockedUsers = access.blockedUsers.filter((id) => id !== uid);
    access.users[uid] = {
      expiresAt: expiresAt ?? null,
      grantedBy: String(actorId || getPrimaryBotOwnerId()),
      grantedAt: Date.now()
    };
    access.updatedBy = String(actorId || getPrimaryBotOwnerId());
    access.updatedAt = Date.now();
    this._touchDomain('roleplay');
    this.flushSync();
    return { ok: true, alreadyGranted, uid };
  }

  revokeRoleplayNoPrefixUser(userId, actorId = null) {
    const uid = String(userId || '').replace(/[<@!>]/g, '').trim();
    if (!/^\d{17,20}$/.test(uid)) return { ok: false, reason: 'invalid_id' };
    const access = this.getRoleplayAccess();
    const hadExplicitGrant = Boolean(access.users[uid]);
    delete access.users[uid];
    const shouldBlock = access.globalNoPrefix || Object.keys(access.servers).length > 0;
    const wasBlocked = access.blockedUsers.includes(uid);
    if (shouldBlock && !wasBlocked) {
      access.blockedUsers.push(uid);
    }
    if (hadExplicitGrant || (shouldBlock && !wasBlocked)) {
      access.updatedBy = String(actorId || getPrimaryBotOwnerId());
      access.updatedAt = Date.now();
      this._touchDomain('roleplay');
      this.flushSync();
    }
    return { ok: true, removed: hadExplicitGrant, blocked: shouldBlock, uid };
  }

  grantRoleplayNoPrefixServer(guildId, actorId = null, expiresAt = null) {
    const gid = String(guildId || '').replace(/[<@#>]/g, '').trim();
    if (!/^\d{17,20}$/.test(gid)) return { ok: false, reason: 'invalid_id' };
    const access = this.getRoleplayAccess();
    const alreadyGranted = Boolean(access.servers[gid]);
    access.servers[gid] = {
      expiresAt: expiresAt ?? null,
      grantedBy: String(actorId || getPrimaryBotOwnerId()),
      grantedAt: Date.now()
    };
    access.updatedBy = String(actorId || getPrimaryBotOwnerId());
    access.updatedAt = Date.now();
    this._touchDomain('roleplay');
    this.flushSync();
    return { ok: true, alreadyGranted, gid };
  }

  revokeRoleplayNoPrefixServer(guildId, actorId = null) {
    const gid = String(guildId || '').replace(/[<@#>]/g, '').trim();
    if (!/^\d{17,20}$/.test(gid)) return { ok: false, reason: 'invalid_id' };
    const access = this.getRoleplayAccess();
    const removed = Boolean(access.servers[gid]);
    if (removed) {
      delete access.servers[gid];
      access.updatedBy = String(actorId || getPrimaryBotOwnerId());
      access.updatedAt = Date.now();
      this._touchDomain('roleplay');
      this.flushSync();
    }
    return { ok: true, removed, gid };
  }

  setRoleplayGlobalNoPrefix(enabled, actorId = null) {
    const access = this.getRoleplayAccess();
    access.globalNoPrefix = Boolean(enabled);
    if (!access.globalNoPrefix && Object.keys(access.servers).length === 0) {
      access.blockedUsers = [];
    }
    access.updatedBy = String(actorId || getPrimaryBotOwnerId());
    access.updatedAt = Date.now();
    this._touchDomain('roleplay');
    this.flushSync();
    return { ...access, users: { ...access.users }, servers: { ...access.servers }, blockedUsers: [...access.blockedUsers] };
  }

  clearRoleplayNoPrefixGrants(actorId = null) {
    const access = this.getRoleplayAccess();
    const usersCleared = Object.keys(access.users).length;
    const serversCleared = Object.keys(access.servers).length;
    const blockedCleared = access.blockedUsers.length;
    const wasGlobal = access.globalNoPrefix;
    access.globalNoPrefix = false;
    access.users = {};
    access.servers = {};
    access.blockedUsers = [];
    access.updatedBy = String(actorId || getPrimaryBotOwnerId());
    access.updatedAt = Date.now();
    this._touchDomain('roleplay');
    this.flushSync();
    return { usersCleared, serversCleared, blockedCleared, wasGlobal };
  }

  // --- Family & Kinship Registry ---
  getFamily(guildId, userId) {
    if (!guildId || !userId) return { parentId: null, children: [], siblings: [], spouseId: null };
    guildId = String(guildId);
    userId = String(userId);
    if (!this.cache.family) this.cache.family = {};
    if (!this.cache.family[guildId]) this.cache.family[guildId] = {};
    
    const userFam = this.cache.family[guildId][userId] || { parentId: null, children: [], siblings: [] };
    const marriage = this.getMarriage(guildId, userId);
    return {
      parentId: userFam.parentId || null,
      children: Array.isArray(userFam.children) ? userFam.children : [],
      siblings: Array.isArray(userFam.siblings) ? userFam.siblings : [],
      spouseId: marriage?.partnerId || null,
      marriedAt: marriage?.marriedAt || null,
      ringType: marriage?.ringType || null
    };
  }

  adoptChild(guildId, parentId, childId) {
    if (!guildId || !parentId || !childId) return false;
    guildId = String(guildId);
    parentId = String(parentId);
    childId = String(childId);
    if (parentId === childId) return false;

    if (!this.cache.family) this.cache.family = {};
    if (!this.cache.family[guildId]) this.cache.family[guildId] = {};
    if (!this.cache.family[guildId][parentId]) {
      this.cache.family[guildId][parentId] = { parentId: null, children: [], siblings: [] };
    }
    if (!this.cache.family[guildId][childId]) {
      this.cache.family[guildId][childId] = { parentId: null, children: [], siblings: [] };
    }

    const parentFam = this.cache.family[guildId][parentId];
    const childFam = this.cache.family[guildId][childId];

    if (!parentFam.children.includes(childId)) {
      parentFam.children.push(childId);
    }
    childFam.parentId = parentId;

    this.save();
    return true;
  }

  disownChild(guildId, parentId, childId) {
    if (!guildId || !parentId || !childId) return false;
    guildId = String(guildId);
    parentId = String(parentId);
    childId = String(childId);

    const parentFam = this.cache.family?.[guildId]?.[parentId];
    const childFam = this.cache.family?.[guildId]?.[childId];
    if (!parentFam && !childFam) return false;

    if (parentFam && Array.isArray(parentFam.children)) {
      parentFam.children = parentFam.children.filter(id => id !== childId);
    }
    if (childFam && childFam.parentId === parentId) {
      childFam.parentId = null;
    }

    this.save();
    return true;
  }

  // --- Arcade & Minigames Engine ---
  getArcadeStats(guildId, userId) {
    if (!guildId || !userId) return null;
    guildId = String(guildId);
    userId = String(userId);
    if (!this.cache.arcadeStats) this.cache.arcadeStats = {};
    if (!this.cache.arcadeStats[guildId]) this.cache.arcadeStats[guildId] = {};

    if (!this.cache.arcadeStats[guildId][userId]) {
      this.cache.arcadeStats[guildId][userId] = {
        tictactoe: { wins: 0, losses: 0, ties: 0 },
        connect4: { wins: 0, losses: 0, ties: 0 },
        trivia: { wins: 0, correct: 0, total: 0 },
        blackjack: { wins: 0, losses: 0, ties: 0, profit: 0 },
        rps: { wins: 0, losses: 0, ties: 0 }
      };
    }
    return this.cache.arcadeStats[guildId][userId];
  }

  recordArcadeGame(guildId, userId, game, result, earnings = 0) {
    if (!guildId || !userId || !game) return;
    const stats = this.getArcadeStats(guildId, userId);
    if (!stats[game]) stats[game] = { wins: 0, losses: 0, ties: 0, profit: 0 };

    if (result === 'win') stats[game].wins = (stats[game].wins || 0) + 1;
    else if (result === 'loss') stats[game].losses = (stats[game].losses || 0) + 1;
    else if (result === 'tie') stats[game].ties = (stats[game].ties || 0) + 1;

    if (Number.isFinite(earnings) && earnings !== 0) {
      stats[game].profit = (stats[game].profit || 0) + earnings;
    }
    this.save();
    return stats[game];
  }

  // --- OwO Zoo & Battle Squad Engine ---
  _resolveOwnedZooPetKey(z, petQuery) {
    const ownedEntries = Object.entries(z.animals || {}).filter(([, e]) => (e?.count || 0) > 0);
    if (ownedEntries.length === 0) return null;
    if (!petQuery) {
      if (Array.isArray(z.team) && z.team.length > 0) {
        const pinned = z.team.find((n) => (z.animals?.[n]?.count || 0) > 0);
        if (pinned) return pinned;
      }
      ownedEntries.sort((a, b) => computePetPower(b[0], b[1]) - computePetPower(a[0], a[1]));
      return ownedEntries[0][0];
    }
    const q = String(petQuery).trim().toLowerCase();
    const byNick = ownedEntries.find(([, e]) => e?.nickname && e.nickname.toLowerCase() === q);
    if (byNick) return byNick[0];
    const sp = findZooSpecies(q, { shopOnly: false });
    if (sp && (z.animals[sp.name]?.count || 0) > 0) return sp.name;
    const exact = ownedEntries.find(([name]) => name.toLowerCase() === q);
    if (exact) return exact[0];
    const partial = ownedEntries.find(([name]) => name.toLowerCase().includes(q));
    return partial ? partial[0] : null;
  }

  _applyPetXp(entry, xpAmount) {
    entry.level = Math.max(1, Number(entry.level) || 1);
    entry.xp = (Number(entry.xp) || 0) + Math.max(0, Math.floor(xpAmount));
    const oldLevel = entry.level;
    while (entry.level < 50) {
      const need = entry.level * 100;
      if (entry.xp < need) break;
      entry.xp -= need;
      entry.level += 1;
    }
    return { leveledUp: entry.level > oldLevel, oldLevel, newLevel: entry.level };
  }

  getUserZoo(guildId, userId) {
    const gid = String(guildId || '');
    const uid = String(userId || '');
    if (!gid || !uid) return { animals: {}, team: [], discovered: [], points: 0, totalCaught: 0, cratesOpened: 0 };
    if (!this.cache.zoo || typeof this.cache.zoo !== 'object') this.cache.zoo = {};
    if (!this.cache.zoo[gid] || typeof this.cache.zoo[gid] !== 'object') this.cache.zoo[gid] = {};
    if (!this.cache.zoo[gid][uid] || typeof this.cache.zoo[gid][uid] !== 'object') {
      this.cache.zoo[gid][uid] = { animals: {}, team: [], discovered: [], points: 0, totalCaught: 0, cratesOpened: 0 };
    }
    const z = this.cache.zoo[gid][uid];
    if (!z.animals || typeof z.animals !== 'object') z.animals = {};
    if (!Array.isArray(z.team)) z.team = [];
    if (!Array.isArray(z.discovered)) z.discovered = [];
    z.points = Number(z.points) || 0;
    z.totalCaught = Number(z.totalCaught) || 0;
    z.cratesOpened = Number(z.cratesOpened) || 0;
    for (const [k, e] of Object.entries(z.animals)) {
      if (e && typeof e === 'object') {
        if (!e.level) e.level = 1;
        if (!Number.isFinite(e.xp)) e.xp = 0;
        if (!Number.isFinite(e.bond)) e.bond = 0;
        if ((e.count || 0) > 0) {
          const sp = getZooSpeciesByName(k);
          if (sp && !z.discovered.includes(sp.id)) z.discovered.push(sp.id);
        }
      }
    }
    return z;
  }

  recordZooCatch(guildId, userId, name, tier = 'Common', value = 50, emoji = '🐾', qty = 1, { skipFlush = false } = {}) {
    if (!guildId || !userId || !name) return null;
    const n = Math.max(1, Math.floor(Number(qty) || 1));
    const z = this.getUserZoo(guildId, userId);
    const key = String(name).trim();
    const sp = getZooSpeciesByName(key);
    const canonicalName = sp ? sp.name : key;
    const canonicalTier = sp ? sp.tier : tier;
    const canonicalValue = sp ? Math.max(Number(value) || 0, sp.value) : (Number(value) || 50);
    const canonicalEmoji = emoji || sp?.emoji || '🐾';

    const prev = z.animals[canonicalName];
    const pts = Math.max(10, Math.round(canonicalValue / 10)) * n;
    if (prev) {
      prev.count = (prev.count || 0) + n;
      prev.tier = canonicalTier || prev.tier;
      prev.value = Math.max(canonicalValue, prev.value || 0);
      prev.emoji = canonicalEmoji || prev.emoji;
    } else {
      z.animals[canonicalName] = {
        count: n,
        tier: canonicalTier,
        value: canonicalValue,
        emoji: canonicalEmoji,
        level: 1,
        xp: 0,
        bond: 0,
        nickname: null
      };
    }
    if (sp && !z.discovered.includes(sp.id)) z.discovered.push(sp.id);
    z.totalCaught = (z.totalCaught || 0) + n;
    z.points = (z.points || 0) + pts;
    if (!skipFlush) this.flushSync();
    return z.animals[canonicalName];
  }

  buyZooAnimal(guildId, userId, query, rawQty = 1) {
    const qty = Math.max(1, Math.min(25, Math.floor(Number(rawQty) || 1)));
    const anyMatch = findZooSpecies(query, { shopOnly: false });
    if (!anyMatch) return { ok: false, reason: 'not_found' };
    if (!(anyMatch.buyPrice > 0)) return { ok: false, reason: 'not_for_sale', species: anyMatch };

    const cost = anyMatch.buyPrice * qty;
    const eco = this.getUserEconomy(guildId, userId);
    if ((eco.wallet || 0) < cost) {
      return { ok: false, reason: 'insufficient_funds', cost, wallet: eco.wallet || 0, species: anyMatch, qty };
    }

    this.removeWallet(guildId, userId, cost);
    const entry = this.recordZooCatch(guildId, userId, anyMatch.name, anyMatch.tier, anyMatch.value, anyMatch.emoji, qty);
    const after = this.getUserEconomy(guildId, userId);
    return { ok: true, species: anyMatch, qty, cost, walletAfter: after.wallet || 0, entry };
  }

  openZooCrate(guildId, userId, crateQuery, rawQty = 1) {
    const crate = findZooCrate(crateQuery);
    if (!crate) return { ok: false, reason: 'not_found' };
    const qty = Math.max(1, Math.min(10, Math.floor(Number(rawQty) || 1)));
    const cost = crate.price * qty;
    const eco = this.getUserEconomy(guildId, userId);
    if ((eco.wallet || 0) < cost) {
      return { ok: false, reason: 'insufficient_funds', cost, wallet: eco.wallet || 0, crate, qty };
    }

    this.removeWallet(guildId, userId, cost);
    const z = this.getUserZoo(guildId, userId);
    const rolls = [];
    for (let i = 0; i < qty; i++) {
      const sp = rollZooCrateAnimal(crate.id);
      const isNew = !z.discovered.includes(sp.id);
      this.recordZooCatch(guildId, userId, sp.name, sp.tier, sp.value, sp.emoji, 1, { skipFlush: true });
      rolls.push({ ...sp, isNew });
    }
    z.cratesOpened = (z.cratesOpened || 0) + qty;
    this.flushSync();
    const after = this.getUserEconomy(guildId, userId);
    return { ok: true, crate, qty, cost, rolls, walletAfter: after.wallet || 0 };
  }

  sellZooAnimals(guildId, userId, scope = 'common', rawQty = null) {
    const z = this.getUserZoo(guildId, userId);
    let soldCount = 0;
    let totalCoins = 0;
    const scopeStr = String(scope || 'common').trim().toLowerCase();
    const isAll = scopeStr === 'all';
    const isCommon = scopeStr === 'common';
    const soldDetails = [];

    if (!isAll && !isCommon) {
      const petKey = this._resolveOwnedZooPetKey(z, scopeStr);
      if (!petKey || !z.animals[petKey]) return { soldCount: 0, totalCoins: 0, soldDetails: [] };
      const entry = z.animals[petKey];
      const maxOwned = Number(entry.count) || 0;
      const qtyToSell = rawQty !== null && Number.isFinite(Number(rawQty))
        ? Math.max(1, Math.min(maxOwned, Math.floor(Number(rawQty))))
        : maxOwned;
      const unitSell = Math.max(25, Math.floor((Number(entry.value) || 60) * 0.50));
      soldCount = qtyToSell;
      totalCoins = unitSell * qtyToSell;
      soldDetails.push({ name: petKey, emoji: entry.emoji || '🐾', qty: qtyToSell, coins: totalCoins });
      entry.count = maxOwned - qtyToSell;
      if (entry.count <= 0) {
        delete z.animals[petKey];
        z.team = z.team.filter((n) => n !== petKey);
      }
    } else {
      for (const [name, entry] of Object.entries(z.animals)) {
        const count = Number(entry?.count) || 0;
        if (count <= 0) continue;
        const tk = inferTierKey(entry?.tier, name);
        const isCommonTier = tk === 'common' || tk === 'uncommon';
        if (isAll || isCommonTier) {
          const unitSell = Math.max(25, Math.floor((Number(entry?.value) || 60) * 0.50));
          const coins = unitSell * count;
          soldCount += count;
          totalCoins += coins;
          soldDetails.push({ name, emoji: entry?.emoji || '🐾', qty: count, coins });
          delete z.animals[name];
        }
      }
      if (isAll) z.team = [];
      else z.team = z.team.filter((n) => (z.animals[n]?.count || 0) > 0);
    }

    if (totalCoins > 0) {
      this.addWallet(guildId, userId, totalCoins);
    }
    this.saveCritical();
    return { soldCount, totalCoins, soldDetails };
  }

  trainZooPet(guildId, userId, petQuery = null, intensive = false) {
    const z = this.getUserZoo(guildId, userId);
    const key = this._resolveOwnedZooPetKey(z, petQuery);
    if (!key) return { ok: false, reason: petQuery ? 'pet_not_found' : 'empty_zoo' };

    const cost = intensive ? 150 : 0;
    if (cost > 0) {
      const eco = this.getUserEconomy(guildId, userId);
      if ((eco.wallet || 0) < cost) {
        return { ok: false, reason: 'insufficient_funds', cost, wallet: eco.wallet || 0 };
      }
      this.removeWallet(guildId, userId, cost);
    }

    const entry = z.animals[key];
    const gainedXp = intensive ? 130 : 45;
    if (intensive) entry.bond = Math.min(100, (entry.bond || 0) + 4);
    const lvlRes = this._applyPetXp(entry, gainedXp);
    z.points += lvlRes.leveledUp ? 45 : 15;
    this.saveCritical();
    return {
      ok: true,
      name: key,
      emoji: entry.emoji || '🐾',
      nickname: entry.nickname || null,
      gainedXp,
      cost,
      ...lvlRes,
      xp: entry.xp,
      needXp: entry.level * 100,
      bond: entry.bond || 0,
      newPower: computePetPower(key, entry)
    };
  }

  feedZooPet(guildId, userId, petQuery = null, rawQty = 1) {
    const z = this.getUserZoo(guildId, userId);
    const key = this._resolveOwnedZooPetKey(z, petQuery);
    if (!key) return { ok: false, reason: petQuery ? 'pet_not_found' : 'empty_zoo' };

    const qty = Math.max(1, Math.min(10, Math.floor(Number(rawQty) || 1)));
    const cost = qty * 50;
    const eco = this.getUserEconomy(guildId, userId);
    if ((eco.wallet || 0) < cost) {
      return { ok: false, reason: 'insufficient_funds', cost, wallet: eco.wallet || 0 };
    }

    this.removeWallet(guildId, userId, cost);
    const entry = z.animals[key];
    const gainedBond = 8 * qty;
    entry.bond = Math.min(100, (entry.bond || 0) + gainedBond);
    const gainedXp = 25 * qty;
    const lvlRes = this._applyPetXp(entry, gainedXp);
    z.points += 12 * qty;
    this.saveCritical();
    return {
      ok: true,
      name: key,
      emoji: entry.emoji || '🐾',
      nickname: entry.nickname || null,
      qty,
      cost,
      gainedBond,
      bondAfter: entry.bond,
      gainedXp,
      ...lvlRes,
      newPower: computePetPower(key, entry)
    };
  }

  renameZooPet(guildId, userId, petQuery, rawNick = '') {
    const z = this.getUserZoo(guildId, userId);
    const key = this._resolveOwnedZooPetKey(z, petQuery);
    if (!key) return { ok: false, reason: 'pet_not_found' };

    const cleaned = String(rawNick || '')
      .replace(/<[@#!&]?\d+>/g, '')
      .replace(/[\[\]`*_~>]/g, '')
      .trim()
      .slice(0, 24);
    const isClear = ['clear', 'reset', 'none', 'off'].includes(cleaned.toLowerCase());
    z.animals[key].nickname = (isClear || !cleaned) ? null : cleaned;
    this.saveCritical();
    return {
      ok: true,
      name: key,
      emoji: z.animals[key].emoji || '🐾',
      nickname: z.animals[key].nickname
    };
  }

  setZooTeam(guildId, userId, petQueries = []) {
    const z = this.getUserZoo(guildId, userId);
    if (!Array.isArray(petQueries) || petQueries.length === 0 || (petQueries.length === 1 && String(petQueries[0]).toLowerCase() === 'auto')) {
      z.team = [];
      this.saveCritical();
      return { ok: true, mode: 'auto', ...this.getZooBattleSquad(guildId, userId) };
    }

    const picked = [];
    const unresolved = [];
    for (const q of petQueries.slice(0, 3)) {
      const k = this._resolveOwnedZooPetKey(z, q);
      if (!k) unresolved.push(q);
      else if (!picked.includes(k)) picked.push(k);
    }
    if (picked.length === 0) {
      return { ok: false, reason: 'none_matched', unresolved };
    }
    z.team = picked;
    this.saveCritical();
    return { ok: true, mode: 'custom', unresolved, ...this.getZooBattleSquad(guildId, userId) };
  }

  rewardZooBattleXp(guildId, userId, xpGain = 35) {
    const z = this.getUserZoo(guildId, userId);
    const { squad } = this.getZooBattleSquad(guildId, userId);
    const leveled = [];
    for (const member of squad) {
      const entry = z.animals[member.name];
      if (!entry) continue;
      entry.bond = Math.min(100, (entry.bond || 0) + 1);
      const res = this._applyPetXp(entry, xpGain);
      if (res.leveledUp) leveled.push({ name: member.name, emoji: entry.emoji || '🐾', newLevel: res.newLevel });
    }
    if (squad.length > 0) this.saveCritical();
    return leveled;
  }

  getZooBattleSquad(guildId, userId) {
    const z = this.getUserZoo(guildId, userId);
    const allOwned = Object.entries(z.animals || {})
      .filter(([, e]) => (e?.count || 0) > 0)
      .map(([name, e]) => ({
        name,
        displayName: e.nickname ? `${e.nickname} (${name})` : name,
        nickname: e.nickname || null,
        emoji: e.emoji || '🐾',
        tier: e.tier || 'Common',
        level: Math.max(1, Number(e.level) || 1),
        bond: Math.max(0, Number(e.bond) || 0),
        count: e.count,
        power: computePetPower(name, e)
      }))
      .sort((a, b) => b.power - a.power);

    const pinned = [];
    for (const name of (z.team || [])) {
      const match = allOwned.find((p) => p.name === name);
      if (match && !pinned.some((x) => x.name === match.name)) pinned.push(match);
    }
    const squad = [...pinned];
    for (const p of allOwned) {
      if (squad.length >= 3) break;
      if (!squad.some((x) => x.name === p.name)) squad.push(p);
    }
    const totalPower = squad.reduce((sum, p) => sum + p.power, 0);
    return { squad, totalPower, zooPoints: z.points || 0, isPinned: pinned.length > 0 };
  }

  getZooGuildLeaderboard(guildId, limit = 10) {
    const gid = String(guildId || '');
    const guildMap = this.cache.zoo?.[gid];
    if (!guildMap || typeof guildMap !== 'object') return [];
    return Object.entries(guildMap)
      .map(([userId, z]) => ({
        userId,
        points: Number(z?.points) || 0,
        totalCaught: Number(z?.totalCaught) || 0,
        uniqueCount: Array.isArray(z?.discovered) ? z.discovered.length : Object.keys(z?.animals || {}).length
      }))
      .filter((r) => r.points > 0 || r.totalCaught > 0)
      .sort((a, b) => b.points - a.points)
      .slice(0, limit);
  }

  // --- OwO Server Lottery Pool ---
  getGuildLottery(guildId) {
    const gid = String(guildId || '');
    if (!gid) return { pot: 0, tickets: {}, draws: 0, lastWinnerId: null, lastPot: 0, lastDrawAt: null };
    if (!this.cache.lottery || typeof this.cache.lottery !== 'object') this.cache.lottery = {};
    if (!this.cache.lottery[gid] || typeof this.cache.lottery[gid] !== 'object') {
      this.cache.lottery[gid] = { pot: 0, tickets: {}, draws: 0, lastWinnerId: null, lastPot: 0, lastDrawAt: null };
    }
    const lot = this.cache.lottery[gid];
    lot.pot = Math.max(0, Number(lot.pot) || 0);
    if (!lot.tickets || typeof lot.tickets !== 'object' || Array.isArray(lot.tickets)) lot.tickets = {};
    lot.draws = Number(lot.draws) || 0;
    return lot;
  }

  buyLotteryTickets(guildId, userId, amount) {
    const bet = Math.floor(Number(amount) || 0);
    if (bet <= 0) return { ok: false, reason: 'invalid_amount' };
    if (!this.removeWallet(guildId, userId, bet)) return { ok: false, reason: 'insufficient_funds' };
    const lot = this.getGuildLottery(guildId);
    const uid = String(userId);
    lot.tickets[uid] = (Number(lot.tickets[uid]) || 0) + bet;
    lot.pot += bet;
    this.saveCritical();
    return { ok: true, pot: lot.pot, userTickets: lot.tickets[uid], totalTickets: Object.values(lot.tickets).reduce((a, b) => a + b, 0) };
  }

  drawGuildLottery(guildId) {
    const lot = this.getGuildLottery(guildId);
    const entries = Object.entries(lot.tickets).filter(([, t]) => t > 0);
    if (entries.length === 0 || lot.pot <= 0) return { ok: false, reason: 'empty_pot' };

    const totalWeight = entries.reduce((sum, [, t]) => sum + t, 0);
    const houseBonus = Math.max(50, Math.floor(lot.pot * 0.25));
    const totalPayout = lot.pot + houseBonus;

    let winnerId = entries[0][0];
    if (entries.length === 1) {
      // Single-player instant lucky draw: 45% win jackpot (1.8x), else partial consolation or house sweep
      const roll = Math.random();
      const wonSolo = roll < 0.48;
      const actualPay = wonSolo ? Math.floor(lot.pot * 1.8) + houseBonus : Math.floor(lot.pot * 0.35);
      if (actualPay > 0) this.addWallet(guildId, winnerId, actualPay);
      lot.lastWinnerId = wonSolo ? winnerId : null;
      lot.lastPot = actualPay;
      lot.lastDrawAt = Date.now();
      lot.draws += 1;
      lot.pot = 0;
      lot.tickets = {};
      this.saveCritical();
      return { ok: true, solo: true, won: wonSolo, winnerId, payout: actualPay, totalWeight };
    }

    let r = Math.random() * totalWeight;
    for (const [uid, weight] of entries) {
      r -= weight;
      if (r <= 0) {
        winnerId = uid;
        break;
      }
    }

    this.addWallet(guildId, winnerId, totalPayout);
    lot.lastWinnerId = winnerId;
    lot.lastPot = totalPayout;
    lot.lastDrawAt = Date.now();
    lot.draws += 1;
    lot.pot = 0;
    lot.tickets = {};
    this.saveCritical();
    return { ok: true, solo: false, won: true, winnerId, payout: totalPayout, entrants: entries.length, totalWeight };
  }

  // --- Wiretap & Social Feeds ---
  getWiretaps(guildId) {
    if (!guildId) return [];
    guildId = String(guildId);
    return this.cache.wiretaps?.[guildId] || [];
  }

  addWiretap(guildId, platform, target, channelId) {
    if (!guildId || !platform || !target || !channelId) return null;
    guildId = String(guildId);
    if (!this.cache.wiretaps) this.cache.wiretaps = {};
    if (!this.cache.wiretaps[guildId]) this.cache.wiretaps[guildId] = [];

    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const item = {
      id,
      platform: platform.toLowerCase(),
      target: target.trim(),
      channelId,
      lastId: null,
      createdAt: Date.now()
    };
    this.cache.wiretaps[guildId].push(item);
    this.save();
    return item;
  }

  removeWiretap(guildId, id) {
    if (!guildId || !id) return false;
    guildId = String(guildId);
    if (!this.cache.wiretaps?.[guildId]) return false;
    const initialLen = this.cache.wiretaps[guildId].length;
    this.cache.wiretaps[guildId] = this.cache.wiretaps[guildId].filter(w => w.id !== id && w.target.toLowerCase() !== id.toLowerCase());
    const removed = this.cache.wiretaps[guildId].length < initialLen;
    if (removed) this.save();
    return removed;
  }

  updateWiretapLastId(guildId, wiretapId, lastId) {
    if (!guildId || !wiretapId) return;
    guildId = String(guildId);
    const list = this.cache.wiretaps?.[guildId] || [];
    const item = list.find(w => w.id === wiretapId);
    if (item) {
      item.lastId = lastId;
      this.save();
    }
  }

  // --- Guild AI Personas ---
  getGuildPersona(guildId) {
    if (!guildId) return 'default';
    guildId = String(guildId);
    return this.cache.guildPersonas?.[guildId]?.persona || 'default';
  }

  setGuildPersona(guildId, persona, customTone = '') {
    if (!guildId) return 'default';
    guildId = String(guildId);
    if (!this.cache.guildPersonas) this.cache.guildPersonas = {};
    this.cache.guildPersonas[guildId] = {
      persona: persona.toLowerCase(),
      customTone,
      updatedAt: Date.now()
    };
    this.save();
    return this.cache.guildPersonas[guildId];
  }

  // --- Server Soundboard ---
  getServerSounds(guildId) {
    if (!guildId) return [];
    guildId = String(guildId);
    return this.cache.serverSoundboard?.[guildId] || [];
  }

  addServerSound(guildId, name, url, addedBy, duration = 5) {
    if (!guildId || !name || !url) return false;
    guildId = String(guildId);
    if (!this.cache.serverSoundboard) this.cache.serverSoundboard = {};
    if (!this.cache.serverSoundboard[guildId]) this.cache.serverSoundboard[guildId] = [];

    const cleanName = name.toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 32);
    // Replace existing if matching name
    this.cache.serverSoundboard[guildId] = this.cache.serverSoundboard[guildId].filter(s => s.name !== cleanName);
    const soundObj = {
      name: cleanName,
      url,
      addedBy,
      duration,
      createdAt: Date.now()
    };
    this.cache.serverSoundboard[guildId].push(soundObj);
    this.save();
    return soundObj;
  }

  removeServerSound(guildId, name) {
    if (!guildId || !name) return false;
    guildId = String(guildId);
    if (!this.cache.serverSoundboard?.[guildId]) return false;
    const cleanName = name.toLowerCase().trim();
    const len = this.cache.serverSoundboard[guildId].length;
    this.cache.serverSoundboard[guildId] = this.cache.serverSoundboard[guildId].filter(s => s.name !== cleanName);
    const removed = this.cache.serverSoundboard[guildId].length < len;
    if (removed) this.save();
    return removed;
  }

  getMaintenanceState() {
    const m = this.cache.maintenanceMode || {};
    return {
      enabled: Boolean(m.enabled),
      reason: String(m.reason || ''),
      enabledAt: m.enabledAt || null,
      enabledBy: m.enabledBy || null
    };
  }

  setMaintenanceState({ enabled, reason = '', enabledBy = null } = {}) {
    this.cache.maintenanceMode = {
      enabled: Boolean(enabled),
      reason: String(reason || '').slice(0, 240),
      enabledAt: enabled ? Date.now() : null,
      enabledBy: enabled ? enabledBy : null
    };
    this.save();
    return this.getMaintenanceState();
  }

  isCommandGloballyDisabled(cmdName, category = null) {
    const clean = String(cmdName || '').toLowerCase().trim();
    const list = Array.isArray(this.cache.disabledCommands) ? this.cache.disabledCommands : [];
    if (clean && list.includes(clean)) return true;
    const cat = String(category || '').toLowerCase().trim();
    const cats = Array.isArray(this.cache.disabledCategories) ? this.cache.disabledCategories : [];
    return Boolean(cat && cats.includes(cat));
  }

  toggleDisabledCommand(name, forceState = null) {
    const clean = String(name || '').toLowerCase().trim();
    if (!clean) return { changed: false, list: this.cache.disabledCommands || [] };
    if (!Array.isArray(this.cache.disabledCommands)) this.cache.disabledCommands = [];
    const exists = this.cache.disabledCommands.includes(clean);
    const shouldDisable = forceState === null ? !exists : Boolean(forceState);
    if (shouldDisable && !exists) this.cache.disabledCommands.push(clean);
    if (!shouldDisable && exists) this.cache.disabledCommands = this.cache.disabledCommands.filter(c => c !== clean);
    this.save();
    return { disabled: shouldDisable, list: [...this.cache.disabledCommands] };
  }

  toggleDisabledCategory(category, forceState = null) {
    const clean = String(category || '').toLowerCase().trim();
    if (!clean) return { changed: false, list: this.cache.disabledCategories || [] };
    if (!Array.isArray(this.cache.disabledCategories)) this.cache.disabledCategories = [];
    const exists = this.cache.disabledCategories.includes(clean);
    const shouldDisable = forceState === null ? !exists : Boolean(forceState);
    if (shouldDisable && !exists) this.cache.disabledCategories.push(clean);
    if (!shouldDisable && exists) this.cache.disabledCategories = this.cache.disabledCategories.filter(c => c !== clean);
    this.save();
    return { disabled: shouldDisable, list: [...this.cache.disabledCategories] };
  }

  recordEzalAudit(entry = {}) {
    if (!Array.isArray(this.cache.ezalAuditLog)) this.cache.ezalAuditLog = [];
    this.cache.ezalAuditLog.push({
      ts: Date.now(),
      userId: String(entry.userId || ''),
      action: String(entry.action || 'unknown').slice(0, 64),
      summary: String(entry.summary || '').slice(0, 200),
      guildId: entry.guildId ? String(entry.guildId) : null,
      ok: entry.ok !== false
    });
    if (this.cache.ezalAuditLog.length > 200) {
      this.cache.ezalAuditLog = this.cache.ezalAuditLog.slice(-200);
    }
    this.save();
  }

  getEzalAuditLog(limit = 25) {
    const list = Array.isArray(this.cache.ezalAuditLog) ? this.cache.ezalAuditLog : [];
    return list.slice(-Math.max(1, Math.min(100, Number(limit) || 25))).reverse();
  }

  checkCommandRuntimeGate(cmdName, category = null, isOwner = false) {
    if (isOwner) return { allowed: true };
    const maint = this.getMaintenanceState();
    if (maint.enabled) {
      return {
        allowed: false,
        type: 'maintenance',
        reason: maint.reason || 'Athena is currently undergoing scheduled maintenance. Please check back shortly.'
      };
    }
    if (this.isCommandGloballyDisabled(cmdName, category)) {
      return {
        allowed: false,
        type: 'disabled',
        reason: `Command \`${String(cmdName || '').toLowerCase()}\` is temporarily disabled by the Bot Owner.`
      };
    }
    return { allowed: true };
  }

  getDynamicBotOwners() {
    const map = this.cache.botOwners || {};
    return Object.entries(map)
      .filter(([userId]) => /^\d{15,22}$/.test(String(userId)))
      .map(([userId, meta]) => ({
        userId,
        addedBy: meta?.addedBy || getPrimaryBotOwnerId(),
        addedAt: meta?.addedAt || null,
        note: meta?.note || '',
        enukeAuthorized: isPrimaryBotOwnerId(userId) ? true : Boolean(meta?.enukeAuthorized)
      }));
  }

  getAllBotOwnerEntries() {
    const primaryId = getPrimaryBotOwnerId();
    const staticIds = getStaticBotOwnerIds();
    const map = (this.cache.botOwners && typeof this.cache.botOwners === 'object') ? this.cache.botOwners : {};
    const allIds = Array.from(new Set([
      primaryId,
      ...staticIds,
      ...Object.keys(map).filter(id => /^\d{15,22}$/.test(String(id)))
    ]));
    return allIds.map((uid) => {
      const isPrimary = uid === primaryId;
      const isStatic = staticIds.includes(uid);
      const meta = map[uid] || {};
      return {
        userId: uid,
        source: isPrimary ? 'primary' : (isStatic ? 'static' : 'dynamic'),
        isPrimary,
        isStatic,
        removable: !isPrimary && !isStatic,
        enukeLocked: isPrimary,
        enukeAuthorized: isPrimary ? true : Boolean(meta.enukeAuthorized),
        addedBy: isPrimary ? uid : (meta.addedBy || primaryId),
        addedAt: meta.addedAt || null,
        note: meta.note || (isPrimary ? 'Primary Sovereign Architect' : (isStatic ? 'Static Environment Owner' : ''))
      };
    });
  }

  canBotOwnerEnuke(userId) {
    if (!userId) return false;
    const uid = String(typeof userId === 'object' ? (userId.id || userId.user?.id) : userId).trim();
    if (!uid) return false;
    if (isPrimaryBotOwnerId(uid)) return true;
    if (!isRootBotOwnerId(uid)) return false;
    return Boolean(this.cache.botOwners?.[uid]?.enukeAuthorized);
  }

  setBotOwnerEnukeAuthority(userId, enabled, actorId = null) {
    const uid = String(userId || '').trim();
    if (!/^\d{15,22}$/.test(uid)) {
      return { ok: false, reason: 'invalid_id' };
    }
    if (isPrimaryBotOwnerId(uid)) {
      return enabled ? { ok: true, locked: true, enukeAuthorized: true } : { ok: false, reason: 'primary_protected' };
    }
    if (!isRootBotOwnerId(uid)) {
      return { ok: false, reason: 'not_bot_owner' };
    }
    if (!this.cache.botOwners || typeof this.cache.botOwners !== 'object') {
      this.cache.botOwners = {};
    }
    const existing = this.cache.botOwners[uid] || {};
    const entry = {
      userId: uid,
      addedBy: existing.addedBy || String(actorId || getPrimaryBotOwnerId()),
      addedAt: existing.addedAt || Date.now(),
      note: existing.note || (getStaticBotOwnerIds().includes(uid) ? 'Static Environment Owner' : ''),
      enukeAuthorized: Boolean(enabled)
    };
    this.cache.botOwners[uid] = entry;
    this._dynamicOwnerIdsCache = null;
    this._touchDomain('botOwners');
    this.flushSync();
    return { ok: true, enukeAuthorized: entry.enukeAuthorized, entry };
  }

  getDynamicBotOwnerIds() {
    if (Array.isArray(this._dynamicOwnerIdsCache)) return this._dynamicOwnerIdsCache;
    const ids = Object.keys(this.cache.botOwners || {}).filter(id => /^\d{15,22}$/.test(String(id)));
    this._dynamicOwnerIdsCache = ids;
    return ids;
  }

  isDynamicBotOwner(userId) {
    if (!userId) return false;
    const uid = String(userId).trim();
    return Boolean(this.cache.botOwners && Object.prototype.hasOwnProperty.call(this.cache.botOwners, uid));
  }

  addDynamicBotOwner(userId, addedBy, note = '', options = {}) {
    const uid = String(userId || '').trim();
    if (!/^\d{15,22}$/.test(uid)) {
      return { ok: false, reason: 'invalid_id' };
    }
    if (!this.cache.botOwners || typeof this.cache.botOwners !== 'object') {
      this.cache.botOwners = {};
    }
    const existing = this.cache.botOwners[uid];
    const alreadyDynamic = Boolean(existing);
    const isStatic = getStaticBotOwnerIds().includes(uid);
    const enukeAuthorized = isPrimaryBotOwnerId(uid)
      ? true
      : (typeof options?.enukeAuthorized === 'boolean'
          ? options.enukeAuthorized
          : Boolean(existing?.enukeAuthorized));
    const entry = {
      userId: uid,
      addedBy: existing?.addedBy || String(addedBy || getPrimaryBotOwnerId()),
      addedAt: existing?.addedAt || Date.now(),
      note: String(note !== undefined && note !== '' ? note : (existing?.note || '')).slice(0, 120),
      enukeAuthorized
    };
    this.cache.botOwners[uid] = entry;
    this._dynamicOwnerIdsCache = null;
    // Remove accidental blacklist status if upgrading a user to Bot Owner
    if (this.isUserBotBlacklisted(uid)) {
      this.removeUserFromBotBlacklist(uid);
    }
    this._touchDomain('botOwners');
    this.flushSync();
    return { ok: true, alreadyDynamic, isStatic, entry };
  }

  removeDynamicBotOwner(userId) {
    const uid = String(userId || '').trim();
    if (!/^\d{15,22}$/.test(uid)) {
      return { ok: false, reason: 'invalid_id' };
    }
    if (uid === getPrimaryBotOwnerId()) {
      return { ok: false, reason: 'primary_protected' };
    }
    const isStatic = getStaticBotOwnerIds().includes(uid);
    const existed = Boolean(this.cache.botOwners && Object.prototype.hasOwnProperty.call(this.cache.botOwners, uid));
    if (existed) {
      delete this.cache.botOwners[uid];
      this._dynamicOwnerIdsCache = null;
      this._touchDomain('botOwners');
      this.flushSync();
    }
    if (!existed && isStatic) {
      return { ok: false, reason: 'static_env_protected' };
    }
    return { ok: existed, reason: existed ? null : 'not_found' };
  }

  getIntroConfig(guildId) {
    if (!guildId) return null;
    if (!this.cache.introConfigs || typeof this.cache.introConfigs !== 'object') {
      this.cache.introConfigs = {};
    }
    return this.cache.introConfigs[String(guildId)] || null;
  }

  setIntroConfig(guildId, data = {}) {
    if (!guildId) return null;
    const gid = String(guildId);
    if (!this.cache.introConfigs || typeof this.cache.introConfigs !== 'object') {
      this.cache.introConfigs = {};
    }
    const existing = this.cache.introConfigs[gid] || {};
    this.cache.introConfigs[gid] = {
      ...existing,
      ...data,
      updatedAt: Date.now()
    };
    this._touchDomain(`introConfigs:${gid}`);
    this.flushSync();
    return this.cache.introConfigs[gid];
  }

  getMemberIntro(guildId, userId) {
    if (!guildId || !userId) return null;
    return this.cache.intros?.[String(guildId)]?.[String(userId)] || null;
  }

  setMemberIntro(guildId, userId, entry = {}) {
    if (!guildId || !userId) return null;
    const gid = String(guildId);
    const uid = String(userId);
    if (!this.cache.intros || typeof this.cache.intros !== 'object') {
      this.cache.intros = {};
    }
    if (!this.cache.intros[gid] || typeof this.cache.intros[gid] !== 'object') {
      this.cache.intros[gid] = {};
    }
    const prev = this.cache.intros[gid][uid] || {};
    const now = Date.now();
    this.cache.intros[gid][uid] = {
      ...prev,
      ...entry,
      waves: Array.isArray(entry.waves) ? entry.waves : (Array.isArray(prev.waves) ? prev.waves : []),
      createdAt: prev.createdAt || entry.createdAt || now,
      updatedAt: now
    };
    this._touchDomain(`intros:${gid}`);
    this.flushSync();
    return this.cache.intros[gid][uid];
  }

  toggleIntroWave(guildId, targetUserId, wavingUserId) {
    if (!guildId || !targetUserId || !wavingUserId) return { ok: false, count: 0 };
    const gid = String(guildId);
    const tid = String(targetUserId);
    const wid = String(wavingUserId);
    if (!this.cache.intros?.[gid]?.[tid]) {
      return { ok: false, count: 0, notFound: true };
    }
    const entry = this.cache.intros[gid][tid];
    if (!Array.isArray(entry.waves)) entry.waves = [];
    const idx = entry.waves.indexOf(wid);
    let waved = false;
    if (idx === -1) {
      entry.waves.push(wid);
      waved = true;
    } else {
      entry.waves.splice(idx, 1);
      waved = false;
    }
    this.save();
    return { ok: true, waved, count: entry.waves.length };
  }

  getDashboardPublicUrlOverride() {
    const raw = this.cache?.dashboardConfig?.publicUrl;
    return typeof raw === 'string' && raw.trim() ? raw.trim().replace(/\/+$/, '') : null;
  }

  setDashboardPublicUrlOverride(publicUrl, userId = null) {
    const clean = typeof publicUrl === 'string' && publicUrl.trim() ? publicUrl.trim().replace(/\/+$/, '') : null;
    if (!this.cache.dashboardConfig || typeof this.cache.dashboardConfig !== 'object') {
      this.cache.dashboardConfig = { publicUrl: null, updatedAt: null, updatedBy: null };
    }
    this.cache.dashboardConfig.publicUrl = clean;
    this.cache.dashboardConfig.updatedAt = Date.now();
    this.cache.dashboardConfig.updatedBy = userId ? String(userId) : null;
    this._touchDomain('dashboardConfig');
    this.flushSync();
    return { ...this.cache.dashboardConfig };
  }

  savePublishedAnnouncement(guildId, record) {
    if (!guildId || !record?.messageId || !record?.channelId) return null;
    const gid = String(guildId);
    const mid = String(record.messageId);
    if (!this.cache.announcements || typeof this.cache.announcements !== 'object') {
      this.cache.announcements = {};
    }
    if (!this.cache.announcements[gid] || typeof this.cache.announcements[gid] !== 'object') {
      this.cache.announcements[gid] = {};
    }
    const existing = this.cache.announcements[gid][mid] || {};
    const entry = {
      messageId: mid,
      channelId: String(record.channelId),
      builderMessageId: record.builderMessageId ? String(record.builderMessageId) : (existing.builderMessageId || null),
      authorId: record.authorId ? String(record.authorId) : (existing.authorId || null),
      title: record.title !== undefined ? (record.title || null) : (existing.title || null),
      description: record.description !== undefined ? (record.description || null) : (existing.description || null),
      imageUrl: record.imageUrl !== undefined ? (record.imageUrl || null) : (existing.imageUrl || null),
      thumbnailUrl: record.thumbnailUrl !== undefined ? (record.thumbnailUrl || null) : (existing.thumbnailUrl || null),
      color: record.color || existing.color || '#5865F2',
      publishedAt: existing.publishedAt || record.publishedAt || Date.now(),
      updatedAt: Date.now(),
      updatedBy: record.updatedBy ? String(record.updatedBy) : (existing.updatedBy || null)
    };
    this.cache.announcements[gid][mid] = entry;

    // Keep latest 50 announcements per guild to bound DB size
    const entries = Object.entries(this.cache.announcements[gid])
      .sort((a, b) => (b[1]?.updatedAt || b[1]?.publishedAt || 0) - (a[1]?.updatedAt || a[1]?.publishedAt || 0));
    if (entries.length > 50) {
      this.cache.announcements[gid] = Object.fromEntries(entries.slice(0, 50));
    }
    if (typeof this._touchDomain === 'function') this._touchDomain('announcements');
    this.save();
    return entry;
  }

  getPublishedAnnouncement(guildId, messageId) {
    if (!guildId || !messageId) return null;
    return this.cache.announcements?.[String(guildId)]?.[String(messageId)] || null;
  }

  getPublishedAnnouncements(guildId, limit = 25) {
    if (!guildId) return [];
    const map = this.cache.announcements?.[String(guildId)];
    if (!map || typeof map !== 'object') return [];
    return Object.values(map)
      .filter(e => e && e.messageId && e.channelId)
      .sort((a, b) => (b.updatedAt || b.publishedAt || 0) - (a.updatedAt || a.publishedAt || 0))
      .slice(0, Math.max(1, limit));
  }

  deletePublishedAnnouncement(guildId, messageId) {
    if (!guildId || !messageId) return false;
    const gid = String(guildId);
    const mid = String(messageId);
    if (!this.cache.announcements?.[gid]?.[mid]) return false;
    delete this.cache.announcements[gid][mid];
    if (typeof this._touchDomain === 'function') this._touchDomain('announcements');
    this.save();
    return true;
  }
}
const dbInstance = new Database();
export default dbInstance;
