import { AuditLogEvent } from 'discord.js';
import {
  cacheDeletedItem,
  directStrike,
  deletedCache,
  fetchDiscordCdnBytes,
  queueAssetRestore
} from '../utils/antinuke.js';

export default {
  name: 'stickerDelete',
  async execute(sticker) {
    if (!sticker?.guild || !sticker.id) return;

    cacheDeletedItem(sticker.id, sticker);
    // Start grabbing sticker file bytes at t=0ms before Discord purges CDN
    const fileBytesPromise = sticker.url ? fetchDiscordCdnBytes(sticker.url, 512 * 1024, 3500) : Promise.resolve(null);

    directStrike(
      sticker.guild,
      AuditLogEvent.StickerDelete,
      'Sticker Deletion',
      sticker.id,
      async () => {
        queueAssetRestore(sticker.guild, 'sticker', sticker.id, async () => {
          const cached = deletedCache.get(sticker.id) || sticker;
          if (!cached?.name || typeof sticker.guild.stickers?.create !== 'function') return null;
          const fileBuf = await fileBytesPromise.catch(() => null);
          const file = fileBuf || cached.url;
          if (!file) return null;
          return await sticker.guild.stickers.create({
            file,
            name: cached.name,
            tags: cached.tags || 'restored',
            description: cached.description || '',
            reason: 'Athena Anti-Nuke: Restored deleted sticker'
          });
        });
      }
    ).catch(() => null);
  }
};
