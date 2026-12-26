import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { commands as morningCmds } from './morning.js';
import { commands as roleplayCmds } from './roleplay.js';
import { commands as dmCmds } from './dm.js';
import { commands as firewallCmds } from './firewall.js';
import { commands as hudCmds } from './hud.js';
import { commands as dashboardCmds } from './dashboard.js';
import { commands as shortcutsCmds } from './shortcuts.js';
import { commands as botvoiceCmds } from './botvoice.js';
import { commands as authCmds } from './auth.js';
import { commands as tierCmds } from './tier.js';
import { commands as moderationCmds } from './moderation.js';
import { commands as securityCmds } from './security.js';
import { commands as utilityCmds } from './utility.js';
import { commands as enukeCmds } from './enuke.js';
import { commands as wipeemojisCmds } from './wipeemojis.js';
import { commands as ezalCmds } from './ezal.js';
import { commands as spamCmds } from './spam.js';
import { commands as modmodeCmds } from './modmode.js';
import { commands as vcdragCmds } from './vcdrag.js';
import { commands as triggerCmds } from './trigger.js';
import { commands as jtcCmds } from './jtc.js';
import { commands as welcomeCmds } from './welcome.js';
import { commands as accentCmds } from './accent.js';
import { commands as invitesCmds } from './invites.js';
import { commands as rrCmds } from './rr.js';
import { commands as serverstatsCmds } from './serverstats.js';
import { commands as serverlogsCmds } from './serverlogs.js';
import { commands as birthdayCmds } from './birthday.js';
import { commands as giveawayCmds } from './giveaway.js';
import { commands as statsCmds } from './stats.js';
import { commands as newsCmds } from './news.js';
import { commands as announceCmds } from './announce.js';
import { commands as aiannounceCmds } from './aiannounce.js';
import { commands as verifyCmds } from './verify.js';
import { commands as ccmdCmds } from './ccmd.js';
import { commands as qrCmds } from './qr.js';
import { commands as backupCmds } from './backup.js';
import { commands as communityCmds } from './community.js';
import { commands as chessCmds } from './chess.js';
import { commands as ticketCmds } from './ticket.js';
import { commands as ticketPanelCmds } from './ticketpanel.js';
import { commands as levelingCmds } from './leveling.js';
import { commands as moveprotectCmds } from './moveprotect.js';
import { commands as vcprotectCmds } from './vcprotect.js';
import { commands as serveroverviewCmds } from './serveroverview.js';
import { commands as vcCmds } from './vc.js';
import { commands as cammodeCmds } from './cammode.js';
import { commands as voiceSuppressCmds } from './voicesuppress.js';
import { commands as hideCmds } from './hide.js';
import { commands as userinfoCmds } from './userinfo.js';
import { commands as rolemanagerCmds } from './rolemanager.js';
import { commands as theaterCmds } from './theater.js';
import { commands as cinemaCmds } from './cinema.js';
import { commands as bumpCmds } from './bump.js';
import { commands as rateCmds } from './rate.js';
import { commands as rateLeaderboardCmds } from './rateleaderboard.js';
import adelCmds from './adel.js';
import { commands as botstatsCmds } from './botstats.js';
import uploadCmd from './upload.js';
import { commands as fileuploadCmds } from './fileupload.js';
import autoreactCmd from './autoreact.js';
import autoroleCmd from './autorole.js';
import { commands as recordCmds } from './record.js';
import { commands as dateCmds } from './date.js';
import { commands as topCmds } from './top.js';
import { commands as siCmds } from './si.js';
import { commands as invitelbCmds } from './invitelb.js';
import { commands as chatlbCmds } from './chatlb.js';
import { commands as modmailCmds } from './modmail.js';
import { commands as profileCmds } from './profile.js';
import { commands as voicelbCmds } from './voicelb.js';
import { commands as stickyCmds } from './sticky.js';
import { commands as fckCmds } from './fck.js';
import { commands as afkCmds } from './afk.js';
import { commands as emojiStealerCmds } from './emojistealer.js';
import { commands as emojisCmds } from './emojis.js';
import { commands as setDeleteLogCmds } from './setdeletelog.js';
import { commands as channelAdminCmds } from './channeladmin.js';
import { commands as youtubeCmds } from './youtube.js';
import { commands as pinterestCmds } from './pinterest.js';
import { commands as snipeCmds } from './snipe.js';
import { commands as vcpanelCmds } from './vcpanel.js';
import { commands as npCmds } from './np.js';
import { commands as ignoreCmds } from './ignore.js';
import { commands as ttsCmds } from './tts.js';
import { commands as quoteCmds } from './quote.js';
import { commands as appCmds } from './app.js';
import { commands as learnCmds } from './learn.js';
import { commands as renameCmds } from './rename.js';
import { commands as botgrowthCmds } from './botgrowth.js';
import { commands as buildserverCmds } from './buildserver.js';
import { commands as remoteadminCmds } from './remoteadmin.js';
import { commands as globalcontrolsCmds } from './globalcontrols.js';
import { commands as autovcstatusCmds } from './autovcstatus.js';
import { commands as shipCmds } from './ship.js';
import { commands as databaseAdminCmds } from './databaseadmin.js';
import { commands as countingCmds } from './counting.js';
import { commands as servermanagerCmds } from './servermanager.js';
import { commands as medicalCmds } from './medical.js';
import { commands as explainCmds } from './explain.js';
import { commands as askCmds } from './ask.js';
import { commands as economyCmds } from './economy.js';
import { commands as minigamesCmds } from './minigames.js';
import { commands as voicestudioCmds } from './voicestudio.js';
import { commands as studioCmds } from './studio.js';
import { commands as athenaCmds } from './athena.js';
import { commands as weatherCmds } from './weather.js';
import { commands as imageCmds } from './image.js';
import { commands as gifCmds } from './gif.js';
import { commands as memeCmds } from './meme.js';
import { commands as arcadeCmds } from './arcade.js';
import { commands as casinoCmds } from './casino.js';
import { commands as familyCmds } from './family.js';
import { commands as soundboardCmds } from './soundboard.js';
import { commands as wiretapCmds } from './wiretap.js';
import { commands as personaCmds } from './persona.js';
import { commands as stockCmds } from './stock.js';
import { commands as entryCmds } from './entry.js';
import { commands as honeypotCmds } from './honeypot.js';
import { commands as decapitateCmds } from './decapitate.js';
import { commands as timemachineCmds } from './timemachine.js';
import { commands as exploitscanCmds } from './exploitscan.js';
import { commands as incidentCmds } from './incident.js';
import { commands as anomalyCmds } from './anomaly.js';
import { commands as gatekeeperCmds } from './gatekeeper.js';
import { commands as staffpulseCmds } from './staffpulse.js';
import { commands as dualkeyCmds } from './dualkey.js';
import { commands as burnCmds } from './burn.js';
import { commands as liveopsCmds } from './liveops.js';
import { commands as sectrackCmds } from './sectrack.js';
import { commands as combatopsCmds } from './combatops.js';
import { commands as aboutCmds } from './about.js';
import { commands as changelogCmds } from './changelog.js';
import { commands as togifCmds } from './togif.js';
import { commands as webloginCmds } from './weblogin.js';
import { commands as introCmds } from './intro.js';

