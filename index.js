import { attachWiretap } from './src/utils/fastWiretap.js';
import { initRawTlsLane } from './src/utils/rawTlsBanLane.js';
import { isBotOwnerSync } from './src/utils/helpers.js';
import { checkAndInstallDependencies } from './src/autoInstall.js';
checkAndInstallDependencies();
import { Client, GatewayIntentBits, Partials, Collection, Options, Sweepers, ActivityType } from 'discord.js';

import { CommandInteraction, MessageComponentInteraction, ModalSubmitInteraction } from 'discord.js';

function patchDeferReply(cls) {
  if (!cls || !cls.prototype || !cls.prototype.deferReply) return;
  const originalDefer = cls.prototype.deferReply;
  cls.prototype.deferReply = async function(options = {}) {
    return await originalDefer.call(this, options);
  };
}

patchDeferReply(CommandInteraction);
patchDeferReply(MessageComponentInteraction);
patchDeferReply(ModalSubmitInteraction);

import dotenv from 'dotenv';
import chalk from 'chalk';
import path from 'path';
import fs from 'fs';
import db from './src/database.js';
import { sanitizeCV2Payload } from './src/cv2.js';
import { CHANGELOG_ENTRIES } from './src/utils/changelogData.js';
import { Shoukaku, Connectors } from 'shoukaku';
import { initConsoleRingBuffer, attachRuntimeDiagnosticsHooks } from './src/utils/pteroRuntime.js';

// Load Environment Variables & attach bounded console ring buffer
dotenv.config();
initConsoleRingBuffer();

// Print boot header
console.log(chalk.hex('#FFD700').bold('\n============================================='));
console.log(chalk.hex('#FFD700').bold('🛡️   Athena Prime - Initializing...   🛡️'));
console.log(chalk.greenBright.bold('✨   Railway Auto-Deploy Engine: Online & Ready!   ✨'));
console.log(chalk.hex('#FFD700').bold('=============================================\n'));

const token = process.env.DISCORD_TOKEN;
if (!token || token === 'YOUR_BOT_TOKEN_HERE') {
  console.error(chalk.red.bold('❌ ERROR: Discord token is missing in .env file!'));
  console.error(chalk.yellow('Please configure your bot token inside: ') + chalk.bold('c:\\Users\\hathi\\OneDrive\\Desktop\\new bot\\.env'));
  process.exit(1);
}

const initialBootVersion = CHANGELOG_ENTRIES[0]?.version || 'v4.1.8';

// Construct Client with proper Privileged Intents and Partials + Lightweight Memory Management
const client = new Client({
  presence: {
    status: 'online',
    activities: [
      {
        name: 'Custom Status',
        type: ActivityType.Custom,
        state: `Athena ${initialBootVersion} is now rolling out..`
      }
    ]
  },
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,        // Privileged Intent
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,      // Privileged Intent
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildPresences,      // Privileged Intent (for owner status detection)
    GatewayIntentBits.GuildModeration,     // Required for ban/unban events
    GatewayIntentBits.GuildWebhooks,       // Required for webhook events
    GatewayIntentBits.GuildInvites,        // Required for invite tracking
    GatewayIntentBits.GuildEmojisAndStickers, // Required for emoji events
    GatewayIntentBits.GuildMessageReactions, // Required for reaction roles
    GatewayIntentBits.AutoModerationConfiguration, // Required for AutoMod rule tamper tracking
    GatewayIntentBits.GuildScheduledEvents,  // Required for Scheduled Event tamper tracking
    GatewayIntentBits.GuildIntegrations,     // Required for Integration/App Command tamper tracking
    GatewayIntentBits.DirectMessages       // Required to receive owner DMs
  ],
  partials: [
    Partials.User,
    Partials.GuildMember,
    Partials.Message,
    Partials.Channel,
    Partials.Reaction
  ],
  makeCache: Options.cacheWithLimits({
    MessageManager: 25, // Only store 25 recent messages per channel (prevents 250k+ message heap bloat)
    PresenceManager: 0, // Stop storing tens of thousands of idle member presences in RAM
    ReactionManager: 0,
    ReactionUserManager: 0,
    StageInstanceManager: 0,
    ThreadMemberManager: 0,
    VoiceStateManager: 100,
    AutoModerationRuleManager: 0,
    GuildScheduledEventManager: 0,
    GuildBanManager: 0,
    GuildInviteManager: 10
  }),
  sweepers: {
    ...Sweepers.filterByLifetime({
      messages: {
        lifetime: 1800, // Sweep messages older than 30 mins
        sweepInterval: 300 // Sweep every 5 mins
      },
      threads: {
        lifetime: 3600,
        sweepInterval: 600
      }
    }),
    users: {
      interval: 1800,
      filter: () => user =>
        user.id !== client.user?.id &&
        !isBotOwnerSync(user.id) &&
        !client.guilds.cache.some(g => g.ownerId === user.id || g.members.cache.has(user.id))
    }
  }
});

