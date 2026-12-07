import { exec } from 'child_process';
import util from 'util';
import chalk from 'chalk';
import fs from 'fs';
import path from 'path';
import db from '../database.js';
import { flushMongoSyncNow } from './mongoSync.js';

const execPromise = util.promisify(exec);

// Public mirror repository requiring zero authentication credentials
const PUBLIC_REPO_URL = 'https://github.com/GwenStacy-cell/fire-x.git';
const GITHUB_COMMITS_API_URL = 'https://api.github.com/repos/GwenStacy-cell/fire-x/commits?sha=main&per_page=1';
const COMMIT_COUNT_CACHE_MS = 5 * 60 * 1000;

// Non-interactive git environment: completely disables terminal prompts for username/password
const GIT_ENV = {
  ...process.env,
  GIT_TERMINAL_PROMPT: '0',
  GIT_ASKPASS: ''
};

function runGit(cmd) {
  return execPromise(cmd, { env: GIT_ENV, timeout: 15000 });
}

let isChecking = false;
let currentCommit = null;
let cachedCommitCount = null;
let lastCountCheck = 0;

/**
 * Fetches exact total commit count from GitHub pagination `Link` header (~0 KB HEAD request)
 * so `--depth 1` shallow container clones display the true repository history count instead of `1`.
 */
