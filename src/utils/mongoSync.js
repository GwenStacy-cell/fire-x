import { MongoClient } from 'mongodb';
import chalk from 'chalk';
import fs from 'fs';
import path from 'path';
import dns from 'dns';

// Safe DNS server fallback for robust SRV lookup across varied VPS and local environments
try {
  dns.setServers(['8.8.8.8', '1.1.1.1']);
} catch {}

let mongoClient = null;
let mongoDb = null;
let isConnected = false;
let isConnecting = false;
let isSyncing = false;
let saveDebounceTimer = null;
let hasPendingMongoSync = false;
let pendingSyncDb = null;
let pendingSyncStatsDb = null;
let periodicSyncTimer = null;
let lastSyncTimestamp = null;
let lastSyncStatus = 'Not initialized';

let syncStats = {
  guilds: 0,
  counting: 0,
  setups: 0,
  tickets: 0,
  triggers: 0,
  rateChannels: 0,
  editRatings: 0,
  burnRooms: 0,
  mediaChannels: 0,
  quoteChannels: 0,
  autoReacts: 0,
  stickyMessages: 0,
  newsFeeds: 0,
  voiceRoles: 0,
  economy: 0,
  xp: 0,
  giveaways: 0,
  reactionRoles: 0,
  moderation: 0,
  entryGates: 0,
  roleplay: 0,
  snapshots: 0,
  incidents: 0,
  globalBans: 0,
  bannedServers: 0,
  userStats: 0,
  channelStats: 0,
  invites: 0,
  joins: 0
};

const DB_DIR = path.resolve('data');
const DB_FILE = path.join(DB_DIR, 'db.json');

/**
 * Resolves the MongoDB connection string from environment variables.
 */
export function getMongoUri() {
  return process.env.MONGODB_URI || process.env.MONGO_URI || null;
}

/**
 * MongoDB Atlas free-tier M0 storage hits space quota (~512MB) and caused partial writes / data loss.
 * Remote MongoDB writes stay disabled by default; Ptero local disk + Discord DB Backups are primary.
 * Set ENABLE_MONGO_SYNC=true in .env only if you intentionally use an upgraded MongoDB cluster.
 */
export function isMongoWriteEnabled() {
  return String(process.env.ENABLE_MONGO_SYNC || '').toLowerCase() === 'true';
}

/**
 * Returns connection health status and stats
 */
export function getMongoHealth() {
  return {
    configured: Boolean(getMongoUri()),
    writeEnabled: isMongoWriteEnabled(),
    connected: isConnected,
    isSyncing,
    lastSyncTimestamp,
    lastSyncStatus,
    stats: { ...syncStats }
  };
}

/**
 * Detailed real-time cloud inventory query for MongoDB Atlas.
 * Retrieves live document counts across all 15 collections and reads the latest backup snapshot.
 */
export async function getMongoDetailedAudit() {
  const uri = getMongoUri();
  if (!isConnected && !(await connectMongo({ allowReadBootstrap: true }))) {
    return {
      connected: false,
      configured: Boolean(uri),
      reason: uri ? 'Cannot connect to MongoDB Cloud cluster' : 'MONGODB_URI not set in .env'
    };
  }

  try {
    const collections = [
      'guilds', 'channel_setups', 'counting', 'rate_edits', 'tickets', 
      'triggers', 'burn_rooms', 'sticky_messages', 'auto_reacts', 'core_cache',
      'news_feeds', 'voice_roles',
      'economy', 'users_xp', 'giveaways', 'reaction_roles',
      'moderation_security', 'entry_gates', 'roleplay_data',
      'server_snapshots', 'security_incidents', 'minigames_stats',
      'global_bans', 'banned_servers', 'noprefix_access',
      'cloud_backups', 'stats_user_activity', 'stats_channel_activity', 
      'stats_user_invites', 'stats_join_history'
    ];

    const counts = {};
    for (const c of collections) {
      if (c === 'burn_rooms') {
        const now = Date.now();
        await mongoDb.collection('burn_rooms').deleteMany({
          _id: { $ne: 'active_burn_rooms' },
          $or: [
            { expiresAt: { $lte: now } },
            { expiresAt: { $exists: false } }
          ]
        }).catch(() => null);
        counts[c] = await mongoDb.collection('burn_rooms').countDocuments({
          _id: { $ne: 'active_burn_rooms' },
          expiresAt: { $gt: now }
        }).catch(() => 0);
      } else {
        counts[c] = await mongoDb.collection(c).countDocuments().catch(() => 0);
      }
    }

    const latestSnap = await mongoDb.collection('cloud_backups')
      .find()
      .sort({ timestamp: -1 })
      .limit(1)
      .toArray()
      .catch(() => []);

    const snap = latestSnap[0] || null;

    return {
      connected: true,
      configured: true,
      databaseName: mongoDb.databaseName,
      lastSyncTimestamp: snap?.timestamp || lastSyncTimestamp,
      lastSyncDateStr: snap?.dateStr || (lastSyncTimestamp ? new Date(lastSyncTimestamp).toISOString() : null),
      lastSyncReason: snap?.reason || 'Routine Sync',
      schemaVersion: snap?.schemaVersion || 'v3.1.3',
      counts,
      nextSyncTimestamp: (snap?.timestamp || Date.now()) + (5 * 60 * 1000)
    };
  } catch (err) {
    return {
      connected: true,
      configured: true,
      databaseName: mongoDb?.databaseName || 'athena_prime',
      error: err.message,
      counts: { ...syncStats }
    };
  }
}

/**
 * Connects to MongoDB Atlas / remote cloud instance.
 */
export async function connectMongo(options = {}) {
  if (!isMongoWriteEnabled() && !options?.allowReadBootstrap) {
    lastSyncStatus = 'Disabled (Ptero Local + Discord Backups Primary)';
    return false;
  }
  const uri = getMongoUri();
  if (!uri) {
    console.log(chalk.gray('[MongoSync] No MONGODB_URI found in .env. Running on local disk persistence.'));
    return false;
  }

  if (isConnected && mongoDb) return true;
  if (isConnecting) return false;

  isConnecting = true;
  try {
    console.log(chalk.cyan('[MongoSync] Connecting to MongoDB Cloud cluster...'));

    mongoClient = new MongoClient(uri, {
      maxPoolSize: 10,
      serverSelectionTimeoutMS: 5000,
      connectTimeoutMS: 10000,
      retryWrites: true
    });

    await mongoClient.connect();

    // Parse database name from URI or default to 'athena_prime'
    const dbName = uri.split('?')[0].split('/').filter(Boolean).pop() || 'athena_prime';
    mongoDb = mongoClient.db(dbName === 'mongodb.net' || !dbName ? 'athena_prime' : dbName);

    isConnected = true;
    isConnecting = false;

    console.log(chalk.green.bold(`[MongoSync] SUCCESS: Connected to MongoDB Cloud Database [${mongoDb.databaseName}]!`));

    // Ensure indexes for blazing fast query performance
    await createIndexes().catch(() => null);

    // Reclaim storage immediately on connection to prevent and clear space quota errors
    await reclaimStorageQuotaIfNeeded().catch(() => null);

    return true;
  } catch (err) {
    isConnecting = false;
    isConnected = false;
    console.error(chalk.yellow(`[MongoSync] Could not connect to MongoDB: ${err.message}`));
    console.log(chalk.gray('[MongoSync] Operating in resilient offline mode using local data/db.json.'));
    return false;
  }
}

/**
 * Creates indexes on key collections
 */
async function createIndexes() {
  if (!mongoDb) return;
  try {
    await mongoDb.collection('guilds').createIndex({ updatedAt: -1 }).catch(() => {});
    await mongoDb.collection('counting').createIndex({ updatedAt: -1 }).catch(() => {});
    await mongoDb.collection('channel_setups').createIndex({ updatedAt: -1 }).catch(() => {});
    await mongoDb.collection('tickets').createIndex({ updatedAt: -1 }).catch(() => {});
    await mongoDb.collection('triggers').createIndex({ updatedAt: -1 }).catch(() => {});
    await mongoDb.collection('rate_edits').createIndex({ updatedAt: -1 }).catch(() => {});
    await mongoDb.collection('burn_rooms').createIndex({ updatedAt: -1 }).catch(() => {});
    await mongoDb.collection('auto_reacts').createIndex({ updatedAt: -1 }).catch(() => {});
    await mongoDb.collection('sticky_messages').createIndex({ updatedAt: -1 }).catch(() => {});
    await mongoDb.collection('news_feeds').createIndex({ updatedAt: -1 }).catch(() => {});
    await mongoDb.collection('news_feeds').createIndex({ channelId: 1 }).catch(() => {});
    await mongoDb.collection('voice_roles').createIndex({ updatedAt: -1 }).catch(() => {});
    await mongoDb.collection('stats_user_activity').createIndex({ guild_id: 1, user_id: 1, date: 1 }).catch(() => {});
    await mongoDb.collection('stats_channel_activity').createIndex({ guild_id: 1, channel_id: 1, date: 1 }).catch(() => {});
    await mongoDb.collection('cloud_backups').createIndex({ timestamp: -1 }).catch(() => {});
  } catch {}
}

/**
 * Checks if a MongoDB error indicates an Atlas free-tier / cluster storage quota block.
 */
function isMongoQuotaError(err) {
  const code = err?.code;
  const msg = String(err?.message || err || '');
  return code === 8000 || /space quota|over your space quota|quota/i.test(msg);
}

/**
 * Reclaims cluster storage quota by purging bulky historical snapshot documents
 * from `cloud_backups` and compacting legacy bloated keys from `core_cache`.
 * All active configs remain in their respective live collections.
 */
export async function reclaimStorageQuotaIfNeeded() {
  if (!mongoDb) return;
  try {
    const backupsCol = mongoDb.collection('cloud_backups');
    const count = await backupsCol.countDocuments().catch(() => 0);
    if (count > 0) {
      console.log(chalk.yellow(`[MongoSync] Storage reclamation: Dropping bulky legacy snapshots from cloud_backups (${count} docs found)...`));
      await backupsCol.drop().catch(() => backupsCol.deleteMany({}));
      console.log(chalk.green.bold('[MongoSync] Successfully reclaimed ~500 MB of MongoDB Atlas storage quota! Writes unblocked.'));
    }
    await mongoDb.collection('core_cache').updateOne(
      { _id: 'global_state' },
      { $unset: { backups: '', infraSnapshots: '', warnings: '' } }
    ).catch(() => null);
  } catch (err) {
    console.warn(chalk.yellow(`[MongoSync] Storage reclamation notice: ${err.message}`));
  }
}

/**
 * Executes an atomic MongoDB write operation, automatically reclaiming storage quota
 * and retrying once if Atlas rejects the write with quota code 8000.
 */
async function withMongoQuotaRetry(label, opFn) {
  try {
    return await opFn();
  } catch (err) {
    if (isMongoQuotaError(err)) {
      console.warn(chalk.yellow(`[MongoSync] ${label} hit Atlas quota (${err?.message || err}). Reclaiming space & retrying once...`));
      await reclaimStorageQuotaIfNeeded().catch(() => null);
      return await opFn();
    }
    throw err;
  }
}

function cloneDomainValue(val, fallback) {
  if (val === undefined || val === null) return fallback;
  try {
    return structuredClone(val);
  } catch {
    return fallback;
  }
}

/**
 * Captures critical local domain states + monotonic timestamps before hydration overwrites db.cache.
 */
export function snapshotCriticalLocalDomains(cache = {}) {
  const safeCache = cache && typeof cache === 'object' ? cache : {};
  const ts = (safeCache._domainUpdatedAt && typeof safeCache._domainUpdatedAt === 'object')
    ? { ...safeCache._domainUpdatedAt }
    : {};
  return {
    domainUpdatedAt: ts,
    botOwners: cloneDomainValue(safeCache.botOwners, {}),
    tts: cloneDomainValue(safeCache.tts, { users: {}, autoTts: {}, autoVc: {} }),
    stickyMessages: cloneDomainValue(safeCache.stickyMessages, {}),
    counting: cloneDomainValue(safeCache.counting, {}),
    guilds: cloneDomainValue(safeCache.guilds, {}),
    serverStats: cloneDomainValue(safeCache.serverStats, {}),
    welcome: cloneDomainValue(safeCache.welcome, {}),
    leave: cloneDomainValue(safeCache.leave, {}),
    np: {
      npUsers: cloneDomainValue(safeCache.npUsers, {}),
      npServers: cloneDomainValue(safeCache.npServers, {}),
      npManagers: cloneDomainValue(safeCache.npManagers, []),
      npBannedUsers: cloneDomainValue(safeCache.npBannedUsers, []),
      npBannedCommands: cloneDomainValue(safeCache.npBannedCommands, []),
      npPaused: Boolean(safeCache.npPaused)
    }
  };
}

/**
 * Conflict-safe merger for critical mutable domains (`botOwners`, `tts`, `np`, `stickyMessages`, `counting`, `welcome`, `leave`).
 * Whenever local `data/db.json` carries a strictly newer `_domainUpdatedAt` timestamp than MongoDB,
 * preserves local state and returns the domain name in `domainsToPush` so cloud catches up immediately.
 */
