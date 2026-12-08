import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from 'discord.js';
import db from '../database.js';
import { sanitizeCV2Payload } from '../cv2.js';
import { formatUserLink, resolveGuildTargetUser } from '../utils/helpers.js';
import {
  TICK_EMOJI,
  WRONG_EMOJI,
  BULLET_EMOJI,
  UPTIME_EMOJI,
  getRandomHeadingGlyph
} from '../utils/emojis.js';
import {
  parseWagerAmount,
  createMinesGame,
  buildMinesPayload,
  createCrashGame,
  buildCrashPayload,
  createHighLowGame,
  buildHighLowPayload,
  createScratchGame,
  buildScratchPayload,
  buildZooPayload,
  buildZooShopPayload,
  buildZoodexPayload,
  createBattleGame,
  buildBattlePayload,
  buildLotteryPayload,
  createRpsGame,
  buildRpsPayload,
  createConnect4Game,
  buildConnect4Payload,
  createDiceDuel,
  buildDiceDuelPayload
} from '../utils/casinoGamesEngine.js';
import { ZOO_CRATES } from '../utils/zooCatalog.js';

function cv2Error(title, body, footer = 'Athena Arcade & Casino Matrix') {
  return sanitizeCV2Payload({
    components: [{
      type: 17,
      components: [
        {
          type: 10,
          content: `### ${getRandomHeadingGlyph()} ${title} | ${WRONG_EMOJI}\n> -# ${BULLET_EMOJI} ${body}`
        },
        { type: 14, divider: true },
        { type: 10, content: `-# **${footer}**` }
      ]
    }],
    flags: MessageFlags.IsComponentsV2
  });
}

function cv2Success(title, body, footer = 'Athena OwO Zoo & Pet Sanctum') {
  return sanitizeCV2Payload({
    components: [{
      type: 17,
      components: [
        {
          type: 10,
          content: `### ${getRandomHeadingGlyph()} ${title} | ${TICK_EMOJI}\n${body}`
        },
        { type: 14, divider: true },
        { type: 10, content: `-# **${footer}**` }
      ]
    }],
    flags: MessageFlags.IsComponentsV2
  });
}

function parseQueryAndQty(args, defaultQty = 1) {
  if (!args || args.length === 0) return { query: '', qty: defaultQty };
  if (args.length >= 2 && /^\d+$/.test(args[args.length - 1])) {
    return {
      query: args.slice(0, -1).join(' ').trim(),
      qty: Math.max(1, parseInt(args[args.length - 1], 10))
    };
  }
  return { query: args.join(' ').trim(), qty: defaultQty };
}

function resolveShopCategory(raw) {
  const s = String(raw || '').toLowerCase();
  if (['crate', 'crates', 'box', 'boxes', 'lootbox'].includes(s)) return 'crates';
  if (['rare', 'epic', 'guardian', 'guardians'].includes(s)) return 'rare';
  if (['sanctum', 'myth', 'mythic', 'mythical', 'legend', 'legendary'].includes(s)) return 'sanctum';
  return 'starter';
}

function handleZooBuyCmd(message, args) {
  if (!args || args.length === 0) {
    return message.reply(buildZooShopPayload(message.guild.id, message.author, message.guild, 'starter', 0));
  }
  const { query, qty } = parseQueryAndQty(args, 1);
  if (!query) {
    return message.reply(cv2Error('Usage Error', `Usage: **\`!zoobuy <animal|id> [qty]\`** or open **\`!zooshop\`** to browse all purchasable pets!`));
  }
  // Check crate shorthand in !zoobuy too
  const res = db.buyZooAnimal(message.guild.id, message.author.id, query, qty);
  if (!res.ok) {
    if (res.reason === 'not_found') {
      const crateRes = db.openZooCrate(message.guild.id, message.author.id, query, Math.min(10, qty));
      if (crateRes.ok) {
        return replyCrateOutcome(message, crateRes);
      }
      if (crateRes.reason === 'insufficient_funds') {
        return message.reply(cv2Error('Insufficient Wallet Funds', `Need **\`${crateRes.cost.toLocaleString()}\`** coins for **${crateRes.qty}x ${crateRes.crate.name}** (Wallet: \`${crateRes.wallet.toLocaleString()}\`).`));
      }
      return message.reply(cv2Error('Unknown Creature', `No purchasable creature matched **\`${query}\`**. Run **\`!zooshop\`** to browse IDs & prices!`));
    }
    if (res.reason === 'not_for_sale') {
      return message.reply(cv2Error('Wild / Crate Exclusive', `${res.species.emoji} **${res.species.name}** (\`${res.species.tier}\`) cannot be bought directly — catch it via **\`!hunt\` / \`!fish\`** or hatch **\`!lootbox\`** crates!`));
    }
    return message.reply(cv2Error('Insufficient Wallet Funds', `Need **\`${res.cost.toLocaleString()}\`** coins for **${res.qty}x ${res.species.emoji} ${res.species.name}** (Wallet: \`${res.wallet.toLocaleString()}\`).`));
  }

  return message.reply(cv2Success(
    'OwO Pet Purchased',
    `> -# ${BULLET_EMOJI} **Collector:** ${formatUserLink(message.author, message.guild)}\n` +
    `> -# ${BULLET_EMOJI} **Adopted:** \`${res.qty}x\` ${res.species.emoji} **${res.species.name}** (\`${res.species.tier}\` · \`${res.species.basePower} Base PWR\`)\n` +
    `> -# ${BULLET_EMOJI} **Total Paid:** \`-${res.cost.toLocaleString()}\` coins · **Owned:** \`×${res.entry.count}\` · **Wallet:** \`${res.walletAfter.toLocaleString()}\``
  ));
}

