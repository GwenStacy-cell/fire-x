import fs from 'fs';
import fsp from 'fs/promises';
import os from 'os';
import path from 'path';
import v8 from 'v8';
import { exec } from 'child_process';
import util from 'util';
import { performance } from 'perf_hooks';

const execPromise = util.promisify(exec);

const MAX_LOG_LINES = 300;
const MAX_ERR_LINES = 100;
const consoleRing = [];
const errorRing = [];
let consoleHooked = false;
let lastCpuSample = null;
let cachedDiskBreakdown = { ts: 0, rootDir: null, data: null };
let cachedPteroResources = { ts: 0, data: null };
let cachedPteroDetails = { ts: 0, data: null };

const SENSITIVE_ENV_KEYS = [
  'DISCORD_TOKEN',
  'MONGODB_URI',
  'MONGO_URI',
  'PTERO_CLIENT_API_KEY',
  'PTERO_API_KEY',
  'GEMINI_API_KEY',
  'OPENAI_API_KEY',
  'GROQ_API_KEY',
  'KLIPY_API_KEY',
  'SMTP_PASS',
  'EMAIL_PASS',
  'SESSION_SECRET',
  'DASHBOARD_PIN'
];

export function formatBytes(bytes, decimals = 2) {
  const num = Number(bytes);
  if (!Number.isFinite(num) || num < 0) return '0 B';
  if (num < 1024) return `${Math.round(num)} B`;
  const units = ['KiB', 'MiB', 'GiB', 'TiB'];
  let val = num / 1024;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val.toFixed(decimals)} ${units[idx]}`;
}

export function maskSecrets(input) {
  let out = String(input ?? '');
  for (const key of SENSITIVE_ENV_KEYS) {
    const val = process.env[key];
    if (val && val.length >= 6) {
      out = out.replaceAll(val, `[REDACTED_${key}]`);
    }
  }
  // Mask raw Discord bot tokens or Mongo SRV passwords if present in stack/log strings
  out = out.replace(/[A-Za-z0-9_-]{24}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{27,}/g, '[REDACTED_DISCORD_TOKEN]');
  out = out.replace(/(mongodb(?:\+srv)?:\/\/[^:/@\s]+:)([^@\s]+)(@)/gi, '$1[REDACTED]$3');
  return out;
}

function stripAnsi(str) {
  return String(str || '').replace(/\x1B\[[0-9;]*[a-zA-Z]/g, '');
}

function pushRingLine(streamType, line) {
  const clean = maskSecrets(stripAnsi(line)).trimEnd();
  if (!clean) return;
  const entry = { ts: Date.now(), stream: streamType, text: clean.slice(0, 400) };
  consoleRing.push(entry);
  if (consoleRing.length > MAX_LOG_LINES) consoleRing.shift();

  const lower = clean.toLowerCase();
  if (
    streamType === 'err' ||
    lower.includes('error') ||
    lower.includes('uncaught') ||
    lower.includes('unhandled') ||
    lower.includes('50013') ||
    lower.includes('429')
  ) {
    errorRing.push(entry);
    if (errorRing.length > MAX_ERR_LINES) errorRing.shift();
  }
}

/**
 * Intercepts stdout & stderr once to mirror console lines into a bounded in-memory ring buffer.
 */
export function initConsoleRingBuffer() {
  if (consoleHooked) return false;
  consoleHooked = true;

  let outBuf = '';
  let errBuf = '';

  const wrapStream = (stream, streamType, isOut) => {
    const origWrite = stream.write.bind(stream);
    let active = false;
    stream.write = (chunk, encoding, cb) => {
      if (!active) {
        active = true;
        try {
          const str = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk || '');
          let buf = (isOut ? outBuf : errBuf) + str;
          const lines = buf.split(/\r?\n/);
          const remainder = lines.pop() ?? '';
          if (isOut) outBuf = remainder;
          else errBuf = remainder;
          for (const line of lines) {
            if (line.trim()) pushRingLine(streamType, line);
          }
        } catch {
          // Never break logging
        } finally {
          active = false;
        }
      }
      return origWrite(chunk, encoding, cb);
    };
  };

  wrapStream(process.stdout, 'out', true);
  wrapStream(process.stderr, 'err', false);
  return true;
}

export function getConsoleLogs({ limit = 25, filter = null, stream = 'all' } = {}) {
  let items = consoleRing;
  if (stream === 'err' || stream === 'out') {
    items = items.filter((e) => e.stream === stream);
  }
  if (filter) {
    const needle = String(filter).toLowerCase();
    items = items.filter((e) => e.text.toLowerCase().includes(needle));
  }
  return items.slice(-Math.max(1, Math.min(80, Number(limit) || 25)));
}

export function getConsoleErrors(limit = 20) {
  return errorRing.slice(-Math.max(1, Math.min(50, Number(limit) || 20)));
}

function readTextSafe(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8').trim();
  } catch {
    return null;
  }
}

function parseKeyValFile(text) {
  const map = Object.create(null);
  if (!text) return map;
  for (const line of text.split(/\r?\n/)) {
    const [k, v] = line.trim().split(/\s+/);
    if (k && v !== undefined) {
      const n = Number(v);
      map[k] = Number.isFinite(n) ? n : v;
    }
  }
  return map;
}

/**
 * Reads Linux cgroup v2 or v1 container CPU/Memory telemetry plus /proc/net/dev byte counters.
 */
export function readCgroupMetrics() {
  const isV2 = fs.existsSync('/sys/fs/cgroup/memory.current');
  const isV1 = !isV2 && fs.existsSync('/sys/fs/cgroup/memory/memory.usage_in_bytes');

  let memoryUsageBytes = null;
  let memoryWorkingBytes = null;
  let memoryLimitBytes = null;
  let inactiveFileBytes = 0;
  let cpuLimitPct = null;
  let cpuUsagePct = null;
  let version = isV2 ? 'v2' : isV1 ? 'v1' : null;

  if (isV2) {
    const curStr = readTextSafe('/sys/fs/cgroup/memory.current');
    const maxStr = readTextSafe('/sys/fs/cgroup/memory.max');
    const stat = parseKeyValFile(readTextSafe('/sys/fs/cgroup/memory.stat'));
    memoryUsageBytes = curStr !== null ? Number(curStr) : null;
    inactiveFileBytes = Number(stat.inactive_file || 0);
    if (memoryUsageBytes !== null) {
      memoryWorkingBytes = Math.max(0, memoryUsageBytes - inactiveFileBytes);
    }
    if (maxStr && maxStr !== 'max') {
      const lim = Number(maxStr);
      if (Number.isFinite(lim) && lim > 0 && lim < 1e15) memoryLimitBytes = lim;
    }

    const cpuMaxStr = readTextSafe('/sys/fs/cgroup/cpu.max');
    if (cpuMaxStr) {
      const [quotaStr, periodStr] = cpuMaxStr.split(/\s+/);
      if (quotaStr !== 'max') {
        const quota = Number(quotaStr);
        const period = Number(periodStr || 100000);
        if (quota > 0 && period > 0) cpuLimitPct = Math.round((quota / period) * 100);
      }
    }

    const cpuStat = parseKeyValFile(readTextSafe('/sys/fs/cgroup/cpu.stat'));
    if (cpuStat.usage_usec !== undefined) {
      const nowUs = Date.now() * 1000;
      const usageUs = Number(cpuStat.usage_usec);
      if (lastCpuSample && nowUs > lastCpuSample.tsUs && usageUs >= lastCpuSample.usageUs) {
        const dUsage = usageUs - lastCpuSample.usageUs;
        const dWall = nowUs - lastCpuSample.tsUs;
        cpuUsagePct = Number(((dUsage / dWall) * 100).toFixed(2));
      }
      lastCpuSample = { usageUs, tsUs: nowUs };
    }
  } else if (isV1) {
    const curStr = readTextSafe('/sys/fs/cgroup/memory/memory.usage_in_bytes');
    const limStr = readTextSafe('/sys/fs/cgroup/memory/memory.limit_in_bytes');
    const stat = parseKeyValFile(readTextSafe('/sys/fs/cgroup/memory/memory.stat'));
    memoryUsageBytes = curStr !== null ? Number(curStr) : null;
    inactiveFileBytes = Number(stat.total_inactive_file ?? stat.inactive_file ?? 0);
    if (memoryUsageBytes !== null) {
      memoryWorkingBytes = Math.max(0, memoryUsageBytes - inactiveFileBytes);
    }
    if (limStr) {
      const lim = Number(limStr);
      if (Number.isFinite(lim) && lim > 0 && lim < 1e15) memoryLimitBytes = lim;
    }

    const quotaStr = readTextSafe('/sys/fs/cgroup/cpu/cpu.cfs_quota_us');
    const periodStr = readTextSafe('/sys/fs/cgroup/cpu/cpu.cfs_period_us');
    if (quotaStr && periodStr) {
      const quota = Number(quotaStr);
      const period = Number(periodStr);
      if (quota > 0 && period > 0) cpuLimitPct = Math.round((quota / period) * 100);
    }

    const usageNsStr = readTextSafe('/sys/fs/cgroup/cpuacct/cpuacct.usage');
    if (usageNsStr !== null) {
      const nowUs = Date.now() * 1000;
      const usageUs = Math.floor(Number(usageNsStr) / 1000);
      if (lastCpuSample && nowUs > lastCpuSample.tsUs && usageUs >= lastCpuSample.usageUs) {
        const dUsage = usageUs - lastCpuSample.usageUs;
        const dWall = nowUs - lastCpuSample.tsUs;
        cpuUsagePct = Number(((dUsage / dWall) * 100).toFixed(2));
      }
      lastCpuSample = { usageUs, tsUs: nowUs };
    }
  }

  let networkRxBytes = null;
  let networkTxBytes = null;
  const netDev = readTextSafe('/proc/net/dev');
  if (netDev) {
    let rx = 0;
    let tx = 0;
    for (const line of netDev.split(/\r?\n/).slice(2)) {
      const parts = line.trim().split(':');
      if (parts.length !== 2) continue;
      const iface = parts[0].trim();
      if (!iface || iface === 'lo') continue;
      const cols = parts[1].trim().split(/\s+/);
      if (cols.length >= 9) {
        rx += Number(cols[0]) || 0;
        tx += Number(cols[8]) || 0;
      }
    }
    networkRxBytes = rx;
    networkTxBytes = tx;
  }

  return {
    available: Boolean(version),
    version,
    memoryUsageBytes,
    memoryWorkingBytes,
    memoryLimitBytes,
    inactiveFileBytes,
    cpuLimitPct,
    cpuUsagePct,
    networkRxBytes,
    networkTxBytes
  };
}

export function getPteroConfig() {
  const panelUrl = String(process.env.PTERO_PANEL_URL || '').trim().replace(/\/+$/, '');
  const apiKey = String(process.env.PTERO_CLIENT_API_KEY || process.env.PTERO_API_KEY || '').trim();
  const serverId = String(process.env.PTERO_SERVER_ID || '').trim();
  return {
    configured: Boolean(panelUrl && apiKey && serverId),
    panelUrl,
    apiKey,
    serverId
  };
}

/**
 * Queries Pterodactyl Client API when PTERO_PANEL_URL, PTERO_CLIENT_API_KEY, and PTERO_SERVER_ID are set.
 */
export async function fetchPteroResources(forceRefresh = false) {
  const cfg = getPteroConfig();
  if (!cfg.configured) return null;

  const now = Date.now();
  if (!forceRefresh && cachedPteroResources.data && now - cachedPteroResources.ts < 10_000) {
    return cachedPteroResources.data;
  }

  const headers = {
    Authorization: `Bearer ${cfg.apiKey}`,
    Accept: 'application/json'
  };

  try {
    const res = await fetch(`${cfg.panelUrl}/api/client/servers/${cfg.serverId}/resources`, {
      headers,
      signal: AbortSignal.timeout(4000)
    });
    if (!res.ok) return null;
    const json = await res.json();
    const attr = json?.attributes || {};
    const r = attr.resources || {};

    let details = cachedPteroDetails.data;
    if (!details || now - cachedPteroDetails.ts > 300_000) {
      const detRes = await fetch(`${cfg.panelUrl}/api/client/servers/${cfg.serverId}`, {
        headers,
        signal: AbortSignal.timeout(4000)
      }).catch(() => null);
      if (detRes?.ok) {
        const detJson = await detRes.json().catch(() => null);
        details = detJson?.attributes || null;
        cachedPteroDetails = { ts: now, data: details };
      }
    }

    const limits = details?.limits || {};
    const result = {
      source: 'ptero_api',
      name: details?.name || cfg.serverId,
      node: details?.node || null,
      state: attr.current_state || 'running',
      memoryBytes: Number(r.memory_bytes || 0),
      memoryLimitBytes: limits.memory > 0 ? Number(limits.memory) * 1048576 : null,
      diskBytes: Number(r.disk_bytes || 0),
      diskLimitBytes: limits.disk > 0 ? Number(limits.disk) * 1048576 : null,
      cpuAbsolutePct: Number(r.cpu_absolute || 0),
      cpuLimitPct: limits.cpu > 0 ? Number(limits.cpu) : null,
      networkRxBytes: Number(r.network_rx_bytes || 0),
      networkTxBytes: Number(r.network_tx_bytes || 0),
      uptimeMs: Number(r.uptime || 0)
    };
    cachedPteroResources = { ts: now, data: result };
    return result;
  } catch {
    return null;
  }
}

async function computeDirSize(dirPath, maxEntries = 15000) {
  let bytes = 0;
  let files = 0;
  let visited = 0;
  const stack = [dirPath];

  while (stack.length > 0 && visited < maxEntries) {
    const cur = stack.pop();
    let entries;
    try {
      entries = await fsp.readdir(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      visited++;
      const full = path.join(cur, ent.name);
      if (ent.isSymbolicLink()) continue;
      if (ent.isDirectory()) {
        stack.push(full);
      } else if (ent.isFile()) {
        try {
          const st = await fsp.lstat(full);
          bytes += st.size || 0;
          files++;
        } catch {}
      }
      if (visited >= maxEntries) break;
    }
  }
  return { bytes, files, truncated: visited >= maxEntries };
}

/**
 * Summarizes physical workspace disk usage by folder + core database files cleanly without blocking the event loop.
 */
export async function getDirectoryStorageBreakdown(rootDir = process.cwd(), { forceRefresh = false } = {}) {
  const now = Date.now();
  if (
    !forceRefresh &&
    cachedDiskBreakdown.data &&
    cachedDiskBreakdown.rootDir === rootDir &&
    now - cachedDiskBreakdown.ts < 20_000
  ) {
    return cachedDiskBreakdown.data;
  }

  let topEntries = [];
  try {
    topEntries = await fsp.readdir(rootDir, { withFileTypes: true });
  } catch {
    return { totalBytes: 0, folders: [], dbFiles: {}, fsStats: null };
  }

  const folders = [];
  let rootFilesBytes = 0;
  let totalBytes = 0;

  for (const ent of topEntries) {
    if (ent.isSymbolicLink()) continue;
    const full = path.join(rootDir, ent.name);
    if (ent.isDirectory()) {
      const info = await computeDirSize(full);
      totalBytes += info.bytes;
      folders.push({ name: ent.name, bytes: info.bytes, files: info.files, truncated: info.truncated });
    } else if (ent.isFile()) {
      try {
        const st = await fsp.lstat(full);
        rootFilesBytes += st.size || 0;
        totalBytes += st.size || 0;
      } catch {}
    }
  }

  folders.sort((a, b) => b.bytes - a.bytes);

  const statSingle = async (rel) => {
    try {
      const st = await fsp.stat(path.join(rootDir, rel));
      return st.size;
    } catch {
      return null;
    }
  };

  let fsStats = null;
  try {
    if (typeof fsp.statfs === 'function') {
      const sf = await fsp.statfs(rootDir);
      const bsize = Number(sf.bsize || 4096);
      const total = Number(sf.blocks || 0) * bsize;
      const avail = Number(sf.bavail ?? sf.bfree ?? 0) * bsize;
      if (total > 0) {
        fsStats = { totalBytes: total, availBytes: avail, usedBytes: Math.max(0, total - avail) };
      }
    }
  } catch {}

  const data = {
    totalBytes,
    rootFilesBytes,
    folders,
    dbFiles: {
      dbJson: await statSingle('data/db.json'),
      statsDb: await statSingle('data/stats.db'),
      statsWal: await statSingle('data/stats.db-wal'),
      restoreLog: await statSingle('restore-log.txt')
    },
    fsStats
  };

  cachedDiskBreakdown = { ts: now, rootDir, data };
  return data;
}

/**
 * Unified snapshot combining Node V8 memory, Linux cgroup container stats, and optional Pterodactyl Client API metrics.
 */
export async function getContainerTelemetry({ forceRefresh = false, includeDisk = false, rootDir = process.cwd() } = {}) {
  const mem = process.memoryUsage();
  const heapStats = v8.getHeapStatistics();
  const cgroup = readCgroupMetrics();
  const ptero = await fetchPteroResources(forceRefresh).catch(() => null);
  const disk = includeDisk ? await getDirectoryStorageBreakdown(rootDir, { forceRefresh }) : null;

  const containerMemUsed = ptero?.memoryBytes ?? cgroup.memoryWorkingBytes ?? cgroup.memoryUsageBytes ?? null;
  const containerMemLimit = ptero?.memoryLimitBytes ?? cgroup.memoryLimitBytes ?? null;
  const containerDiskUsed = ptero?.diskBytes ?? disk?.totalBytes ?? null;
  const containerDiskLimit = ptero?.diskLimitBytes ?? null;

  return {
    source: ptero ? 'ptero_api' : cgroup.available ? `cgroup_${cgroup.version}` : 'process_os',
    process: {
      heapUsedBytes: mem.heapUsed,
      heapTotalBytes: mem.heapTotal,
      heapLimitBytes: heapStats.heap_size_limit,
      rssBytes: mem.rss,
      externalBytes: mem.external,
      arrayBuffersBytes: mem.arrayBuffers || 0
    },
    container: {
      available: Boolean(ptero || cgroup.available),
      state: ptero?.state || 'running',
      memUsedBytes: containerMemUsed,
      memRawBytes: cgroup.memoryUsageBytes,
      memCacheBytes: cgroup.inactiveFileBytes || 0,
      memLimitBytes: containerMemLimit,
      memPct: containerMemUsed && containerMemLimit ? Number(((containerMemUsed / containerMemLimit) * 100).toFixed(1)) : null,
      cpuPct: ptero?.cpuAbsolutePct ?? cgroup.cpuUsagePct,
      cpuLimitPct: ptero?.cpuLimitPct ?? cgroup.cpuLimitPct,
      diskUsedBytes: containerDiskUsed,
      diskLimitBytes: containerDiskLimit,
      diskPct: containerDiskUsed && containerDiskLimit ? Number(((containerDiskUsed / containerDiskLimit) * 100).toFixed(1)) : null
    },
    network: {
      rxBytes: ptero?.networkRxBytes ?? cgroup.networkRxBytes,
      txBytes: ptero?.networkTxBytes ?? cgroup.networkTxBytes
    },
    host: {
      platform: os.platform(),
      arch: os.arch(),
      nodeVersion: process.version,
      cpuCores: os.cpus().length,
      loadAvg: os.loadavg().map((n) => n.toFixed(2)),
      totalRamBytes: os.totalmem(),
      freeRamBytes: os.freemem(),
      uptimeSec: Math.floor(process.uptime())
    },
    ptero,
    disk
  };
}

export function getMemoryCacheAudit(client, db) {
  const guilds = client?.guilds?.cache?.size || 0;
  const channels = client?.channels?.cache?.size || 0;
  const users = client?.users?.cache?.size || 0;
  let members = 0;
  let presences = 0;
  let voiceStates = 0;
  let cachedMessages = 0;

  if (client?.guilds?.cache) {
    for (const g of client.guilds.cache.values()) {
      members += g.members?.cache?.size || 0;
      presences += g.presences?.cache?.size || 0;
      voiceStates += g.voiceStates?.cache?.size || 0;
      for (const ch of g.channels?.cache?.values?.() || []) {
        cachedMessages += ch.messages?.cache?.size || 0;
      }
    }
  }

  const dbSizes = [];
  const cacheObj = db?.cache || {};
  for (const [key, val] of Object.entries(cacheObj)) {
    let entries = 0;
    if (Array.isArray(val)) entries = val.length;
    else if (val && typeof val === 'object') entries = Object.keys(val).length;
    if (entries > 0) dbSizes.push({ key, entries });
  }
  dbSizes.sort((a, b) => b.entries - a.entries);

  const mem = process.memoryUsage();
  return {
    rssBytes: mem.rss,
    heapUsedBytes: mem.heapUsed,
    heapTotalBytes: mem.heapTotal,
    externalBytes: mem.external,
    discord: { guilds, channels, users, members, presences, voiceStates, cachedMessages },
    topDbCaches: dbSizes.slice(0, 8),
    logRingCount: consoleRing.length,
    errorRingCount: errorRing.length
  };
}

export function runCacheTrim(client, db) {
  const before = process.memoryUsage();
  let sweptMessages = 0;

  if (client?.guilds?.cache) {
    for (const g of client.guilds.cache.values()) {
      for (const ch of g.channels?.cache?.values?.() || []) {
        if (ch.messages?.cache?.size > 0) {
          const jtcCfg = db?.getJtcConfig?.(g.id);
          const tieredCfg = db?.getTieredJtcConfig?.(g.id);
          const preserveIds = new Set([jtcCfg?.panelMessageId, tieredCfg?.interfaceMessageId].filter(Boolean));
          const cutoff = Date.now() - 15 * 60_000;
          sweptMessages += ch.messages.cache.sweep((m) => !preserveIds.has(m.id) && (m.createdTimestamp || 0) < cutoff);
        }
      }
    }
  }

  let gcRan = false;
  if (typeof global.gc === 'function') {
    try {
      global.gc();
      gcRan = true;
    } catch {}
  }

  const after = process.memoryUsage();
  return {
    sweptMessages,
    gcRan,
    beforeRssBytes: before.rss,
    afterRssBytes: after.rss,
    beforeHeapBytes: before.heapUsed,
    afterHeapBytes: after.heapUsed
  };
}

/**
 * Audits or safely reclaims temporary files, SQLite WAL pages, and optional git packfiles.
 */
export async function runDiskCleanup(rootDir = process.cwd(), { apply = false, pruneGit = false, statsDb = null } = {}) {
  const candidates = [];
  const dataDir = path.join(rootDir, 'data');

  const scanTempPattern = async (dir, predicate, label) => {
    try {
      const entries = await fsp.readdir(dir, { withFileTypes: true });
      for (const ent of entries) {
        if (!ent.isFile() || !predicate(ent.name)) continue;
        const full = path.join(dir, ent.name);
        const st = await fsp.lstat(full).catch(() => null);
        if (st && st.isFile()) {
          candidates.push({ path: full, rel: path.relative(rootDir, full), bytes: st.size || 0, label });
        }
      }
    } catch {}
  };

  await scanTempPattern(dataDir, (n) => /\.(?:tmp|bak|old)$/i.test(n), 'Stale DB temp/backup');
  await scanTempPattern(rootDir, (n) => /\.(?:part|ytdl|tmp)$/i.test(n), 'Incomplete media temp');

  const restoreLogPath = path.join(rootDir, 'restore-log.txt');
  let restoreLogTrimBytes = 0;
  try {
    const st = await fsp.stat(restoreLogPath);
    if (st.size > 1_048_576) {
      restoreLogTrimBytes = st.size - 131_072;
    }
  } catch {}

  let walBytesBefore = 0;
  try {
    const st = await fsp.stat(path.join(dataDir, 'stats.db-wal'));
    walBytesBefore = st.size || 0;
  } catch {}

  let reclaimedBytes = 0;
  let removedFiles = 0;
  let walCheckpointed = false;
  let gitPruned = false;
  let gitResult = null;

  if (apply) {
    for (const item of candidates) {
      try {
        await fsp.unlink(item.path);
        reclaimedBytes += item.bytes;
        removedFiles++;
      } catch {}
    }

    if (restoreLogTrimBytes > 0) {
      try {
        const text = await fsp.readFile(restoreLogPath, 'utf8');
        const kept = text.split(/\r?\n/).slice(-500).join('\n') + '\n';
        await fsp.writeFile(restoreLogPath, kept, 'utf8');
        reclaimedBytes += restoreLogTrimBytes;
      } catch {}
    }

    if (statsDb) {
      try {
        if (typeof statsDb.checkpoint === 'function') {
          statsDb.checkpoint();
          walCheckpointed = true;
        } else if (typeof statsDb.pragma === 'function') {
          statsDb.pragma('wal_checkpoint(TRUNCATE)');
          walCheckpointed = true;
        } else if (typeof statsDb.getDatabaseInstance === 'function') {
          statsDb.getDatabaseInstance()?.pragma?.('wal_checkpoint(TRUNCATE)');
          walCheckpointed = true;
        }
      } catch {}
    }

    if (pruneGit && fs.existsSync(path.join(rootDir, '.git'))) {
      try {
        await execPromise('git reflog expire --expire=now --all && git gc --prune=now --quiet', {
          cwd: rootDir,
          timeout: 30000
        });
        gitPruned = true;
        gitResult = 'Git reflog & loose packfiles pruned';
      } catch (err) {
        gitResult = `Git GC skipped: ${err?.message || 'error'}`;
      }
    }
    cachedDiskBreakdown.ts = 0;
  }

  return {
    apply,
    candidateFiles: candidates.length,
    candidateBytes: candidates.reduce((s, c) => s + c.bytes, 0) + restoreLogTrimBytes,
    candidates: candidates.slice(0, 12),
    walBytesBefore,
    walCheckpointed,
    removedFiles,
    reclaimedBytes,
    gitPruned,
    gitResult
  };
}

export async function measureEventLoopLagMs() {
  const start = performance.now();
  await new Promise((r) => setTimeout(r, 10));
  return Math.max(0, performance.now() - start - 10);
}

export function formatContainerMemSummary(telemetry) {
  if (!telemetry?.container?.available || telemetry.container.memUsedBytes == null) {
    return null;
  }
  const used = formatBytes(telemetry.container.memUsedBytes);
  if (telemetry.container.memLimitBytes) {
    const limit = formatBytes(telemetry.container.memLimitBytes);
    const pct = telemetry.container.memPct != null ? ` (${telemetry.container.memPct}%)` : '';
    return `${used} / ${limit}${pct}`;
  }
  return used;
}

export function getRedactedEnvAudit() {
  const ptero = getPteroConfig();
  return [
    { key: 'DISCORD_TOKEN', set: Boolean(process.env.DISCORD_TOKEN) },
    { key: 'MONGODB_URI', set: Boolean(process.env.MONGODB_URI || process.env.MONGO_URI) },
    { key: 'OWNER_ID', value: process.env.OWNER_ID || 'Default Hardcoded', set: true },
    { key: 'PTERO_PANEL_URL', value: ptero.panelUrl || 'Unset', set: Boolean(ptero.panelUrl) },
    { key: 'PTERO_CLIENT_API_KEY', set: Boolean(ptero.apiKey) },
    { key: 'PTERO_SERVER_ID', value: ptero.serverId || 'Unset', set: Boolean(ptero.serverId) },
    { key: 'GEMINI_API_KEY', set: Boolean(process.env.GEMINI_API_KEY) },
    { key: 'NODE_ENV', value: process.env.NODE_ENV || 'production', set: true }
  ];
}
