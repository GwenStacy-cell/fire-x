import { AttachmentBuilder, ActivityType } from 'discord.js';
import { exec } from 'child_process';
import util from 'util';
import db, { getStaticBotOwnerIds } from '../database.js';
import statsDB from '../statsDB.js';
import cv2 from '../cv2.js';
import { TICK_EMOJI, WRONG_EMOJI, WARN_EMOJI, BULLET_EMOJI, UPTIME_EMOJI } from './emojis.js';
import { formatUserLink, getPrimaryBotOwnerId, isPrimaryBotOwnerId, getBotOwnerIds } from './helpers.js';
import {
  maskSecrets,
  formatBytes,
  getGatewayDiagnostics,
  sendPteroPowerAction,
  fetchPteroBackups,
  createPteroBackup,
  fetchPteroStartup,
  exportConsoleLogBuffer
} from './pteroRuntime.js';

const execPromise = util.promisify(exec);

function auditOwnerAction(message, action, summary, ok = true) {
  db.recordEzalAudit({
    userId: message?.author?.id || 'system',
    guildId: message?.guild?.id || null,
    action,
    summary,
    ok
  });
}

async function replyClippedCodeOrFile(message, title, subtitle, rawText, { lang = 'text', filename = 'output.txt', maxInline = 1650, variant = 'info' } = {}) {
  const safeText = maskSecrets(String(rawText || '').trim() || '(empty)');
  const renderer = cv2[variant] || cv2.info;

  if (safeText.length <= maxInline) {
    return message.reply(renderer(title, `${subtitle}\n\`\`\`${lang}\n${safeText.replace(/```/g, "'''")}\n\`\`\``));
  }

  const preview = safeText.slice(0, maxInline) + '\n... [Full output attached]';
  const attachment = new AttachmentBuilder(Buffer.from(safeText, 'utf8'), { name: filename });
  return message.reply({
    ...renderer(title, `${subtitle}\n\`\`\`${lang}\n${preview.replace(/```/g, "'''")}\n\`\`\``),
    files: [attachment]
  });
}

// =========================================================================
// 1. CONTAINER SHELL & GIT CONSOLE
// =========================================================================

export async function handleEzalShell(message, args = []) {
  const cmd = args.join(' ').trim();
  if (!cmd) {
    return message.reply(cv2.warn(
      `Shell Command Required | ${WARN_EMOJI}`,
      `Usage: \`ezal sh <shell command>\`\n> ${BULLET_EMOJI} **Working Dir:** \`${process.cwd()}\``
    ));
  }

  const startedAt = Date.now();
  try {
    const { stdout, stderr } = await execPromise(cmd, {
      cwd: process.cwd(),
      timeout: 20_000,
      maxBuffer: 1024 * 1024
    });
    const combined = [stdout?.trim(), stderr?.trim() ? `[STDERR]\n${stderr.trim()}` : ''].filter(Boolean).join('\n\n') || '(exit 0, no output)';
    const elapsedMs = Date.now() - startedAt;
    auditOwnerAction(message, 'sh', cmd.slice(0, 140), true);
    return replyClippedCodeOrFile(
      message,
      `Ezal Shell • Exit 0 | ${TICK_EMOJI}`,
      `-# \`${cmd.slice(0, 120)}\` · \`${elapsedMs}ms\``,
      combined,
      { lang: 'bash', filename: `ezal-sh-${Date.now()}.txt` }
    );
  } catch (err) {
    const elapsedMs = Date.now() - startedAt;
    const combined = [err?.stdout?.trim(), err?.stderr?.trim(), err?.message].filter(Boolean).join('\n\n');
    auditOwnerAction(message, 'sh', `FAILED: ${cmd.slice(0, 120)}`, false);
    return replyClippedCodeOrFile(
      message,
      `Ezal Shell • Exit ${err?.code ?? 1} | ${WRONG_EMOJI}`,
      `-# \`${cmd.slice(0, 120)}\` · \`${elapsedMs}ms\``,
      combined,
      { lang: 'bash', filename: `ezal-sh-err-${Date.now()}.txt`, variant: 'danger' }
    );
  }
}

export async function handleEzalGit(message, args = []) {
  const sub = String(args[0] || 'status').toLowerCase();
  const runGit = async (gitCmd) => {
    const res = await execPromise(gitCmd, { cwd: process.cwd(), timeout: 15_000, maxBuffer: 1024 * 1024 });
    return `${res.stdout || ''}${res.stderr ? `\n${res.stderr}` : ''}`.trim();
  };

  try {
    if (sub === 'pull' || sub === 'sync') {
      const remote = (args[1] && /^[a-z0-9_-]+$/i.test(args[1])) ? args[1] : 'origin';
      const branch = (args[2] && /^[a-z0-9._/-]+$/i.test(args[2])) ? args[2] : 'main';
      const out = await runGit(`git pull ${remote} ${branch} --ff-only`);
      const head = await runGit('git log -1 --oneline');
      auditOwnerAction(message, 'git_pull', `${remote}/${branch} -> ${head}`, true);
      return replyClippedCodeOrFile(
        message,
        `Ezal Git • Pull (${remote}/${branch}) | ${TICK_EMOJI}`,
        `> ${BULLET_EMOJI} **HEAD:** \`${head}\``,
        out || 'Already up to date.',
        { lang: 'bash', filename: `git-pull-${Date.now()}.txt` }
      );
    }

    if (sub === 'diff') {
      const stat = await runGit('git diff --stat').catch(() => '');
      const fullDiff = await runGit('git diff').catch(() => '');
      return replyClippedCodeOrFile(
        message,
        `Ezal Git • Working Diff | ${UPTIME_EMOJI}`,
        `-# \`git diff --stat\` & patch preview`,
        fullDiff ? `${stat}\n\n${fullDiff}` : 'Working tree matches HEAD cleanly (no unstaged diff).',
        { lang: 'diff', filename: `git-diff-${Date.now()}.diff` }
      );
    }

    if (sub === 'log' || sub === 'commits') {
      const limit = Math.max(1, Math.min(30, Number(args[1]) || 12));
      const logOut = await runGit(`git log -n ${limit} --oneline --decorate`);
      return replyClippedCodeOrFile(
        message,
        `Ezal Git • Recent Commits (${limit}) | ${UPTIME_EMOJI}`,
        `-# Latest repository commits on current branch`,
        logOut,
        { lang: 'text', filename: `git-log-${Date.now()}.txt` }
      );
    }

    const [branch, head, statusShort, remotes, aheadBehind] = await Promise.all([
      runGit('git rev-parse --abbrev-ref HEAD').catch(() => 'unknown'),
      runGit('git log -1 --pretty=format:"%h %s (%cr)"').catch(() => 'unknown'),
      runGit('git status --short').catch(() => ''),
      runGit('git remote -v').catch(() => ''),
      runGit('git rev-list --left-right --count HEAD...origin/main').catch(() => '')
    ]);

    const body =
      `> ${BULLET_EMOJI} **Branch:** \`${branch}\`${aheadBehind ? ` · **Ahead/Behind:** \`${aheadBehind.replace(/\s+/g, ' / ')}\`` : ''}\n` +
      `> ${BULLET_EMOJI} **HEAD:** ${head}\n` +
      `> ${BULLET_EMOJI} **Remotes:** \`${remotes.split('\n').filter(Boolean).map(l => l.split(/\s+/)[0]).filter((v, i, a) => a.indexOf(v) === i).join(', ') || 'none'}\`\n` +
      `> ${BULLET_EMOJI} **Subcommands:** \`ezal git status\`, \`diff\`, \`log [n]\`, \`pull [remote] [branch]\`\n` +
      `\`\`\`text\n${statusShort || 'Clean working tree'}\n\`\`\``;
    return message.reply(cv2.info(`Ezal Git • Repository Status | ${TICK_EMOJI}`, body));
  } catch (err) {
    return message.reply(cv2.danger(`Ezal Git Error | ${WRONG_EMOJI}`, `\`${maskSecrets(err?.message || err)}\``));
  }
}

// =========================================================================
// 2. LIVE MODULE HOT-RELOAD & SLASH SYNC
// =========================================================================

export async function handleEzalReload(message, args = []) {
  const target = args[0] || '';
  if (!target) {
    return message.reply(cv2.warn(
      `Reload Target Required | ${WARN_EMOJI}`,
      `Usage: \`ezal reload <commandName|filename.js|all>\``
    ));
  }

  try {
    const { reloadCommandModule } = await import('../commands/loader.js');
    const res = await reloadCommandModule(target);
    auditOwnerAction(message, 'reload', `${target} -> ${res.updatedCommands?.length || 0} cmds`, res.ok);

    if (!res.ok) {
      const failLines = (res.failedFiles || []).map(f => `> ${BULLET_EMOJI} \`${f.file}\`: \`${f.error}\``).join('\n');
      return message.reply(cv2.danger(
        `Hot-Reload Error | ${WRONG_EMOJI}`,
        `${res.error || 'One or more modules failed to reload:'}\n${failLines}`
      ));
    }

    return message.reply(cv2.success(
      `Module Hot-Reload Complete | ${TICK_EMOJI}`,
      `> ${BULLET_EMOJI} **Reloaded File(s):** \`${res.reloadedFiles.length}\` (\`${res.reloadedFiles.slice(0, 8).join('`, `')}${res.reloadedFiles.length > 8 ? '...' : ''}\`)\n` +
      `> ${BULLET_EMOJI} **Commands Swapped In-Place:** \`${res.updatedCommands.length}\` (\`${res.updatedCommands.slice(0, 12).join('`, `')}${res.updatedCommands.length > 12 ? '...' : ''}\`)`
    ));
  } catch (err) {
    auditOwnerAction(message, 'reload', `ERROR ${target}: ${err?.message}`, false);
    return message.reply(cv2.danger(`Hot-Reload Failed | ${WRONG_EMOJI}`, `\`${err?.message || err}\``));
  }
}

