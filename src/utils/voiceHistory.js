/**
 * Tracks per-member voice channel transitions and mass-move batches per guild
 * so conversational commands ("pull back", "move everyone to their previous original vcs",
 * "whoever were in general vc 3 move them back") restore accurate rooms instead of guessing.
 */

const MAX_TRANSITIONS_PER_USER = 8;
const HISTORY_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

// guildId -> Map<userId, Array<{ fromVcId, fromVcName, toVcId, toVcName, timestamp }>>
const guildVoiceHistory = new Map();
// guildId -> { destVcId, destVcName, timestamp, entries: [{ userId, fromVcId, fromVcName }] }
const guildMassMoveBatches = new Map();

function pruneHistory(list, now = Date.now()) {
  if (!Array.isArray(list)) return [];
  return list.filter(e => e && (now - e.timestamp) <= HISTORY_TTL_MS).slice(-MAX_TRANSITIONS_PER_USER);
}

export function recordVoiceTransition(guildId, userId, fromChannel, toChannel) {
  if (!guildId || !userId || !fromChannel?.id) return;
  if (fromChannel.id === toChannel?.id) return;

  let usersMap = guildVoiceHistory.get(guildId);
  if (!usersMap) {
    usersMap = new Map();
    guildVoiceHistory.set(guildId, usersMap);
  }

  const now = Date.now();
  const list = pruneHistory(usersMap.get(userId), now);
  list.push({
    fromVcId: fromChannel.id,
    fromVcName: fromChannel.name || fromChannel.id,
    toVcId: toChannel?.id || null,
    toVcName: toChannel?.name || null,
    timestamp: now
  });
  usersMap.set(userId, list.slice(-MAX_TRANSITIONS_PER_USER));
}

export function recordMassMoveBatch(guildId, destVc, entries = []) {
  if (!guildId || !destVc?.id || !Array.isArray(entries) || entries.length === 0) return;
  guildMassMoveBatches.set(guildId, {
    destVcId: destVc.id,
    destVcName: destVc.name || destVc.id,
    timestamp: Date.now(),
    entries: entries.map(e => ({
      userId: e.userId,
      fromVcId: e.fromVcId,
      fromVcName: e.fromVcName || e.fromVcId
    }))
  });
}

export function getLastMassMoveBatch(guildId) {
  const batch = guildMassMoveBatches.get(guildId);
  if (!batch) return null;
  if (Date.now() - batch.timestamp > HISTORY_TTL_MS) {
    guildMassMoveBatches.delete(guildId);
    return null;
  }
  return batch;
}

/**
 * Resolves a member's recorded previous VC.
 * If filterFromVcId is specified, searches the rolling history for transitions originating from that VC.
 */
export function getMemberPreviousVc(guildId, userId, { currentVcId = null, filterFromVcId = null } = {}) {
  const now = Date.now();
  const usersMap = guildVoiceHistory.get(guildId);
  const history = usersMap ? pruneHistory(usersMap.get(userId), now) : [];
  if (usersMap && history.length > 0) usersMap.set(userId, history);

  if (filterFromVcId) {
    if (currentVcId === filterFromVcId) return null;
    for (let i = history.length - 1; i >= 0; i--) {
      if (history[i].fromVcId === filterFromVcId) {
        return { vcId: history[i].fromVcId, vcName: history[i].fromVcName, timestamp: history[i].timestamp };
      }
    }
    const batch = getLastMassMoveBatch(guildId);
    const batchHit = batch?.entries?.find(e => e.userId === userId && e.fromVcId === filterFromVcId);
    if (batchHit) {
      return { vcId: batchHit.fromVcId, vcName: batchHit.fromVcName, timestamp: batch.timestamp };
    }
    return null;
  }

  // Prefer the transition that specifically brought the member into their current VC
  if (currentVcId) {
    for (let i = history.length - 1; i >= 0; i--) {
      const e = history[i];
      if (e.toVcId === currentVcId && e.fromVcId && e.fromVcId !== currentVcId) {
        return { vcId: e.fromVcId, vcName: e.fromVcName, timestamp: e.timestamp };
      }
    }
  }

  for (let i = history.length - 1; i >= 0; i--) {
    const e = history[i];
    if (e.fromVcId && e.fromVcId !== currentVcId) {
      return { vcId: e.fromVcId, vcName: e.fromVcName, timestamp: e.timestamp };
    }
  }

  const batch = getLastMassMoveBatch(guildId);
  const batchHit = batch?.entries?.find(e => e.userId === userId && e.fromVcId && e.fromVcId !== currentVcId);
  if (batchHit) {
    return { vcId: batchHit.fromVcId, vcName: batchHit.fromVcName, timestamp: batch.timestamp };
  }
  return null;
}

export function getGuildRecentVoiceMovesSummary(guild, limit = 10) {
  if (!guild?.id) return [];
  const now = Date.now();
  const usersMap = guildVoiceHistory.get(guild.id);
  if (!usersMap || usersMap.size === 0) return [];

  const entries = [];
  for (const [uid, rawList] of usersMap.entries()) {
    const list = pruneHistory(rawList, now);
    if (list.length === 0) continue;
    const latest = list[list.length - 1];
    const mbr = guild.members?.cache?.get(uid);
    const name = mbr?.displayName || mbr?.user?.username || uid;
    const nowIn = mbr?.voice?.channel?.name || 'Disconnected';
    entries.push({
      ts: latest.timestamp,
      line: `${name} (${uid}): moved "${latest.fromVcName}" -> "${latest.toVcName || 'Disconnected'}" (currently in: ${nowIn})`
    });
  }

  return entries
    .sort((a, b) => b.ts - a.ts)
    .slice(0, limit)
    .map(e => e.line);
}
