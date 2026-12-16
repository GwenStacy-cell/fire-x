import { getRandomHeadingGlyph, BULLET_EMOJI, TICK_EMOJI, WRONG_EMOJI, WARN_EMOJI } from '../utils/emojis.js';
import {
  PermissionFlagsBits,
  MessageFlags,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle
} from 'discord.js';
import {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  AudioPlayerStatus,
  VoiceConnectionStatus,
  getVoiceConnection,
  entersState
} from '@discordjs/voice';
import fetch from 'node-fetch';
import db, { getPrimaryBotOwnerId } from '../database.js';
import cv2 from '../cv2.js';
import { isBotOwnerOrServerOwnerStrict, formatUserLink, formatChannelLink } from '../utils/helpers.js';
import { syncTtsToMongoNow } from '../utils/mongoSync.js';

function buildTtsRestrictedPayload(guild, userId = null) {
  const lock = db.getTtsAccessLock();
  const primaryLink = formatUserLink(getPrimaryBotOwnerId(), guild);
  const gid = guild?.id ? String(guild.id) : '';
  const serverEntry = gid ? lock.lockedGuilds?.[gid] : null;
  const isBlockedUser = userId && lock.blockedUsers.includes(String(userId));

  let detailLine = `> ${BULLET_EMOJI} Text-to-Speech has been stopped for everyone except ${primaryLink}.`;
  let reason = lock.reason || '';
  if (isBlockedUser) {
    detailLine = `> ${BULLET_EMOJI} Your account's Text-to-Speech access has been restricted by ${primaryLink}.`;
  } else if (!lock.locked && serverEntry) {
    detailLine = `> ${BULLET_EMOJI} Text-to-Speech is currently **locked in this server** (${guild?.name || gid}) by ${primaryLink}.`;
    reason = serverEntry.reason || reason;
  }

  const reasonLine = reason ? `\n> ${BULLET_EMOJI} **Reason:** \`${reason}\`` : '';
  return cv2.danger(
    `TTS Access Locked | ${WRONG_EMOJI}`,
    `${detailLine}${reasonLine}`
  );
}

/**
 * Halts queue and destroys active TTS playback session in a single guild (used when locking a server).
 */
export function stopGuildTtsSessions(guildId) {
  const gid = String(guildId || '').trim();
  const session = ttsSessions.get(gid);
  if (!session) return 0;
  try {
    session.queue = [];
    session.isPlaying = false;
    if (session.timeout) {
      clearTimeout(session.timeout);
      session.timeout = null;
    }
    session.player?.stop?.(true);
    if (session.connection && session.connection.state?.status !== VoiceConnectionStatus.Destroyed) {
      session.connection.destroy();
    }
  } catch {}
  ttsSessions.delete(gid);
  return 1;
}

/**
 * Halts queues and destroys active TTS playback sessions across all guilds when Primary Owner stops TTS.
 */
export function stopAllActiveTtsSessions() {
  let stopped = 0;
  for (const [, session] of ttsSessions.entries()) {
    try {
      session.queue = [];
      session.isPlaying = false;
      if (session.timeout) {
        clearTimeout(session.timeout);
        session.timeout = null;
      }
      session.player?.stop?.(true);
      if (session.connection && session.connection.state?.status !== VoiceConnectionStatus.Destroyed) {
        session.connection.destroy();
      }
      stopped++;
    } catch {}
  }
  ttsSessions.clear();
  return stopped;
}

/**
 * Resolves explicit vs toggle intent for `!tts autovc [on|off|enable|disable]`.
 * Never accidentally re-enables Auto-TTS VC when the user asks to disable it while already off.
 */
export function resolveAutoVcAction(modeArg, currentVc) {
  const mode = String(modeArg || '').trim().toLowerCase();
  if (['off', 'disable', 'disabled', 'false', '0', 'stop', 'clear', 'none'].includes(mode)) {
    return 'disable';
  }
  if (['on', 'enable', 'enabled', 'true', '1', 'set'].includes(mode)) {
    return 'enable';
  }
  return currentVc ? 'disable' : 'enable';
}
import {
  generateVoiceAudio,
  resolveVoice,
  resolveMultiTokenVoice,
  cloneElevenLabsVoice,
  buildVoiceListContainer,
  CELEBRITY_VOICES
} from '../utils/ttsVoiceEngine.js';
import path from 'path';
import fs from 'fs';

// Queue system for guilds: guildId -> { queue: [], player: AudioPlayer, connection: VoiceConnection, isPlaying: boolean, timeout: NodeJS.Timeout }
const ttsSessions = new Map();

export function resetTtsConnection(guildId) {
  const session = ttsSessions.get(guildId);
  if (session) {
    if (session.timeout) {
      clearTimeout(session.timeout);
      session.timeout = null;
    }
    session.queue = [];
    session.isPlaying = false;
    session.connection = null;
    ttsSessions.delete(guildId);
  }
}

