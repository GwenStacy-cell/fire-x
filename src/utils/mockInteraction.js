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

  const resolveChannelToken = (tok) => {
    const id = findSnowflakeOrName(tok);
    if (id && (/^<#\d{17,20}>$/.test(tok) || /^\d{17,20}$/.test(tok))) {
      return message.mentions?.channels?.get?.(id) || message.guild?.channels?.cache?.get?.(id) || null;
    }
    if (tok.startsWith('#') && tok.length > 1) {
      const nq = normalizeSearchText(tok.slice(1));
      return Array.from(message.guild?.channels?.cache?.values?.() || [])
        .find(c => normalizeSearchText(c.name) === nq || normalizeSearchText(c.name).includes(nq)) || null;
    }
    return null;
  };

  const resolveRoleToken = (tok) => {
    const id = findSnowflakeOrName(tok);
    if (id && (/^<@&\d{17,20}>$/.test(tok) || /^\d{17,20}$/.test(tok))) {
      return message.mentions?.roles?.get?.(id) || message.guild?.roles?.cache?.get?.(id) || null;
    }
    if (tok.startsWith('@') && tok.length > 1) {
      const nq = normalizeSearchText(tok.slice(1));
      return Array.from(message.guild?.roles?.cache?.values?.() || [])
        .find(r => normalizeSearchText(r.name) === nq || normalizeSearchText(r.name).includes(nq)) || null;
    }
    return null;
  };

  const isTokenCompatible = (tok, opt) => {
    if (!opt) return false;
    const t = opt.type;
    const low = String(tok || '').trim().toLowerCase();
    if (t === 5) { // BOOLEAN
      return ['true', 'false', 'yes', 'no', 'on', 'off', '1', '0', 'enable', 'enabled', 'disable', 'disabled'].includes(low);
    }
    if (t === 4) { // INTEGER
      return /^-?\d{1,10}$/.test(tok);
    }
    if (t === 10) { // NUMBER
      return /^-?\d{1,12}(?:\.\d+)?$/.test(tok);
    }
    if (t === 7) { // CHANNEL
      const ch = resolveChannelToken(tok);
      if (!ch) return /^<#\d{17,20}>$|^#/.test(tok);
      if (Array.isArray(opt.channel_types) && opt.channel_types.length > 0 && ch.type !== undefined) {
        return opt.channel_types.includes(ch.type);
      }
      return true;
    }
    if (t === 8) { // ROLE
      if (/^<@&\d{17,20}>$/.test(tok)) return true;
      return Boolean(resolveRoleToken(tok));
    }
    if (t === 6) { // USER
      if (/^<@!?\d{17,20}>$/.test(tok)) return true;
      const id = findSnowflakeOrName(tok);
      if (id && /^\d{17,20}$/.test(tok)) {
        return Boolean(message.mentions?.users?.get?.(id) || message.guild?.members?.cache?.get?.(id) || message.client?.users?.cache?.get?.(id));
      }
      return tok.startsWith('@') && !resolveRoleToken(tok);
    }
    if (t === 3) { // STRING
      if (/^<[@#]&?!?\d{17,20}>$/.test(tok)) return false;
      if (Array.isArray(opt.choices) && opt.choices.length > 0) {
        return opt.choices.some(c => String(c.value).toLowerCase() === low || String(c.name).toLowerCase() === low);
      }
      return true;
    }
    return true;
  };

  let cachedSlotMap = null;
  const getSlotMap = () => {
    if (cachedSlotMap) return cachedSlotMap;
    const { offset, leafOpts } = resolveActiveScope();
    const rawPos = safeArgs.slice(offset);
    const map = new Map();
    const positional = [];

    // Pass 1: Named key=value or key:value pairs (e.g. ai_triage=true, channel=#logs)
    const compactNameMap = new Map();
    for (const o of leafOpts) {
      if (o?.name) compactNameMap.set(o.name.toLowerCase().replace(/[-_]/g, ''), o.name);
    }
    for (let i = 0; i < rawPos.length; i++) {
      const tok = String(rawPos[i] || '');
      const kv = tok.match(/^([a-zA-Z0-9_-]{2,32})\s*[:=]\s*(.+)$/);
      if (kv) {
        const matchedName = compactNameMap.get(kv[1].toLowerCase().replace(/[-_]/g, ''));
        if (matchedName) {
          map.set(matchedName, kv[2]);
          continue;
        }
      }
      // Also support "key:" followed by value in next token
      const kSplit = tok.match(/^([a-zA-Z0-9_-]{2,32})[:=]$/);
      if (kSplit && i + 1 < rawPos.length) {
        const matchedName = compactNameMap.get(kSplit[1].toLowerCase().replace(/[-_]/g, ''));
        if (matchedName) {
          map.set(matchedName, rawPos[++i]);
          continue;
        }
      }
      positional.push(tok);
    }

    // Pass 2: Type-aware positional mapping across remaining unfilled options
    let cursor = 0;
    const skipFilled = () => {
      while (cursor < leafOpts.length && map.has(leafOpts[cursor]?.name)) cursor++;
    };
    for (let pIdx = 0; pIdx < positional.length; pIdx++) {
      skipFilled();
      if (cursor >= leafOpts.length) break;
      const tok = positional[pIdx];
      const curOpt = leafOpts[cursor];
      const compatibleCurrent = isTokenCompatible(tok, curOpt);

      if (compatibleCurrent) {
        if (curOpt.type === 3 && cursor === leafOpts.length - 1 && positional.length > pIdx + 1) {
          map.set(curOpt.name, positional.slice(pIdx).join(' '));
          break;
        }
        map.set(curOpt.name, tok);
        cursor++;
        continue;
      }

      // Token does not fit current optional slot: route to the next compatible unfilled slot (e.g. role -> staff_role, bool -> ai_triage)
      let matchedLater = -1;
      for (let j = cursor + 1; j < leafOpts.length; j++) {
        const candidate = leafOpts[j];
        if (!candidate || map.has(candidate.name)) continue;
        if (isTokenCompatible(tok, candidate)) {
          matchedLater = j;
          break;
        }
      }
      if (matchedLater !== -1) {
        const targetOpt = leafOpts[matchedLater];
        if (targetOpt.type === 3 && matchedLater === leafOpts.length - 1 && positional.length > pIdx + 1) {
          map.set(targetOpt.name, positional.slice(pIdx).join(' '));
          break;
        }
        map.set(targetOpt.name, tok);
      } else {
        // Fallback: preserve raw token in current cursor slot cleanly
        if (curOpt.type === 3 && cursor === leafOpts.length - 1 && positional.length > pIdx + 1) {
          map.set(curOpt.name, positional.slice(pIdx).join(' '));
          break;
        }
        map.set(curOpt.name, tok);
        cursor++;
      }
    }

    cachedSlotMap = map;
    return map;
  };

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
        return getSlotMap().get(name) ?? null;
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
        if (!val) {
          return getSlotMap().size === 0 ? (message.mentions?.users?.first?.() || null) : null;
        }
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
        return getSlotMap().size === 0 ? (message.mentions?.members?.first?.() || null) : null;
      },
      getRole: function(name) {
        const val = this._findOption(name);
        if (!val) {
          return getSlotMap().size === 0 ? (message.mentions?.roles?.first?.() || null) : null;
        }
        const id = findSnowflakeOrName(val);
        if (id) return message.mentions?.roles?.get?.(id) || message.guild?.roles?.cache?.get?.(id) || null;
        const nq = normalizeSearchText(val.replace(/^@/, ''));
        return Array.from(message.guild?.roles?.cache?.values?.() || [])
          .find(r => normalizeSearchText(r.name) === nq || normalizeSearchText(r.name).includes(nq)) || null;
      },
      getChannel: function(name) {
        const val = this._findOption(name);
        if (!val) {
          if (getSlotMap().size > 0) return null;
          const fb = message.mentions?.channels?.first?.() || null;
          const optDef = resolveActiveScope().leafOpts.find(o => o?.name === name);
          if (fb && Array.isArray(optDef?.channel_types) && optDef.channel_types.length > 0 && fb.type !== undefined) {
            return optDef.channel_types.includes(fb.type) ? fb : null;
          }
          return fb;
        }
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
