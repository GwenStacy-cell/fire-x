import { ContainerBuilder, SectionBuilder, TextDisplayBuilder, ThumbnailBuilder, MessageFlags } from 'discord.js';
import cv2 from '../cv2.js';
import { WARN_EMOJI } from './emojis.js';
import { formatUserLink, formatChannelLink, getUserTierName } from './helpers.js';

export const AUTOMOD_WARN_COOLDOWN_MS = 2500;
export const automodWarnCooldown = new Map();

export function pruneAutomodWarnCooldowns(now = Date.now()) {
  for (const [key, ts] of automodWarnCooldown.entries()) {
    if (now - ts > 15_000) automodWarnCooldown.delete(key);
  }
}

/**
 * Counts explicit user mentions (`<@id>` / `<@!id>`), role mentions (`<@&id>`), and
 * `@everyone` / `@here` mass pings in message text so normal Discord reply pings
 * do not trigger false Mass Mention violations.
 */
export function evaluateMassMentionViolation({
  message,
  mentionCache,
  now = Date.now(),
  singleMessageLimit = 4,
  burstLimit = 3,
  totalBurstLimit = 4,
  windowMs = 15_000
}) {
  const mentions = message?.mentions?.users;
  const roleMentions = message?.mentions?.roles;
  const content = String(message?.content || '');
  const authorId = message?.author?.id;
  const guildId = message?.guild?.id;
  if (!authorId || !guildId) return { triggered: false };

  // Catch literal @everyone / @here mass-ping attempts immediately
  if (message.mentions?.everyone || /(?:^|\s)@(?:everyone|here)(?:\s|$)/.test(content)) {
    return {
      triggered: true,
      mode: 'everyone',
      count: 1,
      targets: []
    };
  }

  const explicitTargets = [];
  let totalExplicitOccurrences = 0;

  if (mentions && mentions.size > 0) {
    for (const [targetId, user] of mentions) {
      if (!targetId || targetId === authorId || user?.bot) continue;
      const mentionMatches = content.match(new RegExp(`<@!?${targetId}>`, 'g'));
      if (mentionMatches && mentionMatches.length > 0) {
        explicitTargets.push({ targetId, user, occurrences: mentionMatches.length });
        totalExplicitOccurrences += mentionMatches.length;
      }
    }
  }

  if (roleMentions && roleMentions.size > 0) {
    for (const [roleId] of roleMentions) {
      const roleMatches = content.match(new RegExp(`<@&${roleId}>`, 'g'));
      if (roleMatches && roleMatches.length > 0) {
        totalExplicitOccurrences += roleMatches.length;
      }
    }
  }

  if (explicitTargets.length === 0 && totalExplicitOccurrences === 0) {
    return { triggered: false };
  }

  if (explicitTargets.length >= singleMessageLimit || totalExplicitOccurrences >= singleMessageLimit) {
    return {
      triggered: true,
      mode: 'single_message',
      count: Math.max(explicitTargets.length, totalExplicitOccurrences),
      targets: explicitTargets
    };
  }

  if (mentionCache && mentionCache.size > 2000) {
    for (const [k, v] of mentionCache.entries()) {
      if (!v || now - v.timestamp > windowMs * 2) mentionCache.delete(k);
    }
  }

  for (const { targetId, user } of explicitTargets) {
    const key = `${guildId}_${authorId}_${targetId}`;
    let entry = mentionCache.get(key) || { count: 0, timestamp: now };
    if (now - entry.timestamp > windowMs) {
      entry = { count: 0, timestamp: now };
    }
    entry.count += 1;
    entry.timestamp = now;
    mentionCache.set(key, entry);

    if (entry.count >= burstLimit) {
      mentionCache.delete(key);
      mentionCache.delete(`${guildId}_${authorId}_ANY`);
      return {
        triggered: true,
        mode: 'burst',
        count: entry.count,
        targetUser: user
      };
    }
  }

  const anyKey = `${guildId}_${authorId}_ANY`;
  let anyEntry = mentionCache.get(anyKey) || { count: 0, timestamp: now };
  if (now - anyEntry.timestamp > windowMs) {
    anyEntry = { count: 0, timestamp: now };
  }
  anyEntry.count += Math.max(explicitTargets.length, totalExplicitOccurrences);
  anyEntry.timestamp = now;
  mentionCache.set(anyKey, anyEntry);

  if (anyEntry.count >= totalBurstLimit) {
    mentionCache.delete(anyKey);
    return {
      triggered: true,
      mode: 'burst',
      count: anyEntry.count,
      targetUser: explicitTargets[explicitTargets.length - 1]?.user || null
    };
  }

  return { triggered: false };
}

/**
 * Issues an AutoMod warning and triggers escalating punishment once reaching `maxWarnings`.
 * Debounces rapid concurrent pastes (2.5s) so one burst does not stack multiple strikes instantly.
 */