export async function handleEzalSyncSlash(message, args = []) {
  const mode = String(args[0] || 'sync').toLowerCase();
  const { buildGlobalSlashPayload, syncGlobalSlashCommands } = await import('../events/ready.js');

  if (mode === 'list' || mode === 'preview') {
    const payload = buildGlobalSlashPayload();
    const names = payload.map(c => c.name);
    return replyClippedCodeOrFile(
      message,
      `Ezal Slash Registry (${payload.length}/100) | ${UPTIME_EMOJI}`,
      `-# Eligible global slash commands prepared by \`buildGlobalSlashPayload()\``,
      names.join(', '),
      { lang: 'text', filename: `slash-commands-${Date.now()}.txt` }
    );
  }

  const force = mode === 'force' || args.includes('force');
  const guildArg = args.find(a => /^\d{17,20}$/.test(String(a || '')));
  const guildId = mode === 'guild' || guildArg ? guildArg : null;

  const statusMsg = await message.reply(cv2.info(`Syncing Slash Commands | ${UPTIME_EMOJI}`, 'Dispatching application command manifest to Discord REST...'));
  try {
    const res = await syncGlobalSlashCommands(message.client, { force: force || !guildId, guildId });
    auditOwnerAction(message, 'syncslash', `${res.scope} (${res.count} cmds)`, true);
    return cv2.edit(statusMsg, cv2.success(
      `Slash Commands Synchronized | ${TICK_EMOJI}`,
      `> ${BULLET_EMOJI} **Scope:** \`${res.scope}\`\n` +
      `> ${BULLET_EMOJI} **Registered Commands:** \`${res.count}\`\n` +
      `> ${BULLET_EMOJI} **Manifest SHA256:** \`${res.hash.slice(0, 12)}\`${res.skipped ? ' (Hash matched)' : ''}`
    ));
  } catch (err) {
    auditOwnerAction(message, 'syncslash', `FAILED: ${err?.message}`, false);
    return cv2.edit(statusMsg, cv2.danger(`Slash Sync Error | ${WRONG_EMOJI}`, `\`${err?.message || err}\``));
  }
}

// =========================================================================
// 3. MAINTENANCE MODE, GLOBAL COMMAND KILL-SWITCH & COOLDOWNS
// =========================================================================

export async function handleEzalMaintenance(message, args = []) {
  const sub = String(args[0] || '').toLowerCase();
  if (!sub || sub === 'status') {
    const st = db.getMaintenanceState();
    return message.reply(cv2.info(
      `Global Maintenance Gate | ${st.enabled ? WARN_EMOJI : TICK_EMOJI}`,
      `> ${BULLET_EMOJI} **State:** \`${st.enabled ? 'ENABLED (Owners Bypass)' : 'ONLINE / NORMAL'}\`\n` +
      `> ${BULLET_EMOJI} **Reason:** \`${st.reason || 'None'}\`\n` +
      (st.enabledBy ? `> ${BULLET_EMOJI} **Set By:** ${formatUserLink(st.enabledBy, message.guild)} (<t:${Math.floor((st.enabledAt || Date.now()) / 1000)}:R>)\n` : '') +
      `-# Usage: \`ezal maintenance on [reason]\` or \`ezal maintenance off\``
    ));
  }

  const enable = ['on', 'enable', 'true', '1'].includes(sub);
  const disable = ['off', 'disable', 'false', '0'].includes(sub);
  if (!enable && !disable) {
    return message.reply(cv2.warn(`Invalid Option | ${WARN_EMOJI}`, 'Use `ezal maintenance on [reason]`, `ezal maintenance off`, or `ezal maintenance status`.'));
  }

  const reason = args.slice(1).join(' ').trim();
  const next = db.setMaintenanceState({
    enabled: enable,
    reason: enable ? (reason || 'Scheduled maintenance in progress.') : '',
    enabledBy: message.author.id
  });
  auditOwnerAction(message, 'maintenance', `${next.enabled ? 'ON' : 'OFF'} ${next.reason}`, true);

  return message.reply(cv2.success(
    `Maintenance Mode ${next.enabled ? 'Enabled' : 'Disabled'} | ${TICK_EMOJI}`,
    `> ${BULLET_EMOJI} **Global Command Gate:** \`${next.enabled ? 'LOCKED (Owners Only)' : 'OPEN'}\`\n` +
    (next.enabled ? `> ${BULLET_EMOJI} **Public Notice:** \`${next.reason}\`` : `> ${BULLET_EMOJI} All users can run commands normally again.`)
  ));
}

export async function handleEzalDisableCmd(message, action, args = []) {
  const mode = String(action || '').toLowerCase();
  if (mode === 'disablecat' || mode === 'catkill') {
    const cat = String(args[0] || '').toLowerCase().trim();
    if (!cat) {
      return message.reply(cv2.info(
        `Disabled Categories | ${UPTIME_EMOJI}`,
        `> ${BULLET_EMOJI} **Disabled:** \`${(db.cache.disabledCategories || []).join('`, `') || 'None'}\`\n-# Usage: \`ezal disablecat <category>\``
      ));
    }
    const res = db.toggleDisabledCategory(cat);
    auditOwnerAction(message, 'disablecat', `${cat} -> ${res.disabled ? 'DISABLED' : 'ENABLED'}`, true);
    return message.reply(cv2.success(
      `Category ${res.disabled ? 'Disabled' : 'Enabled'} | ${TICK_EMOJI}`,
      `> ${BULLET_EMOJI} Category \`${cat}\` is now \`${res.disabled ? 'DISABLED' : 'ENABLED'}\`.\n> ${BULLET_EMOJI} **Active List:** \`${res.list.join('`, `') || 'None'}\``
    ));
  }

  const sub = String(args[0] || '').toLowerCase().trim();
  if (!sub || sub === 'list') {
    const cmds = db.cache.disabledCommands || [];
    const cats = db.cache.disabledCategories || [];
    return message.reply(cv2.info(
      `Global Command Kill-Switch | ${cmds.length || cats.length ? WARN_EMOJI : TICK_EMOJI}`,
      `> ${BULLET_EMOJI} **Disabled Commands (${cmds.length}):** \`${cmds.join('`, `') || 'None'}\`\n` +
      `> ${BULLET_EMOJI} **Disabled Categories (${cats.length}):** \`${cats.join('`, `') || 'None'}\`\n` +
      `-# Usage: \`ezal disablecmd <cmd>\`, \`ezal enablecmd <cmd>\`, \`ezal disablecmd clear\`, \`ezal disablecat <category>\``
    ));
  }

  if (sub === 'clear' || sub === 'reset') {
    db.cache.disabledCommands = [];
    db.cache.disabledCategories = [];
    db.save();
    auditOwnerAction(message, 'disablecmd_clear', 'Cleared all disabled commands & categories', true);
    return message.reply(cv2.success(`Kill-Switch Cleared | ${TICK_EMOJI}`, 'Re-enabled all globally disabled commands and categories.'));
  }

  if (['ezal', 'ehelp', 'eexit'].includes(sub)) {
    return message.reply(cv2.danger(`Protected Command | ${WRONG_EMOJI}`, 'Owner runtime control commands (`ezal`, `ehelp`, `eexit`) cannot be disabled.'));
  }

  const forceState = mode === 'enablecmd' ? false : (mode === 'disablecmd' ? null : false);
  const res = db.toggleDisabledCommand(sub, forceState);
  auditOwnerAction(message, mode, `${sub} -> ${res.disabled ? 'DISABLED' : 'ENABLED'}`, true);
  return message.reply(cv2.success(
    `Command ${res.disabled ? 'Disabled' : 'Re-Enabled'} | ${TICK_EMOJI}`,
    `> ${BULLET_EMOJI} \`${sub}\` is now \`${res.disabled ? 'DISABLED (Owners Bypass)' : 'ENABLED'}\`.\n` +
    `> ${BULLET_EMOJI} **Disabled List:** \`${res.list.join('`, `') || 'None'}\``
  ));
}

export async function handleEzalCooldowns(message, args = []) {
  const { getRuntimeCooldownStats, clearRuntimeCooldowns } = await import('../events/messageCreate.js');
  const { getAiRuntimeStatus, clearAiBackoffs } = await import('./ai.js');
  const shouldClear = ['clear', 'reset', 'flush'].includes(String(args[0] || '').toLowerCase());

  if (shouldClear) {
    const clearedMsg = clearRuntimeCooldowns(message.client);
    const clearedAi = clearAiBackoffs();
    auditOwnerAction(message, 'cooldowns_clear', `Cleared ${clearedMsg} msg/JTC + ${clearedAi} AI backoff entries`, true);
    return message.reply(cv2.success(
      `Runtime Cooldowns Flushed | ${TICK_EMOJI}`,
      `> ${BULLET_EMOJI} **Message/Spam/Ban/JTC Maps Cleared:** \`${clearedMsg}\`\n` +
      `> ${BULLET_EMOJI} **AI Provider Backoff & Cache Cleared:** \`${clearedAi}\``
    ));
  }

  const msgStats = getRuntimeCooldownStats(message.client);
  const aiStats = getAiRuntimeStatus();
  return message.reply(cv2.info(
    `Runtime Cooldown & Backoff Registry | ${UPTIME_EMOJI}`,
    `> ${BULLET_EMOJI} **Spam Windows / Active Cooldowns:** \`${msgStats.spamCache}\` / \`${msgStats.spamCooldown}\`\n` +
    `> ${BULLET_EMOJI} **Mass-Mention / MasterPing / GlobalBan:** \`${msgStats.massMentionCache}\` / \`${msgStats.masterPingCooldowns}\` / \`${msgStats.globalBanCooldowns}\`\n` +
    `> ${BULLET_EMOJI} **JTC Creation Cooldowns:** \`${msgStats.jtcCreationCooldowns}\`\n` +
    `> ${BULLET_EMOJI} **AI Cooldowns (OpenAI / Gemini / AccountBlocks):** \`${aiStats.openaiCooldowns.length}\` / \`${aiStats.geminiCooldowns.length}\` / \`${aiStats.accountBlocks}\`\n` +
    `-# Run \`ezal cooldowns clear\` to flush all active cooldown locks.`
  ));
}