function replyCrateOutcome(message, res) {
  const lines = res.rolls.map((r, idx) =>
    `> ${BULLET_EMOJI} **#${idx + 1}** ${r.emoji} **${r.name}** (\`${r.tier}\` · \`${r.basePower} PWR\`)${r.isNew ? ' · **[NEW ZOODEX!]**' : ''}`
  ).join('\n');
  return message.reply(cv2Success(
    `${res.crate.emoji} ${res.crate.name} Opened`,
    `> -# ${BULLET_EMOJI} **Collector:** ${formatUserLink(message.author, message.guild)} · **Opened:** \`${res.qty}x\` (\`-${res.cost.toLocaleString()}\` coins)\n\n${lines}\n\n` +
    `> -# ${BULLET_EMOJI} **Updated Wallet:** \`${res.walletAfter.toLocaleString()}\` Athena Coins · Inspect **\`!zoo\`** or **\`!zoodex\`**!`
  ));
}

function handleLootboxCmd(message, args) {
  if (!args || args.length === 0) {
    return message.reply(buildZooShopPayload(message.guild.id, message.author, message.guild, 'crates', 0));
  }
  const { query, qty } = parseQueryAndQty(args, 1);
  const res = db.openZooCrate(message.guild.id, message.author.id, query || 'wild', qty);
  if (!res.ok) {
    if (res.reason === 'not_found') {
      const list = ZOO_CRATES.map((c) => `\`${c.id}\` (${c.price}c)`).join(' · ');
      return message.reply(cv2Error('Unknown Habitat Crate', `Available crates: ${list}\n> -# Example: **\`!lootbox wild 3\`** or **\`!lootbox celestial\`**`));
    }
    return message.reply(cv2Error('Insufficient Wallet Funds', `Need **\`${res.cost.toLocaleString()}\`** coins for **${res.qty}x ${res.crate.name}** (Wallet: \`${res.wallet.toLocaleString()}\`).`));
  }
  return replyCrateOutcome(message, res);
}

function handleZooSellCmd(message, args) {
  if (!args || args.length === 0) {
    return message.reply(cv2Error('Sell Usage', `Usage: **\`!zoo sell <common|all|petName> [qty]\`** · Example: **\`!zoo sell rabbit 2\`** or **\`!zoo sell common\`**`));
  }
  const lower0 = args[0].toLowerCase();
  if (lower0 === 'common' || lower0 === 'all') {
    const res = db.sellZooAnimals(message.guild.id, message.author.id, lower0);
    if (res.soldCount === 0) {
      return message.reply(cv2Error('Nothing Sold', `No matching creatures available in your **\`!zoo\`** to sell.`));
    }
    return message.reply(cv2Success(
      'Zoo Creatures Sold',
      `> -# ${BULLET_EMOJI} **Collector:** ${formatUserLink(message.author, message.guild)}\n` +
      `> -# ${BULLET_EMOJI} **Sold:** \`${res.soldCount}\` creature(s) for **\`+${res.totalCoins.toLocaleString()}\` Athena Coins**!`
    ));
  }
  const hasQty = args.length >= 2 && /^\d+$/.test(args[args.length - 1]);
  const qty = hasQty ? parseInt(args[args.length - 1], 10) : null;
  const query = (hasQty ? args.slice(0, -1) : args).join(' ');
  const res = db.sellZooAnimals(message.guild.id, message.author.id, query, qty);
  if (res.soldCount === 0) {
    return message.reply(cv2Error('Pet Not Found', `You do not own any **\`${query}\`** in your **\`!zoo\`**.`));
  }
  const item = res.soldDetails[0];
  return message.reply(cv2Success(
    'Zoo Pet Sold',
    `> -# ${BULLET_EMOJI} **Collector:** ${formatUserLink(message.author, message.guild)}\n` +
    `> -# ${BULLET_EMOJI} **Sold:** \`${item.qty}x\` ${item.emoji} **${item.name}** for **\`+${res.totalCoins.toLocaleString()}\` Athena Coins**!`
  ));
}

function handleTeamCmd(message, args) {
  const guildId = message.guild.id;
  const first = (args[0] || '').toLowerCase();
  if (!first || first === 'view' || first === 'show') {
    const { squad, totalPower, isPinned } = db.getZooBattleSquad(guildId, message.author.id);
    const lines = squad.length > 0
      ? squad.map((s, i) => `> ${BULLET_EMOJI} **Slot ${i + 1}:** ${s.emoji} **${s.nickname ? `"${s.nickname}" ` : ''}${s.name}** (\`Lv.${s.level} · ❤️${s.bond} · ${s.power} PWR\`)`).join('\n')
      : `> -# *Your Zoo is empty! Catch/buy pets first, using Starter Squad (\`55 PWR\`): Cyber Wolf & Arcane Owl.*`;
    return message.reply(cv2Success(
      `OwO Battle Squad (${isPinned ? 'Pinned Team' : 'Auto Top-3'})`,
      `> -# ${BULLET_EMOJI} **Trainer:** ${formatUserLink(message.author, message.guild)} · **Total Squad Power:** \`${totalPower || 55} PWR\`\n\n${lines}\n\n` +
      `> -# ${BULLET_EMOJI} Customize: **\`!team set kirin, cerberus, owl\`** or **\`!team auto\`**`
    ));
  }

  const rawList = first === 'set' ? args.slice(1) : args;
  if (rawList.length === 0) {
    return message.reply(cv2Error('Team Usage', `Usage: **\`!team set <pet1>, <pet2>, <pet3>\`** or **\`!team auto\`**`));
  }
  const joined = rawList.join(' ');
  const queries = joined.includes(',') || joined.includes('|')
    ? joined.split(/[,|]+/).map((s) => s.trim()).filter(Boolean)
    : rawList;

  const res = db.setZooTeam(guildId, message.author.id, queries);
  if (!res.ok) {
    return message.reply(cv2Error('No Pets Matched', `Could not find owned pets matching: \`${queries.join(', ')}\`. Check exact names in **\`!zoo\`**!`));
  }
  const lines = res.squad.map((s, i) => `> ${BULLET_EMOJI} **Slot ${i + 1}:** ${s.emoji} **${s.name}** (\`Lv.${s.level} · ${s.power} PWR\`)`).join('\n');
  const warn = res.unresolved?.length ? `\n> -# *Skipped unknown: ${res.unresolved.join(', ')}*` : '';
  return message.reply(cv2Success(
    res.mode === 'auto' ? 'Battle Squad Reset to Auto' : 'Battle Squad Updated',
    `> -# ${BULLET_EMOJI} **Trainer:** ${formatUserLink(message.author, message.guild)} · **Squad Power:** \`${res.totalPower} PWR\`\n\n${lines}${warn}`
  ));
}

