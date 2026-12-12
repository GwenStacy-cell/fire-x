import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import util from 'node:util';
import { exec, spawn } from 'node:child_process';
import db from '../database.js';

const execPromise = util.promisify(exec);

const RESOLUTION_TTL_MS = 60 * 1000;
const TUNNEL_RETRY_COOLDOWN_MS = 30 * 1000;
const PUBLIC_IP_TTL_MS = 5 * 60 * 1000;
const CLOUDFLARED_TIMEOUT_MS = 22 * 1000;

const CLOUDFLARED_RELEASES = {
  win32_x64: 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe',
  linux_x64: 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64',
  linux_arm64: 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-arm64'
};

const state = {
  activeBoundPort: null,
  listenError: null,
  lastKnownOrigin: null,
  resolvedBaseUrl: null,
  resolvedSource: 'uninitialized',
  reachable: false,
  lastCheckedAt: 0,
  lastProbeResults: [],
  cachedPublicIp: null,
  cachedPublicIpAt: 0,
  tunnelProcess: null,
  tunnelUrl: null,
  tunnelError: null,
  tunnelLastStartedAt: 0,
  tunnelStartPromise: null,
  binaryPromise: null,
  resolvePromise: null,
  exitHookRegistered: false
};

/**
 * Resolves the unified HTTP port used by Athena's Express web server.
 * Prioritizes explicit DASHBOARD_PORT and Pterodactyl's SERVER_PORT allocation ahead of PORT/WEBSUB_PORT.
 */
export function resolveWebPort() {
  const candidates = [
    process.env.DASHBOARD_PORT,
    process.env.SERVER_PORT,
    process.env.PORT,
    process.env.WEBSUB_PORT
  ];
  for (const val of candidates) {
    const parsed = Number.parseInt(String(val || '').trim(), 10);
    if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) {
      return parsed;
    }
  }
  return 3000;
}

export function setActiveWebPort(port, listenError = null) {
  const parsed = Number.parseInt(String(port || ''), 10);
  if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) {
    state.activeBoundPort = parsed;
  }
  state.listenError = listenError ? String(listenError) : null;
}

export function getEffectiveWebPort() {
  return state.activeBoundPort || resolveWebPort();
}

export function normalizeHttpBaseUrl(raw) {
  const input = String(raw || '').trim();
  if (!input) return null;
  try {
    const parsed = new URL(input);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname) return null;
    const cleanPath = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname.replace(/\/+$/, '') : '';
    return `${parsed.origin}${cleanPath}`;
  } catch {
    return null;
  }
}

export function isLoopbackHost(hostname) {
  const host = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  return (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '::' ||
    host.startsWith('127.')
  );
}

export function isPrivateIpv4(ip) {
  if (!net.isIPv4(ip)) return true;
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // RFC6598 CGNAT
  return false;
}

/**
 * Captures non-loopback Host + X-Forwarded-Proto from real browser traffic so `!weblogin`
 * automatically learns the active domain/reverse-proxy URL when env vars are unset or stale.
 */
export function recordOriginFromRequest(req) {
  if (!req || typeof req.get !== 'function') return;
  if (req.get('x-athena-self-probe') === '1') return;

  const host = String(req.get('host') || '').trim();
  if (!host || !/^[a-z0-9.-]+(:\d{1,5})?$/i.test(host)) return;

  const hostnameOnly = host.replace(/:\d{1,5}$/, '');
  if (isLoopbackHost(hostnameOnly)) return;

  const forwardedProto = String(req.get('x-forwarded-proto') || '').split(',')[0].trim().toLowerCase();
  const proto = (req.secure || forwardedProto === 'https') ? 'https' : 'http';
  const origin = `${proto}://${host}`;
  state.lastKnownOrigin = origin;

  // Promote live browser origin automatically if currently stuck on local_fallback
  if (!state.resolvedBaseUrl || state.resolvedSource === 'local_fallback') {
    state.resolvedBaseUrl = origin;
    state.resolvedSource = 'browser_origin';
    state.reachable = true;
    state.lastCheckedAt = Date.now();
  }
}

