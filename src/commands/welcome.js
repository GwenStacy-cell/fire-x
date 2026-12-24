import { getRandomHeadingGlyph, BULLET_EMOJI, TICK_EMOJI, WRONG_EMOJI, WARN_EMOJI } from '../utils/emojis.js';
import { PermissionFlagsBits, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, ChannelSelectMenuBuilder, ChannelType, AuditLogEvent, MessagePayload, Routes } from 'discord.js';
import db from '../database.js';
import cv2 from '../cv2.js';
import { convertMp4ToGif, uploadGifToDiscord } from '../utils/mediaConverter.js';
import { isBotOwnerSync, isExtraOwnerOrHigher, cleanDisplayName, getSafeUserAvatar, getSafeGuildIcon, isValidImageUrl, formatChannelLink } from '../utils/helpers.js';
import { resolveMediaUrl, isPinterestUrl } from '../utils/pinterest.js';
import { resolveWelcomeConfigMedia, clearCachedWelcomeMediaFile, invalidateMediaHealthCache } from '../utils/mediaRefresh.js';
import { syncWelcomeLeaveToMongoNow, syncGuildWelcomeFromMongoIfNewer } from '../utils/mongoSync.js';

// ============================================================
// ORDINAL NUMBER HELPER (1st, 2nd, 3rd, 142nd...)
// ============================================================
function getOrdinal(n) {
  const num = parseInt(n, 10);
  if (isNaN(num)) return String(n || 0);
  const s = ['th', 'st', 'nd', 'rd'];
  const v = num % 100;
  return num + (s[(v - 20) % 10] || s[v] || s[0]);
}

// ============================================================
// COMPREHENSIVE PLACEHOLDER RESOLVER
// Supports {membercount}, {user}, {server}, {avatar}, {ordinal}, etc.
// ============================================================
export function resolvePlaceholders(text, memberOrUser, guildParam = null, cfg = {}, extraData = {}) {
  if (!text || typeof text !== 'string') return '';
  if (!memberOrUser) return text;

  const guild = guildParam || memberOrUser.guild || memberOrUser.client?.guilds?.cache?.get(memberOrUser.guildId) || null;
  const user = memberOrUser.user || memberOrUser;
  const username = cleanDisplayName(user?.username || 'User');
  const displayName = cleanDisplayName(memberOrUser?.displayName || username);
  const userId = memberOrUser?.id || user?.id || '';
  const tag = user?.tag || (user?.discriminator && user.discriminator !== '0' ? `${user.username}#${user.discriminator}` : user?.username) || username;

  let userFormat = userId ? `<@${userId}>` : username;
  if (cfg.nameFormat === 'user_link' && userId) {
    userFormat = `[${username}](https://discord.com/users/${userId})`;
  } else if (cfg.nameFormat === 'nick_link' && userId) {
    userFormat = `[${displayName}](https://discord.com/users/${userId})`;
  }

  const avatarUrl = getSafeUserAvatar(memberOrUser, 256);
  const serverIcon = getSafeGuildIcon(guild, 256) || '';
  const memberCount = guild?.memberCount || guild?.members?.cache?.size || 0;
  const countStr = String(memberCount);
  const ordinalStr = getOrdinal(memberCount);
  const serverName = guild?.name || 'Server';
  const serverId = guild?.id || '';
  const ownerId = guild?.ownerId || '';
  const ownerMention = ownerId ? `<@${ownerId}>` : 'Unknown';

  let userCreated = user?.createdTimestamp || user?.createdAt?.getTime?.();
  if (!userCreated && user?.id) {
    try {
      userCreated = Number((BigInt(user.id) >> 22n) + 1420070400000n);
    } catch {}
  }
  userCreated = userCreated || Date.now();

  const memberJoined = memberOrUser?.joinedTimestamp || memberOrUser?.joinedAt?.getTime?.() || Date.now();
  const createdTs = Math.floor(userCreated / 1000);
  const joinedTs = Math.floor(memberJoined / 1000);
  const leaveReason = extraData?.leaveReason || 'Left on will';

  return text
    // 1. Compound / Multi-word Placeholders (longer tokens replaced first)
    .replace(/\{server\.membercount\}/gi, countStr)
    .replace(/\{server\.member_count\}/gi, countStr)
    .replace(/\{server\.members\}/gi, countStr)
    .replace(/\{server\.count\}/gi, countStr)
    .replace(/\{guild\.membercount\}/gi, countStr)
    .replace(/\{guild\.member_count\}/gi, countStr)
    .replace(/\{guild\.members\}/gi, countStr)
    .replace(/\{guild\.count\}/gi, countStr)
    .replace(/\{membercount\}/gi, countStr)
    .replace(/\{member_count\}/gi, countStr)
    .replace(/\{members\}/gi, countStr)
    .replace(/\{ordinal_membercount\}/gi, ordinalStr)
    .replace(/\{ordinal_count\}/gi, ordinalStr)
    .replace(/\{ordinal\}/gi, ordinalStr)

    // 2. User Placeholders
    .replace(/\{user\.username\}/gi, username)
    .replace(/\{user\.name\}/gi, username)
    .replace(/\{username\}/gi, username)
    .replace(/\{displayname\}/gi, displayName)
    .replace(/\{display_name\}/gi, displayName)
    .replace(/\{nickname\}/gi, displayName)
    .replace(/\{nick\}/gi, displayName)
    .replace(/\{user\.mention\}/gi, userFormat)
    .replace(/\{usermention\}/gi, userFormat)
    .replace(/\{user_mention\}/gi, userFormat)
    .replace(/\{mention\}/gi, userId ? `<@${userId}>` : username)
    .replace(/\{user\.tag\}/gi, tag)
    .replace(/\{usertag\}/gi, tag)
    .replace(/\{tag\}/gi, tag)
    .replace(/\{user\.id\}/gi, userId)
    .replace(/\{userid\}/gi, userId)
    .replace(/\{user\.avatar\}/gi, avatarUrl)
    .replace(/\{useravatar\}/gi, avatarUrl)
    .replace(/\{user_avatar\}/gi, avatarUrl)
    .replace(/\{avatar\}/gi, avatarUrl)
    .replace(/\{user\.created_at\}/gi, `<t:${createdTs}:R>`)
    .replace(/\{created_at\}/gi, `<t:${createdTs}:R>`)
    .replace(/\{created\}/gi, `<t:${createdTs}:R>`)
    .replace(/\{user\.joined_at\}/gi, `<t:${joinedTs}:R>`)
    .replace(/\{joined_at\}/gi, `<t:${joinedTs}:R>`)
    .replace(/\{joined\}/gi, `<t:${joinedTs}:R>`)

    // 2.5. Departure Reason Placeholders
    .replace(/\{leavereason\}/gi, leaveReason)
    .replace(/\{leave_reason\}/gi, leaveReason)
    .replace(/\{reason\}/gi, leaveReason)

    // 3. Server / Guild Placeholders
    .replace(/\{server\.name\}/gi, serverName)
    .replace(/\{guild\.name\}/gi, serverName)
    .replace(/\{servername\}/gi, serverName)
    .replace(/\{server_name\}/gi, serverName)
    .replace(/\{server\.id\}/gi, serverId)
    .replace(/\{guild\.id\}/gi, serverId)
    .replace(/\{serverid\}/gi, serverId)
    .replace(/\{guildid\}/gi, serverId)
    .replace(/\{server\.icon\}/gi, serverIcon)
    .replace(/\{guild\.icon\}/gi, serverIcon)
    .replace(/\{servericon\}/gi, serverIcon)
    .replace(/\{guildicon\}/gi, serverIcon)
    .replace(/\{server\.owner_id\}/gi, ownerId)
    .replace(/\{server\.owner\}/gi, ownerMention)
    .replace(/\{guild\.owner\}/gi, ownerMention)
    .replace(/\{ownerid\}/gi, ownerId)
    .replace(/\{owner\}/gi, ownerMention)
    .replace(/\{server\.boosts\}/gi, String(guild?.premiumSubscriptionCount || 0))
    .replace(/\{boost_count\}/gi, String(guild?.premiumSubscriptionCount || 0))
    .replace(/\{boosts\}/gi, String(guild?.premiumSubscriptionCount || 0))
    .replace(/\{server\.tier\}/gi, String(guild?.premiumTier || 0))
    .replace(/\{tier\}/gi, String(guild?.premiumTier || 0))
    .replace(/\{rolecount\}/gi, String(guild?.roles?.cache?.size || 0))
    .replace(/\{roles\}/gi, String(guild?.roles?.cache?.size || 0))
    .replace(/\{channelcount\}/gi, String(guild?.channels?.cache?.size || 0))
    .replace(/\{channels\}/gi, String(guild?.channels?.cache?.size || 0))

    // 4. Primary Aliases (matched last)
    .replace(/\{user\}/gi, userFormat)
    .replace(/\{member\}/gi, userFormat)
    .replace(/\{server\}/gi, serverName)
    .replace(/\{guild\}/gi, serverName)
    .replace(/\{count\}/gi, countStr)
    .replace(/\{id\}/gi, userId);
}

