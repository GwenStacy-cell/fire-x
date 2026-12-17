import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from 'discord.js';
import db from '../database.js';
import { sanitizeCV2Payload } from '../cv2.js';
import { formatUserLink } from './helpers.js';
import {
  ZOO_SPECIES,
  ZOO_CRATES,
  getShopCatalogAnimals
} from './zooCatalog.js';
import {
  TICK_EMOJI,
  WRONG_EMOJI,
  WARN_EMOJI,
  BULLET_EMOJI,
  UPTIME_EMOJI,
  getRandomHeadingGlyph
} from './emojis.js';

export const casGames = new Map();

// Prune abandoned game sessions older than 15 minutes
setInterval(() => {
  const now = Date.now();
  for (const [id, game] of casGames.entries()) {
    if (now - (game.updatedAt || game.createdAt || 0) > 15 * 60 * 1000) {
      casGames.delete(id);
    }
  }
}, 5 * 60 * 1000).unref();

function makeGameId(prefix) {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function gameExpiredPayload(title = 'Game Expired') {
  return sanitizeCV2Payload({
    components: [{
      type: 17,
      components: [{
        type: 10,
        content: `### ${getRandomHeadingGlyph()} ${title} | ${WARN_EMOJI}\n> -# ${BULLET_EMOJI} This interactive game session has expired. Start a fresh round anytime!`
      }]
    }],
    flags: MessageFlags.IsComponentsV2
  });
}

// =========================================================================
// SHARED WAGER & BOOSTER HELPERS
// =========================================================================

export function parseWagerAmount(rawArg, wallet = 0, { allowFree = false, defaultBet = 0, maxBet = 500_000 } = {}) {
  const w = Math.max(0, Math.floor(Number(wallet) || 0));
  const raw = String(rawArg ?? '').trim().toLowerCase();

  if (!raw) {
    if (defaultBet > 0 && w >= defaultBet) return { ok: true, amount: defaultBet, isFree: false };
    if (allowFree) return { ok: true, amount: 0, isFree: true };
    return { ok: false, reason: 'missing' };
  }

  if (allowFree && (raw === 'free' || raw === 'practice' || raw === '0')) {
    return { ok: true, amount: 0, isFree: true };
  }
  if (raw === 'all' || raw === 'max') {
    if (w <= 0) return { ok: false, reason: 'empty_wallet' };
    return { ok: true, amount: Math.min(w, maxBet), isFree: false, isAll: true };
  }
  if (raw === 'half' || raw === '50%') {
    const half = Math.floor(w / 2);
    if (half <= 0) return { ok: false, reason: 'empty_wallet' };
    return { ok: true, amount: Math.min(half, maxBet), isFree: false };
  }

  const suffixMatch = raw.match(/^(\d+(?:\.\d+)?)\s*(k|m)?$/i);
  if (!suffixMatch) return { ok: false, reason: 'invalid' };

  let num = Number(suffixMatch[1]);
  const sfx = (suffixMatch[2] || '').toLowerCase();
  if (sfx === 'k') num *= 1_000;
  else if (sfx === 'm') num *= 1_000_000;

  const amount = Math.floor(num);
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, reason: 'invalid' };
  }
  return { ok: true, amount: Math.min(amount, maxBet), isFree: false };
}

function getLuckModifiers(guildId, userId) {
  return {
    clover: db.isUserBoosterActive(guildId, userId, 'lucky_clover'),
    horseshoe: db.isUserBoosterActive(guildId, userId, 'golden_horseshoe'),
    charm: db.isUserBoosterActive(guildId, userId, 'gambler_charm'),
    magnet: db.isUserBoosterActive(guildId, userId, 'coin_magnet'),
    dice: db.isUserBoosterActive(guildId, userId, 'loaded_dice')
  };
}

function payoutWinner(guildId, userId, gameKey, rawPayout, bet) {
  const mods = getLuckModifiers(guildId, userId);
  let payout = Math.max(0, Math.floor(rawPayout));
  const buffNotes = [];
  if (payout > 0 && mods.charm) {
    payout = Math.floor(payout * 1.25);
    buffNotes.push("Gambler's Charm (+25%)");
  }
  if (payout > 0 && mods.dice && (gameKey === 'dice' || gameKey === 'crash' || gameKey === 'highlow')) {
    payout = Math.floor(payout * 1.15);
    buffNotes.push('Loaded Dice (+15%)');
  }
  if (mods.magnet && payout > 0) {
    payout += 35;
    buffNotes.push('Coin Magnet (+35)');
  }

  if (payout > 0) db.addWallet(guildId, userId, payout);
  const net = payout - bet;
  db.recordArcadeGame(guildId, userId, gameKey, 'win', net);
  db.recordMinigameResult(guildId, userId, gameKey, true, payout);
  db.flushSync();
  return { payout, net, buffNotes };
}

function recordGameLoss(guildId, userId, gameKey, bet) {
  db.recordArcadeGame(guildId, userId, gameKey, 'loss', -bet);
  db.recordMinigameResult(guildId, userId, gameKey, false, bet);
  db.flushSync();
}

// =========================================================================
// 1. CASINO MINES GAME (`!mines` / `!minesweeper`) — 4x4 Interactive Grid
// =========================================================================

export function calcMinesMultiplier(safeRevealed, bombs) {
  if (safeRevealed <= 0) return 1.0;
  const total = 16;
  const clampedBombs = Math.max(1, Math.min(10, bombs));
  let fair = 1.0;
  for (let i = 0; i < safeRevealed; i++) {
    const denom = total - clampedBombs - i;
    if (denom <= 0) break;
    fair *= (total - i) / denom;
  }
  return Math.max(1.05, Number((fair * 0.98).toFixed(2)));
}

export function createMinesGame(guildId, user, bet = 0, bombs = 3) {
  const clampedBombs = Math.max(1, Math.min(10, Number(bombs) || 3));
  const indices = Array.from({ length: 16 }, (_, i) => i);
  for (let i = indices.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [indices[i], indices[j]] = [indices[j], indices[i]];
  }
  const mineSet = new Set(indices.slice(0, clampedBombs));
  const game = {
    id: makeGameId('mines'),
    type: 'mines',
    guildId: String(guildId),
    userId: user.id,
    user,
    bet: Math.max(0, Math.floor(bet)),
    bombs: clampedBombs,
    safeTarget: 16 - clampedBombs,
    mineSet,
    revealed: Array(16).fill(false),
    safeCount: 0,
    hitIdx: -1,
    status: 'playing', // 'playing' | 'cashed' | 'busted' | 'won'
    payout: 0,
    buffNotes: [],
    createdAt: Date.now(),
    updatedAt: Date.now()
  };
  casGames.set(game.id, game);
  return game;
}

export function buildMinesPayload(gameId, guild = null) {
  const game = casGames.get(gameId);
  if (!game) return gameExpiredPayload('Mines Game Expired');

  const isEnded = game.status !== 'playing';
  const mult = calcMinesMultiplier(game.safeCount, game.bombs);
  const nextMult = calcMinesMultiplier(game.safeCount + 1, game.bombs);
  const potentialWin = game.bet > 0 ? Math.floor(game.bet * mult) : 0;

  const rows = [];
  for (let r = 0; r < 4; r++) {
    const row = new ActionRowBuilder();
    for (let c = 0; c < 4; c++) {
      const idx = r * 4 + c;
      const isMine = game.mineSet.has(idx);
      const isOpen = game.revealed[idx];
      const btn = new ButtonBuilder()
        .setCustomId(`cas:mines:${game.id}:pick:${idx}`)
        .setDisabled(isEnded || isOpen);

      if (!isEnded) {
        if (isOpen) {
          btn.setLabel('💎').setStyle(ButtonStyle.Success);
        } else {
          btn.setLabel('·').setStyle(ButtonStyle.Secondary);
        }
      } else {
        if (idx === game.hitIdx) {
          btn.setLabel('💥').setStyle(ButtonStyle.Danger);
        } else if (isMine) {
          btn.setLabel('💣').setStyle(ButtonStyle.Danger);
        } else if (isOpen) {
          btn.setLabel('💎').setStyle(ButtonStyle.Success);
        } else {
          btn.setLabel('◽').setStyle(ButtonStyle.Secondary);
        }
      }
      row.addComponents(btn);
    }
    rows.push(row.toJSON());
  }

  const ctrlRow = new ActionRowBuilder();
  if (!isEnded) {
    ctrlRow.addComponents(
      new ButtonBuilder()
        .setCustomId(`cas:mines:${game.id}:cashout`)
        .setLabel(game.bet > 0 ? `Cash Out (${potentialWin.toLocaleString()} · ${mult}x)` : `Finish (${game.safeCount}/${game.safeTarget})`)
        .setStyle(ButtonStyle.Primary)
        .setDisabled(game.safeCount === 0)
    );
  } else {
    ctrlRow.addComponents(
      new ButtonBuilder()
        .setCustomId(`cas:mines:${game.id}:replay`)
        .setLabel(game.bet > 0 ? `Play Again (${game.bet.toLocaleString()})` : 'Play Again')
        .setStyle(ButtonStyle.Secondary)
    );
  }
  rows.push(ctrlRow.toJSON());

  const playerLink = formatUserLink(game.user, guild);
  let header = `Minesweeper Casino | ${UPTIME_EMOJI}`;
  let statusLine = `> -# ${BULLET_EMOJI} **Gems Found:** \`${game.safeCount}/${game.safeTarget}\` · **Multiplier:** \`${mult}x\` *(Next: \`${nextMult}x\`)*`;

  if (game.status === 'busted') {
    header = `BOOM! Hit a Mine | ${WRONG_EMOJI}`;
    statusLine = game.bet > 0
      ? `> -# ${BULLET_EMOJI} **Lost:** \`-${game.bet.toLocaleString()}\` Athena Coins on tile #${game.hitIdx + 1}.`
      : `> -# ${BULLET_EMOJI} Hit a hidden bomb after revealing \`${game.safeCount}\` safe gem(s).`;
  } else if (game.status === 'cashed' || game.status === 'won') {
    header = game.status === 'won' ? `Perfect Mine Clear! | ${TICK_EMOJI}` : `Cashed Out Safe! | ${TICK_EMOJI}`;
    const buffText = game.buffNotes.length ? ` *(${game.buffNotes.join(', ')})*` : '';
    statusLine = game.bet > 0
      ? `> -# ${BULLET_EMOJI} **Cashed Out:** **\`+${game.payout.toLocaleString()}\` coins** at **\`${mult}x\`**${buffText}`
      : `> -# ${BULLET_EMOJI} Cleared **${game.safeCount}/${game.safeTarget}** safe tiles at **\`${mult}x\`**!`;
  }

  return sanitizeCV2Payload({
    components: [{
      type: 17,
      components: [
        {
          type: 10,
          content:
            `### ${getRandomHeadingGlyph()} ${header}\n` +
            `> -# ${BULLET_EMOJI} **Player:** ${playerLink} · **Bet:** \`${game.bet > 0 ? game.bet.toLocaleString() : 'Free'}\` · **Bombs:** \`${game.bombs}/16\`\n` +
            statusLine
        },
        { type: 14, divider: true },
        ...rows,
        { type: 14, divider: true },
        { type: 10, content: `-# **Athena Arcade & Casino Matrix · Mines (4x4)**` }
      ]
    }],
    flags: MessageFlags.IsComponentsV2
  });
}

// =========================================================================
// 2. CRASH ROCKET ENGINE (`!crash` / `!rocket`)
// =========================================================================

const CRASH_MULTS = [1.25, 1.55, 2.00, 2.65, 3.50, 4.75, 6.50, 9.00, 13.00, 20.00];

