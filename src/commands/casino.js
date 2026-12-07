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
  // 6. OWO ZOO (`!zoo [@user]`)
  // =========================================================================
  {
    name: 'zoo',
    description: 'Inspect your OwO Menagerie captured from !hunt & !fish, sell creatures for coins, or enter !battle.',
    category: 'community',
    aliases: ['pets', 'menagerie'],
    slashHidden: true,
    async executePrefix(message, args) {
      if (!message.guild) return;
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
                `> -# ${BULLET_EMOJI} **OwO Classics:** \`!hunt\` / \`!fish\` -> \`!zoo\` -> \`!battle [@user] [bet]\` · \`!cf <bet|all>\` · \`!slots <bet|all>\`\n` +
                `> -# ${BULLET_EMOJI} **Table & Board:** \`!bj [bet]\` · \`!roul <bet> <space>\` · \`!dice [pick|@user] [bet]\` · \`!rps [@user|bet]\` · \`!c4 [@user]\` · \`!ttt @user\``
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
  }
];
