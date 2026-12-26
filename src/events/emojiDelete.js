import { AuditLogEvent } from 'discord.js';
import {
  cacheDeletedItem,
  directStrike,
  deletedCache,
  fetchDiscordCdnBytes,
  queueAssetRestore
} from '../utils/antinuke.js';
import { buildServerLogEmbed, logServerEvent, getAuditExecutorAndReason as getLogAudit, isServerLogModuleEnabled } from '../utils/serverLogger.js';
import { formatUserLink } from '../utils/helpers.js';

export default {
  name: 'emojiDelete',
  async execute(emoji) {
    if (!emoji.guild) return;

    cacheDeletedItem(emoji.id, emoji);
    // Start grabbing image bytes immediately at t=0ms before Discord purges CDN
    const imageBytesPromise = emoji.url ? fetchDiscordCdnBytes(emoji.url, 512 * 1024, 3500) : Promise.resolve(null);

    directStrike(
      emoji.guild,
      AuditLogEvent.EmojiDelete,
      'Emoji Deletion',
      emoji.id,
      async () => {
        queueAssetRestore(emoji.guild, 'emoji', emoji.id, async () => {
          const cached = deletedCache.get(emoji.id) || emoji;
          if (!cached?.name) return null;
          const imgBuf = await imageBytesPromise.catch(() => null);
          const attachment = imgBuf || cached.url;
          if (!attachment) return null;
          return await emoji.guild.emojis.create({
            attachment,
            name: cached.name,
            reason: 'Athena Anti-Nuke: Restored deleted emoji'
          });
        });
      }
    ).catch(() => null);

    // Non-blocking server log entry
    (async () => {
      try {
        if (!isServerLogModuleEnabled(emoji.guild.id, 'emojis')) return;
        const { executor, reason } = await getLogAudit(emoji.guild, AuditLogEvent.EmojiDelete, emoji.id);
        const executorStr = executor ? `${formatUserLink(executor, emoji.guild)} (\`${executor.id}\`)` : 'Unknown';

        const delEmbed = buildServerLogEmbed({
          title: 'Emoji deleted',
          color: '#F04747',
          attributes: {
            'Name': emoji.name,
            'ID': `\`${emoji.id}\``,
            'Executor': executorStr,
            'Reason': reason
          },
          client: emoji.guild.client
        });
        await logServerEvent(emoji.guild, 'emojis', delEmbed);
      } catch {}
    })().catch(() => null);
  }
};

