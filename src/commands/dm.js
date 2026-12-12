import { getRandomHeadingGlyph, BULLET_EMOJI, TICK_EMOJI, WRONG_EMOJI, WARN_EMOJI, UPTIME_EMOJI, NINJA_BULLET, NINJA_BULLET_RTL } from '../utils/emojis.js';
import { 
  PermissionFlagsBits, 
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  MessageFlags 
} from 'discord.js';
import cv2 from '../cv2.js';
import db from '../database.js';
import { areServerDmsEnabled, isExtraOwnerOrHigher, formatUserLink } from '../utils/helpers.js';

/**
 * Builds the interactive Server DM Notification Matrix panel (Components V2)
 */
export function buildDmStatusPanel(guild, isEnabled) {
  const glyph = getRandomHeadingGlyph();
  const ON = '<:on:1533844867191406672>';
  const OFF = '<:off:1533844858983157851>';
  const statusEmoji = isEnabled ? ON : OFF;
  const statusText = isEnabled ? 'ACTIVE (Mention DMs Enabled)' : 'DISABLED (Mention DMs Blocked)';
  const statusBadge = isEnabled ? TICK_EMOJI : WRONG_EMOJI;

  const headingContent = Math.random() < 0.35 
    ? `# ${NINJA_BULLET} Athena Mention DM Notifications ${NINJA_BULLET_RTL} | ${statusBadge}`
    : `# ${glyph} Athena Mention DM Notifications | ${statusBadge}`;

  const container = {
    type: 17,
    accent_color: isEnabled ? 0x00FF88 : 0xFF2A4B,
    components: [
      {
        type: 10,
        content: headingContent
      },
      {
        type: 10,
        content: `Manage whether Athena dispatches automated direct message (DM) ping alerts to members of **${guild.name}** whenever they are tagged or mentioned in server chat channels.`
      },
      {
        type: 14,
        divider: true
      },
      {
        type: 10,
        content: `### Configuration Status:\n` +
          `> ${BULLET_EMOJI} **Operational State:** ${statusEmoji} \`${statusText}\`\n` +
          `> ${BULLET_EMOJI} **Mention & Tag DM Alerts:** \`${isEnabled ? 'DISPATCHING (Members receive DM pings when tagged)' : 'MUTED / BLOCKED (No DM alerts dispatched on tag)'}\`\n` +
          `> ${BULLET_EMOJI} **Official Moderation Notices (Warns, Timeouts, Bans):** \`ACTIVE & PROTECTED (Unaffected)\`\n` +
          `> ${BULLET_EMOJI} **Security & Antinuke Strikes:** \`ACTIVE & PROTECTED\`\n` +
          `> ${BULLET_EMOJI} **Personal Mutes & Unblock:** Members can view or unblock muted server alerts via \`!pingalerts\` or \`!unblockpings\``
      },
      {
        type: 14,
        divider: true
      },
      {
        type: 1,
        components: [
          {
            type: 2,
            style: isEnabled ? ButtonStyle.Danger : ButtonStyle.Success,
            label: isEnabled ? 'Turn Off Mention DMs' : 'Re-Enable Mention DMs',
            custom_id: 'dm_toggle',
            emoji: { id: isEnabled ? '1533844858983157851' : '1533844867191406672' }
          }
        ]
      },
      {
        type: 14,
        divider: true
      },
      {
        type: 10,
        content: `-# **Athena Bulletproof Defense Matrix • V1.0.0**`
      }
    ]
  };

  return {
    components: [container],
    flags: MessageFlags.IsComponentsV2
  };
}

/**
 * Builds the confirmation card for enabling or disabling mention DMs
 */
