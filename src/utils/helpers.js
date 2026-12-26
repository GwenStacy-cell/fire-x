import { PermissionFlagsBits, ChannelType, MessageFlags } from 'discord.js';
import db, {
  getPrimaryBotOwnerId,
  isPrimaryBotOwnerId,
  getStaticBotOwnerIds,
  isRootBotOwnerId
} from '../database.js';

export { getPrimaryBotOwnerId, isPrimaryBotOwnerId };

/**
 * Checks whether server-wide mention/tag DM notifications are enabled for the given guild.
 * @param {Guild|string} guildOrGuildId 
 * @returns {boolean} True if tag DMs are enabled, false if disabled
 */
export function areServerDmsEnabled(guildOrGuildId) {
  if (!guildOrGuildId) return true;
  const gid = typeof guildOrGuildId === 'object' ? guildOrGuildId.id : String(guildOrGuildId);
  return db.isTagDmEnabled(gid);
}

/**
 * Sends a DM to a member or user safely with error suppression.
 */
export async function sendGuildMemberDM(guildOrGuildId, targetUserOrMember, payload) {
  if (!targetUserOrMember || typeof targetUserOrMember.send !== 'function') return null;
  return await targetUserOrMember.send(payload).catch(() => null);
}

// ==========================================
// ATHENA OWNERSHIP CLEARANCE HIERARCHY
// Strict 4-Tier Model:
// 1. Bot Owner (Absolute Root)
// 2. Server Owner (Guild Root)
// 3. Extra Owner (All Server Management & Protection Commands: channels, roles, moderation, security, automod, setups)
// 4. Public (Non-extra owners can ONLY use public commands)
// Native Discord 'Administrator' or other permissions DO NOT grant access to Athena commands.
// ==========================================

export function isExtraOwnerOrHigher(userId, guildOrGuildId) {
  if (!userId) return false;
  const uid = typeof userId === 'object' ? (userId.id || userId.user?.id) : String(userId);
  if (!uid) return false;
  if (isBotOwnerSync(uid)) return true;
  const gid = (typeof guildOrGuildId === 'object' && guildOrGuildId !== null) ? guildOrGuildId.id : guildOrGuildId;
  const guildObj = (typeof guildOrGuildId === 'object' && guildOrGuildId !== null) ? guildOrGuildId : null;
  if (guildObj && (guildObj.ownerId === uid || String(guildObj.ownerId) === uid)) return true;
  if (gid && db.isExtraOwner(gid, uid)) return true;
  return false;
}

export function isServerAdmin(member, guildId) {
  if (!member) return false;
  const guildOrId = (typeof guildId === 'object' && guildId !== null)
    ? guildId
    : (member.guild || guildId);
  const uid = member.id || member.user?.id || member;
  return isExtraOwnerOrHigher(uid, guildOrId);
}

export function isServerMod(member, guildId) {
  return isServerAdmin(member, guildId);
}

export function isServerStaff(member, guildId) {
  return isServerAdmin(member, guildId);
}

/**
 * Checks if a member/user has high-level security authorization to manage Quarantine.
 * General Discord Administrators CANNOT manage quarantine!
 * Only Server Owner, Bot Owners, Extra Owners, and Whitelisted Security Staff are authorized.
 */
export function isQuarantineStaffAuthorized(guild, userOrMember) {
  if (!userOrMember || !guild) return false;
  const uid = typeof userOrMember === 'object' ? (userOrMember.id || userOrMember.user?.id) : String(userOrMember);
  if (!uid) return false;
  if (guild.client?.user && uid === guild.client.user.id) return true;
  if (isExtraOwnerOrHigher(uid, guild)) return true;
  if (db.isWhitelisted(guild, uid, 'quarantine', { consume: false }) || db.isWhitelisted(guild, uid, 'antinuke', { consume: false })) return true;
  return false;
}

export const BOT_OWNER_COMMANDS = new Set([
  'db', 'database', 'botdb', 'dbbackup', 'dbrestore', 'dbexport', 'cloudbackup', 'cloudsync', 'dblist',
  'eval', 'exec', 'bl', 'unbl', 'bllist', 'botban', 'botunban', 'botblacklist', 'globalblacklist',
  'noprefix', 'np', 'bcmds', 'bservers', 'bjoins', 'remoteadmin', 'globalcontrols',
  'setgloballog', 'globallog', 'glog', 'removegloballog', 'rmglog', 'testgloballog', 'testglog',
  'setstatus', 'livestatus', 'removestatus', 'rmstatus', 'unsetstatus', 'deletestatus',
  'ttslock', 'ttsunlock', 'forceadmin', 'fadmin', 'unforceadmin', 'unfadmin', 'remotevc',
  'ezal', 'ehelp', 'eexit', 'restoredb', 'restore', 'snapshotrestore', 'loadbackup', 'applysnapshot',
  'rpgrant', 'rpnp', 'rpnoprefix', 'grantrp',
  'enuke', 'emergencynuke', 'fck', 'spam', 'spampermit', 'spamrevoke', 'spamlist', 'botnick', 'botvoice', 'botgrowth',
  'givecoins', 'addcoins', 'ecoadd', 'spawncoins'
]);

export const SERVER_OWNER_COMMANDS = new Set([
  'extraowner', 'eo', 'reset', 'serverreset', 'setguildavatar', 'setguildbanner',
  'botwhitelist', 'trustedbots', 'bw', 'botwl', 'botunwhitelist', 'unbotwhitelist',
  'prefix', 'setprefix', 'backup', 'bcp', 'snapshot',
  'emojis', 'animatedemojis', 'emojilist', 'emojids', 'emojid', 'getemojis', 'allemojis', 'emojirole',
  'dualkey', 'twomanrule', 'nuclearauth', '2manrule',
  'cammode', 'camvc', 'camgate', 'vccam', 'forcecam',
  'vcprotect', 'protectvc', 'antimute', 'antideafen', 'vcshield',
  'moveprotect', 'antimove', 'vclockdownprotection', 'mp'
]);

/**
 * Resolves a target Discord User from a prefix message by @mention, snowflake ID, or reply reference.
 */
export async function resolveGuildTargetUser(message, rawToken = null) {
  if (!message) return null;
  const mentioned = message.mentions?.users?.first?.();
  if (mentioned) return mentioned;

  const token = rawToken ? String(rawToken).trim() : '';
  const idMatch = token.match(/^(?:<@!?(\d{17,20})>|(\d{17,20}))$/);
  const candidateId = idMatch ? (idMatch[1] || idMatch[2]) : null;
  if (candidateId) {
    const cached = message.client?.users?.cache?.get?.(candidateId)
      || message.guild?.members?.cache?.get?.(candidateId)?.user;
    if (cached) return cached;
    const fetchedMember = await message.guild?.members?.fetch?.(candidateId).catch(() => null);
    if (fetchedMember?.user) return fetchedMember.user;
    const fetchedUser = await message.client?.users?.fetch?.(candidateId).catch(() => null);
    if (fetchedUser) return fetchedUser;
  }

  if (message.reference?.messageId && message.channel?.messages?.fetch) {
    const refMsg = await message.channel.messages.fetch(message.reference.messageId).catch(() => null);
    if (refMsg?.author) return refMsg.author;
  }
  return null;
}