export function createCrashGame(guildId, user, bet) {
  const mods = getLuckModifiers(guildId, user.id);
  const surviveProb = Math.min(0.86, 0.72 + (mods.clover ? 0.06 : 0) + (mods.horseshoe ? 0.08 : 0));
  let crashStep = 0;
  while (crashStep < CRASH_MULTS.length && Math.random() < surviveProb) {
    crashStep++;
  }
  const game = {
    id: makeGameId('crash'),
    type: 'crash',
    guildId: String(guildId),
    userId: user.id,
    user,
    bet: Math.floor(bet),
    step: 0, // 0 = pad, 1..10 = CRASH_MULTS[step-1]
    crashStep,
    status: 'flying', // 'flying' | 'cashed' | 'crashed'
    payout: 0,
    buffNotes: [],
    createdAt: Date.now(),
    updatedAt: Date.now()
  };
  casGames.set(game.id, game);
  return game;
}

export function buildCrashPayload(gameId, guild = null) {
  const game = casGames.get(gameId);
  if (!game) return gameExpiredPayload('Crash Game Expired');

  const curMult = game.step > 0 ? CRASH_MULTS[game.step - 1] : 1.00;
  const nextMult = game.step < CRASH_MULTS.length ? CRASH_MULTS[game.step] : CRASH_MULTS[CRASH_MULTS.length - 1];
  const isEnded = game.status !== 'flying';
  const playerLink = formatUserLink(game.user, guild);

  const track = CRASH_MULTS.slice(0, 8).map((m, idx) => {
    const num = idx + 1;
    if (game.status === 'crashed' && num === game.step) return `💥**${m}x**`;
    if (num <= game.step) return `🚀\`${m}x\``;
    return `▫️${m}x`;
  }).join(' ');

  let header = `Rocket Crash Multiplier | ${UPTIME_EMOJI}`;
  let statusLine = `> -# ${BULLET_EMOJI} **Altitude:** \`${curMult.toFixed(2)}x\` *(Next Stage: \`${nextMult.toFixed(2)}x\` · Cashable: \`${Math.floor(game.bet * curMult).toLocaleString()}\`)*`;

  if (game.status === 'crashed') {
    header = `Rocket Crashed at ${curMult.toFixed(2)}x! | ${WRONG_EMOJI}`;
    statusLine = `> -# ${BULLET_EMOJI} **Lost:** \`-${game.bet.toLocaleString()}\` Athena Coins. The engine exploded before cashout!`;
  } else if (game.status === 'cashed') {
    header = `Cashed Out at ${curMult.toFixed(2)}x! | ${TICK_EMOJI}`;
    const buffStr = game.buffNotes.length ? ` *(${game.buffNotes.join(', ')})*` : '';
    statusLine = `> -# ${BULLET_EMOJI} **Payout:** **\`+${game.payout.toLocaleString()}\` Athena Coins**${buffStr}`;
  }

  const row = new ActionRowBuilder();
  if (!isEnded) {
    row.addComponents(
      new ButtonBuilder().setCustomId(`cas:crash:${game.id}:climb`).setLabel(`Climb to ${nextMult.toFixed(2)}x`).setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`cas:crash:${game.id}:cash`).setLabel(`Cash Out (${Math.floor(game.bet * curMult).toLocaleString()})`).setStyle(ButtonStyle.Success).setDisabled(game.step === 0)
    );
  } else {
    row.addComponents(
      new ButtonBuilder().setCustomId(`cas:crash:${game.id}:replay`).setLabel(`Launch Again (${game.bet.toLocaleString()})`).setStyle(ButtonStyle.Secondary)
    );
  }

  return sanitizeCV2Payload({
    components: [{
      type: 17,
      components: [
        {
          type: 10,
          content:
            `### ${getRandomHeadingGlyph()} ${header}\n` +
            `> -# ${BULLET_EMOJI} **Pilot:** ${playerLink} · **Wager:** \`${game.bet.toLocaleString()}\` coins\n` +
            `${statusLine}\n\n${track}`
        },
        { type: 14, divider: true },
        row.toJSON(),
        { type: 14, divider: true },
        { type: 10, content: `-# **Athena Arcade & Casino Matrix · Rocket Crash**` }
      ]
    }],
    flags: MessageFlags.IsComponentsV2
  });
}

// =========================================================================
// 3. HIGH-LOW STREAK CARDS (`!highlow` / `!hilo` / `!hl`)
// =========================================================================

const CARD_SUITS = ['♠', '♥', '♦', '♣'];
const CARD_RANKS = [
  { label: '2', val: 2 }, { label: '3', val: 3 }, { label: '4', val: 4 }, { label: '5', val: 5 },
  { label: '6', val: 6 }, { label: '7', val: 7 }, { label: '8', val: 8 }, { label: '9', val: 9 },
  { label: '10', val: 10 }, { label: 'J', val: 11 }, { label: 'Q', val: 12 }, { label: 'K', val: 13 }, { label: 'A', val: 14 }
];

function drawCard() {
  const s = CARD_SUITS[Math.floor(Math.random() * CARD_SUITS.length)];
  const r = CARD_RANKS[Math.floor(Math.random() * CARD_RANKS.length)];
  return { display: `${r.label}${s}`, val: r.val };
}

export function createHighLowGame(guildId, user, bet) {
  const game = {
    id: makeGameId('hl'),
    type: 'highlow',
    guildId: String(guildId),
    userId: user.id,
    user,
    bet: Math.floor(bet),
    currentCard: drawCard(),
    nextCard: null,
    streak: 0,
    mult: 1.0,
    lastNote: 'Predict whether the next card will be Higher, Lower, or Exact Same!',
    status: 'playing', // 'playing' | 'cashed' | 'lost'
    payout: 0,
    buffNotes: [],
    createdAt: Date.now(),
    updatedAt: Date.now()
  };
  casGames.set(game.id, game);
  return game;
}

export function buildHighLowPayload(gameId, guild = null) {
  const game = casGames.get(gameId);
  if (!game) return gameExpiredPayload('High-Low Expired');

  const isEnded = game.status !== 'playing';
  const playerLink = formatUserLink(game.user, guild);
  const potential = Math.floor(game.bet * game.mult);

  let header = `High-Low Streak Table | ${UPTIME_EMOJI}`;
  if (game.status === 'cashed') header = `High-Low Cashed Out! | ${TICK_EMOJI}`;
  else if (game.status === 'lost') header = `High-Low Missed! | ${WRONG_EMOJI}`;

  const row = new ActionRowBuilder();
  if (!isEnded) {
    row.addComponents(
      new ButtonBuilder().setCustomId(`cas:hl:${game.id}:high`).setLabel('Higher').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`cas:hl:${game.id}:low`).setLabel('Lower').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`cas:hl:${game.id}:same`).setLabel('Same (5x)').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`cas:hl:${game.id}:cash`).setLabel(`Cash Out (${potential.toLocaleString()})`).setStyle(ButtonStyle.Success).setDisabled(game.streak === 0)
    );
  } else {
    row.addComponents(
      new ButtonBuilder().setCustomId(`cas:hl:${game.id}:replay`).setLabel(`Play Again (${game.bet.toLocaleString()})`).setStyle(ButtonStyle.Secondary)
    );
  }

  return sanitizeCV2Payload({
    components: [{
      type: 17,
      components: [
        {
          type: 10,
          content:
            `### ${getRandomHeadingGlyph()} ${header}\n` +
            `> -# ${BULLET_EMOJI} **Player:** ${playerLink} · **Bet:** \`${game.bet.toLocaleString()}\` · **Streak:** \`${game.streak}\` (\`${game.mult.toFixed(2)}x\`)\n` +
            `> -# ${BULLET_EMOJI} **Current Card:** **\`[ ${game.currentCard.display} ]\`**${game.nextCard ? ` · **Drawn:** **\`[ ${game.nextCard.display} ]\`**` : ''}\n` +
            `> -# ${game.lastNote}`
        },
        { type: 14, divider: true },
        row.toJSON(),
        { type: 14, divider: true },
        { type: 10, content: `-# **Athena Arcade & Casino Matrix · High-Low Cards**` }
      ]
    }],
    flags: MessageFlags.IsComponentsV2
  });
}

// =========================================================================
// 4. SCRATCH-OFF TICKET (`!scratch` / `!scratchcard`) — 3x3 Interactive
// =========================================================================

const SCRATCH_PRIZES = [
  { icon: '💎', mult: 10, weight: 8 },
  { icon: '👑', mult: 5, weight: 16 },
  { icon: '🍀', mult: 3, weight: 24 },
  { icon: '🪙', mult: 2, weight: 32 },
  { icon: '🪨', mult: 0, weight: 20 }
];

function generateScratchBoard(guildId, userId) {
  const mods = getLuckModifiers(guildId, userId);
  const winBias = 0.40 + (mods.clover ? 0.08 : 0) + (mods.horseshoe ? 0.10 : 0);
  const board = [];
  if (Math.random() < winBias) {
    // Seed a guaranteed winning 3-of-a-kind among non-rock prizes
    const pool = SCRATCH_PRIZES.filter(p => p.mult > 0);
    const totalW = pool.reduce((s, p) => s + p.weight, 0);
    let r = Math.random() * totalW;
    let chosen = pool[pool.length - 1];
    for (const p of pool) {
      r -= p.weight;
      if (r <= 0) { chosen = p; break; }
    }
    board.push(chosen.icon, chosen.icon, chosen.icon);
  }
  while (board.length < 9) {
    const pick = SCRATCH_PRIZES[Math.floor(Math.random() * SCRATCH_PRIZES.length)].icon;
    board.push(pick);
  }
  for (let i = board.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [board[i], board[j]] = [board[j], board[i]];
  }
  return board;
}

function evalScratchBoard(board) {
  const counts = {};
  for (const icon of board) counts[icon] = (counts[icon] || 0) + 1;
  let bestMult = 0;
  let matchIcon = null;
  for (const prize of SCRATCH_PRIZES) {
    if (prize.mult > 0 && (counts[prize.icon] || 0) >= 3 && prize.mult > bestMult) {
      bestMult = prize.mult;
      matchIcon = prize.icon;
    }
  }
  if (bestMult === 0 && (counts['💎'] || 0) >= 2) {
    bestMult = 1.25;
    matchIcon = '💎x2';
  }
  return { mult: bestMult, matchIcon };
}

export function createScratchGame(guildId, user, bet) {
  const game = {
    id: makeGameId('scr'),
    type: 'scratch',
    guildId: String(guildId),
    userId: user.id,
    user,
    bet: Math.floor(bet),
    board: generateScratchBoard(guildId, user.id),
    revealed: Array(9).fill(false),
    status: 'playing', // 'playing' | 'done'
    resultMult: 0,
    matchIcon: null,
    payout: 0,
    buffNotes: [],
    createdAt: Date.now(),
    updatedAt: Date.now()
  };
  casGames.set(game.id, game);
  return game;
}