export function resolveCriticalDomainsWithPriority(db, localSnapshot, { coreDoc = null, stickyDocs = [], npDoc = null, setupDocs = null, countingDocs = null, guildDocs = null } = {}) {
  const cache = db?.cache || {};
  const localTs = localSnapshot?.domainUpdatedAt || {};
  const remoteCoreTs = (coreDoc?._domainUpdatedAt && typeof coreDoc._domainUpdatedAt === 'object')
    ? coreDoc._domainUpdatedAt
    : {};
  const domainsToPush = new Set();

  // 1. Dynamic Bot Owners
  const localTsOwners = Number(localTs.botOwners || 0);
  const mongoTsOwners = Number(remoteCoreTs.botOwners || 0);
  if (localTsOwners > mongoTsOwners) {
    cache.botOwners = cloneDomainValue(localSnapshot.botOwners, {});
    domainsToPush.add('botOwners');
  } else if (coreDoc?.botOwners && typeof coreDoc.botOwners === 'object') {
    cache.botOwners = cloneDomainValue(coreDoc.botOwners, {});
  }

  // 2. TTS & Auto VC TTS
  const localTsTts = Number(localTs.tts || 0);
  const mongoTsTts = Number(remoteCoreTs.tts || 0);
  if (localTsTts > mongoTsTts) {
    cache.tts = cloneDomainValue(localSnapshot.tts, { users: {}, autoTts: {}, autoVc: {} });
    domainsToPush.add('tts');
  } else if (coreDoc?.tts && typeof coreDoc.tts === 'object') {
    cache.tts = cloneDomainValue(coreDoc.tts, { users: {}, autoTts: {}, autoVc: {} });
  }
  if (!cache.tts || typeof cache.tts !== 'object') cache.tts = { users: {}, autoTts: {}, autoVc: {} };
  if (!cache.tts.users) cache.tts.users = {};
  if (!cache.tts.autoTts) cache.tts.autoTts = {};
  if (!cache.tts.autoVc) cache.tts.autoVc = {};
  if (!cache.tts.accessLock || typeof cache.tts.accessLock !== 'object') {
    cache.tts.accessLock = { locked: false, updatedBy: null, updatedAt: null, reason: '', allowedUsers: [], blockedUsers: [], lockedGuilds: {} };
  }
  if (!Array.isArray(cache.tts.accessLock.allowedUsers)) cache.tts.accessLock.allowedUsers = [];
  if (!Array.isArray(cache.tts.accessLock.blockedUsers)) cache.tts.accessLock.blockedUsers = [];
  if (!cache.tts.accessLock.lockedGuilds || typeof cache.tts.accessLock.lockedGuilds !== 'object' || Array.isArray(cache.tts.accessLock.lockedGuilds)) {
    cache.tts.accessLock.lockedGuilds = {};
  }

  // 3. Sticky Messages
  const localTsSticky = Number(localTs.stickyMessages || 0);
  const mongoTsSticky = Number(remoteCoreTs.stickyMessages || 0);
  const remoteStickies = {};
  for (const doc of (stickyDocs || [])) {
    if (doc?.channels && Object.keys(doc.channels).length > 0) {
      remoteStickies[doc._id] = doc.channels;
    }
  }
  if (localTsSticky > mongoTsSticky) {
    cache.stickyMessages = cloneDomainValue(localSnapshot.stickyMessages, {});
    domainsToPush.add('stickyMessages');
  } else {
    cache.stickyMessages = remoteStickies;
  }

  // 4. No-Prefix Access & Permissions
  const localTsNp = Number(localTs.np || 0);
  const mongoTsNp = Math.max(Number(npDoc?.domainUpdatedAt || 0), Number(remoteCoreTs.np || 0));
  if (localTsNp > mongoTsNp) {
    cache.npUsers = cloneDomainValue(localSnapshot.np?.npUsers, {});
    cache.npServers = cloneDomainValue(localSnapshot.np?.npServers, {});
    cache.npManagers = cloneDomainValue(localSnapshot.np?.npManagers, []);
    cache.npBannedUsers = cloneDomainValue(localSnapshot.np?.npBannedUsers, []);
    cache.npBannedCommands = cloneDomainValue(localSnapshot.np?.npBannedCommands, []);
    cache.npPaused = Boolean(localSnapshot.np?.npPaused);
    domainsToPush.add('np');
  } else if (npDoc) {
    if (npDoc.users) cache.npUsers = npDoc.users;
    if (npDoc.servers) cache.npServers = npDoc.servers;
    if (Array.isArray(npDoc.managers)) cache.npManagers = npDoc.managers;
    if (Array.isArray(npDoc.bannedUsers)) cache.npBannedUsers = npDoc.bannedUsers;
    if (Array.isArray(npDoc.bannedCommands)) cache.npBannedCommands = npDoc.bannedCommands;
    if (typeof npDoc.paused === 'boolean') cache.npPaused = npDoc.paused;
  }

  // 4.5. Welcome & Leave Configs (per-guild timestamp resolution so editing Guild A never clobbers Guild B)
  const setupMap = new Map();
  if (Array.isArray(setupDocs)) {
    for (const doc of setupDocs) {
      if (doc?._id) setupMap.set(String(doc._id), doc);
    }
  }
  const welcGids = new Set([
    ...Object.keys(localSnapshot.welcome || {}),
    ...Object.keys(cache.welcome || {}),
    ...setupMap.keys()
  ]);
  if (!cache.welcome || typeof cache.welcome !== 'object') cache.welcome = {};
  for (const gid of welcGids) {
    const lTs = Number(localTs[`welcome:${gid}`] || 0);
    const sDoc = setupMap.get(String(gid));
    const mTs = Number(sDoc?.welcomeDomainUpdatedAt || remoteCoreTs[`welcome:${gid}`] || 0);
    if (lTs > mTs) {
      if (localSnapshot.welcome?.[gid] !== undefined) cache.welcome[gid] = cloneDomainValue(localSnapshot.welcome[gid], {});
      else delete cache.welcome[gid];
      domainsToPush.add(`welcome:${gid}`);
    } else if (sDoc && sDoc.welcome !== undefined) {
      if (sDoc.welcome) cache.welcome[gid] = sDoc.welcome;
      else delete cache.welcome[gid];
    }
  }

  const leaveGids = new Set([
    ...Object.keys(localSnapshot.leave || {}),
    ...Object.keys(cache.leave || {}),
    ...setupMap.keys()
  ]);
  if (!cache.leave || typeof cache.leave !== 'object') cache.leave = {};
  for (const gid of leaveGids) {
    const lTs = Number(localTs[`leave:${gid}`] || 0);
    const sDoc = setupMap.get(String(gid));
    const mTs = Number(sDoc?.leaveDomainUpdatedAt || remoteCoreTs[`leave:${gid}`] || 0);
    if (lTs > mTs) {
      if (localSnapshot.leave?.[gid] !== undefined) cache.leave[gid] = cloneDomainValue(localSnapshot.leave[gid], {});
      else delete cache.leave[gid];
      domainsToPush.add(`leave:${gid}`);
    } else if (sDoc && sDoc.leave !== undefined) {
      if (sDoc.leave) cache.leave[gid] = sDoc.leave;
      else delete cache.leave[gid];
    }
  }

  const serverStatsGids = new Set([
    ...Object.keys(localSnapshot.serverStats || {}),
    ...Object.keys(cache.serverStats || {}),
    ...setupMap.keys()
  ]);
  if (!cache.serverStats || typeof cache.serverStats !== 'object') cache.serverStats = {};
  for (const gid of serverStatsGids) {
    const lTs = Number(localTs[`serverStats:${gid}`] || 0);
    const sDoc = setupMap.get(String(gid));
    const mTs = Number(sDoc?.serverStatsDomainUpdatedAt || remoteCoreTs[`serverStats:${gid}`] || 0);
    if (lTs > mTs) {
      if (localSnapshot.serverStats?.[gid] !== undefined) {
        cache.serverStats[gid] = cloneDomainValue(localSnapshot.serverStats[gid], {});
      } else {
        delete cache.serverStats[gid];
      }
      domainsToPush.add(`serverStats:${gid}`);
    } else if (sDoc && sDoc.serverStats !== undefined) {
      if (sDoc.serverStats) cache.serverStats[gid] = cloneDomainValue(sDoc.serverStats, {});
      else delete cache.serverStats[gid];
    }
  }

  // Merge domain timestamp map cleanly (preserve max timestamp per domain, retiring unscoped welcome/leave)
  const mergedTs = { ...remoteCoreTs };
  delete mergedTs.welcome;
  delete mergedTs.leave;
  for (const [k, v] of Object.entries(localTs)) {
    if (k === 'welcome' || k === 'leave') continue;
    const nLocal = Number(v || 0);
    const nPrev = Number(mergedTs[k] || 0);
    mergedTs[k] = Math.max(nLocal, nPrev);
  }
  for (const [gid, sDoc] of setupMap.entries()) {
    if (sDoc?.welcomeDomainUpdatedAt) {
      mergedTs[`welcome:${gid}`] = Math.max(Number(mergedTs[`welcome:${gid}`] || 0), Number(sDoc.welcomeDomainUpdatedAt));
    }
    if (sDoc?.leaveDomainUpdatedAt) {
      mergedTs[`leave:${gid}`] = Math.max(Number(mergedTs[`leave:${gid}`] || 0), Number(sDoc.leaveDomainUpdatedAt));
    }
    if (sDoc?.serverStatsDomainUpdatedAt) {
      mergedTs[`serverStats:${gid}`] = Math.max(Number(mergedTs[`serverStats:${gid}`] || 0), Number(sDoc.serverStatsDomainUpdatedAt));
    }
  }

  // 4.6. Counting Channels & Streaks (per-guild timestamp protection so restarts never roll back counts)
  const countingMap = new Map();
  if (Array.isArray(countingDocs)) {
    for (const cDoc of countingDocs) {
      if (cDoc?._id) countingMap.set(String(cDoc._id), cDoc);
    }
  }
  const countGids = new Set([
    ...Object.keys(localSnapshot.counting || {}),
    ...Object.keys(cache.counting || {}),
    ...countingMap.keys()
  ]);
  if (!cache.counting || typeof cache.counting !== 'object') cache.counting = {};
  for (const gid of countGids) {
    const lTs = Number(localTs[`counting:${gid}`] || 0);
    const cDoc = countingMap.get(String(gid));
    const mTs = Number(cDoc?.countingDomainUpdatedAt || remoteCoreTs[`counting:${gid}`] || 0);
    if (lTs > mTs) {
      if (localSnapshot.counting?.[gid] !== undefined) {
        cache.counting[gid] = cloneDomainValue(localSnapshot.counting[gid], {});
      }
      domainsToPush.add(`counting:${gid}`);
    } else if (cDoc) {
      const cleanCountDoc = { ...cDoc };
      delete cleanCountDoc._id;
      delete cleanCountDoc.updatedAt;
      delete cleanCountDoc.countingDomainUpdatedAt;
      cache.counting[gid] = cleanCountDoc;
    }
    if (cDoc?.countingDomainUpdatedAt) {
      mergedTs[`counting:${gid}`] = Math.max(Number(mergedTs[`counting:${gid}`] || 0), Number(cDoc.countingDomainUpdatedAt));
    }
  }

  // 4.7. Guild Security Configs, Whitelists & Role Bypasses (per-guild timestamp protection so restarts never erase role whitelists)
  const guildMap = new Map();
  if (Array.isArray(guildDocs)) {
    for (const gDoc of guildDocs) {
      if (gDoc?._id) guildMap.set(String(gDoc._id), gDoc);
    }
  }
  const guildGids = new Set([
    ...Object.keys(localSnapshot.guilds || {}),
    ...Object.keys(cache.guilds || {}),
    ...guildMap.keys()
  ]);
  if (!cache.guilds || typeof cache.guilds !== 'object') cache.guilds = {};
  for (const gid of guildGids) {
    const lTs = Number(localTs[`guilds:${gid}`] || 0);
    const gDoc = guildMap.get(String(gid));
    const mTs = Number(gDoc?.guildDomainUpdatedAt || remoteCoreTs[`guilds:${gid}`] || 0);
    if (lTs > mTs) {
      if (localSnapshot.guilds?.[gid] !== undefined) {
        cache.guilds[gid] = cloneDomainValue(localSnapshot.guilds[gid], {});
      }
      domainsToPush.add(`guilds:${gid}`);
    } else if (gDoc) {
      const cleanGuildDoc = { ...gDoc };
      delete cleanGuildDoc._id;
      delete cleanGuildDoc.updatedAt;
      delete cleanGuildDoc.guildDomainUpdatedAt;
      cache.guilds[gid] = cleanGuildDoc;
    }
    if (gDoc?.guildDomainUpdatedAt) {
      mergedTs[`guilds:${gid}`] = Math.max(Number(mergedTs[`guilds:${gid}`] || 0), Number(gDoc.guildDomainUpdatedAt));
    }
  }

  if (npDoc?.domainUpdatedAt) {
    mergedTs.np = Math.max(Number(mergedTs.np || 0), Number(npDoc.domainUpdatedAt || 0));
  }
  cache._domainUpdatedAt = mergedTs;

  return domainsToPush;
}

/**
 * Hydrates local in-memory database and statsDB from MongoDB on startup or manual command.
 * If MongoDB is empty, seeds MongoDB from local files!
 */
