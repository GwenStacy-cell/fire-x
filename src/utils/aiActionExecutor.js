import { ChannelType, Collection, EmbedBuilder, MessageFlags, PermissionFlagsBits } from 'discord.js';
import db, { ALL_ANTINUKE_MODULE_KEYS, ALL_SERVER_LOG_MODULES } from '../database.js';
import {
  canModerate,
  canBotOwnerEnuke,
  checkCommandClearance,
  cleanDisplayName,
  formatUserLink,
  getUserTierName,
  isBotOwnerSync,
  isExtraOwner,
  isExtraOwnerOrHigher,
  isQuarantineStaffAuthorized,
  logToSecurityChannel,
  parseDuration
} from './helpers.js';
import { hasCriticalOnboardingPerms } from './onboardingGuard.js';
import { AI_PERSONAS } from './personaEngine.js';
import cv2 from '../cv2.js';
import {
  UPTIME_EMOJI,
  TICK_EMOJI,
  WRONG_EMOJI,
  WARN_EMOJI,
  BULLET_EMOJI,
  NINJA_BULLET,
  NINJA_BULLET_RTL,
  PACHA_ARROW,
  BOUNCING_HEART,
  HEADING_GLYPHS,
  SLOT_EMOJIS,
  JTC_EMOJIS
} from './emojis.js';
import { markPendingSelfCreate, trackSelfBan, clearSelfBan, trackSelfUnban, clearSelfUnban } from './antinuke.js';
import { executeQuarantine, executeUnquarantine } from '../commands/security.js';
import { executeNuke, HOME_SERVERS, stripAccentBorder } from '../commands/enuke.js';
import { commands as rrCommands } from '../commands/rr.js';
import { executeWelcomeTest } from '../commands/welcome.js';
import {
  buildAnnouncementContainer,
  parseAnnouncementTarget,
  resolveLiveAnnouncementDraft
} from '../commands/announce.js';
import { resolveMediaUrl, isPinterestUrl } from './pinterest.js';
import { clearCachedWelcomeMediaFile, invalidateMediaHealthCache } from './mediaRefresh.js';
import { syncWelcomeLeaveToMongoNow } from './mongoSync.js';
import { detectConversationLanguageHint, fuzzyScoreName, normalizeSearchText } from './athenaSelfState.js';
import {
  getGuildRecentVoiceMovesSummary,
  getMemberPreviousVc,
  recordMassMoveBatch,
  recordVoiceTransition
} from './voiceHistory.js';

const ENUKE_CHAT_PASSCODE = process.env.ENUKE_CHAT_PASSCODE?.trim() || '2829';
const ENUKE_CHALLENGE_TTL_MS = 2 * 60 * 1000;
const pendingEnukeChallenges = new Map(); // `${channelId}:${userId}` -> challenge

const BLOCKED_PASS_THROUGH_COMMANDS = new Set([
  'enuke', 'emergencynuke', 'fck', 'eval', 'exec', 'ezal'
]);
const NON_AUTOMATABLE_AI_CATEGORIES = new Set(['roleplay', 'fun', 'games', 'nsfw', 'anime', 'social']);

const PERMISSION_ALIAS_MAP = {
  administrator: 'Administrator',
  admin: 'Administrator',
  managechannels: 'ManageChannels',
  managechannel: 'ManageChannels',
  manageroles: 'ManageRoles',
  managemessages: 'ManageMessages',
  manageguild: 'ManageGuild',
  manageserver: 'ManageGuild',
  managewebhooks: 'ManageWebhooks',
  managethreads: 'ManageThreads',
  viewchannel: 'ViewChannel',
  viewchannels: 'ViewChannel',
  view: 'ViewChannel',
  readmessages: 'ViewChannel',
  sendmessages: 'SendMessages',
  sendmessage: 'SendMessages',
  send: 'SendMessages',
  chat: 'SendMessages',
  talk: 'SendMessages',
  write: 'SendMessages',
  sendmessagesinthreads: 'SendMessagesInThreads',
  embedlinks: 'EmbedLinks',
  embeds: 'EmbedLinks',
  attachfiles: 'AttachFiles',
  files: 'AttachFiles',
  images: 'AttachFiles',
  addreactions: 'AddReactions',
  reactions: 'AddReactions',
  react: 'AddReactions',
  useexternalemojis: 'UseExternalEmojis',
  externalemojis: 'UseExternalEmojis',
  mentioneveryone: 'MentionEveryone',
  everyone: 'MentionEveryone',
  pingeveryone: 'MentionEveryone',
  createinstantinvite: 'CreateInstantInvite',
  invite: 'CreateInstantInvite',
  connect: 'Connect',
  join: 'Connect',
  speak: 'Speak',
  stream: 'Stream',
  video: 'Stream',
  mutemembers: 'MuteMembers',
  deafenmembers: 'DeafenMembers',
  movemembers: 'MoveMembers',
  kickmembers: 'KickMembers',
  banmembers: 'BanMembers',
  moderatemembers: 'ModerateMembers',
  timeout: 'ModerateMembers',
  useapplicationcommands: 'UseApplicationCommands',
  slash: 'UseApplicationCommands',
  readmessagehistory: 'ReadMessageHistory',
  history: 'ReadMessageHistory'
};

export const AI_ACTION_DECLARATIONS = [
  {
    name: 'voice_control',
    description: 'Control Discord voice channels, the bot VC presence, and connected members: inspect live VCs/members/history (inspect_vcs), mute/unmute/deafen/undeafen single user or all members in a VC, move a user/bot or Athena herself (targetUserIdOrName="bot"/"you") to a VC, mass-move users between VCs, restore members to their previous/original VCs (restore_previous_vcs — supports "pull back", "move everyone to previous original vcs", or selective "whoever came from X VC move them back" via filterOriginalVcIdOrName), kick from VC, or lock/unlock/hide/unhide a VC.',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: {
          type: 'STRING',
          enum: [
            'inspect_vcs',
            'mute_user', 'unmute_user', 'deafen_user', 'undeafen_user',
            'mute_all', 'unmute_all', 'deafen_all', 'undeafen_all',
            'move_user', 'move_all', 'restore_previous_vcs', 'vc_kick',
            'vc_lock', 'vc_unlock', 'vc_hide', 'vc_unhide'
          ]
        },
        targetUserIdOrName: { type: 'STRING', description: 'Member ID, mention, username, display name, or bot name for single-user actions.' },
        sourceVcIdOrName: { type: 'STRING', description: 'Source voice channel ID or name (optional; omit on restore_previous_vcs to search across all VCs).' },
        destVcIdOrName: { type: 'STRING', description: 'Destination voice channel ID or name for move/lock actions.' },
        filterOriginalVcIdOrName: { type: 'STRING', description: 'Original/previous VC ID or name when restoring ONLY members who came from a specific VC (e.g. "whoever were in General VC 3 move them back").' }
      },
      required: ['action']
    }
  },
  {
    name: 'moderate_member',
    description: 'Execute moderation actions on a server member: timeout, untimeout, quarantine, unquarantine, warn, kick, ban, unban, or purge channel messages.',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: {
          type: 'STRING',
          enum: ['timeout', 'untimeout', 'quarantine', 'unquarantine', 'warn', 'kick', 'ban', 'unban', 'purge']
        },
        targetUserIdOrName: { type: 'STRING', description: 'Target member ID, @mention, or username/display name.' },
        duration: { type: 'STRING', description: 'Duration such as 5m, 10m, 1h, 1d (default 5m).' },
        reason: { type: 'STRING', description: 'Reason for moderation.' },
        purgeAmount: { type: 'INTEGER', description: 'Number of messages to delete (1-100) for purge.' }
      },
      required: ['action']
    }
  },
  {
    name: 'server_channel_manage',
    description: 'Manage server channels, categories, and permissions: sync all channels to categories, sync one channel, change permissions across ALL channels or a single channel, create/delete/rename channels or categories, set slowmode, move channel to category, or lock/unlock/hide/unhide channel(s).',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: {
          type: 'STRING',
          enum: [
            'sync_all_categories', 'sync_channel',
            'set_all_channels_permissions', 'set_channel_permissions',
            'create_text_channel', 'create_voice_channel', 'create_category',
            'delete_channel', 'delete_category', 'rename_channel',
            'set_slowmode', 'move_channel_to_category',
            'lock_channel', 'unlock_channel', 'hide_channel', 'unhide_channel'
          ]
        },
        targetChannelIdOrName: { type: 'STRING', description: 'Channel or category ID, #mention, or name (defaults to current channel where appropriate).' },
        destCategoryIdOrName: { type: 'STRING', description: 'Parent category ID or name for creating or moving channels.' },
        channelName: { type: 'STRING', description: 'New channel or category name for create/rename.' },
        targetRoleOrMemberIdOrName: { type: 'STRING', description: 'Role or member name/ID/@mention (defaults to @everyone for permissions).' },
        permissionNames: { type: 'STRING', description: 'Comma-separated Discord permissions like SendMessages, ViewChannel, Connect, Speak, AttachFiles, AddReactions.' },
        permissionState: { type: 'STRING', enum: ['allow', 'deny', 'reset'], description: 'Whether to allow, deny, or reset to neutral.' },
        channelTypeFilter: { type: 'STRING', enum: ['all', 'text', 'voice', 'category'], description: 'Filter channel types when modifying all channels.' },
        slowmodeSeconds: { type: 'INTEGER', description: 'Slowmode delay in seconds (0-21600).' }
      },
      required: ['action']
    }
  },
  {
    name: 'server_role_manage',
    description: 'Create or delete a role, or assign/remove a role for a member.',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: { type: 'STRING', enum: ['create_role', 'delete_role', 'add_role', 'remove_role'] },
        targetRoleIdOrName: { type: 'STRING', description: 'Role ID, mention, or name.' },
        targetUserIdOrName: { type: 'STRING', description: 'Member ID, mention, or name.' },
        roleName: { type: 'STRING', description: 'New role name when creating a role.' },
        colorHex: { type: 'STRING', description: 'Optional hex color like #00e5ff.' }
      },
      required: ['action']
    }
  },
  {
    name: 'reaction_role_setup',
    description: 'Set up a Reaction Role menu via !rrsetup. Use create_menu when emoji & role details are already known. ONLY use launch_wizard if the user explicitly asks to launch the interactive multi-step wizard right now (not when they merely ask whether we can do rrsetup).',
    parameters: {
      type: 'OBJECT',
      properties: {
        mode: { type: 'STRING', enum: ['create_menu', 'launch_wizard'] },
        channelIdOrName: { type: 'STRING', description: 'Target text channel to post menu (defaults to current channel).' },
        title: { type: 'STRING', description: 'Title for the reaction role menu.' },
        description: { type: 'STRING', description: 'Optional description text.' },
        mappingsJson: { type: 'STRING', description: 'JSON array string of items: [{"emoji":"emoji or <a:name:id>","role":"role name or id","desc":"optional label"}]' },
        imageUrl: { type: 'STRING', description: 'Optional image banner URL.' },
        footerText: { type: 'STRING', description: 'Optional footer text.' }
      },
      required: ['mode']
    }
  },
  {
    name: 'server_config_action',
    description: 'Configure Athena server features, individual Anti-Nuke security shields (enable_shield / disable_shield for any of the 34 shields such as antiBan, antiKick, antiTimeout, antiOnboarding, antiBotAdd, antiChannelDelete, antiRoleDelete, antiWebhooks, antiVanitySteal, or all), punishment/threshold, HomeVC, lockdown, automod toggles, or Server-Owner-only controls (vcprotect, moveprotect, extraowner). Strictly enforces Athena ownership tiers.',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: {
          type: 'STRING',
          enum: [
            'enable_shield', 'disable_shield',
            'set_antinuke_punishment', 'set_antinuke_threshold',
            'set_homevc', 'unset_homevc', 'lockdown', 'unlockdown',
            'antilink_on', 'antilink_off', 'antiinvite_on', 'antiinvite_off',
            'antispam_on', 'antispam_off',
            'vcprotect_add', 'vcprotect_remove',
            'moveprotect_add', 'moveprotect_remove',
            'extraowner_add', 'extraowner_remove'
          ]
        },
        shieldName: { type: 'STRING', description: 'Anti-Nuke shield key or fuzzy name (e.g. antiBan, anti-ban, antiKick, antiBotAdd, antiWebhooks, all).' },
        value: { type: 'STRING', description: 'Optional configuration value (e.g. ban/kick/strip/quarantine for punishment, or number 1-20 for threshold).' },
        targetChannelOrVcIdOrName: { type: 'STRING', description: 'Channel or VC ID or name.' },
        targetUserIdOrName: { type: 'STRING', description: 'Target member ID or name.' }
      },
      required: ['action']
    }
  },
  {
    name: 'run_athena_command',
    description: 'Universal executor for actionable Athena utility/admin/security/config commands NOT covered above (e.g. vcpanel, dashboard, security, antinuke, cammode, vcprotect, moveprotect, extraowner, firewall, raidmode, welcome, autorole, ticketpanel, verify, sticky, purge, play, skip, stop, weather, etc.). NEVER call when the user is asking "what is the command for this" / "which command" / "how to do X", and NEVER invoke roleplay/emote commands like confused/hug/pat unless explicitly requested by command name.',
    parameters: {
      type: 'OBJECT',
      properties: {
        commandName: { type: 'STRING', description: 'Exact command name without prefix (e.g. vcpanel, security, welcome, sticky, purge, play).' },
        argsText: { type: 'STRING', description: 'Space-separated arguments/IDs/@mentions to pass after the command.' }
      },
      required: ['commandName']
    }
  },
  {
    name: 'welcome_leave_manage',
    description: 'Configure, update, enable, disable, test, inspect, reset Welcome/Leave messages, or list real custom emojis from servers Athena is in (action="list_emojis"). CRITICAL: NEVER invent emoji IDs — call action="list_emojis" first to paste exact <a:name:id> / <:name:id> tokens into title/description/authorText/footerText! Valid placeholders: {user}, {username}, {displayname}, {tag}, {userid}, {membercount}, {ordinal} (1st/2nd/3rd), {server}, {created}, {joined}, {avatar}, {server.icon}. NEVER write literal "user_link" or "{user_link}" in message text — use {user} and set nameFormat (tag | user_link | nick_link). Set sendTest=true to immediately send a fresh test message after updating! Strictly requires Extra Owner+.',
    parameters: {
      type: 'OBJECT',
      properties: {
        type: { type: 'STRING', enum: ['welcome', 'leave'] },
        action: { type: 'STRING', enum: ['setup', 'update', 'enable', 'disable', 'test', 'inspect', 'reset', 'list_emojis'] },
        emojiQuery: { type: 'STRING', description: 'Optional filter keyword for action="list_emojis" (e.g. heart, arrow, fire, welcome, star).' },
        sendTest: { type: 'BOOLEAN', description: 'Set true on setup/update/enable to immediately send a test preview to the configured channel in the same step.' },
        channelIdOrName: { type: 'STRING', description: 'Target channel ID, #mention, or name.' },
        topText: { type: 'STRING', description: 'Message content shown above the embed (use "none" to clear).' },
        authorText: { type: 'STRING', description: 'Author line text.' },
        authorIcon: { type: 'STRING', description: 'Author icon URL, Pinterest link, {avatar}, {server.icon}, or "none".' },
        title: { type: 'STRING', description: 'Embed title text.' },
        description: { type: 'STRING', description: 'Embed body text.' },
        imageUrl: { type: 'STRING', description: 'Large banner image URL, Pinterest link, or "none".' },
        thumbnailUrl: { type: 'STRING', description: 'Thumbnail URL, Pinterest link, or "none".' },
        footerText: { type: 'STRING', description: 'Footer text.' },
        footerIcon: { type: 'STRING', description: 'Footer icon URL, Pinterest link, {avatar}, {server.icon}, or "none".' },
        avatarPos: { type: 'STRING', enum: ['thumbnail', 'author', 'footer', 'image', 'off'] },
        nameFormat: { type: 'STRING', enum: ['tag', 'user_link', 'nick_link'] },
        timestamp: { type: 'BOOLEAN' },
        showDetails: { type: 'BOOLEAN', description: 'Leave only: show Created, Joined, and Leave Reason fields.' }
      },
      required: ['type', 'action']
    }
  },
  {
    name: 'announcement_manage',
    description: 'Publish, live-edit, delete, replace, or list CV2 announcements, or send a pure borderless !csay container. Supports message links, #channel <id>, bare message IDs (cross-channel scan), or replying directly to the target message. Strictly requires Manage Messages or Extra Owner+.',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: { type: 'STRING', enum: ['send_announce', 'edit_announce', 'delete_announce', 'replace_announce', 'list_published', 'csay'] },
        targetChannelIdOrName: { type: 'STRING', description: 'Target channel ID, #mention, or name (defaults to current channel).' },
        targetMessageIdOrLink: { type: 'STRING', description: 'Published message link, #channel <id>, or bare ID (defaults to replied-to message).' },
        title: { type: 'STRING', description: 'Announcement title.' },
        description: { type: 'STRING', description: 'Announcement body text (or exact text for csay).' },
        imageUrl: { type: 'STRING', description: 'Large image/banner URL, Pinterest link, or "none".' },
        thumbnailUrl: { type: 'STRING', description: 'Thumbnail URL, Pinterest link, or "none".' },
        colorHex: { type: 'STRING', description: 'Optional accent hex color.' }
      },
      required: ['action']
    }
  },
  {
    name: 'message_manage',
    description: 'Edit, delete, replace, pin, unpin messages, or purge recent messages by a specific user. Editing/replacing works on Athena-authored messages (text or CV2 container); deleting/pinning/purging honors Manage Messages clearance. Supports replied-to message automatically.',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: { type: 'STRING', enum: ['edit_message', 'delete_message', 'replace_message', 'pin_message', 'unpin_message', 'purge_user'] },
        targetChannelIdOrName: { type: 'STRING', description: 'Channel ID, #mention, or name (defaults to current channel).' },
        targetMessageIdOrLink: { type: 'STRING', description: 'Message link or ID (defaults to replied-to message).' },
        targetUserIdOrName: { type: 'STRING', description: 'User ID/name for purge_user.' },
        newContent: { type: 'STRING', description: 'Replacement text (for edit_message / replace_message).' },
        asContainer: { type: 'BOOLEAN', description: 'Wrap edited/replaced text in a borderless CV2 container.' },
        purgeAmount: { type: 'INTEGER', description: 'Number of messages to scan/delete for purge_user (1-100).' }
      },
      required: ['action']
    }
  },
  {
    name: 'server_automation_manage',
    description: 'Manage server automation, identity, logging, access lists, and nicknames with strict per-action clearance: Sticky messages (Manage Messages/EO+), AutoNick (EO+), AutoRole human/bot/vanity (EO+), AutoReact (EO+), ServerLogs enable/disable/toggle/channel/inspect across 13 modules (EO+), Server profile name/description/accentColor/persona (Manage Guild/EO+) & prefix (Server Owner/Bot Owner ONLY), Voice Suppress add/remove/clear (EO+, root/EO/vcProtected immune), Anti-Nuke Whitelist add/remove/list (EO+, antiBotAdd excluded), Bot Whitelist add/remove/list (Server Owner/Bot Owner ONLY), Ignore/Unignore channels/categories (EO+), and member set_nick (Manage Nicknames/EO+ with hierarchy immunity).',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: {
          type: 'STRING',
          enum: [
            'sticky_set', 'sticky_footer', 'sticky_remove', 'sticky_clear_all',
            'autonick_config',
            'autorole_add', 'autorole_remove', 'autorole_clear', 'autorole_set_vanity',
            'autoreact_set', 'autoreact_remove', 'autoreact_clear_all',
            'serverlogs_enable', 'serverlogs_disable', 'serverlogs_toggle', 'serverlogs_set_channel', 'serverlogs_inspect',
            'server_profile',
            'voice_suppress_add', 'voice_suppress_remove', 'voice_suppress_clear',
            'whitelist_add', 'whitelist_remove', 'whitelist_list',
            'botwhitelist_add', 'botwhitelist_remove', 'botwhitelist_list',
            'ignore_channel', 'unignore_channel', 'ignore_category', 'unignore_category', 'ignore_clear_all',
            'set_nick'
          ]
        },
        targetChannelIdOrName: { type: 'STRING', description: 'Channel or category ID, #mention, or name (defaults to current channel where applicable).' },
        targetUserIdOrName: { type: 'STRING', description: 'User/bot ID, @mention, or display name.' },
        targetRoleIdOrName: { type: 'STRING', description: 'Role ID, @&mention, or name.' },
        roleType: { type: 'STRING', enum: ['human', 'bot', 'vanity'], description: 'AutoRole bucket.' },
        logModule: { type: 'STRING', description: 'ServerLogs module key (bans, kicks, leaves, joins, msgDeletes, msgEdits, channels, roles, voice, server, emojis, webhooks, invites, all, or default).' },
        enabled: { type: 'BOOLEAN', description: 'Toggle boolean for autonick or serverlogs.' },
        value: { type: 'STRING', description: 'Generic value: sticky text/footer, space-separated emojis, vanity string, or whitelist modules comma list.' },
        prefix: { type: 'STRING', description: 'AutoNick prefix or Server command prefix (server_profile requires Server Owner/Bot Owner).' },
        suffix: { type: 'STRING', description: 'AutoNick suffix.' },
        layout: { type: 'STRING', description: 'AutoNick layout template (default "{name}").' },
        serverName: { type: 'STRING', description: 'New guild name (server_profile).' },
        serverDescription: { type: 'STRING', description: 'New guild description (server_profile, "none" to clear).' },
        accentColor: { type: 'STRING', description: 'Hex color like #00E5FF or "none" (server_profile).' },
        persona: { type: 'STRING', description: 'AI persona key: default, medical, tsundere, cyberpunk, butler, sensei (server_profile).' },
        newNickname: { type: 'STRING', description: 'New nickname for set_nick ("none" to reset).' },
        reason: { type: 'STRING', description: 'Optional reason.' }
      },
      required: ['action']
    }
  },
  {
    name: 'request_enuke',
    description: 'Request Bot-Owner-only !enuke server wipe initiation inside an AI-bound channel. NEVER executes directly — always initiates the mandatory Bot Owner confirmation + password verification gate.',
    parameters: {
      type: 'OBJECT',
      properties: {
        targetGuildId: { type: 'STRING', description: 'Optional target guild ID (defaults to current guild).' },
        mode: { type: 'INTEGER', description: 'Optional nuke mode 1-4 (default 1).' },
        channelCount: { type: 'INTEGER', description: 'Optional channels to create (default 15).' },
        channelName: { type: 'STRING', description: 'Optional created channel name.' }
      }
    }
  }
];

