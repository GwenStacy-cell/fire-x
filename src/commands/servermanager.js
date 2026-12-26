import {
  PermissionFlagsBits,
  GuildVerificationLevel,
  GuildExplicitContentFilter,
  GuildDefaultMessageNotifications,
  GuildSystemChannelFlags,
  ChannelType,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  ChannelSelectMenuBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  MessageFlags
} from 'discord.js';
import fetch from 'node-fetch';
import cv2, { sanitizeCV2Payload } from '../cv2.js';
import db from '../database.js';
import {
  BULLET_EMOJI,
  TICK_EMOJI,
  WRONG_EMOJI,
  WARN_EMOJI,
  UPTIME_EMOJI,
  NINJA_BULLET,
  NINJA_BULLET_RTL,
  NAV_EMOJI_IDS,
  getRandomHeadingGlyph
} from '../utils/emojis.js';
import {
  isExtraOwnerOrHigher,
  formatChannelLink,
  formatUserLink,
  cleanDisplayName
} from '../utils/helpers.js';
import { isPinterestUrl, resolveMediaUrl } from '../utils/pinterest.js';
import { suppressSelfGuildUpdate, triggerSnapshotSync } from '../utils/antinuke.js';

export const POPULAR_GAMES = [
  { id: '700136079562375258', name: 'VALORANT' },
  { id: '1402418491272986635', name: 'Minecraft' },
  { id: '1402418714716143646', name: 'Grand Theft Auto V Legacy' },
  { id: '1158877933042143272', name: 'Counter-Strike 2' },
  { id: '1402418703554842694', name: 'Fortnite' },
  { id: '1402418696126992445', name: 'League of Legends' },
  { id: '363445589247131668', name: 'ROBLOX' },
  { id: '762434991303950386', name: 'Genshin Impact' },
  { id: '542075586886107149', name: 'Apex Legends' },
  { id: '356877880938070016', name: 'Rocket League' },
  { id: '1445181071103627284', name: 'Call of Duty' },
  { id: '1314395942253756416', name: 'Marvel Rivals' },
  { id: '1402418440685486130', name: 'Among Us' },
  { id: '1402418436809953330', name: 'ELDEN RING' },
  { id: '1402418717781921935', name: 'PUBG: BATTLEGROUNDS' },
  { id: '1441993244895477830', name: 'Free Fire' },
  { id: '356875988589740042', name: 'Dota 2' },
  { id: '356876590342340608', name: 'Rainbow Six Siege' }
];

const POPULAR_GAME_MAP = new Map(POPULAR_GAMES.map(g => [g.id, g.name]));

const VERIF_LABELS = {
  [GuildVerificationLevel.None]: 'None (Unrestricted)',
  [GuildVerificationLevel.Low]: 'Low (Verified Email)',
  [GuildVerificationLevel.Medium]: 'Medium (Registered > 5m)',
  [GuildVerificationLevel.High]: 'High (Member > 10m)',
  [GuildVerificationLevel.VeryHigh]: 'Very High (Verified Phone)'
};

const FILTER_LABELS = {
  [GuildExplicitContentFilter.Disabled]: 'Disabled',
  [GuildExplicitContentFilter.MembersWithoutRoles]: 'Members Without Roles',
  [GuildExplicitContentFilter.AllMembers]: 'All Members'
};

export const LOCALE_OPTIONS = [
  { label: 'English (US)', value: 'en-US' },
  { label: 'English (UK)', value: 'en-GB' },
  { label: 'Hindi / Indian English', value: 'hi' },
  { label: 'Japanese', value: 'ja' },
  { label: 'Korean', value: 'ko' },
  { label: 'Spanish', value: 'es-ES' },
  { label: 'French', value: 'fr' },
  { label: 'German', value: 'de' },
  { label: 'Portuguese (BR)', value: 'pt-BR' },
  { label: 'Indonesian', value: 'id' },
  { label: 'Turkish', value: 'tr' },
  { label: 'Russian', value: 'ru' },
  { label: 'Arabic', value: 'ar' }
];

const VISIBILITY_LABELS = {
  1: 'Public Profile',
  2: 'Private Server (Members Only)',
  3: 'Public with Recruitment'
};

// Bounded lightweight caches (never unbounded)
const profileCache = new Map(); // guildId -> { data, exp }
let detectableGamesCache = { list: null, exp: 0 };

async function getDetectableGamesCatalog() {
  const now = Date.now();
  if (Array.isArray(detectableGamesCache.list) && now < detectableGamesCache.exp) {
    return detectableGamesCache.list;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch('https://discord.com/api/v10/applications/detectable', {
      signal: controller.signal
    });
    if (!res.ok) return POPULAR_GAMES;
    const raw = await res.json();
    if (!Array.isArray(raw)) return POPULAR_GAMES;
    const compact = raw
      .filter(g => g?.id && g?.name)
      .map(g => ({ id: String(g.id), name: String(g.name), lower: String(g.name).toLowerCase() }));
    detectableGamesCache = { list: compact, exp: now + 6 * 60 * 60 * 1000 };
    return compact;
  } catch {
    return POPULAR_GAMES;
  } finally {
    clearTimeout(timer);
  }
}

export async function resolveGameNameById(appId) {
  const idStr = String(appId || '').trim();
  if (!idStr) return 'Unknown Game';
  if (POPULAR_GAME_MAP.has(idStr)) return POPULAR_GAME_MAP.get(idStr);
  if (Array.isArray(detectableGamesCache.list)) {
    const hit = detectableGamesCache.list.find(g => g.id === idStr);
    if (hit) return hit.name;
  }
  return `App \`${idStr}\``;
}

export async function searchGamesCatalog(query, limit = 15) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return POPULAR_GAMES.slice(0, limit);
  if (/^\d{15,22}$/.test(q)) {
    const catalog = await getDetectableGamesCatalog();
    const byId = catalog.find(g => g.id === q);
    return [byId || { id: q, name: `Game App (${q})` }];
  }
  const catalog = await getDetectableGamesCatalog();
  const exact = [];
  const starts = [];
  const contains = [];
  for (const g of catalog) {
    const low = g.lower || g.name.toLowerCase();
    if (low === q) exact.push(g);
    else if (low.startsWith(q)) starts.push(g);
    else if (low.includes(q)) contains.push(g);
    if (exact.length + starts.length >= limit) break;
  }
  return [...exact, ...starts, ...contains].slice(0, limit);
}

export async function fetchLiveGuildProfile(guild, force = false) {
  if (!guild?.id) return null;
  const now = Date.now();
  const cached = profileCache.get(guild.id);
  if (!force && cached && now < cached.exp) return cached.data;

  let data = null;
  try {
    if (typeof guild.client?.rest?.get === 'function') {
      data = await guild.client.rest.get(`/guilds/${guild.id}/profile`).catch(() => null);
    }
  } catch {
    data = null;
  }
  if (profileCache.size >= 150) {
    const oldestKey = profileCache.keys().next().value;
    if (oldestKey) profileCache.delete(oldestKey);
  }
  profileCache.set(guild.id, { data, exp: now + 20_000 });
  return data;
}

