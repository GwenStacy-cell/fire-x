import { MessageFlags, version as djsVersion } from 'discord.js';
import {
  BULLET_EMOJI,
  UPTIME_EMOJI,
  NINJA_BULLET,
  NINJA_BULLET_RTL,
  NAV_EMOJI_IDS
} from '../utils/emojis.js';
import { sanitizeCV2Payload } from '../cv2.js';
import { CHANGELOG_ENTRIES } from '../utils/changelogData.js';
import db, { getPrimaryBotOwnerId } from '../database.js';
import { getLiveCatalogStats } from '../utils/codebaseKnowledge.js';
import { formatUserLink } from '../utils/helpers.js';

export const commands = [
  {
    name: 'about',
    description: 'Explore Athena Prime: architecture, live command ecosystem, AI suite, and system telemetry',
    aliases: ['aboutathena', 'botabout', 'whoisathena'],
    category: 'utility',

    async executePrefix(message) {
      await this.execute(message);
    },

    async executeSlash(interaction) {
      await this.execute(interaction);
    },

    async execute(ctx) {
      const client = ctx.client;
      const guild = ctx.guild || null;
      const prefix = guild?.id ? (db.getGuildConfig(guild.id)?.prefix || '!') : '!';

      const uptime = Math.floor(process.uptime());
      const d = Math.floor(uptime / 86400);
      const h = Math.floor((uptime % 86400) / 3600);
      const m = Math.floor((uptime % 3600) / 60);
      const s = uptime % 60;
      const uptimeStr = `${d}d ${h}h ${m}m ${s}s`;

      const guildsCache = client?.guilds?.cache;
      const totalServers = guildsCache?.size || 0;
      const totalUsers = typeof guildsCache?.reduce === 'function'
        ? guildsCache.reduce((acc, g) => acc + (g.memberCount || 0), 0)
        : Array.from(guildsCache?.values?.() || []).reduce((acc, g) => acc + (g.memberCount || 0), 0);
      const totalChannels = client?.channels?.cache?.size || 0;

      const pingRaw = Number(client?.ws?.ping);
      const pingText = Number.isFinite(pingRaw) && pingRaw >= 0 ? `${Math.round(pingRaw)}ms` : 'Connecting';
      const rssMb = (process.memoryUsage().rss / (1024 * 1024)).toFixed(1);

      let liveStats = await getLiveCatalogStats().catch(() => null);
      if (!liveStats || !liveStats.totalCommands) {
        let uniqueCommands = 394;
        let totalTriggers = 1445;
        try {
          const { commandMap } = await import('./loader.js');
          if (commandMap) {
            uniqueCommands = new Set(commandMap.values()).size || uniqueCommands;
            totalTriggers = commandMap.size || totalTriggers;
          }
        } catch {}
        liveStats = { totalCommands: uniqueCommands, totalTriggers, totalModules: 25, slashCount: 100 };
      }

      const primaryOwnerId = getPrimaryBotOwnerId();
      let ownerId = primaryOwnerId;
      let ownerEntity = null;
      try {
        if (client?.application && !client.application.owner) {
          await client.application.fetch?.().catch(() => null);
        }
        const appOwner = client?.application?.owner;
        if (appOwner) {
          if (appOwner.members) {
            ownerId = appOwner.ownerId || primaryOwnerId;
            ownerEntity = appOwner.members.get(ownerId)?.user || null;
          } else {
            ownerId = appOwner.id || primaryOwnerId;
            ownerEntity = appOwner;
          }
        }
      } catch {}

      if (!ownerEntity && ownerId) {
        ownerEntity =
          guild?.members?.cache?.get(ownerId) ||
          client?.users?.cache?.get(ownerId) ||
          await client?.users?.fetch?.(ownerId).catch(() => null);
      }

      const ownerLink = ownerEntity
        ? formatUserLink(ownerEntity, guild)
        : `[Dev Prince](https://discord.com/users/${ownerId})`;

      const currentVersion = CHANGELOG_ENTRIES[0]?.version || 'v4.1.7';
      const botName = client?.user?.username || 'Athena Prime';
      const botAvatar = typeof client?.user?.displayAvatarURL === 'function'
        ? client.user.displayAvatarURL()
        : null;
      const botId = client?.user?.id || null;

      // Container 1: Core Identity & Military-Grade Anti-Nuke Architecture
      const identitySection = {
        type: 9,
        components: [{
          type: 10,
          content:
            `> -# ${UPTIME_EMOJI} **Identity:** **${botName}** · **Release:** \`${currentVersion}\`\n` +
            `> -# ${BULLET_EMOJI} **Chief Architect:** ${ownerLink}\n` +
            `> -# ${BULLET_EMOJI} **Runtime:** Node.js \`${process.version}\` · Discord.js \`v${djsVersion}\` · RAM \`${rssMb} MB\`\n` +
            `> -# ${BULLET_EMOJI} **Uptime & Ping:** \`${uptimeStr}\` · **WS:** \`${pingText}\`\n` +
            `> -# ${BULLET_EMOJI} **Cluster Scope:** \`${totalServers.toLocaleString()} Guilds\` · \`${totalUsers.toLocaleString()} Members\` · \`${totalChannels.toLocaleString()} Channels\`\n` +
            `> -# ${BULLET_EMOJI} **Command Matrix:** \`${liveStats.totalCommands} Commands\` (${liveStats.totalTriggers.toLocaleString()}+ triggers) · \`${liveStats.totalModules} Suites\` · \`${liveStats.slashCount} /Slash\``
        }]
      };
      if (botAvatar && /^https?:\/\//i.test(botAvatar)) {
        identitySection.accessory = { type: 11, media: { url: botAvatar } };
      }

      const container1 = {
        type: 17,
        accent_color: 0x2B2D31,
        components: [
          {
            type: 10,
            content:
              `# ${NINJA_BULLET} Athena Prime · Enterprise Autonomous Sentinel ${NINJA_BULLET_RTL}\n` +
              `> -# ${UPTIME_EMOJI} **Microsecond Security, AI Intelligence, Voice Automation & Community Infrastructure**\n` +
              `> -# ${BULLET_EMOJI} Engineered for mission-critical server defense, real-time analytics, and seamless all-in-one community operations.`
          },
          identitySection,
          { type: 14, divider: true },
          {
            type: 10,
            content:
              `# ${NINJA_BULLET} Military-Grade Anti-Nuke & Security Core ${NINJA_BULLET_RTL}\n` +
              `> -# ${BULLET_EMOJI} **Zero-Day Interception:** 4-tier TCP wiretap hooks (\`raw\` packets), sub-12ms direct \`rawBan\`, and instant <1ms rogue bot eviction.\n` +
              `> -# ${BULLET_EMOJI} **Pre-Warmed Networking:** Persistent Undici & raw TLS pools with IPv4-first DNS routing for minimal REST latency.\n` +
              `> -# ${BULLET_EMOJI} **32 Armed Defense Shields:** Protects channels, roles, webhooks, bans, kicks, vanity URLs, invites, and automod with ground-truth snapshots.\n` +
              `> -# ${BULLET_EMOJI} **Quarantine & Guardrails:** Dual persistence sentinels (\`Athena Firewall\` / \`Athena Unbypassable\`), AI toxicity filter, O(1) whitelists, and audit forensics.`
          }
        ]
      };

      // Container 2: Full Ecosystem, AI Suite, Voice & Quick Controls
      const container2 = {
        type: 17,
        accent_color: 0x2B2D31,
        components: [
          {
            type: 10,
            content:
              `# ${NINJA_BULLET} AI Intelligence, Studio & Automation Suite ${NINJA_BULLET_RTL}\n` +
              `> -# ${BULLET_EMOJI} **Live Codebase AI Guide (\`${prefix}athena\`):** Inspects all ${liveStats.totalCommands}+ commands in real time for availability, slash support, permissions, and step-by-step usage.\n` +
              `> -# ${BULLET_EMOJI} **Neural Studio & Builders:** AI chat channels (\`${prefix}ask\`), Neural Announcements (\`${prefix}aiannounce\`), Container Studio, Welcome/Leave CDN auto-refresh cards, and Tickets (\`${prefix}tp\`).`
          },
          { type: 14, divider: true },
          {
            type: 10,
            content:
              `# ${NINJA_BULLET} Voice Matrix, Live Stats & Community Ecosystem ${NINJA_BULLET_RTL}\n` +
              `> -# ${BULLET_EMOJI} **Voice & Audio Automation:** Join-to-Create temp rooms (\`${prefix}jtc\`), VC & Move Shield (\`${prefix}vcprotect\` / \`${prefix}moveprotect\`), TagDrag, Cam-Only VCs, Soundboard & Edge-TTS (\`${prefix}tts\` / \`${prefix}autovc\`).\n` +
              `> -# ${BULLET_EMOJI} **Live Server & Voice Stats:** Real-time VC subtitle tracking for Online, Members, VC Users & Active VCs (\`${prefix}serverstats\`) backed by cloud sync.\n` +
              `> -# ${BULLET_EMOJI} **Leveling, Economy & Games:** Animated Hogwarts/Athena XP rank cards, serialized Counting lock, Casino/Arcade, Chess, Global & Nifty stocks, Giveaways, and Starboard.`
          },
          { type: 14, divider: true },
          {
            type: 10,
            content:
              `# ${NINJA_BULLET} Essential Controls & Web Portal ${NINJA_BULLET_RTL}\n` +
              `> -# ${BULLET_EMOJI} \`${prefix}help\` · Browse all **${liveStats.totalModules}** feature suites · \`${prefix}athena\` · Ask the live AI command assistant\n` +
              `> -# ${BULLET_EMOJI} \`${prefix}botstats\` (\`${prefix}bi\`) · Host RAM, CPU & codebase metrics · \`${prefix}weblogin\` · Secure web dashboard portal\n` +
              `> -# ${BULLET_EMOJI} \`${prefix}sectrack\` · \`${prefix}combatops\` · \`${prefix}liveops\` · Live defense telemetry & combat monitors\n` +
              `-# **Athena Prime · Autonomous Sentinel & Full-Stack Server Suite**`
          }
        ]
      };

      const actionButtons = [
        { type: 2, custom_id: 'about:help', label: 'Command Menu', style: 2 },
        { type: 2, custom_id: 'about:athena', label: 'AI Guide Hub', style: 2 },
        { type: 2, custom_id: 'about:changelog', label: 'Changelog', style: 2 }
      ];
      if (botId && /^\d{15,22}$/.test(String(botId))) {
        actionButtons.push({
          type: 2,
          label: 'Invite Athena',
          style: 5,
          url: `https://discord.com/oauth2/authorize?client_id=${botId}&permissions=8&scope=bot%20applications.commands`
        });
      }
      actionButtons.push({
        type: 2,
        custom_id: 'about:close',
        label: 'Close',
        style: 2,
        emoji: { id: NAV_EMOJI_IDS.DELETE }
      });

      const actionRow = {
        type: 1,
        components: actionButtons
      };

      const payload = sanitizeCV2Payload({
        components: [container1, container2, actionRow],
        flags: MessageFlags.IsComponentsV2
      });

      if (ctx.isCommand && ctx.isCommand()) {
        if (ctx.deferred || ctx.replied) return ctx.editReply(payload);
        return ctx.reply(payload);
      }
      return ctx.reply(payload);
    }
  }
];
