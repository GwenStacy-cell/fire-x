import { getRandomHeadingGlyph, BULLET_EMOJI, TICK_EMOJI, WRONG_EMOJI, WARN_EMOJI, NAV_EMOJI_IDS } from './emojis.js';
import { ARCHITECTURE_TOPICS, COMMAND_EXPLAINERS } from './explainerRegistry.js';
import { helpModules } from '../commands/utility.js';
import { generateAIResponse, formatAIToGreyMarkdown } from './ai.js';
export { searchCodebase, formatCodebaseContext, describeFileRole, getAllBotCommands, getLiveCatalogStats, SEMANTIC_INTENTS, detectAndCorrectTypos } from './codebaseKnowledge.js';
import { searchCodebase, formatCodebaseContext, describeFileRole, getAllBotCommands, getLiveCatalogStats, SEMANTIC_INTENTS, detectAndCorrectTypos } from './codebaseKnowledge.js';
import { 
  getGuideSession, 
  recordGuideTurn, 
  clearGuideSession, 
  formatSessionHeader, 
  formatSessionContextForPrompt, 
  augmentQueryWithSession 
} from './conversationSession.js';
import db from '../database.js';
import cv2, { sanitizeCV2Payload } from '../cv2.js';

import { PermissionFlagsBits } from 'discord.js';
import { 
  BOT_OWNER_COMMANDS, 
  SERVER_OWNER_COMMANDS, 
  PUBLIC_COMMANDS, 
  isBotOwnerSync, 
  isExtraOwnerOrHigher,
  checkCommandClearance,
  formatUserLink
} from './helpers.js';
import { commandMap as liveCommandMap, allCommands as liveAllCommands } from '../commands/loader.js';

export { 
  getGuideSession, 
  recordGuideTurn, 
  clearGuideSession, 
  formatSessionHeader, 
  formatSessionContextForPrompt, 
  augmentQueryWithSession 
};

const TICK = '<a:03_tick_circle:1565665642084827206>';
const UPTIME = '<a:uptime:1552608831060844575>';

export const OWNER_COMMANDS = SERVER_OWNER_COMMANDS;
export const ADMIN_COMMANDS = new Set(); // Replaced by strict Extra Owner clearance model
export const MOD_COMMANDS = new Set();

/**
 * Resolves the executing member's permissions, ownership status, and administrative clearance.
 */
export async function resolveMemberClearance(guild, user, member = null) {
  if (!user) {
    return {
      level: 'public',
      label: 'Community Member',
      isServerOwner: false,
      isBotOwner: false,
      isExtraOwner: false,
      isAdmin: false,
      isMod: false,
      permissions: []
    };
  }

  const userId = user.id;
  const isServerOwner = guild?.ownerId === userId;
  const isBotOwner = isBotOwnerSync(userId);
  const isExtraOwner = (guild?.id && db?.isExtraOwner) ? db.isExtraOwner(guild.id, userId) : false;

  let level = 'public';
  let label = 'Community Member (Public)';

  if (isBotOwner) {
    level = 'bot_owner';
    label = 'Bot Owner';
  } else if (isServerOwner) {
    level = 'server_owner';
    label = 'Server Owner';
  } else if (isExtraOwner) {
    level = 'extra_owner';
    label = 'Extra Owner';
  }

  return {
    level,
    label,
    isServerOwner,
    isBotOwner,
    isExtraOwner,
    isAdmin: isExtraOwner || isServerOwner || isBotOwner,
    isMod: isExtraOwner || isServerOwner || isBotOwner,
    permissions: [label]
  };
}

/**
 * Determines required clearance level for any command or metadata.
 * Strict 4-Tier Model:
 * 1. Bot Owner
 * 2. Server Owner
 * 3. Public
 * 4. Extra Owner (Everything else)
 */
export function getCommandClearanceRequirement(commandName = '', commandMeta = null) {
  const clean = (commandName || '').toLowerCase().trim();
  const canonical = (liveCommandMap.get(clean)?.name || clean).toLowerCase().trim();
  if (!canonical) return { level: 'public', label: 'Public / Everyone' };

  if (BOT_OWNER_COMMANDS.has(clean) || BOT_OWNER_COMMANDS.has(canonical)) {
    return { level: 'bot_owner', label: 'Bot Owner ONLY' };
  }
  if (SERVER_OWNER_COMMANDS.has(clean) || SERVER_OWNER_COMMANDS.has(canonical)) {
    return { level: 'server_owner', label: 'Server Owner & Bot Owner' };
  }
  if (PUBLIC_COMMANDS.has(clean) || PUBLIC_COMMANDS.has(canonical)) {
    return { level: 'public', label: 'Public (Everyone)' };
  }
  if (['staffpulse', 'modstats', 'staffstats', 'modquota', 'staffquota'].includes(canonical)) {
    return { level: 'staff_supervisor', label: 'Staff Supervisor (Mod Perms) or Extra Owner' };
  }
  if (['sticky', 'stick', 'unsticky', 'removesticky', 'unsetsticky'].includes(clean) || canonical === 'sticky') {
    return { level: 'sticky_manager', label: 'Manage Messages / Administrator or Extra Owner' };
  }

  if (commandMeta?.category === 'owner') {
    return { level: 'bot_owner', label: 'Bot Owner ONLY' };
  }
  if (commandMeta?.clearance === 'public') {
    return { level: 'public', label: 'Public (Everyone)' };
  }
  if (commandMeta?.clearance) {
    const clr = String(commandMeta.clearance).toLowerCase();
    if (clr.includes('bot_owner') || clr.includes('bot owner')) return { level: 'bot_owner', label: 'Bot Owner ONLY' };
    if (clr.includes('server_owner') || clr.includes('server owner')) return { level: 'server_owner', label: 'Server Owner & Bot Owner' };
    if (clr.includes('public')) return { level: 'public', label: 'Public (Everyone)' };
  }

  return { level: 'extra_owner', label: 'Extra Owner (or Server Owner)' };
}

/**
 * Checks if the member has permission to execute the command using live runtime gatekeeper rules.
 */
export function canMemberExecuteCommand(memberClearance, commandRequirement, { cmdName = '', userId = null, guild = null } = {}) {
  if (cmdName && userId) {
    try {
      const liveCheck = checkCommandClearance(cmdName, userId, guild);
      if (liveCheck && typeof liveCheck.allowed === 'boolean') return liveCheck.allowed;
    } catch {}
  }
  if (!commandRequirement || commandRequirement.level === 'public') return true;
  if (!memberClearance) return false;

  if (commandRequirement.level === 'bot_owner') {
    return memberClearance.isBotOwner;
  }
  if (commandRequirement.level === 'server_owner') {
    return memberClearance.isServerOwner || memberClearance.isBotOwner;
  }
  if (['extra_owner', 'staff_supervisor', 'sticky_manager'].includes(commandRequirement.level)) {
    return memberClearance.isExtraOwner || memberClearance.isServerOwner || memberClearance.isBotOwner;
  }
  return true;
}

/**
 * Hand-curated contextual follow-up questions for core bot commands.
 */
export const KNOWN_COMMAND_SUGGESTIONS = {
  news: [
    'How to add custom RSS URL?',
    'How to set ping role?',
    'How to disable news?'
  ],
  ticketpanel: [
    'How to customize buttons?',
    'How to set log channel?',
    'How to reset ticket panel?'
  ],
  ticket: [
    'How to close or delete tickets?',
    'How to export ticket transcripts?',
    'How to add members to ticket?'
  ],
  security: [
    'How to whitelist admins?',
    'How does quarantine work?',
    'What is 60s exploit threshold?'
  ],
  antinuke: [
    'How to set strike limits?',
    'What actions trigger antinuke?',
    'How to whitelist trusted bots?'
  ],
  automod: [
    'How to enable toxicity shield?',
    'How to set spam limits?',
    'How to exempt staff roles?'
  ],
  firewall: [
    'How to enable account age filter?',
    'How to block default avatars?',
    'How to set quarantine duration?'
  ],
  spam: [
    'How to set rate limits?',
    'How to prevent mention spam?',
    'How to set auto-mute time?'
  ],
  giveaway: [
    'How to set role requirements?',
    'How to reroll a winner?',
    'How to end giveaway early?'
  ],
  leveling: [
    'How to customize rank card?',
    'How to set level role rewards?',
    'How to change XP rate?'
  ],
  rank: [
    'How to view server leaderboard?',
    'How to change card background?',
    'How to reset member XP?'
  ],
  jtc: [
    'How to set user limit & bitrate?',
    'How to transfer voice ownership?',
    'How to customize channel names?'
  ],
  vcpanel: [
    'How to lock/unlock voice channel?',
    'How to kick users from voice?',
    'How to hide voice channel?'
  ],
  welcome: [
    'How to setup custom banner card?',
    'Can I use direct Pinterest links?',
    'How to test welcome message?'
  ],
  autorole: [
    'How to set human vs bot roles?',
    'How to add multiple join roles?',
    'How to disable autorole?'
  ],
  counting: [
    'How to set counting channel?',
    'What happens on wrong count?',
    'How to reset counting score?'
  ],
  birthday: [
    'How to set birthday channel?',
    'How to set birthday role?',
    'How to check upcoming birthdays?'
  ],
  confession: [
    'How to make confessions anonymous?',
    'How to log confession IDs?',
    'How to ban trolls from confessing?'
  ],
  sticky: [
    'How to set sticky message?',
    'How to remove sticky message?',
    'How often does sticky update?'
  ],
  starboard: [
    'How to change star threshold?',
    'How to set starboard channel?',
    'Can bots be star-reacted?'
  ],
  trigger: [
    'How to set wildcard match?',
    'How to add embed response?',
    'How to list all active triggers?'
  ],
  autoresponder: [
    'How to set exact vs loose match?',
    'How to delete a trigger?',
    'How to ignore specific channels?'
  ],
  economy: [
    'How to view wallet balance?',
    'How to buy items in server shop?',
    'How to transfer coins to members?'
  ],
  minigames: [
    'How to play Blackjack?',
    'How to bet on Roulette?',
    'What are casino payout odds?'
  ],
  blackjack: [
    'How do hit and stand work?',
    'What is payout for Natural 21?',
    'What is max bet allowed?'
  ],
  roulette: [
    'What are number betting odds?',
    'How to bet on red or black?',
    'What happens on green zero?'
  ],
  enuke: [
    'Who can trigger !enuke (Bot Owner only)?',
    'Difference between !enuke and !nuke?',
    'How does !enuke emergency lockdown work?'
  ],
  quarantine: [
    'How to isolate compromised accounts?',
    'How to release from quarantine?',
    'What channels can quarantined see?'
  ],
  backup: [
    'How to create server backup?',
    'How to restore server backup?',
    'What channels/roles are backed up?'
  ],
  verify: [
    'How to enable graphic CAPTCHA?',
    'How to set verified role?',
    'How to bypass verification?'
  ],
  moderation: [
    'How to set mod log channel?',
    'Required permissions for staff?',
    'How to auto-punish offenders?'
  ],
  ban: [
    'How to ban with reason & days?',
    'How to unban a member?',
    'How to view ban logs?'
  ],
  kick: [
    'Required permissions to kick?',
    'How to log kicks in channel?',
    'Can admins be kicked?'
  ],
  timeout: [
    'How to timeout a member?',
    'How to remove an active timeout?',
    'Maximum timeout duration?'
  ],
  music: [
    'Supported audio sources?',
    'How to adjust 24/7 playback?',
    'How to manage DJ permissions?'
  ],
  accent: [
    'How to set custom hex accent?',
    'Where does accent color show?',
    'How to reset accent color?'
  ],
  embed: [
    'How to create JSON embed?',
    'How to add buttons to embed?',
    'How to edit existing embed?'
  ],
  customrole: [
    'How to create custom role?',
    'How to set custom role icon?',
    'How to manage role permissions?'
  ],
  afk: [
    'How to set AFK status?',
    'How does auto-remove AFK work?',
    'How to mention AFK users safely?'
  ],
  pinterest: [
    'How to download pins with !pin?',
    'Does it work with pin.it links?',
    'How to use Pinterest in !welcome?'
  ],
  pin: [
    'How to download high-res images?',
    'Can I download Pinterest videos?',
    'Does it work with pin.it links?'
  ],
  utility: [
    'How to view server info?',
    'How to check bot ping & latency?',
    'How to view member avatar & banner?'
  ]
};

/**
 * Dynamically synthesizes 2-3 contextual follow-up suggestions for EVERY command in Athena Prime.
 */
export function generateFollowUpSuggestions(commandName = '', commandMeta = null, userQuery = '', aiText = '', memberClearance = null, canExecute = true) {
  const cleanCmd = (commandName || '').toLowerCase().trim();

  // If user cannot execute this administrative/staff command, offer member-focused questions
  if (!canExecute && memberClearance && !memberClearance.isAdmin) {
    return [
      `Who can run !${cleanCmd || 'this command'}?`,
      `How does !${cleanCmd || 'this feature'} protect members?`,
      `What commands can members use?`
    ];
  }

  // 1. Direct match in dictionary
  if (cleanCmd && KNOWN_COMMAND_SUGGESTIONS[cleanCmd]) {
    return KNOWN_COMMAND_SUGGESTIONS[cleanCmd];
  }

  // 2. Partial / alias match in dictionary
  if (cleanCmd) {
    for (const [key, suggestions] of Object.entries(KNOWN_COMMAND_SUGGESTIONS)) {
      if (cleanCmd.includes(key) || key.includes(cleanCmd)) {
        return suggestions;
      }
    }
  }

  // 3. Fallback generator for ANY command in Athena Prime
  const suggestions = [];
  const cmdDisplay = cleanCmd ? `!${cleanCmd}` : 'this command';

  if (commandMeta?.choices && commandMeta.choices.length > 0) {
    const choices = commandMeta.choices.slice(0, 2);
    for (const ch of choices) {
      suggestions.push(`How to use ${cmdDisplay} ${ch}?`);
    }
  }

  if (commandMeta?.options && commandMeta.options.length > 0 && suggestions.length < 2) {
    const opt = commandMeta.options[0].name;
    suggestions.push(`How to configure ${cmdDisplay} ${opt}?`);
  }

  if (suggestions.length < 3) {
    suggestions.push(`Required permissions for ${cmdDisplay}?`);
  }
  if (suggestions.length < 3) {
    suggestions.push(`How to test ${cmdDisplay} safely?`);
  }
  if (suggestions.length < 3) {
    suggestions.push(`How to disable or reset ${cmdDisplay}?`);
  }

  return suggestions.slice(0, 3).map(s => s.slice(0, 80));
}

/**
 * Searches the live command explainers, architecture deep-dives, and categorized help modules
 * to extract authoritative ground truth for any user query or doubt.
 */
export function isCatalogOverviewQuery(query = '') {
  const q = String(query || '').toLowerCase();
  const asksOverview = /\b(all\s*commands?|all\s*features?|what\s+(commands?|features?|modules?|tools?|can\s+(you|athena)\s+do)|how\s+many\s+(commands?|features?|aliases|triggers|modules)|feature\s*list|command\s*list|list\s+commands?|available\s+(commands?|features?|modules?)|capabilities)\b/i.test(q);
  const asksSpecificCheck = /\b(is|does|do you have|can (i|you)|available\s+or\s+not)\b/i.test(q) && q.split(/\s+/).filter(w => w.length > 2).length <= 8 && !asksOverview;
  return asksOverview && !asksSpecificCheck;
}