export async function fetchImageDataUri(rawUrl) {
  let targetUrl = String(rawUrl || '').trim();
  if (!targetUrl) return { clear: true, dataUri: null };
  if (['clear', 'reset', 'none', 'remove', 'null'].includes(targetUrl.toLowerCase())) {
    return { clear: true, dataUri: null };
  }
  if (!/^https?:\/\//i.test(targetUrl)) {
    throw new Error('Image URL must begin with http:// or https:// (or attach an image file, or pass `reset`).');
  }
  if (isPinterestUrl(targetUrl)) {
    const resolved = await resolveMediaUrl(targetUrl).catch(() => null);
    if (typeof resolved === 'string' && /^https?:\/\//i.test(resolved)) targetUrl = resolved;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  timer.unref?.();
  try {
    const res = await fetch(targetUrl, {
      headers: { 'User-Agent': 'AthenaBot/4.1' },
      signal: controller.signal
    });
    if (!res.ok) throw new Error(`Image host returned HTTP ${res.status}.`);
    const cl = Number(res.headers.get('content-length') || 0);
    if (cl > 8 * 1024 * 1024) {
      throw new Error('Image exceeds Discord 8 MB upload limit.');
    }
    const ct = String(res.headers.get('content-type') || 'image/png').split(';')[0].trim().toLowerCase();
    if (!ct.startsWith('image/')) {
      throw new Error(`URL did not return an image (Content-Type: ${ct}).`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length) throw new Error('Downloaded image is empty.');
    if (buf.length > 8 * 1024 * 1024) {
      throw new Error('Image exceeds Discord 8 MB upload limit.');
    }
    return {
      clear: false,
      buffer: buf,
      dataUri: `data:${ct};base64,${buf.toString('base64')}`
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function applyGuildPatch(guild, body, auditReason) {
  suppressSelfGuildUpdate(guild.id, 15_000);
  let updated = guild;
  if (typeof guild.client?.rest?.patch === 'function') {
    const raw = await guild.client.rest.patch(`/guilds/${guild.id}`, {
      body,
      reason: auditReason
    });
    if (typeof guild._patch === 'function' && raw) {
      guild._patch(raw);
    }
  } else if (typeof guild.edit === 'function') {
    updated = await guild.edit({ ...body, reason: auditReason });
  }
  triggerSnapshotSync(guild, 2_000);
  return updated;
}

export async function applyGuildProfilePatch(guild, body) {
  suppressSelfGuildUpdate(guild.id, 15_000);
  profileCache.delete(guild.id);
  const res = await guild.client.rest.patch(`/guilds/${guild.id}/profile`, { body });
  if (res) {
    profileCache.set(guild.id, { data: res, exp: Date.now() + 20_000 });
  }
  return res;
}

export function parseTraitLine(rawLine, index = 0) {
  const line = String(rawLine || '').trim();
  if (!line) return null;
  let emojiName = null;
  let label = line;
  if (line.includes('|')) {
    const [left, ...rest] = line.split('|');
    emojiName = left.trim() || null;
    label = rest.join('|').trim();
  } else {
    const customMatch = line.match(/^<a?:[a-zA-Z0-9_]+:(\d+)>\s*(.+)$/);
    const unicodeMatch = line.match(/^(\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*)\s+(.+)$/u);
    if (customMatch) {
      return { emoji_id: customMatch[1], label: customMatch[2].trim().slice(0, 64), position: index };
    } else if (unicodeMatch) {
      emojiName = unicodeMatch[1];
      label = unicodeMatch[2].trim();
    }
  }
  if (!label) return null;
  return {
    ...(emojiName ? { emoji_name: emojiName.slice(0, 32) } : {}),
    label: label.slice(0, 64),
    position: index
  };
}

function formatTraitsLines(traits = []) {
  if (!Array.isArray(traits) || traits.length === 0) return '`None set`';
  return traits
    .slice(0, 5)
    .map((t, idx) => {
      if (typeof t === 'string') return `\`${idx + 1}.\` ${t}`;
      const emo = t.emoji_id ? `<:${t.emoji_name || 'trait'}:${t.emoji_id}>` : (t.emoji_name || '');
      return `\`${idx + 1}.\` ${emo ? `${emo} ` : ''}${t.label || 'Trait'}`;
    })
    .join(' · ');
}

function getTabRow(activeTab = 'identity') {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('smgr_tab_identity')
      .setLabel('Identity & Media')
      .setStyle(activeTab === 'identity' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('smgr_tab_profile')
      .setLabel('Profile, Games & Privacy')
      .setStyle(activeTab === 'profile' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('smgr_tab_safety')
      .setLabel('Safety & Features')
      .setStyle(activeTab === 'safety' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('smgr_tab_channels')
      .setLabel('System Channels')
      .setStyle(activeTab === 'channels' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('smgr_close')
      .setLabel('Close')
      .setEmoji(NAV_EMOJI_IDS.DELETE)
      .setStyle(ButtonStyle.Danger)
  );
}

export async function buildServerManagerPayload(guild, actor = null, activeTab = 'identity', notice = null) {
  const validTab = ['identity', 'profile', 'safety', 'channels'].includes(activeTab) ? activeTab : 'identity';
  const liveProfile = validTab === 'profile'
    ? await fetchLiveGuildProfile(guild)
    : (profileCache.get(guild.id)?.data || null);
  const localProfile = db.getGuildProfileConfig(guild.id);
  const features = Array.isArray(guild.features) ? guild.features : [];
  const boostTier = guild.premiumTier || 0;
  const boostCount = guild.premiumSubscriptionCount || 0;
  const iconUrl = typeof guild.iconURL === 'function' ? guild.iconURL({ extension: 'png', size: 256 }) : null;
  const bannerUrl = typeof guild.bannerURL === 'function' ? guild.bannerURL({ extension: 'png', size: 512 }) : null;
  const splashUrl = typeof guild.splashURL === 'function' ? guild.splashURL({ extension: 'png', size: 512 }) : null;
  const discSplashUrl = typeof guild.discoverySplashURL === 'function' ? guild.discoverySplashURL({ extension: 'png', size: 512 }) : null;

  const headerText = {
    type: 10,
    content:
      `# ${NINJA_BULLET} ${cleanDisplayName(guild.name)} · Server Manager ${NINJA_BULLET_RTL}\n` +
      `-# ${UPTIME_EMOJI} **Boost Tier ${boostTier}** (\`${boostCount} boosts\`) · **ID:** \`${guild.id}\` · **Members:** \`${(guild.memberCount || 0).toLocaleString()}\``
  };
  const headerBlock = iconUrl
    ? { type: 9, components: [headerText], accessory: { type: 11, media: { url: iconUrl } } }
    : headerText;

  const noticeBlock = notice ? `> -# ${notice}\n\n` : '';
  let bodyContent = '';
  const extraRows = [];

  if (validTab === 'identity') {
    const descStr = guild.description ? `\`${guild.description.slice(0, 140)}\`` : '`Not set`';
    const vanityStr = guild.vanityURLCode ? `\`discord.gg/${guild.vanityURLCode}\`` : (features.includes('VANITY_URL') ? '`Unset (Tier 3 Ready)`' : '`Requires Boost Tier 3`');
    bodyContent =
      noticeBlock +
      `-# **1. Identity & Visual Assets**\n` +
      `> -# ${BULLET_EMOJI} **Server Name:** \`${guild.name}\`\n` +
      `> -# ${BULLET_EMOJI} **Description:** ${descStr}\n` +
      `> -# ${BULLET_EMOJI} **Server Avatar (Icon):** ${iconUrl ? `[View Current Icon](${iconUrl})` : '`None`'}\n` +
      `> -# ${BULLET_EMOJI} **Server Banner:** ${bannerUrl ? `[View Current Banner](${bannerUrl})` : (features.includes('BANNER') ? '`None (Supported)`' : '`Requires Boost Tier 2`')}\n` +
      `> -# ${BULLET_EMOJI} **Invite Splash:** ${splashUrl ? `[View Splash](${splashUrl})` : (features.includes('INVITE_SPLASH') ? '`None (Supported)`' : '`Requires Boost Tier 1`')}\n` +
      `> -# ${BULLET_EMOJI} **Discovery Splash:** ${discSplashUrl ? `[View Discovery Splash](${discSplashUrl})` : '`None`'}\n` +
      `> -# ${BULLET_EMOJI} **Vanity Invite:** ${vanityStr} · **Locale:** \`${guild.preferredLocale || 'en-US'}\`\n` +
      `> -# ${BULLET_EMOJI} **Boost Progress Bar:** ${guild.premiumProgressBarEnabled ? '`Shown`' : '`Hidden`'}`;

    extraRows.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('smgr_btn_name_desc').setLabel('Edit Name & Desc').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('smgr_btn_media').setLabel('Avatar / Banner / Splash').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('smgr_btn_boostbar').setLabel(guild.premiumProgressBarEnabled ? 'Hide Boost Bar' : 'Show Boost Bar').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('smgr_btn_vanity').setLabel('Vanity URL').setStyle(ButtonStyle.Secondary)
      )
    );
    extraRows.push(
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('smgr_sel_locale')
          .setPlaceholder(`Preferred Locale (${guild.preferredLocale || 'en-US'})...`)
          .addOptions(LOCALE_OPTIONS.map(o => ({ ...o, default: o.value === (guild.preferredLocale || 'en-US') })))
      )
    );
  } else if (validTab === 'profile') {
    const rawVis = liveProfile?.visibility ?? localProfile.visibility ?? 1;
    const isPrivate = Number(rawVis) === 2;
    const gameIds = Array.isArray(liveProfile?.game_application_ids)
      ? liveProfile.game_application_ids
      : localProfile.gameIds;
    const gameNames = await Promise.all((gameIds || []).slice(0, 8).map(resolveGameNameById));
    const gameText = gameNames.length
      ? `${gameNames.join(', ')}${gameIds.length > 8 ? ` (+${gameIds.length - 8} more)` : ''}`
      : '`None selected`';
    const traits = Array.isArray(liveProfile?.traits) ? liveProfile.traits : localProfile.traits;
    const tagStr = liveProfile?.tag || localProfile.tag || '`None`';
    const brandColor = liveProfile?.brand_color_primary || localProfile.brandColor || '`Default`';
    const syncNote = liveProfile
      ? '`Live Discord Profile Synced`'
      : '`Local Preview (Live GET /profile unavailable on current bot session)`';

    bodyContent =
      noticeBlock +
      `-# **2. Server Profile, Games, Traits & Privacy**\n` +
      `> -# ${BULLET_EMOJI} **Profile Sync State:** ${syncNote}\n` +
      `> -# ${BULLET_EMOJI} **Private Server (Private Profile):** ${isPrivate ? '`ON — Only server members can view profile`' : `\`OFF — ${VISIBILITY_LABELS[rawVis] || 'Public'}\``}\n` +
      `> -# ${BULLET_EMOJI} **Games Server Plays (${(gameIds || []).length}/20):** ${gameText}\n` +
      `> -# ${BULLET_EMOJI} **Server Traits / Vibe Badges (${(traits || []).length}/5):** ${formatTraitsLines(traits)}\n` +
      `> -# ${BULLET_EMOJI} **Server Tag:** \`${tagStr}\` · **Brand Accent:** \`${brandColor}\``;

    extraRows.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('smgr_btn_private_toggle')
          .setLabel(isPrivate ? 'Private Profile: ON -> Public' : 'Private Profile: OFF -> Enable')
          .setStyle(isPrivate ? ButtonStyle.Success : ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('smgr_btn_game_search').setLabel('Search & Add Any Game').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('smgr_btn_traits').setLabel('Edit Traits (Max 5)').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('smgr_btn_tag_brand').setLabel('Tag & Brand Color').setStyle(ButtonStyle.Secondary)
      )
    );
    extraRows.push(
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('smgr_sel_games_quick')
          .setPlaceholder('Quick Toggle Popular Games (Multi-Select)...')
          .setMinValues(1)
          .setMaxValues(Math.min(10, POPULAR_GAMES.length))
          .addOptions(
            POPULAR_GAMES.map(g => ({
              label: g.name,
              value: g.id,
              description: (gameIds || []).includes(g.id) ? 'Currently active (select to keep/update)' : 'Select to set on server games',
              default: (gameIds || []).includes(g.id)
            }))
          )
      )
    );
  } else if (validTab === 'safety') {
    const sysFlags = guild.systemChannelFlags;
    const hasSysFlag = (flag) => (typeof sysFlags?.has === 'function'
      ? sysFlags.has(flag)
      : (Number(sysFlags?.bitfield ?? sysFlags ?? 0) & flag) !== 0);
    const joinWelcomeOn = !hasSysFlag(GuildSystemChannelFlags.SuppressJoinNotifications);
    const boostNotifOn = !hasSysFlag(GuildSystemChannelFlags.SuppressPremiumSubscriptions);
    const invitesPaused = features.includes('INVITES_DISABLED');

    bodyContent =
      noticeBlock +
      `-# **3. Safety, Verification & Server Toggles**\n` +
      `> -# ${BULLET_EMOJI} **Verification Level:** \`${VERIF_LABELS[guild.verificationLevel] || 'Unknown'}\`\n` +
      `> -# ${BULLET_EMOJI} **Explicit Media Filter:** \`${FILTER_LABELS[guild.explicitContentFilter] || 'Unknown'}\`\n` +
      `> -# ${BULLET_EMOJI} **Default Notifications:** \`${guild.defaultMessageNotifications === GuildDefaultMessageNotifications.OnlyMentions ? 'Only @mentions' : 'All Messages'}\`\n` +
      `> -# ${BULLET_EMOJI} **AFK Voice Timeout:** \`${Math.round((guild.afkTimeout || 300) / 60)} minute(s)\`\n` +
      `> -# ${BULLET_EMOJI} **Pause Invites (\`INVITES_DISABLED\`):** ${invitesPaused ? '`PAUSED (Blocked)`' : '`Open`'}\n` +
      `> -# ${BULLET_EMOJI} **System Join / Boost Messages:** Join ${joinWelcomeOn ? '`ON`' : '`OFF`'} · Boosts ${boostNotifOn ? '`ON`' : '`OFF`'}`;

    extraRows.push(
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('smgr_sel_verif')
          .setPlaceholder('Set Verification Level...')
          .addOptions(
            Object.entries(VERIF_LABELS).map(([val, lbl]) => ({
              label: lbl,
              value: val,
              default: Number(val) === guild.verificationLevel
            }))
          )
      )
    );
    extraRows.push(
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('smgr_sel_filter')
          .setPlaceholder('Set Explicit Content Filter...')
          .addOptions(
            Object.entries(FILTER_LABELS).map(([val, lbl]) => ({
              label: lbl,
              value: val,
              default: Number(val) === guild.explicitContentFilter
            }))
          )
      )
    );
    extraRows.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('smgr_btn_notifs')
          .setLabel(guild.defaultMessageNotifications === GuildDefaultMessageNotifications.OnlyMentions ? 'Notifs: Only @mentions' : 'Notifs: All Messages')
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId('smgr_btn_pause_invites')
          .setLabel(invitesPaused ? 'Resume Invites' : 'Pause All Invites')
          .setStyle(invitesPaused ? ButtonStyle.Success : ButtonStyle.Danger),
        new ButtonBuilder().setCustomId('smgr_btn_sys_welcome').setLabel(`Sys Welcome: ${joinWelcomeOn ? 'ON' : 'OFF'}`).setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('smgr_btn_sys_boost').setLabel(`Sys Boost: ${boostNotifOn ? 'ON' : 'OFF'}`).setStyle(ButtonStyle.Secondary)
      )
    );
  } else if (validTab === 'channels') {
    const chStr = (id) => (id ? formatChannelLink(id, guild) : '`None`');
    bodyContent =
      noticeBlock +
      `-# **4. Core Server Channels & AFK Routing**\n` +
      `> -# ${BULLET_EMOJI} **AFK Voice Channel:** ${chStr(guild.afkChannelId)} (\`${Math.round((guild.afkTimeout || 300) / 60)}m timeout\`)\n` +
      `> -# ${BULLET_EMOJI} **System Messages Channel:** ${chStr(guild.systemChannelId)}\n` +
      `> -# ${BULLET_EMOJI} **Rules / Guidelines Channel:** ${chStr(guild.rulesChannelId)}\n` +
      `> -# ${BULLET_EMOJI} **Community Updates Channel:** ${chStr(guild.publicUpdatesChannelId)}\n` +
      `> -# ${BULLET_EMOJI} **Safety Alerts Channel:** ${chStr(guild.safetyAlertsChannelId)}`;

    extraRows.push(
      new ActionRowBuilder().addComponents(
        new ChannelSelectMenuBuilder()
          .setCustomId('smgr_ch_afk')
          .setPlaceholder('Set AFK Voice Channel...')
          .setChannelTypes(ChannelType.GuildVoice)
      )
    );
    extraRows.push(
      new ActionRowBuilder().addComponents(
        new ChannelSelectMenuBuilder()
          .setCustomId('smgr_ch_system')
          .setPlaceholder('Set System Messages Channel...')
          .setChannelTypes(ChannelType.GuildText)
      )
    );
    extraRows.push(
      new ActionRowBuilder().addComponents(
        new ChannelSelectMenuBuilder()
          .setCustomId('smgr_ch_rules')
          .setPlaceholder('Set Community Rules Channel...')
          .setChannelTypes(ChannelType.GuildText)
      )
    );
    extraRows.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('smgr_btn_clear_afk').setLabel('Clear AFK Channel').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('smgr_btn_clear_sys').setLabel('Clear System Channel').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('smgr_btn_afk_timeout').setLabel(`AFK Timeout: ${Math.round((guild.afkTimeout || 300) / 60)}m`).setStyle(ButtonStyle.Secondary)
      )
    );
  }

  const prefix = db.getGuildConfig(guild.id)?.prefix || '!';
  const actorNote = actor ? ` · Operator: ${formatUserLink(actor, guild)}` : '';

  const container = {
    type: 17,
    components: [
      headerBlock,
      { type: 14, divider: true },
      { type: 10, content: bodyContent },
      { type: 14, divider: true },
      getTabRow(validTab).toJSON(),
      ...extraRows.map(r => (typeof r.toJSON === 'function' ? r.toJSON() : r)),
      { type: 14, divider: true },
      { type: 10, content: `-# **Athena Server Manager** · CLI: \`${prefix}servermanager help\`${actorNote}` }
    ]
  };

  return sanitizeCV2Payload({ components: [container], flags: MessageFlags.IsComponentsV2 });
}

