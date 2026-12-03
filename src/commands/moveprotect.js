import { PermissionFlagsBits } from 'discord.js';
import db from '../database.js';
import cv2 from '../cv2.js';
import { BULLET_EMOJI } from '../utils/emojis.js';
import { formatUserLink, isBotOwnerSync, resolveGuildTargetUser } from '../utils/helpers.js';
import { isUserInDragSession } from './vcdrag.js';

const REMOVE_SUBS = new Set(['remove', 'rem', 'rm', 'del', 'delete', 'unset', 'off', 'disable']);
const LIST_SUBS = new Set(['list', 'ls', 'view', 'status']);

export const commands = [
  {
    name: 'moveprotect',
    aliases: ['antimove', 'vclockdownprotection', 'mp'],
    description: 'Manage move protection for users (Server Owner & Bot Owner only).',
    category: 'admin',
    permissions: [PermissionFlagsBits.Administrator],
    options: [
      {
        name: 'add',
        description: 'Add a user to the move protection list.',
        type: 1,
        options: [
          { name: 'user', description: 'The user to protect', type: 6, required: true }
        ]
      },
      {
        name: 'remove',
        description: 'Remove a user from the move protection list.',
        type: 1,
        options: [
          { name: 'user', description: 'The user to unprotect', type: 6, required: true }
        ]
      },
      {
        name: 'list',
        description: 'List all move-protected users.',
        type: 1
      }
    ],
    async executeSlash(interaction) {
      if (interaction.user.id !== interaction.guild.ownerId && !isBotOwnerSync(interaction.user.id)) {
        return interaction.reply(cv2.danger('Access Denied', `${BULLET_EMOJI} Only the **Server Owner** and **Bot Owner** can use the move protection command.`));
      }

      const subCommand = interaction.options.getSubcommand();

      if (subCommand === 'add') {
        const target = interaction.options.getUser('user');
        if (target.bot) return interaction.reply(cv2.warn('Invalid Target', `${BULLET_EMOJI} You cannot move-protect bots.`));
        const userLink = formatUserLink(target, interaction.guild);

        if (isUserInDragSession(interaction.guild.id, target.id)) {
          return interaction.reply(cv2.danger('Action Blocked', `${BULLET_EMOJI} Cannot protect ${userLink} while they are in an active VC drag session. Stop the drag session first.`));
        }

        const added = db.addMoveProtectedUser(interaction.guild.id, target.id);
        if (added) {
          return interaction.reply(cv2.success('Move Protection Enabled', `${BULLET_EMOJI} ${userLink} is now protected. Unauthorized VC moves will be dragged back immediately and the admin will be warned.`));
        }
        return interaction.reply(cv2.warn('Already Protected', `${BULLET_EMOJI} ${userLink} is already on the move protection list.`));
      }

      if (subCommand === 'remove') {
        const target = interaction.options.getUser('user');
        const removed = db.removeMoveProtectedUser(interaction.guild.id, target.id);
        const userLink = formatUserLink(target, interaction.guild);
        if (removed) {
          return interaction.reply(cv2.success('Move Protection Disabled', `${BULLET_EMOJI} ${userLink} has been removed from the move protection list.`));
        }
        return interaction.reply(cv2.warn('Not Protected', `${BULLET_EMOJI} ${userLink} is not on the move protection list.`));
      }

      if (subCommand === 'list') {
        const protectedIds = db.getMoveProtectedUsers(interaction.guild.id);
        if (!protectedIds || protectedIds.length === 0) {
          return interaction.reply(cv2.info('Move Protection List', `${BULLET_EMOJI} No users are currently protected.`));
        }

        const userList = protectedIds.map(id => `${BULLET_EMOJI} ${formatUserLink(id, interaction.guild)} (\`${id}\`)`).join('\n');
        return interaction.reply(cv2.info(`Move Protected Users (${protectedIds.length})`, userList));
      }
    },
    async executePrefix(message, args) {
      if (message.author.id !== message.guild.ownerId && !isBotOwnerSync(message.author.id)) {
        return message.reply(cv2.danger('Access Denied', `${BULLET_EMOJI} Only the **Server Owner** and **Bot Owner** can use the move protection command.`));
      }

      const rawFirst = args[0]?.toLowerCase();

      if (!rawFirst || LIST_SUBS.has(rawFirst)) {
        const protectedIds = db.getMoveProtectedUsers(message.guild.id);
        if (!protectedIds || protectedIds.length === 0) {
          return message.reply(cv2.info(
            'Move Protection List',
            `${BULLET_EMOJI} No users are currently protected.\n${BULLET_EMOJI} Usage: \`!moveprotect add <@user|ID>\` · \`!moveprotect remove <@user|ID>\``
          ));
        }
        const userList = protectedIds.map(id => `${BULLET_EMOJI} ${formatUserLink(id, message.guild)} (\`${id}\`)`).join('\n');
        return message.reply(cv2.info(`Move Protected Users (${protectedIds.length})`, userList));
      }

      const isExplicitAdd = rawFirst === 'add';
      const isExplicitRemove = REMOVE_SUBS.has(rawFirst);

      const shorthandTarget = (!isExplicitAdd && !isExplicitRemove)
        ? await resolveGuildTargetUser(message, args[0])
        : null;

      if (isExplicitAdd || shorthandTarget) {
        const target = shorthandTarget || await resolveGuildTargetUser(message, args[1]);
        if (!target) {
          return message.reply(cv2.warn('Missing Target User', `${BULLET_EMOJI} Mention a user, pass their ID, or reply to them: \`!moveprotect add <@user|ID>\``));
        }
        if (target.bot) {
          return message.reply(cv2.warn('Invalid Target', `${BULLET_EMOJI} You cannot move-protect bots.`));
        }
        const userLink = formatUserLink(target, message.guild);

        if (isUserInDragSession(message.guild.id, target.id)) {
          return message.reply(cv2.danger('Action Blocked', `${BULLET_EMOJI} Cannot protect ${userLink} while they are in an active VC drag session. Stop the drag session first.`));
        }

        const added = db.addMoveProtectedUser(message.guild.id, target.id);
        if (added) {
          return message.reply(cv2.success('Move Protection Enabled', `${BULLET_EMOJI} ${userLink} is now protected against unauthorized VC moves.`));
        }
        return message.reply(cv2.warn('Already Protected', `${BULLET_EMOJI} ${userLink} is already on the move protection list.`));
      }

      if (isExplicitRemove) {
        const target = await resolveGuildTargetUser(message, args[1]);
        if (!target) {
          return message.reply(cv2.warn('Missing Target User', `${BULLET_EMOJI} Mention a user, pass their ID, or reply to them: \`!moveprotect remove <@user|ID>\``));
        }

        const removed = db.removeMoveProtectedUser(message.guild.id, target.id);
        const userLink = formatUserLink(target, message.guild);
        if (removed) {
          return message.reply(cv2.success('Move Protection Disabled', `${BULLET_EMOJI} ${userLink} has been removed from the move protection list.`));
        }
        return message.reply(cv2.warn('Not Protected', `${BULLET_EMOJI} ${userLink} is not on the move protection list.`));
      }

      return message.reply(cv2.warn(
        'Invalid Subcommand',
        `${BULLET_EMOJI} Usage:\n${BULLET_EMOJI} \`!moveprotect add <@user|ID>\`\n${BULLET_EMOJI} \`!moveprotect remove <@user|ID>\`\n${BULLET_EMOJI} \`!moveprotect list\``
      ));
    }
  }
];