export async function hydrateFromMongo(db, statsDB = null, options = {}) {
  const localGuildCountPre = Object.keys(db?.cache?.guilds || {}).length;
  if (localGuildCountPre > 0 && !options?.force && !isMongoWriteEnabled()) {
    lastSyncStatus = `Preserved Ptero local DB (${localGuildCountPre} guilds)`;
    return { success: false, skipped: true, reason: 'Local Ptero database already populated; skipping MongoDB overwrite' };
  }
  if (!isConnected && !(await connectMongo({ allowReadBootstrap: Boolean(options?.allowReadBootstrap) }))) {
    return { success: false, reason: 'Disconnected' };
  }

  if (!statsDB) {
    try {
      const statsMod = await import('../statsDB.js');
      statsDB = statsMod.default || statsMod;
    } catch {}
  }

  try {
    const guildsCol = mongoDb.collection('guilds');
    const countingCol = mongoDb.collection('counting');
    const setupsCol = mongoDb.collection('channel_setups');
    const ticketsCol = mongoDb.collection('tickets');
    const triggersCol = mongoDb.collection('triggers');
    const rateEditsCol = mongoDb.collection('rate_edits');
    const burnRoomsCol = mongoDb.collection('burn_rooms');
    const autoReactsCol = mongoDb.collection('auto_reacts');
    const stickyCol = mongoDb.collection('sticky_messages');
    const newsCol = mongoDb.collection('news_feeds');
    const voiceRolesCol = mongoDb.collection('voice_roles');
    const economyCol = mongoDb.collection('economy');
    const xpCol = mongoDb.collection('users_xp');
    const giveawaysCol = mongoDb.collection('giveaways');
    const reactionRolesCol = mongoDb.collection('reaction_roles');
    const moderationCol = mongoDb.collection('moderation_security');
    const entryGatesCol = mongoDb.collection('entry_gates');
    const roleplayCol = mongoDb.collection('roleplay_data');
    const serverSnapshotsCol = mongoDb.collection('server_snapshots');
    const incidentsCol = mongoDb.collection('security_incidents');
    const minigamesCol = mongoDb.collection('minigames_stats');
    const gbanCol = mongoDb.collection('global_bans');
    const bannedServersCol = mongoDb.collection('banned_servers');
    const npCol = mongoDb.collection('noprefix_access');
    const coreCol = mongoDb.collection('core_cache');
    const backupsCol = mongoDb.collection('cloud_backups');

    const mongoGuildCount = await guildsCol.countDocuments();
    const localGuildCount = Object.keys(db.cache.guilds || {}).length;

    console.log(chalk.cyan(`[MongoSync] Cloud database audit: MongoDB has ${mongoGuildCount} guilds, Local has ${localGuildCount} guilds.`));

    // Case 1: MongoDB has data -> Hydrate local in-memory cache from cloud!
    if (mongoGuildCount > 0) {
      console.log(chalk.yellow(`[MongoSync] Hydrating all guilds, counting, setups, tickets, rates, and triggers from MongoDB Cloud...`));

      // Capture critical mutable domain timestamps BEFORE overwriting from MongoDB
      const localSnapshot = snapshotCriticalLocalDomains(db.cache);

      // 1. Hydrate Core / Global configs (critical timestamped domains resolved via resolveCriticalDomainsWithPriority below)
      const coreDoc = await coreCol.findOne({ _id: 'global_state' });
      if (coreDoc) {
        for (const [key, val] of Object.entries(coreDoc)) {
          if (['_id', 'updatedAt', '_domainUpdatedAt', 'botOwners', 'tts', 'backups', 'infraSnapshots', 'warnings'].includes(key)) continue;
          db.cache[key] = val;
        }
      }

      // 2. Hydrate Guilds (including mediaChannelId, quoteChannelId, rateChannelId, autoReacts)
      const allGuildDocs = await guildsCol.find({}).toArray();
      db.cache.guilds = db.cache.guilds || {};
      for (const doc of allGuildDocs) {
        const gid = doc._id;
        const cleanDoc = { ...doc };
        delete cleanDoc._id;
        delete cleanDoc.updatedAt;
        delete cleanDoc.guildDomainUpdatedAt;
        db.cache.guilds[gid] = cleanDoc;
      }

      // 3. Hydrate Counting Channels & Streaks
      const allCountingDocs = await countingCol.find({}).toArray();
      db.cache.counting = db.cache.counting || {};
      for (const doc of allCountingDocs) {
        const gid = doc._id;
        const cleanDoc = { ...doc };
        delete cleanDoc._id;
        delete cleanDoc.updatedAt;
        db.cache.counting[gid] = cleanDoc;
      }

      // 4. Hydrate Channel Setups (welcome, leave, jtc, serverStats, tickets, verification, etc.)
      const allSetupDocs = await setupsCol.find({}).toArray();
      for (const doc of allSetupDocs) {
        const gid = doc._id;
        if (doc.welcome) db.cache.welcome[gid] = doc.welcome;
        if (doc.leave) db.cache.leave[gid] = doc.leave;
        if (doc.jtc) db.cache.jtc[gid] = doc.jtc;
        if (doc.serverStats) db.cache.serverStats[gid] = doc.serverStats;
        if (doc.tickets) db.cache.tickets[gid] = doc.tickets;
        if (doc.verification) db.cache.verification[gid] = doc.verification;
        if (doc.birthdays) db.cache.birthdays[gid] = doc.birthdays;
        if (doc.apps) db.cache.apps[gid] = doc.apps;
        // Note: stickyMessages is hydrated authoritatively from sticky_messages in step 10 below
        // so stale setup snapshots cannot resurrect freshly unset stickies across restarts.
        if (doc.triggers) db.cache.triggers[gid] = doc.triggers;

        // Ensure guildConfig bindings are also synced
        if (db.cache.guilds?.[gid]) {
          if (doc.rateChannelId) {
            db.cache.guilds[gid].rateChannelId = doc.rateChannelId;
            db.cache.rateChannels[gid] = doc.rateChannelId;
          }
          if (doc.mediaChannelId) db.cache.guilds[gid].mediaChannelId = doc.mediaChannelId;
          if (doc.quoteChannelId) db.cache.guilds[gid].quoteChannelId = doc.quoteChannelId;
          if (doc.voiceRoleId) db.cache.guilds[gid].voiceRoleId = doc.voiceRoleId;
          if (doc.autoReacts) db.cache.guilds[gid].autoReacts = doc.autoReacts;
          if (typeof doc.autoMediaAll === 'boolean') db.cache.guilds[gid].autoMediaAll = doc.autoMediaAll;
        }
      }

      // 5. Hydrate Dedicated Tickets collection
      const allTicketDocs = await ticketsCol.find({}).toArray();
      db.cache.tickets = db.cache.tickets || {};
      for (const doc of allTicketDocs) {
        const gid = doc._id;
        const cleanDoc = { ...doc };
        delete cleanDoc._id;
        delete cleanDoc.updatedAt;
        db.cache.tickets[gid] = cleanDoc;
      }

      // 6. Hydrate Dedicated Triggers & Autoresponders
      const allTriggerDocs = await triggersCol.find({}).toArray();
      db.cache.triggers = db.cache.triggers || {};
      for (const doc of allTriggerDocs) {
        if (doc._id === 'global_triggers') {
          db.cache.globalTriggers = doc.triggers || [];
        } else {
          db.cache.triggers[doc._id] = doc.triggers || [];
        }
      }

      // 7. Hydrate Dedicated Rate Channels & Edit Ratings
      const allRateDocs = await rateEditsCol.find({}).toArray();
      db.cache.rateChannels = db.cache.rateChannels || {};
      db.cache.editRatings = db.cache.editRatings || {};
      for (const doc of allRateDocs) {
        if (doc._id === 'rate_channels') {
          db.cache.rateChannels = { ...db.cache.rateChannels, ...(doc.channels || {}) };
        } else {
          const msgId = doc._id;
          const cleanDoc = { ...doc };
          delete cleanDoc._id;
          delete cleanDoc.updatedAt;
          db.cache.editRatings[msgId] = cleanDoc;
        }
      }

      // 8. Hydrate Dedicated Burn Rooms (!burn)
      const now = Date.now();
      const allBurnDocs = await burnRoomsCol.find({}).toArray();
      db.cache.burnRooms = db.cache.burnRooms || {};
      for (const doc of allBurnDocs) {
        if (doc._id === 'active_burn_rooms') {
          for (const [cid, room] of Object.entries(doc.rooms || {})) {
            if (room && (!room.expiresAt || room.expiresAt > now)) {
              db.cache.burnRooms[cid] = room;
            }
          }
        } else {
          const cid = doc._id;
          const cleanDoc = { ...doc };
          delete cleanDoc._id;
          delete cleanDoc.updatedAt;
          if (cleanDoc.expiresAt && cleanDoc.expiresAt > now) {
            db.cache.burnRooms[cid] = cleanDoc;
          }
        }
      }

      // 9. Hydrate Dedicated Auto-Reacts
      const allAutoReactDocs = await autoReactsCol.find({}).toArray();
      for (const doc of allAutoReactDocs) {
        const gid = doc._id;
        if (db.cache.guilds?.[gid] && doc.reacts) {
          db.cache.guilds[gid].autoReacts = doc.reacts;
        }
      }

      // 10. Fetch Dedicated Sticky Messages (conflict resolution runs cleanly after fetching NP too)
      const allStickyDocs = await stickyCol.find({}).toArray();

      // 11. Hydrate Dedicated News Feeds (!news)
      const allNewsDocs = await newsCol.find({}).toArray();
      db.cache.newsFeeds = db.cache.newsFeeds || {};
      for (const doc of allNewsDocs) {
        const gid = doc._id;
        db.cache.newsFeeds[gid] = {
          channelId: doc.channelId || null,
          roleId: doc.roleId || null,
          feeds: Array.isArray(doc.feeds) ? doc.feeds : [],
          lastGuids: Array.isArray(doc.lastGuids) ? doc.lastGuids : []
        };
      }

      // 12. Hydrate Dedicated In-Voice Roles (!voicerole)
      const allVoiceRoleDocs = await voiceRolesCol.find({}).toArray();
      for (const doc of allVoiceRoleDocs) {
        const gid = doc._id;
        if (db.cache.guilds?.[gid] && doc.roleId) {
          db.cache.guilds[gid].voiceRoleId = doc.roleId;
        }
      }

      // 13. Hydrate Dedicated Economy & Shop Items
      const allEconomyDocs = await economyCol.find({}).toArray();
      db.cache.economy = db.cache.economy || {};
      db.cache.shopItems = db.cache.shopItems || {};
      for (const doc of allEconomyDocs) {
        const gid = doc._id;
        if (doc.users) db.cache.economy[gid] = doc.users;
        if (Array.isArray(doc.shopItems)) db.cache.shopItems[gid] = doc.shopItems;
      }

      // 14. Hydrate Dedicated Users XP & Systems
      const allXpDocs = await xpCol.find({}).toArray();
      db.cache.usersXp = db.cache.usersXp || {};
      db.cache.xpSystems = db.cache.xpSystems || {};
      for (const doc of allXpDocs) {
        const gid = doc._id;
        if (doc.system) db.cache.xpSystems[gid] = doc.system;
        if (doc.users) db.cache.usersXp[gid] = doc.users;
      }

      // 15. Hydrate Dedicated Giveaways
      const allGiveawayDocs = await giveawaysCol.find({}).toArray();
      db.cache.giveaways = db.cache.giveaways || {};
      for (const doc of allGiveawayDocs) {
        const mid = doc._id;
        const cleanDoc = { ...doc };
        delete cleanDoc._id;
        delete cleanDoc.updatedAt;
        db.cache.giveaways[mid] = cleanDoc;
      }

      // 16. Hydrate Dedicated Reaction Roles
      const allReactionRoleDocs = await reactionRolesCol.find({}).toArray();
      db.cache.reactionRoles = db.cache.reactionRoles || {};
      for (const doc of allReactionRoleDocs) {
        const mid = doc._id;
        const cleanDoc = { ...doc };
        delete cleanDoc._id;
        delete cleanDoc.updatedAt;
        db.cache.reactionRoles[mid] = cleanDoc;
      }

      // 17. Hydrate Dedicated Moderation & Security State
      const allModDocs = await moderationCol.find({}).toArray();
      db.cache.warnings = db.cache.warnings || {};
      db.cache.quarantines = db.cache.quarantines || {};
      db.cache.tempBans = db.cache.tempBans || {};
      db.cache.exploitTaints = db.cache.exploitTaints || {};
      db.cache.extraOwners = db.cache.extraOwners || {};
      db.cache.botWhitelist = db.cache.botWhitelist || {};
      db.cache.moveProtection = db.cache.moveProtection || {};
      db.cache.vcProtection = db.cache.vcProtection || {};
      for (const doc of allModDocs) {
        const gid = doc._id;
        if (doc.warnings) db.cache.warnings[gid] = doc.warnings;
        if (doc.quarantines) db.cache.quarantines[gid] = doc.quarantines;
        if (doc.tempBans) db.cache.tempBans[gid] = doc.tempBans;
        if (doc.exploitTaints) db.cache.exploitTaints[gid] = doc.exploitTaints;
        if (doc.extraOwners) db.cache.extraOwners[gid] = doc.extraOwners;
        if (doc.botWhitelist) db.cache.botWhitelist[gid] = doc.botWhitelist;
        if (doc.moveProtection) db.cache.moveProtection[gid] = doc.moveProtection;
        if (doc.vcProtection) db.cache.vcProtection[gid] = doc.vcProtection;
      }

      // 18. Hydrate Dedicated Server Entry Application Gates
      const allEntryDocs = await entryGatesCol.find({}).toArray();
      db.cache.entryConfigs = db.cache.entryConfigs || {};
      db.cache.entryPending = db.cache.entryPending || {};
      for (const doc of allEntryDocs) {
        const gid = doc._id;
        if (doc.config) db.cache.entryConfigs[gid] = doc.config;
        if (doc.pending) db.cache.entryPending[gid] = doc.pending;
      }

      // 19. Hydrate Dedicated Roleplay & Marriages
      const allRpDocs = await roleplayCol.find({}).toArray();
      db.cache.roleplay = db.cache.roleplay || {};
      db.cache.roleplayUsers = db.cache.roleplayUsers || {};
      db.cache.roleplayMarriages = db.cache.roleplayMarriages || {};
      for (const doc of allRpDocs) {
        if (doc._id === 'global_family') {
          db.cache.family = doc.family || {};
        } else {
          const gid = doc._id;
          if (doc.roleplay) db.cache.roleplay[gid] = doc.roleplay;
          if (doc.users) db.cache.roleplayUsers[gid] = doc.users;
          if (doc.marriages) db.cache.roleplayMarriages[gid] = doc.marriages;
        }
      }

      // 20. Hydrate Dedicated Server Snapshots & Time Machine
      const allSnapshotDocs = await serverSnapshotsCol.find({}).toArray();
      db.cache.serverSnapshots = db.cache.serverSnapshots || {};
      db.cache.timeMachineSnapshots = db.cache.timeMachineSnapshots || {};
      for (const doc of allSnapshotDocs) {
        const gid = doc._id;
        if (Array.isArray(doc.snapshots)) db.cache.serverSnapshots[gid] = doc.snapshots;
        if (Array.isArray(doc.timeMachine)) db.cache.timeMachineSnapshots[gid] = doc.timeMachine;
      }

      // 21. Hydrate Dedicated Anti-Nuke Incident Reports & Telemetry
      const allIncidentDocs = await incidentsCol.find({}).toArray();
      db.cache.incidentReports = db.cache.incidentReports || {};
      db.cache.securityLiveRecords = db.cache.securityLiveRecords || {};
      db.cache.nukeSignatures = db.cache.nukeSignatures || {};
      for (const doc of allIncidentDocs) {
        const gid = doc._id;
        if (Array.isArray(doc.reports)) db.cache.incidentReports[gid] = doc.reports;
        if (Array.isArray(doc.liveRecords)) db.cache.securityLiveRecords[gid] = doc.liveRecords;
        if (Array.isArray(doc.nukeSignatures)) db.cache.nukeSignatures[gid] = doc.nukeSignatures;
      }

      // 22. Hydrate Dedicated Minigames & Arcade Stats
      const minigameDoc = await minigamesCol.findOne({ _id: 'global_minigames' });
      if (minigameDoc) {
        if (minigameDoc.minigames) db.cache.minigamesStats = minigameDoc.minigames;
        if (minigameDoc.arcade) db.cache.arcadeStats = minigameDoc.arcade;
        if (minigameDoc.chess) db.cache.chessStats = minigameDoc.chess;
      }

      // 23. Hydrate Dedicated Global Bans (GBan / Bot Blacklist)
      const allGbanDocs = await gbanCol.find({}).toArray();
      db.cache.botBlacklist = db.cache.botBlacklist || [];
      db.cache.botBlacklistData = db.cache.botBlacklistData || {};
      for (const doc of allGbanDocs) {
        const uid = doc._id;
        if (!db.cache.botBlacklist.includes(uid)) {
          db.cache.botBlacklist.push(uid);
        }
        db.cache.botBlacklistData[uid] = {
          userId: uid,
          reason: doc.reason || 'Violation of Athena Bot Rules & Security Protocols',
          timestamp: doc.timestamp || new Date().toISOString()
        };
      }

      // 24. Hydrate Dedicated Banned Servers (banserver)
      const allBannedServerDocs = await bannedServersCol.find({}).toArray();
      db.cache.bannedServers = db.cache.bannedServers || [];
      for (const doc of allBannedServerDocs) {
        const gid = doc._id;
        if (!db.cache.bannedServers.includes(gid)) {
          db.cache.bannedServers.push(gid);
        }
      }

      // 25. Fetch Dedicated No-Prefix Access & Resolve Critical Domains with Local-vs-Cloud Timestamp Priority
      const npDoc = await npCol.findOne({ _id: 'global_noprefix' });
      const domainsToPush = resolveCriticalDomainsWithPriority(db, localSnapshot, {
        coreDoc,
        stickyDocs: allStickyDocs,
        npDoc,
        setupDocs: allSetupDocs,
        countingDocs: allCountingDocs,
        guildDocs: allGuildDocs
      });

      // 26. Fail-Safe Recovery from Latest Cloud Backup Snapshot if any non-critical essential cache is missing
      const PROTECTED_DOMAIN_KEYS = new Set([
        'botOwners', 'stickyMessages', 'tts', 'counting', 'guilds', 'serverStats', 'welcome', 'leave', '_domainUpdatedAt',
        'npUsers', 'npServers', 'npManagers', 'npBannedUsers', 'npBannedCommands', 'npPaused',
        'backups', 'infraSnapshots', 'warnings'
      ]);
      const latestBackup = await backupsCol.find().sort({ timestamp: -1 }).limit(1).toArray();
      if (latestBackup.length > 0 && latestBackup[0].data) {
        const bData = latestBackup[0].data;
        for (const [k, v] of Object.entries(bData)) {
          if (PROTECTED_DOMAIN_KEYS.has(k)) continue;
          if (!db.cache[k] || (typeof db.cache[k] === 'object' && Object.keys(db.cache[k]).length === 0 && Object.keys(v || {}).length > 0)) {
            db.cache[k] = v;
          }
        }
      }

      // 13. Hydrate SQLite stats.db if available
      let statsResult = { userStats: 0, channelStats: 0, invites: 0, joins: 0 };
      if (statsDB && typeof statsDB.getDatabaseInstance === 'function') {
        try {
          statsResult = await hydrateStatsFromMongo(statsDB);
        } catch {}
      }

      // Flush hydrated cache cleanly without double-serializing or re-reading entire DB from disk
      if (typeof db.flushSync === 'function') {
        db.flushSync();
      } else {
        try { fs.writeFileSync(DB_FILE, JSON.stringify(db.cache), 'utf8'); } catch {}
      }
      if (typeof db.rebuildFastLookups === 'function') {
        db.rebuildFastLookups();
      }

      // Push any newer local domain mutations back up to MongoDB immediately only if MongoDB writes are explicitly opted in
      if (domainsToPush.size > 0 && isMongoWriteEnabled()) {
        console.log(chalk.yellow(`[MongoSync] Preserved newer local state for [${Array.from(domainsToPush).join(', ')}]; syncing upward to MongoDB...`));
        if (domainsToPush.has('botOwners')) await syncBotOwnersToMongoNow(db).catch(() => false);
        if (domainsToPush.has('tts')) await syncTtsToMongoNow(db).catch(() => false);
        if (domainsToPush.has('np')) await syncNpToMongoNow(db).catch(() => false);
        if (domainsToPush.has('stickyMessages')) {
          const stickyGuildIds = new Set([
            ...Object.keys(localSnapshot.stickyMessages || {}),
            ...(allStickyDocs || []).map((d) => String(d._id))
          ]);
          for (const gid of stickyGuildIds) {
            await syncStickyToMongoNow(db, gid).catch(() => false);
          }
        }
        const wlGuildIds = new Set();
        const countingGuildIds = new Set();
        const guildCfgIds = new Set();
        const serverStatsGuildIds = new Set();
        for (const dKey of domainsToPush) {
          if (dKey.startsWith('welcome:')) wlGuildIds.add(dKey.slice(8));
          if (dKey.startsWith('leave:')) wlGuildIds.add(dKey.slice(6));
          if (dKey.startsWith('counting:')) countingGuildIds.add(dKey.slice(9));
          if (dKey.startsWith('guilds:')) guildCfgIds.add(dKey.slice(7));
          if (dKey.startsWith('serverStats:')) serverStatsGuildIds.add(dKey.slice(12));
        }
        for (const gid of wlGuildIds) {
          await syncWelcomeLeaveToMongoNow(db, gid).catch(() => false);
        }
        for (const gid of countingGuildIds) {
          await syncCountingToMongoNow(db, gid).catch(() => false);
        }
        for (const gid of guildCfgIds) {
          await syncGuildConfigToMongoNow(db, gid).catch(() => false);
        }
        for (const gid of serverStatsGuildIds) {
          await syncServerStatsToMongoNow(db, gid).catch(() => false);
        }
      }

      // Update sync statistics
      syncStats.guilds = allGuildDocs.length;
      syncStats.counting = allCountingDocs.length;
      syncStats.setups = allSetupDocs.length;
      syncStats.tickets = allTicketDocs.length;
      syncStats.triggers = allTriggerDocs.length;
      syncStats.rateChannels = Object.keys(db.cache.rateChannels || {}).length;
      syncStats.editRatings = Object.keys(db.cache.editRatings || {}).length;
      syncStats.burnRooms = Object.keys(db.cache.burnRooms || {}).length;
      syncStats.mediaChannels = Object.values(db.cache.guilds || {}).filter(g => g.mediaChannelId).length;
      syncStats.quoteChannels = Object.values(db.cache.guilds || {}).filter(g => g.quoteChannelId).length;
      syncStats.autoReacts = Object.values(db.cache.guilds || {}).filter(g => g.autoReacts && Object.keys(g.autoReacts).length > 0).length;
      syncStats.stickyMessages = Object.keys(db.cache.stickyMessages || {}).length;
      syncStats.newsFeeds = allNewsDocs.length;
      syncStats.voiceRoles = Object.values(db.cache.guilds || {}).filter(g => g.voiceRoleId).length;
      syncStats.economy = allEconomyDocs.length;
      syncStats.xp = allXpDocs.length;
      syncStats.giveaways = allGiveawayDocs.length;
      syncStats.reactionRoles = allReactionRoleDocs.length;
      syncStats.moderation = allModDocs.length;
      syncStats.entryGates = allEntryDocs.length;
      syncStats.roleplay = allRpDocs.length;
      syncStats.snapshots = allSnapshotDocs.length;
      syncStats.incidents = allIncidentDocs.length;
      syncStats.globalBans = allGbanDocs.length;
      syncStats.bannedServers = allBannedServerDocs.length;
      syncStats.userStats = statsResult?.userStats || syncStats.userStats || 0;
      syncStats.channelStats = statsResult?.channelStats || syncStats.channelStats || 0;
      syncStats.invites = statsResult?.invites || syncStats.invites || 0;
      syncStats.joins = statsResult?.joins || syncStats.joins || 0;

      lastSyncTimestamp = Date.now();
      lastSyncStatus = `Hydrated (${allGuildDocs.length} guilds from MongoDB)`;

      console.log(chalk.green.bold(`[MongoSync] HYDRATION COMPLETE: Loaded ${allGuildDocs.length} guilds, ${allCountingDocs.length} counting channels, tickets, rates, and all server setups from MongoDB Cloud!`));
      return { 
        success: true, 
        guildCount: allGuildDocs.length, 
        countingCount: allCountingDocs.length,
        ticketCount: allTicketDocs.length,
        newsFeeds: allNewsDocs.length,
        newsFeedsCount: allNewsDocs.length,
        voiceRoles: syncStats.voiceRoles,
        userStats: statsResult?.userStats || 0,
        channelStats: statsResult?.channelStats || 0,
        invites: statsResult?.invites || 0,
        joins: statsResult?.joins || 0,
        source: 'mongodb' 
      };
    }

    // Case 2: MongoDB is empty, but Local has live data -> Perform Initial Cloud Seed ONLY if writes enabled
    if (mongoGuildCount === 0 && localGuildCount > 0) {
      if (!isMongoWriteEnabled()) {
        return { success: true, skipped: true, guildCount: localGuildCount };
      }
      console.log(chalk.yellow.bold(`[MongoSync] MongoDB is empty. Seeding MongoDB with ${localGuildCount} guilds from local storage...`));
      await pushToMongo(db, statsDB, 'Initial Cloud Seed');
      return { success: true, seeded: true, guildCount: localGuildCount };
    }

    return { success: true, empty: true };
  } catch (err) {
    console.error(chalk.red('[MongoSync] Hydration error:'), err);
    return { success: false, error: err.message };
  }
}