/**
 * Searches the live command catalog, explainers, architecture deep-dives, and help modules
 * to extract authoritative ground truth for any user query, availability check, or usage question.
 */
export function findRelevantKnowledge(query = '', prefix = '!', allCommands = []) {
  const cleanQuery = query.toLowerCase().trim();
  const cmdNameSet = new Set();
  for (const c of allCommands || []) {
    if (c?.name) cmdNameSet.add(c.name.toLowerCase());
    for (const a of c?.aliases || []) cmdNameSet.add(String(a).toLowerCase());
  }
  const hasQrCodePhrase = /\bqr\s*code\b/i.test(cleanQuery);
  const rawWords = cleanQuery.split(/\s+/).map(w => w.replace(/^[!/]+/, '').replace(/[^a-z0-9_-]/g, '')).filter(Boolean);
  const tokens = Array.from(new Set(rawWords.filter(t => (t.length > 2 || cmdNameSet.has(t)) && !(hasQrCodePhrase && t === 'qr'))));
  const isSecurityQuery = cleanQuery.includes('security') || cleanQuery.includes('antinuke') || cleanQuery.includes('anti-nuke') || cleanQuery.includes('protect') || cleanQuery.includes('bulletproof') || cleanQuery.includes('defense') || cleanQuery.includes('defend');

  const matchedCommands = [];
  const matchedTopics = [];
  const matchedModules = [];

  // Match semantic intents
  const intentMatchedCmds = new Set();
  for (const intent of SEMANTIC_INTENTS) {
    if (intent.match.test(cleanQuery)) {
      for (const c of intent.commands) intentMatchedCmds.add(c.toLowerCase());
    }
  }

  // 1. Search COMMAND_EXPLAINERS (enforcing authoritative live hasSlash & syntax metadata from allCommands)
  for (const [cmdKey, cmdData] of Object.entries(COMMAND_EXPLAINERS)) {
    let score = 0;
    const nameMatch = cmdData.name.toLowerCase() === cleanQuery || (cmdData.aliases || []).some(a => a.toLowerCase() === cleanQuery);
    if (nameMatch) score += 45;

    if (intentMatchedCmds.has(cmdData.name.toLowerCase()) || (cmdData.aliases || []).some(a => intentMatchedCmds.has(a.toLowerCase()))) {
      score += 50;
    }

    if (isSecurityQuery) {
      if (cmdData.name === 'security' || cmdData.name === 'antinuke') score += 100;
      if (cmdData.name === 'setup') score -= 50;
    }

    for (const token of tokens) {
      if (cmdData.name.toLowerCase() === token) score += 35;
      else if (cmdData.name.toLowerCase().includes(token)) score += 8;
      if ((cmdData.aliases || []).some(a => a.toLowerCase() === token)) score += 28;
      else if ((cmdData.aliases || []).some(a => a.toLowerCase().includes(token))) score += 5;
      if (cmdData.purpose && cmdData.purpose.toLowerCase().includes(token)) score += 3;
      if (cmdData.architecture && cmdData.architecture.toLowerCase().includes(token)) score += 3;
      if (cmdData.category && cmdData.category.toLowerCase().includes(token)) score += 2;
    }

    if (score > 0) {
      const codeMatch = Array.isArray(allCommands)
        ? allCommands.find(c => c.name.toLowerCase() === cmdData.name.toLowerCase() || (cmdData.aliases || []).some(a => c.name.toLowerCase() === a.toLowerCase()))
        : null;

      const hasSlash = codeMatch ? Boolean(codeMatch.hasSlash) : false;
      const executionMode = codeMatch?.executionMode || (hasSlash ? 'Dual Execution (Prefix & Slash Supported)' : 'Prefix Only (Slash slot unavailable under 100-command Discord cap)');
      const hasPrefix = codeMatch ? codeMatch.hasPrefix !== false : true;
      const slashAlternative = codeMatch?.slashAlternative || (hasSlash ? `/${cmdData.name} (Slash Command Available)` : 'Not Available as a Slash Command (Prefix Only)');
      const primaryPrefixSyntax = codeMatch?.primaryPrefixSyntax
        ? codeMatch.primaryPrefixSyntax.replace(/!/g, prefix)
        : (cmdData.syntax ? cmdData.syntax.replace(/!/g, prefix) : `${prefix}${cmdData.name}`);

      matchedCommands.push({
        ...cmdData,
        aliases: Array.from(new Set([...(cmdData.aliases || []), ...(codeMatch?.aliases || [])])),
        syntaxLines: codeMatch?.syntaxLines || [],
        options: codeMatch?.options || [],
        choices: codeMatch?.choices || [],
        file: codeMatch?.file || cmdData.file || null,
        lineNum: codeMatch?.lineNum || null,
        executionMode,
        hasPrefix,
        hasSlash,
        slashAlternative,
        primaryPrefixSyntax,
        score
      });
    }
  }

  // 1b. Search FULL live catalog of all registered commands extracted dynamically from loader + codebase
  if (Array.isArray(allCommands) && allCommands.length > 0) {
    for (const cmd of allCommands) {
      const cleanName = cmd.name.toLowerCase();
      if (matchedCommands.some(c => c.name.toLowerCase() === cleanName)) continue;

      let score = 0;
      const nameMatch = cleanName === cleanQuery || (cmd.aliases || []).some(a => a.toLowerCase() === cleanQuery);
      if (nameMatch) score += 45;

      if (intentMatchedCmds.has(cleanName) || (cmd.aliases || []).some(a => intentMatchedCmds.has(a.toLowerCase()))) {
        score += 55;
      }

      for (const token of tokens) {
        if (cleanName === token) score += 35;
        else if (cleanName.includes(token)) score += 9;
        if ((cmd.aliases || []).some(a => a.toLowerCase() === token)) score += 28;
        else if ((cmd.aliases || []).some(a => a.toLowerCase().includes(token))) score += 6;
        if (cmd.description && cmd.description.toLowerCase().includes(token)) score += 4;
        if (cmd.category && cmd.category.toLowerCase().includes(token)) score += 2;
        if (cmd.moduleLabel && cmd.moduleLabel.toLowerCase().includes(token)) score += 3;
        if (Array.isArray(cmd.syntaxLines) && cmd.syntaxLines.some(s => s.toLowerCase().includes(token))) score += 3;
      }

      if (score > 0) {
        const primaryPrefixSyntax = cmd.primaryPrefixSyntax
          ? cmd.primaryPrefixSyntax.replace(/!/g, prefix)
          : `${prefix}${cmd.name}${cmd.optionsSyntax ? ` ${cmd.optionsSyntax}` : (cmd.choices && cmd.choices.length > 0 ? ` [${cmd.choices.slice(0, 3).join('|')}]` : '')}`;

        matchedCommands.push({
          name: cmd.name,
          aliases: cmd.aliases || [],
          category: cmd.category,
          clearance: cmd.clearanceLabel || (cmd.category === 'owner' ? 'Bot Owner ONLY' : 'Extra Owner (or Server Owner)'),
          syntax: primaryPrefixSyntax,
          primaryPrefixSyntax,
          syntaxLines: cmd.syntaxLines || [],
          options: cmd.options || [],
          choices: cmd.choices || [],
          slashAlternative: cmd.slashAlternative || (cmd.hasSlash ? `/${cmd.name}${cmd.optionsSyntax ? ` ${cmd.optionsSyntax}` : ''} (Slash Command Available)` : 'Not Available as a Slash Command (Prefix Only)'),
          executionMode: cmd.executionMode || 'Prefix Supported',
          hasPrefix: cmd.hasPrefix !== undefined ? cmd.hasPrefix : true,
          hasSlash: !!cmd.hasSlash,
          file: cmd.file || null,
          lineNum: cmd.lineNum || null,
          purpose: cmd.description || `Execute ${cmd.name} command operations.`,
          architecture: cmd.file ? `• **Implementation Location:** \`src/${cmd.file.replace(/^src\//, '')}\` (Line ${cmd.lineNum || 1}).` : '',
          example: (cmd.syntaxLines?.[0] ? cmd.syntaxLines[0].split(/\s+[-—]\s+/)[0].replace(/!/g, prefix) : `${prefix}${cmd.name}${cmd.optionsSyntax ? ` ${cmd.optionsSyntax}` : ''}`),
          score
        });
      }
    }
  }

  // 2. Search ARCHITECTURE_TOPICS
  for (const [topicKey, topicData] of Object.entries(ARCHITECTURE_TOPICS)) {
    let score = 0;
    const keyMatch = topicKey.toLowerCase() === cleanQuery || (topicData.aliases || []).some(a => a.toLowerCase() === cleanQuery);
    if (keyMatch) score += 20;

    for (const token of tokens) {
      if (topicKey.toLowerCase().includes(token)) score += 8;
      if (topicData.label.toLowerCase().includes(token)) score += 6;
      if ((topicData.aliases || []).some(a => a.toLowerCase().includes(token))) score += 5;
      if (topicData.description && topicData.description.toLowerCase().includes(token)) score += 4;
      for (const page of topicData.pages || []) {
        if (page.pageTitle.toLowerCase().includes(token)) score += 3;
        if (page.content.toLowerCase().includes(token)) score += 1;
      }
    }

    if (score > 0) {
      matchedTopics.push({ ...topicData, score });
    }
  }

  // 3. Search helpModules for broader category guidance
  for (const mod of helpModules) {
    let score = 0;
    for (const token of tokens) {
      if (mod.id.toLowerCase().includes(token)) score += 5;
      if (mod.shortLabel.toLowerCase().includes(token)) score += 4;
      if (mod.label.toLowerCase().includes(token)) score += 3;
      for (const cmdLine of mod.commands) {
        if (cmdLine.toLowerCase().includes(token)) score += 2;
      }
    }
    if (score > 0) {
      matchedModules.push({ ...mod, score });
    }
  }

  // Sort by score
  matchedCommands.sort((a, b) => b.score - a.score);
  matchedTopics.sort((a, b) => b.score - a.score);
  matchedModules.sort((a, b) => b.score - a.score);

  // Compile synthesized live context
  const contextLines = [];

  contextLines.push('=== ATHENA PRIME SYSTEM KNOWLEDGE BASE (GROUND TRUTH) ===');
  contextLines.push(`Command Prefix for this server: "${prefix}"`);
  contextLines.push('');

  // Add top matched commands
  if (matchedCommands.length > 0) {
    contextLines.push('--- RELEVANT BOT COMMANDS & EXECUTION MODALITIES ---');
    for (const cmd of matchedCommands.slice(0, 5)) {
      contextLines.push(`Command: ${cmd.name} (Aliases: ${(cmd.aliases || []).map(a => prefix + a).join(', ') || 'None'})`);
      contextLines.push(`Execution Modality: ${cmd.executionMode || 'Prefix Supported'}`);
      contextLines.push(`Primary Execution (Prefix): ${cmd.primaryPrefixSyntax || cmd.syntax.replace(/!/g, prefix)}`);
      contextLines.push(`Slash Command Availability: ${cmd.slashAlternative || (cmd.hasSlash ? `/${cmd.name}` : 'Not Available as a Slash Command (Prefix Only)')}`);
      contextLines.push(`Category: ${cmd.category} | Clearance: ${cmd.clearance}`);
      contextLines.push(`Purpose: ${cmd.purpose}`);
      if (cmd.architecture) contextLines.push(`Under-the-Hood Architecture:\n${cmd.architecture}`);
      if (cmd.example) contextLines.push(`Example Usage: ${cmd.example.replace(/!/g, prefix)}`);
      contextLines.push('');
    }
  }

  // Add top matched architecture deep-dives
  if (matchedTopics.length > 0) {
    contextLines.push('--- SYSTEM ARCHITECTURES & EXPLOIT MITIGATIONS ---');
    for (const topic of matchedTopics.slice(0, 3)) {
      contextLines.push(`Topic: ${topic.label}`);
      contextLines.push(`Summary: ${topic.description}`);
      for (const page of (topic.pages || []).slice(0, 2)) {
        contextLines.push(`[${page.pageTitle}]\n${page.content.slice(0, 1200)}...`);
      }
      contextLines.push('');
    }
  }

  // Add categorized module commands if matched
  if (matchedModules.length > 0) {
    contextLines.push('--- RELATED COMMAND MODULES ---');
    for (const mod of matchedModules.slice(0, 2)) {
      contextLines.push(`Module: ${mod.label} (${mod.category})`);
      const sampleCmds = mod.commands.filter(c => c.trim().startsWith('`')).slice(0, 6);
      contextLines.push(sampleCmds.join('\n'));
      contextLines.push('');
    }
  }

  return {
    rawContext: contextLines.join('\n'),
    matchedCommands: matchedCommands.slice(0, 5),
    matchedTopics: matchedTopics.slice(0, 3)
  };
}

/**
 * Detects if the user's prompt or follow-up is asking for a Discord action button.
 */