export function buildDmToggleResponse(guild, enable) {
  const glyph = getRandomHeadingGlyph();
  const badge = enable ? TICK_EMOJI : TICK_EMOJI;

  const content = enable
    ? `Athena tag and mention direct message (DM) notifications for **${guild.name}** have been **re-enabled**.\n\n` +
      `> ${BULLET_EMOJI} **Mention Alerts:** Members will receive Athena DM notifications when tagged in server channels.\n` +
      `> ${BULLET_EMOJI} **Moderation Notices:** Warns, timeouts, kicks, and bans remain active and protected.\n\n` +
      `-# To turn off mention DM notifications at any time, run \`!dm off\` or \`/dm action:disable\`.`
    : `Athena tag and mention direct message (DM) notifications for **${guild.name}** have been **turned off**.\n\n` +
      `> ${BULLET_EMOJI} **Mention Alerts:** Athena will no longer DM members when they are tagged in server channels.\n` +
      `> ${BULLET_EMOJI} **Moderation Notices:** Official moderation notices (warns, timeouts, kicks, and bans) remain active and protected.\n\n` +
      `-# To re-enable mention DM notifications at any time, run \`!dm on\` or \`/dm action:enable\`.`;

  const headingContent = Math.random() < 0.35
    ? `# ${NINJA_BULLET} Mention DMs ${enable ? 'Enabled' : 'Disabled'} ${NINJA_BULLET_RTL} | ${badge}`
    : `# ${glyph} Mention DMs ${enable ? 'Enabled' : 'Disabled'} | ${badge}`;

  const container = {
    type: 17,
    accent_color: enable ? 0x00FF88 : 0xFF2A4B,
    components: [
      {
        type: 10,
        content: headingContent
      },
      {
        type: 10,
        content: content
      },
      {
        type: 14,
        divider: true
      },
      {
        type: 10,
        content: `-# **Athena Bulletproof Defense Matrix • V1.0.0**`
      }
    ]
  };

  return {
    components: [container],
    flags: MessageFlags.IsComponentsV2
  };
}