global.client = client; // Make client globally accessible
attachRuntimeDiagnosticsHooks(client);

// Initialize Shoukaku (Lavalink wrapper)
const Nodes = [];
const shoukaku = new Shoukaku(new Connectors.DiscordJS(client), Nodes);
shoukaku.on('ready', (name) => {
  console.log(`✅ Lavalink node "${name}" is ready!`);
});

shoukaku.on('error', (name, error) => {
  console.error(`❌ Lavalink node "${name}" error:`, error);
});

shoukaku.on('close', (name, code, reason) => {
  console.log(`🔌 Lavalink node "${name}" closed (${code}): ${reason}`);
});

global.client.shoukaku = shoukaku;

function isBenignTransientError(error) {
  if (!error) return false;
  const msg = String(error.message || '');
  const code = error.code ?? error.rawError?.code ?? '';
  return Boolean(
    msg.includes('Cannot perform IP discovery - socket closed') ||
    msg.includes('Unexpected server response: 5') ||
    msg.includes('Opening handshake has timed out') ||
    msg.includes('ECONNRESET') ||
    msg.includes('EPROTO') ||
    msg.includes('Unknown interaction') ||
    msg.includes('Unknown message') ||
    msg.includes('Invalid Webhook Token') ||
    msg.includes('Interaction has already been acknowledged') ||
    code === 'ECONNRESET' ||
    code === 'EPROTO' ||
    code === 'UND_ERR_CONNECT_TIMEOUT' ||
    code === 10062 ||
    code === 10008 ||
    code === 40060 ||
    code === 50027 ||
    code === 30013
  );
}

process.on('unhandledRejection', (error) => {
  if (isBenignTransientError(error)) return;
  console.error(chalk.red.bold('Unhandled Promise Rejection:'), error);
});

process.on('uncaughtException', (error) => {
  if (isBenignTransientError(error)) return;
  console.error(chalk.red.bold('Uncaught Exception:'), error);
});

// Import event handlers manually for clean compile and zero runtime FS errors
import { connectToHomeVc } from './src/utils/voice.js';
import { ensureYtDlp } from './src/utils/mediaDownloader.js';
ensureYtDlp().catch(err => console.warn('[Media] yt-dlp pre-warm notice:', err.message));
import readyEvent from './src/events/ready.js';
import interactionCreateEvent from './src/events/interactionCreate.js';
import messageCreateEvent from './src/events/messageCreate.js';
import guildMemberAddEvent from './src/events/guildMemberAdd.js';
import channelDeleteEvent from './src/events/channelDelete.js';
import roleDeleteEvent from './src/events/roleDelete.js';
import guildBanAddEvent from './src/events/guildBanAdd.js';
import guildMemberRemoveEvent from './src/events/guildMemberRemove.js';
import channelCreateEvent from './src/events/channelCreate.js';
import channelUpdateEvent from './src/events/channelUpdate.js';
import roleCreateEvent from './src/events/roleCreate.js';
import guildUpdateEvent from './src/events/guildUpdate.js';
import guildMemberUpdateEvent from './src/events/guildMemberUpdate.js';
import voiceStateUpdateEvent from './src/events/voiceStateUpdate.js';
import roleUpdateEvent from './src/events/roleUpdate.js';
import guildBanRemoveEvent from './src/events/guildBanRemove.js';
import webhookUpdateEvent from './src/events/webhookUpdate.js';
import emojiCreateEvent from './src/events/emojiCreate.js';
import emojiDeleteEvent from './src/events/emojiDelete.js';
import stickerDeleteEvent from './src/events/stickerDelete.js';
import inviteCreateEvent from './src/events/inviteCreate.js';
import inviteDeleteEvent from './src/events/inviteDelete.js';
import messageDeleteEvent from './src/events/messageDelete.js';
import messageReactionAddEvent from './src/events/messageReactionAdd.js';
import messageReactionRemoveEvent from './src/events/messageReactionRemove.js';
import messageUpdateEvent from './src/events/messageUpdate.js';
import guildCreateEvent from './src/events/guildCreate.js';
import guildAuditLogEntryCreateEvent from './src/events/guildAuditLogEntryCreate.js';
import presenceUpdateEvent from './src/events/presenceUpdate.js';
import userUpdateEvent from './src/events/userUpdate.js';
import { scheduleAutoUnquarantine } from './src/commands/security.js';