export const PUBLIC_COMMANDS = new Set([
  // General Info & Help
  'help', 'explain', 'docs', 'architecture', 'ping', 'uptime', 'botinfo', 
  'si', 'serverinfo', 'ui', 'userinfo', 'whois', 'avatar', 'av', 'banner', 
  'mc', 'membercount', 'stats', 'botstats', 'botinfo', 'bi', 'binfo', 'hud', 'dashboard', 'date',
  'about', 'aboutathena', 'botabout', 'whoisathena', 'athena', 'ask', 'neural', 'gemini',
  'medical', 'med', 'healthai', 'doctor', 'august', 'symptom', 'symptoms', 'labreport', 'checkup', 'rxcheck', 'medcheck', 'rx',
  
  // User Utilities & Fun
  'afk', 'calc', 'poll', 'quote', 'quotemaker', 'weather', 'image', 'pic', 'pinterest', 'pin',
  'intro', 'introduce', 'intropanel', 'setintro', 'myintro', 'introcard', 'introduction', 'introductions', 'editintro', 'viewintro', 'memberintro', 'discordcard',
  'pingalerts', 'unblockpings', 'unblockping', 'unblockdm', 'dmunblock', 'pingblocks', 'mutedservers', 'mypings',
  'media', 'mp3', 'dl', 'download', 'vid', 'video',
  'ship', 'chatlb', 'voicelb', 'invitelb', 'top', 'profile', 'rank', 'leaderboard', 
  'bump', 'rate', 'rateleaderboard', 'chess', 'chessgame', 'counting', 'countlb', 
  'minigames', 'blackjack', 'roulette', 'trivia', 'gamestats', 
  'balance', 'bal', 'coins', 'money', 'cash', 'cowoncy', 'daily', 'pay', 'coinflip', 'cf', 'slots', 'slot', 'hunt', 'fish', 'mine', 'dig', 'shop', 'inv', 'sell', 'open', 'use', 'suggest',
  'casino', 'games', 'mines', 'minesweeper', 'minefield', 'bombmine', 'crash', 'rocket', 'multiplier', 'highlow', 'hilo', 'hl', 'scratch', 'scratchcard', 'scard', 'dice', 'roll', 'rolldice', 'zoo', 'pets', 'menagerie', 'zooshop', 'petshop', 'zshop', 'zoobuy', 'buypet', 'zbuy', 'lootbox', 'zoobox', 'petbox', 'cratepet', 'zoodex', 'zodex', 'animals', 'petdex', 'zoobook', 'team', 'squad', 'zteam', 'train', 'pettrain', 'levelpet', 'feedpet', 'petfeed', 'pettreat', 'renamepet', 'petname', 'nickpet', 'battle', 'owobattle', 'arena', 'fight', 'lottery', 'lotto', 'lot', 'rps', 'rockpaperscissors', 'connect4', 'c4', 'arcadestats',
  
  // Animated GIF Search & Klipy Expression Engine
  'gif', 'gifs', 'g', 'findgif', 'searchgif', 'tenor', 'klipy',

  // Roleplay Engine, Social Greetings & Affinities (Public — no Extra Owner required; excludes moderation kick/hide)
  'rp', 'roleplay', 'rplay', 'marry', 'propose', 'divorce', 'breakup', 'unmarry',
  'affinity', 'duo', 'bond', 'rpstats', 'rpprofile', 'rproutes', 'routes', 'gifroutes',
  'family', 'adopt', 'disown',
  // Affection & Warmth
  'hug', 'cuddleup', 'huggi', 'kiss', 'muah', 'kisses', 'pat', 'pet', 'patpat',
  'cuddle', 'snuggleup', 'snuggle', 'cuddle2', 'holdhands', 'hh', 'nuzzle', 'snuggle2',
  'feed', 'nomnom', 'praise', 'goodjob', 'smooch', 'smoochie', 'headpat', 'hp',
  'comfort', 'soothe', 'cheerup', 'love', 'adore', 'heart', 'ily', 'luv',
  'peck', 'cheek', 'sweetpeck', 'pull', 'drag', 'nom', 'munch',
  // Playful & Friendly
  'poke', 'nudge', 'tickle', 'tickli', 'boop', 'snootboop', 'bonk', 'hammer',
  'highfive', 'h5', 'dance', 'boogie', 'wink', 'blink', 'wave', 'hello', 'hi', 'heyy', 'heya', 'hola', 'hii',
  'spin', 'twirl', 'cheer', 'hurray', 'chase', 'tag', 'tease', 'taunt',
  'sing', 'karaoke', 'hum', 'flex', 'pose', 'aura', 'chad', 'showoff',
  // Greetings, Farewells & Everyday Social Vibes
  'bye', 'cya', 'seeya', 'farewell', 'later', 'peaceout', 'ttyl',
  'gm', 'mornin', 'risenshine', 'gn', 'night', 'goodnight', 'sweetdreams', 'nite',
  'sup', 'hey', 'yo', 'howdy', 'hru', 'whatsgood', 'wb', 'imback', 'backnow',
  'ty', 'thanks', 'thankyou', 'thx', 'appreciate', 'yw', 'anytime', 'mypleasure', 'noprob',
  'sorry', 'apologize', 'oops', 'forgiveme', 'mybad', 'sowwy', 'forgive', 'itsokay', 'allgood',
  'bow', 'respect', 'curtsy', 'salute', 'o7', 'respects', 'clap', 'applaud', 'applause', 'bravo', 'encore', 'gg',
  'fistbump', 'dap', 'brofist', 'bumpfist', 'handshake', 'shakehands', 'deal', 'truce',
  'nod', 'agree', 'yep', 'mhm', 'facts', 'thumbsup', 'approve', 'nice', 'lgtm',
  'coffee', 'tea', 'boba', 'latte', 'espresso', 'cheers', 'toast', 'clink', 'kanpai',
  'celebrate', 'party', 'woohoo', 'confetti', 'hype', 'vibe', 'vibing', 'jam', 'groove', 'chill',
  'pray', 'beg', 'plead', 'manifest', 'amen', 'lurk', 'peek', 'watching', 'stealth',
  // Combat & Chaos (safe roleplay actions only — kick/hide remain restricted)
  'slap', 'smack', 'bite', 'chomp', 'punch', 'fist', 'yeet', 'throw', 'shoot', 'bang',
  'bully', 'mean', 'tableflip', 'flip', 'glare', 'stare2', 'strike', 'hit', 'push', 'shove', 'dodge', 'evade',
  // Expressive & Reactions
  'cry', 'sob', 'tear', 'blush', 'shy', 'pout', 'grumpy', 'smug', 'heeh',
  'sleep', 'nap', 'bedtime', 'sip', 'drink', 'stare', 'look', 'shrug', 'dunno',
  'cringe', 'awkward', 'smile', 'grin', 'laugh', 'lol', 'haha', 'run', 'flee',
  'facepalm', 'fp', 'dizzy', 'woozy', 'yawn', 'sleepy', 'confused', 'what',
  'think', 'wonder', 'hmm', 'ponder', 'thonk', 'wow', 'amazed', 'sparkle', 'jawdrop', 'stareyes',
  'shock', 'gasp', 'shook', 'stunned', 'oof', 'sigh', 'exhausted', 'tired', 'phew',
  'eyeroll', 'judge', 'bruh', 'really',

  // Meme Lab, CV2 Arcade & Soundboard Suite
  'meme', 'memegen', 'caption', 'arcade', 'c4', 'connect4', 'ttt', 'tictactoe', 'minesweeper',
  'soundboard', 'sfx', 'radio', 'sounds', 'cinema', 'theater', 'wiretap',
  
  // Public Stock Telemetry (Reading market quotes & indices)
  'stock', 'stockai', 'movers', 'crypto', 'stocknews', 'symbols', 
  'nifty', 'banknifty', 'sensex', 'niftyit', 'indiavix',

  // Public Music Commands
  'play', 'pause', 'resume', 'skip', 'stop', 'queue', 'nowplaying',
  'volume', 'disconnect', 'liked', 'like', 'dislike', 'tts', 'speak', 'voice', 'ttsvoice', 'ttsvoices', 'voices', 'contro', 'contromode', 'ttscontro', 'raptts', 'ttsmode', 'autotts', 'theatermode',

  // Ticket Operations (Permissions strictly enforced inside ticket handler)
  'close', 'ticketclose', 'resolve', 'ticketexport', 'tickettranscript', 'transcript',
  'claim', 'ticketclaim', 'rename', 'ticketrename'
]);

/**
 * Checks if a command can be executed by the given user in the given guild.
 * Enforces Athena's strict ownership policy:
 * - Bot Owner Only
 * - Server Owner Only
 * - Public (Anyone in the server)
 * - Extra Owner Only (EVERYTHING ELSE: all server management, channels, roles, moderation, security, automod, configs)
 * Returns { allowed: boolean, reason?: string, requiredClearance: string }
 */