// =========================================================================
// 4. PTERODACTYL POWER, BACKUPS & STARTUP RUNTIME
// =========================================================================

export async function handleEzalPteroControl(message, args = []) {
  const sub = String(args[0] || '').toLowerCase();

  if (['start', 'restart', 'stop', 'kill'].includes(sub) || (sub === 'power' && args[1])) {
    const signal = sub === 'power' ? String(args[1] || '').toLowerCase() : sub;
    if (['stop', 'kill', 'restart'].includes(signal)) {
      if (db.needsSave || db.saveTimeout) db.flushSync();
      statsDB.checkpoint?.();
      const { flushMongoSyncNow } = await import('./mongoSync.js').catch(() => ({}));
      if (typeof flushMongoSyncNow === 'function') {
        await flushMongoSyncNow(db, null, `Ezal Ptero Power (${signal})`, 3500).catch(() => null);
      }
    }

    const res = await sendPteroPowerAction(signal);
    auditOwnerAction(message, 'ptero_power', `${signal} -> ${res.ok ? 'OK' : res.error}`, res.ok);
    if (!res.ok) {
      return message.reply(cv2.danger(`Pterodactyl Power Error | ${WRONG_EMOJI}`, `\`${res.error}\``));
    }
    return message.reply(cv2.success(
      `Pterodactyl Power Signal Sent | ${TICK_EMOJI}`,
      `> ${BULLET_EMOJI} Dispatched power signal \`${signal.toUpperCase()}\` cleanly after flushing SQLite + MongoDB.`
    ));
  }

  if (sub === 'backups' || sub === 'backuplist') {
    const res = await fetchPteroBackups();
    if (!res.ok) {
      return message.reply(cv2.danger(`Pterodactyl Backups Error | ${WRONG_EMOJI}`, `\`${res.error}\``));
    }
    const lines = res.backups.slice(0, 12).map((b) =>
      `> ${BULLET_EMOJI} \`${b.uuid.slice(0, 8)}\` · **${b.name}** · \`${formatBytes(b.bytes)}\` · ${b.isSuccessful ? TICK_EMOJI : WARN_EMOJI}${b.isLocked ? ' (Locked)' : ''}`
    ).join('\n') || `> ${BULLET_EMOJI} No panel backups exist on this container yet.`;
    return message.reply(cv2.info(`Pterodactyl Panel Backups (${res.backups.length}) | ${TICK_EMOJI}`, lines));
  }

  if (sub === 'backup' || sub === 'newbackup') {
    const bName = args.slice(1).join(' ').trim() || `ezal-backup-${new Date().toISOString().slice(0, 16)}`;
    const res = await createPteroBackup(bName);
    auditOwnerAction(message, 'ptero_backup', bName, res.ok);
    if (!res.ok) {
      return message.reply(cv2.danger(`Pterodactyl Backup Failed | ${WRONG_EMOJI}`, `\`${res.error}\``));
    }
    return message.reply(cv2.success(
      `Pterodactyl Backup Triggered | ${TICK_EMOJI}`,
      `> ${BULLET_EMOJI} **Name:** \`${res.backup.name}\`\n> ${BULLET_EMOJI} **UUID:** \`${res.backup.uuid}\``
    ));
  }

  if (sub === 'startup' || sub === 'egg' || sub === 'vars') {
    const res = await fetchPteroStartup();
    if (!res.ok) {
      return message.reply(cv2.danger(`Pterodactyl Startup Error | ${WRONG_EMOJI}`, `\`${res.error}\``));
    }
    const varLines = res.variables.slice(0, 15).map((v) =>
      `> ${BULLET_EMOJI} \`${v.envVariable}\`: \`${String(v.value || 'Empty').slice(0, 60)}\``
    ).join('\n') || `> ${BULLET_EMOJI} No startup variables reported.`;
    return message.reply(cv2.info(
      `Pterodactyl Startup & Variables | ${UPTIME_EMOJI}`,
      `> ${BULLET_EMOJI} **Startup Command:** \`${res.startupCommand.slice(0, 220) || 'N/A'}\`\n\n${varLines}`
    ));
  }

  return message.reply(cv2.warn(
    `Pterodactyl Subcommand Guide | ${WARN_EMOJI}`,
    `\`ezal ptero\` (live panel telemetry), \`ezal ptero start|restart|stop|kill\`, \`ezal ptero backups\`, \`ezal ptero backup [name]\`, \`ezal ptero startup\``
  ));
}

// =========================================================================
// 5. SQLITE (stats.db) & JSON DB RUNTIME CONSOLE
// =========================================================================

export async function handleEzalSql(message, args = []) {
  const sqlite = statsDB.getDatabaseInstance?.();
  if (!sqlite) {
    return message.reply(cv2.danger(`SQLite Unavailable | ${WRONG_EMOJI}`, 'stats.db handle is not open right now.'));
  }

  const allowWrite = args.includes('--write');
  const cleanArgs = args.filter(a => a !== '--write');
  const query = cleanArgs.join(' ').trim();

  try {
    if (!query || query.toLowerCase() === 'tables') {
      const tables = sqlite.prepare("SELECT name, type FROM sqlite_master WHERE type IN ('table','index') ORDER BY type, name").all();
      const summaryLines = tables.map((t) => {
        if (t.type !== 'table') return `• [idx] ${t.name}`;
        try {
          const c = sqlite.prepare(`SELECT COUNT(*) AS cnt FROM "${t.name.replace(/"/g, '""')}"`).get();
          return `• [tbl] ${t.name} (${c?.cnt ?? 0} rows)`;
        } catch {
          return `• [tbl] ${t.name}`;
        }
      });
      return replyClippedCodeOrFile(message, `Ezal SQL • stats.db Schema | ${TICK_EMOJI}`, '-# Tables & row counts in `data/stats.db`', summaryLines.join('\n'), { lang: 'text', filename: 'sqlite-tables.txt' });
    }

    if (query.toLowerCase().startsWith('schema ')) {
      const tbl = cleanArgs.slice(1).join(' ').replace(/[^a-zA-Z0-9_]/g, '');
      const cols = sqlite.prepare(`PRAGMA table_info("${tbl}")`).all();
      return replyClippedCodeOrFile(message, `Ezal SQL • Table Info (${tbl}) | ${TICK_EMOJI}`, `-# Columns & constraints`, JSON.stringify(cols, null, 2), { lang: 'json', filename: `schema-${tbl}.json` });
    }

    const firstToken = query.trim().split(/\s+/)[0].toUpperCase();
    const isReadOnly = ['SELECT', 'PRAGMA', 'EXPLAIN', 'WITH'].includes(firstToken);
    if (!isReadOnly && !allowWrite) {
      return message.reply(cv2.warn(
        `Write Confirmation Required | ${WARN_EMOJI}`,
        `Non-read statement \`${firstToken}\` blocked by default. Re-run with \`--write\` to execute mutations against \`stats.db\`.`
      ));
    }

    const stmt = sqlite.prepare(query);
    if (stmt.reader) {
      const rows = stmt.all();
      auditOwnerAction(message, 'sql_read', `${query.slice(0, 120)} (${rows.length} rows)`, true);
      return replyClippedCodeOrFile(
        message,
        `Ezal SQL • ${rows.length} Row(s) | ${TICK_EMOJI}`,
        `-# \`${query.slice(0, 110)}\``,
        JSON.stringify(rows.slice(0, 100), null, 2),
        { lang: 'json', filename: `sql-result-${Date.now()}.json` }
      );
    }

    const info = stmt.run();
    auditOwnerAction(message, 'sql_write', `${query.slice(0, 120)} (changes=${info.changes})`, true);
    return message.reply(cv2.success(
      `Ezal SQL Executed | ${TICK_EMOJI}`,
      `> ${BULLET_EMOJI} **Changes:** \`${info.changes}\` · **LastRowId:** \`${info.lastInsertRowid}\``
    ));
  } catch (err) {
    return message.reply(cv2.danger(`SQLite Query Error | ${WRONG_EMOJI}`, `\`${err?.message || err}\``));
  }
}