export const allCommands = [
  ...introCmds,
  ...webloginCmds,
  ...togifCmds,
  ...changelogCmds,
  ...liveopsCmds,
  ...sectrackCmds,
  ...combatopsCmds,
  ...aboutCmds,
  ...honeypotCmds,
  ...decapitateCmds,
  ...timemachineCmds,
  ...exploitscanCmds,
  ...incidentCmds,
  ...anomalyCmds,
  ...gatekeeperCmds,
  ...staffpulseCmds,
  ...dualkeyCmds,
  ...burnCmds,
  ...entryCmds,
  ...athenaCmds,
  ...weatherCmds,
  ...imageCmds,
  ...gifCmds,
  ...memeCmds,
  ...arcadeCmds,
  ...casinoCmds,
  ...roleplayCmds,
  ...familyCmds,
  ...soundboardCmds,
  ...wiretapCmds,
  ...personaCmds,
  ...stockCmds,
  ...askCmds,
  ...economyCmds,
  ...minigamesCmds,
  ...voicestudioCmds,
  ...studioCmds,
  ...explainCmds,
  ...countingCmds,
  ...firewallCmds,
  ...ccmdCmds,
  ...qrCmds,
  ...databaseAdminCmds,
  ...backupCmds,
  ...communityCmds,
  ...chessCmds,
  ...botvoiceCmds,
  ...authCmds,
  ...tierCmds,
  ...npCmds,
  ...ignoreCmds,
  ...ttsCmds,
  ...quoteCmds,
  ...appCmds,
  ...learnCmds,
  ...renameCmds,
  ...botgrowthCmds,
  ...buildserverCmds,
  ...remoteadminCmds,
  ...globalcontrolsCmds,
  ...autovcstatusCmds,
  ...shipCmds,
  ...youtubeCmds,
  ...pinterestCmds,
  ...snipeCmds,
  ...vcpanelCmds,
  ...channelAdminCmds,
  ...moderationCmds,
  ...securityCmds,
  ...utilityCmds,
  ...enukeCmds,
    ...wipeemojisCmds,
  ...ezalCmds,
  ...spamCmds,
  ...modmodeCmds,
  ...vcdragCmds,
  ...triggerCmds,
  ...jtcCmds,
  ...welcomeCmds,
  ...accentCmds,
  ...invitesCmds,
  ...rrCmds,
  ...serverstatsCmds,
  ...serverlogsCmds,
  ...birthdayCmds,
  ...giveawayCmds,
  ...statsCmds,
  ...newsCmds,
  ...announceCmds,
  ...aiannounceCmds,
  ...verifyCmds,
  ...ticketCmds,
  ...ticketPanelCmds,
  ...levelingCmds,
  ...moveprotectCmds,
  ...vcprotectCmds,
  ...serveroverviewCmds,
  ...vcCmds,
  ...cammodeCmds,
  ...voiceSuppressCmds,
  ...hideCmds,
  ...userinfoCmds,
  ...rolemanagerCmds,
  ...theaterCmds,
  ...cinemaCmds,
  ...bumpCmds,
  ...rateCmds,
  ...recordCmds,
  ...dateCmds,
  ...topCmds,
  ...siCmds,
  ...invitelbCmds,
  ...chatlbCmds,
  ...voicelbCmds,
  ...stickyCmds,
  ...fckCmds,
  ...afkCmds,
  ...emojiStealerCmds,
  ...emojisCmds,
  ...setDeleteLogCmds,
  ...rateLeaderboardCmds,
  ...adelCmds,
  ...botstatsCmds,
  ...hudCmds,
  ...dashboardCmds,
  ...shortcutsCmds,
  ...modmailCmds,
  ...profileCmds,
  uploadCmd,
  ...fileuploadCmds,
  autoreactCmd,
  autoroleCmd,
  ...servermanagerCmds,
  ...medicalCmds,
  ...morningCmds,
  ...dmCmds
];