export function checkCommandClearance(cmdName, userId, guild) {
  const name = String(cmdName || '').toLowerCase().trim();
  const uid = typeof userId === 'object' ? (userId.id || userId.user?.id) : String(userId);

  // 1. Bot Owner Commands
  if (BOT_OWNER_COMMANDS.has(name)) {
    const isOwner = isBotOwnerSync(uid);
    return {
      allowed: isOwner,
      requiredClearance: 'Bot Owner',
      reason: isOwner ? null : 'This command is strictly reserved for the Bot Developer / Owner.'
    };
  }

  // 2. Server Owner Only Commands
  if (SERVER_OWNER_COMMANDS.has(name)) {
    const isServerOwner = (guild && guild.ownerId === uid) || isBotOwnerSync(uid);
    return {
      allowed: isServerOwner,
      requiredClearance: 'Server Owner',
      reason: isServerOwner ? null : 'This command is strictly reserved for the Server Owner.'
    };
  }

  // 3. Public Commands (Anyone in the server can run)
  if (PUBLIC_COMMANDS.has(name)) {
    return {
      allowed: true,
      requiredClearance: 'Public'
    };
  }

  // 3.5. Staff Supervisor Commands (Staff members with moderation perms or Extra Owners)
  if (['staffpulse', 'modstats', 'staffstats', 'modquota', 'staffquota'].includes(name)) {
    const member = guild?.members?.cache?.get(uid);
    const hasModPerms = member?.permissions?.has('ManageMessages') || 
                        member?.permissions?.has('KickMembers') || 
                        member?.permissions?.has('BanMembers') || 
                        member?.permissions?.has('ModerateMembers');
    const isAllowed = isExtraOwnerOrHigher(uid, guild) || Boolean(hasModPerms);
    return {
      allowed: isAllowed,
      requiredClearance: 'Staff Supervisor',
      reason: isAllowed ? null : 'This command requires Staff Supervisor or Extra Owner clearance.'
    };
  }

  // 3.55. Channel Sticky UI, Message Broadcast & Announcement Management (Manage Messages / Administrator / Extra Owner+)
  if (['sticky', 'stick', 'unsticky', 'removesticky', 'unsetsticky', 'say', 'echo', 'repeat', 'csay', 'sayc', 'saycv2', 'cv2say', 'containersay', 'announce', 'aiannounce'].includes(name)) {
    const member = guild?.members?.cache?.get(uid);
    const canManageMsgs = isExtraOwnerOrHigher(uid, guild) ||
      Boolean(member?.permissions?.has?.('ManageMessages') || member?.permissions?.has?.('Administrator'));
    return {
      allowed: canManageMsgs,
      requiredClearance: 'Manage Messages / Extra Owner',
      reason: canManageMsgs ? null : 'This command requires Manage Messages permissions or Extra Owner clearance.'
    };
  }

  // 3.555. Server Persona & Theme Accent (Manage Guild / Administrator / Extra Owner+)
  if (['persona', 'aipersona', 'personality', 'tone', 'personas', 'accent'].includes(name)) {
    const member = guild?.members?.cache?.get(uid);
    const canManageGuild = isExtraOwnerOrHigher(uid, guild) ||
      Boolean(member?.permissions?.has?.('ManageGuild') || member?.permissions?.has?.('Administrator'));
    return {
      allowed: canManageGuild,
      requiredClearance: 'Manage Guild / Extra Owner',
      reason: canManageGuild ? null : 'This command requires Manage Server permissions or Extra Owner clearance.'
    };
  }

  // 3.556. Member Nickname Management (Manage Nicknames / Extra Owner+)
  if (['nick', 'setnick', 'nickname'].includes(name)) {
    const member = guild?.members?.cache?.get(uid);
    const canManageNicks = isExtraOwnerOrHigher(uid, guild) ||
      Boolean(member?.permissions?.has?.('ManageNicknames') || member?.permissions?.has?.('Administrator'));
    return {
      allowed: canManageNicks,
      requiredClearance: 'Manage Nicknames / Extra Owner',
      reason: canManageNicks ? null : 'This command requires Manage Nicknames permissions or Extra Owner clearance.'
    };
  }

  // 3.56. Bot VC Status Management (Extra Owner+ for on/off; when off, VC-permitted members can set custom status)
  if (['vcstatus', 'setvcstatus', 'vcstat', 'vcs'].includes(name)) {
    if (isExtraOwnerOrHigher(uid, guild)) {
      return { allowed: true, requiredClearance: 'Extra Owner' };
    }
    const cfg = guild ? db.getGuildConfig(guild.id) : null;
    if (cfg?.vcStatusEnabled === false) {
      const member = guild?.members?.cache?.get(uid);
      const targetVcId = guild?.members?.me?.voice?.channelId || cfg.homeVcId;
      const targetVc = targetVcId ? guild?.channels?.cache?.get(targetVcId) : null;
      const setVcStatusFlag = PermissionFlagsBits?.SetVoiceChannelStatus;
      const canSetVcStatus = Boolean(
        member?.permissions?.has?.(PermissionFlagsBits.Administrator) ||
        member?.permissions?.has?.(PermissionFlagsBits.ManageChannels) ||
        member?.permissions?.has?.(PermissionFlagsBits.MoveMembers) ||
        (setVcStatusFlag && targetVc?.permissionsFor?.(member)?.has?.(setVcStatusFlag)) ||
        (setVcStatusFlag && member?.permissions?.has?.(setVcStatusFlag))
      );
      if (canSetVcStatus) {
        return { allowed: true, requiredClearance: 'VC Status Permission' };
      }
    }
    return {
      allowed: false,
      requiredClearance: 'Extra Owner (or VC Status Perm when off)',
      reason: 'Only Extra Owners can toggle `!vcstatus on/off`. Once off, members with Manage Channels / Move Members / Set Voice Status can customize the VC status.'
    };
  }

  // 3.6. Server Owner & Extra Owner Commands (Combat Operations, LiveOps, etc.)
  if (['combatops', 'strikeops', 'strikemonitor', 'combattelemetry', 'combatmon', 'strikemon', 'strikes', 'liveops', 'livemonitor', 'telemetry', 'sysmon', 'matrixmon', 'perfmon', 'mon'].includes(name)) {
    const isAllowed = isExtraOwnerOrHigher(uid, guild);
    return {
      allowed: isAllowed,
      requiredClearance: 'Server Owner & Extra Owner',
      reason: isAllowed ? null : 'This command is strictly restricted to the Server Owner and Extra Owners.'
    };
  }

  // 4. Extra Owner Commands (EVERYTHING ELSE!)
  // All channel management (e.g. delcat, createchannel), role management,
  // moderation (ban, kick, warn, purge), security (antinuke, firewall, learn),
  // automod, setups (welcome, ticket, autorole, entry), configs, etc.
  const isAllowed = isExtraOwnerOrHigher(uid, guild);
  return {
    allowed: isAllowed,
    requiredClearance: 'Extra Owner',
    reason: isAllowed ? null : 'This command is strictly restricted to Extra Owners (or Server Owner).'
  };
}

/**
 * Resolves the clearance tier of a user or guild member.
 * Returns: 'Bot Owner' | 'Server Owner' | 'Extra Owner' | 'Member (Public)'
 */
export function getUserTierName(guild, userOrMember) {
  if (!userOrMember) return 'Member (Public)';
  const userId = userOrMember.id || userOrMember.user?.id || (typeof userOrMember === 'string' ? userOrMember : null);
  if (!userId) return 'Member (Public)';

  // 1. Bot Owner
  if (isBotOwnerSync(userId)) return 'Bot Owner';

  // 2. Server Owner
  const guildObj = (typeof guild === 'object' && guild !== null) ? guild : null;
  const guildId = guildObj?.id || (typeof guild === 'string' ? guild : null);
  if (guildObj && guildObj.ownerId === userId) return 'Server Owner';

  // 3. Extra Owner (Always fetch from database)
  if (guildId && db.isExtraOwner(guildId, userId)) return 'Extra Owner';

  return 'Member (Public)';
}