export async function fetchRemoteGitCommitCount(timeoutMs = 4500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = { 'User-Agent': 'AthenaPrimeBot/1.0' };
    if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

    const res = await fetch(GITHUB_COMMITS_API_URL, { method: 'HEAD', headers, signal: controller.signal });
    if (!res.ok) return null;

    const link = res.headers.get('link') || '';
    const match = link.match(/[?&]page=(\d+)[^>]*>;\s*rel="last"/i);
    if (match) {
      const n = parseInt(match[1], 10);
      return Number.isFinite(n) && n > 0 ? n : null;
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Get total number of commits in the repository (cached for 5 minutes).
 * Resolves true remote count automatically when running inside a `--depth 1` shallow container.
 */
export async function getGitCommitCount() {
  const now = Date.now();
  if (cachedCommitCount && now - lastCountCheck < COMMIT_COUNT_CACHE_MS) {
    return cachedCommitCount;
  }

  let localCount = 0;
  let isShallow = false;
  try {
    let stdout;
    try {
      const res = await runGit('git rev-list --count HEAD');
      stdout = res.stdout;
    } catch {
      await runGit('git config --global --add safe.directory "*"').catch(() => {});
      const res = await runGit('git rev-list --count HEAD');
      stdout = res.stdout;
    }
    localCount = parseInt(stdout.trim(), 10) || 0;
    const shallowRes = await runGit('git rev-parse --is-shallow-repository').catch(() => ({ stdout: '' }));
    isShallow = shallowRes.stdout?.trim() === 'true';
  } catch {}

  let resolved = (!isShallow && localCount > 1) ? localCount : 0;
  if (!resolved || isShallow || localCount <= 1) {
    const remoteCount = await fetchRemoteGitCommitCount().catch(() => null);
    if (remoteCount && remoteCount > localCount) {
      resolved = remoteCount;
    } else if (!isShallow && localCount > 0) {
      resolved = localCount;
    } else if (localCount > 1) {
      resolved = localCount;
    }
  }

  if (resolved > 0) {
    cachedCommitCount = resolved.toLocaleString('en-US');
    lastCountCheck = now;
    return cachedCommitCount;
  }

  return cachedCommitCount || '2,212';
}

/**
 * Get the current commit SHA of the local repository.
 */
async function getLocalCommit() {
  try {
    const { stdout } = await runGit('git rev-parse HEAD');
    return stdout.trim();
  } catch {
    try {
      await runGit('git config --global --add safe.directory "*"').catch(() => {});
      const { stdout } = await runGit('git rev-parse HEAD');
      return stdout.trim();
    } catch {
      return null;
    }
  }
}

/**
 * Get the latest commit SHA of the public repository main branch without fetching objects.
 */
async function getRemoteCommit() {
  try {
    const { stdout } = await runGit(`git ls-remote ${PUBLIC_REPO_URL} refs/heads/main`);
    const parts = stdout.trim().split(/\s+/);
    return parts[0] || null;
  } catch {
    return null;
  }
}

/**
 * Periodically checks for new commits on GitHub.
 * When a new commit is detected, flushes DB and exits process gracefully
 * so start.sh loops, pulls updates, and boots the new version immediately.
 */
export async function startGitWatcher(intervalMs = 30000) {
  try {
    await runGit('git config --global --add safe.directory "*"').catch(() => {});
    await runGit(`git remote set-url origin ${PUBLIC_REPO_URL}`).catch(async () => {
      await runGit(`git remote add origin ${PUBLIC_REPO_URL}`).catch(() => {});
    });
  } catch {}

  currentCommit = await getLocalCommit();
  if (!currentCommit) {
    try {
      console.log(chalk.yellow('[AutoDeploy] Linking local repository to remote origin...'));
      await runGit('git init').catch(() => {});
      await runGit('git config --global --add safe.directory "*"').catch(() => {});
      await runGit('git remote remove origin').catch(() => {});
      await runGit(`git remote add origin ${PUBLIC_REPO_URL}`).catch(() => {});
      await runGit('git fetch origin main --quiet').catch(() => {});
      await runGit('git checkout -B main -f origin/main --quiet').catch(() => {});
      currentCommit = await getLocalCommit();
    } catch {}
  }

  if (!currentCommit) {
    console.log(chalk.gray('[AutoDeploy] Git repository not detected locally. Auto-watcher standby.'));
    return;
  }

  console.log(chalk.cyan(`[AutoDeploy] Active watching for git pushes (Current: ${currentCommit.slice(0, 7)}, interval: ${intervalMs / 1000}s)`));

  setInterval(async () => {
    if (isChecking) return;
    isChecking = true;

    try {
      const remoteCommit = await getRemoteCommit();
      if (remoteCommit && remoteCommit !== currentCommit) {
        console.log(chalk.yellow.bold(`\n======================================================`));
        console.log(chalk.yellow.bold(`[AutoDeploy] Update detected: ${currentCommit.slice(0, 7)} -> ${remoteCommit.slice(0, 7)}`));
        console.log(chalk.yellow.bold(`[AutoDeploy] Flushing DB and restarting to apply update...`));
        console.log(chalk.yellow.bold(`======================================================\n`));

        // Flush DB to Ptero disk + rolling local snapshot before pulling/exiting
        try {
          if (typeof db?.flushSync === 'function') {
            db.flushSync();
          }
          await db?.createLocalSnapshot?.().catch(() => null);
          await flushMongoSyncNow(db, null, 'AutoDeploy Pre-Exit Flush', 10000).catch(() => null);
        } catch {}

        // Check if package.json changed
        try {
          const { stdout: diffOutput } = await runGit(`git diff --name-only ${currentCommit} ${remoteCommit}`).catch(() => ({ stdout: '' }));
          if (diffOutput && diffOutput.includes('package.json')) {
            console.log(chalk.yellow('[AutoDeploy] Detected changes in package.json. Updating node modules...'));
            await runGit('npm install --omit=dev --no-audit --no-fund --loglevel=error && npm cache clean --force').catch(() => {});
          }
        } catch {}

        // Pull latest updates shallowly and prune old packfiles
        try {
          console.log(chalk.cyan('[AutoDeploy] Synchronizing local repository via shallow fetch...'));
          await runGit(`git fetch --depth 1 ${PUBLIC_REPO_URL} main --quiet`);
          await runGit('git reset --hard FETCH_HEAD');
          await runGit('git reflog expire --expire=now --all && git gc --prune=now --quiet').catch(() => {});
          console.log(chalk.green('[AutoDeploy] Successfully synchronized local repository.'));
        } catch (pullErr) {
          try {
            await runGit(`git pull ${PUBLIC_REPO_URL} main`);
          } catch {}
        }

        setTimeout(() => {
          process.exit(0);
        }, 1000);
      }
    } catch {
      // Ignore network blips silently
    } finally {
      isChecking = false;
    }
  }, intervalMs);
}
