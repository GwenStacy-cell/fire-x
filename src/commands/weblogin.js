import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags
} from 'discord.js';
import cv2 from '../cv2.js';
import db from '../database.js';
import {
  TICK_EMOJI,
  WRONG_EMOJI,
  WARN_EMOJI,
  BULLET_EMOJI,
  UPTIME_EMOJI,
  getRandomHeadingGlyph
} from '../utils/emojis.js';
import { formatUserLink, cleanDisplayName, isBotOwnerSync } from '../utils/helpers.js';
import {
  createMagicLoginToken,
  getGuildClearance,
  getAccessibleGuilds
} from '../web/auth.js';
import {
  resolvePublicDashboardUrl,
  getDashboardUrlDiagnostics,
  normalizeHttpBaseUrl,
  probeAthenaHealth,
  startCloudflareQuickTunnel,
  stopCloudflareQuickTunnel,
  getEffectiveWebPort
} from '../web/publicUrl.js';

const SOURCE_LABELS = {
  db_override: 'Custom DB URL',
  env_explicit: 'Environment URL',
  cloudflared_tunnel: 'Cloudflare HTTPS Tunnel',
  browser_origin: 'Learned Browser Origin',
  websub_url: 'Verified WEBSUB URL',
  websub_host_rebound_port: 'Verified Host + Bound Port',
  websub_host_bound_port: 'Verified Host + Bound Port',
  public_ip_autodetect: 'Verified Host Public IP',
  local_fallback: 'Localhost Fallback'
};

function formatUrlOrigin(rawUrl) {
  try {
    return new URL(rawUrl).origin;
  } catch {
    return String(rawUrl || '');
  }
}

async function resolveCallerClearance(client, guild, userId) {
  if (guild) {
    return getGuildClearance(guild, userId);
  }
  const guilds = await getAccessibleGuilds(client, userId);
  if (guilds.length > 0) {
    return { roleLabel: guilds[0].roleLabel };
  }
  return null;
}

export function buildPrivateMagicCard(user, guild, magic, clearance, diag = getDashboardUrlDiagnostics()) {
  const guildLabel = guild ? `**${cleanDisplayName(guild.name)}**` : 'All Accessible Servers';
  const roleBadge = clearance?.roleLabel || 'AUTHORIZED OPERATOR';
  const expUnix = Math.floor(magic.expiresAt / 1000);
  const magicOrigin = formatUrlOrigin(magic.url);
  const isLocalFallback = /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:|\/|$)/i.test(magic.url);
  const sourceLabel = SOURCE_LABELS[diag?.source] || diag?.source || 'Auto';
  const reachTag = isLocalFallback || (diag && !diag.reachable && diag.source !== 'env_explicit' && diag.source !== 'db_override')
    ? 'Unverified / Private'
    : 'Verified Online';

  const lines = [
    `> -# ${UPTIME_EMOJI} **Athena Prime Web Control Plane • Passwordless Auth**`,
    `> -# ${BULLET_EMOJI} **Operator:** ${formatUserLink(user, guild)} (\`${roleBadge}\`)`,
    `> -# ${BULLET_EMOJI} **Default Guild:** ${guildLabel}`,
    `> -# ${BULLET_EMOJI} **Endpoint:** \`${magicOrigin}\` (*${sourceLabel} • ${reachTag}*)`,
    `> -# ${BULLET_EMOJI} **Expires:** <t:${expUnix}:R> (**Single-Use Link**)`,
    ``,
    `> -# ${BULLET_EMOJI} **Manual Fallback Token** *(if pasting inside the web login modal)*:`,
    `> -# \`${magic.token}\``
  ];

  if (isLocalFallback || (diag && !diag.reachable)) {
    const mismatchHint = diag?.websubPortMismatch
      ? ` Detected port mismatch (\`WEBSUB_URL\` vs bound port \`${diag.boundPort}\`).`
      : '';
    lines.push(
      ``,
      `> -# ${WARN_EMOJI} **Connectivity Note:**${mismatchHint} If this page does not load, a Bot Owner can run \`!weblogin status\`, \`!weblogin tunnel\`, or \`!weblogin seturl <url>\` (or set \`DASHBOARD_BASE_URL\`).`
    );
  }

  lines.push(
    ``,
    `> -# ${WARN_EMOJI} **Security Advisory:** Never share or forward this URL/token — it grants authenticated web dashboard access matching your Discord clearance tier.`
  );

  const card = cv2.card(
    `${getRandomHeadingGlyph()} Athena Web Control Plane Login | ${TICK_EMOJI}`,
    lines.join('\n'),
    [],
    'Athena Prime Security Suite • Zero-Secret Magic Auth'
  );

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setLabel('Open Athena Web Dashboard')
      .setStyle(ButtonStyle.Link)
      .setURL(magic.url)
  );

  return {
    ...card,
    components: [...card.components, row.toJSON()]
  };
}