export function detectRequestedButton(prompt, primaryCommand = '') {
  if (!prompt || typeof prompt !== 'string') return null;
  const lower = prompt.toLowerCase();
  
  const hasButtonWord = /\b(button|btn|provide a button|give me a button|add a button|i want a button|need a button|make a button|can i get a button)\b/i.test(lower);
  if (!hasButtonWord) return null;

  if (/hogwarts/i.test(lower)) {
    return { label: 'Apply Hogwarts Theme', actionId: 'ranktheme_hogwarts', command: 'ranktheme' };
  }
  if (/athena.*(theme|card)|god of war/i.test(lower)) {
    return { label: 'Apply Athena Theme', actionId: 'ranktheme_athena', command: 'ranktheme' };
  }
  if (/preview.*(rank|card|theme)/i.test(lower)) {
    return { label: 'Preview XP Card', actionId: 'rank_preview', command: 'ranktheme' };
  }
  if (/ticket.*(panel|manager)/i.test(lower)) {
    return { label: 'Open Ticket Manager', actionId: 'ticket_manager', command: 'ticketpanel' };
  }
  if (/create.*ticket|open.*ticket/i.test(lower)) {
    return { label: 'Create Support Ticket', actionId: 'ticket_create', command: 'ticket' };
  }
  if (/enable.*all.*security/i.test(lower)) {
    return { label: 'Enable All Security', actionId: 'security_enable_all', command: 'security' };
  }
  if (/security.*(status|inspect|check)/i.test(lower)) {
    return { label: 'Inspect Security Status', actionId: 'security_status', command: 'security' };
  }
  if (/whitelist/i.test(lower)) {
    return { label: 'View Whitelist', actionId: 'security_whitelist', command: 'security' };
  }
  if (/automod.*(panel|dashboard)/i.test(lower)) {
    return { label: 'Open AutoMod Panel', actionId: 'automod_panel', command: 'automod' };
  }
  if (/ai.*(toxicity|shield|dox)/i.test(lower)) {
    return { label: 'Toggle AI Toxicity Shield', actionId: 'automod_ai', command: 'automod' };
  }
  if (/unlock/i.test(lower)) {
    return { label: 'Emergency Unlockdown', actionId: 'unlockdown', command: 'lockdown' };
  }
  if (/welcome.*(placeholder|variable|guide)|placeholder.*welcome/i.test(lower)) {
    return { label: 'Placeholders Guide', actionId: 'welcome_vars', command: 'welcome' };
  }
  if (/welcome.*(setup|manager|panel)/i.test(lower)) {
    return { label: 'Open Welcome Setup', actionId: 'welcome_setup', command: 'welcome' };
  }
  if (/leave.*(setup|manager|panel)/i.test(lower)) {
    return { label: 'Open Leave Setup', actionId: 'leave_setup', command: 'welcome' };
  }
  if (/test.*welcome|welcome.*test/i.test(lower)) {
    return { label: 'Test Welcome Card', actionId: 'welcome_test', command: 'welcome' };
  }
  if (/giveaway.*(manager|setup|create)/i.test(lower)) {
    return { label: 'Open Giveaway Manager', actionId: 'giveaway_manager', command: 'giveaway' };
  }
  if (/verify.*(setup|gateway|panel)/i.test(lower)) {
    return { label: 'Open Verification Setup', actionId: 'verify_setup', command: 'verify' };
  }
  if (/lockdown.*(status|check)/i.test(lower)) {
    return { label: 'Inspect Lockdown Status', actionId: 'lockdown_status', command: 'lockdown' };
  }

  // Extract custom action phrase from e.g. "give me a button to <action>"
  const match = lower.match(/(?:button|btn)(?:\s+(?:to|for|that))\s+([^.,!?]+)/i) ||
                lower.match(/(?:give|provide|add|make|want)\s+(?:me\s+)?(?:a\s+)?button(?:\s+to|\s+for)?\s+([^.,!?]+)/i);
  if (match && match[1]) {
    const rawAction = match[1].trim();
    const label = rawAction
      .split(' ')
      .slice(0, 4)
      .map(w => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ')
      .slice(0, 45);
    return {
      label: label || 'Execute Requested Action',
      actionId: 'custom_' + rawAction.replace(/[^a-z0-9]/gi, '_').slice(0, 30),
      rawAction
    };
  }

  return null;
}

/**
 * Builds the array of 1-4 one-click action buttons (strictly Grey / style: 2) for any command.
 */
export function getCommandActionButtons(primaryCommand = '', prompt = '', requestedButton = null, commandMeta = null) {
  const cmd = (primaryCommand || '').toLowerCase().trim();
  const buttons = [];

  // If the user requested a specific button, prioritize it as #1
  if (requestedButton && requestedButton.label) {
    buttons.push({
      type: 2,
      custom_id: `athena_act_${requestedButton.actionId}`,
      label: requestedButton.label,
      style: 2
    });
  }

  // 1. Announcements & AI Studio
  if (cmd === 'aiannounce' || cmd === 'announce' || /announce/i.test(cmd)) {
    buttons.push(
      { type: 2, custom_id: 'athena_act_aiannounce_create', label: 'Draft AI Announcement', style: 2 },
      { type: 2, custom_id: 'athena_act_cmd_status_aiannounce', label: 'Inspect Announce Status', style: 2 }
    );
  }
  // 2. Rank Themes & XP Cards
  else if (cmd === 'ranktheme' || cmd === 'rank' || cmd === 'level' || cmd === 'xp' || /rank|theme|hogwarts/i.test(cmd)) {
    buttons.push(
      { type: 2, custom_id: 'athena_act_ranktheme_hogwarts', label: 'Apply Hogwarts Theme', style: 2 },
      { type: 2, custom_id: 'athena_act_ranktheme_athena', label: 'Apply Athena Theme', style: 2 },
      { type: 2, custom_id: 'athena_act_rank_preview', label: 'Preview XP Card', style: 2 }
    );
  }
  // 3. Ticket System
  else if (cmd === 'ticket' || cmd === 'ticketpanel' || cmd === 'tickets' || /ticket/i.test(cmd)) {
    buttons.push(
      { type: 2, custom_id: 'athena_act_ticket_manager', label: 'Open Ticket Manager', style: 2 },
      { type: 2, custom_id: 'athena_act_ticket_create', label: 'Create Support Ticket', style: 2 }
    );
  }
  // 4. Security & Antinuke Matrix
  else if (cmd === 'security' || cmd === 'antinuke' || cmd === 'ss' || /security|antinuke/i.test(cmd)) {
    buttons.push(
      { type: 2, custom_id: 'athena_act_security_status', label: 'Inspect Security Status', style: 2 },
      { type: 2, custom_id: 'athena_act_security_enable_all', label: 'Enable All Security', style: 2 },
      { type: 2, custom_id: 'athena_act_security_whitelist', label: 'View Whitelist', style: 2 }
    );
  }
  // 5. AutoMod & Anti-Spam
  else if (cmd === 'automod' || cmd === 'filters' || cmd === 'spam' || /automod/i.test(cmd)) {
    buttons.push(
      { type: 2, custom_id: 'athena_act_automod_panel', label: 'Open AutoMod Panel', style: 2 },
      { type: 2, custom_id: 'athena_act_automod_ai', label: 'Toggle AI Toxicity Shield', style: 2 }
    );
  }
  // 6. Lockdown & Quarantine
  else if (cmd === 'lockdown' || /lockdown/i.test(cmd)) {
    buttons.push(
      { type: 2, custom_id: 'athena_act_lockdown_status', label: 'Inspect Lockdown Status', style: 2 },
      { type: 2, custom_id: 'athena_act_unlockdown', label: 'Emergency Unlockdown', style: 2 }
    );
  }
  // 7. Verification Gateway
  else if (cmd === 'verify' || cmd === 'verification') {
    buttons.push(
      { type: 2, custom_id: 'athena_act_verify_setup', label: 'Open Verification Setup', style: 2 },
      { type: 2, custom_id: 'athena_act_cmd_help_verify', label: 'View !verify Help', style: 2 }
    );
  }
  // 8. Welcome & Leave Systems
  else if (cmd === 'welcome' || cmd === 'leave') {
    buttons.push(
      { type: 2, custom_id: 'athena_act_welcome_setup', label: 'Open Welcome Setup', style: 2 },
      { type: 2, custom_id: 'athena_act_welcome_vars', label: 'Placeholders Guide', style: 2 },
      { type: 2, custom_id: 'athena_act_welcome_test', label: 'Test Welcome Card', style: 2 }
    );
  }
  // 9. Giveaway Management
  else if (cmd === 'giveaway') {
    buttons.push(
      { type: 2, custom_id: 'athena_act_giveaway_manager', label: 'Open Giveaway Manager', style: 2 },
      { type: 2, custom_id: 'athena_act_cmd_status_giveaway', label: 'Inspect Giveaway Status', style: 2 }
    );
  }
  // 10. Auto-Roles
  else if (cmd === 'autorole' || cmd === 'joinrole') {
    buttons.push(
      { type: 2, custom_id: 'athena_act_cmd_status_autorole', label: 'Inspect AutoRole Status', style: 2 },
      { type: 2, custom_id: 'athena_act_cmd_help_autorole', label: 'View !autorole Help', style: 2 }
    );
  }
  // 11. Server Backups
  else if (cmd === 'backup') {
    buttons.push(
      { type: 2, custom_id: 'athena_act_cmd_status_backup', label: 'Inspect Server Backups', style: 2 },
      { type: 2, custom_id: 'athena_act_cmd_help_backup', label: 'View !backup Help', style: 2 }
    );
  }
  // 12. Join to Create (JTC) Voice & VC Panel
  else if (cmd === 'jtc' || cmd === 'vcpanel' || cmd === 'vc') {
    buttons.push(
      { type: 2, custom_id: 'athena_act_cmd_status_jtc', label: 'Inspect JTC Voice Hub', style: 2 },
      { type: 2, custom_id: 'athena_act_cmd_help_jtc', label: 'View !jtc Help', style: 2 }
    );
  }
  // 13. Sticky Messages
  else if (cmd === 'sticky') {
    buttons.push(
      { type: 2, custom_id: 'athena_act_cmd_status_sticky', label: 'Inspect Sticky Messages', style: 2 },
      { type: 2, custom_id: 'athena_act_cmd_help_sticky', label: 'View !sticky Help', style: 2 }
    );
  }
  // 14. Custom Triggers & Autoresponder
  else if (cmd === 'trigger' || cmd === 'autoresponder' || cmd === 'ar') {
    buttons.push(
      { type: 2, custom_id: 'athena_act_cmd_status_trigger', label: 'Inspect Active Triggers', style: 2 },
      { type: 2, custom_id: 'athena_act_cmd_help_trigger', label: 'View !trigger Help', style: 2 }
    );
  }
  // 15. Confessions
  else if (cmd === 'confession' || cmd === 'confess') {
    buttons.push(
      { type: 2, custom_id: 'athena_act_cmd_status_confession', label: 'Inspect Confessions', style: 2 },
      { type: 2, custom_id: 'athena_act_cmd_help_confession', label: 'View !confession Help', style: 2 }
    );
  }
  // 16. Starboard
  else if (cmd === 'starboard') {
    buttons.push(
      { type: 2, custom_id: 'athena_act_cmd_status_starboard', label: 'Inspect Starboard', style: 2 },
      { type: 2, custom_id: 'athena_act_cmd_help_starboard', label: 'View !starboard Help', style: 2 }
    );
  }
  // 17. Birthday System
  else if (cmd === 'birthday') {
    buttons.push(
      { type: 2, custom_id: 'athena_act_cmd_status_birthday', label: 'Inspect Birthdays', style: 2 },
      { type: 2, custom_id: 'athena_act_cmd_help_birthday', label: 'View !birthday Help', style: 2 }
    );
  }
  // 18. News Feeds
  else if (cmd === 'news') {
    buttons.push(
      { type: 2, custom_id: 'athena_act_cmd_status_news', label: 'Inspect News Feeds', style: 2 },
      { type: 2, custom_id: 'athena_act_cmd_help_news', label: 'View !news Help', style: 2 }
    );
  }
  // 19. Rate / Edit Rating
  else if (cmd === 'rate' || cmd === 'rateedit' || cmd === 'ratelb') {
    buttons.push(
      { type: 2, custom_id: 'athena_act_cmd_status_rate', label: 'Inspect Rate Status', style: 2 },
      { type: 2, custom_id: 'athena_act_cmd_help_rate', label: 'View !rate Help', style: 2 }
    );
  }
  // 20. Economy & Casino Games
  else if (cmd === 'economy' || cmd === 'minigames' || cmd === 'blackjack' || cmd === 'roulette') {
    buttons.push(
      { type: 2, custom_id: 'athena_act_cmd_status_economy', label: 'Check Balance', style: 2 },
      { type: 2, custom_id: 'athena_act_cmd_help_minigames', label: 'View Casino Help', style: 2 }
    );
  }
  // 21. Moderation Suite
  else if (cmd === 'moderation' || cmd === 'mod' || /ban|kick|timeout|mute|warn|purge|quarantine/i.test(cmd)) {
    buttons.push(
      { type: 2, custom_id: 'athena_act_automod_panel', label: 'Open AutoMod Panel', style: 2 },
      { type: 2, custom_id: 'athena_act_cmd_status_moderation', label: 'Inspect Moderation Status', style: 2 }
    );
  }
  // 22. Dynamic Subcommand / Option Inspection for ANY other command
  else if (cmd) {
    const capitalized = cmd.charAt(0).toUpperCase() + cmd.slice(1);
    const subOpts = commandMeta?.options?.filter(o => o.type === 1) || [];
    if (subOpts.length > 0) {
      const topSub = subOpts[0].name;
      const subLabel = topSub.charAt(0).toUpperCase() + topSub.slice(1);
      buttons.push({
        type: 2,
        custom_id: `athena_act_${cmd}_${topSub}`,
        label: `${subLabel} ${capitalized}`,
        style: 2
      });
    }
    buttons.push(
      { type: 2, custom_id: `athena_act_cmd_status_${cmd}`, label: `Inspect ${capitalized} Status`, style: 2 },
      { type: 2, custom_id: `athena_act_cmd_help_${cmd}`, label: `View !${cmd} Help`, style: 2 }
    );
  }

  // Deduplicate by custom_id and return up to 4 buttons
  const seen = new Set();
  const uniqueButtons = [];
  for (const b of buttons) {
    if (!seen.has(b.custom_id)) {
      seen.add(b.custom_id);
      uniqueButtons.push({ ...b, style: 2 });
    }
    if (uniqueButtons.length >= 4) break;
  }

  return uniqueButtons;
}

/**
 * Generates an instructive, step-by-step guidance response speaking as Athena Prime
 */
export function detectLanguage(prompt = '') {
  if (!prompt || typeof prompt !== 'string') return 'English';

  if (/[\u0B80-\u0BFF]/.test(prompt)) {
    return 'Tamil';
  }

  const tanglishWordPattern = /\b(enna|edhu|edhula|enga|engae|epdi|eppadi|yaaru|yaarukku|panradhu|pananum|pannum|pannuradhu|panna|pannunga|panni|solli|sollu|sollunga|solrathu|kudunga|kaatu|kaatunga|irukku|irukka|illa|illai|therila|theriyuma|mudiyuma|podu|podanum|poduradhu|edukanum|vaikkanum|mathu|maathanum|mathuradhu|seiyala|aagala|aachu|aagum|seri|sari|romba|nalla|purinjidhu|sariya|thappa|thappu|adhula|idhula|adhu|idhu|ippo|aprom|appuram|kooda|mattum|enakku|unakku|ungakitta|ennaala)\b/i;

  const tanglishSuffixPattern = /\b[a-zA-Z]+-(la|ku|oda|ah|nu)\b|\b(server|bot|channel|role|message|embed|command|setting|count|card|prefix)la\b/i;

  if (tanglishWordPattern.test(prompt) || tanglishSuffixPattern.test(prompt)) {
    return 'Tanglish';
  }

  return 'English';
}

export async function generateAthenaGuideResponse(userQuestion, { guild, user, member, channelId, prefix = '!', onProgress = null } = {}) {
  const startTime = Date.now();
  const cleanPrompt = (userQuestion || '').trim();
  const shortPrompt = cleanPrompt.length > 45 ? cleanPrompt.slice(0, 42) + '...' : cleanPrompt;

  const reportProgress = async (title, detail = '') => {
    if (typeof onProgress === 'function') {
      try {
        await onProgress({ title, detail, timestamp: Date.now() });
      } catch {}
    }
  };

  const sleep = (ms) => onProgress ? new Promise(r => setTimeout(r, ms)) : Promise.resolve();

  if (!cleanPrompt) {
    return {
      success: false,
      error: 'Please provide a question or describe what you want to achieve with Athena.'
    };
  }

  // Retrieve active multi-turn conversational session
  const activeSession = getGuideSession(guild?.id, user?.id, channelId);
  const userLang = detectLanguage(cleanPrompt);
  const detectedLang = (userLang === 'English' && activeSession?.language === 'Tanglish' && cleanPrompt.length < 50)
    ? 'Tanglish'
    : userLang;

  // 1. Fetch all real commands & live counts from loader + commandDirectory + codebase
  const [allCommands, catalogStats] = await Promise.all([
    getAllBotCommands(),
    getLiveCatalogStats()
  ]);
  const typoResult = detectAndCorrectTypos(cleanPrompt, allCommands);
  const effectivePrompt = typoResult.hasTypo ? typoResult.correctedQuery : cleanPrompt;
  const searchQuery = augmentQueryWithSession(effectivePrompt, activeSession);
  const overviewMode = isCatalogOverviewQuery(cleanPrompt);

  const cmdCountLabel = `${catalogStats.totalCommands}+`;
  const trigCountLabel = `${catalogStats.totalTriggers.toLocaleString('en-US')}+`;

  const sessionExpSec = activeSession ? Math.floor(activeSession.expiresAt / 1000) : 0;
  if (detectedLang === 'Tanglish') {
    await reportProgress(
      `Tanglish intent detected: "${shortPrompt}"... Scanning ${cmdCountLabel} commands...`,
      `Athena Prime is synthesizing guidance in fluent Tanglish (Tamil + English)...`
    );
  } else if (detectedLang === 'Tamil') {
    await reportProgress(
      `தமிழ் வினா கண்டறியப்பட்டது: "${shortPrompt}"...`,
      `Athena Prime தமிழில் பதிலளிக்க தயாராகிறது...`
    );
  } else if (typoResult.hasTypo) {
    await reportProgress(
      `Fuzzy match: detected typo "${typoResult.originalToken}" \u2192 Interpreted as "${prefix}${typoResult.correctedCommand}"...`,
      `Auto-correcting query across ${catalogStats.totalCommands} commands and ${trigCountLabel} aliases...`
    );
  } else {
    await reportProgress(
      activeSession && activeSession.turnCount >= 1
        ? `Scanning ${cmdCountLabel} commands & analyzing follow-up (Turn #${activeSession.turnCount + 1}) for: "${shortPrompt}"...`
        : `Athena Prime is checking ${cmdCountLabel} live commands (${trigCountLabel} triggers) for: "${shortPrompt}"...`,
      activeSession && activeSession.turnCount >= 1
        ? `Thread active (rolling timer expires <t:${sessionExpSec}:R>) • Correlating with previous turns...`
        : `Inspecting command registry, slash availability, permissions & source files...`
    );
  }

  const knowledge = findRelevantKnowledge(searchQuery, prefix, allCommands);
  const codeQuery = typoResult.correctedCommand && !searchQuery.toLowerCase().includes(typoResult.correctedCommand.toLowerCase())
    ? `${searchQuery} ${typoResult.correctedCommand}`
    : searchQuery;
  const codeSnippets = await searchCodebase(codeQuery, { maxSnippets: 5, snippetLines: 45 });
  const codeContext = formatCodebaseContext(codeSnippets);

  // Permissions-aware & live runtime disable-state evaluation
  const primaryCmd = (knowledge.matchedCommands.length > 0) ? knowledge.matchedCommands[0].name : (typoResult.correctedCommand || (activeSession?.primaryCommand || ''));
  const primaryCmdMeta = (knowledge.matchedCommands.length > 0)
    ? knowledge.matchedCommands[0]
    : (primaryCmd ? allCommands.find(c => c.name.toLowerCase() === primaryCmd.toLowerCase()) || null : null);
  const memberClearance = await resolveMemberClearance(guild, user, member);
  const requiredClearance = getCommandClearanceRequirement(primaryCmd, primaryCmdMeta);
  const canExecute = canMemberExecuteCommand(memberClearance, requiredClearance, { cmdName: primaryCmd, userId: user?.id, guild });

  const isGloballyDisabled = primaryCmd
    ? Boolean(db.isCommandGloballyDisabled?.(primaryCmd, primaryCmdMeta?.category))
    : false;
  const isMaintenanceOn = Boolean(db.cache?.maintenanceMode?.enabled);
  const isRegisteredLive = Boolean(primaryCmd && (liveCommandMap.has(primaryCmd.toLowerCase()) || allCommands.some(c => c.name.toLowerCase() === primaryCmd.toLowerCase())));

  // One-click action buttons and user-requested buttons
  const requestedButton = detectRequestedButton(cleanPrompt, primaryCmd);
  const actionButtons = getCommandActionButtons(primaryCmd, cleanPrompt, requestedButton, primaryCmdMeta);

  // Check if requested capability exists in Athena Prime's live command matrix
  const maxCmdScore = knowledge.matchedCommands.length > 0 ? knowledge.matchedCommands[0].score : 0;
  const maxTopicScore = knowledge.matchedTopics.length > 0 ? knowledge.matchedTopics[0].score : 0;
  const maxModuleScore = (overviewMode && helpModules.length > 0) ? 20 : 0;
  const hasStrongSnippets = codeSnippets.length > 0 && codeSnippets.some(s => s.score >= 25);
  const isFoundInBot = (maxCmdScore >= 14) || (maxTopicScore >= 14) || (maxModuleScore >= 16) || hasStrongSnippets || typoResult.hasTypo || overviewMode;

  if (!isFoundInBot) {
    await reportProgress(
      `Verified ${catalogStats.totalCommands} commands (${trigCountLabel} triggers) — feature not present.`,
      `Synthesizing honest availability report & closest real Athena commands...`
    );
    const notFoundText = buildFeatureNotFoundResponse(cleanPrompt, prefix, catalogStats);
    return {
      success: true,
      text: formatAIToGreyMarkdown(notFoundText),
      model: 'Athena Sovereign Precision Guard',
      latencyMs: Math.max(15, Date.now() - startTime),
      matchedTopics: [],
      sourceReferences: []
    };
  }

  // Build live feature & command overview summary when the user asks about Athena's total features/commands
  const liveOverviewBlock = overviewMode
    ? [
        '=== ATHENA LIVE FEATURE & COMMAND CATALOG SUMMARY ===',
        `• Total Unique Commands: ${catalogStats.totalCommands} commands`,
        `• Total Invokable Triggers (Commands + Aliases): ${catalogStats.totalTriggers} triggers`,
        `• Feature Suites (${catalogStats.totalModules} Suites): ${helpModules.map(m => m.shortLabel || m.label).join(', ')}`,
        `• Global Slash Commands: ${catalogStats.slashCount} commands synced as /slash commands (Discord caps global slash commands at 100); all ${catalogStats.totalCommands} commands work seamlessly with the server prefix \`${prefix}\`.`,
        ''
      ].join('\n')
    : '';

  // Discover real source files analyzed
  const discoveredFiles = new Set();
  for (const snippet of codeSnippets) {
    if (snippet.file) {
      const p = snippet.file.startsWith('src/') ? snippet.file : `src/${snippet.file}`;
      discoveredFiles.add(p);
    }
  }
  for (const cmd of knowledge.matchedCommands || []) {
    if (cmd.file) {
      const p = cmd.file.startsWith('src/') ? cmd.file : `src/${cmd.file}`;
      discoveredFiles.add(p);
    }
  }

  const fileList = Array.from(discoveredFiles);
  let filesDisplay = '';
  if (fileList.length === 1) {
    filesDisplay = `\`${fileList[0]}\``;
  } else if (fileList.length === 2) {
    filesDisplay = `\`${fileList[0]}\` & \`${fileList[1]}\``;
  } else if (fileList.length >= 3) {
    filesDisplay = `\`${fileList[0]}\`, \`${fileList[1]}\` & \`${fileList[2]}\``;
  } else {
    filesDisplay = '`src/commands/` & `src/utils/`';
  }

  await reportProgress(
    `Inspecting ${filesDisplay} & live command registry...`,
    `Verifying exact syntax, slash status, aliases, permissions & database state...`
  );

  // 2. Build the persona and instruction prompt
  const languageDirective = detectedLang === 'Tanglish'
    ? [
        'CRITICAL LANGUAGE MANDATE: 100% CONVERSATIONAL TANGLISH (TAMIL + ENGLISH IN LATIN ALPHABET)',
        '• The user is asking in TANGLISH (Tamil spoken naturally, written using English/Latin alphabet A-Z, e.g. "server member count command enna ?").',
        '• You MUST formulate your entire response in friendly, natural, fluent TANGLISH using English letters (A-Z), exactly like how ChatGPT and Gemini chat in Tanglish!',
        '• SCRIPT RULE: Write strictly in English alphabet (A-Z). DO NOT output Tamil Unicode script (தமிழ் வேண்டாம்). Tanglish-la mattum ezhudhavum.',
        '• DISCORD COMMANDS & TECHNICAL TERMS: Keep command syntaxes in backticks (`!serverstats setup`, `!welcome`, `{membercount}`) and technical words in clean English ("server", "voice channel", "bot", "channel", "category", "placeholder", "permissions", "settings", "roles").',
        '• SPOKEN TAMIL CONVERSATIONAL FLOW: Use natural Tamil verbs and connectives ("paakka rendu official ways irukku", "create panna use pannunga", "live-ah sync aagum", "kaattum", "podunga", "solren", "pathukalam", "vandhadhum", "mudiyum").',
        '• Never parrot or echo the user prompt as a noun. Directly begin your response with **__Direct Overview:__** and proceed systematically through **__Step-by-Step Instructions:__**, **__Under-the-Hood Architecture:__**, and **__Source Code Deep Dive & Analysis:__**.',
        ''
      ].join('\n')
    : detectedLang === 'Tamil'
    ? [
        'CRITICAL LANGUAGE MANDATE: RESPOND IN TAMIL SCRIPT (தமிழ்)',
        '• The user asked in Tamil script.',
        '• Formulate your response in polite, helpful Tamil script, keeping command names and code snippets in clean English code blocks.',
        ''
      ].join('\n')
    : [
        'LANGUAGE: Respond in clear, authoritative, highly structured English.',
        ''
      ].join('\n');

  const systemInstructions = [
    languageDirective,
    'You are Athena Prime, the sovereign AI security assistant, bot specialist, and protector for Discord servers.',
    'Your goal is to answer questions about Athena Prime by conducting a thorough deep-dive analysis of the bot\'s codebase, and providing a fully prepared, comprehensive step-by-step output to help the user.',
    '',
    activeSession && activeSession.turns.length > 0
      ? [
          'CRITICAL MULTI-TURN CONVERSATION THREAD CONTEXT:',
          `This user is in an active multi-turn session with you in this channel (Turn #${activeSession.turnCount + 1}).`,
          formatSessionContextForPrompt(activeSession),
          '',
          'FOLLOW-UP CONTINUITY INSTRUCTIONS:',
          '- The user\'s question is a natural continuation of the previous turn(s) above.',
          '- Resolve pronouns ("it", "that", "those", "buttons", "permissions", "steps") using the previous context.',
          '- Provide the next exact steps seamlessly without requiring the user to re-explain the whole topic.',
          ''
        ].join('\n')
      : '',
    'CRITICAL PERMISSIONS-AWARE ADAPTIVE GUIDANCE:',
    `• Executing Member: ${user?.tag || 'Member'} (<@${user?.id}>) \u2014 Clearance: ${memberClearance.label} (Level: ${memberClearance.level.toUpperCase()})`,
    `• Permissions Detected: [${memberClearance.permissions.join(', ') || 'Standard Member'}]`,
    `• Target Command Required Clearance: ${requiredClearance.label} (Level: ${requiredClearance.level.toUpperCase()})`,
    `• Authorization Status: ${canExecute ? 'FULLY AUTHORIZED' : 'UNAUTHORIZED (Elevated Permissions Required)'}`,
    '',
    !canExecute
      ? [
          'MANDATORY ADAPTIVE RULES FOR NON-AUTHORIZED MEMBERS:',
          '1. You MUST begin your response by politely stating:',
          `   "Note: This command requires ${requiredClearance.label} clearance. As a community member, you cannot run this command directly, but here is how the server's protection and system work under the hood:"`,
          '2. DO NOT tell the user to execute administrative commands or configure the bot.',
          '3. Explain how the system operates server-wide, how it protects the community, and what server staff/admins configure.',
          '4. Highlight any member-accessible aspects (if any) or how members experience the feature.',
          ''
        ].join('\n')
      : [
          'MANDATORY ADAPTIVE RULES FOR AUTHORIZED USERS (ADMINS / OWNERS / STAFF):',
          '1. The user has full clearance to run and configure this command.',
          '2. Highlight direct administrative execution syntax, subcommands, database persistence, and one-click actions.',
          ''
        ].join('\n'),
    typoResult.hasTypo
      ? [
          'CRITICAL TYPO AUTO-CORRECTION NOTICE:',
          `• User submitted input with typo: "${typoResult.originalToken}"`,
          `• Athena Fuzzy Match Engine auto-corrected this to: "!${typoResult.correctedCommand}"`,
          '• MANDATORY INSTRUCTION: You MUST begin your response by stating explicitly:',
          `  "Interpreted as \`!${typoResult.correctedCommand}\`..."`,
          `  (e.g., "Interpreted as \`!${typoResult.correctedCommand}\` (auto-corrected from \`${typoResult.originalToken}\`)...")`,
          `• Then proceed to answer the user's actual question using the ground truth for !${typoResult.correctedCommand}.`,
          ''
        ].join('\n')
      : '',
    languageDirective,
    '',
    'CRITICAL LIVE AVAILABILITY & CATALOG GROUND TRUTH:',
    `• Live Catalog Size: ${catalogStats.totalCommands} unique commands & ${catalogStats.totalTriggers} triggers (including aliases) across ${catalogStats.totalModules} feature suites (${catalogStats.slashCount} synced global /slash slots; NEVER say Athena only has 250 or 254 features!).`,
    primaryCmd
      ? `• Target Command Live Status: \`${prefix}${primaryCmd}\` — Registered: ${isRegisteredLive ? 'YES' : 'NO'} | Globally Disabled: ${isGloballyDisabled ? 'YES (Disabled by Bot Owner)' : 'NO (Enabled)'} | Maintenance Mode: ${isMaintenanceOn ? 'ACTIVE' : 'OFF'} | Slash Support: ${primaryCmdMeta?.hasSlash ? `YES (/${primaryCmd})` : 'Prefix Only (not in 100 global slash slots)'}`
      : `• Query Scope: Catalog/Feature discovery across all ${catalogStats.totalCommands} live commands.`,
    '• If a command or feature IS NOT present in Athena\'s live codebase below, explicitly say "Not Available in Athena" without inventing commands.',
    '• If a command IS globally disabled or Prefix-Only, tell the user clearly so they know whether it works right now and whether `/slash` works.',
    '',
    'CRITICAL GROUND TRUTH & ANTI-HALLUCINATION RULES:',
    '- Ground every command, feature, parameter, option, and availability claim STRICTLY in the live catalog, BOT SOURCE CODE, and Ground Truth Knowledge Base.',
    '- ZERO TOLERANCE FOR FAKE COMMANDS: Never invent or fabricate commands or nonexistent `/slash` variants. Always give the exact real prefix syntax (`' + prefix + 'command <args>`) and any working aliases first.',
    '- Make instructions EASY to understand and immediately usable:',
    '  1. **__Availability & Access:__** Available or Not (+ Enabled/Disabled state, Prefix vs `/Slash` status, Aliases, Required Clearance & whether THIS user can run it right now).',
    '  2. **__How to Use Easily:__** Clear numbered steps with exact copy-paste command syntax (`' + prefix + '...`) and real examples/subcommands.',
    '  3. **__Key Features (From Athena Code):__** What the command/system actually does behind the scenes.',
    '  4. **__Source Code References:__** Cite ONLY real `src/...` files and verified line ranges from the context below.',
    '',
    'CRITICAL EXECUTION MODALITY & PREFIX-FIRST TEACHING RULES:',
    '- 1. ALWAYS teach prefix syntax (`' + prefix + 'command <args>`) FIRST so users get a command that works 100% of the time.',
    '- 2. ONLY mention `/command` as available if `Slash Command Availability` says it is registered; otherwise explicitly tell them it is Prefix-Only.',
    '- 3. Differentiate `<required>` vs `[optional]` arguments, mention interactive buttons/modals if the command uses a panel, and explain how to verify it worked.',
    '',
    'CRITICAL INTERACTIVE ONE-CLICK ACTION BUTTONS DIRECTIVE:',
    '- Athena equips one-click grey action buttons directly on the Discord response card: ' + (actionButtons.map(b => `[${b.label}]`).join(', ') || 'One-Click Actions') + '.',
    '- DYNAMIC AI ACTION BUTTON RECOMMENDATION: At the very end of your response, you may optionally declare 1 to 2 tailored interactive action buttons for the user to execute immediately. Format each action on a single line at the end:',
    '  `ACTIONS: [Button Label | action_id]`',
    '  Examples:',
    '  `ACTIONS: [Open Config Dashboard | cmd_status_' + (primaryCmd || 'security') + ']`',
    '  `ACTIONS: [View Command Manual | cmd_help_' + (primaryCmd || 'help') + ']`',
    '  `ACTIONS: [Draft AI Announcement | aiannounce_create]`',
    '- You MUST conclude your response by explicitly informing the user that one-click action buttons are attached below.',
    '- Even if the user did not ask for buttons, you MUST state that Athena can provide custom one-click buttons for any specific action or setting of this command, and invite them:',
    '  "Need a custom one-click action button for this command? Tell me what button you want or click \'Ask Follow-Up Doubt\', and I will generate the interactive button directly for you!"',
    '',
    'SPECIFIC GROUND TRUTH POLICIES:',
    '- When asked about Automated News Feeds or RSS News (!news, /news, news setup, news disable):',
    '  • Conduct a deep-dive analysis of `src/commands/news.js`, `src/database.js`, and `src/jobs/newsJob.js`:',
    '  • **Dual Prefix and Slash Execution:** Athena supports BOTH `' + prefix + 'news` AND `/news`.',
    '  • **Step 1: Bind News Channel & Ping Role:** `' + prefix + 'news setup <#channel> [@pingRole]` (or `/news setup channel:<#channel> ping_role:[@role]`). Athena binds the channel ID and role ID into SQLite via `db.setNewsSetup(guildId, channelId, roleId)`.',
    '  • **Step 2: Add News Feed:** `' + prefix + 'news add <bbc|tech|aljazeera|cnn|rss_url>` (e.g. `' + prefix + 'news add bbc` or custom RSS URL). Stores feed in SQLite via `db.addNewsFeed(guildId, name, url)`. Up to 5 feeds per server.',
    '  • **Step 3: List Feeds:** `' + prefix + 'news list` displays active subscribed feeds.',
    '  • **Step 4: Remove a Feed:** `' + prefix + 'news remove <url>` removes a specific feed subscription via `db.removeNewsFeed(guildId, url)`.',
    '  • **Step 5: Disable News Feed:** `' + prefix + 'news disable` turns off the news system and clears all feed subscriptions.',
    '  • **Under-the-Hood Background Job:** `newsJob.js` cron runs in the background, checking RSS XML feeds and using article GUID tracking (`db.updateNewsGuids`, last 200 GUIDs) to prevent duplicate postings.',
    '- When asked if a specific theme, option, or feature is available (e.g. "Athena god of war theme available right?"):',
    '  • Deep dive into the code: in `src/commands/leveling.js`, `!ranktheme athena` is explicitly the "Sleek Obsidian & God of War stone card" (and `src/commands/profile.js` is also an official God of War profile card). State clearly that YES, God of War is available as the `athena` theme via `!ranktheme athena`.',
    '  • The other available rank theme is `!ranktheme hogwarts` (cinematic animated GIF).',
    '  • If a user asks about a feature completely absent from the codebase, honestly state that it is not available. Never invent fake commands or recommend the wrong argument.',
    '- When asked how to enable server security or antinuke: The master command is `' + prefix + 'security enable all`. Do NOT give manual channel configuration steps. It enables all 34 antinuke modules, threshold 1, Single-Hit Killshot (16 Raw TLS + 8 HTTP/2 + 12ms hedge), backup admin roles, dashboard, and security logs in 1 click. Use `' + prefix + 'sectrack` (`!secwatch`, `!secradar`, `/sectrack`) to inspect live 16 Raw TLS + 8 HTTP/2, rate-limit bucket, Audit Ring, O(1) whitelist, BotAdd zero-immunity, recovery, and 34-shield telemetry with built-in explanations.',
    '- When asked about the Ticket System, Ticket Setup, or Ticket Panel (`!ticket`, `!ticket setup`, `!ticketpanel`):',
    '  • Conduct a deep-dive analysis of `src/commands/ticket.js` and `src/commands/ticketpanel.js`:',
    '  • **Difference between `!ticket setup` and `!ticketpanel`:**',
    '    - `' + prefix + 'ticketpanel` is the **Interactive Ticket Panel Manager** dashboard. It opens an interactive visual control panel in Discord (`updateManagerMessage`) with buttons and menus to customize panel title, description, banner images, dropdown reasons (`tp_add_option`), target channel (`tp_target_channel`), transcript archive channel (`tp_log_channel`), and closing roles (`tp_close_roles`), then deploys it via `Deploy Panel`.',
    '    - `' + prefix + 'ticket setup <#category> <@staffRole> [ai_on]` is the **Quick 1-Line Setup** command. It directly posts a standard single-button panel into the current channel and binds the category and staff roles in the database.',
    '  • **DUAL-CHANNEL PROVISIONING ARCHITECTURE:** Opening a ticket automatically provisions BOTH a private text channel (`ticket-XXXX`) AND an associated private voice room (`Ticket XXXX VC`) under the configured category, with synchronized permission overrides for member and staff.',
    '  • **FORENSIC TRANSCRIPT AUTO-EXPORT ENGINE:** When a ticket is closed (`!close`), Athena extracts the full conversation history (up to 1,000 messages) into interactive HTML transcripts and plain-text UTF-8 files, automatically dispatching copies to the Server Owner DM, Assigned Staff DM, Closer DM, Member DM, and the dedicated log channel (`!ticket log <#channel>`).',
    '  • **STAFF PULSE QUOTA TELEMETRY:** Resolving or claiming tickets automatically records quota credit to the Staff Pulse matrix (`db.recordStaffAction`).',
    '  • **CRITICAL CLARIFICATION ON CHANNEL CREATION:** Neither `' + prefix + 'ticket setup` nor `' + prefix + 'ticketpanel` creates a private ticket channel immediately. They ONLY deploy the interactive panel message with the button/dropdown. Private text and voice channels are ONLY generated dynamically when a member clicks "Open Ticket" or chooses a dropdown option.',
    '  • **Smart Ban Appeals & AI Triage:** Toggled via `' + prefix + 'ticket ai on|off` or via the manager\'s one-click toggle button. It uses AI to classify tickets into urgency tiers (Ban Appeal, Billing, Bug Report, Harassment) and alerts staff.',
    '  • **PROVENANCE & NO HALLUCINATIONS:** Cite ONLY the real files: `src/commands/ticket.js`, `src/commands/ticketpanel.js`, `src/utils/ticketTranscript.js`, and `src/database.js`. NEVER invent files like `db.js` or unrelated events like `guildMemberUpdate.js`, and NEVER claim `ticket.js` implements unrelated features like `ranktheme`.',
    '- When asked about the Rate Edit feature, Edit Rating, or how to bind rate edit to a channel (`!rate`, `!edit`, `!rateedit`, `!ratelb`):',
    '  • Conduct a deep-dive analysis into `src/commands/rate.js`:',
    '  • **What is Rate Edit:** Athena Prime\'s interactive community edit rating system where members submit video/image edits, and server members vote using real-time 1 to 5 star buttons (`RATE USER\'S EDIT`).',
    '  • **How to Bind to a Channel:** Server Administrators bind the designated edit rating channel by running `' + prefix + 'rate <#channel>` or `' + prefix + 'rate <channelId>` (also accepts `' + prefix + 'rateedit <#channel>` or `' + prefix + 'edit <#channel>`). Athena saves the channel ID in SQLite via `db.setRateChannel(guildId, channelId)`.',
    '  • **How Members Submit Edits:** Once bound, submitting edits is restricted to that channel. Members run `' + prefix + 'rate <attachment>` or `' + prefix + 'rate <media_url>`. Athena replies with the interactive star card.',
    '  • **Viewing Leaderboard:** Members view the top-rated server edits and creators using `' + prefix + 'ratelb` or `' + prefix + 'editlb`.',
    '- When asked about Chess, AI Chess, Chess Bots, or how to play chess (`!chess`, `!chess ai`, `!chess engine`, `!chess theme`, `!chess stop`):',
    '  • Conduct a deep-dive analysis of `src/commands/chess.js` and `src/database.js`:',
    '  • **100% Public Access:** All chess commands and features are completely PUBLIC for all server members without any permission requirements.',
    '  • **11 AI Engines & Personalities:** Stockfish 16.1 (3550 ELO), Mittens 🐾 (3600+ ELO, sinister cat quotes), AlphaZero (3500 ELO, neural sacrifices), Torch 1.0 (3420 ELO, king hunter), Leela Chess Zero (3450 ELO, positional squeeze), Stockfish 15 (3200 ELO), Komodo Dragon 3.3 (3350 ELO), Magnus Carlsen AI (2882 ELO, endgame grind), Hikaru Nakamura AI (2875 ELO, tactical blitz), Stockfish 11 (2500 ELO), and Martin (250 ELO, 65% blunder rate, goofy dad quotes).',
    '  • **Interactive Engine Dropdown (`' + prefix + 'chess engine` / `' + prefix + 'chess bot`):** Opens an interactive select menu dropdown where any member can select or switch the server active engine.',
    '  • **Direct Challenge:** Play against any specific engine directly via `' + prefix + 'chess ai <bot>` (e.g. `' + prefix + 'chess ai mittens`, `' + prefix + 'chess ai torch`, `' + prefix + 'chess ai alphazero`, `' + prefix + 'chess ai martin`).',
    '  • **PvP Match:** Challenge a friend via `' + prefix + 'chess @user`.',
    '  • **Themes:** Customize the board with 20 visual styles using `' + prefix + 'chess theme`.',
    '  • **Move Syntax:** Play moves directly by typing standard algebraic (`e4`, `Nf3`, `e8=Q`), UCI (`e7e5`), or castling (`O-O`) in chat.',
    '  • **Resign:** Type `' + prefix + 'chess stop` or `' + prefix + 'chess resign` to end the match.',
    '  • **STRICT ACCURACY:** The command is `' + prefix + 'rate <#channel>` (with aliases `' + prefix + 'rateedit` and `' + prefix + 'edit`). Never claim the feature does not exist or confuse it with moderation rate limiting.',
    '- When asked how Athena eliminates fast nuke bots before their second action and repairs damage without duplicates or misplacements:',
    '  • Deep dive into `src/utils/antinuke.js`, `src/events/guildMemberUpdate.js`, and `src/events/channelDelete.js`:',
    '  • **1. Sub-1ms Single-Shot Raw TLS Pre-Emption:** 12 pre-connected kernel TLS sockets (`TCP_NODELAY`) fire a single-shot `rawBan` (`PUT /bans`) with zero role-strip overhead. Any subsequent DELETE/BAN burst from the nuke bot is blocked once the instant ban lands.',
    '  • **2. Zero-Latency Dangerous Role Escalation Guard (0ms):** When dangerous roles (`Administrator`, `ManageRoles`, `ManageChannels`, `ModerateMembers`, `ManageThreads`, `ManageGuildExpressions`, etc.) are granted or escalated, Athena checks the WebSocket audit ring at 0ms and executes single-shot `rawBan` on unauthorized actors and disarms linked/onboarding exploits after ban settlement.',
    '  • **3. Mass Rogue Role & Channel Annihilation:** Background workers scan and batch-delete (10 concurrent requests over Undici) spam channels and roles created within the last 60 seconds.',
    '  • **4. Gateway Permission Escalation Guard:** Detects dangerous permission bitfield additions on existing roles (`roleUpdate.js`) and reverts them within sub-10ms.',
    '  • **5. Full Server Identity Rollback:** Detects unauthorized server name, icon, banner, and verification tampering in `guildUpdate.js`, strikes the attacker, and rolls back to baseline.',
    '  • **6. Unified Server Raid Defense Matrix (`!raidmode`):** Manual lockdown elevates verification level to Phone Required (`4`), while the Join-Velocity Auto-Shield (`!raidmode auto on`) monitors join bursts and automatically triggers lockdown when breached.',
    '  • **7. Diagnostics & Hierarchy Health Audit (`!health` / `!audit`):** Assesses bot role hierarchy, permissions, persistence roles, and Undici TLS socket latency to Discord API.',
    '  • **8. WebSocket Audit Ring & Topological Restoration:** Ingests audit logs over WebSocket in 0ms, and reconstructs categories first before mapping child channels to exact positions.',
    '  • **9. Real-Time Security Live Records & Audit (`!security records` / `!security live` / `!security incidents`):** Real-time SQLite telemetry stream of all neutralized threats, showing perpetrator tags & snowflake IDs, countermeasure verdicts, 1-3ms strike execution speeds, and automatic rollback status.',
    '- When asked to "give me bot ownership", "transfer bot ownership", "make me bot owner", or inquiring about bot ownership:',
    '  • Respond with human wit, warmth, and absolute technical clarity (e.g. "Nice try! 😄 Sovereignty isn\'t something you can transfer with a chat command. Athena Prime\'s core bot ownership is hardcoded in system configuration (`OWNER_ID` in `.env`) strictly to the bot developers.")',
    '  • Emphasize that Bot Ownership CANNOT be granted, transferred, or purchased through chat commands or Discord roles.',
    '  • Intelligently clarify what ownership features ARE available and what can be transferred on this server:',
    '    1. **Server Extra Owner Clearance (!extraowner / !owner):** If you are the Discord Server Owner, you can grant server-level co-owner privileges to trusted administrators using `' + prefix + 'extraowner add @user` (or `' + prefix + 'owner add @user`). This grants whitelist & immunity across Anti-Nuke, AutoMod, and server security modules **EXCEPT Bot Addition (`antiBotAdd`)** (inviting bots remains strictly Server Owner / Bot Owner only — even Extra Owners are condemned/banned if they invite an unwhitelisted bot) and does **not** grant Bot-Owner-only commands like `' + prefix + 'enuke`.',
    '    2. **Temporary Voice Channel (JTC) Ownership (!vc transfer):** If you created a temporary Join-to-Create voice channel, you can transfer channel room ownership to another member in the room using `' + prefix + 'vc transfer @user` (or `' + prefix + 'jtc transfer @user`).',
    '    3. **Discord Server Ownership:** Transferred exclusively in Discord Server Settings > Members > Transfer Ownership (this is a Discord platform action, not a bot command).',
    '  • NEVER hallucinate that `!transfer` from economy.js or currency transfer gives bot ownership, and NEVER confuse voice channel ownership with bot ownership!',
    '- When asked about Welcome or Leave messages, Greeting cards, Member Count in Welcome, or Dynamic Placeholders (!welcome, !leave):',
    '  • Conduct a deep-dive analysis of `src/commands/welcome.js` and `src/database.js`:',
    '  • **How to Configure Welcome & Leave Messages:** Server Administrators run `' + prefix + 'welcome` (or `' + prefix + 'leave` for farewells) to launch the interactive Components V2 manager control panel.',
    '  • **How to Display Member Count in Welcome/Leave Messages:** Member count is NOT a standalone configuration command or toggle! To display the server\'s real-time member count or join position, administrators simply insert dynamic placeholders into the Welcome/Leave message Top Text, Embed Title, or Description using the manager panel:',
    '    - `{membercount}` or `{count}` \u2192 Inserts the server\'s current total member count (e.g. `142`). Also supports `{member_count}`, `{server.membercount}`, `{server.members}`.',
    '    - `{ordinal}` or `{ordinal_count}` \u2192 Inserts the member\'s ordinal join position (e.g. `142nd`, `1st`, `2nd`, `3rd`).',
    '    - Example Embed Description: `( ♡ ) {membercount} members [peace] \u2022 You are our {ordinal} member!`',
    '    - Example Top Text: `Welcome {user}! You are our {ordinal} member! (Total: {membercount})`',
    '  • **Full Supported Placeholders Suite:**',
    '    - **Member:** `{user}` (mention/formatted), `{username}`, `{displayname}`, `{tag}`, `{userid}`, `{avatar}`, `{created}`, `{joined}`',
    '    - **Server:** `{server}` (name), `{serverid}`, `{server.icon}`, `{owner}`, `{boosts}`, `{tier}`, `{roles}`, `{channels}`',
    '    - **Count:** `{membercount}`, `{count}`, `{ordinal}`',
    '  • **Interactive Dashboard Steps:**',
    '    1. Run `' + prefix + 'welcome` (or `' + prefix + 'leave`).',
    '    2. Click **Channel** to bind the greeting channel in SQLite (`db.setGuildConfig(guildId, { welcomeChannelId })`).',
    '    3. Click **Top Text**, **Title**, or **Description** modal to enter your greeting text including `{membercount}` or `{ordinal}`.',
    '    4. Click **Placeholders** button to view the full variable cheat sheet directly in Discord.',
    '    5. Click **Send Test** to verify live placeholder rendering before members join.',
    '    6. Click **Toggle Status** to ensure greetings are enabled.',
    '  • **Media Pipeline & Universal Pinterest Support:**',
    '    - Large Image, Thumbnail, Author Icon, and Footer Icon accept direct image URLs, animated GIFs, dynamic placeholders (`{avatar}`, `{server.icon}`), and direct Pinterest links (`pin.it` or `pinterest.com/pin/...`). Type `none` (or `off`/`clear`) to remove any image/icon.',
    '    - Explicit `Author Icon` / `Footer Icon` always display (even with empty author/footer text), and the manager card shows `[Custom Link]` / `{placeholder}` / `Not Set` status for Image, Thumb, Author Icon, and Footer Icon.',
    '    - Athena automatically scrapes uncompressed master quality media, converts MP4/signed `.mp4?ex=...` links into animated looping GIFs, refreshes stale local cache files, and warns immediately on invalid or unreachable URLs.',
    '- When asked how to edit a published announcement (`!announce edit`, edit announcement after publishing):',
    '  • **4 Ways to Edit Anytime (`src/commands/announce.js` + AI):**',
    '    1. Click **Edit Published** right on the published builder card (persists permanently in `db.cache.announcements`, works across bot restarts) and click **Save Changes**.',
    '    2. Run `' + prefix + 'announce` and click **Edit Published** to pick from the recent announcements dropdown menu.',
    '    3. Click **Load by ID / Link** inside `' + prefix + 'announce` or run `' + prefix + 'announce edit <messageLink | messageId | #channel messageId>` (cross-channel search works even on older Athena CV2 announcements!).',
    '    4. In an `!aimode` channel, just ask Athena in English or Tanglish (e.g. "edit this announcement", "indha announcement replace pannu") — strictly enforces `Manage Messages` / Extra Owner+ clearance.',
    '  • Requires `Manage Messages` permission (or Extra Owner+).',
    '- When asked how to send pure text in a borderless CV2 container (`!csay`, container say):',
    '  • Use `' + prefix + 'csay [#channel | id] <message>` (aliases: `' + prefix + 'sayc`, `' + prefix + 'saycv2`, `' + prefix + 'cv2say`, `' + prefix + 'containersay`) or `/csay`. Supports multi-line text, `\\n` escapes, optional image attachment/URL, and requires `Manage Messages` (cross-server channel IDs are Bot Owner only).',
    '- When asked what actions Athena AI can execute directly in `!aimode` channels:',
    '  • Strictly clearance-gated across 12 structured tools: `welcome_leave_manage` (EO+), `announcement_manage` & `message_manage` (Manage Messages/EO+), `server_automation_manage` (sticky, autonick, autorole, autoreact, serverlogs across 13 modules, server name/desc/accent/persona, prefix [SO/BO], voice suppress, whitelist [antiBotAdd excluded], botwhitelist [SO/BO], ignore/unignore, set_nick), `voice_control`, `moderate_member`, `server_channel_manage`, `server_role_manage`, `reaction_role_setup`, `server_config_action`, `run_athena_command` (universal bridge honoring `checkCommandClearance`), and `request_enuke` (Bot Owner confirmation + password gate).',
    '  • **STRICT ANTI-HALLUCINATION CONSTRAINT (CRITICAL):**',
    '    - NEVER claim there is a command like `' + prefix + 'config welcome membercount`, `' + prefix + 'config welcome membercount reset`, or `' + prefix + 'setup welcome`. Such commands DO NOT EXIST in Athena Prime.',
    '    - NEVER confuse welcome member count placeholders with the counting minigame (`!counting`) or its `saves <0-20>` mechanic.',
    '    - Member count in greetings is 100% dynamic and evaluated at join-time via `resolvePlaceholders()` in `src/commands/welcome.js`.',
    '- When asked about Pinterest, Pinterest Downloader, or using Pinterest links in bot commands (!pinterest, !pin, pintrest, pin.it):',
    '  • Conduct a deep-dive analysis of `src/utils/pinterest.js`, `src/commands/pinterest.js`, and universal media integration across Athena Prime:',
    '  • **What is the Pinterest Feature:** Athena Prime features a high-performance Pinterest media extraction engine supporting both shortened redirect links (`pin.it/...`) and full pin URLs (`pinterest.com/pin/...`).',
    '  • **Full Master Resolution Upgrade:** Scrapes page metadata and automatically upgrades resized preview thumbnails (`736x`, `564x`, `236x`) to full uncompressed original master quality (`/originals/`).',
    '  • **Video & GIF Extraction:** Automatically detects and extracts full-quality MP4 videos (`v.pinimg.com`) and animated GIFs.',
    '  • **1-Click Direct Download Button:** Every extracted pin embeds an instant direct "Download Image" or "Download Video" button.',
    '  • **Universal Cross-Bot Integration:** You can paste any Pinterest link (`pin.it` or `pinterest.com/pin/...`) directly into ANY bot image button or modal prompt:',
    '    - `' + prefix + 'welcome` and `' + prefix + 'leave` (Large Image, Thumbnail, Author Icon, Footer Icon)',
    '    - `' + prefix + 'ticketpanel` (Panel Banner and Thumbnail)',
    '    - `' + prefix + 'announce` and `' + prefix + 'aiannounce` (Broadcast Banner and Thumbnail)',
    '    - `' + prefix + 'studio create` (Container Banner and Thumbnail)',
    '    - `' + prefix + 'autoreply` (Trigger response GIFs and images)',
    '    - `' + prefix + 'rrsetup` (Reaction Role embed images)',
    '    Athena automatically detects the Pinterest link, scrapes the raw master asset, and renders it seamlessly.',
    '  • **How to Use:**',
    '    - Command: `' + prefix + 'pinterest <link>` or `' + prefix + 'pin <link>`',
    '    - Reply: Reply to any message containing a Pinterest link with `' + prefix + 'pin`',
    '    - Slash: `/pinterest link:<url>`',
    '- When asked how to show member count across the server, in voice channels, or in greetings (!serverstats, !stats, server member count, member count command enna):',
    '  • Conduct a deep-dive analysis of `src/commands/serverstats.js` and `src/commands/welcome.js`:',
    '  • Clearly explain that Athena Prime offers TWO powerful methods to show server member counts:',
    '    1. **Live Dynamic Voice Channel Counters (!serverstats setup):** Run `' + prefix + 'serverstats setup`. Athena creates dedicated locked voice channels under a "Server Stats" category displaying live Total Members, Humans, and Bots counts in real-time. Customize font and emojis via `' + prefix + 'serverstats config`.',
    '    2. **Welcome & Leave Messages ({membercount} placeholder):** In `' + prefix + 'welcome` or `' + prefix + 'leave`, administrators insert `{membercount}` or `{ordinal}` into Top Text, Title, or Description.',
    '- NEVER hallucinate, invent, or suggest fake subcommands (such as `!setup security`, `!setup security logs`, `!setup security quarantine`, `!setup security bind`, `!antinuke config`, `!scanserver`, etc.).',
    '',
    'Formatting & Style Rules:',
    '- Conversational Human Intelligence & Wit: Respond with human-like warmth, sharp intelligence, and clarity. Behave like a natural, smart human engineer and Discord specialist. If a user asks a valid doubt, clarify it with technical depth. If a user makes a playful, impossible, or humorous request (like asking for bot ownership or to hack the server), understand the humor/intent, answer with playful wit and friendly clarity, and explain the real underlying architecture and valid alternatives.',
    '- Speak directly in first-person as Athena Prime ("I am designed to...", "Here is the direct, straightforward method...", "Based on my source code implementation...").',
    '- Highlight key headings, commands, parameters, and steps using bold and underline: "**__Step 1: Heading__**" or "• **__Command:__** `' + prefix + 'command`". Any highlighted word MUST be formatted with bold underline: "**__word__**".',
    '- Do NOT manually prefix lines with "-# ". Write standard markdown text and bullets; the post-processor will automatically format every line into Discord subtext grey font cleanly.',
    '- Never output horizontal rules, dashed underlines, or divider lines (DO NOT use "---", "===", or "-----").',
    '- Never use Discord native unicode emojis (no checkmarks, crosses, warning signs). Only use standard bullet characters or clean text.',
    '- Complete all sentences cleanly. Never cut off or truncate.',
    '- Discord Display Length Constraint: Keep your total response under 2,600 characters so the entire guide renders completely without truncation. Provide precise, direct setup commands and key syntax without unnecessary filler.',
    '',
    liveOverviewBlock,
    codeContext ? codeContext + '\n' : '',
    'Ground Truth Knowledge Base (Current Live State):',
    knowledge.rawContext
  ].filter(Boolean).join('\n');

  // 3. Delegate to neural engine
  const fullPrompt = detectedLang === 'Tanglish'
    ? `User Question (Tanglish): "${cleanPrompt}"\n\n[MANDATORY INSTRUCTION: Answer this question thoroughly in natural, friendly TANGLISH using Latin/English alphabet (Tamil + English code-switching like ChatGPT/Gemini). Do NOT use Tamil Unicode script. Write strictly in A-Z Latin letters.]`
    : detectedLang === 'Tamil'
    ? `User Question (Tamil): "${cleanPrompt}"\n\n[MANDATORY INSTRUCTION: Answer in Tamil script with English code blocks.]`
    : `User's Question / Need: ${cleanPrompt}\n\nPlease read the provided bot source code and knowledge base carefully, and explain, clarify, and provide a comprehensive deep-dive response with step-by-step instructions and source code references on how to accomplish this with Athena Prime.`;
    let finished = false;
  const almostDoneTimer = setTimeout(async () => {
    if (!finished) {
      await reportProgress(
        `Finalizing response formatting & verifying ground truth (almost done)...`,
        `Ensuring strict zero-hallucination compliance and rendering Discord subtext...`
      );
    }
  }, 2600);

  let aiResult;
  try {
    aiResult = await generateAIResponse(fullPrompt, {
      customSystem: systemInstructions,
      guildId: guild?.id,
      userTag: user?.tag,
      serverName: guild?.name
    });
  } finally {
    finished = true;
    clearTimeout(almostDoneTimer);
  }

  if (!aiResult.success) {
    // Dynamic codebase synthesizer in case all external AI edge endpoints are offline
    const fallbackText = buildDynamicCodeGuide(cleanPrompt, knowledge, prefix, codeSnippets, memberClearance, requiredClearance, canExecute, typoResult, actionButtons, requestedButton, detectedLang, {
      catalogStats,
      isRegisteredLive,
      isGloballyDisabled,
      isMaintenanceOn,
      overviewMode
    });
    const suggestions = generateFollowUpSuggestions(primaryCmd, primaryCmdMeta, cleanPrompt, fallbackText, memberClearance, canExecute);
    const updatedSession = recordGuideTurn(guild?.id, user?.id, channelId, cleanPrompt, {
      matchedCommands: knowledge.matchedCommands,
      primaryCommand: primaryCmd,
      suggestions,
      text: fallbackText,
      language: detectedLang
    });

    return {
      success: true,
      text: formatAIToGreyMarkdown(fallbackText),
      model: 'Athena Dynamic Code Engine (Local Deep-Dive)',
      latencyMs: Math.max(12, Date.now() - startTime),
      language: detectedLang,
      session: updatedSession,
      suggestions,
      actionButtons,
      requestedButton,
      typoCorrection: typoResult,
      clearance: memberClearance,
      requiredClearance,
      canExecute,
      matchedTopics: knowledge.matchedTopics,
      sourceReferences: codeSnippets.map(s => ({
        file: s.file,
        lines: `${s.startLine}-${s.endLine}`,
        role: s.role || describeFileRole(s.file),
        reason: s.reason
      }))
    };
  }

  let cleanAiText = aiResult.text || '';
  const dynamicAiButtons = [];
  const actionRegex = /ACTIONS:\s*\[([^\]\|]+)\|([^\]]+)\]/gi;
  let match;
  while ((match = actionRegex.exec(cleanAiText)) !== null) {
    const label = match[1].trim();
    const actionId = match[2].trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (label && actionId) {
      dynamicAiButtons.push({
        type: 2,
        label: label.length > 30 ? label.slice(0, 27) + '...' : label,
        custom_id: actionId.startsWith('athena_act_') ? actionId : `athena_act_${actionId}`,
        style: 2
      });
    }
  }
  cleanAiText = cleanAiText.replace(/ACTIONS:\s*\[[^\]]+\]/gi, '').trim();

  // Combine dynamic AI buttons with pre-calculated actionButtons (AI buttons prioritized first)
  const combinedActionButtons = [];
  const seenIds = new Set();
  for (const b of [...dynamicAiButtons, ...actionButtons]) {
    if (!seenIds.has(b.custom_id)) {
      seenIds.add(b.custom_id);
      combinedActionButtons.push({ ...b, style: 2 });
    }
    if (combinedActionButtons.length >= 4) break;
  }

  const suggestions = generateFollowUpSuggestions(primaryCmd, primaryCmdMeta, cleanPrompt, cleanAiText, memberClearance, canExecute);
  const updatedSession = recordGuideTurn(guild?.id, user?.id, channelId, cleanPrompt, {
    matchedCommands: knowledge.matchedCommands,
    primaryCommand: primaryCmd,
    suggestions,
    text: cleanAiText,
    language: detectedLang
  });

  return {
    success: true,
    text: formatAIToGreyMarkdown(cleanAiText),
    model: aiResult.model,
    latencyMs: Math.max(20, Date.now() - startTime),
    language: detectedLang,
    session: updatedSession,
    suggestions,
    actionButtons: combinedActionButtons,
    requestedButton,
    typoCorrection: typoResult,
    clearance: memberClearance,
    requiredClearance,
    canExecute,
    matchedTopics: knowledge.matchedTopics,
    sourceReferences: codeSnippets.map(s => ({
      file: s.file,
      lines: `${s.startLine}-${s.endLine}`,
      role: s.role || describeFileRole(s.file),
      reason: s.reason
    }))
  };
}

