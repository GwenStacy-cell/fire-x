import { 
  ActionRowBuilder, 
  ButtonBuilder, 
  ButtonStyle, 
  EmbedBuilder,
  MessageFlags 
} from 'discord.js';
import db from '../database.js';
import cv2 from '../cv2.js';
import {
  formatUserLink,
  isPrimaryBotOwnerId,
  getPrimaryBotOwnerId,
  parseDuration,
  resolveGuildTargetUser
} from '../utils/helpers.js';
import { 
  TICK_EMOJI, 
  WRONG_EMOJI, 
  WARN_EMOJI, 
  BULLET_EMOJI, 
  getRandomHeadingGlyph 
} from '../utils/emojis.js';
import { 
  ROLEPLAY_ACTIONS, 
  ACTION_MAP, 
  buildRoleplayPayload, 
  buildDuoAffinityPayload, 
  buildUserProfilePayload, 
  buildLeaderboardPayload, 
  buildCatalogPayload, 
  buildRoutesStatusPayload,
  handleRoleplayButton as engineHandleButton 
} from '../utils/roleplayEngine.js';

export const handleRoleplayButton = engineHandleButton;

// =========================================================================
// 1. MAIN ROLEPLAY MASTER COMMAND (`!rp` / `/rp`)
// =========================================================================
const masterRoleplayCommand = {
  name: 'roleplay',
  aliases: ['rp', 'rplay'],
  description: 'Athena Roleplay Engine: actions, duo affinity matrix, profiles, and marriages.',
  category: 'roleplay',
  options: [
    {
      name: 'subcommand',
      description: 'The roleplay action or view to execute',
      type: 3, // STRING
      required: false,
      choices: [
        { name: 'Actions Catalog', value: 'actions' },
        { name: 'My Profile', value: 'profile' },
        { name: 'Duo Affinity Matrix', value: 'duo' },
        { name: 'Leaderboard', value: 'top' },
        { name: 'GIF Routes & Providers', value: 'routes' },
        { name: 'Marriage Status', value: 'marriage' },
        { name: 'Help', value: 'help' }
      ]
    },
    {
      name: 'target',
      description: 'The user to target or inspect',
      type: 6, // USER
      required: false
    }
  ],

  async executePrefix(message, args) {
    const sub = (args[0] || 'help').toLowerCase();

    // 1. Actions Catalog / List
    if (sub === 'actions' || sub === 'list' || sub === 'catalog') {
      const catFilter = args[1] || null;
      const payload = buildCatalogPayload(catFilter);
      return message.reply(payload);
    }

    // 2. User Profile / Stats
    if (sub === 'profile' || sub === 'stats' || sub === 'me') {
      let targetUser = message.mentions.users.first();
      if (!targetUser && args[1]) {
        const cleanId = args[1].replace(/[^0-9]/g, '');
        if (cleanId) {
          targetUser = await message.client.users.fetch(cleanId).catch(() => null);
        }
      }
      if (!targetUser) targetUser = message.author;
      const payload = await buildUserProfilePayload(message.guild, targetUser);
      return message.reply(payload);
    }

    // 3. Custom Bio Setter
    if (sub === 'bio' || sub === 'setbio') {
      const bioText = args.slice(1).join(' ').trim();
      if (!bioText) {
        return message.reply({
          content: `-# ${WARN_EMOJI} **Please provide a bio text!** Example: \`!rp bio Always ready to cuddle and protect.\``
        });
      }
      db.setRoleplayBio(message.guild.id, message.author.id, bioText);
      return message.reply({
        content: `-# ${TICK_EMOJI} **Updated your roleplay profile bio:**\n> *"${bioText.slice(0, 150)}"*`
      });
    }

    // 4. Duo Affinity Matrix
    if (sub === 'duo' || sub === 'affinity' || sub === 'matrix' || sub === 'bond') {
      let targetUser = message.mentions.users.first();
      if (!targetUser && args[1]) {
        const cleanId = args[1].replace(/[^0-9]/g, '');
        if (cleanId) {
          targetUser = await message.client.users.fetch(cleanId).catch(() => null);
        }
      }
      if (!targetUser || targetUser.id === message.author.id) {
        return message.reply({
          content: `-# ${WARN_EMOJI} **Please mention another member to inspect your affinity matrix!** Example: \`!rp duo @user\``
        });
      }

      const payload = await buildDuoAffinityPayload(message.guild, message.author, targetUser);
      return message.reply(payload);
    }

    // 5. Server Leaderboard
    if (sub === 'top' || sub === 'leaderboard' || sub === 'lb') {
      const lbType = (args[1] || 'overall').toLowerCase();
      const payload = await buildLeaderboardPayload(message.guild, lbType);
      return message.reply(payload);
    }

    // 6. GIF Routes & Providers Status
    if (sub === 'routes' || sub === 'engines' || sub === 'providers' || sub === 'sources') {
      const payload = buildRoutesStatusPayload();
      return message.reply(payload);
    }

    // 6. Marriage Proposal
    if (sub === 'marry' || sub === 'propose') {
      let targetUser = message.mentions.users.first();
      if (!targetUser && args[1]) {
        const cleanId = args[1].replace(/[^0-9]/g, '');
        if (cleanId) {
          targetUser = await message.client.users.fetch(cleanId).catch(() => null);
        }
      }

      if (!targetUser || targetUser.id === message.author.id) {
        return message.reply({
          content: `-# ${WARN_EMOJI} **Please mention someone you want to propose to!** Example: \`!rp marry @user\``
        });
      }

      if (targetUser.bot) {
        return message.reply({
          content: `-# ${WARN_EMOJI} **Athena and her fellow bots are already married to their defense duties!**`
        });
      }

      // Check existing marriage for author
      const authorMarriage = db.getMarriage(message.guild.id, message.author.id);
      if (authorMarriage) {
        return message.reply({
          content: `-# ${WRONG_EMOJI} **You are already married to <@${authorMarriage.partnerId}>!** You must divorce first using \`!rp divorce\` before proposing again.`
        });
      }

      // Check existing marriage for target
      const targetMarriage = db.getMarriage(message.guild.id, targetUser.id);
      if (targetMarriage) {
        return message.reply({
          content: `-# ${WRONG_EMOJI} **<@${targetUser.id}> is already married to <@${targetMarriage.partnerId}>!**`
        });
      }

      const embed = new EmbedBuilder()
        .setColor(0xFF70A6)
        .setTitle(`${getRandomHeadingGlyph()} A Royal Proposal | ${TICK_EMOJI}`)
        .setDescription(
          `💍 **<@${message.author.id}> has dropped down on one knee and proposed to <@${targetUser.id}>!**\n\n` +
          `${BULLET_EMOJI} *"Will you walk by my side through all battles, roleplays, and seasons?"*\n\n` +
          `-# <@${targetUser.id}>, choose your response below:`
        )
        .setImage('https://nekos.best/api/v2/hug/2c898eb2-71a0-4cf2-a79c-176510764d80.gif')
        .setFooter({ text: 'Athena Roleplay & Affinity Matrix • V2.0' });

      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`rp_marry_accept_${targetUser.id}_${message.author.id}`)
          .setLabel('Yes, I Accept! 💍')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId(`rp_marry_reject_${targetUser.id}_${message.author.id}`)
          .setLabel('Decline 💔')
          .setStyle(ButtonStyle.Danger)
      );

      return message.reply({ embeds: [embed], components: [row] });
    }

    // 7. Divorce
    if (sub === 'divorce') {
      const marriage = db.getMarriage(message.guild.id, message.author.id);
      if (!marriage) {
        return message.reply({
          content: `-# ${WARN_EMOJI} **You are currently not married to anyone in this server.**`
        });
      }

      db.divorceMarriage(message.guild.id, message.author.id);
      const embed = new EmbedBuilder()
        .setColor(0x6C757D)
        .setTitle(`${getRandomHeadingGlyph()} Formal Separation | ${TICK_EMOJI}`)
        .setDescription(
          `💔 **<@${message.author.id}> and <@${marriage.partnerId}> have officially parted ways and signed divorce papers.**\n\n` +
          `The diamond rings have been returned to the vault. Both members are now single.`
        )
        .setFooter({ text: 'Athena Roleplay & Affinity Matrix • V2.0' });

      return message.reply({ embeds: [embed] });
    }

    // 8. Execute any roleplay action via `!rp <action> [@user]` (including conflicted names like `!rp kick`, `!rp hide`)
    if (ACTION_MAP.has(sub)) {
      let target = message.mentions.users.first();
      if (!target && args[1]) {
        const cleanId = args[1].replace(/[^0-9]/g, '');
        if (cleanId) target = await message.client.users.fetch(cleanId).catch(() => null);
      }
      const payload = await buildRoleplayPayload(message.guild, message.author, target, sub);
      return message.reply(payload);
    }

    // 9. Help Menu (Default)
    const helpEmbed = new EmbedBuilder()
      .setColor(0x5865F2)
      .setTitle(`${getRandomHeadingGlyph()} Athena Roleplay & Affinity Engine | ${TICK_EMOJI}`)
      .setDescription(
        `Welcome to the expanded **Athena Roleplay & Affinity Matrix**! Engage in ${ROLEPLAY_ACTIONS.length}+ interactive anime actions with automated bidirectional counter buttons, track relationship affinity, build roleplay profiles, and propose marriage.\n\n` +
        `**__Core Roleplay Commands:__**\n` +
        `${BULLET_EMOJI} \`!rp actions [category]\` — Browse all ${ROLEPLAY_ACTIONS.length}+ actions (Social, Affection, Playful, Combat, Reactions)\n` +
        `${BULLET_EMOJI} \`!rp profile [@user]\` — View complete roleplay stats, top partners, and bio\n` +
        `${BULLET_EMOJI} \`!rp bio <text>\` — Set your custom roleplay bio card description\n` +
        `${BULLET_EMOJI} \`!rp duo @user\` — View relationship affinity matrix, bond level, and top shared actions\n` +
        `${BULLET_EMOJI} \`!rp top [overall|duos|<action>]\` — View server roleplay leaderboards\n` +
        `${BULLET_EMOJI} \`!rp routes\` — View active federated GIF providers (Klipy, Nekos Best, OtakuGifs, Purrbot, etc.)\n` +
        `${BULLET_EMOJI} \`!rp marry @user\` — Propose marriage with interactive Accept/Decline buttons\n` +
        `${BULLET_EMOJI} \`!rp divorce\` — Part ways and dissolve marriage status\n\n` +
        `**__Quick Action Examples:__**\n` +
        `\`!hi\` (\`hello\`,\`hola\`) · \`!bye\` (\`cya\`,\`seeya\`,\`farewell\`) · \`!gm\` · \`!gn\` (\`goodnight\`) · \`!ty\` (\`thanks\`) · \`!sorry\` (\`oops\`) · \`!bow\` · \`!salute\` (\`o7\`) · \`!clap\` (\`gg\`) · \`!hug\` · \`!love\` (\`ily\`)\n\n` +
        `**__Clearance & No-Prefix Policy:__**\n` +
        `${BULLET_EMOJI} **Public With Prefix:** All ${ROLEPLAY_ACTIONS.length}+ actions work for everyone without Extra Owner — and **every** RP card (solo, \`@Athena\`, & \`@user\`) includes interactive reaction buttons.\n` +
        `${BULLET_EMOJI} **No-Prefix Access (Bot Owner Only):** Only the **Bot Owner** can grant or revoke **no-prefix roleplay** (\`rpgrant\` / \`rpnp\`) for a **server** (\`rpgrant server\`), an **individual user** (\`rpgrant @user\`), or **globally** (\`rpgrant global\`).`
      )
      .setFooter({ text: 'Athena Roleplay & Affinity Matrix • V2.0' });

    return message.reply({ embeds: [helpEmbed] });
  },

  async executeSlash(interaction) {
    const sub = interaction.options.getString('subcommand') || 'help';
    const targetUser = interaction.options.getUser('target');

    if (sub === 'actions') {
      const payload = buildCatalogPayload();
      return interaction.reply(payload);
    }
    if (sub === 'profile') {
      const u = targetUser || interaction.user;
      const payload = await buildUserProfilePayload(interaction.guild, u);
      return interaction.reply(payload);
    }
    if (sub === 'duo') {
      if (!targetUser || targetUser.id === interaction.user.id) {
        return interaction.reply({
          content: `-# ${WARN_EMOJI} **Please select another member to view your duo affinity matrix!**`,
          flags: MessageFlags.Ephemeral
        });
      }
      const payload = await buildDuoAffinityPayload(interaction.guild, interaction.user, targetUser);
      return interaction.reply(payload);
    }
    if (sub === 'top') {
      const payload = await buildLeaderboardPayload(interaction.guild, 'overall');
      return interaction.reply(payload);
    }
    if (sub === 'routes') {
      const payload = buildRoutesStatusPayload();
      return interaction.reply(payload);
    }

    const helpEmbed = new EmbedBuilder()
      .setColor(0x5865F2)
      .setTitle(`${getRandomHeadingGlyph()} Athena Roleplay & Affinity Engine | ${TICK_EMOJI}`)
      .setDescription(
        `Welcome to the expanded **Athena Roleplay & Affinity Matrix**! Engage in ${ROLEPLAY_ACTIONS.length}+ interactive anime actions with automated bidirectional counter buttons, track relationship affinity, build roleplay profiles, and propose marriage.\n\n` +
        `${BULLET_EMOJI} Use \`!rp actions\` to view all ${ROLEPLAY_ACTIONS.length}+ commands (\`!bye\`, \`!hi\`, \`!gm\`, \`!gn\`, \`!ty\`, \`!sorry\`, \`!clap\`, etc.).\n` +
        `${BULLET_EMOJI} **Clearance:** Public with prefix! Only the **Bot Owner** can grant or revoke **no-prefix roleplay** (\`rpgrant\`) for a **server** or **individual user**.`
      )
      .setFooter({ text: 'Athena Roleplay & Affinity Matrix • V2.0' });

    return interaction.reply({ embeds: [helpEmbed] });
  }
};