function buildDiagnosticsCard(diag) {
  const glyph = getRandomHeadingGlyph();
  const statusIcon = diag.reachable ? TICK_EMOJI : WARN_EMOJI;
  const sourceLabel = SOURCE_LABELS[diag.source] || diag.source;

  const probeLines = (diag.probeResults || []).map((p) => {
    const okLabel = p.ok ? `OK ${p.status} (${p.ms}ms)` : `FAIL (${p.error || 'timeout'})`;
    return `> -# ${BULLET_EMOJI} \`${p.source}\`: \`${p.url}\` -> **${okLabel}**`;
  });

  const envFlags = [
    `Bound=\`0.0.0.0:${diag.boundPort}\``,
    `SERVER_PORT=\`${process.env.SERVER_PORT || 'unset'}\``,
    `PORT=\`${process.env.PORT || 'unset'}\``,
    `WEBSUB_PORT=\`${process.env.WEBSUB_PORT || 'unset'}\``
  ].join(' • ');

  const lines = [
    `> -# ${UPTIME_EMOJI} **Web Control Plane Diagnostics**`,
    `> -# ${BULLET_EMOJI} **Active Base URL:** \`${diag.baseUrl}\``,
    `> -# ${BULLET_EMOJI} **Resolution Source:** \`${sourceLabel}\` (${diag.reachable ? 'Reachable' : 'Not Reachable Externally'})`,
    `> -# ${BULLET_EMOJI} **Ports:** ${envFlags}`,
    `> -# ${BULLET_EMOJI} **Listener State:** ${diag.listenError ? `Error: \`${diag.listenError}\`` : `Listening cleanly on port \`${diag.boundPort}\``}`,
    `> -# ${BULLET_EMOJI} **WEBSUB_URL:** \`${diag.websubUrl || 'unset'}\`${diag.websubPortMismatch ? ` *(Port mismatch with \`${diag.boundPort}\`!)*` : ''}`,
    `> -# ${BULLET_EMOJI} **Custom Override (DB / Env):** \`${diag.dbOverrideUrl || diag.envExplicitUrl || 'None'}\``,
    `> -# ${BULLET_EMOJI} **Cloudflare Tunnel:** ${diag.tunnelRunning && diag.tunnelUrl ? `Active (\`${diag.tunnelUrl}\`)` : (diag.tunnelError ? `Error (\`${diag.tunnelError.slice(0, 100)}\`)` : 'Inactive')}`
  ];

  if (probeLines.length > 0) {
    lines.push('', `**Self-Probe Results:**`, ...probeLines);
  }

  lines.push(
    '',
    `> -# ${BULLET_EMOJI} **Owner Commands:** \`!weblogin tunnel\`, \`!weblogin seturl <https://...>\`, \`!weblogin seturl reset\``
  );

  return cv2.card(
    `${glyph} Web Dashboard Status | ${statusIcon}`,
    lines.join('\n'),
    [],
    'Athena Prime Web Control Plane • Connectivity Diagnostics'
  );
}