export function buildScratchPayload(gameId, guild = null) {
  const game = casGames.get(gameId);
  if (!game) return gameExpiredPayload('Scratch Card Expired');

  const isDone = game.status === 'done';
  const rows = [];
  for (let r = 0; r < 3; r++) {
    const row = new ActionRowBuilder();
    for (let c = 0; c < 3; c++) {
      const idx = r * 3 + c;
      const open = game.revealed[idx] || isDone;
      const icon = game.board[idx];
      const btn = new ButtonBuilder()
        .setCustomId(`cas:scr:${game.id}:tile:${idx}`)
        .setLabel(open ? icon : '❓')
        .setStyle(open ? (icon === '🪨' ? ButtonStyle.Secondary : ButtonStyle.Success) : ButtonStyle.Secondary)
        .setDisabled(isDone || game.revealed[idx]);
      row.addComponents(btn);
    }
    rows.push(row.toJSON());
  }

  const ctrlRow = new ActionRowBuilder().addComponents(
    !isDone
      ? new ButtonBuilder().setCustomId(`cas:scr:${game.id}:all`).setLabel('Reveal All').setStyle(ButtonStyle.Primary)
      : new ButtonBuilder().setCustomId(`cas:scr:${game.id}:replay`).setLabel(`New Ticket (${game.bet.toLocaleString()})`).setStyle(ButtonStyle.Secondary)
  );
  rows.push(ctrlRow.toJSON());

  const playerLink = formatUserLink(game.user, guild);
  let header = `Lucky Scratch-Off Ticket | ${UPTIME_EMOJI}`;
  let statusLine = `> -# ${BULLET_EMOJI} Match **3 icons** (` + '`💎 10x · 👑 5x · 🍀 3x · 🪙 2x`' + `) — scratch tiles below!`;

  if (isDone) {
    if (game.resultMult > 0) {
      header = `Scratch Jackpot (${game.matchIcon} · ${game.resultMult}x)! | ${TICK_EMOJI}`;
      const buffText = game.buffNotes.length ? ` *(${game.buffNotes.join(', ')})*` : '';
      statusLine = `> -# ${BULLET_EMOJI} **Prize Won:** **\`+${game.payout.toLocaleString()}\` Athena Coins**${buffText}`;
    } else {
      header = `No Match Found | ${WRONG_EMOJI}`;
      statusLine = `> -# ${BULLET_EMOJI} **Result:** \`-${game.bet.toLocaleString()}\` coins. Better luck next ticket!`;
    }
  }

  return sanitizeCV2Payload({
    components: [{
      type: 17,
      components: [
        {
          type: 10,
          content:
            `### ${getRandomHeadingGlyph()} ${header}\n` +
            `> -# ${BULLET_EMOJI} **Player:** ${playerLink} · **Ticket Cost:** \`${game.bet.toLocaleString()}\` coins\n` +
            statusLine
        },
        { type: 14, divider: true },
        ...rows,
        { type: 14, divider: true },
        { type: 10, content: `-# **Athena Arcade & Casino Matrix · Scratch-Off**` }
      ]
    }],
    flags: MessageFlags.IsComponentsV2
  });
}

// =========================================================================
// 5. OWO-STYLE ZOO & SQUAD BATTLE (`!zoo`, `!battle`)
// =========================================================================

export function buildZooPayload(guildId, viewerUser, targetUser, guild = null, notice = null, page = 0) {
  const z = db.getUserZoo(guildId, targetUser.id);
  const { squad, totalPower, isPinned } = db.getZooBattleSquad(guildId, targetUser.id);
  const entries = Object.entries(z.animals || {}).filter(([, e]) => (e?.count || 0) > 0);
  const targetLink = formatUserLink(targetUser, guild);
  const isOwner = viewerUser.id === targetUser.id;
  const discoveredCount = Array.isArray(z.discovered) ? z.discovered.length : entries.length;

  const perPage = 8;
  const totalPages = Math.max(1, Math.ceil(entries.length / perPage));
  const curPage = Math.max(0, Math.min(totalPages - 1, Number(page) || 0));

  let collectionText = `> -# *No creatures yet! Run \`!hunt\`, \`!fish\`, or click **🛒 Pet Shop** (` + '`!zooshop`' + `) to buy companions!*`;
  if (entries.length > 0) {
    const sorted = entries.sort((a, b) => (b[1].value || 0) - (a[1].value || 0));
    const slice = sorted.slice(curPage * perPage, curPage * perPage + perPage);
    collectionText = slice.map(([name, meta]) => {
      const sp = ZOO_SPECIES.find((s) => s.name === name);
      const pwr = sp
        ? Math.round(sp.basePower * (1 + ((meta.level || 1) - 1) * 0.14) + Math.min(45, Math.floor((meta.bond || 0) / 3)) + Math.min(35, ((meta.count || 1) - 1) * 3))
        : Math.max(15, Math.round(Math.sqrt(meta.value || 80) * 2.2));
      const nick = meta.nickname ? `"${meta.nickname}" ` : '';
      return `> ${BULLET_EMOJI} ${meta.emoji || '🐾'} ${nick}**${name}** \`×${meta.count}\` · \`Lv.${meta.level || 1} | ❤️${meta.bond || 0} | ${pwr} PWR\` (\`${meta.tier}\`)`;
    }).join('\n');
    if (totalPages > 1) {
      collectionText += `\n> -# *Page ${curPage + 1}/${totalPages} (${entries.length} species owned)*`;
    }
  }

  const squadText = squad.length > 0
    ? squad.map((s) => `${s.emoji} **${s.nickname || s.name}** (\`Lv.${s.level} · ${s.power} PWR\`)`).join(' · ')
    : '`Cyber Wolf (30)` · `Arcane Owl (25)` *(Starter Squad)*';

  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`cas:zoo:${targetUser.id}:prev_${Math.max(0, curPage - 1)}:${viewerUser.id}`).setLabel('◀️ Prev').setStyle(ButtonStyle.Secondary).setDisabled(curPage <= 0),
    new ButtonBuilder().setCustomId(`cas:zoo:${targetUser.id}:next_${Math.min(totalPages - 1, curPage + 1)}:${viewerUser.id}`).setLabel('Next ▶️').setStyle(ButtonStyle.Secondary).setDisabled(curPage >= totalPages - 1),
    new ButtonBuilder().setCustomId(`cas:zoo:${targetUser.id}:shop:${viewerUser.id}`).setLabel('🛒 Pet Shop').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`cas:zoo:${targetUser.id}:dex:${viewerUser.id}`).setLabel(`📖 Zoodex (${discoveredCount}/${ZOO_SPECIES.length})`).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`cas:zoo:${targetUser.id}:battle:${viewerUser.id}`).setLabel('⚔️ Battle').setStyle(ButtonStyle.Primary).setDisabled(!isOwner)
  );

  const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`cas:zoo:${targetUser.id}:feedtop:${viewerUser.id}`).setLabel('🍗 Feed Top (50)').setStyle(ButtonStyle.Secondary).setDisabled(!isOwner || entries.length === 0),
    new ButtonBuilder().setCustomId(`cas:zoo:${targetUser.id}:traintop:${viewerUser.id}`).setLabel('🏋️ Train Top').setStyle(ButtonStyle.Secondary).setDisabled(!isOwner || entries.length === 0),
    new ButtonBuilder().setCustomId(`cas:zoo:${targetUser.id}:sellcommon:${viewerUser.id}`).setLabel('Sell Common').setStyle(ButtonStyle.Secondary).setDisabled(!isOwner || entries.length === 0),
    new ButtonBuilder().setCustomId(`cas:zoo:${targetUser.id}:sellall:${viewerUser.id}`).setLabel('Sell All').setStyle(ButtonStyle.Danger).setDisabled(!isOwner || entries.length === 0)
  );

  return sanitizeCV2Payload({
    components: [{
      type: 17,
      components: [
        {
          type: 10,
          content:
            `### ${getRandomHeadingGlyph()} OwO Zoo & Menagerie | ${TICK_EMOJI}\n` +
            `> -# ${BULLET_EMOJI} **Collector:** ${targetLink} · **Score:** \`${(z.points || 0).toLocaleString()} pts\` · **Caught:** \`${z.totalCaught || 0}\` · **Zoodex:** \`${discoveredCount}/${ZOO_SPECIES.length}\`\n` +
            `> -# ${BULLET_EMOJI} **${isPinned ? 'Pinned Team' : 'Auto Squad'} (\`${totalPower || 55} PWR\`):** ${squadText}` +
            (notice ? `\n\n> ${TICK_EMOJI} ${notice}` : '')
        },
        { type: 14, divider: true },
        { type: 10, content: collectionText },
        { type: 14, divider: true },
        row1.toJSON(),
        row2.toJSON(),
        { type: 14, divider: true },
        { type: 10, content: `-# **Commands: !zooshop · !zoobuy <pet> · !team · !train · !feedpet · !renamepet · !lootbox**` }
      ]
    }],
    flags: MessageFlags.IsComponentsV2
  });
}

export function buildZooShopPayload(guildId, viewerUser, guild = null, category = 'starter', page = 0, notice = null) {
  const eco = db.getUserEconomy(guildId, viewerUser.id);
  const z = db.getUserZoo(guildId, viewerUser.id);
  const allShop = getShopCatalogAnimals();

  const cat = ['starter', 'rare', 'sanctum', 'crates'].includes(category) ? category : 'starter';
  const catTitles = {
    starter: 'Starter & Uncommon Companions',
    rare: 'Rare & Epic Guardians',
    sanctum: 'Mythical & Legendary Sanctum',
    crates: 'OwO Habitat Crates'
  };

  let items = [];
  if (cat === 'starter') items = allShop.filter((s) => s.tierKey === 'common' || s.tierKey === 'uncommon');
  else if (cat === 'rare') items = allShop.filter((s) => s.tierKey === 'rare' || s.tierKey === 'epic');
  else if (cat === 'sanctum') items = allShop.filter((s) => s.tierKey === 'mythical' || s.tierKey === 'legendary');
  else items = ZOO_CRATES;

  const perPage = 4;
  const totalPages = Math.max(1, Math.ceil(items.length / perPage));
  const curPage = Math.max(0, Math.min(totalPages - 1, Number(page) || 0));
  const slice = items.slice(curPage * perPage, curPage * perPage + perPage);

  const lines = slice.map((item) => {
    if (cat === 'crates') {
      return `> ${BULLET_EMOJI} ${item.emoji} **${item.name}** (\`${item.id}\`) — **\`${item.price.toLocaleString()}\` coins**\n> -#   *${item.description}*`;
    }
    const owned = z.animals?.[item.name]?.count || 0;
    return `> ${BULLET_EMOJI} ${item.emoji} **${item.name}** (\`${item.id}\`) — **\`${item.buyPrice.toLocaleString()}\` coins** · \`${item.basePower} PWR\` · *${item.trait}*${owned > 0 ? ` *(Owned: ×${owned})*` : ''}`;
  }).join('\n');

  const tabRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`cas:zshop:${viewerUser.id}:tab_starter_0`).setLabel('🐾 Starter').setStyle(cat === 'starter' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`cas:zshop:${viewerUser.id}:tab_rare_0`).setLabel('🐆 Rare/Epic').setStyle(cat === 'rare' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`cas:zshop:${viewerUser.id}:tab_sanctum_0`).setLabel('🐉 Sanctum').setStyle(cat === 'sanctum' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`cas:zshop:${viewerUser.id}:tab_crates_0`).setLabel('🎁 Crates').setStyle(cat === 'crates' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`cas:zshop:${viewerUser.id}:myzoo_0`).setLabel('🏡 My Zoo').setStyle(ButtonStyle.Secondary)
  );

  const buyBtns = slice.map((item) => {
    const shortName = item.name.length > 14 ? item.name.split(' ').slice(-1)[0] : item.name;
    const price = cat === 'crates' ? item.price : item.buyPrice;
    const prefix = cat === 'crates' ? 'crate' : 'buy';
    return new ButtonBuilder()
      .setCustomId(`cas:zshop:${viewerUser.id}:${prefix}_${item.id}:${cat}:${curPage}`)
      .setLabel(`${item.emoji} ${shortName} (${price >= 1000 ? `${(price / 1000).toFixed(price % 1000 === 0 ? 0 : 1)}k` : price})`)
      .setStyle(ButtonStyle.Success);
  });
  if (totalPages > 1) {
    const nextP = (curPage + 1) % totalPages;
    buyBtns.push(
      new ButtonBuilder().setCustomId(`cas:zshop:${viewerUser.id}:page_${cat}_${nextP}`).setLabel(`Page ${curPage + 1}/${totalPages} ➡️`).setStyle(ButtonStyle.Secondary)
    );
  }
  const buyRow = new ActionRowBuilder().addComponents(...buyBtns.slice(0, 5));

  return sanitizeCV2Payload({
    components: [{
      type: 17,
      components: [
        {
          type: 10,
          content:
            `### ${getRandomHeadingGlyph()} OwO Pet Shop & Habitat Market | ${UPTIME_EMOJI}\n` +
            `> -# ${BULLET_EMOJI} **Shopper:** ${formatUserLink(viewerUser, guild)} · **Wallet:** \`${(eco.wallet || 0).toLocaleString()}\` Athena Coins\n` +
            `> -# ${BULLET_EMOJI} **Category:** **${catTitles[cat]}** (Page \`${curPage + 1}/${totalPages}\`)` +
            (notice ? `\n\n> ${TICK_EMOJI} ${notice}` : '')
        },
        { type: 14, divider: true },
        { type: 10, content: lines },
        { type: 14, divider: true },
        tabRow.toJSON(),
        buyRow.toJSON(),
        { type: 14, divider: true },
        { type: 10, content: `-# **Tip: Bulk buy with \`!zoobuy <id|name> [qty]\` or hatch crates with \`!lootbox <crate> [qty]\`**` }
      ]
    }],
    flags: MessageFlags.IsComponentsV2
  });
}

