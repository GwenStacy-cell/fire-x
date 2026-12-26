import { 
  ActionRowBuilder, 
  ButtonBuilder, 
  ButtonStyle, 
  MessageFlags, 
  AttachmentBuilder, 
  ApplicationCommandOptionType,
  PermissionFlagsBits
} from 'discord.js';
import cv2 from '../cv2.js';
import db from '../database.js';
import { isBotOwnerSync, isExtraOwner } from '../utils/helpers.js';
import { TICK_EMOJI, UPTIME_EMOJI, BULLET_EMOJI, getRandomHeadingGlyph } from '../utils/emojis.js';
import { optimizeEmojiBuffer } from './utility.js';
import { handleFileUploadPublish } from './fileupload.js';
import fs from 'fs';
import path from 'path';
import os from 'os';
import util from 'util';
import { execFile } from 'child_process';

const execFilePromise = util.promisify(execFile);

const TICK = TICK_EMOJI;
const STATUS = UPTIME_EMOJI;

/**
 * Builds the interactive Component V2 panel for emoji inspection & copying.
 */
export async function buildEmojiPanel(guild, options = {}) {
  const {
    type = 'animated',      // 'animated' | 'static' | 'all'
    mode = 'formatted',     // 'formatted' | 'raw'
    scope = 'guild',        // 'guild' | 'global'
    page = 0,
    search = ''
  } = options;

  let emojiCollection;
  if (scope === 'global') {
    emojiCollection = guild.client.emojis.cache;
  } else {
    try {
      emojiCollection = await guild.emojis.fetch();
    } catch {
      emojiCollection = guild.emojis.cache;
    }
  }

  const allList = Array.from(emojiCollection.values());
  const totalGuildCount = allList.length;
  const animatedCount = allList.filter(e => e.animated).length;
  const staticCount = allList.filter(e => !e.animated).length;

  // Filter by type
  let filtered = allList;
  if (type === 'animated') {
    filtered = allList.filter(e => e.animated);
  } else if (type === 'static') {
    filtered = allList.filter(e => !e.animated);
  }

  // Filter by search query if provided
  if (search && search.trim()) {
    const q = search.trim().toLowerCase();
    filtered = filtered.filter(e => e.name.toLowerCase().includes(q) || e.id === q);
  }

  // Sort alphabetically by name
  filtered.sort((a, b) => a.name.localeCompare(b.name));

  const typeLabel = type === 'animated' ? 'Animated' : type === 'static' ? 'Static' : 'All';
  const perPage = mode === 'raw' ? 25 : 8;
  const totalPages = Math.max(1, Math.ceil(filtered.length / perPage));
  const currentPage = Math.min(Math.max(0, page), totalPages - 1);
  const pageItems = filtered.slice(currentPage * perPage, (currentPage + 1) * perPage);

  const title = scope === 'global'
    ? `Global ${typeLabel} Emojis | ${TICK}`
    : `${typeLabel} Emojis | ${TICK}`;

  let desc = `> -# **Server:** **${guild.name}** (\`${guild.id}\`)\n` +
             `> -# **Server Inventory:** **${totalGuildCount} Total** (**${animatedCount} Animated**, **${staticCount} Static**)\n` +
             `> -# **Active View:** **${filtered.length} ${typeLabel} Emojis** • **Page ${currentPage + 1} of ${totalPages}**\n\n`;

  if (filtered.length === 0) {
    desc += `> -# **Notice:** No ${typeLabel.toLowerCase()} emojis found in this server.\n` +
            `> -# Use the filter buttons below to inspect other emoji categories!`;
  } else if (mode === 'raw') {
    desc += `**Direct Copyable Raw Format (\`<a:name:id>\`):**\n` +
            `*Click or tap inside the codeblock below to copy all strings directly:*\n\n` +
            '```text\n' +
            pageItems.map(e => e.animated ? `<a:${e.name}:${e.id}>` : `<:${e.name}:${e.id}>`).join('\n') +
            '\n```';
  } else {
    desc += `**Emoji Inventory & Formatted IDs:**\n\n`;
    for (const e of pageItems) {
      const emojiStr = e.animated ? `<a:${e.name}:${e.id}>` : `<:${e.name}:${e.id}>`;
      const dlUrl = e.imageURL({ size: 128, extension: e.animated ? 'gif' : 'webp' });
      desc += `${emojiStr} \`${emojiStr}\`\n` +
              `> -# • **Name:** \`${e.name}\` | **ID:** \`${e.id}\` | [Asset CDN](${dlUrl})\n`;
    }
  }

  const panel = cv2.info(
    title,
    desc,
    [],
    `Athena Emoji Engine • Page ${currentPage + 1}/${totalPages} (${filtered.length} total)`,
    0x5865F2
  );

  const safeSearch = String(search || 'none').replace(/:/g, '').slice(0, 40) || 'none';
  // Row 1: Pagination & Mode Controls
  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`emoj_nav:${type}:${mode}:${scope}:${currentPage - 1}:${safeSearch}`)
      .setLabel('◀ Prev')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(currentPage === 0),
    new ButtonBuilder()
      .setCustomId(`emoj_page_indicator`)
      .setLabel(`${currentPage + 1}/${totalPages}`)
      .setStyle(ButtonStyle.Primary)
      .setDisabled(true),
    new ButtonBuilder()
      .setCustomId(`emoj_nav:${type}:${mode}:${scope}:${currentPage + 1}:${safeSearch}`)
      .setLabel('Next ▶')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(currentPage >= totalPages - 1),
    new ButtonBuilder()
      .setCustomId(`emoj_mode:${type}:${mode === 'raw' ? 'formatted' : 'raw'}:${scope}:${currentPage}:${safeSearch}`)
      .setLabel(mode === 'raw' ? 'Formatted View' : 'Raw IDs (Copy)')
      .setStyle(mode === 'raw' ? ButtonStyle.Success : ButtonStyle.Primary)
  );

  // Row 2: Category Filter Tabs & Download
  const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`emoj_type:animated:${mode}:${scope}:0:${safeSearch}`)
      .setLabel(`Animated (${animatedCount})`)
      .setStyle(type === 'animated' ? ButtonStyle.Success : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`emoj_type:static:${mode}:${scope}:0:${safeSearch}`)
      .setLabel(`Static (${staticCount})`)
      .setStyle(type === 'static' ? ButtonStyle.Success : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`emoj_type:all:${mode}:${scope}:0:${safeSearch}`)
      .setLabel(`All (${totalGuildCount})`)
      .setStyle(type === 'all' ? ButtonStyle.Success : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`emoj_export:${type}:${scope}`)
      .setLabel('Export (.txt)')
      .setStyle(ButtonStyle.Secondary)
  );

  if (panel.components && panel.components[0] && panel.components[0].type === 17) {
    panel.components[0].components.push(
      { type: 14, divider: true },
      row1.toJSON(),
      row2.toJSON()
    );
  } else {
    panel.components.push(row1, row2);
  }

  return panel;
}

