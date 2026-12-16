import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';

const DB_DIR = path.resolve('data');
if (!fs.existsSync(DB_DIR)) {
  fs.mkdirSync(DB_DIR, { recursive: true });
}

let db = null;
let _logMessageUser = null;
let _logMessageChannel = null;
let _logVoiceUser = null;
let _logVoiceChannel = null;
let _pruneData = null;
let _pruneChannelData = null;
let _logInvite = null;
let _recordJoin = null;
let _getInviter = null;
let _logLeave = null;
let _syncInvites = null;
let _logReactionUser = null;
let _logReactionChannel = null;
let _logReactionDaily = null;
let _logDailyReaction = null;
let _logLinkUser = null;
let _logLinkChannel = null;
let _logLinkDaily = null;
let _logDailyLink = null;
let _logDailyMsg = null;
let _logDailyVc = null;
let _logDailyJoin = null;
let _logDailyLeave = null;

// Pre-compiled prepared transactions for sub-microsecond zero-allocation activity logging
let _logMessageTx = null;
let _logVoiceTx = null;
let _logReactionTx = null;
let _logLinkTx = null;

// Pre-compiled query statements
let _getUserStatsStmt = null;
let _getServerRanksMsgStmt = null;
let _getServerRanksVcStmt = null;
let _getUserCheckStmt = null;
let _getTopMsgChannelsStmt = null;
let _getTopVcChannelsStmt = null;
let _getChartDataStmt = null;
let _getServerOverviewStatsStmt = null;
let _getTopMsgMemberStmt = null;
let _getTopVcMemberStmt = null;
let _getTopMsgChannelStmt = null;
let _getTopVcChannelStmt = null;
let _getOverviewChartRowsStmt = null;
let _getTopMembersStmt = null;
let _getTopVoiceMembersStmt = null;
let _getTopInvitesStmt = null;
let _getUserInvitesStmt = null;

