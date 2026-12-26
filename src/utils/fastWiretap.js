import { AuditLogEvent, ChannelType, PermissionsBitField } from 'discord.js';
import { isBotOwnerSync, formatUserLink, logToSecurityChannel } from './helpers.js';
import cv2 from '../cv2.js';
import { extractRoleIdsFromChanges, findDangerousOnboardingRoleIds, auditAndNeutralizeOnboarding } from './onboardingGuard.js';
import { 
  hasDangerousPerms,
  DANGEROUS_PERMS,
  rawBan, 
  rawChannelDelete, 
  rawRoleDelete,
  rawDeleteWebhook,
  rawUnban,
  queueVictimUnban,
  rawVanityReclaim,
  rawDeleteInvite,
  rawDeleteSoundboardSound,
  rawDeleteSticker,
  upsertSoundboardSnapshot,
  getSoundboardSnapshot,
  removeSoundboardSnapshot,
  fetchDiscordCdnBytes,
  rawRestoreSoundboardSound,
  queueAssetRestore,
  rawClearTimeout,
  isCondemned, 
  condemn, 
  uncondemn,
  clearSelfBan,
  hasRoleWhitelist,
  markAuthorizedUnban,
  isRecentSelfBan,
  isRecentSelfUnban,
  trackSelfBan,
  trackSelfUnban,
  setGuildUnderAttack, 
  isGuildUnderAttack,
  canFetchRestAudit,
  recordAuditEntry,
  isProtectedSystemChannel,
  isAuthorized,
  isBotAuthorized,
  cascadeToInviter,
  checkGlobalBurst,
  cacheDeletedItem,
  deletedCache,
  getChannelSnapshot,
  getRoleSnapshot,
  isChannelRestoring,
  suppressGuildChannelReorder,
  removeChannelFromSnapshot,
  removeRoleFromSnapshot,
  triggerSnapshotSync,
  isRestorationHandled,
  isPendingSelfCreate,
  markRestorationQueued,
  enqueueRestorationTask,
  restorationQueue,
  processRestorationQueue,
  executeIntelligentChannelRepair,
  executeIntelligentRoleRepair,
  trackInFlightPunishment,
  waitForInFlightPunishments,
  getRecentAuditEntry,
  waitForRingMatch,
  sharedFetchAuditLogs,
  handleAuditLogEntry,
  markAuditEntryHandled,
  botInviterMap,
  dispatcher,
  resolveBanFailureFallback,
  combatTelemetry
} from './antinuke.js';
import { initRawTlsLane } from './rawTlsBanLane.js';
import db from '../database.js';

const SENTINEL_CRITICAL_FLAGS = [
  PermissionsBitField.Flags.Administrator,
  PermissionsBitField.Flags.ManageRoles,
  PermissionsBitField.Flags.ManageChannels,
  PermissionsBitField.Flags.ManageGuild,
  PermissionsBitField.Flags.KickMembers,
  PermissionsBitField.Flags.BanMembers,
  PermissionsBitField.Flags.ModerateMembers,
  PermissionsBitField.Flags.ViewAuditLog,
  PermissionsBitField.Flags.ManageWebhooks
];

const DESTRUCTIVE_EVENTS = new Set([
  'GUILD_AUDIT_LOG_ENTRY_CREATE',
  'CHANNEL_DELETE',
  'CHANNEL_CREATE',
  'THREAD_CREATE',
  'THREAD_DELETE',
  'GUILD_ROLE_DELETE',
  'GUILD_ROLE_CREATE',
  'GUILD_BAN_ADD',
  'GUILD_BAN_REMOVE',
  'GUILD_MEMBER_ADD',
  'INVITE_CREATE',
  'GUILD_UPDATE',
  'WEBHOOKS_UPDATE',
  'GUILD_SOUNDBOARD_SOUND_CREATE',
  'GUILD_SOUNDBOARD_SOUND_UPDATE',
  'GUILD_SOUNDBOARD_SOUNDS_UPDATE',
  'GUILD_SOUNDBOARD_SOUND_DELETE'
]);

// Helper: Resolves with the FIRST truthy non-null value (unlike Promise.race which aborts on early null timeout)
function raceFirstTruthy(promises) {
  return new Promise((resolve) => {
    if (!Array.isArray(promises) || promises.length === 0) return resolve(null);
    let settled = false;
    let remaining = promises.length;
    for (const p of promises) {
      Promise.resolve(p)
        .then((val) => {
          if (!settled && val) {
            settled = true;
            resolve(val);
          }
        })
        .catch(() => null)
        .finally(() => {
          remaining--;
      if (!settled && remaining <= 0) {
        settled = true;
        resolve(null);
      }
    });
  }
});
}

// Track newly joined bot IDs immediately at 0ms (prevents REST fetch stall if a brand-new nuke bot strikes before cache settles)
const knownBotIds = new Set();
function rememberBotId(id) {
  if (!id) return;
  knownBotIds.add(id);
  if (knownBotIds.size > 5000) {
    const oldest = knownBotIds.values().next().value;
    if (oldest) knownBotIds.delete(oldest);
  }
}

// Helper: Resolves cached member in 0ms; skips REST fetch synchronously for bots (bots never inherit role whitelists)
// and fetches humans ONLY when guild has role-based whitelists covering modKey and member is uncached.
async function resolveActorForWhitelist(guild, executorId, fallbackObj, modKey = null) {
  if (!guild || !executorId) return fallbackObj;
  const cached = guild.members?.cache?.get?.(executorId);
  if (cached) return cached;
  if (fallbackObj?.bot === true || knownBotIds.has(executorId)) return fallbackObj;
  if (hasRoleWhitelist(guild.id, modKey) && typeof guild.members?.fetch === 'function') {
    const fetched = await guild.members.fetch(executorId).catch(() => null);
    if (fetched) return fetched;
  }
  return fallbackObj;
}

const TRANSIENT_BAN_RETRY_DELAYS = [250, 650, 1400];
function isTransientBanStatus(statusCode) {
  return statusCode === 429 || statusCode >= 500 || statusCode === 0;
}

function scheduleTransientBanRetry(guild, executorId, token, reason, actionType, logTag, attempt = 0) {
  if (!guild?.id || !executorId || !token || attempt >= TRANSIENT_BAN_RETRY_DELAYS.length) {
    if (guild?.id && executorId) uncondemn(guild.id, executorId);
    return Promise.resolve(false);
  }
  const actStr = String(actionType || '');
  const isBotAddRetry = /bot_?add/i.test(actStr) || actStr === 'GUILD_AUDIT_LOG (28)' || actStr.startsWith('GUILD_AUDIT_LOG (28)');
  const delayMs = TRANSIENT_BAN_RETRY_DELAYS[attempt];
  condemn(guild.id, executorId, delayMs + 800, { allowExtraOwner: isBotAddRetry });
  const retryPromise = new Promise((resolve) => {
    const timer = setTimeout(async () => {
      try {
        if (executorId === guild.ownerId || executorId === guild.client?.user?.id || isBotOwnerSync(executorId)) {
          uncondemn(guild.id, executorId);
          return resolve(false);
        }
        if (!isBotAddRetry && db.isExtraOwner(guild.id, executorId)) {
          uncondemn(guild.id, executorId);
          return resolve(false);
        }
        if (!isBotAddRetry && isAuthorized(guild, guild.members?.cache?.get?.(executorId) || { id: executorId }, 'all', { consume: false })) {
          uncondemn(guild.id, executorId);
          return resolve(false);
        }
        if (isRecentSelfUnban(guild.id, executorId)) {
          uncondemn(guild.id, executorId);
          return resolve(false);
        }
        let lastStatus = 0;
        const ok = await rawBan(guild.id, executorId, token, reason, {
          actionType: `${actionType}_RETRY_${attempt + 1}`,
          onResult: (code) => { lastStatus = code; }
        }).catch(() => false);
        if (ok) {
          console.log(`[ATHENA WIRETAP] ⚡ ${logTag}: Transient retry #${attempt + 1} banned ${executorId}!`);
          return resolve(true);
        }
        if (isTransientBanStatus(lastStatus)) {
          return resolve(await scheduleTransientBanRetry(guild, executorId, token, reason, actionType, logTag, attempt + 1));
        }
        const fb = await resolveBanFailureFallback(guild, executorId, reason).catch(() => 'Total failure');
        if (fb.startsWith('Hierarchy blocked')) {
          uncondemn(guild.id, executorId);
          condemn(guild.id, executorId, 5_000);
        } else {
          uncondemn(guild.id, executorId);
        }
        return resolve(false);
      } catch {
        uncondemn(guild.id, executorId);
        return resolve(false);
      }
    }, delayMs);
    timer.unref?.();
  });
  // Keep the ban-first barrier locked until the transient retry completes so unbans/restores never starve the killshot!
  if (attempt === 0) trackInFlightPunishment(guild.id, retryPromise);
  return retryPromise;
}

// Coalesced WS-ring + multi-step REST audit lookup so single immediate stale audit fetches never lose attackers
function runWiretapBanWithFallback(guild, executorId, token, reason, actionType, logTag) {
  const startTime = performance.now();
  const promise = (async () => {
    let lastStatus = 0;
    const ok = await rawBan(guild.id, executorId, token, reason, {
      actionType,
      onResult: (code) => { lastStatus = code; }
    }).catch(() => false);
    const elapsedMs = (performance.now() - startTime).toFixed(1);
    if (ok) {
      console.log(`[ATHENA WIRETAP] ⚡ ${logTag}: Banned ${executorId} in ${elapsedMs}ms!`);
      return true;
    }
    const fallbackResult = await resolveBanFailureFallback(guild, executorId, reason).catch(err => `Total failure (${err?.message || 'error'})`);
    console.warn(`[ATHENA WIRETAP] ⚠️ ${logTag} rawBan failed for ${executorId} (${elapsedMs}ms, status=${lastStatus}) -> ${fallbackResult}`);
    if (isTransientBanStatus(lastStatus) && !fallbackResult.startsWith('Permanently Banned') && !fallbackResult.startsWith('Hierarchy blocked')) {
      await scheduleTransientBanRetry(guild, executorId, token, reason, actionType, logTag, 0);
    } else if (fallbackResult.startsWith('Hierarchy blocked') || fallbackResult.startsWith('Total failure')) {
      uncondemn(guild.id, executorId);
      condemn(guild.id, executorId, 5_000);
    }
    return false;
  })();
  trackInFlightPunishment(guild.id, promise);
  return promise;
}