export const commands = [
  {
    name: 'dm',
    description: 'Turn off or re-enable Athena DM notifications when users are tagged in chat.',
    category: 'security',
    aliases: ['dms', 'toggledm', 'serverdm', 'dmnotifs', 'dmnotifications', 'pingnotif', 'tagnotif', 'pingdm'],
    permissions: [PermissionFlagsBits.ManageGuild],
    options: [
      {
        name: 'action',
        description: 'Action to perform: disable, enable, or view status',
        type: 3,
        required: false,
        choices: [
          { name: 'Turn Off Mention DMs (disable)', value: 'disable' },
          { name: 'Re-Enable Mention DMs (enable)', value: 'enable' },
          { name: 'View Status (panel)', value: 'status' }
        ]
      }
    ],

    async executePrefix(message, args) {
      const guild = message.guild;
      if (!guild) return;

      const sub = (args[0] || '').toLowerCase();

      if (sub === 'off' || sub === 'disable' || sub === 'mute' || sub === 'stop') {
        db.setTagDmEnabled(guild.id, false);
        const res = buildDmToggleResponse(guild, false);
        return message.channel.send(res);
      }

      if (sub === 'on' || sub === 'enable' || sub === 'unmute' || sub === 'start') {
        db.setTagDmEnabled(guild.id, true);
        const res = buildDmToggleResponse(guild, true);
        return message.channel.send(res);
      }

      // Default: Status panel with 1-click button
      const isEnabled = areServerDmsEnabled(guild.id);
      const panel = buildDmStatusPanel(guild, isEnabled);
      return message.channel.send(panel);
    },

    async executeSlash(interaction) {
      const guild = interaction.guild;
      if (!guild) return;

      const action = interaction.options.getString('action');

      if (action === 'disable' || action === 'off') {
        db.setTagDmEnabled(guild.id, false);
        const res = buildDmToggleResponse(guild, false);
        return interaction.reply(res);
      }

      if (action === 'enable' || action === 'on') {
        db.setTagDmEnabled(guild.id, true);
        const res = buildDmToggleResponse(guild, true);
        return interaction.reply(res);
      }

      // Default: Status panel
      const isEnabled = areServerDmsEnabled(guild.id);
      const panel = buildDmStatusPanel(guild, isEnabled);
      return interaction.reply(panel);
    }
  },
  {
    name: 'pingalerts',
    description: 'View or unblock servers where you muted Athena mention DM ping alerts.',
    category: 'utility',
    aliases: ['unblockpings', 'unblockping', 'unblockdm', 'dmunblock', 'pingblocks', 'mutedservers', 'mypings'],
    permissions: [],
    options: [
      {
        name: 'action',
        description: 'View blocked servers, unblock a server, or unblock all',
        type: 3,
        required: false,
        choices: [
          { name: 'View Muted Servers', value: 'list' },
          { name: 'Unblock Current or Target Server', value: 'unblock' },
          { name: 'Unblock All Servers', value: 'unblock_all' },
          { name: 'Block Current or Target Server', value: 'block' }
        ]
      },
      {
        name: 'server_id',
        description: 'Target Server ID (optional; defaults to current server)',
        type: 3,
        required: false
      }
    ],

    async executePrefix(message, args) {
      const userId = message.author.id;
      const guild = message.guild || null;
      const prefix = guild ? (db.getGuildConfig(guild.id)?.prefix || '!') : '!';
      const rawPrefix = message.content?.trim() || '';
      const invoked = rawPrefix.startsWith(prefix)
        ? rawPrefix.slice(prefix.length).trim().split(/\s+/)[0]?.toLowerCase()
        : rawPrefix.replace(/^!/, '').trim().split(/\s+/)[0]?.toLowerCase();

      const arg0 = String(args[0] || '').toLowerCase().trim();
      const arg1 = String(args[1] || '').trim();
      const isUnblockAlias = ['unblockpings', 'unblockping', 'unblockdm', 'dmunblock'].includes(invoked);

      if (arg0 === 'all' || (arg0 === 'unblock' && arg1.toLowerCase() === 'all') || arg0 === 'clear' || arg0 === 'unblockall') {
        const cleared = db.clearPingAlertBlocks(userId);
        return message.reply(buildPingAlertsPanel(message.client, userId, guild, {
          notice: cleared > 0
            ? `Unblocked **${cleared}** server${cleared === 1 ? '' : 's'}. You will receive mention DM alerts again.`
            : 'You had no blocked servers.'
        }));
      }

      if (arg0 === 'unblock' || (isUnblockAlias && (!arg0 || /^\d{17,20}$/.test(arg0) || arg0 === 'this'))) {
        const candidateId = /^\d{17,20}$/.test(arg1) ? arg1 : (/^\d{17,20}$/.test(arg0) ? arg0 : guild?.id);
        if (!candidateId) {
          return message.reply(buildPingAlertsPanel(message.client, userId, guild));
        }
        const removed = db.removePingAlertBlock(userId, candidateId);
        const targetName = message.client.guilds?.cache?.get(candidateId)?.name || `Server \`${candidateId}\``;
        return message.reply(buildPingAlertsPanel(message.client, userId, guild, {
          notice: removed
            ? `Unblocked DM ping alerts for **${targetName}** (\`${candidateId}\`).`
            : `**${targetName}** (\`${candidateId}\`) was not in your blocked list.`
        }));
      }

      if (arg0 === 'block' || arg0 === 'mute') {
        const candidateId = /^\d{17,20}$/.test(arg1) ? arg1 : guild?.id;
        if (!candidateId) {
          return message.reply(cv2.warn(`Server Required | ${WARN_EMOJI}`, `Run \`${prefix}pingalerts block <serverId>\` in DMs or inside the server you want to mute.`));
        }
        const added = db.addPingAlertBlock(userId, candidateId);
        const targetName = message.client.guilds?.cache?.get(candidateId)?.name || `Server \`${candidateId}\``;
        return message.reply(buildPingAlertsPanel(message.client, userId, guild, {
          notice: added
            ? `Muted DM ping alerts for **${targetName}** (\`${candidateId}\`).`
            : `**${targetName}** (\`${candidateId}\`) is already muted.`
        }));
      }

      return message.reply(buildPingAlertsPanel(message.client, userId, guild));
    },

    async executeSlash(interaction) {
      const userId = interaction.user.id;
      const guild = interaction.guild || null;
      const action = interaction.options.getString('action') || 'list';
      const serverIdArg = interaction.options.getString('server_id')?.trim();
      const targetId = (serverIdArg && /^\d{17,20}$/.test(serverIdArg)) ? serverIdArg : guild?.id;

      let notice = null;
      if (action === 'unblock_all') {
        const cleared = db.clearPingAlertBlocks(userId);
        notice = cleared > 0
          ? `Unblocked **${cleared}** server${cleared === 1 ? '' : 's'}. You will receive mention DM alerts again.`
          : 'You had no blocked servers.';
      } else if (action === 'unblock') {
        if (!targetId) {
          return interaction.reply({
            ...buildPingAlertsPanel(interaction.client, userId, guild, { notice: 'Provide a `server_id` when running from DMs, or pick from the menu below.' }),
            flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
          });
        }
        const removed = db.removePingAlertBlock(userId, targetId);
        const targetName = interaction.client.guilds?.cache?.get(targetId)?.name || `Server \`${targetId}\``;
        notice = removed
          ? `Unblocked DM ping alerts for **${targetName}** (\`${targetId}\`).`
          : `**${targetName}** (\`${targetId}\`) was not in your blocked list.`;
      } else if (action === 'block') {
        if (!targetId) {
          return interaction.reply({
            ...cv2.warn(`Server Required | ${WARN_EMOJI}`, 'Specify `server_id` when blocking from DMs, or run inside the target server.'),
            flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
          });
        }
        const added = db.addPingAlertBlock(userId, targetId);
        const targetName = interaction.client.guilds?.cache?.get(targetId)?.name || `Server \`${targetId}\``;
        notice = added
          ? `Muted DM ping alerts for **${targetName}** (\`${targetId}\`).`
          : `**${targetName}** (\`${targetId}\`) is already muted.`;
      }

      return interaction.reply({
        ...buildPingAlertsPanel(interaction.client, userId, guild, { notice }),
        flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
      });
    }
  }
];

