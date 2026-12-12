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
 * Counts explicit user mentions (`<@id>` / `<@!id>`) in message text so normal Discord
 * reply pings do not trigger false Mass Mention violations.
 */
export function evaluateMassMentionViolation({
  message,
  mentionCache,
  now = Date.now(),
  singleMessageLimit = 4,
  burstLimit = 4,
  windowMs = 10_000
}) {
  const mentions = message?.mentions?.users;
  if (!mentions || mentions.size === 0) return { triggered: false };

  const content = String(message.content || '');
  const authorId = message.author?.id;
  const guildId = message.guild?.id;
  if (!authorId || !guildId) return { triggered: false };

  const explicitTargets = [];
  for (const [targetId, user] of mentions) {
    if (!targetId || targetId === authorId || user?.bot) continue;
    const isExplicitInText = content.includes(`<@${targetId}>`) || content.includes(`<@!${targetId}>`);
    if (isExplicitInText) {
      explicitTargets.push({ targetId, user });
    }
  }

  if (explicitTargets.length === 0) return { triggered: false };

  if (explicitTargets.length >= singleMessageLimit) {
    return {
      triggered: true,
      mode: 'single_message',
      count: explicitTargets.length,
      targets: explicitTargets
    };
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
      return {
        triggered: true,
        mode: 'burst',
        count: entry.count,
        targetUser: user
      };
    }
  }

  return { triggered: false };
}

/**
 * Issues an AutoMod warning and triggers quarantine punishment ONLY after reaching `maxWarnings`.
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
      ? await executeQuarantine(guild, message.member, guild.members.me, `Automated: ${headingStr} limit reached`)
      : { message: '' };
    db.clearWarnings(guildId, userId);

    const c = new ContainerBuilder();
    const textContent = `-# > Reason: . ${userLink} , **Maximum Warnings Exceeded**\n-# > \u2800\u2800\u2800\u2800\u2570\u203A has been automatically quarantined. ${qRes?.message || ''}`;
    const section = new SectionBuilder()
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(`**Security Quarantine | ${WARN_EMOJI}**`),
        new TextDisplayBuilder().setContent(textContent)
      )
      .setThumbnailAccessory(new ThumbnailBuilder().setURL(avatarUrl));
    c.addSectionComponents(section);
    await message.channel.send({ components: [c], flags: MessageFlags.IsComponentsV2 }).catch(() => null);

    return {
      warned: true,
      debounced: false,
      punished: true,
      count: warns.length,
      maxWarnings
    };
  }

  const c = new ContainerBuilder();
  const textContent = `-# > Reason: . ${userLink} , **${actionStr}**\n-# > \u2800\u2800\u2800\u2800\u2570\u203A has been warned " Your Limit is ${warns.length}/${maxWarnings} " Exceeding the limits will leads to punishments ,`;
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
