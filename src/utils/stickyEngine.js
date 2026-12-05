import { MessageFlags } from 'discord.js';
import cv2 from '../cv2.js';
import db from '../database.js';

const V2_COMPONENT_TYPES = new Set([9, 10, 11, 12, 13, 14, 17]);

const stickyDebounceTimers = new Map(); // channelId -> Timeout
const stickyInFlight = new Set();       // Set<channelId>

export function clearStickyDebounce(channelId) {
  if (!channelId) return;
  const existing = stickyDebounceTimers.get(channelId);
  if (existing) {
    clearTimeout(existing);
    stickyDebounceTimers.delete(channelId);
  }
}

const stickyEpoch = new Map();

export function invalidateChannelSticky(channelId) {
  if (!channelId) return;
  clearStickyDebounce(channelId);
  stickyEpoch.set(channelId, (stickyEpoch.get(channelId) || 0) + 1);
}

export function scheduleStickyRepost(guild, channel, delayMs = 1500) {
  if (!guild?.id || !channel?.id) return;
  clearStickyDebounce(channel.id);
  const scheduledEpoch = stickyEpoch.get(channel.id) || 0;
  const timer = setTimeout(async () => {
    stickyDebounceTimers.delete(channel.id);
    if (stickyInFlight.has(channel.id)) return;
    if ((stickyEpoch.get(channel.id) || 0) !== scheduledEpoch) return;

    const freshSticky = db.getStickyMessage(guild.id, channel.id);
    if (!freshSticky) return;

    // Skip if sticky message is already the bottom-most message in this channel
    if (freshSticky.lastMessageId && channel.lastMessageId === freshSticky.lastMessageId) {
      return;
    }

    stickyInFlight.add(channel.id);
    try {
      await sendStickyToChannel(guild, channel, freshSticky);
    } catch (err) {
      console.error(`[StickyEngine] Failed to repost sticky in ${channel.id}:`, err?.message || err);
    } finally {
      stickyInFlight.delete(channel.id);
    }
  }, delayMs);
  timer.unref?.();
  stickyDebounceTimers.set(channel.id, timer);
}

function cleanMediaItem(media) {
  if (!media || typeof media !== 'object' || typeof media.url !== 'string' || !media.url) return null;
  return { url: media.url };
}

function cleanEmoji(emoji) {
  if (!emoji || typeof emoji !== 'object') return undefined;
  const out = {};
  if (emoji.id) out.id = String(emoji.id);
  if (emoji.name) out.name = String(emoji.name);
  if (typeof emoji.animated === 'boolean') out.animated = emoji.animated;
  return (out.id || out.name) ? out : undefined;
}