function initDatabase() {
  if (db && db.open) {
    try { db.close(); } catch {}
  }

  db = new Database(path.join(DB_DIR, 'stats.db'));
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('temp_store = MEMORY');
  db.pragma('cache_size = -8000'); // 8MB memory cache

  // Initialize tables
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_activity (
      guild_id TEXT,
      user_id TEXT,
      date TEXT,
      messages INTEGER DEFAULT 0,
      voice_seconds INTEGER DEFAULT 0,
      PRIMARY KEY (guild_id, user_id, date)
    );

    CREATE TABLE IF NOT EXISTS channel_activity (
      guild_id TEXT,
      user_id TEXT,
      channel_id TEXT,
      date TEXT,
      messages INTEGER DEFAULT 0,
      voice_seconds INTEGER DEFAULT 0,
      PRIMARY KEY (guild_id, user_id, channel_id, date)
    );

    CREATE INDEX IF NOT EXISTS idx_user_activity_date ON user_activity(date);
    CREATE INDEX IF NOT EXISTS idx_channel_activity_date ON channel_activity(date);

    CREATE TABLE IF NOT EXISTS user_invites (
      guild_id TEXT,
      user_id TEXT,
      regular INTEGER DEFAULT 0,
      leaves INTEGER DEFAULT 0,
      fake INTEGER DEFAULT 0,
      PRIMARY KEY (guild_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS join_history (
      guild_id TEXT,
      joined_user_id TEXT,
      inviter_id TEXT,
      PRIMARY KEY (guild_id, joined_user_id)
    );
  `);

  try { db.exec(`ALTER TABLE user_activity ADD COLUMN reactions INTEGER DEFAULT 0;`); } catch {}
  try { db.exec(`ALTER TABLE user_activity ADD COLUMN links INTEGER DEFAULT 0;`); } catch {}
  try { db.exec(`ALTER TABLE channel_activity ADD COLUMN reactions INTEGER DEFAULT 0;`); } catch {}
  try { db.exec(`ALTER TABLE channel_activity ADD COLUMN links INTEGER DEFAULT 0;`); } catch {}
  try { db.exec(`ALTER TABLE join_history ADD COLUMN timestamp TEXT DEFAULT (datetime('now'));`); } catch {}

  db.exec(`
    CREATE TABLE IF NOT EXISTS server_activity_daily (
      guild_id TEXT,
      date TEXT,
      messages INTEGER DEFAULT 0,
      voice_seconds INTEGER DEFAULT 0,
      reactions INTEGER DEFAULT 0,
      links INTEGER DEFAULT 0,
      joins INTEGER DEFAULT 0,
      leaves INTEGER DEFAULT 0,
      PRIMARY KEY (guild_id, date)
    );
    CREATE INDEX IF NOT EXISTS idx_server_activity_daily_date ON server_activity_daily(date);

    -- Backfill messages and voice_seconds from user_activity ONLY when server_activity_daily is empty
  `);

  const hasDailyRows = db.prepare(`SELECT 1 FROM server_activity_daily LIMIT 1`).get();
  if (!hasDailyRows) {
    db.exec(`
      INSERT OR IGNORE INTO server_activity_daily (guild_id, date, messages, voice_seconds)
      SELECT guild_id, date, SUM(messages), SUM(voice_seconds)
      FROM user_activity
      GROUP BY guild_id, date;
    `);
  }

  _logMessageUser = db.prepare(`
    INSERT INTO user_activity (guild_id, user_id, date, messages)
    VALUES (?, ?, date('now'), 1)
    ON CONFLICT(guild_id, user_id, date)
    DO UPDATE SET messages = messages + 1;
  `);

  _logMessageChannel = db.prepare(`
    INSERT INTO channel_activity (guild_id, user_id, channel_id, date, messages)
    VALUES (?, ?, ?, date('now'), 1)
    ON CONFLICT(guild_id, user_id, channel_id, date)
    DO UPDATE SET messages = messages + 1;
  `);

  _logDailyMsg = db.prepare(`
    INSERT INTO server_activity_daily (guild_id, date, messages)
    VALUES (?, date('now'), 1)
    ON CONFLICT(guild_id, date)
    DO UPDATE SET messages = messages + 1;
  `);

  _logVoiceUser = db.prepare(`
    INSERT INTO user_activity (guild_id, user_id, date, voice_seconds)
    VALUES (?, ?, date('now'), ?)
    ON CONFLICT(guild_id, user_id, date)
    DO UPDATE SET voice_seconds = voice_seconds + ?;
  `);

  _logVoiceChannel = db.prepare(`
    INSERT INTO channel_activity (guild_id, user_id, channel_id, date, voice_seconds)
    VALUES (?, ?, ?, date('now'), ?)
    ON CONFLICT(guild_id, user_id, channel_id, date)
    DO UPDATE SET voice_seconds = voice_seconds + ?;
  `);

  _logDailyVc = db.prepare(`
    INSERT INTO server_activity_daily (guild_id, date, voice_seconds)
    VALUES (?, date('now'), ?)
    ON CONFLICT(guild_id, date)
    DO UPDATE SET voice_seconds = voice_seconds + ?;
  `);

  _logDailyReaction = db.prepare(`
    INSERT INTO server_activity_daily (guild_id, date, reactions)
    VALUES (?, date('now'), 1)
    ON CONFLICT(guild_id, date)
    DO UPDATE SET reactions = reactions + 1;
  `);

  _logReactionUser = db.prepare(`
    INSERT INTO user_activity (guild_id, user_id, date, reactions)
    VALUES (?, ?, date('now'), 1)
    ON CONFLICT(guild_id, user_id, date)
    DO UPDATE SET reactions = reactions + 1;
  `);

  _logReactionChannel = db.prepare(`
    INSERT INTO channel_activity (guild_id, user_id, channel_id, date, reactions)
    VALUES (?, ?, ?, date('now'), 1)
    ON CONFLICT(guild_id, user_id, channel_id, date)
    DO UPDATE SET reactions = reactions + 1;
  `);

  _logDailyLink = db.prepare(`
    INSERT INTO server_activity_daily (guild_id, date, links)
    VALUES (?, date('now'), 1)
    ON CONFLICT(guild_id, date)
    DO UPDATE SET links = links + 1;
  `);

  _logLinkUser = db.prepare(`
    INSERT INTO user_activity (guild_id, user_id, date, links)
    VALUES (?, ?, date('now'), 1)
    ON CONFLICT(guild_id, user_id, date)
    DO UPDATE SET links = links + 1;
  `);

  _logLinkChannel = db.prepare(`
    INSERT INTO channel_activity (guild_id, user_id, channel_id, date, links)
    VALUES (?, ?, ?, date('now'), 1)
    ON CONFLICT(guild_id, user_id, channel_id, date)
    DO UPDATE SET links = links + 1;
  `);

  _logDailyJoin = db.prepare(`
    INSERT INTO server_activity_daily (guild_id, date, joins)
    VALUES (?, date('now'), 1)
    ON CONFLICT(guild_id, date)
    DO UPDATE SET joins = joins + 1;
  `);

  _logDailyLeave = db.prepare(`
    INSERT INTO server_activity_daily (guild_id, date, leaves)
    VALUES (?, date('now'), 1)
    ON CONFLICT(guild_id, date)
    DO UPDATE SET leaves = leaves + 1;
  `);

  _pruneData = db.prepare(`DELETE FROM user_activity WHERE date < date('now', '-31 days');`);
  _pruneChannelData = db.prepare(`DELETE FROM channel_activity WHERE date < date('now', '-31 days');`);

  _logInvite = db.prepare(`
    INSERT INTO user_invites (guild_id, user_id, regular)
    VALUES (?, ?, 1)
    ON CONFLICT(guild_id, user_id)
    DO UPDATE SET regular = regular + 1;
  `);

  _recordJoin = db.prepare(`
    INSERT OR REPLACE INTO join_history (guild_id, joined_user_id, inviter_id)
    VALUES (?, ?, ?);
  `);

  _getInviter = db.prepare(`
    SELECT inviter_id FROM join_history WHERE guild_id = ? AND joined_user_id = ?;
  `);

  _logLeave = db.prepare(`
    UPDATE user_invites SET leaves = leaves + 1 WHERE guild_id = ? AND user_id = ?;
  `);

  _syncInvites = db.prepare(`
    INSERT INTO user_invites (guild_id, user_id, regular)
    VALUES (?, ?, ?)
    ON CONFLICT(guild_id, user_id)
    DO UPDATE SET regular = MAX(regular, excluded.regular);
  `);

  // Pre-compile transactions once on load
  _logMessageTx = db.transaction((guildId, userId, channelId) => {
    _logMessageUser.run(guildId, userId);
    _logMessageChannel.run(guildId, userId, channelId);
    _logDailyMsg.run(guildId);
  });

  _logVoiceTx = db.transaction((guildId, userId, channelId, seconds) => {
    _logVoiceUser.run(guildId, userId, seconds, seconds);
    _logVoiceChannel.run(guildId, userId, channelId, seconds, seconds);
    _logDailyVc.run(guildId, seconds, seconds);
  });

  _logReactionTx = db.transaction((guildId, userId, channelId) => {
    _logReactionUser.run(guildId, userId);
    _logDailyReaction.run(guildId);
    if (channelId) _logReactionChannel.run(guildId, userId, channelId);
  });

  _logLinkTx = db.transaction((guildId, userId, channelId) => {
    _logLinkUser.run(guildId, userId);
    _logDailyLink.run(guildId);
    if (channelId) _logLinkChannel.run(guildId, userId, channelId);
  });

  // Pre-compile frequently accessed query statements
  _getUserStatsStmt = db.prepare(`
    SELECT 
      SUM(CASE WHEN date = date('now') THEN messages ELSE 0 END) as d1_msg,
      SUM(CASE WHEN date = date('now') THEN voice_seconds ELSE 0 END) as d1_vc,
      SUM(CASE WHEN date >= date('now', '-6 days') THEN messages ELSE 0 END) as d7_msg,
      SUM(CASE WHEN date >= date('now', '-6 days') THEN voice_seconds ELSE 0 END) as d7_vc,
      SUM(CASE WHEN date >= date('now', '-13 days') THEN messages ELSE 0 END) as d14_msg,
      SUM(CASE WHEN date >= date('now', '-13 days') THEN voice_seconds ELSE 0 END) as d14_vc,
      SUM(messages) as d30_msg,
      SUM(voice_seconds) as d30_vc
    FROM user_activity
    WHERE guild_id = ? AND user_id = ? AND date >= date('now', '-29 days')
  `);

  _getServerRanksMsgStmt = db.prepare(`
    SELECT count(*) as rank FROM (
      SELECT user_id, SUM(messages) as total FROM user_activity
      WHERE guild_id = ? AND date >= date('now', '-29 days')
      GROUP BY user_id
      HAVING total > (
        SELECT SUM(messages) FROM user_activity 
        WHERE guild_id = ? AND user_id = ? AND date >= date('now', '-29 days')
      )
    )
  `);

  _getServerRanksVcStmt = db.prepare(`
    SELECT count(*) as rank FROM (
      SELECT user_id, SUM(voice_seconds) as total FROM user_activity
      WHERE guild_id = ? AND date >= date('now', '-29 days')
      GROUP BY user_id
      HAVING total > (
        SELECT SUM(voice_seconds) FROM user_activity 
        WHERE guild_id = ? AND user_id = ? AND date >= date('now', '-29 days')
      )
    )
  `);

  _getUserCheckStmt = db.prepare(`
    SELECT SUM(messages) as m, SUM(voice_seconds) as v 
    FROM user_activity 
    WHERE guild_id = ? AND user_id = ? AND date >= date('now', '-29 days')
  `);

  _getTopMsgChannelsStmt = db.prepare(`
    SELECT channel_id, SUM(messages) as total FROM channel_activity
    WHERE guild_id = ? AND user_id = ? AND date >= date('now', '-29 days') AND messages > 0
    GROUP BY channel_id
    ORDER BY total DESC
    LIMIT 3
  `);

  _getTopVcChannelsStmt = db.prepare(`
    SELECT channel_id, SUM(voice_seconds) as total FROM channel_activity
    WHERE guild_id = ? AND user_id = ? AND date >= date('now', '-29 days') AND voice_seconds > 0
    GROUP BY channel_id
    ORDER BY total DESC
    LIMIT 3
  `);

  _getChartDataStmt = db.prepare(`
    SELECT date, messages, voice_seconds 
    FROM user_activity 
    WHERE guild_id = ? AND user_id = ? AND date >= date('now', '-29 days')
    ORDER BY date ASC
  `);

  _getServerOverviewStatsStmt = db.prepare(`
    SELECT 
      SUM(CASE WHEN date = date('now') THEN messages ELSE 0 END) as d1_msg,
      SUM(CASE WHEN date = date('now') THEN voice_seconds ELSE 0 END) as d1_vc,
      COUNT(DISTINCT CASE WHEN date = date('now') AND (messages > 0 OR voice_seconds > 0) THEN user_id ELSE NULL END) as d1_contributors,

      SUM(CASE WHEN date >= date('now', '-6 days') THEN messages ELSE 0 END) as d7_msg,
      SUM(CASE WHEN date >= date('now', '-6 days') THEN voice_seconds ELSE 0 END) as d7_vc,
      COUNT(DISTINCT CASE WHEN date >= date('now', '-6 days') AND (messages > 0 OR voice_seconds > 0) THEN user_id ELSE NULL END) as d7_contributors,

      SUM(CASE WHEN date >= date('now', '-13 days') THEN messages ELSE 0 END) as d14_msg,
      SUM(CASE WHEN date >= date('now', '-13 days') THEN voice_seconds ELSE 0 END) as d14_vc,
      COUNT(DISTINCT CASE WHEN date >= date('now', '-13 days') AND (messages > 0 OR voice_seconds > 0) THEN user_id ELSE NULL END) as d14_contributors
    FROM user_activity
    WHERE guild_id = ? AND date >= date('now', '-13 days')
  `);

  _getTopMsgMemberStmt = db.prepare(`
    SELECT user_id, SUM(messages) as total FROM user_activity
    WHERE guild_id = ? AND date >= date('now', '-13 days') AND messages > 0
    GROUP BY user_id ORDER BY total DESC LIMIT 1
  `);

  _getTopVcMemberStmt = db.prepare(`
    SELECT user_id, SUM(voice_seconds) as total FROM user_activity
    WHERE guild_id = ? AND date >= date('now', '-13 days') AND voice_seconds > 0
    GROUP BY user_id ORDER BY total DESC LIMIT 1
  `);

  _getTopMsgChannelStmt = db.prepare(`
    SELECT channel_id, SUM(messages) as total FROM channel_activity
    WHERE guild_id = ? AND date >= date('now', '-13 days') AND messages > 0
    GROUP BY channel_id ORDER BY total DESC LIMIT 1
  `);

  _getTopVcChannelStmt = db.prepare(`
    SELECT channel_id, SUM(voice_seconds) as total FROM channel_activity
    WHERE guild_id = ? AND date >= date('now', '-13 days') AND voice_seconds > 0
    GROUP BY channel_id ORDER BY total DESC LIMIT 1
  `);

  _getOverviewChartRowsStmt = db.prepare(`
    SELECT date, SUM(messages) as messages, SUM(voice_seconds) as voice_seconds
    FROM user_activity
    WHERE guild_id = ? AND date >= date('now', '-13 days')
    GROUP BY date
    ORDER BY date ASC
  `);

  _getTopMembersStmt = db.prepare(`
    SELECT user_id, SUM(messages) as total
    FROM user_activity
    WHERE guild_id = ? AND date >= date('now', '-13 days') AND messages > 0
    GROUP BY user_id
    ORDER BY total DESC
    LIMIT ?
  `);

  _getTopVoiceMembersStmt = db.prepare(`
    SELECT user_id, SUM(voice_seconds) as total
    FROM user_activity
    WHERE guild_id = ? AND date >= date('now', '-13 days') AND voice_seconds > 0
    GROUP BY user_id
    ORDER BY total DESC
    LIMIT ?
  `);

  _getTopInvitesStmt = db.prepare(`
    SELECT user_id, regular, leaves, fake, (regular - leaves - fake) as net
    FROM user_invites
    WHERE guild_id = ? AND (regular - leaves - fake) > 0
    ORDER BY net DESC
    LIMIT ?
  `);

  _getUserInvitesStmt = db.prepare(`
    SELECT regular, leaves, fake, (regular - leaves - fake) as net
    FROM user_invites
    WHERE guild_id = ? AND user_id = ?
  `);
}

// Buffered delta queues to batch SQLite writes into periodic transactions (50x+ fewer disk locks)
const _bufUserActivity = new Map();
const _bufChannelActivity = new Map();
const _bufDailyActivity = new Map();
const _statbotStmtCache = new Map();
let _upsertUserDeltaStmt = null;
let _upsertChanDeltaStmt = null;
let _upsertDailyDeltaStmt = null;
let _flushDeltaTx = null;
let _flushInterval = null;

function ensureDeltaPrepared() {
  if (!db || !db.open || _flushDeltaTx) return;
  _upsertUserDeltaStmt = db.prepare(`
    INSERT INTO user_activity (guild_id, user_id, date, messages, voice_seconds, reactions, links)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(guild_id, user_id, date)
    DO UPDATE SET
      messages = messages + excluded.messages,
      voice_seconds = voice_seconds + excluded.voice_seconds,
      reactions = reactions + excluded.reactions,
      links = links + excluded.links;
  `);
  _upsertChanDeltaStmt = db.prepare(`
    INSERT INTO channel_activity (guild_id, user_id, channel_id, date, messages, voice_seconds, reactions, links)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(guild_id, user_id, channel_id, date)
    DO UPDATE SET
      messages = messages + excluded.messages,
      voice_seconds = voice_seconds + excluded.voice_seconds,
      reactions = reactions + excluded.reactions,
      links = links + excluded.links;
  `);
  _upsertDailyDeltaStmt = db.prepare(`
    INSERT INTO server_activity_daily (guild_id, date, messages, voice_seconds, reactions, links)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(guild_id, date)
    DO UPDATE SET
      messages = messages + excluded.messages,
      voice_seconds = voice_seconds + excluded.voice_seconds,
      reactions = reactions + excluded.reactions,
      links = links + excluded.links;
  `);
  _flushDeltaTx = db.transaction((users, chans, dailies) => {
    for (const u of users) {
      _upsertUserDeltaStmt.run(u.guildId, u.userId, u.dateStr, u.msg, u.vc, u.rx, u.link);
    }
    for (const c of chans) {
      _upsertChanDeltaStmt.run(c.guildId, c.userId, c.channelId, c.dateStr, c.msg, c.vc, c.rx, c.link);
    }
    for (const d of dailies) {
      _upsertDailyDeltaStmt.run(d.guildId, d.dateStr, d.msg, d.vc, d.rx, d.link);
    }
  });
}

export function flushActivityBuffer() {
  if (_bufUserActivity.size === 0 && _bufChannelActivity.size === 0 && _bufDailyActivity.size === 0) return;
  try {
    ensureDeltaPrepared();
    if (!_flushDeltaTx) return;
    const users = Array.from(_bufUserActivity.values());
    const chans = Array.from(_bufChannelActivity.values());
    const dailies = Array.from(_bufDailyActivity.values());
    _bufUserActivity.clear();
    _bufChannelActivity.clear();
    _bufDailyActivity.clear();
    _flushDeltaTx(users, chans, dailies);
  } catch (e) {
    console.error('[StatsDB] Error flushing activity buffer:', e);
  }
}

function queueActivityDelta(guildId, userId, channelId, field, amount = 1) {
  if (!guildId || !amount) return;
  const dateStr = new Date().toISOString().slice(0, 10);

  if (userId) {
    const uKey = `${guildId}\0${userId}\0${dateStr}`;
    let u = _bufUserActivity.get(uKey);
    if (!u) {
      u = { guildId, userId, dateStr, msg: 0, vc: 0, rx: 0, link: 0 };
      _bufUserActivity.set(uKey, u);
    }
    u[field] += amount;
  }

  if (userId && channelId) {
    const cKey = `${guildId}\0${userId}\0${channelId}\0${dateStr}`;
    let c = _bufChannelActivity.get(cKey);
    if (!c) {
      c = { guildId, userId, channelId, dateStr, msg: 0, vc: 0, rx: 0, link: 0 };
      _bufChannelActivity.set(cKey, c);
    }
    c[field] += amount;
  }

  const dKey = `${guildId}\0${dateStr}`;
  let d = _bufDailyActivity.get(dKey);
  if (!d) {
    d = { guildId, dateStr, msg: 0, vc: 0, rx: 0, link: 0 };
    _bufDailyActivity.set(dKey, d);
  }
  d[field] += amount;
}

// Initialize on load
initDatabase();
if (!_flushInterval) {
  _flushInterval = setInterval(flushActivityBuffer, 2500);
  _flushInterval.unref?.();
}

export function checkpoint() {
  flushActivityBuffer();
  try {
    if (db && db.open) {
      db.pragma('wal_checkpoint(TRUNCATE)');
    }
  } catch (e) {
    console.warn('[StatsDB] Checkpoint warning:', e.message);
  }
}

export function close() {
  flushActivityBuffer();
  if (_flushInterval) {
    clearInterval(_flushInterval);
    _flushInterval = null;
  }
  _flushDeltaTx = null;
  _statbotStmtCache.clear();
  try {
    if (db && db.open) {
      checkpoint();
      db.close();
    }
  } catch (e) {
    console.warn('[StatsDB] Close warning:', e.message);
  }
}

export function reopen() {
  _flushDeltaTx = null;
  _statbotStmtCache.clear();
  initDatabase();
}

export function logMessage(guildId, userId, channelId) {
  queueActivityDelta(guildId, userId, channelId, 'msg', 1);
}

export function logVoice(guildId, userId, channelId, seconds) {
  if (seconds <= 0) return;
  queueActivityDelta(guildId, userId, channelId, 'vc', seconds);
}

export function logReaction(guildId, userId, channelId) {
  queueActivityDelta(guildId, userId, channelId, 'rx', 1);
}

export function logLink(guildId, userId, channelId) {
  queueActivityDelta(guildId, userId, channelId, 'link', 1);
}

export function pruneOldStats() {
  try {
    _pruneData.run();
    _pruneChannelData.run();
  } catch (e) {
    console.error('Error pruning old stats:', e);
  }
}

export function getUserStats(guildId, userId) {
  flushActivityBuffer();
  const row = _getUserStatsStmt ? _getUserStatsStmt.get(guildId, userId) : {};
  const data = row || {};
  return {
    msg_1d:  data.d1_msg  || 0,
    msg_7d:  data.d7_msg  || 0,
    msg_14d: data.d14_msg || 0,
    msg_30d: data.d30_msg || 0,
    vc_1d:   data.d1_vc   || 0,
    vc_7d:   data.d7_vc   || 0,
    vc_14d:  data.d14_vc  || 0,
    vc_30d:  data.d30_vc  || 0
  };
}

export function getServerRanks(guildId, userId) {
  flushActivityBuffer();
  const msgRankRow = _getServerRanksMsgStmt ? _getServerRanksMsgStmt.get(guildId, guildId, userId) : { rank: 0 };
  const vcRankRow = _getServerRanksVcStmt ? _getServerRanksVcStmt.get(guildId, guildId, userId) : { rank: 0 };
  const userCheck = _getUserCheckStmt ? _getUserCheckStmt.get(guildId, userId) : null;

  return {
    msg_rank: (userCheck && userCheck.m > 0) ? (msgRankRow.rank + 1) : null,
    vc_rank: (userCheck && userCheck.v > 0) ? (vcRankRow.rank + 1) : null
  };
}

export function getTopChannels(guildId, userId) {
  flushActivityBuffer();
  const msgChannels = _getTopMsgChannelsStmt ? _getTopMsgChannelsStmt.all(guildId, userId) : [];
  const vcChannels = _getTopVcChannelsStmt ? _getTopVcChannelsStmt.all(guildId, userId) : [];

  return {
    messages: msgChannels,
    voice: vcChannels
  };
}

export function getChartData(guildId, userId) {
  flushActivityBuffer();
  const rows = _getChartDataStmt ? _getChartDataStmt.all(guildId, userId) : [];

  const dataMap = {};
  for (const row of rows) {
    dataMap[row.date] = row;
  }

  const result = [];
  const today = new Date();
  for (let i = 29; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    const dateString = d.toISOString().split('T')[0];
    
    if (dataMap[dateString]) {
      result.push({
        date: dateString,
        messages: dataMap[dateString].messages || 0,
        voice_seconds: dataMap[dateString].voice_seconds || 0
      });
    } else {
      result.push({
        date: dateString,
        messages: 0,
        voice_seconds: 0
      });
    }
  }

  return result;
}

export function getServerOverviewStats(guildId) {
  flushActivityBuffer();
  const statsRow = _getServerOverviewStatsStmt ? (_getServerOverviewStatsStmt.get(guildId) || {}) : {};

  // Top Members
  const topMsgMember = _getTopMsgMemberStmt ? (_getTopMsgMemberStmt.get(guildId) || null) : null;
  const topVcMember = _getTopVcMemberStmt ? (_getTopVcMemberStmt.get(guildId) || null) : null;

  // Top Channels
  const topMsgChannel = _getTopMsgChannelStmt ? (_getTopMsgChannelStmt.get(guildId) || null) : null;
  const topVcChannel = _getTopVcChannelStmt ? (_getTopVcChannelStmt.get(guildId) || null) : null;

  // Chart Data
  const chartRows = _getOverviewChartRowsStmt ? _getOverviewChartRowsStmt.all(guildId) : [];

  const dataMap = {};
  for (const row of chartRows) {
    dataMap[row.date] = row;
  }

  const chart = [];
  const today = new Date();
  for (let i = 13; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    const dateString = d.toISOString().split('T')[0];
    
    if (dataMap[dateString]) {
      chart.push({
        date: dateString,
        messages: dataMap[dateString].messages || 0,
        voice_seconds: dataMap[dateString].voice_seconds || 0
      });
    } else {
      chart.push({
        date: dateString,
        messages: 0,
        voice_seconds: 0
      });
    }
  }

  return {
    overview: {
      d1_msg: statsRow.d1_msg || 0,
      d1_vc: statsRow.d1_vc || 0,
      d1_contributors: statsRow.d1_contributors || 0,
      d7_msg: statsRow.d7_msg || 0,
      d7_vc: statsRow.d7_vc || 0,
      d7_contributors: statsRow.d7_contributors || 0,
      d14_msg: statsRow.d14_msg || 0,
      d14_vc: statsRow.d14_vc || 0,
      d14_contributors: statsRow.d14_contributors || 0
    },
    topMembers: {
      messages: topMsgMember,
      voice: topVcMember
    },
    topChannels: {
      messages: topMsgChannel,
      voice: topVcChannel
    },
    chart
  };
}

export function getTopMembers(guildId, limit = 10) {
  return _getTopMembersStmt ? _getTopMembersStmt.all(guildId, limit) : [];
}

export function getTopVoiceMembers(guildId, limit = 10) {
  return _getTopVoiceMembersStmt ? _getTopVoiceMembersStmt.all(guildId, limit) : [];
}

// ============================================================
// INVITE TRACKING
// ============================================================

export function syncRetroactiveInvites(guildId, inviterId, amount) {
  try {
    _syncInvites.run(guildId, inviterId, amount);
  } catch(e) {}
}

export function logInvite(guildId, inviterId, joinedUserId) {
  try {
    _logInvite.run(guildId, inviterId);
    _recordJoin.run(guildId, joinedUserId, inviterId);
    if (_logDailyJoin) _logDailyJoin.run(guildId);
  } catch (err) {
    console.error('Database Error [logInvite]:', err);
  }
}

export function logLeave(guildId, leavingUserId) {
  try {
    const row = _getInviter.get(guildId, leavingUserId);
    if (row && row.inviter_id) {
      _logLeave.run(guildId, row.inviter_id);
    }
    if (_logDailyLeave) _logDailyLeave.run(guildId);
  } catch (err) {
    console.error('Database Error [logLeave]:', err);
  }
}

function getStatbotStmts(tfKey, dateClause) {
  if (!_statbotStmtCache.has(tfKey) && db && db.open) {
    _statbotStmtCache.set(tfKey, {
      firstRow: db.prepare(`SELECT MIN(date) as first_date FROM server_activity_daily WHERE guild_id = ?`),
      msg: db.prepare(`
        SELECT COALESCE(SUM(messages), 0) as timeframe_msg,
               COALESCE(SUM(CASE WHEN date = date('now') THEN messages ELSE 0 END), 0) as today_msg
        FROM user_activity WHERE guild_id = ? AND ${dateClause}`),
      vc: db.prepare(`
        SELECT COALESCE(SUM(voice_seconds), 0) as timeframe_vc,
               COALESCE(SUM(CASE WHEN date = date('now') THEN voice_seconds ELSE 0 END), 0) as today_vc
        FROM user_activity WHERE guild_id = ? AND ${dateClause}`),
      activeUser: db.prepare(`
        SELECT COUNT(DISTINCT user_id) as active_count
        FROM user_activity WHERE guild_id = ? AND ${dateClause} AND (messages > 0 OR voice_seconds > 0)`),
      dailyActive: db.prepare(`
        SELECT date, COUNT(DISTINCT user_id) as day_active
        FROM user_activity WHERE guild_id = ? AND ${dateClause} AND (messages > 0 OR voice_seconds > 0)
        GROUP BY date`),
      topMsg: db.prepare(`
        SELECT user_id, SUM(messages) as total FROM user_activity
        WHERE guild_id = ? AND ${dateClause} AND messages > 0
        GROUP BY user_id ORDER BY total DESC LIMIT 3`),
      topVc: db.prepare(`
        SELECT user_id, SUM(voice_seconds) as total FROM user_activity
        WHERE guild_id = ? AND ${dateClause} AND voice_seconds > 0
        GROUP BY user_id ORDER BY total DESC LIMIT 3`),
      rx: db.prepare(`
        SELECT COALESCE(SUM(reactions), 0) as timeframe_rx,
               (SELECT COALESCE(SUM(reactions), 0) FROM server_activity_daily WHERE guild_id = ?) as all_rx
        FROM server_activity_daily WHERE guild_id = ? AND ${dateClause}`),
      link: db.prepare(`
        SELECT COALESCE(SUM(links), 0) as timeframe_links,
               (SELECT COALESCE(SUM(links), 0) FROM server_activity_daily WHERE guild_id = ?) as all_links
        FROM server_activity_daily WHERE guild_id = ? AND ${dateClause}`),
      member: db.prepare(`
        SELECT COALESCE(SUM(joins), 0) as joined, COALESCE(SUM(leaves), 0) as left
        FROM server_activity_daily WHERE guild_id = ? AND ${dateClause}`),
      invFallback: db.prepare(`
        SELECT COALESCE(SUM(regular), 0) as total_joined, COALESCE(SUM(leaves), 0) as total_left
        FROM user_invites WHERE guild_id = ?`),
      firstDate: db.prepare(`SELECT MIN(date) as first_date FROM user_activity WHERE guild_id = ?`)
    });
  }
  return _statbotStmtCache.get(tfKey) || null;
}

export function getServerStatbotStats(guildId, timeframe = '7d') {
  flushActivityBuffer();
  let dateClause = "date >= date('now', '-6 days')";
  let daysCount = 7;
  let tfKey = '7D';

  if (timeframe === '24h') {
    dateClause = "date >= date('now', '-1 day')";
    daysCount = 1;
    tfKey = '24H';
  } else if (timeframe === '30d') {
    dateClause = "date >= date('now', '-29 days')";
    daysCount = 30;
    tfKey = '30D';
  } else if (timeframe === 'all') {
    dateClause = "1=1";
    tfKey = 'ALL';
  }

  const stmts = getStatbotStmts(tfKey, dateClause);
  if (timeframe === 'all') {
    const firstRow = stmts ? stmts.firstRow.get(guildId) : null;
    if (firstRow && firstRow.first_date) {
      const diffMs = Date.now() - new Date(firstRow.first_date).getTime();
      daysCount = Math.max(1, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));
    } else {
      daysCount = 1;
    }
  }

  // 1. Messages
  const msgRow = stmts ? (stmts.msg.get(guildId) || { timeframe_msg: 0, today_msg: 0 }) : { timeframe_msg: 0, today_msg: 0 };

  const totalMsg = msgRow.timeframe_msg || 0;
  const todayMsg = msgRow.today_msg || 0;
  const avgMsg = Math.round(totalMsg / daysCount);

  // 2. Voice
  const vcRow = stmts ? (stmts.vc.get(guildId) || { timeframe_vc: 0, today_vc: 0 }) : { timeframe_vc: 0, today_vc: 0 };

  const totalVc = vcRow.timeframe_vc || 0;
  const todayVc = vcRow.today_vc || 0;
  const avgVc = Math.round(totalVc / daysCount);

  // 3. Active Users
  const activeUserRow = stmts ? (stmts.activeUser.get(guildId) || { active_count: 0 }) : { active_count: 0 };
  const dailyActiveRows = stmts ? (stmts.dailyActive.all(guildId) || []) : [];

  const peakActive = dailyActiveRows.length > 0 ? Math.max(...dailyActiveRows.map(r => r.day_active)) : 0;
  const sumDailyActive = dailyActiveRows.reduce((acc, r) => acc + r.day_active, 0);
  const avgActive = (sumDailyActive / daysCount).toFixed(3);

  // 4. Top Message Members (Top 3)
  const topMsgMembers = stmts ? (stmts.topMsg.all(guildId) || []) : [];

  // 5. Top Voice Members (Top 3)
  const topVcMembers = stmts ? (stmts.topVc.all(guildId) || []) : [];

  // 6. Reactions
  const rxRow = stmts ? (stmts.rx.get(guildId, guildId) || { timeframe_rx: 0, all_rx: 0 }) : { timeframe_rx: 0, all_rx: 0 };

  const totalRx = rxRow.timeframe_rx || 0;
  const allRx = rxRow.all_rx || 0;
  const avgRx = (totalRx / daysCount).toFixed(3);

  // 7. Links
  const linkRow = stmts ? (stmts.link.get(guildId, guildId) || { timeframe_links: 0, all_links: 0 }) : { timeframe_links: 0, all_links: 0 };

  const totalLinks = linkRow.timeframe_links || 0;
  const allLinks = linkRow.all_links || 0;
  const avgLinks = (totalLinks / daysCount).toFixed(3);

  // 8. Joins & Leaves
  const memberRow = stmts ? (stmts.member.get(guildId) || { joined: 0, left: 0 }) : { joined: 0, left: 0 };

  let joined = memberRow.joined || 0;
  let left = memberRow.left || 0;

  if (joined === 0 && left === 0 && stmts) {
    const invRow = stmts.invFallback.get(guildId);
    if (invRow) {
      joined = invRow.total_joined || 0;
      left = invRow.total_left || 0;
    }
  }

  // 9. Tracking Since Date
  const firstDateRow = stmts ? stmts.firstDate.get(guildId) : null;
  const trackingSince = firstDateRow?.first_date || new Date().toISOString().split('T')[0];

  return {
    timeframe,
    tfKey,
    daysCount,
    messages: {
      total: totalMsg,
      avg: avgMsg,
      today: todayMsg
    },
    voice: {
      totalSeconds: totalVc,
      avgSeconds: avgVc,
      todaySeconds: todayVc
    },
    activeUsers: {
      active: activeUserRow.active_count || 0,
      avg: avgActive,
      peak: peakActive
    },
    topMsgMembers,
    topVcMembers,
    reactions: {
      total: totalRx,
      all: allRx,
      avg: avgRx
    },
    links: {
      total: totalLinks,
      all: allLinks,
      avg: avgLinks
    },
    members: {
      joined,
      left
    },
    trackingSince
  };
}

export function getTopInvites(guildId, limit = 10) {
  return _getTopInvitesStmt ? _getTopInvitesStmt.all(guildId, limit) : [];
}

export function getUserInvites(guildId, userId) {
  return _getUserInvitesStmt ? (_getUserInvitesStmt.get(guildId, userId) || { regular: 0, leaves: 0, fake: 0, net: 0 }) : { regular: 0, leaves: 0, fake: 0, net: 0 };
}


export function getDatabaseInstance() {
  return db;
}

export default {
  getDatabaseInstance,
  logMessage,
  logVoice,
  logReaction,
  logLink,
  pruneOldStats,
  getUserStats,
  getServerRanks,
  getTopChannels,
  getChartData,
  getServerOverviewStats,
  getServerStatbotStats,
  getTopMembers,
  getTopVoiceMembers,
  logInvite,
  logLeave,
  getTopInvites,
  getUserInvites,
  syncRetroactiveInvites,
  checkpoint,
  close,
  reopen
};