/**
 * Pushes entire in-memory database and SQLite stats up to MongoDB.
 * Disabled by default unless ENABLE_MONGO_SYNC=true to prevent saving into quota-limited storage.
 */
export async function pushToMongo(db, statsDB = null, reason = 'Routine Sync') {
  if (!isMongoWriteEnabled()) return { success: false, skipped: true, reason: 'MongoDB writes disabled' };
  if (!isConnected && !(await connectMongo())) return { success: false, reason: 'Disconnected' };
  if (isSyncing) {
    hasPendingMongoSync = true;
    pendingSyncDb = db || pendingSyncDb;
    pendingSyncStatsDb = statsDB || pendingSyncStatsDb;
    return { success: false, reason: 'Sync in progress' };
  }

  hasPendingMongoSync = false;

  if (!statsDB) {
    try {
      const statsMod = await import('../statsDB.js');
      statsDB = statsMod.default || statsMod;
    } catch {}
  }

  isSyncing = true;
  try {
    const timestamp = new Date();
    const guildsCol = mongoDb.collection('guilds');
    const countingCol = mongoDb.collection('counting');
    const setupsCol = mongoDb.collection('channel_setups');
    const ticketsCol = mongoDb.collection('tickets');
    const triggersCol = mongoDb.collection('triggers');
    const rateEditsCol = mongoDb.collection('rate_edits');
    const burnRoomsCol = mongoDb.collection('burn_rooms');
    const autoReactsCol = mongoDb.collection('auto_reacts');
    const stickyCol = mongoDb.collection('sticky_messages');
    const newsCol = mongoDb.collection('news_feeds');
    const voiceRolesCol = mongoDb.collection('voice_roles');
    const economyCol = mongoDb.collection('economy');
    const xpCol = mongoDb.collection('users_xp');
    const giveawaysCol = mongoDb.collection('giveaways');
    const reactionRolesCol = mongoDb.collection('reaction_roles');
    const moderationCol = mongoDb.collection('moderation_security');
    const entryGatesCol = mongoDb.collection('entry_gates');
    const roleplayCol = mongoDb.collection('roleplay_data');
    const serverSnapshotsCol = mongoDb.collection('server_snapshots');
    const incidentsCol = mongoDb.collection('security_incidents');
    const minigamesCol = mongoDb.collection('minigames_stats');
    const gbanCol = mongoDb.collection('global_bans');
    const bannedServersCol = mongoDb.collection('banned_servers');
    const npCol = mongoDb.collection('noprefix_access');
    const coreCol = mongoDb.collection('core_cache');
    const backupsCol = mongoDb.collection('cloud_backups');

    const cache = db.cache || {};

    // 0. Bidirectional Timestamp Guard: Never let stale local RAM (periodic sync or pre-exit flush)
    // overwrite newer remote critical-domain updates stored in MongoDB.
    const remoteMeta = await coreCol.findOne(
      { _id: 'global_state' },
      { projection: { _domainUpdatedAt: 1, botOwners: 1, tts: 1 } }
    ).catch(() => null);
    const remoteTs = (remoteMeta?._domainUpdatedAt && typeof remoteMeta._domainUpdatedAt === 'object')
      ? remoteMeta._domainUpdatedAt
      : {};
    const localTs = (cache._domainUpdatedAt && typeof cache._domainUpdatedAt === 'object')
      ? cache._domainUpdatedAt
      : {};

    const adoptedDomains = [];
    if (Number(remoteTs.botOwners || 0) > Number(localTs.botOwners || 0)) {
      if (remoteMeta?.botOwners && typeof remoteMeta.botOwners === 'object') {
        cache.botOwners = remoteMeta.botOwners;
        adoptedDomains.push('botOwners');
      }
    }
    if (Number(remoteTs.tts || 0) > Number(localTs.tts || 0)) {
      if (remoteMeta?.tts && typeof remoteMeta.tts === 'object') {
        cache.tts = remoteMeta.tts;
        adoptedDomains.push('tts');
      }
    }
    if (Number(remoteTs.np || 0) > Number(localTs.np || 0)) {
      const npRemote = await npCol.findOne({ _id: 'global_noprefix' }).catch(() => null);
      if (npRemote) {
        if (npRemote.users) cache.npUsers = npRemote.users;
        if (npRemote.servers) cache.npServers = npRemote.servers;
        if (Array.isArray(npRemote.managers)) cache.npManagers = npRemote.managers;
        if (Array.isArray(npRemote.bannedUsers)) cache.npBannedUsers = npRemote.bannedUsers;
        if (Array.isArray(npRemote.bannedCommands)) cache.npBannedCommands = npRemote.bannedCommands;
        if (typeof npRemote.paused === 'boolean') cache.npPaused = npRemote.paused;
        adoptedDomains.push('np');
      }
    }
    if (Number(remoteTs.stickyMessages || 0) > Number(localTs.stickyMessages || 0)) {
      const remoteStickies = await stickyCol.find({}).toArray().catch(() => null);
      if (Array.isArray(remoteStickies)) {
        cache.stickyMessages = {};
        for (const doc of remoteStickies) {
          if (doc?.channels && Object.keys(doc.channels).length > 0) {
            cache.stickyMessages[doc._id] = doc.channels;
          }
        }
        adoptedDomains.push('stickyMessages');
      }
    }
    // Per-guild welcome/leave/serverStats adoption: never let updating Guild A overwrite a newer Guild B in Mongo
    const remoteSetups = await setupsCol.find(
      {},
      { projection: { welcome: 1, leave: 1, serverStats: 1, welcomeDomainUpdatedAt: 1, leaveDomainUpdatedAt: 1, serverStatsDomainUpdatedAt: 1 } }
    ).toArray().catch(() => null);
    if (Array.isArray(remoteSetups)) {
      if (!cache.welcome || typeof cache.welcome !== 'object') cache.welcome = {};
      if (!cache.leave || typeof cache.leave !== 'object') cache.leave = {};
      if (!cache.serverStats || typeof cache.serverStats !== 'object') cache.serverStats = {};
      for (const s of remoteSetups) {
        const gid = String(s._id);
        const rWelcTs = Number(s.welcomeDomainUpdatedAt || remoteTs[`welcome:${gid}`] || 0);
        const lWelcTs = Number(localTs[`welcome:${gid}`] || 0);
        if (rWelcTs > lWelcTs) {
          if (s.welcome) cache.welcome[gid] = s.welcome;
          else delete cache.welcome[gid];
          adoptedDomains.push(`welcome:${gid}`);
          remoteTs[`welcome:${gid}`] = rWelcTs;
        }
        const rLeaveTs = Number(s.leaveDomainUpdatedAt || remoteTs[`leave:${gid}`] || 0);
        const lLeaveTs = Number(localTs[`leave:${gid}`] || 0);
        if (rLeaveTs > lLeaveTs) {
          if (s.leave) cache.leave[gid] = s.leave;
          else delete cache.leave[gid];
          adoptedDomains.push(`leave:${gid}`);
          remoteTs[`leave:${gid}`] = rLeaveTs;
        }
        const rStatsTs = Number(s.serverStatsDomainUpdatedAt || remoteTs[`serverStats:${gid}`] || 0);
        const lStatsTs = Number(localTs[`serverStats:${gid}`] || 0);
        if (rStatsTs > lStatsTs) {
          if (s.serverStats) cache.serverStats[gid] = s.serverStats;
          else delete cache.serverStats[gid];
          adoptedDomains.push(`serverStats:${gid}`);
          remoteTs[`serverStats:${gid}`] = rStatsTs;
        }
      }
    }
    // Per-guild counting adoption: never let stale container counting cache revert newer cloud counts
    const remoteCounting = await countingCol.find({}).toArray().catch(() => null);
    if (Array.isArray(remoteCounting)) {
      if (!cache.counting || typeof cache.counting !== 'object') cache.counting = {};
      for (const cDoc of remoteCounting) {
        const gid = String(cDoc._id);
        const rCountTs = Number(cDoc.countingDomainUpdatedAt || remoteTs[`counting:${gid}`] || 0);
        const lCountTs = Number(localTs[`counting:${gid}`] || 0);
        if (rCountTs > lCountTs) {
          const cleanCountDoc = { ...cDoc };
          delete cleanCountDoc._id;
          delete cleanCountDoc.updatedAt;
          delete cleanCountDoc.countingDomainUpdatedAt;
          cache.counting[gid] = cleanCountDoc;
          adoptedDomains.push(`counting:${gid}`);
          remoteTs[`counting:${gid}`] = rCountTs;
        }
      }
    }
    // Per-guild config/whitelist adoption: never let stale container guilds cache erase newer whitelisted roles or bypasses
    const remoteGuildMeta = await guildsCol.find({}, { projection: { guildDomainUpdatedAt: 1 } }).toArray().catch(() => null);
    if (Array.isArray(remoteGuildMeta)) {
      const newerGuildIds = [];
      for (const gMeta of remoteGuildMeta) {
        const gid = String(gMeta._id);
        const rGuildTs = Number(gMeta.guildDomainUpdatedAt || remoteTs[`guilds:${gid}`] || 0);
        const lGuildTs = Number(localTs[`guilds:${gid}`] || 0);
        if (rGuildTs > lGuildTs) {
          newerGuildIds.push(gid);
          remoteTs[`guilds:${gid}`] = rGuildTs;
        }
      }
      if (newerGuildIds.length > 0) {
        const newerGuildDocs = await guildsCol.find({ _id: { $in: newerGuildIds } }).toArray().catch(() => null);
        if (Array.isArray(newerGuildDocs)) {
          if (!cache.guilds || typeof cache.guilds !== 'object') cache.guilds = {};
          for (const gDoc of newerGuildDocs) {
            const gid = String(gDoc._id);
            const cleanGuildDoc = { ...gDoc };
            delete cleanGuildDoc._id;
            delete cleanGuildDoc.updatedAt;
            delete cleanGuildDoc.guildDomainUpdatedAt;
            cache.guilds[gid] = cleanGuildDoc;
            db._whitelistIndex?.delete?.(gid);
            adoptedDomains.push(`guilds:${gid}`);
          }
        }
      }
    }
    if (adoptedDomains.length > 0) {
      const mergedTs = { ...localTs };
      delete mergedTs.welcome;
      delete mergedTs.leave;
      for (const d of adoptedDomains) {
        mergedTs[d] = Math.max(Number(mergedTs[d] || 0), Number(remoteTs[d] || 0));
      }
      cache._domainUpdatedAt = mergedTs;
      try { fs.writeFileSync(DB_FILE, JSON.stringify(cache), 'utf8'); } catch {}
      console.log(chalk.cyan(`[MongoSync] pushToMongo adopted newer cloud state for [${adoptedDomains.join(', ')}] instead of overwriting.`));
    } else if (cache._domainUpdatedAt && ('welcome' in cache._domainUpdatedAt || 'leave' in cache._domainUpdatedAt)) {
      delete cache._domainUpdatedAt.welcome;
      delete cache._domainUpdatedAt.leave;
    }

    // 1. Sync Core / Global Configs
    const EXCLUDED_CORE_KEYS = new Set([
      'guilds', 'counting', 'welcome', 'leave', 'jtc', 'serverStats', 'tickets', 
      'verification', 'birthdays', 'triggers', 'globalTriggers', 'rateChannels', 
      'editRatings', 'burnRooms', 'stickyMessages', 'newsFeeds', 'economy', 'shopItems',
      'usersXp', 'xpSystems', 'giveaways', 'reactionRoles', 'warnings', 'quarantines',
      'tempBans', 'exploitTaints', 'extraOwners', 'botWhitelist', 'moveProtection',
      'vcProtection', 'entryConfigs', 'entryPending', 'roleplay', 'roleplayUsers',
      'roleplayMarriages', 'family', 'serverSnapshots', 'timeMachineSnapshots',
      'incidentReports', 'securityLiveRecords', 'nukeSignatures', 'minigamesStats',
      'arcadeStats', 'chessStats', 'botBlacklist', 'botBlacklistData', 'bannedServers',
      'npUsers', 'npServers', 'npManagers', 'npBannedUsers', 'npBannedCommands', 'npPaused',
      'backups', 'infraSnapshots'
    ]);
    const globalPayload = { _id: 'global_state', updatedAt: timestamp };
    for (const [key, val] of Object.entries(cache)) {
      if (EXCLUDED_CORE_KEYS.has(key)) continue;
      globalPayload[key] = val;
    }
    await withMongoQuotaRetry('pushToMongo.core_cache', () =>
      coreCol.updateOne(
        { _id: 'global_state' },
        {
          $set: globalPayload,
          $unset: { backups: '', infraSnapshots: '', warnings: '' }
        },
        { upsert: true }
      )
    );

    // 2. Bulk Sync Guilds (Preserves antinuke, whitelist, extraOwners, mediaChannelId, quoteChannelId, rateChannelId, autoReacts, etc.)
    const guildEntries = Object.entries(cache.guilds || {});
    if (guildEntries.length > 0) {
      const guildOps = guildEntries.map(([gid, config]) => ({
        updateOne: {
          filter: { _id: String(gid) },
          update: {
            $set: {
              ...config,
              guildDomainUpdatedAt: Number(cache._domainUpdatedAt?.[`guilds:${gid}`] || 0),
              updatedAt: timestamp
            }
          },
          upsert: true
        }
      }));
      await guildsCol.bulkWrite(guildOps, { ordered: false });
    }

    // 3. Bulk Sync Counting Configurations & Streaks
    const countingEntries = Object.entries(cache.counting || {});
    if (countingEntries.length > 0) {
      const countingOps = countingEntries.map(([gid, config]) => ({
        updateOne: {
          filter: { _id: String(gid) },
          update: {
            $set: {
              ...config,
              countingDomainUpdatedAt: Number(cache._domainUpdatedAt?.[`counting:${gid}`] || 0),
              updatedAt: timestamp
            }
          },
          upsert: true
        }
      }));
      await countingCol.bulkWrite(countingOps, { ordered: false });
    }

    // 4. Bulk Sync Channel Setups (Welcome, Leave, JTC, Stats, Tickets, Verification, Media, Quote, Rate, AutoReact)
    const allSetupGuildIds = new Set([
      ...Object.keys(cache.guilds || {}),
      ...Object.keys(cache.welcome || {}),
      ...Object.keys(cache.leave || {}),
      ...Object.keys(cache.serverStats || {}),
      ...Object.keys(cache.jtc || {}),
      ...Object.keys(cache.tickets || {}),
      ...Object.keys(cache.verification || {}),
      ...Object.keys(cache.birthdays || {}),
      ...Object.keys(cache.rateChannels || {}),
      ...Object.keys(cache.stickyMessages || {}),
      ...Object.keys(cache.newsFeeds || {}),
      ...Object.keys(cache.triggers || {}),
      ...Object.keys(cache.apps || {})
    ]);

    if (allSetupGuildIds.size > 0) {
      const setupOps = Array.from(allSetupGuildIds).map(gid => {
        const gCfg = cache.guilds?.[gid] || {};
        return {
          updateOne: {
            filter: { _id: String(gid) },
            update: {
              $set: {
                welcome: cache.welcome?.[gid] || null,
                leave: cache.leave?.[gid] || null,
                welcomeDomainUpdatedAt: Number(cache._domainUpdatedAt?.[`welcome:${gid}`] || 0),
                leaveDomainUpdatedAt: Number(cache._domainUpdatedAt?.[`leave:${gid}`] || 0),
                serverStats: cache.serverStats?.[gid] || null,
                serverStatsDomainUpdatedAt: Number(cache._domainUpdatedAt?.[`serverStats:${gid}`] || 0),
                jtc: cache.jtc?.[gid] || null,
                tickets: cache.tickets?.[gid] || null,
                verification: cache.verification?.[gid] || null,
                birthdays: cache.birthdays?.[gid] || null,
                news: cache.newsFeeds?.[gid] || null,
                voiceRoleId: gCfg.voiceRoleId || null,
                rateChannelId: cache.rateChannels?.[gid] || gCfg.rateChannelId || null,
                mediaChannelId: gCfg.mediaChannelId || null,
                quoteChannelId: gCfg.quoteChannelId || null,
                autoReacts: gCfg.autoReacts || null,
                autoMediaAll: Boolean(gCfg.autoMediaAll),
                stickyMessages: (cache.stickyMessages?.[gid] && Object.keys(cache.stickyMessages[gid]).length > 0)
                  ? cache.stickyMessages[gid]
                  : null,
                apps: cache.apps?.[gid] || null,
                triggers: cache.triggers?.[gid] || null,
                updatedAt: timestamp
              }
            },
            upsert: true
          }
        };
      });
      await setupsCol.bulkWrite(setupOps, { ordered: false });
    }

    // 5. Bulk Sync Dedicated Tickets Collection
    const ticketEntries = Object.entries(cache.tickets || {});
    if (ticketEntries.length > 0) {
      const ticketOps = ticketEntries.map(([gid, config]) => ({
        updateOne: {
          filter: { _id: String(gid) },
          update: { $set: { ...config, updatedAt: timestamp } },
          upsert: true
        }
      }));
      await ticketsCol.bulkWrite(ticketOps, { ordered: false });
    }

    // 6. Bulk Sync Dedicated Triggers & Autoresponders Collection
    const triggerEntries = Object.entries(cache.triggers || {});
    if (triggerEntries.length > 0) {
      const triggerOps = triggerEntries.map(([gid, list]) => ({
        updateOne: {
          filter: { _id: String(gid) },
          update: { $set: { triggers: list, updatedAt: timestamp } },
          upsert: true
        }
      }));
      await triggersCol.bulkWrite(triggerOps, { ordered: false });
    }
    if (Array.isArray(cache.globalTriggers)) {
      await triggersCol.updateOne(
        { _id: 'global_triggers' },
        { $set: { triggers: cache.globalTriggers, updatedAt: timestamp } },
        { upsert: true }
      );
    }

    // 7. Bulk Sync Dedicated Rate Edits & Bound Channel Collection
    await rateEditsCol.updateOne(
      { _id: 'rate_channels' },
      { $set: { channels: cache.rateChannels || {}, updatedAt: timestamp } },
      { upsert: true }
    );
    const editRatingEntries = Object.entries(cache.editRatings || {});
    if (editRatingEntries.length > 0) {
      const ratingOps = editRatingEntries.map(([msgId, data]) => ({
        updateOne: {
          filter: { _id: String(msgId) },
          update: { $set: { ...data, updatedAt: timestamp } },
          upsert: true
        }
      }));
      await rateEditsCol.bulkWrite(ratingOps, { ordered: false });
    }

    // 8. Bulk Sync Dedicated Burn Rooms (!burn)
    const now = Date.now();
    if (cache.burnRooms) {
      for (const [cid, room] of Object.entries(cache.burnRooms)) {
        if (room && room.expiresAt && room.expiresAt <= now) {
          delete cache.burnRooms[cid];
        }
      }
    }
    const activeBurnEntries = Object.entries(cache.burnRooms || {});
    const activeBurnIds = activeBurnEntries.map(([cid]) => String(cid));

    await burnRoomsCol.updateOne(
      { _id: 'active_burn_rooms' },
      { $set: { rooms: cache.burnRooms || {}, updatedAt: timestamp } },
      { upsert: true }
    );

    // Prune obsolete or expired burn room documents from MongoDB
    await burnRoomsCol.deleteMany({
      _id: { $ne: 'active_burn_rooms', $nin: activeBurnIds }
    }).catch(() => null);

    await burnRoomsCol.deleteMany({
      _id: { $ne: 'active_burn_rooms' },
      expiresAt: { $lte: now }
    }).catch(() => null);

    if (activeBurnEntries.length > 0) {
      const burnOps = activeBurnEntries.map(([cid, room]) => ({
        updateOne: {
          filter: { _id: String(cid) },
          update: { $set: { ...room, updatedAt: timestamp } },
          upsert: true
        }
      }));
      await burnRoomsCol.bulkWrite(burnOps, { ordered: false });
    }
    syncStats.burnRooms = activeBurnEntries.length;

    // 9. Bulk Sync Dedicated Auto-Reacts Collection
    const autoReactGuilds = guildEntries.filter(([_, g]) => g.autoReacts && Object.keys(g.autoReacts).length > 0);
    if (autoReactGuilds.length > 0) {
      const reactOps = autoReactGuilds.map(([gid, g]) => ({
        updateOne: {
          filter: { _id: String(gid) },
          update: { $set: { reacts: g.autoReacts, updatedAt: timestamp } },
          upsert: true
        }
      }));
      await autoReactsCol.bulkWrite(reactOps, { ordered: false });
    }

    // 10. Bulk Sync Dedicated Sticky Messages Collection (upsert active + purge removed)
    const stickyEntries = Object.entries(cache.stickyMessages || {}).filter(
      ([, map]) => map && Object.keys(map).length > 0
    );
    const activeStickyGuildIds = stickyEntries.map(([gid]) => String(gid));
    if (stickyEntries.length > 0) {
      const stickyOps = stickyEntries.map(([gid, map]) => ({
        updateOne: {
          filter: { _id: String(gid) },
          update: { $set: { channels: map, updatedAt: timestamp } },
          upsert: true
        }
      }));
      await stickyCol.bulkWrite(stickyOps, { ordered: false });
      await stickyCol.deleteMany({ _id: { $nin: activeStickyGuildIds } }).catch(() => null);
    } else {
      await stickyCol.deleteMany({}).catch(() => null);
    }

    // 11. Bulk Sync Dedicated News Feeds (!news)
    const newsEntries = Object.entries(cache.newsFeeds || {}).filter(([_, cfg]) => cfg && (cfg.channelId || (Array.isArray(cfg.feeds) && cfg.feeds.length > 0)));
    if (newsEntries.length > 0) {
      const newsOps = newsEntries.map(([gid, cfg]) => ({
        updateOne: {
          filter: { _id: String(gid) },
          update: {
            $set: {
              channelId: cfg.channelId || null,
              roleId: cfg.roleId || null,
              feeds: Array.isArray(cfg.feeds) ? cfg.feeds : [],
              lastGuids: Array.isArray(cfg.lastGuids) ? cfg.lastGuids : [],
              updatedAt: timestamp
            }
          },
          upsert: true
        }
      }));
      await newsCol.bulkWrite(newsOps, { ordered: false });
    }

    // 12. Bulk Sync Dedicated In-Voice Roles (!voicerole)
    const voiceRoleGuilds = guildEntries.filter(([_, g]) => g && g.voiceRoleId);
    if (voiceRoleGuilds.length > 0) {
      const vrOps = voiceRoleGuilds.map(([gid, g]) => ({
        updateOne: {
          filter: { _id: String(gid) },
          update: {
            $set: {
              roleId: g.voiceRoleId,
              updatedAt: timestamp
            }
          },
          upsert: true
        }
      }));
      await voiceRolesCol.bulkWrite(vrOps, { ordered: false });
    }

    // 13. Bulk Sync Dedicated Economy & Shop Items
    const allEconGuilds = new Set([...Object.keys(cache.economy || {}), ...Object.keys(cache.shopItems || {})]);
    if (allEconGuilds.size > 0) {
      const econOps = Array.from(allEconGuilds).map(gid => ({
        updateOne: {
          filter: { _id: String(gid) },
          update: {
            $set: {
              users: cache.economy?.[gid] || {},
              shopItems: cache.shopItems?.[gid] || [],
              updatedAt: timestamp
            }
          },
          upsert: true
        }
      }));
      await chunkedBulkWrite(economyCol, econOps, 500);
      syncStats.economy = allEconGuilds.size;
    }

    // 14. Bulk Sync Dedicated Users XP & Systems
    const allXpGuilds = new Set([...Object.keys(cache.usersXp || {}), ...Object.keys(cache.xpSystems || {})]);
    if (allXpGuilds.size > 0) {
      const xpOps = Array.from(allXpGuilds).map(gid => ({
        updateOne: {
          filter: { _id: String(gid) },
          update: {
            $set: {
              system: cache.xpSystems?.[gid] || null,
              users: cache.usersXp?.[gid] || {},
              updatedAt: timestamp
            }
          },
          upsert: true
        }
      }));
      await chunkedBulkWrite(xpCol, xpOps, 500);
      syncStats.xp = allXpGuilds.size;
    }

    // 15. Bulk Sync Dedicated Giveaways
    const giveawayEntries = Object.entries(cache.giveaways || {});
    if (giveawayEntries.length > 0) {
      const gwOps = giveawayEntries.map(([mid, data]) => ({
        updateOne: {
          filter: { _id: String(mid) },
          update: { $set: { ...data, updatedAt: timestamp } },
          upsert: true
        }
      }));
      await chunkedBulkWrite(giveawaysCol, gwOps, 500);
      syncStats.giveaways = giveawayEntries.length;
    }

    // 16. Bulk Sync Dedicated Reaction Roles
    const rrEntries = Object.entries(cache.reactionRoles || {});
    if (rrEntries.length > 0) {
      const rrOps = rrEntries.map(([mid, data]) => ({
        updateOne: {
          filter: { _id: String(mid) },
          update: { $set: { ...data, updatedAt: timestamp } },
          upsert: true
        }
      }));
      await chunkedBulkWrite(reactionRolesCol, rrOps, 500);
      syncStats.reactionRoles = rrEntries.length;
    }

    // 17. Bulk Sync Dedicated Moderation & Security State
    const allModGuilds = new Set([
      ...Object.keys(cache.warnings || {}),
      ...Object.keys(cache.quarantines || {}),
      ...Object.keys(cache.tempBans || {}),
      ...Object.keys(cache.exploitTaints || {}),
      ...Object.keys(cache.extraOwners || {}),
      ...Object.keys(cache.botWhitelist || {}),
      ...Object.keys(cache.moveProtection || {}),
      ...Object.keys(cache.vcProtection || {})
    ]);
    if (allModGuilds.size > 0) {
      const modOps = Array.from(allModGuilds).map(gid => ({
        updateOne: {
          filter: { _id: String(gid) },
          update: {
            $set: {
              warnings: cache.warnings?.[gid] || null,
              quarantines: cache.quarantines?.[gid] || null,
              tempBans: cache.tempBans?.[gid] || null,
              exploitTaints: cache.exploitTaints?.[gid] || null,
              extraOwners: cache.extraOwners?.[gid] || null,
              botWhitelist: cache.botWhitelist?.[gid] || null,
              moveProtection: cache.moveProtection?.[gid] || null,
              vcProtection: cache.vcProtection?.[gid] || null,
              updatedAt: timestamp
            }
          },
          upsert: true
        }
      }));
      await chunkedBulkWrite(moderationCol, modOps, 500);
      syncStats.moderation = allModGuilds.size;
    }

    // 18. Bulk Sync Dedicated Server Entry Application Gates
    const allEntryGuilds = new Set([
      ...Object.keys(cache.entryConfigs || {}),
      ...Object.keys(cache.entryPending || {})
    ]);
    if (allEntryGuilds.size > 0) {
      const entryOps = Array.from(allEntryGuilds).map(gid => ({
        updateOne: {
          filter: { _id: String(gid) },
          update: {
            $set: {
              config: cache.entryConfigs?.[gid] || null,
              pending: cache.entryPending?.[gid] || null,
              updatedAt: timestamp
            }
          },
          upsert: true
        }
      }));
      await chunkedBulkWrite(entryGatesCol, entryOps, 500);
      syncStats.entryGates = allEntryGuilds.size;
    }

    // 19. Bulk Sync Dedicated Roleplay Data & Marriages
    const allRpGuilds = new Set([
      ...Object.keys(cache.roleplay || {}),
      ...Object.keys(cache.roleplayUsers || {}),
      ...Object.keys(cache.roleplayMarriages || {})
    ]);
    if (allRpGuilds.size > 0) {
      const rpOps = Array.from(allRpGuilds).map(gid => ({
        updateOne: {
          filter: { _id: String(gid) },
          update: {
            $set: {
              roleplay: cache.roleplay?.[gid] || null,
              users: cache.roleplayUsers?.[gid] || null,
              marriages: cache.roleplayMarriages?.[gid] || null,
              updatedAt: timestamp
            }
          },
          upsert: true
        }
      }));
      await chunkedBulkWrite(roleplayCol, rpOps, 500);
      syncStats.roleplay = allRpGuilds.size;
    }
    if (cache.family && Object.keys(cache.family).length > 0) {
      await roleplayCol.updateOne(
        { _id: 'global_family' },
        { $set: { family: cache.family, updatedAt: timestamp } },
        { upsert: true }
      );
    }

    // 20. Bulk Sync Dedicated Server Snapshots & Time Machine
    const allSnapGuilds = new Set([
      ...Object.keys(cache.serverSnapshots || {}),
      ...Object.keys(cache.timeMachineSnapshots || {})
    ]);
    if (allSnapGuilds.size > 0) {
      const snapOps = Array.from(allSnapGuilds).map(gid => ({
        updateOne: {
          filter: { _id: String(gid) },
          update: {
            $set: {
              snapshots: (cache.serverSnapshots?.[gid] || []).slice(-10),
              timeMachine: (cache.timeMachineSnapshots?.[gid] || []).slice(-10),
              updatedAt: timestamp
            }
          },
          upsert: true
        }
      }));
      await chunkedBulkWrite(serverSnapshotsCol, snapOps, 500);
      syncStats.snapshots = allSnapGuilds.size;
    }

    // 21. Bulk Sync Dedicated Anti-Nuke Incidents & Telemetry
    const allSecGuilds = new Set([
      ...Object.keys(cache.incidentReports || {}),
      ...Object.keys(cache.securityLiveRecords || {}),
      ...Object.keys(cache.nukeSignatures || {})
    ]);
    if (allSecGuilds.size > 0) {
      const secOps = Array.from(allSecGuilds).map(gid => ({
        updateOne: {
          filter: { _id: String(gid) },
          update: {
            $set: {
              reports: (cache.incidentReports?.[gid] || []).slice(-20),
              liveRecords: (cache.securityLiveRecords?.[gid] || []).slice(-30),
              nukeSignatures: (cache.nukeSignatures?.[gid] || []).slice(-20),
              updatedAt: timestamp
            }
          },
          upsert: true
        }
      }));
      await chunkedBulkWrite(incidentsCol, secOps, 500);
      syncStats.incidents = allSecGuilds.size;
    }

    // 22. Sync Dedicated Minigames & Arcade Stats
    await minigamesCol.updateOne(
      { _id: 'global_minigames' },
      {
        $set: {
          minigames: cache.minigamesStats || {},
          arcade: cache.arcadeStats || {},
          chess: cache.chessStats || {},
          updatedAt: timestamp
        }
      },
      { upsert: true }
    );

    // 23. Bulk Sync Dedicated Global Bans (GBan / Bot Blacklist)
    const blacklistIds = cache.botBlacklist || [];
    const blacklistData = cache.botBlacklistData || {};
    if (blacklistIds.length > 0) {
      const banOps = blacklistIds.map(uid => ({
        updateOne: {
          filter: { _id: String(uid) },
          update: {
            $set: {
              userId: String(uid),
              reason: blacklistData[uid]?.reason || 'Violation of Athena Bot Rules & Security Protocols',
              timestamp: blacklistData[uid]?.timestamp || timestamp.toISOString(),
              updatedAt: timestamp
            }
          },
          upsert: true
        }
      }));
      await chunkedBulkWrite(gbanCol, banOps, 500);
      syncStats.globalBans = blacklistIds.length;
    }

    // 24. Bulk Sync Dedicated Banned Servers (banserver)
    const bannedServersList = cache.bannedServers || [];
    if (bannedServersList.length > 0) {
      const serverOps = bannedServersList.map(gid => ({
        updateOne: {
          filter: { _id: String(gid) },
          update: {
            $set: {
              guildId: String(gid),
              updatedAt: timestamp
            }
          },
          upsert: true
        }
      }));
      await chunkedBulkWrite(bannedServersCol, serverOps, 500);
      syncStats.bannedServers = bannedServersList.length;
    }

    // 25. Sync Dedicated No-Prefix Access & Permissions
    const npDomainTs = Number(cache?._domainUpdatedAt?.np || 0) || Date.now();
    await npCol.updateOne(
      { _id: 'global_noprefix' },
      {
        $set: {
          users: cache.npUsers || {},
          servers: cache.npServers || {},
          managers: cache.npManagers || [],
          bannedUsers: cache.npBannedUsers || [],
          bannedCommands: cache.npBannedCommands || [],
          paused: Boolean(cache.npPaused),
          domainUpdatedAt: npDomainTs,
          updatedAt: timestamp
        }
      },
      { upsert: true }
    );

    // 26. Sync SQLite stats.db to MongoDB collections
    await pushStatsToMongo(statsDB).catch(() => null);

    // 27. Push Snapshot Metadata to cloud_backups (Lightweight master recovery audit - keep latest 3)
    try {
      const snapshotDoc = {
        _id: `backup_${timestamp.getTime()}`,
        timestamp: Date.now(),
        dateStr: timestamp.toISOString(),
        reason,
        guildCount: guildEntries.length,
        countingCount: countingEntries.length,
        ticketCount: ticketEntries.length,
        newsCount: newsEntries.length,
        voiceRolesCount: voiceRoleGuilds.length,
        economyCount: syncStats.economy || 0,
        xpCount: syncStats.xp || 0,
        giveawaysCount: syncStats.giveaways || 0,
        reactionRolesCount: syncStats.reactionRoles || 0,
        moderationCount: syncStats.moderation || 0,
        snapshotsCount: syncStats.snapshots || 0,
        schemaVersion: 'v3.4.0',
        stats: {
          userStats: syncStats.userStats || 0,
          channelStats: syncStats.channelStats || 0,
          invites: syncStats.invites || 0,
          joins: syncStats.joins || 0
        }
      };
      await backupsCol.insertOne(snapshotDoc).catch(() => null);
      // Retain only latest 3 metadata records
      const count = await backupsCol.countDocuments().catch(() => 0);
      if (count > 3) {
        const oldest = await backupsCol.find().sort({ timestamp: 1 }).limit(count - 3).toArray();
        const idsToDelete = oldest.map(d => d._id);
        await backupsCol.deleteMany({ _id: { $in: idsToDelete } }).catch(() => null);
      }
    } catch {}

    // Update real-time sync statistics
    syncStats.guilds = guildEntries.length;
    syncStats.counting = countingEntries.length;
    syncStats.setups = allSetupGuildIds.size;
    syncStats.tickets = ticketEntries.length;
    syncStats.triggers = triggerEntries.length + (cache.globalTriggers?.length ? 1 : 0);
    syncStats.rateChannels = Object.keys(cache.rateChannels || {}).length;
    syncStats.editRatings = editRatingEntries.length;
    syncStats.burnRooms = activeBurnEntries.length;
    syncStats.mediaChannels = guildEntries.filter(([_, g]) => g.mediaChannelId).length;
    syncStats.quoteChannels = guildEntries.filter(([_, g]) => g.quoteChannelId).length;
    syncStats.autoReacts = autoReactGuilds.length;
    syncStats.stickyMessages = stickyEntries.length;
    syncStats.newsFeeds = newsEntries.length;
    syncStats.voiceRoles = voiceRoleGuilds.length;

    lastSyncTimestamp = Date.now();
    lastSyncStatus = `Synced (${reason}) @ ${new Date().toLocaleTimeString()}`;

    return {
      success: true,
      guilds: guildEntries.length,
      counting: countingEntries.length,
      setups: allSetupGuildIds.size,
      tickets: ticketEntries.length,
      newsFeeds: newsEntries.length,
      voiceRoles: voiceRoleGuilds.length,
      rateChannels: syncStats.rateChannels,
      editRatings: syncStats.editRatings,
      mediaChannels: syncStats.mediaChannels,
      quoteChannels: syncStats.quoteChannels,
      autoReacts: syncStats.autoReacts,
      triggers: syncStats.triggers,
      burnRooms: syncStats.burnRooms,
      userStats: syncStats.userStats || 0,
      channelStats: syncStats.channelStats || 0,
      invites: syncStats.invites || 0,
      joins: syncStats.joins || 0
    };
  } catch (err) {
    console.error(chalk.red('[MongoSync] Push error:'), err);
    if (isMongoQuotaError(err)) {
      console.warn(chalk.yellow('[MongoSync] Space quota reached. Reclaiming storage & compacting core_cache...'));
      await reclaimStorageQuotaIfNeeded().catch(() => null);
    }
    return { success: false, error: err.message };
  } finally {
    isSyncing = false;
    if (hasPendingMongoSync && pendingSyncDb) {
      const nextDb = pendingSyncDb;
      const nextStats = pendingSyncStatsDb;
      setTimeout(() => {
        if (!isSyncing && hasPendingMongoSync && pendingSyncDb) {
          pushToMongo(nextDb, nextStats, 'Queued Follow-Up Sync').catch(() => {});
        }
      }, 250).unref?.();
    }
  }
}