export async function applyAutoModWarning({
  message,
  db,
  dbConfig,
  logReason,
  actionStr,
  headingStr,
  extraData = null,
  executeQuarantine,
  logToSecurityChannel,
  now = Date.now()
}) {
  const guild = message.guild;
  const guildId = guild.id;
  const userId = message.author.id;
  const maxWarnings = Math.max(1, Number.parseInt(dbConfig?.maxWarnings, 10) || 3);
  const cooldownKey = `${guildId}-${userId}`;
  const lastWarnAt = automodWarnCooldown.get(cooldownKey) || 0;

  if (now - lastWarnAt < AUTOMOD_WARN_COOLDOWN_MS) {
    const existing = db.getWarnings(guildId, userId);
    return {
      warned: false,
      debounced: true,
      punished: false,
      count: existing.length,
      maxWarnings
    };
  }
  automodWarnCooldown.set(cooldownKey, now);

  const authorTier = getUserTierName(guild, message.member || message.author);
  const warns = db.addWarning(guildId, userId, message.client.user.id, logReason);

  const fields = [
    { name: 'Member', value: `${formatUserLink(message.author, guild)} (\`${userId}\`) [${authorTier}]`, inline: true },
    { name: 'Channel', value: formatChannelLink(message.channel, guild), inline: true },
    { name: 'Warn Increment', value: `\`${warns.length}\` / ${maxWarnings}` }
  ];

  if (Array.isArray(extraData) && extraData.length > 0) {
    fields.push({ name: 'Filtered URL(s)', value: extraData.map((u) => `\`||${u}||\``).join(', ').slice(0, 500), inline: false });
  } else if (typeof extraData === 'string' && extraData.trim()) {
    fields.push({ name: 'Filtered Item', value: extraData.slice(0, 500), inline: false });
  }

  if (typeof logToSecurityChannel === 'function') {
    logToSecurityChannel(guild, cv2.log(headingStr, logReason, fields, 'warning'));
  }

  const avatarUrl = message.author.displayAvatarURL({ extension: 'png', size: 128 });
  const userLink = formatUserLink(message.author, guild);

  if (warns.length >= maxWarnings) {
    const qRes = (message.member && typeof executeQuarantine === 'function')
      ? await executeQuarantine(guild, message.member, guild.members.me, `Automated: ${headingStr} limit reached`).catch((err) => ({ success: false, message: err?.message || '' }))
      : { success: false, message: 'Member unavailable for quarantine.' };

    let punished = qRes?.success === true;
    let outcomeText = 'has been automatically quarantined.';

    if (punished) {
      db.clearWarnings(guildId, userId);
      outcomeText = `has been automatically quarantined. ${qRes?.message || ''}`.trim();
    } else if (message.member?.moderatable && typeof message.member.timeout === 'function') {
      // Fallback escalating 10-minute timeout when quarantine role/hierarchy is blocked
      const timedOut = await message.member.timeout(10 * 60 * 1000, `Automated fallback: ${headingStr} limit reached`).then(() => true).catch(() => false);
      if (timedOut) {
        db.clearWarnings(guildId, userId);
        punished = true;
        outcomeText = 'could not be quarantined — applied **10-minute fallback timeout**.';
      } else {
        outcomeText = `reached max warnings (\`${warns.length}/${maxWarnings}\`), but punishment failed: ${qRes?.message || 'check role hierarchy.'}`;
      }
    } else {
      outcomeText = `reached max warnings (\`${warns.length}/${maxWarnings}\`), but punishment failed: ${qRes?.message || 'check role hierarchy.'}`;
    }

    const c = new ContainerBuilder();
    const title = punished ? `Security Quarantine | ${WARN_EMOJI}` : `Max Warnings Reached | ${WARN_EMOJI}`;
    const textContent = `-# > Reason: . ${userLink} , **Maximum Warnings Exceeded**\n-# > \u2800\u2800\u2800\u2800\u2570\u203A ${outcomeText}`;
    const section = new SectionBuilder()
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(`**${title}**`),
        new TextDisplayBuilder().setContent(textContent)
      )
      .setThumbnailAccessory(new ThumbnailBuilder().setURL(avatarUrl));
    c.addSectionComponents(section);
    await message.channel.send({ components: [c], flags: MessageFlags.IsComponentsV2 }).catch(() => null);

    return {
      warned: true,
      debounced: false,
      punished,
      count: warns.length,
      maxWarnings
    };
  }

  const finalWarningNote = warns.length === maxWarnings - 1
    ? ' *(Final warning before quarantine!)*'
    : '';
  const c = new ContainerBuilder();
  const textContent = `-# > Reason: . ${userLink} , **${actionStr}**\n-# > \u2800\u2800\u2800\u2800\u2570\u203A has been warned " Your Limit is ${warns.length}/${maxWarnings} " Exceeding the limits will leads to punishments ,${finalWarningNote}`;
  const section = new SectionBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`**${headingStr} | ${WARN_EMOJI}**`),
      new TextDisplayBuilder().setContent(textContent)
    )
    .setThumbnailAccessory(new ThumbnailBuilder().setURL(avatarUrl));
  c.addSectionComponents(section);
  await message.channel.send({ components: [c], flags: MessageFlags.IsComponentsV2 }).catch(() => null);

  return {
    warned: true,
    debounced: false,
    punished: false,
    count: warns.length,
    maxWarnings
  };
}