function handleTrainCmd(message, args) {
  const guildId = message.guild.id;
  const last = (args[args.length - 1] || '').toLowerCase();
  const intensive = ['pro', 'boost', '150', 'bootcamp', 'coin', 'coins'].includes(last);
  const query = (intensive ? args.slice(0, -1) : args).join(' ').trim() || null;

  const res = db.trainZooPet(guildId, message.author.id, query, intensive);
  if (!res.ok) {
    const errText = res.reason === 'empty_zoo'
      ? `Your **\`!zoo\`** is empty! Run **\`!hunt\`**, **\`!fish\`**, or **\`!zooshop\`** first.`
      : res.reason === 'insufficient_funds'
        ? `Pro Bootcamp training costs **\`150\`** coins (Wallet: \`${(res.wallet || 0).toLocaleString()}\`). Omit \`pro\` for free training!`
        : `No owned creature matched **\`${query}\`** in your **\`!zoo\`**!`;
    return message.reply(cv2Error('Pet Training Failed', errText));
  }

  return message.reply(cv2Success(
    res.leveledUp ? 'Pet Level Up!' : 'Pet Training Complete',
    `> -# ${BULLET_EMOJI} **Trainer:** ${formatUserLink(message.author, message.guild)}\n` +
    `> -# ${BULLET_EMOJI} **Companion:** ${res.emoji} **${res.nickname ? `"${res.nickname}" ` : ''}${res.name}**\n` +
    `> -# ${BULLET_EMOJI} **Gained:** \`+${res.gainedXp} XP\`${res.leveledUp ? ` (**Lv.${res.oldLevel} -> Lv.${res.newLevel}!**)` : ` (\`Lv.${res.newLevel} · ${res.xp}/${res.needXp} XP\`)`}\n` +
    `> -# ${BULLET_EMOJI} **Battle Power:** \`${res.newPower} PWR\` · **Bond:** \`❤️${res.bond}\`${res.cost > 0 ? ` · *(Paid ${res.cost} coins)*` : ''}`
  ));
}

function handleFeedCmd(message, args) {
  const guildId = message.guild.id;
  const { query, qty } = parseQueryAndQty(args, 1);
  const res = db.feedZooPet(guildId, message.author.id, query || null, qty);
  if (!res.ok) {
    const errText = res.reason === 'empty_zoo'
      ? `Your **\`!zoo\`** is empty! Catch or buy a companion first.`
      : res.reason === 'insufficient_funds'
        ? `Need **\`${(res.cost || 50).toLocaleString()}\`** coins for Gourmet Treats (` + '`50c` each' + `).`
        : `No owned creature matched **\`${query}\`** in your **\`!zoo\`**!`;
    return message.reply(cv2Error('Cannot Feed Pet', errText));
  }
  return message.reply(cv2Success(
    'Gourmet Treat Fed',
    `> -# ${BULLET_EMOJI} **Caretaker:** ${formatUserLink(message.author, message.guild)}\n` +
    `> -# ${BULLET_EMOJI} **Fed:** \`${res.qty}x\` treat(s) to ${res.emoji} **${res.nickname ? `"${res.nickname}" ` : ''}${res.name}** (\`-${res.cost} coins\`)\n` +
    `> -# ${BULLET_EMOJI} **Bond:** \`❤️${res.bondAfter}/100\` (+\`${res.gainedBond}\`) · **XP:** \`+${res.gainedXp}\`${res.leveledUp ? ` · **Level Up -> Lv.${res.newLevel}!**` : ''} · **Power:** \`${res.newPower} PWR\``
  ));
}

function handleRenameCmd(message, args) {
  if (!args || args.length < 2) {
    return message.reply(cv2Error('Rename Usage', `Usage: **\`!renamepet <petKeyword> <newName|clear>\`** or **\`!renamepet Silver Fox | Frosty\`**`));
  }
  const raw = args.join(' ');
  const pipeIdx = raw.indexOf('|');
  const petQuery = pipeIdx !== -1 ? raw.slice(0, pipeIdx).trim() : args[0];
  const nick = pipeIdx !== -1 ? raw.slice(pipeIdx + 1).trim() : args.slice(1).join(' ').trim();

  const res = db.renameZooPet(message.guild.id, message.author.id, petQuery, nick);
  if (!res.ok) {
    return message.reply(cv2Error('Pet Not Found', `No owned creature matched **\`${petQuery}\`** in your **\`!zoo\`**!`));
  }
  return message.reply(cv2Success(
    'Companion Renamed',
    `> -# ${BULLET_EMOJI} **Owner:** ${formatUserLink(message.author, message.guild)}\n` +
    `> -# ${BULLET_EMOJI} **Creature:** ${res.emoji} **${res.name}** -> ${res.nickname ? `**"${res.nickname}"**` : '*Nickname cleared*'}`
  ));
}

function handleZooLeaderboardCmd(message) {
  const guildId = message.guild.id;
  const top = db.getZooGuildLeaderboard(guildId, 10);
  const body = top.length > 0
    ? top.map((r, i) => `> ${BULLET_EMOJI} **#${i + 1}** ${formatUserLink(r.userId, message.guild)} — \`${r.points.toLocaleString()} pts\` (\`${r.totalCaught}\` caught · \`${r.uniqueCount}/58\` species)`).join('\n')
    : `> -# *No Zoo collectors in this server yet! Run \`!hunt\`, \`!fish\`, or \`!zooshop\`!*`;
  return message.reply(cv2Success('Server OwO Zoo Leaderboard', body));
}

