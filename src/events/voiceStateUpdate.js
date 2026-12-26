import { ChannelType, PermissionFlagsBits, AuditLogEvent, EmbedBuilder } from 'discord.js';
import db from '../database.js';
import { connectToHomeVc, updateBotVcStatus } from '../utils/voice.js';
import { getVoiceConnection } from '@discordjs/voice';
import { buildControlPanel, buildSharedPanel, setVoiceChannelStatus, scheduleJtcLobbyStatusSync, cleanupJtcRoomIfEmpty, cleanupAnyJtcRoomIfEmpty, buildJtcRoomStatus, syncJtcRoomTiming } from '../commands/jtc.js';
import { handleCamModeVoiceState } from '../commands/cammode.js';
import { handleVoiceSuppressionState } from '../commands/voicesuppress.js';
import { evaluateTagDragForMember, updateUserPrimaryGuildCache, isUserInDragSession } from '../commands/vcdrag.js';
import { PACHA_ARROW } from '../utils/emojis.js';
import statsDB from '../statsDB.js';
import { calculateLevel, getRandomXp, getRoleMultiplier, processLevelUp } from '../utils/xpEngine.js';
import { isBotOwnerSync, getSafeUserAvatar, getSafeGuildIcon, sendGuildMemberDM, formatUserLink, formatChannelLink } from '../utils/helpers.js';
import { handleWarn } from '../commands/moderation.js';
import { getQueue } from '../utils/musicManager.js';
import { activeVoiceSessions } from '../utils/soundboardEngine.js';
import { isGuildUnderAttack, markRestorationQueued, markPendingSelfCreate, getRecentAuditEntry, findVoiceAuditEntry, sharedFetchAuditLogs } from '../utils/antinuke.js';
import { recordVoiceTransition } from '../utils/voiceHistory.js';
import { isServerLogModuleEnabled, resolveServerLogChannelId, logServerEvent, buildServerLogEmbed } from '../utils/serverLogger.js';

function snowflakeTimestampMs(id) {
  try {
    return Number(BigInt(id) >> 22n) + 1420070400000;
  } catch {
    return Date.now();
  }
}

function claimMoveAuditCount(client, entryId, count, eventTimeMs) {
  if (!entryId) return false;
  if (!client.auditLogCounts) client.auditLogCounts = new Map();
  const normalizedCount = count != null && Number.isFinite(Number(count)) ? Number(count) : 1;
  const seen = client.auditLogCounts.get(entryId);
  if (seen !== undefined) {
    if (normalizedCount > seen) {
      client.auditLogCounts.set(entryId, normalizedCount);
      return true;
    }
    return false;
  }
  const ageMs = Math.abs(Date.now() - (eventTimeMs || snowflakeTimestampMs(entryId)));
  if (ageMs < 15_000) {
    client.auditLogCounts.set(entryId, normalizedCount);
    if (client.auditLogCounts.size > 1000) {
      const oldest = client.auditLogCounts.keys().next().value;
      if (oldest) client.auditLogCounts.delete(oldest);
    }
    return true;
  }
  return false;
}

const theaterStrikes = new Map();

export function clearTheaterStrikes(guildId) {
  for (const key of theaterStrikes.keys()) {
    if (key.startsWith(`${guildId}:`)) {
      theaterStrikes.delete(key);
    }
  }
}

