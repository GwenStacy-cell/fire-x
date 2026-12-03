import db, { ALL_ANTINUKE_MODULE_KEYS } from '../database.js';
import { CHANGELOG_ENTRIES } from './changelogData.js';
import { cleanDisplayName, isBotOwnerSync, isExtraOwner } from './helpers.js';

const TAMIL_SCRIPT_RE = /[\u0B80-\u0BFF]/;
const TANGLISH_KEYWORDS_RE = /\b(epdi|eppadi|machi|machan|thala|nanba|nanban|thambi|saptiya|sapdiya|ennada|ennanga|iruka|irukku|irukka|iruken|irukinga|panra|panringa|pannu|panni|panna|pannunga|sollu|sollunga|theriyuma|theriyum|theriyadhu|mudiyuma|mudiyum|mudiyadhu|vaanga|ponga|unakku|enakku|ennakku|unna|enna|ennala|unnaala|unaala|konjam|romba|nalla|semma|paaru|paru|kitta|pathi|patti|seri|aama|illai|illa|inga|anga|yenda|yenna|evlo|eppavum|indha|andha|avanga|ivanga|neenga|naanga|naan|venum|vendam|kedaikum|poiduchi|vanthuchu|aachu|kekura|thanglish|tanglish)\b/gi;
const ENGLISH_DOMINANT_RE = /\b(hi|hello|hey|yo|sup|what|where|when|why|how|who|whom|which|are|is|am|were|was|can|could|would|should|will|do|does|did|have|has|had|boy|girl|gender|name|server|channel|role|security|antinuke|status|position|thanks|thank|please|explain|tell|help|about|you|your|me|my|this|that|the|for|with)\b/gi;

export function detectConversationLanguageHint(text = '') {
  const s = String(text || '').trim();
  if (!s) return 'english';

  // Explicitly requested language overrides
  if (/\b(?:speak|talk|reply|chat)\s+(?:in\s+)?tanglish\b|\btanglish\s+la\b|\bthanglish\s+la\b|\btamil\s+la\s+pesu\b/i.test(s)) {
    return 'tanglish';
  }
  if (/\b(?:speak|talk|reply|chat)\s+(?:in\s+)?english\b|\benglish\s+la\b/i.test(s)) {
    return 'english';
  }

  // Never trigger native Tamil script replies — keep output strictly in English letters.
  // Only select Romanized Tanglish when the message is predominantly Tanglish.
  const tanglishMatches = s.match(TANGLISH_KEYWORDS_RE) || [];
  const englishMatches = s.match(ENGLISH_DOMINANT_RE) || [];

  if (TAMIL_SCRIPT_RE.test(s) && englishMatches.length === 0) {
    return 'tanglish';
  }

  if (tanglishMatches.length === 0) return 'english';
  if (englishMatches.length > tanglishMatches.length) return 'english';
  if (tanglishMatches.length >= 2) return 'tanglish';

  const wordCount = s.split(/\s+/).filter(Boolean).length;
  return wordCount <= 3 && englishMatches.length === 0 ? 'tanglish' : 'english';
}

function formatDurationCompact(secTotal = 0) {
  const s = Math.max(0, Math.floor(secTotal));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${s % 60}s`;
}

function chanLabel(guild, id) {
  if (!guild || !id) return 'Unset';
  const ch = guild.channels?.cache?.get(String(id));
  return ch ? `#${ch.name} (${ch.id})` : `Bound(${id})`;
}