/**
 * Debounced trigger for database changes. Batches rapid writes cleanly without dropping updates during active syncs.
 */
export function triggerMongoSave(db, statsDB = null) {
  if (!isMongoWriteEnabled()) return;
  if (!isConnected && !getMongoUri()) return;
  hasPendingMongoSync = true;
  pendingSyncDb = db || pendingSyncDb;
  pendingSyncStatsDb = statsDB || pendingSyncStatsDb;
  if (saveDebounceTimer) return;

  saveDebounceTimer = setTimeout(() => {
    saveDebounceTimer = null;
    pushToMongo(pendingSyncDb || db, pendingSyncStatsDb || statsDB, 'Live Auto-Save').catch(() => {});
  }, 4500);
}

/**
 * Immediately syncs a single guild's configuration to MongoDB (bypasses 4.5s debounce & full-cluster lock).
 */
const guildSyncQueues = new Map();

/**
 * Serialized immediate per-guild sync for Guild Configuration / Whitelists / Bypass Roles.
 * Prevents out-of-order concurrent UI saves or stale restarts from reverting whitelisted roles.
 */
export async function syncGuildConfigToMongoNow(db, guildId) {
  if (!isMongoWriteEnabled()) return false;
  if (!guildId || !db?.cache) return false;
  const gid = String(guildId).trim();
  if (!/^\d{15,22}$/.test(gid)) return false;
  const prev = guildSyncQueues.get(gid) || Promise.resolve(true);
  const next = prev.catch(() => true).then(async () => {
    try {
      if (!getMongoUri()) return false;
      if (!isConnected && !(await connectMongo())) return false;
      if (!mongoDb || !db?.cache) return false;
      const gCfg = db.cache.guilds?.[gid];
      if (!gCfg) return false;

      if (!db.cache._domainUpdatedAt || typeof db.cache._domainUpdatedAt !== 'object') {
        db.cache._domainUpdatedAt = {};
      }
      const gKey = `guilds:${gid}`;
      const gTs = Number(db.cache._domainUpdatedAt[gKey] || 0) || Date.now();
      db.cache._domainUpdatedAt[gKey] = gTs;

      const guildsCol = mongoDb.collection('guilds');
      const coreCol = mongoDb.collection('core_cache');
      await withMongoQuotaRetry('syncGuildConfigToMongoNow', async () => {
        await guildsCol.updateOne(
          { _id: gid },
          {
            $set: {
              ...gCfg,
              guildDomainUpdatedAt: gTs,
              updatedAt: new Date()
            }
          },
          { upsert: true }
        );
        await coreCol.updateOne(
          { _id: 'global_state' },
          {
            $set: {
              [`_domainUpdatedAt.${gKey}`]: gTs,
              updatedAt: new Date()
            }
          },
          { upsert: true }
        ).catch(() => null);
      });
      return true;
    } catch (err) {
      console.warn('[MongoSync] Immediate guild config sync failed:', err?.message || err);
      return false;
    }
  });
  guildSyncQueues.set(gid, next);
  return next;
}