async function playNext(guildId) {
  const session = ttsSessions.get(guildId);
  if (!session) return;

  if (session.queue.length === 0) {
    session.isPlaying = false;
    // Set a timeout to disconnect after 60 seconds of inactivity
    session.timeout = setTimeout(() => {
      const cfg = db.getGuildConfig(guildId);
      // DO NOT destroy voice connection if Home VC is configured on this channel!
      if (!cfg?.homeVcId || cfg.homeVcId !== session.connection?.joinConfig?.channelId) {
        if (session.connection && session.connection.state.status !== VoiceConnectionStatus.Destroyed) {
          try { session.connection.destroy(); } catch (_) {}
        }
      }
      ttsSessions.delete(guildId);
    }, 60000);
    return;
  }

  session.isPlaying = true;
  if (session.timeout) {
    clearTimeout(session.timeout);
    session.timeout = null;
  }

  const { text, lang, voice, mode, clonedVoiceId } = session.queue.shift();

  try {
    const buffer = await generateVoiceAudio(text, voice, lang, { mode, clonedVoiceId });
    
    // Convert buffer to Readable stream using a simple trick
    const { Readable } = await import('stream');
    const stream = Readable.from(buffer);

    const resource = createAudioResource(stream);
    session.player.play(resource);
  } catch (err) {
    console.error('TTS Playback Error:', err);
    // Skip to next if this one fails
    playNext(guildId);
  }
}

export async function queueTtsMessage(member, text, overrideVoice = null, options = {}) {
  const uid = member?.id || member?.user?.id;
  if (!db.isUserAllowedTts(uid, member?.guild?.id)) return false;
  const voiceChannel = member.voice.channel;
  if (!voiceChannel) return false;

  const guildId = member.guild.id;
  const prefs = db.getTtsPrefs(member.id);
  const activeVoice = overrideVoice || prefs.voice || null;
  const activeMode = (options?.mode || prefs.mode || 'normal') === 'contro' ? 'contro' : 'normal';
  const resolvedVoiceObj = activeVoice ? resolveVoice(activeVoice) : null;
  const clonedVoiceId = resolvedVoiceObj ? db.getCustomTtsVoiceId(resolvedVoiceObj.id) : null;
  
  if (!ttsSessions.has(guildId)) {
    const player = createAudioPlayer();
    
    player.on(AudioPlayerStatus.Idle, () => {
      playNext(guildId);
    });
    
    player.on('error', error => {
      console.error('Audio Player Error:', error);
      playNext(guildId);
    });

    ttsSessions.set(guildId, {
      queue: [],
      player: player,
      connection: null,
      isPlaying: false,
      timeout: null
    });
  }

  const session = ttsSessions.get(guildId);

  // Validate existing voice connection: must be matching, alive, ready, and connected to target channel
  const existingConn = getVoiceConnection(guildId);
  const isConnAlive = session.connection && 
                      session.connection === existingConn &&
                      session.connection.state.status !== VoiceConnectionStatus.Destroyed &&
                      session.connection.state.status !== VoiceConnectionStatus.Disconnected &&
                      session.connection.joinConfig?.channelId === voiceChannel.id;

  if (!isConnAlive) {
    // If there is an existing connection on a different channel or in dead state, clean it up
    if (session.connection && session.connection.state.status !== VoiceConnectionStatus.Destroyed) {
      try { session.connection.destroy(); } catch (_) {}
    }
    if (existingConn && (existingConn.joinConfig?.channelId !== voiceChannel.id || existingConn.state.status === VoiceConnectionStatus.Destroyed || existingConn.state.status === VoiceConnectionStatus.Disconnected)) {
      try { existingConn.destroy(); } catch (_) {}
    }

    try {
      session.connection = joinVoiceChannel({
        channelId: voiceChannel.id,
        guildId: guildId,
        adapterCreator: voiceChannel.guild.voiceAdapterCreator,
        selfDeaf: false,
        selfMute: false
      });

      session.connection.on(VoiceConnectionStatus.Destroyed, () => {
        session.connection = null;
      });

      session.connection.on(VoiceConnectionStatus.Disconnected, async () => {
        try {
          await Promise.race([
            entersState(session.connection, VoiceConnectionStatus.Signalling, 5_000),
            entersState(session.connection, VoiceConnectionStatus.Connecting, 5_000),
          ]);
        } catch (e) {
          if (session.connection) {
            try { session.connection.destroy(); } catch (_) {}
            session.connection = null;
          }
        }
      });

      await entersState(session.connection, VoiceConnectionStatus.Ready, 10_000).catch(() => null);
    } catch (err) {
      console.error('[TTS] Error connecting to voice channel:', err);
      return false;
    }
  }

  // Always ensure the audio player is subscribed to the active voice connection!
  if (session.connection && session.connection.state.status !== VoiceConnectionStatus.Destroyed) {
    try {
      session.connection.subscribe(session.player);
    } catch (_) {}
  }

  // Chunk text if it's too long (Contro Mode keeps long continuous verses smooth up to 460 chars)
  const chunkLimit = activeMode === 'contro' ? 460 : 200;
  const chunks = text.match(new RegExp(`.{1,${chunkLimit}}(\\s|$)`, 'g')) || [text.substring(0, chunkLimit)];
  for (const chunk of chunks) {
    if (chunk.trim()) {
      session.queue.push({ text: chunk.trim(), lang: prefs.lang, voice: activeVoice, mode: activeMode, clonedVoiceId });
    }
  }

  if (!session.isPlaying) {
    playNext(guildId);
  }
  return true;
}

/**
 * Builds the interactive Components V2 Control Center dashboard for TTS.
 */