function resolve(text, member, cfg = {}, extraData = {}) {
  return resolvePlaceholders(text, member, member?.guild, cfg, extraData);
}

// ============================================================
// BUILD EMBED FROM CONFIG
// ============================================================
export function buildWelcomeEmbed(member, cfg, extraData = {}) {
  if (!cfg) return null;
  const isLeave = extraData?.isLeave || Boolean(extraData?.leaveReason);
  const e = new EmbedBuilder();

  // Inherit server accent color from guild configuration
  const guildConfig = member?.guild ? db.getGuildConfig(member.guild.id) : null;
  const accentColor = guildConfig?.accentColor || '#5865F2';
  try {
    const hex = accentColor.replace('#', '');
    const intVal = parseInt(hex, 16);
    e.setColor(!isNaN(intVal) ? intVal : 0x5865F2);
  } catch {
    e.setColor(0x5865F2);
  }

  const user = member?.user || member;
  const userAvatar = getSafeUserAvatar(member, 256);
  const avatarPos = cfg.avatarPos || 'thumbnail';

  const toPlainEmbedText = (rawText) => String(rawText || '')
    .replace(/\[([^\]]+)\]\(https?:\/\/[^)\s]+\)/g, '$1')
    .replace(/<@!?\d+>/g, user?.username || 'User')
    .trim();

  if (cfg.from || cfg.fromIcon || avatarPos === 'author') {
    try {
      const authorText = toPlainEmbedText(
        cfg.from ? resolve(cfg.from, member, cfg, extraData) : resolve('{username}', member, cfg, extraData)
      );

      let authorIcon = undefined;
      if (cfg.fromIcon) {
        const rawIcon = resolve(cfg.fromIcon, member, cfg, extraData);
        if (isValidImageUrl(rawIcon, { allowAttachment: true })) authorIcon = rawIcon.trim();
      }
      if (!authorIcon && avatarPos === 'author') {
        authorIcon = userAvatar;
      } else if (!authorIcon) {
        const gIcon = getSafeGuildIcon(member?.guild);
        if (gIcon) authorIcon = gIcon;
      }

      e.setAuthor({
        name: authorText.substring(0, 256) || (isLeave ? 'Goodbye' : 'Welcome'),
        ...(authorIcon && isValidImageUrl(authorIcon, { allowAttachment: true }) ? { iconURL: authorIcon } : {})
      });
    } catch (err) {}
  }

  if (cfg.title) {
    const t = resolve(cfg.title, member, cfg, extraData);
    if (t) e.setTitle(t.substring(0, 256));
  }

  if (cfg.description) {
    const d = resolve(cfg.description, member, cfg, extraData);
    if (d) e.setDescription(d.substring(0, 4096));
  } else if (!cfg.title && !cfg.from) {
    if (isLeave) {
      const displayName = cleanDisplayName(member?.displayName || user?.displayName || user?.username || 'Member');
      e.setDescription(`**${displayName} has left the server.**`);
    } else {
      e.setDescription(`**Welcome to ${member?.guild?.name || 'the server'}!**`);
    }
  }

  let thumbUrl = null;
  if (cfg.thumbnailUrl) {
    const rawThumb = resolve(cfg.thumbnailUrl, member, cfg, extraData);
    if (isValidImageUrl(rawThumb, { allowAttachment: true })) {
      thumbUrl = rawThumb.trim();
    }
  }
  if (!thumbUrl && avatarPos === 'thumbnail') {
    thumbUrl = userAvatar;
  }
  if (thumbUrl && isValidImageUrl(thumbUrl, { allowAttachment: true })) {
    try { e.setThumbnail(thumbUrl); } catch {}
  }

  let imageUrl = null;
  if (cfg.image) {
    const rawImage = resolve(cfg.image, member, cfg, extraData);
    if (isValidImageUrl(rawImage, { allowAttachment: true })) {
      imageUrl = rawImage.trim();
    }
  } else if (avatarPos === 'image') {
    imageUrl = userAvatar;
  }
  if (imageUrl && isValidImageUrl(imageUrl, { allowAttachment: true })) {
    try { e.setImage(imageUrl); } catch {}
  }

  if (cfg.footer || cfg.footerIcon || avatarPos === 'footer') {
    try {
      const footerText = toPlainEmbedText(
        cfg.footer ? resolve(cfg.footer, member, cfg, extraData) : (isLeave ? 'Goodbye!' : 'Welcome!')
      );
      let footerIcon = undefined;
      if (cfg.footerIcon) {
        const rawFooterIcon = resolve(cfg.footerIcon, member, cfg, extraData);
        if (isValidImageUrl(rawFooterIcon, { allowAttachment: true })) footerIcon = rawFooterIcon.trim();
      }
      if (!footerIcon && avatarPos === 'footer') {
        footerIcon = userAvatar;
      }

      e.setFooter({
        text: footerText.substring(0, 2048) || (isLeave ? 'Goodbye!' : 'Welcome!'),
        ...(footerIcon && isValidImageUrl(footerIcon, { allowAttachment: true }) ? { iconURL: footerIcon } : {})
      });
    } catch (err) {}
  }

  if (cfg.timestamp !== false) e.setTimestamp();

  // Leave Details: Account Created, Account Joined, Leave Reason (all together at once)
  if (cfg.showDetails) {
    let userCreated = user?.createdTimestamp || user?.createdAt?.getTime?.();
    if (!userCreated && user?.id) {
      try {
        userCreated = Number((BigInt(user.id) >> 22n) + 1420070400000n);
      } catch {}
    }
    userCreated = userCreated || Date.now();

    const memberJoined = member?.joinedTimestamp || member?.joinedAt?.getTime?.() || Date.now();
    const createdTs = Math.floor(userCreated / 1000);
    const joinedTs = Math.floor(memberJoined / 1000);
    const leaveReason = extraData?.leaveReason || 'Left on will';

    e.addFields([
      { name: 'Account Created', value: `<t:${createdTs}:R>`, inline: true },
      { name: 'Account Joined', value: `<t:${joinedTs}:R>`, inline: true },
      { name: 'Leave Reason', value: `\`${leaveReason}\``, inline: true }
    ]);
  }

  return e;
}