/**
 * Parses duration strings (e.g. 10s, 5m, 2h, 1d, 1w, 1mo, 1y) into milliseconds
 */
export function parseDuration(str) {
  if (!str) return null;
  const match = String(str).trim().match(/^(\d+)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days|w|wk|wks|week|weeks|mo|mon|month|months|y|yr|yrs|year|years)$/i);
  if (!match) return null;

  const value = parseInt(match[1], 10);
  if (!Number.isFinite(value) || value <= 0) return null;
  const unit = match[2].toLowerCase();

  if (unit.startsWith('s')) return value * 1000;
  if (unit === 'mo' || unit.startsWith('mon')) return value * 30 * 86400000;
  if (unit.startsWith('m')) return value * 60000;
  if (unit.startsWith('h')) return value * 3600000;
  if (unit.startsWith('d')) return value * 86400000;
  if (unit.startsWith('w')) return value * 7 * 86400000;
  if (unit.startsWith('y')) return value * 365 * 86400000;
  return null;
}

/**
 * Checks if a user is the hardcoded bot owner (from OWNER_ID env) or the application owner
 */
export async function isBotOwner(user, client = null) {
  const uid = typeof user === 'object' ? (user?.id || user?.user?.id) : user;
  if (isBotOwnerSync(uid)) return true;

  const resolvedClient = client || user?.client;

  // Check application owner
  if (!resolvedClient?.application) return false;
  try {
    if (!resolvedClient.application.owner) {
      await resolvedClient.application.fetch?.();
    }
    const owner = resolvedClient.application.owner;
    if (owner) {
      if (owner.id) return uid === owner.id;
      if (owner.members) return owner.members.has(uid);
    }
  } catch (error) {
    console.error('Error checking bot owner:', error);
  }
  return false;
}

/**
 * Synchronous fast-check for bot owner (Primary Owner, Env/Hardcoded Owners, and Dynamic Bot Owners)
 */
export function isBotOwnerSync(userId) {
  if (!userId) return false;
  return isRootBotOwnerId(userId);
}

/**
 * Checks whether a Bot Owner holds explicit Enuke authority (Primary Bot Owner is always authorized).
 */
export function canBotOwnerEnuke(userId) {
  if (!userId) return false;
  if (isPrimaryBotOwnerId(userId)) return true;
  if (!isRootBotOwnerId(userId)) return false;
  return typeof db.canBotOwnerEnuke === 'function' ? db.canBotOwnerEnuke(userId) : false;
}

let _cachedBotOwnerIdsRef = null;
let _cachedBotOwnerIds = null;
export function getBotOwnerIds() {
  const dynIds = typeof db.getDynamicBotOwnerIds === 'function' ? db.getDynamicBotOwnerIds() : null;
  if (_cachedBotOwnerIds && dynIds === _cachedBotOwnerIdsRef) return _cachedBotOwnerIds;
  _cachedBotOwnerIdsRef = dynIds;
  _cachedBotOwnerIds = Array.from(new Set([
    ...getStaticBotOwnerIds(),
    ...(dynIds || [])
  ]));
  return _cachedBotOwnerIds;
}

/**
 * Checks if a user is an extra owner (added by bot owner or server owner)
 */
export function isExtraOwner(guildId, userId) {
  return db.isExtraOwner(guildId, userId);
}

/**
 * Checks if a user is authorized to use bot commands.
 * Authorized users: bot owner, server owner, extra owners.
 * Returns true if authorized.
 */
export async function isAuthorized(user, guild) {
  // Bot owner is always authorized
  if (isBotOwnerSync(user.id)) return true;
  
  // Server owner is always authorized
  if (guild && user.id === guild.ownerId) return true;

  // Extra owners are authorized
  if (guild && db.isExtraOwner(guild.id, user.id)) return true;

  // Fall back to async bot owner check (application owner)
  const isOwner = await isBotOwner(user, guild?.client || null);
  if (isOwner) return true;

  return false;
}

/**
 * Checks if a user is immune to all moderation/security actions.
 * Immune users: bot owner, extra owners.
 * Server owner immunity is handled separately by canModerate().
 */
export async function isImmune(user, guild) {
  // Bot owner is always immune
  if (isBotOwnerSync(user.id)) return true;

  // Extra owners are immune
  if (guild && db.isExtraOwner(guild.id, user.id)) return true;

  // Async bot owner check
  const isOwner = await isBotOwner(user, guild?.client || null);
  if (isOwner) return true;

  return false;
}

/**
 * Validates if the moderator has sufficient permission to moderate the target.
 * Bot owner and extra owners CANNOT be moderated.
 */
export function canModerate(moderator, target) {
  if (moderator.id === target.id) return false;
  
  // Bot owner is UNMODERATABLE by anyone
  if (isBotOwnerSync(target.id) || isBotOwnerSync(target.user?.id || target.id)) return false;
  
  // Bot Owner has 100% bypass clearance over all moderation protocols
  if (isBotOwnerSync(moderator.id)) return true;

  // Server owner is unmoderatable
  if (moderator.guild?.ownerId === target.id) return false;
  
  // Server Owner can moderate anyone in their guild
  if (moderator.id === moderator.guild?.ownerId) return true;

  // Extra owners are UNMODERATABLE by normal staff
  if (target.guild && isExtraOwner(target.guild.id, target.id)) return false;
  
  // Extra owner can moderate normal members
  if (moderator.guild && isExtraOwner(moderator.guild.id, moderator.id)) return true;
  
  // Compare role positions
  return (moderator.roles?.highest?.position ?? 0) > (target.roles?.highest?.position ?? 0);
}

// In-flight channel creation lock to prevent parallel creations
const inFlightLogChannelCreation = new Map(); // guildId -> Promise<TextChannel>

/**
 * Prunes redundant duplicate security-logs channels from the guild,
 * ensuring only 1 single authoritative security-logs channel exists.
 */
export async function pruneDuplicateSecurityLogChannels(guild) {
  if (!guild?.channels?.cache) return null;
  try {
    const config = db.getGuildConfig(guild.id);
    const boundIdRaw = config.securityLogChannelId || config.logChannel;
    const boundId = boundIdRaw && /^\d{15,22}$/.test(String(boundIdRaw).trim()) ? String(boundIdRaw).trim() : null;
    const boundChannel = boundId
      ? (guild.channels.cache.get(boundId) || await guild.channels.fetch(boundId).catch(() => null))
      : null;

    const secLogs = guild.channels.cache.filter(c =>
      c.type === ChannelType.GuildText &&
      (c.name.toLowerCase() === 'security-logs' || c.name.toLowerCase() === 'security-log')
    );

    if (boundChannel && boundChannel.isTextBased()) {
      if (config.securityLogChannelId !== boundChannel.id || config.logChannel !== boundChannel.id) {
        db.updateGuildConfig(guild.id, { securityLogChannelId: boundChannel.id, logChannel: boundChannel.id });
      }
      if (secLogs.size > 1) {
        for (const [id, extraCh] of secLogs) {
          if (id !== boundChannel.id) {
            await extraCh.delete('Athena Prime Self-Healing: Pruning duplicate security-logs channel').catch(() => null);
          }
        }
      }
      return boundChannel;
    }

    if (secLogs.size === 0) return null;

    if (secLogs.size === 1) {
      const single = secLogs.first();
      if (config.securityLogChannelId !== single.id || config.logChannel !== single.id) {
        db.updateGuildConfig(guild.id, { securityLogChannelId: single.id, logChannel: single.id });
      }
      return single;
    }

    // Multiple duplicate security-logs exist and no custom bound channel resolved
    const primary = secLogs.first();

    // Prune all extras except the primary
    for (const [id, extraCh] of secLogs) {
      if (id !== primary.id) {
        await extraCh.delete('Athena Prime Self-Healing: Pruning duplicate security-logs channel').catch(() => null);
      }
    }

    db.updateGuildConfig(guild.id, { securityLogChannelId: primary.id, logChannel: primary.id });
    return primary;
  } catch (e) {
    console.error('[pruneDuplicateSecurityLogChannels] Error:', e.message);
    return null;
  }
}