// =========================================================================
// 2. CONVENIENCE STANDALONE COMMANDS (`!marry`, `!divorce`, `!affinity`, `!rpstats`)
// =========================================================================
const standaloneMarry = {
  name: 'marry',
  aliases: ['propose'],
  description: 'Propose marriage to a special someone in the server!',
  category: 'roleplay',
  async executePrefix(message, args) {
    return masterRoleplayCommand.executePrefix(message, ['marry', ...args]);
  }
};

const standaloneDivorce = {
  name: 'divorce',
  aliases: ['breakup', 'unmarry'],
  description: 'Divorce your current roleplay spouse.',
  category: 'roleplay',
  async executePrefix(message, args) {
    return masterRoleplayCommand.executePrefix(message, ['divorce', ...args]);
  }
};

const standaloneAffinity = {
  name: 'affinity',
  aliases: ['duo', 'bond'],
  description: 'Inspect your relationship matrix and bond level with another user.',
  category: 'roleplay',
  async executePrefix(message, args) {
    return masterRoleplayCommand.executePrefix(message, ['duo', ...args]);
  }
};

const standaloneProfile = {
  name: 'rpstats',
  aliases: ['rpprofile'],
  description: 'View your roleplay activity profile and top partners.',
  category: 'roleplay',
  async executePrefix(message, args) {
    return masterRoleplayCommand.executePrefix(message, ['profile', ...args]);
  }
};