/**
 * Builds the personal Ping Alert Blocks / Unblock Manager CV2 card for a user.
 */
export function buildPingAlertsPanel(client, userId, guild = null, { notice = null } = {}) {
  const blocked = [...(db.getPingAlertBlocks(userId) || [])];
  const cachedUser = client?.users?.cache?.get(userId);
  const userLink = formatUserLink(cachedUser || { id: userId, username: 'Member' }, guild);
  const currentGuildBlocked = Boolean(guild && blocked.includes(guild.id));

  const lines = blocked.slice(0, 15).map((gid) => {
    const gName = client?.guilds?.cache?.get(gid)?.name || 'Unknown Server';
    return `> ${BULLET_EMOJI} **${gName}** (\`${gid}\`)`;
  });
  if (blocked.length > 15) {
    lines.push(`> -# *+${blocked.length - 15} more muted server(s)*`);
  }

  const desc =
    (notice ? `> ${TICK_EMOJI} **${notice}**\n\n` : '') +
    `-# ${UPTIME_EMOJI} Personal mention DM notification settings for ${userLink}.\n\n` +
    (blocked.length > 0
      ? `**Muted Servers (${blocked.length}):**\n${lines.join('\n')}\n\n`
      : `> ${TICK_EMOJI} You currently have **0** muted servers — all server mention DMs are active.\n\n`) +
    `-# **Commands:** \`!unblockpings [serverId|all]\` · \`!pingalerts unblock <serverId|all>\` · \`/pingalerts\``;

  const containerComponents = [
    {
      type: 10,
      content: `# ${getRandomHeadingGlyph()} Personal DM Ping Alerts | ${TICK_EMOJI}\n${desc}`
    }
  ];

  const rows = [];
  if (blocked.length > 0) {
    const options = blocked.slice(0, 25).map((gid) => ({
      label: (client?.guilds?.cache?.get(gid)?.name || `Server ${gid}`).slice(0, 90),
      description: `Click to unblock DM alerts from ${gid}`,
      value: String(gid)
    }));
    rows.push(
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(`pingalerts_select_${userId}`)
          .setPlaceholder('Select a muted server to unblock...')
          .addOptions(options)
      ).toJSON()
    );
  }

  const buttons = [];
  if (guild) {
    buttons.push(
      new ButtonBuilder()
        .setCustomId(`pingalerts_${currentGuildBlocked ? 'unblockhere' : 'blockhere'}_${userId}`)
        .setLabel(currentGuildBlocked ? 'Unblock This Server' : 'Mute This Server')
        .setStyle(currentGuildBlocked ? ButtonStyle.Success : ButtonStyle.Secondary)
    );
  }
  if (blocked.length > 0) {
    buttons.push(
      new ButtonBuilder()
        .setCustomId(`pingalerts_unblockall_${userId}`)
        .setLabel(`Unblock All (${blocked.length})`)
        .setStyle(ButtonStyle.Danger)
    );
  }

  if (rows.length > 0 || buttons.length > 0) {
    containerComponents.push({ type: 14, divider: true });
    for (const r of rows) containerComponents.push(r);
    if (buttons.length > 0) {
      containerComponents.push(new ActionRowBuilder().addComponents(...buttons).toJSON());
    }
  }

  containerComponents.push({ type: 14, divider: true });
  containerComponents.push({ type: 10, content: '-# **Athena Prime Notification · Personal Block Manager**' });

  return cv2.sanitizeCV2Payload({
    components: [{ type: 17, components: containerComponents }],
    flags: MessageFlags.IsComponentsV2
  });
}