/**
 * Immediately syncs a guild's Verification configuration to MongoDB (bypasses 4.5s debounce & full-cluster lock).
 */
export async function syncVerificationToMongoNow(db, guildId) {
  if (!isMongoWriteEnabled()) return false;
  if (!guildId) return false;
  try {
    if (!getMongoUri()) return false;
    if (!isConnected && !(await connectMongo())) return false;
    if (!mongoDb || !db?.cache) return false;
    const gid = String(guildId);
    const timestamp = new Date();
    const verificationDoc = db.cache.verification?.[gid] || null;
    await mongoDb.collection('channel_setups').updateOne(
      { _id: gid },
      { $set: { verification: verificationDoc, updatedAt: timestamp } },
      { upsert: true }
    );
    const gCfg = db.cache.guilds?.[gid];
    if (gCfg) {
      await mongoDb.collection('guilds').updateOne(
        { _id: gid },
        { $set: { ...gCfg, updatedAt: timestamp } },
        { upsert: true }
      );
    }
    return true;
  } catch (err) {
    console.warn('[MongoSync] Immediate verification sync failed:', err?.message || err);
    return false;
  }
}

/**
 * Flushes any pending debounced or queued MongoDB sync before restart or shutdown.
 */
export async function flushMongoSyncNow(db, statsDB = null, reason = 'Shutdown Flush', timeoutMs = 10000) {
  try {
    if (!isMongoWriteEnabled()) return { success: false, skipped: true, reason: 'MongoDB writes disabled' };
    if (!getMongoUri()) return { success: false, reason: 'No URI' };
    if (saveDebounceTimer) {
      clearTimeout(saveDebounceTimer);
      saveDebounceTimer = null;
    }
    hasPendingMongoSync = false;

    // Settle any in-flight per-guild serialized writes before shutdown flush
    await Promise.allSettled([
      ...guildSyncQueues.values(),
      ...countingSyncQueues.values(),
      ...serverStatsSyncQueues.values()
    ]);

    // Immediately persist tiny critical domains FIRST (~50-100ms) so shutdown/restart
    // never drops Bot Owners, Auto VC TTS, or No-Prefix changes even if full push is slow.
    await Promise.all([
      syncBotOwnersToMongoNow(db).catch(() => false),
      syncTtsToMongoNow(db).catch(() => false),
      syncNpToMongoNow(db).catch(() => false)
    ]);

    const deadline = Date.now() + timeoutMs;
    while (isSyncing && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 100));
    }
    if (!isSyncing) {
      const remainingMs = Math.max(1500, deadline - Date.now());
      return await Promise.race([
        pushToMongo(db, statsDB, reason),
        new Promise((r) => setTimeout(() => r({ success: false, reason: 'Timeout' }), remainingMs))
      ]);
    }
    return { success: false, reason: 'Sync still busy' };
  } catch (err) {
    return { success: false, error: err?.message || String(err) };
  }
}