function raceAuditExecutor(guild, auditEvt, targetId, modKey, token, allowAuthorized = Boolean(targetId)) {
  const racers = [
    waitForRingMatch(guild, auditEvt, targetId, modKey, 800, allowAuthorized)
  ];
  if (canFetchRestAudit(guild.id, auditEvt, 300)) {
    racers.push((async () => {
      const delays = [0, 20];
      for (let i = 0; i < delays.length; i++) {
        if (delays[i] > 0) await new Promise(r => setTimeout(r, delays[i]));
        const ringNow = getRecentAuditEntry(guild.id, auditEvt, targetId);
        if (ringNow?.executor && (!targetId || ringNow.targetId === targetId)) return ringNow.executor;
        const data = await sharedFetchAuditLogs(guild.id, token, auditEvt).catch(() => null);
        const nowMs = Date.now();
        const entry = data?.audit_log_entries?.find(e =>
          (!targetId || e.target_id === targetId) &&
          (nowMs - (Number(BigInt(e.id) >> 22n) + 1420070400000) < 15000)
        );
        if (entry?.user_id) {
          const u = data?.users?.find(usr => usr.id === entry.user_id);
          return u
            ? { id: u.id, bot: Boolean(u.bot) }
            : { id: entry.user_id, bot: Boolean(guild.members.cache.get(entry.user_id)?.user?.bot) };
        }
      }
      return null;
    })());
  }
  return raceFirstTruthy(racers);
}

// Action types covering ALL 34 Anti-Nuke security modules
const DESTRUCTIVE_AUDIT_ACTIONS = new Set([
  AuditLogEvent.GuildUpdate,                        // 1
  AuditLogEvent.ChannelCreate,                      // 10
  AuditLogEvent.ChannelUpdate,                      // 11
  AuditLogEvent.ChannelDelete,                      // 12
  AuditLogEvent.ChannelOverwriteCreate,             // 13
  AuditLogEvent.ChannelOverwriteUpdate,             // 14
  AuditLogEvent.ChannelOverwriteDelete,             // 15
  AuditLogEvent.MemberKick,                         // 20
  AuditLogEvent.MemberPrune,                        // 21
  AuditLogEvent.MemberBanAdd,                       // 22
  AuditLogEvent.MemberBanRemove,                    // 23
  AuditLogEvent.MemberRoleUpdate,                   // 25
  AuditLogEvent.BotAdd,                             // 28
  AuditLogEvent.RoleCreate,                         // 30
  AuditLogEvent.RoleUpdate,                         // 31
  AuditLogEvent.RoleDelete,                         // 32
  AuditLogEvent.InviteDelete,                       // 42
  AuditLogEvent.WebhookCreate,                      // 50
  AuditLogEvent.WebhookUpdate,                      // 51
  AuditLogEvent.WebhookDelete,                      // 52
  AuditLogEvent.EmojiCreate,                        // 60
  AuditLogEvent.EmojiUpdate,                        // 61
  AuditLogEvent.EmojiDelete,                        // 62
  AuditLogEvent.IntegrationCreate,                  // 80
  AuditLogEvent.IntegrationUpdate,                  // 81
  AuditLogEvent.IntegrationDelete,                  // 82
  AuditLogEvent.StageInstanceCreate,                // 83
  AuditLogEvent.StageInstanceUpdate,                // 84
  AuditLogEvent.StageInstanceDelete,                // 85
  AuditLogEvent.GuildScheduledEventCreate,          // 100
  AuditLogEvent.GuildScheduledEventUpdate,          // 101
  AuditLogEvent.GuildScheduledEventDelete,          // 102
  AuditLogEvent.ThreadCreate,                       // 110
  AuditLogEvent.ThreadUpdate,                       // 111
  AuditLogEvent.ThreadDelete,                       // 112
  AuditLogEvent.ApplicationCommandPermissionUpdate, // 121
  AuditLogEvent.SoundboardSoundCreate,              // 130
  AuditLogEvent.SoundboardSoundUpdate,              // 131
  AuditLogEvent.SoundboardSoundDelete,              // 132
  AuditLogEvent.AutoModerationRuleCreate,           // 140
  AuditLogEvent.AutoModerationRuleUpdate,           // 141
  AuditLogEvent.AutoModerationRuleDelete,           // 142
  AuditLogEvent.StickerCreate,                      // 90
  AuditLogEvent.StickerUpdate,                      // 91
  AuditLogEvent.StickerDelete,                      // 92
  163, // OnboardingPromptCreate
  164, // OnboardingPromptUpdate
  165, // OnboardingPromptDelete
  166, // OnboardingCreate
  167  // OnboardingUpdate
]);

// Action to module mapping
const ACTION_TO_MODULE = {
  [AuditLogEvent.GuildUpdate]:                      'antiServerUpdate',
  163:                                              'antiOnboarding',
  164:                                              'antiOnboarding',
  165:                                              'antiOnboarding',
  166:                                              'antiOnboarding',
  167:                                              'antiOnboarding',
  [AuditLogEvent.ChannelCreate]:                    'antiChannelCreate',
  [AuditLogEvent.ChannelUpdate]:                    'antiChannelUpdate',
  [AuditLogEvent.ChannelDelete]:                    'antiChannelDelete',
  [AuditLogEvent.ChannelOverwriteCreate]:           'antiChannelPermUpdate',
  [AuditLogEvent.ChannelOverwriteUpdate]:           'antiChannelPermUpdate',
  [AuditLogEvent.ChannelOverwriteDelete]:           'antiChannelPermUpdate',
  [AuditLogEvent.ThreadCreate]:                     'antiChannelCreate',
  [AuditLogEvent.ThreadUpdate]:                     'antiChannelUpdate',
  [AuditLogEvent.ThreadDelete]:                     'antiChannelDelete',
  [AuditLogEvent.StageInstanceCreate]:              'antiServerUpdate',
  [AuditLogEvent.StageInstanceUpdate]:              'antiServerUpdate',
  [AuditLogEvent.StageInstanceDelete]:              'antiServerUpdate',
  [AuditLogEvent.MemberKick]:                       'antiKick',
  [AuditLogEvent.MemberPrune]:                      'antiMemberPurge',
  [AuditLogEvent.MemberBanAdd]:                     'antiBan',
  [AuditLogEvent.MemberBanRemove]:                  'antiUnban',
  [AuditLogEvent.MemberUpdate]:                     'antiTimeout',
  [AuditLogEvent.MemberRoleUpdate]:                 'antiMemberRoleUpdate',
  [AuditLogEvent.BotAdd]:                           'antiBotAdd',
  [AuditLogEvent.RoleCreate]:                       'antiRoleCreate',
  [AuditLogEvent.RoleUpdate]:                       'antiRoleUpdate',
  [AuditLogEvent.RoleDelete]:                       'antiRoleDelete',
  [AuditLogEvent.InviteDelete]:                     'antiInviteDelete',
  [AuditLogEvent.WebhookCreate]:                    'antiWebhooks',
  [AuditLogEvent.WebhookUpdate]:                    'antiWebhooks',
  [AuditLogEvent.WebhookDelete]:                    'antiWebhooks',
  [AuditLogEvent.EmojiCreate]:                      'antiEmojiCreate',
  [AuditLogEvent.EmojiUpdate]:                      'antiEmojiUpdate',
  [AuditLogEvent.EmojiDelete]:                      'antiEmojiDelete',
  [AuditLogEvent.IntegrationCreate]:                'antiAppCommands',
  [AuditLogEvent.IntegrationUpdate]:                'antiAppCommands',
  [AuditLogEvent.IntegrationDelete]:                'antiAppCommands',
  [AuditLogEvent.GuildScheduledEventCreate]:        'antiScheduledEvents',
  [AuditLogEvent.GuildScheduledEventUpdate]:        'antiScheduledEvents',
  [AuditLogEvent.GuildScheduledEventDelete]:        'antiScheduledEvents',
  [AuditLogEvent.ApplicationCommandPermissionUpdate]: 'antiAppCommands',
  [AuditLogEvent.SoundboardSoundCreate]:            'antiSoundboardCreate',
  [AuditLogEvent.SoundboardSoundUpdate]:            'antiSoundboardCreate',
  [AuditLogEvent.SoundboardSoundDelete]:            'antiSoundboardDelete',
  [AuditLogEvent.AutoModerationRuleCreate]:         'antiAutomodUpdate',
  [AuditLogEvent.AutoModerationRuleUpdate]:         'antiAutomodUpdate',
  [AuditLogEvent.AutoModerationRuleDelete]:         'antiAutomodUpdate',
  [AuditLogEvent.StickerCreate]:                    'antiEmojiCreate',
  [AuditLogEvent.StickerUpdate]:                    'antiEmojiUpdate',
  [AuditLogEvent.StickerDelete]:                    'antiEmojiDelete'
};

// Actions whose fast rollback is handled directly by wiretap post-ban barrier
const WIRETAP_ROLLBACK_ACTIONS = new Set([
  AuditLogEvent.WebhookCreate,
  AuditLogEvent.ChannelCreate,
  AuditLogEvent.ThreadCreate,
  AuditLogEvent.RoleCreate,
  AuditLogEvent.SoundboardSoundCreate,
  AuditLogEvent.StickerCreate,
  AuditLogEvent.MemberBanRemove,
  AuditLogEvent.MemberBanAdd,
  AuditLogEvent.BotAdd,
  AuditLogEvent.ChannelDelete,
  AuditLogEvent.RoleDelete
]);

// Delete-only events that require no per-item rollback once the attacker is already condemned
const NO_ROLLBACK_DELETE_ACTIONS = new Set([
  AuditLogEvent.EmojiDelete,
  AuditLogEvent.StickerDelete,
  AuditLogEvent.SoundboardSoundDelete,
  AuditLogEvent.InviteDelete,
  AuditLogEvent.AutoModerationRuleDelete,
  AuditLogEvent.GuildScheduledEventDelete,
  AuditLogEvent.WebhookDelete
]);

const processedAuditIds = new Set();
const processedPacketKeys = new Map(); // pKey -> expiryTimestamp
const recentWebhookScans = new Map();  // channelId -> expiryTimestamp
const pendingSoundboardAssets = new Map(); // `${guildId}:${soundId}` -> { meta, audioPromise }
const ACTIONS_NEEDING_CHANGES = new Set([
  AuditLogEvent.GuildUpdate,
  AuditLogEvent.RoleUpdate,
  AuditLogEvent.ChannelUpdate,
  AuditLogEvent.MemberRoleUpdate,
  AuditLogEvent.MemberUpdate,
  163,
  164,
  165,
  166,
  167
]);
const PACKET_DEDUPE_EVENTS = new Set([
  'CHANNEL_DELETE',
  'CHANNEL_CREATE',
  'THREAD_CREATE',
  'THREAD_DELETE',
  'GUILD_ROLE_DELETE',
  'GUILD_ROLE_CREATE',
  'GUILD_BAN_ADD',
  'GUILD_BAN_REMOVE',
  'INVITE_CREATE'
]);