export async function handleEzalDbRuntime(message, subAction, args = []) {
  if (subAction === 'dbpath') {
    const rawPath = String(args[0] || '').trim();
    if (!rawPath) {
      const topSummary = Object.entries(db.cache || {}).map(([k, v]) => {
        const sizeDesc = Array.isArray(v) ? `[Array(${v.length})]` : (v && typeof v === 'object' ? `{Object(${Object.keys(v).length})}` : String(v));
        return `${k}: ${sizeDesc}`;
      }).join('\n');
      return replyClippedCodeOrFile(message, `db.cache Root Keys | ${UPTIME_EMOJI}`, '-# Pass a dot path e.g. `ezal dbpath guilds.<id>`', topSummary, { lang: 'text', filename: 'db-keys.txt' });
    }

    let cursor = db.cache;
    for (const seg of rawPath.split('.').filter(Boolean)) {
      if (cursor && typeof cursor === 'object' && seg in cursor) {
        cursor = cursor[seg];
      } else {
        return message.reply(cv2.warn(`Path Not Found | ${WARN_EMOJI}`, `Segment \`${seg}\` does not exist in \`db.cache.${rawPath}\`.`));
      }
    }
    const serialized = typeof cursor === 'string' ? cursor : JSON.stringify(cursor, null, 2);
    return replyClippedCodeOrFile(message, `db.cache.${rawPath} | ${TICK_EMOJI}`, '-# Live JSON state inspection', serialized, { lang: 'json', filename: `dbpath-${Date.now()}.json` });
  }

  // dbprune [apply]
  const apply = ['apply', 'confirm', 'clean'].includes(String(args[0] || '').toLowerCase());
  const cachedGuildIds = Object.keys(db.cache.guilds || {});
  const orphanGuildIds = cachedGuildIds.filter(gid => !message.client.guilds.cache.has(gid));

  if (apply && orphanGuildIds.length > 0) {
    for (const gid of orphanGuildIds) {
      delete db.cache.guilds[gid];
    }
    db.save();
    auditOwnerAction(message, 'dbprune', `Pruned ${orphanGuildIds.length} orphan guild config(s)`, true);
    return message.reply(cv2.success(
      `Database Orphan Prune Applied | ${TICK_EMOJI}`,
      `> ${BULLET_EMOJI} Removed \`${orphanGuildIds.length}\` stale guild config(s) no longer present in gateway cache.\n` +
      `> ${BULLET_EMOJI} Rolling 100-snapshots in \`db.cache.serverSnapshots\` were preserved untouched.`
    ));
  }

  return message.reply(cv2.info(
    `Database Orphan Audit | ${orphanGuildIds.length ? WARN_EMOJI : TICK_EMOJI}`,
    `> ${BULLET_EMOJI} **Tracked Guild Configs:** \`${cachedGuildIds.length}\`\n` +
    `> ${BULLET_EMOJI} **Stale / Left Guild Configs:** \`${orphanGuildIds.length}\`\n` +
    (orphanGuildIds.length ? `> ${BULLET_EMOJI} **Sample IDs:** \`${orphanGuildIds.slice(0, 10).join('`, `')}\`\n-# Run \`ezal dbprune apply\` to purge stale configs (snapshots stay preserved).` : `> ${BULLET_EMOJI} Zero orphan guild configs detected.`)
  ));
}

// =========================================================================
// 6. ACTIVE SESSION INSPECTOR & FORCE-KILL
// =========================================================================

export async function handleEzalSessions(message, args = []) {
  const [vcdragMod, camMod, musicMod, sfxMod, rrMod, ezalMod] = await Promise.all([
    import('../commands/vcdrag.js').catch(() => null),
    import('../commands/cammode.js').catch(() => null),
    import('./musicManager.js').catch(() => null),
    import('./soundboardEngine.js').catch(() => null),
    import('../commands/rr.js').catch(() => null),
    import('../commands/ezal.js').catch(() => null)
  ]);

  const sub = String(args[0] || 'list').toLowerCase();
  if (sub === 'kill' || sub === 'stop') {
    const kind = String(args[1] || '').toLowerCase();
    const target = String(args[2] || '').trim();
    if (!kind || !target) {
      return message.reply(cv2.warn(`Missing Target | ${WARN_EMOJI}`, 'Usage: `ezal sessions kill <vcdrag|cammode|music|sfx|rr|ezal> <guildId|guildId:userId|userId>`'));
    }

    let ok = false;
    if (kind === 'vcdrag') {
      const [gid, uid] = target.includes(':') ? target.split(':') : [message.guild?.id, target];
      ok = Boolean(vcdragMod?.killActiveDragSession?.(gid, uid));
    } else if (kind === 'cammode') {
      if (target.includes(':')) {
        const [gid, uid] = target.split(':');
        camMod?.clearCamModeTimer?.(gid, uid);
        ok = true;
      } else {
        camMod?.clearCamModeTimersForChannel?.(target, null);
        ok = true;
      }
    } else if (kind === 'music') {
      ok = Boolean(await musicMod?.forceStopMusicQueue?.(target));
    } else if (kind === 'sfx' || kind === 'radio') {
      ok = Boolean(sfxMod?.stopVoicePlayback?.(target));
    } else if (kind === 'rr') {
      const [cid, uid] = target.split(':');
      ok = Boolean(rrMod?.clearRrSession?.(cid, uid));
    } else if (kind === 'ezal') {
      ok = Boolean(ezalMod?.activeEzalSessions?.delete?.(target));
    }

    auditOwnerAction(message, 'session_kill', `${kind} -> ${target} (${ok})`, ok);
    return message.reply(ok
      ? cv2.success(`Session Terminated | ${TICK_EMOJI}`, `Stopped \`${kind}\` session \`${target}\`.`)
      : cv2.warn(`Session Not Found | ${WARN_EMOJI}`, `No active \`${kind}\` session matched \`${target}\`.`));
  }

  const drags = vcdragMod?.listActiveDrags?.() || [];
  const cams = camMod?.listCamModeTimers?.() || [];
  const musics = musicMod?.listActiveMusicQueues?.() || [];
  const sfxEntries = Array.from(sfxMod?.activeVoiceSessions?.keys?.() || []);
  const rrs = rrMod?.listActiveRrSessions?.() || [];
  const ezalUsers = Array.from(ezalMod?.activeEzalSessions || []);

  const fmtGuild = (gid) => {
    const g = message.client.guilds.cache.get(gid);
    return g ? `${g.name} (\`${gid}\`)` : `\`${gid}\``;
  };

  const fields = [
    {
      name: `VCDrag Loops (${drags.length})`,
      value: drags.slice(0, 6).map(d => `> ${BULLET_EMOJI} ${fmtGuild(d.guildId)} · \`${d.guildId}:${d.userId}\` (${d.source})`).join('\n') || `> ${BULLET_EMOJI} None`
    },
    {
      name: `CamMode Timers (${cams.length}) · Music (${musics.length}) · Radio/SFX (${sfxEntries.length})`,
      value: [
        ...cams.slice(0, 4).map(c => `> ${BULLET_EMOJI} [Cam] \`${c.guildId}:${c.userId}\` VC \`${c.channelId}\``),
        ...musics.slice(0, 4).map(m => `> ${BULLET_EMOJI} [Music] ${fmtGuild(m.guildId)} · \`${m.currentTitle?.slice(0, 32) || 'Idle'}\` (${m.queuedCount}q)`),
        ...sfxEntries.slice(0, 4).map(gid => `> ${BULLET_EMOJI} [SFX/Radio] ${fmtGuild(gid)}`)
      ].join('\n') || `> ${BULLET_EMOJI} None`
    },
    {
      name: `Interactive Wizards (${rrs.length}) · Active Ezal Sessions (${ezalUsers.length})`,
      value: [
        ...rrs.slice(0, 4).map(r => `> ${BULLET_EMOJI} [RR] \`${r.channelId}:${r.userId}\``),
        ...ezalUsers.slice(0, 6).map(uid => `> ${BULLET_EMOJI} [Ezal] ${formatUserLink(uid, message.guild)} (\`${uid}\`)`)
      ].join('\n') || `> ${BULLET_EMOJI} None`
    }
  ];

  return message.reply(cv2.info(
    `Ezal Runtime • Active Session Registry | ${UPTIME_EMOJI}`,
    `-# Kill any stuck runtime session live via \`ezal sessions kill <vcdrag|cammode|music|sfx|rr|ezal> <id>\`.`,
    fields
  ));
}

// =========================================================================
// 7. AI ENGINE RUNTIME CONTROL
// =========================================================================

export async function handleEzalAiRuntime(message, args = []) {
  const { getAiRuntimeStatus, setAiRuntimeOverride, clearAiBackoffs, clearAllAiChannelMemory } = await import('./ai.js');
  const sub = String(args[0] || 'status').toLowerCase();
  const val = args.slice(1).join(' ').trim();

  if (sub === 'provider' && val) {
    const clean = val.toLowerCase();
    if (!['auto', 'default', 'reset', 'openai', 'gemini', 'openrouter'].includes(clean)) {
      return message.reply(cv2.warn(`Invalid Provider | ${WARN_EMOJI}`, 'Use `auto`, `openai`, `gemini`, or `openrouter`.'));
    }
    const st = setAiRuntimeOverride({ provider: clean });
    auditOwnerAction(message, 'ai_provider', st.providerOverride, true);
    return message.reply(cv2.success(`AI Provider Updated | ${TICK_EMOJI}`, `> ${BULLET_EMOJI} Primary AI Routing: \`${st.providerOverride}\``));
  }

  if ((sub === 'model' || sub === 'openai-model') && val) {
    const st = setAiRuntimeOverride({ openaiModel: val });
    auditOwnerAction(message, 'ai_model', `OpenAI -> ${st.openaiModel}`, true);
    return message.reply(cv2.success(`OpenAI Model Updated | ${TICK_EMOJI}`, `> ${BULLET_EMOJI} Active OpenAI Model: \`${st.openaiModel}\``));
  }

  if (sub === 'gemini-model' && val) {
    const st = setAiRuntimeOverride({ geminiModel: val });
    auditOwnerAction(message, 'ai_gemini_model', `Gemini -> ${st.geminiModel}`, true);
    return message.reply(cv2.success(`Gemini Model Updated | ${TICK_EMOJI}`, `> ${BULLET_EMOJI} Active Gemini Model: \`${st.geminiModel}\``));
  }

  if (sub === 'clearbackoff' || sub === 'unblock') {
    const count = clearAiBackoffs();
    auditOwnerAction(message, 'ai_clearbackoff', `Cleared ${count} entries`, true);
    return message.reply(cv2.success(`AI Backoffs & Cache Cleared | ${TICK_EMOJI}`, `> ${BULLET_EMOJI} Purged \`${count}\` cooldown/block/cache entries.`));
  }

  if (sub === 'clearmem' || sub === 'clearhistory') {
    const count = clearAllAiChannelMemory();
    auditOwnerAction(message, 'ai_clearmem', `Cleared ${count} channels`, true);
    return message.reply(cv2.success(`AI Memory Cleared | ${TICK_EMOJI}`, `> ${BULLET_EMOJI} Cleared short-term conversation memory across \`${count}\` channel(s).`));
  }

  const st = getAiRuntimeStatus();
  const cdText = [
    ...st.openaiCooldowns.map(c => `OpenAI \`${c.id}\` (${c.remainingSec}s)`),
    ...st.geminiCooldowns.map(c => `Gemini \`${c.id}\` (${c.remainingSec}s)`)
  ].join(', ') || 'None';

  return message.reply(cv2.info(
    `Ezal Runtime • AI Provider Matrix | ${TICK_EMOJI}`,
    `> ${BULLET_EMOJI} **Routing Override:** \`${st.providerOverride}\`\n` +
    `> ${BULLET_EMOJI} **OpenAI:** ${st.openaiConfigured ? TICK_EMOJI : WRONG_EMOJI} \`${st.openaiModel}\`\n` +
    `> ${BULLET_EMOJI} **Gemini:** ${st.geminiConfigured ? TICK_EMOJI : WRONG_EMOJI} \`${st.geminiModel}\`\n` +
    `> ${BULLET_EMOJI} **OpenRouter:** ${st.openRouterConfigured ? TICK_EMOJI : WARN_EMOJI} \`${st.openRouterModel}\`\n` +
    `> ${BULLET_EMOJI} **Active Cooldowns:** ${cdText} · **Account Blocks:** \`${st.accountBlocks}\`\n` +
    `> ${BULLET_EMOJI} **Response Cache / Channel Memory:** \`${st.responseCacheSize}\` / \`${st.channelMemoryCount} ch\`\n` +
    `-# Subcommands: \`ezal ai provider <auto|openai|gemini|openrouter>\`, \`model <id>\`, \`gemini-model <id>\`, \`clearbackoff\`, \`clearmem\``
  ));
}

