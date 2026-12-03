import { PermissionFlagsBits } from 'discord.js';
import db from '../database.js';
import cv2 from '../cv2.js';
import { BULLET_EMOJI } from '../utils/emojis.js';
import { formatUserLink, isBotOwnerSync, resolveGuildTargetUser } from '../utils/helpers.js';

const REMOVE_SUBS = new Set(['remove', 'rem', 'rm', 'del', 'delete', 'unset', 'off', 'disable']);
const LIST_SUBS = new Set(['list', 'ls', 'view', 'status']);

async function unrestrictTargetIfMutedInVc(guild, targetId) {
  const member = guild.members?.cache?.get?.(targetId)
    || await guild.members?.fetch?.(targetId).catch(() => null);
  if (!member?.voice?.channelId) return false;
  let cleared = false;
  if (member.voice.serverMute) {
    await member.voice.setMute(false, 'Athena VcProtect: Cleared active server-mute on protection enable').catch(() => null);
    cleared = true;
  }
  if (member.voice.serverDeaf) {
    await member.voice.setDeaf(false, 'Athena VcProtect: Cleared active server-deafen on protection enable').catch(() => null);
    cleared = true;
  }
  return cleared;
}

export const commands = [
  {
    name: 'vcprotect',
    aliases: ['protectvc', 'antimute', 'antideafen', 'vcshield'],
    description: 'Manage mute/deafen protection for users (Server Owner & Bot Owner only).',
    category: 'admin',
    permissions: [PermissionFlagsBits.Administrator],
    options: [
      {
        name: 'add',
        description: 'Add a user to the mute/deafen protection list.',
        type: 1,
        options: [
          { name: 'user', description: 'The user to protect', type: 6, required: true }
        ]
      },
      {
        name: 'remove',
        description: 'Remove a user from the mute/deafen protection list.',
        type: 1,
        options: [
          { name: 'user', description: 'The user to unprotect', type: 6, required: true }
        ]
      },
      {
        name: 'list',
        description: 'List all mute/deafen-protected users.',
        type: 1
      }
    ],
    async executeSlash(interaction) {
      if (interaction.user.id !== interaction.guild.ownerId && !isBotOwnerSync(interaction.user.id)) {
        return interaction.reply(cv2.danger('Access Denied', `${BULLET_EMOJI} Only the **Server Owner** and **Bot Owner** can use the mute/deafen protection command.`));
      }

      const subCommand = interaction.options.getSubcommand();

      if (subCommand === 'add') {
        const target = interaction.options.getUser('user');
        if (target.bot) return interaction.reply(cv2.warn('Invalid Target', `${BULLET_EMOJI} You cannot mute/deafen-protect bots.`));

        const added = db.addVcProtectedUser(interaction.guild.id, target.id);
        const clearedNow = await unrestrictTargetIfMutedInVc(interaction.guild, target.id);
        const userLink = formatUserLink(target, interaction.guild);
        if (added) {
          return interaction.reply(cv2.success(
            'Mute/Deafen Protection Enabled',
            `${BULLET_EMOJI} ${userLink} is now protected against unauthorized server-mutes & server-deafens.${clearedNow ? `\n${BULLET_EMOJI} Active server-mute/deafen in VC was cleared immediately.` : ''}\n${BULLET_EMOJI} For VC drag/move protection, also add them via \`/moveprotect\`.`
          ));
        }
        return interaction.reply(cv2.warn(
          'Already Protected',
          `${BULLET_EMOJI} ${userLink} is already on the mute/deafen protection list.${clearedNow ? `\n${BULLET_EMOJI} Active server-mute/deafen in VC was cleared.` : ''}`
        ));
      }

      if (subCommand === 'remove') {
        const target = interaction.options.getUser('user');
        const removed = db.removeVcProtectedUser(interaction.guild.id, target.id);
        const userLink = formatUserLink(target, interaction.guild);
        if (removed) {
          return interaction.reply(cv2.success('Mute/Deafen Protection Disabled', `${BULLET_EMOJI} ${userLink} has been removed from the mute/deafen protection list.`));
        }
        return interaction.reply(cv2.warn('Not Protected', `${BULLET_EMOJI} ${userLink} is not on the mute/deafen protection list.`));
      }

      if (subCommand === 'list') {
        const protectedIds = db.getVcProtectedUsers(interaction.guild.id);
        if (!protectedIds || protectedIds.length === 0) {
          return interaction.reply(cv2.info('Mute/Deafen Protection List', `${BULLET_EMOJI} No users are currently protected.`));
        }

        const userList = protectedIds.map(id => `${BULLET_EMOJI} ${formatUserLink(id, interaction.guild)} (\`${id}\`)`).join('\n');
        return interaction.reply(cv2.info(`Mute/Deafen Protected Users (${protectedIds.length})`, userList));
      }
    },
    async executePrefix(message, args) {
      if (message.author.id !== message.guild.ownerId && !isBotOwnerSync(message.author.id)) {
        return message.reply(cv2.danger('Access Denied', `${BULLET_EMOJI} Only the **Server Owner** and **Bot Owner** can use the mute/deafen protection command.`));
      }

      const rawFirst = args[0]?.toLowerCase();

      if (!rawFirst || LIST_SUBS.has(rawFirst)) {
        const protectedIds = db.getVcProtectedUsers(message.guild.id);
        if (!protectedIds || protectedIds.length === 0) {
          return message.reply(cv2.info(
            'Mute/Deafen Protection List',
            `${BULLET_EMOJI} No users are currently protected.\n${BULLET_EMOJI} Usage: \`!vcprotect add <@user|ID>\` · \`!vcprotect remove <@user|ID>\``
          ));
        }
        const userList = protectedIds.map(id => `${BULLET_EMOJI} ${formatUserLink(id, message.guild)} (\`${id}\`)`).join('\n');
        return message.reply(cv2.info(`Mute/Deafen Protected Users (${protectedIds.length})`, userList));
      }

      const isExplicitAdd = rawFirst === 'add';
      const isExplicitRemove = REMOVE_SUBS.has(rawFirst);

      // Support shorthand `!vcprotect <@user|ID>` as `add`
      const shorthandTarget = (!isExplicitAdd && !isExplicitRemove)
        ? await resolveGuildTargetUser(message, args[0])
        : null;

      if (isExplicitAdd || shorthandTarget) {
        const target = shorthandTarget || await resolveGuildTargetUser(message, args[1]);
        if (!target) {
          return message.reply(cv2.warn('Missing Target User', `${BULLET_EMOJI} Mention a user, pass their ID, or reply to them: \`!vcprotect add <@user|ID>\``));
        }
        if (target.bot) {
          return message.reply(cv2.warn('Invalid Target', `${BULLET_EMOJI} You cannot mute/deafen-protect bots.`));
        }

        const added = db.addVcProtectedUser(message.guild.id, target.id);
        const clearedNow = await unrestrictTargetIfMutedInVc(message.guild, target.id);
        const userLink = formatUserLink(target, message.guild);
        if (added) {
          return message.reply(cv2.success(
            'Mute/Deafen Protection Enabled',
            `${BULLET_EMOJI} ${userLink} is now protected against unauthorized server-mutes & server-deafens.${clearedNow ? `\n${BULLET_EMOJI} Active server-mute/deafen in VC was cleared immediately.` : ''}\n${BULLET_EMOJI} Use \`!moveprotect add\` if you also want VC move/drag protection.`
          ));
        }
        return message.reply(cv2.warn(
          'Already Protected',
          `${BULLET_EMOJI} ${userLink} is already on the mute/deafen protection list.${clearedNow ? `\n${BULLET_EMOJI} Active server-mute/deafen in VC was cleared.` : ''}`
        ));
      }

      if (isExplicitRemove) {
        const target = await resolveGuildTargetUser(message, args[1]);
        if (!target) {
          return message.reply(cv2.warn('Missing Target User', `${BULLET_EMOJI} Mention a user, pass their ID, or reply to them: \`!vcprotect remove <@user|ID>\``));
        }

        const removed = db.removeVcProtectedUser(message.guild.id, target.id);
        const userLink = formatUserLink(target, message.guild);
        if (removed) {
          return message.reply(cv2.success('Mute/Deafen Protection Disabled', `${BULLET_EMOJI} ${userLink} has been removed from the mute/deafen protection list.`));
        }
        return message.reply(cv2.warn('Not Protected', `${BULLET_EMOJI} ${userLink} is not on the mute/deafen protection list.`));
      }

      return message.reply(cv2.warn(
        'Invalid Subcommand',
        `${BULLET_EMOJI} Usage:\n${BULLET_EMOJI} \`!vcprotect add <@user|ID>\`\n${BULLET_EMOJI} \`!vcprotect remove <@user|ID>\`\n${BULLET_EMOJI} \`!vcprotect list\``
      ));
    }
  }
];