export function buildZoodexPayload(guildId, viewerUser, targetUser, guild = null, page = 0) {
  const z = db.getUserZoo(guildId, targetUser.id);
  const ownedSet = new Set(Object.entries(z.animals || {}).filter(([, e]) => (e?.count || 0) > 0).map(([n]) => n.toLowerCase()));
  const discSet = new Set(z.discovered || []);

  const perPage = 14;
  const totalPages = Math.max(1, Math.ceil(ZOO_SPECIES.length / perPage));
  const curPage = Math.max(0, Math.min(totalPages - 1, Number(page) || 0));
  const slice = ZOO_SPECIES.slice(curPage * perPage, curPage * perPage + perPage);

  const totalDisc = ZOO_SPECIES.filter((s) => discSet.has(s.id) || ownedSet.has(s.name.toLowerCase())).length;
  const pct = Math.round((totalDisc / ZOO_SPECIES.length) * 100);

  const listText = slice.map((sp) => {
    const unlocked = discSet.has(sp.id) || ownedSet.has(sp.name.toLowerCase());
    return unlocked
      ? `> ${BULLET_EMOJI} ${sp.emoji} **${sp.name}** · \`${sp.tierKey}\` · \`${sp.basePower} PWR\` *(${sp.trait})*`
      : `> ${BULLET_EMOJI} 🔒 *Undiscovered* · \`${sp.tierKey}\` · *${sp.habitat === 'shop' ? 'Shop / Sanctum Orb' : (sp.habitat === 'ocean' ? '!fish / Crates' : '!hunt / Crates')}*`;
  }).join('\n');

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`cas:zdex:${targetUser.id}:prev_${Math.max(0, curPage - 1)}:${viewerUser.id}`).setLabel('◀️ Prev').setStyle(ButtonStyle.Secondary).setDisabled(curPage <= 0),
    new ButtonBuilder().setCustomId(`cas:zdex:${targetUser.id}:next_${Math.min(totalPages - 1, curPage + 1)}:${viewerUser.id}`).setLabel('Next ▶️').setStyle(ButtonStyle.Secondary).setDisabled(curPage >= totalPages - 1),
    new ButtonBuilder().setCustomId(`cas:zoo:${targetUser.id}:shop:${viewerUser.id}`).setLabel('🛒 Pet Shop').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`cas:zoo:${targetUser.id}:p_0:${viewerUser.id}`).setLabel('🏡 Back to Zoo').setStyle(ButtonStyle.Primary)
  );

  return sanitizeCV2Payload({
    components: [{
      type: 17,
      components: [
        {
          type: 10,
          content:
            `### ${getRandomHeadingGlyph()} OwO Zoodex Encyclopedia | ${UPTIME_EMOJI}\n` +
            `> -# ${BULLET_EMOJI} **Collector:** ${formatUserLink(targetUser, guild)} · **Discovered:** \`${totalDisc}/${ZOO_SPECIES.length}\` (**${pct}%**) · **Page:** \`${curPage + 1}/${totalPages}\``
        },
        { type: 14, divider: true },
        { type: 10, content: listText },
        { type: 14, divider: true },
        row.toJSON(),
        { type: 14, divider: true },
        { type: 10, content: `-# **Unlock all 58 species via !hunt, !fish, !zooshop & !lootbox!**` }
      ]
    }],
    flags: MessageFlags.IsComponentsV2
  });
}

function buildFighterState(guildId, user, isBot = false, customPower = 0) {
  if (isBot) {
    const foes = [
      { name: 'Shadow Timber Pack', emoji: '🐺', maxHp: 130, atk: 24, reward: 180 },
      { name: 'Ironclaw Arena Titan', emoji: '🦁', maxHp: 170, atk: 28, reward: 280 },
      { name: 'Crimson Leviathan', emoji: '🐉', maxHp: 215, atk: 34, reward: 420 },
      { name: 'Celestial Sentinel', emoji: '⚡', maxHp: 265, atk: 40, reward: 650 },
      { name: 'Aetherion Apex Sanctum', emoji: '🐲', maxHp: 330, atk: 46, reward: 950 }
    ];
    const scaledIdx = customPower >= 500 ? 4 : customPower >= 260 ? 3 : customPower >= 140 ? 2 : customPower >= 70 ? 1 : 0;
    const foe = foes[Math.min(foes.length - 1, Math.max(0, scaledIdx))];
    return { id: 'ai_boss', name: foe.name, emoji: foe.emoji, hp: foe.maxHp, maxHp: foe.maxHp, atk: foe.atk, charge: 0, guard: false, reward: foe.reward, squadText: `${foe.emoji} ${foe.name}` };
  }

  const { squad, totalPower } = db.getZooBattleSquad(guildId, user.id);
  const hasWeapon = (db.getUserItemCount(guildId, user.id, 'recurve_crossbow') > 0 ? 14 : 0) +
                    (db.getUserItemCount(guildId, user.id, 'hunting_bow') > 0 ? 8 : 0) +
                    (db.getUserItemCount(guildId, user.id, 'iron_pickaxe') > 0 ? 5 : 0);
  const effectivePower = Math.max(55, totalPower) + hasWeapon;
  const maxHp = 120 + Math.min(260, Math.round(effectivePower * 0.55));
  const atk = 20 + Math.min(62, Math.round(effectivePower * 0.12));
  const squadText = squad.length > 0
    ? squad.map(s => `${s.emoji} ${s.nickname || s.name} (Lv.${s.level})`).join(', ')
    : '🐺 Cyber Wolf, 🦉 Arcane Owl';

  return { id: user.id, user, name: user.displayName || user.username, emoji: '⚔️', hp: maxHp, maxHp, atk, charge: 0, guard: false, effectivePower, squadText };
}

export function createBattleGame(guildId, challenger, opponent = null, bet = 0) {
  const isPve = !opponent || opponent.bot;
  const p1 = buildFighterState(guildId, challenger, false);
  const p2 = isPve
    ? buildFighterState(guildId, null, true, p1.effectivePower)
    : buildFighterState(guildId, opponent, false);

  const game = {
    id: makeGameId('bat'),
    type: 'battle',
    guildId: String(guildId),
    isPve,
    p1,
    p2,
    bet: isPve ? 0 : Math.max(0, Math.floor(bet)),
    turnId: p1.id,
    status: isPve ? 'fighting' : 'pending_accept',
    winnerId: null,
    log: isPve ? `Encountered **${p2.squadText}**! Choose your opening move.` : `${formatUserLink(opponent)} challenged! Click Accept Battle to start.`,
    createdAt: Date.now(),
    updatedAt: Date.now()
  };
  casGames.set(game.id, game);
  return game;
}

export function buildBattlePayload(gameId, guild = null) {
  const game = casGames.get(gameId);
  if (!game) return gameExpiredPayload('Battle Expired');

  const p1Link = game.p1.user ? formatUserLink(game.p1.user, guild) : game.p1.name;
  const p2Link = game.p2.user ? formatUserLink(game.p2.user, guild) : `**${game.p2.name}**`;

  const hpBar = (hp, max) => {
    const pct = Math.max(0, Math.min(1, hp / Math.max(1, max)));
    const filled = Math.round(pct * 8);
    return `\`[${'█'.repeat(filled)}${'░'.repeat(8 - filled)}]\` \`${Math.max(0, hp)}/${max} HP\``;
  };

  let row;
  if (game.status === 'pending_accept') {
    row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`cas:bat:${game.id}:accept`).setLabel(`Accept${game.bet > 0 ? ` (${game.bet.toLocaleString()})` : ''}`).setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`cas:bat:${game.id}:decline`).setLabel('Decline').setStyle(ButtonStyle.Danger)
    );
  } else if (game.status === 'fighting') {
    const activeFighter = game.turnId === game.p1.id ? game.p1 : game.p2;
    row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`cas:bat:${game.id}:strike`).setLabel('⚔️ Strike').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`cas:bat:${game.id}:heavy`).setLabel('🔥 Heavy').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId(`cas:bat:${game.id}:guard`).setLabel('🛡️ Guard & Heal').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`cas:bat:${game.id}:ult`).setLabel(`⚡ Surge (${activeFighter.charge}/2)`).setStyle(ButtonStyle.Success).setDisabled(activeFighter.charge < 2)
    );
  } else {
    row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`cas:bat:${game.id}:replay`).setLabel('Rematch').setStyle(ButtonStyle.Secondary).setDisabled(!game.isPve)
    );
  }

  let header = `OwO Squad Battle Arena | ${UPTIME_EMOJI}`;
  if (game.status === 'ended') {
    header = game.winnerId === game.p1.id ? `Battle Victory! | ${TICK_EMOJI}` : `Battle Defeat! | ${WRONG_EMOJI}`;
  } else if (game.status === 'declined') {
    header = `Battle Challenge Declined | ${WRONG_EMOJI}`;
  }

  const turnLine = game.status === 'fighting'
    ? `> -# ${BULLET_EMOJI} **Active Turn:** ${game.turnId === game.p1.id ? p1Link : p2Link}`
    : '';

  return sanitizeCV2Payload({
    components: [{
      type: 17,
      components: [
        {
          type: 10,
          content:
            `### ${getRandomHeadingGlyph()} ${header}\n` +
            `> -# ${BULLET_EMOJI} **Challenger:** ${p1Link} *(Squad: ${game.p1.squadText})*\n` +
            `> -# ${hpBar(game.p1.hp, game.p1.maxHp)}\n\n` +
            `> -# ${BULLET_EMOJI} **Opponent:** ${p2Link} *(Squad: ${game.p2.squadText})*\n` +
            `> -# ${hpBar(game.p2.hp, game.p2.maxHp)}\n\n` +
            (turnLine ? `${turnLine}\n` : '') +
            `> -# **Combat Log:** ${game.log}`
        },
        { type: 14, divider: true },
        row.toJSON(),
        { type: 14, divider: true },
        { type: 10, content: `-# **Athena Arcade & Casino Matrix · OwO Battle**` }
      ]
    }],
    flags: MessageFlags.IsComponentsV2
  });
}

// =========================================================================
// 6. OWO SERVER LOTTERY (`!lottery` / `!lotto`)
// =========================================================================