// =========================================================================
// 8. GATEWAY, RATE-LIMITS & COMMAND PROFILER PANELS
// =========================================================================

export function buildEzalGatewayPayload(client) {
  const diag = getGatewayDiagnostics(client);
  const shardLines = diag.shards.map(s =>
    `> ${BULLET_EMOJI} **Shard #${s.id}:** \`${s.status}\` · Ping \`${s.ping}ms\` · Seq \`${s.sequence}\``
  ).join('\n') || `> ${BULLET_EMOJI} WS Ping \`${diag.wsPing}ms\``;

  const rlLines = diag.recentRateLimits.slice(-5).reverse().map(r =>
    `> ${BULLET_EMOJI} \`${r.method} ${r.route}\` · Reset \`${r.timeToResetMs}ms\`${r.global ? ' **(GLOBAL)**' : ''}`
  ).join('\n') || `> ${BULLET_EMOJI} Zero REST 429 rate-limit buckets hit in this runtime.`;

  const faultLines = diag.recentFaults.slice(-4).reverse().map(f =>
    `> ${BULLET_EMOJI} \`[${f.kind}]\` ${f.detail.slice(0, 120)}`
  ).join('\n') || `> ${BULLET_EMOJI} Zero uncaught errors or warnings recorded.`;

  return cv2.info(
    `Ezal Runtime • Gateway, Shards & Rate Limits | ${diag.rateLimitGlobal > 0 || diag.uncaughtExceptions > 0 ? WARN_EMOJI : TICK_EMOJI}`,
    `-# Real-time Discord WebSocket shard state, REST 429 bucket hits, and Node fault counters.`,
    [
      { name: 'Gateway & Shard Health', value: `${shardLines}\n> ${BULLET_EMOJI} **Resumes / Reconnects / Disconnects:** \`${diag.shardResumes}\` / \`${diag.shardReconnecting}\` / \`${diag.shardDisconnects}\`` },
      { name: `REST 429 Rate Limits (${diag.rateLimitTotal} total · ${diag.rateLimitGlobal} global)`, value: rlLines },
      { name: `Process Faults (Rejections ${diag.unhandledRejections} · Uncaught ${diag.uncaughtExceptions} · Warn ${diag.processWarnings})`, value: faultLines }
    ]
  );
}

export async function buildEzalTopCmdsPayload() {
  const { getCommandUsageStats } = await import('./liveOpsMonitor.js');
  const stats = getCommandUsageStats(15);

  const topLines = stats.top.slice(0, 12).map((c, idx) =>
    `> ${BULLET_EMOJI} **#${idx + 1}** \`${c.name}\` — \`${c.count}\` calls · Avg \`${c.avgMs}ms\` · Max \`${c.maxMs}ms\`${c.errors ? ` · Err \`${c.errors}\`` : ''}`
  ).join('\n') || `> ${BULLET_EMOJI} No command executions tracked yet in this uptime.`;

  const slowLines = stats.slowest.slice(0, 6).map(c =>
    `> ${BULLET_EMOJI} \`${c.name}\` — Peak \`${c.maxMs}ms\` (Avg \`${c.avgMs}ms\`, ${c.count} runs)`
  ).join('\n') || `> ${BULLET_EMOJI} No latency samples yet.`;

  return cv2.info(
    `Ezal Runtime • Command Profiler | ${UPTIME_EMOJI}`,
    `-# **Total:** \`${stats.totalCommandsCount}\` (\`${stats.prefixCommandsCount}\` prefix / \`${stats.slashCommandsCount}\` slash) · **Errors:** \`${stats.commandErrorsCount}\` · **5m Velocity:** \`${stats.recentVelocity5m}\``,
    [
      { name: 'Most Used Commands', value: topLines },
      { name: 'Slowest Peak Latencies', value: slowLines }
    ]
  );
}

// =========================================================================
// 9. PRESENCE OVERRIDE, CROSS-GUILD USER FORENSICS & GUILD LEAVE
// =========================================================================

export async function handleEzalPresence(message, args = []) {
  const { setRuntimePresenceOverride, clearRuntimePresenceOverride, getRuntimePresenceState } = await import('../events/ready.js');
  const first = String(args[0] || '').toLowerCase();

  if (!first || first === 'status') {
    const cur = getRuntimePresenceState();
    return message.reply(cv2.info(
      `Bot Presence Controller | ${UPTIME_EMOJI}`,
      cur
        ? `> ${BULLET_EMOJI} **Mode:** \`MANUAL OVERRIDE\`\n> ${BULLET_EMOJI} **Status:** \`${cur.status}\`\n> ${BULLET_EMOJI} **Text:** \`${cur.text || '(cleared)'}\``
        : `> ${BULLET_EMOJI} **Mode:** \`AUTO-ROTATING (35s)\`\n-# Usage: \`ezal presence <online|idle|dnd|invisible> <text...>\`, \`ezal presence <text...>\`, or \`ezal presence reset\``
    ));
  }

  if (['reset', 'auto', 'clear'].includes(first)) {
    clearRuntimePresenceOverride(message.client);
    auditOwnerAction(message, 'presence_reset', 'Restored auto rotation', true);
    return message.reply(cv2.success(`Presence Rotation Restored | ${TICK_EMOJI}`, 'Resumed automatic 35-second presence status rotation.'));
  }

  const validStatuses = ['online', 'idle', 'dnd', 'invisible'];
  const status = validStatuses.includes(first) ? first : 'online';
  const text = (validStatuses.includes(first) ? args.slice(1) : args).join(' ').trim();
  const next = await setRuntimePresenceOverride(message.client, { status, text, activityType: ActivityType.Custom });
  auditOwnerAction(message, 'presence_set', `${next.status}: ${next.text}`, true);

  return message.reply(cv2.success(
    `Presence Override Active | ${TICK_EMOJI}`,
    `> ${BULLET_EMOJI} **Status:** \`${next.status}\`\n> ${BULLET_EMOJI} **Custom Text:** \`${next.text || '(none)'}\`\n-# Auto-rotation is paused until \`ezal presence reset\`.`
  ));
}

export async function handleEzalUserLookup(message, args = []) {
  const raw = String(args[0] || '').replace(/[<@!>]/g, '').trim();
  if (!/^\d{17,20}$/.test(raw)) {
    return message.reply(cv2.warn(`Valid User ID Required | ${WARN_EMOJI}`, 'Usage: `ezal finduser <userId>`'));
  }

  const user = await message.client.users.fetch(raw).catch(() => null);
  const mutuals = [];
  for (const guild of message.client.guilds.cache.values()) {
    const m = guild.members.cache.get(raw) || await guild.members.fetch(raw).catch(() => null);
    if (m) {
      const tag = guild.ownerId === raw ? 'Server Owner' : (m.permissions.has('Administrator') ? 'Admin' : 'Member');
      mutuals.push(`> ${BULLET_EMOJI} **${guild.name}** (\`${guild.id}\`) · \`${tag}\` · \`${m.roles.cache.size - 1}\` roles`);
    }
  }

  const bl = db.isUserBotBlacklisted(raw);
  const np = Boolean(db.getNpUser(raw));
  return message.reply(cv2.info(
    `Cross-Guild User Forensics | ${TICK_EMOJI}`,
    `> ${BULLET_EMOJI} **User:** ${user ? `${formatUserLink(user, message.guild)} (\`${user.tag}\`)` : `\`${raw}\``}\n` +
    `> ${BULLET_EMOJI} **Global Blacklist / No-Prefix:** \`${bl ? 'BLACKLISTED' : 'Clean'}\` / \`${np ? 'NP Active' : 'No'}\`\n` +
    `> ${BULLET_EMOJI} **Mutual Servers (${mutuals.length}):**\n${mutuals.slice(0, 15).join('\n') || `> ${BULLET_EMOJI} None`}`
  ));
}