async function handlePrefixSubcommand(message, args) {
  const guild = message.guild;
  const sub = String(args[0] || '').toLowerCase().trim();
  const rest = args.slice(1);
  const restStr = rest.join(' ').trim();
  const prefix = db.getGuildConfig(guild.id)?.prefix || '!';

  if (['help', 'cmds', '?'].includes(sub)) {
    return message.reply(cv2.info(
      `Server Manager Commands | ${TICK_EMOJI}`,
      `> -# ${BULLET_EMOJI} \`${prefix}servermanager\` — Open full 4-tab interactive Server Control Panel\n` +
      `> -# ${BULLET_EMOJI} \`${prefix}servermanager name <new name>\` — Rename server\n` +
      `> -# ${BULLET_EMOJI} \`${prefix}servermanager desc <text|reset>\` — Edit or clear server description\n` +
      `> -# ${BULLET_EMOJI} \`${prefix}servermanager avatar <url|attach|reset>\` — Change server icon/avatar\n` +
      `> -# ${BULLET_EMOJI} \`${prefix}servermanager banner <url|attach|reset>\` — Change server banner\n` +
      `> -# ${BULLET_EMOJI} \`${prefix}servermanager splash <url|attach|reset>\` — Change invite background splash\n` +
      `> -# ${BULLET_EMOJI} \`${prefix}servermanager discovery <url|attach|reset>\` — Change discovery splash\n` +
      `> -# ${BULLET_EMOJI} \`${prefix}servermanager private <on|off|recruit>\` — Toggle Private Profile visibility\n` +
      `> -# ${BULLET_EMOJI} \`${prefix}servermanager games [search <q>|add <name|id>|remove <name|id>|clear]\` — Manage server games\n` +
      `> -# ${BULLET_EMOJI} \`${prefix}servermanager traits [add <emoji | label>|clear]\` — Manage server vibe traits (max 5)\n` +
      `> -# ${BULLET_EMOJI} \`${prefix}servermanager tag <2-4 chars|clear>\` & \`${prefix}servermanager color <#hex>\`\n` +
      `> -# ${BULLET_EMOJI} \`${prefix}servermanager boostbar <on|off>\` · \`${prefix}servermanager invites <pause|resume>\`\n` +
      `> -# ${BULLET_EMOJI} \`${prefix}servermanager verify <none|low|medium|high|veryhigh>\` · \`${prefix}servermanager vanity <code>\``
    ));
  }

  if (sub === 'name' || sub === 'rename') {
    if (!restStr || restStr.length < 2 || restStr.length > 100) {
      return message.reply(cv2.warn(`Invalid Name | ${WARN_EMOJI}`, `Provide a server name between 2 and 100 characters.`));
    }
    await applyGuildPatch(guild, { name: restStr }, `ServerManager rename by ${message.author.tag}`);
    return message.reply(cv2.success(`Server Renamed | ${TICK_EMOJI}`, `> -# ${BULLET_EMOJI} **New Name:** \`${restStr}\``));
  }

  if (sub === 'desc' || sub === 'description' || sub === 'bio') {
    const val = ['reset', 'clear', 'none', 'off'].includes(restStr.toLowerCase()) ? null : restStr.slice(0, 300);
    await applyGuildPatch(guild, { description: val }, `ServerManager description by ${message.author.tag}`);
    await applyGuildProfilePatch(guild, { description: val || '' }).catch(() => null);
    return message.reply(cv2.success(`Description Updated | ${TICK_EMOJI}`, `> -# ${BULLET_EMOJI} **Description:** ${val ? `\`${val}\`` : '`Cleared`'}`));
  }

  if (['avatar', 'icon', 'pfp', 'banner', 'splash', 'discovery', 'discoverysplash'].includes(sub)) {
    const mediaUrl = rest[0] || message.attachments?.first()?.url || '';
    const fieldMap = {
      avatar: { apiKey: 'icon', label: 'Server Avatar / Icon' },
      icon: { apiKey: 'icon', label: 'Server Avatar / Icon' },
      pfp: { apiKey: 'icon', label: 'Server Avatar / Icon' },
      banner: { apiKey: 'banner', label: 'Server Banner' },
      splash: { apiKey: 'splash', label: 'Invite Splash' },
      discovery: { apiKey: 'discovery_splash', label: 'Discovery Splash' },
      discoverysplash: { apiKey: 'discovery_splash', label: 'Discovery Splash' }
    };
    const meta = fieldMap[sub];
    if (!mediaUrl && !message.attachments?.size) {
      return message.reply(cv2.warn(`Media Required | ${WARN_EMOJI}`, `Attach an image or provide a URL / \`reset\`:\n\`${prefix}servermanager ${sub} <url | reset>\``));
    }
    const img = await fetchImageDataUri(mediaUrl);
    await applyGuildPatch(guild, { [meta.apiKey]: img.dataUri }, `ServerManager ${meta.apiKey} by ${message.author.tag}`);
    return message.reply(cv2.success(`${meta.label} Updated | ${TICK_EMOJI}`, `> -# ${BULLET_EMOJI} ${img.clear ? `${meta.label} has been cleared.` : `Applied new **${meta.label}** successfully.`}`));
  }

  if (sub === 'boostbar' || sub === 'progressbar') {
    const mode = String(rest[0] || '').toLowerCase();
    const enabled = ['on', 'enable', 'show', 'true', '1'].includes(mode)
      ? true
      : (['off', 'disable', 'hide', 'false', '0'].includes(mode) ? false : !guild.premiumProgressBarEnabled);
    await applyGuildPatch(guild, { premium_progress_bar_enabled: enabled }, `ServerManager boost bar by ${message.author.tag}`);
    return message.reply(cv2.success(`Boost Progress Bar ${enabled ? 'Enabled' : 'Hidden'} | ${TICK_EMOJI}`, `> -# ${BULLET_EMOJI} Progress bar is now \`${enabled ? 'SHOWN' : 'HIDDEN'}\`.`));
  }

  if (sub === 'invites') {
    const mode = String(rest[0] || '').toLowerCase();
    const shouldPause = ['pause', 'off', 'disable', 'lock', 'true'].includes(mode)
      ? true
      : (['resume', 'unpause', 'on', 'enable', 'open', 'false'].includes(mode) ? false : !guild.features.includes('INVITES_DISABLED'));
    suppressSelfGuildUpdate(guild.id, 15_000);
    if (typeof guild.disableInvites === 'function') {
      await guild.disableInvites(shouldPause);
    } else {
      const nextFeatures = shouldPause
        ? Array.from(new Set([...(guild.features || []), 'INVITES_DISABLED']))
        : (guild.features || []).filter(f => f !== 'INVITES_DISABLED');
      await applyGuildPatch(guild, { features: nextFeatures }, `ServerManager invites toggle by ${message.author.tag}`);
    }
    return message.reply(cv2.success(`Server Invites ${shouldPause ? 'Paused' : 'Resumed'} | ${TICK_EMOJI}`, `> -# ${BULLET_EMOJI} New invite creation & joins via invite are now \`${shouldPause ? 'PAUSED' : 'OPEN'}\`.`));
  }

  if (sub === 'verify' || sub === 'verification') {
    const map = { '0': 0, none: 0, '1': 1, low: 1, '2': 2, medium: 2, med: 2, '3': 3, high: 3, '4': 4, veryhigh: 4, phone: 4 };
    const lvl = map[String(rest[0] || '').toLowerCase()];
    if (lvl === undefined) {
      return message.reply(cv2.warn(`Invalid Level | ${WARN_EMOJI}`, `Choose: \`none\`, \`low\`, \`medium\`, \`high\`, or \`veryhigh\`.`));
    }
    await applyGuildPatch(guild, { verification_level: lvl }, `ServerManager verification by ${message.author.tag}`);
    return message.reply(cv2.success(`Verification Updated | ${TICK_EMOJI}`, `> -# ${BULLET_EMOJI} Level set to \`${VERIF_LABELS[lvl]}\`.`));
  }

  if (sub === 'private' || sub === 'privacy' || sub === 'visibility') {
    const mode = String(rest[0] || '').toLowerCase();
    let vis = 2;
    if (['off', 'public', 'open', 'disable', 'false', '1'].includes(mode)) vis = 1;
    else if (['recruit', 'recruitment', 'apply', '3'].includes(mode)) vis = 3;
    else if (['on', 'private', 'enable', 'restricted', 'true', '2'].includes(mode)) vis = 2;
    else {
      const cur = db.getGuildProfileConfig(guild.id).visibility;
      vis = cur === 2 ? 1 : 2;
    }
    try {
      await applyGuildProfilePatch(guild, { visibility: vis });
      db.updateGuildProfileConfig(guild.id, { visibility: vis });
      return message.reply(cv2.success(`Server Profile Visibility Updated | ${TICK_EMOJI}`, `> -# ${BULLET_EMOJI} Live Discord profile set to \`${VISIBILITY_LABELS[vis]}\`.`));
    } catch (err) {
      return message.reply(cv2.danger(`Discord Rejected Profile Update | ${WRONG_EMOJI}`, `> -# ${BULLET_EMOJI} **Discord API Error:** \`${err.message}\`\n> -# Note: \`PATCH /guilds/:id/profile\` visibility requires Discord client permissions or Server Settings access if Discord blocks bot tokens.`));
    }
  }

  if (sub === 'games' || sub === 'game') {
    const action = String(rest[0] || 'list').toLowerCase();
    const query = rest.slice(1).join(' ').trim();
    if (action === 'search' || action === 'find') {
      if (!query) return message.reply(cv2.warn(`Query Required | ${WARN_EMOJI}`, `Usage: \`${prefix}servermanager games search <game name>\``));
      const hits = await searchGamesCatalog(query, 12);
      const lines = hits.length
        ? hits.map((g, i) => `> -# **${i + 1}.** ${g.name} — \`${g.id}\``).join('\n')
        : `> -# ${BULLET_EMOJI} No detectable Discord games matched \`${query}\`.`;
      return message.reply(cv2.info(`Discord Games Lookup | ${TICK_EMOJI}`, lines));
    }
    const curProfile = await fetchLiveGuildProfile(guild);
    const curIds = Array.isArray(curProfile?.game_application_ids) ? [...curProfile.game_application_ids] : [...db.getGuildProfileConfig(guild.id).gameIds];
    let nextIds = [...curIds];
    if (action === 'clear' || action === 'reset') {
      nextIds = [];
    } else if (action === 'add' && query) {
      const hits = await searchGamesCatalog(query, 1);
      if (!hits.length) return message.reply(cv2.warn(`Game Not Found | ${WARN_EMOJI}`, `No game matched \`${query}\`.`));
      if (!nextIds.includes(hits[0].id)) nextIds.push(hits[0].id);
      nextIds = nextIds.slice(0, 20);
    } else if ((action === 'remove' || action === 'del') && query) {
      const hits = await searchGamesCatalog(query, 5);
      const remIds = new Set(hits.map(h => h.id));
      nextIds = nextIds.filter(id => id !== query && !remIds.has(id));
    } else {
      const names = await Promise.all(curIds.map(resolveGameNameById));
      return message.reply(cv2.info(`Server Games (${curIds.length}/20) | ${TICK_EMOJI}`, names.length ? names.map((n, i) => `> -# **${i + 1}.** ${n}`).join('\n') : '> -# No games configured. Use Interactive Panel or `!servermanager games add <name>`.'));
    }
    try {
      await applyGuildProfilePatch(guild, { game_application_ids: nextIds });
      db.updateGuildProfileConfig(guild.id, { gameIds: nextIds });
      return message.reply(cv2.success(`Server Games Synced | ${TICK_EMOJI}`, `> -# ${BULLET_EMOJI} Live Discord server now lists \`${nextIds.length}\` game(s).`));
    } catch (err) {
      return message.reply(cv2.danger(`Discord Rejected Games Sync | ${WRONG_EMOJI}`, `> -# ${BULLET_EMOJI} **Discord API Error:** \`${err.message}\``));
    }
  }

  if (sub === 'traits' || sub === 'trait') {
    const action = String(rest[0] || '').toLowerCase();
    const curProfile = await fetchLiveGuildProfile(guild);
    let traits = Array.isArray(curProfile?.traits) ? [...curProfile.traits] : [...db.getGuildProfileConfig(guild.id).traits];
    if (action === 'clear' || action === 'reset') {
      traits = [];
    } else if (action === 'add' && rest.slice(1).join(' ').trim()) {
      const parsed = parseTraitLine(rest.slice(1).join(' '), traits.length);
      if (parsed) traits = [...traits, parsed].slice(0, 5).map((t, i) => ({ ...t, position: i }));
    } else {
      return message.reply(cv2.info(`Server Traits (${traits.length}/5) | ${TICK_EMOJI}`, `> -# ${formatTraitsLines(traits)}\n> -# Use \`${prefix}servermanager\` -> **Profile, Games & Privacy** to edit interactively.`));
    }
    try {
      await applyGuildProfilePatch(guild, { traits });
      db.updateGuildProfileConfig(guild.id, { traits });
      return message.reply(cv2.success(`Server Traits Updated | ${TICK_EMOJI}`, `> -# ${formatTraitsLines(traits)}`));
    } catch (err) {
      return message.reply(cv2.danger(`Discord Rejected Traits Sync | ${WRONG_EMOJI}`, `> -# ${BULLET_EMOJI} **Discord API Error:** \`${err.message}\``));
    }
  }

  if (sub === 'tag' || sub === 'color' || sub === 'brandcolor') {
    const body = {};
    if (sub === 'tag') {
      body.tag = ['clear', 'reset', 'none'].includes(restStr.toLowerCase()) ? null : restStr.slice(0, 4);
    } else {
      const hex = restStr.startsWith('#') ? restStr : `#${restStr}`;
      body.brand_color_primary = hex;
    }
    try {
      await applyGuildProfilePatch(guild, body);
      db.updateGuildProfileConfig(guild.id, sub === 'tag' ? { tag: body.tag } : { brandColor: body.brand_color_primary });
      return message.reply(cv2.success(`Server Profile Updated | ${TICK_EMOJI}`, `> -# ${BULLET_EMOJI} Applied live update cleanly.`));
    } catch (err) {
      return message.reply(cv2.danger(`Discord Rejected Profile Update | ${WRONG_EMOJI}`, `> -# ${BULLET_EMOJI} **Discord API Error:** \`${err.message}\``));
    }
  }

  if (sub === 'vanity') {
    if (!restStr || restStr.toLowerCase() === 'status') {
      return message.reply(cv2.info(`Server Vanity Status | ${TICK_EMOJI}`, `> -# ${BULLET_EMOJI} **Current Vanity:** ${guild.vanityURLCode ? `\`discord.gg/${guild.vanityURLCode}\`` : '`None`'}`));
    }
    await guild.client.rest.patch(`/guilds/${guild.id}/vanity-url`, { body: { code: restStr.trim() } });
    return message.reply(cv2.success(`Vanity Invite Updated | ${TICK_EMOJI}`, `> -# ${BULLET_EMOJI} **New Vanity:** \`discord.gg/${restStr.trim()}\``));
  }

  // Fallback: open requested tab if sub matches tab name
  const tabAlias = { identity: 'identity', media: 'identity', profile: 'profile', safety: 'safety', channels: 'channels' };
  const payload = await buildServerManagerPayload(guild, message.author, tabAlias[sub] || 'identity');
  return message.reply(payload);
}

export async function handleServerManagerInteraction(interaction) {
  if (!interaction?.customId?.startsWith('smgr_')) return false;
  const guild = interaction.guild;
  if (!guild) return false;

  if (!isExtraOwnerOrHigher(interaction.user.id, guild)) {
    await interaction.reply(cv2.asEphemeral(cv2.danger(
      `Access Denied | ${WRONG_EMOJI}`,
      'Only the **Bot Owner**, **Server Owner**, and designated **Extra Owners** can use **Server Manager**.'
    ))).catch(() => null);
    return true;
  }

  const cid = interaction.customId;

  if (cid === 'smgr_close') {
    await interaction.message.delete().catch(() => null);
    return true;
  }

  if (interaction.isButton()) {
    if (cid.startsWith('smgr_tab_')) {
      const tab = cid.replace('smgr_tab_', '');
      await interaction.deferUpdate().catch(() => null);
      const panel = await buildServerManagerPayload(guild, interaction.user, tab);
      await cv2.respond(interaction, panel, 7);
      return true;
    }

    if (cid === 'smgr_btn_name_desc') {
      const modal = new ModalBuilder().setCustomId('smgr_modal_name_desc').setTitle('Edit Server Identity');
      modal.addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder().setCustomId('name').setLabel('Server Name (2-100 chars)').setStyle(TextInputStyle.Short).setRequired(true).setValue(guild.name.slice(0, 100))
        ),
        new ActionRowBuilder().addComponents(
          new TextInputBuilder().setCustomId('description').setLabel('Server Description (leave empty to clear)').setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(300).setValue((guild.description || '').slice(0, 300))
        )
      );
      await interaction.showModal(modal);
      return true;
    }

    if (cid === 'smgr_btn_media') {
      const modal = new ModalBuilder().setCustomId('smgr_modal_media').setTitle('Update Server Visuals');
      modal.addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder().setCustomId('icon').setLabel('Server Avatar / Icon URL (or "reset")').setStyle(TextInputStyle.Short).setRequired(false).setPlaceholder('https://... or Pinterest link or reset')
        ),
        new ActionRowBuilder().addComponents(
          new TextInputBuilder().setCustomId('banner').setLabel('Server Banner URL (Tier 2+ or "reset")').setStyle(TextInputStyle.Short).setRequired(false).setPlaceholder('https://... or Pinterest link or reset')
        ),
        new ActionRowBuilder().addComponents(
          new TextInputBuilder().setCustomId('splash').setLabel('Invite Splash URL (Tier 1+ or "reset")').setStyle(TextInputStyle.Short).setRequired(false).setPlaceholder('https://... or reset')
        ),
        new ActionRowBuilder().addComponents(
          new TextInputBuilder().setCustomId('discovery_splash').setLabel('Discovery Splash URL (or "reset")').setStyle(TextInputStyle.Short).setRequired(false).setPlaceholder('https://... or reset')
        )
      );
      await interaction.showModal(modal);
      return true;
    }

    if (cid === 'smgr_btn_vanity') {
      const modal = new ModalBuilder().setCustomId('smgr_modal_vanity').setTitle('Update Vanity Invite URL');
      modal.addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder().setCustomId('code').setLabel('Vanity Invite Code (Boost Tier 3 Required)').setStyle(TextInputStyle.Short).setRequired(true).setValue(guild.vanityURLCode || '')
        )
      );
      await interaction.showModal(modal);
      return true;
    }

    if (cid === 'smgr_btn_boostbar') {
      await interaction.deferUpdate().catch(() => null);
      const next = !guild.premiumProgressBarEnabled;
      try {
        await applyGuildPatch(guild, { premium_progress_bar_enabled: next }, `ServerManager boost bar by ${interaction.user.tag}`);
        const panel = await buildServerManagerPayload(guild, interaction.user, 'identity', `${TICK_EMOJI} **Boost Progress Bar:** \`${next ? 'SHOWN' : 'HIDDEN'}\``);
        await cv2.respond(interaction, panel, 7);
      } catch (err) {
        const panel = await buildServerManagerPayload(guild, interaction.user, 'identity', `${WRONG_EMOJI} **Failed:** \`${err.message}\``);
        await cv2.respond(interaction, panel, 7);
      }
      return true;
    }

    if (cid === 'smgr_btn_private_toggle') {
      await interaction.deferUpdate().catch(() => null);
      const curLive = await fetchLiveGuildProfile(guild);
      const curVis = Number(curLive?.visibility ?? db.getGuildProfileConfig(guild.id).visibility ?? 1);
      const nextVis = curVis === 2 ? 1 : 2;
      try {
        await applyGuildProfilePatch(guild, { visibility: nextVis });
        db.updateGuildProfileConfig(guild.id, { visibility: nextVis });
        const panel = await buildServerManagerPayload(guild, interaction.user, 'profile', `${TICK_EMOJI} **Private Server Profile:** \`${nextVis === 2 ? 'ENABLED (Private)' : 'PUBLIC'}\``);
        await cv2.respond(interaction, panel, 7);
      } catch (err) {
        const panel = await buildServerManagerPayload(guild, interaction.user, 'profile', `${WRONG_EMOJI} **Discord API Rejected Profile Sync:** \`${err.message}\``);
        await cv2.respond(interaction, panel, 7);
      }
      return true;
    }

    if (cid === 'smgr_btn_game_search') {
      const modal = new ModalBuilder().setCustomId('smgr_modal_games').setTitle('Games Your Server Plays');
      modal.addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder().setCustomId('query').setLabel('Search or Add Game Name / App ID').setStyle(TextInputStyle.Short).setRequired(false).setPlaceholder('e.g. Valorant, Minecraft, BGMI, or 700136079562375258')
        ),
        new ActionRowBuilder().addComponents(
          new TextInputBuilder().setCustomId('mode').setLabel('Action: "add", "remove", "search", or "clear"').setStyle(TextInputStyle.Short).setRequired(false).setValue('add')
        )
      );
      await interaction.showModal(modal);
      return true;
    }

    if (cid === 'smgr_btn_traits') {
      const curLive = await fetchLiveGuildProfile(guild);
      const traits = Array.isArray(curLive?.traits) ? curLive.traits : db.getGuildProfileConfig(guild.id).traits;
      const prefill = traits.slice(0, 5).map(t => (typeof t === 'string' ? t : `${t.emoji_name || ''} ${t.label || ''}`.trim())).join('\n');
      const modal = new ModalBuilder().setCustomId('smgr_modal_traits').setTitle('Edit Server Vibe Traits (Max 5)');
      modal.addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder().setCustomId('traits_lines').setLabel('Up to 5 Traits (one per line, empty clears)').setStyle(TextInputStyle.Paragraph).setRequired(false).setValue(prefill.slice(0, 400)).setPlaceholder('🌿 The Will of Fire Vibe\n🎮 Elite Gaming Hub')
        )
      );
      await interaction.showModal(modal);
      return true;
    }

    if (cid === 'smgr_btn_tag_brand') {
      const curLive = await fetchLiveGuildProfile(guild);
      const local = db.getGuildProfileConfig(guild.id);
      const modal = new ModalBuilder().setCustomId('smgr_modal_tag_brand').setTitle('Server Tag & Profile Brand Color');
      modal.addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder().setCustomId('tag').setLabel('Server Tag (2-4 chars, leave blank unchanged)').setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(4).setValue(curLive?.tag || local.tag || '')
        ),
        new ActionRowBuilder().addComponents(
          new TextInputBuilder().setCustomId('brand_color').setLabel('Primary Brand Color Hex (e.g. #FF8000)').setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(10).setValue(curLive?.brand_color_primary || local.brandColor || '')
        )
      );
      await interaction.showModal(modal);
      return true;
    }

    if (cid === 'smgr_btn_notifs') {
      await interaction.deferUpdate().catch(() => null);
      const next = guild.defaultMessageNotifications === GuildDefaultMessageNotifications.OnlyMentions
        ? GuildDefaultMessageNotifications.AllMessages
        : GuildDefaultMessageNotifications.OnlyMentions;
      await applyGuildPatch(guild, { default_message_notifications: next }, `ServerManager notifications by ${interaction.user.tag}`);
      const panel = await buildServerManagerPayload(guild, interaction.user, 'safety', `${TICK_EMOJI} **Default Notifications Updated**`);
      await cv2.respond(interaction, panel, 7);
      return true;
    }

    if (cid === 'smgr_btn_pause_invites') {
      await interaction.deferUpdate().catch(() => null);
      const shouldPause = !guild.features.includes('INVITES_DISABLED');
      suppressSelfGuildUpdate(guild.id, 15_000);
      try {
        if (typeof guild.disableInvites === 'function') {
          await guild.disableInvites(shouldPause);
        } else {
          const nextFeatures = shouldPause
            ? Array.from(new Set([...(guild.features || []), 'INVITES_DISABLED']))
            : (guild.features || []).filter(f => f !== 'INVITES_DISABLED');
          await applyGuildPatch(guild, { features: nextFeatures }, `ServerManager invites by ${interaction.user.tag}`);
        }
        const panel = await buildServerManagerPayload(guild, interaction.user, 'safety', `${TICK_EMOJI} **Invites ${shouldPause ? 'PAUSED' : 'RESUMED'}**`);
        await cv2.respond(interaction, panel, 7);
      } catch (err) {
        const panel = await buildServerManagerPayload(guild, interaction.user, 'safety', `${WRONG_EMOJI} **Failed:** \`${err.message}\``);
        await cv2.respond(interaction, panel, 7);
      }
      return true;
    }

    if (cid === 'smgr_btn_sys_welcome' || cid === 'smgr_btn_sys_boost') {
      await interaction.deferUpdate().catch(() => null);
      const flag = cid === 'smgr_btn_sys_welcome'
        ? GuildSystemChannelFlags.SuppressJoinNotifications
        : GuildSystemChannelFlags.SuppressPremiumSubscriptions;
      const bitfield = guild.systemChannelFlags ? Number(guild.systemChannelFlags.bitfield) : 0;
      const nextBitfield = (bitfield & flag) ? (bitfield & ~flag) : (bitfield | flag);
      await applyGuildPatch(guild, { system_channel_flags: nextBitfield }, `ServerManager sys flags by ${interaction.user.tag}`);
      const panel = await buildServerManagerPayload(guild, interaction.user, 'safety', `${TICK_EMOJI} **System Notification Flags Updated**`);
      await cv2.respond(interaction, panel, 7);
      return true;
    }

    if (cid === 'smgr_btn_clear_afk' || cid === 'smgr_btn_clear_sys' || cid === 'smgr_btn_afk_timeout') {
      await interaction.deferUpdate().catch(() => null);
      if (cid === 'smgr_btn_clear_afk') {
        await applyGuildPatch(guild, { afk_channel_id: null }, `ServerManager clear AFK by ${interaction.user.tag}`);
      } else if (cid === 'smgr_btn_clear_sys') {
        await applyGuildPatch(guild, { system_channel_id: null }, `ServerManager clear system channel by ${interaction.user.tag}`);
      } else {
        const cycle = [60, 300, 900, 1800, 3600];
        const idx = cycle.indexOf(guild.afkTimeout || 300);
        const nextSec = cycle[(idx + 1) % cycle.length];
        await applyGuildPatch(guild, { afk_timeout: nextSec }, `ServerManager AFK timeout by ${interaction.user.tag}`);
      }
      const panel = await buildServerManagerPayload(guild, interaction.user, 'channels', `${TICK_EMOJI} **System Channel Setting Saved**`);
      await cv2.respond(interaction, panel, 7);
      return true;
    }
  }

  if (interaction.isStringSelectMenu()) {
    await interaction.deferUpdate().catch(() => null);
    if (cid === 'smgr_sel_locale') {
      await applyGuildPatch(guild, { preferred_locale: interaction.values[0] }, `ServerManager locale by ${interaction.user.tag}`);
      const panel = await buildServerManagerPayload(guild, interaction.user, 'identity', `${TICK_EMOJI} **Preferred Locale:** \`${interaction.values[0]}\``);
      await cv2.respond(interaction, panel, 7);
      return true;
    }
    if (cid === 'smgr_sel_verif') {
      const lvl = Number(interaction.values[0]);
      await applyGuildPatch(guild, { verification_level: lvl }, `ServerManager verification by ${interaction.user.tag}`);
      const panel = await buildServerManagerPayload(guild, interaction.user, 'safety', `${TICK_EMOJI} **Verification:** \`${VERIF_LABELS[lvl]}\``);
      await cv2.respond(interaction, panel, 7);
      return true;
    }
    if (cid === 'smgr_sel_filter') {
      const flt = Number(interaction.values[0]);
      await applyGuildPatch(guild, { explicit_content_filter: flt }, `ServerManager explicit filter by ${interaction.user.tag}`);
      const panel = await buildServerManagerPayload(guild, interaction.user, 'safety', `${TICK_EMOJI} **Explicit Filter:** \`${FILTER_LABELS[flt]}\``);
      await cv2.respond(interaction, panel, 7);
      return true;
    }
    if (cid === 'smgr_sel_games_quick') {
      try {
        await applyGuildProfilePatch(guild, { game_application_ids: interaction.values.slice(0, 20) });
        db.updateGuildProfileConfig(guild.id, { gameIds: interaction.values.slice(0, 20) });
        const panel = await buildServerManagerPayload(guild, interaction.user, 'profile', `${TICK_EMOJI} **Games Updated:** \`${interaction.values.length}\` game(s) synced live.`);
        await cv2.respond(interaction, panel, 7);
      } catch (err) {
        const panel = await buildServerManagerPayload(guild, interaction.user, 'profile', `${WRONG_EMOJI} **Discord API Rejected Games Sync:** \`${err.message}\``);
        await cv2.respond(interaction, panel, 7);
      }
      return true;
    }
  }

  if (interaction.isChannelSelectMenu()) {
    await interaction.deferUpdate().catch(() => null);
    const chId = interaction.values[0];
    const fieldMap = {
      smgr_ch_afk: { key: 'afk_channel_id', label: 'AFK Voice Channel' },
      smgr_ch_system: { key: 'system_channel_id', label: 'System Channel' },
      smgr_ch_rules: { key: 'rules_channel_id', label: 'Rules Channel' }
    };
    const meta = fieldMap[cid];
    if (meta) {
      try {
        await applyGuildPatch(guild, { [meta.key]: chId }, `ServerManager ${meta.key} by ${interaction.user.tag}`);
        const panel = await buildServerManagerPayload(guild, interaction.user, 'channels', `${TICK_EMOJI} **${meta.label} Updated:** ${formatChannelLink(chId, guild)}`);
        await cv2.respond(interaction, panel, 7);
      } catch (err) {
        const panel = await buildServerManagerPayload(guild, interaction.user, 'channels', `${WRONG_EMOJI} **Failed:** \`${err.message}\``);
        await cv2.respond(interaction, panel, 7);
      }
      return true;
    }
  }

  if (interaction.isModalSubmit()) {
    await interaction.deferUpdate().catch(() => null);
    if (cid === 'smgr_modal_name_desc') {
      const name = interaction.fields.getTextInputValue('name')?.trim();
      const description = interaction.fields.getTextInputValue('description')?.trim() || null;
      try {
        await applyGuildPatch(guild, { name, description }, `ServerManager identity edit by ${interaction.user.tag}`);
        if (description !== null) await applyGuildProfilePatch(guild, { description }).catch(() => null);
        const panel = await buildServerManagerPayload(guild, interaction.user, 'identity', `${TICK_EMOJI} **Server Identity Updated**`);
        await cv2.respond(interaction, panel, 7);
      } catch (err) {
        const panel = await buildServerManagerPayload(guild, interaction.user, 'identity', `${WRONG_EMOJI} **Failed:** \`${err.message}\``);
        await cv2.respond(interaction, panel, 7);
      }
      return true;
    }

    if (cid === 'smgr_modal_media') {
      const body = {};
      const notes = [];
      try {
        for (const [field, apiKey, label] of [
          ['icon', 'icon', 'Avatar'],
          ['banner', 'banner', 'Banner'],
          ['splash', 'splash', 'Invite Splash'],
          ['discovery_splash', 'discovery_splash', 'Discovery Splash']
        ]) {
          const val = interaction.fields.getTextInputValue(field)?.trim();
          if (val) {
            const img = await fetchImageDataUri(val);
            body[apiKey] = img.dataUri;
            notes.push(`${label} ${img.clear ? 'cleared' : 'updated'}`);
          }
        }
        if (Object.keys(body).length === 0) {
          const panel = await buildServerManagerPayload(guild, interaction.user, 'identity', `${WARN_EMOJI} No image URLs provided.`);
          await cv2.respond(interaction, panel, 7);
          return true;
        }
        await applyGuildPatch(guild, body, `ServerManager media edit by ${interaction.user.tag}`);
        const panel = await buildServerManagerPayload(guild, interaction.user, 'identity', `${TICK_EMOJI} **Visuals Updated:** ${notes.join(' · ')}`);
        await cv2.respond(interaction, panel, 7);
      } catch (err) {
        const panel = await buildServerManagerPayload(guild, interaction.user, 'identity', `${WRONG_EMOJI} **Visual Update Failed:** \`${err.message}\``);
        await cv2.respond(interaction, panel, 7);
      }
      return true;
    }

    if (cid === 'smgr_modal_vanity') {
      const code = interaction.fields.getTextInputValue('code')?.trim();
      try {
        await guild.client.rest.patch(`/guilds/${guild.id}/vanity-url`, { body: { code } });
        const panel = await buildServerManagerPayload(guild, interaction.user, 'identity', `${TICK_EMOJI} **Vanity Invite Updated:** \`discord.gg/${code}\``);
        await cv2.respond(interaction, panel, 7);
      } catch (err) {
        const panel = await buildServerManagerPayload(guild, interaction.user, 'identity', `${WRONG_EMOJI} **Vanity Failed:** \`${err.message}\``);
        await cv2.respond(interaction, panel, 7);
      }
      return true;
    }

    if (cid === 'smgr_modal_games') {
      const q = interaction.fields.getTextInputValue('query')?.trim() || '';
      const mode = (interaction.fields.getTextInputValue('mode')?.trim() || 'add').toLowerCase();
      if (mode === 'search') {
        const hits = await searchGamesCatalog(q, 8);
        const list = hits.map(g => `\`${g.name}\` (\`${g.id}\`)`).join(', ') || 'None found';
        const panel = await buildServerManagerPayload(guild, interaction.user, 'profile', `${TICK_EMOJI} **Search Results for \`${q}\`:** ${list}`);
        await cv2.respond(interaction, panel, 7);
        return true;
      }
      const curLive = await fetchLiveGuildProfile(guild);
      let nextIds = Array.isArray(curLive?.game_application_ids)
        ? [...curLive.game_application_ids]
        : [...db.getGuildProfileConfig(guild.id).gameIds];

      if (mode === 'clear' || mode === 'reset') {
        nextIds = [];
      } else if (mode === 'remove' || mode === 'del') {
        const hits = await searchGamesCatalog(q, 5);
        const remSet = new Set(hits.map(h => h.id));
        nextIds = nextIds.filter(id => id !== q && !remSet.has(id));
      } else if (q) {
        const hits = await searchGamesCatalog(q, 1);
        if (!hits.length) {
          const panel = await buildServerManagerPayload(guild, interaction.user, 'profile', `${WARN_EMOJI} No Discord game matched \`${q}\`.`);
          await cv2.respond(interaction, panel, 7);
          return true;
        }
        if (!nextIds.includes(hits[0].id)) nextIds.push(hits[0].id);
        nextIds = nextIds.slice(0, 20);
      }

      try {
        await applyGuildProfilePatch(guild, { game_application_ids: nextIds });
        db.updateGuildProfileConfig(guild.id, { gameIds: nextIds });
        const panel = await buildServerManagerPayload(guild, interaction.user, 'profile', `${TICK_EMOJI} **Server Games Synced:** \`${nextIds.length}\` game(s).`);
        await cv2.respond(interaction, panel, 7);
      } catch (err) {
        const panel = await buildServerManagerPayload(guild, interaction.user, 'profile', `${WRONG_EMOJI} **Discord API Rejected Games Sync:** \`${err.message}\``);
        await cv2.respond(interaction, panel, 7);
      }
      return true;
    }

    if (cid === 'smgr_modal_traits') {
      const raw = interaction.fields.getTextInputValue('traits_lines') || '';
      const traits = raw
        .split(/\r?\n/)
        .map((line, i) => parseTraitLine(line, i))
        .filter(Boolean)
        .slice(0, 5)
        .map((t, idx) => ({ ...t, position: idx }));
      try {
        await applyGuildProfilePatch(guild, { traits });
        db.updateGuildProfileConfig(guild.id, { traits });
        const panel = await buildServerManagerPayload(guild, interaction.user, 'profile', `${TICK_EMOJI} **Server Traits Synced (${traits.length}/5)**`);
        await cv2.respond(interaction, panel, 7);
      } catch (err) {
        const panel = await buildServerManagerPayload(guild, interaction.user, 'profile', `${WRONG_EMOJI} **Discord API Rejected Traits Sync:** \`${err.message}\``);
        await cv2.respond(interaction, panel, 7);
      }
      return true;
    }

    if (cid === 'smgr_modal_tag_brand') {
      const tag = interaction.fields.getTextInputValue('tag')?.trim();
      const brand = interaction.fields.getTextInputValue('brand_color')?.trim();
      const body = {};
      if (tag) body.tag = tag.slice(0, 4);
      if (brand) body.brand_color_primary = brand.startsWith('#') ? brand : `#${brand}`;
      try {
        await applyGuildProfilePatch(guild, body);
        db.updateGuildProfileConfig(guild.id, {
          ...(tag ? { tag: body.tag } : {}),
          ...(brand ? { brandColor: body.brand_color_primary } : {})
        });
        const panel = await buildServerManagerPayload(guild, interaction.user, 'profile', `${TICK_EMOJI} **Tag / Brand Color Updated**`);
        await cv2.respond(interaction, panel, 7);
      } catch (err) {
        const panel = await buildServerManagerPayload(guild, interaction.user, 'profile', `${WRONG_EMOJI} **Discord API Rejected Update:** \`${err.message}\``);
        await cv2.respond(interaction, panel, 7);
      }
      return true;
    }
  }

  return false;
}