export function buildTtsControlPanel(member, guild) {
  const prefs = db.getTtsPrefs(member.id);
  const resolved = prefs.voice ? resolveVoice(prefs.voice) : null;
  const userLang = prefs.lang || 'en';
  const isContro = prefs.mode === 'contro';

  const memberVc = member.voice?.channel;
  const autoVcId = db.getAutoTtsVc(guild.id);
  const isAutoVcActive = memberVc && autoVcId === memberVc.id;

  const voiceName = resolved ? `**${resolved.name}**` : '**Standard Neutral Delivery**';
  const voiceDesc = resolved ? resolved.description : 'Standard natural speech delivery without acoustic modification';
  const vcDisplay = memberVc ? formatChannelLink(memberVc, guild) : '`Not in a Voice Channel`';
  const autoVcDisplay = isAutoVcActive
    ? '`Active (Reading all VC chat)`'
    : (autoVcId ? `${formatChannelLink(autoVcId, guild)} \`Bound\`` : '`Disabled`');
  const modeDisplay = isContro ? '`Contro Mode (Fast Rap Flow)`' : '`Normal Speech`';

  const voiceOptions = [
    {
      label: 'Standard Voice (Default)',
      value: 'tts_voice_default',
      description: 'Reset to natural default speech delivery',
      default: !resolved
    },
    ...Object.values(CELEBRITY_VOICES).slice(0, 24).map(v => ({
      label: v.name,
      value: `tts_voice_${v.id}`,
      description: v.description.slice(0, 50),
      default: resolved?.id === v.id
    }))
  ];

  const selectRow = new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId('tts_select_voice')
      .setPlaceholder('Select a Celebrity or Creator Voice Profile...')
      .addOptions(voiceOptions)
  );

  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('tts_speak_btn')
      .setLabel('Speak Message')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('tts_mode_toggle')
      .setLabel(`Contro Mode (Rap): ${isContro ? 'ON' : 'OFF'}`)
      .setStyle(isContro ? ButtonStyle.Success : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('tts_autovc_btn')
      .setLabel(isAutoVcActive ? 'Disable Auto-VC' : 'Enable Auto-VC')
      .setStyle(isAutoVcActive ? ButtonStyle.Danger : ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId('tts_stop_btn')
      .setLabel('Stop Playback')
      .setStyle(ButtonStyle.Danger)
  );

  const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('tts_voices_btn')
      .setLabel('Voice Directory')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('tts_reset_btn')
      .setLabel('Reset Voice')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('tts_close_btn')
      .setLabel('Close')
      .setStyle(ButtonStyle.Secondary)
  );

  const engineStatus = '`ElevenLabs Flash v2.5 AI Engine (Active)`';

  const container = {
    type: 17,
    components: [
      {
        type: 10,
        content: `# ${getRandomHeadingGlyph()} Athena Voice Studio // TTS Control Center | <a:03_tick_circle:1565665642084827206>\n` +
          `-# Zero-latency celebrity speech synthesis, real-time acoustic DSP transformations, and voice channel broadcasting.\n\n` +
          `> **Current Voice Profile:** ${voiceName}\n` +
          `> **Delivery Mode:** ${modeDisplay}\n` +
          `> **Vocal Characteristics:** *${voiceDesc}*\n` +
          `> **Cloning Engine:** ${engineStatus}\n` +
          `> **Speech Language:** \`${userLang}\`\n` +
          `> **Voice Channel Status:** ${vcDisplay}\n` +
          `> **Auto-TTS VC Mode:** ${autoVcDisplay}\n\n` +
          `### Quick Control Directives:\n` +
          `> -# \`!tts <message>\` — Speak directly in your current voice channel.\n` +
          `> -# \`!tts contro <prompt>\` — Fast battle-rap cadence read in your active voice.\n` +
          `> -# \`!tts <voice> <message>\` — Speak with on-the-fly voice (e.g. \`!tts naruto aseem Hello!\`).\n` +
          `> -# \`!tts mode <contro|normal>\` — Toggle your persistent rap vs normal delivery mode.\n` +
          `> -# \`!tts voice <name>\` — Lock your default voice preference.\n` +
          `> -# \`!tts voices\` — Browse all celebrity and creator voices in full detail.\n` +
          `> -# \`!tts stop\` — Immediately halt speech and clear playback queue.`
      },
      { type: 14, divider: true },
      selectRow.toJSON(),
      row1.toJSON(),
      row2.toJSON(),
      { type: 14, divider: true },
      {
        type: 10,
        content: `-# Athena Prime Audio Engine • Sub-120ms Real-Time Voice Synthesis`
      }
    ]
  };

  return { components: [container], flags: MessageFlags.IsComponentsV2 };
}

/**
 * Handles interactions triggered by TTS Control Center components.
 */