/**
 * Handles interactive buttons and menus for !pingalerts / !unblockpings panels.
 */
export async function handlePingAlertsInteraction(interaction) {
  const customId = interaction.customId || '';
  if (!customId.startsWith('pingalerts_')) return false;

  const ownerMatch = customId.match(/_(\d{15,22})$/);
  const panelUserId = ownerMatch ? ownerMatch[1] : interaction.user.id;
  if (panelUserId !== interaction.user.id) {
    return interaction.reply({
      content: `-# ${WRONG_EMOJI} Run \`!pingalerts\` yourself to manage your own muted servers.`,
      flags: MessageFlags.Ephemeral
    }).catch(() => null);
  }

  let notice = null;
  if (interaction.isStringSelectMenu() && customId.startsWith('pingalerts_select_')) {
    const gid = interaction.values?.[0];
    if (gid) {
      const removed = db.removePingAlertBlock(interaction.user.id, gid);
      const gName = interaction.client.guilds?.cache?.get(gid)?.name || `Server \`${gid}\``;
      notice = removed
        ? `Unblocked DM ping alerts for **${gName}** (\`${gid}\`).`
        : `**${gName}** is already unblocked.`;
    }
  } else if (interaction.isButton() && customId.startsWith('pingalerts_unblockall_')) {
    const cleared = db.clearPingAlertBlocks(interaction.user.id);
    notice = cleared > 0
      ? `Unblocked **${cleared}** server${cleared === 1 ? '' : 's'}. You will receive mention DM alerts again.`
      : 'No muted servers to unblock.';
  } else if (interaction.isButton() && customId.startsWith('pingalerts_unblockhere_') && interaction.guild) {
    db.removePingAlertBlock(interaction.user.id, interaction.guild.id);
    notice = `Unblocked DM ping alerts for **${interaction.guild.name}**.`;
  } else if (interaction.isButton() && customId.startsWith('pingalerts_blockhere_') && interaction.guild) {
    db.addPingAlertBlock(interaction.user.id, interaction.guild.id);
    notice = `Muted DM ping alerts for **${interaction.guild.name}**.`;
  }

  const panel = buildPingAlertsPanel(interaction.client, interaction.user.id, interaction.guild || null, { notice });
  return interaction.update(panel).catch(async () => {
    if (!interaction.replied && !interaction.deferred) {
      await interaction.reply({ ...panel, flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral }).catch(() => null);
    }
  });
}

/**
 * Handles interactive button clicks for dm_* buttons
 */
export async function handleDmInteraction(interaction) {
  const guild = interaction.guild;
  if (!guild) return;

  // Permission check
  const member = interaction.member;
  if (!isExtraOwnerOrHigher(interaction.user.id, guild) && !member?.permissions?.has(PermissionFlagsBits.ManageGuild) && !member?.permissions?.has(PermissionFlagsBits.Administrator)) {
    return interaction.reply({
      ...cv2.asEphemeral(cv2.danger('Unauthorized', 'You need **Extra Owner** or Administrator clearance to toggle server DM parameters.')),
      flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
    });
  }

  const customId = interaction.customId;

  if (customId === 'dm_toggle') {
    const currentState = areServerDmsEnabled(guild.id);
    const newState = !currentState;
    db.setTagDmEnabled(guild.id, newState);
    const panel = buildDmStatusPanel(guild, newState);
    return interaction.update(panel);
  }
}

export default commands;