/**
 * Immediately syncs Dynamic Bot Owners to MongoDB (`core_cache`) with automatic quota recovery.
 */
export async function syncBotOwnersToMongoNow(db) {
  if (!isMongoWriteEnabled()) return false;
  try {
    if (!isConnected && !(await connectMongo())) return false;
    if (!mongoDb || !db?.cache) return false;
    const coreCol = mongoDb.collection('core_cache');
    const botOwners = db.cache.botOwners || {};
    if (!db.cache._domainUpdatedAt || typeof db.cache._domainUpdatedAt !== 'object') {
      db.cache._domainUpdatedAt = {};
    }
    const domainTs = Number(db.cache._domainUpdatedAt.botOwners || 0) || Date.now();
    db.cache._domainUpdatedAt.botOwners = domainTs;
    await withMongoQuotaRetry('syncBotOwnersToMongoNow', () =>
      coreCol.updateOne(
        { _id: 'global_state' },
        {
          $set: {
            botOwners,
            '_domainUpdatedAt.botOwners': domainTs,
            updatedAt: new Date()
          },
          $unset: { backups: '', infraSnapshots: '', warnings: '' }
        },
        { upsert: true }
      )
    );
    return true;
  } catch (err) {
    console.warn('[MongoSync] Immediate BotOwners sync failed:', err?.message || err);
    return false;
  }
}

/**
 * Immediately syncs TTS / Auto VC TTS state to MongoDB (`core_cache`) with automatic quota recovery.
 */
export async function syncTtsToMongoNow(db) {
  if (!isMongoWriteEnabled()) return false;
  try {
    if (!isConnected && !(await connectMongo())) return false;
    if (!mongoDb || !db?.cache) return false;
    const coreCol = mongoDb.collection('core_cache');
    const tts = db.cache.tts || { users: {}, autoTts: {}, autoVc: {} };
    if (!db.cache._domainUpdatedAt || typeof db.cache._domainUpdatedAt !== 'object') {
      db.cache._domainUpdatedAt = {};
    }
    const domainTs = Number(db.cache._domainUpdatedAt.tts || 0) || Date.now();
    db.cache._domainUpdatedAt.tts = domainTs;
    await withMongoQuotaRetry('syncTtsToMongoNow', () =>
      coreCol.updateOne(
        { _id: 'global_state' },
        {
          $set: {
            tts,
            '_domainUpdatedAt.tts': domainTs,
            updatedAt: new Date()
          },
          $unset: { backups: '', infraSnapshots: '', warnings: '' }
        },
        { upsert: true }
      )
    );
    return true;
  } catch (err) {
    console.warn('[MongoSync] Immediate TTS sync failed:', err?.message || err);
    return false;
  }
}

/**
 * Immediately syncs No-Prefix access state to MongoDB (bypasses 4.5s debounce & full-cluster lock).
 */
export async function syncNpToMongoNow(db) {
  if (!isMongoWriteEnabled()) return false;
  try {
    if (!isConnected && !(await connectMongo())) return false;
    if (!mongoDb || !db?.cache) return false;
    const cache = db.cache;
    const npCol = mongoDb.collection('noprefix_access');
    const coreCol = mongoDb.collection('core_cache');
    if (!cache._domainUpdatedAt || typeof cache._domainUpdatedAt !== 'object') {
      cache._domainUpdatedAt = {};
    }
    const domainTs = Number(cache._domainUpdatedAt.np || 0) || Date.now();
    cache._domainUpdatedAt.np = domainTs;
    await withMongoQuotaRetry('syncNpToMongoNow', async () => {
      await npCol.updateOne(
        { _id: 'global_noprefix' },
        {
          $set: {
            users: cache.npUsers || {},
            servers: cache.npServers || {},
            managers: cache.npManagers || [],
            bannedUsers: cache.npBannedUsers || [],
            bannedCommands: cache.npBannedCommands || [],
            paused: Boolean(cache.npPaused),
            domainUpdatedAt: domainTs,
            updatedAt: new Date()
          }
        },
        { upsert: true }
      );
      await coreCol.updateOne(
        { _id: 'global_state' },
        { $set: { '_domainUpdatedAt.np': domainTs, updatedAt: new Date() } },
        { upsert: true }
      ).catch(() => null);
    });
    return true;
  } catch (err) {
    console.warn('[MongoSync] Immediate NP sync failed:', err?.message || err);
    return false;
  }
}

/**
 * Starts the periodic background sync scheduler (every 5 minutes).
 */
export function startMongoSyncScheduler(db, statsDB = null, intervalMinutes = 5) {
  if (periodicSyncTimer) {
    clearInterval(periodicSyncTimer);
    periodicSyncTimer = null;
  }
  if (!isMongoWriteEnabled()) return false;
  const ms = intervalMinutes * 60 * 1000;

  periodicSyncTimer = setInterval(() => {
    pushToMongo(db, statsDB, `Periodic ${intervalMinutes}m Cycle`).catch(() => {});
  }, ms).unref();
  return true;
}

/**
 * Executes MongoDB bulk operations in chunks to prevent packet sizing and timeout issues.
 */
async function chunkedBulkWrite(collection, ops, chunkSize = 500) {
  for (let i = 0; i < ops.length; i += chunkSize) {
    const chunk = ops.slice(i, i + chunkSize);
    await collection.bulkWrite(chunk, { ordered: false }).catch(() => {});
  }
}

/**
 * Pushes SQLite stats rows to MongoDB
 */
async function pushStatsToMongo(statsDB) {
  if (!mongoDb) return;
  try {
    if (!statsDB) {
      try {
        const statsMod = await import('../statsDB.js');
        statsDB = statsMod.default || statsMod;
      } catch {}
    }
    const rawDb = statsDB?.getDatabaseInstance?.() || (statsDB?._rawDb);
    if (!rawDb) return;

    // 1. User activity
    const userRows = rawDb.prepare('SELECT guild_id, user_id, date, messages, voice_seconds FROM user_activity').all();
    if (userRows.length > 0) {
      const userOps = userRows.map(r => ({
        updateOne: {
          filter: { _id: `${r.guild_id}_${r.user_id}_${r.date}` },
          update: { $set: { ...r, updatedAt: new Date() } },
          upsert: true
        }
      }));
      await chunkedBulkWrite(mongoDb.collection('stats_user_activity'), userOps, 500);
      syncStats.userStats = userRows.length;
    }

    // 2. Channel activity
    const chanRows = rawDb.prepare('SELECT guild_id, user_id, channel_id, date, messages, voice_seconds FROM channel_activity').all();
    if (chanRows.length > 0) {
      const chanOps = chanRows.map(r => ({
        updateOne: {
          filter: { _id: `${r.guild_id}_${r.user_id}_${r.channel_id}_${r.date}` },
          update: { $set: { ...r, updatedAt: new Date() } },
          upsert: true
        }
      }));
      await chunkedBulkWrite(mongoDb.collection('stats_channel_activity'), chanOps, 500);
      syncStats.channelStats = chanRows.length;
    }

    // 3. User invites
    const inviteRows = rawDb.prepare('SELECT guild_id, user_id, regular, leaves, fake FROM user_invites').all();
    if (inviteRows.length > 0) {
      const inviteOps = inviteRows.map(r => ({
        updateOne: {
          filter: { _id: `${r.guild_id}_${r.user_id}` },
          update: { $set: { ...r, updatedAt: new Date() } },
          upsert: true
        }
      }));
      await chunkedBulkWrite(mongoDb.collection('stats_user_invites'), inviteOps, 500);
      syncStats.invites = inviteRows.length;
    }

    // 4. Join history
    const joinRows = rawDb.prepare('SELECT guild_id, joined_user_id, inviter_id FROM join_history').all();
    if (joinRows.length > 0) {
      const joinOps = joinRows.map(r => ({
        updateOne: {
          filter: { _id: `${r.guild_id}_${r.joined_user_id}` },
          update: { $set: { ...r, updatedAt: new Date() } },
          upsert: true
        }
      }));
      await chunkedBulkWrite(mongoDb.collection('stats_join_history'), joinOps, 500);
      syncStats.joins = joinRows.length;
    }
  } catch {}
}

/**
 * Hydrates local SQLite tables from MongoDB
 */