function cleanComponentNode(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const node = typeof raw.toJSON === 'function' ? raw.toJSON() : { ...raw };
  const type = node.type;
  if (typeof type !== 'number') return null;

  // ActionRow (1)
  if (type === 1) {
    const children = Array.isArray(node.components) ? node.components.map(cleanComponentNode).filter(Boolean) : [];
    if (children.length === 0) return null;
    return { type: 1, components: children };
  }

  // Button (2)
  if (type === 2) {
    const btn = { type: 2, style: node.style ?? 2 };
    if (btn.style === 5) {
      if (!node.url) return null;
      btn.url = String(node.url);
    } else if (btn.style === 6) {
      if (!node.sku_id) return null;
      btn.sku_id = String(node.sku_id);
    } else {
      if (!node.custom_id) return null;
      btn.custom_id = String(node.custom_id);
    }
    if (typeof node.label === 'string' && node.label.length > 0) btn.label = node.label;
    const emoji = cleanEmoji(node.emoji);
    if (emoji) btn.emoji = emoji;
    if (typeof node.disabled === 'boolean' && node.disabled) btn.disabled = true;
    return btn;
  }

  // Select Menus (3=String, 5=User, 6=Role, 7=Mentionable, 8=Channel)
  if (type === 3 || type === 5 || type === 6 || type === 7 || type === 8) {
    if (!node.custom_id) return null;
    const sel = { type, custom_id: String(node.custom_id) };
    if (typeof node.placeholder === 'string' && node.placeholder) sel.placeholder = node.placeholder;
    if (typeof node.min_values === 'number') sel.min_values = node.min_values;
    if (typeof node.max_values === 'number') sel.max_values = node.max_values;
    if (typeof node.disabled === 'boolean' && node.disabled) sel.disabled = true;
    if (type === 3) {
      if (!Array.isArray(node.options) || node.options.length === 0) return null;
      sel.options = node.options.slice(0, 25).map(opt => {
        const cleanedOpt = {
          label: String(opt.label || '').slice(0, 100),
          value: String(opt.value || '').slice(0, 100)
        };
        if (typeof opt.description === 'string' && opt.description) cleanedOpt.description = opt.description.slice(0, 100);
        const optEmoji = cleanEmoji(opt.emoji);
        if (optEmoji) cleanedOpt.emoji = optEmoji;
        if (typeof opt.default === 'boolean' && opt.default) cleanedOpt.default = true;
        return cleanedOpt;
      });
    } else {
      if (Array.isArray(node.channel_types) && node.channel_types.length > 0) {
        sel.channel_types = node.channel_types.slice();
      }
      if (Array.isArray(node.default_values) && node.default_values.length > 0) {
        sel.default_values = node.default_values.map(dv => ({ id: String(dv.id), type: dv.type }));
      }
    }
    return sel;
  }

  // Section (9)
  if (type === 9) {
    const inner = Array.isArray(node.components) ? node.components.map(cleanComponentNode).filter(Boolean) : [];
    const acc = node.accessory ? cleanComponentNode(node.accessory) : null;
    if (inner.length === 0 || !acc) return null;
    return { type: 9, components: inner, accessory: acc };
  }

  // TextDisplay (10)
  if (type === 10) {
    if (typeof node.content !== 'string' || node.content.length === 0) return null;
    return { type: 10, content: node.content };
  }

  // Thumbnail (11)
  if (type === 11) {
    const media = cleanMediaItem(node.media);
    if (!media) return null;
    const out = { type: 11, media };
    if (typeof node.description === 'string' && node.description.length > 0) out.description = node.description;
    if (typeof node.spoiler === 'boolean' && node.spoiler) out.spoiler = true;
    return out;
  }

  // MediaGallery (12)
  if (type === 12) {
    const items = Array.isArray(node.items)
      ? node.items.map(it => {
          const media = cleanMediaItem(it?.media);
          if (!media) return null;
          const out = { media };
          if (typeof it.description === 'string' && it.description.length > 0) out.description = it.description;
          if (typeof it.spoiler === 'boolean' && it.spoiler) out.spoiler = true;
          return out;
        }).filter(Boolean)
      : [];
    if (items.length === 0) return null;
    return { type: 12, items };
  }

  // File (13)
  if (type === 13) {
    const file = cleanMediaItem(node.file);
    if (!file) return null;
    const out = { type: 13, file };
    if (typeof node.spoiler === 'boolean' && node.spoiler) out.spoiler = true;
    return out;
  }

  // Separator (14)
  if (type === 14) {
    const sep = { type: 14 };
    if (typeof node.divider === 'boolean') sep.divider = node.divider;
    if (typeof node.spacing === 'number') sep.spacing = node.spacing;
    return sep;
  }

  // Container (17)
  if (type === 17) {
    const children = Array.isArray(node.components) ? node.components.map(cleanComponentNode).filter(Boolean) : [];
    if (children.length === 0) return null;
    const container = { type: 17, components: children };
    if (typeof node.accent_color === 'number') container.accent_color = node.accent_color;
    else if (typeof node.accentColor === 'number') container.accent_color = node.accentColor;
    if (typeof node.spoiler === 'boolean' && node.spoiler) container.spoiler = true;
    return container;
  }

  return null;
}

function cleanEmbed(rawEmbed) {
  if (!rawEmbed || typeof rawEmbed !== 'object') return null;
  const e = typeof rawEmbed.toJSON === 'function' ? rawEmbed.toJSON() : { ...rawEmbed };
  if (e.type && e.type !== 'rich') return null; // Skip auto-generated URL unfurls
  const cleaned = {};
  if (typeof e.title === 'string' && e.title) cleaned.title = e.title;
  if (typeof e.description === 'string' && e.description) cleaned.description = e.description;
  if (typeof e.url === 'string' && e.url) cleaned.url = e.url;
  if (typeof e.color === 'number') cleaned.color = e.color;
  if (e.timestamp) cleaned.timestamp = e.timestamp;
  if (e.author?.name) {
    cleaned.author = { name: e.author.name };
    if (e.author.url) cleaned.author.url = e.author.url;
    if (e.author.icon_url) cleaned.author.icon_url = e.author.icon_url;
  }
  if (e.footer?.text) {
    cleaned.footer = { text: e.footer.text };
    if (e.footer.icon_url) cleaned.footer.icon_url = e.footer.icon_url;
  }
  if (e.thumbnail?.url) cleaned.thumbnail = { url: e.thumbnail.url };
  if (e.image?.url) cleaned.image = { url: e.image.url };
  if (Array.isArray(e.fields) && e.fields.length > 0) {
    cleaned.fields = e.fields.slice(0, 25).map(f => ({
      name: String(f.name || '\u200b'),
      value: String(f.value || '\u200b'),
      inline: Boolean(f.inline)
    }));
  }
  if (Object.keys(cleaned).length === 0) return null;
  return cleaned;
}