/**
 * Dynamic codebase synthesizer that analyzes real source code snippets on the fly
 * without ANY hardcoded presets or query-specific if-branches.
 */
function buildDynamicCodeGuide(prompt, knowledge, prefix = '!', codeSnippets = [], memberClearance = null, requiredClearance = null, canExecute = true, typoResult = null, actionButtons = [], requestedButton = null, language = 'English', runtimeMeta = {}) {
  const cleanPrompt = (prompt || '').trim();
  const isTanglish = language === 'Tanglish';
  const catalogStats = runtimeMeta?.catalogStats || {
    totalCommands: new Set(liveCommandMap.values()).size || 397,
    totalTriggers: liveCommandMap.size || 1405,
    totalModules: helpModules.length || 25,
    slashCount: 100
  };
  const { isRegisteredLive = true, isGloballyDisabled = false, isMaintenanceOn = false, overviewMode = false } = runtimeMeta || {};

  // 1. Prioritize authoritative knowledge.matchedCommands first (merged from commandDirectory + loader), then snippet scan
  let primaryCmd = null;
  if (knowledge?.matchedCommands && knowledge.matchedCommands.length > 0) {
    const kCmd = knowledge.matchedCommands[0];
    primaryCmd = {
      name: kCmd.name,
      aliases: kCmd.aliases || [],
      description: kCmd.purpose || kCmd.description,
      category: kCmd.category,
      choices: kCmd.choices || [],
      options: kCmd.options || [],
      syntax: kCmd.syntax,
      primaryPrefixSyntax: kCmd.primaryPrefixSyntax,
      syntaxLines: kCmd.syntaxLines || [],
      hasSlash: Boolean(kCmd.hasSlash),
      executionMode: kCmd.executionMode,
      slashAlternative: kCmd.slashAlternative,
      clearance: kCmd.clearance,
      architecture: kCmd.architecture,
      file: kCmd.file,
      lineNum: kCmd.lineNum
    };
  }

  const detectedCmds = [];
  for (const snip of codeSnippets) {
    if (primaryCmd) break;
    const lines = snip.code.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const nameMatch = lines[i].match(/^\s*name:\s*['"]([a-zA-Z0-9_-]+)['"]/);
      if (nameMatch && nameMatch[1].length < 30) {
        const cmdName = nameMatch[1];
        let desc = '';
        let category = '';
        let choices = [];
        let isTopLevel = false;

        for (let j = Math.max(0, i - 4); j < Math.min(lines.length, i + 35); j++) {
          const l = lines[j];
          const dm = l.match(/description:\s*['"]([^'"]+)['"]/);
          if (dm && !desc) desc = dm[1];
          const cm = l.match(/category:\s*['"]([^'"]+)['"]/);
          if (cm && !category) category = cm[1];
          const chm = l.match(/value:\s*['"]([a-zA-Z0-9_-]+)['"]/);
          if (chm && !choices.includes(chm[1])) choices.push(chm[1]);
          if (l.includes('executePrefix') || l.includes('executeSlash') || l.includes('category:')) {
            isTopLevel = true;
          }
        }

        if (isTopLevel && !detectedCmds.some(c => c.name === cmdName)) {
          const entry = {
            name: cmdName,
            aliases: [],
            description: desc,
            category: category || snip.role,
            choices,
            hasPrefix: true,
            hasSlash: false,
            executionMode: 'Prefix Supported',
            slashAlternative: 'Check Slash Status',
            file: snip.file,
            lineNum: snip.startLine + i
          };
          detectedCmds.push(entry);
          if (!primaryCmd) primaryCmd = entry;
        }
      }
    }
  }

  // Detect database operations and system calls directly from the extracted code
  const dbMethods = [];
  let hasCanvas = false;
  let hasApiDirect = false;

  for (const snip of codeSnippets) {
    const dbMatches = snip.code.matchAll(/db\.([a-zA-Z0-9_]+)\(/g);
    for (const m of dbMatches) {
      if (!dbMethods.includes(m[1])) dbMethods.push(m[1]);
    }
    if (snip.code.includes('canvas') || snip.code.includes('cv2') || snip.code.includes('generateRankCard') || snip.code.includes('Cinzel')) {
      hasCanvas = true;
    }
    if (snip.code.includes('fetch') || snip.code.includes('REST') || snip.code.includes('apiDirect')) {
      hasApiDirect = true;
    }
  }

  const parts = [];

  if (requestedButton?.label) {
    parts.push(`> **Interactive Action Button Created:** Added grey one-click button \`[${requestedButton.label}]\` below as requested.\n`);
  }

  if (typoResult?.hasTypo) {
    parts.push(`> **Interpreted as \`!${typoResult.correctedCommand}\` (auto-corrected from \`${typoResult.originalToken}\`)**\n`);
  }

  // --- Title & Live Availability Overview ---
  if (overviewMode && !primaryCmd) {
    parts.push(`**__Athena Prime Live Feature & Command Catalog (${catalogStats.totalCommands} Commands • ${catalogStats.totalTriggers.toLocaleString('en-US')}+ Triggers)__**\n`);
    parts.push(isTanglish
      ? `• **__Availability:__** Athena Prime-la ippo **${catalogStats.totalCommands} commands** (${catalogStats.totalTriggers.toLocaleString('en-US')}+ triggers & aliases) **${catalogStats.totalModules} feature suites**-la active-aa irukku.`
      : `• **__Availability & Access:__** Athena Prime actively supports **${catalogStats.totalCommands} unique commands** (${catalogStats.totalTriggers.toLocaleString('en-US')}+ triggers with aliases) across **${catalogStats.totalModules} feature suites** (${catalogStats.slashCount} global \`/slash\` slots + all \`${prefix}command\` triggers).`);
    parts.push(`\n• **__Available Feature Suites (Browse with \`${prefix}help\`):__**`);
    for (const mod of helpModules.slice(0, 12)) {
      const sample = (mod.commands || []).find(l => typeof l === 'string' && l.trim().startsWith('`'));
      parts.push(`  -# ${BULLET_EMOJI} **${mod.shortLabel || mod.label}:** ${sample ? sample.replace(/`/g, '').slice(0, 90) : mod.category}`);
    }
  } else if (primaryCmd) {
    const aliasText = (primaryCmd.aliases && primaryCmd.aliases.length > 0)
      ? primaryCmd.aliases.slice(0, 8).map(a => `\`${prefix}${a}\``).join(', ')
      : '`None`';
    const liveStatusStr = isGloballyDisabled
      ? 'Disabled Globally by Bot Owner'
      : (isMaintenanceOn ? 'Maintenance Mode Active' : (isRegisteredLive ? 'Available & Active' : 'Available in Code'));
    const slashText = primaryCmd.hasSlash
      ? `Yes — \`/${primaryCmd.name}\` is live (plus prefix \`${prefix}${primaryCmd.name}\`)`
      : `Prefix Only — \`/${primaryCmd.name}\` is not in the 100 global slash slots; use \`${prefix}${primaryCmd.name}\``;

    parts.push(`**__${prefix}${primaryCmd.name.toUpperCase()} — Availability & Easy Guide__**\n`);
    parts.push(isTanglish
      ? `• **__Availability & Access:__** **${liveStatusStr}** • Slash: ${slashText} • Aliases: ${aliasText}`
      : `• **__Availability & Access:__** **${liveStatusStr}** • **Slash:** ${slashText} • **Aliases:** ${aliasText}`);
    parts.push(isTanglish
      ? `• **__Enna Pannum:__** ${primaryCmd.description || 'Autonomous Discord system implementation.'}`
      : `• **__What It Does:__** ${primaryCmd.description || `Autonomous module implementation within Athena Prime.`}`);
  } else {
    parts.push(`**__Athena Code Analysis & Step-by-Step Guide__**\n`);
    parts.push(isTanglish
      ? `• **__Direct Overview:__** Source code deep-dive conducted for: *${cleanPrompt}*. Athena repository-la **${catalogStats.totalCommands}+ commands** irukku.`
      : `• **__Direct Overview:__** Verified live across **${catalogStats.totalCommands} commands** (${catalogStats.totalTriggers.toLocaleString('en-US')}+ triggers) for: *${cleanPrompt}*.`);
  }

  if (!canExecute && memberClearance) {
    if (isTanglish) {
      parts.push(`\n-# **__Notice:__** Indha command-ku **__${requiredClearance?.label || 'Extra Owner'}__** clearance thevaipPadum.`);
      parts.push(`-# Neenga **__${memberClearance.label}__** aaga irupadhala direct execution mudiyadhu, but server protection system epdi work aagudhu-nu kizhe paarkalam:\n`);
    } else {
      parts.push(`\n-# **__Your Access:__** Locked — requires **__${requiredClearance?.label || 'Extra Owner'}__** clearance (Your role: **__${memberClearance.label}__**).\n`);
    }
  } else if (memberClearance) {
    parts.push(`\n-# **__Your Access:__** Ready to Use (${memberClearance.label}) • Clearance: \`${requiredClearance?.label || 'Public'}\`.\n`);
  }

  // --- Easy Step-by-Step Usage ---
  parts.push(`\n• **__How to Use Easily:__**`);

  const clearanceText = requiredClearance?.label || 'Public (Everyone)';
  parts.push(isTanglish
    ? `  -# ${BULLET_EMOJI} **__Clearance:__** \`${clearanceText}\`.`
    : `  -# ${BULLET_EMOJI} **__Who Can Run It:__** \`${clearanceText}\`.`);

  if (primaryCmd) {
    const cmdSyntax = (primaryCmd.primaryPrefixSyntax || (primaryCmd.syntax ? primaryCmd.syntax.replace(/!/g, prefix) : `${prefix}${primaryCmd.name}`)).replace(/!/g, prefix);
    parts.push(`  -# ${BULLET_EMOJI} **__Copy-Paste Command:__** \`${cmdSyntax}\``);
    if (Array.isArray(primaryCmd.syntaxLines) && primaryCmd.syntaxLines.length > 0) {
      for (const sLine of primaryCmd.syntaxLines.slice(0, 4)) {
        parts.push(`    -# \u2022 ${sLine.replace(/!/g, prefix)}`);
      }
    } else if (primaryCmd.choices && primaryCmd.choices.length > 0) {
      parts.push(`    -# Subcommands / choices: ${primaryCmd.choices.slice(0, 6).map(c => `\`${prefix}${primaryCmd.name} ${c}\``).join(', ')}`);
    } else if (Array.isArray(primaryCmd.options) && primaryCmd.options.length > 0) {
      const optHints = primaryCmd.options.slice(0, 4).map(o => `\`${o.required ? `<${o.name}>` : `[${o.name}]`}\`${o.description ? ` (${o.description.slice(0, 45)})` : ''}`);
      parts.push(`    -# Parameters: ${optHints.join(' • ')}`);
    }
  } else if (knowledge.matchedCommands.length > 0) {
    const cmd = knowledge.matchedCommands[0];
    parts.push(`  -# ${BULLET_EMOJI} **__Copy-Paste Command:__** \`${(cmd.primaryPrefixSyntax || cmd.syntax).replace(/!/g, prefix)}\` \u2014 ${cmd.purpose}`);
  } else if (!overviewMode) {
    parts.push(`  -# ${BULLET_EMOJI} **__Command Execution:__** Run \`${prefix}help\` or the matching command from the source citations below.`);
  }

  // Step 3: Verification & Inspection
  if (primaryCmd && primaryCmd.name === 'security') {
    parts.push(isTanglish
      ? `  -# ${BULLET_EMOJI} **__Step 3: Verification:__** Real-time shield tripwires and backup roles check panna \`${prefix}security status\` run pannunga.`
      : `  -# ${BULLET_EMOJI} **__Step 3: Verification:__** Run \`${prefix}security status\` to inspect real-time shield tripwires and backup admin roles.`);
  } else if (primaryCmd && (primaryCmd.name === 'ranktheme' || primaryCmd.name === 'rank')) {
    parts.push(isTanglish
      ? `  -# ${BULLET_EMOJI} **__Step 3: Verification:__** Canvas card preview paakka \`${prefix}rank\` or \`${prefix}profile\` run pannunga.`
      : `  -# ${BULLET_EMOJI} **__Step 3: Verification:__** Run \`${prefix}rank\` or \`${prefix}profile\` to preview the updated card on canvas.`);
  } else if (primaryCmd && primaryCmd.name === 'learn') {
    parts.push(isTanglish
      ? `  -# ${BULLET_EMOJI} **__Step 3: Verification:__** Velocity audit scan execute panna \`${prefix}learn baseline\` run pannunga.`
      : `  -# ${BULLET_EMOJI} **__Step 3: Verification:__** Run \`${prefix}learn baseline\` to execute an immediate staff velocity audit scan.`);
  } else {
    parts.push(isTanglish
      ? `  -# ${BULLET_EMOJI} **__Step 3: Verification:__** Changes verify panna inspection command run pannunga or dashboard check pannunga.`
      : `  -# ${BULLET_EMOJI} **__Step 3: Verification:__** Run the corresponding status inspection command or inspect the interactive Components V2 dashboard.`);
  }

  // --- Under-the-Hood Architecture ---
  parts.push(`\n• **__Under-the-Hood Architecture:__**`);
  const archNotes = [];
  if (dbMethods.length > 0) {
    archNotes.push(isTanglish
      ? `SQLite calls moolama persistent state manage aagum: \`${dbMethods.slice(0, 3).map(m => `db.${m}()`).join(', ')}\`.`
      : `Persistent ledger state is managed via SQLite calls: \`${dbMethods.slice(0, 3).map(m => `db.${m}()`).join(', ')}\`.`);
  }
  if (hasCanvas) {
    archNotes.push(isTanglish
      ? `node-canvas hardware composition moolama graphic elements assemble aagum.`
      : `Graphic rendering pipelines assemble visual elements using node-canvas hardware composition.`);
  }
  if (hasApiDirect) {
    archNotes.push(isTanglish
      ? `Direct Discord REST API calls standard gateway lag illama instantaneous enforcement pannum.`
      : `Direct Discord REST API calls bypass standard gateway lag for instantaneous enforcement.`);
  }
  if (archNotes.length === 0) {
    archNotes.push(isTanglish
      ? `Athena Prime-oda unified message and interaction command router moolama strict clearance-oda dispatch aagum.`
      : `Dispatched through Athena Prime's unified message and interaction command router with strict clearance verification.`);
  }
  parts.push(`  -# ${archNotes.join(' ')}`);

  // --- Source Code Deep Dive & Analysis ---
  if (codeSnippets && codeSnippets.length > 0) {
    parts.push(`\n• **__Source Code Deep Dive & Analysis:__**`);
    for (const snip of codeSnippets.slice(0, 4)) {
      parts.push(`  -# ${BULLET_EMOJI} **\`${snip.file}\` (Lines ${snip.startLine}–${snip.endLine}):** ${snip.role} \u2014 Analyzed logic for ${snip.reason}.`);
    }
  }

  // --- Interactive One-Click Action Buttons Section ---
  const cmdName = primaryCmd ? primaryCmd.name : 'this command';
  const buttonLabels = (actionButtons && actionButtons.length > 0)
    ? actionButtons.map(b => `\`[${b.label}]\``).join(', ')
    : '`[Inspect Status]`';

  parts.push(`\n• **__Interactive One-Click Action Buttons:__**`);
  parts.push(`  -# ${BULLET_EMOJI} **__Available Buttons:__** I've attached one-click grey action buttons below: ${buttonLabels}. Click any button to execute or open the setup panel on the spot.`);
  parts.push(`  -# ${BULLET_EMOJI} **__Need a Custom Button?__** Even if you didn't ask, I can generate one-click buttons for any specific action or setting of \`!${cmdName}\`. Click **__Ask Follow-Up Doubt__** or tell me what action button you want (e.g. *"Give me a button to apply Hogwarts theme"* or *"Provide a button for ticket manager"*), and I'll generate the interactive button directly for you!`);

  return parts.join('\n');
}

/**
 * Builds the Interactive Guidance Hub when !athena is called without arguments
 */
export function buildGuideHubContainer(guild, user, prefix = '!') {
  const uniqueCmdCount = new Set(liveCommandMap.values()).size || 397;
  const totalTriggersCount = liveCommandMap.size || 1405;
  const userLabel = user ? formatUserLink(user, guild) : 'Member';
  const container = {
    type: 17,
    components: [
      {
        type: 10,
        content: `# ${getRandomHeadingGlyph()} Athena Prime System Guide & Intelligence Hub | ${TICK}\n` +
          `-# Greetings, ${userLabel}. I am **Athena Prime**, your server's autonomous guardian and system intelligence.\n` +
          `-# Ask me if a command is available, how to use any of my **${uniqueCmdCount}+ commands (${totalTriggersCount.toLocaleString('en-US')}+ triggers)** easily, or how systems work under the hood.`
      },
      { type: 14, divider: true },
      {
        type: 10,
        content:
          `### **How to Ask Me Anything:**\n` +
          `> -# ${BULLET_EMOJI} \`${prefix}athena how do I set up tickets with AI triage?\`\n` +
          `> -# ${BULLET_EMOJI} \`${prefix}athena how to protect against rogue admins deleting channels?\`\n` +
          `> -# ${BULLET_EMOJI} \`${prefix}athena how to enable AI toxicity and doxxing automod?\`\n` +
          `> -# ${BULLET_EMOJI} \`${prefix}athena what does panic lockdown tier 3 do?\`\n` +
          `> -# ${BULLET_EMOJI} \`${prefix}athena how does the casino minigames economy work?\`\n` +
          `> -# ${BULLET_EMOJI} \`${prefix}athena how to setup verification with graphic captcha?\`\n\n` +
          `### **Explore Core System Domains:**\n` +
          `-# Click any quick button below for instant guidance on that feature matrix:`
      },
      { type: 14, divider: true },
      {
        type: 1,
        components: [
          { type: 2, custom_id: 'athena_topic_security', label: 'Security & Antinuke', style: 2, emoji: { id: '1523672289500069940' } },
          { type: 2, custom_id: 'athena_topic_automod', label: 'Automod & AI Toxicity', style: 2, emoji: { id: '1533844853048209489' } },
          { type: 2, custom_id: 'athena_topic_tickets', label: 'Tickets & AI Triage', style: 2, emoji: { id: '1533859896620089485' } },
          { type: 2, custom_id: 'athena_topic_minigames', label: 'Economy & Minigames', style: 2, emoji: { id: '1533859922599481577' } }
        ]
      },
      {
        type: 1,
        components: [
          { type: 2, custom_id: 'athena_topic_lockdown', label: 'Panic Lockdown', style: 2 },
          { type: 2, custom_id: 'athena_topic_learn', label: 'Heuristic Learn Mode', style: 2 },
          { type: 2, custom_id: 'athena_topic_help', label: 'Open Help Center', style: 2, emoji: { id: NAV_EMOJI_IDS.HOME } }
        ]
      },
      { type: 14, divider: true },
      {
        type: 10,
        content: `-# **Athena Prime Autonomous Assistant Matrix \u00b7 Real-Time Ground Truth**`
      }
    ]
  };

  return { components: [container], flags: 32768 };
}

/**
 * Builds the CV2 accent borderless container for Athena Assistant responses
 */
/**
 * Builds the CV2 accent borderless container for Athena Assistant responses
 */
export function buildAthenaGuideContainer(user, query, aiResult, accentColor = '#00e5ff', prefix = '!', session = null) {
  const currentSession = session || aiResult.session || null;
  const content = formatAIToGreyMarkdown(aiResult.text || 'No instructions generated.');
  const sources = aiResult.sourceReferences || [];
  const sourceLine = sources.length > 0 
    ? `\n-# ${BULLET_EMOJI} **__Codebase Deep Dive:__** ${sources.map(s => `\`${s.file.replace(/^src\//, '')}#L${s.lines}\``).slice(0, 3).join(', ')}` 
    : '';

  const threadLine = currentSession
    ? `\n-# ${BULLET_EMOJI} **__Conversation Thread:__** ${formatSessionHeader(currentSession)}`
    : '';

  const memberClearance = aiResult.clearance;
  const clearanceBadge = memberClearance?.label ? ` (${memberClearance.label})` : '';
  const permissionNotice = (aiResult.canExecute === false && aiResult.requiredClearance)
    ? `\n-# ${BULLET_EMOJI} **__Clearance Notice:__** Requires \`${aiResult.requiredClearance.label}\` (Viewing as ${memberClearance?.label || 'Community Member'})`
    : '';

  const typoLine = (aiResult.typoCorrection && aiResult.typoCorrection.hasTypo)
    ? `\n-# ${BULLET_EMOJI} **__Typo Auto-Corrected:__** Interpreted \`${aiResult.typoCorrection.originalToken}\` as \`!${aiResult.typoCorrection.correctedCommand}\``
    : '';

  const langBadge = (aiResult.language && aiResult.language !== 'English')
    ? ` \u00b7 **__Language:__** \`${aiResult.language === 'Tanglish' ? 'Tanglish (Tamil + English)' : aiResult.language}\``
    : '';

  const userRef = user ? formatUserLink(user) : 'Member';
  const headerText =
    `## Athena System Guide & Intelligence | ${TICK}\n` +
    `-# ${BULLET_EMOJI} **__Member:__** ${userRef}${clearanceBadge} \u00b7 **__Model:__** \`${aiResult.model}\` \u00b7 **__Latency:__** \`${aiResult.latencyMs}ms\`\n` +
    `-# ${BULLET_EMOJI} **__Question:__** *${query.length > 130 ? query.slice(0, 127) + '...' : query}*${sourceLine}${threadLine}${permissionNotice}${typoLine}`;

  const comps = [
    {
      type: 10,
      content: headerText
    },
    { type: 14, divider: true }
  ];

  // 1. Contextual Follow-Up Suggestions (Pill Chips)
  const suggestions = aiResult.suggestions || (currentSession && currentSession.suggestedFollowUps) || [];
  const suggestionsHeader = (suggestions && suggestions.length > 0)
    ? `-# **Suggested Follow-Ups (Click to explore directly):**`
    : '';

  // Dynamic Action Buttons
  const dynamicActionButtons = aiResult.actionButtons || [];
  const dynamicActionHeader = (dynamicActionButtons.length > 0)
    ? `-# **One-Click Action Buttons (Click to execute directly):**`
    : '';

  const footerText = currentSession
    ? `-# **Athena Prime \u00b7 Active Session (rolling timer expires <t:${Math.floor(currentSession.expiresAt / 1000)}:R>) \u00b7 Ask follow-ups directly**`
    : `-# **Athena Prime \u00b7 Autonomous Server Assistance & Intelligence Engine**`;

  // Discord hard limit is 4000 total characters across all components in the payload.
  // Calculate exact budget for content:
  const auxTextLength = headerText.length + suggestionsHeader.length + dynamicActionHeader.length + footerText.length + 80;
  const maxContentBudget = Math.max(800, 3800 - auxTextLength);

  let safeContent = content;
  if (safeContent.length > maxContentBudget) {
    const notice = '\n-# *(Guide condensed to fit Discord display limit. Ask follow-up doubts below for any specific step!)*';
    const targetCut = maxContentBudget - notice.length;
    let cutIdx = safeContent.lastIndexOf('\n\n', targetCut);
    if (cutIdx === -1 || cutIdx < targetCut * 0.65) {
      cutIdx = safeContent.lastIndexOf('\n', targetCut);
    }
    if (cutIdx === -1 || cutIdx < targetCut * 0.65) {
      cutIdx = safeContent.lastIndexOf('. ', targetCut);
      if (cutIdx !== -1) cutIdx += 1;
    }
    if (cutIdx === -1 || cutIdx < targetCut * 0.5) {
      cutIdx = targetCut;
    }
    let trimmed = safeContent.slice(0, cutIdx).trim();
    const codeBlockCount = (trimmed.match(/```/g) || []).length;
    if (codeBlockCount % 2 !== 0) {
      trimmed += '\n```';
    }
    safeContent = trimmed + notice;
  }

  comps.push({ type: 10, content: safeContent });
  comps.push({ type: 14, divider: true });

  if (suggestions && suggestions.length > 0) {
    comps.push({
      type: 10,
      content: suggestionsHeader
    });
    const chipButtons = suggestions.slice(0, 3).map((q, idx) => ({
      type: 2,
      custom_id: `athena_fu_${idx}`,
      label: q.length > 80 ? q.slice(0, 77) + '...' : q,
      style: 2
    }));
    comps.push({
      type: 1,
      components: chipButtons
    });
    comps.push({ type: 14, divider: true });
  }

  if (dynamicActionButtons.length > 0) {
    comps.push({
      type: 10,
      content: dynamicActionHeader
    });
    comps.push({
      type: 1,
      components: dynamicActionButtons.slice(0, 4).map(btn => ({
        type: 2,
        custom_id: btn.custom_id,
        label: btn.label,
        style: 2 // Strictly Grey / Secondary - Literally no colour
      }))
    });
    comps.push({ type: 14, divider: true });
  }

  // 2. Action & Quick navigation row (Strictly Grey / Secondary - Literally no colour)
  const actionButtons = [
    { type: 2, custom_id: 'athena_ask_followup', label: 'Ask Follow-Up Doubt', style: 2 },
    { type: 2, custom_id: 'athena_guide_hub', label: 'Guidance Hub', style: 2 },
    { type: 2, custom_id: 'arch_home', label: 'Architecture Topics', style: 2 }
  ];

  if (currentSession && currentSession.turnCount > 1) {
    actionButtons.push({
      type: 2,
      custom_id: 'athena_reset_thread',
      label: 'Reset Thread Memory',
      style: 2
    });
  }

  comps.push({
    type: 1,
    components: actionButtons
  });

  comps.push({ type: 14, divider: true });

  comps.push({
    type: 10,
    content: footerText
  });

  return sanitizeCV2Payload({
    type: 17,
    components: comps
  });
}