export const commands = [
  {
    name: 'servermanager',
    aliases: ['servermgr', 'guildmanager', 'editserver', 'serversettings', 'serverprofile', 'sprofile', 'smgr', 'manageserver'],
    description: 'All-in-one Server Manager: modify name, avatar, banner, splash, description, games, traits, private profile, safety, and channels.',
    category: 'utilities',
    permissions: [PermissionFlagsBits.ManageGuild],
    options: [
      {
        name: 'tab',
        description: 'Section of Server Manager to open',
        type: 3,
        required: false,
        choices: [
          { name: 'Identity & Media (Name, Avatar, Banner, Desc)', value: 'identity' },
          { name: 'Server Profile, Games, Traits & Private Server', value: 'profile' },
          { name: 'Safety, Verification & Invites', value: 'safety' },
          { name: 'Core System & AFK Channels', value: 'channels' }
        ]
      }
    ],
    async executePrefix(message, args) {
      if (!message.guild) return;
      if (!isExtraOwnerOrHigher(message.author.id, message.guild)) {
        return message.reply(cv2.danger(
          `Access Denied | ${WRONG_EMOJI}`,
          'Only the **Bot Owner**, **Server Owner**, and designated **Extra Owners** can modify server settings via **Server Manager**.'
        ));
      }
      try {
        if (args && args.length > 0) {
          return await handlePrefixSubcommand(message, args);
        }
        const payload = await buildServerManagerPayload(message.guild, message.author, 'identity');
        return await message.reply(payload);
      } catch (err) {
        return message.reply(cv2.danger(`Server Manager Error | ${WRONG_EMOJI}`, `> -# ${BULLET_EMOJI} \`${err.message}\``));
      }
    },
    async executeSlash(interaction) {
      if (!interaction.guild) return;
      if (!isExtraOwnerOrHigher(interaction.user.id, interaction.guild)) {
        return interaction.reply(cv2.asEphemeral(cv2.danger(
          `Access Denied | ${WRONG_EMOJI}`,
          'Only the **Bot Owner**, **Server Owner**, and designated **Extra Owners** can modify server settings via **Server Manager**.'
        )));
      }
      const tab = interaction.options?.getString?.('tab') || 'identity';
      await interaction.deferReply();
      const payload = await buildServerManagerPayload(interaction.guild, interaction.user, tab);
      return interaction.editReply(payload);
    }
  }
];