/**
 * Builds single emoji inspection card.
 */
export function buildSingleEmojiCard(emoji, guild) {
  const emojiStr = emoji.animated ? `<a:${emoji.name}:${emoji.id}>` : `<:${emoji.name}:${emoji.id}>`;
  const isGif = emoji.animated;
  const dlUrl = emoji.imageURL({ size: 512, extension: isGif ? 'gif' : 'webp' });
  const createdUnix = Math.floor(emoji.createdTimestamp / 1000);

  const desc = 
    `> -# **Preview:** ${emojiStr}\n` +
    `> -# **Discord Format:** \`${emojiStr}\`\n` +
    `> -# **Escaped String:** \\${emojiStr}\n` +
    `> -# **Emoji ID:** \`${emoji.id}\`\n` +
    `> -# **Emoji Name:** \`${emoji.name}\`\n` +
    `> -# **Animation:** \`${isGif ? 'Animated (GIF)' : 'Static (PNG/WEBP)'}\`\n` +
    `> -# **Server Source:** **${emoji.guild?.name || guild?.name || 'External'}** (\`${emoji.guild?.id || guild?.id || 'Unknown'}\`)\n` +
    `> -# **Created At:** <t:${createdUnix}:F> (<t:${createdUnix}:R>)\n` +
    `> -# **Download Asset:** [Click here for 512px High-Res](${dlUrl})\n\n` +
    `**Direct Copy Block:**\n` +
    '```text\n' +
    emojiStr + '\n' +
    '```';

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setLabel('Download High-Res Asset')
      .setStyle(ButtonStyle.Link)
      .setURL(dlUrl)
  );

  const card = cv2.info(
    `Emoji Inspector | ${TICK}`,
    desc,
    [],
    'Athena Emoji Inspector • Sub-Millisecond Analysis',
    0x5865F2
  );

  if (card.components && card.components[0] && card.components[0].type === 17) {
    card.components[0].components.push({ type: 14, divider: true }, row.toJSON());
  } else {
    card.components.push(row);
  }

  return card;
}

/**
 * Handles all interaction callbacks prefixed with `emoj_`.
 */
