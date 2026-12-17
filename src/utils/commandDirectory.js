import { PermissionFlagsBits } from 'discord.js';
import { BOT_OWNER_COMMANDS, SERVER_OWNER_COMMANDS } from './helpers.js';

export function sanitizeWebPlainText(input) {
  return String(input || '')
    .replace(/<a?:[a-zA-Z0-9_]+:\d{15,22}>/g, '')
    .replace(/:target_blink:/gi, '')
    .replace(/^-#\s*/gm, '')
    .replace(/__\*\*|\*\*__/g, '')
    .replace(/\*\*/g, '')
    .replace(/__/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export const CONFIG_CATALOG = [
  {
    id: 'cfg_security_shields',
    label: 'Anti-Nuke Master & 32 Shields',
    category: 'Security & Defense',
    view: 'overview',
    targetId: null,
    commands: ['security', 'antinuke', 'firewall', 'unbypassable'],
    keywords: ['antinuke', 'shield', '32 modules', 'arm', 'disarm', '2fa', 'punishment', 'threshold'],
    description: 'Arm/disarm Master Security, configure all 32 Anti-Nuke modules, and view live firewall status.'
  },
  {
    id: 'cfg_whitelist_access',
    label: 'Whitelists, Extra Owners & Bot Immunity',
    category: 'Security & Defense',
    view: 'access',
    targetId: null,
    commands: ['whitelist', 'extraowner', 'botwhitelist', 'trust'],
    keywords: ['whitelist', 'extraowner', 'botwhitelist', 'immunity', 'wl'],
    description: 'Manage O(1) user & role whitelists, Extra Owners, and whitelisted bots.'
  },
  {
    id: 'cfg_automod_filters',
    label: 'AutoMod Toggles & Word Blacklist',
    category: 'AutoMod & Filters',
    view: 'controls',
    targetId: 'automodTogglesList',
    commands: ['automod', 'wordfilter', 'wf'],
    keywords: ['automod', 'antilink', 'antiinvite', 'antispam', 'antiflood', 'wordfilter', 'blacklist', 'toxicity'],
    description: 'Toggle link/invite/spam/flood/AI toxicity filters and edit blacklisted phrases.'
  },
  {
    id: 'cfg_allowed_links',
    label: 'Allowed Link Domains & Anti-GhostPing',
    category: 'AutoMod & Filters',
    view: 'controls',
    targetId: 'ctlLinksAllowCard',
    commands: ['linksallow', 'antilink', 'antighostping', 'agp'],
    keywords: ['linksallow', 'allowed links', 'domains', 'allowall', 'ghostping', 'agp', 'bypass roles'],
    description: 'Whitelist safe domains, toggle global invite/link overrides, configure bypass roles, and toggle Anti-GhostPing.'
  },
  {
    id: 'cfg_defense_posture',
    label: 'Raid Auto-Shield, Anomaly Guard, Dual-Key & ModMode',
    category: 'Security & Defense',
    view: 'controls',
    targetId: 'ctlDefensePostureCard',
    commands: ['raidmode', 'anomaly', 'dualkey', 'modmode', 'lockdown', 'unlockdown', 'emergency', 'panic'],
    keywords: ['raidmode', 'join velocity', 'anomaly', 'burstguard', 'dualkey', 'twomanrule', 'modmode', 'lockdown', 'panic'],
    description: 'Configure join-velocity Auto-Shield thresholds, staff anomaly soft-lock, Two-Man Dual-Key, and maintenance ModMode.'
  },
  {
    id: 'cfg_honeypot_tagdrag',
    label: 'Honeypot Trap, TagDrag & Time-Machine Backups',
    category: 'Security & Defense',
    view: 'controls',
    targetId: 'hpStatusPill',
    commands: ['honeypot', 'tagdrag', 'timemachine', 'snapshot', 'backup'],
    keywords: ['honeypot', 'canary', 'tagdrag', 'snapshot', 'timemachine', 'restore'],
    description: 'Deploy honeypot decoy tripwire, manage clan TagDrag rules, and create/restore infrastructure snapshots.'
  },
  {
    id: 'cfg_general_prefix',
    label: 'Prefix, Accent Color, Auth Tiers & Core Channels',
    category: 'Core Bot Settings',
    view: 'general',
    targetId: 'genPrefix',
    commands: ['prefix', 'accent', 'maxwarnings', 'config', 'auth', 'ignore', 'starboard', 'setsuggestions', 'setstatschannel'],
    keywords: ['prefix', 'accent', 'color', 'maxwarnings', 'auth', 'admin role', 'mod role', 'staff role', 'ignore', 'starboard', 'stats channel', 'rate', 'quote'],
    description: 'Set command prefix, embed hex color, warning cap, clearance roles, ignored channels, starboard, and utility channels.'
  },
  {
    id: 'cfg_voice_protection',
    label: 'VC Shield (!vcprotect), Move Protect & Cam Mode',
    category: 'Voice & JTC',
    view: 'jtc',
    targetId: 'jtcVoiceProtectionCard',
    commands: ['vcprotect', 'protectvc', 'antimute', 'antideafen', 'vcshield', 'moveprotect', 'antimove', 'mp', 'cammode'],
    keywords: ['vcprotect', 'mute protection', 'deafen protection', 'moveprotect', 'drag protection', 'cammode', 'camera vc'],
    description: 'Protect specific members against unauthorized Server Mute/Deafen/Disconnect/Drag and manage Camera-Only VCs.'
  },
  {
    id: 'cfg_jtc_homevc',
    label: '24/7 Home VC, Join-to-Create, VoiceRole & Bump',
    category: 'Voice & JTC',
    view: 'jtc',
    targetId: 'jtcHomeVcStatusLine',
    commands: ['sethomevc', 'unsethomevc', 'jtcsetup', 'jtc', 'voicerole', 'autovcstatus', 'bump', 'tier'],
    keywords: ['homevc', '24/7 vc', 'jtc', 'join to create', 'voicerole', 'vcstatus', 'bump', 'disboard', 'tier'],
    description: 'Bind 24/7 Home VC, configure JTC lobbies & categories, temporary VoiceRole, auto VC statuses, and bump reminders.'
  },
  {
    id: 'cfg_sticky_messages',
    label: 'Sticky Messages & Pinned UI Panels (!sticky)',
    category: 'Server Automations',
    view: 'automations',
    targetId: 'autoStickyCard',
    commands: ['sticky', 'unsticky', 'stick'],
    keywords: ['sticky', 'pin bottom', 'vcpanel sticky', 'unsticky', 'sticky ui', 'sticky footer'],
    description: 'Manage active sticky messages and pinned Components V2 UI cards (like VC Panel), create new stickies, or unset channels.'
  },
  {
    id: 'cfg_autonick',
    label: 'Auto-Nickname Enforcer (!autonick)',
    category: 'Server Automations',
    view: 'automations',
    targetId: 'autoNickCard',
    commands: ['autonick', 'nickformat'],
    keywords: ['autonick', 'nickname', 'tag prefix', 'suffix', 'layout'],
    description: 'Enable automatic join nickname formatting with custom prefix, suffix, and {name} layout template.'
  },
  {
    id: 'cfg_modmail_feeds',
    label: 'ModMail Bridge, Daily Stock, News Feeds & Birthdays',
    category: 'Server Automations',
    view: 'automations',
    targetId: 'autoBridgeFeedsCard',
    commands: ['modmail', 'mm', 'stock', 'dailystock', 'news', 'birthday', 'birthdays', 'setbirthday'],
    keywords: ['modmail', 'dm ticket', 'stock', 'nifty', 'news', 'rss', 'birthday'],
    description: 'Bind ModMail support bridge channel, toggle daily stock market digests, RSS news feeds, and birthday announcement channel.'
  },
  {
    id: 'cfg_welcome_leave',
    label: 'Welcome & Leave Message Builders',
    category: 'Community & Onboarding',
    view: 'welcome',
    targetId: null,
    commands: ['welcome', 'leave', 'farewell'],
    keywords: ['welcome', 'leave', 'greeting', 'farewell', 'pinterest embed', 'banner'],
    description: 'Design welcome and farewell cards with dynamic placeholders, colors, thumbnails, and banners.'
  },
  {
    id: 'cfg_autorole_verify',
    label: 'AutoRole, Vanity Rewards & Verification Gate',
    category: 'Community & Onboarding',
    view: 'autorole',
    targetId: null,
    commands: ['autorole', 'vanityrole', 'verify'],
    keywords: ['autorole', 'vanity', 'join role', 'captcha', 'verify'],
    description: 'Assign join roles, vanity status rewards, and configure verification gate challenges.'
  },
  {
    id: 'cfg_tickets',
    label: 'Support Tickets & Multi-Category Panel',
    category: 'Utilities & Support',
    view: 'tickets',
    targetId: null,
    commands: ['ticket', 'ticketpanel', 'tsetup', 'tclose'],
    keywords: ['ticket', 'support panel', 'transcript', 'claim', 'staff role'],
    description: 'Set up ticket categories, support staff roles, transcript logging, and interactive deploy panels.'
  },
  {
    id: 'cfg_logs',
    label: 'Server Audit Logs & Message Delete Log',
    category: 'Logs & Analytics',
    view: 'serverlogs',
    targetId: null,
    commands: ['serverlogs', 'slogs', 'setdeletelog', 'serverstats'],
    keywords: ['serverlogs', 'logs', 'deletelog', 'ban log', 'serverstats', 'counters'],
    description: 'Bind full server event logs, deleted-message forensics channel, and live server stat counters.'
  },
  {
    id: 'cfg_community_games',
    label: 'Counting, XP Leveling & Reaction Roles',
    category: 'Community & Engagement',
    view: 'counting',
    targetId: null,
    commands: ['counting', 'count', 'xpsetup', 'rankrewards', 'rank', 'rr', 'reactionrole'],
    keywords: ['counting', 'math', 'xp', 'leveling', 'rank', 'reaction roles'],
    description: 'Configure counting channel/saves, XP multiplier & level rewards, and reaction role menus.'
  },
  {
    id: 'cfg_ai_triggers',
    label: 'Custom Commands, Auto Triggers, AI & Medical Hub',
    category: 'Automation & AI',
    view: 'ccmds',
    targetId: null,
    commands: ['ccmd', 'trigger', 'autoreply', 'persona', 'medical', 'med', 'aimode', 'morning', 'youtube', 'autoreact', 'media', 'quarantine'],
    keywords: ['ccmd', 'shortcut', 'trigger', 'autoreply', 'persona', 'medical', 'med', 'doctor', 'august', 'symptom', 'labreport', 'rx', 'ai prompt', 'morning', 'youtube', 'autoreact', 'media downloader', 'quarantine', 'gatekeeper'],
    description: 'Manage command shortcuts, keyword auto-replies, YouTube notifiers, auto-reactions, quarantine zone, AI persona & Medical Companion.'
  },
  {
    id: 'cfg_server_manager',
    label: 'All-in-One Server Manager (!servermanager / !smgr)',
    category: 'Server Management',
    view: 'servermanager',
    targetId: null,
    commands: ['servermanager', 'smgr', 'servermgr', 'serverprofile', 'editserver'],
    keywords: ['servermanager', 'smgr', 'server profile', 'private server', 'games', 'traits', 'tag', 'banner', 'icon', 'splash', 'verification', 'boost bar'],
    description: 'Edit server name, description, avatar, banner, splash, Server Profile games/traits/privacy, safety levels, and system channels.'
  },
  {
    id: 'cfg_medical_ai',
    label: 'AI Persona, AI Chat Mode & Medical Health Companion',
    category: 'AI & Medical Companion',
    view: 'persona',
    targetId: null,
    commands: ['medical', 'med', 'doctor', 'august', 'persona', 'aimode', 'ask', 'athena'],
    keywords: ['medical', 'med', 'doctor', 'august ai', 'symptom', 'lab', 'rx', 'prescription', 'triage', 'persona', 'aimode'],
    description: 'Switch AI persona (including Medical), configure bound AI channels, and launch instant August-AI style clinical & lab/Rx consultations.'
  }
];

const COMMAND_CONFIG_MAP = {
  // Security & Overview
  security: { view: 'overview', targetId: null, label: 'Security Shields' },
  antinuke: { view: 'overview', targetId: null, label: 'Anti-Nuke Matrix' },
  firewall: { view: 'overview', targetId: null, label: 'Security Firewall' },
  unbypassable: { view: 'overview', targetId: null, label: 'Persistence Sentinels' },
  sectrack: { view: 'sectrack', targetId: null, label: 'Live Telemetry' },
  incident: { view: 'incidents', targetId: null, label: 'Incident Inspector' },
  incidents: { view: 'incidents', targetId: null, label: 'Incident Inspector' },

  // Whitelist & Access
  whitelist: { view: 'access', targetId: null, label: 'Whitelists & Access' },
  extraowner: { view: 'access', targetId: null, label: 'Extra Owners' },
  botwhitelist: { view: 'access', targetId: null, label: 'Bot Whitelist' },

  // Controls / Automod / Defense
  automod: { view: 'controls', targetId: 'automodTogglesList', label: 'AutoMod Filters' },
  wordfilter: { view: 'controls', targetId: 'blacklistWordsChips', label: 'Word Blacklist' },
  linksallow: { view: 'controls', targetId: 'ctlLinksAllowCard', label: 'Allowed Domains' },
  antilink: { view: 'controls', targetId: 'ctlLinksAllowCard', label: 'Anti-Link & Domains' },
  antighostping: { view: 'controls', targetId: 'ctlLinksAllowCard', label: 'Anti-GhostPing' },
  honeypot: { view: 'controls', targetId: 'hpStatusPill', label: 'Honeypot Trap' },
  tagdrag: { view: 'controls', targetId: 'tagDragRulesList', label: 'TagDrag Automation' },
  timemachine: { view: 'controls', targetId: 'snapshotStatsMosaic', label: 'Time-Machine' },
  backup: { view: 'controls', targetId: 'snapshotStatsMosaic', label: 'Snapshots & Backups' },
  raidmode: { view: 'controls', targetId: 'ctlDefensePostureCard', label: 'Raid Auto-Shield' },
  anomaly: { view: 'controls', targetId: 'ctlDefensePostureCard', label: 'Anomaly Guard' },
  dualkey: { view: 'controls', targetId: 'ctlDefensePostureCard', label: 'Dual-Key Guard' },
  modmode: { view: 'controls', targetId: 'ctlDefensePostureCard', label: 'ModMode Timer' },

  // General
  config: { view: 'general', targetId: 'genPrefix', label: 'General Config' },
  prefix: { view: 'general', targetId: 'genPrefix', label: 'Prefix Setting' },
  accent: { view: 'general', targetId: 'genAccentHex', label: 'Accent Color' },
  maxwarnings: { view: 'general', targetId: 'genMaxWarnings', label: 'Warning Limit' },
  auth: { view: 'general', targetId: 'genAuthAdminRole', label: 'Auth Clearance Roles' },
  ignore: { view: 'general', targetId: 'genIgnoreChan', label: 'Ignore Exclusions' },
  ignorechan: { view: 'general', targetId: 'genIgnoreChan', label: 'Ignore Channels' },
  ignorecat: { view: 'general', targetId: 'genIgnoreCat', label: 'Ignore Categories' },
  starboard: { view: 'general', targetId: 'genStarboardChannel', label: 'Starboard Setup' },
  setsuggestions: { view: 'general', targetId: 'genSuggestionChannel', label: 'Suggestions Channel' },
  setstatschannel: { view: 'general', targetId: 'genStatsChannel', label: 'Stats Channel' },
  rate: { view: 'general', targetId: 'genRateChannel', label: 'Rate Channel' },
  quote: { view: 'general', targetId: 'genQuoteChannel', label: 'Quote Channel' },

  // Voice & JTC
  sethomevc: { view: 'jtc', targetId: 'jtcHomeVc', label: '24/7 Home VC' },
  unsethomevc: { view: 'jtc', targetId: 'jtcHomeVc', label: '24/7 Home VC' },
  jtcsetup: { view: 'jtc', targetId: 'jtcLobbyChannel', label: 'Join-to-Create' },
  jtc: { view: 'jtc', targetId: 'jtcLobbyChannel', label: 'Join-to-Create' },
  tier: { view: 'jtc', targetId: 'jtcTierList', label: 'Tiered VC Hubs' },
  voicerole: { view: 'jtc', targetId: 'jtcVoiceRole', label: 'Voice Role' },
  autovcstatus: { view: 'jtc', targetId: 'jtcAutoVcStatus', label: 'Auto VC Status' },
  bump: { view: 'jtc', targetId: 'jtcBumpRole', label: 'Bump Reminders' },
  vcprotect: { view: 'jtc', targetId: 'jtcVoiceProtectionCard', label: 'VC Shield (!vcprotect)' },
  moveprotect: { view: 'jtc', targetId: 'jtcVoiceProtectionCard', label: 'Move Protect' },
  cammode: { view: 'jtc', targetId: 'jtcVoiceProtectionCard', label: 'Camera Mode VCs' },

  // Dedicated Feature Tabs
  trigger: { view: 'triggers', targetId: null, label: 'Auto Triggers' },
  ticket: { view: 'tickets', targetId: null, label: 'Ticket System' },
  ticketpanel: { view: 'tickets', targetId: null, label: 'Ticket Panel' },
  welcome: { view: 'welcome', targetId: null, label: 'Welcome Builder' },
  leave: { view: 'welcome', targetId: null, label: 'Leave Builder' },
  serverlogs: { view: 'serverlogs', targetId: null, label: 'Server Logs' },
  setdeletelog: { view: 'msgdeletelog', targetId: null, label: 'Delete Logs' },
  autorole: { view: 'autorole', targetId: null, label: 'AutoRole & Vanity' },
  verify: { view: 'verify', targetId: null, label: 'Verification Gate' },
  counting: { view: 'counting', targetId: null, label: 'Counting Engine' },
  xpsetup: { view: 'leveling', targetId: null, label: 'XP & Leveling' },
  rankrewards: { view: 'leveling', targetId: null, label: 'Rank Rewards' },
  rr: { view: 'reactionroles', targetId: null, label: 'Reaction Roles' },
  ccmd: { view: 'ccmds', targetId: null, label: 'Custom Commands' },
  youtube: { view: 'youtube', targetId: null, label: 'YouTube Notifier' },
  serverstats: { view: 'serverstats', targetId: null, label: 'Server Stats' },
  autoreact: { view: 'autoreact', targetId: null, label: 'Auto-React' },
  media: { view: 'media', targetId: null, label: 'Media Downloader' },
  quarantine: { view: 'quarantine', targetId: null, label: 'Quarantine Setup' },
  qrmanager: { view: 'quarantine', targetId: null, label: 'Quarantine Manager' },
  gatekeeper: { view: 'quarantine', targetId: null, label: 'Gatekeeper Join Guard' },
  servermanager: { view: 'servermanager', targetId: null, label: 'Server Manager' },
  servermgr: { view: 'servermanager', targetId: null, label: 'Server Manager' },
  guildmanager: { view: 'servermanager', targetId: null, label: 'Server Manager' },
  editserver: { view: 'servermanager', targetId: null, label: 'Server Manager' },
  serversettings: { view: 'servermanager', targetId: null, label: 'Server Manager' },
  serverprofile: { view: 'servermanager', targetId: null, label: 'Server Profile' },
  sprofile: { view: 'servermanager', targetId: null, label: 'Server Profile' },
  smgr: { view: 'servermanager', targetId: null, label: 'Server Manager' },
  manageserver: { view: 'servermanager', targetId: null, label: 'Server Manager' },
  vcstatus: { view: 'jtc', targetId: 'jtcBotVcStatusCard', label: 'Bot VC Status' },
  persona: { view: 'persona', targetId: null, label: 'AI & Medical Hub' },
  medical: { view: 'persona', targetId: 'medConsultCard', label: 'Medical Companion' },
  med: { view: 'persona', targetId: 'medConsultCard', label: 'Medical Companion' },
  doctor: { view: 'persona', targetId: 'medConsultCard', label: 'Medical Companion' },
  august: { view: 'persona', targetId: 'medConsultCard', label: 'Medical Companion' },
  healthai: { view: 'persona', targetId: 'medConsultCard', label: 'Medical Companion' },
  symptom: { view: 'persona', targetId: 'medConsultCard', label: 'Symptom Triage' },
  labreport: { view: 'persona', targetId: 'medConsultCard', label: 'Lab Report Decoder' },
  rxcheck: { view: 'persona', targetId: 'medConsultCard', label: 'Rx Safety Decoder' },
  rx: { view: 'persona', targetId: 'medConsultCard', label: 'Rx Safety Decoder' },
  aimode: { view: 'persona', targetId: 'aiModeDashCard', label: 'AI Mode & Channels' },
  ask: { view: 'persona', targetId: 'medConsultCard', label: 'AI & Medical Query' },
  athena: { view: 'persona', targetId: 'aiModeDashCard', label: 'Athena AI Guide' },
  morning: { view: 'morning', targetId: null, label: 'Morning Dispatch' },

  // Server Automations Hub
  sticky: { view: 'automations', targetId: 'autoStickyCard', label: 'Sticky Messages' },
  unsticky: { view: 'automations', targetId: 'autoStickyCard', label: 'Sticky Messages' },
  autonick: { view: 'automations', targetId: 'autoNickCard', label: 'Auto-Nickname' },
  modmail: { view: 'automations', targetId: 'autoBridgeFeedsCard', label: 'ModMail Bridge' },
  stock: { view: 'automations', targetId: 'autoBridgeFeedsCard', label: 'Daily Stock Channel' },
  news: { view: 'automations', targetId: 'autoBridgeFeedsCard', label: 'News Feeds' },
  birthday: { view: 'automations', targetId: 'autoBridgeFeedsCard', label: 'Birthdays' },

  // Owner Vault
  enuke: { view: 'owner', targetId: null, label: 'Owner Vault' },
  ttslock: { view: 'owner', targetId: 'ownerTtsLockCard', label: 'TTS Lock Manager' },
  ttsunlock: { view: 'owner', targetId: 'ownerTtsLockCard', label: 'TTS Lock Manager' }
};

function classifyClearance(cmd, helpSyntaxTag = '') {
  const name = String(cmd?.name || '').toLowerCase();
  const aliases = (cmd?.aliases || []).map(a => String(a).toLowerCase());
  const allKeys = [name, ...aliases];
  const tag = String(helpSyntaxTag || '').toLowerCase();

  if (allKeys.some(k => BOT_OWNER_COMMANDS.has(k)) || tag.includes('bot owner')) {
    return { tier: 'bot_owner', group: 'owner', label: 'Bot Owner ONLY' };
  }
  if (allKeys.some(k => SERVER_OWNER_COMMANDS.has(k)) || tag.includes('server owner') || tag.includes('server/extra')) {
    return { tier: 'server_owner', group: 'owner', label: 'Server Owner' };
  }
  if (tag.includes('extra owner')) {
    return { tier: 'extra_owner', group: 'owner', label: 'Extra Owner' };
  }

  const perms = Array.isArray(cmd?.permissions) ? cmd.permissions : [];
  if (perms.includes(PermissionFlagsBits.Administrator)) {
    return { tier: 'admin', group: 'admin', label: 'Admin' };
  }
  if (
    perms.includes(PermissionFlagsBits.ManageGuild) ||
    perms.includes(PermissionFlagsBits.ManageChannels) ||
    perms.includes(PermissionFlagsBits.ManageRoles) ||
    perms.includes(PermissionFlagsBits.BanMembers) ||
    perms.includes(PermissionFlagsBits.KickMembers) ||
    perms.includes(PermissionFlagsBits.ModerateMembers) ||
    perms.includes(PermissionFlagsBits.MuteMembers) ||
    perms.includes(PermissionFlagsBits.MoveMembers) ||
    perms.includes(PermissionFlagsBits.ManageMessages)
  ) {
    return { tier: 'mod', group: 'mod', label: 'Moderator' };
  }

  const cat = String(cmd?.category || '').toLowerCase();
  if (['ai', 'voice', 'soundboard', 'music'].includes(cat)) {
    return { tier: 'ai', group: 'ai', label: 'AI / Voice' };
  }
  return { tier: 'public', group: 'community', label: 'Public' };
}

function inferDomain(cmd, moduleObj) {
  const cat = String(cmd?.category || '').toLowerCase();
  const modId = String(moduleObj?.id || '').toLowerCase();
  const name = String(cmd?.name || '').toLowerCase();

  if (BOT_OWNER_COMMANDS.has(name) || ['owner', 'enuke', 'ezal'].includes(cat)) return 'owner';
  if (['security', 'quarantine', 'filters', 'whitelist'].includes(modId) || ['security', 'antinuke'].includes(cat)) return 'security';
  if (['voice', 'soundboard'].includes(modId) || ['voice', 'soundboard', 'vc', 'jtc'].includes(cat) || /vcprotect|moveprotect|cammode|jtc|homevc/.test(name)) return 'voice';
  if (['moderation', 'mass_actions', 'studio'].includes(modId) || ['moderation', 'admin'].includes(cat)) return 'moderation';
  if (['config', 'tracking', 'tickets'].includes(modId) || ['config', 'logs', 'tickets'].includes(cat)) return 'config';
  if (['ai'].includes(modId) || cat === 'ai') return 'ai';
  if (['stocks', 'nifty', 'economy', 'arcade', 'chess', 'roleplay', 'counting', 'leveling', 'welcome', 'community'].includes(modId)) return 'community';
  return 'utilities';
}

function formatOptionsSummary(options) {
  if (!Array.isArray(options) || options.length === 0) return [];
  const TYPE_LABELS = {
    1: 'subcommand',
    2: 'group',
    3: 'text',
    4: 'number',
    5: 'true/false',
    6: 'user',
    7: 'channel',
    8: 'role',
    9: 'mentionable',
    10: 'decimal',
    11: 'file'
  };
  return options.slice(0, 8).map(opt => ({
    name: opt.name || 'arg',
    description: opt.description || '',
    typeLabel: TYPE_LABELS[opt.type] || 'arg',
    required: Boolean(opt.required),
    choices: Array.isArray(opt.choices) ? opt.choices.slice(0, 6).map(c => c.value ?? c.name) : []
  }));
}

let cachedDirectory = null;
let cachedAt = 0;
const DIRECTORY_CACHE_TTL_MS = 10 * 60 * 1000;

export async function getCommandDirectoryData(force = false) {
  const now = Date.now();
  if (!force && cachedDirectory && now - cachedAt < DIRECTORY_CACHE_TTL_MS) {
    return cachedDirectory;
  }

  const [{ allCommands }, { helpModules }] = await Promise.all([
    import('../commands/loader.js'),
    import('../commands/utility.js')
  ]);

  // 1. Parse helpModules into cleaned UI modules + syntax lookup map per command trigger
  const syntaxByTrigger = new Map(); // triggerLower -> [{ mod, syntax, desc, tag }]
  const moduleByTrigger = new Map();

  const modules = (helpModules || []).map(m => {
    const parsedCmds = [];
    const parsedNotes = [];
    for (const rawLine of m.commands || []) {
      if (typeof rawLine !== 'string') continue;
      const trimmed = rawLine.trim();
      if (!trimmed) continue;
      if (trimmed.startsWith('-#') || /<a?:[a-zA-Z0-9_]+:\d{15,22}>/.test(trimmed)) {
        const note = sanitizeWebPlainText(trimmed).replace(/`/g, '').trim();
        if (note) parsedNotes.push(note);
        continue;
      }
      const cleanCmd = sanitizeWebPlainText(trimmed).replace(/^`|`$/g, '').replace(/`/g, '');
      if (cleanCmd) {
        parsedCmds.push(cleanCmd);
        const triggers = cleanCmd.match(/!([a-z0-9_-]+)/gi) || [];
        const tagMatch = cleanCmd.match(/\[([^\]]+)\]\s*$/);
        const descSplit = cleanCmd.split(/\s+[-—]\s+/);
        const usagePart = descSplit[0]?.trim() || cleanCmd;
        const descPart = descSplit.slice(1).join(' - ').replace(/\[([^\]]+)\]\s*$/, '').trim();
        for (const trig of triggers) {
          const key = trig.slice(1).toLowerCase();
          if (!moduleByTrigger.has(key)) moduleByTrigger.set(key, m);
          if (!syntaxByTrigger.has(key)) syntaxByTrigger.set(key, []);
          syntaxByTrigger.get(key).push({
            syntax: cleanCmd,
            usage: usagePart,
            desc: descPart,
            tag: tagMatch ? tagMatch[1] : ''
          });
        }
      }
    }

    const firstCfg = CONFIG_CATALOG.find(c =>
      c.commands.some(cn => moduleByTrigger.get(cn)?.id === m.id)
    );

    return {
      id: m.id,
      category: m.category,
      shortLabel: sanitizeWebPlainText(m.shortLabel),
      label: sanitizeWebPlainText(m.label),
      emoji: m.emoji,
      commands: parsedCmds,
      notes: parsedNotes,
      configView: firstCfg?.view || null
    };
  });

  // Determine the exact 100 globally synced slash commands (matching ready.js prioritySlash + slice(0, 100))
  const PRIORITY_SLASH = ['athena', 'ask', 'security', 'antinuke', 'news', 'ticket', 'ticketpanel', 'verify', 'welcome', 'autorole', 'cammode', 'panic', 'rate', 'stats'];
  const eligibleSlashSorted = (allCommands || [])
    .filter(cmd => !cmd.hidden && !cmd.slashHidden && typeof cmd.executeSlash === 'function' && cmd.name)
    .sort((a, b) => {
      const aPri = PRIORITY_SLASH.indexOf(a.name);
      const bPri = PRIORITY_SLASH.indexOf(b.name);
      if (aPri !== -1 && bPri !== -1) return aPri - bPri;
      if (aPri !== -1) return -1;
      if (bPri !== -1) return 1;
      return 0;
    });
  const activeSlashNames = new Set();
  for (const cmd of eligibleSlashSorted) {
    const k = String(cmd.name).toLowerCase().trim();
    if (!activeSlashNames.has(k)) {
      activeSlashNames.add(k);
      if (activeSlashNames.size >= 100) break;
    }
  }

  // 2. Build complete deduplicated command directory from ALL loaded commands
  const seenNames = new Set();
  const commands = [];
  const uncoveredLines = [];
  let totalTriggers = 0;

  for (const cmd of allCommands || []) {
    const rawName = String(cmd?.name || '').trim();
    if (!rawName) continue;
    const key = rawName.toLowerCase();
    if (seenNames.has(key)) continue;
    seenNames.add(key);

    const aliases = Array.from(
      new Set(
        (cmd.aliases || [])
          .map(a => String(a || '').trim())
          .filter(a => a && a.toLowerCase() !== key)
      )
    );
    totalTriggers += 1 + aliases.length;

    const allKeys = [key, ...aliases.map(a => a.toLowerCase())];
    let matchedMod = null;
    const syntaxList = [];
    let bestTag = '';
    for (const k of allKeys) {
      if (!matchedMod && moduleByTrigger.has(k)) matchedMod = moduleByTrigger.get(k);
      const entries = syntaxByTrigger.get(k);
      if (entries) {
        for (const e of entries) {
          if (!syntaxList.includes(e.syntax)) syntaxList.push(e.syntax);
          if (!bestTag && e.tag) bestTag = e.tag;
        }
      }
    }

    const clearance = classifyClearance(cmd, bestTag);
    const hasSlash = activeSlashNames.has(key);
    const options = formatOptionsSummary(cmd.options);

    let cfgMeta = COMMAND_CONFIG_MAP[key] || null;
    if (!cfgMeta) {
      for (const a of aliases) {
        if (COMMAND_CONFIG_MAP[a.toLowerCase()]) {
          cfgMeta = COMMAND_CONFIG_MAP[a.toLowerCase()];
          break;
        }
      }
    }
    if (!cfgMeta && matchedMod) {
      const modMatch = modules.find(mm => mm.id === matchedMod.id);
      if (modMatch?.configView) {
        cfgMeta = { view: modMatch.configView, targetId: null, label: modMatch.shortLabel || modMatch.label };
      }
    }

    const argHint = options.length
      ? ' ' + options.map(o => (o.required ? `<${o.name}>` : `[${o.name}]`)).join(' ')
      : '';
    const defaultUsage = `!${rawName}${argHint}`;
    const primaryUsage = syntaxList[0] ? syntaxList[0].split(/\s+[-—]\s+/)[0].trim() : defaultUsage;
    const desc = sanitizeWebPlainText(
      cmd.description ||
      syntaxList[0]?.split(/\s+[-—]\s+/).slice(1).join(' - ').replace(/\[([^\]]+)\]\s*$/, '') ||
      'Execute Athena Prime command.'
    );

    const record = {
      name: rawName,
      aliases,
      description: desc,
      category: String(cmd.category || matchedMod?.category || 'utilities').toLowerCase(),
      domain: inferDomain(cmd, matchedMod),
      moduleId: matchedMod?.id || 'extended',
      moduleLabel: matchedMod ? sanitizeWebPlainText(matchedMod.shortLabel || matchedMod.label) : 'Additional Commands',
      clearance: clearance.tier,
      clearanceGroup: clearance.group,
      clearanceLabel: clearance.label,
      hasSlash,
      options,
      usage: primaryUsage,
      syntaxLines: syntaxList.slice(0, 5),
      configView: cfgMeta?.view || null,
      configTargetId: cfgMeta?.targetId || null,
      configLabel: cfgMeta?.label || null
    };

    commands.push(record);

    if (!matchedMod) {
      uncoveredLines.push(`!${rawName}${aliases.length ? ` / !${aliases.slice(0, 2).join(' / !')}` : ''} - ${desc} [${clearance.label}]`);
    }
  }

  commands.sort((a, b) => a.name.localeCompare(b.name));

  if (uncoveredLines.length > 0) {
    modules.push({
      id: 'extended',
      category: 'UTILITIES & INTEGRATIONS',
      shortLabel: 'More Tools',
      label: 'Additional & Specialized Commands',
      emoji: 'utilities',
      commands: uncoveredLines,
      notes: ['Commands automatically discovered from live Athena command registry so every bot trigger is indexed.'],
      configView: 'general'
    });
  }

  const commandNames = commands.map(c => c.name);

  cachedDirectory = {
    modules,
    commands,
    commandNames,
    totalCommands: commands.length,
    totalTriggers,
    configCatalog: CONFIG_CATALOG
  };
  cachedAt = now;
  return cachedDirectory;
}

export function searchCommandsInDirectory(directory, query = '', filters = {}) {
  const commands = directory?.commands || [];
  const q = String(query || '').trim().toLowerCase().replace(/^[!/]/, '');
  const { domain = 'all', clearance = 'all', slashOnly = false, configurableOnly = false, moduleId = 'all', letter = 'all' } = filters;

  const scored = [];
  for (const cmd of commands) {
    if (domain !== 'all' && cmd.domain !== domain) continue;
    if (clearance !== 'all' && cmd.clearanceGroup !== clearance && cmd.clearance !== clearance) continue;
    if (moduleId !== 'all' && cmd.moduleId !== moduleId) continue;
    if (slashOnly && !cmd.hasSlash) continue;
    if (configurableOnly && !cmd.configView) continue;

    if (letter !== 'all') {
      const ch = cmd.name.charAt(0).toUpperCase();
      if (letter === 'A-D' && !/^[A-D]/.test(ch)) continue;
      if (letter === 'E-H' && !/^[E-H]/.test(ch)) continue;
      if (letter === 'I-L' && !/^[I-L]/.test(ch)) continue;
      if (letter === 'M-P' && !/^[M-P]/.test(ch)) continue;
      if (letter === 'Q-T' && !/^[Q-T]/.test(ch)) continue;
      if (letter === 'U-Z' && !/^[U-Z0-9]/.test(ch)) continue;
    }

    let score = 0;
    let matchedAlias = null;

    if (!q) {
      score = 1;
    } else {
      const nameL = cmd.name.toLowerCase();
      const exactAlias = cmd.aliases.find(a => a.toLowerCase() === q);
      const prefixAlias = cmd.aliases.find(a => a.toLowerCase().startsWith(q));
      const subAlias = cmd.aliases.find(a => a.toLowerCase().includes(q));

      if (nameL === q) score = 100;
      else if (exactAlias) { score = 95; matchedAlias = exactAlias; }
      else if (nameL.startsWith(q)) score = 80;
      else if (prefixAlias) { score = 70; matchedAlias = prefixAlias; }
      else if (nameL.includes(q)) score = 60;
      else if (subAlias) { score = 50; matchedAlias = subAlias; }
      else if (cmd.description.toLowerCase().includes(q)) score = 35;
      else if (cmd.moduleLabel.toLowerCase().includes(q) || cmd.category.toLowerCase().includes(q)) score = 25;
      else if (cmd.syntaxLines.some(s => s.toLowerCase().includes(q))) score = 20;
      else if (cmd.options.some(o => o.name.toLowerCase().includes(q) || o.description.toLowerCase().includes(q))) score = 15;
    }

    if (score > 0) {
      scored.push({ cmd, score, matchedAlias });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.cmd.name.localeCompare(b.cmd.name));
  return scored;
}