export async function handleEzalGuildControl(message, action, args = []) {
  const guildId = String(action === 'leave' ? (args[0] || '') : (args[0] || message.guild?.id || '')).trim();
  const sub = action === 'leave' ? 'leave' : String(args[1] || 'inspect').toLowerCase();
  const confirm = args.some(a => ['confirm', 'yes', '--confirm'].includes(String(a || '').toLowerCase()));

  if (!/^\d{17,20}$/.test(guildId)) {
    return message.reply(cv2.warn(`Guild ID Required | ${WARN_EMOJI}`, 'Usage: `ezal guild <guildId> [inspect|leave confirm]` or `ezal leave <guildId> confirm`'));
  }

  const guild = message.client.guilds.cache.get(guildId);
  if (!guild) {
    return message.reply(cv2.danger(`Guild Not Found | ${WRONG_EMOJI}`, `Athena is not currently in server \`${guildId}\`.`));
  }

  if (sub === 'leave') {
    if (!confirm) {
      return message.reply(cv2.warn(
        `Confirm Clean Leave | ${WARN_EMOJI}`,
        `Are you sure you want Athena to leave **${guild.name}** (\`${guild.id}\`, \`${guild.memberCount}\` members) without blacklisting it?\nRun \`ezal leave ${guild.id} confirm\` to execute.`
      ));
    }
    const name = guild.name;
    await guild.leave();
    auditOwnerAction(message, 'guild_leave', `${name} (${guildId})`, true);
    return message.reply(cv2.success(`Left Server Cleanly | ${TICK_EMOJI}`, `Departed **${name}** (\`${guildId}\`) cleanly. Not blacklisted; snapshots remain preserved.`));
  }

  const cfg = db.getGuildConfig(guild.id);
  const snaps = db.getSnapshots?.(guild.id) || [];
  return message.reply(cv2.info(
    `Guild Runtime Inspector | ${TICK_EMOJI}`,
    `> ${BULLET_EMOJI} **Name / ID:** **${guild.name}** (\`${guild.id}\`)\n` +
    `> ${BULLET_EMOJI} **Owner:** ${formatUserLink(guild.ownerId, guild)} (\`${guild.ownerId}\`)\n` +
    `> ${BULLET_EMOJI} **Members / Channels / Roles:** \`${guild.memberCount}\` / \`${guild.channels.cache.size}\` / \`${guild.roles.cache.size}\`\n` +
    `> ${BULLET_EMOJI} **Antinuke / Security / Prefix:** \`${cfg?.antinukeEnabled ? 'ON' : 'OFF'}\` / \`${cfg?.securityEnabled ? 'ON' : 'OFF'}\` / \`${cfg?.prefix || '!'}\`\n` +
    `> ${BULLET_EMOJI} **Rolling Snapshots Stored:** \`${snaps.length}/100\``
  ));
}

// =========================================================================
// 10. EZAL AUDIT LOG & FULL LOG FILE EXPORT
// =========================================================================

export function handleEzalAuditPanel(message, args = []) {
  const limit = Math.max(1, Math.min(40, Number(args[0]) || 15));
  const entries = db.getEzalAuditLog(limit);
  const lines = entries.map((e) =>
    `> ${e.ok ? TICK_EMOJI : WRONG_EMOJI} <t:${Math.floor(e.ts / 1000)}:R> · **${e.action}** · ${formatUserLink(e.userId, message.guild)} — \`${e.summary}\``
  ).join('\n') || `> ${BULLET_EMOJI} No Ezal owner runtime actions logged yet.`;

  return message.reply(cv2.info(
    `Ezal Owner Audit Trail (Last ${entries.length}) | ${UPTIME_EMOJI}`,
    lines
  ));
}

export async function handleEzalLogExport(message, args = []) {
  const isErr = args.some(a => String(a || '').toLowerCase() === 'errors');
  const filter = args.filter(a => !['export', 'file', 'download', 'errors'].includes(String(a || '').toLowerCase())).join(' ').trim() || null;
  const rawText = exportConsoleLogBuffer({ mode: isErr ? 'errors' : 'all', filter });

  if (!rawText) {
    return message.reply(cv2.warn(`No Logs Captured | ${WARN_EMOJI}`, 'No buffered console entries matched that filter in this session.'));
  }

  const fileName = `athena-${isErr ? 'errors' : 'console'}-${Date.now()}.txt`;
  const attachment = new AttachmentBuilder(Buffer.from(rawText, 'utf8'), { name: fileName });
  auditOwnerAction(message, 'logs_export', `${fileName} (${rawText.length} bytes)`, true);
  return message.reply({
    ...cv2.success(`Console Ring Export Ready | ${TICK_EMOJI}`, `> ${BULLET_EMOJI} Attached redacted buffer \`${fileName}\` (\`${formatBytes(rawText.length)}\`).`),
    files: [attachment]
  });
}

// =========================================================================
// 11. DYNAMIC BOT OWNER MANAGEMENT (PRIMARY BOT OWNER ONLY)
// =========================================================================

async function extractTargetOwnerId(message, rawToken) {
  const token = String(rawToken || '').trim();
  const match = token.match(/^(?:<@!?(\d{17,20})>|(\d{17,20}))$/);
  if (match) return match[1] || match[2];
  const mentioned = message.mentions?.users?.first?.();
  if (mentioned?.id) return mentioned.id;
  if (message.reference?.messageId && message.channel?.messages?.fetch) {
    const refMsg = await message.channel.messages.fetch(message.reference.messageId).catch(() => null);
    if (refMsg?.author?.id) return refMsg.author.id;
  }
  return null;
}