export async function handleEmojiInteractions(interaction) {
  if (!interaction.customId || !interaction.customId.startsWith('emoj_')) return false;

  const isAllowed = (interaction.guild && (interaction.guild.ownerId === interaction.user.id || db.isExtraOwner?.(interaction.guild.id, interaction.user.id))) || isBotOwnerSync(interaction.user.id);
  if (!isAllowed) {
    return interaction.reply({
      content: '-# **Access Denied:** Only the **Server Owner**, **Extra Owners**, or **Bot Owner** can interact with the Emoji Matrix.',
      flags: MessageFlags.Ephemeral
    });
  }

  const [action, p1, p2, p3, p4, p5] = interaction.customId.split(':');

  if (action === 'emoj_noop') {
    return interaction.deferUpdate().catch(() => null);
  }

  if (action === 'emoj_export') {
    const type = p1 || 'animated';
    const scope = p2 || 'guild';

    let emojiCollection = scope === 'global' ? interaction.client.emojis.cache : interaction.guild.emojis.cache;
    let list = Array.from(emojiCollection.values());
    if (type === 'animated') list = list.filter(e => e.animated);
    else if (type === 'static') list = list.filter(e => !e.animated);

    list.sort((a, b) => a.name.localeCompare(b.name));
    const lines = list.map(e => e.animated ? `<a:${e.name}:${e.id}>` : `<:${e.name}:${e.id}>`).join('\n');
    const filename = `${interaction.guild.name.replace(/[^a-zA-Z0-9_-]/g, '_')}_${type}_emojis.txt`;
    const attachment = new AttachmentBuilder(Buffer.from(lines, 'utf-8'), { name: filename });

    return interaction.reply({
      content: `-# **Export Complete | ${TICK}** Generated export file containing **${list.length} ${type} emoji strings**:`,
      files: [attachment],
      flags: MessageFlags.Ephemeral
    });
  }

  let type = 'animated';
  let mode = 'formatted';
  let scope = 'guild';
  let page = 0;
  let search = '';

  if (action === 'emoj_nav') {
    type = p1 || 'animated';
    mode = p2 || 'formatted';
    scope = p3 || 'guild';
    page = parseInt(p4, 10) || 0;
    search = p5 === 'none' ? '' : (p5 || '');
  } else if (action === 'emoj_mode') {
    type = p1 || 'animated';
    mode = p2 || 'formatted';
    scope = p3 || 'guild';
    page = parseInt(p4, 10) || 0;
    search = p5 === 'none' ? '' : (p5 || '');
  } else if (action === 'emoj_type') {
    type = p1 || 'animated';
    mode = p2 || 'formatted';
    scope = p3 || 'guild';
    page = parseInt(p4, 10) || 0;
    search = p5 === 'none' ? '' : (p5 || '');
  }

  const payload = await buildEmojiPanel(interaction.guild, { type, mode, scope, page, search });
  return cv2.respond(interaction, payload, 7);
}

/**
 * Validates that a remote asset URL is http(s) and does not point to localhost/private/link-local hosts.
 */
function isSafeExternalUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return false;
  if (host === '::1' || host === '0.0.0.0' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:')) return false;
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 10 || a === 127 || a === 0) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
  }
  return true;
}

async function safeFetchBuffer(rawUrl, maxBytes = 6 * 1024 * 1024, timeoutMs = 8000) {
  if (!isSafeExternalUrl(rawUrl)) return null;
  let currentUrl = rawUrl;
  for (let hop = 0; hop < 3; hop++) {
    const res = await fetch(currentUrl, { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) }).catch(() => null);
    if (!res) return null;
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) return null;
      let next;
      try { next = new URL(loc, currentUrl).toString(); } catch { return null; }
      if (!isSafeExternalUrl(next)) return null;
      currentUrl = next;
      continue;
    }
    if (!res.ok) return null;
    const cl = Number(res.headers.get('content-length') || 0);
    if (cl > maxBytes) return null;
    const ab = await res.arrayBuffer().catch(() => null);
    if (!ab || ab.byteLength === 0 || ab.byteLength > maxBytes) return null;
    return Buffer.from(ab);
  }
  return null;
}

/**
 * Properly walks GIF87a/GIF89a block structure (LSD, GCT, Extensions, Image Descriptors & sub-blocks)
 * to locate the true 0x3B trailer byte instead of cutting early on LZW payload bytes.
 */