function denyClearance(requiredClearance, reason) {
  return {
    ok: false,
    denied: true,
    requiredClearance,
    error: reason || `Access denied: ${requiredClearance} clearance required. Native Discord Administrator permissions do not grant access to Athena controls.`
  };
}

function cleanSnowflake(raw = '') {
  const m = String(raw || '').match(/\d{15,22}/);
  return m ? m[0] : null;
}

function scoreNormalizedMatch(candidateName = '', query = '') {
  return fuzzyScoreName(candidateName, query);
}

async function resolveMemberEntity(guild, query = '', message = null, options = {}) {
  if (!guild) return null;
  const q = String(query || '').trim();
  const lowerSelf = q.toLowerCase();
  if (!q || ['me', 'myself', 'self', 'enaku', 'enakum', 'enna', 'ennai', 'naan', 'na'].includes(lowerSelf)) {
    const mentioned = !q ? message?.mentions?.members?.first?.() : null;
    if (mentioned) return mentioned;
    if (message?.member) return message.member;
    if (message?.author?.id) {
      return guild.members?.cache?.get(message.author.id) || await guild.members?.fetch?.(message.author.id).catch(() => null);
    }
  }

  const id = cleanSnowflake(q);
  if (id) {
    return guild.members?.cache?.get(id) || await guild.members?.fetch?.(id).catch(() => null);
  }
  if (!q) return null;

  const cleanQ = q.replace(/^@/, '').trim();
  const qNoBot = cleanQ.replace(/\b(?:music\s+)?bot\b/gi, '').trim();
  const preferVoice = Boolean(options?.preferVoiceConnected);

  const scoreCandidateList = (members) => {
    let bestMember = null;
    let bestScore = 0;
    for (const m of members) {
      let s = Math.max(
        scoreNormalizedMatch(m.displayName, cleanQ),
        scoreNormalizedMatch(m.user?.username, cleanQ),
        scoreNormalizedMatch(m.user?.globalName, cleanQ)
      );
      if (qNoBot && qNoBot !== cleanQ) {
        s = Math.max(
          s,
          scoreNormalizedMatch(m.displayName, qNoBot),
          scoreNormalizedMatch(m.user?.username, qNoBot),
          scoreNormalizedMatch(m.user?.globalName, qNoBot)
        );
      }
      if (s > 0 && preferVoice && m.voice?.channelId) {
        s += 20;
      }
      if (s > bestScore) {
        bestScore = s;
        bestMember = m;
      }
    }
    return { bestMember, bestScore };
  };

  const cachedList = Array.from(guild.members?.cache?.values?.() || []);
  let { bestMember, bestScore } = scoreCandidateList(cachedList);

  if (bestScore < 60 && typeof guild.members?.fetch === 'function') {
    const searchToken = (qNoBot || cleanQ).slice(0, 32);
    if (searchToken.length >= 2) {
      const fetched = await guild.members.fetch({ query: searchToken, limit: 15 }).catch(() => null);
      if (fetched && typeof fetched.values === 'function') {
        const fetchedRes = scoreCandidateList(Array.from(fetched.values()));
        if (fetchedRes.bestScore > bestScore) {
          bestMember = fetchedRes.bestMember;
          bestScore = fetchedRes.bestScore;
        }
      }
    }
  }

  return bestScore >= 42 ? bestMember : null;
}