/**
 * Builds the CV2 loading / thinking container with dynamic real-time status and subtext
 */
export function buildThinkingContainer(title, detail = '', session = null) {
  const loadingEmoji = '<a:loading:1542155051286396938>';
  let text = `-# ${loadingEmoji} **${title}**`;
  if (session && session.turnCount >= 1) {
    text += `\n-# ${BULLET_EMOJI} **__Thread Context Active (Turn #${session.turnCount + 1}):__** Rolling session expires <t:${Math.floor(session.expiresAt / 1000)}:R>`;
  }
  if (detail) {
    text += `\n-# ${detail}`;
  }
  return {
    type: 17,
    components: [
      {
        type: 10,
        content: text
      }
    ]
  };
}

/**
 * Authoritative response when a user queries a feature completely absent from Athena Prime
 */
export function buildFeatureNotFoundResponse(query, prefix = '!', catalogStats = null) {
  const totalCmds = catalogStats?.totalCommands || new Set(liveCommandMap.values()).size || 394;
  const totalTrigs = catalogStats?.totalTriggers || liveCommandMap.size || 1445;
  const totalMods = catalogStats?.totalModules || helpModules.length || 25;
  return [
    `• **__Availability Verdict:__** **Not Available** — Athena Prime does not currently have a built-in command matching **__"${query}"__**.`,
    `Athena Prime is an autonomous Discord security, antinuke, moderation, voice, media, AI, and community platform with **${totalCmds}+ live commands** (${totalTrigs.toLocaleString('en-US')}+ triggers across **${totalMods} suites**).`,
    ``,
    `• **__System Matrix Scope & Closest Capabilities:__**`,
    `If you meant a related feature already built into Athena:`,
    `> -# ${BULLET_EMOJI} **__Server Protection:__** \`${prefix}security enable all\` (34 antinuke shields + firewall) / \`${prefix}sectrack\` (Live tracking & explanations)`,
    `> -# ${BULLET_EMOJI} **__Media & Downloads:__** \`${prefix}togif\` (MP4/video to GIF) / \`${prefix}pinterest\` (\`${prefix}pin\`) / \`${prefix}setmedia\` (Auto-embed)`,
    `> -# ${BULLET_EMOJI} **__Community, Voice & Games:__** \`${prefix}rank\`, \`${prefix}rate\`, \`${prefix}chess\`, \`${prefix}jtc\`, \`${prefix}tts\`, \`${prefix}casino\``,
    `> -# ${BULLET_EMOJI} **__Support & Staff:__** \`${prefix}ticketpanel\` (Interactive tickets + AI triage) / \`${prefix}automod\` (Filters + AI toxicity shield)`,
    `> -# ${BULLET_EMOJI} **__Browse All ${totalCmds}+ Commands:__** Run \`${prefix}help\` or ask \`${prefix}athena what commands are available?\`.`,
    ``,
    `• **__Source Code Deep Dive & Verification:__**`,
    `• **__Repository Verification:__** Live scan completed across all **${totalCmds} registered commands** and **${totalTrigs.toLocaleString('en-US')} command triggers** in \`src/\`.`,
    `• **__Match Status:__** 0 matching command definitions found for **__"${query}"__**.`,
    `• **__Zero-Hallucination Policy:__** Confirmed unavailable from live codebase. No fake commands or unimplemented steps are suggested.`
  ].join('\n');
}