export const commands = [
  {
    name: 'weblogin',
    aliases: ['webpanel', 'dashboardlogin', 'weblink', 'magiclink', 'weblog', 'panelauth'],
    description: 'Generate a single-use 5-minute passwordless login link or manage dashboard URL/tunnel diagnostics.',
    usage: 'weblogin [status | tunnel [restart|stop] | seturl <url|reset>]',
    category: 'security',
    options: [],

    async executePrefix(message, args = []) {
      const user = message.author;
      const guild = message.guild || null;
      const sub = String(args[0] || '').trim().toLowerCase();

      const clearance = await resolveCallerClearance(message.client, guild, user.id);
      if (!clearance) {
        return message.reply(cv2.danger(
          `Access Denied | ${WRONG_EMOJI}`,
          `${formatUserLink(user, guild)} Web Dashboard login is strictly limited by Athena Ownership Mode to **Server Owners**, **Extra Owners**, and **Bot Owners**.`
        )).catch(() => null);
      }

      if (sub === 'status' || sub === 'check' || sub === 'diag' || sub === 'diagnostics') {
        await message.channel.sendTyping().catch(() => null);
        const diag = await resolvePublicDashboardUrl({
          port: getEffectiveWebPort(),
          allowTunnel: false,
          force: true
        });
        return message.reply(buildDiagnosticsCard(diag)).catch(() => null);
      }

      if (sub === 'seturl' || sub === 'url') {
        if (!isBotOwnerSync(user.id)) {
          return message.reply(cv2.danger(
            `Bot Owner Only | ${WRONG_EMOJI}`,
            `${formatUserLink(user, guild)} Only a **Bot Owner** can modify the persistent Web Dashboard public URL override.`
          )).catch(() => null);
        }

        const rawTarget = String(args[1] || '').trim();
        if (!rawTarget) {
          return message.reply(cv2.warn(
            `Missing Dashboard URL | ${WARN_EMOJI}`,
            `Provide a valid \`http://\` or \`https://\` base URL, or \`reset\` to restore auto-detection.\n> -# ${BULLET_EMOJI} **Example:** \`!weblogin seturl https://dash.example.com\`\n> -# ${BULLET_EMOJI} **Reset:** \`!weblogin seturl reset\``
          )).catch(() => null);
        }

        if (rawTarget.toLowerCase() === 'reset' || rawTarget.toLowerCase() === 'clear' || rawTarget.toLowerCase() === 'auto') {
          db.setDashboardPublicUrlOverride(null, user.id);
          await message.channel.sendTyping().catch(() => null);
          const diag = await resolvePublicDashboardUrl({
            port: getEffectiveWebPort(),
            allowTunnel: process.env.WEBLOGIN_AUTO_TUNNEL !== '0',
            force: true
          });
          return message.reply(cv2.success(
            `Dashboard URL Override Cleared | ${TICK_EMOJI}`,
            `> -# ${BULLET_EMOJI} Cleared custom DB URL override by ${formatUserLink(user, guild)}.\n> -# ${BULLET_EMOJI} **Resolved Active URL:** \`${diag.baseUrl}\` (*${SOURCE_LABELS[diag.source] || diag.source}* • ${diag.reachable ? 'Reachable' : 'Unverified'})`
          )).catch(() => null);
        }

        const cleanUrl = normalizeHttpBaseUrl(rawTarget);
        if (!cleanUrl) {
          return message.reply(cv2.danger(
            `Invalid URL | ${WRONG_EMOJI}`,
            `\`${rawTarget}\` is not a valid \`http://\` or \`https://\` base URL.`
          )).catch(() => null);
        }

        await message.channel.sendTyping().catch(() => null);
        db.setDashboardPublicUrlOverride(cleanUrl, user.id);
        const probe = await probeAthenaHealth(cleanUrl, 3500);
        await resolvePublicDashboardUrl({ port: getEffectiveWebPort(), allowTunnel: false, force: true });

        const headingIcon = probe.ok ? TICK_EMOJI : WARN_EMOJI;
        const cardBuilder = probe.ok ? cv2.success : cv2.warn;
        return message.reply(cardBuilder(
          `Dashboard URL Saved | ${headingIcon}`,
          `> -# ${BULLET_EMOJI} **Configured URL:** \`${cleanUrl}\`\n` +
          `> -# ${BULLET_EMOJI} **Updated By:** ${formatUserLink(user, guild)}\n` +
          `> -# ${BULLET_EMOJI} **Live /health Check:** ${probe.ok ? `Reachable (${probe.status}, ${probe.ms}ms)` : `Unreachable (${probe.error || 'timeout'}) — make sure the port/proxy forwards to \`0.0.0.0:${getEffectiveWebPort()}\`.`}`
        )).catch(() => null);
      }

      if (sub === 'tunnel') {
        if (!isBotOwnerSync(user.id)) {
          return message.reply(cv2.danger(
            `Bot Owner Only | ${WRONG_EMOJI}`,
            `${formatUserLink(user, guild)} Only a **Bot Owner** can start, restart, or stop the Cloudflare Quick Tunnel.`
          )).catch(() => null);
        }

        const action = String(args[1] || 'start').trim().toLowerCase();
        if (action === 'stop' || action === 'off') {
          await stopCloudflareQuickTunnel();
          const diag = await resolvePublicDashboardUrl({ port: getEffectiveWebPort(), allowTunnel: false, force: true });
          return message.reply(cv2.success(
            `Cloudflare Quick Tunnel Stopped | ${TICK_EMOJI}`,
            `> -# ${BULLET_EMOJI} Stopped by ${formatUserLink(user, guild)}.\n> -# ${BULLET_EMOJI} **Active Base URL:** \`${diag.baseUrl}\``
          )).catch(() => null);
        }

        if (action === 'status') {
          const diag = getDashboardUrlDiagnostics();
          return message.reply(buildDiagnosticsCard(diag)).catch(() => null);
        }

        await message.channel.sendTyping().catch(() => null);
        try {
          const tunnelUrl = await startCloudflareQuickTunnel(getEffectiveWebPort(), { restart: action === 'restart' });
          const diag = getDashboardUrlDiagnostics();
          return message.reply(cv2.success(
            `Cloudflare Quick Tunnel Active | ${TICK_EMOJI}`,
            `> -# ${BULLET_EMOJI} **HTTPS Tunnel URL:** \`${tunnelUrl}\`\n` +
            `> -# ${BULLET_EMOJI} **Health Verification:** ${diag.reachable ? 'Verified Online' : (diag.tunnelError || 'Pending edge propagation')}\n` +
            `> -# ${BULLET_EMOJI} Run \`!weblogin\` or \`/weblogin\` now to generate your dashboard magic link.`
          )).catch(() => null);
        } catch (err) {
          return message.reply(cv2.danger(
            `Tunnel Startup Failed | ${WRONG_EMOJI}`,
            `Could not start Cloudflare Quick Tunnel:\n\`\`\`\n${String(err?.message || err).slice(0, 500)}\n\`\`\``
          )).catch(() => null);
        }
      }

      await message.channel.sendTyping().catch(() => null);
      const diag = await resolvePublicDashboardUrl({
        port: getEffectiveWebPort(),
        allowTunnel: process.env.WEBLOGIN_AUTO_TUNNEL !== '0'
      });

      const magic = createMagicLoginToken(user.id, guild?.id || null);
      const dmPayload = buildPrivateMagicCard(user, guild, magic, clearance, diag);

      try {
        await user.send(dmPayload);
        return message.reply(cv2.success(
          `Web Dashboard Magic Link Sent | ${TICK_EMOJI}`,
          `> -# ${UPTIME_EMOJI} Dispatched a single-use login link privately to ${formatUserLink(user, guild)}'s **Direct Messages**.\n` +
          `> -# ${BULLET_EMOJI} **Endpoint:** \`${formatUrlOrigin(magic.url)}\`\n` +
          `> -# ${BULLET_EMOJI} **Clearance:** \`${clearance.roleLabel}\`\n` +
          `> -# ${BULLET_EMOJI} **Expires:** <t:${Math.floor(magic.expiresAt / 1000)}:R>\n\n` +
          `> -# ${WARN_EMOJI} *Never forward your DM link to anyone. Use \`/weblogin\` if you prefer an in-channel private message.*`
        )).catch(() => null);
      } catch {
        return message.reply(cv2.warn(
          `Direct Messages Closed | ${WARN_EMOJI}`,
          `${formatUserLink(user, guild)} could not receive a private DM from Athena Prime.\n\n` +
          `> -# ${BULLET_EMOJI} Enable **Direct Messages** for this server in Privacy Settings, **OR** run \`/weblogin\` directly in this channel to receive an **ephemeral** login button visible only to you.`
        )).catch(() => null);
      }
    },

    async executeSlash(interaction) {
      const user = interaction.user;
      const guild = interaction.guild || null;

      await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => null);

      const clearance = await resolveCallerClearance(interaction.client, guild, user.id);
      if (!clearance) {
        return interaction.editReply(cv2.danger(
          `Access Denied | ${WRONG_EMOJI}`,
          `${formatUserLink(user, guild)} Web Dashboard login is strictly limited by Athena Ownership Mode to **Server Owners**, **Extra Owners**, and **Bot Owners**.`
        )).catch(() => null);
      }

      const diag = await resolvePublicDashboardUrl({
        port: getEffectiveWebPort(),
        allowTunnel: process.env.WEBLOGIN_AUTO_TUNNEL !== '0'
      });

      const magic = createMagicLoginToken(user.id, guild?.id || null);
      const privatePayload = buildPrivateMagicCard(user, guild, magic, clearance, diag);

      return interaction.editReply(privatePayload).catch(() => null);
    }
  }
];