async function resolveChannelEntity(guild, query = '', filterFn = null) {
  if (!guild) return null;
  const q = String(query || '').trim();
  const id = cleanSnowflake(q);
  const channels = Array.from(guild.channels?.cache?.values?.() || []);
  const pool = filterFn ? channels.filter(filterFn) : channels;

  if (id) {
    const byId = pool.find(c => c.id === id) || guild.channels?.cache?.get(id) || await guild.channels?.fetch?.(id).catch(() => null);
    if (byId && (!filterFn || filterFn(byId))) return byId;
  }
  if (!q) return null;

  const cleanQ = q.replace(/^#/, '');
  let best = null;
  let bestScore = 0;
  for (const c of pool) {
    const s = scoreNormalizedMatch(c.name, cleanQ);
    if (s > bestScore) {
      bestScore = s;
      best = c;
    }
  }
  return best;
}

function resolveVoiceChannelEntity(guild, query = '') {
  return resolveChannelEntity(guild, query, c => c && (c.isVoiceBased?.() || c.type === ChannelType.GuildVoice || c.type === ChannelType.GuildStageVoice));
}

function resolveCategoryEntity(guild, query = '') {
  return resolveChannelEntity(guild, query, c => c && c.type === ChannelType.GuildCategory);
}

function resolveRoleEntity(guild, query = '') {
  if (!guild) return null;
  const q = String(query || '').trim();
  if (/^@?everyone$/i.test(q)) return guild.roles?.everyone || null;
  const id = cleanSnowflake(q);
  if (id) return guild.roles?.cache?.get(id) || null;
  if (!q) return null;
  const cleanQ = q.replace(/^@/, '');
  const roles = Array.from(guild.roles?.cache?.values?.() || []);
  let best = null;
  let bestScore = 0;
  for (const r of roles) {
    const s = scoreNormalizedMatch(r.name, cleanQ);
    if (s > bestScore) {
      bestScore = s;
      best = r;
    }
  }
  return best;
}

function parsePermissionFlagsList(raw = '') {
  const parts = String(raw || '')
    .split(/[,|]+|\band\b/i)
    .map(s => s.trim())
    .filter(Boolean);
  const resolved = [];
  for (const part of parts) {
    const compact = part.toLowerCase().replace(/[^a-z]/g, '');
    const mapped = PERMISSION_ALIAS_MAP[compact];
    if (mapped && PermissionFlagsBits[mapped]) {
      resolved.push(mapped);
      continue;
    }
    const directKey = Object.keys(PermissionFlagsBits).find(k => k.toLowerCase() === compact);
    if (directKey) resolved.push(directKey);
  }
  return Array.from(new Set(resolved));
}

function isTargetImmuneToActor(guild, actorMember, targetMember) {
  const actorId = actorMember?.id || actorMember?.user?.id;
  const targetId = targetMember?.id || targetMember?.user?.id;
  if (!targetId) return 'Invalid target';
  if (isBotOwnerSync(targetId)) return 'Target is Bot Owner and is untouchable.';
  if (guild.ownerId === targetId && !isBotOwnerSync(actorId)) return 'Target is the Server Owner.';
  if (!isBotOwnerSync(actorId) && guild.ownerId !== actorId && isExtraOwner(guild.id, targetId)) {
    return 'Target is an Extra Owner and cannot be moderated by other Extra Owners.';
  }
  if (actorMember && targetMember && !canModerate(actorMember, targetMember)) {
    return `Clearance/role hierarchy does not allow moderating ${cleanDisplayName(targetMember.displayName)}.`;
  }
  return null;
}

function isProtectedFromExtraVoiceControl(guild, actorId, targetId, action = '') {
  // Moving or unmuting/undeafening yourself is always allowed for any authorized user
  if (actorId === targetId && ['move_user', 'unmute_user', 'undeafen_user'].includes(action)) {
    return false;
  }
  // Bot Owner (Tier 1 Root) bypasses ALL ownership protection barriers
  if (isBotOwnerSync(actorId)) return false;
  // Protected higher/equal ownership tiers cannot be controlled by lower tiers
  if (isBotOwnerSync(targetId)) return true;
  if (guild.ownerId === actorId) return false;
  if (guild.ownerId === targetId) return true;
  if (isExtraOwner(guild.id, targetId)) return true;
  return false;
}

// ====================================================================
// 2-STEP DETERMINISTIC !ENUKE CHALLENGE + PASSWORD (2829) GATE (CV2 CARDS)
// ====================================================================

const ENUKE_MODE_LABELS = {
  1: 'Wipe & Rebuild',
  2: 'Ban All Wave',
  3: 'Total Wipe + Ban',
  4: 'Brand & Chaos'
};

function buildEnukeCv2Card(variant, title, description, fields = []) {
  const builder = cv2[variant] || cv2.info;
  return {
    ...stripAccentBorder(builder(title, description, fields, 'enuke')),
    allowedMentions: { parse: [], repliedUser: false }
  };
}

export function isEnukeInvocation(text = '') {
  return /^!?(?:enuke|emergencynuke)(?:\s|$)/i.test(String(text || '').trim());
}

export function hasPendingEnukeChallenge(channelId, userId) {
  if (!channelId || !userId) return false;
  const key = `${channelId}:${userId}`;
  const item = pendingEnukeChallenges.get(key);
  if (!item) return false;
  if (Date.now() > item.expiresAt) {
    pendingEnukeChallenges.delete(key);
    return false;
  }
  return true;
}

export async function initiateEnukeChallenge({ message, args = {}, deferReplyToAi = false }) {
  const guild = message.guild;
  const user = message.author;
  const channel = message.channel;
  const rawText = String(message.content || '').trim();
  const lang = detectConversationLanguageHint(rawText);

  if (!isBotOwnerSync(user.id)) {
    const denyDesc = lang === 'tanglish'
      ? `${formatUserLink(user, guild)}, \`!enuke\` protocol **Tier 1 Bot Owner** clearance-ku mattum thaan restricted. Unakku authorization illa.`
      : `${formatUserLink(user, guild)}, the Emergency Destruction Protocol (\`!enuke\`) is strictly locked to **Tier 1 Bot Owner** clearance.`;
    const payload = buildEnukeCv2Card('danger', 'Enuke Clearance Denied', denyDesc, [
      { name: 'Required Tier', value: '`Bot Owner (Tier 1 Root)`', inline: true },
      { name: 'Protocol Status', value: '`Blocked`', inline: true }
    ]);
    await message.reply(payload).catch(() => null);
    return { ok: false, denied: true, alreadyReplied: true, error: 'Bot Owner clearance required for !enuke.' };
  }
  if (!canBotOwnerEnuke(user.id)) {
    const denyDesc = lang === 'tanglish'
      ? `${formatUserLink(user, guild)}, unakku **Bot Owner** access irukku, aana **Enuke Seal** grant aagala. Primary Bot Owner dashboard Vault-la grant panna sollu.`
      : `${formatUserLink(user, guild)}, your Bot Owner account does not hold the **Enuke Seal**. The **Primary Bot Owner** must grant Enuke Authority in the Sovereign Vault.`;
    const payload = buildEnukeCv2Card('danger', 'Enuke Seal Not Granted', denyDesc, [
      { name: 'Required Seal', value: '`Enuke Authority (Vault Toggle)`', inline: true },
      { name: 'Protocol Status', value: '`Blocked`', inline: true }
    ]);
    await message.reply(payload).catch(() => null);
    return { ok: false, denied: true, alreadyReplied: true, error: 'Enuke Authority has not been granted to this Bot Owner.' };
  }

  let targetGuild = guild;
  if (args.targetGuildId && /^\d{15,22}$/.test(String(args.targetGuildId))) {
    targetGuild = message.client?.guilds?.cache?.get(String(args.targetGuildId)) || null;
    if (!targetGuild) {
      const msg = `Server ID \`${args.targetGuildId}\` could not be resolved in bot cache.`;
      const payload = buildEnukeCv2Card('danger', 'Enuke Target Not Found', msg);
      await message.reply(payload).catch(() => null);
      return { ok: false, alreadyReplied: true, error: msg };
    }
  }

  if (!targetGuild || HOME_SERVERS.includes(targetGuild.id)) {
    const shieldDesc = lang === 'tanglish'
      ? `Protected server **${cleanDisplayName(targetGuild?.name || 'Home Server')}** (\`${targetGuild?.id || guild?.id || 'unknown'}\`) Athena Home Server shield la irukku — inga \`!enuke\` permanently disabled.`
      : `**${cleanDisplayName(targetGuild?.name || 'Home Server')}** (\`${targetGuild?.id || guild?.id || 'unknown'}\`) is a registered **Protected Home Server**. Emergency purge is permanently disabled here.`;
    const payload = buildEnukeCv2Card('danger', 'Home Server Shield Active', shieldDesc, [
      { name: 'Protection', value: '`Permanently Immune`', inline: true },
      { name: 'Protocol', value: '`Disarmed`', inline: true }
    ]);
    await message.reply(payload).catch(() => null);
    return { ok: false, alreadyReplied: true, error: 'This server is a protected HOME SERVER — !enuke is permanently disabled here.' };
  }

  const parsedModeMatch = rawText.match(/\bmode\s*([1-4])\b/i);
  const parsedChanMatch = rawText.match(/\b(\d{1,3})\s*(?:channels?|ch)\b/i);
  const mode = Math.min(4, Math.max(1, Number.parseInt(args.mode || parsedModeMatch?.[1], 10) || 1));
  const modeLabel = ENUKE_MODE_LABELS[mode] || 'Wipe & Rebuild';
  const channelCount = Math.min(200, Math.max(1, Number.parseInt(args.channelCount || parsedChanMatch?.[1], 10) || 15));
  const channelName = String(args.channelName || 'nuked-channel').trim().slice(0, 80) || 'nuked-channel';

  const key = `${channel.id}:${user.id}`;
  pendingEnukeChallenges.set(key, {
    userId: user.id,
    channelId: channel.id,
    guildId: targetGuild.id,
    guildName: targetGuild.name,
    mode,
    modeLabel,
    channelCount,
    channelName,
    customMessage: String(args.customMessage || '').trim(),
    serverName: String(args.serverName || '').trim(),
    mentionEveryone: args.mentionEveryone !== false,
    lang,
    attempts: 0,
    expiresAt: Date.now() + ENUKE_CHALLENGE_TTL_MS
  });

  const challengeDesc = lang === 'tanglish'
    ? `${formatUserLink(user, guild)}, **${cleanDisplayName(targetGuild.name)}** mela \`!enuke\` trigger panna authorization venum.\nProceed panna **execution password** anuppunga, illa \`cancel\` nu reply pannunga.`
    : `${formatUserLink(user, guild)} initiated the Emergency Server Purge request on **${cleanDisplayName(targetGuild.name)}**.\nReply with your **Authorization Passcode** in chat to execute, or type \`cancel\` to stand down.`;

  const challengePayload = buildEnukeCv2Card('warn', 'Enuke Authorization Required', challengeDesc, [
    { name: 'Target Server', value: `**${cleanDisplayName(targetGuild.name)}** (\`${targetGuild.id}\`)`, inline: false },
    { name: 'Execution Mode', value: `\`Mode ${mode}\` (${modeLabel})`, inline: true },
    { name: 'Channel Target', value: `\`${channelCount}x #${channelName}\``, inline: true },
    { name: 'Security Gate', value: `${UPTIME_EMOJI} \`120s Window · 3 Attempts Max\``, inline: false }
  ]);

  if (!deferReplyToAi) {
    await message.reply(challengePayload).catch(() => null);
  }
  return {
    ok: true,
    pendingConfirmation: true,
    alreadyReplied: !deferReplyToAi,
    guildName: targetGuild.name,
    guildId: targetGuild.id,
    mode,
    summary: `Enuke authorization card dispatched for ${cleanDisplayName(targetGuild.name)} (Mode ${mode}).`,
    instructionForModel: 'Enuke authorization card has been sent to the user. NEVER mention or guess any password digits.'
  };
}

export async function handlePendingEnukeReply(message) {
  const key = `${message.channel?.id}:${message.author?.id}`;
  const challenge = pendingEnukeChallenges.get(key);
  if (!challenge) return false;

  const guild = message.guild;
  const user = message.author;

  if (Date.now() > challenge.expiresAt) {
    pendingEnukeChallenges.delete(key);
    const expiredDesc = challenge.lang === 'tanglish'
      ? `${formatUserLink(user, guild)}, \`!enuke\` authorization window (120s) mudinjiduchu — request automatically disarmed.`
      : `${formatUserLink(user, guild)}, the \`!enuke\` authorization window (120s) expired and has been automatically disarmed.`;
    await message.reply(buildEnukeCv2Card('danger', 'Enuke Window Expired', expiredDesc)).catch(() => null);
    return true;
  }

  if (!isBotOwnerSync(user.id) || !canBotOwnerEnuke(user.id)) {
    pendingEnukeChallenges.delete(key);
    return false;
  }

  const raw = String(message.content || '').trim();
  if (/^(?:cancel|abort|stop|no|nope|vendam|vena)\b/i.test(raw)) {
    pendingEnukeChallenges.delete(key);
    const abortDesc = challenge.lang === 'tanglish'
      ? `Armed \`!enuke\` challenge **${cleanDisplayName(challenge.guildName)}** (\`${challenge.guildId}\`) kaga ${formatUserLink(user, guild)} cancel pannitanga.`
      : `Armed \`!enuke\` sequence for **${cleanDisplayName(challenge.guildName)}** (\`${challenge.guildId}\`) was manually aborted by ${formatUserLink(user, guild)}.`;
    await message.reply(buildEnukeCv2Card('danger', 'Enuke Sequence Aborted', abortDesc, [
      { name: 'Target Server', value: `\`${challenge.guildId}\``, inline: true },
      { name: 'Final Status', value: '`Disarmed Safely`', inline: true }
    ])).catch(() => null);
    return true;
  }

  const tokens = raw.split(/\s+/).filter(Boolean);
  const matchedPass = tokens.includes(ENUKE_CHAT_PASSCODE) || raw === ENUKE_CHAT_PASSCODE;

  if (!matchedPass) {
    challenge.attempts += 1;
    if (challenge.attempts >= 3) {
      pendingEnukeChallenges.delete(key);
      const lockoutDesc = challenge.lang === 'tanglish'
        ? `3 thadava thappana password enter aachhu — security kaga \`!enuke\` challenge lock panni cancel panniten.`
        : `3 failed passcode attempts detected — \`!enuke\` challenge locked and terminated for safety.`;
      await message.reply(buildEnukeCv2Card('danger', 'Enuke Challenge Terminated', lockoutDesc, [
        { name: 'Attempts Used', value: '`3 / 3 Failed`', inline: true },
        { name: 'Final Status', value: '`Aborted`', inline: true }
      ])).catch(() => null);
    } else {
      const remaining = 3 - challenge.attempts;
      const retryDesc = challenge.lang === 'tanglish'
        ? `${formatUserLink(user, guild)}, password match aagala. Sariyana passcode anuppunga illa \`cancel\` sollunga.`
        : `${formatUserLink(user, guild)}, authorization passcode rejected. Enter the valid passcode to proceed or type \`cancel\` to abort.`;
      await message.reply(buildEnukeCv2Card('warn', 'Invalid Enuke Passcode', retryDesc, [
        { name: 'Remaining Attempts', value: `\`${remaining} / 3\``, inline: true },
        { name: 'Target Mode', value: `\`Mode ${challenge.mode}\``, inline: true }
      ])).catch(() => null);
    }
    return true;
  }

  pendingEnukeChallenges.delete(key);

  const targetGuild = message.client?.guilds?.cache?.get(challenge.guildId) || guild;
  if (!targetGuild || HOME_SERVERS.includes(targetGuild.id)) {
    await message.reply(buildEnukeCv2Card('danger', 'Target Guild Protected', 'Target server is unavailable or shielded under Home Server Protection.')).catch(() => null);
    return true;
  }

  const launchDesc = challenge.lang === 'tanglish'
    ? `${formatUserLink(user, guild)} passcode verify aayiduchu. **${cleanDisplayName(targetGuild.name)}** mela \`!enuke\` **Mode ${challenge.mode}** launch panren...`
    : `${formatUserLink(user, guild)} authenticated. Engaging \`!enuke\` **Mode ${challenge.mode}** pipeline on **${cleanDisplayName(targetGuild.name)}**...`;

  await message.reply(buildEnukeCv2Card('success', 'Passcode Verified — Launching Enuke', launchDesc, [
    { name: 'Target Server', value: `**${cleanDisplayName(targetGuild.name)}** (\`${targetGuild.id}\`)`, inline: true },
    { name: 'Execution Mode', value: `\`Mode ${challenge.mode}\` (${challenge.modeLabel || 'Execute'})`, inline: true },
    { name: 'Channel Scope', value: `\`${challenge.channelCount}x #${challenge.channelName}\``, inline: true }
  ])).catch(() => null);

  try {
    const results = await executeNuke(targetGuild, user, challenge.mode, challenge.channelCount, challenge.channelName, {
      customMessage: challenge.customMessage,
      serverName: challenge.serverName,
      mentionEveryone: challenge.mentionEveryone
    });
    const sec = ((results.durationMs || 0) / 1000).toFixed(2);
    const doneDesc = challenge.lang === 'tanglish'
      ? `**${cleanDisplayName(targetGuild.name)}** (\`${targetGuild.id}\`) mela purge execution \`${sec}s\` la complete aachhu.`
      : `Protocol execution finalized on **${cleanDisplayName(targetGuild.name)}** (\`${targetGuild.id}\`) in \`${sec}s\`.`;
    await message.channel.send(buildEnukeCv2Card('success', 'Enuke Sequence Complete', doneDesc, [
      { name: 'Channels Purged', value: `\`${results.channelsDeleted || 0}\``, inline: true },
      { name: 'Roles Purged', value: `\`${results.rolesDeleted || 0}\``, inline: true },
      { name: 'Channels Spawned', value: `\`${results.channelsCreated || 0}\``, inline: true },
      { name: 'Members Hit', value: `\`${results.membersBanned || 0}\``, inline: true },
      { name: 'Duration', value: `\`${sec}s\``, inline: true },
      { name: 'Executor', value: formatUserLink(user, guild), inline: true }
    ])).catch(() => null);
  } catch (err) {
    await message.channel.send(buildEnukeCv2Card('danger', 'Enuke Execution Failed', `Error encountered during execution: \`${err?.message || 'Unknown error'}\``)).catch(() => null);
  }
  return true;
}

// ====================================================================
// HANDLERS PER TOOL CATEGORY (STRICT CLEARANCE ENFORCED FIRST!)
// ====================================================================

async function execVoiceControl(args, { message, guild, member, user }) {
  const action = String(args.action || '').trim();

  if (action === 'inspect_vcs') {
    const voiceChans = Array.from(guild.channels?.cache?.values?.() || [])
      .filter(c => c && (c.isVoiceBased?.() || c.type === ChannelType.GuildVoice || c.type === ChannelType.GuildStageVoice));
    const occupied = [];
    const emptyVcs = [];
    for (const vc of voiceChans) {
      const mbrs = Array.from(vc.members?.values?.() || []);
      if (mbrs.length > 0) {
        occupied.push({
          name: vc.name,
          id: vc.id,
          count: mbrs.length,
          members: mbrs.map(m => {
            const prev = getMemberPreviousVc(guild.id, m.id, { currentVcId: vc.id });
            return {
              name: cleanDisplayName(m.displayName || m.user?.username),
              username: m.user?.username,
              id: m.id,
              isBot: Boolean(m.user?.bot),
              ...(prev ? { previousVc: prev.vcName } : {})
            };
          })
        });
      } else {
        emptyVcs.push({ name: vc.name, id: vc.id });
      }
    }
    return {
      ok: true,
      action: 'inspect_vcs',
      occupiedVoiceChannels: occupied,
      emptyVoiceChannels: emptyVcs.slice(0, 15),
      recentMoves: getGuildRecentVoiceMovesSummary(guild, 8)
    };
  }

  const clearanceCmd = ['vc_lock', 'vc_unlock'].includes(action) ? 'vclock' : 'massmove';
  const clearance = checkCommandClearance(clearanceCmd, user.id, guild);
  if (!clearance.allowed) return denyClearance(clearance.requiredClearance, clearance.reason);

  const isRoot = isBotOwnerSync(user.id) || guild.ownerId === user.id;
  const srcVc = args.sourceVcIdOrName
    ? await resolveVoiceChannelEntity(guild, args.sourceVcIdOrName)
    : (action === 'restore_previous_vcs' ? null : (member?.voice?.channel || await resolveVoiceChannelEntity(guild, '')));
  const destVc = args.destVcIdOrName ? await resolveVoiceChannelEntity(guild, args.destVcIdOrName) : null;
  const filterOriginVc = args.filterOriginalVcIdOrName
    ? await resolveVoiceChannelEntity(guild, args.filterOriginalVcIdOrName)
    : null;

  if (action === 'restore_previous_vcs') {
    const rawTarget = String(args.targetUserIdOrName || '').trim();
    const isBulkKeyword = !rawTarget || /^(?:all|everyone|everybody|members|them|ella|ellarum|ellame|both)$/i.test(rawTarget);
    const selectiveOrigin = filterOriginVc || destVc || null;

    // Case 1: Pull back a specific named user
    if (!isBulkKeyword) {
      const target = await resolveMemberEntity(guild, rawTarget, message, { preferVoiceConnected: true });
      if (!target) return { ok: false, error: `Could not find member "${rawTarget}".` };
      if (!target.voice?.channel) {
        return { ok: false, error: `${cleanDisplayName(target.displayName)} is not currently connected to any voice channel.` };
      }
      if (target.id !== user.id && isProtectedFromExtraVoiceControl(guild, user.id, target.id, 'move_user')) {
        return denyClearance('Higher Ownership', `${cleanDisplayName(target.displayName)} holds higher or equal ownership protection.`);
      }
      if (target.id !== user.id && !isRoot && db.isMoveProtected(guild.id, target.id)) {
        return { ok: false, denied: true, error: `${cleanDisplayName(target.displayName)} is protected by Move Protect.` };
      }
      const prevInfo = getMemberPreviousVc(guild.id, target.id, {
        currentVcId: target.voice.channelId,
        filterFromVcId: selectiveOrigin?.id || null
      });
      if (!prevInfo?.vcId) {
        return {
          ok: false,
          moved: 0,
          error: `No previous VC history found for ${cleanDisplayName(target.displayName)}${selectiveOrigin ? ` from ${selectiveOrigin.name}` : ''}.`
        };
      }
      const targetVc = guild.channels.cache.get(prevInfo.vcId) || await guild.channels.fetch(prevInfo.vcId).catch(() => null);
      if (!targetVc) return { ok: false, moved: 0, error: `Previous VC "${prevInfo.vcName}" no longer exists.` };
      const oldVcName = target.voice.channel.name;
      recordVoiceTransition(guild.id, target.id, target.voice.channel, targetVc);
      await target.voice.setChannel(targetVc, `AI VC Pull Back by ${user.tag}`);
      return {
        ok: true,
        action,
        moved: 1,
        target: cleanDisplayName(target.displayName),
        from: oldVcName,
        to: targetVc.name
      };
    }

    // Case 2: Bulk restore from specific VC (or across all VCs when empty/omitted with origin filter)
    let candidatePool = [];
    if (srcVc) {
      candidatePool = Array.from(srcVc.members.values());
    }
    if (candidatePool.length === 0) {
      if (srcVc && !selectiveOrigin) {
        return {
          ok: false,
          moved: 0,
          error: `${srcVc.name} is empty right now (0 members connected), so there is no one to move back.`
        };
      }
      const allVoice = Array.from(guild.channels?.cache?.values?.() || [])
        .filter(c => c && (c.isVoiceBased?.() || c.type === ChannelType.GuildVoice || c.type === ChannelType.GuildStageVoice));
      for (const vc of allVoice) {
        for (const m of vc.members.values()) {
          if (selectiveOrigin && vc.id === selectiveOrigin.id) continue;
          candidatePool.push(m);
        }
      }
    }

    if (candidatePool.length === 0) {
      return { ok: false, moved: 0, error: 'No connected members found in voice channels to restore.' };
    }

    let moved = 0;
    let skipped = 0;
    let noHistory = 0;
    let failed = 0;
    const perRoomMoves = {};

    for (const m of candidatePool) {
      if (!isRoot && (db.isMoveProtected(guild.id, m.id) || isProtectedFromExtraVoiceControl(guild, user.id, m.id, 'move_all'))) {
        skipped++;
        continue;
      }
      if (!isBotOwnerSync(user.id) && isBotOwnerSync(m.id)) {
        skipped++;
        continue;
      }
      const prevInfo = getMemberPreviousVc(guild.id, m.id, {
        currentVcId: m.voice?.channelId || null,
        filterFromVcId: selectiveOrigin?.id || null
      });
      if (!prevInfo?.vcId) {
        noHistory++;
        continue;
      }
      const backVc = guild.channels.cache.get(prevInfo.vcId) || await guild.channels.fetch(prevInfo.vcId).catch(() => null);
      if (!backVc || backVc.id === m.voice?.channelId) {
        noHistory++;
        continue;
      }
      try {
        const curName = m.voice?.channel?.name || 'VC';
        recordVoiceTransition(guild.id, m.id, m.voice.channel, backVc);
        await m.voice.setChannel(backVc, `AI Restore Previous VC by ${user.tag}`);
        moved++;
        const key = `${curName} -> ${backVc.name}`;
        if (!perRoomMoves[key]) perRoomMoves[key] = [];
        perRoomMoves[key].push(cleanDisplayName(m.displayName || m.user?.username));
      } catch {
        failed++;
      }
    }

    if (moved === 0) {
      return {
        ok: false,
        action,
        moved: 0,
        noMatchingHistory: noHistory,
        skippedProtectedOrImmune: skipped,
        failed,
        error: selectiveOrigin
          ? `Found 0 currently connected members with recorded origin from ${selectiveOrigin.name}${srcVc && srcVc.members.size === 0 ? ` (${srcVc.name} is empty)` : ''}.`
          : `Could not restore any members (no previous VC origin recorded or all protected).`
      };
    }

    return {
      ok: true,
      action,
      moved,
      restoredBreakdown: perRoomMoves,
      skippedNoMatchingHistory: noHistory,
      skippedProtectedOrImmune: skipped,
      failed
    };
  }

  if (action === 'move_all') {
    if (!srcVc) return { ok: false, error: 'Source voice channel not found. Join a VC or specify the source VC.' };
    if (!destVc) return { ok: false, error: 'Destination voice channel not found.' };
    if (srcVc.id === destVc.id) return { ok: false, error: 'Source and destination VC are the same.' };

    const membersSnapshot = Array.from(srcVc.members.values());
    if (membersSnapshot.length === 0) {
      return {
        ok: false,
        action,
        from: srcVc.name,
        to: destVc.name,
        moved: 0,
        error: `${srcVc.name} is empty right now — there are 0 members in ${srcVc.name} to move.`
      };
    }

    let moved = 0;
    let skipped = 0;
    let failed = 0;
    const movedNames = [];
    const batchEntries = [];

    for (const m of membersSnapshot) {
      if (!isRoot && (db.isMoveProtected(guild.id, m.id) || isProtectedFromExtraVoiceControl(guild, user.id, m.id, 'move_all'))) {
        skipped++;
        continue;
      }
      if (!isBotOwnerSync(user.id) && isBotOwnerSync(m.id)) {
        skipped++;
        continue;
      }
      try {
        recordVoiceTransition(guild.id, m.id, srcVc, destVc);
        await m.voice.setChannel(destVc, `AI VC Mass Move by ${user.tag}`);
        moved++;
        movedNames.push(cleanDisplayName(m.displayName || m.user?.username));
        batchEntries.push({ userId: m.id, fromVcId: srcVc.id, fromVcName: srcVc.name });
      } catch {
        failed++;
      }
    }

    if (batchEntries.length > 0) {
      recordMassMoveBatch(guild.id, destVc, batchEntries);
    }

    if (moved === 0) {
      return {
        ok: false,
        action,
        from: srcVc.name,
        to: destVc.name,
        moved: 0,
        skippedProtectedOrImmune: skipped,
        failed,
        error: `Moved 0 members from ${srcVc.name} to ${destVc.name} (protected/immune: ${skipped}, failed: ${failed}).`
      };
    }

    return { ok: true, action, from: srcVc.name, to: destVc.name, moved, movedMembers: movedNames, skippedProtectedOrImmune: skipped, failed };
  }

  if (['mute_all', 'unmute_all', 'deafen_all', 'undeafen_all'].includes(action)) {
    const vc = srcVc || destVc || member?.voice?.channel;
    if (!vc) return { ok: false, error: 'Join a voice channel or tell me which VC name to control.' };
    const isMute = action.includes('mute');
    const enable = !action.includes('un');
    let count = 0;
    let skipped = 0;
    for (const m of vc.members.values()) {
      if (m.user?.bot) continue;
      if (enable && m.id === user.id) continue;
      if (enable && !isRoot && (db.isVcProtected(guild.id, m.id) || isProtectedFromExtraVoiceControl(guild, user.id, m.id))) {
        skipped++;
        continue;
      }
      try {
        if (isMute) await m.voice.setMute(enable, `AI Voice ${action} by ${user.tag}`);
        else await m.voice.setDeaf(enable, `AI Voice ${action} by ${user.tag}`);
        count++;
      } catch { /* ignore */ }
    }
    return { ok: true, action, vc: vc.name, count, skippedProtected: skipped };
  }

  if (['vc_lock', 'vc_unlock', 'vc_hide', 'vc_unhide'].includes(action)) {
    const vc = destVc || srcVc || member?.voice?.channel;
    if (!vc) return { ok: false, error: 'Specify a voice channel or join one first.' };
    const everyone = guild.roles.everyone;
    const permUpdate = {};
    if (action === 'vc_lock') permUpdate.Connect = false;
    if (action === 'vc_unlock') permUpdate.Connect = true;
    if (action === 'vc_hide') permUpdate.ViewChannel = false;
    if (action === 'vc_unhide') permUpdate.ViewChannel = true;
    await vc.permissionOverwrites.edit(everyone, permUpdate, { reason: `AI ${action} by ${user.tag}` });
    return { ok: true, action, vc: vc.name };
  }

  // Bot self-move / join VC request (e.g. "move athena/you to VC", "go to <VC>")
  const botId = guild.members?.me?.id || message.client?.user?.id;
  const qBotCheck = String(args.targetUserIdOrName || '').trim().toLowerCase();
  if (
    action === 'move_user' &&
    (['bot', 'you', 'yourself', 'athena', 'un', 'unna'].includes(qBotCheck) || (botId && qBotCheck.includes(botId)))
  ) {
    if (!destVc) return { ok: false, error: 'Destination voice channel not found.' };
    const cfg = db.getGuildConfig(guild.id) || {};
    let homeVcUpdated = false;
    if (cfg.homeVcId && cfg.homeVcId !== destVc.id) {
      const homeClr = checkCommandClearance('sethomevc', user.id, guild);
      if (!homeClr.allowed) return denyClearance(homeClr.requiredClearance, homeClr.reason);
      // Update Home VC in DB BEFORE moving so voiceStateUpdate never snaps the bot back to the previous Home VC
      db.updateGuildConfig(guild.id, { homeVcId: destVc.id });
      db.saveCritical?.();
      homeVcUpdated = true;
    }
    const { connectToHomeVc } = await import('./voice.js');
    const connRes = await connectToHomeVc(guild, destVc.id, true).catch(err => ({ success: false, reason: err?.message }));
    const joined = guild.members?.me?.voice?.channelId === destVc.id || Boolean(connRes?.success);
    if (!joined) {
      return { ok: false, error: `Could not join ${destVc.name}: ${connRes?.reason || 'missing Connect permission or voice timeout'}.` };
    }
    return { ok: true, action: 'move_bot', to: destVc.name, id: destVc.id, homeVcUpdated };
  }

  // Single user VC control
  const target = await resolveMemberEntity(guild, args.targetUserIdOrName, message, { preferVoiceConnected: true });
  if (!target) return { ok: false, error: 'Could not find that member or bot in the server.' };
  if (!target.voice?.channel) {
    return {
      ok: false,
      error: target.id === user.id
        ? 'You are not connected to any voice channel right now — join a VC first so I can control or move you.'
        : `${cleanDisplayName(target.displayName)} is not currently connected to any voice channel.`
    };
  }

  const isSelfAction = target.id === user.id;
  const isSelfBenignVc = isSelfAction && ['move_user', 'unmute_user', 'undeafen_user'].includes(action);

  if (!isSelfBenignVc && ['mute_user', 'deafen_user', 'move_user', 'vc_kick'].includes(action)) {
    if (isProtectedFromExtraVoiceControl(guild, user.id, target.id, action)) {
      return denyClearance('Higher Ownership', `${cleanDisplayName(target.displayName)} holds higher or equal ownership protection.`);
    }
    if (member && !isRoot && !canModerate(member, target)) {
      return denyClearance('Higher Role / Ownership', `Cannot moderate ${cleanDisplayName(target.displayName)} due to hierarchy.`);
    }
  }

  if (!isSelfBenignVc && (action === 'mute_user' || action === 'deafen_user' || action === 'vc_kick') && !isRoot && db.isVcProtected(guild.id, target.id)) {
    return { ok: false, denied: true, error: `${cleanDisplayName(target.displayName)} is protected by VC Protect (Server Owner / Bot Owner required to bypass).` };
  }
  if (!isSelfBenignVc && (action === 'move_user' || action === 'vc_kick') && !isRoot && db.isMoveProtected(guild.id, target.id)) {
    return { ok: false, denied: true, error: `${cleanDisplayName(target.displayName)} is protected by Move Protect (Server Owner / Bot Owner required to bypass).` };
  }

  if (action === 'move_user') {
    if (!destVc) return { ok: false, error: 'Destination voice channel not found.' };
    const fromName = target.voice.channel.name;
    recordVoiceTransition(guild.id, target.id, target.voice.channel, destVc);
    await target.voice.setChannel(destVc, `AI VC Move by ${user.tag}`);
    return { ok: true, action, target: cleanDisplayName(target.displayName), from: fromName, to: destVc.name };
  }
  if (action === 'vc_kick') {
    const prevName = target.voice.channel.name;
    await target.voice.disconnect(`AI VC Kick by ${user.tag}`);
    return { ok: true, action, target: cleanDisplayName(target.displayName), from: prevName };
  }
  if (action === 'mute_user' || action === 'unmute_user') {
    await target.voice.setMute(action === 'mute_user', `AI ${action} by ${user.tag}`);
    return { ok: true, action, target: cleanDisplayName(target.displayName) };
  }
  if (action === 'deafen_user' || action === 'undeafen_user') {
    await target.voice.setDeaf(action === 'deafen_user', `AI ${action} by ${user.tag}`);
    return { ok: true, action, target: cleanDisplayName(target.displayName) };
  }

  return { ok: false, error: `Unknown voice action: ${action}` };
}

async function execModerateMember(args, { message, guild, channel, member, user, client }) {
  const action = String(args.action || '').trim();

  if (action === 'purge') {
    const clr = checkCommandClearance('purge', user.id, guild);
    if (!clr.allowed) return denyClearance(clr.requiredClearance, clr.reason);
    const amount = Math.min(100, Math.max(1, Number.parseInt(args.purgeAmount, 10) || 10));
    const fetched = await channel.messages.fetch({ limit: Math.min(100, amount + 1) });
    const deletable = Array.from(fetched.values()).filter(m => m.id !== message.id).slice(0, amount);
    const deleted = await channel.bulkDelete(deletable, true).catch(() => null);
    return { ok: true, action, deletedCount: deleted?.size || 0, channel: `#${channel.name}` };
  }

  if (action === 'unban') {
    const clr = checkCommandClearance('unban', user.id, guild);
    if (!clr.allowed) return denyClearance(clr.requiredClearance, clr.reason);
    const uid = cleanSnowflake(args.targetUserIdOrName);
    if (!uid) return { ok: false, error: 'Please provide a valid banned user ID.' };
    trackSelfUnban(guild.id, uid);
    try {
      await guild.members.unban(uid, args.reason || `AI unban by ${user.tag}`);
    } catch (err) {
      clearSelfUnban(guild.id, uid);
      throw err;
    }
    return { ok: true, action, targetId: uid };
  }

  if (action === 'quarantine' || action === 'unquarantine') {
    if (!isQuarantineStaffAuthorized(guild, member || user)) {
      return denyClearance('Server Owner / Extra Owner / Quarantine Staff', 'You are not authorized to quarantine or release members.');
    }
    const target = await resolveMemberEntity(guild, args.targetUserIdOrName, message);
    if (!target) return { ok: false, error: 'Target member not found.' };
    const reason = String(args.reason || 'AI Moderation Action').trim();
    if (action === 'quarantine') {
      if (isBotOwnerSync(target.id)) {
        return denyClearance('Root Immunity', `${cleanDisplayName(target.displayName)} is the Bot Owner and has permanent immunity to quarantine.`);
      }
      if (guild.ownerId === target.id) {
        return denyClearance('Server Owner Immunity', `${cleanDisplayName(target.displayName)} is the Server Owner and cannot be quarantined.`);
      }
      if (!isBotOwnerSync(user.id) && guild.ownerId !== user.id && isExtraOwner(guild.id, target.id)) {
        return denyClearance('Extra Owner Immunity', `${cleanDisplayName(target.displayName)} is an Extra Owner and is immune to quarantine.`);
      }
      const ms = parseDuration(args.duration || '5m') || 5 * 60 * 1000;
      const res = await executeQuarantine(guild, target, member, reason, ms, client);
      if (!res?.success) {
        const embedDesc = res?.embed?.components?.[0]?.components?.find?.(c => typeof c.content === 'string')?.content
          || res?.embed?.embeds?.[0]?.description
          || '';
        return { ok: false, error: res?.message || embedDesc.replace(/<[^>]+>/g, '').trim() || 'Quarantine failed.' };
      }
      return { ok: true, action, target: cleanDisplayName(target.displayName), duration: args.duration || '5m', reason };
    } else {
      const res = await executeUnquarantine(guild, target, member, reason);
      if (!res?.success) return { ok: false, error: res?.message || 'Member could not be unquarantined.' };
      return { ok: true, action, target: cleanDisplayName(target.displayName), reason };
    }
  }

  const clr = checkCommandClearance(action, user.id, guild);
  if (!clr.allowed) return denyClearance(clr.requiredClearance, clr.reason);

  const target = await resolveMemberEntity(guild, args.targetUserIdOrName, message);
  if (!target) return { ok: false, error: 'Could not find that member.' };
  const immuneReason = isTargetImmuneToActor(guild, member, target);
  if (immuneReason) return denyClearance('Hierarchy / Immunity', immuneReason);

  const reason = String(args.reason || `AI ${action} by ${user.tag}`).trim();

  if (action === 'timeout') {
    const durStr = String(args.duration || '10m').trim();
    const ms = parseDuration(durStr);
    if (!ms || ms < 10_000 || ms > 2_419_200_000) {
      return { ok: false, error: 'Invalid duration (use between 10s and 28d, e.g. 10m, 1h).' };
    }
    const isBotOrAdmin = target.user?.bot || target.permissions?.has?.(PermissionFlagsBits.Administrator);
    if (isBotOrAdmin) {
      const qRes = await executeQuarantine(guild, target, member, `[Timeout Isolation] ${reason}`, ms, client);
      if (!qRes?.success) return { ok: false, error: qRes?.message || 'Timeout isolation failed.' };
      return { ok: true, action: 'timeout_isolation', target: cleanDisplayName(target.displayName), duration: durStr, reason };
    }
    await target.timeout(ms, `${reason} - by ${user.tag}`);
    return { ok: true, action, target: cleanDisplayName(target.displayName), duration: durStr, reason };
  }

  if (action === 'untimeout') {
    await target.timeout(null, `${reason} - by ${user.tag}`);
    return { ok: true, action, target: cleanDisplayName(target.displayName) };
  }

  if (action === 'warn') {
    const warnings = db.addWarning(guild.id, target.id, user.id, reason);
    return { ok: true, action, target: cleanDisplayName(target.displayName), totalWarnings: Array.isArray(warnings) ? warnings.length : undefined, reason };
  }

  if (action === 'kick') {
    if (!target.kickable) return { ok: false, error: `I cannot kick ${cleanDisplayName(target.displayName)} because of role hierarchy.` };
    await target.kick(`${reason} - by ${user.tag}`);
    return { ok: true, action, target: cleanDisplayName(target.displayName), reason };
  }

  if (action === 'ban') {
    if (!target.bannable) return { ok: false, error: `I cannot ban ${cleanDisplayName(target.displayName)} because of role hierarchy.` };
    trackSelfBan(guild.id, target.id);
    try {
      await target.ban({ reason: `${reason} - by ${user.tag}` });
    } catch (err) {
      clearSelfBan(guild.id, target.id);
      throw err;
    }
    return { ok: true, action, target: cleanDisplayName(target.displayName), reason };
  }

  return { ok: false, error: `Unsupported moderation action: ${action}` };
}

async function execChannelManage(args, { message, guild, channel, user }) {
  const action = String(args.action || '').trim();
  const clr = checkCommandClearance(action === 'delete_channel' ? 'deletechannel' : action === 'sync_all_categories' ? 'syncall' : 'createchannel', user.id, guild);
  if (!clr.allowed) return denyClearance(clr.requiredClearance, clr.reason);

  if (action === 'sync_all_categories') {
    const filterCat = args.destCategoryIdOrName ? await resolveCategoryEntity(guild, args.destCategoryIdOrName) : null;
    const candidates = Array.from(guild.channels.cache.values()).filter(c => {
      if (!c?.parent) return false;
      if (filterCat && c.parentId !== filterCat.id) return false;
      return !c.permissionsLocked;
    });
    let synced = 0;
    let failed = 0;
    for (const c of candidates) {
      try {
        await c.lockPermissions();
        synced++;
      } catch {
        failed++;
      }
    }
    return {
      ok: true,
      action,
      categoryScope: filterCat ? filterCat.name : 'All Categories',
      synced,
      failed
    };
  }

  if (action === 'sync_channel') {
    const ch = args.targetChannelIdOrName ? await resolveChannelEntity(guild, args.targetChannelIdOrName) : channel;
    if (!ch) return { ok: false, error: 'Channel not found.' };
    if (!ch.parent) return { ok: false, error: `#${ch.name} is not inside a category.` };
    await ch.lockPermissions();
    return { ok: true, action, channel: `#${ch.name}`, category: ch.parent.name };
  }

  if (action === 'set_all_channels_permissions' || action === 'set_channel_permissions') {
    const permNames = parsePermissionFlagsList(args.permissionNames);
    if (permNames.length === 0) {
      return { ok: false, error: 'Specify valid Discord permission names (e.g. SendMessages, ViewChannel, Connect, Speak, AttachFiles).' };
    }
    const targetObj = args.targetRoleOrMemberIdOrName
      ? (resolveRoleEntity(guild, args.targetRoleOrMemberIdOrName) || await resolveMemberEntity(guild, args.targetRoleOrMemberIdOrName, message))
      : guild.roles.everyone;
    if (!targetObj) return { ok: false, error: 'Target role or member not found.' };

    const state = args.permissionState === 'allow' ? true : args.permissionState === 'reset' ? null : false;
    const permPatch = Object.fromEntries(permNames.map(p => [p, state]));

    if (action === 'set_channel_permissions') {
      const ch = args.targetChannelIdOrName ? await resolveChannelEntity(guild, args.targetChannelIdOrName) : channel;
      if (!ch) return { ok: false, error: 'Channel not found.' };
      await ch.permissionOverwrites.edit(targetObj, permPatch, { reason: `AI Perm Update by ${user.tag}` });
      return { ok: true, action, channel: `#${ch.name}`, target: targetObj.name || cleanDisplayName(targetObj.displayName), permissions: permNames, state: args.permissionState || 'deny' };
    }

    const filterCat = args.destCategoryIdOrName ? await resolveCategoryEntity(guild, args.destCategoryIdOrName) : null;
    const typeFilter = args.channelTypeFilter || 'all';
    const targets = Array.from(guild.channels.cache.values()).filter(c => {
      if (!c?.permissionOverwrites) return false;
      if (filterCat && c.parentId !== filterCat.id && c.id !== filterCat.id) return false;
      if (typeFilter === 'voice') return c.isVoiceBased?.() || c.type === ChannelType.GuildVoice || c.type === ChannelType.GuildStageVoice;
      if (typeFilter === 'category') return c.type === ChannelType.GuildCategory;
      if (typeFilter === 'text') return c.type === ChannelType.GuildText || c.type === ChannelType.GuildAnnouncement;
      return true;
    });

    let updated = 0;
    let failed = 0;
    for (const c of targets) {
      try {
        await c.permissionOverwrites.edit(targetObj, permPatch, { reason: `AI Mass Perm Update by ${user.tag}` });
        updated++;
      } catch {
        failed++;
      }
    }
    return {
      ok: true,
      action,
      target: targetObj.name || cleanDisplayName(targetObj.displayName),
      permissions: permNames,
      state: args.permissionState || 'deny',
      updated,
      failed
    };
  }

  if (action === 'create_text_channel' || action === 'create_voice_channel' || action === 'create_category') {
    const rawName = String(args.channelName || '').trim();
    if (!rawName) return { ok: false, error: 'Provide a name for the new channel.' };
    const type = action === 'create_category' ? ChannelType.GuildCategory : action === 'create_voice_channel' ? ChannelType.GuildVoice : ChannelType.GuildText;
    const cleanName = type === ChannelType.GuildText ? rawName.toLowerCase().replace(/[^a-z0-9-_]/g, '-').slice(0, 95) : rawName.slice(0, 95);
    const parent = args.destCategoryIdOrName ? await resolveCategoryEntity(guild, args.destCategoryIdOrName) : null;
    markPendingSelfCreate(guild.id, 'channel', cleanName);
    const created = await guild.channels.create({
      name: cleanName,
      type,
      parent: type === ChannelType.GuildCategory ? undefined : parent?.id,
      reason: `AI Created by ${user.tag}`
    });
    return { ok: true, action, name: created.name, id: created.id, category: parent?.name || null };
  }

  if (action === 'delete_channel') {
    const targetCh = await resolveChannelEntity(guild, args.targetChannelIdOrName);
    if (!targetCh) return { ok: false, error: 'Channel to delete not found.' };
    const name = targetCh.name;
    const id = targetCh.id;
    await targetCh.delete(`AI Deleted by ${user.tag}`);
    return { ok: true, action, deletedName: name, deletedId: id, deletedCurrentChannel: id === channel.id };
  }

  if (action === 'delete_category') {
    const cat = await resolveCategoryEntity(guild, args.targetChannelIdOrName || args.destCategoryIdOrName);
    if (!cat) return { ok: false, error: 'Category not found.' };
    const name = cat.name;
    const children = guild.channels.cache.filter(c => c.parentId === cat.id);
    for (const [, ch] of children) {
      await ch.setParent(null, { reason: `AI Category unlink by ${user.tag}` }).catch(() => null);
    }
    await cat.delete(`AI Category Deleted by ${user.tag}`);
    return { ok: true, action, deletedCategory: name, preservedChildren: children.size };
  }

  const ch = args.targetChannelIdOrName ? await resolveChannelEntity(guild, args.targetChannelIdOrName) : channel;
  if (!ch) return { ok: false, error: 'Target channel not found.' };

  if (action === 'rename_channel') {
    const newName = String(args.channelName || '').trim().slice(0, 95);
    if (!newName) return { ok: false, error: 'New channel name required.' };
    const oldName = ch.name;
    await ch.setName(newName, `AI Rename by ${user.tag}`);
    return { ok: true, action, oldName, newName: ch.name };
  }

  if (action === 'set_slowmode') {
    const secs = Math.min(21600, Math.max(0, Number.parseInt(args.slowmodeSeconds, 10) || 0));
    await ch.setRateLimitPerUser(secs, `AI Slowmode by ${user.tag}`);
    return { ok: true, action, channel: `#${ch.name}`, seconds: secs };
  }

  if (action === 'move_channel_to_category') {
    const cat = await resolveCategoryEntity(guild, args.destCategoryIdOrName);
    if (!cat) return { ok: false, error: 'Destination category not found.' };
    await ch.setParent(cat.id, { reason: `AI Move to category by ${user.tag}` });
    return { ok: true, action, channel: `#${ch.name}`, category: cat.name };
  }

  if (['lock_channel', 'unlock_channel', 'hide_channel', 'unhide_channel'].includes(action)) {
    const everyone = guild.roles.everyone;
    const patch = {};
    if (action === 'lock_channel') patch.SendMessages = false;
    if (action === 'unlock_channel') patch.SendMessages = true;
    if (action === 'hide_channel') patch.ViewChannel = false;
    if (action === 'unhide_channel') patch.ViewChannel = true;
    await ch.permissionOverwrites.edit(everyone, patch, { reason: `AI ${action} by ${user.tag}` });
    return { ok: true, action, channel: `#${ch.name}` };
  }

  return { ok: false, error: `Unknown channel action: ${action}` };
}

async function execRoleManage(args, { message, guild, member, user }) {
  const action = String(args.action || '').trim();
  const clr = checkCommandClearance('role', user.id, guild);
  if (!clr.allowed) return denyClearance(clr.requiredClearance, clr.reason);

  if (action === 'create_role') {
    const name = String(args.roleName || '').trim().slice(0, 95);
    if (!name) return { ok: false, error: 'Role name required.' };
    markPendingSelfCreate(guild.id, 'role', name);
    const created = await guild.roles.create({
      name,
      color: /^#?[0-9a-f]{6}$/i.test(args.colorHex || '') ? args.colorHex : undefined,
      reason: `AI Created Role by ${user.tag}`
    });
    return { ok: true, action, roleName: created.name, roleId: created.id };
  }

  const role = resolveRoleEntity(guild, args.targetRoleIdOrName);
  if (!role || role.id === guild.id) return { ok: false, error: 'Target role not found.' };

  const botMaxPos = guild.members.me?.roles?.highest?.position ?? 0;
  if (role.position >= botMaxPos) {
    return { ok: false, error: `Cannot modify role "@${role.name}" because it sits at or above my highest role.` };
  }
  const isRoot = isBotOwnerSync(user.id) || guild.ownerId === user.id;
  if (!isRoot && role.position >= (member?.roles?.highest?.position ?? 0)) {
    return denyClearance('Higher Role / Ownership', `Role "@${role.name}" sits at or above your highest role.`);
  }

  if (action === 'delete_role') {
    const rName = role.name;
    await role.delete(`AI Deleted Role by ${user.tag}`);
    return { ok: true, action, deletedRole: rName };
  }

  const targetMember = await resolveMemberEntity(guild, args.targetUserIdOrName, message);
  if (!targetMember) return { ok: false, error: 'Target member not found.' };

  if (action === 'add_role') {
    await targetMember.roles.add(role, `AI Role Add by ${user.tag}`);
    return { ok: true, action, member: cleanDisplayName(targetMember.displayName), role: role.name };
  }
  if (action === 'remove_role') {
    await targetMember.roles.remove(role, `AI Role Remove by ${user.tag}`);
    return { ok: true, action, member: cleanDisplayName(targetMember.displayName), role: role.name };
  }

  return { ok: false, error: `Unknown role action: ${action}` };
}

async function execReactionRoleSetup(args, { message, guild, channel, user }) {
  const clr = checkCommandClearance('rrsetup', user.id, guild);
  if (!clr.allowed) return denyClearance(clr.requiredClearance, clr.reason);

  const mode = String(args.mode || 'create_menu');
  if (mode === 'launch_wizard' || !args.mappingsJson) {
    const rrCmd = rrCommands.find(c => c.name === 'rrsetup');
    if (!rrCmd?.executePrefix) return { ok: false, error: '!rrsetup command unavailable.' };
    rrCmd.executePrefix(message, []).catch(() => null);
    return {
      ok: true,
      action: 'launch_wizard',
      channel: `#${channel.name}`,
      alreadyReplied: true,
      instructionForModel: `Started interactive !rrsetup wizard in #${channel.name}. Do NOT mention any other channel name.`
    };
  }

  let parsed = [];
  try {
    parsed = JSON.parse(args.mappingsJson);
  } catch {
    return { ok: false, error: 'Invalid reaction role mappings JSON format.' };
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    return { ok: false, error: 'Provide at least one emoji-to-role mapping.' };
  }

  const targetChannel = args.channelIdOrName ? await resolveChannelEntity(guild, args.channelIdOrName) : channel;
  if (!targetChannel?.send) return { ok: false, error: 'Target text channel not found.' };

  const mappings = [];
  for (const item of parsed.slice(0, 20)) {
    const emojiStr = String(item.emoji || '').trim();
    const role = resolveRoleEntity(guild, item.role || item.roleId || item.roleName || '');
    if (!emojiStr || !role || role.id === guild.id) continue;
    const customMatch = emojiStr.match(/<a?:.+:(\d+)>/);
    const emojiIdOrName = customMatch ? customMatch[1] : emojiStr;
    mappings.push({ emojiStr, emojiIdOrName, roleId: role.id, roleName: role.name, desc: String(item.desc || item.description || '').trim() });
  }

  if (mappings.length === 0) {
    return { ok: false, error: 'Could not resolve any valid roles from your reaction role mappings.' };
  }

  const title = String(args.title || 'Reaction Roles').trim().slice(0, 200);
  let textContent = args.description ? `${String(args.description).trim()}\n\n` : '';
  for (const m of mappings) {
    textContent += m.desc ? `${m.emojiStr} | <@&${m.roleId}> **${m.desc}**\n\n` : `${m.emojiStr} | <@&${m.roleId}>\n\n`;
  }

  const cfg = db.getGuildConfig(guild.id) || {};
  const rrEmbed = new EmbedBuilder({
    title,
    description: textContent.trim(),
    color: cfg.accentColor || '#2b2d31',
    ...(args.imageUrl ? { image: { url: String(args.imageUrl) } } : {}),
    ...(args.footerText ? { footer: { text: String(args.footerText).slice(0, 120) } } : {})
  });

  const postedMsg = await targetChannel.send({ embeds: [rrEmbed] });
  const dbMappings = Object.fromEntries(mappings.map(m => [m.emojiIdOrName, m.roleId]));
  db.saveReactionRoleMenu(postedMsg.id, {
    guildId: guild.id,
    channelId: targetChannel.id,
    title,
    mappings: dbMappings
  });

  let reacted = 0;
  for (const m of mappings) {
    const okReact = await postedMsg.react(m.emojiIdOrName).catch(() => null);
    if (okReact) reacted++;
  }

  return {
    ok: true,
    action: 'create_menu',
    channel: `#${targetChannel.name}`,
    title,
    roleCount: mappings.length,
    reactedCount: reacted,
    messageId: postedMsg.id
  };
}

function resolveAntiNukeShieldKey(raw = '') {
  const compact = String(raw || '').toLowerCase().replace(/[^a-z]/g, '');
  if (!compact) return null;
  if (compact === 'all') return 'ALL';
  const exact = ALL_ANTINUKE_MODULE_KEYS.find(k => k.toLowerCase() === compact || k.toLowerCase() === `anti${compact}`);
  if (exact) return exact;
  return ALL_ANTINUKE_MODULE_KEYS.find(k => k.toLowerCase().includes(compact)) || null;
}

async function execServerConfig(args, { message, guild, member, user }) {
  const action = String(args.action || '').trim();
  const cmdMapName = action.startsWith('vcprotect_') ? 'vcprotect'
    : action.startsWith('moveprotect_') ? 'moveprotect'
    : action.startsWith('extraowner_') ? 'extraowner'
    : action.includes('homevc') ? 'sethomevc'
    : (action.includes('shield') || action.includes('antinuke')) ? 'security'
    : action.includes('lockdown') ? action
    : 'automod';

  const clr = checkCommandClearance(cmdMapName, user.id, guild);
  if (!clr.allowed) return denyClearance(clr.requiredClearance, clr.reason);

  if (action === 'enable_shield' || action === 'disable_shield') {
    const enabled = action === 'enable_shield';
    const rawShield = args.shieldName || args.value || '';
    const resolved = resolveAntiNukeShieldKey(rawShield);
    if (!resolved) {
      return {
        ok: false,
        error: `Unknown Anti-Nuke shield "${rawShield}". Valid shields include: ${ALL_ANTINUKE_MODULE_KEYS.slice(0, 12).join(', ')}, etc.`
      };
    }
    const cfg = db.getGuildConfig(guild.id) || {};
    const nextMods = { ...(cfg.antinukeModules || {}) };
    if (resolved === 'ALL') {
      for (const k of ALL_ANTINUKE_MODULE_KEYS) nextMods[k] = enabled;
    } else {
      nextMods[resolved] = enabled;
    }
    db.updateGuildConfig(guild.id, { antinukeModules: nextMods });
    db.saveCritical?.();
    const activeCount = ALL_ANTINUKE_MODULE_KEYS.filter(k => nextMods[k] !== false).length;
    return {
      ok: true,
      action,
      shield: resolved,
      enabled,
      activeShieldsCount: `${activeCount}/${ALL_ANTINUKE_MODULE_KEYS.length}`
    };
  }

  if (action === 'set_antinuke_punishment') {
    const p = String(args.value || '').toLowerCase().trim();
    if (!['ban', 'kick', 'strip', 'quarantine'].includes(p)) {
      return { ok: false, error: 'Valid punishments: ban, kick, strip, quarantine.' };
    }
    db.updateGuildConfig(guild.id, { antiNukePunishment: p });
    db.saveCritical?.();
    return { ok: true, action, punishment: p };
  }

  if (action === 'set_antinuke_threshold') {
    const n = Math.max(1, Math.min(20, Number.parseInt(args.value, 10) || 1));
    db.updateGuildConfig(guild.id, { antiNukeThreshold: n });
    db.saveCritical?.();
    return { ok: true, action, threshold: n };
  }

  if (action === 'set_homevc') {
    const vc = args.targetChannelOrVcIdOrName ? await resolveVoiceChannelEntity(guild, args.targetChannelOrVcIdOrName) : member?.voice?.channel;
    if (!vc) return { ok: false, error: 'Specify a valid voice channel name or ID, or join one first.' };
    const me = guild.members?.me;
    const vcPerms = me && typeof vc.permissionsFor === 'function' ? vc.permissionsFor(me) : null;
    if (vcPerms && (!vcPerms.has(PermissionFlagsBits.ViewChannel) || !vcPerms.has(PermissionFlagsBits.Connect))) {
      return { ok: false, error: `Missing ViewChannel or Connect permission in ${vc.name} (${vc.id}).` };
    }
    db.updateGuildConfig(guild.id, { homeVcId: vc.id });
    db.saveCritical?.();
    const { connectToHomeVc } = await import('./voice.js');
    const connRes = await connectToHomeVc(guild, vc.id, true).catch(err => ({ success: false, reason: err?.message }));
    const joinedVc = guild.members?.me?.voice?.channelId === vc.id || Boolean(connRes?.success);
    return {
      ok: true,
      action,
      homeVc: vc.name,
      id: vc.id,
      dbSaved: true,
      joinedVc,
      ...(connRes?.success === false ? { connectionNote: connRes.reason || 'Saved in DB, waiting to join VC.' } : {})
    };
  }

  if (action === 'unset_homevc') {
    db.updateGuildConfig(guild.id, { homeVcId: null });
    db.saveCritical?.();
    const { disconnectHomeVc } = await import('./voice.js');
    disconnectHomeVc(guild.id);
    return { ok: true, action, dbSaved: true };
  }

  if (action === 'antilink_on' || action === 'antilink_off') {
    const on = action.endsWith('_on');
    db.updateGuildConfig(guild.id, { antiLinkEnabled: on, allowAllLinks: !on });
    db.saveCritical?.();
    return { ok: true, action, enabled: on };
  }
  if (action === 'antiinvite_on' || action === 'antiinvite_off') {
    const on = action.endsWith('_on');
    db.updateGuildConfig(guild.id, { antiInviteEnabled: on, allowInvitesGlobally: !on });
    db.saveCritical?.();
    return { ok: true, action, enabled: on };
  }
  if (action === 'antispam_on' || action === 'antispam_off') {
    const on = action.endsWith('_on');
    db.updateGuildConfig(guild.id, { antiSpamEnabled: on });
    db.saveCritical?.();
    return { ok: true, action, enabled: on };
  }

  if (action === 'vcprotect_add' || action === 'vcprotect_remove' || action === 'moveprotect_add' || action === 'moveprotect_remove' || action === 'extraowner_add' || action === 'extraowner_remove') {
    const target = await resolveMemberEntity(guild, args.targetUserIdOrName, message);
    if (!target) return { ok: false, error: 'Target member not found.' };
    if (action === 'vcprotect_add') { db.addVcProtectedUser(guild.id, target.id); }
    if (action === 'vcprotect_remove') { db.removeVcProtectedUser(guild.id, target.id); }
    if (action === 'moveprotect_add') { db.addMoveProtectedUser(guild.id, target.id); }
    if (action === 'moveprotect_remove') { db.removeMoveProtectedUser(guild.id, target.id); }
    if (action === 'extraowner_add') { db.addExtraOwner(guild.id, target.id); }
    if (action === 'extraowner_remove') { db.removeExtraOwner(guild.id, target.id); }
    db.saveCritical?.();
    return { ok: true, action, target: cleanDisplayName(target.displayName), targetId: target.id };
  }

  if (action === 'lockdown' || action === 'unlockdown') {
    const { default: commandMap } = await import('../commands/loader.js');
    const cmd = commandMap.get(action);
    if (!cmd) return { ok: false, error: `${action} handler unavailable.` };
    return await execAthenaCommandBridge({ commandName: action, argsText: '' }, { message, guild, user });
  }

  return { ok: false, error: `Unknown config action: ${action}` };
}

async function execAthenaCommandBridge(args, { message, guild, user }) {
  const rawName = String(args.commandName || '').toLowerCase().trim().replace(/^[!/]/, '');
  if (!rawName) return { ok: false, error: 'Command name required.' };
  if (BLOCKED_PASS_THROUGH_COMMANDS.has(rawName)) {
    return { ok: false, denied: true, error: `Command "${rawName}" must run through dedicated confirmation flow (use request_enuke for enuke).` };
  }

  const { default: commandMap } = await import('../commands/loader.js');
  const cmd = commandMap.get(rawName);
  if (!cmd) return { ok: false, error: `Unknown Athena command: ${rawName}` };
  if (BLOCKED_PASS_THROUGH_COMMANDS.has(cmd.name)) {
    return { ok: false, denied: true, error: `Command "${cmd.name}" must run through dedicated confirmation flow.` };
  }

  const userMsgRaw = String(message.content || '').trim();
  const cmdCategory = String(cmd.category || '').toLowerCase();
  const asksWhichCommand = /\b(?:what(?:'s| is)?\s+(?:the\s+)?(?:cmd|command)|which\s+(?:cmd|command)|cmd\s+for|command\s+for|how\s+(?:do\s+i|to))\b/i.test(userMsgRaw);
  const explicitExecVerb = /\b(?:run|execute|open|launch|start|set|enable|disable|add|remove|delete|edit|replace|setup|test|reset|on|off|allow|deny|clear|toggle|move|mute|ban|kick|timeout|quarantine|lock|unlock|suppress|unsuppress|ignore|unignore|sticky|unsticky|whitelist|unwhitelist|nick|rename|pannu|podu|kudu|vaipu|maathu|maathunga|maathi|maathiru|azhi|azhichu|neekku|anuppu|anuppunga|vechidu|vachiru|potru|potturu|thooku|thudai)\b/i.test(userMsgRaw);

  const cmdNameLow = (cmd.name || rawName).toLowerCase();
  const BOT_KEYWORDS = new Set(['bot', 'athena', 'you', 'yourself']);
  const SELF_KEYWORDS = new Set(['me', 'myself', 'self', 'enaku', 'enakum', 'naan', 'na']);

  // Allow explicit love score / match / ship requests cleanly via !ship without bypassing other roleplay/fun blocks
  const explicitShipIntent = cmdNameLow === 'ship' && /\b(?:ship|love\s*score|lovecalc|match)\b/i.test(userMsgRaw);
  if (!explicitShipIntent && NON_AUTOMATABLE_AI_CATEGORIES.has(cmdCategory) && (/\?$/.test(userMsgRaw) || !userMsgRaw.toLowerCase().includes((cmd.name || rawName).toLowerCase()))) {
    return {
      ok: false,
      error: `Do not execute roleplay/fun command "${cmd.name}" unless explicitly asked by name — answer the user directly.`
    };
  }
  if (asksWhichCommand && !explicitExecVerb && !explicitShipIntent) {
    return {
      ok: false,
      error: `User is asking WHICH command to use — reply in plain text with the exact command syntax instead of executing "${cmd.name}".`
    };
  }

  const clr = checkCommandClearance(cmd.name || rawName, user.id, guild);
  if (!clr.allowed) return denyClearance(clr.requiredClearance, clr.reason);

  const rawArgStr = String(args.argsText || '').trim();
  // Preserve quoted arguments and split unquoted whitespace cleanly
  const argTokens = [];
  const tokenRe = /"([^"]+)"|'([^']+)'|(\S+)/g;
  for (const m of rawArgStr.matchAll(tokenRe)) {
    argTokens.push(m[1] ?? m[2] ?? m[3]);
  }

  // Populate synthetic Discord mention collections so prefix & slash commands work identically to raw Discord invocation
  const usersColl = new Collection(message.mentions?.users || []);
  const membersColl = new Collection(message.mentions?.members || []);
  const channelsColl = new Collection(message.mentions?.channels || []);
  const rolesColl = new Collection(message.mentions?.roles || []);

  const firstPassTokens = [];
  for (const tok of argTokens) {
    const lowTok = tok.toLowerCase();
    if (SELF_KEYWORDS.has(lowTok) && message.member) {
      usersColl.set(user.id, user);
      membersColl.set(user.id, message.member);
      firstPassTokens.push(`<@${user.id}>`);
      continue;
    }
    if (BOT_KEYWORDS.has(lowTok) && guild.members?.me) {
      const botMem = guild.members.me;
      if (botMem.user) usersColl.set(botMem.id, botMem.user);
      membersColl.set(botMem.id, botMem);
      firstPassTokens.push(`<@${botMem.id}>`);
      continue;
    }
    const idMatch = tok.match(/^<(@!?|#|@&)?(\d{15,22})>$/) || tok.match(/^(\d{15,22})$/);
    if (idMatch) {
      const id = idMatch[idMatch.length - 1];
      const ch = guild.channels?.cache?.get(id);
      const rl = guild.roles?.cache?.get(id);
      if (ch) channelsColl.set(ch.id, ch);
      else if (rl) rolesColl.set(rl.id, rl);
      else {
        const foreignCh = message.client?.channels?.cache?.get(id);
        if (foreignCh?.guild?.id && foreignCh.guild.id !== guild.id && !isBotOwnerSync(user.id)) {
          return denyClearance('Bot Owner', 'Cross-server channel targeting is strictly restricted to the Bot Owner.');
        }
        const mem = guild.members?.cache?.get(id) || await guild.members?.fetch?.(id).catch(() => null);
        if (mem) {
          membersColl.set(mem.id, mem);
          if (mem.user) usersColl.set(mem.id, mem.user);
        }
      }
      firstPassTokens.push(tok);
      continue;
    }
    if (tok.startsWith('#') && tok.length > 1) {
      const ch = await resolveChannelEntity(guild, tok.slice(1));
      if (ch) {
        channelsColl.set(ch.id, ch);
        firstPassTokens.push(`<#${ch.id}>`);
        continue;
      }
    }
    if (tok.startsWith('@') && tok.length > 1) {
      const mem = await resolveMemberEntity(guild, tok.slice(1), message);
      if (mem) {
        membersColl.set(mem.id, mem);
        if (mem.user) usersColl.set(mem.id, mem.user);
        firstPassTokens.push(`<@${mem.id}>`);
        continue;
      }
      const rl = resolveRoleEntity(guild, tok.slice(1));
      if (rl && rl.id !== guild.id) {
        rolesColl.set(rl.id, rl);
        firstPassTokens.push(`<@&${rl.id}>`);
        continue;
      }
    }
    firstPassTokens.push(tok);
  }

  // Contiguous multi-word phrase resolver for mixed commands (e.g. "setup Leaf Village Firewall", "add Verified Gamer", "give Lord Prince 500")
  const SUBCMD_STOPWORDS = new Set([
    'setup', 'add', 'remove', 'del', 'delete', 'set', 'unset', 'list', 'enable', 'disable',
    'on', 'off', 'panel', 'status', 'bind', 'test', 'refresh', 'config', 'allow', 'deny',
    'reset', 'clear', 'create', 'edit', 'info', 'toggle', 'punishment', 'disarm', 'arm',
    'channel', 'role', 'user', 'true', 'false'
  ]);
  const prefersChannel = /vc|channel|log|welcome|leave|sticky|ticket|verify|counting|rate|honeypot|starboard|suggest|stats|cammode|jtc|birthday|thread|news/i.test(cmdNameLow);
  const prefersRole = /role|autorole|rankreward|modrole|adminrole|staffrole/i.test(cmdNameLow);

  const normalizedTokens = [];
  for (let i = 0; i < firstPassTokens.length; i++) {
    const tok = firstPassTokens[i];
    if (/^\d{15,22}$|^<[#@]&?!?\d+>$/.test(tok) || SUBCMD_STOPWORDS.has(tok.toLowerCase()) || /^\d+$/.test(tok)) {
      normalizedTokens.push(tok);
      continue;
    }

    let replacedSpan = false;
    const maxWin = Math.min(4, firstPassTokens.length - i);
    for (let w = maxWin; w >= 1; w--) {
      const slice = firstPassTokens.slice(i, i + w);
      if (slice.some(t => /^\d{15,22}$|^<[#@]&?!?\d+>$/.test(t) || SUBCMD_STOPWORDS.has(t.toLowerCase()))) {
        continue;
      }
      if (w === 1 && /^\d+$/.test(slice[0])) continue;
      const phrase = slice.join(' ');
      if (phrase.length < 2) continue;

      if (prefersChannel) {
        const ch = await resolveChannelEntity(guild, phrase);
        if (ch && scoreNormalizedMatch(ch.name, phrase) >= 60) {
          channelsColl.set(ch.id, ch);
          normalizedTokens.push(cmd.executeSlash && !cmd.executePrefix ? `<#${ch.id}>` : (/vc/i.test(cmdNameLow) ? ch.id : `<#${ch.id}>`));
          i += w - 1;
          replacedSpan = true;
          break;
        }
      }
      if (prefersRole) {
        const rl = resolveRoleEntity(guild, phrase);
        if (rl && rl.id !== guild.id && scoreNormalizedMatch(rl.name, phrase) >= 60) {
          rolesColl.set(rl.id, rl);
          normalizedTokens.push(`<@&${rl.id}>`);
          i += w - 1;
          replacedSpan = true;
          break;
        }
      }
      const rlAny = !prefersChannel ? resolveRoleEntity(guild, phrase) : null;
      if (rlAny && rlAny.id !== guild.id && scoreNormalizedMatch(rlAny.name, phrase) >= 60) {
        rolesColl.set(rlAny.id, rlAny);
        normalizedTokens.push(`<@&${rlAny.id}>`);
        i += w - 1;
        replacedSpan = true;
        break;
      }
      const chAny = !prefersRole ? await resolveChannelEntity(guild, phrase) : null;
      if (chAny && scoreNormalizedMatch(chAny.name, phrase) >= 60) {
        channelsColl.set(chAny.id, chAny);
        normalizedTokens.push(`<#${chAny.id}>`);
        i += w - 1;
        replacedSpan = true;
        break;
      }
      const memAny = await resolveMemberEntity(guild, phrase, message);
      if (memAny && Math.max(scoreNormalizedMatch(memAny.displayName, phrase), scoreNormalizedMatch(memAny.user?.username, phrase)) >= 60) {
        membersColl.set(memAny.id, memAny);
        if (memAny.user) usersColl.set(memAny.id, memAny.user);
        normalizedTokens.push(`<@${memAny.id}>`);
        i += w - 1;
        replacedSpan = true;
        break;
      }
    }
    if (!replacedSpan) {
      normalizedTokens.push(tok);
    }
  }

  const captured = [];
  let dispatchedRichUi = false;
  const extractSummary = (payload) => {
    if (typeof payload === 'string') return payload;
    if (payload?.content) return payload.content;
    if (Array.isArray(payload?.components)) {
      const txt = JSON.stringify(payload.components).match(/"content":"([^"]+)"/g) || [];
      if (txt.length) return txt.map(s => s.slice(11, -1)).join(' | ');
    }
    if (Array.isArray(payload?.embeds) && payload.embeds[0]) {
      const e = payload.embeds[0].data || payload.embeds[0];
      return [e.title, e.description].filter(Boolean).join(': ');
    }
    return '';
  };

  const realChannelSend = typeof message.channel?.send === 'function' ? message.channel.send.bind(message.channel) : null;

  const handleCapturedReply = async (payload, isEdit = false) => {
    const txt = extractSummary(payload);
    if (txt) captured.push(txt);

    const hasInteractiveUi =
      Boolean(payload?.files?.length) ||
      Boolean(payload?.embeds?.length) ||
      (Array.isArray(payload?.components) && payload.components.some(c => {
        const t = c?.type ?? c?.data?.type;
        if (t === 1 || t === 17) return true;
        return Array.isArray(c?.components) && c.components.length > 0;
      }));

    if (!isEdit && hasInteractiveUi && realChannelSend) {
      const sent = await realChannelSend(payload).catch(() => null);
      if (sent) {
        dispatchedRichUi = true;
        if (typeof sent.edit !== 'function') {
          sent.edit = async (nextP) => {
            const nextTxt = extractSummary(nextP);
            if (nextTxt) captured.push(nextTxt);
            return sent;
          };
        }
        if (typeof sent.delete !== 'function') {
          sent.delete = async () => null;
        }
        return sent;
      }
    }
    return {
      id: `ai_exec_${Date.now()}`,
      edit: async (nextP) => {
        const nextTxt = extractSummary(nextP);
        if (nextTxt) captured.push(nextTxt);
        return null;
      },
      delete: async () => null
    };
  };

  const syntheticChannel = message.channel
    ? new Proxy(message.channel, {
        get(target, prop) {
          if (prop === 'send') return async (p) => handleCapturedReply(p, false);
          const val = Reflect.get(target, prop, target);
          return typeof val === 'function' ? val.bind(target) : val;
        }
      })
    : message.channel;

  const syntheticMsg = {
    ...message,
    guild,
    guildId: guild.id,
    channel: syntheticChannel,
    channelId: message.channel?.id,
    member: message.member,
    author: user,
    client: message.client,
    content: `!${cmd.name}${normalizedTokens.length ? ' ' + normalizedTokens.join(' ') : ''}`,
    mentions: {
      channels: channelsColl,
      roles: rolesColl,
      users: usersColl,
      members: membersColl,
      repliedUser: null,
      has: (target) => {
        const tid = target?.id || String(target || '');
        return usersColl.has(tid) || membersColl.has(tid) || channelsColl.has(tid) || rolesColl.has(tid);
      }
    },
    react: async () => null,
    delete: async () => null,
    reply: async (p) => handleCapturedReply(p, false)
  };

  try {
    if (cmd.executePrefix) {
      await cmd.executePrefix(syntheticMsg, normalizedTokens);
    } else if (cmd.executeSlash) {
      const { createMockInteraction } = await import('./mockInteraction.js');
      const mockInt = createMockInteraction(syntheticMsg, normalizedTokens, cmd);
      mockInt.reply = async (p) => {
        mockInt.replied = true;
        mockInt._replyMsg = await handleCapturedReply(p, false);
        return mockInt._replyMsg;
      };
      mockInt.editReply = async (p) => {
        if (mockInt._replyMsg && typeof mockInt._replyMsg.edit === 'function') {
          return await mockInt._replyMsg.edit(p).catch(() => handleCapturedReply(p, true));
        }
        return mockInt.reply(p);
      };
      mockInt.followUp = async (p) => handleCapturedReply(p, false);
      mockInt.deferReply = async () => { mockInt.deferred = true; return null; };
      mockInt.deleteReply = async () => null;
      await cmd.executeSlash(mockInt);
    }
    db.saveCritical?.();
    const summaryText = captured.join(' | ').slice(0, 450) || `Executed !${cmd.name}`;
    const looksFailed = /(?:\bPermission Denied\b|\bAccess Denied\b|\bSetup Error\b|\bMissing Permission\b|\bCommand Error\b|\bCould not find\b|\bConnection Failed\b|\bUsage:\s|<a:04_cross_circle:|<a:exclamation_outline1:)/i.test(summaryText);
    return {
      ok: !looksFailed,
      command: cmd.name,
      alreadyReplied: dispatchedRichUi,
      ...(looksFailed ? { error: summaryText } : {}),
      summary: summaryText
    };
  } catch (err) {
    return { ok: false, error: err?.message || `Failed to run !${cmd.name}` };
  }
}

function hasManageMessagesClearance(user, member, guild) {
  if (!guild || !user) return false;
  if (isExtraOwnerOrHigher(user.id, guild)) return true;
  return Boolean(
    member?.permissions?.has?.(PermissionFlagsBits.ManageMessages) ||
    member?.permissions?.has?.(PermissionFlagsBits.Administrator)
  );
}

function normalizeAiMediaField(raw) {
  if (raw === undefined) return { provided: false, value: undefined };
  if (raw === null) return { provided: true, value: null };
  const s = String(raw).trim().replace(/^<|>$/g, '').trim();
  if (!s || ['none', 'off', 'clear', 'remove'].includes(s.toLowerCase())) return { provided: true, value: null };
  return { provided: true, value: s };
}

function collectBotCustomEmojis(guild, query = '', limit = 30) {
  const q = String(query || '').trim().toLowerCase();
  const seen = new Set();
  const results = [];
  const pushEmoji = (raw, name, animated, sourceGuild, priority) => {
    const str = String(raw || '').trim();
    if (!str || seen.has(str)) return;
    if (q && !String(name || '').toLowerCase().includes(q) && !str.toLowerCase().includes(q)) return;
    seen.add(str);
    results.push({ emoji: str, name: String(name || 'emoji'), animated: Boolean(animated), sourceGuild, priority });
  };

  // 1. Curated Athena animated emojis
  const curated = [
    [BULLET_EMOJI, 'target_blink'], [TICK_EMOJI, 'tick_circle'], [UPTIME_EMOJI, 'uptime'],
    [NINJA_BULLET, 'ninja_bullet'], [NINJA_BULLET_RTL, 'ninja_bullet_rtl'],
    [PACHA_ARROW, 'pacha_arrow'], [BOUNCING_HEART, 'bouncing_heart'],
    [WARN_EMOJI, 'exclamation_outline'], [WRONG_EMOJI, 'cross_circle'],
    ...Object.entries(SLOT_EMOJIS).map(([k, v]) => [v, `slot_${k.toLowerCase()}`]),
    ...Object.entries(JTC_EMOJIS).map(([k, v]) => [v, `jtc_${k.toLowerCase()}`]),
    ...HEADING_GLYPHS.slice(0, 12).map((v, i) => [v, `glyph_${i + 1}`])
  ];
  for (const [raw, name] of curated) pushEmoji(raw, name, raw.startsWith('<a:'), 'Athena Curated', 2);

  // 2. Live emojis across all servers Athena is in (current guild first, animated preferred)
  const allEmojis = guild?.client?.emojis?.cache;
  if (allEmojis && typeof allEmojis.values === 'function') {
    for (const e of allEmojis.values()) {
      if (!e?.id || !e?.name) continue;
      const animated = Boolean(e.animated);
      const raw = `<${animated ? 'a' : ''}:${e.name}:${e.id}>`;
      const isHere = e.guild?.id && e.guild.id === guild.id;
      const priority = isHere ? (animated ? 0 : 1) : (animated ? 2 : 3);
      pushEmoji(raw, e.name, animated, e.guild?.name || 'Bot Server', priority);
    }
  }

  results.sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name));
  return results.slice(0, Math.max(1, Math.min(40, limit)));
}

function sanitizeWelcomePlaceholderText(raw) {
  let detectedFormat = null;
  let text = String(raw ?? '').replace(/\\n/g, '\n');
  if (/\{user_?link\}/i.test(text)) detectedFormat = 'user_link';
  else if (/\{nick_?link\}/i.test(text)) detectedFormat = 'nick_link';
  text = text
    .replace(/\{user_?link\}/gi, '{user}')
    .replace(/\{nick_?link\}/gi, '{user}')
    .replace(/\b(?:user_link|nick_link)\b/gi, '{user}');
  return { text, detectedFormat };
}

async function execWelcomeLeaveManage(args, { guild, user }) {
  if (!isExtraOwnerOrHigher(user.id, guild)) {
    return denyClearance('Extra Owner+', 'Only the Server Owner, Extra Owners, or Bot Owner can configure Welcome/Leave messages.');
  }

  const type = args.type === 'leave' ? 'leave' : 'welcome';
  const action = String(args.action || '').trim();
  const isWelcome = type === 'welcome';
  const getCfg = isWelcome ? () => db.getWelcomeConfig(guild.id) : () => db.getLeaveConfig(guild.id);
  const setCfg = isWelcome ? (c) => db.setWelcomeConfig(guild.id, c) : (c) => db.setLeaveConfig(guild.id, c);

  if (action === 'list_emojis') {
    const emojis = collectBotCustomEmojis(guild, args.emojiQuery || '', 30);
    return {
      ok: true,
      action: 'list_emojis',
      count: emojis.length,
      query: args.emojiQuery || null,
      emojis: emojis.map(e => ({ token: e.emoji, name: e.name, animated: e.animated, server: e.sourceGuild })),
      hint: 'Paste the exact `token` strings (e.g. <a:name:id>) directly into welcome/leave title, description, authorText, footerText, or topText, then call update with sendTest=true.'
    };
  }

  if (action === 'inspect') {
    const cfg = getCfg() || {};
    return {
      ok: true,
      type,
      enabled: Boolean(cfg.enabled),
      channelId: cfg.channelId || null,
      channelName: cfg.channelId ? (guild.channels.cache.get(cfg.channelId)?.name || cfg.channelId) : null,
      topText: cfg.message || null,
      author: cfg.from || null,
      hasAuthorIcon: Boolean(cfg.fromIcon),
      title: cfg.title || null,
      description: cfg.description ? String(cfg.description).slice(0, 600) : null,
      hasImage: Boolean(cfg.image),
      hasThumbnail: Boolean(cfg.thumbnailUrl),
      footer: cfg.footer || null,
      hasFooterIcon: Boolean(cfg.footerIcon),
      avatarPos: cfg.avatarPos || 'thumbnail',
      nameFormat: cfg.nameFormat || 'tag',
      timestamp: cfg.timestamp !== false,
      validPlaceholders: ['{user}', '{username}', '{displayname}', '{tag}', '{userid}', '{membercount}', '{ordinal}', '{server}', '{created}', '{joined}', '{avatar}', '{server.icon}'],
      ...(isWelcome ? {} : { showDetails: Boolean(cfg.showDetails) })
    };
  }

  if (action === 'reset') {
    for (const f of ['image', 'thumbnailUrl', 'fromIcon', 'footerIcon']) {
      clearCachedWelcomeMediaFile(guild.id, type, f);
    }
    setCfg({});
    await syncWelcomeLeaveToMongoNow(db, guild.id).catch(() => false);
    return { ok: true, type, action: 'reset', summary: `${isWelcome ? 'Welcome' : 'Leave'} configuration reset.` };
  }

  const runTestNow = async (skipMongoPull = false) => {
    const member = guild.members.cache.get(user.id) || await guild.members.fetch(user.id).catch(() => null);
    if (!member) return { ok: false, error: 'Could not resolve member for test preview.' };
    const out = await executeWelcomeTest(guild, member, type, { skipMongoPull });
    if (!out?.success) return { ok: false, error: out?.error || `Failed to send ${type} test.` };
    return {
      ok: true,
      type,
      action: 'test',
      channelId: out.channelId,
      channelName: out.targetChannel?.name || out.channelId,
      brokenFields: out.brokenFields || []
    };
  };

  if (action === 'test') {
    return await runTestNow(false);
  }

  const cfg = { ...(getCfg() || {}) };
  if (action === 'enable') {
    if (args.channelIdOrName) {
      const ch = await resolveChannelEntity(guild, args.channelIdOrName, c => c?.isTextBased?.());
      if (!ch) return { ok: false, error: `Could not find text channel "${args.channelIdOrName}".` };
      cfg.channelId = ch.id;
    }
    if (!cfg.channelId) return { ok: false, error: `Set a ${type} channel first (provide channelIdOrName).` };
    cfg.enabled = true;
    setCfg(cfg);
    await syncWelcomeLeaveToMongoNow(db, guild.id).catch(() => false);
    const testRes = args.sendTest ? await runTestNow(true) : null;
    return {
      ok: true,
      type,
      action: 'enable',
      channelId: cfg.channelId,
      channelName: guild.channels.cache.get(cfg.channelId)?.name || cfg.channelId,
      ...(testRes ? { testSent: testRes.ok, ...(testRes.ok ? { testChannelName: testRes.channelName } : { testError: testRes.error }) } : {})
    };
  }

  if (action === 'disable') {
    cfg.enabled = false;
    setCfg(cfg);
    await syncWelcomeLeaveToMongoNow(db, guild.id).catch(() => false);
    return { ok: true, type, action: 'disable', summary: `${isWelcome ? 'Welcome' : 'Leave'} system disabled.` };
  }

  // setup / update
  const changed = [];
  let inferredNameFormat = null;
  if (args.channelIdOrName) {
    const ch = await resolveChannelEntity(guild, args.channelIdOrName, c => c?.isTextBased?.());
    if (!ch) return { ok: false, error: `Could not find text channel "${args.channelIdOrName}".` };
    cfg.channelId = ch.id;
    changed.push(`channel=#${ch.name}`);
  }
  const textPairs = [
    ['topText', 'message'],
    ['authorText', 'from'],
    ['title', 'title'],
    ['description', 'description'],
    ['footerText', 'footer']
  ];
  for (const [argKey, cfgKey] of textPairs) {
    if (args[argKey] !== undefined) {
      const raw = String(args[argKey] ?? '').trim();
      if (!raw || ['none', 'clear', 'remove'].includes(raw.toLowerCase())) {
        delete cfg[cfgKey];
        changed.push(`${cfgKey}=cleared`);
      } else {
        const cleaned = sanitizeWelcomePlaceholderText(raw);
        if (cleaned.detectedFormat && !inferredNameFormat) inferredNameFormat = cleaned.detectedFormat;
        cfg[cfgKey] = cleaned.text;
        changed.push(cfgKey);
      }
    }
  }
  const mediaPairs = [
    ['imageUrl', 'image'],
    ['thumbnailUrl', 'thumbnailUrl'],
    ['authorIcon', 'fromIcon'],
    ['footerIcon', 'footerIcon']
  ];
  for (const [argKey, cfgKey] of mediaPairs) {
    const norm = normalizeAiMediaField(args[argKey]);
    if (!norm.provided) continue;
    clearCachedWelcomeMediaFile(guild.id, type, cfgKey);
    if (!norm.value) {
      delete cfg[cfgKey];
      changed.push(`${cfgKey}=cleared`);
      continue;
    }
    let finalVal = norm.value;
    if (!finalVal.includes('{') && isPinterestUrl(finalVal)) {
      finalVal = await resolveMediaUrl(finalVal).catch(() => finalVal);
    }
    if (!finalVal.includes('{') && !/^https?:\/\//i.test(finalVal)) {
      return { ok: false, error: `Invalid URL for ${cfgKey}. Use https://..., Pinterest link, {avatar}, {server.icon}, or "none".` };
    }
    invalidateMediaHealthCache(finalVal);
    cfg[cfgKey] = finalVal;
    changed.push(cfgKey);
  }
  if (args.avatarPos && ['thumbnail', 'author', 'footer', 'image', 'off'].includes(args.avatarPos)) {
    cfg.avatarPos = args.avatarPos;
    changed.push(`avatarPos=${args.avatarPos}`);
  }
  if (args.nameFormat && ['tag', 'user_link', 'nick_link'].includes(args.nameFormat)) {
    cfg.nameFormat = args.nameFormat;
    changed.push(`nameFormat=${args.nameFormat}`);
  } else if (inferredNameFormat) {
    cfg.nameFormat = inferredNameFormat;
    changed.push(`nameFormat=${inferredNameFormat}`);
  }
  if (typeof args.timestamp === 'boolean') {
    cfg.timestamp = args.timestamp;
    changed.push(`timestamp=${args.timestamp}`);
  }
  if (!isWelcome && typeof args.showDetails === 'boolean') {
    cfg.showDetails = args.showDetails;
    changed.push(`showDetails=${args.showDetails}`);
  }
  if (action === 'setup' && cfg.channelId) {
    cfg.enabled = true;
    changed.push('enabled=true');
  }
  setCfg(cfg);
  await syncWelcomeLeaveToMongoNow(db, guild.id).catch(() => false);
  const testRes = args.sendTest ? await runTestNow(true) : null;
  return {
    ok: true,
    type,
    action,
    enabled: Boolean(cfg.enabled),
    channelId: cfg.channelId || null,
    channelName: cfg.channelId ? (guild.channels.cache.get(cfg.channelId)?.name || cfg.channelId) : null,
    nameFormat: cfg.nameFormat || 'tag',
    changed,
    ...(testRes ? { testSent: testRes.ok, ...(testRes.ok ? { testChannelName: testRes.channelName, testBrokenFields: testRes.brokenFields } : { testError: testRes.error }) } : {}),
    validPlaceholders: ['{user}', '{username}', '{displayname}', '{tag}', '{userid}', '{membercount}', '{ordinal}', '{server}', '{created}', '{joined}', '{avatar}', '{server.icon}']
  };
}

async function resolveMessageForAiAction(guild, channel, message, rawTarget, explicitCh) {
  const refId = message?.reference?.messageId || null;
  const parsed = rawTarget ? parseAnnouncementTarget(rawTarget, explicitCh?.id || channel?.id) : (refId ? { channelId: channel?.id, messageId: refId } : null);
  if (!parsed?.messageId) {
    return { ok: false, error: 'Provide a message link/ID or reply directly to the target message.' };
  }
  if (parsed.guildId && parsed.guildId !== guild.id && !isBotOwnerSync(message.author?.id)) {
    return denyClearance('Bot Owner', 'Cross-server message actions are strictly restricted to the Bot Owner.');
  }
  const targetGuild = (parsed.guildId && message.client?.guilds?.cache?.get(parsed.guildId)) || guild;
  const resolved = await resolveLiveAnnouncementDraft(targetGuild, parsed, message.author?.id, explicitCh || channel);
  if (!resolved.ok) {
    // Allow non-bot messages for delete/pin/unpin directly when explicit channel is known
    const chId = parsed.channelId || explicitCh?.id || channel?.id;
    const ch = chId ? (targetGuild.channels.cache.get(chId) || await targetGuild.channels.fetch(chId).catch(() => null)) : null;
    const rawMsg = ch?.messages?.fetch ? await ch.messages.fetch(parsed.messageId).catch(() => null) : null;
    if (rawMsg && ch) {
      return { ok: true, targetGuild, targetChannel: ch, targetMsg: rawMsg, isBotAuthored: rawMsg.author?.id === targetGuild.client?.user?.id, draft: null };
    }
    return resolved;
  }
  return {
    ok: true,
    targetGuild,
    targetChannel: resolved.targetChannel,
    targetMsg: resolved.targetMsg,
    isBotAuthored: true,
    draft: resolved.draft
  };
}

async function execAnnouncementManage(args, { message, guild, channel, member, user }) {
  if (!hasManageMessagesClearance(user, member, guild)) {
    return denyClearance('Manage Messages / Extra Owner+', 'You need Manage Messages permission (or Extra Owner+) to manage announcements or send CV2 containers.');
  }

  const action = String(args.action || '').trim();
  const targetCh = args.targetChannelIdOrName
    ? await resolveChannelEntity(guild, args.targetChannelIdOrName, c => c?.isTextBased?.())
    : channel;

  if (action === 'list_published') {
    const rows = db.getPublishedAnnouncements?.(guild.id, 15) || [];
    return {
      ok: true,
      count: rows.length,
      announcements: rows.map(r => ({
        messageId: r.messageId,
        channelId: r.channelId,
        channelName: guild.channels.cache.get(r.channelId)?.name || r.channelId,
        title: r.title || '(Untitled)',
        jumpUrl: `https://discord.com/channels/${guild.id}/${r.channelId}/${r.messageId}`
      }))
    };
  }

  if (action === 'csay') {
    if (!targetCh?.isTextBased?.()) return { ok: false, error: 'Target text channel not found.' };
    if (targetCh.guild?.id !== guild.id && !isBotOwnerSync(user.id)) {
      return denyClearance('Bot Owner', 'Cross-server container dispatch requires Bot Owner clearance.');
    }
    const text = String(args.description || '').replace(/\\n/g, '\n').trim();
    const imgNorm = normalizeAiMediaField(args.imageUrl);
    let imgUrl = imgNorm.provided ? imgNorm.value : null;
    if (imgUrl && isPinterestUrl(imgUrl)) imgUrl = await resolveMediaUrl(imgUrl).catch(() => imgUrl);
    const comps = [];
    if (text) comps.push({ type: 10, content: text.slice(0, 3900) });
    if (imgUrl && /^https?:\/\//i.test(imgUrl)) comps.push({ type: 12, items: [{ media: { url: imgUrl } }] });
    if (comps.length === 0) return { ok: false, error: 'Provide message text or a valid image URL.' };
    const sent = await targetCh.send({ components: [cv2.sanitizeCV2Payload({ type: 17, components: comps })], flags: MessageFlags.IsComponentsV2 });
    return { ok: true, action: 'csay', channelId: targetCh.id, channelName: targetCh.name, messageId: sent?.id || null };
  }

  if (action === 'send_announce') {
    if (!targetCh?.isTextBased?.()) return { ok: false, error: 'Target announcement channel not found.' };
    let imgUrl = normalizeAiMediaField(args.imageUrl).value || null;
    let thumbUrl = normalizeAiMediaField(args.thumbnailUrl).value || null;
    if (imgUrl && isPinterestUrl(imgUrl)) imgUrl = await resolveMediaUrl(imgUrl).catch(() => imgUrl);
    if (thumbUrl && isPinterestUrl(thumbUrl)) thumbUrl = await resolveMediaUrl(thumbUrl).catch(() => thumbUrl);
    const color = args.colorHex || db.getGuildConfig(guild.id)?.accentColor || '#5865F2';
    const draft = {
      title: args.title ? String(args.title).trim() : null,
      description: args.description ? String(args.description).replace(/\\n/g, '\n').trim() : null,
      imageUrl: imgUrl && /^https?:\/\//i.test(imgUrl) ? imgUrl : null,
      thumbnailUrl: thumbUrl && /^https?:\/\//i.test(thumbUrl) ? thumbUrl : null,
      color
    };
    if (!draft.title && !draft.description && !draft.imageUrl && !draft.thumbnailUrl) {
      return { ok: false, error: 'Provide at least title, description, or image URL for the announcement.' };
    }
    const container = buildAnnouncementContainer(draft, color);
    const sent = await targetCh.send({ components: [container], flags: MessageFlags.IsComponentsV2 });
    db.savePublishedAnnouncement?.(guild.id, {
      messageId: sent.id,
      channelId: targetCh.id,
      authorId: user.id,
      ...draft,
      publishedAt: Date.now(),
      updatedBy: user.id
    });
    return {
      ok: true,
      action: 'send_announce',
      channelId: targetCh.id,
      channelName: targetCh.name,
      messageId: sent.id,
      jumpUrl: `https://discord.com/channels/${guild.id}/${targetCh.id}/${sent.id}`
    };
  }

  // edit_announce / delete_announce / replace_announce
  const resolved = await resolveMessageForAiAction(guild, channel, message, args.targetMessageIdOrLink, args.targetChannelIdOrName ? targetCh : null);
  if (!resolved.ok) return resolved;

  if (action === 'delete_announce') {
    await resolved.targetMsg.delete();
    db.deletePublishedAnnouncement?.(resolved.targetGuild.id, resolved.targetMsg.id);
    return {
      ok: true,
      action: 'delete_announce',
      deletedMessageId: resolved.targetMsg.id,
      channelId: resolved.targetChannel.id,
      channelName: resolved.targetChannel.name
    };
  }

  if (!resolved.isBotAuthored) {
    return { ok: false, error: 'Athena can only edit or replace announcements authored by Athena itself.' };
  }

  const base = resolved.draft || {};
  const imgNorm = normalizeAiMediaField(args.imageUrl);
  const thumbNorm = normalizeAiMediaField(args.thumbnailUrl);
  let nextImg = imgNorm.provided ? imgNorm.value : base.imageUrl;
  let nextThumb = thumbNorm.provided ? thumbNorm.value : base.thumbnailUrl;
  if (nextImg && isPinterestUrl(nextImg)) nextImg = await resolveMediaUrl(nextImg).catch(() => nextImg);
  if (nextThumb && isPinterestUrl(nextThumb)) nextThumb = await resolveMediaUrl(nextThumb).catch(() => nextThumb);

  const nextDraft = {
    title: args.title !== undefined ? (String(args.title).trim() || null) : (base.title || null),
    description: args.description !== undefined ? (String(args.description).replace(/\\n/g, '\n').trim() || null) : (base.description || null),
    imageUrl: nextImg && /^https?:\/\//i.test(nextImg) ? nextImg : null,
    thumbnailUrl: nextThumb && /^https?:\/\//i.test(nextThumb) ? nextThumb : null,
    color: args.colorHex || base.color || db.getGuildConfig(resolved.targetGuild.id)?.accentColor || '#5865F2'
  };
  const container = buildAnnouncementContainer(nextDraft, nextDraft.color);

  if (action === 'edit_announce') {
    await resolved.targetMsg.edit({ components: [container], flags: MessageFlags.IsComponentsV2 });
    db.savePublishedAnnouncement?.(resolved.targetGuild.id, {
      messageId: resolved.targetMsg.id,
      channelId: resolved.targetChannel.id,
      ...nextDraft,
      updatedBy: user.id
    });
    return {
      ok: true,
      action: 'edit_announce',
      messageId: resolved.targetMsg.id,
      channelId: resolved.targetChannel.id,
      channelName: resolved.targetChannel.name,
      jumpUrl: `https://discord.com/channels/${resolved.targetGuild.id}/${resolved.targetChannel.id}/${resolved.targetMsg.id}`
    };
  }

  // replace_announce: post new announcement first, then delete the old one!
  const destCh = (args.targetChannelIdOrName && targetCh?.isTextBased?.()) ? targetCh : resolved.targetChannel;
  const sent = await destCh.send({ components: [container], flags: MessageFlags.IsComponentsV2 });
  db.savePublishedAnnouncement?.(destCh.guild.id, {
    messageId: sent.id,
    channelId: destCh.id,
    authorId: user.id,
    ...nextDraft,
    publishedAt: Date.now(),
    updatedBy: user.id
  });
  await resolved.targetMsg.delete().catch(() => null);
  db.deletePublishedAnnouncement?.(resolved.targetGuild.id, resolved.targetMsg.id);
  return {
    ok: true,
    action: 'replace_announce',
    oldMessageId: resolved.targetMsg.id,
    newMessageId: sent.id,
    channelId: destCh.id,
    channelName: destCh.name,
    jumpUrl: `https://discord.com/channels/${destCh.guild.id}/${destCh.id}/${sent.id}`
  };
}

async function execMessageManage(args, { message, guild, channel, member, user }) {
  if (!hasManageMessagesClearance(user, member, guild)) {
    return denyClearance('Manage Messages / Extra Owner+', 'You need Manage Messages permission (or Extra Owner+) to edit, delete, replace, pin, or purge messages.');
  }

  const action = String(args.action || '').trim();
  const explicitCh = args.targetChannelIdOrName
    ? await resolveChannelEntity(guild, args.targetChannelIdOrName, c => c?.isTextBased?.())
    : null;

  if (action === 'purge_user') {
    const ch = explicitCh || channel;
    const targetMember = await resolveMemberEntity(guild, args.targetUserIdOrName, message);
    if (!targetMember) return { ok: false, error: `Could not find member "${args.targetUserIdOrName || ''}".` };
    const limit = Math.min(100, Math.max(1, Number.parseInt(args.purgeAmount, 10) || 25));
    const fetched = await ch.messages.fetch({ limit: 100 });
    const hits = fetched.filter(m => m.author?.id === targetMember.id && (Date.now() - m.createdTimestamp) < 14 * 86400 * 1000).first(limit);
    if (!hits.length) return { ok: false, error: `No recent deletable messages (<14 days) from ${cleanDisplayName(targetMember.displayName)} in #${ch.name}.` };
    const deleted = await ch.bulkDelete(hits, true);
    return { ok: true, action: 'purge_user', deletedCount: deleted.size, target: cleanDisplayName(targetMember.displayName), channelName: ch.name };
  }

  const resolved = await resolveMessageForAiAction(guild, channel, message, args.targetMessageIdOrLink, explicitCh);
  if (!resolved.ok) return resolved;

  if (action === 'delete_message') {
    await resolved.targetMsg.delete();
    db.deletePublishedAnnouncement?.(resolved.targetGuild.id, resolved.targetMsg.id);
    return { ok: true, action: 'delete_message', messageId: resolved.targetMsg.id, channelName: resolved.targetChannel.name };
  }
  if (action === 'pin_message') {
    await resolved.targetMsg.pin();
    return { ok: true, action: 'pin_message', messageId: resolved.targetMsg.id, channelName: resolved.targetChannel.name };
  }
  if (action === 'unpin_message') {
    await resolved.targetMsg.unpin();
    return { ok: true, action: 'unpin_message', messageId: resolved.targetMsg.id, channelName: resolved.targetChannel.name };
  }

  const newText = String(args.newContent || '').replace(/\\n/g, '\n').trim();
  if (!newText) return { ok: false, error: 'Provide newContent for edit/replace.' };
  const payload = args.asContainer
    ? { components: [cv2.sanitizeCV2Payload({ type: 17, components: [{ type: 10, content: newText.slice(0, 3900) }] })], flags: MessageFlags.IsComponentsV2 }
    : { content: newText.slice(0, 2000) };

  if (action === 'edit_message') {
    if (!resolved.isBotAuthored) return { ok: false, error: 'Discord only allows Athena to edit messages sent by Athena itself.' };
    await resolved.targetMsg.edit(payload);
    return { ok: true, action: 'edit_message', messageId: resolved.targetMsg.id, channelName: resolved.targetChannel.name };
  }

  // replace_message: send new message first, then delete old message
  const sent = await resolved.targetChannel.send(payload);
  await resolved.targetMsg.delete().catch(() => null);
  db.deletePublishedAnnouncement?.(resolved.targetGuild.id, resolved.targetMsg.id);
  return { ok: true, action: 'replace_message', oldMessageId: resolved.targetMsg.id, newMessageId: sent.id, channelName: resolved.targetChannel.name };
}

function hasManageGuildClearance(user, member, guild) {
  if (!guild || !user) return false;
  if (isExtraOwnerOrHigher(user.id, guild)) return true;
  return Boolean(
    member?.permissions?.has?.(PermissionFlagsBits.ManageGuild) ||
    member?.permissions?.has?.(PermissionFlagsBits.Administrator)
  );
}

function hasManageNicknamesClearance(user, member, guild) {
  if (!guild || !user) return false;
  if (isExtraOwnerOrHigher(user.id, guild)) return true;
  return Boolean(
    member?.permissions?.has?.(PermissionFlagsBits.ManageNicknames) ||
    member?.permissions?.has?.(PermissionFlagsBits.Administrator)
  );
}

function isServerOwnerOrBotOwner(user, guild) {
  if (!user) return false;
  const uid = typeof user === 'object' ? user.id : String(user);
  return isBotOwnerSync(uid) || Boolean(guild && String(guild.ownerId) === uid);
}

function resolveServerLogModuleKey(raw = '') {
  const key = String(raw || '').trim().toLowerCase().replace(/[^a-z]/g, '');
  if (!key) return null;
  if (key === 'all' || key === 'default') return key;
  const aliasMap = {
    ban: 'bans', bans: 'bans',
    kick: 'kicks', kicks: 'kicks',
    leave: 'leaves', leaves: 'leaves',
    join: 'joins', joins: 'joins',
    delete: 'msgDeletes', deletes: 'msgDeletes', msgdelete: 'msgDeletes', msgdeletes: 'msgDeletes', messagedelete: 'msgDeletes', messagedeletes: 'msgDeletes',
    edit: 'msgEdits', edits: 'msgEdits', msgedit: 'msgEdits', msgedits: 'msgEdits', messageedit: 'msgEdits', messageedits: 'msgEdits',
    channel: 'channels', channels: 'channels',
    role: 'roles', roles: 'roles',
    voice: 'voice', vc: 'voice',
    server: 'server', guild: 'server',
    emoji: 'emojis', emojis: 'emojis', sticker: 'emojis', stickers: 'emojis',
    webhook: 'webhooks', webhooks: 'webhooks',
    invite: 'invites', invites: 'invites'
  };
  if (aliasMap[key]) return aliasMap[key];
  return ALL_SERVER_LOG_MODULES.find(m => m.toLowerCase() === key) || null;
}

async function execServerAutomationManage(args, { message, guild, channel, member, user }) {
  const action = String(args.action || '').trim();

  // 1. Sticky Messages (Manage Messages / Extra Owner+)
  if (action.startsWith('sticky_')) {
    if (!hasManageMessagesClearance(user, member, guild)) {
      return denyClearance('Manage Messages / Extra Owner+', 'You need Manage Messages permission (or Extra Owner+) to manage sticky messages.');
    }
    if (action === 'sticky_clear_all') {
      const removed = db.clearGuildStickyMessages ? db.clearGuildStickyMessages(guild.id) : [];
      db.flushSync?.();
      return { ok: true, action, clearedCount: Array.isArray(removed) ? removed.length : 0 };
    }
    const targetCh = args.targetChannelIdOrName
      ? await resolveChannelEntity(guild, args.targetChannelIdOrName, c => c?.isTextBased?.())
      : channel;
    if (!targetCh?.isTextBased?.()) return { ok: false, error: 'Target text channel not found.' };
    if (action === 'sticky_remove') {
      const existing = db.getStickyMessage?.(guild.id, targetCh.id);
      if (!existing) return { ok: false, error: `No sticky message active in #${targetCh.name}.` };
      db.removeStickyMessage(guild.id, targetCh.id);
      db.flushSync?.();
      return { ok: true, action, channelId: targetCh.id, channelName: targetCh.name };
    }
    const text = String(args.value || '').replace(/\\n/g, '\n').trim();
    if (!text) return { ok: false, error: 'Provide sticky text in value.' };
    if (action === 'sticky_footer') {
      const existing = db.getStickyMessage?.(guild.id, targetCh.id);
      if (!existing) return { ok: false, error: `No sticky message active in #${targetCh.name} to update footer.` };
      db.setStickyFooter(guild.id, targetCh.id, text.slice(0, 200));
      db.flushSync?.();
      return { ok: true, action, channelId: targetCh.id, channelName: targetCh.name, footer: text.slice(0, 200) };
    }
    db.setStickyMessage(guild.id, targetCh.id, text.slice(0, 1900), { authorId: user.id });
    db.flushSync?.();
    return { ok: true, action, channelId: targetCh.id, channelName: targetCh.name };
  }

  // 2. Server Profile (name/description/accentColor/persona = Manage Guild / Extra Owner+; prefix = Server Owner / Bot Owner ONLY)
  if (action === 'server_profile') {
    const wantsPrefix = args.prefix !== undefined && String(args.prefix).trim() !== '';
    const wantsGuildProps = [args.serverName, args.serverDescription, args.accentColor, args.persona].some(v => v !== undefined);
    if (!wantsPrefix && !wantsGuildProps) {
      const cfg = db.getGuildConfig(guild.id) || {};
      return {
        ok: true,
        action,
        serverName: guild.name,
        serverDescription: guild.description || null,
        accentColor: cfg.accentColor || null,
        persona: db.getGuildPersona?.(guild.id) || 'default',
        prefix: cfg.prefix || '!'
      };
    }
    if (wantsPrefix && !isServerOwnerOrBotOwner(user, guild)) {
      return denyClearance('Server Owner / Bot Owner', 'Only the Server Owner or Bot Owner can change the server command prefix.');
    }
    if (wantsGuildProps && !hasManageGuildClearance(user, member, guild)) {
      return denyClearance('Manage Guild / Extra Owner+', 'You need Manage Server permission (or Extra Owner+) to update server profile, accent color, or AI persona.');
    }
    const changed = [];
    if (wantsPrefix) {
      const nextPrefix = String(args.prefix).trim().slice(0, 5);
      db.updateGuildConfig(guild.id, { prefix: nextPrefix });
      changed.push(`prefix=${nextPrefix}`);
    }
    if (args.serverName !== undefined) {
      const nextName = String(args.serverName).trim();
      if (!nextName || nextName.length < 2 || nextName.length > 100) {
        return { ok: false, error: 'Server name must be between 2 and 100 characters.' };
      }
      await guild.setName(nextName, `Athena AI server_profile by ${user.id}`);
      changed.push(`serverName=${nextName}`);
    }
    if (args.serverDescription !== undefined) {
      const rawDesc = String(args.serverDescription).trim();
      const nextDesc = (!rawDesc || ['none', 'clear', 'remove'].includes(rawDesc.toLowerCase())) ? null : rawDesc.slice(0, 120);
      await guild.setDescription(nextDesc, `Athena AI server_profile by ${user.id}`);
      changed.push(`serverDescription=${nextDesc || 'cleared'}`);
    }
    if (args.accentColor !== undefined) {
      const rawHex = String(args.accentColor).trim();
      if (!rawHex || ['none', 'clear', 'reset', 'default'].includes(rawHex.toLowerCase())) {
        db.updateGuildConfig(guild.id, { accentColor: null });
        changed.push('accentColor=reset');
      } else {
        const hex = rawHex.startsWith('#') ? rawHex : `#${rawHex}`;
        if (!/^#[0-9a-fA-F]{6}$/.test(hex)) {
          return { ok: false, error: 'Invalid accentColor. Use a 6-digit hex like #00E5FF or "none".' };
        }
        db.updateGuildConfig(guild.id, { accentColor: hex.toUpperCase() });
        changed.push(`accentColor=${hex.toUpperCase()}`);
      }
    }
    if (args.persona !== undefined) {
      const key = String(args.persona).trim().toLowerCase();
      if (!AI_PERSONAS[key]) {
        return { ok: false, error: `Unknown persona "${key}". Valid: ${Object.keys(AI_PERSONAS).join(', ')}.` };
      }
      db.setGuildPersona(guild.id, key);
      changed.push(`persona=${key}`);
    }
    db.saveCritical?.();
    return { ok: true, action, changed };
  }

  // 3. Member Nickname (Manage Nicknames / Extra Owner+ with owner/hierarchy immunity)
  if (action === 'set_nick') {
    if (!hasManageNicknamesClearance(user, member, guild)) {
      return denyClearance('Manage Nicknames / Extra Owner+', 'You need Manage Nicknames permission (or Extra Owner+) to change member nicknames.');
    }
    const target = await resolveMemberEntity(guild, args.targetUserIdOrName, message);
    if (!target) return { ok: false, error: 'Target member not found.' };
    if (target.id === String(guild.ownerId) && user.id !== String(guild.ownerId) && !isBotOwnerSync(user.id)) {
      return denyClearance('Server Owner / Bot Owner', 'Cannot change the Server Owner nickname.');
    }
    if (isBotOwnerSync(target.id) && !isBotOwnerSync(user.id)) {
      return denyClearance('Bot Owner', 'Cannot change a Bot Owner nickname.');
    }
    if (!isServerOwnerOrBotOwner(user, guild) && member && target.id !== user.id && !canModerate(member, target)) {
      return denyClearance('Higher Role Hierarchy', 'Cannot change the nickname of a member with an equal or higher role.');
    }
    const rawNick = String(args.newNickname ?? '').trim();
    const nextNick = (!rawNick || ['none', 'clear', 'reset', 'remove'].includes(rawNick.toLowerCase())) ? null : rawNick.slice(0, 32);
    await target.setNickname(nextNick, args.reason || `Athena AI set_nick by ${user.id}`);
    return { ok: true, action, target: cleanDisplayName(target.displayName), targetId: target.id, nickname: nextNick || '(reset)' };
  }

  // 4. Bot Whitelist (STRICTLY Server Owner / Bot Owner ONLY — NEVER Extra Owner!)
  if (action.startsWith('botwhitelist_')) {
    if (action === 'botwhitelist_list') {
      if (!isExtraOwnerOrHigher(user.id, guild)) {
        return denyClearance('Extra Owner+', 'You need Extra Owner+ clearance to inspect the Bot Whitelist.');
      }
      const list = db.getBotWhitelist(guild.id) || [];
      return { ok: true, action, count: list.length, botIds: list };
    }
    if (!isServerOwnerOrBotOwner(user, guild)) {
      return denyClearance('Server Owner / Bot Owner', 'Only the Server Owner or Bot Owner can add or remove trusted bots in the Bot Whitelist (Extra Owners cannot bypass antiBotAdd).');
    }
    const rawTarget = String(args.targetUserIdOrName || args.value || '').trim();
    const botId = cleanSnowflake(rawTarget);
    if (!botId) return { ok: false, error: 'Provide a valid bot user ID (15-22 digits).' };
    if (action === 'botwhitelist_add') {
      db.addBotToWhitelist(guild.id, botId);
      return { ok: true, action, botId };
    }
    const removed = db.removeBotFromWhitelist(guild.id, botId);
    return removed
      ? { ok: true, action, botId }
      : { ok: false, error: `Bot ID \`${botId}\` is not in the Bot Whitelist.` };
  }

  // All remaining actions strictly require Extra Owner+
  if (!isExtraOwnerOrHigher(user.id, guild)) {
    return denyClearance('Extra Owner+', 'Only the Server Owner, Extra Owners, or Bot Owner can manage this server automation setting.');
  }

  // 5. AutoNick
  if (action === 'autonick_config') {
    const cfg = db.getGuildConfig(guild.id) || {};
    const prev = cfg.autonick || { enabled: false, prefix: '', suffix: '', layout: '{name}' };
    const next = {
      enabled: args.enabled !== undefined ? Boolean(args.enabled) : Boolean(prev.enabled),
      prefix: args.prefix !== undefined ? (['none', 'clear'].includes(String(args.prefix).toLowerCase()) ? '' : String(args.prefix).slice(0, 16)) : (prev.prefix || ''),
      suffix: args.suffix !== undefined ? (['none', 'clear'].includes(String(args.suffix).toLowerCase()) ? '' : String(args.suffix).slice(0, 16)) : (prev.suffix || ''),
      layout: args.layout !== undefined ? (String(args.layout).trim().slice(0, 48) || '{name}') : (prev.layout || '{name}')
    };
    db.updateGuildConfig(guild.id, { autonick: next });
    db.saveCritical?.();
    return { ok: true, action, autonick: next };
  }

  // 6. AutoRole (Human / Bot / Vanity with critical onboarding perm guard)
  if (action.startsWith('autorole_')) {
    const cfg = db.getGuildConfig(guild.id) || {};
    if (action === 'autorole_clear') {
      db.updateGuildConfig(guild.id, { autoroleHuman: null, autoroleIds: [], autoroleBot: null, vanityRole: null, vanityString: null });
      db.flushSync?.();
      return { ok: true, action };
    }
    if (action === 'autorole_set_vanity') {
      const raw = String(args.value || '').trim();
      const nextStr = (!raw || ['none', 'clear', 'off'].includes(raw.toLowerCase())) ? null : raw.slice(0, 64);
      db.updateGuildConfig(guild.id, { vanityString: nextStr });
      db.flushSync?.();
      return { ok: true, action, vanityString: nextStr };
    }
    const roleType = ['bot', 'vanity'].includes(args.roleType) ? args.roleType : 'human';
    const role = resolveRoleEntity(guild, args.targetRoleIdOrName || args.value);
    if (!role || role.id === guild.id) return { ok: false, error: 'Valid role not found.' };
    if (action === 'autorole_add') {
      const authRoles = db.getAuthRoles?.(guild.id);
      if (hasCriticalOnboardingPerms(role.permissions) || (authRoles?.admin && authRoles.admin.includes(role.id))) {
        return { ok: false, denied: true, error: `Rejected dangerous role "${role.name}" — roles with Administrator, Manage Server, Manage Roles, or moderation permissions cannot be bound to AutoRole/Vanity.` };
      }
      const fieldKey = roleType === 'bot' ? 'autoroleBot' : (roleType === 'vanity' ? 'vanityRole' : 'autoroleHuman');
      const existingRaw = cfg[fieldKey];
      const existing = Array.isArray(existingRaw) ? [...existingRaw] : (existingRaw ? [existingRaw] : []);
      if (roleType === 'human' && Array.isArray(cfg.autoroleIds)) {
        for (const id of cfg.autoroleIds) if (!existing.includes(id)) existing.push(id);
      }
      if (!existing.includes(role.id)) existing.push(role.id);
      if (existing.length > 5) return { ok: false, error: `Maximum 5 ${roleType} auto-roles allowed.` };
      const patch = roleType === 'human' ? { autoroleHuman: existing, autoroleIds: [] } : { [fieldKey]: existing };
      db.updateGuildConfig(guild.id, patch);
      db.flushSync?.();
      return { ok: true, action, roleType, role: role.name, roleId: role.id, count: existing.length };
    }
    // autorole_remove
    const fieldKey = roleType === 'bot' ? 'autoroleBot' : (roleType === 'vanity' ? 'vanityRole' : 'autoroleHuman');
    const existingRaw = cfg[fieldKey];
    const existing = Array.isArray(existingRaw) ? [...existingRaw] : (existingRaw ? [existingRaw] : []);
    if (roleType === 'human' && Array.isArray(cfg.autoroleIds)) {
      for (const id of cfg.autoroleIds) if (!existing.includes(id)) existing.push(id);
    }
    const next = existing.filter(id => id !== role.id);
    const patch = roleType === 'human' ? { autoroleHuman: next, autoroleIds: [] } : { [fieldKey]: next };
    db.updateGuildConfig(guild.id, patch);
    db.flushSync?.();
    return { ok: true, action, roleType, role: role.name, roleId: role.id, remaining: next.length };
  }

  // 7. AutoReact
  if (action.startsWith('autoreact_')) {
    if (action === 'autoreact_clear_all') {
      db.updateGuildConfig(guild.id, { autoReacts: {} });
      db.flushSync?.();
      return { ok: true, action };
    }
    const targetCh = args.targetChannelIdOrName
      ? await resolveChannelEntity(guild, args.targetChannelIdOrName, c => c?.isTextBased?.())
      : channel;
    if (!targetCh?.isTextBased?.()) return { ok: false, error: 'Target text channel not found.' };
    const reacts = { ...(db.getGuildConfig(guild.id)?.autoReacts || {}) };
    if (action === 'autoreact_remove') {
      delete reacts[targetCh.id];
      db.updateGuildConfig(guild.id, { autoReacts: reacts });
      db.flushSync?.();
      return { ok: true, action, channelId: targetCh.id, channelName: targetCh.name };
    }
    const emojis = String(args.value || '').split(/\s+/).filter(Boolean).slice(0, 10);
    if (!emojis.length) return { ok: false, error: 'Provide one or more space-separated emojis in value.' };
    reacts[targetCh.id] = emojis;
    db.updateGuildConfig(guild.id, { autoReacts: reacts });
    db.flushSync?.();
    return { ok: true, action, channelId: targetCh.id, channelName: targetCh.name, emojis };
  }

  // 8. ServerLogs (13 modules + default/all)
  if (action.startsWith('serverlogs_')) {
    const cfg = db.getGuildConfig(guild.id) || {};
    const prevSl = cfg.serverLogs || { enabled: false, defaultChannelId: null, categoryId: null, modules: {} };
    const sl = {
      enabled: Boolean(prevSl.enabled),
      defaultChannelId: prevSl.defaultChannelId || null,
      categoryId: prevSl.categoryId || null,
      modules: { ...(prevSl.modules || {}) }
    };
    for (const m of ALL_SERVER_LOG_MODULES) {
      sl.modules[m] = { enabled: sl.modules[m]?.enabled !== false, channelId: sl.modules[m]?.channelId || null };
    }
    if (action === 'serverlogs_inspect') {
      return {
        ok: true,
        action,
        enabled: sl.enabled,
        defaultChannelId: sl.defaultChannelId,
        modules: sl.modules
      };
    }
    if (action === 'serverlogs_enable' || action === 'serverlogs_disable') {
      sl.enabled = action === 'serverlogs_enable';
      if (sl.enabled && args.targetChannelIdOrName) {
        const ch = await resolveChannelEntity(guild, args.targetChannelIdOrName, c => c?.isTextBased?.());
        if (!ch) return { ok: false, error: `Could not find text channel "${args.targetChannelIdOrName}".` };
        sl.defaultChannelId = ch.id;
      }
      db.updateGuildConfig(guild.id, { serverLogs: sl });
      db.saveCritical?.();
      return { ok: true, action, enabled: sl.enabled, defaultChannelId: sl.defaultChannelId };
    }
    const modKey = resolveServerLogModuleKey(args.logModule || args.value || 'default');
    if (!modKey) {
      return { ok: false, error: `Unknown log module. Valid: ${ALL_SERVER_LOG_MODULES.join(', ')}, all, default.` };
    }
    if (action === 'serverlogs_toggle') {
      const nextOn = args.enabled !== undefined ? Boolean(args.enabled) : true;
      if (modKey === 'all' || modKey === 'default') {
        for (const m of ALL_SERVER_LOG_MODULES) sl.modules[m].enabled = nextOn;
        sl.enabled = nextOn;
      } else {
        sl.modules[modKey].enabled = nextOn;
      }
      db.updateGuildConfig(guild.id, { serverLogs: sl });
      db.saveCritical?.();
      return { ok: true, action, logModule: modKey, enabled: nextOn };
    }
    // serverlogs_set_channel
    const targetCh = args.targetChannelIdOrName
      ? await resolveChannelEntity(guild, args.targetChannelIdOrName, c => c?.isTextBased?.())
      : channel;
    if (!targetCh?.isTextBased?.()) return { ok: false, error: 'Target log channel not found.' };
    if (modKey === 'default') {
      sl.defaultChannelId = targetCh.id;
      sl.enabled = true;
    } else if (modKey === 'all') {
      sl.defaultChannelId = targetCh.id;
      sl.enabled = true;
      for (const m of ALL_SERVER_LOG_MODULES) {
        sl.modules[m].channelId = targetCh.id;
        sl.modules[m].enabled = true;
      }
    } else {
      sl.modules[modKey].channelId = targetCh.id;
      sl.modules[modKey].enabled = true;
      sl.enabled = true;
    }
    db.updateGuildConfig(guild.id, { serverLogs: sl });
    db.saveCritical?.();
    return { ok: true, action, logModule: modKey, channelId: targetCh.id, channelName: targetCh.name };
  }

  // 9. Voice Suppress (Extra Owner+; Bot/Server Owner always immune; Extra Owner cannot suppress EO/vcProtected)
  if (action.startsWith('voice_suppress_')) {
    if (action === 'voice_suppress_clear') {
      const res = db.clearVoiceSuppressions(guild.id);
      return { ok: true, action, clearedCount: res?.removedIds?.length || 0 };
    }
    const target = await resolveMemberEntity(guild, args.targetUserIdOrName, message);
    if (!target) return { ok: false, error: 'Target member not found.' };
    if (action === 'voice_suppress_remove') {
      const res = db.removeVoiceSuppressions(guild.id, [target.id]);
      return { ok: true, action, target: cleanDisplayName(target.displayName), targetId: target.id, removedCount: res?.removedIds?.length || 0 };
    }
    if (isBotOwnerSync(target.id)) return denyClearance('Root Immunity', 'Cannot suppress a Bot Owner.');
    if (target.id === String(guild.ownerId)) return denyClearance('Root Immunity', 'Cannot suppress the Server Owner.');
    const actorIsRoot = isServerOwnerOrBotOwner(user, guild);
    if (!actorIsRoot && db.isExtraOwner(guild.id, target.id)) {
      return denyClearance('Server Owner / Bot Owner', 'Extra Owners cannot voice-suppress another Extra Owner.');
    }
    if (!actorIsRoot && db.isVcProtected?.(guild.id, target.id)) {
      return denyClearance('Server Owner / Bot Owner', 'Target is VC Protected and cannot be suppressed by an Extra Owner.');
    }
    db.addVoiceSuppressions(guild.id, [target.id], { addedBy: user.id, addedAt: Date.now(), reason: args.reason || 'AI Voice Suppress' });
    return { ok: true, action, target: cleanDisplayName(target.displayName), targetId: target.id };
  }

  // 10. Anti-Nuke Whitelist (Extra Owner+; antiBotAdd remains excluded from generic user/role whitelist)
  if (action.startsWith('whitelist_')) {
    if (action === 'whitelist_list') {
      const stats = db.getWhitelistStats?.(guild.id) || {};
      const cfg = db.getGuildConfig(guild.id) || {};
      return {
        ok: true,
        action,
        users: Object.keys(cfg.whitelist?.users || {}),
        roles: Object.keys(cfg.whitelist?.roles || {}),
        botWhitelistCount: stats.botWhitelistCount || 0
      };
    }
    let targetId = null;
    let wlType = 'users';
    let targetName = '';
    if (args.targetRoleIdOrName) {
      const rl = resolveRoleEntity(guild, args.targetRoleIdOrName);
      if (!rl || rl.id === guild.id) return { ok: false, error: 'Target role not found.' };
      targetId = rl.id;
      wlType = 'roles';
      targetName = rl.name;
    } else {
      const mem = await resolveMemberEntity(guild, args.targetUserIdOrName, message);
      if (!mem) return { ok: false, error: 'Target user or role not found.' };
      targetId = mem.id;
      wlType = 'users';
      targetName = cleanDisplayName(mem.displayName);
    }
    if (action === 'whitelist_remove') {
      db.updateWhitelist(guild.id, targetId, wlType, null);
      db.saveCritical?.();
      return { ok: true, action, type: wlType, target: targetName, targetId };
    }
    const rawMods = String(args.value || 'all').split(/[\s,]+/).map(s => s.trim().toLowerCase()).filter(Boolean);
    const sanitizedMods = rawMods.filter(m => m !== 'antibotadd' && m !== 'botadd' && m !== 'antibot');
    if (!sanitizedMods.length) {
      return denyClearance('Server Owner / Bot Owner', 'antiBotAdd immunity cannot be granted via regular whitelist — use botwhitelist (Server Owner / Bot Owner ONLY).');
    }
    db.updateWhitelist(guild.id, targetId, wlType, { modules: sanitizedMods, triggerLimit: 0, currentUsage: 0 });
    db.saveCritical?.();
    return {
      ok: true,
      action,
      type: wlType,
      target: targetName,
      targetId,
      modules: sanitizedMods,
      note: 'antiBotAdd always requires Server Owner / Bot Owner (or botwhitelist).'
    };
  }

  // 11. Ignore / Unignore Channels & Categories
  if (action === 'ignore_clear_all') {
    db.updateIgnoredChannels(guild.id, []);
    db.updateIgnoredCategories(guild.id, []);
    return { ok: true, action };
  }
  if (action === 'ignore_channel' || action === 'unignore_channel') {
    const ch = args.targetChannelIdOrName ? await resolveChannelEntity(guild, args.targetChannelIdOrName) : channel;
    if (!ch) return { ok: false, error: 'Target channel not found.' };
    const list = [...(db.getIgnoredChannels(guild.id) || [])];
    const next = action === 'ignore_channel' ? Array.from(new Set([...list, ch.id])) : list.filter(id => id !== ch.id);
    db.updateIgnoredChannels(guild.id, next);
    return { ok: true, action, channelId: ch.id, channelName: ch.name, ignoredCount: next.length };
  }
  if (action === 'ignore_category' || action === 'unignore_category') {
    const cat = await resolveChannelEntity(guild, args.targetChannelIdOrName, c => c?.type === ChannelType.GuildCategory);
    if (!cat) return { ok: false, error: 'Target category not found.' };
    const list = [...(db.getIgnoredCategories(guild.id) || [])];
    const next = action === 'ignore_category' ? Array.from(new Set([...list, cat.id])) : list.filter(id => id !== cat.id);
    db.updateIgnoredCategories(guild.id, next);
    return { ok: true, action, categoryId: cat.id, categoryName: cat.name, ignoredCount: next.length };
  }

  return { ok: false, error: `Unknown server_automation_manage action: ${action}` };
}

export async function executeAiToolCall(toolName, args = {}, context = {}) {
  const { message, guild, channel, member, user, client } = context;
  if (!guild || !user || !message) {
    return { ok: false, error: 'Server context unavailable for executing actions.' };
  }

  let result;
  if (toolName === 'voice_control') {
    result = await execVoiceControl(args, { message, guild, member, user });
  } else if (toolName === 'moderate_member') {
    result = await execModerateMember(args, { message, guild, channel, member, user, client });
  } else if (toolName === 'server_channel_manage') {
    result = await execChannelManage(args, { message, guild, channel, user });
  } else if (toolName === 'server_role_manage') {
    result = await execRoleManage(args, { message, guild, member, user });
  } else if (toolName === 'reaction_role_setup') {
    result = await execReactionRoleSetup(args, { message, guild, channel, user });
  } else if (toolName === 'server_config_action') {
    result = await execServerConfig(args, { message, guild, member, user });
  } else if (toolName === 'welcome_leave_manage') {
    result = await execWelcomeLeaveManage(args, { guild, user });
  } else if (toolName === 'announcement_manage') {
    result = await execAnnouncementManage(args, { message, guild, channel, member, user });
  } else if (toolName === 'message_manage') {
    result = await execMessageManage(args, { message, guild, channel, member, user });
  } else if (toolName === 'server_automation_manage') {
    result = await execServerAutomationManage(args, { message, guild, channel, member, user });
  } else if (toolName === 'run_athena_command') {
    result = await execAthenaCommandBridge(args, { message, guild, user });
  } else if (toolName === 'request_enuke') {
    result = await initiateEnukeChallenge({ message, args, deferReplyToAi: false });
  } else {
    result = { ok: false, error: `Unknown tool: ${toolName}` };
  }

  if (result?.ok && toolName !== 'request_enuke') {
    const actorTier = getUserTierName(guild, member || user);
    logToSecurityChannel(guild, {
      embeds: [
        new EmbedBuilder()
          .setColor(0x00e5ff)
          .setTitle('AI Channel Action Executed')
          .setDescription(`Executed **${toolName}** via AI conversation.`)
          .addFields(
            { name: 'Executor', value: `${cleanDisplayName(member?.displayName || user.username)} [${actorTier}]`, inline: true },
            { name: 'Channel', value: channel?.name ? `#${channel.name}` : 'Unknown', inline: true },
            { name: 'Action', value: `\`${args.action || args.commandName || args.mode || toolName}\``, inline: true }
          )
      ]
    }).catch(() => null);
  }

  return result;
}