export async function handleEzalOwnerControl(message, action = 'owner', args = []) {
  const actLower = String(action || 'owner').toLowerCase();
  let sub = String(args[0] || '').toLowerCase();
  let rest = args.slice(1);

  if (actLower === 'addowner') {
    sub = 'add';
    rest = args;
  } else if (actLower === 'removeowner' || actLower === 'delowner') {
    sub = 'remove';
    rest = args;
  } else if (!sub || sub === 'status') {
    sub = 'list';
  } else if (/^(?:<@!?\d{17,20}>|\d{17,20})$/.test(args[0] || '')) {
    sub = 'list';
  }

  const isAdd = ['add', 'grant', 'give', 'set'].includes(sub);
  const isRemove = ['remove', 'rem', 'rm', 'del', 'delete', 'revoke'].includes(sub);
  const isClear = ['clear', 'reset', 'wipe'].includes(sub);

  if (isAdd || isRemove || isClear) {
    if (!isPrimaryBotOwnerId(message.author.id)) {
      auditOwnerAction(message, 'botowner_denied', `Unauthorized ${sub} attempt by ${message.author.id}`, false);
      return message.reply(cv2.danger(
        `Primary Owner Lock | ${WRONG_EMOJI}`,
        `> ${BULLET_EMOJI} **Restricted Authority:** Only the **Primary Bot Owner** (${formatUserLink(getPrimaryBotOwnerId(), message.guild)}) can add or remove global Bot Owners.`
      ));
    }

    if (isClear) {
      const currentDyn = db.getDynamicBotOwnerIds();
      let removed = 0;
      const ezalMod = await import('../commands/ezal.js').catch(() => null);
      for (const uid of currentDyn) {
        const r = db.removeDynamicBotOwner(uid);
        if (r.ok) {
          removed++;
          ezalMod?.activeEzalSessions?.delete?.(uid);
        }
      }
      const { syncBotOwnersToMongoNow } = await import('./mongoSync.js').catch(() => ({}));
      const cloudSynced = typeof syncBotOwnersToMongoNow === 'function'
        ? await syncBotOwnersToMongoNow(db).catch(() => false)
        : false;
      auditOwnerAction(message, 'botowner_clear', `Removed ${removed} dynamic bot owner(s) (cloud=${cloudSynced})`, true);
      return message.reply(cv2.success(
        `Dynamic Bot Owners Cleared | ${TICK_EMOJI}`,
        `> ${BULLET_EMOJI} Removed \`${removed}\` dynamically added Bot Owner(s). Static/Primary owners remain intact.\n` +
        `-# ${cloudSynced ? 'Persisted to local database & synced to MongoDB Cloud.' : 'Persisted to local database (MongoDB Cloud sync will retry automatically).'}`
      ));
    }

    const targetId = await extractTargetOwnerId(message, rest[0]);
    if (!targetId) {
      return message.reply(cv2.warn(
        `Target User Required | ${WARN_EMOJI}`,
        `Usage: \`ezal owner ${isAdd ? 'add <@user|userId> [note]' : 'remove <@user|userId>'}\``
      ));
    }

    const targetUser = await message.client.users.fetch(targetId).catch(() => null);
    const targetLink = formatUserLink(targetUser || targetId, message.guild);

    if (isAdd) {
      if (targetUser?.bot) {
        return message.reply(cv2.danger(`Invalid Target | ${WRONG_EMOJI}`, 'Discord bot accounts cannot be added as Bot Owners.'));
      }
      const note = rest.slice(1).join(' ').trim();
      const res = db.addDynamicBotOwner(targetId, message.author.id, note);
      if (!res.ok) {
        return message.reply(cv2.danger(`Add Bot Owner Failed | ${WRONG_EMOJI}`, `Invalid Discord user ID \`${targetId}\`.`));
      }

      const { syncBotOwnersToMongoNow } = await import('./mongoSync.js').catch(() => ({}));
      const cloudSynced = typeof syncBotOwnersToMongoNow === 'function'
        ? await syncBotOwnersToMongoNow(db).catch(() => false)
        : false;

      if (targetUser && !res.alreadyDynamic) {
        await targetUser.send(cv2.info(
          `Pure Bot Owner Clearance Granted | ${TICK_EMOJI}`,
          `You have been appointed as a **Global Bot Owner** on **${message.client.user?.username || 'Athena Prime'}** by ${formatUserLink(message.author, message.guild)}.\n\n` +
          `> ${BULLET_EMOJI} **Included Access:** Full \`ezal\`, \`enuke\`, global No-Prefix (\`!np\`), \`!fadmin\` / \`!remoteadmin\`, DM remote execution, Web Dashboard Root access, and live Server Join DMs.`
        )).catch(() => null);
      }

      auditOwnerAction(message, 'botowner_add', `${targetId}${note ? ` (${note})` : ''} (cloud=${cloudSynced})`, true);
      return message.reply(cv2.success(
        `Bot Owner Added | ${TICK_EMOJI}`,
        `> ${BULLET_EMOJI} **User:** ${targetLink} (\`${targetId}\`)\n` +
        `> ${BULLET_EMOJI} **Clearance Tier:** \`Pure Bot Owner (Global • Ezal • Enuke • NP • fadmin • Join DMs • Web Root)\`\n` +
        (note ? `> ${BULLET_EMOJI} **Note:** \`${note}\`\n` : '') +
        `-# ${cloudSynced ? 'Persisted to database & synced to MongoDB Cloud.' : 'Persisted to local database (MongoDB Cloud sync will retry automatically).'} Use \`ezal owner remove ${targetId}\` anytime to revoke.`
      ));
    }

    // isRemove
    const res = db.removeDynamicBotOwner(targetId);
    if (!res.ok) {
      const reasonMsg = res.reason === 'primary_protected'
        ? 'The Primary Bot Owner cannot be removed.'
        : res.reason === 'static_env_protected'
          ? `${targetLink} (\`${targetId}\`) is configured statically in \`.env\` / core config, not via the dynamic Bot Owner list.`
          : `${targetLink} (\`${targetId}\`) is not in the dynamic Bot Owner list.`;
      return message.reply(cv2.warn(`Cannot Remove Bot Owner | ${WARN_EMOJI}`, reasonMsg));
    }

    const ezalMod = await import('../commands/ezal.js').catch(() => null);
    ezalMod?.activeEzalSessions?.delete?.(targetId);
    const { syncBotOwnersToMongoNow } = await import('./mongoSync.js').catch(() => ({}));
    const cloudSynced = typeof syncBotOwnersToMongoNow === 'function'
      ? await syncBotOwnersToMongoNow(db).catch(() => false)
      : false;
    auditOwnerAction(message, 'botowner_remove', `${targetId} (cloud=${cloudSynced})`, true);
    return message.reply(cv2.success(
      `Bot Owner Removed | ${TICK_EMOJI}`,
      `Revoked pure Bot Owner clearance from ${targetLink} (\`${targetId}\`).\n> ${BULLET_EMOJI} Active Ezal sessions terminated; ${cloudSynced ? 'synced to MongoDB Cloud.' : 'saved locally (MongoDB sync queued).'}`
    ));
  }

  // List all Primary, Static, and Dynamic Bot Owners
  const primaryId = getPrimaryBotOwnerId();
  const staticIds = getStaticBotOwnerIds().filter(id => id !== primaryId);
  const dynamicEntries = db.getDynamicBotOwners();
  const effectiveAll = getBotOwnerIds();

  const staticLines = staticIds.length > 0
    ? staticIds.map(id => `> ${BULLET_EMOJI} ${formatUserLink(id, message.guild)} (\`${id}\`) · \`Static / Env\``).join('\n')
    : `> ${BULLET_EMOJI} None`;

  const dynLines = dynamicEntries.length > 0
    ? dynamicEntries.map(d =>
      `> ${BULLET_EMOJI} ${formatUserLink(d.userId, message.guild)} (\`${d.userId}\`) · Added ${d.addedAt ? `<t:${Math.floor(d.addedAt / 1000)}:R>` : 'Now'}${d.note ? ` · \`${d.note}\`` : ''}`
    ).join('\n')
    : `> ${BULLET_EMOJI} None added dynamically yet.`;

  return message.reply(cv2.info(
    `Pure Bot Owner Access Registry (${effectiveAll.length}) | ${TICK_EMOJI}`,
    `-# Only the **Primary Bot Owner** can add or remove dynamic global Bot Owners.\n\n` +
    `**Primary Supreme Owner (Can Add/Remove)**\n> ${TICK_EMOJI} ${formatUserLink(primaryId, message.guild)} (\`${primaryId}\`)\n\n` +
    `**Static / Core Owners (${staticIds.length})**\n${staticLines}\n\n` +
    `**Dynamic Bot Owners (${dynamicEntries.length})**\n${dynLines}\n\n` +
    `-# Commands: \`ezal owner add <@user|id> [note]\`, \`ezal owner remove <@user|id>\`, \`ezal owner clear\`, \`ezal owner list\``
  ));
}

// =========================================================================
// 12. GLOBAL TTS ACCESS LOCK & PER-USER GRANT CONTROL (PRIMARY BOT OWNER)
// =========================================================================

function parseExplicitUserToken(token) {
  const match = String(token || '').trim().match(/^(?:<@!?(\d{17,20})>|(\d{17,20}))$/);
  return match ? (match[1] || match[2]) : null;
}