export const commandMap = new Map();

function registerCommandInMap(cmd) {
  if (!cmd || !cmd.name) return;
  const old = commandMap.get(cmd.name);
  if (old && old !== cmd && Array.isArray(old.aliases)) {
    for (const oldAlias of old.aliases) {
      if (commandMap.get(oldAlias) === old) commandMap.delete(oldAlias);
    }
  }
  commandMap.set(cmd.name, cmd);
  primaryCommandNames.add(cmd.name);
  if (Array.isArray(cmd.aliases)) {
    for (const alias of cmd.aliases) {
      if (!primaryCommandNames.has(alias)) {
        commandMap.set(alias, cmd);
      }
    }
  }
  const idx = allCommands.findIndex((c) => c && c.name === cmd.name);
  if (idx !== -1) allCommands[idx] = cmd;
  else allCommands.push(cmd);
}

// Register primary command names FIRST so aliases never silently overwrite another command's exact name
const primaryCommandNames = new Set();
for (const cmd of allCommands) {
  if (!cmd?.name) continue;
  commandMap.set(cmd.name, cmd);
  primaryCommandNames.add(cmd.name);
}
for (const cmd of allCommands) {
  if (!Array.isArray(cmd?.aliases)) continue;
  for (const alias of cmd.aliases) {
    if (!primaryCommandNames.has(alias)) {
      commandMap.set(alias, cmd);
    }
  }
}