export async function probeAthenaHealth(baseUrl, timeoutMs = 2800) {
  const normalized = normalizeHttpBaseUrl(baseUrl);
  if (!normalized) {
    return { ok: false, status: 0, ready: false, ms: 0, url: String(baseUrl || ''), error: 'Invalid URL' };
  }

  const startedAt = Date.now();
  try {
    const res = await fetch(`${normalized}/health`, {
      headers: {
        Accept: 'application/json',
        'X-Athena-Self-Probe': '1'
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs)
    });
    const ms = Date.now() - startedAt;
    if (!res.ok) {
      return { ok: false, status: res.status, ready: false, ms, url: normalized, error: `HTTP ${res.status}` };
    }
    const data = await res.json().catch(() => null);
    if (!data || data.ok !== true || data.service !== 'Athena Prime') {
      return { ok: false, status: res.status, ready: false, ms, url: normalized, error: 'Non-Athena endpoint responded' };
    }
    return {
      ok: true,
      status: res.status,
      ready: Boolean(data.ready),
      ms,
      url: normalized,
      error: null
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      ready: false,
      ms: Date.now() - startedAt,
      url: normalized,
      error: err?.cause?.code || err?.message || 'Unreachable'
    };
  }
}

export async function detectPublicIpv4(force = false, timeoutMs = 2500) {
  const now = Date.now();
  if (!force && state.cachedPublicIp && now - state.cachedPublicIpAt < PUBLIC_IP_TTL_MS) {
    return state.cachedPublicIp;
  }

  const endpoints = [
    'https://api.ipify.org',
    'https://checkip.amazonaws.com',
    'https://ipv4.icanhazip.com'
  ];

  const lookupOne = async (endpoint) => {
    const res = await fetch(endpoint, {
      headers: { 'User-Agent': 'AthenaPrime/1.0' },
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const ip = (await res.text()).trim();
    if (!net.isIPv4(ip) || isPrivateIpv4(ip)) {
      throw new Error(`Invalid or private IP returned: ${ip}`);
    }
    return ip;
  };

  try {
    const ip = await Promise.any(endpoints.map(lookupOne));
    state.cachedPublicIp = ip;
    state.cachedPublicIpAt = Date.now();
    return ip;
  } catch {
    return null;
  }
}

export function getLanIpv4Urls(port) {
  const urls = [];
  const nets = os.networkInterfaces();
  for (const ifaces of Object.values(nets || {})) {
    for (const iface of ifaces || []) {
      if (iface?.family === 'IPv4' && !iface.internal && iface.address) {
        urls.push(`http://${iface.address}:${port}`);
      }
    }
  }
  return Array.from(new Set(urls));
}

function getExplicitOverrideCandidate() {
  const dbUrl = normalizeHttpBaseUrl(db.getDashboardPublicUrlOverride?.());
  if (dbUrl) {
    return { url: dbUrl, source: 'db_override', explicit: true };
  }
  const envUrl = normalizeHttpBaseUrl(
    process.env.DASHBOARD_BASE_URL ||
    process.env.PUBLIC_URL ||
    process.env.TUNNEL_URL ||
    process.env.CINEMA_BASE_URL
  );
  if (envUrl) {
    return { url: envUrl, source: 'env_explicit', explicit: true };
  }
  return null;
}

export async function buildDashboardCandidates(port = getEffectiveWebPort()) {
  const candidates = [];
  const seen = new Set();
  const pushCandidate = (rawUrl, source, explicit = false) => {
    const url = normalizeHttpBaseUrl(rawUrl);
    if (!url || seen.has(url)) return;
    seen.add(url);
    candidates.push({ url, source, explicit });
  };

  const explicit = getExplicitOverrideCandidate();
  if (explicit) pushCandidate(explicit.url, explicit.source, true);

  if (state.tunnelUrl) {
    pushCandidate(state.tunnelUrl, 'cloudflared_tunnel', false);
  }
  if (state.lastKnownOrigin) {
    pushCandidate(state.lastKnownOrigin, 'browser_origin', false);
  }

  // WEBSUB_URL is often stale (legacy EC2 host or mismatched port), so NEVER trust it blindly without probing
  const websubRaw = normalizeHttpBaseUrl(process.env.WEBSUB_URL);
  if (websubRaw) {
    try {
      const parsed = new URL(websubRaw);
      if (!isLoopbackHost(parsed.hostname)) {
        const currentPort = parsed.port || (parsed.protocol === 'https:' ? '443' : '80');
        if (currentPort !== String(port)) {
          pushCandidate(`${parsed.protocol}//${parsed.hostname}:${port}`, 'websub_host_bound_port', false);
        }
        pushCandidate(websubRaw, 'websub_url', false);
      }
    } catch {
      // Ignore malformed WEBSUB_URL
    }
  }

  const publicIp = await detectPublicIpv4();
  if (publicIp) {
    pushCandidate(`http://${publicIp}:${port}`, 'public_ip_autodetect', false);
  }

  return candidates;
}

async function ensureCloudflaredBinary() {
  if (state.binaryPromise) return state.binaryPromise;

  state.binaryPromise = (async () => {
    try {
      const { stdout } = await execPromise('cloudflared --version');
      if (stdout && stdout.trim()) {
        return 'cloudflared';
      }
    } catch {
      // Not available globally in PATH; fall back to cached binary
    }

    const archKey = `${process.platform}_${process.arch}`;
    const downloadUrl = CLOUDFLARED_RELEASES[archKey];
    if (!downloadUrl) {
      throw new Error(`No prebuilt cloudflared binary configured for ${process.platform}/${process.arch}`);
    }

    const isWin = process.platform === 'win32';
    const binName = isWin ? 'cloudflared.exe' : 'cloudflared';

    let targetDir = path.join(process.cwd(), 'data', 'bin');
    try {
      fs.mkdirSync(targetDir, { recursive: true });
      const probeFile = path.join(targetDir, `.write_${Date.now()}`);
      fs.writeFileSync(probeFile, '1');
      fs.unlinkSync(probeFile);
    } catch {
      targetDir = os.tmpdir();
    }

    const localPath = path.join(targetDir, isWin ? 'athena-cloudflared.exe' : 'athena-cloudflared');
    if (fs.existsSync(localPath)) {
      try {
        const stat = fs.statSync(localPath);
        if (stat.size > 10 * 1024 * 1024) {
          if (!isWin) fs.chmodSync(localPath, 0o755);
          return localPath;
        }
        fs.unlinkSync(localPath);
      } catch {
        // Re-download corrupted binary below
      }
    }

    console.log(`[Web] Downloading ${binName} quick-tunnel client (${process.platform}/${process.arch})...`);
    const res = await fetch(downloadUrl, {
      headers: { 'User-Agent': 'AthenaPrime/1.0' },
      signal: AbortSignal.timeout(60 * 1000)
    });
    if (!res.ok) {
      throw new Error(`Failed to download cloudflared (HTTP ${res.status})`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 10 * 1024 * 1024) {
      throw new Error(`Downloaded cloudflared incomplete (${buf.length} bytes)`);
    }

    const tmpPath = `${localPath}.tmp_${Date.now()}`;
    fs.writeFileSync(tmpPath, buf);
    if (!isWin) fs.chmodSync(tmpPath, 0o755);
    fs.renameSync(tmpPath, localPath);
    console.log(`[Web] Cached cloudflared client (${(buf.length / 1048576).toFixed(1)} MB) cleanly.`);
    return localPath;
  })().finally(() => {
    state.binaryPromise = null;
  });

  return state.binaryPromise;
}

function registerTunnelExitHook() {
  if (state.exitHookRegistered) return;
  state.exitHookRegistered = true;
  process.once('exit', () => {
    try {
      state.tunnelProcess?.kill();
    } catch {
      // ignore
    }
  });
}

export async function stopCloudflareQuickTunnel() {
  const proc = state.tunnelProcess;
  state.tunnelProcess = null;
  state.tunnelUrl = null;
  if (proc && !proc.killed) {
    try {
      proc.kill('SIGTERM');
    } catch {
      // ignore
    }
  }
  if (state.resolvedSource === 'cloudflared_tunnel') {
    state.resolvedBaseUrl = null;
    state.resolvedSource = 'uninitialized';
    state.reachable = false;
  }
  return true;
}

/**
 * Starts a free outbound Cloudflare Quick Tunnel (https://*.trycloudflare.com -> 127.0.0.1:port)
 * when the host/Pterodactyl container lacks a publicly reachable inbound HTTP port.
 */
export async function startCloudflareQuickTunnel(port = getEffectiveWebPort(), { restart = false } = {}) {
  if (restart) {
    await stopCloudflareQuickTunnel();
  }
  if (state.tunnelUrl && state.tunnelProcess && !state.tunnelProcess.killed) {
    const alive = await probeAthenaHealth(state.tunnelUrl, 2500);
    if (alive.ok) return state.tunnelUrl;
    await stopCloudflareQuickTunnel();
  }
  if (state.tunnelStartPromise) {
    return state.tunnelStartPromise;
  }

  const now = Date.now();
  if (!restart && now - state.tunnelLastStartedAt < TUNNEL_RETRY_COOLDOWN_MS && state.tunnelError) {
    throw new Error(state.tunnelError);
  }
  state.tunnelLastStartedAt = now;

  state.tunnelStartPromise = (async () => {
    const binary = await ensureCloudflaredBinary();
    registerTunnelExitHook();

    const tunnelUrl = await new Promise((resolve, reject) => {
      const args = ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`];
      const proc = spawn(binary, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true
      });
      state.tunnelProcess = proc;

      let settled = false;
      let capturedUrl = null;
      let registered = false;
      let postUrlGraceTimer = null;
      const tailLines = [];

      const finishIfReady = () => {
        if (!settled && capturedUrl && registered) {
          settled = true;
          clearTimeout(timer);
          if (postUrlGraceTimer) clearTimeout(postUrlGraceTimer);
          resolve(capturedUrl);
        }
      };

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        if (postUrlGraceTimer) clearTimeout(postUrlGraceTimer);
        if (capturedUrl) {
          resolve(capturedUrl);
          return;
        }
        try { proc.kill('SIGTERM'); } catch { /* ignore */ }
        reject(new Error(`Timed out waiting for trycloudflare.com URL (${tailLines.slice(-3).join(' | ') || 'no output'})`));
      }, CLOUDFLARED_TIMEOUT_MS);

      const handleChunk = (chunk) => {
        const text = String(chunk || '');
        for (const line of text.split(/\r?\n/)) {
          const clean = line.trim();
          if (clean) {
            tailLines.push(clean.slice(0, 180));
            if (tailLines.length > 15) tailLines.shift();
          }
          const match = clean.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
          if (match && !capturedUrl) {
            capturedUrl = match[0].toLowerCase();
            // Wait up to 6s for QUIC/HTTP2 tunnel registration before proceeding without poisoning DNS cache
            postUrlGraceTimer = setTimeout(() => {
              if (!settled && capturedUrl) {
                settled = true;
                clearTimeout(timer);
                resolve(capturedUrl);
              }
            }, 6000);
          }
          if (/Registered tunnel connection|Connection .* registered/i.test(clean)) {
            registered = true;
          }
          finishIfReady();
        }
      };

      proc.stdout?.on('data', handleChunk);
      proc.stderr?.on('data', handleChunk);
      proc.on('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          if (postUrlGraceTimer) clearTimeout(postUrlGraceTimer);
          reject(err);
        }
      });
      proc.on('exit', (code) => {
        if (state.tunnelProcess === proc) {
          state.tunnelProcess = null;
          state.tunnelUrl = null;
          if (state.resolvedSource === 'cloudflared_tunnel') {
            state.resolvedBaseUrl = null;
            state.resolvedSource = 'local_fallback';
            state.reachable = false;
          }
        }
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          if (postUrlGraceTimer) clearTimeout(postUrlGraceTimer);
          reject(new Error(`cloudflared exited (${code}): ${tailLines.slice(-2).join(' | ') || 'unknown error'}`));
        }
      });
    });

    // Poll Cloudflare/Google authoritative resolvers first so OS/ISP DNS never negative-caches NXDOMAIN
    try {
      const hostname = new URL(tunnelUrl).hostname;
      const resolver = new dns.Resolver();
      resolver.setServers(['1.1.1.1', '8.8.8.8']);
      const deadline = Date.now() + 14_000;
      while (Date.now() < deadline) {
        try {
          const addrs = await resolver.resolve4(hostname);
          if (Array.isArray(addrs) && addrs.length > 0) {
            // Brief grace for local/ISP resolver sync after Cloudflare publishes A records
            await new Promise((r) => setTimeout(r, 900));
            break;
          }
        } catch {
          await new Promise((r) => setTimeout(r, 900));
        }
      }
    } catch {
      await new Promise((r) => setTimeout(r, 3500));
    }

    // Confirm end-to-end HTTPS /health reachability through Cloudflare edge
    let verified = false;
    let lastErr = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      if (attempt > 0) {
        await new Promise((r) => setTimeout(r, 1500));
      }
      const probe = await probeAthenaHealth(tunnelUrl, 4000);
      if (probe.ok) {
        verified = true;
        break;
      }
      lastErr = probe.error;
    }

    state.tunnelUrl = tunnelUrl;
    state.tunnelError = verified ? null : `Tunnel created (${tunnelUrl}) but edge check pending: ${lastErr || 'timeout'}`;
    state.resolvedBaseUrl = tunnelUrl;
    state.resolvedSource = 'cloudflared_tunnel';
    state.reachable = verified;
    state.lastCheckedAt = Date.now();
    return tunnelUrl;
  })().catch((err) => {
    state.tunnelError = err?.message || 'Tunnel startup failed';
    throw err;
  }).finally(() => {
    state.tunnelStartPromise = null;
  });

  return state.tunnelStartPromise;
}

/**
 * Discovers and self-probes the live reachable public URL for Athena's Web Control Plane,
 * refusing to serve dead WEBSUB_URL hosts or mismatched ports and spinning up a quick tunnel if needed.
 */
export async function resolvePublicDashboardUrl({
  port = getEffectiveWebPort(),
  allowTunnel = process.env.WEBLOGIN_AUTO_TUNNEL !== '0',
  force = false
} = {}) {
  const now = Date.now();
  if (
    !force &&
    state.resolvedBaseUrl &&
    state.reachable &&
    now - state.lastCheckedAt < RESOLUTION_TTL_MS
  ) {
    return getDashboardUrlDiagnostics();
  }

  if (!force && state.resolvePromise) {
    return state.resolvePromise;
  }

  const run = async () => {
    const candidates = await buildDashboardCandidates(port);
    const probeResults = [];
    let matched = null;
    let explicitCandidate = candidates.find((c) => c.explicit) || null;

    for (const candidate of candidates) {
      const probe = await probeAthenaHealth(candidate.url, 2600);
      probeResults.push({ ...probe, source: candidate.source, explicit: candidate.explicit });
      if (probe.ok) {
        matched = { ...candidate, probe };
        break;
      }
    }

    if (matched) {
      state.resolvedBaseUrl = matched.url;
      state.resolvedSource = matched.source;
      state.reachable = true;
    } else if (explicitCandidate) {
      // Honor explicit DASHBOARD_BASE_URL / DB override (e.g. split-horizon / non-hairpin proxy) while flagging reachability
      state.resolvedBaseUrl = explicitCandidate.url;
      state.resolvedSource = explicitCandidate.source;
      state.reachable = false;
    } else if (allowTunnel && !state.listenError) {
      try {
        const tunnelUrl = await startCloudflareQuickTunnel(port);
        const probe = await probeAthenaHealth(tunnelUrl, 2800);
        probeResults.push({ ...probe, source: 'cloudflared_tunnel', explicit: false });
        state.resolvedBaseUrl = tunnelUrl;
        state.resolvedSource = 'cloudflared_tunnel';
        state.reachable = probe.ok;
      } catch (err) {
        state.tunnelError = err?.message || 'Auto tunnel failed';
        state.resolvedBaseUrl = `http://localhost:${port}`;
        state.resolvedSource = 'local_fallback';
        state.reachable = false;
      }
    } else {
      state.resolvedBaseUrl = `http://localhost:${port}`;
      state.resolvedSource = 'local_fallback';
      state.reachable = false;
    }

    state.lastProbeResults = probeResults;
    state.lastCheckedAt = Date.now();
    return getDashboardUrlDiagnostics();
  };

  state.resolvePromise = run().finally(() => {
    state.resolvePromise = null;
  });

  return state.resolvePromise;
}

/**
 * Returns the active public base URL synchronously for magic links, boot logs, and redirects.
 * Never returns dead WEBSUB_URL unless verified by probeAthenaHealth().
 */
export function getDashboardBaseUrl() {
  const explicit = getExplicitOverrideCandidate();
  if (explicit) return explicit.url;
  if (state.resolvedBaseUrl) return state.resolvedBaseUrl;
  if (state.tunnelUrl) return state.tunnelUrl;
  if (state.lastKnownOrigin) return state.lastKnownOrigin;
  return `http://localhost:${getEffectiveWebPort()}`;
}

export function getDashboardUrlDiagnostics() {
  const boundPort = getEffectiveWebPort();
  const baseUrl = getDashboardBaseUrl();
  const websubRaw = normalizeHttpBaseUrl(process.env.WEBSUB_URL);
  let websubPortMismatch = false;
  if (websubRaw) {
    try {
      const parsed = new URL(websubRaw);
      const websubPort = parsed.port || (parsed.protocol === 'https:' ? '443' : '80');
      websubPortMismatch = websubPort !== String(boundPort);
    } catch {
      // ignore
    }
  }

  return {
    baseUrl,
    source: state.resolvedSource === 'uninitialized'
      ? (getExplicitOverrideCandidate()?.source || (state.lastKnownOrigin ? 'browser_origin' : 'local_fallback'))
      : state.resolvedSource,
    reachable: state.reachable,
    boundPort,
    listenError: state.listenError,
    lastKnownOrigin: state.lastKnownOrigin,
    tunnelUrl: state.tunnelUrl,
    tunnelRunning: Boolean(state.tunnelProcess && !state.tunnelProcess.killed),
    tunnelError: state.tunnelError,
    publicIp: state.cachedPublicIp,
    websubUrl: websubRaw,
    websubPortMismatch,
    dbOverrideUrl: db.getDashboardPublicUrlOverride?.() || null,
    envExplicitUrl: normalizeHttpBaseUrl(
      process.env.DASHBOARD_BASE_URL ||
      process.env.PUBLIC_URL ||
      process.env.TUNNEL_URL ||
      process.env.CINEMA_BASE_URL
    ),
    lastCheckedAt: state.lastCheckedAt,
    probeResults: state.lastProbeResults.slice(0, 8),
    isLocalFallback: /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:|\/|$)/i.test(baseUrl)
  };
}

export function _resetPublicUrlStateForTests() {
  state.activeBoundPort = null;
  state.listenError = null;
  state.lastKnownOrigin = null;
  state.resolvedBaseUrl = null;
  state.resolvedSource = 'uninitialized';
  state.reachable = false;
  state.lastCheckedAt = 0;
  state.lastProbeResults = [];
  state.cachedPublicIp = null;
  state.cachedPublicIpAt = 0;
  state.tunnelUrl = null;
  state.tunnelError = null;
  state.tunnelLastStartedAt = 0;
}