function formatWagerError(reason, wallet, amount = 0) {
  if (reason === 'empty_wallet') {
    return `Your wallet is currently empty! Claim **\`!daily\`**, **\`!hunt\`**, **\`!fish\`**, or **\`!work\`** first.`;
  }
  if (reason === 'missing' || reason === 'invalid') {
    return `Enter a valid wager amount (\`50\`, \`1k\`, \`half\`, \`all\`)!`;
  }
  return `You only have **\`${(wallet || 0).toLocaleString()}\`** coins in your wallet (tried to wager **\`${amount.toLocaleString()}\`**).`;
}

function takeRequiredWager(message, rawArg, title, cmdUsage) {
  const guildId = message.guild.id;
  const eco = db.getUserEconomy(guildId, message.author.id);
  const parsed = parseWagerAmount(rawArg, eco.wallet, { allowFree: false, defaultBet: 100 });
  if (!parsed.ok) {
    return { ok: false, errorPayload: cv2Error(title, `Usage: **\`${cmdUsage}\`** — ${formatWagerError(parsed.reason, eco.wallet)}`) };
  }
  if (parsed.amount > eco.wallet) {
    return { ok: false, errorPayload: cv2Error('Insufficient Wallet Funds', formatWagerError('insufficient', eco.wallet, parsed.amount)) };
  }
  db.removeWallet(guildId, message.author.id, parsed.amount);
  return { ok: true, amount: parsed.amount };
}

function getDiceSideChoice(raw) {
  const s = String(raw || '').toLowerCase();
  if (['1', '2', '3', '4', '5', '6'].includes(s)) return { type: 'exact', val: parseInt(s, 10), label: `Exact ${s}` };
  if (['hi', 'high'].includes(s)) return { type: 'high', label: 'High (4-6)' };
  if (['lo', 'low'].includes(s)) return { type: 'low', label: 'Low (1-3)' };
  if (['ev', 'even'].includes(s)) return { type: 'even', label: 'Even (2,4,6)' };
  if (['od', 'odd'].includes(s)) return { type: 'odd', label: 'Odd (1,3,5)' };
  return null;
}

function evalDiceSide(pick, roll) {
  if (pick.type === 'exact') return roll === pick.val;
  if (pick.type === 'high') return roll >= 4;
  if (pick.type === 'low') return roll <= 3;
  if (pick.type === 'even') return roll % 2 === 0;
  if (pick.type === 'odd') return roll % 2 === 1;
  return false;
}