/**
 * Automatically determine the true cause of a member departure:
 * Detects if the member was Kicked, Banned, or Left on Will.
 */
export async function determineLeaveReason(guild, userId) {
  if (!guild || !userId) return 'Left on will';
  try {
    const { getRecentAuditEntry } = await import('../utils/antinuke.js');

    // 1. Check in-memory ring buffer (0ms sub-millisecond check)
    let kickEntry = getRecentAuditEntry(guild.id, AuditLogEvent.MemberKick, userId);
    let banEntry = getRecentAuditEntry(guild.id, AuditLogEvent.MemberBanAdd, userId);

    if (kickEntry) {
      const exec = kickEntry.executor ? cleanDisplayName(kickEntry.executor.displayName || kickEntry.executor.username) : null;
      return exec ? `Kicked by ${exec}` : 'Kicked';
    }
    if (banEntry) {
      const exec = banEntry.executor ? cleanDisplayName(banEntry.executor.displayName || banEntry.executor.username) : null;
      return exec ? `Banned by ${exec}` : 'Banned';
    }

    // 2. Fast check if user is already banned in the guild
    const ban = await guild.bans?.fetch(userId).catch(() => null);
    if (ban) {
      return ban.reason ? `Banned (${ban.reason.slice(0, 40)})` : 'Banned';
    }

    // 3. Brief wait for Discord audit logs to arrive on the REST gateway
    await new Promise(r => setTimeout(r, 450));

    // Re-check ring buffer
    kickEntry = getRecentAuditEntry(guild.id, AuditLogEvent.MemberKick, userId);
    if (kickEntry) {
      const exec = kickEntry.executor ? cleanDisplayName(kickEntry.executor.displayName || kickEntry.executor.username) : null;
      return exec ? `Kicked by ${exec}` : 'Kicked';
    }
    banEntry = getRecentAuditEntry(guild.id, AuditLogEvent.MemberBanAdd, userId);
    if (banEntry) {
      const exec = banEntry.executor ? cleanDisplayName(banEntry.executor.displayName || banEntry.executor.username) : null;
      return exec ? `Banned by ${exec}` : 'Banned';
    }

    // 4. Query Discord Audit Log directly if bot has permissions
    const me = guild.members?.me;
    if (me?.permissions?.has(PermissionFlagsBits.ViewAuditLog)) {
      const audit = await guild.fetchAuditLogs({ limit: 4 }).catch(() => null);
      if (audit) {
        const now = Date.now();
        const kLog = audit.entries.find(e => e.action === AuditLogEvent.MemberKick && e.target?.id === userId && (now - e.createdTimestamp) < 15000);
        if (kLog) {
          const exec = kLog.executor ? cleanDisplayName(kLog.executor.displayName || kLog.executor.username) : null;
          return exec ? `Kicked by ${exec}` : 'Kicked';
        }
        const bLog = audit.entries.find(e => e.action === AuditLogEvent.MemberBanAdd && e.target?.id === userId && (now - e.createdTimestamp) < 15000);
        if (bLog) {
          const exec = bLog.executor ? cleanDisplayName(bLog.executor.displayName || bLog.executor.username) : null;
          return exec ? `Banned by ${exec}` : 'Banned';
        }
      }
    }

    return 'Left on will';
  } catch {
    return 'Left on will';
  }
}

// ============================================================
// SEND MESSAGE (Shared Auto-Refreshed Media Dispatch Pipeline)
// ============================================================
async function buildLiveWelcomePayload(guild, member, cfg, extraData = {}, { type = 'welcome', persistRefresh = true } = {}) {
  const isWelcome = type === 'welcome';
  const { resolvedCfg, files, dirty, brokenFields } = await resolveWelcomeConfigMedia(guild?.id, cfg, {
    client: guild?.client || member?.client || null,
    type
  });

  if (dirty && persistRefresh && guild?.id) {
    // Persist freshly signed Discord CDN URLs without clobbering runtime attachments
    const nextCfg = { ...cfg };
    for (const f of ['image', 'thumbnailUrl', 'fromIcon', 'footerIcon']) {
      if (resolvedCfg[f] && !String(resolvedCfg[f]).startsWith('attachment://')) {
        nextCfg[f] = resolvedCfg[f];
      }
    }
    if (isWelcome) db.setWelcomeConfig(guild.id, nextCfg);
    else db.setLeaveConfig(guild.id, nextCfg);
    syncWelcomeLeaveToMongoNow(db, guild.id).catch(() => false);
  }

  const content = resolvedCfg?.message ? resolve(resolvedCfg.message, member, resolvedCfg, extraData) : undefined;
  const embedObj = buildWelcomeEmbed(member, resolvedCfg, extraData);
  const payload = {};
  if (content) payload.content = content;
  if (embedObj) payload.embeds = [embedObj];
  if (files.length > 0) payload.files = files;

  return { payload, brokenFields };
}

function embedHasIcons(embedObj) {
  const data = embedObj && typeof embedObj.toJSON === 'function' ? embedObj.toJSON() : (embedObj?.data || embedObj || {});
  const ok = (u) => typeof u === 'string' && /^(https?:\/\/|attachment:\/\/)/i.test(u.trim());
  return Boolean(ok(data?.author?.icon_url) || ok(data?.footer?.icon_url));
}