export function buildLotteryPayload(guild, viewerUser, notice = null) {
  const lot = db.getGuildLottery(guild.id);
  const eco = db.getUserEconomy(guild.id, viewerUser.id);
  const entries = Object.entries(lot.tickets || {}).filter(([, t]) => t > 0).sort((a, b) => b[1] - a[1]);
  const totalTix = entries.reduce((sum, [, t]) => sum + t, 0);
  const myTix = Number(lot.tickets?.[viewerUser.id]) || 0;
  const myPct = totalTix > 0 ? ((myTix / totalTix) * 100).toFixed(1) : '0.0';

  const topList = entries.slice(0, 5).map(([uid, t], idx) =>
    `> ${BULLET_EMOJI} **${idx + 1}.** ${formatUserLink(uid, guild)} — \`${t.toLocaleString()}\` tickets (${((t / totalTix) * 100).toFixed(1)}%)`
  ).join('\n') || `> -# *Pot is empty — buy tickets below to start the jackpot pool!*`;

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`cas:lot:100:buy:${viewerUser.id}`).setLabel('Buy 100 Ticket').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`cas:lot:500:buy:${viewerUser.id}`).setLabel('Buy 500 Ticket').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`cas:lot:draw:draw:${viewerUser.id}`).setLabel('Draw Jackpot!').setStyle(ButtonStyle.Success).setDisabled(lot.pot <= 0)
  );

  const lastWinnerNote = lot.lastWinnerId
    ? `> -# ${BULLET_EMOJI} **Last Winner:** ${formatUserLink(lot.lastWinnerId, guild)} (\`${(lot.lastPot || 0).toLocaleString()}\` coins)`
    : '';

  return sanitizeCV2Payload({
    components: [{
      type: 17,
      components: [
        {
          type: 10,
          content:
            `### ${getRandomHeadingGlyph()} OwO Server Lottery Jackpot | ${TICK_EMOJI}\n` +
            `> -# ${BULLET_EMOJI} **Current Jackpot Pot:** **\`${lot.pot.toLocaleString()}\` Athena Coins** *(+25% House Bonus on Draw!)*\n` +
            `> -# ${BULLET_EMOJI} **Your Tickets:** \`${myTix.toLocaleString()}\` (\`${myPct}%\` odds) · **Wallet:** \`${(eco.wallet || 0).toLocaleString()}\`\n` +
            (lastWinnerNote ? `${lastWinnerNote}\n` : '') +
            (notice ? `\n> ${notice}\n` : '') +
            `\n**Active Entrants (${entries.length})**\n${topList}`
        },
        { type: 14, divider: true },
        row.toJSON(),
        { type: 14, divider: true },
        { type: 10, content: `-# **Athena Arcade & Casino Matrix · Use \`!lottery <amount>\` to enter coins**` }
      ]
    }],
    flags: MessageFlags.IsComponentsV2
  });
}

// =========================================================================
// 7. ROCK PAPER SCISSORS (`!rps`) & CONNECT 4 (`!connect4` / `!c4`)
// =========================================================================

export function createRpsGame(guildId, challenger, opponent = null, bet = 0) {
  const isAi = !opponent || opponent.bot;
  const game = {
    id: makeGameId('rps'),
    type: 'rps',
    guildId: String(guildId),
    isAi,
    p1: challenger,
    p2: opponent,
    bet: Math.max(0, Math.floor(bet)),
    moves: {},
    status: 'playing', // 'playing' | 'ended'
    winnerId: null,
    summary: isAi ? 'Choose Rock, Paper, or Scissors against Athena AI!' : `Both ${formatUserLink(challenger)} and ${formatUserLink(opponent)} pick your hidden move!`,
    createdAt: Date.now(),
    updatedAt: Date.now()
  };
  casGames.set(game.id, game);
  return game;
}

export function buildRpsPayload(gameId, guild = null) {
  const game = casGames.get(gameId);
  if (!game) return gameExpiredPayload('RPS Match Expired');

  const isDone = game.status === 'ended';
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`cas:rps:${game.id}:rock`).setLabel('🪨 Rock').setStyle(ButtonStyle.Secondary).setDisabled(isDone),
    new ButtonBuilder().setCustomId(`cas:rps:${game.id}:paper`).setLabel('📄 Paper').setStyle(ButtonStyle.Secondary).setDisabled(isDone),
    new ButtonBuilder().setCustomId(`cas:rps:${game.id}:scissors`).setLabel('✂️ Scissors').setStyle(ButtonStyle.Secondary).setDisabled(isDone)
  );

  const p1Link = formatUserLink(game.p1, guild);
  const p2Link = game.isAi ? '**Athena AI**' : formatUserLink(game.p2, guild);

  return sanitizeCV2Payload({
    components: [{
      type: 17,
      components: [
        {
          type: 10,
          content:
            `### ${getRandomHeadingGlyph()} Rock Paper Scissors ${isDone ? `| ${TICK_EMOJI}` : `| ${UPTIME_EMOJI}`}\n` +
            `> -# ${BULLET_EMOJI} **Match:** ${p1Link} vs ${p2Link}${game.bet > 0 ? ` · **Wager:** \`${game.bet.toLocaleString()}\` coins` : ''}\n` +
            `> -# ${game.summary}`
        },
        { type: 14, divider: true },
        row.toJSON(),
        { type: 14, divider: true },
        { type: 10, content: `-# **Athena Arcade & Casino Matrix · Rock Paper Scissors**` }
      ]
    }],
    flags: MessageFlags.IsComponentsV2
  });
}

export function createConnect4Game(guildId, playerRed, playerYellow) {
  const isAi = Boolean(playerYellow?.bot);
  const board = Array.from({ length: 6 }, () => Array(7).fill(0)); // 0 empty, 1 red, 2 yellow
  const game = {
    id: makeGameId('c4'),
    type: 'connect4',
    guildId: String(guildId),
    playerRed,
    playerYellow,
    isAi,
    turn: 1, // 1 red, 2 yellow
    board,
    status: 'playing', // 'playing' | 'win' | 'tie'
    winner: null,
    createdAt: Date.now(),
    updatedAt: Date.now()
  };
  casGames.set(game.id, game);
  return game;
}

export function dropConnect4Piece(board, col, playerNum) {
  for (let r = 5; r >= 0; r--) {
    if (board[r][col] === 0) {
      board[r][col] = playerNum;
      return r;
    }
  }
  return -1;
}

export function checkConnect4Win(board) {
  const dirs = [[0, 1], [1, 0], [1, 1], [1, -1]];
  for (let r = 0; r < 6; r++) {
    for (let c = 0; c < 7; c++) {
      const p = board[r][c];
      if (!p) continue;
      for (const [dr, dc] of dirs) {
        let count = 1;
        for (let k = 1; k < 4; k++) {
          const nr = r + dr * k;
          const nc = c + dc * k;
          if (nr >= 0 && nr < 6 && nc >= 0 && nc < 7 && board[nr][nc] === p) count++;
          else break;
        }
        if (count === 4) return p;
      }
    }
  }
  if (board[0].every(v => v !== 0)) return 'tie';
  return null;
}

function chooseConnect4AiCol(board) {
  const validCols = [];
  for (let c = 0; c < 7; c++) if (board[0][c] === 0) validCols.push(c);
  if (validCols.length === 0) return -1;

  for (const col of validCols) {
    const r = dropConnect4Piece(board, col, 2);
    const won = checkConnect4Win(board) === 2;
    board[r][col] = 0;
    if (won) return col;
  }
  for (const col of validCols) {
    const r = dropConnect4Piece(board, col, 1);
    const block = checkConnect4Win(board) === 1;
    board[r][col] = 0;
    if (block) return col;
  }
  if (validCols.includes(3)) return 3;
  return validCols[Math.floor(Math.random() * validCols.length)];
}

export function buildConnect4Payload(gameId, guild = null) {
  const game = casGames.get(gameId);
  if (!game) return gameExpiredPayload('Connect 4 Expired');

  const icons = { 0: '⚫', 1: '🔴', 2: '🟡' };
  const gridText = game.board.map(row => row.map(cell => icons[cell]).join(' ')).join('\n') + '\n1️⃣ 2️⃣ 3️⃣ 4️⃣ 5️⃣ 6️⃣ 7️⃣';

  const isDone = game.status !== 'playing';
  const row1 = new ActionRowBuilder();
  const row2 = new ActionRowBuilder();
  const numLabels = ['1', '2', '3', '4', '5', '6', '7'];
  for (let c = 0; c < 7; c++) {
    const btn = new ButtonBuilder()
      .setCustomId(`cas:c4:${game.id}:${c}`)
      .setLabel(numLabels[c])
      .setStyle(c === 3 ? ButtonStyle.Primary : ButtonStyle.Secondary)
      .setDisabled(isDone || game.board[0][c] !== 0);
    if (c < 4) row1.addComponents(btn);
    else row2.addComponents(btn);
  }

  const p1Link = formatUserLink(game.playerRed, guild);
  const p2Link = game.isAi ? '**Athena AI**' : formatUserLink(game.playerYellow, guild);

  let statusMsg = `> -# ${BULLET_EMOJI} **Turn:** ${game.turn === 1 ? `${p1Link} (🔴)` : `${p2Link} (🟡)`}`;
  let header = `Connect 4 Arena | ${UPTIME_EMOJI}`;
  if (game.status === 'win') {
    header = `Connect 4 Victory! | ${TICK_EMOJI}`;
    statusMsg = `> -# ${BULLET_EMOJI} **Winner:** ${game.winner === 1 ? `${p1Link} (🔴)` : `${p2Link} (🟡)`}`;
  } else if (game.status === 'tie') {
    header = `Connect 4 Draw! | ${WARN_EMOJI}`;
    statusMsg = `> -# ${BULLET_EMOJI} Board completely filled — **It's a tie!**`;
  }

  return sanitizeCV2Payload({
    components: [{
      type: 17,
      components: [
        {
          type: 10,
          content:
            `### ${getRandomHeadingGlyph()} ${header}\n` +
            `> -# ${BULLET_EMOJI} **Red (🔴):** ${p1Link} vs **Yellow (🟡):** ${p2Link}\n` +
            `${statusMsg}\n\n${gridText}`
        },
        { type: 14, divider: true },
        row1.toJSON(),
        row2.toJSON(),
        { type: 14, divider: true },
        { type: 10, content: `-# **Athena Arcade & Casino Matrix · Connect 4**` }
      ]
    }],
    flags: MessageFlags.IsComponentsV2
  });
}

// =========================================================================
// 8. PVP DICE DUEL HELPER + SOLO DICE
// =========================================================================

export function createDiceDuel(guildId, challenger, opponent, bet) {
  const game = {
    id: makeGameId('dice'),
    type: 'dice_duel',
    guildId: String(guildId),
    p1: challenger,
    p2: opponent,
    bet: Math.floor(bet),
    status: 'pending', // 'pending' | 'ended' | 'declined'
    summary: `Challenged ${formatUserLink(opponent)} to a 2d6 High-Roll for **\`${bet.toLocaleString()}\`** coins!`,
    createdAt: Date.now(),
    updatedAt: Date.now()
  };
  casGames.set(game.id, game);
  return game;
}

export function buildDiceDuelPayload(gameId, guild = null) {
  const game = casGames.get(gameId);
  if (!game) return gameExpiredPayload('Dice Duel Expired');

  const isPending = game.status === 'pending';
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`cas:dice:${game.id}:accept`).setLabel(`Accept Roll (${game.bet.toLocaleString()})`).setStyle(ButtonStyle.Success).setDisabled(!isPending),
    new ButtonBuilder().setCustomId(`cas:dice:${game.id}:decline`).setLabel('Decline').setStyle(ButtonStyle.Danger).setDisabled(!isPending)
  );

  return sanitizeCV2Payload({
    components: [{
      type: 17,
      components: [
        {
          type: 10,
          content:
            `### ${getRandomHeadingGlyph()} High-Roll Dice Duel | ${game.status === 'ended' ? TICK_EMOJI : (game.status === 'declined' ? WRONG_EMOJI : UPTIME_EMOJI)}\n` +
            `> -# ${BULLET_EMOJI} **Players:** ${formatUserLink(game.p1, guild)} vs ${formatUserLink(game.p2, guild)}\n` +
            `> -# ${game.summary}`
        },
        { type: 14, divider: true },
        row.toJSON(),
        { type: 14, divider: true },
        { type: 10, content: `-# **Athena Arcade & Casino Matrix · Dice High-Roll**` }
      ]
    }],
    flags: MessageFlags.IsComponentsV2
  });
}