const standaloneRoutes = {
  name: 'rproutes',
  aliases: ['routes', 'gifroutes'],
  description: 'View active federated GIF providers & health telemetry.',
  category: 'roleplay',
  async executePrefix(message, args) {
    return masterRoleplayCommand.executePrefix(message, ['routes', ...args]);
  }
};

// =========================================================================
// 3. DYNAMIC GENERATION OF ALL 86+ INDIVIDUAL ACTION COMMANDS
// =========================================================================
const RP_SLASH_CONFLICT_ACTIONS = new Set(['kick', 'hide', 'ban', 'mute', 'warn', 'timeout', 'lock', 'unlock', 'purge', 'clear']);
const RP_NEW_CHAT_SLASH_HIDDEN = new Set([
  'bye', 'gm', 'gn', 'sup', 'wb', 'ty', 'yw', 'sorry', 'forgive', 'bow', 'salute',
  'clap', 'fistbump', 'handshake', 'nod', 'thumbsup', 'think', 'wow', 'shock', 'sigh',
  'coffee', 'cheers', 'celebrate', 'vibe', 'sing', 'comfort', 'love', 'pray', 'flex',
  'eyeroll', 'peck', 'lurk'
]);

const RP_ALIASES = {
  hug: ['cuddleup', 'huggi'],
  kiss: ['muah', 'kisses'],
  pat: ['pet', 'patpat'],
  cuddle: ['snuggleup'],
  feed: ['nomnom'],
  slap: ['smack'],
  punch: ['fist'],
  poke: ['nudge'],
  smile: ['grin'],
  laugh: ['lol', 'haha'],
  cry: ['sob', 'tear'],
  blush: ['shy'],
  stare: ['look'],
  dance: ['boogie'],
  wink: ['blink'],
  wave: ['hello', 'hi', 'heyy', 'heya', 'hola', 'hii'],
  sleep: ['nap', 'bedtime'],
  smooch: ['smoochie'],
  headpat: ['hp'],
  holdhands: ['hh'],
  bonk: ['hammer'],
  highfive: ['h5'],
  tickle: ['tickli'],
  boop: ['snootboop'],
  yeet: ['throw'],
  shoot: ['bang'],
  cheer: ['hurray'],
  snuggle: ['cuddle2'],
  nuzzle: ['snuggle2'],
  praise: ['goodjob'],
  spin: ['twirl'],
  bite: ['chomp'],
  kick: ['footkick'],
  bully: ['mean'],
  tableflip: ['flip'],
  glare: ['stare2'],
  strike: ['hit'],
  push: ['shove'],
  pull: ['drag'],
  chase: ['tag'],
  pout: ['grumpy'],
  smug: ['heeh'],
  sip: ['drink'],
  shrug: ['dunno'],
  cringe: ['awkward'],
  run: ['flee'],
  nom: ['munch'],
  facepalm: ['fp'],
  dizzy: ['woozy'],
  hide: ['peekaboo'],
  tease: ['taunt'],
  yawn: ['sleepy'],
  confused: ['what'],
  dodge: ['evade'],
  // Greetings, Farewells & Everyday Social Vibes
  bye: ['cya', 'seeya', 'farewell', 'later', 'peaceout', 'ttyl'],
  gm: ['mornin', 'risenshine'],
  gn: ['night', 'goodnight', 'sweetdreams', 'nite'],
  sup: ['hey', 'yo', 'howdy', 'hru', 'whatsgood'],
  wb: ['imback', 'backnow'],
  ty: ['thanks', 'thankyou', 'thx', 'appreciate'],
  yw: ['anytime', 'mypleasure', 'noprob'],
  sorry: ['apologize', 'oops', 'forgiveme', 'mybad', 'sowwy'],
  forgive: ['itsokay', 'allgood'],
  bow: ['respect', 'curtsy'],
  salute: ['o7', 'respects'],
  clap: ['applaud', 'applause', 'bravo', 'encore', 'gg'],
  fistbump: ['dap', 'brofist', 'bumpfist'],
  handshake: ['shakehands', 'deal', 'truce'],
  nod: ['agree', 'yep', 'mhm', 'facts'],
  thumbsup: ['approve', 'nice', 'lgtm'],
  think: ['wonder', 'hmm', 'ponder', 'thonk'],
  wow: ['amazed', 'sparkle', 'jawdrop', 'stareyes'],
  shock: ['gasp', 'shook', 'stunned', 'oof'],
  sigh: ['exhausted', 'tired', 'phew'],
  coffee: ['tea', 'boba', 'latte', 'espresso'],
  cheers: ['toast', 'clink', 'kanpai'],
  celebrate: ['party', 'woohoo', 'confetti', 'hype'],
  vibe: ['vibing', 'jam', 'groove', 'chill'],
  sing: ['karaoke', 'hum'],
  comfort: ['soothe', 'cheerup'],
  love: ['adore', 'heart', 'ily', 'luv'],
  pray: ['beg', 'plead', 'manifest', 'amen'],
  flex: ['pose', 'aura', 'chad', 'showoff'],
  eyeroll: ['judge', 'bruh', 'really'],
  peck: ['cheek', 'sweetpeck'],
  lurk: ['peek', 'watching', 'stealth']
};