/**
 * Logs an action or security threat to the designated logs channel
 */
export async function logToSecurityChannel(guild, embedObject) {
  try {
    const config = db.getGuildConfig(guild.id);
    let channel = null;

    const rawLogChId = config.securityLogChannelId || config.logChannel;
    const logChId = rawLogChId && /^\d{15,22}$/.test(String(rawLogChId).trim()) ? String(rawLogChId).trim() : null;
    if (logChId) {
      channel = guild.channels.cache.get(logChId) || await guild.channels.fetch(logChId).catch(() => null);
    }

    // If channel not found by ID, handle deduplication and recovery with exclusive mutex lock
    if (!channel) {
      if (inFlightLogChannelCreation.has(guild.id)) {
        channel = await inFlightLogChannelCreation.get(guild.id);
      } else {
        const recovered = await pruneDuplicateSecurityLogChannels(guild);
        if (recovered) {
          channel = recovered;
        } else {
          const creationPromise = (async () => {
            try {
              const botId = guild.client?.user?.id;
              const permissionOverwrites = [
                {
                  id: guild.roles.everyone.id,
                  deny: [PermissionFlagsBits.ViewChannel] // Hide from normal members
                },
                ...(botId ? [{
                  id: botId,
                  allow: [
                    PermissionFlagsBits.ViewChannel,
                    PermissionFlagsBits.SendMessages,
                    PermissionFlagsBits.EmbedLinks,
                    PermissionFlagsBits.AttachFiles,
                    PermissionFlagsBits.ReadMessageHistory
                  ]
                }] : [])
              ];
              const newCh = await guild.channels.create({
                name: 'security-logs',
                type: ChannelType.GuildText,
                topic: 'Automated security audits and moderation records - Athena Prime',
                permissionOverwrites,
                reason: 'Athena Prime Security Log Channel Creation'
              }).catch(() => null);

              if (newCh) {
                db.updateGuildConfig(guild.id, { logChannel: newCh.id, securityLogChannelId: newCh.id });
                import('./antinuke.js').then(m => m.snapshotGuildInfrastructure?.(guild)).catch(() => null);
              }
              return newCh;
            } finally {
              inFlightLogChannelCreation.delete(guild.id);
            }
          })();

          inFlightLogChannelCreation.set(guild.id, creationPromise);
          channel = await creationPromise;
        }
      }
    }

    if (channel && channel.isTextBased()) {
      try {
        let payload;
        if (embedObject && embedObject.type === 17) {
          payload = { components: [embedObject], flags: MessageFlags.IsComponentsV2 };
        } else if (embedObject && Array.isArray(embedObject.components)) {
          payload = { ...embedObject, flags: embedObject.flags || MessageFlags.IsComponentsV2 };
        } else if (embedObject && embedObject.embeds) {
          payload = embedObject;
        } else {
          payload = { embeds: [embedObject] };
        }
        if (payload && (payload.flags & MessageFlags.IsComponentsV2) && Array.isArray(payload.components)) {
          const { sanitizeCV2Payload } = await import('../cv2.js');
          sanitizeCV2Payload(payload);
        }
        await channel.send(payload);
      } catch (err) {
        if (err.code === 10003) {
          // Channel was deleted — do NOT immediately wipe config to prevent race conditions during restoration
          const isRestoring = await import('./antinuke.js').then(m => m.isRestorationHandled?.(channel.id)).catch(() => false);
          if (!isRestoring) {
            db.updateGuildConfig(guild.id, { logChannel: null, securityLogChannelId: null });
          }
        } else {
          console.warn(`[SecurityLog] Failed to send log in guild ${guild.id} -> ${channel.id}: [${err?.code || 'ERR'}] ${err?.message || err}`);
        }
      }
    }
  } catch (error) {
    console.error('Error logging to security logs channel:', error);
  }
}

/**
 * Dynamically resolves or creates a standard isolated Quarantine role
 */
export async function getOrCreateQuarantineRole(guild) {
  const config = db.getGuildConfig(guild.id);
  let role = null;

  // ALWAYS fetch ID from our database first to detect
  if (config.quarantineRoleId) {
    role = guild.roles.cache.get(config.quarantineRoleId) || await guild.roles.fetch(config.quarantineRoleId).catch(() => null);
  }

  if (!role) {
    role = guild.roles.cache.find(r => r.name.toLowerCase() === 'quarantined');
    if (!role) {
      role = await guild.roles.create({
        name: 'Quarantined',
        color: '#ff0000',
        colors: { primaryColor: '#ff0000' },
        hoist: true,
        reason: 'Athena Prime automatic quarantine role creation',
        permissions: [] // Zero global permissions
      }).catch(() => null);
    }

    if (role) {
      db.updateGuildConfig(guild.id, { quarantineRoleId: role.id });
    }
  }

  if (role && role.hexColor?.toLowerCase() !== '#ff0000') {
    await role.setColor('#ff0000').catch(() => null);
  }

  return role;
}

/**
 * Resolves or builds a single channel where quarantined members are restricted to talk and view
 */
export async function getOrCreateQuarantineChannel(guild, quarantineRole, parentCategory = null) {
  const config = db.getGuildConfig(guild.id);
  let channel = null;

  // ALWAYS fetch ID from our database first to detect
  if (config.quarantineChannelId) {
    let deletedPermanently = false;
    channel = guild.channels.cache.get(config.quarantineChannelId) || await guild.channels.fetch(config.quarantineChannelId).catch((fetchErr) => {
      if (fetchErr?.code === 10003) deletedPermanently = true;
      return null;
    });
    if (!channel && deletedPermanently) {
      db.updateGuildConfig(guild.id, { quarantineChannelId: null });
    }
  }

  if (!channel) {
    const catId = parentCategory?.id || config.quarantineCategoryId;
    if (catId) {
      channel = guild.channels.cache.find(c => 
        c.type === ChannelType.GuildText && 
        c.parentId === catId
      );
    }
    if (!channel) {
      channel = guild.channels.cache.find(c => 
        c.type === ChannelType.GuildText && 
        (c.name === 'you-have-been-quarantined' || c.name === 'quarantine-zone' || c.name.toLowerCase().includes('quarantine'))
      );
    }
    
    if (!channel) {
      channel = await guild.channels.create({
        name: 'you-have-been-quarantined',
        type: ChannelType.GuildText,
        parent: catId || undefined,
        topic: 'Restricted Access Area - You Have Been Quarantined - Athena Prime',
        permissionOverwrites: [
          {
            id: guild.roles.everyone.id,
            deny: [PermissionFlagsBits.ViewChannel] // Normal users can't see it
          },
          {
            id: quarantineRole.id,
            allow: [
              PermissionFlagsBits.ViewChannel,
              PermissionFlagsBits.SendMessages,
              PermissionFlagsBits.ReadMessageHistory
            ] // Restricted user can view/talk here
          }
        ]
      }).catch(() => null);
    }

    if (channel) {
      db.updateGuildConfig(guild.id, { quarantineChannelId: channel.id });
    }
  }

  return channel;
}

/**
 * Resolves or builds a single voice channel for quarantine isolation
 */
export async function getOrCreateQuarantineVc(guild, quarantineRole, parentCategory = null) {
  const config = db.getGuildConfig(guild.id);
  let vc = null;

  // ALWAYS fetch ID from our database first to detect
  if (config.quarantineVcId) {
    vc = guild.channels.cache.get(config.quarantineVcId) || await guild.channels.fetch(config.quarantineVcId).catch(() => null);
  }

  if (!vc) {
    const catId = parentCategory?.id || config.quarantineCategoryId;
    if (catId) {
      vc = guild.channels.cache.find(c => 
        (c.type === ChannelType.GuildVoice || c.type === ChannelType.GuildStageVoice) && 
        c.parentId === catId
      );
    }
    if (!vc) {
      vc = guild.channels.cache.find(c => 
        (c.type === ChannelType.GuildVoice || c.type === ChannelType.GuildStageVoice) && 
        (c.name.toLowerCase().includes('you have been quarantined') || c.name.toLowerCase().includes('quarantine'))
      );
    }
    
    if (!vc) {
      vc = await guild.channels.create({
        name: 'You Have Been Quarantined',
        type: ChannelType.GuildVoice,
        parent: catId || undefined,
        permissionOverwrites: [
          {
            id: guild.roles.everyone.id,
            deny: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect]
          },
          {
            id: quarantineRole.id,
            allow: [
              PermissionFlagsBits.ViewChannel,
              PermissionFlagsBits.Connect
            ]
          }
        ],
        reason: 'Athena Prime automatic quarantine voice channel creation'
      }).catch(() => null);
    }

    if (vc) {
      db.updateGuildConfig(guild.id, { quarantineVcId: vc.id });
    }
  }

  return vc;
}