function findGifEnd(buffer, start, maxBytes = 10 * 1024 * 1024) {
  const limit = Math.min(buffer.length, start + maxBytes);
  let p = start + 6; // GIF87a / GIF89a
  if (p + 7 > limit) return -1;
  const gctPacked = buffer[p + 4];
  p += 7; // Logical Screen Descriptor
  if (gctPacked & 0x80) {
    const gctSize = 3 * (1 << ((gctPacked & 0x07) + 1));
    p += gctSize;
  }
  if (p >= limit) return -1;

  while (p < limit) {
    const intro = buffer[p++];
    if (intro === 0x3b) {
      return p; // inclusive end offset
    }
    if (intro === 0x2c) {
      // Image Descriptor (9 bytes) + optional LCT + LZW min code size + data sub-blocks
      if (p + 9 > limit) return -1;
      const lctPacked = buffer[p + 8];
      p += 9;
      if (lctPacked & 0x80) {
        const lctSize = 3 * (1 << ((lctPacked & 0x07) + 1));
        p += lctSize;
      }
      if (p >= limit) return -1;
      p += 1; // LZW minimum code size
      while (p < limit) {
        const subLen = buffer[p++];
        if (subLen === 0) break;
        p += subLen;
      }
    } else if (intro === 0x21) {
      // Extension block: label + data sub-blocks
      if (p >= limit) return -1;
      p += 1; // extension label
      while (p < limit) {
        const subLen = buffer[p++];
        if (subLen === 0) break;
        p += subLen;
      }
    } else {
      return -1; // invalid block introducer
    }
  }
  return -1;
}

/**
 * Scans a binary buffer (such as an .exe, archive, or binary asset) and extracts
 * embedded PNG and GIF images.
 */