const dynamicActionCommands = ROLEPLAY_ACTIONS.map(action => ({
  name: action.id,
  aliases: RP_ALIASES[action.id] || [],
  description: `Roleplay: ${action.name} someone!`,
  category: 'roleplay',
  slashHidden: RP_SLASH_CONFLICT_ACTIONS.has(action.id) || RP_NEW_CHAT_SLASH_HIDDEN.has(action.id),
  options: [
    {
      name: 'user',
      description: `The user to ${action.name.toLowerCase()}`,
      type: 6, // USER
      required: false
    }
  ],
  async executePrefix(message, args) {
    let target = message.mentions.users.first();
    if (!target && args[0]) {
      const cleanId = args[0].replace(/[^0-9]/g, '');
      if (cleanId) {
        target = await message.client.users.fetch(cleanId).catch(() => null);
      }
    }

    const payload = await buildRoleplayPayload(message.guild, message.author, target, action.id);
    return message.reply(payload);
  },
  async executeSlash(interaction) {
    const target = interaction.options.getUser('user');
    const payload = await buildRoleplayPayload(interaction.guild, interaction.user, target, action.id);
    return interaction.reply(payload);
  }
}));

// =========================================================================
// 4. PRIMARY-OWNER PREFIX-LESS PUBLIC ROLEPLAY GRANT COMMAND (`rpgrant` / `rpnp`)
// =========================================================================
function parseRpGrantDuration(raw) {
  const input = String(raw || '').trim();
  if (!input) return { isLifetime: true, ms: null, label: 'Lifetime' };
  const lower = input.toLowerCase();
  if (['lifetime', 'perm', 'permanent', 'forever', 'inf', 'infinite', 'none'].includes(lower)) {
    return { isLifetime: true, ms: null, label: 'Lifetime' };
  }
  const monthMatch = lower.match(/^(\d+)\s*(m|mo|mon|month|months)$/);
  if (monthMatch) {
    const val = parseInt(monthMatch[1], 10);
    if (monthMatch[2] === 'm' && val > 12) {
      return { isLifetime: false, ms: val * 60_000, label: input };
    }
    return { isLifetime: false, ms: val * 30 * 86_400_000, label: input };
  }
  const ms = parseDuration(input);
  if (!ms) return null;
  return { isLifetime: false, ms, label: input };
}

