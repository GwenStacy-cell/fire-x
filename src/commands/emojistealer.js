import { ActionRowBuilder, StringSelectMenuBuilder, StringSelectMenuOptionBuilder, PermissionFlagsBits, MessageFlags } from 'discord.js';
import cv2 from '../cv2.js';
import { isBotOwnerSync } from '../utils/helpers.js';

export async function handleEmojiStealerInteraction(interaction) {
  if (!interaction.isStringSelectMenu() || interaction.customId !== 'emojistealer_select') return false;
  const sourceGuild = interaction.guild;
  if (!sourceGuild) return true;
  const isBotOwner = isBotOwnerSync(interaction.user.id);
  if (!isBotOwner && sourceGuild.ownerId !== interaction.user.id) {
    await interaction.reply({ content: '-# <a:04_cross_circle:1565665644806934639> Only the **Bot Owner** or **Server Owner** can use the Emoji Stealer.', flags: MessageFlags.Ephemeral });
    return true;
  }
  const targetGuildId = interaction.values?.[0];
  const targetGuild = interaction.client.guilds.cache.get(targetGuildId);
  if (!targetGuild) {
    await interaction.reply({ content: '-# <a:04_cross_circle:1565665644806934639> Target server is no longer accessible.', flags: MessageFlags.Ephemeral });
    return true;
  }
  if (!isBotOwner && targetGuild.ownerId !== interaction.user.id) {
    await interaction.reply({ content: '-# <a:04_cross_circle:1565665644806934639> You must also own the target server.', flags: MessageFlags.Ephemeral });
    return true;
  }
  const me = targetGuild.members.me || await targetGuild.members.fetchMe().catch(() => null);
  if (!me?.permissions?.has?.(PermissionFlagsBits.ManageGuildExpressions)) {
    await interaction.reply({ content: `-# <a:04_cross_circle:1565665644806934639> I lack **Manage Expressions** permission in **${targetGuild.name}**.`, flags: MessageFlags.Ephemeral });
    return true;
  }

  await interaction.deferUpdate().catch(() => null);
  await sourceGuild.emojis.fetch().catch(() => null);
  await targetGuild.emojis.fetch().catch(() => null);
  const srcEmojis = Array.from(sourceGuild.emojis.cache.values());
  const existingNames = new Set(targetGuild.emojis.cache.map((e) => e.name.toLowerCase()));
  let copied = 0;
  let skipped = 0;
  let failed = 0;

  for (const em of srcEmojis) {
    if (!em?.url || existingNames.has(em.name.toLowerCase())) {
      skipped++;
      continue;
    }
    try {
      await targetGuild.emojis.create({
        attachment: em.url,
        name: em.name,
        reason: `Copied from ${sourceGuild.name} by ${interaction.user.tag}`
      });
      existingNames.add(em.name.toLowerCase());
      copied++;
      await new Promise((r) => setTimeout(r, 350));
    } catch (err) {
      failed++;
      if (err?.code === 30008) break;
    }
  }

  await interaction.editReply(cv2.success(
    'Emoji Transfer Complete | <a:03_tick_circle:1565665642084827206>',
    `Transferred emojis from **${sourceGuild.name}** → **${targetGuild.name}**.\n\n` +
    `<a:target_blink:1565667466984554588> **Copied:** \`${copied}\`\n` +
    `<a:target_blink:1565667466984554588> **Skipped (Duplicates):** \`${skipped}\`\n` +
    `<a:target_blink:1565667466984554588> **Failed / Slot Limit:** \`${failed}\``
  )).catch(() => null);
  return true;
}

export const commands = [{
  name: 'emojistealer',
  aliases: ['stealallemojis', 'copyemojis', 'copyserveremojis'],
  slashHidden: true,
  description: 'Steal emojis from this server and copy them to another (Strictly for owners)',
  async executePrefix(message) {
    const isBotOwner = isBotOwnerSync(message.author.id);
    const isServerOwner = message.author.id === message.guild.ownerId;

    if (!isBotOwner && !isServerOwner) {
      await message.reply(cv2.danger('Access Denied', 'Only the Bot Owner or the Server Owner can use the Emoji Stealer.'));
      return;
    }

    if (message.guild.emojis.cache.size === 0) {
      await message.guild.emojis.fetch().catch(() => null);
    }
    const emojis = message.guild.emojis.cache;
    if (emojis.size === 0) {
      await message.reply(cv2.warn('No Emojis', 'There are no emojis in this server to steal.'));
      return;
    }

    const targetServers = [];
    for (const guild of message.client.guilds.cache.values()) {
      if (guild.id === message.guild.id) continue;
      if (isBotOwner || guild.ownerId === message.author.id) {
        targetServers.push(guild);
      }
    }

    if (targetServers.length === 0) {
      await message.reply(cv2.warn('No Target Servers', 'I am not in any other servers where you are the owner.'));
      return;
    }

    const options = targetServers.slice(0, 25).map(guild => {
      return new StringSelectMenuOptionBuilder()
        .setLabel((guild.name || 'Unknown Server').slice(0, 100))
        .setDescription(`ID: ${guild.id}`)
        .setValue(guild.id);
    });

    const selectMenu = new StringSelectMenuBuilder()
      .setCustomId('emojistealer_select')
      .setPlaceholder('Select Target Server (Group 1)')
      .addOptions(options);

    const row = new ActionRowBuilder().addComponents(selectMenu);

    const uiReply = cv2.info(
      'Emoji Stealer (All Emojis)',
      `Found **${emojis.size}** emojis in this server.\n\nSelect a target server below to copy all of them:`
    );
    if (uiReply.components && uiReply.components[0] && uiReply.components[0].type === 17) {
      uiReply.components[0].components.push(row.toJSON());
    } else {
      uiReply.components.push(row);
    }

    await message.reply(uiReply);
  }
}];