async function sendWelcomeOrLeavePayload(channel, payload, member = null) {
  const primaryEmbed = payload?.embeds?.[0];
  // Components V2 (type 17) has no inline author/footer icon slot; bypass global CV2 conversion
  // ONLY for welcome/leave embeds that actually carry author.icon_url or footer.icon_url.
  if (primaryEmbed && embedHasIcons(primaryEmbed) && channel?.client?.rest?.post) {
    const jsonEmbed = typeof primaryEmbed.toJSON === 'function'
      ? primaryEmbed.toJSON()
      : JSON.parse(JSON.stringify(primaryEmbed));
    // Native Discord embed titles do not render <@id> mentions or markdown links cleanly
    if (jsonEmbed.title) {
      const displayFallback = cleanDisplayName(member?.displayName || member?.user?.username || 'Member');
      jsonEmbed.title = String(jsonEmbed.title)
        .replace(/\[([^\]]+)\]\(https?:\/\/[^)\s]+\)/g, '$1')
        .replace(/<@!?\d+>/g, displayFallback)
        .slice(0, 256);
    }
    const body = { embeds: [jsonEmbed], _skipCV2: true };
    if (payload.content) body.content = String(payload.content).slice(0, 2000);
    const resolvedFiles = Array.isArray(payload.files) && payload.files.length > 0
      ? await Promise.all(payload.files.map(f => (f?.data && f?.name ? f : MessagePayload.resolveFile(f))))
      : undefined;
    return await channel.client.rest.post(Routes.channelMessages(channel.id), {
      body,
      ...(resolvedFiles ? { files: resolvedFiles } : {})
    });
  }
  return await channel.send(payload);
}

export async function sendWelcomeMessage(member) {
  const guild = member.guild;
  if (!guild) return;
  await syncGuildWelcomeFromMongoIfNewer(db, guild.id).catch(() => false);
  const cfg = db.getWelcomeConfig(guild.id);
  if (!cfg?.enabled || !cfg?.channelId) return;
  const channel = guild.channels.cache.get(cfg.channelId) || await guild.channels.fetch(cfg.channelId).catch(() => null);
  if (!channel) return;
  const { payload } = await buildLiveWelcomePayload(guild, member, cfg, {}, { type: 'welcome' });
  if (!payload.content && !payload.embeds) return;
  await sendWelcomeOrLeavePayload(channel, payload, member).catch(err => {
    console.error(`[ATHENA WELCOME] Delivery failed in guild ${guild.id}:`, err?.message || err);
  });
}

export async function sendLeaveMessage(member) {
  const guild = member.guild;
  if (!guild) return;
  await syncGuildWelcomeFromMongoIfNewer(db, guild.id).catch(() => false);
  const cfg = db.getLeaveConfig(guild.id);
  if (!cfg?.enabled || !cfg?.channelId) return;
  const channel = guild.channels.cache.get(cfg.channelId) || await guild.channels.fetch(cfg.channelId).catch(() => null);
  if (!channel) return;

  const leaveReason = await determineLeaveReason(guild, member.id);
  const extraData = { leaveReason, isLeave: true };

  const { payload } = await buildLiveWelcomePayload(guild, member, cfg, extraData, { type: 'leave' });
  if (!payload.content && !payload.embeds) return;
  await sendWelcomeOrLeavePayload(channel, payload, member).catch(err => {
    console.error(`[ATHENA LEAVE] Delivery failed in guild ${guild.id}:`, err?.message || err);
  });
}

// ============================================================
// MANAGER UI
// ============================================================
export function getManagerPanel(guildId, type, guild = null) {
  const isWelcome = type === 'welcome';
  const cfg = (isWelcome ? db.getWelcomeConfig(guildId) : db.getLeaveConfig(guildId)) || {};
  const label = isWelcome ? 'Welcome' : 'Leave';
  const prefix = isWelcome ? 'welcmgr_' : 'leavmgr_';
  const resolvedGuild = guild || global?.client?.guilds?.cache?.get?.(guildId) || guildId;

  const formatPreview = (text, maxLen = 30) => {
    if (!text) return '`Not Set`';
    const str = String(text);
    return `\`${str.length > maxLen ? `${str.slice(0, maxLen)}...` : str}\``;
  };
  const formatMediaBadge = (val) => {
    if (!val) return '`Not Set`';
    const s = String(val).trim();
    if (s.includes('{')) return `\`${s.slice(0, 28)}\``;
    return '`[Custom Link]`';
  };

  const replyData = cv2.info(
    `${label} Manager`,
    `-# **• Manage settings for your server's ${label.toLowerCase()} messages.**\n\n` +
    `-# **__Current Configuration:__**\n` +
    `-# ${BULLET_EMOJI} **Channel:** ${cfg.channelId ? formatChannelLink(cfg.channelId, resolvedGuild) : '`Not Set`'}\n` +
    `-# ${BULLET_EMOJI} **Status:** ${cfg.enabled ? '`Enabled`' : '`Disabled`'}\n` +
    `-# ${BULLET_EMOJI} **Top Text:** ${formatPreview(cfg.message, 40)}\n` +
    `-# ${BULLET_EMOJI} **Author:** ${formatPreview(cfg.from, 30)} | Icon: ${formatMediaBadge(cfg.fromIcon)}\n` +
    `-# ${BULLET_EMOJI} **Title:** ${formatPreview(cfg.title, 30)}\n` +
    `-# ${BULLET_EMOJI} **Description:** ${formatPreview(cfg.description, 40)}\n` +
    `-# ${BULLET_EMOJI} **Image:** ${formatMediaBadge(cfg.image)} | Thumb: ${formatMediaBadge(cfg.thumbnailUrl)}\n` +
    `-# ${BULLET_EMOJI} **Footer:** ${formatPreview(cfg.footer, 30)} | Icon: ${formatMediaBadge(cfg.footerIcon)}\n` +
    `-# ${BULLET_EMOJI} **Name Format:** ${cfg.nameFormat === 'user_link' ? '`Username Link`' : cfg.nameFormat === 'nick_link' ? '`Nickname Link`' : '`Tag (@user)`'}\n` +
    `-# ${BULLET_EMOJI} **Avatar Location:** ${cfg.avatarPos === 'author' ? '`Author Icon`' : cfg.avatarPos === 'footer' ? '`Footer Icon`' : cfg.avatarPos === 'image' ? '`Large Image`' : cfg.avatarPos === 'off' ? '`Hidden`' : '`Thumbnail`'}\n` +
    `-# ${BULLET_EMOJI} **Timestamp:** ${cfg.timestamp !== false ? '`Enabled`' : '`Disabled`'}\n` +
    (!isWelcome ? `-# ${BULLET_EMOJI} **Departure Details:** ${cfg.showDetails ? '`Enabled (Created, Joined, Reason)`' : '`Disabled`'}\n\n` : '\n') +
    `-# **__Live Placeholders & Dynamic Variables:__**\n` +
    `-# ${BULLET_EMOJI} **Counts:** \`{membercount}\` • \`{ordinal}\` *(e.g. 1st, 142nd)* • \`{count}\`\n` +
    `-# ${BULLET_EMOJI} **Member:** \`{user}\` *(ping/link)* • \`{username}\` • \`{displayname}\` • \`{tag}\` • \`{userid}\` • \`{avatar}\`\n` +
    `-# ${BULLET_EMOJI} **Server:** \`{server}\` • \`{serverid}\` • \`{server.icon}\` • \`{owner}\` • \`{boosts}\` • \`{roles}\` • \`{channels}\`\n` +
    `-# ${BULLET_EMOJI} **Times & Status:** \`{created}\` *(account age)* • \`{joined}\` *(join date)*${!isWelcome ? ' • `{reason}` *(leave reason)*' : ''}\n` +
    `-# *Click **Placeholders** button below for the full cheat-sheet & copy-paste templates.*`
  );

  const channelSelectRow = new ActionRowBuilder().addComponents(
    new ChannelSelectMenuBuilder()
      .setCustomId(`${prefix}channel`)
      .setPlaceholder('Select a channel to send messages...')
      .setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
  );

  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`${prefix}text`).setLabel('Top Text').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`${prefix}author`).setLabel('Author').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`${prefix}title`).setLabel('Title').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`${prefix}desc`).setLabel('Description').setStyle(ButtonStyle.Secondary)
  );

  const row2Components = [
    new ButtonBuilder().setCustomId(`${prefix}image`).setLabel('Image').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`${prefix}footer`).setLabel('Footer').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`${prefix}cycle_avatar`).setLabel('Avatar Location').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`${prefix}toggle_time`).setLabel('Toggle Time').setStyle(cfg.timestamp !== false ? ButtonStyle.Success : ButtonStyle.Secondary)
  ];

  if (!isWelcome) {
    row2Components.push(
      new ButtonBuilder()
        .setCustomId(`${prefix}toggle_details`)
        .setLabel('Toggle Details')
        .setStyle(cfg.showDetails ? ButtonStyle.Success : ButtonStyle.Secondary)
    );
  }

  const row2 = new ActionRowBuilder().addComponents(row2Components);

  const row3 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`${prefix}status`).setLabel(cfg.enabled ? 'Disable System' : 'Enable System').setStyle(cfg.enabled ? ButtonStyle.Danger : ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`${prefix}cycle_name`).setLabel('Name Format').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`${prefix}vars`).setLabel('Placeholders').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`${prefix}test`).setLabel('Test Message').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`${prefix}reset`).setLabel('Reset All').setStyle(ButtonStyle.Danger)
  );

  if (replyData.components && replyData.components[0] && replyData.components[0].type === 17) {
    replyData.components[0].components.push(
      channelSelectRow.toJSON(),
      row1.toJSON(),
      row2.toJSON(),
      row3.toJSON()
    );
  } else {
    replyData.components.push(channelSelectRow, row1, row2, row3);
  }
  return replyData;
}