// =========================================================================
// 9. UNIFIED INTERACTION ROUTER (`cas:*`)
// =========================================================================

export async function handleCasinoInteraction(interaction) {
  const customId = interaction.customId;
  if (!customId || !customId.startsWith('cas:')) return false;

  const parts = customId.split(':');
  const sub = parts[1]; // 'mines' | 'crash' | 'hl' | 'scr' | 'zoo' | 'bat' | 'lot' | 'rps' | 'c4' | 'dice' | 'hub'
  const gameId = parts[2];
  const action = parts[3];
  const guild = interaction.guild;
  const guildId = guild?.id;

  // Casino Hub quick-launch buttons
  if (sub === 'hub') {
    const eco = db.getUserEconomy(guildId, interaction.user.id);
    const defaultBet = (eco.wallet || 0) >= 100 ? 100 : 0;
    if (gameId === 'mines') {
      if (defaultBet > 0) db.removeWallet(guildId, interaction.user.id, defaultBet);
      const g = createMinesGame(guildId, interaction.user, defaultBet, 3);
      return interaction.reply(buildMinesPayload(g.id, guild));
    }
    if (gameId === 'zoo') {
      return interaction.reply(buildZooPayload(guildId, interaction.user, interaction.user, guild));
    }
    if (gameId === 'battle') {
      const g = createBattleGame(guildId, interaction.user, null, 0);
      return interaction.reply(buildBattlePayload(g.id, guild));
    }
    if (gameId === 'lottery') {
      return interaction.reply(buildLotteryPayload(guild, interaction.user));
    }
    if (gameId === 'c4') {
      const g = createConnect4Game(guildId, interaction.user, interaction.client.user);
      return interaction.reply(buildConnect4Payload(g.id, guild));
    }
    return false;
  }

  // Zoo interactive actions (stateless DB-backed)
  if (sub === 'zoo') {
    const targetOwnerId = gameId;
    const allowedUserId = parts[4];
    const targetUserObj = guild?.members?.cache?.get(targetOwnerId)?.user || { id: targetOwnerId, username: 'Collector', displayName: 'Collector' };

    if (action && (action.startsWith('p_') || action.startsWith('prev_') || action.startsWith('next_'))) {
      const page = parseInt(action.replace(/^(?:p|prev|next)_/, ''), 10) || 0;
      if (interaction.user.id !== allowedUserId) {
        return interaction.reply(buildZooPayload(guildId, interaction.user, targetUserObj, guild, null, page));
      }
      return interaction.update(buildZooPayload(guildId, interaction.user, targetUserObj, guild, null, page));
    }

    if (action === 'shop') {
      if (interaction.user.id !== allowedUserId) {
        return interaction.reply(buildZooShopPayload(guildId, interaction.user, guild, 'starter', 0));
      }
      return interaction.update(buildZooShopPayload(guildId, interaction.user, guild, 'starter', 0));
    }

    if (action === 'dex') {
      if (interaction.user.id !== allowedUserId) {
        return interaction.reply(buildZoodexPayload(guildId, interaction.user, targetUserObj, guild, 0));
      }
      return interaction.update(buildZoodexPayload(guildId, interaction.user, targetUserObj, guild, 0));
    }

    if (interaction.user.id !== allowedUserId || interaction.user.id !== targetOwnerId) {
      return interaction.reply({ content: `-# ${WARN_EMOJI} **Run \`!zoo\` to manage your own OwO Zoo!**`, flags: MessageFlags.Ephemeral });
    }
    if (action === 'feedtop') {
      const res = db.feedZooPet(guildId, interaction.user.id, null, 1);
      if (!res.ok) {
        return interaction.reply({ content: `-# ${WARN_EMOJI} **Need \`${res.cost || 50}\` coins in wallet to feed your top companion!**`, flags: MessageFlags.Ephemeral });
      }
      const note = `Fed ${res.emoji} **${res.name}**! Bond \`+${res.gainedBond}\` (❤️${res.bondAfter})${res.leveledUp ? ` · **LEVEL UP -> Lv.${res.newLevel}!**` : ''} (\`${res.newPower} PWR\`)`;
      return interaction.update(buildZooPayload(guildId, interaction.user, interaction.user, guild, note));
    }
    if (action === 'traintop') {
      const res = db.trainZooPet(guildId, interaction.user.id, null, false);
      if (!res.ok) {
        return interaction.reply({ content: `-# ${WARN_EMOJI} **Catch or buy an animal first!**`, flags: MessageFlags.Ephemeral });
      }
      const note = `Trained ${res.emoji} **${res.name}** (+\`${res.gainedXp} XP\`) -> **Lv.${res.newLevel}** (\`${res.newPower} PWR\`)!`;
      return interaction.update(buildZooPayload(guildId, interaction.user, interaction.user, guild, note));
    }
    if (action === 'sellcommon' || action === 'sellall') {
      const res = db.sellZooAnimals(guildId, interaction.user.id, action === 'sellall' ? 'all' : 'common');
      const note = res.soldCount > 0
        ? `Sold \`${res.soldCount}\` creature(s) for **\`+${res.totalCoins.toLocaleString()}\` Athena Coins**!`
        : 'No matching creatures available to sell.';
      return interaction.update(buildZooPayload(guildId, interaction.user, interaction.user, guild, note));
    }
    if (action === 'battle') {
      const bat = createBattleGame(guildId, interaction.user, null, 0);
      return interaction.reply(buildBattlePayload(bat.id, guild));
    }
    return false;
  }

  // Zoo Pet Shop interactive actions
  if (sub === 'zshop') {
    const shopOwnerId = gameId;
    if (interaction.user.id !== shopOwnerId) {
      return interaction.reply({ content: `-# ${WARN_EMOJI} **Run \`!zooshop\` to browse and buy with your own wallet!**`, flags: MessageFlags.Ephemeral });
    }
    const cat = parts[4] || 'starter';
    const page = parseInt(parts[5] || '0', 10) || 0;

    if (action && (action.startsWith('tab_') || action.startsWith('page_'))) {
      const segs = action.split('_');
      const nextCat = segs[1] || 'starter';
      const nextPage = parseInt(segs[2] || '0', 10) || 0;
      return interaction.update(buildZooShopPayload(guildId, interaction.user, guild, nextCat, nextPage));
    }
    if (action && action.startsWith('myzoo_')) {
      return interaction.update(buildZooPayload(guildId, interaction.user, interaction.user, guild));
    }
    if (action && action.startsWith('buy_')) {
      const spId = action.slice(4);
      const res = db.buyZooAnimal(guildId, interaction.user.id, spId, 1);
      if (!res.ok) {
        return interaction.reply({
          content: `-# ${WARN_EMOJI} **Need \`${(res.cost || 0).toLocaleString()}\` coins** (Wallet: \`${(res.wallet || 0).toLocaleString()}\`).`,
          flags: MessageFlags.Ephemeral
        });
      }
      const note = `Purchased ${res.species.emoji} **${res.species.name}** for **\`${res.cost.toLocaleString()}\` coins**!`;
      return interaction.update(buildZooShopPayload(guildId, interaction.user, guild, cat, page, note));
    }
    if (action && action.startsWith('crate_')) {
      const crateId = action.slice(6);
      const res = db.openZooCrate(guildId, interaction.user.id, crateId, 1);
      if (!res.ok) {
        return interaction.reply({
          content: `-# ${WARN_EMOJI} **Need \`${(res.cost || 0).toLocaleString()}\` coins to open ${res.crate?.name || 'crate'}!**`,
          flags: MessageFlags.Ephemeral
        });
      }
      const hatched = res.rolls[0];
      const note = `Opened **${res.crate.name}** -> Hatched ${hatched.emoji} **${hatched.name}** (\`${hatched.tier}\`)${hatched.isNew ? ' **[NEW ZOODEX!]**' : ''}!`;
      return interaction.update(buildZooShopPayload(guildId, interaction.user, guild, 'crates', 0, note));
    }
    return false;
  }

  // Zoodex pagination
  if (sub === 'zdex') {
    const targetOwnerId = gameId;
    const allowedUserId = parts[4];
    const targetUserObj = guild?.members?.cache?.get(targetOwnerId)?.user || { id: targetOwnerId, username: 'Collector', displayName: 'Collector' };
    const page = action && (action.startsWith('p_') || action.startsWith('prev_') || action.startsWith('next_'))
      ? (parseInt(action.replace(/^(?:p|prev|next)_/, ''), 10) || 0)
      : 0;
    if (interaction.user.id !== allowedUserId) {
      return interaction.reply(buildZoodexPayload(guildId, interaction.user, targetUserObj, guild, page));
    }
    return interaction.update(buildZoodexPayload(guildId, interaction.user, targetUserObj, guild, page));
  }

  // Lottery interactive actions (stateless DB-backed)
  if (sub === 'lot') {
    if (action === 'buy') {
      const amt = parseInt(gameId, 10) || 100;
      const res = db.buyLotteryTickets(guildId, interaction.user.id, amt);
      if (!res.ok) {
        return interaction.reply({ content: `-# ${WARN_EMOJI} **You need \`${amt.toLocaleString()}\` coins in your wallet to buy tickets!**`, flags: MessageFlags.Ephemeral });
      }
      return interaction.update(buildLotteryPayload(guild, interaction.user, `${TICK_EMOJI} ${formatUserLink(interaction.user, guild)} bought **\`${amt.toLocaleString()}\`** lottery ticket(s)!`));
    }
    if (action === 'draw') {
      const res = db.drawGuildLottery(guildId);
      if (!res.ok) {
        return interaction.reply({ content: `-# ${WARN_EMOJI} **The lottery pot is currently empty!**`, flags: MessageFlags.Ephemeral });
      }
      const msg = res.solo
        ? (res.won
          ? `${TICK_EMOJI} **Lucky Solo Draw WIN!** ${formatUserLink(res.winnerId, guild)} won **\`+${res.payout.toLocaleString()}\` coins**!`
          : `${WARN_EMOJI} **Lucky Draw:** Returned **\`${res.payout.toLocaleString()}\`** consolation coins to ${formatUserLink(res.winnerId, guild)}.`)
        : `${TICK_EMOJI} **JACKPOT WINNER:** ${formatUserLink(res.winnerId, guild)} won **\`+${res.payout.toLocaleString()}\` coins** from \`${res.entrants}\` entrants!`;
      return interaction.update(buildLotteryPayload(guild, interaction.user, msg));
    }
    return false;
  }

  // Stateful game lookup
  const game = casGames.get(gameId);
  if (!game) {
    return interaction.reply({ content: `-# ${WARN_EMOJI} **This game session has expired.** Start a new round!`, flags: MessageFlags.Ephemeral });
  }

  // --- MINES ---
  if (sub === 'mines') {
    if (interaction.user.id !== game.userId) {
      return interaction.reply({ content: `-# ${WARN_EMOJI} **Only ${formatUserLink(game.userId, guild)} can click this Mines board!**`, flags: MessageFlags.Ephemeral });
    }
    if (action === 'replay') {
      if (game.bet > 0 && !db.removeWallet(guildId, interaction.user.id, game.bet)) {
        return interaction.reply({ content: `-# ${WARN_EMOJI} **Not enough coins (\`${game.bet.toLocaleString()}\`) to replay Mines!**`, flags: MessageFlags.Ephemeral });
      }
      const next = createMinesGame(guildId, interaction.user, game.bet, game.bombs);
      return interaction.update(buildMinesPayload(next.id, guild));
    }
    if (game.status !== 'playing') return interaction.deferUpdate().catch(() => null);

    if (action === 'pick') {
      const idx = parseInt(parts[4], 10);
      if (!Number.isFinite(idx) || idx < 0 || idx >= 16 || game.revealed[idx]) {
        return interaction.deferUpdate().catch(() => null);
      }
      game.revealed[idx] = true;
      game.updatedAt = Date.now();
      if (game.mineSet.has(idx)) {
        game.status = 'busted';
        game.hitIdx = idx;
        if (game.bet > 0) recordGameLoss(guildId, game.userId, 'mines', game.bet);
      } else {
        game.safeCount += 1;
        if (game.safeCount >= game.safeTarget) {
          game.status = 'won';
          const mult = calcMinesMultiplier(game.safeCount, game.bombs);
          if (game.bet > 0) {
            const pay = payoutWinner(guildId, game.userId, 'mines', Math.floor(game.bet * mult), game.bet);
            game.payout = pay.payout;
            game.buffNotes = pay.buffNotes;
          } else {
            db.recordArcadeGame(guildId, game.userId, 'mines', 'win', 0);
          }
        }
      }
      return interaction.update(buildMinesPayload(game.id, guild));
    }

    if (action === 'cashout' && game.safeCount > 0) {
      game.status = 'cashed';
      game.updatedAt = Date.now();
      const mult = calcMinesMultiplier(game.safeCount, game.bombs);
      if (game.bet > 0) {
        const pay = payoutWinner(guildId, game.userId, 'mines', Math.floor(game.bet * mult), game.bet);
        game.payout = pay.payout;
        game.buffNotes = pay.buffNotes;
      } else {
        db.recordArcadeGame(guildId, game.userId, 'mines', 'win', 0);
      }
      return interaction.update(buildMinesPayload(game.id, guild));
    }
    return false;
  }

  // --- CRASH ---
  if (sub === 'crash') {
    if (interaction.user.id !== game.userId) {
      return interaction.reply({ content: `-# ${WARN_EMOJI} **Only ${formatUserLink(game.userId, guild)} controls this rocket!**`, flags: MessageFlags.Ephemeral });
    }
    if (action === 'replay') {
      if (!db.removeWallet(guildId, interaction.user.id, game.bet)) {
        return interaction.reply({ content: `-# ${WARN_EMOJI} **Insufficient wallet coins (\`${game.bet.toLocaleString()}\`)!**`, flags: MessageFlags.Ephemeral });
      }
      const next = createCrashGame(guildId, interaction.user, game.bet);
      return interaction.update(buildCrashPayload(next.id, guild));
    }
    if (game.status !== 'flying') return interaction.deferUpdate().catch(() => null);

    if (action === 'climb') {
      game.step += 1;
      game.updatedAt = Date.now();
      if (game.step > game.crashStep) {
        game.status = 'crashed';
        recordGameLoss(guildId, game.userId, 'crash', game.bet);
      } else if (game.step >= CRASH_MULTS.length) {
        game.status = 'cashed';
        const pay = payoutWinner(guildId, game.userId, 'crash', Math.floor(game.bet * CRASH_MULTS[game.step - 1]), game.bet);
        game.payout = pay.payout;
        game.buffNotes = pay.buffNotes;
      }
      return interaction.update(buildCrashPayload(game.id, guild));
    }
    if (action === 'cash' && game.step > 0) {
      game.status = 'cashed';
      game.updatedAt = Date.now();
      const mult = CRASH_MULTS[game.step - 1];
      const pay = payoutWinner(guildId, game.userId, 'crash', Math.floor(game.bet * mult), game.bet);
      game.payout = pay.payout;
      game.buffNotes = pay.buffNotes;
      return interaction.update(buildCrashPayload(game.id, guild));
    }
    return false;
  }

  // --- HIGH-LOW ---
  if (sub === 'hl') {
    if (interaction.user.id !== game.userId) {
      return interaction.reply({ content: `-# ${WARN_EMOJI} **Only ${formatUserLink(game.userId, guild)} is playing this table!**`, flags: MessageFlags.Ephemeral });
    }
    if (action === 'replay') {
      if (!db.removeWallet(guildId, interaction.user.id, game.bet)) {
        return interaction.reply({ content: `-# ${WARN_EMOJI} **Insufficient coins (\`${game.bet.toLocaleString()}\`)!**`, flags: MessageFlags.Ephemeral });
      }
      const next = createHighLowGame(guildId, interaction.user, game.bet);
      return interaction.update(buildHighLowPayload(next.id, guild));
    }
    if (game.status !== 'playing') return interaction.deferUpdate().catch(() => null);

    if (action === 'cash' && game.streak > 0) {
      game.status = 'cashed';
      const pay = payoutWinner(guildId, game.userId, 'highlow', Math.floor(game.bet * game.mult), game.bet);
      game.payout = pay.payout;
      game.buffNotes = pay.buffNotes;
      game.lastNote = `Cashed out **+${pay.payout.toLocaleString()} coins** at \`${game.mult.toFixed(2)}x\`!`;
      return interaction.update(buildHighLowPayload(game.id, guild));
    }

    const prev = game.currentCard;
    const next = drawCard();
    game.nextCard = next;
    game.updatedAt = Date.now();

    const wonSame = action === 'same' && next.val === prev.val;
    const wonHigh = action === 'high' && next.val > prev.val;
    const wonLow = action === 'low' && next.val < prev.val;
    const isPush = (action === 'high' || action === 'low') && next.val === prev.val;

    if (wonSame) {
      game.streak += 1;
      game.mult = Number((game.mult + 4.0).toFixed(2));
      game.currentCard = next;
      game.lastNote = `EXACT MATCH! Multiplier jumped to **\`${game.mult.toFixed(2)}x\`** — Cash Out or keep going!`;
    } else if (wonHigh || wonLow) {
      game.streak += 1;
      game.mult = Number((game.mult + 0.55).toFixed(2));
      game.currentCard = next;
      game.lastNote = `Correct! Streak **${game.streak}** · Current payout **\`${Math.floor(game.bet * game.mult).toLocaleString()}\`** (\`${game.mult.toFixed(2)}x\`)!`;
    } else if (isPush) {
      game.currentCard = next;
      game.lastNote = `Same value (**Push**)! Streak preserved cleanly — pick again!`;
    } else {
      game.status = 'lost';
      game.lastNote = `Missed! Drawn card **${next.display}** beat your call (**-${game.bet.toLocaleString()} coins**).`;
      recordGameLoss(guildId, game.userId, 'highlow', game.bet);
    }
    return interaction.update(buildHighLowPayload(game.id, guild));
  }

  // --- SCRATCH ---
  if (sub === 'scr') {
    if (interaction.user.id !== game.userId) {
      return interaction.reply({ content: `-# ${WARN_EMOJI} **Only ${formatUserLink(game.userId, guild)} holds this scratch card!**`, flags: MessageFlags.Ephemeral });
    }
    if (action === 'replay') {
      if (!db.removeWallet(guildId, interaction.user.id, game.bet)) {
        return interaction.reply({ content: `-# ${WARN_EMOJI} **Insufficient coins (\`${game.bet.toLocaleString()}\`)!**`, flags: MessageFlags.Ephemeral });
      }
      const next = createScratchGame(guildId, interaction.user, game.bet);
      return interaction.update(buildScratchPayload(next.id, guild));
    }
    if (game.status === 'done') return interaction.deferUpdate().catch(() => null);

    if (action === 'all') {
      game.revealed.fill(true);
    } else if (action === 'tile') {
      const idx = parseInt(parts[4], 10);
      if (idx >= 0 && idx < 9) game.revealed[idx] = true;
    }

    if (game.revealed.every(Boolean)) {
      game.status = 'done';
      const ev = evalScratchBoard(game.board);
      game.resultMult = ev.mult;
      game.matchIcon = ev.matchIcon;
      if (ev.mult > 0) {
        const pay = payoutWinner(guildId, game.userId, 'scratch', Math.floor(game.bet * ev.mult), game.bet);
        game.payout = pay.payout;
        game.buffNotes = pay.buffNotes;
      } else {
        recordGameLoss(guildId, game.userId, 'scratch', game.bet);
      }
    }
    game.updatedAt = Date.now();
    return interaction.update(buildScratchPayload(game.id, guild));
  }

  // --- BATTLE ---
  if (sub === 'bat') {
    if (action === 'accept' || action === 'decline') {
      if (interaction.user.id !== game.p2.id) {
        return interaction.reply({ content: `-# ${WARN_EMOJI} **Only ${formatUserLink(game.p2.id, guild)} can respond to this duel!**`, flags: MessageFlags.Ephemeral });
      }
      if (action === 'decline') {
        game.status = 'declined';
        game.log = `${formatUserLink(game.p2.id, guild)} declined the duel.`;
        return interaction.update(buildBattlePayload(game.id, guild));
      }
      if (game.bet > 0) {
        if (!db.removeWallet(guildId, game.p1.id, game.bet)) {
          return interaction.reply({ content: `-# ${WARN_EMOJI} **Challenger no longer holds enough coins for this wager!**`, flags: MessageFlags.Ephemeral });
        }
        if (!db.removeWallet(guildId, game.p2.id, game.bet)) {
          db.addWallet(guildId, game.p1.id, game.bet);
          return interaction.reply({ content: `-# ${WARN_EMOJI} **You need \`${game.bet.toLocaleString()}\` coins in your wallet to accept!**`, flags: MessageFlags.Ephemeral });
        }
      }
      game.status = 'fighting';
      game.log = `Duel accepted! ${formatUserLink(game.p1.id, guild)} strikes first!`;
      return interaction.update(buildBattlePayload(game.id, guild));
    }

    if (action === 'replay' && game.isPve) {
      const next = createBattleGame(guildId, interaction.user, null, 0);
      return interaction.update(buildBattlePayload(next.id, guild));
    }

    if (game.status !== 'fighting') return interaction.deferUpdate().catch(() => null);
    if (interaction.user.id !== game.turnId) {
      return interaction.reply({ content: `-# ${WARN_EMOJI} **Wait for your turn!**`, flags: MessageFlags.Ephemeral });
    }

    const attacker = game.turnId === game.p1.id ? game.p1 : game.p2;
    const defender = game.turnId === game.p1.id ? game.p2 : game.p1;
    let actionNote = '';

    const applyDmg = (base) => {
      const dmg = defender.guard ? Math.max(4, Math.floor(base * 0.45)) : base;
      defender.guard = false;
      defender.hp = Math.max(0, defender.hp - dmg);
      return dmg;
    };

    if (action === 'strike') {
      const dmg = applyDmg(Math.round(attacker.atk * (0.9 + Math.random() * 0.25)));
      attacker.charge = Math.min(2, attacker.charge + 1);
      actionNote = `**${attacker.name}** struck for **\`${dmg}\`** dmg!`;
    } else if (action === 'heavy') {
      const hit = Math.random() < 0.72;
      if (hit) {
        const dmg = applyDmg(Math.round(attacker.atk * 1.55));
        actionNote = `**${attacker.name}** landed a **HEAVY BLAST** for **\`${dmg}\`** dmg!`;
      } else {
        actionNote = `**${attacker.name}** swung Heavy Blast and missed!`;
      }
      attacker.charge = Math.min(2, attacker.charge + 1);
    } else if (action === 'guard') {
      const heal = Math.round(attacker.maxHp * 0.18);
      attacker.hp = Math.min(attacker.maxHp, attacker.hp + heal);
      attacker.guard = true;
      attacker.charge = Math.min(2, attacker.charge + 1);
      actionNote = `**${attacker.name}** guarded (+${heal} HP & shield active)!`;
    } else if (action === 'ult' && attacker.charge >= 2) {
      attacker.charge = 0;
      const dmg = applyDmg(Math.round(attacker.atk * 2.15));
      actionNote = `**${attacker.name}** unleashed **SQUAD SURGE** for **\`${dmg}\`** dmg!`;
    }

    if (defender.hp <= 0) {
      game.status = 'ended';
      game.winnerId = attacker.id;
      if (game.isPve) {
        const reward = game.p2.reward + Math.floor((game.p1.effectivePower || 50) * 0.4);
        db.addWallet(guildId, game.p1.id, reward);
        db.recordArcadeGame(guildId, game.p1.id, 'battle', 'win', reward);
        const leveled = db.rewardZooBattleXp(guildId, game.p1.id, 35);
        db.flushSync();
        const lvlNote = leveled.length > 0 ? ` · ⭐ Level Up: ${leveled.map((l) => `${l.emoji} ${l.name} Lv.${l.newLevel}`).join(', ')}!` : '';
        game.log = `${actionNote} Defeated **${game.p2.name}** and won **\`+${reward.toLocaleString()}\` Athena Coins** (+35 Squad XP)${lvlNote}`;
      } else {
        const pot = game.bet * 2;
        if (pot > 0) db.addWallet(guildId, attacker.id, pot);
        db.recordArcadeGame(guildId, attacker.id, 'battle', 'win', game.bet);
        db.recordArcadeGame(guildId, defender.id, 'battle', 'loss', -game.bet);
        db.flushSync();
        game.log = `${actionNote} **${attacker.name}** won the duel${pot > 0 ? ` (**+${pot.toLocaleString()} coins**)` : ''}!`;
      }
      return interaction.update(buildBattlePayload(game.id, guild));
    }

    if (game.isPve) {
      const aiDmg = game.p1.guard ? Math.max(3, Math.floor(game.p2.atk * 0.45)) : Math.round(game.p2.atk * (0.85 + Math.random() * 0.3));
      game.p1.guard = false;
      game.p1.hp = Math.max(0, game.p1.hp - aiDmg);
      if (game.p1.hp <= 0) {
        game.status = 'ended';
        game.winnerId = game.p2.id;
        db.recordArcadeGame(guildId, game.p1.id, 'battle', 'loss', 0);
        game.log = `${actionNote} **${game.p2.name}** countered for **\`${aiDmg}\`** dmg and knocked your squad out!`;
      } else {
        game.log = `${actionNote} · **${game.p2.name}** countered for **\`${aiDmg}\`** dmg!`;
      }
      return interaction.update(buildBattlePayload(game.id, guild));
    }

    game.turnId = defender.id;
    game.log = actionNote;
    return interaction.update(buildBattlePayload(game.id, guild));
  }

  // --- RPS ---
  if (sub === 'rps') {
    const allowedIds = game.isAi ? [game.p1.id] : [game.p1.id, game.p2.id];
    if (!allowedIds.includes(interaction.user.id)) {
      return interaction.reply({ content: `-# ${WARN_EMOJI} **You are not part of this RPS match!**`, flags: MessageFlags.Ephemeral });
    }
    if (game.status === 'ended') return interaction.deferUpdate().catch(() => null);
    if (game.moves[interaction.user.id]) {
      return interaction.reply({ content: `-# ${WARN_EMOJI} **Your move is already locked in!**`, flags: MessageFlags.Ephemeral });
    }

    game.moves[interaction.user.id] = action;
    const beats = { rock: 'scissors', paper: 'rock', scissors: 'paper' };
    const icons = { rock: '🪨 Rock', paper: '📄 Paper', scissors: '✂️ Scissors' };

    if (game.isAi) {
      const choices = ['rock', 'paper', 'scissors'];
      const aiPick = choices[Math.floor(Math.random() * 3)];
      game.status = 'ended';
      if (action === aiPick) {
        if (game.bet > 0) db.addWallet(guildId, game.p1.id, game.bet);
        db.recordArcadeGame(guildId, game.p1.id, 'rps', 'tie', 0);
        game.summary = `Draw! Both picked **${icons[action]}**${game.bet > 0 ? ' (bet refunded)' : ''}.`;
      } else if (beats[action] === aiPick) {
        let winAmt = game.bet > 0 ? game.bet * 2 : 40;
        db.addWallet(guildId, game.p1.id, winAmt);
        db.recordArcadeGame(guildId, game.p1.id, 'rps', 'win', game.bet > 0 ? game.bet : winAmt);
        game.summary = `${icons[action]} beats ${icons[aiPick]}! **You won \`+${winAmt.toLocaleString()}\` coins!**`;
      } else {
        recordGameLoss(guildId, game.p1.id, 'rps', game.bet);
        game.summary = `${icons[aiPick]} beats ${icons[action]}! Athena AI won${game.bet > 0 ? ` (-\`${game.bet.toLocaleString()}\` coins)` : ''}.`;
      }
      return interaction.update(buildRpsPayload(game.id, guild));
    }

    if (game.moves[game.p1.id] && game.moves[game.p2.id]) {
      const m1 = game.moves[game.p1.id];
      const m2 = game.moves[game.p2.id];
      game.status = 'ended';
      if (m1 === m2) {
        if (game.bet > 0) {
          db.addWallet(guildId, game.p1.id, game.bet);
          db.addWallet(guildId, game.p2.id, game.bet);
        }
        db.recordArcadeGame(guildId, game.p1.id, 'rps', 'tie', 0);
        db.recordArcadeGame(guildId, game.p2.id, 'rps', 'tie', 0);
        game.summary = `Tie! Both picked **${icons[m1]}**!`;
      } else {
        const p1Won = beats[m1] === m2;
        const winUser = p1Won ? game.p1 : game.p2;
        const loseUser = p1Won ? game.p2 : game.p1;
        const pot = game.bet * 2;
        if (pot > 0) db.addWallet(guildId, winUser.id, pot);
        db.recordArcadeGame(guildId, winUser.id, 'rps', 'win', game.bet);
        db.recordArcadeGame(guildId, loseUser.id, 'rps', 'loss', -game.bet);
        game.summary = `${formatUserLink(winUser, guild)} won (**${icons[m1]}** vs **${icons[m2]}**)${pot > 0 ? ` for **+${pot.toLocaleString()} coins**` : ''}!`;
      }
      return interaction.update(buildRpsPayload(game.id, guild));
    }

    game.summary = `${formatUserLink(interaction.user, guild)} locked in their move! Waiting on the other player...`;
    return interaction.update(buildRpsPayload(game.id, guild));
  }

  // --- CONNECT 4 ---
  if (sub === 'c4') {
    if (game.status !== 'playing') return interaction.deferUpdate().catch(() => null);
    const curUserId = game.turn === 1 ? game.playerRed.id : game.playerYellow.id;
    if (interaction.user.id !== curUserId) {
      return interaction.reply({ content: `-# ${WARN_EMOJI} **Wait for ${formatUserLink(curUserId, guild)}'s turn!**`, flags: MessageFlags.Ephemeral });
    }
    const col = parseInt(action, 10);
    if (!Number.isFinite(col) || col < 0 || col >= 7 || game.board[0][col] !== 0) {
      return interaction.reply({ content: `-# ${WARN_EMOJI} **That column is full!**`, flags: MessageFlags.Ephemeral });
    }

    dropConnect4Piece(game.board, col, game.turn);
    game.updatedAt = Date.now();
    let res = checkConnect4Win(game.board);

    if (res === 'tie') {
      game.status = 'tie';
      db.recordArcadeGame(guildId, game.playerRed.id, 'connect4', 'tie');
      if (!game.isAi) db.recordArcadeGame(guildId, game.playerYellow.id, 'connect4', 'tie');
    } else if (res === 1 || res === 2) {
      game.status = 'win';
      game.winner = res;
      const winId = res === 1 ? game.playerRed.id : game.playerYellow.id;
      const loseId = res === 1 ? game.playerYellow.id : game.playerRed.id;
      if (!game.isAi || res === 1) db.recordArcadeGame(guildId, winId, 'connect4', 'win');
      if (!game.isAi || res === 2) db.recordArcadeGame(guildId, loseId, 'connect4', 'loss');
    } else if (game.isAi) {
      const aiCol = chooseConnect4AiCol(game.board);
      if (aiCol !== -1) dropConnect4Piece(game.board, aiCol, 2);
      res = checkConnect4Win(game.board);
      if (res === 2) {
        game.status = 'win';
        game.winner = 2;
        db.recordArcadeGame(guildId, game.playerRed.id, 'connect4', 'loss');
      } else if (res === 'tie') {
        game.status = 'tie';
        db.recordArcadeGame(guildId, game.playerRed.id, 'connect4', 'tie');
      } else {
        game.turn = 1;
      }
    } else {
      game.turn = game.turn === 1 ? 2 : 1;
    }
    return interaction.update(buildConnect4Payload(game.id, guild));
  }

  // --- DICE DUEL ---
  if (sub === 'dice') {
    if (interaction.user.id !== game.p2.id) {
      return interaction.reply({ content: `-# ${WARN_EMOJI} **Only ${formatUserLink(game.p2.id, guild)} can accept or decline this Dice Duel!**`, flags: MessageFlags.Ephemeral });
    }
    if (game.status !== 'pending') return interaction.deferUpdate().catch(() => null);
    if (action === 'decline') {
      game.status = 'declined';
      game.summary = `${formatUserLink(game.p2.id, guild)} declined the dice duel.`;
      return interaction.update(buildDiceDuelPayload(game.id, guild));
    }
    if (!db.removeWallet(guildId, game.p1.id, game.bet)) {
      return interaction.reply({ content: `-# ${WARN_EMOJI} **Challenger no longer holds \`${game.bet.toLocaleString()}\` coins.**`, flags: MessageFlags.Ephemeral });
    }
    if (!db.removeWallet(guildId, game.p2.id, game.bet)) {
      db.addWallet(guildId, game.p1.id, game.bet);
      return interaction.reply({ content: `-# ${WARN_EMOJI} **You need \`${game.bet.toLocaleString()}\` coins to accept!**`, flags: MessageFlags.Ephemeral });
    }

    const r1 = Math.floor(Math.random() * 6) + 1 + Math.floor(Math.random() * 6) + 1;
    const r2 = Math.floor(Math.random() * 6) + 1 + Math.floor(Math.random() * 6) + 1;
    game.status = 'ended';
    if (r1 === r2) {
      db.addWallet(guildId, game.p1.id, game.bet);
      db.addWallet(guildId, game.p2.id, game.bet);
      db.recordArcadeGame(guildId, game.p1.id, 'dice', 'tie', 0);
      db.recordArcadeGame(guildId, game.p2.id, 'dice', 'tie', 0);
      game.summary = `Tie! Both rolled **\`${r1}\`** (2d6) — wagers returned!`;
    } else {
      const winner = r1 > r2 ? game.p1 : game.p2;
      const loser = r1 > r2 ? game.p2 : game.p1;
      const pot = game.bet * 2;
      db.addWallet(guildId, winner.id, pot);
      db.recordArcadeGame(guildId, winner.id, 'dice', 'win', game.bet);
      db.recordArcadeGame(guildId, loser.id, 'dice', 'loss', -game.bet);
      db.flushSync();
      game.summary = `${formatUserLink(game.p1, guild)} rolled **\`${r1}\`** vs ${formatUserLink(game.p2, guild)} **\`${r2}\`**!\n> -# ${TICK_EMOJI} **Winner:** ${formatUserLink(winner, guild)} (**\`+${pot.toLocaleString()}\` coins**)`;
    }
    return interaction.update(buildDiceDuelPayload(game.id, guild));
  }

  return false;
}