export const commands = [
  // =========================================================================
  // 1. MINES / MINESWEEPER (`!mines [bet|free] [bombs=1..10]`)
  // =========================================================================
  {
    name: 'mines',
    description: 'Interactive 4x4 Minesweeper casino game with hidden bombs, escalating multipliers, and live Cash Out.',
    category: 'community',
    aliases: ['minesweeper', 'minefield', 'bombmine'],
    slashHidden: true,
    async executePrefix(message, args) {
      if (!message.guild) return;
      const guildId = message.guild.id;
      const eco = db.getUserEconomy(guildId, message.author.id);

      let rawBet = args[0];
      let rawBombs = args[1];

      if (rawBet && /^\d+b(?:ombs?)?$/i.test(rawBet)) {
        rawBombs = rawBet.replace(/b(?:ombs?)?/i, '');
        rawBet = args[1] || 'free';
      } else if (rawBombs && /^\d+b(?:ombs?)?$/i.test(rawBombs)) {
        rawBombs = rawBombs.replace(/b(?:ombs?)?/i, '');
      }

      const parsed = parseWagerAmount(rawBet, eco.wallet, { allowFree: true, defaultBet: 0 });
      if (!parsed.ok) {
        return message.reply(cv2Error('Invalid Mines Wager', formatWagerError(parsed.reason, eco.wallet)));
      }
      if (!parsed.isFree && parsed.amount > eco.wallet) {
        return message.reply(cv2Error('Insufficient Wallet Funds', formatWagerError('insufficient', eco.wallet, parsed.amount)));
      }

      const bombs = rawBombs !== undefined ? parseInt(rawBombs, 10) : 3;
      if (!Number.isFinite(bombs) || bombs < 1 || bombs > 10) {
        return message.reply(cv2Error('Invalid Bomb Count', `Bomb count must be between **\`1\`** and **\`10\`**! Example: **\`!mines 250 4\`** or **\`!mines free 5\`**.`));
      }

      if (!parsed.isFree && parsed.amount > 0) {
        db.removeWallet(guildId, message.author.id, parsed.amount);
      }

      const game = createMinesGame(guildId, message.author, parsed.amount, bombs);
      return message.reply(buildMinesPayload(game.id, message.guild));
    }
  },

  // =========================================================================
  // 2. CRASH (`!crash <bet|all|half>`)
  // =========================================================================
  {
    name: 'crash',
    description: 'Rocket Crash multiplier game — climb stages up to 20.00x and Cash Out before detonation.',
    category: 'community',
    aliases: ['rocket', 'multiplier'],
    slashHidden: true,
    async executePrefix(message, args) {
      if (!message.guild) return;
      const w = takeRequiredWager(message, args[0], 'Crash Wager Required', '!crash <bet|all|half>');
      if (!w.ok) return message.reply(w.errorPayload);

      const game = createCrashGame(message.guild.id, message.author, w.amount);
      return message.reply(buildCrashPayload(game.id, message.guild));
    }
  },

  // =========================================================================
  // 3. HIGH-LOW (`!highlow <bet|all|half>`)
  // =========================================================================
  {
    name: 'highlow',
    description: 'Streak card prediction table — guess Higher, Lower, or Same (5x) and Cash Out anytime.',
    category: 'community',
    aliases: ['hilo', 'hl'],
    slashHidden: true,
    async executePrefix(message, args) {
      if (!message.guild) return;
      const w = takeRequiredWager(message, args[0], 'High-Low Wager Required', '!highlow <bet|all|half>');
      if (!w.ok) return message.reply(w.errorPayload);

      const game = createHighLowGame(message.guild.id, message.author, w.amount);
      return message.reply(buildHighLowPayload(game.id, message.guild));
    }
  },

  // =========================================================================
  // 4. SCRATCH-OFF (`!scratch <bet|all|half>`)
  // =========================================================================
  {
    name: 'scratch',
    description: 'Interactive 3x3 Casino Scratch-Off ticket — match winning symbols up to 8x jackpot.',
    category: 'community',
    aliases: ['scratchcard', 'scard'],
    slashHidden: true,
    async executePrefix(message, args) {
      if (!message.guild) return;
      const w = takeRequiredWager(message, args[0], 'Scratch Ticket Wager Required', '!scratch <bet|all|half>');
      if (!w.ok) return message.reply(w.errorPayload);

      const game = createScratchGame(message.guild.id, message.author, w.amount);
      return message.reply(buildScratchPayload(game.id, message.guild));
    }
  },

  // =========================================================================
  // 5. DICE ROLL & PVP DUEL (`!dice [side|@user] [bet]`)
  // =========================================================================
  {
    name: 'dice',
    description: 'Solo 1d6 casino roll (`1-6|high|low|even|odd`) or `@user` 2d6 High-Roll duel.',
    category: 'community',
    aliases: ['roll', 'rolldice'],
    slashHidden: true,
    async executePrefix(message, args) {
      if (!message.guild) return;
      const guildId = message.guild.id;
      const eco = db.getUserEconomy(guildId, message.author.id);

      const targetUser = await resolveGuildTargetUser(message, args[0]);
      if (targetUser) {
        if (targetUser.id === message.author.id) {
          return message.reply(cv2Error('Invalid Duel Target', `You cannot challenge yourself to a Dice Duel!`));
        }
        if (targetUser.bot) {
          return message.reply(cv2Error('Invalid Duel Target', `Use **\`!dice <high|low|even|odd|1-6> <bet>\`** to bet solo against Athena!`));
        }
        const wagerArg = args.find((a) => !a.includes(targetUser.id));
        const parsed = parseWagerAmount(wagerArg, eco.wallet, { allowFree: false, defaultBet: 100 });
        if (!parsed.ok) {
          return message.reply(cv2Error('Invalid Duel Wager', `Usage: **\`!dice @user <bet|all|half>\`** — ${formatWagerError(parsed.reason, eco.wallet)}`));
        }
        if (parsed.amount > eco.wallet) {
          return message.reply(cv2Error('Insufficient Wallet Funds', formatWagerError('insufficient', eco.wallet, parsed.amount)));
        }

        const duel = createDiceDuel(guildId, message.author, targetUser, parsed.amount);
        return message.reply(buildDiceDuelPayload(duel.id, message.guild));
      }

      let pick = getDiceSideChoice(args[0]);
      let rawBet = args[1];
      if (!pick && args[0]) {
        const secondPick = getDiceSideChoice(args[1]);
        if (secondPick) {
          pick = secondPick;
          rawBet = args[0];
        } else {
          rawBet = args[0];
        }
      }
      if (!pick) pick = { type: 'high', label: 'High (4-6)' };

      const parsed = parseWagerAmount(rawBet, eco.wallet, { allowFree: true, defaultBet: args.length === 0 ? 0 : 100 });
      if (!parsed.ok) {
        return message.reply(cv2Error('Invalid Dice Wager', `Usage: **\`!dice <1-6|high|low|even|odd> [bet|all|half]\`** — ${formatWagerError(parsed.reason, eco.wallet)}`));
      }
      if (!parsed.isFree && parsed.amount > eco.wallet) {
        return message.reply(cv2Error('Insufficient Wallet Funds', formatWagerError('insufficient', eco.wallet, parsed.amount)));
      }

      const bet = parsed.isFree ? 0 : parsed.amount;
      if (bet > 0) db.removeWallet(guildId, message.author.id, bet);

      let roll = Math.floor(Math.random() * 6) + 1;
      const loadedDice = db.isUserBoosterActive(guildId, message.author.id, 'loaded_dice');
      const charm = db.isUserBoosterActive(guildId, message.author.id, 'gambler_charm');
      const buffNotes = [];

      if (loadedDice && !evalDiceSide(pick, roll) && Math.random() < 0.35) {
        const winningFaces = [1, 2, 3, 4, 5, 6].filter((n) => evalDiceSide(pick, n));
        if (winningFaces.length > 0) {
          roll = winningFaces[Math.floor(Math.random() * winningFaces.length)];
          buffNotes.push('Loaded Dice +Luck');
        }
      }

      const won = evalDiceSide(pick, roll);
      let payout = 0;
      if (bet > 0) {
        if (won) {
          const mult = pick.type === 'exact' ? 5.0 : 1.95;
          payout = Math.floor(bet * mult);
          if (charm) {
            payout = Math.floor(payout * 1.25);
            buffNotes.push('Gambler Charm +25%');
          }
          db.addWallet(guildId, message.author.id, payout);
          db.recordArcadeGame(guildId, message.author.id, 'dice', 'win', payout - bet);
          db.recordMinigameResult(guildId, message.author.id, 'dice', true, bet, payout);
        } else {
          db.recordArcadeGame(guildId, message.author.id, 'dice', 'loss', -bet);
          db.recordMinigameResult(guildId, message.author.id, 'dice', false, bet, 0);
        }
        db.flushSync();
      }

      const newEco = db.getUserEconomy(guildId, message.author.id);
      const statusEmoji = bet === 0 ? UPTIME_EMOJI : (won ? TICK_EMOJI : WRONG_EMOJI);
      const resultText = bet === 0
        ? `Rolled a **\`[ ${roll} ]\`** (Free Roll — pass a wager like **\`!dice ${pick.type === 'exact' ? pick.val : pick.type} 250\`** to bet coins!)`
        : won
          ? `Rolled **\`[ ${roll} ]\`** — **${pick.label} HIT!** Won **\`+${payout.toLocaleString()}\` Athena Coins**!${buffNotes.length ? ` (${buffNotes.join(', ')})` : ''}`
          : `Rolled **\`[ ${roll} ]\`** — **${pick.label} missed.** Lost **\`-${bet.toLocaleString()}\` coins**.`;

      return message.reply(sanitizeCV2Payload({
        components: [{
          type: 17,
          components: [
            {
              type: 10,
              content:
                `### ${getRandomHeadingGlyph()} Casino Dice Roll | ${statusEmoji}\n` +
                `> -# ${BULLET_EMOJI} **Player:** ${formatUserLink(message.author, message.guild)}\n` +
                `> -# ${BULLET_EMOJI} **Prediction:** \`${pick.label}\`${bet > 0 ? ` · **Wager:** \`${bet.toLocaleString()}\`` : ''}\n` +
                `> -# ${BULLET_EMOJI} ${resultText}\n` +
                `> -# ${BULLET_EMOJI} **Wallet:** \`${newEco.wallet.toLocaleString()}\` Athena Coins`
            },
            { type: 14, divider: true },
            { type: 10, content: `-# **Athena Arcade & Casino Matrix · Use !dice @user <bet> for 2d6 PvP Duels**` }
          ]
        }],
        flags: MessageFlags.IsComponentsV2
      }));
    }
  },

  // =========================================================================
  // 6. OWO ZOO (`!zoo [@user | shop | buy | crate | sell | team | train | feed | rename | dex | top]`)
  // =========================================================================
  {
    name: 'zoo',
    description: 'Manage your 58-species OwO Zoo: browse pets, shop, open crates, configure !team, train/feed, or !battle.',
    category: 'community',
    aliases: ['pets', 'menagerie'],
    slashHidden: true,
    async executePrefix(message, args) {
      if (!message.guild) return;
      const sub = (args[0] || '').toLowerCase();
      if (sub === 'shop' || sub === 'market' || sub === 'store') {
        return message.reply(buildZooShopPayload(message.guild.id, message.author, message.guild, resolveShopCategory(args[1]), 0));
      }
      if (sub === 'buy' || sub === 'adopt' || sub === 'purchase') return handleZooBuyCmd(message, args.slice(1));
      if (['crate', 'box', 'crates', 'open', 'hatch'].includes(sub)) return handleLootboxCmd(message, args.slice(1));
      if (sub === 'sell') return handleZooSellCmd(message, args.slice(1));
      if (sub === 'team' || sub === 'squad') return handleTeamCmd(message, args.slice(1));
      if (sub === 'train' || sub === 'lvl' || sub === 'level') return handleTrainCmd(message, args.slice(1));
      if (sub === 'feed' || sub === 'treat') return handleFeedCmd(message, args.slice(1));
      if (sub === 'rename' || sub === 'nick') return handleRenameCmd(message, args.slice(1));
      if (sub === 'top' || sub === 'lb' || sub === 'leaderboard') return handleZooLeaderboardCmd(message);
      if (['dex', 'book', 'zoodex', 'animals'].includes(sub)) {
        const targetDex = args[1] ? (await resolveGuildTargetUser(message, args[1])) || message.author : message.author;
        return message.reply(buildZoodexPayload(message.guild.id, message.author, targetDex, message.guild, 0));
      }

      const resolved = args.length > 0 ? await resolveGuildTargetUser(message, args[0]) : null;
      const target = resolved || message.author;
      return message.reply(buildZooPayload(message.guild.id, message.author, target, message.guild));
    }
  },

  // =========================================================================
  // 7. OWO BATTLE ARENA (`!battle [@user] [bet]`)
  // =========================================================================
  {
    name: 'battle',
    description: 'Turn-based OwO Squad Battle powered by your !zoo creatures & inventory gear (PvE Boss or @user PvP).',
    category: 'community',
    aliases: ['owobattle', 'arena', 'fight'],
    slashHidden: true,
    async executePrefix(message, args) {
      if (!message.guild) return;
      const guildId = message.guild.id;
      const targetUser = await resolveGuildTargetUser(message, args[0]);

      if (targetUser) {
        if (targetUser.id === message.author.id) {
          return message.reply(cv2Error('Invalid Opponent', `You cannot battle yourself! Run **\`!battle\`** solo to fight a Boss.`));
        }
        if (targetUser.bot) {
          const pve = createBattleGame(guildId, message.author, null, 0);
          return message.reply(buildBattlePayload(pve.id, message.guild));
        }

        const eco = db.getUserEconomy(guildId, message.author.id);
        const wagerArg = args.find((a) => !a.includes(targetUser.id));
        const parsed = parseWagerAmount(wagerArg, eco.wallet, { allowFree: true, defaultBet: 0 });
        if (!parsed.ok) {
          return message.reply(cv2Error('Invalid Battle Wager', formatWagerError(parsed.reason, eco.wallet)));
        }
        if (!parsed.isFree && parsed.amount > eco.wallet) {
          return message.reply(cv2Error('Insufficient Wallet Funds', formatWagerError('insufficient', eco.wallet, parsed.amount)));
        }

        const pvp = createBattleGame(guildId, message.author, targetUser, parsed.isFree ? 0 : parsed.amount);
        return message.reply(buildBattlePayload(pvp.id, message.guild));
      }

      const pve = createBattleGame(guildId, message.author, null, 0);
      return message.reply(buildBattlePayload(pve.id, message.guild));
    }
  },

  // =========================================================================
  // 8. SERVER LOTTERY (`!lottery [amount|all|half|draw]`)
  // =========================================================================
  {
    name: 'lottery',
    description: 'View the server Lottery jackpot, buy tickets with Athena Coins, or trigger a live draw.',
    category: 'community',
    aliases: ['lotto', 'lot'],
    slashHidden: true,
    async executePrefix(message, args) {
      if (!message.guild) return;
      const guildId = message.guild.id;
      const sub = (args[0] || '').toLowerCase();

      if (sub === 'draw') {
        const res = db.drawGuildLottery(guildId);
        if (!res.ok) {
          return message.reply(buildLotteryPayload(message.guild, message.author, `${WRONG_EMOJI} The lottery pot is currently empty — buy a ticket first!`));
        }
        const msg = res.solo
          ? (res.won
            ? `${TICK_EMOJI} **Lucky Solo Draw WIN!** ${formatUserLink(res.winnerId, message.guild)} won **\`+${res.payout.toLocaleString()}\` coins**!`
            : `${UPTIME_EMOJI} **Lucky Draw:** Returned **\`${res.payout.toLocaleString()}\`** consolation coins to ${formatUserLink(res.winnerId, message.guild)}.`)
          : `${TICK_EMOJI} **JACKPOT WINNER:** ${formatUserLink(res.winnerId, message.guild)} won **\`+${res.payout.toLocaleString()}\` coins** from \`${res.entrants}\` entrants!`;
        return message.reply(buildLotteryPayload(message.guild, message.author, msg));
      }

      const ticketArg = sub === 'buy' ? args[1] : args[0];
      if (ticketArg) {
        const eco = db.getUserEconomy(guildId, message.author.id);
        const parsed = parseWagerAmount(ticketArg, eco.wallet, { allowFree: false, defaultBet: 0 });
        if (!parsed.ok) {
          return message.reply(cv2Error('Invalid Lottery Amount', `Usage: **\`!lottery [amount|all|half|draw]\`** — ${formatWagerError(parsed.reason, eco.wallet)}`));
        }
        const res = db.buyLotteryTickets(guildId, message.author.id, parsed.amount);
        if (!res.ok) {
          return message.reply(cv2Error('Insufficient Wallet Funds', formatWagerError('insufficient', eco.wallet, parsed.amount)));
        }
        return message.reply(
          buildLotteryPayload(
            message.guild,
            message.author,
            `${TICK_EMOJI} ${formatUserLink(message.author, message.guild)} bought **\`${parsed.amount.toLocaleString()}\`** lottery ticket(s)!`
          )
        );
      }

      return message.reply(buildLotteryPayload(message.guild, message.author));
    }
  },

  // =========================================================================
  // 9. ROCK PAPER SCISSORS (`!rps [@user | bet]`)
  // =========================================================================
  {
    name: 'rps',
    description: 'Interactive Rock Paper Scissors with hidden PvP moves or instant Athena AI coin wagers.',
    category: 'community',
    aliases: ['rockpaperscissors'],
    slashHidden: true,
    async executePrefix(message, args) {
      if (!message.guild) return;
      const guildId = message.guild.id;
      const targetUser = await resolveGuildTargetUser(message, args[0]);

      if (targetUser) {
        if (targetUser.id === message.author.id) {
          return message.reply(cv2Error('Invalid Target', `Play solo with **\`!rps [bet]\`** or tag another member!`));
        }
        if (targetUser.bot) {
          const aiGame = createRpsGame(guildId, message.author, null, 0);
          return message.reply(buildRpsPayload(aiGame.id, message.guild));
        }
        const wagerArg = args.find((a) => !a.includes(targetUser.id));
        if (wagerArg) {
          return message.reply(cv2Error('Friendly PvP Mode', `PvP **\`!rps @user\`** is friendly & wager-free (no pre-escrow). For wagered PvP use **\`!battle @user <bet>\`** or **\`!dice @user <bet>\`**, or play solo **\`!rps ${wagerArg}\`** against Athena AI!`));
        }
        const pvp = createRpsGame(guildId, message.author, targetUser, 0);
        return message.reply(buildRpsPayload(pvp.id, message.guild));
      }

      const eco = db.getUserEconomy(guildId, message.author.id);
      const parsed = parseWagerAmount(args[0], eco.wallet, { allowFree: true, defaultBet: 0 });
      if (!parsed.ok) {
        return message.reply(cv2Error('Invalid RPS Wager', formatWagerError(parsed.reason, eco.wallet)));
      }
      if (!parsed.isFree && parsed.amount > eco.wallet) {
        return message.reply(cv2Error('Insufficient Wallet Funds', formatWagerError('insufficient', eco.wallet, parsed.amount)));
      }

      const bet = parsed.isFree ? 0 : parsed.amount;
      if (bet > 0) db.removeWallet(guildId, message.author.id, bet);
      const game = createRpsGame(guildId, message.author, null, bet);
      return message.reply(buildRpsPayload(game.id, message.guild));
    }
  },

  // =========================================================================
  // 10. CONNECT 4 (`!connect4 / !c4 [@user]`)
  // =========================================================================
  {
    name: 'connect4',
    description: 'Interactive 7x6 Connect 4 board with column drop buttons against Athena AI or `@user` PvP.',
    category: 'community',
    aliases: ['c4'],
    slashHidden: true,
    async executePrefix(message, args) {
      if (!message.guild) return;
      const guildId = message.guild.id;
      const targetUser = await resolveGuildTargetUser(message, args[0]);

      if (targetUser && targetUser.id === message.author.id) {
        return message.reply(cv2Error('Invalid Target', `Tag another member for PvP or run **\`!c4\`** solo against Athena AI!`));
      }

      const opponent = targetUser || message.client?.user || null;
      const game = createConnect4Game(guildId, message.author, opponent);
      return message.reply(buildConnect4Payload(game.id, message.guild));
    }
  },

  // =========================================================================
  // 11. CASINO & OWO ARCADE HUB (`!casino` / `!games`)
  // =========================================================================
  {
    name: 'casino',
    description: 'Open the Athena Arcade & Casino Quick-Launch Hub (Mines, Crash, High-Low, Scratch, Zoo, Battle & OwO Games).',
    category: 'community',
    aliases: ['games'],
    slashHidden: true,
    async executePrefix(message) {
      if (!message.guild) return;
      const eco = db.getUserEconomy(message.guild.id, message.author.id);
      const zoo = db.getUserZoo(message.guild.id, message.author.id);
      const lot = db.getGuildLottery(message.guild.id);
      const zooTotal = Object.values(zoo.animals || {}).reduce((a, b) => a + (Number(b?.count) || 0), 0);

      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('cas:hub:mines:launch').setLabel('💣 Mines 4x4').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId('cas:hub:zoo:launch').setLabel('🐾 OwO Zoo').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('cas:hub:battle:launch').setLabel('⚔️ Battle').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('cas:hub:lottery:launch').setLabel('🎟️ Lottery').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('cas:hub:c4:launch').setLabel('🔴 Connect 4').setStyle(ButtonStyle.Secondary)
      );

      return message.reply(sanitizeCV2Payload({
        components: [{
          type: 17,
          components: [
            {
              type: 10,
              content:
                `### ${getRandomHeadingGlyph()} Athena Arcade & Casino Hub | ${UPTIME_EMOJI}\n` +
                `> -# ${BULLET_EMOJI} **Player:** ${formatUserLink(message.author, message.guild)} · **Wallet:** \`${eco.wallet.toLocaleString()}\` Coins · **Zoo Pets:** \`${zooTotal}\`\n` +
                `> -# ${BULLET_EMOJI} **Server Lottery Pot:** \`${(lot.pot || 0).toLocaleString()}\` Coins · Use **\`all\`**, **\`half\`**, **\`1k\`**, or **\`free\`** in wagers!`
            },
            { type: 14, divider: true },
            {
              type: 10,
              content:
                `> -# ${BULLET_EMOJI} **Minesweeper & Crash:** \`!mines [bet|free] [bombs]\` · \`!crash <bet>\` · \`!highlow <bet>\` · \`!scratch <bet>\`\n` +
                `> -# ${BULLET_EMOJI} **OwO Zoo & Pet Sanctum:** \`!hunt\` / \`!fish\` / \`!zooshop\` / \`!lootbox\` -> \`!zoo\` -> \`!team\` / \`!train\` / \`!feedpet\` -> \`!battle\`\n` +
                `> -# ${BULLET_EMOJI} **Table & Board:** \`!bj [bet]\` · \`!roul <bet> <space>\` · \`!cf <bet|all>\` · \`!slots <bet|all>\` · \`!dice\` · \`!rps\` · \`!c4\` · \`!ttt\``
            },
            { type: 14, divider: true },
            row.toJSON(),
            { type: 14, divider: true },
            { type: 10, content: `-# **Boost Odds with !shop Luck Charms · View !arcadestats or !gamestats**` }
          ]
        }],
        flags: MessageFlags.IsComponentsV2
      }));
    }
  },

  // =========================================================================
  // 12. OWO PET SHOP (`!zooshop [starter|rare|sanctum|crates]`)
  // =========================================================================
  {
    name: 'zooshop',
    description: 'Browse and adopt 18+ OwO companions & 3 Habitat Crates with Athena Coins.',
    category: 'community',
    aliases: ['petshop', 'zshop'],
    slashHidden: true,
    async executePrefix(message, args) {
      if (!message.guild) return;
      return message.reply(buildZooShopPayload(message.guild.id, message.author, message.guild, resolveShopCategory(args[0]), 0));
    }
  },

  // =========================================================================
  // 13. BUY ZOO PET OR CRATE (`!zoobuy <animal|crate> [qty]`)
  // =========================================================================
  {
    name: 'zoobuy',
    description: 'Purchase an animal or Habitat Crate directly for your OwO Zoo (!zoobuy fox 2).',
    category: 'community',
    aliases: ['buypet', 'zbuy'],
    slashHidden: true,
    async executePrefix(message, args) {
      if (!message.guild) return;
      return handleZooBuyCmd(message, args);
    }
  },

  // =========================================================================
  // 14. OWO HABITAT CRATES (`!lootbox <wild|abyss|celestial> [qty]`)
  // =========================================================================
  {
    name: 'lootbox',
    description: 'Purchase and open OwO Habitat Crates to hatch Rare, Epic, Mythical, or Legendary beasts.',
    category: 'community',
    aliases: ['zoobox', 'petbox', 'cratepet'],
    slashHidden: true,
    async executePrefix(message, args) {
      if (!message.guild) return;
      return handleLootboxCmd(message, args);
    }
  },

  // =========================================================================
  // 15. OWO ZOODEX ENCYCLOPEDIA (`!zoodex [@user]`)
  // =========================================================================
  {
    name: 'zoodex',
    description: 'View your OwO Zoodex discovery progress across all 58 species and 6 rarity tiers.',
    category: 'community',
    aliases: ['zodex', 'animals', 'petdex', 'zoobook'],
    slashHidden: true,
    async executePrefix(message, args) {
      if (!message.guild) return;
      const target = args.length > 0 ? (await resolveGuildTargetUser(message, args[0])) || message.author : message.author;
      return message.reply(buildZoodexPayload(message.guild.id, message.author, target, message.guild, 0));
    }
  },

  // =========================================================================
  // 16. OWO BATTLE SQUAD (`!team [set <pets...> | auto]`)
  // =========================================================================
  {
    name: 'team',
    description: 'View or customize your active 3-creature OwO Battle Squad (!team set kirin, owl, bear).',
    category: 'community',
    aliases: ['squad', 'zteam'],
    slashHidden: true,
    async executePrefix(message, args) {
      if (!message.guild) return;
      return handleTeamCmd(message, args);
    }
  },

  // =========================================================================
  // 17. TRAIN ZOO PET (`!train [pet] [pro]`)
  // =========================================================================
  {
    name: 'train',
    description: 'Train a companion in your Zoo (+XP / Level up up to Lv.50 to boost Battle Power).',
    category: 'community',
    aliases: ['pettrain', 'levelpet'],
    slashHidden: true,
    async executePrefix(message, args) {
      if (!message.guild) return;
      return handleTrainCmd(message, args);
    }
  },

  // =========================================================================
  // 18. FEED ZOO PET (`!feedpet [pet] [qty]`)
  // =========================================================================
  {
    name: 'feedpet',
    description: 'Feed a Zoo pet with a 50-coin Gourmet Treat for +Bond (up to ❤️100) and +XP.',
    category: 'community',
    aliases: ['petfeed', 'pettreat'],
    slashHidden: true,
    async executePrefix(message, args) {
      if (!message.guild) return;
      return handleFeedCmd(message, args);
    }
  },

  // =========================================================================
  // 19. RENAME ZOO PET (`!renamepet <pet> <nickname>`)
  // =========================================================================
  {
    name: 'renamepet',
    description: 'Give any animal in your OwO Zoo a custom nickname (!renamepet fox Frosty).',
    category: 'community',
    aliases: ['petname', 'nickpet'],
    slashHidden: true,
    async executePrefix(message, args) {
      if (!message.guild) return;
      return handleRenameCmd(message, args);
    }
  }
];