const events = [
  readyEvent,
  interactionCreateEvent,
  messageCreateEvent,
  guildMemberAddEvent,
  channelDeleteEvent,
  roleDeleteEvent,
  guildBanAddEvent,
  guildMemberRemoveEvent,
  channelCreateEvent,
  channelUpdateEvent,
  roleCreateEvent,
  guildUpdateEvent,
  guildMemberUpdateEvent,
  voiceStateUpdateEvent,
  roleUpdateEvent,
  guildBanRemoveEvent,
  webhookUpdateEvent,
  emojiCreateEvent,
  emojiDeleteEvent,
  stickerDeleteEvent,
  inviteCreateEvent,
  inviteDeleteEvent,
  messageReactionAddEvent,
  messageReactionRemoveEvent,
  messageDeleteEvent,
  messageUpdateEvent,
  guildCreateEvent,
  guildAuditLogEntryCreateEvent,
  presenceUpdateEvent,
  userUpdateEvent
];

// Register Events
console.log(chalk.gray('🔄 Loading event handlers...'));
events.forEach(event => {
  if (event.name === 'guildAuditLogEntryCreate') {
    // We bind the raw event hook instead of standard djs event below
    return;
  }
  if (event.once) {
    client.once(event.name, (...args) => {
      Promise.resolve(event.execute(...args)).catch(err => {
        console.error(chalk.red(`[Event:${event.name}] Unhandled error:`), err);
      });
    });
  } else {
    client.on(event.name, (...args) => {
      Promise.resolve(event.execute(...args)).catch(err => {
        console.error(chalk.red(`[Event:${event.name}] Unhandled error:`), err);
      });
    });
  }
  console.log(chalk.gray(`   ├─ Bound event: `) + chalk.cyan.bold(event.name));
});

// ⚡ RAW GATEWAY TELEMETRY & VOICE STATUS HOOK ⚡
// Deferred via microtask so Wiretap (registered via prependListener) ALWAYS runs first at 0.00ms!
import { recordGatewayPacket } from './src/utils/liveOpsMonitor.js';
import { logVoiceChannelStatusUpdate } from './src/utils/serverLogger.js';
client.on('raw', (packet) => {
  if (!packet) return;
  const t = packet.t;
  if (t !== 'PRESENCE_UPDATE' && t !== 'TYPING_START') {
    queueMicrotask(() => recordGatewayPacket(packet));
  }
  if (t === 'VOICE_CHANNEL_STATUS_UPDATE') {
    queueMicrotask(() => {
      try {
        const guild = client.guilds.cache.get(packet.d.guild_id);
        if (guild) {
          logVoiceChannelStatusUpdate(guild, packet.d.id, packet.d.status).catch(() => null);
        }
      } catch {}
    });
  }
});
console.log(chalk.gray(`   ├─ Bound event: `) + chalk.yellow.bold('raw (Wiretap & LiveTelemetry Unified) ⚡'));

// HTTP Web Platform, Health Check (/health), Cinema & WebSub unified on Express (start immediately on boot)
import { initWebSub } from './src/utils/websub.js';
initWebSub(client);

// Authenticate with Discord APIs
console.log(chalk.yellow('\n⏳ Connecting to Discord Gateway...'));
attachWiretap(client);

// =========================================================================
// GLOBAL CV2 INTERCEPTOR (ACCENT BORDERLESS EVERYTHING)
// Transforms all discord.js EmbedBuilder payloads into pure CV2 Type 17 Containers
// =========================================================================
const originalPost = client.rest.post.bind(client.rest);
const originalPatch = client.rest.patch.bind(client.rest);