const COMMANDS_DIR = path.dirname(fileURLToPath(import.meta.url));
let cmdNameToFileCache = null;

function getRegisteredModuleFiles() {
  const loaderSrc = fs.readFileSync(path.join(COMMANDS_DIR, 'loader.js'), 'utf8');
  const files = [];
  const importRegex = /from\s+['"]\.\/([^'"]+\.js)['"]/g;
  let match;
  while ((match = importRegex.exec(loaderSrc)) !== null) {
    if (!files.includes(match[1])) files.push(match[1]);
  }
  return files;
}

async function buildCommandFileIndex() {
  const index = new Map();
  const files = getRegisteredModuleFiles();
  for (const file of files) {
    const fullPath = path.join(COMMANDS_DIR, file);
    try {
      const mod = await import(pathToFileURL(fullPath).href);
      const exported = Array.isArray(mod.commands)
        ? mod.commands
        : (mod.default && typeof mod.default === 'object' && mod.default.name ? [mod.default] : []);
      for (const c of exported) {
        if (c && c.name) {
          index.set(String(c.name).toLowerCase(), file);
        }
      }
    } catch {}
  }
  cmdNameToFileCache = index;
  return index;
}

/**
 * Hot-reloads a command module (or all command files) with ESM cache-busting after verifying clean module load.
 */
export async function reloadCommandModule(target) {
  const raw = String(target || '').toLowerCase().trim();
  if (!raw) return { ok: false, error: 'Specify a command name, filename, or `all`.' };

  if (raw === 'all') {
    const files = getRegisteredModuleFiles();
    const reloadedFiles = [];
    const updatedCommands = [];
    const failedFiles = [];
    const stamp = Date.now();
    for (const file of files) {
      const fullPath = path.join(COMMANDS_DIR, file);
      try {
        const mod = await import(`${pathToFileURL(fullPath).href}?reload=${stamp}`);
        const exported = Array.isArray(mod.commands)
          ? mod.commands
          : (mod.default && typeof mod.default === 'object' && mod.default.name ? [mod.default] : []);
        for (const c of exported) {
          if (c && c.name) {
            registerCommandInMap(c);
            updatedCommands.push(c.name);
          }
        }
        reloadedFiles.push(file);
      } catch (err) {
        failedFiles.push({ file, error: err?.message || String(err) });
      }
    }
    await buildCommandFileIndex();
    return { ok: failedFiles.length === 0, reloadedFiles, updatedCommands, failedFiles };
  }

  const cleanFile = raw.endsWith('.js') ? raw : `${raw}.js`;
  let resolvedFile = getRegisteredModuleFiles().includes(cleanFile) ? cleanFile : null;

  if (!resolvedFile) {
    const existingCmd = commandMap.get(raw);
    const lookupName = (existingCmd?.name || raw).toLowerCase();
    const index = cmdNameToFileCache || (await buildCommandFileIndex());
    resolvedFile = index.get(lookupName) || (await buildCommandFileIndex()).get(lookupName) || null;
  }

  if (!resolvedFile) {
    return { ok: false, error: `No module found in \`src/commands/\` for \`${raw}\`.` };
  }

  const fullPath = path.join(COMMANDS_DIR, resolvedFile);
  const mod = await import(`${pathToFileURL(fullPath).href}?reload=${Date.now()}`);
  const exported = Array.isArray(mod.commands)
    ? mod.commands
    : (mod.default && typeof mod.default === 'object' && mod.default.name ? [mod.default] : []);

  if (!exported.length) {
    return { ok: false, error: `Loaded \`${resolvedFile}\`, but it exported no command definitions.` };
  }

  const updatedCommands = [];
  for (const c of exported) {
    if (c && c.name) {
      registerCommandInMap(c);
      updatedCommands.push(c.name);
      if (cmdNameToFileCache) {
        cmdNameToFileCache.set(String(c.name).toLowerCase(), resolvedFile);
      }
    }
  }
  return { ok: true, reloadedFiles: [resolvedFile], updatedCommands, failedFiles: [] };
}

export default commandMap;