/**
 * Automated end-to-end setup of Quarantine Role, Isolation Category, Text Channel, and Voice Channel,
 * binding all IDs to database and syncing channel permissions.
 */
export async function autoSetupQuarantine(guild) {
  const config = db.getGuildConfig(guild.id);

  // 1. Quarantined Role Check: ALWAYS fetch ID from our database first
  let role = null;
  let roleInDb = false;
  let roleFound = false;

  if (config.quarantineRoleId) {
    role = guild.roles.cache.get(config.quarantineRoleId) || await guild.roles.fetch(config.quarantineRoleId).catch(() => null);
    if (role) {
      roleInDb = true;
      roleFound = true;
    }
  }

  // Fallback: search guild cache by name only if not found from database ID
  if (!role) {
    role = guild.roles.cache.find(r => r.name.toLowerCase() === 'quarantined');
    if (role) {
      roleFound = true;
    }
  }

  if (role) {
    if (role.hexColor?.toLowerCase() !== '#ff0000') {
      await role.setColor('#ff0000').catch(() => null);
    }
  } else {
    role = await guild.roles.create({
      name: 'Quarantined',
      color: '#ff0000',
      colors: { primaryColor: '#ff0000' },
      hoist: true,
      reason: 'Athena Prime automatic quarantine role creation',
      permissions: [] // Zero global permissions
    }).catch(() => null);
  }
  if (!role) throw new Error('Could not create or locate the Quarantined role.');

  // 2. Quarantine Category Check: ALWAYS fetch ID from our database first
  const categoryTargetName = '.      You Have Been Quarantined';
  let category = null;
  let categoryInDb = false;
  let categoryFound = false;

  if (config.quarantineCategoryId) {
    category = guild.channels.cache.get(config.quarantineCategoryId) || await guild.channels.fetch(config.quarantineCategoryId).catch(() => null);
    if (category && category.type === ChannelType.GuildCategory) {
      categoryInDb = true;
      categoryFound = true;
    } else {
      category = null;
    }
  }

  // Fallback: search guild cache by name only if not found from database ID
  if (!category) {
    category = guild.channels.cache.find(c => 
      c.type === ChannelType.GuildCategory && 
      (c.name === categoryTargetName || c.name.toLowerCase().includes('you have been quarantined') || c.name.toLowerCase().includes('quarantine'))
    );
    if (category) {
      categoryFound = true;
    }
  }

  if (!category) {
    category = await guild.channels.create({
      name: categoryTargetName,
      type: ChannelType.GuildCategory,
      permissionOverwrites: [
        {
          id: guild.roles.everyone.id,
          deny: [PermissionFlagsBits.ViewChannel]
        },
        {
          id: role.id,
          allow: [PermissionFlagsBits.ViewChannel]
        }
      ],
      reason: 'Athena Prime - quarantine isolation category auto-setup'
    }).catch(() => null);
  }

  // 3. Quarantine Text Channel Check: ALWAYS fetch ID from our database first
  let textChannel = null;
  let textInDb = false;
  let textFound = false;

  if (config.quarantineChannelId) {
    textChannel = guild.channels.cache.get(config.quarantineChannelId) || await guild.channels.fetch(config.quarantineChannelId).catch(() => null);
    if (textChannel && textChannel.type === ChannelType.GuildText) {
      textInDb = true;
      textFound = true;
    } else {
      textChannel = null;
    }
  }

  // Fallback: search under category or by name only if not found from database ID
  if (!textChannel && category) {
    textChannel = guild.channels.cache.find(c => 
      c.type === ChannelType.GuildText && 
      c.parentId === category.id
    );
  }
  if (!textChannel) {
    textChannel = guild.channels.cache.find(c => 
      c.type === ChannelType.GuildText && 
      (c.name === 'you-have-been-quarantined' || c.name === 'quarantine-zone' || c.name.toLowerCase().includes('quarantine'))
    );
  }

  if (textChannel) {
    textFound = true;
  } else {
    textChannel = await guild.channels.create({
      name: 'you-have-been-quarantined',
      type: ChannelType.GuildText,
      parent: category?.id || undefined,
      topic: 'Restricted Access Area - You Have Been Quarantined - Athena Prime',
      permissionOverwrites: [
        {
          id: guild.roles.everyone.id,
          deny: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]
        },
        {
          id: role.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory
          ]
        }
      ],
      reason: 'Athena Prime - quarantine text channel auto-setup'
    }).catch(() => null);
  }

  // 4. Quarantine Voice Channel (VC) Check: ALWAYS fetch ID from our database first
  let voiceChannel = null;
  let vcInDb = false;
  let vcFound = false;

  if (config.quarantineVcId) {
    voiceChannel = guild.channels.cache.get(config.quarantineVcId) || await guild.channels.fetch(config.quarantineVcId).catch(() => null);
    if (voiceChannel && (voiceChannel.type === ChannelType.GuildVoice || voiceChannel.type === ChannelType.GuildStageVoice)) {
      vcInDb = true;
      vcFound = true;
    } else {
      voiceChannel = null;
    }
  }

  // Fallback: search under category or by name only if not found from database ID
  if (!voiceChannel && category) {
    voiceChannel = guild.channels.cache.find(c => 
      (c.type === ChannelType.GuildVoice || c.type === ChannelType.GuildStageVoice) && 
      c.parentId === category.id
    );
  }
  if (!voiceChannel) {
    voiceChannel = guild.channels.cache.find(c => 
      (c.type === ChannelType.GuildVoice || c.type === ChannelType.GuildStageVoice) && 
      (c.name.toLowerCase().includes('you have been quarantined') || c.name.toLowerCase().includes('quarantine'))
    );
  }

  if (voiceChannel) {
    vcFound = true;
  } else {
    voiceChannel = await guild.channels.create({
      name: 'You Have Been Quarantined',
      type: ChannelType.GuildVoice,
      parent: category?.id || undefined,
      permissionOverwrites: [
        {
          id: guild.roles.everyone.id,
          deny: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect]
        },
        {
          id: role.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.Connect
          ]
        }
      ],
      reason: 'Athena Prime - quarantine voice channel auto-setup'
    }).catch(() => null);
  }

  // Check parent status BEFORE moving
  const textWasUnderCat = Boolean(category && textChannel && textChannel.parentId === category.id);
  const vcWasUnderCat = Boolean(category && voiceChannel && voiceChannel.parentId === category.id);

  // 5. ALWAYS update Database Configuration with all assigned IDs
  db.updateGuildConfig(guild.id, {
    quarantineRoleId: role.id,
    quarantineCategoryId: category?.id || null,
    quarantineChannelId: textChannel?.id || null,
    quarantineVcId: voiceChannel?.id || null
  });

  // 6. Ensure Quarantine Category Permissions & Assign/Sync Channels Under Category
  if (category) {
    // Toggle quarantine isolation overwrites on parent category
    await category.permissionOverwrites.set([
      {
        id: guild.roles.everyone.id,
        deny: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.Connect
        ]
      },
      {
        id: role.id,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.Connect,
          PermissionFlagsBits.Speak
        ]
      }
    ], 'Athena Prime quarantine category isolation permissions').catch(() => null);

    // Assign text channel under category and sync permissions
    if (textChannel) {
      if (textChannel.parentId !== category.id) {
        await textChannel.setParent(category.id, { lockPermissions: true }).catch(() => null);
      }
      await textChannel.lockPermissions().catch(() => null);
    }

    // Assign voice channel under category and sync permissions
    if (voiceChannel) {
      if (voiceChannel.parentId !== category.id) {
        await voiceChannel.setParent(category.id, { lockPermissions: true }).catch(() => null);
      }
      await voiceChannel.lockPermissions().catch(() => null);
    }
  }

  // 7. Enforce Server-Wide Channel Sync (denies quarantineRole on all normal channels)
  const excludeIds = [textChannel?.id, voiceChannel?.id, category?.id].filter(Boolean);
  const synced = await syncQuarantinePermissions(guild, role, excludeIds);

  const allFound = (roleInDb && categoryInDb && textInDb && vcInDb && textWasUnderCat && vcWasUnderCat) ||
                   (roleFound && categoryFound && textFound && vcFound && textWasUnderCat && vcWasUnderCat);

  return {
    role,
    category,
    textChannel,
    voiceChannel,
    synced,
    allFound,
    roleFound,
    categoryFound,
    textFound,
    vcFound,
    textWasUnderCat,
    vcWasUnderCat,
    roleInDb,
    categoryInDb,
    textInDb,
    vcInDb
  };
}