export default {
  name: 'voiceStateUpdate',
  once: false,
  async execute(oldState, newState) {
    const client = newState.client;
    const guild = newState.guild || oldState.guild;
    const userId = newState.id;
    const member = newState.member;

    // Simple lock to prevent multiple shared panels from being created simultaneously
    if (!client.jtcPanelLocks) client.jtcPanelLocks = new Set();
    if (!client.vcSessions) client.vcSessions = new Map();

    const guildCfg = db.getGuildConfig(guild.id);
    let tagDragPromise = null;

    // ==========================================
    // VOICE ANALYTICS DURATION TRACKING
    // ==========================================
    const sessionKey = `${guild.id}:${userId}`;
    const priorVcSession = client.vcSessions.get(sessionKey) || null;
    if (oldState.channelId && oldState.channelId !== newState.channelId) {
      recordVoiceTransition(guild.id, userId, oldState.channel, newState.channel);
      const joinTime = typeof priorVcSession === 'number' ? priorVcSession : priorVcSession?.joinTime;
      if (joinTime) {
        const elapsedMinutes = Math.max(1, Math.round((Date.now() - joinTime) / 60000));
        db.recordVoiceActivity(guild.id, oldState.channelId, userId, elapsedMinutes);
      }
      if (!newState.channelId) {
        client.vcSessions.delete(sessionKey);
      }
      scheduleJtcLobbyStatusSync(guild, oldState.channelId, 1500);
      // Run empty JTC temp-room cleanup before ANY early returns (cooldown/attack/HomeVC)
      cleanupAnyJtcRoomIfEmpty(guild, oldState.channelId, {
        scheduleBotOnlyGraceMs: 4_000,
        reason: 'JTC: All members left, auto-cleanup'
      }).catch(() => null);
    }
    if (newState.channelId && oldState.channelId !== newState.channelId) {
      client.vcSessions.set(sessionKey, { channelId: newState.channelId, joinTime: Date.now() });

      if (newState.member?.user) {
        updateUserPrimaryGuildCache(newState.member.user);
      }
      if (newState.member && !newState.member.user?.bot && db.isJtcChannel(newState.channelId)) {
        syncJtcRoomTiming(guild, newState.channelId).catch(() => null);
      }
      if (newState.member && !newState.member.user?.bot) {
        tagDragPromise = evaluateTagDragForMember(newState.member, { reason: 'voiceStateUpdate: joined or switched VC' }).catch(() => false);
      }

      // JTC Welcome Chime Alert
      const activeJtc = db.getJtcChannel(newState.channelId);
      if (activeJtc && (activeJtc.chime || guildCfg?.jtcChime)) {
        try {
          const targetTextCh = activeJtc.textChannelId ? (guild.channels.cache.get(activeJtc.textChannelId) || await guild.channels.fetch(activeJtc.textChannelId).catch(() => null)) : newState.channel;
          if (targetTextCh && targetTextCh.isTextBased()) {
            const userLink = formatUserLink(newState.member || userId, guild);
            const chLink = formatChannelLink(newState.channel || newState.channelId, guild);
            const chimeMsg = `**Entrance Chime | <a:03_tick_circle:1565665642084827206>**\n-# > Welcome ${userLink} to ${chLink}!`;
            targetTextCh.send({ content: chimeMsg }).catch(() => null);
          }
        } catch {}
      }
    }

    // ==========================================
    // VOICE ROLE ENFORCEMENT (Auto Assign / Remove)
    // Applies to ALL members: Server Owner, Bot Owner, Users & Bots
    // ==========================================
    const voiceRoleId = db.getVoiceRole ? db.getVoiceRole(guild.id) : guildCfg?.voiceRoleId;
    if (voiceRoleId) {
      const targetMember = newState.member || oldState.member || guild.members.cache.get(userId) || await guild.members.fetch(userId).catch(() => null);
      if (targetMember) {
        try {
          const botMember = guild.members.me || await guild.members.fetch(client.user.id).catch(() => null);
          if (botMember && botMember.permissions.has(PermissionFlagsBits.ManageRoles)) {
            const role = guild.roles.cache.get(voiceRoleId) || await guild.roles.fetch(voiceRoleId).catch(() => null);
            if (role && botMember.roles.highest.position > role.position) {
              const isInVc = !!newState.channelId;
              const hasRole = targetMember.roles.cache.has(voiceRoleId);

              if (isInVc && !hasRole) {
                await targetMember.roles.add(role, 'Athena VoiceRole: Connected to voice channel').catch(() => null);
              } else if (!isInVc && hasRole) {
                await targetMember.roles.remove(role, 'Athena VoiceRole: Disconnected from voice channel').catch(() => null);
              }
            }
          }
        } catch (err) {
          console.error('[VoiceRole] Error enforcing voice role:', err);
        }
      }
    }

    // ==========================================
    // VC CAM-MODE ENFORCEMENT (Undeafened + Mic Unmuted + 3s Camera Gate)
    // ==========================================
    handleCamModeVoiceState(oldState, newState).catch(() => null);

    // ==========================================
    // VOICE SUPPRESSION ENFORCEMENT (Stage Suppress + Persistent VC Mute)
    // ==========================================
    handleVoiceSuppressionState(oldState, newState).catch(() => null);

    const theaterVcId = guildCfg?.theaterModeVcId;
    if (theaterVcId && member && !member.user.bot) {
      import('../utils/helpers.js').then(async ({ isAuthorized }) => {
        if (!(await isAuthorized(member.user, guild))) {
          // If joined Theater VC
          if (newState.channelId === theaterVcId && oldState.channelId !== theaterVcId) {
             if (!newState.serverMute || !newState.serverDeaf) {
               await member.edit({ mute: true, deaf: true }).catch(() => null);
             }
          }
          // If left Theater VC
          else if (oldState.channelId === theaterVcId && newState.channelId !== theaterVcId) {
             if (newState.channelId) {
               // They joined another VC — never unmute users under voice suppression!
               if (!db.isVoiceSuppressed?.(guild.id, member.id)) {
                 const updates = {};
                 if (newState.serverMute) updates.mute = false;
                 if (newState.serverDeaf) updates.deaf = false;
                 if (Object.keys(updates).length > 0) {
                   await member.edit(updates).catch(() => null);
                 }
               }
             } else {
               // They fully disconnected. Voice state can't be mutated.
             }
          }
          // If in Theater VC and voice state changed (e.g. unmuted by someone else or exploiting glitch)
          else if (newState.channelId === theaterVcId && oldState.channelId === theaterVcId) {
             if (!newState.serverMute || !newState.serverDeaf) {
                // Evasion detected
                await member.edit({ mute: true, deaf: true }).catch(() => null);
                
                let culpritId = member.id;
                let culpritUser = member.user;

                // Function to fetch Audit Logs with retry for speed & accuracy
                const findCulprit = async () => {
                  try {
                    let auditLogs = await guild.fetchAuditLogs({ limit: 1, type: AuditLogEvent.MemberUpdate });
                    let entry = auditLogs.entries.first();
                    if (entry && entry.target?.id === member.id && (Date.now() - entry.createdTimestamp) < 10000) {
                      return entry.executor;
                    }
                    // Wait and retry if API was too slow
                    await new Promise(r => setTimeout(r, 800));
                    auditLogs = await guild.fetchAuditLogs({ limit: 1, type: AuditLogEvent.MemberUpdate });
                    entry = auditLogs.entries.first();
                    if (entry && entry.target?.id === member.id && (Date.now() - entry.createdTimestamp) < 10000) {
                      return entry.executor;
                    }
                  } catch(e) {}
                  return null;
                };

                const executor = await findCulprit();
                if (executor) {
                  if (executor.id === client.user.id) return; // Bot did it, ignore
                  culpritId = executor.id;
                  culpritUser = executor;
                }
                
                // Do not quarantine bot owner, server owner, extra owner, or whitelisted members (user or role WL)
                if (culpritId === guild.ownerId) return;
                if (db.isExtraOwner(guild.id, culpritId)) return;
                const culpritMem = guild.members.cache.get(culpritId) || culpritId;
                if (db.isWhitelisted(guild, culpritMem, 'all', { consume: false })) return;
                const { isBotOwnerSync } = await import('../utils/helpers.js');
                if (isBotOwnerSync(culpritId)) return;
                
                const strikeKey = `${guild.id}:${culpritId}`;
                const strikes = (theaterStrikes.get(strikeKey) || 0) + 1;
                theaterStrikes.set(strikeKey, strikes);
                
                const { EmbedBuilder } = await import('discord.js');
                const accentHex = guildCfg.accentColor || '#3b82f6';
                const accentInt = parseInt(accentHex.replace('#', ''), 16);
                
                const channel = guild.channels.cache.get(newState.channelId);
                const warnEmoji = '<a:exclamation_outline1:1565666739356827759>';

                if (strikes < 3) {
                  // WARNING
                  const warnEmbed = new EmbedBuilder()
                    .setColor(accentInt)
                    .setTitle('Theater Mode Interruption')
                    .setDescription(`${warnEmoji} <@${culpritId}>\n-# kindly refrain from unmuting or undeafening members during a Theater Mode session. (\`Strike ${strikes}/3\`)`);
                  
                  if (channel) {
                    await channel.send({ content: `<@${culpritId}>`, embeds: [warnEmbed] }).catch(() => null);
                  }
                } else {
                  // QUARANTINE
                  theaterStrikes.delete(strikeKey);
                  const { executeQuarantine } = await import('../commands/security.js');

                  const dmEmbed = new EmbedBuilder()
                    .setColor(accentInt)
                    .setTitle('Quarantined')
                    .setDescription(`${warnEmoji}\n-# You have been quarantined in **${guild.name}** for repeatedly interrupting Theater Mode.`);
                  await sendGuildMemberDM(guild.id, culpritUser, { embeds: [dmEmbed] });
                  
                  const qRole = guildCfg.quarantineRoleId;
                  if (qRole) {
                     const role = guild.roles.cache.get(qRole);
                     if (role) {
                        const qEmbed = new EmbedBuilder()
                          .setColor(accentInt)
                          .setDescription(`${warnEmoji} <@${culpritId}>\n-# has been **Quarantined** for attempting to interrupt Theater Mode.`);
                        if (channel) {
                          await channel.send({ embeds: [qEmbed] }).catch(() => null);
                        }
                        
                        const culpritMember = await guild.members.fetch(culpritId).catch(() => null);
                        if (culpritMember) {
                          await executeQuarantine(guild, culpritMember, guild.members.me, 'Repeatedly interrupting Theater Mode (3 Strikes)', null, client);
                        }
                     }
                  }
                }
             }
          }
        }
      });
    }
    // ==========================================
    // VC PROTECTION INTERCEPTOR (Mute & Deafen)
    // ==========================================
    if (newState.channelId && db.isVcProtected(guild.id, userId) && !db.isVoiceSuppressed(guild.id, userId)) {
      const becameMuted = Boolean(newState.serverMute && (!oldState.serverMute || !oldState.channelId));
      const becameDeafened = Boolean(newState.serverDeaf && (!oldState.serverDeaf || !oldState.channelId));

      if (becameMuted || becameDeafened) {
        (async () => {
          if (!client.consumedVcProtectAuditIds) client.consumedVcProtectAuditIds = new Map();
          const wantMute = becameMuted;
          const wantDeaf = becameDeafened;
          const changeMatches = (c) => {
            const val = c.new_value !== undefined ? c.new_value : c.new;
            return (wantMute && c.key === 'mute' && val === true) || (wantDeaf && c.key === 'deaf' && val === true);
          };

          let executor = null;
          const claimKeySuffix = `${wantMute ? 'm' : ''}${wantDeaf ? 'd' : ''}`;
          const retryDelays = [0, 120, 220];
          for (let attempt = 0; attempt < retryDelays.length && !executor; attempt++) {
            if (retryDelays[attempt] > 0) await new Promise(r => setTimeout(r, retryDelays[attempt]));

            const ring = findVoiceAuditEntry(guild.id, AuditLogEvent.MemberUpdate, {
              targetId: userId,
              excludeExecutorId: client.user?.id,
              changeMatches,
              entryMatches: (e) => !client.consumedVcProtectAuditIds.has(`${e.id}:${claimKeySuffix}`),
              maxAgeMs: 12_000
            });
            if (ring?.executor) {
              client.consumedVcProtectAuditIds.set(`${ring.id}:${claimKeySuffix}`, Date.now());
              executor = ring.executor;
              break;
            }

            if (attempt === retryDelays.length - 1 && client.token) {
              const rawLogs = await sharedFetchAuditLogs(guild.id, client.token, AuditLogEvent.MemberUpdate, 5).catch(() => null);
              const entries = rawLogs?.audit_log_entries || [];
              const match = entries.find(e => {
                if (e.target_id !== userId || e.user_id === client.user?.id) return false;
                if (Date.now() - snowflakeTimestampMs(e.id) >= 15_000) return false;
                if (client.consumedVcProtectAuditIds.has(`${e.id}:${claimKeySuffix}`)) return false;
                return Array.isArray(e.changes) && e.changes.some(changeMatches);
              });
              if (match?.user_id) {
                client.consumedVcProtectAuditIds.set(`${match.id}:${claimKeySuffix}`, Date.now());
                const u = rawLogs?.users?.find(usr => usr.id === match.user_id);
                executor = u ? { id: u.id, tag: u.username } : { id: match.user_id };
                break;
              }
            }
          }

          // Prune old audit claim keys cleanly
          if (client.consumedVcProtectAuditIds.size > 500) {
            const cutoff = Date.now() - 60_000;
            for (const [k, ts] of client.consumedVcProtectAuditIds.entries()) {
              if (ts < cutoff) client.consumedVcProtectAuditIds.delete(k);
            }
          }

          // Allow explicit Server Owner or Bot Owner override when verified on this mute/deafen audit entry
          if (executor && (isBotOwnerSync(executor.id) || executor.id === guild.ownerId)) {
            return;
          }

          const targetMember = newState.member || guild.members.cache.get(userId) || await guild.members.fetch(userId).catch(() => null);
          if (targetMember?.voice) {
            if (newState.serverMute) {
              await targetMember.voice.setMute(false, 'Athena VcProtect: Protected user cannot be server-muted').catch(err => {
                console.error(`[VcProtect] Failed to unmute protected user ${userId} in ${guild.id}:`, err?.message || err);
              });
            }
            if (newState.serverDeaf) {
              await targetMember.voice.setDeaf(false, 'Athena VcProtect: Protected user cannot be server-deafened').catch(err => {
                console.error(`[VcProtect] Failed to undeafen protected user ${userId} in ${guild.id}:`, err?.message || err);
              });
            }
          }

          if (executor && executor.id !== client.user?.id && executor.id !== userId) {
            const botMe = guild.members.me || await guild.members.fetch(client.user.id).catch(() => null);
            const execMember = guild.members.cache.get(executor.id) || await guild.members.fetch(executor.id).catch(() => null);
            if (execMember && botMe) {
              const targetLabel = formatUserLink(targetMember || userId, guild);
              await handleWarn(guild, botMe, execMember, `Automated: Illegally muting/deafening protected user ${targetLabel}`, true).catch(() => null);
            }
          }
        })().catch(err => console.error('[VcProtect] Enforcement error:', err?.message || err));
      }
    }
    // ==========================================
    // STATS TRACKER & VOICE XP
    // ==========================================
    if (!newState.member?.user.bot) {
      const oldChannelId = oldState.channelId;
      const newChannelId = newState.channelId;

      if (oldChannelId !== newChannelId) {

        // ==========================================
        // MOVE PROTECTION INTERCEPTOR
        // ==========================================
        const joinedJtcRec = newChannelId ? db.getJtcChannel(newChannelId) : null;
        const isNewJtcAutoMove = Boolean(
          (newChannelId && db.isJtcLobbyChannel(guild.id, newChannelId)) ||
          (joinedJtcRec && joinedJtcRec.ownerId === userId && Date.now() - (joinedJtcRec.createdAt || 0) < 10_000)
        );
        if (
          oldChannelId &&
          newChannelId &&
          !isNewJtcAutoMove &&
          !db.isJtcLobbyChannel(guild.id, oldChannelId) &&
          db.isMoveProtected(guild.id, userId)
        ) {
          (async () => {
            let executor = null;
            const retryDelays = [0, 140, 320];
            for (let attempt = 0; attempt < retryDelays.length && !executor; attempt++) {
              if (retryDelays[attempt] > 0) await new Promise(r => setTimeout(r, retryDelays[attempt]));

              const ring = findVoiceAuditEntry(guild.id, AuditLogEvent.MemberMove, {
                extraChannelId: newChannelId,
                excludeExecutorId: client.user?.id,
                maxAgeMs: 12_000
              });
              if (ring?.executor && claimMoveAuditCount(client, ring.id, ring.extraCount ?? 1, ring.timestamp)) {
                executor = ring.executor;
                break;
              }

              if (attempt >= 1) {
                const rawLogs = client.token
                  ? await sharedFetchAuditLogs(guild.id, client.token, AuditLogEvent.MemberMove, 5).catch(() => null)
                  : null;
                const rawEntries = rawLogs?.audit_log_entries || [];
                const rawMatch = rawEntries.find(e => {
                  if (!e.user_id || e.user_id === client.user?.id || e.user_id === userId) return false;
                  if (e.options?.channel_id !== newChannelId) return false;
                  return claimMoveAuditCount(client, e.id, e.options?.count ?? 1, snowflakeTimestampMs(e.id));
                });
                if (rawMatch?.user_id) {
                  const u = rawLogs?.users?.find(usr => usr.id === rawMatch.user_id);
                  executor = u ? { id: u.id, tag: u.username } : { id: rawMatch.user_id };
                  break;
                }

                if (!executor && typeof guild.fetchAuditLogs === 'function') {
                  const auditLogs = await guild.fetchAuditLogs({ limit: 5, type: AuditLogEvent.MemberMove }).catch(() => null);
                  const moveLog = auditLogs?.entries?.find(e => {
                    if (e.extra?.channel?.id !== newChannelId) return false;
                    if (!e.executor?.id || e.executor.id === client.user?.id || e.executor.id === userId) return false;
                    return claimMoveAuditCount(client, e.id, e.extra?.count ?? 1, e.createdTimestamp);
                  });
                  if (moveLog?.executor) {
                    executor = moveLog.executor;
                    break;
                  }
                }
              }
            }

            if (executor && executor.id !== client.user?.id && executor.id !== userId) {
              if (isBotOwnerSync(executor.id) || executor.id === guild.ownerId) {
                return;
              }
              const oldCh = guild.channels.cache.get(oldChannelId) || await guild.channels.fetch(oldChannelId).catch(() => null);
              const targetMember = newState.member || guild.members.cache.get(userId) || await guild.members.fetch(userId).catch(() => null);
              if (oldCh && targetMember?.voice?.channelId) {
                await targetMember.voice.setChannel(oldChannelId, 'Athena MoveProtection: Reverted unauthorized VC move').catch(err => {
                  console.error('[MoveProtection] Restitution failed:', err?.message || err);
                });
              }
              const botMe = guild.members.me || await guild.members.fetch(client.user.id).catch(() => null);
              const execMember = guild.members.cache.get(executor.id) || await guild.members.fetch(executor.id).catch(() => null);
              if (execMember && botMe) {
                const targetLabel = formatUserLink(targetMember || userId, guild);
                await handleWarn(guild, botMe, execMember, `Automated: Illegally moving protected user ${targetLabel}`, true).catch(() => null);
              }
            }
          })().catch(err => console.error('[MoveProtection] Enforcement error:', err?.message || err));
        }
        // User left or switched channels
        if (oldChannelId) {
          const prevSess = priorVcSession;
          const prevJoinTime = typeof prevSess === 'number' ? prevSess : (prevSess?.channelId === oldChannelId ? prevSess.joinTime : null);
          const seconds = prevJoinTime ? Math.max(1, Math.floor((Date.now() - prevJoinTime) / 1000)) : null;

          if (seconds !== null) {
            statsDB.logVoice(guild.id, userId, oldChannelId, seconds);

            // --- VOICE XP ---
            const xpSystem = db.getXpSystem(guild.id);
            if (xpSystem && xpSystem.enabled) {
              const minutes = Math.floor(seconds / 60);
              if (minutes > 0) {
                const userXp = db.getUserXp(guild.id, userId);
                const mult = getRoleMultiplier(guild.id, oldState.member || newState.member);
                const totalXpGained = Math.floor(minutes * (getRandomXp() / 1.5) * mult);
                userXp.xp += totalXpGained;
                const newLevel = calculateLevel(userXp.xp);
                if (newLevel > userXp.level) {
                  userXp.level = newLevel;
                  processLevelUp(client, guild, oldState.member || newState.member, newLevel).catch(() => null);
                }
                db.setUserXp(guild.id, userId, userXp);
              }
            }
          }

          let durStr = 'session started before restart';
          if (seconds !== null) {
            const s = seconds % 60;
            const m = Math.floor(seconds / 60) % 60;
            const h = Math.floor(seconds / 3600);
            if (h > 0) durStr = `lasted ${h}h ${m}m ${s}s`;
            else if (m > 0) durStr = `lasted ${m}m ${s}s`;
            else durStr = `lasted ${s}s`;
          }

          const actorMember = member || oldState.member;
          const actorName = actorMember?.user?.username || actorMember?.displayName || userId;
          const userLink = formatUserLink(actorMember || userId, guild);
          const oldChannelLink = formatChannelLink(oldChannelId, guild);

          // --- VOICE LOGGING (ServerLogs unified + legacy dedicated voiceLogChannel only when different) ---
          (async () => {
            const latestCfg = db.getGuildConfig(guild.id);
            const voiceModuleActive = isServerLogModuleEnabled(guild.id, 'voice');
            const serverVoiceTarget = voiceModuleActive ? resolveServerLogChannelId(latestCfg, 'voice') : null;
            const dedicatedVoiceCh = latestCfg?.serverLogs?.modules?.voice?.enabled === false ? null : latestCfg?.voiceLogChannel;

            if (!newChannelId && dedicatedVoiceCh && dedicatedVoiceCh !== serverVoiceTarget) {
              const logChannel = guild.channels.cache.get(dedicatedVoiceCh) || await guild.channels.fetch(dedicatedVoiceCh).catch(() => null);
              if (logChannel && logChannel.isTextBased()) {
                const leaveEmbed = new EmbedBuilder()
                  .setAuthor({ name: actorName, ...(actorMember ? { iconURL: getSafeUserAvatar(actorMember, 128) } : {}) })
                  .setColor('#ff0000')
                  .setDescription(`${userLink} left voice channel ${oldChannelLink}. (${durStr})`)
                  .setFooter({ text: guild.name, iconURL: getSafeGuildIcon(guild, 128) || undefined })
                  .setTimestamp();
                await logChannel.send({ embeds: [leaveEmbed] }).catch(err => {
                  console.warn(`[VoiceLog] Failed leave send in ${guild.id} -> ${dedicatedVoiceCh}: [${err?.code || 'ERR'}] ${err?.message}`);
                });
              }
            }

            if (!voiceModuleActive) return;
            const isSwitch = Boolean(newChannelId);
            const vcEmbed = buildServerLogEmbed({
              title: isSwitch ? 'Voice channel switched' : 'Voice channel left',
              color: isSwitch ? '#5865F2' : '#ED4245',
              attributes: {
                'Member': `${userLink} (\`${userId}\`)`,
                ...(isSwitch
                  ? { 'From': oldChannelLink, 'To': formatChannelLink(newChannelId, guild) }
                  : { 'Channel': oldChannelLink }),
                'Duration': durStr
              },
              client
            });
            await logServerEvent(guild, 'voice', vcEmbed);
          })().catch(err => {
            console.warn(`[VoiceLog] Leave/switch handler error in ${guild.id}: ${err?.message || err}`);
          });
        }

        // User joined or switched to a new channel
        if (newChannelId) {
          client.vcSessions.set(sessionKey, {
            channelId: newChannelId,
            joinTime: Date.now()
          });

          const actorMember = member || oldState.member;
          const actorName = actorMember?.user?.username || actorMember?.displayName || userId;
          const userLink = formatUserLink(actorMember || userId, guild);
          const newChannelLink = formatChannelLink(newChannelId, guild);

          // --- VOICE LOGGING (Join -> ServerLogs unified + legacy dedicated voiceLogChannel only when different) ---
          (async () => {
            const latestCfg = db.getGuildConfig(guild.id);
            const voiceModuleActive = isServerLogModuleEnabled(guild.id, 'voice');
            const serverVoiceTarget = voiceModuleActive ? resolveServerLogChannelId(latestCfg, 'voice') : null;
            const dedicatedVoiceCh = latestCfg?.serverLogs?.modules?.voice?.enabled === false ? null : latestCfg?.voiceLogChannel;

            if (dedicatedVoiceCh && dedicatedVoiceCh !== serverVoiceTarget) {
              const logChannel = guild.channels.cache.get(dedicatedVoiceCh) || await guild.channels.fetch(dedicatedVoiceCh).catch(() => null);
              if (logChannel && logChannel.isTextBased()) {
                const joinEmbed = new EmbedBuilder()
                  .setAuthor({ name: actorName, ...(actorMember ? { iconURL: getSafeUserAvatar(actorMember, 128) } : {}) })
                  .setColor('#00ff00')
                  .setDescription(`${userLink} joined voice channel ${newChannelLink}.`)
                  .setFooter({ text: guild.name, iconURL: getSafeGuildIcon(guild, 128) || undefined })
                  .setTimestamp();
                await logChannel.send({ embeds: [joinEmbed] }).catch(err => {
                  console.warn(`[VoiceLog] Failed join send in ${guild.id} -> ${dedicatedVoiceCh}: [${err?.code || 'ERR'}] ${err?.message}`);
                });
              }
            }

            if (!oldChannelId && voiceModuleActive) {
              const vcEmbed = buildServerLogEmbed({
                title: 'Voice channel joined',
                color: '#43B581',
                attributes: {
                  'Member': `${userLink} (\`${userId}\`)`,
                  'Channel': newChannelLink
                },
                client
              });
              await logServerEvent(guild, 'voice', vcEmbed);
            }
          })().catch(err => {
            console.warn(`[VoiceLog] Join handler error in ${guild.id}: ${err?.message || err}`);
          });
        }
      }
    }

    // ==========================================
    // BOT HOME VC RESTORE (Instant Reconnect)
    // ==========================================
    if (userId === client.user.id) {
      const config = db.getGuildConfig(guild.id);
      const homeVcId = config.homeVcId;
      if (!homeVcId) return;

      // Ensure we don't yank the bot out if it's currently playing music or soundboard!
      const queue = getQueue(guild.id);
      if (queue && (queue.isPlaying || queue.current || queue.songs.length > 0 || queue.isPreparing)) {
         // Bot is playing music in a channel, leave it alone!
         return;
      }

      if (activeVoiceSessions && activeVoiceSessions.has(guild.id)) {
         // Bot is playing soundboard SFX or streaming radio, leave it alone!
         return;
      }

      if (newState.channelId !== homeVcId) {
        console.log(`[HomeVC] Bot voice state changed in ${guild.name} (channel: ${newState.channelId}). Restoring home VC...`);
        
        setTimeout(async () => {
          try {
            const freshGuild = client.guilds.cache.get(guild.id);
            if (!freshGuild) return;
            const latestHomeVcId = db.getGuildConfig(freshGuild.id)?.homeVcId;
            if (!latestHomeVcId) return;
            const currentVcId = freshGuild.members.me?.voice?.channelId;
            if (currentVcId !== latestHomeVcId) {
              await connectToHomeVc(freshGuild, latestHomeVcId, true);
            }
          } catch (e) {}
        }, 1500);
      }
      return;
    }

    // ==========================================
    // BOT HOME VC DYNAMIC STATUS SYNC (only on VC joins/leaves/moves when enabled)
    // ==========================================
    const config = db.getGuildConfig(guild.id);
    const homeVcId = config.homeVcId;
    if (homeVcId && config.vcStatusEnabled !== false && oldState.channelId !== newState.channelId) {
      const homeChannel = guild.channels.cache.get(homeVcId);
      if (homeChannel) {
        updateBotVcStatus(homeChannel).catch(() => null);
      }
    }

    // ==========================================
    // JOIN TO CREATE — USER JOINED A CHANNEL
    // ==========================================
    const jtcConfig = db.getJtcConfig(guild.id);
    const joinedChannelId = newState.channelId;
    const tierInfo = joinedChannelId ? db.getTierInfo(guild.id, joinedChannelId) : null;
    const isStandardLobby = Boolean(
      joinedChannelId &&
      jtcConfig &&
      (
        (jtcConfig.lobbyChannelId && joinedChannelId === jtcConfig.lobbyChannelId) ||
        (jtcConfig.secondaryLobbyChannelId && joinedChannelId === jtcConfig.secondaryLobbyChannelId)
      )
    );

    if (joinedChannelId && oldState.channelId !== joinedChannelId && (isStandardLobby || tierInfo)) {
      const member = newState.member;
      if (!member || member.user?.bot) return;

      // Wait briefly if a Server Tag auto-drag rule is evaluating this join so JTC & TagDrag never race
      if (typeof tagDragPromise?.then === 'function' && db.getTagDragConfig(guild.id)?.rules?.some(r => r.enabled)) {
        await Promise.race([tagDragPromise, new Promise(r => setTimeout(r, 800))]).catch(() => null);
      }

      // Abort if the member already moved/left the JTC lobby while async hooks settled
      const currentLiveChId = guild.voiceStates?.cache?.get(member.id)?.channelId;
      if (guild.voiceStates?.cache?.has(member.id) && currentLiveChId !== joinedChannelId) return;

      // Skip JTC room creation if user is actively in a VCDrag / TagDrag loop
      if (isUserInDragSession(guild.id, member.id)) return;

      // ⚡ SECURITY FAST-PATH: Do not create channels during active server attacks
      // Allocates 100% of network throughput and REST rate limits to the Anti-Nuke defense engine
      if (isGuildUnderAttack(guild.id)) return;

      // ⚡ ANTI-SPAM FLOOD GATEWAY: Cooldown per user to prevent rapid channel spawn abuse
      if (!client.jtcCreationCooldowns) client.jtcCreationCooldowns = new Map();
      const cooldownKey = `${guild.id}-${member.id}`;
      const now = Date.now();
      if (client.jtcCreationCooldowns.has(cooldownKey) && now - client.jtcCreationCooldowns.get(cooldownKey) < 3000) {
        return;
      }
      client.jtcCreationCooldowns.set(cooldownKey, now);

      try {
        const joinedChannel = newState.channel || guild.channels.cache.get(joinedChannelId) || await guild.channels.fetch(joinedChannelId).catch(() => null);
        const tieredCfg = tierInfo ? db.getTieredJtcConfig(guild.id) : null;
        const targetCategoryId = tierInfo
          ? (tieredCfg?.categoryId || joinedChannel?.parentId || null)
          : (jtcConfig?.categoryId || joinedChannel?.parentId || null);

        let channelName = `${member.displayName}'s Room`;
        let userLimit = 0;

        if (tierInfo) {
          userLimit = tierInfo.userLimit;
          if (tierInfo.tier === 'solo') channelName = `${member.displayName}'s Solo`;
          else if (tierInfo.tier === 'duo') channelName = `${member.displayName}'s Duo`;
          else if (tierInfo.tier === 'trio') channelName = `${member.displayName}'s Trio`;
          else if (tierInfo.tier === 'squad') channelName = `${member.displayName}'s Squad`;
          else if (tierInfo.tier === 'unlimited') channelName = `${member.displayName}'s Room`;
        }

        // Build secure permission overwrites
        const overwrites = [
          {
            id: guild.roles.everyone.id,
            allow: [PermissionFlagsBits.Connect, PermissionFlagsBits.Speak, PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]
          },
          {
            id: member.id,
            allow: [
              PermissionFlagsBits.Connect, 
              PermissionFlagsBits.Speak, 
              PermissionFlagsBits.ViewChannel, 
              PermissionFlagsBits.MuteMembers, 
              PermissionFlagsBits.DeafenMembers, 
              PermissionFlagsBits.SendMessages
            ]
          },
          {
            id: client.user.id,
            allow: [
              PermissionFlagsBits.Connect, 
              PermissionFlagsBits.ManageChannels, 
              PermissionFlagsBits.MoveMembers, 
              PermissionFlagsBits.ViewChannel, 
              PermissionFlagsBits.SendMessages,
              PermissionFlagsBits.EmbedLinks,
              PermissionFlagsBits.ReadMessageHistory,
              PermissionFlagsBits.UseApplicationCommands
            ]
          }
        ];

        // ⚡ ATOMIC QUARANTINE INTEGRATION: Auto-deny quarantined rogue accounts with zero extra REST requests
        const guildCfg = db.getGuildConfig(guild.id);
        if (guildCfg?.quarantineRoleId) {
          overwrites.push({
            id: guildCfg.quarantineRoleId,
            deny: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.Speak]
          });
        }

        // Create the temp voice channel (pre-mark before create to avoid WS race)
        markPendingSelfCreate(guild.id, 'channel', channelName);
        const tempChannel = await guild.channels.create({
          name: channelName,
          type: ChannelType.GuildVoice,
          userLimit: userLimit,
          parent: targetCategoryId,
          permissionOverwrites: overwrites,
          reason: `JTC: Created by ${member.user.tag}${tierInfo ? ` (${tierInfo.label})` : ''}`
        });

        // ⚡ ANTI-NUKE SYNCHRONIZATION: Mark channel handled to bypass Anti-Nuke locks & audit spikes
        markRestorationQueued(tempChannel.id);
        db.addJtcChannel(tempChannel.id, member.id, guild.id, tierInfo?.tier || null);

        // Set initial dynamic voice room status with live VC elapsed timing
        const roomStatus = buildJtcRoomStatus(guild.id, tierInfo, Date.now());
        setVoiceChannelStatus(guild.client, tempChannel.id, roomStatus).catch(() => null);

        // Move the member into their new channel
        const lobbyChannelId = newState.channelId;
        const lobbyName = newState.channel?.name || 'JTC Lobby';
        const moved = await member.voice.setChannel(
          tempChannel,
          `JTC: Auto-created ${tierInfo ? tierInfo.label : 'Private'} room after ${member.user.tag} joined ${lobbyName}`
        ).then(() => true).catch(() => false);
        scheduleJtcLobbyStatusSync(guild, lobbyChannelId, 1500);

        if (!moved) {
          await cleanupJtcRoomIfEmpty(guild, tempChannel.id, {
            purgeBotOnly: false,
            reason: 'JTC: User disconnected before move'
          }).catch(() => null);
          return;
        }

        // Ghost channel sweeper: If they didn't move, or left instantly, purge cleanly
        setTimeout(() => {
          cleanupJtcRoomIfEmpty(guild, tempChannel.id, {
            purgeBotOnly: false,
            reason: 'JTC: User failed to move or instantly left'
          }).catch(() => null);
        }, 3000);

        const vcPanel = buildControlPanel(tempChannel, member);

        // ── Interface channel: ONE persistent panel, never duplicated ──
        const freshCfg = db.getJtcConfig(guild.id);
        if (freshCfg?.panelChannelId && isStandardLobby) {
          const panelCh = guild.channels.cache.get(freshCfg.panelChannelId);
          if (panelCh) {
            let existingMsg = null;
            if (freshCfg.panelMessageId) {
              existingMsg = await panelCh.messages.fetch(freshCfg.panelMessageId).catch(() => null);
            }
            if (!existingMsg && !client.jtcPanelLocks.has(guild.id)) {
              client.jtcPanelLocks.add(guild.id);
              try {
                // Fetch again to be absolutely sure no other process created it in the last few ms
                const freshCfgCheck = db.getJtcConfig(guild.id);
                const stillNoMsg = freshCfgCheck.panelMessageId ? await panelCh.messages.fetch(freshCfgCheck.panelMessageId).catch(() => null) : null;
                
                if (!stillNoMsg) {
                  const sharedPanel = buildSharedPanel(guild);
                  const sentMsg = await panelCh.send(sharedPanel).catch(e => console.error('[JTC] Interface channel send failed:', e.message));
                  if (sentMsg) {
                    db.setPanelMessageId(guild.id, sentMsg.id);
                    console.log(`[JTC] Created persistent panel in #${panelCh.name}`);
                  }
                }
              } finally {
                setTimeout(() => client.jtcPanelLocks.delete(guild.id), 5000); // Release lock after 5s
              }
            }
          }
        }

        // ── Send panel to VC text chat (only if channel still exists and has members) ──
        setTimeout(async () => {
          try {
            const freshChannel = guild.channels.cache.get(tempChannel.id) || await guild.channels.fetch(tempChannel.id).catch(() => null);
            if (!freshChannel || freshChannel.members.size === 0) return;
            await freshChannel.send(vcPanel).catch((err) => {
              if (err?.code !== 10003) {
                console.warn(`[JTC] Failed to send VC control panel in ${freshChannel.id}:`, err?.message || err);
              }
            });
          } catch {}
        }, 1500);

      } catch (err) {
        console.error('[JTC] Failed to create temp channel:', err);
      }
    }

    // ==========================================
    // AUTO-UPDATE SERVER STATS (VC Users & Active VC)
    // ==========================================
    if (oldState.channelId !== newState.channelId && guild) {
      import('../commands/serverstats.js').then(m => {
        m.scheduleServerStatsUpdate(guild, 'voiceStateUpdate');
      }).catch(() => null);
    }
  }
};
