import db, { ALL_ANTINUKE_MODULE_KEYS } from '../database.js';
import { CHANGELOG_ENTRIES } from './changelogData.js';
import { cleanDisplayName, isBotOwnerSync, isExtraOwner } from './helpers.js';
import { getGuildRecentVoiceMovesSummary } from './voiceHistory.js';

const TAMIL_SCRIPT_RE = /[\u0B80-\u0BFF]/;
const TANGLISH_KEYWORDS_RE = /\b(epdi|eppadi|machi|machan|thala|nanba|nanban|thambi|saptiya|sapdiya|saptacha|sapdala|ennada|ennanga|iruka|iruku|irukku|irukka|iruken|irukinga|irukkeenga|irukum|irukkuma|irukom|irukan|irukkudhu|irukaanga|irukkanga|irukura|irukkura|iruppen|irunthu|irundhu|irundha|panra|panringa|pannu|panu|panni|pani|panna|pana|panitu|pannunga|panunga|pannitten|paniten|pannikonga|pannirukku|panniruken|panrathu|panradhu|panradhukku|pandrathu|pandradhu|pannalam|panlam|panalam|pannalama|pannalaama|pannanu|pannanum|pannuven|pannen|panren|sollu|solla|sollunga|solra|soldra|solren|sonen|sonnen|sonna|sonnenga|theriyuma|theriyum|theriyadhu|theriyala|therila|mudiyuma|mudiyum|mudiyadhu|mudiyala|mudila|mudichu|mudichiten|puriyuma|puriyala|purila|purinjiduthu|purinjiduchu|vaanga|ponga|unakku|unaku|enakku|enaku|ennakku|unna|ena|enna|ennala|unnaala|unaala|konjam|romba|nalla|semma|olunga|paaru|paru|parunga|kitta|pathi|patti|seri|sari|aama|aana|illai|illa|ila|illaya|ilaya|inga|anga|yenda|yenna|evlo|eppavum|indha|andha|idha|adha|vera|pazhaya|pudhu|puthu|thappu|thappa|thappaa|seekiram|udane|avanga|ivanga|neenga|naanga|naan|venum|vendam|venam|summa|lam|kedaikum|kedaikuma|poiduchi|vanthuchu|vandhuchu|vanthu|vandhu|aachu|achu|aayiduchu|aagiduchu|aachha|achha|aagala|agala|aagum|varum|varala|varla|varalaa|varuthu|varudhu|varanum|varadhu|varuma|pogum|kekura|kekkura|ketta|kudu|kudunga|kuduthen|thaa|thariya|tharuviya|tharen|kaatu|kaattu|eduthu|edu|edukka|veiko|vaiko|veikrathu|vaikrathu|vechidu|vachiru|vecha|vechiten|vaichiten|podu|poda|pottu|pottuten|potru|potturu|potta|anuppu|anuppunga|anupinen|maathu|maathunga|maathi|maathiru|maathiten|maathitten|mathu|mathi|mathunga|mathiten|mathitten|mathirukku|azhi|azhichu|neekku|thudai|thooku|varaverpu|pirivu|arivippu|seithi|yaaru|yaru|enga|eppo|ethuku|edhuku|etho|avlo|ivlo|apdi|appadi|apdiya|appadiya|ipdi|ippadi|apram|apparam|iniku|inniki|varam|visayam|vishayam|athu|adhu|ithu|idhu|thaan|than|mattum|kooda|kuda|namma|oda|kaga|perusa|perusaa|chinnadha|mela|keela|athalam|adhellam|idhellam|ellam|ellaam|kandippa|matrum|thanglish|tanglish)\b/gi;
const ENGLISH_DOMINANT_RE = /\b(hi|hello|hey|yo|sup|what|where|when|why|how|who|whom|which|are|is|am|were|was|can|could|would|should|will|do|does|did|have|has|had|boy|girl|gender|name|server|channel|role|security|antinuke|status|position|thanks|thank|please|explain|tell|find|give|show|help|about|you|your|me|my|this|that|the|for|with|its|it's)\b/gi;

export function detectConversationLanguageHint(text = '', history = []) {
  const s = String(text || '').trim();
  if (!s) return 'english';

  if (/\b(?:speak|talk|reply|chat)\s+(?:in\s+)?tanglish\b|\btanglish\s+la\b|\bthanglish\s+la\b/i.test(s)) {
    return 'tanglish';
  }
  if (/\b(?:speak|talk|reply|chat)\s+(?:in\s+)?tamil(?:\s+script)?\b|\btamil\s+la\s+(?:pesu|sollu|reply|podu)\b|தமிழ்|தமிழில்/i.test(s)) {
    return 'tamil';
  }
  if (/\b(?:speak|talk|reply|chat)\s+(?:in\s+)?english\b|\benglish\s+la\b/i.test(s)) {
    return 'english';
  }

  // Native Tamil script input -> respond in natural fluent Tamil
  if (TAMIL_SCRIPT_RE.test(s)) {
    return 'tamil';
  }

  const tanglishMatches = s.match(TANGLISH_KEYWORDS_RE) || [];
  const englishMatches = s.match(ENGLISH_DOMINANT_RE) || [];

  if (tanglishMatches.length >= 2 && tanglishMatches.length >= englishMatches.length) return 'tanglish';
  if (tanglishMatches.length === 1 && englishMatches.length <= 2) return 'tanglish';
  if (tanglishMatches.length > 0 && englishMatches.length <= 1) return 'tanglish';

  // Keep Tanglish or Tamil sticky on brief ambiguous follow-ups
  const wordCount = s.split(/\s+/).filter(Boolean).length;
  if (tanglishMatches.length === 0 && englishMatches.length <= 1 && wordCount <= 3 && Array.isArray(history) && history.length > 0) {
    const lastUser = [...history].reverse().find(h => h.role === 'user' && h.content);
    if (lastUser) {
      if (TAMIL_SCRIPT_RE.test(lastUser.content)) return 'tamil';
      const lastMatches = (String(lastUser.content).match(TANGLISH_KEYWORDS_RE) || []).length;
      if (lastMatches >= 2 || (wordCount <= 2 && englishMatches.length === 0 && lastMatches >= 1)) return 'tanglish';
    }
  }

  return 'english';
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

function decodeSnowflakeIso(id) {
  try {
    const ms = Number((BigInt(id) >> 22n) + 1420070400000n);
    if (!Number.isFinite(ms) || ms <= 0) return null;
    return new Date(ms).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
  } catch {
    return null;
  }
}

const FANCY_CHAR_MAP = {
  '\u03B1': 'a', '\u0430': 'a', '\u1D00': 'a', '\u0251': 'a', '\u0252': 'a',
  '\u0432': 'b', '\u0299': 'b', '\u1D03': 'b',
  '\u0441': 'c', '\u1D04': 'c', '\u03F2': 'c',
  '\u1D05': 'd', '\u0501': 'd', '\u0256': 'd',
  '\u03B5': 'e', '\u0435': 'e', '\u1D07': 'e', '\u025B': 'e', '\u0454': 'e',
  '\u0493': 'f', '\u0492': 'f', '\uA730': 'f', '\u0192': 'f',
  '\u0262': 'g', '\u0260': 'g', '\u01E5': 'g',
  '\u029C': 'h', '\u043D': 'h', '\u045B': 'h',
  '\u0131': 'i', '\u03B9': 'i', '\u0456': 'i', '\u026A': 'i',
  '\u0458': 'j', '\u1D0A': 'j',
  '\u043A': 'k', '\u1D0B': 'k', '\u03BA': 'k',
  '\u029F': 'l', '\u1D0C': 'l', '\u0285': 'l',
  '\u1D0D': 'm', '\u043C': 'm',
  '\u043F': 'n', '\u0274': 'n', '\u1D0E': 'n', '\u0578': 'n',
  '\u03BF': 'o', '\u043E': 'o', '\u1D0F': 'o', '\u03C3': 'o',
  '\u0440': 'p', '\u03C1': 'p', '\u1D18': 'p',
  '\u01EB': 'q', '\u0463': 'q', '\u02A0': 'q',
  '\u044F': 'r', '\u0280': 'r', '\u1D19': 'r', '\u0433': 'r',
  '\u01A8': 's', '\u0455': 's', '\u02E2': 's',
  '\u0442': 't', '\u1D1B': 't', '\u03C4': 't',
  '\u03C5': 'u', '\u1D1C': 'u', '\u057D': 'u',
  '\u1D20': 'v', '\u03BD': 'v',
  '\u0448': 'w', '\u0449': 'w', '\u1D21': 'w', '\u051D': 'w',
  '\u0445': 'x', '\u03C7': 'x',
  '\u0443': 'y', '\u028F': 'y', '\u03B3': 'y',
  '\u1D22': 'z',
  // Non-NFKD-decomposable Latin/Cyrillic lookalikes & stylized display letters (e.g. Flixø -> flixo)
  '\u00F8': 'o', '\u0142': 'l', '\u0111': 'd', '\u00F0': 'd',
  '\u00E6': 'ae', '\u0153': 'oe', '\u00DF': 'ss', '\u011F': 'g',
  '\u015F': 's', '\u0138': 'k', '\u0265': 'h', '\u019B': 'l',
  '\u0451': 'e', '\u0438': 'i', '\u0439': 'i', '\u0457': 'i',
  '\u0454': 'e', '\u044E': 'yu', '\u044F': 'ya'
};

export function normalizeSearchText(str = '') {
  const decomposed = String(str || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  let mapped = '';
  for (const ch of decomposed) {
    mapped += FANCY_CHAR_MAP[ch] || ch;
  }
  return mapped.replace(/[^a-z0-9]+/g, ' ').trim();
}

function canonicalizeSearchTokens(normStr = '') {
  const raw = String(normStr || '').split(/\s+/).filter(Boolean);
  const expanded = [];
  for (const tok of raw) {
    if (tok === 'gvc') {
      expanded.push('general', 'vc');
      continue;
    }
    const gvcNum = tok.match(/^gvc0*(\d+)$/);
    if (gvcNum) {
      expanded.push('general', 'vc', String(Number(gvcNum[1])));
      continue;
    }
    const splitAlphaNum = tok.match(/^([a-z]+)0*(\d+)$/);
    if (splitAlphaNum) {
      expanded.push(splitAlphaNum[1], String(Number(splitAlphaNum[2])));
      continue;
    }
    if (/^\d+$/.test(tok)) {
      expanded.push(String(Number(tok)));
      continue;
    }
    expanded.push(tok);
  }
  return expanded;
}

function levenshteinBounded(a = '', b = '', maxDist = 2) {
  if (Math.abs(a.length - b.length) > maxDist) return maxDist + 1;
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    let rowMin = dp[0];
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = tmp;
      if (dp[j] < rowMin) rowMin = dp[j];
    }
    if (rowMin > maxDist) return maxDist + 1;
  }
  return dp[b.length];
}

export function fuzzyScoreName(candidateName = '', query = '') {
  const normCand = normalizeSearchText(candidateName);
  const normQuery = normalizeSearchText(query);
  if (!normCand || !normQuery) return 0;
  if (normCand === normQuery) return 100;

  const candTokens = canonicalizeSearchTokens(normCand);
  const queryTokens = canonicalizeSearchTokens(normQuery);
  const candCanon = candTokens.join(' ');
  const queryCanon = queryTokens.join(' ');
  if (candCanon === queryCanon) return 96;

  if (candCanon.includes(queryCanon) || normCand.includes(normQuery)) return 75;
  if (queryCanon.length >= 4 && candCanon.length >= 3 && queryCanon.includes(candCanon)) return 62;
  if (candCanon.startsWith(queryCanon) || (candCanon.length >= 3 && queryCanon.startsWith(candCanon))) return 65;

  const meaningfulQ = queryTokens.filter(t => t.length >= 2 || /^\d+$/.test(t));
  if (meaningfulQ.length > 0) {
    const queryNums = meaningfulQ.filter(t => /^\d+$/.test(t));
    const candNums = candTokens.filter(t => /^\d+$/.test(t));
    const hasConflictingNum = queryNums.length > 0 && candNums.length > 0 && queryNums.some(n => !candNums.includes(n));

    const GENERIC_FILLERS = new Set(['vc', 'voice', 'channel', 'ch', 'room', 'bot']);
    const strippedCore = meaningfulQ.filter(t => !GENERIC_FILLERS.has(t));
    const coreQ = strippedCore.length > 0 ? strippedCore : meaningfulQ;

    const exactHits = meaningfulQ.filter(t => candTokens.includes(t)).length;
    if (exactHits === meaningfulQ.length) return 75;

    const coreExactHits = coreQ.filter(t => candTokens.includes(t)).length;
    if (coreExactHits === coreQ.length && !hasConflictingNum) {
      return Math.min(82, 64 + coreExactHits * 3);
    }

    const corePartialHits = coreQ.filter(t =>
      candTokens.some(ct => ct === t || (t.length >= 3 && (ct.includes(t) || levenshteinBounded(ct, t, 1) <= 1)))
    ).length;
    if (corePartialHits === coreQ.length && !hasConflictingNum) return 58;
    if (!hasConflictingNum && corePartialHits >= Math.max(2, Math.ceil(coreQ.length * 0.6))) {
      return Math.min(55, 24 + corePartialHits * 10);
    }
  }

  const compactCand = candCanon.replace(/\s+/g, '');
  const compactQuery = queryCanon.replace(/\s+/g, '');
  if (compactCand.length >= 3 && compactQuery.length >= 3) {
    const maxDist = Math.min(compactCand.length, compactQuery.length) >= 6 ? 2 : 1;
    const dist = levenshteinBounded(compactCand, compactQuery, maxDist);
    if (dist <= maxDist) return 54 - dist * 6;
  }
  return 0;
}

function tokenizeLookupQuery(text = '') {
  const stop = new Set(['the', 'and', 'for', 'with', 'this', 'that', 'what', 'how', 'can', 'you', 'please', 'find', 'tell', 'give', 'show', 'epdi', 'enna', 'panrathu', 'pandrathu', 'sollu', 'kudu', 'id', 'its', 'la', 'va', 'ku', 'kum', 'ah', 'da', 'di']);
  const cleaned = String(text || '').replace(/<a?:[a-z0-9_]+:\d+>|<[@#]&?!?\d+>/gi, ' ');
  const tokens = canonicalizeSearchTokens(normalizeSearchText(cleaned));
  return Array.from(new Set(
    tokens.filter(t => (t.length >= 2 || /^\d+$/.test(t)) && !stop.has(t))
  )).slice(0, 14);
}

function collectGuildLookupLines({ guild, member, channel, combinedText }) {
  if (!guild) return [];
  const out = [];
  const qLower = normalizeSearchText(combinedText);
  const tokens = tokenizeLookupQuery(combinedText);
  const asksVc = /\b(vc|vcid|voice|homevc|stage|channel|move|pull|back|previous|original|staff|gvc|music|drag|mute|unmute|deafen|kick)\b/i.test(qLower);
  const asksChannel = /\b(channel|ch|category|cat|forum|text)\b/i.test(qLower);
  const asksEmoji = /\b(emoji|emojis|emote|emotes|sticker|stickers|gif)\b/i.test(qLower) || /<a?:[a-z0-9_]+:\d+>/i.test(combinedText);
  const asksRole = /\b(role|roles|rank|color|hex)\b/i.test(qLower) || /<@&\d+>/i.test(combinedText);
  const asksMember = /\b(user|member|userid|who|avatar|dp|id|move|pull|mute|unmute|kick|ban|quarantine|warn|timeout|ship|score|love|bot|music|va|ah|panu|pannu|sollu)\b/i.test(qLower) || /<@!?\d+>/i.test(combinedText);
  const queryString = tokens.join(' ');
  const scoreMatch = (name = '') => Math.max(
    fuzzyScoreName(name, queryString),
    ...tokens.filter(t => !/^\d+$/.test(t)).map(t => fuzzyScoreName(name, t))
  );

  // 1. Pasted custom emojis anywhere in current message, reply target, or recent history
  const pastedEmojis = Array.from(String(combinedText || '').matchAll(/<(a?):([a-zA-Z0-9_]+):(\d{15,22})>/g));
  const seenEmojiIds = new Set();
  for (const m of pastedEmojis) {
    const isAnim = m[1] === 'a';
    const eName = m[2];
    const eId = m[3];
    if (seenEmojiIds.has(eId)) continue;
    seenEmojiIds.add(eId);
    out.push(`- Pasted Emoji ":${eName}:": ID=\`${eId}\` | Animated=${isAnim ? 'YES' : 'NO'} | Code=\`<${m[1]}:${eName}:${eId}>\` | URL=https://cdn.discordapp.com/emojis/${eId}.${isAnim ? 'gif' : 'png'}`);
  }

  // 2. Mentioned channels / roles / users / raw snowflake IDs
  for (const m of String(combinedText || '').matchAll(/<#(\d{15,22})>/g)) {
    const ch = guild.channels?.cache?.get(m[1]);
    if (ch) out.push(`- Mentioned Channel "#${ch.name}": ID=\`${ch.id}\``);
  }
  for (const m of String(combinedText || '').matchAll(/<@&(\d{15,22})>/g)) {
    const r = guild.roles?.cache?.get(m[1]);
    if (r) out.push(`- Mentioned Role "@${r.name}": ID=\`${r.id}\` | pos=${r.position} | color=${r.hexColor}`);
  }
  for (const m of String(combinedText || '').matchAll(/<@!?(\d{15,22})>/g)) {
    const u = guild.members?.cache?.get(m[1]);
    if (u) out.push(`- Mentioned Member "${cleanDisplayName(u.displayName)} (@${u.user?.username})": ID=\`${u.id}\``);
  }
  if (/\bid\b|\bwhen\b|\bcreated\b|\bsnowflake\b/i.test(qLower)) {
    const rawIds = Array.from(new Set(Array.from(String(combinedText || '').matchAll(/(?<![:<@#&])\b(\d{17,20})\b/g)).map(x => x[1]))).slice(0, 4);
    for (const rid of rawIds) {
      const ch = guild.channels?.cache?.get(rid);
      const rl = guild.roles?.cache?.get(rid);
      const mb = guild.members?.cache?.get(rid);
      const em = guild.emojis?.cache?.get(rid);
      const created = decodeSnowflakeIso(rid);
      const resolved = ch ? `Channel #${ch.name}` : rl ? `Role @${rl.name}` : mb ? `Member ${cleanDisplayName(mb.displayName)}` : em ? `Emoji :${em.name}:` : rid === guild.id ? `This Server (${guild.name})` : 'External Discord Entity';
      out.push(`- Snowflake \`${rid}\`: ${resolved}${created ? ` | Created=${created}` : ''}`);
    }
  }

  // 3. Speaker connected VC + guild Voice/Stage channels (always put occupied/matching VCs first + exact live members)
  if (member?.voice?.channel) {
    const svc = member.voice.channel;
    out.push(`- Speaker Current VC: "${svc.name}" ID=\`${svc.id}\` (${svc.members?.size || 0} connected)`);
  }
  const allChannels = Array.from(guild.channels?.cache?.values?.() || []);
  const voiceChannels = allChannels
    .filter(c => c && (c.isVoiceBased?.() || c.type === 2 || c.type === 13))
    .map(c => ({ c, sc: scoreMatch(c.name), count: c.members?.size || 0 }))
    .sort((a, b) => (b.count > 0 ? 1 : 0) - (a.count > 0 ? 1 : 0) || b.sc - a.sc || b.count - a.count || (a.c.rawPosition ?? 0) - (b.c.rawPosition ?? 0));

  if (voiceChannels.length > 0 && (asksVc || voiceChannels.some(v => v.sc > 0) || tokens.length === 0)) {
    const listedVcs = voiceChannels.slice(0, 20).map(({ c, count }) => {
      const mList = Array.from(c.members?.values?.() || [])
        .slice(0, 8)
        .map(m => `${cleanDisplayName(m.displayName || m.user?.username)}${m.user?.bot ? '[BOT]' : ''}(\`${m.id}\`)`)
        .join(', ');
      return `"${c.name}"=\`${c.id}\` [${count > 0 ? `${count} in: ${mList}` : 'empty'}]`;
    });
    out.push(`- Live Server Voice Channels (${voiceChannels.length} total): ${listedVcs.join(' | ')}`);
  }

  if (asksVc) {
    const recentMoves = getGuildRecentVoiceMovesSummary(guild, 8);
    if (recentMoves.length > 0) {
      out.push(`- Recent VC Move History (use restore_previous_vcs to return members): ${recentMoves.join(' ; ')}`);
    }
  }

  // 4. Matching or visible Text / Category / Forum channels
  const textAndOther = allChannels
    .filter(c => c && !(c.isVoiceBased?.() || c.type === 2 || c.type === 13))
    .map(c => ({ c, sc: scoreMatch(c.name) }))
    .filter(x => x.sc > 0 || asksChannel)
    .sort((a, b) => b.sc - a.sc || (a.c.rawPosition ?? 0) - (b.c.rawPosition ?? 0))
    .slice(0, 14);
  if (textAndOther.length > 0) {
    out.push(`- Matching Channels: ${textAndOther.map(({ c }) => `#${c.name}=\`${c.id}\``).join(' | ')}`);
  } else if (channel?.id) {
    out.push(`- Current Channel: #${channel.name}=\`${channel.id}\``);
  }

  // 5. Server Custom Emojis & Stickers
  const allEmojis = Array.from(guild.emojis?.cache?.values?.() || []);
  const matchedEmojis = allEmojis
    .map(e => ({ e, sc: scoreMatch(e.name) }))
    .filter(x => x.sc > 0 || asksEmoji)
    .sort((a, b) => b.sc - a.sc || a.e.name.localeCompare(b.e.name))
    .slice(0, 15);
  if (matchedEmojis.length > 0) {
    out.push(`- Server Emojis (${allEmojis.length} total): ${matchedEmojis.map(({ e }) => `:${e.name}:=\`${e.id}\`${e.animated ? '(gif)' : '(png)'}`).join(' | ')}`);
  } else if (asksEmoji) {
    out.push(`- Server Emojis: 0 custom emojis in this server cache.`);
  }
  const allStickers = Array.from(guild.stickers?.cache?.values?.() || []);
  const matchedStickers = allStickers.filter(st => asksEmoji || scoreMatch(st.name) > 0).slice(0, 8);
  if (matchedStickers.length > 0) {
    out.push(`- Server Stickers: ${matchedStickers.map(st => `"${st.name}"=\`${st.id}\``).join(' | ')}`);
  }

  // 6. Roles
  const allRoles = Array.from(guild.roles?.cache?.values?.() || []).filter(r => r.id !== guild.id);
  const matchedRoles = allRoles
    .map(r => ({ r, sc: scoreMatch(r.name) }))
    .filter(x => x.sc > 0 || asksRole)
    .sort((a, b) => b.sc - a.sc || b.r.position - a.r.position)
    .slice(0, 12);
  if (matchedRoles.length > 0) {
    out.push(`- Server Roles (${allRoles.length} total): ${matchedRoles.map(({ r }) => `@${r.name}=\`${r.id}\`(pos ${r.position}, ${r.hexColor})`).join(' | ')}`);
  }

  // 7. Members lookup (fuzzy Unicode normalized, voice-connected boosted)
  if (asksMember && tokens.length > 0) {
    const matchedMembers = Array.from(guild.members?.cache?.values?.() || [])
      .map(m => {
        const base = Math.max(
          scoreMatch(m.displayName),
          scoreMatch(m.user?.username),
          scoreMatch(m.user?.globalName)
        );
        const sc = base > 0 ? base + (m.voice?.channelId ? 15 : 0) : 0;
        return { m, sc };
      })
      .filter(x => x.sc >= 45)
      .sort((a, b) => b.sc - a.sc)
      .slice(0, 8);
    if (matchedMembers.length > 0) {
      out.push(`- Matching Members: ${matchedMembers.map(({ m }) => `${cleanDisplayName(m.displayName)}${m.user?.bot ? ' [BOT]' : ''} (@${m.user?.username}, vc: ${m.voice?.channel?.name || 'none'})=\`${m.id}\``).join(' | ')}`);
    }
  }

  return out;
}

async function collectCommandLookupLines(promptText = '', prefix = '!') {
  const rawTokens = tokenizeLookupQuery(promptText);
  if (rawTokens.length === 0) return [];
  const SYNONYMS = {
    logs: 'serverlogs',
    log: 'serverlogs',
    serverlog: 'serverlogs',
    panel: 'vcpanel',
    voicepanel: 'vcpanel',
    protect: 'vcprotect',
    backup: 'backup',
    cloud: 'cloudbackup',
    snapshot: 'snapshot',
    song: 'play',
    music: 'play',
    coins: 'givecoins',
    eco: 'balance',
    balance: 'balance',
    prefix: 'setprefix',
    nuke: 'nuke',
    enuke: 'enuke',
    reaction: 'rrsetup',
    roles: 'role',
    autorole: 'autorole',
    welcome: 'welcome',
    leave: 'leave',
    nickname: 'autonick',
    nick: 'setnick',
    stats: 'stats',
    security: 'security',
    antinuke: 'antinuke',
    ss: 'security',
    disarm: 'security',
    arm: 'security',
    rr: 'rrsetup',
    quarantine: 'quarantine',
    timeout: 'timeout',
    mute: 'mute',
    kick: 'kick',
    ban: 'ban',
    warn: 'warn',
    warnings: 'warnings',
    purge: 'purge',
    clear: 'purge',
    lock: 'lock',
    unlock: 'unlock',
    slowmode: 'slowmode',
    honeypot: 'honeypot',
    canary: 'honeypot',
    thread: 'createthread',
    leaderboard: 'leaderboard',
    lb: 'leaderboard',
    rank: 'rank',
    xp: 'rank',
    sticky: 'sticky',
    trigger: 'trigger',
    autoreply: 'autoreply',
    starboard: 'starboard',
    ticket: 'ticket',
    verify: 'verify',
    cammode: 'cammode',
    jtc: 'jtc',
    birthday: 'birthday',
    bday: 'birthday',
    poll: 'poll',
    giveaway: 'giveaway',
    afk: 'afk',
    snipe: 'snipe',
    avatar: 'avatar',
    av: 'avatar',
    userinfo: 'userinfo',
    ui: 'userinfo',
    serverinfo: 'serverinfo',
    si: 'serverinfo',
    cinema: 'cinema',
    morning: 'morning',
    tagdrag: 'tagdrag',
    news: 'news'
  };
  const tokens = Array.from(new Set(rawTokens.flatMap(t => SYNONYMS[t] ? [t, SYNONYMS[t]] : [t]))).slice(0, 16);
  try {
    const { getCommandDirectoryData, searchCommandsInDirectory } = await import('./commandDirectory.js');
    const dir = await getCommandDirectoryData();
    const hitMap = new Map();
    for (const tok of tokens) {
      for (const hit of searchCommandsInDirectory(dir, tok).slice(0, 5)) {
        const prev = hitMap.get(hit.cmd.name);
        if (!prev || hit.score > prev.score) hitMap.set(hit.cmd.name, hit);
      }
    }
    const topHits = Array.from(hitMap.values()).sort((a, b) => b.score - a.score).slice(0, 10);
    if (topHits.length === 0) return [];
    return [
      `[MATCHING BOT COMMANDS (Pass exact commandName + argsText to run_athena_command or dedicated tool)]`,
      ...topHits.map(({ cmd }) => {
        const synList = (cmd.syntaxLines || []).slice(0, 3);
        const usageText = synList.length ? synList.join(' ; ') : (cmd.usage || `${prefix}${cmd.name}`);
        const optSubs = Array.isArray(cmd.options) && cmd.options.length > 0
          ? ` | Subcommands/Args: ${cmd.options.map(o => `${o.name}${o.subcommands?.length ? '(' + o.subcommands.map(s => s.name).join('|') + ')' : ''}`).join(', ')}`
          : '';
        const aliasStr = cmd.aliases?.length ? ` (aliases: ${cmd.aliases.slice(0, 4).join(', ')})` : '';
        const clearanceNote = cmd.clearance === 'bot_owner'
          ? 'Bot Owner ONLY (NEVER Server Owner or Extra Owner)'
          : (cmd.clearanceLabel || cmd.clearance);
        return `- ${prefix}${cmd.name}${aliasStr} | Clearance: ${clearanceNote} | Usage: ${usageText}${optSubs} | What it does: ${cmd.description}`;
      })
    ];
  } catch {
    return [];
  }
}

const guildBriefStaticCache = new Map(); // guildId -> { ts, prefix, lines }
const GUILD_BRIEF_TTL_MS = 15_000;
const FULL_BRIEF_CUE_RE = /\b(?:athena|bot|server|guild|channel|channels|role|roles|vc|voice|homevc|drag|vcdrag|move|pull|security|antinuke|anti-nuke|shield|shields|arm|disarm|ss|automod|antilink|antiinvite|antispam|honeypot|raid|lockdown|defcon|modmode|emergency|backup|prefix|command|commands|cmd|cmds|help|setup|bind|unbind|log|logs|serverlogs|welcome|leave|counting|sticky|autonick|jtc|ticket|verify|xp|level|rank|quarantine|unquarantine|ban|unban|kick|mute|timeout|warn|purge|owner|extra\s*owner|whitelist|wl|perm|perms|permission|permissions|position|hierarchy|rank|id|userid|emoji|sticker|ping|uptime|version|changelog|enuke|nuke|tts|music|play|skip|stat|stats|member|members|count)\b/i;

export async function buildAthenaSelfAwarenessBrief({ guild = null, member = null, user = null, channel = null, client = null, prompt = '', history = [], replyText = '', compact = false } = {}) {
  const targetUser = user || member?.user || null;
  const version = CHANGELOG_ENTRIES[0]?.version || 'v4.1.52';
  const uptime = formatDurationCompact(process.uptime());
  const pingMs = client?.ws?.ping > 0 ? `${Math.round(client.ws.ping)}ms` : 'N/A';
  const guildCount = client?.guilds?.cache?.size || 1;
  const botName = client?.user?.displayName || client?.user?.username || 'Athena';

  const lines = [
    `[ATHENA LIVE SELF-STATE & REAL-TIME AWARENESS]`,
    `- Identity: You are ${botName} (Athena Prime, ${version}), live on Discord (ping: ${pingMs}, uptime: ${uptime}, servers: ${guildCount}).`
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
    else if (guild.ownerId === speakerId) speakerTier = 'Server Owner (Highest Guild Authority — can authorize BotAdd & Server-Owner cmds, NEVER Bot-Owner-only !enuke/!eval/!db)';
    else if (isExtraOwner(guild.id, speakerId)) speakerTier = 'Extra Owner (Whitelisted & Immune to Anti-Nuke/AutoMod/RaidMode EXCEPT antiBotAdd — NEVER Bot-Owner-only !enuke)';
    else if (member?.permissions?.has?.('Administrator')) speakerTier = 'Discord Administrator (Note: in Athena, security & config commands are restricted to Extra Owners / Server Owner / Bot Owner)';
  }

  lines.push(`- Server: "${cleanDisplayName(guild.name)}" (ID: ${guild.id}, Members: ${guild.memberCount || 0}, Owner: ${guild.ownerId}, Prefix: "${prefix}")`);
  lines.push(`- Channel: #${channel?.name || 'unknown'} (${channel?.id || '0'}) | AI Mode: ${cfg.aiModeEnabled ? 'ON' : 'OFF'}`);
  if (speakerId) {
    lines.push(`- Speaking With: ${speakerName} (@${targetUser?.username || 'user'}, ID: ${speakerId}) | Clearance: ${speakerTier}`);
  }

  const recentHistoryText = Array.isArray(history) ? history.slice(-4).map(h => h.content || '').join(' ') : '';
  const combinedLookupText = [prompt, replyText, recentHistoryText].filter(Boolean).join(' ');
  const needsFullBrief = !compact || Boolean(replyText) || FULL_BRIEF_CUE_RE.test(prompt || '');

  // Fast compact path for pure casual chat: skips heavy role-sort, DB scans & dynamic command lookups!
  if (!needsFullBrief) {
    lines.push('- Reply naturally, briefly (1-3 short lines max), matching the user tone and language.');
    return lines.join('\n');
  }

  const now = Date.now();
  let cachedStatic = guildBriefStaticCache.get(guild.id);
  if (!cachedStatic || now - cachedStatic.ts > GUILD_BRIEF_TTL_MS) {
    const staticLines = [];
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

    staticLines.push(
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
      staticLines.push(`- My Permissions: Granted=[${granted.join(', ') || 'None'}] | Missing=[${missing.join(', ') || 'None'}]`);
    }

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
      secReqLine = `Master Security & Anti-Nuke ARMED (${armedModules.length}/${ALL_ANTINUKE_MODULE_KEYS.length} shields active${disabledModules.length ? `; disabled shields: ${disabledModules.join(', ')}` : '; all 34 shields active'}). Punishment=${cfg.antiNukePunishment || 'ban'}, Threshold=${cfg.antiNukeThreshold || 1}.`;
    }
    staticLines.push(`- Security State: ${secReqLine}`);

    const lockdown = db.getLockdownSnapshot?.(guild.id);
    const emergency = db.getEmergencyState?.(guild.id);
    const modMode = db.isModModeActive?.(guild.id) ? db.getModMode?.(guild.id) : null;
    const modMins = modMode?.expiresAt ? Math.max(1, Math.ceil((modMode.expiresAt - now) / 60000)) : 0;

    staticLines.push(
      `- Active Protections: DEFCON=${emergency || lockdown || cfg.raidMode ? 'DEFCON 1 (ALERT)' : 'DEFCON 5 (NOMINAL)'} | Emergency=${emergency ? 'ACTIVE' : 'OFF'} | Lockdown=${lockdown ? (lockdown.tierLabel || 'Tier ' + lockdown.tier) : 'OFF'} | RaidMode=${cfg.raidMode ? 'ACTIVE' : 'OFF'} | RaidAutoShield=${cfg.raidAutoShield ? `ON (${cfg.raidJoinThreshold || 8}/${Math.round((cfg.raidJoinWindowMs || 5000) / 1000)}s)` : 'OFF'} | ModMode=${modMode ? `ACTIVE (${modMins}m remaining — auto-restore paused for maintenance)` : 'OFF'} | AnomalyGuard=${cfg.anomalyDetection?.enabled !== false ? 'ON' : 'OFF'} | DualKey=${cfg.dualKey?.enabled ? 'ON' : 'OFF'}`
    );

    staticLines.push(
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

    staticLines.push(
      `- Server Features & Configs: Prefix="${prefix}" | VC Protect=${vcProtectCnt} users | Move Protect=${moveProtectCnt} users | Camera-Only VCs=${camVcsCnt} | JTC=${jtcCfg?.lobbyChannelId ? 'Configured' : 'Unset'} | 24/7 HomeVC=${cfg.homeVcId ? `${chanLabel(guild, cfg.homeVcId)} (currently: ${homeVcConnected})` : 'Unset'} | Stickies=${stickiesCnt} active | AutoNick=${cfg.autonick?.enabled ? `ON ("${cfg.autonick.layout || '{name}'}")` : 'OFF'} | ServerLogs=${cfg.serverLogs?.enabled ? 'ON' : 'OFF'} | Welcome=${welcomeCfg?.enabled ? 'ON' : 'OFF'} | Counting=${countingCfg?.channelId ? 'ON' : 'OFF'} | AI Channels=[${aiChannels.map(id => chanLabel(guild, id)).join(', ') || 'None'}]`
    );

    if (guildBriefStaticCache.size > 300) {
      const oldestKey = guildBriefStaticCache.keys().next().value;
      if (oldestKey) guildBriefStaticCache.delete(oldestKey);
    }
    cachedStatic = { ts: now, prefix, lines: staticLines };
    guildBriefStaticCache.set(guild.id, cachedStatic);
  }

  lines.push(...cachedStatic.lines);
  if (speakerId) {
    const isVcShielded = db.isVcProtected?.(guild.id, speakerId) || false;
    const isMoveShielded = db.isMoveProtected?.(guild.id, speakerId) || false;
    lines.push(`- Speaker Shields: VC Protect=${isVcShielded ? 'YES' : 'NO'} | Move Protect=${isMoveShielded ? 'YES' : 'NO'}`);
  }

  const isSecured = Boolean(cfg.securityEnabled && cfg.antiNukeEnabled);
  const modsMap = cfg.antinukeModules || {};
  if (replyText) {
    lines.push(`- Replied-To Message Context: "${String(replyText).slice(0, 500)}"`);
  }
  if (/\b(security|antinuke|shield|shields|ss|arm|disarm|antiban|anti-ban|anti\s+ban|antikick|antibot|webhook|vanity|module|modules|32|34|onboarding|timeout)\b/i.test(combinedLookupText)) {
    const shieldStates = ALL_ANTINUKE_MODULE_KEYS.map(k => `${k}=${isSecured && modsMap[k] !== false ? 'ON' : 'OFF'}`);
    lines.push(`- Exact 34 Anti-Nuke Shields (Use server_config_action enable_shield/disable_shield with shieldName): ${shieldStates.join(', ')}`);
  }
  const serverLookups = collectGuildLookupLines({ guild, member, channel, combinedText: combinedLookupText });
  if (serverLookups.length > 0) {
    lines.push(`[SERVER LOOKUPS & UTILITIES (Use these exact IDs/facts immediately for VC ID, Channel ID, Role ID, Emoji ID, Sticker ID, Member ID requests — NEVER tell the user to enable Developer Mode when the ID is listed here)]`);
    lines.push(...serverLookups);
  }

  const cmdLookups = await collectCommandLookupLines(combinedLookupText, prefix);
  if (cmdLookups.length > 0) {
    lines.push(...cmdLookups);
  }

  lines.push(
    `- Behavior Reminder: Answer directly & briefly (1-3 short lines max). Use the exact IDs and exact command names above instead of guessing.`
  );

  return lines.join('\n');
}