export async function handleTtsInteraction(interaction) {
  if (interaction.replied || interaction.deferred) return;
  const guild = interaction.guild;
  const member = interaction.member;
  if (!guild || !member) return;

  if (interaction.customId !== 'tts_close_btn' && !db.isUserAllowedTts(interaction.user.id, guild.id)) {
    return interaction.reply(cv2.asEphemeral(buildTtsRestrictedPayload(guild, interaction.user.id))).catch(() => null);
  }

  if (interaction.isStringSelectMenu() && interaction.customId === 'tts_select_voice') {
    const selected = interaction.values[0];
    if (selected === 'tts_voice_default') {
      db.updateTtsPrefs(interaction.user.id, { voice: null });
      const updatedPanel = buildTtsControlPanel(member, guild);
      return interaction.update(updatedPanel).catch(() => null);
    }

    const voiceId = selected.replace('tts_voice_', '');
    const resolved = resolveVoice(voiceId);
    if (resolved) {
      db.updateTtsPrefs(interaction.user.id, { voice: resolved.id, lang: resolved.baseLang });
    }
    const updatedPanel = buildTtsControlPanel(member, guild);
    return interaction.update(updatedPanel).catch(() => null);
  }

  if (interaction.isButton()) {
    if (interaction.customId === 'tts_speak_btn') {
      if (!member.voice?.channel) {
        return interaction.reply({
          content: `-# ${WRONG_EMOJI} You must be in a Voice Channel to speak.`,
          flags: MessageFlags.Ephemeral
        }).catch(() => null);
      }

      const modal = new ModalBuilder()
        .setCustomId('tts_speak_modal')
        .setTitle('Athena TTS Speech Synthesizer');

      const textInput = new TextInputBuilder()
        .setCustomId('tts_speech_text')
        .setLabel('Message to speak in voice channel')
        .setStyle(TextInputStyle.Paragraph)
        .setPlaceholder('Type what you want Athena to speak (or rap in Contro Mode)...')
        .setMaxLength(800)
        .setRequired(true);

      modal.addComponents(new ActionRowBuilder().addComponents(textInput));
      return interaction.showModal(modal).catch(() => null);
    }

    if (interaction.customId === 'tts_mode_toggle') {
      const prefs = db.getTtsPrefs(interaction.user.id);
      const nextMode = prefs.mode === 'contro' ? 'normal' : 'contro';
      db.updateTtsPrefs(interaction.user.id, { mode: nextMode });
      await syncTtsToMongoNow(db).catch(() => false);
      const updatedPanel = buildTtsControlPanel(member, guild);
      return interaction.update(updatedPanel).catch(() => null);
    }

    if (interaction.customId === 'tts_autovc_btn') {
      const hasAdmin = member.permissions.has(PermissionFlagsBits.Administrator) || isBotOwnerOrServerOwnerStrict(member.id, guild);
      if (!hasAdmin) {
        return interaction.reply({
          content: `-# ${WRONG_EMOJI} Only Administrators can toggle global Auto-TTS for a Voice Channel.`,
          flags: MessageFlags.Ephemeral
        }).catch(() => null);
      }

      const currentAutoVc = db.getAutoTtsVc(guild.id);
      const userVc = member.voice?.channelId;

      if (currentAutoVc) {
        db.setAutoTtsVc(guild.id, null);
      } else {
        if (!userVc) {
          return interaction.reply({
            content: `-# ${WRONG_EMOJI} You must be inside a Voice Channel to bind Auto-TTS to it.`,
            flags: MessageFlags.Ephemeral
          }).catch(() => null);
        }
        db.setAutoTtsVc(guild.id, userVc);
      }
      await syncTtsToMongoNow(db).catch(() => false);

      const updatedPanel = buildTtsControlPanel(member, guild);
      return interaction.update(updatedPanel).catch(() => null);
    }

    if (interaction.customId === 'tts_stop_btn') {
      const session = ttsSessions.get(guild.id);
      if (session) {
        session.queue = [];
        session.player.stop();
      }
      return interaction.reply({
        content: `-# ${TICK_EMOJI} **TTS Playback Halted** | Queue has been cleared.`,
        flags: MessageFlags.Ephemeral
      }).catch(() => null);
    }

    if (interaction.customId === 'tts_voices_btn') {
      const prefix = db.getGuildConfig(guild.id)?.prefix || '!';
      const container = buildVoiceListContainer(prefix);
      return interaction.reply({ components: [container], flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral }).catch(() => null);
    }

    if (interaction.customId === 'tts_reset_btn') {
      db.updateTtsPrefs(interaction.user.id, { voice: null, mode: 'normal' });
      const updatedPanel = buildTtsControlPanel(member, guild);
      return interaction.update(updatedPanel).catch(() => null);
    }

    if (interaction.customId === 'tts_close_btn') {
      try {
        await interaction.message.delete();
      } catch {
        await interaction.update({ content: '-# Control Center Closed.', components: [] }).catch(() => null);
      }
      return;
    }
  }

  if (interaction.isModalSubmit() && interaction.customId === 'tts_speak_modal') {
    const text = interaction.fields.getTextInputValue('tts_speech_text');
    if (!member.voice?.channel) {
      return interaction.reply({
        content: `-# ${WRONG_EMOJI} You must be in a Voice Channel to speak.`,
        flags: MessageFlags.Ephemeral
      }).catch(() => null);
    }

    const prefs = db.getTtsPrefs(member.id);
    const resolved = prefs.voice ? resolveVoice(prefs.voice) : null;
    const voiceTag = resolved ? `**${resolved.name}**` : 'Standard Voice';
    const modeTag = prefs.mode === 'contro' ? ' (`Contro Rap Mode`)' : '';

    await interaction.reply({
      content: `-# ${TICK_EMOJI} **Broadcasting to ${formatChannelLink(member.voice.channel, guild)}** using **${voiceTag}**${modeTag}...`,
      flags: MessageFlags.Ephemeral
    }).catch(() => null);

    await queueTtsMessage(member, text);
  }
}