export async function buildAthenaSelfAwarenessBrief({ guild = null, member = null, user = null, channel = null, client = null } = {}) {
  const targetUser = user || member?.user || null;
  const version = CHANGELOG_ENTRIES[0]?.version || 'v4.0.75';
  const uptime = formatDurationCompact(process.uptime());
  const pingMs = client?.ws?.ping > 0 ? `${Math.round(client.ws.ping)}ms` : 'N/A';
  const guildCount = client?.guilds?.cache?.size || 1;
  const botName = client?.user?.displayName || client?.user?.username || 'Athena';

  const lines = [
    `[ATHENA LIVE SELF-STATE & REAL-TIME AWARENESS]`,
    `- Identity: You are ${botName} (Athena Prime, ${version}), running live on Discord (WS ping: ${pingMs}, uptime: ${uptime}, active servers: ${guildCount}, 392+ commands / 1,440+ triggers).`
  ];

  if (!guild) {
    lines.push('- Context: Direct/DM conversation outside a specific guild.');
    return lines.join('\n');
  }

  const cfg = db.getGuildConfig(guild.id) || {};
  const prefix = cfg.prefix || '!';
  const speakerId = targetUser?.id || member?.id || null;
  const speakerName = cleanDisplayName(member?.displayName || targetUser?.globalName || targetUser?.username || 'User');

  let speakerTier = 'Community Member';
  if (speakerId) {
    if (isBotOwnerSync(speakerId)) speakerTier = 'Bot Owner (Root Developer / Full Bypass)';
    else if (guild.ownerId === speakerId) speakerTier = 'Server Owner (Highest Guild Authority)';
    else if (isExtraOwner(guild.id, speakerId)) speakerTier = 'Extra Owner (Full Server Security & Config Access)';
    else if (member?.permissions?.has?.('Administrator')) speakerTier = 'Discord Administrator (Note: in Athena, security & config commands are restricted to Extra Owners / Server Owner / Bot Owner)';
  }

  lines.push(`- Current Server: "${cleanDisplayName(guild.name)}" (ID: ${guild.id}, Members: ${guild.memberCount || 0}, Owner ID: ${guild.ownerId})`);
  lines.push(`- Current Channel: #${channel?.name || 'unknown'} (${channel?.id || '0'}) | Dedicated AI Chat Mode: ${cfg.aiModeEnabled ? 'ON' : 'OFF'} | AI @Mention Replies: ${cfg.aiMentionEnabled !== false ? 'ON' : 'OFF'}`);
  if (speakerId) {
    const isVcShielded = db.isVcProtected?.(guild.id, speakerId) || false;
    const isMoveShielded = db.isMoveProtected?.(guild.id, speakerId) || false;
    lines.push(`- Speaking With: ${speakerName} (@${targetUser?.username || 'user'}, ID: ${speakerId}) | Athena Clearance: ${speakerTier} | Speaker VC Protect: ${isVcShielded ? 'YES' : 'NO'} | Speaker Move Protect: ${isMoveShielded ? 'YES' : 'NO'}`);
  }

  // Bot Role Hierarchy & Exact Discord Permissions
  const botMe = guild.members?.me || null;
  const botHighest = botMe?.roles?.highest || null;
  const botPos = botHighest?.position ?? 0;
  const allRoles = Array.from(guild.roles?.cache?.values?.() || []);
  const maxPos = allRoles.length ? Math.max(...allRoles.map(r => r.position)) : 0;
  const rolesAbove = allRoles
    .filter(r => r.id !== guild.roles?.everyone?.id && r.position > botPos)
    .sort((a, b) => b.position - a.position);
  const rankFromTop = rolesAbove.length + 1;

  lines.push(
    `- My Role Position & Hierarchy: Highest Role "@${botHighest?.name || 'Unknown'}" at position ${botPos}/${maxPos} (Rank #${rankFromTop} from top; ${rolesAbove.length === 0 ? 'I sit above all assignable roles!' : `${rolesAbove.length} role(s) sit above me: ${rolesAbove.slice(0, 5).map(r => '@' + r.name + ' [pos ' + r.position + ']').join(', ')} — Discord forbids me from modifying/muting/banning members with roles above mine`}).`
  );

  if (botMe?.permissions) {
    const keyPerms = [
      'Administrator', 'ManageGuild', 'ManageRoles', 'ManageChannels',
      'BanMembers', 'KickMembers', 'ModerateMembers', 'MuteMembers',
      'MoveMembers', 'ManageMessages', 'ManageWebhooks', 'Connect', 'Speak'
    ];
    const granted = keyPerms.filter(p => botMe.permissions.has(p));
    const missing = keyPerms.filter(p => !botMe.permissions.has(p));
    lines.push(`- My Permissions: Granted=[${granted.join(', ') || 'None'}] | Missing=[${missing.join(', ') || 'None'}]`);
  }

  // Security Enablement Check (exact same rules as !security enable all)
  const isSecured = Boolean(cfg.securityEnabled && cfg.antiNukeEnabled);
  const modsMap = cfg.antinukeModules || {};
  const armedModules = isSecured ? ALL_ANTINUKE_MODULE_KEYS.filter(k => modsMap[k] !== false) : [];
  const disabledModules = isSecured ? ALL_ANTINUKE_MODULE_KEYS.filter(k => modsMap[k] === false) : [];

  let secReqLine = '';
  if (!isSecured) {
    try {
      const { checkSecurityRequirements } = await import('../commands/security.js');
      const req = checkSecurityRequirements(guild, targetUser || { id: speakerId || '0' });
      secReqLine = req.canEnable
        ? 'Security CAN be armed right now by Extra Owner / Server Owner via !security enable all.'
        : `Security CANNOT be armed right now by non-BotOwner due to: ${req.reasons.map(r => r.replace(/[*•`]/g, '').trim()).join(' ; ')}`;
    } catch {
      secReqLine = 'Master Security is currently DISARMED.';
    }
  } else {
    secReqLine = `Master Security & Anti-Nuke ARMED (${armedModules.length}/${ALL_ANTINUKE_MODULE_KEYS.length} shields active${disabledModules.length ? `; disabled shields: ${disabledModules.join(', ')}` : '; all 32 shields active'}). Punishment=${cfg.antiNukePunishment || 'ban'}, Threshold=${cfg.antiNukeThreshold || 1}.`;
  }
  lines.push(`- Security State: ${secReqLine}`);

  // Defense & AutoMod Snapshot
  const lockdown = db.getLockdownSnapshot?.(guild.id);
  const emergency = db.getEmergencyState?.(guild.id);
  const modMode = db.isModModeActive?.(guild.id) ? db.getModMode?.(guild.id) : null;
  const modMins = modMode?.expiresAt ? Math.max(1, Math.ceil((modMode.expiresAt - Date.now()) / 60000)) : 0;

  lines.push(
    `- Active Protections: DEFCON=${emergency || lockdown || cfg.raidMode ? 'DEFCON 1 (ALERT)' : 'DEFCON 5 (NOMINAL)'} | Emergency=${emergency ? 'ACTIVE' : 'OFF'} | Lockdown=${lockdown ? (lockdown.tierLabel || 'Tier ' + lockdown.tier) : 'OFF'} | RaidMode=${cfg.raidMode ? 'ACTIVE' : 'OFF'} | RaidAutoShield=${cfg.raidAutoShield ? `ON (${cfg.raidJoinThreshold || 8}/${Math.round((cfg.raidJoinWindowMs || 5000) / 1000)}s)` : 'OFF'} | ModMode=${modMode ? `ACTIVE (${modMins}m remaining — auto-restore paused for maintenance)` : 'OFF'} | AnomalyGuard=${cfg.anomalyDetection?.enabled !== false ? 'ON' : 'OFF'} | DualKey=${cfg.dualKey?.enabled ? 'ON' : 'OFF'}`
  );

  lines.push(
    `- AutoMod & Chat Shields: AntiLink=${cfg.antiLinkEnabled ? 'ON' : 'OFF'} (${(cfg.allowedLinks || []).length} allowed domains) | AntiInvite=${cfg.antiInviteEnabled ? 'ON' : 'OFF'} | AntiSpam=${cfg.antiSpamEnabled ? 'ON' : 'OFF'} | AntiFlood=${cfg.antiFloodEnabled ? 'ON' : 'OFF'} | WordFilter=${cfg.wordFilterEnabled ? 'ON' : 'OFF'} (${(cfg.blacklistWords || []).length} words) | AIToxicity=${cfg.aiToxicityEnabled ? 'ON' : 'OFF'} | AntiGhostPing=${cfg.antiGhostPing ? 'ON' : 'OFF'} | Honeypot=${cfg.honeypotChannelId ? chanLabel(guild, cfg.honeypotChannelId) : 'OFF'} | Gatekeeper=${cfg.gatekeeper?.enabled ? 'ON' : 'OFF'}`
  );

  const vcProtectCnt = db.getVcProtectedUsers?.(guild.id)?.length || 0;
  const moveProtectCnt = db.getMoveProtectedUsers?.(guild.id)?.length || 0;
  const camVcsCnt = db.getCamModeVcs?.(guild.id)?.length || 0;
  const stickiesCnt = db.getGuildStickyMessages?.(guild.id)?.length || 0;
  const aiChannels = db.getAiChannels?.(guild.id) || [];
  const homeVcConnected = botMe?.voice?.channel ? `#${botMe.voice.channel.name}` : 'Disconnected';
  const jtcCfg = db.getJtcConfig?.(guild.id);
  const welcomeCfg = db.getWelcomeConfig?.(guild.id);
  const countingCfg = db.getCounting?.(guild.id);

  lines.push(
    `- Server Features & Configs: Prefix="${prefix}" | VC Protect=${vcProtectCnt} users | Move Protect=${moveProtectCnt} users | Camera-Only VCs=${camVcsCnt} | JTC=${jtcCfg?.lobbyChannelId ? 'Configured' : 'Unset'} | 24/7 HomeVC=${cfg.homeVcId ? `${chanLabel(guild, cfg.homeVcId)} (currently: ${homeVcConnected})` : 'Unset'} | Stickies=${stickiesCnt} active | AutoNick=${cfg.autonick?.enabled ? `ON ("${cfg.autonick.layout || '{name}'}")` : 'OFF'} | ServerLogs=${cfg.serverLogs?.enabled ? 'ON' : 'OFF'} | Welcome=${welcomeCfg?.enabled ? 'ON' : 'OFF'} | Counting=${countingCfg?.channelId ? 'ON' : 'OFF'} | AI Channels=[${aiChannels.map(id => chanLabel(guild, id)).join(', ') || 'None'}]`
  );

  lines.push(
    `- Strict Honesty Rule: Only claim capabilities, permissions, role positions, and enabled/disabled features matching the live facts above. Do NOT bring up these server diagnostics during casual small talk — share them only when relevant or actually asked. Chatting does NOT execute commands directly; if the user wants an action done, tell them clearly whether they and I can do it and mention the command using "${prefix}".`
  );

  return lines.join('\n');
}