function carveImagesFromBuffer(buffer, maxImages = 100) {
  const images = [];
  const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const pngIend = Buffer.from([0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);

  let offset = 0;
  while (offset < buffer.length && images.length < maxImages) {
    const start = buffer.indexOf(pngHeader, offset);
    if (start === -1) break;
    const end = buffer.indexOf(pngIend, start + 8);
    if (end === -1) {
      offset = start + 8;
      continue;
    }
    const fullEnd = end + 8;
    const imgBuf = buffer.subarray(start, fullEnd);
    if (imgBuf.length >= 68 && imgBuf.length <= 10 * 1024 * 1024) {
      images.push({
        name: `emoji_${images.length + 1}`,
        buffer: Buffer.from(imgBuf),
        isAnimated: false
      });
    }
    offset = fullEnd;
  }

  // Scan for GIF images using true block-parser trailer detection
  offset = 0;
  const gif87 = Buffer.from('GIF87a');
  const gif89 = Buffer.from('GIF89a');
  while (offset < buffer.length && images.length < maxImages) {
    const s87 = buffer.indexOf(gif87, offset);
    const s89 = buffer.indexOf(gif89, offset);
    let start = -1;
    if (s87 !== -1 && s89 !== -1) start = Math.min(s87, s89);
    else if (s87 !== -1) start = s87;
    else if (s89 !== -1) start = s89;
    if (start === -1) break;

    const fullEnd = findGifEnd(buffer, start, 10 * 1024 * 1024);
    if (fullEnd === -1) {
      offset = start + 6;
      continue;
    }
    const gifBuf = buffer.subarray(start, fullEnd);
    if (gifBuf.length >= 32) {
      images.push({
        name: `animated_emoji_${images.length + 1}`,
        buffer: Buffer.from(gifBuf),
        isAnimated: true
      });
    }
    offset = fullEnd;
  }

  return images;
}

export { handleFileUploadPublish };
export const handleEmojiUpload = handleFileUploadPublish;

/**
 * Handles batch importing emojis into server slots from JSON, ZIP, or EXE files.
 */
export async function handleEmojiBatchImport(message, args = []) {
  if (!message.guild) {
    return message.reply(cv2.warn('Guild Only', 'This command can only be used in a server.'));
  }

  const isOwner = (message.guild && message.guild.ownerId === message.author.id) ||
                  isBotOwnerSync(message.author.id) ||
                  isExtraOwner(message.guild.id, message.author.id);
  const hasPerm = message.member?.permissions?.has(PermissionFlagsBits.ManageGuildExpressions) ||
                  message.member?.permissions?.has(PermissionFlagsBits.Administrator);

  if (!isOwner && !hasPerm) {
    return message.reply(cv2.danger('Access Denied', 'You require the **Manage Emojis & Stickers** permission or Server Owner status to upload emojis.'));
  }

  let uploadMsg = message;

  // If no attachment in command message, prompt user and await their upload
  if (!message.attachments || message.attachments.size === 0) {
    await message.reply(cv2.info('Emjs', 'Please upload/attach the JSON, ZIP, or EXE emoji file in your next message. You have 2 minutes...'));

    const filter = m => m.author.id === message.author.id && m.attachments.size > 0;
    const collected = await message.channel.awaitMessages({ filter, max: 1, time: 120000, errors: ['time'] }).catch(() => null);

    if (!collected || collected.size === 0) {
      return message.channel.send(cv2.warn('Upload Timed Out', 'Upload timed out. Please run the command again and attach your JSON, ZIP, or EXE file.'));
    }

    uploadMsg = collected.first();
  }

  if (!uploadMsg.attachments || uploadMsg.attachments.size === 0) {
    return message.channel.send(cv2.warn('Upload Timed Out', 'No attachments detected. Please run the command again and attach your JSON, ZIP, or EXE file.'));
  }

  const waitMsg = await message.channel.send(cv2.info('Uploading Emojis', '<a:loading:1542155051286396938> Processing uploaded emoji archive / file...'));

  const itemsToUpload = []; // { name, buffer, isAnimated }
  const tempDirsToClean = [];

  try {
    for (const attachment of uploadMsg.attachments.values()) {
      const fileName = attachment.name.toLowerCase();

      // Case 1: JSON / TXT file
      if (fileName.endsWith('.json') || fileName.endsWith('.txt')) {
        if (attachment.size && attachment.size > 2 * 1024 * 1024) continue;
        const textBuf = await safeFetchBuffer(attachment.url, 2 * 1024 * 1024, 10_000);
        if (!textBuf) continue;
        const text = textBuf.toString('utf8');
        let parsed = null;
        try {
          parsed = JSON.parse(text);
        } catch {
          // Plain text fallback: extract ALL custom emoji mentions per line
          const lines = text.split('\n');
          for (const line of lines) {
            for (const m of line.matchAll(/<(a)?:([a-zA-Z0-9_]+):(\d+)>/g)) {
              const isAnim = !!m[1];
              const ext = isAnim ? 'gif' : 'png';
              const dlUrl = `https://cdn.discordapp.com/emojis/${m[3]}.${ext}?size=256&quality=lossless`;
              const buf = await safeFetchBuffer(dlUrl);
              if (buf) {
                itemsToUpload.push({ name: m[2], buffer: buf, isAnimated: isAnim });
              }
            }
          }
        }

        if (parsed && typeof parsed === 'object') {
          if (Array.isArray(parsed)) {
            for (const item of parsed) {
              if (typeof item === 'string') {
                const m = item.match(/<(a)?:([a-zA-Z0-9_]+):(\d+)>/);
                if (m) {
                  const isAnim = !!m[1];
                  const dlUrl = `https://cdn.discordapp.com/emojis/${m[3]}.${isAnim ? 'gif' : 'png'}?size=256&quality=lossless`;
                  const buf = await safeFetchBuffer(dlUrl);
                  if (buf) itemsToUpload.push({ name: m[2], buffer: buf, isAnimated: isAnim });
                }
              } else if (item && typeof item === 'object') {
                const name = typeof (item.name || item.title || item.id) === 'string' || typeof item.id === 'number'
                  ? String(item.name || item.title || item.id)
                  : null;
                const url = typeof (item.url || item.image || item.data || item.link) === 'string'
                  ? (item.url || item.image || item.data || item.link)
                  : null;
                if (name && url) {
                  const buf = await safeFetchBuffer(url);
                  if (buf) {
                    const isAnim = url.toLowerCase().includes('.gif') || item.animated === true || buf.subarray(0, 3).toString('ascii') === 'GIF';
                    itemsToUpload.push({ name, buffer: buf, isAnimated: isAnim });
                  }
                }
              }
            }
          } else {
            const emojiList = Array.isArray(parsed.emojis) ? parsed.emojis : null;
            if (emojiList) {
              for (const item of emojiList) {
                if (!item || typeof item !== 'object') continue;
                const rawName = item.name || item.id;
                const name = rawName != null ? String(rawName) : null;
                const candidateUrl = typeof (item.url || item.image) === 'string'
                  ? (item.url || item.image)
                  : (item.id && /^\d{15,22}$/.test(String(item.id))
                    ? `https://cdn.discordapp.com/emojis/${item.id}.${item.animated ? 'gif' : 'png'}?size=256&quality=lossless`
                    : null);
                if (name && candidateUrl) {
                  const buf = await safeFetchBuffer(candidateUrl);
                  if (buf) {
                    itemsToUpload.push({
                      name,
                      buffer: buf,
                      isAnimated: !!item.animated || candidateUrl.toLowerCase().includes('.gif') || buf.subarray(0, 3).toString('ascii') === 'GIF'
                    });
                  }
                }
              }
            } else {
              // Key-value pairs: { "name": "url" }
              for (const [name, url] of Object.entries(parsed)) {
                if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
                  const buf = await safeFetchBuffer(url);
                  if (buf) {
                    itemsToUpload.push({
                      name,
                      buffer: buf,
                      isAnimated: url.toLowerCase().includes('.gif') || buf.subarray(0, 3).toString('ascii') === 'GIF'
                    });
                  }
                }
              }
            }
          }
        }
      }

      // Case 2: ZIP / EXE / 7Z / RAR / Archive (safe execFile, unique tmpdir, bounded size & file count)
      else if (['.zip', '.exe', '.7z', '.rar', '.tar', '.gz'].some(ext => fileName.endsWith(ext))) {
        if (attachment.size && attachment.size > 25 * 1024 * 1024) continue;
        const res = await fetch(attachment.url, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
        if (!res || !res.ok) continue;
        const fileBuf = Buffer.from(await res.arrayBuffer());
        if (fileBuf.length === 0 || fileBuf.length > 25 * 1024 * 1024) continue;
        const fileExt = path.extname(fileName) || '.zip';
        const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'emjs_'));
        const tempArchive = path.join(workDir, `archive${fileExt}`);
        const extractDir = path.join(workDir, 'out');
        fs.writeFileSync(tempArchive, fileBuf);
        fs.mkdirSync(extractDir, { recursive: true });
        tempDirsToClean.push(workDir);
        const countBefore = itemsToUpload.length;

        // Safe shell-free extraction with 15s timeout
        try {
          await execFilePromise('7z', ['x', tempArchive, `-o${extractDir}`, '-y'], { timeout: 15_000, windowsHide: true });
        } catch {
          try {
            await execFilePromise('tar', ['-xf', tempArchive, '-C', extractDir], { timeout: 15_000, windowsHide: true });
          } catch {
            if (fileExt === '.zip' && process.platform === 'win32') {
              try {
                const safeSrc = tempArchive.replace(/'/g, "''");
                const safeDst = extractDir.replace(/'/g, "''");
                await execFilePromise('powershell', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${safeSrc}' -DestinationPath '${safeDst}' -Force`], { timeout: 15_000, windowsHide: true });
              } catch {}
            }
          }
        }

        const resolvedRoot = path.resolve(extractDir);
        let extractedFiles = 0;
        let extractedBytes = 0;
        const MAX_ARCHIVE_FILES = 100;
        const MAX_ARCHIVE_BYTES = 32 * 1024 * 1024;
        // Recursively find images with zip-slip & zip-bomb caps
        function walkDir(dir) {
          if (extractedFiles >= MAX_ARCHIVE_FILES || extractedBytes >= MAX_ARCHIVE_BYTES) return;
          const files = fs.readdirSync(dir, { withFileTypes: true });
          for (const f of files) {
            if (extractedFiles >= MAX_ARCHIVE_FILES || extractedBytes >= MAX_ARCHIVE_BYTES) break;
            const full = path.resolve(dir, f.name);
            if (!full.startsWith(resolvedRoot + path.sep)) continue;
            if (f.isDirectory()) {
              walkDir(full);
            } else if (f.isFile()) {
              const ext = path.extname(f.name).toLowerCase();
              if (['.png', '.gif', '.jpg', '.jpeg', '.webp'].includes(ext)) {
                const stat = fs.statSync(full);
                if (stat.size <= 0 || stat.size > 10 * 1024 * 1024) continue;
                extractedFiles++;
                extractedBytes += stat.size;
                const baseName = path.basename(f.name, ext);
                const buf = fs.readFileSync(full);
                const isAnim = buf.subarray(0, 3).toString('ascii') === 'GIF' || ext === '.gif';
                itemsToUpload.push({ name: baseName, buffer: buf, isAnimated: isAnim });
              }
            }
          }
        }
        walkDir(extractDir);

        // If directory extraction yielded no images for THIS attachment, carve from buffer
        if (itemsToUpload.length === countBefore) {
          const carved = carveImagesFromBuffer(fileBuf);
          if (carved.length > 0) {
            itemsToUpload.push(...carved);
          }
        }
      }

      // Case 3: Direct image files
      else if (['.png', '.gif', '.jpg', '.jpeg', '.webp'].some(ext => fileName.endsWith(ext))) {
        const ext = path.extname(fileName);
        const baseName = path.basename(fileName, ext);
        const res = await fetch(attachment.url);
        if (res.ok) {
          const buf = Buffer.from(await res.arrayBuffer());
          itemsToUpload.push({ name: baseName, buffer: buf, isAnimated: ext === '.gif' });
        }
      }
    }

    if (itemsToUpload.length === 0) {
      return waitMsg.edit(cv2.warn('No Emojis Found', 'No valid emojis found in the uploaded file. Please ensure your JSON contains emoji URLs or your ZIP contains images.'));
    }

    // Now upload emojis to server
    const createdEmojis = [];
    let failedCount = 0;

    for (const item of itemsToUpload) {
      try {
        let cleanName = item.name.replace(/[^a-zA-Z0-9_]/g, '_').slice(0, 32);
        if (cleanName.length < 2) cleanName = `emoji_${cleanName}`;

        let finalBuf = item.buffer;
        if (finalBuf.length > 256 * 1024) {
          finalBuf = await optimizeEmojiBuffer(finalBuf, item.isAnimated);
        }

        const newEmoji = await message.guild.emojis.create({
          attachment: finalBuf,
          name: cleanName
        });
        createdEmojis.push(newEmoji);
      } catch (err) {
        failedCount++;
      }
    }

    const preview = createdEmojis.slice(0, 30).map(e => e.toString()).join(' ');
    const desc = 
      `-# ${BULLET_EMOJI} **Successfully Uploaded:** \`${createdEmojis.length}\` emoji(s)\n` +
      (failedCount > 0 ? `-# ${BULLET_EMOJI} **Failed / Skipped:** \`${failedCount}\` emoji(s)\n` : '') +
      `-# ${BULLET_EMOJI} **Total Server Inventory:** \`${message.guild.emojis.cache.size}\` emojis\n\n` +
      (preview ? `**Emoji Previews:**\n${preview}` : '');

    return waitMsg.edit(cv2.success('Emoji Upload Complete', desc));

  } catch (err) {
    return waitMsg.edit(cv2.danger('Upload Error', `An unexpected error occurred: \`${err.message}\``));
  } finally {
    for (const p of tempDirsToClean) {
      try {
        if (fs.existsSync(p)) fs.rmSync(p, { recursive: true, force: true });
      } catch {}
    }
  }
}

export const commands = [
  {
    name: 'emojis',
    aliases: ['emjs', 'emoji', 'emj', 'animatedemojis', 'emojilist', 'emojids', 'emojid', 'getemojis', 'allemojis', 'emojirole'],
    description: 'Inspect, manage, upload and batch export server emojis.',
    category: 'utility',
    options: [
      {
        name: 'type',
        description: 'Category of emojis to display',
        type: ApplicationCommandOptionType.String,
        required: false,
        choices: [
          { name: 'Animated Only (Default)', value: 'animated' },
          { name: 'Static Only', value: 'static' },
          { name: 'All Emojis', value: 'all' }
        ]
      },
      {
        name: 'mode',
        description: 'Output format style',
        type: ApplicationCommandOptionType.String,
        required: false,
        choices: [
          { name: 'Formatted UI with previews', value: 'formatted' },
          { name: 'Raw Copyable Codeblock', value: 'raw' }
        ]
      },
      {
        name: 'query',
        description: 'Search by emoji name, or paste an emoji to inspect its raw ID',
        type: ApplicationCommandOptionType.String,
        required: false
      }
    ],

    async executePrefix(message, args) {
      if (!message.guild) {
        return message.reply(cv2.warn('Guild Only', 'This command can only be used in a server.'));
      }

      const q = (args[0] || '').trim().toLowerCase();

      // Subcommand: upload .exe, .json, or .zip file with title/note to designated channel
      if (q === 'upload' || q === 'postfile' || q === 'publishfile') {
        return handleFileUploadPublish(message, args.slice(1));
      }

      // Subcommand: import custom emojis into server slots
      if (q === 'import') {
        return handleEmojiBatchImport(message, args.slice(1));
      }

      const isServerOwner = (message.guild && message.guild.ownerId === message.author.id) ||
                            isBotOwnerSync(message.author.id) ||
                            isExtraOwner(message.guild.id, message.author.id);
      if (!isServerOwner) {
        return message.reply(cv2.danger('Access Denied', 'This command is strictly reserved for the **Server Owner**, designated **Extra Owners**, or **Bot Owner**.', false));
      }

      // Check if user is inspecting a specific emoji or raw ID
      if (q && q !== 'animated' && q !== 'static' && q !== 'all' && q !== 'raw' && q !== 'global' && q !== 'bot') {
        const fullInput = args.join(' ').trim();
        // Check mention match: <:name:id> or <a:name:id>
        const mentionMatch = fullInput.match(/<(a)?:([a-zA-Z0-9_]+):(\d+)>/);
        let targetEmoji = null;

        if (mentionMatch) {
          const emojiId = mentionMatch[3];
          targetEmoji = message.guild.emojis.cache.get(emojiId) || message.client.emojis.cache.get(emojiId);
          if (!targetEmoji) {
            // Mock synthetic emoji from raw mention so user still gets full details
            targetEmoji = {
              id: emojiId,
              name: mentionMatch[2],
              animated: !!mentionMatch[1],
              createdTimestamp: Number((BigInt(emojiId) >> 22n) + 1420070400000n),
              imageURL: ({ size = 512, extension } = {}) =>
                `https://cdn.discordapp.com/emojis/${emojiId}.${mentionMatch[1] ? 'gif' : 'webp'}?size=${size}`
            };
          }
        } else if (/^\d{17,20}$/.test(q)) {
          targetEmoji = message.guild.emojis.cache.get(q) || message.client.emojis.cache.get(q);
        } else {
          targetEmoji = message.guild.emojis.cache.find(e => e.name.toLowerCase() === q) ||
                        message.client.emojis.cache.find(e => e.name.toLowerCase() === q);
        }

        if (targetEmoji) {
          const card = buildSingleEmojiCard(targetEmoji, message.guild);
          return message.reply(card);
        }
      }

      let type = 'animated';
      let mode = 'formatted';
      let scope = 'guild';
      const lowerArgs = args.map((a) => String(a || '').toLowerCase().trim());

      if (lowerArgs.includes('static')) type = 'static';
      else if (lowerArgs.includes('all')) type = 'all';
      else if (lowerArgs.includes('animated')) type = 'animated';

      if (lowerArgs.includes('raw')) mode = 'raw';
      if (lowerArgs.includes('global') || lowerArgs.includes('bot')) scope = 'global';

      const reservedFlags = new Set(['animated', 'static', 'all', 'raw', 'global', 'bot']);
      const search = args.filter((a) => !reservedFlags.has(String(a || '').toLowerCase().trim())).join(' ').trim();

      const payload = await buildEmojiPanel(message.guild, { type, mode, scope, page: 0, search });
      return message.reply(payload);
    },

    async executeSlash(interaction) {
      if (!interaction.guild) {
        return interaction.reply({ content: '-# This command can only be used in a server.', flags: MessageFlags.Ephemeral });
      }

      const isAllowed = (interaction.guild && (interaction.guild.ownerId === interaction.user.id || db.isExtraOwner?.(interaction.guild.id, interaction.user.id))) || isBotOwnerSync(interaction.user.id);
      if (!isAllowed) {
        return interaction.reply({
          ...cv2.danger('Access Denied', 'This command is reserved for the **Server Owner**, **Extra Owners**, or **Bot Owner**.', false),
          flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2
        });
      }

      const typeOpt = interaction.options.getString('type') || 'animated';
      const modeOpt = interaction.options.getString('mode') || 'formatted';
      const query = interaction.options.getString('query')?.trim() || '';

      if (query) {
        const mentionMatch = query.match(/<(a)?:([a-zA-Z0-9_]+):(\d+)>/);
        let targetEmoji = null;

        if (mentionMatch) {
          const emojiId = mentionMatch[3];
          targetEmoji = interaction.guild.emojis.cache.get(emojiId) || interaction.client.emojis.cache.get(emojiId);
          if (!targetEmoji) {
            targetEmoji = {
              id: emojiId,
              name: mentionMatch[2],
              animated: !!mentionMatch[1],
              createdTimestamp: Number((BigInt(emojiId) >> 22n) + 1420070400000n),
              imageURL: ({ size = 512, extension } = {}) =>
                `https://cdn.discordapp.com/emojis/${emojiId}.${mentionMatch[1] ? 'gif' : 'webp'}?size=${size}`
            };
          }
        } else if (/^\d{17,20}$/.test(query)) {
          targetEmoji = interaction.guild.emojis.cache.get(query) || interaction.client.emojis.cache.get(query);
        } else {
          targetEmoji = interaction.guild.emojis.cache.find(e => e.name.toLowerCase() === query.toLowerCase()) ||
                        interaction.client.emojis.cache.find(e => e.name.toLowerCase() === query.toLowerCase());
        }

        if (targetEmoji) {
          const card = buildSingleEmojiCard(targetEmoji, interaction.guild);
          return interaction.reply(card);
        }
      }

      const payload = await buildEmojiPanel(interaction.guild, { 
        type: typeOpt, 
        mode: modeOpt, 
        scope: 'guild', 
        page: 0, 
        search: query 
      });
      return interaction.reply(payload);
    }
  }
];