function extractFirstHeadingFromComponents(components) {
  for (const c of components || []) {
    if (!c) continue;
    if (c.type === 10 && typeof c.content === 'string') {
      const firstLine = c.content.split('\n')[0] || '';
      const plain = firstLine
        .replace(/<a?:[a-zA-Z0-9_]+:\d+>/g, '')
        .replace(/^[#>*\s\-_]+/, '')
        .replace(/[*_`~]/g, '')
        .replace(/\|+$/, '')
        .trim();
      if (plain) return plain.slice(0, 80);
    }
    if (Array.isArray(c.components)) {
      const nested = extractFirstHeadingFromComponents(c.components);
      if (nested) return nested;
    }
  }
  return '';
}

function stripAttachmentRefsFromV2(components) {
  if (!Array.isArray(components)) return [];
  const out = [];
  for (const item of components) {
    if (!item || typeof item !== 'object') continue;
    if (item.type === 9) {
      const inner = stripAttachmentRefsFromV2(item.components || []);
      const accUrl = item.accessory?.media?.url || '';
      if (accUrl.startsWith('attachment://')) {
        out.push(...inner);
      } else {
        out.push({ ...item, components: inner });
      }
      continue;
    }
    if (item.type === 11 && item.media?.url?.startsWith('attachment://')) continue;
    if (item.type === 12) {
      const validItems = (item.items || []).filter(it => !it?.media?.url?.startsWith('attachment://'));
      if (validItems.length > 0) out.push({ ...item, items: validItems });
      continue;
    }
    if (item.type === 13 && item.file?.url?.startsWith('attachment://')) continue;
    if (Array.isArray(item.components)) {
      const children = stripAttachmentRefsFromV2(item.components);
      if (children.length > 0 || item.type === 1) {
        if (children.length > 0) out.push({ ...item, components: children });
      }
      continue;
    }
    out.push(item);
  }
  return out;
}

export function extractStickyPayloadFromMessage(sourceMsg) {
  if (!sourceMsg) {
    return { ok: false, error: 'Could not read the target message.' };
  }

  const rawFlags = Number(sourceMsg.flags?.bitfield ?? sourceMsg.flags ?? 0);
  const rawComponents = Array.isArray(sourceMsg.components)
    ? sourceMsg.components.map(cleanComponentNode).filter(Boolean)
    : [];

  const isV2 = Boolean(
    (rawFlags & MessageFlags.IsComponentsV2) ||
    rawComponents.some(c => V2_COMPONENT_TYPES.has(c?.type))
  );

  const sourceAttachments = sourceMsg.attachments
    ? (Array.isArray(sourceMsg.attachments) ? sourceMsg.attachments : Array.from(sourceMsg.attachments.values()))
    : [];

  if (isV2) {
    if (rawComponents.length === 0) {
      return { ok: false, error: 'The referenced Components V2 UI has no cloneable components.' };
    }
    const serializedJson = JSON.stringify(rawComponents);
    const neededAttachments = sourceAttachments
      .filter(att => att?.url && att?.name && serializedJson.includes(`attachment://${att.name}`))
      .slice(0, 10)
      .map(att => ({ url: att.url, name: att.name }));

    const previewTitle = extractFirstHeadingFromComponents(rawComponents) || 'Components V2 UI Panel';
    return {
      ok: true,
      previewTitle,
      payload: {
        isV2: true,
        components: rawComponents,
        attachments: neededAttachments
      }
    };
  }

  const content = typeof sourceMsg.content === 'string' ? sourceMsg.content.slice(0, 2000) : '';
  const embeds = Array.isArray(sourceMsg.embeds)
    ? sourceMsg.embeds.map(cleanEmbed).filter(Boolean).slice(0, 10)
    : [];
  const attachments = sourceAttachments
    .filter(att => att?.url && att?.name)
    .slice(0, 10)
    .map(att => ({ url: att.url, name: att.name }));

  if (!content && embeds.length === 0 && rawComponents.length === 0 && attachments.length === 0) {
    return { ok: false, error: 'That message has no cloneable text, embeds, buttons, or attachments.' };
  }

  const previewTitle = (
    embeds[0]?.title ||
    extractFirstHeadingFromComponents(rawComponents) ||
    (content ? content.split('\n')[0].replace(/[*_`~#]/g, '').trim() : '') ||
    (attachments[0]?.name ? `Attachment (${attachments[0].name})` : '') ||
    'Custom Sticky Message'
  ).slice(0, 80);

  return {
    ok: true,
    previewTitle,
    payload: {
      isV2: false,
      content,
      embeds,
      components: rawComponents,
      attachments
    }
  };
}

export function buildSendableStickyPayload(stickyData, options = {}) {
  if (!stickyData) return null;

  if (stickyData.mode === 'payload' && stickyData.payload) {
    const clone = JSON.parse(JSON.stringify(stickyData.payload));
    if (clone.isV2) {
      let comps = clone.components || [];
      if (options.stripAttachments) {
        comps = stripAttachmentRefsFromV2(comps);
      }
      const hasFiles = !options.stripAttachments && Array.isArray(clone.attachments) && clone.attachments.length > 0;
      const out = {
        components: comps,
        flags: MessageFlags.IsComponentsV2,
        allowedMentions: { parse: [] }
      };
      if (hasFiles) {
        out.files = clone.attachments.map(a => ({ attachment: a.url, name: a.name }));
      } else {
        out.attachments = [];
      }
      return out;
    }

    const out = { allowedMentions: { parse: [] } };
    if (clone.content) out.content = clone.content;
    if (Array.isArray(clone.embeds) && clone.embeds.length > 0) out.embeds = clone.embeds;
    if (Array.isArray(clone.components) && clone.components.length > 0) out.components = clone.components;
    if (!options.stripAttachments && Array.isArray(clone.attachments) && clone.attachments.length > 0) {
      out.files = clone.attachments.map(a => ({ attachment: a.url, name: a.name }));
    }
    return out;
  }

  // Legacy string mode (`Title | Description` or plain text)
  const rawContent = String(stickyData.content || '');
  let title = '';
  let desc = rawContent;
  if (rawContent.includes('|')) {
    const parts = rawContent.split('|');
    title = parts.shift().trim();
    desc = parts.join('|').trim();
  }
  return cv2.success(title, desc, [], stickyData.footerText || undefined);
}

export async function sendStickyToChannel(guild, channel, stickyData) {
  if (!guild?.id || !channel?.id || !stickyData) return null;

  const entryEpoch = stickyEpoch.get(channel.id) || 0;
  if (!db.getStickyMessage(guild.id, channel.id)) return null;

  if (stickyData.lastMessageId) {
    if (channel.client?.ignoredDeletes) {
      const oldId = stickyData.lastMessageId;
      channel.client.ignoredDeletes.add(oldId);
      setTimeout(() => channel.client?.ignoredDeletes?.delete(oldId), 15_000).unref?.();
    }
    await channel.messages.delete(stickyData.lastMessageId).catch(() => null);
  }

  // Re-verify sticky was not unset while deleting the old sticky message
  if (!db.getStickyMessage(guild.id, channel.id) || (stickyEpoch.get(channel.id) || 0) !== entryEpoch) {
    return null;
  }

  const payload = buildSendableStickyPayload(stickyData);
  if (!payload) return null;

  let sentMessage;
  try {
    sentMessage = await channel.send(payload);
  } catch (err) {
    // Retry without attachments in case an older CDN attachment token expired
    if (payload.files?.length > 0) {
      const fallbackPayload = buildSendableStickyPayload(stickyData, { stripAttachments: true });
      sentMessage = await channel.send(fallbackPayload);
    } else {
      throw err;
    }
  }

  // Abort and self-delete if unset/invalidated mid-flight while awaiting Discord API
  const stillActive = db.getStickyMessage(guild.id, channel.id);
  if (!stillActive || (stickyEpoch.get(channel.id) || 0) !== entryEpoch) {
    if (sentMessage?.id) {
      if (channel.client?.ignoredDeletes) {
        channel.client.ignoredDeletes.add(sentMessage.id);
        const orphanId = sentMessage.id;
        setTimeout(() => channel.client?.ignoredDeletes?.delete(orphanId), 15_000).unref?.();
      }
      await sentMessage.delete().catch(() => null);
    }
    return null;
  }

  if (sentMessage?.id) {
    db.updateStickyMessageData(guild.id, channel.id, sentMessage.id, Date.now());
  }
  return sentMessage;
}