export function attachWiretap(client) {
  const handleRawPacket = async (packet) => {
    if (!packet || !packet.t || !DESTRUCTIVE_EVENTS.has(packet.t)) return;

    const guildId = packet.d?.guild_id || packet.d?.id;
    if (!guildId) return;

    // Lightweight 0ms Soundboard metadata cache & instant CDN capture before Discord purges deleted audio
    if (packet.t === 'GUILD_SOUNDBOARD_SOUND_CREATE' || packet.t === 'GUILD_SOUNDBOARD_SOUND_UPDATE') {
      upsertSoundboardSnapshot(guildId, packet.d);
      return;
    }
    if (packet.t === 'GUILD_SOUNDBOARD_SOUNDS_UPDATE') {
      const list = Array.isArray(packet.d?.soundboard_sounds) ? packet.d.soundboard_sounds : [];
      for (const s of list) upsertSoundboardSnapshot(guildId, s);
      return;
    }
    if (packet.t === 'GUILD_SOUNDBOARD_SOUND_DELETE') {
      const sid = packet.d?.sound_id;
      if (sid) {
        const meta = getSoundboardSnapshot(guildId, sid);
        const cfg = db.getGuildConfig(guildId);
        if (meta && cfg?.securityEnabled && cfg?.antiNukeEnabled && cfg?.antinukeModules?.antiSoundboardDelete !== false) {
          const pKey = `${guildId}:${sid}`;
          pendingSoundboardAssets.set(pKey, {
            meta,
            audioPromise: fetchDiscordCdnBytes(`https://cdn.discordapp.com/soundboard-sounds/${sid}`, 512 * 1024, 3500)
          });
          const expTimer = setTimeout(() => pendingSoundboardAssets.delete(pKey), 60_000);
          expTimer.unref?.();
        }
      }
      return;
    }

    // Normalize & record audit log entries into 0ms ring FIRST (even before active-security early exit, for ServerLogs zero-REST lookup)
    if (packet.t === 'GUILD_AUDIT_LOG_ENTRY_CREATE') {
      const d = packet.d;
      if (d?.id) {
        if (processedAuditIds.has(d.id)) return;
        processedAuditIds.add(d.id);
        if (processedAuditIds.size > 3000) {
          const oldest = processedAuditIds.values().next().value;
          processedAuditIds.delete(oldest);
        }
      }

      const guild = client.guilds.cache.get(guildId);
      if (!guild) return;

      const executorId = d.user_id;
      const actionType = d.action_type;
      const targetId = d.target_id;
      const cachedMember = executorId ? guild.members.cache.get(executorId) : null;
      const cachedUser = executorId ? client.users.cache.get(executorId) : null;
      const isBotUser = Boolean(cachedUser?.bot ?? cachedMember?.user?.bot ?? (executorId && knownBotIds.has(executorId)));
      if (actionType === AuditLogEvent.BotAdd && targetId) rememberBotId(targetId);

      const executorObj = {
        id: executorId,
        tag: cachedUser?.tag || cachedMember?.user?.tag || `User (${executorId})`,
        username: cachedUser?.username || cachedMember?.user?.username || `User_${executorId}`,
        bot: isBotUser
      };

      const now = Date.now();
      const rawExtra = d.options
        ? {
            channelId: d.options.channel_id || null,
            channel: d.options.channel_id ? { id: d.options.channel_id } : null,
            count: d.options.count != null ? Number(d.options.count) : null
          }
        : null;
      const rawEntry = {
        id: d.id,
        action: actionType,
        executorId,
        targetId,
        executor: executorObj,
        extra: rawExtra,
        changes: Array.isArray(d.changes) ? d.changes : null,
        createdAt: now,
        reason: d.reason
      };

      const config = db.getGuildConfig(guildId);
      if (executorId && executorId === client.user.id) {
        recordAuditEntry(guildId, rawEntry);
        if (actionType === AuditLogEvent.MemberBanAdd && targetId) trackSelfBan(guildId, targetId);
        if (actionType === AuditLogEvent.MemberBanRemove && targetId) markAuthorizedUnban(guildId, targetId);
        return;
      }
      if (!config || !config.securityEnabled || !config.antiNukeEnabled || !executorId) {
        recordAuditEntry(guildId, rawEntry);
        return;
      }

      const mods = config.antinukeModules || {};

      // Respect scoped ModMode (authorized actor only), JTC/burn rooms, and Athena's own in-flight self-restorations
      // Note: Do NOT block ChannelDelete/RoleDelete on isRestorationHandled here — channelDelete/roleDelete mark queued
      // synchronously and might fire 1ms BEFORE GUILD_AUDIT_LOG_ENTRY_CREATE arrives!
      if (
        db.isModModeBypassed?.(guild, executorId) &&
        (
          actionType === AuditLogEvent.ChannelDelete ||
          actionType === AuditLogEvent.RoleDelete ||
          actionType === AuditLogEvent.ChannelUpdate ||
          actionType === AuditLogEvent.EmojiDelete
        )
      ) {
        recordAuditEntry(guildId, rawEntry);
        return;
      }
      if ((actionType === AuditLogEvent.ChannelDelete || actionType === AuditLogEvent.ChannelCreate || actionType === AuditLogEvent.ChannelUpdate) &&
          (db.isJtcTempChannel(targetId) || db.cache.burnRooms?.[targetId])) {
        recordAuditEntry(guildId, rawEntry);
        return;
      }
      if ((actionType === AuditLogEvent.ChannelCreate || actionType === AuditLogEvent.RoleCreate || actionType === AuditLogEvent.ThreadCreate) && isRestorationHandled(targetId)) {
        recordAuditEntry(guildId, rawEntry);
        return;
      }
      if (actionType === AuditLogEvent.ChannelUpdate && isChannelRestoring(targetId)) {
        recordAuditEntry(guildId, rawEntry);
        return;
      }

      // Synchronous 0ms Root-Authority Check BEFORE any changes mapping or async role fetches
      const isServerOwner = guild.ownerId === executorId;
      const isExtraOwner = db.isExtraOwner(guildId, executorId);
      const isBotOwner = isBotOwnerSync(executorId);
      if (isServerOwner || isBotOwner || (isExtraOwner && actionType !== AuditLogEvent.BotAdd)) {
        recordAuditEntry(guildId, rawEntry);
        if (actionType === AuditLogEvent.SoundboardSoundDelete && targetId) {
          removeSoundboardSnapshot(guildId, targetId);
          pendingSoundboardAssets.delete(`${guildId}:${targetId}`);
        }
        if (actionType === AuditLogEvent.MemberRoleUpdate && targetId && db.isExploitTainted?.(guildId, targetId)) {
          db.removeExploitTaint(guildId, targetId);
        }
        if (actionType === AuditLogEvent.MemberBanRemove && targetId) {
          markAuthorizedUnban(guildId, targetId);
        }
        if ((actionType === AuditLogEvent.ChannelDelete || actionType === AuditLogEvent.ThreadDelete) && targetId) {
          removeChannelFromSnapshot(guildId, targetId);
          suppressGuildChannelReorder(guildId, 5_000);
          triggerSnapshotSync(guild, 5_000);
        } else if (actionType === AuditLogEvent.ChannelCreate || actionType === AuditLogEvent.ThreadCreate || actionType === AuditLogEvent.ChannelUpdate) {
          suppressGuildChannelReorder(guildId, 5_000);
          triggerSnapshotSync(guild, 10_000);
        } else if (actionType === AuditLogEvent.RoleDelete && targetId) {
          removeRoleFromSnapshot(guildId, targetId);
          triggerSnapshotSync(guild, 5_000);
        }
        return;
      }
      if (actionType === AuditLogEvent.BotAdd && targetId && isBotAuthorized(guild, targetId, { consume: false })) {
        recordAuditEntry(guildId, rawEntry);
        return;
      }

      const needsChanges = ACTIONS_NEEDING_CHANGES.has(actionType);
      const rawChanges = needsChanges ? d.changes : null;
      const mappedChanges = (Array.isArray(rawChanges) && rawChanges.length > 0)
        ? rawChanges.map(c => ({
            key: c.key,
            old: c.old_value ?? c.old,
            new: c.new_value ?? c.new
          }))
        : [];
      rawEntry.changes = mappedChanges;
      let auditRecorded = false;
      const ensureAuditRecorded = () => {
        if (!auditRecorded) {
          auditRecorded = true;
          recordAuditEntry(guildId, rawEntry);
        }
      };

      // Module gate & precision change filtering BEFORE banning (collect ALL modified modules to prevent single-PATCH multi-attribute bypass!)
      let modKey = ACTION_TO_MODULE[actionType];
      const requiredModKeys = [];
      let roleNeedDangerousAuth = false;
      let roleNeedLinkedAuth = false;
      if (actionType === AuditLogEvent.GuildUpdate) {
        const isVanity = mappedChanges.some(c => c.key === 'vanity_url_code');
        const hasOtherGuildChange = mappedChanges.some(c => c.key !== 'vanity_url_code');
        if (isVanity && mods.antiVanitySteal !== false) requiredModKeys.push('antiVanitySteal');
        if ((hasOtherGuildChange || !isVanity) && mods.antiServerUpdate !== false) requiredModKeys.push('antiServerUpdate');
        if (requiredModKeys.length === 0) { ensureAuditRecorded(); return; }
        modKey = requiredModKeys[0];
      }

      if (actionType === AuditLogEvent.MemberBanAdd) {
        if (mods.antiBan === false && mods.antiMassBan === false) { ensureAuditRecorded(); return; }
        modKey = mods.antiBan !== false ? 'antiBan' : 'antiMassBan';
      } else if (actionType === AuditLogEvent.MemberKick) {
        if (mods.antiKick === false && mods.antiMemberPurge === false) { ensureAuditRecorded(); return; }
        modKey = mods.antiKick !== false ? 'antiKick' : 'antiMemberPurge';
      } else if (actionType === AuditLogEvent.RoleUpdate) {
        const pChange = mappedChanges.find(c => c.key === 'permissions');
        const nChange = mappedChanges.find(c => c.key === 'name');
        const posChange = mappedChanges.find(c => c.key === 'position');
        const cosmeticChange = mappedChanges.find(c => c.key === 'color' || c.key === 'hoist' || c.key === 'mentionable');
        const isSentinelOrBotRole = targetId && (
          targetId === config.firewallRoleId ||
          targetId === config.unbypassableRoleId ||
          targetId === config.athenFirewallRoleId ||
          targetId === config.athenaUnbypassableRoleId ||
          targetId === guild.members.me?.roles?.botRole?.id
        );
        if (pChange && (mods.antiRolePermUpdate !== false || isSentinelOrBotRole)) {
          const oldPerms = new PermissionsBitField(BigInt(pChange.old || 0));
          const newPerms = new PermissionsBitField(BigInt(pChange.new || 0));
          const escalated = DANGEROUS_PERMS.some(p => !oldPerms.has(p) && newPerms.has(p));
          const strippedSentinelPerm = isSentinelOrBotRole && SENTINEL_CRITICAL_FLAGS.some(p => oldPerms.has(p) && !newPerms.has(p));
          if (escalated || strippedSentinelPerm) {
            requiredModKeys.push('antiRolePermUpdate');
          }
        }
        if (posChange && (mods.antiRoleReorder !== false || isSentinelOrBotRole)) {
          requiredModKeys.push('antiRoleReorder');
        }
        if ((nChange || cosmeticChange) && (mods.antiRoleUpdate !== false || isSentinelOrBotRole)) {
          requiredModKeys.push('antiRoleUpdate');
        }
        if (requiredModKeys.length === 0) { ensureAuditRecorded(); return; }
        modKey = requiredModKeys[0];
      } else if (actionType === AuditLogEvent.ChannelUpdate) {
        const cpChange = mappedChanges.find(c => c.key === 'permission_overwrites');
        const cnChange = mappedChanges.find(c => c.key === 'name');
        const cposChange = mappedChanges.find(c => c.key === 'position');
        const hasOtherChannelSetting = mappedChanges.some(c =>
          c.key !== 'permission_overwrites' && c.key !== 'name' && c.key !== 'position'
        );
        if (cpChange && mods.antiChannelPermUpdate !== false) requiredModKeys.push('antiChannelPermUpdate');
        if (cnChange && mods.antiChannelNameMod !== false) requiredModKeys.push('antiChannelNameMod');
        if (cposChange && mods.antiChannelReorder !== false) requiredModKeys.push('antiChannelReorder');
        if (mods.antiChannelUpdate !== false && (hasOtherChannelSetting || mappedChanges.length === 0)) requiredModKeys.push('antiChannelUpdate');
        if (requiredModKeys.length === 0) { ensureAuditRecorded(); return; }
        modKey = requiredModKeys[0];
      } else if (actionType === AuditLogEvent.MemberRoleUpdate) {
        const roleRemoves = mappedChanges.find(c => c.key === '$remove')?.new || [];
        const sentinelIds = new Set([
          config.firewallRoleId,
          config.unbypassableRoleId,
          config.athenFirewallRoleId,
          config.athenaUnbypassableRoleId
        ].filter(Boolean));
        const isSelfSentinelStrip = Boolean(
          targetId === client.user.id &&
          Array.isArray(roleRemoves) &&
          roleRemoves.some(rObj => sentinelIds.has(rObj.id))
        );
        if (isSelfSentinelStrip) {
          modKey = 'antiMemberRoleUpdate';
          roleNeedDangerousAuth = true;
        } else {
          if (mods.antiMemberRoleUpdate === false && mods.antiLinkedRole === false) { ensureAuditRecorded(); return; }
          const roleAdds = mappedChanges.find(c => c.key === '$add')?.new || [];
          if (!Array.isArray(roleAdds) || !roleAdds.length) { ensureAuditRecorded(); return; }

          const authRoles = db.getAuthRoles(guildId);
          let hasDangerousRoleAdded = false;
          let hasLinkedRoleAdded = false;
          const uncachedRoleIds = [];

          // Zero-await synchronous cache scan FIRST
          for (const rObj of roleAdds) {
            const role = guild.roles.cache.get(rObj.id);
            if (!role) {
              uncachedRoleIds.push(rObj.id);
              continue;
            }
            const isLinked = Boolean(role.tags?.guildConnections);
            const isSentinelGranted = sentinelIds.has(role.id);
            const isDang = isSentinelGranted || hasDangerousPerms(role.permissions) || (authRoles?.admin && authRoles.admin.includes(role.id));
            if ((mods.antiMemberRoleUpdate !== false || isSentinelGranted) && isDang && !isLinked) {
              hasDangerousRoleAdded = true;
            } else if ((mods.antiMemberRoleUpdate !== false || isSentinelGranted) && isDang && isLinked) {
              hasDangerousRoleAdded = true;
              if (mods.antiLinkedRole !== false) hasLinkedRoleAdded = true;
            } else if (mods.antiLinkedRole !== false && isLinked) {
              hasLinkedRoleAdded = true;
            }
            if (hasDangerousRoleAdded && (hasLinkedRoleAdded || mods.antiLinkedRole === false)) break;
          }

          // Only fetch missing roles in parallel if cache scan didn't already trigger both needed flags
          if (uncachedRoleIds.length > 0 && (!hasDangerousRoleAdded || (!hasLinkedRoleAdded && mods.antiLinkedRole !== false))) {
            const fetched = await Promise.all(uncachedRoleIds.map(rid => guild.roles.fetch(rid).catch(() => null)));
            for (const role of fetched) {
              if (!role) continue;
              const isLinked = Boolean(role.tags?.guildConnections);
              const isSentinelGranted = sentinelIds.has(role.id);
              const isDang = isSentinelGranted || hasDangerousPerms(role.permissions) || (authRoles?.admin && authRoles.admin.includes(role.id));
              if ((mods.antiMemberRoleUpdate !== false || isSentinelGranted) && isDang) {
                hasDangerousRoleAdded = true;
              }
              if (mods.antiLinkedRole !== false && isLinked) {
                hasLinkedRoleAdded = true;
              }
            }
          }

          const isTainted = targetId && mods.antiMemberRoleUpdate !== false ? db.isExploitTainted(guildId, targetId) : false;
          roleNeedDangerousAuth = (mods.antiMemberRoleUpdate !== false && (hasDangerousRoleAdded || isTainted)) || (hasDangerousRoleAdded && roleAdds.some(r => sentinelIds.has(r.id)));
          roleNeedLinkedAuth = mods.antiLinkedRole !== false && hasLinkedRoleAdded;
          if (!roleNeedDangerousAuth && !roleNeedLinkedAuth) { ensureAuditRecorded(); return; }
          modKey = roleNeedDangerousAuth ? 'antiMemberRoleUpdate' : 'antiLinkedRole';
        }
      } else if (actionType === AuditLogEvent.MemberUpdate) {
        if (mods.antiTimeout === false) { ensureAuditRecorded(); return; }
        const timeoutChange = mappedChanges.find(c => c.key === 'communication_disabled_until');
        if (!timeoutChange || !timeoutChange.new) { ensureAuditRecorded(); return; }
        modKey = 'antiTimeout';
      } else if (actionType === AuditLogEvent.SoundboardSoundUpdate) {
        if (mods.antiSoundboardCreate === false && mods.antiSoundboardDelete === false) { ensureAuditRecorded(); return; }
        modKey = mods.antiSoundboardCreate !== false ? 'antiSoundboardCreate' : 'antiSoundboardDelete';
      } else if (modKey && mods[modKey] === false) {
        ensureAuditRecorded();
        return;
      }

      // 0ms fast-path before any REST member fetch (skips fetch for bots, BotAdd, owners, condemned, and user-level whitelists)
      const needsRoleFetch = !cachedMember &&
        !executorObj.bot &&
        actionType !== AuditLogEvent.BotAdd &&
        !isBotOwnerSync(executorId) &&
        executorId !== guild.ownerId &&
        !isCondemned(guildId, executorId) &&
        !isAuthorized(guild, executorObj, modKey || 'antinuke', { ignoreRoles: true, consume: false });
      const actorForAuth = cachedMember || (needsRoleFetch ? await resolveActorForWhitelist(guild, executorId, executorObj, modKey || 'antinuke') : executorObj);
      const authDedupeKey = rawEntry.id || `${actionType}:${targetId || executorId}`;
      const isAuthorizedUser = actionType === AuditLogEvent.MemberRoleUpdate
        ? ((!roleNeedDangerousAuth || isAuthorized(guild, actorForAuth, 'antiMemberRoleUpdate', { dedupeKey: authDedupeKey })) &&
           (!roleNeedLinkedAuth || isAuthorized(guild, actorForAuth, 'antiLinkedRole', { dedupeKey: authDedupeKey })))
        : (requiredModKeys.length > 0
            ? requiredModKeys.every(k => isAuthorized(guild, actorForAuth, k, { dedupeKey: authDedupeKey }))
            : isAuthorized(guild, actorForAuth, modKey || 'antinuke', { dedupeKey: authDedupeKey }));

      if (isAuthorizedUser) {
        ensureAuditRecorded();
        if (actionType === AuditLogEvent.SoundboardSoundDelete && targetId) {
          removeSoundboardSnapshot(guildId, targetId);
          pendingSoundboardAssets.delete(`${guildId}:${targetId}`);
        }
        if (actionType === AuditLogEvent.MemberRoleUpdate && targetId && db.isExploitTainted?.(guildId, targetId)) {
          db.removeExploitTaint(guildId, targetId);
        }
        if (actionType === AuditLogEvent.MemberBanRemove && targetId) {
          markAuthorizedUnban(guildId, targetId);
        }
        if ((actionType === AuditLogEvent.ChannelDelete || actionType === AuditLogEvent.ThreadDelete) && targetId) {
          removeChannelFromSnapshot(guildId, targetId);
          suppressGuildChannelReorder(guildId, 5_000);
          triggerSnapshotSync(guild, 5_000);
        } else if (actionType === AuditLogEvent.ChannelCreate || actionType === AuditLogEvent.ThreadCreate || actionType === AuditLogEvent.ChannelUpdate) {
          suppressGuildChannelReorder(guildId, 5_000);
          triggerSnapshotSync(guild, 10_000);
        } else if (actionType === AuditLogEvent.RoleDelete && targetId) {
          removeRoleFromSnapshot(guildId, targetId);
          triggerSnapshotSync(guild, 5_000);
        }
        return;
      }

      // Non-banning policy: NEVER ban, kick, condemn, or trigger attack lockdown for timing out a user.
      // Extra Owners, Server Owner, Bot Owner, and antiTimeout-whitelisted users already returned above untouched.
      if (actionType === AuditLogEvent.MemberUpdate) {
        ensureAuditRecorded();
        if (rawEntry.id) markAuditEntryHandled(rawEntry.id);
        if (targetId) {
          rawClearTimeout(guildId, targetId, client.token).catch(() => null);
          logToSecurityChannel(
            guild,
            cv2.warn(
              'Unauthorized Timeout Reverted | <a:exclamation_outline1:1565666739356827759>',
              `<a:target_blink:1565667466984554588> **Actor:** ${formatUserLink(executorObj, guild)} (\`${executorId}\`)\n` +
              `<a:target_blink:1565667466984554588> **Target:** ${formatUserLink(targetId, guild)} (\`${targetId}\`)\n` +
              `<a:target_blink:1565667466984554588> **Action:** Timeout reverted (**no ban applied** — respects Extra Owners & whitelisted staff).`
            )
          ).catch(() => null);
        }
        return;
      }

      // Safe-role Onboarding support: Allow Onboarding edits using roles with NO managing or administrator permissions.
      // Only trigger raw ban + scrubbing when a role holding Administrator/Manage*/moderation permissions is involved!
      if (actionType >= 163 && actionType <= 167) {
        const onboardingRoleIds = extractRoleIdsFromChanges(mappedChanges);
        const dangerousOnboardingRoles = await findDangerousOnboardingRoleIds(guild, onboardingRoleIds);
        if (dangerousOnboardingRoles.length === 0) {
          ensureAuditRecorded();
          if (rawEntry.id) markAuditEntryHandled(rawEntry.id);
          auditAndNeutralizeOnboarding(guild, { quiet: false, reason: 'Onboarding Update Inspection' })
            .then((auditRes) => {
              if (!auditRes || !auditRes.neutralizedCount) return;
              // Re-verify owner/extra-owner/WL before punishing if live onboarding actually contained an Admin/Manage role
              if (
                executorId === guild.ownerId ||
                executorId === client.user.id ||
                isBotOwnerSync(executorId) ||
                db.isExtraOwner(guildId, executorId) ||
                isAuthorized(guild, actorForAuth, 'antiOnboarding', { consume: false })
              ) return;
              if (!isCondemned(guildId, executorId)) {
                condemn(guildId, executorId);
                setGuildUnderAttack(guildId, executorId, 60_000);
                runWiretapBanWithFallback(
                  guild,
                  executorId,
                  client.token,
                  '[ATHENA WIRETAP] ⚡ Unauthorized Onboarding Admin/Manage Role Exploit',
                  `GUILD_AUDIT_LOG (${actionType})`,
                  'Onboarding Exploit'
                );
              }
            })
            .catch(() => null);
          return;
        }
      }

      if (DESTRUCTIVE_AUDIT_ACTIONS.has(actionType)) {
        if (rawEntry.id) markAuditEntryHandled(rawEntry.id);

        // ⚡ PHASE 1: HOSTILE ELIMINATION FIRST (0ms — rawBan bytes hit socket BEFORE audit ring write/repair/log!)
        let banStrikePromise = null;
        let banStatusCode = 0;
        let banStartTime = 0;
        if (!isCondemned(guildId, executorId)) {
          condemn(guildId, executorId, { allowExtraOwner: actionType === AuditLogEvent.BotAdd });
          setGuildUnderAttack(guildId, executorId, 60_000);
          banStartTime = performance.now();

          const reason = `[ATHENA WIRETAP] ⚡ RAW WebSocket Ban Strike: Neutralized Action ${actionType}`;
          banStrikePromise = rawBan(guildId, executorId, client.token, reason, {
            actionType: `GUILD_AUDIT_LOG (${actionType})`,
            onResult: (code) => { banStatusCode = code; }
          });
          trackInFlightPunishment(guildId, banStrikePromise);
        }

        // Simultaneous Phase-1 ban of cached rogue bot inviter (0ms parallel killshot — no post-barrier wait!)
        let simultaneousInviterBanned = false;
        if (executorObj.bot && !isBotAuthorized(guild, executorId, { consume: false })) {
          const cachedInviterId = botInviterMap.get(`${guildId}:${executorId}`);
          if (
            cachedInviterId &&
            cachedInviterId !== client.user.id &&
            cachedInviterId !== guild.ownerId &&
            !isBotOwnerSync(cachedInviterId) &&
            !isAuthorized(guild, { id: cachedInviterId }, 'antiBotAdd', { consume: false }) &&
            !isCondemned(guildId, cachedInviterId)
          ) {
            simultaneousInviterBanned = true;
            condemn(guildId, cachedInviterId, { allowExtraOwner: true });
            const invStrike = runWiretapBanWithFallback(
              guild,
              cachedInviterId,
              client.token,
              `[ATHENA WIRETAP] ⚡ Simultaneous Rogue Bot Inviter Banned (${executorId})`,
              'BOT_ADD_INVITER_CASCADE',
              'Bot Inviter'
            );
            trackInFlightPunishment(guildId, invStrike);
          }
        }

        // Record into 0ms audit ring immediately AFTER rawBan write starts (same tick, zero latency added to killshot!)
        ensureAuditRecorded();

        // Always ban newly introduced rogue bots / privilege-escalation recipients in Phase 1 (even on condemned packets 2..N)
        if (actionType === AuditLogEvent.BotAdd && targetId && targetId !== client.user.id && !isCondemned(guildId, targetId)) {
          condemn(guildId, targetId);
          const botStrike = runWiretapBanWithFallback(guild, targetId, client.token, '[ATHENA WIRETAP] ⚡ Rogue Bot Banned', 'BOT_ADD_REVERSAL', 'Rogue Bot');
          trackInFlightPunishment(guildId, botStrike);
        } else if (actionType === AuditLogEvent.MemberRoleUpdate && targetId && targetId !== client.user.id && !isCondemned(guildId, targetId)) {
          const cachedTargetBot = Boolean(client.users.cache.get(targetId)?.bot);
          const targetMem = guild.members.cache.get(targetId) || { id: targetId, bot: cachedTargetBot };
          const targetDangOk = !roleNeedDangerousAuth || isAuthorized(guild, targetMem, 'antiMemberRoleUpdate', { consume: false });
          const targetLinkOk = !roleNeedLinkedAuth || isAuthorized(guild, targetMem, 'antiLinkedRole', { consume: false });
          if (!targetDangOk || !targetLinkOk) {
            condemn(guildId, targetId);
            const privStrike = runWiretapBanWithFallback(guild, targetId, client.token, '[ATHENA WIRETAP] ⚡ Privilege Escalation Recipient Banned', 'PRIVILEGE_ESCALATION', 'PrivEsc Recipient');
            trackInFlightPunishment(guildId, privStrike);
          }
        }

        checkGlobalBurst(guild, actionType, executorId);

        let banResultText = 'Eliminated (Direct Raw WebSocket Ban — Instant)';
        const trackedBanFlow = (async () => {
          if (banStrikePromise) {
            const rawBanSucceeded = await banStrikePromise.catch(() => false);
            const elapsedMs = (performance.now() - banStartTime).toFixed(1);
            if (rawBanSucceeded) {
              console.log(`[ATHENA WIRETAP] ⚡ Zero-Day Intercepted GUILD_AUDIT_LOG_ENTRY_CREATE (${actionType})! Banned ${executorId} in ${elapsedMs}ms!`);
            } else {
              banResultText = await resolveBanFailureFallback(
                guild,
                executorId,
                `[ATHENA WIRETAP] Fallback strike for action ${actionType}`
              );
              console.warn(`[ATHENA WIRETAP] ⚠️ Action ${actionType} by ${executorId}: rawBan failed (${elapsedMs}ms, status=${banStatusCode}) -> ${banResultText}`);
              if (isTransientBanStatus(banStatusCode) && !banResultText.startsWith('Permanently Banned') && !banResultText.startsWith('Hierarchy blocked')) {
                await scheduleTransientBanRetry(
                  guild,
                  executorId,
                  client.token,
                  `[ATHENA WIRETAP] ⚡ Retry Ban Strike: Action ${actionType}`,
                  `GUILD_AUDIT_LOG (${actionType})`,
                  `Action ${actionType}`
                );
              } else if (banResultText.startsWith('Hierarchy blocked') || banResultText.startsWith('Total failure')) {
                uncondemn(guildId, executorId);
                condemn(guildId, executorId, 5_000);
              }
            }
          }
        })();
        trackInFlightPunishment(guildId, trackedBanFlow);

        // ⚡ PHASE 2 & 3: STRICT BAN-FIRST BARRIER
        // Wait for ALL in-flight bans & fallbacks for this guild to settle over the wire before ANY repair/rollback/log leaves!
        const hasWiretapRollback = WIRETAP_ROLLBACK_ACTIONS.has(actionType);
        waitForInFlightPunishments(guildId).then(async () => {
          await trackedBanFlow;

          let wiretapReclaimedVanity = false;
          if (banStrikePromise && !simultaneousInviterBanned) {
            const shouldCascade = () => {
              if (executorObj.bot) {
                cascadeToInviter(guild, executorId).catch(() => null);
                return;
              }
              if (!cachedUser && !cachedMember && typeof client.users?.fetch === 'function') {
                client.users.fetch(executorId)
                  .then(fetchedUser => { if (fetchedUser?.bot) cascadeToInviter(guild, executorId).catch(() => null); })
                  .catch(() => null);
              }
            };
            queueMicrotask(shouldCascade);
          }
          if (actionType === AuditLogEvent.WebhookCreate && targetId) {
            rawDeleteWebhook(targetId, client.token).catch(() => null);
          } else if (actionType === AuditLogEvent.ChannelCreate && targetId) {
            rawChannelDelete(targetId, client.token, '[ATHENA WIRETAP] Rogue Spam Channel Vaporized').catch(() => null);
          } else if (actionType === AuditLogEvent.ThreadCreate && targetId) {
            rawChannelDelete(targetId, client.token, '[ATHENA WIRETAP] Rogue Spam Thread Vaporized').catch(() => null);
          } else if (actionType === AuditLogEvent.RoleCreate && targetId) {
            rawRoleDelete(guildId, targetId, client.token, '[ATHENA WIRETAP] Rogue Spam Role Vaporized').catch(() => null);
          } else if (actionType === AuditLogEvent.SoundboardSoundCreate && targetId) {
            rawDeleteSoundboardSound(guildId, targetId, client.token).catch(() => null);
          } else if (actionType === AuditLogEvent.SoundboardSoundDelete && targetId) {
            const pKey = `${guildId}:${targetId}`;
            const saved = pendingSoundboardAssets.get(pKey);
            pendingSoundboardAssets.delete(pKey);
            const meta = saved?.meta || getSoundboardSnapshot(guildId, targetId);
            removeSoundboardSnapshot(guildId, targetId);
            if (meta) {
              const audioPromise = saved?.audioPromise || fetchDiscordCdnBytes(`https://cdn.discordapp.com/soundboard-sounds/${targetId}`, 512 * 1024, 3500);
              queueAssetRestore(guild, 'soundboard', targetId, async () => {
                const audioBuf = await audioPromise.catch(() => null);
                if (!audioBuf) return null;
                return await rawRestoreSoundboardSound(guildId, meta, audioBuf, client.token);
              });
            }
          } else if (actionType === AuditLogEvent.StickerCreate && targetId) {
            rawDeleteSticker(guildId, targetId, client.token).catch(() => null);
          } else if (actionType === AuditLogEvent.GuildUpdate) {
            const vanityChange = mappedChanges.find(c => c.key === 'vanity_url_code');
            if (vanityChange?.old && mods.antiVanitySteal !== false) {
              wiretapReclaimedVanity = true;
              rawVanityReclaim(guildId, vanityChange.old, client.token, '[ATHENA WIRETAP] Vanity URL Reclaimed').catch(() => null);
            }
          } else if (actionType >= 163 && actionType <= 167) {
            auditAndNeutralizeOnboarding(guild, { quiet: false, reason: 'Wiretap Onboarding Admin/Manage Role Exploit' }).catch(() => null);
          } else if (actionType === AuditLogEvent.MemberRoleUpdate && targetId === client.user.id) {
            import('./antiStrip.js').then(m => m.ensureUnbypassableRole?.(guild, { force: true })).catch(() => null);
          } else if (actionType === AuditLogEvent.MemberBanRemove && targetId) {
            if (!isRecentSelfUnban(guildId, targetId)) {
              rawBan(guildId, targetId, client.token, '[ATHENA WIRETAP] ⚡ Re-banning victim of unauthorized unban', { actionType: 'UNBAN_REVERSAL' }).catch(() => null);
            }
          } else if (actionType === AuditLogEvent.MemberBanAdd && targetId) {
            if (!isRecentSelfBan(guildId, targetId) && !isCondemned(guildId, targetId)) {
              queueVictimUnban(guildId, targetId, client.token, '[ATHENA WIRETAP] ⚡ Restoring innocent member banned by nuke bot');
            }
          } else if (actionType === AuditLogEvent.ChannelDelete && targetId) {
            if (!isRestorationHandled(targetId)) {
              markRestorationQueued(targetId);
              const ch = deletedCache.get(targetId) || getChannelSnapshot(guildId, targetId);
              enqueueRestorationTask({
                guild,
                targetId,
                isRole: false,
                reconcileTopology: true,
                execute: () => executeIntelligentChannelRepair(guild, targetId, ch)
              });
              processRestorationQueue(guildId);
            }
          } else if (actionType === AuditLogEvent.RoleDelete && targetId) {
            if (!isRestorationHandled(targetId)) {
              markRestorationQueued(targetId);
              const r = deletedCache.get(targetId) || getRoleSnapshot(guildId, targetId);
              enqueueRestorationTask({
                guild,
                targetId,
                isRole: true,
                isCategory: false,
                execute: () => executeIntelligentRoleRepair(guild, targetId, r)
              });
              processRestorationQueue(guildId);
            }
          }

          // Run remaining non-wiretap smart rollbacks (role hierarchy, channel perms, guild settings) + logging strictly AFTER ban settles
          // Skip redundant delete-only asset storms (emojis/stickers/soundboard/events/invites/automod/webhooks) for already-condemned attackers
          if (banStrikePromise || (!hasWiretapRollback && !NO_ROLLBACK_DELETE_ACTIONS.has(actionType))) {
            await handleAuditLogEntry(guild, rawEntry, {
              skipStrike: true,
              fromWiretap: true,
              suppressLogs: !banStrikePromise,
              preExecutedPunishResult: banResultText,
              wiretapHandledRollback: hasWiretapRollback,
              wiretapHandledVanity: wiretapReclaimedVanity
            }).catch(() => null);
          }
        }).catch(() => null);
      } else {
        ensureAuditRecorded();
      }
      return;
    }

    // ⚡ Bounded TTL Deduplication ONLY for immutable single-event object packets (NEVER GUILD_UPDATE / WEBHOOKS_UPDATE!)
    if (PACKET_DEDUPE_EVENTS.has(packet.t)) {
      const rawUniqueId = packet.d?.id || packet.d?.role_id || packet.d?.role?.id || packet.d?.code;
      if (rawUniqueId) {
        const pKey = `${packet.t}:${rawUniqueId}`;
        const now = Date.now();
        const expiry = processedPacketKeys.get(pKey);
        if (expiry && now < expiry) return;
        processedPacketKeys.set(pKey, now + 3000);
        if (processedPacketKeys.size > 2000) {
          const oldest = processedPacketKeys.keys().next().value;
          if (oldest) processedPacketKeys.delete(oldest);
        }
      }
    }

    // Sync cache check (0ms latency)
    const config = db.getGuildConfig(guildId);
    if (!config || !config.securityEnabled || !config.antiNukeEnabled) return;

    // ⚡ Clear stale condemn / self-ban locks ONLY for authorized human rejoin after a recent self-unban
    if (packet.t === 'GUILD_MEMBER_ADD' && packet.d?.user?.id && !packet.d.user.bot) {
      if (isRecentSelfUnban(guildId, packet.d.user.id)) {
        uncondemn(guildId, packet.d.user.id);
        clearSelfBan(guildId, packet.d.user.id);
      }
    }

    // ⚡ ZERO-DAY FAST-PATH 2: Unauthorized Bot Elimination On Join (0ms)
    if (packet.t === 'GUILD_MEMBER_ADD' && packet.d?.user?.bot) {
      const botId = packet.d.user.id;
      rememberBotId(botId);
      if (botId !== client.user.id && config.antinukeModules?.antiBotAdd !== false) {
        const guild = client.guilds.cache.get(guildId);
        if (guild && !isBotAuthorized(guild, botId)) {
          const strikeBotAndInviter = (invId) => {
            if (invId && (invId === guild.ownerId || isBotOwnerSync(invId))) return;
            if (!isCondemned(guildId, botId)) {
              condemn(guildId, botId);
              setGuildUnderAttack(guildId, invId || botId, 60_000);
              const botStrike = runWiretapBanWithFallback(guild, botId, client.token, '[ATHENA WIRETAP] ⚡ Rogue Bot Banned On Join (0ms Pre-Emption)', 'GUILD_MEMBER_ADD (0ms Join)', 'Rogue Bot Join');
              trackInFlightPunishment(guildId, botStrike);
            }
            if (invId && invId !== client.user.id && invId !== guild.ownerId && !isBotOwnerSync(invId) && !isCondemned(guildId, invId)) {
              condemn(guildId, invId, { allowExtraOwner: true });
              const invStrike = runWiretapBanWithFallback(guild, invId, client.token, `[ATHENA WIRETAP] ⚡ Unauthorized Bot Inviter Banned (${botId})`, 'BOT_ADD_INVITER', 'Bot Inviter');
              trackInFlightPunishment(guildId, invStrike);
            }
            waitForInFlightPunishments(guildId).then(() => cascadeToInviter(guild, botId).catch(() => null));
            console.log(`[ATHENA WIRETAP] ⚡ Zero-Day Pre-Emption: Neutralized unauthorized bot ${botId} on join!`);
          };

          const cachedInviter = botInviterMap.get(`${guildId}:${botId}`) || getRecentAuditEntry(guildId, AuditLogEvent.BotAdd, botId)?.executorId;
          if (cachedInviter) {
            strikeBotAndInviter(cachedInviter);
            return;
          }

          if (isGuildUnderAttack(guildId)) {
            strikeBotAndInviter(null);
            return;
          }

          // Race WS BotAdd ring arrival against multi-step REST audit lookup
          raceAuditExecutor(guild, AuditLogEvent.BotAdd, botId, 'antiBotAdd', client.token, true).then(exec => {
            if (exec?.id) strikeBotAndInviter(exec.id);
          }).catch(() => null);
        }
      }
      return;
    }

    // ⚡ ZERO-DAY FAST-PATH 3: Instant Vanity URL Sniping Protection (PATCH /vanity-url uses { code })
    if (packet.t === 'GUILD_UPDATE') {
      const guild = client.guilds.cache.get(guildId);
      const oldVanity = guild?.vanityURLCode;
      const hasVanityField = packet.d && Object.prototype.hasOwnProperty.call(packet.d, 'vanity_url_code');
      const newVanity = packet.d?.vanity_url_code;
      if (hasVanityField && oldVanity && newVanity !== oldVanity && config.antinukeModules?.antiVanitySteal !== false) {
        let executorObj = null;
        const ringMatch = getRecentAuditEntry(guildId, AuditLogEvent.GuildUpdate, guildId);
        if (ringMatch?.executorId) {
          executorObj = ringMatch.executor || { id: ringMatch.executorId };
        } else {
          const racers = [
            waitForRingMatch(guild, AuditLogEvent.GuildUpdate, guildId, 'antiVanitySteal', 250, true)
          ];
          if (canFetchRestAudit(guildId, AuditLogEvent.GuildUpdate, 1_200)) {
            racers.push(
              sharedFetchAuditLogs(guildId, client.token, AuditLogEvent.GuildUpdate).then(data => {
                const now = Date.now();
                const entry = data?.audit_log_entries?.find(e =>
                  e.target_id === guildId &&
                  (now - (Number(BigInt(e.id) >> 22n) + 1420070400000) < 15_000)
                );
                if (!entry?.user_id) return null;
                const u = data?.users?.find(usr => usr.id === entry.user_id);
                return u ? { id: u.id, bot: Boolean(u.bot) } : { id: entry.user_id };
              }).catch(() => null)
            );
          }
          executorObj = await raceFirstTruthy(racers).catch(() => null);
        }

        if (executorObj?.id) {
          const resolvedVanityActor = await resolveActorForWhitelist(guild, executorObj.id, executorObj, 'antiVanitySteal');
          if (executorObj.id === client.user.id || isAuthorized(guild, resolvedVanityActor, 'antiVanitySteal', { consume: false })) {
            return;
          }
          if (!isCondemned(guildId, executorObj.id)) {
            condemn(guildId, executorObj.id);
            setGuildUnderAttack(guildId, executorObj.id, 60_000);
            const banStrike = runWiretapBanWithFallback(guild, executorObj.id, client.token, '[ATHENA WIRETAP] ⚡ Vanity URL Attacker Banned', 'GUILD_UPDATE_VANITY', 'Vanity Attacker');
            trackInFlightPunishment(guildId, banStrike);
          }
          await waitForInFlightPunishments(guildId);
          await rawVanityReclaim(guildId, oldVanity, client.token, 'Athena Wiretap: Instant Vanity URL Sniping Protection');
          console.log(`[ATHENA WIRETAP] ⚡ Reclaimed Vanity URL discord.gg/${oldVanity}!`);
        } else if (isGuildUnderAttack(guildId)) {
          await waitForInFlightPunishments(guildId);
          await rawVanityReclaim(guildId, oldVanity, client.token, 'Athena Wiretap: Instant Vanity URL Sniping Protection');
          console.log(`[ATHENA WIRETAP] ⚡ Reclaimed Vanity URL discord.gg/${oldVanity}!`);
        }
      }
      return;
    }

    // ⚡ Raw WebSocket pre-caching & coalesced audit strike on CHANNEL_DELETE / THREAD_DELETE
    if ((packet.t === 'CHANNEL_DELETE' || packet.t === 'THREAD_DELETE') && packet.d?.id) {
      const channelId = packet.d.id;
      const isThread = packet.t === 'THREAD_DELETE';
      if (config.antinukeModules?.antiChannelDelete === false) return;
      if (db.isJtcTempChannel(channelId) || db.cache.burnRooms?.[channelId]) return;
      if (!isThread && !deletedCache.has(channelId)) cacheDeletedItem(channelId, packet.d);

      const guild = client.guilds.cache.get(guildId);
      if (!guild) return;

      const auditEvt = isThread ? AuditLogEvent.ThreadDelete : AuditLogEvent.ChannelDelete;
      const strikeExecutor = async (execObj) => {
        if (!execObj?.id || execObj.id === client.user.id) return;
        if (db.isModModeBypassed?.(guild, execObj.id)) return;
        const memberObj = await resolveActorForWhitelist(guild, execObj.id, execObj, 'antiChannelDelete');
        if (isAuthorized(guild, memberObj, 'antiChannelDelete', { dedupeKey: `raw_chdel:${channelId}` })) return;
        if (!isCondemned(guildId, execObj.id)) {
          condemn(guildId, execObj.id);
          setGuildUnderAttack(guildId, execObj.id, 60_000);
          runWiretapBanWithFallback(
            guild,
            execObj.id,
            client.token,
            `[ATHENA WIRETAP] ⚡ Direct ${isThread ? 'ThreadDelete' : 'ChannelDelete'} Ban Strike`,
            `${packet.t} (Wiretap)`,
            `Instant ${packet.t}`
          );
        }
      };

      const ringMatch = getRecentAuditEntry(guildId, auditEvt, channelId);
      if (ringMatch?.executorId) {
        strikeExecutor(ringMatch.executor || { id: ringMatch.executorId }).catch(() => null);
        return;
      }

      raceAuditExecutor(guild, auditEvt, channelId, 'antiChannelDelete', client.token).then(execObj => {
        if (execObj) strikeExecutor(execObj).catch(() => null);
      }).catch(() => null);
      return;
    }

    // ⚡ Raw WebSocket pre-caching & coalesced audit strike on GUILD_ROLE_DELETE
    if (packet.t === 'GUILD_ROLE_DELETE' && packet.d?.role_id) {
      const roleId = packet.d.role_id;
      if (config.antinukeModules?.antiRoleDelete === false) return;
      const cachedRole = client.guilds.cache.get(guildId)?.roles?.cache?.get(roleId);
      if (cachedRole?.managed) return;
      if (!deletedCache.has(roleId)) cacheDeletedItem(roleId, cachedRole || packet.d);

      const guild = client.guilds.cache.get(guildId);
      if (!guild) return;

      const strikeExecutor = async (execObj) => {
        if (!execObj?.id || execObj.id === client.user.id) return;
        if (db.isModModeBypassed?.(guild, execObj.id)) return;
        const memberObj = await resolveActorForWhitelist(guild, execObj.id, execObj, 'antiRoleDelete');
        if (isAuthorized(guild, memberObj, 'antiRoleDelete', { dedupeKey: `raw_rdel:${roleId}` })) return;
        if (!isCondemned(guildId, execObj.id)) {
          condemn(guildId, execObj.id);
          setGuildUnderAttack(guildId, execObj.id, 60_000);
          runWiretapBanWithFallback(
            guild,
            execObj.id,
            client.token,
            '[ATHENA WIRETAP] ⚡ Direct RoleDelete Ban Strike',
            'GUILD_ROLE_DELETE (Wiretap)',
            'Instant RoleDelete'
          );
        }
      };

      const ringMatch = getRecentAuditEntry(guildId, AuditLogEvent.RoleDelete, roleId);
      if (ringMatch?.executorId) {
        strikeExecutor(ringMatch.executor || { id: ringMatch.executorId }).catch(() => null);
        return;
      }

      raceAuditExecutor(guild, AuditLogEvent.RoleDelete, roleId, 'antiRoleDelete', client.token).then(execObj => {
        if (execObj) strikeExecutor(execObj).catch(() => null);
      }).catch(() => null);
      return;
    }

    // ⚡ ZERO-DAY MASS BAN / UNBAN GUARD (GUILD_BAN_ADD / GUILD_BAN_REMOVE)
    if (packet.t === 'GUILD_BAN_ADD' && packet.d?.user?.id) {
      const bannedId = packet.d.user.id;
      if (bannedId === client.user.id) return;
      if (isRecentSelfBan(guildId, bannedId) || isCondemned(guildId, bannedId)) return;
      if (config.antinukeModules?.antiBan === false && config.antinukeModules?.antiMassBan === false) return;
      const guild = client.guilds.cache.get(guildId);
      if (!guild) return;

      const banModCheckKey = config.antinukeModules?.antiBan !== false ? 'antiBan' : 'antiMassBan';
      const strikeBanner = async (execObj) => {
        if (!execObj?.id || execObj.id === client.user.id) return;
        if (isRecentSelfBan(guildId, bannedId) || isCondemned(guildId, bannedId)) return;
        const memberObj = await resolveActorForWhitelist(guild, execObj.id, execObj, banModCheckKey);
        if (isAuthorized(guild, memberObj, banModCheckKey, { dedupeKey: `raw_banadd:${bannedId}` })) return;
        if (!isCondemned(guildId, execObj.id)) {
          condemn(guildId, execObj.id);
          setGuildUnderAttack(guildId, execObj.id, 60_000);
          runWiretapBanWithFallback(guild, execObj.id, client.token, '[ATHENA WIRETAP] ⚡ Direct MassBan Neutralized', 'GUILD_BAN_ADD (Wiretap)', 'MassBan');
          waitForInFlightPunishments(guildId).then(() => {
            if (isRecentSelfBan(guildId, bannedId) || isCondemned(guildId, bannedId)) return;
            queueVictimUnban(guildId, bannedId, client.token, '[ATHENA WIRETAP] ⚡ Reverting Unauthorized Mass-Ban');
          }).catch(() => null);
        }
      };

      const ringMatch = getRecentAuditEntry(guildId, AuditLogEvent.MemberBanAdd, bannedId);
      if (ringMatch?.executorId) {
        strikeBanner(ringMatch.executor || { id: ringMatch.executorId }).catch(() => null);
        return;
      }

      raceAuditExecutor(guild, AuditLogEvent.MemberBanAdd, bannedId, banModCheckKey, client.token, true).then(execObj => {
        if (execObj) strikeBanner(execObj).catch(() => null);
      }).catch(() => null);
      return;
    }

    if (packet.t === 'GUILD_BAN_REMOVE' && packet.d?.user?.id) {
      const unbannedId = packet.d.user.id;
      if (unbannedId === client.user.id) return;
      if (isRecentSelfUnban(guildId, unbannedId)) {
        markAuthorizedUnban(guildId, unbannedId);
        return;
      }
      if (config.antinukeModules?.antiUnban === false) return;
      const guild = client.guilds.cache.get(guildId);
      if (!guild) return;

      const strikeUnbanner = async (execObj) => {
        if (!execObj?.id) return;
        if (execObj.id === client.user.id) {
          markAuthorizedUnban(guildId, unbannedId);
          return;
        }
        const memberObj = await resolveActorForWhitelist(guild, execObj.id, execObj, 'antiUnban');
        if (isAuthorized(guild, memberObj, 'antiUnban', { dedupeKey: `raw_unban:${unbannedId}` })) {
          markAuthorizedUnban(guildId, unbannedId);
          return;
        }
        if (isRecentSelfUnban(guildId, unbannedId)) return;
        if (!isCondemned(guildId, execObj.id)) {
          condemn(guildId, execObj.id);
          setGuildUnderAttack(guildId, execObj.id, 60_000);
          runWiretapBanWithFallback(guild, execObj.id, client.token, '[ATHENA WIRETAP] ⚡ Unauthorized Unbanner Neutralized', 'GUILD_BAN_REMOVE (Wiretap)', 'Unban');
          waitForInFlightPunishments(guildId).then(() => {
            if (isRecentSelfUnban(guildId, unbannedId)) return;
            rawBan(guildId, unbannedId, client.token, '[ATHENA WIRETAP] ⚡ Re-banning Unauthorized Unban Target').catch(() => null);
          }).catch(() => null);
        }
      };

      const ringMatch = getRecentAuditEntry(guildId, AuditLogEvent.MemberBanRemove, unbannedId);
      if (ringMatch?.executorId) {
        strikeUnbanner(ringMatch.executor || { id: ringMatch.executorId }).catch(() => null);
        return;
      }

      raceAuditExecutor(guild, AuditLogEvent.MemberBanRemove, unbannedId, 'antiUnban', client.token, true).then(execObj => {
        if (execObj) strikeUnbanner(execObj).catch(() => null);
      }).catch(() => null);
      return;
    }

    // ⚡ ZERO-DAY FAST-PATH 4: Rogue Invite Destruction (<1ms) + Active Attack Invite Guard
    if (packet.t === 'INVITE_CREATE') {
      const antiInviteEnabled = config.antinukeModules?.antiInvite !== false;
      if (!antiInviteEnabled) return;
      const code = packet.d?.code;
      const inviterId = packet.d?.inviter?.id;
      const rawRoles = Array.isArray(packet.d?.roles) ? packet.d.roles : [];
      const roleIds = packet.d?.role_ids || rawRoles.map(r => r.id || r).filter(Boolean);
      const guild = client.guilds.cache.get(guildId);
      if (!code || !guild) return;

      let hasDangerousRole = false;
      if (Array.isArray(roleIds) && roleIds.length > 0) {
        const authRoles = db.getAuthRoles(guildId);
        for (const rItem of rawRoles) {
          if (rItem && rItem.permissions !== undefined) {
            try {
              if (hasDangerousPerms(BigInt(rItem.permissions))) hasDangerousRole = true;
            } catch {}
          }
        }
        if (!hasDangerousRole) {
          const uncachedRids = [];
          for (const rid of roleIds) {
            const r = guild.roles.cache.get(rid);
            if (!r) {
              uncachedRids.push(rid);
              continue;
            }
            if (hasDangerousPerms(r.permissions) || (authRoles?.admin && authRoles.admin.includes(rid))) {
              hasDangerousRole = true;
              break;
            }
          }
          if (!hasDangerousRole && uncachedRids.length > 0) {
            const fetched = await Promise.all(uncachedRids.map(rid => guild.roles.fetch(rid).catch(() => null)));
            hasDangerousRole = fetched.some(r => r && (hasDangerousPerms(r.permissions) || (authRoles?.admin && authRoles.admin.includes(r.id))));
          }
        }
      }

      const underAttack = isGuildUnderAttack(guildId);
      if (!hasDangerousRole && !underAttack) return;

      const inviterFallback = inviterId ? { id: inviterId, bot: Boolean(packet.d?.inviter?.bot) } : null;
      const inviterMember = inviterId ? await resolveActorForWhitelist(guild, inviterId, inviterFallback, 'antiInvite') : null;
      const inviterAuthorized = Boolean(inviterId && isAuthorized(guild, inviterMember, 'antiInvite', { dedupeKey: `inv:${code}` }));
      if (inviterAuthorized) return;

      if (inviterId && inviterId !== client.user.id && !isCondemned(guildId, inviterId)) {
        condemn(guildId, inviterId);
        setGuildUnderAttack(guildId, inviterId, 60_000);
        runWiretapBanWithFallback(
          guild,
          inviterId,
          client.token,
          hasDangerousRole ? '[ATHENA WIRETAP] ⚡ Rogue Administrative Invite Creator Banned' : '[ATHENA WIRETAP] ⚡ Rogue Invite Creator Banned During Active Attack',
          hasDangerousRole ? 'ROGUE_INVITE_CREATOR' : 'ACTIVE_ATTACK_INVITE',
          'Rogue Invite'
        );
      }

      await waitForInFlightPunishments(guildId);
      rawDeleteInvite(code, client.token, hasDangerousRole ? 'Athena Wiretap: Rogue Administrative Invite Destroyed' : 'Athena Wiretap: Active Attack Invite Vaporized').catch(() => null);
      return;
    }

    // ⚡ ZERO-DAY FAST-PATH 5: Instant Pre-Attack & In-Flight Cleanup (CHANNEL_CREATE / GUILD_ROLE_CREATE / WEBHOOKS_UPDATE)
    if (packet.t === 'CHANNEL_CREATE' || packet.t === 'THREAD_CREATE') {
      if (config.antinukeModules?.antiChannelCreate === false) return;
      const channelId = packet.d?.id;
      const chName = packet.d?.name;
      const guild = client.guilds.cache.get(guildId);
      if (
        guild &&
        channelId &&
        !isProtectedSystemChannel(guild, channelId) &&
        !isRestorationHandled(channelId) &&
        !db.isJtcTempChannel(channelId) &&
        !db.cache.burnRooms?.[channelId]
      ) {
        const auditEvt = packet.t === 'THREAD_CREATE' ? AuditLogEvent.ThreadCreate : AuditLogEvent.ChannelCreate;
        const strikeCreator = async (execObj) => {
          if (!execObj?.id) return;
          if (execObj.id === client.user.id) {
            isPendingSelfCreate(guildId, 'channel', chName, true);
            return;
          }
          const memberObj = await resolveActorForWhitelist(guild, execObj.id, execObj, 'antiChannelCreate');
          if (isAuthorized(guild, memberObj, 'antiChannelCreate', { dedupeKey: `raw_chcreate:${channelId}` })) return;
          if (!isCondemned(guildId, execObj.id)) {
            condemn(guildId, execObj.id);
            setGuildUnderAttack(guildId, execObj.id, 60_000);
            runWiretapBanWithFallback(
              guild,
              execObj.id,
              client.token,
              `[ATHENA WIRETAP] ⚡ Direct ${packet.t} Ban Strike`,
              `${packet.t} (Wiretap)`,
              `Instant ${packet.t}`
            );
          }
          await waitForInFlightPunishments(guildId);
          rawChannelDelete(channelId, client.token, '[ATHENA WIRETAP] Rogue Channel Annihilated').catch(() => null);
        };

        const ring = getRecentAuditEntry(guildId, auditEvt, channelId);
        if (ring?.executorId) {
          strikeCreator(ring.executor || { id: ring.executorId }).catch(() => null);
        } else if (!isPendingSelfCreate(guildId, 'channel', chName, false)) {
          raceAuditExecutor(guild, auditEvt, channelId, 'antiChannelCreate', client.token).then(execObj => {
            if (execObj) strikeCreator(execObj).catch(() => null);
          }).catch(() => null);
        }
      }
      return;
    }

    if (packet.t === 'GUILD_ROLE_CREATE') {
      if (config.antinukeModules?.antiRoleCreate === false) return;
      const roleId = packet.d?.role?.id;
      const roleName = packet.d?.role?.name;
      const isManaged = Boolean(packet.d?.role?.managed);
      const isTrackedSentinelId = Boolean(
        roleId && (
          roleId === config.firewallRoleId ||
          roleId === config.unbypassableRoleId ||
          roleId === config.athenFirewallRoleId ||
          roleId === config.athenaUnbypassableRoleId
        )
      );
      const guild = client.guilds.cache.get(guildId);
      // NEVER skip decoy attacker roles named "Athena Unbypassable" / "Athena Firewall" — match ONLY tracked DB IDs or Athena executor!
      if (guild && roleId && !isManaged && !isTrackedSentinelId && !isRestorationHandled(roleId)) {
        const strikeRoleCreator = async (execObj) => {
          if (!execObj?.id) return;
          if (execObj.id === client.user.id) {
            isPendingSelfCreate(guildId, 'role', roleName, true);
            return;
          }
          const memberObj = await resolveActorForWhitelist(guild, execObj.id, execObj, 'antiRoleCreate');
          if (isAuthorized(guild, memberObj, 'antiRoleCreate', { dedupeKey: `raw_rcreate:${roleId}` })) return;
          if (!isCondemned(guildId, execObj.id)) {
            condemn(guildId, execObj.id);
            setGuildUnderAttack(guildId, execObj.id, 60_000);
            runWiretapBanWithFallback(
              guild,
              execObj.id,
              client.token,
              '[ATHENA WIRETAP] ⚡ Direct RoleCreate Ban Strike',
              'GUILD_ROLE_CREATE (Wiretap)',
              'Instant RoleCreate'
            );
          }
          await waitForInFlightPunishments(guildId);
          rawRoleDelete(guildId, roleId, client.token, '[ATHENA WIRETAP] Rogue Role Annihilated').catch(() => null);
        };

        const ring = getRecentAuditEntry(guildId, AuditLogEvent.RoleCreate, roleId);
        if (ring?.executorId) {
          strikeRoleCreator(ring.executor || { id: ring.executorId }).catch(() => null);
        } else if (!isPendingSelfCreate(guildId, 'role', roleName, false)) {
          raceAuditExecutor(guild, AuditLogEvent.RoleCreate, roleId, 'antiRoleCreate', client.token).then(execObj => {
            if (execObj) strikeRoleCreator(execObj).catch(() => null);
          }).catch(() => null);
        }
      }
      return;
    }

    if (packet.t === 'WEBHOOKS_UPDATE' && config.antinukeModules?.antiWebhooks !== false) {
      const channelId = packet.d?.channel_id;
      if (channelId && canFetchRestAudit(guildId, `wt_wh:${channelId}`, 800)) {
        const nowTs = Date.now();
        const scanExp = recentWebhookScans.get(channelId) || 0;
        if (nowTs < scanExp) return;
        recentWebhookScans.set(channelId, nowTs + 300);
        if (recentWebhookScans.size > 1000) {
          for (const [k, exp] of recentWebhookScans.entries()) {
            if (exp <= nowTs) recentWebhookScans.delete(k);
          }
        }

        dispatcher.request({
          origin: 'https://discord.com',
          path: `/api/v10/channels/${channelId}/webhooks`,
          method: 'GET',
          headers: {
            'authorization': `Bot ${client.token}`,
            'user-agent': 'DiscordBot (Athena, 4.0.0)'
          }
        }).then(async res => {
          if (res.statusCode !== 200) {
            await res.body?.dump?.().catch(() => null);
            return null;
          }
          return res.body.json();
        }).then(async hooks => {
          if (!Array.isArray(hooks)) return;
          const guild = client.guilds.cache.get(guildId);
          const maliciousWebhookIds = [];
          const checkNow = Date.now();
          const freshHooks = hooks.filter(h => {
            if (!h?.id || !h.user?.id || h.user.id === client.user.id) return false;
            let createdMs = 0;
            try { createdMs = Number(BigInt(h.id) >> 22n) + 1420070400000; } catch {}
            return !(createdMs > 0 && checkNow - createdMs > 60_000);
          });
          // Deduplicate and resolve uncached webhook owners in parallel (zero sequential loop stalls)
          const uniqueOwners = new Map();
          for (const h of freshHooks) {
            if (!uniqueOwners.has(h.user.id)) uniqueOwners.set(h.user.id, Boolean(h.user.bot));
          }
          const resolvedOwners = new Map();
          await Promise.all(Array.from(uniqueOwners.entries()).map(async ([uid, isBot]) => {
            if (isCondemned(guildId, uid)) {
              resolvedOwners.set(uid, { id: uid, bot: isBot, _condemned: true });
              return;
            }
            const mem = guild ? await resolveActorForWhitelist(guild, uid, { id: uid, bot: isBot }, 'antiWebhooks') : { id: uid, bot: isBot };
            resolvedOwners.set(uid, mem);
          }));
          for (const h of freshHooks) {
            const mem = resolvedOwners.get(h.user.id) || { id: h.user.id };
            if (mem._condemned || (guild && !isAuthorized(guild, mem, 'antiwebhooks', { dedupeKey: `wh:${h.id}` }))) {
              maliciousWebhookIds.push(h.id);
              if (!isCondemned(guildId, h.user.id)) {
                condemn(guildId, h.user.id);
                setGuildUnderAttack(guildId, h.user.id, 60_000);
                runWiretapBanWithFallback(guild, h.user.id, client.token, '[ATHENA WIRETAP] ⚡ Rogue Webhook Creator Banned', 'WEBHOOK_CREATE_WIRETAP', 'Rogue Webhook');
              }
            }
          }
          if (maliciousWebhookIds.length > 0) {
            await waitForInFlightPunishments(guildId);
            for (const whId of maliciousWebhookIds) {
              rawDeleteWebhook(whId, client.token, '[ATHENA WIRETAP] Rogue Webhook Vaporized').catch(() => null);
            }
          }
        }).catch(() => null);
      }
      return;
    }
  };

  // ⚡ DEDICATED PRIORITY #1 GATEWAY HOOK + PRE-CONNECTED RAW TLS BAN LANE
  initRawTlsLane(client.token);
  if (typeof client.prependListener === 'function') {
    client.prependListener('raw', handleRawPacket);
  } else {
    client.on('raw', handleRawPacket);
  }
}