export async function executeWelcomeTest(guild, member, type = 'welcome') {
  const isWelcome = type === 'welcome';
  await syncGuildWelcomeFromMongoIfNewer(db, guild.id).catch(() => false);
  const cfg = (isWelcome ? db.getWelcomeConfig(guild.id) : db.getLeaveConfig(guild.id)) || {};
  if (!cfg.channelId) {
    return { success: false, error: `Please select a ${type} channel from the dropdown first.` };
  }

  let targetChannel = guild.channels.cache.get(cfg.channelId);
  if (!targetChannel) {
    targetChannel = await guild.channels.fetch(cfg.channelId).catch(() => null);
  }

  if (!targetChannel) {
    return { success: false, error: `Configured channel could not be found in this server.` };
  }

  const testExtra = !isWelcome ? { leaveReason: 'Left on will (Test Preview)', isLeave: true } : {};
  const { payload: sendPayload, brokenFields } = await buildLiveWelcomePayload(guild, member, cfg, testExtra, { type });

  if (!sendPayload.content && !sendPayload.embeds) {
    const uid = member?.id || member?.user?.id || '';
    sendPayload.content = isWelcome
      ? `Hey ${uid ? `<@${uid}>` : 'there'}, welcome to **${guild.name}**! (Default test preview)`
      : `**${member.user?.tag || member.displayName}** has left the server. (Default test preview)`;
  }

  try {
    await sendWelcomeOrLeavePayload(targetChannel, sendPayload, member);
    return { success: true, channelId: targetChannel.id, targetChannel, brokenFields };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

// ============================================================
// INTERACTION HANDLERS
// ============================================================
export async function handleWelcomeManagerMenu(interaction) {
  if (!isExtraOwnerOrHigher(interaction.user.id, interaction.guild)) {
    return interaction.reply(cv2.asEphemeral(cv2.danger(`Access Denied | ${WRONG_EMOJI}`, 'Only the **Server Owner**, **Extra Owners**, and **Bot Owner** can configure this system.')));
  }
  const guildId = interaction.guild.id;
  const isWelcome = interaction.customId.startsWith('welcmgr_');
  const getConfig = isWelcome ? db.getWelcomeConfig.bind(db) : db.getLeaveConfig.bind(db);
  const setConfig = isWelcome ? db.setWelcomeConfig.bind(db) : db.setLeaveConfig.bind(db);
  const typeStr = isWelcome ? 'welcome' : 'leave';

  const cfg = getConfig(guildId) || {};
  const selectedChannel = interaction.values[0];

  const nextCfg = { ...cfg, channelId: selectedChannel };
  if (nextCfg.enabled === undefined) nextCfg.enabled = true;
  setConfig(guildId, nextCfg);
  syncWelcomeLeaveToMongoNow(db, guildId).catch(() => false);

  await interaction.update(getManagerPanel(guildId, typeStr, interaction.guild));
}

export async function handleWelcomeManagerButton(interaction) {
  if (!isExtraOwnerOrHigher(interaction.user.id, interaction.guild)) {
    return interaction.reply(cv2.asEphemeral(cv2.danger(`Access Denied | ${WRONG_EMOJI}`, 'Only the **Server Owner**, **Extra Owners**, and **Bot Owner** can configure this system.')));
  }
  const guildId = interaction.guild.id;
  const customId = interaction.customId;
  const isWelcome = customId.startsWith('welcmgr_');
  const action = isWelcome ? customId.replace('welcmgr_', '') : customId.replace('leavmgr_', '');

  const getConfig = isWelcome ? db.getWelcomeConfig.bind(db) : db.getLeaveConfig.bind(db);
  const setConfig = isWelcome ? db.setWelcomeConfig.bind(db) : db.setLeaveConfig.bind(db);
  const typeStr = isWelcome ? 'welcome' : 'leave';

  const cfg = getConfig(guildId) || {};

  if (action === 'status') {
    setConfig(guildId, { ...cfg, enabled: !cfg.enabled });
    syncWelcomeLeaveToMongoNow(db, guildId).catch(() => false);
    return interaction.update(getManagerPanel(guildId, typeStr, interaction.guild));
  }
  
  if (action === 'channel') {
    const selectedChannel = interaction.values[0];
    const nextCfg = { ...cfg, channelId: selectedChannel };
    if (nextCfg.enabled === undefined) nextCfg.enabled = true;
    setConfig(guildId, nextCfg);
    syncWelcomeLeaveToMongoNow(db, guildId).catch(() => false);
    return interaction.update(getManagerPanel(guildId, typeStr, interaction.guild));
  }
  
  if (action === 'cycle_avatar') {
    const sequence = ['thumbnail', 'author', 'footer', 'image', 'off'];
    const current = cfg.avatarPos || 'thumbnail';
    const next = sequence[(sequence.indexOf(current) + 1) % sequence.length];
    setConfig(guildId, { ...cfg, avatarPos: next });
    syncWelcomeLeaveToMongoNow(db, guildId).catch(() => false);
    return interaction.update(getManagerPanel(guildId, typeStr, interaction.guild));
  }
  
  if (action === 'cycle_name') {
    const sequence = ['tag', 'user_link', 'nick_link'];
    const current = cfg.nameFormat || 'tag';
    const next = sequence[(sequence.indexOf(current) + 1) % sequence.length];
    setConfig(guildId, { ...cfg, nameFormat: next });
    syncWelcomeLeaveToMongoNow(db, guildId).catch(() => false);
    return interaction.update(getManagerPanel(guildId, typeStr, interaction.guild));
  }

  if (action === 'toggle_time') {
    setConfig(guildId, { ...cfg, timestamp: !(cfg.timestamp !== false) });
    syncWelcomeLeaveToMongoNow(db, guildId).catch(() => false);
    return interaction.update(getManagerPanel(guildId, typeStr, interaction.guild));
  }

  if (action === 'toggle_details') {
    setConfig(guildId, { ...cfg, showDetails: !cfg.showDetails });
    syncWelcomeLeaveToMongoNow(db, guildId).catch(() => false);
    return interaction.update(getManagerPanel(guildId, typeStr, interaction.guild));
  }

  if (action === 'reset') {
    for (const f of ['image', 'thumbnailUrl', 'fromIcon', 'footerIcon']) {
      clearCachedWelcomeMediaFile(guildId, typeStr, f);
    }
    setConfig(guildId, {});
    syncWelcomeLeaveToMongoNow(db, guildId).catch(() => false);
    return interaction.update(getManagerPanel(guildId, typeStr, interaction.guild));
  }

  if (action === 'vars') {
    return interaction.reply(cv2.asEphemeral(cv2.info(
      'Placeholder & Variable Guide',
      `-# **• Use these dynamic placeholders in your Top Text, Title, Description, Author, or Footer.**\n\n` +
      `### Member Counts & Ordinals\n` +
      `-# ${BULLET_EMOJI} \`{membercount}\` or \`{count}\` — Current server member count (e.g. \`142\`).\n` +
      `-# ${BULLET_EMOJI} \`{ordinal}\` or \`{ordinal_count}\` — Formatted join milestone ordinal (e.g. \`1st\`, \`2nd\`, \`142nd\`).\n\n` +
      `### User Information\n` +
      `-# ${BULLET_EMOJI} \`{user}\` or \`{member}\` — Member ping (\`<@id>\`) or Markdown link based on Name Format.\n` +
      `-# ${BULLET_EMOJI} \`{mention}\` — Literal user ping (\`<@id>\`).\n` +
      `-# ${BULLET_EMOJI} \`{username}\` or \`{name}\` — Clean raw username (e.g. \`gwen\`).\n` +
      `-# ${BULLET_EMOJI} \`{displayname}\` or \`{nickname}\` — Server nickname or display name.\n` +
      `-# ${BULLET_EMOJI} \`{tag}\` or \`{usertag}\` — Full Discord tag.\n` +
      `-# ${BULLET_EMOJI} \`{userid}\` or \`{id}\` — Raw Discord user snowflake ID.\n` +
      `-# ${BULLET_EMOJI} \`{avatar}\` or \`{user.avatar}\` — User avatar CDN URL.\n\n` +
      `### Server Information\n` +
      `-# ${BULLET_EMOJI} \`{server}\` or \`{guild}\` — Server name.\n` +
      `-# ${BULLET_EMOJI} \`{serverid}\` — Server snowflake ID.\n` +
      `-# ${BULLET_EMOJI} \`{server.icon}\` — Server icon CDN URL.\n` +
      `-# ${BULLET_EMOJI} \`{owner}\` — Server Owner mention (\`<@owner_id>\`).\n` +
      `-# ${BULLET_EMOJI} \`{boosts}\` — Server Nitro boost count.\n` +
      `-# ${BULLET_EMOJI} \`{roles}\` — Total server role count.\n` +
      `-# ${BULLET_EMOJI} \`{channels}\` — Total server channel count.\n\n` +
      `### Relative Timestamps & Status\n` +
      `-# ${BULLET_EMOJI} \`{created}\` — Discord relative timestamp for account age.\n` +
      `-# ${BULLET_EMOJI} \`{joined}\` — Discord relative timestamp for guild join date.\n` +
      (!isWelcome ? `-# ${BULLET_EMOJI} \`{reason}\` or \`{leavereason}\` — Departure reason (\`Left on will\`, \`Kicked\`, or \`Banned\`).\n\n` : '\n') +
      `### Example Template\n` +
      `-# Top Text: \`hope you enjoy your stay!\`\n` +
      `-# Title: \`୨ৎ - welcome - ୨ৎ\`\n` +
      `-# Body: \`thank you for joining!\n( ♡ ) {membercount} members [peace]\`\n` +
      `-# Footer: \`Member #{ordinal} • {server}\``
    )));
  }

  if (action === 'test') {
    await interaction.deferReply({ flags: 64 }).catch(() => null);
    const result = await executeWelcomeTest(interaction.guild, interaction.member, typeStr);
    if (!result.success) {
      return interaction.editReply(cv2.danger(`Delivery Failed | ${WRONG_EMOJI}`, result.error));
    }
    const chLink = formatChannelLink(result.targetChannel || result.channelId, interaction.guild);
    if (result.brokenFields?.length > 0) {
      const brokenList = result.brokenFields.map(b => `\`${b.field}\` (HTTP \`${b.status}\`)`).join(', ');
      return interaction.editReply(cv2.warn(
        `Test Sent With Media Warning | ${WARN_EMOJI}`,
        `> ${BULLET_EMOJI} Sent test ${typeStr} preview to ${chLink}.\n` +
        `> ${BULLET_EMOJI} **Unreachable Media:** ${brokenList} returned HTTP 404/error even after CDN refresh. Re-upload or update it in **Image** so Discord can render it cleanly.`
      ));
    }
    return interaction.editReply(cv2.success(
      `Test Message Sent | ${TICK_EMOJI}`,
      `> ${BULLET_EMOJI} A test ${typeStr} message has been sent to ${chLink}.`
    ));
  }

  // Modals for everything else
  const prefix = isWelcome ? 'welc_' : 'leav_';

  if (action === 'text') {
    const modal = new ModalBuilder().setCustomId(`${prefix}modal_text`).setTitle('Set Top Text');
    modal.addComponents(new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('val').setLabel('Message content (above embed)').setPlaceholder('e.g. Welcome {user} to {server}! Member #{membercount}').setStyle(TextInputStyle.Paragraph).setRequired(false).setValue(cfg.message || '')
    ));
    return interaction.showModal(modal);
  }

  if (action === 'author') {
    const modal = new ModalBuilder().setCustomId(`${prefix}modal_author`).setTitle('Set Author (From)');
    modal.addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('val').setLabel('Author Text (e.g. "From {server}")').setPlaceholder('e.g. Welcome to {server}').setStyle(TextInputStyle.Short).setRequired(false).setValue(String(cfg.from || '').slice(0, 256))),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('icon').setLabel('Author Icon (URL / Pinterest / {avatar})').setPlaceholder('Image URL, pin.it link, {avatar}, {server.icon}, or none').setStyle(TextInputStyle.Short).setRequired(false).setValue(String(cfg.fromIcon || '').slice(0, 1000)))
    );
    return interaction.showModal(modal);
  }

  if (action === 'title') {
    const modal = new ModalBuilder().setCustomId(`${prefix}modal_title`).setTitle('Set Embed Title');
    modal.addComponents(new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('val').setLabel('Embed Title').setPlaceholder('e.g. Welcome {username}!').setStyle(TextInputStyle.Short).setRequired(false).setValue(String(cfg.title || '').slice(0, 256))
    ));
    return interaction.showModal(modal);
  }

  if (action === 'desc') {
    const modal = new ModalBuilder().setCustomId(`${prefix}modal_desc`).setTitle('Set Embed Description');
    modal.addComponents(new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('val').setLabel('Embed Body').setPlaceholder('e.g. Thank you for joining!\n( ♡ ) {membercount} [peace]').setStyle(TextInputStyle.Paragraph).setRequired(false).setValue(String(cfg.description || '').slice(0, 4000))
    ));
    return interaction.showModal(modal);
  }

  if (action === 'color') {
    return interaction.reply(cv2.asEphemeral(cv2.info('Accent Theme', 'Welcome and Leave embeds automatically use your server\'s accent color configured via `!accent`.')));
  }

  if (action === 'image') {
    const modal = new ModalBuilder().setCustomId(`${prefix}modal_image`).setTitle('Edit Media');
    modal.addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('val').setLabel('Large Image (Supports Pinterest, GIF, MP4)').setPlaceholder('Image URL or Pinterest link (pin.it / pinterest.com)').setStyle(TextInputStyle.Short).setRequired(false).setValue(String(cfg.image || '').slice(0, 1000))),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('thumb').setLabel('Thumbnail (Supports Pinterest, GIF, MP4)').setPlaceholder('Image URL or Pinterest link (pin.it / pinterest.com)').setStyle(TextInputStyle.Short).setRequired(false).setValue(String(cfg.thumbnailUrl || '').slice(0, 1000)))
    );
    return interaction.showModal(modal);
  }

  if (action === 'footer') {
    const modal = new ModalBuilder().setCustomId(`${prefix}modal_footer`).setTitle('Set Embed Footer');
    modal.addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('val').setLabel('Footer Text').setPlaceholder('e.g. Member #{membercount} • {server}').setStyle(TextInputStyle.Short).setRequired(false).setValue(String(cfg.footer || '').slice(0, 2048))),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('icon').setLabel('Footer Icon (URL / Pinterest / {avatar})').setPlaceholder('Image URL, pin.it link, {avatar}, {server.icon}, or none').setStyle(TextInputStyle.Short).setRequired(false).setValue(String(cfg.footerIcon || '').slice(0, 1000)))
    );
    return interaction.showModal(modal);
  }
}