async function hydrateStatsFromMongo(statsDB) {
  if (!mongoDb) return { userStats: 0, channelStats: 0, invites: 0, joins: 0 };
  try {
    if (!statsDB) {
      try {
        const statsMod = await import('../statsDB.js');
        statsDB = statsMod.default || statsMod;
      } catch {}
    }
    const rawDb = statsDB?.getDatabaseInstance?.() || (statsDB?._rawDb);
    if (!rawDb) return { userStats: 0, channelStats: 0, invites: 0, joins: 0 };

    let userCount = 0;
    let chanCount = 0;
    let invCount = 0;
    let joinCount = 0;

    // Hydrate user activity
    const userDocs = await mongoDb.collection('stats_user_activity').find({}).toArray();
    if (userDocs.length > 0) {
      const insertUser = rawDb.prepare(`
        INSERT OR REPLACE INTO user_activity (guild_id, user_id, date, messages, voice_seconds)
        VALUES (@guild_id, @user_id, @date, @messages, @voice_seconds)
      `);
      const insertMany = rawDb.transaction((rows) => {
        for (const row of rows) insertUser.run(row);
      });
      insertMany(userDocs);
      userCount = userDocs.length;
      console.log(chalk.cyan(`[MongoSync] Restored ${userDocs.length} user activity rows into SQLite stats.db`));
    }

    // Hydrate channel activity
    const chanDocs = await mongoDb.collection('stats_channel_activity').find({}).toArray();
    if (chanDocs.length > 0) {
      const insertChan = rawDb.prepare(`
        INSERT OR REPLACE INTO channel_activity (guild_id, user_id, channel_id, date, messages, voice_seconds)
        VALUES (@guild_id, @user_id, @channel_id, @date, @messages, @voice_seconds)
      `);
      const insertMany = rawDb.transaction((rows) => {
        for (const row of rows) insertChan.run(row);
      });
      insertMany(chanDocs);
      chanCount = chanDocs.length;
      console.log(chalk.cyan(`[MongoSync] Restored ${chanDocs.length} channel activity rows into SQLite stats.db`));
    }

    // Hydrate invites
    const inviteDocs = await mongoDb.collection('stats_user_invites').find({}).toArray();
    if (inviteDocs.length > 0) {
      const insertInv = rawDb.prepare(`
        INSERT OR REPLACE INTO user_invites (guild_id, user_id, regular, leaves, fake)
        VALUES (@guild_id, @user_id, @regular, @leaves, @fake)
      `);
      const insertMany = rawDb.transaction((rows) => {
        for (const row of rows) insertInv.run(row);
      });
      insertMany(inviteDocs);
      invCount = inviteDocs.length;
    }

    // Hydrate join history
    const joinDocs = await mongoDb.collection('stats_join_history').find({}).toArray();
    if (joinDocs.length > 0) {
      const insertJoin = rawDb.prepare(`
        INSERT OR REPLACE INTO join_history (guild_id, joined_user_id, inviter_id)
        VALUES (@guild_id, @joined_user_id, @inviter_id)
      `);
      const insertMany = rawDb.transaction((rows) => {
        for (const row of rows) insertJoin.run(row);
      });
      insertMany(joinDocs);
      joinCount = joinDocs.length;
    }

    return {
      userStats: userCount,
      channelStats: chanCount,
      invites: invCount,
      joins: joinCount
    };
  } catch (err) {
    console.warn('[MongoSync] Stats hydration warning:', err.message);
    return { userStats: 0, channelStats: 0, invites: 0, joins: 0 };
  }
}

/**
 * Instantly obliterates an individual burn room from MongoDB cloud collection.
 */
export async function deleteBurnRoomFromMongo(channelId) {
  if (!isMongoWriteEnabled()) return;
  if (!channelId) return;
  if (!isConnected && !(await connectMongo())) return;
  if (!mongoDb) return;
  try {
    const burnRoomsCol = mongoDb.collection('burn_rooms');
    await burnRoomsCol.deleteOne({ _id: String(channelId) }).catch(() => null);
    await burnRoomsCol.updateOne(
      { _id: 'active_burn_rooms' },
      { $unset: { [`rooms.${channelId}`]: "" }, $set: { updatedAt: new Date().toISOString() } }
    ).catch(() => null);
  } catch (err) {
    console.warn('[MongoSync] Error deleting burn room from MongoDB:', err.message);
  }
}

/**
 * Immediately persists or purges a guild's sticky configuration in MongoDB
 * so restarts/deploys never resurrect freshly unset stickies.
 */
export async function syncStickyToMongoNow(db, guildId) {
  if (!isMongoWriteEnabled()) return false;
  if (!guildId) return false;
  if (!isConnected && !(await connectMongo())) return false;
  if (!mongoDb) return false;
  try {
    const gid = String(guildId);
    const stickyCol = mongoDb.collection('sticky_messages');
    const setupsCol = mongoDb.collection('channel_setups');
    const guildStickies = db?.cache?.stickyMessages?.[gid];
    const hasStickies = Boolean(
      guildStickies && typeof guildStickies === 'object' && Object.keys(guildStickies).length > 0
    );
    const timestamp = new Date().toISOString();

    if (!db.cache._domainUpdatedAt || typeof db.cache._domainUpdatedAt !== 'object') {
      db.cache._domainUpdatedAt = {};
    }
    const domainTs = Number(db.cache._domainUpdatedAt.stickyMessages || 0) || Date.now();
    db.cache._domainUpdatedAt.stickyMessages = domainTs;
    const coreCol = mongoDb.collection('core_cache');

    await withMongoQuotaRetry('syncStickyToMongoNow', async () => {
      if (hasStickies) {
        await stickyCol.updateOne(
          { _id: gid },
          { $set: { channels: guildStickies, updatedAt: timestamp } },
          { upsert: true }
        );
        await setupsCol.updateOne(
          { _id: gid },
          { $set: { stickyMessages: guildStickies, updatedAt: timestamp } }
        ).catch(() => null);
      } else {
        await stickyCol.deleteOne({ _id: gid });
        await setupsCol.updateOne(
          { _id: gid },
          { $set: { stickyMessages: null, updatedAt: timestamp } }
        ).catch(() => null);
      }
      await coreCol.updateOne(
        { _id: 'global_state' },
        { $set: { '_domainUpdatedAt.stickyMessages': domainTs, updatedAt: new Date() } },
        { upsert: true }
      ).catch(() => null);
    });
    return true;
  } catch (err) {
    console.warn('[MongoSync] Error syncing sticky state to MongoDB:', err.message);
    return false;
  }
}

/**
 * Immediately persists a guild's welcome and leave configurations to MongoDB (`channel_setups`)
 * and stamps per-guild timestamps (`welcome:<gid>`, `leave:<gid>`) in both `channel_setups` and `core_cache`
 * so edits in Guild A can never revert newer media/config changes in Guild B.
 */
export async function syncWelcomeLeaveToMongoNow(db, guildId) {
  if (!isMongoWriteEnabled()) return false;
  if (!guildId) return false;
  if (!isConnected && !(await connectMongo())) return false;
  if (!mongoDb || !db?.cache) return false;
  try {
    const gid = String(guildId);
    const setupsCol = mongoDb.collection('channel_setups');
    const coreCol = mongoDb.collection('core_cache');
    if (!db.cache._domainUpdatedAt || typeof db.cache._domainUpdatedAt !== 'object') {
      db.cache._domainUpdatedAt = {};
    }
    const nowTs = Date.now();
    const wKey = `welcome:${gid}`;
    const lKey = `leave:${gid}`;
    const wTs = Number(db.cache._domainUpdatedAt[wKey] || 0) || nowTs;
    const lTs = Number(db.cache._domainUpdatedAt[lKey] || 0) || nowTs;
    db.cache._domainUpdatedAt[wKey] = wTs;
    db.cache._domainUpdatedAt[lKey] = lTs;
    delete db.cache._domainUpdatedAt.welcome;
    delete db.cache._domainUpdatedAt.leave;
    const timestamp = new Date().toISOString();

    await withMongoQuotaRetry('syncWelcomeLeaveToMongoNow', async () => {
      await setupsCol.updateOne(
        { _id: gid },
        {
          $set: {
            welcome: db.cache.welcome?.[gid] || null,
            leave: db.cache.leave?.[gid] || null,
            welcomeDomainUpdatedAt: wTs,
            leaveDomainUpdatedAt: lTs,
            updatedAt: timestamp
          }
        },
        { upsert: true }
      );
      await coreCol.updateOne(
        { _id: 'global_state' },
        {
          $set: {
            [`_domainUpdatedAt.${wKey}`]: wTs,
            [`_domainUpdatedAt.${lKey}`]: lTs,
            updatedAt: new Date()
          },
          $unset: {
            '_domainUpdatedAt.welcome': '',
            '_domainUpdatedAt.leave': ''
          }
        },
        { upsert: true }
      ).catch(() => null);
    });
    return true;
  } catch (err) {
    console.warn('[MongoSync] Error syncing welcome/leave state to MongoDB:', err?.message || err);
    return false;
  }
}

/**
 * Checks whether MongoDB has a strictly newer per-guild welcome/leave config for `guildId`
 * and adopts it into RAM + `data/db.json` cleanly before sending/testing.
 */
export async function syncGuildWelcomeFromMongoIfNewer(db, guildId) {
  if (!isMongoWriteEnabled()) return false;
  if (!guildId || !db?.cache) return false;
  if (!isConnected && !getMongoUri()) return false;
  if (!isConnected && !(await connectMongo())) return false;
  if (!mongoDb) return false;
  try {
    const gid = String(guildId);
    const setupsCol = mongoDb.collection('channel_setups');
    const doc = await setupsCol.findOne(
      { _id: gid },
      { projection: { welcome: 1, leave: 1, welcomeDomainUpdatedAt: 1, leaveDomainUpdatedAt: 1 } }
    );
    if (!doc) return false;

    if (!db.cache._domainUpdatedAt || typeof db.cache._domainUpdatedAt !== 'object') {
      db.cache._domainUpdatedAt = {};
    }
    let updated = false;
    const lWelc = Number(db.cache._domainUpdatedAt[`welcome:${gid}`] || 0);
    const rWelc = Number(doc.welcomeDomainUpdatedAt || 0);
    if (rWelc > lWelc) {
      if (!db.cache.welcome || typeof db.cache.welcome !== 'object') db.cache.welcome = {};
      if (doc.welcome) db.cache.welcome[gid] = doc.welcome;
      else delete db.cache.welcome[gid];
      db.cache._domainUpdatedAt[`welcome:${gid}`] = rWelc;
      updated = true;
    }

    const lLeave = Number(db.cache._domainUpdatedAt[`leave:${gid}`] || 0);
    const rLeave = Number(doc.leaveDomainUpdatedAt || 0);
    if (rLeave > lLeave) {
      if (!db.cache.leave || typeof db.cache.leave !== 'object') db.cache.leave = {};
      if (doc.leave) db.cache.leave[gid] = doc.leave;
      else delete db.cache.leave[gid];
      db.cache._domainUpdatedAt[`leave:${gid}`] = rLeave;
      updated = true;
    }

    if (updated && typeof db.save === 'function') {
      db.save();
    }
    return updated;
  } catch {
    return false;
  }
}

const serverStatsSyncQueues = new Map();

/**
 * Serialized immediate per-guild sync for Server Stats channels to MongoDB (`channel_setups` + `core_cache`).
 * Prevents reboots or concurrent syncs from rolling back status-mode `serverStatsId`/`voiceStatsId` IDs.
 */
export async function syncServerStatsToMongoNow(db, guildId) {
  if (!isMongoWriteEnabled()) return false;
  if (!guildId || !db?.cache) return false;
  const gid = String(guildId).trim();
  if (!/^\d{15,22}$/.test(gid)) return false;
  const prev = serverStatsSyncQueues.get(gid) || Promise.resolve(true);
  const next = prev.catch(() => true).then(async () => {
    try {
      if (!getMongoUri()) return false;
      if (!isConnected && !(await connectMongo())) return false;
      if (!mongoDb || !db?.cache) return false;
      const setupsCol = mongoDb.collection('channel_setups');
      const coreCol = mongoDb.collection('core_cache');

      if (!db.cache._domainUpdatedAt || typeof db.cache._domainUpdatedAt !== 'object') {
        db.cache._domainUpdatedAt = {};
      }
      const sKey = `serverStats:${gid}`;
      const sTs = Number(db.cache._domainUpdatedAt[sKey] || 0) || Date.now();
      db.cache._domainUpdatedAt[sKey] = sTs;

      await withMongoQuotaRetry('syncServerStatsToMongoNow', async () => {
        await setupsCol.updateOne(
          { _id: gid },
          {
            $set: {
              serverStats: db.cache.serverStats?.[gid] || null,
              serverStatsDomainUpdatedAt: sTs,
              updatedAt: new Date().toISOString()
            }
          },
          { upsert: true }
        );
        await coreCol.updateOne(
          { _id: 'global_state' },
          {
            $set: {
              [`_domainUpdatedAt.${sKey}`]: sTs,
              updatedAt: new Date()
            }
          },
          { upsert: true }
        ).catch(() => null);
      });
      return true;
    } catch (err) {
      console.warn('[MongoSync] Error syncing serverStats state to MongoDB:', err?.message || err);
      return false;
    }
  });
  serverStatsSyncQueues.set(gid, next);
  return next;
}

const countingSyncQueues = new Map();

/**
 * Serialized immediate per-guild sync for Counting state to MongoDB (`counting` collection + `core_cache`).
 * Serialization prevents out-of-order concurrent count writes from ever reverting a newer count.
 */
export async function syncCountingToMongoNow(db, guildId) {
  if (!isMongoWriteEnabled()) return false;
  if (!guildId || !db?.cache) return false;
  const gid = String(guildId).trim();
  if (!/^\d{17,20}$/.test(gid)) return false;
  const prev = countingSyncQueues.get(gid) || Promise.resolve(true);
  const next = prev.catch(() => true).then(async () => {
    try {
      if (!isConnected && !(await connectMongo())) return false;
      if (!mongoDb || !db?.cache) return false;
      const countingCol = mongoDb.collection('counting');
      const coreCol = mongoDb.collection('core_cache');
      const cfg = db.cache.counting?.[gid];
      if (!cfg) return false;

      if (!db.cache._domainUpdatedAt || typeof db.cache._domainUpdatedAt !== 'object') {
        db.cache._domainUpdatedAt = {};
      }
      const cKey = `counting:${gid}`;
      const cTs = Number(db.cache._domainUpdatedAt[cKey] || 0) || Date.now();
      db.cache._domainUpdatedAt[cKey] = cTs;

      await withMongoQuotaRetry('syncCountingToMongoNow', async () => {
        await countingCol.updateOne(
          { _id: gid },
          {
            $set: {
              ...cfg,
              countingDomainUpdatedAt: cTs,
              updatedAt: new Date()
            }
          },
          { upsert: true }
        );
        await coreCol.updateOne(
          { _id: 'global_state' },
          {
            $set: {
              [`_domainUpdatedAt.${cKey}`]: cTs,
              updatedAt: new Date()
            }
          },
          { upsert: true }
        ).catch(() => null);
      });
      return true;
    } catch (err) {
      console.warn('[MongoSync] Error syncing counting state to MongoDB:', err?.message || err);
      return false;
    }
  });
  countingSyncQueues.set(gid, next);
  return next;
}