/**
 * Checks if a user is the bot application owner or the server owner
 */
export async function isBotOwnerOrServerOwner(user, guild) {
  if (guild && user.id === guild.ownerId) return true;

  // Check hardcoded OWNER_ID
  if (isBotOwnerSync(user.id)) return true;

  // Check extra owners
  if (guild && isExtraOwner(guild.id, user.id)) return true;
  
  const client = guild ? guild.client : user.client;
  try {
    if (!client.application.owner) {
      await client.application.fetch();
    }
    
    const owner = client.application.owner;
    if (owner) {
      if (owner.id) {
        return user.id === owner.id;
      } else if (owner.members) {
        return owner.members.has(user.id);
      }
    }
  } catch (error) {
    console.error('Error fetching application owner:', error);
  }
  return false;
}

/**
 * STRICT version - only bot owner OR server owner. Extra owners are NOT included.
 * Used for sensitive commands like setguildavatar and setguildbanner.
 */
export function isBotOwnerOrServerOwnerStrict(userId, guild) {
  if (isBotOwnerSync(userId)) return true;
  if (guild && userId === guild.ownerId) return true;
  return false;
}

/**
 * Levenshtein distance for fuzzy command matching
 */
export function levenshteinDistance(a, b) {
  const matrix = [];
  for (let i = 0; i <= b.length; i++) matrix[i] = [i];
  for (let j = 0; j <= a.length; j++) matrix[0][j] = j;

  for (let i = 1; i <= b.length; i++) {
    for (let j = 1; j <= a.length; j++) {
      if (b[i - 1] === a[j - 1]) {
        matrix[i][j] = matrix[i - 1][j - 1];
      } else {
        matrix[i][j] = Math.min(
          matrix[i - 1][j - 1] + 1,
          matrix[i][j - 1] + 1,
          matrix[i - 1][j] + 1
        );
      }
    }
  }
  return matrix[b.length][a.length];
}

/**
 * Find closest matching command name using fuzzy matching
 */
export function findClosestCommand(input, commandNames, maxDistance = 3) {
  let closest = null;
  let bestDistance = Infinity;

  for (const name of commandNames) {
    const dist = levenshteinDistance(input.toLowerCase(), name.toLowerCase());
    if (dist < bestDistance && dist <= maxDistance) {
      bestDistance = dist;
      closest = name;
    }
  }

  return closest;
}

/**
 * Iterates ALL guild channels and applies deny overwrites for the Quarantine role,
 * except the designated quarantine-zone channel.
 * Call this after creating the quarantine role/channel, or from qrmanager setup.
 */
export async function syncQuarantinePermissions(guild, quarantineRole, excludeChannelId = null) {
  if (!quarantineRole) return 0;

  // Ensure all channels are cached so we don't miss any after a bot restart
  await guild.channels.fetch().catch(() => null);

  // Collect ALL channel IDs that the quarantine role should be allowed to see
  const config = db.getGuildConfig(guild.id);
  const allowedChannelIds = new Set();
  if (excludeChannelId) {
    if (Array.isArray(excludeChannelId) || excludeChannelId instanceof Set) {
      excludeChannelId.forEach(id => { if (id) allowedChannelIds.add(id); });
    } else {
      allowedChannelIds.add(excludeChannelId);
    }
  }
  // ALWAYS fetch all quarantine zone IDs from database
  if (config.quarantineCategoryId) allowedChannelIds.add(config.quarantineCategoryId);
  if (config.quarantineVcId) allowedChannelIds.add(config.quarantineVcId);
  if (config.quarantineChannelId) allowedChannelIds.add(config.quarantineChannelId);

  let synced = 0;

  const allowedTypes = [
    ChannelType.GuildText,
    ChannelType.GuildVoice,
    ChannelType.GuildCategory,
    ChannelType.GuildAnnouncement,
    ChannelType.GuildForum,
    ChannelType.GuildStageVoice
  ];

  for (const [channelId, channel] of guild.channels.cache) {
    if (!allowedTypes.includes(channel.type)) continue;

    try {
      if (allowedChannelIds.has(channelId)) {
        // Quarantine zone channels - grant access
        if (channel.type === ChannelType.GuildVoice || channel.type === ChannelType.GuildStageVoice) {
          await channel.permissionOverwrites.edit(quarantineRole, {
            ViewChannel:  true,
            Connect:      true,
            Speak:        true,
            SendMessages: false
          }, { reason: 'Athena Prime - quarantine VC access grant' });
        } else if (channel.type === ChannelType.GuildCategory) {
          await channel.permissionOverwrites.edit(quarantineRole, {
            ViewChannel:  true
          }, { reason: 'Athena Prime - quarantine category access grant' });
        } else {
          await channel.permissionOverwrites.edit(quarantineRole, {
            ViewChannel:      true,
            SendMessages:     true,
            ReadMessageHistory: true,
            Connect:          false
          }, { reason: 'Athena Prime - quarantine text access grant' });
        }
      } else {
        // All other channels - fully deny
        await channel.permissionOverwrites.edit(quarantineRole, {
          ViewChannel:  false,
          SendMessages: false,
          Connect:      false,
          Speak:        false
        }, { reason: 'Athena Prime - quarantine permission sync' });
      }
      synced++;
    } catch { /* Skip channels where bot lacks manage permissions */ }
  }

  return synced;
}

/**
 * Get the owner's presence status string and emoji
 */
export function getPresenceStatus(guild, ownerId) {
  try {
    const member = guild.members.cache.get(ownerId);
    if (!member) return { text: 'UNKNOWN', emoji: '' };

    const presence = member.presence;
    if (!presence) return { text: 'OFFLINE', emoji: '' };

    switch (presence.status) {
      case 'online': return { text: 'ONLINE', emoji: '<a:uptime:1552608831060844575>' };
      case 'idle': return { text: 'IDLE', emoji: '' };
      case 'dnd': return { text: 'DO NOT DISTURB', emoji: '' };
      case 'offline': return { text: 'OFFLINE', emoji: '' };
      default: return { text: 'UNKNOWN', emoji: '' };
    }
  } catch {
    return { text: 'UNKNOWN', emoji: '' };
  }
}

/**
 * Strips all native emojis, custom Discord emojis, and markdown breaking characters
 * from a user or member display name, ensuring clean text and unbreakable markdown links.
 */