export async function handleWelcomeManagerModal(interaction) {
  if (!isExtraOwnerOrHigher(interaction.user.id, interaction.guild)) {
    return interaction.reply(cv2.asEphemeral(cv2.danger('Access Denied', 'Only the **Server Owner**, **Extra Owners**, and **Bot Owner** can configure this system.')));
  }

  const guildId = interaction.guild.id;
  const customId = interaction.customId;
  const isWelcome = customId.startsWith('welc_');
  const action = isWelcome ? customId.replace('welc_modal_', '') : customId.replace('leav_modal_', '');
  const getConfig = isWelcome ? db.getWelcomeConfig.bind(db) : db.getLeaveConfig.bind(db);
  const setConfig = isWelcome ? db.setWelcomeConfig.bind(db) : db.setLeaveConfig.bind(db);
  const typeStr = isWelcome ? 'welcome' : 'leave';

  const cfg = getConfig(guildId) || {};
  const prevMedia = {
    image: cfg.image || null,
    thumbnailUrl: cfg.thumbnailUrl || null,
    fromIcon: cfg.fromIcon || null,
    footerIcon: cfg.footerIcon || null
  };
  let val = interaction.fields.getTextInputValue('val')?.trim() || null;

  const normalizeMediaInput = (raw) => {
    if (!raw || typeof raw !== 'string') return null;
    const cleaned = raw.trim().replace(/^<|>$/g, '').trim();
    if (!cleaned || ['none', 'off', 'clear', 'remove'].includes(cleaned.toLowerCase())) return null;
    return cleaned;
  };
  const isMp4MediaUrl = (u) => Boolean(u && /\.mp4(?:$|[?#])/i.test(String(u).trim()));
  const resolveIncomingMedia = async (raw, fieldName, gifName) => {
    const cleaned = normalizeMediaInput(raw);
    if (!cleaned) return { value: null, invalid: false };
    // Dynamic placeholders like {avatar} or {server.icon} are resolved at send time
    if (cleaned.includes('{')) return { value: cleaned, invalid: false };

    let next = cleaned;
    if (isPinterestUrl(next)) {
      if (!interaction.deferred) await interaction.deferUpdate().catch(() => null);
      next = await resolveMediaUrl(next, { convertToGif: true, interaction });
    }
    if (isMp4MediaUrl(next)) {
      if (!interaction.deferred) await interaction.deferUpdate().catch(() => null);
      try {
        const gifBuffer = await convertMp4ToGif(next);
        next = await uploadGifToDiscord(interaction, gifBuffer, gifName);
      } catch (err) {
        console.error(`Failed to convert ${fieldName} MP4 to GIF:`, err);
      }
    }
    if (!isValidImageUrl(next)) {
      return { value: null, invalid: true, raw: cleaned };
    }
    invalidateMediaHealthCache(next);
    return { value: next, invalid: false };
  };

  const invalidFields = [];
  if (action === 'text') cfg.message = val;
  if (action === 'title') cfg.title = val;
  if (action === 'desc') cfg.description = val;

  if (action === 'author') {
    cfg.from = val;
    if (!interaction.deferred) await interaction.deferUpdate().catch(() => null);
    const out = await resolveIncomingMedia(interaction.fields.getTextInputValue('icon'), 'fromIcon', 'author_icon.gif');
    if (out.invalid) invalidFields.push('fromIcon');
    else if (out.value) cfg.fromIcon = out.value;
    else delete cfg.fromIcon;
  }

  if (action === 'footer') {
    cfg.footer = val;
    if (!interaction.deferred) await interaction.deferUpdate().catch(() => null);
    const out = await resolveIncomingMedia(interaction.fields.getTextInputValue('icon'), 'footerIcon', 'footer_icon.gif');
    if (out.invalid) invalidFields.push('footerIcon');
    else if (out.value) cfg.footerIcon = out.value;
    else delete cfg.footerIcon;
  }

  if (action === 'color') {
    if (val) {
      const hex = val.replace('#', '');
      const int = parseInt(hex, 16);
      if (!isNaN(int)) cfg.color = int;
    } else {
      delete cfg.color;
    }
  }

  if (action === 'image') {
    if (!interaction.deferred) await interaction.deferUpdate().catch(() => null);
    const imgOut = await resolveIncomingMedia(val, 'image', 'large_image.gif');
    if (imgOut.invalid) invalidFields.push('image');
    else if (imgOut.value) cfg.image = imgOut.value;
    else delete cfg.image;

    const thumbOut = await resolveIncomingMedia(interaction.fields.getTextInputValue('thumb'), 'thumbnailUrl', 'thumbnail.gif');
    if (thumbOut.invalid) invalidFields.push('thumbnailUrl');
    else if (thumbOut.value) cfg.thumbnailUrl = thumbOut.value;
    else delete cfg.thumbnailUrl;
  }

  if (['image', 'author', 'footer'].includes(action)) {
    // Always wipe stale local cache whenever a media URL changes or is removed
    for (const f of ['image', 'thumbnailUrl', 'fromIcon', 'footerIcon']) {
      if ((cfg[f] || null) !== prevMedia[f]) {
        clearCachedWelcomeMediaFile(guildId, typeStr, f);
      }
    }
    const { resolvedCfg, brokenFields } = await resolveWelcomeConfigMedia(guildId, cfg, {
      client: interaction.client,
      type: typeStr
    });
    for (const f of ['image', 'thumbnailUrl', 'fromIcon', 'footerIcon']) {
      if (resolvedCfg[f] && !String(resolvedCfg[f]).startsWith('attachment://')) {
        cfg[f] = resolvedCfg[f];
      }
    }
    setConfig(guildId, cfg);
    await syncWelcomeLeaveToMongoNow(db, guildId).catch(() => false);

    if (interaction.deferred) {
      await interaction.editReply(getManagerPanel(guildId, typeStr, interaction.guild));
    } else {
      await interaction.update(getManagerPanel(guildId, typeStr, interaction.guild));
    }

    const warnings = [];
    if (invalidFields.length > 0) {
      warnings.push(`Invalid URL format for ${invalidFields.map(f => `\`${f}\``).join(', ')} (use an \`https://\` image link, Pinterest link, \`{avatar}\`, \`{server.icon}\`, or \`none\`).`);
    }
    if (brokenFields.length > 0) {
      const badSummary = brokenFields.map(b => `\`${b.field}\` (HTTP \`${b.status}\`)`).join(', ');
      warnings.push(`${badSummary} returned an unreachable HTTP error even after Discord CDN refresh.`);
    }
    if (warnings.length > 0) {
      return interaction.followUp(cv2.asEphemeral(cv2.warn(
        `Media Link Warning | ${WARN_EMOJI}`,
        warnings.map(w => `> ${BULLET_EMOJI} ${w}`).join('\n') +
        `\n> ${BULLET_EMOJI} Upload the image in a kept channel or paste a valid active image/Pinterest URL so it renders cleanly.`
      ))).catch(() => null);
    }
    return;
  }

  setConfig(guildId, cfg);
  await syncWelcomeLeaveToMongoNow(db, guildId).catch(() => false);

  if (interaction.deferred) {
    await interaction.editReply(getManagerPanel(guildId, typeStr, interaction.guild));
  } else {
    await interaction.update(getManagerPanel(guildId, typeStr, interaction.guild));
  }
}

// ============================================================
// COMMANDS
// ============================================================
export const commands = [
  {
    name: 'welcome',
    aliases: ['welcomer', 'greet'],
    description: 'Open the Welcome Message Manager [Extra Owner].',
    category: 'utility',
    permissions: [],
    options: [],
    async executePrefix(message) {
      if (!isExtraOwnerOrHigher(message.author.id, message.guild)) {
        return message.reply(cv2.danger('Access Denied', 'Only the **Server Owner**, **Extra Owners**, and **Bot Owner** can access the Welcome Manager.'));
      }
      return message.reply(getManagerPanel(message.guild.id, 'welcome', message.guild));
    },
    async executeSlash(interaction) {
      if (!isExtraOwnerOrHigher(interaction.user.id, interaction.guild)) {
        return interaction.reply(cv2.asEphemeral(cv2.danger('Access Denied', 'Only the **Server Owner**, **Extra Owners**, and **Bot Owner** can access the Welcome Manager.')));
      }
      return interaction.reply(getManagerPanel(interaction.guild.id, 'welcome', interaction.guild));
    }
  },
  {
    name: 'leave',
    aliases: ['goodbye', 'setleave', 'leaveconfig'],
    description: 'Open the Leave Message Manager [Extra Owner].',
    category: 'utility',
    permissions: [],
    options: [],
    async executePrefix(message) {
      if (!isExtraOwnerOrHigher(message.author.id, message.guild)) {
        return message.reply(cv2.danger('Access Denied', 'Only the **Server Owner**, **Extra Owners**, and **Bot Owner** can access the Leave Manager.'));
      }
      return message.reply(getManagerPanel(message.guild.id, 'leave', message.guild));
    },
    async executeSlash(interaction) {
      if (!isExtraOwnerOrHigher(interaction.user.id, interaction.guild)) {
        return interaction.reply(cv2.asEphemeral(cv2.danger('Access Denied', 'Only the **Server Owner**, **Extra Owners**, and **Bot Owner** can access the Leave Manager.')));
      }
      return interaction.reply(getManagerPanel(interaction.guild.id, 'leave', interaction.guild));
    }
  }
];