function pushDivider(comps) {
    if (comps.length > 0 && comps[comps.length - 1].type !== 14) {
      comps.push({ type: 14, divider: true });
    }
  }

  function convertEmbedToCV2(rawEmbedData) {
    const embedData = rawEmbedData && typeof rawEmbedData.toJSON === 'function' ? rawEmbedData.toJSON() : (rawEmbedData || {});
    const isSafeUrl = (u) => typeof u === 'string' && /^(https?:\/\/|attachment:\/\/)/i.test(u.trim());
    const comps = [];
    
    if (embedData.author?.name) {
      comps.push({ type: 10, content: `-# **• ${String(embedData.author.name).slice(0, 256)}**` });
      pushDivider(comps);
    }

    if (embedData.title) {
      comps.push({ type: 10, content: `## **${String(embedData.title).slice(0, 256)}**` });
      pushDivider(comps);
    }

    const thumbUrl = isSafeUrl(embedData.thumbnail?.url) ? embedData.thumbnail.url.trim() : null;

    if (embedData.description) {
      const lines = String(embedData.description).split('\n');
      const formatted = lines.map(l => {
        if (!l.trim()) return l;
        const clean = l.replace(/^-#\s*/, '').trim();
        if (!clean) return '';
        return clean.includes('**') ? `-# ${clean}` : `-# **${clean}**`;
      }).join('\n');

      if (thumbUrl) {
        comps.push({
          type: 9,
          components: [{ type: 10, content: formatted.trim().slice(0, 3900) || '\u200b' }],
          accessory: {
            type: 11,
            media: { url: thumbUrl }
          }
        });
      } else {
        comps.push({ type: 10, content: formatted.trim().slice(0, 3900) || '\u200b' });
      }
      pushDivider(comps);
    } else if (thumbUrl) {
      while (comps.length > 0 && comps[comps.length - 1].type === 14) {
        comps.pop();
      }
      if (comps.length > 0 && comps[comps.length - 1].type === 10) {
        const last = comps.pop();
        comps.push({
          type: 9,
          components: [last],
          accessory: { type: 11, media: { url: thumbUrl } }
        });
        pushDivider(comps);
      }
    }

    if (Array.isArray(embedData.fields) && embedData.fields.length > 0) {
      let fieldText = '';
      let inlineBuf = [];
      for (const f of embedData.fields) {
        const fname = String(f?.name ?? 'Field').trim() || 'Field';
        const cleanVal = String(f?.value ?? 'None').replace(/^-#\s*/gm, '').trim() || 'None';
        if (f?.inline) {
          inlineBuf.push(`**${fname}:** ${cleanVal}`);
        } else {
          if (inlineBuf.length > 0) { fieldText += '-# ' + inlineBuf.join('  ·  ') + '\n'; inlineBuf = []; }
          const formattedLines = cleanVal.split('\n').map(line => line.trim() ? (line.includes('**') ? `-# ${line}` : `-# **${line}**`) : '').join('\n');
          fieldText += `\n-# **${fname}**\n${formattedLines}\n`;
        }
      }
      if (inlineBuf.length > 0) fieldText += '\n-# ' + inlineBuf.join('  ·  ') + '\n';
      
      if (fieldText.trim()) {
        comps.push({ type: 10, content: fieldText.trim().slice(0, 3900) });
        pushDivider(comps);
      }
    }

    if (isSafeUrl(embedData.image?.url)) {
      comps.push({ type: 12, items: [{ media: { url: embedData.image.url.trim() } }] });
      pushDivider(comps);
    }

    if (embedData.footer && embedData.footer.text) {
      const footerText = String(embedData.footer.text).replace(/^-#\s*/, '').replace(/\*([^*]+)\*/g, '$1');
      if (footerText.trim()) comps.push({ type: 10, content: `-# **${footerText.slice(0, 1024)}**` });
    }

    // Remove any trailing divider at the bottom of the container
    while (comps.length > 0 && comps[comps.length - 1].type === 14) {
      comps.pop();
    }

    if (comps.length === 0) {
      comps.push({ type: 10, content: '-# \u200b' });
    }

    // Pure borderless CV2 container (no accent_color)
    return { type: 17, components: comps };
  }

function isContainer(c) {
    if (!c) return false;
    if (c.type === 17 || c.data?.type === 17) return true;
    if (typeof c.toJSON === 'function') {
      try {
        const j = c.toJSON();
        if (j && j.type === 17) return true;
      } catch {}
    }
    return false;
  }

  function isActionRow(c) {
    if (!c) return false;
    if (c.type === 1 || c.data?.type === 1) return true;
    if (typeof c.toJSON === 'function') {
      try {
        const j = c.toJSON();
        if (j && j.type === 1) return true;
      } catch {}
    }
    return false;
  }

  function toCleanJson(c) {
    if (!c) return c;
    let res = typeof c.toJSON === 'function' ? c.toJSON() : c;
    if (res && res.type === 1 && Array.isArray(res.components)) {
      res.components = res.components.map(item => typeof item.toJSON === 'function' ? item.toJSON() : item);
    }
    return res;
  }

function stripAccentColors(obj, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 8) return;
  if ('accent_color' in obj) delete obj.accent_color;
  if (obj.data && 'accent_color' in obj.data) delete obj.data.accent_color;
  for (const key of Object.keys(obj)) {
    if (obj[key] && typeof obj[key] === 'object') {
      stripAccentColors(obj[key], depth + 1);
    }
  }
}

function interceptPayload(body) {
    if (!body || typeof body !== 'object') return false;
    const target = body.json?.data || body.json || body.data || body;
    if (!target || typeof target !== 'object') return false;

    // Ultra-fast skip for non-message REST endpoints (e.g. /voice-status, /bans, /permissions)
    if (!target.embeds && !target.components && !(target.flags & 32768) && !(body.flags & 32768) && !('accent_color' in target)) {
      return false;
    }

    // Fast path: avoid re-processing payload when post/patch calls request() internally
    if (target._cv2Done) return true;

    if (target._skipCV2 || body._skipCV2) {
      delete target._skipCV2;
      delete body._skipCV2;
      target._cv2Done = true;
      return false;
    }

    target._cv2Done = true;

    // Unconditionally strip all accent borders globally
    stripAccentColors(target);
    stripAccentColors(body);

    // Case 1: Pre-built CV2 container - pull any outside action rows (buttons/menus) INSIDE!
    if (target.components && target.components.some(isContainer)) {
      target.flags = (target.flags || 0) | 32768;
      const containerIdx = target.components.findIndex(isContainer);
      let container = toCleanJson(target.components[containerIdx]);
      if (!container.components) container.components = [];

      const textContent = target.content || body.json?.content || body.content;
      if (textContent) {
        container.components.unshift({ type: 14, divider: true });
        container.components.unshift({ type: 10, content: textContent });
        delete target.content;
        if (body.json) delete body.json.content;
        delete body.content;
      }

      const outsideRows = target.components
        .filter((c, idx) => idx !== containerIdx && isActionRow(c))
        .map(toCleanJson);

      if (outsideRows.length > 0) {
        let footerComp = null;
        if (container.components.length > 0) {
          const lastComp = container.components[container.components.length - 1];
          if (lastComp && lastComp.type === 10 && typeof lastComp.content === 'string' && (lastComp.content.trim().startsWith('-#') || lastComp.content.trim().startsWith('*'))) {
            footerComp = container.components.pop();
            if (container.components.length > 0 && container.components[container.components.length - 1].type === 14) {
              container.components.pop();
            }
          }
        }

        pushDivider(container.components);
        container.components.push(...outsideRows);

        if (footerComp) {
          pushDivider(container.components);
          container.components.push(footerComp);
        }

        target.components = [container, ...target.components.filter((c, idx) => idx !== containerIdx && !isActionRow(c))];
      } else {
        target.components[containerIdx] = container;
      }
      stripAccentColors(target);
      stripAccentColors(body);
      sanitizeCV2Payload(target);
      return true;
    }
      
    // Case 2: Embeds being converted into CV2 containers
    if (target.embeds && target.embeds.length > 0) {
      const cv2Containers = target.embeds.map(e => convertEmbedToCV2(e));
      
      const textContent = target.content || body.json?.content || body.content;
      if (textContent) {
         cv2Containers[0].components.unshift({ type: 14, divider: true });
         cv2Containers[0].components.unshift({ type: 10, content: textContent });
         delete target.content;
         if (body.json) delete body.json.content;
         delete body.content;
      }

      // Bring ALL action rows (buttons, select menus) INSIDE the container!
      if (target.components && target.components.length > 0) {
        const cleanRows = target.components.filter(isActionRow).map(toCleanJson);
        if (cleanRows.length > 0) {
          let footerComp = null;
          const comps = cv2Containers[0].components;
          if (comps.length > 0) {
            const last = comps[comps.length - 1];
            if (last && last.type === 10 && typeof last.content === 'string' && (last.content.trim().startsWith('-#') || last.content.trim().startsWith('*'))) {
              footerComp = comps.pop();
              if (comps.length > 0 && comps[comps.length - 1].type === 14) {
                comps.pop();
              }
            }
          }
          pushDivider(comps);
          comps.push(...cleanRows);
          if (footerComp) {
            pushDivider(comps);
            comps.push(footerComp);
          }
        }
      }
      
      target.components = cv2Containers;
      delete target.embeds;
      if (body.json) delete body.json.embeds;
      target.flags = (target.flags || 0) | 32768; // MessageFlags.IsComponentsV2
      stripAccentColors(target);
      stripAccentColors(body);
      sanitizeCV2Payload(target);
      return true;
    }

    if (target.components && target.components.some(c => c.type === 9 || c.type === 14 || isContainer(c))) {
      target.flags = (target.flags || 0) | 32768;
    }

    if ((target.flags & 32768) || (body.flags & 32768) || (body.json?.flags & 32768)) {
      delete target.content;
      if (body.json) delete body.json.content;
      delete body.content;
      stripAccentColors(target);
      stripAccentColors(body);
    }

    return false;
}

// REST TOKEN PERMANENT PROTECTION GUARD
// Prevents @discordjs/rest from wiping client.rest.token when any request gets 401
const originalSetToken = client.rest.setToken.bind(client.rest);
client.rest.setToken = function(newToken) {
  if (!newToken) {
    const validToken = token || process.env.DISCORD_TOKEN || client.token;
    if (validToken) {
      return originalSetToken(validToken);
    }
  }
  return originalSetToken(newToken);
};

const originalRequest = client.rest.request.bind(client.rest);
client.rest.request = async function(options) {
  const validToken = token || process.env.DISCORD_TOKEN || client.token;
  if (validToken && options && options.auth !== false && client.rest.token !== validToken) {
    originalSetToken(validToken);
  }
  if (options) {
    if (options.body) interceptPayload(options.body);
    if (options.json) interceptPayload(options.json);
  }
  return originalRequest(options);
};

const originalPut = client.rest.put.bind(client.rest);
client.rest.put = async function(url, options) {
  if (options) {
    if (options.body) interceptPayload(options.body);
    if (options.json) interceptPayload(options.json);
  }
  return originalPut(url, options);
};

client.rest.post = async function(url, options) {
  if (options) {
    if (options.body) interceptPayload(options.body);
    if (options.json) interceptPayload(options.json);
  }
  return originalPost(url, options);
};

client.rest.patch = async function(url, options) {
  if (options) {
    if (options.body) interceptPayload(options.body);
    if (options.json) interceptPayload(options.json);
  }
  return originalPatch(url, options);
};


// GLOBAL PING TRACKER FOR REAL GRAPH DATA
client.pingHistory = [];
setInterval(() => {
  if (client.ws && client.ws.ping > 0) {
    client.pingHistory.push(Math.round(client.ws.ping));
    if (client.pingHistory.length > 10) {
      client.pingHistory.shift();
    }
  }
}, 15000).unref?.();

initRawTlsLane(token);
client.login(token).catch(err => {
  console.error(chalk.red.bold('\n❌ Connection Failed: Invalid token or network blockage!'));
  console.error(err);
  process.exit(1);
});

import { createCloudBackup } from './src/utils/cloudSync.js';
import { flushMongoSyncNow } from './src/utils/mongoSync.js';

// Graceful Shutdown to ensure DB flushes and cloud backup is taken
async function handleShutdown(signal) {
  console.log(chalk.yellow(`\n[System] Received ${signal}, initiating graceful shutdown...`));
  // Always perform a final disk flush before cloud sync so nothing in RAM is missed
  if (typeof db?.flushSync === 'function') {
    console.log(chalk.yellow('[System] Flushing database to disk...'));
    const success = db.flushSync();
    await db.createLocalSnapshot?.().catch(() => null);
    if (success) {
      console.log(chalk.green('[System] Database saved successfully.'));
    }
  }

  try {
    await flushMongoSyncNow(db, null, `Graceful Shutdown (${signal})`, 10000);
  } catch {}

  try {
    console.log(chalk.yellow('[System] Uploading pre-shutdown cloud backup snapshot...'));
    await createCloudBackup(client, `Shutdown / Host Migration (${signal})`);
  } catch {}

  process.exit(0);
}

process.on('SIGTERM', () => handleShutdown('SIGTERM'));
process.on('SIGINT', () => handleShutdown('SIGINT'));