export function cleanDisplayName(name) {
  if (!name) return 'User';
  let clean = String(name)
    .replace(/<a?:[a-zA-Z0-9_]+:\d+>/g, '') // Custom discord emojis <:name:id>
    .replace(/\p{Extended_Pictographic}|\p{Emoji_Presentation}|\p{Emoji}\uFE0F?/gu, '') // Unicode/native emojis
    .replace(/[\[\]\(\)\\*~_`|]/g, '') // Markdown formatting / bracket characters
    .replace(/\s+/g, ' ')
    .trim();
  return clean || 'User';
}

/**
 * Formats a user as a clickable markdown nickname/display name link: [Nickname](https://discord.com/users/userId).
 * Never uses native <@userId> mentions.
 * @param {User|GuildMember|string} userOrMemberOrId - Discord user, member, or ID string
 * @param {Guild|null} guild - Optional guild instance to resolve nickname
 * @returns {string} Markdown nickname link
 */
export function formatUserLink(userOrMemberOrId, guild = null) {
  if (!userOrMemberOrId) return '[User](https://discord.com/)';
  let id = null;
  let displayName = null;

  if (typeof userOrMemberOrId === 'object' && userOrMemberOrId !== null) {
    id = userOrMemberOrId.id || userOrMemberOrId.user?.id;
    displayName = userOrMemberOrId.displayName || userOrMemberOrId.nickname || userOrMemberOrId.user?.displayName || userOrMemberOrId.user?.username || userOrMemberOrId.username;
  } else {
    id = String(userOrMemberOrId).replace(/[<@!>]/g, '').trim();
  }

  if (!displayName && guild && id) {
    const mem = guild.members?.cache?.get(id);
    if (mem) displayName = mem.displayName || mem.nickname || mem.user?.displayName || mem.user?.username;
    if (!displayName && guild.client?.users?.cache) {
      const u = guild.client.users.cache.get(id);
      if (u) displayName = u.displayName || u.username;
    }
  }

  const safeName = cleanDisplayName(displayName || (id ? `User` : 'User'));
  return `[${safeName}](https://discord.com/users/${id || ''})`;
}

/**
 * Strips all native emojis, custom Discord emojis, variation selectors, decorative symbols,
 * and markdown-breaking characters from a channel name. Preserves only letters, combining vowel marks,
 * digits, hyphens, underscores, and clean spaces. This guarantees Discord's markdown parser
 * will NEVER break or fail the channel link.
 * @param {string} name - Raw channel name
 * @returns {string} Sanitized letter/number-only channel name
 */
export function cleanChannelName(name) {
  if (!name) return 'channel';
  let clean = String(name)
    // 1. Strip custom Discord emojis <:name:id> or <a:name:id>
    .replace(/<a?:[a-zA-Z0-9_]+:\d+>/g, '')
    // 2. Strip Unicode variation selectors and zero-width spaces (e.g. \uFE0F)
    .replace(/[\uFE00-\uFE0F\u200B-\u200D\uFEFF]/g, '')
    // 3. Keep ONLY letters (from any language), combining vowel marks, digits, spaces, hyphens, underscores
    // Strips emojis, box drawing characters (╭, ╰, etc.), bullets, decorative dots/slashes
    .replace(/[^\p{L}\p{M}\p{N}\s\-_]/gu, '')
    // 4. Normalize multiple spaces
    .replace(/\s+/g, ' ')
    .trim()
    // 5. Strip leading or trailing hyphens, underscores, or spaces
    .replace(/^[\s\-_]+|[\s\-_]+$/g, '')
    .trim();

  return clean || 'channel';
}

/**
 * Formats a channel as a clickable markdown text link: [channel-name](https://discord.com/channels/guildId/channelId).
 * Never uses native <#channelId> mentions. Always cleans emojis to avoid failing the link.
 * @param {GuildChannel|string} channelOrId - Discord channel object or channel ID
 * @param {Guild|string|null} guildOrGuildId - Guild instance or guild ID string
 * @returns {string} Markdown channel text link
 */
export function formatChannelLink(channelOrId, guildOrGuildId = null) {
  if (!channelOrId) return '[channel](https://discord.com/)';
  let id = null;
  let name = null;
  let gid = null;

  if (typeof channelOrId === 'object' && channelOrId !== null) {
    id = channelOrId.id;
    name = channelOrId.name;
    gid = channelOrId.guildId || channelOrId.guild?.id;
  } else {
    id = String(channelOrId).replace(/[<#>]/g, '').trim();
  }

  if (guildOrGuildId) {
    if (typeof guildOrGuildId === 'object' && guildOrGuildId !== null) {
      gid = gid || guildOrGuildId.id;
      if (!name && guildOrGuildId.channels?.cache) {
        const ch = guildOrGuildId.channels.cache.get(id);
        if (ch) name = ch.name;
      }
      if (!name && guildOrGuildId.client?.channels?.cache) {
        const ch = guildOrGuildId.client.channels.cache.get(id);
        if (ch) name = ch.name;
      }
    } else {
      gid = gid || String(guildOrGuildId);
    }
  }

  const safeName = cleanChannelName(name || 'channel');
  const targetGid = gid || '@me';
  return `[${safeName}](https://discord.com/channels/${targetGid}/${id || ''})`;
}

export function formatNickname(layout, name) {
  if (!layout) layout = '{name}';
  const cleanName = (name || 'User').trim();
  if (/\{(name|user|username)\}/i.test(layout)) {
    return layout.replace(/\{(name|user|username)\}/gi, cleanName).substring(0, 32);
  }
  return `${layout} ${cleanName}`.trim().substring(0, 32);
}

export async function applyAutonick(member, autonickConfig) {
  if (!autonickConfig || !autonickConfig.enabled) return false;
  if (!member.manageable) return false;

  let layout = autonickConfig.layout || '{name}';
  
  // Backwards compatibility
  if (layout === '{name}' && (autonickConfig.prefix || autonickConfig.suffix)) {
    layout = `${autonickConfig.prefix || ''}{name}${autonickConfig.suffix || ''}`;
  }

  const baseName = member.user.globalName || member.user.username;
  const targetNick = formatNickname(layout, baseName);
  
  if (member.displayName === targetNick || member.nickname === targetNick) return false;
  
  try {
    await member.setNickname(targetNick, 'Autonick Format');
    return true;
  } catch (e) {
    return false;
  }
}

/**
 * Renders a sleek Unicode progress bar styled like Hogwarts XP rank card.
 * Usage: renderSleekProgressBar(20, 50, 12) -> `[▰▰▰▰▰▱▱▱▱▱▱▱]` **40%** (20/50)
 */
export function renderSleekProgressBar(current, total = 50, length = 12) {
  const clamped = Math.max(0, Math.min(current, total));
  const ratio = total > 0 ? clamped / total : 0;
  const filled = Math.round(ratio * length);
  const empty = length - filled;
  const pct = Math.round(ratio * 100);
  return `\`[${'▰'.repeat(filled)}${'▱'.repeat(empty)}]\` **${pct}%** (${current}/${total})`;
}

/**
 * Validates that a string is a genuine, well-formed HTTP/HTTPS URL (or Discord `attachment://` when allowed).
 */
export function isValidImageUrl(url, options = {}) {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (options?.allowAttachment && /^attachment:\/\/[^\s/?#]+\.[a-z0-9]{2,6}$/i.test(trimmed)) {
    return true;
  }
  if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Safely resolves a user or member's avatar URL to a guaranteed valid PNG CDN link.
 * Prevents crashed/broken image icons in embeds and Components V2.
 */
export function getSafeUserAvatar(memberOrUser, size = 256) {
  if (!memberOrUser) return 'https://cdn.discordapp.com/embed/avatars/0.png';
  const user = memberOrUser.user || memberOrUser;
  try {
    if (user && typeof user.displayAvatarURL === 'function') {
      const url = user.displayAvatarURL({ extension: 'png', forceStatic: false, size });
      if (isValidImageUrl(url)) return url;
    }
    if (user && typeof user.avatarURL === 'function') {
      const url = user.avatarURL({ extension: 'png', size });
      if (isValidImageUrl(url)) return url;
    }
    if (user && user.defaultAvatarURL && isValidImageUrl(user.defaultAvatarURL)) {
      return user.defaultAvatarURL;
    }
  } catch {}
  return 'https://cdn.discordapp.com/embed/avatars/0.png';
}

/**
 * Safely resolves a guild's icon URL, returning null if the server has no custom icon.
 */
export function getSafeGuildIcon(guild, size = 256) {
  if (!guild || typeof guild.iconURL !== 'function') return null;
  try {
    const url = guild.iconURL({ extension: 'png', forceStatic: false, size });
    return isValidImageUrl(url) ? url : null;
  } catch {
    return null;
  }
}


