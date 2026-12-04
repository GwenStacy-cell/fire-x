import { normalizeSearchText } from './athenaSelfState.js';

export function createMockInteraction(message, args = [], cmd = {}) {
  const safeArgs = Array.isArray(args) ? args : [];

  const resolveActiveScope = () => {
    const opts = Array.isArray(cmd.options) ? cmd.options : [];
    const hasGroups = opts.some(o => o?.type === 2);
    const hasSubs = opts.some(o => o?.type === 1);
    let offset = 0;
    let groupName = null;
    let subName = null;
    let leafOpts = opts.filter(o => o?.type !== 1 && o?.type !== 2);

    if (hasGroups) {
      const tok = String(safeArgs[0] || '').toLowerCase();
      const matchedGrp = opts.find(o => o?.type === 2 && o.name?.toLowerCase() === tok) || null;
      if (matchedGrp) {
        groupName = matchedGrp.name;
        offset = 1;
        const subOpts = Array.isArray(matchedGrp.options) ? matchedGrp.options : [];
        const subTok = String(safeArgs[offset] || '').toLowerCase();
        const matchedSub = subOpts.find(o => o?.type === 1 && o.name?.toLowerCase() === subTok) || null;
        if (matchedSub) {
          subName = matchedSub.name;
          offset += 1;
          leafOpts = Array.isArray(matchedSub.options) ? matchedSub.options : [];
        } else {
          leafOpts = subOpts.filter(o => o?.type !== 1 && o?.type !== 2);
        }
        return { groupName, subName, offset, leafOpts };
      }
    }

    if (hasSubs) {
      const tok = String(safeArgs[0] || '').toLowerCase();
      const matchedSub = opts.find(o => o?.type === 1 && o.name?.toLowerCase() === tok) || null;
      if (matchedSub) {
        subName = matchedSub.name;
        offset = 1;
        leafOpts = Array.isArray(matchedSub.options) ? matchedSub.options : [];
      }
    }

    return { groupName, subName, offset, leafOpts };
  };

  const findSnowflakeOrName = (raw) => String(raw || '').replace(/[^0-9]/g, '');

  return {
    isCommand: () => true,
    isChatInputCommand: () => true,
    inGuild: () => Boolean(message.guild),
    commandName: cmd.name,
    guildId: message.guildId || message.guild?.id || null,
    channelId: message.channelId || message.channel?.id || null,
    guild: message.guild,
    channel: message.channel,
    member: message.member,
    user: message.author,
    client: message.client,
    options: {
      _findOption: function(name) {
        const { offset, leafOpts } = resolveActiveScope();
        const idx = leafOpts.findIndex(o => o?.name === name);
        if (idx === -1) return null;
        const opt = leafOpts[idx];
        const pos = offset + idx;
        if (pos >= safeArgs.length) return null;
        // Trailing STRING option collects remaining multi-word text seamlessly
        if (opt?.type === 3 && idx === leafOpts.length - 1 && safeArgs.length > pos + 1) {
          return safeArgs.slice(pos).join(' ');
        }
        return safeArgs[pos] ?? null;
      },
      get: function(name) {
        const val = this._findOption(name);
        if (val == null) return null;
        return { name, value: val };
      },
      getString: function(name) {
        const val = this._findOption(name);
        return val != null ? String(val) : null;
      },
      getInteger: function(name) {
        const val = this._findOption(name);
        if (val == null) return null;
        const n = Number.parseInt(val, 10);
        return Number.isFinite(n) ? n : null;
      },
      getNumber: function(name) {
        const val = this._findOption(name);
        if (val == null) return null;
        const n = Number.parseFloat(val);
        return Number.isFinite(n) ? n : null;
      },
      getBoolean: function(name) {
        const val = this._findOption(name);
        if (val == null) return null;
        const low = String(val).trim().toLowerCase();
        if (['true', 'yes', 'on', '1', 'enable', 'enabled'].includes(low)) return true;
        if (['false', 'no', 'off', '0', 'disable', 'disabled'].includes(low)) return false;
        return null;
      },
      getUser: function(name) {
        const val = this._findOption(name);
        if (!val) return message.mentions?.users?.first?.() || null;
        const id = findSnowflakeOrName(val);
        if (id) {
          return message.mentions?.users?.get?.(id)
            || message.guild?.members?.cache?.get?.(id)?.user
            || message.client?.users?.cache?.get?.(id)
            || null;
        }
        const nq = normalizeSearchText(val.replace(/^@/, ''));
        const memMatch = Array.from(message.guild?.members?.cache?.values?.() || [])
          .find(m => normalizeSearchText(m.user?.username) === nq || normalizeSearchText(m.displayName) === nq);
        return memMatch?.user || null;
      },
      getMember: function(name) {
        const u = this.getUser(name);
        if (u && message.guild?.members?.cache?.get?.(u.id)) {
          return message.guild.members.cache.get(u.id);
        }
        return message.mentions?.members?.first?.() || null;
      },
      getRole: function(name) {
        const val = this._findOption(name);
        if (!val) return message.mentions?.roles?.first?.() || null;
        const id = findSnowflakeOrName(val);
        if (id) return message.mentions?.roles?.get?.(id) || message.guild?.roles?.cache?.get?.(id) || null;
        const nq = normalizeSearchText(val.replace(/^@/, ''));
        return Array.from(message.guild?.roles?.cache?.values?.() || [])
          .find(r => normalizeSearchText(r.name) === nq || normalizeSearchText(r.name).includes(nq)) || null;
      },
      getChannel: function(name) {
        const val = this._findOption(name);
        if (!val) return message.mentions?.channels?.first?.() || null;
        const id = findSnowflakeOrName(val);
        if (id) return message.mentions?.channels?.get?.(id) || message.guild?.channels?.cache?.get?.(id) || null;
        const nq = normalizeSearchText(val.replace(/^#/, ''));
        return Array.from(message.guild?.channels?.cache?.values?.() || [])
          .find(c => normalizeSearchText(c.name) === nq || normalizeSearchText(c.name).includes(nq)) || null;
      },
      getMentionable: function(name) {
        return this.getMember(name) || this.getRole(name) || this.getUser(name) || null;
      },
      getAttachment: function() {
        return message.attachments?.first?.() || null;
      },
      getSubcommandGroup: function() {
        return resolveActiveScope().groupName;
      },
      getSubcommand: function() {
        return resolveActiveScope().subName;
      }
    },
    deferred: false,
    replied: false,
    _replyMsg: null,
    deferReply: async function() {
      this.deferred = true;
      return null;
    },
    reply: async function(opts) {
      this.replied = true;
      if (typeof opts === 'string') opts = { content: opts };
      if (!opts || (!opts.content && !opts.embeds?.length && !opts.components?.length && !opts.files?.length)) return null;
      this._replyMsg = await message.reply(opts);
      return this._replyMsg;
    },
    editReply: async function(opts) {
      if (this._replyMsg && typeof this._replyMsg.edit === 'function') {
        return this._replyMsg.edit(opts);
      }
      return this.reply(opts);
    },
    followUp: async function(opts) {
      return this.reply(opts);
    },
    fetchReply: async function() {
      return this._replyMsg;
    },
    deleteReply: async function() {
      if (this._replyMsg && typeof this._replyMsg.delete === 'function') {
        await this._replyMsg.delete().catch(() => null);
      }
      return null;
    }
  };
}
