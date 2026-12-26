import { getRandomHeadingGlyph, BULLET_EMOJI, TICK_EMOJI, UPTIME_EMOJI, WRONG_EMOJI, WARN_EMOJI, MARKET_CAP_ICON, GLOBAL_STOCK_ICON, CHESS_ICON, ARCADE_CASINO_ICON, ROLEPLAY_MATRIX_ICON, SOUNDBOARD_RADIO_ICON, NINJA_BULLET, NINJA_BULLET_RTL, HOME_BEAT_EMOJI, DELETE_BEAT_EMOJI, PREVIOUS_BEAT_EMOJI, NEXT_BEAT_EMOJI, NAV_EMOJI_IDS } from '../utils/emojis.js';
import { PermissionFlagsBits, ChannelType, EmbedBuilder, ActionRowBuilder, StringSelectMenuBuilder, ButtonBuilder, ButtonStyle, ComponentType, ContainerBuilder, SectionBuilder, TextDisplayBuilder, ThumbnailBuilder, SeparatorBuilder, MessageFlags, Routes, AttachmentBuilder } from 'discord.js';
import db from '../database.js';
import cv2 from '../cv2.js';
import { syncGuildConfigToMongoNow } from '../utils/mongoSync.js';
import { processMp3Link, processMediaLink } from '../utils/mediaDownloader.js';
import { isAuthorized, cleanDisplayName, checkCommandClearance, formatUserLink, formatChannelLink } from '../utils/helpers.js';
import { combatTelemetry, dispatcher } from '../utils/antinuke.js';
import { generatePingGraph } from '../utils/graph.js';
import { generateHelpBanner } from '../utils/helpBannerCanvas.js';
import { CHANGELOG_ENTRIES } from '../utils/changelogData.js';
import { getContainerTelemetry, formatContainerMemSummary, formatBytes } from '../utils/pteroRuntime.js';
import { performance } from 'perf_hooks';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import ffmpegPath from 'ffmpeg-static';

export async function optimizeEmojiBuffer(buffer, isAnimated = false) {
  if (!buffer || buffer.length <= 256 * 1024) return buffer;

  if (isAnimated) {
    const tmpDir = os.tmpdir();
    const uniqueId = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const inPath = path.join(tmpDir, `emoji_in_${uniqueId}.gif`);
    const outPath = path.join(tmpDir, `emoji_out_${uniqueId}.gif`);

    try {
      await fs.promises.writeFile(inPath, buffer);

      const presets = [
        'fps=15,scale=128:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=128[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3',
        'fps=12,scale=96:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=64[p];[s1][p]paletteuse=dither=bayer:bayer_scale=2',
        'fps=10,scale=80:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=32[p];[s1][p]paletteuse=dither=bayer:bayer_scale=1',
        'fps=8,scale=64:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=16[p];[s1][p]paletteuse=dither=bayer:bayer_scale=1'
      ];

      for (const vf of presets) {
        try {
          await new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
              try { proc.kill(); } catch {}
              reject(new Error('ffmpeg timeout'));
            }, 6000);
            timer.unref?.();
            const proc = spawn(ffmpegPath, ['-y', '-i', inPath, '-vf', vf, outPath], { stdio: 'ignore' });
            proc.on('close', code => {
              clearTimeout(timer);
              code === 0 ? resolve() : reject(new Error('exit ' + code));
            });
            proc.on('error', err => {
              clearTimeout(timer);
              reject(err);
            });
          });
          if (fs.existsSync(outPath)) {
            const compressed = await fs.promises.readFile(outPath);
            if (compressed.length <= 256 * 1024) {
              return compressed;
            }
          }
        } catch {}
      }
    } catch {} finally {
      try { await fs.promises.unlink(inPath); } catch {}
      try { await fs.promises.unlink(outPath); } catch {}
    }
  } else {
    try {
      const { createCanvas, loadImage, isCanvasAvailable } = await import('../utils/canvas.js');
      if (isCanvasAvailable) {
        const img = await loadImage(buffer);
        const canvas = createCanvas(128, 128);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, 128, 128);
        const compressed = canvas.toBuffer('image/png');
        if (compressed.length <= 256 * 1024) return compressed;
      }
    } catch {}
  }

  return buffer;
}

// ——————————————————————————————————————————————————
// Bold underline header formatter — matches embed title style
// ——————————————————————————————————————————————————
function h(text) {
  return `__**${text.toUpperCase()}**__`;
}

function findHelpModule(cmdName) {
  return helpModules.find(m =>
    m.id === cmdName ||
    m.shortLabel.toLowerCase() === cmdName ||
    ((cmdName === 'count' || cmdName === 'counting') && m.id === 'counting') ||
    ((cmdName === 'leave' || cmdName === 'farewell' || cmdName === 'welcome') && m.id === 'welcome') ||
    ((cmdName === 'antinuke' || cmdName === 'an') && m.id === 'security') ||
    ((cmdName === 'quarantine' || cmdName === 'qr' || cmdName === 'q' || cmdName === 'unquarantine' || cmdName === 'unq' || cmdName === 'jail' || cmdName === 'unjail' || cmdName === 'freeze' || cmdName === 'unfreeze' || cmdName === 'isolate' || cmdName === 'lift' || cmdName === 'qzone' || cmdName === 'pardon') && m.id === 'quarantine') ||
    ((cmdName === 'util' || cmdName === 'utility' || cmdName === 'utils') && m.id === 'utilities') ||
    ((cmdName === 'athena' || cmdName === 'guide' || cmdName === 'neural' || cmdName === 'ai' || cmdName === 'aiguide') && m.id === 'ai') ||
    ((cmdName === 'eco' || cmdName === 'economy' || cmdName === 'coins' || cmdName === 'shop') && m.id === 'economy') ||
    ((cmdName === 'chess' || cmdName === 'chessgame' || cmdName === 'chessai' || cmdName === 'chessbot') && m.id === 'chess') ||
    ((cmdName === 'rp' || cmdName === 'roleplay' || cmdName === 'affinity' || cmdName === 'actions' || cmdName === 'duo') && m.id === 'roleplay') ||
    ((cmdName === 'arcade' || cmdName === 'casino' || cmdName === 'tictactoe' || cmdName === 'ttt' || cmdName === 'arcadestats') && m.id === 'arcade') ||
    ((cmdName === 'soundboard' || cmdName === 'sfx' || cmdName === 'radio' || cmdName === 'lofi' || cmdName === 'sounds') && m.id === 'soundboard') ||
    ((cmdName === 'vc' || cmdName === 'voicetools' || cmdName === 'voiceutils') && m.id === 'voice') ||
    ((cmdName === 'wf' || cmdName === 'wordfilter' || cmdName === 'wordblacklist' || cmdName === 'filterwords') && m.id === 'filters') ||
    ((cmdName === 'bl' || cmdName === 'unbl' || cmdName === 'bllist' || cmdName === 'botban' || cmdName === 'botunban') && m.id === 'security')
  );
}

function buildCommandInspectionContainer(targetCmd, usageText, aliasesText, permsText, descContent, catStr) {
  const safeDesc = String(descContent || '').length > 3200
    ? `${String(descContent).slice(0, 3197)}...`
    : String(descContent || '');
  const display1 = {
    type: 10,
    content:
      `# ${NINJA_BULLET} Command Name: \`${targetCmd.name}\` ${NINJA_BULLET_RTL}\n\n` +
      `> -# **__Command usage:__** \`${usageText}\`\n\n` +
      `> -# **__Aliases:__** ${aliasesText}\n\n` +
      `> -# **__Command Permissions:__** \`${permsText}\``
  };
  const display2 = { type: 10, content: `> -# **__Command Explain : What Is The Purpose of that command:__**\n\n> -# ${safeDesc}` };
  const display3 = { type: 10, content: `-# **__Category:__** ${catStr}` };

  const actionRow = {
    type: 1,
    components: [
      { type: 2, custom_id: `arch_cmd_${targetCmd.name}`, label: 'Explain Architecture', style: 2, emoji: { id: NAV_EMOJI_IDS.NEXT } },
      { type: 2, custom_id: 'arch_home', label: 'Topic Directory', style: 2, emoji: { id: NAV_EMOJI_IDS.HOME } }
    ]
  };

  return cv2.sanitizeCV2Payload({
    type: 17,
    components: [
      display1,
      { type: 14, divider: true },
      display2,
      { type: 14, divider: true },
      display3,
      { type: 14, divider: true },
      actionRow
    ]
  });
}

function getTagDragHelpOverride(cmdName, prefix) {
  if (cmdName === 'tagdrag') {
    return {
      usageText: `${prefix}tagdrag <@user|tag|serverId|invite|list|remove|toggle|clear|stop|resume> / ${prefix}tdrag / /tagdrag`,
      descContent: `Instant Server Tag Auto-VC Drag - Automatically drags any VC member wearing a watched Discord Server Tag at 0ms velocity until they remove/change their tag or an Extra Owner pauses it.\n\n` +
        `> -# <a:uptime:1552608831060844575> **__Clearance & Execution Velocity:__**\n` +
        `> ${BULLET_EMOJI} **Required Clearance:** \`Extra Owner\` (and Server Owner / Bot Owner). Extra Owners, Server Owner, Bot Owner, and \`!moveprotect\` users remain immune.\n` +
        `> ${BULLET_EMOJI} **0ms Real-Time Event Detection:** Fires instantaneously on \`voiceStateUpdate\` (VC join/switch) and live \`userUpdate\` gateway packets (Server Tag equip, change, or removal).\n` +
        `> ${BULLET_EMOJI} **Persistent Continuous Lock:** Keeps dragging matched users across VC hops until they drop/switch their tag OR are paused via \`${prefix}tagdragstop\` / \`${prefix}vcdragstop\`.\n\n` +
        `> -# **__Command Actions & Target Formats:__**\n` +
        `> ${BULLET_EMOJI} \`${prefix}tagdrag add @user [interval]\` (or \`${prefix}tagdrag @user\`) — Watch the Server Tag worn by that member.\n` +
        `> ${BULLET_EMOJI} \`${prefix}tagdrag add <tag | serverId | discord.gg/invite> [interval]\` — Watch by Server ID, Discord invite, or exact 1-4 char tag.\n` +
        `> ${BULLET_EMOJI} \`${prefix}tagdrag list\` — View all watched Server Tag rules & manually paused users.\n` +
        `> ${BULLET_EMOJI} \`${prefix}tagdrag toggle <tag|id|@user>\` / \`remove <tag|id|@user>\` / \`clear\` — Toggle, delete, or purge rules.\n` +
        `> ${BULLET_EMOJI} \`${prefix}tagdragstop <@user|all>\` & \`${prefix}tagdragresume <@user|all>\` — Manual Extra Owner pause & instant resume.\n\n` +
        `> -# **__All 14 Aliases:__**\n` +
        `> ${BULLET_EMOJI} \`${prefix}tdrag\`, \`${prefix}servertagdrag\`, \`${prefix}dragtag\`, \`${prefix}vcdragtag\`, \`${prefix}tagvcdrag\`, \`${prefix}autotagdrag\`, \`${prefix}tagloop\`, \`${prefix}clandrag\`, \`${prefix}dragbytag\`, \`${prefix}vctagdrag\`, \`${prefix}stdrag\`, \`${prefix}tagvc\`, \`${prefix}servertag\`, \`${prefix}stagdrag\``
    };
  }
  if (cmdName === 'tagdragstop') {
    return {
      usageText: `${prefix}tagdragstop <@user|userId|all> / ${prefix}tdragstop / ${prefix}tagstop`,
      descContent: `Manually stops active Server Tag VC Drag and marks the user(s) paused so rejoining VC won't restart dragging until an Extra Owner runs \`${prefix}tagdragresume\`.\n\n` +
        `> -# **__Aliases:__**\n` +
        `> ${BULLET_EMOJI} \`${prefix}tdragstop\`, \`${prefix}stoptagdrag\`, \`${prefix}pausetagdrag\`, \`${prefix}tagstop\``
    };
  }
  if (cmdName === 'tagdragresume') {
    return {
      usageText: `${prefix}tagdragresume <@user|userId|all> / ${prefix}tdragresume / ${prefix}tagresume`,
      descContent: `Clears Extra Owner pause override for Server Tag VC Drag and immediately resumes dragging if the member is currently in VC wearing a watched Server Tag.\n\n` +
        `> -# **__Aliases:__**\n` +
        `> ${BULLET_EMOJI} \`${prefix}tdragresume\`, \`${prefix}resumetagdrag\`, \`${prefix}unpausetagdrag\`, \`${prefix}tagresume\``
    };
  }
  if (['cammode', 'camvc', 'camgate', 'vccam', 'forcecam'].includes(cmdName)) {
    return {
      usageText: `${prefix}cammode [on|off|all|status] [#vc] / ${prefix}camvc / ${prefix}camgate / /cammode`,
      descContent: `VC Cam-Mode Gatekeeper - Requires every non-exempt VC member to join and stay **undeafened + mic unmuted**, and turn **ON their camera within 3 seconds**, or be automatically disconnected.\n\n` +
        `> -# <a:uptime:1552608831060844575> **__Clearance & Exemptions:__**\n` +
        `> ${BULLET_EMOJI} **Toggle Clearance:** \`Server Owner & Bot Owner ONLY\` (admins, mods & Extra Owners cannot toggle).\n` +
        `> ${BULLET_EMOJI} **Active Exemptions:** **Only** the **Server Owner** and **Bot Owner** (plus bots) are exempt — admins, moderators, Extra Owners, and regular members must all comply.\n\n` +
        `> -# **__Enforcement Rules (Active Until Turned OFF):__**\n` +
        `> ${BULLET_EMOJI} **Audio Gate:** Joining or staying \`self-deafened\`, \`server-deafened\`, \`self-muted\`, or \`server-muted\` triggers immediate disconnect.\n` +
        `> ${BULLET_EMOJI} **3-Second Camera Countdown:** Joining (or turning camera off mid-session) starts a strict \`3s\` countdown before automatic VC disconnect.\n` +
        `> ${BULLET_EMOJI} **Live & Reboot Persistence:** Stored per-VC in database + MongoDB sync and enforced immediately on activation and bot restart.\n\n` +
        `> -# **__Command Usage & Aliases:__**\n` +
        `> ${BULLET_EMOJI} \`${prefix}cammode\` (or \`/cammode\`) — Open interactive Cam-Mode control panel with VC selector.\n` +
        `> ${BULLET_EMOJI} \`${prefix}cammode on [#vc]\` — Enable Cam-Mode in your current VC or target VC.\n` +
        `> ${BULLET_EMOJI} \`${prefix}cammode off [#vc|all]\` — Disable Cam-Mode in one VC or across all VCs.\n` +
        `> ${BULLET_EMOJI} **Aliases:** \`${prefix}camvc\`, \`${prefix}camgate\`, \`${prefix}vccam\`, \`${prefix}forcecam\``
    };
  }
  if ([
    'voicesuppress', 'suppress', 'vcsuppress', 'suppressvc', 'suppressvoice',
    'voicesuppression', 'vsuppression', 'suppression', 'vs',
    'voicemute', 'mutevoice', 'quietvc', 'vcquiet',
    'silencemic', 'shh', 'gag', 'reducevoice', 'voicelimit',
    'unsuppress', 'unvoicesuppress', 'unvcsuppress', 'unsuppressvc', 'unvs',
    'releasesuppress', 'releasevoice', 'unmutevoice', 'unquietvc',
    'unsilencemic', 'unshh', 'ungag'
  ].includes(cmdName)) {
    return {
      usageText: `${prefix}suppress [@u1 @u2...] / ${prefix}suppress deafen @u1 / ${prefix}unsuppress @u1 / /voicesuppress`,
      descContent: `Multi-User Voice Suppression Matrix - Select **1 to 25 users** via an interactive Discord User Dropdown (or command arguments) to persistently suppress their voice across **Voice Channels** (\`Server Mute\` + optional \`Deafen\`) and **Stage Channels** (native \`Stage Suppress\`).\n\n` +
        `> -# <a:uptime:1552608831060844575> **__Clearance & Protections:__**\n` +
        `> ${BULLET_EMOJI} **Controller Clearance:** \`Bot Owner, Server Owner, and Extra Owners\`.\n` +
        `> ${BULLET_EMOJI} **Automatic Immunity:** Bots, Bot Owners, and Server Owner cannot be suppressed; \`Extra Owners\` & \`!vcprotect\` users are shielded from non-Root suppression.\n\n` +
        `> -# **__How Suppression Enforces (Live + Persistence):__**\n` +
        `> ${BULLET_EMOJI} **Stage Channels:** Applies native Discord \`Stage Suppress\` automatically on target join, switch, or unauthorized unsuppress.\n` +
        `> ${BULLET_EMOJI} **Voice Channels:** Applies persistent \`Server Mute\` (or \`Mute + Deafen\`) across VC joins, hops, unauthorized unmutes, and bot restarts (Discord Bot API has no per-user VC volume slider).\n\n` +
        `> -# **__Command Usage & Panel Actions:__**\n` +
        `> ${BULLET_EMOJI} \`${prefix}suppress\` (or \`/voicesuppress\`) — Open the 1–25 Multi-User Dropdown control panel (\`Suppress Voice\`, \`Suppress + Deafen\`, \`Release / Unsuppress\`, \`Disconnect VC\`, \`Load Active\`, \`Release All\`).\n` +
        `> ${BULLET_EMOJI} \`${prefix}suppress @u1 @u2\` / \`${prefix}suppress deafen @u1\` — Suppress or mute+deafen user(s) immediately.\n` +
        `> ${BULLET_EMOJI} \`${prefix}unsuppress @u1 @u2\` / \`${prefix}suppress clear\` — Release user(s) or clear all active suppressions.\n\n` +
        `> -# **__All Suppress Aliases (17):__**\n` +
        `> ${BULLET_EMOJI} \`${prefix}suppress\`, \`${prefix}vcsuppress\`, \`${prefix}suppressvc\`, \`${prefix}suppressvoice\`, \`${prefix}voicesuppression\`, \`${prefix}vsuppression\`, \`${prefix}suppression\`, \`${prefix}vs\`, \`${prefix}voicemute\`, \`${prefix}mutevoice\`, \`${prefix}quietvc\`, \`${prefix}vcquiet\`, \`${prefix}silencemic\`, \`${prefix}shh\`, \`${prefix}gag\`, \`${prefix}reducevoice\`, \`${prefix}voicelimit\`\n` +
        `> -# **__All Unsuppress Aliases (11):__**\n` +
        `> ${BULLET_EMOJI} \`${prefix}unsuppress\`, \`${prefix}unvoicesuppress\`, \`${prefix}unvcsuppress\`, \`${prefix}unsuppressvc\`, \`${prefix}unvs\`, \`${prefix}releasesuppress\`, \`${prefix}releasevoice\`, \`${prefix}unmutevoice\`, \`${prefix}unquietvc\`, \`${prefix}unsilencemic\`, \`${prefix}unshh\`, \`${prefix}ungag\``
    };
  }
  if (['intro', 'introduce', 'intropanel', 'setintro', 'myintro', 'introcard', 'introduction', 'introductions', 'editintro', 'viewintro', 'memberintro', 'discordcard'].includes(cmdName)) {
    return {
      usageText: `${prefix}intro [create | view @user | setup #channel | config | disable] / ${prefix}introcard / /intro`,
      descContent: `Global Emerald Discord Intro Card System - 1-step 5-field member introduction generator rendering custom Discord profile cards with each server's live icon on the top-left, Discord emblem top-right, member avatar + presence orb, editable Nickname, automatic \`@username\`, and 2×2 pill grids.\n\n` +
        `> -# <a:uptime:1552608831060844575> **__5 Quick Modal Fields (1-Step Form):__**\n` +
        `> ${BULLET_EMOJI} **Fields Collected:** \`Nickname\` (auto-prefilled from server display name), \`About Me\`, \`Hobbies\`, \`Favorite Games\`, and \`Favorite Foods\` (with automatic Discord \`@username\` & avatar).\n` +
        `> ${BULLET_EMOJI} **Global Server Branding:** Dynamically draws each server's logo on the top-left and \`{GUILD_NAME} • MEMBER INTRODUCTION\` header + footer.\n\n` +
        `> -# **__Commands & Setup Usage:__**\n` +
        `> ${BULLET_EMOJI} \`${prefix}intro\` / \`${prefix}intro create\` — Open your intro popup or view/update your saved card.\n` +
        `> ${BULLET_EMOJI} \`${prefix}intro view [@user]\` — Render & preview a member's Discord Intro Card.\n` +
        `> ${BULLET_EMOJI} \`${prefix}intro setup [#channel]\` / \`${prefix}intro config\` / \`${prefix}intro disable\` — Deploy sticky intro panel & manage channel binding \`[Extra Owner]\`.\n\n` +
        `> -# **__All 11 Aliases:__**\n` +
        `> ${BULLET_EMOJI} \`${prefix}introduce\`, \`${prefix}intropanel\`, \`${prefix}setintro\`, \`${prefix}myintro\`, \`${prefix}introcard\`, \`${prefix}introduction\`, \`${prefix}introductions\`, \`${prefix}editintro\`, \`${prefix}viewintro\`, \`${prefix}memberintro\`, \`${prefix}discordcard\``
    };
  }
  if (['tts', 'speak', 'say', 'voice', 'ttsvoice', 'ttsvoices', 'voices', 'contro', 'contromode', 'ttscontro', 'raptts', 'ttsmode'].includes(cmdName)) {
    return {
      usageText: `${prefix}tts <msg> / ${prefix}tts contro <msg> / ${prefix}contro <msg> / ${prefix}tts voice <name> / /tts`,
      descContent: `AI & Celebrity Text-to-Speech Engine featuring **21 Voices** (including deeply tuned **Naruto Aseem**), **Contro Mode** (rapid rhythmic rap flow), and owner voice cloning.\n\n` +
        `> -# <a:uptime:1552608831060844575> **__Contro Mode (Fast Rap Flow):__**\n` +
        `> ${BULLET_EMOJI} **Rapid Rap Delivery:** Compresses pauses and accelerates cadence with punchy rap EQ/compression (supports up to \`1,200\` chars per prompt).\n` +
        `> ${BULLET_EMOJI} **Triggers:** \`${prefix}tts contro <msg>\`, \`${prefix}contro <msg>\`, \`${prefix}tts naruto aseem contro <msg>\`, \`${prefix}tts mode contro\`, \`/tts mode:contro\`, or the dashboard **Contro Mode (Rap)** button.\n\n` +
        `> -# **__Naruto Aseem & 21-Voice Roster:__**\n` +
        `> ${BULLET_EMOJI} **Voice Selection:** \`${prefix}tts voices\` / \`${prefix}tts voice naruto aseem\` / \`${prefix}tts naruto aseem <msg>\` (also supports \`trump\`, \`modi\`, \`obama\`, \`mj\`, \`taylor\`, \`ariana\`, \`sabrina\`, \`bieber\`, \`elon\`, \`vader\`, \`chipmunk\`, \`demon\`, \`robot\`, \`ghost\`).\n` +
        `> ${BULLET_EMOJI} **Cloning & Binding \`[Owner]\`:** \`${prefix}tts clone [voice]\` (uploads sample audio) & \`${prefix}tts setvoiceid naruto aseem <Voice_ID>\` bind exact ElevenLabs clones.\n` +
        `> ${BULLET_EMOJI} **VC Auto-TTS & Controls:** \`${prefix}tts autovc\` · \`${prefix}tts auto [@user]\` · \`${prefix}tts stop\` · \`${prefix}tts lang <code>\`.\n\n` +
        `> -# **__All 11 Aliases:__**\n` +
        `> ${BULLET_EMOJI} \`${prefix}speak\`, \`${prefix}say\`, \`${prefix}voice\`, \`${prefix}ttsvoice\`, \`${prefix}ttsvoices\`, \`${prefix}voices\`, \`${prefix}contro\`, \`${prefix}contromode\`, \`${prefix}ttscontro\`, \`${prefix}raptts\`, \`${prefix}ttsmode\``
    };
  }
  if (['sticky', 'stick', 'unsticky', 'removesticky', 'unsetsticky'].includes(cmdName)) {
    return {
      usageText: `${prefix}sticky set [msgId/link | Title | msg] / ${prefix}sticky unset / ${prefix}unsticky`,
      descContent: `Universal Sticky UI & Message Manager - Clone and keep **any interactive UI card** (Components V2 panels like \`${prefix}vcpanel\`, ticket/verify/role panels, embeds, buttons, selects, media) or custom text card pinned at the bottom of any channel.\n\n` +
        `> -# <a:uptime:1552608831060844575> **__How to Set Any UI Card as Sticky:__**\n` +
        `> ${BULLET_EMOJI} **Reply Method (Fastest):** Reply directly to any bot UI (e.g. \`${prefix}vcpanel\`) or message and type \`${prefix}sticky set\` (also works as \`${prefix} sticky set\` or bare \`${prefix}sticky\` while replying).\n` +
        `> ${BULLET_EMOJI} **Link / ID Method:** \`${prefix}sticky set <messageId | messageLink> [#channel]\` to clone a UI from this or another channel.\n` +
        `> ${BULLET_EMOJI} **Text Card Method:** \`${prefix}sticky set <Title> | <Description>\` to create a custom CV2 sticky card.\n` +
        `> ${BULLET_EMOJI} **Full Interactive Cloning:** Preserves Components V2 containers, dividers, accents, buttons (\`vcp_*\`, tickets, roles, links), select menus, embeds, and attachments.\n\n` +
        `> -# **__How to Unset & Manage:__**\n` +
        `> ${BULLET_EMOJI} \`${prefix}sticky unset [#channel]\` / \`${prefix}unsticky [#channel]\` — Remove sticky and delete the active bottom message (also supports \`remove\`, \`off\`, \`clear\`, \`delete\`).\n` +
        `> ${BULLET_EMOJI} \`${prefix}sticky\` / \`${prefix}sticky status\` — View channel & server sticky panels with interactive **Repost Now** and **Unset Sticky** buttons.\n` +
        `> ${BULLET_EMOJI} \`${prefix}sticky repost [#channel]\` — Immediately push the sticky UI back to the bottom.\n\n` +
        `> -# **__Aliases:__**\n` +
        `> ${BULLET_EMOJI} \`${prefix}sticky\`, \`${prefix}stick\`, \`${prefix}unsticky\`, \`${prefix}unsetsticky\`, \`${prefix}removesticky\``
    };
  }
  if (['vcprotect', 'protectvc', 'antimute', 'antideafen', 'vcshield'].includes(cmdName)) {
    return {
      usageText: `${prefix}vcprotect <add|remove|list> <@user|ID> / ${prefix}protectvc / /vcprotect`,
      descContent: `Voice Mute & Deafen Shield - Protects designated users from being server-muted or server-deafened by admins, moderators, or voice moderation commands.\n\n` +
        `> -# <a:uptime:1552608831060844575> **__Clearance & Protection Scope:__**\n` +
        `> ${BULLET_EMOJI} **Command Access:** \`Server Owner & Bot Owner ONLY\`.\n` +
        `> ${BULLET_EMOJI} **Instant Remediation:** Adding a user clears any active VC server-mute/deafen immediately, and any unauthorized admin/bot mute or deafen is reverted on sight with an automated warning to the offender.\n` +
        `> ${BULLET_EMOJI} **Owner Override:** Server Owner and Bot Owner retain override control; \`!mute\`, \`!muteall\`, and \`!deafenall\` automatically skip protected members for everyone else.\n\n` +
        `> -# **__Usage:__**\n` +
        `> ${BULLET_EMOJI} \`${prefix}vcprotect add <@user|ID>\` *(or reply / \`${prefix}vcprotect @user\`)* — Enable mute/deafen protection.\n` +
        `> ${BULLET_EMOJI} \`${prefix}vcprotect remove <@user|ID>\` — Remove mute/deafen protection.\n` +
        `> ${BULLET_EMOJI} \`${prefix}vcprotect list\` — View all mute/deafen-protected users.\n` +
        `> ${BULLET_EMOJI} **Need Move Protection Too?** Use \`${prefix}moveprotect add <@user|ID>\` to also revert unauthorized VC drags/moves.\n\n` +
        `> -# **__Aliases:__**\n` +
        `> ${BULLET_EMOJI} \`${prefix}vcprotect\`, \`${prefix}protectvc\`, \`${prefix}antimute\`, \`${prefix}antideafen\`, \`${prefix}vcshield\``
    };
  }
  if (['moveprotect', 'antimove', 'vclockdownprotection', 'mp'].includes(cmdName)) {
    return {
      usageText: `${prefix}moveprotect <add|remove|list> <@user|ID> / ${prefix}antimove / ${prefix}mp / /moveprotect`,
      descContent: `Voice Move & Drag Shield - Protects designated users from being dragged or moved between voice channels by admins or \`${prefix}vcdrag\`/\`${prefix}tagdrag\` loops.\n\n` +
        `> -# <a:uptime:1552608831060844575> **__Clearance & Enforcement:__**\n` +
        `> ${BULLET_EMOJI} **Command Access:** \`Server Owner & Bot Owner ONLY\`.\n` +
        `> ${BULLET_EMOJI} **Zero-Delay Drag-Back:** Uses WebSocket \`MemberMove\` audit entries + batched move count tracking to move protected members back to their previous VC and warn the offender.\n` +
        `> ${BULLET_EMOJI} **Drag Loop Immunity:** Blocks \`${prefix}vcdrag\` and \`${prefix}tagdrag\` targeting protected users.\n\n` +
        `> -# **__Aliases:__**\n` +
        `> ${BULLET_EMOJI} \`${prefix}moveprotect\`, \`${prefix}antimove\`, \`${prefix}vclockdownprotection\`, \`${prefix}mp\``
    };
  }
  if (['servermanager', 'servermgr', 'guildmanager', 'editserver', 'serversettings', 'serverprofile', 'sprofile', 'smgr', 'manageserver'].includes(cmdName)) {
    return {
      usageText: `${prefix}servermanager [subcommand] / /servermanager`,
      descContent: `All-in-One Server Control Panel — Edit server identity, visuals, Server Profile settings (Games, Private Server toggle, Traits/Vibe badges, Server Tag & Brand Color), safety settings, and system/AFK channels from one interactive Components V2 console.\n\n` +
        `> -# <a:uptime:1552608831060844575> **__Interactive Tabs (4-in-1 Control Hub):__**\n` +
        `> ${BULLET_EMOJI} \`${prefix}servermanager\` / \`/servermanager\` — Open interactive console (**Identity & Media**, **Profile, Games & Privacy**, **Safety & Features**, **System Channels**).\n\n` +
        `> -# **__Quick Prefix Subcommands:__**\n` +
        `> ${BULLET_EMOJI} \`${prefix}servermanager name <new name>\` | \`desc <description>\` | \`avatar [url|attach]\` | \`banner [url|attach]\`\n` +
        `> ${BULLET_EMOJI} \`${prefix}servermanager splash [url|attach]\` | \`discovery [url|attach]\` | \`boostbar <on|off>\` | \`invites <pause|resume>\`\n` +
        `> ${BULLET_EMOJI} \`${prefix}servermanager verify <none|low|medium|high|veryhigh>\` | \`vanity <code>\` | \`private <on|off|recruit>\` | \`games [search <q>|add <name>|clear]\`\n` +
        `> ${BULLET_EMOJI} \`${prefix}servermanager traits [add <emoji | label>|clear]\` | \`tag <tag|clear>\` | \`color <#hex>\`\n\n` +
        `> -# **__Aliases:__**\n` +
        `> ${BULLET_EMOJI} \`${prefix}servermanager\`, \`${prefix}servermgr\`, \`${prefix}guildmanager\`, \`${prefix}editserver\`, \`${prefix}serversettings\`, \`${prefix}serverprofile\`, \`${prefix}sprofile\`, \`${prefix}smgr\`, \`${prefix}manageserver\``
    };
  }
  if (['medical', 'med', 'healthai', 'doctor', 'august', 'symptom', 'symptoms', 'labreport', 'checkup', 'rxcheck', 'medcheck', 'rx'].includes(cmdName)) {
    return {
      usageText: `${prefix}medical [query|lab|rx|emergency] / ${prefix}med [attach PDF/photo] / /medical`,
      descContent: `Athena Medical & Health Companion (August AI Style) — Empathetic, jargon-free AI health assistant for symptom triage, lab report PDF/photo analysis, prescription & tablet decoding, drug interactions, nutrition, and emergency red flags.\n\n` +
        `> -# <a:uptime:1552608831060844575> **__How to Consult (Server, DM, or !ask):__**\n` +
        `> ${BULLET_EMOJI} \`${prefix}med\` — Open interactive Medical Hub (**Check Symptoms**, **Decode Medicine / Lab**, **Emergency Red Flags**).\n` +
        `> ${BULLET_EMOJI} \`${prefix}med <symptoms / question>\` — Get structured triage, safe care tips & follow-up questions.\n` +
        `> ${BULLET_EMOJI} \`${prefix}med lab\` *(or attach blood test PDF/photo)* — Highlight normal vs abnormal values with reference ranges.\n` +
        `> ${BULLET_EMOJI} \`${prefix}med rx\` *(or attach Rx / pill photo)* — Decode generic molecule, \`OD/BD/TDS/HS\` timing & safety checks.\n` +
        `> ${BULLET_EMOJI} \`${prefix}med emergency\` — Instant red-flag warning signs & crisis helplines.\n` +
        `> ${BULLET_EMOJI} **Private WhatsApp-Style DM:** DM me \`!med <query or upload PDF/photo>\` directly so health info stays private!\n\n` +
        `> -# **__Aliases:__**\n` +
        `> ${BULLET_EMOJI} \`${prefix}medical\`, \`${prefix}med\`, \`${prefix}healthai\`, \`${prefix}doctor\`, \`${prefix}august\`, \`${prefix}symptom\`, \`${prefix}symptoms\`, \`${prefix}labreport\`, \`${prefix}checkup\`, \`${prefix}rxcheck\`, \`${prefix}medcheck\`, \`${prefix}rx\``
    };
  }
  return null;
}

export async function buildPingPayload(client, guild, user, member = null) {
  const cfg = db.getGuildConfig(guild?.id || '0');
  const accentHex = cfg?.accentColor || '#00e5ff';
  const parsedHex = parseInt(String(accentHex).replace('#', ''), 16);
  const accentColorInt = Number.isFinite(parsedHex) ? parsedHex : 0x00E5FF;

  const rawWsPing = client.ws?.ping;
  const hasWsPing = typeof rawWsPing === 'number' && Number.isFinite(rawWsPing) && rawWsPing >= 0;
  const wsMs = hasWsPing ? Math.round(rawWsPing) : 0;
  const wsDisplay = hasWsPing ? `${wsMs}ms` : 'Calibrating...';

  if (!Array.isArray(client.pingHistory)) client.pingHistory = [];
  if (hasWsPing) {
    client.pingHistory.push(wsMs);
    if (client.pingHistory.length > 25) client.pingHistory.shift();
  }

  // Real DB cache lookup timing (nanosecond resolution, zero simulated jitter)
  const dbStart = process.hrtime.bigint();
  db.getGuildConfig(guild?.id || '0');
  const dbNanos = Number(process.hrtime.bigint() - dbStart);
  const dbMs = Math.max(0.01, dbNanos / 1e6).toFixed(2);

  // Measure warm Undici TLS socket RTT & Discord.js REST RTT concurrently
  const restPromise = (async () => {
    if (!client.rest?.get) return null;
    const t0 = performance.now();
    const ok = await client.rest.get(Routes.gateway()).then(() => true).catch(() => false);
    return ok ? Math.max(1, Math.round(performance.now() - t0)) : null;
  })();

  const tlsPromise = (async () => {
    const t0 = performance.now();
    try {
      const res = await dispatcher.request({
        origin: 'https://discord.com',
        path: '/api/v10/gateway',
        method: 'GET'
      });
      await res.body?.dump?.().catch(() => null);
      return Math.max(1, Math.round(performance.now() - t0));
    } catch {
      return null;
    }
  })();

  const [restMs, socketMs, containerTelemetry] = await Promise.all([
    restPromise,
    tlsPromise,
    getContainerTelemetry({ includeDisk: false }).catch(() => null)
  ]);

  const stats = combatTelemetry.getStats();
  const strikeSummaryShort = stats.totalStrikes > 0 ? `${stats.avgLatency}ms AVG` : 'STANDBY';
  const lastStrikeVia = stats.lastStrike?.via ? ` · last: ${stats.lastStrike.via}` : '';
  const lastStrikeRetry = stats.lastStrike?.retries > 0 ? `, ${stats.lastStrike.retries}r` : '';
  const strikeText = stats.totalStrikes > 0
    ? `${stats.avgLatency}ms avg (${stats.minLatency}-${stats.maxLatency}ms · ${stats.successfulStrikes}/${stats.totalStrikes} strikes${lastStrikeVia}${lastStrikeRetry})`
    : `Standby (0 strikes · Armed)`;

  const guildCount = client.guilds?.cache?.size || 0;
  const buffer = await generatePingGraph(
    client.pingHistory.length > 0 ? client.pingHistory : [wsMs],
    accentHex,
    guildCount,
    { socketMs, restMs, strikeSummaryShort }
  ).catch(() => null);

  const uptimeSec = Math.max(0, Math.floor(process.uptime()));
  const d = Math.floor(uptimeSec / 86400);
  const h = Math.floor((uptimeSec % 86400) / 3600);
  const m = Math.floor((uptimeSec % 3600) / 60);
  const s = uptimeSec % 60;
  const uptimeStr = [d ? `${d}d` : null, (h || d) ? `${h}h` : null, `${m}m`, `${s}s`].filter(Boolean).join(' ');

  const mem = process.memoryUsage();
  const heapStr = formatBytes(mem.heapUsed, 1);
  const rssStr = formatBytes(mem.rss, 1);
  const containerMemStr = formatContainerMemSummary(containerTelemetry);
  const ramDisplay = containerMemStr
    ? `**${heapStr} Heap** / **${rssStr} RSS** · **Container:** **${containerMemStr}**`
    : `**${heapStr} Heap** / **${rssStr} RSS**`;

  const shardId = guild?.shardId ?? 0;
  const totalShards = client.ws?.shards?.size || 1;
  const signalTier = !hasWsPing ? 'Calibrating' : (wsMs < 80 ? 'Optimal' : wsMs < 160 ? 'Nominal' : 'Elevated');
  const poolSize = stats.socketPool?.connections || 128;
  const heartbeatShort = String(stats.socketPool?.heartbeatDaemon || '8s').split(' ')[0] || '8s';
  const version = CHANGELOG_ENTRIES[0]?.version || 'v4.0.7';

  const initiatorLink = formatUserLink(member || user, guild);
  const networkBlockText =
    `-# **Network & Anti-Nuke Pipeline**\n` +
    `> -# ${BULLET_EMOJI} **Gateway WebSocket:** **${wsDisplay}** · **Discord REST:** **${restMs != null ? `${restMs}ms` : 'N/A'}**\n` +
    `> -# ${BULLET_EMOJI} **Warm TLS Socket:** **${socketMs != null ? `${socketMs}ms` : 'N/A'}** · **Pool:** **${poolSize} TLS** (${heartbeatShort} Keep-Alive)\n` +
    `> -# ${BULLET_EMOJI} **Anti-Nuke Strike Latency:** **${strikeText}**`;

  const runtimeBlockText =
    `-# **Runtime & Memory Health**\n` +
    `> -# ${BULLET_EMOJI} **Config Cache Lookup:** **${dbMs}ms** · **RAM:** ${ramDisplay}\n` +
    `> -# ${BULLET_EMOJI} **System Uptime:** **${uptimeStr}** · **Cluster Scope:** **${guildCount.toLocaleString()} guilds**`;

  const components = [
    {
      type: 10,
      content:
        `# ${NINJA_BULLET} Athena System & Combat Telemetry ${NINJA_BULLET_RTL}\n` +
        `-# ${UPTIME_EMOJI} **Requested by:** ${initiatorLink} · **Signal:** **${signalTier}** · **Shard:** #${shardId + 1}/${totalShards}`
    },
    { type: 14, divider: true },
    { type: 10, content: networkBlockText },
    { type: 10, content: runtimeBlockText }
  ];

  const files = [];
  if (buffer && buffer.length > 0) {
    files.push(new AttachmentBuilder(buffer, { name: 'ping_graph.png' }));
    components.push({ type: 14, divider: true });
    components.push({
      type: 12,
      items: [{ media: { url: 'attachment://ping_graph.png' } }]
    });
  }

  components.push({ type: 14, divider: true });
  components.push({
    type: 10,
    content: `-# **Athena Prime ${version} · Pre-Warmed TCP_NODELAY Pipeline · Real-Time Telemetry**`
  });

  const pingContainer = {
    type: 17,
    accent_color: accentColorInt,
    components
  };

  return {
    components: [pingContainer],
    files,
    flags: MessageFlags.IsComponentsV2
  };
}

export const commands = [

  // --- CALCULATOR COMMAND ---
  {
    name: 'calculator',
    description: 'Launch an interactive Discord button calculator.',
    aliases: ['calc', 'math'],
    category: 'utility',
    permissions: [],
    async executePrefix(message) {
      await sendCalculator(message);
    },
    async executeSlash(interaction) {
      await sendCalculator(interaction);
    }
  },


    // --- MP3 EXTRACTOR COMMAND ---
    {
      name: 'mp3',
      aliases: ['audio', 'getmp3'],
      description: 'Extract audio from any video link (YouTube, TikTok, Twitter, etc)',
      type: 1,
      options: [
        { name: 'link', description: 'The video link to extract audio from', type: 3, required: true }
      ],
      async executePrefix(message, args) {
        if (!args[0]) return message.reply(cv2.error('MISSING ARGUMENT', 'Please provide a valid video link.'));
        const url = args[0];
        if (!url.startsWith('http://') && !url.startsWith('https://')) {
          return message.reply(cv2.warn('Invalid URL', `\`${url}\` is not a valid link.\n-# Provide a direct link e.g. a YouTube, TikTok, or Twitter URL.`));
        }
        await processMp3Link(message.client, message, url);
      },
      async executeSlash(interaction) {
        const link = interaction.options.getString('link');
        // Acknowledge interaction since downloading can take time
        await interaction.deferReply();
        // Since processMp3Link replies to 'message', we create a mock message
        const mockMessage = {
          client: interaction.client,
          author: interaction.user,
          channel: { sendTyping: async () => {} },
          reply: async (data) => await interaction.editReply(data)
        };
        await processMp3Link(interaction.client, mockMessage, link);
      }
    },

    // --- MEDIA EXTRACTOR COMMAND ---
    {
      name: 'media',
      description: 'Download media from YouTube, TikTok, Instagram, Twitter/X, Reddit, or Pinterest',
      aliases: ['dl', 'download', 'vid', 'video'],
      type: 1,
      options: [
        { name: 'link', description: 'The video/media link to download', type: 3, required: true }
      ],
      async executePrefix(message, args) {
        if (!args[0]) return message.reply(cv2.error('MISSING ARGUMENT', 'Please provide a valid media link.'));
        const url = args[0];
        if (!url.startsWith('http://') && !url.startsWith('https://')) {
          return message.reply(cv2.warn('Invalid URL', `\`${url}\` is not a valid link.\n-# Provide a link from YouTube, TikTok, Instagram, Twitter/X, Reddit, or Pinterest.`));
        }
        const success = await processMediaLink(message.client, message, url);
        if (!success) {
          await message.reply(cv2.error('Download Failed', 'Failed to extract media from that link. The video may be private, age-restricted, or blocked.')).catch(() => null);
        }
      },
      async executeSlash(interaction) {
        const link = interaction.options.getString('link');
        await interaction.deferReply();
        const mockMessage = {
          client: interaction.client,
          author: interaction.user,
          channel: interaction.channel,
          delete: async () => {},
          reply: async (data) => await interaction.editReply(data)
        };
        const success = await processMediaLink(interaction.client, mockMessage, link);
        if (success) {
          await interaction.deleteReply().catch(() => null);
        } else {
          await interaction.editReply(cv2.error('Download Failed', 'Failed to extract media from that link. The video may be private, age-restricted, or blocked.')).catch(() => null);
        }
      }
    },


    // --- SET MEDIA CHANNEL COMMAND ---
    {
      name: 'setmedia',
      aliases: ['mediaonly', 'medialock'],
      description: 'Bind the Auto Media Downloader to a specific channel',
      type: 1,
      options: [
        { name: 'channel', description: 'The channel to monitor for media links', type: 7, required: true }
      ],
      async executePrefix(message, args) {
        if (!(await isAuthorized(message.author, message.guild))) return message.reply(cv2.error('UNAUTHORIZED ACCESS', 'You lack the required permissions to modify the system core routing.'));
        if (args[0] && ['all', 'everywhere', 'global', 'server'].includes(args[0].toLowerCase())) {
          db.updateGuildConfig(message.guild.id, { autoMediaAll: true, mediaChannelId: null });
          return message.reply(cv2.success(
            'AUTO MEDIA DOWNLOADER ACTIVATED',
            'The Auto-Media Downloader is now active across **all text channels** server-wide!\nAny Instagram, YouTube, TikTok, Twitter/X, Reddit, or Pinterest links will automatically download and post without manual prompts.'
          ));
        }
        const channelMention = message.mentions.channels.first() || (args[0] ? message.guild.channels.cache.get(args[0].replace(/[^0-9]/g, '')) : null);
        if (!channelMention) return message.reply(cv2.error('INVALID TARGET', 'Please mention a valid text channel (or type !setmedia all for server-wide auto-downloading).'));
        db.updateGuildConfig(message.guild.id, { mediaChannelId: channelMention.id, autoMediaAll: false });
        const stickyText = 'AUTO MEDIA DOWNLOADER | The Auto-Media Downloader is active in this channel.\nAny Instagram Reels/Posts, YouTube Shorts/Videos, TikTok, Twitter/X, Reddit, or Pinterest links will automatically download and post immediately.';
        db.setStickyMessage(message.guild.id, channelMention.id, stickyText);
        
        return message.reply(cv2.success(
          'AUTO MEDIA DOWNLOADER BOUND',
          `The Auto-Media Downloader is now monitoring ${formatChannelLink(channelMention, message.guild)}.\nAny media links posted here will be automatically extracted and posted without buttons or manual prompts!`
        ));
      },
      async executeSlash(interaction) {
        if (!(await isAuthorized(interaction.user, interaction.guild))) return interaction.reply(cv2.e.error('UNAUTHORIZED ACCESS', 'You lack the required permissions to modify the system core routing.'));
        const channel = interaction.options.getChannel('channel');
        db.updateGuildConfig(interaction.guild.id, { mediaChannelId: channel.id });
          const stickyText = 'MEDIA DOWNLOADER BOUND | The Auto-Media Downloader is now monitoring this channel.\nPaste TikTok, Instagram, YouTube, Twitter/X, or Reddit links to interactively extract the raw MP4 video or convert it to MP3 audio.\nIf Discord rejects a video due to file size, Athena will offer to compress it to a smaller version.\nDiscord\'s upload limit depends on your server\'s boost level.';
          db.setStickyMessage(interaction.guild.id, channel.id, stickyText);
        
        return interaction.reply(cv2.success(
          'MEDIA DOWNLOADER BOUND',
          `The Auto-Media Downloader is now monitoring ${formatChannelLink(channel, interaction.guild)}.\nPaste TikTok, Instagram, YouTube, Twitter/X, or Reddit links in that channel to interactively extract the raw MP4 video or convert it to MP3 audio.\nNote: Files are strictly limited to under 25MB to comply with Discord's attachment size limits.`
        ));
      }
    },

    // --- UNSET MEDIA CHANNEL COMMAND ---
    {
      name: 'unsetmedia',
      aliases: ['unmedia', 'unlockmedia'],
      description: 'Unbind and disable the Auto Media Downloader',
      type: 1,
      options: [],
      async executePrefix(message, args) {
        if (!(await isAuthorized(message.author, message.guild))) return message.reply(cv2.error('UNAUTHORIZED ACCESS', 'You lack the required permissions to modify the system core routing.'));
        const cfg = db.getGuildConfig(message.guild.id);
          if (cfg && cfg.mediaChannelId) {
            const stickyData = db.getStickyMessage(message.guild.id, cfg.mediaChannelId);
            if (stickyData && stickyData.lastMessageId) {
              const ch = message.guild.channels.cache.get(cfg.mediaChannelId);
              if (ch) ch.messages.delete(stickyData.lastMessageId).catch(() => null);
            }
            db.removeStickyMessage(message.guild.id, cfg.mediaChannelId);
          }
          db.updateGuildConfig(message.guild.id, { mediaChannelId: null });
        
        return message.reply(cv2.success(
          'MEDIA DOWNLOADER DISABLED',
          'The Auto-Media Downloader has been completely unbound and disabled for this server.'
        ));
      },
      async executeSlash(interaction) {
        if (!(await isAuthorized(interaction.user, interaction.guild))) return interaction.reply(cv2.e.error('UNAUTHORIZED ACCESS', 'You lack the required permissions to modify the system core routing.'));
        const cfg = db.getGuildConfig(interaction.guild.id);
          if (cfg && cfg.mediaChannelId) {
            const stickyData = db.getStickyMessage(interaction.guild.id, cfg.mediaChannelId);
            if (stickyData && stickyData.lastMessageId) {
              const ch = interaction.guild.channels.cache.get(cfg.mediaChannelId);
              if (ch) ch.messages.delete(stickyData.lastMessageId).catch(() => null);
            }
            db.removeStickyMessage(interaction.guild.id, cfg.mediaChannelId);
          }
          db.updateGuildConfig(interaction.guild.id, { mediaChannelId: null });
        
        return interaction.reply(cv2.success(
          'MEDIA DOWNLOADER DISABLED',
          'The Auto-Media Downloader has been completely unbound and disabled for this server.'
        ));
      }
    },

  // --- HELP COMMAND ---
  {
    name: 'help',
    aliases: ['h', 'commands', 'cmds'],
    description: 'Show Athena Prime command menu or inspect command details and aliases',
    type: 1,
    options: [
      {
        name: 'command',
        description: 'Command or alias to inspect',
        type: 3,
        required: false
      }
    ],
    async executePrefix(message, args) {
        let reply;
        try {
          if (args && args.length > 0) {
              let cmdName = args[0].toLowerCase();
              if (cmdName === 'serverowner' || cmdName === 'extraownercommands' || cmdName === 'ownercommands') {
                cmdName = 'extraowner';
              }
              if (cmdName === 'explain' || cmdName === 'architecture' || cmdName === 'deepdive' || cmdName === 'howitworks' || cmdName === 'docs') {
                const { buildTopicsDirectoryContainer } = await import('../utils/explainerRegistry.js');
                const container = buildTopicsDirectoryContainer(db.getGuildConfig(message.guild.id)?.prefix || '!');
                return message.reply({ components: [container], flags: MessageFlags.IsComponentsV2 });
              }
              const matchingModule = findHelpModule(cmdName);
              if (matchingModule) {
                const payload = await buildHelpPayload(message.client, message.guild?.id, matchingModule.id);
                const sent = await message.reply(payload);
                const pfx = db.getGuildConfig(message.guild?.id)?.prefix || '!';
                if (sent) {
                  registerHelpSessionTimeout({
                    client: message.client,
                    messageRef: sent,
                    guildId: message.guild?.id,
                    user: message.author,
                    prefix: pfx
                  });
                }
                return sent;
              }
              const { default: commandMap } = await import('./loader.js');
              let targetCmd = commandMap.get(cmdName);
              
              if (!targetCmd) {
                  return message.reply(cv2.warn(`Command Not Found | ${WRONG_EMOJI}`, `No command or module matched \`${cmdName}\`. Use \`${db.getGuildConfig(message.guild.id)?.prefix || '!'}help\` to browse all modules.`));
              }
              
              const cmdClearance = checkCommandClearance(targetCmd.name, message.author.id, message.guild);
              let permsText = "Public (Everyone)";
              if (targetCmd.name === "emergency" || targetCmd.name === "endemergency" || targetCmd.name === "panic" || targetCmd.name === "cammode" || targetCmd.name === "camvc" || targetCmd.name === "camgate" || targetCmd.name === "vccam" || targetCmd.name === "forcecam") {
                  permsText = "Server Owner & Bot Owner ONLY";
              } else if (targetCmd.name === "bl" || targetCmd.name === "unbl" || targetCmd.name === "bllist" || targetCmd.name === "botban" || targetCmd.name === "botunban") {
                  permsText = "Bot Owner & Extra Owner";
              } else if (targetCmd.name === "wordfilter" || targetCmd.name === "wf" || targetCmd.name === "filterwords" || targetCmd.name === "wordblacklist") {
                  permsText = "Extra Owner (or Server Owner)";
              } else if (cmdClearance.requiredClearance === 'Server Owner & Extra Owner' || targetCmd.name === "sectrack" || targetCmd.name === "combatops" || targetCmd.name === "strikeops" || targetCmd.name === "strikemonitor" || targetCmd.name === "combattelemetry" || targetCmd.name === "combatmon" || targetCmd.name === "strikes" || targetCmd.name === "liveops" || targetCmd.name === "livemonitor" || targetCmd.name === "telemetry" || targetCmd.name === "sysmon" || targetCmd.name === "perfmon" || targetCmd.name === "matrixmon" || targetCmd.name === "mon") {
                  permsText = "Server Owner & Extra Owner";
              } else if (targetCmd.name === "about" || targetCmd.name === "aboutathena" || targetCmd.name === "botabout" || targetCmd.name === "whoisathena" || targetCmd.name === "botstats" || targetCmd.name === "botinfo" || targetCmd.name === "bi" || targetCmd.name === "binfo") {
                  permsText = "Public (Everyone)";
              } else if (targetCmd.name === "serverstats" || targetCmd.name === "statsetup" || targetCmd.name === "vcstats" || targetCmd.name === "statsconfig") {
                  permsText = "Extra Owner (or Server Owner)";
              } else if (targetCmd.name === "stats" || targetCmd.name === "serveroverview" || targetCmd.name === "so") {
                  permsText = "Public (Everyone)";
              } else if (cmdClearance.requiredClearance === 'Manage Messages / Extra Owner') {
          permsText = "Manage Messages / Extra Owner+";
        } else if (cmdClearance.requiredClearance === 'Extra Owner') {
                  permsText = "Extra Owner (or Server Owner)";
              } else if (cmdClearance.requiredClearance === 'Bot Owner') {
                  permsText = "Bot Owner ONLY";
              } else if (cmdClearance.requiredClearance === 'Server Owner') {
                  permsText = "Server Owner & Bot Owner";
              }
              
              let catStr = targetCmd.category ? targetCmd.category.charAt(0).toUpperCase() + targetCmd.category.slice(1) : "General";
              if (targetCmd.name === "qr" || targetCmd.name === "fck" || targetCmd.name === "np") {
                  catStr = "@Bot Commands (Direct @Bot Mention Commands)";
              }
              
              const config = db.getGuildConfig(message.guild.id);
              const prefix = config?.prefix || '!';
              
              let usageText = `${prefix}${targetCmd.name}`;
              if (targetCmd.name === "unbypassable") {
                  usageText = `${prefix}unbypassable / /unbypassable`;
              } else if (targetCmd.name === "sectrack" || targetCmd.name === "securitytrack" || targetCmd.name === "tracksec" || targetCmd.name === "secwatch" || targetCmd.name === "secradar") {
                  usageText = `${prefix}sectrack [overview|transport|wiretap|auth|recovery|shields] / /sectrack [view]`;
              } else if (targetCmd.name === "combatops" || targetCmd.name === "strikeops" || targetCmd.name === "strikemonitor" || targetCmd.name === "combattelemetry" || targetCmd.name === "combatmon" || targetCmd.name === "strikes") {
                  usageText = `${prefix}combatops / ${prefix}strikeops / /combatops`;
              } else if (targetCmd.name === "about" || targetCmd.name === "aboutathena" || targetCmd.name === "botabout" || targetCmd.name === "whoisathena") {
                  usageText = `${prefix}about / ${prefix}aboutathena / /about`;
              } else if (targetCmd.name === "botstats" || targetCmd.name === "botinfo" || targetCmd.name === "bi" || targetCmd.name === "binfo") {
                  usageText = `${prefix}bi / ${prefix}botstats / ${prefix}botinfo / /botstats`;
              } else if (targetCmd.name === "honeypot" || targetCmd.name === "trap" || targetCmd.name === "ghosttrap") {
                  usageText = `${prefix}honeypot [setup [ban|timeout|kick] | punish <ban|timeout|kick> | remove | status] / /honeypot`;
              } else if (targetCmd.name === "liveops" || targetCmd.name === "livemonitor" || targetCmd.name === "telemetry" || targetCmd.name === "sysmon" || targetCmd.name === "matrixmon" || targetCmd.name === "perfmon" || targetCmd.name === "mon") {
                  usageText = `${prefix}liveops [overview|speed|antinuke|voice|daemons] / /liveops [view]`;
              } else if (targetCmd.name === "changelog" || targetCmd.name === "updates" || targetCmd.name === "changes" || targetCmd.name === "cl" || targetCmd.name === "release" || targetCmd.name === "notes") {
                  usageText = `${prefix}changelog [page] / /changelog [page]`;
              } else if (targetCmd.name === "togif" || targetCmd.name === "mp4togif" || targetCmd.name === "convertgif" || targetCmd.name === "gifconvert" || targetCmd.name === "vidtogif" || targetCmd.name === "v2g") {
                  usageText = `${prefix}togif [file/url] / /togif [file] [url] [fps] [duration]`;
              } else if (targetCmd.name === "decapitate" || targetCmd.name === "purgehooks" || targetCmd.name === "antiwebhook") {
                  usageText = `${prefix}decapitate / ${prefix}purgehooks / ${prefix}antiwebhook`;
              } else if (targetCmd.name === "timemachine" || targetCmd.name === "snapshot" || targetCmd.name === "deltarollback") {
                  usageText = `${prefix}timemachine [create|list|restore|diff] / ${prefix}snapshot / ${prefix}tm`;
              } else if (targetCmd.name === "exploitscan" || targetCmd.name === "auditperms" || targetCmd.name === "secscan") {
                  usageText = `${prefix}exploitscan [patch] / ${prefix}auditperms / ${prefix}secscan`;
              } else if (targetCmd.name === "incident" || targetCmd.name === "raidreport" || targetCmd.name === "forensics") {
                  usageText = `${prefix}incident [view|list|clear] / ${prefix}raidreport / ${prefix}forensics`;
              } else if (targetCmd.name === "anomaly" || targetCmd.name === "staffanomaly" || targetCmd.name === "burstguard") {
                  usageText = `${prefix}anomaly [on|off|threshold|unlock] / ${prefix}burstguard`;
              } else if (targetCmd.name === "gatekeeper" || targetCmd.name === "raidgate" || targetCmd.name === "accountgate") {
                  usageText = `${prefix}gatekeeper [on|off|minage|avatar|action] / ${prefix}raidgate`;
              } else if (targetCmd.name === "staffpulse" || targetCmd.name === "modstats" || targetCmd.name === "staffstats") {
                  usageText = `${prefix}staffpulse [@user|reset] / ${prefix}modstats`;
              } else if (targetCmd.name === "dualkey" || targetCmd.name === "twomanrule" || targetCmd.name === "nuclearauth") {
                  usageText = `${prefix}dualkey [toggle|auth|abort] / ${prefix}twomanrule`;
              } else if (targetCmd.name === "burn" || targetCmd.name === "whisper" || targetCmd.name === "burnroom") {
                  usageText = `${prefix}burn [@users...] [minutes] / ${prefix}whisper / ${prefix}burn end`;
              } else if (targetCmd.name === "entry" || targetCmd.name === "gate" || targetCmd.name === "screening") {
                  usageText = `${prefix}entry <deploy|channel|log|role|holding|questions|enable|disable|list|accept|deny|remote> / ${prefix}gate / ${prefix}screening`;
              } else if (targetCmd.name === "security") {
                  usageText = `${prefix}security <enable all|disable all|status|records|enable|disable> / ${prefix}sec / ${prefix}ss`;
              } else if (targetCmd.name === "learn" || targetCmd.name === "lambda") {
                  usageText = `${prefix}learn [status|help|on|off|flaws|fix|analyze|baseline|signatures|clear] / ${prefix}lambda / /learn / /lambda`;
              } else if (targetCmd.name === "voicerole") {
                  usageText = `${prefix}voicerole [@role|ID|Name|disable] / /voicerole [role] [disable]`;
              } else if (targetCmd.name === "pinterest" || targetCmd.name === "pin") {
                  usageText = `${prefix}pinterest <link> / ${prefix}pin <link> / /pinterest <link>`;
              } else if (targetCmd.name === "weather" || targetCmd.name === "wtr") {
                  usageText = `${prefix}weather <location/maps_url> / ${prefix}wtr / ${prefix}climate / ${prefix}forecast / ${prefix}temp / /weather [location]`;
              } else if (targetCmd.name === "image" || targetCmd.name === "pic") {
                  usageText = `${prefix}image <query> / ${prefix}pic / ${prefix}img / ${prefix}photo / ${prefix}picture / ${prefix}searchimg / /image [query]`;
              } else if (targetCmd.name === "gif" || targetCmd.name === "findgif" || targetCmd.name === "klipy" || targetCmd.name === "tenor") {
                  usageText = `${prefix}gif <request> [@user] / ${prefix}findgif / ${prefix}gifs / ${prefix}tenor / ${prefix}klipy / ${prefix}g / /gif [query] [target]`;
              } else if (targetCmd.name === "stock" || targetCmd.name === "market") {
                  usageText = `${prefix}stock [symbol] / ${prefix}market / ${prefix}stocks / ${prefix}ticker [symbol] / /stock [symbol]`;
              } else if (targetCmd.name === "stockai" || targetCmd.name === "stockexplain") {
                  usageText = `${prefix}stockai <question/topic> / ${prefix}stockexplain <symbol/topic> / ${prefix}marketai / /stockai [query]`;
              } else if (targetCmd.name === "movers") {
                  usageText = `${prefix}movers / ${prefix}topmovers / ${prefix}gainers / ${prefix}losers`;
              } else if (targetCmd.name === "crypto") {
                  usageText = `${prefix}crypto [coin] / ${prefix}btc / ${prefix}eth / ${prefix}coin [symbol]`;
              } else if (targetCmd.name === "stocknews") {
                  usageText = `${prefix}stocknews [symbol/market] / ${prefix}marketnews`;
              } else if (targetCmd.name === "stockchannel") {
                  usageText = `${prefix}stockchannel set <#channel> / ${prefix}stockchannel disable / ${prefix}stockchannel test / ${prefix}stockchannel status`;
              } else if (targetCmd.name === "symbols" || targetCmd.name === "symbollist" || targetCmd.name === "tickers") {
                  usageText = `${prefix}symbols [query/category] / ${prefix}symbollist / ${prefix}tickers / ${prefix}tickerlist / ${prefix}stocksymbols / ${prefix}marketlist / ${prefix}symlist / /symbols [query]`;
              } else if (targetCmd.name === "nifty" || targetCmd.name === "banknifty" || targetCmd.name === "sensex" || targetCmd.name === "niftyit" || targetCmd.name === "indiavix") {
                  usageText = `${prefix}nifty [50|bank|sensex|it|vix] / ${prefix}banknifty / ${prefix}sensex / ${prefix}niftyit / ${prefix}indiavix / /nifty [index]`;
              } else if (targetCmd.name === "autoreply" || targetCmd.name === "ar") {
                  usageText = `${prefix}ar [add|edit|remove|list|dashboard] / ${prefix}autoreply`;
              } else if (targetCmd.name === "trigger" || targetCmd.name === "trig") {
                  usageText = `${prefix}trigger [create|delete|list|react|mirror|ghost|bounty|time|audience|dashboard] / ${prefix}trig`;
              } else if (targetCmd.name === "emojis" || targetCmd.name === "animatedemojis") {
                  usageText = `${prefix}emojis [animated|static|all|raw|upload] / ${prefix}emjs upload / ${prefix}animatedemojis / ${prefix}emojid <emoji>`;
              } else if (targetCmd.name === "fileupload" || targetCmd.name === "uploadfile" || targetCmd.name === "file") {
                  usageText = `${prefix}fileupload [#channel] [title] / ${prefix}fileupload channel <#channel> / ${prefix}uploadfile`;
              } else if (targetCmd.name === "morning" || targetCmd.name === "goodmorning" || targetCmd.name === "dailythought" || targetCmd.name === "thoughtoftheday") {
                  usageText = `${prefix}morning [panel|enable|disable|channel|auto|ping|test|add|list] / ${prefix}goodmorning / /morning [subcommand]`;
              } else if (targetCmd.name === "dm" || targetCmd.name === "dms") {
                  usageText = `${prefix}dm [on|off|status] / ${prefix}dms / /dm [action]`;
              } else if (targetCmd.name === "roleplay" || targetCmd.name === "rp" || targetCmd.name === "affinity") {
                  usageText = `${prefix}rp [action|profile|duo|bio|marry|divorce|top|actions|routes] / ${prefix}roleplay / ${prefix}affinity <@user>`;
              } else if (targetCmd.name === "meme" || targetCmd.name === "memegen" || targetCmd.name === "caption" || targetCmd.name === "filter") {
                  usageText = `${prefix}meme <template> [top text] | [bottom text] / ${prefix}caption <text> / ${prefix}filter <name>`;
              } else if (['arcade', 'casino', 'games', 'mines', 'crash', 'highlow', 'scratch', 'dice', 'zoo', 'zooshop', 'zoobuy', 'lootbox', 'zoodex', 'team', 'train', 'feedpet', 'renamepet', 'battle', 'lottery', 'rps', 'connect4', 'tictactoe', 'ttt', 'arcadestats'].includes(targetCmd.name)) {
                  usageText = `${prefix}casino / ${prefix}mines [bet|free] [bombs] / ${prefix}zoo [shop|buy|sell|team|train|feed|rename|dex|top] / ${prefix}zooshop / ${prefix}zoobuy <pet> [qty] / ${prefix}lootbox <crate> / ${prefix}team / ${prefix}train / ${prefix}feedpet / ${prefix}battle [@user] [bet] / ${prefix}lottery [amt|draw] / ${prefix}crash <bet> / ${prefix}highlow <bet>`;
              } else if (targetCmd.name === "family" || targetCmd.name === "tree" || targetCmd.name === "marry" || targetCmd.name === "adopt" || targetCmd.name === "disown" || targetCmd.name === "divorce") {
                  usageText = `${prefix}family [@user] / ${prefix}tree / ${prefix}marry @user [ring] / ${prefix}divorce / ${prefix}adopt @user / ${prefix}disown @user`;
              } else if (targetCmd.name === "soundboard" || targetCmd.name === "sfx" || targetCmd.name === "radio" || targetCmd.name === "uploadsound" || targetCmd.name === "stopsound") {
                  usageText = `${prefix}soundboard / ${prefix}sounds / ${prefix}sfx <name> / ${prefix}radio [station] / ${prefix}uploadsound <name> <url> / ${prefix}stopsound`;
              } else if (targetCmd.name === "quarantine" || targetCmd.name === "qr" || targetCmd.name === "jail" || targetCmd.name === "isolate" || targetCmd.name === "freeze" || targetCmd.name === "detain") {
                  usageText = `${prefix}quarantine <@user> [duration] [reason] / ${prefix}qr / ${prefix}q / ${prefix}jail / ${prefix}freeze / ${prefix}isolate / ${prefix}detain / /quarantine`;
              } else if (targetCmd.name === "unquarantine" || targetCmd.name === "unq" || targetCmd.name === "lift" || targetCmd.name === "unjail" || targetCmd.name === "unfreeze" || targetCmd.name === "release" || targetCmd.name === "pardon" || targetCmd.name === "free") {
                  usageText = `${prefix}unquarantine <@user> / ${prefix}unq / ${prefix}lift / ${prefix}unjail / ${prefix}unfreeze / ${prefix}release / ${prefix}pardon / ${prefix}free / /unquarantine`;
              } else if (targetCmd.name === "wiretap" || targetCmd.name === "feed") {
                  usageText = `${prefix}wiretap <add|list|remove|check> / ${prefix}feed`;
              } else if (targetCmd.name === "persona") {
                  usageText = `${prefix}persona <medical|tsundere|cyberpunk|butler|sensei|default|list> / /persona [name]`;
              } else if (targetCmd.name === "serverstats" || targetCmd.name === "statsetup" || targetCmd.name === "vcstats") {
                  usageText = `${prefix}serverstats <setup|refresh|config|disable> / ${prefix}statsetup / ${prefix}vcstats / /serverstats`;
              } else if (targetCmd.name === "stats") {
                  usageText = `${prefix}stats [24h|7d|30d|all] / ${prefix}stats me / ${prefix}stats @user / ${prefix}stats <setup|refresh|config|disable> / /stats`;
              } else if (targetCmd.name === "serveroverview" || targetCmd.name === "so") {
                  usageText = `${prefix}serveroverview [timeframe] / ${prefix}so [timeframe] / /serveroverview`;
              } else if (targetCmd.name === "givecoins" || targetCmd.name === "addcoins" || targetCmd.name === "spawncoins" || targetCmd.name === "ecoadd") {
                  usageText = `${prefix}givecoins <amount> [@user] / ${prefix}addcoins / /givecoins`;
              } else if (targetCmd.name === "wordfilter" || targetCmd.name === "wf" || targetCmd.name === "filterwords" || targetCmd.name === "wordblacklist") {
                  usageText = `${prefix}wordfilter add <phrase> / ${prefix}wordfilter remove <phrase> / ${prefix}wordfilter list / ${prefix}wf`;
              } else if (targetCmd.name === "bl" || targetCmd.name === "unbl" || targetCmd.name === "bllist" || targetCmd.name === "botban" || targetCmd.name === "botunban") {
                  usageText = `${prefix}bl <@user|ID> [reason] / ${prefix}unbl <@user|ID> / ${prefix}bllist`;
              } else if (targetCmd.name === "fck" || targetCmd.name === "np") {
                  usageText = `@bot ${targetCmd.name}`;
              }
              
              const aliasesText = Array.isArray(targetCmd.aliases) && targetCmd.aliases.length > 0
                  ? targetCmd.aliases.map(a => `\`${prefix}${a}\``).join(', ')
                  : '`None`';

              let descContent = targetCmd.description || "No description provided.";
              const tagDragHelp = getTagDragHelpOverride(targetCmd.name, prefix);
              if (tagDragHelp) {
                  usageText = tagDragHelp.usageText;
                  descContent = tagDragHelp.descContent;
              } else if (targetCmd.name === "honeypot" || targetCmd.name === "trap" || targetCmd.name === "ghosttrap") {
                  descContent = `Ghost Honeypot Sentinel - Configures invisible tripwire canary channels and roles with configurable counter-measures.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Ghost Honeypot Sentinel & Configurable Counter-Measures:__**\n` +
                    `> ${BULLET_EMOJI} **Canary Decoy Channel:** Automatically creates \`#canary-trap-sentinel\` with @everyone denied ViewChannel. Invisible to humans, but visible to token scrapers and mass selfbots that enumerate internal channels.\n` +
                    `> ${BULLET_EMOJI} **Configurable Punishment Strike:** Choose between Direct Ban (default), 28-Day Maximum Timeout, or Server Kick.\n` +
                    `> ${BULLET_EMOJI} **Sub-10ms Direct Execution:** Dispatches single direct REST actions (\`Routes.guildBan\` or \`Routes.guildMember\`) in <10ms with zero lag and zero redundant role-stripping before enforcement.\n` +
                    `> ${BULLET_EMOJI} **Interactive Dashboard Toggle:** The honeypot panel features a dedicated \`[Punishment: BAN / TIMEOUT / KICK]\` cycle button to switch punishments on the fly.\n` +
                    `> ${BULLET_EMOJI} **Decoy Sentinel Role:** Tracks a canary role bound strictly to the database.\n\n` +
                    `> -# **__Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} **Setup with Choice:** \`${prefix}honeypot setup [ban|timeout|kick]\` (e.g. \`${prefix}honeypot setup timeout\`)\n` +
                    `> ${BULLET_EMOJI} **Slash Setup:** \`/honeypot setup [punishment: Direct Ban | 28-Day Maximum Timeout | Server Kick]\`\n` +
                    `> ${BULLET_EMOJI} **Change Punishment:** \`${prefix}honeypot punish <ban|timeout|kick>\` or \`/honeypot punishment <action>\`\n` +
                    `> ${BULLET_EMOJI} **Interactive Panel:** \`${prefix}honeypot\` (or \`${prefix}honeypot status\` / \`/honeypot panel\`)\n` +
                    `> ${BULLET_EMOJI} **Disarm Trap:** \`${prefix}honeypot remove\` (or \`${prefix}honeypot disarm\` / \`/honeypot disarm\`)`;
              } else if (targetCmd.name === "sectrack" || targetCmd.name === "securitytrack" || targetCmd.name === "tracksec" || targetCmd.name === "antinuketrack" || targetCmd.name === "threattrack" || targetCmd.name === "shieldtrack" || targetCmd.name === "trackshield" || targetCmd.name === "secwatch" || targetCmd.name === "secradar" || targetCmd.name === "threatradar" || targetCmd.name === "secmonitor" || targetCmd.name === "guardtrack" || targetCmd.name === "trackops") {
                  descContent = `Unified Security Telemetry & Tracking Matrix with Architectural Explanations across all defense layers.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Clearance & Access Control:__**\n` +
                    `> ${BULLET_EMOJI} **Required Clearance:** \`Server Owner & Extra Owner\` (and Bot Owner).\n\n` +
                    `> -# **__Command Activation & All 12 Aliases:__**\n` +
                    `> ${BULLET_EMOJI} **Prefix Command:** \`${prefix}sectrack [overview|transport|wiretap|auth|recovery|shields]\`\n` +
                    `> ${BULLET_EMOJI} **Aliases:** \`${prefix}securitytrack\`, \`${prefix}tracksec\`, \`${prefix}antinuketrack\`, \`${prefix}threattrack\`, \`${prefix}shieldtrack\`, \`${prefix}trackshield\`, \`${prefix}secwatch\`, \`${prefix}secradar\`, \`${prefix}threatradar\`, \`${prefix}secmonitor\`, \`${prefix}guardtrack\`, \`${prefix}trackops\`\n` +
                    `> ${BULLET_EMOJI} **Slash Command:** \`/sectrack [view]\`\n\n` +
                    `> -# **__Tracked Subsystems & Built-In Explanations:__**\n` +
                    `> ${BULLET_EMOJI} **Transport (\`transport\`):** 12 warm Raw TLS \`TCP_NODELAY\` sockets, cached IPv4, strikes/aux ops, and live Discord \`X-RateLimit-*\` / 429 buckets.\n` +
                    `> ${BULLET_EMOJI} **Wiretap & Combat (\`wiretap\`):** 0ms Audit Ring Buffer, \`raceFirstTruthy\` REST cooldowns, 2s burst counter, condemned IDs, and single-shot \`rawBan\` RTT.\n` +
                    `> ${BULLET_EMOJI} **Auth & BotAdd (\`auth\`):** O(1) whitelist \`Set\`/\`Map\` index, \`_botWhitelistSets\`, strict Owner Bot-Add zero-immunity rule, and \`botInviterMap\`.\n` +
                    `> ${BULLET_EMOJI} **Recovery & Snapshots (\`recovery\`):** RAM channel/role snapshots, \`markPendingSelfCreate\` markers, restoration queue depth, and incident logs.\n` +
                    `> ${BULLET_EMOJI} **34 Shields & Sentinels (\`shields\`):** All 34 modules status, sentinel roles, 3.5s \`antiStrip\` alignment window, honeypot, and 2FA lock.`;
              } else if (targetCmd.name === "combatops" || targetCmd.name === "strikeops" || targetCmd.name === "strikemonitor" || targetCmd.name === "combattelemetry" || targetCmd.name === "combatmon" || targetCmd.name === "strikes") {
                  descContent = `Anti-Nuke Combat Operations & Single-Strike Telemetry - Real-time combat telemetry, single-strike timeline breakdown, and socket benchmarks.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Clearance & Access Control:__**\n` +
                    `> ${BULLET_EMOJI} **Required Clearance:** \`Server Owner & Extra Owner\` (and Bot Owner). Unauthorized users are strictly denied.\n\n` +
                    `> -# **__Command Activation & Aliases:__**\n` +
                    `> ${BULLET_EMOJI} **Prefix Command:** \`${prefix}combatops\` (Aliases: \`${prefix}strikeops\`, \`${prefix}strikemonitor\`, \`${prefix}combattelemetry\`, \`${prefix}combatmon\`, \`${prefix}strikes\`)\n` +
                    `> ${BULLET_EMOJI} **Slash Command:** \`/combatops\`\n` +
                    `> ${BULLET_EMOJI} **Related Dashboards:** \`${prefix}sectrack\`, \`${prefix}liveops combat\`\n\n` +
                    `> -# **__Single-Strike Combat Architecture:__**\n` +
                    `> ${BULLET_EMOJI} **Zero-Day Bot Eviction (<1ms):** Strict Owner/BotOwner-only unwhitelisted BotAdd; owner-added unwhitelisted bots retain zero immunity across all 34 shields.\n` +
                    `> ${BULLET_EMOJI} **Sub-12ms Single-Hit Killshot:** Fires one direct \`PUT /bans\` payload over 12 pre-connected Raw TLS sockets with zero role-strip roundtrip overhead.\n` +
                    `> ${BULLET_EMOJI} **Second Strike Annihilation:** Discord acknowledges ban in milliseconds; attacker's second destructive request is rejected with \`403 Forbidden\`.\n` +
                    `> ${BULLET_EMOJI} **High-Velocity Socket Pool:** 16 Raw TLS + 8 HTTP/2 \`TCP_NODELAY\` sockets + 128 Undici keep-alive connections + live \`X-RateLimit\` bucket sharing.\n` +
                    `> ${BULLET_EMOJI} **Intelligent Restoration Queue:** Restores deleted channels, roles, and permissions from RAM snapshots while yielding bandwidth to active strikes.`;
              } else if (targetCmd.name === "about" || targetCmd.name === "aboutathena" || targetCmd.name === "botabout" || targetCmd.name === "whoisathena") {
                  descContent = `Learn about Athena Prime and its military-grade security & anti-nuke architecture.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Clearance & Access Control:__**\n` +
                    `> ${BULLET_EMOJI} **Required Clearance:** \`Public (Everyone)\`. Available to all server members.\n\n` +
                    `> -# **__Command Activation & Aliases:__**\n` +
                    `> ${BULLET_EMOJI} **Prefix Command:** \`${prefix}about\` (Aliases: \`${prefix}aboutathena\`, \`${prefix}botabout\`, \`${prefix}whoisathena\`)\n` +
                    `> ${BULLET_EMOJI} **Slash Command:** \`/about\`\n\n` +
                    `> -# **__Core Architectural Highlights:__**\n` +
                    `> ${BULLET_EMOJI} **Military-Grade Anti-Nuke:** Zero-Day bot eviction (<1ms), single-shot sub-12ms direct raw ban, 34 antinuke shields, and zero Discord native emoji compliance.\n` +
                    `> ${BULLET_EMOJI} **High-Velocity Infrastructure:** 16 Raw TLS + 8 HTTP/2 + 128 Undici persistent sockets, IPv4-first DNS resolution, and raw TCP WebSocket packet wiretaps.\n` +
                    `> ${BULLET_EMOJI} **Enterprise Profile:** Real-time cluster scope, node runtime, latency telemetry, and developer credentials.`;
              } else if (targetCmd.name === "botstats" || targetCmd.name === "botinfo" || targetCmd.name === "bi" || targetCmd.name === "binfo") {
                  descContent = `Athena Prime System Intelligence, Statistics & Military-Grade Security Profile.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Clearance & Access Control:__**\n` +
                    `> ${BULLET_EMOJI} **Required Clearance:** \`Public (Everyone)\`. Available to all server members.\n\n` +
                    `> -# **__Command Activation & Aliases:__**\n` +
                    `> ${BULLET_EMOJI} **Prefix Command:** \`${prefix}bi\` (Aliases: \`${prefix}botstats\`, \`${prefix}botinfo\`, \`${prefix}binfo\`)\n` +
                    `> ${BULLET_EMOJI} **Slash Command:** \`/botstats\`\n\n` +
                    `> -# **__Live Telemetry Metrics:__**\n` +
                    `> ${BULLET_EMOJI} **Identity & Architecture:** Host runtime, gateway ping, active servers, total users, and loaded commands.\n` +
                    `> ${BULLET_EMOJI} **Military-Grade Security:** 34 antinuke shields, <1ms zero-day bot eviction, sub-12ms Single-Hit Killshot, 16 Raw TLS + 8 HTTP/2 + 128 Undici pool, and RAM snapshots.\n` +
                    `> ${BULLET_EMOJI} **System Footprint:** V8 heap consumption, host RAM, CPU topology, codebase line metrics, and emoji counts.`;
              } else if (targetCmd.name === "liveops" || targetCmd.name === "livemonitor" || targetCmd.name === "telemetry" || targetCmd.name === "sysmon" || targetCmd.name === "matrixmon" || targetCmd.name === "perfmon" || targetCmd.name === "mon") {
                  descContent = `Real-Time LiveOps Telemetry Matrix - Real-time system monitoring, execution speeds, antinuke telemetry, and background daemons.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Clearance & Access Control:__**\n` +
                    `> ${BULLET_EMOJI} **Required Clearance:** \`Server Owner & Extra Owner\` (and Bot Owner). Unauthorized users are strictly denied.\n\n` +
                    `> -# **__Command Activation & Aliases:__**\n` +
                    `> ${BULLET_EMOJI} **Prefix Command:** \`${prefix}liveops\` (Aliases: \`${prefix}livemonitor\`, \`${prefix}telemetry\`, \`${prefix}sysmon\`, \`${prefix}matrixmon\`, \`${prefix}perfmon\`, \`${prefix}mon\`)\n` +
                    `> ${BULLET_EMOJI} **Slash Command:** \`/liveops [view: overview | speed | antinuke | voice | daemons]\`\n` +
                    `> ${BULLET_EMOJI} **Direct View Jump:** \`${prefix}liveops speed\`, \`${prefix}liveops antinuke\`, \`${prefix}liveops combat\`, \`${prefix}liveops voice\`, \`${prefix}liveops daemons\`\n\n` +
                    `> -# **__Live Telemetry Subsystems:__**\n` +
                    `> ${BULLET_EMOJI} **Master Overview:** Realtime memory heap, RSS, external buffers, CPU user/system clock, Node.js event loop lag, SQLite WAL cache status, WebSocket heartbeat, and live REST HTTPS roundtrip ping.\n` +
                    `> ${BULLET_EMOJI} **Combat & Strike Telemetry:** Single-strike timeline breakdown, 0ms wiretap, sub-12ms Single-Hit Killshot, 16 Raw TLS + 8 HTTP/2 + 128 Undici pool, and RAM condemned actors.\n` +
                    `> ${BULLET_EMOJI} **Speed & Latencies:** Sub-10ms execution benchmarks for raw ban, channel lock, timeout, DB read/write, and audit log polling.\n` +
                    `> ${BULLET_EMOJI} **Antinuke & Heuristics:** All 34 shields, burst tracker, zero-trust enforcement velocity, and hostile elimination stats.\n` +
                    `> ${BULLET_EMOJI} **Voice Telemetry:** Active voice connections, audio pipeline latency, soundboard buffers, and channel sweepers.\n` +
                    `> ${BULLET_EMOJI} **Storage & Daemons:** Background worker telemetry (auto-deploy watcher, backup sync, thought broadcaster, stats channels).`;
              } else if (targetCmd.name === "changelog" || targetCmd.name === "updates" || targetCmd.name === "changes" || targetCmd.name === "cl" || targetCmd.name === "release" || targetCmd.name === "notes") {
                  descContent = `Athena Prime 5-Day Rolling Changelog & Release History - Real-time updates, optimizations, and security patches.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Clearance & Access Control:__**\n` +
                    `> ${BULLET_EMOJI} **Required Clearance:** \`Extra Owner\` (and Server Owner / Bot Owner). Unauthorized users are strictly denied.\n\n` +
                    `> -# **__Command Activation & Aliases:__**\n` +
                    `> ${BULLET_EMOJI} **Prefix Command:** \`${prefix}changelog [page]\` (Aliases: \`${prefix}updates\`, \`${prefix}changes\`, \`${prefix}cl\`, \`${prefix}release\`, \`${prefix}notes\`)\n` +
                    `> ${BULLET_EMOJI} **Slash Command:** \`/changelog [page: 1 to 5]\`\n` +
                    `> ${BULLET_EMOJI} **Direct Page Jump:** \`${prefix}changelog 1\`, \`${prefix}changelog 2\`, \`${prefix}changelog 5\`\n\n` +
                    `> -# **__5-Day Rolling Release Architecture:__**\n` +
                    `> ${BULLET_EMOJI} **Page 1 (Today · 08 Nov 2026):** Sub-10ms direct ban velocity, configurable honeypot punishments (ban, timeout, kick), and LiveOps telemetry matrix.\n` +
                    `> ${BULLET_EMOJI} **Page 2 (07 Nov 2026):** Flagship entertainment suites (Meme Lab, CV2 Arcade, Family Tree, Soundboard) & raw gateway wiretaps.\n` +
                    `> ${BULLET_EMOJI} **Page 3 (06 Nov 2026):** Support ticket overhaul with transcript auto-exports & autonomous defense swarm.\n` +
                    `> ${BULLET_EMOJI} **Page 4 (05 Nov 2026):** Components V2 borderless theme, symmetrical typography & animated beat navigation controls.\n` +
                    `> ${BULLET_EMOJI} **Page 5 (04 Nov 2026):** Persistence sentinel roles (Athena Unbypassable/Firewall) & strict database Snowflake ID binding.\n\n` +
                    `> -# **__Interactive Pagination:__**\n` +
                    `> ${BULLET_EMOJI} Uses animated beat emojis for Previous, Latest/Home, Next, and Close controls with in-place container re-rendering.`;
              } else if (targetCmd.name === "togif" || targetCmd.name === "mp4togif" || targetCmd.name === "convertgif" || targetCmd.name === "gifconvert" || targetCmd.name === "vidtogif" || targetCmd.name === "v2g") {
                  descContent = `Video to Animated GIF Converter - Convert any MP4, MOV, or WebM video file or URL into a high-quality animated looping GIF.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Clearance & Access Control:__**\n` +
                    `> ${BULLET_EMOJI} **Required Clearance:** \`Extra Owner\` (and Server Owner / Bot Owner). Unauthorized users are strictly denied.\n\n` +
                    `> -# **__Command Activation & Aliases:__**\n` +
                    `> ${BULLET_EMOJI} **Prefix Command:** \`${prefix}togif [link]\` (or upload an MP4, or reply to a video with \`${prefix}togif\`)\n` +
                    `> ${BULLET_EMOJI} **Aliases:** \`${prefix}mp4togif\`, \`${prefix}convertgif\`, \`${prefix}gifconvert\`, \`${prefix}vidtogif\`, \`${prefix}v2g\`\n` +
                    `> ${BULLET_EMOJI} **Slash Command:** \`/togif [file: attachment] [url: link] [fps: 8-25] [duration: 1-30] [speed]\`\n\n` +
                    `> -# **__Features & Pipeline:__**\n` +
                    `> ${BULLET_EMOJI} **Dual-Pass Palette Generation:** Automatically generates a 256-color custom palette using Lanczos scaling for crystal-clear color fidelity.\n` +
                    `> ${BULLET_EMOJI} **Supported Formats:** \`.mp4\`, \`.mov\`, \`.webm\`, \`.mkv\`, \`.avi\`, and Pinterest video links.\n` +
                    `> ${BULLET_EMOJI} **Auto-Size Safeguard:** Automatically optimizes file sizes to stay under Discord's 10MB limit.`;
              } else if (targetCmd.name === "decapitate" || targetCmd.name === "purgehooks" || targetCmd.name === "antiwebhook") {
                  descContent = `Malicious Webhook Decapitation Engine - Rapid parallel sweep and eradication of rogue webhooks.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Perimeter Webhook Purge:__**\n` +
                    `> ${BULLET_EMOJI} **Parallel Wiretap Sweep:** Queries all guild webhooks in a single REST request and eradicates unauthorized webhooks concurrently across all channels.\n` +
                    `> ${BULLET_EMOJI} **Sub-15ms Eradication:** Employs \`Promise.allSettled\` parallel sockets to wipe hostile endpoints before they can broadcast phishing payloads.\n` +
                    `> ${BULLET_EMOJI} **Forensic Telemetry:** Logs cleansed channels and webhook owners directly to the database.\n\n` +
                    `> -# **__Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}decapitate\` — Sweep and eradicate all rogue webhooks immediately.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}purgehooks\` / \`${prefix}antiwebhook\` — Alternative quick-aliases.`;
              } else if (targetCmd.name === "timemachine" || targetCmd.name === "snapshot" || targetCmd.name === "deltarollback") {
                  descContent = `Time-Machine Server Snapshots & Delta Rollback - Lightweight rapid structural checkpoints.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Hierarchy Checkpoints:__**\n` +
                    `> ${BULLET_EMOJI} **Delta Architecture:** Freezes channel names, types, parent categories, positions, and permission overwrites alongside role hierarchies in database memory.\n` +
                    `> ${BULLET_EMOJI} **1-Click Delta Restoration:** Automatically computes differences between current guild state and the snapshot, recreating missing channels, roles, and permissions.\n\n` +
                    `> -# **__Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}timemachine create [label]\` — Capture an instant server snapshot.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}timemachine list\` — View saved checkpoints with 1-click restore buttons.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}timemachine restore <id>\` — Roll back and recreate missing channels and roles.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}timemachine diff <id>\` — Compare current guild state against a snapshot.`;
              } else if (targetCmd.name === "exploitscan" || targetCmd.name === "auditperms" || targetCmd.name === "secscan") {
                  descContent = `Server Permission Exploit Scanner - Deep permission vulnerability scanner with 1-click Auto-Patch.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Deep Heuristic Inspection:__**\n` +
                    `> ${BULLET_EMOJI} **@everyone Vulnerability Scan:** Detects dangerous permissions (Administrator, Manage Server, Manage Roles, Ban, Kick) granted to @everyone.\n` +
                    `> ${BULLET_EMOJI} **Role Hierarchy Leaks:** Identifies roles holding Administrator placed higher than Athena's highest role.\n` +
                    `> ${BULLET_EMOJI} **1-Click Auto-Patch:** Strip dangerous permissions and secure verification levels with one button click.\n\n` +
                    `> -# **__Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}exploitscan\` — Run deep permission audit and display scorecard.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}exploitscan patch\` — Auto-patch all dangerous @everyone permissions.`;
              } else if (targetCmd.name === "incident" || targetCmd.name === "raidreport" || targetCmd.name === "forensics") {
                  descContent = `Post-Raid Forensic Incident Report - Detailed telemetry of intercepted attacks and raiders.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Military Threat Telemetry:__**\n` +
                    `> ${BULLET_EMOJI} **Automated Threat Logging:** Every blocked attack, honeypot trigger, and rogue bot addition is automatically indexed with attacker snowflake ID and sub-wire response latency.\n` +
                    `> ${BULLET_EMOJI} **Forensic Analysis:** Inspect exact action payloads, timestamps, and enforcement outcomes.\n\n` +
                    `> -# **__Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}incident\` — View latest threat briefing.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}incident list\` — View table of recent security incidents.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}incident view <id>\` — Inspect forensic breakdown for specific incident.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}incident clear\` — Purge resolved incident records.`;
              } else if (targetCmd.name === "anomaly" || targetCmd.name === "staffanomaly" || targetCmd.name === "burstguard") {
                  descContent = `Staff Behavioral Anomaly Detection & Soft-Lock - Pre-emptive staff token breach protector.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Zero-Trust Staff Protection:__**\n` +
                    `> ${BULLET_EMOJI} **Burst Velocity Monitoring:** Detects rapid bursts of moderation actions (bans, kicks, role deletes) by staff accounts exceeding normal baseline.\n` +
                    `> ${BULLET_EMOJI} **Automated Soft-Lock:** Temporarily strips administrative roles into quarantine vault to halt compromised staff accounts.\n` +
                    `> ${BULLET_EMOJI} **Owner Authorization:** DMs Server Owner with 1-click **[Authorize & Restore]** or **[Confirm Breach & Ban]** buttons.\n\n` +
                    `> -# **__Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}anomaly\` — View Anomaly Sentry dashboard.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}anomaly on / off\` — Toggle anomaly monitoring.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}anomaly threshold <num>\` — Set action burst limit (default: 4 actions in 15s).\n` +
                    `> ${BULLET_EMOJI} \`${prefix}anomaly unlock <@user>\` — Manually clear soft-lock and restore vaulted roles.`;
              } else if (targetCmd.name === "gatekeeper" || targetCmd.name === "raidgate" || targetCmd.name === "accountgate") {
                  descContent = `Raid Account Age & Avatar Gating - Filters incoming accounts by age and default avatar.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Perimeter Screening:__**\n` +
                    `> ${BULLET_EMOJI} **Account Age Gate:** Blocks throwaway accounts created less than X hours ago (default: 24h, configurable 1-720h).\n` +
                    `> ${BULLET_EMOJI} **Default Avatar Check:** Requires incoming users to have a custom profile avatar.\n` +
                    `> ${BULLET_EMOJI} **Configurable Enforcement:** Quarantine, kick, or ban failing accounts before they can post messages.\n\n` +
                    `> -# **__Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}gatekeeper\` — Interactive configuration dashboard.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}gatekeeper on / off\` — Arm or disarm Gatekeeper perimeter.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}gatekeeper minage <hours>\` — Configure minimum account age in hours.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}gatekeeper avatar on / off\` — Toggle custom avatar requirement.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}gatekeeper action [quarantine|kick|ban]\` — Set penalty protocol.`;
              } else if (targetCmd.name === "staffpulse" || targetCmd.name === "modstats" || targetCmd.name === "staffstats") {
                  descContent = `Staff Pulse & Moderation Quota Tracker - Real-time metrics on staff actions and activity quotas.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Staff Accountability:__**\n` +
                    `> ${BULLET_EMOJI} **Action Telemetry:** Tracks bans, kicks, timeouts, warns, purges, and tickets closed for all staff members.\n` +
                    `> ${BULLET_EMOJI} **Rankings & Health Index:** Real-time leaderboard ranking top moderators and surfacing inactive staff.\n\n` +
                    `> -# **__Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}staffpulse\` — Server-wide moderation quota overview and rankings.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}staffpulse @user\` — Detailed profile scorecard for specific staff member.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}staffpulse reset\` — Reset current quota tracking cycle.`;
              } else if (targetCmd.name === "dualkey" || targetCmd.name === "twomanrule" || targetCmd.name === "nuclearauth") {
                  descContent = `Dual-Key Nuclear Authorizations - Two-man rule requiring secondary authorization before nuclear actions execute.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Two-Man Rule Protocol:__**\n` +
                    `> ${BULLET_EMOJI} **Destructive Action Hold:** Protects \`!unbanall\`, \`!emergency\`, \`!wipeemojis\`, and \`!lockdown 3\` by placing them on operational hold.\n` +
                    `> ${BULLET_EMOJI} **Mandatory Secondary Signature:** A distinct Extra Owner or the Server Owner must sign off within 5 minutes. The initiator cannot self-authorize.\n\n` +
                    `> -# **__Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}dualkey\` — View status and list of protected commands.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}dualkey toggle\` (or \`on\` / \`off\`) — Toggle Dual-Key requirement.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}dualkey auth <actionId>\` — Authorize a pending nuclear request.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}dualkey abort <actionId>\` — Discard a pending request.`;
              } else if (targetCmd.name === "burn" || targetCmd.name === "whisper" || targetCmd.name === "burnroom") {
                  descContent = `Self-Destructing Burn-After-Reading Rooms - Ephemeral private channels that auto-purge after a timer.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Ephemeral Containment:__**\n` +
                    `> ${BULLET_EMOJI} **End-to-End Private Channel:** Deploys an isolated channel visible only to you and invited members.\n` +
                    `> ${BULLET_EMOJI} **Zero Audit Residue:** Completely obliterates the channel and all messages when the countdown timer reaches zero (or immediately via the Self-Destruct button).\n\n` +
                    `> -# **__Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}burn [@users...] [minutes]\` — Create an ephemeral room (default: 10m).\n` +
                    `> ${BULLET_EMOJI} \`${prefix}burn list\` — View active burn rooms in the server.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}burn end\` — Trigger immediate self-destruction from inside the room.`;
              } else if (targetCmd.name === "pinterest" || targetCmd.name === "pin") {
                  descContent = `Extracts and downloads uncompressed original master-resolution images and MP4 videos from any Pinterest link or short URL (pin.it).\n\n` +
                    `> -# **__Features & Pipeline:__**\n` +
                    `> ${BULLET_EMOJI} **Full Master Resolution:** Automatically expands shortened \`pin.it\` redirects and upgrades 736x/564x preview thumbnails to uncompressed master quality (/originals/).\n` +
                    `> ${BULLET_EMOJI} **Video & GIF Extraction:** Automatically extracts full MP4 videos (v.pinimg.com) and animated assets.\n` +
                    `> ${BULLET_EMOJI} **1-Click Download Button:** Attaches an instant direct button to download the media asset directly to your device.\n` +
                    `> ${BULLET_EMOJI} **Universal Cross-Bot Media Integration:** Any command with an image prompt or button (\`${prefix}welcome\`, \`${prefix}leave\`, \`${prefix}ticketpanel\`, \`${prefix}announce\`, \`${prefix}aiannounce\`, \`${prefix}autoreply\`, and Studio) accepts direct Pinterest links (\`pin.it\` or \`pinterest.com\`) and Athena will automatically extract and resolve the raw high-resolution media!\n\n` +
                    `> -# **__Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}pinterest <link>\` - Download media from Pinterest link.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}pin <link>\` - Short alias for quick downloads.\n` +
                    `> ${BULLET_EMOJI} Reply to any Pinterest link with \`${prefix}pin\` to download it instantly.`;
              } else if (targetCmd.name === "welcome" || targetCmd.name === "leave") {
                  descContent = `Interactive visual builder for join greetings and departures featuring borderless CV2 embeds, dynamic placeholders, and full media pipeline.\n\n` +
                    `> -# **__Media & Universal Pinterest Support:__**\n` +
                    `> ${BULLET_EMOJI} **Direct Pinterest Links:** Paste any Pinterest link (\`pin.it\` or \`pinterest.com/pin/...\`) into Image, Thumbnail, Author Icon, or Footer Icon modals — Athena automatically extracts the uncompressed master resolution media.\n` +
                    `> ${BULLET_EMOJI} **MP4-to-GIF Conversion:** Video links are automatically converted into animated looping Discord GIFs.\n` +
                    `> ${BULLET_EMOJI} **Dynamic Variables:** Full support for \`{membercount}\`, \`{ordinal}\`, \`{user}\`, \`{avatar}\`, \`{server}\`, and 15+ guild metadata tokens.\n\n` +
                    `> -# **__Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}${targetCmd.name}\` - Open the interactive visual configuration dashboard.`;
              } else if (targetCmd.name === "ticket" || targetCmd.name === "tickets" || targetCmd.name === "newticket") {
                  descContent = `Full-featured support ticket system featuring dual text & voice channel provisioning, automated forensic transcript exports, and AI triage.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Dual Text & Voice Channel Provisioning:__**\n` +
                    `> ${BULLET_EMOJI} **Paired Dual Rooms:** Every opened ticket automatically generates both a private text channel (\`ticket-XXXX\`) AND an associated private voice channel (\`Ticket XXXX VC\`).\n` +
                    `> ${BULLET_EMOJI} **Synchronized Access:** Permissions are isolated strictly to the member and support staff across both text and voice.\n\n` +
                    `> -# **__Forensic Transcript Auto-Export Engine:__**\n` +
                    `> ${BULLET_EMOJI} **Pre-Deletion Message Extraction:** Extracts full chat history (up to 1,000 messages) into interactive HTML transcripts and UTF-8 TXT files.\n` +
                    `> ${BULLET_EMOJI} **Multi-Party Dispatch:** Automatically sent to Server Owner DMs, Assigned Staff DMs, Closer DMs, Member DMs, and the dedicated log channel.\n` +
                    `> ${BULLET_EMOJI} **Staff Pulse Quota Credit:** Resolving tickets automatically awards credit in Staff Pulse telemetry.\n\n` +
                    `> -# **__Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}ticket setup <#cat> <@staffRole> [ai_on]\` — Deploy basic ticket panel.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}ticket log <#channel>\` — Set automatic transcript archive channel.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}ticket export\` — Export live HTML/TXT transcript without closing.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}ticket claim\` — Claim active ticket (awards Staff Pulse quota).\n` +
                    `> ${BULLET_EMOJI} \`${prefix}ticket lock | unlock\` — Lock/unlock member messaging in ticket.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}ticket add @user | remove @user\` — Grant or revoke member access.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}close\` — Resolve ticket, auto-export transcripts & delete channels.`;
              } else if (targetCmd.name === "close" || targetCmd.name === "ticketclose" || targetCmd.name === "resolve") {
                  descContent = `Resolves and terminates an active support ticket, auto-exporting conversation transcripts before channel deletion.\n\n` +
                    `> -# **__Transcript Auto-Export Engine:__**\n` +
                    `> ${BULLET_EMOJI} **Interactive HTML Transcript:** Searchable conversation stream with avatars, markdown, and attachments.\n` +
                    `> ${BULLET_EMOJI} **Plaintext UTF-8 Log:** Chronological archive with exact ISO timestamps and author IDs.\n` +
                    `> ${BULLET_EMOJI} **Multi-Party Recipients:** Dispatches copies directly to Server Owner, Assigned Staff, Closer, and Member.\n` +
                    `> ${BULLET_EMOJI} **Dedicated Archive:** Dispatches to the configured transcript log channel.\n` +
                    `> ${BULLET_EMOJI} **Dual Channel Cleanup:** Deletes both the text channel and associated voice channel.\n\n` +
                    `> -# **__Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}close\` — Close and archive the current ticket.`;
              } else if (targetCmd.name === "ticketpanel") {
                  descContent = `Interactive visual ticket panel deployment dashboard with AI triage, dual voice rooms, and custom media integration.\n\n` +
                    `> -# **__Features & Architecture:__**\n` +
                    `> ${BULLET_EMOJI} **Dual Text & Voice Channel Architecture:** Automatically provisions paired text and voice channels per ticket.\n` +
                    `> ${BULLET_EMOJI} **Universal Pinterest Support:** Panel banner and thumbnail inputs support direct Pinterest links (\`pin.it\` & \`pinterest.com\`) with automatic uncompressed extraction.\n` +
                    `> ${BULLET_EMOJI} **Smart AI Triage:** Classifies incoming inquiries into urgency tiers with staff executive summaries.\n` +
                    `> ${BULLET_EMOJI} **Interactive Customization:** Buttons, dropdown reasons, target channels, transcript archive channels, and closing roles.\n\n` +
                    `> -# **__Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}ticketpanel\` - Open the interactive panel manager.`;
              } else if (targetCmd.name === "csay") {
                  descContent = `Send your exact text (multi-line markdown + optional image) inside a clean borderless **Components V2 container**—no forced heading, divider, or footer.\n\n` +
                    `> -# **__Features:__**\n` +
                    `> ${BULLET_EMOJI} **Pure Container Output:** Preserves real newlines & \`\\n\` escapes and auto-chunks messages past 3,900 chars.\n` +
                    `> ${BULLET_EMOJI} **Safe Image Uploads:** Re-uploads attached images before deleting your trigger message.\n` +
                    `> ${BULLET_EMOJI} **Remote Guard:** Cross-server channel IDs are restricted to the **Bot Owner**.\n\n` +
                    `> -# **__Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}csay [#channel | id] <message>\` / \`/csay message:<text> [channel] [image]\`\n` +
                    `> ${BULLET_EMOJI} **Aliases:** \`${prefix}sayc\`, \`${prefix}saycv2\`, \`${prefix}cv2say\`, \`${prefix}containersay\` • **Perms:** \`Manage Messages\`.`;
              } else if (targetCmd.name === "announce" || targetCmd.name === "aiannounce") {
                  descContent = targetCmd.name === "announce"
                    ? `Interactive announcement builder to craft, preview, publish, and **live-edit published announcements anytime**.\n\n` +
                      `> -# **__Features & Live Editing:__**\n` +
                      `> ${BULLET_EMOJI} **Edit Published Anytime:** Click **Edit Published** on the published card (persists across restarts), pick from recent announcements inside \`${prefix}announce\`, or run \`${prefix}announce edit <messageLink | messageId | #channel messageId>\` (works on older Athena announcements too!).\n` +
                      `> ${BULLET_EMOJI} **Universal Pinterest Support:** Banners and thumbnails support direct Pinterest links (\`pin.it\` & \`pinterest.com\`) with automatic master extraction.\n` +
                      `> ${BULLET_EMOJI} **Live Ephemeral Preview:** Test-render before publishing or saving edits in place.\n\n` +
                      `> -# **__Usage Syntax:__**\n` +
                      `> ${BULLET_EMOJI} \`${prefix}announce\` / \`/announce\` - Launch interactive builder & published picker.\n` +
                      `> ${BULLET_EMOJI} \`${prefix}announce edit <messageLink | messageId | #channel messageId>\` / \`/announce edit:<target>\` - Live-edit any published announcement.\n` +
                      `> ${BULLET_EMOJI} **Permissions:** \`Manage Messages\` or Extra Owner+.`
                    : `Interactive AI announcement studio to craft, format, preview, and dispatch server broadcasts.\n\n` +
                      `> -# **__Features & Media Support:__**\n` +
                      `> ${BULLET_EMOJI} **Universal Pinterest Support:** Announcement banners and images support direct Pinterest links (\`pin.it\` & \`pinterest.com\`) with automatic master extraction.\n` +
                      `> ${BULLET_EMOJI} **AI Polish & Formatting:** Converts rough notes into beautifully formatted broadcasts with custom emojis.\n` +
                      `> ${BULLET_EMOJI} **Live Ephemeral Preview:** Preview your broadcast before sending it to the target channel.\n\n` +
                      `> -# **__Usage Syntax:__**\n` +
                      `> ${BULLET_EMOJI} \`${prefix}aiannounce [prompt] [#channel]\` - Launch AI announcement studio.`;
              } else if (targetCmd.name === "learn" || targetCmd.name === "lambda") {
                  descContent = `Autonomous Self-Learning, Lambda AI Threat Autopsy & Defense Flaw Diagnostics engine.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Zero Security Disruption Guarantee:__**\n` +
                    `> ${BULLET_EMOJI} **Deterministic Anti-Nuke Stays 100% Armed:** Enabling Learn mode NEVER stops, pauses, or weakens server security. All 34 antinuke tripwires (mass channel, role, ban, kick, timeout, onboarding, webhook, vanity, invite, soundboard, bot defense) remain armed at maximum sub-millisecond velocity.\n` +
                    `> ${BULLET_EMOJI} **Parallel Intelligence Layer:** Autonomous Learning operates strictly in parallel to observe attack velocity, fingerprint hostile bot tokens, and diagnose defensive friction without adding lag.\n\n` +
                    `> -# **__Autonomous Bot Self-Learning & Neural Autopsy:__**\n` +
                    `> ${BULLET_EMOJI} **Rogue Bot Threat Profiling:** Automatically indexes destructive bot attacks, velocity spikes, and token compromise signatures into SQLite.\n` +
                    `> ${BULLET_EMOJI} **Autonomous Defense Flaw Diagnosis:** If antinuke fails or is blocked from eliminating a hostile actor or rolling back damage, Athena autonomously analyzes the exact architectural flaw (Discord Role Hierarchy Inversion, Missing Core Permissions, Server Owner Immunity) and formulates step-by-step remediation fixes!\n` +
                    `> ${BULLET_EMOJI} **Lambda AI Incident Autopsy:** Powered by Google Gemini 3.8 Flash Neural Pipeline to dissect attack vectors and generate professional forensic reports.\n\n` +
                    `> -# **__Rate Limit & Emergency Resilience:__**\n` +
                    `> ${BULLET_EMOJI} **Discord Rate Limits (429):** Identifies API congestion and shifts restoration into background ring buffers.\n` +
                    `> ${BULLET_EMOJI} **Emergency Dispatch:** Automatically sends high-priority flaw alerts to the security log channel and DMs the Server Owner with the exact flaw reason and step-by-step fix.\n\n` +
                    `> -# **__Subcommands & Directives:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}learn status\` (or \`${prefix}lambda\`) — Interactive Component V2 learning & flaw dashboard.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}learn help\` (or \`${prefix}lambda help\`) — Interactive Component V2 commands & architecture guidance.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}learn flaws\` — View historical defense block failures, root causes, and fixes.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}learn fix\` — Live server hierarchy & permission audit with immediate step-by-step fixes.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}learn analyze [id]\` — Deep Lambda Neural AI forensic breakdown of any threat signature.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}learn on / off\` — Toggle continuous autonomous self-learning.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}learn baseline\` — Audit staff accounts, elevated roles & webhooks to establish normal baselines.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}learn signatures\` — Display captured rogue bot fingerprints and velocity patterns.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}learn clear\` — Reset captured signature history.`;
              } else if (targetCmd.name === "dm" || targetCmd.name === "dms") {
                  descContent = `Server-wide toggle for Athena direct message (DM) ping & mention notifications.\n\n` +
                    `> -# **__Features & Controls:__**\n` +
                    `> ${BULLET_EMOJI} **Stop Mention DM Spam:** Turn off automated direct messages Athena sends whenever members are tagged or mentioned across server channels.\n` +
                    `> ${BULLET_EMOJI} **Keep Moderation Intact:** Official moderation notices (warns, timeouts, kicks, bans) and security strikes remain active and protected.\n` +
                    `> ${BULLET_EMOJI} **Interactive Dashboard:** Use \`${prefix}dm\` to view live status with a 1-click toggle button.\n\n` +
                    `> -# **__Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}dm off\` — Disable tag/mention DM notifications across this server.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}dm on\` — Re-enable tag/mention DM notifications across this server.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}dm status\` (or \`${prefix}dm\`) — Open the interactive status panel.`;
              } else if (targetCmd.name === "voicerole") {
                  descContent = `Automatically assigns a designated role to members the instant they connect to ANY voice channel, and strips it when they disconnect.\n\n` +
                    `> -# **__Universal Scope:__**\n` +
                    `> ${BULLET_EMOJI} Enforces role assignment & revocation for **ALL** entities: Server Owner, Bot Owner, Extra Owners, standard members, and integration bots.\n` +
                    `> ${BULLET_EMOJI} Real-time live synchronization: instantly grants role to everyone sitting in VCs when configured, and instantly cleans up when disabled or when members leave.\n\n` +
                    `> -# **__Subcommands & Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}voicerole\` - Open the interactive Components V2 Control Panel.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}voicerole <@role / ID / Name>\` - Bind a specific voice role.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}voicerole disable\` - Disable system & strip role from all active members.\n` +
                    `> ${BULLET_EMOJI} \`/voicerole [role] [disable]\` - Slash command equivalent.`;
              } else if (targetCmd.name === "raidmode") {
                  descContent = `Unified Server Raid Defense Matrix providing manual lockdown control and automated join-velocity burst detection.\n\n` +
                    `> -# **__Subcommands & Directives:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}raidmode\` - Displays the live Server Raid Defense Matrix dashboard.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}raidmode on\` - Immediately locks down server, elevates verification to VERY HIGH (Phone Required), and auto-quarantines incoming accounts.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}raidmode off\` - Disengages lockdown, restores baseline verification level, and mass-releases quarantined members.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}raidmode auto on\` - Arms automated join-velocity burst detection.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}raidmode auto off\` - Disarms automated join-velocity burst detection.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}raidmode auto threshold <number>\` - Configures how many joins trigger the auto-shield (default: 8).\n` +
                    `> ${BULLET_EMOJI} \`${prefix}raidmode auto window <seconds>\` - Configures time window in seconds (default: 5s).`;
              } else if (targetCmd.name === "weather" || targetCmd.name === "wtr") {
                  descContent = `Live global weather reconnaissance with generated satellite world map projection and 3-day forecast.\n\n` +
                    `> -# **__Features & Projection Engine:__**\n` +
                    `> ${BULLET_EMOJI} **Universal Location Support:** Works for any location globally — city names, countries, coordinates, or Google Maps links.\n` +
                    `> ${BULLET_EMOJI} **Google Maps Link Support:** Paste any Google Maps URL (\`https://maps.google.com/...\` or \`https://maps.app.goo.gl/...\`) and Athena will automatically extract and pinpoint the exact coordinates.\n` +
                    `> ${BULLET_EMOJI} **Generated World Map:** Renders an Equirectangular satellite world map on Canvas with locked radar crosshairs, target beacon, and telemetry.\n` +
                    `> ${BULLET_EMOJI} **Atmospheric Telemetry:** Current temperature (°C and °F), feels-like index, humidity, wind velocity and direction, UV index, pressure, and visibility.\n` +
                    `> ${BULLET_EMOJI} **3-Day Meteorological Forecast:** Max/min temperatures and daily condition summaries.\n` +
                    `> ${BULLET_EMOJI} **Solar & Lunar Telemetry:** Sunrise, sunset, and moon phase illumination.\n\n` +
                    `> -# **__All Aliases & Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}weather <city>\` / \`${prefix}wtr <city>\` - Quick weather search (e.g. \`${prefix}wtr London\`, \`${prefix}wtr Tokyo\`).\n` +
                    `> ${BULLET_EMOJI} \`${prefix}climate <city>\` / \`${prefix}forecast <city>\` - Detailed regional meteorological forecast.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}temp <city>\` / \`${prefix}temperature <city>\` - Temperature and atmospheric condition lookup.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}wtr <coordinates>\` - Coordinate search (e.g. \`${prefix}wtr 13.0827, 80.2707\`).\n` +
                    `> ${BULLET_EMOJI} \`${prefix}wtr <google_maps_url>\` - Extract weather directly from any Google Maps link.\n` +
                    `> ${BULLET_EMOJI} \`/weather [location]\` - Slash command equivalent.`;
              } else if (targetCmd.name === "image" || targetCmd.name === "pic") {
                  descContent = `Real-time web image search retrieving actual high-resolution pictures from the internet.\n\n` +
                    `> -# **__Features & Intelligence:__**\n` +
                    `> ${BULLET_EMOJI} **Real Web Pictures:** Queries live net search engines to retrieve actual authentic pictures matching any topic (e.g. \`cat\`, \`worldmap\`, \`fog\`, \`mist\`, \`car\`, \`cm of tn\`, \`biden\`).\n` +
                    `> ${BULLET_EMOJI} **Multi-Page 70+ Pool & Fresh Batches:** Concurrently pools dozens of high-res pictures per search with automatic unblocked resolution.\n` +
                    `> ${BULLET_EMOJI} **Interactive Pagination:** Browse results with \`◀ Previous\` and \`Next ▶\` buttons directly inside Discord.\n` +
                    `> ${BULLET_EMOJI} **Random Shuffle Button:** Click \`[Random]\` to discover unexpected high-res pictures.\n` +
                    `> ${BULLET_EMOJI} **1-Click Fresh Batch Button:** Click \`[Fresh Batch]\` to fetch brand new pictures on demand.\n` +
                    `> ${BULLET_EMOJI} **Direct Source Link:** 1-click button to view the original full-resolution image on the hosting website.\n` +
                    `> ${BULLET_EMOJI} **Fail-Safe Session Recovery:** Sessions never expire; Athena seamlessly re-queries in the background.\n` +
                    `> ${BULLET_EMOJI} **Conversational AI Integration:** You can also ask Athena in chat (e.g. \`@Athena picture of cat\` or \`${prefix}ask give me a picture of biden\`) and Athena will automatically fetch and provide the picture.\n\n` +
                    `> -# **__All Aliases & Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}image <query>\` - Primary image search directive.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}pic <query>\` - Short quick-alias (e.g. \`${prefix}pic cat\`, \`${prefix}pic car\`).\n` +
                    `> ${BULLET_EMOJI} \`${prefix}img <query>\` / \`${prefix}photo <query>\` - Visual media search aliases.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}picture <query>\` / \`${prefix}searchimg <query>\` - Descriptive net lookup aliases.\n` +
                    `> ${BULLET_EMOJI} \`/image [query]\` - Slash command equivalent.`;
              } else if (targetCmd.name === "gif" || targetCmd.name === "findgif" || targetCmd.name === "klipy" || targetCmd.name === "tenor") {
                  descContent = `Federated animated GIF search engine delivering high-resolution GIFs inside an accent borderless Components V2 container.\n\n` +
                    `> -# **__Features & Intelligence:__**\n` +
                    `> ${BULLET_EMOJI} **Multi-Route GIF Federation:** Queries KLIPY, Tenor, Giphy, OtakuGifs, and Nekos Best to discover authentic looping GIFs for any action, expression, meme, or keyword.\n` +
                    `> ${BULLET_EMOJI} **Accent Borderless CV2 Container:** Formatted inside a dark rounded Discord Components V2 container with media gallery and full query metadata.\n` +
                    `> ${BULLET_EMOJI} **Interactive Navigation Controls:** Browse results seamlessly with \`Prev\`, \`Next\`, and \`Random\` buttons.\n` +
                    `> ${BULLET_EMOJI} **Fresh Batch Button:** Click \`[Fresh Batch]\` to retrieve brand new GIFs dynamically.\n` +
                    `> ${BULLET_EMOJI} **Direct Link Button:** Instant 1-click button to view the original GIF URL directly.\n\n` +
                    `> -# **__All Aliases & Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}gif <need>\` - Primary GIF search directive (e.g. \`${prefix}gif cat dancing\`, \`${prefix}gif anime hug\`).\n` +
                    `> ${BULLET_EMOJI} \`${prefix}findgif <query>\` / \`${prefix}searchgif <query>\` - Explicit discovery aliases.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}gifs <query>\` / \`${prefix}tenor <query>\` / \`${prefix}klipy <query>\` - Provider-direct search aliases.\n` +
                    `> ${BULLET_EMOJI} \`/gif [query]\` - Slash command equivalent.`;
              } else if (targetCmd.name === "stock" || targetCmd.name === "market") {
                  descContent = `Universal real-time stock, ETF, and cryptocurrency telemetry engine with terminal-grade Canvas charts, autonomous self-learning database, and market intelligence.\n\n` +
                    `> -# **__Features & Telemetry Pipeline:__**\n` +
                    `> ${BULLET_EMOJI} **Global Market Pulse Dashboard:** Run without arguments (\`${prefix}stock\` or \`${prefix}market\`) to generate a master 6-index overview (S&P 500, NASDAQ, Dow Jones, NIFTY 50, Bitcoin, Ethereum) plus mega-caps ticker tape.\n` +
                    `> ${BULLET_EMOJI} **Individual Stock Telemetry Card:** Run with any ticker or company name (\`${prefix}stock NVDA\`, \`${prefix}stock TCS\`, \`${prefix}stock ZOMATO\`, \`${prefix}stock BTC\`) to generate a custom Canvas chart with smooth Bezier price curve, day range slider, 52-week range slider, volume, and sentiment gauge.\n` +
                    `> ${BULLET_EMOJI} **Universal Global Market Resolution:** Resolves any publicly traded asset worldwide without forcing exchange extensions (Indian NSE/BSE like TCS, RELIANCE, INFY, TATAMOTORS, SBIN, SWIGGY; US tech titans NVDA, AAPL, TSLA; crypto BTC, ETH, SOL; commodities GOLD, CRUDE; and global indices).\n` +
                    `> ${BULLET_EMOJI} **Autonomous Self-Learning & Auto-Updating Registry:** Automatically detects, indexes, and edits any new stock, recent IPO, or corporate ticker renaming (e.g. Zomato -> ETERNAL.NS, Tata Motors -> TMCV.NS, FB -> META) and permanently caches it in SQLite.\n` +
                    `> ${BULLET_EMOJI} **Dynamic Multi-Currency Auto-Formatting:** Dynamically detects and formats quotes with appropriate currency symbols (₹ for INR, $ for USD, € for EUR, £ for GBP, ¥ for JPY).\n` +
                    `> ${BULLET_EMOJI} **Interactive Components V2 Controls:** 1-click buttons to browse Symbols Directory, refresh quotes, run instant AI deep-dive breakdowns, and read financial news.\n\n` +
                    `> -# **__All Aliases & Directives:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}stock [symbol]\` - Primary stock command.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}market\` / \`${prefix}stocks\` / \`${prefix}stockmarket\` - Global market overview shortcuts.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}ticker <symbol>\` / \`${prefix}share <symbol>\` / \`${prefix}shares <symbol>\` - Direct ticker lookup.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}symbols [query]\` - Universal symbol directory & search.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}stockai <query>\` - Ask Athena AI for detailed financial and earnings analysis.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}movers\` - Real-time market gainers and decliners.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}crypto [coin]\` - Dedicated cryptocurrency asset telemetry.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}stocknews [symbol]\` - Recent headlines and financial catalysts.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}stockchannel <set|disable|status|test>\` - Configure daily automated market upload channel.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **Risk Notice:** Athena can make mistakes. Market data may be delayed or estimated. Not financial advice. Always double check live data before investing.`;
              } else if (targetCmd.name === "stockai" || targetCmd.name === "stockexplain") {
                  descContent = `AI-powered quantitative financial analyst providing in-depth market explanations, earnings breakdowns, and valuation concepts.\n\n` +
                    `> -# **__Capabilities:__**\n` +
                    `> ${BULLET_EMOJI} Injects live exchange prices and recent press headlines into query context.\n` +
                    `> ${BULLET_EMOJI} Dissects macroeconomic trends, Federal Reserve rate decisions, technical levels, and earnings drivers.\n` +
                    `> ${BULLET_EMOJI} Formats all responses in sleek grey markdown with clear bold-underlined headers.\n\n` +
                    `> -# **__Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}stockai why did tech drop today?\`\n` +
                    `> ${BULLET_EMOJI} \`${prefix}stockai explain NVDA valuation\`\n` +
                    `> ${BULLET_EMOJI} \`${prefix}stockexplain TSLA\`\n\n` +
                    `> -# <a:uptime:1552608831060844575> **Risk Notice:** Athena can make mistakes. AI insights are for educational purposes only. Not financial advice. Always double check data.`;
              } else if (targetCmd.name === "stockchannel") {
                  descContent = `Configures an automated channel for daily stock market intelligence briefings and high-resolution Canvas image uploads.\n\n` +
                    `> -# **__Automated Dispatch System:__**\n` +
                    `> ${BULLET_EMOJI} Automatically posts every morning at **09:30 AM EST (14:30 UTC)** coinciding with US Market Open.\n` +
                    `> ${BULLET_EMOJI} Generates and attaches the high-resolution World Market Pulse dashboard image.\n` +
                    `> ${BULLET_EMOJI} Strictly tracks and fetches channels via database Snowflake ID.\n\n` +
                    `> -# **__Directives:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}stockchannel set <#channel>\` - Bind broadcast channel.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}stockchannel disable\` - Turn off automated daily upload.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}stockchannel test\` - Immediately post today's briefing to verify.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}stockchannel status\` - View current configuration.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **Risk Notice:** Athena can make mistakes. Market data may be delayed or estimated. Not financial advice. Always double check live data.`;
              } else if (targetCmd.name === "movers") {
                  descContent = `Real-time market volatility and momentum scanner across mega-cap equities and major cryptocurrencies.\n\n` +
                    `> -# **__Features & Intelligence:__**\n` +
                    `> ${BULLET_EMOJI} **Top Gainers:** Identifies the strongest positive price velocity across global equities and crypto.\n` +
                    `> ${BULLET_EMOJI} **Top Decliners:** Highlights major downward volatility and market pullbacks.\n` +
                    `> ${BULLET_EMOJI} **Supporting Ecosystem:** Seamless integration with \`${prefix}stock <symbol>\`, \`${prefix}market\`, and \`${prefix}stockai <query>\`.\n\n` +
                    `> -# **__All Aliases & Directives:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}movers\` - Full market gainers & decliners breakdown.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}topmovers\` / \`${prefix}gainers\` / \`${prefix}losers\` / \`${prefix}marketmovers\` - Direct aliases.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **Risk Notice:** Athena can make mistakes. Market data may be delayed or estimated. Not financial advice. Always double check live data.`;
              } else if (targetCmd.name === "crypto") {
                  descContent = `Dedicated cryptocurrency market telemetry and Canvas price action charts.\n\n` +
                    `> -# **__Features & Visual Telemetry:__**\n` +
                    `> ${BULLET_EMOJI} **Widescreen Canvas Charts:** Generates high-resolution price action curves with 24h range, 52-week range, volume, and sentiment gauge.\n` +
                    `> ${BULLET_EMOJI} **Universal Coin Support:** Supports Bitcoin (\`BTC\`), Ethereum (\`ETH\`), Solana (\`SOL\`), Dogecoin (\`DOGE\`), XRP, and 100+ crypto assets.\n` +
                    `> ${BULLET_EMOJI} **Default Asset:** Running \`${prefix}crypto\` without arguments defaults to Bitcoin (BTC-USD).\n\n` +
                    `> -# **__All Aliases & Directives:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}crypto [coin]\` - e.g. \`${prefix}crypto BTC\`, \`${prefix}crypto ETH\`, \`${prefix}crypto SOL\`\n` +
                    `> ${BULLET_EMOJI} \`${prefix}btc\` / \`${prefix}eth\` / \`${prefix}coin <symbol>\` - Quick crypto shortcuts.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **Risk Notice:** Athena can make mistakes. Crypto markets are highly volatile. Not financial advice. Always double check live data.`;
              } else if (targetCmd.name === "stocknews") {
                  descContent = `Real-time financial press wiretap aggregating breaking news and market catalysts.\n\n` +
                    `> -# **__Features & Syndicate:__**\n` +
                    `> ${BULLET_EMOJI} **Direct Publisher Links:** Real-time articles with direct links to verified financial press (Yahoo Finance, Bloomberg, Reuters, Motley Fool, MarketWatch).\n` +
                    `> ${BULLET_EMOJI} **Targeted Ticker News:** Query news for any specific stock (\`${prefix}stocknews NVDA\`, \`${prefix}stocknews TSLA\`) or general market (\`${prefix}stocknews\`).\n` +
                    `> ${BULLET_EMOJI} **Relative Timestamps:** Displays when articles were published (<t:...:R>).\n\n` +
                    `> -# **__All Aliases & Directives:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}stocknews [symbol]\` - Primary news wiretap.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}marketnews\` / \`${prefix}financenews\` - General market news aliases.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **Risk Notice:** Athena can make mistakes. Market news is for informational purposes only. Always double check live data.`;
              } else if (targetCmd.name === "symbols" || targetCmd.name === "symbollist" || targetCmd.name === "tickers") {
                  descContent = `Universal symbol directory, autonomous self-learning ticker registry, and real-time search covering every publicly traded asset worldwide.\n\n` +
                    `> -# **__Primary & Aliases:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}symbols\`, \`${prefix}symbollist\`, \`${prefix}tickers\`, \`${prefix}tickerlist\`, \`${prefix}stocksymbols\`, \`${prefix}marketlist\`, \`${prefix}symlist\`, \`/symbols [query]\`.\n\n` +
                    `> -# **__Interactive Categorized Directory:__**\n` +
                    `> ${BULLET_EMOJI} **Overview Directory:** Master cross-asset directory of top world equities, tech giants, crypto assets, and benchmark indices.\n` +
                    `> ${BULLET_EMOJI} **Trending & Newly Discovered Tickers:** Real-time newly listed IPOs, active movers, and ticker migrations auto-discovered and indexed in SQLite.\n` +
                    `> ${BULLET_EMOJI} **India (NSE / BSE):** Benchmark indices (\`NIFTY\`, \`SENSEX\`, \`BANKNIFTY\`) and heavyweights (\`TCS\`, \`RELIANCE\`, \`INFY\`, \`TATAMOTORS\`, \`SBIN\`, \`ETERNAL\` [Zomato], \`SWIGGY\`, \`HYUNDAI\`).\n` +
                    `> ${BULLET_EMOJI} **US Tech & AI Titans:** Mega-caps and semiconductor giants (\`NVDA\`, \`AAPL\`, \`MSFT\`, \`GOOGL\`, \`AMZN\`, \`META\`, \`TSLA\`, \`AMD\`, \`PLTR\`).\n` +
                    `> ${BULLET_EMOJI} **Cryptocurrencies:** Major digital blockchain assets (\`BTC\`, \`ETH\`, \`SOL\`, \`BNB\`, \`XRP\`, \`DOGE\`, \`ADA\`, \`AVAX\`, \`LINK\`, \`SUI\`).\n` +
                    `> ${BULLET_EMOJI} **Macro & Commodities:** Raw materials, international market indices & forex (\`GOLD\`, \`SILVER\`, \`CRUDE\`, \`NATGAS\`, \`NIKKEI\`, \`FTSE\`, \`DAX\`, \`USDINR\`, \`EURUSD\`).\n\n` +
                    `> -# **__Dynamic Search & Telemetry Commands:__**\n` +
                    `> ${BULLET_EMOJI} **Real-Time Live Search:** Run \`${prefix}symbols <query>\` or \`${prefix}symbols search <query>\` to instantly search global exchanges (e.g. \`${prefix}symbols Tata\`, \`${prefix}symbols Adani\`, \`${prefix}symbols Palantir\`, \`${prefix}symbols Zomato\`).\n` +
                    `> ${BULLET_EMOJI} **Autonomous Background Sync:** Automatically queries and syncs trending tickers across Indian and US exchanges every 2 hours.\n` +
                    `> ${BULLET_EMOJI} **1-Click Interactive Category Switcher:** Switch between Overview, Trending & New, India, US Tech, Crypto, and Macro categories via interactive buttons.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **Risk Notice:** Athena can make mistakes. Market data is for informational purposes only. Not financial advice. Always double check live data.`;
              } else if (targetCmd.name === "nifty" || targetCmd.name === "banknifty" || targetCmd.name === "sensex" || targetCmd.name === "niftyit" || targetCmd.name === "indiavix") {
                  descContent = `Real-time Indian Benchmark Indices & Dalal Street telemetry engine with terminal-grade Canvas charts, Classic Pivot points (P, R1, S1), and interactive sector switches.\n\n` +
                    `> -# **__Primary & Dedicated Sector Commands:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}nifty [50|bank|sensex|it|vix]\` - Primary Indian market benchmark terminal (defaults to NIFTY 50).\n` +
                    `> ${BULLET_EMOJI} \`${prefix}banknifty\` (\`${prefix}niftybank\`, \`${prefix}bnifty\`) - Dedicated Bank Nifty index telemetry & banking sector health.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}sensex\` (\`${prefix}bse\`, \`${prefix}bsesensex\`) - Dedicated Bombay Stock Exchange Dalal Street 30 benchmark.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}niftyit\` (\`${prefix}itnifty\`, \`${prefix}cnxit\`) - Dedicated Nifty IT index & tech exporter telemetry.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}indiavix\` (\`${prefix}vixindia\`, \`${prefix}vix\`) - Dedicated India Volatility Index (Fear & Greed gauge).\n\n` +
                    `> -# **__Canvas Cards & Analytical Telemetry:__**\n` +
                    `> ${BULLET_EMOJI} **Custom Index Badges & Logos:** Official badges (\`N50\`, \`BNK\`, \`BSE\`, \`IT\`, \`VIX\`) and official NSE / BSE branding.\n` +
                    `> ${BULLET_EMOJI} **Classic Pivot Points Calculation:** Live mathematical Intraday Pivot Points (\`P\`, \`R1\`, \`S1\`) derived from High, Low, and Close.\n` +
                    `> ${BULLET_EMOJI} **Live Operational Market Hours Detector:** Pre-Market (09:00 - 09:15 IST), Regular Trading (09:15 - 15:30 IST), Post-Market (15:40 - 16:00 IST), and Off-Market/Weekend countdowns.\n` +
                    `> ${BULLET_EMOJI} **Interactive 1-Click Buttons:** Switch between Nifty 50, Bank Nifty, Sensex, Nifty IT, and India VIX instantly.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **Risk Notice:** Athena can make mistakes. Index market data is for informational purposes only. Not financial advice.`;
              } else if (targetCmd.name === "health" || targetCmd.name === "audit") {
                  descContent = `Runs a real-time security diagnostics and hierarchy health assessment on the server.\n\n` +
                    `> -# **__Diagnostics Evaluated:__**\n` +
                    `> ${BULLET_EMOJI} **Hierarchy Health:** Bot highest role position vs all other roles; alerts if any roles above Athena have dangerous permissions.\n` +
                    `> ${BULLET_EMOJI} **Core Permissions:** Validates all 8 critical bot permissions (Admin, Manage Server, Manage Roles, Manage Channels, Ban, Kick, View Audit Log, Manage Webhooks).\n` +
                    `> ${BULLET_EMOJI} **Defense Modules:** Reports master antinuke status, security state, raid mode, and auto-shield.\n` +
                    `> ${BULLET_EMOJI} **Snapshot Integrity:** Reports ground-truth mapped channels, roles, and snapshot freshness.\n` +
                    `> ${BULLET_EMOJI} **Persistence Roles:** Validates Athena Unbypassable and Athena Firewall.\n` +
                    `> ${BULLET_EMOJI} **Audit Socket Latency:** Tests raw TLS undici keep-alive round-trip socket latency to Discord API.`;
              } else if (targetCmd.name === "security" || targetCmd.name === "antinuke") {
                  descContent = `Master unbypassable security deployment, real-time threat neutralization, and incident telemetry engine.\n\n` +
                    `> -# **__Core Antinuke Upgrades:__**\n` +
                    `> ${BULLET_EMOJI} **API Rate Limit Priority:** 100% of Discord REST rate limits are strictly reserved for hostile elimination (single-shot \`rawBan\` via warm 12-socket raw TLS pool — zero role-strip delay). Zero restorations run during an active attack.\n` +
                    `> ${BULLET_EMOJI} **Multi-Account Burst Auto-Lockdown:** 2-second global sliding window across all accounts. If coordinated bots trigger destructive acts, Athena instantly initiates emergency lockdown.\n` +
                    `> ${BULLET_EMOJI} **Cascade Bot Inviter Punishment:** Automatically bans unauthorized inviters of rogue bots; any owner-added unwhitelisted bot stays at zero immunity.\n` +
                    `> ${BULLET_EMOJI} **Role Member Restoration:** Infrastructure snapshots back up member role assignments; restored roles automatically re-assign members in parallel.\n` +
                    `> ${BULLET_EMOJI} **Strict 3-Tier Queue Ordering:** Damage restoration executes strictly in topological order: Roles FIRST, Categories SECOND, Channels THIRD.\n` +
                    `> ${BULLET_EMOJI} **Vanity URL Tampering Guard:** Instant interception and automatic reclaim via raw TLS if an attacker modifies or steals the server vanity code.\n\n` +
                    `> -# **__Subcommands & Directives:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}security enable all\` - One-click deployment of all 34 antinuke modules, persistence roles, and dashboard.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}security disable all\` - Forcibly disable security system (requires 2FA Gmail authorization).\n` +
                    `> ${BULLET_EMOJI} \`${prefix}security status\` - Real-time active/offline matrix view across all 32 security modules.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}security records\` - Live forensic incident audit stream of neutralized threats, execution speeds, and automatic rollbacks.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}security disable <module>\` - Disable a specific security module.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}security enable <module>\` - Enable a specific security module.`;
              } else if (targetCmd.name === "entry" || targetCmd.name === "gate" || targetCmd.name === "screening" || targetCmd.name === "gatekeeper") {
                  descContent = `Server Join Application, Screening Gatekeeper & Remote DM Review System.\n\n` +
                    `> -# **__Core Gatekeeper Features:__**\n` +
                    `> ${BULLET_EMOJI} **Dedicated Screening Gate:** Blocks unauthorized new joiners with temporary quarantine holding roles until staff approve their application.\n` +
                    `> ${BULLET_EMOJI} **Customizable Questionnaire Modal:** Collects applicant answers using interactive Discord modal dialogs before submitting for review.\n` +
                    `> ${BULLET_EMOJI} **Dual-Channel Architecture:** Separate public application portal and internal staff review channel.\n` +
                    `> ${BULLET_EMOJI} **Dual-Tier Review System:** Designated Extra Owners and the Server Owner review and accept/deny applications within their server. Bot Owners have **Universal Remote DM Review** to accept or deny applicants across ANY server in real time via DM interactive cards.\n\n` +
                    `> -# **__Server Configuration Subcommands (Extra Owners / Server Owner):__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}entry deploy [#channel]\` - Deploys the interactive "Submit Join Application" button panel.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}entry channel <#channel>\` - Sets the public gate channel where new members submit applications.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}entry log <#channel>\` - Sets the internal staff review channel for pending applications.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}entry role <@role>\` - Sets the verified role automatically granted when an applicant is accepted.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}entry holding <@role|none>\` - Sets or clears the temporary quarantine holding role assigned upon joining.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}entry questions\` - Displays or modifies the application questions.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}entry enable\` / \`${prefix}entry disable\` - Toggles the server entry gate on or off.\n\n` +
                    `> -# **__Review & Remote Processing Subcommands:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}entry list [all|<guildId>]\` - Lists pending applications under review.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}entry accept <userId> [guildId] [reason]\` - Accepts applicant, assigns verified role, removes holding role, and notifies member.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}entry deny <userId> [guildId] [reason]\` - Rejects application, notifies user with reason, and removes them from the server.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}entry remote <on|off>\` - *(Bot Owner Only)* Enables/disables live DM review delivery cards across all servers.`;
              } else if (targetCmd.name === "records" || targetCmd.name === "incidents") {
                  descContent = `Real-time security live audit & incident telemetry stream.\n\n` +
                    `> -# **__Features & Telemetry:__**\n` +
                    `> ${BULLET_EMOJI} Displays all intercepted threats in real time with relative timestamps (<t:...:R>).\n` +
                    `> ${BULLET_EMOJI} Shows perpetrator tag, user ID, countermeasure verdict (BAN_APPLIED, ROLES_STRIPPED), and strike latency in ms.\n` +
                    `> ${BULLET_EMOJI} Reports automatic channel/category recreation and permission rollbacks.\n` +
                    `> ${BULLET_EMOJI} Interactive components: Page navigation (Previous / Next), live Refresh, and Clear History.`;
              } else if (targetCmd.name === "autoreply" || targetCmd.name === "ar" || targetCmd.name === "customreply") {
                  descContent = `Interactive server auto-reply manager with accent borderless CV2 embeds, dynamic variables, and media support.\n\n` +
                    `> -# **__Features & Capabilities:__**\n` +
                    `> ${BULLET_EMOJI} **Accent Borderless CV2 Embeds:** Delivers rich responses formatted with server theme colors and clean modern borders.\n` +
                    `> ${BULLET_EMOJI} **Universal Media Support:** Direct support for GIFs and Pinterest links (\`pin.it\` & \`pinterest.com\`) with uncompressed media resolution.\n` +
                    `> ${BULLET_EMOJI} **Dynamic Placeholders:** Supports \`{user}\`, \`{server}\`, \`{count}\`, \`{channel}\`, \`{avatar}\`, and more.\n` +
                    `> ${BULLET_EMOJI} **Clearance Policy:** Strictly restricted to Extra Owners, the Server Owner, or the Bot Owner.\n\n` +
                    `> -# **__Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}ar dashboard\` (or \`${prefix}ar\`) - Opens the interactive Auto-Reply Control Matrix.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}ar add <keyword> <reply>\` - Quickly register an automated keyword reply \`[Extra Owner]\`.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}ar edit <keyword> <reply>\` - Edit an existing auto-reply response \`[Extra Owner]\`.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}ar remove <keyword>\` - Delete a keyword auto-reply \`[Extra Owner]\`.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}ar list\` - List all active auto-replies in the server.`;
              } else if (targetCmd.name === "trigger" || targetCmd.name === "trig") {
                  descContent = `Interactive server trigger word responder dashboard with sleek Components V2 UI, capacity progress bar, and 4 advanced automation modules.\n\n` +
                    `> -# **__Trigger Response Dashboard:__**\n` +
                    `> ${BULLET_EMOJI} **Sleek Progress Bar:** Real-time capacity progress meter visualizing trigger allocation.\n` +
                    `> ${BULLET_EMOJI} **Metrics Tracked:** Server trigger count vs 50-slot capacity, global network auto-responses, and synchronization state.\n\n` +
                    `> -# **__The 4 Advanced Trigger Engines:__**\n` +
                    `> ${BULLET_EMOJI} **Ghost / Auto-Destruct (\`ghost:<sec>\`):** Automatically purges response after N seconds to prevent channel clutter.\n` +
                    `> ${BULLET_EMOJI} **Bounty XP Rewards (\`xp:<amount>\` & \`maxclaims:<limit>\`):** Awards dynamic XP to the first N users who trigger the response.\n` +
                    `> ${BULLET_EMOJI} **Time / Clock Variant (\`time:<morning|day|night|weekend>\`):** Daypart-dependent response matching current server clock.\n` +
                    `> ${BULLET_EMOJI} **Audience & Tier Adaptive (\`audience:<newbie|booster|staff>\`):** Personalizes responses based on user tenure, booster status, or staff tier.\n\n` +
                    `> -# **__Cross-Action Synergy:__**\n` +
                    `> ${BULLET_EMOJI} **Dual-Action Emoji Reaction Synergy (\`reaction:<emoji>\`):** Reacts with custom/unicode emoji on the triggering message while responding.\n` +
                    `> ${BULLET_EMOJI} **Staff Alert Mirroring (\`mirror:<#channel>\`):** Escalates emergency keywords directly to staff channels in real time.\n\n` +
                    `> -# **__Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}trigger\` - Open the interactive Response Matrix Dashboard.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}trigger create <match> | <response>\` - Simple & fast usual setup.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}trigger <match> | <response>\` - Direct shortcut.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}trigger delete <match>\` - Remove trigger \`[Extra Owner]\`.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}trigger list\` - Public list of configured triggers.`;
              } else if (targetCmd.name === "emojis" || targetCmd.name === "animatedemojis" || targetCmd.name === "emojilist") {
                  descContent = `Interactive server emoji explorer, raw ID extractor, file publisher, and copyable asset terminal.\n\n` +
                    `> -# **__Features & Capabilities:__**\n` +
                    `> ${BULLET_EMOJI} **File Upload & Publisher (\`!emjs upload\`):** Upload any \`.exe\`, \`.zip\`, or \`.json\` file using the bot to your designated channel formatted as a sleek Components V2 container card with a note/title above.\n` +
                    `> ${BULLET_EMOJI} **Designated Upload Channel:** Set a default upload channel with \`!emjs upload channel <#channel>\` so files auto-post directly there without mentioning channels.\n` +
                    `> ${BULLET_EMOJI} **2-Minute Interactive Collector:** Run \`!emjs upload\` and the bot will wait up to 2 minutes for your file attachment and optional note/title if not attached initially.\n` +
                    `> ${BULLET_EMOJI} **Batch Emoji Importer (\`!emjs import\`):** Batch import emojis into your server's emoji inventory slots from JSON manifests or ZIP/EXE archives.\n` +
                    `> ${BULLET_EMOJI} **Raw String Extraction:** Formats all animated emojis as \`<a:name:id>\` and static emojis as \`<:name:id>\` for instant copy-pasting.\n` +
                    `> ${BULLET_EMOJI} **Dual View Modes:** Toggle between rich UI preview (with icons & direct CDN download links) and Raw Copy mode (codeblocks with select-all).\n` +
                    `> ${BULLET_EMOJI} **Direct Inspector:** Inspect any emoji by mention (\`<:name:id>\`), ID, or name to reveal source server, high-res download, and creation date.\n` +
                    `> ${BULLET_EMOJI} **Export Tool:** One-click download of all server emojis as a plain \`.txt\` file.\n` +
                    `> ${BULLET_EMOJI} **Clearance Policy:** Strictly reserved for the **Server Owner**, designated **Extra Owners**, and **Bot Owner**.\n\n` +
                    `> -# **__Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}emjs upload [#channel] [title/note]\` - Upload a .exe, .zip, or .json file to the designated channel with a title/note \`[Server Owner / Extra Owner]\`.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}emjs upload channel <#channel>\` - Set or view the designated channel for file uploads \`[Server Owner / Extra Owner]\`.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}emjs import\` - Batch import custom emojis into server emoji slots \`[Server Owner / Extra Owner]\`.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}emojis\` (or \`${prefix}emjs\`) - Open the Animated Emoji Matrix \`[Server Owner]\`.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}emojis static\` - View all static emojis in the server.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}emojis all\` - View all emojis in the server.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}emojis raw\` - Direct copyable codeblock with raw emoji strings.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}emojid <emoji/id/name>\` - Inspect a specific emoji's details and raw ID.`;
              } else if (targetCmd.name === "fileupload" || targetCmd.name === "uploadfile" || targetCmd.name === "file") {
                  descContent = `Upload and publish any file (.exe, .zip, .json, etc.) using the bot to your designated channel inside an accentborderless container with a custom title or note.\n\n` +
                    `> -# **__Features & Capabilities:__**\n` +
                    `> ${BULLET_EMOJI} **Step-by-Step Guided Wizard:** 1) Upload file -> 2) Choose title or note (optional, skip to use file name) -> 3) Choose target channel via \`#channel\` or channel ID.\n` +
                    `> ${BULLET_EMOJI} **Accentborderless Container Card:** Renders each file inside a sleek borderless card featuring the title/note, divider, and native file component.\n` +
                    `> ${BULLET_EMOJI} **Universal File Support:** Upload any file type (.exe, .zip, .json, .rar, .7z, etc.).\n` +
                    `> ${BULLET_EMOJI} **Designated Channel Routing:** Bind a default channel using \`${prefix}fileupload channel <#channel>\` to auto-dispatch without mentioning channels.\n` +
                    `> ${BULLET_EMOJI} **Clearance Policy:** Strictly reserved for the **Server Owner**, designated **Extra Owners**, and **Administrators**.\n\n` +
                    `> -# **__Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}fileupload / !uploadfile / !file upload\` - Start the 3-step interactive file upload wizard \`[Server Owner / Extra Owner]\`.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}fileupload channel <#channel>\` - Set or view the designated channel for file uploads \`[Server Owner / Extra Owner]\`.`;
              } else if (targetCmd.name === "morning" || targetCmd.name === "goodmorning" || targetCmd.name === "dailythought" || targetCmd.name === "thoughtoftheday") {
                  descContent = `Automatically dispatches pleasant, uplifting morning reflections and thoughts of the day to your server at a unique, randomized morning time every single day.\n\n` +
                    `> -# **__Features & Scheduling:__**\n` +
                    `> ${BULLET_EMOJI} **Per-Server Randomized Time:** Each server calculates its own independent, randomized morning dispatch time between **07:00 AM and 10:59 AM** that changes every morning.\n` +
                    `> ${BULLET_EMOJI} **Auto-Detect Active Chat:** Detects where members chat the most and dynamically posts the morning thought there (\`${prefix}morning auto\`).\n` +
                    `> ${BULLET_EMOJI} **Target Channel Binding:** Alternatively locks morning reflections to a specific channel by ID (\`${prefix}morning channel <#channel>\`).\n` +
                    `> ${BULLET_EMOJI} **Notification Ping:** Configure ping behavior to \`none\`, \`@here\`, or a custom role (\`${prefix}morning ping [none|here|@role]\`).\n` +
                    `> ${BULLET_EMOJI} **Curated & Custom Library:** Includes 60+ uplifting thoughts, plus support for unlimited custom server quotes (\`${prefix}morning add <thought>\`).\n` +
                    `> ${BULLET_EMOJI} **Interactive Control Panel:** Full dashboard with 1-click buttons and modal editors (\`${prefix}morning\`).\n\n` +
                    `> -# **__Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}morning / ${prefix}goodmorning / ${prefix}morning panel\` - Open the interactive morning control dashboard.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}morning enable / disable\` - Toggle automatic morning delivery on/off.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}morning auto\` - Enable auto-detection to post in the text channel where most members chat.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}morning channel <#channel>\` - Lock morning messages to a specific text channel by ID.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}morning ping <none|here|@role>\` - Change ping behavior (none, @here, or custom role).\n` +
                    `> ${BULLET_EMOJI} \`${prefix}morning footer <text|reset>\` - Customize card footer text or reset to default.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}morning test\` - Dispatch an immediate test thought card to preview the output.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}morning add <thought>\` - Add a custom pleasant quote to your server's rotation.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}morning list\` - Display custom server quotes.`;
              } else if (targetCmd.name === "whitelist" || targetCmd.name === "wl") {
                  descContent = `Interactive Whitelist Defense Matrix dashboard with sleek Components V2 interface, permission category clearance, and custom action limits.\n\n` +
                    `> -# **__Whitelist Defense Matrix:__**\n` +
                    `> ${BULLET_EMOJI} **Interactive UI:** Clean Components V2 status panel with real-time clearance meter.\n` +
                    `> ${BULLET_EMOJI} **Overview Metrics:** Total whitelisted users and roles vs 25 trusted cap.\n` +
                    `> ${BULLET_EMOJI} **Clearance Metrics:** Individual user/role authorized categories vs total defense categories.\n\n` +
                    `> -# **__Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}whitelist\` / \`${prefix}wl\` - Opens the Whitelist Overview Panel.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}wl <@user|@role>\` - Quick-whitelist for standard actions.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}unwl <@user|@role>\` - Remove user or role from whitelist.`;
              } else if (targetCmd.name === "automod") {
                  descContent = `Interactive Heuristic Filtering & Security Matrix console with sleek Components V2 controls and 10 active shield filters.\n\n` +
                    `> -# **__Heuristic Filter Console:__**\n` +
                    `> ${BULLET_EMOJI} **Filter Armor Meter:** Real-time progress bar visualizing armed filter integrity (\`activeFilters / 10\`).\n` +
                    `> ${BULLET_EMOJI} **Filters Monitored:** AI Toxicity & Sentiment, Mass Mentions, Anti-Flood, Anti-Link, Discord Invites, Word Filter, Big Fonts, Selfbot, Hidden URLs, and File Checks.\n\n` +
                    `> -# **__Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}automod\` - Opens the interactive Heuristic Filter Matrix console.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}automodbypass add|remove <@role>\` - Manage granular role bypasses.`;
              } else if (targetCmd.name === "scanserver" || targetCmd.name === "scan") {
                  descContent = `Server Threat Audit HUD scanner to evaluate external bot integrations, dangerous administrative permissions, and onboarding exploit vectors.\n\n` +
                    `> -# **__Threat Audit Scanner:__**\n` +
                    `> ${BULLET_EMOJI} **Verified Bot Ratio:** Real-time progress bar tracking verified bot armor ratio (\`safeBots / totalBots\`).\n` +
                    `> ${BULLET_EMOJI} **Diagnostics:** Unauthorized external bots, high-risk humans with dangerous roles, dangerous onboarding prompt roles, and role-bound invite links.\n\n` +
                    `> -# **__Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}scanserver\` (or \`${prefix}scan\`) - Launch the server security audit scan.`;
              } else if (targetCmd.name === "warnings" || targetCmd.name === "warn") {
                  descContent = `Disciplinary Infraction Tracker HUD monitoring member strike history against server escalation limits.\n\n` +
                    `> -# **__Disciplinary Infraction Tracker:__**\n` +
                    `> ${BULLET_EMOJI} **Strike Progress Meter:** Sleek progress bar visualizing active strikes (\`warns.length / maxWarnings\`).\n` +
                    `> ${BULLET_EMOJI} **Auto-Escalation:** When strikes reach \`!maxwarnings\` limit (default: 3), Athena automatically isolates the user in Quarantine containment.\n\n` +
                    `> -# **__Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}warnings <@user>\` - View member's active warnings & strike HUD.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}warn <@user> [reason]\` - Issue a warning strike.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}clearwarns <@user>\` - Clear member's disciplinary record.`;
              } else if (targetCmd.name === "dashboard" || targetCmd.name === "hud") {
                  descContent = `Flagship Athena Prime Tactical Command Center, Interactive All-Command Finder & Server Configuration Hub.\n\n` +
                    `> -# **__Features & Defense Integration:__**\n` +
                    `> ${BULLET_EMOJI} **Unified Command Center:** Merges Bot Telemetry (Heap, Ping, Clusters), Guild Operations, Config Posture, and DEFCON Security.\n` +
                    `> ${BULLET_EMOJI} **All-Command & Alias Finder:** Search all 390+ commands & 1,400+ aliases via modal or browse 25 suites right inside Discord or Web Armory.\n` +
                    `> ${BULLET_EMOJI} **Live Quick Configuration Hub:** Toggle Anti-GhostPing, AutoMod shields, Raid Auto-Shield, Auto VC Status, and AutoNick or edit Prefix/Accent/Warn Caps + open the Web Control Plane in one click.\n\n` +
                    `> -# **__Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}dashboard\` - Open the all-inclusive Unified Command Center.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}dashboard cmds [query]\` - Jump straight into searchable Command Finder.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}dashboard config\` - Jump straight into Quick Server Configurator.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}hud [telemetry|server|defcon]\` - Open the mode-based War-Room HUD.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}omni\` / \`${prefix}commandcenter\` - Quick aliases for the command center.`;
              } else if (targetCmd.name === "emergency" || targetCmd.name === "endemergency" || targetCmd.name === "panic") {
                  descContent = `Ultra-fast emergency panic protocol that immediately strips permissions, hides all public channels, and locks down the server.\n\n` +
                    `> -# **__Execution & Architecture:__**\n` +
                    `> ${BULLET_EMOJI} **Immediate Blackout:** Denies \`ViewChannel\` across all channels for \`@everyone\`.\n` +
                    `> ${BULLET_EMOJI} **Micro-Batched REST Engine:** Modifies permissions concurrently in chunks of 8 (~1.2s execution) without triggering 429 rate limits.\n` +
                    `> ${BULLET_EMOJI} **Phone Verification Shield:** Automatically elevates server verification level to Phone Required.\n` +
                    `> ${BULLET_EMOJI} **Zero-Loss Bitmask Snapshot:** Stores exact channel permissions in database memory before alterations for 100% clean recovery.\n\n` +
                    `> -# **__Usage Syntax & Subcommands:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}panic\` / \`${prefix}emergency\` - Engage total server emergency blackout.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}unpanic\` / \`${prefix}endemergency\` / \`${prefix}panic off\` - Lift emergency blackout and restore all channels.`;
              } else if (targetCmd.name === "lockdown" || targetCmd.name === "unlockdown") {
                  descContent = `Tiered One-Click Panic Lockdown with parallel batched channel execution (~1.2s speed) and database bitmask recovery.\n\n` +
                    `> -# **__Lockdown Tiers:__**\n` +
                    `> ${BULLET_EMOJI} **Tier 1 (Soft Lockdown):** Denies \`SendMessages\`, thread creation, and voice \`Speak\` across all public channels.\n` +
                    `> ${BULLET_EMOJI} **Tier 2 (Medium Lockdown):** Tier 1 + Denies reactions, attachments, application commands + arms Raid Mode + Phone Verification.\n` +
                    `> ${BULLET_EMOJI} **Tier 3 (Nuclear Lockdown):** Total server blackout (denies \`ViewChannel\` across all public channels).\n\n` +
                    `> -# **__Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}lockdown <1|2|3>\` - Engage specified panic lockdown tier.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}unlockdown\` / \`${prefix}lockdown off\` - Restore exact pre-lockdown channel permissions from DB snapshot in ~1.2s.`;
              } else if (targetCmd.name === "chess" || targetCmd.name === "chessgame") {
                  descContent = `Interactive Grandmaster Chess Engine Matrix featuring 11 advanced AI engines, PvP matches, themes & real-time board rendering.\n\n` +
                    `> -# **__The 11 Chess Engines & Personalities:__**\n` +
                    `> ${BULLET_EMOJI} **Stockfish 16.1 (Ultra GM • 3550 ELO):** Peak open-source calculation at depth 15.\n` +
                    `> ${BULLET_EMOJI} **Mittens 🐾 (Menace Cat • 3600+ ELO):** Sinister Chess.com cat bot with terrifying philosophical quotes on every move.\n` +
                    `> ${BULLET_EMOJI} **AlphaZero (DeepMind • 3500 ELO):** Intuitive neural sacrifices & positional piece activity.\n` +
                    `> ${BULLET_EMOJI} **Torch 1.0 (Chess.com • 3420 ELO):** Relentless king hunting and central breakthroughs.\n` +
                    `> ${BULLET_EMOJI} **Leela Chess Zero (LCZero • 3450 ELO):** Self-learning neural net with suffocating positional squeeze.\n` +
                    `> ${BULLET_EMOJI} **Stockfish 15 (GM • 3200 ELO):** High-speed classic NNUE engine calculating razor-sharp lines.\n` +
                    `> ${BULLET_EMOJI} **Komodo Dragon 3.3 (World Champ • 3350 ELO):** Blends positional mastery and dynamic counterplay.\n` +
                    `> ${BULLET_EMOJI} **Magnus Carlsen AI (Champion • 2882 ELO):** Emulates the GOAT's endgame grinding and zero-counterplay squeeze.\n` +
                    `> ${BULLET_EMOJI} **Hikaru Nakamura AI (Blitz King • 2875 ELO):** Lightning-fast tactical fireworks and venomous king attacks.\n` +
                    `> ${BULLET_EMOJI} **Stockfish 11 (Master • 2500 ELO):** Accessible club-level classical engine.\n` +
                    `> ${BULLET_EMOJI} **Martin (Chess.com Coach • 250 ELO):** Beloved goofy dad bot with 65% blunder rate and hilarious dad jokes.\n\n` +
                    `> -# **__Public Execution & Subcommands:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}chess ai [bot]\` — Challenge an AI engine directly (\`!chess ai mittens\`, \`!chess ai torch\`, \`!chess ai alphazero\`, etc.) \`[Public]\`\n` +
                    `> ${BULLET_EMOJI} \`${prefix}chess engine\` (or \`!chess bot\`) — Interactive dropdown selector to choose active chess engine \`[Public]\`\n` +
                    `> ${BULLET_EMOJI} \`${prefix}chess @user\` — Challenge a friend to a live PvP match \`[Public]\`\n` +
                    `> ${BULLET_EMOJI} \`${prefix}chess theme\` — Select from 20 aesthetic board styles (Walnut, Glass, Neon, Retro, etc.) \`[Public]\`\n` +
                    `> ${BULLET_EMOJI} \`${prefix}chess stop\` — Resign or terminate active match \`[Public]\`\n` +
                    `> ${BULLET_EMOJI} Move by simply typing standard algebraic (\`e4\`, \`Nf3\`), UCI (\`e7e5\`), or castling (\`O-O\`) in chat!`;
              } else if (targetCmd.name === "rpgrant" || targetCmd.name === "rpnp" || targetCmd.name === "rpnoprefix" || targetCmd.name === "grantrp") {
                  descContent = `Primary-Bot-Owner controller for granting or revoking **no-prefix public Roleplay & Social** access.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Bot Owner Grant Authority:__**\n` +
                    `> ${BULLET_EMOJI} **Only the Bot Owner** can grant or revoke no-prefix roleplay for an **individual user** (\`rpgrant @user [duration]\`), an entire **server** (\`rpgrant server [guildId] [duration]\`), or **globally** (\`rpgrant global\`).\n` +
                    `> ${BULLET_EMOJI} **Revoke / Clear:** Use \`rpgrant revoke <@user|server [id]|global>\`, \`rpgrant off\`, \`rpgrant clear\`, or \`rpgrant list\`.\n` +
                    `> ${BULLET_EMOJI} **Safety Scope:** Grants allow prefix-less execution **strictly** for Public Roleplay & Social commands (never Extra Owner or moderation commands).`;
              } else if (targetCmd.name === "roleplay" || targetCmd.name === "rp" || targetCmd.name === "affinity" || (targetCmd.category === "roleplay" && targetCmd.name !== "date" && targetCmd.name !== "gif")) {
                  descContent = `Complete Athena Roleplay, Expressive Actions & Affinity Matrix Engine featuring 86+ **Public** interactive actions, greetings, farewells, relationship meter, dynamic duos, and marriage registry.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Clearance & No-Prefix Policy:__**\n` +
                    `> ${BULLET_EMOJI} **Public With Prefix (\`${prefix}\`):** All 86+ Roleplay & Social commands work for everyone without Extra Ownership.\n` +
                    `> ${BULLET_EMOJI} **No-Prefix Access (Bot Owner Only):** Only the **Bot Owner** can grant or revoke **no-prefix roleplay** (\`rpgrant\` / \`rpnp\`) for a **server** or **individual user**.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__86+ Public Roleplay & Social Commands (+ Aliases):__**\n` +
                    `> ${BULLET_EMOJI} **Greetings & Farewells:** \`wave\` (\`hi\`, \`hello\`, \`heyy\`, \`heya\`, \`hola\`, \`hii\`), \`bye\` (\`cya\`, \`seeya\`, \`farewell\`, \`later\`, \`peaceout\`, \`ttyl\`), \`gm\` (\`mornin\`, \`risenshine\`), \`gn\` (\`night\`, \`goodnight\`, \`sweetdreams\`, \`nite\`), \`sup\` (\`hey\`, \`yo\`, \`howdy\`, \`hru\`, \`whatsgood\`), \`wb\` (\`imback\`, \`backnow\`).\n` +
                    `> ${BULLET_EMOJI} **Social Manners & Vibes:** \`ty\` (\`thanks\`, \`thankyou\`, \`thx\`, \`appreciate\`), \`yw\` (\`anytime\`, \`mypleasure\`, \`noprob\`), \`sorry\` (\`apologize\`, \`oops\`, \`forgiveme\`, \`mybad\`, \`sowwy\`), \`forgive\` (\`itsokay\`, \`allgood\`), \`bow\` (\`respect\`, \`curtsy\`), \`salute\` (\`o7\`, \`respects\`), \`clap\` (\`applaud\`, \`applause\`, \`bravo\`, \`encore\`, \`gg\`), \`fistbump\` (\`dap\`, \`brofist\`, \`bumpfist\`), \`handshake\` (\`shakehands\`, \`deal\`, \`truce\`), \`nod\` (\`agree\`, \`yep\`, \`mhm\`, \`facts\`), \`thumbsup\` (\`approve\`, \`nice\`, \`lgtm\`), \`coffee\` (\`tea\`, \`boba\`, \`latte\`, \`espresso\`), \`cheers\` (\`toast\`, \`clink\`, \`kanpai\`), \`celebrate\` (\`party\`, \`woohoo\`, \`confetti\`, \`hype\`), \`vibe\` (\`vibing\`, \`jam\`, \`groove\`, \`chill\`), \`pray\` (\`beg\`, \`plead\`, \`manifest\`, \`amen\`), \`lurk\` (\`peek\`, \`watching\`, \`stealth\`).\n` +
                    `> ${BULLET_EMOJI} **Expressive & Affection:** \`think\` (\`wonder\`, \`hmm\`, \`ponder\`, \`thonk\`), \`wow\` (\`amazed\`, \`sparkle\`, \`jawdrop\`, \`stareyes\`), \`shock\` (\`gasp\`, \`shook\`, \`stunned\`, \`oof\`), \`sigh\` (\`exhausted\`, \`tired\`, \`phew\`), \`sing\` (\`karaoke\`, \`hum\`), \`comfort\` (\`soothe\`, \`cheerup\`), \`love\` (\`ily\`, \`adore\`, \`heart\`, \`luv\`), \`flex\` (\`pose\`, \`aura\`, \`chad\`, \`showoff\`), \`eyeroll\` (\`judge\`, \`bruh\`, \`really\`), \`peck\` (\`cheek\`, \`sweetpeck\`), plus \`hug\`, \`kiss\`, \`pat\`, \`cuddle\`, \`snuggle\`, \`holdhands\`, \`nuzzle\`, \`feed\`, \`headpat\`, \`smooch\`, \`poke\`, \`tickle\`, \`boop\`, \`bonk\`, \`highfive\`, \`dance\`, \`wink\`, \`slap\`, \`bite\`, \`punch\`, \`yeet\`, \`shoot\`, \`cry\`, \`blush\`, \`pout\`, \`smug\`, \`smile\`, \`laugh\`.\n\n` +
                    `> -# **__Dynamic Duo Affinity Matrix (${prefix}rp duo @user):__**\n` +
                    `> ${BULLET_EMOJI} **Bond Level Progress Bar:** Visual progress meter tracking relationship milestones from Level 1 Acquaintances to Level 10 Eternal Soulmates 💍.\n` +
                    `> ${BULLET_EMOJI} **Relationship Dynamic Engine:** Categorizes bonds into *Sweethearts & Soulmates*, *Sparring Partners & Friendly Rivals*, *Chaotic Menace Duo*, or *Harmonious Buddies* based on interaction distribution.\n` +
                    `> ${BULLET_EMOJI} **Counter Action Buttons:** Interactive buttons allow targets to reciprocate in real-time.\n\n` +
                    `> -# **__Profiles, Marriage Registry & Federations:__**\n` +
                    `> ${BULLET_EMOJI} **Roleplay Profiles (${prefix}rp profile [@user]):** Tracks total actions sent/received, favorite move, and top partner rankings.\n` +
                    `> ${BULLET_EMOJI} **Custom Roleplay Bio (${prefix}rp bio <text>):** Personalize your roleplay card with custom bio lore.\n` +
                    `> ${BULLET_EMOJI} **Marriage & Proposal Registry (${prefix}rp marry @user):** Interactive proposal card with [Yes, I Accept!] and [Decline] buttons. Recorded permanently in SQLite.\n` +
                    `> ${BULLET_EMOJI} **8-Route Federated GIF Engine:** High-velocity failover across KLIPY, Purrbot, OtakuGifs, Nekos.best, Waifu.pics, Nekos.life, Tenor & Giphy.`;
              } else if (targetCmd.name === "gif" || targetCmd.name === "findgif" || targetCmd.name === "klipy" || targetCmd.name === "tenor") {
                  descContent = `Federated Animated GIF Search & Expressive User Actions Engine displaying results inside an accent borderless Components V2 container.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Clearance & Access Control:__**\n` +
                    `> ${BULLET_EMOJI} **Required Clearance:** \`Public (Everyone)\`. Available to all server members.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Expressive Mentions in CV2 Container:__**\n` +
                    `> ${BULLET_EMOJI} **User Actions:** Mention any member (\`${prefix}gif punches @user\`, \`${prefix}gif hugs @user\`, \`${prefix}gif dances with @user\`) to produce an interactive CV2 container highlighting both users.\n` +
                    `> ${BULLET_EMOJI} **Personal Expressions:** \`${prefix}gif is eating popcorn\`, \`${prefix}gif dances\`, \`${prefix}gif dies of laughter\`.\n` +
                    `> ${BULLET_EMOJI} **General Search:** \`${prefix}gif cat vibing\`, \`${prefix}gif anime celebration\`, \`${prefix}gif rickroll\`.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Federated 8-Route Pipeline:__**\n` +
                    `> ${BULLET_EMOJI} **Bridges:** KLIPY, OtakuGifs, Nekos.best, Tenor v2, Giphy, GifDB, Imgur & Bing.\n` +
                    `> ${BULLET_EMOJI} **Interactive Carousel:** Use \`[Prev]\`, \`[Next]\`, \`[Random]\`, and \`[Fresh Batch]\` buttons directly in the message to browse without re-typing.\n\n` +
                    `> -# **__Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}gif <action> @user\` — Express an action towards a member (e.g. \`${prefix}gif hugs @user\`).\n` +
                    `> ${BULLET_EMOJI} \`${prefix}gif <need>\` — Search and display animated GIFs.\n` +
                    `> ${BULLET_EMOJI} \`/gif query:<need> [target:@user]\` — Slash command interface.`;
              } else if (targetCmd.name === "meme" || targetCmd.name === "memegen" || targetCmd.name === "caption" || targetCmd.name === "filter") {
                  descContent = `AI Meme Studio & FX Lab - Create viral image memes, modern captions, and aesthetic visual FX filters with high-resolution Canvas rendering.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Meme Studio Features & Templates:__**\n` +
                    `> ${BULLET_EMOJI} **25+ Classic Templates:** Drake, Distracted Boyfriend, Two Buttons, Change My Mind, Doge, Expanding Brain, Winnie Pooh, Trade Offer, Buff Doge vs Cheems, Disaster Girl, and more.\n` +
                    `> ${BULLET_EMOJI} **Smart Text Wrapping & Outlines:** Auto-scaled Impact typography with clean black borders ensuring readability over any image background.\n` +
                    `> ${BULLET_EMOJI} **Modern Caption Header (${prefix}caption <text>):** Adds white top banner with bold sans-serif text to attached images, URLs, or user avatars.\n` +
                    `> ${BULLET_EMOJI} **Visual FX Filters (${prefix}filter <name>):** 7 high-performance Canvas shaders: \`deepfry\`, \`glitch\`, \`grayscale\`, \`sepia\`, \`invert\`, \`pixelate\`, and \`polaroid\`.\n\n` +
                    `> -# **__Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}meme <template> [top text] | [bottom text]\` — Generate meme from template.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}meme list\` — Browse all 25+ available meme templates.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}caption <text>\` — Add top caption to image attachment or mentioned user's avatar.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}filter <deepfry|glitch|grayscale|sepia|invert|pixelate|polaroid>\` — Apply visual FX shader.`;
              } else if (['arcade', 'casino', 'games', 'mines', 'crash', 'highlow', 'scratch', 'dice', 'zoo', 'zooshop', 'zoobuy', 'lootbox', 'zoodex', 'team', 'train', 'feedpet', 'renamepet', 'battle', 'lottery', 'rps', 'connect4', 'tictactoe', 'ttt', 'arcadestats'].includes(targetCmd.name)) {
                  descContent = `Components V2 Arcade, Casino & OwO Zoo Sanctum with 58 collectible species, Pet Shop purchasing, Habitat Crates, Battle Squad leveling, and wagering games.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__OwO Zoo, Shop & Pet Care:__**\n` +
                    `> ${BULLET_EMOJI} **Pet Shop & Purchasing (${prefix}zooshop, ${prefix}zoobuy <pet> [qty], ${prefix}lootbox <crate> [qty]):** Adopt 18+ purchasable creatures or hatch **Wild**, **Abyss**, and **Celestial** Habitat Crates.\n` +
                    `> ${BULLET_EMOJI} **Zoo Management (${prefix}zoo [@user], ${prefix}zoodex, ${prefix}team, ${prefix}train, ${prefix}feedpet, ${prefix}renamepet):** Pin your 3-pet squad, train up to Lv.50, raise Bond to ❤️100, rename pets, sell (\`${prefix}zoo sell <pet|common|all>\`), & climb \`${prefix}zoo top\`.\n` +
                    `> ${BULLET_EMOJI} **Casino, Mines & Arena (${prefix}mines [bet|free], ${prefix}crash, ${prefix}highlow, ${prefix}scratch, ${prefix}battle, ${prefix}lottery, ${prefix}dice, ${prefix}rps, ${prefix}c4):** Full AI & \`@user\` PvP modes + \`${prefix}casino\` hub.\n\n` +
                    `> -# **__Quick Examples:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}zooshop\` · \`${prefix}zoobuy fox 2\` · \`${prefix}lootbox celestial\` · \`${prefix}zoodex\`\n` +
                    `> ${BULLET_EMOJI} \`${prefix}team set kirin, cerberus, owl\` · \`${prefix}train kirin pro\` · \`${prefix}feedpet fox 3\` · \`${prefix}renamepet owl Athena\``;
              } else if (targetCmd.name === "family" || targetCmd.name === "tree" || targetCmd.name === "marry" || targetCmd.name === "adopt" || targetCmd.name === "disown" || targetCmd.name === "divorce") {
                  descContent = `Family Tree & Kinship Dynasty Engine - Build, expand, and visualize server family lineages with marriages, adoptions, and generational trees.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Kinship System Architecture:__**\n` +
                    `> ${BULLET_EMOJI} **Marriage Registry (${prefix}marry @user):** Propose marriage with custom vows and ring selection. Targets accept or decline via interactive buttons.\n` +
                    `> ${BULLET_EMOJI} **Adoption Agency (${prefix}adopt @user):** Adopt server members as your official children; creates parent-child links in SQLite.\n` +
                    `> ${BULLET_EMOJI} **Family Tree Visualizer (${prefix}family / ${prefix}tree):** Beautiful Components V2 lineage chart displaying spouse, parents, children, and siblings.\n` +
                    `> ${BULLET_EMOJI} **Disown & Divorce:** Dissolve marriages with \`${prefix}divorce\` or release lineage ties with \`${prefix}disown @user\`.\n\n` +
                    `> -# **__Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}family [@user]\` (or \`${prefix}tree\`) — Inspect family lineage card.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}marry @user [ring]\` — Propose marriage to server member.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}divorce\` — Dissolve active marriage bond.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}adopt @user\` — Propose adoption to become official parent.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}disown @user\` — Disown a child from your family tree.`;
              } else if (targetCmd.name === "soundboard" || targetCmd.name === "sfx" || targetCmd.name === "radio" || targetCmd.name === "uploadsound" || targetCmd.name === "stopsound") {
                  descContent = `Voice Soundboard & 24/7 Lo-Fi Radio Suite featuring 12 instant sound triggers, custom sound uploads, and continuous background music streams.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Voice Soundboard & Radio Features:__**\n` +
                    `> ${BULLET_EMOJI} **Interactive Soundboard Deck (${prefix}soundboard / ${prefix}sounds):** Spawns an interactive button deck with 12 instant sound triggers for your voice channel.\n` +
                    `> ${BULLET_EMOJI} **12 Built-in SFX Library:** \`airhorn\`, \`vineboom\`, \`bruh\`, \`tada\`, \`quack\`, \`applause\`, \`crickets\`, \`fart\`, \`rimshot\`, \`sad_trombone\`, \`drumroll\`, \`bell\`.\n` +
                    `> ${BULLET_EMOJI} **24/7 Lo-Fi Radio Stations (${prefix}radio [station]):** 4 non-stop background music streams: \`lofi\` (Chill Beats), \`synthwave\` (Retro Neon), \`anime\` (Anime Chill), and \`coffee\` (Cafe Ambience).\n` +
                    `> ${BULLET_EMOJI} **Custom Sound Uploads (${prefix}uploadsound <name> <url>):** Upload custom server audio clips.\n` +
                    `> ${BULLET_EMOJI} **Stop & Disconnect (${prefix}stopsound / ${prefix}stopradio):** Immediately halts audio and disconnects Athena from VC.\n\n` +
                    `> -# **__Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}soundboard\` (or \`${prefix}sounds\`) — Open interactive soundboard deck in voice.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}sfx <name>\` — Play specific sound effect in VC.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}radio [lofi|synthwave|anime|coffee]\` — Start 24/7 background radio stream.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}stopsound\` — Halt playback and disconnect from VC.`;
              } else if (targetCmd.name === "wiretap" || targetCmd.name === "feed") {
                  descContent = `Social Media Wiretap Engine - Automated real-time content syndication broadcaster for YouTube channels and Reddit communities.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Syndication Architecture:__**\n` +
                    `> ${BULLET_EMOJI} **Multi-Platform Support:** Monitors YouTube channels and Reddit subreddits (\`/r/...\`) via background daemon.\n` +
                    `> ${BULLET_EMOJI} **Accent Borderless Containers:** Automatically dispatches newly posted videos or hot Reddit posts formatted inside sleek CV2 container cards.\n` +
                    `> ${BULLET_EMOJI} **Deduplication Engine:** SQLite ledger tracks delivered post IDs to guarantee zero repeated notifications.\n` +
                    `> ${BULLET_EMOJI} **High-Frequency Background Polling:** Evaluates active wiretaps every 3 minutes with sub-millisecond execution.\n\n` +
                    `> -# **__Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}wiretap add youtube <channelId/username> <#channel>\` — Bind YouTube uploads to Discord channel \`[Extra Owner]\`.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}wiretap add reddit <subreddit> <#channel>\` — Bind Reddit posts to Discord channel \`[Extra Owner]\`.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}wiretap list\` — Display active syndication feeds \`[Public]\`.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}wiretap remove <id>\` — Delete a feed subscription \`[Extra Owner]\`.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}wiretap check\` — Force immediate polling sweep \`[Extra Owner]\`.`;
              } else if (targetCmd.name === "persona") {
                  descContent = `Athena Conversational AI Persona Matrix - Dynamically swap Athena's personality, conversational tone, and response style across server chats.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Available AI Personalities:__**\n` +
                    `> ${BULLET_EMOJI} **Default (Athena Prime):** The authoritative, ultra-intelligent, precise God of War cybersecurity sentinel.\n` +
                    `> ${BULLET_EMOJI} **Medical (August AI Style):** Empathetic clinician-style health companion for symptoms, blood test PDFs & prescriptions.\n` +
                    `> ${BULLET_EMOJI} **Tsundere (Anime Companion):** Feisty, sharp-tongued, secretly caring, and dramatic anime heroine.\n` +
                    `> ${BULLET_EMOJI} **Cyberpunk (Netrunner 2077):** Cynical, high-tech rebel speaking in futuristic hacker slang and neon aesthetics.\n` +
                    `> ${BULLET_EMOJI} **Butler (Aristocratic Royal):** Ultra-polite, sophisticated, elegant Victorian butler attending to distinguished guests.\n` +
                    `> ${BULLET_EMOJI} **Sensei (Martial Master):** Wise, calm, philosophical mentor guiding students with profound discipline and insight.\n\n` +
                    `> -# **__Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}persona <name>\` — Switch server's conversational AI personality \`[Extra Owner]\`.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}persona list\` — View all available personalities and current active persona \`[Public]\`.\n` +
                    `> ${BULLET_EMOJI} \`/persona name:<name>\` — Slash command interface.`;
              } else if (targetCmd.name === "quarantine" || targetCmd.name === "qr" || targetCmd.name === "jail" || targetCmd.name === "isolate" || targetCmd.name === "freeze") {
                  descContent = `Zero-Trust Quarantine Isolation Architecture - Full guild channel permission overrides, role stripping & caching, and forensic isolation.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Clearance & Access Control:__**\n` +
                    `> ${BULLET_EMOJI} **Required Clearance:** \`Server Owner / Extra Owner / Whitelisted\`. General Administrators CANNOT quarantine or unquarantine.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Quarantine Aliases Suite:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}qr\`, \`${prefix}q\`, \`${prefix}isolate\`, \`${prefix}jail\`, \`${prefix}freeze\`, \`${prefix}quarantined\`, \`${prefix}qzone\`, \`${prefix}isolation\`, \`${prefix}iso\`, \`${prefix}lock\`, \`${prefix}timeoutq\`, \`${prefix}quar\`, \`${prefix}quarant\`, \`${prefix}quaran\`\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Dual-Quarantine Protection:__**\n` +
                    `> ${BULLET_EMOJI} **Rogue Admin Containment:** If an unauthorized administrator manually removes the Quarantine role, both the target and the rogue admin are quarantined immediately.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Manual UI Removal:__**\n` +
                    `> ${BULLET_EMOJI} **Zero-Delay Discord Release:** Whitelisted users, Extra Owners, and Server Owners can lift quarantine directly via Discord UI by removing the Quarantine role.\n\n` +
                    `> -# **__Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}quarantine <@user> [duration] [reason]\` — Strip roles and isolate member into quarantine zone.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}qr @user 1h\` — Quick 1-hour quarantine strike.`;
              } else if (targetCmd.name === "unquarantine" || targetCmd.name === "unq" || targetCmd.name === "lift" || targetCmd.name === "unjail" || targetCmd.name === "unfreeze" || targetCmd.name === "release") {
                  descContent = `Quarantine Release & Role Recovery Engine - Seamlessly lifts isolation, recovers saved member roles, and purges database exploit taints.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Clearance & Access Control:__**\n` +
                    `> ${BULLET_EMOJI} **Required Clearance:** \`Server Owner / Extra Owner / Whitelisted\`. General Discord Admins cannot lift quarantine.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Unquarantine Aliases Suite:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}unq\`, \`${prefix}lift\`, \`${prefix}unqr\`, \`${prefix}unjail\`, \`${prefix}unfreeze\`, \`${prefix}release\`, \`${prefix}free\`, \`${prefix}dequarantine\`, \`${prefix}unquarantined\`, \`${prefix}delquarantine\`, \`${prefix}rmquarantine\`, \`${prefix}uniso\`, \`${prefix}unquar\`, \`${prefix}pardon\`\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Privilege Escalation Immunity:__**\n` +
                    `> ${BULLET_EMOJI} **Taint Purging:** Completely clears database exploit taints upon unquarantine so that authorized staff can assign roles or permissions without triggering re-quarantine.\n` +
                    `> ${BULLET_EMOJI} **100% Role Restoration:** Restores original role structure saved during quarantine isolation.\n\n` +
                    `> -# **__Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}unquarantine <@user>\` — Release member, restore saved roles, and purge exploit taint.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}lift @user\` — Fast alias to lift quarantine.`;
              } else if (targetCmd.name === "serverstats" || targetCmd.name === "statsetup" || targetCmd.name === "vcstats") {
                  descContent = `Stats Bot Style Statistics Voice Channels & Interactive Reset/Refresh Engine.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Clearance & Access Control:__**\n` +
                    `> ${BULLET_EMOJI} **Required Clearance:** \`Extra Owner\` (and Server Owner / Bot Owner). Unauthorized users are strictly denied.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Exact Stats Bot Layout & Symbols:__**\n` +
                    `> ${BULLET_EMOJI} **Category:** \`╭・Statistics\`\n` +
                    `> ${BULLET_EMOJI} **Members Channel:** \`🌐 . Members: <humans>\` (locked voice channel, live human count)\n` +
                    `> ${BULLET_EMOJI} **Bots Channel:** \`🤖 . Bots: <bots>\` (locked voice channel, live bot count)\n` +
                    `> ${BULLET_EMOJI} **Booster Channel:** \`🚀 . Server Booster: <boosters>\` (locked voice channel, live server boost count)\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Interactive Subcommands & Buttons:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}serverstats setup\` — Deploy the \`╭・Statistics\` category and all 3 locked counters.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}serverstats refresh\` (or \`reset\` / \`sync\` / \`[Refresh / Reset]\` button) — Recalculate members, bots, and boosters, and immediately re-sync channel names.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}serverstats config <font>\` — Select typography font style (\`standard\`, \`bold\`, \`smallcaps\`, \`serif\`, \`script\`, \`gothic\`, \`mono\`).\n` +
                    `> ${BULLET_EMOJI} \`${prefix}serverstats disable\` — Delete all statistics channels and clear database configuration.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **Rate Limit Resilience:** Manual refreshes gracefully handle Discord's 2-renames-per-10m limit without crashing; background auto-update runs every 6 minutes.`;
              } else if (targetCmd.name === "stats") {
                  descContent = `Unified Server & Member Activity Intelligence Hub with 8-Panel HUD, Canvas Cards & Voice Counters.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Clearance & Access Control:__**\n` +
                    `> ${BULLET_EMOJI} **Required Clearance:** \`Public (Everyone)\` for viewing stats; \`Extra Owner\` for voice channel setup & management.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Core Capabilities & Modes:__**\n` +
                    `> ${BULLET_EMOJI} **Server Overview HUD (\`${prefix}stats\`):** Statbot-style 8-panel activity dashboard (Messages, Voice, Active Users, Top Contributors, Reactions, Links) with timeframe selector (\`24h\`, \`7d\`, \`30d\`, \`all\`).\n` +
                    `> ${BULLET_EMOJI} **Personal Stat Card (\`${prefix}stats me\` / \`${prefix}stats @user\`):** High-resolution Canvas telemetry card embedded in borderless Components V2 media gallery.\n` +
                    `> ${BULLET_EMOJI} **Voice Counters Forwarding (\`${prefix}stats setup\` / \`${prefix}stats refresh\`):** Direct shortcut to deploy or reset Stats Bot style \`╭・Statistics\` channels.\n\n` +
                    `> -# **__Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}stats\` — Open Server Overview HUD (defaults to 7 Days).\n` +
                    `> ${BULLET_EMOJI} \`${prefix}stats [24h|7d|30d|all]\` — Open server dashboard with specific timeframe.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}stats me\` / \`${prefix}mystats\` — Generate your personalized Canvas statistics card.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}stats @user\` — Generate statistics card for a specified member.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}stats setup\` / \`${prefix}stats refresh\` — Manage live member count voice channels.`;
              } else if (targetCmd.name === "serveroverview" || targetCmd.name === "so") {
                  descContent = `Statbot-Style 8-Panel High-Fidelity Server Overview Dashboard with 9 Interactive Tabs.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Clearance & Access Control:__**\n` +
                    `> ${BULLET_EMOJI} **Required Clearance:** \`Public (Everyone)\`. Available to all server members.\n\n` +
                    `> -# **__Dashboard Panels & Tabs:__**\n` +
                    `> ${BULLET_EMOJI} **8 Key Telemetry Cards:** Messages (total, daily avg, today), Voice (total mins, daily avg, today), Active Users, Peak Activity, Top 3 Chatters, Top 3 Voice Users, Reactions, and Links.\n` +
                    `> ${BULLET_EMOJI} **Interactive Navigation Tabs:** Switch between Overview, Messages, Voice, Channels, Active Users, Joins & Leaves, Reactions, Roles, and Settings.\n` +
                    `> ${BULLET_EMOJI} **Timeframe Selector:** Toggle between 24 Hours (1 Day), 7 Days (1 Week), 30 Days (1 Month), and All Tracked Time.\n\n` +
                    `> -# **__Usage Syntax:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}serveroverview\` (or \`${prefix}so\`) — Launch the live overview dashboard.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}serveroverview 24h\` — Launch with 24-hour lookback window.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}serveroverview 30d\` — Launch with 30-day monthly lookback window.`;
              } else if (targetCmd.name === "givecoins" || targetCmd.name === "addcoins" || targetCmd.name === "spawncoins" || targetCmd.name === "ecoadd") {
                  descContent = `Disburse Athena Coins directly into any user's wallet or into your own balance instantly.\n\n` +
                    `> -# <a:uptime:1552608831060844575> **__Clearance & Access Control:__**\n` +
                    `> ${BULLET_EMOJI} **Required Clearance:** \`Bot Owner ONLY\` (Bot Developer / Owner).\n\n` +
                    `> -# **__Usage Instructions:__**\n` +
                    `> ${BULLET_EMOJI} \`${prefix}givecoins <amount>\` — Credit specified coin amount directly to your own wallet.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}givecoins <@user> <amount>\` — Credit coins to the mentioned member.\n` +
                    `> ${BULLET_EMOJI} \`${prefix}givecoins <userId> <amount>\` — Credit coins using raw Discord User ID.\n\n` +
                    `> -# **__Aliases:__** \`${prefix}addcoins\`, \`${prefix}ecoadd\`, \`${prefix}spawncoins\`\n` +
                    `> -# **__Persistence:__** Flushed immediately to persistent database ledger.`;
              }

              const container = buildCommandInspectionContainer(targetCmd, usageText, aliasesText, permsText, descContent, catStr);
              return message.reply({ components: [container], flags: MessageFlags.IsComponentsV2 });
          }

          const payload = await buildHelpPayload(message.client, message.guild?.id, 'home');
          const sent = await message.reply(payload);
          const pfx = message.guild?.id ? (db.getGuildConfig(message.guild.id)?.prefix || '!') : '!';
          if (sent) {
            registerHelpSessionTimeout({
              client: message.client,
              messageRef: sent,
              guildId: message.guild?.id,
              user: message.author,
              prefix: pfx
            });
          }
        } catch (e) {
          console.error('[Help] Prefix error:', e);
          return;
        }
    },
    async executeSlash(interaction) {
      const cmdArg = interaction.options?.getString?.('command');
      if (cmdArg) {
        let cmdName = cmdArg.toLowerCase().trim();
        if (cmdName === 'serverowner' || cmdName === 'extraownercommands' || cmdName === 'ownercommands') {
          cmdName = 'extraowner';
        }
        if (cmdName === 'explain' || cmdName === 'architecture' || cmdName === 'deepdive' || cmdName === 'howitworks' || cmdName === 'docs') {
          const { buildTopicsDirectoryContainer } = await import('../utils/explainerRegistry.js');
          const container = buildTopicsDirectoryContainer('/');
          return interaction.reply({ components: [container], flags: MessageFlags.IsComponentsV2 });
        }
        const matchingModule = findHelpModule(cmdName);
        if (matchingModule) {
          const payload = await buildHelpPayload(interaction.client, interaction.guild?.id, matchingModule.id);
          await interaction.reply(payload);
          const sent = await interaction.fetchReply?.().catch(() => null);
          const pfx = interaction.guild?.id ? (db.getGuildConfig(interaction.guild.id)?.prefix || '!') : '!';
          if (sent) {
            registerHelpSessionTimeout({
              client: interaction.client,
              messageRef: sent,
              interactionRef: interaction,
              guildId: interaction.guild?.id,
              user: interaction.user,
              prefix: pfx
            });
          }
          return sent;
        }
        const { default: commandMap } = await import('./loader.js');
        let targetCmd = commandMap.get(cmdName);
        
        if (!targetCmd) {
          return interaction.reply({ ...cv2.warn(`Command Not Found | ${WRONG_EMOJI}`, `No command or module matched \`${cmdName}\`. Use \`/help\` to browse all modules.`), flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2 });
        }
        
        const cmdClearance = checkCommandClearance(targetCmd.name, interaction.user.id, interaction.guild);
        let permsText = "Public (Everyone)";
        if (targetCmd.name === "emergency" || targetCmd.name === "endemergency" || targetCmd.name === "panic" || targetCmd.name === "cammode" || targetCmd.name === "camvc" || targetCmd.name === "camgate" || targetCmd.name === "vccam" || targetCmd.name === "forcecam") {
          permsText = "Server Owner & Bot Owner ONLY";
        } else if (targetCmd.name === "bl" || targetCmd.name === "unbl" || targetCmd.name === "bllist" || targetCmd.name === "botban" || targetCmd.name === "botunban") {
          permsText = "Bot Owner & Extra Owner";
        } else if (targetCmd.name === "wordfilter" || targetCmd.name === "wf" || targetCmd.name === "filterwords" || targetCmd.name === "wordblacklist") {
          permsText = "Extra Owner (or Server Owner)";
        } else if (cmdClearance.requiredClearance === 'Server Owner & Extra Owner' || targetCmd.name === "sectrack" || targetCmd.name === "combatops" || targetCmd.name === "strikeops" || targetCmd.name === "strikemonitor" || targetCmd.name === "combattelemetry" || targetCmd.name === "combatmon" || targetCmd.name === "strikes" || targetCmd.name === "liveops" || targetCmd.name === "livemonitor" || targetCmd.name === "telemetry" || targetCmd.name === "sysmon" || targetCmd.name === "perfmon" || targetCmd.name === "matrixmon" || targetCmd.name === "mon") {
          permsText = "Server Owner & Extra Owner";
        } else if (targetCmd.name === "about" || targetCmd.name === "aboutathena" || targetCmd.name === "botabout" || targetCmd.name === "whoisathena" || targetCmd.name === "botstats" || targetCmd.name === "botinfo" || targetCmd.name === "bi" || targetCmd.name === "binfo") {
          permsText = "Public (Everyone)";
        } else if (targetCmd.name === "serverstats" || targetCmd.name === "statsetup" || targetCmd.name === "vcstats" || targetCmd.name === "statsconfig") {
          permsText = "Extra Owner (or Server Owner)";
        } else if (targetCmd.name === "stats" || targetCmd.name === "serveroverview" || targetCmd.name === "so") {
          permsText = "Public (Everyone)";
        } else if (cmdClearance.requiredClearance === 'Manage Messages / Extra Owner') {
          permsText = "Manage Messages / Extra Owner+";
        } else if (cmdClearance.requiredClearance === 'Extra Owner') {
          permsText = "Extra Owner (or Server Owner)";
        } else if (cmdClearance.requiredClearance === 'Bot Owner') {
          permsText = "Bot Owner ONLY";
        } else if (cmdClearance.requiredClearance === 'Server Owner') {
          permsText = "Server Owner & Bot Owner";
        }
        
        let catStr = targetCmd.category ? targetCmd.category.charAt(0).toUpperCase() + targetCmd.category.slice(1) : "General";
        const config = interaction.guild ? db.getGuildConfig(interaction.guild.id) : null;
        const prefix = config?.prefix || '!';

        let usageText = `${prefix}${targetCmd.name}`;
        if (targetCmd.name === "unbypassable") {
          usageText = `${prefix}unbypassable / /unbypassable`;
        } else if (targetCmd.name === "sectrack" || targetCmd.name === "securitytrack" || targetCmd.name === "tracksec" || targetCmd.name === "secwatch" || targetCmd.name === "secradar") {
          usageText = `${prefix}sectrack [overview|transport|wiretap|auth|recovery|shields] / /sectrack [view]`;
        } else if (targetCmd.name === "combatops" || targetCmd.name === "strikeops" || targetCmd.name === "strikemonitor" || targetCmd.name === "combattelemetry" || targetCmd.name === "combatmon" || targetCmd.name === "strikes") {
          usageText = `${prefix}combatops / ${prefix}strikeops / /combatops`;
        } else if (targetCmd.name === "about" || targetCmd.name === "aboutathena" || targetCmd.name === "botabout" || targetCmd.name === "whoisathena") {
          usageText = `${prefix}about / ${prefix}aboutathena / /about`;
        } else if (targetCmd.name === "botstats" || targetCmd.name === "botinfo" || targetCmd.name === "bi" || targetCmd.name === "binfo") {
          usageText = `${prefix}bi / ${prefix}botstats / ${prefix}botinfo / /botstats`;
        } else if (targetCmd.name === "honeypot" || targetCmd.name === "trap" || targetCmd.name === "ghosttrap") {
          usageText = `${prefix}honeypot [setup [ban|timeout|kick] | punish <ban|timeout|kick> | remove | status] / /honeypot`;
        } else if (targetCmd.name === "liveops" || targetCmd.name === "livemonitor" || targetCmd.name === "telemetry" || targetCmd.name === "sysmon" || targetCmd.name === "matrixmon" || targetCmd.name === "perfmon" || targetCmd.name === "mon") {
          usageText = `${prefix}liveops [overview|speed|antinuke|voice|daemons] / /liveops [view]`;
        } else if (targetCmd.name === "changelog" || targetCmd.name === "updates" || targetCmd.name === "changes" || targetCmd.name === "cl" || targetCmd.name === "release" || targetCmd.name === "notes") {
          usageText = `${prefix}changelog [page] / /changelog [page]`;
        } else if (targetCmd.name === "togif" || targetCmd.name === "mp4togif" || targetCmd.name === "convertgif" || targetCmd.name === "gifconvert" || targetCmd.name === "vidtogif" || targetCmd.name === "v2g") {
          usageText = `${prefix}togif [file/url] / /togif [file] [url] [fps] [duration]`;
        } else if (targetCmd.name === "entry" || targetCmd.name === "gate" || targetCmd.name === "screening" || targetCmd.name === "gatekeeper") {
          usageText = `${prefix}entry <deploy|channel|log|role|holding|questions|enable|disable|list|accept|deny|remote> / ${prefix}gate / ${prefix}screening`;
        } else if (targetCmd.name === "security") {
          usageText = `${prefix}security <enable all|disable all|status|records|enable|disable> / ${prefix}sec / ${prefix}ss`;
        } else if (targetCmd.name === "learn" || targetCmd.name === "lambda") {
          usageText = `${prefix}learn [status|help|on|off|flaws|fix|analyze|baseline|signatures|clear] / ${prefix}lambda / /learn / /lambda`;
        } else if (targetCmd.name === "voicerole") {
          usageText = `${prefix}voicerole [@role|ID|Name|disable] / /voicerole [role] [disable]`;
        } else if (targetCmd.name === "pinterest" || targetCmd.name === "pin") {
          usageText = `${prefix}pinterest <link> / ${prefix}pin <link> / /pinterest <link>`;
        } else if (targetCmd.name === "weather" || targetCmd.name === "wtr") {
          usageText = `${prefix}weather <location/maps_url> / ${prefix}wtr / ${prefix}climate / ${prefix}forecast / ${prefix}temp / /weather [location]`;
        } else if (targetCmd.name === "image" || targetCmd.name === "pic") {
          usageText = `${prefix}image <query> / ${prefix}pic / ${prefix}img / ${prefix}photo / ${prefix}picture / ${prefix}searchimg / /image [query]`;
        } else if (targetCmd.name === "gif" || targetCmd.name === "findgif" || targetCmd.name === "klipy" || targetCmd.name === "tenor") {
          usageText = `${prefix}gif <request> [@user] / ${prefix}findgif / ${prefix}gifs / ${prefix}tenor / ${prefix}klipy / ${prefix}g / /gif [query] [target]`;
        } else if (targetCmd.name === "stock" || targetCmd.name === "market") {
          usageText = `${prefix}stock [symbol] / ${prefix}market / ${prefix}stocks / ${prefix}ticker [symbol] / /stock [symbol]`;
        } else if (targetCmd.name === "stockai" || targetCmd.name === "stockexplain") {
          usageText = `${prefix}stockai <question/topic> / ${prefix}stockexplain <symbol/topic> / ${prefix}marketai / /stockai [query]`;
        } else if (targetCmd.name === "movers") {
          usageText = `${prefix}movers / ${prefix}topmovers / ${prefix}gainers / ${prefix}losers`;
        } else if (targetCmd.name === "crypto") {
          usageText = `${prefix}crypto [coin] / ${prefix}btc / ${prefix}eth / ${prefix}coin [symbol]`;
        } else if (targetCmd.name === "stocknews") {
          usageText = `${prefix}stocknews [symbol/market] / ${prefix}marketnews`;
        } else if (targetCmd.name === "stockchannel") {
          usageText = `${prefix}stockchannel set <#channel> / ${prefix}stockchannel disable / ${prefix}stockchannel test / ${prefix}stockchannel status`;
        } else if (targetCmd.name === "symbols" || targetCmd.name === "symbollist" || targetCmd.name === "tickers") {
          usageText = `${prefix}symbols [query/category] / ${prefix}symbollist / ${prefix}tickers / ${prefix}tickerlist / ${prefix}stocksymbols / ${prefix}marketlist / ${prefix}symlist / /symbols [query]`;
        } else if (targetCmd.name === "nifty" || targetCmd.name === "banknifty" || targetCmd.name === "sensex" || targetCmd.name === "niftyit" || targetCmd.name === "indiavix") {
          usageText = `${prefix}nifty [50|bank|sensex|it|vix] / ${prefix}banknifty / ${prefix}sensex / ${prefix}niftyit / ${prefix}indiavix / /nifty [index]`;
        } else if (targetCmd.name === "autoreply" || targetCmd.name === "ar") {
          usageText = `${prefix}ar [add|edit|remove|list|dashboard] / ${prefix}autoreply`;
        } else if (targetCmd.name === "trigger" || targetCmd.name === "trig") {
          usageText = `${prefix}trigger [create|delete|list|react|mirror|ghost|bounty|time|audience|dashboard] / ${prefix}trig`;
        } else if (targetCmd.name === "emojis" || targetCmd.name === "animatedemojis") {
          usageText = `${prefix}emojis [animated|static|all|raw|upload] / ${prefix}emjs upload / ${prefix}animatedemojis / ${prefix}emojid <emoji>`;
        } else if (targetCmd.name === "fileupload" || targetCmd.name === "uploadfile" || targetCmd.name === "file") {
          usageText = `${prefix}fileupload [#channel] [title] / ${prefix}fileupload channel <#channel> / ${prefix}uploadfile`;
        } else if (targetCmd.name === "morning" || targetCmd.name === "goodmorning" || targetCmd.name === "dailythought" || targetCmd.name === "thoughtoftheday") {
          usageText = `${prefix}morning [panel|enable|disable|channel|auto|ping|test|add|list] / ${prefix}goodmorning / /morning [subcommand]`;
        } else if (targetCmd.name === "dm" || targetCmd.name === "dms") {
          usageText = `${prefix}dm [on|off|status] / ${prefix}dms / /dm [action]`;
        } else if (targetCmd.name === "roleplay" || targetCmd.name === "rp" || targetCmd.name === "affinity") {
          usageText = `${prefix}rp [action|profile|duo|bio|marry|divorce|top|actions|routes] / ${prefix}roleplay / ${prefix}affinity <@user>`;
        } else if (targetCmd.name === "meme" || targetCmd.name === "memegen" || targetCmd.name === "caption" || targetCmd.name === "filter") {
          usageText = `${prefix}meme <template> [top text] | [bottom text] / ${prefix}caption <text> / ${prefix}filter <name>`;
        } else if (['arcade', 'casino', 'games', 'mines', 'crash', 'highlow', 'scratch', 'dice', 'zoo', 'zooshop', 'zoobuy', 'lootbox', 'zoodex', 'team', 'train', 'feedpet', 'renamepet', 'battle', 'lottery', 'rps', 'connect4', 'tictactoe', 'ttt', 'arcadestats'].includes(targetCmd.name)) {
          usageText = `${prefix}casino / ${prefix}mines [bet|free] [bombs] / ${prefix}zoo [shop|buy|sell|team|train|feed|rename|dex|top] / ${prefix}zooshop / ${prefix}zoobuy <pet> [qty] / ${prefix}lootbox <crate> / ${prefix}team / ${prefix}train / ${prefix}feedpet / ${prefix}battle [@user] [bet] / ${prefix}lottery [amt|draw] / ${prefix}crash <bet> / ${prefix}highlow <bet>`;
        } else if (targetCmd.name === "family" || targetCmd.name === "tree" || targetCmd.name === "marry" || targetCmd.name === "adopt" || targetCmd.name === "disown" || targetCmd.name === "divorce") {
          usageText = `${prefix}family [@user] / ${prefix}tree / ${prefix}marry @user [ring] / ${prefix}divorce / ${prefix}adopt @user / ${prefix}disown @user`;
        } else if (targetCmd.name === "soundboard" || targetCmd.name === "sfx" || targetCmd.name === "radio" || targetCmd.name === "uploadsound" || targetCmd.name === "stopsound") {
          usageText = `${prefix}soundboard / ${prefix}sounds / ${prefix}sfx <name> / ${prefix}radio [station] / ${prefix}uploadsound <name> <url> / ${prefix}stopsound`;
        } else if (targetCmd.name === "wiretap" || targetCmd.name === "feed") {
          usageText = `${prefix}wiretap <add|list|remove|check> / ${prefix}feed`;
        } else if (targetCmd.name === "persona") {
          usageText = `${prefix}persona <medical|tsundere|cyberpunk|butler|sensei|default|list> / /persona [name]`;
        } else if (targetCmd.name === "quarantine" || targetCmd.name === "qr" || targetCmd.name === "jail" || targetCmd.name === "isolate" || targetCmd.name === "freeze" || targetCmd.name === "detain") {
          usageText = `${prefix}quarantine <@user> [duration] [reason] / ${prefix}qr / ${prefix}q / ${prefix}jail / ${prefix}freeze / ${prefix}isolate / ${prefix}detain / /quarantine`;
        } else if (targetCmd.name === "unquarantine" || targetCmd.name === "unq" || targetCmd.name === "lift" || targetCmd.name === "unjail" || targetCmd.name === "unfreeze" || targetCmd.name === "release" || targetCmd.name === "pardon" || targetCmd.name === "free") {
          usageText = `${prefix}unquarantine <@user> / ${prefix}unq / ${prefix}lift / ${prefix}unjail / ${prefix}unfreeze / ${prefix}release / ${prefix}pardon / ${prefix}free / /unquarantine`;
        } else if (targetCmd.name === "serverstats" || targetCmd.name === "statsetup" || targetCmd.name === "vcstats") {
          usageText = `${prefix}serverstats <setup|refresh|config|disable> / ${prefix}statsetup / ${prefix}vcstats / /serverstats`;
        } else if (targetCmd.name === "stats") {
          usageText = `${prefix}stats [24h|7d|30d|all] / ${prefix}stats me / ${prefix}stats @user / ${prefix}stats <setup|refresh|config|disable> / /stats`;
        } else if (targetCmd.name === "serveroverview" || targetCmd.name === "so") {
          usageText = `${prefix}serveroverview [timeframe] / ${prefix}so [timeframe] / /serveroverview`;
        } else if (targetCmd.name === "givecoins" || targetCmd.name === "addcoins" || targetCmd.name === "spawncoins" || targetCmd.name === "ecoadd") {
          usageText = `${prefix}givecoins <amount> [@user] / ${prefix}addcoins / /givecoins`;
        } else if (targetCmd.name === "wordfilter" || targetCmd.name === "wf" || targetCmd.name === "filterwords" || targetCmd.name === "wordblacklist") {
          usageText = `${prefix}wordfilter add <phrase> / ${prefix}wordfilter remove <phrase> / ${prefix}wordfilter list / ${prefix}wf`;
        } else if (targetCmd.name === "bl" || targetCmd.name === "unbl" || targetCmd.name === "bllist" || targetCmd.name === "botban" || targetCmd.name === "botunban") {
          usageText = `${prefix}bl <@user|ID> [reason] / ${prefix}unbl <@user|ID> / ${prefix}bllist`;
        }
        const aliasesText = Array.isArray(targetCmd.aliases) && targetCmd.aliases.length > 0
          ? targetCmd.aliases.map(a => `\`${prefix}${a}\``).join(', ')
          : '`None`';

        let descContent = targetCmd.description || "No description provided.";
        const tagDragHelp = getTagDragHelpOverride(targetCmd.name, prefix);
        if (tagDragHelp) {
          usageText = tagDragHelp.usageText;
          descContent = tagDragHelp.descContent;
        } else if (targetCmd.name === "honeypot" || targetCmd.name === "trap" || targetCmd.name === "ghosttrap") {
          descContent = `Ghost Honeypot Sentinel - Configures invisible tripwire canary channels and roles with configurable counter-measures.\n\n` +
            `> -# <a:uptime:1552608831060844575> **__Ghost Honeypot Sentinel & Configurable Counter-Measures:__**\n` +
            `> ${BULLET_EMOJI} **Canary Decoy Channel:** Automatically creates \`#canary-trap-sentinel\` with @everyone denied ViewChannel. Invisible to humans, but visible to token scrapers and mass selfbots that enumerate internal channels.\n` +
            `> ${BULLET_EMOJI} **Configurable Punishment Strike:** Choose between Direct Ban (default), 28-Day Maximum Timeout, or Server Kick.\n` +
            `> ${BULLET_EMOJI} **Sub-10ms Direct Execution:** Dispatches single direct REST actions (\`Routes.guildBan\` or \`Routes.guildMember\`) in <10ms with zero lag and zero redundant role-stripping before enforcement.\n` +
            `> ${BULLET_EMOJI} **Interactive Dashboard Toggle:** The honeypot panel features a dedicated \`[Punishment: BAN / TIMEOUT / KICK]\` cycle button to switch punishments on the fly.\n` +
            `> ${BULLET_EMOJI} **Decoy Sentinel Role:** Tracks a canary role bound strictly to the database.\n\n` +
            `> -# **__Usage Syntax:__**\n` +
            `> ${BULLET_EMOJI} **Setup with Choice:** \`${prefix}honeypot setup [ban|timeout|kick]\` (e.g. \`${prefix}honeypot setup timeout\`)\n` +
            `> ${BULLET_EMOJI} **Slash Setup:** \`/honeypot setup [punishment: Direct Ban | 28-Day Maximum Timeout | Server Kick]\`\n` +
            `> ${BULLET_EMOJI} **Change Punishment:** \`${prefix}honeypot punish <ban|timeout|kick>\` or \`/honeypot punishment <action>\`\n` +
            `> ${BULLET_EMOJI} **Interactive Panel:** \`${prefix}honeypot\` (or \`${prefix}honeypot status\` / \`/honeypot panel\`)\n` +
            `> ${BULLET_EMOJI} **Disarm Trap:** \`${prefix}honeypot remove\` (or \`${prefix}honeypot disarm\` / \`/honeypot disarm\`)`;
        } else if (targetCmd.name === "sectrack" || targetCmd.name === "securitytrack" || targetCmd.name === "tracksec" || targetCmd.name === "antinuketrack" || targetCmd.name === "threattrack" || targetCmd.name === "shieldtrack" || targetCmd.name === "trackshield" || targetCmd.name === "secwatch" || targetCmd.name === "secradar" || targetCmd.name === "threatradar" || targetCmd.name === "secmonitor" || targetCmd.name === "guardtrack" || targetCmd.name === "trackops") {
          descContent = `Unified Security Telemetry & Tracking Matrix with Architectural Explanations across all defense layers.\n\n` +
            `> -# <a:uptime:1552608831060844575> **__Clearance & Access Control:__**\n` +
            `> ${BULLET_EMOJI} **Required Clearance:** \`Server Owner & Extra Owner\` (and Bot Owner).\n\n` +
            `> -# **__Command Activation & All 12 Aliases:__**\n` +
            `> ${BULLET_EMOJI} **Prefix Command:** \`${prefix}sectrack [overview|transport|wiretap|auth|recovery|shields]\`\n` +
            `> ${BULLET_EMOJI} **Aliases:** \`${prefix}securitytrack\`, \`${prefix}tracksec\`, \`${prefix}antinuketrack\`, \`${prefix}threattrack\`, \`${prefix}shieldtrack\`, \`${prefix}trackshield\`, \`${prefix}secwatch\`, \`${prefix}secradar\`, \`${prefix}threatradar\`, \`${prefix}secmonitor\`, \`${prefix}guardtrack\`, \`${prefix}trackops\`\n` +
            `> ${BULLET_EMOJI} **Slash Command:** \`/sectrack [view]\`\n\n` +
            `> -# **__Tracked Subsystems & Built-In Explanations:__**\n` +
            `> ${BULLET_EMOJI} **Transport (\`transport\`):** 12 warm Raw TLS \`TCP_NODELAY\` sockets, cached IPv4, strikes/aux ops, and live Discord \`X-RateLimit-*\` / 429 buckets.\n` +
            `> ${BULLET_EMOJI} **Wiretap & Combat (\`wiretap\`):** 0ms Audit Ring Buffer, \`raceFirstTruthy\` REST cooldowns, 2s burst counter, condemned IDs, and single-shot \`rawBan\` RTT.\n` +
            `> ${BULLET_EMOJI} **Auth & BotAdd (\`auth\`):** O(1) whitelist \`Set\`/\`Map\` index, \`_botWhitelistSets\`, strict Owner Bot-Add zero-immunity rule, and \`botInviterMap\`.\n` +
            `> ${BULLET_EMOJI} **Recovery & Snapshots (\`recovery\`):** RAM channel/role snapshots, \`markPendingSelfCreate\` markers, restoration queue depth, and incident logs.\n` +
            `> ${BULLET_EMOJI} **34 Shields & Sentinels (\`shields\`):** All 34 modules status, sentinel roles, 3.5s \`antiStrip\` alignment window, honeypot, and 2FA lock.`;
        } else if (targetCmd.name === "combatops" || targetCmd.name === "strikeops" || targetCmd.name === "strikemonitor" || targetCmd.name === "combattelemetry" || targetCmd.name === "combatmon" || targetCmd.name === "strikes") {
          descContent = `Anti-Nuke Combat Operations & Single-Strike Telemetry - Real-time combat telemetry, single-strike timeline breakdown, and socket benchmarks.\n\n` +
            `> -# <a:uptime:1552608831060844575> **__Clearance & Access Control:__**\n` +
            `> ${BULLET_EMOJI} **Required Clearance:** \`Server Owner & Extra Owner\` (and Bot Owner). Unauthorized users are strictly denied.\n\n` +
            `> -# **__Command Activation & Aliases:__**\n` +
            `> ${BULLET_EMOJI} **Prefix Command:** \`${prefix}combatops\` (Aliases: \`${prefix}strikeops\`, \`${prefix}strikemonitor\`, \`${prefix}combattelemetry\`, \`${prefix}combatmon\`, \`${prefix}strikes\`)\n` +
            `> ${BULLET_EMOJI} **Slash Command:** \`/combatops\`\n` +
            `> ${BULLET_EMOJI} **Related Dashboards:** \`${prefix}sectrack\`, \`${prefix}liveops combat\`\n\n` +
            `> -# **__Single-Strike Combat Architecture:__**\n` +
            `> ${BULLET_EMOJI} **Zero-Day Bot Eviction (<1ms):** Strict Owner/BotOwner-only unwhitelisted BotAdd; owner-added unwhitelisted bots retain zero immunity across all 34 shields.\n` +
            `> ${BULLET_EMOJI} **Sub-12ms Single-Hit Killshot:** Fires one direct \`PUT /bans\` payload over 12 pre-connected Raw TLS sockets with zero role-strip roundtrip overhead.\n` +
            `> ${BULLET_EMOJI} **Second Strike Annihilation:** Discord acknowledges ban in milliseconds; attacker's second destructive request is rejected with \`403 Forbidden\`.\n` +
            `> ${BULLET_EMOJI} **High-Velocity Socket Pool:** 16 Raw TLS + 8 HTTP/2 \`TCP_NODELAY\` sockets + 128 Undici keep-alive connections + live \`X-RateLimit\` bucket sharing.\n` +
            `> ${BULLET_EMOJI} **Intelligent Restoration Queue:** Restores deleted channels, roles, and permissions from RAM snapshots while yielding bandwidth to active strikes.`;
        } else if (targetCmd.name === "about" || targetCmd.name === "aboutathena" || targetCmd.name === "botabout" || targetCmd.name === "whoisathena") {
          descContent = `Learn about Athena Prime and its military-grade security & anti-nuke architecture.\n\n` +
            `> -# <a:uptime:1552608831060844575> **__Clearance & Access Control:__**\n` +
            `> ${BULLET_EMOJI} **Required Clearance:** \`Public (Everyone)\`. Available to all server members.\n\n` +
            `> -# **__Command Activation & Aliases:__**\n` +
            `> ${BULLET_EMOJI} **Prefix Command:** \`${prefix}about\` (Aliases: \`${prefix}aboutathena\`, \`${prefix}botabout\`, \`${prefix}whoisathena\`)\n` +
            `> ${BULLET_EMOJI} **Slash Command:** \`/about\`\n\n` +
            `> -# **__Core Architectural Highlights:__**\n` +
            `> ${BULLET_EMOJI} **Military-Grade Anti-Nuke:** Zero-Day bot eviction (<1ms), single-shot sub-12ms direct raw ban, 34 antinuke shields, and zero Discord native emoji compliance.\n` +
            `> ${BULLET_EMOJI} **High-Velocity Infrastructure:** 16 Raw TLS + 8 HTTP/2 + 128 Undici persistent sockets, IPv4-first DNS resolution, and raw TCP WebSocket packet wiretaps.\n` +
            `> ${BULLET_EMOJI} **Enterprise Profile:** Real-time cluster scope, node runtime, latency telemetry, and developer credentials.`;
        } else if (targetCmd.name === "botstats" || targetCmd.name === "botinfo" || targetCmd.name === "bi" || targetCmd.name === "binfo") {
          descContent = `Athena Prime System Intelligence, Statistics & Military-Grade Security Profile.\n\n` +
            `> -# <a:uptime:1552608831060844575> **__Clearance & Access Control:__**\n` +
            `> ${BULLET_EMOJI} **Required Clearance:** \`Public (Everyone)\`. Available to all server members.\n\n` +
            `> -# **__Command Activation & Aliases:__**\n` +
            `> ${BULLET_EMOJI} **Prefix Command:** \`${prefix}bi\` (Aliases: \`${prefix}botstats\`, \`${prefix}botinfo\`, \`${prefix}binfo\`)\n` +
            `> ${BULLET_EMOJI} **Slash Command:** \`/botstats\`\n\n` +
            `> -# **__Live Telemetry Metrics:__**\n` +
            `> ${BULLET_EMOJI} **Identity & Architecture:** Host runtime, gateway ping, active servers, total users, and loaded commands.\n` +
            `> ${BULLET_EMOJI} **Military-Grade Security:** 34 antinuke shields, <1ms zero-day bot eviction, sub-12ms Single-Hit Killshot, 16 Raw TLS + 8 HTTP/2 + 128 Undici pool, and RAM snapshots.\n` +
            `> ${BULLET_EMOJI} **System Footprint:** V8 heap consumption, host RAM, CPU topology, codebase line metrics, and emoji counts.`;
        } else if (targetCmd.name === "liveops" || targetCmd.name === "livemonitor" || targetCmd.name === "telemetry" || targetCmd.name === "sysmon" || targetCmd.name === "matrixmon" || targetCmd.name === "perfmon" || targetCmd.name === "mon") {
          descContent = `Real-Time LiveOps Telemetry Matrix - Real-time system monitoring, execution speeds, antinuke telemetry, and background daemons.\n\n` +
            `> -# <a:uptime:1552608831060844575> **__Clearance & Access Control:__**\n` +
            `> ${BULLET_EMOJI} **Required Clearance:** \`Server Owner & Extra Owner\` (and Bot Owner). Unauthorized users are strictly denied.\n\n` +
            `> -# **__Command Activation & Aliases:__**\n` +
            `> ${BULLET_EMOJI} **Prefix Command:** \`${prefix}liveops\` (Aliases: \`${prefix}livemonitor\`, \`${prefix}telemetry\`, \`${prefix}sysmon\`, \`${prefix}matrixmon\`, \`${prefix}perfmon\`, \`${prefix}mon\`)\n` +
            `> ${BULLET_EMOJI} **Slash Command:** \`/liveops [view: overview | speed | antinuke | voice | daemons]\`\n` +
            `> ${BULLET_EMOJI} **Direct View Jump:** \`${prefix}liveops speed\`, \`${prefix}liveops antinuke\`, \`${prefix}liveops combat\`, \`${prefix}liveops voice\`, \`${prefix}liveops daemons\`\n\n` +
            `> -# **__Live Telemetry Subsystems:__**\n` +
            `> ${BULLET_EMOJI} **Master Overview:** Realtime memory heap, RSS, external buffers, CPU user/system clock, Node.js event loop lag, SQLite WAL cache status, WebSocket heartbeat, and live REST HTTPS roundtrip ping.\n` +
            `> ${BULLET_EMOJI} **Combat & Strike Telemetry:** Single-strike timeline breakdown, 0ms wiretap, sub-12ms Single-Hit Killshot, 16 Raw TLS + 8 HTTP/2 + 128 Undici pool, and RAM condemned actors.\n` +
            `> ${BULLET_EMOJI} **Speed & Latencies:** Sub-10ms execution benchmarks for raw ban, channel lock, timeout, DB read/write, and audit log polling.\n` +
            `> ${BULLET_EMOJI} **Antinuke & Heuristics:** All 34 shields, burst tracker, zero-trust enforcement velocity, and hostile elimination stats.\n` +
            `> ${BULLET_EMOJI} **Voice Telemetry:** Active voice connections, audio pipeline latency, soundboard buffers, and channel sweepers.\n` +
            `> ${BULLET_EMOJI} **Storage & Daemons:** Background worker telemetry (auto-deploy watcher, backup sync, thought broadcaster, stats channels).`;
        } else if (targetCmd.name === "changelog" || targetCmd.name === "updates" || targetCmd.name === "changes" || targetCmd.name === "cl" || targetCmd.name === "release" || targetCmd.name === "notes") {
          descContent = `Athena Prime 5-Day Rolling Changelog & Release History - Real-time updates, optimizations, and security patches.\n\n` +
            `> -# <a:uptime:1552608831060844575> **__Clearance & Access Control:__**\n` +
            `> ${BULLET_EMOJI} **Required Clearance:** \`Extra Owner\` (and Server Owner / Bot Owner). Unauthorized users are strictly denied.\n\n` +
            `> -# **__Command Activation & Aliases:__**\n` +
            `> ${BULLET_EMOJI} **Prefix Command:** \`${prefix}changelog [page]\` (Aliases: \`${prefix}updates\`, \`${prefix}changes\`, \`${prefix}cl\`, \`${prefix}release\`, \`${prefix}notes\`)\n` +
            `> ${BULLET_EMOJI} **Slash Command:** \`/changelog [page: 1 to 5]\`\n` +
            `> ${BULLET_EMOJI} **Direct Page Jump:** \`${prefix}changelog 1\`, \`${prefix}changelog 2\`, \`${prefix}changelog 5\`\n\n` +
            `> -# **__5-Day Rolling Release Architecture:__**\n` +
            `> ${BULLET_EMOJI} **Page 1 (Today · 08 Nov 2026):** Sub-10ms direct ban velocity, configurable honeypot punishments (ban, timeout, kick), and LiveOps telemetry matrix.\n` +
            `> ${BULLET_EMOJI} **Page 2 (07 Nov 2026):** Flagship entertainment suites (Meme Lab, CV2 Arcade, Family Tree, Soundboard) & raw gateway wiretaps.\n` +
            `> ${BULLET_EMOJI} **Page 3 (06 Nov 2026):** Support ticket overhaul with transcript auto-exports & autonomous defense swarm.\n` +
            `> ${BULLET_EMOJI} **Page 4 (05 Nov 2026):** Components V2 borderless theme, symmetrical typography & animated beat navigation controls.\n` +
            `> ${BULLET_EMOJI} **Page 5 (04 Nov 2026):** Persistence sentinel roles (Athena Unbypassable/Firewall) & strict database Snowflake ID binding.\n\n` +
            `> -# **__Interactive Pagination:__**\n` +
            `> ${BULLET_EMOJI} Uses animated beat emojis for Previous, Latest/Home, Next, and Close controls with in-place container re-rendering.`;
        } else if (targetCmd.name === "togif" || targetCmd.name === "mp4togif" || targetCmd.name === "convertgif" || targetCmd.name === "gifconvert" || targetCmd.name === "vidtogif" || targetCmd.name === "v2g") {
          descContent = `Video to Animated GIF Converter - Convert any MP4, MOV, or WebM video file or URL into a high-quality animated looping GIF.\n\n` +
            `> -# <a:uptime:1552608831060844575> **__Clearance & Access Control:__**\n` +
            `> ${BULLET_EMOJI} **Required Clearance:** \`Extra Owner\` (and Server Owner / Bot Owner). Unauthorized users are strictly denied.\n\n` +
            `> -# **__Command Activation & Aliases:__**\n` +
            `> ${BULLET_EMOJI} **Prefix Command:** \`${prefix}togif [link]\` (or upload an MP4, or reply to a video with \`${prefix}togif\`)\n` +
            `> ${BULLET_EMOJI} **Aliases:** \`${prefix}mp4togif\`, \`${prefix}convertgif\`, \`${prefix}gifconvert\`, \`${prefix}vidtogif\`, \`${prefix}v2g\`\n` +
            `> ${BULLET_EMOJI} **Slash Command:** \`/togif [file: attachment] [url: link] [fps: 8-25] [duration: 1-30] [speed]\`\n\n` +
            `> -# **__Features & Pipeline:__**\n` +
            `> ${BULLET_EMOJI} **Dual-Pass Palette Generation:** Automatically generates a 256-color custom palette using Lanczos scaling for crystal-clear color fidelity.\n` +
            `> ${BULLET_EMOJI} **Supported Formats:** \`.mp4\`, \`.mov\`, \`.webm\`, \`.mkv\`, \`.avi\`, and Pinterest video links.\n` +
            `> ${BULLET_EMOJI} **Auto-Size Safeguard:** Automatically optimizes file sizes to stay under Discord's 10MB limit.`;
        } else if (targetCmd.name === "pinterest" || targetCmd.name === "pin") {
          descContent = `Extracts and downloads uncompressed original master-resolution images and MP4 videos from any Pinterest link or short URL (pin.it).\n\n` +
            `> -# **__Features & Pipeline:__**\n` +
            `> ${BULLET_EMOJI} **Full Master Resolution:** Automatically expands shortened \`pin.it\` redirects and upgrades 736x/564x preview thumbnails to uncompressed master quality (/originals/).\n` +
            `> ${BULLET_EMOJI} **Video & GIF Extraction:** Automatically extracts full MP4 videos (v.pinimg.com) and animated assets.\n` +
            `> ${BULLET_EMOJI} **1-Click Download Button:** Attaches an instant direct button to download the media asset directly to your device.\n` +
            `> ${BULLET_EMOJI} **Universal Cross-Bot Media Integration:** Any command with an image prompt or button (\`${prefix}welcome\`, \`${prefix}leave\`, \`${prefix}ticketpanel\`, \`${prefix}announce\`, \`${prefix}aiannounce\`, \`${prefix}autoreply\`, and Studio) accepts direct Pinterest links (\`pin.it\` or \`pinterest.com\`) and Athena will automatically extract and resolve the raw high-resolution media!\n\n` +
            `> -# **__Usage Syntax:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}pinterest <link>\` - Download media from Pinterest link.\n` +
            `> ${BULLET_EMOJI} \`${prefix}pin <link>\` - Short alias for quick downloads.\n` +
            `> ${BULLET_EMOJI} Reply to any Pinterest link with \`${prefix}pin\` to download it instantly.`;
        } else if (targetCmd.name === "welcome" || targetCmd.name === "leave") {
          descContent = `Interactive visual builder for join greetings and departures featuring borderless CV2 embeds, dynamic placeholders, and full media pipeline.\n\n` +
            `> -# **__Media & Universal Pinterest Support:__**\n` +
            `> ${BULLET_EMOJI} **Direct Pinterest Links:** Paste any Pinterest link (\`pin.it\` or \`pinterest.com/pin/...\`) into Image, Thumbnail, Author Icon, or Footer Icon modals — Athena automatically extracts the uncompressed master resolution media.\n` +
            `> ${BULLET_EMOJI} **MP4-to-GIF Conversion:** Video links are automatically converted into animated looping Discord GIFs.\n` +
            `> ${BULLET_EMOJI} **Dynamic Variables:** Full support for \`{membercount}\`, \`{ordinal}\`, \`{user}\`, \`{avatar}\`, \`{server}\`, and 15+ guild metadata tokens.\n\n` +
            `> -# **__Usage Syntax:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}${targetCmd.name}\` - Open the interactive visual configuration dashboard.`;
        } else if (targetCmd.name === "ticket" || targetCmd.name === "tickets" || targetCmd.name === "newticket") {
          descContent = `Full-featured support ticket system featuring dual text & voice channel provisioning, automated forensic transcript exports, and AI triage.\n\n` +
            `> -# <a:uptime:1552608831060844575> **__Dual Text & Voice Channel Provisioning:__**\n` +
            `> ${BULLET_EMOJI} **Paired Dual Rooms:** Every opened ticket automatically generates both a private text channel (\`ticket-XXXX\`) AND an associated private voice channel (\`Ticket XXXX VC\`).\n` +
            `> ${BULLET_EMOJI} **Synchronized Access:** Permissions are isolated strictly to the member and support staff across both text and voice.\n\n` +
            `> -# **__Forensic Transcript Auto-Export Engine:__**\n` +
            `> ${BULLET_EMOJI} **Pre-Deletion Message Extraction:** Extracts full chat history (up to 1,000 messages) into interactive HTML transcripts and UTF-8 TXT files.\n` +
            `> ${BULLET_EMOJI} **Multi-Party Dispatch:** Automatically sent to Server Owner DMs, Assigned Staff DMs, Closer DMs, Member DMs, and the dedicated log channel.\n` +
            `> ${BULLET_EMOJI} **Staff Pulse Quota Credit:** Resolving tickets automatically awards credit in Staff Pulse telemetry.\n\n` +
            `> -# **__Usage Syntax:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}ticket setup <#cat> <@staffRole> [ai_on]\` — Deploy basic ticket panel.\n` +
            `> ${BULLET_EMOJI} \`${prefix}ticket log <#channel>\` — Set automatic transcript archive channel.\n` +
            `> ${BULLET_EMOJI} \`${prefix}ticket export\` — Export live HTML/TXT transcript without closing.\n` +
            `> ${BULLET_EMOJI} \`${prefix}ticket claim\` — Claim active ticket (awards Staff Pulse quota).\n` +
            `> ${BULLET_EMOJI} \`${prefix}ticket lock | unlock\` — Lock/unlock member messaging in ticket.\n` +
            `> ${BULLET_EMOJI} \`${prefix}ticket add @user | remove @user\` — Grant or revoke member access.\n` +
            `> ${BULLET_EMOJI} \`${prefix}close\` — Resolve ticket, auto-export transcripts & delete channels.`;
        } else if (targetCmd.name === "close" || targetCmd.name === "ticketclose" || targetCmd.name === "resolve") {
          descContent = `Resolves and terminates an active support ticket, auto-exporting conversation transcripts before channel deletion.\n\n` +
            `> -# **__Transcript Auto-Export Engine:__**\n` +
            `> ${BULLET_EMOJI} **Interactive HTML Transcript:** Searchable conversation stream with avatars, markdown, and attachments.\n` +
            `> ${BULLET_EMOJI} **Plaintext UTF-8 Log:** Chronological archive with exact ISO timestamps and author IDs.\n` +
            `> ${BULLET_EMOJI} **Multi-Party Recipients:** Dispatches copies directly to Server Owner, Assigned Staff, Closer, and Member.\n` +
            `> ${BULLET_EMOJI} **Dedicated Archive:** Dispatches to the configured transcript log channel.\n` +
            `> ${BULLET_EMOJI} **Dual Channel Cleanup:** Deletes both the text channel and associated voice channel.\n\n` +
            `> -# **__Usage Syntax:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}close\` — Close and archive the current ticket.`;
        } else if (targetCmd.name === "ticketpanel") {
          descContent = `Interactive visual ticket panel deployment dashboard with AI triage, dual voice rooms, and custom media integration.\n\n` +
            `> -# **__Features & Architecture:__**\n` +
            `> ${BULLET_EMOJI} **Dual Text & Voice Channel Architecture:** Automatically provisions paired text and voice channels per ticket.\n` +
            `> ${BULLET_EMOJI} **Universal Pinterest Support:** Panel banner and thumbnail inputs support direct Pinterest links (\`pin.it\` & \`pinterest.com\`) with automatic uncompressed extraction.\n` +
            `> ${BULLET_EMOJI} **Smart AI Triage:** Classifies incoming inquiries into urgency tiers with staff executive summaries.\n` +
            `> ${BULLET_EMOJI} **Interactive Customization:** Buttons, dropdown reasons, target channels, transcript archive channels, and closing roles.\n\n` +
            `> -# **__Usage Syntax:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}ticketpanel\` - Open the interactive panel manager.`;
        } else if (targetCmd.name === "csay") {
          descContent = `Send your exact text (multi-line markdown + optional image) inside a clean borderless **Components V2 container**—no forced heading, divider, or footer.\n\n` +
            `> -# **__Features:__**\n` +
            `> ${BULLET_EMOJI} **Pure Container Output:** Preserves real newlines & \`\\n\` escapes and auto-chunks messages past 3,900 chars.\n` +
            `> ${BULLET_EMOJI} **Safe Image Uploads:** Re-uploads attached images before deleting your trigger message.\n` +
            `> ${BULLET_EMOJI} **Remote Guard:** Cross-server channel IDs are restricted to the **Bot Owner**.\n\n` +
            `> -# **__Usage Syntax:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}csay [#channel | id] <message>\` / \`/csay message:<text> [channel] [image]\`\n` +
            `> ${BULLET_EMOJI} **Aliases:** \`${prefix}sayc\`, \`${prefix}saycv2\`, \`${prefix}cv2say\`, \`${prefix}containersay\` • **Perms:** \`Manage Messages\`.`;
        } else if (targetCmd.name === "announce" || targetCmd.name === "aiannounce") {
          descContent = targetCmd.name === "announce"
            ? `Interactive announcement builder to craft, preview, publish, and **live-edit published announcements anytime**.\n\n` +
              `> -# **__Features & Live Editing:__**\n` +
              `> ${BULLET_EMOJI} **Edit Published Anytime:** Click **Edit Published** on the published card (persists across restarts), pick from recent announcements inside \`${prefix}announce\`, or run \`${prefix}announce edit <messageLink | messageId | #channel messageId>\` (works on older Athena announcements too!).\n` +
              `> ${BULLET_EMOJI} **Universal Pinterest Support:** Banners and thumbnails support direct Pinterest links (\`pin.it\` & \`pinterest.com\`) with automatic master extraction.\n` +
              `> ${BULLET_EMOJI} **Live Ephemeral Preview:** Test-render before publishing or saving edits in place.\n\n` +
              `> -# **__Usage Syntax:__**\n` +
              `> ${BULLET_EMOJI} \`${prefix}announce\` / \`/announce\` - Launch interactive builder & published picker.\n` +
              `> ${BULLET_EMOJI} \`${prefix}announce edit <messageLink | messageId | #channel messageId>\` / \`/announce edit:<target>\` - Live-edit any published announcement.\n` +
              `> ${BULLET_EMOJI} **Permissions:** \`Manage Messages\` or Extra Owner+.`
            : `Interactive AI announcement studio to craft, format, preview, and dispatch server broadcasts.\n\n` +
              `> -# **__Features & Media Support:__**\n` +
              `> ${BULLET_EMOJI} **Universal Pinterest Support:** Announcement banners and images support direct Pinterest links (\`pin.it\` & \`pinterest.com\`) with automatic master extraction.\n` +
              `> ${BULLET_EMOJI} **AI Polish & Formatting:** Converts rough notes into beautifully formatted broadcasts with custom emojis.\n` +
              `> ${BULLET_EMOJI} **Live Ephemeral Preview:** Preview your broadcast before sending it to the target channel.\n\n` +
              `> -# **__Usage Syntax:__**\n` +
              `> ${BULLET_EMOJI} \`${prefix}aiannounce [prompt] [#channel]\` - Launch AI announcement studio.`;
        } else if (targetCmd.name === "learn" || targetCmd.name === "lambda") {
          descContent = `Autonomous Self-Learning, Lambda AI Threat Autopsy & Defense Flaw Diagnostics engine.\n\n` +
            `> -# <a:uptime:1552608831060844575> **__Zero Security Disruption Guarantee:__**\n` +
            `> ${BULLET_EMOJI} **Deterministic Anti-Nuke Stays 100% Armed:** Enabling Learn mode NEVER stops, pauses, or weakens server security. All 34 antinuke tripwires (mass channel, role, ban, kick, timeout, onboarding, webhook, vanity, invite, soundboard, bot defense) remain armed at maximum sub-millisecond velocity.\n` +
            `> ${BULLET_EMOJI} **Parallel Intelligence Layer:** Autonomous Learning operates strictly in parallel to observe attack velocity, fingerprint hostile bot tokens, and diagnose defensive friction without adding lag.\n\n` +
            `> -# **__Autonomous Bot Self-Learning & Neural Autopsy:__**\n` +
            `> ${BULLET_EMOJI} **Rogue Bot Threat Profiling:** Automatically indexes destructive bot attacks, velocity spikes, and token compromise signatures into SQLite.\n` +
            `> ${BULLET_EMOJI} **Autonomous Defense Flaw Diagnosis:** If antinuke fails or is blocked from eliminating a hostile actor or rolling back damage, Athena autonomously analyzes the exact architectural flaw (Discord Role Hierarchy Inversion, Missing Core Permissions, Server Owner Immunity) and formulates step-by-step remediation fixes!\n` +
            `> ${BULLET_EMOJI} **Lambda AI Incident Autopsy:** Powered by Google Gemini 3.8 Flash Neural Pipeline to dissect attack vectors and generate professional forensic reports.\n\n` +
            `> -# **__Rate Limit & Emergency Resilience:__**\n` +
            `> ${BULLET_EMOJI} **Discord Rate Limits (429):** Identifies API congestion and shifts restoration into background ring buffers.\n` +
            `> ${BULLET_EMOJI} **Emergency Dispatch:** Automatically sends high-priority flaw alerts to the security log channel and DMs the Server Owner with the exact flaw reason and step-by-step fix.\n\n` +
            `> -# **__Subcommands & Directives:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}learn status\` (or \`${prefix}lambda\`) — Interactive Component V2 learning & flaw dashboard.\n` +
            `> ${BULLET_EMOJI} \`${prefix}learn help\` (or \`${prefix}lambda help\`) — Interactive Component V2 commands & architecture guidance.\n` +
            `> ${BULLET_EMOJI} \`${prefix}learn flaws\` — View historical defense block failures, root causes, and fixes.\n` +
            `> ${BULLET_EMOJI} \`${prefix}learn fix\` — Live server hierarchy & permission audit with immediate step-by-step fixes.\n` +
            `> ${BULLET_EMOJI} \`${prefix}learn analyze [id]\` — Deep Lambda Neural AI forensic breakdown of any threat signature.\n` +
            `> ${BULLET_EMOJI} \`${prefix}learn on / off\` — Toggle continuous autonomous self-learning.\n` +
            `> ${BULLET_EMOJI} \`${prefix}learn baseline\` — Audit staff accounts, elevated roles & webhooks to establish normal baselines.\n` +
            `> ${BULLET_EMOJI} \`${prefix}learn signatures\` — Display captured rogue bot fingerprints and velocity patterns.\n` +
            `> ${BULLET_EMOJI} \`${prefix}learn clear\` — Reset captured signature history.`;
        } else if (targetCmd.name === "dm" || targetCmd.name === "dms") {
          descContent = `Server-wide toggle for Athena direct message (DM) ping & mention notifications.\n\n` +
            `> -# **__Features & Controls:__**\n` +
            `> ${BULLET_EMOJI} **Stop Mention DM Spam:** Turn off automated direct messages Athena sends whenever members are tagged or mentioned across server channels.\n` +
            `> ${BULLET_EMOJI} **Keep Moderation Intact:** Official moderation notices (warns, timeouts, kicks, bans) and security strikes remain active and protected.\n` +
            `> ${BULLET_EMOJI} **Interactive Dashboard:** Use \`${prefix}dm\` to view live status with a 1-click toggle button.\n\n` +
            `> -# **__Usage Syntax:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}dm off\` — Disable tag/mention DM notifications across this server.\n` +
            `> ${BULLET_EMOJI} \`${prefix}dm on\` — Re-enable tag/mention DM notifications across this server.\n` +
            `> ${BULLET_EMOJI} \`${prefix}dm status\` (or \`${prefix}dm\`) — Open the interactive status panel.`;
        } else if (targetCmd.name === "voicerole") {
          descContent = `Automatically assigns a designated role to members the instant they connect to ANY voice channel, and strips it when they disconnect.\n\n` +
            `> -# **__Universal Scope:__**\n` +
            `> ${BULLET_EMOJI} Enforces role assignment & revocation for **ALL** entities: Server Owner, Bot Owner, Extra Owners, standard members, and integration bots.\n` +
            `> ${BULLET_EMOJI} Real-time live synchronization: instantly grants role to everyone sitting in VCs when configured, and instantly cleans up when disabled or when members leave.\n\n` +
            `> -# **__Subcommands & Syntax:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}voicerole\` - Open the interactive Components V2 Control Panel.\n` +
            `> ${BULLET_EMOJI} \`${prefix}voicerole <@role / ID / Name>\` - Bind a specific voice role.\n` +
            `> ${BULLET_EMOJI} \`${prefix}voicerole disable\` - Disable system & strip role from all active members.\n` +
            `> ${BULLET_EMOJI} \`/voicerole [role] [disable]\` - Slash command equivalent.`;
        } else if (targetCmd.name === "raidmode") {
          descContent = `Unified Server Raid Defense Matrix providing manual lockdown control and automated join-velocity burst detection.\n\n` +
            `> -# **__Subcommands & Directives:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}raidmode\` - Displays the live Server Raid Defense Matrix dashboard.\n` +
            `> ${BULLET_EMOJI} \`${prefix}raidmode on\` - Immediately locks down server, elevates verification to VERY HIGH (Phone Required), and auto-quarantines incoming accounts.\n` +
            `> ${BULLET_EMOJI} \`${prefix}raidmode off\` - Disengages lockdown, restores baseline verification level, and mass-releases quarantined members.\n` +
            `> ${BULLET_EMOJI} \`${prefix}raidmode auto on\` - Arms automated join-velocity burst detection.\n` +
            `> ${BULLET_EMOJI} \`${prefix}raidmode auto off\` - Disarms automated join-velocity burst detection.\n` +
            `> ${BULLET_EMOJI} \`${prefix}raidmode auto threshold <number>\` - Configures how many joins trigger the auto-shield (default: 8).\n` +
            `> ${BULLET_EMOJI} \`${prefix}raidmode auto window <seconds>\` - Configures time window in seconds (default: 5s).`;
        } else if (targetCmd.name === "weather" || targetCmd.name === "wtr") {
          descContent = `Live global weather reconnaissance with generated satellite world map projection and 3-day forecast.\n\n` +
            `> -# **__Features & Projection Engine:__**\n` +
            `> ${BULLET_EMOJI} **Universal Location Support:** Works for any location globally — city names, countries, coordinates, or Google Maps links.\n` +
            `> ${BULLET_EMOJI} **Google Maps Link Support:** Paste any Google Maps URL (\`https://maps.google.com/...\` or \`https://maps.app.goo.gl/...\`) and Athena will automatically extract and pinpoint the exact coordinates.\n` +
            `> ${BULLET_EMOJI} **Generated World Map:** Renders an Equirectangular satellite world map on Canvas with locked radar crosshairs, target beacon, and telemetry.\n` +
            `> ${BULLET_EMOJI} **Atmospheric Telemetry:** Current temperature (°C and °F), feels-like index, humidity, wind velocity and direction, UV index, pressure, and visibility.\n` +
            `> ${BULLET_EMOJI} **3-Day Meteorological Forecast:** Max/min temperatures and daily condition summaries.\n` +
            `> ${BULLET_EMOJI} **Solar & Lunar Telemetry:** Sunrise, sunset, and moon phase illumination.\n\n` +
            `> -# **__All Aliases & Usage Syntax:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}weather <city>\` / \`${prefix}wtr <city>\` - Quick weather search (e.g. \`${prefix}wtr London\`, \`${prefix}wtr Tokyo\`).\n` +
            `> ${BULLET_EMOJI} \`${prefix}climate <city>\` / \`${prefix}forecast <city>\` - Detailed regional meteorological forecast.\n` +
            `> ${BULLET_EMOJI} \`${prefix}temp <city>\` / \`${prefix}temperature <city>\` - Temperature and atmospheric condition lookup.\n` +
            `> ${BULLET_EMOJI} \`${prefix}wtr <coordinates>\` - Coordinate search (e.g. \`${prefix}wtr 13.0827, 80.2707\`).\n` +
            `> ${BULLET_EMOJI} \`${prefix}wtr <google_maps_url>\` - Extract weather directly from any Google Maps link.\n` +
            `> ${BULLET_EMOJI} \`/weather [location]\` - Slash command equivalent.`;
        } else if (targetCmd.name === "image" || targetCmd.name === "pic") {
          descContent = `Real-time web image search retrieving actual high-resolution pictures from the internet.\n\n` +
            `> -# **__Features & Intelligence:__**\n` +
            `> ${BULLET_EMOJI} **Real Web Pictures:** Queries live net search engines to retrieve actual authentic pictures matching any topic (e.g. \`cat\`, \`worldmap\`, \`fog\`, \`mist\`, \`car\`, \`cm of tn\`, \`biden\`).\n` +
            `> ${BULLET_EMOJI} **Multi-Page 70+ Pool & Fresh Batches:** Concurrently pools dozens of high-res pictures per search with automatic unblocked resolution.\n` +
            `> ${BULLET_EMOJI} **Interactive Pagination:** Browse results with \`◀ Previous\` and \`Next ▶\` buttons directly inside Discord.\n` +
            `> ${BULLET_EMOJI} **Random Shuffle Button:** Click \`[Random]\` to discover unexpected high-res pictures.\n` +
            `> ${BULLET_EMOJI} **1-Click Fresh Batch Button:** Click \`[Fresh Batch]\` to fetch brand new pictures on demand.\n` +
            `> ${BULLET_EMOJI} **Direct Source Link:** 1-click button to view the original full-resolution image on the hosting website.\n` +
            `> ${BULLET_EMOJI} **Fail-Safe Session Recovery:** Sessions never expire; Athena seamlessly re-queries in the background.\n` +
            `> ${BULLET_EMOJI} **Conversational AI Integration:** You can also ask Athena in chat (e.g. \`@Athena picture of cat\` or \`${prefix}ask give me a picture of biden\`) and Athena will automatically fetch and provide the picture.\n\n` +
            `> -# **__All Aliases & Usage Syntax:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}image <query>\` - Primary image search directive.\n` +
            `> ${BULLET_EMOJI} \`${prefix}pic <query>\` - Short quick-alias (e.g. \`${prefix}pic cat\`, \`${prefix}pic car\`).\n` +
            `> ${BULLET_EMOJI} \`${prefix}img <query>\` / \`${prefix}photo <query>\` - Visual media search aliases.\n` +
            `> ${BULLET_EMOJI} \`${prefix}picture <query>\` / \`${prefix}searchimg <query>\` - Descriptive net lookup aliases.\n` +
            `> ${BULLET_EMOJI} \`/image [query]\` - Slash command equivalent.`;
        } else if (targetCmd.name === "gif" || targetCmd.name === "findgif" || targetCmd.name === "klipy" || targetCmd.name === "tenor") {
          descContent = `Federated animated GIF search engine delivering high-resolution GIFs inside an accent borderless Components V2 container.\n\n` +
            `> -# **__Features & Intelligence:__**\n` +
            `> ${BULLET_EMOJI} **Multi-Route GIF Federation:** Queries KLIPY, Tenor, Giphy, OtakuGifs, and Nekos Best to discover authentic looping GIFs for any action, expression, meme, or keyword.\n` +
            `> ${BULLET_EMOJI} **Accent Borderless CV2 Container:** Formatted inside a dark rounded Discord Components V2 container with media gallery and full query metadata.\n` +
            `> ${BULLET_EMOJI} **Interactive Navigation Controls:** Browse results seamlessly with \`Prev\`, \`Next\`, and \`Random\` buttons.\n` +
            `> ${BULLET_EMOJI} **Fresh Batch Button:** Click \`[Fresh Batch]\` to retrieve brand new GIFs dynamically.\n` +
            `> ${BULLET_EMOJI} **Direct Link Button:** Instant 1-click button to view the original GIF URL directly.\n\n` +
            `> -# **__All Aliases & Usage Syntax:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}gif <need>\` - Primary GIF search directive (e.g. \`${prefix}gif cat dancing\`, \`${prefix}gif anime hug\`).\n` +
            `> ${BULLET_EMOJI} \`${prefix}findgif <query>\` / \`${prefix}searchgif <query>\` - Explicit discovery aliases.\n` +
            `> ${BULLET_EMOJI} \`${prefix}gifs <query>\` / \`${prefix}tenor <query>\` / \`${prefix}klipy <query>\` - Provider-direct search aliases.\n` +
            `> ${BULLET_EMOJI} \`/gif [query]\` - Slash command equivalent.`;
        } else if (targetCmd.name === "stock" || targetCmd.name === "market") {
          descContent = `Universal real-time stock, ETF, and cryptocurrency telemetry engine with terminal-grade Canvas charts, autonomous self-learning database, and market intelligence.\n\n` +
            `> -# **__Features & Telemetry Pipeline:__**\n` +
            `> ${BULLET_EMOJI} **Global Market Pulse Dashboard:** Run without arguments (\`${prefix}stock\` or \`${prefix}market\`) to generate a master 6-index overview (S&P 500, NASDAQ, Dow Jones, NIFTY 50, Bitcoin, Ethereum) plus mega-caps ticker tape.\n` +
            `> ${BULLET_EMOJI} **Individual Stock Telemetry Card:** Run with any ticker or company name (\`${prefix}stock NVDA\`, \`${prefix}stock TCS\`, \`${prefix}stock ZOMATO\`, \`${prefix}stock BTC\`) to generate a custom Canvas chart with smooth Bezier price curve, day range slider, 52-week range slider, volume, and sentiment gauge.\n` +
            `> ${BULLET_EMOJI} **Universal Global Market Resolution:** Resolves any publicly traded asset worldwide without forcing exchange extensions (Indian NSE/BSE like TCS, RELIANCE, INFY, TATAMOTORS, SBIN, SWIGGY; US tech titans NVDA, AAPL, TSLA; crypto BTC, ETH, SOL; commodities GOLD, CRUDE; and global indices).\n` +
            `> ${BULLET_EMOJI} **Autonomous Self-Learning & Auto-Updating Registry:** Automatically detects, indexes, and edits any new stock, recent IPO, or corporate ticker renaming (e.g. Zomato -> ETERNAL.NS, Tata Motors -> TMCV.NS, FB -> META) and permanently caches it in SQLite.\n` +
            `> ${BULLET_EMOJI} **Dynamic Multi-Currency Auto-Formatting:** Dynamically detects and formats quotes with appropriate currency symbols (₹ for INR, $ for USD, € for EUR, £ for GBP, ¥ for JPY).\n` +
            `> ${BULLET_EMOJI} **Interactive Components V2 Controls:** 1-click buttons to browse Symbols Directory, refresh quotes, run instant AI deep-dive breakdowns, and read financial news.\n\n` +
            `> -# **__All Aliases & Directives:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}stock [symbol]\` - Primary stock command.\n` +
            `> ${BULLET_EMOJI} \`${prefix}market\` / \`${prefix}stocks\` / \`${prefix}stockmarket\` - Global market overview shortcuts.\n` +
            `> ${BULLET_EMOJI} \`${prefix}ticker <symbol>\` / \`${prefix}share <symbol>\` / \`${prefix}shares <symbol>\` - Direct ticker lookup.\n` +
            `> ${BULLET_EMOJI} \`${prefix}symbols [query]\` - Universal symbol directory & search.\n` +
            `> ${BULLET_EMOJI} \`${prefix}stockai <query>\` - Ask Athena AI for detailed financial and earnings analysis.\n` +
            `> ${BULLET_EMOJI} \`${prefix}movers\` - Real-time market gainers and decliners.\n` +
            `> ${BULLET_EMOJI} \`${prefix}crypto [coin]\` - Dedicated cryptocurrency asset telemetry.\n` +
            `> ${BULLET_EMOJI} \`${prefix}stocknews [symbol]\` - Recent headlines and financial catalysts.\n` +
            `> ${BULLET_EMOJI} \`${prefix}stockchannel <set|disable|status|test>\` - Configure daily automated market upload channel.\n\n` +
            `> -# <a:uptime:1552608831060844575> **Risk Notice:** Athena can make mistakes. Market data may be delayed or estimated. Not financial advice. Always double check live data before investing.`;
        } else if (targetCmd.name === "stockai" || targetCmd.name === "stockexplain") {
          descContent = `AI-powered quantitative financial analyst providing in-depth market explanations, earnings breakdowns, and valuation concepts.\n\n` +
            `> -# **__Capabilities:__**\n` +
            `> ${BULLET_EMOJI} Injects live exchange prices and recent press headlines into query context.\n` +
            `> ${BULLET_EMOJI} Dissects macroeconomic trends, Federal Reserve rate decisions, technical levels, and earnings drivers.\n` +
            `> ${BULLET_EMOJI} Formats all responses in sleek grey markdown with clear bold-underlined headers.\n\n` +
            `> -# **__Usage Syntax:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}stockai why did tech drop today?\`\n` +
            `> ${BULLET_EMOJI} \`${prefix}stockai explain NVDA valuation\`\n` +
            `> ${BULLET_EMOJI} \`${prefix}stockexplain TSLA\`\n\n` +
            `> -# <a:uptime:1552608831060844575> **Risk Notice:** Athena can make mistakes. AI insights are for educational purposes only. Not financial advice. Always double check data.`;
        } else if (targetCmd.name === "stockchannel") {
          descContent = `Configures an automated channel for daily stock market intelligence briefings and high-resolution Canvas image uploads.\n\n` +
            `> -# **__Automated Dispatch System:__**\n` +
            `> ${BULLET_EMOJI} Automatically posts every morning at **09:30 AM EST (14:30 UTC)** coinciding with US Market Open.\n` +
            `> ${BULLET_EMOJI} Generates and attaches the high-resolution World Market Pulse dashboard image.\n` +
            `> ${BULLET_EMOJI} Strictly tracks and fetches channels via database Snowflake ID.\n\n` +
            `> -# **__Directives:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}stockchannel set <#channel>\` - Bind broadcast channel.\n` +
            `> ${BULLET_EMOJI} \`${prefix}stockchannel disable\` - Turn off automated daily upload.\n` +
            `> ${BULLET_EMOJI} \`${prefix}stockchannel test\` - Immediately post today's briefing to verify.\n` +
            `> ${BULLET_EMOJI} \`${prefix}stockchannel status\` - View current configuration.\n\n` +
            `> -# <a:uptime:1552608831060844575> **Risk Notice:** Athena can make mistakes. Market data may be delayed or estimated. Not financial advice. Always double check live data.`;
        } else if (targetCmd.name === "movers") {
          descContent = `Real-time market volatility and momentum scanner across mega-cap equities and major cryptocurrencies.\n\n` +
            `> -# **__Features & Intelligence:__**\n` +
            `> ${BULLET_EMOJI} **Top Gainers:** Identifies the strongest positive price velocity across global equities and crypto.\n` +
            `> ${BULLET_EMOJI} **Top Decliners:** Highlights major downward volatility and market pullbacks.\n` +
            `> ${BULLET_EMOJI} **Supporting Ecosystem:** Seamless integration with \`${prefix}stock <symbol>\`, \`${prefix}market\`, and \`${prefix}stockai <query>\`.\n\n` +
            `> -# **__All Aliases & Directives:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}movers\` - Full market gainers & decliners breakdown.\n` +
            `> ${BULLET_EMOJI} \`${prefix}topmovers\` / \`${prefix}gainers\` / \`${prefix}losers\` / \`${prefix}marketmovers\` - Direct aliases.\n\n` +
            `> -# <a:uptime:1552608831060844575> **Risk Notice:** Athena can make mistakes. Market data may be delayed or estimated. Not financial advice. Always double check live data.`;
        } else if (targetCmd.name === "crypto") {
          descContent = `Dedicated cryptocurrency market telemetry and Canvas price action charts.\n\n` +
            `> -# **__Features & Visual Telemetry:__**\n` +
            `> ${BULLET_EMOJI} **Widescreen Canvas Charts:** Generates high-resolution price action curves with 24h range, 52-week range, volume, and sentiment gauge.\n` +
            `> ${BULLET_EMOJI} **Universal Coin Support:** Supports Bitcoin (\`BTC\`), Ethereum (\`ETH\`), Solana (\`SOL\`), Dogecoin (\`DOGE\`), XRP, and 100+ crypto assets.\n` +
            `> ${BULLET_EMOJI} **Default Asset:** Running \`${prefix}crypto\` without arguments defaults to Bitcoin (BTC-USD).\n\n` +
            `> -# **__All Aliases & Directives:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}crypto [coin]\` - e.g. \`${prefix}crypto BTC\`, \`${prefix}crypto ETH\`, \`${prefix}crypto SOL\`\n` +
            `> ${BULLET_EMOJI} \`${prefix}btc\` / \`${prefix}eth\` / \`${prefix}coin <symbol>\` - Quick crypto shortcuts.\n\n` +
            `> -# <a:uptime:1552608831060844575> **Risk Notice:** Athena can make mistakes. Crypto markets are highly volatile. Not financial advice. Always double check live data.`;
        } else if (targetCmd.name === "stocknews") {
          descContent = `Real-time financial press wiretap aggregating breaking news and market catalysts.\n\n` +
            `> -# **__Features & Syndicate:__**\n` +
            `> ${BULLET_EMOJI} **Direct Publisher Links:** Real-time articles with direct links to verified financial press (Yahoo Finance, Bloomberg, Reuters, Motley Fool, MarketWatch).\n` +
            `> ${BULLET_EMOJI} **Targeted Ticker News:** Query news for any specific stock (\`${prefix}stocknews NVDA\`, \`${prefix}stocknews TSLA\`) or general market (\`${prefix}stocknews\`).\n` +
            `> ${BULLET_EMOJI} **Relative Timestamps:** Displays when articles were published (<t:...:R>).\n\n` +
            `> -# **__All Aliases & Directives:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}stocknews [symbol]\` - Primary news wiretap.\n` +
            `> ${BULLET_EMOJI} \`${prefix}marketnews\` / \`${prefix}financenews\` - General market news aliases.\n\n` +
            `> -# <a:uptime:1552608831060844575> **Risk Notice:** Athena can make mistakes. Market news is for informational purposes only. Always double check live data.`;
        } else if (targetCmd.name === "symbols" || targetCmd.name === "symbollist" || targetCmd.name === "tickers") {
          descContent = `Universal symbol directory, autonomous self-learning ticker registry, and real-time search covering every publicly traded asset worldwide.\n\n` +
            `> -# **__Primary & Aliases:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}symbols\`, \`${prefix}symbollist\`, \`${prefix}tickers\`, \`${prefix}tickerlist\`, \`${prefix}stocksymbols\`, \`${prefix}marketlist\`, \`${prefix}symlist\`, \`/symbols [query]\`.\n\n` +
            `> -# **__Interactive Categorized Directory:__**\n` +
            `> ${BULLET_EMOJI} **Overview Directory:** Master cross-asset directory of top world equities, tech giants, crypto assets, and benchmark indices.\n` +
            `> ${BULLET_EMOJI} **Trending & Newly Discovered Tickers:** Real-time newly listed IPOs, active movers, and ticker migrations auto-discovered and indexed in SQLite.\n` +
            `> ${BULLET_EMOJI} **India (NSE / BSE):** Benchmark indices (\`NIFTY\`, \`SENSEX\`, \`BANKNIFTY\`) and heavyweights (\`TCS\`, \`RELIANCE\`, \`INFY\`, \`TATAMOTORS\`, \`SBIN\`, \`ETERNAL\` [Zomato], \`SWIGGY\`, \`HYUNDAI\`).\n` +
            `> ${BULLET_EMOJI} **US Tech & AI Titans:** Mega-caps and semiconductor giants (\`NVDA\`, \`AAPL\`, \`MSFT\`, \`GOOGL\`, \`AMZN\`, \`META\`, \`TSLA\`, \`AMD\`, \`PLTR\`).\n` +
            `> ${BULLET_EMOJI} **Cryptocurrencies:** Major digital blockchain assets (\`BTC\`, \`ETH\`, \`SOL\`, \`BNB\`, \`XRP\`, \`DOGE\`, \`ADA\`, \`AVAX\`, \`LINK\`, \`SUI\`).\n` +
            `> ${BULLET_EMOJI} **Macro & Commodities:** Raw materials, international market indices & forex (\`GOLD\`, \`SILVER\`, \`CRUDE\`, \`NATGAS\`, \`NIKKEI\`, \`FTSE\`, \`DAX\`, \`USDINR\`, \`EURUSD\`).\n\n` +
            `> -# **__Dynamic Search & Telemetry Commands:__**\n` +
            `> ${BULLET_EMOJI} **Real-Time Live Search:** Run \`${prefix}symbols <query>\` or \`${prefix}symbols search <query>\` to instantly search global exchanges (e.g. \`${prefix}symbols Tata\`, \`${prefix}symbols Adani\`, \`${prefix}symbols Palantir\`, \`${prefix}symbols Zomato\`).\n` +
            `> ${BULLET_EMOJI} **Autonomous Background Sync:** Automatically queries and syncs trending tickers across Indian and US exchanges every 2 hours.\n` +
            `> ${BULLET_EMOJI} **1-Click Interactive Category Switcher:** Switch between Overview, Trending & New, India, US Tech, Crypto, and Macro categories via interactive buttons.\n\n` +
            `> -# <a:uptime:1552608831060844575> **Risk Notice:** Athena can make mistakes. Market data is for informational purposes only. Not financial advice. Always double check live data.`;
        } else if (targetCmd.name === "nifty" || targetCmd.name === "banknifty" || targetCmd.name === "sensex" || targetCmd.name === "niftyit" || targetCmd.name === "indiavix") {
          descContent = `Real-time Indian Benchmark Indices & Dalal Street telemetry engine with terminal-grade Canvas charts, Classic Pivot points (P, R1, S1), and interactive sector switches.\n\n` +
            `> -# **__Primary & Dedicated Sector Commands:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}nifty [50|bank|sensex|it|vix]\` - Primary Indian market benchmark terminal (defaults to NIFTY 50).\n` +
            `> ${BULLET_EMOJI} \`${prefix}banknifty\` (\`${prefix}niftybank\`, \`${prefix}bnifty\`) - Dedicated Bank Nifty index telemetry & banking sector health.\n` +
            `> ${BULLET_EMOJI} \`${prefix}sensex\` (\`${prefix}bse\`, \`${prefix}bsesensex\`) - Dedicated Bombay Stock Exchange Dalal Street 30 benchmark.\n` +
            `> ${BULLET_EMOJI} \`${prefix}niftyit\` (\`${prefix}itnifty\`, \`${prefix}cnxit\`) - Dedicated Nifty IT index & tech exporter telemetry.\n` +
            `> ${BULLET_EMOJI} \`${prefix}indiavix\` (\`${prefix}vixindia\`, \`${prefix}vix\`) - Dedicated India Volatility Index (Fear & Greed gauge).\n\n` +
            `> -# **__Canvas Cards & Analytical Telemetry:__**\n` +
            `> ${BULLET_EMOJI} **Custom Index Badges & Logos:** Official badges (\`N50\`, \`BNK\`, \`BSE\`, \`IT\`, \`VIX\`) and official NSE / BSE branding.\n` +
            `> ${BULLET_EMOJI} **Classic Pivot Points Calculation:** Live mathematical Intraday Pivot Points (\`P\`, \`R1\`, \`S1\`) derived from High, Low, and Close.\n` +
            `> ${BULLET_EMOJI} **Live Operational Market Hours Detector:** Pre-Market (09:00 - 09:15 IST), Regular Trading (09:15 - 15:30 IST), Post-Market (15:40 - 16:00 IST), and Off-Market/Weekend countdowns.\n` +
            `> ${BULLET_EMOJI} **Interactive 1-Click Buttons:** Switch between Nifty 50, Bank Nifty, Sensex, Nifty IT, and India VIX instantly.\n\n` +
            `> -# <a:uptime:1552608831060844575> **Risk Notice:** Athena can make mistakes. Index market data is for informational purposes only. Not financial advice.`;
        } else if (targetCmd.name === "health" || targetCmd.name === "audit") {
          descContent = `Runs a real-time security diagnostics and hierarchy health assessment on the server.\n\n` +
            `> -# **__Diagnostics Evaluated:__**\n` +
            `> ${BULLET_EMOJI} **Hierarchy Health:** Bot highest role position vs all other roles; alerts if any roles above Athena have dangerous permissions.\n` +
            `> ${BULLET_EMOJI} **Core Permissions:** Validates all 8 critical bot permissions (Admin, Manage Server, Manage Roles, Manage Channels, Ban, Kick, View Audit Log, Manage Webhooks).\n` +
            `> ${BULLET_EMOJI} **Defense Modules:** Reports master antinuke status, security state, raid mode, and auto-shield.\n` +
            `> ${BULLET_EMOJI} **Snapshot Integrity:** Reports ground-truth mapped channels, roles, and snapshot freshness.\n` +
            `> ${BULLET_EMOJI} **Persistence Roles:** Validates Athena Unbypassable and Athena Firewall.\n` +
            `> ${BULLET_EMOJI} **Audit Socket Latency:** Tests raw TLS undici keep-alive round-trip socket latency to Discord API.`;
        } else if (targetCmd.name === "security" || targetCmd.name === "antinuke") {
          descContent = `Master unbypassable security deployment, real-time threat neutralization, and incident telemetry engine.\n\n` +
            `> -# **__Core Antinuke Upgrades:__**\n` +
            `> ${BULLET_EMOJI} **API Rate Limit Priority:** 100% of Discord REST rate limits are strictly reserved for hostile elimination (single-shot \`rawBan\` via warm 12-socket raw TLS pool — zero role-strip delay). Zero restorations run during an active attack.\n` +
            `> ${BULLET_EMOJI} **Multi-Account Burst Auto-Lockdown:** 2-second global sliding window across all accounts. If coordinated bots trigger destructive acts, Athena instantly initiates emergency lockdown.\n` +
            `> ${BULLET_EMOJI} **Cascade Bot Inviter Punishment:** Automatically bans unauthorized inviters of rogue bots; any owner-added unwhitelisted bot stays at zero immunity.\n` +
            `> ${BULLET_EMOJI} **Role Member Restoration:** Infrastructure snapshots back up member role assignments; restored roles automatically re-assign members in parallel.\n` +
            `> ${BULLET_EMOJI} **Strict 3-Tier Queue Ordering:** Damage restoration executes strictly in topological order: Roles FIRST, Categories SECOND, Channels THIRD.\n` +
            `> ${BULLET_EMOJI} **Vanity URL Tampering Guard:** Instant interception and automatic reclaim via raw TLS if an attacker modifies or steals the server vanity code.\n\n` +
            `> -# **__Subcommands & Directives:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}security enable all\` - One-click deployment of all 34 antinuke modules, persistence roles, and dashboard.\n` +
            `> ${BULLET_EMOJI} \`${prefix}security disable all\` - Forcibly disable security system (requires 2FA Gmail authorization).\n` +
            `> ${BULLET_EMOJI} \`${prefix}security status\` - Real-time active/offline matrix view across all 32 security modules.\n` +
            `> ${BULLET_EMOJI} \`${prefix}security records\` - Live forensic incident audit stream of neutralized threats, execution speeds, and automatic rollbacks.\n` +
            `> ${BULLET_EMOJI} \`${prefix}security disable <module>\` - Disable a specific security module.\n` +
            `> ${BULLET_EMOJI} \`${prefix}security enable <module>\` - Enable a specific security module.`;
        } else if (targetCmd.name === "entry" || targetCmd.name === "gate" || targetCmd.name === "screening" || targetCmd.name === "gatekeeper") {
          descContent = `Server Join Application, Screening Gatekeeper & Remote DM Review System.\n\n` +
            `> -# **__Core Gatekeeper Features:__**\n` +
            `> ${BULLET_EMOJI} **Dedicated Screening Gate:** Blocks unauthorized new joiners with temporary quarantine holding roles until staff approve their application.\n` +
            `> ${BULLET_EMOJI} **Customizable Questionnaire Modal:** Collects applicant answers using interactive Discord modal dialogs before submitting for review.\n` +
            `> ${BULLET_EMOJI} **Dual-Channel Architecture:** Separate public application portal and internal staff review channel.\n` +
            `> ${BULLET_EMOJI} **Dual-Tier Review System:** Designated Extra Owners and the Server Owner review and accept/deny applications within their server. Bot Owners have **Universal Remote DM Review** to accept or deny applicants across ANY server in real time via DM interactive cards.\n\n` +
            `> -# **__Server Configuration Subcommands (Extra Owners / Server Owner):__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}entry deploy [#channel]\` - Deploys the interactive "Submit Join Application" button panel.\n` +
            `> ${BULLET_EMOJI} \`${prefix}entry channel <#channel>\` - Sets the public gate channel where new members submit applications.\n` +
            `> ${BULLET_EMOJI} \`${prefix}entry log <#channel>\` - Sets the internal staff review channel for pending applications.\n` +
            `> ${BULLET_EMOJI} \`${prefix}entry role <@role>\` - Sets the verified role automatically granted when an applicant is accepted.\n` +
            `> ${BULLET_EMOJI} \`${prefix}entry holding <@role|none>\` - Sets or clears the temporary quarantine holding role assigned upon joining.\n` +
            `> ${BULLET_EMOJI} \`${prefix}entry questions\` - Displays or modifies the application questions.\n` +
            `> ${BULLET_EMOJI} \`${prefix}entry enable\` / \`${prefix}entry disable\` - Toggles the server entry gate on or off.\n\n` +
            `> -# **__Review & Remote Processing Subcommands:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}entry list [all|<guildId>]\` - Lists pending applications under review.\n` +
            `> ${BULLET_EMOJI} \`${prefix}entry accept <userId> [guildId] [reason]\` - Accepts applicant, assigns verified role, removes holding role, and notifies member.\n` +
            `> ${BULLET_EMOJI} \`${prefix}entry deny <userId> [guildId] [reason]\` - Rejects application, notifies user with reason, and removes them from the server.\n` +
            `> ${BULLET_EMOJI} \`${prefix}entry remote <on|off>\` - *(Bot Owner Only)* Enables/disables live DM review delivery cards across all servers.`;
        } else if (targetCmd.name === "records" || targetCmd.name === "incidents") {
          descContent = `Real-time security live audit & incident telemetry stream.\n\n` +
            `> -# **__Features & Telemetry:__**\n` +
            `> ${BULLET_EMOJI} Displays all intercepted threats in real time with relative timestamps (<t:...:R>).\n` +
            `> ${BULLET_EMOJI} Shows perpetrator tag, user ID, countermeasure verdict (BAN_APPLIED, ROLES_STRIPPED), and strike latency in ms.\n` +
            `> ${BULLET_EMOJI} Reports automatic channel/category recreation and permission rollbacks.\n` +
            `> ${BULLET_EMOJI} Interactive components: Page navigation (Previous / Next), live Refresh, and Clear History.`;
        } else if (targetCmd.name === "dashboard" || targetCmd.name === "hud") {
          descContent = `Flagship Athena Prime Tactical Command Center, Interactive All-Command Finder & Server Configuration Hub.\n\n` +
            `> -# **__Features & Defense Integration:__**\n` +
            `> ${BULLET_EMOJI} **Unified Command Center:** Merges Bot Telemetry (Heap, Ping, Clusters), Guild Operations, Config Posture, and DEFCON Security.\n` +
            `> ${BULLET_EMOJI} **All-Command & Alias Finder:** Search all 390+ commands & 1,400+ aliases via modal or browse 25 suites right inside Discord or Web Armory.\n` +
            `> ${BULLET_EMOJI} **Live Quick Configuration Hub:** Toggle Anti-GhostPing, AutoMod shields, Raid Auto-Shield, Auto VC Status, and AutoNick or edit Prefix/Accent/Warn Caps + open the Web Control Plane in one click.\n\n` +
            `> -# **__Usage Syntax:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}dashboard\` - Open the all-inclusive Unified Command Center.\n` +
            `> ${BULLET_EMOJI} \`${prefix}dashboard cmds [query]\` - Jump straight into searchable Command Finder.\n` +
            `> ${BULLET_EMOJI} \`${prefix}dashboard config\` - Jump straight into Quick Server Configurator.\n` +
            `> ${BULLET_EMOJI} \`${prefix}hud [telemetry|server|defcon]\` - Open the mode-based War-Room HUD.\n` +
            `> ${BULLET_EMOJI} \`${prefix}omni\` / \`${prefix}commandcenter\` - Quick aliases for the command center.`;
        } else if (targetCmd.name === "emergency" || targetCmd.name === "endemergency" || targetCmd.name === "panic") {
          descContent = `Ultra-fast emergency panic protocol that immediately strips permissions, hides all public channels, and locks down the server.\n\n` +
            `> -# **__Execution & Architecture:__**\n` +
            `> ${BULLET_EMOJI} **Immediate Blackout:** Denies \`ViewChannel\` across all channels for \`@everyone\`.\n` +
            `> ${BULLET_EMOJI} **Micro-Batched REST Engine:** Modifies permissions concurrently in chunks of 8 (~1.2s execution) without triggering 429 rate limits.\n` +
            `> ${BULLET_EMOJI} **Phone Verification Shield:** Automatically elevates server verification level to Phone Required.\n` +
            `> ${BULLET_EMOJI} **Zero-Loss Bitmask Snapshot:** Stores exact channel permissions in database memory before alterations for 100% clean recovery.\n\n` +
            `> -# **__Usage Syntax & Subcommands:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}panic\` / \`${prefix}emergency\` - Engage total server emergency blackout.\n` +
            `> ${BULLET_EMOJI} \`${prefix}unpanic\` / \`${prefix}endemergency\` / \`${prefix}panic off\` - Lift emergency blackout and restore all channels.`;
        } else if (targetCmd.name === "lockdown" || targetCmd.name === "unlockdown") {
          descContent = `Tiered One-Click Panic Lockdown with parallel batched channel execution (~1.2s speed) and database bitmask recovery.\n\n` +
            `> -# **__Lockdown Tiers:__**\n` +
            `> ${BULLET_EMOJI} **Tier 1 (Soft Lockdown):** Denies \`SendMessages\`, thread creation, and voice \`Speak\` across all public channels.\n` +
            `> ${BULLET_EMOJI} **Tier 2 (Medium Lockdown):** Tier 1 + Denies reactions, attachments, application commands + arms Raid Mode + Phone Verification.\n` +
            `> ${BULLET_EMOJI} **Tier 3 (Nuclear Lockdown):** Total server blackout (denies \`ViewChannel\` across all public channels).\n\n` +
            `> -# **__Usage Syntax:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}lockdown <1|2|3>\` - Engage specified panic lockdown tier.\n` +
            `> ${BULLET_EMOJI} \`${prefix}unlockdown\` / \`${prefix}lockdown off\` - Restore exact pre-lockdown channel permissions from DB snapshot in ~1.2s.`;
        } else if (targetCmd.name === "chess" || targetCmd.name === "chessgame") {
          descContent = `Interactive Grandmaster Chess Engine Matrix featuring 11 advanced AI engines, PvP matches, themes & real-time board rendering.\n\n` +
            `> -# **__The 11 Chess Engines & Personalities:__**\n` +
            `> ${BULLET_EMOJI} **Stockfish 16.1 (Ultra GM • 3550 ELO):** Peak open-source calculation at depth 15.\n` +
            `> ${BULLET_EMOJI} **Mittens 🐾 (Menace Cat • 3600+ ELO):** Sinister Chess.com cat bot with terrifying philosophical quotes on every move.\n` +
            `> ${BULLET_EMOJI} **AlphaZero (DeepMind • 3500 ELO):** Intuitive neural sacrifices & positional piece activity.\n` +
            `> ${BULLET_EMOJI} **Torch 1.0 (Chess.com • 3420 ELO):** Relentless king hunting and central breakthroughs.\n` +
            `> ${BULLET_EMOJI} **Leela Chess Zero (LCZero • 3450 ELO):** Self-learning neural net with suffocating positional squeeze.\n` +
            `> ${BULLET_EMOJI} **Stockfish 15 (GM • 3200 ELO):** High-speed classic NNUE engine calculating razor-sharp lines.\n` +
            `> ${BULLET_EMOJI} **Komodo Dragon 3.3 (World Champ • 3350 ELO):** Blends positional mastery and dynamic counterplay.\n` +
            `> ${BULLET_EMOJI} **Magnus Carlsen AI (Champion • 2882 ELO):** Emulates the GOAT's endgame grinding and zero-counterplay squeeze.\n` +
            `> ${BULLET_EMOJI} **Hikaru Nakamura AI (Blitz King • 2875 ELO):** Lightning-fast tactical fireworks and venomous king attacks.\n` +
            `> ${BULLET_EMOJI} **Stockfish 11 (Master • 2500 ELO):** Accessible club-level classical engine.\n` +
            `> ${BULLET_EMOJI} **Martin (Chess.com Coach • 250 ELO):** Beloved goofy dad bot with 65% blunder rate and hilarious dad jokes.\n\n` +
            `> -# **__Public Execution & Subcommands:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}chess ai [bot]\` — Challenge an AI engine directly (\`!chess ai mittens\`, \`!chess ai torch\`, \`!chess ai alphazero\`, etc.) \`[Public]\`\n` +
            `> ${BULLET_EMOJI} \`${prefix}chess engine\` (or \`!chess bot\`) — Interactive dropdown selector to choose active chess engine \`[Public]\`\n` +
            `> ${BULLET_EMOJI} \`${prefix}chess @user\` — Challenge a friend to a live PvP match \`[Public]\`\n` +
            `> ${BULLET_EMOJI} \`${prefix}chess theme\` — Select from 20 aesthetic board styles (Walnut, Glass, Neon, Retro, etc.) \`[Public]\`\n` +
            `> ${BULLET_EMOJI} \`${prefix}chess stop\` — Resign or terminate active match \`[Public]\`\n` +
            `> ${BULLET_EMOJI} Move by simply typing standard algebraic (\`e4\`, \`Nf3\`), UCI (\`e7e5\`), or castling (\`O-O\`) in chat!`;
        } else if (targetCmd.name === "autoreply" || targetCmd.name === "ar" || targetCmd.name === "customreply") {
          descContent = `Interactive server auto-reply manager with accent borderless CV2 embeds, dynamic variables, and media support.\n\n` +
            `> -# **__Features & Capabilities:__**\n` +
            `> ${BULLET_EMOJI} **Accent Borderless CV2 Embeds:** Delivers rich responses formatted with server theme colors and clean modern borders.\n` +
            `> ${BULLET_EMOJI} **Universal Media Support:** Direct support for GIFs and Pinterest links (\`pin.it\` & \`pinterest.com\`) with uncompressed media resolution.\n` +
            `> ${BULLET_EMOJI} **Dynamic Placeholders:** Supports \`{user}\`, \`{server}\`, \`{count}\`, \`{channel}\`, \`{avatar}\`, and more.\n` +
            `> ${BULLET_EMOJI} **Clearance Policy:** Strictly restricted to Extra Owners, the Server Owner, or the Bot Owner.\n\n` +
            `> -# **__Usage Syntax:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}ar dashboard\` (or \`${prefix}ar\`) - Opens the interactive Auto-Reply Control Matrix.\n` +
            `> ${BULLET_EMOJI} \`${prefix}ar add <keyword> <reply>\` - Quickly register an automated keyword reply \`[Extra Owner]\`.\n` +
            `> ${BULLET_EMOJI} \`${prefix}ar edit <keyword> <reply>\` - Edit an existing auto-reply response \`[Extra Owner]\`.\n` +
            `> ${BULLET_EMOJI} \`${prefix}ar remove <keyword>\` - Delete a keyword auto-reply \`[Extra Owner]\`.\n` +
            `> ${BULLET_EMOJI} \`${prefix}ar list\` - List all active auto-replies in the server.`;
        } else if (targetCmd.name === "trigger" || targetCmd.name === "trig") {
          descContent = `Interactive server trigger word responder dashboard with sleek Components V2 UI, capacity progress bar, and 4 advanced automation modules.\n\n` +
            `> -# **__Trigger Response Dashboard:__**\n` +
            `> ${BULLET_EMOJI} **Sleek Progress Bar:** Real-time capacity progress meter visualizing trigger allocation.\n` +
            `> ${BULLET_EMOJI} **Metrics Tracked:** Server trigger count vs 50-slot capacity, global network auto-responses, and synchronization state.\n\n` +
            `> -# **__The 4 Advanced Trigger Engines:__**\n` +
            `> ${BULLET_EMOJI} **Ghost / Auto-Destruct (\`ghost:<sec>\`):** Automatically purges response after N seconds to prevent channel clutter.\n` +
            `> ${BULLET_EMOJI} **Bounty XP Rewards (\`xp:<amount>\` & \`maxclaims:<limit>\`):** Awards dynamic XP to the first N users who trigger the response.\n` +
            `> ${BULLET_EMOJI} **Time / Clock Variant (\`time:<morning|day|night|weekend>\`):** Daypart-dependent response matching current server clock.\n` +
            `> ${BULLET_EMOJI} **Audience & Tier Adaptive (\`audience:<newbie|booster|staff>\`):** Personalizes responses based on user tenure, booster status, or staff tier.\n\n` +
            `> -# **__Cross-Action Synergy:__**\n` +
            `> ${BULLET_EMOJI} **Dual-Action Emoji Reaction Synergy (\`reaction:<emoji>\`):** Reacts with custom/unicode emoji on the triggering message while responding.\n` +
            `> ${BULLET_EMOJI} **Staff Alert Mirroring (\`mirror:<#channel>\`):** Escalates emergency keywords directly to staff channels in real time.\n\n` +
            `> -# **__Usage Syntax:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}trigger\` - Open the interactive Response Matrix Dashboard.\n` +
            `> ${BULLET_EMOJI} \`${prefix}trigger create <match> | <response>\` - Simple & fast usual setup.\n` +
            `> ${BULLET_EMOJI} \`${prefix}trigger <match> | <response>\` - Direct shortcut.\n` +
            `> ${BULLET_EMOJI} \`${prefix}trigger delete <match>\` - Remove trigger \`[Extra Owner]\`.\n` +
            `> ${BULLET_EMOJI} \`${prefix}trigger list\` - Public list of configured triggers.`;
        } else if (targetCmd.name === "emojis" || targetCmd.name === "animatedemojis" || targetCmd.name === "emojilist") {
          descContent = `Interactive server emoji explorer, raw ID extractor, file publisher, and copyable asset terminal.\n\n` +
            `> -# **__Features & Capabilities:__**\n` +
            `> ${BULLET_EMOJI} **File Upload & Publisher (\`!emjs upload\`):** Upload any \`.exe\`, \`.zip\`, or \`.json\` file using the bot to your designated channel formatted as a sleek Components V2 container card with a note/title above.\n` +
            `> ${BULLET_EMOJI} **Designated Upload Channel:** Set a default upload channel with \`!emjs upload channel <#channel>\` so files auto-post directly there without mentioning channels.\n` +
            `> ${BULLET_EMOJI} **2-Minute Interactive Collector:** Run \`!emjs upload\` and the bot will wait up to 2 minutes for your file attachment and optional note/title if not attached initially.\n` +
            `> ${BULLET_EMOJI} **Batch Emoji Importer (\`!emjs import\`):** Batch import emojis into your server's emoji inventory slots from JSON manifests or ZIP/EXE archives.\n` +
            `> ${BULLET_EMOJI} **Raw String Extraction:** Formats all animated emojis as \`<a:name:id>\` and static emojis as \`<:name:id>\` for instant copy-pasting.\n` +
            `> ${BULLET_EMOJI} **Dual View Modes:** Toggle between rich UI preview (with icons & direct CDN download links) and Raw Copy mode (codeblocks with select-all).\n` +
            `> ${BULLET_EMOJI} **Direct Inspector:** Inspect any emoji by mention (\`<:name:id>\`), ID, or name to reveal source server, high-res download, and creation date.\n` +
            `> ${BULLET_EMOJI} **Export Tool:** One-click download of all server emojis as a plain \`.txt\` file.\n` +
            `> ${BULLET_EMOJI} **Clearance Policy:** Strictly reserved for the **Server Owner**, designated **Extra Owners**, and **Bot Owner**.\n\n` +
            `> -# **__Usage Syntax:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}emjs upload [#channel] [title/note]\` - Upload a .exe, .zip, or .json file to the designated channel with a title/note \`[Server Owner / Extra Owner]\`.\n` +
            `> ${BULLET_EMOJI} \`${prefix}emjs upload channel <#channel>\` - Set or view the designated channel for file uploads \`[Server Owner / Extra Owner]\`.\n` +
            `> ${BULLET_EMOJI} \`${prefix}emjs import\` - Batch import custom emojis into server emoji slots \`[Server Owner / Extra Owner]\`.\n` +
            `> ${BULLET_EMOJI} \`${prefix}emojis\` (or \`${prefix}emjs\`) - Open the Animated Emoji Matrix \`[Server Owner]\`.\n` +
            `> ${BULLET_EMOJI} \`${prefix}emojis static\` - View all static emojis in the server.\n` +
            `> ${BULLET_EMOJI} \`${prefix}emojis all\` - View all emojis in the server.\n` +
            `> ${BULLET_EMOJI} \`${prefix}emojis raw\` - Direct copyable codeblock with raw emoji strings.\n` +
            `> ${BULLET_EMOJI} \`${prefix}emojid <emoji/id/name>\` - Inspect a specific emoji's details and raw ID.`;
        } else if (targetCmd.name === "fileupload" || targetCmd.name === "uploadfile" || targetCmd.name === "file") {
          descContent = `Upload and publish any file (.exe, .zip, .json, etc.) using the bot to your designated channel inside an accentborderless container with a custom title or note.\n\n` +
            `> -# **__Features & Capabilities:__**\n` +
            `> ${BULLET_EMOJI} **Step-by-Step Guided Wizard:** 1) Upload file -> 2) Choose title or note (optional, skip to use file name) -> 3) Choose target channel via \`#channel\` or channel ID.\n` +
            `> ${BULLET_EMOJI} **Accentborderless Container Card:** Renders each file inside a sleek borderless card featuring the title/note, divider, and native file component.\n` +
            `> ${BULLET_EMOJI} **Universal File Support:** Upload any file type (.exe, .zip, .json, .rar, .7z, etc.).\n` +
            `> ${BULLET_EMOJI} **Designated Channel Routing:** Bind a default channel using \`${prefix}fileupload channel <#channel>\` to auto-dispatch without mentioning channels.\n` +
            `> ${BULLET_EMOJI} **Clearance Policy:** Strictly reserved for the **Server Owner**, designated **Extra Owners**, and **Administrators**.\n\n` +
            `> -# **__Usage Syntax:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}fileupload / !uploadfile / !file upload\` - Start the 3-step interactive file upload wizard \`[Server Owner / Extra Owner]\`.\n` +
            `> ${BULLET_EMOJI} \`${prefix}fileupload channel <#channel>\` - Set or view the designated channel for file uploads \`[Server Owner / Extra Owner]\`.`;
        } else if (targetCmd.name === "morning" || targetCmd.name === "goodmorning" || targetCmd.name === "dailythought" || targetCmd.name === "thoughtoftheday") {
          descContent = `Automatically dispatches pleasant, uplifting morning reflections and thoughts of the day to your server at a unique, randomized morning time every single day.\n\n` +
            `> -# **__Features & Scheduling:__**\n` +
            `> ${BULLET_EMOJI} **Per-Server Randomized Time:** Each server calculates its own independent, randomized morning dispatch time between **07:00 AM and 10:59 AM** that changes every morning.\n` +
            `> ${BULLET_EMOJI} **Auto-Detect Active Chat:** Detects where members chat the most and dynamically posts the morning thought there (\`${prefix}morning auto\`).\n` +
            `> ${BULLET_EMOJI} **Target Channel Binding:** Alternatively locks morning reflections to a specific channel by ID (\`${prefix}morning channel <#channel>\`).\n` +
            `> ${BULLET_EMOJI} **Notification Ping:** Configure ping behavior to \`none\`, \`@here\`, or a custom role (\`${prefix}morning ping [none|here|@role]\`).\n` +
            `> ${BULLET_EMOJI} **Curated & Custom Library:** Includes 60+ uplifting thoughts, plus support for unlimited custom server quotes (\`${prefix}morning add <thought>\`).\n` +
            `> ${BULLET_EMOJI} **Interactive Control Panel:** Full dashboard with 1-click buttons and modal editors (\`${prefix}morning\`).\n\n` +
            `> -# **__Usage Syntax:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}morning / ${prefix}goodmorning / ${prefix}morning panel\` - Open the interactive morning control dashboard.\n` +
            `> ${BULLET_EMOJI} \`${prefix}morning enable / disable\` - Toggle automatic morning delivery on/off.\n` +
            `> ${BULLET_EMOJI} \`${prefix}morning auto\` - Enable auto-detection to post in the text channel where most members chat.\n` +
            `> ${BULLET_EMOJI} \`${prefix}morning channel <#channel>\` - Lock morning messages to a specific text channel by ID.\n` +
            `> ${BULLET_EMOJI} \`${prefix}morning ping <none|here|@role>\` - Change ping behavior (none, @here, or custom role).\n` +
            `> ${BULLET_EMOJI} \`${prefix}morning footer <text|reset>\` - Customize card footer text or reset to default.\n` +
            `> ${BULLET_EMOJI} \`${prefix}morning test\` - Dispatch an immediate test thought card to preview the output.\n` +
            `> ${BULLET_EMOJI} \`${prefix}morning add <thought>\` - Add a custom pleasant quote to your server's rotation.\n` +
            `> ${BULLET_EMOJI} \`${prefix}morning list\` - Display custom server quotes.`;
        } else if (targetCmd.name === "rpgrant" || targetCmd.name === "rpnp" || targetCmd.name === "rpnoprefix" || targetCmd.name === "grantrp") {
          descContent = `Primary-Bot-Owner controller for granting or revoking **no-prefix public Roleplay & Social** access.\n\n` +
            `> -# <a:uptime:1552608831060844575> **__Bot Owner Grant Authority:__**\n` +
            `> ${BULLET_EMOJI} **Only the Bot Owner** can grant or revoke no-prefix roleplay for an **individual user** (\`rpgrant @user [duration]\`), an entire **server** (\`rpgrant server [guildId] [duration]\`), or **globally** (\`rpgrant global\`).\n` +
            `> ${BULLET_EMOJI} **Revoke / Clear:** Use \`rpgrant revoke <@user|server [id]|global>\`, \`rpgrant off\`, \`rpgrant clear\`, or \`rpgrant list\`.\n` +
            `> ${BULLET_EMOJI} **Safety Scope:** Grants allow prefix-less execution **strictly** for Public Roleplay & Social commands (never Extra Owner or moderation commands).`;
        } else if (targetCmd.name === "roleplay" || targetCmd.name === "rp" || targetCmd.name === "affinity" || (targetCmd.category === "roleplay" && targetCmd.name !== "date" && targetCmd.name !== "gif")) {
          descContent = `Complete Athena Roleplay, Expressive Actions & Affinity Matrix Engine featuring 86+ **Public** interactive actions, greetings, farewells, relationship meter, dynamic duos, and marriage registry.\n\n` +
            `> -# <a:uptime:1552608831060844575> **__Clearance & No-Prefix Policy:__**\n` +
            `> ${BULLET_EMOJI} **Public With Prefix (\`${prefix}\`):** All 86+ Roleplay & Social commands work for everyone without Extra Ownership.\n` +
            `> ${BULLET_EMOJI} **No-Prefix Access (Bot Owner Only):** Only the **Bot Owner** can grant or revoke **no-prefix roleplay** (\`rpgrant\` / \`rpnp\`) for a **server** or **individual user**.\n\n` +
            `> -# <a:uptime:1552608831060844575> **__86+ Public Roleplay & Social Commands (+ Aliases):__**\n` +
            `> ${BULLET_EMOJI} **Greetings & Farewells:** \`wave\` (\`hi\`, \`hello\`, \`heyy\`, \`heya\`, \`hola\`, \`hii\`), \`bye\` (\`cya\`, \`seeya\`, \`farewell\`, \`later\`, \`peaceout\`, \`ttyl\`), \`gm\` (\`mornin\`, \`risenshine\`), \`gn\` (\`night\`, \`goodnight\`, \`sweetdreams\`, \`nite\`), \`sup\` (\`hey\`, \`yo\`, \`howdy\`, \`hru\`, \`whatsgood\`), \`wb\` (\`imback\`, \`backnow\`).\n` +
            `> ${BULLET_EMOJI} **Social Manners & Vibes:** \`ty\` (\`thanks\`, \`thankyou\`, \`thx\`, \`appreciate\`), \`yw\` (\`anytime\`, \`mypleasure\`, \`noprob\`), \`sorry\` (\`apologize\`, \`oops\`, \`forgiveme\`, \`mybad\`, \`sowwy\`), \`forgive\` (\`itsokay\`, \`allgood\`), \`bow\` (\`respect\`, \`curtsy\`), \`salute\` (\`o7\`, \`respects\`), \`clap\` (\`applaud\`, \`applause\`, \`bravo\`, \`encore\`, \`gg\`), \`fistbump\` (\`dap\`, \`brofist\`, \`bumpfist\`), \`handshake\` (\`shakehands\`, \`deal\`, \`truce\`), \`nod\` (\`agree\`, \`yep\`, \`mhm\`, \`facts\`), \`thumbsup\` (\`approve\`, \`nice\`, \`lgtm\`), \`coffee\` (\`tea\`, \`boba\`, \`latte\`, \`espresso\`), \`cheers\` (\`toast\`, \`clink\`, \`kanpai\`), \`celebrate\` (\`party\`, \`woohoo\`, \`confetti\`, \`hype\`), \`vibe\` (\`vibing\`, \`jam\`, \`groove\`, \`chill\`), \`pray\` (\`beg\`, \`plead\`, \`manifest\`, \`amen\`), \`lurk\` (\`peek\`, \`watching\`, \`stealth\`).\n` +
            `> ${BULLET_EMOJI} **Expressive & Affection:** \`think\` (\`wonder\`, \`hmm\`, \`ponder\`, \`thonk\`), \`wow\` (\`amazed\`, \`sparkle\`, \`jawdrop\`, \`stareyes\`), \`shock\` (\`gasp\`, \`shook\`, \`stunned\`, \`oof\`), \`sigh\` (\`exhausted\`, \`tired\`, \`phew\`), \`sing\` (\`karaoke\`, \`hum\`), \`comfort\` (\`soothe\`, \`cheerup\`), \`love\` (\`ily\`, \`adore\`, \`heart\`, \`luv\`), \`flex\` (\`pose\`, \`aura\`, \`chad\`, \`showoff\`), \`eyeroll\` (\`judge\`, \`bruh\`, \`really\`), \`peck\` (\`cheek\`, \`sweetpeck\`), plus \`hug\`, \`kiss\`, \`pat\`, \`cuddle\`, \`snuggle\`, \`holdhands\`, \`nuzzle\`, \`feed\`, \`headpat\`, \`smooch\`, \`poke\`, \`tickle\`, \`boop\`, \`bonk\`, \`highfive\`, \`dance\`, \`wink\`, \`slap\`, \`bite\`, \`punch\`, \`yeet\`, \`shoot\`, \`cry\`, \`blush\`, \`pout\`, \`smug\`, \`smile\`, \`laugh\`.\n\n` +
            `> -# **__Dynamic Duo Affinity Matrix (${prefix}rp duo @user):__**\n` +
            `> ${BULLET_EMOJI} **Bond Level Progress Bar:** Visual progress meter tracking relationship milestones from Level 1 Acquaintances to Level 10 Eternal Soulmates.\n` +
            `> ${BULLET_EMOJI} **Relationship Dynamic Engine:** Categorizes bonds into *Sweethearts & Soulmates*, *Sparring Partners & Friendly Rivals*, *Chaotic Menace Duo*, or *Harmonious Buddies* based on interaction distribution.\n` +
            `> ${BULLET_EMOJI} **Counter Action Buttons:** Interactive buttons allow targets to reciprocate in real-time.\n\n` +
            `> -# **__Profiles, Marriage Registry & Federations:__**\n` +
            `> ${BULLET_EMOJI} **Roleplay Profiles (${prefix}rp profile [@user]):** Tracks total actions sent/received, favorite move, and top partner rankings.\n` +
            `> ${BULLET_EMOJI} **Custom Roleplay Bio (${prefix}rp bio <text>):** Personalize your roleplay card with custom bio lore.\n` +
            `> ${BULLET_EMOJI} **Marriage & Proposal Registry (${prefix}rp marry @user):** Interactive proposal card with [Yes, I Accept!] and [Decline] buttons. Recorded permanently in SQLite.\n` +
            `> ${BULLET_EMOJI} **8-Route Federated GIF Engine:** High-velocity failover across KLIPY, Purrbot, OtakuGifs, Nekos.best, Waifu.pics, Nekos.life, Tenor & Giphy.`;
        } else if (targetCmd.name === "gif" || targetCmd.name === "findgif" || targetCmd.name === "klipy" || targetCmd.name === "tenor") {
          descContent = `Federated Animated GIF Search & Expressive User Actions Engine displaying results inside an accent borderless Components V2 container.\n\n` +
            `> -# <a:uptime:1552608831060844575> **__Clearance & Access Control:__**\n` +
            `> ${BULLET_EMOJI} **Required Clearance:** \`Public (Everyone)\`. Available to all server members.\n\n` +
            `> -# <a:uptime:1552608831060844575> **__Expressive Mentions in CV2 Container:__**\n` +
            `> ${BULLET_EMOJI} **User Actions:** Mention any member (\`${prefix}gif punches @user\`, \`${prefix}gif hugs @user\`, \`${prefix}gif dances with @user\`) to produce an interactive CV2 container highlighting both users.\n` +
            `> ${BULLET_EMOJI} **Personal Expressions:** \`${prefix}gif is eating popcorn\`, \`${prefix}gif dances\`, \`${prefix}gif dies of laughter\`.\n` +
            `> ${BULLET_EMOJI} **General Search:** \`${prefix}gif cat vibing\`, \`${prefix}gif anime celebration\`, \`${prefix}gif rickroll\`.\n\n` +
            `> -# <a:uptime:1552608831060844575> **__Federated 8-Route Pipeline:__**\n` +
            `> ${BULLET_EMOJI} **Bridges:** KLIPY, OtakuGifs, Nekos.best, Tenor v2, Giphy, GifDB, Imgur & Bing.\n` +
            `> ${BULLET_EMOJI} **Interactive Carousel:** Use \`[Prev]\`, \`[Next]\`, \`[Random]\`, and \`[Fresh Batch]\` buttons directly in the message to browse without re-typing.\n\n` +
            `> -# **__Usage Syntax:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}gif <action> @user\` — Express an action towards a member (e.g. \`${prefix}gif hugs @user\`).\n` +
            `> ${BULLET_EMOJI} \`${prefix}gif <need>\` — Search and display animated GIFs.\n` +
            `> ${BULLET_EMOJI} \`/gif query:<need> [target:@user]\` — Slash command interface.`;
        } else if (targetCmd.name === "meme" || targetCmd.name === "memegen" || targetCmd.name === "caption" || targetCmd.name === "filter") {
          descContent = `AI Meme Studio & FX Lab - Create viral image memes, modern captions, and aesthetic visual FX filters with high-resolution Canvas rendering.\n\n` +
            `> -# <a:uptime:1552608831060844575> **__Meme Studio Features & Templates:__**\n` +
            `> ${BULLET_EMOJI} **25+ Classic Templates:** Drake, Distracted Boyfriend, Two Buttons, Change My Mind, Doge, Expanding Brain, Winnie Pooh, Trade Offer, Buff Doge vs Cheems, Disaster Girl, and more.\n` +
            `> ${BULLET_EMOJI} **Smart Text Wrapping & Outlines:** Auto-scaled Impact typography with clean black borders ensuring readability over any image background.\n` +
            `> ${BULLET_EMOJI} **Modern Caption Header (${prefix}caption <text>):** Adds white top banner with bold sans-serif text to attached images, URLs, or user avatars.\n` +
            `> ${BULLET_EMOJI} **Visual FX Filters (${prefix}filter <name>):** 7 high-performance Canvas shaders: \`deepfry\`, \`glitch\`, \`grayscale\`, \`sepia\`, \`invert\`, \`pixelate\`, and \`polaroid\`.\n\n` +
            `> -# **__Usage Syntax:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}meme <template> [top text] | [bottom text]\` — Generate meme from template.\n` +
            `> ${BULLET_EMOJI} \`${prefix}meme list\` — Browse all 25+ available meme templates.\n` +
            `> ${BULLET_EMOJI} \`${prefix}caption <text>\` — Add top caption to image attachment or mentioned user's avatar.\n` +
            `> ${BULLET_EMOJI} \`${prefix}filter <deepfry|glitch|grayscale|sepia|invert|pixelate|polaroid>\` — Apply visual FX shader.`;
        } else if (['arcade', 'casino', 'games', 'mines', 'crash', 'highlow', 'scratch', 'dice', 'zoo', 'zooshop', 'zoobuy', 'lootbox', 'zoodex', 'team', 'train', 'feedpet', 'renamepet', 'battle', 'lottery', 'rps', 'connect4', 'tictactoe', 'ttt', 'arcadestats'].includes(targetCmd.name)) {
          descContent = `Components V2 Arcade, Casino & OwO Zoo Sanctum with 58 collectible species, Pet Shop purchasing, Habitat Crates, Battle Squad leveling, and wagering games.\n\n` +
            `> -# <a:uptime:1552608831060844575> **__OwO Zoo, Shop & Pet Care:__**\n` +
            `> ${BULLET_EMOJI} **Pet Shop & Purchasing (${prefix}zooshop, ${prefix}zoobuy <pet> [qty], ${prefix}lootbox <crate> [qty]):** Adopt 18+ purchasable creatures or hatch **Wild**, **Abyss**, and **Celestial** Habitat Crates.\n` +
            `> ${BULLET_EMOJI} **Zoo Management (${prefix}zoo [@user], ${prefix}zoodex, ${prefix}team, ${prefix}train, ${prefix}feedpet, ${prefix}renamepet):** Pin your 3-pet squad, train up to Lv.50, raise Bond to ❤️100, rename pets, sell (\`${prefix}zoo sell <pet|common|all>\`), & climb \`${prefix}zoo top\`.\n` +
            `> ${BULLET_EMOJI} **Casino, Mines & Arena (${prefix}mines [bet|free], ${prefix}crash, ${prefix}highlow, ${prefix}scratch, ${prefix}battle, ${prefix}lottery, ${prefix}dice, ${prefix}rps, ${prefix}c4):** Full AI & \`@user\` PvP modes + \`${prefix}casino\` hub.\n\n` +
            `> -# **__Quick Examples:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}zooshop\` · \`${prefix}zoobuy fox 2\` · \`${prefix}lootbox celestial\` · \`${prefix}zoodex\`\n` +
            `> ${BULLET_EMOJI} \`${prefix}team set kirin, cerberus, owl\` · \`${prefix}train kirin pro\` · \`${prefix}feedpet fox 3\` · \`${prefix}renamepet owl Athena\``;
        } else if (targetCmd.name === "family" || targetCmd.name === "tree" || targetCmd.name === "marry" || targetCmd.name === "adopt" || targetCmd.name === "disown" || targetCmd.name === "divorce") {
          descContent = `Family Tree & Kinship Dynasty Engine - Build, expand, and visualize server family lineages with marriages, adoptions, and generational trees.\n\n` +
            `> -# <a:uptime:1552608831060844575> **__Kinship System Architecture:__**\n` +
            `> ${BULLET_EMOJI} **Marriage Registry (${prefix}marry @user):** Propose marriage with custom vows and ring selection. Targets accept or decline via interactive buttons.\n` +
            `> ${BULLET_EMOJI} **Adoption Agency (${prefix}adopt @user):** Adopt server members as your official children; creates parent-child links in SQLite.\n` +
            `> ${BULLET_EMOJI} **Family Tree Visualizer (${prefix}family / ${prefix}tree):** Beautiful Components V2 lineage chart displaying spouse, parents, children, and siblings.\n` +
            `> ${BULLET_EMOJI} **Disown & Divorce:** Dissolve marriages with \`${prefix}divorce\` or release lineage ties with \`${prefix}disown @user\`.\n\n` +
            `> -# **__Usage Syntax:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}family [@user]\` (or \`${prefix}tree\`) — Inspect family lineage card.\n` +
            `> ${BULLET_EMOJI} \`${prefix}marry @user [ring]\` — Propose marriage to server member.\n` +
            `> ${BULLET_EMOJI} \`${prefix}divorce\` — Dissolve active marriage bond.\n` +
            `> ${BULLET_EMOJI} \`${prefix}adopt @user\` — Propose adoption to become official parent.\n` +
            `> ${BULLET_EMOJI} \`${prefix}disown @user\` — Disown a child from your family tree.`;
        } else if (targetCmd.name === "soundboard" || targetCmd.name === "sfx" || targetCmd.name === "radio" || targetCmd.name === "uploadsound" || targetCmd.name === "stopsound") {
          descContent = `Voice Soundboard & 24/7 Lo-Fi Radio Suite featuring 12 instant sound triggers, custom sound uploads, and continuous background music streams.\n\n` +
            `> -# <a:uptime:1552608831060844575> **__Voice Soundboard & Radio Features:__**\n` +
            `> ${BULLET_EMOJI} **Interactive Soundboard Deck (${prefix}soundboard / ${prefix}sounds):** Spawns an interactive button deck with 12 instant sound triggers for your voice channel.\n` +
            `> ${BULLET_EMOJI} **12 Built-in SFX Library:** \`airhorn\`, \`vineboom\`, \`bruh\`, \`tada\`, \`quack\`, \`applause\`, \`crickets\`, \`fart\`, \`rimshot\`, \`sad_trombone\`, \`drumroll\`, \`bell\`.\n` +
            `> ${BULLET_EMOJI} **24/7 Lo-Fi Radio Stations (${prefix}radio [station]):** 4 non-stop background music streams: \`lofi\` (Chill Beats), \`synthwave\` (Retro Neon), \`anime\` (Anime Chill), and \`coffee\` (Cafe Ambience).\n` +
            `> ${BULLET_EMOJI} **Custom Sound Uploads (${prefix}uploadsound <name> <url>):** Upload custom server audio clips.\n` +
            `> ${BULLET_EMOJI} **Stop & Disconnect (${prefix}stopsound / ${prefix}stopradio):** Immediately halts audio and disconnects Athena from VC.\n\n` +
            `> -# **__Usage Syntax:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}soundboard\` (or \`${prefix}sounds\`) — Open interactive soundboard deck in voice.\n` +
            `> ${BULLET_EMOJI} \`${prefix}sfx <name>\` — Play specific sound effect in VC.\n` +
            `> ${BULLET_EMOJI} \`${prefix}radio [lofi|synthwave|anime|coffee]\` — Start 24/7 background radio stream.\n` +
            `> ${BULLET_EMOJI} \`${prefix}stopsound\` — Halt playback and disconnect from VC.`;
        } else if (targetCmd.name === "wiretap" || targetCmd.name === "feed") {
          descContent = `Social Media Wiretap Engine - Automated real-time content syndication broadcaster for YouTube channels and Reddit communities.\n\n` +
            `> -# <a:uptime:1552608831060844575> **__Syndication Architecture:__**\n` +
            `> ${BULLET_EMOJI} **Multi-Platform Support:** Monitors YouTube channels and Reddit subreddits (\`/r/...\`) via background daemon.\n` +
            `> ${BULLET_EMOJI} **Accent Borderless Containers:** Automatically dispatches newly posted videos or hot Reddit posts formatted inside sleek CV2 container cards.\n` +
            `> ${BULLET_EMOJI} **Deduplication Engine:** SQLite ledger tracks delivered post IDs to guarantee zero repeated notifications.\n` +
            `> ${BULLET_EMOJI} **High-Frequency Background Polling:** Evaluates active wiretaps every 3 minutes with sub-millisecond execution.\n\n` +
            `> -# **__Usage Syntax:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}wiretap add youtube <channelId/username> <#channel>\` — Bind YouTube uploads to Discord channel \`[Extra Owner]\`.\n` +
            `> ${BULLET_EMOJI} \`${prefix}wiretap add reddit <subreddit> <#channel>\` — Bind Reddit posts to Discord channel \`[Extra Owner]\`.\n` +
            `> ${BULLET_EMOJI} \`${prefix}wiretap list\` — Display active syndication feeds \`[Public]\`.\n` +
            `> ${BULLET_EMOJI} \`${prefix}wiretap remove <id>\` — Delete a feed subscription \`[Extra Owner]\`.\n` +
            `> ${BULLET_EMOJI} \`${prefix}wiretap check\` — Force immediate polling sweep \`[Extra Owner]\`.`;
        } else if (targetCmd.name === "persona") {
          descContent = `Athena Conversational AI Persona Matrix - Dynamically swap Athena's personality, conversational tone, and response style across server chats.\n\n` +
            `> -# <a:uptime:1552608831060844575> **__Available AI Personalities:__**\n` +
            `> ${BULLET_EMOJI} **Default (Athena Prime):** The authoritative, ultra-intelligent, precise God of War cybersecurity sentinel.\n` +
            `> ${BULLET_EMOJI} **Medical (August AI Style):** Empathetic clinician-style health companion for symptoms, blood test PDFs & prescriptions.\n` +
            `> ${BULLET_EMOJI} **Tsundere (Anime Companion):** Feisty, sharp-tongued, secretly caring, and dramatic anime heroine.\n` +
            `> ${BULLET_EMOJI} **Cyberpunk (Netrunner 2077):** Cynical, high-tech rebel speaking in futuristic hacker slang and neon aesthetics.\n` +
            `> ${BULLET_EMOJI} **Butler (Aristocratic Royal):** Ultra-polite, sophisticated, elegant Victorian butler attending to distinguished guests.\n` +
            `> ${BULLET_EMOJI} **Sensei (Martial Master):** Wise, calm, philosophical mentor guiding students with profound discipline and insight.\n\n` +
            `> -# **__Usage Syntax:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}persona <name>\` — Switch server's conversational AI personality \`[Extra Owner]\`.\n` +
            `> ${BULLET_EMOJI} \`${prefix}persona list\` — View all available personalities and current active persona \`[Public]\`.\n` +
            `> ${BULLET_EMOJI} \`/persona name:<name>\` — Slash command interface.`;
        } else if (targetCmd.name === "quarantine" || targetCmd.name === "qr" || targetCmd.name === "jail" || targetCmd.name === "isolate" || targetCmd.name === "freeze") {
          descContent = `Zero-Trust Quarantine Isolation Architecture - Full guild channel permission overrides, role stripping & caching, and forensic isolation.\n\n` +
            `> -# <a:uptime:1552608831060844575> **__Clearance & Access Control:__**\n` +
            `> ${BULLET_EMOJI} **Required Clearance:** \`Server Owner / Extra Owner / Whitelisted\`. General Administrators CANNOT quarantine or unquarantine.\n\n` +
            `> -# <a:uptime:1552608831060844575> **__Quarantine Aliases Suite:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}qr\`, \`${prefix}q\`, \`${prefix}isolate\`, \`${prefix}jail\`, \`${prefix}freeze\`, \`${prefix}quarantined\`, \`${prefix}qzone\`, \`${prefix}isolation\`, \`${prefix}iso\`, \`${prefix}lock\`, \`${prefix}timeoutq\`, \`${prefix}quar\`, \`${prefix}quarant\`, \`${prefix}quaran\`\n\n` +
            `> -# <a:uptime:1552608831060844575> **__Dual-Quarantine Protection:__**\n` +
            `> ${BULLET_EMOJI} **Rogue Admin Containment:** If an unauthorized administrator manually removes the Quarantine role, both the target and the rogue admin are quarantined immediately.\n\n` +
            `> -# <a:uptime:1552608831060844575> **__Manual UI Removal:__**\n` +
            `> ${BULLET_EMOJI} **Zero-Delay Discord Release:** Whitelisted users, Extra Owners, and Server Owners can lift quarantine directly via Discord UI by removing the Quarantine role.\n\n` +
            `> -# **__Usage Syntax:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}quarantine <@user> [duration] [reason]\` — Strip roles and isolate member into quarantine zone.\n` +
            `> ${BULLET_EMOJI} \`${prefix}qr @user 1h\` — Quick 1-hour quarantine strike.`;
        } else if (targetCmd.name === "unquarantine" || targetCmd.name === "unq" || targetCmd.name === "lift" || targetCmd.name === "unjail" || targetCmd.name === "unfreeze" || targetCmd.name === "release") {
          descContent = `Quarantine Release & Role Recovery Engine - Seamlessly lifts isolation, recovers saved member roles, and purges database exploit taints.\n\n` +
            `> -# <a:uptime:1552608831060844575> **__Clearance & Access Control:__**\n` +
            `> ${BULLET_EMOJI} **Required Clearance:** \`Server Owner / Extra Owner / Whitelisted\`. General Discord Admins cannot lift quarantine.\n\n` +
            `> -# <a:uptime:1552608831060844575> **__Unquarantine Aliases Suite:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}unq\`, \`${prefix}lift\`, \`${prefix}unqr\`, \`${prefix}unjail\`, \`${prefix}unfreeze\`, \`${prefix}release\`, \`${prefix}free\`, \`${prefix}dequarantine\`, \`${prefix}unquarantined\`, \`${prefix}delquarantine\`, \`${prefix}rmquarantine\`, \`${prefix}uniso\`, \`${prefix}unquar\`, \`${prefix}pardon\`\n\n` +
            `> -# <a:uptime:1552608831060844575> **__Privilege Escalation Immunity:__**\n` +
            `> ${BULLET_EMOJI} **Taint Purging:** Completely clears database exploit taints upon unquarantine so that authorized staff can assign roles or permissions without triggering re-quarantine.\n` +
            `> ${BULLET_EMOJI} **100% Role Restoration:** Restores original role structure saved during quarantine isolation.\n\n` +
            `> -# **__Usage Syntax:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}unquarantine <@user>\` — Release member, restore saved roles, and purge exploit taint.\n` +
            `> ${BULLET_EMOJI} \`${prefix}lift @user\` — Fast alias to lift quarantine.`;
        } else if (targetCmd.name === "serverstats" || targetCmd.name === "statsetup" || targetCmd.name === "vcstats") {
          descContent = `Stats Bot Style Statistics Voice Channels & Interactive Reset/Refresh Engine.\n\n` +
            `> -# <a:uptime:1552608831060844575> **__Clearance & Access Control:__**\n` +
            `> ${BULLET_EMOJI} **Required Clearance:** \`Extra Owner\` (and Server Owner / Bot Owner). Unauthorized users are strictly denied.\n\n` +
            `> -# <a:uptime:1552608831060844575> **__Exact Stats Bot Layout & Symbols:__**\n` +
            `> ${BULLET_EMOJI} **Category:** \`╭・Statistics\`\n` +
            `> ${BULLET_EMOJI} **Members Channel:** \`🌐 . Members: <humans>\` (locked voice channel, live human count)\n` +
            `> ${BULLET_EMOJI} **Bots Channel:** \`🤖 . Bots: <bots>\` (locked voice channel, live bot count)\n` +
            `> ${BULLET_EMOJI} **Booster Channel:** \`🚀 . Server Booster: <boosters>\` (locked voice channel, live server boost count)\n\n` +
            `> -# <a:uptime:1552608831060844575> **__Interactive Subcommands & Buttons:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}serverstats setup\` — Deploy the \`╭・Statistics\` category and all 3 locked counters.\n` +
            `> ${BULLET_EMOJI} \`${prefix}serverstats refresh\` (or \`reset\` / \`sync\` / \`[Refresh / Reset]\` button) — Recalculate members, bots, and boosters, and immediately re-sync channel names.\n` +
            `> ${BULLET_EMOJI} \`${prefix}serverstats config <font>\` — Select typography font style (\`standard\`, \`bold\`, \`smallcaps\`, \`serif\`, \`script\`, \`gothic\`, \`mono\`).\n` +
            `> ${BULLET_EMOJI} \`${prefix}serverstats disable\` — Delete all statistics channels and clear database configuration.\n\n` +
            `> -# <a:uptime:1552608831060844575> **Rate Limit Resilience:** Manual refreshes gracefully handle Discord's 2-renames-per-10m limit without crashing; background auto-update runs every 6 minutes.`;
        } else if (targetCmd.name === "stats") {
          descContent = `Unified Server & Member Activity Intelligence Hub with 8-Panel HUD, Canvas Cards & Voice Counters.\n\n` +
            `> -# <a:uptime:1552608831060844575> **__Clearance & Access Control:__**\n` +
            `> ${BULLET_EMOJI} **Required Clearance:** \`Public (Everyone)\` for viewing stats; \`Extra Owner\` for voice channel setup & management.\n\n` +
            `> -# <a:uptime:1552608831060844575> **__Core Capabilities & Modes:__**\n` +
            `> ${BULLET_EMOJI} **Server Overview HUD (\`${prefix}stats\`):** Statbot-style 8-panel activity dashboard (Messages, Voice, Active Users, Top Contributors, Reactions, Links) with timeframe selector (\`24h\`, \`7d\`, \`30d\`, \`all\`).\n` +
            `> ${BULLET_EMOJI} **Personal Stat Card (\`${prefix}stats me\` / \`${prefix}stats @user\`):** High-resolution Canvas telemetry card embedded in borderless Components V2 media gallery.\n` +
            `> ${BULLET_EMOJI} **Voice Counters Forwarding (\`${prefix}stats setup\` / \`${prefix}stats refresh\`):** Direct shortcut to deploy or reset Stats Bot style \`╭・Statistics\` channels.\n\n` +
            `> -# **__Usage Syntax:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}stats\` — Open Server Overview HUD (defaults to 7 Days).\n` +
            `> ${BULLET_EMOJI} \`${prefix}stats [24h|7d|30d|all]\` — Open server dashboard with specific timeframe.\n` +
            `> ${BULLET_EMOJI} \`${prefix}stats me\` / \`${prefix}mystats\` — Generate your personalized Canvas statistics card.\n` +
            `> ${BULLET_EMOJI} \`${prefix}stats @user\` — Generate statistics card for a specified member.\n` +
            `> ${BULLET_EMOJI} \`${prefix}stats setup\` / \`${prefix}stats refresh\` — Manage live member count voice channels.`;
        } else if (targetCmd.name === "serveroverview" || targetCmd.name === "so") {
          descContent = `Statbot-Style 8-Panel High-Fidelity Server Overview Dashboard with 9 Interactive Tabs.\n\n` +
            `> -# <a:uptime:1552608831060844575> **__Clearance & Access Control:__**\n` +
            `> ${BULLET_EMOJI} **Required Clearance:** \`Public (Everyone)\`. Available to all server members.\n\n` +
            `> -# **__Dashboard Panels & Tabs:__**\n` +
            `> ${BULLET_EMOJI} **8 Key Telemetry Cards:** Messages (total, daily avg, today), Voice (total mins, daily avg, today), Active Users, Peak Activity, Top 3 Chatters, Top 3 Voice Users, Reactions, and Links.\n` +
            `> ${BULLET_EMOJI} **Interactive Navigation Tabs:** Switch between Overview, Messages, Voice, Channels, Active Users, Joins & Leaves, Reactions, Roles, and Settings.\n` +
            `> ${BULLET_EMOJI} **Timeframe Selector:** Toggle between 24 Hours (1 Day), 7 Days (1 Week), 30 Days (1 Month), and All Tracked Time.\n\n` +
            `> -# **__Usage Syntax:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}serveroverview\` (or \`${prefix}so\`) — Launch the live overview dashboard.\n` +
            `> ${BULLET_EMOJI} \`${prefix}serveroverview 24h\` — Launch with 24-hour lookback window.\n` +
            `> ${BULLET_EMOJI} \`${prefix}serveroverview 30d\` — Launch with 30-day monthly lookback window.`;
        } else if (targetCmd.name === "givecoins" || targetCmd.name === "addcoins" || targetCmd.name === "spawncoins" || targetCmd.name === "ecoadd") {
          descContent = `Disburse Athena Coins directly into any user's wallet or into your own balance instantly.\n\n` +
            `> -# <a:uptime:1552608831060844575> **__Clearance & Access Control:__**\n` +
            `> ${BULLET_EMOJI} **Required Clearance:** \`Bot Owner ONLY\` (Bot Developer / Owner).\n\n` +
            `> -# **__Usage Instructions:__**\n` +
            `> ${BULLET_EMOJI} \`${prefix}givecoins <amount>\` — Credit specified coin amount directly to your own wallet.\n` +
            `> ${BULLET_EMOJI} \`${prefix}givecoins <@user> <amount>\` — Credit coins to the mentioned member.\n` +
            `> ${BULLET_EMOJI} \`${prefix}givecoins <userId> <amount>\` — Credit coins using raw Discord User ID.\n\n` +
            `> -# **__Aliases:__** \`${prefix}addcoins\`, \`${prefix}ecoadd\`, \`${prefix}spawncoins\`\n` +
            `> -# **__Persistence:__** Flushed immediately to persistent database ledger.`;
        }

        const container = buildCommandInspectionContainer(targetCmd, usageText, aliasesText, permsText, descContent, catStr);
        return interaction.reply({ components: [container], flags: MessageFlags.IsComponentsV2 });
      }

      const payload = await buildHelpPayload(interaction.client, interaction.guild?.id, 'home');
      const pfx = interaction.guild?.id ? (db.getGuildConfig(interaction.guild.id)?.prefix || '!') : '!';

      try {
        await interaction.reply(payload);
        const sent = await interaction.fetchReply?.().catch(() => null);
        if (sent) {
          registerHelpSessionTimeout({
            client: interaction.client,
            messageRef: sent,
            interactionRef: interaction,
            guildId: interaction.guild?.id,
            user: interaction.user,
            prefix: pfx
          });
        }
      } catch (e) {
        console.error('[Help] Slash error:', e);
        return;
      }
    }
  },

  // --- PING COMMAND ---
  {
    name: 'ping',
    aliases: ['p', 'latency'],
    description: 'Checks the bot, WebSocket, warm TLS socket, Anti-Nuke strike, and runtime telemetry.',
    category: 'utility',
    permissions: [],
    async executePrefix(message) {
      const payload = await buildPingPayload(message.client, message.guild, message.author, message.member);
      await message.reply(payload);
    },
    async executeSlash(interaction) {
      await interaction.deferReply();
      const payload = await buildPingPayload(interaction.client, interaction.guild, interaction.user, interaction.member);
      await interaction.editReply(payload);
    }
  },
    // --- TIME COMMAND ---
  {
    name: 'time',
    aliases: ['clock', 'worldtime', 'ist'],
    description: 'Check the current Indian Standard Time (IST)',
    category: 'utility',
    permissions: [],
    async executePrefix(message) {
      await this._executeTime(message.guild, message.client, message, message.author);
    },
    async executeSlash(interaction) {
      await interaction.deferReply();
      await this._executeTime(interaction.guild, interaction.client, interaction, interaction.user);
    },
    async _executeTime(guild, client, context, user) {
      const now = new Date();
      const timeStr = now.toLocaleTimeString('en-US', { timeZone: 'Asia/Kolkata', hour12: true, hour: 'numeric', minute: '2-digit', second: '2-digit' });
      const dateStr = now.toLocaleDateString('en-US', { timeZone: 'Asia/Kolkata', weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
      const avatarUrl = user.displayAvatarURL ? user.displayAvatarURL({ size: 256, extension: 'png' }) : null;

      const sectionComponents = [
        {
          type: 10,
          content: `-# **• Executed by <@${user.id}>**\n# **${timeStr}**\n-# **• Indian Standard Time (IST) · ${dateStr}**`
        }
      ];

      const mainSection = avatarUrl
        ? {
            type: 9,
            components: sectionComponents,
            accessory: {
              type: 11,
              media: { url: avatarUrl }
            }
          }
        : sectionComponents[0];

      const container = {
        type: 17,
        components: [
          {
            type: 10,
            content: `# ${getRandomHeadingGlyph()} **Current System Time**`
          },
          { type: 14, divider: true },
          mainSection,
          { type: 14, divider: true },
          {
            type: 10,
            content: '-# **Athena Bulletproof Security System · V1.0.0**'
          }
        ]
      };

      if (context.isChatInputCommand && context.isChatInputCommand()) {
        if (context.deferred || context.replied) {
          await context.editReply({ components: [container], flags: 32768 });
        } else {
          await context.reply({ components: [container], flags: 32768 });
        }
      } else if (context.reply) {
        await context.reply({ components: [container], flags: 32768 });
      }
    }
  },

  // --- SETUP COMMAND ---
  {
    name: 'setup',
    aliases: ['setlogs', 'setquarantine', 'configsetup'],
    description: 'Configures bot logs channel, quarantine voice, or quarantine role by ID or mention.',
    category: 'utility',
    permissions: [PermissionFlagsBits.Administrator],
    options: [],
    async executePrefix(message, args) {
      const config = db.getGuildConfig(message.guild.id) || {};
      const prefix = config.prefix || '!';

      // If no arguments provided: Show Current Configuration Dashboard
      if (!args || args.length === 0) {
        const logChId = config.securityLogChannelId || config.logChannel;
        const qRoleId = config.quarantineRoleId;
        const qVcId = config.quarantineVcId;

        const logCh = logChId ? (message.guild.channels.cache.get(logChId) || await message.guild.channels.fetch(logChId).catch(() => null)) : null;
        const qRole = qRoleId ? (message.guild.roles.cache.get(qRoleId) || await message.guild.roles.fetch(qRoleId).catch(() => null)) : null;
        const qVc = qVcId ? (message.guild.channels.cache.get(qVcId) || await message.guild.channels.fetch(qVcId).catch(() => null)) : null;

        const fields = [
          {
            name: 'Security Logs Channel',
            value: logCh ? `${logCh} (\`${logCh.id}\`)` : '`Not Configured`',
            inline: false
          },
          {
            name: 'Quarantine Role',
            value: qRole ? `${qRole} (\`${qRole.id}\`)` : '`Not Configured`',
            inline: true
          },
          {
            name: 'Quarantine Voice Channel',
            value: qVc ? `${qVc} (\`${qVc.id}\`)` : '`Not Configured`',
            inline: true
          },
          {
            name: 'Configuration Syntax & Examples',
            value: 
`• **Security Logs:** \`${prefix}setup <#channel | ID>\` or \`${prefix}setup logs <#channel | ID>\`
• **Quarantine Role:** \`${prefix}setup <@role | ID>\` or \`${prefix}setup role <@role | ID>\`
• **Quarantine Voice:** \`${prefix}setup <#voiceChannel | ID>\` or \`${prefix}setup vc <#voiceChannel | ID>\``,
            inline: false
          }
        ];

        return message.reply(cv2.success(
          `Server Setup & Entity Configuration | ${cv2.TICK_EMOJI}`,
          'Current server bindings stored in SQLite database. Entity detection is strictly ID-backed.',
          fields,
          'utility'
        ));
      }

      // Parse Subcommands or Auto-Detect Arguments
      let channel = message.mentions.channels.first() || null;
      let role = message.mentions.roles.first() || null;
      let voiceChannel = null;

      // Extract all raw snowflake IDs in arguments
      const idMatches = args.join(' ').match(/\d{17,20}/g) || [];

      // Check subcommands: logs, role, vc
      const sub = args[0].toLowerCase();
      if (['logs', 'log', 'security-logs', 'logchannel'].includes(sub) && idMatches.length > 0) {
        const targetId = idMatches[0];
        const ch = message.guild.channels.cache.get(targetId) || await message.guild.channels.fetch(targetId).catch(() => null);
        if (ch && ch.isTextBased()) channel = ch;
      } else if (['role', 'quarantine-role', 'quarantinerole', 'qrole'].includes(sub) && idMatches.length > 0) {
        const targetId = idMatches[0];
        const r = message.guild.roles.cache.get(targetId) || await message.guild.roles.fetch(targetId).catch(() => null);
        if (r) role = r;
      } else if (['vc', 'voice', 'quarantine-vc', 'quarantinevc', 'qvc'].includes(sub) && idMatches.length > 0) {
        const targetId = idMatches[0];
        const vc = message.guild.channels.cache.get(targetId) || await message.guild.channels.fetch(targetId).catch(() => null);
        if (vc && vc.isVoiceBased()) voiceChannel = vc;
      } else {
        // Auto-detect each extracted ID (resolve BOTH text & voice channels cleanly!)
        for (const rawId of idMatches) {
          const ch = message.guild.channels.cache.get(rawId) || await message.guild.channels.fetch(rawId).catch(() => null);
          if (ch) {
            if (ch.isVoiceBased() && !voiceChannel) voiceChannel = ch;
            else if (ch.isTextBased() && !channel) channel = ch;
            continue;
          }
          if (!role) {
            const r = message.guild.roles.cache.get(rawId) || await message.guild.roles.fetch(rawId).catch(() => null);
            if (r) {
              role = r;
              continue;
            }
          }
        }
      }

      // Fallback voice channel search by name in args if no ID was matched
      if (!voiceChannel) {
        voiceChannel = message.guild.channels.cache.find(
          c => c.isVoiceBased() && args.some(arg => arg.toLowerCase() === c.name.toLowerCase())
        );
      }

      if (!channel && !role && !voiceChannel) {
        return message.reply(cv2.warn(
          'Setup Resolution Error',
          `Could not resolve any valid Channel, Role, or Voice Channel from \`${args.join(' ')}\`.\n\n` +
          `• Provide a mention (e.g. \`<#channel>\`, \`<@&role>\`) or a valid snowflake ID (e.g. \`1516865574985273536\`).\n` +
          `• Type \`${prefix}setup\` to view current server bindings.`
        ));
      }

      const result = await handleSetup(message.guild, channel, role, voiceChannel);
      await message.reply(result);
    }
  },

  // --- STATUS COMMAND ---
  {
    name: 'status',
    aliases: ['ss', 'secstatus', 'botstatus'],
    description: 'Displays the Athena Prime security status overview and bot health.',
    category: 'utility',
    permissions: [],
    async executePrefix(message) {
      const { getSecurityStatusPanel } = await import('./security.js');
      const panel = await getSecurityStatusPanel(message.guild);
      await message.reply(panel);
    },
    async executeSlash(interaction) {
      const { getSecurityStatusPanel } = await import('./security.js');
      const panel = await getSecurityStatusPanel(interaction.guild);
      await interaction.reply(panel);
    }
  },

  {
    name: 'steal',
    aliases: ['addemoji', 'stealemoji', 'emojisteal', 'steal-emoji'],
    description: 'Steal custom emojis or upload GIFs and images as server emojis.',
    category: 'utility',
    permissions: [PermissionFlagsBits.ManageGuildExpressions],
    options: [
      { name: 'emoji1', description: 'Paste an emoji or image/GIF URL to steal', type: 3, required: false },
      { name: 'file', description: 'Upload a GIF or image to add as an emoji', type: 11, required: false },
      { name: 'name', description: 'Custom name for the emoji (optional)', type: 3, required: false },
      { name: 'emoji2', description: 'Paste an emoji to steal', type: 3, required: false },
      { name: 'emoji3', description: 'Paste an emoji to steal', type: 3, required: false },
      { name: 'emoji4', description: 'Paste an emoji to steal', type: 3, required: false },
      { name: 'emoji5', description: 'Paste an emoji to steal', type: 3, required: false },
      { name: 'emoji6', description: 'Paste an emoji to steal', type: 3, required: false }
    ],
    async executePrefix(message, args) {
      await this._processSteal(args.join(' '), message, message.guild, args);
    },
    async executeSlash(interaction) {
      try {
        await interaction.deferReply().catch(() => null);
        const inputs = [
          interaction.options.getString('emoji1'),
          interaction.options.getString('emoji2'),
          interaction.options.getString('emoji3'),
          interaction.options.getString('emoji4'),
          interaction.options.getString('emoji5'),
          interaction.options.getString('emoji6')
        ].filter(Boolean).join(' ');

        const file = interaction.options.getAttachment('file');
        const customName = interaction.options.getString('name');

        await this._processSteal(inputs, interaction, interaction.guild, customName ? [customName] : [], file);
      } catch (err) {
        console.error('[Steal] executeSlash error:', err);
        try {
          await cv2.edit(interaction, cv2.danger('Steal Error', `An error occurred while executing steal: \`${err.message}\``));
        } catch {}
      }
    },
    async _processSteal(input, context, guild, args = [], directAttachment = null) {
      const sendReply = async (payload) => {
        try {
          if (context.isCommand?.() || context.isChatInputCommand?.() || context.deferred || context.replied) {
            return await cv2.edit(context, payload);
          }
          return await context.reply(payload);
        } catch (err) {
          console.error('[Steal] sendReply error:', err);
          try {
            if (context.deferred || context.replied) {
              return await context.followUp(payload);
            }
          } catch (e2) {
            console.error('[Steal] followUp fallback error:', e2);
          }
        }
      };

      try {

      const user = context.user || context.author;
      const items = [];
      const seenUrls = new Set();
      const seenIds = new Set();

      function cleanEmojiName(rawName, fallback = 'stolen_emoji') {
        if (!rawName) rawName = fallback;
        let clean = String(rawName).trim();
        clean = clean.replace(/\.[a-zA-Z0-9]+$/i, '');
        clean = clean.replace(/[^a-zA-Z0-9_]/g, '_').replace(/^_+|_+$/g, '');
        if (clean.length < 2) clean = (clean || 'em') + '_em';
        if (clean.length > 32) clean = clean.slice(0, 32);
        return clean || fallback;
      }

      function addItem(item) {
        if (!item || !item.url) return;
        if (item.id && seenIds.has(item.id)) return;
        if (seenUrls.has(item.url)) return;
        if (item.id) seenIds.add(item.id);
        seenUrls.add(item.url);
        items.push(item);
      }

      // 1. Slash command direct file attachment
      if (directAttachment) {
        const isImg = directAttachment.contentType?.startsWith('image/') || /\.(gif|png|jpe?g|webp)$/i.test(directAttachment.name);
        if (isImg) {
          addItem({
            type: 'asset',
            name: cleanEmojiName(args[0] || directAttachment.name),
            url: directAttachment.url
          });
        }
      }

      // 2. Message attachments (e.g. davin_logo.gif uploaded with !steal)
      if (context.attachments && context.attachments.size > 0) {
        for (const [, att] of context.attachments) {
          const isImg = att.contentType?.startsWith('image/') || /\.(gif|png|jpe?g|webp)$/i.test(att.name);
          if (isImg) {
            const customNameArg = (context.attachments.size === 1 && args[0] && !args[0].startsWith('http') && !args[0].startsWith('<')) ? args[0] : att.name;
            addItem({
              type: 'asset',
              name: cleanEmojiName(customNameArg),
              url: att.url
            });
          }
        }
      }

      // 3. Replied-to message attachments and embeds
      if (context.reference?.messageId && context.channel?.messages) {
        const refMsg = await context.channel.messages.fetch(context.reference.messageId).catch(() => null);
        if (refMsg) {
          if (refMsg.attachments && refMsg.attachments.size > 0) {
            for (const [, att] of refMsg.attachments) {
              const isImg = att.contentType?.startsWith('image/') || /\.(gif|png|jpe?g|webp)$/i.test(att.name);
              if (isImg) {
                const customNameArg = (refMsg.attachments.size === 1 && args[0] && !args[0].startsWith('http') && !args[0].startsWith('<')) ? args[0] : att.name;
                addItem({
                  type: 'asset',
                  name: cleanEmojiName(customNameArg),
                  url: att.url
                });
              }
            }
          }
          if (refMsg.embeds && refMsg.embeds.length > 0) {
            for (const emb of refMsg.embeds) {
              const imgUrl = emb.image?.url || emb.thumbnail?.url || (emb.video?.url?.endsWith('.gif') ? emb.video.url : null);
              if (imgUrl) {
                addItem({
                  type: 'asset',
                  name: cleanEmojiName(args[0] || 'stolen_gif'),
                  url: imgUrl
                });
              }
            }
          }
          if (refMsg.content) {
            const refEmojiMatches = [...refMsg.content.matchAll(/<(a?):([a-zA-Z0-9_]+):(\d+)>/g)];
            for (const rm of refEmojiMatches) {
              const isAnim = rm[1] === 'a';
              const name = rm[2];
              const id = rm[3];
              const ext = isAnim ? 'gif' : 'png';
              addItem({
                type: 'emoji',
                id,
                name: cleanEmojiName(name),
                url: `https://cdn.discordapp.com/emojis/${id}.${ext}?size=128&quality=lossless`
              });
            }
          }
        }
      }

      // 4. Custom emojis in input <a:name:id> and <:name:id>
      const EMOJI_RE = /<(a?):([a-zA-Z0-9_]+):(\d+)>/g;
      const emojiMatches = [...(input || '').matchAll(EMOJI_RE)];
      for (const m of emojiMatches) {
        const isAnim = m[1] === 'a';
        const name = m[2];
        const id = m[3];
        const ext = isAnim ? 'gif' : 'png';
        addItem({
          type: 'emoji',
          id,
          name: cleanEmojiName(name),
          url: `https://cdn.discordapp.com/emojis/${id}.${ext}?size=128&quality=lossless`
        });
      }

      // 5. Discord emoji CDN links (supports png/gif/webp and animated=true query param)
      const LINK_RE = /https?:\/\/(?:cdn\.discordapp\.com|media\.discordapp\.net)\/emojis\/(\d+)\.(png|gif|webp|avif)(\?[^\s<>"']*)?/gi;
      const linkMatches = [...(input || '').matchAll(LINK_RE)];
      const customSingleNameArg = args.find(a => a && !/^https?:\/\//i.test(a) && !a.startsWith('<'));
      for (const m of linkMatches) {
        const fullMatchedUrl = m[0];
        const id = m[1];
        const rawExt = (m[2] || 'png').toLowerCase();
        const query = m[3] || '';
        const isAnimated = /animated=true/i.test(query) || rawExt === 'gif';
        const ext = isAnimated ? 'gif' : rawExt;
        const nameBeforeMatch = (input || '').match(new RegExp(`([a-zA-Z0-9_]+)\\s+https?:\\/\\/(?:cdn\\.discordapp\\.com|media\\.discordapp\\.net)\\/emojis\\/${id}`));
        const name = nameBeforeMatch
          ? nameBeforeMatch[1]
          : (linkMatches.length === 1 && customSingleNameArg ? customSingleNameArg : `emoji_${id.substring(0, 5)}`);
        addItem({
          type: 'emoji',
          id,
          name: cleanEmojiName(name),
          url: `https://cdn.discordapp.com/emojis/${id}.${ext}?size=128&quality=lossless`,
          fallbackUrl: fullMatchedUrl
        });
      }

      // 6. Direct image/GIF URLs in input
      const isSafePublicHttpUrl = (rawUrl) => {
        if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
        let parsed;
        try { parsed = new URL(rawUrl); } catch { return false; }
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
        const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
        if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return false;
        if (host === '::1' || host === '0.0.0.0' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:')) return false;
        const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
        if (ipv4) {
          const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
          if (a === 10 || a === 127 || a === 0) return false;
          if (a === 169 && b === 254) return false;
          if (a === 172 && b >= 16 && b <= 31) return false;
          if (a === 192 && b === 168) return false;
          if (a === 100 && b >= 64 && b <= 127) return false;
        }
        return true;
      };

      const fetchPublicSafe = async (rawUrl) => {
        let cur = rawUrl;
        if (!isSafePublicHttpUrl(cur)) throw new Error('blocked private or invalid URL');
        for (let hop = 0; hop < 3; hop++) {
          const res = await fetch(cur, { redirect: 'manual', signal: AbortSignal.timeout(8000) });
          if (res.status >= 300 && res.status < 400) {
            const loc = res.headers.get('location');
            if (!loc) throw new Error(`redirect missing location (HTTP ${res.status})`);
            const next = new URL(loc, cur).toString();
            if (!isSafePublicHttpUrl(next)) throw new Error('blocked redirect to private or invalid URL');
            cur = next;
            continue;
          }
          return res;
        }
        throw new Error('too many redirects');
      };

      const URL_RE = /(https?:\/\/[^\s<>"']+\.(?:gif|png|jpe?g|webp)(?:\?[^\s<>"']*)?)/gi;
      const urlMatches = [...(input || '').matchAll(URL_RE)];
      const filteredUrlMatches = urlMatches.filter((m) => !/(?:cdn\.discordapp\.com|media\.discordapp\.net)\/emojis\//i.test(m[1]));
      for (const m of filteredUrlMatches) {
        const fullUrl = m[1];
        let urlName = 'stolen_emoji';
        try {
          const parsed = new URL(fullUrl);
          const parts = parsed.pathname.split('/');
          const filename = parts[parts.length - 1];
          if (filename) urlName = filename;
        } catch {}
        const singleNameArg = filteredUrlMatches.length === 1
          ? args.find(a => a && !a.startsWith('http') && !a.startsWith('<'))
          : null;
        addItem({
          type: 'asset',
          name: cleanEmojiName(singleNameArg || urlName),
          url: fullUrl
        });
      }

      // 7. Tenor URLs in input
      const TENOR_RE = /(https?:\/\/(?:media\.tenor\.com|tenor\.com\/view)\/[^\s<>"']+)/gi;
      const tenorMatches = [...(input || '').matchAll(TENOR_RE)];
      for (const m of tenorMatches) {
        let tenorUrl = m[1];
        if (tenorUrl.includes('tenor.com/view/') && isSafePublicHttpUrl(tenorUrl)) {
          try {
            const tr = await fetch(tenorUrl, { headers: { 'User-Agent': 'Mozilla/5.0' }, redirect: 'manual', signal: AbortSignal.timeout(8000) });
            if (tr.ok) {
              const thtml = await tr.text();
              const om = thtml.match(/<meta property=["']og:image["'] content=["']([^"']+)["']/i) ||
                         thtml.match(/(https:\/\/[a-z0-9._/-]+\.gif)/i);
              if (om && om[1] && isSafePublicHttpUrl(om[1])) tenorUrl = om[1];
            }
          } catch {}
        }
        if (tenorUrl.includes('.gif') || tenorUrl.includes('media.tenor.com')) {
          const singleNameArg = tenorMatches.length === 1
            ? args.find(a => a && !a.startsWith('http') && !a.startsWith('<'))
            : null;
          addItem({
            type: 'asset',
            name: cleanEmojiName(singleNameArg || 'tenor_gif'),
            url: tenorUrl
          });
        }
      }

      if (!items.length) {
        return sendReply(cv2.warn(
          'No Emojis or GIFs Found',
          `Provide a custom emoji, attach a GIF/image, or reply to a message containing one.\n\n**Usage Examples:**\n-# ${BULLET_EMOJI} Attach a \`.gif\` or image file with \`!steal [optional_name]\`\n-# ${BULLET_EMOJI} Paste custom emojis: \`!steal :pog: :hype:\`\n-# ${BULLET_EMOJI} Paste an image/GIF link: \`!steal https://example.com/logo.gif [name]\`\n-# ${BULLET_EMOJI} Reply to any GIF or emoji message with \`!steal\``
        ));
      }

      const added = [];
      const failed = [];

      const { isExtraOwnerOrHigher } = await import('../utils/helpers.js');
      const isOwner = isExtraOwnerOrHigher(user.id, guild);

      for (const item of items) {
        const name = item.name;

        if (item.id && guild.emojis.cache.has(item.id)) {
          failed.push(`\`${name}\` - already present in server`);
          continue;
        }

        if (!isOwner && guild.emojis.cache.some(e => e.name === name)) {
          failed.push(`\`${name}\` - name \`${name}\` already in use`);
          continue;
        }

        try {
          let response = await fetchPublicSafe(item.url);
          if (!response.ok && item.fallbackUrl && item.fallbackUrl !== item.url) {
            response = await fetchPublicSafe(item.fallbackUrl);
          }
          if (!response.ok) throw new Error(`Download failed (HTTP ${response.status})`);
          const cl = Number(response.headers.get('content-length') || 0);
          if (cl > 6 * 1024 * 1024) throw new Error('source file exceeds 6MB limit');

          const arrayBuffer = await response.arrayBuffer();
          if (arrayBuffer.byteLength > 6 * 1024 * 1024) throw new Error('source file exceeds 6MB limit');
          let buffer = Buffer.from(arrayBuffer);
          const isGif = buffer.slice(0, 3).toString('ascii') === 'GIF' || item.url.toLowerCase().includes('.gif');

          // Auto-optimize buffer if larger than Discord's 256KB emoji limit
          if (buffer.length > 256 * 1024) {
            buffer = await optimizeEmojiBuffer(buffer, isGif);
          }

          // Discord emoji 256KB size limit check
          if (buffer.length > 256 * 1024) {
            failed.push(`\`${name}\` - file exceeds Discord's 256KB emoji limit (${(buffer.length / 1024).toFixed(1)}KB)`);
            continue;
          }

          const created = await guild.emojis.create({
            attachment: buffer,
            name: name,
            reason: `Stolen by ${user.tag || user.username}`
          });
          added.push(created.toString());
        } catch (err) {
          const reason = err?.code === 30008 || err.message?.includes('30008')
            ? 'server emoji slots are full'
            : err?.code === 50013 || err.message?.includes('50013')
            ? 'missing Manage Expressions permission'
            : (err?.code === 50035 && /256/.test(err.message || '')) || err.message?.includes('256')
            ? 'file exceeds Discord 256KB emoji limit'
            : err.message || 'unknown error';
          failed.push(`\`${name}\` - ${reason}`);
        }
      }

      const lines = [];
      if (added.length) lines.push(`**Added (${added.length}):**\n${added.join(' ')}`);
      if (failed.length) lines.push(`**Failed (${failed.length}):**\n${failed.join('\n')}`);

      if (added.length > 0 && failed.length === 0) {
        return sendReply(cv2.success(
          `Emoji Added | <a:03_tick_circle:1565665642084827206>`,
          lines.join('\n\n')
        ));
      }

      if (added.length > 0 && failed.length > 0) {
        return sendReply(cv2.warn(
          `Steal Partial - ${added.length}/${items.length} Added`,
          lines.join('\n\n')
        ));
      }

      return sendReply(cv2.danger(
        'Steal Failed',
        lines.join('\n\n')
      ));
      } catch (err) {
        console.error('[Steal] Unexpected error:', err);
        return await sendReply(cv2.danger('Steal Failed', `An unexpected error occurred: \`${err.message}\``));
      }
    }
  },
  {
    name: 'prefix',
    aliases: ['setprefix'],
    description: 'Set a custom prefix for the server',
    type: 1,
    options: [
      {
        name: 'new_prefix',
        description: 'The new custom prefix to use',
        type: 3, // STRING
        required: true
      }
    ],
    async executePrefix(message, args) {
      const { isBotOwnerOrServerOwnerStrict } = await import('../utils/helpers.js');
      if (!isBotOwnerOrServerOwnerStrict(message.author.id, message.guild)) {
        return message.reply(cv2.danger('Access Denied', 'Only the **Bot Owner** or **Server Owner** can use this command.'));
      }
      
      const newPrefix = args.join(' ');
      if (!newPrefix) {
        return message.reply(cv2.warn('Missing Prefix', `Please provide a new prefix. Example: \`@Athena Prime prefix !\``));
      }

      db.updateGuildConfig(message.guild.id, { prefix: newPrefix });
      await message.reply(cv2.success('Prefix Updated', `The bot's prefix has been successfully updated to \`${newPrefix}\``));
    },
    async executeSlash(interaction) {
      const { isBotOwnerOrServerOwnerStrict } = await import('../utils/helpers.js');
      if (!isBotOwnerOrServerOwnerStrict(interaction.user.id, interaction.guild)) {
        return interaction.reply(cv2.danger('Access Denied', 'Only the **Bot Owner** or **Server Owner** can use this command.'));
      }

      const newPrefix = interaction.options.getString('new_prefix');
      db.updateGuildConfig(interaction.guild.id, { prefix: newPrefix });
      await interaction.reply(cv2.success('Prefix Updated', `The bot's prefix has been successfully updated to \`${newPrefix}\``));
    }
  }
];

// ==========================================
// HELPERS
// ==========================================

function formatUptime(ms) {
  const seconds = Math.floor(ms / 1000);
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;

  const parts = [];
  if (days > 0) parts.push(`**${days}**d`);
  if (hours > 0) parts.push(`**${hours}**h`);
  if (minutes > 0) parts.push(`**${minutes}**m`);
  if (secs > 0 || parts.length === 0) parts.push(`**${secs}**s`);
  return parts.join(' ');
}

async function getStatusEmbed(client, guild) {
  const config = db.getGuildConfig(guild.id);
  const uptimeMs = Date.now() - (client.bootTimestamp || Date.now());
  const apiMs = Math.round(client.ws.ping);

  const onEmoji = '<:on:1533844867191406672>';
  const offEmoji = '<:off:1533844858983157851>';
  
  const getStatusText = (isEnabled) => isEnabled ? `${onEmoji} **ENABLED**` : `${offEmoji} **DISABLED**`;

  const antiNukeStatus = getStatusText(config.antiNukeEnabled);
  const firewallStatus = getStatusText(config.antiNukeEnabled); // Athena Firewall is tied to core security
  const antiSpamStatus = getStatusText(config.antiSpamEnabled);
  const antiInviteStatus = getStatusText(config.antiInviteEnabled !== false);
  const antiLinkStatus = getStatusText(config.antiLinkEnabled);
  const raidModeStatus = config.raidMode ? `${onEmoji} **ENGAGED**` : `${offEmoji} **STANDBY**`;

  const fields = [
    { name: 'Bot Uptime', value: formatUptime(uptimeMs), inline: true },
    { name: 'Gateway Latency', value: `**${apiMs}ms**`, inline: true },
    { name: 'Servers Protected', value: `**${client.guilds.cache.size}**`, inline: true },
    { name: 'Anti-Nuke Shield', value: antiNukeStatus, inline: true },
    { name: 'Athena Firewall', value: firewallStatus, inline: true },
    { name: 'Anti-Spam Filter', value: antiSpamStatus, inline: true },
    { name: 'Anti-Invite Blocker', value: antiInviteStatus, inline: true },
    { name: 'Anti-Link Filter', value: antiLinkStatus, inline: true },
    { name: 'Raid Mode', value: raidModeStatus, inline: true },
    { name: 'Warning Ceiling', value: `\`${config.maxWarnings} Warnings\``, inline: true }
  ];

  const statusEmbed = cv2.security(
    'Athena Prime - Security Status',
    `Real-time security overview for **${guild.name}**.\nYour server is fully armed and continuously monitored by ${client.user}.\n\n**God Level Security - ENABLED**`,
    fields
  );

  return statusEmbed;
}

export const helpModules = [
  { id: 'security', category: 'SECURITY & ACCESS CONTROL', shortLabel: 'Security', label: 'Security Commands', emoji: 'security', commands: [
    "`!sectrack / !secwatch / !secradar <overview|transport|wiretap|auth|recovery|shields>` - Unified security tracking & explanations (`!securitytrack`, `!tracksec`, `!antinuketrack`, `!threattrack`, `!shieldtrack`, `!trackshield`, `!threatradar`, `!secmonitor`, `!guardtrack`, `!trackops`) `[Server/Extra]`",
    "`!combatops / !strikeops` - Combat telemetry & strike timeline `[Server/Extra]`",
    "`!liveops combat` - LiveOps combat & socket pool dashboard `[Server/Extra]`",
    "`!auth / !tiers` - Authorization tiers (Admin/Mod/Staff) `[Extra Owner]`",
    "`!tier / !mytier / !perms` - Check your clearance tier `[Public]`",
    "`!antinuke <config|status|records|guide>` - Antinuke panel `[Extra Owner]`",
    "`!botwhitelist add <botId>` - Grant bot Anti-Nuke immunity `[Server Owner]`",
    "`!botwhitelist remove <botId> / !botunwhitelist` - Revoke bot immunity `[Server Owner]`",
    "`!botwhitelist list` - List whitelisted bots `[Server Owner]`",
    "`!unbypassable [deploy]` - Deploy persistence sentinels `[Extra Owner]`",
    "`!firewall / !fw / !matrix` - Telemetry matrix & defense status `[Public]`",
    "`!security <enable|disable all|status>` - 32-shield antinuke `[Extra Owner]`",
    "`!security <enable|disable> <module>` - Toggle antinuke shield `[Extra Owner]`",
    "`!entry / !gate / !screening` - Member join screening `[Extra Owner]`",
    "`!spampermit / !spamrevoke <@user>` - Spam bypass controls `[Extra Owner]`",
    "`!emergency / !panic` - Channel blackout & verification lock `[Server Owner]`",
    "`!endemergency / !unpanic` - Lift blackout & restore perms `[Server Owner]`",
    "`!lockdown / !ld <1|2|3|off>` - Channel lockdown (Tiers 1-3) `[Extra Owner]`",
    "`!unlockdown / !unld` - Restore pre-lockdown permissions `[Extra Owner]`",
    "`!serverhealth / !audit` - Perms & hierarchy diagnostics `[Extra Owner]`",
    "`!honeypot / !trap [setup|remove]` - Canary trap & auto-ban `[Extra Owner]`",
    "`!decapitate / !purgehooks` - Sweep rogue webhooks `[Extra Owner]`",
    "`!timemachine / !snapshot [create|list|restore]` - Delta rollback `[Extra Owner]`",
    "`!exploitscan / !auditperms [patch]` - Vuln scan & Auto-Patch `[Extra Owner]`",
    "`!incident / !raidreport` - Post-raid dossier & forensics `[Extra Owner]`",
    "`!anomaly / !burstguard [on|off]` - Staff anomaly guard `[Extra Owner]`",
    "`!gatekeeper / !raidgate [on|off]` - Age/avatar join gate `[Extra Owner]`",
    "`!dualkey / !twomanrule [toggle|auth]` - Two-man approval `[Server Owner]`",
    "`!burn / !whisper [@users] [mins]` - Ephemeral burn rooms `[Extra Owner]`",
    "`!antighostping / !agp [on|off]` - Deleted mention sentry `[Extra Owner]`",
    "`!simnuke / !nukesim` - Simulate sub-1ms interception `[Extra Owner]`",
    "`!panichistory / !defconhistory` - DEFCON & lockdown history `[Extra Owner]`",
    "`!raidmode [status|on|off]` - Raid join-velocity lockdown `[Extra Owner]`",
    "`!lockapps / !unlockapps` - Lock server integrations `[Extra Owner]`",
    "`!scanserver` - Audit risky bot & onboarding perms `[Extra Owner]`",
    "`!neutralizeonboarding` - Neutralize risky onboarding roles `[Extra Owner]`",
    "`!config / !cfg` - Security & thresholds dashboard `[Extra Owner]`",
    "`!learn / !lambda / !selflearn [status|on|off]` - Self-learning AI `[Extra Owner]`",
    "`!bl / !botban <@user|ID> [reason]` - Bot blacklist `[Bot/Extra Owner]`",
    "`!unbl / !botunban <@user|ID>` - Lift bot blacklist `[Bot/Extra Owner]`",
    "`!bllist` - List blacklisted bot accounts `[Bot/Extra Owner]`",
    "`!np` - Global No-Prefix access manager `[Bot Owner]`",
    "`!modmode` - Maintenance pause for edits `[Server Owner]`"
  ] },
  { id: 'filters', category: 'SECURITY & ACCESS CONTROL', shortLabel: 'Filters', label: 'Automod Filters', emoji: 'filters', commands: [
    "`!automod` - Open Automated Moderation & Security Dashboard `[Extra Owner]`",
    "`!automod ai on|off` - Toggle AI Toxicity, Sentiment & Doxxing AutoMod `[Extra Owner]`",
    "`!automod config / advanced` - Interactive Automod advanced configuration `[Extra Owner]`",
    "`!automod bypass add @role` - Grant role bypass for specific automod modules `[Extra Owner]`",
    "`!automod bypass remove @role` - Revoke automod bypass from role `[Extra Owner]`",
    "`!automod bypass list` - View all active granular automod bypass roles `[Extra Owner]`",
    "`!automoderator` - Automated Moderation & Security Dashboard `[Extra Owner]`",
    "`!wordfilter / !wf add <phrase>` - Add phrase to automod word filter `[Extra Owner]`",
    "`!wordfilter / !wf remove <phrase>` - Remove phrase from word filter `[Extra Owner]`",
    "`!wordfilter / !wf list` - View all active filtered words & phrases `[Extra Owner]`",
    "`!antilink` - Open Interactive Anti-Link & Invite Dashboard `[Extra Owner]`",
    "`!linksallow add <domain>` - Whitelist specific domain to bypass link filter `[Extra Owner]`",
    "`!linksallow remove <domain>` - Remove domain from whitelist `[Extra Owner]`",
    "`!linksallow list` - View all whitelisted allowed domains `[Extra Owner]`",
    "`!linksallow allowall` - Allow all links globally `[Extra Owner]`",
    "`!linksallow disallowall` - Disallow all links globally `[Extra Owner]`",
    "`!ignore <#channel>` - Tell automod to ignore a channel `[Extra Owner]`",
    "`!ignorechan <#channel>` - Add or remove channel from automod inspection `[Extra Owner]`",
    "`!ignorecat <category>` - Add or remove entire category from automod inspection `[Extra Owner]`",
    "`!ignoreall / !unignoreall` - Ignore or unignore all text channels `[Extra Owner]`",
    "",
    "-# **__Filter Management:__**",
    "-# <a:target_blink:1565667466984554588> **__AI Toxicity AutoMod:__** Autonomous neural filtering of doxxing attempts (IPs, SSNs, phone numbers) and severe violent harassment (Optional).",
    "-# <a:target_blink:1565667466984554588> Whitelisting domains overrides the anti-link filter for those specific links.",
    "-# <a:target_blink:1565667466984554588> Automod bypass roles apply to spam, caps, and raid limits.",
    "-# **__Advanced Threat Firewall:__**",
    "-# <a:target_blink:1565667466984554588> **__Multi-Vector Flood & Ping Protection:__** Detects rapid bursts, sustained channel floods, repetitive spam, vertical walls, and 3+ rapid user ping bursts (`1/max` strike progression)."
  ] },
  { id: 'quarantine', category: 'SECURITY & ACCESS CONTROL', shortLabel: 'Quarantine', label: 'Quarantine System', emoji: 'quarantine', commands: [
    "`!setupquarantine / !qrsetup / !quarantinesetup` - Auto-setup role, category, text & VC, sync permissions `[Extra Owner]`",
    "`/setupquarantine` - Slash command to deploy, assign leftovers, and sync permissions `[Extra Owner]`",
    "`!qrmanager setup / /qrmanager action:Setup` - Auto-setup, assign unparented channels, & fix all permissions `[Extra Owner]`",
    "`!qrmanager setrole|setcategory|setchannel|setvc|status` - Manage quarantine configuration and view status `[Extra Owner]`",
    "`!quarantine / !qr / !q / !isolate / !jail / !freeze / !detain @user [duration] [reason]` - Strip roles and isolate member `[Extra Owner]`",
    "`!unquarantine / !unq / !lift / !unjail / !unfreeze / !release / !pardon / !free @user` - Lift quarantine status & restore roles `[Extra Owner]`",
    "`!massquarantine / !mq @role` - Quarantine all members of a role `[Extra Owner]`",
    "`!massunquarantine / !unmq` - Release all currently quarantined members `[Extra Owner]`",
    "`!lockdown / !ld on|off` - Restrict channel to staff only `[Extra Owner]`",
    "`!maxwarnings <amount>` - Configure warnings before auto-quarantine `[Extra Owner]`",
    "",
    "-# **__Quarantine Architecture & Aliases:__**",
    "-# <a:target_blink:1565667466984554588> **__Quarantine Aliases:__** `!qr`, `!q`, `!isolate`, `!jail`, `!freeze`, `!detain`, `!contain`, `!detention`, `!quarzone`, `!quarantinezone`, `!jailuser`, `!isolateuser`, `!freezeuser`, `!quaruser`, `!quarantined`, `!isolation`, `!iso`, `!lock`, `!timeoutq`, `!quar`.",
    "-# <a:target_blink:1565667466984554588> **__Unquarantine Aliases:__** `!unq`, `!lift`, `!unqr`, `!unjail`, `!unfreeze`, `!release`, `!free`, `!pardon`, `!liftquarantine`, `!removequarantine`, `!remquarantine`, `!unquarzone`, `!freeuser`, `!releaseuser`, `!unjailuser`, `!unfreezeuser`, `!pardonuser`, `!uncontain`, `!undetain`, `!dequarantine`, `!unquarantined`.",
    "-# <a:target_blink:1565667466984554588> **__Dual-Quarantine Protection:__** General Admins cannot lift quarantine. If an unauthorized admin attempts manual role removal, both the target and the admin are quarantined.",
    "-# <a:target_blink:1565667466984554588> **__Manual UI Removal:__** Whitelisted users, Extra Owners, and Server Owners can lift quarantine manually directly in Discord by removing the role.",
    "-# <a:target_blink:1565667466984554588> **__Smart Auto-Setup:__** Creates leftover components, aligns them under `.      You Have Been Quarantined`, and syncs permissions.",
    "-# <a:target_blink:1565667466984554588> **__Pure Font Naming:__** All categories and channels use clean typography without emojis.",
    "-# <a:target_blink:1565667466984554588> **__Role Color:__** Dedicated red `#ff0000` Quarantined role with zero global permissions.",
    "-# <a:target_blink:1565667466984554588> **__Full Isolation:__** Isolated users cannot view, message, or connect to any normal channel.",
    "-# <a:target_blink:1565667466984554588> **__Channel Sweeper:__** Automatically syncs deny overwrites across all channels to prevent evasion."
  ] },
  { id: 'whitelist', category: 'SECURITY & ACCESS CONTROL', shortLabel: 'Whitelist', label: 'Whitelist Manager', emoji: 'whitelist', commands: [
    "`!whitelist / !wl` - Opens Whitelist Overview Panel with Synced Looping Animated GIF HUD & Progress Bar `[Extra Owner]`",
    "`!wl <user/role>` - Quick-whitelist for standard actions with Animated Clearance HUD `[Extra Owner]`",
    "`!unwl <user/role>` - Remove user or role from whitelist `[Extra Owner]`",
    "`!wlist` - View all whitelisted entities `[Extra Owner]`",
    "`!extraowner add|remove @user` - Grant or revoke full system bypass `[Server Owner]`",
    "`!extraowner list` - View current server extra owners `[Extra Owner]`",
    "",
    "-# **__The Whitelist Interface:__**",
    "-# <a:target_blink:1565667466984554588> Allows granting specific bypasses (e.g., allow Mass Ban but block Channel Delete).",
    "-# <a:target_blink:1565667466984554588> Supports **__Custom Trigger Limits__** (e.g., allowed to kick 5 members max per hour).",
    "-# <a:target_blink:1565667466984554588> **__Interactive Whitelist Dashboard:__** Features high-speed Components V2 controls with real-time clearance meters and custom limits."
  ] },
  
  { id: 'moderation', category: 'SERVER MANAGEMENT', shortLabel: 'Mods', label: 'Moderation Tools', emoji: 'mod', commands: [
    "`!ban / !b @user [reason]` - Ban a member `[Extra Owner]`",
    "`!tempban @user <time> [reason]` - Temporary ban with auto-unban `[Extra Owner]`",
    "`!unban <userid>` - Unban user by ID `[Extra Owner]`",
    "`!unbanall` - Remove ALL active server bans `[Server Owner]`",
    "`!kick / !k @user [reason]` - Kick a member `[Extra Owner]`",
    "`!timeout / !to @user [time] [reason]` - Timeout a member `[Extra Owner]`",
    "`!temptimeout @user <time> [reason]` - Timed temporary timeout `[Extra Owner]`",
    "`!untimeout / !unto / !removetimeout @user` - Remove timeout `[Extra Owner]`",
    "`!warn / !w @user [reason]` - Warn a member `[Extra Owner]`",
    "`!warnings @user` - View member warnings `[Public]`",
    "`!staffpulse / !modstats [@user]` - Staff moderation quotas & rankings `[Staff]`",
    "`!clearwarns / !cw @user` - Clear member warnings `[Extra Owner]`",
    "`!purge / !clear [amount]` - Bulk delete messages `[Extra Owner]`",
    "`!slowmode <seconds>` - Set channel slowmode `[Extra Owner]`",
    "`!nuke` - Clone and wipe current channel `[Extra Owner]`",
    "`!muteall / !unmuteall` - Server mute/unmute current VC `[Extra Owner]`",
    "`!deafenall / !undeafenall` - Server deafen/undeafen current VC `[Extra Owner]`",
    "`!voicesuppress / !suppress [@u1 @u2]` - 1–25 user dropdown VC Mute & Stage Suppress (`!vs`, `!suppressvc`, `!silencemic`, `!shh`, `!quietvc`, `!reducevoice`) `[Extra Owner]`",
    "`!unsuppress [@u1 @u2]` / `!suppress clear` - Release suppression & unmute in VC (`!unvs`, `!releasevoice`, `!unshh`) `[Extra Owner]`",
    "`!cammode / !camvc <on|off|all|status> [#vc]` - Enforce unmuted audio & 3s camera gate in VC `[Server Owner]`",
    "`!hide / !unhide` - Hide or unhide channel `[Extra Owner]`",
    "`!sync / !syncall` - Sync permissions with category `[Extra Owner]`",
    "`!adel / !radel @user` - Enable or remove auto-delete for user `[Extra Owner]`",
    "`!ur @user <new_name>` - Update member nickname `[Extra Owner]`",
    "`!editrole / !er <@role>` - Role Manager GUI (rename, hex, perms, clone, delete) `[Extra Owner]`",
    "`!createrole / !cr` - Interactive Role Creator GUI `[Extra Owner]`",
    "`!deleterole / !dr <@roles...> / !role delete` - Delete server role(s) `[Bot/Extra Owner]`",
    "`!addrole / !removerole @user @role` - Assign or remove a role `[Extra Owner]`",
    "`!striproles @user` - Strip all roles from member `[Extra Owner]`",
    "`!createchannel / !createc <name>` - Create text channel `[Extra Owner]`",
    "`!createvc / !makevc <name> [limit]` - Create voice channel `[Extra Owner]`",
    "`!deletechannel / !delc <#channel...>` - Delete channel(s) `[Extra Owner]`",
    "`!delcat / !deletecategory <category>` - Delete category (keep channels) `[Extra Owner]`",
    "`!delcatall / !deletecategoryall <category>` - Delete category & channels `[Extra Owner]`",
    "`!createthread / !ct <name>` - Create public/private thread `[Extra Owner]`",
    "`!archivethread / !ta / !deletethread / !td` - Archive or delete thread `[Extra Owner]`",
    "`!say <message>` - Send raw text message via bot `[Extra Owner]`",
    "`!csay / !sayc / !saycv2 [#channel|id] <message>` - Send exact text (multi-line & optional image) inside a borderless CV2 container `[Manage Messages]`",
    "`!announce` / `/announce` - Interactive announcement builder with **Edit Published** & **Load by ID / Link** `[Manage Messages]`",
    "`!announce edit <messageLink|messageId|#channel id>` / `/announce edit` - Live-edit any published announcement anytime `[Manage Messages]`",
    "`!aiannounce [prompt] [#channel]` - AI Announcement Studio with live preview `[Extra Owner]`",
    "`!fck @user <reason>` - Direct official warning DM `[Server Owner]`"
  ] },
  { id: 'mass_actions', category: 'SERVER MANAGEMENT', shortLabel: 'Mass Mod', label: 'Mass Actions', emoji: 'mass', commands: [
    "`!massban` - Open interactive menu to ban multiple users `[Extra Owner]`",
    "`!masskick` - Open interactive menu to kick multiple users `[Extra Owner]`",
    "`!masstimeout / !mto` - Open interactive menu to timeout multiple users `[Extra Owner]`",
    "`!unbanall / !massunban` - Removes ALL active bans from the server `[Server Owner]`",
    "`!massmove` - Open menu to move all members in VC `[Extra Owner]`",
    "`!massdc` - Open menu to disconnect all members in VC `[Extra Owner]`",
    "`!massaddrole / !mar @role` - Interactively grant role to members across VC or server `[Extra Owner]`",
    "`!massremoverole / !mrr @role` - Interactively remove role from members `[Extra Owner]`",
    "`!massstrip / !ms @role` - Strip role from all members with backup `[Extra Owner]`",
    "`!massrestore / !mrestore @role` - Restore stripped role to all members `[Extra Owner]`",
    "`!wipeemojis` - Bulk delete all custom emojis from server `[Server Owner]`",
    "",
    "-# **__Mass Mod Guidance:__**",
    "-# These commands spawn CV2 panels that allow selecting targets from specific voice channels, roles, or text channels. Protected and whitelisted users are automatically skipped."
  ] },

  { id: 'studio', category: 'SERVER MANAGEMENT', shortLabel: 'Studio', label: 'Studio & Audits', emoji: 'config', commands: [
    "`!aiannounce [prompt] [#channel] / /aiannounce` - Neural Announcement Studio with Pinterest banner support, live preview & channel selector `[Extra Owner]`",
    "`!studio create` - Interactive Container & Embed Studio builder (supports direct Pinterest links) `[Extra Owner]`",
    "`!studio list` - View all saved server announcement and container templates `[Extra Owner]`",
    "`!studio send <template_id> [#channel]` - Dispatch saved container template to channel `[Extra Owner]`",
    "`!studio delete <template_id>` - Permanently delete saved container template `[Extra Owner]`",
    "`!auditlogs / !audit [@user] [limit]` - Forensic audit log search with action classification and time filters `[Extra Owner]`",
    "",
    "-# **__Studio & Forensic Architecture:__**",
    "-# <a:target_blink:1565667466984554588> **__AI Announcement Studio:__** Neural speech enhancement transforms rough ideas into formatted Discord announcements with custom emojis, direct Pinterest banners, and live preview.",
    "-# <a:target_blink:1565667466984554588> **__Universal Media Pipeline:__** Announcement banners and studio embed containers support direct Pinterest links (`pin.it` & `pinterest.com`) with uncompressed master extraction.",
    "-# <a:target_blink:1565667466984554588> **__Custom Container Templates:__** Create and persist reusable CV2 borderless layouts across reboots.",
    "-# <a:target_blink:1565667466984554588> **__Forensic Audit Logs:__** Real-time Gateway API audit log inspection with moderator/target filtering."
  ] },

  { id: 'ai', category: 'AI & SYSTEM INTELLIGENCE', shortLabel: 'AI & Medical', label: 'AI, Medical & System Intelligence', emoji: 'ai', commands: [
    "`!medical / !med / !doctor / !august [query|lab|rx|emergency]` - August-AI style clinical companion (symptom triage, blood/lab PDF & photo decoder, Rx safety; works privately in DMs too!) `[Public]`",
    "`!ask <prompt> / /ask <prompt> [attachment]` - Direct AI query engine supporting images, PDFs & medical questions `[Public]`",
    "`!persona <medical|tsundere|cyberpunk|butler|sensei|default>` - Switch conversational AI personality profile `[Extra Owner]`",
    "`!aimode [#channel] / !aimode bind` - Open AI Mode Control Panel or bind channels for natural English/Tamil/Tanglish Athena chat `[Extra Owner]`",
    "`!aimode on|off|mention <on|off>|unbind` - Toggle conversational AI mode, @Athena replies & unbind channels `[Extra Owner]`",
    "`!athena <question> / /athena <query>` - Interactive AI Specialist explaining all 390+ commands (1,440+ triggers) & step-by-step setups `[Public]`",
    "`!athena` (no args) - Interactive Quick-Action Guidance Hub with one-click domain explainers `[Public]`",
    "`!aiannounce [prompt] [#channel] / /aiannounce` - AI Announcement Studio to craft, format, enhance & preview broadcasts `[Extra Owner]`",
    "`!explain / !architecture [topic/cmd]` - Interactive multi-page architectural breakdowns & exploit analyses `[Public]`",
    "`!explain aiannounce` - Deep-dive architecture of AI Announcement Studio, custom emojis & live studio `[Public]`",
    "`!explain athena / !explain guide` - Deep-dive architecture of Athena's AI Guide, RAG & button generator `[Public]`",
    "",
    "-# **__Athena AI & Medical Specialist Capabilities:__**",
    "-# <a:target_blink:1565667466984554588> **__Medical & Health Companion (August AI Style):__** Jargon-free symptom triage, emergency red-flag alerts, blood/lab PDF & photo breakdown (`!med lab`), and prescription/pill decoding (`!med rx`).",
    "-# <a:target_blink:1565667466984554588> **__AI Announcement Studio:__** Turns brief, typo-laden notes into polished Discord announcements with custom emojis, live ephemeral preview, and channel targeting.",
    "-# <a:target_blink:1565667466984554588> **__390+ Command Deep-Dive & Live Knowledge Base:__** Full awareness of all live commands, aliases, slash availability, permissions, and features across every bot module.",
    "-# <a:target_blink:1565667466984554588> **__Clearance-Enforced Live Actions (English & Tanglish):__** In `!aimode` channels, ask Athena directly to set up/update/test `!welcome` & `!leave`, publish/edit/delete/replace announcements, send `!csay` containers, edit/delete/replace/pin messages, configure sticky/autonick/autorole/autoreact/serverlogs/prefix/accent/persona/server profile/voice suppress/whitelist/botwhitelist/ignore/nick, moderate, manage channels/roles/VCs, and toggle shields—strictly obeying your exact clearance tier with zero bypasses.",
    "-# <a:target_blink:1565667466984554588> **__Fuzzy Typo Auto-Correction:__** Powered by Damerau-Levenshtein distance. Typo variations (e.g. `!athena how to use rnkthme`, `tcikets`, `atninuke`) are automatically recognized and resolved.",
    "-# <a:target_blink:1565667466984554588> **__Prefix-First Step-by-Step Walkthroughs:__** Guides users step-by-step with clean markdown codeblocks (`!command ...`) while clarifying if slash commands or dashboard alternatives exist.",
    "-# <a:target_blink:1565667466984554588> **__Context-Aware Multi-Turn Thread Memory:__** Retains conversation history for 10 minutes in each channel, allowing natural follow-up questions without re-typing context.",
    "-# <a:target_blink:1565667466984554588> **__Clearance-Aware Adaptive Guidance:__** Dynamically checks user permissions (Bot Owner, Server Owner, Extra Owner, Public) and tailors instructions to their exact clearance.",
    "-# <a:target_blink:1565667466984554588> **__One-Click Interactive Action Buttons:__** Provides neutral grey action buttons (`style: 2`) to instantly launch setups, view statuses, or switch themes with 1 click.",
    "-# <a:target_blink:1565667466984554588> **__On-Demand Custom Button Generator:__** Need a specific button? Ask Athena in your question or follow-up and custom grey action buttons are generated on demand.",
    "-# <a:target_blink:1565667466984554588> **__Live Thinking Telemetry:__** Real-time progress timer showing elapsed seconds during Google Gemini 3.8 Flash neural processing.",
    "-# **__Neural Intelligence Architecture:__** Powered by Google Gemini 3.8 Flash with multi-tier failover and high-speed edge reasoning."
  ] },

  { id: 'tickets', category: 'UTILITIES & INTEGRATIONS', shortLabel: 'Tickets', label: 'Ticket System', emoji: 'tickets', commands: [
    "`!ticket setup <#category> <@staffRole> [ai_on]` - Configure category, staff roles & optional AI triage `[Extra Owner]`",
    "`!ticket log <#channel>` - Configure automatic transcript export archive channel `[Extra Owner]`",
    "`!ticket ai on|off` - Toggle Smart Ban Appeals & AI Ticket Triage `[Extra Owner]`",
    "`!ticket export / !ticket transcript` - Export live HTML & UTF-8 TXT transcript of current ticket `[Public]`",
    "`!ticket claim / !claim` - Claim active ticket ownership (awards Staff Pulse quota) `[Staff]`",
    "`!ticket lock / !ticket unlock` - Lock/unlock member messaging inside ticket `[Staff]`",
    "`!ticket add @user` - Add a member to active ticket channels `[Staff]`",
    "`!ticket remove @user` - Remove a member from active ticket channels `[Staff]`",
    "`!close` - Resolve ticket & auto-export transcripts to Server Owner, Staff, Closer & Member `[Public]`",
    "`!rename <name>` - Rename active ticket channel `[Staff]`",
    "`!ticketpanel` - Deploy interactive ticket panel manager with custom dropdowns & Pinterest media `[Extra Owner]`",
    "",
    "-# **__Ticket System Capabilities:__**",
    "-# <a:target_blink:1565667466984554588> **__Auto-Export Engine:__** On ticket closure, automatically compiles forensic **HTML interactive transcripts** and **UTF-8 TXT archives** and dispatches them to Server Owner DMs, Assigned Staff DMs, Closer DMs, Member DMs, and the dedicated log channel.",
    "-# <a:target_blink:1565667466984554588> **__Staff Pulse Quota Credit:__** Resolving and claiming tickets automatically feeds the Staff Pulse moderation activity telemetry.",
    "-# <a:target_blink:1565667466984554588> Features **__Dropdown Menus__**, **__Interactive Q&A Modals__**, and **__Beautiful CV2 Welcome Embeds__**.",
    "-# <a:target_blink:1565667466984554588> **__Universal Media & Pinterest Support:__** Ticket panel banner and thumbnail inputs support direct Pinterest links (`pin.it` & `pinterest.com`) with automatic uncompressed extraction.",
    "-# <a:target_blink:1565667466984554588> **__Smart Ban Appeals & AI Triage (Optional):__** Categorizes inquiries (Ban Appeal, Store/Coins, Bugs, Harassment) and creates executive summaries for staff.",
    "-# <a:target_blink:1565667466984554588> Automatically creates paired Voice Channels and Text Channels per ticket."
  ] },
  { id: 'tracking', category: 'UTILITIES & INTEGRATIONS', shortLabel: 'Tracking', label: 'Tracking & Logs', emoji: 'tracking', commands: [
    "`!serverlogs / !slogs` - Server Modification & Voice Status Logging panel `[Extra Owner]`",
    "`!serverlogs setup / bind <#ch> / test / disable` - Auto-create or bind `#server-logs` `[Extra Owner]`",
    "`!serverlogs module <name> <#ch|on|off|clear>` - Route/toggle individual log modules `[Extra Owner]`",
    "`!vcstatus <on|off|set <text>|clear>` - Toggle auto VC stats or set custom bot VC status `[Extra Owner / VC Perm]`",
    "`!serveroverview / !so` - Statbot 8-panel Server Overview (9 tabs & timeframes) `[Public]`",
    "`!userinfo / !ui / !whois [@user]` - Member profile, perms, badges & telemetry `[Public]`",
    "`!serverinfo / !sinfo / !si` - Server stats, hierarchy & metrics `[Public]`",
    "`!botstats / !bs / !bi / !binfo` - Bot performance, cluster info & telemetry `[Public]`",
    "`!top / !leaderboard / !lb` - Message & voice activity leaderboard `[Public]`",
    "`!stats / !mystats / !me [@user]` - Telemetry HUD or personal Canvas insights `[Public]`",
    "`!serverstats / !statsetup` - Dual-Mode `╭・Statistics` VC counters `[Extra Owner]`",
    "`!serverstats setup <status|classic>` - Deploy 2-ch Status or 3-ch Classic mode `[Extra Owner]`",
    "`!serverstats refresh` - Sync stats channels to live counts `[Extra Owner]`",
    "`!chatlb / !topchat` - Top chatters leaderboard `[Public]`",
    "`!voicelb / !topvoice` - Top voice members leaderboard `[Public]`",
    "`!invitelb / !topinvites` - Top inviters leaderboard `[Public]`",
    "`!syncinvites` - Sync invite tracker database `[Extra Owner]`",
    "`!invitesetup / !setinvites <#ch>` - Set invite logs channel `[Extra Owner]`",
    "`!invitedisable / !disableinvites` - Disable invite tracking `[Extra Owner]`",
    "`!bjoins / !bcmds / !bservers` - Bot growth metrics `[Public]`",
    "`!record / !voicelog` - Setup voice logging channel `[Extra Owner]`",
    "`!setdeletelog <#channel>` - Set deleted message log channel `[Extra Owner]`",
    "`!status` - Live bot health & security telemetry `[Public]`",
    "`!setgloballog / !removegloballog / !testgloballog` - Global cross-server logs `[Bot Owner]`",
    "",
    "-# **__Server Overview & Logging Suite:__**",
    "-# <a:target_blink:1565667466984554588> **Unified Server Logger:** Captures channel/role diffs, voice status pulses, emojis, webhooks & invites with audit executors.",
    "-# <a:target_blink:1565667466984554588> **`!stats` / `!stats me` / `!stats setup`:** Opens the 8-panel Overview (`24h`/`7d`/`30d`/`all`), renders Canvas activity cards, or configures `╭・Statistics`."
  ] },
  { id: 'config', category: 'UTILITIES & INTEGRATIONS', shortLabel: 'Config & Mgr', label: 'Server Manager & Config', emoji: 'config', commands: [
    "`!servermanager / !smgr [subcmd]` - Interactive 4-tab Server Manager (name, icon, banner, games, private server, traits, safety, channels) `[Extra Owner]`",
    "`!serverstats / !statsetup / !vcstats` - Dual-Mode `╭・Statistics` dashboard & switcher `[Extra Owner]`",
    "`!serverstats setup status` - Compact 2-channel **Voice Status Subtitles** with animated `<a:4964bouncingheart:1574534881776640010>` metrics `[Extra Owner]`",
    "`!serverstats setup classic` - Classic 3-channel renamed counters with 8 typography fonts `[Extra Owner]`",
    "`!serverstats refresh` - Sync statistics channels to live member & voice counts `[Extra Owner]`",
    "`!serverstats config <font>` - Change classic counter typography font `[Extra Owner]`",
    "`!serverstats disable` - Wipe statistics channels & `╭・Statistics` category `[Extra Owner]`",
    "`!serverlogs / !slogs` - Server Modification Logging dashboard `[Extra Owner]`",
    "`!serverlogs setup / create` - Create `Logs` category & `server-logs` channel `[Extra Owner]`",
    "`!serverlogs bind <#channel>` - Bind channel for server modification logs `[Extra Owner]`",
    "`!serverlogs module <name> <#ch|on|off|clear>` - Route individual log modules `[Extra Owner]`",
    "`!serverlogs test` - Dispatch test log embed `[Extra Owner]`",
    "`!serverlogs disable` - Disable server modification logging `[Extra Owner]`",
    "`!autorole / !autorole-config` - AutoRole & vanity status reward engine `[Extra Owner]`",
    "`!vcstatus <on|off|set <text>|clear>` - Toggle auto VC stats or set manual/custom bot VC status `[Extra Owner / VC Perm]`",
    "`!autovcstatus / !randomvc [on|off|shuffle]` - Rotate statuses on regular VCs `[Extra Owner]`",
    "`!accent <hex>` - Set server global CV2 accent color `[Extra Owner]`",
    "`!prefix <new_prefix>` - Change server command prefix `[Extra Owner]`",
    "`!servermanager / !smgr` - See top entry for all 9 aliases (`!serverprofile`, `!editserver`, `!manageServer`, `/servermanager`) `[Extra Owner]`",
    "`!setguildavatar` - Change bot server icon `[Extra Owner]`",
    "`!setguildbanner` - Change bot server banner `[Extra Owner]`",
    "`!sethomevc / !unsethomevc` - Bind bot to 24/7 home VC `[Extra Owner]`",
    "`!backup / !bcp create|info` - Server infrastructure Backup Suite `[Server Owner]`",
    "`!db status / backup / export / restore / setchannel` - Cloud Backup & Manifest Suite `[Bot Owner]`",
    "`!setsuggestions / !suggestchannel <#channel>` - Set suggestions channel `[Extra Owner]`",
    "`!starboard <#channel> [stars]` - Set starboard channel & threshold `[Extra Owner]`",
    "`!voicerole <@role|ID|Name|disable> / !vcrole` - Auto-assign VC role for members & bots `[Extra Owner]`",
    "`!setstatschannel <#channel>` - Set dedicated channel for stats commands `[Extra Owner]`",
    "`!setup` - Interactive Setup Wizard for logs & quarantine `[Extra Owner]`",
    "`!setstatus <#channel>` - Deploy 24/7 live bot status panel `[Bot Owner]`",
    "`!removestatus` - Remove 24/7 live status panel `[Bot Owner]`",
    "`!buildserver` - Auto-generate server layout & channels `[Server Owner]`",
    "`!remotevc <guildId> <vcId>` - Remotely bind bot home VC `[Bot Owner]`",
    "`!forceadmin / !unforceadmin` - Remote admin bridge `[Bot Owner]`",
    "`!dm / !dms [on|off|status]` - Toggle Athena tag DM notifications `[Extra Owner]`",
    "`!pingalerts / !unblockpings [serverId|all]` - View & unblock servers where you muted mention DM alerts (works in DMs & servers) `[Public]`",
    "`!autonick` - Interactive auto-nickname enforcer `[Extra Owner]`",
    "",
    "-# **Stats Bot Architecture**",
    "-# <a:target_blink:1565667466984554588> **Dual Mode & Sync:** Live **Voice Status Subtitles** or **Classic Counters** auto-syncing every 6 minutes + instant refresh."
  ] },

  { id: 'welcome', category: 'COMMUNITY & ENGAGEMENT', shortLabel: 'Welcome', label: 'Welcome & Leave', emoji: 'welcome', commands: [
    "`!welcome` - Open interactive Welcome Manager (Image, Thumb, Author/Footer Icons, Pinterest & MP4→GIF) `[Extra Owner]`",
    "`!leave` - Open interactive Leave Manager (Image, Thumb, Author/Footer Icons, Pinterest & MP4→GIF) `[Extra Owner]`",
    "`!autorole / !autorole-config` - Open **AutoRole & Vanity Engine** (Human/Bot join roles & vanity status rewards) `[Extra Owner]`",
    "`!autoreact` - Open **Auto-React Engine** (Add up to 5 automatic reaction emojis per channel) `[Extra Owner]`",
    "`!verify setup <@role> [button|captcha|math]` - Deploy verification gate with Graphic CAPTCHA or Math challenges `[Extra Owner]`",
    "`!verify mode <button|captcha|math>` - Switch active verification challenge type `[Extra Owner]`",
    "`!verify disable` - Dismantle verification gate `[Extra Owner]`",
    "",
    "-# **__Builder & Engine Features:__**",
    "-# <a:target_blink:1565667466984554588> **__Universal Pinterest Integration:__** Paste any direct Pinterest link (`pin.it` or `pinterest.com/pin/...`) into Image, Thumbnail, Author Icon, or Footer Icon modals — Athena automatically scrapes the uncompressed master resolution image or converts MP4 videos into animated looping GIFs.",
    "-# <a:target_blink:1565667466984554588> **__AutoRole & Vanity Engine:__** Automatically assigns human/bot roles on join and vanity URL reward roles.",
    "-# <a:target_blink:1565667466984554588> **__Auto-React Engine:__** Configure up to 5 custom or native reaction emojis per channel.",
    "-# <a:target_blink:1565667466984554588> **__Dynamic Variable Interpolation:__** Full support for `{membercount}`, `{ordinal}`, `{user}`, `{username}`, `{displayname}`, `{tag}`, `{userid}`, `{server}`, `{serverid}`, `{server.icon}`, `{avatar}`, `{created}`, `{joined}`, `{owner}`, `{boosts}`, `{tier}`, `{roles}`, `{channels}`.",
    "-# <a:target_blink:1565667466984554588> **__Media Pipeline:__** Supports custom hex accent colors, direct image URLs, uncompressed Pinterest links, and auto-converts MP4 video links into animated looping GIFs."
  ] },
  { id: 'leveling', category: 'COMMUNITY & ENGAGEMENT', shortLabel: 'XP', label: 'Leveling & XP', emoji: 'leveling', commands: [
    "`!xpsetup` - Open the XP Dashboard `[Extra Owner]`",
    "`!rank [@user]` - View level and XP progress `[Public]`",
    "`!ranktheme <hogwarts|athena>` - Switch personalized rank card aesthetic (Looping Animated GIF vs Obsidian Stone) `[Public]`",
    "`!rankrewards list` - View active level milestone role rewards `[Public]`",
    "`!rankrewards add <level> <@role>` - Bind automated role reward to milestone `[Extra Owner]`",
    "`!rankrewards remove <level>` - Unbind milestone role reward `[Extra Owner]`",
    "`!givexp @user <amount>` - Manually grant XP `[Extra Owner]`",
    "`!removexp @user <amount>` - Manually remove XP `[Extra Owner]`",
    "",
    "-# **__XP Setup Guide:__**",
    "-# <a:target_blink:1565667466984554588> **__Step 1:__** Run `!xpsetup` and click **__Enable System__**.",
    "-# <a:target_blink:1565667466984554588> **__Step 2:__** Use `!rankrewards add <lvl> <@role>` to configure milestone role rewards.",
    "-# <a:target_blink:1565667466984554588> **__Step 3:__** Members choose between **__Hogwarts Looping GIF__** or **__Athena Classic__** via `!ranktheme`.",
    "-# <a:target_blink:1565667466984554588> **__Step 4:__** Set the **__Announce Channel__** where level-up messages will be sent."
  ] },
  { id: 'counting', category: 'COMMUNITY & ENGAGEMENT', shortLabel: 'Counting', label: 'Counting Engine', emoji: 'counting', commands: [
    "`!counting` - Open interactive Counting Control Panel `[Extra Owner]`",
    "`!counting setup <#channel>` - Bind counting to a specific channel `[Extra Owner]`",
    "`!counting reset` - Reset the current count back to 0 `[Extra Owner]`",
    "`!counting setsaves <0-20>` - Set available server saves `[Extra Owner]`",
    "`!counting math <on|off>` - Toggle arithmetic math expressions `[Extra Owner]`",
    "`!counting autotopic <on|off>` - Toggle auto-updating channel topic `[Extra Owner]`",
    "`!counting disable` - Turn off counting in the server `[Extra Owner]`",
    "`!countlb / !counting lb` - View server counting records & top counters `[Public]`",
    "",
    "-# **__Counting Engine Guide:__**",
    "-# <a:target_blink:1565667466984554588> **__Step 1:__** Run `!counting setup #channel` or type `!counting` to open the interactive panel.",
    "-# <a:target_blink:1565667466984554588> **__Step 2:__** Members count consecutively starting from **__1__**.",
    "-# <a:target_blink:1565667466984554588> **__Step 3:__** If someone counts twice in a row or types the wrong number, a server save is consumed.",
    "-# <a:target_blink:1565667466984554588> **__Step 4:__** If no saves remain, the count ruins back to 1 and the all-time high score is updated!"
  ] },
  { id: 'economy', category: 'COMMUNITY & ENGAGEMENT', shortLabel: 'Economy', label: 'Economy & Shop', emoji: 'coins', commands: [
    "`!balance / !bal [@user]` - View wallet, vault reserves, and net worth `[Public]`",
    "`!daily` - Claim daily stipend with consecutive day streak multipliers `[Public]`",
    "`!pay @user <amount>` - Transfer coins directly to another member `[Public]`",
    "`!givecoins / !addcoins <amount> [@user]` - Disburse Athena Coins to user wallet `[Bot Owner]`",
    "`!shop` - 52-item 7-department global commerce catalog with animated custom emojis `[Public]`",
    "`!shop buy <itemId> [qty]` - Purchase crates, boosters, tools, gems & perks `[Public]`",
    "`!sell / !shop sell <itemId> [qty]` - Liquidate mined ores, catches & goods for coins `[Public]`",
    "`!inv / !inventory [@user]` - Backpack tracker for crates, gear & active booster buffs `[Public]`",
    "`!open <crate>` - Unbox mystery crates & relic urns for jackpot coin drops `[Public]`",
    "`!use <booster>` - Consume luck clovers, charms, or cooldown hourglasses `[Public]`",
    "`!slots <bet|all|half>` - 3-reel OwO casino slot machine with Luck Charm buffs `[Public]`",
    "`!hunt / !h` - Track wildlife for coin bounties & add catches to your `!zoo` `[Public]`",
    "`!fish / !f` - Cast fishing line into ocean depths & capture species for `!zoo` `[Public]`",
    "`!mine / !dig` - Excavate subterranean shafts for gold & gems (`!mines` for Casino grid) `[Public]`",
    "`!coinflip / !cf [h|t] <bet|all|half>` - Double or nothing OwO coin wager `[Public]`",
    "`!blackjack / !bj <bet>` - Interactive Blackjack with Components V2 buttons & 2.5x natural payouts `[Public]`",
    "`!roulette / !roul <bet> <space>` - European roulette wheel betting (Red, Black, Green, Even, Odd, 0-36) `[Public]`",
    "`!trivia / !quiz [wager]` - Interactive 4-choice knowledge tournament with coin rewards `[Public]`",
    "`!gamestats / !mgstats [@user]` - View personal casino records, wins, and net earnings `[Public]`",
    "`!shop add <name> <price> <@role>` - List new purchasable role perk `[Extra Owner]`",
    "`!shop remove <itemId>` - Purge item from catalog `[Extra Owner]`",
    "",
    "-# **__Commerce & Minigames Architecture:__**",
    "-# <a:target_blink:1565667466984554588> Persistent ledger stored in SQLite & synchronized with Discord Cloud Backups.",
    "-# <a:target_blink:1565667466984554588> Interactive casino buttons engineered via Discord Components V2 with instant balance reconciliation.",
    "-# <a:target_blink:1565667466984554588> Roles purchased via shop are fulfilled and audited instantly by Role ID."
  ] },
  { id: 'voice', category: 'VOICE & MEDIA', shortLabel: 'Voice', label: 'Voice Utilities', emoji: 'voice', commands: [
    "`!tts [msg | <voice> <msg>]` - AI & Celebrity TTS panel or speak directly (`!speak`, `!say`) `[Public]`",
    "`!tts contro <msg> / !contro <msg> / !tts mode contro` - **Contro Mode** rapid fast-rap TTS delivery (`!contromode`, `!ttscontro`, `!raptts`, `!ttsmode`) `[Public]`",
    "`!tts voices / !tts voice <name>` - Browse 21 voices incl. **Naruto Aseem** (`naruto aseem`, `trump`, `modi`, `taylor`) `[Public]`",
    "`!tts clone [voice]` / `!tts setvoiceid <voice> <id>` - Clone or bind custom ElevenLabs Voice IDs `[Owner]`",
    "`!tts autovc / !tts stop` - Toggle VC Auto-TTS `[Extra Owner]` or stop speech playback `[Public]`",
    "`!voiceanalytics / !va` - 24h voice telemetry matrix & top hubs/participants `[Public]`",
    "`!autovcstatus <on|off|shuffle|add|remove|list>` - Auto VC statuses (`!vcstatusauto`, `!randomvc`) `[Extra Owner]`",
    "`!voicerole <@role|ID|Name|disable> / !vcrole` - Auto VC role for members & bots `[Extra Owner]`",
    "`!jtcnormal / !jtcsingle` - Deploy standard single Join to Create lobby `[Extra Owner]`",
    "`!jtcsetup tiers / !jtctiers [setup|sync|info|disable]` - 5-tier Voice Hub (`Solo`–`Unlimited`) `[Extra Owner]`",
    "`!jtcdisable / !jtcoff / !jtcstop <standard|tiers|all>` - Wipe JTC hubs & interface `[Extra Owner]`",
    "`!secondaryjtc / !jtc2 / !secondjtc` - Deploy secondary JTC hub `[Extra Owner]`",
    "`!jtc add @user / !jtc chime on|off` - Whitelist user or toggle chime in JTC rooms `[Public]`",
    "`!vcpanel / !vc claim / !vc info` - JTC control panel `[Extra Owner]` or VC info & claim `[Public]`",
    "`!vcdrag / !loopdrag / !vcloop @user` - Force-drag user across VCs `[Extra Owner]`",
    "`!vcdragstop / !dragstop / !stopdrag @user` - Stop active VC drag `[Extra Owner]`",
    "`!vcdraglist / !draglist / !vcdragusers` - List active VC drag sessions `[Extra Owner]`",
    "`!tagdrag <add|@user|tag|ID|invite|list|toggle|remove|clear>` - 0ms Server Tag Auto-VC drag `[Extra Owner]`",
    "`!tagdragstop / !tagdragresume <@user|all>` - Manual Extra Owner pause or resume `[Extra Owner]`",
    "`!muteall / !unmuteall / !deafenall / !undeafenall` - Server mute or deafen entire VC `[Extra Owner]`",
    "`!mute / !unmute / !deafen / !undeafen @user` - Server mute or deafen a user `[Extra Owner]`",
    "`!vcprotect <add|remove|list> <@user|ID>` - Protect user from server-mutes & server-deafens `[Owner Only]`",
    "`!moveprotect <add|remove|list> <@user|ID>` - Protect user from unauthorized VC moves/drags `[Owner Only]`",
    "`!vclock / !vcunlock / !theatermode / !botvoice` - Lock VC, Theater Mode, or bot mute/deaf `[Extra Owner]`",
    "`!cammode <on|off|all|status> [#vc]` - Enforce undeafened/unmuted join + 3s camera ON in VC `[Owner Only]`",
    "`!voicesuppress / !suppress [@u1 @u2]` - 1–25 user dropdown VC Mute & Stage Suppress `[Extra Owner]`",
    "`!unsuppress [@u1 @u2]` / `!suppress clear` - Release voice suppression & unmute in VC `[Extra Owner]`",
    "",
    "-# **Server Tag Auto-VC Drag, Voice Suppression & TTS Aliases**",
    "-# <a:target_blink:1565667466984554588> **!tagdrag Aliases (14):** `!tdrag`, `!servertagdrag`, `!dragtag`, `!vcdragtag`, `!tagvcdrag`, `!autotagdrag`, `!tagloop`, `!clandrag`, `!dragbytag`, `!vctagdrag`, `!stdrag`, `!tagvc`, `!servertag`, `!stagdrag`",
    "-# <a:target_blink:1565667466984554588> **Stop/Resume Aliases (8):** `!tdragstop`, `!stoptagdrag`, `!pausetagdrag`, `!tagstop`, `!tdragresume`, `!resumetagdrag`, `!unpausetagdrag`, `!tagresume`",
    "-# <a:target_blink:1565667466984554588> **!voicesuppress Aliases (17):** `!suppress`, `!vcsuppress`, `!suppressvc`, `!suppressvoice`, `!voicesuppression`, `!vsuppression`, `!suppression`, `!vs`, `!voicemute`, `!mutevoice`, `!quietvc`, `!vcquiet`, `!silencemic`, `!shh`, `!gag`, `!reducevoice`, `!voicelimit`",
    "-# <a:target_blink:1565667466984554588> **!unsuppress Aliases (11):** `!unvoicesuppress`, `!unvcsuppress`, `!unsuppressvc`, `!unvs`, `!releasesuppress`, `!releasevoice`, `!unmutevoice`, `!unquietvc`, `!unsilencemic`, `!unshh`, `!ungag`",
    "-# <a:target_blink:1565667466984554588> **!tts & Contro Aliases (11):** `!speak`, `!say`, `!voice`, `!ttsvoice`, `!ttsvoices`, `!voices`, `!contro`, `!contromode`, `!ttscontro`, `!raptts`, `!ttsmode`",
    "-# <a:target_blink:1565667466984554588> **Other Voice Aliases:** `!normaljtc`, `!jtcstandard`, `!tieredjtc`, `!jtcsuite`, `!jointocreate`, `!tempvc`, `!voicechannel`, `!myvc`, `!vstats`, `!voicestats`, `!vcheatmap`, `!lockvc`, `!vclockdown`, `!vcl`, `!vcunl`, `!vcdeafenall`, `!serverdeafenall`, `!vcundeafenall`, `!serverundeafenall`, `!protectvc`, `!antimute`, `!antideafen`, `!vcshield`, `!antimove`, `!vclockdownprotection`, `!mp`, `!theater`, `!tm`, `!bv`, `!botmute`, `!botdeafen`, `!camvc`, `!camgate`, `!vccam`, `!forcecam`",
    "-# <a:target_blink:1565667466984554588> **0ms Engine & JTC:** Tag drag fires at 0ms on VC join or `userUpdate`, stops on tag change, and obeys Extra Owner stop/resume."
  ] },
  { id: 'soundboard', category: 'VOICE & MEDIA', shortLabel: 'Soundboard', label: 'Soundboard & Lo-Fi Radio', emoji: 'soundboard', commands: [
    "`!soundboard / !sounds` - Interactive voice soundboard control deck with 12 instant sound triggers `[Public]`",
    "`!sfx <name>` - Play specific sound effect directly into your active voice channel `[Public]`",
    "`!radio [lofi|synthwave|anime|coffee]` - 24/7 continuous low-latency background music streams in VC `[Public]`",
    "`!uploadsound <name> <url>` - Register custom soundboard audio for your server `[Extra Owner]`",
    "`!stopsound / !stopradio` - Immediately halt audio playback and disconnect Athena from VC `[Public]`",
    "`!tts <message>` / `!tts contro <message>` / `!contro <message>` - Broadcast celebrity, **Naruto Aseem**, or **Contro Mode** fast-rap TTS in VC `[Public]`",
    "`!tts voices` / `!tts mode contro|normal` - Explore all 21 voices or toggle Contro rapid-rap TTS mode `[Public]`",
    "",
    "-# **__Soundboard & Radio Features:__**",
    "-# <a:target_blink:1565667466984554588> **__Built-in SFX Library (12 Sounds):__** `airhorn`, `vineboom`, `bruh`, `tada`, `quack`, `applause`, `crickets`, `fart`, `rimshot`, `sad_trombone`, `drumroll`, `bell`.",
    "-# <a:target_blink:1565667466984554588> **__24/7 Lo-Fi Radio Stations:__** 4 high-fidelity streams (`lofi` [Chill Beats], `synthwave` [Retro Neon], `anime` [Anime Chill], `coffee` [Cafe Ambience]).",
    "-# <a:target_blink:1565667466984554588> **__High-Performance Audio Pipeline:__** Utilizes `@discordjs/voice` with Opus audio encoding, jitter buffer, and automatic idle disconnect."
  ] },
  { id: 'community', category: 'COMMUNITY & ENGAGEMENT', shortLabel: 'Community', label: 'Community Tools', emoji: 'community', commands: [
    "`!suggest / !suggestion <idea>` - Submit a suggestion `[Public]`",
    "`!setsuggestions / !suggestchannel <#channel>` - Set designated channel for suggestions `[Extra Owner]`",
    "`!starboard <#channel> [stars]` - Configure the starboard channel `[Extra Owner]`",
    "`!voicerole <@role|ID|Name|disable> / !vcrole` - Auto-assign role in VC for all members & bots `[Extra Owner]`",
    "`!rate / !edit` - Rate recent server edits with custom stars `[Public]`",
    "`!ratelb / !editlb` - View the edit rating leaderboard `[Public]`",
    "`!counting / !count` - Interactive Counting Engine Dashboard & Controls `[Extra Owner]`",
    "`!countlb / !counting lb` - Server Counting records & leaderboard `[Public]`",
    "`!movie / !cinema <play|list|pause|forward|rewind|seek|party|folder|stop>` - Stream local PC movies with surround voice audio & responsive mobile theater `[Public]`",
    "`!media <url>` - Download TikTok/Insta/Twitter/YouTube videos directly `[Public]`",
    "`!mp3 <url>` - Extract audio from video links `[Public]`",
    "`!setmedia / !unsetmedia` - Bind Auto Media Downloader to channel `[Extra Owner]`",
    "`!ship @user1 @user2` - Calculate love compatibility between two users `[Public]`",
    "`!birthday` - Set your birthday and view upcoming birthdays `[Public]`",
    "`!intro / !introcard [create | view @user | setup #channel | config]` - 1-step Global Emerald Discord Intro Card with server logo, avatar, `@username`, Nickname, About Me, Hobbies, Games & Foods (`!introduce`, `!intropanel`, `!introduction`, `!discordcard`, `!viewintro`, `!editintro`) `[Public / Extra Owner setup]`",
    "`!quote / !q <msg_id>` - Quote a message beautifully `[Public]`",
    "`!quote setchannel / !setquote <#channel|none>` - Bind Auto-Quote channel to turn typed messages into quotes `[Extra Owner]`",
    "`!unsetquote` - Disable dedicated Auto-Quote channel `[Extra Owner]`",
    "`!quotemaker` - Launch interactive Canvas Quote Generator `[Public]`",
    "`!marry / !propose @user [ring]` - Propose marriage with custom rings & vows `[Public]`",
    "`!divorce` - Dissolve married bond `[Public]`",
    "`!adopt / !disown @user` - Expand family lineage through adoptions `[Public]`",
    "`!family / !tree [@user]` - View official family lineage tree `[Public]`",
    "`!youtube add|remove|list` - Configure YouTube video upload notification alerts `[Extra Owner]`",
    "`!ccmd / !customcmd add <trigger> <reply>` - Create a custom command response `[Extra Owner]`",
    "`!autoreply / !ar` - Custom keyword auto-replies with accent borderless CV2 embeds, GIFs & direct Pinterest links `[Extra Owner]`",
    "`!trigger` - Opens Trigger Response Matrix with Synced Looping Animated GIF HUD & Progress Bar `[Public / Extra Owner]`",
    "`!trigger create <match> | <resp>` - Fast simple setup: `!trigger create hello | Hello {user}!` `[Extra Owner]`",
    "`!trigger <match> | <resp>` - Direct shortcut syntax `[Extra Owner]`",
    "`!trigger delete <match>` - Remove keyword trigger `[Extra Owner]`",
    "`!trigger react <match> <emoji>` - Configure dual-action auto-reaction synergy `[Extra Owner]`",
    "`!trigger mirror <match> <#channel>` - Configure staff alert mirroring for emergency keywords `[Extra Owner]`",
    "`!trigger list` - View active keyword triggers `[Public]`",
    "`!rrsetup / !reactionrole` - Interactive Reaction Role builder `[Extra Owner]`",
    "`!giveaway / !gw` - Manage server giveaways `[Extra Owner]`",
    "`!date / !go-on-date @user` - Go on a special interactive date `[Public]`",
    "`!app` - Manage Staff Application system `[Extra Owner]`"
  ] },
  { id: 'roleplay', category: 'ENTERTAINMENT & ARCADE', shortLabel: 'Roleplay', label: 'Roleplay & Affinity Matrix', emoji: 'roleplay', commands: [
    "`!rp / !roleplay` - 86+ public RP/social actions, profiles, duo matrix & marriages `[Public]`",
    "`!rp actions [category]` - Browse actions (`social`, `affection`, `playful`, `combat`, `reaction`) `[Public]`",
    "`!rp profile [@user] / !rp stats / !rp bio <text>` - RP profile card, bio & rankings `[Public]`",
    "`!rp duo <@user> / !affinity <@user>` - Duo Affinity Matrix & bond meter `[Public]`",
    "`!rp top / !rp marry @user / !rp divorce / !rp routes / !gif <q>` - Leaderboards, rings & GIFs `[Public]`",
    "`!rpgrant / !rpnp <@user|server|global> [dur]` - Grant/revoke no-prefix public RP `[Bot Owner]`",
    "",
    "-# **__Social, Greetings & Aliases:__**",
    "-# <a:target_blink:1565667466984554588> **Greetings:** `wave` (`hi`,`hello`,`heyy`,`heya`,`hola`,`hii`), `bye` (`cya`,`seeya`,`farewell`,`later`,`peaceout`,`ttyl`), `gm` (`mornin`,`risenshine`), `gn` (`night`,`goodnight`,`sweetdreams`,`nite`), `sup` (`hey`,`yo`,`howdy`,`hru`,`whatsgood`), `wb` (`imback`,`backnow`).",
    "-# <a:target_blink:1565667466984554588> **Manners & Vibes:** `ty` (`thanks`,`thankyou`,`thx`,`appreciate`), `yw` (`anytime`,`mypleasure`,`noprob`), `sorry` (`apologize`,`oops`,`forgiveme`,`mybad`,`sowwy`), `forgive` (`itsokay`,`allgood`), `bow` (`respect`,`curtsy`), `salute` (`o7`,`respects`), `clap` (`applaud`,`applause`,`bravo`,`encore`,`gg`), `fistbump` (`dap`,`brofist`,`bumpfist`), `handshake` (`shakehands`,`deal`,`truce`), `nod` (`agree`,`yep`,`mhm`,`facts`), `thumbsup` (`approve`,`nice`,`lgtm`), `coffee` (`tea`,`boba`,`latte`,`espresso`), `cheers` (`toast`,`clink`,`kanpai`), `celebrate` (`party`,`woohoo`,`confetti`,`hype`), `vibe` (`vibing`,`jam`,`groove`,`chill`), `pray` (`beg`,`plead`,`manifest`,`amen`), `lurk` (`peek`,`watching`,`stealth`).",
    "-# <a:target_blink:1565667466984554588> **Expressive:** `think` (`wonder`,`hmm`,`ponder`,`thonk`), `wow` (`amazed`,`sparkle`,`jawdrop`,`stareyes`), `shock` (`gasp`,`shook`,`stunned`,`oof`), `sigh` (`exhausted`,`tired`,`phew`), `sing` (`karaoke`,`hum`), `comfort` (`soothe`,`cheerup`), `love` (`ily`,`adore`,`heart`,`luv`), `flex` (`pose`,`aura`,`chad`,`showoff`), `eyeroll` (`judge`,`bruh`,`really`), `peck` (`cheek`,`sweetpeck`).",
    "-# <a:target_blink:1565667466984554588> **Classic RP:** `hug`, `kiss`, `pat`, `cuddle`, `snuggle`, `holdhands`, `nuzzle`, `feed`, `headpat`, `smooch`, `nom`, `pull`, `poke`, `tickle`, `boop`, `bonk`, `highfive`, `dance`, `wink`, `spin`, `cheer`, `tease`, `chase`, `slap`, `bite`, `punch`, `yeet`, `shoot`, `bully`, `tableflip`, `glare`, `strike`, `push`, `dodge`, `cry`, `blush`, `pout`, `smug`, `shrug`, `stare`, `sleep`, `confused`, `yawn`, `laugh`, `smile`, `sip`, `run`, `facepalm`, `dizzy`, `cringe`.",
    "",
    "-# <a:target_blink:1565667466984554588> **Public Clearance:** All 86+ RP commands are `[Public]` with prefix — no Extra Owner required.",
    "-# <a:target_blink:1565667466984554588> **No-Prefix (`Bot Owner Only`):** Only the **Bot Owner** can grant or revoke **no-prefix roleplay** (`rpgrant` / `rpnp`) for a **server**, **individual** user, or **globally**."
  ] },
  { id: 'arcade', category: 'ENTERTAINMENT & ARCADE', shortLabel: 'Casino', label: 'Arcade & Casino Matrix', emoji: 'arcade', commands: [
    "`!casino / !games` - Quick-Launch hub for all interactive casino & OwO games `[Public]`",
    "`!mines [bet|all|free] [bombs]` - 4x4 Minesweeper grid with multipliers & live Cash Out `[Public]`",
    "`!crash / !rocket <bet|all|half>` - Rocket multiplier climb up to 20x with Cash Out `[Public]`",
    "`!highlow / !hl <bet|all|half>` - Card streak table: Higher, Lower, or Exact Same (5x) `[Public]`",
    "`!scratch / !scard <bet|all|half>` - 3x3 Casino Scratch-Off ticket up to 8x jackpot `[Public]`",
    "`!slots <bet|all|half>` - 3-reel OwO casino slot machine with Luck Charm buffs `[Public]`",
    "`!coinflip / !cf [h|t] <bet|all|half>` - OwO double-or-nothing coin wager (defaults Heads) `[Public]`",
    "`!dice [1-6|hi|lo|ev|od|@user] [bet]` - Solo 1d6 casino roll (5x exact) or `@user` 2d6 duel `[Public]`",
    "`!blackjack / !bj [bet]` & `!roulette / !roul <bet> <space>` - Casino table classics `[Public]`",
    "`!zoo [@user|shop|buy|team|train|feed|top]` & `!battle [@user] [bet]` - 58-species OwO Zoo, Pet Shop, Crates, Leveling & Battle `[Public]`",
    "`!zooshop`, `!zoobuy <pet> [qty]`, `!lootbox <crate>` & `!zoodex` - Buy animals, hatch Habitat Crates & track Zoodex `[Public]`",
    "`!team`, `!train [pet]`, `!feedpet [pet]`, `!renamepet <pet> <nick>` - Squad pinning, XP leveling, Bond & nicknames `[Public]`",
    "`!lottery [amount|draw]` - Server-wide jackpot ticket pool & live winner draw `[Public]`",
    "`!rps [@user|bet]`, `!connect4 / !c4 [@user]` & `!tictactoe / !ttt @user` - AI & PvP games `[Public]`",
    "`!trivia / !quiz [category]` - 4-choice timed quiz across Anime, Gaming, Tech & Science `[Public]`",
    "`!arcadestats [@user]` & `!gamestats [@user]` - Full win/loss, streaks & net coin profit `[Public]`",
    "`!balance / !bal / !cash [@user]` - View wallet coins, vault reserves, and ranking `[Public]`",
    "`!daily` - Claim daily coin stipend with consecutive streak multipliers `[Public]`",
    "`!pay @user <amount>` - Direct peer-to-peer coin transfers `[Public]`",
    "",
    "-# **__Arcade & Casino Capabilities:__**",
    "-# <a:target_blink:1565667466984554588> **Components V2 Interactive Controls:** Built using Discord interactive buttons with real-time UI updates.",
    "-# <a:target_blink:1565667466984554588> **Tic-Tac-Toe Engine:** Live 3x3 grid with turn tracking, win detection, draw detection, and forfeit timers.",
    "-# <a:target_blink:1565667466984554588> **Blackjack Engine:** Complete dealer rules (dealer stands on 17), natural 21 (3:2 payout), Double Down, and instant bankroll reconciliation.",
    "-# <a:target_blink:1565667466984554588> **Multiplayer Trivia Arena:** Dynamic question banks with 15-second response timers, coin prize pools, and immediate answer reveals."
  ] },

  { id: 'chess', category: 'ENTERTAINMENT & ARCADE', shortLabel: 'Chess', label: 'Grandmaster Chess', emoji: 'chess', commands: [
    "`!chess / !chess ai [bot]` - Play interactive chess against 11 AI engines or challenge a friend `[Public]`",
    "`!chess engine / !chess bot` - Interactive engine selector dropdown to choose active chess engine `[Public]`",
    "`!chess @user` - Challenge another server member to a live 1v1 PvP chess match `[Public]`",
    "`!chess theme / !chess themes` - Customize chessboard aesthetic (20 themes & piece sets) `[Public]`",
    "`!chess stop / !chess resign` - Resign or terminate your active chess match `[Public]`",
    "`!help chess / /help chess` - Open the interactive Grandmaster Chess Engine Matrix dashboard `[Public]`",
    "",
    "-# **__Grandmaster Chess Engine Matrix (11 Engines & Personalities):__**",
    "-# <a:target_blink:1565667466984554588> **Stockfish 16.1 (Ultra GM • 3550 ELO):** Peak calculation at depth 15 with razor-sharp tactics.",
    "-# <a:target_blink:1565667466984554588> **Mittens (Menace Cat • 3600+ ELO):** Sinister cat bot that mocks with menacing quotes on every move.",
    "-# <a:target_blink:1565667466984554588> **AlphaZero (DeepMind • 3500 ELO):** Neural net famous for dynamic piece sacrifices & relentless pressure.",
    "-# <a:target_blink:1565667466984554588> **Torch 1.0 (Chess.com • 3420 ELO):** Aggressive king-hunting engine launching central attacks.",
    "-# <a:target_blink:1565667466984554588> **Leela Chess Zero (LCZero • 3450 ELO):** Deep reinforcement learning net with suffocating positional squeeze.",
    "-# <a:target_blink:1565667466984554588> **Stockfish 15 (Grandmaster • 3200 ELO):** Fast classical NNUE calculating sharp tactical lines.",
    "-# <a:target_blink:1565667466984554588> **Komodo Dragon 3.3 (World Champ • 3350 ELO):** Blends positional mastery with dynamic counterplay.",
    "-# <a:target_blink:1565667466984554588> **Magnus Carlsen AI (Champion • 2882 ELO):** Legendary endgame grinding and zero-counterplay squeeze.",
    "-# <a:target_blink:1565667466984554588> **Hikaru Nakamura AI (Blitz King • 2875 ELO):** Lightning-fast tactical fireworks and venomous attacks.",
    "-# <a:target_blink:1565667466984554588> **Stockfish 11 (Master • 2500 ELO):** Accessible club-level classical engine for competitive practice.",
    "-# <a:target_blink:1565667466984554588> **Martin (Chess.com Coach • 250 ELO):** Friendly beginner coach with a 65% blunder rate and jokes.",
    "",
    "-# **__How to Play & Move Syntax:__**",
    "-# <a:target_blink:1565667466984554588> **Challenge:** Type `!chess ai <bot>` (e.g. `!chess ai mittens`, `!chess ai torch`, `!chess ai martin`).",
    "-# <a:target_blink:1565667466984554588> **Move Syntax in Chat:** Algebraic (`e4`, `Nf3`, `Bc4`), UCI (`e2e4`, `g1f3`), Promotions (`e8=Q`), Castling (`O-O`, `O-O-O`).",
    "-# <a:target_blink:1565667466984554588> **Zero-Latency Fallback:** Local alpha-beta minimax fallback responds in <1ms without move rollbacks.",
    "-# <a:target_blink:1565667466984554588> **100% Public Access:** All chess commands, engine selections, and matches are completely public!"
  ] },

  { id: 'nifty', category: 'STOCK & MARKET INTELLIGENCE', shortLabel: 'Indian Mkts', label: 'Indian Benchmarks (NIFTY 50)', emoji: 'finance', commands: [
    "`!nifty / !nifty50 / !n50 / !nse / !nse50 / !indmarket / !indianmarket [50|bank|sensex|it|vix]` - Live NIFTY 50 Indian benchmark Canvas telemetry card `[Public]`",
    "`!banknifty / !niftybank / !bnifty / !bankn50` - Dedicated Bank Nifty index telemetry & banking sector pivot levels `[Public]`",
    "`!sensex / !bse / !bsesensex / !bse30` - Live Bombay Stock Exchange (BSE Sensex 30) Dalal Street benchmark `[Public]`",
    "`!niftyit / !itnifty / !cnxit` - Live Nifty IT index telemetry & Indian software exporter price action `[Public]`",
    "`!indiavix / !vixindia / !vix` - Live India VIX market volatility & fear gauge index `[Public]`"
  ] },

  { id: 'stocks', category: 'STOCK & MARKET INTELLIGENCE', shortLabel: 'Global Stock', label: 'Global Stock & Crypto Intelligence', emoji: 'stock', commands: [
    "`!stock / !stocks / !market / !stockmarket / !ticker / !share / !shares [symbol]` - Live stock & crypto telemetry in a high-res image with financial breakdown `[Public]`",
    "`!symbols / !symbollist / !tickers / !tickerlist / !stocksymbols / !marketlist / !symlist [query]` - Universal global ticker directory, trending IPOs & real-time symbol search `[Public]`",
    "`!stockai / !stockexplain / !marketai / !stai <question/topic>` - Ask Athena AI for detailed financial reports, earnings breakdowns & market explanations `[Public]`",
    "`!movers / !topmovers / !gainers / !losers / !marketmovers` - Real-time breakdown of top market movers across mega-caps & crypto `[Public]`",
    "`!crypto / !coin / !btc / !eth / !cryptocurrency [coin]` - Dedicated cryptocurrency market telemetry and Canvas charts `[Public]`",
    "`!stocknews / !marketnews [symbol]` - Real-time financial headlines & market catalysts wiretap `[Public]`",
    "`!stockchannel <set #channel | disable | status | test>` - Configure automated daily morning stock market image upload channel `[Extra Owner]`"
  ] },
  
  { id: 'utilities', category: 'UTILITIES & INTEGRATIONS', shortLabel: 'Utilities', label: 'General Utilities', emoji: 'utilities', commands: [
    "`!help / !h [cmd]` - Interactive bot command menu `[Public]`",
    "`!weather / !wtr <location>` - Global weather & satellite map `[Public]`",
    "`!image / !pic <query>` - Web image retrieval & pagination `[Public]`",
    "`!gif / !findgif / !gifs / !tenor / !klipy / !g <request> [@user]` - Federated animated GIF search & expressive user actions `[Public]`",
    "`!togif / !mp4togif [video]` - Video-to-GIF with Lanczos palette `[Extra Owner]`",
    "`!meme / !memegen <template>` - Memes from 25+ viral templates `[Public]`",
    "`!caption <text>` - Meme caption header on any image `[Public]`",
    "`!filter <type>` - Visual FX filters (deepfry, glitch) `[Public]`",
    "`!wiretap <add|list|remove>` - Social broadcaster for YT & Reddit `[Extra Owner]`",
    "`!pinterest / !pin <link>` - Download uncompressed Pinterest media `[Public]`",
    "`!dashboard / !commandcenter` - War-Room: Telemetry & DEFCON `[Extra Owner]`",
    "`!hud / !matrixhud` - Cyber War-Room HUD with live modes `[Public]`",
    "`!bi / !botstats / !botinfo` - Bot performance, metrics & system health `[Public]`",
    "`!about / !aboutathena` - Learn about Athena Prime & military-grade security `[Public]`",
    "`!dev / !developer` - Developer info & system credits `[Public]`",
    "`!ping / !p / !latency` - Bot latency & heartbeat graph `[Public]`",
    "`!status` - Bot engine performance & telemetry `[Public]`",
    "`!changelog / !cl [page]` - 5-day release history & optimizations `[Extra Owner]`",
    "`!db <status|backup|restore>` - Database cloud backup & reload `[Bot Owner]`",
    "`!time` - Current Indian Standard Time (IST) `[Public]`",
    "`!news` - Configure automated RSS news feeds `[Extra Owner]`",
    "`!shortcuts / !sc on|off` - Toggle command shortcuts `[Public]`",
    "`!calculator / !calc` - Interactive button calculator `[Public]`",
    "`!pingalerts / !unblockpings [serverId|all]` - View or unblock servers where you muted mention DM alerts (DMs & servers) `[Public]`",
    "`!tts / !tts contro <msg> / !contro <msg>` - AI & Celebrity TTS (`21` voices incl. **Naruto Aseem** & **Contro Rap Mode**) `[Public]`",
    "`!intro / !introcard [view @user | setup #channel]` - 1-step Global Emerald Discord Intro Card (`Nickname`, `About Me`, `Hobbies`, `Games`, `Foods`) `[Public / Extra Owner setup]`",
    "`!qrcode / !qrc <link>` - Generate high-res QR code `[Public]`",
    "`!steal / !stealemoji <emoji>` - Steal emoji to this server `[Extra Owner]`",
    "`!emojis / !emojilist` - Emoji inventory with IDs & codes `[Server Owner]`",
    "`!fileupload [#channel]` - Upload & mirror files in channel `[Extra Owner]`",
    "`!upload <url>` - Mirror file from direct URL `[Public]`",
    "`!morning [panel|enable]` - Thought dispatcher & scheduler `[Extra Owner]`",
    "`!sticky set` *(reply to !vcpanel or any UI)* / `!sticky set <msgId/link | Title | msg>` - Clone ANY interactive UI card or message as channel sticky `[Manage Messages]`",
    "`!sticky unset / !unsticky [#channel]` - Unset & clean up the active sticky UI/message `[Manage Messages]`",
    "`!sticky [status|repost]` - View server sticky UIs or push sticky to bottom `[Manage Messages]`"
  ] }
];

const HELP_DOMAIN_GROUPS = [
  {
    title: 'Security & Access Control',
    moduleIds: ['security', 'filters', 'quarantine', 'whitelist']
  },
  {
    title: 'Server Management & Utilities',
    moduleIds: ['moderation', 'mass_actions', 'studio', 'tickets', 'tracking', 'config', 'utilities']
  },
  {
    title: 'Voice, Community & Entertainment',
    moduleIds: ['voice', 'soundboard', 'welcome', 'leveling', 'counting', 'economy', 'community', 'roleplay', 'arcade', 'chess']
  },
  {
    title: 'AI, Medical & Market Intelligence',
    moduleIds: ['ai', 'nifty', 'stocks']
  }
];

function stripForcedUnderlines(text) {
  return String(text || '')
    .replace(/__\*\*([^*_]+)\*\*__/g, '**$1**')
    .replace(/\*\*__([^_]+)__\*\*/g, '**$1**');
}

function buildHeadingLine(title) {
  if (Math.random() < 0.35) {
    return `# ${NINJA_BULLET} ${title} ${NINJA_BULLET_RTL}`;
  }
  return `# ${getRandomHeadingGlyph()} ${title}`;
}

function resolveModuleEmoji(client, name, fallback = BULLET_EMOJI) {
  const designatedCustomEmojis = {
    ai: '<:1dd48b63_d55f_467f_bc5c_04df55c7:1561262243352412221>',
    aiguide: '<:1dd48b63_d55f_467f_bc5c_04df55c7:1561262243352412221>',
    counting: '<:f4363980_d43f_47b9_81db_0fe0a9a4:1561256353094172692>',
    community: '<:de2de296_a511_40fa_953f_01365b9a:1561256778405257370>',
    economy: '<:d908aaba_8825_41ee_bc4c_ad871ad0:1561256682376400919>',
    coins: '<:d908aaba_8825_41ee_bc4c_ad871ad0:1561256682376400919>',
    finance: MARKET_CAP_ICON,
    nifty: MARKET_CAP_ICON,
    indianmkts: MARKET_CAP_ICON,
    stock: GLOBAL_STOCK_ICON,
    stocks: GLOBAL_STOCK_ICON,
    globalstock: GLOBAL_STOCK_ICON,
    chess: CHESS_ICON,
    roleplay: ROLEPLAY_MATRIX_ICON,
    rp: ROLEPLAY_MATRIX_ICON,
    arcade: ARCADE_CASINO_ICON,
    casino: ARCADE_CASINO_ICON,
    soundboard: SOUNDBOARD_RADIO_ICON,
    radio: SOUNDBOARD_RADIO_ICON,
    sfx: SOUNDBOARD_RADIO_ICON
  };
  if (designatedCustomEmojis[name]) return designatedCustomEmojis[name];

  const nameMap = { mod: 'moderation', mass: 'moderation', giveaway: 'giveaways', utilities: 'utility' };
  const searchName = nameMap[name] || name;
  const cacheObj = client?.emojis?.cache;
  const cachedEmoji = typeof cacheObj?.find === 'function'
    ? cacheObj.find((emoji) => emoji.name === searchName || emoji.name === name)
    : null;
  if (cachedEmoji) return `<${cachedEmoji.animated ? 'a' : ''}:${cachedEmoji.name}:${cachedEmoji.id}>`;

  const customEmojiFallback = {
    security: '<:security_and_firewall:1523672289500069940>',
    filters: '<:config:1533844853048209489>',
    quarantine: '<:off:1533844858983157851>',
    whitelist: UPTIME_EMOJI,
    mod: '<:cross_red:1533860128015519895>',
    mass: '<:cross_red:1533860128015519895>',
    tickets: '<:139707ticket:1533859896620089485>',
    leveling: '<a:trophy:1533859922599481577>',
    giveaway: '<a:giveaway:1533844904604864603>',
    welcome: '<a:z_arrow_pink1:1523082728004653138>',
    voice: '<:music:1528159649780732046>',
    tracking: UPTIME_EMOJI,
    config: '<:config:1533844853048209489>',
    utilities: '<:pencil:1523770653528817835>',
    home: HOME_BEAT_EMOJI
  };
  return customEmojiFallback[name] || fallback;
}

export function buildHelpContainer(client, guildId, moduleId = 'home', options = {}) {
  const config = db.getGuildConfig(guildId) || {};
  const prefix = config.prefix || '!';
  const accentHex = config.accentColor || '#00e5ff';
  const parsedHex = parseInt(String(accentHex).replace('#', ''), 16);
  const accentColorInt = Number.isFinite(parsedHex) ? parsedHex : 0x00E5FF;
  const version = CHANGELOG_ENTRIES[0]?.version || 'v4.0.15';

  const guild = guildId ? client?.guilds?.cache?.get(guildId) || null : null;
  const botId = client?.user?.id || '1347071663182676059';
  const botLink = formatUserLink(client?.user || { id: botId, username: 'Athena Prime' }, guild);
  const avatarUrl =
    guild?.members?.me?.displayAvatarURL?.({ extension: 'png', size: 128 }) ||
    client?.user?.displayAvatarURL?.({ extension: 'png', size: 128 }) ||
    null;

  const rawComponents = [];

  if (moduleId === 'home') {
    const headerContent =
      `${buildHeadingLine('Athena Prime Command Matrix')}\n` +
      `-# ${UPTIME_EMOJI} **System:** ${botLink} · **Prefix:** \`${prefix}\` · **Modules:** \`${helpModules.length}\` · **Release:** \`${version}\``;

    if (avatarUrl) {
      rawComponents.push({
        type: 9,
        components: [{ type: 10, content: headerContent }],
        accessory: { type: 11, media: { url: avatarUrl } }
      });
    } else {
      rawComponents.push({ type: 10, content: headerContent });
    }

    rawComponents.push({ type: 14, divider: true });
    rawComponents.push({
      type: 10,
      content:
        `-# **Athena Ownership Clearance Model**\n` +
        `> -# ${BULLET_EMOJI} **Hierarchy:** **Bot Owner** > **Server Owner** > **Extra Owner** (\`${prefix}extraowner\`) > **Public**\n` +
        `> -# ${BULLET_EMOJI} **Strict Zero-Trust:** Native Discord \`Administrator\` grants **no** management bypass — only **Server Owner** & **Extra Owners** control core configuration.\n` +
        `> -# ${BULLET_EMOJI} **Quick Jump:** \`${prefix}med\` (Medical AI) · \`${prefix}servermanager\` (Server Control) · \`${prefix}automod\` · \`${prefix}help <command>\``
    });
    rawComponents.push({ type: 14, divider: true });

    const domainLines = [];
    for (const grp of HELP_DOMAIN_GROUPS) {
      const mods = grp.moduleIds
        .map((id) => helpModules.find((m) => m.id === id))
        .filter(Boolean);
      const chips = mods
        .map((m) => `${resolveModuleEmoji(client, m.emoji, BULLET_EMOJI)} **${m.shortLabel}**`)
        .join('  ·  ');
      domainLines.push(`-# **${grp.title}**\n> -# ${BULLET_EMOJI} ${chips}`);
    }

    rawComponents.push({ type: 10, content: domainLines.join('\n\n') });

    if (options.includeBannerAttachment) {
      rawComponents.push({ type: 14, divider: true });
      rawComponents.push({
        type: 12,
        items: [{ media: { url: 'attachment://athena_command_matrix.png' } }]
      });
    }
  } else {
    const normalizedId = moduleId === 'defense' ? 'security' : moduleId;
    const modIdx = helpModules.findIndex((m) => m.id === normalizedId);
    const mod = modIdx !== -1 ? helpModules[modIdx] : null;

    if (mod) {
      const modHeader =
        `${buildHeadingLine(mod.label.toUpperCase())}\n` +
        `-# ${UPTIME_EMOJI} **Module ${modIdx + 1}/${helpModules.length}** · **Prefix:** \`${prefix}\``;
      rawComponents.push({ type: 10, content: modHeader });
      rawComponents.push({ type: 14, divider: true });

      let currentChunk = '';
      for (const cmd of mod.commands) {
        if (cmd === '') {
          if (currentChunk.trim().length > 0) {
            rawComponents.push({ type: 10, content: currentChunk.trim() });
          }
          rawComponents.push({ type: 14, divider: true });
          currentChunk = '';
          continue;
        }

        const formatted = stripForcedUnderlines(cmd.replace(/!/g, prefix));
        let line = '';

        if (formatted.startsWith('-#')) {
          const cleanSub = formatted
            .replace(/^-#[>\s]*/, '')
            .replaceAll('<a:target_blink:1565667466984554588>', BULLET_EMOJI)
            .replace(/^•\s*/, '')
            .trim();
          const hasBulletPrefix = cleanSub.startsWith(BULLET_EMOJI);
          line = hasBulletPrefix ? `-# ${cleanSub}` : `-# **${cleanSub}**`;
        } else if (
          formatted.startsWith('**') ||
          formatted.startsWith('Step ') ||
          formatted.startsWith('  -') ||
          formatted.startsWith('- ') ||
          formatted.startsWith('•') ||
          formatted.startsWith('  •') ||
          /^\s*\d+\./.test(formatted)
        ) {
          const cleaned = formatted.replace(/^(?:[-•>]|\*(?!\*))\s*/, '').trim();
          line = `-# ${BULLET_EMOJI} ${cleaned}`;
        } else {
          line = `> **${formatted}**`;
        }

        if (currentChunk.length + line.length + 4 > 1900) {
          if (currentChunk.trim().length > 0) {
            rawComponents.push({ type: 10, content: currentChunk.trim() });
          }
          currentChunk = line;
        } else {
          currentChunk += (currentChunk ? '\n\n' : '') + line;
        }
      }

      if (currentChunk.trim().length > 0) {
        rawComponents.push({ type: 10, content: currentChunk.trim() });
      }
    }
  }

  const selectMenu = new StringSelectMenuBuilder()
    .setCustomId('help_module_select')
    .setPlaceholder('Select a command module...');

  selectMenu.addOptions([
    {
      label: 'Home Menu',
      description: 'Return to the Athena Prime Command Matrix overview',
      value: 'home',
      default: moduleId === 'home'
    }
  ]);

  for (const mod of helpModules.slice(0, 24)) {
    const opt = {
      label: mod.label,
      value: mod.id,
      default: moduleId === mod.id
    };
    const rawEmoji = resolveModuleEmoji(client, mod.emoji, '');
    if (rawEmoji) {
      const match = rawEmoji.match(/^<(a)?:([a-zA-Z0-9_]+):(\d+)>$/);
      if (match) {
        opt.emoji = { id: match[3], name: match[2], animated: !!match[1] };
      }
    }
    selectMenu.addOptions([opt]);
  }

  const btnPrev = new ButtonBuilder().setCustomId(`help_prev_${moduleId}`).setEmoji(NAV_EMOJI_IDS.PREV).setStyle(ButtonStyle.Secondary);
  const btnNext = new ButtonBuilder().setCustomId(`help_next_${moduleId}`).setEmoji(NAV_EMOJI_IDS.NEXT).setStyle(ButtonStyle.Secondary);
  const btnHome = new ButtonBuilder().setCustomId('help_home').setEmoji(NAV_EMOJI_IDS.HOME).setStyle(ButtonStyle.Secondary);
  const btnExplain = new ButtonBuilder()
    .setCustomId(moduleId === 'home' ? 'arch_home' : `arch_topic_${moduleId}`)
    .setLabel('Explain Architecture')
    .setStyle(ButtonStyle.Secondary);
  const btnDelete = new ButtonBuilder().setCustomId('help_delete').setEmoji(NAV_EMOJI_IDS.DELETE).setStyle(ButtonStyle.Secondary);

  const row1 = new ActionRowBuilder().addComponents(selectMenu);
  const row2 = new ActionRowBuilder().addComponents(btnPrev, btnNext, btnHome, btnExplain, btnDelete);

  rawComponents.push({ type: 14, divider: true });
  rawComponents.push(row1.toJSON());
  rawComponents.push(row2.toJSON());
  rawComponents.push({ type: 14, divider: true });
  rawComponents.push({
    type: 10,
    content: `-# **Athena Prime ${version} · Zero-Bypass Command Matrix**`
  });

  return cv2.sanitizeCV2Payload({
    type: 17,
    accent_color: accentColorInt,
    components: rawComponents
  });
}

/**
 * Builds an async CV2 !help payload with cached off-thread Obsidian Command Matrix banner on Home view.
 */
export async function buildHelpPayload(client, guildId, moduleId = 'home') {
  const config = db.getGuildConfig(guildId) || {};
  const prefix = config.prefix || '!';
  const accentHex = config.accentColor || '#00e5ff';
  const version = CHANGELOG_ENTRIES[0]?.version || 'v4.0.15';

  if (moduleId === 'home') {
    const bannerBuf = await generateHelpBanner(
      { prefix, moduleCount: helpModules.length, version },
      accentHex
    ).catch(() => null);

    if (bannerBuf && bannerBuf.length > 0) {
      const container = buildHelpContainer(client, guildId, 'home', { includeBannerAttachment: true });
      return {
        components: [container],
        files: [new AttachmentBuilder(bannerBuf, { name: 'athena_command_matrix.png' })],
        flags: MessageFlags.IsComponentsV2
      };
    }
  }

  const container = buildHelpContainer(client, guildId, moduleId, { includeBannerAttachment: false });
  return {
    components: [container],
    files: [],
    attachments: [],
    flags: MessageFlags.IsComponentsV2
  };
}

export const HELP_INACTIVITY_MS = 60_000;
const activeHelpSessions = new Map(); // messageId -> { timer, user, guildId, prefix, client, messageRef, interactionRef }

export function clearHelpSessionTimeout(messageId) {
  if (!messageId) return false;
  const entry = activeHelpSessions.get(messageId);
  if (!entry) return false;
  if (entry.timer) clearTimeout(entry.timer);
  activeHelpSessions.delete(messageId);
  return true;
}

export function buildHelpSessionExpiredPayload(client, guildId, user, prefix = '!') {
  const guild = guildId ? (client?.guilds?.cache?.get(guildId) || null) : null;
  const userLink = formatUserLink(user, guild);

  const container = {
    type: 17,
    components: [
      {
        type: 10,
        content:
          `### ${getRandomHeadingGlyph()} Help Session Expired | ${WARN_EMOJI}\n` +
          `> -# ${UPTIME_EMOJI} Hey ${userLink}, this menu was closed after **1 minute of inactivity**.\n` +
          `> -# ${BULLET_EMOJI} Run \`${prefix}help\` or \`/help\` anytime to re-open the menu.`
      }
    ]
  };

  return cv2.sanitizeCV2Payload({
    components: [container],
    files: [],
    attachments: [],
    flags: MessageFlags.IsComponentsV2
  });
}

export function registerHelpSessionTimeout({
  client,
  messageRef,
  interactionRef = null,
  guildId = null,
  user = null,
  prefix = '!',
  timeoutMs = HELP_INACTIVITY_MS
} = {}) {
  const msgId = messageRef?.id;
  if (!msgId) return null;

  clearHelpSessionTimeout(msgId);

  const timer = setTimeout(async () => {
    const existing = activeHelpSessions.get(msgId);
    if (!existing || existing.timer !== timer) return;
    activeHelpSessions.delete(msgId);

    const expiredPayload = buildHelpSessionExpiredPayload(
      client || existing.client,
      guildId || existing.guildId,
      user || existing.user,
      prefix || existing.prefix || '!'
    );

    try {
      if (typeof messageRef?.edit === 'function') {
        await messageRef.edit(expiredPayload);
        return;
      }
    } catch {}

    try {
      if (typeof interactionRef?.editReply === 'function') {
        await interactionRef.editReply(expiredPayload);
      }
    } catch {}
  }, timeoutMs);

  timer.unref?.();

  activeHelpSessions.set(msgId, {
    timer,
    user,
    guildId,
    prefix,
    client,
    messageRef,
    interactionRef
  });

  return timer;
}

/**
 * Global persistent interaction handler for Athena's Help Dashboard.
 * Ensures the help menu responds instantly across bot restarts, timeouts, and channel reloads.
 */
export async function handleHelpInteraction(interaction) {
  if (!interaction.customId || !interaction.customId.startsWith('help_')) return false;
  if (interaction.replied || interaction.deferred) return true;

  try {
    if (interaction.customId === 'help_delete') {
      clearHelpSessionTimeout(interaction.message?.id);
      await interaction.message.delete().catch(() => null);
      return true;
    }

    let targetModuleId = 'home';

    if (interaction.customId === 'help_home') {
      targetModuleId = 'home';
    } else if (interaction.customId === 'help_module_select') {
      targetModuleId = interaction.values?.[0] || 'home';
    } else if (interaction.customId.startsWith('help_prev') || interaction.customId.startsWith('help_next')) {
      const isNext = interaction.customId.startsWith('help_next');
      const parts = interaction.customId.split('_');
      let currentId = parts.length > 2 ? parts.slice(2).join('_') : null;

      if (!currentId) {
        const selectComp = interaction.message.components?.flatMap(r => r.components || []).find(c => c.customId === 'help_module_select');
        const defaultOpt = selectComp?.options?.find(o => o.default);
        if (defaultOpt) currentId = defaultOpt.value;
      }

      let currentIdx = currentId && currentId !== 'home' ? helpModules.findIndex(m => m.id === currentId) : -1;

      if (isNext) {
        currentIdx = currentIdx >= helpModules.length - 1 ? -1 : currentIdx + 1;
      } else {
        currentIdx = currentIdx <= -1 ? helpModules.length - 1 : currentIdx - 1;
      }

      targetModuleId = currentIdx === -1 ? 'home' : helpModules[currentIdx].id;
    }

    const payload = await buildHelpPayload(interaction.client, interaction.guild?.id, targetModuleId);
    const existingSession = interaction.message?.id ? activeHelpSessions.get(interaction.message.id) : null;
    const prefix = interaction.guild?.id ? (db.getGuildConfig(interaction.guild.id)?.prefix || '!') : '!';

    await interaction.update(payload).catch(async (err) => {
      if (err.code === 10062) return;
      console.warn('[Help] Update failed:', err.message);
      if (!interaction.replied && !interaction.deferred) {
        await interaction.deferUpdate().catch(() => null);
      }
    });

    if (interaction.message?.id) {
      registerHelpSessionTimeout({
        client: interaction.client,
        messageRef: interaction.message,
        interactionRef: existingSession?.interactionRef || interaction,
        guildId: interaction.guild?.id,
        user: existingSession?.user || interaction.user,
        prefix
      });
    }
    return true;
  } catch (err) {
    console.error('[Help] Error handling interaction:', err);
    if (!interaction.replied && !interaction.deferred) {
      await interaction.deferUpdate().catch(() => null);
    }
    return true;
  }
}

async function handleSetup(guild, channel, role, voiceChannel) {
  const updates = {};
  const fields = [];

  if (channel) {
    updates.logChannel = channel.id;
    updates.securityLogChannelId = channel.id;
    fields.push({ name: 'Security Logs Channel', value: `${channel} (\`${channel.id}\`)`, inline: false });
  }

  if (voiceChannel) {
    updates.quarantineVcId = voiceChannel.id;
    fields.push({ name: 'Quarantine Voice Channel', value: `${voiceChannel} (\`${voiceChannel.id}\`)`, inline: true });
  }

  if (role) {
    updates.quarantineRoleId = role.id;
    fields.push({ name: 'Quarantine Role', value: `${role} (\`${role.id}\`)`, inline: true });
  }

  db.updateGuildConfig(guild.id, updates);

  const resEmbed = cv2.success(
    `Configuration Updated | ${cv2.TICK_EMOJI}`,
    'Successfully saved server adjustments to database cache. Entities are bound by unique Discord ID.',
    fields,
    'configuration'
  );

  return resEmbed;
}

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// ADDED NEW COMMANDS BELOW
// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

commands.push({
  name: 'autorole-config',
  aliases: ['autorole', 'arc'],
  description: 'Add or remove an autorole for new members',
  category: 'utility',
  permissions: [PermissionFlagsBits.ManageRoles],
  options: [
    {
      name: 'action',
      description: 'Add or Remove',
      type: 3,
      required: true,
      choices: [
        { name: 'Add Role', value: 'add' },
        { name: 'Remove Role', value: 'remove' },
        { name: 'Clear All', value: 'clear' }
      ]
    },
    {
      name: 'role',
      description: 'The role to configure',
      type: 8,
      required: false
    }
  ],
  async executeSlash(interaction) {
    const action = interaction.options.getString('action');
    const role = interaction.options.getRole('role');
    const cfg = db.getGuildConfig(interaction.guild.id);
    const hRoles = Array.isArray(cfg.autoroleHuman) ? cfg.autoroleHuman : (cfg.autoroleHuman ? [cfg.autoroleHuman] : []);
    const lRoles = Array.isArray(cfg.autoroleIds) ? cfg.autoroleIds : [];
    let currentRoles = Array.from(new Set([...hRoles, ...lRoles].filter(Boolean)));

    if (action === 'clear') {
      db.updateGuildConfig(interaction.guild.id, { autoroleHuman: [], autoroleIds: [] });
      if (typeof db.flushSync === 'function') db.flushSync();
      await syncGuildConfigToMongoNow(db, interaction.guild.id).catch(() => {});
      return interaction.reply(cv2.success('Autorole Cleared', 'All autoroles have been removed.'));
    }

    if (!role) {
      return interaction.reply(cv2.warn('Missing Role', 'You must specify a role to add or remove.'));
    }

    if (action === 'add') {
      if (currentRoles.includes(role.id)) {
        return interaction.reply(cv2.warn('Already Added', `The role ${role} is already in the autorole list.`));
      }
      currentRoles.push(role.id);
      db.updateGuildConfig(interaction.guild.id, { autoroleHuman: currentRoles, autoroleIds: [] });
      if (typeof db.flushSync === 'function') db.flushSync();
      await syncGuildConfigToMongoNow(db, interaction.guild.id).catch(() => {});
      return interaction.reply(cv2.success('Autorole Added', `Successfully added ${role} to the autorole list.\nTotal roles: \`${currentRoles.length}\``));
    }

    if (action === 'remove') {
      if (!currentRoles.includes(role.id)) {
        return interaction.reply(cv2.warn('Not Found', `The role ${role} is not in the autorole list.`));
      }
      currentRoles = currentRoles.filter(id => id !== role.id);
      db.updateGuildConfig(interaction.guild.id, { autoroleHuman: currentRoles, autoroleIds: [] });
      if (typeof db.flushSync === 'function') db.flushSync();
      await syncGuildConfigToMongoNow(db, interaction.guild.id).catch(() => {});
      return interaction.reply(cv2.success('Autorole Removed', `Successfully removed ${role} from the autorole list.\nTotal roles: \`${currentRoles.length}\``));
    }
  }
});

commands.push({
  name: 'createthread',
  aliases: ['ct', 'newthread', 'threadcreate'],
  description: 'Create a new thread in this channel',
  category: 'utility',
  permissions: [PermissionFlagsBits.ManageThreads],
  options: [
    { name: 'name', description: 'Thread name', type: 3, required: true },
    { name: 'message', description: 'Initial message', type: 3, required: false }
  ],
  async executeSlash(interaction) {
    const name = interaction.options.getString('name');
    const msg = interaction.options.getString('message');
    try {
      const thread = await interaction.channel.threads.create({
        name,
        autoArchiveDuration: 1440,
        reason: `Created by ${interaction.user.tag}`
      });
      if (msg) await thread.send(msg);
      await interaction.reply(cv2.success('Thread Created', `Successfully created ${thread}`));
    } catch (err) {
      await interaction.reply(cv2.danger('Error', err.message));
    }
  }
});
// --- SET STATS CHANNEL COMMAND ---
commands.push({
  name: 'setstatschannel',
  aliases: ['statschannel', 'ssc'],
  description: 'Set a dedicated channel for /stats commands (prevents spam elsewhere)',
  category: 'utility',
  permissions: [PermissionFlagsBits.ManageGuild],
  options: [
    {
      name: 'channel',
      description: 'The channel to lock stats commands to',
      type: 7, // CHANNEL
      required: true
    }
  ],
  async executePrefix(message, args) {
    const channelMention = args[0];
    if (!channelMention) return message.reply('Please mention a channel.');
    const channelId = channelMention.replace(/<#|>/g, '');
    const channel = message.guild.channels.cache.get(channelId);
    if (!channel || ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)) {
      return message.reply(cv2.warn('Invalid Channel', 'Please mention a valid text channel.'));
    }

    db.setStatsChannel(message.guild.id, channel.id);
    await channel.permissionOverwrites.edit(message.guild.roles.everyone.id, {
      UseApplicationCommands: true
    }).catch(() => null);

    return message.reply(cv2.success('Config Updated', `The \`/stats\` command is now locked to ${formatChannelLink(channel, message.guild)} and slash commands have been enabled for everyone there.`));
  },
  async executeSlash(interaction) {
    const channel = interaction.options.getChannel('channel');
    
    if (![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)) {
      return interaction.reply(cv2.warn('Invalid Channel', 'Please select a text or announcement channel.'));
    }

    db.setStatsChannel(interaction.guild.id, channel.id);
    await channel.permissionOverwrites.edit(interaction.guild.roles.everyone.id, {
      UseApplicationCommands: true
    }).catch(() => null);

    return interaction.reply(cv2.success('Config Updated', `The \`/stats\` command is now locked to ${formatChannelLink(channel, interaction.guild)} and slash commands have been enabled for everyone there.`));
  }
});



commands.push({
  name: 'archivethread',
  aliases: ['archive', 'threadarchive', 'ta'],
  description: 'Archive the current thread',
  category: 'utility',
  permissions: [PermissionFlagsBits.ManageThreads],
  async executeSlash(interaction) {
    if (!interaction.channel.isThread()) return interaction.reply(cv2.warn('Error', 'This is not a thread.'));
    try {
      await interaction.reply(cv2.success('Archived', 'Archiving thread now...'));
      await interaction.channel.setArchived(true, `Archived by ${interaction.user.tag}`);
    } catch (err) {
      await interaction.followUp(cv2.danger('Error', err.message)).catch(() => null);
    }
  }
});

commands.push({
  name: 'deletethread',
  aliases: ['delthread', 'threaddelete', 'td'],
  description: 'Delete the current thread',
  category: 'utility',
  permissions: [PermissionFlagsBits.ManageThreads],
  async executeSlash(interaction) {
    if (!interaction.channel.isThread()) return interaction.reply(cv2.warn('Error', 'This is not a thread.'));
    try {
      await interaction.channel.delete(`Deleted by ${interaction.user.tag}`);
    } catch (err) {
      await interaction.reply(cv2.danger('Error', err.message)).catch(() => null);
    }
  }
});

async function resolveBotVoiceChannelForStatus(guild, cfg) {
  const vcId = guild.members?.me?.voice?.channelId || cfg?.homeVcId;
  if (!vcId) return null;
  const channel = guild.channels.cache.get(vcId) || await guild.channels.fetch(vcId).catch(() => null);
  return channel && channel.isVoiceBased() ? channel : null;
}

function canSetCustomBotVcStatus(member, guild, cfg, targetChannel, isOwnerAuth) {
  if (isOwnerAuth) return true;
  if (cfg?.vcStatusEnabled !== false) return false;
  const setVcStatusFlag = PermissionFlagsBits?.SetVoiceChannelStatus;
  return Boolean(
    member?.permissions?.has?.(PermissionFlagsBits.Administrator) ||
    member?.permissions?.has?.(PermissionFlagsBits.ManageChannels) ||
    member?.permissions?.has?.(PermissionFlagsBits.MoveMembers) ||
    (setVcStatusFlag && targetChannel?.permissionsFor?.(member)?.has?.(setVcStatusFlag)) ||
    (setVcStatusFlag && member?.permissions?.has?.(setVcStatusFlag))
  );
}

commands.push({
  name: 'vcstatus',
  aliases: ['setvcstatus', 'vcstat', 'vcs'],
  description: 'Toggle Athena live VC stats or set your own custom bot VC status',
  type: 1, // CHAT_INPUT
  options: [
    {
      name: 'state',
      description: 'On, Off, Set a custom status, or Clear',
      type: 3, // STRING
      required: true,
      choices: [
        { name: 'On (Auto Rotating Stats)', value: 'on' },
        { name: 'Off (Stop Auto-Updates)', value: 'off' },
        { name: 'Set Custom VC Status', value: 'set' },
        { name: 'Clear Custom VC Status', value: 'clear' }
      ]
    },
    {
      name: 'status',
      description: 'Custom status text for the bot VC (used with Set)',
      type: 3, // STRING
      required: false
    }
  ],
  async executePrefix(message, args) {
    const guild = message.guild;
    const cfg = db.getGuildConfig(guild.id) || {};
    const prefix = cfg.prefix || '!';
    const isOwnerAuth = await isAuthorized(message.author, guild);

    if (!args || args.length === 0) {
      const targetCh = await resolveBotVoiceChannelForStatus(guild, cfg);
      const canCustomize = canSetCustomBotVcStatus(message.member, guild, cfg, targetCh, isOwnerAuth);
      if (!canCustomize) {
        return message.reply(cv2.danger(`Access Denied | ${WRONG_EMOJI}`, 'Only Extra Owners (or VC-permitted users once `!vcstatus off` is enabled) can manage this.'));
      }
      const modeLabel = cfg.vcStatusEnabled === false ? '`Off (Manual / Custom Enabled)`' : '`On (Auto Rotating Stats)`';
      const botVcLabel = targetCh ? formatChannelLink(targetCh, guild) : '`Not Connected`';
      return message.reply(cv2.info(
        `Bot VC Status | ${TICK_EMOJI}`,
        `${BULLET_EMOJI} **Mode:** ${modeLabel}\n` +
        `${BULLET_EMOJI} **Bot VC:** ${botVcLabel}\n` +
        `${BULLET_EMOJI} **Saved Custom Status:** ${cfg.customBotVcStatus ? `\`${cfg.customBotVcStatus}\`` : '`None (Discord Manual Edit Allowed)`'}\n\n` +
        `• \`${prefix}vcstatus on\` — Resume rotating server stats\n` +
        `• \`${prefix}vcstatus off\` — Stop Athena from changing/wiping VC status\n` +
        `• \`${prefix}vcstatus set <text>\` or \`${prefix}vcstatus <text>\` — Set your own custom status for the bot's VC\n` +
        `• \`${prefix}vcstatus clear\` — Clear custom status (stays Off)`
      ));
    }

    const firstToken = args[0]?.toLowerCase();
    const { updateBotVcStatus, setBotVcStatus, clearBotVcStatus } = await import('../utils/voice.js');
    const channel = await resolveBotVoiceChannelForStatus(guild, cfg);

    if (firstToken === 'on' || firstToken === 'off') {
      if (!isOwnerAuth) {
        return message.reply(cv2.danger(`Access Denied | ${WRONG_EMOJI}`, 'Only Bot Owner, Server Owner, or Extra Owners can toggle `!vcstatus on/off`.'));
      }
      const enabled = firstToken === 'on';
      db.updateGuildConfig(guild.id, { vcStatusEnabled: enabled, customBotVcStatus: null });
      if (channel) {
        if (enabled) await updateBotVcStatus(channel, { bypassCooldown: true });
        else await updateBotVcStatus(channel, { forceClear: true });
      }
      const extraNote = enabled
        ? 'Athena will now cycle live stats on the bot VC.'
        : `Auto-updates stopped. You can now set your own VC status natively in Discord or via \`${prefix}vcstatus set <text>\`.`;
      return message.reply(cv2.success(`Config Updated | ${TICK_EMOJI}`, `Voice Channel status updates turned **${firstToken.toUpperCase()}**.\n${BULLET_EMOJI} ${extraNote}`));
    }

    if (firstToken === 'clear' || firstToken === 'reset') {
      if (!canSetCustomBotVcStatus(message.member, guild, cfg, channel, isOwnerAuth)) {
        return message.reply(cv2.danger(`Access Denied | ${WRONG_EMOJI}`, 'Turn auto-status off first (`!vcstatus off`) and ensure you have VC manage permissions.'));
      }
      db.updateGuildConfig(guild.id, { vcStatusEnabled: false, customBotVcStatus: null });
      if (channel) await clearBotVcStatus(channel);
      return message.reply(cv2.success(`VC Status Cleared | ${TICK_EMOJI}`, `Cleared custom VC status${channel ? ` on ${formatChannelLink(channel, guild)}` : ''}. Auto-rotation remains **OFF**.`));
    }

    // `set <text>` OR direct `!vcstatus <custom status>`
    if (!isOwnerAuth && cfg.vcStatusEnabled !== false) {
      return message.reply(cv2.warn(`Auto-Status Active | ${WARN_EMOJI}`, `An Extra Owner must run \`${prefix}vcstatus off\` first before setting a custom VC status.`));
    }
    if (!canSetCustomBotVcStatus(message.member, guild, cfg, channel, isOwnerAuth)) {
      return message.reply(cv2.danger(`Access Denied | ${WRONG_EMOJI}`, 'You need Extra Owner clearance, Manage Channels, Move Members, or Set Voice Status permission.'));
    }

    const customText = (firstToken === 'set' ? args.slice(1).join(' ') : args.join(' ')).trim();
    if (!customText) {
      return message.reply(cv2.warn(`Missing Status Text | ${WARN_EMOJI}`, `Provide your custom status text. Example: \`${prefix}vcstatus set Vibing in VC\``));
    }
    if (customText.length > 500) {
      return message.reply(cv2.danger(`Too Long | ${WRONG_EMOJI}`, 'Custom VC status must be 500 characters or fewer.'));
    }

    db.updateGuildConfig(guild.id, { vcStatusEnabled: false, customBotVcStatus: customText });
    if (!channel) {
      return message.reply(cv2.warn(`Saved (Bot Not In VC) | ${WARN_EMOJI}`, `Saved custom VC status \`${customText}\` and disabled auto-rotation. It will apply automatically when Athena joins its Home VC.`));
    }

    const ok = await setBotVcStatus(channel, customText);
    if (!ok) {
      return message.reply(cv2.danger(`Discord Rejected | ${WRONG_EMOJI}`, `Could not update status on ${formatChannelLink(channel, guild)}. Verify Athena has **Set Voice Channel Status** permission.`));
    }
    return message.reply(cv2.success(`Custom VC Status Set | ${TICK_EMOJI}`, `${BULLET_EMOJI} **Channel:** ${formatChannelLink(channel, guild)}\n${BULLET_EMOJI} **Status:** \`${customText}\``));
  },
  async executeSlash(interaction) {
    const guild = interaction.guild;
    const cfg = db.getGuildConfig(guild.id) || {};
    const isOwnerAuth = await isAuthorized(interaction.user, guild);
    const state = interaction.options.getString('state');
    const statusText = (interaction.options.getString('status') || '').trim();
    const { updateBotVcStatus, setBotVcStatus, clearBotVcStatus } = await import('../utils/voice.js');
    const channel = await resolveBotVoiceChannelForStatus(guild, cfg);

    if (state === 'on' || state === 'off') {
      if (!isOwnerAuth) {
        return interaction.reply(cv2.asEphemeral(cv2.danger(`Access Denied | ${WRONG_EMOJI}`, 'Only Bot Owner, Server Owner, or Extra Owners can toggle `/vcstatus on/off`.')));
      }
      const enabled = state === 'on';
      db.updateGuildConfig(guild.id, { vcStatusEnabled: enabled, customBotVcStatus: null });
      if (channel) {
        if (enabled) await updateBotVcStatus(channel, { bypassCooldown: true });
        else await updateBotVcStatus(channel, { forceClear: true });
      }
      return interaction.reply(cv2.success(
        `Config Updated | ${TICK_EMOJI}`,
        enabled
          ? 'Voice Channel status updates have been turned **ON**.'
          : 'Voice Channel status updates have been turned **OFF**. You can now set a custom status in Discord or via `/vcstatus state:set status:<text>`.'
      ));
    }

    if (state === 'clear') {
      if (!canSetCustomBotVcStatus(interaction.member, guild, cfg, channel, isOwnerAuth)) {
        return interaction.reply(cv2.asEphemeral(cv2.danger(`Access Denied | ${WRONG_EMOJI}`, 'Turn auto-status off first (`!vcstatus off`) and ensure you have VC manage permissions.')));
      }
      db.updateGuildConfig(guild.id, { vcStatusEnabled: false, customBotVcStatus: null });
      if (channel) await clearBotVcStatus(channel);
      return interaction.reply(cv2.success(`VC Status Cleared | ${TICK_EMOJI}`, `Cleared custom VC status${channel ? ` on ${formatChannelLink(channel, guild)}` : ''}. Auto-rotation remains **OFF**.`));
    }

    if (!isOwnerAuth && cfg.vcStatusEnabled !== false) {
      return interaction.reply(cv2.asEphemeral(cv2.warn(`Auto-Status Active | ${WARN_EMOJI}`, 'Run `/vcstatus state:off` first before setting a custom VC status.')));
    }
    if (!canSetCustomBotVcStatus(interaction.member, guild, cfg, channel, isOwnerAuth)) {
      return interaction.reply(cv2.asEphemeral(cv2.danger(`Access Denied | ${WRONG_EMOJI}`, 'You need Extra Owner clearance, Manage Channels, Move Members, or Set Voice Status permission.')));
    }
    if (!statusText) {
      return interaction.reply(cv2.asEphemeral(cv2.warn(`Missing Status Text | ${WARN_EMOJI}`, 'Please provide the `status` option text when selecting **Set Custom VC Status**.')));
    }
    if (statusText.length > 500) {
      return interaction.reply(cv2.asEphemeral(cv2.danger(`Too Long | ${WRONG_EMOJI}`, 'Custom VC status must be 500 characters or fewer.')));
    }

    db.updateGuildConfig(guild.id, { vcStatusEnabled: false, customBotVcStatus: statusText });
    if (!channel) {
      return interaction.reply(cv2.warn(`Saved (Bot Not In VC) | ${WARN_EMOJI}`, `Saved custom VC status \`${statusText}\` and paused auto-rotation until Athena joins Home VC.`));
    }
    const ok = await setBotVcStatus(channel, statusText);
    if (!ok) {
      return interaction.reply(cv2.danger(`Discord Rejected | ${WRONG_EMOJI}`, `Failed to set status on ${formatChannelLink(channel, guild)}. Verify **Set Voice Channel Status** permission.`));
    }
    return interaction.reply(cv2.success(`Custom VC Status Set | ${TICK_EMOJI}`, `${BULLET_EMOJI} **Channel:** ${formatChannelLink(channel, guild)}\n${BULLET_EMOJI} **Status:** \`${statusText}\``));
  }
});

commands.push({
  name: 'dev',
  aliases: ['developer', 'devmode', 'botdev'],
  description: 'Shows the Lead Architect and Developer of Athena Prime',
  category: 'utility',
  options: [],
  async executePrefix(message) {
    return this._handleDev(message);
  },
  async executeSlash(interaction) {
    return this._handleDev(interaction);
  },
  async _handleDev(context) {
    const isInteraction = !!context.commandName;
    const client = context.client;
    // Get bot owner dynamically (handle Teams vs Single User)
    let ownerId = '1423292960744804383';
    try {
      if (!client.application?.owner) await client.application?.fetch();
      if (client.application?.owner?.ownerId) {
        ownerId = client.application.owner.ownerId; // It's a Team, get the owner of the team
      } else if (client.application?.owner?.id) {
        ownerId = client.application.owner.id; // It's a single User
      }
    } catch (e) {}

    let ownerName = '♡ 𝙋𝙧𝙞𝙣𝙘𝙚';
    try {
      const ownerUser = await client.users.fetch(ownerId);
      if (ownerUser) ownerName = ownerUser.globalName || ownerUser.username;
    } catch (e) {}

    const rawComponents = [
      {
        type: 10,
        content: '# __ELITE DEVELOPER INTELLIGENCE__\n### • Lead Architect\n' +
                 `-# **Athena Prime was systematically engineered and deployed by [${cleanDisplayName(ownerName)}](https://discord.com/users/${ownerId}). Driven by an absolute intolerance for server nukes and malicious raids, the Architect engineered a unified, omnipotent appliance—a single, definitive bot designed to dominate every facet of server security, management, and utility without compromise.**`
      },
      { type: 14, divider: true },
      {
        type: 10,
        content: '### • Core Features\n' +
                 '-# <a:target_blink:1565667466984554588> **__Anti-Nuke Engine:__** **A predictive, zero-tolerance firewall that neutralizes structural threats in milliseconds and autonomously reconstructs deleted channels, roles, and server hierarchies via intelligent caching.**\n' +
                 '-# <a:target_blink:1565667466984554588> **__Dynamic Voice Infrastructure:__** **An auto-scaling Join-To-Create (JTC) architecture equipped with granular, real-time control panels.**\n' +
                 '-# <a:target_blink:1565667466984554588> **__Advanced Threat Firewall:__** **Heuristic anti-spam filtering, real-time malicious link scanning, and predictive quarantine protocols.**\n' +
                 '-# <a:target_blink:1565667466984554588> **__Zero-Trust Verification Gateway:__** **A strict, automated access-control layer that dynamically audits Discord Onboarding configurations and strips bypassing permissions to prevent unauthorized infiltration.**\n' +
                 '-# <a:target_blink:1565667466984554588> **__Asynchronous Ticket Matrix:__** **A highly-concurrent, transcript-generating support infrastructure built directly onto Discord\'s raw interaction API for seamless multi-channel thread management.**\n' +
                 '-# <a:target_blink:1565667466984554588> **__Omniscient Audit Telemetry:__** **A deeply-integrated logging engine that intercepts, parses, and permanently archives server mutations, deleted messages, and role hierarchy alterations.**'
      },
      { type: 14, divider: true },
      {
        type: 10,
        content: '### • Architecture\n' +
                 '-# **The core engine operates on a highly concurrent Node.js runtime, utilizing direct REST API invocations to bypass standard discord.js caching and manager overhead. This guarantees zero-latency, sub-millisecond execution for anti-nuke mechanisms via raw asynchronous HTTP streams. The proprietary CV2 UI framework was engineered as a polymorphic factory model to dynamically construct and hydrate atomic payload structures. It enforces strict memory allocation protocols and leverages non-blocking I/O event loops, ensuring maximum throughput, thread safety, and impenetrable scalability across distributed sharded environments.**'
      },
      { type: 14, divider: true },
      {
        type: 12,
        items: [{ media: { url: 'https://cdn.discordapp.com/attachments/1516850846984437801/1539301235369312256/content.png?ex=6a85d17d&is=6a847ffd&hm=1dc8831b54f332ef885aaf0b16b62d6c3af9cfecc7dc2004c651083277e55f2c&' } }]
      },
      { type: 14, divider: true },
      {
        type: 10,
        content: '-# **Athena Prime | By Developer Prince**'
      }
    ];

    return context.reply({ components: [{ type: 17, components: rawComponents }], flags: MessageFlags.IsComponentsV2 });
  }
});




export const activeCalculators = new Map();
const CALCULATOR_TTL_MS = 15 * 60 * 1000;

function pruneExpiredCalculators(now = Date.now()) {
  for (const [id, sess] of activeCalculators.entries()) {
    if (!sess || (now - (sess.lastUsedAt || sess.createdAt || 0)) > CALCULATOR_TTL_MS) {
      activeCalculators.delete(id);
    }
  }
}

const _calcCleanupInterval = setInterval(() => pruneExpiredCalculators(), 5 * 60 * 1000);
_calcCleanupInterval.unref?.();

async function sendCalculator(context) {
  const isInteraction = !!context.isCommand;
  if (isInteraction) {
    await context.reply({ components: [{ type: 17, components: [{ type: 10, content: '-# Loading calculator...' }] }], flags: 32768 });
  }

  const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = await import('discord.js');
  const cv2 = (await import('../cv2.js')).default;
  const embed = cv2.info('Athena Prime Calculator', `> # **\` 0 \`**`);

  const createRow = (btns) => {
    const row = new ActionRowBuilder();
    btns.forEach(btn => {
      row.addComponents(
        new ButtonBuilder()
          .setCustomId(`calc_${btn.id}`)
          .setLabel(btn.label)
          .setStyle(btn.style)
      );
    });
    return row;
  };

  const rows = [
    createRow([
      { id: 'clear', label: 'C', style: ButtonStyle.Danger },
      { id: 'lparen', label: '(', style: ButtonStyle.Primary },
      { id: 'rparen', label: ')', style: ButtonStyle.Primary },
      { id: 'div', label: '/', style: ButtonStyle.Primary },
      { id: 'del', label: 'DEL', style: ButtonStyle.Danger }
    ]),
    createRow([
      { id: '7', label: '7', style: ButtonStyle.Secondary },
      { id: '8', label: '8', style: ButtonStyle.Secondary },
      { id: '9', label: '9', style: ButtonStyle.Secondary },
      { id: 'mul', label: '*', style: ButtonStyle.Primary },
      { id: 'pow', label: '^', style: ButtonStyle.Primary }
    ]),
    createRow([
      { id: '4', label: '4', style: ButtonStyle.Secondary },
      { id: '5', label: '5', style: ButtonStyle.Secondary },
      { id: '6', label: '6', style: ButtonStyle.Secondary },
      { id: 'sub', label: '-', style: ButtonStyle.Primary },
      { id: 'mod', label: '%', style: ButtonStyle.Primary }
    ]),
    createRow([
      { id: '1', label: '1', style: ButtonStyle.Secondary },
      { id: '2', label: '2', style: ButtonStyle.Secondary },
      { id: '3', label: '3', style: ButtonStyle.Secondary },
      { id: 'add', label: '+', style: ButtonStyle.Primary },
      { id: 'empty', label: '\u200B', style: ButtonStyle.Secondary }
    ]),
    createRow([
      { id: 'dot', label: '.', style: ButtonStyle.Secondary },
      { id: '0', label: '0', style: ButtonStyle.Secondary },
      { id: '00', label: '00', style: ButtonStyle.Secondary },
      { id: 'equal', label: '=', style: ButtonStyle.Success },
      { id: 'close', label: 'Exit', style: ButtonStyle.Danger }
    ])
  ];

  rows[3].components[4].setDisabled(true); 

  if (embed.components && embed.components[0] && embed.components[0].type === 17) {
    embed.components[0].components.push(...rows.map(r => r.toJSON ? r.toJSON() : r));
  } else {
    embed.components.push(...rows);
  }

  const payload = embed;
  let msg;
  
  if (isInteraction) {
    // Raw REST edit to avoid discord.js injecting legacy content: null
    await context.client.rest.patch(`/webhooks/${context.client.user.id}/${context.token}/messages/@original`, { body: { components: payload.components, flags: payload.flags } }).catch(() => null);
    msg = await context.fetchReply().catch(() => null);
  } else {
    msg = await context.reply(payload);
  }
  
  if (msg?.id) {
    pruneExpiredCalculators();
    const now = Date.now();
    activeCalculators.set(msg.id, { equation: '0', owner: isInteraction ? context.user.id : context.author.id, createdAt: now, lastUsedAt: now });
  }
}

export async function handleCalculatorButton(interaction) {
  const msgId = interaction.message.id;
  pruneExpiredCalculators();
  const session = activeCalculators.get(msgId);
  
  if (!session) {
    return interaction.reply({ content: 'This calculator session has expired.', flags: 64 });
  }
  session.lastUsedAt = Date.now();
  
  if (session.owner !== interaction.user.id) {
    return interaction.reply({ content: 'This is not your calculator!', flags: 64 });
  }

  const action = interaction.customId.replace('calc_', '');
  let eq = session.equation;

  if (action === 'close') {
    activeCalculators.delete(msgId);
    return interaction.message.delete().catch(()=>{});
  }

  if (action === 'clear') {
    eq = '0';
  } else if (action === 'del') {
    eq = eq.length > 1 ? eq.slice(0, -1) : '0';
  } else if (action === 'equal') {
    try {
      const sanitized = eq.replace(/[^\d/*+.%^()-]/g, '');
      const withPow = sanitized.replace(/\^/g, '**');
      let result = Function('return ' + withPow)();
      if (!isFinite(result) || isNaN(result)) result = 'Error';
      if (typeof result === 'number' && !Number.isInteger(result)) {
        result = parseFloat(result.toFixed(4)).toString();
      } else {
        result = result.toString();
      }
      eq = result;
    } catch (err) {
      eq = 'Error';
    }
  } else {
    const charMap = {
      'lparen': '(', 'rparen': ')', 'div': '/', 'mul': '*',
      'sub': '-', 'add': '+', 'mod': '%', 'pow': '^',
      'dot': '.', '0': '0', '00': '00', '1': '1', '2': '2',
      '3': '3', '4': '4', '5': '5', '6': '6', '7': '7', '8': '8', '9': '9'
    };
    
    const char = charMap[action];
    if (char) {
      if (eq === '0' || eq === 'Error') {
        if (['/','*','+','-','%','^'].includes(char)) {
          eq = '0' + char;
        } else {
          eq = char;
        }
      } else {
        eq += char;
      }
    }
  }

  if (eq.length > 2000) eq = 'Error: Too long';
  session.equation = eq;

  const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = await import('discord.js');
  const cv2 = (await import('../cv2.js')).default;
  const embed = cv2.info('Athena Prime Calculator', `> # **\` ${eq} \`**`);
  
  const createRow = (btns) => {
    const row = new ActionRowBuilder();
    btns.forEach(btn => {
      row.addComponents(
        new ButtonBuilder()
          .setCustomId(`calc_${btn.id}`)
          .setLabel(btn.label)
          .setStyle(btn.style)
      );
    });
    return row;
  };

  const rows = [
    createRow([
      { id: 'clear', label: 'C', style: ButtonStyle.Danger },
      { id: 'lparen', label: '(', style: ButtonStyle.Primary },
      { id: 'rparen', label: ')', style: ButtonStyle.Primary },
      { id: 'div', label: '/', style: ButtonStyle.Primary },
      { id: 'del', label: 'DEL', style: ButtonStyle.Danger }
    ]),
    createRow([
      { id: '7', label: '7', style: ButtonStyle.Secondary },
      { id: '8', label: '8', style: ButtonStyle.Secondary },
      { id: '9', label: '9', style: ButtonStyle.Secondary },
      { id: 'mul', label: '*', style: ButtonStyle.Primary },
      { id: 'pow', label: '^', style: ButtonStyle.Primary }
    ]),
    createRow([
      { id: '4', label: '4', style: ButtonStyle.Secondary },
      { id: '5', label: '5', style: ButtonStyle.Secondary },
      { id: '6', label: '6', style: ButtonStyle.Secondary },
      { id: 'sub', label: '-', style: ButtonStyle.Primary },
      { id: 'mod', label: '%', style: ButtonStyle.Primary }
    ]),
    createRow([
      { id: '1', label: '1', style: ButtonStyle.Secondary },
      { id: '2', label: '2', style: ButtonStyle.Secondary },
      { id: '3', label: '3', style: ButtonStyle.Secondary },
      { id: 'add', label: '+', style: ButtonStyle.Primary },
      { id: 'empty', label: '\u200B', style: ButtonStyle.Secondary }
    ]),
    createRow([
      { id: 'dot', label: '.', style: ButtonStyle.Secondary },
      { id: '0', label: '0', style: ButtonStyle.Secondary },
      { id: '00', label: '00', style: ButtonStyle.Secondary },
      { id: 'equal', label: '=', style: ButtonStyle.Success },
      { id: 'close', label: 'Exit', style: ButtonStyle.Danger }
    ])
  ];

  rows[3].components[4].setDisabled(true); 

  if (embed.components && embed.components[0] && embed.components[0].type === 17) {
    embed.components[0].components.push(...rows.map(r => r.toJSON ? r.toJSON() : r));
  } else {
    embed.components.push(...rows);
  }
  
  await interaction.update({ ...embed });
}