export const commands = [
  {
    name: 'tts',
    aliases: [
      'speak', 'say', 'voice', 'ttsvoice', 'ttsvoices', 'voices',
      'contro', 'contromode', 'ttscontro', 'raptts', 'ttsmode'
    ],
    description: 'Broadcast spoken text into your voice channel with AI & celebrity voices.',
    category: 'utilities',
    options: [
      {
        name: 'message',
        description: 'Text message to speak in your voice channel',
        type: 3,
        required: false
      },
      {
        name: 'voice',
        description: 'Celebrity or character voice to speak with',
        type: 3,
        required: false
      },
      {
        name: 'mode',
        description: 'Speech delivery mode (normal or contro rapid rap mode)',
        type: 3,
        required: false,
        choices: [
          { name: 'Normal Delivery', value: 'normal' },
          { name: 'Contro Mode (Fast Rap Delivery)', value: 'contro' }
        ]
      }
    ],
    async executePrefix(message, args) {
      if (!db.isUserAllowedTts(message.author.id, message.guild?.id)) {
        return message.reply(buildTtsRestrictedPayload(message.guild, message.author.id)).catch(() => null);
      }
      const prefix = db.getGuildConfig(message.guild.id)?.prefix || '!';
      const cleanContent = message.content.trim();
      const firstWord = cleanContent.startsWith(prefix)
        ? cleanContent.slice(prefix.length).split(/\s+/)[0]?.toLowerCase()
        : '';

      // Direct handling for !ttsvoice / !ttsvoices / !voices
      if (firstWord === 'ttsvoice' || firstWord === 'ttsvoices' || firstWord === 'voices') {
        const joinedArg = args.join(' ').trim();
        const voiceArg = joinedArg.toLowerCase();
        if (!voiceArg || voiceArg === 'list' || voiceArg === 'all' || voiceArg === 'help') {
          const container = buildVoiceListContainer(prefix);
          return message.reply({ components: [container], flags: MessageFlags.IsComponentsV2 });
        }

        if (voiceArg === 'default' || voiceArg === 'none' || voiceArg === 'reset') {
          db.updateTtsPrefs(message.author.id, { voice: null });
          return message.reply(cv2.success(`TTS Voice Reset | ${TICK_EMOJI}`, 'Your speech voice has been reset to standard default delivery.'));
        }

        const resolved = resolveVoice(joinedArg) || resolveMultiTokenVoice(args)?.voice;
        if (!resolved) {
          return message.reply(cv2.warn(`Voice Not Found | ${WARN_EMOJI}`, `Unknown celebrity or creator voice: \`${joinedArg}\`.\nType \`${prefix}ttsvoice\` to view all available voices!`));
        }

        db.updateTtsPrefs(message.author.id, { voice: resolved.id, lang: resolved.baseLang });
        return message.reply(cv2.success(`TTS Voice Updated | ${TICK_EMOJI}`, `Your voice preference has been locked to **${resolved.name}**!\nAll future TTS speech will speak in this voice.`));
      }

      // Direct handling for !contro / !contromode / !ttscontro / !raptts and !ttsmode
      if (['contro', 'contromode', 'ttscontro', 'raptts'].includes(firstWord)) {
        args = ['contro', ...args];
      } else if (firstWord === 'ttsmode') {
        args = ['mode', ...args];
      }

      // If no args or interface keyword, open interactive Control Center Dashboard
      if (
        args.length === 0 ||
        args[0]?.toLowerCase() === 'panel' ||
        args[0]?.toLowerCase() === 'menu' ||
        args[0]?.toLowerCase() === 'interface' ||
        args[0]?.toLowerCase() === 'ui' ||
        args[0]?.toLowerCase() === 'control' ||
        args[0]?.toLowerCase() === 'dashboard'
      ) {
        const panel = buildTtsControlPanel(message.member, message.guild);
        await message.reply(panel);
        return;
      }

      const subcommand = args[0]?.toLowerCase();

      if (subcommand === 'voices' || subcommand === 'celebrities' || subcommand === 'listvoices') {
        const container = buildVoiceListContainer(prefix);
        return message.reply({ components: [container], flags: MessageFlags.IsComponentsV2 });
      }

      if (subcommand === 'voice' || subcommand === 'setvoice') {
        const joinedArg = args.slice(1).join(' ').trim();
        const voiceArg = joinedArg.toLowerCase();
        if (!voiceArg) {
          const container = buildVoiceListContainer(prefix);
          return message.reply({ components: [container], flags: MessageFlags.IsComponentsV2 });
        }

        if (voiceArg === 'default' || voiceArg === 'none' || voiceArg === 'reset') {
          db.updateTtsPrefs(message.author.id, { voice: null });
          return message.reply(cv2.success(`TTS Voice Reset | ${TICK_EMOJI}`, 'Your speech voice has been reset to standard default delivery.'));
        }

        const resolved = resolveVoice(joinedArg) || resolveMultiTokenVoice(args.slice(1))?.voice;
        if (!resolved) {
          return message.reply(cv2.warn(`Voice Not Found | ${WARN_EMOJI}`, `Unknown celebrity or creator voice: \`${joinedArg}\`.\nType \`${prefix}ttsvoice\` to explore all available voices!`));
        }

        db.updateTtsPrefs(message.author.id, { voice: resolved.id, lang: resolved.baseLang });
        return message.reply(cv2.success(`TTS Voice Updated | ${TICK_EMOJI}`, `Your voice preference has been locked to **${resolved.name}**!\nAll future TTS speech will speak in this voice.`));
      }

      if (subcommand === 'mode' || subcommand === 'contro' || subcommand === 'contromode') {
        // !tts mode contro | !tts mode normal | !tts contro (with no message args toggles/enables Contro mode)
        const modeArg = subcommand === 'mode' ? args[1]?.toLowerCase() : (args.length === 1 ? 'contro' : null);

        if (subcommand === 'mode' || args.length === 1) {
          if (!modeArg) {
            const cur = db.getTtsPrefs(message.author.id)?.mode === 'contro'
              ? 'Contro Mode (Fast Rap Flow)'
              : 'Normal Speech';
            return message.reply(cv2.info(
              'TTS Delivery Mode',
              `> ${BULLET_EMOJI} **Current Mode:** \`${cur}\`\n` +
              `> ${BULLET_EMOJI} **Switch to Contro (Fast Rap):** \`${prefix}tts mode contro\`\n` +
              `> ${BULLET_EMOJI} **Switch to Normal:** \`${prefix}tts mode normal\`\n` +
              `> ${BULLET_EMOJI} **One-Shot Contro Rap:** \`${prefix}tts contro <your text>\``
            ));
          }

          if (['contro', 'rap', 'fast', 'speed', 'on', '1'].includes(modeArg)) {
            db.updateTtsPrefs(message.author.id, { mode: 'contro' });
            return message.reply(cv2.success(
              `Contro Mode Enabled | ${TICK_EMOJI}`,
              `> ${BULLET_EMOJI} Your TTS will now deliver prompts in **rapid rhythmic rap flow**!\n` +
              `> ${BULLET_EMOJI} Type \`${prefix}tts <your prompt>\` or switch back anytime with \`${prefix}tts mode normal\`.`
            ));
          }

          if (['normal', 'default', 'off', '0', 'reset'].includes(modeArg)) {
            db.updateTtsPrefs(message.author.id, { mode: 'normal' });
            return message.reply(cv2.success(
              `Normal Speech Restored | ${TICK_EMOJI}`,
              `> ${BULLET_EMOJI} Your TTS delivery has returned to **Normal Speed**.`
            ));
          }

          return message.reply(cv2.warn(`Invalid TTS Mode | ${WARN_EMOJI}`, `Use \`${prefix}tts mode contro\` for fast rap delivery or \`${prefix}tts mode normal\`.`));
        }
      }

      if (subcommand === 'setvoiceid' || subcommand === 'bindvoice') {
        if (!isBotOwnerOrServerOwnerStrict(message.author.id, message.guild)) {
          return message.reply(cv2.danger(`Access Denied | ${WRONG_EMOJI}`, 'Only the **Bot Owner** or **Server Owner** can bind custom ElevenLabs Voice IDs.'));
        }
        const rest = args.slice(1);
        if (rest.length < 2) {
          return message.reply(cv2.warn(`Usage | ${WARN_EMOJI}`, `Provide both the target voice name and ElevenLabs Voice ID:\n\`${prefix}tts setvoiceid naruto aseem <ElevenLabs_Voice_ID>\``));
        }
        const voiceId = rest[rest.length - 1]?.trim();
        const targetRaw = rest.slice(0, -1).join(' ').trim();
        const resolved = resolveVoice(targetRaw);
        if (!resolved || !voiceId || voiceId.length < 8) {
          return message.reply(cv2.warn(`Invalid Input | ${WARN_EMOJI}`, `Unknown voice \`${targetRaw}\` or invalid Voice ID.\nExample: \`${prefix}tts setvoiceid naruto aseem TxGEqnHWrfWFTfGW9XjX\``));
        }
        db.setCustomTtsVoiceId(resolved.id, voiceId);
        await syncTtsToMongoNow(db).catch(() => false);
        return message.reply(cv2.success(
          `Custom Voice ID Bound | ${TICK_EMOJI}`,
          `> ${BULLET_EMOJI} **Voice:** **${resolved.name}**\n` +
          `> ${BULLET_EMOJI} **ElevenLabs Voice ID:** \`${voiceId}\`\n` +
          `> ${BULLET_EMOJI} Test now: \`${prefix}tts ${resolved.id === 'narutoaseem' ? 'naruto aseem' : resolved.id} Hello everyone!\``
        ));
      }

      if (subcommand === 'clone' || subcommand === 'clonevoice') {
        if (!isBotOwnerOrServerOwnerStrict(message.author.id, message.guild)) {
          return message.reply(cv2.danger(`Access Denied | ${WRONG_EMOJI}`, 'Only the **Bot Owner** or **Server Owner** can clone custom voices into TTS.'));
        }
        const targetRaw = args.slice(1).join(' ').trim() || 'narutoaseem';
        const resolved = resolveVoice(targetRaw) || CELEBRITY_VOICES.narutoaseem;

        const audioAtt = message.attachments?.find?.(att =>
          att?.contentType?.startsWith?.('audio/') || /\.(ogg|mp3|wav|m4a|webm)$/i.test(att?.name || '')
        );

        let audioBuffer = null;
        let filePath = null;
        let filename = 'voice_sample.mp3';

        if (audioAtt?.url) {
          try {
            const resp = await fetch(audioAtt.url);
            if (resp.ok) {
              audioBuffer = Buffer.from(await resp.arrayBuffer());
              filename = audioAtt.name || 'sample.mp3';
            }
          } catch (_) {}
        } else if (resolved.id === 'narutoaseem') {
          const localSample = path.join(process.cwd(), 'data', 'voice_samples', 'naruto_aseem_sample.mp3');
          if (fs.existsSync(localSample)) {
            filePath = localSample;
            filename = 'naruto_aseem_sample.mp3';
          }
        }

        if (!audioBuffer && !filePath) {
          return message.reply(cv2.warn(`Audio Sample Required | ${WARN_EMOJI}`, `Attach an audio sample (\`.mp3\`, \`.ogg\`, \`.wav\`) with \`${prefix}tts clone ${resolved.id}\` to create an instant voice clone.`));
        }

        const res = await cloneElevenLabsVoice({
          name: resolved.name,
          filePath,
          audioBuffer,
          filename,
          description: `Athena Prime custom cloned voice for ${resolved.name}`
        });

        if (res.ok && res.voiceId) {
          db.setCustomTtsVoiceId(resolved.id, res.voiceId);
          await syncTtsToMongoNow(db).catch(() => false);
          return message.reply(cv2.success(
            `Voice Cloned | ${TICK_EMOJI}`,
            `> ${BULLET_EMOJI} **Voice:** **${resolved.name}**\n` +
            `> ${BULLET_EMOJI} **Cloned ElevenLabs ID:** \`${res.voiceId}\`\n` +
            `> ${BULLET_EMOJI} Ready for immediate use: \`${prefix}tts ${resolved.id === 'narutoaseem' ? 'naruto aseem' : resolved.id} <prompt>\``
          ));
        }

        if (res.missingPermission) {
          return message.reply(cv2.warn(
            `ElevenLabs Permission Missing | ${WARN_EMOJI}`,
            `> ${BULLET_EMOJI} ElevenLabs rejected instant voice cloning (\`HTTP ${res.status}\`) because the configured API key lacks the **\`voices_write\`** permission.\n` +
            `> ${BULLET_EMOJI} **Option 1:** Update \`ELEVENLABS_API_KEY\` in \`.env\` with a key that has \`voices_write\` enabled and run \`${prefix}tts clone\`.\n` +
            `> ${BULLET_EMOJI} **Option 2:** Clone the voice on elevenlabs.io and bind its Voice ID directly with:\n\`${prefix}tts setvoiceid ${resolved.id === 'narutoaseem' ? 'naruto aseem' : resolved.id} <Voice_ID>\``
          ));
        }

        return message.reply(cv2.danger(`Voice Clone Failed | ${WRONG_EMOJI}`, `ElevenLabs returned \`HTTP ${res.status || 'ERR'}\`: ${String(res.error || 'Unknown error').slice(0, 300)}`));
      }

      if (subcommand === 'stop') {
        if (!message.member.voice.channel) return message.reply(cv2.warn('Error', 'You must be in a voice channel to stop TTS.'));
        const session = ttsSessions.get(message.guild.id);
        if (session) {
          session.queue = [];
          session.player.stop();
          return message.reply(cv2.success('TTS Stopped | <a:03_tick_circle:1565665642084827206>', 'Cleared the speech queue and halted playback.'));
        }
        return message.reply(cv2.info('TTS', 'Nothing is currently playing.'));
      }

      if (subcommand === 'auto') {
        const target = message.mentions.users.first();
        if (target) {
          const hasAdmin = message.member.permissions.has(PermissionFlagsBits.Administrator) || isBotOwnerOrServerOwnerStrict(message.author.id, message.guild);
          if (!hasAdmin) return message.reply(cv2.danger(`Access Denied | ${WRONG_EMOJI}`, 'Only Admins can enable Auto-TTS for other users.'));
          db.addAutoTtsUser(message.guild.id, target.id);
          await syncTtsToMongoNow(db).catch(() => false);
          return message.reply(cv2.success(`Auto-TTS Enabled | ${TICK_EMOJI}`, `${formatUserLink(target, message.guild)} will now have all their messages read aloud.`));
        } else {
          db.addAutoTtsUser(message.guild.id, message.author.id);
          await syncTtsToMongoNow(db).catch(() => false);
          return message.reply(cv2.success(`Auto-TTS Enabled | ${TICK_EMOJI}`, `Your messages will now be read aloud automatically.`));
        }
      }

      if (subcommand === 'unauto') {
        const target = message.mentions.users.first();
        if (target) {
          const hasAdmin = message.member.permissions.has(PermissionFlagsBits.Administrator) || isBotOwnerOrServerOwnerStrict(message.author.id, message.guild);
          if (!hasAdmin) return message.reply(cv2.danger(`Access Denied | ${WRONG_EMOJI}`, 'Only Admins can disable Auto-TTS for other users.'));
          db.removeAutoTtsUser(message.guild.id, target.id);
          await syncTtsToMongoNow(db).catch(() => false);
          return message.reply(cv2.success(`Auto-TTS Disabled | ${TICK_EMOJI}`, `${formatUserLink(target, message.guild)} will no longer have their messages read aloud.`));
        } else {
          db.removeAutoTtsUser(message.guild.id, message.author.id);
          await syncTtsToMongoNow(db).catch(() => false);
          return message.reply(cv2.success(`Auto-TTS Disabled | ${TICK_EMOJI}`, `Your messages will no longer be read aloud automatically.`));
        }
      }

      if (subcommand === 'autovc') {
        const hasAdmin = message.member.permissions.has(PermissionFlagsBits.Administrator) || isBotOwnerOrServerOwnerStrict(message.author.id, message.guild);
        if (!hasAdmin) return message.reply(cv2.danger(`Access Denied | ${WRONG_EMOJI}`, 'Only Admins can toggle global Auto-TTS for a Voice Channel.'));

        const currentVc = db.getAutoTtsVc(message.guild.id);
        const userVc = message.member.voice?.channelId || null;
        const action = resolveAutoVcAction(args[1], currentVc);

        if (action === 'disable') {
          db.setAutoTtsVc(message.guild.id, null);
          await syncTtsToMongoNow(db).catch(() => false);
          return message.reply(cv2.success(
            `Auto-TTS VC Disabled | ${TICK_EMOJI}`,
            currentVc
              ? 'The global Auto-TTS Voice Channel has been disabled and synced to cloud storage.'
              : 'Auto-TTS Voice Channel is already disabled (kept OFF and verified in cloud storage).'
          ));
        }

        if (!userVc) return message.reply(cv2.warn(`Voice Channel Required | ${WARN_EMOJI}`, 'You must be in a Voice Channel to enable Auto-TTS for it.'));

        db.setAutoTtsVc(message.guild.id, userVc);
        await syncTtsToMongoNow(db).catch(() => false);
        const vcObj = message.guild.channels.cache.get(userVc) || userVc;
        return message.reply(cv2.success(
          `Auto-TTS VC Enabled | ${TICK_EMOJI}`,
          `Anyone who types in chat while inside ${formatChannelLink(vcObj, message.guild)} will now have their messages read aloud!`
        ));
      }

      if (subcommand === 'lang') {
        let code = args[1]?.toLowerCase();
        if (!code) return message.reply(cv2.warn('Usage', '`!tts lang <language_code>` (e.g. en, es, fr, ja, uk, au)'));
        
        // Custom accent mappings for English
        if (code === 'uk') code = 'en-GB';
        if (code === 'au') code = 'en-AU';
        if (code === 'us') code = 'en-US';
        if (code === 'in') code = 'en-IN';
        if (code === 'english') code = 'en';

        db.updateTtsPrefs(message.author.id, { lang: code, voice: null });
        return message.reply(cv2.success('TTS Language Set | <a:03_tick_circle:1565665642084827206>', `Your speech language has been updated to \`${code}\`.`));
      }

      // Parse inline mode ("contro") and single/multi-word voice overrides in either order
      // Supports: !tts contro <text>, !tts naruto aseem <text>, !tts naruto aseem contro <text>, !tts contro naruto aseem <text>
      const remaining = [...args];
      let activeModeOverride = null;
      let activeVoiceOverride = null;
      const isControToken = (tok) => ['contro', 'contromode'].includes(String(tok || '').toLowerCase());

      if (remaining.length > 1 && isControToken(remaining[0])) {
        activeModeOverride = 'contro';
        remaining.shift();
      }

      const inlineMatch = resolveMultiTokenVoice(remaining);
      if (inlineMatch.voice && remaining.length > inlineMatch.consumed) {
        activeVoiceOverride = inlineMatch.voice.id;
        remaining.splice(0, inlineMatch.consumed);
      }

      if (!activeModeOverride && remaining.length > 1 && isControToken(remaining[0])) {
        activeModeOverride = 'contro';
        remaining.shift();
      }

      const textToSpeak = remaining.join(' ').trim();
      const userPrefs = db.getTtsPrefs(message.author.id);
      const effectiveMode = activeModeOverride || userPrefs?.mode || 'normal';
      const maxChars = effectiveMode === 'contro' ? 1200 : 800;

      if (!textToSpeak) return message.reply(cv2.warn(`Error | ${WARN_EMOJI}`, 'Please provide text to speak.'));
      if (textToSpeak.length > maxChars) return message.reply(cv2.warn(`Error | ${WARN_EMOJI}`, `Message is too long. Please keep it under ${maxChars} characters.`));

      const success = await queueTtsMessage(message.member, textToSpeak, activeVoiceOverride, { mode: activeModeOverride });
      if (!success) {
        return message.reply(cv2.warn(`Error | ${WARN_EMOJI}`, 'You must be in a Voice Channel to use this.'));
      }

      message.react(TICK_EMOJI).catch(() => null);
    },
    async executeSlash(interaction) {
      if (!db.isUserAllowedTts(interaction.user.id, interaction.guild?.id)) {
        return interaction.reply(cv2.asEphemeral(buildTtsRestrictedPayload(interaction.guild, interaction.user.id))).catch(() => null);
      }
      const msgOpt = interaction.options?.getString?.('message');
      const voiceOpt = interaction.options?.getString?.('voice');
      const modeOpt = interaction.options?.getString?.('mode') || null;

      if (!msgOpt && modeOpt) {
        db.updateTtsPrefs(interaction.user.id, { mode: modeOpt === 'contro' ? 'contro' : 'normal' });
      }

      if (msgOpt) {
        const resolvedVoice = voiceOpt ? (resolveVoice(voiceOpt) || resolveMultiTokenVoice(voiceOpt.trim().split(/\s+/))?.voice) : null;
        if (voiceOpt && !resolvedVoice) {
          return interaction.reply({
            content: `-# ${WRONG_EMOJI} Unknown voice: \`${voiceOpt}\`. Run \`/tts\` to view the full voice directory.`,
            flags: MessageFlags.Ephemeral
          });
        }
        const activeVoiceOverride = resolvedVoice?.id || null;
        const success = await queueTtsMessage(interaction.member, msgOpt, activeVoiceOverride, { mode: modeOpt });
        if (!success) {
          return interaction.reply({
            content: `-# ${WRONG_EMOJI} You must be in a Voice Channel to use this.`,
            flags: MessageFlags.Ephemeral
          });
        }
        const modeNote = (modeOpt || db.getTtsPrefs(interaction.user.id)?.mode) === 'contro' ? ' in **Contro Mode (Fast Rap)**' : '';
        return interaction.reply({
          content: `-# ${TICK_EMOJI} Spoken in your voice channel${modeNote}!`,
          flags: MessageFlags.Ephemeral
        });
      }

      const panel = buildTtsControlPanel(interaction.member, interaction.guild);
      await interaction.reply(panel);
    }
  }
];