async function resolveRpUserLink(client, guild, userId) {
  const cleanId = String(userId || '').replace(/[<@!>]/g, '').trim();
  if (!cleanId) return '[Unknown](https://discord.com/)';
  const member = guild?.members?.cache?.get(cleanId);
  if (member) return formatUserLink(member, guild);
  const cached = client?.users?.cache?.get(cleanId);
  if (cached) return formatUserLink(cached, guild);
  const fetched = await client?.users?.fetch(cleanId).catch(() => null);
  return formatUserLink(fetched || cleanId, guild);
}

const rpGrantCommand = {
  name: 'rpgrant',
  aliases: ['rpnp', 'rpnoprefix', 'grantrp'],
  description: 'Primary Bot Owner: Grant public prefix-less roleplay/social commands without Extra Owner.',
  category: 'owner',
  slashHidden: true,
  async executePrefix(message, args = []) {
    if (!isPrimaryBotOwnerId(message.author?.id)) {
      return message.reply(cv2.danger(
        `Primary Owner Lock | ${WRONG_EMOJI}`,
        `> ${BULLET_EMOJI} **Restricted Authority:** Only the **Primary Bot Owner** (${formatUserLink(getPrimaryBotOwnerId(), message.guild)}) can grant or revoke public prefix-less Roleplay access.`
      )).catch(() => null);
    }

    const a0 = String(args[0] || '').toLowerCase().trim();
    const revokeKeywords = new Set(['revoke', 'remove', 'rem', 'rm', 'del', 'delete', 'stop', 'off', 'deny', 'block', 'lock', 'disable']);
    const grantKeywords = new Set(['add', 'grant', 'allow', 'give', 'on', 'enable', 'open', 'unlock']);

    // Status / List Panel
    if (!a0 || ['list', 'status', 'show', 'check', 'info'].includes(a0)) {
      const access = db.getRoleplayAccess();
      const userEntries = Object.entries(access.users || {});
      const serverEntries = Object.entries(access.servers || {});
      const blockedList = access.blockedUsers || [];

      const userLines = [];
      for (let i = 0; i < userEntries.length; i++) {
        const [uid, meta] = userEntries[i];
        const link = await resolveRpUserLink(message.client, message.guild, uid);
        const exp = meta?.expiresAt ? `Expires <t:${Math.floor(meta.expiresAt / 1000)}:R>` : '`Lifetime`';
        userLines.push(`> ${BULLET_EMOJI} **${i + 1}.** ${link} (\`${uid}\`) · ${exp}`);
      }

      const serverLines = serverEntries.map(([gid, meta], idx) => {
        const gName = message.client?.guilds?.cache?.get(gid)?.name || 'Unknown Server';
        const exp = meta?.expiresAt ? `Expires <t:${Math.floor(meta.expiresAt / 1000)}:R>` : '`Lifetime`';
        return `> ${BULLET_EMOJI} **${idx + 1}.** **${gName}** (\`${gid}\`) · ${exp}`;
      });

      const blockedLines = [];
      for (let i = 0; i < blockedList.length; i++) {
        const bLink = await resolveRpUserLink(message.client, message.guild, blockedList[i]);
        blockedLines.push(`> ${BULLET_EMOJI} ${bLink} (\`${blockedList[i]}\`)`);
      }

      return message.reply(cv2.info(
        `Public Prefix-Less Roleplay Grants | ${access.globalNoPrefix ? TICK_EMOJI : WARN_EMOJI}`,
        `> ${BULLET_EMOJI} **Mode:** \`${access.globalNoPrefix ? 'GLOBAL ACTIVE (Public Without Prefix Everywhere)' : 'GRANT-ONLY (Only Granted Users & Servers Run Without Prefix)'}\`\n` +
        `> ${BULLET_EMOJI} **Prefix Mode (\`!\`):** \`PUBLIC\` *(No Extra Ownership Required Anywhere)*\n\n` +
        `**Granted Users (${userLines.length})**\n${userLines.join('\n') || `> ${BULLET_EMOJI} None`}\n\n` +
        `**Granted Servers (${serverLines.length})**\n${serverLines.join('\n') || `> ${BULLET_EMOJI} None`}\n` +
        (blockedLines.length > 0 ? `\n**Revoked User Overrides (${blockedLines.length})**\n${blockedLines.join('\n')}\n` : '') +
        `\n-# **Commands:** \`rpgrant @user [dur]\`, \`rpgrant server [id] [dur]\`, \`rpgrant global\`, \`rpgrant revoke <@user|server|global>\`, \`rpgrant clear\``
      )).catch(() => null);
    }

    // Clear All Grants
    if (['clear', 'reset', 'wipe'].includes(a0)) {
      const res = db.clearRoleplayNoPrefixGrants(message.author.id);
      return message.reply(cv2.success(
        `Roleplay Grants Cleared | ${TICK_EMOJI}`,
        `> ${BULLET_EMOJI} Cleared \`${res.usersCleared}\` user grant(s), \`${res.serversCleared}\` server grant(s)${res.wasGlobal ? ', and disabled **Global Mode**' : ''}.\n` +
        `-# Roleplay commands remain **Public** with \`!\` prefix; prefix-less execution is now locked until re-granted.`
      )).catch(() => null);
    }

    // Determine grant vs revoke mode
    let mode = 'grant';
    let rest = [...args];
    if (revokeKeywords.has(a0)) {
      mode = 'revoke';
      rest = args.slice(1);
    } else if (grantKeywords.has(a0)) {
      mode = 'grant';
      rest = args.slice(1);
    }

    // Standalone "rpgrant off" / "rpgrant lock" / "rpgrant disable" / "rpgrant stop"
    if (mode === 'revoke' && rest.length === 0) {
      db.setRoleplayGlobalNoPrefix(false, message.author.id);
      return message.reply(cv2.success(
        `Global Prefix-Less Roleplay Disabled | ${TICK_EMOJI}`,
        `> ${BULLET_EMOJI} Prefix-less Roleplay now works **only** for explicitly granted users or servers.\n` +
        `-# Use \`rpgrant clear\` to also remove individual user/server grants.`
      )).catch(() => null);
    }

    const rawFirst = String(rest[0] || '').toLowerCase().trim();

    // Global mode toggle: "rpgrant global", "rpgrant all", "rpgrant everyone", "rpgrant revoke global"
    if (['global', 'all', 'everyone', 'world', 'everywhere'].includes(rawFirst) || (a0 === 'on' || a0 === 'enable' || a0 === 'open' || a0 === 'unlock') && rest.length === 0) {
      const enableGlobal = mode === 'grant';
      db.setRoleplayGlobalNoPrefix(enableGlobal, message.author.id);
      return message.reply(cv2.success(
        `Roleplay No-Prefix ${enableGlobal ? 'Enabled Globally' : 'Disabled Globally'} | ${TICK_EMOJI}`,
        enableGlobal
          ? `> ${BULLET_EMOJI} All members across all servers can now run public Roleplay & Social commands (` +
            `\`hi\`, \`bye\`, \`gm\`, \`gn\`, \`hug\`, \`pat\`, etc.) **without prefix** and **without Extra Ownership**.\n` +
            `-# Use \`rpgrant revoke global\` or \`rpgrant off\` to revert anytime.`
          : `> ${BULLET_EMOJI} Disabled global prefix-less Roleplay mode. Only explicitly granted users and servers retain prefix-less access.`
      )).catch(() => null);
    }

    // Server / Guild scope: "rpgrant server [id] [dur]", "rpgrant here [dur]", "rpgrant revoke server [id]"
    if (['server', 'guild', 'here', 'this'].includes(rawFirst)) {
      const argAfter = String(rest[1] || '').trim();
      const explicitGid = /^\d{17,20}$/.test(argAfter.replace(/[<@#>]/g, '')) ? argAfter.replace(/[<@#>]/g, '') : null;
      const targetGuildId = explicitGid || message.guild?.id;
      if (!targetGuildId) {
        return message.reply(cv2.warn(`Server ID Required | ${WARN_EMOJI}`, 'Run inside a server or pass a valid Server ID: `rpgrant server <guildId>`.')).catch(() => null);
      }

      const guildName = message.client?.guilds?.cache?.get(targetGuildId)?.name || `Server ${targetGuildId}`;

      if (mode === 'revoke') {
        const res = db.revokeRoleplayNoPrefixServer(targetGuildId, message.author.id);
        return message.reply(cv2.success(
          `Server Roleplay No-Prefix Revoked | ${TICK_EMOJI}`,
          res.removed
            ? `> ${BULLET_EMOJI} Revoked prefix-less public Roleplay access from **${guildName}** (\`${targetGuildId}\`).`
            : `> ${BULLET_EMOJI} **${guildName}** (\`${targetGuildId}\`) did not have a server-wide RP No-Prefix grant.`
        )).catch(() => null);
      }

      const durRaw = (explicitGid ? rest.slice(2) : rest.slice(1)).join(' ').trim();
      const parsedDur = parseRpGrantDuration(durRaw);
      if (!parsedDur) {
        return message.reply(cv2.warn(`Invalid Duration | ${WARN_EMOJI}`, 'Valid examples: `30min`, `1h`, `1d`, `1w`, `1m`, `1y`, or `lifetime`.')).catch(() => null);
      }
      const expiresAt = parsedDur.isLifetime ? null : (Date.now() + parsedDur.ms);
      db.grantRoleplayNoPrefixServer(targetGuildId, message.author.id, expiresAt);
      const expStr = expiresAt ? ` · Expires <t:${Math.floor(expiresAt / 1000)}:R>` : ' · `Lifetime`';
      return message.reply(cv2.success(
        `Server Roleplay No-Prefix Granted | ${TICK_EMOJI}`,
        `> ${BULLET_EMOJI} **Server:** **${guildName}** (\`${targetGuildId}\`)\n` +
        `> ${BULLET_EMOJI} **Scope:** All members can run public Roleplay & Social commands **without prefix** and **without Extra Ownership**.\n` +
        `> ${BULLET_EMOJI} **Duration:** \`${parsedDur.label}\`${expStr}`
      )).catch(() => null);
    }

    // User scope: "rpgrant @user [dur]", "rpgrant user <@user|id> [dur]", "rpgrant revoke @user"
    if (['user', 'users', 'member'].includes(rawFirst)) {
      rest = rest.slice(1);
    }

    let targetUid = null;
    const rawUserTok = String(rest[0] || '').trim();
    const cleanedTok = rawUserTok.replace(/[<@!>]/g, '');
    if (/^\d{17,20}$/.test(cleanedTok)) {
      targetUid = cleanedTok;
    } else {
      const resolved = await resolveGuildTargetUser(message, rawUserTok);
      if (resolved?.id) targetUid = resolved.id;
    }

    if (!targetUid) {
      return message.reply(cv2.warn(
        `Invalid or Missing Target | ${WARN_EMOJI}`,
        `Specify a user, \`server\`, or \`global\`.\n\n` +
        `> ${BULLET_EMOJI} \`rpgrant @user [duration]\` — Allow user to run public roleplay commands without prefix\n` +
        `> ${BULLET_EMOJI} \`rpgrant server [guildId] [duration]\` — Allow an entire server without prefix\n` +
        `> ${BULLET_EMOJI} \`rpgrant global\` — Enable prefix-less public roleplay globally\n` +
        `> ${BULLET_EMOJI} \`rpgrant revoke <@user|server|global>\` — Revoke access\n` +
        `> ${BULLET_EMOJI} \`rpgrant list\` / \`rpgrant clear\` — Inspect or wipe grants`
      )).catch(() => null);
    }

    const userLink = await resolveRpUserLink(message.client, message.guild, targetUid);

    if (mode === 'revoke') {
      const res = db.revokeRoleplayNoPrefixUser(targetUid, message.author.id);
      return message.reply(cv2.success(
        `Roleplay No-Prefix Revoked | ${TICK_EMOJI}`,
        `> ${BULLET_EMOJI} Revoked public prefix-less Roleplay access from ${userLink} (\`${targetUid}\`)${res.blocked ? ' *(override blocked while server/global active)*' : ''}.\n` +
        `-# They can still use public \`!\` prefix roleplay commands like \`!hi\` and \`!bye\`.`
      )).catch(() => null);
    }

    const durRaw = (rawUserTok ? rest.slice(1) : rest).join(' ').trim();
    const parsedDur = parseRpGrantDuration(durRaw);
    if (!parsedDur) {
      return message.reply(cv2.warn(`Invalid Duration | ${WARN_EMOJI}`, 'Valid examples: `30min`, `1h`, `1d`, `1w`, `1m`, `1y`, or `lifetime`.')).catch(() => null);
    }
    const expiresAt = parsedDur.isLifetime ? null : (Date.now() + parsedDur.ms);
    const res = db.grantRoleplayNoPrefixUser(targetUid, message.author.id, expiresAt);
    const expStr = expiresAt ? ` · Expires <t:${Math.floor(expiresAt / 1000)}:R>` : ' · `Lifetime`';

    return message.reply(cv2.success(
      `Roleplay No-Prefix Granted | ${TICK_EMOJI}`,
      `> ${BULLET_EMOJI} **Granted User:** ${userLink} (\`${targetUid}\`)${res.alreadyGranted ? ' *(updated)*' : ''}\n` +
      `> ${BULLET_EMOJI} **Access:** Can execute all public Roleplay & Social commands (` +
      `\`hi\`, \`bye\`, \`gm\`, \`gn\`, \`hug\`, \`pat\`, etc.) **without prefix** and **without Extra Ownership**.\n` +
      `> ${BULLET_EMOJI} **Restriction:** Prefix-less bypass applies strictly to public Roleplay commands — admin/mod/NP commands are NOT granted.\n` +
      `> ${BULLET_EMOJI} **Duration:** \`${parsedDur.label}\`${expStr}`
    )).catch(() => null);
  }
};

export { RP_ALIASES, rpGrantCommand };

// Export all commands combined
export const commands = [
  masterRoleplayCommand,
  standaloneMarry,
  standaloneDivorce,
  standaloneAffinity,
  standaloneProfile,
  standaloneRoutes,
  rpGrantCommand,
  ...dynamicActionCommands
];

export default commands;