export async function handleEzalTtsControl(message, action = 'tts', args = []) {
  const actLower = String(action || 'tts').toLowerCase();
  let sub = String(args[0] || '').toLowerCase();
  let rest = args.slice(1);

  if (actLower === 'ttslock' || actLower === 'ttsoff' || actLower === 'stoptts') {
    sub = 'stop';
    rest = args;
  } else if (actLower === 'ttsunlock' || actLower === 'ttson' || actLower === 'granttts') {
    sub = 'grant';
    rest = args;
  } else if (!sub || sub === 'info') {
    sub = 'status';
  }

  const isStop = ['stop', 'lock', 'off', 'disable', 'disabled', 'block', 'deny', 'halt', 'revoke', 'remove', 'rm'].includes(sub);
  const isGrant = ['grant', 'allow', 'unlock', 'on', 'enable', 'enabled', 'open', 'unblock', 'add'].includes(sub);
  const isClear = ['clear', 'reset', 'wipe'].includes(sub);

  if (isStop || isGrant || isClear) {
    if (!isPrimaryBotOwnerId(message.author.id)) {
      auditOwnerAction(message, 'tts_lock_denied', `Unauthorized ezal tts ${sub} attempt by ${message.author.id}`, false);
      return message.reply(cv2.danger(
        `Primary Owner Lock | ${WRONG_EMOJI}`,
        `> ${BULLET_EMOJI} **Restricted Authority:** Only the **Primary Bot Owner** (${formatUserLink(getPrimaryBotOwnerId(), message.guild)}) can stop or grant global TTS usage.`
      ));
    }

    const syncTts = async () => {
      const { syncTtsToMongoNow } = await import('./mongoSync.js').catch(() => ({}));
      return typeof syncTtsToMongoNow === 'function' ? await syncTtsToMongoNow(db).catch(() => false) : false;
    };

    if (isClear) {
      const { clearedAllowed, clearedBlocked, clearedGuilds } = db.clearTtsUserExceptions(message.author.id);
      const cloudSynced = await syncTts();
      auditOwnerAction(message, 'tts_exceptions_clear', `allowed=${clearedAllowed}, blocked=${clearedBlocked}, guilds=${clearedGuilds}`, true);
      return message.reply(cv2.success(
        `TTS Exceptions & Server Locks Cleared | ${TICK_EMOJI}`,
        `> ${BULLET_EMOJI} Cleared \`${clearedAllowed}\` granted exception(s), \`${clearedBlocked}\` blocked user override(s), and \`${clearedGuilds}\` locked server(s).\n` +
        `-# ${cloudSynced ? 'Synced to MongoDB Cloud.' : 'Saved locally (MongoDB sync queued).'}`
      ));
    }

    // Per-server lock/unlock: `ttslock server [guildId] [reason]` | `ttslock this` | `ttslock <guildId> [reason]`
    const firstToken = String(rest[0] || '').trim();
    const firstLower = firstToken.toLowerCase();
    const explicitlyServerKeyword = ['server', 'guild', 'this', 'here'].includes(firstLower);
    const idCandidate = explicitlyServerKeyword
      ? (/^\d{17,20}$/.test(String(rest[1] || '').trim()) ? String(rest[1]).trim() : message.guild?.id)
      : (/^\d{17,20}$/.test(firstToken) ? firstToken : null);

    let resolvedGuild = null;
    if (explicitlyServerKeyword && idCandidate) {
      resolvedGuild = message.client?.guilds?.cache?.get(idCandidate) ||
        (typeof message.client?.guilds?.fetch === 'function' ? await message.client.guilds.fetch(idCandidate).catch(() => null) : null) ||
        { id: idCandidate, name: `Server ${idCandidate}` };
    } else if (idCandidate) {
      resolvedGuild = message.client?.guilds?.cache?.get(idCandidate) || null;
      if (!resolvedGuild && typeof message.client?.guilds?.fetch === 'function') {
        const fetchedUser = await message.client.users?.fetch?.(idCandidate).catch(() => null);
        if (!fetchedUser) {
          resolvedGuild = await message.client.guilds.fetch(idCandidate).catch(() => null);
        }
      }
    }

    if (resolvedGuild) {
      const targetGuildId = resolvedGuild.id;
      const reasonStartIdx = explicitlyServerKeyword
        ? (/^\d{17,20}$/.test(String(rest[1] || '').trim()) ? 2 : 1)
        : 1;
      const srvReason = rest.slice(reasonStartIdx).join(' ').trim();

      if (isStop) {
        db.setTtsGuildLock(targetGuildId, true, message.author.id, srvReason, resolvedGuild.name || '');
        const { stopGuildTtsSessions } = await import('../commands/tts.js').catch(() => ({}));
        const haltedSessions = typeof stopGuildTtsSessions === 'function' ? stopGuildTtsSessions(targetGuildId) : 0;
        const cloudSynced = await syncTts();
        auditOwnerAction(message, 'tts_server_stop', `guild=${targetGuildId} halted=${haltedSessions}${srvReason ? ` reason=${srvReason}` : ''} (cloud=${cloudSynced})`, true);
        return message.reply(cv2.success(
          `TTS Locked For Server | ${TICK_EMOJI}`,
          `> ${BULLET_EMOJI} **Server:** **${resolvedGuild.name || targetGuildId}** (\`${targetGuildId}\`)\n` +
          `> ${BULLET_EMOJI} **Permitted:** ${formatUserLink(getPrimaryBotOwnerId(), message.guild)} (+ granted user exceptions)\n` +
          `> ${BULLET_EMOJI} **Active Sessions Halted:** \`${haltedSessions}\`\n` +
          (srvReason ? `> ${BULLET_EMOJI} **Reason:** \`${srvReason}\`\n` : '') +
          `-# ${cloudSynced ? 'Persisted to database & synced to MongoDB Cloud.' : 'Saved locally (MongoDB sync queued).'} Use \`!ttsunlock server ${targetGuildId}\` (or \`!ttsunlock server\`) to restore.`
        ));
      }

      db.setTtsGuildLock(targetGuildId, false, message.author.id, '', resolvedGuild.name || '');
      const cloudSynced = await syncTts();
      auditOwnerAction(message, 'tts_server_grant', `guild=${targetGuildId} (cloud=${cloudSynced})`, true);
      return message.reply(cv2.success(
        `TTS Unlocked For Server | ${TICK_EMOJI}`,
        `> ${BULLET_EMOJI} Restored TTS access for **${resolvedGuild.name || targetGuildId}** (\`${targetGuildId}\`).\n` +
        `-# ${cloudSynced ? 'Persisted to database & synced to MongoDB Cloud.' : 'Saved locally (MongoDB sync queued).'}`
      ));
    }

    if (explicitlyServerKeyword && !message.guild) {
      return message.reply(cv2.warn(`Server ID Required | ${WARN_EMOJI}`, 'In DMs, specify the server ID: `!ttslock server <guildId> [reason]`.'));
    }

    // Per-user grant/stop when args[0] is an explicit user mention/ID
    const explicitUserId = parseExplicitUserToken(rest[0]);
    if (explicitUserId) {
      const targetUser = await message.client.users.fetch(explicitUserId).catch(() => null);
      const targetLink = formatUserLink(targetUser || explicitUserId, message.guild);

      if (isStop) {
        const res = db.revokeTtsUserAccess(explicitUserId, message.author.id);
        if (!res.ok) {
          return message.reply(cv2.warn(`Cannot Restrict Primary Owner | ${WARN_EMOJI}`, 'You cannot block TTS access for the Primary Bot Owner.'));
        }
        const cloudSynced = await syncTts();
        auditOwnerAction(message, 'tts_user_stop', `${explicitUserId} (cloud=${cloudSynced})`, true);
        return message.reply(cv2.success(
          `TTS Blocked For User | ${TICK_EMOJI}`,
          `> ${BULLET_EMOJI} Revoked TTS access from ${targetLink} (\`${explicitUserId}\`).\n` +
          `-# ${cloudSynced ? 'Persisted to database & synced to MongoDB Cloud.' : 'Saved locally (MongoDB sync queued).'}`
        ));
      }

      const res = db.grantTtsUserAccess(explicitUserId, message.author.id);
      const cloudSynced = await syncTts();
      auditOwnerAction(message, 'tts_user_grant', `${explicitUserId} (cloud=${cloudSynced})`, true);
      return message.reply(cv2.success(
        `TTS Granted For User | ${TICK_EMOJI}`,
        `> ${BULLET_EMOJI} Granted TTS access to ${targetLink} (\`${explicitUserId}\`)${res.alreadyAllowed ? ' *(already granted)*' : ''}.\n` +
        `-# ${cloudSynced ? 'Persisted to database & synced to MongoDB Cloud.' : 'Saved locally (MongoDB sync queued).'}`
      ));
    }

    // Global Lock (everyone except Primary Bot Owner) vs Global Grant (everyone)
    if (isStop) {
      const reason = rest.join(' ').trim();
      db.setTtsGlobalLock(true, message.author.id, reason);
      const { stopAllActiveTtsSessions } = await import('../commands/tts.js').catch(() => ({}));
      const haltedSessions = typeof stopAllActiveTtsSessions === 'function' ? stopAllActiveTtsSessions() : 0;
      const cloudSynced = await syncTts();
      auditOwnerAction(message, 'tts_global_stop', `halted=${haltedSessions}${reason ? ` reason=${reason}` : ''} (cloud=${cloudSynced})`, true);
      const lock = db.getTtsAccessLock();
      return message.reply(cv2.success(
        `TTS Stopped Globally | ${TICK_EMOJI}`,
        `> ${BULLET_EMOJI} **Status:** \`LOCKED (Primary Owner Only)\`\n` +
        `> ${BULLET_EMOJI} **Permitted:** ${formatUserLink(getPrimaryBotOwnerId(), message.guild)}${lock.allowedUsers.length > 0 ? ` + \`${lock.allowedUsers.length}\` granted exception(s)` : ' (everyone else blocked)'}\n` +
        `> ${BULLET_EMOJI} **Active Sessions Halted:** \`${haltedSessions}\`\n` +
        (reason ? `> ${BULLET_EMOJI} **Reason:** \`${reason}\`\n` : '') +
        `-# ${cloudSynced ? 'Persisted to database & synced to MongoDB Cloud.' : 'Saved locally (MongoDB sync queued).'} Use \`ezal tts grant\` to restore TTS for everyone.`
      ));
    }

    // Global Grant (open to everyone again)
    db.setTtsGlobalLock(false, message.author.id, '');
    const cloudSynced = await syncTts();
    auditOwnerAction(message, 'tts_global_grant', `cloud=${cloudSynced}`, true);
    return message.reply(cv2.success(
      `TTS Granted Globally | ${TICK_EMOJI}`,
      `> ${BULLET_EMOJI} **Status:** \`OPEN (Everyone Permitted)\`\n` +
      `> ${BULLET_EMOJI} Global TTS restriction has been lifted — all eligible members may use \`!tts\`, \`/tts\`, and Auto-TTS again.\n` +
      `-# ${cloudSynced ? 'Persisted to database & synced to MongoDB Cloud.' : 'Saved locally (MongoDB sync queued).'}`
    ));
  }

  // Status display
  const lock = db.getTtsAccessLock();
  const primaryId = getPrimaryBotOwnerId();
  const lockedGuildEntries = Object.entries(lock.lockedGuilds || {});
  const lockedGuildLines = lockedGuildEntries.length > 0
    ? lockedGuildEntries.map(([gid, info]) => {
        const gObj = message.client?.guilds?.cache?.get(gid);
        const gLabel = gObj?.name || info?.guildName || 'Unknown Server';
        const reasonTag = info?.reason ? ` *(Reason: \`${info.reason}\`)*` : '';
        return `> ${BULLET_EMOJI} **${gLabel}** (\`${gid}\`)${reasonTag}`;
      }).join('\n')
    : `> ${BULLET_EMOJI} None`;
  const allowedLines = lock.allowedUsers.length > 0
    ? lock.allowedUsers.map((id) => `> ${BULLET_EMOJI} ${formatUserLink(id, message.guild)} (\`${id}\`)`).join('\n')
    : `> ${BULLET_EMOJI} None *(Primary Owner only when locked)*`;
  const blockedLines = lock.blockedUsers.length > 0
    ? lock.blockedUsers.map((id) => `> ${BULLET_EMOJI} ${formatUserLink(id, message.guild)} (\`${id}\`)`).join('\n')
    : `> ${BULLET_EMOJI} None`;

  const currentServerLocked = message.guild ? Boolean(lock.lockedGuilds?.[message.guild.id]) : false;

  return message.reply(cv2.info(
    `TTS Access Control Matrix | ${(lock.locked || currentServerLocked) ? WARN_EMOJI : TICK_EMOJI}`,
    `> ${BULLET_EMOJI} **Global State:** \`${lock.locked ? 'LOCKED (Stopped for Everyone Except Primary Owner)' : 'OPEN (Granted Globally)'}\`\n` +
    (message.guild ? `> ${BULLET_EMOJI} **This Server (${message.guild.name}):** \`${currentServerLocked ? 'LOCKED' : (lock.locked ? 'INHERITED GLOBAL LOCK' : 'OPEN')}\`\n` : '') +
    `> ${BULLET_EMOJI} **Exempt Authority:** ${formatUserLink(primaryId, message.guild)} (\`${primaryId}\`)\n` +
    (lock.updatedAt ? `> ${BULLET_EMOJI} **Last Changed:** <t:${Math.floor(lock.updatedAt / 1000)}:R>\n` : '') +
    (lock.reason ? `> ${BULLET_EMOJI} **Global Reason:** \`${lock.reason}\`\n` : '') +
    `\n**Locked Servers (${lockedGuildEntries.length})**\n${lockedGuildLines}\n\n` +
    `**Granted User Exceptions (${lock.allowedUsers.length})**\n${allowedLines}\n\n` +
    `**Explicitly Blocked Users (${lock.blockedUsers.length})**\n${blockedLines}\n\n` +
    `-# Commands: \`!ttslock server [guildId] [reason]\`, \`!ttsunlock server [guildId]\`, \`!ttslock [reason|@user]\`, \`!ttsunlock [@user]\`, \`ezal tts clear\``
  ));
}
